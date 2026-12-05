import { LocalDBAdapter } from '../adapters/local/index.js';
import { RemoteDBAdapter } from '../adapters/remote/index.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import {
  ConflictEvent,
  ConflictResolver,
  ConflictStrategy,
  DeltaChanges,
  NetworkStatusProvider,
  OutboxRecord,
  PullEvent,
  PushEvent,
  RetryConfig,
  SyncMetrics,
  SyncOperation,
  SyncStatusEvent,
} from './types.js';
import { getConflictResolver } from './conflict.js';
import { DefaultNetworkStatusProvider } from '../adapters/network/index.js';
import { OutboxStore } from './outbox-store.js';
import { MetaStore } from './meta-store.js';
import { TableManager } from './table-manager.js';
import { SchemaManager } from './schema-manager.js';
import type { SyncShapeManager } from './sync-shapes.js';
import {
  SyncLogger,
  CustomLogger,
  LogLevel,
  createSyncLogger,
} from '../utils/logger.js';
import { safeDynamicRequire } from '../utils/dynamic.js';
const REACT_NATIVE_PKG = ['react', 'native'].join('-');

/** Maximum outbox records sent per push cycle. */
const PUSH_BATCH_SIZE = 50;

/** Maximum incoming delta changes applied in a single database transaction. */
const DELTA_CHUNK_SIZE = 100;

/** Default timeout in milliseconds for remote push/pull requests. */
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;

/** Safety cap on consecutive paginated pull pages per cycle. */
const MAX_PULL_PAGES = 100;

function stableScopeValue(value: any): any {
  if (Array.isArray(value)) return value.map(stableScopeValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableScopeValue(value[key])]),
    );
  }
  return value;
}

function getScopeCursorKey(scope?: Record<string, any>): string {
  return scope === undefined
    ? 'last_synced_at'
    : `last_synced_at:scope:${JSON.stringify(stableScopeValue(scope))}`;
}

export interface SyncWorkerOptions {
  pushIntervalMs?: number;
  pullIntervalMs?: number;
  retry?: number | RetryConfig;
  logger?: SyncLogger | CustomLogger | boolean;
  logLevel?: LogLevel;
  conflictResolver?: ConflictStrategy | ConflictResolver;
  network?: NetworkStatusProvider;
  primaryKey?: string;
  autoSchema?: boolean;
  schemaManager?: SchemaManager;
  autoSync?: boolean;
  syncScope?:
    | Record<string, any>
    | (() => Record<string, any> | Promise<Record<string, any>>);
  autoPauseOnBackground?: boolean;
  /** Timeout in ms for remote push/pull calls (0 to disable). Default: 30000 */
  requestTimeoutMs?: number;
  /** Optional declarative partial-sync shape manager applied to incoming pull deltas. */
  shapeManager?: SyncShapeManager;
}

export class SyncWorker {
  private db: LocalDBAdapter;
  private remote: RemoteDBAdapter;
  private events: EventEmitter;
  private network: NetworkStatusProvider;
  private conflictResolver: ConflictResolver;
  private primaryKey: string;
  private autoSchema: boolean;
  private shapeManager?: SyncShapeManager;
  private schemaManager?: SchemaManager;
  private syncScope?:
    | Record<string, any>
    | (() => Record<string, any> | Promise<Record<string, any>>);
  public logger: SyncLogger;
  public retryConfig: RetryConfig;

  private pushIntervalMs: number;
  private pullIntervalMs: number;
  private requestTimeoutMs: number;
  private maxRetries: number;
  private autoPauseOnBackground: boolean;
  private isPaused = false;
  private lifecycleUnsubscribe?: () => void;

  private pushIntervalTimer?: any;
  private pullIntervalTimer?: any;
  private pushDebounceTimer?: any;
  private networkUnsubscribe?: () => void;
  private remoteUnsubscribe?: () => void;
  private subscriptionGeneration = 0;
  private automaticSync: boolean;

  private isPushing = false;
  private isPulling = false;
  private lastPulledTimestamp = 0;
  private cursorLoaded = false;
  private lastSyncedAtKey = 'last_synced_at';
  private pullRequested = false;
  private deltaQueue: Promise<void> = Promise.resolve();
  private statusRun?: Promise<void>;
  private statusRerunRequested = false;
  private activeControllers = new Set<AbortController>();

  // Telemetry metrics
  private totalPushedOperations = 0;
  private totalPulledDeltas = 0;
  private totalPushCycles = 0;
  private totalPullCycles = 0;
  private lastPushDurationMs = 0;
  private lastPullDurationMs = 0;
  private lastPushTimestamp = 0;
  private lastPullTimestamp = 0;
  private lastPushError: string | null = null;
  private lastPullError: string | null = null;

  constructor(
    db: LocalDBAdapter,
    remote: RemoteDBAdapter,
    events: EventEmitter,
    options: SyncWorkerOptions = {},
  ) {
    this.db = db;
    this.automaticSync = options.autoSync ?? true;
    this.remote = remote;
    this.events = events;
    this.network = options.network ?? new DefaultNetworkStatusProvider();
    this.conflictResolver = getConflictResolver(
      options.conflictResolver ?? 'last-write-wins',
    );
    this.primaryKey = options.primaryKey ?? 'id';
    this.autoSchema = options.autoSchema ?? false;
    this.schemaManager = options.schemaManager;
    this.shapeManager = options.shapeManager;
    this.pushIntervalMs = options.pushIntervalMs ?? 5000;
    this.pullIntervalMs = options.pullIntervalMs ?? 10000;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.syncScope = options.syncScope;
    this.autoPauseOnBackground = options.autoPauseOnBackground ?? true;

    this.logger = createSyncLogger(options.logger, options.logLevel);

    // Configure retries & backoff
    const r = options.retry;
    if (typeof r === 'number') {
      this.retryConfig = {
        maxRetries: r,
        initialDelayMs: 1000,
        backoffMultiplier: 1.5,
        maxDelayMs: 30000,
        jitter: true,
      };
    } else if (typeof r === 'object' && r !== null) {
      this.retryConfig = {
        maxRetries: r.maxRetries ?? 5,
        initialDelayMs: r.initialDelayMs ?? 1000,
        backoffMultiplier: r.backoffMultiplier ?? 1.5,
        maxDelayMs: r.maxDelayMs ?? 30000,
        jitter: r.jitter ?? true,
        shouldRetry: r.shouldRetry,
      };
    } else {
      this.retryConfig = {
        maxRetries: 5,
        initialDelayMs: 1000,
        backoffMultiplier: 1.5,
        maxDelayMs: 30000,
        jitter: true,
      };
    }
    this.maxRetries = this.retryConfig.maxRetries ?? 5;
  }

  /**
   * Starts background interval push/pull loops and listens for network & realtime updates.
   */
  start(): void {
    this.stop();
    this.automaticSync = true;
    this.isPaused = false;
    const generation = this.subscriptionGeneration;

    this.setupLifecycleListener();

    // If currently backgrounded, pause immediately and wait for foreground
    if (this.isAppBackgrounded()) {
      this.isPaused = true;
      this.logger.info(
        'App currently in background: sync worker paused until foreground',
      );
      this.emitStatus();
      return;
    }

    this.pushIntervalTimer = setInterval(
      () => this.pushLocalChanges(),
      this.pushIntervalMs,
    );
    this.pullIntervalTimer = setInterval(
      () => this.pullRemoteChanges(),
      this.pullIntervalMs,
    );

    // Subscribe to live remote changes
    const unsubscribe = this.remote.subscribeToLiveChanges((deltas) => {
      if (generation !== this.subscriptionGeneration || this.isPaused) return;
      // A realtime event is not a complete pull page and cannot advance its checkpoint.
      this.applyDeltasLocally(deltas, { advanceCursor: false }).catch((err) => {
        this.logger.error('Error applying live remote deltas:', err);
      });
    }, this.syncScope);

    if (typeof unsubscribe === 'function') this.remoteUnsubscribe = unsubscribe;

    // Subscribe to network connectivity changes (only pull on actual offline -> online transition)
    let lastNetworkOnline: boolean | undefined = undefined;
    this.networkUnsubscribe = this.network.subscribe((online) => {
      this.emitStatus();
      if (online && lastNetworkOnline === false && !this.isPaused) {
        this.schedulePush(0);
        this.pullRemoteChanges().catch((err) => {
          this.logger.error('Error pulling changes on reconnect:', err);
        });
      }
      lastNetworkOnline = online;
    });

    // Initial pull
    this.pullRemoteChanges().catch((err) => {
      this.logger.error('Initial pull failed:', err);
    });

    this.emitStatus();
  }

  /**
   * Stops all active intervals, timers, and listeners.
   */
  stop(): void {
    this.automaticSync = false;
    this.isPaused = false;
    this.subscriptionGeneration++;
    if (this.lifecycleUnsubscribe) {
      this.lifecycleUnsubscribe();
      this.lifecycleUnsubscribe = undefined;
    }
    if (this.remoteUnsubscribe) {
      this.remoteUnsubscribe();
      this.remoteUnsubscribe = undefined;
    }
    if (this.pushIntervalTimer) {
      clearInterval(this.pushIntervalTimer);
      this.pushIntervalTimer = undefined;
    }
    if (this.pullIntervalTimer) {
      clearInterval(this.pullIntervalTimer);
      this.pullIntervalTimer = undefined;
    }
    if (this.pushDebounceTimer) {
      clearTimeout(this.pushDebounceTimer);
      this.pushDebounceTimer = undefined;
    }
    if (this.networkUnsubscribe) {
      this.networkUnsubscribe();
      this.networkUnsubscribe = undefined;
    }
    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
  }

  /**
   * Pauses recurring interval timers and active sync loops to conserve battery and data.
   */
  pause(): void {
    if (this.isPaused) return;
    this.isPaused = true;
    this.logger.info('App backgrounded: pausing sync timers');

    if (this.pushIntervalTimer) {
      clearInterval(this.pushIntervalTimer);
      this.pushIntervalTimer = undefined;
    }
    if (this.pullIntervalTimer) {
      clearInterval(this.pullIntervalTimer);
      this.pullIntervalTimer = undefined;
    }
    if (this.pushDebounceTimer) {
      clearTimeout(this.pushDebounceTimer);
      this.pushDebounceTimer = undefined;
    }
    this.emitStatus();
  }

  /**
   * Resumes recurring interval timers and triggers an immediate catch-up push and pull.
   */
  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.logger.info('App foregrounded: resuming sync');

    if (this.automaticSync) {
      if (!this.pushIntervalTimer) {
        this.pushIntervalTimer = setInterval(
          () => this.pushLocalChanges(),
          this.pushIntervalMs,
        );
      }
      if (!this.pullIntervalTimer) {
        this.pullIntervalTimer = setInterval(
          () => this.pullRemoteChanges(),
          this.pullIntervalMs,
        );
      }

      this.schedulePush(0);
      this.pullRemoteChanges().catch((err) => {
        this.logger.error('Error pulling changes on app resume:', err);
      });
    }
    this.emitStatus();
  }

  /**
   * Returns whether the sync worker is currently suspended due to app backgrounding.
   */
  get isBackgroundPaused(): boolean {
    return this.isPaused;
  }

  private isAppBackgrounded(): boolean {
    if (!this.autoPauseOnBackground) return false;

    // React Native AppState
    try {
      const rn = safeDynamicRequire(REACT_NATIVE_PKG);
      const AppState = rn?.AppState;
      if (AppState?.currentState && typeof AppState.currentState === 'string') {
        return Boolean(AppState.currentState.match(/inactive|background/));
      }
    } catch {
      // Not React Native
    }

    // Web Page Visibility API
    if (
      typeof document !== 'undefined' &&
      typeof document.hidden === 'boolean'
    ) {
      return document.hidden;
    }

    return false;
  }

  private setupLifecycleListener(): void {
    if (!this.autoPauseOnBackground || this.lifecycleUnsubscribe) return;

    // 1. Try React Native AppState
    try {
      const rn = safeDynamicRequire(REACT_NATIVE_PKG);
      const AppState = rn?.AppState;
      if (AppState && typeof AppState.addEventListener === 'function') {
        const sub = AppState.addEventListener('change', (state: string) => {
          if (state.match(/inactive|background/)) {
            this.pause();
          } else if (state === 'active') {
            this.resume();
          }
        });

        this.lifecycleUnsubscribe = () => {
          if (typeof sub?.remove === 'function') {
            sub.remove();
          }
        };
        return;
      }
    } catch {
      // Not React Native
    }

    // 2. Web Page Visibility API
    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      const onVisibilityChange = () => {
        if (document.hidden) {
          this.pause();
        } else {
          this.resume();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      this.lifecycleUnsubscribe = () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }
  }

  /**
   * Schedules an immediate push with a short debounce.
   */
  schedulePush(delayMs: number = 50): void {
    if (!this.automaticSync || this.isPaused) return;
    if (this.pushDebounceTimer) {
      clearTimeout(this.pushDebounceTimer);
    }
    this.pushDebounceTimer = setTimeout(() => {
      this.pushDebounceTimer = undefined;
      this.pushLocalChanges().catch((err) => {
        this.logger.error('Debounced push failed:', err);
      });
    }, delayMs);
  }

  /**
   * Dynamically sets or updates the active sync scope (e.g. switching active businessId or userId).
   */
  setSyncScope(
    scope?:
      | Record<string, any>
      | (() => Record<string, any> | Promise<Record<string, any>>),
  ): void {
    this.syncScope = scope;
    this.remote.setSyncScope?.(scope);
    if (this.automaticSync && !this.isPaused) {
      this.pullRemoteChanges().catch((err) =>
        this.logger.error('Error pulling after sync scope change:', err),
      );
    }
  }

  private async runWithAbortTimeout<T>(
    timeoutMs: number,
    message: string,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    this.activeControllers.add(controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        return await fn(controller.signal);
      }
      return await Promise.race([
        fn(controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(message));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.activeControllers.delete(controller);
    }
  }

  private async isOnline(): Promise<boolean> {
    try {
      return await Promise.resolve(this.network.isOnline());
    } catch {
      return true;
    }
  }

  /**
   * Emits a `sync:status` snapshot. Calls are coalesced: while one snapshot is being
   * computed, further requests collapse into a single trailing run that reflects the
   * latest state, so bursts of push/pull transitions cost at most two COUNT queries.
   */
  private emitStatus(): Promise<void> {
    if (this.statusRun) {
      this.statusRerunRequested = true;
      return this.statusRun;
    }

    const run = async () => {
      do {
        this.statusRerunRequested = false;
        try {
          const online = await this.isOnline();
          const counts = await OutboxStore.getCounts(this.db);
          const statusEvent: SyncStatusEvent = {
            isOnline: online,
            isPushing: this.isPushing,
            isPulling: this.isPulling,
            pendingCount: counts.total,
          };
          this.events.emit('sync:status', statusEvent);
        } catch {
          // Ignored
        }
      } while (this.statusRerunRequested);
    };

    this.statusRun = run().finally(() => {
      this.statusRun = undefined;
    });
    return this.statusRun;
  }

  /**
   * Pushes pending outbox records to the remote database.
   */
  async pushLocalChanges(): Promise<void> {
    if (this.isPushing || this.isPaused) return;

    this.isPushing = true;
    this.emitStatus();
    const startTime = Date.now();
    let pendingRecords: OutboxRecord[] = [];

    try {
      if (!(await this.isOnline())) return;
      this.totalPushCycles++;
      // No push is active: recover records left behind by a failed status write.
      await OutboxStore.resetStaleProcessing(this.db);
      pendingRecords = await OutboxStore.getPending(
        this.db,
        this.maxRetries,
        PUSH_BATCH_SIZE,
      );

      if (pendingRecords.length === 0) {
        return;
      }

      // Filter out internal/ephemeral tables (e.g. starting with '_') so they are never sent to remote backends
      const internalRecords = pendingRecords.filter((r) =>
        r.tableName.startsWith('_'),
      );
      if (internalRecords.length > 0) {
        await OutboxStore.deleteCompleted(
          this.db,
          internalRecords.map((r) => r.id),
        ).catch(() => {});
      }

      const validRecords = pendingRecords.filter(
        (r) => !r.tableName.startsWith('_'),
      );
      if (validRecords.length === 0) {
        return;
      }

      const operations: SyncOperation[] = validRecords.map((r) => ({
        id: r.id,
        tableName: r.tableName,
        rowId: r.rowId,
        operation: r.operation,
        payload: r.payload,
        timestamp: r.timestamp,
      }));

      const recordIds = operations.map((o) => o.id);

      // Mark records as PROCESSING
      await OutboxStore.markProcessing(this.db, recordIds);

      const pushRes = await this.runWithAbortTimeout(
        this.requestTimeoutMs,
        `Remote push timed out after ${this.requestTimeoutMs}ms`,
        (signal) =>
          this.remote.pushChanges.length >= 2
            ? this.remote.pushChanges(operations, { signal })
            : this.remote.pushChanges(operations),
      );
      const durationMs = Date.now() - startTime;
      this.lastPushDurationMs = durationMs;
      this.lastPushTimestamp = Date.now();

      let isSuccess = false;
      let successfulIds: string[] = [];
      let failedIds: string[] = [];
      let errorsMap: Record<string, string> = {};

      if (typeof pushRes === 'boolean') {
        isSuccess = pushRes;
        if (pushRes) {
          successfulIds = recordIds;
        } else {
          failedIds = recordIds;
        }
      } else if (pushRes && typeof pushRes === 'object') {
        isSuccess = Boolean(pushRes.success);
        successfulIds = pushRes.successfulIds ?? (isSuccess ? recordIds : []);
        failedIds =
          pushRes.failedIds ??
          (isSuccess
            ? []
            : recordIds.filter((id) => !successfulIds.includes(id)));
        errorsMap = pushRes.errors ?? {};
      }

      if (successfulIds.length > 0) {
        // Delete records that were pushed successfully
        await OutboxStore.deleteCompleted(this.db, successfulIds);
        this.totalPushedOperations += successfulIds.length;
        this.events.emit('sync_outbox', {
          operation: 'DELETE',
          rowId: 'batch',
        });
      }

      if (failedIds.length === 0) {
        this.lastPushError = null;
        const pushEvent: PushEvent = {
          success: true,
          count: successfulIds.length,
          durationMs,
          error: null,
        };
        this.events.emit('sync:push', pushEvent);

        // Drain backlog: if a full batch was processed and all succeeded, continue immediately
        if (operations.length >= PUSH_BATCH_SIZE) {
          this.schedulePush(0);
        }
      } else {
        const errMsg =
          Object.values(errorsMap)[0] || 'Remote push returned failure';
        this.lastPushError = errMsg;
        const pushEvent: PushEvent = {
          success: false,
          count: failedIds.length,
          durationMs,
          error: errMsg,
        };
        this.events.emit('sync:push', pushEvent);

        const failedRecords = pendingRecords.filter((r) =>
          failedIds.includes(r.id),
        );
        await this.handlePushFailure(
          failedRecords,
          errMsg,
          undefined,
          errorsMap,
        );

        // If part of the batch succeeded, keep draining the rest
        if (successfulIds.length > 0 && operations.length >= PUSH_BATCH_SIZE) {
          this.schedulePush(0);
        }
      }
    } catch (error: any) {
      const durationMs = Date.now() - startTime;
      this.lastPushDurationMs = durationMs;
      this.lastPushTimestamp = Date.now();
      const errMsg = error?.message || String(error);
      this.lastPushError = errMsg;

      this.logger.error('Sync Engine Outbox Push Error:', error);
      const pushEvent: PushEvent = {
        success: false,
        count: pendingRecords.length,
        durationMs,
        error: errMsg,
      };
      this.events.emit('sync:push', pushEvent);

      if (pendingRecords.length > 0) {
        await this.handlePushFailure(pendingRecords, errMsg, error);
      }
    } finally {
      this.isPushing = false;
      this.emitStatus();
    }
  }

  private async handlePushFailure(
    records: OutboxRecord[],
    errorMessage: string,
    errorObj?: any,
    errorsByRecordId?: Record<string, string>,
  ): Promise<void> {
    try {
      if (errorsByRecordId && Object.keys(errorsByRecordId).length > 0) {
        for (const rec of records) {
          const msg = errorsByRecordId[rec.id] || errorMessage;
          await OutboxStore.markFailed(this.db, [rec.id], msg);
        }
      } else {
        const recordIds = records.map((r) => r.id);
        await OutboxStore.markFailed(this.db, recordIds, errorMessage);
      }
      this.events.emit('sync_outbox', { operation: 'UPDATE', rowId: 'batch' });

      // If custom shouldRetry filter specifies an operation should NOT be retried, mark it FAILED permanently
      if (this.retryConfig.shouldRetry && errorObj) {
        for (const rec of records) {
          if (!this.retryConfig.shouldRetry(errorObj, rec)) {
            await OutboxStore.markFailed(
              this.db,
              [rec.id],
              `Non-retryable error: ${errorMessage}`,
            );
          }
        }
      }

      // Schedule next retry with exponential backoff & optional jitter
      const currentRetry = Math.max(...records.map((r) => r.retryCount || 0));
      const isInfinite =
        !Number.isFinite(this.maxRetries) || this.maxRetries === -1;
      if (isInfinite || currentRetry < this.maxRetries) {
        let backoffDelay = Math.min(
          (this.retryConfig.initialDelayMs ?? 1000) *
            Math.pow(this.retryConfig.backoffMultiplier ?? 1.5, currentRetry),
          this.retryConfig.maxDelayMs ?? 30000,
        );

        // Apply ±15% jitter if enabled to avoid synchronized retry stampedes
        if (this.retryConfig.jitter !== false) {
          const jitterFactor = 0.85 + Math.random() * 0.3;
          backoffDelay = Math.round(backoffDelay * jitterFactor);
        }

        this.schedulePush(backoffDelay);
      }
    } catch (err) {
      this.logger.error('Failed to update outbox failure status:', err);
    }
  }

  /**
   * Pulls delta changes from the remote backend since lastPulledTimestamp.
   */
  async pullRemoteChanges(): Promise<void> {
    if (this.isPaused) return;
    if (this.isPulling) {
      this.pullRequested = true;
      return;
    }

    this.isPulling = true;
    this.emitStatus();
    const startTime = Date.now();

    try {
      if (!(await this.isOnline())) return;
      this.totalPullCycles++;
      const scope =
        typeof this.syncScope === 'function'
          ? await this.syncScope()
          : this.syncScope;
      const cursorKey = getScopeCursorKey(scope);
      await this.loadCursor(cursorKey);

      let totalChangesInCycle = 0;
      for (let page = 0; page < MAX_PULL_PAGES; page++) {
        if (this.isPaused) break;
        const sinceTimestamp = this.lastPulledTimestamp;
        const deltas = await this.runWithAbortTimeout(
          this.requestTimeoutMs,
          `Remote pull timed out after ${this.requestTimeoutMs}ms`,
          (signal) => {
            const acceptsOptions = this.remote.fetchChanges.length >= 3;
            if (scope !== undefined) {
              return acceptsOptions
                ? this.remote.fetchChanges(sinceTimestamp, scope, { signal })
                : this.remote.fetchChanges(sinceTimestamp, scope);
            }
            return acceptsOptions
              ? this.remote.fetchChanges(sinceTimestamp, undefined, { signal })
              : this.remote.fetchChanges(sinceTimestamp);
          },
        );

        const pageCount = deltas?.changes?.length || 0;
        if (deltas) {
          const filteredDeltas = this.shapeManager
            ? this.shapeManager.filterDeltas(deltas)
            : deltas;
          const appliedCount = filteredDeltas.changes?.length || 0;
          totalChangesInCycle += appliedCount;
          this.totalPulledDeltas += appliedCount;
          await this.applyDeltasLocally(filteredDeltas, { cursorKey });
        }

        const hasMore = Boolean(deltas?.hasMore);
        if (!hasMore || pageCount === 0) {
          break;
        }
        // Prevent infinite loop if a buggy adapter returns hasMore without advancing timestamp
        if (
          deltas?.timestamp !== undefined &&
          deltas.timestamp <= sinceTimestamp
        ) {
          break;
        }
      }

      const durationMs = Date.now() - startTime;
      this.lastPullDurationMs = durationMs;
      this.lastPullTimestamp = Date.now();
      this.lastPullError = null;

      const pullEvent: PullEvent = {
        success: true,
        changesCount: totalChangesInCycle,
        durationMs,
        timestamp: this.lastPulledTimestamp,
        error: null,
      };
      this.events.emit('sync:pull', pullEvent);
    } catch (error: any) {
      const durationMs = Date.now() - startTime;
      this.lastPullDurationMs = durationMs;
      this.lastPullTimestamp = Date.now();
      const errMsg = error?.message || String(error);
      this.lastPullError = errMsg;

      this.logger.error('Sync Engine Delta Pull Error:', error);
      const pullEvent: PullEvent = {
        success: false,
        changesCount: 0,
        durationMs,
        timestamp: this.lastPulledTimestamp,
        error: errMsg,
      };
      this.events.emit('sync:pull', pullEvent);
    } finally {
      this.isPulling = false;
      this.emitStatus();
      if (this.pullRequested && !this.isPaused) {
        this.pullRequested = false;
        void this.pullRemoteChanges();
      }
    }
  }

  /**
   * Applies incoming server delta changes to local tables with conflict resolution.
   * Serializes execution in a queue to prevent concurrent SQLite transactions.
   */
  async applyDeltasLocally(
    deltas: DeltaChanges,
    options: { advanceCursor?: boolean; cursorKey?: string } = {},
  ): Promise<void> {
    const task = async () => {
      const cursorKey = options.cursorKey ?? this.lastSyncedAtKey;
      if (options.advanceCursor !== false) await this.loadCursor(cursorKey);
      await this.processDeltasLocally(
        options.advanceCursor === false ? { ...deltas, timestamp: 0 } : deltas,
        cursorKey,
      );
    };

    const next = this.deltaQueue.then(task, task);
    this.deltaQueue = next.catch(() => {});
    return await next;
  }

  private async processDeltasLocally(
    deltas: DeltaChanges,
    cursorKey = this.lastSyncedAtKey,
  ): Promise<void> {
    if (!deltas.changes || deltas.changes.length === 0) {
      if (
        deltas.timestamp &&
        (cursorKey !== this.lastSyncedAtKey ||
          deltas.timestamp > this.lastPulledTimestamp)
      ) {
        await MetaStore.setLastSyncedAt(this.db, deltas.timestamp, cursorKey);
        if (cursorKey === this.lastSyncedAtKey)
          this.lastPulledTimestamp = deltas.timestamp;
      }
      return;
    }

    const totalChanges = deltas.changes.length;

    // Apply incoming deltas in chunks to avoid holding long SQLite write locks
    // and starving concurrent UI reads on mobile/embedded environments.
    for (let i = 0; i < totalChanges; i += DELTA_CHUNK_SIZE) {
      const chunk = deltas.changes.slice(i, i + DELTA_CHUNK_SIZE);
      const isLastChunk = i + DELTA_CHUNK_SIZE >= totalChanges;
      const queuedEvents: Array<{ event: string; data: any }> = [];

      await this.db.transaction(async (tx) => {
        // Pre-fetch active pending outbox records for this chunk's rows in 1 query to eliminate N+1 bridge roundtrips
        const pendingOutboxMap = await OutboxStore.getActivePendingMap(
          tx,
          chunk.map((c) => c.rowId),
        );

        const supportsMultiRow = Boolean(this.db.supportsSqlPushdown);
        let bulkTable: string | null = null;
        let bulkInserts: Array<{
          rowId: string;
          payload: Record<string, any> | null;
        }> = [];

        const flushBulkInserts = async () => {
          if (bulkInserts.length === 0 || !bulkTable) return;
          const targetTable = bulkTable;
          const batch = bulkInserts;
          bulkTable = null;
          bulkInserts = [];
          if (batch.length === 1) {
            await TableManager.applyMutation(
              tx,
              targetTable,
              batch[0].rowId,
              'INSERT',
              batch[0].payload,
              this.primaryKey,
              {
                autoSchema: this.autoSchema,
                schemaManager: this.schemaManager,
              },
            );
          } else {
            await TableManager.applyBulkInserts(
              tx,
              targetTable,
              batch,
              this.primaryKey,
              {
                autoSchema: this.autoSchema,
                schemaManager: this.schemaManager,
                supportsMultiRow: true,
              },
            );
          }
        };

        for (const change of chunk) {
          const outboxKey = `${change.tableName}:${change.rowId}`;
          // 1. Check in-memory map for pending local mutations for this (table_name, row_id)
          const localPendingRecord = pendingOutboxMap.get(outboxKey);

          // Fast path: batch consecutive non-conflicting INSERTs for the same table
          if (
            supportsMultiRow &&
            !localPendingRecord &&
            change.operation === 'INSERT'
          ) {
            if (bulkTable && bulkTable !== change.tableName) {
              await flushBulkInserts();
            }
            bulkTable = change.tableName;
            bulkInserts.push({
              rowId: change.rowId,
              payload: change.payload ?? null,
            });
            queuedEvents.push({
              event: change.tableName,
              data: {
                operation: change.operation,
                rowId: change.rowId,
                payload: change.payload,
                source: 'remote',
              },
            });
            continue;
          }

          await flushBulkInserts();

          // 2. Conflict resolution if there is a pending local change
          if (localPendingRecord) {
            // Only load the current local row when a resolver actually needs it.
            const localRow = await TableManager.fetchRow(
              tx,
              change.tableName,
              change.rowId,
              this.primaryKey,
              {
                autoSchema: this.autoSchema,
                schemaManager: this.schemaManager,
              },
            );

            const resolution = await Promise.resolve(
              this.conflictResolver({
                tableName: change.tableName,
                rowId: change.rowId,
                remoteChange: change,
                localOutboxRecord: localPendingRecord,
                localRow,
              }),
            );

            const resolutionStr =
              typeof resolution === 'string' ? resolution : 'merge';
            const conflictEvent: ConflictEvent = {
              tableName: change.tableName,
              rowId: change.rowId,
              resolution: resolutionStr,
              timestamp: Date.now(),
            };
            queuedEvents.push({ event: 'sync:conflict', data: conflictEvent });

            if (resolution === 'keep-local') {
              // Local offline change takes precedence
              continue;
            }

            if (resolution === 'apply-remote') {
              // Remote change wins: remove the superseded local pending outbox mutation
              await OutboxStore.deleteRecord(tx, localPendingRecord.id);
              pendingOutboxMap.delete(outboxKey);
            } else if (
              typeof resolution === 'object' &&
              resolution.mergePayload
            ) {
              // Merge scenario
              change.payload = resolution.mergePayload;
              await OutboxStore.updatePayload(
                tx,
                localPendingRecord.id,
                resolution.mergePayload,
              );
              localPendingRecord.payload = resolution.mergePayload;
            }
          }

          // 3. Apply remote change to local database
          await TableManager.applyMutation(
            tx,
            change.tableName,
            change.rowId,
            change.operation,
            change.payload ?? null,
            this.primaryKey,
            { autoSchema: this.autoSchema, schemaManager: this.schemaManager },
          );

          // 4. Queue table change event to notify reactive listeners after commit
          queuedEvents.push({
            event: change.tableName,
            data: {
              operation: change.operation,
              rowId: change.rowId,
              payload: change.payload,
              source: 'remote',
            },
          });
        }

        await flushBulkInserts();

        // Advance durable checkpoint only when a valid pull timestamp was provided
        if (
          isLastChunk &&
          deltas.timestamp &&
          (cursorKey !== this.lastSyncedAtKey ||
            deltas.timestamp > this.lastPulledTimestamp)
        ) {
          await MetaStore.setLastSyncedAt(tx, deltas.timestamp, cursorKey);
          if (cursorKey === this.lastSyncedAtKey)
            this.lastPulledTimestamp = deltas.timestamp;
        }
      });

      // Emit events after chunk commit
      for (const item of queuedEvents) {
        this.events.emit(item.event, item.data);
      }

      // Yield between chunks if there are multiple chunks (prefer setImmediate to avoid 15ms timer granularity)
      if (totalChanges > DELTA_CHUNK_SIZE && !isLastChunk) {
        await new Promise<void>((resolve) =>
          typeof setImmediate === 'function'
            ? setImmediate(resolve)
            : setTimeout(resolve, 0),
        );
      }
    }

    if (deltas.timestamp && cursorKey === this.lastSyncedAtKey) {
      this.lastPulledTimestamp = Math.max(
        this.lastPulledTimestamp,
        deltas.timestamp,
      );
    }
  }

  async getLastPulledTimestamp(): Promise<number> {
    const scope =
      typeof this.syncScope === 'function'
        ? await this.syncScope()
        : this.syncScope;
    await this.loadCursor(getScopeCursorKey(scope));
    return this.lastPulledTimestamp;
  }

  private async loadCursor(key: string): Promise<void> {
    if (key !== this.lastSyncedAtKey) {
      this.lastSyncedAtKey = key;
      this.cursorLoaded = false;
      this.lastPulledTimestamp = 0;
    }
    if (!this.cursorLoaded) {
      this.lastPulledTimestamp = await MetaStore.getLastSyncedAt(this.db, key);
      this.cursorLoaded = true;
    }
  }

  async resetSyncCursor(): Promise<void> {
    await MetaStore.clearLastSyncedAt(this.db, this.lastSyncedAtKey);
    this.lastPulledTimestamp = 0;
    this.cursorLoaded = true;
  }

  /**
   * Waits for any in-flight delta ingestion queue to drain.
   */
  async flush(): Promise<void> {
    await this.deltaQueue;
  }

  /**
   * Clears a stale push error after an explicit sync stop/reconfiguration.
   */
  clearPushError(): void {
    this.lastPushError = null;
    this.emitStatus();
  }

  /**
   * Collects real-time engine telemetry snapshot.
   */
  async getMetrics(): Promise<SyncMetrics> {
    const counts = await OutboxStore.getCounts(this.db);
    const online = await this.isOnline();
    return {
      outboxPendingCount: counts.pending,
      outboxFailedCount: counts.failed,
      outboxProcessingCount: counts.processing,
      totalPushedOperations: this.totalPushedOperations,
      totalPulledDeltas: this.totalPulledDeltas,
      totalPushCycles: this.totalPushCycles,
      totalPullCycles: this.totalPullCycles,
      lastPushDurationMs: this.lastPushDurationMs,
      lastPullDurationMs: this.lastPullDurationMs,
      lastPushTimestamp: this.lastPushTimestamp,
      lastPullTimestamp: this.lastPullTimestamp,
      lastPushError: this.lastPushError,
      lastPullError: this.lastPullError,
      isOnline: online,
      isPushing: this.isPushing,
      isPulling: this.isPulling,
    };
  }
}

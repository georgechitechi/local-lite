import {
  RemoteDBAdapter,
  RemoteBackupArchive,
  RemoteAutomationJob,
  RemoteRequestOptions,
} from './index.js';
import { DeltaChanges, PushResult, SyncOperation } from '../../core/types.js';
import { gzipEncode, supportsGzipStreams } from '../../utils/compression.js';
import {
  createSelfHostedStorage,
  type SelfHostedStorageOptions,
  type SelfHostedStorageUploader,
} from '../../storage/selfHosted.js';

export interface SelfHostedRemoteAdapterOptions {
  /**
   * Endpoint base URL for the sync API (e.g. 'https://api.mycompany.com/api/sync').
   */
  url: string;

  /**
   * Optional secret or JWT auth token sent in `Authorization: Bearer <token>`.
   */
  token?: string;

  /**
   * List of tables to sync.
   */
  tables?: string[];

  /**
   * Custom HTTP request headers.
   */
  headers?: Record<string, string>;

  /**
   * Custom fetch implementation (defaults to globalThis.fetch).
   */
  fetch?: typeof fetch;

  /**
   * Primary key field name (default: 'id').
   */
  primaryKey?: string;

  /**
   * Polling interval in milliseconds for live change detection. Default: 5000.
   */
  pollIntervalMs?: number;

  /**
   * Optional WebSocket URL for instant push delta notifications (falls back to polling if omitted or disconnected).
   */
  wsUrl?: string;

  /**
   * Optional WebSocket constructor override (defaults to globalThis.WebSocket).
   */
  WebSocketImpl?: typeof WebSocket;

  /**
   * Optional Server-Sent Events (SSE) URL for instant push delta notifications.
   */
  sseUrl?: string;

  /**
   * Optional EventSource constructor override (defaults to globalThis.EventSource).
   */
  EventSourceImpl?: typeof EventSource;

  /**
   * When true, gzip-compresses push payloads larger than `compressMinBytes` using
   * native CompressionStream('gzip') with `Content-Encoding: gzip`. Default: false.
   */
  compress?: boolean;

  /**
   * Minimum serialized JSON byte length before gzip compression is applied. Default: 1024.
   */
  compressMinBytes?: number;
}

/**
 * Universal client remote adapter for self-hosted local-lite sync backends.
 * Connects directly to server endpoints created via `createSyncEndpoint()` with zero vendor lock-in.
 */
export class SelfHostedRemoteAdapter implements RemoteDBAdapter {
  private url: string;
  private token?: string;
  private tables: string[];
  private customHeaders: Record<string, string>;
  private fetchFn: typeof fetch;
  private pollIntervalMs: number;
  private syncScope?:
    | Record<string, any>
    | (() => Record<string, any> | Promise<Record<string, any>>);
  private activeSubscribers = new Set<(changes: DeltaChanges) => void>();
  private pollTimer?: any;
  private lastPollCursor = 0;
  private wsUrl?: string;
  private WebSocketImpl?: typeof WebSocket;
  private ws?: WebSocket;
  private sseUrl?: string;
  private EventSourceImpl?: typeof EventSource;
  private sse?: EventSource;
  private compress: boolean;
  private compressMinBytes: number;

  constructor(options: SelfHostedRemoteAdapterOptions) {
    if (!options.url) {
      throw new Error("A valid 'url' is required for SelfHostedRemoteAdapter.");
    }
    this.url = options.url.replace(/\/$/, '');
    this.token = options.token;
    this.compress = options.compress === true;
    this.compressMinBytes = Math.max(
      0,
      Math.floor(options.compressMinBytes ?? 1024),
    );
    this.tables = options.tables ?? [];
    this.customHeaders = options.headers ?? {};
    this.fetchFn = options.fetch || globalThis.fetch;
    this.pollIntervalMs = options.pollIntervalMs ?? 5000;
    this.wsUrl = options.wsUrl;
    this.WebSocketImpl = options.WebSocketImpl ?? (globalThis as any).WebSocket;
    this.sseUrl = options.sseUrl;
    this.EventSourceImpl =
      options.EventSourceImpl ?? (globalThis as any).EventSource;

    if (!this.fetchFn) {
      throw new Error(
        'A global or configured fetch function is required for SelfHostedRemoteAdapter.',
      );
    }
  }

  private getRequestHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.customHeaders,
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  /**
   * Pushes client mutations to the self-hosted sync backend.
   */
  async pushChanges(
    operations: SyncOperation[],
    options?: RemoteRequestOptions,
  ): Promise<PushResult> {
    if (operations.length === 0) {
      return { success: true, successfulIds: [] };
    }

    const headers = this.getRequestHeaders();
    const jsonBody = JSON.stringify({ operations });
    let requestBody: BodyInit = jsonBody;

    if (
      this.compress &&
      supportsGzipStreams() &&
      jsonBody.length >= this.compressMinBytes
    ) {
      requestBody = (await gzipEncode(jsonBody)) as BodyInit;
      headers['Content-Encoding'] = 'gzip';
    }

    const response = await this.fetchFn(this.url, {
      method: 'POST',
      headers,
      body: requestBody,
      signal: options?.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Self-hosted sync push failed (${response.status}): ${errText}`,
      );
    }

    const data = await response.json();
    const reportedSuccesses = Array.isArray(data.successfulIds)
      ? new Set(data.successfulIds)
      : undefined;
    const reportedFailures = Array.isArray(data.failedIds)
      ? new Set(data.failedIds)
      : new Set();
    const successfulIds: string[] = [];
    const failedIds: string[] = [];
    for (const op of operations) {
      if (
        !reportedFailures.has(op.id) &&
        (reportedSuccesses
          ? reportedSuccesses.has(op.id)
          : data.success !== false)
      ) {
        successfulIds.push(op.id);
      } else {
        failedIds.push(op.id);
      }
    }
    return {
      success: data.success !== false && failedIds.length === 0,
      successfulIds,
      failedIds,
      errors: data.errors,
    };
  }

  /**
   * Pulls delta changes from the self-hosted sync backend since a given timestamp or cursor.
   */
  async fetchChanges(
    sinceTimestamp: number,
    _scope?: Record<string, any>,
    options?: RemoteRequestOptions,
  ): Promise<DeltaChanges> {
    const tablesParam = encodeURIComponent(this.tables.join(','));
    const url = `${this.url}?tables=${tablesParam}&since=${encodeURIComponent(String(sinceTimestamp))}`;

    const response = await this.fetchFn(url, {
      method: 'GET',
      headers: this.getRequestHeaders(),
      signal: options?.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Self-hosted sync pull failed (${response.status}): ${errText}`,
      );
    }

    const data = await response.json();
    const nextCursor =
      typeof data.cursor === 'number' ? data.cursor : sinceTimestamp;
    this.lastPollCursor = Math.max(this.lastPollCursor, nextCursor);
    const deltas: DeltaChanges = data.changes ?? {
      timestamp: nextCursor,
      changes: [],
    };
    if (typeof data.cursor === 'number') {
      deltas.timestamp = data.cursor;
    }
    if (data.hasMore !== undefined && deltas.hasMore === undefined) {
      deltas.hasMore = Boolean(data.hasMore);
    }
    return deltas;
  }

  /**
   * Subscribes to live server changes via periodic polling.
   */
  subscribeToLiveChanges(
    callback: (changes: DeltaChanges) => void,
    scope?:
      | Record<string, any>
      | (() => Record<string, any> | Promise<Record<string, any>>),
  ): () => void {
    if (scope) {
      this.syncScope = scope;
    }
    this.activeSubscribers.add(callback);

    if (this.wsUrl && typeof this.WebSocketImpl === 'function') {
      if (!this.ws) {
        this.connectWebSocket();
      }
    } else if (this.sseUrl && typeof this.EventSourceImpl === 'function') {
      if (!this.sse) {
        this.connectSse();
      }
    } else if (!this.pollTimer) {
      this.startPolling();
    }

    return () => {
      this.activeSubscribers.delete(callback);
      if (this.activeSubscribers.size === 0) {
        if (this.pollTimer) {
          clearInterval(this.pollTimer);
          this.pollTimer = undefined;
        }
        if (this.ws) {
          try {
            this.ws.close();
          } catch {}
          this.ws = undefined;
        }
        if (this.sse) {
          try {
            this.sse.close();
          } catch {}
          this.sse = undefined;
        }
      }
    };
  }

  private connectSse(): void {
    if (!this.sseUrl || typeof this.EventSourceImpl !== 'function') return;
    const urlWithAuth = this.token
      ? `${this.sseUrl}${this.sseUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(this.token)}`
      : this.sseUrl;
    const source = new this.EventSourceImpl(urlWithAuth);
    this.sse = source;

    source.onmessage = () => {
      this.fetchChanges(this.lastPollCursor, this.syncScope)
        .then((deltas) => {
          if (deltas.changes.length > 0) {
            this.activeSubscribers.forEach((cb) => cb(deltas));
          }
        })
        .catch(() => {});
    };

    source.onerror = () => {
      try {
        source.close();
      } catch {}
      this.sse = undefined;
      if (this.activeSubscribers.size > 0 && !this.pollTimer) {
        this.startPolling();
      }
    };
  }

  private connectWebSocket(): void {
    if (!this.wsUrl || typeof this.WebSocketImpl !== 'function') return;
    const urlWithAuth = this.token
      ? `${this.wsUrl}${this.wsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(this.token)}`
      : this.wsUrl;
    const socket = new this.WebSocketImpl(urlWithAuth);
    this.ws = socket;

    socket.onmessage = (event: MessageEvent) => {
      try {
        const parsed =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        const changes: DeltaChanges = parsed?.changes ?? parsed;
        if (changes && typeof changes === 'object') {
          for (const subscriber of this.activeSubscribers) {
            try {
              subscriber(changes);
            } catch {}
          }
        }
      } catch {}
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = undefined;
      }
      if (this.activeSubscribers.size > 0 && !this.pollTimer) {
        this.startPolling();
      }
    };
  }

  private startPolling(): void {
    this.pollTimer = setInterval(async () => {
      if (this.activeSubscribers.size === 0) return;
      try {
        const changes = await this.fetchChanges(this.lastPollCursor);
        const hasChanges = Object.values(changes).some(
          (rows) => Array.isArray(rows) && rows.length > 0,
        );
        if (hasChanges) {
          for (const subscriber of this.activeSubscribers) {
            try {
              subscriber(changes);
            } catch {}
          }
        }
      } catch {}
    }, this.pollIntervalMs);
  }

  setSyncScope(
    scope?:
      | Record<string, any>
      | (() => Record<string, any> | Promise<Record<string, any>>),
  ): void {
    this.syncScope = scope;
  }

  /**
   * Executes a remote function call or RPC across self-hosted endpoints.
   */
  async call<T = any>(
    functionName: string,
    args: Record<string, any> = {},
  ): Promise<T> {
    const actionEndpoints: Record<string, string> = {
      email: '/email',
      'backups/create': '/backups/create',
      'backups/list': '/backups',
      'crons/toggle': '/crons/toggle',
      'crons/daily': '/crons/daily',
    };
    const normalized = functionName
      .replace(/^functions\//, '')
      .replace('email:send', 'email')
      .replace('convexBackups:listMyBackups', 'backups/list')
      .replace('convexBackups:createBackup', 'backups/create')
      .replace('automations:listMine', 'crons')
      .replace('automations:setEnabled', 'crons/toggle')
      .replace(':', '/');

    if (normalized === 'backups/list' || normalized === 'crons') {
      const isBackups = normalized === 'backups/list';
      const endpoint = isBackups ? '/backups' : '/crons';
      const fullUrl = `${this.url}${endpoint}`;
      const response = await this.fetchFn(fullUrl, {
        method: 'GET',
        headers: this.getRequestHeaders(),
      });
      if (!response.ok) {
        const errText = await response.text().catch(() => response.statusText);
        throw new Error(
          `Self-hosted function call "${functionName}" failed (${response.status}): ${errText}`,
        );
      }
      const data = await response.json();
      return (isBackups
        ? data.archives || data.backups || []
        : data.automations || []) as unknown as T;
    }

    const endpoint = actionEndpoints[normalized] || `/${normalized}`;
    const fullUrl = `${this.url}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
    const response = await this.fetchFn(fullUrl, {
      method: 'POST',
      headers: this.getRequestHeaders(),
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Self-hosted function call "${functionName}" failed (${response.status}): ${errText}`,
      );
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
  }

  /**
   * Queries a remote function or view across self-hosted endpoints.
   */
  async queryRemote<T = any>(
    queryName: string,
    args: Record<string, any> = {},
  ): Promise<T> {
    if (
      queryName.includes('listMyBackups') ||
      queryName.includes('listBackups')
    ) {
      return (await this.listBackups()) as unknown as T;
    }
    if (
      queryName.includes('listMine') ||
      queryName.includes('listAutomations')
    ) {
      return (await this.listAutomations()) as unknown as T;
    }
    return this.call<T>(queryName, args);
  }

  /**
   * Lists cloud backup archives stored on self-hosted backend.
   */
  async listBackups(): Promise<RemoteBackupArchive[]> {
    const fullUrl = `${this.url}/backups`;
    const response = await this.fetchFn(fullUrl, {
      method: 'GET',
      headers: this.getRequestHeaders(),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Self-hosted listBackups failed (${response.status}): ${errText}`,
      );
    }
    const data = await response.json();
    return (data.archives || data.backups || []) as RemoteBackupArchive[];
  }

  /**
   * Gets a direct download URL for a file stored on self-hosted backend.
   */
  async getDownloadUrl(fileIdOrKey: string): Promise<string | null> {
    if (!fileIdOrKey) return null;
    return `${this.url}/backups/download/${encodeURIComponent(fileIdOrKey)}`;
  }

  /**
   * Lists automated cron jobs configured on self-hosted backend.
   */
  async listAutomations(): Promise<RemoteAutomationJob[]> {
    const fullUrl = `${this.url}/crons`;
    const response = await this.fetchFn(fullUrl, {
      method: 'GET',
      headers: this.getRequestHeaders(),
    });
    if (!response.ok) {
      return [];
    }
    const data = await response.json();
    return (data.automations || []) as RemoteAutomationJob[];
  }

  /**
   * Enables or disables an automated cron job on self-hosted backend.
   */
  async setAutomationEnabled(jobId: string, enabled: boolean): Promise<void> {
    const fullUrl = `${this.url}/crons/toggle`;
    const response = await this.fetchFn(fullUrl, {
      method: 'POST',
      headers: this.getRequestHeaders(),
      body: JSON.stringify({ jobId, enabled }),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(
        `Self-hosted setAutomationEnabled failed (${response.status}): ${errText}`,
      );
    }
  }

  /**
   * Creates a `SelfHostedStorageUploader` bound to this adapter's URL, token, and fetch.
   * Automatically invoked by `LocalFirstClient` when `storage: { autoRemote: true }`.
   */
  createStorageUploader(
    options: Partial<Omit<SelfHostedStorageOptions, 'defaultBucket'>> & {
      bucket?: string;
    } = {},
  ): SelfHostedStorageUploader {
    if ('defaultBucket' in options) {
      throw new Error(
        'createStorageUploader option defaultBucket was removed; use bucket.',
      );
    }
    return createSelfHostedStorage({
      baseUrl: options.baseUrl ?? (() => this.url),
      getToken: options.getToken ?? (() => this.token),
      fetch: options.fetch ?? this.fetchFn,
      defaultBucket: options.bucket ?? 'public',
      uploadPath: options.uploadPath,
      filesPath: options.filesPath,
      signPath: options.signPath,
      bucketsPath: options.bucketsPath,
      movePath: options.movePath,
    });
  }
}

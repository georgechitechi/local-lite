import { LocalDBAdapter } from '../adapters/local/index.js';
import { DBExecutable } from '../core/schema-manager.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import { deleteAndCount, parseJsonSafe } from '../utils/sql.js';
import { generateUUID } from '../utils/uuid.js';
import {
  ActionDefinition,
  ActionFilterOptions,
  ActionHandler,
  ActionHandlerContext,
  ActionManagerOptions,
  ActionPruneOptions,
  ActionRecord,
  ActionStatus,
  EmailHandler,
  EmailPayload,
  EnqueueActionOptions,
  FlushActionsResult,
  SendEmailOptions,
} from './types.js';

export * from './types.js';

export const DEFAULT_ACTIONS_TABLE = '_local_actions';

const ACTION_COLUMNS =
  'id, action, payload, idempotency_key, status, created_at, expires_at, executed_at, retry_count, max_retries, last_error, result';

export function mapActionRow(r: any): ActionRecord {
  return {
    id: r.id,
    action: r.action,
    payload: parseJsonSafe(r.payload, {}),
    idempotencyKey: r.idempotency_key ?? null,
    status: r.status as ActionStatus,
    createdAt: Number(r.created_at || 0),
    expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
    executedAt: r.executed_at != null ? Number(r.executed_at) : null,
    retryCount: Number(r.retry_count || 0),
    maxRetries: Number(r.max_retries ?? 3),
    lastError: r.last_error ?? null,
    result: parseJsonSafe(r.result, null),
  };
}

export class ActionStore {
  static async ensureSchema(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
  ): Promise<void> {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${tableName} (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        payload TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        status TEXT NOT NULL DEFAULT 'PENDING',
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        executed_at INTEGER,
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 3,
        last_error TEXT,
        result TEXT
      );`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_status ON ${tableName} (status, created_at);`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_idempotency ON ${tableName} (idempotency_key);`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_action ON ${tableName} (action, status);`,
    );
  }

  static async resetStaleExecuting(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
  ): Promise<void> {
    await db.execute(
      `UPDATE ${tableName} SET status = 'PENDING' WHERE status = 'EXECUTING';`,
    );
  }

  static async insertRecord(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    record: ActionRecord,
  ): Promise<void> {
    await db.execute(
      `INSERT INTO ${tableName} (
        id, action, payload, idempotency_key, status, created_at, expires_at, executed_at, retry_count, max_retries, last_error, result
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        record.id,
        record.action,
        typeof record.payload === 'string'
          ? record.payload
          : JSON.stringify(record.payload ?? {}),
        record.idempotencyKey ?? null,
        record.status,
        record.createdAt,
        record.expiresAt ?? null,
        record.executedAt ?? null,
        record.retryCount,
        record.maxRetries,
        record.lastError ?? null,
        record.result
          ? typeof record.result === 'string'
            ? record.result
            : JSON.stringify(record.result)
          : null,
      ],
    );
  }

  static async findById(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    id: string,
  ): Promise<ActionRecord | null> {
    const rows = await db.execute(
      `SELECT ${ACTION_COLUMNS} FROM ${tableName} WHERE id = ? LIMIT 1;`,
      [id],
    );
    return rows && rows.length > 0 ? mapActionRow(rows[0]) : null;
  }

  static async findByIdempotencyKey(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    key: string,
  ): Promise<ActionRecord | null> {
    const rows = await db.execute(
      `SELECT ${ACTION_COLUMNS} FROM ${tableName} WHERE idempotency_key = ? LIMIT 1;`,
      [key],
    );
    return rows && rows.length > 0 ? mapActionRow(rows[0]) : null;
  }

  static async getPending(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    limit: number = 50,
  ): Promise<ActionRecord[]> {
    const rows = await db.execute(
      `SELECT ${ACTION_COLUMNS} FROM ${tableName} WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT ?;`,
      [limit],
    );
    return (rows || []).map(mapActionRow);
  }

  static async updateStatus(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    id: string,
    status: ActionStatus,
    updates: {
      executedAt?: number | null;
      retryCount?: number;
      lastError?: string | null;
      result?: any;
    } = {},
  ): Promise<void> {
    const sets: string[] = ['status = ?'];
    const params: any[] = [status];

    if (updates.executedAt !== undefined) {
      sets.push('executed_at = ?');
      params.push(updates.executedAt);
    }
    if (updates.retryCount !== undefined) {
      sets.push('retry_count = ?');
      params.push(updates.retryCount);
    }
    if (updates.lastError !== undefined) {
      sets.push('last_error = ?');
      params.push(updates.lastError);
    }
    if (updates.result !== undefined) {
      sets.push('result = ?');
      params.push(updates.result ? JSON.stringify(updates.result) : null);
    }

    params.push(id);
    await db.execute(
      `UPDATE ${tableName} SET ${sets.join(', ')} WHERE id = ?;`,
      params,
    );
  }

  static async list(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    filter: ActionFilterOptions = {},
  ): Promise<ActionRecord[]> {
    const conditions: string[] = [];
    const params: any[] = [];

    const addInOrEq = (col: string, val: string | string[] | undefined) => {
      if (!val) return;
      if (Array.isArray(val)) {
        if (val.length === 0) return;
        conditions.push(`${col} IN (${val.map(() => '?').join(', ')})`);
        params.push(...val);
      } else {
        conditions.push(`${col} = ?`);
        params.push(val);
      }
    };
    addInOrEq('status', filter.status as string | string[] | undefined);
    addInOrEq('action', filter.action);

    const whereClause =
      conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    let limitClause = '';
    if (filter.limit !== undefined) {
      limitClause = ` LIMIT ?`;
      params.push(filter.limit);
      if (filter.offset !== undefined) {
        limitClause += ` OFFSET ?`;
        params.push(filter.offset);
      }
    }

    const rows = await db.execute(
      `SELECT ${ACTION_COLUMNS} FROM ${tableName}${whereClause} ORDER BY created_at DESC${limitClause};`,
      params,
    );
    return (rows || []).map(mapActionRow);
  }

  static async cancel(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    id: string,
  ): Promise<boolean> {
    await db.execute(
      `UPDATE ${tableName} SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING';`,
      [id],
    );
    const rows = await db.execute(
      `SELECT status FROM ${tableName} WHERE id = ? LIMIT 1;`,
      [id],
    );
    return rows?.[0]?.status === 'CANCELLED';
  }

  static async prune(
    db: DBExecutable,
    tableName: string = DEFAULT_ACTIONS_TABLE,
    options: ActionPruneOptions = {},
  ): Promise<number> {
    const now = Date.now();
    const rules: Array<[ActionStatus, number | undefined, string]> = [
      [
        'COMPLETED',
        options.completedOlderThanMs,
        'executed_at IS NOT NULL AND executed_at <= ?',
      ],
      ['FAILED', options.failedOlderThanMs, 'created_at <= ?'],
      ['EXPIRED', options.expiredOlderThanMs, 'created_at <= ?'],
      ['CANCELLED', options.cancelledOlderThanMs, 'created_at <= ?'],
    ];
    let deleted = 0;
    for (const [status, ageMs, colCond] of rules) {
      if (ageMs !== undefined) {
        deleted += await deleteAndCount(
          db,
          `DELETE FROM ${tableName} WHERE status = '${status}' AND ${colCond};`,
          [now - ageMs],
        );
      }
    }
    return deleted;
  }
}

export class ActionManager {
  private db: LocalDBAdapter;
  private events: EventEmitter;
  private isOnlineFn: () => Promise<boolean>;
  private options: ActionManagerOptions;
  private tableName: string;
  private handlers = new Map<string, ActionHandler<any, any>>();
  private definitions = new Map<string, ActionDefinition<any, any>>();
  private rateLimitTimestamps: number[] = [];
  private flushRerunRequested = false;
  private networkUnsubscribe?: () => void;
  private flushPromise?: Promise<FlushActionsResult>;

  constructor(
    db: LocalDBAdapter,
    events: EventEmitter,
    isOnline: () => Promise<boolean>,
    options: ActionManagerOptions = {},
  ) {
    this.db = db;
    this.events = events;
    this.isOnlineFn = isOnline;
    this.options = {
      defaultMaxRetries: 3,
      autoFlushOnOnline: true,
      autoFlushOnEnqueue: false,
      ...options,
    };
    this.tableName = options.tableName || DEFAULT_ACTIONS_TABLE;

    if (this.options.network && this.options.autoFlushOnOnline) {
      let lastOnline: boolean | undefined = undefined;
      this.networkUnsubscribe = this.options.network.subscribe((online) => {
        if (online && lastOnline === false) {
          this.flush().catch(() => {});
        }
        lastOnline = online;
      });
    }
  }

  stop(): void {
    this.networkUnsubscribe?.();
    this.networkUnsubscribe = undefined;
  }

  async initialize(): Promise<void> {
    await ActionStore.ensureSchema(this.db, this.tableName);
    await ActionStore.resetStaleExecuting(this.db, this.tableName);
  }

  async enqueue<TPayload = unknown, TResult = unknown>(
    opts: EnqueueActionOptions<TPayload>,
  ): Promise<ActionRecord<TPayload, TResult>> {
    if (!opts.action || typeof opts.action !== 'string') {
      throw new Error('Action name is required and must be a string');
    }

    let payload = opts.payload;
    const definition = this.definitions.get(opts.action);
    if (definition?.schema) {
      const validator = definition.schema as any;
      if (typeof validator.safeParse === 'function') {
        const res = validator.safeParse(payload);
        if (!res.success) {
          const errDetail = res.error?.message || JSON.stringify(res.error);
          throw new Error(
            `Schema validation failed for action '${opts.action}': ${errDetail}`,
          );
        }
        payload = res.data ?? payload;
      } else if (typeof validator.parse === 'function') {
        payload = validator.parse(payload);
      } else if (typeof validator === 'function') {
        const res = await validator(payload);
        if (res === false) {
          throw new Error(
            `Schema validation failed for action '${opts.action}'`,
          );
        }
        if (typeof res === 'object' && res !== null) {
          payload = res;
        }
      }
    }

    if (opts.idempotencyKey) {
      const existing = await ActionStore.findByIdempotencyKey(
        this.db,
        this.tableName,
        opts.idempotencyKey,
      );
      if (existing) return existing as ActionRecord<TPayload, TResult>;
    }

    const now = Date.now();
    const expiresAt =
      opts.expiresAt !== undefined
        ? opts.expiresAt
        : opts.ttlMs !== undefined
          ? now + opts.ttlMs
          : this.options.defaultTtlMs !== undefined
            ? now + this.options.defaultTtlMs
            : null;

    const record: ActionRecord<TPayload, TResult> = {
      id: generateUUID(),
      action: opts.action,
      payload,
      idempotencyKey: opts.idempotencyKey ?? null,
      status: 'PENDING',
      createdAt: now,
      expiresAt,
      executedAt: null,
      retryCount: 0,
      maxRetries: opts.maxRetries ?? this.options.defaultMaxRetries ?? 3,
      lastError: null,
      result: null,
    };

    await ActionStore.insertRecord(this.db, this.tableName, record);
    this.events.emit('action:enqueued', record);

    if (this.options.autoFlushOnEnqueue) {
      this.flush().catch(() => {});
    }

    return record;
  }

  async sendEmail(
    options: SendEmailOptions,
  ): Promise<ActionRecord<EmailPayload, any>> {
    const { idempotencyKey, ttlMs, expiresAt, maxRetries, ...emailPayload } =
      options;
    if (!emailPayload.to) throw new Error("Email 'to' recipient is required");
    if (!emailPayload.subject) throw new Error("Email 'subject' is required");

    return this.enqueue<EmailPayload>({
      action: 'send_email',
      payload: emailPayload,
      idempotencyKey,
      ttlMs,
      expiresAt,
      maxRetries,
    });
  }

  defineAction<TPayload = unknown, TResult = unknown>(
    definition: ActionDefinition<TPayload, TResult>,
  ): () => void {
    if (!definition.name) throw new Error('Action definition name is required');
    this.definitions.set(definition.name, definition);
    if (definition.handler) {
      this.registerHandler(definition.name, definition.handler);
    }
    return () => {
      if (this.definitions.get(definition.name) === definition) {
        this.definitions.delete(definition.name);
      }
    };
  }

  registerHandler<TPayload = unknown, TResult = unknown>(
    action: string,
    handler: ActionHandler<TPayload, TResult>,
  ): () => void {
    this.handlers.set(action, handler);
    return () => {
      if (this.handlers.get(action) === handler) {
        this.handlers.delete(action);
      }
    };
  }

  registerEmailHandler(handler: EmailHandler): () => void {
    return this.registerHandler<EmailPayload>('send_email', (record, context) =>
      handler(record.payload, record, context),
    );
  }

  async flush(): Promise<FlushActionsResult> {
    if (this.flushPromise) {
      this.flushRerunRequested = true;
      return this.flushPromise;
    }
    this.flushPromise = this.performFlush().finally(() => {
      this.flushPromise = undefined;
    });
    return this.flushPromise;
  }

  private async waitForRateLimit(): Promise<void> {
    if (!this.options.rateLimit) return;
    const { max, windowMs } = this.options.rateLimit;
    while (true) {
      const now = Date.now();
      this.rateLimitTimestamps = this.rateLimitTimestamps.filter(
        (t) => now - t < windowMs,
      );
      if (this.rateLimitTimestamps.length < max) {
        this.rateLimitTimestamps.push(now);
        return;
      }
      const waitTime = Math.max(
        10,
        windowMs - (now - this.rateLimitTimestamps[0]) + 5,
      );
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  private async processAction(
    action: ActionRecord,
    context: ActionHandlerContext,
    result: FlushActionsResult,
  ): Promise<void> {
    result.processed++;
    if (action.expiresAt && action.expiresAt <= Date.now()) {
      await ActionStore.updateStatus(
        this.db,
        this.tableName,
        action.id,
        'EXPIRED',
      );
      result.expired++;
      this.events.emit('action:expired', { ...action, status: 'EXPIRED' });
      return;
    }

    const handler = this.handlers.get(action.action);
    if (!handler) {
      result.skipped++;
      return;
    }

    await ActionStore.updateStatus(
      this.db,
      this.tableName,
      action.id,
      'EXECUTING',
    );
    this.events.emit('action:executing', { ...action, status: 'EXECUTING' });

    await this.waitForRateLimit();

    try {
      const res = await handler(action, context);
      const executedAt = Date.now();
      await ActionStore.updateStatus(
        this.db,
        this.tableName,
        action.id,
        'COMPLETED',
        { executedAt, result: res ?? null },
      );
      result.completed++;
      this.events.emit('action:completed', {
        ...action,
        status: 'COMPLETED',
        executedAt,
        result: res ?? null,
      });
    } catch (err: any) {
      const nextRetry = action.retryCount + 1;
      const isFinalFailure = nextRetry >= action.maxRetries;
      const newStatus = isFinalFailure ? 'FAILED' : 'PENDING';
      const errorMsg = err instanceof Error ? err.message : String(err);

      await ActionStore.updateStatus(
        this.db,
        this.tableName,
        action.id,
        newStatus,
        { retryCount: nextRetry, lastError: errorMsg },
      );

      if (isFinalFailure) {
        result.failed++;
        this.events.emit('action:failed', {
          ...action,
          status: 'FAILED',
          retryCount: nextRetry,
          lastError: errorMsg,
        });
      } else {
        this.events.emit('action:retry', {
          ...action,
          status: 'PENDING',
          retryCount: nextRetry,
          lastError: errorMsg,
        });
      }
    }
  }

  private async performFlush(): Promise<FlushActionsResult> {
    const result: FlushActionsResult = {
      processed: 0,
      completed: 0,
      failed: 0,
      expired: 0,
      skipped: 0,
    };

    do {
      this.flushRerunRequested = false;
      if (!(await this.isOnline())) break;

      const pending = await ActionStore.getPending(this.db, this.tableName, 50);
      if (pending.length === 0) break;

      const context: ActionHandlerContext = {
        db: this.db,
        isOnline: this.isOnlineFn,
      };
      const concurrency = Math.max(1, this.options.concurrency ?? 1);
      if (concurrency === 1) {
        for (const action of pending) {
          await this.processAction(action, context, result);
        }
      } else {
        let index = 0;
        const workers = Array.from(
          { length: Math.min(concurrency, pending.length) },
          async () => {
            while (index < pending.length) {
              const item = pending[index++];
              if (item) await this.processAction(item, context, result);
            }
          },
        );
        await Promise.all(workers);
      }
    } while (this.flushRerunRequested);

    return result;
  }

  async get(id: string): Promise<ActionRecord | null> {
    return ActionStore.findById(this.db, this.tableName, id);
  }

  async list(filter?: ActionFilterOptions): Promise<ActionRecord[]> {
    return ActionStore.list(this.db, this.tableName, filter);
  }

  async cancel(id: string): Promise<boolean> {
    const cancelled = await ActionStore.cancel(this.db, this.tableName, id);
    if (cancelled) this.events.emit('action:cancelled', { id });
    return cancelled;
  }

  async prune(options?: ActionPruneOptions): Promise<number> {
    return ActionStore.prune(this.db, this.tableName, options);
  }

  async isOnline(): Promise<boolean> {
    try {
      return await this.isOnlineFn();
    } catch {
      return true;
    }
  }
}

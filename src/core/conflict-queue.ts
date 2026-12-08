import type { LocalDBAdapter } from '../adapters/local/index.js';
import type {
  ConflictContext,
  ConflictResolution,
  ConflictResolver,
  SyncOp,
} from './types.js';
import { generateUUID } from '../utils/uuid.js';

export type ConflictQueueStatus = 'PENDING' | 'RESOLVED' | 'DISMISSED';

export interface ConflictQueueRecord {
  id: string;
  tableName: string;
  rowId: string;
  localOperation: SyncOp | null;
  remoteOperation: SyncOp;
  localRow: Record<string, unknown> | null;
  localPayload: Record<string, unknown> | null;
  remotePayload: Record<string, unknown> | null;
  localTimestamp: number | null;
  remoteTimestamp: number | null;
  status: ConflictQueueStatus;
  resolutionChoice: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface ConflictResolutionClientLike {
  getPrimaryKey(): string;
  insert(
    tableName: string,
    payload: Record<string, any>,
    options?: any,
  ): Promise<any>;
  update(
    tableName: string,
    rowId: string,
    payload: Record<string, any>,
    options?: any,
  ): Promise<any>;
  delete(tableName: string, rowId: string, options?: any): Promise<any>;
}

export type ManualConflictChoice =
  'local' | 'remote' | { merged: Record<string, unknown> };

const CONFLICT_COLUMNS =
  'id, table_name, row_id, local_operation, remote_operation, local_row_json, local_payload_json, remote_payload_json, local_timestamp, remote_timestamp, status, resolution_choice, created_at, resolved_at';

function parseJsonSafe(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    return JSON.parse(String(raw)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function mapConflictRow(r: Record<string, any>): ConflictQueueRecord {
  return {
    id: String(r.id),
    tableName: String(r.table_name),
    rowId: String(r.row_id),
    localOperation: r.local_operation ? (r.local_operation as SyncOp) : null,
    remoteOperation: r.remote_operation as SyncOp,
    localRow: parseJsonSafe(r.local_row_json),
    localPayload: parseJsonSafe(r.local_payload_json),
    remotePayload: parseJsonSafe(r.remote_payload_json),
    localTimestamp:
      r.local_timestamp != null ? Number(r.local_timestamp) : null,
    remoteTimestamp:
      r.remote_timestamp != null ? Number(r.remote_timestamp) : null,
    status: (r.status as ConflictQueueStatus) ?? 'PENDING',
    resolutionChoice: r.resolution_choice ? String(r.resolution_choice) : null,
    createdAt: Number(r.created_at),
    resolvedAt: r.resolved_at != null ? Number(r.resolved_at) : null,
  };
}

/**
 * Persistent conflict queue backed by `_sync_conflicts` for apps that surface
 * unresolved sync conflicts in a UI and let users choose local, remote, or merged values.
 */
export class ConflictQueueManager {
  private initialized = false;
  private pendingWrites = new Set<Promise<unknown>>();

  constructor(private readonly db: LocalDBAdapter) {}

  /** Waits for any queued background conflict writes (e.g. from createManualConflictResolver) to persist. */
  async flush(): Promise<void> {
    while (this.pendingWrites.size > 0) {
      await Promise.allSettled(Array.from(this.pendingWrites));
    }
  }

  /**
   * Schedules conflict persistence outside an active SQLite transaction to avoid
   * re-entrant transaction deadlocks when called from inside `ConflictResolver`.
   */
  enqueueConflict(context: ConflictContext): void {
    const task = Promise.resolve()
      .then(() => this.recordConflict(context))
      .finally(() => {
        this.pendingWrites.delete(task);
      });
    this.pendingWrites.add(task);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS _sync_conflicts (
        id TEXT PRIMARY KEY,
        table_name TEXT NOT NULL,
        row_id TEXT NOT NULL,
        local_operation TEXT,
        remote_operation TEXT NOT NULL,
        local_row_json TEXT,
        local_payload_json TEXT,
        remote_payload_json TEXT,
        local_timestamp INTEGER,
        remote_timestamp INTEGER,
        status TEXT NOT NULL DEFAULT 'PENDING',
        resolution_choice TEXT,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      )
    `);
    await this.db.execute(
      `CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON _sync_conflicts (status, created_at DESC)`,
    );
    await this.db.execute(
      `CREATE INDEX IF NOT EXISTS idx_sync_conflicts_row ON _sync_conflicts (table_name, row_id, status)`,
    );
    this.initialized = true;
  }

  async recordConflict(context: ConflictContext): Promise<ConflictQueueRecord> {
    await this.initialize();
    const id = generateUUID();
    const createdAt = Date.now();
    const localOp = context.localOutboxRecord?.operation ?? null;
    const remoteOp = context.remoteChange.operation;
    const localRow =
      (context.localRow as Record<string, unknown> | null) ?? null;
    const localPayload =
      (context.localOutboxRecord?.payload as Record<string, unknown> | null) ??
      null;
    const remotePayload =
      (context.remoteChange.payload as Record<string, unknown> | null) ?? null;
    const localTs = context.localOutboxRecord?.timestamp ?? null;
    const remoteTs = context.remoteChange.timestamp ?? null;

    await this.db.execute(
      `INSERT INTO _sync_conflicts (
        id, table_name, row_id, local_operation, remote_operation,
        local_row_json, local_payload_json, remote_payload_json,
        local_timestamp, remote_timestamp, status, resolution_choice, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, NULL)`,
      [
        id,
        context.tableName,
        context.rowId,
        localOp,
        remoteOp,
        localRow ? JSON.stringify(localRow) : null,
        localPayload ? JSON.stringify(localPayload) : null,
        remotePayload ? JSON.stringify(remotePayload) : null,
        localTs,
        remoteTs,
        createdAt,
      ],
    );

    return {
      id,
      tableName: context.tableName,
      rowId: context.rowId,
      localOperation: localOp,
      remoteOperation: remoteOp,
      localRow,
      localPayload,
      remotePayload,
      localTimestamp: localTs,
      remoteTimestamp: remoteTs,
      status: 'PENDING',
      resolutionChoice: null,
      createdAt,
      resolvedAt: null,
    };
  }

  async listConflicts(options?: {
    status?: ConflictQueueStatus;
    tableName?: string;
    limit?: number;
  }): Promise<ConflictQueueRecord[]> {
    await this.flush();
    await this.initialize();
    const where: string[] = [];
    const params: unknown[] = [];
    if (options?.status) {
      where.push('status = ?');
      params.push(options.status);
    }
    if (options?.tableName) {
      where.push('table_name = ?');
      params.push(options.tableName);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limitSql =
      typeof options?.limit === 'number' && options.limit > 0
        ? `LIMIT ${Math.floor(options.limit)}`
        : '';
    const rows = await this.db.execute(
      `SELECT ${CONFLICT_COLUMNS} FROM _sync_conflicts ${whereSql} ORDER BY created_at DESC ${limitSql}`,
      params,
    );
    return (rows ?? []).map(mapConflictRow);
  }

  async getConflict(id: string): Promise<ConflictQueueRecord | null> {
    await this.flush();
    await this.initialize();
    const rows = await this.db.execute(
      `SELECT ${CONFLICT_COLUMNS} FROM _sync_conflicts WHERE id = ? LIMIT 1`,
      [id],
    );
    return rows?.[0] ? mapConflictRow(rows[0]) : null;
  }

  async getPendingCount(): Promise<number> {
    await this.flush();
    await this.initialize();
    const rows = await this.db.execute(
      `SELECT COUNT(*) AS count FROM _sync_conflicts WHERE status = 'PENDING'`,
    );
    return Number(rows?.[0]?.count ?? 0);
  }

  async resolveConflict(
    client: ConflictResolutionClientLike,
    id: string,
    choice: ManualConflictChoice,
  ): Promise<ConflictQueueRecord | null> {
    await this.initialize();
    const conflict = await this.getConflict(id);
    if (!conflict || conflict.status !== 'PENDING') return null;

    const pk = client.getPrimaryKey();
    let choiceLabel: string;

    if (choice === 'local') {
      choiceLabel = 'local';
      // Local row is already preserved when using default fallback 'keep-local';
      // if local payload exists, touch it so it syncs cleanly.
      if (conflict.localOperation === 'DELETE') {
        await client.delete(conflict.tableName, conflict.rowId);
      } else if (conflict.localPayload) {
        await client.update(
          conflict.tableName,
          conflict.rowId,
          conflict.localPayload,
        );
      }
    } else if (choice === 'remote') {
      choiceLabel = 'remote';
      if (conflict.remoteOperation === 'DELETE') {
        await client.delete(conflict.tableName, conflict.rowId, {
          skipOutbox: true,
        });
      } else if (conflict.remotePayload) {
        await client.insert(
          conflict.tableName,
          { ...conflict.remotePayload, [pk]: conflict.rowId },
          { skipOutbox: true },
        );
      }
    } else {
      choiceLabel = 'merged';
      await client.update(conflict.tableName, conflict.rowId, choice.merged);
    }

    const resolvedAt = Date.now();
    await this.db.execute(
      `UPDATE _sync_conflicts SET status = 'RESOLVED', resolution_choice = ?, resolved_at = ? WHERE id = ?`,
      [choiceLabel, resolvedAt, id],
    );

    return {
      ...conflict,
      status: 'RESOLVED',
      resolutionChoice: choiceLabel,
      resolvedAt,
    };
  }

  async dismissConflict(id: string): Promise<boolean> {
    await this.flush();
    await this.initialize();
    const existing = await this.db.execute(
      `SELECT id FROM _sync_conflicts WHERE id = ? LIMIT 1`,
      [id],
    );
    if (!existing || existing.length === 0) return false;
    await this.db.execute(
      `UPDATE _sync_conflicts SET status = 'DISMISSED', resolved_at = ? WHERE id = ?`,
      [Date.now(), id],
    );
    return true;
  }
}

/**
 * Creates a ConflictResolver that records every conflict into `ConflictQueueManager`
 * while temporarily applying `provisionalResolution` (default: 'keep-local') until
 * the user resolves it manually via `queue.resolveConflict()`.
 */
export function createManualConflictResolver(
  queue: ConflictQueueManager,
  provisionalResolution: Extract<
    ConflictResolution,
    'keep-local' | 'apply-remote'
  > = 'keep-local',
): ConflictResolver {
  return (context: ConflictContext): ConflictResolution => {
    queue.enqueueConflict(context);
    return provisionalResolution;
  };
}

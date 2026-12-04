import { RemoteDBAdapter, RemoteRequestOptions } from './index.js';
import {
  DeltaChange,
  DeltaChanges,
  PushResult,
  SyncOperation,
} from '../../core/types.js';
import { escapeIdentifier } from '../../utils/sql.js';

export interface PostgresQueryResult<T = Record<string, unknown>> {
  rows: T[];
}

export interface PostgresExecutor {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<PostgresQueryResult<T>>;
}

export interface PostgresRemoteAdapterOptions {
  /** Any `pg.Pool`, `pg.Client`, `@vercel/postgres`, or Drizzle-compatible query executor. */
  executor: PostgresExecutor;
  /** Tables to sync during pullChanges. */
  tables: string[];
  /** Primary key column name (default: 'id'). */
  primaryKey?: string;
  /** Timestamp column used for incremental pulls (default: 'updated_at'). */
  updatedAtColumn?: string;
  /** Optional PostgreSQL schema prefix (default: 'public'). */
  schema?: string;
  /** Maximum rows read per table in one pull page. Default: 500. */
  pageSize?: number;
}

/**
 * Turnkey PostgreSQL RemoteDBAdapter for Node/Serverless backends (pg, Vercel Postgres, Drizzle).
 */
export class PostgresRemoteAdapter implements RemoteDBAdapter {
  private executor: PostgresExecutor;
  private tables: string[];
  private primaryKey: string;
  private updatedAtColumn: string;
  private schema: string;
  private pageSize: number;
  private pullPositions = new Map<
    string,
    { timestamp: number; rowId: string }
  >();
  private syncScope?:
    | Record<string, unknown>
    | (() => Record<string, unknown> | Promise<Record<string, unknown>>);

  constructor(options: PostgresRemoteAdapterOptions) {
    this.executor = options.executor;
    this.tables = options.tables;
    this.primaryKey = options.primaryKey ?? 'id';
    this.updatedAtColumn = options.updatedAtColumn ?? 'updated_at';
    this.schema = options.schema ?? 'public';
    this.pageSize = Math.max(
      1,
      Math.min(5000, Math.floor(options.pageSize ?? 500)),
    );
  }

  private qualTable(table: string): string {
    return `${escapeIdentifier(this.schema)}.${escapeIdentifier(table)}`;
  }

  setSyncScope(
    scope?:
      | Record<string, any>
      | (() => Record<string, any> | Promise<Record<string, any>>),
  ): void {
    this.syncScope = scope;
    this.pullPositions.clear();
  }

  async pushChanges(
    operations: SyncOperation[],
    _options?: RemoteRequestOptions,
  ): Promise<PushResult> {
    const successfulIds: string[] = [];
    const failedIds: string[] = [];

    for (const op of operations) {
      const tableRef = this.qualTable(op.tableName);
      const pkCol = escapeIdentifier(this.primaryKey);
      const tsCol = escapeIdentifier(this.updatedAtColumn);

      try {
        const incomingTimestamp = Number.isFinite(op.timestamp)
          ? op.timestamp
          : Date.now();
        if (op.operation === 'DELETE') {
          await this.executor.query(
            `UPDATE ${tableRef} SET "deleted" = true, ${tsCol} = $1 WHERE ${pkCol} = $2 AND (${tsCol} IS NULL OR ${tsCol} < $1)`,
            [incomingTimestamp, op.rowId],
          );
        } else {
          const payload = { ...(op.payload ?? {}) };
          if (payload[this.primaryKey] === undefined) {
            payload[this.primaryKey] = op.rowId;
          }
          if (payload[this.updatedAtColumn] === undefined) {
            payload[this.updatedAtColumn] = incomingTimestamp;
          }

          const cols = Object.keys(payload);
          const colIdents = cols.map(escapeIdentifier).join(', ');
          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
          const values = cols.map((c) => payload[c]);
          const updateSet = cols
            .filter((c) => c !== this.primaryKey)
            .map(
              (c) => `${escapeIdentifier(c)} = EXCLUDED.${escapeIdentifier(c)}`,
            )
            .join(', ');

          const sql = updateSet
            ? `INSERT INTO ${tableRef} (${colIdents}) VALUES (${placeholders}) ON CONFLICT (${pkCol}) DO UPDATE SET ${updateSet} WHERE ${tableRef}.${tsCol} IS NULL OR ${tableRef}.${tsCol} < EXCLUDED.${tsCol}`
            : `INSERT INTO ${tableRef} (${colIdents}) VALUES (${placeholders}) ON CONFLICT (${pkCol}) DO NOTHING`;

          await this.executor.query(sql, values);
        }
        successfulIds.push(op.id);
      } catch {
        failedIds.push(op.id);
      }
    }

    return {
      success: failedIds.length === 0,
      successfulIds,
      failedIds,
    };
  }

  async fetchChanges(
    sinceTimestamp: number,
    scope?: Record<string, unknown>,
    _options?: RemoteRequestOptions,
  ): Promise<DeltaChanges> {
    const resolvedScope =
      scope ??
      (typeof this.syncScope === 'function'
        ? await this.syncScope()
        : this.syncScope);

    const changes: DeltaChange[] = [];
    let maxTimestamp = sinceTimestamp;
    let hasMore = false;
    const tsCol = escapeIdentifier(this.updatedAtColumn);

    for (const table of this.tables) {
      const tableRef = this.qualTable(table);
      const position = this.pullPositions.get(table);
      const params: unknown[] = [];
      const whereParts: string[] = [];
      if (position) {
        params.push(position.timestamp, position.timestamp, position.rowId);
        whereParts.push(
          `(${tsCol} > $1 OR (${tsCol} = $2 AND ${escapeIdentifier(this.primaryKey)} > $3))`,
        );
      } else {
        params.push(sinceTimestamp);
        whereParts.push(`${tsCol} > $1`);
      }

      if (resolvedScope && typeof resolvedScope === 'object') {
        for (const [k, v] of Object.entries(resolvedScope)) {
          if (v !== undefined) {
            params.push(v);
            whereParts.push(`${escapeIdentifier(k)} = $${params.length}`);
          }
        }
      }

      const pkCol = escapeIdentifier(this.primaryKey);
      const orderBy = `ORDER BY ${tsCol} ASC, ${pkCol} ASC LIMIT $${params.length + 1}`;
      params.push(this.pageSize + 1);
      const sql = `SELECT * FROM ${tableRef} WHERE ${whereParts.join(' AND ')} ${orderBy}`;
      const res = await this.executor.query(sql, params);
      const rows = res.rows ?? [];
      const tableHasMore = rows.length > this.pageSize;
      hasMore ||= tableHasMore;
      const pageRows = tableHasMore ? rows.slice(0, this.pageSize) : rows;
      for (const row of pageRows) {
        const ts = Number(row?.[this.updatedAtColumn]) || Date.now();
        if (ts > maxTimestamp) maxTimestamp = ts;
        const isDeleted =
          row?.deleted === true ||
          row?.deleted === 1 ||
          row?.deleted === 'true';
        changes.push({
          tableName: table,
          rowId: String(row?.[this.primaryKey] ?? ''),
          operation: isDeleted ? 'DELETE' : 'UPDATE',
          payload: isDeleted ? null : row,
          timestamp: ts,
        });
      }
      if (tableHasMore && pageRows.length > 0) {
        const last = pageRows[pageRows.length - 1];
        this.pullPositions.set(table, {
          timestamp: Number(last?.[this.updatedAtColumn]) || maxTimestamp,
          rowId: String(last?.[this.primaryKey] ?? ''),
        });
      } else {
        this.pullPositions.delete(table);
      }
    }

    if (!hasMore) {
      this.pullPositions.clear();
      return { timestamp: maxTimestamp, changes, hasMore: false };
    }
    // While additional pages remain, keep the durable checkpoint at `sinceTimestamp`
    // so a restart mid-pagination cannot skip unfinished tables, and advance in-memory
    // pagination via `pullPositions`.
    const safeTimestamp = Math.max(sinceTimestamp, maxTimestamp);
    return { timestamp: safeTimestamp, changes, hasMore: true };
  }

  subscribeToLiveChanges(
    _callback: (changes: DeltaChanges) => void,
    scope?:
      | Record<string, unknown>
      | (() => Record<string, unknown> | Promise<Record<string, unknown>>),
  ): () => void {
    if (scope) {
      this.syncScope = scope;
    }
    return () => {};
  }
}

import type {
  DeltaChange,
  DeltaChanges,
  SyncOperation,
  SyncOp,
} from '../core/types.js';
import type { LocalDBAdapter } from '../adapters/local/index.js';
import type { ApiEndpoint, ApiRequestContext } from './index.js';
import { createCorsHeaders, verifySecretHeader } from '../utils/http.js';
import {
  gzipDecode,
  PayloadTooLargeError,
  supportsGzipStreams,
} from '../utils/compression.js';

export interface ServerSyncRecord {
  rowId: string;
  tableName: string;
  payload: Record<string, any>;
  timestamp: number;
  operation: SyncOp;
  cursor: number;
}

export interface ServerSyncStorage {
  /**
   * Applies client mutations to the server store atomically using Last-Write-Wins.
   */
  applyOperations(
    operations: SyncOperation[],
    serverTime?: number,
  ): Promise<{
    applied: number;
    successfulIds: string[];
    serverTime: number;
    cursor: number;
  }>;

  /**
   * Fetches delta changes across tables since a given cursor or timestamp.
   */
  getDeltas(
    tables: string[],
    since: number,
    limit?: number,
  ): Promise<{
    changes: DeltaChanges;
    cursor: number;
    hasMore: boolean;
    serverTime: number;
  }>;
}

/**
 * In-memory server sync storage.
 * Ideal for development, testing, serverless functions, or lightweight microservices.
 */
export class MemoryServerSyncStorage implements ServerSyncStorage {
  private tables = new Map<string, Map<string, ServerSyncRecord>>();
  private changeLog: ServerSyncRecord[] = [];
  private monotonicCursor = 0;
  private maxChangeLogEntries: number;

  constructor(options: { maxChangeLogEntries?: number } = {}) {
    this.maxChangeLogEntries = options.maxChangeLogEntries ?? 10000;
  }

  async applyOperations(
    operations: SyncOperation[],
    overrideTime?: number,
  ): Promise<{
    applied: number;
    successfulIds: string[];
    serverTime: number;
    cursor: number;
  }> {
    const serverTime = overrideTime ?? Date.now();
    let applied = 0;
    const successfulIds: string[] = [];

    for (const op of operations) {
      if (!op.tableName || !op.rowId) continue;

      if (!this.tables.has(op.tableName)) {
        this.tables.set(op.tableName, new Map());
      }
      const tableMap = this.tables.get(op.tableName)!;
      const existing = tableMap.get(String(op.rowId));

      const opTime = op.timestamp ?? serverTime;
      // Last-Write-Wins: if existing record is newer than the operation, keep existing
      // and re-emit it in the changelog with a fresh cursor so stale/losing clients heal on pull.
      if (existing && existing.timestamp > opTime) {
        this.monotonicCursor += 1;
        const healed: ServerSyncRecord = {
          ...existing,
          cursor: this.monotonicCursor,
        };
        tableMap.set(healed.rowId, healed);
        this.changeLog.push(healed);
        successfulIds.push(op.id);
        continue;
      }

      this.monotonicCursor += 1;
      const isDelete = op.operation === 'DELETE';
      const recordPayload = isDelete
        ? { id: op.rowId, deleted: true }
        : { ...(existing?.payload || {}), ...(op.payload || {}), id: op.rowId };

      const record: ServerSyncRecord = {
        rowId: String(op.rowId),
        tableName: op.tableName,
        payload: recordPayload,
        timestamp: Math.max(opTime, serverTime),
        operation: op.operation,
        cursor: this.monotonicCursor,
      };

      tableMap.set(record.rowId, record);
      this.changeLog.push(record);
      applied += 1;
      successfulIds.push(op.id);
    }

    if (
      Number.isFinite(this.maxChangeLogEntries) &&
      this.maxChangeLogEntries > 0 &&
      this.changeLog.length > this.maxChangeLogEntries
    ) {
      this.changeLog.splice(
        0,
        this.changeLog.length - this.maxChangeLogEntries,
      );
    }

    return { applied, successfulIds, serverTime, cursor: this.monotonicCursor };
  }

  async getDeltas(
    tables: string[],
    since: number,
    limit: number = 1000,
  ): Promise<{
    changes: DeltaChanges;
    cursor: number;
    hasMore: boolean;
    serverTime: number;
  }> {
    const serverTime = Date.now();

    // Use monotonic cursor when `since` is within the current cursor range;
    // only fall back to wall-clock timestamp if the client cursor is ahead of
    // this in-memory instance (e.g. after a server restart).
    const useCursorFilter = since <= this.monotonicCursor;
    const tableSet = tables.length > 0 ? new Set(tables) : null;
    const paged: ServerSyncRecord[] = [];
    let hasMore = false;

    let startIndex = 0;
    if (useCursorFilter && this.changeLog.length > 0) {
      // Binary search for the first entry with cursor > since (O(log N))
      let lo = 0;
      let hi = this.changeLog.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.changeLog[mid].cursor <= since) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      startIndex = lo;
    }

    for (let i = startIndex; i < this.changeLog.length; i++) {
      const entry = this.changeLog[i];
      if (tableSet && !tableSet.has(entry.tableName)) continue;
      if (useCursorFilter ? entry.cursor > since : entry.timestamp > since) {
        if (paged.length < limit) {
          paged.push(entry);
        } else {
          hasMore = true;
          break;
        }
      }
    }

    // Deduplicate by (tableName, rowId) to return the most recent delta for each row
    const latestMap = new Map<string, ServerSyncRecord>();
    let maxCursor = since;

    for (const entry of paged) {
      const key = `${entry.tableName}:${entry.rowId}`;
      latestMap.set(key, entry);
      if (entry.cursor > maxCursor) maxCursor = entry.cursor;
      // Only fall back to wall-clock timestamp if the client's cursor is ahead of
      // this in-memory instance (e.g. after a server restart).
      if (since > this.monotonicCursor && entry.timestamp > maxCursor) {
        maxCursor = entry.timestamp;
      }
    }

    const deltaList: DeltaChange[] = Array.from(latestMap.values()).map(
      (entry) => ({
        tableName: entry.tableName,
        operation: entry.operation,
        rowId: entry.rowId,
        payload: entry.payload,
        timestamp: entry.timestamp,
      }),
    );

    return {
      changes: {
        timestamp: serverTime,
        changes: deltaList,
      },
      cursor: maxCursor,
      hasMore,
      serverTime,
    };
  }

  /**
   * Resets all in-memory tables and logs.
   */
  clear(): void {
    this.tables.clear();
    this.changeLog = [];
    this.monotonicCursor = 0;
  }
}

export interface SQLiteServerSyncStorageOptions {
  /**
   * Optional maximum changelog entries to retain. Older entries are compacted after writes.
   */
  maxChangeLogEntries?: number;
}

/**
 * Persistent SQLite-backed ServerSyncStorage for production self-hosted sync servers.
 * Works with any LocalDBAdapter (e.g. BetterSQLite3Adapter, NodeSQLiteAdapter, LibSQLAdapter).
 */
export class SQLiteServerSyncStorage implements ServerSyncStorage {
  private initPromise?: Promise<void>;
  private maxChangeLogEntries?: number;

  constructor(
    private db: LocalDBAdapter,
    options: SQLiteServerSyncStorageOptions = {},
  ) {
    this.maxChangeLogEntries = options.maxChangeLogEntries ?? 10000;
  }

  private async ensureSchema(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await this.db.execute(
          `CREATE TABLE IF NOT EXISTS _sync_server_records (
            table_name TEXT NOT NULL,
            row_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            timestamp INTEGER NOT NULL,
            operation TEXT NOT NULL,
            cursor INTEGER NOT NULL,
            PRIMARY KEY (table_name, row_id)
          );`,
        );
        await this.db.execute(
          `CREATE TABLE IF NOT EXISTS _sync_server_changelog (
            cursor INTEGER PRIMARY KEY AUTOINCREMENT,
            table_name TEXT NOT NULL,
            row_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            timestamp INTEGER NOT NULL,
            operation TEXT NOT NULL
          );`,
        );
        await this.db.execute(
          `CREATE INDEX IF NOT EXISTS idx_sync_srv_log_table_cursor ON _sync_server_changelog (table_name, cursor);`,
        );
      })().catch((err) => {
        this.initPromise = undefined;
        throw err;
      });
    }
    await this.initPromise;
  }

  async applyOperations(
    operations: SyncOperation[],
    overrideTime?: number,
  ): Promise<{
    applied: number;
    successfulIds: string[];
    serverTime: number;
    cursor: number;
  }> {
    await this.ensureSchema();
    const serverTime = overrideTime ?? Date.now();
    let applied = 0;
    const successfulIds: string[] = [];
    let latestCursor = 0;

    await this.db.transaction(async (tx) => {
      for (const op of operations) {
        if (!op.tableName || !op.rowId) continue;
        const rowId = String(op.rowId);

        const existingRows = await tx.execute(
          `SELECT payload, timestamp, operation FROM _sync_server_records WHERE table_name = ? AND row_id = ? LIMIT 1`,
          [op.tableName, rowId],
        );
        const existing = existingRows?.[0];
        const opTime = op.timestamp ?? serverTime;

        if (existing && Number(existing.timestamp) > opTime) {
          // Re-emit winning server record into changelog with a fresh cursor so losing/stale clients heal on pull
          const healInsert = await tx.execute(
            `INSERT INTO _sync_server_changelog (table_name, row_id, payload, timestamp, operation) VALUES (?, ?, ?, ?, ?)`,
            [
              op.tableName,
              rowId,
              existing.payload,
              Number(existing.timestamp),
              existing.operation,
            ],
          );
          let healCursor = Number(healInsert?.[0]?.lastInsertRowid ?? 0);
          if (!healCursor) {
            const maxRows = await tx.execute(
              `SELECT MAX(cursor) AS cursor FROM _sync_server_changelog`,
            );
            healCursor = Number(maxRows?.[0]?.cursor ?? 0);
          }
          await tx.execute(
            `UPDATE _sync_server_records SET cursor = ? WHERE table_name = ? AND row_id = ?`,
            [healCursor, op.tableName, rowId],
          );
          latestCursor = Math.max(latestCursor, healCursor);
          successfulIds.push(op.id);
          continue;
        }

        let existingPayload: Record<string, any> = {};
        if (existing?.payload) {
          try {
            existingPayload =
              typeof existing.payload === 'string'
                ? JSON.parse(existing.payload)
                : existing.payload;
          } catch {
            existingPayload = {};
          }
        }

        const isDelete = op.operation === 'DELETE';
        const recordPayload = isDelete
          ? { id: op.rowId, deleted: true }
          : { ...existingPayload, ...(op.payload || {}), id: op.rowId };
        const serializedPayload = JSON.stringify(recordPayload);
        const recordTimestamp = Math.max(opTime, serverTime);

        const insertRes = await tx.execute(
          `INSERT INTO _sync_server_changelog (table_name, row_id, payload, timestamp, operation) VALUES (?, ?, ?, ?, ?)`,
          [
            op.tableName,
            rowId,
            serializedPayload,
            recordTimestamp,
            op.operation,
          ],
        );

        let cursor = Number(insertRes?.[0]?.lastInsertRowid ?? 0);
        if (!cursor) {
          const maxRows = await tx.execute(
            `SELECT MAX(cursor) AS cursor FROM _sync_server_changelog`,
          );
          cursor = Number(maxRows?.[0]?.cursor ?? 0);
        }

        await tx.execute(
          `INSERT INTO _sync_server_records (table_name, row_id, payload, timestamp, operation, cursor)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (table_name, row_id) DO UPDATE SET
             payload = excluded.payload,
             timestamp = excluded.timestamp,
             operation = excluded.operation,
             cursor = excluded.cursor`,
          [
            op.tableName,
            rowId,
            serializedPayload,
            recordTimestamp,
            op.operation,
            cursor,
          ],
        );

        latestCursor = Math.max(latestCursor, cursor);
        applied += 1;
        successfulIds.push(op.id);
      }

      if (
        this.maxChangeLogEntries !== undefined &&
        Number.isFinite(this.maxChangeLogEntries) &&
        this.maxChangeLogEntries > 0 &&
        latestCursor > this.maxChangeLogEntries
      ) {
        await tx.execute(
          `DELETE FROM _sync_server_changelog WHERE cursor <= ?`,
          [latestCursor - this.maxChangeLogEntries],
        );
      }
    });

    if (latestCursor === 0) {
      const maxRows = await this.db.execute(
        `SELECT MAX(cursor) AS cursor FROM _sync_server_changelog`,
      );
      latestCursor = Number(maxRows?.[0]?.cursor ?? 0);
    }

    return { applied, successfulIds, serverTime, cursor: latestCursor };
  }

  async getDeltas(
    tables: string[],
    since: number,
    limit: number = 1000,
  ): Promise<{
    changes: DeltaChanges;
    cursor: number;
    hasMore: boolean;
    serverTime: number;
  }> {
    await this.ensureSchema();
    const serverTime = Date.now();
    const safeLimit = Math.max(1, Math.floor(limit));

    const maxRows = await this.db.execute(
      `SELECT MAX(cursor) AS maxCursor FROM _sync_server_changelog`,
    );
    const currentMaxCursor = Number(maxRows?.[0]?.maxCursor ?? 0);
    const useCursorFilter = since <= currentMaxCursor;

    const params: any[] = [since];
    let whereClause = useCursorFilter ? `cursor > ?` : `timestamp > ?`;
    if (tables.length > 0) {
      const placeholders = tables.map(() => '?').join(', ');
      whereClause += ` AND table_name IN (${placeholders})`;
      params.push(...tables);
    }
    params.push(safeLimit + 1);

    const rows = await this.db.execute(
      `SELECT cursor, table_name, row_id, payload, timestamp, operation
       FROM _sync_server_changelog
       WHERE ${whereClause}
       ORDER BY cursor ASC
       LIMIT ?`,
      params,
    );

    const hasMore = rows.length > safeLimit;
    const paged = hasMore ? rows.slice(0, safeLimit) : rows;

    const latestMap = new Map<string, DeltaChange>();
    let maxCursor = since;

    for (const row of paged) {
      let parsedPayload: Record<string, any> = {};
      try {
        parsedPayload =
          typeof row.payload === 'string'
            ? JSON.parse(row.payload)
            : (row.payload ?? {});
      } catch {
        parsedPayload = {};
      }

      const key = `${row.table_name}:${row.row_id}`;
      const ts = Number(row.timestamp);
      const cur = Number(row.cursor);
      latestMap.set(key, {
        tableName: row.table_name,
        operation: row.operation as SyncOp,
        rowId: row.row_id,
        payload: parsedPayload,
        timestamp: ts,
      });
      if (useCursorFilter) {
        if (cur > maxCursor) maxCursor = cur;
      } else {
        if (ts > maxCursor) maxCursor = ts;
      }
    }

    const deltaList = Array.from(latestMap.values());
    return {
      changes: {
        timestamp: serverTime,
        changes: deltaList,
        hasMore,
      },
      cursor: maxCursor,
      hasMore,
      serverTime,
    };
  }

  /**
   * Compacts older changelog entries, retaining the most recent `retentionCount` rows.
   */
  async compactChangeLog(retentionCount: number = 10000): Promise<void> {
    await this.ensureSchema();
    if (!Number.isFinite(retentionCount) || retentionCount < 0) return;
    const maxRows = await this.db.execute(
      `SELECT MAX(cursor) AS cursor FROM _sync_server_changelog`,
    );
    const maxCursor = Number(maxRows?.[0]?.cursor ?? 0);
    if (maxCursor > retentionCount) {
      await this.db.execute(
        `DELETE FROM _sync_server_changelog WHERE cursor <= ?`,
        [maxCursor - retentionCount],
      );
    }
  }
}

export interface ServerSyncEndpointOptions {
  /**
   * Optional secret token expected in `Authorization: Bearer <token>` or `x-sync-secret`.
   */
  secret?: string;

  /**
   * Explicitly allow unauthenticated access. Only use for a private local
   * development server; the secure default is to require `secret` or `authHandler`.
   */
  allowUnauthenticated?: boolean;

  /** Maximum JSON request size in bytes. Default: 2 MiB. */
  maxRequestBytes?: number;

  /** Maximum number of mutations accepted in one push. Default: 1000. */
  maxOperations?: number;

  /** Maximum number of deltas returned per pull. Default: 500. */
  maxPullLimit?: number;

  /**
   * Storage backend for server sync data. Default: MemoryServerSyncStorage instance.
   */
  storage?: ServerSyncStorage;

  /**
   * CORS allowed origin. Default: '*'
   */
  corsOrigin?: string;

  /**
   * Hook called before applying mutations to authorize or mutate incoming operations.
   */
  onBeforePush?: (
    operations: SyncOperation[],
    request: Request,
    auth?: any,
  ) => Promise<SyncOperation[] | void> | SyncOperation[] | void;

  /**
   * Custom authentication / authorization validator (e.g. JWT, OAuth, RLS user).
   * If returns false, returns 401 Unauthorized. If returns user data, passes to hooks.
   */
  authHandler?: (request: Request) => Promise<any> | any;

  /**
   * Hook called before pulling deltas to filter or scope the query (e.g. for Row-Level Security).
   */
  onBeforePull?: (
    tables: string[],
    since: number,
    limit: number,
    request: Request,
    auth?: any,
  ) =>
    | Promise<{
        tables?: string[];
        since?: number;
        limit?: number;
        filter?: any;
      } | void>
    | { tables?: string[]; since?: number; limit?: number; filter?: any }
    | void;
}

/**
 * Creates turnkey push and pull API endpoints for self-hosted multi-device data synchronization.
 */
export function createSyncEndpoint(
  options: ServerSyncEndpointOptions = {},
): ApiEndpoint {
  const storage = options.storage || new MemoryServerSyncStorage();
  const maxRequestBytes = Math.max(
    1024,
    Math.floor(options.maxRequestBytes ?? 2 * 1024 * 1024),
  );
  const maxOperations = Math.max(1, Math.floor(options.maxOperations ?? 1000));
  const maxPullLimit = Math.max(1, Math.floor(options.maxPullLimit ?? 500));
  const corsHeaders = createCorsHeaders(
    options.corsOrigin,
    'GET, POST, OPTIONS',
    'Content-Type, Content-Encoding, Authorization, x-sync-secret',
  );

  const parseBoundedInteger = (
    value: unknown,
    fallback: number,
    minimum: number,
    maximum: number,
  ): number | null => {
    if (value === undefined || value === null || value === '') return fallback;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
      return null;
    }
    return parsed;
  };

  const verifyAuth = async (request: Request): Promise<any> => {
    if (options.authHandler) {
      const authUser = await options.authHandler(request);
      if (!authUser) return false;
      return authUser;
    }
    if (!options.secret) return options.allowUnauthenticated === true;
    return verifySecretHeader(request, options.secret, 'x-sync-secret')
      ? { type: 'admin', isAdmin: true }
      : false;
  };

  // POST: Push batch of mutations (or combined push+pull batch)
  const handlePost = async ({
    request,
  }: ApiRequestContext<unknown>): Promise<Response> => {
    const auth = await verifyAuth(request);
    if (!auth) {
      return Response.json(
        { error: 'Unauthorized: Invalid sync authentication' },
        { status: 401, headers: corsHeaders },
      );
    }

    let body: any;
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > maxRequestBytes) {
      return Response.json(
        { error: 'Payload Too Large' },
        { status: 413, headers: corsHeaders },
      );
    }
    try {
      const contentEncoding = (
        request.headers.get('content-encoding') || ''
      ).toLowerCase();
      let rawText: string;

      if (contentEncoding.includes('gzip')) {
        if (!supportsGzipStreams()) {
          return Response.json(
            { error: 'Unsupported Media Type: gzip not supported in runtime' },
            { status: 415, headers: corsHeaders },
          );
        }
        const compressed = new Uint8Array(await request.arrayBuffer());
        if (compressed.byteLength > maxRequestBytes) {
          return Response.json(
            { error: 'Payload Too Large' },
            { status: 413, headers: corsHeaders },
          );
        }
        const decompressed = await gzipDecode(compressed, maxRequestBytes);
        rawText = new TextDecoder().decode(decompressed);
      } else {
        rawText = await request.text();
        if (new TextEncoder().encode(rawText).byteLength > maxRequestBytes) {
          return Response.json(
            { error: 'Payload Too Large' },
            { status: 413, headers: corsHeaders },
          );
        }
      }
      body = JSON.parse(rawText);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return Response.json(
          { error: 'Payload Too Large' },
          { status: 413, headers: corsHeaders },
        );
      }
      return Response.json(
        { error: 'Bad Request: Invalid JSON body' },
        { status: 400, headers: corsHeaders },
      );
    }

    let operations: SyncOperation[] = Array.isArray(body?.operations)
      ? body.operations
      : [];
    if (operations.length > maxOperations) {
      return Response.json(
        { error: `Too many operations; maximum is ${maxOperations}.` },
        { status: 413, headers: corsHeaders },
      );
    }

    if (options.onBeforePush) {
      const modified = await options.onBeforePush(operations, request, auth);
      if (Array.isArray(modified)) operations = modified;
    }
    if (operations.length > maxOperations) {
      return Response.json(
        { error: `Too many operations; maximum is ${maxOperations}.` },
        { status: 413, headers: corsHeaders },
      );
    }

    if (Array.isArray(body?.tables)) {
      const initialSince = parseBoundedInteger(
        body.since,
        0,
        0,
        Number.MAX_SAFE_INTEGER,
      );
      const initialLimit = parseBoundedInteger(
        body.limit,
        maxPullLimit,
        1,
        maxPullLimit,
      );
      if (initialSince === null || initialLimit === null) {
        return Response.json(
          { error: 'Invalid since or limit.' },
          { status: 400, headers: corsHeaders },
        );
      }
    }

    const pushResult = await storage.applyOperations(operations);

    // If client requested a combined batch sync (push + pull in single roundtrip):
    if (Array.isArray(body?.tables)) {
      let tables = body.tables;
      let since = parseBoundedInteger(
        body.since,
        0,
        0,
        Number.MAX_SAFE_INTEGER,
      );
      let limit = parseBoundedInteger(
        body.limit,
        maxPullLimit,
        1,
        maxPullLimit,
      );
      if (since === null || limit === null) {
        return Response.json(
          { error: 'Invalid since or limit.' },
          { status: 400, headers: corsHeaders },
        );
      }
      if (options.onBeforePull) {
        const pullMod = await options.onBeforePull(
          tables,
          since,
          limit,
          request,
          auth,
        );
        if (pullMod?.tables) tables = pullMod.tables;
        if (pullMod?.since !== undefined) {
          const nextSince = parseBoundedInteger(
            pullMod.since,
            since,
            0,
            Number.MAX_SAFE_INTEGER,
          );
          if (nextSince === null) {
            return Response.json(
              { error: 'Invalid pull cursor.' },
              { status: 400, headers: corsHeaders },
            );
          }
          since = nextSince;
        }
        if (pullMod?.limit !== undefined) {
          const nextLimit = parseBoundedInteger(
            pullMod.limit,
            limit,
            1,
            maxPullLimit,
          );
          if (nextLimit === null) {
            return Response.json(
              { error: 'Invalid pull limit.' },
              { status: 400, headers: corsHeaders },
            );
          }
          limit = nextLimit;
        }
      }
      const pullResult = await storage.getDeltas(tables, since, limit);
      return Response.json(
        {
          success: true,
          push: pushResult,
          pull: pullResult,
        },
        { status: 200, headers: corsHeaders },
      );
    }

    return Response.json(
      {
        success: true,
        successfulIds: pushResult.successfulIds,
        processed: pushResult.applied,
        serverTime: pushResult.serverTime,
        cursor: pushResult.cursor,
      },
      { status: 200, headers: corsHeaders },
    );
  };

  // GET: Pull deltas since cursor/timestamp
  const handleGet = async ({
    request,
  }: ApiRequestContext<unknown>): Promise<Response> => {
    const auth = await verifyAuth(request);
    if (!auth) {
      return Response.json(
        { error: 'Unauthorized: Invalid sync authentication' },
        { status: 401, headers: corsHeaders },
      );
    }

    const url = new URL(request.url);
    const tablesParam = url.searchParams.get('tables');
    const sinceParam = url.searchParams.get('since');
    const limitParam = url.searchParams.get('limit');

    let tables = tablesParam
      ? tablesParam
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    let since = parseBoundedInteger(sinceParam, 0, 0, Number.MAX_SAFE_INTEGER);
    let limit = parseBoundedInteger(limitParam, maxPullLimit, 1, maxPullLimit);
    if (since === null || limit === null) {
      return Response.json(
        { error: 'Invalid since or limit.' },
        { status: 400, headers: corsHeaders },
      );
    }

    if (options.onBeforePull) {
      const pullMod = await options.onBeforePull(
        tables,
        since,
        limit,
        request,
        auth,
      );
      if (pullMod?.tables) tables = pullMod.tables;
      if (pullMod?.since !== undefined) {
        const nextSince = parseBoundedInteger(
          pullMod.since,
          since,
          0,
          Number.MAX_SAFE_INTEGER,
        );
        if (nextSince === null) {
          return Response.json(
            { error: 'Invalid pull cursor.' },
            { status: 400, headers: corsHeaders },
          );
        }
        since = nextSince;
      }
      if (pullMod?.limit !== undefined) {
        const nextLimit = parseBoundedInteger(
          pullMod.limit,
          limit,
          1,
          maxPullLimit,
        );
        if (nextLimit === null) {
          return Response.json(
            { error: 'Invalid pull limit.' },
            { status: 400, headers: corsHeaders },
          );
        }
        limit = nextLimit;
      }
    }

    const result = await storage.getDeltas(tables, since, limit);

    return Response.json(
      {
        success: true,
        changes: result.changes,
        cursor: result.cursor,
        hasMore: result.hasMore,
        serverTime: result.serverTime,
      },
      { status: 200, headers: corsHeaders },
    );
  };

  const handleOptions = async (): Promise<Response> => {
    return new Response(null, { status: 204, headers: corsHeaders });
  };

  return {
    POST: handlePost,
    GET: handleGet,
    OPTIONS: handleOptions,
  };
}

import type { LocalDBAdapter } from '../adapters/local/index.js';
import type { EventEmitter } from '../reactive/event-emitter.js';
import type { DeltaChange, DeltaChanges, WhereFilter } from './types.js';
import { matchesWhere } from './query.js';
import { escapeIdentifier } from '../utils/sql.js';

export interface ShapeClientLike {
  db: LocalDBAdapter;
  events: EventEmitter;
  getPrimaryKey(): string;
  findMany<T = any>(tableName: string, options?: any): Promise<T[]>;
}

export type DurationUnit = 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'y';
export type DurationString = `${number}${DurationUnit}`;

const DURATION_MULTIPLIERS: Record<DurationUnit, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
  y: 365 * 86_400_000,
};

/**
 * Parses a human-readable duration string (e.g. `'90d'`, `'12h'`, `'30m'`, `'2w'`, `'1y'`)
 * or raw millisecond number into milliseconds.
 */
export function parseDurationMs(value: number | DurationString): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError(`Invalid duration: ${value}`);
    }
    return value;
  }
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|y)\s*$/i.exec(value);
  if (!match) {
    throw new TypeError(
      `Invalid duration "${value}". Expected formats like "90d", "12h", "30m", "2w", "1y", or milliseconds.`,
    );
  }
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase() as DurationUnit;
  return Math.round(amount * DURATION_MULTIPLIERS[unit]);
}

export interface SyncShape {
  /** Target table governed by this shape. */
  table: string;
  /** Optional predicate filter (uses the same WhereFilter syntax as findMany). */
  where?: WhereFilter;
  /** Optional human-readable rolling time window (e.g. `'90d'`, `'12h'`, `'2w'`, `'1y'`, or ms). */
  maxAge?: number | DurationString;
  /** Optional rolling time window in ms (alias for `maxAge`). */
  maxAgeMs?: number;
  /** Timestamp column checked by `maxAge`/`maxAgeMs` and `maxRows` ordering. Default: `'updated_at'`. */
  timestampColumn?: string;
  /** Optional cap on local rows retained for this table (keeps newest by `timestampColumn`). */
  maxRows?: number;
}

export interface ShapePruneResult {
  table: string;
  evictedCount: number;
  dryRun?: boolean;
}

export interface ShapePruneOptions {
  /** Override current timestamp (ms). Default: `Date.now()`. */
  now?: number;
  /** When true, computes `evictedCount` without deleting any rows or emitting events. */
  dryRun?: boolean;
}

/**
 * Evaluates whether a single row satisfies a declarative `SyncShape`.
 */
export function matchesSyncShape(
  shape: SyncShape,
  row: Record<string, any> | null | undefined,
  now = Date.now(),
): boolean {
  if (!row || typeof row !== 'object') return false;

  const maxAgeMs =
    shape.maxAge !== undefined ? parseDurationMs(shape.maxAge) : shape.maxAgeMs;

  if (maxAgeMs !== undefined && maxAgeMs >= 0) {
    const tsCol = shape.timestampColumn ?? 'updated_at';
    const rawTs = row[tsCol];
    const ts =
      typeof rawTs === 'number'
        ? rawTs
        : typeof rawTs === 'string'
          ? Date.parse(rawTs) || Number(rawTs)
          : NaN;
    if (Number.isFinite(ts) && ts < now - maxAgeMs) {
      return false;
    }
  }

  if (shape.where) {
    return matchesWhere(row, shape.where);
  }

  return true;
}

/**
 * Manages declarative partial-sync "Shapes" with local-only eviction (`skipOutbox: true`).
 * Keeps mobile/web SQLite databases small and fast even when backend tables grow to millions of rows.
 */
export class SyncShapeManager {
  private shapes = new Map<string, SyncShape>();

  constructor(initialShapes: SyncShape[] = []) {
    for (const shape of initialShapes) {
      this.defineShape(shape);
    }
  }

  defineShape(shape: SyncShape): void {
    if (!shape.table || !shape.table.trim()) {
      throw new TypeError('SyncShape.table must be a non-empty string.');
    }
    const maxAgeMs =
      shape.maxAge !== undefined
        ? parseDurationMs(shape.maxAge)
        : shape.maxAgeMs;
    this.shapes.set(shape.table, { ...shape, maxAgeMs });
  }

  removeShape(table: string): void {
    this.shapes.delete(table);
  }

  getShape(table: string): SyncShape | undefined {
    return this.shapes.get(table);
  }

  listShapes(): SyncShape[] {
    return Array.from(this.shapes.values());
  }

  /**
   * Filters incoming remote `DeltaChanges` against registered shapes:
   * - Rows matching the shape pass through untouched.
   * - `DELETE` operations always pass through.
   * - `INSERT`/`UPDATE` rows outside the shape are converted into local-only `DELETE`s
   *   so previously cached rows that fall out of shape are evicted cleanly.
   */
  filterDeltas(deltas: DeltaChanges, now = Date.now()): DeltaChanges {
    if (
      !deltas.changes ||
      deltas.changes.length === 0 ||
      this.shapes.size === 0
    ) {
      return deltas;
    }

    const filtered: DeltaChange[] = [];
    for (const change of deltas.changes) {
      const shape = this.shapes.get(change.tableName);
      if (!shape || change.operation === 'DELETE') {
        filtered.push(change);
        continue;
      }

      if (matchesSyncShape(shape, change.payload, now)) {
        filtered.push(change);
      } else {
        // Row moved out of shape: evict locally without generating an outbox mutation
        filtered.push({
          ...change,
          operation: 'DELETE',
          payload: null,
        });
      }
    }

    return {
      ...deltas,
      changes: filtered,
    };
  }

  /**
   * Evicts local rows in `table` that fall outside its registered `SyncShape`
   * (`maxAgeMs`, `where`, and/or `maxRows`). Never writes to `sync_outbox`.
   */
  async pruneTable(
    client: ShapeClientLike,
    table: string,
    nowOrOptions: number | ShapePruneOptions = Date.now(),
  ): Promise<ShapePruneResult> {
    const now =
      typeof nowOrOptions === 'number'
        ? nowOrOptions
        : (nowOrOptions.now ?? Date.now());
    const dryRun =
      typeof nowOrOptions === 'object' && Boolean(nowOrOptions.dryRun);
    const shape = this.shapes.get(table);
    if (!shape)
      return { table, evictedCount: 0, ...(dryRun ? { dryRun: true } : {}) };

    const pk = client.getPrimaryKey();
    const tsCol = shape.timestampColumn ?? 'updated_at';
    const safeTable = escapeIdentifier(table);
    const safePk = escapeIdentifier(pk);
    const safeTs = escapeIdentifier(tsCol);
    const maxAgeMs =
      shape.maxAge !== undefined
        ? parseDurationMs(shape.maxAge)
        : shape.maxAgeMs;

    const evictIds = new Set<string>();

    // Fast SQL pushdown when no JS `where` filter is defined:
    // avoids loading full row payloads / JSON columns into JS memory.
    let handledBySql = false;
    if (!shape.where && client.db.supportsSqlPushdown !== false) {
      try {
        if (
          maxAgeMs === undefined &&
          shape.maxRows !== undefined &&
          shape.maxRows >= 0
        ) {
          // maxRows-only: SQLite returns ONLY the IDs past the cap
          const excess = await client.db.execute(
            `SELECT ${safePk} FROM ${safeTable} ORDER BY ${safeTs} DESC LIMIT -1 OFFSET ?`,
            [shape.maxRows],
          );
          for (const row of excess) {
            const id = row?.[pk];
            if (id !== undefined && id !== null) evictIds.add(String(id));
          }
          handledBySql = true;
        } else if (maxAgeMs !== undefined && maxAgeMs >= 0) {
          // Projection-only scan: fetch only (pk, tsCol) scalars without hydrating full rows
          const projected = await client.db.execute(
            `SELECT ${safePk}, ${safeTs} FROM ${safeTable}`,
          );
          const cutoff = now - maxAgeMs;
          const kept: Array<{ id: string; ts: number }> = [];
          for (const row of projected) {
            const id =
              row?.[pk] !== undefined && row?.[pk] !== null
                ? String(row[pk])
                : null;
            if (!id) continue;
            const rawTs = row[tsCol];
            const ts =
              typeof rawTs === 'number'
                ? rawTs
                : typeof rawTs === 'string'
                  ? Date.parse(rawTs) || Number(rawTs)
                  : NaN;
            if (Number.isFinite(ts) && ts < cutoff) {
              evictIds.add(id);
            } else {
              kept.push({ id, ts: Number.isFinite(ts) ? ts : 0 });
            }
          }
          if (
            shape.maxRows !== undefined &&
            shape.maxRows >= 0 &&
            kept.length > shape.maxRows
          ) {
            kept.sort((a, b) => b.ts - a.ts);
            for (let i = shape.maxRows; i < kept.length; i++) {
              evictIds.add(kept[i].id);
            }
          }
          handledBySql = true;
        }
      } catch {
        // Fallback to full-row scan (e.g. table/column not yet created or mock adapter)
        evictIds.clear();
        handledBySql = false;
      }
    }

    if (!handledBySql) {
      const rows = await client.findMany<Record<string, any>>(table, {
        includeDeleted: true,
      });
      if (rows.length === 0) return { table, evictedCount: 0 };

      const kept: Record<string, any>[] = [];

      for (const row of rows) {
        const id =
          row[pk] !== undefined && row[pk] !== null ? String(row[pk]) : null;
        if (!id) continue;
        if (!matchesSyncShape(shape, row, now)) {
          evictIds.add(id);
        } else {
          kept.push(row);
        }
      }

      if (
        shape.maxRows !== undefined &&
        shape.maxRows >= 0 &&
        kept.length > shape.maxRows
      ) {
        kept.sort((a, b) => Number(b[tsCol] ?? 0) - Number(a[tsCol] ?? 0));
        for (let i = shape.maxRows; i < kept.length; i++) {
          const id = kept[i][pk];
          if (id !== undefined && id !== null) evictIds.add(String(id));
        }
      }
    }

    if (evictIds.size === 0) {
      return { table, evictedCount: 0, ...(dryRun ? { dryRun: true } : {}) };
    }

    if (dryRun) {
      return { table, evictedCount: evictIds.size, dryRun: true };
    }

    const ids = Array.from(evictIds);
    const CHUNK = 500;
    await client.db.transaction(async (tx) => {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        const placeholders = chunk.map(() => '?').join(', ');
        await tx.execute(
          `DELETE FROM ${safeTable} WHERE ${safePk} IN (${placeholders})`,
          chunk,
        );
      }
    });

    for (const id of ids) {
      client.events.emit(table, {
        operation: 'DELETE',
        rowId: id,
        payload: null,
        source: 'remote',
      });
    }

    return { table, evictedCount: ids.length };
  }

  /**
   * Prunes all tables that have a registered `SyncShape`.
   */
  async pruneAll(
    client: ShapeClientLike,
    nowOrOptions: number | ShapePruneOptions = Date.now(),
  ): Promise<ShapePruneResult[]> {
    const results: ShapePruneResult[] = [];
    for (const table of this.shapes.keys()) {
      results.push(await this.pruneTable(client, table, nowOrOptions));
    }
    return results;
  }
}

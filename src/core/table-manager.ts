import { LocalTransaction } from '../adapters/local/index.js';
import { SyncOp } from './types.js';
import { escapeIdentifier } from '../utils/sql.js';
import { SchemaManager, formatValueForStorage } from './schema-manager.js';

export interface TableMutationOptions {
  autoSchema?: boolean;
  schemaManager?: SchemaManager;
  /**
   * Column to stamp with `touchValue` on local writes (e.g. 'updated_at').
   * - UPDATE: always overwritten (mirrors what remote adapters do on push).
   * - INSERT: only set when the payload does not already provide a value.
   * Skipped when the column does not exist and autoSchema is disabled.
   */
  touchColumn?: string | null;
  /** Value written to `touchColumn`. Default: current time as an ISO string. */
  touchValue?: any;
  /** Whether the underlying adapter supports multi-row VALUES (...), (...) syntax. Default: true. */
  supportsMultiRow?: boolean;
}

const defaultSchemaManager = new SchemaManager();
const sqlTemplateCache = new Map<string, string>();
const MAX_SQL_TEMPLATE_CACHE = 512;

function getCachedSql(key: string, build: () => string): string {
  const existing = sqlTemplateCache.get(key);
  if (existing !== undefined) return existing;
  if (sqlTemplateCache.size >= MAX_SQL_TEMPLATE_CACHE) {
    const oldest = sqlTemplateCache.keys().next().value;
    if (oldest !== undefined) sqlTemplateCache.delete(oldest);
  }
  const built = build();
  sqlTemplateCache.set(key, built);
  return built;
}

function formatPayload(
  payload: Record<string, any> | null,
): Record<string, any> {
  const formatted: Record<string, any> = {};
  if (payload && typeof payload === 'object') {
    for (const [k, v] of Object.entries(payload)) {
      formatted[k] = formatValueForStorage(v);
    }
  }
  return formatted;
}

async function withTouchedColumn(
  tx: LocalTransaction,
  sm: SchemaManager,
  tableName: string,
  operation: SyncOp,
  payload: Record<string, any> | null,
  options: TableMutationOptions,
): Promise<Record<string, any> | null> {
  const col = options.touchColumn as string;
  if (
    operation === 'INSERT' &&
    payload &&
    payload[col] !== undefined &&
    payload[col] !== null
  ) {
    return payload;
  }
  if (!options.autoSchema && !(await sm.tableHasColumn(tx, tableName, col))) {
    return payload;
  }
  return {
    ...(payload || {}),
    [col]: options.touchValue ?? new Date().toISOString(),
  };
}

export class TableManager {
  /**
   * Applies an insert, update, or delete mutation on a local data table.
   * If an INSERT is specified but the row already exists, it gracefully executes an UPDATE.
   * If an UPDATE is specified but the row does not exist, it inserts it.
   */
  static async applyMutation(
    tx: LocalTransaction,
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    primaryKey: string = 'id',
    options?: TableMutationOptions,
  ): Promise<void> {
    const safeTable = escapeIdentifier(tableName);
    const safePk = escapeIdentifier(primaryKey);
    const sm = options?.schemaManager ?? defaultSchemaManager;

    if (options?.autoSchema) {
      await sm.ensureTable(tx, tableName, primaryKey);
    }

    if (operation === 'DELETE') {
      await tx.execute(`DELETE FROM ${safeTable} WHERE ${safePk} = ?`, [rowId]);
      return;
    }

    if (options?.touchColumn) {
      payload = await withTouchedColumn(
        tx,
        sm,
        tableName,
        operation,
        payload,
        options,
      );
    }

    const formatted = options?.autoSchema
      ? await sm.ensureColumns(tx, tableName, payload, primaryKey)
      : formatPayload(payload);
    const rowData: Record<string, any> = { ...formatted, [primaryKey]: rowId };
    const keys = Object.keys(rowData);
    if (keys.length === 0) return;

    // Use atomic SQLite UPSERT (INSERT ... ON CONFLICT DO UPDATE) for INSERT,
    // and direct UPDATE when updating an existing row so omitted NOT NULL columns do not fail.
    const updateKeys = keys.filter((k) => k !== primaryKey);
    if (operation === 'UPDATE' && updateKeys.length > 0) {
      const updateSql = getCachedSql(
        `U\0${tableName}\0${primaryKey}\0${updateKeys.join('\0')}`,
        () => {
          const setClause = updateKeys
            .map((k) => `${escapeIdentifier(k)} = ?`)
            .join(', ');
          return `UPDATE ${safeTable} SET ${setClause} WHERE ${safePk} = ?`;
        },
      );
      const setValues = new Array(updateKeys.length + 1);
      for (let i = 0; i < updateKeys.length; i++) {
        setValues[i] = rowData[updateKeys[i]];
      }
      setValues[updateKeys.length] = rowId;
      const res = await tx.execute(updateSql, setValues);
      const meta = res?.[0];
      const changes =
        typeof meta?.changes === 'number'
          ? meta.changes
          : typeof meta?.rowsAffected === 'number'
            ? meta.rowsAffected
            : undefined;
      if (changes !== undefined) {
        if (changes > 0) return;
      } else {
        const existing = await TableManager.fetchRow(
          tx,
          tableName,
          rowId,
          primaryKey,
          options,
        );
        if (existing) return;
      }
    }

    const values = new Array(keys.length);
    for (let i = 0; i < keys.length; i++) {
      values[i] = rowData[keys[i]];
    }

    if (updateKeys.length > 0) {
      const upsertSql = getCachedSql(
        `I\0${tableName}\0${primaryKey}\0${keys.join('\0')}`,
        () => {
          const cols = keys.map((k) => escapeIdentifier(k)).join(', ');
          const placeholders = keys.map(() => '?').join(', ');
          const updateClause = updateKeys
            .map(
              (k) => `${escapeIdentifier(k)} = excluded.${escapeIdentifier(k)}`,
            )
            .join(', ');
          return `INSERT INTO ${safeTable} (${cols}) VALUES (${placeholders}) ON CONFLICT (${safePk}) DO UPDATE SET ${updateClause}`;
        },
      );
      await tx.execute(upsertSql, values);
    } else {
      const ignoreSql = getCachedSql(
        `G\0${tableName}\0${primaryKey}\0${keys.join('\0')}`,
        () => {
          const cols = keys.map((k) => escapeIdentifier(k)).join(', ');
          const placeholders = keys.map(() => '?').join(', ');
          return `INSERT OR IGNORE INTO ${safeTable} (${cols}) VALUES (${placeholders})`;
        },
      );
      await tx.execute(ignoreSql, values);
    }
  }

  /**
   * High-throughput bulk UPSERT for homogeneous INSERT batches (e.g. insertMany).
   * Ensures schema once, chunks multi-row VALUES statements within SQLite's parameter limit,
   * and falls back transparently to per-row applyMutation if a custom/mock adapter rejects multi-row syntax.
   */
  static async applyBulkInserts(
    tx: LocalTransaction,
    tableName: string,
    rows: Array<{ rowId: string; payload: Record<string, any> | null }>,
    primaryKey: string = 'id',
    options?: TableMutationOptions,
  ): Promise<void> {
    if (!rows || rows.length === 0) return;

    const safeTable = escapeIdentifier(tableName);
    const safePk = escapeIdentifier(primaryKey);
    const sm = options?.schemaManager ?? defaultSchemaManager;

    if (options?.autoSchema) {
      await sm.ensureTable(tx, tableName, primaryKey);
    }

    const touchCol = options?.touchColumn ?? null;
    const shouldTouch =
      Boolean(touchCol) &&
      (Boolean(options?.autoSchema) ||
        (await sm.tableHasColumn(tx, tableName, touchCol as string)));
    const touchValue = shouldTouch
      ? (options?.touchValue ?? new Date().toISOString())
      : undefined;

    // Collect union of all keys and ensure columns once
    const keySet = new Set<string>([primaryKey]);
    const samplePayload: Record<string, any> = {};
    for (const item of rows) {
      const p = item.payload;
      if (p && typeof p === 'object') {
        for (const k of Object.keys(p)) {
          keySet.add(k);
          if (
            samplePayload[k] === undefined &&
            p[k] !== undefined &&
            p[k] !== null
          ) {
            samplePayload[k] = p[k];
          }
        }
      }
    }
    if (shouldTouch && touchCol) {
      keySet.add(touchCol);
      if (samplePayload[touchCol] === undefined) {
        samplePayload[touchCol] = touchValue;
      }
    }

    if (options?.autoSchema) {
      await sm.ensureColumns(tx, tableName, samplePayload, primaryKey);
    }

    const keys = Array.from(keySet);
    const updateKeys = keys.filter((k) => k !== primaryKey);
    const colsSql = keys.map((k) => escapeIdentifier(k)).join(', ');
    const rowPlaceholder = `(${keys.map(() => '?').join(', ')})`;
    const conflictSuffix =
      updateKeys.length > 0
        ? ` ON CONFLICT (${safePk}) DO UPDATE SET ${updateKeys
            .map(
              (k) => `${escapeIdentifier(k)} = excluded.${escapeIdentifier(k)}`,
            )
            .join(', ')}`
        : '';
    const insertVerb =
      updateKeys.length > 0 ? 'INSERT INTO' : 'INSERT OR IGNORE INTO';

    // Stay safely under SQLite's 999 bind parameter limit
    const useMultiRow = options?.supportsMultiRow !== false;
    const chunkSize = useMultiRow
      ? Math.max(1, Math.min(250, Math.floor(900 / keys.length)))
      : 1;

    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const valueClauses: string[] = new Array(chunk.length);
      const params: any[] = [];

      for (let r = 0; r < chunk.length; r++) {
        valueClauses[r] = rowPlaceholder;
        const item = chunk[r];
        const p = item.payload;
        for (let c = 0; c < keys.length; c++) {
          const k = keys[c];
          if (k === primaryKey) {
            params.push(item.rowId);
          } else if (
            shouldTouch &&
            k === touchCol &&
            (!p || p[k] === undefined || p[k] === null)
          ) {
            params.push(formatValueForStorage(touchValue));
          } else {
            const rawVal = p ? p[k] : null;
            params.push(
              rawVal === undefined ? null : formatValueForStorage(rawVal),
            );
          }
        }
      }

      try {
        await tx.execute(
          `${insertVerb} ${safeTable} (${colsSql}) VALUES ${valueClauses.join(', ')}${conflictSuffix}`,
          params,
        );
      } catch {
        // Transparent fallback for mock drivers or custom adapters without multi-row upsert support
        for (const item of chunk) {
          await TableManager.applyMutation(
            tx,
            tableName,
            item.rowId,
            'INSERT',
            item.payload,
            primaryKey,
            options,
          );
        }
      }
    }
  }

  /**
   * Fetches an existing row from a local table by primary key.
   */
  static async fetchRow(
    tx: LocalTransaction,
    tableName: string,
    rowId: string,
    primaryKey: string = 'id',
    options?: TableMutationOptions,
  ): Promise<Record<string, any> | null> {
    const safeTable = escapeIdentifier(tableName);
    const safePk = escapeIdentifier(primaryKey);
    const sm = options?.schemaManager ?? defaultSchemaManager;

    if (options?.autoSchema) {
      await sm.ensureTable(tx, tableName, primaryKey);
    }

    const rows = await tx.execute(
      `SELECT * FROM ${safeTable} WHERE ${safePk} = ? LIMIT 1`,
      [rowId],
    );

    return rows && rows.length > 0 ? rows[0] : null;
  }
}

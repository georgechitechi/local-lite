import type { DBExecutable } from '../core/schema-manager.js';

export async function deleteAndCount(
  db: DBExecutable,
  query: string,
  params: any[],
): Promise<number> {
  const run = async (connection: DBExecutable): Promise<number> => {
    await connection.execute(query, params);
    const rows = await connection.execute('SELECT changes() AS count;');
    const count = rows[0]?.count;
    if (
      count == null ||
      !Number.isSafeInteger(Number(count)) ||
      Number(count) < 0
    ) {
      throw new Error('Unable to determine the number of deleted rows.');
    }
    return Number(count);
  };

  if ('transaction' in db && typeof db.transaction === 'function') {
    return db.transaction(run);
  }
  return run(db);
}

/**
 * Safely escape a SQL identifier (table name or column name) with double quotes.
 */
export function escapeIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/**
 * Determines whether a table name is an internal SQLite or local-lite system/engine table
 * (e.g. FTS5 index and shadow tables, sync outbox, local session/key stores, sqlite/android internals).
 */
export function isInternalTable(tableName: string): boolean {
  if (!tableName || typeof tableName !== 'string') return true;
  const lower = tableName.toLowerCase();
  if (lower.startsWith('sqlite_') || lower.startsWith('android_')) return true;
  if (lower.startsWith('_fts_')) return true;
  if (lower.startsWith('_local_')) return true;
  if (lower.startsWith('sync_')) return true;
  if (lower === 'schema_migrations') return true;
  if (lower === '_sync_conflicts' || lower === '_audit_log') return true;
  return false;
}

const READ_QUERY_REGEX = /^(?:SELECT|WITH|EXPLAIN)\b/i;
const READ_ONLY_PRAGMA_REGEX = /^PRAGMA\b/i;
const MUTATING_PRAGMA_REGEX = /=|wal_checkpoint|shrink_memory|optimize/i;

/**
 * Determines whether a SQLite statement is a read-only query (SELECT/WITH/EXPLAIN or non-mutating PRAGMA).
 */
export function isReadQuery(sql: string): boolean {
  if (READ_QUERY_REGEX.test(sql)) return true;
  return READ_ONLY_PRAGMA_REGEX.test(sql) && !MUTATING_PRAGMA_REGEX.test(sql);
}

/** WITH statements can contain writes and must not bypass the write queue. */
export function isConcurrentReadQuery(sql: string): boolean {
  return isReadQuery(sql) && !/^WITH\b/i.test(sql);
}

/**
 * Extracts a required document/row ID from a record using primaryKey, an optional fallback ID, or `id`.
 */
export function extractDocumentId(
  row: any,
  primaryKey: string,
  fallbackId?: unknown,
  providerLabel = 'Remote',
): string {
  const id = row?.[primaryKey] ?? fallbackId ?? row?.id;
  if (id === undefined || id === null || String(id).length === 0) {
    throw new Error(`${providerLabel} change is missing its document ID.`);
  }
  return String(id);
}

/** Splits an array into fixed-size chunks (useful for staying under SQLite's bind-parameter limit). */
export function chunkArray<T>(items: T[], size = 500): T[][] {
  if (!items || items.length === 0) return [];
  if (items.length <= size) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Parses a JSON string safely, passing through non-string objects or returning `fallback` on invalid input. */
export function parseJsonSafe<T = any>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

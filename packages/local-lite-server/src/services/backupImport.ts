import {
  buildUpsertSql,
  quoteIdent,
  type SqlExecutor,
  type SyncEventBroker,
} from 'local-lite/server';
import { appendChangeLog } from '../core/changes.js';
import type { SchemaDictionary } from '../db/schema.js';

export interface BackupImportRow {
  table: string;
  id: string;
  values: Record<string, unknown>;
  deleted: boolean;
}

export interface BackupImportPreview {
  importedRows: number;
  importedByTable: Record<string, number>;
  skippedRows: Record<string, number>;
  skippedReasons: Record<string, Record<string, number>>;
  skippedDetails: Record<string, Array<{ row: number; reason: string }>>;
  skippedTables: string[];
  skippedFields: Record<string, string[]>;
}

export interface PreparedBackupImport {
  preview: BackupImportPreview;
  rows: BackupImportRow[];
}

export class BackupImportError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function convertValue(type: string, value: unknown): unknown {
  if (value === null) {
    if (!type.endsWith(' | null')) {
      throw new BackupImportError('Required value is null');
    }
    return null;
  }
  const base = type.replace(' | null', '');
  if (base === 'string') {
    if (typeof value !== 'string') {
      throw new BackupImportError('Expected a string');
    }
    return value;
  }
  if (base === 'number') {
    if (
      (typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !value.trim()) ||
      !Number.isFinite(Number(value))
    ) {
      throw new BackupImportError('Expected a number');
    }
    return Number(value);
  }
  if (base === 'boolean') {
    if (value === true || value === 1 || value === '1' || value === 'true') {
      return true;
    }
    if (value === false || value === 0 || value === '0' || value === 'false') {
      return false;
    }
    throw new BackupImportError('Expected a boolean');
  }
  if (base === 'json') {
    return JSON.stringify(value);
  }
  if (base === 'string[]') {
    let parsed = value;
    if (typeof value === 'string') {
      try {
        parsed = JSON.parse(value);
      } catch {
        throw new BackupImportError('Expected valid JSON');
      }
    }
    if (
      base === 'string[]' &&
      (!Array.isArray(parsed) ||
        parsed.some((item) => typeof item !== 'string'))
    ) {
      throw new BackupImportError('Expected an array of strings');
    }
    return JSON.stringify(parsed);
  }
  throw new BackupImportError(`Unsupported schema type: ${type}`);
}

function resolveReferencedTable(
  column: string,
  knownTables: ReadonlySet<string>,
): string | null {
  if (!column.endsWith('_id') || column === 'id') return null;
  const fullStem = column.slice(0, -3);
  if (!fullStem || fullStem === 'user' || fullStem === 'owner') return null;

  const lastUnderscore = fullStem.lastIndexOf('_');
  const stems =
    lastUnderscore > 0
      ? [fullStem, fullStem.slice(lastUnderscore + 1)]
      : [fullStem];

  for (const stem of stems) {
    const candidates = [
      `${stem}s`,
      `${stem}es`,
      ...(stem.endsWith('y') ? [`${stem.slice(0, -1)}ies`] : []),
      stem,
    ];
    for (const candidate of candidates) {
      if (knownTables.has(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Orders tables topologically so parent entities inferred from `*_id` columns
 * are imported before dependent child tables, preserving input order for ties.
 */
function orderTablesForImport(
  tableNames: string[],
  schema: SchemaDictionary,
): string[] {
  const known = tableNames.filter((t) => Object.hasOwn(schema, t));
  const unknown = tableNames.filter((t) => !Object.hasOwn(schema, t));
  const knownSet = new Set(known);

  const deps = new Map<string, Set<string>>();
  for (const table of known) {
    const parents = new Set<string>();
    for (const col of Object.keys(schema[table])) {
      const target = resolveReferencedTable(col, knownSet);
      if (target && target !== table) parents.add(target);
    }
    deps.set(table, parents);
  }

  const ordered: string[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();

  const visit = (table: string) => {
    if (placed.has(table) || visiting.has(table)) return;
    visiting.add(table);
    for (const parent of deps.get(table) ?? []) {
      visit(parent);
    }
    visiting.delete(table);
    placed.add(table);
    ordered.push(table);
  };

  for (const table of known) visit(table);
  return [...ordered, ...unknown];
}

export function prepareBackupImport(
  input: unknown,
  schema: SchemaDictionary,
): PreparedBackupImport {
  const rawTables = isRecord(input)
    ? isRecord(input.tables)
      ? input.tables
      : isRecord(input.data)
        ? input.data
        : null
    : null;
  if (!rawTables) {
    throw new BackupImportError('Backup must contain a tables object');
  }

  const preview: BackupImportPreview = {
    importedRows: 0,
    importedByTable: {},
    skippedRows: {},
    skippedReasons: {},
    skippedDetails: {},
    skippedTables: [],
    skippedFields: {},
  };
  const rows: BackupImportRow[] = [];
  const seen = new Set<string>();
  const tables = orderTablesForImport(Object.keys(rawTables), schema);

  const skipRow = (table: string, row: number, reason: string) => {
    preview.skippedRows[table] = (preview.skippedRows[table] ?? 0) + 1;
    const reasons = (preview.skippedReasons[table] ??= {});
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    (preview.skippedDetails[table] ??= []).push({ row, reason });
  };

  for (const table of tables) {
    const rawRows = rawTables[table];
    if (!Object.hasOwn(schema, table)) {
      preview.skippedTables.push(table);
      continue;
    }
    if (!Array.isArray(rawRows)) {
      throw new BackupImportError(`Table ${table} must be an array`);
    }
    const fields = schema[table];
    const skippedFields = new Set<string>();
    let tableImported = 0;

    for (const [index, raw] of rawRows.entries()) {
      if (
        !isRecord(raw) ||
        typeof raw.id !== 'string' ||
        !raw.id.trim() ||
        raw.id.length > 128
      ) {
        skipRow(table, index + 1, 'Missing or invalid id');
        continue;
      }
      const key = `${table}\0${raw.id}`;
      if (seen.has(key)) {
        throw new BackupImportError(
          `Table ${table} contains duplicate row IDs`,
        );
      }
      seen.add(key);

      for (const field of Object.keys(raw)) {
        if (
          field !== 'id' &&
          field !== 'updated_at' &&
          field !== 'deleted' &&
          !Object.hasOwn(fields, field)
        ) {
          skippedFields.add(field);
        }
      }

      try {
        const values: Record<string, unknown> = {};
        for (const [field, type] of Object.entries(fields)) {
          if (field === 'id' || field === 'updated_at' || field === 'deleted') {
            continue;
          }
          if (!Object.hasOwn(raw, field)) {
            if (!type.endsWith(' | null')) {
              throw new BackupImportError(`${field}: missing required field`);
            }
            continue;
          }
          try {
            values[field] = convertValue(type, raw[field]);
          } catch (error) {
            if (!(error instanceof BackupImportError)) throw error;
            throw new BackupImportError(`${field}: ${error.message}`);
          }
        }
        const deleted =
          raw.deleted == null ? false : convertValue('boolean', raw.deleted);
        rows.push({ table, id: raw.id, values, deleted: deleted === true });
        tableImported += 1;
      } catch (error) {
        if (!(error instanceof BackupImportError)) throw error;
        skipRow(table, index + 1, error.message);
      }
    }

    if (tableImported > 0) {
      preview.importedByTable[table] = tableImported;
    }
    if (skippedFields.size) {
      preview.skippedFields[table] = [...skippedFields].sort();
    }
  }

  preview.importedRows = rows.length;
  return { preview, rows };
}

export async function importBackup(
  prepared: PreparedBackupImport,
  db: SqlExecutor,
  broker?: SyncEventBroker | null,
  opts: { projectId?: string | null } = {},
): Promise<BackupImportPreview> {
  const events: Array<{
    tableName: string;
    rowId: string;
    checkpoint: number;
    op: 'insert' | 'remove';
  }> = [];

  await db.withTransaction(async (tx) => {
    const q = (name: string) => quoteIdent(name, tx.dialect);
    const clock = await tx.query<{ checkpoint: number }>(
      `SELECT checkpoint FROM ${q('_server_sync_clock')} WHERE id = 1 FOR UPDATE`,
    );
    if (!clock.length) throw new Error('Server sync clock is missing');
    let timestamp = Number(clock[0].checkpoint);
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error('Invalid server sync clock');
    }

    for (const row of prepared.rows) {
      timestamp = Math.max(Date.now(), timestamp + 1);
      const columns = Object.keys(row.values);
      const insertCols = ['id', ...columns, 'updated_at', 'deleted'];
      const values = columns.map((column) => {
        const value = row.values[column];
        return typeof value === 'boolean' && tx.dialect !== 'postgres'
          ? Number(value)
          : value;
      });
      await tx.execute(
        buildUpsertSql({
          table: row.table,
          conflictCols: ['id'],
          insertCols,
          updateCols: [...columns, 'updated_at', 'deleted'],
          dialect: tx.dialect,
        }),
        [
          row.id,
          ...values,
          timestamp,
          tx.dialect === 'postgres' ? row.deleted : Number(row.deleted),
        ],
      );
      const op = row.deleted ? 'remove' : 'insert';
      await appendChangeLog(
        tx,
        row.table,
        row.id,
        timestamp,
        '_server_changes',
        opts.projectId,
        op,
      );
      events.push({
        tableName: row.table,
        rowId: row.id,
        checkpoint: timestamp,
        op,
      });
    }

    if (prepared.rows.length) {
      await tx.execute(
        `UPDATE ${q('_server_sync_clock')} SET checkpoint = ? WHERE id = 1`,
        [timestamp],
      );
    }
  });

  if (broker) {
    for (const event of events) {
      broker.publish({ scopeId: 'default', ...event });
    }
  }
  return prepared.preview;
}

export async function handleBackupImportPayload(
  payload: unknown,
  opts: {
    previewOnly: boolean;
    schema: SchemaDictionary;
    db: SqlExecutor;
    broker?: SyncEventBroker | null;
    projectId?: string | null;
    onApplied?: () => void;
  },
): Promise<Response> {
  let prepared: PreparedBackupImport;
  try {
    prepared = prepareBackupImport(payload, opts.schema);
  } catch (error) {
    if (!(error instanceof BackupImportError)) throw error;
    return Response.json({ error: error.message }, { status: 400 });
  }
  if (opts.previewOnly) {
    return Response.json(prepared.preview);
  }
  if (!prepared.rows.length) {
    return Response.json(
      {
        error: 'Backup contains no importable rows',
        preview: prepared.preview,
      },
      { status: 400 },
    );
  }
  const result = await importBackup(prepared, opts.db, opts.broker, {
    projectId: opts.projectId,
  });
  opts.onApplied?.();
  return Response.json(result);
}

export async function handleJsonBackupImportRequest(
  request: Request,
  opts: {
    schema: SchemaDictionary;
    db: SqlExecutor;
    broker?: SyncEventBroker | null;
    projectId?: string | null;
    onApplied?: () => void;
  },
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    return Response.json(
      { error: 'Cross-origin import is not allowed' },
      { status: 403 },
    );
  }
  if (
    !request.headers
      .get('content-type')
      ?.toLowerCase()
      .startsWith('application/json')
  ) {
    return Response.json(
      { error: 'Expected application/json' },
      { status: 415 },
    );
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON backup' }, { status: 400 });
  }
  return handleBackupImportPayload(payload, {
    ...opts,
    previewOnly: url.searchParams.get('preview') === '1',
  });
}

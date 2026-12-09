import { DBExecutable } from '../core/schema-manager.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import { TableChangeEvent } from '../core/types.js';
import { escapeIdentifier } from '../utils/sql.js';

export interface SearchIndexConfig {
  /** The name of the table to index (e.g. 'properties', 'tenants'). */
  table: string;
  /** The text columns to include in the full-text search index. */
  columns: string[];
  /** SQLite FTS tokenizer (e.g. 'unicode61', 'porter', 'ascii'). Default: 'unicode61' */
  tokenize?: string;
}

export interface SearchQueryOptions {
  /** Maximum search results to return (default: 20). */
  limit?: number;
  /** Pagination offset. */
  offset?: number;
  /** Whether to include a highlighted snippet matching the search query. Default: true */
  highlight?: boolean;
  /** Tag prefix for highlights (default: '<mark>'). */
  highlightPreTag?: string;
  /** Tag suffix for highlights (default: '</mark>'). */
  highlightPostTag?: string;
  /** Whether to hydrate the full row record from the base table. Default: true */
  hydrateRow?: boolean;
  /** Optional list of columns to select when hydrating matched rows (avoids `SELECT *`). */
  select?: string[];
}

export interface SearchResult<T = Record<string, unknown>> {
  rowId: string;
  rank: number;
  snippet?: string;
  data?: T | null;
}

export function getFtsTableName(table: string): string {
  return `_fts_${table}`;
}

export class SearchStore {
  static async ensureFtsTable(
    db: DBExecutable,
    config: SearchIndexConfig,
  ): Promise<void> {
    if (!config.table.trim()) throw new TypeError('Search table is required.');
    if (!config.columns.length || config.columns.some((c) => !c.trim())) {
      throw new TypeError('At least one non-empty search column is required.');
    }
    const cols = config.columns.map((c) => c.trim()).filter(Boolean);
    const tokenize = config.tokenize || 'unicode61';
    if (!/^[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)*$/.test(tokenize)) {
      throw new TypeError('Invalid FTS tokenizer configuration.');
    }
    const ftsTable = escapeIdentifier(getFtsTableName(config.table));

    const columnDefs = [
      'row_id UNINDEXED',
      ...cols.map((column) => escapeIdentifier(column)),
    ].join(', ');

    await db.execute(
      `CREATE VIRTUAL TABLE IF NOT EXISTS ${ftsTable} USING fts5(${columnDefs}, tokenize='${tokenize}');`,
    );
  }

  static async dropFtsTable(db: DBExecutable, table: string): Promise<void> {
    await db.execute(`DROP TABLE IF EXISTS ${getFtsTableName(table)};`);
  }

  static async indexRow(
    db: DBExecutable,
    table: string,
    rowId: string,
    columns: string[],
    values: Record<string, unknown>,
  ): Promise<void> {
    await db.execute(
      `DELETE FROM ${getFtsTableName(table)} WHERE row_id = ?;`,
      [rowId],
    );
    await SearchStore.insertRow(db, table, rowId, columns, values);
  }

  static async insertRow(
    db: DBExecutable,
    table: string,
    rowId: string,
    columns: string[],
    values: Record<string, unknown>,
  ): Promise<void> {
    const ftsTable = getFtsTableName(table);
    const cols = ['row_id', ...columns];
    const placeholders = cols.map(() => '?').join(', ');
    const params = [
      rowId,
      ...columns.map((c) => {
        const val = values[c];
        if (val === null || val === undefined) return '';
        if (typeof val === 'object') return JSON.stringify(val);
        return String(val);
      }),
    ];

    await db.execute(
      `INSERT INTO ${ftsTable} (${cols.join(', ')}) VALUES (${placeholders});`,
      params,
    );
  }

  static async removeRow(
    db: DBExecutable,
    table: string,
    rowId: string,
  ): Promise<void> {
    await db.execute(
      `DELETE FROM ${getFtsTableName(table)} WHERE row_id = ?;`,
      [rowId],
    );
  }

  static async clearFts(db: DBExecutable, table: string): Promise<void> {
    await db.execute(`DELETE FROM ${getFtsTableName(table)};`);
  }

  static async insertRows(
    db: DBExecutable,
    table: string,
    columns: string[],
    records: Array<{ id: string } & Record<string, unknown>>,
  ): Promise<void> {
    if (records.length === 0) return;
    const ftsTable = getFtsTableName(table);
    const cols = ['row_id', ...columns];
    const rowPlaceholder = `(${cols.map(() => '?').join(', ')})`;
    const chunkSize = Math.max(1, Math.floor(900 / cols.length));

    for (let i = 0; i < records.length; i += chunkSize) {
      const chunk = records.slice(i, i + chunkSize);
      const valueClauses: string[] = [];
      const params: unknown[] = [];

      for (const record of chunk) {
        valueClauses.push(rowPlaceholder);
        params.push(
          String(record.id),
          ...columns.map((c) => {
            const val = record[c];
            if (val === null || val === undefined) return '';
            if (typeof val === 'object') return JSON.stringify(val);
            return String(val);
          }),
        );
      }

      try {
        await db.execute(
          `INSERT INTO ${ftsTable} (${cols.join(', ')}) VALUES ${valueClauses.join(', ')};`,
          params,
        );
      } catch {
        for (const record of chunk) {
          await SearchStore.insertRow(
            db,
            table,
            String(record.id),
            columns,
            record,
          );
        }
      }
    }
  }

  static async rebuildFromTable(
    db: DBExecutable,
    table: string,
    columns: string[],
    primaryKey: string = 'id',
  ): Promise<void> {
    const ftsTable = escapeIdentifier(getFtsTableName(table));
    const sourceTable = escapeIdentifier(table);
    const ftsCols = ['row_id', ...columns.map(escapeIdentifier)].join(', ');
    const selectCols = [
      `CAST(${escapeIdentifier(primaryKey)} AS TEXT)`,
      ...columns.map(
        (c) => `COALESCE(CAST(${escapeIdentifier(c)} AS TEXT), '')`,
      ),
    ].join(', ');

    await db.execute(`DELETE FROM ${ftsTable};`);
    try {
      await db.execute(
        `INSERT INTO ${ftsTable} (${ftsCols}) SELECT ${selectCols} FROM ${sourceTable} WHERE COALESCE(deleted, 0) = 0;`,
      );
    } catch {
      await db.execute(
        `INSERT INTO ${ftsTable} (${ftsCols}) SELECT ${selectCols} FROM ${sourceTable};`,
      );
    }
  }

  static async search(
    db: DBExecutable,
    table: string,
    _columns: string[],
    queryText: string,
    options: SearchQueryOptions = {},
  ): Promise<Array<{ rowId: string; rank: number; snippet?: string }>> {
    const ftsTable = getFtsTableName(table);
    const limit = options.limit ?? 20;
    const offset = options.offset ?? 0;
    const preTag = options.highlightPreTag ?? '<mark>';
    const postTag = options.highlightPostTag ?? '</mark>';

    const terms = queryText
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/["*]/g, ''))
      .filter(Boolean);

    if (terms.length === 0) return [];

    const matchQuery = terms.map((t) => `"${t}"*`).join(' ');
    const sql = `
      SELECT 
        row_id,
        rank,
        snippet(${ftsTable}, 1, '${preTag}', '${postTag}', '...', 15) as snippet_text
      FROM ${ftsTable}
      WHERE ${ftsTable} MATCH ?
      ORDER BY rank
      LIMIT ? OFFSET ?;
    `;

    try {
      const rows = await db.execute(sql, [matchQuery, limit, offset]);
      return (rows || []).map((r: any) => ({
        rowId: String(r.row_id),
        rank: Number(r.rank ?? 0),
        snippet: r.snippet_text ?? undefined,
      }));
    } catch (err: any) {
      if (
        err?.message?.includes('snippet') ||
        err?.message?.includes('no such function')
      ) {
        const rows = await db.execute(
          `SELECT row_id, rank FROM ${ftsTable} WHERE ${ftsTable} MATCH ? ORDER BY rank LIMIT ? OFFSET ?;`,
          [matchQuery, limit, offset],
        );
        return (rows || []).map((r: any) => ({
          rowId: String(r.row_id),
          rank: Number(r.rank ?? 0),
        }));
      }
      throw err;
    }
  }
}

export class SearchManager {
  private indices: Map<string, SearchIndexConfig> = new Map();
  private eventListeners: Map<string, (event: TableChangeEvent) => void> =
    new Map();

  constructor(
    private db: DBExecutable,
    private events?: EventEmitter,
    private getRowById?: (table: string, id: string) => Promise<any | null>,
    private getRowsByIds?: (
      table: string,
      ids: string[],
      select?: string[],
    ) => Promise<any[]>,
    private primaryKey: string = 'id',
  ) {}

  async createIndex(config: SearchIndexConfig): Promise<void> {
    const table = config.table;
    this.indices.set(table, config);
    await SearchStore.ensureFtsTable(this.db, config);

    if (this.events && !this.eventListeners.has(table)) {
      const listener = async (e: TableChangeEvent) => {
        try {
          if (e.operation === 'DELETE') {
            await this.removeRecord(table, e.rowId);
          } else if (e.payload) {
            await this.indexRecord(table, e.rowId, e.payload);
          }
        } catch {
          // Background sync errors shouldn't crash the event bus
        }
      };
      this.events.on(table, listener);
      this.eventListeners.set(table, listener);
    }
  }

  async indexRecord(
    table: string,
    rowId: string,
    values: Record<string, unknown>,
  ): Promise<void> {
    const config = this.indices.get(table);
    const columns = config
      ? config.columns
      : Object.keys(values).filter((k) => k !== 'id');
    await SearchStore.indexRow(this.db, table, rowId, columns, values);
  }

  async removeRecord(table: string, rowId: string): Promise<void> {
    await SearchStore.removeRow(this.db, table, rowId);
  }

  async rebuildIndex(
    table: string,
    records?: Array<{ id: string } & Record<string, unknown>>,
    primaryKey: string = 'id',
  ): Promise<void> {
    const config = this.indices.get(table);
    if (!config) {
      throw new Error(
        `Search index not configured for table "${table}". Call createIndex first.`,
      );
    }

    const supportsSqlPushdown = Boolean((this.db as any).supportsSqlPushdown);

    const runRebuild = async (exec: DBExecutable) => {
      if (records !== undefined) {
        await SearchStore.clearFts(exec, table);
        await SearchStore.insertRows(exec, table, config.columns, records);
        return;
      }
      if (supportsSqlPushdown) {
        await SearchStore.rebuildFromTable(
          exec,
          table,
          config.columns,
          primaryKey,
        );
        return;
      }
      const projectedCols = Array.from(
        new Set([primaryKey, 'deleted', ...config.columns]),
      )
        .map(escapeIdentifier)
        .join(', ');
      const rows = (await exec.execute(
        `SELECT ${projectedCols} FROM ${escapeIdentifier(table)};`,
      )) as Array<Record<string, unknown>>;
      const normalized = (rows || [])
        .filter((r) => r && r[primaryKey] !== undefined && !r.deleted)
        .map((r) => ({ ...r, id: String(r[primaryKey]) }));
      await SearchStore.clearFts(exec, table);
      await SearchStore.insertRows(exec, table, config.columns, normalized);
    };

    const transactionalDb = this.db as DBExecutable & {
      transaction?: <T>(action: (tx: DBExecutable) => Promise<T>) => Promise<T>;
    };
    if (typeof transactionalDb.transaction === 'function') {
      await transactionalDb.transaction(runRebuild);
    } else {
      await runRebuild(this.db);
    }
  }

  async query<T = Record<string, unknown>>(
    table: string,
    queryText: string,
    options: SearchQueryOptions = {},
  ): Promise<SearchResult<T>[]> {
    const config = this.indices.get(table);
    const columns = config ? config.columns : [];

    const matches = await SearchStore.search(
      this.db,
      table,
      columns,
      queryText,
      options,
    );
    const shouldHydrate = options.hydrateRow !== false;
    const hydratedById = new Map<string, T>();

    if (shouldHydrate && matches.length > 0) {
      const uniqueIds = Array.from(new Set(matches.map((m) => m.rowId)));
      const pk = this.primaryKey;
      if (this.getRowsByIds) {
        const rows = await this.getRowsByIds(table, uniqueIds, options.select);
        for (const row of rows || []) {
          if (row && row[pk] !== undefined) {
            hydratedById.set(String(row[pk]), row as T);
          }
        }
      } else if (this.getRowById) {
        const rows = await Promise.all(
          uniqueIds.map((id) => this.getRowById!(table, id)),
        );
        for (let i = 0; i < uniqueIds.length; i++) {
          if (rows[i]) hydratedById.set(uniqueIds[i], rows[i] as T);
        }
      } else {
        try {
          const safeTable = escapeIdentifier(table);
          const safePk = escapeIdentifier(pk);
          const projection =
            options.select && options.select.length > 0
              ? Array.from(new Set([pk, ...options.select]))
                  .map(escapeIdentifier)
                  .join(', ')
              : '*';
          const placeholders = uniqueIds.map(() => '?').join(', ');
          const rows = await this.db.execute(
            `SELECT ${projection} FROM ${safeTable} WHERE ${safePk} IN (${placeholders})`,
            uniqueIds,
          );
          for (const row of rows || []) {
            if (row && row[pk] !== undefined) {
              hydratedById.set(String(row[pk]), row as T);
            }
          }
        } catch {
          // Base table may not exist when FTS index is populated standalone
        }
      }
    }

    return matches.map((match) => ({
      rowId: match.rowId,
      rank: match.rank,
      snippet: match.snippet,
      data: shouldHydrate ? (hydratedById.get(match.rowId) ?? null) : null,
    }));
  }

  async dropIndex(table: string): Promise<void> {
    this.indices.delete(table);
    const listener = this.eventListeners.get(table);
    if (listener && this.events) {
      this.events.off(table, listener);
      this.eventListeners.delete(table);
    }
    await SearchStore.dropFtsTable(this.db, table);
  }

  getIndexedTables(): string[] {
    return Array.from(this.indices.keys());
  }
}

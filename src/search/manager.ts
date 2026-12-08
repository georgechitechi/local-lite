import { DBExecutable } from '../core/schema-manager.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import { TableChangeEvent } from '../core/types.js';
import {
  SearchIndexConfig,
  SearchQueryOptions,
  SearchResult,
} from './types.js';
import { SearchStore } from './store.js';
import { escapeIdentifier } from '../utils/sql.js';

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

  /**
   * Registers and creates an FTS5 index for the specified table and columns.
   * If an EventEmitter is available, hooks automatically update the index on mutations.
   */
  async createIndex(config: SearchIndexConfig): Promise<void> {
    const table = config.table;
    this.indices.set(table, config);
    await SearchStore.ensureFtsTable(this.db, config);

    // Auto-sync via event emitter if configured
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

  /**
   * Indexes or updates a single record in the FTS index.
   */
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

  /**
   * Removes a record from the FTS index.
   */
  async removeRecord(table: string, rowId: string): Promise<void> {
    await SearchStore.removeRow(this.db, table, rowId);
  }

  /**
   * Rebuilds the search index for a table in a single atomic transaction.
   * When `records` is omitted on a SQLite adapter, rebuilds directly via SQL pushdown (`INSERT INTO ... SELECT`).
   */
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

  /**
   * Executes a full-text search query, returning ranked matches with optional snippets and hydrated rows.
   */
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

  /**
   * Drops an index and cleans up auto-sync listeners.
   */
  async dropIndex(table: string): Promise<void> {
    this.indices.delete(table);
    const listener = this.eventListeners.get(table);
    if (listener && this.events) {
      this.events.off(table, listener);
      this.eventListeners.delete(table);
    }
    await SearchStore.dropFtsTable(this.db, table);
  }

  /**
   * Returns list of currently indexed table names.
   */
  getIndexedTables(): string[] {
    return Array.from(this.indices.keys());
  }
}

import { LocalDBAdapter, LocalTransaction } from './index.js';
import { AsyncWriteQueue } from './queue.js';
import { isConcurrentReadQuery } from '../../utils/sql.js';

export interface SqliteWasmExecOptions {
  sql: string;
  bind?: any[];
  rowMode?: 'object' | 'array' | 'stmt';
  returnValue?: 'resultRows' | 'saveSql';
}

export interface SqliteWasmDatabase {
  exec(options: SqliteWasmExecOptions): any[];
  exec(sql: string, options?: Omit<SqliteWasmExecOptions, 'sql'>): any[];
  transaction?<T>(fn: () => T): T;
  close?(): void;
}

/**
 * Adapter for `@sqlite.org/sqlite-wasm` (oo1.DB / OpfsDb) for persistent OPFS-backed browser SQLite.
 */
export class SqliteWasmAdapter implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  private db: SqliteWasmDatabase;
  private writeQueue = new AsyncWriteQueue();

  constructor(db: SqliteWasmDatabase) {
    this.db = db;
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const trimmed = query.trim();
    if (this.writeQueue.isIdle && isConcurrentReadQuery(trimmed)) {
      return this.executeDirect(trimmed, params);
    }
    return this.writeQueue.enqueue(async () =>
      this.executeDirect(trimmed, params),
    );
  }

  private executeDirect(query: string, params: any[]): any[] {
    const rows = this.db.exec({
      sql: query,
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    });
    return Array.isArray(rows) ? rows : [];
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.writeQueue.enqueue(async () => {
      const tx: LocalTransaction = {
        execute: async (query, params = []) =>
          this.executeDirect(query.trim(), params),
      };
      this.executeDirect('BEGIN IMMEDIATE', []);
      try {
        const result = await action(tx);
        this.executeDirect('COMMIT', []);
        return result;
      } catch (err) {
        try {
          this.executeDirect('ROLLBACK', []);
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    });
  }

  close(): void {
    this.db.close?.();
  }
}

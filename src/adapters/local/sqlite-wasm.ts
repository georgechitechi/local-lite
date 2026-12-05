import { LocalDBAdapter, LocalTransaction } from './index.js';
import { AsyncWriteQueue } from './queue.js';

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
  private txQueue = new AsyncWriteQueue();

  constructor(db: SqliteWasmDatabase) {
    this.db = db;
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const rows = this.db.exec({
      sql: query.trim(),
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    });
    return Array.isArray(rows) ? rows : [];
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.txQueue.enqueue(async () => {
      const tx: LocalTransaction = {
        execute: (query, params = []) => this.execute(query, params),
      };
      await this.execute('BEGIN IMMEDIATE');
      try {
        const result = await action(tx);
        await this.execute('COMMIT');
        return result;
      } catch (err) {
        try {
          await this.execute('ROLLBACK');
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

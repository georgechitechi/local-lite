import { LocalDBAdapter, LocalTransaction } from './index.js';
import { AsyncWriteQueue } from './queue.js';

export interface OpSQLiteQueryResult {
  rows?: any[];
  insertId?: number;
  rowsAffected?: number;
}

export interface OpSQLiteDatabase {
  executeAsync(query: string, params?: any[]): Promise<OpSQLiteQueryResult>;
  transactionAsync(
    action: (tx: {
      executeAsync(query: string, params?: any[]): Promise<OpSQLiteQueryResult>;
    }) => Promise<void>,
  ): Promise<void>;
  close?: () => void;
}

function extractRows(res: OpSQLiteQueryResult | any[] | undefined): any[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  return Array.isArray(res.rows) ? res.rows : [];
}

/**
 * Adapter for `@op-engineering/op-sqlite` (C++ JSI SQLite in React Native).
 */
export class OpSQLiteAdapter implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  private db: OpSQLiteDatabase;
  private txQueue = new AsyncWriteQueue();

  constructor(opSqliteInstance: any) {
    this.db = opSqliteInstance as OpSQLiteDatabase;
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    return extractRows(await this.db.executeAsync(query, params));
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.txQueue.enqueue(async () => {
      let result!: T;
      await this.db.transactionAsync(async (txInstance) => {
        const txWrapper: LocalTransaction = {
          execute: async (q, p = []) =>
            extractRows(await txInstance.executeAsync(q, p)),
        };
        result = await action(txWrapper);
      });
      return result;
    });
  }

  async close(): Promise<void> {
    await this.txQueue.drain();
    this.db.close?.();
  }
}

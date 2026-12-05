import { LocalDBAdapter, LocalTransaction } from './index.js';
import { isReadQuery } from '../../utils/sql.js';

export interface ExpoDatabase {
  getAllAsync(query: string, params: any[]): Promise<any[]>;
  runAsync?(query: string, params: any[]): Promise<any>;
  execAsync?(query: string): Promise<void>;
  withTransactionAsync(action: () => Promise<void>): Promise<void>;
  withExclusiveTransactionAsync?(
    action: (tx: ExpoDatabase) => Promise<void>,
  ): Promise<void>;
  closeAsync?(): Promise<void>;
  closeSync?(): void;
}

export class ExpoSQLiteAdapter implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  private db: ExpoDatabase;
  private writeQueue: Promise<any> = Promise.resolve();
  private pendingWrites = 0;

  constructor(expoDbInstance: any) {
    this.db = expoDbInstance as ExpoDatabase;
  }

  private async runWrite(
    target: ExpoDatabase,
    trimmed: string,
    params: any[],
  ): Promise<any[]> {
    // Parameterless DDL statements bypass statement preparation
    if (
      (!params || params.length === 0) &&
      typeof target.execAsync === 'function'
    ) {
      await target.execAsync(trimmed);
      return [];
    }

    // Expo SQLite (SDK 54+): runAsync is required for parameterized writes
    if (typeof target.runAsync === 'function') {
      const res = await target.runAsync(trimmed, params);
      return [res];
    }

    throw new Error(
      'ExpoSQLiteAdapter requires Expo SQLite SDK 54+ with runAsync() support.',
    );
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const trimmed = query.trim();

    // Fast-path: reads (SELECT, PRAGMA, WITH ... SELECT) bypass the write queue
    if (isReadQuery(trimmed)) {
      return this.db.getAllAsync(trimmed, params);
    }

    const run = async (): Promise<any[]> => {
      try {
        return await this.runWrite(this.db, trimmed, params);
      } finally {
        this.pendingWrites -= 1;
      }
    };

    const wasIdle = this.pendingWrites === 0;
    this.pendingWrites += 1;
    const next = wasIdle ? run() : this.writeQueue.then(run, run);
    this.writeQueue = next.catch(() => {});
    return await next;
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    const makeTxWrapper = (target: ExpoDatabase): LocalTransaction => ({
      execute: async (q, p = []) => {
        const trimmed = q.trim();
        if (isReadQuery(trimmed)) {
          return target.getAllAsync(trimmed, p);
        }
        return this.runWrite(target, trimmed, p);
      },
    });

    const run = async (): Promise<T> => {
      try {
        let result!: T;
        if (typeof this.db.withExclusiveTransactionAsync === 'function') {
          await this.db.withExclusiveTransactionAsync(async (tx) => {
            result = await action(makeTxWrapper(tx));
          });
        } else {
          await this.db.withTransactionAsync(async () => {
            result = await action(makeTxWrapper(this.db));
          });
        }
        return result;
      } finally {
        this.pendingWrites -= 1;
      }
    };

    // Serialize transactions to prevent SQLite concurrency crashes
    const wasIdle = this.pendingWrites === 0;
    this.pendingWrites += 1;
    const next = wasIdle ? run() : this.writeQueue.then(run, run);
    this.writeQueue = next.catch(() => {});
    return await next;
  }

  /**
   * Waits for pending writes/transactions to finish and closes the underlying SQLite connection.
   */
  async close(): Promise<void> {
    await this.writeQueue;
    if (typeof this.db.closeAsync === 'function') {
      await this.db.closeAsync();
    } else if (typeof this.db.closeSync === 'function') {
      this.db.closeSync();
    }
  }
}

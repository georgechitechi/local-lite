import { LocalDBAdapter, LocalTransaction } from './index.js';
import { AsyncWriteQueue } from './queue.js';
import { isReadQuery } from '../../utils/sql.js';

export interface ExpoDatabase {
  getAllAsync(query: string, params: any[]): Promise<any[]>;
  runAsync(query: string, params: any[]): Promise<any>;
  execAsync?(query: string): Promise<void>;
  withTransactionAsync(action: () => Promise<void>): Promise<void>;
  withExclusiveTransactionAsync?(
    action: (tx: ExpoDatabase) => Promise<void>,
  ): Promise<void>;
  closeAsync?(): Promise<void>;
}

/**
 * Adapter for modern Expo SQLite (SDK 54+).
 * Reads bypass the write queue; writes and transactions serialize via AsyncWriteQueue.
 */
export class ExpoSQLiteAdapter implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  private db: ExpoDatabase;
  private writeQueue = new AsyncWriteQueue();

  constructor(expoDbInstance: any) {
    this.db = expoDbInstance as ExpoDatabase;
  }

  private async runWrite(
    target: ExpoDatabase,
    trimmed: string,
    params: any[],
  ): Promise<any[]> {
    if (params.length === 0 && typeof target.execAsync === 'function') {
      await target.execAsync(trimmed);
      return [];
    }
    const res = await target.runAsync(trimmed, params);
    return [res];
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const trimmed = query.trim();
    if (isReadQuery(trimmed)) {
      return this.db.getAllAsync(trimmed, params);
    }
    return this.writeQueue.enqueue(() =>
      this.runWrite(this.db, trimmed, params),
    );
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    const makeTxWrapper = (target: ExpoDatabase): LocalTransaction => ({
      execute: async (q, p = []) => {
        const trimmed = q.trim();
        return isReadQuery(trimmed)
          ? target.getAllAsync(trimmed, p)
          : this.runWrite(target, trimmed, p);
      },
    });

    return this.writeQueue.enqueue(async () => {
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
    });
  }

  async close(): Promise<void> {
    await this.writeQueue.drain();
    await this.db.closeAsync?.();
  }
}

import { LocalDBAdapter, LocalTransaction } from './index.js';
import { AsyncWriteQueue } from './queue.js';
import { isConcurrentReadQuery, isReadQuery } from '../../utils/sql.js';

export interface SyncSqliteStatement {
  reader?: boolean;
  all(...params: any[]): any[];
  run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface SyncSqliteDatabase<TStmt extends SyncSqliteStatement> {
  prepare(sql: string): TStmt;
  exec?(sql: string): void;
  close?(): void;
}

/**
 * Shared base adapter for synchronous SQLite drivers (`node:sqlite` and `better-sqlite3`):
 * provides a 250-entry LRU prepared-statement cache, idle read fast path,
 * idle-queue synchronous write fast path, and serialized write/transaction queue.
 */
export abstract class SyncSQLiteAdapterBase<
  TStmt extends SyncSqliteStatement,
  TDb extends SyncSqliteDatabase<TStmt>,
> implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  protected db: TDb;
  private writeQueue = new AsyncWriteQueue();
  private statementCache = new Map<string, TStmt>();
  private readonly maxCacheSize: number;

  constructor(db: TDb, maxCacheSize = 250) {
    this.db = db;
    this.maxCacheSize = maxCacheSize;
  }

  protected getStatement(sql: string): TStmt {
    let stmt = this.statementCache.get(sql);
    if (stmt) {
      this.statementCache.delete(sql);
      this.statementCache.set(sql, stmt);
      return stmt;
    }
    if (this.statementCache.size >= this.maxCacheSize) {
      const oldestKey = this.statementCache.keys().next().value;
      if (oldestKey) this.statementCache.delete(oldestKey);
    }
    stmt = this.db.prepare(sql);
    this.statementCache.set(sql, stmt);
    return stmt;
  }

  protected execControl(sql: 'BEGIN IMMEDIATE' | 'COMMIT' | 'ROLLBACK'): void {
    if (typeof this.db.exec === 'function') {
      this.db.exec(sql);
    } else {
      this.getStatement(sql).run();
    }
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const trimmed = query.trim();

    if (this.writeQueue.isIdle && isConcurrentReadQuery(trimmed)) {
      return this.getStatement(trimmed).all(...params);
    }

    if (this.writeQueue.isIdle && !isReadQuery(trimmed)) {
      const stmt = this.getStatement(trimmed);
      return stmt.reader ? stmt.all(...params) : [stmt.run(...params)];
    }

    return this.writeQueue.enqueue(async () => {
      const stmt = this.getStatement(trimmed);
      return stmt.reader || (stmt.reader === undefined && isReadQuery(trimmed))
        ? stmt.all(...params)
        : [stmt.run(...params)];
    });
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.writeQueue.enqueue(async () => {
      this.execControl('BEGIN IMMEDIATE');
      try {
        const txWrapper: LocalTransaction = {
          execute: async (q, p = []) => {
            const trimmed = q.trim();
            const stmt = this.getStatement(trimmed);
            return stmt.reader ||
              (stmt.reader === undefined && isReadQuery(trimmed))
              ? stmt.all(...p)
              : [stmt.run(...p)];
          },
        };
        const result = await action(txWrapper);
        this.execControl('COMMIT');
        return result;
      } catch (err) {
        try {
          this.execControl('ROLLBACK');
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
    });
  }

  close(): void {
    this.db.close?.();
  }
}

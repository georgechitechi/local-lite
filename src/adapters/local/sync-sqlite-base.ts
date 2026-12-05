import { LocalDBAdapter, LocalTransaction } from './index.js';
import { isReadQuery } from '../../utils/sql.js';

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
 * provides a 250-entry LRU prepared-statement cache, lock-free read fast path,
 * idle-queue synchronous write fast path, and serialized write/transaction queue.
 */
export abstract class SyncSQLiteAdapterBase<
  TStmt extends SyncSqliteStatement,
  TDb extends SyncSqliteDatabase<TStmt>,
> implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  protected db: TDb;
  private txQueue: Promise<any> = Promise.resolve();
  private pendingWrites = 0;
  private statementCache = new Map<string, TStmt>();
  private readonly maxCacheSize: number;

  constructor(db: TDb, maxCacheSize = 250) {
    this.db = db;
    this.maxCacheSize = maxCacheSize;
  }

  protected getStatement(sql: string): TStmt {
    let stmt = this.statementCache.get(sql);
    if (stmt) {
      // LRU refresh: move recently used statement to the end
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

    // Fast-path: Readers execute directly and synchronously without queuing delay
    if (isReadQuery(trimmed)) {
      const stmt = this.getStatement(trimmed);
      return stmt.all(...params);
    }

    // Idle-queue fast path: when no transaction or write is in flight, execute synchronously
    if (this.pendingWrites === 0) {
      const stmt = this.getStatement(trimmed);
      return stmt.reader ? stmt.all(...params) : [stmt.run(...params)];
    }

    const run = async (): Promise<any[]> => {
      try {
        const stmt = this.getStatement(trimmed);
        return stmt.reader ? stmt.all(...params) : [stmt.run(...params)];
      } finally {
        this.pendingWrites -= 1;
      }
    };

    this.pendingWrites += 1;
    const next = this.txQueue.then(run, run);
    this.txQueue = next.catch(() => {});
    return await next;
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    const run = async (): Promise<T> => {
      try {
        this.execControl('BEGIN IMMEDIATE');
        try {
          const txWrapper: LocalTransaction = {
            execute: async (q, p = []) => {
              const trimmed = q.trim();
              const stmt = this.getStatement(trimmed);
              if (stmt.reader || isReadQuery(trimmed)) {
                return stmt.all(...p);
              }
              return [stmt.run(...p)];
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
      } finally {
        this.pendingWrites -= 1;
      }
    };

    const wasIdle = this.pendingWrites === 0;
    this.pendingWrites += 1;
    const next = wasIdle ? run() : this.txQueue.then(run, run);
    this.txQueue = next.catch(() => {});
    return await next;
  }

  close(): void {
    if (typeof this.db.close === 'function') {
      this.db.close();
    }
  }
}

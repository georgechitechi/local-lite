import { SyncSQLiteAdapterBase } from './sync-sqlite-base.js';

export interface BetterSqliteStatement {
  reader?: boolean;
  all(...params: any[]): any[];
  run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface BetterSqliteDatabase {
  prepare(query: string): BetterSqliteStatement;
  exec?(sql: string): void;
  close?(): void;
}

/**
 * Adapter for better-sqlite3 in Node.js, Electron, Next.js, and server environments.
 */
export class BetterSQLite3Adapter extends SyncSQLiteAdapterBase<
  BetterSqliteStatement,
  BetterSqliteDatabase
> {
  constructor(betterSqliteInstance: any) {
    super(betterSqliteInstance as BetterSqliteDatabase, 250);
  }

  protected override execControl(
    sql: 'BEGIN IMMEDIATE' | 'COMMIT' | 'ROLLBACK',
  ): void {
    this.getStatement(sql).run();
  }
}

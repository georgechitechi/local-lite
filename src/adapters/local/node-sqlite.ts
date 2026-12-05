import { SyncSQLiteAdapterBase } from './sync-sqlite-base.js';

export interface NodeSqliteStatement {
  all(...params: any[]): any[];
  run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
  get?(...params: any[]): any;
}

export interface NodeSqliteDatabaseSync {
  prepare(sql: string): NodeSqliteStatement;
  exec(sql: string): void;
  close?(): void;
}

/**
 * Adapter for Node.js 22+ built-in `node:sqlite` (DatabaseSync).
 * Provides zero-dependency, native SQLite on modern Node.js runtimes.
 */
export class NodeSQLiteAdapter extends SyncSQLiteAdapterBase<
  NodeSqliteStatement,
  NodeSqliteDatabaseSync
> {
  constructor(nodeSqliteDb: any) {
    super(nodeSqliteDb as NodeSqliteDatabaseSync, 250);
  }
}

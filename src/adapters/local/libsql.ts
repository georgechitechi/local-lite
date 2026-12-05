import { LocalDBAdapter, LocalTransaction } from './index.js';

export interface LibSQLRow {
  [key: string]: any;
}

export interface LibSQLResultSet {
  columns: string[];
  rows: any[];
  rowsAffected?: number;
  lastInsertRowid?: bigint | number;
}

export interface LibSQLClient {
  execute(stmt: any): Promise<LibSQLResultSet>;
  transaction(mode?: 'write' | 'read' | 'deferred'): Promise<{
    execute(stmt: any): Promise<LibSQLResultSet>;
    commit(): Promise<void>;
    rollback(): Promise<void>;
  }>;
}

function normalizeRows(res: LibSQLResultSet): any[] {
  if (!res?.rows?.length) return [];
  const { columns, rows } = res;
  if (Array.isArray(rows[0]) && Array.isArray(columns)) {
    return rows.map((rowArr: any[]) =>
      Object.fromEntries(columns.map((col, i) => [col, rowArr[i]])),
    );
  }
  return rows;
}

/**
 * Adapter for `@libsql/client` (Turso & LibSQL).
 */
export class LibSQLAdapter implements LocalDBAdapter {
  readonly supportsSqlPushdown = true;
  private client: LibSQLClient;

  constructor(libsqlClient: any) {
    this.client = libsqlClient as LibSQLClient;
  }

  async execute(query: string, params: any[] = []): Promise<any[]> {
    const res = await this.client.execute({ sql: query, args: params });
    return normalizeRows(res);
  }

  async transaction<T>(
    action: (tx: LocalTransaction) => Promise<T>,
  ): Promise<T> {
    const tx = await this.client.transaction('write');
    try {
      const txWrapper: LocalTransaction = {
        execute: async (q, p = []) =>
          normalizeRows(await tx.execute({ sql: q, args: p })),
      };
      const result = await action(txWrapper);
      await tx.commit();
      return result;
    } catch (err) {
      try {
        await tx.rollback();
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }
}

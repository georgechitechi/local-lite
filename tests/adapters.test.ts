/// <reference types="node" />

import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  OpSQLiteAdapter,
  BetterSQLite3Adapter,
  LibSQLAdapter,
  SqlJsAdapter,
  NodeSQLiteAdapter,
  ExpoSQLiteAdapter,
  SqliteWasmAdapter,
  type SqliteWasmExecOptions,
} from '../src/adapters/local/index.js';
import { detectSQLiteType } from '../src/core/schema-manager.js';
import { KVStore } from '../src/kv-store/index.js';

describe('Multi-Driver SQLite Adapters', () => {
  it.each(['better-sqlite3', 'sql.js', 'sqlite-wasm', 'expo'])(
    '%s serializes reads and CTE writes behind transactions',
    async (driver) => {
      const raw = new DatabaseSync(':memory:');
      raw.exec('CREATE TABLE isolation_test (value TEXT)');
      const all = (sql: string, params: any[] = []) =>
        raw.prepare(sql).all(...params);
      const adapter = driver === 'better-sqlite3'
        ? new BetterSQLite3Adapter({
            prepare: (sql: string) => {
              const statement = raw.prepare(sql);
              const reader = statement.columns().length > 0;
              return {
                reader,
                all: (...params: any[]) => {
                  if (!reader) throw new Error('Statement does not return rows');
                  return statement.all(...params);
                },
                run: (...params: any[]) => statement.run(...params),
              };
            },
          })
        : driver === 'sql.js'
          ? new SqlJsAdapter({
              exec: (sql: string) => {
                const rows = all(sql);
                return rows.length
                  ? [{ columns: Object.keys(rows[0]), values: rows.map(Object.values) }]
                  : [];
              },
              run: (sql: string) => raw.exec(sql),
            })
          : driver === 'sqlite-wasm'
            ? new SqliteWasmAdapter({
                exec: (options: string | SqliteWasmExecOptions) =>
                  typeof options === 'string'
                    ? all(options)
                    : all(options.sql, options.bind),
              })
            : new ExpoSQLiteAdapter({
                getAllAsync: async (sql: string, params: any[]) => all(sql, params),
                runAsync: async (sql: string, params: any[]) =>
                  raw.prepare(sql).run(...params),
                execAsync: async (sql: string) => raw.exec(sql),
                withTransactionAsync: async (action: () => Promise<void>) => {
                  raw.exec('BEGIN');
                  try {
                    await action();
                    raw.exec('COMMIT');
                  } catch (error) {
                    raw.exec('ROLLBACK');
                    throw error;
                  }
                },
              });

      let start!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => { start = resolve; });
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const transaction = adapter.transaction(async (tx) => {
        await tx.execute("INSERT INTO isolation_test VALUES ('temporary')");
        start();
        await gate;
        throw new Error('rollback');
      });
      const rolledBack = expect(transaction).rejects.toThrow('rollback');
      try {
        await started;
        let finished = false;
        const read = adapter.execute('SELECT value FROM isolation_test')
          .then((rows) => { finished = true; return rows; });
        const write = adapter.execute(
          "WITH source(value) AS (SELECT 'persisted') INSERT INTO isolation_test SELECT value FROM source",
        );
        await Promise.resolve();
        expect(finished).toBe(false);
        release();
        await rolledBack;
        expect(await read).toEqual([]);
        await write;
        expect(await adapter.execute('SELECT value FROM isolation_test'))
          .toEqual([{ value: 'persisted' }]);
      } finally {
        release();
        raw.close();
      }
    },
  );

  it.each(['sql.js', 'sqlite-wasm'])(
    '%s serializes pruning with other writes and transactions',
    async (driver) => {
      const raw = new DatabaseSync(':memory:');
      raw.exec(`
        CREATE TABLE _local_kv_store (key TEXT PRIMARY KEY, expires_at INTEGER);
        INSERT INTO _local_kv_store VALUES ('expired', 1), ('active', NULL);
        CREATE TABLE other (value INTEGER);
        INSERT INTO other VALUES (1), (2);
      `);
      const execute = (sql: string, params: any[] = []) => {
        const statement = raw.prepare(sql);
        if (sql.startsWith('SELECT')) return statement.all(...params);
        statement.run(...params);
        return [];
      };
      const adapter = driver === 'sql.js'
        ? new SqlJsAdapter({
            exec: (sql: string) => {
              const rows = execute(sql);
              return rows.length
                ? [{ columns: Object.keys(rows[0]), values: rows.map(Object.values) }]
                : [];
            },
            prepare: (sql: string) => {
              let params: any[] = [];
              return {
                bind: (values: any[]) => { params = values; },
                step: () => { execute(sql, params); return false; },
                free: () => true,
              };
            },
            run: (sql: string) => { raw.exec(sql); },
          })
        : new SqliteWasmAdapter({
            exec: (options: string | SqliteWasmExecOptions) =>
              typeof options === 'string'
                ? execute(options)
                : execute(options.sql, options.bind),
          });

      try {
        const [count] = await Promise.all([
          KVStore.pruneExpired(adapter),
          adapter.execute('UPDATE other SET value = value + 1'),
        ]);
        expect(count).toBe(1);
        expect(await Promise.all([
          KVStore.pruneExpired(adapter),
          KVStore.pruneExpired(adapter),
        ])).toEqual([0, 0]);
      } finally {
        raw.close();
      }
    },
  );

  it('detects SQLite column types accurately from JavaScript values', () => {
    expect(detectSQLiteType(42)).toBe('INTEGER');
    expect(detectSQLiteType(true)).toBe('INTEGER');
    expect(detectSQLiteType(3.14159)).toBe('REAL');
    expect(detectSQLiteType('hello')).toBe('TEXT');
    expect(detectSQLiteType({ foo: 'bar' })).toBe('TEXT');
    expect(detectSQLiteType(new Uint8Array([1, 2, 3]))).toBe('BLOB');
  });

  it('OpSQLiteAdapter normalizes rows from @op-engineering/op-sqlite', async () => {
    const mockOpDb = {
      async executeAsync() {
        return { rows: [{ id: 'op-1', title: 'Op Item' }] };
      },
    };
    const adapter = new OpSQLiteAdapter(mockOpDb);
    const rows = await adapter.execute('SELECT * FROM test');
    expect(rows).toEqual([{ id: 'op-1', title: 'Op Item' }]);
  });

  it('BetterSQLite3Adapter executes queries safely', async () => {
    const mockBetterDb = {
      prepare() {
        return {
          all: () => [{ id: 'b3-1', title: 'Better Item' }],
          run: () => ({ changes: 1 }),
        };
      },
      transaction: (fn: any) => fn,
    };
    const adapter = new BetterSQLite3Adapter(mockBetterDb);
    const rows = await adapter.execute('SELECT * FROM test');
    expect(rows).toEqual([{ id: 'b3-1', title: 'Better Item' }]);
  });

  it('LibSQLAdapter maps columns and rows from Turso / @libsql/client', async () => {
    const mockLibSql = {
      async execute() {
        return {
          columns: ['id', 'name'],
          rows: [
            ['lib-1', 'Alice'],
            ['lib-2', 'Bob'],
          ],
        };
      },
      async batch() {
        return [];
      },
    };
    const adapter = new LibSQLAdapter(mockLibSql);
    const rows = await adapter.execute('SELECT * FROM users');
    expect(rows).toEqual([
      { id: 'lib-1', name: 'Alice' },
      { id: 'lib-2', name: 'Bob' },
    ]);
  });

  it('SqlJsAdapter executes WebAssembly SQL queries', async () => {
    const mockSqlJs = {
      exec() {
        return [{ columns: ['id', 'color'], values: [['1', 'blue']] }];
      },
      prepare() {
        let stepped = false;
        return {
          bind() {},
          step() {
            if (!stepped) {
              stepped = true;
              return true;
            }
            return false;
          },
          getAsObject() {
            return { id: '1', color: 'green' };
          },
          free() {
            return true;
          },
        };
      },
    };
    const adapter = new SqlJsAdapter(mockSqlJs);
    const rows = await adapter.execute('SELECT * FROM test WHERE id = ?', [
      '1',
    ]);
    expect(rows).toEqual([{ id: '1', color: 'green' }]);
  });

  it('NodeSQLiteAdapter executes on Node 22+ built-in DatabaseSync', async () => {
    const mockNodeDb = {
      prepare() {
        return {
          all: () => [{ id: 'node-1', runtime: 'node:sqlite' }],
          run: () => ({ changes: 1 }),
        };
      },
    };
    const adapter = new NodeSQLiteAdapter(mockNodeDb);
    const rows = await adapter.execute('SELECT * FROM test');
    expect(rows).toEqual([{ id: 'node-1', runtime: 'node:sqlite' }]);
  });

  it('ExpoSQLiteAdapter executes reads directly, uses runAsync for writes, and supports transactions', async () => {
    const getAllSpy = vi
      .fn()
      .mockResolvedValue([{ id: 'expo-1', title: 'Task' }]);
    const runAsyncSpy = vi
      .fn()
      .mockResolvedValue({ changes: 1, lastInsertRowId: 10 });
    const execAsyncSpy = vi.fn().mockResolvedValue(undefined);
    const withTxSpy = vi
      .fn()
      .mockImplementation(async (cb: () => Promise<void>) => {
        await cb();
      });

    const mockExpoDb = {
      getAllAsync: getAllSpy,
      runAsync: runAsyncSpy,
      execAsync: execAsyncSpy,
      withTransactionAsync: withTxSpy,
    };

    const adapter = new ExpoSQLiteAdapter(mockExpoDb);

    // 1. Read query (SELECT) uses getAllAsync directly
    const readRows = await adapter.execute('SELECT * FROM tasks WHERE id = ?', [
      'expo-1',
    ]);
    expect(readRows).toEqual([{ id: 'expo-1', title: 'Task' }]);
    expect(getAllSpy).toHaveBeenCalledWith('SELECT * FROM tasks WHERE id = ?', [
      'expo-1',
    ]);

    // 2. Write query with parameters uses runAsync (faster, no dummy rows)
    const writeRows = await adapter.execute(
      'INSERT INTO tasks (title) VALUES (?)',
      ['New'],
    );
    expect(runAsyncSpy).toHaveBeenCalledWith(
      'INSERT INTO tasks (title) VALUES (?)',
      ['New'],
    );
    expect(writeRows).toEqual([{ changes: 1, lastInsertRowId: 10 }]);

    // 3. Parameterless DDL uses execAsync
    await adapter.execute(
      'CREATE TABLE IF NOT EXISTS test (id TEXT PRIMARY KEY)',
    );
    expect(execAsyncSpy).toHaveBeenCalledWith(
      'CREATE TABLE IF NOT EXISTS test (id TEXT PRIMARY KEY)',
    );

    // 4. Atomic transaction execution
    const txResult = await adapter.transaction(async (tx) => {
      await tx.execute('UPDATE tasks SET title = ? WHERE id = ?', [
        'Done',
        'expo-1',
      ]);
      return 'tx-success';
    });
    expect(withTxSpy).toHaveBeenCalledTimes(1);
    expect(txResult).toBe('tx-success');
  });
});

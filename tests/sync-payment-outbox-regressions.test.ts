import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { PostgresRemoteAdapter } from '../src/adapters/remote/postgres.js';
import {
  createPaymentServerHandler,
  createSqlPaymentStore,
} from '../src/payments/server.js';
import type { SqlExecutor } from '../src/server/sqlDialect.js';
import { createPaymentRegistry } from '../src/payments/registry.js';
import { OutboxStore } from '../src/core/outbox-store.js';
import { NodeSQLiteAdapter } from '../src/adapters/local/node-sqlite.js';
import { LocalFirstClient } from '../src/core/client.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';
import { DefaultNetworkStatusProvider } from '../src/adapters/network/index.js';
import { subscribeLiveQuery } from '../src/reactive/live-query.js';
import {
  createServer,
  createSyncEndpoint,
  defineServerConfig,
  MemoryServerSyncStorage,
} from '../src/server/index.js';

describe('Sync, Payment, Outbox & LiveQuery Regressions', () => {
  it('pulls all Postgres pages across tables before advancing the checkpoint', async () => {
    const tables: Record<string, Array<{ id: string; updated_at: number }>> = {
      tasks: ['a', 'b', 'c'].map((id) => ({ id, updated_at: 100 })),
      notes: [{ id: 'later', updated_at: 1000 }],
    };
    const adapter = new PostgresRemoteAdapter({
      tables: ['tasks', 'notes'],
      pageSize: 1,
      executor: {
        async query<T>(sql: string, params: unknown[] = []) {
          const table = sql.includes('"tasks"') ? 'tasks' : 'notes';
          const rows = tables[table].filter((row) =>
            sql.includes(' OR ')
              ? row.updated_at > Number(params[0]) ||
                (row.updated_at === Number(params[1]) &&
                  row.id > String(params[2]))
              : row.updated_at > Number(params[0]),
          );
          return { rows: rows.slice(0, Number(params.at(-1))) as T[] };
        },
      },
    });

    const result = await adapter.fetchChanges(0);
    expect(result.changes.map((change) => change.rowId)).toEqual([
      'a',
      'b',
      'c',
      'later',
    ]);
    expect(result.timestamp).toBe(1000);
    expect(result.hasMore).toBe(false);
  });

  it('rejects a partial Postgres pull when a later page fails', async () => {
    let queries = 0;
    const adapter = new PostgresRemoteAdapter({
      tables: ['tasks'],
      pageSize: 1,
      executor: {
        async query<T>() {
          if (++queries > 1) throw new Error('database unavailable');
          return {
            rows: [
              { id: 'a', updated_at: 100 },
              { id: 'b', updated_at: 100 },
            ] as T[],
          };
        },
      },
    });
    await expect(adapter.fetchChanges(0)).rejects.toThrow('database unavailable');
  });

  it('P0-1 & P1-1: PostgresRemoteAdapter qualifies updated_at in ON CONFLICT WHERE and uses LIMIT pageSize + 1', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const adapter = new PostgresRemoteAdapter({
      tables: ['todos'],
      pageSize: 2,
      executor: {
        async query<T = Record<string, unknown>>(
          sql: string,
          params: unknown[] = [],
        ) {
          queries.push({ sql, params });
          if (sql.startsWith('SELECT')) {
            // Exact pageSize rows (2, not 3) => hasMore must be false
            return {
              rows: [
                { id: 't1', title: 'One', updated_at: 100 },
                { id: 't2', title: 'Two', updated_at: 200 },
              ] as unknown as T[],
            };
          }
          return { rows: [] };
        },
      },
    });

    await adapter.pushChanges([
      {
        id: 'op-1',
        tableName: 'todos',
        rowId: 't1',
        operation: 'INSERT',
        payload: { id: 't1', title: 'One' },
        timestamp: 100,
      },
    ]);

    expect(queries[0].sql).toContain(
      'WHERE "public"."todos"."updated_at" IS NULL OR "public"."todos"."updated_at" < EXCLUDED."updated_at"',
    );

    const deltas = await adapter.fetchChanges(0);
    expect(queries[1].params.at(-1)).toBe(3); // pageSize + 1
    expect(deltas.hasMore).toBe(false);
    expect(deltas.changes).toHaveLength(2);
  });

  it('P0-2: payment webhook handler executes onCompleted once under concurrent duplicate callbacks', async () => {
    let status: 'pending' | 'completed' | 'failed' = 'pending';
    const onCompleted = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    const registry = createPaymentRegistry();
    registry.register({
      id: 'mockpay',
      label: 'MockPay',
      supportedCurrencies: ['USD'],
      initiate: async (input) => ({
        success: true,
        status: 'pending',
        provider: 'mockpay',
        actionId: input.actionId,
        providerRef: 'ref-1',
      }),
      verifyWebhook: async () => ({
        verified: true,
        status: 'completed',
        actionId: 'act-1',
        amount: 50,
        currency: 'USD',
      }),
    });

    const store = {
      findByActionId: async () => ({
        actionId: 'act-1',
        provider: 'mockpay',
        currency: 'USD',
        amount: 50,
        status,
        providerRef: 'ref-1',
      }),
      reserve: async () => {},
      markPending: async () => {},
      markFinal: async (
        _actionId: string,
        next: 'completed' | 'failed' | 'unknown',
      ) => {
        if (next === 'completed' || next === 'failed') status = next;
      },
      claimFinal: async (_actionId: string, next: 'completed' | 'failed') => {
        if (status === 'completed' || status === 'failed') return false;
        status = next;
        return true;
      },
    };

    const handler = createPaymentServerHandler({
      registry,
      store,
      onCompleted,
      allowUnauthenticatedInitiation: true,
    });

    const makeReq = () =>
      new Request('http://localhost/api/payments/callback?provider=mockpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'paid' }),
      });

    const [res1, res2] = await Promise.all([
      handler(makeReq()),
      handler(makeReq()),
    ]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it('P0-2: createSqlPaymentStore.ensureSchema uses valid MySQL DDL and recovers from transient failures', async () => {
    const executed: string[] = [];
    let failFirst = true;
    const executor: SqlExecutor = {
      dialect: 'mysql',
      query: async () => [],
      execute: async (sql: string) => {
        executed.push(sql);
        if (failFirst) {
          failFirst = false;
          throw new Error('transient connection reset');
        }
        const dupErr: any = new Error('Duplicate key name');
        dupErr.code = 'ER_DUP_KEYNAME';
        throw dupErr;
      },
      withTransaction: async (fn) => fn(executor),
    };
    const store = createSqlPaymentStore(executor);

    const registry = createPaymentRegistry();
    const handler = createPaymentServerHandler({
      registry,
      store,
      allowUnauthenticatedInitiation: true,
    });

    // First call fails transiently
    await expect(
      handler(
        new Request('http://localhost/api/payments/status?actionId=a1', {
          method: 'GET',
        }),
      ),
    ).rejects.toThrow('transient connection reset');

    // Second call retries ensureSchema (not poisoned) and tolerates ER_DUP_KEYNAME
    const res = await handler(
      new Request('http://localhost/api/payments/status?actionId=a1', {
        method: 'GET',
      }),
    );
    expect(res.status).toBe(200);
    expect(executed[0]).not.toContain('IF NOT EXISTS');
    expect(executed[0]).toContain('CREATE UNIQUE INDEX');
  });

  it('P0-3: OutboxStore.insertRecords binds all parameters without inlining timestamps and handles NaN', async () => {
    const raw = new DatabaseSync(':memory:');
    const db = new NodeSQLiteAdapter(raw);
    await OutboxStore.ensureSchema(db);

    const capturedSql: string[] = [];
    const origExec = db.transaction.bind(db);
    await origExec(async (tx) => {
      const wrappedTx = {
        execute: async (sql: string, params?: any[]) => {
          capturedSql.push(sql);
          return tx.execute(sql, params);
        },
      };
      await OutboxStore.insertRecords(wrappedTx, [
        {
          id: 'o1',
          tableName: 'tasks',
          rowId: 'r1',
          operation: 'INSERT',
          payload: { id: 'r1' },
          timestamp: Number.NaN,
        },
        {
          id: 'o2',
          tableName: 'tasks',
          rowId: 'r2',
          operation: 'INSERT',
          payload: { id: 'r2' },
          timestamp: 1760000000000,
        },
      ]);
    });

    expect(capturedSql[0]).toContain("(?, ?, ?, ?, ?, ?, 'PENDING', 0)");
    expect(capturedSql[0]).not.toContain('1760000000000');
    const records = await OutboxStore.getAllRecords(db);
    expect(records).toHaveLength(2);
    expect(Number.isFinite(records[0].timestamp)).toBe(true);
    db.close();
  });

  it('P1-2: subscribeLiveQuery skips disposed callbacks and tolerates circular options', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });
    await client.initialize();
    await client.insert('tasks', { id: 't1', title: 'Alpha' });

    // Mount first subscriber and let shared state populate
    const sub1 = subscribeLiveQuery(client, 'tasks', { limit: 10 }, () => {});
    await new Promise((r) => setTimeout(r, 15));

    // Mount second subscriber with identical options and dispose immediately
    const onUpdateDisposed = vi.fn();
    const sub2 = subscribeLiveQuery(
      client,
      'tasks',
      { limit: 10 },
      onUpdateDisposed,
    );
    sub2.dispose();
    await new Promise((r) => setTimeout(r, 15));
    expect(onUpdateDisposed).not.toHaveBeenCalled();
    sub1.dispose();

    // Circular options object must not throw RangeError
    const circular: any = { limit: 5 };
    circular.self = circular;
    const sub3 = subscribeLiveQuery(client, 'tasks', circular, () => {});
    sub3.dispose();

    await client.close();
  });

  it('P1-3: createSyncEndpoint rejects oversized chunked POST bodies without Content-Length', async () => {
    const server = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/api/sync': createSyncEndpoint({
            storage: new MemoryServerSyncStorage(),
            secret: 'top-secret',
            maxRequestBytes: 1024,
          }),
        },
      }),
    );

    const bigBody = JSON.stringify({
      operations: [{ id: '1', payload: { text: 'x'.repeat(2048) } }],
    });
    const res = await server.fetch(
      new Request('http://localhost/api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sync-secret': 'top-secret',
        },
        body: bigBody,
      }),
    );
    expect(res.status).toBe(413);
  });
});

import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  LocalFirstClient,
  SyncShapeManager,
  OutboxStore,
  DefaultNetworkStatusProvider,
} from '../src/core/index.js';
import { NodeSQLiteAdapter } from '../src/adapters/local/node-sqlite.js';
import { SelfHostedRemoteAdapter } from '../src/adapters/remote/self-hosted.js';
import {
  createServer,
  createSyncEndpoint,
  defineServerConfig,
  SQLiteServerSyncStorage,
} from '../src/server/index.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';

function openDiskWal(dir: string, fileName: string): NodeSQLiteAdapter {
  const raw = new DatabaseSync(path.join(dir, fileName));
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA synchronous = NORMAL;');
  raw.exec('PRAGMA busy_timeout = 5000;');
  return new NodeSQLiteAdapter(raw);
}

describe('SyncShapeManager & real on-disk multi-device soak test', () => {
  it('SyncShapeManager filters deltas and prunes out-of-shape rows locally without touching outbox', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['orders'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });
    await client.initialize();

    const now = 1_760_000_000_000;
    const shapes = new SyncShapeManager([
      {
        table: 'orders',
        where: { status: { $ne: 'archived' } },
        maxAgeMs: 30 * 86_400_000,
        maxRows: 3,
        timestampColumn: 'updated_at',
      },
    ]);

    // Seed 6 rows: 1 archived, 1 expired, 4 active (maxRows=3 should evict oldest active too)
    await client.insertMany(
      'orders',
      [
        { id: 'o-arch', status: 'archived', updated_at: now },
        { id: 'o-old', status: 'open', updated_at: now - 40 * 86_400_000 },
        { id: 'o-1', status: 'open', updated_at: now - 4000 },
        { id: 'o-2', status: 'open', updated_at: now - 3000 },
        { id: 'o-3', status: 'open', updated_at: now - 2000 },
        { id: 'o-4', status: 'open', updated_at: now - 1000 },
      ],
      { skipOutbox: true },
    );

    const deletedEvents: string[] = [];
    client.events.on('orders', (ev) => {
      if (ev.operation === 'DELETE') deletedEvents.push(ev.rowId);
    });

    const dryRes = await shapes.pruneTable(client, 'orders', {
      now,
      dryRun: true,
    });
    expect(dryRes).toEqual({ table: 'orders', evictedCount: 3, dryRun: true });
    expect(deletedEvents).toEqual([]);

    const res = await shapes.pruneTable(client, 'orders', now);
    expect(res.evictedCount).toBe(3); // o-arch, o-old, o-1
    expect(deletedEvents.sort()).toEqual(['o-1', 'o-arch', 'o-old']);

    const remaining = await client.findMany('orders', { orderBy: 'id' });
    expect(remaining.map((r: any) => r.id)).toEqual(['o-2', 'o-3', 'o-4']);

    // Pruning must NEVER enqueue outbox deletes
    const outboxCounts = await OutboxStore.getCounts(db);
    expect(outboxCounts.total).toBe(0);

    // filterDeltas converts newly archived remote row into local DELETE
    const filtered = shapes.filterDeltas(
      {
        timestamp: now + 1000,
        changes: [
          {
            tableName: 'orders',
            rowId: 'o-2',
            operation: 'UPDATE',
            payload: { id: 'o-2', status: 'archived', updated_at: now + 1000 },
            timestamp: now + 1000,
          },
          {
            tableName: 'orders',
            rowId: 'o-5',
            operation: 'INSERT',
            payload: { id: 'o-5', status: 'open', updated_at: now + 1000 },
            timestamp: now + 1000,
          },
        ],
      },
      now + 1000,
    );
    expect(filtered.changes[0].operation).toBe('DELETE');
    expect(filtered.changes[1].operation).toBe('INSERT');

    await client.close();
  });

  it('On-disk WAL soak: 2 devices + SQLiteServerSyncStorage + gzip + coalescing + crash recovery + shape pruning', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'local-lite-soak-'));
    const serverDb = openDiskWal(dir, 'server.db');
    const dbA = openDiskWal(dir, 'device-a.db');
    const dbB = openDiskWal(dir, 'device-b.db');

    const storage = new SQLiteServerSyncStorage(serverDb);
    const server = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/api/sync': createSyncEndpoint({
            storage,
            secret: 'soak-secret',
          }),
        },
      }),
    );

    const inProcessFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input as Request).url;
      return server.fetch(new Request(url, init));
    };

    const clientA = new LocalFirstClient({
      local: dbA,
      remote: new SelfHostedRemoteAdapter({
        url: 'http://localhost/api/sync',
        token: 'soak-secret',
        tables: ['tasks'],
        compress: true,
        compressMinBytes: 128,
        fetch: inProcessFetch,
      }),
      network: new DefaultNetworkStatusProvider(true),
      tables: ['tasks'],
      autoSchema: true,
      coalesceOutbox: true,
      autoStart: false,
      logger: false,
    });

    const clientB = new LocalFirstClient({
      local: dbB,
      remote: new SelfHostedRemoteAdapter({
        url: 'http://localhost/api/sync',
        token: 'soak-secret',
        tables: ['tasks'],
        compress: true,
        fetch: inProcessFetch,
      }),
      network: new DefaultNetworkStatusProvider(true),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });

    try {
      await clientA.initialize();
      await clientB.initialize();

      // 1. Device A creates 120 tasks offline, edits 40 of them twice (coalesced), deletes 10
      const now = Date.now();
      await clientA.insertMany(
        'tasks',
        Array.from({ length: 120 }, (_, i) => ({
          id: `soak-${i}`,
          title: `Task ${i}`,
          status: i % 4 === 0 ? 'archived' : 'open',
          updated_at: now + i,
        })),
      );
      for (let i = 0; i < 40; i++) {
        await clientA.update('tasks', `soak-${i}`, { title: `Task ${i} v1` });
        await clientA.update('tasks', `soak-${i}`, { title: `Task ${i} v2` });
      }
      for (let i = 110; i < 120; i++) {
        await clientA.delete('tasks', `soak-${i}`);
      }

      // 2. Simulate crash mid-push (mark outbox PROCESSING) and recover
      await dbA.execute(
        `UPDATE sync_outbox SET status = 'PROCESSING' WHERE status = 'PENDING'`,
      );
      await OutboxStore.resetStaleProcessing(dbA);

      // 3. Drain Device A outbox to on-disk SQLiteServerSyncStorage over gzip HTTP
      while ((await OutboxStore.getCounts(dbA)).pending > 0) {
        await clientA.syncWorker.pushLocalChanges();
      }
      expect((await OutboxStore.getCounts(dbA)).pending).toBe(0);

      // 4. Device B pulls everything from on-disk server
      await clientB.syncWorker.pullRemoteChanges();
      const allOnB = await clientB.findMany('tasks');
      expect(allOnB).toHaveLength(110); // 120 created - 10 deleted
      const sample = await clientB.findById('tasks', 'soak-5');
      expect(sample?.title).toBe('Task 5 v2');

      // 5. Device B prunes archived tasks via SyncShapeManager (local-only eviction)
      const shapeMgr = new SyncShapeManager([
        { table: 'tasks', where: { status: { $ne: 'archived' } } },
      ]);
      const pruned = await shapeMgr.pruneTable(clientB, 'tasks');
      expect(pruned.evictedCount).toBeGreaterThan(0);
      expect((await OutboxStore.getCounts(dbB)).total).toBe(0);

      const openOnB = await clientB.findMany('tasks');
      expect(openOnB.every((r: any) => r.status !== 'archived')).toBe(true);
    } finally {
      await clientA.close().catch(() => {});
      await clientB.close().catch(() => {});
      serverDb.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

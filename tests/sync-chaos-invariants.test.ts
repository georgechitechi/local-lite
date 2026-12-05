import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  LocalFirstClient,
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

/** Deterministic Mulberry32 PRNG so any chaos failure is 100% reproducible via seed. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function openDiskWal(filePath: string): NodeSQLiteAdapter {
  const raw = new DatabaseSync(filePath);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA synchronous = NORMAL;');
  raw.exec('PRAGMA busy_timeout = 5000;');
  return new NodeSQLiteAdapter(raw);
}

describe('P0 Sync Invariants: Deterministic Chaos, Fault Injection & Crash Recovery', () => {
  it('converges 3 devices to identical state under seeded random mutations, network drops, and restarts', async () => {
    const seed = Number(process.env.CHAOS_SEED || 20261205);
    const rng = createRng(seed);
    const dir = mkdtempSync(path.join(tmpdir(), 'local-lite-chaos-'));

    const serverDb = openDiskWal(path.join(dir, 'server.db'));
    const storage = new SQLiteServerSyncStorage(serverDb);
    const app = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/sync': createSyncEndpoint({
            storage,
            allowUnauthenticated: true,
            maxOperations: 50,
            maxPullLimit: 25,
          }),
        },
      }),
    );

    let faultRate = 0.25;
    const makeChaosFetch = (): typeof fetch => async (input, init) => {
      if (faultRate > 0 && rng() < faultRate) {
        if (rng() < 0.5) {
          return new Response(JSON.stringify({ error: 'Injected 503' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error('Injected transient network drop');
      }
      const url = typeof input === 'string' ? input : input.toString();
      return app.fetch(new Request(url, init));
    };

    const dbPaths = ['dev-a.db', 'dev-b.db', 'dev-c.db'].map((f) =>
      path.join(dir, f),
    );
    const networks = dbPaths.map(() => new DefaultNetworkStatusProvider(true));

    const openClient = async (idx: number): Promise<LocalFirstClient> => {
      const client = new LocalFirstClient({
        local: openDiskWal(dbPaths[idx]),
        remote: new SelfHostedRemoteAdapter({
          url: 'http://chaos.local/sync',
          fetch: makeChaosFetch(),
          tables: ['items'],
          compress: true,
        }),
        network: networks[idx],
        tables: ['items'],
        autoSchema: true,
        autoStart: false,
        logger: false,
        retry: { maxRetries: 1, initialDelayMs: 1, maxDelayMs: 5 },
      });
      await client.initialize();
      return client;
    };

    const clients = await Promise.all([0, 1, 2].map(openClient));
    const keyPool = Array.from({ length: 15 }, (_, i) => `item-${i}`);
    let logicalClock = 1_760_000_000_000;

    try {
      for (let step = 0; step < 120; step++) {
        const idx = Math.floor(rng() * clients.length);
        const client = clients[idx];
        const action = rng();
        const id = keyPool[Math.floor(rng() * keyPool.length)];
        logicalClock += 10;

        if (action < 0.35) {
          // Insert or update
          const existing = await client.findById('items', id);
          if (!existing) {
            await client.insert(
              'items',
              {
                id,
                title: `s${step}-d${idx}`,
                rev: step,
                updated_at: logicalClock,
              },
              { customTimestamp: logicalClock },
            );
          } else {
            await client.update(
              'items',
              id,
              {
                title: `s${step}-d${idx}`,
                rev: step,
                updated_at: logicalClock,
              },
              { customTimestamp: logicalClock },
            );
          }
        } else if (action < 0.45) {
          // Delete if present
          const existing = await client.findById('items', id);
          if (existing) {
            await client.delete('items', id, { customTimestamp: logicalClock });
          }
        } else if (action < 0.65) {
          // Push under chaos
          await client.syncWorker.pushLocalChanges().catch(() => {});
        } else if (action < 0.85) {
          // Pull under chaos
          await client.syncWorker.pullRemoteChanges().catch(() => {});
        } else if (action < 0.93) {
          // Toggle offline/online
          networks[idx].setOnline(!networks[idx].isOnline());
        } else {
          // Simulate abrupt crash & cold restart of this device
          await client.close();
          clients[idx] = await openClient(idx);
        }
      }

      // Heal network and drain all devices cleanly (2 rounds for full convergence)
      faultRate = 0;
      for (const net of networks) net.setOnline(true);

      for (let round = 0; round < 3; round++) {
        for (const client of clients) {
          await client.retryFailedMutations();
          await client.syncWorker.pushLocalChanges();
          await client.syncWorker.pullRemoteChanges();
        }
      }

      // Invariant A: Every device has 0 remaining outbox mutations
      for (const client of clients) {
        const counts = await OutboxStore.getCounts(client.db);
        expect(
          counts.pending + counts.processing + counts.failed,
          `seed=${seed}`,
        ).toBe(0);
      }

      // Invariant B: All 3 devices converged to byte-for-byte identical table state
      const snapshots = await Promise.all(
        clients.map(async (c) => {
          const rows = await c.findMany('items', { orderBy: 'id' });
          return rows.map((r: any) => ({
            id: r.id,
            title: r.title,
            rev: r.rev,
          }));
        }),
      );

      expect(snapshots[0], `seed=${seed} A vs B`).toEqual(snapshots[1]);
      expect(snapshots[1], `seed=${seed} B vs C`).toEqual(snapshots[2]);
    } finally {
      for (const c of clients) await c.close().catch(() => {});
      serverDb.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles duplicate, out-of-order, and stale-timestamp deltas idempotently without clobbering newer writes', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: db,
      remote: {
        pushChanges: async () => ({
          success: true,
          successfulIds: [],
          failedIds: [],
        }),
        fetchChanges: async (since) => ({ timestamp: since, changes: [] }),
        subscribeToLiveChanges: () => () => {},
      },
      network: new DefaultNetworkStatusProvider(false),
      tables: ['docs'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });
    await client.initialize();

    // Local newer edit at t=2000 (still pending in outbox)
    await client.insert(
      'docs',
      { id: 'd-1', title: 'Local Newer', updated_at: 2000 },
      { customTimestamp: 2000 },
    );

    const staleDelta = {
      timestamp: 1500,
      changes: [
        {
          tableName: 'docs',
          rowId: 'd-1',
          operation: 'UPDATE' as const,
          payload: { id: 'd-1', title: 'Stale Remote', updated_at: 1500 },
          timestamp: 1500,
        },
        {
          tableName: 'docs',
          rowId: 'd-2',
          operation: 'INSERT' as const,
          payload: { id: 'd-2', title: 'Remote Insert', updated_at: 1500 },
          timestamp: 1500,
        },
      ],
    };

    // Deliver the same batch twice (duplicate delivery)
    await client.syncWorker.applyDeltasLocally(staleDelta);
    await client.syncWorker.applyDeltasLocally(staleDelta);

    const d1 = await client.findById('docs', 'd-1');
    const d2 = await client.findById('docs', 'd-2');
    const all = await client.findMany('docs');

    expect(d1?.title).toBe('Local Newer');
    expect(d2?.title).toBe('Remote Insert');
    expect(all).toHaveLength(2);

    await client.close();
  });

  it('recovers stale PROCESSING outbox records after crash-before-ack and deduplicates on retry', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'local-lite-crash-ack-'));
    const serverDb = openDiskWal(path.join(dir, 'server.db'));
    const clientPath = path.join(dir, 'client.db');
    const storage = new SQLiteServerSyncStorage(serverDb);

    const app = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/sync': createSyncEndpoint({
            storage,
            allowUnauthenticated: true,
          }),
        },
      }),
    );

    let dropAckOnce = true;
    const crashAckFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const res = await app.fetch(new Request(url, init));
      // Server committed the push, but client crashes before receiving the HTTP response
      if (init?.method === 'POST' && dropAckOnce) {
        dropAckOnce = false;
        throw new Error('Simulated crash before ack');
      }
      return res;
    };

    const makeClient = async () => {
      const c = new LocalFirstClient({
        local: openDiskWal(clientPath),
        remote: new SelfHostedRemoteAdapter({
          url: 'http://crash.local/sync',
          fetch: crashAckFetch,
          tables: ['invoices'],
        }),
        network: new DefaultNetworkStatusProvider(true),
        tables: ['invoices'],
        autoSchema: true,
        autoStart: false,
        logger: false,
        retry: 0,
      });
      await c.initialize();
      return c;
    };

    let client = await makeClient();
    try {
      await client.insert('invoices', { id: 'inv-1', amount: 500 });
      await client.syncWorker.pushLocalChanges().catch(() => {});

      // Simulate process dying while record was still marked PROCESSING
      await client.db.execute(
        `UPDATE sync_outbox SET status = 'PROCESSING' WHERE row_id = 'inv-1'`,
      );
      await client.close();

      // Cold restart: initialize() must reset PROCESSING -> PENDING and idempotently re-push
      client = await makeClient();
      await client.syncWorker.pushLocalChanges();

      const counts = await OutboxStore.getCounts(client.db);
      expect(counts.pending + counts.processing + counts.failed).toBe(0);

      // Server must have exactly 1 record for inv-1 (idempotent replay)
      const serverDeltas = await storage.getDeltas(['invoices'], 0, 100);
      const matching = serverDeltas.changes.changes.filter(
        (c) => c.rowId === 'inv-1',
      );
      expect(matching).toHaveLength(1);
    } finally {
      await client.close().catch(() => {});
      serverDb.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

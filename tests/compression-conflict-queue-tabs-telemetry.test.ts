import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  LocalFirstClient,
  ConflictQueueManager,
  createManualConflictResolver,
  TabCoordinator,
  EventEmitter,
  DefaultNetworkStatusProvider,
  type BroadcastChannelLike,
  type SlowQueryEvent,
} from '../src/core/index.js';
import { NodeSQLiteAdapter } from '../src/adapters/local/node-sqlite.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';
import { SelfHostedRemoteAdapter } from '../src/adapters/remote/self-hosted.js';
import {
  createServer,
  createSyncEndpoint,
  createSyncEventBroker,
  createSyncEventsHandler,
  defineServerConfig,
  MemoryServerSyncStorage,
} from '../src/server/index.js';
import {
  decryptBackupData,
  encryptBackupData,
} from '../src/backups/encryption.js';
import { gzipEncode } from '../src/utils/compression.js';

describe('Gzip Compression, ConflictQueue, TabCoordinator & Slow-Query Telemetry', () => {
  it('P1: encryptBackupData and decryptBackupData reject out-of-range PBKDF2 iteration headers (CPU DoS & weak-KDF protection)', async () => {
    await expect(
      encryptBackupData(
        new TextEncoder().encode('hello backup'),
        'strong-passphrase',
        { iterations: 1000 },
      ),
    ).rejects.toThrow(/Unsupported backup key derivation iterations/);

    const encrypted = await encryptBackupData(
      new TextEncoder().encode('hello backup'),
      'strong-passphrase',
      { iterations: 100_000 },
    );
    // Tamper big-endian uint32 iterations at byte offset 6 to 0xFFFFFFFF
    const tampered = new Uint8Array(encrypted);
    new DataView(tampered.buffer).setUint32(6, 0xffffffff, false);

    await expect(
      decryptBackupData(tampered, 'strong-passphrase'),
    ).rejects.toThrow(/Unsupported backup key derivation iterations/);
  });

  it('P1: createSyncEventsHandler requires scopeId by default and allows opt-in global stream', async () => {
    const broker = createSyncEventBroker();
    const handler = createSyncEventsHandler({
      broker,
      authenticate: async () => true,
    });

    const missingScope = await handler(
      new Request('http://localhost/api/sync/events', { method: 'GET' }),
    );
    expect(missingScope.status).toBe(400);

    const ac = new AbortController();
    const withScope = await handler(
      new Request('http://localhost/api/sync/events?scopeId=ws-1', {
        method: 'GET',
        signal: ac.signal,
      }),
    );
    expect(withScope.status).toBe(200);
    ac.abort();
  });

  it('Feature: gzip sync compression works end-to-end and enforces decompressed maxRequestBytes', async () => {
    const storage = new MemoryServerSyncStorage();
    const server = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/api/sync': createSyncEndpoint({
            storage,
            secret: 'gzip-secret',
            maxRequestBytes: 4096,
          }),
        },
      }),
    );

    const seenEncodings: Array<string | null> = [];
    const customFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input as Request).url;
      const req = new Request(url, init);
      seenEncodings.push(req.headers.get('content-encoding'));
      return server.fetch(req);
    };

    const remote = new SelfHostedRemoteAdapter({
      url: 'http://localhost/api/sync',
      token: 'gzip-secret',
      tables: ['notes'],
      compress: true,
      compressMinBytes: 64,
      fetch: customFetch,
    });

    const pushRes = await remote.pushChanges([
      {
        id: 'op-1',
        tableName: 'notes',
        rowId: 'n-1',
        operation: 'INSERT',
        payload: {
          id: 'n-1',
          body: 'Repeated compressible text '.repeat(25),
        },
        timestamp: 1000,
      },
    ]);

    expect(pushRes.success).toBe(true);
    expect(seenEncodings[0]).toBe('gzip');

    const pulled = await remote.fetchChanges(0);
    expect(pulled.changes).toHaveLength(1);
    expect(pulled.changes[0].rowId).toBe('n-1');

    // Zip-bomb test: highly compressible payload > maxRequestBytes (4096) when decompressed
    const hugeJson = JSON.stringify({
      operations: [{ id: 'bomb', payload: { text: 'A'.repeat(20_000) } }],
    });
    const compressedBomb = await gzipEncode(hugeJson);
    expect(compressedBomb.byteLength).toBeLessThan(4096);

    const bombRes = await server.fetch(
      new Request('http://localhost/api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'x-sync-secret': 'gzip-secret',
        },
        body: compressedBomb as BodyInit,
      }),
    );
    expect(bombRes.status).toBe(413);
  });

  it('Feature: ConflictQueueManager records conflicts and resolves them manually', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const queue = new ConflictQueueManager(db);
    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['notes'],
      autoSchema: true,
      autoStart: false,
      logger: false,
      conflictResolver: createManualConflictResolver(queue, 'keep-local'),
    });
    await client.initialize();

    await client.insert('notes', {
      id: 'n-1',
      title: 'Local Draft',
      body: 'Offline edit',
    });

    await client.syncWorker.applyDeltasLocally({
      timestamp: 2000,
      changes: [
        {
          tableName: 'notes',
          rowId: 'n-1',
          operation: 'UPDATE',
          payload: { id: 'n-1', title: 'Remote Edit', body: 'Server text' },
          timestamp: 2000,
        },
      ],
    });

    expect(await queue.getPendingCount()).toBe(1);
    const pending = await queue.listConflicts({ status: 'PENDING' });
    expect(pending).toHaveLength(1);
    expect(pending[0].remotePayload?.title).toBe('Remote Edit');

    // Resolve manually with a merged payload
    const resolved = await queue.resolveConflict(client, pending[0].id, {
      merged: { title: 'Merged Title', body: 'Offline edit + Server text' },
    });
    expect(resolved?.status).toBe('RESOLVED');
    expect(await queue.getPendingCount()).toBe(0);

    const row = await client.findById('notes', 'n-1');
    expect(row?.title).toBe('Merged Title');

    await client.close();
  });

  it('Feature: TabCoordinator elects one leader, mirrors events without echo loops, and fails over', () => {
    const listeners = new Set<(ev: { data: unknown }) => void>();
    const makeChannel = (): BroadcastChannelLike => {
      let ownListener: ((ev: { data: unknown }) => void) | null = null;
      return {
        postMessage(message) {
          for (const l of listeners) {
            if (l !== ownListener) l({ data: message });
          }
        },
        addEventListener(_type, listener) {
          ownListener = listener;
          listeners.add(listener);
        },
        removeEventListener(_type, listener) {
          listeners.delete(listener);
        },
        close() {
          if (ownListener) listeners.delete(ownListener);
        },
      };
    };

    const makeMockTabClient = () => {
      const events = new EventEmitter();
      const start = vi.fn();
      const stop = vi.fn();
      return { events, syncWorker: { start, stop } };
    };

    const clientA = makeMockTabClient();
    const clientB = makeMockTabClient();

    const coordA = new TabCoordinator(clientA, {
      tables: ['tasks'],
      channel: makeChannel(),
      heartbeatMs: 1000,
    });
    const coordB = new TabCoordinator(clientB, {
      tables: ['tasks'],
      channel: makeChannel(),
      heartbeatMs: 1000,
    });

    coordA.start();
    coordB.start();

    // Exactly one tab should be leader after tie-break
    expect(coordA.isLeader !== coordB.isLeader).toBe(true);

    // Table changes in Tab A mirror to Tab B once (no infinite loop)
    const receivedOnB: string[] = [];
    clientB.events.on('tasks', (ev) => receivedOnB.push(ev.rowId));
    clientA.events.emit('tasks', {
      operation: 'INSERT',
      rowId: 't-99',
      payload: { id: 't-99' },
      source: 'local',
    });
    expect(receivedOnB).toEqual(['t-99']);

    // Stopping the current leader hands leadership to the remaining tab
    const leader = coordA.isLeader ? coordA : coordB;
    const follower = coordA.isLeader ? coordB : coordA;
    leader.stop();
    expect(follower.isLeader).toBe(true);

    follower.stop();
  });

  it('Feature: LocalFirstClient built-in multiTab coordinates leadership and cleans up on close()', async () => {
    const listeners = new Set<(ev: { data: unknown }) => void>();
    const makeChannel = (): BroadcastChannelLike => {
      let ownListener: ((ev: { data: unknown }) => void) | null = null;
      return {
        postMessage(message) {
          for (const l of listeners) {
            if (l !== ownListener) l({ data: message });
          }
        },
        addEventListener(_type, listener) {
          ownListener = listener;
          listeners.add(listener);
        },
        removeEventListener(_type, listener) {
          listeners.delete(listener);
        },
        close() {
          if (ownListener) listeners.delete(ownListener);
        },
      };
    };

    const clientA = new LocalFirstClient({
      local: new NodeSQLiteAdapter(new DatabaseSync(':memory:')),
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
      multiTab: { channel: makeChannel(), heartbeatMs: 1000 },
    });
    const clientB = new LocalFirstClient({
      local: new NodeSQLiteAdapter(new DatabaseSync(':memory:')),
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
      multiTab: { channel: makeChannel(), heartbeatMs: 1000 },
    });

    await clientA.initialize();
    await clientB.initialize();

    clientA.startSync();
    clientB.startSync();

    expect(clientA.tabCoordinator).not.toBeNull();
    expect(clientA.isSyncLeader !== clientB.isSyncLeader).toBe(true);

    const receivedOnB: string[] = [];
    clientB.events.on('tasks', (ev) => receivedOnB.push(ev.rowId));
    await clientA.insert('tasks', { id: 'mt-1', title: 'Synced across tabs' });
    expect(receivedOnB).toEqual(['mt-1']);

    const leader = clientA.isSyncLeader ? clientA : clientB;
    const follower = clientA.isSyncLeader ? clientB : clientA;
    await leader.close();
    expect(follower.isSyncLeader).toBe(true);

    await follower.close();
  });

  it('Feature: slowQueryThresholdMs & onSlowQuery report query telemetry', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const slowEvents: SlowQueryEvent[] = [];
    const emittedEvents: SlowQueryEvent[] = [];

    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
      slowQueryThresholdMs: 0,
      onSlowQuery: (ev) => slowEvents.push(ev),
    });
    await client.initialize();
    client.events.on('query:slow', (ev: SlowQueryEvent) =>
      emittedEvents.push(ev),
    );

    await client.insert('tasks', { id: 't-1', title: 'Profile me' });
    const rows = await client.from('tasks').where('id', '$eq', 't-1').execute();
    expect(rows).toHaveLength(1);

    expect(slowEvents.length).toBeGreaterThanOrEqual(1);
    expect(emittedEvents.length).toBe(slowEvents.length);
    expect(slowEvents[0].sql).toContain('tasks');
    expect(slowEvents[0].rowCount).toBe(1);

    await client.close();
  });

  it('Feature: LocalFirstClient built-in shapes, manual conflicts, audit, and presence require zero wiring', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['notes'],
      autoSchema: true,
      autoStart: false,
      logger: false,
      conflictResolver: 'manual',
      shapes: [{ table: 'notes', maxAge: '90d', maxRows: 1 }],
      audit: { tables: ['notes'], getActor: () => 'user-1' },
    });
    await client.initialize();

    await client.insert('notes', { id: 'n-1', title: 'v1' });
    await client.update('notes', 'n-1', { title: 'v2' });

    const history = await client.audit.getHistory({
      tableName: 'notes',
      rowId: 'n-1',
    });
    expect(history.length).toBe(2);
    expect(history[0].operation).toBe('UPDATE');
    expect(history[0].actor).toBe('user-1');

    // Manual conflict resolution works without instantiating ConflictQueueManager
    await client.syncWorker.applyDeltasLocally({
      timestamp: 5000,
      changes: [
        {
          tableName: 'notes',
          rowId: 'n-1',
          operation: 'UPDATE',
          payload: { id: 'n-1', title: 'remote-v3' },
          timestamp: 5000,
        },
      ],
    });
    expect(await client.conflicts.getPendingCount()).toBe(1);

    // Built-in shapes manager is populated from config (with human-readable maxAge)
    expect(client.shapes.getShape('notes')?.maxRows).toBe(1);
    expect(client.shapes.getShape('notes')?.maxAge).toBe(90 * 86_400_000);

    // Redacted diagnostics snapshot exposes health without leaking payloads
    const diag = await client.getDiagnostics();
    expect(diag.tables).toEqual(['notes']);
    expect(diag.pendingConflicts).toBe(1);
    expect(diag.outbox.pending).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(diag)).not.toContain('remote-v3');

    // Presence channel defaults peerId and auto-disposes on close()
    const channel = client.presence('doc:1');
    const disposeSpy = vi.spyOn(channel, 'dispose');
    expect(channel.peerId.length).toBeGreaterThan(0);

    await client.close();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });
});

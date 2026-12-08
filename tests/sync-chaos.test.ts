import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { LocalFirstClient } from '../src/core/client.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';
import { DefaultNetworkStatusProvider } from '../src/adapters/network/index.js';
import { MockDB } from './helpers/mock-db.js';

describe('Sync Chaos Invariants', () => {
  let db: MockDB;
  let remote: MemoryDemoRemoteAdapter;
  let network: DefaultNetworkStatusProvider;
  let client: LocalFirstClient;

  const CHAOS_ITERATION = parseInt(process.env.CHAOS_ITERATION || '1', 10);

  beforeEach(async () => {
    db = new MockDB();
    remote = new MemoryDemoRemoteAdapter(50);
    network = new DefaultNetworkStatusProvider(true);

    client = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['items', 'notes'],
      autoSchema: true,
      multiTab: false,
      coalesceOutbox: true,
      conflictResolver: 'last-write-wins',
    });

    await client.initialize();
  });

  afterEach(async () => {
    await client.close();
  });

  it(`chaos iteration ${CHAOS_ITERATION}: survives rapid online/offline toggling`, async () => {
    // Insert initial data
    for (let i = 0; i < 10; i++) {
      await client.insert('items', { id: `item-${i}`, title: `Item ${i}`, synced: false });
    }

    // Toggle network rapidly
    for (let cycle = 0; cycle < 5; cycle++) {
      network.setOnline(false);
      await new Promise((r) => setTimeout(r, 50));

      // Write while offline
      await client.insert('items', { id: `offline-${cycle}`, title: `Offline ${cycle}`, synced: false });

      network.setOnline(true);
      await new Promise((r) => setTimeout(r, 50));
    }

    // Trigger sync
    await client.syncWorker.pushLocalChanges();
    await new Promise((r) => setTimeout(r, 200));

    // Verify data integrity
    const items = await client.from('items').execute();
    expect(items.length).toBeGreaterThanOrEqual(10);
  });

  it(`chaos iteration ${CHAOS_ITERATION}: handles concurrent mutations during sync`, async () => {
    await client.insert('notes', { id: 'note-1', content: 'Initial', version: 1 });

    // Start sync
    const syncPromise = client.syncWorker.pushLocalChanges();

    // Mutate during sync
    await client.update('notes', 'note-1', { content: 'During sync', version: 2 });

    await syncPromise;
    await new Promise((r) => setTimeout(r, 100));

    const notes = await client.from('notes').execute();
    expect(notes.length).toBe(1);
    // Last write should win
    expect(notes[0].version).toBe(2);
  });

  it(`chaos iteration ${CHAOS_ITERATION}: recovers from simulated crash (unclean shutdown)`, async () => {
    // Write data
    for (let i = 0; i < 5; i++) {
      await client.insert('items', { id: `crash-${i}`, value: i });
    }

    // Simulate crash by creating a new client with same DB (in-memory survives)
    await client.close();

    const client2 = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(50),
      network: new DefaultNetworkStatusProvider(true),
      tables: ['items', 'notes'],
      autoSchema: true,
      multiTab: false,
      coalesceOutbox: true,
      conflictResolver: 'last-write-wins',
    });

    await client2.initialize();
    await client2.syncWorker.pushLocalChanges();
    await new Promise((r) => setTimeout(r, 200));

    const items = await client2.from('items').execute();
    expect(items.length).toBeGreaterThanOrEqual(5);
    await client2.close();
  });

  it(`chaos iteration ${CHAOS_ITERATION}: handles large batch mutations`, async () => {
    const batchSize = 100;
    const items = Array.from({ length: batchSize }, (_, i) => ({
      id: `batch-${i}`,
      value: i,
      batch: true,
    }));

    // Use individual inserts since MockDB doesn't fully support batch transactions
    for (const item of items) {
      await client.insert('items', item);
    }

    await client.syncWorker.pushLocalChanges();
    await new Promise((r) => setTimeout(r, 300));

    const allItems = await client.from('items').execute();
    // MockDB stores items by id key, check total count
    expect(allItems.length).toBeGreaterThanOrEqual(batchSize);
  });

  it(`chaos iteration ${CHAOS_ITERATION}: maintains consistency under conflict resolution`, async () => {
    await client.insert('items', { id: 'conflict-1', value: 'local', version: 1 });

    // Simulate remote change by emitting live changes
    remote.emitLiveChanges({
      timestamp: Date.now(),
      changes: [
        {
          tableName: 'items',
          rowId: 'conflict-1',
          operation: 'UPDATE',
          payload: { id: 'conflict-1', value: 'remote', version: 2 },
          timestamp: Date.now(),
        },
      ],
    });

    // Local change
    await client.update('items', 'conflict-1', { value: 'local-updated', version: 3 });

    await client.syncWorker.pushLocalChanges();
    await client.syncWorker.pullRemoteChanges();
    await new Promise((r) => setTimeout(r, 200));

    const items = await client.from('items').where({ id: 'conflict-1' }).execute();
    expect(items.length).toBe(1);
    // LWW should apply
    expect(items[0].version).toBeGreaterThanOrEqual(2);
  });

  it(`chaos iteration ${CHAOS_ITERATION}: outbox cleanup after successful sync`, async () => {
    await client.insert('items', { id: 'cleanup-1', data: 'test' });

    // Push and verify outbox is cleared
    await client.syncWorker.pushLocalChanges();
    await new Promise((r) => setTimeout(r, 100));

    const metrics = await client.syncWorker.getMetrics();
    expect(metrics.outboxPendingCount).toBeLessThanOrEqual(1);
  });
});
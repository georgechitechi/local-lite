import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import {
  LocalFirstClient,
  EventEmitter,
  DefaultNetworkStatusProvider,
  reconcileRows,
  subscribeLiveQuery,
  subscribeLiveRow,
  subscribeLiveField,
} from '../src/core/index.js';
import { NodeSQLiteAdapter } from '../src/adapters/local/node-sqlite.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';

describe('Fine-grained row/field reactivity & structural sharing', () => {
  it('EventEmitter dispatches onRow and onField in O(1) without waking unrelated listeners', () => {
    const emitter = new EventEmitter();
    const row1Cb = vi.fn();
    const row2Cb = vi.fn();
    const title1Cb = vi.fn();
    const status1Cb = vi.fn();

    const unsub1 = emitter.onRow('tasks', 't-1', row1Cb);
    const unsub2 = emitter.onRow('tasks', 't-2', row2Cb);
    const unsub3 = emitter.onField('tasks', 't-1', 'title', title1Cb);
    const unsub4 = emitter.onField('tasks', 't-1', 'status', status1Cb);

    // Update t-1.title -> only row1Cb and title1Cb fire
    emitter.emit('tasks', {
      operation: 'UPDATE',
      rowId: 't-1',
      payload: { title: 'New Title' },
      source: 'local',
    });

    expect(row1Cb).toHaveBeenCalledTimes(1);
    expect(title1Cb).toHaveBeenCalledTimes(1);
    expect(row2Cb).toHaveBeenCalledTimes(0);
    expect(status1Cb).toHaveBeenCalledTimes(0);

    // Delete t-1 -> all active field listeners on t-1 are notified
    emitter.emit('tasks', {
      operation: 'DELETE',
      rowId: 't-1',
      payload: null,
      source: 'local',
    });
    expect(row1Cb).toHaveBeenCalledTimes(2);
    expect(title1Cb).toHaveBeenCalledTimes(2);
    expect(status1Cb).toHaveBeenCalledTimes(1);

    unsub1();
    unsub2();
    unsub3();
    unsub4();
  });

  it('reconcileRows preserves exact object references for unchanged rows and array identity when unchanged', () => {
    const prev = Array.from({ length: 100 }, (_, i) => ({
      id: `r-${i}`,
      title: `Item ${i}`,
      done: false,
    }));

    // Identical clone -> returns the exact previous array reference
    const identicalClone = prev.map((r) => ({ ...r }));
    expect(reconcileRows(prev, identicalClone)).toBe(prev);

    // Mutate only index 42 -> 99/100 rows keep exact === object references
    const oneChanged = prev.map((r, i) =>
      i === 42 ? { ...r, done: true } : { ...r },
    );
    const next = reconcileRows(prev, oneChanged);
    expect(next).not.toBe(prev);
    expect(next[42]).not.toBe(prev[42]);
    expect(next[42].done).toBe(true);

    let preservedRefs = 0;
    for (let i = 0; i < prev.length; i++) {
      if (i !== 42 && next[i] === prev[i]) preservedRefs += 1;
    }
    expect(preservedRefs).toBe(99);
  });

  it('subscribeLiveRow and subscribeLiveField ignore unrelated row/column edits', async () => {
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

    await client.insert('tasks', {
      id: 't-1',
      title: 'Alpha',
      status: 'todo',
    });
    await client.insert('tasks', {
      id: 't-2',
      title: 'Beta',
      status: 'todo',
    });

    const rowUpdates: Array<any> = [];
    const titleUpdates: Array<any> = [];
    const listUpdates: Array<any[]> = [];

    const subRow = subscribeLiveRow(client, 'tasks', 't-1', (s) => {
      if (!s.loading) rowUpdates.push(s.data);
    });
    const subField = subscribeLiveField(
      client,
      'tasks',
      't-1',
      'title',
      (s) => {
        if (!s.loading) titleUpdates.push(s.value);
      },
    );
    const subList = subscribeLiveQuery(
      client,
      'tasks',
      { orderBy: 'id' },
      (s) => {
        if (!s.loading) listUpdates.push(s.data);
      },
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(rowUpdates).toHaveLength(1);
    expect(titleUpdates).toEqual(['Alpha']);
    expect(listUpdates).toHaveLength(1);

    // Edit unrelated row t-2 -> neither subRow nor subField wakes up;
    // listUpdates preserves exact reference for unchanged t-1!
    const prevT1Ref = listUpdates[0][0];
    await client.update('tasks', 't-2', { title: 'Beta v2' });
    await new Promise((r) => setTimeout(r, 20));

    expect(rowUpdates).toHaveLength(1);
    expect(titleUpdates).toEqual(['Alpha']);
    expect(listUpdates).toHaveLength(2);
    expect(listUpdates[1][0]).toBe(prevT1Ref); // structural sharing preserved t-1!

    // Edit t-1.status -> subRow updates, subField('title') stays silent!
    await client.update('tasks', 't-1', { status: 'done' });
    await new Promise((r) => setTimeout(r, 20));

    expect(rowUpdates).toHaveLength(2);
    expect(rowUpdates[1].status).toBe('done');
    expect(titleUpdates).toEqual(['Alpha']);

    // Edit t-1.title -> subField('title') updates immediately with ZERO SQLite findById calls!
    const findByIdSpy = vi.spyOn(client, 'findById');
    await client.update('tasks', 't-1', { title: 'Alpha v2' });
    await new Promise((r) => setTimeout(r, 20));

    expect(titleUpdates).toEqual(['Alpha', 'Alpha v2']);
    expect(findByIdSpy).toHaveBeenCalledTimes(1); // only subRow called findById; subField used 0-SQL fast path
    findByIdSpy.mockRestore();

    subRow.dispose();
    subField.dispose();
    subList.dispose();
    await client.close();
  });

  it('findById, findByIds, and subscribeLiveField project only selected columns while respecting soft deletes', async () => {
    const db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: db,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(false),
      tables: ['items'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });
    await client.initialize();

    await client.insert('items', {
      id: 'i-1',
      title: 'Visible Item',
      secret_blob: 'huge-unwanted-payload',
      deleted: 0,
    });
    await client.insert('items', {
      id: 'i-2',
      title: 'Deleted Item',
      secret_blob: 'deleted-payload',
      deleted: 1,
    });

    const single = await client.findById<Record<string, unknown>>(
      'items',
      'i-1',
      { select: ['title'] },
    );
    expect(single).toEqual({ title: 'Visible Item' });

    const softDeletedHidden = await client.findById('items', 'i-2', {
      select: ['title'],
    });
    expect(softDeletedHidden).toBeNull();

    const softDeletedShown = await client.findById('items', 'i-2', {
      includeDeleted: true,
      select: ['title'],
    });
    expect(softDeletedShown).toEqual({ title: 'Deleted Item' });

    const many = await client.findByIds<Record<string, unknown>>(
      'items',
      ['i-1', 'i-2'],
      { select: ['id', 'title'] },
    );
    expect(many).toEqual([{ id: 'i-1', title: 'Visible Item' }]);

    // Tables without a `deleted` column fall back cleanly when `select` is provided
    await db.execute(
      `CREATE TABLE plain_notes (id TEXT PRIMARY KEY, body TEXT, extra TEXT);`,
    );
    await db.execute(
      `INSERT INTO plain_notes (id, body, extra) VALUES ('n-1', 'Hello', 'Secret');`,
    );
    expect(
      await client.findById('plain_notes', 'n-1', { select: ['body'] }),
    ).toEqual({ body: 'Hello' });
    expect(
      await client.findByIds('plain_notes', ['n-1'], { select: ['id', 'body'] }),
    ).toEqual([{ id: 'n-1', body: 'Hello' }]);

    const findByIdSpy = vi.spyOn(client, 'findById');
    const seen: any[] = [];
    const sub = subscribeLiveField(client, 'items', 'i-1', 'title', (s) => {
      if (!s.loading) seen.push(s.value);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual(['Visible Item']);
    expect(findByIdSpy).toHaveBeenCalledWith('items', 'i-1', {
      select: ['title'],
    });
    findByIdSpy.mockRestore();

    sub.dispose();
    await client.close();
  });
});

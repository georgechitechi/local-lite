import { describe, it, expect, vi } from 'vitest';
import { SupabaseRemoteAdapter } from '../src/adapters/remote/supabase.js';

describe('SupabaseRemoteAdapter', () => {
  it('fetches all rows when a page boundary splits equal timestamps', async () => {
    const rows = [
      { id: 'c', org: 'one', updated_at: '2026-01-01T00:00:00.000001Z' },
      { id: 'd', org: 'two', updated_at: '2026-01-01T00:00:00.000001Z' },
      { id: 'e', org: 'one', updated_at: '2026-01-01T00:00:01.000000Z' },
      { id: 'b', org: 'one', updated_at: '2026-01-01T00:00:00.000001Z' },
      { id: 'a', org: 'one', updated_at: '2026-01-01T00:00:00.000001Z' },
    ];
    const client = {
      from: () => ({
        select: () => {
          let selected = rows;
          let limit = rows.length;
          const order: Array<keyof (typeof rows)[number]> = [];
          const query = {
            eq(column: keyof (typeof rows)[number], value: string) {
              selected = selected.filter((row) => row[column] === value);
              return this;
            },
            gt(column: keyof (typeof rows)[number], value: string) {
              selected = selected.filter((row) => row[column] > value);
              return this;
            },
            order(column: keyof (typeof rows)[number]) {
              order.push(column);
              return this;
            },
            limit(value: number) {
              limit = value;
              return this;
            },
            then(
              resolve: (result: { data: typeof rows; error: null }) => void,
            ) {
              const sorted = [...selected].sort((a, b) => {
                for (const column of order) {
                  if (a[column] < b[column]) return -1;
                  if (a[column] > b[column]) return 1;
                }
                return 0;
              });
              return Promise.resolve({
                data: sorted.slice(0, limit),
                error: null,
              }).then(resolve);
            },
          };
          return query;
        },
      }),
    };
    const adapter = new SupabaseRemoteAdapter(client, {
      tables: ['tasks'],
      fetchLimit: 2,
      logger: false,
    });

    const result = await adapter.fetchChanges(0, { org: 'one' });
    expect(result.changes.map((change) => change.rowId)).toEqual([
      'a',
      'b',
      'c',
      'e',
    ]);
    expect(result.timestamp).toBe(Date.parse('2026-01-01T00:00:01.000Z'));
  });

  it('rejects a partial pull if a Supabase tie-page request fails', async () => {
    let requests = 0;
    const client = {
      from: () => ({
        select: () => {
          const query = {
            eq() {
              return this;
            },
            gt() {
              return this;
            },
            order() {
              return this;
            },
            limit() {
              return this;
            },
            then(
              resolve: (result: {
                data: Array<{ id: string; updated_at: string }> | null;
                error: Error | null;
              }) => void,
            ) {
              requests++;
              return Promise.resolve(
                requests === 1
                  ? {
                      data: [{ id: 'a', updated_at: '2026-01-01T00:00:00Z' }],
                      error: null,
                    }
                  : { data: null, error: new Error('page failed') },
              ).then(resolve);
            },
          };
          return query;
        },
      }),
    };
    const adapter = new SupabaseRemoteAdapter(client, {
      tables: ['tasks'],
      fetchLimit: 1,
      logger: false,
    });

    await expect(adapter.fetchChanges(0)).rejects.toThrow('page failed');
  });

  it('pushes mutations as upserts and handles soft deletes (deleted: true)', async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ error: null });
    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });

    const mockSupabase = {
      from: vi.fn().mockImplementation((table: string) => ({
        upsert: upsertSpy,
        update: updateSpy,
      })),
    };

    const adapter = new SupabaseRemoteAdapter(mockSupabase as any, {
      tables: ['todos'],
      deletedColumn: 'deleted',
    });

    const success = await adapter.pushChanges([
      {
        id: 'op-1',
        tableName: 'todos',
        rowId: 'row-1',
        operation: 'INSERT',
        payload: { title: 'First Task' },
        timestamp: Date.now(),
      },
      {
        id: 'op-2',
        tableName: 'todos',
        rowId: 'row-1',
        operation: 'DELETE',
        payload: null,
        timestamp: Date.now(),
      },
    ]);

    expect(success).toEqual({
      success: true,
      successfulIds: ['op-1', 'op-2'],
      failedIds: [],
    });
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'row-1',
        title: 'First Task',
        deleted: false,
      }),
    );
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        deleted: true,
      }),
    );
  });

  it('batches consecutive soft-deletes using .in() to avoid N round-trips', async () => {
    const inSpy = vi.fn().mockResolvedValue({ error: null });
    const updateSpy = vi.fn().mockReturnValue({
      in: inSpy,
    });
    const upsertSpy = vi.fn().mockResolvedValue({ error: null });

    const mockSupabase = {
      from: vi.fn().mockReturnValue({
        update: updateSpy,
        upsert: upsertSpy,
      }),
    };

    const adapter = new SupabaseRemoteAdapter(mockSupabase as any, {
      tables: ['tasks'],
      deletedColumn: 'deleted',
    });

    const success = await adapter.pushChanges([
      {
        id: 'del-1',
        tableName: 'tasks',
        rowId: 't-1',
        operation: 'DELETE',
        payload: null,
        timestamp: 1000,
      },
      {
        id: 'del-2',
        tableName: 'tasks',
        rowId: 't-2',
        operation: 'DELETE',
        payload: null,
        timestamp: 2000,
      },
      {
        id: 'del-3',
        tableName: 'tasks',
        rowId: 't-3',
        operation: 'DELETE',
        payload: null,
        timestamp: 3000,
      },
    ]);

    expect(success).toEqual({
      success: true,
      successfulIds: ['del-1', 'del-2', 'del-3'],
      failedIds: [],
    });
    // All 3 consecutive deletes collapse into a single .update().in() call!
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(inSpy).toHaveBeenCalledTimes(1);
    expect(inSpy).toHaveBeenCalledWith('id', ['t-1', 't-2', 't-3']);
  });

  it('fetches delta changes using updated_at cursor and extracts max server timestamp', async () => {
    const mockData = [
      {
        id: 't1',
        title: 'Task 1',
        updated_at: '2026-10-13T06:00:00.000Z',
        deleted: false,
      },
      {
        id: 't2',
        title: 'Task 2',
        updated_at: '2026-10-13T06:05:00.000Z',
        deleted: true,
      },
    ];

    const mockSupabase = {
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          gt: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: mockData, error: null }),
          }),
        }),
      }),
    };

    const adapter = new SupabaseRemoteAdapter(mockSupabase as any, {
      tables: ['todos'],
      deletedColumn: 'deleted',
      updatedAtColumn: 'updated_at',
    });

    const sinceTs = new Date('2026-10-13T05:50:00.000Z').getTime();
    const result = await adapter.fetchChanges(sinceTs);

    expect(result.changes).toHaveLength(2);
    expect(result.changes[0].operation).toBe('UPDATE');
    expect(result.changes[1].operation).toBe('DELETE');
    expect(result.timestamp).toBe(
      new Date('2026-10-13T06:05:00.000Z').getTime(),
    );
  });

  it('safely handles null/uninitialized client without throwing Cannot read property channel of null', async () => {
    const adapter = new SupabaseRemoteAdapter(null, {
      tables: ['todos'],
    });

    // subscribeToLiveChanges must not throw when client is null
    expect(() => {
      const unsub = adapter.subscribeToLiveChanges(() => {});
      expect(typeof unsub).toBe('function');
      unsub!();
    }).not.toThrow();

    // pushChanges must return false instead of throwing
    const pushResult = await adapter.pushChanges([
      {
        id: 'op-1',
        tableName: 'todos',
        rowId: 'row-1',
        operation: 'INSERT',
        payload: { title: 'Test' },
        timestamp: Date.now(),
      },
    ]);
    expect(pushResult).toEqual({
      success: false,
      successfulIds: [],
      failedIds: ['op-1'],
    });

    // fetchChanges must return empty deltas instead of throwing
    const fetchResult = await adapter.fetchChanges(12345);
    expect(fetchResult.timestamp).toBe(12345);
    expect(fetchResult.changes).toEqual([]);

    // destroy must not throw
    expect(() => adapter.destroy()).not.toThrow();
  });

  it('supports dynamic client resolver function and setClient re-subscription', async () => {
    let currentClient: any = null;
    const channelOnSpy = vi.fn();
    const channelSubscribeSpy = vi.fn();
    const mockChannel = {
      on: channelOnSpy,
      subscribe: channelSubscribeSpy,
    };
    const removeChannelSpy = vi.fn();

    const mockSupabase = {
      channel: vi.fn().mockReturnValue(mockChannel),
      removeChannel: removeChannelSpy,
      from: vi.fn().mockReturnValue({
        upsert: vi.fn().mockResolvedValue({ error: null }),
      }),
    };

    const adapter = new SupabaseRemoteAdapter(() => currentClient, {
      tables: ['todos', 'tasks'],
    });

    const liveCallback = vi.fn();
    // Subscribing when client resolves to null should not crash
    const unsub = adapter.subscribeToLiveChanges(liveCallback);
    expect(mockSupabase.channel).not.toHaveBeenCalled();

    // Now client is initialized
    currentClient = mockSupabase;
    adapter.setClient(() => currentClient);

    expect(mockSupabase.channel).toHaveBeenCalledWith('local_first_sync');
    expect(channelOnSpy).toHaveBeenCalledTimes(2); // once per table
    expect(channelSubscribeSpy).toHaveBeenCalledTimes(1);

    // Calling destroy cleans up channel
    adapter.destroy();
    expect(removeChannelSpy).toHaveBeenCalledWith(mockChannel);

    if (typeof unsub === 'function') unsub();
  });

  it('rejects instead of retrying unscoped when a scoped column fails with 42703', async () => {
    const eqSpy = vi.fn();
    const limitSpy = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '42703', message: 'column "scope_id" does not exist' },
    });
    const queryBuilder: Record<string, unknown> = {};
    queryBuilder.select = vi.fn().mockReturnValue(queryBuilder);
    queryBuilder.eq = eqSpy.mockReturnValue(queryBuilder);
    queryBuilder.gt = vi.fn().mockReturnValue(queryBuilder);
    queryBuilder.order = vi.fn().mockReturnValue(queryBuilder);
    queryBuilder.limit = limitSpy;

    const mockSupabase = {
      from: vi.fn().mockReturnValue(queryBuilder),
    };

    const adapter = new SupabaseRemoteAdapter(mockSupabase as any, {
      tables: ['todos'],
    });

    await expect(
      adapter.fetchChanges(0, { scope_id: 'org_1' }),
    ).rejects.toMatchObject({ code: '42703' });
    expect(mockSupabase.from).toHaveBeenCalledTimes(1);
    expect(eqSpy).toHaveBeenCalledWith('scope_id', 'org_1');
  });
});

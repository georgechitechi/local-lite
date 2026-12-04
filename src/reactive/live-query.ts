import type { LocalFirstClient } from '../core/client.js';
import type { QueryOptions, SyncStatusEvent } from '../core/types.js';

export interface LiveQueryState<T> {
  data: T[];
  loading: boolean;
  error: Error | null;
}

type Subscriber<T> = (state: LiveQueryState<T>) => void;

interface SharedLiveQuery {
  state: LiveQueryState<unknown>;
  subscribers: Set<Subscriber<unknown>>;
  scheduled: boolean;
  running: boolean;
  rerun: boolean;
  refresh: () => Promise<void>;
  schedule: () => void;
  dispose: () => void;
  unsubscribeTable?: () => void;
  unsubscribeReset?: () => void;
}

const sharedQueries = new WeakMap<object, Map<string, SharedLiveQuery>>();

function containsFunction(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'function') return true;
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => containsFunction(item, seen));
  return Object.values(value).some((item) => containsFunction(item, seen));
}

function stableSerialize(
  value: unknown,
  seen = new Set<object>(),
): string | null {
  if (Array.isArray(value)) {
    if (seen.has(value)) return null;
    seen.add(value);
    const parts: string[] = [];
    for (const item of value) {
      const serialized = stableSerialize(item, seen);
      if (serialized === null) return null;
      parts.push(serialized);
    }
    seen.delete(value);
    return `[${parts.join(',')}]`;
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return null;
    seen.add(value);
    const parts: string[] = [];
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const serialized = stableSerialize(
        (value as Record<string, unknown>)[key],
        seen,
      );
      if (serialized === null) return null;
      parts.push(`${JSON.stringify(key)}:${serialized}`);
    }
    seen.delete(value);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function getShareKey(tableName: string, options?: QueryOptions): string | null {
  if (containsFunction(options)) return null;
  const serialized = stableSerialize(options ?? null);
  if (serialized === null) return null;
  return `${tableName}:${serialized}`;
}

function createSharedQuery(
  client: LocalFirstClient,
  tableName: string,
  options: QueryOptions | undefined,
  key: string,
  registry: Map<string, SharedLiveQuery>,
): SharedLiveQuery {
  const shared: SharedLiveQuery = {
    state: { data: [], loading: true, error: null },
    subscribers: new Set(),
    scheduled: false,
    running: false,
    rerun: false,
    refresh: async () => {
      try {
        const rows = await client
          .from<Record<string, unknown>>(tableName)
          .applyOptions(options)
          .execute();
        shared.state = { data: rows, loading: false, error: null };
      } catch (err: unknown) {
        shared.state = {
          ...shared.state,
          loading: false,
          error: err instanceof Error ? err : new Error(String(err)),
        };
      }
      for (const subscriber of shared.subscribers) subscriber(shared.state);
    },
    schedule: () => {
      if (shared.running || shared.scheduled) {
        if (shared.running) shared.rerun = true;
        return;
      }
      shared.scheduled = true;
      queueMicrotask(async () => {
        shared.scheduled = false;
        if (shared.subscribers.size === 0) return;
        shared.running = true;
        try {
          do {
            shared.rerun = false;
            await shared.refresh();
          } while (shared.rerun && shared.subscribers.size > 0);
        } finally {
          shared.running = false;
        }
      });
    },
    dispose: () => {
      shared.unsubscribeTable?.();
      shared.unsubscribeReset?.();
      registry.delete(key);
    },
  };

  shared.unsubscribeTable = client.events.on(tableName, shared.schedule);
  shared.unsubscribeReset = client.events.on('reset', shared.schedule);
  void shared.refresh();
  return shared;
}

/**
 * Framework-agnostic live query subscription helper shared by Svelte, Vue, and Solid bindings.
 */
export function subscribeLiveQuery<T = Record<string, unknown>>(
  client: LocalFirstClient,
  tableName: string,
  options: QueryOptions | undefined,
  onUpdate: (state: LiveQueryState<T>) => void,
): { refresh: () => Promise<void>; dispose: () => void } {
  const shareKey = getShareKey(tableName, options);
  if (shareKey) {
    let registry = sharedQueries.get(client);
    if (!registry) {
      registry = new Map();
      sharedQueries.set(client, registry);
    }
    let shared = registry.get(shareKey);
    if (!shared) {
      shared = createSharedQuery(client, tableName, options, shareKey, registry);
      registry.set(shareKey, shared);
    }
    const subscriber = onUpdate as Subscriber<unknown>;
    let active = true;
    shared.subscribers.add(subscriber);
    if (!shared.state.loading) {
      queueMicrotask(() => {
        if (active) onUpdate(shared!.state as LiveQueryState<T>);
      });
    }
    return {
      refresh: shared.refresh,
      dispose() {
        if (!active) return;
        active = false;
        shared!.subscribers.delete(subscriber);
        if (shared!.subscribers.size === 0) shared!.dispose();
      },
    };
  }

  let active = true;
  let current: LiveQueryState<T> = { data: [], loading: true, error: null };
  let scheduled = false;
  let running = false;
  let rerun = false;

  const refresh = async () => {
    try {
      const rows = await client
        .from<T>(tableName)
        .applyOptions(options)
        .execute();
      if (!active) return;
      current = { data: rows, loading: false, error: null };
      onUpdate(current);
    } catch (err: unknown) {
      if (!active) return;
      current = {
        ...current,
        loading: false,
        error: err instanceof Error ? err : new Error(String(err)),
      };
      onUpdate(current);
    }
  };

  /**
   * Coalesces bursts of row-level change events (e.g. from applyDeltasLocally or insertMany)
   * into a single SQLite refresh per microtask, with single-flight trailing re-execution.
   */
  const scheduleRefresh = () => {
    if (!active) return;
    if (running) {
      rerun = true;
      return;
    }
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(async () => {
      scheduled = false;
      if (!active) return;
      running = true;
      try {
        do {
          rerun = false;
          await refresh();
        } while (rerun && active);
      } finally {
        running = false;
      }
    });
  };

  void refresh();
  const unsubTable = client.events.on(tableName, () => {
    scheduleRefresh();
  });
  const unsubReset = client.events.on('reset', () => {
    scheduleRefresh();
  });

  return {
    refresh,
    dispose() {
      active = false;
      unsubTable();
      unsubReset();
    },
  };
}

/**
 * Framework-agnostic sync status subscription helper shared by Svelte, Vue, and Solid bindings.
 */
export function subscribeSyncStatus(
  client: LocalFirstClient,
  onUpdate: (status: SyncStatusEvent) => void,
): () => void {
  onUpdate({
    isOnline: true,
    isPushing: false,
    isPulling: false,
    pendingCount: 0,
  });

  void client
    .getMetrics()
    .then((m) =>
      onUpdate({
        isOnline: m.isOnline,
        isPushing: m.isPushing,
        isPulling: m.isPulling,
        pendingCount: m.outboxPendingCount,
      }),
    )
    .catch(() => {});

  return client.events.on('sync:status', (next: SyncStatusEvent) => {
    onUpdate(next);
  });
}

import type { LocalFirstClient } from '../core/client.js';
import type { QueryOptions, SyncStatusEvent } from '../core/types.js';

export interface LiveQueryState<T> {
  data: T[];
  loading: boolean;
  error: Error | null;
}

export interface LiveRowState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
}

export interface LiveFieldState<V> {
  value: V | undefined;
  loading: boolean;
  error: Error | null;
}

function shallowEqualRow(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (
      !Object.prototype.hasOwnProperty.call(objB, k) ||
      !Object.is(objA[k], objB[k])
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Structural sharing helper: reuses previous row object references for unchanged rows
 * (matched by primaryKey) so memoized UI components (React.memo / FlatList) skip re-renders.
 * Returns `prev` itself if length and every element reference are identical.
 */
export function reconcileRows<T>(prev: T[], next: T[], primaryKey = 'id'): T[] {
  if (!prev || prev.length === 0) return next;
  if (!next || next.length === 0) return prev.length === 0 ? prev : next;

  const prevByKey = new Map<unknown, T>();
  for (let i = 0; i < prev.length; i++) {
    const row = prev[i] as Record<string, unknown> | null;
    if (row && typeof row === 'object' && row[primaryKey] !== undefined) {
      prevByKey.set(row[primaryKey], prev[i]);
    }
  }

  let allSame = prev.length === next.length;
  const result = new Array<T>(next.length);

  for (let i = 0; i < next.length; i++) {
    const nextRow = next[i] as Record<string, unknown> | null;
    const key =
      nextRow && typeof nextRow === 'object' ? nextRow[primaryKey] : undefined;
    const existing = key !== undefined ? prevByKey.get(key) : undefined;
    if (existing !== undefined && shallowEqualRow(existing, nextRow)) {
      result[i] = existing;
    } else {
      result[i] = next[i];
    }
    if (allSame && result[i] !== prev[i]) {
      allSame = false;
    }
  }

  return allSame ? prev : result;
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
  if (Array.isArray(value))
    return value.some((item) => containsFunction(item, seen));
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
        const pk = client.getPrimaryKey();
        const reconciled = reconcileRows(
          shared.state.data as Record<string, unknown>[],
          rows,
          pk,
        );
        if (
          !shared.state.loading &&
          reconciled === shared.state.data &&
          shared.state.error === null
        ) {
          return;
        }
        shared.state = { data: reconciled, loading: false, error: null };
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
      shared = createSharedQuery(
        client,
        tableName,
        options,
        shareKey,
        registry,
      );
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
      const reconciled = reconcileRows(
        current.data,
        rows,
        client.getPrimaryKey(),
      );
      if (
        !current.loading &&
        reconciled === current.data &&
        current.error === null
      ) {
        return;
      }
      current = { data: reconciled, loading: false, error: null };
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

/**
 * Fine-grained row subscription backed by O(1) `<tableName>:row:<rowId>` events.
 * Zero SQL queries or callbacks fire when other rows in the same table change.
 */
export function subscribeLiveRow<T = Record<string, unknown>>(
  client: LocalFirstClient,
  tableName: string,
  rowId: string,
  onUpdate: (state: LiveRowState<T>) => void,
  options?: { includeDeleted?: boolean },
): { refresh: () => Promise<void>; dispose: () => void } {
  let active = true;
  let current: LiveRowState<T> = { data: null, loading: true, error: null };
  let scheduled = false;
  let running = false;
  let rerun = false;

  const refresh = async () => {
    try {
      const row = await client.findById<T>(tableName, rowId, options);
      if (!active) return;
      if (
        !current.loading &&
        current.error === null &&
        shallowEqualRow(current.data, row)
      ) {
        return;
      }
      current = { data: row, loading: false, error: null };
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

  const schedule = () => {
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
  const unsubRow = client.events.onRow(tableName, rowId, schedule);
  const unsubReset = client.events.on('reset', schedule);

  return {
    refresh,
    dispose() {
      active = false;
      unsubRow();
      unsubReset();
    },
  };
}

/**
 * Fine-grained single-field subscription backed by O(1) `<tableName>:field:<rowId>:<field>` events.
 * Only re-queries SQLite and notifies when that exact column on that exact row changes.
 */
export function subscribeLiveField<
  T extends Record<string, unknown> = Record<string, unknown>,
  K extends keyof T = keyof T,
>(
  client: LocalFirstClient,
  tableName: string,
  rowId: string,
  field: K,
  onUpdate: (state: LiveFieldState<T[K]>) => void,
  options?: { includeDeleted?: boolean },
): { refresh: () => Promise<void>; dispose: () => void } {
  let active = true;
  let current: LiveFieldState<T[K]> = {
    value: undefined,
    loading: true,
    error: null,
  };
  let scheduled = false;
  let running = false;
  let rerun = false;

  const refresh = async () => {
    try {
      const row = await client.findById<T>(tableName, rowId, options);
      if (!active) return;
      const nextVal = row ? row[field] : undefined;
      if (
        !current.loading &&
        current.error === null &&
        Object.is(current.value, nextVal)
      ) {
        return;
      }
      current = { value: nextVal, loading: false, error: null };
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

  const schedule = () => {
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
  const fieldName = String(field);
  const unsubField = client.events.onField(
    tableName,
    rowId,
    fieldName,
    (event: any) => {
      if (!active) return;
      // 0-SQL fast path: apply committed event payload directly without re-querying SQLite
      if (event?.operation === 'DELETE') {
        if (
          !current.loading &&
          current.error === null &&
          current.value === undefined
        ) {
          return;
        }
        current = { value: undefined, loading: false, error: null };
        onUpdate(current);
        return;
      }
      if (
        event?.payload &&
        typeof event.payload === 'object' &&
        Object.prototype.hasOwnProperty.call(event.payload, fieldName)
      ) {
        const nextVal = event.payload[fieldName] as T[K];
        if (
          !current.loading &&
          current.error === null &&
          Object.is(current.value, nextVal)
        ) {
          return;
        }
        current = { value: nextVal, loading: false, error: null };
        onUpdate(current);
        return;
      }
      schedule();
    },
  );
  const unsubReset = client.events.on('reset', schedule);

  return {
    refresh,
    dispose() {
      active = false;
      unsubField();
      unsubReset();
    },
  };
}

import { useEffect, useState, useCallback } from 'react';
import { LocalFirstClient } from '../core/client.js';
import { OutboxRecord, SyncMetrics, SyncStatusEvent } from '../core/types.js';
import { useCoalescedRunner } from './runner.js';

export interface UseSyncStatusResult {
  isOnline: boolean;
  isPushing: boolean;
  isPulling: boolean;
  isSyncing: boolean;
  pendingCount: number;
  pendingRecords: OutboxRecord[];
  lastSyncedAt: number | null;
  refresh: () => Promise<void>;
}

/**
 * Consolidated hook that tracks real-time sync connectivity, sync worker activity
 * (pushing/pulling/syncing), and pending items in the local SQLite outbox queue.
 *
 * Performance notes:
 * - sync:status events update isOnline/isPushing/isPulling/pendingCount in-place (no DB query).
 * - When pendingCount reaches 0, pendingRecords is cleared immediately with 0 DB queries.
 * - sync_outbox / sync:push events coalesce a lightweight pendingRecords refresh so inspector UIs never show stale items.
 */
export function useSyncStatus(
  client: LocalFirstClient | null | undefined,
): UseSyncStatusResult {
  const [isOnline, setIsOnline] = useState(true);
  const [isPushing, setIsPushing] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingRecords, setPendingRecords] = useState<OutboxRecord[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    if (!client || !client.db) return;
    try {
      const [metrics, records, lastSynced] = await Promise.all([
        client.getMetrics().catch(() => null),
        client.getOutboxRecords({ limit: 50 }).catch(() => []),
        client.getLastSyncedAt().catch(() => null),
      ]);

      if (metrics) {
        setIsOnline(metrics.isOnline);
        setIsPushing(metrics.isPushing);
        setIsPulling(metrics.isPulling);
      }
      if (records) {
        setPendingRecords(records);
        const activeCount = metrics
          ? metrics.outboxPendingCount +
            metrics.outboxProcessingCount +
            metrics.outboxFailedCount
          : records.length;
        setPendingCount(activeCount);
      }
      if (lastSynced !== null && lastSynced !== undefined) {
        setLastSyncedAt(lastSynced > 0 ? lastSynced : null);
      }
    } catch {
      // Ignored if client is stopping or tables initializing
    }
  }, [client]);

  const scheduleOutboxRefresh = useCoalescedRunner(async () => {
    if (!client || !client.db) return;
    try {
      const records = await client
        .getOutboxRecords({ limit: 50 })
        .catch(() => []);
      setPendingRecords((prev) =>
        prev.length === 0 && records.length === 0 ? prev : records,
      );
    } catch {
      // Ignored if client is stopping
    }
  });

  useEffect(() => {
    if (!client || !client.db) return;

    // Initial full fetch on mount
    refresh();

    // sync:status fires after every push/pull cycle — update scalar fields directly,
    // no DB round-trip needed. Clear pendingRecords immediately when queue drains to 0.
    const unsubStatus = client.events.on(
      'sync:status',
      (e: SyncStatusEvent) => {
        setIsOnline(e.isOnline);
        setIsPushing(e.isPushing);
        setIsPulling(e.isPulling);
        setPendingCount(e.pendingCount);
        if (e.pendingCount === 0) {
          setPendingRecords((prev) => (prev.length === 0 ? prev : []));
        }
      },
    );

    const unsubOutbox = client.events.on('sync_outbox', () => {
      scheduleOutboxRefresh();
    });

    const unsubPush = client.events.on('sync:push', () => {
      scheduleOutboxRefresh();
    });

    // Only refresh lastSyncedAt after a completed pull (lightweight meta query only)
    const unsubPull = client.events.on(
      'sync:pull',
      async (e?: { success?: boolean }) => {
        if (e?.success) {
          try {
            const ts = await client.getLastSyncedAt().catch(() => null);
            if (ts !== null && ts !== undefined) {
              setLastSyncedAt(ts > 0 ? ts : null);
            }
          } catch {
            /* ignored */
          }
        }
      },
    );

    return () => {
      unsubStatus();
      unsubOutbox();
      unsubPush();
      unsubPull();
    };
  }, [client, refresh, scheduleOutboxRefresh]);

  return {
    isOnline,
    isPushing,
    isPulling,
    isSyncing: isPushing || isPulling,
    pendingCount,
    pendingRecords,
    lastSyncedAt,
    refresh,
  };
}

/**
 * Hook that provides real-time sync telemetry and engine performance metrics.
 */
export function useSyncMetrics(
  client: LocalFirstClient | null | undefined,
  pollIntervalMs: number = 3000,
): {
  metrics: SyncMetrics | null;
  refresh: () => Promise<void>;
} {
  const [metrics, setMetrics] = useState<SyncMetrics | null>(null);

  const refresh = useCallback(async () => {
    if (!client) return;
    try {
      const data = await client.getMetrics();
      setMetrics(data);
    } catch {
      // Ignored
    }
  }, [client]);

  const scheduleRefresh = useCoalescedRunner(refresh);

  useEffect(() => {
    if (!client) return;

    refresh();

    // Listen to sync events for immediate (coalesced) refresh
    const unsubs = [
      client.events.on('sync:push', () => scheduleRefresh()),
      client.events.on('sync:pull', () => scheduleRefresh()),
      client.events.on('sync:status', () => scheduleRefresh()),
    ];

    let timer: ReturnType<typeof setInterval> | undefined;
    if (pollIntervalMs > 0) {
      timer = setInterval(scheduleRefresh, pollIntervalMs);
    }

    return () => {
      unsubs.forEach((u) => u());
      if (timer) clearInterval(timer);
    };
  }, [client, refresh, scheduleRefresh, pollIntervalMs]);

  return { metrics, refresh };
}

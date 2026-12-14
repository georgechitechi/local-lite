# Sync Guarantees & Invariants

This document defines the exact delivery, ordering, crash-recovery, and conflict guarantees of `local-lite` so teams can rely on them in production and implement custom remote adapters safely.

## Delivery Semantics

| Operation | Guarantee | Notes |
| --- | --- | --- |
| Local write (`insert`, `update`, `delete`, `batch`) | **Atomic (all-or-nothing)** | Table mutation and `sync_outbox` enqueue run inside a single SQLite transaction. |
| Outbox push (`pushLocalChanges`) | **At-least-once** | Mutations may be delivered more than once after a crash-before-ack or network timeout. Remote adapters **must** treat `op.id` / `(tableName, rowId, timestamp)` idempotently. |
| Remote pull (`pullRemoteChanges`) | **At-least-once, idempotent** | Duplicate or overlapping pull pages are safe; cursors advance monotonically in `_sync_meta`. |
| Local shape pruning (`SyncShapeManager`) | **Local-only (`skipOutbox`)** | Evicting aged/excess rows locally never writes to `sync_outbox` and never deletes server data. |
| Cross-tab mirroring (`TabCoordinator`) | **Best-effort** | `BroadcastChannel` mirrors table change events to sibling browser tabs; the shared SQLite DB remains the source of truth. |

## Crash Boundaries

1. **Crash before local commit:** SQLite rolls back the transaction; neither the table nor `sync_outbox` changes.
2. **Crash after local commit, before push:** The row is visible locally and remains `PENDING` in `sync_outbox`; the next startup pushes it.
3. **Crash mid-push (before remote ack):** The outbox row may remain `PROCESSING`. On restart, `client.initialize()` calls `OutboxStore.resetStaleProcessing()` to move `PROCESSING -> PENDING` and retries idempotently.
4. **Crash after remote ack, before local outbox delete:** Re-pushing the same `op.id` / timestamp is a no-op on idempotent adapters (`SQLiteServerSyncStorage`, `PostgresServerSyncStorage`, `MySQLServerSyncStorage`, `MemoryServerSyncStorage`).

## Ordering, LWW & Clock Skew

- Outbox mutations are pushed in `ORDER BY timestamp ASC, rowid ASC` order in chunks of 50.
- When `coalesceOutbox` is enabled (default), multiple pending local edits to the same `(tableName, rowId)` merge into one outbox entry; an offline `INSERT` followed by an offline `DELETE` cancels out cleanly.
- Under default `last-write-wins` (`LWW`), server storage rejects stale writes (`existing.timestamp > op.timestamp`) **and re-emits the winning server record in the changelog with a fresh cursor** so stale/slow-clock clients heal on their next pull instead of diverging.
- For manual resolution, configure `conflictResolver: 'manual'` and resolve via `client.conflicts`.

## Remote Adapter Compatibility Matrix

| Adapter | Idempotent Replay | Server-Side LWW | Pagination (`hasMore`) | Live Push / Realtime |
| --- | --- | --- | --- | --- |
| **Self-Hosted (`SQLiteServerSyncStorage`)** | Yes (keyed upsert + LWW) | Yes (+ stale-client heal) | Yes (keyset cursor) | SSE (`createSyncEventsHandler`) + polling |
| **Self-Hosted (`PostgresServerSyncStorage`)** | Yes (`ON CONFLICT` + LWW) | Yes | Yes (keyset cursor) | SSE + polling |
| **Self-Hosted (`MySQLServerSyncStorage`)** | Yes (`ON DUPLICATE KEY` + LWW) | Yes | Yes (keyset cursor) | SSE + polling |
| **Self-Hosted (`MemoryServerSyncStorage`)** | Yes (Map + LWW) | Yes (+ stale-client heal) | Yes (binary-search cursor) | SSE + polling |
| **Supabase (`SupabaseRemoteAdapter`)** | Yes (upsert / RPC) | Configurable (`updatedAtColumn`) | Timestamp cursor | Supabase Realtime |
| **Convex (`ConvexRemoteAdapter`)** | Yes (mutation idempotency) | Server mutation logic | Cursor / query | Convex live queries |
| **Firestore (`FirestoreRemoteAdapter`)** | Yes (doc ID merge) | Timestamp-based | Timestamp query | `onSnapshot` |

## Schema Version Differences (Device vs. Server)

- **Additive columns (`autoSchema: true`):** When a newer device or server sends a delta containing a column not yet present on an older device, `SchemaManager.ensureColumns()` dynamically runs `ALTER TABLE ADD COLUMN` before applying the row, preventing sync crashes during rolling upgrades.
- **Versioned migrations (`schemaMigrations`):** Applied sequentially (`1..N`) and recorded in `schema_migrations`; destructive column renames/drops should follow an expand-and-contract rollout across versions.

## Remote Adapter Contract (Idempotency)

Custom `RemoteDBAdapter` implementations must:
1. Return `successfulIds` only for operations durably persisted (or already applied).
2. Handle repeated delivery of the same `op.id` without duplicating rows.
3. Return a monotonic cursor/timestamp in `fetchChanges(since)` and set `hasMore: true` when paginated.

## Automated Verification

These invariants are enforced on every PR by:
- [tests/sync-chaos-invariants.test.ts](https://github.com/georgechitechi/local-lite/blob/v3.4.1/tests/sync-chaos-invariants.test.ts) (seeded 3-device chaos, 25% fault injection, crash-before-ack, duplicate/stale deltas)
- [tests/checkpoint-safety.test.ts](https://github.com/georgechitechi/local-lite/blob/v3.4.1/tests/checkpoint-safety.test.ts)
- [tests/sync-shapes-and-multi-device-soak.test.ts](https://github.com/georgechitechi/local-lite/blob/v3.4.1/tests/sync-shapes-and-multi-device-soak.test.ts)

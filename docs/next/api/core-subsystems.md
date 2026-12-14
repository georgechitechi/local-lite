---
title: Core Subsystems & Reactivity
description: FieldEncryptor, SQLCipher, AuditManager, SyncShapeManager, ConflictQueueManager, CommandOutbox, TabCoordinator, and low-level reactive subscriptions.
---

# Core Subsystems & Reactivity (`local-lite/core`)

`local-lite/core` exports the provider-independent sync engine and every built-in subsystem with zero UI or cloud-provider dependencies.

## Field-Level Encryption & SQLCipher

### `FieldEncryptor`

Transparent **AES-256-GCM** encryption for sensitive SQLite columns (fresh random 96-bit IV per write, prefixed with `enc:v1:`):

```ts
import { FieldEncryptor } from 'local-lite/core';

const encryptor = new FieldEncryptor({
  key: userSecretKey, // 32-byte Uint8Array or string passphrase (SHA-256 derived)
  encryptedColumns: {
    patients: ['ssn', 'notes'],
    payments: ['account_number'],
  },
});

const cipher = await encryptor.encryptValue('123-45-6789');
```

### `applySqlCipherKey(db, key)`

Applies a full-database SQLCipher key (`PRAGMA key = ...`) before initializing storage. You can also pass `sqlCipherKey` directly to `LocalFirstClientConfig` or `defineSyncConfig()`.

## Local Audit Log & Undo / Redo (`AuditManager`)

Enable `audit: true` (or `audit: { ... }`) on `LocalFirstClientConfig` to automatically record `INSERT`, `UPDATE`, and `DELETE` before/after snapshots in `_audit_log`, accessed via `client.audit`:

```ts
import { AuditManager } from 'local-lite/core';

// Inspect recent changes for a row
const entries = await client.audit.getHistory('todos', todoId);

// Undo or redo recorded mutations
await client.audit.undo(client, entries[0].id);
await client.audit.redo(client, entries[0].id);
```

Each `AuditEntry` contains `{ id, tableName, rowId, operation, before, after, actor, createdAt, undone }`.

## Declarative Sync Shapes (`SyncShapeManager`)

Bound local storage size and filter incoming remote pulls by predicates, rolling time windows (`maxAge`), or row caps (`maxRows`):

```ts
import { parseDurationMs, type SyncShape } from 'local-lite/core';

const shapes: SyncShape[] = [
  {
    table: 'audit_logs',
    maxAge: '90d', // Supports 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'y' or ms
    maxRows: 5000,
    timestampColumn: 'created_at',
  },
  {
    table: 'tasks',
    where: { archived: 0 },
  },
];

// Preview local-only eviction without deleting rows
const preview = await client.shapes.pruneAll(client, { dryRun: true });
// Execute local-only eviction (never deletes from server)
await client.shapes.pruneAll(client);
```

## Manual Conflict Queue (`ConflictQueueManager`)

Set `conflictResolver: 'manual'` (or `createManualConflictResolver()`) to persist unresolved conflicts in `_sync_conflicts` for user review via `client.conflicts`:

```ts
const pending = await client.conflicts.listConflicts({ status: 'PENDING' });

for (const conflict of pending) {
  // Choice: 'local' | 'remote' | { merged: Record<string, unknown> }
  await client.conflicts.resolveConflict(client, conflict.id, {
    merged: { ...conflict.remotePayload, ...conflict.localPayload },
  });
}
```

## Offline Command Outbox (`CommandOutbox`)

Execute server-side domain commands optimistically offline with automatic local inverse rollback if the server returns a `CommandRejection` (`HTTP 409`):

```ts
import { CommandOutbox } from 'local-lite/core';

const outbox = new CommandOutbox({
  db: localAdapter,
  url: 'https://api.example.com',
  getToken: () => authToken,
  onRejection: ({ commandId, cmd, code, error }) => {
    console.warn(`Command ${cmd} rejected (${code}): ${error}`);
  },
  onCommitted: ({ commandId, result }) => {
    console.log('Committed:', commandId, result);
  },
});
```

## Multi-Tab Browser Coordination (`TabCoordinator`)

Automatically enabled in browsers with `BroadcastChannel` via `multiTab: true` on `LocalFirstClientConfig`. Elects a single leader tab to run `syncWorker.start()` and mirrors table change events across follower tabs with zero echo loops:

```ts
import { TabCoordinator } from 'local-lite/core';

const coordinator = new TabCoordinator(client, {
  channelName: 'my-app-tabs',
  tables: ['todos', 'notes'],
  heartbeatMs: 2500,
  onLeaderChange: (isLeader) => console.log('Sync leader:', isLeader),
});
```

## Low-Level Reactivity & Structural Sharing

Use framework-agnostic subscriptions directly from `local-lite/core`:

| Function | Granularity | Purpose |
| --- | --- | --- |
| `subscribeLiveQuery(client, table, opts, cb)` | Table / Query | Reactive query with `reconcileRows()` structural sharing |
| `subscribeLiveRow(client, table, rowId, cb)` | Single Row | O(1) row-scoped subscription via `events.onRow()` |
| `subscribeLiveField(client, table, rowId, field, cb)` | Single Column | O(1) scalar column subscription with 0-SQL payload fast path |
| `subscribeSyncStatus(client, cb)` | Engine | Real-time `{ isOnline, isPushing, isPulling, pendingCount }` |
| `reconcileRows(prev, next, primaryKey?)` | Utility | Preserves exact object references for unchanged rows |
| `shallowEqualRow(a, b)` | Utility | Shallow equality comparator for SQLite row objects |
| `client.events.on` / `onRow` / `onField` | EventEmitter | Direct table, row, and column event listeners |

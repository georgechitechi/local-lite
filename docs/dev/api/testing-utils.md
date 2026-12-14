---
title: Testing & UUID Utilities
description: Deterministic offline/online test harness (local-lite/testing) and RFC 4122 UUID generators (local-lite/uuid).
---

# Testing & UUID Utilities

## Deterministic Test Harness (`local-lite/testing`)

`createTestClient()` spins up an isolated in-memory `node:sqlite` database, `MemoryDemoRemoteAdapter`, and controllable `DefaultNetworkStatusProvider` for fast, deterministic offline/online sync tests:

```ts
import { createTestClient } from 'local-lite/testing';

const handle = await createTestClient({
  tables: ['todos'],
  online: true,
  remoteLatencyMs: 0,
});

// 1. Go offline and write locally
handle.simulateOffline();
const id = await handle.client.insert('todos', { title: 'Offline task' });

// 2. Come back online and flush push + pull deterministically
handle.simulateOnline();
await handle.flushOutbox();

// 3. Inject a simulated remote update from another device
await handle.injectRemoteChange('todos', id, { title: 'Updated remotely' }, 'UPDATE');
await handle.flushOutbox();

// 4. Clean up SQLite connection and timers
await handle.dispose();
```

### `TestClientHandle`

| Member | Description |
| --- | --- |
| `client` | Initialized `LocalFirstClient` |
| `remote` | In-memory `MemoryDemoRemoteAdapter` |
| `network` | Controllable `DefaultNetworkStatusProvider` |
| `simulateOffline()` / `simulateOnline()` | Toggle connectivity state immediately |
| `flushOutbox()` | Runs `pushLocalChanges()` followed by `pullRemoteChanges()` |
| `injectRemoteChange(table, rowId, payload, op?)` | Simulates an incoming remote mutation and emits live changes |
| `dispose()` | Stops workers and closes the in-memory SQLite database |

## UUID Generation (`local-lite/uuid`)

Zero-dependency RFC 4122 UUID generation (v4 random + v5 deterministic SHA-1 namespace):

```ts
import { generateUUID, uuidv5 } from 'local-lite/uuid';

const randomId = generateUUID();
const deterministicId = uuidv5('user@example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8');
```

::: info Portability & Maintenance APIs
For `local-lite/portability` (`exportTablesToJson`, `importTablesFromJson`, `exportTableToCsv`, `importTableFromCsv`, `parseCsv`) and `local-lite/maintenance` (`vacuum`, `checkpoint`, `pruneOutbox`, `getStorageStats`), see **[Maintenance & Portability](../maintenance-portability)**.
:::

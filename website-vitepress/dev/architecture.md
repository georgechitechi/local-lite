---
title: Architecture & Concepts
description: How Local Lite combines a Transactional Outbox, SyncWorker pipeline, and echo-free pull loop over local SQLite.
---

# Architecture & Concepts

`local-lite` is designed around the **Transactional Outbox Pattern**, a proven distributed systems architecture adapted for local-first client applications.

---

## The System Architecture

```mermaid
flowchart TB
  UI["React / React Native / Framework UI<br/>useLiveQuery() · useLiveField() · useSyncStatus()"]
  EE["EventEmitter<br/>Table, Row & Field Channels"]
  CLIENT["LocalFirstClient<br/>insert() · update() · delete() · mutate()"]

  subgraph SQLITE["Local SQLite Engine (Atomic Transaction)"]
    UT["User Tables (todos, notes, ...)"]
    SO["sync_outbox (queued mutations)"]
    SM["sync_meta (cursor & watermarks)"]
  end

  WORKER["SyncWorker<br/>Push Outbox · Pull Deltas · Resolve Conflicts"]
  REMOTE["Remote Adapter<br/>local-lite-server · Supabase · Convex · Firestore · Postgres"]

  UI <-->|"events + live queries"| EE
  EE <-->|"emit mutations & status"| CLIENT
  CLIENT -->|"single atomic SQLite tx"| UT
  CLIENT -->|"single atomic SQLite tx"| SO
  CLIENT -.->|"wakeup push"| WORKER
  WORKER -->|"ack & delete sent rows"| SO
  WORKER <-->|"read/write watermark"| SM
  WORKER -->|"direct write (bypasses outbox)"| UT
  WORKER <-->|"HTTPS / SSE / WS"| REMOTE
```

---

## 1. Atomic Dual-Write (The Transactional Outbox)

In standard apps, if an API call fails after a state update, or if the user closes the app mid-flight, local state and remote state become desynchronized.

`local-lite` solves this by executing a single SQLite atomic transaction whenever `client.mutate()` (or `insert()`, `update()`, `delete()`, `batch()`) is called:

1. **User Table Update:** Writes the record to your table (e.g. `INSERT INTO todos ...`).
2. **Outbox Entry:** Simultaneously appends a log to the internal `sync_outbox` table:
   - `id`: Unique mutation UUID
   - `tableName`: Table modified
   - `rowId`: Primary key affected
   - `operation`: `'INSERT'`, `'UPDATE'`, or `'DELETE'`
   - `payload`: JSON data
   - `timestamp`: Mutation timestamp

::: info Crash & Battery Safety
Because both writes occur inside the same SQLite transaction, they commit or roll back together. Pending mutations remain safely in SQLite until acknowledged by the remote backend.
:::

---

## 2. The SyncWorker Pipeline

The `SyncWorker` coordinates background pushes and pulls without blocking UI interactions:

```mermaid
sequenceDiagram
  participant UI as UI Component
  participant DB as Local SQLite
  participant SW as SyncWorker
  participant Remote as Remote Adapter

  UI->>DB: client.insert('todos', row)
  Note over DB: Single TX: write todos + append sync_outbox
  DB-->>UI: Immediate 0ms local update + emit('todos')
  SW->>DB: Read pending sync_outbox batch
  SW->>Remote: pushChanges(batch)
  Remote-->>SW: Acknowledged
  SW->>DB: Delete acknowledged rows from sync_outbox
  SW->>Remote: fetchChanges(tables, sinceWatermark)
  Remote-->>SW: Remote deltas + new watermark
  SW->>DB: Apply deltas directly (bypass outbox) + update sync_meta
  DB-->>UI: Emit change events -> re-render useLiveQuery / useLiveField
```

### Push Loop
1. Reads pending records from `sync_outbox` ordered by timestamp.
2. Groups mutations into a batch (with optional outbox coalescing and gzip compression).
3. Invokes `remoteAdapter.pushChanges(batch)`.
4. Upon successful server acknowledgment, deletes processed records from `sync_outbox`.
5. On network or server failure, applies exponential backoff while keeping the outbox intact.

### Pull Loop
1. Reads the latest sync watermark from `sync_meta`.
2. Calls `remoteAdapter.fetchChanges(tables, sinceWatermark)`.
3. Evaluates the configured **`ConflictResolver`** for any concurrent modifications.
4. Writes winning server deltas into local SQLite and updates the `sync_meta` high-watermark.
5. Emits granular table, row (`onRow`), and field (`onField`) events so active hooks reconcile smoothly.

---

## 3. Infinite-Loop Prevention

A classic bug in bidirectional sync engines is **mutation echo**:
`Remote pull -> Writes to local DB -> Outbox records the pull as a local write -> Pushes back to remote`.

::: tip Echo-Free Pulls
When `SyncWorker` applies incoming remote deltas, it bypasses the `client.mutate()` outbox pathway and executes direct SQLite table writes, then emits reactive change notifications (`events.emit(...)`) without touching `sync_outbox`.
:::

---

## 4. Offline Resilience & Network Awareness

- `local-lite` ships with a network listener (`DefaultNetworkStatusProvider` or `@react-native-community/netinfo`).
- When offline:
  - Local queries and mutations execute immediately against SQLite with zero network round trips.
  - Periodic background sync polling pauses to conserve battery and CPU.
- When connectivity restores:
  - The network listener triggers an **immediate outbox flush**.

---
title: Lenses, Snapshots & Realtime WS
description: Scoped RLS-enforced Sync Lenses, NDJSON snapshots, SSE streams, and the complete multiplexed WebSocket WS /ws protocol.
---

# Sync Lenses, Snapshots & Realtime (`WS /ws`)

## Declarative Sync Lenses (`src/lenses.ts`)

Sync Lenses expose scoped, column-projected, RLS-enforced slices of your SQL tables. Instead of syncing an entire table to every client, define named lenses with `defineLens()` and `defineLenses()`:

```ts
// src/lenses.ts
import { defineLens, defineLenses } from 'local-lite-server';

export default defineLenses({
  myTodos: defineLens({
    table: 'todos',
    columns: ['id', 'title', 'completed', 'updated_at'],
    where: (ctx) => ({ owner_id: ctx.auth.userId ?? '' }),
  }),

  projectTasks: defineLens<{ projectId: string }>({
    table: 'tasks',
    authorize: (ctx, args) => Boolean(ctx.auth.userId && args.projectId),
    where: (_ctx, args) => ({
      project_id: args.projectId,
      status: ['todo', 'in_progress'], // Array values compile to SQL IN (...)
    }),
  }),
});
```

### Lens Options (`LensDefinition<TArgs>`)

| Property | Type | Description |
| --- | --- | --- |
| `table` | `string` | Target table defined in `schema.ts` |
| `columns` | `string[]` *(optional)* | Restrict returned fields to specific columns |
| `where` | `(ctx, args) => LensFilter` *(optional)* | Dynamic equality / `IN (...)` filter compiled into SQL `WHERE` |
| `authorize` | `(ctx, args) => boolean` *(optional)* | Request-level gate evaluated before querying the database |

`LensFilter` values support `string | number | boolean | null | Array<string | number>`. Both lens `where` filters and `rules.ts` presets are compiled together into parameterized SQL predicates.

## HTTP Pulls, Snapshots & SSE

| Endpoint | Behavior |
| --- | --- |
| `GET /sync/lens/:name?since=<cursor>&args=<json>&limit=<n>` | Returns incremental deltas and updated cursor (`{ changes, cursor, hasMore, resyncRequired }`) |
| `GET /sync/lens/:name/events?since=<cursor>&args=<json>` | Server-Sent Events (SSE) stream pushing live deltas as matching rows change |
| `GET /sync/snapshot/:name?args=<json>` | Consistent **NDJSON** snapshot stream for fast first-launch bootstrap (pass `?format=json` for a single JSON payload) |

::: info Compaction & `resyncRequired`
When historical `_server_changes` entries are compacted, any client presenting a cursor older than the retention floor receives `resyncRequired: true` so it can cleanly re-bootstrap from `/sync/snapshot/:name`.
:::

## Multiplexed WebSocket Protocol (`WS /ws`)

`local-lite-server` ships a zero-dependency RFC 6455 WebSocket handler at `/ws` that multiplexes lens subscriptions, transactional command calls, and ephemeral presence rooms over a single connection.

### 1. Connect & Authenticate

Authenticate either via request headers/query parameters during the HTTP upgrade (`Authorization: Bearer <token>` or `?token=<token>`) or by sending an explicit `auth` JSON frame right after connecting:

```json
// Client -> Server
{ "type": "auth", "token": "<bearer-or-api-key>" }

// Server -> Client
{ "type": "ready", "clientId": "8f2a..." }
```

### 2. Subscribe & Unsubscribe to Lenses

```json
// Client -> Server (subscribe)
{
  "type": "subscribeLens",
  "id": "sub-1",
  "lens": "projectTasks",
  "args": { "projectId": "proj_42" },
  "since": 0
}

// Server -> Client (initial batch + live debounced updates)
{
  "type": "deltas",
  "id": "sub-1",
  "cursor": 108,
  "hasMore": false,
  "resyncRequired": false,
  "changes": { "changes": [ ... ] }
}

// Client -> Server (unsubscribe)
{ "type": "unsubscribeLens", "id": "sub-1" }
```

### 3. Execute Commands Over WebSocket

```json
// Client -> Server
{
  "type": "call",
  "reqId": "req-1",
  "cmd": "todos/completeTodo",
  "args": { "id": "todo_1" },
  "idempotencyKey": "idem-123"
}

// Server -> Client
{
  "type": "commandResult",
  "reqId": "req-1",
  "ok": true,
  "result": { "id": "todo_1", "completed": true }
}
```

### 4. Ephemeral Presence & Broadcast Rooms

In-memory presence rooms automatically clean up members on socket disconnect:

```json
// Join a room with arbitrary presence state
{ "type": "presence.join", "room": "doc:123", "state": { "name": "Alex", "cursor": 42 } }

// Broadcast an ephemeral event to peers in the room
{ "type": "presence.broadcast", "room": "doc:123", "event": "typing", "data": { "active": true } }

// Leave a room
{ "type": "presence.leave", "room": "doc:123" }
```

### 5. Keepalive Ping

```json
// Client -> Server
{ "type": "ping" }

// Server -> Client
{ "type": "pong" }
```

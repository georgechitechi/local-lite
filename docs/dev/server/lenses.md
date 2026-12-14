---
title: Sync Lenses & Snapshots
description: Scoped, RLS-enforced table slices over delta pulls, consistent NDJSON snapshots, SSE, and WebSockets.
---

# Sync Lenses & Snapshots (`defineLenses`)

Expose declarative, RLS-enforced table slices over `GET /sync/lens/:name`, `GET /sync/lens/:name/events` (SSE), `GET /sync/snapshot/:name` (NDJSON or JSON), and `WS /ws`:

```ts
// src/lenses.ts
import { defineLens, defineLenses } from 'local-lite-server';

export default defineLenses({
  myTodos: defineLens({
    table: 'todos',
    columns: ['id', 'title', 'completed', 'updated_at'],
    where: (ctx) => ({ owner_id: ctx.auth.userId ?? '' }),
  }),
});
```

## Snapshot-First Bootstrap & Compaction

- **Consistent Snapshots (`GET /sync/snapshot/:name`):** Bootstrap new or cleared devices with NDJSON (or `?format=json`) snapshots scoped to the active lens and caller permissions.
- **Compaction:** `compactChangeLog` trims historical change-log entries while preserving cursor safety and signaling `resyncRequired` when a client cursor falls behind the retention floor.

## Realtime Subscriptions

Clients can subscribe to lens updates over:
- **SSE:** `GET /sync/lens/:name/events`
- **Multiplexed WebSocket:** `WS /ws` using `subscribeLens` alongside command calls and ephemeral `presence.join` / `presence.broadcast` rooms.

---
layout: home

hero:
  name: Local Lite
  text: Never let a lost connection break a promise.
  tagline: Instant 0ms local SQLite reads, atomic transactional outbox writes, O(1) reactive hooks, and an optional self-hosted sync server.
  image:
    src: /favicon.svg
    alt: Local Lite Logo
  actions:
    - theme: brand
      text: Get Started
      link: /4.x/getting-started
    - theme: alt
      text: Self-Hosted Server
      link: /4.x/local-lite-server
    - theme: alt
      text: Browse Docs
      link: /4.x/

features:
  - title: Transactional Outbox Sync
    details: User table writes and sync_outbox entries commit inside one atomic SQLite transaction with echo-loop prevention.
    link: /4.x/architecture
  - title: Fine-Grained O(1) Reactivity
    details: useLiveQuery, useLiveRow, and scalar useLiveField hooks reconcile smoothly with structural sharing.
    link: /4.x/react-hooks
  - title: Self-Hosted local-lite-server
    details: Node.js 24+ sync & command engine for SQLite, MySQL, and Postgres with RLS lenses, snapshots, SSE, and WebSockets.
    link: /4.x/local-lite-server
  - title: Multi-Platform SQLite
    details: Adapters for Expo SQLite, built-in Node 24 node:sqlite, Better-SQLite3, OP-SQLite, LibSQL, and SQLite WASM.
    link: /4.x/adapters-local
  - title: Auth, Search, Blobs & Actions
    details: Offline FTS5 search, PKCE OAuth & local SQLite auth, blob drivers, action queues, and encrypted backups.
    link: /4.x/client-api
  - title: Production Guarantees
    details: 3-way field merge, LWW convergence healing, 470+ automated tests, and on-disk WAL benchmarks.
    link: /4.x/sync-guarantees
---

<div class="ll-home-snippet">

## Quick Example

::: code-group

```bash [Install]
npm install local-lite
```

```tsx [sync.tsx]
import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import { useLiveQuery, useSyncStatus } from 'local-lite/react';
import { DatabaseSync } from 'node:sqlite';

const client = await createSyncClient(
  defineSyncConfig({
    database: new DatabaseSync('app.db'),
    tables: ['todos'],
    server: {
      url: 'https://sync.example.com',
      token: process.env.SYNC_TOKEN!,
    },
  }),
);

// Instant 0ms local read + atomic transactional outbox write
const { data: todos } = useLiveQuery(client, 'todos', {
  orderBy: 'updated_at',
  order: 'desc',
});
const { pendingCount, isOnline } = useSyncStatus(client);
```

:::

</div>

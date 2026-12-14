---
title: Vue, Svelte, Solid & Devtools
description: Reactive bindings for Vue 3, Svelte 4/5, and SolidJS plus SyncInspector and BenchmarkModal devtools.
---

# Vue, Svelte, Solid & Devtools

Every framework binding accepts the host framework's primitives directly so `local-lite` never bundles React, Vue, Svelte, or Solid into your app.

## Vue 3 (`local-lite/vue`)

Pass `{ ref, onUnmounted }` from `'vue'` to `useLiveQuery()` and `useSyncStatus()`:

```ts
import { ref, onUnmounted } from 'vue';
import { useLiveQuery, useSyncStatus } from 'local-lite/vue';

const { data: todos, loading, error, refresh, dispose } = useLiveQuery(
  client,
  'todos',
  { orderBy: 'updated_at', order: 'desc' },
  { ref, onUnmounted },
);

const { status } = useSyncStatus(client, { ref, onUnmounted });
```

## Svelte 4 / 5 (`local-lite/svelte`)

Returns standard Svelte `Readable` stores usable directly with `$store` auto-subscription syntax:

```ts
import { liveQuery, syncStatusStore } from 'local-lite/svelte';

export const todos = liveQuery(client, 'todos', {
  orderBy: 'updated_at',
  order: 'desc',
});

export const syncStatus = syncStatusStore(client);
// In Svelte markup: {#each $todos.data as todo} ... {/each}
```

## SolidJS (`local-lite/solid`)

Pass `{ createSignal, onCleanup }` from `'solid-js'` to `createLiveQuery()` and `createSyncStatus()`:

```ts
import { createSignal, onCleanup } from 'solid-js';
import { createLiveQuery, createSyncStatus } from 'local-lite/solid';

const { data: todos, loading, error, refresh } = createLiveQuery(
  client,
  'todos',
  { orderBy: 'updated_at', order: 'desc' },
  { createSignal, onCleanup },
);

const { status } = createSyncStatus(client, { createSignal, onCleanup });
// Access signals: todos(), loading(), status().pendingCount
```

## Developer Tools (`local-lite/devtools`)

Mount drop-in React / React Native debugging overlays in development builds:

```tsx
import { SyncInspector, BenchmarkModal } from 'local-lite/devtools';

export function DevOverlay({ client }) {
  return (
    <>
      <SyncInspector client={client} />
      <BenchmarkModal client={client} />
    </>
  );
}
```

- **`<SyncInspector />`** — Live inspection of pending/failed outbox mutations, push/pull triggers, cursor reset, and sync telemetry.
- **`<BenchmarkModal />`** — In-app SQLite read/write/sync benchmark runner for measuring real device performance.

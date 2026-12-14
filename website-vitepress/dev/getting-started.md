---
title: Getting Started (dev)
description: Install local-lite and build a reactive offline-first SQLite app with background sync in 5 minutes.
---

::: warning Unreleased Documentation (dev)
You are viewing unreleased `dev` documentation. For the latest released stable documentation, switch to **[`4.x (Latest)`](/4.x/)**.
:::

# Getting Started

Set up an offline-first SQLite database with reactive UI queries and background cloud sync in under 5 minutes.

## 1. Install `local-lite` & Driver Dependencies

Choose your runtime platform to install the core library alongside the matching SQLite driver:

::: code-group

```bash [Expo (iOS / Android)]
npm install local-lite
npx expo install expo-sqlite @react-native-community/netinfo
```

```bash [Node.js 24+ (Built-in node:sqlite)]
# Zero native compilation required; node:sqlite is built into Node 24+
npm install local-lite
```

```bash [Node.js / Electron (better-sqlite3)]
npm install local-lite better-sqlite3
```

```bash [Web / Browser (SQLite WASM)]
npm install local-lite @sqlite.org/sqlite-wasm
```

:::

## 2. Configure Your Client & Sync Backend

Define ordered `schemaMigrations`, your synced `tables`, and your remote backend inside `src/sync.config.ts`:

::: code-group

```typescript [Self-Hosted (local-lite-server)]
// First scaffold the server:
// npx local-lite-server init my-backend && cd my-backend && npm install && npm run start

import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import type { LocalFirstClient } from 'local-lite';
import * as SQLite from 'expo-sqlite';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['todos', 'notes'],
  schemaMigrations: [
    {
      version: 1,
      up: [
        'CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
        'CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER NOT NULL DEFAULT 0)',
      ],
    },
  ],
  server: {
    url: process.env.EXPO_PUBLIC_SYNC_URL!,
    token: process.env.EXPO_PUBLIC_SYNC_TOKEN!,
  },
  conflictResolver: 'last-write-wins',
  pushIntervalMs: 3000,
  pullIntervalMs: 8000,
});

let clientPromise: Promise<LocalFirstClient> | null = null;
export function getSyncClient(): Promise<LocalFirstClient> {
  if (!clientPromise) {
    clientPromise = createSyncClient(syncConfig);
  }
  return clientPromise;
}
```

```typescript [Supabase]
// npm install @supabase/supabase-js
import { defineSyncConfig } from 'local-lite/config';
import * as SQLite from 'expo-sqlite';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['todos', 'notes'],
  schemaMigrations: [
    {
      version: 1,
      up: [
        'CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
        'CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER NOT NULL DEFAULT 0)',
      ],
    },
  ],
  supabase: {
    url: process.env.EXPO_PUBLIC_SUPABASE_URL!,
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
  },
  conflictResolver: 'last-write-wins',
});
```

```typescript [Convex]
// npm install convex
import { ConvexClient } from 'convex/browser';
import { defineSyncConfig } from 'local-lite/config';
import * as SQLite from 'expo-sqlite';

const convex = new ConvexClient(process.env.EXPO_PUBLIC_CONVEX_URL!);

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['todos', 'notes'],
  schemaMigrations: [
    {
      version: 1,
      up: [
        'CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
        'CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, updated_at INTEGER NOT NULL DEFAULT 0)',
      ],
    },
  ],
  convex: { client: convex },
  conflictResolver: 'last-write-wins',
});
```

```typescript [Firebase Firestore]
// npm install firebase
import { getFirestore } from 'firebase/firestore';
import { defineSyncConfig } from 'local-lite/config';
import * as SQLite from 'expo-sqlite';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['todos'],
  schemaMigrations: [
    {
      version: 1,
      up: [
        'CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
      ],
    },
  ],
  firebase: { firestore: getFirestore() },
  conflictResolver: 'last-write-wins',
});
```

```typescript [Local-Only (No Remote)]
import { DatabaseSync } from 'node:sqlite';
import { defineSyncConfig, createSyncClient } from 'local-lite/config';

export const client = await createSyncClient(
  defineSyncConfig({
    database: new DatabaseSync('local-app.db'),
    tables: ['todos'],
    schemaMigrations: [
      {
        version: 1,
        up: [
          'CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
        ],
      },
    ],
    localOnly: true,
  }),
);
```

:::

## 3. Build a Reactive UI Component

Use `useLiveQuery` and `useSyncStatus` from `local-lite/react`. Local writes commit immediately to SQLite while `SyncWorker` pushes the outbox in the background:

```tsx
// src/app/index.tsx
import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList } from 'react-native';
import { useLiveQuery, useSyncStatus } from 'local-lite/react';
import { LocalFirstClient, generateUUID } from 'local-lite';
import { getSyncClient } from '../sync.config';

export default function TodoApp() {
  const [client, setClient] = useState<LocalFirstClient | null>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    getSyncClient().then(setClient);
  }, []);

  const { data: todos } = useLiveQuery(client, 'todos', {
    orderBy: 'updated_at',
    order: 'desc',
  });

  const { pendingCount, isSyncing, isOnline } = useSyncStatus(client);

  const handleAddTodo = async () => {
    if (!client || !text.trim()) return;
    const title = text.trim();
    setText('');

    await client.insert('todos', {
      id: generateUUID(),
      title,
      completed: 0,
      updated_at: Date.now(),
    });
  };

  const handleToggle = async (id: string, current: number) => {
    if (!client) return;
    await client.update('todos', id, {
      completed: current ? 0 : 1,
      updated_at: Date.now(),
    });
  };

  return (
    <View style={{ flex: 1, padding: 24 }}>
      <Text style={{ fontSize: 20, fontWeight: 'bold' }}>Local-First Todos</Text>
      <Text style={{ color: '#64748b', marginBottom: 16 }}>
        {!isOnline
          ? `Offline (${pendingCount} queued)`
          : isSyncing || pendingCount > 0
            ? `Syncing (${pendingCount} pending)...`
            : 'All changes synced'}
      </Text>

      <View style={{ flexDirection: 'row', marginBottom: 16 }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="New task..."
          style={{
            flex: 1,
            borderWidth: 1,
            borderColor: '#cbd5e1',
            padding: 8,
            borderRadius: 6,
          }}
        />
        <TouchableOpacity
          onPress={handleAddTodo}
          style={{
            backgroundColor: '#0284c7',
            paddingHorizontal: 14,
            justifyContent: 'center',
            marginLeft: 8,
            borderRadius: 6,
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Add</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={todos}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => handleToggle(item.id, item.completed)}>
            <Text
              style={{
                paddingVertical: 8,
                textDecorationLine: item.completed ? 'line-through' : 'none',
              }}
            >
              {item.completed ? '✅' : '⬜'} {item.title}
            </Text>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}
```

::: tip Built-in Diagnostics & Devtools
Need visibility into outbox queues, failed mutations, or benchmarks? Mount `<SyncInspector client={client} />` from `local-lite/devtools`, or call `await client.getDiagnostics()` to capture a redacted support snapshot with zero secrets or row payloads.
:::

## Next Steps

<div class="ll-card-grid">
  <a class="ll-card" href="./architecture">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Architecture & Concepts</span></div>
      <p class="ll-card-desc">Deep dive into the Transactional Outbox, SyncWorker pipeline, and echo-loop safety.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./local-lite-server">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Self-Hosted Server Guide</span><span class="ll-card-badge">v0.3</span></div>
      <p class="ll-card-desc">Deploy your own Node.js sync & command server with RLS lenses, snapshots, SSE, and WebSockets.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./client-api">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Client API & Query Builder</span></div>
      <p class="ll-card-desc">Explore fluent SQL joins, batching, soft deletes, FTS5 search, and row/field projections.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./production-recipes">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Production Recipes</span></div>
      <p class="ll-card-desc">Diagnosing stuck clients, manual conflict repair, safe shape pruning, and encrypted disaster recovery.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

---
title: Full-Stack Offline Todo Tutorial
description: Build a complete offline-first Todo app from scratch with local-lite, local-lite-server, RLS lenses, domain commands, and codegen.
---

::: warning Unreleased Documentation (Next)
You are viewing documentation for the unreleased **`Next`** docs. APIs here may change before release. For the current stable release, switch to **[4.x (Latest)](/4.x/tutorial)**.
:::

# Full-Stack Tutorial: Offline Todo App

In this 10-minute walkthrough, you'll build a complete offline-first Todo application with:
- A self-hosted **`local-lite-server`** backend running on SQLite (zero Docker)
- Row-level security (`rules.ts`), a scoped Sync Lens (`lenses.ts`), and a transactional command (`commands/todos.ts`)
- A generated typed client SDK (`codegen`)
- A reactive offline-first client using `local-lite` and `local-lite/react`

---

## Step 1: Scaffold & Configure the Server

Create a backend project using the CLI:

```bash
npx local-lite-server init todo-server
cd todo-server
npm install
```

Configure `.env` for zero-setup SQLite:

```dotenv
DB_DIALECT=sqlite
DB_PATH=./data/todos.sqlite
PORT=3000
SERVER_API_KEY=dev-master-key-change-me
APP_SECRET=dev-user-token-secret-change-me
AUTO_MIGRATE=true
```

---

## Step 2: Define Schema, Rules, Lens & Command

### 1. Database Schema (`src/schema.ts`)

```ts
import { defineSchema } from 'local-lite-server';

export default defineSchema({
  todos: {
    id: 'string',
    owner_id: 'string',
    title: 'string',
    completed: 'boolean',
    updated_at: 'number',
  },
});
```

### 2. Row-Level Security (`src/rules.ts`)

Restrict every row to its owner (admins bypass automatically):

```ts
import { defineRules } from 'local-lite-server';

export default defineRules({
  todos: 'owner',
});
```

### 3. Scoped Sync Lens (`src/lenses.ts`)

```ts
import { defineLens, defineLenses } from 'local-lite-server';

export default defineLenses({
  myTodos: defineLens({
    table: 'todos',
    columns: ['id', 'title', 'completed', 'updated_at'],
    where: (ctx) => ({ owner_id: ctx.auth.userId ?? '' }),
  }),
});
```

### 4. Transactional Command (`src/commands/todos.ts`)

Add a server-validated command that rejects missing records with a structured `CommandRejection` (`HTTP 409`):

```ts
import { defineCommand, CommandRejection } from 'local-lite-server';

export const toggleComplete = defineCommand({
  isolation: 'serializable',
  async handler(ctx, args: { id: string }) {
    const todo = await ctx.db.get('todos', args.id);
    if (!todo) {
      throw new CommandRejection('NOT_FOUND', 'Todo does not exist.');
    }
    return ctx.db.patch('todos', args.id, {
      completed: !todo.completed,
      updated_at: Date.now(),
    });
  },
});
```

Start the server (auto-migrates SQLite on boot):

```bash
npm run start
```

Verify it is healthy at `http://localhost:3000/health` and inspect tables in the admin dashboard at `http://localhost:3000/`.

---

## Step 3: Generate the Typed Client SDK

Generate a typed client from your server's schema, commands, and lenses:

```bash
npx local-lite-server codegen --out ../todo-app/src/generatedClient.ts
```

---

## Step 4: Wire the Offline-First Client

In your frontend/mobile app (`todo-app/src/sync.config.ts`):

```ts
import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import type { LocalFirstClient } from 'local-lite';
import * as SQLite from 'expo-sqlite';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('todos.db'),
  tables: ['todos'],
  schemaMigrations: [
    {
      version: 1,
      up: [
        'CREATE TABLE todos (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)',
      ],
    },
  ],
  server: {
    url: 'http://localhost:3000/sync',
    token: process.env.EXPO_PUBLIC_SYNC_TOKEN!,
  },
  conflictResolver: 'field-merge',
  pushIntervalMs: 3000,
  pullIntervalMs: 8000,
});

let clientPromise: Promise<LocalFirstClient> | null = null;
export function getSyncClient(): Promise<LocalFirstClient> {
  if (!clientPromise) clientPromise = createSyncClient(syncConfig);
  return clientPromise;
}
```

---

## Step 5: Build the Reactive Screen

Combine `useLiveQuery`, `useLiveField` (O(1) single-column updates), and `useSyncStatus`:

```tsx
import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList } from 'react-native';
import { useLiveQuery, useLiveField, useSyncStatus } from 'local-lite/react';
import { generateUUID, type LocalFirstClient } from 'local-lite';
import { getSyncClient } from './sync.config';

function TodoStatus({ client, id }: { client: LocalFirstClient; id: string }) {
  const { value: completed } = useLiveField(client, 'todos', id, 'completed');
  return <Text>{completed ? 'Done' : 'Open'}</Text>;
}

export default function TodosScreen({ userId }: { userId: string }) {
  const [client, setClient] = useState<LocalFirstClient | null>(null);
  const [title, setTitle] = useState('');

  useEffect(() => {
    getSyncClient().then(setClient);
  }, []);

  const { data: todos } = useLiveQuery(client, 'todos', {
    orderBy: 'updated_at',
    order: 'desc',
  });
  const { pendingCount, isOnline, isSyncing } = useSyncStatus(client);

  const addTodo = async () => {
    if (!client || !title.trim()) return;
    const text = title.trim();
    setTitle('');
    await client.insert('todos', {
      id: generateUUID(),
      owner_id: userId,
      title: text,
      completed: 0,
      updated_at: Date.now(),
    });
  };

  const toggleTodo = async (id: string, completed: number) => {
    if (!client) return;
    await client.update('todos', id, {
      completed: completed ? 0 : 1,
      updated_at: Date.now(),
    });
  };

  return (
    <View style={{ flex: 1, padding: 24 }}>
      <Text style={{ fontSize: 22, fontWeight: '700' }}>Todos</Text>
      <Text style={{ marginBottom: 16 }}>
        {!isOnline
          ? `Offline (${pendingCount} queued)`
          : isSyncing || pendingCount > 0
            ? `Syncing (${pendingCount})...`
            : 'Synced'}
      </Text>

      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Add a task..."
          style={{ flex: 1, borderWidth: 1, padding: 8, borderRadius: 6 }}
        />
        <TouchableOpacity onPress={addTodo} style={{ padding: 10 }}>
          <Text>Add</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={todos}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => toggleTodo(item.id, item.completed)}>
            <Text>{item.title}</Text>
            {client ? <TodoStatus client={client} id={item.id} /> : null}
          </TouchableOpacity>
        )}
      />
    </View>
  );
}
```

---

## Step 6: Verify Offline & Recovery

1. **Disconnect Wi-Fi / Airplane Mode:** Add and toggle several todos. UI updates in `0ms` and `pendingCount` increments.
2. **Reconnect:** `SyncWorker` flushes the outbox to `POST /sync` automatically and `pendingCount` returns to `0`.
3. **Inspect on Server:** Open `http://localhost:3000/` to view synced rows in the Data Browser, live `_server_changes`, and outbox telemetry.
4. **Next:** Deploy to a VPS with systemd/Nginx or bundle for cPanel in **[Deployment & Dashboard](./server/deployment)**.

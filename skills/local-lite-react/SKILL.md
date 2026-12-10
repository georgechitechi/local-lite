---
name: local-lite-react
description: Master reactive patterns, hooks, live queries, and optimistic state in React and React Native with local-lite. Use when writing useLiveQuery, useSyncStatus, useLocalAuth, useKVStore, useSearch, or optimizing component re-renders.
---

# local-lite React & React Native Integration

Comprehensive guide to building reactive, offline-first user interfaces using `local-lite/react`.

---

## 1. Core Hooks Overview

| Hook | Purpose |
| :--- | :--- |
| `useLiveQuery(client, table, optionsOrQuery)` | Reactive table query with structural sharing (`reconcileRows`); accepts query options or a callback. |
| `useLiveRow(client, table, rowId)` | O(1) reactive subscription to a single row by primary key. |
| `useLiveField(client, table, rowId, field)` | O(1) single-field subscription with a 0-SQL event-payload fast path on updates. |
| `useSyncStatus(client)` | Tracks online/offline status, sync worker state, and outbox changes. |
| `useLocalAuth(client.auth)` | Manages zero-backend SQLite authentication, user profiles, and sessions. |
| `useKVStore(client, key, default)` | Reactive key-value store for preferences and application state. |
| `useSearch(client, ftsTable, query)` | Real-time full-text search powered by SQLite FTS5. |
| `useCloudBackup(backupClient, db)` | Cloud backups (OneDrive / Google Drive) with live progress. |

---

## 2. Live Queries (`useLiveQuery`)

`useLiveQuery` watches a table and re-runs its query when that table changes:

```tsx
import React from 'react';
import { FlatList, Text, View } from 'react-native';
import { useLiveQuery } from 'local-lite/react';
import type { LocalFirstClient } from 'local-lite';

interface Todo {
  id: string;
  title: string;
  completed: number;
}

export function TodoList({ client, projectId }: { client: LocalFirstClient; projectId: string }) {
  const { data: todos, loading, refetch } = useLiveQuery<Todo>(
    client,
    'todos',
    { where: { project_id: projectId }, orderBy: 'updated_at', order: 'desc' }
  );

  if (loading) return <Text>Loading...</Text>;

  return (
    <FlatList
      data={todos}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <Text style={{ textDecorationLine: item.completed ? 'line-through' : 'none' }}>
          {item.title}
        </Text>
      )}
    />
  );
}
```

---

## 3. Local-First Writes

Write to local SQLite without a network round trip. Mutations update the local table and outbox atomically and notify matching `useLiveQuery` hooks:

```tsx
import { generateUUID } from 'local-lite';

async function addTodo(client: LocalFirstClient, title: string, projectId: string) {
  const newTodo = {
    id: generateUUID(),
    project_id: projectId,
    title,
    completed: 0,
    updated_at: Date.now(),
  };

  // 1. Dual-writes to local SQLite and queues in outbox for sync
  await client.insert('todos', newTodo);
  // Matching useLiveQuery hooks are notified.
}
```

---

## 4. Reactive Preferences & Encrypted KV Store

```tsx
import { useKVStore } from 'local-lite/react';

export function SettingsScreen({ client }) {
  // 1. Plain reactive setting
  const [theme, setTheme] = useKVStore<'light' | 'dark'>(client, 'app_theme', 'light');

  return (
    <View>
      <Text>Theme: {theme}</Text>
      <Button title="Toggle Theme" onPress={() => setTheme(theme === 'light' ? 'dark' : 'light')} />
    </View>
  );
}
```

For encrypted values, call `client.kvStore.setSecret()` and `getSecret()` and
manage their loading/error state in the component; there is no `useEncryptedKV` hook.

---

## 5. Performance Best Practices

1. **Scope queries**: Use table names and query options; for custom SQL, pass a query callback as the third argument.
2. **Selective Column Projections**: Use `select` in query options to avoid loading unnecessary columns.
3. **Batch Mutations**: Use `client.batch()` or `client.transaction()` for related writes.

---

## 6. DevTools & Debugging (`<SyncInspector />`)

Inspect database tables, live outbox operations, and trigger one-tap manual flushes of mutations and queued emails using the developer widget:

```tsx
import { SyncInspector } from 'local-lite/devtools';

export function DevOverlay({ client }) {
  if (__DEV__) {
    return <SyncInspector client={client} position="bottom-right" initialOpen={false} />;
  }
  return null;
}
```


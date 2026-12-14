---
title: Remote Backend Adapters
description: Connect local-lite to local-lite-server, Supabase, Convex, Firebase Firestore, PostgreSQL, or custom sync APIs.
---

# Remote Backend Adapters

`local-lite` synchronizes your local SQLite database with any remote backend through a compact, pluggable `RemoteDBAdapter` contract.

## Choosing a Remote Backend

| Backend | Config Key | Realtime | Best For |
| --- | --- | --- | --- |
| **Self-Hosted (`local-lite-server`)** | `server` | SSE + WebSocket | Full SQL control (SQLite / MySQL / Postgres), RLS lenses, commands |
| **Supabase** | `supabase` | Postgres Realtime | Managed Postgres with Row-Level Security |
| **Convex** | `convex` | Reactive Queries | Serverless TypeScript documents & RPC mutations |
| **Firebase Firestore** | `firebase` | Snapshot Listeners | Google Cloud / mobile apps already on Firestore |
| **PostgreSQL Direct** | `remote` (`PostgresRemoteAdapter`) | Poll / Watermark | Direct Node server sync against Postgres |
| **Local-Only / Demo** | `localOnly` / `inMemoryRemote` | Local | Offline-only apps, prototypes, and automated tests |

::: tip Full Self-Hosted Backend
Looking for CLI scaffolding, real SQL migrations, RLS Sync Lenses, transactional commands, and an admin dashboard? See the **[Self-Hosted Server Guide](./local-lite-server.md)**.
:::

---

## 1. Supabase (Postgres + Realtime)

The Supabase adapter synchronizes local SQLite tables with Supabase Postgres tables in real time.

```bash
npm install @supabase/supabase-js
```

### 1.1 Postgres Setup (SQL Editor)

Run the following SQL in your Supabase SQL Editor to enable timestamp triggers and soft deletes:

```sql
-- Ensure every application table has the soft-delete column expected by local-lite.
DO $$
DECLARE
  table_record RECORD;
BEGIN
  FOR table_record IN
    SELECT table_schema, table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS deleted BOOLEAN',
      table_record.table_schema,
      table_record.table_name
    );
    EXECUTE format(
      'UPDATE %I.%I SET deleted = FALSE WHERE deleted IS NULL',
      table_record.table_schema,
      table_record.table_name
    );
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN deleted SET DEFAULT FALSE',
      table_record.table_schema,
      table_record.table_name
    );
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN deleted SET NOT NULL',
      table_record.table_schema,
      table_record.table_name
    );
  END LOOP;
END $$;

-- 1. Automatic Timestamp Trigger
CREATE OR REPLACE FUNCTION public.set_sync_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Create your table
CREATE TABLE IF NOT EXISTS public.todos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  completed BOOLEAN DEFAULT false,
  deleted BOOLEAN DEFAULT false,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Attach trigger
CREATE TRIGGER tr_todos_updated_at
BEFORE UPDATE ON public.todos
FOR EACH ROW EXECUTE FUNCTION public.set_sync_updated_at();

-- 4. Enable Supabase Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.todos;
```

### 1.2 Client Configuration

```typescript
import { defineSyncConfig } from 'local-lite/config';

export const config = defineSyncConfig({
  tables: ['todos'],
  supabase: {
    url: process.env.EXPO_PUBLIC_SUPABASE_URL,
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    updatedAtColumn: 'updated_at',
    deletedColumn: 'deleted',
    deletedValue: true,
  },
});
```

The adapter orders pull pages by timestamp and primary key, including all rows
that share a page-boundary timestamp before advancing to later timestamps.

---

## 2. Convex (Reactive Cloud Documents)

The Convex adapter coordinates with a live Convex backend via batch mutations and delta queries.

```bash
npm install convex
```

### 2.1 Convex Schema (`convex/schema.ts`)

```typescript
// convex/schema.ts
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  todos: defineTable({
    id: v.string(),
    title: v.string(),
    completed: v.boolean(),
    deleted: v.boolean(),
    updatedAt: v.number(),
  }).index('by_updatedAt', ['updatedAt']),
});
```

### 2.2 Convex Sync Functions (`convex/sync.ts`)

```typescript
// convex/sync.ts
import { mutationGeneric as mutation, queryGeneric as query } from 'convex/server';
import { v } from 'convex/values';

export const pushBatch = mutation({
  args: {
    operations: v.array(
      v.object({
        id: v.string(),
        tableName: v.string(),
        rowId: v.string(),
        operation: v.string(),
        payload: v.any(),
        timestamp: v.number(),
      })
    ),
  },
  handler: async (ctx, args) => {
    for (const op of args.operations) {
      const table = op.tableName as 'todos';
      const existing = await ctx.db
        .query(table)
        .filter((q) => q.eq(q.field('id'), op.rowId))
        .first();

      if (op.operation === 'DELETE') {
        if (existing) {
          await ctx.db.patch(existing._id, { deleted: true, updatedAt: op.timestamp });
        }
      } else {
        const doc = { ...(op.payload || {}), id: op.rowId, deleted: false, updatedAt: op.timestamp };
        if (existing) {
          await ctx.db.patch(existing._id, doc);
        } else {
          await ctx.db.insert(table, doc);
        }
      }
    }
    return true;
  },
});

export const pullDeltas = query({
  args: {
    sinceTimestamp: v.number(),
    tables: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const results: Record<string, any[]> = {};
    for (const table of args.tables) {
      const rows = await ctx.db
        .query(table as 'todos')
        .withIndex('by_updatedAt', (q) => q.gt('updatedAt', args.sinceTimestamp))
        .collect();
      results[table] = rows;
    }
    return results;
  },
});
```

### 2.3 Client Configuration

```typescript
import { defineSyncConfig } from 'local-lite/config';
import { ConvexClient } from 'convex/browser';

const convexClient = new ConvexClient(process.env.EXPO_PUBLIC_CONVEX_URL!);

export const config = defineSyncConfig({
  tables: ['todos'],
  convex: {
    client: convexClient,
    pushMutation: 'sync:pushBatch',
    pullQuery: 'sync:pullDeltas',
    updatedAtColumn: 'updatedAt',
    deletedColumn: 'deleted',
  },
});
```

---

## 3. Firebase / Cloud Firestore

Synchronizes local SQLite with Google Cloud Firestore collections.

```bash
npm install firebase # or @react-native-firebase/firestore
```

### Client Configuration

```typescript
import { defineSyncConfig } from 'local-lite/config';
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';

const app = initializeApp({
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
});
const firestore = getFirestore(app);

export const config = defineSyncConfig({
  tables: ['todos'],
  firebase: {
    firestore,
    updatedAtColumn: 'updatedAt',
    deletedColumn: 'deleted',
  },
});
```

---

## 4. Turnkey Self-Hosted Sync Server (`SelfHostedRemoteAdapter`)

To synchronize without relying on any third-party cloud service (Supabase, Convex, Firebase), use `local-lite`'s built-in self-hosted sync backend:

### Client Setup (`sync.config.ts`)
```typescript
import { defineSyncConfig } from 'local-lite/config';

export const config = defineSyncConfig({
  tables: ['todos', 'notes'],
  server: {
    url: 'https://api.mycompany.com/api/sync',
    token: process.env.SYNC_SECRET_TOKEN,
  },
});
```

### Server Setup (Node.js / Bun / Next.js / Edge)
On your backend, mount `createSyncEndpoint()` from `local-lite/server`:

```typescript
import { createServer, defineServerConfig, createSyncEndpoint, MemoryServerSyncStorage } from 'local-lite/server';

export const apiServer = createServer(
  defineServerConfig({
    config: {},
    endpoints: {
      '/api/sync': createSyncEndpoint({
        secret: process.env.SYNC_SECRET_TOKEN,
        storage: new MemoryServerSyncStorage(),
      }),
    },
  })
);
```

For PostgreSQL-backed remote tables, `PostgresRemoteAdapter` applies incoming
writes only when their `updated_at` timestamp is newer and reads in bounded
pages (500 rows per table by default). Configure `pageSize` for a different
page size up to 5,000 rows. A pull reads all pages from all configured tables
before advancing its checkpoint; the resulting changes are held in memory
until the pull completes.

---

## 5. In-Memory Simulated Demo Backend

For mock testing, automated unit tests, and prototyping when you don't have internet access or cloud credentials:

```typescript
import { defineSyncConfig } from 'local-lite/config';

export const config = defineSyncConfig({
  tables: ['todos'],
  inMemoryRemote: true, // Simulates remote with 300ms network delay
});
```

---

## 6. Custom Remote Adapters

Implement `RemoteDBAdapter` to connect `local-lite` to your own REST, GraphQL, or WebSocket servers:

```typescript
import { RemoteDBAdapter, SyncOperation, DeltaChanges } from 'local-lite';

export class MyCustomServerAdapter implements RemoteDBAdapter {
  async pushChanges(operations: SyncOperation[]): Promise<boolean> {
    const response = await fetch('https://api.mybackend.com/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations }),
    });
    return response.ok;
  }

  async fetchChanges(sinceTimestamp: number): Promise<DeltaChanges> {
    const res = await fetch(`https://api.mybackend.com/sync/pull?since=${sinceTimestamp}`);
    return await res.json();
  }

  subscribeToLiveChanges(onRemoteChange: (changes: DeltaChanges) => void): () => void {
    const ws = new WebSocket('wss://api.mybackend.com/realtime');
    ws.onmessage = (event) => onRemoteChange(JSON.parse(event.data));
    return () => ws.close();
  }
}
```

`subscribeToLiveChanges()` must return a cleanup function even when no listener is
created; return a no-op function in that case.

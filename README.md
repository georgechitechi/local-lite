# ⚡ local-lite

[![Documentation](https://img.shields.io/badge/docs-GitHub%20Pages-0284c7.svg?style=flat-square)](https://georgechitechi.github.io/local-lite/)
[![npm version](https://img.shields.io/npm/v/local-lite.svg?style=flat-square)](https://www.npmjs.com/package/local-lite)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](https://opensource.org/licenses/MIT)

A lightweight, vendor-agnostic **local-first synchronization engine** for React Native, Expo, and Web applications.

Built around the **Transactional Outbox Pattern**, `local-lite` writes to SQLite without a network round trip and synchronizes asynchronously with your backend (including native **Supabase**, **Convex**, and **Firebase / Firestore** support).

---

## 📖 Documentation

> 🌐 **Interactive Documentation Site:** **[https://georgechitechi.github.io/local-lite/](https://georgechitechi.github.io/local-lite/)**

* **[Quickstart & Setup](https://georgechitechi.github.io/local-lite/4.x/getting-started)** - 5-minute setup with Expo, React Native, or Node.js
* **[Architecture](https://georgechitechi.github.io/local-lite/4.x/architecture)** - Transactional outbox pattern, SyncWorker loops, and event pipeline
* **[Configuration Reference](https://georgechitechi.github.io/local-lite/4.x/configuration)** - Options for `defineSyncConfig()`, retries, user scoping, and loggers
* **[Client API & Query Builder](https://georgechitechi.github.io/local-lite/4.x/api/client)** - CRUD, batching, custom transactions, fluent QueryBuilder, and native aggregations
* **[Local SQLite Adapters](https://georgechitechi.github.io/local-lite/4.x/api/adapters-local)** - Expo SQLite, OP-SQLite, better-sqlite3, node:sqlite, and LibSQL
* **[Remote Cloud Adapters](https://georgechitechi.github.io/local-lite/4.x/api/adapters-remote)** - Supabase, Convex, Cloud Firestore, and custom adapters
* **[Authentication (Google, Microsoft, GitHub, Apple)](https://georgechitechi.github.io/local-lite/4.x/auth)** - Direct PKCE & native Apple authentication clients & hooks
* **[Database Backups & Encryption](https://georgechitechi.github.io/local-lite/4.x/backups)** - Google Drive, OneDrive, and Zero-Knowledge AES-256-GCM snapshots
* **[Conflict Resolution & Field Merge](https://georgechitechi.github.io/local-lite/4.x/conflict-resolution)** - 3-Way field merging, LWW, Client-Wins, and Server-Wins
* **[Maintenance & Data Portability](https://georgechitechi.github.io/local-lite/4.x/maintenance-portability)** - VACUUM, WAL checkpoints, outbox pruning, and JSON/CSV export/import
* **[Action Outbox & Email Queue](https://georgechitechi.github.io/local-lite/4.x/actions-email)** - offline email queue, Nodemailer/HTTP dispatchers, React Email, and type-safe actions
* **[Self-Hosted Server & Primitives](https://georgechitechi.github.io/local-lite/4.x/server/)** - `local-lite-server` and embeddable `local-lite/server` sync & email endpoints
* **[React & Expo Hooks](https://georgechitechi.github.io/local-lite/4.x/api/react-hooks)** - `useLiveQuery()`, `useLiveQueries()`, `useLiveRow()`, `useLiveField()`, `useLiveInfiniteQuery()`, `useMutations()`, `useSyncStatus()`, developer inspector tools, and backup/auth hooks
* **[Sync Guarantees & Invariants](./docs/4.x/sync-guarantees.md)** - Exact delivery semantics, crash boundaries, LWW healing, and adapter contract
* **[Security Boundaries & Threat Model](./docs/4.x/security-boundaries.md)** - Trust boundaries, AES-256-GCM scope, and [SECURITY.md](./SECURITY.md)
* **[Support Matrix & Versioning](./docs/4.x/support-matrix.md)** - Supported runtimes, SQLite drivers, framework bindings, and SemVer policy
* **[Production Recipes & Limitations](./docs/4.x/production-recipes.md)** - Diagnostics, conflict repair, dry-run pruning, and explicit limits


---

## Independent core and explicit policies

Use `local-lite/core` for the sync engine with your own `LocalDBAdapter` and
`RemoteDBAdapter`. This entry point does not load provider implementations,
configuration auto-detection, or React. UI hooks and backend adapters remain optional.

```typescript
import { LocalFirstClient } from 'local-lite/core';

const client = new LocalFirstClient({
  local: myLocalAdapter,
  remote: myRemoteAdapter,
  autoSchema: false,
  autoStart: false,
  conflictResolver: myConflictResolver,
});
await client.initialize();
// Writes remain in the outbox until you push manually or enable automatic sync.
await client.syncWorker.pushLocalChanges();
// Or enable polling, reconnect handling, and realtime subscriptions:
client.startSync();
```

Authentication, account switching, application schemas, UI reloads, and decisions
to discard failed writes belong to the caller. The core does not inspect backend
error codes to delete failed mutations. Conflict resolution and retry settings
remain configurable; the existing default conflict strategy is last-write-wins.

For breaking changes and upgrade guidance by release, see the
[Changelog](./CHANGELOG.md).

### What's new in the current changes

- `local-lite-server` accepts named `createApp` options. See the
  [Changelog](./CHANGELOG.md) for migration guidance.

- `SelfHostedRemoteAdapter.createStorageUploader()` uses `bucket` in place of
  `defaultBucket`; dashboard configuration uses `enableBackupImport` in place
  of `allowBackupImport`. See the [Changelog](./CHANGELOG.md).
- Server dashboard configuration is authored in `src/dashboard.config.ts`.

### What's new in 4.0.0

- **Clean v4.0 API Revamp:** Consolidated overlapping APIs (`backupDatabase()` / `restoreDatabase()`, `useCloudBackup()`, `createSelfHostedStorage()`), dropped duplicate method/type aliases (`maxAgeMs`, `uuidv4`, `getAllTableNames`, `deleteBackup`, legacy PBKDF2-SHA512 shims), and removed legacy driver fallbacks in `ExpoSQLiteAdapter`, `LibSQLAdapter`, and `OpSQLiteAdapter`.
- **SQL Pushdown & Projection Performance:** Explicit column projections across internal stores and auth lookups, optional `select` projection on `findById()`, `findByIds()`, and `search.query()`, single-column queries in `useLiveField()` / `subscribeLiveField()`, batched `IN (...)` search hydration, and zero-copy SQLite pushdown in `client.search.rebuildIndex(table)`.
- **Lean Architecture & Security Hardening:** Shared `AsyncWriteQueue`, universal pure-`Uint8Array` Base64 (`crypto.ts`), symmetric PBKDF2 bounds (`100k–2M`) in `encryptBackupData()` / `decryptBackupData()`, fixed `useSyncStatus()` stale outbox clearing, and consolidated module layout (`kv-store`, `search`, `scheduler`, `keys`, `actions`).

### What's new in 3.4.0

- **Built-In Client Features:** `multiTab` (automatic single-leader browser tab coordination), `shapes` (human-readable `maxAge: '90d'` + SQL-pushdown local pruning + `dryRun`), `conflictResolver: 'manual'` (`client.conflicts`), `audit` (`client.audit`), `sqlCipherKey`, `client.presence()`, and redacted `client.getDiagnostics()`.
- **Fine-Grained Reactivity & Gzip Sync:** `useLiveField()` (0-SQL event fast path), `reconcileRows()` structural sharing, and zero-dependency gzip compression (`compress: true`) on `SelfHostedRemoteAdapter` ↔ `createSyncEndpoint()`.
- **Performance & Hardening:** Cold-start `sqlite_master` warm-up, Expo exclusive transactions, LWW stale-client convergence healing, seeded chaos sync invariants, and single-dependency runtime (dropped `uuid`). SQLite adapter reads and CTE statements now wait behind active transactions.
- **Behavioral Notes:** Removed deprecated `EventEmitter.enableCrossTab()` (replaced by built-in `multiTab`) and required `?scopeId=` by default in `createSyncEventsHandler()` (opt out with `allowGlobalStream: true`). See the [Changelog](./CHANGELOG.md).

### What's new in 3.2.0

- **100% Universal & Region-Agnostic:** Removed remaining domain/regional bindings (`createDarajaAdapter`, `businessId`/`tenantId`/`contractId`/`merchantRequestId` payment columns, hardcoded `SelfHostedRemoteAdapter` app RPC routes, and `includeBusinessSyncIndexes`).
- **Configurable Scoping:** `SqlServerSyncStorage` defaults `scopeField` to `'scope_id'`, `createSyncEventsHandler` defaults `scopeQueryParam` to `'scopeId'`, and schema/migration generators accept `scopeColumn` (default `'scope_id'`).
- **Generic Payments:** Added `createPaymentAdapter(options)` for offline or custom online/regional payment providers (see [Universal Payments](./docs/4.x/api/payments.md)).

### What's new in 3.1.0

- **ESM-only & Node 24+:** Native ESM (`"type": "module"`, `"sideEffects": false`) targeting `node >= 24.0.0` for cleaner tree-shaking and a smaller install footprint.
- **Stricter TypeScript types:** Public hook and adapter generics (`useLiveQuery`, `liveQuery`, `createLiveQuery`, `useSearch`, `useSession`, `useKVStore`, `PostgresExecutor`, `FieldEncryptor`, `AuditEntry`) now default to `Record<string, unknown>` / `unknown` instead of `any`.
- **Trimmed surface:** Removed the standalone web `dashboard` handler and CLI commands (`createDashboardHandler`, `local-lite dashboard`, `local-lite dev`).

### What's new in 3.0.0

- **Subpath-only feature & adapter imports:** Root `'local-lite'` exports core, schema, and utils; configuration, adapters, React/Vue/Svelte/Solid bindings, auth, backups, payments, testing, and presence use their dedicated `local-lite/<subpath>` entry points.
- **QueryBuilder & CRDTs:** `.whereNot()`, `.orWhere()`, `.distinct()`, `.having()`, `.with()` eager relation preloading, `.clone()`, `.prepare()`, plus `'set-union'`, `'pn-counter'`, and `'lww-element-set'` CRDT rules in `createFieldMergeResolver()`.
- **New Adapters & Bindings:** `local-lite/sqlite-wasm` (OPFS), `local-lite/postgres`, WebSocket realtime (`wsUrl`) on `SelfHostedRemoteAdapter`, `local-lite/vue`, `local-lite/svelte`, `local-lite/solid`, `local-lite/testing`, and `local-lite/presence`.
- **Security & Audit:** `FieldEncryptor` (AES-256-GCM column encryption), `applySqlCipherKey()`, and `AuditManager` (`_audit_log` + `undo()` / `redo()`).
- **Modern SDKs:** Firebase Modular SDK v11+ only (compat/v8 removed) and strict `PushResult` on `RemoteDBAdapter.pushChanges()`.

## AI Skills

The package ships [Agent Skills](./skills) that AI coding assistants can load:
* `local-lite-setup`: Multi-platform setup (Expo, Web, Node) and client initialization.
* `local-lite-auth`: Zero-backend SQLite authentication, PBKDF2 crypto, lockout, reset tokens, and OAuth.
* `local-lite-server`: Framework-neutral REST API routing, route params, middleware pipelines, and single fetch() dispatcher.
* `local-lite-backups`: Cloud backups (OneDrive, Google Drive), AES-256-GCM database encryption, and restore.
* `local-lite-schema`: Declarative cascading deletions (`onDelete`), append-only migrations, and FTS5 search.
* `local-lite-storage`: Blob and file management, ExpoFileDriver, and cloud storage bucket sync.
* `local-lite-react`: Reactive hooks (`useLiveQuery`, `useSyncStatus`, `useLocalAuth`, `useKVStore`), and local-first writes.
* `local-lite-offline-actions`: Queued mutation outbox, encrypted secret preferences, and background scheduler.
* `local-lite-custom-adapter`: Implementing custom REST, GraphQL, or WebSocket remote database adapters.
* `local-lite-upgrade`: Migration checklist and breaking change reviews across version upgrades.

```bash
npx local-lite install-skills                         # Copilot: .github/skills
npx local-lite install-skills --target claude         # Claude Code: .claude/skills
npx local-lite install-skills --target antigravity    # Antigravity / Gemini: .gemini/skills
npx local-lite install-skills --target cursor         # Cursor: .cursor/skills
npx local-lite install-skills --dir path/to/dir --force
```

Without npm, fetch them from GitHub:
`npx degit georgechitechi/local-lite/skills .github/skills`.

## Features

Interrupted pushes recover automatically at startup and before the next push cycle,
including when a temporary database error prevented saving a failure status.
Use one active sync client per local database. Recovery may replay a remote write,
so custom remote adapters should handle repeated operation IDs idempotently.
This recovers sync state; it does not repair corrupt SQLite files or cancel hung adapter calls.

* **⚡ Local-First Writes:** Write to local SQLite without a network round trip via atomic dual-write (`client.mutate()`).
* **📦 Transactional Outbox:** Mutations and their sync operations are stored atomically in SQLite; durability depends on the local driver and storage configuration.
* **🌐 Native Cloud & Self-Hosted Adapters:** First-class sync with your own self-hosted sync server (`server: { url, token }`), Postgres tables (via **Supabase**), reactive document datastores (via **Convex**), and document collections (via **Firebase / Firestore**).
* **🛡️ Conflict Resolution:** Built-in strategies including **Last-Write-Wins (LWW)**, Server-Wins, Client-Wins, or custom resolver functions.
* **📶 Network-Aware:** Automatically pauses polling when offline and triggers immediate sync flushes the instant connectivity is restored.
* **🔄 Infinite-Loop Safe:** Incoming remote deltas update local tables and fire reactive UI listeners without echoing back into the outbox.
* **☁️ Database Backups:** Export and restore native or portable database snapshots independently of your live sync backend.
* **🔑 Google Sign-In Out of the Box:** Secure, zero-backend Google OAuth 2.0 (PKCE) authentication with automatic token refresh, user profile retrieval, persistent session storage, and `useGoogleAuth()` hook.
* **📨 Action Outbox & Direct Email:** Enqueue transactional emails offline. Send directly via Nodemailer SMTP, Resend, SendGrid, Postmark, or Dev Mailbox. Full support for React Email JSX, auto-hydrating mobile `file://` attachments, rate limiting, and type-safe contracts (`defineAction`).
* **🌐 Turnkey Server Endpoints (`local-lite/server`):** Mount self-hosted sync (`createSyncEndpoint`) and secure email relay (`createEmailEndpoint`) endpoints in 1 line of code for Next.js, Express, Fastify, or Node http.
* **⚡ Fast Key-Value & Encrypted Preferences (`client.kvStore`):** Typed storage, TTL expiration, and AES-256-GCM zero-knowledge secret protection.
* **🔍 Instant Full-Text Search (`client.search`):** SQLite FTS5 indexer with prefix matching, BM25 rank scoring, and highlighting.
* **📁 Offline Media & Blob Storage (`client.storage`):** Decoupled binary attachments and cloud uploaders for Supabase, Convex, and Firebase.
* **⏰ Offline Job Scheduler (`client.scheduler`):** Persistent schedules supporting human intervals and limited 5-field cron expressions while the scheduler runs.


---

## Installation

```bash
npm install local-lite
```

### Monorepo development

This repository also contains the `local-lite-server` and `local-lite-cloud`
workspace packages. Install dependencies once from the repository root, then
build or test all workspaces with:

```bash
npm install
npm run build:all
npm run test:all
```

To work on one package, use its workspace name, for example
`npm run build --workspace local-lite-server`.

Release packages independently:

```bash
npm run release -- root patch
npm run release -- workspace local-lite-server patch --dry-run
```

Use `minor` or `major` instead of `patch` when needed. Package versions are
not synchronized by these commands.

Peer dependencies (install what you use):

```bash
# If using Expo SQLite
npx expo install expo-sqlite @react-native-community/netinfo

# If syncing with Supabase
npm install @supabase/supabase-js

# If syncing with Convex
npm install convex

# If syncing with Firebase / Firestore
npm install firebase
```

---

### 1. Define your Configuration (`sync.config.ts`)

#### Option A: With Supabase

```typescript
// sync.config.ts
import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import * as SQLite from 'expo-sqlite';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['todos', 'notes'],
  autoSchema: true,

  // Supabase backend configuration
  supabase: {
    url: process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://xyz.supabase.co',
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'YOUR_ANON_KEY',
  },

  conflictResolver: 'last-write-wins',
});

export const client = await createSyncClient(syncConfig);
```

#### Option B: With Convex

```typescript
// sync.config.ts
import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import { ConvexClient } from 'convex/browser';
import * as SQLite from 'expo-sqlite';

const convexClient = new ConvexClient(process.env.EXPO_PUBLIC_CONVEX_URL!);

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['properties', 'tenants'],
  autoSchema: true,

  // Convex backend configuration
  convex: {
    client: convexClient,
    pushMutation: 'sync:pushBatch', // Or api.sync.pushBatch
    pullQuery: 'sync:pullDeltas',   // Or api.sync.pullDeltas
    deletedColumn: 'deleted',
    updatedAtColumn: 'updatedAt',
  },

  conflictResolver: 'last-write-wins',
});

export const client = await createSyncClient(syncConfig);
```

#### Option C: With Firebase / Cloud Firestore

```typescript
// sync.config.ts
import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import * as SQLite from 'expo-sqlite';

const app = initializeApp({
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
});
const db = getFirestore(app);

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['properties', 'tenants'],
  autoSchema: true,

  // Firebase Firestore backend configuration
  firebase: {
    firestore: db,                // Modular firebase/firestore instance
    updatedAtColumn: 'updatedAt', // Timestamp field used for delta sync
    deletedColumn: 'deleted',     // Soft delete flag
  },

  conflictResolver: 'last-write-wins',
});

export const client = await createSyncClient(syncConfig);
```

---

### 2. Use in React Native / Expo UI

```tsx
import { useLiveQuery, useSyncStatus } from 'local-lite/react';
import { client } from './sync.config';

export function TodoScreen() {
  // ⚡ Zero-SQL Reactive Live Query (Auto re-renders on local writes AND background remote pulls!)
  const { data: todos } = useLiveQuery(client, 'todos', {
    orderBy: 'id',
    order: 'desc',
  });

  const { pendingCount, isOnline, isSyncing } = useSyncStatus(client);

  const addTodo = async (title: string) => {
    await client.insert('todos', {
      title,
      completed: 0,
    });
  };

  const toggleTodo = async (id: string, completed: number) => {
    await client.update('todos', id, { completed: completed ? 0 : 1 });
  };

  const removeTodo = async (id: string) => {
    await client.delete('todos', id);
  };

  return (
    <View>
      <Text>Pending outbox items: {pendingCount}</Text>
      {todos.map(t => <Text key={t.id}>{t.title}</Text>)}
    </View>
  );
}
```

### 3. Google Sign-In (Out of the Box)

`local-lite` provides a zero-backend, PKCE-secured Google OAuth 2.0 client with automatic token refreshing, user profile retrieval, and React hooks.

```tsx
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { GoogleAuthClient } from 'local-lite/auth';
import { useGoogleAuth } from 'local-lite/react';

const googleAuth = new GoogleAuthClient({
  clientId: 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com',
  redirectUri: Linking.createURL('oauth'),
  authorize: async ({ authorizationUrl, redirectUri }) => {
    const res = await WebBrowser.openAuthSessionAsync(authorizationUrl, redirectUri);
    if (res.type !== 'success' || !res.url) return null;
    const url = new URL(res.url);
    return {
      code: url.searchParams.get('code') || '',
      state: url.searchParams.get('state') || '',
    };
  },
});

export function UserProfileHeader() {
  const { user, isSignedIn, loading, signIn, signOut } = useGoogleAuth(googleAuth);

  if (loading) return <Text>Loading...</Text>;
  if (!isSignedIn) {
    return <Button title="Sign in with Google" onPress={signIn} />;
  }

  return (
    <View>
      <Text>Welcome, {user?.name} ({user?.email})</Text>
      <Button title="Sign Out" onPress={signOut} />
    </View>
  );
}
```

---


### 4. Offline Actions & Inbuilt Email Queue

`local-lite` includes a durable **Generic Action Outbox** (`client.actions`) for side-effects that should not be lost when offline:

```typescript
import { client } from './sync.config';

// ⚡ 1. Enqueue transactional email offline
const emailAction = await client.actions.sendEmail({
  to: 'customer@example.com',
  subject: 'Order #1042 Confirmed',
  html: '<h1>Thank you for your purchase!</h1>',
  template: 'order_receipt',
  templateData: { orderId: 1042, total: '$49.99' },
  idempotencyKey: 'order_receipt_1042', // Reuses a locally stored action
  ttlMs: 24 * 60 * 60 * 1000,           // Expire if offline for >24 hours
});

// ⚡ 2. Direct email dispatch (Nodemailer SMTP, Resend, SendGrid, Postmark, or HTTP webhook)
import { createEmailHandler } from 'local-lite/email';
import { createNodemailerHandler } from 'local-lite/server';

// Nodemailer transport (server only):
client.actions.registerEmailHandler(createNodemailerHandler({
  transport: { host: 'smtp.example.com', port: 587, auth: { user: '...', pass: '...' } },
  defaultFrom: 'Support <support@mycompany.com>',
}));

// Or HTTP provider (e.g., Resend):
// client.actions.registerEmailHandler(createEmailHandler({ provider: 'resend', apiKey: '...' }));

// HTTP providers can be configured directly in defineSyncConfig.

// ⚡ 3. Enqueue arbitrary asynchronous actions (e.g., push notifications, analytics)
await client.actions.enqueue({
  action: 'push_notification',
  payload: { title: 'New chat message', token: 'fcm-xxx' },
  idempotencyKey: 'chat_msg_99',
});
```

For side effects, enforce idempotency on the receiving server: a crash can
occur after delivery but before local completion is recorded.

---

## Supabase Backend Setup & Schema

To synchronize with Supabase using zero-clock-skew delta queries and `deleted: true` soft deletes, execute the following script in your Supabase project (**Dashboard → SQL Editor**):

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
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Create Synced Table (e.g. 'todos')
CREATE TABLE IF NOT EXISTS public.todos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  completed INTEGER DEFAULT 0,
  deleted BOOLEAN DEFAULT FALSE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Index for high-performance delta sync queries
CREATE INDEX IF NOT EXISTS idx_todos_sync ON public.todos (updated_at);

-- 4. Auto-update updated_at on changes (including soft deletes)
CREATE OR REPLACE TRIGGER trigger_todos_updated_at
BEFORE UPDATE ON public.todos
FOR EACH ROW EXECUTE FUNCTION public.set_sync_updated_at();

-- 5. Enable Supabase Realtime broadcast replication
ALTER PUBLICATION supabase_realtime ADD TABLE public.todos;
```

---

## Convex Backend Setup & Functions

In Convex, create a sync module (e.g., `convex/sync.ts`):

```typescript
// convex/sync.ts
import { mutation, query } from "./_generated/server";
import { v } from "convex/values";

// 1. Push batch mutation from outbox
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
    const now = Date.now();
    for (const op of args.operations) {
      const table = op.tableName;
      const existing = await ctx.db
        .query(table as any)
        .filter((q) => q.eq(q.field("id"), op.rowId))
        .first();

      if (op.operation === "DELETE") {
        if (existing) {
          await ctx.db.patch(existing._id, { deleted: true, updatedAt: now });
        }
      } else {
        const doc = { ...(op.payload || {}), id: op.rowId, deleted: false, updatedAt: now };
        if (existing) {
          await ctx.db.patch(existing._id, doc);
        } else {
          await ctx.db.insert(table as any, doc);
        }
      }
    }
    return true;
  },
});

// 2. Pull deltas query since timestamp cursor
export const pullDeltas = query({
  args: {
    sinceTimestamp: v.number(),
    tables: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const results: any[] = [];
    for (const table of args.tables) {
      const docs = await ctx.db
        .query(table as any)
        .filter((q) => q.gt(q.field("updatedAt"), args.sinceTimestamp))
        .collect();

      for (const d of docs) {
        results.push({ ...d, tableName: table });
      }
    }
    return results;
  },
});
```

---

## Supported SQLite Drivers

`local-lite` is fully driver-agnostic and auto-detects your SQLite instance directly:

| Platform | Recommended Driver | Auto-Detected or Subpath Import |
| :--- | :--- | :--- |
| **Expo (iOS/Android/Web)** | `expo-sqlite` | `database: () => SQLite.openDatabaseAsync('app.db')` |
| **Bare React Native** | `@op-engineering/op-sqlite` | `local-lite/op-sqlite` |
| **Node.js / Electron / Desktop** | `better-sqlite3` | `local-lite/better-sqlite3` |
| **Edge / Server / Turso** | `@libsql/client` (LibSQL) | `local-lite/libsql` |
| **Web Browser / PWAs** | `sql.js` (WebAssembly) | `local-lite/sql-js` |
| **Node.js 24+ (Built-in)** | `node:sqlite` (DatabaseSync) | `local-lite/node-sqlite` |

---

## Architecture

```
[ App UI ]
    │
    ▼
LocalFirstClient ──(Atomic Transaction)──► Local SQLite Table
    │                                             │
    ▼                                             ▼
sync_outbox (Pending queue)                 EventEmitter (UI refresh)
    │
    ▼ (Immediate / Debounced / Network-Aware)
SyncWorker
    │
    ├──► pushChanges() ──► Remote Backend (Supabase / Convex / Firebase / Custom)
    │
    └──◄ fetchChanges() ◄── Remote Deltas (Merged via Conflict Resolver)
```

---

---

## Testing

Run the Vitest test suite:
```bash
npm test
```

## License

MIT

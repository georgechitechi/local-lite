---
id: local-lite-server
title: Self-Hosted Server
sidebar_label: Self-Hosted Server
description: Deploy local-lite-server on Node.js 24+ with SQLite, MySQL, or PostgreSQL for delta sync, RLS lenses, commands, and realtime events.
---

# Self-Hosted Server (`local-lite-server`)

`local-lite-server` is a standalone, self-hostable **Local-First Sync & Command Engine** for **SQLite**, **MySQL**, and **PostgreSQL**. Zero Docker—just Node.js (`>= 24.0.0`) and your SQL database.

::: info Choosing Between `local-lite-server` and `local-lite/server`
- **`local-lite-server`** (this guide) is the batteries-included server package with CLI scaffolding (`init`, `migrate`, `codegen`), real SQL schema generation, Sync Lenses with SQL RLS pushdown, transactional domain commands, projections, outbox workers, SSE/WebSocket realtime, auth endpoints, and a built-in `/admin` dashboard.
- **[`local-lite/server`](./server.md)** is a lightweight subpath inside `local-lite` for embedding custom `createServer`, `createSyncEndpoint`, or `createEmailEndpoint` handlers inside an existing framework (e.g. Expo Router API routes or Express).
:::

---

## System Topology

```mermaid
flowchart LR
  CLIENT["App Client<br/>SelfHostedRemoteAdapter / Generated SDK"]
  subgraph SERVER["local-lite-server (Node.js >= 24)"]
    SYNC["/sync & /sync/lens/:name<br/>Delta Pull · Snapshots · Push"]
    CMD["POST /cmd/:module/:name<br/>Commands · Idempotency · OCC"]
    RT["SSE & WS /ws<br/>Multiplexed Lenses · Presence"]
    AUTH["/auth/* & /<br/>Auth · OAuth · Admin Dashboard"]
  end
  subgraph DB["SQLite / MySQL / PostgreSQL"]
    TABLES["App Tables (schema.ts)"]
    CHG["_server_changes (delta log)"]
    OUT["_server_outbox (events)"]
  end

  CLIENT <-->|"HTTPS JSON / Gzip"| SYNC
  CLIENT <-->|"Command Intents"| CMD
  CLIENT <-->|"Realtime Events"| RT
  SERVER <-->|"SQL Pushdown (rules.ts)"| TABLES
  SERVER <-->|"Cursor Deltas"| CHG
  SERVER <-->|"Background Delivery"| OUT
```

---

## Quick Start

Scaffold a new backend project with `.env`, `src/schema.ts`, `src/rules.ts`, and `src/commands/`:

```bash
npx local-lite-server init my-backend
cd my-backend
npm install
```

Configure `.env` with your database settings (`DB_DIALECT=sqlite|mysql|postgres`), `SERVER_API_KEY`, and `APP_SECRET`, then start the server:

```bash
npm run start
```

The built-in admin dashboard is served at `/` with sign-in at `/login`.

---

## CLI Reference

| Command | Description |
| --- | --- |
| `init [dir] [--force]` | Scaffold a backend project (`.env`, `src/schema.ts`, `src/rules.ts`, `src/commands/`) |
| `start` | Start the HTTP, SSE, and WebSocket server |
| `migrate` | Apply core + `schema.ts` migrations (advisory-locked) |
| `migrate status` | Show core migration status and pending schema changes |
| `migrate diff` | Print SQL statements for pending schema changes |
| `codegen [--out file]` | Generate a typed client SDK (commands, lens pulls, snapshots, SSE) |
| `backup [create\|list\|restore <file>]` | Create, list, or atomically merge sync-aware JSON backups |
| `--version` / `-v` | Print installed `local-lite-server` version |

---

## Core Server Building Blocks

### 1. Schema & Row-Level Security (`schema.ts` & `rules.ts`)

`defineSchema()` generates and evolves real SQLite, MySQL, or PostgreSQL tables (`AUTO_MIGRATE=true` or `npm run migrate`), while `defineRules()` compiles presets into SQL `WHERE` pushdown predicates:

```ts
// src/schema.ts
import { defineSchema } from 'local-lite-server';

export default defineSchema({
  todos: {
    id: { type: 'string', primaryKey: true },
    owner_id: { type: 'string', index: true },
    title: { type: 'string' },
    completed: { type: 'boolean' },
    updated_at: { type: 'number' },
  },
});
```

```ts
// src/rules.ts
import { defineRules } from 'local-lite-server';

export default defineRules({
  todos: {
    read: 'owner', // matches owner_id or user_id automatically; admins bypass
    write: 'owner',
    delete: 'owner',
  },
});
```

Supported rule presets include `'authenticated'`, `'owner'`, `` 'owner:<column>' ``, `'admin'`, and `'none'`, or custom async `(ctx, row) => boolean` predicates.

### 2. Scoped Sync Lenses (`defineLenses`)

Expose declarative, RLS-enforced table slices over `GET /sync/lens/:name`, `GET /sync/lens/:name/events` (SSE), `GET /sync/snapshot/:name` (NDJSON or JSON), and `WS /ws`:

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

### 3. Transactional Domain Commands (`defineCommand`)

Execute server-side business logic in a transaction with structured `CommandRejection` (`409`) errors so client outbox intents roll back cleanly, optional `isolation: 'serializable'` OCC retries, and `ctx.emit()` for reliable background events:

```ts
import { defineCommand, CommandRejection } from 'local-lite-server';

export const completeTodo = defineCommand({
  isolation: 'serializable',
  async handler(ctx, args: { id: string }) {
    const todo = await ctx.db.get('todos', args.id);
    if (!todo) {
      throw new CommandRejection('NOT_FOUND', 'Todo does not exist.');
    }
    const updated = await ctx.db.patch('todos', args.id, { completed: true });
    ctx.emit('todo.completed', { id: args.id, userId: ctx.auth.userId });
    return updated;
  },
});
```

::: warning Idempotency-Key Behavior
`Idempotency-Key` responses are cached **in memory** per command and key. The cache is not shared across server instances or restarts, does not verify arguments or caller identity, and does not block concurrent duplicate requests. Enforce database-level uniqueness or state checks inside your command handler for strict exactly-once guarantees.
:::

### 4. Incremental Projections & Event Outbox

- **`defineProjection` / `defineProjections`:** Maintain materialized summary or analytics tables inside the same command transaction so computed views sync back to clients like standard tables.
- **`createOutboxWorker`:** Drain events written to `_server_outbox` by `ctx.emit(topic, payload)` asynchronously with exponential backoff and `dead_letter` handling.
- **`defineCron` / `defineCrons`:** Schedule recurring server maintenance jobs.

---

## Programmatic Usage (`createApp`)

Pass a single options object to `createApp`:

```ts
import {
  createApp,
  loadSettings,
  createDatabase,
} from 'local-lite-server';
import schema from './schema.js';
import rules from './rules.js';
import lenses from './lenses.js';

const settings = loadSettings(process.env);
const executor = await createDatabase(settings);

const app = createApp({
  settings,
  executor,
  schema,
  rules,
  lenses,
  projectDir: process.cwd(),
});
```

Additional optional properties: `commands`, `broker`, `routes`, `projections`, and `crons`.

---

## Dashboard & Admin Config

Customize the built-in `/admin` dashboard and enforce admin capabilities in `src/dashboard.config.ts` (bundled to `dashboard.config.mjs` in deployment builds):

```ts
import { defineDashboardConfig } from 'local-lite-server';

export default defineDashboardConfig({
  excludedDataBrowserTables: ['audit_logs'],
  excludedDataBrowserColumns: ['*_id'],
  allowDataBrowserCreate: false,
  allowDataBrowserEdit: true,
  allowDataBrowserDelete: true,
  enableBackupImport: true,
  enableBackupDelete: true,
  enableEnvEditor: true,
  enableStorageUpload: true,
});
```

Row creation in the Data Browser is disabled by default (`allowDataBrowserCreate: false`). An invalid config file throws an error at startup rather than silently falling back to defaults.

---

## HTTP & WebSocket Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Database connectivity check |
| `POST /auth/*` | Signup, signin, token refresh, OTP password reset, Google/GitHub OAuth |
| `GET` / `POST /sync` | Table-level delta sync |
| `GET /sync/events?scopeId=<scope>` | Real-time change SSE stream |
| `GET /sync/lens/:name` & `/events` | Scoped Sync Lens delta pull and SSE |
| `GET /sync/snapshot/:name` | Consistent NDJSON (or `?format=json`) lens snapshot |
| `POST /sync/backups/import` | Admin-only transactional JSON backup preview (`?preview=1`) and merge import |
| `GET /cmd`, `POST /cmd/:module/:name` | Discover and execute transactional domain commands |
| `POST /email` | Authenticated email relay (requires SMTP config, bearer auth, and `X-App-Secret`) |
| `WS /ws` | Multiplexed WebSocket (`subscribeLens`, `call`, `presence.join` / `presence.broadcast`, `ping`) |

---
title: CLI, Codegen & Endpoints
description: Complete local-lite-server CLI command reference, typed client SDK codegen, sync-aware JSON backup import, and HTTP/WS endpoints.
---

# CLI, Codegen, Backups & Endpoints

## CLI Reference

Run `npx local-lite-server` with no arguments inside a TTY terminal to launch the interactive action menu, or invoke any command directly:

| Command | Description |
| --- | --- |
| `init [dir] [--force]` | Scaffold a new project (`.env`, `src/schema.ts`, `src/rules.ts`, `src/commands/`) |
| `start` | Start the HTTP, SSE, WebSocket server, workers, and admin dashboard |
| `migrate` | Apply pending core and `schema.ts` migrations (advisory-locked) |
| `migrate status` | Inspect applied core migrations and pending schema change count |
| `migrate diff` | Print exact SQL DDL statements for pending schema changes |
| `codegen [--out file]` | Generate a typed client SDK (`default: src/client.ts`) from schema, commands, and lenses |
| `backup [create\|list\|restore <file>]` | Create, list, or atomically merge sync-aware JSON backups |
| `keys [list\|create <name>\|revoke <id>]` | Manage API keys (`--role admin\|user`) from the terminal |
| `admin:reset <email> <password>` | Create or reset a `super_admin` dashboard account (alias: `admin:create`) |
| `doctor` | Run read-only project configuration and database health checks |
| `upgrade [--no-install]` | Upgrade `local-lite-server`, pull template/infra updates, and verify health |
| `install-skills [--dir p] [--global]` | Install AI agent skills into `.agents/skills` |
| `build:cpanel [outDir]` | Build a standalone esbuild bundle for cPanel / shared hosting (`default: dist/cpanel`) |
| `-v, --version` | Print installed `local-lite-server` version |

## Typed Client SDK Codegen

Generate a zero-dependency TypeScript client typed to your exact `schema.ts`, `commands/`, and `lenses.ts`:

```bash
npx local-lite-server codegen --out ../app/src/generatedClient.ts
```

The generated SDK exposes typed helpers for calling commands, pulling lenses, streaming snapshots, and subscribing to SSE:

```ts
import { createClient, type NotesRow } from './generatedClient';

const api = createClient({
  url: 'https://api.yourdomain.com',
  getToken: () => localStorage.getItem('token'),
});

const { result: notes } = await api.runCommand<NotesRow[]>('notes/list', {});
const unsubscribe = api.subscribeLens('myNotes', {}, (deltas) => {
  console.log('Notes updated:', deltas);
});
```

### Connecting `SelfHostedRemoteAdapter` & SSE

```ts
import { LocalFirstClient } from 'local-lite/core';
import { SelfHostedRemoteAdapter } from 'local-lite/self-hosted';

const remote = new SelfHostedRemoteAdapter({
  url: 'https://api.yourdomain.com/sync',
  token: userJwtOrApiKey,
  tables: ['notes'],
  pollIntervalMs: 5000,
});

const client = new LocalFirstClient({ local: mySqliteAdapter, remote });
await client.initialize();

// Optional SSE listener for immediate pull wakeups
const es = new EventSource(
  `https://api.yourdomain.com/sync/events?token=${encodeURIComponent(token)}&scopeId=${encodeURIComponent(scopeId)}`,
);
es.onmessage = () => void client.syncWorker.pullRemoteChanges().catch(console.error);
```

::: warning SSE `scopeId` & Query-String Tokens
`scopeId` on `/sync/events` is a caller-selected filter, not an authorization check. Query-string `?token=` parameters can appear in reverse-proxy logs—redact or restrict access logs accordingly.
:::

## Sync-Aware JSON Backups & Import

Backups can be created and restored via CLI (`npx local-lite-server backup create|list|restore <file>`) or through the admin HTTP endpoints (`POST /sync/backups/import` and `POST /api/backups/import`).

- **Dry-Run Preview:** Send `?preview=1` to inspect `BackupImportPreview` (`importedRows`, `importedByTable`, `skippedRows`, `skippedReasons`, `skippedDetails`, `skippedTables`, `skippedFields`) before writing anything.
- **Transactional Sync-Aware Merge:** Restores validate every column against `schema.ts`, upsert rows atomically inside a transaction, and append `_server_changes` entries so connected offline clients automatically receive restored data on their next pull.
- **Programmatic Exports:** `prepareBackupImport`, `importBackup`, `handleBackupImportPayload`, `handleJsonBackupImportRequest`, and `BackupImportError` are exported from `'local-lite-server'`.

## Complete HTTP & WebSocket Endpoints Reference

The Node HTTP server enforces a **6,000,000-byte** request body limit (`POST /sync` accepts up to **1,000** operations per batch; `GET /sync?tables=...&since=0&limit=500` pulls paginated deltas).

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Database connectivity check (`{ ok: true, timestamp }`) |
| `POST /auth/signup`, `/signin`, `/refresh` | Public / User | Local user accounts & bearer token rotation (requires `APP_SECRET`, rate-limited 20 req/min per IP) |
| `POST /auth/forgot-password`, `/reset-password` | Public | 6-digit OTP password reset flow (requires `SMTP_*`) |
| `POST /auth/google-token`, `/auth/github-token` | Public | Server-side OAuth code/refresh token exchange |
| `GET` / `POST /login`, `POST /logout` | Public / Session | Admin console login, bootstrap, and session logout |
| `GET` / `POST /sync` | Authenticated | Table-level delta pull (`?tables=&since=&limit=`) & mutation push |
| `GET /sync/events?scopeId=<scope>` | Authenticated | Real-time change SSE stream |
| `GET /sync/lens/:name` | Authenticated | Scoped Sync Lens incremental delta pull |
| `GET /sync/lens/:name/events` | Authenticated | Scoped Sync Lens SSE stream |
| `GET /sync/snapshot/:name` | Authenticated | Consistent NDJSON (or `?format=json`) lens snapshot |
| `POST /sync/backups/import`, `/api/backups/import` | Admin | Transactional JSON backup preview (`?preview=1`), merge import, or saved archive restore (`?file=<filename>`) |
| `GET /cmd` | Authenticated | List registered domain commands |
| `POST /cmd/:module/:name` | Authenticated | Execute a transactional domain command (`Idempotency-Key` supported) |
| `POST /email` | Bearer + `X-App-Secret` | Authenticated SMTP email relay (requires `SMTP_HOST` + `EMAIL_API_SECRET`) |
| `WS /ws` | Header / Query / `auth` frame | Multiplexed WebSocket (lenses, commands, presence, ping) |
| `GET /` & `/api/*` | Admin Session / Key | Dashboard UI and admin APIs (`/stats.json`, `/api/schema`, `/api/rows`, `/api/auth`, `/api/keys`, `/api/changes`, `/api/outbox`, `/api/crons`, `/api/env`, `/api/storage`, `/api/storage/upload`, `/api/storage/file`, `/api/backups`, `/api/endpoints`, `/api/projects`) |

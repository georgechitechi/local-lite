---
name: local-lite-server
description: Set up and use the standalone local-lite-server package for SQLite, MySQL, or PostgreSQL sync, commands, lenses, dashboard, and migrations.
---

# local-lite-server

`local-lite-server` is a standalone Node.js 24+ backend. It is separate from
the framework-neutral `local-lite/server` entry point.

## Setup

```bash
npx local-lite-server init my-server
cd my-server
npm install
# Configure .env, including DB_DIALECT, SERVER_API_KEY, and APP_SECRET.
npm run start
```

`DB_DIALECT` supports `sqlite`, `mysql`, and `postgres`. SQLite uses `DB_PATH`;
MySQL and PostgreSQL require `DB_HOST`, `DB_USER`, and `DB_NAME`. The dashboard
is at `/` and its login is at `/login`.

## Project files and commands

- `src/schema.ts`: default-export a schema using `defineSchema`.
- `src/rules.ts`: default-export rules using `defineRules`; configure rules
  for every table exposed to authenticated users.
- `src/commands/`: transactional domain commands via `defineCommand`.
- `src/lenses.ts`: scoped queries via `defineLens` and `defineLenses`.
- `src/projections.ts`, `src/outbox.ts`, and `src/crons.ts`: optional
  projections, event handlers, and scheduled jobs.
- `src/routes.ts`: optional custom routes.

Use `npx local-lite-server migrate`, `migrate status`, `migrate diff`,
`codegen --out <file>`, `doctor`, `backup`, or `build:cpanel` as needed.
`AUTO_MIGRATE` defaults to enabled.

Schema field types are `string`, `number`, `boolean`, `json`, and `string[]`,
each optionally followed by ` | null`. The server manages `id`, `updated_at`,
and `deleted`. Rule presets are `authenticated`, `owner`, `owner:<column>`,
`admin`, and `none`.

## HTTP API

- `GET /health`; `GET` and `POST /sync`; `GET /sync/events?scopeId=<scope>`.
- `GET /sync/lens/:name`, `GET /sync/lens/:name/events`, and
  `GET /sync/snapshot/:name`.
- `GET /cmd` and `POST /cmd/:module/:name` with `{ "args": {...} }`.
- `POST /auth/*`, `/auth/google-token`, and `/auth/github-token`.
- `WS /ws` for lens subscriptions, command calls, and presence.
- Dashboard APIs use `/api/*`; `/login` and `/logout` manage console sessions.

Commands may provide `Idempotency-Key`. Its in-memory cache is scoped by command
and key, not by user or arguments; it is not durable, shared between instances,
or safe against concurrent duplicate calls. Do not treat it as exactly-once.

Optional multi-project hosting routes requests through `/p/<slug>/...` or the
`X-Project` header. The host exposes `/api/projects`.

Dashboard JSON backup imports use `POST /api/backups/import`; admin API clients
can also use `POST /sync/backups/import`. Add `?preview=1` for a dry run.
Uploaded requests have a 6,000,000-byte limit. Configure capabilities using
`dashboard.config.json` or `src/dashboard.config.ts`; use `enableBackupImport`
to control imports.

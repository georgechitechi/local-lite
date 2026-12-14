---
title: Configuration & Databases
description: Complete environment variable reference, SQLite/MySQL/PostgreSQL setup, SMTP email relay, and multi-instance pub/sub.
---

# Configuration & Databases

`local-lite-server` reads configuration from `.env` (automatically loaded by the CLI when present) or `process.env` via `loadSettings()`.

## Required Environment Variables

| Dialect | Required Variables |
| --- | --- |
| `sqlite` | `SERVER_API_KEY` |
| `mysql` (default) | `DB_HOST`, `DB_USER`, `DB_NAME`, `SERVER_API_KEY` |
| `postgres` | `DB_HOST`, `DB_USER`, `DB_NAME`, `SERVER_API_KEY` |

::: warning Email Relay Requirement
Whenever `SMTP_HOST` is set, **`EMAIL_API_SECRET` is required**. Startup throws an error if `SMTP_HOST` is configured without `EMAIL_API_SECRET`.
:::

## Complete Environment Variable Reference

### Server & Database

| Variable | Default | Description |
| --- | --- | --- |
| `DB_DIALECT` | `mysql` | Database dialect: `sqlite`, `mysql`, or `postgres` |
| `DB_HOST` | `""` | Database host (required for `mysql` / `postgres`) |
| `DB_PORT` | `3306` (mysql) / `5432` (postgres) | Database port |
| `DB_USER` | `""` | Database user |
| `DB_PASSWORD` | `""` | Database password |
| `DB_NAME` | — | Database name (for `sqlite`, fallback if `DB_PATH` is unset) |
| `DB_PATH` | `./data/local-lite.sqlite` | SQLite file path (used when `DB_DIALECT=sqlite`; supports `:memory:`) |
| `DB_SSL` | `false` | Set `true` to enable TLS on MySQL/PostgreSQL connections |
| `DB_POOL_SIZE` | `5` | Connection pool size for MySQL/PostgreSQL |
| `PORT` / `SERVER_PORT` | `3000` | HTTP listen port (also supports Unix socket / named pipe strings) |
| `APP_NAME` | `local-lite-server` | Project/application identifier (used for scoped API key verification) |
| `CORS_ORIGINS` | `*` | Comma-separated list of allowed CORS origins |

### Security, Auth & Dashboard

| Variable | Default | Description |
| --- | --- | --- |
| `SERVER_API_KEY` | *(required)* | Master admin API key (`Authorization: Bearer <key>` or `x-sync-secret`) |
| `APP_SECRET` | *(unset)* | Secret for signing user JWT/tokens. Enables `/auth/*` user accounts when set |
| `EMAIL_API_SECRET` | *(unset)* | Shared secret required by `POST /email` (`X-App-Secret`) when SMTP is enabled |
| `DASHBOARD_ENABLED` | `true` | Set `false` to disable the built-in admin web dashboard |
| `ALLOW_CONSOLE_SIGNUP` | `false` | Set `true` to allow creating the initial console admin via `/login` |
| `GOOGLE_CLIENT_SECRET` | *(unset)* | Enables server-side `POST /auth/google-token` OAuth code/refresh exchange |
| `GITHUB_CLIENT_SECRET` | *(unset)* | Enables server-side `POST /auth/github-token` OAuth code exchange |

### Project Paths, Storage & Scaling

| Variable | Default | Description |
| --- | --- | --- |
| `AUTO_MIGRATE` | `true` | Automatically apply core & schema migrations on startup; set `false` for manual `migrate` |
| `MULTI_INSTANCE` | `false` | Enables DB-native cross-instance realtime pub/sub (no Redis required) |
| `SCHEMA_PATH` | Auto-discovered | Explicit path to schema module (`schema.mjs`, `src/schema.ts`, `schema.ts`) |
| `RULES_PATH` | Auto-discovered | Explicit path to RLS rules module (`rules.mjs`, `src/rules.ts`, `rules.ts`) |
| `LENSES_PATH` | Auto-discovered | Explicit path to lenses module (`lenses.mjs`, `src/lenses.ts`, `lenses.ts`) |
| `PROJECTIONS_PATH` | Auto-discovered | Explicit path to projections module (`projections.mjs`, `src/projections.ts`, `projections.ts`) |
| `ROUTES_PATH` | Auto-discovered | Explicit path to custom routes module (`routes.mjs`, `src/routes.ts`, `routes.ts`) |
| `CRONS_PATH` | Auto-discovered | Explicit path to crons module (`crons.mjs`, `src/crons.ts`, `crons.ts`) |
| `COMMANDS_DIR` | Auto-discovered | Explicit path to commands directory (`commands/`, `src/commands/`) |
| `PROJECTS_DIR` | *(unset)* | Enables [Multi-Project Hosting](./deployment#multi-project-hosting) when set |
| `BACKUP_DIR` | `./backups` | Directory for storing JSON database backups |
| `UPLOAD_DIR` | `./uploads` | Directory for local file storage uploads |

### SMTP Email Relay

| Variable | Default | Description |
| --- | --- | --- |
| `SMTP_HOST` | *(unset)* | SMTP server hostname (enables `POST /email` and `sendMail` helper) |
| `SMTP_PORT` | `465` | SMTP server port |
| `SMTP_SECURE` | `true` if port `465` | Explicit TLS toggle (`true` / `false`) |
| `SMTP_USER` | *(unset)* | SMTP username |
| `SMTP_PASS` | *(unset)* | SMTP password |
| `SMTP_FROM` | `SMTP_USER` or `no-reply@localhost` | Default `From` address |

## Database Dialects

::: code-group

```dotenv [SQLite (Zero-Setup)]
DB_DIALECT=sqlite
DB_PATH=./data/local-lite.sqlite
SERVER_API_KEY=your-strong-master-key
APP_SECRET=your-user-token-signing-secret
```

```dotenv [PostgreSQL]
DB_DIALECT=postgres
DB_HOST=127.0.0.1
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=secret
DB_NAME=myapp
DB_SSL=false
DB_POOL_SIZE=10
SERVER_API_KEY=your-strong-master-key
APP_SECRET=your-user-token-signing-secret
```

```dotenv [MySQL / MariaDB]
DB_DIALECT=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=secret
DB_NAME=myapp
DB_POOL_SIZE=10
SERVER_API_KEY=your-strong-master-key
APP_SECRET=your-user-token-signing-secret
```

:::

## Multi-Instance Scaling (`MULTI_INSTANCE=true`)

When running multiple `local-lite-server` processes behind a load balancer, set `MULTI_INSTANCE=true`:

- **PostgreSQL:** Uses native `LISTEN` / `NOTIFY` channels to broadcast compact sync change notifications across every connected server instance.
- **MySQL / MariaDB:** Tails `_server_changes` incrementally to fan out live updates to SSE and WebSocket subscribers on sibling instances.
- **Cron Locking:** Scheduled jobs use conditional `locked_until` updates inside transactions on `_lls_crons` so only one instance executes each due run.
- **No Redis required.**

## File Auto-Discovery Order

Every optional project module checks its explicit environment variable first, then resolves in order:

1. `<name>.mjs` (bundled production / cPanel artifacts)
2. `src/<name>.ts` (TypeScript development source)
3. `<name>.ts` (root TypeScript fallback)

---
title: Server Overview (dev)
description: Unreleased self-hostable Local-First Sync & Command Engine for SQLite, MySQL, and PostgreSQL on Node.js 24+.
---

::: warning Unreleased Documentation (Next)
You are viewing unreleased `Next` server documentation. For the latest released stable documentation, switch to **[`4.x (Latest)`](/4.x/server/)**.
:::

# `local-lite-server` Overview

`local-lite-server` is a standalone, self-hostable **Local-First Sync & Command Engine** for **SQLite**, **MySQL**, and **PostgreSQL**, powered by `local-lite`. Zero Docker—just Node.js (`>= 24.0.0`) and your SQL database.

## `local-lite-server` vs `local-lite/server`

| Capability | `local-lite-server` (Standalone Package) | `local-lite/server` ([Primitives](./primitives)) |
| --- | --- | --- |
| **Deployment model** | Ready-to-run Node.js server + CLI + Admin UI | Embeddable `Request`/`Response` handlers for your own framework |
| **SQL Schema & Migrations** | Automatic DDL & advisory-locked migrations (`defineSchema`) | Bring your own SQL tables |
| **RLS & Sync Lenses** | SQL `WHERE` pushdown (`defineRules`, `defineLenses`, snapshots) | Custom `authHandler`, `onBeforePush`, `onBeforePull` |
| **Domain Commands & Workers** | `defineCommand`, `defineProjection`, `_server_outbox`, `defineCron` | Custom routes via `createServer` |
| **Realtime Transport** | SSE (`/sync/events`, `/sync/lens/:name/events`) + RFC 6455 `WS /ws` | SSE (`createSyncEventsHandler`) |
| **Admin Dashboard & cPanel** | Built-in web dashboard at `/` + single-bundle `build:cpanel` | None |

## System Topology

```mermaid
flowchart LR
  CLIENT["App Client<br/>SelfHostedRemoteAdapter / Generated SDK"]
  subgraph SERVER["local-lite-server (Node.js >= 24)"]
    SYNC["/sync & /sync/lens/:name<br/>Delta Pull · Snapshots · Push"]
    CMD["POST /cmd/:module/:name<br/>Commands · Idempotency · OCC"]
    RT["SSE & WS /ws<br/>Multiplexed Lenses · Presence"]
    AUTH["/auth/* & /<br/>Auth · OAuth · API Keys · Admin UI"]
  end
  subgraph DB["SQLite / MySQL / PostgreSQL"]
    TABLES["App Tables (schema.ts)"]
    CHG["_server_changes (delta log)"]
    OUT["_server_outbox (events)"]
    CRON["_lls_crons (scheduler locks)"]
  end

  CLIENT <-->|"HTTPS JSON / Gzip"| SYNC
  CLIENT <-->|"Command Intents"| CMD
  CLIENT <-->|"Realtime Events"| RT
  SERVER <-->|"SQL Pushdown (rules.ts)"| TABLES
  SERVER <-->|"Cursor Deltas"| CHG
  SERVER <-->|"Background Delivery"| OUT
  SERVER <-->|"Multi-Instance Locks"| CRON
```

## Quick Start

Scaffold a new project with `.env`, `src/schema.ts`, `src/rules.ts`, and `src/commands/`:

```bash
npx local-lite-server init my-backend
cd my-backend
npm install
```

Edit `.env` with your database dialect (`sqlite`, `mysql`, or `postgres`), `SERVER_API_KEY`, and `APP_SECRET`, then start:

```bash
npm run start
```

The built-in admin dashboard is served at `/` with sign-in at `/login`. Run `npx local-lite-server` with no arguments inside a project directory to open the interactive terminal menu.

### Project Directory Layout

```text
my-backend/
├── .env                    # Environment configuration (loaded automatically by CLI)
├── src/
│   ├── schema.ts           # defineSchema({ ... }) SQL table definitions (required)
│   ├── rules.ts            # defineRules({ ... }) row-level security (optional)
│   ├── lenses.ts           # defineLenses({ ... }) scoped sync slices (optional)
│   ├── projections.ts      # defineProjections({ ... }) materialized views (optional)
│   ├── outbox.ts           # Background handlers for ctx.emit() events (optional)
│   ├── crons.ts            # defineCrons({ ... }) scheduled jobs (optional)
│   ├── routes.ts           # Custom HTTP Request/Response routes (optional)
│   ├── dashboard.config.ts # defineDashboardConfig({ ... }) admin UI rules (optional)
│   └── commands/           # Transactional domain command modules (optional)
├── backups/                # JSON backups (BACKUP_DIR)
└── uploads/                # Uploaded files (UPLOAD_DIR)
```

## Documentation Sections

<div class="ll-card-grid cols-3">
  <a class="ll-card" href="./configuration">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Configuration & Databases</span></div>
      <p class="ll-card-desc">Every environment variable, SQLite/MySQL/Postgres setup, CORS, SMTP, and multi-instance pub/sub.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./schema-rules">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Schema & RLS Rules</span></div>
      <p class="ll-card-desc">Typed defineSchema() tables, advisory-locked migrations, and defineRules() SQL pushdown.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./lenses">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Lenses, Snapshots & WS</span></div>
      <p class="ll-card-desc">Scoped table slices, NDJSON snapshot bootstrap, SSE streams, and the full WS /ws protocol.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./commands">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Commands, Outbox & Crons</span></div>
      <p class="ll-card-desc">defineCommand(), CommandRejection rollbacks, projections, _server_outbox workers, and crons.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./auth-routes">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Auth, Keys & Custom Routes</span></div>
      <p class="ll-card-desc">Token resolution order, user auth, Google/GitHub OAuth, API keys, and custom sync-aware routes.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./cli-endpoints">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">CLI, Codegen & Endpoints</span></div>
      <p class="ll-card-desc">Every CLI command, typed SDK generation, backup import preview, and full HTTP/WS endpoints.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./deployment">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Deployment & Dashboard</span></div>
      <p class="ll-card-desc">Programmatic createApp(), dashboard.config.ts, cPanel bundling, and multi-project hosting.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./primitives">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Server Primitives</span></div>
      <p class="ll-card-desc">Embed framework-neutral local-lite/server Request/Response handlers directly in your routes.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

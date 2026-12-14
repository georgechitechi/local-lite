---
title: Server Overview (dev)
description: Unreleased self-hostable Local-First Sync & Command Engine for SQLite, MySQL, and PostgreSQL on Node.js 24+.
---

::: warning Unreleased Documentation (dev)
You are viewing unreleased `dev` server documentation. For the latest released stable documentation, switch to **[`4.x (Latest)`](/4.x/server/)**.
:::

# `local-lite-server` Overview

`local-lite-server` is a standalone, self-hostable **Local-First Sync & Command Engine** for **SQLite**, **MySQL**, and **PostgreSQL**. Zero Docker—just Node.js (`>= 24.0.0`) and your SQL database.

::: info Choosing Between `local-lite-server` and `local-lite/server`
- **`local-lite-server`** (this section) is the batteries-included server package with CLI scaffolding (`init`, `migrate`, `codegen`), real SQL schema generation, Sync Lenses with SQL RLS pushdown, transactional domain commands, projections, outbox workers, SSE/WebSocket realtime, auth endpoints, and a built-in `/admin` dashboard.
- **[`local-lite/server` Primitives](./primitives)** is a lightweight subpath inside `local-lite` for embedding custom `createServer`, `createSyncEndpoint`, or `createEmailEndpoint` handlers inside an existing framework (such as Expo Router API routes or Express).
:::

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

## Server Subsections

<div class="ll-card-grid cols-3">
  <a class="ll-card" href="./schema-rules">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Schema & RLS Rules</span></div>
      <p class="ll-card-desc">Define real SQL tables with defineSchema() and SQL pushdown row-level security with defineRules().</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./lenses">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Sync Lenses & Snapshots</span></div>
      <p class="ll-card-desc">Declarative, scoped table slices streamed over SSE, NDJSON snapshots, and WS /ws.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./commands">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Commands & Projections</span></div>
      <p class="ll-card-desc">Transactional domain commands, CommandRejection rollbacks, projections, outbox workers, and crons.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./cli-endpoints">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">CLI & Endpoints</span></div>
      <p class="ll-card-desc">CLI commands (init, migrate, codegen, backup) and HTTP, SSE, and WebSocket endpoints.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./dashboard">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">createApp & Dashboard</span></div>
      <p class="ll-card-desc">Programmatic createApp() embedding and src/dashboard.config.ts security controls.</p>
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

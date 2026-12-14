---
title: Documentation Overview (dev)
description: Unreleased next documentation for Local Lite's offline SQLite client, reactive UI hooks, and self-hosted sync server.
---

::: warning Unreleased Documentation (Next)
You are viewing unreleased `Next` documentation. For the latest released stable documentation, switch to **[`4.x (Latest)`](/4.x/)**.
:::

# Local Lite Documentation

Welcome to **`local-lite`**, a lightweight, vendor-agnostic **local-first synchronization engine** for React Native, Expo, Web, and Node.js applications.

::: tip Client SDK vs Self-Hosted Server
The ecosystem is split into two focused packages:
- **`local-lite` (`v4.1`)** — Offline-first client engine, local SQLite drivers, reactive React/Vue/Svelte/Solid hooks, OAuth/local auth, FTS5 search, blob storage, backups, and embeddable `local-lite/server` route handlers.
- **[`local-lite-server`](./server/) (`v0.3`)** — Standalone, batteries-included Node.js sync & command server for SQLite, MySQL, and PostgreSQL with RLS lenses, snapshots, SSE, WebSockets, and an admin dashboard.
:::

## Start Here

<div class="ll-card-grid">
  <a class="ll-card" href="./getting-started">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Getting Started</span><span class="ll-card-badge">5 min</span></div>
      <p class="ll-card-desc">Install local-lite for Expo, Node 24, Electron, or Web and build your first reactive offline-first screen.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./architecture">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Architecture & Concepts</span><span class="ll-card-badge">Core</span></div>
      <p class="ll-card-desc">Understand the Transactional Outbox pattern, SyncWorker push/pull loops, and echo-loop prevention.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/configuration">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Configuration Reference</span></div>
      <p class="ll-card-desc">Configure defineSyncConfig(), syncScope user isolation, ordered schema migrations, shapes, and retry backoff.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./upgrade-guide">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Upgrade Guide (v3 → v4)</span><span class="ll-card-badge">v4.0+</span></div>
      <p class="ll-card-desc">Clean migration checklist covering removed aliases, consolidated backup/storage APIs, and v4.1 additions.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

## Client & Built-In Capabilities

<div class="ll-card-grid cols-3">
  <a class="ll-card" href="./api/client">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Client API & Query Builder</span></div>
      <p class="ll-card-desc">Atomic CRUD, batching, ACID transactions, fluent SQL QueryBuilder, aggregations, and outbox telemetry.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/react-hooks">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Reactive UI Hooks</span><span class="ll-card-badge">React / UI</span></div>
      <p class="ll-card-desc">useLiveQuery, useLiveRow, O(1) useLiveField scalar subscriptions, useSyncStatus, and SyncInspector.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./kv-store">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Key-Value & Secrets Store</span></div>
      <p class="ll-card-desc">Typed preferences with TTL expiration and optional AES-256-GCM + PBKDF2 zero-knowledge secrets.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./search">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Instant Full-Text Search</span><span class="ll-card-badge">FTS5</span></div>
      <p class="ll-card-desc">Prefix matching, BM25 relevance ranking, highlighted snippets, and debounced useSearch() queries.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./storage">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Offline Media & Blob Storage</span></div>
      <p class="ll-card-desc">Decoupled file drivers with SHA-256 metadata and uploaders for Supabase, Convex, Firebase, and Self-Hosted.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./scheduler">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Offline Job Scheduler</span></div>
      <p class="ll-card-desc">Persistent background jobs surviving app restarts with cron expressions and execution telemetry.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./actions-email">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Action Outbox & Email Queue</span></div>
      <p class="ll-card-desc">Offline transactional emails, React Email JSX rendering, concurrency pools, rate limits, and idempotency keys.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/payments">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Payments Integration</span></div>
      <p class="ll-card-desc">Server webhook handlers, idempotent fulfillment claims, and Stripe / mobile payment adapters.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

## Adapters & Self-Hosted Sync

<div class="ll-card-grid">
  <a class="ll-card" href="./server/">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Self-Hosted Server (local-lite-server)</span><span class="ll-card-badge">Recommended</span></div>
      <p class="ll-card-desc">Full Node.js 24+ sync & command server with SQLite/MySQL/Postgres, RLS lenses, snapshots, WebSockets, and /admin dashboard.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./server/primitives">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Server Primitives (local-lite/server)</span></div>
      <p class="ll-card-desc">Embeddable Request/Response handlers, createSyncEndpoint, and createEmailEndpoint for custom frameworks.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/adapters-local">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Local SQLite Adapters</span></div>
      <p class="ll-card-desc">Drivers for Expo SQLite, Node 24 built-in node:sqlite, Better-SQLite3, OP-SQLite, LibSQL, and SQLite WASM.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/adapters-remote">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Remote Backend Adapters</span></div>
      <p class="ll-card-desc">Connect to Self-Hosted servers, Supabase, Convex, Firebase Firestore, PostgreSQL, or in-memory test doubles.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./conflict-resolution">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Conflict Resolution & Field Merge</span></div>
      <p class="ll-card-desc">3-way field merge (createFieldMergeResolver), Last-Write-Wins (LWW) with clock healing, and manual conflict queues.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./support-matrix">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Support Matrix</span></div>
      <p class="ll-card-desc">Verified Node.js, Expo, browser, SQLite driver, framework, and local-lite-server compatibility.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

## Auth, Backups & Production Trust

<div class="ll-card-grid cols-3">
  <a class="ll-card" href="./auth">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Authentication & OAuth PKCE</span></div>
      <p class="ll-card-desc">Zero-backend PKCE for Google, Microsoft, GitHub, and Apple plus built-in local email/password + OTP auth.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./session">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Offline Sessions</span></div>
      <p class="ll-card-desc">Signed offline session persistence, token refresh hooks, and secure adapter bindings.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./api/keys">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">API Keys & Signed Tokens</span></div>
      <p class="ll-card-desc">Checksummed Stripe-style API keys, HMAC-SHA256 signed tokens, and local SQLite key management.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./backups">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Encrypted Cloud Backups</span></div>
      <p class="ll-card-desc">AES-256-GCM zero-knowledge snapshots backed up to Google Drive, OneDrive, or universal binary exports.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./maintenance-portability">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Maintenance & Portability</span></div>
      <p class="ll-card-desc">Storage telemetry, outbox pruning, VACUUM, WAL checkpoints, integrity checks, and CSV/JSON export.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./benchmarks">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Benchmarks & Comparison</span><span class="ll-card-badge">67 Benches</span></div>
      <p class="ll-card-desc">Real on-disk WAL SQLite benchmark results and an objective comparison across local-first sync engines.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./sync-guarantees">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Sync Guarantees</span></div>
      <p class="ll-card-desc">Explicit delivery, durability, convergence, and outbox-ordering contracts under failure.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./security-boundaries">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Security Boundaries</span></div>
      <p class="ll-card-desc">Client vs server trust boundaries, RLS pushdown, key handling, and constant-time secret verification.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
  <a class="ll-card" href="./production-recipes">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Production Recipes</span></div>
      <p class="ll-card-desc">Diagnosing stuck clients, manual conflict repair, safe shape pruning, and encrypted disaster recovery.</p>
    </div>
    <span class="ll-card-link">Read guide →</span>
  </a>
</div>

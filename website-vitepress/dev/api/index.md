---
title: API Reference (dev)
description: Unreleased API reference for local-lite subpaths, configuration, LocalFirstClient, React hooks, adapters, API keys, and payments.
---

::: warning Unreleased Documentation (dev)
You are viewing unreleased `dev` documentation. For the latest released stable API reference, switch to **[`4.x (Latest)`](/4.x/api/)**.
:::

# API Reference

`local-lite` exposes tree-shakeable, optional-peer-safe subpath entry points across core client operations, framework hooks, drivers, auth, and server utilities.

## Key Subpath Entry Points

| Subpath | Purpose |
| --- | --- |
| `local-lite` | `LocalFirstClient`, `createFieldMergeResolver`, `generateUUID`, outbox/sync types |
| `local-lite/config` | `defineSyncConfig()`, `createSyncClient()` |
| `local-lite/react` | `useLiveQuery`, `useLiveRow`, `useLiveField`, `useSyncStatus`, `useMutations`, auth/backup hooks |
| `local-lite/devtools` | `<SyncInspector />` and `<BenchmarkModal />` debugging overlays |
| `local-lite/server` | `createServer`, `defineServerConfig`, `createSyncEndpoint`, `createEmailEndpoint` |
| `local-lite/auth` & `auth/local` | PKCE OAuth clients + local SQLite `LocalAuthEngine` |
| `local-lite/backups` | `backupDatabase()`, `restoreDatabase()`, Google Drive & OneDrive clients |
| `local-lite/payments` | Payment registry, Stripe/Paystack/custom adapters, webhook server handlers |
| `local-lite/expo-sqlite`, `node-sqlite`, ... | Direct standalone local SQLite & remote adapter classes |

## API Sections

<div class="ll-card-grid cols-3">
  <a class="ll-card" href="./client">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Client API</span></div>
      <p class="ll-card-desc">CRUD, atomic batches, ACID transactions, fluent SQL QueryBuilder, aggregations, and telemetry.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./configuration">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Configuration</span></div>
      <p class="ll-card-desc">Full LocalLiteConfig options for tables, schemaMigrations, shapes, retries, and syncScope.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./react-hooks">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">React Hooks</span></div>
      <p class="ll-card-desc">Reactive live queries, scalar useLiveField, useMutations, useSyncStatus, and maintenance hooks.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./adapters-local">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Local Adapters</span></div>
      <p class="ll-card-desc">Expo SQLite, Node 24 node:sqlite, Better-SQLite3, OP-SQLite, LibSQL, and SQLite WASM.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./adapters-remote">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Remote Adapters</span></div>
      <p class="ll-card-desc">Self-Hosted, Supabase, Convex, Firebase Firestore, Postgres, and custom RemoteDBAdapter.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./keys">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">API Keys & Tokens</span></div>
      <p class="ll-card-desc">Checksummed API keys, HMAC-SHA256 signed tokens, and local SQLite key management.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./payments">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Payments API</span></div>
      <p class="ll-card-desc">Payment provider adapters, registry, and idempotent server webhook fulfillment handlers.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
</div>

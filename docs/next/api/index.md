---
title: API Reference (dev)
description: Unreleased API reference covering all 40 local-lite subpath entry points, client APIs, core subsystems, framework bindings, adapters, and utilities.
---

::: warning Unreleased Documentation (Next)
You are viewing unreleased `Next` API documentation. For the latest released stable API reference, switch to **[`4.x (Latest)`](/4.x/api/)**.
:::

# API Reference

`local-lite` ships **40 tree-shakeable subpath entry points**. Provider-specific libraries (`react`, `expo-sqlite`, `better-sqlite3`, `@supabase/supabase-js`, `firebase`, `nodemailer`, etc.) are optional peer dependencies—unused subpaths never enter your bundle.

## Complete Subpath Entry Points Map

### Core, Config & Schema
| Subpath | Key Exports | Docs |
| --- | --- | --- |
| `local-lite` | `LocalFirstClient`, `createFieldMergeResolver`, `generateUUID`, schema & portability helpers | [Client API](./client) |
| `local-lite/core` | Provider-independent engine, `FieldEncryptor`, `AuditManager`, `SyncShapeManager`, `ConflictQueueManager`, `CommandOutbox`, `TabCoordinator`, `subscribeLiveQuery` / `Row` / `Field` | [Core Subsystems](./core-subsystems) |
| `local-lite/config` | `defineSyncConfig()`, `createSyncClient()`, auto-resolving local & remote adapters | [Configuration](./configuration) |
| `local-lite/schema` | `defineTypedSchema()`, `InferSchema`, `generateSchemaIndexes()`, `ensureSchemaIndexes()` | [Schema & Migrations](./schema) |
| `local-lite/schema/migrations` | `buildSqlTargetSchema()`, `generateSqlDiff()`, `generateSqlMigration()`, `mapFieldTypeToSql()` | [Schema & Migrations](./schema) |

### UI Bindings & Devtools
| Subpath | Key Exports | Docs |
| --- | --- | --- |
| `local-lite/react` | `useLiveQuery`, `useLiveQueries`, `useLiveRow`, `useLiveField`, `useLiveInfiniteQuery`, `useMutations`, `useSyncStatus`, `useDatabaseMaintenance`, auth/backup/KV/search/session hooks | [React Hooks](./react-hooks) |
| `local-lite/vue` | `useLiveQuery()`, `useSyncStatus()` (Vue 3 composables) | [Vue, Svelte, Solid & Devtools](./frameworks) |
| `local-lite/svelte` | `liveQuery()`, `syncStatusStore()` (Svelte `Readable` stores) | [Vue, Svelte, Solid & Devtools](./frameworks) |
| `local-lite/solid` | `createLiveQuery()`, `createSyncStatus()` (SolidJS signals) | [Vue, Svelte, Solid & Devtools](./frameworks) |
| `local-lite/devtools` | `<SyncInspector />`, `<BenchmarkModal />` | [Vue, Svelte, Solid & Devtools](./frameworks) |

### Local SQLite Adapters
| Subpath | Adapter Class | Docs |
| --- | --- | --- |
| `local-lite/expo-sqlite` | `ExpoSQLiteAdapter` | [Local Adapters](./adapters-local) |
| `local-lite/op-sqlite` | `OpSQLiteAdapter` | [Local Adapters](./adapters-local) |
| `local-lite/better-sqlite3` | `BetterSQLite3Adapter` | [Local Adapters](./adapters-local) |
| `local-lite/node-sqlite` | `NodeSQLiteAdapter` (Node 24+ built-in) | [Local Adapters](./adapters-local) |
| `local-lite/libsql` | `LibSQLAdapter` | [Local Adapters](./adapters-local) |
| `local-lite/sqlite-wasm` | `SqliteWasmAdapter` (Browser OPFS) | [Local Adapters](./adapters-local) |
| `local-lite/sql-js` | `SqlJsAdapter` | [Local Adapters](./adapters-local) |

### Remote Sync Adapters
| Subpath | Adapter Class | Docs |
| --- | --- | --- |
| `local-lite/self-hosted` | `SelfHostedRemoteAdapter` | [Remote Adapters](./adapters-remote) |
| `local-lite/supabase` | `SupabaseRemoteAdapter` | [Remote Adapters](./adapters-remote) |
| `local-lite/convex` | `ConvexRemoteAdapter` | [Remote Adapters](./adapters-remote) |
| `local-lite/firebase` | `FirestoreRemoteAdapter` | [Remote Adapters](./adapters-remote) |
| `local-lite/postgres` | `PostgresRemoteAdapter` | [Remote Adapters](./adapters-remote) |

### Auth, Storage, Features & Server Primitives
| Subpath | Key Exports | Docs |
| --- | --- | --- |
| `local-lite/auth` | `GoogleAuthClient`, `MicrosoftAuthClient`, `GitHubAuthClient`, `AppleAuthClient`, `UnifiedAuthManager`, `resolveUnifiedUserId` | [Authentication](../auth) |
| `local-lite/auth/local` | `LocalAuthEngine`, PBKDF2-SHA256 local SQLite auth | [Authentication](../auth) |
| `local-lite/kv-store` | `KVStore` (`client.kvStore`, TTL & AES-256-GCM secrets) | [KV Store](../kv-store) |
| `local-lite/search` | `SearchStore` (`client.search`, SQLite FTS5 + BM25) | [Full-Text Search](../search) |
| `local-lite/storage` | `BlobStorageManager`, `ExpoFileDriver`, `NodeFileDriver`, `MemoryFileDriver`, cloud uploaders | [Blob Storage](../storage) |
| `local-lite/scheduler` | `JobScheduler` (`client.scheduler`, offline cron) | [Job Scheduler](../scheduler) |
| `local-lite/actions` | `ActionOutbox` (`client.actions`, `defineAction`, concurrency/rate limits) | [Actions & Email](../actions-email) |
| `local-lite/email` | `createHttpEmailHandler`, Nodemailer & DevMailbox dispatchers | [Actions & Email](../actions-email) |
| `local-lite/backups` | `backupDatabase()`, `restoreDatabase()`, `GoogleDriveBackupClient`, `OneDriveBackupClient` | [Cloud Backups](../backups) |
| `local-lite/keys` | `generateApiKey`, `verifyApiKey`, `createSignedToken`, `verifySignedToken`, `ApiKeyManager` | [API Keys & Tokens](./keys) |
| `local-lite/payments` | `createStripeCheckoutAdapter`, `createPaystackAdapter`, `createManualPaymentAdapter`, `createPaymentAdapter` | [Payments API](./payments) |
| `local-lite/payments/server` | `createPaymentServerHandler`, `createSqlPaymentStore` | [Payments API](./payments) |
| `local-lite/server` | `createServer`, `defineServerConfig`, `createSyncEndpoint`, `createEmailEndpoint`, `SQLiteServerSyncStorage`, `SqlServerSyncStorage` | [Server Primitives](../server/primitives) |
| `local-lite/presence` | `PresenceChannel`, `createBroadcastPresenceTransport` | [Ephemeral Presence](./presence) |
| `local-lite/testing` | `createTestClient()`, `TestClientHandle` | [Testing & UUID](./testing-utils) |
| `local-lite/uuid` | `generateUUID()`, `uuidv5()` | [Testing & UUID](./testing-utils) |
| `local-lite/portability` | `exportTablesToJson`, `importTablesFromJson`, `exportTableToCsv`, `importTableFromCsv`, `parseCsv` | [Maintenance & Portability](../maintenance-portability) |
| `local-lite/maintenance` | `DatabaseMaintenance` (`vacuum`, `checkpoint`, `pruneOutbox`, `getStorageStats`) | [Maintenance](../maintenance-portability) |

## API Reference Sections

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
  <a class="ll-card" href="./core-subsystems">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Core Subsystems</span></div>
      <p class="ll-card-desc">FieldEncryptor, AuditManager, SyncShapes, ConflictQueue, CommandOutbox, TabCoordinator, and EventEmitter.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
  <a class="ll-card" href="./schema">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Schema & Migrations</span></div>
      <p class="ll-card-desc">defineTypedSchema(), index generators, and dialect-aware SQL migration diffing.</p>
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
  <a class="ll-card" href="./frameworks">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Vue, Svelte, Solid & Devtools</span></div>
      <p class="ll-card-desc">Zero-bundle framework bindings plus SyncInspector and BenchmarkModal devtools.</p>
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
  <a class="ll-card" href="./presence">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Ephemeral Presence</span></div>
      <p class="ll-card-desc">BroadcastChannel and custom WebSocket presence rooms for cursors and typing indicators.</p>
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
  <a class="ll-card" href="./testing-utils">
    <div>
      <div class="ll-card-head"><span class="ll-card-title">Testing & UUID</span></div>
      <p class="ll-card-desc">createTestClient() offline test harness and RFC 4122 UUID v4/v5 generators.</p>
    </div>
    <span class="ll-card-link">Read reference →</span>
  </a>
</div>

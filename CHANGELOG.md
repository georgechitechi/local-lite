# Changelog

All notable changes to `local-lite` are documented in this file.

## [Unreleased]

### Breaking Changes

- `local-lite-server` now accepts a single options object in `createApp`.
  Pass `settings`, `executor`, and `schema` as named properties; pass optional
  `commands`, `rules`, `broker`, `routes`, `lenses`, `projections`, `crons`,
  and `projectDir` as needed instead of positional arguments.

- `SelfHostedRemoteAdapter.createStorageUploader()` rejects the old
  `defaultBucket` option. Use `bucket`. The standalone
  `createSelfHostedStorage()` factory still accepts `defaultBucket`.
- `local-lite-server` dashboard configuration rejects `allowBackupImport`.
  Use `enableBackupImport`.
- `local-lite-server` no longer loads JSON dashboard configuration. Move
  settings to `src/dashboard.config.ts` and remove `dashboard.config.json`;
  cPanel builds bundle the TypeScript config as `dashboard.config.mjs`.

## [4.0.0] - 2026-12-05

### Breaking Changes

#### 1. Removed duplicate API aliases
- `SyncShape.maxAgeMs` → use `maxAge` (accepts `'90d'`/`'12h'`/`'2w'`/`'1y'` or ms).
- `uuidv4` (`local-lite/uuid`) → use `generateUUID` (or `uuidv5`).
- `client.getAllTableNames()` → use `client.getTables()`.
- `CloudBackupClient.deleteBackup()` → use `client.delete()`.
- `ExpoFileDriver.getUri()` → use `driver.resolveUri()`.
- `SupabaseAdapter`, `FirestoreAdapter`, `SupabaseAdapterOptions`, and
  `FirestoreAdapterOptions` → use the corresponding `SupabaseRemoteAdapter`
  and `FirestoreRemoteAdapter` classes and option types.
- Local authentication uses PBKDF2-SHA256; PBKDF2-SHA512 credentials and
  automatic migration of legacy hashes are not supported.

#### 2. Consolidated backup and storage APIs
- Use `backupDatabase()` and `restoreDatabase()`; the overlapping `createDatabaseBackup()`, `restoreDatabaseBackup()`, `performBackup()`, and `performRestore()` functions were removed.
- `CloudBackupClient.backup()` and `.restore()` are required. React backup hooks no longer contain fallback implementations.
- Use only `useCloudBackup()` from `local-lite/react`; provider-specific backup hook wrappers were removed. The hook returns `delete()`.
- Use only `createSelfHostedStorage()` for self-hosted storage.
- Rename-only email and OAuth type aliases were removed; use the canonical shared types.
- Generic storage options no longer accept `uploadMutation` or arbitrary
  provider-specific fields. Configure a provider-specific uploader explicitly.

#### 3. Modernized local SQLite adapters & storage endpoint
- `ExpoSQLiteAdapter`: Dropped legacy `closeSync` fallback; requires modern Expo SQLite (`runAsync` / `closeAsync`).
- `LibSQLAdapter`: Requires `client.transaction('write')` (dropped raw-SQL `BEGIN IMMEDIATE` fallback).
- `OpSQLiteAdapter`: Targets modern `@op-engineering/op-sqlite` (`rows: any[]` + `executeAsync`); dropped legacy WebSQL `rows._array` / `rows.item(i)` shims.
- `createStorageEndpoint()`: Removed legacy `allowUntrackedFiles` option; metadata records are always required.

### Added
- Optional `select?: string[]` column projection on `findById()` and `findByIds()` (`LocalFirstClient` and `TransactionalClient`), plus single-column reads in `subscribeLiveField()` and `useLiveField()` to avoid unnecessary `SELECT *` hydration on scalar subscriptions.

### Internal Architecture Cleanups
- Extracted shared `AsyncWriteQueue` (`src/adapters/local/queue.ts`) used across `ExpoSQLiteAdapter`, `SyncSQLiteAdapterBase` (`NodeSQLiteAdapter` + `BetterSQLite3Adapter`), `OpSQLiteAdapter`, and `SqliteWasmAdapter`.
- Added universal pure-`Uint8Array` `base64Encode` / `base64Decode` in `src/utils/crypto.ts`, eliminating duplicated `Buffer`/`btoa`/`atob` shims across `field-encryption.ts`, `storage/expo.ts`, and `auth/apple.ts`.
- Fixed `useSyncStatus()` stale `pendingRecords` in `src/react/status.ts` (clears immediately when `pendingCount === 0` and refreshes on `sync_outbox` / `sync:push`).

## [3.4.0] - 2026-12-05

### Added
- **Built-In Client Capabilities (Zero-Boilerplate Config):**
  - `multiTab?: boolean | MultiTabConfig` on `LocalFirstClientConfig` (auto-enabled in browsers with `BroadcastChannel`, disabled in Node/React Native) with `client.startSync()`, `client.stopSync()`, and `client.isSyncLeader`.
  - `shapes?: SyncShape[]` (supporting human-readable `maxAge: '90d'` / `'12h'` / `'2w'` / `'1y'` + `maxRows` + `{ dryRun: true }`) auto-wired into `SyncWorker` pull filtering and throttled local-only pruning.
  - `conflictResolver: 'manual'` auto-wired to `client.conflicts` (`ConflictQueueManager`).
  - `audit?: boolean | AuditConfig` auto-recording `INSERT`/`UPDATE`/`DELETE` diffs via `client.audit`, `sqlCipherKey?: string` applied before storage init, and `client.presence(room)` auto-disposed on `client.close()`.
  - `client.getDiagnostics()` redacted support-bundle snapshot (connection state, outbox backlog & `oldestPendingAgeMs`, pending conflicts, checkpoint, metrics — zero row payloads or secrets).
  - `LocalLiteConfig` (`createSyncClient`) now extends `Omit<LocalFirstClientConfig, 'local' | 'remote'>` and forwards every client option automatically.
- **Fine-Grained O(1) Reactivity & Structural Sharing:**
  - `EventEmitter.onRow()` and `EventEmitter.onField()` for O(1) row/column notifications.
  - `reconcileRows()` structural sharing in `subscribeLiveQuery()`, `useLiveQuery()`, and `useLiveQueries()` so unchanged rows preserve exact object references.
  - `subscribeLiveRow()`, `subscribeLiveField()`, and React `useLiveField()` with a 0-SQL event-payload fast path on field updates.
- **Gzip Sync Compression:** Zero-dependency `CompressionStream('gzip')` support on `SelfHostedRemoteAdapter` (`compress: true`, ~84% wire savings) and automatic `Content-Encoding: gzip` decoding with streaming `maxRequestBytes` zip-bomb protection in `createSyncEndpoint()`.
- **Slow-Query Observability:** Optional `slowQueryThresholdMs` and `onSlowQuery` hooks on `LocalFirstClientConfig` (plus `'query:slow'` events).
- **Production & Trust Docs + Chaos Suite:** Added `docs/sync-guarantees.md`, `docs/security-boundaries.md`, `docs/support-matrix.md`, `docs/production-recipes.md`, `SECURITY.md`, `npm run test:security`, tarball/unpacked size budgets in `test:package`, and seeded 3-device chaos invariant tests (`tests/sync-chaos-invariants.test.ts`).
- **Real-World Benchmark Suite & Market Comparison:** 12-suite (67-benchmark) on-disk WAL SQLite benchmark harness (`npm run bench` / `bench:quick` / `bench:heavy`), published results in `docs/benchmarks.md`, and ecosystem comparison in `docs/comparison.md`.

### Performance
- **Cold-start SQLite warm-up:** `SchemaManager.warmKnownTables()` reads `sqlite_master` once at boot and batches missing `CREATE TABLE IF NOT EXISTS` statements in a single transaction.
- **`ExpoSQLiteAdapter` & `BetterSQLite3Adapter` polish:** Shared `isReadQuery()` (fixing `WITH ... SELECT` CTE read fast path), idle-queue fast path, `withExclusiveTransactionAsync` preference on Expo SDK 51+, and shared 250-entry LRU statement cache (`SyncSQLiteAdapterBase`).
- **SQL pushdown in `SyncShapeManager.pruneTable()`:** Uses direct `OFFSET` / 2-column `(pk, ts)` projection queries when no JS `where` predicate is set, avoiding full-table JS row hydration.
- **44x faster FTS5 `rebuildIndex()`** via single-transaction batching and `SearchStore.insertRow()`.
- **22x faster two-device incremental sync** by fixing `MemoryServerSyncStorage.getDeltas()` cursor-vs-timestamp filtering with O(log N) binary search.
- **15x faster reactive delta sync** via microtask coalescing and shared-query deduplication in `subscribeLiveQuery()`.
- **2.5x faster `insertMany()` & +67% faster `applyDeltasLocally()`** via multi-row `TableManager.applyBulkInserts()`, compiled SQL template caching, `NodeSQLiteAdapter` idle-queue fast path + 250-entry LRU statement cache, and `idx_sync_outbox_ts` index.

### Fixed & Hardened
- **LWW Stale-Client Convergence Healing:** `SQLiteServerSyncStorage` and `MemoryServerSyncStorage` now re-emit the winning server record with a fresh cursor when rejecting a stale/slow-clock client write via LWW so the losing client heals on its next pull instead of diverging.
- **PostgreSQL Adapter (`PostgresRemoteAdapter`):** Qualified target-table `updated_at` in `ON CONFLICT DO UPDATE ... WHERE` (fixes ambiguous column SQLSTATE `42702`) and switched `fetchChanges()` to `LIMIT pageSize + 1`.
- **Payments (`createPaymentServerHandler` & `createSqlPaymentStore`):** Added atomic `claimFinal()` + in-process callback guard to prevent duplicate webhook double-fulfillment, fixed MySQL `CREATE UNIQUE INDEX` DDL, and cleared rejected `ensureSchema()` promises.
- **Security:** Constant-time `timingSafeEqual` for sync & email secrets, bounded PBKDF2 iteration cap (`MAX_PBKDF2_ITERATIONS = 2_000_000`) in `decryptBackupData()`, required `scopeId` by default in `createSyncEventsHandler()`, atomic OTP attempt increment in `SQLiteServerAuthStorage`, and raw-byte POST size checks before `JSON.parse()`.
- **Single Runtime Dependency:** Implemented RFC 4122 `uuidv5` natively in `src/utils/uuid.ts` using `@noble/hashes`, removing the `uuid` npm dependency.

### Breaking Changes

#### 1. Removed deprecated `EventEmitter.enableCrossTab()`

- `EventEmitter.enableCrossTab()` and the 3rd `options?: { skipBroadcast?: boolean }` parameter on `EventEmitter.emit()` have been removed.
- **Migration:** Multi-tab browser coordination is now built into `LocalFirstClient` via `multiTab` (auto-enabled in browsers with `BroadcastChannel`; call `client.startSync()` / `client.stopSync()`, or instantiate `TabCoordinator` from `'local-lite/core'` directly).

#### 2. `createSyncEventsHandler()` requires `?scopeId=` by default

- SSE requests without a `?scopeId=` query parameter now return HTTP `400` instead of subscribing to a global cross-tenant stream.
- **Migration:** Pass `?scopeId=<id>` from SSE clients, or explicitly opt in with `createSyncEventsHandler({ allowGlobalStream: true })` for single-tenant servers.

## [3.3.0] - 2026-11-22

### Breaking Changes

#### 1. Removed `config` re-export from root `local-lite` entry

- `src/index.ts` no longer re-exports `./config/index.js`, so importing from `'local-lite'` does not pull in config resolvers, adapter classes, or `local-lite/email`.
- Import `createSyncClient`, `defineSyncConfig`, `resolveLocalAdapter`, `resolveRemoteAdapter`, `LocalLiteConfig`, `SupabaseConfigOptions`, `ConvexConfigOptions`, and `LocalAuthEngineOptions` from `'local-lite/config'` instead.

### Changed
- **DevTools Tree Shaking (`local-lite/devtools`):** Replaced top-level `require('react-native')`, `require('react-native-safe-area-context')`, and `StyleSheet.create()` calls in `src/devtools/shared.ts`, `BenchmarkModal.tsx`, and `SyncInspector.tsx` with lazy getters so importing `local-lite/devtools` has no top-level React Native side effects.

## [3.2.2] - 2026-11-22

### Fixed
- **React Hook Test Isolation (`tests/react-hooks-coverage.test.ts`):** Reset Vitest's module cache (`vi.resetModules()`) and dynamically import `src/react/index.js` after `vi.mock('react', ...)` so hook tests do not fail with `Cannot read properties of null (reading 'useState')` under `isolate: false`.

### Changed
- **CI & Docs:**
  - Re-enabled `macos-latest` in `.github/workflows/ci.yml` (`ubuntu-latest`, `windows-latest`, `macos-latest` on Node 24).
  - Removed obsolete release workflow entries from `docs/_sidebar.md`.

## [3.2.1] - 2026-11-22

### Fixed
- **Scoped Sync Safety (`SupabaseRemoteAdapter`):** Removed the unscoped fallback retry on PostgreSQL `42703` (undefined scope column) in `fetchChanges()` so missing scope columns fail explicitly rather than returning unscoped rows.
- **Malformed JSON Resilience:** Guarded `JSON.parse` in `OutboxStore` (`src/core/outbox-store.ts`) and in `createPaystackAdapter` / `createStripeCheckoutAdapter` webhook handlers (`src/payments/adapters.ts`).
- **GitHub Auth Email Handling (`GitHubAuthClient`):** Stopped synthesizing `@users.noreply.github.com` addresses or marking missing emails as `emailVerified: true` when GitHub returns no email.
- **Scheduler Reliability:**
  - `parseScheduleToIntervalMs` (`src/scheduler/cron.ts`) now throws on invalid schedule expressions instead of silently defaulting to 1 hour.
  - `createServerCronRunner` (`src/server/scheduler.ts`) now skips overlapping ticks while a previous `onTick` is still running.

## [3.2.0] - 2026-11-22

### Breaking Changes

#### 1. Universal scope defaults (`scope_id` / `scopeId`)

- `SqlServerSyncStorage` now defaults `scopeField` to `'scope_id'` (previously `'business_id'`).
- `createSyncEventsHandler` now defaults `scopeQueryParam` to `'scopeId'` (previously `'businessId'`).
- Pass `{ scopeField: 'business_id' }` or `{ scopeQueryParam: 'businessId' }` explicitly if your existing database or clients use `business_id`.

#### 2. Schema generator & SQL migrations (`scopeColumn` / `includeScopeSyncIndexes`)

- Removed `includeBusinessSyncIndexes` from `GenerateSchemaIndexesOptions` and `parseSchemaIndexes()`; use `includeScopeSyncIndexes` and `scopeColumn` (default `'scope_id'`).
- `buildSqlTargetSchema()` and `generateSqlMigration()` now accept `scopeColumn` (default `'scope_id'`) for the composite `(scopeColumn, 'updated_at')` index.

#### 3. Generic `SelfHostedRemoteAdapter.call()`

- Removed hardcoded rental-app RPC routes (`business-access/*`, `contracts/*`, `tenant-self-service`, `payments/stk`) from `SelfHostedRemoteAdapter.call()`; pass explicit paths or `namespace:action` names instead.

## [3.1.1] - 2026-11-22

### Breaking Changes

- Removed `createDarajaAdapter`, `formatKenyanPhone`, `businessId`, `tenantId`, `contractId`, and `merchantRequestId` from `local-lite/payments` and `local-lite/payments/server`. Use `createPaymentAdapter()` and `metadata` instead (see [Universal Payments](https://georgechitechi.github.io/local-lite/#/payments)).

### Changed
- **Documentation & Tooling:**
  - Added [Universal Payments](https://georgechitechi.github.io/local-lite/#/payments) with `createPaymentAdapter()` and custom Daraja integration examples.
  - Added `EADDRINUSE` port fallback and single-line logging in `scripts/serve-docs.mjs`.
  - Fixed `||` -> `??` defaults on zero-capable numeric options in `src/actions/store.ts` and `src/core/sync-worker.ts`.
  - Removed `@arethetypeswrong/cli` from `devDependencies` (ESM-only `publint` + `package-smoke.mjs` cover export verification).
  - Unignored `scripts/` in `.gitignore` so `scripts/build.mjs` and `scripts/serve-docs.mjs` are tracked in Git.

## [3.1.0] - 2026-11-22

### Breaking Changes

#### 1. ESM-only package & Node 24+ requirement

- `local-lite` now ships native ESM (`"type": "module"`, `"sideEffects": false`) with `"engines": { "node": ">=24.0.0" }`.
- Use ESM `import` (or Node 24's native `require(esm)` for synchronous modules). Legacy CJS-only builds on Node < 24 are no longer supported.

#### 2. Removed web dashboard & CLI commands

- Removed `createDashboardHandler` and `DashboardHandlerOptions` from `local-lite/server`.
- Removed `npx local-lite dashboard` and `npx local-lite dev` from the CLI (`install-skills` and `db:generate` remain).

#### 3. Stricter TypeScript generic defaults (`unknown` / `Record<string, unknown>`)

- Generic defaults on `useLiveQuery`, `liveQuery`, `createLiveQuery`, `subscribeLiveQuery`, `useSearch`, `useSession`, `useKVStore`, `PostgresQueryResult`, and `PostgresExecutor` changed from `any` to `Record<string, unknown>` (or `unknown`).
- `FieldEncryptor.decryptValue()` now returns `Promise<unknown>`, `FieldEncryptor.encryptValue()` returns `Promise<string | null | undefined>`, and `AuditEntry.before` / `after` use `Record<string, unknown> | null`.
- Pass an explicit type argument (e.g., `useLiveQuery<Todo>(client, 'todos')`) or narrow `unknown` values when upgrading.

### Changed

- **CI & Quality Gate:** Added `node-code-cleaner` lint/format/circular-dependency gate, `publint`, and cross-platform CI matrix (Ubuntu, Windows, macOS on Node 24).

## [3.0.0]

### Breaking Changes

#### 1. Subpath-only exports (trimmed root & config barrels)

The root `'local-lite'` entry point exports `core`, `schema`, and `utils`
(`uuid`, `sql`, `portability`); import configuration from `local-lite/config`.
`local-lite/config` does not re-export `LocalFirstClient` or provider adapters.

| Removed import | Replacement |
| :--- | :--- |
| `import { useLiveQuery } from 'local-lite'` | `import { useLiveQuery } from 'local-lite/react'` |
| `import { LocalAuthEngine, GoogleAuthClient } from 'local-lite'` | `import { LocalAuthEngine, GoogleAuthClient } from 'local-lite/auth'` |
| `import { ActionManager } from 'local-lite'` | `import { ActionManager } from 'local-lite/actions'` |
| `import { LocalFirstClient } from 'local-lite/config'` | `import { LocalFirstClient } from 'local-lite'` (or `'local-lite/core'`) |
| `import { SupabaseRemoteAdapter } from 'local-lite'` / `'local-lite/config'` | `import { SupabaseRemoteAdapter } from 'local-lite/supabase'` |
| `import { ExpoSQLiteAdapter } from 'local-lite'` / `'local-lite/config'` | `import { ExpoSQLiteAdapter } from 'local-lite/expo-sqlite'` |

All feature modules (`backups`, `keys`, `kv-store`, `search`, `storage`, `scheduler`, `payments`, `testing`, `presence`, `vue`, `svelte`, `solid`) must be imported from their `local-lite/<subpath>` entry point.

#### 2. Firebase Modular SDK v11+ only (v8 / compat removed)

- `FirestoreRemoteAdapter` (`local-lite/firebase`) and `createFirebaseStorageUploader` (`local-lite/storage`) now require the modular `firebase/firestore` and `firebase/storage` SDKs (`firebase >= 11.0.0`).
- Compat/v8 `.collection()`, `.batch()`, `.ref()`, `.put()`, and `.save()` fallback branches have been removed.

#### 3. Strict `RemoteDBAdapter.pushChanges(): Promise<PushResult>`

- `RemoteDBAdapter.pushChanges()` no longer accepts `boolean` (`true`/`false`) return values.
- All built-in and custom remote adapters must return a structured `PushResult`:
  ```ts
  { success: true, successfulIds: operations.map((op) => op.id), failedIds: [] }
  ```

#### 4. Canonical `AuthUser` identity (`local-lite/auth`)

- Removed redundant compatibility aliases from `AuthUser`: `userId`, `displayName`, and `picture`. Use canonical `id`, `name`, and `avatarUrl` instead.
- Removed the `UnifiedAuthUser` type alias; use `AuthUser`.

#### 5. Updated `peerDependencies` minimums

`firebase >=11.0.0`, `@supabase/supabase-js >=2.45.0`, `convex >=1.15.0`, `better-sqlite3 >=11.0.0`, `@libsql/client >=0.14.0`, `@op-engineering/op-sqlite >=10.0.0`, `sql.js >=1.10.0`.

**Review checklist (3.0.0)**

- Search for imports from `'local-lite'` or `'local-lite/config'` that reference React hooks, auth, actions/storage/search/kv-store/payments, or local/remote adapter classes, and move them to `local-lite/<subpath>`.
- Search custom `RemoteDBAdapter` implementations and tests for `pushChanges()` returning `boolean` and update them to return `PushResult`.
- Search Firebase usage for compat `.collection()` / `.batch()` / `.ref()` / `.put()` mocks or instances and migrate to modular `firebase/firestore` and `firebase/storage`.
- Search auth consumers for `user.userId`, `user.displayName`, `user.picture`, or `UnifiedAuthUser` and replace with `user.id`, `user.name`, `user.avatarUrl`, and `AuthUser`.

## [2.0.0]

### Breaking Changes

#### 1. Removed configuration & query aliases

The following redundant aliases have been removed in favor of a single canonical API:

| Removed API | Replacement |
| :--- | :--- |
| `localAuth` config option | Use `auth` in `LocalFirstClientConfig` / `LocalLiteConfig` |
| `maxRetries` top-level config option | Use `retry: number \| RetryConfig` (e.g. `retry: 5` or `retry: { maxRetries: 5 }`) |
| `client.find()` / `tx.find()` | Use `client.findMany()` / `tx.findMany()` |
| Unprefixed query operators (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`, `contains`, `startsWith`, `endsWith`, `null`) | Use `$`-prefixed operators (`$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$contains`, `$startsWith`, `$endsWith`, `$null`) |
| `autoHydrateJSON` config option | Use explicit `jsonColumns: { tableName: ['col1', 'col2'] }` |
| `MemoryDemoRemoteAdapter` / `NoopRemoteAdapter` re-exports in `local-lite/config` | Import from `local-lite` or `local-lite/core` |
| Legacy `migrations` error guard | Removed; use `schemaMigrations` |

#### 2. Expo SQLite SDK 58+ `runAsync` required for writes

`ExpoSQLiteAdapter` no longer falls back to `getAllAsync` for write statements. The injected Expo SQLite database must provide `runAsync()` (standard in Expo SDK 58+ / `expo-sqlite >= 58.0.0`).

#### 3. Hardened defaults & behavioral changes

- **Remote request timeout (`requestTimeoutMs: 30000`)**: `SyncWorker` now aborts/times out `pushChanges()` and `fetchChanges()` after `30000` ms by default (`requestTimeoutMs: 0` disables it). `RemoteDBAdapter` implementations may accept an optional `{ signal?: AbortSignal }` argument.
- **SQL `LIKE` wildcard escaping**: `$contains`, `$startsWith`, and `$endsWith` now escape literal `%`, `_`, and `\` using `LIKE ? ESCAPE '\'`.
- **Server changelog retention (`maxChangeLogEntries: 10000`)**: Both `MemoryServerSyncStorage` and `SQLiteServerSyncStorage` retain the latest `10000` changelog entries by default (`Infinity` or `0` disables compaction on `SQLiteServerSyncStorage`).
- **OAuth CSPRNG requirement**: `AppleAuthClient`, `GitHubAuthClient`, `GoogleAuthClient`, and `MicrosoftAuthClient` now require `globalThis.crypto.getRandomValues` (or a custom `options.randomBytes` provider on `GoogleAuthClient` / `MicrosoftAuthClient`) when generating OAuth `state` and PKCE verifiers, instead of falling back to `Math.random()`.

**Review checklist (2.0.0)**

- Search for `localAuth`, `autoHydrateJSON`, and top-level `maxRetries` in `sync.config.ts` / `LocalFirstClient` calls.
- Search for `.find(` on `client` or `tx` instances and replace with `.findMany(`.
- Search `where:` objects for unprefixed operator keys (`eq`, `gt`, `in`, `contains`, etc.) and prefix them with `$`.
- Confirm any `expo-sqlite` mock or instance in tests implements `runAsync()`.

## Upgrade review

When reviewing an upgrade, search application code, configuration, tests, and
custom adapters against the applicable release sections. Report each match with
its file and line, required changes, and any stored-data risks. Distinguish
unrelated matches and do not edit the application unless asked.

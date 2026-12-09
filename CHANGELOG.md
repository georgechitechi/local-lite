# Changelog

All notable changes to `local-lite` are documented in this file.

## [4.0.0] - 2026-12-05

### Breaking Changes (Clean v4.0 Revamp — Zero Legacy Aliases or Compat Shims)
- **Consolidated public APIs:**
  - Backup operations are now `backupDatabase()` and `restoreDatabase()`; removed the overlapping `createDatabaseBackup()`, `restoreDatabaseBackup()`, `performBackup()`, and `performRestore()` functions.
  - `CloudBackupClient.backup()` and `.restore()` are required; compatibility fallbacks in React hooks were removed.
  - React exposes only `useCloudBackup()`; removed provider-specific backup hook wrappers. Its deletion operation is returned as `delete()`.
  - Self-hosted storage exposes only `createSelfHostedStorage()`.
  - Removed rename-only email and OAuth type aliases.
- **Removed duplicate API aliases:**
  - `SyncShape.maxAgeMs` removed → use `maxAge` (accepts human-readable `'90d'`/`'12h'`/`'2w'`/`'1y'` or ms numbers).
  - `uuidv4` alias removed from `local-lite/uuid` → use `generateUUID` (and `uuidv5`).
  - `LocalFirstClient.getAllTableNames()` removed → use `client.getTables()`.
  - `CloudBackupClient.deleteBackup()` removed → use `client.delete()`.
  - `ExpoFileDriver.getUri()` removed → use `driver.resolveUri()`.
  - `SupabaseAdapter` and `FirestoreAdapter` aliases removed; use `SupabaseRemoteAdapter` and `FirestoreRemoteAdapter`.
  - `SupabaseAdapterOptions` and `FirestoreAdapterOptions` renamed to their canonical remote-adapter option types.
  - Local authentication now supports PBKDF2-SHA256 only; PBKDF2-SHA512 and automatic legacy-hash migration were removed.
- **Configuration cleanup:**
  - Centralized sync defaults in `LocalFirstClient` and `SyncWorker`; `createSyncClient()` no longer duplicates them.
  - Shared sync transport options between client and worker configuration.
  - Removed provider-specific `uploadMutation` and the catch-all index signature from generic storage options. Configure provider-specific uploaders explicitly.
- **Removed legacy adapter & server fallbacks:**
  - `ExpoSQLiteAdapter`: Requires modern Expo SQLite (`runAsync`, `withExclusiveTransactionAsync` / `withTransactionAsync`, `closeAsync`); dropped `closeSync` fallback.
  - `LibSQLAdapter`: Requires modern `client.transaction('write')`; dropped raw-SQL `BEGIN IMMEDIATE` fallback.
  - `OpSQLiteAdapter`: Targets modern `@op-engineering/op-sqlite` (`rows: any[]` + `executeAsync`); dropped legacy WebSQL `rows._array` / `rows.item(i)` shims.
  - `createStorageEndpoint()`: Removed legacy `allowUntrackedFiles` option; metadata records are always required.
  - `EventEmitter.enableCrossTab()` removed → use built-in `multiTab` on `LocalFirstClient`.
  - `createSyncEventsHandler()` requires `?scopeId=` by default (pass `allowGlobalStream: true` to opt in).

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

### Changed / Behavioral Notes
- **Removed deprecated `EventEmitter.enableCrossTab()`:** Use built-in `multiTab` on `LocalFirstClient` (auto-enabled in browsers) or `TabCoordinator` from `local-lite/core`.
- **`createSyncEventsHandler()` requires `?scopeId=` by default:** Returns HTTP `400` if omitted unless `allowGlobalStream: true` is explicitly configured.

## [3.3.0] - 2026-11-22

### Breaking Changes
- **Trimmed Root Barrel (`local-lite`):** Removed `export * from './config/index.js'` from [src/index.ts](./src/index.ts) so importing the root `local-lite` entry no longer pulls in config resolvers, all adapter classes, or `local-lite/email`.
  - Import `createSyncClient`, `defineSyncConfig`, `resolveLocalAdapter`, `resolveRemoteAdapter`, `LocalLiteConfig`, and related config option types from `'local-lite/config'` instead.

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

### Changed
- **100% Universal Core & Server:**
  - Changed `SqlServerSyncStorage` default `scopeField` from `'business_id'` to `'scope_id'` and `createSyncEventsHandler` default `scopeQueryParam` from `'businessId'` to `'scopeId'`.
  - Parameterized `scopeColumn` (default `'scope_id'`) in `src/schema/generator.ts` and `src/schema/sqlMigrations.ts`, and replaced `includeBusinessSyncIndexes` with `includeScopeSyncIndexes`.
  - Removed hardcoded app-specific RPC routes (`business-access/*`, `contracts/*`, `tenant-self-service`, `payments/stk`) from `SelfHostedRemoteAdapter.call()`.

## [3.1.1] - 2026-11-22

### Changed
- **Universal Payments (`local-lite/payments` & `local-lite/payments/server`):**
  - Replaced region-specific `createDarajaAdapter` and `formatKenyanPhone` with the generic `createPaymentAdapter(options)` factory supporting both offline/manual recording and custom online/regional providers.
  - Removed domain-specific `businessId`, `tenantId`, `contractId`, and `merchantRequestId` columns from `PaymentInitiateInput`, `PaymentReservationRecord`, `PaymentWebhookResult`, and `createSqlPaymentStore`.
- **Documentation & Tooling:**
  - Added [docs/payments.md](./docs/payments.md) with `createPaymentAdapter()` and custom Daraja integration examples.
  - Added `EADDRINUSE` port fallback and single-line logging in `scripts/serve-docs.mjs`.
  - Fixed `||` -> `??` defaults on zero-capable numeric options in `src/actions/store.ts` and `src/core/sync-worker.ts`.
  - Removed `@arethetypeswrong/cli` from `devDependencies` (ESM-only `publint` + `package-smoke.mjs` cover export verification).
  - Unignored `scripts/` in `.gitignore` so `scripts/build.mjs` and `scripts/serve-docs.mjs` are tracked in Git.

## [3.1.0] - 2026-11-22

### Changed
- **ESM-only & Node 24+:** Switched package to native ESM (`"type": "module"`, `"sideEffects": false`) with `"engines": { "node": ">=24.0.0" }`.
- **Removed Dashboard:** Removed `createDashboardHandler` (`local-lite/server`) and `local-lite dashboard` / `local-lite dev` CLI commands.
- **Stricter TypeScript Defaults:** Replaced `any` defaults with `Record<string, unknown>` / `unknown` across live-query hooks, `useSearch`, `useSession`, `useKVStore`, `useSyncStatus`, `PostgresExecutor`, `FieldEncryptor`, and `AuditEntry`.
- **CI & Quality Gate:** Added `node-code-cleaner` lint/format/circular-dependency gate, `publint`, and cross-platform CI matrix (Ubuntu, Windows, macOS on Node 24).

## [3.0.0]

- Subpath-only feature and adapter exports across `local-lite/<subpath>`.
- Firebase Modular SDK v11+ only (compat/v8 removed).
- Strict `PushResult` return type on `RemoteDBAdapter.pushChanges()`.
- Canonical `AuthUser` identity (`id`, `name`, `avatarUrl`).
- See [docs/breaking-changes.md](./docs/breaking-changes.md) for full upgrade details.

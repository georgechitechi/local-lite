# ⚡ local-lite Documentation

Welcome to the official documentation for **`local-lite`**, a lightweight, vendor-agnostic **local-first synchronization engine** for React Native, Expo, Web, and Node.js applications.

---

## 📚 Documentation Index

1. **[Getting Started](./getting-started.md)**
   - Installation & peer dependencies
   - 5-minute Quickstart with SQLite & Cloud
2. **[Architecture & Concepts](./architecture.md)**
   - The Transactional Outbox Pattern
   - Local reads & writes without a network round trip
   - SyncWorker pipeline & infinite loop safety
3. **[Configuration Reference](./configuration.md)**
   - `defineSyncConfig()` and `LocalLiteConfig` options
   - User data isolation (`syncScope`), outbox coalescing, JSON auto-hydration, and advanced retry policies
4. **[Client API & Query Builder](./client-api.md)**
   - Atomic dual-write CRUD (`insert`, `update`, `delete`, `mutate`, `trackMutation`)
   - Batches (`batch`) and custom transactions (`transaction`)
   - Fluent `QueryBuilder` (`from`, `select`, `join`, `where`, `groupBy`, `orderBy`)
   - Native SQL aggregations (`count`, `sum`, `avg`, `aggregate`)
   - Telemetry & outbox management (`getMetrics`, `retryFailedMutations`, `clearFailedMutations`)
5. **[Fast Key-Value & Encrypted Preferences](./kv-store.md)**
   - Typed storage for strings, numbers, booleans, and JSON objects (`client.kvStore`)
   - TTL expiration with lazy cleanup and batch pruning
   - Zero-Knowledge client-side encrypted secrets (AES-256-GCM + PBKDF2)
   - Reactive `useKVStore()` React hook
6. **[Instant Full-Text Search](./search.md)**
   - Native SQLite FTS5 engine integration (`client.search`)
   - Prefix matching, BM25 ranking, and highlighted `<mark>` snippets
   - Reactive `useSearch()` React hook with automatic debouncing
7. **[Offline Media & Blob Storage](./storage.md)**
   - Decoupled binary storage from SQLite table queries (`client.storage`)
   - Local filesystem and in-memory file drivers with SHA-256 metadata for byte saves
   - Cloud uploaders for Supabase, Convex, and Firebase Storage
8. **[Offline Job Scheduler & Background Cron](./scheduler.md)**
   - Persistent offline job scheduling surviving app restarts (`client.scheduler`)
   - Human expressions and limited interval-based 5-field cron expressions
   - Run history tracking, duration telemetry, and automatic error logging
9. **[Local SQLite Adapters](./adapters-local.md)**
   - Expo SQLite (`expo-sqlite`)
   - Bare React Native (`@op-engineering/op-sqlite`)
   - Node.js / Electron (`better-sqlite3`)
   - Built-in Node 24+ (`node:sqlite`)
   - Edge / Turso (`@libsql/client`)
   - Web / Browser (`sql.js`)
10. **[Remote Backend Adapters](./adapters-remote.md)**
    - Self-Hosted Sync Server (`SelfHostedRemoteAdapter` / `server: { url, token }`)
    - Supabase (Postgres + Realtime)
    - Convex (Reactive documents + RPCs)
    - Firebase / Firestore
    - Memory Demo (Mock testing without cloud)
    - Building custom backend adapters
11. **[React & Expo Hooks](./react-hooks.md)**
    - `useLiveQuery()`: Reactive table query with options or a custom callback
    - `useLiveQueries()`: Parallel multi-table queries with single atomic commit
    - `useLiveRow()`: Targeted single-record live query with row-level invalidation
    - `useLiveInfiniteQuery()`: Paginated infinite scrolling live query
    - `useKVStore()`: Reactive state binding for key-value preferences
    - `useSearch()`: Debounced instant full-text search hook
    - `useMutations()`: Null-safe memoized mutation helper methods
    - `useSyncStatus()`: Real-time sync engine & outbox queue inspector
    - `useDatabaseMaintenance()`: Reactive storage stats, outbox pruning, VACUUM, and WAL checkpoints
    - `<SyncInspector />` and `<BenchmarkModal />` (from `local-lite/devtools`): Developer UI debugging tools
12. **[Authentication (Google, Microsoft, GitHub, Apple)](./auth.md)**
    - Zero-backend OAuth 2.0 PKCE authentication
    - Automatic token refreshing & user profile fetching
    - Microsoft Graph & OneDrive integration
    - GitHub OAuth with verified email resolution
    - Sign in with Apple (Native iOS & OAuth)
    - Pluggable storage adapters (AsyncStorage, SecureStore, MMKV)
13. **[Conflict Resolution & Field Merge](./conflict-resolution.md)**
    - Smart 3-Way field-level merge (`createFieldMergeResolver`)
    - Last-Write-Wins (LWW)
    - Client-Wins & Server-Wins
    - Custom conflict resolvers
15. **[Database Backups & Zero-Knowledge Encryption](./backups.md)**
    - Google Drive and Microsoft OneDrive backups
    - Zero-Knowledge client-side encryption (AES-256-GCM + PBKDF2)
    - React backup hook (`useCloudBackup`)
    - Universal binary database snapshots (`exportDatabase`, `importDatabase`)
16. **[Maintenance & Data Portability](./maintenance-portability.md)**
    - Storage breakdown, outbox pruning, VACUUM, and WAL checkpoints
    - PRAGMA analyze and structural integrity checks
    - Universal JSON & RFC-4180 CSV export and import
17. **[Action Outbox & Email Queue](./actions-email.md)**
    - Offline transactional email enqueuing
    - Direct email sending (`local-lite/email`) via Nodemailer, Resend, SendGrid, Postmark, and Dev Mailbox
    - React Email JSX rendering and mobile `file://` attachment auto-hydration
    - Generic action dispatchers (push notifications, webhooks, analytics)
    - Concurrency pools and rate limiting (`concurrency`, `rateLimit`)
    - Type-safe action contracts with schema validation (`defineAction`)
    - Idempotency deduplication, TTL expiration, and crash recovery
18. **[API Keys & Signed Tokens](./api-keys.md)**
    - Checksummed API key generation & verification (Stripe/GitHub pattern)
    - HMAC-SHA256 signed tokens with expiration and renewal
    - Local SQLite API key manager (`client.keys`)
19. **[Server Endpoints & Self-Hosted Sync](./server.md)**
    - Turnkey self-hosted sync endpoint (`createSyncEndpoint` from `local-lite/server`)
    - Turnkey secure email relay endpoint (`createEmailEndpoint` from `local-lite/server`)
    - Provider-agnostic adapters (Express middleware, Web standard `Request`/`Response` fetch handler)

Additional guides cover [payments](./payments.md), [offline sessions](./session.md),
[sync guarantees](./sync-guarantees.md), [security boundaries](./security-boundaries.md),
[support and versioning](./support-matrix.md), and
[production recipes](./production-recipes.md).

---

## 💡 Core Philosophy

* **Local-First By Default:** The app writes to and reads from local SQLite first. Operations never stall on slow cell connections or outages.
* **Transactional Outbox:** Normal mutations update the user table and enqueue a sync operation in one transaction. Durability depends on the SQLite driver and its storage configuration; see [sync guarantees](./sync-guarantees.md).
* **Zero Lock-In:** Switch seamlessly between your own self-hosted sync server, Supabase, Convex, Firestore, or custom backends without rewriting your UI layer.




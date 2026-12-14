---
title: Market Comparison
description: How local-lite compares with Legend-State, PowerSync, RxDB, WatermelonDB, ElectricSQL, and TinyBase.
---

# Market Comparison

How **`local-lite`** compares to other popular local-first and offline-sync libraries in the JavaScript, React Native, and Web ecosystem.

::: info Transparency Note
Performance figures for `local-lite` are measured directly on real on-disk WAL-mode SQLite (`node:sqlite`, Node v26, `--scale heavy`) using the reproducible suite in [`benchmarks/`](https://github.com/georgechitechi/local-lite/blob/main/benchmarks/README.md). Competitor capabilities reflect their public documentation and typical architectural characteristics.
:::

---

## Feature & Architecture Matrix

| Capability | **local-lite** | **Legend-State (`@legendapp/state`)** | **PowerSync** | **RxDB** | **WatermelonDB** | **ElectricSQL** | **TinyBase** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **License** | **MIT (100% free)** | MIT | Apache 2.0 (Cloud / self-hosted service) | Apache 2.0 (SQLite, encryption & perf plugins paid) | MIT | Apache 2.0 | MIT |
| **Local Storage Engine** | **SQLite** (`node:sqlite`, `expo-sqlite`, `op-sqlite`, `better-sqlite3`, `libsql`, `sqlite-wasm`, `sql.js`) | In-memory observables + KV persisters (MMKV, IndexedDB, AsyncStorage, localStorage) | SQLite (`op-sqlite`, `wa-sqlite`, `expo-sqlite`) | IndexedDB / OPFS / SQLite (paid) | SQLite (RN) / LokiJS (Web) | In-memory / PGlite / SQLite | In-memory + SQLite/IDB persisters |
| **Sync Architecture** | **Transactional Outbox** + Cursor Deltas (Push/Pull + WS/SSE) | Observable sync plugins (`syncedCrud`, `syncedSupabase`, `syncedFetch`) | Postgres/MySQL WAL → PowerSync Service → Client | Replication plugins (REST, GraphQL, CouchDB, Supabase) | Push/Pull JSON sync protocol (BYO backend) | Postgres WAL → HTTP **Shapes** (read-path; BYO writes) | Synchronizers (WS / BroadcastChannel / MergeableStore) |
| **Backend Lock-In** | **None** (Supabase, Convex, Firestore, Postgres, Self-Hosted SQL/Memory, Custom) | None (Supabase, Firebase, Keel, Fetch, Custom) | Requires PowerSync Sync Service | Low (plugin-based) | None (BYO server) | **Postgres only** | None |
| **Relational SQL & JOINs** | **Full SQLite SQL, QueryBuilder, JOINs, `.with()`, Aggregations** | None (in-memory JS objects/maps) | Full SQLite SQL | Mango/NoSQL queries | SQLite ORM queries | SQL (PGlite/SQLite) | Tabular indexes |
| **Conflict Resolution** | **LWW, Client/Server-Wins, 3-Way Field Merge + CRDTs (`pn-counter`, `lww-element-set`, `set-union`) + Manual Conflict Queue** | LWW / custom `transform` & retry hooks | Custom server-side write handlers | Custom conflict handlers / LWW | Client/server merge hooks | App-defined write path | CRDT MergeableStore (HLC) |
| **Outbox Coalescing** | **Built-in** (83% compaction on draft storms) | Pending change batching / debouncing | Upload queue | Replication checkpoints | Dirty record tracking | N/A (read sync) | N/A |
| **Gzip Sync Compression** | **Built-in** (84% wire savings, zero deps) | Manual | Binary/BSON stream | Optional | Manual | HTTP gzip/CDN | Manual |
| **Full-Text Search** | **Built-in SQLite FTS5** (BM25 + snippets) | None (JS filter) | Raw SQL FTS5 | Plugin | Raw SQL | Manual | Basic indexes |
| **Field & Backup Encryption** | **Built-in AES-256-GCM** (columns + cloud backups) | External (e.g. encrypted MMKV) | SQLCipher | Paid plugin | SQLCipher | External | External |
| **Framework Bindings** | **React, Vue, Svelte, Solid** | React & React Native (fine-grained observables) | React, React Native, Vue, Flutter, Swift | React, Vue, Angular, Svelte | React, React Native | React, Vue, TanStack DB | React |
| **Multi-Tab Web Sync** | **Built-in (`TabCoordinator`)** | Persistence-plugin based (`localStorage` / IDB) | SharedWorker / OPFS | Leader election | Limited | Shared HTTP/CDN | `BroadcastChannel` |
| **Slow-Query Telemetry** | **Built-in (`slowQueryThresholdMs` / `onSlowQuery`)** | N/A (in-memory) | Custom | Custom | Custom | Custom | Custom |
| **Extra Batteries** | Auth (OAuth + Local), KV Store, Blobs, Cron/Scheduler, Email Outbox, Payments, Audit Undo/Redo | Fine-grained UI state + sync | Sync-focused | Database-focused | Mobile DB-focused | Read-sync focused | State-store focused |

---

## Measured `local-lite` Performance (On-Disk WAL SQLite, Heavy Scale)

Run `npm run bench:heavy` on your own hardware to reproduce these numbers (full breakdown in [Real-World Benchmarks](benchmarks.md)):

| Workload | Volume | Measured Result | Context |
| :--- | ---: | :--- | :--- |
| **PK Lookup (`findById`)** | 300 ops (10k–25k rows) | **`0.01ms` p50** (`100k–124k ops/sec`) | **1.00x raw `node:sqlite`** (`+0.000ms` p50 overhead) |
| **Optimistic Local Write (`insert`)** | 300 ops | **`0.12ms` p50** (`5,288 ops/sec`) | **~600x faster UI** than an 80ms 4G REST call (`95.8ms` p50) |
| **Bulk Ingestion (`insertMany`)** | 10,000 rows | **`79.6ms`** skipOutbox (`125k/s`) / **`179ms`** w/ outbox (`55k/s`) | Atomic multi-row SQLite UPSERT chunking |
| **Cold Delta Pull (`applyDeltasLocally`)** | 10,250 deltas | **`235.2ms`** (`43,588 rows/sec`) | Includes conflict check, checkpointing & 10k reactive events |
| **Gzip Sync Drain (`compress: true`)** | 2,000 rows | **`155.0 KB` wire vs `940.6 KB` raw** | **84% bandwidth reduction** using native `CompressionStream` |
| **FTS5 Index Rebuild & Search** | 5,000 docs | **`52.6ms`** rebuild (`95k/s`) / **`0.90ms` p50** BM25 query | Prefix search + snippets + row hydration |
| **WAL Mixed Read/Write Contention** | 940 parallel ops | **`2.54ms` p50** read latency (`5.93ms` p99) | **0 SQLite locking errors** under concurrent deltas + txs |
| **Reactive Fanout (`applyDeltas` + 10 subs)** | 100 deltas | **`14.0ms`** (10 coalesced refreshes) | Microtask + shared-query coalescing eliminates N×M storms |
| **Multi-Tab Broadcast (`TabCoordinator`)** | 10,000 events (4 tabs) | **`7.3ms`** (`1.37M events/sec`) | 30,000 cross-tab deliveries, zero echo loops |

---

## When to Choose `local-lite` vs. Alternatives

### Choose **`local-lite`** when you want

- **Zero vendor lock-in & 100% MIT licensing:** Switch between Supabase, Convex, Firestore, PostgreSQL, or a self-hosted Node/Next.js/Express server without rewriting your app or paying for SQLite/encryption plugins.
- **Native SQLite speed everywhere:** Near-zero overhead over raw SQLite across React Native, Expo, Web (OPFS/WASM), and Node 24+.
- **Complete offline application primitives in one tree-shakable package:** Transactional outbox with coalescing, CRDT field merge + manual conflict queue, FTS5 search, AES-256-GCM field & backup encryption, multi-tab coordination, and 40 modular subpath entry points.

### Consider alternatives when you specifically need
- **Legend-State (`@legendapp/state`):** Ultra-fast, fine-grained React / React Native UI state management with lightweight MMKV/IndexedDB sync where your dataset fits comfortably in JS memory and you don't need relational SQLite queries, JOINs, SQL indexes, or FTS5 search.
- **PowerSync or ElectricSQL:** Server-side PostgreSQL WAL logical replication with declarative partial-sync "Shapes" for multi-million-row Postgres databases where you don't want to maintain pull endpoints.
- **WatermelonDB:** A mature React Native JSI lazy-loaded record model specifically tuned for massive React Native `FlatList` views.
- **TinyBase:** A minimal in-memory reactive state store without SQLite, SQL joins, or FTS5.

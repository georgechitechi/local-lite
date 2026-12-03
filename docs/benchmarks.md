# local-lite Real-World Benchmark Results

## Environment

| Metric | Value |
| :--- | :--- |
| **Node.js** | `v26.13.1` |
| **OS / Arch** | win32 10.0.26300 (`x64`) |
| **CPU** | 13th Gen Intel(R) Core(TM) i7-13620H (16 cores) |
| **RAM** | 15.67 GB |
| **SQLite Mode** | `disk` (WAL + synchronous=NORMAL) |
| **Workload Scale** | `standard` |
| **Git Commit** | `60e482c` |
| **Timestamp** | 2026-12-03T19:00:00.163Z |

## Cold Boot & Bulk Hydration

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| applyDeltasLocally() cold pull | 2,600 | 150.7 | **17,252** | — | — | — | 2,500 task events emitted |
| insertMany() with outbox | 2,500 | 97.9 | **25,535** | — | — | — | 2,500 outbox rows queued |
| insertMany() skipOutbox | 2,500 | 49.8 | **50,194** | — | — | — |  |
| client.batch() multi-table | 1,100 | 27.6 | **39,885** | — | — | — |  |

## Offline Writes & Outbox Coalescing

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| client.insert() optimistic write | 150 | 27.4 | **5,466** | 0.12 | 0.20 | 3.83 |  |
| client.update() optimistic write | 150 | 17.8 | **8,440** | 0.08 | 0.16 | 0.53 |  |
| Draft storm (coalesceOutbox: false) | 600 | 79.4 | **7,557** | — | — | — | outbox rows: 600/600 (0% compacted) |
| OutboxStore.getCounts() SQL agg | 150 | 5.0 | **30,291** | 0.03 | 0.04 | 0.06 |  |
| getOutboxRecords() paginated (50) | 150 | 126.3 | **1,188** | 0.69 | 1.36 | 1.63 |  |
| Draft storm (coalesceOutbox: true) | 600 | 96.6 | **6,211** | — | — | — | outbox rows: 100/600 (83% compacted) |

## End-to-End Self-Hosted Sync

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Device A outbox drain (push) | 600 | 17.5 | **34,316** | — | — | — | 12 HTTP push batches (50 ops/batch) |
| Device B full delta pull | 600 | 33.0 | **18,178** | — | — | — | 500 rows materialized on Device B |
| Two-device incremental roundtrip | 50 | 791.0 | **63** | 15.97 | 24.91 | 39.87 |  |

## Conflict Resolution & CRDTs

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Conflict storm (last-write-wins) | 600 | 38.2 | **15,711** | — | — | — |  |
| Conflict storm (3-way field-merge) | 600 | 40.4 | **14,835** | — | — | — |  |
| CRDT merges (PN-Counter + LWW-Set) | 25,000 | 14.9 | **1,679,115** | — | — | — |  |

## Real-World App Queries

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| findById() PK lookup | 150 | 1.3 | **114,539** | 0.01 | 0.01 | 0.03 |  |
| findByIds() batched (25 ids) | 150 | 5.8 | **25,802** | 0.04 | 0.04 | 0.05 |  |
| findMany() filtered + paginated | 150 | 46.1 | **3,254** | 0.31 | 0.41 | 0.60 |  |
| QueryBuilder INNER JOIN + sort | 100 | 30.7 | **3,262** | 0.30 | 0.34 | 0.42 |  |
| QueryBuilder aggregate() KPIs | 150 | 29.1 | **5,160** | 0.19 | 0.22 | 0.36 |  |
| QueryBuilder .with() eager load | 60 | 36.8 | **1,632** | 0.57 | 0.87 | 0.93 | 1.64x faster p50 than N+1 (0.94ms) |
| Manual N+1 relation queries | 60 | 52.0 | **1,154** | 0.94 | 1.15 | 1.90 |  |
| QueryBuilder .prepare() reuse | 150 | 8.6 | **17,492** | 0.06 | 0.07 | 0.09 |  |

## Full-Text Search (FTS5)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| search.rebuildIndex() FTS5 | 1,500 | 424.6 | **3,533** | — | — | — |  |
| search.query() BM25 + hydration | 150 | 108.6 | **1,382** | 0.66 | 1.01 | 1.59 |  |
| search.query() FTS5-only | 150 | 81.6 | **1,838** | 0.50 | 0.73 | 0.97 |  |
| insert() with live FTS5 auto-index | 80 | 49.3 | **1,624** | 0.52 | 0.83 | 4.78 |  |

## Security (AES-256-GCM) & Audit Trail

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Plaintext insert + findById | 120 | 15.6 | **7,711** | 0.08 | 0.15 | 0.73 |  |
| AES-256-GCM FieldEncryptor roundtrip | 120 | 37.8 | **3,173** | 0.27 | 0.46 | 0.97 | +0.18ms p50 crypto overhead vs plaintext |
| AuditManager record + undo + redo | 60 | 23.4 | **2,567** | 0.30 | 0.47 | 4.41 |  |

## WAL Mixed Read/Write Contention

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Mixed UI reads + sync deltas + txs | 640 | 63.0 | **10,157** | 25.77 | 26.58 | 26.67 | read latency shown; 0 locking errors |

## Subsystems (KV, Actions, Blobs, Export)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| kvStore set + get + delete | 100 | 8.4 | **11,962** | 0.08 | 0.13 | 0.16 |  |
| actions.enqueue() + cancel() | 80 | 13.1 | **6,109** | 0.08 | 0.17 | 5.58 |  |
| storage 16KB blob + SHA-256 | 40 | 20.9 | **1,912** | 0.23 | 0.64 | 8.97 |  |
| exportTablesToJson() | 1,100 | 3.1 | **349,750** | — | — | — | 489.0 KB JSON |
| importTablesFromJson() | 1,100 | 19.7 | **55,775** | — | — | — |  |

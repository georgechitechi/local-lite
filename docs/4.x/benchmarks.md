---
title: Real-World Benchmarks
description: On-disk WAL SQLite benchmark measurements across PK lookups, bulk writes, outbox coalescing, FTS5, and multi-tab sync.
---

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
| **Git Commit** | `a47ab8e` |
| **Timestamp** | 2026-12-04T14:57:18.761Z |

## Raw SQLite vs local-lite (Overhead Tax)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| [Raw SQLite] SELECT by PK | 150 | 1.1 | **142,180** | 0.01 | 0.01 | 0.02 | 40% |  |
| [local-lite] client.findById() | 150 | 1.4 | **105,448** | 0.01 | 0.01 | 0.02 | 24% | +0.002ms p50 vs raw SQLite (1.33x) |
| [Raw SQLite] Filtered + paginated | 150 | 72.1 | **2,082** | 0.47 | 0.77 | 1.30 | 42% |  |
| [local-lite] client.findMany() | 150 | 88.1 | **1,703** | 0.55 | 1.00 | 1.04 | 34% | +0.082ms p50 vs raw SQLite (1.17x) |
| [Raw SQLite] Single INSERT | 150 | 38.1 | **3,934** | 0.07 | 0.24 | 4.27 | 632% |  |
| [local-lite] insert() skipOutbox | 150 | 20.8 | **7,216** | 0.09 | 0.18 | 0.71 | 300% | +0.019ms p50 vs raw SQLite (1.27x) |
| [local-lite] insert() with outbox | 150 | 44.7 | **3,353** | 0.16 | 0.48 | 4.95 | 222% | +0.093ms p50 vs raw SQLite (2.33x — includes atomic outbox TX) |
| [Raw SQLite] Bulk TX (1000 rows) | 1,000 | 9.4 | **106,160** | — | — | — | — |  |
| [local-lite] insertMany (1000 rows) | 1,000 | 20.6 | **48,597** | — | — | — | — | 2.18x raw SQLite (9.4ms vs 20.6ms, includes outbox + events) |

## Cold Boot & Bulk Hydration

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| applyDeltasLocally() cold pull | 2,600 | 99.9 | **26,033** | — | — | — | — | 2,500 task events emitted |
| insertMany() with outbox | 2,500 | 37.2 | **67,174** | — | — | — | — | 2,500 outbox rows queued |
| insertMany() skipOutbox | 2,500 | 18.1 | **138,463** | — | — | — | — |  |
| client.batch() multi-table | 1,100 | 28.9 | **38,050** | — | — | — | — |  |

## Offline Writes & Outbox Coalescing

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| client.insert() optimistic write | 150 | 37.8 | **3,968** | 0.15 | 0.28 | 3.28 | 297% |  |
| client.update() optimistic write | 150 | 22.7 | **6,613** | 0.09 | 0.16 | 3.76 | 287% |  |
| Draft storm (coalesceOutbox: false) | 600 | 115.5 | **5,195** | — | — | — | — | outbox rows: 600/600 (0% compacted) |
| OutboxStore.getCounts() SQL agg | 150 | 5.5 | **27,422** | 0.03 | 0.04 | 0.05 | 34% |  |
| getOutboxRecords() paginated (50) | 150 | 17.7 | **8,484** | 0.11 | 0.21 | 0.33 | 35% |  |
| Draft storm (coalesceOutbox: true) | 600 | 95.6 | **6,276** | — | — | — | — | outbox rows: 100/600 (83% compacted) |

## End-to-End Self-Hosted Sync

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Device A outbox drain (push) | 600 | 28.1 | **21,355** | — | — | — | — | 12 HTTP push batches (50 ops/batch) |
| Device A outbox drain (gzip) | 600 | 40.1 | **14,969** | — | — | — | — | 46.5 KB wire vs 281.8 KB raw (83% smaller) |
| Device B full delta pull | 600 | 17.9 | **33,445** | — | — | — | — | 600 rows materialized on Device B |
| Two-device incremental roundtrip | 50 | 64.7 | **773** | 1.04 | 1.75 | 9.21 | 90% |  |
| Local-first UI write (80ms 4G net) | 10 | 7.5 | **1,332** | 0.13 | 6.13 | 6.13 | 239% | 682x faster UI response than blocking 4G REST (87.9ms) |
| Cloud-blocking write (80ms 4G net) | 10 | 884.9 | **11** | 87.94 | 96.05 | 96.05 | 6% |  |

## Conflict Resolution & CRDTs

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Conflict storm (last-write-wins) | 600 | 14.4 | **41,562** | — | — | — | — |  |
| Conflict storm (3-way field-merge) | 600 | 25.2 | **23,845** | — | — | — | — |  |
| ConflictQueueManager capture+resolve | 200 | 37.1 | **5,397** | — | — | — | — | 100 conflicts queued & resolved |
| CRDT merges (PN-Counter + LWW-Set) | 25,000 | 16.3 | **1,536,315** | — | — | — | — |  |

## Real-World App Queries

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| findById() PK lookup | 150 | 1.3 | **118,129** | 0.01 | 0.01 | 0.01 | 14% |  |
| findByIds() batched (25 ids) | 150 | 10.8 | **13,921** | 0.06 | 0.10 | 0.15 | 75% |  |
| findMany() filtered + paginated | 150 | 80.6 | **1,861** | 0.54 | 0.76 | 1.06 | 30% |  |
| QueryBuilder INNER JOIN + sort | 100 | 57.9 | **1,728** | 0.51 | 0.84 | 1.20 | 27% |  |
| QueryBuilder aggregate() KPIs | 150 | 52.0 | **2,885** | 0.29 | 0.47 | 0.66 | 36% |  |
| QueryBuilder .with() eager load | 60 | 69.8 | **860** | 1.10 | 1.60 | 1.82 | 21% | 1.05x faster p50 than N+1 (1.15ms) |
| Manual N+1 relation queries | 60 | 75.9 | **791** | 1.15 | 1.78 | 2.14 | 21% |  |
| QueryBuilder .prepare() reuse | 150 | 9.8 | **15,333** | 0.06 | 0.09 | 0.23 | 44% |  |
| QueryBuilder + slowQuery hook | 150 | 9.8 | **15,359** | 0.06 | 0.12 | 0.18 | 34% | 0 slow queries (>50ms) |

## Reactive UI Subscriber Fanout

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| insert() with 0 liveQuery subs | 50 | 28.1 | **1,779** | 0.41 | 0.81 | 7.99 | 192% |  |
| insert() with 10 liveQuery subs | 50 | 43.1 | **1,159** | 0.67 | 1.40 | 7.89 | 119% | 530 liveQuery re-executions triggered |
| insert() with 25 liveQuery subs | 50 | 50.1 | **997** | 0.75 | 1.89 | 7.74 | 103% | 1,325 liveQuery re-executions triggered |
| applyDeltas(100) + 0 liveQuery | 100 | 18.4 | **5,442** | — | — | — | — |  |
| applyDeltas(100) + 10 liveQuery | 100 | 14.0 | **7,146** | — | — | — | — | 10 liveQuery refreshes fired |
| TabCoordinator broadcast (4 tabs) | 2,500 | 4.6 | **546,245** | — | — | — | — | 7,500 cross-tab events delivered |

## Full-Text Search (FTS5)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| search.rebuildIndex() FTS5 | 1,500 | 12.4 | **121,240** | — | — | — | — |  |
| search.query() BM25 + hydration | 150 | 87.3 | **1,718** | 0.50 | 0.95 | 1.16 | 28% |  |
| search.query() FTS5-only | 150 | 60.0 | **2,500** | 0.33 | 0.64 | 0.87 | 33% |  |
| insert() with live FTS5 auto-index | 80 | 100.8 | **794** | 0.69 | 1.64 | 25.36 | 226% |  |

## Security (AES-256-GCM) & Audit Trail

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Plaintext insert + findById | 120 | 20.2 | **5,946** | 0.09 | 0.20 | 0.91 | 377% |  |
| AES-256-GCM FieldEncryptor roundtrip | 120 | 51.5 | **2,328** | 0.41 | 0.67 | 0.76 | 29% | +0.32ms p50 crypto overhead vs plaintext |
| AuditManager record + undo + redo | 60 | 26.5 | **2,262** | 0.33 | 0.52 | 5.23 | 143% |  |

## WAL Mixed Read/Write Contention

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Mixed UI reads + sync deltas + txs | 640 | 56.7 | **11,279** | 28.84 | 29.67 | 29.77 | 2% | read latency shown; 0 locking errors |

## Dataset Scaling & Maintenance

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Scale 1k rows: findById() | 80 | 0.7 | **108,006** | 0.01 | 0.01 | 0.03 | 29% | DB+WAL on disk: 1.06 MB |
| Scale 1k rows: findMany(25) | 80 | 24.2 | **3,306** | 0.27 | 0.51 | 0.93 | 41% |  |
| Scale 5k rows: findById() | 80 | 1.3 | **63,786** | 0.01 | 0.02 | 0.13 | 91% | DB+WAL on disk: 3.01 MB |
| Scale 5k rows: findMany(25) | 80 | 48.8 | **1,639** | 0.60 | 0.89 | 1.06 | 23% |  |
| Scale 15k rows: findById() | 80 | 0.7 | **115,423** | 0.01 | 0.01 | 0.03 | 27% | DB+WAL on disk: 15.04 MB |
| Scale 15k rows: findMany(25) | 80 | 117.2 | **683** | 1.44 | 2.02 | 2.44 | 19% |  |
| Crash recovery (PROCESSING->PENDING) | 300 | 1.3 | **240,442** | — | — | — | — | 300 pending restored, 0 stuck |
| maintenance.getStorageStats() | 1 | 0.5 | **1,893** | — | — | — | — | 7.23 MB (1851 pages) |
| maintenance.checkpoint(TRUNCATE) | 1 | 13.7 | **73** | — | — | — | — | 15.04 MB -> 7.26 MB |
| maintenance.vacuum() | 3,000 | 41.5 | **72,302** | — | — | — | — | disk: 11.60 MB (-23% vs pre-maintenance) |

## Subsystems (KV, Actions, Blobs, Export)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| kvStore set + get + delete | 100 | 8.4 | **11,948** | 0.08 | 0.13 | 0.17 | 29% |  |
| actions.enqueue() + cancel() | 80 | 12.4 | **6,459** | 0.09 | 0.15 | 4.58 | 323% |  |
| storage 16KB blob + SHA-256 | 40 | 16.4 | **2,446** | 0.27 | 0.51 | 3.72 | 133% |  |
| exportTablesToJson() | 1,100 | 3.3 | **338,868** | — | — | — | — | 489.0 KB JSON |
| importTablesFromJson() | 1,100 | 22.9 | **47,933** | — | — | — | — |  |

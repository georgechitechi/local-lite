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
| **Git Commit** | `46bc7bc` |
| **Timestamp** | 2026-12-04T09:43:01.904Z |

## Raw SQLite vs local-lite (Overhead Tax)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| [Raw SQLite] SELECT by PK | 150 | 1.1 | **131,441** | 0.01 | 0.01 | 0.04 | 74% |  |
| [local-lite] client.findById() | 150 | 2.9 | **51,123** | 0.01 | 0.03 | 0.09 | 79% | +0.008ms p50 vs raw SQLite (2.33x) |
| [Raw SQLite] Filtered + paginated | 150 | 67.5 | **2,222** | 0.44 | 0.70 | 0.87 | 33% |  |
| [local-lite] client.findMany() | 150 | 73.7 | **2,035** | 0.49 | 0.66 | 0.78 | 27% | +0.057ms p50 vs raw SQLite (1.13x) |
| [Raw SQLite] Single INSERT | 150 | 23.8 | **6,291** | 0.07 | 0.16 | 3.74 | 429% |  |
| [local-lite] insert() skipOutbox | 150 | 18.3 | **8,199** | 0.09 | 0.17 | 0.44 | 243% | +0.020ms p50 vs raw SQLite (1.29x) |
| [local-lite] insert() with outbox | 150 | 36.3 | **4,127** | 0.15 | 0.27 | 3.84 | 216% | +0.083ms p50 vs raw SQLite (2.22x — includes atomic outbox TX) |
| [Raw SQLite] Bulk TX (1000 rows) | 1,000 | 8.7 | **115,536** | — | — | — | — |  |
| [local-lite] insertMany (1000 rows) | 1,000 | 20.8 | **48,199** | — | — | — | — | 2.40x raw SQLite (8.7ms vs 20.8ms, includes outbox + events) |

## Cold Boot & Bulk Hydration

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| applyDeltasLocally() cold pull | 2,600 | 92.6 | **28,078** | — | — | — | — | 2,500 task events emitted |
| insertMany() with outbox | 2,500 | 50.0 | **50,008** | — | — | — | — | 2,500 outbox rows queued |
| insertMany() skipOutbox | 2,500 | 14.8 | **168,413** | — | — | — | — |  |
| client.batch() multi-table | 1,100 | 34.8 | **31,658** | — | — | — | — |  |

## Offline Writes & Outbox Coalescing

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| client.insert() optimistic write | 150 | 30.9 | **4,849** | 0.12 | 0.25 | 3.71 | 273% |  |
| client.update() optimistic write | 150 | 23.2 | **6,468** | 0.09 | 0.17 | 3.63 | 284% |  |
| Draft storm (coalesceOutbox: false) | 600 | 98.5 | **6,093** | — | — | — | — | outbox rows: 600/600 (0% compacted) |
| OutboxStore.getCounts() SQL agg | 150 | 5.2 | **29,046** | 0.03 | 0.05 | 0.09 | 25% |  |
| getOutboxRecords() paginated (50) | 150 | 18.6 | **8,087** | 0.11 | 0.20 | 0.24 | 31% |  |
| Draft storm (coalesceOutbox: true) | 600 | 105.4 | **5,691** | — | — | — | — | outbox rows: 100/600 (83% compacted) |

## End-to-End Self-Hosted Sync

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Device A outbox drain (push) | 600 | 27.4 | **21,883** | — | — | — | — | 12 HTTP push batches (50 ops/batch) |
| Device B full delta pull | 600 | 19.3 | **31,153** | — | — | — | — | 600 rows materialized on Device B |
| Two-device incremental roundtrip | 50 | 64.7 | **773** | 0.94 | 1.41 | 15.21 | 154% |  |
| Local-first UI write (80ms 4G net) | 10 | 1.3 | **7,444** | 0.13 | 0.17 | 0.17 | 11% | 663x faster UI response than blocking 4G REST (83.5ms) |
| Cloud-blocking write (80ms 4G net) | 10 | 855.1 | **12** | 83.48 | 96.11 | 96.11 | 5% |  |

## Conflict Resolution & CRDTs

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Conflict storm (last-write-wins) | 600 | 12.8 | **47,023** | — | — | — | — |  |
| Conflict storm (3-way field-merge) | 600 | 23.4 | **25,671** | — | — | — | — |  |
| CRDT merges (PN-Counter + LWW-Set) | 25,000 | 21.8 | **1,145,869** | — | — | — | — |  |

## Real-World App Queries

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| findById() PK lookup | 150 | 1.3 | **115,991** | 0.01 | 0.01 | 0.02 | 15% |  |
| findByIds() batched (25 ids) | 150 | 14.4 | **10,402** | 0.08 | 0.13 | 0.18 | 79% |  |
| findMany() filtered + paginated | 150 | 79.8 | **1,880** | 0.50 | 0.90 | 1.16 | 35% |  |
| QueryBuilder INNER JOIN + sort | 100 | 56.3 | **1,776** | 0.51 | 0.81 | 0.84 | 21% |  |
| QueryBuilder aggregate() KPIs | 150 | 51.8 | **2,893** | 0.30 | 0.45 | 0.47 | 28% |  |
| QueryBuilder .with() eager load | 60 | 56.5 | **1,061** | 0.88 | 1.45 | 1.53 | 17% | 1.12x faster p50 than N+1 (0.98ms) |
| Manual N+1 relation queries | 60 | 60.4 | **993** | 0.98 | 1.18 | 1.36 | 7% |  |
| QueryBuilder .prepare() reuse | 150 | 9.0 | **16,631** | 0.06 | 0.07 | 0.10 | 31% |  |

## Reactive UI Subscriber Fanout

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| insert() with 0 liveQuery subs | 50 | 28.3 | **1,769** | 0.43 | 0.74 | 7.04 | 166% |  |
| insert() with 10 liveQuery subs | 50 | 56.4 | **886** | 0.87 | 1.99 | 6.94 | 81% | 530 liveQuery re-executions triggered |
| insert() with 25 liveQuery subs | 50 | 146.7 | **341** | 2.51 | 6.23 | 10.06 | 55% | 1,325 liveQuery re-executions triggered |
| applyDeltas(100) + 0 liveQuery | 100 | 15.2 | **6,566** | — | — | — | — |  |
| applyDeltas(100) + 10 liveQuery | 100 | 24.1 | **4,147** | — | — | — | — | 10 liveQuery refreshes fired |

## Full-Text Search (FTS5)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| search.rebuildIndex() FTS5 | 1,500 | 11.2 | **133,555** | — | — | — | — |  |
| search.query() BM25 + hydration | 150 | 78.9 | **1,900** | 0.49 | 0.67 | 0.96 | 18% |  |
| search.query() FTS5-only | 150 | 59.6 | **2,518** | 0.33 | 0.70 | 0.93 | 33% |  |
| insert() with live FTS5 auto-index | 80 | 70.4 | **1,136** | 0.60 | 1.61 | 9.70 | 138% |  |

## Security (AES-256-GCM) & Audit Trail

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Plaintext insert + findById | 120 | 21.8 | **5,495** | 0.09 | 0.15 | 0.52 | 485% |  |
| AES-256-GCM FieldEncryptor roundtrip | 120 | 38.0 | **3,162** | 0.28 | 0.51 | 0.61 | 28% | +0.19ms p50 crypto overhead vs plaintext |
| AuditManager record + undo + redo | 60 | 27.4 | **2,194** | 0.34 | 0.57 | 5.00 | 131% |  |

## WAL Mixed Read/Write Contention

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Mixed UI reads + sync deltas + txs | 640 | 55.5 | **11,535** | 25.11 | 25.71 | 25.78 | 1% | read latency shown; 0 locking errors |

## Dataset Scaling & Maintenance

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Scale 1k rows: findById() | 80 | 0.7 | **116,397** | 0.01 | 0.01 | 0.03 | 30% | DB+WAL on disk: 1.06 MB |
| Scale 1k rows: findMany(25) | 80 | 21.5 | **3,728** | 0.26 | 0.43 | 0.53 | 29% |  |
| Scale 5k rows: findById() | 80 | 0.7 | **111,935** | 0.01 | 0.01 | 0.02 | 17% | DB+WAL on disk: 3.01 MB |
| Scale 5k rows: findMany(25) | 80 | 52.7 | **1,519** | 0.64 | 1.02 | 1.27 | 28% |  |
| Scale 15k rows: findById() | 80 | 0.8 | **103,266** | 0.01 | 0.02 | 0.02 | 26% | DB+WAL on disk: 15.04 MB |
| Scale 15k rows: findMany(25) | 80 | 118.4 | **676** | 1.45 | 2.08 | 2.32 | 20% |  |
| Crash recovery (PROCESSING->PENDING) | 300 | 1.1 | **266,501** | — | — | — | — | 300 pending restored, 0 stuck |
| maintenance.getStorageStats() | 1 | 0.5 | **1,979** | — | — | — | — | 7.23 MB (1851 pages) |
| maintenance.checkpoint(TRUNCATE) | 1 | 17.6 | **57** | — | — | — | — | 15.04 MB -> 7.26 MB |
| maintenance.vacuum() | 3,000 | 52.0 | **57,669** | — | — | — | — | disk: 11.60 MB (-23% vs pre-maintenance) |

## Subsystems (KV, Actions, Blobs, Export)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| kvStore set + get + delete | 100 | 8.1 | **12,347** | 0.07 | 0.12 | 0.15 | 26% |  |
| actions.enqueue() + cancel() | 80 | 15.6 | **5,130** | 0.09 | 0.14 | 7.87 | 444% |  |
| storage 16KB blob + SHA-256 | 40 | 15.2 | **2,641** | 0.24 | 0.57 | 3.55 | 138% |  |
| exportTablesToJson() | 1,100 | 3.2 | **344,590** | — | — | — | — | 489.0 KB JSON |
| importTablesFromJson() | 1,100 | 23.1 | **47,546** | — | — | — | — |  |

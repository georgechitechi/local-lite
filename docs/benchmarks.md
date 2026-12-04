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
| **Git Commit** | `3ccd298` |
| **Timestamp** | 2026-12-04T09:35:34.017Z |

## Raw SQLite vs local-lite (Overhead Tax)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| [Raw SQLite] SELECT by PK | 150 | 1.1 | **142,072** | 0.01 | 0.01 | 0.02 | 33% |  |
| [local-lite] client.findById() | 150 | 1.5 | **98,001** | 0.01 | 0.02 | 0.03 | 36% | +0.002ms p50 vs raw SQLite (1.33x) |
| [Raw SQLite] Filtered + paginated | 150 | 66.9 | **2,241** | 0.44 | 0.61 | 1.10 | 36% |  |
| [local-lite] client.findMany() | 150 | 78.5 | **1,910** | 0.53 | 0.78 | 0.87 | 28% | +0.088ms p50 vs raw SQLite (1.20x) |
| [Raw SQLite] Single INSERT | 150 | 33.0 | **4,552** | 0.07 | 0.30 | 3.65 | 507% |  |
| [local-lite] insert() skipOutbox | 150 | 18.5 | **8,111** | 0.08 | 0.15 | 0.50 | 288% | +0.010ms p50 vs raw SQLite (1.14x) |
| [local-lite] insert() with outbox | 150 | 37.9 | **3,960** | 0.15 | 0.32 | 4.40 | 231% | +0.073ms p50 vs raw SQLite (1.99x — includes atomic outbox TX) |
| [Raw SQLite] Bulk TX (1000 rows) | 1,000 | 9.0 | **111,115** | — | — | — | — |  |
| [local-lite] insertMany (1000 rows) | 1,000 | 21.2 | **47,092** | — | — | — | — | 2.36x raw SQLite (9.0ms vs 21.2ms, includes outbox + events) |

## Cold Boot & Bulk Hydration

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| applyDeltasLocally() cold pull | 2,600 | 110.6 | **23,505** | — | — | — | — | 2,500 task events emitted |
| insertMany() with outbox | 2,500 | 46.2 | **54,123** | — | — | — | — | 2,500 outbox rows queued |
| insertMany() skipOutbox | 2,500 | 20.5 | **122,021** | — | — | — | — |  |
| client.batch() multi-table | 1,100 | 36.8 | **29,931** | — | — | — | — |  |

## Offline Writes & Outbox Coalescing

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| client.insert() optimistic write | 150 | 35.8 | **4,193** | 0.12 | 0.30 | 4.25 | 312% |  |
| client.update() optimistic write | 150 | 23.6 | **6,347** | 0.09 | 0.17 | 4.12 | 301% |  |
| Draft storm (coalesceOutbox: false) | 600 | 99.4 | **6,037** | — | — | — | — | outbox rows: 600/600 (0% compacted) |
| OutboxStore.getCounts() SQL agg | 150 | 4.9 | **30,612** | 0.03 | 0.04 | 0.05 | 12% |  |
| getOutboxRecords() paginated (50) | 150 | 24.5 | **6,122** | 0.16 | 0.23 | 0.41 | 32% |  |
| Draft storm (coalesceOutbox: true) | 600 | 98.5 | **6,091** | — | — | — | — | outbox rows: 100/600 (83% compacted) |

## End-to-End Self-Hosted Sync

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Device A outbox drain (push) | 600 | 19.4 | **30,967** | — | — | — | — | 12 HTTP push batches (50 ops/batch) |
| Device B full delta pull | 600 | 12.9 | **46,584** | — | — | — | — | 600 rows materialized on Device B |
| Two-device incremental roundtrip | 50 | 41.3 | **1,211** | 0.64 | 0.81 | 9.75 | 155% |  |
| Local-first UI write (80ms 4G net) | 10 | 3.7 | **2,686** | 0.08 | 2.80 | 2.80 | 218% | 1147x faster UI response than blocking 4G REST (95.2ms) |
| Cloud-blocking write (80ms 4G net) | 10 | 944.6 | **11** | 95.20 | 107.82 | 107.82 | 8% |  |

## Conflict Resolution & CRDTs

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Conflict storm (last-write-wins) | 600 | 111.2 | **5,394** | — | — | — | — |  |
| Conflict storm (3-way field-merge) | 600 | 32.4 | **18,495** | — | — | — | — |  |
| CRDT merges (PN-Counter + LWW-Set) | 25,000 | 20.6 | **1,216,160** | — | — | — | — |  |

## Real-World App Queries

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| findById() PK lookup | 150 | 1.2 | **120,724** | 0.01 | 0.01 | 0.01 | 5% |  |
| findByIds() batched (25 ids) | 150 | 10.8 | **13,819** | 0.07 | 0.08 | 0.16 | 72% |  |
| findMany() filtered + paginated | 150 | 73.4 | **2,042** | 0.48 | 0.69 | 0.79 | 25% |  |
| QueryBuilder INNER JOIN + sort | 100 | 75.9 | **1,317** | 0.72 | 1.12 | 1.28 | 30% |  |
| QueryBuilder aggregate() KPIs | 150 | 52.9 | **2,837** | 0.31 | 0.51 | 0.71 | 32% |  |
| QueryBuilder .with() eager load | 60 | 62.9 | **955** | 0.94 | 1.54 | 1.67 | 21% | 1.09x faster p50 than N+1 (1.03ms) |
| Manual N+1 relation queries | 60 | 66.6 | **900** | 1.03 | 1.45 | 1.66 | 15% |  |
| QueryBuilder .prepare() reuse | 150 | 9.8 | **15,371** | 0.06 | 0.11 | 0.23 | 39% |  |

## Reactive UI Subscriber Fanout

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| insert() with 0 liveQuery subs | 50 | 31.2 | **1,601** | 0.42 | 1.04 | 8.89 | 193% |  |
| insert() with 10 liveQuery subs | 50 | 56.2 | **890** | 0.88 | 1.86 | 8.37 | 96% | 530 liveQuery re-executions triggered |
| insert() with 25 liveQuery subs | 50 | 123.8 | **404** | 1.61 | 2.67 | 37.69 | 204% | 1,325 liveQuery re-executions triggered |
| applyDeltas(100) + 0 liveQuery | 100 | 24.1 | **4,148** | — | — | — | — |  |
| applyDeltas(100) + 10 liveQuery | 100 | 15.8 | **6,326** | — | — | — | — | 10 liveQuery refreshes fired (un-batched) |

## Full-Text Search (FTS5)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| search.rebuildIndex() FTS5 | 1,500 | 11.5 | **130,780** | — | — | — | — |  |
| search.query() BM25 + hydration | 150 | 81.2 | **1,848** | 0.48 | 0.74 | 0.96 | 21% |  |
| search.query() FTS5-only | 150 | 57.7 | **2,602** | 0.33 | 0.63 | 0.74 | 30% |  |
| insert() with live FTS5 auto-index | 80 | 104.1 | **768** | 0.59 | 1.92 | 45.87 | 387% |  |

## Security (AES-256-GCM) & Audit Trail

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Plaintext insert + findById | 120 | 23.1 | **5,198** | 0.10 | 0.19 | 0.66 | 449% |  |
| AES-256-GCM FieldEncryptor roundtrip | 120 | 52.7 | **2,277** | 0.44 | 0.62 | 0.71 | 25% | +0.34ms p50 crypto overhead vs plaintext |
| AuditManager record + undo + redo | 60 | 28.6 | **2,095** | 0.35 | 0.70 | 4.99 | 126% |  |

## WAL Mixed Read/Write Contention

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Mixed UI reads + sync deltas + txs | 640 | 61.3 | **10,443** | 25.98 | 26.57 | 26.64 | 1% | read latency shown; 0 locking errors |

## Dataset Scaling & Maintenance

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Scale 1k rows: findById() | 80 | 0.7 | **115,340** | 0.01 | 0.01 | 0.03 | 30% | DB+WAL on disk: 1.06 MB |
| Scale 1k rows: findMany(25) | 80 | 20.3 | **3,939** | 0.26 | 0.37 | 0.56 | 26% |  |
| Scale 5k rows: findById() | 80 | 0.7 | **113,636** | 0.01 | 0.01 | 0.02 | 18% | DB+WAL on disk: 3.01 MB |
| Scale 5k rows: findMany(25) | 80 | 51.7 | **1,547** | 0.62 | 1.04 | 1.12 | 27% |  |
| Scale 15k rows: findById() | 80 | 1.1 | **71,878** | 0.01 | 0.04 | 0.10 | 91% | DB+WAL on disk: 15.04 MB |
| Scale 15k rows: findMany(25) | 80 | 119.4 | **670** | 1.44 | 2.24 | 2.50 | 21% |  |
| Crash recovery (PROCESSING->PENDING) | 300 | 1.5 | **201,599** | — | — | — | — | 300 pending restored, 0 stuck |
| maintenance.getStorageStats() | 1 | 0.5 | **2,103** | — | — | — | — | 7.23 MB (1851 pages) |
| maintenance.checkpoint(TRUNCATE) | 1 | 14.1 | **71** | — | — | — | — | 15.04 MB -> 7.26 MB |
| maintenance.vacuum() | 3,000 | 47.2 | **63,527** | — | — | — | — | disk: 11.60 MB (-23% vs pre-maintenance) |

## Subsystems (KV, Actions, Blobs, Export)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| kvStore set + get + delete | 100 | 8.7 | **11,479** | 0.07 | 0.17 | 0.20 | 37% |  |
| actions.enqueue() + cancel() | 80 | 13.3 | **6,036** | 0.08 | 0.18 | 5.37 | 354% |  |
| storage 16KB blob + SHA-256 | 40 | 16.8 | **2,376** | 0.25 | 0.63 | 3.60 | 126% |  |
| exportTablesToJson() | 1,100 | 3.6 | **306,903** | — | — | — | — | 489.0 KB JSON |
| importTablesFromJson() | 1,100 | 23.3 | **47,121** | — | — | — | — |  |

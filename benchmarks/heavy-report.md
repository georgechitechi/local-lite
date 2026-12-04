# local-lite Real-World Benchmark Results

## Environment

| Metric | Value |
| :--- | :--- |
| **Node.js** | `v26.13.1` |
| **OS / Arch** | win32 10.0.26300 (`x64`) |
| **CPU** | 13th Gen Intel(R) Core(TM) i7-13620H (16 cores) |
| **RAM** | 15.67 GB |
| **SQLite Mode** | `disk` (WAL + synchronous=NORMAL) |
| **Workload Scale** | `heavy` |
| **Git Commit** | `a47ab8e` |
| **Timestamp** | 2026-12-04T14:59:20.682Z |

## Raw SQLite vs local-lite (Overhead Tax)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| [Raw SQLite] SELECT by PK | 300 | 3.1 | **97,182** | 0.01 | 0.01 | 0.04 | 117% |  |
| [local-lite] client.findById() | 300 | 3.0 | **100,986** | 0.01 | 0.01 | 0.02 | 25% | +0.000ms p50 vs raw SQLite (1.00x) |
| [Raw SQLite] Filtered + paginated | 300 | 355.5 | **844** | 1.08 | 1.88 | 2.40 | 33% |  |
| [local-lite] client.findMany() | 300 | 393.1 | **763** | 1.29 | 1.95 | 2.13 | 27% | +0.202ms p50 vs raw SQLite (1.19x) |
| [Raw SQLite] Single INSERT | 300 | 36.4 | **8,243** | 0.06 | 0.12 | 0.55 | 388% |  |
| [local-lite] insert() skipOutbox | 300 | 38.3 | **7,842** | 0.08 | 0.14 | 0.47 | 281% | +0.014ms p50 vs raw SQLite (1.23x) |
| [local-lite] insert() with outbox | 300 | 82.9 | **3,617** | 0.16 | 0.45 | 4.61 | 223% | +0.100ms p50 vs raw SQLite (2.61x — includes atomic outbox TX) |
| [Raw SQLite] Bulk TX (1000 rows) | 1,000 | 9.2 | **108,598** | — | — | — | — |  |
| [local-lite] insertMany (1000 rows) | 1,000 | 30.9 | **32,378** | — | — | — | — | 3.35x raw SQLite (9.2ms vs 30.9ms, includes outbox + events) |

## Cold Boot & Bulk Hydration

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| applyDeltasLocally() cold pull | 10,250 | 392.0 | **26,146** | — | — | — | — | 10,000 task events emitted |
| insertMany() with outbox | 10,000 | 179.3 | **55,786** | — | — | — | — | 10,000 outbox rows queued |
| insertMany() skipOutbox | 10,000 | 89.0 | **112,350** | — | — | — | — |  |
| client.batch() multi-table | 1,250 | 28.2 | **44,375** | — | — | — | — |  |

## Offline Writes & Outbox Coalescing

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| client.insert() optimistic write | 300 | 56.7 | **5,288** | 0.12 | 0.24 | 3.20 | 240% |  |
| client.update() optimistic write | 300 | 44.7 | **6,711** | 0.10 | 0.18 | 0.63 | 261% |  |
| Draft storm (coalesceOutbox: false) | 1,998 | 276.4 | **7,229** | — | — | — | — | outbox rows: 1998/1998 (0% compacted) |
| OutboxStore.getCounts() SQL agg | 300 | 28.1 | **10,663** | 0.09 | 0.10 | 0.20 | 34% |  |
| getOutboxRecords() paginated (50) | 300 | 36.4 | **8,233** | 0.10 | 0.20 | 0.42 | 51% |  |
| Draft storm (coalesceOutbox: true) | 1,998 | 319.0 | **6,263** | — | — | — | — | outbox rows: 333/1998 (83% compacted) |

## End-to-End Self-Hosted Sync

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Device A outbox drain (push) | 2,000 | 104.7 | **19,095** | — | — | — | — | 40 HTTP push batches (50 ops/batch) |
| Device A outbox drain (gzip) | 2,000 | 149.4 | **13,387** | — | — | — | — | 155.0 KB wire vs 940.6 KB raw (84% smaller) |
| Device B full delta pull | 2,000 | 55.4 | **36,101** | — | — | — | — | 2,000 rows materialized on Device B |
| Two-device incremental roundtrip | 50 | 52.8 | **947** | 0.92 | 1.10 | 7.53 | 88% |  |
| Local-first UI write (80ms 4G net) | 10 | 8.2 | **1,222** | 0.16 | 6.05 | 6.05 | 214% | 603x faster UI response than blocking 4G REST (95.8ms) |
| Cloud-blocking write (80ms 4G net) | 10 | 936.3 | **11** | 95.82 | 97.39 | 97.39 | 5% |  |

## Conflict Resolution & CRDTs

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Conflict storm (last-write-wins) | 2,000 | 56.1 | **35,635** | — | — | — | — |  |
| Conflict storm (3-way field-merge) | 2,000 | 94.7 | **21,119** | — | — | — | — |  |
| ConflictQueueManager capture+resolve | 200 | 29.0 | **6,904** | — | — | — | — | 100 conflicts queued & resolved |
| CRDT merges (PN-Counter + LWW-Set) | 100,000 | 41.3 | **2,420,001** | — | — | — | — |  |

## Real-World App Queries

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| findById() PK lookup | 300 | 2.6 | **113,272** | 0.01 | 0.01 | 0.01 | 33% |  |
| findByIds() batched (25 ids) | 300 | 20.1 | **14,887** | 0.06 | 0.09 | 0.15 | 28% |  |
| findMany() filtered + paginated | 300 | 350.6 | **856** | 1.13 | 1.70 | 2.23 | 26% |  |
| QueryBuilder INNER JOIN + sort | 100 | 182.9 | **547** | 1.71 | 2.35 | 2.56 | 14% |  |
| QueryBuilder aggregate() KPIs | 300 | 351.7 | **853** | 1.10 | 1.51 | 1.76 | 13% |  |
| QueryBuilder .with() eager load | 60 | 88.4 | **679** | 1.40 | 1.83 | 1.94 | 11% | 1.05x faster p50 than N+1 (1.47ms) |
| Manual N+1 relation queries | 60 | 94.3 | **636** | 1.47 | 2.01 | 2.23 | 12% |  |
| QueryBuilder .prepare() reuse | 300 | 24.2 | **12,382** | 0.07 | 0.11 | 0.22 | 54% |  |
| QueryBuilder + slowQuery hook | 300 | 24.0 | **12,518** | 0.07 | 0.12 | 0.17 | 42% | 0 slow queries (>50ms) |

## Reactive UI Subscriber Fanout

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| insert() with 0 liveQuery subs | 50 | 44.6 | **1,121** | 0.40 | 1.63 | 19.33 | 299% |  |
| insert() with 10 liveQuery subs | 50 | 47.4 | **1,055** | 0.74 | 1.27 | 9.15 | 127% | 530 liveQuery re-executions triggered |
| insert() with 25 liveQuery subs | 50 | 54.5 | **917** | 0.86 | 1.72 | 10.14 | 121% | 1,325 liveQuery re-executions triggered |
| applyDeltas(100) + 0 liveQuery | 100 | 15.7 | **6,382** | — | — | — | — |  |
| applyDeltas(100) + 10 liveQuery | 100 | 31.1 | **3,218** | — | — | — | — | 10 liveQuery refreshes fired |
| TabCoordinator broadcast (4 tabs) | 10,000 | 7.3 | **1,372,816** | — | — | — | — | 30,000 cross-tab events delivered |

## Full-Text Search (FTS5)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| search.rebuildIndex() FTS5 | 5,000 | 52.6 | **95,066** | — | — | — | — |  |
| search.query() BM25 + hydration | 300 | 321.9 | **932** | 0.90 | 1.73 | 2.17 | 31% |  |
| search.query() FTS5-only | 300 | 261.4 | **1,148** | 0.74 | 1.32 | 1.88 | 33% |  |
| insert() with live FTS5 auto-index | 80 | 138.4 | **578** | 1.33 | 2.41 | 9.48 | 76% |  |

## Security (AES-256-GCM) & Audit Trail

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Plaintext insert + findById | 120 | 18.0 | **6,676** | 0.09 | 0.18 | 0.85 | 309% |  |
| AES-256-GCM FieldEncryptor roundtrip | 120 | 46.7 | **2,569** | 0.41 | 0.56 | 0.61 | 27% | +0.32ms p50 crypto overhead vs plaintext |
| AuditManager record + undo + redo | 60 | 27.4 | **2,193** | 0.34 | 0.73 | 4.39 | 117% |  |

## WAL Mixed Read/Write Contention

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Mixed UI reads + sync deltas + txs | 940 | 206.2 | **4,559** | 190.09 | 191.44 | 191.57 | 0% | read latency shown; 0 locking errors |

## Dataset Scaling & Maintenance

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Scale 2.5k rows: findById() | 80 | 0.7 | **118,906** | 0.01 | 0.01 | 0.02 | 18% | DB+WAL on disk: 1.76 MB |
| Scale 2.5k rows: findMany(25) | 80 | 34.2 | **2,339** | 0.42 | 0.65 | 0.87 | 31% |  |
| Scale 10k rows: findById() | 80 | 0.7 | **114,761** | 0.01 | 0.01 | 0.01 | 12% | DB+WAL on disk: 10.21 MB |
| Scale 10k rows: findMany(25) | 80 | 85.4 | **937** | 1.08 | 1.37 | 1.68 | 18% |  |
| Scale 25k rows: findById() | 80 | 0.6 | **124,397** | 0.01 | 0.01 | 0.02 | 17% | DB+WAL on disk: 19.43 MB |
| Scale 25k rows: findMany(25) | 80 | 182.8 | **438** | 2.31 | 2.79 | 4.93 | 19% |  |
| Crash recovery (PROCESSING->PENDING) | 300 | 0.7 | **419,346** | — | — | — | — | 300 pending restored, 0 stuck |
| maintenance.getStorageStats() | 1 | 0.6 | **1,808** | — | — | — | — | 11.84 MB (3030 pages) |
| maintenance.checkpoint(TRUNCATE) | 1 | 19.1 | **52** | — | — | — | — | 19.43 MB -> 11.87 MB |
| maintenance.vacuum() | 5,000 | 69.7 | **71,783** | — | — | — | — | disk: 18.78 MB (-3% vs pre-maintenance) |

## Subsystems (KV, Actions, Blobs, Export)

| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| kvStore set + get + delete | 100 | 8.4 | **11,885** | 0.07 | 0.14 | 0.19 | 34% |  |
| actions.enqueue() + cancel() | 80 | 15.3 | **5,239** | 0.08 | 0.15 | 7.52 | 433% |  |
| storage 16KB blob + SHA-256 | 40 | 17.1 | **2,342** | 0.25 | 0.66 | 4.71 | 164% |  |
| exportTablesToJson() | 1,250 | 3.5 | **359,278** | — | — | — | — | 517.7 KB JSON |
| importTablesFromJson() | 1,250 | 23.4 | **53,424** | — | — | — | — |  |

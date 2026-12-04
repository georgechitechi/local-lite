# local-lite Real-World Benchmarks

This directory contains an end-to-end, reproducible benchmark suite built on Node's native `node:sqlite` (`DatabaseSync`) engine. By default it runs against **on-disk WAL-mode SQLite** (`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`) with a deterministic multi-table relational dataset (`projects`, `tasks`, `comments`).

## Quick Start

```bash
# Run standard scale (on-disk WAL SQLite)
npm run bench

# Fast smoke run
npm run bench:quick

# Heavy dataset (10,000+ rows)
npm run bench:heavy

# Isolate JS/adapter overhead using :memory: SQLite
npm run bench:memory
```

## CLI Options

```bash
node benchmarks/run.ts [options]
```

| Option | Description |
| :--- | :--- |
| `--scale <quick\|standard\|heavy>` | Workload size (default: `standard`) |
| `--mode <disk\|memory>` | SQLite storage mode (default: `disk` with WAL) |
| `--suite <id1,id2,...>` | Run specific suites only (comma-separated) |
| `--json <path>` | Export structured JSON report (environment + percentiles + ops/sec) |
| `--markdown <path>` | Export Markdown report table |
| `--baseline <path>` | Compare current run against a saved JSON baseline |
| `--fail-on-regression <pct>` | Exit with code `1` if any benchmark regresses more than `<pct>%` |
| `--list` | List all available benchmark suites |

## Regression Checking Example

```bash
# Save a baseline before making changes
node benchmarks/run.ts --scale standard --json benchmarks/baseline.json

# Compare after making changes (fails if any benchmark is >15% slower)
node benchmarks/run.ts --scale standard --baseline benchmarks/baseline.json --fail-on-regression 15
```

## Suites Included (12 Suites, 63 Benchmarks)

1. **`raw-baseline`** — Side-by-side overhead comparison of raw `node:sqlite` prepared statements vs `local-lite` (`findById`, `findMany`, single `insert`, bulk `insertMany`).
2. **`hydration`** — Cold boot delta pull (`applyDeltasLocally`), `insertMany()` with/without outbox, and multi-table atomic `client.batch()`.
3. **`offline-outbox`** — Optimistic `client.insert()` and `client.update()` latency (p50/p95/p99), outbox coalescing compaction under rapid draft storms, and outbox SQL aggregation/pagination.
4. **`sync-e2e`** — Two real `LocalFirstClient` instances syncing over `SelfHostedRemoteAdapter` <-> `createSyncEndpoint()` (HTTP JSON framing, auth, 50-op outbox batches, cursor delta pull, incremental roundtrips, plus an 80ms 4G RTT local-first UX comparison).
5. **`conflicts`** — 100% conflict storms during `applyDeltasLocally()` comparing `lastWriteWinsResolver` vs `createFieldMergeResolver` (3-way merge + `set-union`/`max` rules), plus pure PN-Counter & LWW-Element-Set CRDT merge throughput.
6. **`queries`** — `findById`, batched `findByIds`, filtered/paginated `findMany`, `QueryBuilder` INNER JOIN, `client.aggregate()` KPIs, eager `.with()` vs manual N+1, and `.prepare()` query reuse.
7. **`reactive-fanout`** — Write latency and bulk `applyDeltasLocally()` fanout with 0, 10, and 25 active `subscribeLiveQuery()` UI subscribers.
8. **`search`** — SQLite FTS5 `rebuildIndex()`, BM25 ranked `query()` (with and without row hydration + snippets), and live incremental auto-indexing on `insert()`.
9. **`security-audit`** — Plaintext vs `FieldEncryptor` (AES-256-GCM) write/read roundtrip overhead, and `AuditManager` `record()` + `undo()` + `redo()` cycles.
10. **`concurrency`** — Mixed UI reads (`findById`, `findMany`, `count`) executing concurrently with background `applyDeltasLocally()` and serialized `client.transaction()` writes in WAL mode.
11. **`scaling-maintenance`** — Latency and on-disk `.db + -wal` footprint across 1k → 5k → 15k+ rows, plus crash recovery (`resetStaleProcessing`), `getStorageStats()`, `checkpoint('TRUNCATE')`, and `vacuum()`.
12. **`subsystems`** — `kvStore` set/get/delete, `actions` enqueue/cancel/prune, `storage` 16 KB SHA-256 blobs, and `exportTablesToJson()` / `importTablesFromJson()`.

import { DatabaseSync } from 'node:sqlite';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { NodeSQLiteAdapter } from '../dist/adapters/local/node-sqlite.js';
import { LocalFirstClient } from '../dist/core/client.js';
import { MemoryDemoRemoteAdapter } from '../dist/adapters/remote/demo.js';
import { DefaultNetworkStatusProvider } from '../dist/adapters/network/index.js';
import type { LocalFirstClientConfig } from '../dist/core/client.js';

export type BenchmarkScale = 'quick' | 'standard' | 'heavy';
export type StorageMode = 'disk' | 'memory';

export interface ScaleConfig {
  name: BenchmarkScale;
  /** Number of rows for bulk hydration & query dataset */
  datasetSize: number;
  /** Number of projects in relational dataset */
  projectCount: number;
  /** Number of iterations for per-op latency benchmarks */
  latencyIterations: number;
  /** Number of warmup iterations */
  warmupIterations: number;
  /** Number of mutations in sync / outbox / conflict benchmarks */
  syncBatchSize: number;
  /** Number of documents indexed for FTS5 search */
  searchDocCount: number;
}

export const SCALE_CONFIGS: Record<BenchmarkScale, ScaleConfig> = {
  quick: {
    name: 'quick',
    datasetSize: 500,
    projectCount: 25,
    latencyIterations: 40,
    warmupIterations: 5,
    syncBatchSize: 150,
    searchDocCount: 300,
  },
  standard: {
    name: 'standard',
    datasetSize: 2500,
    projectCount: 100,
    latencyIterations: 150,
    warmupIterations: 15,
    syncBatchSize: 600,
    searchDocCount: 1500,
  },
  heavy: {
    name: 'heavy',
    datasetSize: 10000,
    projectCount: 250,
    latencyIterations: 300,
    warmupIterations: 25,
    syncBatchSize: 2000,
    searchDocCount: 5000,
  },
};

export interface LatencyStats {
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  meanMs: number;
  stdDevMs: number;
  cvPct: number;
  iqrMs: number;
}

export interface BenchmarkEntry {
  suite: string;
  name: string;
  description: string;
  operations: number;
  totalMs: number;
  opsPerSec: number;
  latency?: LatencyStats;
  heapDeltaKb?: number;
  diskFootprintKb?: number;
  note?: string;
}

export interface EnvironmentInfo {
  nodeVersion: string;
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalMemoryGb: number;
  storageMode: StorageMode;
  scale: BenchmarkScale;
  timestamp: string;
  gitSha: string;
}

export interface BenchmarkReport {
  version: 1;
  environment: EnvironmentInfo;
  totalDurationMs: number;
  results: BenchmarkEntry[];
}

export interface ScenarioContext {
  scale: ScaleConfig;
  storageMode: StorageMode;
}

export interface BenchmarkScenario {
  id: string;
  title: string;
  description: string;
  run: (ctx: ScenarioContext) => Promise<BenchmarkEntry[]>;
}

/** Deterministic PRNG (Mulberry32) so datasets are reproducible across runs. */
export function createRng(seed = 0x10ca117e): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

export function computeLatencyStats(samples: number[]): LatencyStats {
  if (samples.length === 0) {
    return {
      minMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
      stdDevMs: 0,
      cvPct: 0,
      iqrMs: 0,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / sorted.length;
  const variance =
    sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / sorted.length;
  const stdDev = Math.sqrt(variance);
  const cvPct = mean > 0 ? (stdDev / mean) * 100 : 0;
  const iqr = percentile(sorted, 75) - percentile(sorted, 25);
  return {
    minMs: round3(sorted[0]),
    p50Ms: round3(percentile(sorted, 50)),
    p95Ms: round3(percentile(sorted, 95)),
    p99Ms: round3(percentile(sorted, 99)),
    maxMs: round3(sorted[sorted.length - 1]),
    meanMs: round3(mean),
    stdDevMs: round3(stdDev),
    cvPct: round2(cvPct),
    iqrMs: round3(iqr),
  };
}

/** Triggers V8 GC if launched with --expose-gc and yields briefly so prior scenarios don't pollute p99. */
export async function maybeGC(): Promise<void> {
  const g = globalThis as unknown as { gc?: () => void };
  if (typeof g.gc === 'function') {
    g.gc();
  }
  await new Promise((r) => setTimeout(r, 5));
}

/** Returns total on-disk footprint (.db + -wal + -shm) in KB, or 0 for :memory: databases. */
export function getDbFootprintKb(db: BenchDatabase): number {
  if (!db.filePath) return 0;
  let totalBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      totalBytes += statSync(`${db.filePath}${suffix}`).size;
    } catch {
      // file may not exist
    }
  }
  return round2(totalBytes / 1024);
}

/**
 * Measures per-operation latency over `iterations` runs (after `warmup` untimed runs).
 */
export async function measureLatency(options: {
  suite: string;
  name: string;
  description: string;
  iterations: number;
  warmup?: number;
  fn: (index: number) => Promise<void>;
  note?: string;
}): Promise<BenchmarkEntry> {
  const warmup = options.warmup ?? 5;
  for (let i = 0; i < warmup; i++) {
    await options.fn(-1 - i);
  }

  const heapBefore = process.memoryUsage().heapUsed;
  const samples: number[] = new Array(options.iterations);
  const totalStart = performance.now();

  for (let i = 0; i < options.iterations; i++) {
    const start = performance.now();
    await options.fn(i);
    samples[i] = performance.now() - start;
  }

  const totalMs = Math.max(0.01, performance.now() - totalStart);
  const heapDeltaKb = round2(
    (process.memoryUsage().heapUsed - heapBefore) / 1024,
  );
  const stats = computeLatencyStats(samples);

  return {
    suite: options.suite,
    name: options.name,
    description: options.description,
    operations: options.iterations,
    totalMs: round2(totalMs),
    opsPerSec: Math.round((options.iterations / totalMs) * 1000),
    latency: stats,
    heapDeltaKb,
    note: options.note,
  };
}

/**
 * Measures a single bulk/throughput workload (e.g. ingesting 2,500 rows or syncing 600 ops).
 */
export async function measureWorkload(options: {
  suite: string;
  name: string;
  description: string;
  operations: number;
  fn: () => Promise<string | void>;
  note?: string;
}): Promise<BenchmarkEntry> {
  const heapBefore = process.memoryUsage().heapUsed;
  const start = performance.now();
  const dynamicNote = await options.fn();
  const totalMs = Math.max(0.01, performance.now() - start);
  const heapDeltaKb = round2(
    (process.memoryUsage().heapUsed - heapBefore) / 1024,
  );

  return {
    suite: options.suite,
    name: options.name,
    description: options.description,
    operations: options.operations,
    totalMs: round2(totalMs),
    opsPerSec: Math.round((options.operations / totalMs) * 1000),
    heapDeltaKb,
    note: dynamicNote ?? options.note,
  };
}

export interface BenchDatabase {
  raw: DatabaseSync;
  adapter: NodeSQLiteAdapter;
  filePath: string | null;
  cleanup: () => void;
}

/**
 * Opens a real SQLite database (either on-disk WAL mode or in-memory).
 */
export function createBenchDatabase(
  mode: StorageMode,
  label: string,
): BenchDatabase {
  let dir: string | null = null;
  let filePath: string | null = null;
  let raw: DatabaseSync;

  if (mode === 'disk') {
    dir = mkdtempSync(path.join(tmpdir(), `local-lite-bench-${label}-`));
    filePath = path.join(dir, 'app.db');
    raw = new DatabaseSync(filePath);
    raw.exec('PRAGMA journal_mode = WAL;');
    raw.exec('PRAGMA synchronous = NORMAL;');
    raw.exec('PRAGMA cache_size = -16000;');
    raw.exec('PRAGMA temp_store = MEMORY;');
    raw.exec('PRAGMA busy_timeout = 5000;');
  } else {
    raw = new DatabaseSync(':memory:');
  }

  const adapter = new NodeSQLiteAdapter(raw);
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      adapter.close();
    } catch {
      // ignore
    }
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore Windows file-lock races on temp cleanup
      }
    }
  };

  return { raw, adapter, filePath, cleanup };
}

export async function createBenchClient(
  mode: StorageMode,
  label: string,
  overrides: Partial<LocalFirstClientConfig> = {},
): Promise<{
  db: BenchDatabase;
  client: LocalFirstClient;
  remote: MemoryDemoRemoteAdapter;
  cleanup: () => Promise<void>;
}> {
  const db = createBenchDatabase(mode, label);
  await createRealisticSchema(db.adapter);
  const remote = new MemoryDemoRemoteAdapter(0);
  const client = new LocalFirstClient({
    local: db.adapter,
    remote,
    network: new DefaultNetworkStatusProvider(false),
    autoSchema: true,
    autoStart: false,
    logger: false,
    ...overrides,
  });
  await client.initialize();

  return {
    db,
    client,
    remote,
    cleanup: async () => {
      try {
        await client.close();
      } catch {
        // ignore
      }
      db.cleanup();
    },
  };
}

// ---------------------------------------------------------------------------
// Realistic Multi-Table SaaS / Field-Ops Domain Data Generator
// ---------------------------------------------------------------------------

const STATUSES = ['backlog', 'todo', 'in_progress', 'review', 'done'] as const;
const PRIORITIES = [1, 2, 3, 4, 5] as const;
const LABELS = [
  'sync',
  'offline',
  'mobile',
  'billing',
  'security',
  'performance',
  'ux',
  'backend',
  'sqlite',
  'urgent',
] as const;
const VERBS = [
  'Implement',
  'Optimize',
  'Investigate',
  'Refactor',
  'Audit',
  'Migrate',
  'Stabilize',
  'Benchmark',
  'Verify',
  'Design',
] as const;
const NOUNS = [
  'outbox coalescing queue',
  'SQLite WAL checkpointing',
  'offline invoice sync',
  'field-level conflict resolver',
  'encrypted customer records',
  'delta cursor pagination',
  'FTS5 search index',
  'mobile attachment upload',
  'multi-tenant workspace scope',
  'live query subscription',
] as const;

export interface ProjectRow {
  id: string;
  workspace_id: string;
  name: string;
  status: string;
  budget: number;
  tags: string;
  created_at: number;
  updated_at: number;
}

export interface TaskRow {
  id: string;
  project_id: string;
  assignee_id: string;
  title: string;
  description: string;
  status: string;
  priority: number;
  story_points: number;
  labels: string;
  due_at: number;
  created_at: number;
  updated_at: number;
}

export interface CommentRow {
  id: string;
  task_id: string;
  author_id: string;
  body: string;
  created_at: number;
  updated_at: number;
}

export function generateRealisticDataset(
  projectCount: number,
  taskCount: number,
  commentsPerTask = 1,
): {
  projects: ProjectRow[];
  tasks: TaskRow[];
  comments: CommentRow[];
} {
  const rng = createRng(42);
  const baseTs = 1760000000000;

  const projects: ProjectRow[] = Array.from(
    { length: projectCount },
    (_, i) => {
      const ts = baseTs + i * 60_000;
      return {
        id: `proj-${String(i).padStart(5, '0')}`,
        workspace_id: `ws-${i % 5}`,
        name: `Project ${VERBS[i % VERBS.length]} #${i + 1}`,
        status: i % 5 === 0 ? 'archived' : 'active',
        budget: Math.round((5000 + rng() * 95000) * 100) / 100,
        tags: JSON.stringify([
          LABELS[i % LABELS.length],
          LABELS[(i + 3) % LABELS.length],
        ]),
        created_at: ts,
        updated_at: ts + 1000,
      };
    },
  );

  const tasks: TaskRow[] = Array.from({ length: taskCount }, (_, i) => {
    const ts = baseTs + i * 1000;
    const verb = VERBS[Math.floor(rng() * VERBS.length)];
    const noun = NOUNS[Math.floor(rng() * NOUNS.length)];
    const status = STATUSES[Math.floor(rng() * STATUSES.length)];
    const priority = PRIORITIES[Math.floor(rng() * PRIORITIES.length)];
    const projectIdx = i % projectCount;
    return {
      id: `task-${String(i).padStart(6, '0')}`,
      project_id: projects[projectIdx].id,
      assignee_id: `user-${i % 25}`,
      title: `${verb} ${noun} (#${i})`,
      description: `Detailed engineering specification for ${noun}. Covers offline resilience, transactional integrity, and latency budgets for workspace ws-${projectIdx % 5}. Ticket reference LL-${1000 + i}.`,
      status,
      priority,
      story_points: [1, 2, 3, 5, 8, 13][i % 6],
      labels: JSON.stringify([
        LABELS[i % LABELS.length],
        LABELS[(i + 4) % LABELS.length],
      ]),
      due_at: ts + 7 * 86_400_000,
      created_at: ts,
      updated_at: ts + 500,
    };
  });

  const comments: CommentRow[] = [];
  for (let i = 0; i < taskCount; i++) {
    for (let c = 0; c < commentsPerTask; c++) {
      const idx = i * commentsPerTask + c;
      const ts = baseTs + idx * 500;
      comments.push({
        id: `cmt-${String(idx).padStart(6, '0')}`,
        task_id: tasks[i].id,
        author_id: `user-${(i + c) % 25}`,
        body: `Verified offline behavior for ${tasks[i].id} on attempt ${c + 1}. Synced cleanly after reconnect.`,
        created_at: ts,
        updated_at: ts,
      });
    }
  }

  return { projects, tasks, comments };
}

export async function createRealisticSchema(
  adapter: NodeSQLiteAdapter,
): Promise<void> {
  await adapter.execute(`
    CREATE TABLE IF NOT EXISTS "projects" (
      "id" TEXT PRIMARY KEY,
      "workspace_id" TEXT,
      "name" TEXT,
      "status" TEXT,
      "budget" REAL,
      "tags" TEXT,
      "created_at" INTEGER,
      "updated_at" INTEGER
    )
  `);
  await adapter.execute(`
    CREATE TABLE IF NOT EXISTS "tasks" (
      "id" TEXT PRIMARY KEY,
      "project_id" TEXT,
      "assignee_id" TEXT,
      "title" TEXT,
      "description" TEXT,
      "status" TEXT,
      "priority" INTEGER,
      "story_points" INTEGER,
      "labels" TEXT,
      "due_at" INTEGER,
      "created_at" INTEGER,
      "updated_at" INTEGER
    )
  `);
  await adapter.execute(`
    CREATE TABLE IF NOT EXISTS "comments" (
      "id" TEXT PRIMARY KEY,
      "task_id" TEXT,
      "author_id" TEXT,
      "body" TEXT,
      "created_at" INTEGER,
      "updated_at" INTEGER
    )
  `);
  await adapter.execute(
    'CREATE INDEX IF NOT EXISTS "idx_projects_workspace" ON "projects" ("workspace_id", "status")',
  );
  await adapter.execute(
    'CREATE INDEX IF NOT EXISTS "idx_tasks_project" ON "tasks" ("project_id")',
  );
  await adapter.execute(
    'CREATE INDEX IF NOT EXISTS "idx_tasks_status_priority" ON "tasks" ("status", "priority", "updated_at")',
  );
  await adapter.execute(
    'CREATE INDEX IF NOT EXISTS "idx_comments_task" ON "comments" ("task_id")',
  );
}

export function getEnvironmentInfo(
  storageMode: StorageMode,
  scale: BenchmarkScale,
): EnvironmentInfo {
  const cpus = os.cpus();
  let gitSha = 'unknown';
  try {
    gitSha = execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // ignore when not inside a git repo
  }
  return {
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpuModel: cpus[0]?.model?.trim() ?? 'unknown',
    cpuCores: cpus.length,
    totalMemoryGb: round2(os.totalmem() / 1024 ** 3),
    storageMode,
    scale,
    timestamp: new Date().toISOString(),
    gitSha,
  };
}

// ---------------------------------------------------------------------------
// Reporting & Regression Comparison
// ---------------------------------------------------------------------------

export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

export function formatConsoleTable(report: BenchmarkReport): string {
  const lines: string[] = [];
  const env = report.environment;
  lines.push('');
  lines.push('='.repeat(104));
  lines.push(
    `  local-lite Real-World Benchmarks | mode=${env.storageMode} | scale=${env.scale} | Node ${env.nodeVersion} | git ${env.gitSha}`,
  );
  lines.push(
    `  Hardware: ${env.cpuModel} (${env.cpuCores} cores, ${env.totalMemoryGb} GB RAM) on ${env.platform} (${env.arch})`,
  );
  lines.push('='.repeat(104));

  const suites = new Map<string, BenchmarkEntry[]>();
  for (const r of report.results) {
    const arr = suites.get(r.suite) ?? [];
    arr.push(r);
    suites.set(r.suite, arr);
  }

  for (const [suite, entries] of suites.entries()) {
    lines.push('');
    lines.push(`[${suite}]`);
    lines.push(
      '  ' +
        'Benchmark'.padEnd(40) +
        'Ops'.padStart(8) +
        'Total(ms)'.padStart(10) +
        'Ops/sec'.padStart(11) +
        'p50(ms)'.padStart(9) +
        'p95(ms)'.padStart(9) +
        'p99(ms)'.padStart(9) +
        'CV%'.padStart(7),
    );
    lines.push('  ' + '-'.repeat(103));

    for (const e of entries) {
      const p50 = e.latency ? e.latency.p50Ms.toFixed(2) : '-';
      const p95 = e.latency ? e.latency.p95Ms.toFixed(2) : '-';
      const p99 = e.latency ? e.latency.p99Ms.toFixed(2) : '-';
      const cv = e.latency ? `${Math.round(e.latency.cvPct)}%` : '-';
      lines.push(
        '  ' +
          e.name.slice(0, 39).padEnd(40) +
          formatNumber(e.operations).padStart(8) +
          e.totalMs.toFixed(1).padStart(10) +
          formatNumber(e.opsPerSec).padStart(11) +
          p50.padStart(9) +
          p95.padStart(9) +
          p99.padStart(9) +
          cv.padStart(7),
      );
      if (e.note) {
        lines.push(`    -> ${e.note}`);
      }
    }
  }

  lines.push('');
  lines.push(
    `Completed ${report.results.length} benchmarks in ${(report.totalDurationMs / 1000).toFixed(2)}s.`,
  );
  lines.push('');
  return lines.join('\n');
}

export function formatMarkdownReport(report: BenchmarkReport): string {
  const env = report.environment;
  const lines: string[] = [
    '# local-lite Real-World Benchmark Results',
    '',
    '## Environment',
    '',
    `| Metric | Value |`,
    `| :--- | :--- |`,
    `| **Node.js** | \`${env.nodeVersion}\` |`,
    `| **OS / Arch** | ${env.platform} (\`${env.arch}\`) |`,
    `| **CPU** | ${env.cpuModel} (${env.cpuCores} cores) |`,
    `| **RAM** | ${env.totalMemoryGb} GB |`,
    `| **SQLite Mode** | \`${env.storageMode}\` (${env.storageMode === 'disk' ? 'WAL + synchronous=NORMAL' : ':memory:'}) |`,
    `| **Workload Scale** | \`${env.scale}\` |`,
    `| **Git Commit** | \`${env.gitSha}\` |`,
    `| **Timestamp** | ${env.timestamp} |`,
    '',
  ];

  const suites = new Map<string, BenchmarkEntry[]>();
  for (const r of report.results) {
    const arr = suites.get(r.suite) ?? [];
    arr.push(r);
    suites.set(r.suite, arr);
  }

  for (const [suite, entries] of suites.entries()) {
    lines.push(`## ${suite}`);
    lines.push('');
    lines.push(
      '| Benchmark | Ops | Total (ms) | Ops/sec | p50 (ms) | p95 (ms) | p99 (ms) | CV% | Notes |',
    );
    lines.push(
      '| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |',
    );
    for (const e of entries) {
      const p50 = e.latency ? e.latency.p50Ms.toFixed(2) : '—';
      const p95 = e.latency ? e.latency.p95Ms.toFixed(2) : '—';
      const p99 = e.latency ? e.latency.p99Ms.toFixed(2) : '—';
      const cv = e.latency ? `${Math.round(e.latency.cvPct)}%` : '—';
      const note = e.note ? e.note.replace(/\|/g, '\\|') : '';
      lines.push(
        `| ${e.name} | ${formatNumber(e.operations)} | ${e.totalMs.toFixed(1)} | **${formatNumber(e.opsPerSec)}** | ${p50} | ${p95} | ${p99} | ${cv} | ${note} |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

export interface ComparisonRow {
  suite: string;
  name: string;
  baselineOpsPerSec: number;
  currentOpsPerSec: number;
  deltaPct: number;
  regressed: boolean;
}

export function compareReports(
  current: BenchmarkReport,
  baseline: BenchmarkReport,
  regressionThresholdPct = 15,
): { rows: ComparisonRow[]; hasRegressions: boolean; formatted: string } {
  const baselineMap = new Map<string, BenchmarkEntry>();
  for (const entry of baseline.results) {
    baselineMap.set(`${entry.suite}::${entry.name}`, entry);
  }

  const rows: ComparisonRow[] = [];
  for (const entry of current.results) {
    const prev = baselineMap.get(`${entry.suite}::${entry.name}`);
    if (!prev || prev.opsPerSec <= 0) continue;
    const deltaPct = round2(
      ((entry.opsPerSec - prev.opsPerSec) / prev.opsPerSec) * 100,
    );
    rows.push({
      suite: entry.suite,
      name: entry.name,
      baselineOpsPerSec: prev.opsPerSec,
      currentOpsPerSec: entry.opsPerSec,
      deltaPct,
      regressed: deltaPct < -regressionThresholdPct,
    });
  }

  const lines: string[] = [
    '',
    `Baseline Comparison (regression threshold: -${regressionThresholdPct}%)`,
    '  ' +
      'Benchmark'.padEnd(42) +
      'Baseline'.padStart(12) +
      'Current'.padStart(12) +
      'Delta'.padStart(12) +
      '  Status',
    '  ' + '-'.repeat(90),
  ];

  for (const r of rows) {
    const sign = r.deltaPct >= 0 ? '+' : '';
    const status = r.regressed
      ? 'REGRESSION'
      : r.deltaPct >= regressionThresholdPct
        ? 'FASTER'
        : 'OK';
    lines.push(
      '  ' +
        r.name.slice(0, 41).padEnd(42) +
        formatNumber(r.baselineOpsPerSec).padStart(12) +
        formatNumber(r.currentOpsPerSec).padStart(12) +
        `${sign}${r.deltaPct.toFixed(1)}%`.padStart(12) +
        `  ${status}`,
    );
  }

  const hasRegressions = rows.some((r) => r.regressed);
  return { rows, hasRegressions, formatted: lines.join('\n') };
}

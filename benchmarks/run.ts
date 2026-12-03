import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  compareReports,
  formatConsoleTable,
  formatMarkdownReport,
  getEnvironmentInfo,
  maybeGC,
  round2,
  SCALE_CONFIGS,
  type BenchmarkEntry,
  type BenchmarkReport,
  type BenchmarkScale,
  type StorageMode,
} from './harness.ts';
import { ALL_SCENARIOS, selectScenarios } from './scenarios/index.ts';

export interface RunBenchmarksOptions {
  scale?: BenchmarkScale;
  storageMode?: StorageMode;
  suites?: string[];
  onScenarioStart?: (id: string, title: string) => void;
  onScenarioEnd?: (id: string, results: BenchmarkEntry[]) => void;
}

export async function runBenchmarks(
  options: RunBenchmarksOptions = {},
): Promise<BenchmarkReport> {
  const scaleName: BenchmarkScale = options.scale ?? 'standard';
  const storageMode: StorageMode = options.storageMode ?? 'disk';
  const scale = SCALE_CONFIGS[scaleName];
  if (!scale) {
    throw new Error(
      `Invalid scale "${scaleName}". Expected one of: quick, standard, heavy`,
    );
  }

  const scenarios = selectScenarios(options.suites);
  const results: BenchmarkEntry[] = [];
  const startAll = performance.now();

  for (const scenario of scenarios) {
    await maybeGC();
    options.onScenarioStart?.(scenario.id, scenario.title);
    const scenarioResults = await scenario.run({ scale, storageMode });
    results.push(...scenarioResults);
    options.onScenarioEnd?.(scenario.id, scenarioResults);
  }

  const totalDurationMs = round2(performance.now() - startAll);

  return {
    version: 1,
    environment: getEnvironmentInfo(storageMode, scaleName),
    totalDurationMs,
    results,
  };
}

interface CliArgs {
  scale: BenchmarkScale;
  mode: StorageMode;
  suites?: string[];
  jsonOut?: string;
  markdownOut?: string;
  baselinePath?: string;
  failOnRegression?: number;
  list: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    scale: 'standard',
    mode: 'disk',
    list: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--list') {
      args.list = true;
    } else if (token === '--scale' && argv[i + 1]) {
      args.scale = argv[++i] as BenchmarkScale;
    } else if (token.startsWith('--scale=')) {
      args.scale = token.slice('--scale='.length) as BenchmarkScale;
    } else if (token === '--mode' && argv[i + 1]) {
      args.mode = argv[++i] as StorageMode;
    } else if (token.startsWith('--mode=')) {
      args.mode = token.slice('--mode='.length) as StorageMode;
    } else if (token === '--suite' && argv[i + 1]) {
      args.suites = argv[++i].split(',');
    } else if (token.startsWith('--suite=')) {
      args.suites = token.slice('--suite='.length).split(',');
    } else if (token === '--json' && argv[i + 1]) {
      args.jsonOut = argv[++i];
    } else if (token.startsWith('--json=')) {
      args.jsonOut = token.slice('--json='.length);
    } else if (token === '--markdown' && argv[i + 1]) {
      args.markdownOut = argv[++i];
    } else if (token.startsWith('--markdown=')) {
      args.markdownOut = token.slice('--markdown='.length);
    } else if (token === '--baseline' && argv[i + 1]) {
      args.baselinePath = argv[++i];
    } else if (token.startsWith('--baseline=')) {
      args.baselinePath = token.slice('--baseline='.length);
    } else if (token === '--fail-on-regression' && argv[i + 1]) {
      args.failOnRegression = Number(argv[++i]);
    } else if (token.startsWith('--fail-on-regression=')) {
      args.failOnRegression = Number(
        token.slice('--fail-on-regression='.length),
      );
    }
  }

  return args;
}

function printHelp(): void {
  console.log(`
local-lite Real-World Benchmark Runner

Usage:
  node benchmarks/run.ts [options]

Options:
  --scale <quick|standard|heavy>   Workload size (default: standard)
  --mode <disk|memory>             SQLite storage mode (default: disk with WAL)
  --suite <id1,id2,...>            Run specific suites only
  --json <path>                    Write full JSON report to file
  --markdown <path>                Write Markdown report to file
  --baseline <path>                Compare ops/sec against a prior JSON report
  --fail-on-regression <pct>       Exit 1 if any benchmark regresses > pct% (default: 15)
  --list                           List all available benchmark suites
  -h, --help                       Show this help message
`);
}

function writeOutputFile(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, content, 'utf8');
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const cli = parseCliArgs(process.argv.slice(2));

  if (cli.help) {
    printHelp();
    process.exit(0);
  }

  if (cli.list) {
    console.log('\nAvailable benchmark suites:\n');
    for (const s of ALL_SCENARIOS) {
      console.log(`  ${s.id.padEnd(16)} ${s.title}`);
      console.log(`  ${''.padEnd(16)} ${s.description}\n`);
    }
    process.exit(0);
  }

  const report = await runBenchmarks({
    scale: cli.scale,
    storageMode: cli.mode,
    suites: cli.suites,
    onScenarioStart: (_id, title) => {
      process.stdout.write(`Running: ${title}...`);
    },
    onScenarioEnd: (_id, res) => {
      process.stdout.write(` done (${res.length} benchmarks)\n`);
    },
  });

  console.log(formatConsoleTable(report));

  if (cli.jsonOut) {
    writeOutputFile(cli.jsonOut, JSON.stringify(report, null, 2));
    console.log(`JSON report written to ${path.resolve(cli.jsonOut)}`);
  }

  if (cli.markdownOut) {
    writeOutputFile(cli.markdownOut, formatMarkdownReport(report));
    console.log(`Markdown report written to ${path.resolve(cli.markdownOut)}`);
  }

  if (cli.baselinePath) {
    const baseline = JSON.parse(
      readFileSync(path.resolve(cli.baselinePath), 'utf8'),
    ) as BenchmarkReport;
    const threshold = cli.failOnRegression ?? 15;
    const comparison = compareReports(report, baseline, threshold);
    console.log(comparison.formatted);
    if (cli.failOnRegression !== undefined && comparison.hasRegressions) {
      console.error(
        `\nBenchmark regression detected (> ${threshold}% slower than baseline).`,
      );
      process.exit(1);
    }
  }
}

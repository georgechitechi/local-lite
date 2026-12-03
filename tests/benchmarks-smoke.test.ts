import { describe, it, expect } from 'vitest';
import { runBenchmarks } from '../benchmarks/run.ts';
import {
  compareReports,
  formatConsoleTable,
  formatMarkdownReport,
} from '../benchmarks/harness.ts';
import { ALL_SCENARIOS } from '../benchmarks/scenarios/index.ts';

describe('Real-world benchmark suite', () => {
  it('runs all scenarios at quick scale in memory mode and produces valid metrics', async () => {
    const report = await runBenchmarks({
      scale: 'quick',
      storageMode: 'memory',
    });

    expect(report.version).toBe(1);
    expect(report.environment.scale).toBe('quick');
    expect(report.environment.storageMode).toBe('memory');
    expect(report.totalDurationMs).toBeGreaterThan(0);

    // Every registered scenario should produce at least one benchmark entry
    const suites = new Set(report.results.map((r) => r.suite));
    expect(suites.size).toBe(ALL_SCENARIOS.length);

    for (const entry of report.results) {
      expect(entry.operations).toBeGreaterThan(0);
      expect(entry.totalMs).toBeGreaterThan(0);
      expect(entry.opsPerSec).toBeGreaterThan(0);
      if (entry.latency) {
        expect(entry.latency.minMs).toBeLessThanOrEqual(entry.latency.p50Ms);
        expect(entry.latency.p50Ms).toBeLessThanOrEqual(entry.latency.p95Ms);
        expect(entry.latency.p95Ms).toBeLessThanOrEqual(entry.latency.p99Ms);
        expect(entry.latency.p99Ms).toBeLessThanOrEqual(entry.latency.maxMs);
      }
    }

    const consoleOutput = formatConsoleTable(report);
    expect(consoleOutput).toContain('local-lite Real-World Benchmarks');

    const markdown = formatMarkdownReport(report);
    expect(markdown).toContain('# local-lite Real-World Benchmark Results');

    // Comparing a report against itself should report 0% delta and no regressions
    const comparison = compareReports(report, report, 15);
    expect(comparison.hasRegressions).toBe(false);
    expect(comparison.rows.length).toBe(report.results.length);
  }, 30_000);
});

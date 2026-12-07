import type { BenchmarkScenario } from '../harness.ts';
import { rawBaselineScenario } from './raw-baseline.ts';
import { hydrationScenario } from './hydration.ts';
import { offlineOutboxScenario } from './offline-outbox.ts';
import { syncE2EScenario } from './sync-e2e.ts';
import { conflictsScenario } from './conflicts.ts';
import { queriesScenario } from './queries.ts';
import { reactiveFanoutScenario } from './reactive-fanout.ts';
import { searchScenario } from './search.ts';
import { securityAuditScenario } from './security-audit.ts';
import { concurrencyScenario } from './concurrency.ts';
import { scalingMaintenanceScenario } from './scaling-maintenance.ts';
import { subsystemsScenario } from './subsystems.ts';

export const ALL_SCENARIOS: BenchmarkScenario[] = [
  rawBaselineScenario,
  hydrationScenario,
  offlineOutboxScenario,
  syncE2EScenario,
  conflictsScenario,
  queriesScenario,
  reactiveFanoutScenario,
  searchScenario,
  securityAuditScenario,
  concurrencyScenario,
  scalingMaintenanceScenario,
  subsystemsScenario,
];

export function selectScenarios(ids?: string[]): BenchmarkScenario[] {
  if (!ids || ids.length === 0) return ALL_SCENARIOS;
  const requested = new Set(
    ids.map((s) => s.trim().toLowerCase()).filter(Boolean),
  );
  const selected = ALL_SCENARIOS.filter((s) => requested.has(s.id));
  const known = new Set(ALL_SCENARIOS.map((s) => s.id));
  const unknown = [...requested].filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown benchmark suite(s): ${unknown.join(', ')}. Available: ${ALL_SCENARIOS.map((s) => s.id).join(', ')}`,
    );
  }
  return selected;
}

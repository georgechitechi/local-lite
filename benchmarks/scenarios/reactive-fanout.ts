import { subscribeLiveQuery } from '../../dist/reactive/live-query.js';
import type { DeltaChange } from '../../dist/core/types.js';
import {
  createBenchClient,
  generateRealisticDataset,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Reactive UI Subscriber Fanout';

export const reactiveFanoutScenario: BenchmarkScenario = {
  id: 'reactive-fanout',
  title: SUITE,
  description:
    'Measures how active subscribeLiveQuery() UI components affect single-write latency and bulk delta sync fanout.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { projects, tasks } = generateRealisticDataset(
      scale.projectCount,
      Math.min(1000, scale.datasetSize),
      0,
    );

    const subscriberCounts = [0, 10, 25];
    const writeIters = Math.min(50, scale.latencyIterations);

    // 1. Write latency with 0, 10, 25 active liveQuery subscribers
    for (const subCount of subscriberCounts) {
      const env = await createBenchClient(storageMode, `fanout-w-${subCount}`, {
        tables: ['projects', 'tasks'],
      });
      try {
        await env.client.insertMany('projects', projects, { skipOutbox: true });
        await env.client.insertMany('tasks', tasks, { skipOutbox: true });

        let notifications = 0;
        const disposers: Array<() => void> = [];
        for (let s = 0; s < subCount; s++) {
          const sub = subscribeLiveQuery(
            env.client,
            'tasks',
            {
              where: { priority: { $gte: (s % 5) + 1 } },
              orderBy: 'updated_at',
              order: 'desc',
              limit: 20,
            },
            () => {
              notifications += 1;
            },
          );
          disposers.push(sub.dispose);
        }

        // Allow initial liveQuery hydration to settle
        await new Promise((r) => setTimeout(r, 25));
        notifications = 0;

        const entry = await measureLatency({
          suite: SUITE,
          name: `insert() with ${subCount} liveQuery subs`,
          description: `Optimistic insert + reactive fanout to ${subCount} mounted list views`,
          iterations: writeIters,
          warmup: 3,
          fn: async (i) => {
            await env.client.insert('tasks', {
              id: `fan-${subCount}-${i}`,
              project_id: projects[0].id,
              assignee_id: 'user-1',
              title: `Fanout task ${i}`,
              description: 'Triggers reactive live queries',
              status: 'in_progress',
              priority: 5,
              story_points: 3,
              created_at: Date.now(),
              updated_at: Date.now(),
            });
            // Yield microtask queue so triggered refreshes run
            await new Promise((r) => setImmediate(r));
          },
        });
        if (subCount > 0) {
          entry.note = `${notifications.toLocaleString()} liveQuery re-executions triggered`;
        }
        results.push(entry);

        for (const d of disposers) d();
      } finally {
        await env.cleanup();
      }
    }

    // 2. Bulk applyDeltasLocally() (100 deltas) with 0 vs 10 active liveQuery subscribers
    const deltaBatch = Math.min(100, scale.syncBatchSize);
    for (const subCount of [0, 10]) {
      const env = await createBenchClient(
        storageMode,
        `fanout-delta-${subCount}`,
        { tables: ['projects', 'tasks'] },
      );
      try {
        await env.client.insertMany('projects', projects, { skipOutbox: true });
        await env.client.insertMany('tasks', tasks, { skipOutbox: true });

        let reQueries = 0;
        const disposers: Array<() => void> = [];
        for (let s = 0; s < subCount; s++) {
          const sub = subscribeLiveQuery(
            env.client,
            'tasks',
            {
              where: { status: 'review' },
              orderBy: 'updated_at',
              order: 'desc',
              limit: 20,
            },
            () => {
              reQueries += 1;
            },
          );
          disposers.push(sub.dispose);
        }

        await new Promise((r) => setTimeout(r, 25));
        reQueries = 0;

        const deltas: DeltaChange[] = Array.from(
          { length: deltaBatch },
          (_, i) => ({
            tableName: 'tasks',
            rowId: tasks[i % tasks.length].id,
            operation: 'UPDATE' as const,
            payload: {
              id: tasks[i % tasks.length].id,
              status: 'review',
              priority: 5,
              updated_at: Date.now() + i,
            },
            timestamp: Date.now() + i,
          }),
        );

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: `applyDeltas(${deltaBatch}) + ${subCount} liveQuery`,
            description: `Sync pull of ${deltaBatch} rows with ${subCount} active liveQuery views`,
            operations: deltaBatch,
            fn: async () => {
              await env.client.syncWorker.applyDeltasLocally({
                timestamp: Date.now() + 5000,
                changes: deltas,
              });
              // Let all triggered reactive refreshes drain so we measure true UI settle time
              await new Promise((r) => setTimeout(r, 10));
              if (subCount > 0) {
                return `${reQueries.toLocaleString()} liveQuery refreshes fired`;
              }
            },
          }),
        );

        for (const d of disposers) d();
      } finally {
        await env.cleanup();
      }
    }

    return results;
  },
};

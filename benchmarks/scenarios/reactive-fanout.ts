import { subscribeLiveQuery } from '../../dist/reactive/live-query.js';
import {
  TabCoordinator,
  type BroadcastChannelLike,
} from '../../dist/reactive/tab-coordinator.js';
import { EventEmitter } from '../../dist/reactive/event-emitter.js';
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

    // 3. TabCoordinator multi-tab event broadcast (1 leader + 3 follower tabs)
    {
      const listeners = new Set<(ev: { data: unknown }) => void>();
      const makeChannel = (): BroadcastChannelLike => {
        let own: ((ev: { data: unknown }) => void) | null = null;
        return {
          postMessage(message) {
            for (const l of listeners) {
              if (l !== own) l({ data: message });
            }
          },
          addEventListener(_type, listener) {
            own = listener;
            listeners.add(listener);
          },
          removeEventListener(_type, listener) {
            listeners.delete(listener);
          },
          close() {
            if (own) listeners.delete(own);
          },
        };
      };

      const tabs = Array.from({ length: 4 }, () => {
        const events = new EventEmitter();
        const client = {
          events,
          syncWorker: { start: () => {}, stop: () => {} },
        };
        const coord = new TabCoordinator(client, {
          tables: ['tasks'],
          channel: makeChannel(),
          heartbeatMs: 60_000,
        });
        return { events, coord };
      });

      for (const t of tabs) t.coord.start();
      let mirrored = 0;
      for (let i = 1; i < tabs.length; i++) {
        tabs[i].events.on('tasks', () => {
          mirrored += 1;
        });
      }

      const broadcastOps = Math.max(500, scale.datasetSize);
      try {
        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'TabCoordinator broadcast (4 tabs)',
            description:
              'Mirrors table change events across 4 coordinated tabs without echo loops',
            operations: broadcastOps,
            fn: async () => {
              for (let i = 0; i < broadcastOps; i++) {
                tabs[0].events.emit('tasks', {
                  operation: 'UPDATE',
                  rowId: `t-${i}`,
                  payload: { id: `t-${i}`, status: 'done' },
                  source: 'local',
                });
              }
              return `${mirrored.toLocaleString()} cross-tab events delivered`;
            },
          }),
        );
      } finally {
        for (const t of tabs) t.coord.stop();
      }
    }

    return results;
  },
};

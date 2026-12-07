import { OutboxStore } from '../../dist/core/outbox-store.js';
import {
  createBenchClient,
  createRealisticSchema,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Offline Writes & Outbox Coalescing';

export const offlineOutboxScenario: BenchmarkScenario = {
  id: 'offline-outbox',
  title: SUITE,
  description:
    'Optimistic single-row write latency (p50/p95/p99), outbox coalescing under rapid draft edits, and outbox queue inspection.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];

    // 1 & 2. Optimistic single-row insert() & update() latency (p50/p95/p99)
    {
      const env = await createBenchClient(storageMode, 'offline-latency', {
        tables: ['tasks'],
        coalesceOutbox: false,
      });
      try {
        await createRealisticSchema(env.db.adapter);

        results.push(
          await measureLatency({
            suite: SUITE,
            name: 'client.insert() optimistic write',
            description: 'Standalone dual-write (SQLite row + outbox record)',
            iterations: scale.latencyIterations,
            warmup: scale.warmupIterations,
            fn: async (i) => {
              const id = i < 0 ? `warm-${-i}` : `opt-task-${i}`;
              await env.client.insert('tasks', {
                id,
                project_id: 'proj-00001',
                assignee_id: 'user-1',
                title: `Offline field report #${i}`,
                description: 'Created while device has zero connectivity.',
                status: 'in_progress',
                priority: (Math.abs(i) % 5) + 1,
                story_points: 3,
                labels: '["offline","mobile"]',
                due_at: Date.now() + 86_400_000,
                created_at: Date.now(),
                updated_at: Date.now(),
              });
            },
          }),
        );

        results.push(
          await measureLatency({
            suite: SUITE,
            name: 'client.update() optimistic write',
            description: 'Standalone row update + outbox record',
            iterations: scale.latencyIterations,
            warmup: scale.warmupIterations,
            fn: async (i) => {
              const id = i < 0 ? `warm-${-i}` : `opt-task-${i}`;
              await env.client.update('tasks', id, {
                status: 'review',
                priority: 5,
                title: `Updated offline report #${i}`,
              });
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 3. Offline draft storm WITHOUT coalescing vs WITH coalescing
    const draftEntities = Math.max(20, Math.floor(scale.syncBatchSize / 6));
    const editsPerEntity = 5;
    const totalStormOps = draftEntities * (1 + editsPerEntity); // 1 insert + 5 edits per entity

    for (const coalesce of [false, true]) {
      const env = await createBenchClient(
        storageMode,
        `offline-storm-${coalesce ? 'coalesced' : 'raw'}`,
        {
          tables: ['tasks'],
          coalesceOutbox: coalesce,
        },
      );
      try {
        await createRealisticSchema(env.db.adapter);
        results.push(
          await measureWorkload({
            suite: SUITE,
            name: coalesce
              ? 'Draft storm (coalesceOutbox: true)'
              : 'Draft storm (coalesceOutbox: false)',
            description: `${draftEntities} offline drafts x ${editsPerEntity} edits each`,
            operations: totalStormOps,
            fn: async () => {
              for (let e = 0; e < draftEntities; e++) {
                const id = `draft-${e}`;
                await env.client.insert('tasks', {
                  id,
                  project_id: 'proj-00001',
                  title: `Draft ${e} v0`,
                  status: 'backlog',
                  priority: 1,
                  story_points: 1,
                  created_at: Date.now(),
                  updated_at: Date.now(),
                });
                for (let rev = 1; rev <= editsPerEntity; rev++) {
                  await env.client.update('tasks', id, {
                    title: `Draft ${e} v${rev}`,
                    priority: (rev % 5) + 1,
                    status: rev === editsPerEntity ? 'todo' : 'backlog',
                  });
                }
              }
              const counts = await OutboxStore.getCounts(env.db.adapter);
              const reduction = Math.round(
                (1 - counts.total / totalStormOps) * 100,
              );
              return `outbox rows: ${counts.total}/${totalStormOps} (${reduction}% compacted)`;
            },
          }),
        );

        // 4. Outbox hot-path queries (measured on the non-coalesced larger queue)
        if (!coalesce) {
          results.push(
            await measureLatency({
              suite: SUITE,
              name: 'OutboxStore.getCounts() SQL agg',
              description:
                'SQL GROUP BY status aggregation over pending outbox',
              iterations: scale.latencyIterations,
              warmup: scale.warmupIterations,
              fn: async () => {
                await OutboxStore.getCounts(env.db.adapter);
              },
            }),
          );

          results.push(
            await measureLatency({
              suite: SUITE,
              name: 'getOutboxRecords() paginated (50)',
              description: 'Indexed ORDER BY timestamp DESC LIMIT 50 OFFSET 50',
              iterations: scale.latencyIterations,
              warmup: scale.warmupIterations,
              fn: async () => {
                await env.client.getOutboxRecords({ limit: 50, offset: 50 });
              },
            }),
          );
        }
      } finally {
        await env.cleanup();
      }
    }

    return results;
  },
};

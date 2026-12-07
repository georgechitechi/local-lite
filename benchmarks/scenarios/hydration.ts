import { OutboxStore } from '../../dist/core/outbox-store.js';
import {
  createBenchClient,
  createRealisticSchema,
  generateRealisticDataset,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';
import type { BatchMutation, DeltaChange } from '../../dist/core/types.js';

const SUITE = 'Cold Boot & Bulk Hydration';

export const hydrationScenario: BenchmarkScenario = {
  id: 'hydration',
  title: SUITE,
  description:
    'Initial device login delta pull, bulk insertMany(), and atomic multi-table batch() ingestion.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { projects, tasks, comments } = generateRealisticDataset(
      scale.projectCount,
      scale.datasetSize,
      1,
    );

    // 1. Cold boot remote delta pull (applyDeltasLocally) with reactive listener attached
    {
      const env = await createBenchClient(storageMode, 'hydration-deltas', {
        tables: ['projects', 'tasks'],
      });
      try {
        await createRealisticSchema(env.db.adapter);
        let eventsReceived = 0;
        env.client.events.on('tasks', () => {
          eventsReceived += 1;
        });

        const changes: DeltaChange[] = [
          ...projects.map((p, i) => ({
            tableName: 'projects',
            rowId: p.id,
            operation: 'INSERT' as const,
            payload: p,
            timestamp: 1000 + i,
          })),
          ...tasks.map((t, i) => ({
            tableName: 'tasks',
            rowId: t.id,
            operation: 'INSERT' as const,
            payload: t,
            timestamp: 10_000 + i,
          })),
        ];

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'applyDeltasLocally() cold pull',
            description:
              'Chunked remote delta hydration into SQLite with checkpointing and reactive event emission',
            operations: changes.length,
            fn: async () => {
              await env.client.syncWorker.applyDeltasLocally({
                timestamp: 999_999,
                changes,
              });
              return `${eventsReceived.toLocaleString()} task events emitted`;
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 2. insertMany() with outbox enabled (offline bulk import)
    {
      const env = await createBenchClient(
        storageMode,
        'hydration-insert-many',
        {
          tables: ['tasks'],
        },
      );
      try {
        await createRealisticSchema(env.db.adapter);
        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'insertMany() with outbox',
            description:
              'Bulk offline task insertion with atomic dual-write to sync_outbox',
            operations: tasks.length,
            fn: async () => {
              await env.client.insertMany('tasks', tasks);
              const counts = await OutboxStore.getCounts(env.db.adapter);
              return `${counts.pending.toLocaleString()} outbox rows queued`;
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 3. insertMany() with skipOutbox (local-only cache hydration)
    {
      const env = await createBenchClient(
        storageMode,
        'hydration-insert-many-no-outbox',
        { tables: ['tasks'] },
      );
      try {
        await createRealisticSchema(env.db.adapter);
        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'insertMany() skipOutbox',
            description: 'Bulk local-only insertion bypassing outbox tracking',
            operations: tasks.length,
            fn: async () => {
              await env.client.insertMany('tasks', tasks, { skipOutbox: true });
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 4. Multi-table atomic client.batch() (projects + tasks + comments)
    {
      const env = await createBenchClient(storageMode, 'hydration-batch', {
        tables: ['projects', 'tasks', 'comments'],
      });
      try {
        await createRealisticSchema(env.db.adapter);
        const subsetTasks = tasks.slice(0, Math.min(tasks.length, 500));
        const subsetComments = comments.slice(0, subsetTasks.length);
        const mutations: BatchMutation[] = [
          ...projects.map((p) => ({
            tableName: 'projects',
            rowId: p.id,
            operation: 'INSERT' as const,
            payload: p,
          })),
          ...subsetTasks.map((t) => ({
            tableName: 'tasks',
            rowId: t.id,
            operation: 'INSERT' as const,
            payload: t,
          })),
          ...subsetComments.map((c) => ({
            tableName: 'comments',
            rowId: c.id,
            operation: 'INSERT' as const,
            payload: c,
          })),
        ];

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'client.batch() multi-table',
            description:
              'Atomic cross-table batch (projects + tasks + comments) with outbox',
            operations: mutations.length,
            fn: async () => {
              await env.client.batch(mutations);
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    return results;
  },
};

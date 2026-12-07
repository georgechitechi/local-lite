import { performance } from 'node:perf_hooks';
import type { DeltaChange } from '../../dist/core/types.js';
import {
  computeLatencyStats,
  createBenchClient,
  createRealisticSchema,
  generateRealisticDataset,
  round2,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'WAL Mixed Read/Write Contention';

export const concurrencyScenario: BenchmarkScenario = {
  id: 'concurrency',
  title: SUITE,
  description:
    'Simulates active UI queries running concurrently with background sync delta ingestion and serialized transactions.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { projects, tasks } = generateRealisticDataset(
      scale.projectCount,
      scale.datasetSize,
      0,
    );

    const env = await createBenchClient(storageMode, 'concurrency', {
      tables: ['projects', 'tasks'],
    });

    try {
      await createRealisticSchema(env.db.adapter);
      await env.client.insertMany('projects', projects, { skipOutbox: true });
      await env.client.insertMany('tasks', tasks, { skipOutbox: true });

      const readCount = scale.latencyIterations * 2;
      const writeTxCount = Math.min(
        40,
        Math.max(10, Math.floor(scale.syncBatchSize / 15)),
      );
      const deltaSize = Math.min(300, scale.syncBatchSize);

      const incomingDeltas: DeltaChange[] = Array.from(
        { length: deltaSize },
        (_, i) => ({
          tableName: 'tasks',
          rowId: tasks[i % tasks.length].id,
          operation: 'UPDATE' as const,
          payload: {
            id: tasks[i % tasks.length].id,
            status: 'review',
            priority: (i % 5) + 1,
            updated_at: Date.now() + i,
          },
          timestamp: Date.now() + i,
        }),
      );

      const readSamples: number[] = [];
      let errors = 0;

      const start = performance.now();

      // Background sync applying deltas + concurrent app transactions + UI reads
      const deltaPromise = env.client.syncWorker
        .applyDeltasLocally({
          timestamp: Date.now() + 10_000,
          changes: incomingDeltas,
        })
        .catch(() => {
          errors += 1;
        });

      const txPromises = Array.from({ length: writeTxCount }, (_, i) =>
        env.client
          .transaction(async (txClient) => {
            await txClient.insert('tasks', {
              id: `conc-tx-${i}`,
              project_id: projects[i % projects.length].id,
              assignee_id: 'user-1',
              title: `Concurrent tx task #${i}`,
              description: 'Inserted during active UI reads and delta sync',
              status: 'in_progress',
              priority: 4,
              story_points: 3,
              created_at: Date.now(),
              updated_at: Date.now(),
            });
          })
          .catch(() => {
            errors += 1;
          }),
      );

      // Interleave realistic UI read waves (8 concurrent reads per tick) while
      // background delta sync and serialized transactions write continuously.
      const readWorker = async () => {
        const waveSize = 8;
        for (let offset = 0; offset < readCount; offset += waveSize) {
          const end = Math.min(readCount, offset + waveSize);
          const wave: Promise<void>[] = [];
          for (let i = offset; i < end; i++) {
            wave.push(
              (async () => {
                const t0 = performance.now();
                try {
                  if (i % 3 === 0) {
                    await env.client.findById(
                      'tasks',
                      tasks[i % tasks.length].id,
                    );
                  } else if (i % 3 === 1) {
                    await env.client.findMany('tasks', {
                      where: { status: 'in_progress' },
                      orderBy: 'updated_at',
                      order: 'desc',
                      limit: 20,
                    });
                  } else {
                    await env.client
                      .from('tasks')
                      .where('priority', '$gte', 4)
                      .count();
                  }
                } catch {
                  errors += 1;
                }
                readSamples.push(performance.now() - t0);
              })(),
            );
          }
          await Promise.all(wave);
          await new Promise<void>((r) => setImmediate(r));
        }
      };

      await Promise.all([deltaPromise, ...txPromises, readWorker()]);
      const totalMs = Math.max(0.01, performance.now() - start);
      const totalOps = readCount + writeTxCount + deltaSize;

      results.push({
        suite: SUITE,
        name: 'Mixed UI reads + sync deltas + txs',
        description: `${readCount} UI reads + ${writeTxCount} serialized txs + ${deltaSize} synced deltas in parallel`,
        operations: totalOps,
        totalMs: round2(totalMs),
        opsPerSec: Math.round((totalOps / totalMs) * 1000),
        latency: computeLatencyStats(readSamples),
        note: `read latency shown; ${errors} locking errors`,
      });
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

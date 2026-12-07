import { OutboxStore } from '../../dist/core/outbox-store.js';
import {
  createBenchClient,
  generateRealisticDataset,
  getDbFootprintKb,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Dataset Scaling & Maintenance';

export const scalingMaintenanceScenario: BenchmarkScenario = {
  id: 'scaling-maintenance',
  title: SUITE,
  description:
    'Tracks query/write latency and on-disk footprint across growing DB sizes, plus WAL checkpoint, VACUUM, and crash recovery.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];

    const tiers =
      scale.name === 'quick'
        ? [500, 2000]
        : scale.name === 'heavy'
          ? [2500, 10_000, 25_000]
          : [1000, 5000, 15_000];

    const maxTier = tiers[tiers.length - 1];
    const { projects, tasks } = generateRealisticDataset(
      scale.projectCount,
      maxTier,
      0,
    );

    const env = await createBenchClient(storageMode, 'scaling', {
      tables: ['projects', 'tasks'],
    });

    try {
      await env.client.insertMany('projects', projects, { skipOutbox: true });

      let seeded = 0;
      const sampleIters = Math.min(80, scale.latencyIterations);

      for (const targetRows of tiers) {
        const slice = tasks.slice(seeded, targetRows);
        await env.client.insertMany('tasks', slice, { skipOutbox: true });
        seeded = targetRows;

        const footprintKb = getDbFootprintKb(env.db);
        const tierLabel =
          targetRows >= 1000 ? `${targetRows / 1000}k` : String(targetRows);

        const pkEntry = await measureLatency({
          suite: SUITE,
          name: `Scale ${tierLabel} rows: findById()`,
          description: `PK lookup at ${targetRows.toLocaleString()} rows`,
          iterations: sampleIters,
          warmup: 5,
          fn: async (i) => {
            await env.client.findById('tasks', tasks[Math.abs(i) % seeded].id);
          },
        });
        pkEntry.diskFootprintKb = footprintKb;
        if (footprintKb > 0) {
          pkEntry.note = `DB+WAL on disk: ${(footprintKb / 1024).toFixed(2)} MB`;
        }
        results.push(pkEntry);

        const filterEntry = await measureLatency({
          suite: SUITE,
          name: `Scale ${tierLabel} rows: findMany(25)`,
          description: `Indexed filtered + sorted page at ${targetRows.toLocaleString()} rows`,
          iterations: sampleIters,
          warmup: 5,
          fn: async (i) => {
            await env.client.findMany('tasks', {
              where: {
                status: { $in: ['in_progress', 'review'] },
                priority: { $gte: 4 },
              },
              orderBy: 'updated_at',
              order: 'desc',
              limit: 25,
              offset: (Math.abs(i) % 4) * 25,
            });
          },
        });
        results.push(filterEntry);
      }

      // Crash recovery: recover interrupted PROCESSING outbox records
      const stuckCount = Math.min(300, scale.syncBatchSize);
      const stuckRows = Array.from({ length: stuckCount }, (_, i) => ({
        id: `crash-${i}`,
        project_id: projects[0].id,
        title: `Interrupted mutation ${i}`,
        status: 'todo',
        priority: 3,
        story_points: 2,
        created_at: Date.now(),
        updated_at: Date.now(),
      }));
      await env.client.insertMany('tasks', stuckRows);
      // Simulate mid-push crash by marking all PENDING outbox rows as PROCESSING
      await env.db.adapter.execute(
        `UPDATE sync_outbox SET status = 'PROCESSING' WHERE status = 'PENDING'`,
      );

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'Crash recovery (PROCESSING->PENDING)',
          description: `Resets ${stuckCount} interrupted outbox records after simulated crash`,
          operations: stuckCount,
          fn: async () => {
            await OutboxStore.resetStaleProcessing(env.db.adapter);
            const counts = await OutboxStore.getCounts(env.db.adapter);
            return `${counts.pending} pending restored, ${counts.processing} stuck`;
          },
        }),
      );

      // Maintenance: storage stats, WAL checkpoint, and VACUUM after deleting 20% of rows
      const deleteCount = Math.floor(maxTier * 0.2);
      await env.db.adapter.execute(
        `DELETE FROM "tasks" WHERE "id" IN (SELECT "id" FROM "tasks" LIMIT ?)`,
        [deleteCount],
      );

      const beforeMaintKb = getDbFootprintKb(env.db);

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'maintenance.getStorageStats()',
          description:
            'Inspects table row counts, outbox stats, and SQLite page count',
          operations: 1,
          fn: async () => {
            const stats = await env.client.maintenance.getStorageStats();
            return `${(stats.databaseSizeBytes / (1024 * 1024)).toFixed(2)} MB (${stats.pageCount} pages)`;
          },
        }),
      );

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'maintenance.checkpoint(TRUNCATE)',
          description: 'Flushes WAL frames into main DB file and truncates WAL',
          operations: 1,
          fn: async () => {
            await env.client.maintenance.checkpoint('TRUNCATE');
            const afterKb = getDbFootprintKb(env.db);
            if (beforeMaintKb > 0) {
              return `${(beforeMaintKb / 1024).toFixed(2)} MB -> ${(afterKb / 1024).toFixed(2)} MB`;
            }
          },
        }),
      );

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'maintenance.vacuum()',
          description: `Reclaims space after deleting ${deleteCount.toLocaleString()} rows`,
          operations: deleteCount,
          fn: async () => {
            await env.client.maintenance.vacuum();
            const afterVacKb = getDbFootprintKb(env.db);
            if (beforeMaintKb > 0) {
              const savedPct = Math.round(
                ((beforeMaintKb - afterVacKb) / beforeMaintKb) * 100,
              );
              return `disk: ${(afterVacKb / 1024).toFixed(2)} MB (${savedPct >= 0 ? `-${savedPct}%` : `+${-savedPct}%`} vs pre-maintenance)`;
            }
          },
        }),
      );
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

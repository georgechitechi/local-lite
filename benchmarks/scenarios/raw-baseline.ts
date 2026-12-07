import {
  createBenchClient,
  generateRealisticDataset,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Raw SQLite vs local-lite (Overhead Tax)';

export const rawBaselineScenario: BenchmarkScenario = {
  id: 'raw-baseline',
  title: SUITE,
  description:
    'Side-by-side comparison of raw node:sqlite prepared statements vs local-lite APIs on the exact same dataset and operations.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { projects, tasks } = generateRealisticDataset(
      scale.projectCount,
      scale.datasetSize,
      0,
    );

    const env = await createBenchClient(storageMode, 'raw-baseline', {
      tables: ['projects', 'tasks'],
    });

    try {
      await env.client.insertMany('projects', projects, { skipOutbox: true });
      await env.client.insertMany('tasks', tasks, { skipOutbox: true });

      const raw = env.db.raw;
      const iters = scale.latencyIterations;
      const warmup = scale.warmupIterations;

      // 1. PK Lookup: raw node:sqlite vs local-lite findById()
      const rawSelectById = raw.prepare('SELECT * FROM "tasks" WHERE "id" = ?');
      const rawPk = await measureLatency({
        suite: SUITE,
        name: '[Raw SQLite] SELECT by PK',
        description: 'Direct node:sqlite stmt.get(id) baseline',
        iterations: iters,
        warmup,
        fn: async (i) => {
          rawSelectById.get(tasks[Math.abs(i) % tasks.length].id);
        },
      });
      results.push(rawPk);

      const llPk = await measureLatency({
        suite: SUITE,
        name: '[local-lite] client.findById()',
        description: 'Same PK lookup via LocalFirstClient',
        iterations: iters,
        warmup,
        fn: async (i) => {
          await env.client.findById(
            'tasks',
            tasks[Math.abs(i) % tasks.length].id,
          );
        },
      });
      if (rawPk.latency && llPk.latency) {
        const delta = (llPk.latency.p50Ms - rawPk.latency.p50Ms).toFixed(3);
        const ratio =
          rawPk.latency.p50Ms > 0
            ? (llPk.latency.p50Ms / rawPk.latency.p50Ms).toFixed(2)
            : '1.00';
        llPk.note = `+${delta}ms p50 vs raw SQLite (${ratio}x)`;
      }
      results.push(llPk);

      // 2. Filtered + Paginated SELECT: raw SQLite vs local-lite findMany()
      const rawSelectFiltered = raw.prepare(
        'SELECT * FROM "tasks" WHERE "status" IN (?, ?) AND "priority" >= ? ORDER BY "updated_at" DESC LIMIT 25 OFFSET ?',
      );
      const rawFiltered = await measureLatency({
        suite: SUITE,
        name: '[Raw SQLite] Filtered + paginated',
        description: 'Direct prepared SELECT WHERE ... ORDER BY ... LIMIT 25',
        iterations: iters,
        warmup,
        fn: async (i) => {
          rawSelectFiltered.all(
            'in_progress',
            'review',
            3,
            (Math.abs(i) % 5) * 25,
          );
        },
      });
      results.push(rawFiltered);

      const llFiltered = await measureLatency({
        suite: SUITE,
        name: '[local-lite] client.findMany()',
        description: 'Same query through SQL pushdown compiler',
        iterations: iters,
        warmup,
        fn: async (i) => {
          await env.client.findMany('tasks', {
            where: {
              status: { $in: ['in_progress', 'review'] },
              priority: { $gte: 3 },
            },
            orderBy: 'updated_at',
            order: 'desc',
            limit: 25,
            offset: (Math.abs(i) % 5) * 25,
          });
        },
      });
      if (rawFiltered.latency && llFiltered.latency) {
        const delta = (
          llFiltered.latency.p50Ms - rawFiltered.latency.p50Ms
        ).toFixed(3);
        const ratio =
          rawFiltered.latency.p50Ms > 0
            ? (llFiltered.latency.p50Ms / rawFiltered.latency.p50Ms).toFixed(2)
            : '1.00';
        llFiltered.note = `+${delta}ms p50 vs raw SQLite (${ratio}x)`;
      }
      results.push(llFiltered);

      // 3. Single-row INSERT: raw SQLite vs local-lite (skipOutbox) vs local-lite (with outbox)
      const rawInsertStmt = raw.prepare(
        'INSERT INTO "tasks" ("id", "project_id", "assignee_id", "title", "description", "status", "priority", "story_points", "labels", "due_at", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const rawIns = await measureLatency({
        suite: SUITE,
        name: '[Raw SQLite] Single INSERT',
        description: 'Direct prepared INSERT into tasks',
        iterations: iters,
        warmup,
        fn: async (i) => {
          const ts = Date.now();
          rawInsertStmt.run(
            `raw-ins-${i}`,
            'proj-00000',
            'user-1',
            `Raw task ${i}`,
            'Raw baseline row',
            'todo',
            3,
            2,
            '["raw"]',
            ts + 86_400_000,
            ts,
            ts,
          );
        },
      });
      results.push(rawIns);

      const llInsNoOutbox = await measureLatency({
        suite: SUITE,
        name: '[local-lite] insert() skipOutbox',
        description: 'LocalFirstClient insert without outbox tracking',
        iterations: iters,
        warmup,
        fn: async (i) => {
          const ts = Date.now();
          await env.client.insert(
            'tasks',
            {
              id: `ll-noob-${i}`,
              project_id: 'proj-00000',
              assignee_id: 'user-1',
              title: `LL task ${i}`,
              description: 'Local-lite row',
              status: 'todo',
              priority: 3,
              story_points: 2,
              labels: '["ll"]',
              due_at: ts + 86_400_000,
              created_at: ts,
              updated_at: ts,
            },
            { skipOutbox: true },
          );
        },
      });
      if (rawIns.latency && llInsNoOutbox.latency) {
        const delta = (
          llInsNoOutbox.latency.p50Ms - rawIns.latency.p50Ms
        ).toFixed(3);
        const ratio =
          rawIns.latency.p50Ms > 0
            ? (llInsNoOutbox.latency.p50Ms / rawIns.latency.p50Ms).toFixed(2)
            : '1.00';
        llInsNoOutbox.note = `+${delta}ms p50 vs raw SQLite (${ratio}x)`;
      }
      results.push(llInsNoOutbox);

      const llInsOutbox = await measureLatency({
        suite: SUITE,
        name: '[local-lite] insert() with outbox',
        description: 'Full transactional dual-write (table + sync_outbox)',
        iterations: iters,
        warmup,
        fn: async (i) => {
          const ts = Date.now();
          await env.client.insert('tasks', {
            id: `ll-ob-${i}`,
            project_id: 'proj-00000',
            assignee_id: 'user-1',
            title: `LL outbox task ${i}`,
            description: 'Local-lite dual-write row',
            status: 'todo',
            priority: 3,
            story_points: 2,
            labels: '["ll","sync"]',
            due_at: ts + 86_400_000,
            created_at: ts,
            updated_at: ts,
          });
        },
      });
      if (rawIns.latency && llInsOutbox.latency) {
        const delta = (
          llInsOutbox.latency.p50Ms - rawIns.latency.p50Ms
        ).toFixed(3);
        const ratio =
          rawIns.latency.p50Ms > 0
            ? (llInsOutbox.latency.p50Ms / rawIns.latency.p50Ms).toFixed(2)
            : '1.00';
        llInsOutbox.note = `+${delta}ms p50 vs raw SQLite (${ratio}x — includes atomic outbox TX)`;
      }
      results.push(llInsOutbox);

      // 4. Bulk INSERT inside a transaction: raw SQLite vs local-lite insertMany()
      const bulkSize = Math.min(1000, scale.datasetSize);
      const bulkRows = generateRealisticDataset(10, bulkSize, 0).tasks;

      const rawBulk = await measureWorkload({
        suite: SUITE,
        name: `[Raw SQLite] Bulk TX (${bulkSize} rows)`,
        description: 'Single BEGIN/COMMIT prepared INSERT loop',
        operations: bulkSize,
        fn: async () => {
          raw.exec('BEGIN IMMEDIATE');
          try {
            for (let i = 0; i < bulkRows.length; i++) {
              const r = bulkRows[i];
              rawInsertStmt.run(
                `raw-bulk-${i}`,
                r.project_id,
                r.assignee_id,
                r.title,
                r.description,
                r.status,
                r.priority,
                r.story_points,
                r.labels,
                r.due_at,
                r.created_at,
                r.updated_at,
              );
            }
            raw.exec('COMMIT');
          } catch (err) {
            raw.exec('ROLLBACK');
            throw err;
          }
        },
      });
      results.push(rawBulk);

      const llBulk = await measureWorkload({
        suite: SUITE,
        name: `[local-lite] insertMany (${bulkSize} rows)`,
        description: 'Atomic insertMany() with outbox dual-write',
        operations: bulkSize,
        fn: async () => {
          const rows = bulkRows.map((r, i) => ({ ...r, id: `ll-bulk-${i}` }));
          await env.client.insertMany('tasks', rows);
        },
      });
      const bulkRatio = (llBulk.totalMs / rawBulk.totalMs).toFixed(2);
      llBulk.note = `${bulkRatio}x raw SQLite (${rawBulk.totalMs.toFixed(1)}ms vs ${llBulk.totalMs.toFixed(1)}ms, includes outbox + events)`;
      results.push(llBulk);
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

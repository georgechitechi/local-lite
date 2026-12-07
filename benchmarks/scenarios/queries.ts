import {
  createBenchClient,
  createRealisticSchema,
  generateRealisticDataset,
  measureLatency,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Real-World App Queries';

export const queriesScenario: BenchmarkScenario = {
  id: 'queries',
  title: SUITE,
  description:
    'Point lookups, batched IN queries, paginated lists, JOINs, SQL aggregations, eager .with() vs N+1, and .prepare() reuse.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { projects, tasks, comments } = generateRealisticDataset(
      scale.projectCount,
      scale.datasetSize,
      1,
    );

    const env = await createBenchClient(storageMode, 'queries', {
      tables: ['projects', 'tasks', 'comments'],
      relationships: [
        { table: 'tasks', foreignKey: 'project_id', references: 'projects' },
        { table: 'comments', foreignKey: 'task_id', references: 'tasks' },
      ],
    });

    try {
      await createRealisticSchema(env.db.adapter);
      await env.client.insertMany('projects', projects, { skipOutbox: true });
      await env.client.insertMany('tasks', tasks, { skipOutbox: true });
      await env.client.insertMany('comments', comments, { skipOutbox: true });

      const iters = scale.latencyIterations;
      const warmup = scale.warmupIterations;

      // 1. Indexed PK lookup: findById()
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'findById() PK lookup',
          description: `Primary key point lookup over ${tasks.length.toLocaleString()} tasks`,
          iterations: iters,
          warmup,
          fn: async (i) => {
            const idx = Math.abs(i) % tasks.length;
            await env.client.findById('tasks', tasks[idx].id);
          },
        }),
      );

      // 2. Batched PK lookup: findByIds() (25 rows per call)
      const batchIdsSize = 25;
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'findByIds() batched (25 ids)',
          description: 'Single-trip WHERE id IN (...) batch hydration',
          iterations: iters,
          warmup,
          fn: async (i) => {
            const base = (Math.abs(i) * batchIdsSize) % tasks.length;
            const ids = Array.from(
              { length: batchIdsSize },
              (_, k) => tasks[(base + k) % tasks.length].id,
            );
            await env.client.findByIds('tasks', ids);
          },
        }),
      );

      // 3. Paginated filtered list view: findMany() with SQL pushdown
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'findMany() filtered + paginated',
          description:
            'WHERE status IN (...) AND priority >= 3 ORDER BY updated_at DESC LIMIT 25',
          iterations: iters,
          warmup,
          fn: async (i) => {
            const page = Math.abs(i) % 5;
            await env.client.findMany('tasks', {
              where: {
                status: { $in: ['in_progress', 'review'] },
                priority: { $gte: 3 },
              },
              orderBy: 'updated_at',
              order: 'desc',
              limit: 25,
              offset: page * 25,
            });
          },
        }),
      );

      // 4. QueryBuilder INNER JOIN + filter + sort
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'QueryBuilder INNER JOIN + sort',
          description: 'tasks JOIN projects filtered by status & priority',
          iterations: Math.min(100, iters),
          warmup,
          fn: async () => {
            await env.client
              .from('tasks')
              .join('projects', 'tasks.project_id', 'projects.id')
              .where('tasks.status', '$in', ['in_progress', 'review'])
              .where('tasks.priority', '$gte', 4)
              .orderBy('tasks.updated_at', 'DESC')
              .limit(30)
              .execute();
          },
        }),
      );

      // 5. Dashboard KPIs: SQL aggregate() (count, sum, avg, min, max)
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'QueryBuilder aggregate() KPIs',
          description: 'Single SQL pass: count + sum/avg/min/max story_points',
          iterations: iters,
          warmup,
          fn: async () => {
            await env.client.aggregate('tasks', {
              where: { status: { $ne: 'backlog' } },
              count: true,
              sum: ['story_points'],
              avg: ['story_points'],
              min: ['priority'],
              max: ['priority'],
            });
          },
        }),
      );

      // 6. Eager relation preloading .with() vs manual N+1
      const pageLimit = Math.min(20, projects.length);
      const eagerEntry = await measureLatency({
        suite: SUITE,
        name: 'QueryBuilder .with() eager load',
        description: `Load ${pageLimit} active projects + all their tasks in 2 SQL trips`,
        iterations: Math.min(60, iters),
        warmup: 3,
        fn: async () => {
          await env.client
            .from('projects')
            .where('status', '$eq', 'active')
            .limit(pageLimit)
            .with({ table: 'tasks', as: 'tasks', foreignKey: 'project_id' })
            .execute();
        },
      });
      results.push(eagerEntry);

      const nPlusOneEntry = await measureLatency({
        suite: SUITE,
        name: 'Manual N+1 relation queries',
        description: `Same ${pageLimit} projects loaded via 1 + N individual queries`,
        iterations: Math.min(60, iters),
        warmup: 3,
        fn: async () => {
          const projs = await env.client
            .from('projects')
            .where('status', '$eq', 'active')
            .limit(pageLimit)
            .execute();
          for (const p of projs) {
            await env.client
              .from('tasks')
              .where('project_id', '$eq', p.id)
              .execute();
          }
        },
      });
      if (
        eagerEntry.latency &&
        nPlusOneEntry.latency &&
        eagerEntry.latency.p50Ms > 0
      ) {
        const speedup = (
          nPlusOneEntry.latency.p50Ms / eagerEntry.latency.p50Ms
        ).toFixed(2);
        eagerEntry.note = `${speedup}x faster p50 than N+1 (${nPlusOneEntry.latency.p50Ms.toFixed(2)}ms)`;
      }
      results.push(nPlusOneEntry);

      // 7. Compiled .prepare() query reuse vs rebuilding QueryBuilder
      const prepared = env.client
        .from('tasks')
        .where('project_id', '$eq', projects[0].id)
        .where('priority', '$gte', 3)
        .orderBy('updated_at', 'DESC')
        .limit(20)
        .prepare();

      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'QueryBuilder .prepare() reuse',
          description: 'Pre-compiled SQL + params executed repeatedly',
          iterations: iters,
          warmup,
          fn: async (i) => {
            const p = projects[Math.abs(i) % projects.length];
            await prepared.execute([p.id, ...prepared.params.slice(1)]);
          },
        }),
      );

      // 8. Slow-query observability instrumentation overhead (slowQueryThresholdMs enabled)
      let slowHits = 0;
      (env.client as any).slowQueryThresholdMs = 50;
      (env.client as any).onSlowQuery = () => {
        slowHits += 1;
      };
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'QueryBuilder + slowQuery hook',
          description:
            'Same prepared query with slowQueryThresholdMs=50 active',
          iterations: iters,
          warmup,
          fn: async (i) => {
            const p = projects[Math.abs(i) % projects.length];
            await prepared.execute([p.id, ...prepared.params.slice(1)]);
          },
          note: `${slowHits} slow queries (>50ms)`,
        }),
      );
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

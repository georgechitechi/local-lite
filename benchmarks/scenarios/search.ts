import {
  createBenchClient,
  createRealisticSchema,
  generateRealisticDataset,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Full-Text Search (FTS5)';

export const searchScenario: BenchmarkScenario = {
  id: 'search',
  title: SUITE,
  description:
    'SQLite FTS5 index rebuild, BM25 ranked search with prefix matching + snippets + row hydration, and live auto-indexing.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const { tasks } = generateRealisticDataset(
      scale.projectCount,
      scale.searchDocCount,
      0,
    );

    const env = await createBenchClient(storageMode, 'fts5-search', {
      tables: ['tasks'],
    });

    try {
      await createRealisticSchema(env.db.adapter);
      await env.client.insertMany('tasks', tasks, { skipOutbox: true });

      await env.client.search.createIndex({
        table: 'tasks',
        columns: ['title', 'description'],
      });

      // 1. Bulk FTS5 index rebuild
      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'search.rebuildIndex() FTS5',
          description: `Indexes ${tasks.length.toLocaleString()} task titles & descriptions into FTS5`,
          operations: tasks.length,
          fn: async () => {
            await env.client.search.rebuildIndex('tasks', tasks);
          },
        }),
      );

      // 2. Ranked BM25 search with snippets & row hydration
      const queries = [
        'offline invoice',
        'SQLite WAL',
        'conflict resolver',
        'outbox coalesc',
        'encrypted customer',
        'delta cursor',
        'FTS5 search',
        'mobile attachment',
      ];
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'search.query() BM25 + hydration',
          description:
            'Prefix-matched FTS5 query with BM25 ranking, snippets, and full row hydration (limit 20)',
          iterations: scale.latencyIterations,
          warmup: scale.warmupIterations,
          fn: async (i) => {
            const q = queries[Math.abs(i) % queries.length];
            await env.client.search.query('tasks', q, {
              limit: 20,
              prefixMatch: true,
              hydrateRow: true,
              highlight: { startTag: '<b>', endTag: '</b>' },
            });
          },
        }),
      );

      // 3. Ranked BM25 search without row hydration (FTS5-only)
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'search.query() FTS5-only',
          description: 'Prefix-matched FTS5 query without SQLite row hydration',
          iterations: scale.latencyIterations,
          warmup: scale.warmupIterations,
          fn: async (i) => {
            const q = queries[Math.abs(i) % queries.length];
            await env.client.search.query('tasks', q, {
              limit: 20,
              prefixMatch: true,
              hydrateRow: false,
            });
          },
        }),
      );

      // 4. Live incremental insert with FTS5 auto-indexing listener active
      const liveInserts = Math.min(80, scale.latencyIterations);
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'insert() with live FTS5 auto-index',
          description:
            'Optimistic insert triggering reactive FTS5 incremental indexing',
          iterations: liveInserts,
          warmup: 3,
          fn: async (i) => {
            const id = i < 0 ? `fts-warm-${-i}` : `fts-live-${i}`;
            await env.client.insert('tasks', {
              id,
              project_id: 'proj-00001',
              title: `Live indexed sync task #${i}`,
              description:
                'Automatically indexed in FTS5 via event emitter hook.',
              status: 'todo',
              priority: 3,
              story_points: 2,
              created_at: Date.now(),
              updated_at: Date.now(),
            });
          },
        }),
      );
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

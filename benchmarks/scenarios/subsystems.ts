import {
  exportTablesToJson,
  importTablesFromJson,
} from '../../dist/utils/portability.js';
import {
  createBenchClient,
  createRealisticSchema,
  generateRealisticDataset,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Subsystems (KV, Actions, Blobs, Export)';

export const subsystemsScenario: BenchmarkScenario = {
  id: 'subsystems',
  title: SUITE,
  description:
    'Key-Value store, offline Action outbox, SHA-256 Blob storage, and JSON database export/import portability.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const env = await createBenchClient(storageMode, 'subsystems', {
      tables: ['projects', 'tasks'],
    });

    try {
      await createRealisticSchema(env.db.adapter);

      // 1. KV Store set / get / delete
      const kvIters = Math.min(100, scale.latencyIterations);
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'kvStore set + get + delete',
          description: 'Typed JSON preference write, read, and delete cycle',
          iterations: kvIters,
          warmup: 5,
          fn: async (i) => {
            const key = `bench:pref:${i}`;
            await env.client.kvStore.set(key, {
              theme: 'dark',
              syncInterval: 5000,
              index: i,
            });
            await env.client.kvStore.get(key);
            await env.client.kvStore.delete(key);
          },
        }),
      );

      // 2. Offline Action Outbox enqueue + cancel + prune
      const actionIters = Math.min(80, scale.latencyIterations);
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'actions.enqueue() + cancel()',
          description:
            'Offline transactional action queue write & cancellation',
          iterations: actionIters,
          warmup: 3,
          fn: async (i) => {
            const rec = await env.client.actions.enqueue({
              action: 'send-invoice-email',
              payload: { invoiceId: `inv-${i}`, to: 'billing@example.com' },
            });
            await env.client.actions.cancel(rec.id);
          },
        }),
      );
      await env.client.actions.prune({ cancelledOlderThanMs: 0 });

      // 3. Blob Storage save (with SHA-256) + get + delete (16 KB payloads)
      const blobPayload = 'A'.repeat(16 * 1024);
      const blobIters = Math.min(40, scale.latencyIterations);
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'storage 16KB blob + SHA-256',
          description: 'Save 16 KB attachment with SHA-256 hash, read, delete',
          iterations: blobIters,
          warmup: 2,
          fn: async (i) => {
            const key = `attachments/receipt-${i}.txt`;
            await env.client.storage.save(key, blobPayload, {
              mimeType: 'text/plain',
              autoUpload: false,
            });
            await env.client.storage.get(key);
            await env.client.storage.delete(key);
          },
        }),
      );

      // 4. Portability: exportTablesToJson & importTablesFromJson
      const exportRows = Math.min(1000, scale.datasetSize);
      const { projects, tasks } = generateRealisticDataset(
        scale.projectCount,
        exportRows,
        0,
      );
      await env.client.insertMany('projects', projects, { skipOutbox: true });
      await env.client.insertMany('tasks', tasks, { skipOutbox: true });

      let exportedJson = '';
      const totalExported = projects.length + tasks.length;

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'exportTablesToJson()',
          description: `Full multi-table JSON export (${totalExported.toLocaleString()} rows)`,
          operations: totalExported,
          fn: async () => {
            exportedJson = await exportTablesToJson(env.client, {
              tables: ['projects', 'tasks'],
            });
            return `${(exportedJson.length / 1024).toFixed(1)} KB JSON`;
          },
        }),
      );

      const importEnv = await createBenchClient(
        storageMode,
        'subsystems-import',
        {
          tables: ['projects', 'tasks'],
        },
      );
      try {
        await createRealisticSchema(importEnv.db.adapter);
        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'importTablesFromJson()',
            description: `Full multi-table JSON restore (${totalExported.toLocaleString()} rows, skipOutbox)`,
            operations: totalExported,
            fn: async () => {
              await importTablesFromJson(importEnv.client, exportedJson, {
                mode: 'replace',
                skipOutbox: true,
              });
            },
          }),
        );
      } finally {
        await importEnv.cleanup();
      }
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

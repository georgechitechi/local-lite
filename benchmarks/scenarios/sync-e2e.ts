import { LocalFirstClient } from '../../dist/core/client.js';
import { OutboxStore } from '../../dist/core/outbox-store.js';
import { SelfHostedRemoteAdapter } from '../../dist/adapters/remote/self-hosted.js';
import { DefaultNetworkStatusProvider } from '../../dist/adapters/network/index.js';
import {
  createServer,
  createSyncEndpoint,
  defineServerConfig,
  MemoryServerSyncStorage,
} from '../../dist/server/index.js';
import {
  createBenchDatabase,
  createRealisticSchema,
  generateRealisticDataset,
  measureLatency,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'End-to-End Self-Hosted Sync';

export const syncE2EScenario: BenchmarkScenario = {
  id: 'sync-e2e',
  title: SUITE,
  description:
    'Two real LocalFirstClient instances syncing via SelfHostedRemoteAdapter <-> createSyncEndpoint() (JSON HTTP framing, auth, 50-op outbox batching, cursor deltas).',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];

    const storage = new MemoryServerSyncStorage({
      maxChangeLogEntries: Math.max(20_000, scale.syncBatchSize * 4),
    });
    const server = createServer(
      defineServerConfig({
        config: {},
        endpoints: {
          '/api/sync': createSyncEndpoint({
            storage,
            secret: 'bench-sync-secret',
          }),
        },
      }),
    );

    const inProcessFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input as Request).url;
      return await server.fetch(new Request(url, init));
    };

    const dbA = createBenchDatabase(storageMode, 'sync-device-a');
    const dbB = createBenchDatabase(storageMode, 'sync-device-b');

    const remoteA = new SelfHostedRemoteAdapter({
      url: 'http://localhost/api/sync',
      token: 'bench-sync-secret',
      tables: ['tasks'],
      fetch: inProcessFetch,
    });
    const remoteB = new SelfHostedRemoteAdapter({
      url: 'http://localhost/api/sync',
      token: 'bench-sync-secret',
      tables: ['tasks'],
      fetch: inProcessFetch,
    });

    const clientA = new LocalFirstClient({
      local: dbA.adapter,
      remote: remoteA,
      network: new DefaultNetworkStatusProvider(true),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });
    const clientB = new LocalFirstClient({
      local: dbB.adapter,
      remote: remoteB,
      network: new DefaultNetworkStatusProvider(true),
      tables: ['tasks'],
      autoSchema: true,
      autoStart: false,
      logger: false,
    });

    try {
      await createRealisticSchema(dbA.adapter);
      await createRealisticSchema(dbB.adapter);
      await clientA.initialize();
      await clientB.initialize();

      const { tasks } = generateRealisticDataset(
        scale.projectCount,
        scale.syncBatchSize,
        0,
      );

      // Queue offline mutations on Device A
      await clientA.insertMany('tasks', tasks);

      // 1. Outbox drain: Device A pushes all pending mutations to server in 50-op batches
      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'Device A outbox drain (push)',
          description:
            'Pushes offline backlog in 50-op HTTP JSON batches to createSyncEndpoint()',
          operations: tasks.length,
          fn: async () => {
            let batches = 0;
            while ((await OutboxStore.getCounts(dbA.adapter)).pending > 0) {
              await clientA.syncWorker.pushLocalChanges();
              batches += 1;
            }
            return `${batches} HTTP push batches (50 ops/batch)`;
          },
        }),
      );

      // 1b. Gzip-compressed outbox drain (compress: true) — measures throughput & wire byte savings
      {
        const gzStorage = new MemoryServerSyncStorage({
          maxChangeLogEntries: Math.max(20_000, scale.syncBatchSize * 4),
        });
        const gzServer = createServer(
          defineServerConfig({
            config: {},
            endpoints: {
              '/api/sync': createSyncEndpoint({
                storage: gzStorage,
                secret: 'bench-sync-secret',
              }),
            },
          }),
        );

        let compressedBytes = 0;
        const rawBytes = JSON.stringify({ operations: tasks }).length;
        const gzFetch: typeof fetch = async (input, init) => {
          const url =
            typeof input === 'string' ? input : (input as Request).url;
          if (init?.body instanceof Uint8Array) {
            compressedBytes += init.body.byteLength;
          } else if (typeof init?.body === 'string') {
            compressedBytes += Buffer.byteLength(init.body, 'utf8');
          }
          return await gzServer.fetch(new Request(url, init));
        };

        const dbGz = createBenchDatabase(storageMode, 'sync-device-gz');
        const remoteGz = new SelfHostedRemoteAdapter({
          url: 'http://localhost/api/sync',
          token: 'bench-sync-secret',
          tables: ['tasks'],
          compress: true,
          compressMinBytes: 512,
          fetch: gzFetch,
        });
        const clientGz = new LocalFirstClient({
          local: dbGz.adapter,
          remote: remoteGz,
          network: new DefaultNetworkStatusProvider(true),
          tables: ['tasks'],
          autoSchema: true,
          autoStart: false,
          logger: false,
        });
        try {
          await createRealisticSchema(dbGz.adapter);
          await clientGz.initialize();
          await clientGz.insertMany('tasks', tasks);

          results.push(
            await measureWorkload({
              suite: SUITE,
              name: 'Device A outbox drain (gzip)',
              description:
                'Pushes offline backlog with Content-Encoding: gzip compression',
              operations: tasks.length,
              fn: async () => {
                while (
                  (await OutboxStore.getCounts(dbGz.adapter)).pending > 0
                ) {
                  await clientGz.syncWorker.pushLocalChanges();
                }
                const savedPct =
                  rawBytes > 0
                    ? Math.round((1 - compressedBytes / rawBytes) * 100)
                    : 0;
                return `${(compressedBytes / 1024).toFixed(1)} KB wire vs ${(rawBytes / 1024).toFixed(1)} KB raw (${savedPct}% smaller)`;
              },
            }),
          );
        } finally {
          await clientGz.close().catch(() => {});
          dbGz.cleanup();
        }
      }

      // 2. Device B cold pull from server cursor 0
      {
        let materialized = 0;
        const pullEntry = await measureWorkload({
          suite: SUITE,
          name: 'Device B full delta pull',
          description:
            'Pulls synced rows over HTTP JSON and applies them locally to SQLite',
          operations: tasks.length,
          fn: async () => {
            await clientB.syncWorker.pullRemoteChanges();
            materialized = await clientB.from('tasks').count();
            return `${materialized.toLocaleString()} rows materialized on Device B`;
          },
        });
        if (materialized > 0) {
          pullEntry.operations = materialized;
          pullEntry.opsPerSec = Math.round(
            (materialized / pullEntry.totalMs) * 1000,
          );
        }
        results.push(pullEntry);
      }

      // 3. Incremental two-device sync roundtrip (Device A edit -> push -> Device B pull)
      const roundtrips = Math.min(50, scale.latencyIterations);
      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'Two-device incremental roundtrip',
          description:
            'Device A update -> pushLocalChanges() -> Device B pullRemoteChanges()',
          iterations: roundtrips,
          warmup: 3,
          fn: async (i) => {
            const target = tasks[Math.abs(i) % tasks.length];
            await clientA.update('tasks', target.id, {
              status: i % 2 === 0 ? 'review' : 'done',
              priority: (Math.abs(i) % 5) + 1,
            });
            await clientA.syncWorker.pushLocalChanges();
            await clientB.syncWorker.pullRemoteChanges();
          },
        }),
      );

      // 4. Local-First UX Proof under 4G Mobile Network (80ms RTT)
      const simulatedRttMs = 80;
      const networkIters = 10;
      const slowFetch: typeof fetch = async (input, init) => {
        await new Promise((r) => setTimeout(r, simulatedRttMs));
        return await inProcessFetch(input, init);
      };

      const localWriteEntry = await measureLatency({
        suite: SUITE,
        name: 'Local-first UI write (80ms 4G net)',
        description:
          'Optimistic client.insert() returns immediately while sync happens asynchronously',
        iterations: networkIters,
        warmup: 2,
        fn: async (i) => {
          await clientA.insert('tasks', {
            id: `lf-4g-${i}`,
            project_id: 'proj-00000',
            title: `Field inspection #${i}`,
            status: 'in_progress',
            priority: 4,
            story_points: 2,
            created_at: Date.now(),
            updated_at: Date.now(),
          });
        },
      });

      const cloudBlockingEntry = await measureLatency({
        suite: SUITE,
        name: 'Cloud-blocking write (80ms 4G net)',
        description:
          'Traditional REST POST waiting for 80ms 4G network roundtrip before UI updates',
        iterations: networkIters,
        warmup: 1,
        fn: async (i) => {
          await slowFetch('http://localhost/api/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer bench-sync-secret',
            },
            body: JSON.stringify({
              operations: [
                {
                  id: `cloud-op-${i}`,
                  tableName: 'tasks',
                  rowId: `cloud-4g-${i}`,
                  operation: 'INSERT',
                  payload: { id: `cloud-4g-${i}`, title: `Cloud #${i}` },
                  timestamp: Date.now(),
                },
              ],
            }),
          });
        },
      });

      if (
        localWriteEntry.latency &&
        cloudBlockingEntry.latency &&
        localWriteEntry.latency.p50Ms > 0
      ) {
        const uxSpeedup = Math.round(
          cloudBlockingEntry.latency.p50Ms / localWriteEntry.latency.p50Ms,
        );
        localWriteEntry.note = `${uxSpeedup}x faster UI response than blocking 4G REST (${cloudBlockingEntry.latency.p50Ms.toFixed(1)}ms)`;
      }
      results.push(localWriteEntry);
      results.push(cloudBlockingEntry);
    } finally {
      await clientA.close().catch(() => {});
      await clientB.close().catch(() => {});
      dbA.cleanup();
      dbB.cleanup();
    }

    return results;
  },
};

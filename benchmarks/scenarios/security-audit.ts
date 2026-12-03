import { FieldEncryptor } from '../../dist/core/field-encryption.js';
import { AuditManager } from '../../dist/core/audit.js';
import {
  createBenchClient,
  createRealisticSchema,
  measureLatency,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Security (AES-256-GCM) & Audit Trail';

export const securityAuditScenario: BenchmarkScenario = {
  id: 'security-audit',
  title: SUITE,
  description:
    'FieldEncryptor AES-256-GCM column encryption overhead vs plaintext, plus AuditManager record/history/undo/redo.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const iters = Math.min(120, scale.latencyIterations);
    const warmup = Math.min(10, scale.warmupIterations);

    // 1. FieldEncryptor AES-256-GCM payload encrypt + insert + findById + decrypt vs Plaintext
    const env = await createBenchClient(storageMode, 'security-audit', {
      tables: ['tasks'],
    });

    try {
      await createRealisticSchema(env.db.adapter);

      const encryptor = new FieldEncryptor({
        key: 'local-lite-benchmark-master-secret-key-2026',
        encryptedColumns: {
          tasks: ['title', 'description'],
        },
      });

      const plainEntry = await measureLatency({
        suite: SUITE,
        name: 'Plaintext insert + findById',
        description: 'Baseline unencrypted write + read roundtrip',
        iterations: iters,
        warmup,
        fn: async (i) => {
          const id = i < 0 ? `plain-w-${-i}` : `plain-${i}`;
          await env.client.insert(
            'tasks',
            {
              id,
              project_id: 'proj-00001',
              title: `Confidential patient note #${i}`,
              description:
                'Sensitive PII payload containing billing details and notes.',
              status: 'todo',
              priority: 3,
              story_points: 2,
              created_at: Date.now(),
              updated_at: Date.now(),
            },
            { skipOutbox: true },
          );
          await env.client.findById('tasks', id);
        },
      });
      results.push(plainEntry);

      const encEntry = await measureLatency({
        suite: SUITE,
        name: 'AES-256-GCM FieldEncryptor roundtrip',
        description:
          'Encrypt 2 columns -> insert -> findById -> decrypt 2 columns',
        iterations: iters,
        warmup,
        fn: async (i) => {
          const id = i < 0 ? `enc-w-${-i}` : `enc-${i}`;
          const payload = await encryptor.encryptPayload('tasks', {
            id,
            project_id: 'proj-00001',
            title: `Confidential patient note #${i}`,
            description:
              'Sensitive PII payload containing billing details and notes.',
            status: 'todo',
            priority: 3,
            story_points: 2,
            created_at: Date.now(),
            updated_at: Date.now(),
          });
          await env.client.insert('tasks', payload, { skipOutbox: true });
          const row = await env.client.findById('tasks', id);
          if (row) {
            await encryptor.decryptRow('tasks', row);
          }
        },
      });

      if (plainEntry.latency && encEntry.latency) {
        const overheadMs = (
          encEntry.latency.p50Ms - plainEntry.latency.p50Ms
        ).toFixed(2);
        encEntry.note = `+${overheadMs}ms p50 crypto overhead vs plaintext`;
      }
      results.push(encEntry);

      // 2. AuditManager record + undo + redo cycle
      const audit = new AuditManager(env.db.adapter);
      await audit.initialize();

      const auditIters = Math.min(60, iters);
      await env.client.insert(
        'tasks',
        {
          id: 'audit-target',
          project_id: 'proj-00001',
          title: 'Initial state',
          status: 'backlog',
          priority: 1,
          story_points: 1,
          created_at: Date.now(),
          updated_at: Date.now(),
        },
        { skipOutbox: true },
      );

      results.push(
        await measureLatency({
          suite: SUITE,
          name: 'AuditManager record + undo + redo',
          description:
            'Records row diff in _audit_log, reverts via undo(), then reapplies via redo()',
          iterations: auditIters,
          warmup: 3,
          fn: async (i) => {
            const before = { title: `State ${i}`, status: 'backlog' };
            const after = { title: `State ${i + 1}`, status: 'in_progress' };
            await env.client.update('tasks', 'audit-target', after, {
              skipOutbox: true,
            });
            await audit.record({
              tableName: 'tasks',
              rowId: 'audit-target',
              operation: 'UPDATE',
              before,
              after,
              actor: 'user-1',
            });
            await audit.undo(env.client);
            await audit.redo(env.client);
          },
        }),
      );
    } finally {
      await env.cleanup();
    }

    return results;
  },
};

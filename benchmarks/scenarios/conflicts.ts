import {
  createFieldMergeResolver,
  lastWriteWinsResolver,
  mergeLWWElementSet,
  mergePNCounter,
  type LWWElementSetState,
  type PNCounterState,
} from '../../dist/core/conflict.js';
import {
  ConflictQueueManager,
  createManualConflictResolver,
} from '../../dist/core/conflict-queue.js';
import type { DeltaChange } from '../../dist/core/types.js';
import {
  createBenchClient,
  createRealisticSchema,
  measureWorkload,
  type BenchmarkEntry,
  type BenchmarkScenario,
} from '../harness.ts';

const SUITE = 'Conflict Resolution & CRDTs';

export const conflictsScenario: BenchmarkScenario = {
  id: 'conflicts',
  title: SUITE,
  description:
    'Conflicting offline edits resolved during applyDeltasLocally() with LWW vs 3-way Field Merge + CRDTs.',
  async run({ scale, storageMode }) {
    const results: BenchmarkEntry[] = [];
    const conflictCount = scale.syncBatchSize;

    // 1. Conflict storm with Last-Write-Wins (LWW)
    {
      const env = await createBenchClient(storageMode, 'conflicts-lww', {
        tables: ['tasks'],
        conflictResolver: lastWriteWinsResolver,
      });
      try {
        await createRealisticSchema(env.db.adapter);

        // Seed local offline edits (leaves pending outbox records)
        const baseTs = 1760000000000;
        const seedRows = Array.from({ length: conflictCount }, (_, i) => ({
          id: `conf-${i}`,
          project_id: 'proj-00001',
          assignee_id: 'user-local',
          title: `Local title ${i}`,
          description: 'Edited offline on mobile',
          status: 'in_progress',
          priority: 2,
          story_points: 5,
          labels: '["local","mobile"]',
          due_at: baseTs + 86_400_000,
          created_at: baseTs,
          updated_at: baseTs + 1000,
        }));
        await env.client.insertMany('tasks', seedRows, {
          customTimestamp: baseTs + 1000,
        });

        const incoming: DeltaChange[] = Array.from(
          { length: conflictCount },
          (_, i) => ({
            tableName: 'tasks',
            rowId: `conf-${i}`,
            operation: 'UPDATE' as const,
            payload: {
              id: `conf-${i}`,
              title: `Remote title ${i}`,
              status: 'review',
              priority: 4,
            },
            // Half newer than local, half older
            timestamp: i % 2 === 0 ? baseTs + 2000 : baseTs + 500,
          }),
        );

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'Conflict storm (last-write-wins)',
            description:
              '100% conflicting remote deltas resolved via outbox index lookup + LWW',
            operations: conflictCount,
            fn: async () => {
              await env.client.syncWorker.applyDeltasLocally({
                timestamp: baseTs + 5000,
                changes: incoming,
              });
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 2. Conflict storm with 3-Way Field Merge + CRDT rules
    {
      const fieldMerge = createFieldMergeResolver({
        defaultWinner: 'newer',
        fieldRules: {
          tasks: {
            priority: 'max',
            labels: 'set-union',
            story_points: 'max',
          },
        },
      });

      const env = await createBenchClient(
        storageMode,
        'conflicts-field-merge',
        {
          tables: ['tasks'],
          conflictResolver: fieldMerge,
        },
      );
      try {
        await createRealisticSchema(env.db.adapter);

        const baseTs = 1760000000000;
        const seedRows = Array.from({ length: conflictCount }, (_, i) => ({
          id: `fm-${i}`,
          project_id: 'proj-00001',
          assignee_id: 'user-local',
          title: `Local title ${i}`,
          description: 'Offline description',
          status: 'in_progress',
          priority: 3,
          story_points: 5,
          labels: JSON.stringify(['offline', 'local']),
          due_at: baseTs + 86_400_000,
          created_at: baseTs,
          updated_at: baseTs + 1000,
        }));
        await env.client.insertMany('tasks', seedRows, {
          customTimestamp: baseTs + 1000,
        });

        const incoming: DeltaChange[] = Array.from(
          { length: conflictCount },
          (_, i) => ({
            tableName: 'tasks',
            rowId: `fm-${i}`,
            operation: 'UPDATE' as const,
            payload: {
              id: `fm-${i}`,
              title: `Remote title ${i}`,
              status: 'review',
              priority: i % 2 === 0 ? 5 : 1,
              labels: ['remote', 'sync'],
              story_points: 8,
            },
            timestamp: baseTs + 2000,
          }),
        );

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'Conflict storm (3-way field-merge)',
            description:
              '100% conflicting deltas merged field-by-field with set-union & max CRDT rules',
            operations: conflictCount,
            fn: async () => {
              await env.client.syncWorker.applyDeltasLocally({
                timestamp: baseTs + 5000,
                changes: incoming,
              });
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 2b. Manual ConflictQueueManager record + flush + resolve workflow
    {
      const manualCount = Math.min(100, conflictCount);
      const env = await createBenchClient(
        storageMode,
        'conflicts-manual-queue',
        {
          tables: ['tasks'],
        },
      );
      try {
        await createRealisticSchema(env.db.adapter);
        const queue = new ConflictQueueManager(env.db.adapter);
        await queue.initialize();
        (env.client.syncWorker as any).conflictResolver =
          createManualConflictResolver(queue, 'keep-local');

        const baseTs = 1760000000000;
        const seedRows = Array.from({ length: manualCount }, (_, i) => ({
          id: `mq-${i}`,
          project_id: 'proj-00001',
          assignee_id: 'user-local',
          title: `Local draft ${i}`,
          description: 'Offline edit',
          status: 'in_progress',
          priority: 2,
          story_points: 3,
          labels: '["local"]',
          due_at: baseTs + 86_400_000,
          created_at: baseTs,
          updated_at: baseTs + 1000,
        }));
        await env.client.insertMany('tasks', seedRows, {
          customTimestamp: baseTs + 1000,
        });

        const incoming: DeltaChange[] = Array.from(
          { length: manualCount },
          (_, i) => ({
            tableName: 'tasks',
            rowId: `mq-${i}`,
            operation: 'UPDATE' as const,
            payload: {
              id: `mq-${i}`,
              title: `Remote draft ${i}`,
              status: 'review',
            },
            timestamp: baseTs + 2000,
          }),
        );

        results.push(
          await measureWorkload({
            suite: SUITE,
            name: 'ConflictQueueManager capture+resolve',
            description:
              'Captures manual conflicts into _sync_conflicts, flushes, and resolves them',
            operations: manualCount * 2,
            fn: async () => {
              await env.client.syncWorker.applyDeltasLocally({
                timestamp: baseTs + 5000,
                changes: incoming,
              });
              const pending = await queue.listConflicts({ status: 'PENDING' });
              for (const item of pending) {
                await queue.resolveConflict(env.client, item.id, {
                  merged: { title: `Merged ${item.rowId}`, status: 'done' },
                });
              }
              return `${pending.length} conflicts queued & resolved`;
            },
          }),
        );
      } finally {
        await env.cleanup();
      }
    }

    // 3. Pure CRDT merge throughput (PN-Counter + LWW-Element-Set)
    {
      const crdtOps = scale.datasetSize * 10;
      const pnA: PNCounterState = {
        p: { dev1: 12, dev2: 4, dev3: 9 },
        n: { dev1: 2, dev3: 1 },
      };
      const pnB: PNCounterState = {
        p: { dev1: 10, dev2: 8, dev4: 5 },
        n: { dev2: 3, dev4: 1 },
      };
      const setA: LWWElementSetState = {
        add: { sync: 100, offline: 200, mobile: 300, billing: 400 },
        remove: { billing: 450 },
      };
      const setB: LWWElementSetState = {
        add: { sync: 150, sqlite: 350, billing: 500 },
        remove: { mobile: 320 },
      };

      results.push(
        await measureWorkload({
          suite: SUITE,
          name: 'CRDT merges (PN-Counter + LWW-Set)',
          description:
            'In-memory state merges for distributed counters and element sets',
          operations: crdtOps,
          fn: async () => {
            let sink = 0;
            for (let i = 0; i < crdtOps / 2; i++) {
              const pn = mergePNCounter(pnA, pnB);
              const s = mergeLWWElementSet(setA, setB);
              sink += pn.p.dev2 + s.add.billing;
            }
            if (sink < 0) throw new Error('unreachable');
          },
        }),
      );
    }

    return results;
  },
};

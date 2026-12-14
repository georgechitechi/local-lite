---
title: Commands, Projections, Outbox & Crons
description: Transactional domain commands with OCC retries, CommandRejection rollbacks, SQL projections, _server_outbox workers, and multi-instance crons.
---

# Commands, Projections, Outbox & Crons

## Transactional Domain Commands (`src/commands/`)

Place command modules under `src/commands/<module>.ts` (or `COMMANDS_DIR`). Each exported `defineCommand()` handler is automatically mounted at `POST /cmd/<module>/<exportName>` and exposed over `WS /ws` (`type: 'call'`).

```ts
// src/commands/todos.ts
import {
  defineCommand,
  CommandError,
  CommandRejection,
} from 'local-lite-server';

export const completeTodo = defineCommand({
  // Optional argument parser/validator
  args: (raw) => {
    if (typeof raw.id !== 'string' || !raw.id.trim()) {
      throw new CommandError('id is required', 400);
    }
    return { id: raw.id.trim() };
  },
  // Optional serializable transaction isolation with automatic OCC retries
  isolation: 'serializable',
  maxRetries: 3,

  async handler(ctx, args) {
    const todo = await ctx.db.get('todos', args.id);
    if (!todo) {
      throw new CommandRejection('NOT_FOUND', 'Todo does not exist.');
    }
    if (!ctx.auth.isAdmin && todo.owner_id !== ctx.auth.userId) {
      throw new CommandError('Forbidden', 403);
    }

    const updated = await ctx.db.patch('todos', args.id, { completed: true });
    // Atomically enqueued to _server_outbox in the same DB transaction
    ctx.emit('todo.completed', { id: args.id, userId: ctx.auth.userId });
    return updated;
  },
});
```

### `CommandContext` Reference

| Property / Method | Description |
| --- | --- |
| `ctx.auth` | `{ isAdmin: boolean; userId?: string }` |
| `ctx.db.get(table, id)` | Fetch a single non-deleted row by primary key inside the transaction |
| `ctx.db.list(table, opts?)` | Query rows with `{ where, orderBy, order, limit, offset, includeDeleted }` |
| `ctx.db.sql<T>(query, params?)` | Execute parameterized SQL inside the command transaction |
| `ctx.db.insert(table, data)` | Insert row, append `_server_changes`, and trigger projections |
| `ctx.db.patch(table, id, patch)` | Update row, append `_server_changes`, and trigger projections |
| `ctx.db.remove(table, id)` | Soft-delete row, append `_server_changes`, and trigger projections |
| `ctx.emit(topic, payload)` | Enqueue a domain event to `_server_outbox` committed atomically with the transaction |

### Error Types

- **`CommandError(message, status = 400)`** — Standard HTTP error response (e.g. `400`, `403`, `404`).
- **`CommandRejection(code, message, details?)`** — Structured domain rejection (`HTTP 409`) carrying `{ code, message, details }` so offline client outboxes know to roll back optimistic intents cleanly.

::: warning Idempotency-Key Behavior
`Idempotency-Key` responses are cached **in memory** per command and key. The cache is not shared across server instances or restarts, does not verify arguments or caller identity, and does not prevent concurrent duplicate executions. Enforce database-level uniqueness or state checks inside your command handler for strict exactly-once guarantees.
:::

## Incremental Projections (`src/projections.ts`)

`defineProjection()` runs inside the **same database transaction** as any mutating command, keeping summary or analytics tables consistent and automatically syncable to clients:

```ts
// src/projections.ts
import { defineProjection, defineProjections } from 'local-lite-server';

export default defineProjections({
  ownerTodoCounts: defineProjection({
    on: ['todos'],
    async handler(ctx, change) {
      // change: { table, rowId, op: 'insert' | 'patch' | 'remove', before, after }
      const ownerId = change.after?.owner_id ?? change.before?.owner_id;
      if (!ownerId) return;

      const rows = await ctx.db.list('todos', {
        where: { owner_id: ownerId, completed: false },
      });
      const existing = await ctx.db.get('todo_stats', ownerId);
      if (existing) {
        await ctx.db.patch('todo_stats', ownerId, { open_count: rows.length });
      } else {
        await ctx.db.insert('todo_stats', {
          id: ownerId,
          open_count: rows.length,
        });
      }
    },
  }),
});
```

## Transactional Event Outbox (`src/outbox.ts`)

Events emitted via `ctx.emit(topic, payload)` are persisted in `_server_outbox` inside the command transaction and drained asynchronously by `createOutboxWorker()`:

```ts
import { createOutboxWorker } from 'local-lite-server';

const worker = createOutboxWorker({
  db: executor,
  maxAttempts: 5,       // Moves to 'dead_letter' after exhaustion
  pollIntervalMs: 2000, // Default: 2000ms
  batchSize: 50,        // Default: 50 (max 200)
  handlers: {
    'todo.completed': async (event) => {
      // event: { id, topic, payload, attempts }
      await notifyWebhook(event.payload);
    },
    // Optional wildcard fallback handler
    '*': async (event) => {
      console.log('Unhandled outbox topic:', event.topic);
    },
  },
  onError: (err, record) => {
    console.error(`Outbox delivery failed for ${record.topic}:`, err);
  },
});

const stop = worker.start();
```

Each claimed row holds a 5-minute lease (`status = 'processing'`) to prevent duplicate processing across concurrent workers and retries failed deliveries with exponential backoff before marking them `dead_letter`.

## Scheduled Jobs (`src/crons.ts`)

`defineCron()` and `defineCrons()` define multi-instance-safe recurring jobs backed by `_lls_crons` (using conditional `locked_until` updates so only one instance runs each due job):

```ts
// src/crons.ts
import { defineCron, defineCrons } from 'local-lite-server';

export default defineCrons({
  nightlyCleanup: defineCron({
    schedule: '0 2 * * *', // 5-field UTC cron (also supports '@monthly')
    lockTtlMs: 300_000,    // Default: 5 minutes
    async handler(ctx) {
      // ctx: { db, cmdRuntime, schema, broker, sendMail, syncWrite, syncDelete }
      await ctx.db.execute(
        'DELETE FROM _server_outbox WHERE status = ? AND delivered_at < ?',
        ['delivered', Date.now() - 7 * 86_400_000],
      );
    },
  }),

  heartbeatCheck: defineCron({
    intervalMs: 60_000, // Or fixed millisecond interval (min 1000ms)
    enabled: true,
    async handler(ctx) {
      await ctx.cmdRuntime.run(
        'system/healthSweep',
        {},
        { isAdmin: true, userId: 'cron' },
      );
    },
  }),
});
```

You can also create and trigger custom command-backed cron jobs (`every 15m`, `0 * * * *`, etc.) directly from the Admin Dashboard (`/crons`).

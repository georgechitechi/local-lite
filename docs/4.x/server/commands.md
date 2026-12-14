---
title: Commands, Projections & Outbox
description: Transactional domain commands with OCC retries, CommandRejection rollbacks, SQL projections, outbox workers, and crons.
---

# Transactional Commands, Projections & Outbox

## Transactional Domain Commands (`defineCommand`)

Execute server-side business logic in a transaction with structured `CommandRejection` (`409`) errors so client outbox intents roll back cleanly, optional `isolation: 'serializable'` OCC retries, and `ctx.emit()` for reliable background events:

```ts
// src/commands/todos.ts
import { defineCommand, CommandRejection } from 'local-lite-server';

export const completeTodo = defineCommand({
  isolation: 'serializable',
  async handler(ctx, args: { id: string }) {
    const todo = await ctx.db.get('todos', args.id);
    if (!todo) {
      throw new CommandRejection('NOT_FOUND', 'Todo does not exist.');
    }
    const updated = await ctx.db.patch('todos', args.id, { completed: true });
    ctx.emit('todo.completed', { id: args.id, userId: ctx.auth.userId });
    return updated;
  },
});
```

::: warning Idempotency-Key Behavior
`Idempotency-Key` responses are cached **in memory** per command and key. The cache is not shared across server instances or restarts, does not verify arguments or caller identity, and does not block concurrent duplicate requests. Enforce database-level uniqueness or state checks inside your command handler for strict exactly-once guarantees.
:::

## Incremental Projections (`defineProjection`)

Maintain materialized summary or analytics tables inside the same command transaction so computed views sync back to clients like standard tables:

```ts
import { defineProjection, defineProjections } from 'local-lite-server';

export default defineProjections({
  todoStats: defineProjection({
    on: 'todos',
    async handler(ctx, change) {
      // Update summary tables using ctx.db inside the same transaction
    },
  }),
});
```

## Transactional Event Outbox & Crons

- **`createOutboxWorker`:** Drains events written to `_server_outbox` by `ctx.emit(topic, payload)` asynchronously with exponential backoff and `dead_letter` handling.
- **`defineCron` / `defineCrons`:** Schedules recurring server maintenance jobs.
- **Multi-Instance Pub/Sub:** Setting `MULTI_INSTANCE=true` coordinates events across instances using PostgreSQL `LISTEN/NOTIFY` or MySQL `_server_changes` tailing with zero Redis requirement.

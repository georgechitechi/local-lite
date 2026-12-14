---
title: Schema & RLS Rules
description: Generate SQLite, MySQL, and PostgreSQL tables with defineSchema() and enforce row-level security with defineRules().
---

# Schema & Row-Level Security (`schema.ts` & `rules.ts`)

`defineSchema()` generates and evolves real SQLite, MySQL, or PostgreSQL tables (`AUTO_MIGRATE=true` or `npm run migrate`), while `defineRules()` compiles presets into SQL `WHERE` pushdown predicates.

## Defining Tables (`src/schema.ts`)

```ts
// src/schema.ts
import { defineSchema } from 'local-lite-server';

export default defineSchema({
  todos: {
    id: { type: 'string', primaryKey: true },
    owner_id: { type: 'string', index: true },
    title: { type: 'string' },
    completed: { type: 'boolean' },
    updated_at: { type: 'number' },
  },
});
```

Apply or inspect pending migrations using the CLI:

```bash
npx local-lite-server migrate status
npx local-lite-server migrate diff
npx local-lite-server migrate
```

## Row-Level Security (`src/rules.ts`)

`defineRules()` compiles common authorization rules directly into SQL predicates for fast query pushdown and Sync Lens enforcement:

```ts
// src/rules.ts
import { defineRules } from 'local-lite-server';

export default defineRules({
  todos: {
    read: 'owner', // matches owner_id or user_id automatically; admins bypass
    write: 'owner',
    delete: 'owner',
  },
});
```

### Supported Rule Presets

| Preset / Form | Behavior |
| --- | --- |
| `'authenticated'` | Requires any authenticated user (`ctx.auth.userId`) or admin |
| `'owner'` | Matches `row.owner_id` (or `row.user_id`) to `ctx.auth.userId`; admins bypass |
| `'owner:<column>'` | Matches a custom ownership column (e.g. `'owner:tenant_id'`) |
| `'admin'` | Restricts access strictly to admin requests |
| `'none'` | Denies all non-service access |
| `(ctx, row) => boolean` | Custom JavaScript/async predicate evaluated against candidate rows |

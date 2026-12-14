---
title: Schema & RLS Rules
description: Generate SQLite, MySQL, and PostgreSQL tables with defineSchema(), run advisory-locked migrations, and enforce row-level security with defineRules().
---

# Schema, Migrations & Row-Level Security

## Defining Tables (`src/schema.ts`)

`defineSchema()` declares your application tables as a flat `{ tableName: { columnName: fieldType } }` dictionary. `local-lite-server` validates every identifier, guarantees an `id: 'string'` primary key on every table, and generates dialect-specific DDL for SQLite, MySQL (`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`), and PostgreSQL.

```ts
// src/schema.ts
import { defineSchema } from 'local-lite-server';

export default defineSchema({
  todos: {
    id: 'string',
    owner_id: 'string',
    title: 'string',
    notes: 'string | null',
    completed: 'boolean',
    tags: 'string[]',
    metadata: 'json | null',
    updated_at: 'number',
  },
});
```

### Supported Field Types (`SchemaFieldType`)

| Type | SQLite | MySQL | PostgreSQL |
| --- | --- | --- | --- |
| `'string'` / `'string \| null'` | `TEXT` | `VARCHAR` / `TEXT` | `VARCHAR` / `TEXT` |
| `'number'` / `'number \| null'` | `REAL` / `INTEGER` | `DOUBLE` / `BIGINT` | `DOUBLE PRECISION` / `BIGINT` |
| `'boolean'` / `'boolean \| null'` | `INTEGER` | `TINYINT(1)` | `BOOLEAN` |
| `'json'` / `'json \| null'` | `TEXT` | `JSON` | `JSONB` |
| `'string[]'` / `'string[] \| null'` | `TEXT` | `JSON` | `JSONB` |

Every table automatically includes:
- `id` (`TEXT` on SQLite, `VARCHAR(128)` elsewhere; primary key)
- `deleted` (`INTEGER`, `TINYINT(1)`, or `BOOLEAN`; soft-delete flag)
- `updated_at` (`INTEGER` or `BIGINT`; monotonic server cursor)

### Naming Constraints

- Table and column names must match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`.
- Application table names **must not start with `_`** (reserved for internal tables such as `_server_changes`, `_server_outbox`, `_lls_schema_state`, and `_lls_crons`).
- `id` is automatically normalized to `'string'` on every table.

## How `_server_changes` Works

Unlike schemaless JSON stores, `_server_changes` records only change metadata (`table_name`, `row_id`, operation, and cursor timestamp) with **no duplicated payload**:

1. When a client calls `GET /sync?tables=notes&since=1234`, the server reads matching `(table_name, row_id)` pairs after `since`.
2. It fetches the latest row state directly from the real SQL table (`notes`).
3. It returns `UPDATE` (with the typed row payload) or `DELETE` (if `deleted` is set).

## Migrations

When `AUTO_MIGRATE=true` (the default), `local-lite-server` acquires a database advisory lock on startup, runs internal core migrations, diffs your `schema.ts` against `_lls_schema_state`, and runs additive `CREATE TABLE` / `ALTER TABLE ADD COLUMN` / `CREATE INDEX` statements. Existing tables and columns are **never dropped automatically**.

For explicit CI/CD control, set `AUTO_MIGRATE=false` and run the CLI:

```bash
# Check core migration history and pending schema changes
npx local-lite-server migrate status

# Preview the exact SQL statements that will be executed
npx local-lite-server migrate diff

# Apply pending core + schema migrations
npx local-lite-server migrate
```

## Row-Level Security (`src/rules.ts`)

`defineRules()` defines per-table authorization for `read`, `write`, and `delete` operations. Preset rules compile directly into SQL `WHERE` clauses for fast database-level pushdown during delta pulls and Sync Lens queries.

```ts
// src/rules.ts
import { defineRules } from 'local-lite-server';

export default defineRules({
  // Shorthand preset applies to read, write, and delete
  todos: 'owner',

  // Per-operation rules with custom column & async predicate
  shared_docs: {
    read: 'authenticated',
    write: 'owner:author_id',
    delete: async (ctx, row) => ctx.isAdmin || row.author_id === ctx.userId,
  },

  // Admin-only table
  audit_events: {
    read: 'admin',
    write: 'none',
    delete: 'none',
  },
});
```

### Supported Rule Presets

| Preset / Form | SQL Pushdown | Behavior |
| --- | :---: | --- |
| `'authenticated'` | Yes | Allows any authenticated user (`ctx.userId`) or admin |
| `'owner'` | Yes | Matches `row.owner_id` (falling back to `row.user_id`) against `ctx.userId`; admins bypass |
| `'owner:<column>'` | Yes | Matches the specified column (e.g. `'owner:tenant_id'`) against `ctx.userId`; admins bypass |
| `'admin'` | Yes | Allows admin requests (`ctx.isAdmin === true`) only |
| `'none'` | Yes | Denies all non-service access |
| `(ctx, row) => boolean \| Promise<boolean>` | JS check | Custom predicate evaluated per row with `{ isAdmin, userId }` |

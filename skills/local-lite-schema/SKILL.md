---
name: local-lite-schema
description: Design schemas, write migrations, configure cascading deletions, and build queries in local-lite. Use when defining foreign key relationships with onDelete (cascade, restrict, setNull), writing schemaMigrations, enabling touchUpdatedAt, setting up SQLite FTS5 search, or using query operators.
---

# local-lite Schema, Migrations & Queries

Guide for schema design, migrations, relationship management, and query execution in `local-lite`.

---

## 1. Schema Conventions

Each synchronized table needs the configured primary key (`id` by default).
Add the timestamp and soft-delete columns required by your remote adapter.
The default `touchUpdatedAt` behavior stamps local rows with an ISO timestamp;
it can be disabled or configured with a different column name.

```sql
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT,
  updated_at TEXT
);
```

---

## 2. Foreign Key Relationships & Cascading Deletions (`onDelete`)

Configure declarative relationship metadata directly in your client configuration so deletions automatically cascade or enforce integrity:

```typescript
import { defineSyncConfig } from 'local-lite/config';

export const syncConfig = defineSyncConfig({
  database: () => SQLite.openDatabaseAsync('app.db'),
  tables: ['projects', 'tasks', 'comments', 'users'],

  relationships: [
    {
      table: 'tasks',
      foreignKey: 'project_id',
      references: 'projects',
      onDelete: 'cascade', // When a project is deleted, all its tasks are deleted
    },
    {
      table: 'comments',
      foreignKey: 'task_id',
      references: 'tasks',
      onDelete: 'cascade', // Cascades down multiple levels
    },
    {
      table: 'tasks',
      foreignKey: 'assignee_id',
      references: 'users',
      onDelete: 'setNull', // Sets task.assignee_id = NULL if user is removed
    },
  ],
});
```

### Supported `onDelete` Actions:
* `'cascade'`: Deletes all matching child records when the parent record is deleted.
* `'restrict'`: Throws an error preventing parent deletion if child records exist.
* `'setNull'`: Updates the foreign key column on child records to `NULL`.
* `'noAction'`: Rejects deletion while referencing child records exist, like `restrict`.

---

## 3. Schema Migrations (`schemaMigrations`)

Migrations are managed via the append-only `schemaMigrations` array. Applied versions are tracked in SQLite in `schema_migrations`.

```typescript
schemaMigrations: [
  {
    version: 1,
    up: [
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        updated_at TEXT
      );`,
    ],
  },
  {
    version: 2,
    up: [
      // Add a column or index in a new version
      `ALTER TABLE users ADD COLUMN display_name TEXT;`,
      `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`,
    ],
  },
]
```

### Rules:
1. **Never edit an applied migration**: Modifying an existing migration version causes version drift. Always append a new `{ version: N + 1, up: [...] }`.
2. **Idempotence**: Prefer `IF NOT EXISTS` for table and index creation.

---

## 4. Automatic Timestamp Maintenance (`touchUpdatedAt`)

Ensure `updated_at` timestamps are always refreshed on every write by enabling `touchUpdatedAt`:

```typescript
export const syncConfig = defineSyncConfig({
  // Stamps local INSERT/UPDATE rows; enabled by default
  touchUpdatedAt: true,

  // Or customize the timestamp column name
  // touchUpdatedAt: 'modified_at',
});
```

---

## 5. Full-Text Search (SQLite FTS5)

Enable lightning-fast full-text search using SQLite's FTS5 virtual tables:

```typescript
await client.search.createIndex({ table: 'notes', columns: ['title', 'content'] });
await client.search.rebuildIndex('notes');
const results = await client.search.query('notes', 'react native offline');

// In a React component:
const { results: liveResults, loading } = useSearch(client, 'notes', searchQuery);
```

---

## 6. Query Builder & Complex Operators

Execute filtered queries with `findMany` or `client.from()`:

```typescript
const tasks = await client.findMany('tasks', {
  where: {
    status: { $in: ['todo', 'in_progress'] },
    priority: { $gte: 2 },
    title: { $contains: 'release' },
  },
  orderBy: 'updated_at',
  order: 'desc',
  limit: 20,
});
```

### Supported Operators:
* `$eq`, `$ne`: Equal, Not Equal
* `$gt`, `$gte`: Greater Than, Greater Than or Equal
* `$lt`, `$lte`: Less Than, Less Than or Equal
* `$in`, `$nin`: In Array, Not In Array
* `$contains`, `$startsWith`, `$endsWith`: literal string matching
* `$null`: Is NULL or Not NULL (`{ deleted_at: { $null: true } }`)


---
title: Schema & SQL Migrations
description: Compile-time typed schemas (local-lite/schema) and dialect-aware SQL migration diffing (local-lite/schema/migrations).
---

# Schema & SQL Migrations

## Compile-Time Typed Schema (`local-lite/schema`)

Define your table column types once with `defineTypedSchema()` for end-to-end TypeScript row inference across queries and mutations:

```ts
import {
  defineTypedSchema,
  type InferSchema,
  type InferTableRow,
} from 'local-lite/schema';

export const appSchema = defineTypedSchema({
  todos: {
    id: 'string',
    title: 'string',
    notes: 'string?',
    completed: 'boolean',
    priority: 'number',
    meta: 'json?',
  },
});

export type AppRows = InferSchema<typeof appSchema>;
export type TodoRow = InferTableRow<typeof appSchema.todos>;
```

### Supported `ColumnTypeTag` Values

`'string'`, `'number'`, `'boolean'`, `'json'`, `'string?'`, `'number?'`, `'boolean?'`, `'json?'`.

### Index Generation Helpers (`local-lite/schema`)

| Function | Purpose |
| --- | --- |
| `parseSchemaIndexes(...)` | Extracts `SchemaIndexDefinition[]` from declarative schema definitions |
| `formatSchemaIndexesCode(...)` | Formats generated index definitions as TypeScript source |
| `ensureSchemaIndexes(db, ...)` | Applies `CREATE INDEX IF NOT EXISTS` statements against a database |
| `generateSchemaIndexes(options)` | End-to-end schema index generation pipeline |

## SQL Migration Diffing (`local-lite/schema/migrations`)

Programmatically build target SQL schemas and compute additive SQL diffs across `'sqlite'`, `'mysql'`, and `'postgres'`:

```ts
import {
  buildSqlTargetSchema,
  generateSqlDiff,
  mapFieldTypeToSql,
  type SchemaDictionary,
} from 'local-lite/schema/migrations';

const schema: SchemaDictionary = {
  todos: {
    id: 'string',
    title: 'string',
    completed: 'boolean',
    updated_at: 'number',
  },
};

const target = buildSqlTargetSchema(schema, [], { dialect: 'postgres' });
const diff = generateSqlDiff(null, target, 'postgres');
console.log(diff.up); // CREATE TABLE ... statements
```

### Exported Helpers

- `mapFieldTypeToSql(type, dialect)` — Maps a `SchemaFieldType` to SQLite, MySQL, or PostgreSQL column DDL.
- `buildSqlTargetSchema(dictionary, indexes, options)` — Builds a normalized `SqlSchemaState`.
- `generateSqlDiff(prevState, nextState, dialect)` — Produces `{ up: string[], warnings: string[] }`.
- `loadSqlSchemaFromMigrations(...)` — Reconstructs `SqlSchemaState` from existing migration files.
- `formatSyncedSchemaTs(schema)` — Formats a `SqlSchemaState` as TypeScript.
- `generateSqlMigration(options)` — Generates numbered SQL migration files on disk.

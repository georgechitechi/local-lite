import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NodeSQLiteAdapter } from '../src/adapters/local/node-sqlite.js';
import { DefaultNetworkStatusProvider } from '../src/adapters/network/index.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';
import { LocalFirstClient } from '../src/core/client.js';
import type { SchemaMigration } from '../src/core/types.js';

describe('Real SQLite Schema Migration Harness (LocalFirstClient.schemaMigrations)', () => {
  let db: NodeSQLiteAdapter;

  beforeEach(() => {
    db = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
  });

  afterEach(async () => {
    await db.close();
  });

  const v1Migrations: SchemaMigration[] = [
    {
      version: 1,
      up: [
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT,
          updated_at INTEGER NOT NULL DEFAULT 0,
          deleted INTEGER NOT NULL DEFAULT 0
        );`,
        `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`,
      ],
    },
  ];

  const v3Migrations: SchemaMigration[] = [
    ...v1Migrations,
    {
      version: 2,
      up: [
        `ALTER TABLE users ADD COLUMN bio TEXT;`,
        `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member';`,
      ],
    },
    {
      version: 3,
      up: [
        `CREATE TABLE IF NOT EXISTS posts (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          title TEXT NOT NULL,
          published INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL DEFAULT 0,
          deleted INTEGER NOT NULL DEFAULT 0
        );`,
        `UPDATE users SET bio = 'Legacy member' WHERE bio IS NULL;`,
      ],
    },
  ];

  it('applies incremental migrations across client upgrades while preserving existing data and outbox sync', async () => {
    const remote = new MemoryDemoRemoteAdapter(0);
    const network = new DefaultNetworkStatusProvider(true);

    // Boot v1 client and write user rows
    const clientV1 = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['users'],
      autoSchema: false,
      autoStart: false,
      schemaMigrations: v1Migrations,
    });
    await clientV1.initialize();

    await clientV1.insert('users', 'u-1', {
      email: 'ada@example.com',
      name: 'Ada Lovelace',
    });
    clientV1.stop();

    // Upgrade to v3 on the same SQLite database; v1 must be skipped, v2 & v3 applied
    const clientV3 = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['users', 'posts'],
      autoSchema: false,
      autoStart: false,
      schemaMigrations: v3Migrations,
    });
    await clientV3.initialize();

    const ada = await clientV3.findById<Record<string, unknown>>('users', 'u-1');
    expect(ada).toMatchObject({
      id: 'u-1',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      bio: 'Legacy member',
      role: 'member',
    });

    await clientV3.insert('posts', 'p-1', {
      user_id: 'u-1',
      title: 'Analytical Engine Notes',
      published: 1,
    });
    await clientV3.syncWorker.pushLocalChanges();

    const diagnostics = await clientV3.getDiagnostics();
    expect(diagnostics.outbox.pending).toBe(0);

    // Re-initializing with the exact same migration list is strictly idempotent
    const clientReopen = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['users', 'posts'],
      autoSchema: false,
      autoStart: false,
      schemaMigrations: v3Migrations,
    });
    await clientReopen.initialize();
    const posts = await clientReopen.findMany('posts');
    expect(posts).toHaveLength(1);
    clientV3.stop();
    clientReopen.stop();
  });

  it('rolls back atomically if a multi-statement migration fails mid-way and leaves schema_migrations at v1', async () => {
    const remote = new MemoryDemoRemoteAdapter(0);
    const network = new DefaultNetworkStatusProvider(true);

    const clientV1 = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['users'],
      autoSchema: false,
      autoStart: false,
      schemaMigrations: v1Migrations,
    });
    await clientV1.initialize();
    await clientV1.insert('users', 'u-1', {
      email: 'grace@example.com',
      name: 'Grace Hopper',
    });
    clientV1.stop();

    const brokenV2: SchemaMigration[] = [
      ...v1Migrations,
      {
        version: 2,
        up: [
          `CREATE TABLE temp_migration_probe (id TEXT PRIMARY KEY);`,
          `INVALID SQL STATEMENT THAT MUST FAIL;`,
        ],
      },
    ];

    const brokenClient = new LocalFirstClient({
      local: db,
      remote,
      network,
      tables: ['users'],
      autoSchema: false,
      autoStart: false,
      schemaMigrations: brokenV2,
    });

    await expect(brokenClient.initialize()).rejects.toThrow();

    // temp_migration_probe must have been rolled back by SQLite transaction
    const probeTables = await db.execute(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='temp_migration_probe';`,
    );
    expect(probeTables).toHaveLength(0);

    const versionRows = await db.execute(
      `SELECT MAX(version) AS version FROM schema_migrations;`,
    );
    expect(Number(versionRows[0]?.version)).toBe(1);
  });
});

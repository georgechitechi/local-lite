import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SqlExecutor } from 'local-lite/server';
import { describe, expect, it } from 'vitest';
import { loadSettings } from '../src/config.js';
import { createDatabase } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { normalizeSchema, type SchemaDictionary } from '../src/db/schema.js';
import { createApp } from '../src/server.js';
import {
  importBackup,
  prepareBackupImport,
} from '../src/services/backupImport.js';

const schema: SchemaDictionary = normalizeSchema({
  businesses: {
    name: 'string',
    metadata: 'json | null',
    is_active: 'boolean | null',
  },
  properties: {
    business_id: 'string',
    name: 'string',
  },
});

async function createFixture() {
  const database = await createDatabase(
    loadSettings({
      DB_DIALECT: 'sqlite',
      DB_PATH: ':memory:',
      SERVER_API_KEY: 'test-admin',
    }),
  );
  await runMigrations(database.executor);
  await database.executor.execute(
    'CREATE TABLE "businesses" (id TEXT PRIMARY KEY, name TEXT NOT NULL, metadata TEXT, is_active INTEGER, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL)',
  );
  await database.executor.execute(
    'CREATE TABLE "properties" (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL)',
  );
  return database;
}

describe('Backup Import Engine & Endpoints', () => {
  it('orders parent tables first, merges rows atomically, and logs sync deltas', async () => {
    const database = await createFixture();
    try {
      const db = database.executor;
      await db.execute(
        'INSERT INTO "businesses" VALUES (?, ?, ?, ?, ?, ?)',
        ['existing', 'old', '{"kept":true}', 1, 4, 0],
      );

      // Put child table `properties` BEFORE parent `businesses` in JSON to verify topological FK ordering
      const prepared = prepareBackupImport(
        {
          tables: {
            properties: [{ id: 'p1', business_id: 'existing', name: 'Tower' }],
            businesses: [
              {
                id: 'existing',
                name: 'new',
                updated_at: '2025-01-01T00:00:00.000Z',
                extra: true,
              },
              { id: 'deleted', name: 'gone', deleted: 1, is_active: false },
              { id: 'invalid', name: null },
            ],
            old_table: [{ id: 'ignored' }],
          },
        },
        schema,
      );

      expect(prepared.rows.map((r) => `${r.table}:${r.id}`)).toEqual([
        'businesses:existing',
        'businesses:deleted',
        'properties:p1',
      ]);

      const events: unknown[] = [];
      const result = await importBackup(prepared, db, {
        publish: (event) => events.push(event),
        subscribe: () => () => {},
      });

      expect(result.importedRows).toBe(3);
      expect(result.importedByTable).toEqual({ businesses: 2, properties: 1 });
      expect(result.skippedRows).toEqual({ businesses: 1 });
      expect(result.skippedReasons).toEqual({
        businesses: { 'name: Required value is null': 1 },
      });
      expect(result.skippedDetails).toEqual({
        businesses: [{ row: 3, reason: 'name: Required value is null' }],
      });
      expect(result.skippedTables).toEqual(['old_table']);
      expect(result.skippedFields).toEqual({ businesses: ['extra'] });

      const rows = await db.query<any>(
        'SELECT * FROM "businesses" ORDER BY id',
      );
      expect(rows[1].name).toBe('new');
      expect(rows[1].metadata).toBe('{"kept":true}');
      expect(Number(rows[0].deleted)).toBe(1);

      const changes = await db.query<any>(
        'SELECT table_name, operation, timestamp FROM "_server_changes" ORDER BY timestamp',
      );
      expect(changes.map((r: any) => `${r.table_name}:${r.operation}`)).toEqual(
        ['businesses:insert', 'businesses:remove', 'properties:insert'],
      );
      expect(events).toHaveLength(3);
    } finally {
      await database.close();
    }
  });

  it('rolls back all rows and publishes nothing when a write fails', async () => {
    const database = await createFixture();
    try {
      const db = database.executor;
      await db.execute(
        `CREATE TRIGGER reject_bad BEFORE INSERT ON "businesses" WHEN NEW.id = 'bad' BEGIN SELECT RAISE(FAIL, 'rejected'); END`,
      );
      const prepared = prepareBackupImport(
        {
          data: {
            businesses: [
              { id: 'good', name: 'first' },
              { id: 'bad', name: 'second' },
            ],
          },
        },
        schema,
      );
      const events: unknown[] = [];
      await expect(
        importBackup(prepared, db, {
          publish: (event) => events.push(event),
          subscribe: () => () => {},
        }),
      ).rejects.toThrow(/rejected/);
      expect((await db.query('SELECT * FROM "businesses"')).length).toBe(0);
      expect((await db.query('SELECT * FROM "_server_changes"')).length).toBe(
        0,
      );
      expect(events).toHaveLength(0);
    } finally {
      await database.close();
    }
  });

  it('rejects malformed or duplicate backup rows before any writes', () => {
    expect(() =>
      prepareBackupImport({ tables: { businesses: {} } }, schema),
    ).toThrow(/must be an array/);
    expect(() =>
      prepareBackupImport(
        {
          tables: {
            businesses: [
              { id: 'same', name: 'first' },
              { id: 'same', name: 'second' },
            ],
          },
        },
        schema,
      ),
    ).toThrow(/duplicate/);
  });

  it('preserves string scalar values in JSON fields', async () => {
    const database = await createFixture();
    try {
      const prepared = prepareBackupImport(
        {
          tables: {
            businesses: [
              { id: 'json-string', name: 'String', metadata: 'hello' },
              {
                id: 'json-number-string',
                name: 'Number string',
                metadata: '123',
              },
            ],
          },
        },
        schema,
      );

      expect(prepared.preview.importedRows).toBe(2);
      await importBackup(prepared, database.executor);

      const rows = await database.executor.query<any>(
        'SELECT id, metadata FROM "businesses" ORDER BY id',
      );
      expect(rows.map((row: any) => row.metadata)).toEqual([
        '"123"',
        '"hello"',
      ]);
    } finally {
      await database.close();
    }
  });

  for (const dialect of ['mysql', 'postgres'] as const) {
    it(`generates ${dialect} upserts and sync entries`, async () => {
      const calls: Array<{ sql: string; params: unknown[] }> = [];
      const db: SqlExecutor = {
        dialect,
        query: async <T>() => [{ checkpoint: 3 }] as T[],
        execute: async (sql, params = []) => {
          calls.push({ sql, params });
          return { affectedRows: 1 };
        },
        withTransaction: async (fn) => fn(db),
      };
      const prepared = prepareBackupImport(
        {
          tables: {
            businesses: [{ id: 'one', name: 'Example', is_active: true }],
          },
        },
        schema,
      );
      await importBackup(prepared, db);
      expect(calls[0].sql).toMatch(
        dialect === 'mysql' ? /ON DUPLICATE KEY UPDATE/ : /ON CONFLICT/,
      );
      expect(calls[0].params[2]).toBe(dialect === 'mysql' ? 1 : true);
      expect(calls[1].sql).toMatch(/_server_changes/);
      expect(calls[2].sql).toMatch(/_server_sync_clock/);
    });
  }

  it('exposes /api/backups/import (upload + saved file) and /sync/backups/import with admin & same-origin guards', async () => {
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-bkp-'));
    const database = await createFixture();
    try {
      const settings = loadSettings({
        DB_DIALECT: 'sqlite',
        DB_PATH: ':memory:',
        SERVER_API_KEY: 'test-admin',
        BACKUP_DIR: backupDir,
      });
      const app = createApp(settings, database.executor, schema);

      // 1. Unauthorized & cross-origin blocked on both routes
      for (const route of ['/api/backups/import', '/sync/backups/import']) {
        const unauth = await app.fetch(
          new Request(`http://localhost${route}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }),
        );
        expect(unauth.status).toBe(401);

        const crossOrigin = await app.fetch(
          new Request(`http://localhost${route}`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer test-admin',
              'Content-Type': 'application/json',
              Origin: 'https://evil.example',
            },
            body: '{}',
          }),
        );
        expect(crossOrigin.status).toBe(403);
      }

      // 2. Preview & import uploaded JSON via /sync/backups/import
      const payload = JSON.stringify({
        tables: { businesses: [{ id: 'b1', name: 'Alpha' }] },
      });
      const previewRes = await app.fetch(
        new Request('http://localhost/sync/backups/import?preview=1', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
            Origin: 'http://localhost',
          },
          body: payload,
        }),
      );
      expect(previewRes.status).toBe(200);
      expect(((await previewRes.json()) as any).importedRows).toBe(1);
      expect(
        (await database.executor.query('SELECT * FROM "businesses"')).length,
      ).toBe(0);

      const applyRes = await app.fetch(
        new Request('http://localhost/sync/backups/import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: payload,
        }),
      );
      expect(applyRes.status).toBe(200);
      expect(
        (await database.executor.query('SELECT * FROM "businesses"')).length,
      ).toBe(1);

      // 3. Create server backup, mutate row, then restore saved server backup via /api/backups/import?file=...
      const createdRes = await app.fetch(
        new Request('http://localhost/api/backups', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-admin' },
        }),
      );
      const { backup } = (await createdRes.json()) as any;

      await database.executor.execute(
        'UPDATE "businesses" SET name = ? WHERE id = ?',
        ['Mutated', 'b1'],
      );

      const fileRestoreRes = await app.fetch(
        new Request(
          `http://localhost/api/backups/import?file=${encodeURIComponent(backup.fileName)}`,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer test-admin' },
          },
        ),
      );
      expect(fileRestoreRes.status).toBe(200);
      const [restoredRow] = await database.executor.query<any>(
        'SELECT name FROM "businesses" WHERE id = ?',
        ['b1'],
      );
      expect(restoredRow.name).toBe('Alpha');
    } finally {
      await database.close();
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it('enforces file-based dashboard.config capability toggles (enableBackupImport, row/env/storage guards)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lls-cfg-'));
    const cfgPath = path.join(tmpDir, 'src', 'dashboard.config.ts');
    fs.mkdirSync(path.dirname(cfgPath));
    const database = await createFixture();
    try {
      const settings = loadSettings({
        DB_DIALECT: 'sqlite',
        DB_PATH: ':memory:',
        SERVER_API_KEY: 'test-admin',
        BACKUP_DIR: tmpDir,
        UPLOAD_DIR: tmpDir,
      });
      const app = createApp(
        settings,
        database.executor,
        schema,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        tmpDir,
      );

      fs.writeFileSync(
        cfgPath,
        `export default ${JSON.stringify({
          enableBackupImport: false,
          enableBackupDelete: false,
          allowDataBrowserCreate: false,
          allowDataBrowserEdit: false,
          allowDataBrowserDelete: false,
          enableEnvEditor: false,
          enableStorageUpload: false,
        })};\n`,
      );

      // 1. /api/dashboard-config exposes the file overrides to the SPA
      const cfgRes = await app.fetch(
        new Request('http://localhost/api/dashboard-config', {
          headers: { Authorization: 'Bearer test-admin' },
        }),
      );
      expect(cfgRes.status).toBe(200);
      expect(await cfgRes.json()).toMatchObject({
        enableBackupImport: false,
        enableBackupDelete: false,
        allowDataBrowserCreate: false,
      });

      const payload = JSON.stringify({
        tables: { businesses: [{ id: 'b-blocked', name: 'Blocked' }] },
      });

      // 2. Both backup import endpoints return 403 when enableBackupImport is false
      for (const route of ['/api/backups/import', '/sync/backups/import']) {
        const res = await app.fetch(
          new Request(`http://localhost${route}`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer test-admin',
              'Content-Type': 'application/json',
            },
            body: payload,
          }),
        );
        expect(res.status).toBe(403);
      }
      expect(
        (await database.executor.query('SELECT * FROM "businesses"')).length,
      ).toBe(0);

      // 3. Companion guards (backup delete, data browser mutations, env editor, storage) return 403
      const delBackupRes = await app.fetch(
        new Request('http://localhost/api/backups?file=any.json', {
          method: 'DELETE',
          headers: { Authorization: 'Bearer test-admin' },
        }),
      );
      expect(delBackupRes.status).toBe(403);

      for (const action of ['insert', 'update', 'remove']) {
        const rowRes = await app.fetch(
          new Request('http://localhost/api/rows', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer test-admin',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              action,
              table: 'businesses',
              id: 'b1',
              data: { name: 'X' },
            }),
          }),
        );
        expect(rowRes.status).toBe(403);
      }

      const envRes = await app.fetch(
        new Request('http://localhost/api/env', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ key: 'FOO', value: 'bar' }),
        }),
      );
      expect(envRes.status).toBe(403);

      const storageRes = await app.fetch(
        new Request('http://localhost/api/storage', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'docs' }),
        }),
      );
      expect(storageRes.status).toBe(403);

      // 4. Flipping enableBackupImport: true in the file immediately re-enables import without restart
      fs.writeFileSync(
        cfgPath,
        'export default { enableBackupImport: true };\n',
      );
      const allowedRes = await app.fetch(
        new Request('http://localhost/api/backups/import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: payload,
        }),
      );
      expect(allowedRes.status).toBe(200);
      expect(
        (await database.executor.query('SELECT * FROM "businesses"')).length,
      ).toBe(1);

      // 5. Also supports bundled ESM config.
      fs.rmSync(cfgPath);
      fs.writeFileSync(
        path.join(tmpDir, 'dashboard.config.mjs'),
        'export default { enableBackupImport: false };\n',
      );
      const blockedByMjs = await app.fetch(
        new Request('http://localhost/sync/backups/import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: payload,
        }),
      );
      expect(blockedByMjs.status).toBe(403);

      // 6. Invalid config must not fall through to permissive defaults.
      fs.writeFileSync(
        path.join(tmpDir, 'dashboard.config.mjs'),
        'export default { enableBackupImport: false;\n',
      );
      const invalidConfigRes = await app.fetch(
        new Request('http://localhost/api/backups/import', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: payload,
        }),
      );
      expect(invalidConfigRes.status).toBe(500);

      // 7. With no config file, row creation remains disabled like the dashboard's built-in default.
      fs.rmSync(path.join(tmpDir, 'dashboard.config.mjs'));
      const defaultCreateRes = await app.fetch(
        new Request('http://localhost/api/rows', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-admin',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'insert',
            table: 'businesses',
            id: 'default-blocked',
            data: { name: 'Blocked by default' },
          }),
        }),
      );
      expect(defaultCreateRes.status).toBe(403);

      fs.writeFileSync(
        cfgPath,
        'export default { allowBackupImport: false };\n',
      );
      for (const route of ['/api/backups/import', '/sync/backups/import']) {
        const response = await app.fetch(
          new Request(`http://localhost${route}`, {
            method: 'POST',
            headers: {
              Authorization: 'Bearer test-admin',
              'Content-Type': 'application/json',
            },
            body: payload,
          }),
        );
        expect(response.status).toBe(500);
        expect(await response.json()).toMatchObject({
          error: expect.stringContaining('use enableBackupImport'),
        });
      }
    } finally {
      await database.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

import { describe, it, expect, beforeEach } from 'vitest';
import { LocalFirstClient } from '../src/core/client.js';
import { MemoryDemoRemoteAdapter } from '../src/adapters/remote/demo.js';
import { DefaultNetworkStatusProvider } from '../src/adapters/network/index.js';
import { MockDB } from './helpers/mock-db.js';
import { SearchManager } from '../src/search/index.js';

describe('SearchManager & FTS Full-Text Search', () => {
  let db: MockDB;
  let search: SearchManager;

  beforeEach(() => {
    db = new MockDB();
    search = new SearchManager(db);
  });

  it('creates FTS index, indexes records, and performs match queries', async () => {
    await search.createIndex({
      table: 'properties',
      columns: ['title', 'address', 'description'],
    });

    await search.indexRecord('properties', 'prop-1', {
      title: 'Luxury Sunset Villa',
      address: '100 Ocean Drive, Miami',
      description: 'Stunning 4-bedroom beachfront property with private pool',
    });

    await search.indexRecord('properties', 'prop-2', {
      title: 'Downtown Modern Loft',
      address: '450 Broadway, New York',
      description: 'Chic urban apartment close to metro station',
    });

    // Query for "beachfront"
    const results = await search.query('properties', 'beachfront');
    expect(results).toHaveLength(1);
    expect(results[0].rowId).toBe('prop-1');
    expect(results[0].snippet).toContain('beachfront');

    // Query for "urban"
    const loftResults = await search.query('properties', 'urban');
    expect(loftResults).toHaveLength(1);
    expect(loftResults[0].rowId).toBe('prop-2');
  });

  it('removes records from search index', async () => {
    await search.createIndex({
      table: 'tenants',
      columns: ['name', 'email', 'notes'],
    });

    await search.indexRecord('tenants', 't-1', {
      name: 'John Doe',
      email: 'john@example.com',
      notes: 'Paid deposit in full',
    });

    expect(await search.query('tenants', 'John')).toHaveLength(1);

    await search.removeRecord('tenants', 't-1');
    expect(await search.query('tenants', 'John')).toHaveLength(0);
  });

  it('rebuilds search index in bulk', async () => {
    await search.createIndex({
      table: 'maintenance',
      columns: ['issue', 'priority'],
    });

    const items = [
      { id: 'm-1', issue: 'Leaking kitchen pipe', priority: 'HIGH' },
      { id: 'm-2', issue: 'Broken air conditioner', priority: 'URGENT' },
      { id: 'm-3', issue: 'Replace hallway lightbulb', priority: 'LOW' },
    ];

    await search.rebuildIndex('maintenance', items);

    const leakMatches = await search.query('maintenance', 'kitchen');
    expect(leakMatches).toHaveLength(1);
    expect(leakMatches[0].rowId).toBe('m-1');
  });

  it('integrates with LocalFirstClient and drops index cleanly', async () => {
    const remote = new MemoryDemoRemoteAdapter(50);
    const network = new DefaultNetworkStatusProvider(true);

    const client = new LocalFirstClient({
      local: db,
      remote,
      network,
    });
    await client.initialize();

    await client.search.createIndex({
      table: 'tasks',
      columns: ['title'],
    });

    expect(client.search.getIndexedTables()).toContain('tasks');
    await client.search.dropIndex('tasks');
    expect(client.search.getIndexedTables()).not.toContain('tasks');

    client.stop();
  });

  it('rebuilds FTS5 index directly inside SQLite via SQL pushdown when records argument is omitted', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { NodeSQLiteAdapter } = await import(
      '../src/adapters/local/node-sqlite.js'
    );
    const sqliteDb = new NodeSQLiteAdapter(new DatabaseSync(':memory:'));
    const client = new LocalFirstClient({
      local: sqliteDb,
      remote: new MemoryDemoRemoteAdapter(0),
      network: new DefaultNetworkStatusProvider(true),
      tables: ['articles'],
      autoSchema: true,
      autoStart: false,
    });
    await client.initialize();

    await client.insert('articles', 'a-1', {
      title: 'Zero-Copy SQLite Pushdown',
      body: 'Rebuilds FTS5 directly in C without hydrating rows in JS',
      large_blob: 'x'.repeat(2048),
    });
    await client.insert('articles', 'a-2', {
      title: 'Soft Deleted Draft',
      body: 'Should not appear in Pushdown search index',
      large_blob: 'y'.repeat(2048),
    });
    await client.delete('articles', 'a-2', { soft: true });

    await client.search.createIndex({
      table: 'articles',
      columns: ['title', 'body'],
    });
    await client.search.rebuildIndex('articles');

    const matches = await client.search.query('articles', 'Pushdown', {
      select: ['title'],
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].rowId).toBe('a-1');
    expect(matches[0].data).toEqual({
      id: 'a-1',
      title: 'Zero-Copy SQLite Pushdown',
    });

    await client.close();
  });
});

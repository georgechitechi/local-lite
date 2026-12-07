import { describe, expect, it } from 'vitest';
import {
  createCloudControlPlane,
  defineCloudProjectConfig,
} from '../src/index.js';

function createDb() {
  const projects = new Map<string, any>();
  const scopes = new Map<string, any>();
  return {
    dialect: 'mysql' as const,
    async query(sql: string, params: any[] = []) {
      if (sql.includes('_llc_projects')) {
        const rows = [...projects.values()];
        return sql.includes('WHERE id = ?')
          ? rows.filter((row) => row.id === params[0])
          : rows;
      }
      if (sql.includes('_llc_scopes')) {
        return [...scopes.values()].filter(
          (row) => row.project_id === params[0],
        );
      }
      return [];
    },
    async execute(sql: string, params: any[] = []) {
      if (sql.includes('INSERT INTO `_llc_projects`')) {
        projects.set(params[0], {
          id: params[0],
          slug: params[1],
          name: params[2],
          status: params[3],
          created_at: params[4],
          updated_at: params[5],
        });
      } else if (sql.includes('INSERT INTO `_llc_scopes`')) {
        scopes.set(`${params[0]}:${params[1]}`, {
          project_id: params[0],
          id: params[1],
          label: params[2],
          created_at: params[3],
          updated_at: params[4],
        });
      }
      return { affectedRows: 1 };
    },
    async withTransaction<T>(fn: (tx: any) => Promise<T>) {
      return fn(this);
    },
  };
}

describe('defineCloudProjectConfig', () => {
  it('defaults to the generic scope_id field', () => {
    expect(defineCloudProjectConfig({ projectId: 'project-1' })).toEqual({
      projectId: 'project-1',
      scope: { scopeField: 'scope_id', scopeIds: [] },
    });
  });

  it('validates custom scope fields and preserves authorized scope ids', () => {
    const config = defineCloudProjectConfig({
      projectId: 'project-1',
      scope: { scopeField: 'organization_id', scopeIds: ['org-1', 'org-2'] },
    });
    expect(config.scope.scopeField).toBe('organization_id');
    expect(config.scope.scopeIds).toEqual(['org-1', 'org-2']);
    expect(() =>
      defineCloudProjectConfig({
        projectId: 'project-1',
        scope: { scopeField: 'organization.id' },
      }),
    ).toThrow('Invalid scope field');
  });

  it('serves self-hosted project and scope endpoints', async () => {
    const token = 'a'.repeat(24);
    const cloud = createCloudControlPlane({
      db: createDb(),
      adminToken: token,
    });
    await cloud.initialize();

    expect(
      (await cloud.fetch(new Request('http://localhost/v1/health'))).status,
    ).toBe(200);
    expect(
      (await cloud.fetch(new Request('http://localhost/v1/projects'))).status,
    ).toBe(401);

    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };
    const projectResponse = await cloud.fetch(
      new Request('http://localhost/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Demo', slug: 'demo' }),
      }),
    );
    expect(projectResponse.status).toBe(201);
    const project = ((await projectResponse.json()) as any).project;

    const scopeResponse = await cloud.fetch(
      new Request(`http://localhost/v1/projects/${project.id}/scopes`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: 'scope-1', label: 'Default' }),
      }),
    );
    expect(scopeResponse.status).toBe(201);
  });
});

import { randomUUID } from 'node:crypto';
import type { SqlExecutor } from 'local-lite/server';
import { quoteIdent } from 'local-lite/server';
import type { CloudProject, CloudProjectStatus, CloudScope } from './index.js';

export interface CloudControlPlaneOptions {
  db: SqlExecutor;
  /** Administrative bearer token for the self-hosted control plane. */
  adminToken?: string;
  /** Disable authentication only for local development. Defaults to true. */
  requireAuth?: boolean;
  /** Prefix for control-plane routes. Defaults to `/v1`. */
  basePath?: string;
}

export interface CloudControlPlane {
  initialize(): Promise<void>;
  fetch(request: Request): Promise<Response>;
}

type ProjectRow = {
  id: string;
  slug: string;
  name: string;
  status: CloudProjectStatus;
  created_at: number;
  updated_at: number;
};

type ScopeRow = {
  id: string;
  project_id: string;
  label: string | null;
  created_at: number;
  updated_at: number;
};

function now(): number {
  return Date.now();
}

function projectFromRow(row: ProjectRow): CloudProject {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    status: row.status,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function scopeFromRow(row: ScopeRow): CloudScope {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ...(row.label == null ? {} : { label: String(row.label) }),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function bodyObject(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return body as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, max = 128): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field} must be a string.`);
  }
  const result = value.trim();
  if (!result || result.length > max) {
    throw new HttpError(400, `${field} must contain 1-${max} characters.`);
  }
  return result;
}

function optionalText(value: unknown, field: string, max = 255): string | null {
  if (value == null || value === '') return null;
  return requiredText(value, field, max);
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function pathParts(pathname: string, basePath: string): string[] | null {
  const prefix = basePath.replace(/\/$/, '');
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  return pathname
    .slice(prefix.length)
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent);
}

export async function ensureCloudSchema(db: SqlExecutor): Promise<void> {
  const q = (name: string) => quoteIdent(name, db.dialect);
  await db.execute(
    `CREATE TABLE IF NOT EXISTS ${q('_llc_projects')} (` +
      'id VARCHAR(128) PRIMARY KEY, slug VARCHAR(128) NOT NULL UNIQUE, ' +
      'name VARCHAR(255) NOT NULL, status VARCHAR(32) NOT NULL, ' +
      'created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)',
  );
  await db.execute(
    `CREATE TABLE IF NOT EXISTS ${q('_llc_scopes')} (` +
      'project_id VARCHAR(128) NOT NULL, id VARCHAR(128) NOT NULL, ' +
      'label VARCHAR(255) NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, ' +
      'PRIMARY KEY (project_id, id))',
  );
  await db.execute(
    `CREATE INDEX IF NOT EXISTS ${q('idx_llc_scopes_project')} ` +
      `ON ${q('_llc_scopes')} (project_id)`,
  );
}

export function createCloudControlPlane(
  options: CloudControlPlaneOptions,
): CloudControlPlane {
  if (!options.db) throw new TypeError('A SQL executor is required.');
  const requireAuth = options.requireAuth !== false;
  if (
    requireAuth &&
    (!options.adminToken || options.adminToken.trim().length < 16)
  ) {
    throw new TypeError('adminToken must contain at least 16 characters.');
  }
  const basePath = options.basePath?.replace(/\/$/, '') || '/v1';
  const { db } = options;
  const q = (name: string) => quoteIdent(name, db.dialect);

  const authenticate = (request: Request): void => {
    if (!requireAuth) return;
    const value = request.headers.get('authorization');
    if (value !== `Bearer ${options.adminToken}`) {
      throw new HttpError(401, 'Unauthorized.');
    }
  };

  const listProjects = async (): Promise<CloudProject[]> => {
    const rows = await db.query<ProjectRow>(
      `SELECT id, slug, name, status, created_at, updated_at FROM ${q('_llc_projects')} ORDER BY created_at ASC`,
    );
    return rows.map(projectFromRow);
  };

  const getProject = async (id: string): Promise<CloudProject> => {
    const rows = await db.query<ProjectRow>(
      `SELECT id, slug, name, status, created_at, updated_at FROM ${q('_llc_projects')} WHERE id = ? LIMIT 1`,
      [id],
    );
    if (!rows[0]) throw new HttpError(404, 'Project not found.');
    return projectFromRow(rows[0]);
  };

  const fetchScopes = async (projectId: string): Promise<CloudScope[]> => {
    await getProject(projectId);
    const rows = await db.query<ScopeRow>(
      `SELECT project_id, id, label, created_at, updated_at FROM ${q('_llc_scopes')} WHERE project_id = ? ORDER BY created_at ASC`,
      [projectId],
    );
    return rows.map(scopeFromRow);
  };

  return {
    initialize: () => ensureCloudSchema(db),
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === `${basePath}/health`) {
        return json({ ok: true, service: 'local-lite-cloud' });
      }
      try {
        authenticate(request);
        const parts = pathParts(url.pathname, basePath);
        if (!parts) return json({ error: 'Not Found' }, 404);

        if (parts.length === 1 && parts[0] === 'projects') {
          if (request.method === 'GET')
            return json({ projects: await listProjects() });
          if (request.method === 'POST') {
            const body = await bodyObject(request);
            const name = requiredText(body.name, 'name');
            const slug = requiredText(body.slug, 'slug').toLowerCase();
            const timestamp = now();
            const project: ProjectRow = {
              id: randomUUID(),
              slug,
              name,
              status: 'active',
              created_at: timestamp,
              updated_at: timestamp,
            };
            try {
              await db.execute(
                `INSERT INTO ${q('_llc_projects')} (id, slug, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
                [
                  project.id,
                  project.slug,
                  project.name,
                  project.status,
                  timestamp,
                  timestamp,
                ],
              );
            } catch (error) {
              throw new HttpError(
                409,
                `Project slug "${slug}" is already in use.`,
              );
            }
            return json({ project: projectFromRow(project) }, 201);
          }
        }

        if (parts.length === 2 && parts[0] === 'projects') {
          if (request.method !== 'GET')
            return json({ error: 'Method Not Allowed' }, 405);
          return json({ project: await getProject(parts[1]) });
        }

        if (
          parts.length === 3 &&
          parts[0] === 'projects' &&
          parts[2] === 'scopes'
        ) {
          if (request.method === 'GET')
            return json({ scopes: await fetchScopes(parts[1]) });
          if (request.method === 'POST') {
            await getProject(parts[1]);
            const body = await bodyObject(request);
            const id = requiredText(body.id, 'id');
            const label = optionalText(body.label, 'label');
            const timestamp = now();
            const scope: ScopeRow = {
              project_id: parts[1],
              id,
              label,
              created_at: timestamp,
              updated_at: timestamp,
            };
            try {
              await db.execute(
                `INSERT INTO ${q('_llc_scopes')} (project_id, id, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
                [scope.project_id, scope.id, scope.label, timestamp, timestamp],
              );
            } catch {
              throw new HttpError(
                409,
                `Scope "${id}" already exists in this project.`,
              );
            }
            return json({ scope: scopeFromRow(scope) }, 201);
          }
        }

        if (
          parts.length === 4 &&
          parts[0] === 'projects' &&
          parts[2] === 'scopes'
        ) {
          if (request.method !== 'DELETE')
            return json({ error: 'Method Not Allowed' }, 405);
          const result = await db.execute(
            `DELETE FROM ${q('_llc_scopes')} WHERE project_id = ? AND id = ?`,
            [parts[1], parts[3]],
          );
          if (result.affectedRows === 0)
            throw new HttpError(404, 'Scope not found.');
          return json({ deleted: true });
        }

        return json({ error: 'Not Found' }, 404);
      } catch (error) {
        if (error instanceof HttpError)
          return json({ error: error.message }, error.status);
        return json({ error: 'Internal Server Error' }, 500);
      }
    },
  };
}

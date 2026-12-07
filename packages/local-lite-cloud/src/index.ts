export type CloudProjectStatus = 'active' | 'suspended' | 'deleted';

export interface CloudProject {
  id: string;
  slug: string;
  name: string;
  status: CloudProjectStatus;
  createdAt: number;
  updatedAt: number;
}

export interface CloudScope {
  id: string;
  projectId: string;
  label?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CloudAuthorizationContext {
  projectId: string;
  userId?: string;
  scopeIds?: readonly string[];
  isProjectAdmin?: boolean;
}

export interface CloudScopeOptions {
  /** Column holding the application scope. Defaults to `scope_id`. */
  scopeField?: string;
  /** Authorized scope values for this operation. */
  scopeIds?: readonly string[];
}

export interface CloudProjectConfig {
  projectId: string;
  scope?: CloudScopeOptions;
}

/**
 * Validates and freezes the domain-neutral cloud configuration shared by
 * hosted control-plane adapters.
 */
export function defineCloudProjectConfig(
  input: CloudProjectConfig,
): Readonly<CloudProjectConfig & { scope: Required<CloudScopeOptions> }> {
  const projectId = input.projectId.trim();
  if (!projectId) throw new TypeError('projectId is required.');

  const scopeField = input.scope?.scopeField?.trim() || 'scope_id';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(scopeField)) {
    throw new TypeError(`Invalid scope field "${scopeField}".`);
  }

  const scopeIds = Object.freeze([...(input.scope?.scopeIds ?? [])]);
  return Object.freeze({
    projectId,
    scope: Object.freeze({ scopeField, scopeIds }),
  });
}

export * from './control-plane.js';

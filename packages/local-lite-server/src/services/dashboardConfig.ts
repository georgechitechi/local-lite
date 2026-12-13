import fsp from 'node:fs/promises';
import path from 'node:path';
import { importUserModule, resolveProjectFile } from '../core/resolve.js';

export interface DashboardConfigOptions {
  /** Tables hidden from the Data Browser table selector. */
  excludedDataBrowserTables?: readonly string[];
  /** Columns hidden from the Data Browser table view (supports `*` wildcards). */
  excludedDataBrowserColumns?: readonly string[];
  /** Whether the "+ Insert Row" button and row creation are enabled in the Data Browser. */
  allowDataBrowserCreate?: boolean;
  /** Whether editing existing rows is enabled in the Data Browser (default: `true`). */
  allowDataBrowserEdit?: boolean;
  /** Whether deleting rows is enabled in the Data Browser (default: `true`). */
  allowDataBrowserDelete?: boolean;
  /** Default rows per page in the Data Browser. */
  defaultDataBrowserPageSize?: number;
  /** Max referenced rows fetched for `*_id` foreign-key dropdowns. */
  foreignKeyOptionLimit?: number;
  /** Candidate column names (in priority order) used as labels in `*_id` dropdowns. */
  foreignKeyDisplayFields?: readonly string[];
  /** Whether backup import & server backup restore are enabled (default: `true`). */
  enableBackupImport?: boolean;
  /** Alias for `enableBackupImport`. */
  allowBackupImport?: boolean;
  /** Whether deleting saved backup archives from the dashboard is enabled (default: `true`). */
  enableBackupDelete?: boolean;
  /** Whether adding, editing, and deleting runtime environment variables in the dashboard is enabled (default: `true`). */
  enableEnvEditor?: boolean;
  /** Whether creating buckets, uploading files, and deleting files in the dashboard is enabled (default: `true`). */
  enableStorageUpload?: boolean;
}

/** Type-safe helper for authoring `src/dashboard.config.ts`. */
export function defineDashboardConfig<T extends DashboardConfigOptions>(
  config: T,
): T {
  return config;
}

/**
 * Loads raw user overrides from `src/dashboard.config.ts`, `dashboard.config.{ts,mjs}`,
 * or `dashboard.config.json` in `cwd` (returns `{}` when no config file is present).
 */
export async function loadDashboardConfigOverrides(
  cwd = process.cwd(),
  explicitPath?: string,
): Promise<DashboardConfigOptions> {
  try {
    const tsFile = resolveProjectFile(
      explicitPath,
      'DASHBOARD_CONFIG',
      [
        'src/dashboard.config.ts',
        'dashboard.config.ts',
        'dashboard.config.mjs',
      ],
      cwd,
    );
    if (tsFile) {
      if (tsFile.toLowerCase().endsWith('.json')) {
        const raw = await fsp.readFile(tsFile, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return normalizeOverrides(parsed as Record<string, unknown>);
        }
      } else {
        const mod = await importUserModule(tsFile, `?t=${Date.now()}`);
        const cfg = (mod as { default?: unknown })?.default ?? mod;
        if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
          return normalizeOverrides(cfg as Record<string, unknown>);
        }
      }
    }
  } catch {
    // Fall through to JSON fallback / defaults
  }

  try {
    const raw = await fsp.readFile(
      path.join(cwd, 'dashboard.config.json'),
      'utf8',
    );
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return normalizeOverrides(parsed as Record<string, unknown>);
    }
  } catch {
    // Missing or invalid local config; fall back to defaults
  }

  return {};
}

function normalizeOverrides(
  raw: Record<string, unknown>,
): DashboardConfigOptions {
  const out: DashboardConfigOptions = { ...(raw as DashboardConfigOptions) };
  if (
    typeof out.enableBackupImport !== 'boolean' &&
    typeof raw.allowBackupImport === 'boolean'
  ) {
    out.enableBackupImport = raw.allowBackupImport;
  }
  return out;
}

export function isBackupImportEnabled(cfg: DashboardConfigOptions): boolean {
  if (typeof cfg.enableBackupImport === 'boolean') {
    return cfg.enableBackupImport;
  }
  if (typeof cfg.allowBackupImport === 'boolean') {
    return cfg.allowBackupImport;
  }
  return true;
}

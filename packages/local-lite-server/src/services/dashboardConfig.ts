import fsp from 'node:fs/promises';
import path from 'node:path';
import { importUserModule, resolveProjectFile } from '../core/resolve.js';

let dashboardConfigImportVersion = 0;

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
      return normalizeOverrides(parseConfig(raw, tsFile));
    }
    const mod = await importUserModule(
      tsFile,
      `?t=${Date.now()}-${dashboardConfigImportVersion++}`,
    );
    const cfg = (mod as { default?: unknown })?.default ?? mod;
    if (!isRecord(cfg)) {
      throw new Error(
        `Invalid dashboard config in ${tsFile}: expected an object export.`,
      );
    }
    return normalizeOverrides(cfg);
  }

  const jsonPath = path.join(cwd, 'dashboard.config.json');
  let raw: string;
  try {
    raw = await fsp.readFile(jsonPath, 'utf8');
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return {};
    }
    throw error;
  }
  return normalizeOverrides(parseConfig(raw, jsonPath));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseConfig(
  raw: string,
  filePath: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON in dashboard config ${filePath}.`, {
      cause: error,
    });
  }
  if (!isRecord(parsed)) {
    throw new Error(
      `Invalid dashboard config in ${filePath}: expected an object.`,
    );
  }
  return parsed;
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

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
 * Loads user overrides from `src/dashboard.config.ts` or `dashboard.config.{ts,mjs}`
 * in `cwd` (returns `{}` when no config file is present).
 */
export async function loadDashboardConfigOverrides(
  cwd = process.cwd(),
  explicitPath?: string,
): Promise<DashboardConfigOptions> {
  const legacyFile = path.join(cwd, 'dashboard.config.json');
  let legacyFileExists = true;
  try {
    await fsp.access(legacyFile);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      legacyFileExists = false;
    } else {
      throw error;
    }
  }
  if (legacyFileExists) {
    throw new Error(
      `JSON dashboard config is not supported: ${legacyFile}. Move its settings to src/dashboard.config.ts and remove the JSON file.`,
    );
  }

  const configFile = resolveProjectFile(
    explicitPath,
    'DASHBOARD_CONFIG',
    [
      'src/dashboard.config.ts',
      'dashboard.config.ts',
      'dashboard.config.mjs',
    ],
    cwd,
  );
  if (!configFile) return {};
  if (configFile.toLowerCase().endsWith('.json')) {
    throw new Error(
      `JSON dashboard config is not supported: ${configFile}. Use src/dashboard.config.ts instead.`,
    );
  }
  const mod = await importUserModule(
    configFile,
    `?t=${Date.now()}-${dashboardConfigImportVersion++}`,
  );
  const cfg = (mod as { default?: unknown })?.default ?? mod;
  if (!isRecord(cfg)) {
    throw new Error(
      `Invalid dashboard config in ${configFile}: expected an object export.`,
    );
  }
  return normalizeOverrides(cfg);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeOverrides(
  raw: Record<string, unknown>,
): DashboardConfigOptions {
  if (Object.hasOwn(raw, 'allowBackupImport')) {
    throw new Error(
      'Dashboard config option allowBackupImport was removed; use enableBackupImport.',
    );
  }
  return raw as DashboardConfigOptions;
}

export function isBackupImportEnabled(cfg: DashboardConfigOptions): boolean {
  return cfg.enableBackupImport !== false;
}

import {
  nextCronExpressionTime,
  parseCronExpression as coreParseCronExpression,
  type SqlExecutor,
  type SyncEventBroker,
} from 'local-lite/server';
import type { CommandRuntime } from '../commands/index.js';
import type { MailMessage } from '../core/http.js';
import { loadModuleObject, resolveProjectFile } from '../core/resolve.js';
import type { SchemaDictionary } from '../db/schema.js';

export interface CronContext {
  db: SqlExecutor;
  cmdRuntime: CommandRuntime;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  sendMail?: (msg: MailMessage) => Promise<void>;
  syncWrite?: (
    table: string,
    rowId: string,
    data: Record<string, unknown>,
  ) => Promise<void>;
  syncDelete?: (table: string, rowId: string) => Promise<void>;
}

export interface CronDef {
  schedule?: string;
  intervalMs?: number;
  enabled?: boolean;
  lockTtlMs?: number;
  handler: (ctx: CronContext) => Promise<void> | void;
}

export type CronRegistry = Map<string, CronDef>;

function normalizeServerCron(expr: string): string {
  const trimmed = expr.trim();
  if (/^@?monthly$/i.test(trimmed)) return '0 0 1 * *';
  const parts = trimmed.split(/\s+/);
  if (parts.length === 5 && parts[4].includes('7')) {
    parts[4] = parts[4]
      .replace(/\b7-7\b/g, '0')
      .replace(/([0-6])-7\b/g, '$1-6,0')
      .replace(/\b7\b/g, '0');
    return parts.join(' ');
  }
  return trimmed;
}

export function parseCronExpression(raw: string): {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
} {
  try {
    return coreParseCronExpression(normalizeServerCron(raw));
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg.includes('Invalid cron field')) {
      throw new Error(msg.replace('Invalid cron field', 'Invalid cron range'));
    }
    throw err;
  }
}

/** Computes the next UTC timestamp (ms) matching a 5-field cron expression after `fromMs`. */
export function nextCronTime(expr: string, fromMs = Date.now()): number {
  const nextMinute = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  return nextCronExpressionTime(normalizeServerCron(expr), nextMinute, 'UTC');
}

export function computeNextRun(def: CronDef, fromMs = Date.now()): number {
  if (def.intervalMs !== undefined) {
    return fromMs + Math.max(1000, Math.floor(def.intervalMs));
  }
  if (def.schedule) {
    return nextCronTime(def.schedule, fromMs);
  }
  throw new Error('Cron definition must specify "schedule" or "intervalMs".');
}

export function computeNextRunFromSchedule(
  schedule: string,
  fromMs = Date.now(),
): number {
  const trimmed = schedule.trim();
  const everyMatch = /^every\s+(\d+)\s*(ms|s|m|h)?$/i.exec(trimmed);
  if (everyMatch) {
    const n = Number(everyMatch[1]);
    const unit = (everyMatch[2] || 'ms').toLowerCase();
    const mult =
      unit === 'h'
        ? 3_600_000
        : unit === 'm'
          ? 60_000
          : unit === 's'
            ? 1000
            : 1;
    return fromMs + Math.max(1000, Math.floor(n * mult));
  }
  return nextCronTime(trimmed, fromMs);
}

export function defineCron(def: CronDef): CronDef {
  if (!def.handler || typeof def.handler !== 'function') {
    throw new Error('defineCron requires a "handler" function.');
  }
  if (!def.schedule && def.intervalMs === undefined) {
    throw new Error('defineCron requires "schedule" or "intervalMs".');
  }
  if (def.schedule) parseCronExpression(def.schedule);
  return def;
}

export function defineCrons(input: Record<string, CronDef>): CronRegistry {
  const registry: CronRegistry = new Map();
  for (const [name, def] of Object.entries(input)) {
    if (def) registry.set(name, defineCron(def));
  }
  return registry;
}

export function resolveCronsFile(
  explicit?: string,
  cwd = process.cwd(),
): string | null {
  return resolveProjectFile(
    explicit,
    'CRONS_PATH',
    ['crons.mjs', 'src/crons.ts', 'crons.ts'],
    cwd,
  );
}

export async function loadCronsFile(file: string): Promise<CronRegistry> {
  const mod = await loadModuleObject<CronRegistry | Record<string, CronDef>>(
    file,
    'must export default defineCrons({ ... }).',
    { allowMap: true },
  );
  return mod instanceof Map ? mod : defineCrons(mod);
}

export interface CronWorkerOptions {
  db: SqlExecutor;
  registry: CronRegistry;
  cmdRuntime: CommandRuntime;
  schema: SchemaDictionary;
  broker: SyncEventBroker;
  sendMail?: (msg: MailMessage) => Promise<void>;
  syncWrite?: (
    table: string,
    rowId: string,
    data: Record<string, unknown>,
  ) => Promise<void>;
  syncDelete?: (table: string, rowId: string) => Promise<void>;
  pollIntervalMs?: number;
  onError?: (err: unknown, name: string) => void;
}

export interface CronListItem {
  name: string;
  schedule: string;
  enabled: boolean;
  source: 'code' | 'custom';
  commandName: string | null;
  commandArgs: string | null;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
}

export interface CronUpsertInput {
  name: string;
  schedule: string;
  enabled?: boolean;
  commandName?: string | null;
  commandArgs?: string | null;
}

export interface CronWorker {
  processDue(now?: number): Promise<string[]>;
  runNow(
    name: string,
  ): Promise<{ ok: boolean; error?: string; nextRunAt: number }>;
  list(): Promise<CronListItem[]>;
  upsert(input: CronUpsertInput): Promise<void>;
  remove(name: string): Promise<void>;
  start(): () => void;
  stop(): void;
}

/**
 * Multi-instance-safe cron scheduler backed by `_lls_crons`.
 * Uses conditional `locked_until` updates inside transactions so only one node runs each due job.
 */
export function createCronWorker(opts: CronWorkerOptions): CronWorker {
  const {
    db,
    registry,
    cmdRuntime,
    schema,
    broker,
    sendMail,
    syncWrite,
    syncDelete,
    pollIntervalMs = 15_000,
    onError,
  } = opts;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let seeded = false;

  const scheduleLabel = (def: CronDef) =>
    def.schedule ?? `every ${Math.max(1000, Math.floor(def.intervalMs!))}ms`;

  const ensureSeeded = async (now = Date.now()) => {
    if (seeded || registry.size === 0) return;
    for (const [name, def] of registry) {
      const existing = await db.query<{ name: string }>(
        'SELECT name FROM _lls_crons WHERE name = ?',
        [name],
      );
      if (existing.length > 0) continue;
      const label = scheduleLabel(def);
      const enabled = def.enabled === false ? 0 : 1;
      try {
        await db.execute(
          'INSERT INTO _lls_crons (name, schedule, enabled, next_run_at) VALUES (?, ?, ?, ?)',
          [name, label, enabled, computeNextRun(def, now)],
        );
      } catch {
        // Sibling instance inserted concurrently; keep its row.
      }
    }
    seeded = true;
  };

  const executeJob = async (
    name: string,
    target:
      | { kind: 'code'; def: CronDef; schedule: string }
      | {
          kind: 'custom';
          commandName: string;
          commandArgs: string | null;
          schedule: string;
        },
    now = Date.now(),
  ) => {
    const startedAt = Date.now();
    let status: 'ok' | 'error' = 'ok';
    let errMsg: string | null = null;
    try {
      if (target.kind === 'code') {
        await target.def.handler({
          db,
          cmdRuntime,
          schema,
          broker,
          sendMail,
          syncWrite,
          syncDelete,
        });
      } else {
        let parsedArgs: Record<string, unknown> = {};
        if (target.commandArgs && target.commandArgs.trim()) {
          const raw = JSON.parse(target.commandArgs);
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            parsedArgs = raw as Record<string, unknown>;
          }
        }
        await cmdRuntime.run(target.commandName, parsedArgs, {
          isAdmin: true,
          userId: 'cron',
        });
      }
    } catch (err) {
      status = 'error';
      errMsg = err instanceof Error ? err.message : String(err);
      onError?.(err, name);
    }
    const nextRunAt = computeNextRunFromSchedule(
      target.schedule,
      Math.max(now, Date.now()),
    );
    await db.execute(
      'UPDATE _lls_crons SET last_run_at = ?, last_status = ?, last_error = ?, next_run_at = ?, locked_until = NULL WHERE name = ?',
      [startedAt, status, errMsg, nextRunAt, name],
    );
    return { ok: status === 'ok', error: errMsg ?? undefined, nextRunAt };
  };

  const processDue = async (now = Date.now()): Promise<string[]> => {
    if (running) return [];
    running = true;
    const executed: string[] = [];
    try {
      await ensureSeeded(now);
      const dueRows = await db.query<Record<string, any>>(
        'SELECT * FROM _lls_crons WHERE next_run_at <= ? AND (locked_until IS NULL OR locked_until < ?)',
        [now, now],
      );
      if (dueRows.length === 0) return [];
      for (const row of dueRows) {
        const name = String(row.name);
        if (row.enabled === 0 || row.enabled === false) continue;
        const def = registry.get(name);
        const commandName = row.command_name ? String(row.command_name) : null;
        if (!def && !commandName) continue;
        const schedule = String(
          row.schedule || (def ? scheduleLabel(def) : ''),
        );
        const lockUntil = now + (def?.lockTtlMs ?? 300_000);
        const claimed = await db.withTransaction(async (tx) => {
          const res = await tx.execute(
            'UPDATE _lls_crons SET locked_until = ? WHERE name = ? AND next_run_at <= ? AND (locked_until IS NULL OR locked_until < ?)',
            [lockUntil, name, now, now],
          );
          return (res.affectedRows ?? 0) > 0;
        });
        if (!claimed) continue;
        await executeJob(
          name,
          def
            ? { kind: 'code', def, schedule }
            : {
                kind: 'custom',
                commandName: commandName!,
                commandArgs: row.command_args ? String(row.command_args) : null,
                schedule,
              },
          now,
        );
        executed.push(name);
      }
      return executed;
    } finally {
      running = false;
    }
  };

  const runNow = async (name: string) => {
    await ensureSeeded();
    const rows = await db.query<Record<string, any>>(
      'SELECT * FROM _lls_crons WHERE name = ?',
      [name],
    );
    const row = rows[0];
    const def = registry.get(name);
    if (def) {
      const schedule = String(row?.schedule || scheduleLabel(def));
      return executeJob(name, { kind: 'code', def, schedule });
    }
    if (row && row.command_name) {
      return executeJob(name, {
        kind: 'custom',
        commandName: String(row.command_name),
        commandArgs: row.command_args ? String(row.command_args) : null,
        schedule: String(row.schedule),
      });
    }
    throw new Error(`Cron "${name}" not found.`);
  };

  const list = async (): Promise<CronListItem[]> => {
    await ensureSeeded();
    const rows = await db.query<Record<string, any>>(
      'SELECT * FROM _lls_crons ORDER BY name ASC',
    );
    const byName = new Map(rows.map((r) => [String(r.name), r]));
    const items: CronListItem[] = [];
    const seen = new Set<string>();

    for (const [name, def] of registry) {
      seen.add(name);
      const r = byName.get(name);
      items.push({
        name,
        schedule: r?.schedule ? String(r.schedule) : scheduleLabel(def),
        enabled:
          r?.enabled !== undefined && r?.enabled !== null
            ? Boolean(Number(r.enabled))
            : def.enabled !== false,
        source: 'code',
        commandName: null,
        commandArgs: null,
        nextRunAt: Number(r?.next_run_at ?? 0),
        lastRunAt: r?.last_run_at != null ? Number(r.last_run_at) : null,
        lastStatus: r?.last_status ? String(r.last_status) : null,
        lastError: r?.last_error ? String(r.last_error) : null,
      });
    }

    for (const r of rows) {
      const name = String(r.name);
      if (seen.has(name)) continue;
      items.push({
        name,
        schedule: String(r.schedule),
        enabled:
          r.enabled !== undefined && r.enabled !== null
            ? Boolean(Number(r.enabled))
            : true,
        source: 'custom',
        commandName: r.command_name ? String(r.command_name) : null,
        commandArgs: r.command_args ? String(r.command_args) : null,
        nextRunAt: Number(r.next_run_at ?? 0),
        lastRunAt: r.last_run_at != null ? Number(r.last_run_at) : null,
        lastStatus: r.last_status ? String(r.last_status) : null,
        lastError: r.last_error ? String(r.last_error) : null,
      });
    }

    return items;
  };

  const upsert = async (input: CronUpsertInput) => {
    const name = input.name.trim();
    if (!name) throw new Error('Cron name is required.');
    const schedule = input.schedule.trim();
    if (!schedule) throw new Error('Schedule is required.');
    const nextRunAt = computeNextRunFromSchedule(schedule, Date.now());
    const enabled = input.enabled === false ? 0 : 1;
    const isCode = registry.has(name);

    await ensureSeeded();
    const existing = await db.query<{ name: string }>(
      'SELECT name FROM _lls_crons WHERE name = ?',
      [name],
    );

    if (isCode) {
      if (existing.length > 0) {
        await db.execute(
          'UPDATE _lls_crons SET schedule = ?, enabled = ?, next_run_at = ? WHERE name = ?',
          [schedule, enabled, nextRunAt, name],
        );
      } else {
        await db.execute(
          'INSERT INTO _lls_crons (name, schedule, enabled, next_run_at) VALUES (?, ?, ?, ?)',
          [name, schedule, enabled, nextRunAt],
        );
      }
      return;
    }

    const commandName = input.commandName?.trim() || '';
    if (!commandName) {
      throw new Error('Command is required for custom cron jobs.');
    }
    const available = cmdRuntime.list().map((c) => c.name);
    if (!available.includes(commandName)) {
      throw new Error(`Unknown command "${commandName}".`);
    }
    let commandArgs = input.commandArgs?.trim() || '{}';
    const parsed = JSON.parse(commandArgs);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Command arguments must be a JSON object.');
    }
    commandArgs = JSON.stringify(parsed);

    if (existing.length > 0) {
      await db.execute(
        'UPDATE _lls_crons SET schedule = ?, enabled = ?, command_name = ?, command_args = ?, next_run_at = ? WHERE name = ?',
        [schedule, enabled, commandName, commandArgs, nextRunAt, name],
      );
    } else {
      await db.execute(
        'INSERT INTO _lls_crons (name, schedule, enabled, command_name, command_args, next_run_at) VALUES (?, ?, ?, ?, ?, ?)',
        [name, schedule, enabled, commandName, commandArgs, nextRunAt],
      );
    }
  };

  const remove = async (name: string) => {
    const clean = name.trim();
    if (!clean) throw new Error('Cron name is required.');
    if (registry.has(clean)) {
      throw new Error(
        `Code-defined cron "${clean}" cannot be deleted from the dashboard.`,
      );
    }
    await db.execute('DELETE FROM _lls_crons WHERE name = ?', [clean]);
  };

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const start = () => {
    stop();
    timer = setInterval(() => {
      void processDue().catch(() => {});
    }, pollIntervalMs);
    timer.unref?.();
    return stop;
  };

  return { processDue, runNow, list, upsert, remove, start, stop };
}

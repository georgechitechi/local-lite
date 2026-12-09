import { DBExecutable } from '../core/schema-manager.js';
import { parseJsonSafe } from '../utils/sql.js';
import { generateUUID } from '../utils/uuid.js';

export type ScheduleType = string | { intervalMs: number };

export interface JobDefinition {
  id: string;
  name?: string;
  schedule: ScheduleType;
  handler?: (job: JobRecord) => Promise<void> | void;
  payload?: any;
  enabled?: boolean;
}

export interface JobRecord {
  id: string;
  name: string;
  schedule: string;
  intervalMs: number;
  lastRunAt: number | null;
  nextRunAt: number;
  enabled: boolean;
  payload?: any;
  createdAt: number;
}

export interface JobRunRecord {
  id: string;
  jobId: string;
  status: 'SUCCESS' | 'FAILED' | 'RUNNING';
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  error?: string | null;
}

export interface JobSchedulerOptions {
  checkIntervalMs?: number;
  autoStart?: boolean;
}

export function parseScheduleToIntervalMs(schedule: ScheduleType): number {
  if (
    typeof schedule === 'object' &&
    schedule !== null &&
    'intervalMs' in schedule
  ) {
    return Math.max(1000, Number(schedule.intervalMs) || 60000);
  }

  if (typeof schedule === 'number') {
    return Math.max(1000, schedule);
  }

  const str = String(schedule).trim().toLowerCase();

  if (str === 'hourly') return 60 * 60 * 1000;
  if (str === 'daily') return 24 * 60 * 60 * 1000;
  if (str === 'weekly') return 7 * 24 * 60 * 60 * 1000;

  const match = str.match(
    /^every\s+(\d+)\s*(s|sec|seconds?|m|min|minutes?|h|hours?|d|days?)$/i,
  );
  if (match) {
    const val = parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    if (unit.startsWith('s')) return val * 1000;
    if (unit.startsWith('m')) return val * 60 * 1000;
    if (unit.startsWith('h')) return val * 60 * 60 * 1000;
    if (unit.startsWith('d')) return val * 24 * 60 * 60 * 1000;
  }

  const parts = str.split(/\s+/);
  if (parts.length === 5) {
    if (parts[0].startsWith('*/')) {
      const step = parseInt(parts[0].slice(2), 10);
      if (!isNaN(step) && step > 0) return step * 60 * 1000;
    }
    if (parts[1].startsWith('*/')) {
      const step = parseInt(parts[1].slice(2), 10);
      if (!isNaN(step) && step > 0) return step * 60 * 60 * 1000;
    }
    return 24 * 60 * 60 * 1000;
  }

  throw new Error(`Invalid schedule expression: "${schedule}".`);
}

export function calculateNextRun(
  schedule: ScheduleType,
  fromTimestamp: number = Date.now(),
): number {
  return fromTimestamp + parseScheduleToIntervalMs(schedule);
}

export const DEFAULT_JOBS_TABLE = '_local_scheduled_jobs';
export const DEFAULT_JOB_RUNS_TABLE = '_local_job_runs';

const JOB_COLUMNS =
  'id, name, schedule, interval_ms, last_run_at, next_run_at, enabled, payload, created_at';
const JOB_RUN_COLUMNS =
  'id, job_id, status, started_at, finished_at, duration_ms, error';

export function mapJobRow(r: any): JobRecord {
  return {
    id: r.id,
    name: r.name,
    schedule: r.schedule,
    intervalMs: Number(r.interval_ms || 0),
    lastRunAt: r.last_run_at != null ? Number(r.last_run_at) : null,
    nextRunAt: Number(r.next_run_at || 0),
    enabled: r.enabled === 1 || r.enabled === '1' || r.enabled === true,
    payload: parseJsonSafe(r.payload, r.payload || undefined),
    createdAt: Number(r.created_at || 0),
  };
}

export function mapJobRunRow(r: any): JobRunRecord {
  return {
    id: r.id,
    jobId: r.job_id,
    status: r.status,
    startedAt: Number(r.started_at || 0),
    finishedAt: r.finished_at != null ? Number(r.finished_at) : null,
    durationMs: r.duration_ms != null ? Number(r.duration_ms) : null,
    error: r.error || null,
  };
}

export class JobStore {
  static async ensureSchema(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    runsTable: string = DEFAULT_JOB_RUNS_TABLE,
  ): Promise<void> {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${jobsTable} (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        schedule TEXT NOT NULL,
        interval_ms INTEGER NOT NULL,
        last_run_at INTEGER,
        next_run_at INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        payload TEXT,
        created_at INTEGER NOT NULL
      );`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${jobsTable}_next ON ${jobsTable} (next_run_at);`,
    );
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${runsTable} (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        duration_ms INTEGER,
        error TEXT
      );`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${runsTable}_job ON ${runsTable} (job_id, started_at);`,
    );
  }

  static async upsertJob(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    job: JobRecord,
  ): Promise<void> {
    const payloadStr =
      job.payload !== undefined ? JSON.stringify(job.payload) : null;
    await db.execute(
      `INSERT INTO ${jobsTable} (id, name, schedule, interval_ms, last_run_at, next_run_at, enabled, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         schedule = excluded.schedule,
         interval_ms = excluded.interval_ms,
         last_run_at = excluded.last_run_at,
         next_run_at = excluded.next_run_at,
         enabled = excluded.enabled,
         payload = excluded.payload;`,
      [
        job.id,
        job.name,
        job.schedule,
        job.intervalMs,
        job.lastRunAt ?? null,
        job.nextRunAt,
        job.enabled ? 1 : 0,
        payloadStr,
        job.createdAt,
      ],
    );
  }

  static async getJob(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    id: string,
  ): Promise<JobRecord | null> {
    const rows = await db.execute(
      `SELECT ${JOB_COLUMNS} FROM ${jobsTable} WHERE id = ? LIMIT 1;`,
      [id],
    );
    return rows && rows.length > 0 ? mapJobRow(rows[0]) : null;
  }

  static async getAllJobs(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
  ): Promise<JobRecord[]> {
    const rows = await db.execute(
      `SELECT ${JOB_COLUMNS} FROM ${jobsTable} ORDER BY next_run_at ASC;`,
    );
    return (rows || []).map(mapJobRow);
  }

  static async getDueJobs(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    now: number = Date.now(),
  ): Promise<JobRecord[]> {
    const rows = await db.execute(
      `SELECT ${JOB_COLUMNS} FROM ${jobsTable} WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at ASC;`,
      [now],
    );
    return (rows || []).map(mapJobRow);
  }

  static async updateJobSchedule(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    id: string,
    lastRunAt: number,
    nextRunAt: number,
  ): Promise<void> {
    await db.execute(
      `UPDATE ${jobsTable} SET last_run_at = ?, next_run_at = ? WHERE id = ?;`,
      [lastRunAt, nextRunAt, id],
    );
  }

  static async setJobEnabled(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    id: string,
    enabled: boolean,
  ): Promise<void> {
    await db.execute(`UPDATE ${jobsTable} SET enabled = ? WHERE id = ?;`, [
      enabled ? 1 : 0,
      id,
    ]);
  }

  static async deleteJob(
    db: DBExecutable,
    jobsTable: string = DEFAULT_JOBS_TABLE,
    id: string,
  ): Promise<void> {
    await db.execute(`DELETE FROM ${jobsTable} WHERE id = ?;`, [id]);
  }

  static async recordRunStart(
    db: DBExecutable,
    runsTable: string = DEFAULT_JOB_RUNS_TABLE,
    run: JobRunRecord,
  ): Promise<void> {
    await db.execute(
      `INSERT INTO ${runsTable} (id, job_id, status, started_at, finished_at, duration_ms, error)
       VALUES (?, ?, ?, ?, ?, ?, ?);`,
      [run.id, run.jobId, run.status, run.startedAt, null, null, null],
    );
  }

  static async recordRunFinish(
    db: DBExecutable,
    runsTable: string = DEFAULT_JOB_RUNS_TABLE,
    id: string,
    status: 'SUCCESS' | 'FAILED',
    finishedAt: number,
    durationMs: number,
    error?: string | null,
  ): Promise<void> {
    await db.execute(
      `UPDATE ${runsTable} SET status = ?, finished_at = ?, duration_ms = ?, error = ? WHERE id = ?;`,
      [status, finishedAt, durationMs, error ?? null, id],
    );
  }

  static async getRuns(
    db: DBExecutable,
    runsTable: string = DEFAULT_JOB_RUNS_TABLE,
    jobId?: string,
    limit: number = 50,
  ): Promise<JobRunRecord[]> {
    const rows = jobId
      ? await db.execute(
          `SELECT ${JOB_RUN_COLUMNS} FROM ${runsTable} WHERE job_id = ? ORDER BY started_at DESC LIMIT ?;`,
          [jobId, limit],
        )
      : await db.execute(
          `SELECT ${JOB_RUN_COLUMNS} FROM ${runsTable} ORDER BY started_at DESC LIMIT ?;`,
          [limit],
        );
    return (rows || []).map(mapJobRunRow);
  }

  static async pruneRuns(
    db: DBExecutable,
    runsTable: string = DEFAULT_JOB_RUNS_TABLE,
    cutoffTimestamp: number,
  ): Promise<void> {
    await db.execute(`DELETE FROM ${runsTable} WHERE started_at < ?;`, [
      cutoffTimestamp,
    ]);
  }
}

export class JobScheduler {
  private handlers: Map<string, (job: JobRecord) => Promise<void> | void> =
    new Map();
  private timer: any = null;
  private isTicking: boolean = false;
  private checkIntervalMs: number;

  constructor(
    private db: DBExecutable,
    options: JobSchedulerOptions = {},
  ) {
    this.checkIntervalMs = options.checkIntervalMs ?? 30000;
  }

  async initialize(): Promise<void> {
    await JobStore.ensureSchema(this.db);
  }

  async register(job: JobDefinition): Promise<JobRecord> {
    const intervalMs = parseScheduleToIntervalMs(job.schedule);
    const now = Date.now();
    const record: JobRecord = {
      id: job.id,
      name: job.name || job.id,
      schedule:
        typeof job.schedule === 'string' ? job.schedule : `${intervalMs}ms`,
      intervalMs,
      lastRunAt: null,
      nextRunAt: calculateNextRun(job.schedule, now),
      enabled: job.enabled !== false,
      payload: job.payload,
      createdAt: now,
    };

    if (job.handler) this.handlers.set(job.id, job.handler);
    await JobStore.upsertJob(this.db, undefined, record);
    return record;
  }

  setHandler(
    jobId: string,
    handler: (job: JobRecord) => Promise<void> | void,
  ): void {
    this.handlers.set(jobId, handler);
  }

  async unregister(jobId: string): Promise<void> {
    this.handlers.delete(jobId);
    await JobStore.deleteJob(this.db, undefined, jobId);
  }

  async enable(jobId: string): Promise<void> {
    await JobStore.setJobEnabled(this.db, undefined, jobId, true);
  }

  async disable(jobId: string): Promise<void> {
    await JobStore.setJobEnabled(this.db, undefined, jobId, false);
  }

  async trigger(jobId: string): Promise<JobRunRecord> {
    const job = await JobStore.getJob(this.db, undefined, jobId);
    if (!job) throw new Error(`Job "${jobId}" not found.`);

    const runId = generateUUID();
    const startedAt = Date.now();
    await JobStore.recordRunStart(this.db, undefined, {
      id: runId,
      jobId,
      status: 'RUNNING',
      startedAt,
      finishedAt: null,
      durationMs: null,
    });

    const handler = this.handlers.get(jobId);
    let runStatus: 'SUCCESS' | 'FAILED' = 'SUCCESS';
    let runError: string | null = null;
    try {
      if (handler) await handler(job);
    } catch (err: any) {
      runStatus = 'FAILED';
      runError = err?.message || String(err);
    }

    const finishedAt = Date.now();
    const durationMs = finishedAt - startedAt;
    await JobStore.recordRunFinish(
      this.db,
      undefined,
      runId,
      runStatus,
      finishedAt,
      durationMs,
      runError,
    );
    await JobStore.updateJobSchedule(
      this.db,
      undefined,
      jobId,
      finishedAt,
      calculateNextRun(job.schedule, finishedAt),
    );

    return {
      id: runId,
      jobId,
      status: runStatus,
      startedAt,
      finishedAt,
      durationMs,
      error: runError,
    };
  }

  async tick(): Promise<number> {
    if (this.isTicking) return 0;
    this.isTicking = true;
    try {
      const dueJobs = await JobStore.getDueJobs(this.db, undefined, Date.now());
      if (dueJobs.length === 0) return 0;
      let executed = 0;
      for (const job of dueJobs) {
        try {
          await this.trigger(job.id);
          executed++;
        } catch {
          // Failure logged in trigger; continue next job
        }
      }
      return executed;
    } finally {
      this.isTicking = false;
    }
  }

  start(intervalMs?: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, intervalMs ?? this.checkIntervalMs);
    this.timer?.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async getJobs(): Promise<JobRecord[]> {
    return JobStore.getAllJobs(this.db);
  }

  async getHistory(
    jobId?: string,
    limit: number = 50,
  ): Promise<JobRunRecord[]> {
    return JobStore.getRuns(this.db, undefined, jobId, limit);
  }

  async pruneHistory(
    maxAgeMs: number = 30 * 24 * 60 * 60 * 1000,
  ): Promise<void> {
    await JobStore.pruneRuns(this.db, undefined, Date.now() - maxAgeMs);
  }
}

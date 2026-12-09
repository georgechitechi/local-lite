import { LocalDBAdapter, LocalTransaction } from '../adapters/local/index.js';
import {
  RemoteAutomationJob,
  RemoteBackupArchive,
  RemoteDBAdapter,
} from '../adapters/remote/index.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import {
  TabCoordinator,
  type TabCoordinatorOptions,
} from '../reactive/tab-coordinator.js';
import { SyncWorker, SyncWorkerOptions } from './sync-worker.js';
import { TableManager } from './table-manager.js';
import { OutboxStore, type OutboxDeleteClause } from './outbox-store.js';
import { MetaStore } from './meta-store.js';
import { DatabaseMaintenance } from './maintenance.js';
import { SchemaManager, DBExecutable } from './schema-manager.js';
import { SyncShapeManager, type SyncShape } from './sync-shapes.js';
import {
  ConflictQueueManager,
  createManualConflictResolver,
} from './conflict-queue.js';
import { AuditManager } from './audit.js';
import { applySqlCipherKey } from './field-encryption.js';
import {
  PresenceChannel,
  type PresenceChannelOptions,
} from '../presence/index.js';
import {
  BatchMutation,
  ConflictResolver,
  ConflictStrategy,
  MutateOptions,
  OutboxRecord,
  OutboxStatus,
  QueryOptions,
  SchemaMigration,
  SyncMetrics,
  SyncOp,
  SyncOperation,
  SyncTransportOptions,
  TableChangeEvent,
  WhereFilter,
} from './types.js';
import { generateUUID } from '../utils/uuid.js';
import { chunkArray, escapeIdentifier, isInternalTable } from '../utils/sql.js';
import { isDeletedRecord, applyQueryOptions } from './query.js';
import {
  QueryBuilder,
  AggregateSpec,
  AggregateResult,
} from './query-builder.js';
import {
  exportTablesToJson,
  importTablesFromJson,
  exportTableToCsv,
  importTableFromCsv,
  type ExportJsonOptions,
  type ImportJsonOptions,
  type ExportCsvOptions,
  type ImportCsvOptions,
  type ImportSummary,
} from '../utils/portability.js';
import {
  backupDatabase,
  restoreDatabase,
  type BackupStorage,
  type BackupDatabaseOptions,
  type EncryptedBackupOptions,
  type RestoreEncryptedBackupOptions,
} from '../backups/index.js';
import { ActionManager, type ActionManagerOptions } from '../actions/index.js';
import { ApiKeyManager, type ApiKeyManagerOptions } from '../keys/index.js';
import { KVStoreManager, type KVStoreOptions } from '../kv-store/index.js';
import { SearchManager } from '../search/index.js';
import {
  BlobStorageManager,
  type BlobStorageManagerOptions,
} from '../storage/index.js';
import { JobScheduler, type JobSchedulerOptions } from '../scheduler/index.js';
import { SessionManager, type SessionManagerOptions } from '../auth/session.js';
import { LocalAuthEngine, type LocalAuthEngineOptions } from '../auth/local.js';

export type OnDeleteAction = 'cascade' | 'restrict' | 'setNull' | 'noAction';

export interface RelationshipDefinition {
  /** Table containing the referencing rows. */
  table: string;
  /** Foreign-key field in the referencing table. */
  foreignKey: string;
  /** Referenced parent table; its configured primary key is used. */
  references: string;
  /** Behavior when the referenced parent row is deleted. Defaults to `noAction` (rejects when children exist). */
  onDelete?: OnDeleteAction;
}

export interface SlowQueryEvent {
  sql: string;
  paramsCount: number;
  durationMs: number;
  rowCount: number;
  timestamp: number;
}

export interface ClientDiagnosticsSnapshot {
  generatedAt: string;
  isSyncLeader: boolean;
  multiTabEnabled: boolean;
  tables: string[];
  checkpoint: number;
  outbox: {
    pending: number;
    processing: number;
    failed: number;
    total: number;
    oldestPendingAgeMs: number | null;
  };
  pendingConflicts: number;
  metrics: SyncMetrics;
}

export type MultiTabConfig = Omit<TabCoordinatorOptions, 'tables'>;

export type ManualConflictResolverConfig =
  | 'manual'
  | {
      strategy: 'manual';
      provisionalResolution?: 'keep-local' | 'apply-remote';
    };

export interface AuditConfig {
  /** Optional allowlist of tables to auto-audit. Omit to audit all mutated tables. */
  tables?: string[];
  /** Optional callback returning the current actor identifier for audit entries. */
  getActor?: () => string | null;
}

export interface LocalFirstClientConfig extends SyncTransportOptions {
  local: LocalDBAdapter;
  remote: RemoteDBAdapter;
  conflictResolver?:
    ConflictStrategy | ConflictResolver | ManualConflictResolverConfig;
  primaryKey?: string;
  tables?: string[];
  relationships?: RelationshipDefinition[];
  schemaMigrations?: SchemaMigration[];
  autoStart?: boolean;
  coalesceOutbox?: boolean;
  jsonColumns?: Record<string, string[]>;
  /**
   * Stamp an "updated at" column on every local INSERT/UPDATE write so reactive
   * queries (which compare rows by `id` + `updated_at`/`updatedAt`) detect offline edits.
   * Only the local SQLite row is stamped; outbox payloads sent to the remote are unchanged.
   * - `true` (default): column inferred from the remote adapter's `updatedAtColumn`, else 'updated_at'
   * - `string`: explicit column name
   * - `false`: disabled
   */
  touchUpdatedAt?: boolean | string;
  actions?: ActionManagerOptions;
  keys?: ApiKeyManagerOptions;
  kvStore?: KVStoreOptions;
  storage?: BlobStorageManagerOptions;
  scheduler?: JobSchedulerOptions;
  session?: SessionManagerOptions;
  auth?: LocalAuthEngineOptions;
  /**
   * Optional slow-query threshold in milliseconds. When set, any `client.query()` /
   * `QueryBuilder` query taking >= this duration invokes `onSlowQuery` and emits `'query:slow'`.
   */
  slowQueryThresholdMs?: number;
  /** Callback invoked when a query exceeds `slowQueryThresholdMs`. */
  onSlowQuery?: (event: SlowQueryEvent) => void;
  /**
   * Coordinates multiple browser tabs sharing the same local database:
   * elects a single leader tab to run `syncWorker` and mirrors table events across tabs.
   * Defaults to `true` in browser environments (`window` + `BroadcastChannel`), `false` in Node/React Native.
   */
  multiTab?: boolean | MultiTabConfig;
  /**
   * Declarative partial-sync shapes. Automatically filters incoming pull deltas and
   * prunes aged/excess local rows on pull without queuing remote deletes.
   */
  shapes?: SyncShape[];
  /** Minimum interval (ms) between automatic post-pull shape prune runs. Default: 600000 (10 min). */
  shapePruneIntervalMs?: number;
  /**
   * Enables automatic row-level audit logging (`_audit_log`) on local `insert`/`update`/`delete` mutations.
   */
  audit?: boolean | AuditConfig;
  /**
   * Optional SQLCipher database encryption key applied via `PRAGMA key` before initialization.
   */
  sqlCipherKey?: string;
}

function normalizeSchemaMigrations(
  migrations: SchemaMigration[],
): Array<{ version: number; up: string[] }> {
  if (!Array.isArray(migrations)) {
    throw new TypeError('schemaMigrations must be an array.');
  }

  if (
    migrations.some(
      (migration) =>
        !migration ||
        typeof migration !== 'object' ||
        !Number.isSafeInteger(migration.version) ||
        migration.version < 1,
    )
  ) {
    throw new TypeError(
      'Each schema migration must have a positive integer version.',
    );
  }

  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  return ordered.map((migration, index) => {
    const expectedVersion = index + 1;
    if (
      !migration ||
      !Number.isSafeInteger(migration.version) ||
      migration.version !== expectedVersion
    ) {
      throw new TypeError(
        `schemaMigrations must use consecutive integer versions starting at 1; expected version ${expectedVersion}.`,
      );
    }

    const statements = Array.isArray(migration.up)
      ? migration.up
      : [migration.up];
    if (
      statements.length === 0 ||
      statements.some(
        (statement) =>
          typeof statement !== 'string' || statement.trim().length === 0,
      )
    ) {
      throw new TypeError(
        `schemaMigrations version ${migration.version} must contain non-empty SQL.`,
      );
    }

    return {
      version: migration.version,
      up: statements.map((statement) => statement.trim()),
    };
  });
}

function hasFunctionFilter(value: any): boolean {
  if (typeof value === 'function') return true;
  if (Array.isArray(value)) return value.some(hasFunctionFilter);
  if (value && typeof value === 'object')
    return Object.values(value).some(hasFunctionFilter);
  return false;
}

function shouldUseClientSideQuery(options?: QueryOptions): boolean {
  return hasFunctionFilter(options?.where);
}

function buildFindProjection(select?: string[], includeDeleted?: boolean) {
  const requested = select ? Array.from(new Set(select.filter(Boolean))) : [];
  if (requested.length === 0) {
    return {
      columnsSql: '*',
      fallbackColumnsSql: null as string | null,
      stripDeleted: false,
    };
  }
  const requestedSql = requested.map(escapeIdentifier).join(', ');
  const stripDeleted = !includeDeleted && !requested.includes('deleted');
  return {
    columnsSql: stripDeleted
      ? `${requestedSql}, ${escapeIdentifier('deleted')}`
      : requestedSql,
    fallbackColumnsSql: stripDeleted ? requestedSql : null,
    stripDeleted,
  };
}

function stripSyntheticDeleted<T>(row: T, stripDeleted: boolean): T {
  if (!stripDeleted || !row || typeof row !== 'object') return row;
  const copy = { ...(row as Record<string, any>) };
  delete copy.deleted;
  return copy as T;
}

async function executeFindById<T>(
  db: DBExecutable,
  tableName: string,
  id: string,
  primaryKey: string,
  hydrateRow: (t: string, r: any) => T,
  options?: { includeDeleted?: boolean; select?: string[] },
): Promise<T | null> {
  const safeTable = escapeIdentifier(tableName);
  const safePk = escapeIdentifier(primaryKey);
  const includeDeleted = options?.includeDeleted;
  const proj = buildFindProjection(options?.select, includeDeleted);
  const runSelect = async (colsSql: string) =>
    await db.execute(
      `SELECT ${colsSql} FROM ${safeTable} WHERE ${safePk} = ? LIMIT 1`,
      [id],
    );
  try {
    let rows: any[];
    try {
      rows = await runSelect(proj.columnsSql);
    } catch (err: any) {
      if (
        proj.fallbackColumnsSql &&
        String(err?.message || err || '').includes('no such column')
      ) {
        rows = await runSelect(proj.fallbackColumnsSql);
      } else {
        throw err;
      }
    }
    if (!rows || rows.length === 0) return null;
    const row = hydrateRow(tableName, rows[0]);
    if (!includeDeleted && isDeletedRecord(row)) return null;
    return stripSyntheticDeleted(row, proj.stripDeleted);
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('no such table') || msg.includes('no such column'))
      return null;
    throw err;
  }
}

async function executeFindByIds<T>(
  db: DBExecutable,
  tableName: string,
  ids: string[],
  primaryKey: string,
  hydrateRow: (t: string, r: any) => T,
  options?: { includeDeleted?: boolean; select?: string[] },
): Promise<T[]> {
  if (!ids || ids.length === 0) return [];
  const safeTable = escapeIdentifier(tableName);
  const safePk = escapeIdentifier(primaryKey);
  const includeDeleted = options?.includeDeleted;
  const proj = buildFindProjection(options?.select, includeDeleted);
  const runQuery = async (colsSql: string) => {
    const allRows: any[] = [];
    for (const chunk of chunkArray(ids, 500)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await db.execute(
        `SELECT ${colsSql} FROM ${safeTable} WHERE ${safePk} IN (${placeholders})`,
        chunk,
      );
      if (rows && rows.length > 0) {
        allRows.push(...rows);
      }
    }
    return allRows;
  };
  try {
    let allRows: any[];
    try {
      allRows = await runQuery(proj.columnsSql);
    } catch (err: any) {
      if (
        proj.fallbackColumnsSql &&
        String(err?.message || err || '').includes('no such column')
      ) {
        allRows = await runQuery(proj.fallbackColumnsSql);
      } else {
        throw err;
      }
    }
    if (allRows.length === 0) return [];
    const hydrated = allRows.map((r) => hydrateRow(tableName, r));
    const filtered = !includeDeleted
      ? hydrated.filter((r) => !isDeletedRecord(r))
      : hydrated;
    return proj.stripDeleted
      ? filtered.map((r) => stripSyntheticDeleted(r, true))
      : filtered;
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (msg.includes('no such table') || msg.includes('no such column'))
      return [];
    throw err;
  }
}

export class TransactionalClient {
  constructor(
    private parent: LocalFirstClient,
    private tx: LocalTransaction,
    private queuedTableEvents: Array<{
      tableName: string;
      event: TableChangeEvent;
    }>,
    private queuedOutboxIds: string[],
  ) {}

  async mutate(
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    options: MutateOptions = {},
  ): Promise<void> {
    if (operation === 'DELETE') {
      await this.deleteRelated(tableName, rowId, new Set(), options);
      return;
    }

    await this.applyMutation(tableName, rowId, operation, payload, options);
  }

  private async deleteRelated(
    tableName: string,
    rowId: string,
    visited: Set<string>,
    options: MutateOptions = {},
  ): Promise<void> {
    const key = `${tableName}:${rowId}`;
    if (visited.has(key)) return;
    visited.add(key);

    const relationships = this.parent.relationships.filter(
      (relationship) => relationship.references === tableName,
    );

    // Check restrict/noAction relationships first to fail fast before mutating any child rows.
    const resolvedChildren: Array<{
      relationship: RelationshipDefinition;
      childIds: string[];
    }> = [];

    const pk = this.parent.getPrimaryKey();
    for (const relationship of relationships) {
      const relatedRows = await this.findMany<Record<string, any>>(
        relationship.table,
        {
          where: { [relationship.foreignKey]: rowId },
        },
      );
      if (relatedRows.length === 0) continue;

      const action = relationship.onDelete ?? 'noAction';
      if (action === 'restrict' || action === 'noAction') {
        throw new Error(
          `Cannot delete ${tableName} record while ${relationship.table} records still reference it.`,
        );
      }

      const childIds = relatedRows
        .map((r) => r[pk])
        .filter((id) => id !== undefined && id !== null)
        .map((id) => String(id));
      if (childIds.length > 0) {
        resolvedChildren.push({ relationship, childIds });
      }
    }

    for (const { relationship, childIds } of resolvedChildren) {
      const action = relationship.onDelete ?? 'noAction';
      if (action === 'setNull') {
        await this.batchSetNull(
          relationship.table,
          relationship.foreignKey,
          childIds,
          options,
        );
        continue;
      }

      const hasDownstream = this.parent.relationships.some(
        (rel) => rel.references === relationship.table,
      );
      if (!hasDownstream) {
        await this.batchDeleteRows(
          relationship.table,
          childIds,
          visited,
          options,
        );
      } else {
        for (const childId of childIds) {
          await this.deleteRelated(
            relationship.table,
            childId,
            visited,
            options,
          );
        }
      }
    }

    await this.applyMutation(tableName, rowId, 'DELETE', null, options);
  }

  private async batchSetNull(
    tableName: string,
    foreignKey: string,
    rowIds: string[],
    options: MutateOptions = {},
  ): Promise<void> {
    if (rowIds.length === 0) return;
    const pk = options.primaryKey ?? this.parent.getPrimaryKey();
    const timestamp = options.customTimestamp ?? Date.now();
    const mutOpts = this.parent.localMutationOptions(timestamp);
    const safeTable = escapeIdentifier(tableName);
    const safePk = escapeIdentifier(pk);
    const safeFk = escapeIdentifier(foreignKey);

    let setClause = `${safeFk} = NULL`;
    const setParams: any[] = [];
    if (
      mutOpts.touchColumn &&
      (mutOpts.autoSchema ||
        (await this.parent.schemaManager.tableHasColumn(
          this.tx,
          tableName,
          mutOpts.touchColumn,
        )))
    ) {
      setClause += `, ${escapeIdentifier(mutOpts.touchColumn)} = ?`;
      setParams.push(mutOpts.touchValue);
    }

    for (let i = 0; i < rowIds.length; i += 500) {
      const chunk = rowIds.slice(i, i + 500);
      if (chunk.length === 1) {
        await this.tx.execute(
          `UPDATE ${safeTable} SET ${setClause} WHERE ${safePk} = ?`,
          [...setParams, chunk[0]],
        );
      } else {
        const placeholders = chunk.map(() => '?').join(', ');
        await this.tx.execute(
          `UPDATE ${safeTable} SET ${setClause} WHERE ${safePk} IN (${placeholders})`,
          [...setParams, ...chunk],
        );
      }
    }

    const payload = { [foreignKey]: null };
    await this.enqueueBatchOutboxAndEvents(
      tableName,
      rowIds,
      'UPDATE',
      payload,
      timestamp,
      options.skipOutbox,
    );
  }

  private async enqueueBatchOutboxAndEvents(
    tableName: string,
    rowIds: string[],
    operation: SyncOp,
    payload: Record<string, any> | null,
    timestamp: number,
    skipOutbox?: boolean,
  ): Promise<void> {
    if (!skipOutbox) {
      if (!this.parent.coalesceOutbox) {
        const ops = rowIds.map((id) => ({
          id: generateUUID(),
          tableName,
          rowId: id,
          operation,
          payload,
          timestamp,
        }));
        await OutboxStore.insertRecords(this.tx, ops);
        for (const op of ops) this.queuedOutboxIds.push(op.id);
      } else {
        const pendingMap = await OutboxStore.getActivePendingMap(
          this.tx,
          rowIds,
        );
        for (const id of rowIds) {
          const outboxId = await this.parent.recordOutboxMutation(
            this.tx,
            tableName,
            id,
            operation,
            payload,
            timestamp,
            pendingMap,
          );
          if (outboxId) this.queuedOutboxIds.push(outboxId);
        }
      }
    }

    for (const id of rowIds) {
      this.queuedTableEvents.push({
        tableName,
        event: { operation, rowId: id, payload, source: 'local' },
      });
    }
  }

  private async batchDeleteRows(
    tableName: string,
    rowIds: string[],
    visited: Set<string>,
    options: MutateOptions = {},
  ): Promise<void> {
    const unvisitedIds = rowIds.filter((id) => {
      const key = `${tableName}:${id}`;
      if (visited.has(key)) return false;
      visited.add(key);
      return true;
    });
    if (unvisitedIds.length === 0) return;

    const pk = options.primaryKey ?? this.parent.getPrimaryKey();
    const timestamp = options.customTimestamp ?? Date.now();
    const safeTable = escapeIdentifier(tableName);
    const safePk = escapeIdentifier(pk);

    for (let i = 0; i < unvisitedIds.length; i += 500) {
      const chunk = unvisitedIds.slice(i, i + 500);
      if (chunk.length === 1) {
        await this.tx.execute(`DELETE FROM ${safeTable} WHERE ${safePk} = ?`, [
          chunk[0],
        ]);
      } else {
        const placeholders = chunk.map(() => '?').join(', ');
        await this.tx.execute(
          `DELETE FROM ${safeTable} WHERE ${safePk} IN (${placeholders})`,
          chunk,
        );
      }
    }

    await this.enqueueBatchOutboxAndEvents(
      tableName,
      unvisitedIds,
      'DELETE',
      null,
      timestamp,
      options.skipOutbox,
    );
  }

  private async applyMutation(
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    options: MutateOptions = {},
  ): Promise<void> {
    const pk = options.primaryKey ?? this.parent.getPrimaryKey();
    const timestamp = options.customTimestamp ?? Date.now();

    await TableManager.applyMutation(
      this.tx,
      tableName,
      rowId,
      operation,
      payload,
      pk,
      this.parent.localMutationOptions(timestamp),
    );

    if (!options.skipOutbox) {
      const outboxId = await this.parent.recordOutboxMutation(
        this.tx,
        tableName,
        rowId,
        operation,
        payload,
        timestamp,
      );
      if (outboxId) {
        this.queuedOutboxIds.push(outboxId);
      }
    }

    this.queuedTableEvents.push({
      tableName,
      event: {
        operation,
        rowId,
        payload,
        source: 'local',
      },
    });
  }

  async insert(
    tableName: string,
    rowIdOrPayload: string | Record<string, any>,
    payloadOrOptions?: Record<string, any> | MutateOptions,
    options?: MutateOptions,
  ): Promise<string> {
    let rowId: string;
    let payload: Record<string, any>;
    let opts: MutateOptions = {};

    if (typeof rowIdOrPayload === 'string') {
      rowId = rowIdOrPayload;
      payload = (payloadOrOptions as Record<string, any>) || {};
      opts = options || {};
    } else {
      payload = rowIdOrPayload || {};
      rowId = payload[this.parent.getPrimaryKey()] || generateUUID();
      opts = (payloadOrOptions as MutateOptions) || {};
    }

    await this.mutate(tableName, rowId, 'INSERT', payload, opts);
    return rowId;
  }

  async update(
    tableName: string,
    rowId: string,
    payload: Record<string, any>,
    options: MutateOptions = {},
  ): Promise<void> {
    await this.mutate(tableName, rowId, 'UPDATE', payload, options);
  }

  async updateMany(
    tableName: string,
    updates: Array<{ id: string; payload: Record<string, any> }>,
    options: MutateOptions = {},
  ): Promise<void> {
    for (const u of updates) {
      await this.update(tableName, u.id, u.payload, options);
    }
  }

  async delete(
    tableName: string,
    rowId: string,
    options: MutateOptions = {},
  ): Promise<void> {
    await this.mutate(tableName, rowId, 'DELETE', null, options);
  }

  async findById<T = Record<string, unknown>>(
    tableName: string,
    id: string,
    options?: { includeDeleted?: boolean; select?: string[] },
  ): Promise<T | null> {
    return executeFindById<T>(
      this.tx,
      tableName,
      id,
      this.parent.getPrimaryKey(),
      (t, r) => this.parent.hydrateRow<T>(t, r),
      options,
    );
  }

  async findByIds<T = Record<string, unknown>>(
    tableName: string,
    ids: string[],
    options?: { includeDeleted?: boolean; select?: string[] },
  ): Promise<T[]> {
    return executeFindByIds<T>(
      this.tx,
      tableName,
      ids,
      this.parent.getPrimaryKey(),
      (t, r) => this.parent.hydrateRow<T>(t, r),
      options,
    );
  }

  async findMany<T = Record<string, unknown>>(
    tableName: string,
    options?: QueryOptions,
  ): Promise<T[]> {
    const fnFallback = shouldUseClientSideQuery(options);
    if (!this.parent.db.supportsSqlPushdown || fnFallback) {
      if (fnFallback) {
        this.parent.syncWorker.logger.warn(
          `findMany('${tableName}') uses a function predicate; falling back to full-table load in JS memory.`,
        );
      }
      const rows = await this.from<T>(tableName).execute();
      return applyQueryOptions<T>(rows, options);
    }
    return this.from<T>(tableName).applyOptions(options).execute();
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: any[] = [],
  ): Promise<T[]> {
    return (await this.tx.execute(sql, params)) as T[];
  }

  from<T = Record<string, unknown>>(tableName: string): QueryBuilder<T> {
    return new QueryBuilder<T>(this, tableName);
  }

  get rawTx(): LocalTransaction {
    return this.tx;
  }
}

export class LocalFirstClient {
  public db: LocalDBAdapter;
  public remote: RemoteDBAdapter;
  public events: EventEmitter;
  public syncWorker: SyncWorker;
  public schemaManager: SchemaManager;
  public autoSchema: boolean;
  public coalesceOutbox: boolean;
  public tables: string[];
  public relationships: RelationshipDefinition[];
  public jsonColumns: Record<string, string[]>;
  /** Local column stamped on INSERT/UPDATE writes, or null when disabled. */
  public touchColumn: string | null;
  public readonly maintenance: DatabaseMaintenance;
  public readonly actions: ActionManager;
  public readonly keys: ApiKeyManager;
  public readonly kvStore: KVStoreManager;
  public readonly search: SearchManager;
  public readonly storage: BlobStorageManager;
  public readonly scheduler: JobScheduler;
  public readonly session: SessionManager;
  public readonly auth: LocalAuthEngine;
  public readonly shapes: SyncShapeManager;
  public readonly conflicts: ConflictQueueManager;
  public readonly audit: AuditManager;
  public readonly tabCoordinator: TabCoordinator | null;
  private primaryKey: string;
  private schemaMigrations: Array<{ version: number; up: string[] }>;
  private autoStart: boolean;
  private slowQueryThresholdMs?: number;
  private onSlowQuery?: (event: SlowQueryEvent) => void;
  private sqlCipherKey?: string;
  private auditConfig?: {
    tables?: Set<string>;
    getActor?: () => string | null;
  };
  private activePresenceChannels = new Set<PresenceChannel<any>>();
  private clientPeerId = generateUUID();
  private initialization?: Promise<void>;

  constructor(config: LocalFirstClientConfig) {
    this.db = config.local;
    this.remote = config.remote;
    this.events = new EventEmitter();
    this.primaryKey = config.primaryKey ?? 'id';
    this.autoSchema = config.autoSchema ?? false;
    this.coalesceOutbox = config.coalesceOutbox ?? true;
    this.tables = config.tables ?? [];
    this.relationships = config.relationships ?? [];
    for (const relationship of this.relationships) {
      if (
        !relationship.table ||
        !relationship.foreignKey ||
        !relationship.references
      ) {
        throw new TypeError(
          'Each relationship requires table, foreignKey, and references.',
        );
      }
      if (this.tables.length > 0) {
        for (const tableName of [relationship.table, relationship.references]) {
          if (!this.tables.includes(tableName)) {
            throw new TypeError(
              `Relationship table "${tableName}" must be included in config.tables.`,
            );
          }
        }
      }
      if (
        relationship.onDelete !== undefined &&
        !['cascade', 'restrict', 'setNull', 'noAction'].includes(
          relationship.onDelete,
        )
      ) {
        throw new TypeError(
          `Unsupported onDelete action: ${relationship.onDelete}`,
        );
      }
    }
    const relationshipKeys = new Set<string>();
    for (const relationship of this.relationships) {
      const key = `${relationship.references}\0${relationship.table}\0${relationship.foreignKey}`;
      if (relationshipKeys.has(key)) {
        throw new TypeError(
          `Duplicate relationship for ${relationship.table}.${relationship.foreignKey} referencing ${relationship.references}.`,
        );
      }
      relationshipKeys.add(key);
    }
    this.schemaMigrations = normalizeSchemaMigrations(
      config.schemaMigrations ?? [],
    );
    this.autoStart = config.autoStart ?? true;
    this.jsonColumns = config.jsonColumns ?? {};
    this.slowQueryThresholdMs = config.slowQueryThresholdMs;
    this.onSlowQuery = config.onSlowQuery;
    this.sqlCipherKey = config.sqlCipherKey;
    if (config.audit) {
      this.auditConfig =
        config.audit === true
          ? {}
          : {
              tables: config.audit.tables
                ? new Set(config.audit.tables)
                : undefined,
              getActor: config.audit.getActor,
            };
    }
    const touch = config.touchUpdatedAt ?? true;
    this.touchColumn =
      touch === false
        ? null
        : typeof touch === 'string'
          ? touch
          : ((this.remote as any)?.updatedAtColumn as string | undefined) ||
            'updated_at';
    this.schemaManager = new SchemaManager();
    this.maintenance = new DatabaseMaintenance(this.db, () => [
      ...this.tables,
      '_local_kv_store',
      '_local_blobs',
      '_local_scheduled_jobs',
      '_local_job_runs',
      '_local_api_keys',
      '_local_actions',
      '_local_sessions',
      '_local_users',
      '_local_user_tokens',
      '_sync_conflicts',
      '_audit_log',
    ]);

    const actionNetwork = config.actions?.network ?? config.network;
    this.keys = new ApiKeyManager(this.db, config.keys);
    this.kvStore = new KVStoreManager(this.db, this.events, config.kvStore);
    this.search = new SearchManager(
      this.db,
      this.events,
      (table, id) => this.findById(table, id),
      (table, ids, select) =>
        this.findByIds(
          table,
          ids,
          select && select.length > 0
            ? { select: Array.from(new Set([this.primaryKey, ...select])) }
            : undefined,
        ),
      this.primaryKey,
    );
    let storageUploader = config.storage?.uploader;
    if (!storageUploader && config.storage) {
      if (
        typeof (this.remote as any)?.createStorageUploader === 'function' &&
        config.storage.autoRemote !== false &&
        (config.storage.autoRemote || config.storage.bucket)
      ) {
        try {
          storageUploader = (this.remote as any).createStorageUploader(
            config.storage,
          );
        } catch {}
      }
    }

    this.storage = new BlobStorageManager(this.db, {
      network: config.network,
      ...config.storage,
      uploader: storageUploader,
    });
    this.scheduler = new JobScheduler(this.db, config.scheduler);
    this.session = new SessionManager(this.db, this.events, {
      network: config.network,
      ...config.session,
    });
    this.auth = new LocalAuthEngine(
      this.db,
      this.session,
      this.events,
      config.auth,
    );

    this.actions = new ActionManager(
      this.db,
      this.events,
      () => Promise.resolve(actionNetwork ? actionNetwork.isOnline() : true),
      {
        network: actionNetwork,
        ...config.actions,
      },
    );

    this.shapes = new SyncShapeManager(config.shapes);
    this.conflicts = new ConflictQueueManager(this.db);
    this.audit = new AuditManager(this.db);

    const resolvedConflictResolver:
      ConflictStrategy | ConflictResolver | undefined =
      config.conflictResolver === 'manual'
        ? createManualConflictResolver(this.conflicts)
        : typeof config.conflictResolver === 'object' &&
            config.conflictResolver !== null &&
            'strategy' in config.conflictResolver &&
            config.conflictResolver.strategy === 'manual'
          ? createManualConflictResolver(
              this.conflicts,
              config.conflictResolver.provisionalResolution,
            )
          : (config.conflictResolver as
              ConflictStrategy | ConflictResolver | undefined);

    const workerOptions: SyncWorkerOptions = {
      network: config.network,
      conflictResolver: resolvedConflictResolver,
      primaryKey: this.primaryKey,
      pushIntervalMs: config.pushIntervalMs,
      pullIntervalMs: config.pullIntervalMs,
      requestTimeoutMs: config.requestTimeoutMs,
      retry: config.retry,
      logger: config.logger,
      logLevel: config.logLevel,
      autoSchema: this.autoSchema,
      schemaManager: this.schemaManager,
      autoSync: this.autoStart,
      syncScope: config.syncScope,
      autoPauseOnBackground: config.autoPauseOnBackground,
      shapeManager: this.shapes,
    };

    this.syncWorker = new SyncWorker(
      this.db,
      this.remote,
      this.events,
      workerOptions,
    );

    if (config.shapes && config.shapes.length > 0) {
      let lastShapePruneAt = 0;
      const pruneIntervalMs = config.shapePruneIntervalMs ?? 10 * 60 * 1000;
      this.events.on('sync:pull', () => {
        const now = Date.now();
        if (now - lastShapePruneAt < pruneIntervalMs) return;
        lastShapePruneAt = now;
        void this.shapes.pruneAll(this, now).catch(() => {});
      });
    }

    const isBrowserWithBC =
      typeof (globalThis as any).window !== 'undefined' &&
      typeof (globalThis as any).BroadcastChannel === 'function';
    const multiTabEnabled =
      config.multiTab === false
        ? false
        : config.multiTab !== undefined
          ? true
          : isBrowserWithBC;

    this.tabCoordinator = multiTabEnabled
      ? new TabCoordinator(this, {
          tables: this.tables,
          ...(typeof config.multiTab === 'object' ? config.multiTab : {}),
        })
      : null;
  }

  /** Returns `true` if this instance is the active sync leader (always `true` when `multiTab` is disabled). */
  get isSyncLeader(): boolean {
    return this.tabCoordinator ? this.tabCoordinator.isLeader : true;
  }

  /**
   * Starts background syncing. When `multiTab` is enabled, coordinates leadership via `TabCoordinator`
   * so only one browser tab runs `syncWorker` while follower tabs stay live via BroadcastChannel.
   */
  startSync(): void {
    if (this.tabCoordinator) {
      this.tabCoordinator.start();
    } else {
      this.syncWorker.start();
    }
  }

  /**
   * Stops background syncing and resigns multi-tab leadership if active.
   */
  stopSync(): void {
    if (this.tabCoordinator) {
      this.tabCoordinator.stop();
    } else {
      this.syncWorker.stop();
    }
  }

  /**
   * Creates an ephemeral PresenceChannel scoped to `room` that is automatically
   * disposed when `client.close()` is called.
   */
  presence<TState = Record<string, unknown>>(
    room: string,
    options?: Omit<PresenceChannelOptions, 'room' | 'peerId'> & {
      peerId?: string;
    },
  ): PresenceChannel<TState> {
    const channel = new PresenceChannel<TState>({
      ...options,
      room,
      peerId: options?.peerId ?? this.clientPeerId,
    });
    this.activePresenceChannels.add(channel);
    return channel;
  }

  getPrimaryKey(): string {
    return this.primaryKey;
  }

  /**
   * Invokes a remote function, action, or RPC through the configured remote backend adapter.
   * Works seamlessly across Convex actions/mutations, Supabase Edge Functions/RPC, etc.
   */
  async call<T = unknown>(functionName: string, args: any = {}): Promise<T> {
    if (!this.remote || typeof this.remote.call !== 'function') {
      throw new Error(
        `The current remote adapter does not support remote function calls (call).`,
      );
    }
    return this.remote.call<T>(functionName, args);
  }

  /**
   * Executes a remote query through the configured remote backend adapter.
   */
  async queryRemote<T = unknown>(
    queryName: string,
    args: any = {},
  ): Promise<T> {
    if (!this.remote || typeof this.remote.queryRemote !== 'function') {
      throw new Error(
        `The current remote adapter does not support remote queries (queryRemote).`,
      );
    }
    return this.remote.queryRemote<T>(queryName, args);
  }

  /**
   * Cloud automation / scheduled cron job controls.
   */
  get automations() {
    return {
      list: async (): Promise<RemoteAutomationJob[]> => {
        if (this.remote && typeof this.remote.listAutomations === 'function') {
          return this.remote.listAutomations();
        }
        return [];
      },
      setEnabled: async (jobId: string, enabled: boolean): Promise<void> => {
        if (
          this.remote &&
          typeof this.remote.setAutomationEnabled === 'function'
        ) {
          return this.remote.setAutomationEnabled(jobId, enabled);
        }
        throw new Error('Remote adapter does not support remote automations.');
      },
    };
  }

  /**
   * Lists remote database backup archives from cloud storage.
   */
  async listBackups(): Promise<RemoteBackupArchive[]> {
    if (this.remote && typeof this.remote.listBackups === 'function') {
      return this.remote.listBackups();
    }
    return [];
  }

  /**
   * Retrieves a download URL for a file stored in the remote backend.
   */
  async getDownloadUrl(fileIdOrKey: string): Promise<string | null> {
    if (this.remote && typeof this.remote.getDownloadUrl === 'function') {
      return this.remote.getDownloadUrl(fileIdOrKey);
    }
    return null;
  }

  /**
   * Options for TableManager.applyMutation on locally-originated writes.
   * The touch value uses the mutation timestamp so it matches what remote
   * adapters (e.g. Supabase) write for the same operation on push.
   */
  localMutationOptions(timestamp: number) {
    return {
      autoSchema: this.autoSchema,
      schemaManager: this.schemaManager,
      touchColumn: this.touchColumn,
      touchValue: new Date(timestamp).toISOString(),
    };
  }

  /**
   * Automatically deserializes JSON string columns into JavaScript objects/arrays.
   */
  hydrateRow<T = Record<string, unknown>>(tableName: string, row: any): T {
    if (!row || typeof row !== 'object') return row;
    const cols = this.jsonColumns[tableName];
    if (cols && cols.length > 0) {
      let copy: Record<string, any> | null = null;
      for (const col of cols) {
        const raw = row[col];
        if (typeof raw === 'string') {
          const val = raw.trim();
          if (
            (val.startsWith('{') && val.endsWith('}')) ||
            (val.startsWith('[') && val.endsWith(']'))
          ) {
            try {
              const parsed = JSON.parse(val);
              const target = (copy ??= { ...row } as Record<string, any>);
              target[col] = parsed;
            } catch {
              // keep string if not valid JSON
            }
          }
        }
      }
      return (copy ?? row) as T;
    }
    return row as T;
  }

  /**
   * Writes a mutation to the outbox table, optionally coalescing with existing PENDING records for the same row.
   * Returns the affected outboxId, or undefined if an offline INSERT was deleted offline before pushing.
   */
  async recordOutboxMutation(
    tx: LocalTransaction,
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    timestamp: number,
    pendingOutboxMap?: Map<string, OutboxRecord>,
  ): Promise<string | undefined> {
    const pendingKey = tableName + ':' + rowId;
    if (this.coalesceOutbox) {
      const existing = pendingOutboxMap
        ? pendingOutboxMap.get(pendingKey)
        : await OutboxStore.findPendingByRow(tx, tableName, rowId);
      if (existing && existing.status === 'PENDING') {
        if (operation === 'DELETE') {
          if (existing.operation === 'INSERT') {
            await OutboxStore.deleteRecord(tx, existing.id);
            pendingOutboxMap?.delete(pendingKey);
            return undefined;
          }
          await OutboxStore.updateOperation(
            tx,
            existing.id,
            'DELETE',
            null,
            timestamp,
          );
          if (pendingOutboxMap) {
            existing.operation = 'DELETE';
            existing.payload = null;
            existing.timestamp = timestamp;
          }
          return existing.id;
        }
        if (operation === 'UPDATE') {
          const merged = { ...(existing.payload || {}), ...(payload || {}) };
          await OutboxStore.updatePayload(tx, existing.id, merged, timestamp);
          if (pendingOutboxMap) {
            existing.payload = merged;
            existing.timestamp = timestamp;
          }
          return existing.id;
        }
        if (operation === 'INSERT') {
          await OutboxStore.updateOperation(
            tx,
            existing.id,
            'INSERT',
            payload,
            timestamp,
          );
          if (pendingOutboxMap) {
            existing.operation = 'INSERT';
            existing.payload = payload;
            existing.timestamp = timestamp;
          }
          return existing.id;
        }
      }
    }
    const outboxId = generateUUID();
    await OutboxStore.insertRecord(tx, {
      id: outboxId,
      tableName,
      rowId,
      operation,
      payload,
      timestamp,
    });
    pendingOutboxMap?.set(pendingKey, {
      id: outboxId,
      tableName,
      rowId,
      operation,
      payload,
      timestamp,
      status: 'PENDING',
      retryCount: 0,
      lastError: null,
    });
    return outboxId;
  }

  /**
   * Initializes the client: creates sync_outbox schema, ensures autoSchema tables if enabled,
   * applies schema migrations, and optionally starts automatic sync. Concurrent/repeated calls
   * share initialization; failures can be retried. After stop(), explicitly start the worker.
   */
  async initialize(): Promise<void> {
    if (!this.initialization) {
      this.initialization = this.initializeStorage().catch((error) => {
        this.initialization = undefined;
        throw error;
      });
    }
    await this.initialization;
  }

  private async initializeStorage(): Promise<void> {
    if (this.sqlCipherKey) {
      await applySqlCipherKey(this.db, this.sqlCipherKey);
    }

    try {
      await this.db.execute('PRAGMA journal_mode = WAL;');
      await this.db.execute('PRAGMA synchronous = NORMAL;');
      await this.db.execute('PRAGMA busy_timeout = 5000;');
      await this.db.execute('PRAGMA cache_size = -64000;');
    } catch {
      // Ignored for drivers, mock DBs, or in-memory modes that do not support PRAGMAs
    }

    await OutboxStore.ensureSchema(this.db);
    await MetaStore.ensureSchema(this.db);
    await OutboxStore.resetStaleProcessing(this.db);
    await this.actions.initialize();
    await this.keys.initialize();
    await this.kvStore.initialize();
    await this.storage.initialize();
    await this.scheduler.initialize();
    await this.session.initialize();
    await this.auth.initialize();

    await this.applySchemaMigrations();

    if (this.autoSchema && this.tables.length > 0) {
      const existingTables = await this.schemaManager.warmKnownTables(this.db);
      const missingTables = this.tables.filter((t) => !existingTables.has(t));
      if (missingTables.length > 0) {
        await this.db.transaction(async (tx) => {
          for (const table of missingTables) {
            await this.schemaManager.ensureTable(tx, table, this.primaryKey);
          }
        });
      }
    }

    if (this.autoStart) this.startSync();
  }

  private async applySchemaMigrations(): Promise<void> {
    if (this.schemaMigrations.length === 0) return;

    await this.db.transaction(async (tx) => {
      await tx.execute(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at INTEGER NOT NULL
        );`,
      );
      const rows = await tx.execute(
        'SELECT version FROM schema_migrations ORDER BY version ASC',
      );
      const appliedVersions = rows.map((row) => Number(row.version));

      for (let index = 0; index < appliedVersions.length; index += 1) {
        if (appliedVersions[index] !== index + 1) {
          throw new Error(
            'The schema_migrations table contains a missing or invalid version.',
          );
        }
      }

      let currentVersion = appliedVersions.at(-1) ?? 0;
      if (currentVersion > this.schemaMigrations.length) {
        throw new Error(
          `Database schema version ${currentVersion} is newer than the latest available migration (${this.schemaMigrations.length}).`,
        );
      }

      for (const migration of this.schemaMigrations) {
        if (migration.version <= currentVersion) continue;

        for (const statement of migration.up) {
          await tx.execute(statement);
        }

        await tx.execute(
          'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
          [migration.version, Date.now()],
        );
        currentVersion = migration.version;
      }
    });
  }

  private shouldAudit(tableName: string): boolean {
    if (!this.auditConfig) return false;
    if (isInternalTable(tableName)) return false;
    return !this.auditConfig.tables || this.auditConfig.tables.has(tableName);
  }

  /**
   * Performs an atomic dual-write: mutates the local data table AND writes
   * to sync_outbox within the same database transaction.
   */
  async mutate(
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    options: MutateOptions = {},
  ): Promise<void> {
    const auditEnabled = !options.tx && this.shouldAudit(tableName);
    const beforeRow =
      auditEnabled && operation !== 'INSERT'
        ? await this.findById<Record<string, unknown>>(tableName, rowId).catch(
            () => null,
          )
        : null;

    if (operation === 'DELETE') {
      if (options.tx) {
        const queuedEvents: Array<{
          tableName: string;
          event: TableChangeEvent;
        }> = [];
        const queuedOutboxIds: string[] = [];
        const txClient = new TransactionalClient(
          this,
          options.tx,
          queuedEvents,
          queuedOutboxIds,
        );
        await txClient.delete(tableName, rowId, options);
        for (const item of queuedEvents) {
          this.events.emit(item.tableName, item.event);
        }
        if (queuedOutboxIds.length > 0) {
          this.events.emit('sync_outbox', {
            operation: 'INSERT',
            rowId: 'batch',
          });
          this.syncWorker.schedulePush(20);
        }
      } else {
        await this.transaction((tx) => tx.delete(tableName, rowId, options));
        if (auditEnabled) {
          await this.audit
            .record({
              tableName,
              rowId,
              operation: 'DELETE',
              before: beforeRow,
              after: null,
              actor: this.auditConfig?.getActor?.() ?? null,
            })
            .catch(() => {});
        }
      }
      return;
    }

    const pk = options.primaryKey ?? this.primaryKey;
    const timestamp = options.customTimestamp ?? Date.now();

    let affectedOutboxId: string | undefined;

    const executeInTransaction = async (tx: LocalTransaction) => {
      // 1. Mutate local table
      await TableManager.applyMutation(
        tx,
        tableName,
        rowId,
        operation,
        payload,
        pk,
        this.localMutationOptions(timestamp),
      );

      // 2. Insert into sync_outbox (if not skipped)
      if (!options.skipOutbox) {
        affectedOutboxId = await this.recordOutboxMutation(
          tx,
          tableName,
          rowId,
          operation,
          payload,
          timestamp,
        );
      }
    };

    if (options.tx) {
      await executeInTransaction(options.tx);
    } else {
      await this.db.transaction(executeInTransaction);
    }

    // 3. Emit reactive change events
    this.events.emit(tableName, {
      operation,
      rowId,
      payload,
      source: 'local',
    });

    if (auditEnabled) {
      const afterRow =
        operation === 'INSERT'
          ? (payload as Record<string, unknown> | null)
          : ({ ...(beforeRow || {}), ...(payload || {}) } as Record<
              string,
              unknown
            >);
      await this.audit
        .record({
          tableName,
          rowId,
          operation,
          before: beforeRow,
          after: afterRow,
          actor: this.auditConfig?.getActor?.() ?? null,
        })
        .catch(() => {});
    }

    if (!options.skipOutbox) {
      this.events.emit('sync_outbox', {
        operation: affectedOutboxId ? 'INSERT' : 'DELETE',
        rowId: affectedOutboxId || rowId,
      });
      // 4. Trigger immediate debounced push
      this.syncWorker.schedulePush(20);
    }
  }

  /**
   * Executes multiple mutations in a single atomic database transaction.
   * Inserts all corresponding outbox entries together and schedules a single push.
   */
  async batch(
    mutations: BatchMutation[],
    options: MutateOptions = {},
  ): Promise<string[]> {
    if (!mutations || mutations.length === 0) return [];

    const generatedIds: string[] = [];
    const queuedEvents: Array<{ tableName: string; event: TableChangeEvent }> =
      [];
    const queuedOutboxIds: string[] = [];
    const pendingOutboxOps: SyncOperation[] = [];
    let pendingOutboxMap: Map<string, OutboxRecord> | undefined;

    const executeInTx = async (tx: LocalTransaction) => {
      const txClient = new TransactionalClient(
        this,
        tx,
        queuedEvents,
        queuedOutboxIds,
      );
      if (this.coalesceOutbox && mutations.length > 1) {
        pendingOutboxMap = await OutboxStore.getActivePendingMap(tx);
      }
      for (const m of mutations) {
        const pk = m.primaryKey ?? options.primaryKey ?? this.primaryKey;
        const payload = m.payload ?? null;
        const rowId: string =
          m.rowId ||
          (payload && payload[pk] !== undefined && payload[pk] !== null
            ? String(payload[pk])
            : generateUUID());
        generatedIds.push(rowId);
        const timestamp =
          m.customTimestamp ?? options.customTimestamp ?? Date.now();
        const skipOutbox = m.skipOutbox ?? options.skipOutbox ?? false;

        if (m.operation === 'DELETE') {
          await txClient.delete(m.tableName, rowId, {
            primaryKey: pk,
            customTimestamp: timestamp,
            skipOutbox,
          });
          continue;
        }

        await TableManager.applyMutation(
          tx,
          m.tableName,
          rowId,
          m.operation,
          payload,
          pk,
          this.localMutationOptions(timestamp),
        );

        if (!skipOutbox) {
          if (this.coalesceOutbox && m.operation !== 'INSERT') {
            const outboxId = await this.recordOutboxMutation(
              tx,
              m.tableName,
              rowId,
              m.operation,
              payload,
              timestamp,
              pendingOutboxMap,
            );
            if (outboxId) {
              queuedOutboxIds.push(outboxId);
            }
          } else {
            const outboxId = generateUUID();
            pendingOutboxOps.push({
              id: outboxId,
              tableName: m.tableName,
              rowId,
              operation: m.operation,
              payload,
              timestamp,
            });
            queuedOutboxIds.push(outboxId);
          }
        }

        queuedEvents.push({
          tableName: m.tableName,
          event: {
            operation: m.operation,
            rowId,
            payload,
            source: 'local',
          },
        });
      }

      if (pendingOutboxOps.length > 0) {
        await OutboxStore.insertRecords(tx, pendingOutboxOps);
      }
    };

    if (options.tx) {
      await executeInTx(options.tx);
    } else {
      await this.db.transaction(executeInTx);
    }

    // Emit all buffered events after transaction commits
    for (const item of queuedEvents) {
      this.events.emit(item.tableName, item.event);
    }

    if (queuedOutboxIds.length > 0) {
      this.events.emit('sync_outbox', { operation: 'INSERT', rowId: 'batch' });
      this.syncWorker.schedulePush(20);
    }

    return generatedIds;
  }

  /**
   * Convenience helper to insert an array of records into a table atomically.
   * Uses multi-row SQL UPSERT chunking for high-throughput bulk ingestion.
   */
  async insertMany(
    tableName: string,
    records: Record<string, any>[],
    options: MutateOptions = {},
  ): Promise<string[]> {
    if (!records || records.length === 0) return [];
    if (records.length === 1) {
      const pk = options.primaryKey ?? this.primaryKey;
      const rowId = records[0][pk] || generateUUID();
      return await this.batch(
        [
          {
            tableName,
            rowId: String(rowId),
            operation: 'INSERT',
            payload: records[0],
            primaryKey: pk,
          },
        ],
        options,
      );
    }

    const pk = options.primaryKey ?? this.primaryKey;
    const timestamp = options.customTimestamp ?? Date.now();
    const skipOutbox = options.skipOutbox ?? false;
    const generatedIds: string[] = new Array(records.length);
    const bulkRows: Array<{ rowId: string; payload: Record<string, any> }> =
      new Array(records.length);
    const pendingOutboxOps: SyncOperation[] = [];
    const queuedEvents: TableChangeEvent[] = new Array(records.length);

    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      const rowId =
        record && record[pk] !== undefined && record[pk] !== null
          ? String(record[pk])
          : generateUUID();
      generatedIds[i] = rowId;
      bulkRows[i] = { rowId, payload: record };
      if (!skipOutbox) {
        pendingOutboxOps.push({
          id: generateUUID(),
          tableName,
          rowId,
          operation: 'INSERT',
          payload: record,
          timestamp,
        });
      }
      queuedEvents[i] = {
        operation: 'INSERT',
        rowId,
        payload: record,
        source: 'local',
      };
    }

    const executeInTx = async (tx: LocalTransaction) => {
      await TableManager.applyBulkInserts(tx, tableName, bulkRows, pk, {
        ...this.localMutationOptions(timestamp),
        supportsMultiRow: Boolean(this.db.supportsSqlPushdown),
      });
      if (pendingOutboxOps.length > 0) {
        await OutboxStore.insertRecords(tx, pendingOutboxOps);
      }
    };

    if (options.tx) {
      await executeInTx(options.tx);
    } else {
      await this.db.transaction(executeInTx);
    }

    for (let i = 0; i < queuedEvents.length; i++) {
      this.events.emit(tableName, queuedEvents[i]);
    }

    if (pendingOutboxOps.length > 0) {
      this.events.emit('sync_outbox', { operation: 'INSERT', rowId: 'batch' });
      this.syncWorker.schedulePush(20);
    }

    return generatedIds;
  }

  /**
   * Runs an arbitrary callback inside an atomic transaction with a scoped TransactionalClient.
   * If the callback resolves, all changes and outbox records commit and events are emitted.
   * If the callback throws, SQLite rolls back and no change events are emitted.
   */
  async transaction<T>(
    action: (txClient: TransactionalClient) => Promise<T>,
  ): Promise<T> {
    const queuedEvents: Array<{ tableName: string; event: TableChangeEvent }> =
      [];
    const queuedOutboxIds: string[] = [];

    const result = await this.db.transaction(async (tx) => {
      const txClient = new TransactionalClient(
        this,
        tx,
        queuedEvents,
        queuedOutboxIds,
      );
      return await action(txClient);
    });

    for (const item of queuedEvents) {
      this.events.emit(item.tableName, item.event);
    }

    if (queuedOutboxIds.length > 0) {
      this.events.emit('sync_outbox', { operation: 'INSERT', rowId: 'batch' });
      this.syncWorker.schedulePush(20);
    }

    return result;
  }

  /**
   * Convenience helper to insert a record into a table.
   * Auto-generates a UUID if rowId is omitted or passed inside payload.
   *
   * Example:
   * await client.insert('todos', { title: 'Buy milk' });
   * await client.insert('todos', 'custom-id', { title: 'Buy milk' });
   */
  async insert(
    tableName: string,
    rowIdOrPayload: string | Record<string, any>,
    payloadOrOptions?: Record<string, any> | MutateOptions,
    options?: MutateOptions,
  ): Promise<string> {
    let rowId: string;
    let payload: Record<string, any>;
    let opts: MutateOptions = {};

    if (typeof rowIdOrPayload === 'string') {
      rowId = rowIdOrPayload;
      payload = (payloadOrOptions as Record<string, any>) || {};
      opts = options || {};
    } else {
      payload = rowIdOrPayload || {};
      rowId = payload[this.primaryKey] || generateUUID();
      opts = (payloadOrOptions as MutateOptions) || {};
    }

    await this.mutate(tableName, rowId, 'INSERT', payload, opts);
    return rowId;
  }

  /**
   * Convenience helper to update an existing record by ID.
   *
   * Example:
   * await client.update('todos', 'todo-1', { completed: 1 });
   */
  async update(
    tableName: string,
    rowId: string,
    payload: Record<string, any>,
    options: MutateOptions = {},
  ): Promise<void> {
    await this.mutate(tableName, rowId, 'UPDATE', payload, options);
  }

  /**
   * Updates multiple records atomically in a single database transaction.
   * Emits reactive change events and queues outbox entries together.
   *
   * Example:
   * await client.updateMany('todos', [
   *   { id: 'todo-1', payload: { completed: 1 } },
   *   { id: 'todo-2', payload: { completed: 1 } },
   * ]);
   */
  async updateMany(
    tableName: string,
    updates: Array<{ id: string; payload: Record<string, any> }>,
    options: MutateOptions = {},
  ): Promise<void> {
    if (!updates || updates.length === 0) return;
    const mutations: BatchMutation[] = updates.map((u) => ({
      tableName,
      rowId: u.id,
      operation: 'UPDATE',
      payload: u.payload,
    }));
    await this.batch(mutations, options);
  }

  /**
   * Convenience helper to delete a record by ID.
   *
   * Example:
   * await client.delete('todos', 'todo-1');
   */
  async delete(
    tableName: string,
    rowId: string,
    options: MutateOptions = {},
  ): Promise<void> {
    await this.mutate(tableName, rowId, 'DELETE', null, options);
  }

  /**
   * Reads records from a local SQLite table without requiring manual SQL.
   * Supports where filtering with rich operators ($in, $gt, $contains, $or, etc.), order, limit, and offset.
   * Pushes simple equality where clauses down to SQLite for high performance, with memory fallback.
   * Gracefully returns [] if table or columns have not been populated yet on empty schemas.
   *
  /**
   * Executes a raw relational SQL query with parameters directly against SQLite.
   * Enables complex multi-table JOINs, GROUP BY aggregations (COUNT, SUM, AVG), CTEs, and window functions.
   */
  async query<T = Record<string, unknown>>(
    sql: string,
    params: any[] = [],
  ): Promise<T[]> {
    if (this.slowQueryThresholdMs === undefined && !this.onSlowQuery) {
      return (await this.db.execute(sql, params)) as T[];
    }
    const threshold = this.slowQueryThresholdMs ?? 0;
    const start =
      typeof performance !== 'undefined' &&
      typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const rows = (await this.db.execute(sql, params)) as T[];
    const durationMs =
      (typeof performance !== 'undefined' &&
      typeof performance.now === 'function'
        ? performance.now()
        : Date.now()) - start;
    if (durationMs >= threshold) {
      const event: SlowQueryEvent = {
        sql,
        paramsCount: params.length,
        durationMs: Math.round(durationMs * 100) / 100,
        rowCount: Array.isArray(rows) ? rows.length : 0,
        timestamp: Date.now(),
      };
      this.events.emit('query:slow', event);
      this.onSlowQuery?.(event);
    }
    return rows;
  }

  /**
   * Returns a fluent SQL QueryBuilder for the specified table.
   * Allows writing clean JavaScript method chains (select, join, leftJoin, where, orderBy, groupBy)
   * that automatically compile into optimized native SQLite queries.
   *
   * Example:
   * const activeRentals = await client
   *   .from('contracts')
   *   .join('houses', 'contracts.house_id', 'houses.id')
   *   .leftJoin('tenants', 'contracts.tenant_id', 'tenants.id')
   *   .where({ 'contracts.business_id': bizId, 'contracts.status': 'ACTIVE' })
   *   .select('contracts.id', 'contracts.rent_amount', 'houses.house_number', 'tenants.name')
   *   .execute();
   */
  from<T = Record<string, unknown>>(tableName: string): QueryBuilder<T> {
    return new QueryBuilder<T>(this, tableName);
  }

  /**
   * Executes a native SQLite COUNT(*) query and returns the count directly.
   */
  async count(
    tableName: string,
    options?: { where?: WhereFilter },
  ): Promise<number> {
    const qb = this.from(tableName);
    if (options?.where) qb.where(options.where);
    return qb.count();
  }

  /**
   * Executes a native SQLite SUM(column) query and returns the sum directly.
   */
  async sum(
    tableName: string,
    column: string,
    options?: { where?: WhereFilter },
  ): Promise<number> {
    const qb = this.from(tableName);
    if (options?.where) qb.where(options.where);
    return qb.sum(column);
  }

  /**
   * Executes a native SQLite AVG(column) query and returns the average directly.
   */
  async avg(
    tableName: string,
    column: string,
    options?: { where?: WhereFilter },
  ): Promise<number | null> {
    const qb = this.from(tableName);
    if (options?.where) qb.where(options.where);
    return qb.avg(column);
  }

  /**
   * Executes native multi-metric SQLite aggregation in a single query.
   *
   * Example:
   * const stats = await client.aggregate('receipts', {
   *   where: { business_id: bizId },
   *   count: true,
   *   sum: ['amount', 'refunded_amount'],
   *   avg: ['amount']
   * });
   */
  async aggregate(
    tableName: string,
    spec: AggregateSpec,
  ): Promise<AggregateResult> {
    const projections: string[] = [];
    if (spec.count) {
      projections.push('COUNT(*) AS "_count"');
    }
    if (spec.sum) {
      for (const col of spec.sum) {
        projections.push(
          `COALESCE(SUM("${col.replace(/"/g, '""')}"), 0) AS "sum_${col}"`,
        );
      }
    }
    if (spec.avg) {
      for (const col of spec.avg) {
        projections.push(`AVG("${col.replace(/"/g, '""')}") AS "avg_${col}"`);
      }
    }
    if (spec.min) {
      for (const col of spec.min) {
        projections.push(`MIN("${col.replace(/"/g, '""')}") AS "min_${col}"`);
      }
    }
    if (spec.max) {
      for (const col of spec.max) {
        projections.push(`MAX("${col.replace(/"/g, '""')}") AS "max_${col}"`);
      }
    }

    if (projections.length === 0) {
      return {};
    }

    const qb = this.from(tableName).select(...projections);
    if (spec.where) {
      qb.where(spec.where);
    }

    const rows = await qb.execute();
    const row = (rows[0] as any) || {};
    const result: AggregateResult = {};

    if (spec.count) {
      result.count =
        typeof row._count === 'number' ? row._count : Number(row._count) || 0;
    }
    if (spec.sum) {
      result.sum = {};
      for (const col of spec.sum) {
        const val = row[`sum_${col}`];
        result.sum[col] = typeof val === 'number' ? val : Number(val) || 0;
      }
    }
    if (spec.avg) {
      result.avg = {};
      for (const col of spec.avg) {
        const val = row[`avg_${col}`];
        result.avg[col] =
          val === null || val === undefined ? null : Number(val) || 0;
      }
    }
    if (spec.min) {
      result.min = {};
      for (const col of spec.min) {
        result.min[col] = row[`min_${col}`];
      }
    }
    if (spec.max) {
      result.max = {};
      for (const col of spec.max) {
        result.max[col] = row[`max_${col}`];
      }
    }

    return result;
  }

  async findMany<T = Record<string, unknown>>(
    tableName: string,
    options?: QueryOptions,
  ): Promise<T[]> {
    const fnFallback = shouldUseClientSideQuery(options);
    if (!this.db.supportsSqlPushdown || fnFallback) {
      if (fnFallback) {
        this.syncWorker.logger.warn(
          `findMany('${tableName}') uses a function predicate; falling back to full-table load in JS memory.`,
        );
      }
      const rows = await this.from<T>(tableName).execute();
      return applyQueryOptions<T>(rows, options);
    }
    return this.from<T>(tableName).applyOptions(options).execute();
  }

  /**
   * Returns true if client storage has successfully initialized.
   */
  get isReady(): boolean {
    return Boolean(this.initialization);
  }

  /**
   * Convenience export of tables to JSON.
   */
  async exportToJson(
    tables?: string[],
    options?: ExportJsonOptions,
  ): Promise<string> {
    return exportTablesToJson(this, tables, options);
  }

  /**
   * Convenience import of tables from JSON.
   */
  async importFromJson(
    jsonString: string,
    options?: ImportJsonOptions,
  ): Promise<ImportSummary> {
    return importTablesFromJson(this, jsonString, options);
  }

  /**
   * Convenience export of a table to RFC-4180 CSV.
   */
  async exportToCsv(
    tableName: string,
    options?: ExportCsvOptions,
  ): Promise<string> {
    return exportTableToCsv(this, tableName, options);
  }

  /**
   * Convenience import of RFC-4180 CSV into a table.
   */
  async importFromCsv(
    tableName: string,
    csvString: string,
    options?: ImportCsvOptions,
  ): Promise<{ rowCount: number }> {
    return importTableFromCsv(this, tableName, csvString, options);
  }

  /**
   * Finds a single record by primary key.
   *
   * Example:
   * const tenant = await client.findById('tenants', 'ten-1');
   */
  async findById<T = Record<string, unknown>>(
    tableName: string,
    id: string,
    options?: { includeDeleted?: boolean; select?: string[] },
  ): Promise<T | null> {
    return executeFindById<T>(
      this.db,
      tableName,
      id,
      this.primaryKey,
      (t, r) => this.hydrateRow<T>(t, r),
      options,
    );
  }

  async findByIds<T = Record<string, unknown>>(
    tableName: string,
    ids: string[],
    options?: { includeDeleted?: boolean; select?: string[] },
  ): Promise<T[]> {
    return executeFindByIds<T>(
      this.db,
      tableName,
      ids,
      this.primaryKey,
      (t, r) => this.hydrateRow<T>(t, r),
      options,
    );
  }

  /**
   * Tracks an existing mutation into sync_outbox without modifying the table.
   * Can accept an external transaction `options.tx` for custom atomic SQL workflows.
   */
  async trackMutation(
    tableName: string,
    rowId: string,
    operation: SyncOp,
    payload: Record<string, any> | null,
    options: MutateOptions = {},
  ): Promise<string> {
    const outboxId = generateUUID();
    const timestamp = options.customTimestamp ?? Date.now();

    const executeInsert = async (tx: LocalTransaction) => {
      await OutboxStore.insertRecord(tx, {
        id: outboxId,
        tableName,
        rowId,
        operation,
        payload,
        timestamp,
      });
    };

    if (options.tx) {
      await executeInsert(options.tx);
    } else {
      await this.db.transaction(executeInsert);
    }

    this.events.emit(tableName, {
      operation,
      rowId,
      payload,
      source: 'local',
    });
    this.events.emit('sync_outbox', { operation: 'INSERT', rowId: outboxId });

    this.syncWorker.schedulePush(20);

    return outboxId;
  }

  /**
   * Returns real-time telemetry metrics captured by the sync engine.
   */
  async getMetrics(): Promise<SyncMetrics> {
    return await this.syncWorker.getMetrics();
  }

  /**
   * Returns a single, redacted support-bundle snapshot for diagnosing stuck sync,
   * outbox backlog, conflicts, and checkpoints without exposing row payloads or secrets.
   */
  async getDiagnostics(): Promise<ClientDiagnosticsSnapshot> {
    const now = Date.now();
    const [metrics, counts, checkpoint, pendingConflicts, oldestRows] =
      await Promise.all([
        this.getMetrics(),
        OutboxStore.getCounts(this.db),
        MetaStore.getLastSyncedAt(this.db).catch(() => 0),
        this.conflicts.getPendingCount().catch(() => 0),
        this.db
          .execute(
            `SELECT MIN(timestamp) AS oldest FROM sync_outbox WHERE status IN ('PENDING', 'FAILED', 'PROCESSING')`,
          )
          .catch(() => []),
      ]);

    const rawOldest = oldestRows?.[0]?.oldest;
    const oldestTs =
      rawOldest !== null && rawOldest !== undefined ? Number(rawOldest) : NaN;
    const oldestPendingAgeMs =
      Number.isFinite(oldestTs) && oldestTs > 0
        ? Math.max(0, now - oldestTs)
        : null;

    return {
      generatedAt: new Date(now).toISOString(),
      isSyncLeader: this.isSyncLeader,
      multiTabEnabled: this.tabCoordinator !== null,
      tables: [...this.tables],
      checkpoint,
      outbox: {
        pending: counts.pending,
        processing: counts.processing,
        failed: counts.failed,
        total: counts.total,
        oldestPendingAgeMs,
      },
      pendingConflicts,
      metrics,
    };
  }

  /**
   * Fetches outbox records with optional status filtering and pagination.
   */
  async getOutboxRecords(options?: {
    status?: OutboxStatus;
    limit?: number;
    offset?: number;
  }): Promise<OutboxRecord[]> {
    return await OutboxStore.getAllRecords(this.db, options);
  }

  /**
   * Deletes outbox entries matching one or more filter clauses. Intended for
   * application cleanup of intentionally local-only or obsolete operations.
   */
  async deleteOutboxRecords(clauses: OutboxDeleteClause[]): Promise<void> {
    if (clauses.length === 0) return;
    await OutboxStore.deleteMatching(this.db, clauses);
    this.events.emit('sync_outbox', { operation: 'DELETE', rowId: 'filtered' });
  }

  /**
   * Re-queues failed outbox mutations for retry by resetting their status to PENDING.
   * Triggers an immediate sync push.
   */
  async retryFailedMutations(ids?: string[]): Promise<number> {
    const count = await OutboxStore.retryFailed(this.db, ids);
    if (count > 0) {
      this.events.emit('sync_outbox', { operation: 'UPDATE', rowId: 'retry' });
      this.syncWorker.schedulePush(0);
    }
    return count;
  }

  /**
   * Permanently clears failed mutations (removes poison-pill outbox records).
   */
  async clearFailedMutations(ids?: string[]): Promise<number> {
    const count = await OutboxStore.clearFailed(this.db, ids);
    if (count > 0) {
      this.events.emit('sync_outbox', { operation: 'DELETE', rowId: 'clear' });
    }
    return count;
  }

  /**
   * Edits the JSON payload of a queued or failed outbox mutation (useful for fixing poison-pill items before retry).
   */
  async editOutboxMutationPayload(
    id: string,
    payload: Record<string, any>,
  ): Promise<void> {
    await OutboxStore.updatePayload(this.db, id, payload, Date.now());
    this.events.emit('sync_outbox', { operation: 'UPDATE', rowId: id });
  }

  /**
   * Retrieves the persisted last_synced_at timestamp cursor (in ms).
   */
  async getLastSyncedAt(): Promise<number> {
    return await this.syncWorker.getLastPulledTimestamp();
  }

  /**
   * Resets the persistent sync cursor back to 0, forcing the next pull
   * to query all remote records.
   */
  async resetSyncCursor(): Promise<void> {
    await this.syncWorker.resetSyncCursor();
  }

  /**
   * Dynamically sets or updates the active sync scope.
   */
  setSyncScope(
    scope?:
      | Record<string, any>
      | (() => Record<string, any> | Promise<Record<string, any>>),
  ): void {
    this.syncWorker.setSyncScope(scope);
  }

  /**
   * Stops all active intervals, background sync loops, and network listeners.
   */
  stop(): void {
    this.stopSync();
    this.actions.stop();
    this.scheduler.stop();
  }

  /**
   * Stops background sync workers, cleans up remote listeners,
   * and closes the local database adapter connection (releasing native locks).
   */
  async close(): Promise<void> {
    this.stop();
    for (const channel of this.activePresenceChannels) {
      try {
        channel.dispose();
      } catch {}
    }
    this.activePresenceChannels.clear();
    await this.syncWorker.flush().catch(() => {});
    if (typeof (this.remote as any).destroy === 'function') {
      (this.remote as any).destroy();
    }
    if (typeof this.db.close === 'function') {
      await this.db.close();
    }
  }

  /**
   * Resets local state by stopping sync and deleting or dropping all managed tables,
   * clearing the sync_outbox and _sync_meta stores, and resetting the sync cursor.
   */
  async reset(
    options: { dropTables?: boolean; includeInternal?: boolean } = {},
  ): Promise<void> {
    this.stop();

    const internalTables = [
      '_local_kv_store',
      '_local_blobs',
      '_local_scheduled_jobs',
      '_local_job_runs',
      '_local_api_keys',
      '_local_actions',
    ];
    const tablesToReset = Array.from(
      new Set([
        ...this.tables,
        'sync_outbox',
        'sync_meta',
        ...(options.includeInternal ? internalTables : []),
      ]),
    );
    for (const table of tablesToReset) {
      try {
        if (options.dropTables) {
          await this.db.execute(`DROP TABLE IF EXISTS "${table}"`);
        } else {
          await this.db.execute(`DELETE FROM "${table}"`);
        }
      } catch {
        // Table may not exist yet; safe to ignore
      }
    }

    if (options.dropTables) {
      this.initialization = undefined;
      // Dropped tables must be re-created by autoSchema on next write.
      this.schemaManager.clearCache();
    }
    await this.resetSyncCursor();
    this.events.emit('reset', { dropTables: options.dropTables ?? false });
  }

  /**
   * Checks if a table name belongs to internal system, FTS, or engine tables.
   */
  isInternalTable(tableName: string): boolean {
    return isInternalTable(tableName);
  }

  /**
   * Returns list of database tables.
   * By default, internal tables (FTS shadow tables, local-lite engine tables) are excluded.
   * Pass `{ includeInternal: true }` to include internal tables.
   */
  async getTables(
    options: { includeInternal?: boolean } = {},
  ): Promise<string[]> {
    const includeInternal = options.includeInternal ?? false;
    const list = new Set(this.tables);
    if (includeInternal) {
      list.add('sync_outbox');
      list.add('sync_meta');
    }
    try {
      const rows = await this.db.execute(
        `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_%'`,
      );
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r.name && (includeInternal || !isInternalTable(r.name))) {
            list.add(r.name);
          }
        }
      }
    } catch {
      // Non-SQLite database adapter, fallback to configured tables
    }
    if (!includeInternal) {
      return Array.from(list).filter((name) => !isInternalTable(name));
    }
    return Array.from(list);
  }

  /**
   * Exports the entire local database state as a portable binary snapshot.
   * If the local adapter has a native export mechanism (e.g. serialize or export),
   * it uses that; otherwise, it exports an atomic JSON snapshot of all tables.
   */
  async exportDatabase(): Promise<Uint8Array> {
    await this.initialize();
    if (typeof (this.db as any).exportDatabase === 'function') {
      return (this.db as any).exportDatabase();
    }
    if (typeof (this.db as any).serialize === 'function') {
      return new Uint8Array((this.db as any).serialize());
    }
    if (typeof (this.db as any).export === 'function') {
      return new Uint8Array((this.db as any).export());
    }

    const tables = await this.getTables();
    const snapshot: Record<string, any[]> = {};
    for (const table of tables) {
      const safeTable = escapeIdentifier(table);
      try {
        const rows = await this.db.execute(`SELECT * FROM ${safeTable}`);
        snapshot[table] = rows || [];
      } catch {
        // Table may not exist yet
      }
    }

    const payload = JSON.stringify({
      format: 'local-lite-backup-v1',
      timestamp: Date.now(),
      tables: snapshot,
    });
    return new TextEncoder().encode(payload);
  }

  /**
   * Imports database state from a backup snapshot.
   */
  async importDatabase(data: Uint8Array): Promise<void> {
    if (!data || data.length === 0) {
      throw new Error('Cannot restore an empty database snapshot.');
    }

    await this.initialize();

    if (typeof (this.db as any).importDatabase === 'function') {
      await (this.db as any).importDatabase(data);
      this.schemaManager.clearCache();
      this.events.emit('reset', { dropTables: false });
      return;
    }

    // Check if data is SQLite format (magic header: "SQLite format 3\0")
    const isSqlite =
      data.length > 16 &&
      data[0] === 0x53 &&
      data[1] === 0x51 &&
      data[2] === 0x4c &&
      data[3] === 0x69 &&
      data[4] === 0x74 &&
      data[5] === 0x65 &&
      data[6] === 0x20 &&
      data[7] === 0x66 &&
      data[8] === 0x6f &&
      data[9] === 0x72 &&
      data[10] === 0x6d &&
      data[11] === 0x61 &&
      data[12] === 0x74 &&
      data[13] === 0x20 &&
      data[14] === 0x33 &&
      data[15] === 0x00;

    if (isSqlite) {
      if (typeof (this.db as any).load === 'function') {
        await (this.db as any).load(data);
        this.schemaManager.clearCache();
        this.events.emit('reset', { dropTables: false });
        return;
      }
      throw new Error(
        'Direct SQLite binary snapshot import requires an adapter with native import/load support (e.g. sql.js).',
      );
    }

    // Parse portable JSON backup snapshot
    try {
      const text = new TextDecoder().decode(data);
      const parsed = JSON.parse(text);
      if (parsed.tables && typeof parsed.tables === 'object') {
        await this.db.transaction(async (tx) => {
          for (const [table, rows] of Object.entries(parsed.tables)) {
            const safeTable = escapeIdentifier(table);
            if (Array.isArray(rows) && rows.length > 0) {
              for (const row of rows) {
                if (row && typeof row === 'object') {
                  await this.schemaManager.ensureColumns(
                    tx,
                    table,
                    row,
                    this.primaryKey,
                  );
                }
              }
              await tx.execute(`DELETE FROM ${safeTable}`);
              for (const row of rows) {
                const cols = Object.keys(row);
                const safeCols = cols.map(escapeIdentifier).join(', ');
                const placeholders = cols.map(() => '?').join(', ');
                const values = cols.map((c) => {
                  const val = row[c];
                  return val !== null && typeof val === 'object'
                    ? JSON.stringify(val)
                    : val;
                });
                await tx.execute(
                  `INSERT INTO ${safeTable} (${safeCols}) VALUES (${placeholders})`,
                  values,
                );
              }
            } else {
              try {
                await tx.execute(`DELETE FROM ${safeTable}`);
              } catch {}
            }
          }
        });
        this.schemaManager.clearCache();
        this.events.emit('reset', { dropTables: false });
        return;
      }
    } catch (err: any) {
      throw new Error(
        `Failed to import backup snapshot: ${err?.message || err}`,
      );
    }
  }

  /**
   * Creates a backup directly from this client to the given cloud or local storage.
   */
  async backup(
    storage: BackupStorage,
    options?: BackupDatabaseOptions & Partial<EncryptedBackupOptions>,
  ): Promise<string> {
    return backupDatabase(this, storage, options);
  }

  /**
   * Restores this client's database from a backup in cloud or local storage.
   */
  async restore(
    storage: BackupStorage,
    fileNameOrId: string,
    options?: Partial<RestoreEncryptedBackupOptions>,
  ): Promise<void> {
    return restoreDatabase(this, storage, fileNameOrId, options);
  }
}

import { DBExecutable } from '../core/schema-manager.js';
import { EventEmitter } from '../reactive/event-emitter.js';
import { decryptBackupData, encryptBackupData } from '../backups/encryption.js';
import { base64Decode, base64UrlEncode } from '../utils/crypto.js';
import { deleteAndCount, parseJsonSafe } from '../utils/sql.js';

export interface KVStoreSetOptions {
  /** Time-to-live in milliseconds from current time. */
  ttlMs?: number;
  /** Explicit Unix timestamp in milliseconds when this key expires. */
  expiresAt?: number;
}

export interface KVStoreSetSecretOptions extends KVStoreSetOptions {
  /** Passphrase used to encrypt the value using AES-256-GCM. */
  passphrase: string;
}

export interface KVStoreRecord<T = unknown> {
  key: string;
  value: T;
  type: 'string' | 'number' | 'boolean' | 'json' | 'encrypted';
  createdAt: number;
  updatedAt: number;
  expiresAt?: number | null;
}

export interface KVStoreOptions {
  tableName?: string;
}

export const DEFAULT_KV_STORE_TABLE = '_local_kv_store';

const KV_COLUMNS = 'key, value, type, created_at, updated_at, expires_at';

export function mapKVStoreRow(r: any): KVStoreRecord {
  let val = r.value;
  const type = r.type;

  if (type === 'number') {
    val = Number(val);
  } else if (type === 'boolean') {
    val = val === 'true' || val === '1' || val === 1;
  } else if (type === 'json') {
    val = parseJsonSafe(val, val);
  }

  return {
    key: r.key,
    value: val,
    type: r.type,
    createdAt: Number(r.created_at || 0),
    updatedAt: Number(r.updated_at || 0),
    expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
  };
}

export class KVStore {
  static async ensureSchema(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
  ): Promise<void> {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${tableName} (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        type TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER
      );`,
    );

    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_expires ON ${tableName} (expires_at);`,
    );
  }

  static async set(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
    key: string,
    valueStr: string,
    type: string,
    now: number,
    expiresAt: number | null,
  ): Promise<void> {
    await db.execute(
      `INSERT INTO ${tableName} (key, value, type, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         type = excluded.type,
         updated_at = excluded.updated_at,
         expires_at = excluded.expires_at;`,
      [key, valueStr, type, now, now, expiresAt],
    );
  }

  static async get(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
    key: string,
  ): Promise<KVStoreRecord | null> {
    const rows = await db.execute(
      `SELECT ${KV_COLUMNS} FROM ${tableName} WHERE key = ? LIMIT 1;`,
      [key],
    );
    if (!rows || rows.length === 0) return null;
    return mapKVStoreRow(rows[0]);
  }

  static async delete(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
    key: string,
  ): Promise<boolean> {
    await db.execute(`DELETE FROM ${tableName} WHERE key = ?;`, [key]);
    return true;
  }

  static async listKeys(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
    prefix?: string,
  ): Promise<string[]> {
    const rows = prefix
      ? await db.execute(
          `SELECT key, expires_at FROM ${tableName} WHERE key LIKE ? ORDER BY key ASC;`,
          [`${prefix}%`],
        )
      : await db.execute(
          `SELECT key, expires_at FROM ${tableName} ORDER BY key ASC;`,
        );

    const now = Date.now();
    return (rows || [])
      .filter((r) => r.expires_at == null || Number(r.expires_at) > now)
      .map((r) => r.key);
  }

  static async clear(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
  ): Promise<void> {
    await db.execute(`DELETE FROM ${tableName};`);
  }

  static async pruneExpired(
    db: DBExecutable,
    tableName: string = DEFAULT_KV_STORE_TABLE,
  ): Promise<number> {
    const now = Date.now();
    return deleteAndCount(
      db,
      `DELETE FROM ${tableName} WHERE expires_at IS NOT NULL AND expires_at <= ?;`,
      [now],
    );
  }
}

export class KVStoreManager {
  private tableName: string;
  private events?: EventEmitter;

  constructor(
    private db: DBExecutable,
    eventsOrOptions?: EventEmitter | KVStoreOptions,
    options?: KVStoreOptions,
  ) {
    let opts: KVStoreOptions = {};
    if (
      eventsOrOptions &&
      typeof (eventsOrOptions as any).emit === 'function'
    ) {
      this.events = eventsOrOptions as EventEmitter;
      opts = options || {};
    } else if (eventsOrOptions) {
      opts = eventsOrOptions as KVStoreOptions;
    }
    this.tableName = opts.tableName ?? DEFAULT_KV_STORE_TABLE;
  }

  async initialize(): Promise<void> {
    await KVStore.ensureSchema(this.db, this.tableName);
  }

  /** Sets a value in the key-value store with optional TTL and emits a reactive event. */
  async set(
    key: string,
    value: any,
    options: KVStoreSetOptions = {},
  ): Promise<void> {
    const now = Date.now();
    const expiresAt =
      options.expiresAt !== undefined
        ? options.expiresAt
        : options.ttlMs !== undefined
          ? now + options.ttlMs
          : null;

    let type: string;
    let valueStr: string;

    if (typeof value === 'string') {
      type = 'string';
      valueStr = value;
    } else if (typeof value === 'number') {
      type = 'number';
      valueStr = String(value);
    } else if (typeof value === 'boolean') {
      type = 'boolean';
      valueStr = value ? '1' : '0';
    } else {
      type = 'json';
      valueStr = JSON.stringify(value ?? null);
    }

    await KVStore.set(
      this.db,
      this.tableName,
      key,
      valueStr,
      type,
      now,
      expiresAt,
    );
    this.events?.emit(this.tableName, { operation: 'SET', key, value });
  }

  private async getActiveRecord(key: string): Promise<KVStoreRecord | null> {
    const record = await KVStore.get(this.db, this.tableName, key);
    if (!record) return null;
    if (record.expiresAt && record.expiresAt <= Date.now()) {
      KVStore.delete(this.db, this.tableName, key).catch(() => {});
      return null;
    }
    return record;
  }

  /** Retrieves the value for a key, returning `defaultValue` if not found or expired. */
  async get<T = unknown>(
    key: string,
    defaultValue?: T,
  ): Promise<T | undefined> {
    const record = await this.getActiveRecord(key);
    return record ? (record.value as T) : defaultValue;
  }

  /** Retrieves the full KVStoreRecord metadata for a key. */
  async getRecord(key: string): Promise<KVStoreRecord | null> {
    return this.getActiveRecord(key);
  }

  /** Checks whether a non-expired key exists in the store. */
  async has(key: string): Promise<boolean> {
    const val = await this.get(key);
    return val !== undefined;
  }

  /** Removes a key from the store and emits a reactive event. */
  async delete(key: string): Promise<void> {
    await KVStore.delete(this.db, this.tableName, key);
    this.events?.emit(this.tableName, { operation: 'DELETE', key });
  }

  /** Lists all non-expired keys, optionally filtered by a prefix. */
  async keys(prefix?: string): Promise<string[]> {
    return KVStore.listKeys(this.db, this.tableName, prefix);
  }

  /** Clears all stored key-value pairs. */
  async clear(): Promise<void> {
    await KVStore.clear(this.db, this.tableName);
    this.events?.emit(this.tableName, { operation: 'CLEAR' });
  }

  /** Stores an encrypted secret using AES-256-GCM + PBKDF2 passphrase encryption. */
  async setSecret(
    key: string,
    secretValue: any,
    options: KVStoreSetSecretOptions,
  ): Promise<void> {
    if (!options.passphrase) {
      throw new Error('Passphrase is required to store encrypted secret.');
    }

    const strValue =
      typeof secretValue === 'string'
        ? secretValue
        : JSON.stringify(secretValue);
    const encryptedBytes = await encryptBackupData(
      new TextEncoder().encode(strValue),
      options.passphrase,
    );
    const encryptedBase64 = base64UrlEncode(encryptedBytes);

    const now = Date.now();
    const expiresAt =
      options.expiresAt !== undefined
        ? options.expiresAt
        : options.ttlMs !== undefined
          ? now + options.ttlMs
          : null;

    await KVStore.set(
      this.db,
      this.tableName,
      key,
      encryptedBase64,
      'encrypted',
      now,
      expiresAt,
    );
    this.events?.emit(this.tableName, { operation: 'SET_SECRET', key });
  }

  /** Decrypts and retrieves a stored secret. */
  async getSecret<T = unknown>(
    key: string,
    passphrase: string,
    defaultValue?: T,
  ): Promise<T | undefined> {
    const record = await this.getActiveRecord(key);
    if (!record) return defaultValue;
    if (record.type !== 'encrypted') return record.value as T;

    const encryptedBytes = base64Decode(String(record.value));
    const decryptedBytes = await decryptBackupData(encryptedBytes, passphrase);
    const text = new TextDecoder().decode(decryptedBytes);
    return parseJsonSafe<T>(text, text as any);
  }

  /** Purges all expired keys immediately. */
  async pruneExpired(): Promise<number> {
    return KVStore.pruneExpired(this.db, this.tableName);
  }
}

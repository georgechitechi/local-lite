import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { LocalDBAdapter } from '../adapters/local/index.js';
import { DBExecutable } from '../core/schema-manager.js';
import { getRandomBytes, timingSafeEqual } from '../utils/crypto.js';
import { deleteAndCount, parseJsonSafe } from '../utils/sql.js';
import { generateUUID } from '../utils/uuid.js';
import {
  createSignedToken,
  renewSignedToken,
  verifySignedToken,
  type CreateSignedTokenOptions,
  type RenewSignedTokenOptions,
  type VerifySignedTokenResult,
} from './signed-token.js';

export * from './signed-token.js';
export { getRandomBytes, timingSafeEqual };

export interface GenerateApiKeyOptions {
  prefix?: string;
  byteLength?: number;
  withChecksum?: boolean;
  name?: string;
  metadata?: Record<string, any>;
  expiresInMs?: number;
  expiresAt?: number;
}

export interface GeneratedApiKey {
  key: string;
  keyHash: string;
  prefix: string;
  display: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  display: string;
  keyHash: string;
  metadata?: Record<string, any>;
  createdAt: number;
  expiresAt?: number | null;
  lastUsedAt?: number | null;
  revoked: boolean;
  revokedAt?: number | null;
}

export type KeyVerificationStatus =
  'VALID' | 'INVALID' | 'EXPIRED' | 'REVOKED' | 'MALFORMED';

export interface VerifyStoredKeyResult {
  valid: boolean;
  status: KeyVerificationStatus;
  record?: ApiKeyRecord;
  error?: string;
}

export interface ApiKeyManagerOptions {
  tableName?: string;
}

const BASE62_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function bytesToBase62(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i++) {
    result += BASE62_ALPHABET[bytes[i] % 62];
  }
  return result;
}

export function calculateKeyChecksum(content: string): string {
  return bytesToHex(sha256(utf8ToBytes(content)).slice(0, 4));
}

export function hashApiKey(key: string): string {
  return bytesToHex(sha256(utf8ToBytes(key.trim())));
}

export function generateApiKey(
  options: GenerateApiKeyOptions = {},
): GeneratedApiKey {
  const prefix = (options.prefix || 'key')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  const entropy = bytesToBase62(getRandomBytes(options.byteLength ?? 24));
  const key =
    options.withChecksum !== false
      ? `${prefix}_${entropy}_${calculateKeyChecksum(`${prefix}_${entropy}`)}`
      : `${prefix}_${entropy}`;

  return {
    key,
    keyHash: hashApiKey(key),
    prefix,
    display: `${prefix}_...${key.slice(-6)}`,
  };
}

export function verifyApiKeyFormat(
  key: string,
  expectedPrefix?: string,
): boolean {
  if (!key || typeof key !== 'string') return false;
  const parts = key.trim().split('_');
  if (parts.length < 2) return false;
  if (expectedPrefix && parts[0] !== expectedPrefix) return false;

  if (parts.length >= 3) {
    const checksum = parts[parts.length - 1];
    const content = parts.slice(0, parts.length - 1).join('_');
    return timingSafeEqual(checksum, calculateKeyChecksum(content));
  }
  return true;
}

export function verifyApiKey(
  rawKey: string,
  storedHash: string,
  expectedPrefix?: string,
): boolean {
  if (!verifyApiKeyFormat(rawKey, expectedPrefix)) return false;
  return timingSafeEqual(hashApiKey(rawKey), storedHash);
}

export const DEFAULT_KEYS_TABLE = '_local_api_keys';

const KEY_COLUMNS =
  'id, name, prefix, display, key_hash, metadata, created_at, expires_at, last_used_at, revoked, revoked_at';

export function mapKeyRow(r: any): ApiKeyRecord {
  return {
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    display: r.display,
    keyHash: r.key_hash,
    metadata: parseJsonSafe<Record<string, any> | undefined>(
      r.metadata,
      undefined,
    ),
    createdAt: Number(r.created_at || 0),
    expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
    lastUsedAt: r.last_used_at != null ? Number(r.last_used_at) : null,
    revoked: Boolean(Number(r.revoked || 0)),
    revokedAt: r.revoked_at != null ? Number(r.revoked_at) : null,
  };
}

export class KeyStore {
  static async ensureSchema(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
  ): Promise<void> {
    await db.execute(
      `CREATE TABLE IF NOT EXISTS ${tableName} (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        display TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        metadata TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        last_used_at INTEGER,
        revoked INTEGER NOT NULL DEFAULT 0,
        revoked_at INTEGER
      );`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_hash ON ${tableName} (key_hash);`,
    );
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_${tableName}_revoked ON ${tableName} (revoked, expires_at);`,
    );
  }

  static async insertRecord(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    record: ApiKeyRecord,
  ): Promise<void> {
    await db.execute(
      `INSERT INTO ${tableName} (
        id, name, prefix, display, key_hash, metadata, created_at, expires_at, last_used_at, revoked, revoked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        record.id,
        record.name,
        record.prefix,
        record.display,
        record.keyHash,
        record.metadata ? JSON.stringify(record.metadata) : null,
        record.createdAt,
        record.expiresAt ?? null,
        record.lastUsedAt ?? null,
        record.revoked ? 1 : 0,
        record.revokedAt ?? null,
      ],
    );
  }

  static async findByHash(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    hash: string,
  ): Promise<ApiKeyRecord | null> {
    const rows = await db.execute(
      `SELECT ${KEY_COLUMNS} FROM ${tableName} WHERE key_hash = ? LIMIT 1;`,
      [hash],
    );
    return rows && rows.length > 0 ? mapKeyRow(rows[0]) : null;
  }

  static async findById(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    id: string,
  ): Promise<ApiKeyRecord | null> {
    const rows = await db.execute(
      `SELECT ${KEY_COLUMNS} FROM ${tableName} WHERE id = ? LIMIT 1;`,
      [id],
    );
    return rows && rows.length > 0 ? mapKeyRow(rows[0]) : null;
  }

  static async updateLastUsed(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    id: string,
    timestamp: number,
  ): Promise<void> {
    await db.execute(`UPDATE ${tableName} SET last_used_at = ? WHERE id = ?;`, [
      timestamp,
      id,
    ]);
  }

  static async revoke(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    id: string,
  ): Promise<boolean> {
    await db.execute(
      `UPDATE ${tableName} SET revoked = 1, revoked_at = ? WHERE id = ? AND revoked = 0;`,
      [Date.now(), id],
    );
    const rows = await db.execute(
      `SELECT revoked FROM ${tableName} WHERE id = ? LIMIT 1;`,
      [id],
    );
    return Boolean(Number(rows?.[0]?.revoked || 0));
  }

  static async list(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    filter: { revoked?: boolean; prefix?: string } = {},
  ): Promise<ApiKeyRecord[]> {
    const conditions: string[] = [];
    const params: any[] = [];
    if (filter.revoked !== undefined) {
      conditions.push('revoked = ?');
      params.push(filter.revoked ? 1 : 0);
    }
    if (filter.prefix !== undefined) {
      conditions.push('prefix = ?');
      params.push(filter.prefix);
    }
    const whereClause =
      conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    const rows = await db.execute(
      `SELECT ${KEY_COLUMNS} FROM ${tableName}${whereClause} ORDER BY created_at DESC;`,
      params,
    );
    return (rows || []).map(mapKeyRow);
  }

  static async prune(
    db: DBExecutable,
    tableName: string = DEFAULT_KEYS_TABLE,
    options: { revokedOlderThanMs?: number; expiredOlderThanMs?: number } = {},
  ): Promise<number> {
    const now = Date.now();
    let deleted = 0;
    if (options.revokedOlderThanMs !== undefined) {
      deleted += await deleteAndCount(
        db,
        `DELETE FROM ${tableName} WHERE revoked = 1 AND revoked_at IS NOT NULL AND revoked_at <= ?;`,
        [now - options.revokedOlderThanMs],
      );
    }
    if (options.expiredOlderThanMs !== undefined) {
      deleted += await deleteAndCount(
        db,
        `DELETE FROM ${tableName} WHERE expires_at IS NOT NULL AND expires_at <= ?;`,
        [now - options.expiredOlderThanMs],
      );
    }
    return deleted;
  }
}

export class ApiKeyManager {
  private db: LocalDBAdapter;
  private tableName: string;

  constructor(db: LocalDBAdapter, options: ApiKeyManagerOptions = {}) {
    this.db = db;
    this.tableName = options.tableName || DEFAULT_KEYS_TABLE;
  }

  async initialize(): Promise<void> {
    await KeyStore.ensureSchema(this.db, this.tableName);
  }

  async create(
    options: GenerateApiKeyOptions = {},
  ): Promise<{ key: string; record: ApiKeyRecord }> {
    const generated = generateApiKey(options);
    const now = Date.now();
    const expiresAt =
      options.expiresAt !== undefined
        ? options.expiresAt
        : options.expiresInMs !== undefined
          ? now + options.expiresInMs
          : null;

    const record: ApiKeyRecord = {
      id: generateUUID(),
      name: options.name || `${generated.prefix} key`,
      prefix: generated.prefix,
      display: generated.display,
      keyHash: generated.keyHash,
      metadata: options.metadata,
      createdAt: now,
      expiresAt,
      lastUsedAt: null,
      revoked: false,
      revokedAt: null,
    };

    await KeyStore.insertRecord(this.db, this.tableName, record);
    return { key: generated.key, record };
  }

  async verify(
    rawKey: string,
    options: { updateLastUsed?: boolean; expectedPrefix?: string } = {},
  ): Promise<VerifyStoredKeyResult> {
    if (!rawKey || typeof rawKey !== 'string') {
      return {
        valid: false,
        status: 'MALFORMED',
        error: 'API key is missing or not a string',
      };
    }
    if (!verifyApiKeyFormat(rawKey, options.expectedPrefix)) {
      return {
        valid: false,
        status: 'MALFORMED',
        error: 'Invalid API key format or checksum',
      };
    }

    const record = await KeyStore.findByHash(
      this.db,
      this.tableName,
      hashApiKey(rawKey),
    );
    if (!record) {
      return { valid: false, status: 'INVALID', error: 'API key not found' };
    }
    if (record.revoked) {
      return {
        valid: false,
        status: 'REVOKED',
        record,
        error: 'API key has been revoked',
      };
    }
    if (record.expiresAt && record.expiresAt <= Date.now()) {
      return {
        valid: false,
        status: 'EXPIRED',
        record,
        error: 'API key has expired',
      };
    }

    if (options.updateLastUsed !== false) {
      const now = Date.now();
      record.lastUsedAt = now;
      KeyStore.updateLastUsed(this.db, this.tableName, record.id, now).catch(
        () => {},
      );
    }

    return { valid: true, status: 'VALID', record };
  }

  async revoke(id: string): Promise<boolean> {
    return KeyStore.revoke(this.db, this.tableName, id);
  }

  async list(filter?: {
    revoked?: boolean;
    prefix?: string;
  }): Promise<ApiKeyRecord[]> {
    return KeyStore.list(this.db, this.tableName, filter);
  }

  async prune(options?: {
    revokedOlderThanMs?: number;
    expiredOlderThanMs?: number;
  }): Promise<number> {
    return KeyStore.prune(this.db, this.tableName, options);
  }

  createSignedToken<T = Record<string, any>>(
    options: CreateSignedTokenOptions<T>,
  ): string {
    return createSignedToken<T>(options);
  }

  verifySignedToken<T = Record<string, any>>(
    token: string,
    secret: string,
    options?: { clockSkewSeconds?: number },
  ): VerifySignedTokenResult<T> {
    return verifySignedToken<T>(token, secret, options);
  }

  renewSignedToken<T = Record<string, any>>(
    token: string,
    secret: string,
    options?: RenewSignedTokenOptions,
  ): string {
    return renewSignedToken<T>(token, secret, options);
  }
}

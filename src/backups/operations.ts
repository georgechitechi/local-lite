import {
  type EncryptedBackupOptions,
  type RestoreEncryptedBackupOptions,
  createEncryptedDatabaseBackup,
  restoreEncryptedDatabaseBackup,
  isEncryptedBackup,
} from './encryption.js';
import type { CloudBackupFile } from './cloud-storage.js';

export type BackupAccessTokenProvider = () => Promise<string>;

export interface BackupDatabase {
  exportDatabase(): Promise<Uint8Array>;
  importDatabase(data: Uint8Array): Promise<void>;
}

export interface BackupStorage {
  save(fileName: string, data: Uint8Array): Promise<void>;
  read(fileName: string): Promise<Uint8Array>;
  list?(): Promise<CloudBackupFile[]>;
  delete?(fileName: string): Promise<void>;
}

export interface CloudBackupClient extends BackupStorage {
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  isConnected(): Promise<boolean>;
  list(): Promise<CloudBackupFile[]>;
  delete(fileIdOrName: string): Promise<void>;
  onStatusChange?(listener: (connected: boolean) => void): () => void;
  backup(
    database: ResolvableBackupDatabase,
    options?: BackupDatabaseOptions & Partial<EncryptedBackupOptions>,
  ): Promise<string>;
  restore(
    database: ResolvableBackupDatabase,
    fileNameOrId: string,
    options?: Partial<RestoreEncryptedBackupOptions>,
  ): Promise<void>;
}

export interface BackupDatabaseOptions {
  fileName?: string;
  /** If true, triggers an immediate sync push before creating the backup.
   * Only available when database is a LocalFirstClient instance. */
  forceSync?: boolean;
}

export type ResolvableBackupDatabase =
  | BackupDatabase
  | {
      exportDatabase(): Promise<Uint8Array>;
      importDatabase(data: Uint8Array): Promise<void>;
    }
  | {
      db: any;
      exportDatabase?(): Promise<Uint8Array>;
      importDatabase?(data: Uint8Array): Promise<void>;
    };

export function resolveBackupDatabase(target: any): BackupDatabase {
  if (!target) {
    throw new Error(
      'A valid database or LocalFirstClient is required for backup.',
    );
  }

  if (
    typeof target.exportDatabase === 'function' &&
    typeof target.importDatabase === 'function'
  ) {
    return target as BackupDatabase;
  }

  if (
    target.db &&
    typeof target.db.exportDatabase === 'function' &&
    typeof target.db.importDatabase === 'function'
  ) {
    return target.db as BackupDatabase;
  }

  throw new Error(
    'Provided target does not implement BackupDatabase. It must provide exportDatabase() and importDatabase().',
  );
}

function validateFileName(fileName: string): void {
  if (!fileName || /[\\/]/.test(fileName)) {
    throw new Error('Backup file name must be a single file name.');
  }
}

export async function backupDatabase(
  database: ResolvableBackupDatabase,
  storage: BackupStorage,
  options: BackupDatabaseOptions & Partial<EncryptedBackupOptions> = {},
): Promise<string> {
  const resolved = resolveBackupDatabase(database);

  // Force sync before backup if requested and available
  if (
    options.forceSync &&
    typeof database === 'object' &&
    database !== null &&
    'syncWorker' in database
  ) {
    const client = database as {
      syncWorker: { pushLocalChanges: () => Promise<void> };
    };
    if (typeof client.syncWorker?.pushLocalChanges === 'function') {
      await client.syncWorker.pushLocalChanges();
    }
  }

  if (options.passphrase && options.passphrase.trim()) {
    return createEncryptedDatabaseBackup(resolved, storage, {
      passphrase: options.passphrase,
      fileName: options.fileName,
      iterations: options.iterations,
    });
  }
  const fileName =
    options.fileName ??
    `local-lite-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  validateFileName(fileName);

  const databaseBytes = await resolved.exportDatabase();
  if (databaseBytes.length === 0) {
    throw new Error('Cannot create a backup from an empty database.');
  }
  await storage.save(fileName, databaseBytes);
  return fileName;
}

export async function restoreDatabase(
  database: ResolvableBackupDatabase,
  storage: BackupStorage,
  fileName: string,
  options: Partial<RestoreEncryptedBackupOptions> = {},
): Promise<void> {
  validateFileName(fileName);
  const resolved = resolveBackupDatabase(database);
  if (options.passphrase && options.passphrase.trim()) {
    return restoreEncryptedDatabaseBackup(resolved, storage, fileName, {
      passphrase: options.passphrase,
    });
  }
  const databaseBytes = await storage.read(fileName);
  if (isEncryptedBackup(databaseBytes)) {
    throw new Error(
      'This backup is encrypted. A passphrase is required to restore it.',
    );
  }

  if (databaseBytes.length === 0) {
    throw new Error('Cannot restore an empty database backup.');
  }
  await resolved.importDatabase(databaseBytes);
}

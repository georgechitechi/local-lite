import { FileDriver } from './types.js';
import { safeDynamicImport, safeDynamicRequire } from '../utils/dynamic.js';

const NODE_FS_PROMISES_PKG = ['node:fs', 'promises'].join('/');
const NODE_PATH_PKG = ['node', 'path'].join(':');

/**
 * Universal in-memory driver (ideal for tests, memory caches, and browser storage fallback).
 */
export class MemoryFileDriver implements FileDriver {
  private files: Map<string, Uint8Array> = new Map();

  async write(key: string, data: Uint8Array): Promise<string> {
    this.files.set(key, new Uint8Array(data));
    return `memory://${key}`;
  }

  async read(key: string): Promise<Uint8Array | null> {
    const file = this.files.get(key);
    return file ? new Uint8Array(file) : null;
  }

  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.files.has(key);
  }

  clear(): void {
    this.files.clear();
  }
}

/**
 * Node.js filesystem driver for writing blobs to disk.
 */
export class NodeFileDriver implements FileDriver {
  constructor(private baseDir: string = './.local-lite-blobs') {}

  private async getFs() {
    try {
      const fs =
        safeDynamicRequire(NODE_FS_PROMISES_PKG) ??
        (await safeDynamicImport(NODE_FS_PROMISES_PKG));
      const path =
        safeDynamicRequire(NODE_PATH_PKG) ??
        (await safeDynamicImport(NODE_PATH_PKG));
      if (!fs || !path) {
        throw new Error('Node fs/path unavailable');
      }
      return { fs, path };
    } catch {
      throw new Error(
        'NodeFileDriver is only supported in Node.js environments.',
      );
    }
  }

  private async getResolvedPath(key: string): Promise<string> {
    const { fs, path } = await this.getFs();
    if (path.posix.isAbsolute(key) || path.win32.parse(key).root) {
      throw new Error('Blob key must be a relative path.');
    }
    const safeKey = key.replace(/\.\./g, '_');
    const baseDir = path.resolve(this.baseDir);
    const filePath = path.resolve(baseDir, safeKey);
    const relative = path.relative(baseDir, filePath);
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error('Blob key must resolve within the storage directory.');
    }
    let current = baseDir;
    for (const component of relative.split(path.sep)) {
      current = path.join(current, component);
      try {
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink()) {
          throw new Error('Blob key must not traverse symbolic links.');
        }
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          break;
        }
        throw error;
      }
    }
    return filePath;
  }

  async write(key: string, data: Uint8Array): Promise<string> {
    const { fs, path } = await this.getFs();
    const filePath = await this.getResolvedPath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, data);
    return filePath;
  }

  async read(key: string): Promise<Uint8Array | null> {
    const { fs } = await this.getFs();
    const filePath = await this.getResolvedPath(key);
    try {
      const buffer = await fs.readFile(filePath);
      return new Uint8Array(buffer);
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    const { fs } = await this.getFs();
    const filePath = await this.getResolvedPath(key);
    try {
      await fs.unlink(filePath);
    } catch {
      // file might already be removed
    }
  }

  async exists(key: string): Promise<boolean> {
    const { fs } = await this.getFs();
    const filePath = await this.getResolvedPath(key);
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

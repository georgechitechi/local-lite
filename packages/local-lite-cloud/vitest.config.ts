import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rootPkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

const localLiteAliases = Object.entries(rootPkg.exports ?? {})
  .sort(([a], [b]) => b.length - a.length)
  .map(([subpath, target]: [string, any]) => {
    const specifier = subpath === '.' ? 'local-lite' : `local-lite/${subpath.slice(2)}`;
    const distRel = typeof target === 'string' ? target : target.default;
    const srcRel = distRel.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts');
    const replacement = existsSync(path.join(rootDir, srcRel))
      ? path.join(rootDir, srcRel)
      : path.join(rootDir, distRel);
    return {
      find: new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      replacement,
    };
  });

export default defineConfig({
  resolve: {
    alias: localLiteAliases,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    silent: true,
    reporters: ['minimal'],
  },
});

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootSrc = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src',
);

export default defineConfig({
  resolve: {
    alias: [
      { find: 'local-lite/auth/local', replacement: path.join(rootSrc, 'auth/local/index.ts') },
      { find: 'local-lite/auth', replacement: path.join(rootSrc, 'auth/index.ts') },
      { find: 'local-lite/keys', replacement: path.join(rootSrc, 'keys/index.ts') },
      { find: 'local-lite/schema/migrations', replacement: path.join(rootSrc, 'schema/sqlMigrations.ts') },
      { find: 'local-lite/server', replacement: path.join(rootSrc, 'server/index.ts') },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'],
    silent: true,
    reporters: ['minimal'],
  },
});

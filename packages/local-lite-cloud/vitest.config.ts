import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootSrc = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src',
);

export default defineConfig({
  resolve: {
    alias: {
      'local-lite/server': path.join(rootSrc, 'server/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    silent: true,
    reporters: ['minimal'],
  },
});

import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Reporting Service compatibility tests import Reporting's actual
      // event schema from the sibling service; resolve `zod` to this copy.
      zod: path.resolve(process.cwd(), 'node_modules/zod'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // Integration tests share one test database and Redis namespace, so test
    // files must not run concurrently.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: [
      'test/etl-persistence.integration-test.ts',
      'test/procurement.integration-test.ts',
    ],
    setupFiles: ['./test/setup.ts'],
    testTimeout: 30_000,
  },
});

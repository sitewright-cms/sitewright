import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Every temp file of the run, and of the processes its tests start, goes in one directory that the run
    // removes, even when it is stopped partway (a killed run's is swept by the next). Shared with the api.
    globalSetup: ['../../apps/api/test/global-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text', 'lcov'],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 80,
      },
    },
  },
});

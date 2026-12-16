import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // One temp directory per run, removed when it ends; teardown fails the run if a test leaves a file
    // loose in the real temp dir. Shared with the api (see that file).
    globalSetup: ['../../apps/api/test/global-setup.ts'],
    // The Tailwind compile is native-backed and slower than a unit test.
    testTimeout: 20000,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text', 'lcov'],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 85,
      },
    },
  },
});

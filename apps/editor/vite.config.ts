import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: '0.0.0.0', port: 2004 },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    // One temp directory per run, removed when it ends; teardown fails the run if a test leaves a file
    // loose in the real temp dir. Shared with the api (see that file).
    globalSetup: ['../api/test/global-setup.ts'],
    // Several UI tests await a lazy `import()` of the (large) icon chunk or an async API render. The
    // default 5s test timeout is tighter than their own waitFor/findBy polls and, under the full
    // parallel `turbo run test` load (many vitest workers oversubscribing CPU), that import can be
    // starved past 5s → a spurious "Test timed out in 5000ms". A generous global ceiling (above the
    // longest in-test waitFor/findBy poll) makes the suite load-tolerant without slowing the fast
    // path — quick tests still finish quickly; only the failure ceiling rises.
    testTimeout: 20000,
    // ★ A quiet reporter in CI. The default one prints a line per test FILE plus every stderr warning,
    // and with this many files the step log hit GitHub's per-step limit — which truncated the failure
    // summary itself off the end, leaving a red build whose log contained no reason anywhere. A gate
    // nobody can read the result of is not a gate. `dot` keeps the failures and drops the roll-call.
    reporters: process.env.CI ? ['dot'] : ['default'],
    // ★ And drop console/stderr output from PASSING tests in CI. The `dot` reporter removed the
    // per-file roll-call but not this: React's `act(...)` warnings alone run to hundreds of lines
    // across the component suites, which still pushed the step log past GitHub's limit and truncated
    // the failure off the end. Output from a FAILING test is kept — that is the whole point.
    silent: process.env.CI ? 'passed-only' : false,
    coverage: {
      provider: 'v8',
      // Gate the pure logic (API client + dataset/preview helpers). UI flows are covered
      // by the Playwright browser E2E against the deployed app.
      include: [
        'src/api.ts',
        'src/lib/entry-form.ts',
        'src/lib/live-target.ts',
      ],
      reporter: ['text', 'lcov'],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 80 },
    },
  },
});

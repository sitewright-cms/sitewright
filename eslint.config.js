import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import security from 'eslint-plugin-security';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      // Task worktrees live at `.wt/<name>` INSIDE the repo (see CONTRIBUTING). Each is a full
      // checkout of another branch, so without this eslint walks into it and reports that branch's
      // code as this one's — `pnpm verify` in the primary checkout failed with 275 errors that
      // belonged entirely to a sibling worktree.
      '.wt/**',
      // Agent task worktrees land at `.claude/worktrees/<name>` (git-excluded via
      // .git/info/exclude), which `.wt/**` above does not cover — the same sibling-worktree
      // bleed it guards against, at a second path: linting the primary checkout reported 1389
      // errors that all belonged to `.claude/worktrees/entrymerge`.
      '.claude/**',
      // The docs-media capture tools' downloads (a whole OpenScreen release, setup-openscreen.sh) and captures, both
      // git-ignored: third-party code and binaries, not this repo's.
      'scripts/docs-media/.tools/**',
      'scripts/docs-media/out/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Catches injection foot-guns (eval, child_process, fs with tainted paths, etc.)
  // as runtime-bearing packages (api, renderer, cli) come online.
  security.configs.recommended,
  {
    // @sitewright/core performs legitimate dynamic property access (tree walks,
    // dataset field lookups) where this rule has a very high false-positive rate.
    // Prototype-pollution is mitigated structurally at the schema boundary (see
    // @sitewright/schema `safeRecord`). Runtime packages (api, cli) keep it enabled.
    files: ['packages/core/**/*.ts'],
    rules: {
      'security/detect-object-injection': 'off',
    },
  },
  {
    // Trusted build-time file I/O: the project-format loader, the media loader,
    // and the image pipeline read/write files at known, operator-controlled paths.
    files: [
      'packages/image-pipeline/src/optimize.ts',
    ],
    rules: {
      'security/detect-non-literal-fs-filename': 'off',
    },
  },
  {
    // Vendored component runtime ENTRIES (bundled for the browser by gen-vendor.mjs):
    // browser globals, and the same dynamic-index allowance as the equivalent inline
    // runtimes — they only ever index runtime-built arrays, never tenant objects.
    files: ['packages/blocks/vendor-src/**/*.js'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'security/detect-object-injection': 'off',
    },
  },
  {
    // The image-map runtime is a FORK of Image Map Pro (see its README), shipped as-is in every published
    // site that uses the component. Its dead initial values are the upstream author's; editing them only
    // to satisfy @eslint/js 10's `no-useless-assignment` would change the JS sites download for nothing.
    files: ['packages/blocks/vendor-src/image-map/**/*.js'],
    rules: {
      'no-useless-assignment': 'off',
    },
  },
  {
    // Node build scripts (plain ESM): provide Node globals and exempt their
    // trusted, operator-controlled file I/O.
    files: ['**/scripts/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'security/detect-non-literal-fs-filename': 'off',
      'security/detect-object-injection': 'off',
    },
  },
  {
    // Test files legitimately use dynamic property access and read fixtures /
    // build output from disk; they are not a runtime attack surface.
    files: ['**/*.test.ts'],
    rules: {
      'security/detect-object-injection': 'off',
      'security/detect-non-literal-fs-filename': 'off',
    },
  },
  {
    // Browser code run via page.evaluate (Playwright serializes the function source): the mechanical-nativizer
    // DOM walk + the fidelity-gate extract. Intentionally unchecked against the Node tsconfig (no DOM lib) and
    // indexes fixed property lists, not tenant objects — same allowance as the vendored browser runtimes above.
    files: ['apps/api/src/render/nativize-walk.ts', 'apps/api/src/render/fidelity-extract.ts', 'apps/api/src/render/clone-audit-probe.ts', 'apps/api/src/render/inspect-probe.ts'],
    languageOptions: { globals: globals.browser },
    rules: {
      '@typescript-eslint/ban-ts-comment': 'off',
      'security/detect-object-injection': 'off',
    },
  },
  {
    // The clone-fidelity gate CLI tools — and the docs-media capture scripts, which film the editor the same
    // way — are Node ESM scripts that ALSO embed browser-context functions serialized into Playwright's
    // page.evaluate (document/window/getComputedStyle/scroll*/timers) — so they need BOTH global sets. They
    // do trusted, operator-controlled file I/O (glob the .pnpm store, write reports and captures) and index
    // runtime-built arrays, same allowance as the build scripts + browser runtimes.
    files: ['packages/site-import/tools/**/*.mjs', 'scripts/docs-media/**/*.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'security/detect-non-literal-fs-filename': 'off',
      'security/detect-object-injection': 'off',
      // Best-effort capture steps (font-ready waits, optional scrolls) intentionally swallow errors.
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
);

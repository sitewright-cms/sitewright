import { mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** This run's private directory, which is also its TMPDIR; see test/helpers.ts. */
    testDbDir: string;
  }
}

/** `sw-test-run-<pid of the vitest process>-<package>-<random>`: the pid says whose it is. The api, cli and
 *  image-pipeline packages all use this setup (their vitest.config.ts `globalSetup`). */
export const RUN_DIR_PREFIX = 'sw-test-run-';
/** The name these directories had when only the api used them (#1341). A run killed then is still swept. */
const LEGACY_RUN_DIR_PREFIXES = ['sw-api-test-run-'];

// A run directory left by a dead run is only removed once neither it nor any file in it has changed
// for this long. A live run creates, writes and deletes databases in it all the time, so this guards
// the one case the pid check cannot: a run in another PID namespace that shares this temp dir.
const ORPHAN_MIN_AGE_MS = 10 * 60 * 1000;

// The directory's own mtime only moves when a file is added or removed, not when a database in it
// is written, so the newest of the directory and its files is what says when the run last did work.
function lastActivityMs(dir: string): number {
  /* eslint-disable security/detect-non-literal-fs-filename -- a run dir and its own entries */
  let newest = statSync(dir).mtimeMs;
  for (const name of readdirSync(dir)) {
    try {
      newest = Math.max(newest, statSync(join(dir, name)).mtimeMs);
    } catch {
      // Deleted between the listing and the stat: whoever owns it is still working, so keep it.
      return Number.POSITIVE_INFINITY;
    }
  }
  /* eslint-enable security/detect-non-literal-fs-filename */
  return newest;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else. Only ESRCH means it is gone.
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

// The random part of a name a test or the server gives an entry directly in the temp dir: mkdtemp's six
// characters after a `-` prefix (with at least one digit or capital, so a word never matches), a UUID,
// or a millisecond timestamp. All literal mkdtemp prefixes in this repo end in `-`.
const MKDTEMP_SUFFIX = /-(?=[a-z]*[A-Z0-9])[A-Za-z0-9]{6}$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const TIMESTAMP = /-\d{13}(?:\D|$)/;

/**
 * Whether `name`, an entry directly in the OS temp dir, is one a test or the server made: an `sw-` name
 * with a random part. Bare `sw-<name>` directories are people's working directories (the `sw` shell
 * command keeps its sessions in `/tmp/sw-<name>`), and run directories are this setup's own business.
 */
export function isTestTempName(name: string): boolean {
  if (!name.startsWith('sw-')) return false;
  if ([RUN_DIR_PREFIX, ...LEGACY_RUN_DIR_PREFIXES].some((p) => name.startsWith(p))) return false;
  return MKDTEMP_SUFFIX.test(name) || UUID.test(name) || TIMESTAMP.test(name);
}

/**
 * Removes the run directories of vitest processes that died without cleaning up: SIGKILL, the OOM
 * killer, a container stopped mid-run, or a worker that wrote one more file after the exit handler
 * below had run. Nothing in those runs can delete its own files, so a later run does.
 * Measured: one SIGKILLed run left 160 databases (433 MB) behind.
 */
export function sweepOrphanedRunDirs(root: string, now = Date.now()): string[] {
  const swept: string[] = [];
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the OS temp dir
  for (const name of readdirSync(root)) {
    const prefix = [RUN_DIR_PREFIX, ...LEGACY_RUN_DIR_PREFIXES].find((p) => name.startsWith(p));
    if (!prefix) continue;
    const pid = Number(name.slice(prefix.length).split('-')[0]);
    if (!Number.isInteger(pid) || pid <= 0 || isAlive(pid)) continue;
    const dir = join(root, name);
    try {
      if (now - lastActivityMs(dir) < ORPHAN_MIN_AGE_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      swept.push(name);
    } catch {
      // Gone already: another run swept it first.
    }
  }
  return swept;
}

/**
 * Gives this vitest run one directory and makes it the run's TMPDIR, then deletes the whole directory
 * when the run ends: in teardown, or in an `exit` handler when Ctrl-C or SIGTERM stops the run early
 * (vitest exits without tearing down then). Both run in the main vitest process, so they also catch
 * the files of a worker that died before its own cleanup ran.
 *
 * ★ The TMPDIR, not only the test databases: workers start after global setup and inherit it, and so
 * does every process they start (Chrome, php, git). Measured on a COMPLETE, green run before this:
 * 44 entries, 42 MB left in the temp dir (built sites, Chrome and Playwright profiles, test fixtures
 * whose afterAll did not run before the worker exited, a route's `finally` still running after its
 * response). Each was a separate leak; this ends all of them, and any new one, in one place.
 *
 * ★ And teardown FAILS the run when a test-made entry ({@link isTestTempName}) appeared directly in the
 * real temp dir while it ran. Only something that escaped the run's TMPDIR can put one there: a
 * hardcoded `/tmp` path, a path computed before setup ran, or a child started with a scrubbed env. A
 * leak nothing fails on is one nobody sees: 7,233 test entries (1.9 GB) were counted in a dev /tmp on
 * 2026-12-15. The entries are reported, never deleted: the temp dir is shared, so judging them is the
 * reader's call.
 *
 * The temp dir is also shared by every package's run under `turbo run test`, so one leak fails each run
 * that overlapped it. That is deliberate: no name says which process made it, and a check that could
 * pass the leaking run is worse than one that is red twice. The NAME says which code made it (grep for
 * its prefix), and the message says so. Watch mode skips the check: its snapshot is hours old by exit.
 */
export default function setup(project: TestProject): () => void {
  const root = tmpdir();
  sweepOrphanedRunDirs(root);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the OS temp dir
  const before = new Set(readdirSync(root));
  const watching = project.config?.watch === true;
  const dir = mkdtempSync(join(root, `${RUN_DIR_PREFIX}${process.pid}-${basename(process.cwd())}-`));
  project.provide('testDbDir', dir);
  const originalTmpdir = process.env.TMPDIR;
  process.env.TMPDIR = dir;
  // ★ On Ctrl-C or SIGTERM vitest calls process.exit() while its workers are still running and
  // still creating files in `dir`. Deleting in place raced them: the delete failed with
  // ENOTEMPTY, or a worker added a database after it had listed the directory, and 9-12 of them
  // survived. So move the directory off its path first. A late worker then fails to create its file
  // at the old path instead of adding one to the directory being deleted. Never throw from an exit
  // handler: whatever is still left keeps this run's (soon dead) pid in its name, so a later run
  // sweeps it.
  const remove = (): void => {
    let target = dir;
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- this run's own directory
      renameSync(dir, `${dir}-ending`);
      target = `${dir}-ending`;
    } catch {
      // Already gone, or could not be moved: delete it where it is.
    }
    try {
      rmSync(target, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Left for sweepOrphanedRunDirs().
    }
  };
  process.once('exit', remove);
  return () => {
    process.off('exit', remove);
    if (originalTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = originalTmpdir;
    remove();
    if (watching) return;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- the OS temp dir
    const leaked = readdirSync(root).filter((name) => !before.has(name) && isTestTempName(name)).sort();
    if (leaked.length > 0) {
      throw new Error(
        `This test run left ${leaked.length} ${leaked.length === 1 ? 'entry' : 'entries'} in ${root}: ` +
          `${leaked.slice(0, 10).join(', ')}${leaked.length > 10 ? ', …' : ''}. Something wrote outside its ` +
          `run's TMPDIR: a hardcoded /tmp path, a path computed before global setup, or a child process ` +
          `started without the inherited env. It may be another package's run going at the same time; ` +
          `grep the repo for the name's prefix to find the code that made it.`,
      );
    }
  };
}

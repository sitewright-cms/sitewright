import { mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** This run's private directory for `makeTestDb()` files; see test/helpers.ts. */
    testDbDir: string;
  }
}

/** `sw-api-test-run-<pid of the vitest process>-<random>`: the pid says whose it is. */
export const RUN_DIR_PREFIX = 'sw-api-test-run-';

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

/**
 * Removes the run directories of vitest processes that died without cleaning up: SIGKILL, the OOM
 * killer, a container stopped mid-run, or a worker that wrote one more database after the exit
 * handler below had run. Nothing in those runs can delete its own files, so a later run does.
 * Measured: one SIGKILLed run left 160 databases (433 MB) behind.
 */
export function sweepOrphanedRunDirs(root: string, now = Date.now()): string[] {
  const swept: string[] = [];
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the OS temp dir
  for (const name of readdirSync(root)) {
    if (!name.startsWith(RUN_DIR_PREFIX)) continue;
    const pid = Number(name.slice(RUN_DIR_PREFIX.length).split('-')[0]);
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
 * Gives this vitest run one directory for every test database it creates, and deletes the whole
 * directory when the run ends: in teardown, or in an `exit` handler when Ctrl-C or SIGTERM stops
 * the run early (vitest exits without tearing down then). Both run in the main vitest process, so
 * they also catch the files of a worker that died before its own cleanup ran.
 */
export default function setup(project: TestProject): () => void {
  const root = tmpdir();
  sweepOrphanedRunDirs(root);
  const dir = mkdtempSync(join(root, `${RUN_DIR_PREFIX}${process.pid}-`));
  project.provide('testDbDir', dir);
  // ★ On Ctrl-C or SIGTERM vitest calls process.exit() while its workers are still running and
  // still creating databases in `dir`. Deleting in place raced them: the delete failed with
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
    remove();
  };
}

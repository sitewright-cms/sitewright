import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, inject, it } from 'vitest';
import type { TestProject } from 'vitest/node';
import setup, { RUN_DIR_PREFIX, sweepOrphanedRunDirs } from './global-setup.js';
import { liveTestDbFiles, makeTestDb } from './helpers.js';

const HOUR = 60 * 60 * 1000;

// A pid that has certainly exited: a child we spawned and waited for.
function deadPid(): number {
  const pid = spawnSync(process.execPath, ['-e', '']).pid;
  if (!pid) throw new Error('could not spawn a child to get a dead pid');
  return pid;
}

let root = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

function runDir(name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'sw-api-test-x.db'), '');
  return dir;
}

describe('sweepOrphanedRunDirs', () => {
  it('removes a dead run’s directory, with its databases, once it has gone stale', () => {
    root = mkdtempSync(join(tmpdir(), 'sw-sweep-'));
    const name = `${RUN_DIR_PREFIX}${deadPid()}-abc`;
    runDir(name);

    expect(sweepOrphanedRunDirs(root, Date.now() + HOUR)).toEqual([name]);
    expect(existsSync(join(root, name))).toBe(false);
  });

  it('keeps every directory it cannot prove abandoned', () => {
    root = mkdtempSync(join(tmpdir(), 'sw-sweep-'));
    const dead = deadPid();
    const keep = [
      `${RUN_DIR_PREFIX}${process.pid}-live`, // a run that is still going (watch mode idles for hours)
      // pid 1 is always alive. Where it is root's (a CI runner) the check gets EPERM, not ESRCH, and
      // must still call it alive; in a container where pid 1 is ours it is simply alive.
      `${RUN_DIR_PREFIX}1-init`,
      `${RUN_DIR_PREFIX}notapid-x`, // not ours to parse
      `sw-deploy-${dead}-x`, // not a test run directory at all
    ];
    for (const name of keep) runDir(name);

    expect(sweepOrphanedRunDirs(root, Date.now() + HOUR)).toEqual([]);
    expect(readdirSync(root).sort()).toEqual([...keep].sort());
  });

  it('keeps a dead pid’s directory that was touched recently (a run in another pid namespace)', () => {
    root = mkdtempSync(join(tmpdir(), 'sw-sweep-'));
    const name = `${RUN_DIR_PREFIX}${deadPid()}-fresh`;
    runDir(name);

    expect(sweepOrphanedRunDirs(root)).toEqual([]);
    expect(existsSync(join(root, name))).toBe(true);
  });

  it('counts a database being written as activity, even though the directory itself looks stale', () => {
    // Writing to a file does not move its directory's mtime, only adding or removing one does.
    root = mkdtempSync(join(tmpdir(), 'sw-sweep-'));
    const name = `${RUN_DIR_PREFIX}${deadPid()}-busy`;
    const dir = runDir(name);
    const anHourAgo = new Date(Date.now() - HOUR);
    utimesSync(dir, anHourAgo, anHourAgo);

    expect(sweepOrphanedRunDirs(root)).toEqual([]);
    expect(existsSync(dir)).toBe(true);
  });
});

describe('global setup', () => {
  // setup() creates its directory under os.tmpdir(), which re-reads TMPDIR on every call: point it
  // at a private root so this test cannot see, or sweep, any other run's directory.
  // setup() also points TMPDIR at its directory, and teardown points it back at what setup() saw (the private
  // root): restore this worker's own TMPDIR around both, or later tests here would use a deleted directory.
  function startRun(): { dir: string; tmpdirDuringRun: string | undefined; teardown: () => void; exitHandler: () => void } {
    root = mkdtempSync(join(tmpdir(), 'sw-setup-'));
    const saved = process.env.TMPDIR;
    const restore = (): void => {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    };
    const before = new Set(process.listeners('exit'));
    const provided = new Map<string, unknown>();
    const project = { provide: (key: string, value: unknown) => provided.set(key, value) };
    process.env.TMPDIR = root;
    let teardown: () => void;
    let tmpdirDuringRun: string | undefined;
    try {
      teardown = setup(project as unknown as TestProject);
      tmpdirDuringRun = process.env.TMPDIR;
    } finally {
      restore();
    }
    const added = process.listeners('exit').filter((l) => !before.has(l));
    expect(added).toHaveLength(1);
    const dir = provided.get('testDbDir');
    if (typeof dir !== 'string') throw new Error('setup() did not provide testDbDir');
    return {
      dir,
      tmpdirDuringRun,
      teardown: () => {
        try {
          teardown();
          expect(process.env.TMPDIR, 'teardown restores the TMPDIR it found').toBe(root);
        } finally {
          restore();
        }
      },
      exitHandler: added[0] as () => void,
    };
  }

  it('makes one directory for the run, named after this process, makes it the TMPDIR, and removes it in teardown', () => {
    const { dir, tmpdirDuringRun, teardown, exitHandler } = startRun();
    expect(dirname(dir)).toBe(root);
    expect(basename(dir).startsWith(`${RUN_DIR_PREFIX}${process.pid}-${basename(process.cwd())}-`)).toBe(true);
    expect(tmpdirDuringRun).toBe(dir);
    writeFileSync(join(dir, 'sw-api-test-x.db'), '');

    teardown();

    expect(existsSync(dir)).toBe(false);
    expect(process.listeners('exit')).not.toContain(exitHandler);
  });

  it('removes the directory on exit when the run is stopped before teardown (Ctrl-C, SIGTERM)', () => {
    const { dir, teardown, exitHandler } = startRun();
    writeFileSync(join(dir, 'sw-api-test-x.db'), '');
    try {
      exitHandler();
      expect(existsSync(dir)).toBe(false);
    } finally {
      teardown();
    }
  });
});

describe('this run', () => {
  it('★ IS the temp dir of every worker: whatever a test or a process it starts writes there, the run removes', () => {
    // Workers inherit the TMPDIR global setup set. If vitest ever stopped passing it on, this fails rather
    // than every temp file of the suite silently landing loose in the system temp dir again.
    const runDirPath = inject('testDbDir');
    expect(basename(runDirPath).startsWith(RUN_DIR_PREFIX)).toBe(true);
    expect(tmpdir()).toBe(runDirPath);
  });

  it('a legacy-named run directory (before every package shared this setup) is still swept', () => {
    root = mkdtempSync(join(tmpdir(), 'sw-sweep-'));
    const name = `sw-api-test-run-${deadPid()}-abc`;
    runDir(name);
    expect(sweepOrphanedRunDirs(root, Date.now() + HOUR)).toEqual([name]);
  });
});

describe('makeTestDb', () => {
  it('creates its file in this run’s own directory, not loose in the temp dir', async () => {
    const runDirPath = inject('testDbDir');
    expect(basename(runDirPath).startsWith(RUN_DIR_PREFIX)).toBe(true);

    // ★ Identify the file by what this worker made, not by listing the directory: every worker of
    // the run creates databases there, so a before/after count also caught a neighbour's (it failed
    // that way once under a full verify).
    await makeTestDb();
    const file = liveTestDbFiles().at(-1);
    expect(file && dirname(file)).toBe(runDirPath);
    expect(file && existsSync(file)).toBe(true);
  });
});

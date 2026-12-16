import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, inject, it } from 'vitest';
import type { TestProject } from 'vitest/node';
import setup, { isTestTempName, RUN_DIR_PREFIX, sweepOrphanedRunDirs } from './global-setup.js';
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

describe('isTestTempName', () => {
  it('matches the names tests and the server create: a mkdtemp suffix, a UUID or a timestamp', () => {
    for (const name of [
      'sw-reap-Ab3xYz',
      'sw-site-archive-9fK2qL',
      'sw-ready-0b5f6c8e-1d2a-4f3b-9c7d-2e8f1a6b4c3d.db',
      'sw-fk-0b5f6c8e-1d2a-4f3b-9c7d-2e8f1a6b4c3d.db-wal',
      'sw-no-such-root-1765890123456',
    ]) expect(isTestTempName(name), name).toBe(true);
  });

  it('leaves alone working directories, run directories and anything not ours', () => {
    for (const name of [
      'sw-test', // the `sw` shell command: /tmp/sw-<name>, never with a random suffix
      'sw-phoenix',
      'sw-sfs',
      'sw-kayec-review', // a slot name whose last word happens to be six letters
      'sw-deploy-2005', // an E2E slot's deploy dir, named after its port
      `${RUN_DIR_PREFIX}123-api-Ab3xYz`, // a test run's own directory
      'sw-api-test-run-123-Ab3xYz',
      'vitest-coverage-0123456789abcdef.lock',
      'node-compile-cache',
    ]) expect(isTestTempName(name), name).toBe(false);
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

  // Runs setup() against the private root directly, so a test can see what teardown did even when it throws.
  function startRaw(project: object = {}): { dir: string; teardown: () => void; exitHandler: () => void } {
    root = mkdtempSync(join(tmpdir(), 'sw-setup-'));
    const saved = process.env.TMPDIR;
    const before = new Set(process.listeners('exit'));
    let dir = '';
    process.env.TMPDIR = root;
    try {
      const teardown = setup({ provide: (_: string, v: string) => (dir = v), ...project } as unknown as TestProject);
      const exitHandler = process.listeners('exit').find((l) => !before.has(l)) as () => void;
      return { dir, teardown, exitHandler };
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  }

  // teardown() sets TMPDIR back to what setup() saw (the private root); put the worker's own back after it.
  function underRoot<T>(fn: () => T): T {
    const saved = process.env.TMPDIR;
    try {
      return fn();
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
  }

  it('★ fails the run when something left a test-made entry loose in the real temp dir during it', () => {
    const { dir, teardown, exitHandler } = startRaw();
    // Made outside the run's TMPDIR, the way a hardcoded `/tmp` path or a child started without the
    // inherited env would: directly in the temp dir the run started from.
    mkdirSync(join(root, 'sw-reap-Ab3xYz'));
    writeFileSync(join(root, 'sw-ready-0b5f6c8e-1d2a-4f3b-9c7d-2e8f1a6b4c3d.db'), '');

    underRoot(() => {
      expect(() => teardown()).toThrow(/^(?=.*left 2 entries)(?=.*sw-reap-Ab3xYz)(?=.*sw-ready-0b5f6c8e)/s);
      // Everything else teardown owes still happened before the throw.
      expect(process.env.TMPDIR).toBe(root);
    });
    expect(existsSync(dir)).toBe(false);
    expect(process.listeners('exit')).not.toContain(exitHandler);
    // Reported, never deleted: the temp dir is shared, and judging what to delete is the reader's call.
    expect(existsSync(join(root, 'sw-reap-Ab3xYz'))).toBe(true);
  });

  it('names one leak in the singular, and at most ten of many', () => {
    const one = startRaw();
    mkdirSync(join(root, 'sw-reap-Ab3xYz'));
    underRoot(() => expect(() => one.teardown()).toThrow(/left 1 entry in .*: sw-reap-Ab3xYz\. /s));
    rmSync(root, { recursive: true, force: true });

    const many = startRaw();
    for (let i = 10; i < 21; i++) mkdirSync(join(root, `sw-reap-Ab3x${i}`));
    underRoot(() => expect(() => many.teardown()).toThrow(/left 11 entries .*sw-reap-Ab3x19, …\. /s));
  });

  it('does not check in watch mode, whose snapshot is as old as the session', () => {
    const { teardown } = startRaw({ config: { watch: true } });
    mkdirSync(join(root, 'sw-reap-Ab3xYz'));
    underRoot(() => expect(() => teardown()).not.toThrow());
  });

  it('passes when the only new entries are not a test run’s to judge', () => {
    const { teardown } = startRun();
    for (const name of [
      'sw-phoenix', // the `sw` shell command's working directories: a name, no random suffix
      'sw-forever-review', // ... even when the name has a six-letter last word
      `${RUN_DIR_PREFIX}1-editor-Ab3xYz`, // another package's run, going at the same time
      'vitest-coverage-0123456789abcdef.lock', // not ours
    ]) mkdirSync(join(root, name));

    expect(() => teardown()).not.toThrow();
  });

  it('does not blame a run for what was there before it started', () => {
    root = mkdtempSync(join(tmpdir(), 'sw-setup-'));
    mkdirSync(join(root, 'sw-reap-Old123'));
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = root;
    let teardown: () => void;
    try {
      teardown = setup({ provide: () => undefined } as unknown as TestProject);
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
    }
    underRoot(() => expect(() => teardown()).not.toThrow());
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

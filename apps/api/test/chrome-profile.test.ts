import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { CHROME_PROFILE_PREFIX, openChromeProfile } from '../src/render/chrome-profile.js';

// ★ What this file proves: a Chrome started for a Lighthouse audit cannot outlive the process that started
// it, however that process dies. The death cases run the REAL module in a REAL child process, which the test
// then kills: a guard that only works when someone remembers to call it would not be a guard.

const MODULE = join(dirname(fileURLToPath(import.meta.url)), '../src/render/chrome-profile.ts');
const root = mkdtempSync(join(tmpdir(), 'sw-chrome-profile-test-'));
const spawned: ChildProcess[] = [];

afterEach(() => {
  for (const child of spawned.splice(0)) killGroup(child.pid);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

async function until(check: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}

/** A stand-in for Chrome: a detached process (a group of its own, as chrome-launcher starts Chrome) with a
 *  child of its own in that group, whose command line carries `args`. */
function fakeChrome(args: string[]): ChildProcess {
  const child = spawn(
    process.execPath,
    // `--` ends Node's own options: without it Node rejects `--user-data-dir=…` and the stand-in never runs.
    ['-e', "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' }); setInterval(() => {}, 1e9)", '--', ...args],
    { detached: true, stdio: 'ignore' },
  );
  spawned.push(child);
  return child;
}

/** A process playing the API: opens a guarded profile with the real module, writes `pidFileContent()` where
 *  chrome-launcher writes Chrome's pid, prints the profile dir, then idles until the test kills it. */
async function owner(pidFileContent: string): Promise<{ proc: ChildProcess; dir: string }> {
  const script = `
    const { openChromeProfile } = await import(${JSON.stringify(MODULE)});
    const { writeFileSync } = await import('node:fs');
    const profile = openChromeProfile({ root: ${JSON.stringify(root)} });
    writeFileSync(profile.dir + '/chrome.pid', ${JSON.stringify(pidFileContent)}.replace('DIR', profile.dir));
    process.stdout.write(profile.dir + '\\n');
    setInterval(() => {}, 1e9);
  `;
  // detached: the owner leads a process group of its own, so the test can signal that whole group.
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  spawned.push(proc);
  const dir = await new Promise<string>((resolve, reject) => {
    let out = '';
    proc.stdout!.on('data', (b: Buffer) => {
      out += b.toString();
      if (out.includes('\n')) resolve(out.trim());
    });
    proc.once('exit', (code) => reject(new Error(`owner exited (${code}) before opening a profile`)));
  });
  return { proc, dir };
}

/** A process playing the API the way runPagespeedAudit does: opens a profile, launches "Chrome" with it (no pid
 *  file: chrome-launcher's is not needed once the pid is attached), and attaches its pid. */
async function attachingOwner(): Promise<{ proc: ChildProcess; dir: string; chromePid: number }> {
  const script = `
    const { openChromeProfile } = await import(${JSON.stringify(MODULE)});
    const { spawn } = await import('node:child_process');
    const profile = openChromeProfile({ root: ${JSON.stringify(root)} });
    const chrome = spawn(process.execPath, ['-e', "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' }); setInterval(() => {}, 1e9)", '--', '--user-data-dir=' + profile.dir], { detached: true, stdio: 'ignore' });
    chrome.unref();
    profile.attach(chrome.pid);
    process.stdout.write(profile.dir + ' ' + chrome.pid + '\\n');
    setInterval(() => {}, 1e9);
  `;
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  spawned.push(proc);
  const line = await new Promise<string>((resolve, reject) => {
    let out = '';
    proc.stdout!.on('data', (b: Buffer) => {
      out += b.toString();
      if (out.includes('\n')) resolve(out.trim());
    });
    proc.once('exit', (code) => reject(new Error(`owner exited (${code}) before launching`)));
  });
  const [dir, pid] = line.split(' ');
  const chromePid = Number(pid);
  spawned.push({ pid: chromePid } as ChildProcess); // so afterEach kills it whatever happens
  return { proc, dir: dir!, chromePid };
}

describe('openChromeProfile, normal ending', () => {
  test('creates a fresh profile under the root, and close() removes it and ends the guard', async () => {
    const profile = openChromeProfile({ root });
    expect(profile.dir.startsWith(join(root, CHROME_PROFILE_PREFIX))).toBe(true);
    expect(existsSync(profile.dir)).toBe(true);
    // On the normal path the caller owns Chrome's teardown: close() runs after chrome.kill(), and the guard,
    // finding the profile (pid file included) already gone, touches nothing. Shown here with a Chrome that is
    // still running, which the guard must leave alone.
    const chrome = fakeChrome([`--user-data-dir=${profile.dir}`]);
    writeFileSync(join(profile.dir, 'chrome.pid'), String(chrome.pid));
    expect(await until(() => groupMembers(chrome.pid!).length > 1)).toBe(true);
    expect(guardsOf(profile.dir)).toHaveLength(1);

    profile.close();
    expect(existsSync(profile.dir)).toBe(false);
    expect(await until(() => guardsOf(profile.dir).length === 0)).toBe(true); // the guard ended, not lingering
    expect(alive(chrome.pid)).toBe(true);
  });

  test('close() is idempotent', () => {
    const profile = openChromeProfile({ root });
    profile.close();
    expect(() => profile.close()).not.toThrow();
    expect(existsSync(profile.dir)).toBe(false);
  });

  test('a guard that cannot start is reported, not thrown, and the profile still works and is removed', async () => {
    const errors: Error[] = [];
    const profile = openChromeProfile({ root, shell: '/nonexistent/sh', onGuardError: (e) => errors.push(e) });
    expect(existsSync(profile.dir)).toBe(true);
    expect(await until(() => errors.length > 0)).toBe(true);
    expect(errors[0]!.message).toMatch(/ENOENT/);
    profile.close();
    expect(existsSync(profile.dir)).toBe(false);
  });
});

describe('openChromeProfile, when the owner dies', () => {
  test('★ SIGKILL: the guard kills Chrome and everything in its process group, and removes the profile', async () => {
    // The owner writes the REAL pid file only once Chrome exists, so start Chrome first with a known dir…
    const { proc, dir } = await owner('PENDING');
    const chrome = fakeChrome([`--user-data-dir=${dir}`]);
    writeFileSync(join(dir, 'chrome.pid'), String(chrome.pid));
    // Presence first: Chrome AND a child in its group are running, or "they died" would prove nothing.
    expect(await until(() => groupMembers(chrome.pid!).length > 1)).toBe(true);
    const members = groupMembers(chrome.pid!);

    proc.kill('SIGKILL');

    expect(await until(() => members.every((pid) => !alive(pid)))).toBe(true);
    expect(await until(() => !existsSync(dir))).toBe(true);
  });

  test('★ Ctrl-C to the owner’s process group cannot take the guard down with it', async () => {
    const { proc, dir } = await owner('PENDING');
    const chrome = fakeChrome([`--user-data-dir=${dir}`]);
    writeFileSync(join(dir, 'chrome.pid'), String(chrome.pid));
    expect(await until(() => groupMembers(chrome.pid!).length > 1)).toBe(true);

    process.kill(-proc.pid!, 'SIGINT'); // what a terminal's Ctrl-C does: the whole foreground group

    expect(await until(() => !alive(chrome.pid))).toBe(true);
    expect(await until(() => !existsSync(dir))).toBe(true);
  });

  test('★ never kills a process that is not THIS profile’s Chrome (a recycled pid)', async () => {
    const bystander = fakeChrome(['--user-data-dir=/somewhere/else']);
    expect(await until(() => groupMembers(bystander.pid!).length > 1)).toBe(true);
    const { proc, dir } = await owner(String(bystander.pid));

    proc.kill('SIGKILL');

    expect(await until(() => !existsSync(dir))).toBe(true);
    expect(alive(bystander.pid)).toBe(true);
  });

  test('★ finds an attached Chrome even after its profile, pid file and all, was deleted out from under it', async () => {
    // Measured: on Ctrl-C the test run's exit handler deletes the whole run directory while workers still live,
    // profile included; a guard that could only read chrome.pid then killed nothing, and Chrome lived on.
    const { proc, dir, chromePid } = await attachingOwner();
    expect(await until(() => groupMembers(chromePid).length > 1)).toBe(true);
    const members = groupMembers(chromePid);
    rmSync(dir, { recursive: true, force: true });

    proc.kill('SIGKILL');

    expect(await until(() => members.every((pid) => !alive(pid)))).toBe(true);
  });

  test('a pid file that is not a pid is ignored, and the profile is still removed', async () => {
    const { proc, dir } = await owner('DIR; echo pwned');
    proc.kill('SIGKILL');
    expect(await until(() => !existsSync(dir))).toBe(true);
  });
});

/** The pids of the guard processes watching `dir` (their command line ends with it). */
function guardsOf(dir: string): number[] {
  const out: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const args = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0').filter(Boolean);
      if (args.includes('sw-chrome-guard') && args.at(-1) === dir) out.push(Number(entry));
    } catch {
      /* exited while we looked */
    }
  }
  return out;
}

/** Every pid whose process group is `pgid` (Linux /proc). */
function groupMembers(pgid: number): number[] {
  const out: number[] = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      // /proc/<pid>/stat: "pid (comm) state ppid pgrp …" — comm may hold spaces, so split after the ')'.
      const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) === pgid) out.push(Number(entry));
    } catch {
      /* exited while we looked */
    }
  }
  return out;
}

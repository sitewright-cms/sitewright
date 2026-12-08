import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Prefix of a Lighthouse Chrome profile directory. The boot sweep knows it (deploy-tmp.ts TMP_PREFIXES). */
export const CHROME_PROFILE_PREFIX = 'sw-lighthouse-';

/**
 * The guard, run by `sh` with the profile directory as `$1`. It waits for end of file on a pipe from this
 * process. That comes either from `close()`, the normal ending, or from this process dying: a pipe closes
 * when its writer dies, by ANY signal, SIGKILL included, so it is the one death notice no signal can skip.
 *
 * Then it kills Chrome's whole process group (chrome-launcher starts Chrome detached, as a group
 * leader, so the group is Chrome with its zygote and renderers) and removes the profile.
 *  - It knows Chrome's pid from `attach()`, sent down the same pipe once Chrome is up. ★ Not from a file:
 *    the profile can be deleted out from under a running Chrome (measured: a test run's exit handler did,
 *    and the guard, finding no pid file, killed nothing). Before the attach, a death while Chrome is still
 *    starting, it falls back to the `chrome.pid` file chrome-launcher writes right after the spawn.
 *  - It kills only a process whose command line carries `--user-data-dir=<this profile>`: never a recycled
 *    pid, never pid 1, never anything a stray value names. (Without /proc, off Linux, that check fails and
 *    the guard only removes the profile.)
 * After a normal `close()` (Chrome already killed, so no process carries that command line any more) it
 * finds nothing to kill and exits.
 *
 * ★ `kill -KILL "-$pid"`, not `kill -KILL -- "-$pid"`: dash (Debian's, so the image's, `sh`) rejects the
 * `--` ("Illegal number: -") and kills nothing. Measured; the death tests catch a regression.
 *
 * `trap '' HUP INT TERM`: a terminal's Ctrl-C reaches the whole foreground process group. The guard is in a
 * session of its own as well (spawned detached), but it must not die of a signal before it has done its job.
 */
export const GUARD_SCRIPT = String.raw`trap '' HUP INT TERM
pid=
if read -r pid; then read -r _; fi
dir=$1
[ -n "$dir" ] || exit 0
[ -n "$pid" ] || pid=$(cat "$dir/chrome.pid" 2>/dev/null)
case $pid in
  ''|*[!0-9]*) ;;
  *) if [ "$pid" -gt 1 ] && tr '\0' '\n' < "/proc/$pid/cmdline" 2>/dev/null | grep -qxF -- "--user-data-dir=$dir"; then
       kill -KILL "-$pid" 2>/dev/null
     fi ;;
esac
rm -rf -- "$dir" 2>/dev/null || { sleep 1; rm -rf -- "$dir"; }`;

export interface ChromeProfile {
  /** The profile directory: chrome-launcher's `userDataDir`. */
  readonly dir: string;
  /** Tells the guard the pid of the Chrome launched with this profile, as soon as it is known. */
  attach(pid: number | undefined): void;
  /** The normal ending, once Chrome has been killed: removes the profile and ends the guard. Idempotent;
   *  never throws. A profile it could not remove is left to the guard, which retries. */
  close(): void;
}

/**
 * ★ A Chrome profile directory whose Chrome cannot outlive this process.
 *
 * chrome-launcher starts Chrome DETACHED and drives it over a TCP port, so nothing ties Chrome's life to the
 * process that started it, and its only cleanup is a SIGINT/SIGTERM listener. A SIGKILL, an out-of-memory
 * kill, or a test runner ending a worker left Chrome running for good, and its profile in the temp dir.
 * (Playwright's browsers — screenshots, captures — don't need this: they talk over a pipe, and Chromium exits
 * when the pipe closes.) This gives Lighthouse's Chrome the same tie, from outside: a guard process (see
 * {@link GUARD_SCRIPT}) started BEFORE Chrome, which cleans up when this process dies.
 *
 * Pass `dir` as chrome-launcher's `userDataDir`, `attach(chrome.pid)` once it is up, and call `close()` after
 * `chrome.kill()`.
 */
export function openChromeProfile(
  opts: {
    /** Where the profile is created. Defaults to the OS temp dir. */
    root?: string;
    /** Told when the guard cannot run (no `sh`): the audit then proceeds unguarded, as before. */
    onGuardError?: (err: Error) => void;
    /** The shell that runs the guard (tests). */
    shell?: string;
  } = {},
): ChromeProfile {
  const dir = mkdtempSync(join(opts.root ?? tmpdir(), CHROME_PROFILE_PREFIX));
  const guard = startGuard(dir, opts.shell ?? 'sh', opts.onGuardError ?? (() => {}));
  let closed = false;
  let attached = false;
  return {
    dir,
    attach(pid) {
      if (closed || attached || !Number.isInteger(pid) || (pid as number) <= 1) return;
      attached = true;
      guard.send(`${pid}\n`);
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        // Left to the guard, which runs the same removal as on a death.
      }
      guard.end();
    },
  };
}

function startGuard(dir: string, shell: string, onError: (err: Error) => void): { send(line: string): void; end(): void } {
  let child: ChildProcess;
  try {
    child = spawn(shell, ['-c', GUARD_SCRIPT, 'sw-chrome-guard', dir], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
    return { send() {}, end() {} };
  }
  child.once('error', onError); // a missing shell is reported here, asynchronously
  // EPIPE: the guard is already gone, so there is no one left to tell. Nothing to do about it.
  child.stdin?.on('error', () => {});
  // Neither the guard nor its pipe may keep this process alive: it guards this process, it doesn't hold it.
  child.unref();
  (child.stdin as Socket | null)?.unref();
  return { send: (line) => void child.stdin?.write(line), end: () => child.stdin?.end() };
}

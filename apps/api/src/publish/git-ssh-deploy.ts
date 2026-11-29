import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { copySiteInto, PUSH_ANSWER_MS, type GitDeployProgress, type GitDeployResult } from './git-deploy.js';

/** Transient SSH-key git-deploy config (decrypted at use; never persisted in plaintext). */
export interface GitSshDeployConfig {
  /** An ssh git remote (`ssh://[user@]host[:port]/path` or scp-like `user@host:path`). */
  repoUrl: string;
  /** The branch the built site is force-committed to. */
  branch: string;
  /** The SSH private key CONTENTS (PEM / OpenSSH). */
  privateKey: string;
  /** Passphrase for an encrypted key (omit for an unencrypted deploy key). */
  passphrase?: string;
  /** Optional pinned `known_hosts` host-key line (e.g. `github.com ssh-ed25519 AAAA…`). When omitted,
   *  the host key is trusted on first use (accept-new) — parity with the SFTP target. */
  hostKey?: string;
}

const PUSH_STALL_MS = 120_000; // a push that prints nothing for this long (no progress, no remote message) is given up
const PUSH_MAX_MS = 15 * 60_000; // and one that keeps trickling, after this long in all
const LOCAL_TIMEOUT_MS = 30_000; // the local-only steps (init/add/commit/rev-parse)
const PROGRESS_EVERY_MS = 100; // progress is reported at most this often

interface RunGitOptions {
  /** Kill the command after this long in all. */
  timeoutMs?: number;
  /** …or once it has printed nothing to stderr for this long (read again each time, so it can change mid-command). */
  idleMs?: number | (() => number);
  /** Each line git prints to stderr, as it prints it (progress lines end in \r, not \n). */
  onStderrLine?: (line: string) => void;
}

/** Run a git subcommand in `cwd` with the prepared SSH env; reject (with a trimmed stderr tail for the
 *  server log — never the key/passphrase, which live in files/askpass, not argv) on non-zero/timeout. */
function runGit(args: string[], cwd: string, env: NodeJS.ProcessEnv, options: RunGitOptions = {}): Promise<string> {
  const { timeoutMs = LOCAL_TIMEOUT_MS, idleMs, onStderrLine } = options;
  return new Promise((resolve, reject) => {
    // Its own process group, so a timeout kills `ssh` too: killing `git` alone leaves `ssh` holding the stderr pipe
    // open, and 'close' (and with it this promise, and the project's deploy lock) waits for a hung connection.
    const child = spawn('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let timedOut = '';
    const kill = (why: string): void => {
      timedOut = why;
      try {
        if (child.pid === undefined) throw new Error('no pid');
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => kill(`timed out after ${timeoutMs}ms`), timeoutMs);
    let idle: ReturnType<typeof setTimeout> | undefined;
    const quiet = (): void => {
      if (idleMs === undefined) return;
      const ms = typeof idleMs === 'function' ? idleMs() : idleMs;
      clearTimeout(idle);
      idle = setTimeout(() => kill(`timed out: nothing was sent or received for ${Math.round(ms / 1000)} s`), ms);
    };
    quiet();
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => {
      const text = d.toString();
      // Only the tail is ever read, and --progress rewrites its line many times a second: keep the last 64 KB.
      stderr = (stderr + text).slice(-65_536);
      quiet();
      if (!onStderrLine) return;
      const lines = (pending + text).split(/[\r\n]/);
      pending = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) onStderrLine(line.trim());
    });
    const done = (): void => {
      clearTimeout(timer);
      clearTimeout(idle);
    };
    child.on('error', (e) => {
      done();
      reject(e);
    });
    child.on('close', (code) => {
      done();
      if (timedOut) return reject(new Error(`git ${args[0]} ${timedOut}`));
      if (code === 0) return resolve(stdout);
      // The tail is git's last line that is not a progress line ("Writing objects: 40% (404/812)" would otherwise be
      // the reason given, and read as a 404). Progress lines end in \r, so both separators split.
      const lines = stderr.trim().split(/[\r\n]+/);
      const tail = lines.filter((l) => !PROGRESS_LINE.test(l.trim())).slice(-1)[0] ?? lines.slice(-1)[0] ?? '';
      reject(new Error(`git ${args[0]} failed (exit ${code})${tail ? `: ${tail}` : ''}`));
    });
  });
}

/** git's own progress lines (local, and the remote's), which are never the reason a command failed. */
const PROGRESS_LINE = /^(?:remote: )?(?:(?:Enumerating|Counting|Compressing|Writing|Receiving|Resolving) objects|Resolving deltas|Total \d)/;

/** A size as git prints it ("12.00 MiB", "512 bytes") in bytes. */
const UNIT_BYTES: ReadonlyMap<string, number> = new Map([
  ['bytes', 1],
  ['KiB', 1024],
  ['MiB', 1024 ** 2],
  ['GiB', 1024 ** 3],
]);
function gitBytes(value: string, unit: string): number {
  return Math.round(Number(value) * (UNIT_BYTES.get(unit) ?? 1));
}

/**
 * Turns `git push --progress` output into deploy progress. git counts and compresses the objects (`packing`), writes
 * them with a running byte count (`uploading`: objects `index` of `total`, `bytes` so far; git gives no byte total),
 * then the remote resolves them (`confirming`).
 */
export function pushProgressReader(onProgress: (p: GitDeployProgress) => void): (line: string) => void {
  let startedAt = 0;
  let reportedAt = 0;
  let bytes = 0;
  let confirming = false;
  return (line) => {
    const counting = /^(?:Enumerating|Counting|Compressing) objects:\s+\d+% \((\d+)\/(\d+)\)/.exec(line);
    if (counting) {
      onProgress({ phase: 'packing', index: Number(counting[1]), total: Number(counting[2]) });
      return;
    }
    const writing = /^Writing objects:\s+\d+% \((\d+)\/(\d+)\)/.exec(line);
    if (writing) {
      const now = Date.now();
      if (!startedAt) startedAt = now;
      const size = /\), ([\d.]+) (bytes|KiB|MiB|GiB)/.exec(line);
      if (size) bytes = gitBytes(size[1]!, size[2]!);
      const index = Number(writing[1]);
      const total = Number(writing[2]);
      const last = index === total;
      if (last || now - reportedAt >= PROGRESS_EVERY_MS) {
        reportedAt = now;
        // git prints its own measured speed ("| 3.10 MiB/s"); it is used as is.
        const rate = /\| ([\d.]+) (bytes|KiB|MiB|GiB)\/s/.exec(line);
        onProgress({ phase: 'uploading', index, total, bytes, elapsedMs: now - startedAt, ...(rate ? { bytesPerSec: gitBytes(rate[1]!, rate[2]!) } : {}) });
      }
      if (last && /done\.?$/.test(line) && !confirming) {
        confirming = true;
        onProgress({ phase: 'confirming', bytes, elapsedMs: now - startedAt });
      }
    }
  };
}

/**
 * Deploys a built site to a branch of a remote git repo over SSH (key auth), by committing it as a
 * single fresh commit and force-pushing (gh-pages style). Unlike the HTTPS-token path (pure-JS
 * isomorphic-git), SSH needs the real `git` + `ssh` binaries: the key + (optional) pinned host key are
 * written to a private temp dir and wired in via `GIT_SSH_COMMAND`. Everything (worktree, key, askpass)
 * is removed in `finally`. Throws on connect/auth/push failure.
 */
export async function deployGitSsh(
  siteDir: string,
  config: GitSshDeployConfig,
  onProgress?: (p: GitDeployProgress) => void,
): Promise<GitDeployResult> {
  const work = await mkdtemp(join(tmpdir(), 'sw-gitssh-')); // the worktree
  const sshDir = await mkdtemp(join(tmpdir(), 'sw-ssh-')); // key + known_hosts + askpass (0700 via mkdtemp)
  try {
    onProgress?.({ phase: 'preparing' });
    // Private key (trailing newline required by OpenSSH), 0600.
    const keyPath = join(sshDir, 'id');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined mkdtemp path
    await writeFile(keyPath, config.privateKey.endsWith('\n') ? config.privateKey : `${config.privateKey}\n`, { mode: 0o600 });
    // Host-key policy: pin if provided (StrictHostKeyChecking=yes against our known_hosts), else accept-new.
    const knownHosts = join(sshDir, 'known_hosts');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined mkdtemp path
    await writeFile(knownHosts, config.hostKey ? `${config.hostKey}\n` : '', { mode: 0o600 });
    const strict = config.hostKey ? 'yes' : 'accept-new';
    // Single-quote the temp paths — they come from mkdtemp (never contain a single quote) but git passes
    // GIT_SSH_COMMAND to `sh -c`, so this survives an unusual TMPDIR (spaces, etc.).
    const sshOpts = [
      `-i '${keyPath}'`,
      '-o IdentitiesOnly=yes',
      '-o PreferredAuthentications=publickey',
      '-o NumberOfPasswordPrompts=0',
      '-o ConnectTimeout=15',
      `-o StrictHostKeyChecking=${strict}`,
      `-o UserKnownHostsFile='${knownHosts}'`,
    ];

    // A MINIMAL env for the subprocess — don't leak the API's secrets (DB url, encryption key, …) into
    // `git`/`ssh`. Only PATH/HOME (to locate the binaries) plus the git/ssh knobs we set explicitly.
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      GIT_TERMINAL_PROMPT: '0', // never prompt for HTTP creds
      GIT_CONFIG_GLOBAL: '/dev/null', // ignore any ambient git config (hooks/aliases)
      GIT_CONFIG_SYSTEM: '/dev/null',
      LC_ALL: 'C', // git's progress is read as English text
    };
    if (config.passphrase) {
      // Decrypt the key non-interactively via a forced askpass that echoes the passphrase from the env.
      const askPath = join(sshDir, 'askpass.sh');
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined mkdtemp path
      await writeFile(askPath, '#!/bin/sh\nprintf %s "$SW_SSH_PASSPHRASE"\n', { mode: 0o700 });
      env.SSH_ASKPASS = askPath;
      env.SSH_ASKPASS_REQUIRE = 'force';
      env.DISPLAY = process.env.DISPLAY ?? ':0';
      env.SW_SSH_PASSPHRASE = config.passphrase;
    } else {
      sshOpts.push('-o BatchMode=yes'); // no passphrase → never block on any prompt
    }
    env.GIT_SSH_COMMAND = `ssh ${sshOpts.join(' ')}`;

    await runGit(['init', '-q', '-b', config.branch], work, env);
    await copySiteInto(siteDir, work);
    await runGit(['add', '-A'], work, env);
    onProgress?.({ phase: 'committing' });
    await runGit(
      ['-c', 'user.name=SiteWright', '-c', 'user.email=deploy@sitewright.local', 'commit', '-q', '-m', `Deploy ${new Date().toISOString()}`],
      work,
      env,
    );
    onProgress?.({ phase: 'packing' });
    // `--progress` makes git print its progress although stderr is not a terminal; it is read line by line.
    // `--` stops option parsing so a repoUrl can never be read as a git flag (argument injection).
    let sent: { bytes?: number; elapsedMs?: number } = {};
    // Once everything is written the remote checks the push before it answers, and a slow hook may print nothing
    // meanwhile: it gets as long as an HTTPS push does.
    let idleMs = PUSH_STALL_MS;
    const read = pushProgressReader((p) => {
      if (p.phase === 'uploading' || p.phase === 'confirming') sent = { bytes: p.bytes, elapsedMs: p.elapsedMs };
      if (p.phase === 'confirming') idleMs = PUSH_ANSWER_MS;
      onProgress?.(p);
    });
    await runGit(['push', '--progress', '--force', '--', config.repoUrl, `HEAD:refs/heads/${config.branch}`], work, env, {
      timeoutMs: PUSH_MAX_MS,
      idleMs: () => idleMs,
      onStderrLine: read,
    });
    const commit = (await runGit(['rev-parse', 'HEAD'], work, env)).trim();
    return { protocol: 'git', branch: config.branch, commit, ...sent };
  } finally {
    // Independent cleanups — a failure removing the worktree must not strand the private key on disk.
    await rm(work, { recursive: true, force: true }).catch(() => {});
    await rm(sshDir, { recursive: true, force: true }).catch(() => {});
  }
}

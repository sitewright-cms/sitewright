import { mkdtemp, rm, cp, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import nodeFs from 'node:fs';
import * as git from 'isomorphic-git';
import { pushHttpClient } from './git-push-http.js';

/** Transient git-deploy config (decrypted at use; never persisted in plaintext). */
export interface GitDeployConfig {
  /** The remote repository — http(s) only (token auth). */
  repoUrl: string;
  /** The branch the built site is force-committed to. */
  branch: string;
  /** A personal-access token used for HTTPS auth (sent as the basic-auth username). */
  token: string;
}

/**
 * Live progress for the streaming git deploy, in this order:
 *  - `preparing`: the site is copied into a fresh worktree, then staged: `index` of `total` files;
 *  - `committing`;
 *  - `packing`: git lists and compresses what it will send (`total` files over HTTPS; over SSH, git's own
 *    `index` of `total` objects);
 *  - `uploading`: `bytes` sent so far, of `bytesTotal` over HTTPS (git over SSH reports no total, so there
 *    `index` of `total` counts objects), `elapsedMs` since the first byte, and over HTTPS `bytesPerSec` once the
 *    upload keeps time with the network (see below);
 *  - `confirming`: everything is sent, and the remote is unpacking it before it answers.
 */
export interface GitDeployProgress {
  phase: 'preparing' | 'committing' | 'packing' | 'uploading' | 'confirming';
  index?: number;
  total?: number;
  bytes?: number;
  bytesTotal?: number;
  elapsedMs?: number;
  bytesPerSec?: number;
}

/** The upload speed is the slope over this span… */
const RATE_WINDOW_MS = 3000;
/** …of samples taken this long after the first byte, once the send buffer's instant first MB are behind it. */
const RATE_SETTLE_MS = 1000;

/**
 * A request or an upload that moves nothing for this long is given up (isomorphic-git's `push` has no timeout of its
 * own). It used to be a cap on the WHOLE push, which failed a large site halfway through an upload that was moving.
 * It does not run while git packs the site, which is local work and can take a while on a large site.
 */
export const PUSH_STALL_MS = 60_000;
/** Once the whole pack is sent, the remote unpacks and checks it before it answers: on a large push, minutes. */
export const PUSH_ANSWER_MS = 5 * 60_000;
/** …and one that keeps trickling is given up after this long, so it cannot hold the project's deploy lock all day. */
export const PUSH_MAX_MS = 15 * 60_000;
/** Files staged per `git.add`, so staging reports its progress as it goes. */
const STAGE_BATCH = 50;
/** Upload progress is reported at most this often (plus its first and last byte). */
const PROGRESS_EVERY_MS = 100;

/** Result of a successful git deploy. */
export interface GitDeployResult {
  protocol: 'git';
  branch: string;
  /** The pushed commit SHA. */
  commit: string;
  /** What was sent, and how long the push took from its first byte to the remote's answer, when the transport knows. */
  bytes?: number;
  elapsedMs?: number;
}

/**
 * Copies the built site into a fresh git worktree, plus an empty `.nojekyll` at its root. GitHub Pages runs a
 * branch through Jekyll unless that file is there, and Jekyll leaves out every `_`-prefixed folder, so the site's
 * `_assets/` (its CSS, scripts and files) would 404 on every page. Other git hosts ignore the file. The site never
 * contains a `.git` of its own, so a plain recursive copy is safe.
 */
export async function copySiteInto(siteDir: string, worktree: string): Promise<void> {
  await cp(siteDir, worktree, { recursive: true });
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the caller's mkdtemp worktree
  await writeFile(join(worktree, '.nojekyll'), '');
}

/** Every file of a worktree, relative to it, without the worktree's own `.git`. */
async function worktreeFiles(dir: string): Promise<string[]> {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- the caller's mkdtemp worktree
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() || e.isSymbolicLink())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .filter((path) => path !== '.git' && !path.startsWith('.git/'))
    .sort();
}

/** Tunables for tests: how long a push may go without moving, wait for its answer, and take at all. */
export interface GitDeployOptions {
  stallMs?: number;
  answerMs?: number;
  maxMs?: number;
}

/**
 * Deploys a built site directory to a branch of a remote git repo by committing it as a SINGLE fresh
 * commit and force-pushing (gh-pages style — the branch always mirrors the latest build, no history
 * accumulation). Pure JS (isomorphic-git over HTTP), so no git binary is required in the image.
 *
 * Auth is an HTTPS personal-access token sent as the basic-auth USERNAME (the form GitHub accepts;
 * other providers may need a provider-specific username — a follow-up adds SSH + a username field).
 * The token is used transiently and never logged. Throws on connect/auth/push failure.
 */
export async function deployGit(
  siteDir: string,
  config: GitDeployConfig,
  onProgress?: (p: GitDeployProgress) => void,
  options: GitDeployOptions = {},
): Promise<GitDeployResult> {
  // A throwaway worktree: init → copy the built site → stage → commit → force-push.
  const dir = await mkdtemp(join(tmpdir(), 'sw-git-'));
  try {
    onProgress?.({ phase: 'preparing' });
    await git.init({ fs: nodeFs, dir, defaultBranch: config.branch });
    // Copy the built artifact INTO the worktree (alongside the fresh .git).
    await copySiteInto(siteDir, dir);
    // Staged in batches rather than as '.', so a site of many files shows how far staging has got.
    const files = await worktreeFiles(dir);
    onProgress?.({ phase: 'preparing', index: 0, total: files.length });
    for (let at = 0; at < files.length; at += STAGE_BATCH) {
      const batch = files.slice(at, at + STAGE_BATCH);
      await git.add({ fs: nodeFs, dir, filepath: batch });
      onProgress?.({ phase: 'preparing', index: at + batch.length, total: files.length });
    }
    onProgress?.({ phase: 'committing' });
    const commit = await git.commit({
      fs: nodeFs,
      dir,
      message: `Deploy ${new Date().toISOString()}`,
      author: { name: 'SiteWright', email: 'deploy@sitewright.local' },
    });
    const sent = await pushWithProgress(dir, config, files.length, onProgress, options);
    return { protocol: 'git', branch: config.branch, commit, ...sent };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Force-pushes the worktree's branch, reporting each step of the push and how many bytes have gone out. Gives up when a
 * request or the upload moves nothing for `stallMs`, when the remote has not answered `answerMs` after the last byte,
 * or after `maxMs` in all. Packing (between the ref advertisement and the first byte) is local work, so only the overall
 * cap runs then. Giving up aborts the request in flight, so a stalled upload does not keep sending after the deploy
 * has failed.
 */
async function pushWithProgress(
  dir: string,
  config: GitDeployConfig,
  fileCount: number,
  onProgress: ((p: GitDeployProgress) => void) | undefined,
  { stallMs = PUSH_STALL_MS, answerMs = PUSH_ANSWER_MS, maxMs = PUSH_MAX_MS }: GitDeployOptions,
): Promise<{ bytes: number; elapsedMs: number }> {
  const abort = new AbortController();
  // Once the push has settled (pushed, failed or given up), nothing may arm a timer or report progress: the deploy's
  // event stream has ended by then, and its lock is free for the next deploy.
  let settled = false;
  let fail: (err: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  const giveUp = (message: string): void => {
    abort.abort();
    fail(new Error(message));
  };
  let stall: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms: number, message: string): void => {
    clearTimeout(stall);
    if (!settled) stall = setTimeout(() => giveUp(message), ms);
  };
  const report = (p: GitDeployProgress): void => {
    if (!settled) onProgress?.(p);
  };
  const seconds = (ms: number): string => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
  const moved = (): void => wait(stallMs, `git push timed out: nothing was sent or received for ${seconds(stallMs)}`);
  const cap = setTimeout(() => giveUp(`git push timed out after ${seconds(maxMs)}`), maxMs);

  let startedAt = 0;
  let bytes = 0;
  let elapsedMs = 0;
  let reportedAt = 0;
  // ★ The speed is measured only after the first second. The first few MB go into the system's send buffer at once (a
  // 5.4 MB push was "sent" in 6 ms, at "904 MB/s", against a server reading 600 KB/s), so counting from the first byte
  // overstates it many times over. A small push therefore shows no speed until its answer gives the real one.
  const samples: Array<{ at: number; sent: number }> = [];
  const rateNow = (now: number): number | undefined => {
    while (samples.length > 1 && now - samples[0]!.at > RATE_WINDOW_MS) samples.shift();
    const first = samples[0];
    if (!first || now - first.at < 1000) return undefined;
    return Math.round(((bytes - first.sent) / (now - first.at)) * 1000);
  };
  const http = pushHttpClient({
    signal: abort.signal,
    onAdvertised: () => {
      clearTimeout(stall); // packing is local work: only the overall cap runs until the first byte
      report({ phase: 'packing', total: fileCount });
    },
    onSent: (sent, total) => {
      moved();
      const now = Date.now();
      if (sent === 0) startedAt = now;
      bytes = sent;
      elapsedMs = now - startedAt;
      if (sent === 0 || sent === total || now - reportedAt >= PROGRESS_EVERY_MS) {
        reportedAt = now;
        // Sampled with each report, so the window holds a few dozen points however fast the link.
        if (now - startedAt >= RATE_SETTLE_MS) samples.push({ at: now, sent });
        const bytesPerSec = rateNow(now);
        report({ phase: 'uploading', bytes: sent, bytesTotal: total, elapsedMs, ...(bytesPerSec !== undefined ? { bytesPerSec } : {}) });
      }
    },
    onUploaded: () => {
      wait(answerMs, `git push timed out: the remote did not answer within ${seconds(answerMs)} of receiving the whole push`);
      report({ phase: 'confirming', bytes, bytesTotal: bytes, elapsedMs });
    },
  });

  moved();
  const pushed = git.push({
    fs: nodeFs,
    http,
    dir,
    url: config.repoUrl,
    ref: config.branch,
    remoteRef: config.branch,
    force: true,
    onAuth: () => ({ username: config.token, password: '' }),
  });
  pushed.catch(() => {}); // after a give-up the aborted push still rejects: that must not go unhandled
  try {
    await Promise.race([pushed, failed]);
    // The push's time runs to the remote's answer: the last bytes may still have been on their way when the upload
    // looked done.
    elapsedMs = Date.now() - startedAt;
  } finally {
    settled = true;
    clearTimeout(stall);
    clearTimeout(cap);
    // A push that failed some other way (the remote refused it mid-upload) must not keep sending in the background.
    abort.abort();
  }
  return { bytes, elapsedMs };
}

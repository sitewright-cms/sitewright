import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHROME_PROFILE_PREFIX } from '../render/chrome-profile.js';

/** Prefix `buildForDeploy` gives every throwaway deploy payload (`mkdtemp`, so 0700). */
export const DEPLOY_TMP_PREFIX = 'sw-deploy-';

/**
 * Every temp-directory family the server creates, and so every one this sweep owns. Each is a throwaway
 * `mkdtemp` (0700) directly inside the OS temp dir, made for ONE job and removed by that job's `finally`
 * on success AND failure. This list exists only for the paths a `finally` cannot cover: a SIGKILL, an
 * out-of-memory kill, a host dying mid-job.
 *
 * ★ Complete by test: deploy-tmp.test.ts fails when a `mkdtemp` prefix in src/ is missing here. Until
 * 2026-12 only the first three were listed, so a crash mid-deploy left the deploy's SSH PRIVATE KEY
 * (`sw-ssh-`, `sw-rsync-`) in the temp dir for good, not just until the next restart.
 */
export const TMP_PREFIXES = [
  // Credentials: the reason this sweep exists.
  DEPLOY_TMP_PREFIX, // a deploy payload; a contactPhpSmtp form's sw-mail.config.php holds the SMTP password
  'sw-ssh-', // a git-over-SSH deploy's (or connection test's) private key, known_hosts and askpass
  'sw-rsync-', // an rsync deploy's private key, known_hosts and askpass
  // Disk: a built site, an upload or an archive each, from megabytes to the size of a whole site.
  'sw-git-',
  'sw-gitssh-',
  'sw-gittest-',
  'sw-rsync-test-',
  'sw-site-archive-',
  'sw-export-',
  'sw-worker-',
  'sw-project-import-',
  'sw-replace-',
  'sw-pagespeed-',
  CHROME_PROFILE_PREFIX, // its guard removes it when the server dies; this covers a host that died too
] as const;

/**
 * Age below which a deploy directory is assumed to belong to a deploy that is still running, and is
 * therefore left alone. A deploy is minutes, not hours — but this only has to be longer than the
 * slowest plausible one, and deleting a live payload mid-upload would be far worse than letting an
 * orphan sit a while longer.
 */
export const DEPLOY_TMP_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Removes the temp directories ({@link TMP_PREFIXES}) a previous run of the server left behind.
 *
 * WHY THIS EXISTS: two of them carry live credentials in plaintext: a deploy payload's
 * `sw-mail.config.php` (the project's SMTP password) and a deploy's SSH private key. Every job removes
 * its directory in a `finally`, so the normal success AND failure paths are already clean, but a
 * `finally` cannot run if the process is SIGKILLed, OOM killed, or the host dies mid-job. That leaves
 * the secret sitting in the OS temp dir indefinitely, and the rest as disk that is never given back
 * (a container restarted in place keeps its temp dir). Sweeping at boot bounds "indefinitely" to
 * "until the next restart".
 *
 * Deliberately conservative, because deleting a payload out from under a running deploy would break
 * a customer's site rather than protect it:
 *  - only directories whose name carries one of our own prefixes ({@link TMP_PREFIXES}), directly
 *    inside the OS temp dir;
 *  - only those older than {@link DEPLOY_TMP_MAX_AGE_MS};
 *  - never throws — a sweep failure must not stop the server from booting.
 *
 * Boot is also the safest moment to do this: THIS process has no deploy in flight by definition.
 */
export async function sweepOrphanedTempDirs(opts: {
  /** Override the directory scanned (tests). Defaults to the OS temp dir. */
  dir?: string;
  /** Override "now" (tests). */
  now?: number;
  maxAgeMs?: number;
  log?: (message: string) => void;
} = {}): Promise<{ removed: number }> {
  const base = opts.dir ?? tmpdir();
  const now = opts.now ?? Date.now();
  const maxAgeMs = opts.maxAgeMs ?? DEPLOY_TMP_MAX_AGE_MS;
  let removed = 0;

  let entries;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- the OS temp dir, or a test-owned dir
    entries = await readdir(base, { withFileTypes: true });
  } catch {
    return { removed: 0 }; // no temp dir / not readable — nothing to do, and never a boot failure
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !TMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
    const abs = join(base, entry.name);
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- abs is `${base}/${entry.name}`, both ours
      const info = await stat(abs);
      if (now - info.mtimeMs < maxAgeMs) continue; // young enough to be a live deploy — leave it
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- same, and prefix-gated above
      await rm(abs, { recursive: true, force: true });
      removed += 1;
      opts.log?.(`removed orphaned temp artifact ${entry.name}`);
    } catch {
      // A racing deploy may have removed it already, or it may not be ours to delete. Either way the
      // next boot tries again; one unreadable entry must not abort the rest of the sweep.
    }
  }
  return { removed };
}

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile, readdir, readFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweepOrphanedTempDirs, DEPLOY_TMP_PREFIX, TMP_PREFIXES, DEPLOY_TMP_MAX_AGE_MS } from '../src/publish/deploy-tmp.js';
import { CHROME_PROFILE_PREFIX } from '../src/render/chrome-profile.js';

// The last line of defence for what a job's `finally` cannot clean: a SIGKILL/OOM mid-job leaves its temp
// directory behind, and two kinds hold live credentials (a deploy payload's sw-mail.config.php, a deploy's
// SSH private key).

const HOUR = 60 * 60 * 1000;

describe('sweepOrphanedTempDirs', () => {
  let base: string;
  const NOW = 1_800_000_000_000;

  /** Creates a directory with a controlled mtime, optionally holding a credentials file. */
  async function payload(name: string, ageMs: number, withSecret = true): Promise<string> {
    const dir = join(base, name);
    await mkdir(dir, { recursive: true });
    if (withSecret) await writeFile(join(dir, 'sw-mail.config.php'), '<?php return array("pass"=>"s3cr3t");', 'utf8');
    const when = new Date(NOW - ageMs);
    await utimes(dir, when, when);
    return dir;
  }

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'sw-sweep-test-'));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('★ removes an aged payload, credentials and all', async () => {
    await payload(`${DEPLOY_TMP_PREFIX}abc123`, 12 * HOUR);
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW });
    expect(removed).toBe(1);
    expect(await readdir(base)).toEqual([]);
  });

  it('★ leaves a RECENT payload alone — it belongs to a deploy that is probably still running', async () => {
    // Deleting a live payload mid-upload would break a customer's site rather than protect it, so
    // the age floor is the whole safety argument for sweeping a shared temp dir at all.
    await payload(`${DEPLOY_TMP_PREFIX}live`, 5 * 60 * 1000);
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW });
    expect(removed).toBe(0);
    expect(await readdir(base)).toEqual([`${DEPLOY_TMP_PREFIX}live`]);
  });

  it('★ sweeps the ZIP families too, not just deploy payloads', async () => {
    // The site archive and the project export land in their own temp trees and are removed on every
    // normal path — but a `finally` cannot run through a SIGKILL, and "Download .zip" now renders on
    // demand for any never-published project, so the zip path runs often enough to matter.
    for (const prefix of TMP_PREFIXES) await payload(`${prefix}orphan`, 12 * HOUR, false);
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW });
    expect(removed).toBe(TMP_PREFIXES.length);
    expect(await readdir(base)).toEqual([]);
  });

  it('★ the age floor protects a live download, not just a live deploy', async () => {
    // A zip being streamed to a client right now is as destructive to delete as a payload mid-upload.
    for (const prefix of TMP_PREFIXES) await payload(`${prefix}inflight`, 5 * 60 * 1000, false);
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW });
    expect(removed).toBe(0);
    expect((await readdir(base)).length).toBe(TMP_PREFIXES.length);
  });

  it('touches nothing that is not ours, however old', async () => {
    await payload('sw-deploy', 99 * HOUR, false); // prefix is `sw-deploy-`; this is NOT a match
    await payload('other-tool-cache', 99 * HOUR, false);
    await writeFile(join(base, `${DEPLOY_TMP_PREFIX}file-not-dir`), 'x', 'utf8');
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW });
    expect(removed).toBe(0);
    expect((await readdir(base)).sort()).toEqual(
      ['other-tool-cache', 'sw-deploy', `${DEPLOY_TMP_PREFIX}file-not-dir`].sort(),
    );
  });

  it('sweeps every eligible payload and reports each one', async () => {
    await payload(`${DEPLOY_TMP_PREFIX}one`, 7 * HOUR);
    await payload(`${DEPLOY_TMP_PREFIX}two`, 8 * HOUR);
    await payload(`${DEPLOY_TMP_PREFIX}young`, 60 * 1000);
    const seen: string[] = [];
    const { removed } = await sweepOrphanedTempDirs({ dir: base, now: NOW, log: (m) => seen.push(m) });
    expect(removed).toBe(2);
    expect(seen).toHaveLength(2);
    expect(await readdir(base)).toEqual([`${DEPLOY_TMP_PREFIX}young`]);
  });

  it('never throws when the directory does not exist — a sweep failure must not block boot', async () => {
    await expect(sweepOrphanedTempDirs({ dir: join(base, 'nope'), now: NOW })).resolves.toEqual({ removed: 0 });
  });

  it('honours an explicit maxAge, and the default is hours not minutes', async () => {
    await payload(`${DEPLOY_TMP_PREFIX}x`, 30 * 60 * 1000);
    expect((await sweepOrphanedTempDirs({ dir: base, now: NOW, maxAgeMs: 10 * 60 * 1000 })).removed).toBe(1);
    expect(DEPLOY_TMP_MAX_AGE_MS).toBeGreaterThanOrEqual(HOUR);
  });
});

describe('TMP_PREFIXES', () => {
  it('★ names every temp-directory family the server creates: a new mkdtemp prefix fails here until it is listed', async () => {
    // Until 2026-12 the sweep listed 3 of 14 families, and a crash mid-deploy left an SSH private key in the
    // temp dir for good. A list kept by hand drifts; this keeps it complete.
    const src = join(dirname(fileURLToPath(import.meta.url)), '../src');
    const literal = /mkdtemp(?:Sync)?\(\s*join\([^,]+,\s*['"`]([^'"`]+)['"`]\s*\)/g;
    const found = new Map<string, string>();
    const unreadable: string[] = [];
    for (const name of await readdir(src, { recursive: true })) {
      if (!name.endsWith('.ts')) continue;
      const text = await readFile(join(src, name), 'utf8');
      const calls = text.match(/\bmkdtemp(?:Sync)?\(/g)?.length ?? 0;
      const literals = [...text.matchAll(literal)].map((m) => m[1]!);
      for (const prefix of literals) found.set(prefix, relative(src, join(src, name)));
      // A call in a form this scan cannot read would slip past it: only chrome-profile.ts may (its prefix is
      // a constant, checked below).
      if (calls !== literals.length && !name.endsWith('chrome-profile.ts')) unreadable.push(name);
    }
    expect(unreadable, 'mkdtemp calls whose prefix this guard cannot read').toEqual([]);
    expect(found.size, 'the scan found the known families (presence guard)').toBeGreaterThanOrEqual(13);
    const missing = [...found].filter(([prefix]) => !(TMP_PREFIXES as readonly string[]).includes(prefix));
    expect(missing, 'temp dirs the boot sweep would never remove').toEqual([]);
    expect(TMP_PREFIXES).toContain(CHROME_PROFILE_PREFIX);
  });

  it('no prefix sweeps a directory it does not own', () => {
    // The test-run directories share the temp dir with the server's in development.
    for (const prefix of TMP_PREFIXES) expect('sw-test-run-123-api-abcdef'.startsWith(prefix), prefix).toBe(false);
    for (const prefix of TMP_PREFIXES) expect('sw-api-test-run-123-abcdef'.startsWith(prefix), prefix).toBe(false);
  });
});

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, inject } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Client } from '@libsql/client';
import { createDb, runMigrations, type Database } from '../src/db/client.js';
import { users } from '../src/db/schema.js';
import { setPlatformRole } from '../src/repo/accounts.js';

// Every file DB created below + its libsql client, so each is closed and unlinked when the suite
// ends. Without this, makeTestDb() leaked a ~2 MB SQLite file (plus its -wal/-shm siblings) into
// the OS temp dir PERMANENTLY — ~100k files / ~22 GB had accumulated across runs before this.
const createdDbs: Array<{ file: string; client: Client }> = [];

// Close the client first (releases the main + -wal/-shm handles), THEN unlink the file and its
// siblings. splice(0) drains the list so the afterAll and process-exit calls are idempotent;
// the close() try/catch and rmSync(force) never throw on an already-closed/already-gone db.
// libsql's client.close() is synchronous, so this is safe to run from an 'exit' handler too.
function cleanupCreatedDbs(): void {
  for (const { file, client } of createdDbs.splice(0)) {
    try {
      client.close();
    } catch {
      /* already closed */
    }
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
  }
}

// Prompt cleanup when the test file's suite finishes, plus a worker-exit backstop so a
// crashed/aborted suite (afterAll never runs) still can't leak. Both call the same idempotent drain.
afterAll(cleanupCreatedDbs);
process.once('exit', cleanupCreatedDbs);

// ★ Neither of those runs when the run is KILLED (Ctrl-C, `timeout`, turbo cancelling the task): the
// worker dies with every database it has open. Measured: one SIGINT mid-run left 162 of them behind,
// one SIGTERM 95. So the files live in this run's own directory, which test/global-setup.ts deletes
// from the main vitest process, and which a later run sweeps if even that process was killed. The
// OS temp dir is only the fallback for a config without that global setup.
const testDbDir: string = inject('testDbDir') ?? tmpdir();

/**
 * A fresh, migrated database for a test. Uses a unique temp **file** DB: file
 * databases are shared across every connection the driver opens (migrate vs
 * queries) — unlike libsql `:memory:`, which is per-connection — and it matches
 * how the deployed container runs. The file (and its -wal/-shm siblings) is
 * closed and unlinked when the suite ends; see {@link cleanupCreatedDbs}. It is
 * created in this run's own directory, so a killed run's files are still deleted.
 */
export async function makeTestDb(): Promise<Database> {
  const file = join(testDbDir, `sw-api-test-${randomUUID()}.db`);
  const { db, client } = await createDb(`file:${file}`);
  createdDbs.push({ file, client });
  await runMigrations(db);
  return db;
}

/**
 * The files makeTestDb() has created in THIS worker and not yet deleted, newest last. For testing the
 * harness itself: the run directory is shared by every worker of the run, so listing it would also
 * show other test files' databases.
 */
export function liveTestDbFiles(): string[] {
  return createdDbs.map((d) => d.file);
}

/**
 * Grants instance-admin to an existing user by email — the only admin mechanism (a persisted
 * `platform_role='admin'`; there is no env email allowlist). Tests register the user via
 * `/auth/register`, then call this to promote them.
 */
export async function promoteToAdmin(db: Database, email: string): Promise<void> {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email.toLowerCase()));
  if (!u) throw new Error(`promoteToAdmin: no user "${email}"`);
  await setPlatformRole(db, u.id, 'admin');
}

/**
 * Decode the `<script data-sw-f>` blob a published/previewed page carries: `{ b: base, p: projectId,
 * v?: preview }`. The form endpoint is deliberately NOT written into the markup, so the only honest way
 * to assert that publish put the right base there is to decode what it actually emitted. Asserting the
 * encoded string instead would pin a byte sequence nobody can read in a diff — and would keep passing
 * if the value inside went wrong.
 */
export function formApiBlob(html: string): Record<string, unknown> {
  const m = /atob\("([A-Za-z0-9+/=]+)"\)/.exec(html);
  if (!m) throw new Error('no form-API blob in the page (expected a <script data-sw-f> atob payload)');
  return JSON.parse(Buffer.from(m[1]!, 'base64').toString('utf8')) as Record<string, unknown>;
}

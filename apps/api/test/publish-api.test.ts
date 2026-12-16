import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { registerAccount } from '../src/repo/accounts.js';
import { ContentRepository } from '../src/repo/content.js';

let app: FastifyInstance;
let db: Awaited<ReturnType<typeof makeTestDb>>;
let publishRoot: string;

beforeEach(async () => {
  publishRoot = await mkdtemp(join(tmpdir(), 'sw-sites-'));
  db = await makeTestDb();
  app = await createApp({ db, publishRoot });
  await app.ready();
});
afterEach(async () => {
  await rm(publishRoot, { recursive: true, force: true });
});

function token(res: { cookies: Array<{ name: string; value: string }> }): string {
  const t = res.cookies.find((c) => c.name === 'sw_session')?.value;
  if (!t) throw new Error('no session cookie');
  return t;
}

async function setup(email: string, slug = 'site') {
  // Project creation is agency-staff-only now; seed the creator as `developer` (agency staff). The
  // register route is invite-only, so seed via the repo, then log in for a session cookie.
  await registerAccount(db, email, 'Pw-secret-1', { platformRole: 'developer' });
  const t = token(await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } }));
  const proj = await app.inject({ method: 'POST', url: `/projects`, cookies: { sw_session: t }, payload: { name: 'Site', slug } });
  const projectId = (proj.json() as { project: { id: string } }).project.id;
  return { t, projectId, slug };
}

const homePage = {
  id: 'home',
  path: '',
  title: 'Home',
  root: { id: 'r', type: 'Section', children: [{ id: 'h', type: 'Heading', props: { text: 'Live Site' } }] },
};

describe('publish API', () => {
  it('reports the publish dirty signal (content changed since the last release)', async () => {
    const { t, projectId } = await setup('dirty@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    const statusDirty = async () =>
      (await app.inject({ method: 'GET', url: `${base}/publish`, cookies })).json() as { dirty: boolean };

    // Content exists but was never published → dirty.
    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });
    expect((await statusDirty()).dirty).toBe(true);

    // Publishing clears it (the POST response + the status both report clean).
    const pub = await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    expect((pub.json() as { dirty: boolean }).dirty).toBe(false);
    expect((await statusDirty()).dirty).toBe(false);

    // A later content edit makes it dirty again…
    await app.inject({
      method: 'PUT',
      url: `${base}/content/page/home`,
      cookies,
      payload: { ...homePage, title: 'Home (edited)' },
    });
    expect((await statusDirty()).dirty).toBe(true);

    // …and re-publishing clears it once more.
    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    expect((await statusDirty()).dirty).toBe(false);
  });

  it('★ DELETING a page makes the site dirty — a maximum over surviving rows cannot see a delete', async () => {
    // The signal was `max(content.updated_at) > release.published_at`. A delete REMOVES the row, so
    // the maximum stays wherever it was and the site read CLEAN with the deleted page still being
    // served — measured on a live instance before this fix. `previewContentVersion` already counted
    // rows for exactly this reason; the publish signal records the deletion time instead.
    const { t, projectId } = await setup('deldirty@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    const statusDirty = async () =>
      (await app.inject({ method: 'GET', url: `${base}/publish`, cookies })).json() as { dirty: boolean };

    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });
    await app.inject({
      method: 'PUT',
      url: `${base}/content/page/about`,
      cookies,
      payload: { ...homePage, id: 'about', path: 'about', title: 'About' },
    });
    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    expect((await statusDirty()).dirty).toBe(false);

    // Remove a page. Nothing was UPDATED, so the old signal saw nothing at all.
    const del = await app.inject({ method: 'DELETE', url: `${base}/content/page/about`, cookies });
    expect(del.statusCode).toBe(204);
    expect((await statusDirty()).dirty).toBe(true);

    // Publishing clears it again, so the marker cannot latch the site dirty forever.
    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    expect((await statusDirty()).dirty).toBe(false);
  });

  it('★ an edit to a SHARED snippet makes the sites that use it dirty, and no others', async () => {
    const user = await setup('uses@acme.test', 'uses');
    const other = await setup('other@acme.test', 'other');
    await registerAccount(db, 'admin@acme.test', 'Pw-secret-1', { platformRole: 'admin' });
    const admin = token(await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'admin@acme.test', password: 'Pw-secret-1' } }));
    const shared = async (name: string, source: string) => {
      const res = await app.inject({ method: 'PUT', url: `/admin/global/snippet/${name}`, cookies: { sw_session: admin }, payload: { id: name, name, source } });
      expect(res.statusCode).toBe(200);
    };
    const status = async (p: { t: string; projectId: string }) =>
      (await app.inject({ method: 'GET', url: `/projects/${p.projectId}/publish`, cookies: { sw_session: p.t } })).json() as { dirty: boolean; latestContentAt: string };

    await shared('promo', '<p>Old offer</p>');
    for (const [p, source] of [[user, '<div>{{> promo}}</div>'], [other, '<div>No offer here</div>']] as const) {
      const base = `/projects/${p.projectId}`;
      const cookies = { sw_session: p.t };
      expect((await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: { ...homePage, source } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: `${base}/publish`, cookies })).statusCode).toBe(200);
      expect((await status(p)).dirty).toBe(false);
    }
    const before = await status(user);

    await shared('unrelated', '<p>Nobody includes this</p>');
    expect((await status(user)).dirty).toBe(false);

    // That unused edit stays newer than the site's own content, and the editor polls: the site's sources are
    // read once for it, not on every poll.
    const reads = vi.spyOn(ContentRepository.prototype, 'list');
    await status(user);
    expect(reads.mock.calls.filter(([, kind]) => kind === 'page' || kind === 'snippet')).toEqual([]);
    reads.mockRestore();

    await shared('promo', '<p>New offer</p>');
    const after = await status(user);
    expect(after.dirty).toBe(true);
    // The per-target "changes to deploy" hint compares this timestamp, so it has to move as well.
    expect(Date.parse(after.latestContentAt)).toBeGreaterThan(Date.parse(before.latestContentAt));
    expect((await status(other)).dirty).toBe(false);

    await app.inject({ method: 'POST', url: `/projects/${user.projectId}/publish`, cookies: { sw_session: user.t } });
    expect((await status(user)).dirty).toBe(false);
  });

  it('★ publishes the text colour a project sets on a brand colour, in the page and in the stylesheet', async () => {
    const { t, projectId, slug } = await setup('textcolour@acme.test', 'textcolour');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    const settings = (await app.inject({ method: 'GET', url: `${base}/content/settings/settings`, cookies })).json() as { item: { identity: { colors: Record<string, string> } } };
    const colors = { ...settings.item.identity.colors, primary: '#12262c', 'primary-content': '#f5c542', secondary: '#1f4e8c' };
    const put = await app.inject({ method: 'PUT', url: `${base}/content/settings/settings`, cookies, payload: { ...settings.item, identity: { ...settings.item.identity, colors } } });
    expect(put.statusCode).toBe(200);
    const source = '<div class="p-4"><a class="btn btn-primary">Go</a><p class="bg-primary text-primary-content">On brand</p><p class="bg-secondary text-secondary-content">x</p></div>';
    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: { ...homePage, source } });
    expect((await app.inject({ method: 'POST', url: `${base}/publish`, cookies })).statusCode).toBe(200);

    const files = (await readdir(publishRoot, { recursive: true })).filter((f) => f.includes(slug));
    const read = async (end: string) => readFile(join(publishRoot, files.find((f) => f.endsWith(end) && !f.includes('404'))!), 'utf8');
    // The inline tokens: whichever declaration comes last is the one that applies.
    const inline = [...(await read('index.html')).matchAll(/--sw-color-(primary|secondary)-content:\s*([^;}]+)/g)];
    expect(inline.filter((m) => m[1] === 'primary').at(-1)?.[2]).toBe('#f5c542');
    expect(inline.filter((m) => m[1] === 'secondary').at(-1)?.[2]).toBe('#ffffff'); // not set → still derived
    expect(await read('styles.css')).toMatch(/--color-primary-content:\s*#f5c542/);
  });

  it('deleting a NON-publishable kind leaves the site clean', async () => {
    // A deploy target is a credential, not something a visitor can see. Marking the site dirty for it
    // would be a claim the author cannot clear except by publishing something that did not change.
    //
    // Its routes only exist when the instance has an encryption key (credentials are encrypted at
    // rest), so this test needs its own app — the shared one is built without one.
    await app.close();
    app = await createApp({ db, publishRoot, encryptionKey: randomBytes(32) });
    await app.ready();
    const { t, projectId } = await setup('deltarget@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    const statusDirty = async () =>
      (await app.inject({ method: 'GET', url: `${base}/publish`, cookies })).json() as { dirty: boolean };

    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });
    const made = await app.inject({
      method: 'POST',
      url: `${base}/deploy-targets`,
      cookies,
      payload: { name: 'Local Hosting', protocol: 'local' },
    });
    expect(made.statusCode).toBeLessThan(300);
    const targetId = (made.json() as { target: { id: string } }).target.id;
    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    expect((await statusDirty()).dirty).toBe(false);

    await app.inject({ method: 'DELETE', url: `${base}/deploy-targets/${targetId}`, cookies });
    expect((await statusDirty()).dirty).toBe(false);
  });

  it('★ publishing STAMPS the local deploy target — otherwise its dot never clears', async () => {
    // For a Local Hosting target, POST /publish IS the deploy: there is no separate upload step. But
    // only the remote deploy path recorded `lastDeployedAt`, so a local target kept a null timestamp
    // forever — and the editor reads "never deployed" as "there is certainly something to send". Every
    // locally-hosted project therefore showed "changes to deploy" permanently, seconds after publishing.
    // Reproduced on the live :2003 instance, where all four client sites are locally hosted.
    await app.close();
    app = await createApp({ db, publishRoot, encryptionKey: randomBytes(32) });
    await app.ready();
    const { t, projectId } = await setup('localstamp@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };

    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });
    const made = await app.inject({
      method: 'POST',
      url: `${base}/deploy-targets`,
      cookies,
      payload: { name: 'Local Hosting', protocol: 'local' },
    });
    expect(made.statusCode).toBeLessThan(300);
    const targetId = (made.json() as { target: { id: string } }).target.id;

    const targetNow = async () => {
      const res = await app.inject({ method: 'GET', url: `${base}/deploy-targets`, cookies });
      const items = (res.json() as { items: Array<{ id: string; lastDeployedAt?: string | null }> }).items;
      return items.find((x) => x.id === targetId)!;
    };
    expect((await targetNow()).lastDeployedAt ?? null).toBeNull(); // never deployed yet

    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    const after = (await targetNow()).lastDeployedAt ?? null;
    expect(after, 'a local publish must record itself on the target').not.toBeNull();
    expect(Date.parse(after!)).toBeGreaterThan(0);
  });

  it('exports a zip WITHOUT a prior publish — the archive route never refuses', async () => {
    // ★ A zip download is the manual deployment path, so it has to work for the project that has no
    // deploy target and has never published — that is exactly who needs it. It used to 409 here.
    const { t, projectId } = await setup('a@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });

    const isZip = (res: { statusCode: number; headers: Record<string, unknown>; rawPayload: Buffer }) => {
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/zip');
      expect(String(res.headers['content-disposition'])).toContain('.zip');
      // PK zip magic bytes.
      expect(res.rawPayload[0]).toBe(0x50);
      expect(res.rawPayload[1]).toBe(0x4b);
    };

    // Never published, no deploy target: the route renders fresh into a temp dir and streams it.
    isZip(await app.inject({ method: 'GET', url: `${base}/publish/archive`, cookies }));

    // …and once published it still works, now off the retained build.
    await app.inject({ method: 'POST', url: `${base}/publish`, cookies });
    isZip(await app.inject({ method: 'GET', url: `${base}/publish/archive`, cookies }));
  });

  it('validates deploy config and builds fresh at deploy time (no prior publish required)', async () => {
    const { t, projectId } = await setup('a@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });

    // An unknown protocol is rejected by config validation, before any build/connection → 400.
    const bad = await app.inject({
      method: 'POST',
      url: `${base}/publish/deploy`,
      cookies,
      payload: { protocol: 'telnet', host: 'h', user: 'u', password: 'p' },
    });
    expect(bad.statusCode).toBe(400);

    // A valid config WITHOUT a prior publish: the route now BUILDS fresh then attempts the connection
    // (build-at-deploy-time). A bogus host can't connect → 502 (the old "publish first" 409 is gone).
    const fresh = await app.inject({
      method: 'POST',
      url: `${base}/publish/deploy`,
      cookies,
      payload: { protocol: 'ftp', host: 'nonexistent.invalid', user: 'u', password: 'p' },
    });
    expect(fresh.statusCode).toBe(502);
  });

  it('leaves NO temp artifacts behind — the throwaway build dir and the zip are both reaped', async () => {
    // ★ The archive route creates up to TWO temp trees per request: `sw-deploy-*` (the fresh render,
    // when there is no retained build) and `sw-site-archive-*` (the zip itself). Dropping the publish
    // precondition means the render path now runs for EVERY never-published project, so a leak here
    // would accumulate per download rather than being a rare case. Counted, not assumed.
    //
    // ★★ Counted in a PRIVATE temp dir, not the shared one. `os.tmpdir()` re-reads TMPDIR on every
    // call, so pointing it at our own directory makes the check hermetic. Scanning the real temp dir
    // is what a first version did, and it is a race: ten other api test files drive deploy/archive
    // paths that create `sw-deploy-*` concurrently, and vitest runs each file in its own process.
    // On a fast machine the window is too small to notice; on a 2-core CI runner it caught a NEIGHBOUR'S
    // directory and failed as though this route had leaked it.
    const { t, projectId } = await setup('a@acme.test');
    const base = `/projects/${projectId}`;
    const cookies = { sw_session: t };
    await app.inject({ method: 'PUT', url: `${base}/content/page/home`, cookies, payload: homePage });

    const scratch = await mkdtemp(join(tmpdir(), 'sw-leakcheck-'));
    const saved = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      const zip = await app.inject({ method: 'GET', url: `${base}/publish/archive`, cookies });
      expect(zip.statusCode).toBe(200);
      // ★ The zip is reaped on the response's `close`, which fires AFTER the request resolves — so
      // read once and you are reading too early, and the first version of this test passed only
      // because it was looking at the wrong (shared) directory. Poll for the reap instead: a real
      // leak never empties, so the bound is what distinguishes "slow" from "leaked".
      let leaked = await readdir(scratch);
      for (let i = 0; i < 50 && leaked.length > 0; i++) {
        await new Promise((r) => setTimeout(r, 100));
        leaked = await readdir(scratch);
      }
      expect(leaked, `leaked temp artifacts: ${leaked.join(', ')}`).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = saved;
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it('forbids exporting another tenant’s archive', async () => {
    const a = await setup('a@acme.test', 'site-a');
    const b = await setup('b@globex.test', 'site-b');
    const res = await app.inject({
      method: 'GET',
      url: `/projects/${a.projectId}/publish/archive`,
      cookies: { sw_session: b.t },
    });
    expect(res.statusCode).toBe(403);
  });

  it('forbids deploying another tenant’s project', async () => {
    const a = await setup('a@acme.test', 'site-a');
    const b = await setup('b@globex.test', 'site-b');
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${a.projectId}/publish/deploy`,
      cookies: { sw_session: b.t },
      payload: { protocol: 'ftp', host: 'h', user: 'u', password: 'p' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('requires authentication and tenant membership', async () => {
    const a = await setup('a@acme.test', 'site-a');
    const b = await setup('b@globex.test', 'site-b');

    const unauth = await app.inject({ method: 'POST', url: `/projects/${a.projectId}/publish` });
    expect(unauth.statusCode).toBe(401);

    const crossTenant = await app.inject({
      method: 'POST',
      url: `/projects/${a.projectId}/publish`,
      cookies: { sw_session: b.t },
    });
    expect(crossTenant.statusCode).toBe(403);
  });

  it('404s for an unpublished site and rejects path traversal in the serve route', async () => {
    const { slug } = await setup('a@acme.test');
    const notPublished = await app.inject({ method: 'GET', url: `/sites/${slug}/` });
    expect(notPublished.statusCode).toBe(404);

    // A traversal attempt resolves outside the site dir → 404 (never escapes).
    const traversal = await app.inject({ method: 'GET', url: `/sites/${slug}/..%2f..%2frelease` });
    expect([404]).toContain(traversal.statusCode);
  });
});

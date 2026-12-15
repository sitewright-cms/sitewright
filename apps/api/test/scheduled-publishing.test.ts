import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import type { Scheduler } from '../src/schedule/scheduler.js';
import { ScheduleRunsRepository, SCHEDULE_LIMITS } from '../src/schedule/runs.js';
import { ContentRepository } from '../src/repo/content.js';

// SCHEDULED PUBLISHING end to end, through the real API: a real build, a real Local Hosting publish, the real
// scheduler and its database. Only the remote UPLOAD is faked (as in deploy-live-catalog.test.ts): it records
// which pages it was handed, can be made to fail, or to hang until released.

const upload = vi.hoisted(() => ({
  fail: false,
  calls: [] as string[][],
  gate: null as Promise<void> | null,
}));
vi.mock('../src/publish/adapters.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/publish/adapters.js')>();
  return {
    ...actual,
    deploySite: vi.fn(async (dir: string) => {
      const { readdir: list } = await import('node:fs/promises');
      upload.calls.push(((await list(dir, { recursive: true })) as string[]).filter((f) => f.endsWith('index.html')).sort());
      if (upload.gate) await upload.gate;
      if (upload.fail) throw new Error('connect ECONNREFUSED 203.0.113.9:22');
      return { protocol: 'sftp', files: 1, uploaded: 1, skipped: 0, removed: 0, strategy: 'full', bytes: 1 };
    }),
  };
});

const HOST = 'allowed.example.com';
const HOUR = 60 * 60 * 1000;
const later = (ms: number) => new Date(Date.now() + ms);
const iso = (d: Date) => d.toISOString();

let h: Harness;
let owner: TestClient;
let scheduler: Scheduler;
let publishRoot: string;
let projectId: string;
let base: string;
const slug = 'shop';

const page = (id: string, path: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  path,
  title,
  root: { id: `r-${id}`, type: 'Section' },
  source: `<section><h1>${title}</h1></section>`,
  ...extra,
});

async function put(kind: string, id: string, body: unknown, client: TestClient = owner) {
  const res = await client.put(`${base}/content/${kind}/${id}`, body);
  if (res.statusCode !== 200) throw new Error(`put ${kind}/${id} → ${res.statusCode}: ${res.body}`);
  return res.json() as { item: Record<string, unknown> };
}
const get = async (kind: string, id: string, q = '') => ((await owner.get(`${base}/content/${kind}/${id}${q}`)).json() as { item: Record<string, unknown> }).item;
const schedule = async () =>
  (await owner.get(`${base}/schedule`)).json() as {
    timeZone: string | null;
    upcoming: Array<{ entityId: string; action: string; at: string; label: string; kind: string }>;
    runs: Array<{ id: string; state: string; items: Array<{ entityId: string; action: string }>; targets: Array<{ name: string; ok: boolean; error?: string }>; attempts: number; lastError: string | null }>;
  };
const localPage = async (path: string) =>
  stat(join(publishRoot, slug, path, 'index.html')).then(
    () => true,
    () => false,
  );

async function addSftpTarget(): Promise<string> {
  const res = await owner.post(`${base}/deploy-targets`, { name: 'Webspace', protocol: 'sftp', host: HOST, user: 'deployer', password: 'pw', remoteDir: '/var/www' });
  if (res.statusCode !== 201) throw new Error(`target: ${res.statusCode} ${res.body}`);
  return (res.json() as { target: { id: string } }).target.id;
}

async function apiKey(capabilities: string[]): Promise<TestClient> {
  const res = await owner.post(`${base}/api-keys`, { name: 'agent', role: 'owner', capabilities, expiresInDays: 1 });
  if (res.statusCode !== 201) throw new Error(`api key: ${res.statusCode} ${res.body}`);
  const token = (res.json() as { token: string }).token;
  const inject: TestClient['inject'] = (o) => h.app.inject({ ...o, headers: { ...(o.headers ?? {}), authorization: `Bearer ${token}` } });
  return {
    ...owner,
    inject,
    get: (url) => inject({ method: 'GET', url }),
    post: (url, payload) => inject({ method: 'POST', url, payload: payload as never }),
    put: (url, payload) => inject({ method: 'PUT', url, payload: payload as never }),
  };
}

beforeEach(async () => {
  upload.fail = false;
  upload.calls = [];
  upload.gate = null;
  publishRoot = await mkdtemp(join(tmpdir(), 'sw-sched-'));
  h = await makeHarness({ publishRoot, deployAllowedHosts: [HOST], onScheduler: (s) => (scheduler = s) });
  owner = await h.signup();
  projectId = await owner.createProject('Shop', slug);
  base = `/projects/${projectId}`;
  await put('page', 'home', page('home', '', 'Home'));
});

afterEach(async () => {
  await h.close();
  await rm(publishRoot, { recursive: true, force: true });
});

describe('★★ a page goes live at its moment', () => {
  it('settled, deployed to EVERY target with the page in it, and recorded — by "Schedule", not a member', async () => {
    await addSftpTarget();
    const goLive = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(goLive) }));
    expect((await schedule()).upcoming).toEqual([{ kind: 'page', scope: '', entityId: 'launch', label: 'Launch', action: 'publish', at: iso(goLive) }]);

    await scheduler.tick(new Date(goLive.getTime() - 1)); // a millisecond early: nothing
    expect((await schedule()).runs).toEqual([]);
    expect(upload.calls).toEqual([]);

    await scheduler.tick(goLive);
    const launch = await get('page', 'launch');
    expect(launch.status).toBe('published');
    expect(launch).not.toHaveProperty('publishAt');
    // Local Hosting first, then the webspace — each with the page in the build.
    expect(await localPage('launch')).toBe(true);
    expect(upload.calls).toEqual([['index.html', 'launch/index.html']]);
    const s = await schedule();
    expect(s.upcoming).toEqual([]);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toMatchObject({ state: 'done', attempts: 1, lastError: null, items: [{ entityId: 'launch', action: 'publish' }] });
    expect(s.runs[0]?.targets.map((t) => `${t.name}:${t.ok}`)).toEqual(['Local Hosting:true', 'Webspace:true']);

    const revisions = (await owner.get(`${base}/content/page/launch/revisions`)).json() as { items: Array<{ note: string | null; author: { scheduled?: boolean; isYou: boolean } }> };
    expect(revisions.items[0]).toMatchObject({ note: 'Went live as scheduled', author: { scheduled: true, isYou: false } });

    // Both targets are current: the editor's "changes to deploy" is off.
    const targets = (await owner.get(`${base}/deploy-targets`)).json() as { items: Array<{ lastDeployedAt?: string }> };
    expect(targets.items.every((t) => typeof t.lastDeployedAt === 'string')).toBe(true);

    // Nothing left to do: another pass deploys nothing.
    await scheduler.tick(later(HOUR + 60_000));
    expect(upload.calls).toHaveLength(1);
  });

  it('a take-down and an entry going live in the same pass: one deploy carries both', async () => {
    const at = later(HOUR);
    await put('dataset', 'posts', { id: 'posts', slug: 'posts', name: 'Posts', fields: [{ name: 'title', type: 'text' }] });
    await put('entry', 'post_1', { dataset: 'posts', status: 'draft', publishAt: iso(at), values: { title: 'Winter sale starts' } });
    await put('page', 'news', page('news', 'news', 'News', { source: '<section>{{#each dataset.posts}}<p class="post">{{this.title}}</p>{{/each}}</section>' }));
    await put('page', 'autumn', page('autumn', 'autumn', 'Autumn sale', { unpublishAt: iso(at) }));
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    expect(await localPage('autumn')).toBe(true);

    await scheduler.tick(at);
    expect((await get('page', 'autumn')).status).toBe('draft');
    expect((await get('entry', 'post_1', '?dataset=posts')).status).toBe('published');
    expect(await localPage('autumn')).toBe(false); // the news page read below is the presence guard
    expect(await readFile(join(publishRoot, slug, 'news', 'index.html'), 'utf8')).toContain('Winter sale starts');
    const runs = (await schedule()).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]?.items.map((i) => `${i.entityId}:${i.action}`).sort()).toEqual(['autumn:unpublish', 'post_1:publish']);
  });

  it('a project with no deploy target: the page still goes live (in the editor and the preview); nothing is deployed', async () => {
    const bare = await owner.createProject('Bare', 'bare', { localHosting: false });
    const at = later(HOUR);
    const res = await owner.put(`/projects/${bare}/content/page/launch`, page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(at) }));
    expect(res.statusCode).toBe(200);
    await scheduler.tick(at);
    expect(((await owner.get(`/projects/${bare}/content/page/launch`)).json() as { item: { status: string } }).item.status).toBe('published');
    const s = (await owner.get(`/projects/${bare}/schedule`)).json() as { runs: Array<{ state: string; targets: unknown[] }> };
    expect(s.runs[0]).toMatchObject({ state: 'done', targets: [] });
  });
});

describe('★ failures, waits and recovery', () => {
  it('a webspace that refuses: retried alone, then failed and said why; Retry in the editor deploys it', async () => {
    await addSftpTarget();
    upload.fail = true;
    const at = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(at) }));
    await scheduler.tick(at);
    let run = (await schedule()).runs[0]!;
    expect(run).toMatchObject({ state: 'pending', attempts: 1 });
    expect(run.targets.map((t) => `${t.name}:${t.ok}`)).toEqual(['Local Hosting:true', 'Webspace:false']);
    expect(run.lastError).toMatch(/^Webspace: /);
    // The page went live where it could: Local Hosting serves it already.
    expect(await localPage('launch')).toBe(true);

    for (let i = 1; i <= SCHEDULE_LIMITS.backoffMs.length; i += 1) await scheduler.tick(later(HOUR * (1 + i)));
    run = (await schedule()).runs[0]!;
    expect(run).toMatchObject({ state: 'failed', attempts: 1 + SCHEDULE_LIMITS.backoffMs.length });
    expect(upload.calls).toHaveLength(1 + SCHEDULE_LIMITS.backoffMs.length);

    // Retry needs `deploy`, and only a failed run of this project can be retried.
    const reader = await apiKey(['content:read']);
    const readerView = (await reader.get(`${base}/schedule`)).json() as { runs: Array<{ lastError: string; targets: Array<{ name: string; ok: boolean; error?: string }> }> };
    // A read-only token sees WHICH target failed, not the server's answer (it can name hosts, users, paths).
    expect(readerView.runs[0]?.targets.find((t) => !t.ok)).toEqual(expect.not.objectContaining({ error: expect.anything() }));
    expect(JSON.stringify(readerView)).not.toContain(HOST);
    expect((await owner.get(`${base}/schedule`)).body).toContain(HOST);
    expect((await reader.post(`${base}/schedule/runs/${run.id}/retry`)).statusCode).toBe(403);
    expect((await owner.post(`${base}/schedule/runs/nope/retry`)).statusCode).toBe(404);

    upload.fail = false;
    expect((await owner.post(`${base}/schedule/runs/${run.id}/retry`)).statusCode).toBe(200);
    await vi.waitFor(async () => expect((await schedule()).runs[0]).toMatchObject({ state: 'done', lastError: null }));
    // Only the webspace was deployed again; Local Hosting had taken it the first time.
    expect(upload.calls).toHaveLength(2 + SCHEDULE_LIMITS.backoffMs.length);
  });

  it('★ a deploy from the editor is running: the scheduled one waits for it, and that costs no attempt', async () => {
    const targetId = await addSftpTarget();
    let release!: () => void;
    upload.gate = new Promise<void>((r) => (release = r));
    const manual = owner.post(`${base}/deploy-targets/${targetId}/deploy`, {});
    await vi.waitFor(() => expect(upload.calls).toHaveLength(1));

    const at = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(at) }));
    await scheduler.tick(at);
    expect((await schedule()).runs[0]).toMatchObject({ state: 'pending', attempts: 0 });

    upload.gate = null;
    release();
    expect((await manual).statusCode).toBe(200);
    await scheduler.tick(later(HOUR + SCHEDULE_LIMITS.busyWaitMs + 1000));
    expect((await schedule()).runs[0]).toMatchObject({ state: 'done', attempts: 1 });
    expect(upload.calls.at(-1)).toContain('launch/index.html');
  });

  it('★ the process died mid-deploy: the run is taken again once its lease runs out', async () => {
    const runs = new ScheduleRunsRepository(h.db);
    const now = new Date();
    await runs.open(projectId, [{ kind: 'page', scope: '', entityId: 'home', label: 'Home', action: 'publish', at: iso(now) }], now);
    expect(await runs.claimDue(now)).toHaveLength(1); // "running" — and then the process is gone
    await scheduler.tick(new Date(now.getTime() + SCHEDULE_LIMITS.leaseMs - 1000));
    expect((await schedule()).runs[0]).toMatchObject({ state: 'running' });
    await scheduler.tick(new Date(now.getTime() + SCHEDULE_LIMITS.leaseMs + 1000));
    expect((await schedule()).runs[0]).toMatchObject({ state: 'done', attempts: 2 });
    expect(await localPage('')).toBe(true);
  });

  it('a project in the bin is not deployed; restored, its moment is carried out', async () => {
    const at = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(at) }));
    expect(await new ContentRepository(h.db).scheduled()).toHaveLength(1); // presence guard for the [] below
    expect((await owner.del(`/projects/${projectId}`)).statusCode).toBeLessThan(300);
    await scheduler.tick(at);
    expect(await new ContentRepository(h.db).scheduled()).toEqual([]);
    const admin = await h.signup({ admin: true });
    expect((await admin.post(`/admin/deleted-projects/${projectId}/restore`)).statusCode).toBeLessThan(300);
    await scheduler.tick(at);
    expect((await get('page', 'launch')).status).toBe('published');
  });
});

describe('★ the build decides by the time it runs', () => {
  it('a publish after the go-live but before the scheduler has settled it already contains the page', async () => {
    const past = iso(later(-60_000));
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: past }));
    await put('page', 'old', page('old', 'old', 'Old offer', { unpublishAt: past }));
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    expect(await localPage('launch')).toBe(true);
    expect(await localPage('old')).toBe(false); // the presence guard is the line above
  });

  it('a go-live still to come keeps the page out', async () => {
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(later(HOUR)) }));
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    expect(await localPage('')).toBe(true); // the site was built…
    expect(await localPage('launch')).toBe(false); // …without the page
  });

  it('a take-down before the go-live is refused', async () => {
    const res = await owner.put(`${base}/content/page/launch`, page('launch', 'launch', 'Launch', { publishAt: iso(later(HOUR)), unpublishAt: iso(later(HOUR - 1)) }));
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('take-down time must come after the go-live time');
  });
});

describe('★★ who may schedule: a go-live time is a deploy, so a token needs `deploy`', () => {
  const launch = (extra: Record<string, unknown>) => page('launch', 'launch', 'Launch', { status: 'draft', ...extra });

  it('a write that sets or moves a moment needs `deploy`; one that keeps or clears it does not', async () => {
    const writer = await apiKey(['content:read', 'content:write']);
    const at = iso(later(HOUR));
    const refused = await writer.put(`${base}/content/page/launch`, launch({ publishAt: at }));
    expect(refused.statusCode).toBe(403);
    expect((refused.json() as { error: string }).error).toContain('"deploy" capability');
    // Without a moment: fine.
    expect((await writer.put(`${base}/content/page/launch`, launch({}))).statusCode).toBe(200);
    // The owner schedules it; the writer may then edit the page KEEPING the moment (written in another zone)…
    await put('page', 'launch', launch({ publishAt: at }));
    const sameMoment = new Date(Date.parse(at)).toISOString().replace('Z', '+00:00');
    expect((await writer.put(`${base}/content/page/launch`, launch({ publishAt: sameMoment, title: 'Launch!' }))).statusCode).toBe(200);
    // …but not move it…
    expect((await writer.put(`${base}/content/page/launch`, launch({ publishAt: iso(later(2 * HOUR)) }))).statusCode).toBe(403);
    // …and may clear it (that deploys nothing).
    expect((await writer.put(`${base}/content/page/launch?merge=1`, { publishAt: null })).statusCode).toBe(200);
    expect(await get('page', 'launch')).not.toHaveProperty('publishAt');
    // An entry is held to the same rule.
    await put('dataset', 'posts', { id: 'posts', slug: 'posts', name: 'Posts', fields: [{ name: 'title', type: 'text' }] });
    expect((await writer.put(`${base}/content/entry/post_1`, { dataset: 'posts', unpublishAt: at, values: { title: 'x' } })).statusCode).toBe(403);

    const deployer = await apiKey(['content:read', 'content:write', 'deploy']);
    expect((await deployer.put(`${base}/content/page/launch`, launch({ publishAt: at }))).statusCode).toBe(200);
  });

  it('an import that schedules needs `deploy` too', async () => {
    const bundle = (await owner.get(`${base}/export`)).json() as { pages: Array<Record<string, unknown>> };
    const scheduled = { ...bundle, pages: [...bundle.pages, launch({ publishAt: iso(later(HOUR)) })] };
    const writer = await apiKey(['content:read', 'content:write']);
    expect((await writer.post(`${base}/import`, scheduled)).statusCode).toBe(403);
    expect((await writer.post(`${base}/import`, bundle)).statusCode).toBe(200);
  });

  it('restoring an old version that had a moment needs `deploy` too', async () => {
    await put('page', 'launch', launch({ publishAt: iso(later(HOUR)) }));
    await put('page', 'launch', launch({}));
    const revs = (await owner.get(`${base}/content/page/launch/revisions`)).json() as { items: Array<{ id: string }> };
    const withMoment = revs.items[1]!.id;
    const writer = await apiKey(['content:read', 'content:write']);
    expect((await writer.post(`${base}/content/page/launch/revisions/${withMoment}/restore`)).statusCode).toBe(403);
    expect((await owner.post(`${base}/content/page/launch/revisions/${withMoment}/restore`)).statusCode).toBe(200);
  });
});

describe('the schedule as the editor reads it', () => {
  it('lists every moment still to come, earliest first, with the site time zone', async () => {
    await put('settings', 'settings', { identity: { name: 'Shop', colors: { primary: '#0a7' } }, website: { timeZone: 'europe/berlin' }, settings: {} });
    const a = later(2 * HOUR);
    const b = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', { status: 'draft', publishAt: iso(b), unpublishAt: iso(later(3 * HOUR)) }));
    await put('page', 'teaser', page('teaser', 'teaser', 'Teaser', { unpublishAt: iso(a) }));
    const s = await schedule();
    expect(s.timeZone).toBe('Europe/Berlin');
    expect(s.upcoming.map((u) => `${u.label}:${u.action}`)).toEqual(['Launch:publish', 'Teaser:unpublish', 'Launch:unpublish']);
  });

  it('★ the scheduler query is served by its partial index (it runs every 30 seconds over every project)', async () => {
    const { sql: query, params } = new ContentRepository(h.db).scheduledQuery().toSQL();
    const client = (h.db as unknown as { $client: { execute: (q: { sql: string; args: unknown[] }) => Promise<{ rows: Array<Record<string, unknown>> }> } }).$client;
    const plan = await client.execute({ sql: `EXPLAIN QUERY PLAN ${query}`, args: params as unknown[] });
    const detail = plan.rows.map((r) => String(r.detail)).join('\n');
    expect(detail).toContain('content_scheduled_idx');
    expect(detail).not.toMatch(/SCAN content\b(?! USING)/);
  });
});

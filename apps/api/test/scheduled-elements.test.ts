import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import type { Scheduler } from '../src/schedule/scheduler.js';
import type { ElementMomentIndexer } from '../src/schedule/element-moments.js';
import type { ScheduleFailureMailer } from '../src/schedule/failure-mail.js';
import { SCHEDULE_LIMITS } from '../src/schedule/runs.js';
import { DailyRebuildSource } from '../src/schedule/daily-rebuild.js';
import type { SubmissionMail } from '../src/mail/mailer.js';

// STAGES 2 AND 3 of scheduled publishing, end to end through the real API: elements with show-from/until times
// (indexed from the saved content, deployed at their times, removed by the build), the daily rebuild (skipped
// while saved changes wait), and the mail sent when a scheduled deploy fails for good. Only the remote upload and
// the mail transport are faked.

const upload = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock('../src/publish/adapters.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/publish/adapters.js')>();
  return {
    ...actual,
    deploySite: vi.fn(async () => {
      upload.calls++;
      if (upload.fail) throw new Error('connect ECONNREFUSED 203.0.113.9:22');
      return { protocol: 'sftp', files: 1, uploaded: 1, skipped: 0, removed: 0, strategy: 'full', bytes: 1 };
    }),
  };
});

const HOST = 'allowed.example.com';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const later = (ms: number) => new Date(Date.now() + ms);
const iso = (d: Date) => d.toISOString();

let h: Harness;
let owner: TestClient;
let scheduler: Scheduler;
let indexer: ElementMomentIndexer;
let failureMails: ScheduleFailureMailer;
let mails: SubmissionMail[];
let mailServer: 'up' | 'none' | 'refusing';
let publishRoot: string;
let projectId: string;
let base: string;
const slug = 'shop';

const page = (id: string, path: string, title: string, source: string, extra: Record<string, unknown> = {}) => ({
  id,
  path,
  title,
  root: { id: `r-${id}`, type: 'Section' },
  source,
  ...extra,
});
const settings = (website: Record<string, unknown>) => ({ identity: { name: 'Shop', colors: { primary: '#0a7' } }, website, settings: {} });

async function put(kind: string, id: string, body: unknown) {
  const res = await owner.put(`${base}/content/${kind}/${id}`, body);
  if (res.statusCode !== 200) throw new Error(`put ${kind}/${id} → ${res.statusCode}: ${res.body}`);
}
interface ScheduleView {
  upcoming: Array<{ kind: string; scope: string; entityId: string; label: string; action: string; at: string }>;
  problems: Array<{ sourceKind: string; sourceId: string; label: string; message: string }>;
  dailyRebuild: { at: string } | null;
  failureMails: boolean;
  runs: Array<{ id: string; state: string; items: Array<{ kind: string; action: string; label: string }>; lastError: string | null }>;
}
const schedule = async () => (await owner.get(`${base}/schedule`)).json() as ScheduleView;
const home = () => readFile(join(publishRoot, slug, 'index.html'), 'utf8');

async function addSftpTarget(): Promise<string> {
  const res = await owner.post(`${base}/deploy-targets`, { name: 'Webspace', protocol: 'sftp', host: HOST, user: 'deployer', password: 'pw', remoteDir: '/var/www' });
  if (res.statusCode !== 201) throw new Error(`target: ${res.statusCode} ${res.body}`);
  return (res.json() as { target: { id: string } }).target.id;
}

beforeEach(async () => {
  upload.fail = false;
  upload.calls = 0;
  mails = [];
  mailServer = 'up';
  publishRoot = await mkdtemp(join(tmpdir(), 'sw-sched-el-'));
  h = await makeHarness({
    publishRoot,
    deployAllowedHosts: [HOST],
    publicUrl: 'https://editor.example.com',
    mailer: {
      send: async (mail) => {
        if (mailServer === 'none') return false;
        if (mailServer === 'refusing') throw new Error('550 mailbox unavailable');
        mails.push(mail);
        return true;
      },
    },
    scheduleIndexDebounceMs: 10,
    onScheduler: (s) => (scheduler = s),
    onScheduleParts: (p) => {
      indexer = p.indexer;
      failureMails = p.failureMails;
    },
  });
  owner = await h.signup();
  projectId = await owner.createProject('Shop', slug);
  base = `/projects/${projectId}`;
});

afterEach(async () => {
  await h.close();
  await rm(publishRoot, { recursive: true, force: true });
});

describe('★★ an element appears and disappears at its times', () => {
  it('indexed from the saved page, deployed at each time, and the build has it only inside its window', async () => {
    const from = later(HOUR);
    const until = later(3 * HOUR);
    await put('page', 'home', page('home', '', 'Home', `<section><div class="banner" data-sw-show-from="${iso(from)}" data-sw-show-until="${iso(until)}">Big sale</div><h1>Home</h1></section>`));
    await indexer.scan(projectId);
    expect((await schedule()).upcoming).toEqual([
      { kind: 'element', scope: 'page', entityId: 'home', label: '<div.banner> on page “Home”', action: 'show', at: iso(from) },
      { kind: 'element', scope: 'page', entityId: 'home', label: '<div.banner> on page “Home”', action: 'hide', at: iso(until) },
    ]);

    await scheduler.tick(new Date(from.getTime() - 1));
    expect((await schedule()).runs).toEqual([]);

    // The run is recorded at the time and the site deployed. The build runs a moment after `from` in real time, so
    // the published page is judged by the real clock: still before `from` — the banner is not there yet.
    await scheduler.tick(from);
    let s = await schedule();
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toMatchObject({ state: 'done', items: [{ kind: 'element', action: 'show', label: '<div.banner> on page “Home”' }] });
    expect(await home()).not.toContain('Big sale');
    // Recorded once: the time is gone from the index.
    await scheduler.tick(new Date(from.getTime() + 60_000));
    expect((await schedule()).runs).toHaveLength(1);

    await scheduler.tick(until);
    s = await schedule();
    expect(s.runs).toHaveLength(2);
    expect(s.runs[0]?.items).toMatchObject([{ kind: 'element', action: 'hide' }]);
    await scheduler.tick(new Date(until.getTime() + DAY));
    expect((await schedule()).runs).toHaveLength(2);
  });

  it('the published page has the element, without its markers, while the window is open', async () => {
    await put('page', 'home', page('home', '', 'Home', `<section><p data-sw-show-from="${iso(later(-HOUR))}" data-sw-show-until="${iso(later(HOUR))}">Open now</p><p data-sw-show-until="${iso(later(-1000))}">Gone</p></section>`));
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    const html = await home();
    expect(html).toContain('<p>Open now</p>');
    expect(html).not.toContain('Gone');
    expect(html).not.toContain('data-sw-show');
  });

  it('the shared parts and templates count too; a time already past, a template-filled time and a draft page do not', async () => {
    const t = later(2 * HOUR);
    await put('settings', 'settings', settings({ footer: `<div><p id="xmas" data-sw-show-until="${iso(t)}">Closed over Christmas</p></div>` }));
    await put('page', 'home', page('home', '', 'Home', `<section><b data-sw-show-from="${iso(later(-HOUR))}">past</b>{{#each dataset.events}}<i data-sw-show-until="{{ends}}">x</i>{{/each}}</section>`));
    await put('page', 'draft', page('draft', 'draft', 'Draft', `<section><b data-sw-show-from="${iso(t)}">d</b></section>`, { status: 'draft' }));
    await indexer.scan(projectId);
    expect((await schedule()).upcoming).toEqual([{ kind: 'element', scope: 'settings', entityId: 'settings', label: '#xmas in the footer', action: 'hide', at: iso(t) }]);
  });

  it('a time that cannot be read is listed as a problem, and the element is left out', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><div data-sw-component="banner" data-sw-show-from="Christmas Eve">Ho ho</div><h1>Home</h1></section>'));
    const s = await schedule();
    expect(s.problems).toEqual([{ sourceKind: 'page', sourceId: 'home', label: 'banner on page “Home”', message: expect.stringContaining('Christmas Eve') }]);
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    expect(await home()).not.toContain('Ho ho');
  });

  it('★ the index follows saves and imports by itself (an import announces only its settings)', async () => {
    const t = later(HOUR);
    await put('page', 'home', page('home', '', 'Home', `<section><p data-sw-show-from="${iso(t)}">Saved</p></section>`));
    await vi.waitFor(async () => {
      await scheduler.tick(t);
      expect((await schedule()).runs).toHaveLength(1);
    });
    // An import of pages alone into this project: no page event, yet its time is deployed at.
    const bundle = (await owner.get(`${base}/export`)).json() as { pages: Array<Record<string, unknown>> };
    const u = later(2 * HOUR);
    const pagesOnly = { pages: [...bundle.pages, page('promo', 'promo', 'Promo', `<section><p data-sw-show-until="${iso(u)}">Promo</p></section>`)] };
    expect((await owner.post(`${base}/import`, pagesOnly)).statusCode).toBe(200);
    await vi.waitFor(async () => {
      await scheduler.tick(u);
      expect((await schedule()).runs).toHaveLength(2);
    });
  });

  it('a save moves the times: a scan replaces the times still to come, and a time that has come stays until recorded', async () => {
    const a = later(HOUR);
    await put('page', 'home', page('home', '', 'Home', `<section><p data-sw-show-from="${iso(a)}">A</p></section>`));
    await indexer.scan(projectId);
    const b = later(2 * HOUR);
    await put('page', 'home', page('home', '', 'Home', `<section><p data-sw-show-from="${iso(b)}">B</p></section>`));
    await indexer.scan(projectId);
    expect((await schedule()).upcoming.map((u) => u.at)).toEqual([iso(b)]);
    await scheduler.tick(a);
    expect((await schedule()).runs).toEqual([]);
  });
});

describe('★ the daily rebuild', () => {
  const nextThree = (): Date => {
    const d = new Date(Date.now() + DAY);
    d.setUTCHours(3, 0, 0, 0);
    return d;
  };

  it('rebuilds once a day; is skipped, and says why, while there is nothing deployed or saved changes wait', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    await put('settings', 'settings', settings({ timeZone: 'UTC', dailyRebuild: { at: '03:00' } }));
    const day1 = nextThree();
    expect((await schedule()).upcoming).toContainEqual({ kind: 'rebuild', scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild', at: expect.any(String) });
    expect((await schedule()).dailyRebuild).toEqual({ at: '03:00' });

    // Never deployed: not rebuilt — that would publish the site for the first time.
    await scheduler.tick(day1);
    let s = await schedule();
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toMatchObject({ state: 'done', items: [{ kind: 'rebuild', action: 'rebuild' }], lastError: expect.stringContaining('never been deployed') });
    await scheduler.tick(new Date(day1.getTime() + HOUR)); // once a day
    expect((await schedule()).runs).toHaveLength(1);

    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    const day2 = new Date(day1.getTime() + DAY);
    await scheduler.tick(day2);
    s = await schedule();
    expect(s.runs).toHaveLength(2);
    expect(s.runs[0]).toMatchObject({ state: 'done', items: [{ kind: 'rebuild' }], lastError: null });

    // Saved, not deployed: the rebuild must not publish it.
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Half-finished</h1></section>'));
    await scheduler.tick(new Date(day2.getTime() + DAY));
    s = await schedule();
    expect(s.runs[0]).toMatchObject({ state: 'done', lastError: expect.stringContaining('saved changes not deployed') });
    expect(await home()).not.toContain('Half-finished');
  });

  it('switching it on does not rebuild for a time of day already past', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    expect((await owner.post(`${base}/publish`)).statusCode).toBe(200);
    await put('settings', 'settings', settings({ timeZone: 'UTC', dailyRebuild: { at: '00:00' } }));
    await scheduler.tick(new Date());
    expect((await schedule()).runs).toEqual([]);
  });

  it('★ the projects query is served by its partial index (it runs every 30 seconds)', async () => {
    const { sql: query, params } = new DailyRebuildSource(h.db).settingsQuery().toSQL();
    const client = (h.db as unknown as { $client: { execute: (q: { sql: string; args: unknown[] }) => Promise<{ rows: Array<Record<string, unknown>> }> } }).$client;
    const plan = await client.execute({ sql: `EXPLAIN QUERY PLAN ${query}`, args: params as unknown[] });
    const detail = plan.rows.map((r) => String(r.detail)).join('\n');
    expect(detail).toContain('content_daily_rebuild_idx');
    expect(detail).not.toMatch(/SCAN content\b(?! USING)/);
  });
});

describe('★★ a scheduled deploy that fails for good is mailed to the project', () => {
  async function failForGood(): Promise<void> {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    await addSftpTarget();
    upload.fail = true;
    const goLive = later(HOUR);
    await put('page', 'launch', page('launch', 'launch', 'Launch', '<section><h1>Launch</h1></section>', { status: 'draft', publishAt: iso(goLive) }));
    let t = goLive.getTime();
    await scheduler.tick(goLive);
    for (const wait of SCHEDULE_LIMITS.backoffMs) {
      t += wait;
      await scheduler.tick(new Date(t));
    }
    expect((await schedule()).runs[0]?.state).toBe('failed');
  }

  it('to everyone on it, once, with what it was for and what went wrong', async () => {
    await failForGood();
    await failureMails.pass();
    expect(mails).toHaveLength(1);
    const [mail] = mails;
    expect(mail?.recipient).toMatch(/@/);
    expect(mail?.subject).toBe('Scheduled deploy failed: Shop');
    expect(mail?.rendered?.text).toContain('page “Launch” — to go live at');
    expect(mail?.rendered?.text).toContain('Webspace did not take the site');
    expect(mail?.rendered?.text).toContain('https://editor.example.com');
    await failureMails.pass();
    expect(mails).toHaveLength(1);
  });

  it('not when switched off, nor without a mail server', async () => {
    await put('settings', 'settings', settings({ scheduleFailureMails: false }));
    await failForGood();
    await failureMails.pass();
    expect(mails).toEqual([]);
  });

  it('without a mail server: not sent, and not tried again', async () => {
    mailServer = 'none';
    await failForGood();
    await failureMails.pass();
    mailServer = 'up';
    await failureMails.pass();
    expect(mails).toEqual([]);
  });

  it('a refusing mail server: tried again later, not at once', async () => {
    mailServer = 'refusing';
    await failForGood();
    await failureMails.pass();
    mailServer = 'up';
    await failureMails.pass();
    expect(mails).toEqual([]);
  });

  it('trying the deploy again from the editor drops a mail not sent yet', async () => {
    await failForGood();
    const run = (await schedule()).runs[0]!;
    expect((await owner.post(`${base}/schedule/runs/${run.id}/retry`)).statusCode).toBe(200);
    await failureMails.pass();
    expect(mails).toEqual([]);
  });
});

describe('★★ who may schedule an element or the daily rebuild: a token needs `deploy`', () => {
  async function token(capabilities: string[]): Promise<TestClient> {
    const res = await owner.post(`${base}/api-keys`, { name: 'agent', role: 'owner', capabilities, expiresInDays: 1 });
    if (res.statusCode !== 201) throw new Error(`api key: ${res.statusCode} ${res.body}`);
    const auth = `Bearer ${(res.json() as { token: string }).token}`;
    const inject: TestClient['inject'] = (o) => h.app.inject({ ...o, headers: { ...(o.headers ?? {}), authorization: auth } });
    return { ...owner, inject, get: (url) => inject({ method: 'GET', url }), post: (url, payload) => inject({ method: 'POST', url, payload: payload as never }), put: (url, payload) => inject({ method: 'PUT', url, payload: payload as never }) };
  }

  it('a save, a text patch and the settings', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    const writer = await token(['content:read', 'content:write']);
    const banner = `<section><h1>Home</h1><div data-sw-show-from="${iso(later(HOUR))}">Sale</div></section>`;
    const refused = await writer.put(`${base}/content/page/home`, page('home', '', 'Home', banner));
    expect(refused.statusCode).toBe(403);
    expect((refused.json() as { error: string }).error).toContain('data-sw-show-from');
    const patched = await writer.post(`${base}/content/page/home/text-patch`, { field: 'source', edits: [{ old: '<h1>Home</h1>', new: `<h1>Home</h1><p data-sw-show-until="${iso(later(HOUR))}">x</p>` }] });
    expect(patched.statusCode).toBe(403);
    expect((await writer.put(`${base}/content/settings/settings`, settings({ dailyRebuild: { at: '03:00' } }))).statusCode).toBe(403);
    // An ordinary edit is fine, and so is the owner's / a deploy token's schedule.
    expect((await writer.post(`${base}/content/page/home/text-patch`, { field: 'source', edits: [{ old: '<h1>Home</h1>', new: '<h1>Welcome</h1>' }] })).statusCode).toBe(200);
    const deployer = await token(['content:read', 'content:write', 'deploy']);
    expect((await deployer.put(`${base}/content/page/home`, page('home', '', 'Home', banner))).statusCode).toBe(200);
    // Editing the page again KEEPING the banner's time is fine for the writer.
    expect((await writer.put(`${base}/content/page/home`, page('home', '', 'Home Page', banner))).statusCode).toBe(200);
  });
});

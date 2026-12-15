import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AsOfPreviews, AsOfTooManyMomentsError } from '../src/http/preview-asof.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import { isAsOfSig, signPreviewAsOf, verifyPreviewAsOf } from '../src/http/preview-token.js';

// PREVIEW AS OF A DATE: the draft built with its clock moved — what visitors will see then.

const HOUR = 60 * 60 * 1000;
const later = (ms: number) => new Date(Date.now() + ms);
const iso = (d: Date) => d.toISOString();

let h: Harness;
let owner: TestClient;
let root: string;
let projectId: string;
let base: string;

const page = (id: string, path: string, title: string, source: string, extra: Record<string, unknown> = {}) => ({ id, path, title, root: { id: `r-${id}`, type: 'Section' }, source, ...extra });
async function put(kind: string, id: string, body: unknown) {
  const res = await owner.put(`${base}/content/${kind}/${id}`, body);
  if (res.statusCode !== 200) throw new Error(`put ${kind}/${id} → ${res.statusCode}: ${res.body}`);
}
const previewBase = async (asOf?: string) => {
  const res = await owner.get(`${base}/preview-url${asOf === undefined ? '' : `?asOf=${encodeURIComponent(asOf)}`}`);
  return { status: res.statusCode, body: res.json() as { base: string; asOf?: string; pageFailures: unknown[]; failed?: string; error?: string } };
};
const fetchPage = async (url: string) => {
  const res = await h.app.inject({ method: 'GET', url });
  return { status: res.statusCode, body: res.body };
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sw-asof-'));
  h = await makeHarness({ publishRoot: join(root, 'sites'), previewRoot: join(root, 'preview') });
  owner = await h.signup();
  projectId = await owner.createProject('Shop', 'shop');
  base = `/projects/${projectId}`;
});

afterEach(async () => {
  await h.close();
  await rm(root, { recursive: true, force: true });
});

describe('★★ preview as of a date', () => {
  it('shows the pages, entries and elements as they will be then; the everyday preview is untouched', async () => {
    const goLive = later(HOUR);
    const showFrom = later(2 * HOUR);
    await put('page', 'home', page('home', '', 'Home', `<section><h1>Home</h1><div class="banner" data-sw-show-from="${iso(showFrom)}">Big sale</div><p data-sw-show-until="${iso(later(90 * 60 * 1000))}">Ends soon</p></section>`));
    await put('page', 'launch', page('launch', 'launch', 'Launch', '<section><h1>Launch day</h1></section>', { status: 'draft', publishAt: iso(goLive) }));

    const now = await previewBase();
    expect((await fetchPage(now.body.base)).body).not.toContain('Big sale');
    expect((await fetchPage(now.body.base)).body).toContain('Ends soon');
    expect((await fetchPage(`${now.body.base}launch/`)).status).toBe(404);

    const then = await previewBase(iso(later(3 * HOUR)));
    expect(then.status).toBe(200);
    expect(then.body.base.startsWith(`/preview-site/${projectId}/`)).toBe(true);
    expect(then.body.base.slice(`/preview-site/${projectId}/`.length)).toMatch(/^t\d+\.[A-Za-z0-9_-]{27}\/$/);
    expect(then.body.failed).toBeUndefined();
    const home = await fetchPage(then.body.base);
    expect(home.status).toBe(200);
    expect(home.body).toContain('Big sale');
    expect(home.body).not.toContain('Ends soon');
    expect(home.body).not.toContain('data-sw-show');
    const launch = await fetchPage(`${then.body.base}launch/`);
    expect(launch.status).toBe(200);
    expect(launch.body).toContain('Launch day');

    // The everyday preview still shows today.
    expect((await fetchPage(now.body.base)).body).not.toContain('Big sale');
  });

  it('follows the content: a save rebuilds the moment being looked at', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>First</h1></section>'));
    const then = await previewBase(iso(later(HOUR)));
    expect((await fetchPage(then.body.base)).body).toContain('First');
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Second</h1></section>'));
    expect((await fetchPage(then.body.base)).body).toContain('Second');
  });

  it('one slot per project, on disk beside the draft; a new moment replaces it', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    await previewBase(iso(later(HOUR)));
    await previewBase(iso(later(2 * HOUR)));
    expect(await readdir(join(root, 'preview', '_asof'))).toEqual(['shop']);
  });

  it('refuses a date it cannot read or too far away, and a stranger', async () => {
    expect((await previewBase('next tuesday')).status).toBe(400);
    expect((await previewBase(iso(later(11 * 366 * 24 * HOUR)))).status).toBe(400);
    expect((await h.app.inject({ method: 'GET', url: `${base}/preview-url?asOf=${encodeURIComponent(iso(later(HOUR)))}` })).statusCode).toBe(401);
  });

  it('★ the moment is part of the signature: changed, or used for another project, the link does not work', async () => {
    await put('page', 'home', page('home', '', 'Home', '<section><h1>Home</h1></section>'));
    const then = await previewBase(iso(later(HOUR)));
    const sig = then.body.base.split('/')[3]!;
    const forged = sig.replace(/^t(\d+)/, (_, ms: string) => `t${Number(ms) + 1000}`);
    expect((await fetchPage(`/preview-site/${projectId}/${forged}/`)).status).toBe(404);
    const other = await owner.createProject('Other', 'other');
    expect((await fetchPage(`/preview-site/${other}/${sig}/`)).status).toBe(404);
  });
});

describe('the as-of signature', () => {
  it('names its moment, expires with the default window, and is never mistaken for a share token', () => {
    const t0 = Date.parse('2026-12-20T12:00:00Z');
    const sig = signPreviewAsOf('p1', 1_800_000_000_000, 'secret', t0);
    expect(isAsOfSig(sig)).toBe(true);
    expect(verifyPreviewAsOf('p1', sig, 'secret', t0)).toBe(1_800_000_000_000);
    expect(verifyPreviewAsOf('p1', sig, 'secret', t0 + 13 * HOUR)).toBe(1_800_000_000_000);
    expect(verifyPreviewAsOf('p1', sig, 'secret', t0 + 25 * HOUR)).toBeNull();
    expect(verifyPreviewAsOf('p2', sig, 'secret', t0)).toBeNull();
    expect(verifyPreviewAsOf('p1', sig, 'other', t0)).toBeNull();
    expect(isAsOfSig('abc123-macmacmac')).toBe(false);
  });
});

describe('AsOfPreviews — the one slot per project', () => {
  afterEach(() => vi.useRealTimers());
  const make = (over: Partial<ConstructorParameters<typeof AsOfPreviews>[0]> = {}) => {
    const removed: string[] = [];
    const build = vi.fn(async () => ({ pageFailures: [] }));
    const slots = new AsOfPreviews({ remove: async (slug) => void removed.push(slug), build, version: async () => 'v1', log: { warn: vi.fn() }, idleMs: 1000, ...over });
    return { slots, removed, build };
  };

  it('builds once per moment and content version; removed from disk once nobody looks for a while', async () => {
    vi.useFakeTimers();
    const { slots, removed, build } = make();
    await slots.ensure({ id: 'p', slug: 'shop' }, 1);
    await vi.advanceTimersByTimeAsync(900);
    await slots.ensure({ id: 'p', slug: 'shop' }, 1); // a look keeps it
    expect(build).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(900);
    expect(removed).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(removed).toEqual(['shop']);
    await slots.ensure({ id: 'p', slug: 'shop' }, 1);
    expect(build).toHaveBeenCalledTimes(2);
    await slots.close();
    expect(removed).toEqual(['shop', 'shop']);
  });

  it('two moments asked at once build one after the other, never side by side', async () => {
    let running = 0;
    let most = 0;
    const { slots } = make({
      build: async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return { pageFailures: [] };
      },
    });
    await Promise.all([slots.ensure({ id: 'p', slug: 'shop' }, 1), slots.ensure({ id: 'p', slug: 'shop' }, 2)]);
    expect(most).toBe(1);
    await slots.close();
  });

  it('many moments asked at once cost two builds — the running one and the newest; the overtaken one is told so', async () => {
    const built: number[] = [];
    const { slots } = make({
      build: async (_p, asOf) => {
        built.push(asOf);
        await new Promise((r) => setTimeout(r, 5));
        return { pageFailures: [] };
      },
    });
    const results = await Promise.allSettled([1, 2, 3].map((t) => slots.ensure({ id: 'p', slug: 'shop' }, t)));
    expect(built).toEqual([1, 3]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(slots.holds('p', 3)).toBe(true);
    expect(slots.holds('p', 1)).toBe(false);
    await slots.close();
  });

  it('nobody-looking removal never deletes a directory a build is writing; another moment’s build is not served meanwhile', async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const removed: string[] = [];
    const slots = new AsOfPreviews({
      remove: async (slug) => void removed.push(slug),
      build: vi
        .fn()
        .mockResolvedValueOnce({ pageFailures: [] })
        .mockImplementationOnce(() => new Promise((r) => (release = () => r({ pageFailures: [] })))),
      version: async () => 'v1',
      log: { warn: vi.fn() },
      idleMs: 1000,
    });
    await slots.ensure({ id: 'p', slug: 'shop' }, 1);
    const second = slots.ensure({ id: 'p', slug: 'shop' }, 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(slots.holds('p', 1)).toBe(false); // moment 2 is replacing it
    await vi.advanceTimersByTimeAsync(1500); // moment 1's idle timer fires mid-build
    expect(removed).toEqual([]);
    release();
    await second;
    expect(slots.holds('p', 2)).toBe(true);
    await slots.close();
  });

  it('caps NEW moments per project (each is a whole-site build anyone with read access can ask for); same-moment rebuilds are free', async () => {
    let version = 'v1';
    const build = vi.fn(async () => ({ pageFailures: [] }));
    const slots = new AsOfPreviews({ remove: async () => {}, build, version: async () => version, log: { warn: vi.fn() }, maxMoments: 2 });
    const p = { id: 'p', slug: 'shop' };
    await slots.ensure(p, 1);
    version = 'v2';
    await slots.ensure(p, 1); // an edit: rebuilt, not counted
    await slots.ensure(p, 2);
    await expect(slots.ensure(p, 3)).rejects.toBeInstanceOf(AsOfTooManyMomentsError);
    expect(build).toHaveBeenCalledTimes(3);
    await expect(slots.ensure({ id: 'q', slug: 'other' }, 3)).resolves.toBeDefined(); // per project
    await slots.close();
  });

  it('a failed build throws, and the same failure is not rebuilt on every request', async () => {
    const build = vi.fn(async () => Promise.reject(new Error('template error')));
    const { slots } = make({ build });
    await expect(slots.ensure({ id: 'p', slug: 'shop' }, 1)).rejects.toThrow('template error');
    await expect(slots.ensure({ id: 'p', slug: 'shop' }, 1)).rejects.toThrow('template error');
    expect(build).toHaveBeenCalledTimes(1);
    await slots.close();
  });
});

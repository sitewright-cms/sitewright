import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ProjectSocialFeeds, SocialFeedPublic, SocialFeedView } from '@sitewright/schema';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { addProjectMember, registerAccount } from '../src/repo/accounts.js';
import type { PinnedResult } from '../src/import/pinned-fetch.js';
import type { FetchLike } from '../src/payments/executor.js';
import type { SocialFeedService } from '../src/social/service.js';

/**
 * Social feeds end to end, against a fake Bright Data, a fake RSS server and fake image hosts: who may set a feed up,
 * a fetch into the dataset and the media library, the public JSON and its media, the dataset only the feed may
 * create or delete, posts that stay as edited, retention, publishing into `_assets/social/<channel>/`.
 */

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64)]);

let app: FastifyInstance;
let base: string;
let service: SocialFeedService;
let bdCalls: Array<{ url: string; body: unknown }>;
let records: unknown[];
/** When set, a FACEBOOK PAGE as Bright Data reads it: the snapshot answers the last trigger's window from these. */
let page: Array<{ post_id: string; url: string; date_posted: string; content: string }> | null;
/** The snapshot's progress (a read that fails). */
let progress: string;
let mediaFetches: string[];

/**
 * Bright Data's Facebook dataset as measured (2026-12-01): start and end dates both included, to the second; newest
 * first, at most `num_of_posts`, and only then the ids in `posts_to_not_include` left out; "nothing found" an error
 * record.
 */
function readPage(input: { start_date?: string; end_date?: string; num_of_posts?: number; posts_to_not_include?: string[] }): unknown[] {
  const posts = (page ?? [])
    .filter((p) => (!input.start_date || p.date_posted >= input.start_date) && (!input.end_date || p.date_posted <= input.end_date))
    .sort((a, b) => b.date_posted.localeCompare(a.date_posted))
    .slice(0, input.num_of_posts ?? 10)
    .filter((p) => !(input.posts_to_not_include ?? []).includes(p.post_id));
  return posts.length > 0 ? posts : [{ error: 'Posts for the specified period were not found', error_code: 'dead_page' }];
}

/** When set, a LINKEDIN COMPANY PAGE as Bright Data reads it: the snapshot answers the last trigger's window from these. */
let liPage: Array<{ id: string; url: string; date_posted: string; post_text: string; use_url: string; user_id: string }> | null;

/**
 * Bright Data's LinkedIn dataset as measured (2026-12-01): start and end dates are whole UTC days, both included;
 * newest first, at most `limit_per_input`; no record at all when nothing matches.
 */
function readLinkedIn(input: { start_date?: string; end_date?: string }, limit: number): unknown[] {
  const day = (at: string): string => at.slice(0, 10);
  return (liPage ?? [])
    .filter((p) => (!input.start_date || day(p.date_posted) >= day(input.start_date)) && (!input.end_date || day(p.date_posted) <= day(input.end_date)))
    .sort((a, b) => b.date_posted.localeCompare(a.date_posted))
    .slice(0, limit);
}

const fakeBrightData: FetchLike = async (url, init) => {
  bdCalls.push({ url, body: init.body ? JSON.parse(init.body) : undefined });
  const path = new URL(url).pathname;
  const json = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  if (path === '/datasets/v3/trigger') {
    const input = (JSON.parse(init.body ?? '[{}]') as Array<Record<string, unknown>>)[0]!;
    // LinkedIn refuses the field.
    if (url.includes('gd_lyy3tktm25m4avu764') && 'posts_to_not_include' in input) return { ok: false, status: 400, text: async () => '{"error":"validation_error"}' };
    return json({ snapshot_id: 'sd_test12345' });
  }
  if (path.startsWith('/datasets/v3/progress/')) return json({ status: progress });
  if (path.startsWith('/datasets/v3/snapshot/')) {
    const trigger = [...bdCalls].reverse().find((c) => new URL(c.url).pathname === '/datasets/v3/trigger');
    const input = (trigger?.body as Array<Record<string, never>>)[0]!;
    if (liPage && trigger?.url.includes('gd_lyy3tktm25m4avu764')) return json(readLinkedIn(input, Number(new URL(trigger.url).searchParams.get('limit_per_input'))));
    return json(page ? readPage(input) : records);
  }
  if (path === '/datasets/v3/snapshots') return json([]);
  return { ok: false, status: 404, text: async () => '{}' };
};

/** What the JSON feed's address answers. */
let jsonDoc = '';

const ok = (body: Buffer | string, contentType: string): PinnedResult => ({ ok: true, status: 200, contentType, bytes: new Uint8Array(Buffer.from(body)) });

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>The Paper</title><link>https://paper.example</link>
  <item><title>First story</title><link>https://paper.example/one/</link><guid>p1</guid><pubDate>Mon, 30 Nov 2026 17:00:00 +0000</pubDate><description>One &amp; only</description></item>
  <item><title>Second story</title><link>https://paper.example/two/</link><guid>p2</guid><pubDate>Sun, 29 Nov 2026 17:00:00 +0000</pubDate><description>Two</description></item>
</channel></rss>`;

/** Images, videos, the feed and its article pages — every outside fetch the platform makes for a feed. */
const fakeFetch = async (url: string): Promise<PinnedResult> => {
  mediaFetches.push(url);
  if (url === 'https://paper.example/feed/') return ok(RSS, 'application/rss+xml');
  if (url.startsWith('https://data.example/site.json')) return ok(jsonDoc, 'application/json');
  if (url.endsWith('.png')) return ok(PNG_1X1, 'image/png');
  if (url.startsWith('https://paper.example/')) return ok('<html><head><meta property="og:image" content="https://paper.example/cover.png"></head></html>', 'text/html');
  if (url.endsWith('.mp4') || url.includes('video')) return ok(MP4, 'video/mp4');
  return ok(PNG_1X1, 'image/png');
};

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'sw-social-'));
  bdCalls = [];
  mediaFetches = [];
  records = [];
  page = null;
  liPage = null;
  progress = 'ready';
  jsonDoc = '{"title":"Opening hours","days":["Mon","Tue"]}';
  const db = await makeTestDb();
  app = await createApp({
    db,
    previewRoot: join(base, 'preview'),
    mediaRoot: join(base, 'media'),
    publishRoot: join(base, 'sites'),
    cookieSecret: 'social-test-secret',
    encryptionKey: randomBytes(32),
    rankTickMs: 0,
    socialTickMs: 0,
    socialFetch: fakeBrightData,
    socialRssFetch: fakeFetch,
    importUrlFetch: fakeFetch,
    onSocialService: (s) => {
      service = s;
    },
  });
  await app.ready();
  ctx = await cast(db);
});
afterEach(async () => {
  await app.close();
  await rm(base, { recursive: true, force: true });
});

let ctx: Awaited<ReturnType<typeof cast>>;

async function cast(db: Awaited<ReturnType<typeof makeTestDb>>) {
  const login = async (email: string, role?: 'admin' | 'developer') => {
    const { userId } = await registerAccount(db, email, 'Pw-secret-1', role ? { platformRole: role } : {});
    const r = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } });
    return { id: userId, t: r.cookies.find((c) => c.name === 'sw_session')!.value };
  };
  // Together: each login is a production-cost scrypt hash and verify, on libuv's thread pool (see member-tokens-http).
  const [admin, dev, client] = await Promise.all([
    login('admin@agency.test', 'admin'),
    login('dev@agency.test', 'developer'),
    login('owner@client.test'),
  ]);
  const created = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: dev.t }, payload: { name: 'Pharmacy', slug: 'pharmacy' } });
  const pid = (created.json() as { project: { id: string } }).project.id;
  await addProjectMember(db, client.id, pid, 'owner');
  return { admin, dev, client, pid };
}

const as = (t: string) => ({ cookies: { sw_session: t } });

async function brightDataForSocial(): Promise<void> {
  const r = await app.inject({ method: 'PUT', url: '/admin/api-providers/brightdata', ...as(ctx.admin.t), payload: { credentials: { apiKey: 'BD-KEY' }, purposes: ['social'] } });
  expect(r.statusCode, r.body).toBe(200);
}

async function facebookFeed(extra: Record<string, unknown> = {}): Promise<SocialFeedView> {
  await brightDataForSocial();
  const r = await app.inject({
    method: 'PUT',
    url: `/projects/${ctx.pid}/social-feeds/facebook`,
    ...as(ctx.dev.t),
    payload: { sourceUrl: 'facebook.com/NamibPharmacy', provider: 'brightdata', ...extra },
  });
  expect(r.statusCode, r.body).toBe(201);
  return (r.json() as { feed: SocialFeedView }).feed;
}

const POSTS = [
  { post_id: '101', url: 'https://www.facebook.com/NamibPharmacy/posts/1', date_posted: '2026-11-26T07:18:20.000Z', content: 'New serum in store', page_name: 'Namib Pharmacy', attachments: [{ type: 'Photo', url: 'https://scontent.example.fbcdn.net/v/1_n.jpg?ctp=p526x296&oh=x' }] },
  { post_id: '102', url: 'https://www.facebook.com/reel/2', date_posted: '2026-11-25T08:00:00.000Z', content: 'Watch this', attachments: [{ type: 'Video', video_url: 'https://video.example.fbcdn.net/2.mp4', thumbnail_url: 'https://scontent.example.fbcdn.net/v/2_n.jpg' }] },
  { post_id: '103', url: 'https://www.facebook.com/NamibPharmacy/posts/3', date_posted: '2026-11-24T08:00:00.000Z', content: 'Visit our partner', post_external_link: 'https://partner.example/', post_external_title: 'Partner', post_external_image: 'https://external.example.fbcdn.net/emg1/3' },
];

async function entries(dataset: string): Promise<Array<{ id: string; values: Record<string, unknown> }>> {
  const r = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/entry?dataset=${dataset}`, ...as(ctx.dev.t) });
  expect(r.statusCode, r.body).toBe(200);
  return (r.json() as { items: Array<{ id: string; values: Record<string, unknown> }> }).items;
}

describe('who sets feeds up, who sees them', () => {
  it('agency staff set a feed up; a client sees its state, never the providers or the spending, and cannot change it', async () => {
    const feed = await facebookFeed();
    expect(feed).toMatchObject({ channel: 'facebook', sourceUrl: 'https://www.facebook.com/NamibPharmacy/', provider: 'brightdata', dataset: 'social_facebook', hours: [6], postsPerFetch: 10, maxPosts: 30 });
    expect(feed.postTypes).toEqual(['text', 'image', 'video', 'link', 'share']);
    const forClient = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.client.t) })).json() as ProjectSocialFeeds;
    expect(forClient.canManage).toBe(false);
    expect(forClient.providers).toBeUndefined();
    expect(forClient.feeds[0]!.spentThisMonthUsd).toBeUndefined();
    const refused = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/facebook`, ...as(ctx.client.t), payload: { enabled: false } });
    expect(refused.statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.client.t) })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/projects/${ctx.pid}/social-feeds/facebook`, ...as(ctx.client.t) })).statusCode).toBe(403);
  });

  it('refuses a provider not allowed for social feeds, an RSS feed with a provider, and a wrong address', async () => {
    await app.inject({ method: 'PUT', url: '/admin/api-providers/apify', ...as(ctx.admin.t), payload: { credentials: { token: 'T' }, purposes: ['rank'] } });
    const put = (channel: string, payload: object) => app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/${channel}`, ...as(ctx.dev.t), payload });
    expect((await put('facebook', { sourceUrl: 'https://www.facebook.com/SomePage/', provider: 'apify' })).json()).toEqual({ error: 'Apify cannot read social feeds: not allowed for social feeds under System Settings → API providers' });
    expect((await put('rss', { sourceUrl: 'https://paper.example/feed/', provider: 'apify' })).json()).toEqual({ error: 'an RSS feed is read directly, without a provider' });
    expect((await put('instagram', { sourceUrl: 'https://www.instagram.com/p/ABC/', provider: 'apify' })).statusCode).toBe(400);
  });
});

describe('a fetch, into the dataset and the media library', () => {
  it('stores each post once, with its media; the public JSON serves them; an edit stays', async () => {
    const feed = await facebookFeed();
    records = POSTS;
    const started = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    expect(started.statusCode, started.body).toBe(200);
    expect(bdCalls.map((c) => new URL(c.url).pathname), JSON.stringify(bdCalls)).toEqual(['/datasets/v3/trigger']);
    expect(bdCalls[0]!.body).toEqual([{ url: 'https://www.facebook.com/NamibPharmacy/', num_of_posts: 10 }]);
    await service.tick();

    const rows = await entries('social_facebook');
    expect(rows.map((r) => r.values.post_id).sort()).toEqual(['101', '102', '103']);
    const byId = Object.fromEntries(rows.map((r) => [r.values.post_id as string, r.values]));
    // Listed by a label (not the post id), dated the way the editor's datetime field reads (UTC, no zone).
    expect(byId['101']).toMatchObject({ label: 'New serum in store', posted_at: '2026-11-26T07:18:20', type: 'image', text: 'New serum in store', url: 'https://www.facebook.com/NamibPharmacy/posts/1' });
    const dataset = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/dataset/social_facebook`, ...as(ctx.dev.t) })).json() as { item: { fields: Array<{ name: string }> } };
    expect(dataset.item.fields[0]!.name).toBe('label');
    expect(byId['102']).toMatchObject({ type: 'video' });
    expect((byId['102']!.media as Array<{ type: string; poster: string }>)[0]).toMatchObject({ type: 'video' });
    expect(byId['103']).toMatchObject({ type: 'link', link: { url: 'https://partner.example/', title: 'Partner' } });
    // Facebook's full-size image was asked for first (the crop parameter dropped).
    expect(mediaFetches).toContain('https://scontent.example.fbcdn.net/v/1_n.jpg?oh=x');

    const view = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.dev.t) })).json() as ProjectSocialFeeds;
    expect(view.feeds[0]!.state).toMatchObject({ posts: 3, running: false, lastError: null, newestPostAt: '2026-11-26T07:18:20.000Z' });
    // Bright Data's price per successful record: 3 × $1.50 / 1,000.
    expect(view.feeds[0]!.spentThisMonthUsd).toEqual(expect.closeTo(0.0045, 6));

    // Someone edits a post on the site: a later fetch of the same posts does not undo it.
    const entry = rows.find((r) => r.values.post_id === '101')!;
    const read = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/entry/${entry.id}?dataset=social_facebook`, ...as(ctx.client.t) });
    const { item, version } = read.json() as { item: Record<string, unknown> & { values: Record<string, unknown> }; version: string };
    const edited = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/entry/${entry.id}?dataset=social_facebook`,
      ...as(ctx.client.t),
      headers: { 'if-match': version },
      payload: { ...item, values: { ...item.values, text: 'Edited on the site' } },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    // A second after the newest post read: a read with nothing new costs nothing.
    expect(bdCalls.at(-1)!.body).toEqual([{ url: 'https://www.facebook.com/NamibPharmacy/', num_of_posts: 10, start_date: '2026-11-26T07:18:21.000Z' }]);
    await service.tick();
    expect((await entries('social_facebook')).find((r) => r.values.post_id === '101')!.values.text).toBe('Edited on the site');

    const pub = await app.inject({ method: 'GET', url: `/feeds/${feed.id}.json` });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers['access-control-allow-origin']).toBe('*');
    const body = pub.json() as SocialFeedPublic;
    expect(body.source).toEqual({ url: 'https://www.facebook.com/NamibPharmacy/', name: 'Namib Pharmacy' });
    expect(body.fetchedAt).not.toBeNull();
    expect(body.posts.map((p) => p.id)).toEqual(['101', '102', '103']);
    expect(body.posts[0]!.text).toBe('Edited on the site');
    const src = body.posts[0]!.media[0]!.src;
    expect(src).toMatch(new RegExp(`^/feeds/${feed.id}/media/[A-Za-z0-9]+-`));
    const media = await app.inject({ method: 'GET', url: src });
    expect(media.statusCode).toBe(200);
    expect(media.headers['access-control-allow-origin']).toBe('*');
    // A media file of the project that is not the feed's is not served through it.
    const other = src.replace(/media\/[A-Za-z0-9]+-/, 'media/zzzzzz-');
    expect((await app.inject({ method: 'GET', url: other })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/feeds/AAAAAAAAAAAAAAAAAAAAAAAA.json' })).statusCode).toBe(404);
  });

  it('keeps no more than the limit: the oldest go, with their media', async () => {
    await facebookFeed();
    records = POSTS;
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    await service.tick();
    const mediaBefore = ((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/media`, ...as(ctx.dev.t) })).json() as { items: unknown[] }).items.length;
    const r = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/facebook`, ...as(ctx.dev.t), payload: { maxPosts: 1 } });
    expect(r.statusCode).toBe(200);
    expect((await entries('social_facebook')).map((e) => e.values.post_id)).toEqual(['101']);
    const mediaAfter = ((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/media`, ...as(ctx.dev.t) })).json() as { items: Array<{ folder: string }> }).items;
    expect(mediaAfter.length).toBeLessThan(mediaBefore);
    expect(mediaAfter.every((m) => m.folder === 'social/facebook')).toBe(true);
  });

  it('keeps only the kinds of post asked for', async () => {
    await facebookFeed({ postTypes: ['video', 'link'] });
    records = POSTS;
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    await service.tick();
    expect((await entries('social_facebook')).map((e) => e.values.post_id).sort()).toEqual(['102', '103']);
  });
});

describe('quiet reads fill in', () => {
  /** A page with `n` posts, one a day, the newest on 30 Nov 2026 at noon: ids p1 (newest) … p<n>. */
  const pageOf = (n: number, newest = Date.UTC(2026, 10, 30, 12)) =>
    Array.from({ length: n }, (_, i) => ({ post_id: `${900 + i}`, url: `https://www.facebook.com/NamibPharmacy/posts/${900 + i}`, date_posted: new Date(newest - i * 86_400_000).toISOString(), content: `Post ${i + 1}` }));
  /** A feed that fetches daily; its first read is the schedule's (so the schedule starts no other in these tests). */
  const feed = async (extra: Record<string, unknown>): Promise<void> => {
    await facebookFeed(extra);
    await service.tick(); // the first, scheduled read
    await service.tick(); // collected
  };
  const fetchNow = async (): Promise<void> => {
    const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    expect(r.statusCode, r.body).toBe(200);
    await service.tick(); // collects the read (and starts any fill)
    await service.tick(); // collects the fill
  };
  const held = async (): Promise<string[]> => (await entries('social_facebook')).map((e) => e.values.post_id as string).sort();
  const triggers = () => bdCalls.filter((c) => new URL(c.url).pathname === '/datasets/v3/trigger').map((c) => (c.body as Array<Record<string, unknown>>)[0]!);
  const state = async () => ((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.dev.t) })).json() as ProjectSocialFeeds).feeds[0]!.state;

  it('a read with fewer new posts than it may read spends the rest on older ones, until the feed holds as many as it keeps', async () => {
    page = pageOf(25);
    await feed({ postsPerFetch: 10, maxPosts: 20 });
    expect((await held()).length).toBe(10);
    expect(triggers()).toHaveLength(1); // a full first read: nothing to spare

    // Nothing new: the 10 spare posts go on the 10 before the oldest read.
    await fetchNow();
    expect(triggers()).toHaveLength(3);
    // A second before the oldest post read: that post cannot come back and crowd the read.
    expect(triggers()[2]).toEqual({ url: 'https://www.facebook.com/NamibPharmacy/', end_date: new Date(Date.parse(page[9]!.date_posted) - 1000).toISOString(), num_of_posts: 10 });
    expect(await held()).toEqual(page.slice(0, 20).map((p) => p.post_id).sort());
    expect(await state()).toMatchObject({ posts: 20, running: false, lastError: null });

    // As many as it keeps: a quiet read has nothing to fill in.
    await fetchNow();
    expect(triggers()).toHaveLength(4);

    // More kept: it goes on — 5 more, which is all there is (the read came back short), so it stops asking.
    await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/facebook`, ...as(ctx.dev.t), payload: { maxPosts: 40 } });
    await fetchNow();
    expect((await held()).length).toBe(25);
    await fetchNow();
    expect(triggers()).toHaveLength(7);
    // Only reads that found something cost anything: 25 posts in all.
    const view = ((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.dev.t) })).json() as ProjectSocialFeeds).feeds[0]!;
    expect(view.spentThisMonthUsd).toEqual(expect.closeTo(25 * 0.0015, 6));
  });

  it('a read that comes back full leaves the posts it skipped to the next quiet read', async () => {
    page = pageOf(3);
    await feed({ postsPerFetch: 3, maxPosts: 8 });
    // Five new posts, but a read takes three: the two between are skipped …
    page = [...pageOf(5, Date.UTC(2026, 11, 5, 12)).map((p) => ({ ...p, post_id: `n${p.post_id}` })), ...page];
    await fetchNow();
    expect(await held()).toEqual(['900', '901', '902', 'n900', 'n901', 'n902']);
    // … until a read with nothing new fills them in: after the newest post held before (900), before the oldest of the
    // full read (n902), a second inside each.
    await fetchNow();
    expect(await held()).toEqual(['900', '901', '902', 'n900', 'n901', 'n902', 'n903', 'n904']);
    expect(triggers().at(-1)).toMatchObject({ start_date: new Date(Date.parse(page[5]!.date_posted) + 1000).toISOString(), end_date: new Date(Date.parse(page[2]!.date_posted) - 1000).toISOString() });
  });

  it("LinkedIn's whole-day windows: a busy day comes in a post a quiet fetch, asking on top for the held ones its day brings back first", async () => {
    const post = (n: number, at: string) => ({
      id: `753100000000000${n}`,
      url: `https://www.linkedin.com/posts/namibpharmacy_x-activity-753100000000000${n}-AAAA`,
      date_posted: at,
      post_text: `Post ${n}`,
      use_url: 'https://www.linkedin.com/company/namibpharmacy',
      user_id: 'namibpharmacy',
    });
    liPage = [post(1010, '2026-11-20T09:00:00.000Z')];
    await brightDataForSocial();
    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/linkedin`, ...as(ctx.dev.t), payload: { sourceUrl: 'linkedin.com/company/namibpharmacy', provider: 'brightdata', postsPerFetch: 1, maxPosts: 5 } });
    expect(put.statusCode, put.body).toBe(201);
    await service.tick(); // the first, scheduled read
    await service.tick();
    const fetchLinkedIn = async (): Promise<void> => {
      const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/linkedin/fetch`, ...as(ctx.dev.t) });
      expect(r.statusCode, r.body).toBe(200);
      await service.tick();
      await service.tick();
    };
    const heldIds = async (): Promise<string[]> => (await entries('social_linkedin')).map((e) => e.values.post_id as string).sort();
    const liTriggers = (): Array<Record<string, unknown>> =>
      bdCalls.filter((c) => new URL(c.url).pathname === '/datasets/v3/trigger').map((c) => ({ limit: Number(new URL(c.url).searchParams.get('limit_per_input')), ...(c.body as Array<Record<string, unknown>>)[0]! }));

    // Four posts on one day; a fetch takes one, the newest.
    liPage = [post(1014, '2026-11-26T14:00:00.000Z'), post(1013, '2026-11-26T12:00:00.000Z'), post(1012, '2026-11-26T10:00:00.000Z'), post(1011, '2026-11-26T08:00:00.000Z'), ...liPage];
    await fetchLinkedIn();
    expect(await heldIds()).toEqual(['7531000000000001010', '7531000000000001014']);

    // A quiet fetch fills in: the day's window brings the held ones back first, so it asks for them on top — and, paying
    // for them again, takes as many skipped ones with them.
    await fetchLinkedIn();
    expect(await heldIds()).toContain('7531000000000001013');
    await fetchLinkedIn();
    expect(await heldIds()).toEqual(['7531000000000001010', '7531000000000001011', '7531000000000001012', '7531000000000001013', '7531000000000001014']);
    const fills = liTriggers().filter((t) => t.end_date);
    expect(fills.map((t) => t.limit)).toEqual([2, 4]);
    expect(fills[0]).toMatchObject({ start_date: '2026-11-20T09:00:00.000Z', end_date: '2026-11-26T13:59:59.999Z' });

    // The next fill comes back short (the post before the window and no more): read through, it closes.
    await fetchLinkedIn();
    expect(liTriggers().at(-1)).toMatchObject({ limit: 8 });
    const before = liTriggers().length;
    await fetchLinkedIn();
    expect(liTriggers()).toHaveLength(before + 1); // nothing left to fill in (and no room for older posts)
  });

  it('a fill crowded by posts of kinds the feed does not keep asks for them on top next time, rather than giving the day up', async () => {
    const own = (n: number, at: string) => ({ id: `753200000000000${n}`, url: `https://www.linkedin.com/posts/namibpharmacy_x-activity-753200000000000${n}-AAAA`, date_posted: at, post_text: `Post ${n}`, use_url: 'https://www.linkedin.com/company/namibpharmacy', user_id: 'namibpharmacy' });
    // Someone else's post passed on: a shared post, which this feed does not keep.
    const repost = (n: number, at: string) => ({ ...own(n, at), url: `https://www.linkedin.com/posts/someone_x-activity-753200000000000${n}-AAAA`, use_url: 'https://www.linkedin.com/in/someone', user_id: 'someone' });
    liPage = [own(1000, '2026-11-20T09:00:00.000Z')];
    await brightDataForSocial();
    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/linkedin`, ...as(ctx.dev.t), payload: { sourceUrl: 'linkedin.com/company/namibpharmacy', provider: 'brightdata', postsPerFetch: 2, maxPosts: 10, postTypes: ['text', 'image', 'video', 'link'] } });
    expect(put.statusCode, put.body).toBe(201);
    await service.tick();
    await service.tick();
    const fetchLinkedIn = async (): Promise<void> => {
      const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/linkedin/fetch`, ...as(ctx.dev.t) });
      expect(r.statusCode, r.body).toBe(200);
      await service.tick();
      await service.tick();
    };
    const heldIds = async (): Promise<string[]> => (await entries('social_linkedin')).map((e) => e.values.post_id as string).sort();
    const triggerCount = () => bdCalls.filter((c) => new URL(c.url).pathname === '/datasets/v3/trigger').length;

    // A busy day: two reposts, the newest, then three posts of its own. The fetch reads the two reposts (and keeps neither).
    liPage = [repost(1006, '2026-11-26T16:00:00.000Z'), repost(1005, '2026-11-26T15:00:00.000Z'), own(1004, '2026-11-26T14:00:00.000Z'), own(1003, '2026-11-26T12:00:00.000Z'), own(1002, '2026-11-26T10:00:00.000Z'), ...liPage];
    await fetchLinkedIn();
    expect(await heldIds()).toEqual(['7532000000000001000']);
    // Quiet fetches: the first fill gets the two reposts back and nothing else; the next asks for them on top and moves
    // on, still counting them (they come back first again) — and the day's own posts are all in after three.
    for (let i = 0; i < 3; i++) await fetchLinkedIn();
    expect(await heldIds()).toEqual(['7532000000000001000', '7532000000000001002', '7532000000000001003', '7532000000000001004']);
    const limits = bdCalls.filter((c) => new URL(c.url).pathname === '/datasets/v3/trigger' && (c.body as Array<Record<string, unknown>>)[0]!.end_date).map((c) => Number(new URL(c.url).searchParams.get('limit_per_input')));
    expect(limits).toEqual([2, 4, 8]);
    const before = triggerCount();
    await fetchLinkedIn();
    expect(triggerCount()).toBe(before + 1); // the window is read through
  });

  it('a crowd of posts it does not keep past three times the posts kept gives the rest of that day up, asking for no more', async () => {
    const at = (n: number, iso: string, who = 'namibpharmacy') => ({ id: `753300000000000${n}`, url: `https://www.linkedin.com/posts/${who}_x-activity-753300000000000${n}-AAAA`, date_posted: iso, post_text: `Post ${n}`, use_url: who === 'namibpharmacy' ? 'https://www.linkedin.com/company/namibpharmacy' : `https://www.linkedin.com/in/${who}`, user_id: who });
    liPage = [at(1000, '2026-11-20T09:00:00.000Z')];
    await brightDataForSocial();
    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/linkedin`, ...as(ctx.dev.t), payload: { sourceUrl: 'linkedin.com/company/namibpharmacy', provider: 'brightdata', postsPerFetch: 1, maxPosts: 1, postTypes: ['text'] } });
    expect(put.statusCode, put.body).toBe(201);
    await service.tick();
    await service.tick();
    let asked = 0;
    const fetchLinkedIn = async (): Promise<void> => {
      // Taking turns, the two members of staff stay under the fetch route's rate limit.
      const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/linkedin/fetch`, ...as(asked++ % 2 ? ctx.admin.t : ctx.dev.t) });
      expect(r.statusCode, r.body).toBe(200);
      await service.tick();
      await service.tick();
    };
    // Four reposts (not kept), then a post of its own, on one day.
    liPage = [at(1016, '2026-11-26T16:00:00.000Z', 'a'), at(1015, '2026-11-26T15:00:00.000Z', 'b'), at(1014, '2026-11-26T14:00:00.000Z', 'c'), at(1013, '2026-11-26T13:00:00.000Z', 'd'), at(1010, '2026-11-26T10:00:00.000Z'), ...liPage];
    for (let i = 0; i < 7; i++) await fetchLinkedIn();
    const fills = bdCalls.filter((c) => new URL(c.url).pathname === '/datasets/v3/trigger' && (c.body as Array<Record<string, unknown>>)[0]!.end_date);
    // Never more than three times the posts kept; the crowd stopped growing, so the day was given up and the rest read through.
    expect(Math.max(...fills.map((c) => Number(new URL(c.url).searchParams.get('limit_per_input'))))).toBe(3);
    expect(fills.at(-1)!.body).toMatchObject([{ end_date: '2026-11-25T23:59:59.999Z' }]);
    const before = bdCalls.length;
    await fetchLinkedIn();
    expect(bdCalls.filter((c, i) => i >= before && new URL(c.url).pathname === '/datasets/v3/trigger')).toHaveLength(1);
    expect((await entries('social_linkedin')).map((e) => e.values.post_id)).toEqual(['7533000000000001000']);
  });

  it('the read for older posts reads at most three times the posts kept, looking for the kinds kept', async () => {
    page = pageOf(30); // text posts only
    await feed({ postsPerFetch: 5, maxPosts: 3, postTypes: ['video'] });
    // Room for 3: three reads of 3 older posts, none kept — 9 read, and it stops.
    for (let i = 0; i < 4; i++) await fetchNow();
    expect(triggers()).toHaveLength(1 + 2 + 2 + 2 + 1);
    expect(triggers().slice(1).filter((t) => t.end_date).map((t) => t.num_of_posts)).toEqual([3, 3, 3]);
    expect(await held()).toEqual([]);
  });

  it('a paused feed reads only when asked: no fill follows', async () => {
    page = pageOf(15);
    await facebookFeed({ enabled: false, postsPerFetch: 5 });
    await fetchNow();
    await fetchNow();
    expect(triggers()).toHaveLength(2);
  });

  it('a fill never changes what the feed shows; one that fails is not shown either, and the next waits a day', async () => {
    page = pageOf(15);
    await feed({ postsPerFetch: 5 });
    const before = await state();
    const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    expect(r.statusCode).toBe(200);
    await service.tick(); // the quiet read: its fill starts
    const quiet = await state();
    progress = 'failed';
    await service.tick(); // the fill fails
    const after = await state();
    expect(after).toMatchObject({ running: false, lastError: null, posts: 5 });
    expect(after.lastSuccessAt).toBe(quiet.lastSuccessAt);
    expect(quiet.lastSuccessAt).not.toBe(before.lastSuccessAt);
    progress = 'ready';
    await fetchNow();
    expect(triggers()).toHaveLength(4); // the read, and no fill after it
  });

  it('a deploy does not wait for a fill: the newest posts are in already', async () => {
    page = pageOf(15);
    await feed({ postsPerFetch: 5, fetchOnDeploy: true });
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    await service.tick(); // the quiet read: its fill starts, and is not collected yet
    expect((await state()).running).toBe(true);
    const started = Date.now();
    await service.refreshForDeploy(ctx.pid, 5_000, 1_000);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(triggers()).toHaveLength(3); // no read of its own either
  });
});

describe('export, import and duplicate', () => {
  const zipUpload = (zip: Buffer) => {
    const boundary = 'SWFEEDZIP';
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.zip"\r\nContent-Type: application/zip\r\n\r\n`);
    return { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat([head, zip, Buffer.from(`\r\n--${boundary}--\r\n`)]) };
  };
  /** Exports the project as `t`, imports the zip as staff; the new project's id and the import's report. */
  const exportAndImport = async (t: string): Promise<{ id: string; report: Record<string, unknown> }> => {
    const exp = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/export.zip`, ...as(t) });
    expect(exp.statusCode, exp.body).toBe(200);
    const res = await app.inject({ method: 'POST', url: '/projects/import/zip', ...as(ctx.dev.t), ...zipUpload(exp.rawPayload) });
    expect(res.payload).toContain('event: done');
    const frame = res.payload.slice(res.payload.lastIndexOf('event: done'));
    const report = (JSON.parse(frame.split('\n').find((l) => l.startsWith('data:'))!.slice(5).trim()) as { report: Record<string, unknown> }).report;
    return { id: report.projectId as string, report };
  };
  const feedsOf = async (projectId: string) => ((await app.inject({ method: 'GET', url: `/projects/${projectId}/social-feeds`, ...as(ctx.dev.t) })).json() as ProjectSocialFeeds).feeds;
  const setUp = async (): Promise<SocialFeedView> => {
    const fb = await facebookFeed({ postsPerFetch: 7, maxPosts: 12, fetchOnDeploy: true, postTypes: ['image', 'video', 'link'] });
    records = POSTS;
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    await service.tick();
    const json = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://data.example/site.json?key=SECRET' } });
    expect(json.statusCode, json.body).toBe(201);
    await service.settle();
    const rss = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/rss`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://paper.example/feed/?key=SECRET', enabled: false } });
    expect(rss.statusCode, rss.body).toBe(201);
    return fb;
  };

  it('an import sets the feeds up again: settings, posts, where their reads had got, the JSON document', async () => {
    const source = await setUp();
    const { id, report } = await exportAndImport(ctx.dev.t);
    expect(report.dataFeeds).toBe(3);
    const feeds = await feedsOf(id);
    const fb = feeds.find((f) => f.channel === 'facebook')!;
    expect(fb).toMatchObject({ provider: 'brightdata', enabled: true, postsPerFetch: 7, maxPosts: 12, fetchOnDeploy: true, postTypes: ['image', 'video', 'link'], dataset: 'social_facebook' });
    expect(fb.state).toMatchObject({ posts: 3, newestPostAt: '2026-11-26T07:18:20.000Z', lastError: null });
    expect(fb.id).not.toBe(source.id); // the id names the public endpoint: a new feed, a new one
    expect(feeds.find((f) => f.channel === 'rss')).toMatchObject({ sourceUrl: 'https://paper.example/feed/?key=SECRET', enabled: false });
    expect(feeds.find((f) => f.channel === 'json')!.state.snapshotBytes).toBeGreaterThan(0);

    // The posts came in with their entries and media, and the public JSON of the new feed serves them.
    const rows = (await app.inject({ method: 'GET', url: `/projects/${id}/content/entry?dataset=social_facebook`, ...as(ctx.dev.t) })).json() as { items: Array<{ values: Record<string, unknown> }> };
    expect(rows.items.map((r) => r.values.post_id).sort()).toEqual(['101', '102', '103']);
    const pub = (await app.inject({ method: 'GET', url: `/feeds/${fb.id}.json` })).json() as SocialFeedPublic;
    expect(pub.posts.map((p) => p.id)).toEqual(['101', '102', '103']);
    expect((await app.inject({ method: 'GET', url: pub.posts[0]!.media[0]!.src })).statusCode).toBe(200);

    // It reads at its next scheduled time, not the moment it exists (a duplicate would pay for a read at once).
    await service.tick();
    expect((await feedsOf(id)).find((f) => f.channel === 'facebook')!.state).toMatchObject({ running: false, lastFetchAt: null });

    // Its next read asks only for newer posts — and the posts it holds are not stored twice.
    records = POSTS;
    const fetched = await app.inject({ method: 'POST', url: `/projects/${id}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    expect(fetched.statusCode, fetched.body).toBe(200);
    expect(bdCalls.at(-1)!.body).toMatchObject([{ start_date: '2026-11-26T07:18:21.000Z' }]);
    await service.tick();
    expect((await feedsOf(id)).find((f) => f.channel === 'facebook')!.state.posts).toBe(3);
  });

  it("someone else's export leaves out the RSS and JSON addresses (they can carry a key): those feeds come in paused, asking for one", async () => {
    await setUp();
    const exp = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/export.zip`, ...as(ctx.client.t) });
    expect(exp.statusCode).toBe(200);
    const JSZip = (await import('jszip')).default;
    const bundleText = await (await JSZip.loadAsync(exp.rawPayload)).file('bundle.json')!.async('string');
    expect(bundleText).toContain('"dataFeeds"');
    expect(bundleText).not.toContain('SECRET');
    const { id } = await exportAndImport(ctx.client.t);
    const feeds = await feedsOf(id);
    for (const channel of ['rss', 'json'] as const) {
      const f = feeds.find((x) => x.channel === channel)!;
      expect(f.enabled).toBe(false);
      expect(f.sourceUrl).not.toContain('SECRET');
      expect(f.state.lastError!.message).toMatch(/left out of the export/);
    }
    expect(feeds.find((f) => f.channel === 'json')!.state.snapshotBytes).toBeNull();
    expect(feeds.find((f) => f.channel === 'facebook')!.state.posts).toBe(3);
  });

  it('a duplicate carries the feeds too', async () => {
    await setUp();
    const dup = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/duplicate`, ...as(ctx.dev.t) });
    expect(dup.statusCode, dup.body).toBe(201);
    const id = (dup.json() as { project: { id: string } }).project.id;
    const feeds = await feedsOf(id);
    expect(feeds.map((f) => f.channel).sort()).toEqual(['facebook', 'json', 'rss']);
    expect(feeds.find((f) => f.channel === 'facebook')!.state.posts).toBe(3);
  });

  it('a feed whose address is not valid comes in paused, asking for one — the rest of the import stands', async () => {
    await setUp();
    const exp = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/export.zip`, ...as(ctx.dev.t) });
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(exp.rawPayload);
    const bundle = JSON.parse(await zip.file('bundle.json')!.async('string')) as { dataFeeds: Array<{ channel: string; sourceUrl: string; newestPostAt: string | null }> };
    const fb = bundle.dataFeeds.find((f) => f.channel === 'facebook')!;
    fb.sourceUrl = 'https://example.com/not-facebook';
    fb.newestPostAt = '2999-01-01T00:00:00.000Z'; // from the future: taken as now
    zip.file('bundle.json', JSON.stringify(bundle));
    const res = await app.inject({ method: 'POST', url: '/projects/import/zip', ...as(ctx.dev.t), ...zipUpload(await zip.generateAsync({ type: 'nodebuffer' })) });
    expect(res.payload).toContain('event: done');
    const frame = res.payload.slice(res.payload.lastIndexOf('event: done'));
    const id = (JSON.parse(frame.split('\n').find((l) => l.startsWith('data:'))!.slice(5).trim()) as { report: { projectId: string } }).report.projectId;
    const feed = (await feedsOf(id)).find((f) => f.channel === 'facebook')!;
    expect(feed.enabled).toBe(false);
    expect(feed.state.lastError!.message).toMatch(/not valid: enter it again/);
    expect(feed.state.posts).toBe(3);
    expect(Date.parse(feed.state.newestPostAt!)).toBeLessThanOrEqual(Date.now());
  });

  it('a bundle without its feed still brings no feed dataset', async () => {
    await setUp();
    const exp = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/export.zip`, ...as(ctx.dev.t) });
    // The same project, its feeds taken out of the bundle: their datasets stay out with them.
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(exp.rawPayload);
    const bundle = JSON.parse(await zip.file('bundle.json')!.async('string')) as Record<string, unknown>;
    delete bundle.dataFeeds;
    zip.file('bundle.json', JSON.stringify(bundle));
    const res = await app.inject({ method: 'POST', url: '/projects/import/zip', ...as(ctx.dev.t), ...zipUpload(await zip.generateAsync({ type: 'nodebuffer' })) });
    const frame = res.payload.slice(res.payload.lastIndexOf('event: done'));
    const id = ((JSON.parse(frame.split('\n').find((l) => l.startsWith('data:'))!.slice(5).trim()) as { report: Record<string, unknown> }).report.projectId) as string;
    const datasets = (await app.inject({ method: 'GET', url: `/projects/${id}/content/dataset`, ...as(ctx.dev.t) })).json() as { items: Array<{ slug: string }> };
    expect(datasets.items.map((d) => d.slug)).not.toContain('social_facebook');
    expect(await feedsOf(id)).toEqual([]);
  });
});

describe('money and failures', () => {
  it('a fetch the budget cannot cover is refused before the provider is asked; a client sees only that it failed', async () => {
    await facebookFeed();
    const budget = await app.inject({ method: 'PUT', url: '/admin/social-feeds', ...as(ctx.admin.t), payload: { monthlyBudgetUsd: 0.001 } });
    expect(budget.statusCode).toBe(200);
    const r = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/facebook/fetch`, ...as(ctx.dev.t) });
    expect(r.statusCode).toBe(409);
    expect((r.json() as { error: string }).error).toMatch(/^this month's social feeds budget is used up/);
    expect(bdCalls).toEqual([]);
    const forClient = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.client.t) })).json() as ProjectSocialFeeds;
    expect(forClient.feeds[0]!.state.lastError!.message).toBe('the last fetch did not succeed');
    const forStaff = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(ctx.dev.t) })).json() as ProjectSocialFeeds;
    expect(forStaff.feeds[0]!.state.lastError!.message).toMatch(/budget is used up/);
  });
});

describe('fetch on deploy', () => {
  it('a publish fetches the feeds that ask for it first, so the build has their posts', async () => {
    await facebookFeed({ fetchOnDeploy: true, enabled: false });
    records = POSTS;
    const page = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/page/posts`,
      ...as(ctx.dev.t),
      payload: { id: 'posts', path: 'posts', title: 'Posts', status: 'published', source: '<section>{{#sw-feed "facebook" limit=5}}<p data-sw-field="text"></p>{{/sw-feed}}</section>' },
    });
    expect(page.statusCode, page.body).toBe(200);
    const published = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/publish`, ...as(ctx.dev.t), payload: {} });
    expect(published.statusCode, published.body).toBe(200);
    expect(bdCalls.map((c) => new URL(c.url).pathname)).toContain('/datasets/v3/trigger');
    const html = await readFile(join(base, 'sites', 'pharmacy', 'posts', 'index.html'), 'utf8');
    expect(html).toContain('>New serum in store</p>');
  });
});

describe("the feed's dataset belongs to the feed", () => {
  it('cannot be created, reshaped, renamed or deleted from outside the feed set-up; removing the feed deletes it', async () => {
    await facebookFeed();
    const dataset = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/dataset/social_facebook`, ...as(ctx.dev.t) })).json() as { item: Record<string, unknown> };
    const reshape = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/content/dataset/social_facebook`, ...as(ctx.dev.t), payload: { ...dataset.item, fields: [] } });
    expect(reshape.statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/projects/${ctx.pid}/content/dataset/social_facebook`, ...as(ctx.dev.t) })).statusCode).toBe(403);
    const taken = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/content/dataset/social_instagram`, ...as(ctx.dev.t), payload: { id: 'social_instagram', name: 'Mine', slug: 'social_instagram', fields: [{ name: 'a', type: 'text' }] } });
    expect(taken.statusCode).toBe(403);
    const del = await app.inject({ method: 'DELETE', url: `/projects/${ctx.pid}/social-feeds/facebook`, ...as(ctx.dev.t) });
    expect(del.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/dataset/social_facebook`, ...as(ctx.dev.t) })).statusCode).toBe(404);
  });
});

describe('RSS, and publishing', () => {
  it('reads an RSS feed with each article’s page image, and publishes the posts into _assets/social/rss/', async () => {
    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/rss`, ...as(ctx.dev.t), payload: { sourceUrl: 'http://paper.example/feed/' } });
    expect(put.statusCode, put.body).toBe(201);
    const feed = (put.json() as { feed: SocialFeedView }).feed;
    expect(feed.sourceUrl).toBe('https://paper.example/feed/');
    // RSS is read at once, without a provider.
    const fetched = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/rss/fetch`, ...as(ctx.dev.t) });
    expect(fetched.statusCode, fetched.body).toBe(200);
    await service.settle(); // read in the background
    // The public JSON names an RSS feed by its site only: a feed address can carry a private token.
    const pub = (await app.inject({ method: 'GET', url: `/feeds/${feed.id}.json` })).json() as SocialFeedPublic;
    expect(pub.source.url).toBe('https://paper.example/');
    const rows = await entries('social_rss');
    expect(rows.map((r) => r.values.title).sort()).toEqual(['First story', 'Second story']);
    expect(rows.find((r) => r.values.title === 'First story')!.values).toMatchObject({ text: 'One & only', url: 'https://paper.example/one/', type: 'image' });
    expect(mediaFetches).toContain('https://paper.example/one/');

    const page = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/page/news`,
      ...as(ctx.dev.t),
      payload: { id: 'news', path: 'news', title: 'News', status: 'published', source: '<section>{{#sw-feed "rss" limit=5}}<article><h2 data-sw-field="title"></h2><img data-sw-field="image" alt=""><a data-sw-field="url">Read</a></article>{{else}}<p>Loading…</p>{{/sw-feed}}</section>' },
    });
    expect(page.statusCode, page.body).toBe(200);
    const published = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/publish`, ...as(ctx.dev.t), payload: {} });
    expect(published.statusCode, published.body).toBe(200);
    const site = join(base, 'sites', 'pharmacy');
    const html = await readFile(join(site, 'news', 'index.html'), 'utf8');
    expect(html).toContain('data-sw-component="social-feed"');
    // The feed's id and the platform's base (here the page's own origin), never a rebased address.
    expect(html).toContain(`data-sw-feed-id="${feed.id}" data-sw-feed-base`);
    expect(html).toContain('>First story</h2>');
    expect(html).toContain('data-sw-post-id="p1"');
    expect(html).toMatch(/src="(?:\.\.\/)?_assets\/social\/rss\/[A-Za-z0-9]+-/);
    const files = await readdir(join(site, '_assets', 'social', 'rss'));
    expect(files.length).toBeGreaterThan(0);
    // The runtime ships on the page.
    expect(html).toMatch(/c-socialfeed\.js/);
  });
});

describe('the JSON feed', () => {
  const view = async (t = ctx.dev.t) => (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/social-feeds`, ...as(t) })).json() as ProjectSocialFeeds;
  const publishedHome = async () => {
    const published = await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/publish`, ...as(ctx.dev.t), payload: {} });
    expect(published.statusCode, published.body).toBe(200);
    return readFile(join(base, 'sites', 'pharmacy', 'hours', 'index.html'), 'utf8');
  };

  it('replaces the website settings’ JSON data URL: cleared there, fetched at once into a snapshot the build renders as website.json_data', async () => {
    // The address set where it used to be.
    const settings = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/settings/settings`,
      ...as(ctx.dev.t),
      payload: { identity: { name: 'Pharmacy' }, website: { jsonDataUrl: 'https://legacy.invalid/data.json', siteUrl: 'https://pharmacy.example' }, settings: {} },
    });
    expect(settings.statusCode, settings.body).toBe(200);
    expect((await view()).legacyJsonDataUrl).toBe('https://legacy.invalid/data.json');

    // Staff only: the address can carry a key.
    expect((await view(ctx.client.t)).legacyJsonDataUrl).toBeUndefined();

    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://data.example/site.json?key=SECRET' } });
    expect(put.statusCode, put.body).toBe(201);
    const feed = (put.json() as { feed: SocialFeedView }).feed;
    expect(feed).toMatchObject({ channel: 'json', provider: null, dataset: null, endpointUrl: null });
    // The first document is read at once: the site is without one for seconds, not until the schedule comes round.
    expect(feed.state.running).toBe(true);
    expect((await view()).legacyJsonDataUrl).toBeUndefined();
    // The website settings no longer hold the old address; the rest of them stays as it was.
    const stored = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/settings/settings`, ...as(ctx.dev.t) })).json() as { item: { website?: Record<string, unknown> } };
    expect(stored.item.website).not.toHaveProperty('jsonDataUrl');
    expect(stored.item.website?.siteUrl).toBe('https://pharmacy.example');
    // A client sees the address by its site only.
    expect((await view(ctx.client.t)).feeds[0]!.sourceUrl).toBe('https://data.example/');
    expect((await view()).feeds[0]!.sourceUrl).toBe('https://data.example/site.json?key=SECRET');
    const page = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/page/hours`,
      ...as(ctx.dev.t),
      payload: { id: 'hours', path: 'hours', title: 'Hours', status: 'published', source: '<section><h2>{{ website.json_data.title }}</h2>{{#each website.json_data.days}}<p>{{this}}</p>{{/each}}</section>' },
    });
    expect(page.statusCode, page.body).toBe(200);
    // No dataset and no public endpoint: the document is the site's build data.
    expect((await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/content/dataset/social_json`, ...as(ctx.dev.t) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/feeds/${feed.id}.json` })).statusCode).toBe(404);
    // A client cannot set it up.
    expect((await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.client.t), payload: { sourceUrl: 'https://data.example/other.json' } })).statusCode).toBe(403);

    await service.settle();
    const state = (await view()).feeds[0]!.state;
    expect(state).toMatchObject({ running: false, lastError: null, snapshotBytes: Buffer.byteLength(JSON.stringify(JSON.parse(jsonDoc))) });
    expect(await publishedHome()).toContain('<h2>Opening hours</h2>');

    expect((await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { fetchOnDeploy: true } })).statusCode).toBe(200);
    // Fetch on deploy: the publish reads the document again first, so the site goes out with the newest one.
    jsonDoc = '{"title":"Holiday hours","days":["Wed"],"__proto__":{"polluted":true}}';
    const html = await publishedHome();
    expect(html).toContain('<h2>Holiday hours</h2>');
    expect(html).toContain('<p>Wed</p>');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a document that is not JSON is an error and keeps the last good one; removing the feed forgets it', async () => {
    await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://data.example/site.json' } });
    await service.settle();
    jsonDoc = '<html>not json</html>';
    await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/social-feeds/json/fetch`, ...as(ctx.dev.t) });
    await service.settle();
    const state = (await view()).feeds[0]!.state;
    expect(state.lastError?.message).toMatch(/did not answer with JSON/);
    expect(state.snapshotBytes).toBeGreaterThan(0);
    await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/content/page/hours`, ...as(ctx.dev.t), payload: { id: 'hours', path: 'hours', title: 'Hours', status: 'published', source: '<h2>{{ website.json_data.title }}</h2>' } });
    expect(await publishedHome()).toContain('<h2>Opening hours</h2>');

    // A new address drops the old address's document.
    expect((await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://data.example/other.json' } })).statusCode).toBe(200);
    expect((await view()).feeds[0]!.state.snapshotBytes).toBeNull();
    // A JSON data URL written to the website settings while the feed exists is not read (here it cannot resolve: if a
    // publish read it, the publish would fail).
    const settings = await app.inject({
      method: 'PUT',
      url: `/projects/${ctx.pid}/content/settings/settings`,
      ...as(ctx.dev.t),
      payload: { identity: { name: 'Pharmacy' }, website: { jsonDataUrl: 'https://legacy.invalid/data.json' }, settings: {} },
    });
    expect(settings.statusCode, settings.body).toBe(200);
    expect(await publishedHome()).toContain('<h2></h2>');

    expect((await app.inject({ method: 'DELETE', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t) })).statusCode).toBe(200);
    expect((await view()).feeds).toEqual([]);
    // Without a JSON feed, the website settings' address is the one read again, as before data feeds.
    expect((await app.inject({ method: 'POST', url: `/projects/${ctx.pid}/publish`, ...as(ctx.dev.t), payload: {} })).statusCode).toBe(409);
  });

  it('set up paused, it still reads its first document, so the site does not lose the data the old address gave it', async () => {
    const put = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'https://data.example/site.json', enabled: false } });
    expect(put.statusCode, put.body).toBe(201);
    await service.settle();
    const feed = (await view()).feeds[0]!;
    expect(feed).toMatchObject({ enabled: false, state: { nextFetchAt: null, lastError: null } });
    expect(feed.state.snapshotBytes).toBeGreaterThan(0);
  });

  it('refuses a JSON feed that is not https', async () => {
    const r = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/social-feeds/json`, ...as(ctx.dev.t), payload: { sourceUrl: 'http://data.example/site.json' } });
    expect(r.statusCode).toBe(400);
  });
});

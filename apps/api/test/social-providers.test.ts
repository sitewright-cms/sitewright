import { describe, expect, it } from 'vitest';
import { brightDataInput, brightDataSocial, instagramMediaId, pacificDate, readBrightDataRecord } from '../src/social/providers/brightdata.js';
import { apifySocial, readApifyItem } from '../src/social/providers/apify.js';
import { toDate } from '../src/social/providers/common.js';
import { SocialFeedService, classifyPost, entryIdFor, fullSizeImageUrl, postLabel } from '../src/social/service.js';
import { EMPTY_FILL, type Feed } from '../src/social/repo.js';
import type { FetchedPost } from '../src/social/providers/types.js';
import { isDue, slotsAround } from '../src/social/schedule.js';
import { ogImageOf, parseFeed } from '../src/social/rss.js';
import type { FetchLike, SocialFetchRequest } from '../src/social/providers/types.js';

/**
 * The two providers read the same networks in different shapes; these records are SHAPED like what each answered for
 * real pages on 2026-11-30 (Facebook, Instagram, LinkedIn company and profile), with made-up values. Both must come out
 * as the same post — same id, same type — so a feed switched from one provider to the other changes nothing.
 */

const IMG = 'https://scontent-xyz.xx.fbcdn.net/v/t51.1/1_n.jpg?stp=dst-jpg&ctp=p526x296&oh=00_x&oe=6B13AEAE';
const VID = 'https://video-xyz.xx.fbcdn.net/o1/v/t2/f2/m69/x.mp4?efg=x';

describe('Facebook: both providers read photos, videos, links and shares the same way', () => {
  it('Bright Data', () => {
    const photo = readBrightDataRecord('facebook', { post_id: '111', url: 'https://www.facebook.com/P/posts/pfbid1', date_posted: '2026-11-26T07:18:20.000Z', content: 'Hello\nworld', attachments: [{ type: 'Photo', url: IMG }], page_name: 'Page' })!;
    expect(photo).toMatchObject({ id: '111', text: 'Hello\nworld', media: [{ type: 'image', url: IMG }], link: null, shared: null });
    expect(classifyPost(photo)).toBe('image');

    const video = readBrightDataRecord('facebook', { post_id: '112', url: 'https://www.facebook.com/reel/1', date_posted: '2026-11-30T20:00:46.000Z', attachments: [{ type: 'Video', url: 'https://www.facebook.com/reel/1', video_url: VID, thumbnail_url: IMG }] })!;
    expect(video.media).toEqual([{ type: 'video', url: VID, posterUrl: IMG, width: null, height: null, alt: '' }]);
    expect(classifyPost(video)).toBe('video');

    // A link post lists its preview image as an attachment too: that image is the link's, not a photo of the post.
    const link = readBrightDataRecord('facebook', {
      post_id: '113',
      url: 'https://www.facebook.com/P/posts/pfbid3',
      date_posted: '2026-06-04T23:17:55.000Z',
      content: 'Welcome our latest client',
      attachments: [{ type: 'Photo', url: 'https://external.xx.fbcdn.net/emg1/v/t13/1?url=x' }],
      post_external_link: 'https://client.example/',
      post_external_title: 'Homepage',
      post_external_image: 'https://external.xx.fbcdn.net/emg1/v/t13/1?url=x',
    })!;
    expect(link.media).toEqual([]);
    expect(link.link).toEqual({ url: 'https://client.example/', title: 'Homepage', description: null, imageUrl: 'https://external.xx.fbcdn.net/emg1/v/t13/1?url=x' });
    expect(classifyPost(link)).toBe('link');

    const share = readBrightDataRecord('facebook', {
      post_id: '114',
      url: 'https://www.facebook.com/P/posts/pfbid4',
      date_posted: '2026-10-22T15:28:44.000Z',
      content: 'Our systems are protected',
      original_post: { post_url: 'https://www.facebook.com/News/posts/pfbidX', user_name: 'News', content: 'A bug was found', attachments: [{ type: 'Photo', url: IMG }] },
    })!;
    expect(share.shared).toEqual({ author: 'News', url: 'https://www.facebook.com/News/posts/pfbidX', text: 'A bug was found' });
    expect(share.media).toHaveLength(1);
    expect(classifyPost(share)).toBe('share');
  });

  it('Apify — a video file hides inside the media object; a link preview is a generic attachment', () => {
    const video = readApifyItem('facebook', {
      postId: '112',
      url: 'https://www.facebook.com/reel/1',
      time: '2026-11-30T20:00:46.000Z',
      media: [{ __typename: 'Video', thumbnailImage: { uri: IMG }, width: 720, height: 1280, videoDeliveryLegacyFields: { browser_native_sd_url: 'https://video.example/sd.mp4', browser_native_hd_url: VID } }],
    })!;
    expect(video.media).toEqual([{ type: 'video', url: VID, posterUrl: IMG, width: 720, height: 1280, alt: '' }]);
    expect(classifyPost(video)).toBe('video');

    const link = readApifyItem('facebook', {
      postId: '113',
      url: 'https://www.facebook.com/P/posts/pfbid3',
      time: '2026-06-04T23:17:55.000Z',
      text: 'Welcome our latest client',
      link: 'https://client.example/',
      previewTitle: 'Homepage',
      previewDescription: 'What they do',
      media: [{ __typename: 'GenericAttachmentMedia', large_share_image: { uri: 'https://external.xx.fbcdn.net/emg1/v/t13/1?url=x' } }],
    })!;
    expect(link.media).toEqual([]);
    expect(link.link).toEqual({ url: 'https://client.example/', title: 'Homepage', description: 'What they do', imageUrl: 'https://external.xx.fbcdn.net/emg1/v/t13/1?url=x' });

    const share = readApifyItem('facebook', {
      postId: '114',
      url: 'https://www.facebook.com/P/posts/pfbid4',
      time: '2026-10-22T15:28:44.000Z',
      text: 'Our systems are protected',
      sharedPost: { url: 'https://www.facebook.com/News/posts/pfbidX', user: { name: 'News' }, text: 'A bug was found', media: [{ __typename: 'Photo', photo_image: { uri: IMG, width: 640, height: 640 } }] },
    })!;
    expect(share.shared).toEqual({ author: 'News', url: 'https://www.facebook.com/News/posts/pfbidX', text: 'A bug was found' });
    expect(share.media).toEqual([{ type: 'image', url: IMG, posterUrl: null, width: 640, height: 640, alt: '' }]);
  });
});

describe('Instagram: the shortcode is the id on both sides', () => {
  it('reads a reel and a carousel', () => {
    const bd = readBrightDataRecord('instagram', {
      shortcode: 'DgYGeiJvX-U',
      url: 'https://www.instagram.com/p/DgYGeiJvX-U',
      date_posted: '2026-11-30T18:59:49.000Z',
      description: 'A lamp',
      thumbnail: IMG,
      post_content: [{ type: 'Video', url: VID }],
    })!;
    const ap = readApifyItem('instagram', { shortCode: 'DgYGeiJvX-U', url: 'https://www.instagram.com/p/DgYGeiJvX-U/', timestamp: '2026-11-30T18:59:49.000Z', type: 'Video', caption: 'A lamp', displayUrl: IMG, videoUrl: VID })!;
    expect(bd.id).toBe(ap.id);
    expect(classifyPost(bd)).toBe('video');
    expect(classifyPost(ap)).toBe('video');
    expect(ap.media[0]).toMatchObject({ type: 'video', url: VID, posterUrl: IMG });
    const carousel = readApifyItem('instagram', {
      shortCode: 'ABC',
      url: 'https://www.instagram.com/p/ABC/',
      timestamp: '2026-11-01T00:00:00.000Z',
      type: 'Sidecar',
      childPosts: [
        { type: 'Image', displayUrl: 'https://cdn.example/1.jpg' },
        { type: 'Image', displayUrl: 'https://cdn.example/2.jpg' },
      ],
    })!;
    expect(carousel.media.map((m) => m.url)).toEqual(['https://cdn.example/1.jpg', 'https://cdn.example/2.jpg']);
  });
});

describe('LinkedIn: the activity id in the address names a post on both sides', () => {
  const url = 'https://www.linkedin.com/posts/someone_tag-activity-7531614907872649217-LgZg';
  it('a post by someone else on the profile is a share, whichever provider read it', () => {
    const bd = readBrightDataRecord('linkedin', { id: '7531614907872649217', url, date_posted: '2026-11-26T07:08:44.674Z', post_text: 'At the forum', use_url: 'https://www.linkedin.com/in/someone', user_id: 'someone', images: ['https://media.licdn.com/a.jpg'], videos: [], repost: { repost_url: null } }, 'phillip-theissen')!;
    const ap = readApifyItem('linkedin', { id: '7531619281600651264', linkedinUrl: url, postedAt: { date: '2026-11-26T07:26:07.453Z' }, content: 'At the forum', author: { publicIdentifier: 'someone', name: 'Some One' }, postImages: [{ url: 'https://media.licdn.com/a.jpg', width: 800, height: 600 }] }, 'phillip-theissen')!;
    expect(bd.id).toBe('7531614907872649217');
    expect(ap.id).toBe(bd.id);
    expect(classifyPost(bd)).toBe('share');
    expect(classifyPost(ap)).toBe('share');
    expect(bd.text).toBe('');
    expect(ap.shared).toEqual({ author: 'Some One', url, text: 'At the forum' });
  });

  it("a repost keeps the poster's words and the original's; LinkedIn's own placeholders and embed pages are dropped", () => {
    const bd = readBrightDataRecord(
      'linkedin',
      {
        id: '7519521233709981696',
        url: 'https://www.linkedin.com/posts/phillip-theissen_x-activity-7519521233709981696-AAAA',
        date_posted: '2026-10-23T22:12:48.064Z',
        post_type: 'repost',
        post_text: 'He is generous',
        use_url: 'https://www.linkedin.com/in/phillip-theissen',
        images: ['https://static.licdn.com/aero-v1/sc/h/placeholder'],
        videos: ['https://dms.licdn.com/playlist/vid/v2/x/mp4-720p/0/1?e=1', 'https://www.linkedin.com/embed/feed/update/urn:li:activity:1'],
        video_thumbnail: 'https://media.licdn.com/thumb.jpg',
        repost: { repost_url: 'https://www.linkedin.com/feed/update/urn:li:share:1', repost_user_id: 'jesse', repost_text: 'I used to pitch alone' },
      },
      'phillip-theissen',
    )!;
    expect(bd.text).toBe('He is generous');
    expect(bd.shared).toEqual({ author: 'jesse', url: 'https://www.linkedin.com/feed/update/urn:li:share:1', text: 'I used to pitch alone' });
    expect(bd.media).toEqual([{ type: 'video', url: 'https://dms.licdn.com/playlist/vid/v2/x/mp4-720p/0/1?e=1', posterUrl: 'https://media.licdn.com/thumb.jpg', width: null, height: null, alt: '' }]);
  });

  it('an article share is a link post with its preview (Apify)', () => {
    const ap = readApifyItem('linkedin', {
      id: '7518916558321184768',
      linkedinUrl: 'https://www.linkedin.com/posts/me_x-activity-7518916558321184768-AAAA',
      postedAt: { date: '2026-10-22T06:10:02.218Z' },
      content: 'Read this',
      author: { publicIdentifier: 'me', name: 'Me' },
      article: { title: 'The article', link: 'https://news.example/a', subtitle: 'news.example', image: { url: 'https://media.licdn.com/article.jpg', width: 1280, height: 672 } },
    }, 'me')!;
    expect(ap.link).toEqual({ url: 'https://news.example/a', title: 'The article', description: 'news.example', imageUrl: 'https://media.licdn.com/article.jpg' });
    expect(classifyPost(ap)).toBe('link');
  });
});

/** A fake provider API answering by path, recording what was asked. */
function fakeApi(routes: Record<string, (body: unknown, url: string) => { status?: number; body: unknown }>): { fetch: FetchLike; calls: Array<{ url: string; body: unknown; auth: string | undefined }> } {
  const calls: Array<{ url: string; body: unknown; auth: string | undefined }> = [];
  const fetch: FetchLike = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, auth: init.headers.authorization });
    const path = new URL(url).pathname;
    const route = Object.keys(routes).find((p) => path.startsWith(p));
    if (!route) return { ok: false, status: 404, text: async () => '{}' };
    const r = routes[route]!(body, url);
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
  };
  return { fetch, calls };
}

const ALL_TYPES = ['text', 'image', 'video', 'link', 'share'] as const;
const request = (channel: SocialFetchRequest['channel'], over: Partial<SocialFetchRequest> = {}): SocialFetchRequest => ({
  channel,
  sourceUrl: channel === 'facebook' ? 'https://www.facebook.com/P/' : channel === 'instagram' ? 'https://www.instagram.com/a/' : 'https://www.linkedin.com/company/acme/',
  handle: channel === 'facebook' ? 'P' : channel === 'instagram' ? 'a' : 'acme',
  limit: 10,
  since: null,
  until: null,
  types: [...ALL_TYPES],
  held: [],
  ...over,
});
const fbRequest = (since: Date | null): SocialFetchRequest => request('facebook', { since });

describe('Bright Data: trigger, wait, read the snapshot', () => {
  it('asks for posts after the newest one held, with a cap, the key in the header', async () => {
    const api = fakeApi({ '/datasets/v3/trigger': () => ({ body: { snapshot_id: 'sd_abc123def' } }) });
    const { ref } = await brightDataSocial.submit({ apiKey: 'KEY' }, fbRequest(new Date('2026-11-26T07:16:00.000Z')), { fetch: api.fetch });
    expect(ref).toBe('sd_abc123def');
    const call = api.calls[0]!;
    expect(call.url).toContain('dataset_id=gd_lkaxegm826bjpoo9m5');
    expect(call.url).toContain('limit_per_input=10');
    expect(call.url).not.toContain('KEY');
    expect(call.auth).toBe('Bearer KEY');
    // A second after it: that post (read already) does not come back.
    expect(call.body).toEqual([{ url: 'https://www.facebook.com/P/', num_of_posts: 10, start_date: '2026-11-26T07:16:01.000Z' }]);
  });

  it('a LinkedIn profile is discovered by profile, a company by company', async () => {
    const api = fakeApi({ '/datasets/v3/trigger': () => ({ body: { snapshot_id: 'sd_abc123def' } }) });
    await brightDataSocial.submit({ apiKey: 'K' }, request('linkedin', { sourceUrl: 'https://www.linkedin.com/in/someone/', handle: 'someone', limit: 5 }), { fetch: api.fetch });
    expect(api.calls[0]!.url).toContain('discover_by=profile_url');
    await brightDataSocial.submit({ apiKey: 'K' }, request('linkedin', { limit: 5 }), { fetch: api.fetch });
    expect(api.calls[1]!.url).toContain('discover_by=company_url');
  });

  it('a date out of range is no date', () => {
    expect(toDate(9e15)).toBeNull();
    expect(toDate(1_764_000_000)).toEqual(new Date(1_764_000_000_000));
  });

  it('an Instagram shortcode is its numeric media id in base 64 (checked against Bright Data records)', () => {
    expect(instagramMediaId('DgYGeiJvX-U')).toBe('4042009152099024788');
    expect(instagramMediaId('DYvyjVYSbAZ')).toBe('3904561732416811033');
    expect(instagramMediaId('not a shortcode')).toBeUndefined();
  });

  it('Instagram reads whole days in California: the window starts on the Pacific date, held posts in it left out by media id', () => {
    // 26 Nov 07:16 UTC is still 25 Nov in California (PST, UTC−8).
    expect(pacificDate(new Date('2026-11-26T07:16:00Z'))).toBe('2026-11-25');
    expect(pacificDate(new Date('2026-07-01T06:59:00Z'))).toBe('2026-06-30'); // PDT, UTC−7
    const since = new Date('2026-11-30T18:59:49Z');
    const held = [
      { id: 'DgYGeiJvX-U', postedAt: since },
      { id: 'DgXXXXXXXXX', postedAt: new Date('2026-11-30T09:00:00Z') }, // 01:00 in California: in the day's window
      { id: 'DfAAAAAAAAA', postedAt: new Date('2026-11-30T07:00:00Z') }, // 29 Nov there: outside it
    ];
    const { input, perInput } = brightDataInput(request('instagram', { since, held }));
    expect(input).toEqual({ url: 'https://www.instagram.com/a/', start_date: '2026-11-30', num_of_posts: 10, posts_to_not_include: [instagramMediaId('DgYGeiJvX-U'), instagramMediaId('DgXXXXXXXXX')] });
    expect(perInput).toBe(10);
  });

  it('Facebook starts a second after the newest post read, so "nothing new" comes back empty — and free', () => {
    const since = new Date('2026-11-04T14:17:25Z');
    const { input } = brightDataInput(request('facebook', { since, held: [{ id: '1668379648313196', postedAt: since }, { id: '1655480136269814', postedAt: new Date('2026-10-22T15:28:44Z') }] }));
    expect(input).toEqual({ url: 'https://www.facebook.com/P/', start_date: '2026-11-04T14:17:26.000Z', num_of_posts: 10 });
  });

  it('a read for older posts ends a second before the oldest read on Facebook, so that post (kept or not) cannot crowd it', () => {
    const until = new Date('2024-05-19T18:10:23Z');
    const { input, perInput } = brightDataInput(request('facebook', { until, limit: 4, held: [{ id: '973101591174342', postedAt: until }] }));
    expect(input).toEqual({ url: 'https://www.facebook.com/P/', end_date: '2024-05-19T18:10:22.000Z', num_of_posts: 4 });
    expect(perInput).toBe(4);
    // Instagram's end is a whole Pacific day; it leaves the held posts of that day out before counting.
    const igUntil = new Date('2026-05-25T03:36:07Z'); // 24 May in California
    const ig = brightDataInput(request('instagram', { until: igUntil, limit: 2, held: [{ id: 'DYvyjVYSbAZ', postedAt: igUntil }, { id: 'DYx4N_iy6VA', postedAt: new Date('2026-05-25T23:05:54Z') }] }));
    expect(ig.input).toMatchObject({ end_date: '2026-05-24', num_of_posts: 2, posts_to_not_include: [instagramMediaId('DYvyjVYSbAZ')] });
    // Before a day's very start: the day before.
    expect(brightDataInput(request('instagram', { until: new Date('2026-05-25T07:00:00Z') })).input).toMatchObject({ end_date: '2026-05-24' });
  });

  it('a crowded read steps past its edge: a second (Facebook), the Pacific day (Instagram, across a change of clocks), the UTC day (LinkedIn)', () => {
    const at = new Date('2026-11-01T09:30:00Z'); // 1 Nov, 01:30 PST — the clocks went back at 02:00 PDT that night
    expect(brightDataSocial.earlierEdge('facebook', at)).toEqual(new Date('2026-11-01T09:29:59Z'));
    expect(brightDataSocial.earlierEdge('instagram', at)).toEqual(new Date('2026-11-01T07:00:00Z')); // midnight PDT
    expect(brightDataSocial.earlierEdge('instagram', new Date('2026-11-01T07:00:00Z'))).toEqual(new Date('2026-10-31T07:00:00Z'));
    expect(brightDataSocial.earlierEdge('instagram', new Date('2026-03-08T12:00:00Z'))).toEqual(new Date('2026-03-08T08:00:00Z')); // midnight PST, clocks go forward at 02:00
    expect(brightDataSocial.earlierEdge('linkedin', at)).toEqual(new Date('2026-11-01T00:00:00Z'));
    expect(brightDataSocial.earlierEdge('linkedin', new Date('2026-11-01T00:00:00Z'))).toEqual(new Date('2026-10-31T00:00:00Z'));
    expect(apifySocial.earlierEdge('facebook', at)).toEqual(new Date('2026-11-01T09:29:00Z'));
  });

  it('LinkedIn reads whole UTC days: a read for older posts asks on top for each held post its last day brings back first', () => {
    // Held: the newest of four posts on 26 Nov (the read's end), one on a later day, the newest before them (its start).
    const until = new Date('2026-11-26T18:55:55.764Z');
    const since = new Date('2026-11-23T07:02:14.369Z');
    const held = [
      { id: '7531792876763058176', postedAt: until },
      { id: '7533032335890587648', postedAt: new Date('2026-11-30T05:01:05.848Z') },
      { id: '7530526107218071552', postedAt: since },
    ];
    const li = request('linkedin', { since, until, limit: 1, held });
    expect(brightDataInput(li)).toEqual({ input: { url: 'https://www.linkedin.com/company/acme/', start_date: '2026-11-23T07:02:14.369Z', end_date: '2026-11-26T18:55:55.763Z' }, perInput: 1 });
    // The one at `until` comes back first; the later day's is outside the window, the start's comes after the wanted ones.
    expect(brightDataSocial.heldAhead(li)).toBe(1);
    // Ending at a day's very start: the day before, and nothing of the day it ends at comes back.
    expect(brightDataSocial.heldAhead(request('linkedin', { until: new Date('2026-11-26T00:00:00Z'), held: [{ id: '1', postedAt: new Date('2026-11-26T00:00:00Z') }] }))).toBe(0);
    // A read for the latest has no end; Facebook's ends a second before, Instagram leaves them out by id; Apify steps past.
    expect(brightDataSocial.heldAhead(request('linkedin', { since: until, held }))).toBe(0);
    expect(brightDataSocial.heldAhead(request('facebook', { until, held }))).toBe(0);
    expect(brightDataSocial.heldAhead(request('instagram', { until, held }))).toBe(0);
    expect(apifySocial.heldAhead(request('facebook', { until, held }))).toBe(0);
  });

  it('a read for the latest (no window) leaves nothing out: on Facebook that would cost it posts it should read', () => {
    const { input } = brightDataInput(request('facebook', { held: [{ id: '1', postedAt: new Date('2026-11-04T14:17:25Z') }] }));
    expect(input).toEqual({ url: 'https://www.facebook.com/P/', num_of_posts: 10 });
  });

  it('LinkedIn takes no ids to leave out (Bright Data refuses the field); Instagram without videos reads photo posts only', () => {
    const li = brightDataInput(request('linkedin', { since: new Date('2026-11-30T08:02:36.803Z'), held: [{ id: '7533078015870865409', postedAt: new Date('2026-11-30T08:02:36.803Z') }] }));
    expect(li.input).toEqual({ url: 'https://www.linkedin.com/company/acme/', start_date: '2026-11-30T08:02:36.803Z' });
    expect(brightDataInput(request('instagram', { types: ['image', 'text'] })).input).toMatchObject({ post_type: 'Post' });
    expect(brightDataInput(request('instagram', { types: ['video'] })).input).not.toHaveProperty('post_type');
  });

  it('"nothing new" is an empty answer at no cost; a real error fails the read', async () => {
    let records: unknown[] = [];
    const api = fakeApi({
      '/datasets/v3/progress/': () => ({ body: { status: 'ready' } }),
      '/datasets/v3/snapshot/': () => ({ body: records }),
    });
    records = [{ error: 'Posts for the specified period were not found', error_code: 'dead_page' }];
    expect(await brightDataSocial.collect({ apiKey: 'K' }, 'sd_abc123def', fbRequest(new Date()), { fetch: api.fetch })).toEqual({ state: 'done', posts: [], sourceName: null, costUsd: 0 });
    records = [{ error: 'Page not found', error_code: 'dead_page' }];
    expect(await brightDataSocial.collect({ apiKey: 'K' }, 'sd_abc123def', fbRequest(null), { fetch: api.fetch })).toMatchObject({ state: 'failed', error: 'Bright Data could not read the page: Page not found' });
    records = [
      { post_id: '1', url: 'https://www.facebook.com/P/posts/1', date_posted: '2026-11-26T07:18:20.000Z', page_name: 'Page' },
      { post_id: '2', url: 'https://www.facebook.com/P/posts/2', date_posted: '2026-11-26T07:16:44.000Z' },
    ];
    const done = await brightDataSocial.collect({ apiKey: 'K', scraperPricePer1000: '2' }, 'sd_abc123def', fbRequest(null), { fetch: api.fetch });
    expect(done).toMatchObject({ state: 'done', sourceName: 'Page', costUsd: 0.004 });
  });

  it('a running snapshot is asked again later; a bad key is an auth refusal without the key in the message', async () => {
    const running = fakeApi({ '/datasets/v3/progress/': () => ({ body: { status: 'running' } }) });
    expect(await brightDataSocial.collect({ apiKey: 'K' }, 'sd_abc123def', fbRequest(null), { fetch: running.fetch })).toEqual({ state: 'running' });
    const refused = fakeApi({ '/datasets/v3/snapshots': () => ({ status: 401, body: 'Unauthorized' }) });
    await expect(brightDataSocial.account({ apiKey: 'SECRETKEY' }, { fetch: refused.fetch })).rejects.toMatchObject({ kind: 'auth', message: 'Bright Data refused the API key' });
  });
});

describe('Apify: run, wait, read the dataset', () => {
  it('counts the cost from the items (the run reports its charges late) at the run’s own prices', async () => {
    const api = fakeApi({
      '/v2/actor-runs/': () => ({
        body: {
          data: {
            status: 'SUCCEEDED',
            defaultDatasetId: 'ds1',
            usageTotalUsd: 0,
            pricingInfo: { pricingPerEvent: { actorChargeEvents: { post: { eventPriceUsd: 0.004 }, 'actor-start': { eventPriceUsd: 0.001 }, 'filter-applied': { eventPriceUsd: 0.001 } } } },
          },
        },
      }),
      '/v2/datasets/ds1/items': () => ({ body: [{ postId: '1', url: 'https://www.facebook.com/P/posts/1', time: '2026-11-26T07:18:20.000Z', text: 'a' }, { postId: '2', url: 'https://www.facebook.com/P/posts/2', time: '2026-11-26T07:16:44.000Z' }, { postId: '3', url: 'https://www.facebook.com/P/posts/3', time: '2026-11-26T07:16:41.000Z' }] }),
    });
    const out = await apifySocial.collect({ token: 'T' }, 'AbCdEfGhIjKlMnOpQ', fbRequest(new Date('2026-11-26T07:16:00.000Z')), { fetch: api.fetch });
    expect(out.state).toBe('done');
    // 3 posts × ($0.004 + $0.001 filter) + $0.001 start — measured for a real run of exactly this shape.
    expect((out as { costUsd: number }).costUsd).toEqual(expect.closeTo(0.016, 6));
  });

  it('"no_items" is an empty answer; the token rides in the header', async () => {
    const api = fakeApi({
      '/v2/actor-runs/': () => ({ body: { data: { status: 'SUCCEEDED', defaultDatasetId: 'ds1', usageTotalUsd: 0.006 } } }),
      '/v2/datasets/ds1/items': () => ({ body: [{ inputUrl: 'https://www.facebook.com/P/', error: 'no_items', errorDescription: 'Empty or private data for provided input' }] }),
    });
    const out = await apifySocial.collect({ token: 'TOKEN' }, 'AbCdEfGhIjKlMnOpQ', fbRequest(new Date()), { fetch: api.fetch });
    expect(out).toMatchObject({ state: 'done', posts: [] });
    expect(api.calls.every((c) => c.auth === 'Bearer TOKEN' && !c.url.includes('TOKEN'))).toBe(true);
  });

  it('starts the actor of the channel with its input, capped', async () => {
    const api = fakeApi({ '/v2/acts/': () => ({ body: { data: { id: 'AbCdEfGhIjKlMnOpQ' } } }) });
    await apifySocial.submit({ token: 'T' }, request('linkedin', { sourceUrl: 'https://www.linkedin.com/in/me/', handle: 'me', limit: 15 }), { fetch: api.fetch });
    expect(api.calls[0]!.url).toContain('/v2/acts/harvestapi~linkedin-company-posts/runs?maxTotalChargeUsd=0.5000');
    expect(api.calls[0]!.body).toEqual({ targetUrls: ['https://www.linkedin.com/in/me/'], maxPosts: 15, includeReposts: true, includeQuotePosts: true });
    // Shared posts not kept: not read, so not paid for.
    await apifySocial.submit({ token: 'T' }, request('linkedin', { types: ['text', 'image'] }), { fetch: api.fetch });
    expect(api.calls[1]!.body).toMatchObject({ includeReposts: false, includeQuotePosts: false });
    // Facebook reads older posts; Instagram and LinkedIn cannot.
    await apifySocial.submit({ token: 'T' }, request('facebook', { until: new Date('2024-05-19T18:10:23Z'), limit: 3 }), { fetch: api.fetch });
    expect(api.calls[2]!.body).toEqual({ startUrls: [{ url: 'https://www.facebook.com/P/' }], resultsLimit: 3, onlyPostsOlderThan: '2024-05-19T18:10:23.000Z' });
    expect([apifySocial.canFill('facebook'), apifySocial.canFill('instagram'), apifySocial.canFill('linkedin')]).toEqual([true, false, false]);
  });

  it('Instagram counts the "post details" charged with every post', async () => {
    const api = fakeApi({
      '/v2/actor-runs/': () => ({ body: { data: { status: 'SUCCEEDED', defaultDatasetId: 'ds1', usageTotalUsd: 0 } } }),
      '/v2/datasets/ds1/items': () => ({ body: [{ shortCode: 'A1', url: 'https://www.instagram.com/p/A1/', timestamp: '2026-11-26T07:18:20.000Z', displayUrl: 'https://cdn.example/a.jpg' }] }),
    });
    const out = await apifySocial.collect({ token: 'T' }, 'AbCdEfGhIjKlMnOpQ', request('instagram'), { fetch: api.fetch });
    // $0.0005 start + $0.0017 post + $0.001 post details.
    expect((out as { costUsd: number }).costUsd).toEqual(expect.closeTo(0.0032, 6));
  });
});

describe('the pieces around the providers', () => {
  it('a post is listed by its title, its first line, what it shares or links, else its kind and date', () => {
    const base = { title: null, text: '', shared: null, link: null, postedAt: new Date('2026-11-26T07:18:20Z') };
    expect(postLabel({ ...base, title: 'Westair wins an award' }, 'image')).toBe('Westair wins an award');
    expect(postLabel({ ...base, text: '\n  New serum in store!\nMore text' }, 'image')).toBe('New serum in store!');
    expect(postLabel({ ...base, shared: { author: 'Gulf News', url: null, text: 'A bug' } }, 'share')).toBe('Shared from Gulf News: A bug');
    expect(postLabel({ ...base, link: { url: 'https://x.example/', title: 'Partner', description: null, imageUrl: null } }, 'link')).toBe('Partner');
    expect(postLabel(base, 'image')).toBe('Photo · 26 Nov 2026');
    expect(postLabel({ ...base, text: 'x'.repeat(200) }, 'text')).toHaveLength(80);
  });

  it('an entry id is a valid, stable identifier for any post id', () => {
    expect(entryIdFor('1688563409726093')).toBe('post_1688563409726093');
    expect(entryIdFor('DgYGeiJvX-U')).toMatch(/^post_[0-9a-f]{24}$/);
    expect(entryIdFor('DgYGeiJvX-U')).toBe(entryIdFor('DgYGeiJvX-U'));
  });

  it("asks Facebook's CDN for the full-size image (the crop parameter is outside the signature)", () => {
    expect(fullSizeImageUrl(IMG)).not.toContain('ctp=');
    expect(fullSizeImageUrl(IMG)).toContain('oh=00_x');
    expect(fullSizeImageUrl('https://cdn.example/a.jpg?ctp=1')).toBe('https://cdn.example/a.jpg?ctp=1');
  });

  it('a schedule slot runs once; a server down over several runs once on its return', () => {
    const at = (iso: string): number => new Date(iso).getTime();
    const daily = { hours: [6], timeZone: 'Africa/Windhoek' };
    // Daily at 06:00 in Windhoek (UTC+2) = 04:00 UTC.
    expect(slotsAround(at('2026-11-30T05:00:00Z'), daily)).toEqual({ current: at('2026-11-30T04:00:00Z'), next: at('2026-12-01T04:00:00Z') });
    expect(isDue(at('2026-11-30T05:00:00Z'), daily, null).due).toBe(true);
    expect(isDue(at('2026-11-30T05:00:00Z'), daily, at('2026-11-30T04:00:00Z')).due).toBe(false);
    expect(isDue(at('2026-12-03T05:00:00Z'), daily, at('2026-11-30T04:00:00Z'))).toMatchObject({ due: true, slot: at('2026-12-03T04:00:00Z') });
  });

  it('every other day and once a week', () => {
    const at = (iso: string): number => new Date(iso).getTime();
    // Every other day: the even days since 1970 — 29 Nov, 1 Dec, 3 Dec 2026 (30 Nov and 2 Dec are odd).
    const alternate = slotsAround(at('2026-12-02T12:00:00Z'), { hours: [6], timeZone: 'UTC', days: 2 });
    expect(alternate).toEqual({ current: at('2026-12-01T06:00:00Z'), next: at('2026-12-03T06:00:00Z') });
    // Once a week, on Fridays (weekday 4) at 09:00 Windhoek: 2026-11-27 and 2026-12-04.
    const weekly = slotsAround(at('2026-11-30T12:00:00Z'), { hours: [9], timeZone: 'Africa/Windhoek', days: 7, weekday: 4 });
    expect(weekly).toEqual({ current: at('2026-11-27T07:00:00Z'), next: at('2026-12-04T07:00:00Z') });
  });
});

describe('RSS and Atom', () => {
  it('reads an RSS 2.0 feed: title, plain-text summary, link, date, the first image', () => {
    const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>The Paper</title><link>https://paper.example</link>
      <item><title>Aviation wins an award &amp; more</title><link>https://paper.example/a/</link><guid isPermaLink="false">https://paper.example/?p=1</guid><pubDate>Mon, 30 Nov 2026 17:08:59 +0000</pubDate>
      <description><![CDATA[<p>The company was <b>named</b> &#8230;</p><img src="https://paper.example/i.jpg">]]></description></item>
      <item><title>Older</title><link>https://paper.example/b/</link><pubDate>Sun, 29 Nov 2026 10:00:00 +0000</pubDate><media:content url="https://paper.example/m.jpg" medium="image" width="1200" height="630"/></item>
    </channel></rss>`;
    const feed = parseFeed(xml);
    expect(feed.title).toBe('The Paper');
    expect(feed.posts.map((p) => p.title)).toEqual(['Aviation wins an award & more', 'Older']);
    expect(feed.posts[0]).toMatchObject({ id: 'https://paper.example/?p=1', url: 'https://paper.example/a/', text: 'The company was named …', postedAt: new Date('2026-11-30T17:08:59Z'), media: [{ type: 'image', url: 'https://paper.example/i.jpg' }] });
    expect(feed.posts[1]!.media[0]).toMatchObject({ url: 'https://paper.example/m.jpg', width: 1200, height: 630 });
  });

  it('reads Atom, and an article page’s og:image', () => {
    const feed = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Blog</title><entry><id>tag:1</id><title>Post</title><link rel="alternate" href="https://blog.example/p"/><updated>2026-11-01T10:00:00Z</updated><summary>Short</summary></entry></feed>`);
    expect(feed.posts[0]).toMatchObject({ id: 'tag:1', url: 'https://blog.example/p', text: 'Short', needsImage: true });
    expect(ogImageOf('<html><head><meta property="og:image" content="/img/a.jpg"><meta property="og:image:width" content="1296"></head></html>', 'https://blog.example/p')).toMatchObject({ url: 'https://blog.example/img/a.jpg', width: 1296 });
    expect(() => parseFeed('<html><body>not a feed</body></html>')).toThrow('not an RSS or Atom feed');
  });
});

describe('storing posts', () => {
  const feed: Feed = {
    id: 'F'.repeat(24),
    projectId: 'p1',
    channel: 'facebook',
    sourceUrl: 'https://www.facebook.com/Page/',
    provider: 'brightdata',
    enabled: true,
    config: { hours: [6], days: 1, weekday: 0, timeZone: 'UTC', fetchOnDeploy: false, postsPerFetch: 10, maxPosts: 10, postTypes: ['text', 'image', 'video', 'link', 'share'] },
    sourceName: null,
    lastFetchAt: null,
    lastSuccessAt: null,
    lastError: null,
    newestPostAt: new Date('2026-11-01T00:00:00Z'),
    lastSlotAt: null,
    fill: EMPTY_FILL,
    job: null,
    createdAt: new Date(),
  };
  const fetched = (id: string, iso: string): FetchedPost => ({ id, url: `https://www.facebook.com/Page/posts/${id}`, postedAt: new Date(iso), title: null, text: id, media: [], link: null, shared: null });

  function serviceWith(content: { failOn?: string; existing?: string[] }) {
    const written: string[] = [];
    const indexed: string[] = [];
    const service = new SocialFeedService({
      repo: { posts: async () => [], addPost: async (r: { postId: string }) => void indexed.push(r.postId), removePosts: async () => undefined } as never,
      providerStore: { credentialsFor: async () => null },
      providers: {} as never,
      io: { fetch: (async () => ({ ok: false, status: 500, text: async () => '' })) as FetchLike },
      rssFetch: (async () => ({ ok: false, reason: 'network' })) as never,
      content: {
        ensureDataset: async () => undefined,
        hasEntry: async (_c, _d, id) => (content.existing ?? []).includes(id),
        createEntry: async (_c, _d, id) => {
          if (id === content.failOn) throw new Error('refused');
          written.push(id);
        },
        removeEntry: async () => undefined,
        removeDataset: async () => undefined,
        listEntries: async () => [],
      },
      media: null,
      ctxFor: async (projectId) => ({ userId: 'system', projectId, role: 'owner' }),
      log: { info: () => undefined, warn: () => undefined },
    });
    return { service, written, indexed };
  }

  it('a post that cannot be stored is asked for again: the feed does not move past it', async () => {
    const { service, written } = serviceWith({ failOn: entryIdFor('3') });
    const newest = await service.sync(feed, [fetched('1', '2026-11-10T00:00:00Z'), fetched('3', '2026-11-20T00:00:00Z'), fetched('2', '2026-11-15T00:00:00Z')]);
    expect(written.sort()).toEqual([entryIdFor('1'), entryIdFor('2')].sort());
    expect(newest).toEqual(new Date('2026-11-15T00:00:00Z'));
  });

  it('an entry already there is adopted, never written over (it may have been edited)', async () => {
    const { service, written, indexed } = serviceWith({ existing: [entryIdFor('1')] });
    await service.sync(feed, [fetched('1', '2026-11-10T00:00:00Z')]);
    expect(written).toEqual([]);
    expect(indexed).toEqual(['1']);
  });

  it('a deleted project stores nothing and moves nothing on', async () => {
    const { service, written } = serviceWith({});
    (service as unknown as { deps: { ctxFor: () => Promise<null> } }).deps.ctxFor = async () => null;
    expect(await service.sync(feed, [fetched('9', '2026-11-29T00:00:00Z')])).toEqual(feed.newestPostAt);
    expect(written).toEqual([]);
  });
});

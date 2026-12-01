// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEED_ITEM, DEFAULT_FEED_LOADING, SOCIAL_FEED_JS, feedPostOf, fillFeedItem, renderSocialFeedMarkup, type FeedPost } from '../src/social-feed.js';

/**
 * The social feed component: ONE binding vocabulary filled twice — by the server at publish and by the runtime in the
 * browser when newer posts arrive — so both halves are tested against the same markup.
 */

const ITEM =
  '<article class="card"><h3 data-sw-if="title" data-sw-field="title"></h3><p data-sw-field="text"></p><div data-sw-field="media"></div>' +
  '<a data-sw-if="link" data-sw-field="link-url"><span data-sw-field="link-title"></span></a>' +
  '<blockquote data-sw-if="shared"><span data-sw-field="shared-author"></span></blockquote>' +
  '<span data-sw-if-type="video">VIDEO</span><a data-sw-field="url">Open</a><time data-sw-field="date"></time></article>';

const post = (over: Partial<FeedPost> & { id: string; postedAt: string }): FeedPost => ({
  type: 'text',
  url: `https://www.facebook.com/P/posts/${over.id}`,
  title: '',
  text: '',
  image: '',
  media: [],
  link: null,
  shared: null,
  ...over,
});

describe('the server half', () => {
  it('fills text as text, keeps only what the post has, and refuses an unsafe link', () => {
    const html = fillFeedItem(
      ITEM,
      post({ id: '1', postedAt: '2026-11-26T07:18:20.000Z', text: 'Hi <script>alert(1)</script> & you', link: { url: 'javascript:alert(1)', title: 'x', description: '', image: '' } }),
      null,
      'en',
    );
    expect(html).toContain('data-sw-post-id="1"');
    expect(html).toContain('data-sw-type="text"');
    expect(html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt; &amp; you');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<h3'); // no title
    expect(html).not.toContain('<blockquote'); // not shared
    expect(html).not.toContain('VIDEO');
    expect(html).toContain('<time data-sw-field="date" datetime="2026-11-26T07:18:20.000Z">Nov 26, 2026</time>');
  });

  it('renders images and videos into the media field, and the type conditions', () => {
    const html = fillFeedItem(
      ITEM,
      post({ id: '2', type: 'video', postedAt: '2026-11-25T00:00:00.000Z', media: [{ type: 'video', src: '/media/s/a-v.mp4', poster: '/media/s/b-p.jpg', width: 720, height: 1280, alt: 'A clip' }, { type: 'image', src: '/media/s/c-i.jpg', poster: '', width: 0, height: 0, alt: 'A "photo"' }] }),
      null,
      'en',
    );
    expect(html).toContain('<video class="sw-feed-video" controls playsinline preload="none" poster="/media/s/b-p.jpg" width="720" height="1280" src="/media/s/a-v.mp4"></video>');
    expect(html).toContain('alt="A &quot;photo&quot;"');
    expect(html).toContain('VIDEO');
  });

  it('shows the newest first, of the kinds asked for, as many as asked; refreshes only with a base', () => {
    const posts = [
      post({ id: 'a', type: 'image', postedAt: '2026-11-20T00:00:00.000Z' }),
      post({ id: 'b', type: 'video', postedAt: '2026-11-22T00:00:00.000Z' }),
      post({ id: 'c', type: 'image', postedAt: '2026-11-24T00:00:00.000Z' }),
    ];
    const opts = { channel: 'facebook', posts, itemHtml: ITEM, loadingHtml: DEFAULT_FEED_LOADING, limit: 1, types: ['image'], live: true, refresh: 0 };
    const offline = renderSocialFeedMarkup({ ...opts, feed: { id: 'X'.repeat(24), channel: 'facebook', base: null, source: { url: 'u', name: 'Page' } } });
    expect(offline.match(/data-sw-post-id="([a-z])"/g)).toEqual(['data-sw-post-id="c"']);
    expect(offline).not.toContain('data-sw-feed-id');
    const live = renderSocialFeedMarkup({ ...opts, feed: { id: 'X'.repeat(24), channel: 'facebook', base: 'https://cms.example', source: { url: 'u', name: 'Page' } } });
    expect(live).toContain(`data-sw-feed-id="${'X'.repeat(24)}" data-sw-feed-base="https://cms.example"`);
  });

  it('prerender=false leaves the posts out only where the page can fetch them; never a protocol-relative address', () => {
    const posts = [post({ id: 'a', postedAt: '2026-11-20T00:00:00.000Z', url: '/\\evil.example' })];
    const base = { channel: 'facebook', posts, itemHtml: ITEM, loadingHtml: DEFAULT_FEED_LOADING, limit: 5, types: [], live: true, refresh: 0, prerender: false };
    const live = renderSocialFeedMarkup({ ...base, feed: { id: 'X'.repeat(24), channel: 'facebook', base: '', source: { url: 'u', name: null } } });
    expect(live).not.toContain('data-sw-post-id');
    expect(live).toContain('data-sw-feed-state="empty"');
    const offline = renderSocialFeedMarkup({ ...base, feed: { id: 'X'.repeat(24), channel: 'facebook', base: null, source: { url: 'u', name: null } } });
    expect(offline).toContain('data-sw-post-id="a"');
    expect(offline).not.toContain('evil.example');
  });

  it('reads a dataset entry and the public JSON alike', () => {
    expect(feedPostOf({ values: { post_id: '9', posted_at: '2026-11-01T00:00:00.000Z', type: 'link', link: { url: 'https://x.example', title: 'X', description: '', image: '/media/s/a-l.jpg' } } })).toMatchObject({ id: '9', type: 'link', link: { image: '/media/s/a-l.jpg' } });
    expect(feedPostOf({ id: '9', postedAt: '2026-11-01T00:00:00.000Z', image: { src: '/feeds/x/media/a-c.jpg' } })).toMatchObject({ id: '9', image: '/feeds/x/media/a-c.jpg' });
    expect(feedPostOf({ values: { post_id: '9' } })).toBeNull();
  });
});

describe('the runtime (jsdom)', () => {
  const FEED_ID = 'Abc123Abc123Abc123Abc123';
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.documentElement.lang = 'en';
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  function mount(posts: FeedPost[]): HTMLElement {
    document.body.innerHTML = renderSocialFeedMarkup({
      channel: 'facebook',
      feed: { id: FEED_ID, channel: 'facebook', base: 'https://cms.example/', source: { url: 'https://www.facebook.com/P/', name: 'Page' } },
      posts,
      itemHtml: ITEM,
      loadingHtml: DEFAULT_FEED_LOADING,
      limit: 3,
      types: [],
      live: true,
      refresh: 0,
    });
    return document.querySelector('[data-sw-component="social-feed"]') as HTMLElement;
  }

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
  };

  it('asks the feed’s JSON, shows the loading state meanwhile, and adds only the new posts, marked for the entrance', async () => {
    const host = mount([post({ id: '1', postedAt: '2026-11-20T00:00:00.000Z', text: 'old' })]);
    const kept = host.querySelector('[data-sw-post-id="1"]');
    let answer!: (v: unknown) => void;
    fetchMock.mockReturnValue(new Promise((r) => (answer = r)));
    (0, eval)(SOCIAL_FEED_JS);
    expect(fetchMock).toHaveBeenCalledWith(`https://cms.example/feeds/${FEED_ID}.json`, { credentials: 'omit' });
    expect(host.getAttribute('data-sw-feed-state')).toBe('loading');
    expect(host.getAttribute('aria-busy')).toBe('true');
    answer({
      ok: true,
      json: () =>
        Promise.resolve({
          source: { url: 'https://www.facebook.com/P/', name: 'Page' },
          posts: [
            { id: '3', type: 'video', url: 'https://www.facebook.com/reel/3', postedAt: '2026-11-24T00:00:00.000Z', text: '<b>new</b>', media: [{ type: 'video', src: 'https://cms.example/feeds/x/media/v.mp4', poster: null }] },
            { id: '2', type: 'link', url: 'javascript:alert(1)', postedAt: '2026-11-22T00:00:00.000Z', text: 'linked', link: { url: 'https://partner.example/', title: 'Partner', image: null } },
            { id: '1', type: 'text', url: 'https://www.facebook.com/P/posts/1', postedAt: '2026-11-20T00:00:00.000Z', text: 'old' },
          ],
        }),
    });
    await settle();
    expect(host.getAttribute('data-sw-feed-state')).toBe('ready');
    const items = Array.from(host.querySelectorAll('[data-sw-part="list"] > [data-sw-post-id]'));
    expect(items.map((i) => i.getAttribute('data-sw-post-id'))).toEqual(['3', '2', '1']);
    // The post already on the page is the same node; the new ones come in, one after the other.
    expect(items[2]).toBe(kept);
    expect(items[0]!.hasAttribute('data-sw-feed-new')).toBe(true);
    expect((items[0] as HTMLElement).style.getPropertyValue('--sw-i')).toBe('1');
    expect((items[1] as HTMLElement).style.getPropertyValue('--sw-i')).toBe('0');
    expect(items[2]!.hasAttribute('data-sw-feed-new')).toBe(false);
    // Text stays text; a dangerous address is dropped; the video plays inline with controls.
    expect(items[0]!.querySelector('[data-sw-field="text"]')!.innerHTML).toBe('&lt;b&gt;new&lt;/b&gt;');
    expect(items[0]!.querySelector('video')!.getAttribute('src')).toBe('https://cms.example/feeds/x/media/v.mp4');
    expect(items[0]!.textContent).toContain('VIDEO');
    expect(items[1]!.querySelector('[data-sw-field="url"]')).toBeNull();
    expect(items[1]!.querySelector('[data-sw-field="link-url"]')!.getAttribute('href')).toBe('https://partner.example/');
  });

  it('keeps what was published when the platform cannot be reached', async () => {
    const host = mount([post({ id: '1', postedAt: '2026-11-20T00:00:00.000Z', text: 'published' })]);
    fetchMock.mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new Error('502')) });
    (0, eval)(SOCIAL_FEED_JS);
    await settle();
    expect(host.getAttribute('data-sw-feed-state')).toBe('ready');
    expect(host.querySelectorAll('[data-sw-post-id]')).toHaveLength(1);
  });

  it('the default card and skeleton are valid markup', () => {
    document.body.innerHTML = `<div>${DEFAULT_FEED_ITEM}</div><div>${DEFAULT_FEED_LOADING}</div>`;
    expect(document.querySelectorAll('[data-sw-field]').length).toBeGreaterThan(5);
    expect(document.querySelector('.sw-feed-skeleton')).not.toBeNull();
  });
});

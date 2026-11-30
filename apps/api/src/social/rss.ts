import { DomUtils, parseDocument } from 'htmlparser2';
import type { PinnedOptions, PinnedResult } from '../import/pinned-fetch.js';
import { media, postText, toDate, uniqueMedia, webUrl } from './providers/common.js';
import type { FetchedMedia, FetchedPost } from './providers/types.js';

/**
 * RSS 2.0 and Atom feeds, read directly (no provider, no cost) through the platform's pinned fetch: public https
 * addresses only, every redirect re-checked, the size capped.
 *
 * An article keeps its title, its summary as plain text (never its full HTML body), its link and its date. Its image
 * is the feed's own (`media:content`, `media:thumbnail`, an image enclosure, an `<img>` in the summary) or else the
 * article page's `og:image` — many feeds (WordPress's) carry none — read once for a NEW article only.
 */

export type PinnedFetch = (url: string, opts: PinnedOptions) => Promise<PinnedResult>;

const FEED_MAX_BYTES = 5 * 1024 * 1024;
const PAGE_MAX_BYTES = 1536 * 1024;
const TIMEOUT_MS = 15_000;
const SUMMARY_MAX = 1200;
/** How the platform names itself to a feed's server (some, like Wikipedia's API, turn away a request that does not). */
export const FEED_USER_AGENT = 'Mozilla/5.0 (compatible; SiteWright feed reader)';
const HEADERS = { accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5', 'user-agent': FEED_USER_AGENT };

export class RssError extends Error {}

type Document = ReturnType<typeof parseDocument>;
type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>;

const childrenNamed = (el: Element, ...names: string[]): Element[] =>
  el.children.filter((c): c is Element => c.type === 'tag' && names.includes((c as Element).name.toLowerCase()));
const first = (el: Element, ...names: string[]): Element | undefined => childrenNamed(el, ...names)[0];
const textOf = (el: Element | undefined): string => (el ? DomUtils.textContent(el).trim() : '');

/** HTML (a summary, escaped or in CDATA) as plain text, with its first image. */
function plain(html: string): { text: string; image: string | undefined } {
  const doc = parseDocument(html);
  const img = DomUtils.findOne((e) => e.name === 'img' && !!e.attribs.src, doc.children, true);
  const text = DomUtils.textContent(doc).replace(/\s+/g, ' ').trim();
  return { text, image: img?.attribs.src };
}

function feedImage(item: Element): FetchedMedia | null {
  for (const el of childrenNamed(item, 'media:content', 'media:thumbnail', 'enclosure')) {
    const url = el.attribs.url;
    const type = (el.attribs.type ?? '').toLowerCase();
    const medium = (el.attribs.medium ?? '').toLowerCase();
    if (el.name === 'enclosure' && !type.startsWith('image/')) continue;
    if (el.name === 'media:content' && medium && medium !== 'image' && !type.startsWith('image/')) continue;
    const m = media('image', url, { width: el.attribs.width, height: el.attribs.height });
    if (m) return m;
  }
  const group = first(item, 'media:group');
  return group ? feedImage(group) : null;
}

/** The posts of an RSS 2.0 or Atom document, newest first, and the feed's title. */
export function parseFeed(xml: string): { title: string | null; link: string | null; posts: Array<FetchedPost & { needsImage: boolean }> } {
  const doc: Document = parseDocument(xml, { xmlMode: true, decodeEntities: true });
  const root = DomUtils.findOne((e) => ['rss', 'feed', 'rdf:rdf'].includes(e.name.toLowerCase()), doc.children, true);
  if (!root) throw new RssError('this address is not an RSS or Atom feed');
  const atom = root.name.toLowerCase() === 'feed';
  const channel = atom ? root : (first(root, 'channel') ?? root);
  const items = atom ? childrenNamed(root, 'entry') : [...childrenNamed(channel, 'item'), ...childrenNamed(root, 'item')];
  const posts: Array<FetchedPost & { needsImage: boolean }> = [];
  for (const item of items.slice(0, 200)) {
    const linkEl = atom ? (childrenNamed(item, 'link').find((l) => !l.attribs.rel || l.attribs.rel === 'alternate') ?? first(item, 'link')) : first(item, 'link');
    const url = webUrl(atom ? linkEl?.attribs.href : textOf(linkEl)) ?? webUrl(textOf(first(item, 'guid')));
    if (!url) continue;
    const id = (textOf(first(item, 'guid', 'id')) || url).slice(0, 500);
    const dated = toDate(textOf(first(item, 'pubdate', 'published', 'updated', 'dc:date')));
    const postedAt = dated ?? new Date();
    const summaryHtml = textOf(first(item, 'description', 'summary')) || textOf(first(item, 'content:encoded', 'content'));
    const summary = plain(summaryHtml);
    const image = feedImage(item) ?? media('image', summary.image);
    posts.push({
      id,
      url,
      postedAt,
      title: postText(textOf(first(item, 'title'))).slice(0, 500) || null,
      text: postText(summary.text).slice(0, SUMMARY_MAX),
      media: uniqueMedia([image]),
      link: null,
      shared: null,
      ...(dated ? {} : { undated: true }),
      needsImage: !image,
    });
  }
  posts.sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
  const title = textOf(first(channel, 'title')) || null;
  const linkEl = atom ? childrenNamed(channel, 'link').find((l) => !l.attribs.rel || l.attribs.rel === 'alternate') : first(channel, 'link');
  return { title: title ? title.slice(0, 120) : null, link: webUrl(atom ? linkEl?.attribs.href : textOf(linkEl)) ?? null, posts };
}

/** An article page's Open Graph image (`og:image`, else `twitter:image`), resolved against the page. */
export function ogImageOf(html: string, pageUrl: string): FetchedMedia | null {
  const doc = parseDocument(html.slice(0, PAGE_MAX_BYTES));
  const metas = DomUtils.findAll((e) => e.name === 'meta', doc.children);
  const prop = (names: string[]): string | undefined => metas.find((m) => names.includes((m.attribs.property ?? m.attribs.name ?? '').toLowerCase()))?.attribs.content;
  const raw = prop(['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image']);
  if (!raw) return null;
  let abs: string;
  try {
    abs = new URL(raw, pageUrl).toString();
  } catch {
    return null;
  }
  return media('image', abs, { width: prop(['og:image:width']), height: prop(['og:image:height']), alt: prop(['og:image:alt']) });
}

async function fetchText(fetch: PinnedFetch, url: string, maxBytes: number): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { timeoutMs: TIMEOUT_MS, maxBytes, maxRedirects: 5, headers: HEADERS, signal: controller.signal });
    if (!res.ok) {
      throw new RssError(
        res.reason === 'status' ? `the feed answered ${res.status}` : res.reason === 'oversize' ? 'the feed is larger than 5 MB' : res.reason === 'blocked' ? 'the feed is not at a public https address' : 'the feed could not be reached',
      );
    }
    return Buffer.from(res.bytes).toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads a feed: its newest `limit` articles after `since` (all of them when null). Articles without an image get the
 * one their page names, at most `limit` page reads.
 */
export async function readRssFeed(
  fetch: PinnedFetch,
  feedUrl: string,
  opts: { limit: number; since: Date | null; isKnown: (id: string, url: string) => boolean },
): Promise<{ posts: FetchedPost[]; sourceName: string | null }> {
  const parsed = parseFeed(await fetchText(fetch, feedUrl, FEED_MAX_BYTES));
  const fresh = parsed.posts.filter((p) => (!opts.since || p.postedAt > opts.since) && !opts.isKnown(p.id, p.url)).slice(0, opts.limit);
  const posts: FetchedPost[] = [];
  for (const { needsImage, ...post } of fresh) {
    if (needsImage) {
      const image = await fetchText(fetch, post.url, PAGE_MAX_BYTES)
        .then((html) => ogImageOf(html, post.url))
        .catch(() => null);
      if (image) post.media = [image];
    }
    posts.push(post);
  }
  return { posts, sourceName: parsed.title };
}

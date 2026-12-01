import type { ApiProviderField } from '@sitewright/schema';
import { arr, callJson, cleanMessage, fetchOf, isRecord, iso, linkedinActivityId, media, num, postText, str, toDate, uniqueMedia, webUrl, type Json } from './common.js';
import {
  SocialProviderError,
  type FetchedMedia,
  type FetchedPost,
  type SocialCollectOutcome,
  type SocialCredentials,
  type SocialFetchRequest,
  type SocialProvider,
} from './types.js';

/**
 * APIFY: one actor per network, started as a run and read back from its dataset once it has finished (6–15 s,
 * measured 2026-11-30).
 *
 * - Facebook: `apify/facebook-posts-scraper` (startUrls, resultsLimit, onlyPostsNewerThan as an ISO time — honoured to
 *   the minute —, onlyPostsOlderThan, which fills in older posts). A video's file is `browser_native_hd_url` (or `_sd_`)
 *   somewhere inside its media object.
 * - Instagram: `apify/instagram-post-scraper` (username, resultsLimit, onlyPostsNewerThan; nothing for older posts).
 *   Its default `detailedData` charges a "post details" event on top of each post (measured: 10 posts, 10 of each).
 * - LinkedIn: `harvestapi/linkedin-company-posts` (targetUrls — a company page or a profile —, maxPosts, postedLimitDate
 *   for newer posts only; includeReposts / includeQuotePosts, off when shared posts are not kept). Its videos come as a
 *   streaming playlist, not a file: the download keeps their poster and link instead.
 * - Pay per event, at the run's own prices (`pricingInfo`): each item written (★ including the "no_items" item a
 *   Facebook read with nothing new writes — measured: charged as a post), the run's start, and the date filter's
 *   add-on. The run's `chargedEventCounts` lag behind when it finishes, so the cost is counted from the items, and the
 *   run's own total replaces it when that is larger.
 */

const API = 'https://api.apify.com/v2';
const RUN_ID_RE = /^[A-Za-z0-9]{17}$/;
const RUNNING = new Set(['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING']);
/** A run's ceiling: Apify refuses some actors' runs under $0.50, and a feed read never needs more. */
const MIN_RUN_CAP_USD = 0.5;
const RUN_TIMEOUT_SECS = 600;
const ITEMS_MAX = 500;

interface Actor {
  id: string;
  /** Free-tier prices (the highest), for the estimate before the run. */
  post: number;
  start: number;
  filter: number;
  /** The "post details" event charged with each post, if the actor has one. */
  details: number;
}

const ACTORS: Readonly<Record<SocialFetchRequest['channel'], Actor>> = {
  facebook: { id: 'apify~facebook-posts-scraper', post: 0.005, start: 0.001, filter: 0.002, details: 0 },
  instagram: { id: 'apify~instagram-post-scraper', post: 0.0017, start: 0.0005, filter: 0, details: 0.001 },
  linkedin: { id: 'harvestapi~linkedin-company-posts', post: 0.002, start: 0.0001, filter: 0, details: 0 },
};

function errorFor(status: number, body: unknown): SocialProviderError {
  const err = isRecord(body) && isRecord(body.error) ? body.error : {};
  const type = str(err.type) ?? '';
  const said = cleanMessage(err.message);
  const detail = said ? ` (${said})` : ` (HTTP ${status})`;
  if (status === 401) return new SocialProviderError('Apify refused the API token', 'auth');
  if (status === 429) return new SocialProviderError('Apify is limiting the request rate; trying again later', 'rate');
  if (status === 402 || /usage|credit|payment/i.test(type)) return new SocialProviderError(`Apify has no credit left for this run; add credit or raise the usage limit${detail}`, 'funds');
  if (status === 403) return new SocialProviderError(`Apify does not allow this token to run the scraper${detail}`, 'auth');
  if (status >= 500) return new SocialProviderError(`Apify is unavailable (HTTP ${status})`, 'unavailable');
  return new SocialProviderError(`Apify refused the request${detail}`, 'invalid');
}

const dataOf = (env: unknown): Json => (isRecord(env) && isRecord(env.data) ? env.data : {});

/** The first string under one of `keys` anywhere in `v` (depth-bounded): where Facebook hides a video's file. */
function findString(v: unknown, keys: readonly string[], depth = 0): string | undefined {
  if (depth > 6) return undefined;
  if (Array.isArray(v)) {
    for (const x of v) {
      const hit = findString(x, keys, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isRecord(v)) return undefined;
  for (const k of keys) {
    const s = webUrl(v[k]);
    if (s) return s;
  }
  for (const x of Object.values(v)) {
    const hit = findString(x, keys, depth + 1);
    if (hit) return hit;
  }
  return undefined;
}

/** One Facebook media object: a video (its file is somewhere inside), a photo, or a link's preview image. */
function facebookMedia(m: unknown): FetchedMedia | null {
  if (!isRecord(m)) return null;
  const kind = str(m.__typename) ?? '';
  if (kind === 'Video') {
    const file = findString(m, ['browser_native_hd_url', 'browser_native_sd_url', 'playable_url_quality_hd', 'playable_url']);
    const poster = (isRecord(m.thumbnailImage) ? m.thumbnailImage.uri : undefined) ?? m.thumbnail;
    return file ? media('video', file, { posterUrl: poster, width: m.width ?? m.original_width, height: m.height ?? m.original_height }) : media('image', poster);
  }
  if (kind === 'Photo') {
    const img = isRecord(m.photo_image) ? m.photo_image : {};
    return media('image', img.uri ?? m.thumbnail, { width: img.width, height: img.height });
  }
  return media('image', previewImageOf(m));
}

/** A link preview's image (`GenericAttachmentMedia`). */
function previewImageOf(m: Json): unknown {
  for (const k of ['large_share_image', 'flexible_height_share_image', 'image']) {
    const v = m[k];
    if (isRecord(v) && webUrl(v.uri)) return v.uri;
  }
  return m.thumbnail;
}

function facebookPost(it: Json): FetchedPost | null {
  const id = str(it.postId);
  const postedAt = toDate(it.time ?? it.timestamp);
  const url = webUrl(it.url);
  if (!id || !postedAt || !url) return null;
  const linkUrl = webUrl(it.link);
  let linkImage: string | undefined;
  const items: Array<FetchedMedia | null> = [];
  for (const m of arr(it.media)) {
    // With a link, the generic attachment IS the link's preview: its image belongs to the link, not the post.
    if (linkUrl && isRecord(m) && str(m.__typename) === 'GenericAttachmentMedia') linkImage ??= webUrl(previewImageOf(m));
    else items.push(facebookMedia(m));
  }
  const shared = isRecord(it.sharedPost) ? it.sharedPost : null;
  if (shared) items.push(...arr(shared.media).map(facebookMedia));
  const sharedAuthor = shared ? ((isRecord(shared.user) ? str(shared.user.name) : undefined) ?? (isRecord(shared.pageName) ? str(shared.pageName.name) : str(shared.pageName))) : undefined;
  return {
    id,
    url,
    postedAt,
    title: null,
    text: postText(it.text),
    media: uniqueMedia(items),
    link: linkUrl ? { url: linkUrl, title: str(it.previewTitle) ?? null, description: str(it.previewDescription) ?? null, imageUrl: linkImage ?? null } : null,
    shared: shared ? { author: sharedAuthor ?? null, url: webUrl(shared.url) ?? null, text: postText(shared.text) } : null,
  };
}

function instagramPost(it: Json): FetchedPost | null {
  const id = str(it.shortCode);
  const postedAt = toDate(it.timestamp);
  const url = webUrl(it.url);
  if (!id || !postedAt || !url) return null;
  const alt = it.alt;
  const one = (p: Json): FetchedMedia | null =>
    /video/i.test(str(p.type) ?? '') && webUrl(p.videoUrl)
      ? media('video', p.videoUrl, { posterUrl: p.displayUrl, width: p.dimensionsWidth, height: p.dimensionsHeight, alt: p.alt ?? alt })
      : media('image', p.displayUrl, { width: p.dimensionsWidth, height: p.dimensionsHeight, alt: p.alt ?? alt });
  const children = arr(it.childPosts).filter(isRecord);
  const items: Array<FetchedMedia | null> = children.length > 0 ? children.map(one) : arr(it.images).length > 1 ? arr(it.images).map((u) => media('image', u, { alt })) : [one(it)];
  return { id, url, postedAt, title: null, text: postText(it.caption), media: uniqueMedia(items), link: null, shared: null };
}

/** A LinkedIn post's own images and video (a streaming playlist goes in as a video; the download keeps its poster). */
function linkedinMedia(p: Json): Array<FetchedMedia | null> {
  const images = arr(p.postImages).map((x) => (isRecord(x) ? media('image', x.url, { width: x.width, height: x.height }) : media('image', x)));
  const video = isRecord(p.postVideo) ? p.postVideo : null;
  return [...(video ? [media('video', video.videoUrl, { posterUrl: video.thumbnailUrl })] : []), ...images];
}

function linkedinPost(it: Json, handle: string): FetchedPost | null {
  const url = webUrl(it.linkedinUrl) ?? webUrl(it.shareLinkedinUrl);
  const id = linkedinActivityId(url) ?? str(it.id);
  const posted = isRecord(it.postedAt) ? (it.postedAt.date ?? it.postedAt.timestamp) : it.postedAt;
  const postedAt = toDate(posted);
  if (!id || !postedAt || !url) return null;
  const author = isRecord(it.author) ? it.author : {};
  const authorHandle = (str(author.publicIdentifier) ?? str(author.universalName))?.toLowerCase();
  const repost = isRecord(it.repost) ? it.repost : null;
  const byOther = !repost && authorHandle !== undefined && authorHandle !== handle.toLowerCase();
  const article = isRecord(it.article) ? it.article : null;
  const articleImage = article && isRecord(article.image) ? article.image : null;
  const linkUrl = article ? webUrl(article.link) : undefined;
  const items = [...linkedinMedia(it), ...(repost ? linkedinMedia(repost) : [])];
  const repostAuthor = repost && isRecord(repost.author) ? str(repost.author.name) : undefined;
  return {
    id,
    url,
    postedAt,
    title: null,
    text: byOther ? '' : postText(it.content),
    media: uniqueMedia(items),
    link: linkUrl ? { url: linkUrl, title: str(article?.title) ?? null, description: str(article?.description) ?? str(article?.subtitle) ?? null, imageUrl: webUrl(articleImage?.url) ?? null } : null,
    shared: repost
      ? { author: repostAuthor ?? null, url: webUrl(repost.linkedinUrl) ?? null, text: postText(repost.content) }
      : byOther
        ? { author: str(author.name) ?? authorHandle ?? null, url, text: postText(it.content) }
        : null,
  };
}

const READERS: Readonly<Record<SocialFetchRequest['channel'], (it: Json, handle: string) => FetchedPost | null>> = {
  facebook: facebookPost,
  instagram: instagramPost,
  linkedin: linkedinPost,
};

function sourceNameOf(channel: SocialFetchRequest['channel'], it: Json, handle: string): string | null {
  const author = isRecord(it.author) ? it.author : {};
  const name =
    channel === 'facebook'
      ? (isRecord(it.user) ? str(it.user.name) : undefined) ?? str(it.pageName)
      : channel === 'instagram'
        ? str(it.ownerFullName) ?? str(it.ownerUsername)
        : (str(author.publicIdentifier) ?? str(author.universalName))?.toLowerCase() === handle.toLowerCase()
          ? str(author.name)
          : undefined;
  return name ? cleanMessage(name).slice(0, 120) : null;
}

/** The run's own price for an event, else the fallback. */
function eventPrice(run: Json, event: string, fallback: number): number {
  const pricing = isRecord(run.pricingInfo) && isRecord(run.pricingInfo.pricingPerEvent) && isRecord(run.pricingInfo.pricingPerEvent.actorChargeEvents) ? run.pricingInfo.pricingPerEvent.actorChargeEvents : {};
  const e = pricing[event];
  return isRecord(e) ? (num(e.eventPriceUsd) ?? fallback) : fallback;
}

const FIELDS: readonly ApiProviderField[] = [
  { key: 'token', label: 'API token', type: 'secret', required: true, help: 'Settings → API & Integrations on console.apify.com.' },
];

export const apifySocial: SocialProvider = {
  id: 'apify',
  label: 'Apify',
  fields: FIELDS,

  parseCredentials(raw) {
    const token = (raw.token ?? '').trim();
    if (!token) throw new SocialProviderError('Enter the Apify API token', 'invalid');
    return { token };
  },

  canFill(channel) {
    // Only the Facebook actor reads posts older than a date; the others read from the newest down.
    return channel === 'facebook';
  },

  earlierEdge(_channel, at) {
    // Its date filters are honoured to the minute.
    return new Date(at.getTime() - 60_000);
  },

  heldAhead() {
    // A crowded minute is stepped past (`earlierEdge`) rather than asked for.
    return 0;
  },

  estimateCostUsd(posts, request) {
    const a = ACTORS[request.channel];
    return a.start + posts * (a.post + a.details + (request.since || request.until ? a.filter : 0));
  },

  async submit(creds: SocialCredentials, request, io) {
    const a = ACTORS[request.channel];
    const since = request.since ? iso(request.since) : undefined;
    const until = request.until && request.channel === 'facebook' ? iso(request.until) : undefined;
    // Shared posts cost like any other: when the feed does not keep them, they are not read.
    const shares = request.types.includes('share');
    const input: Json =
      request.channel === 'facebook'
        ? { startUrls: [{ url: request.sourceUrl }], resultsLimit: request.limit, ...(since ? { onlyPostsNewerThan: since } : {}), ...(until ? { onlyPostsOlderThan: until } : {}) }
        : request.channel === 'instagram'
          ? { username: [request.handle], resultsLimit: request.limit, ...(since ? { onlyPostsNewerThan: since } : {}) }
          : { targetUrls: [request.sourceUrl], maxPosts: request.limit, includeReposts: shares, includeQuotePosts: shares, ...(since ? { postedLimitDate: since } : {}) };
    const cap = Math.max(MIN_RUN_CAP_USD, 3 * this.estimateCostUsd(request.limit, request, creds));
    const { body } = await callJson(
      'Apify',
      fetchOf(io),
      `${API}/acts/${a.id}/runs?maxTotalChargeUsd=${cap.toFixed(4)}&timeout=${RUN_TIMEOUT_SECS}`,
      creds.token ?? '',
      { method: 'POST', body: input, timeoutMs: io.timeoutMs },
      errorFor,
    );
    const ref = str(dataOf(body).id);
    if (!ref || !RUN_ID_RE.test(ref)) throw new SocialProviderError('Apify did not start the run', 'unavailable');
    return { ref };
  },

  async collect(creds, ref, request, io): Promise<SocialCollectOutcome> {
    if (!RUN_ID_RE.test(ref)) return { state: 'failed', error: 'the read’s reference is not an Apify run' };
    const token = creds.token ?? '';
    const run = dataOf((await callJson('Apify', fetchOf(io), `${API}/actor-runs/${ref}`, token, { method: 'GET', timeoutMs: io.timeoutMs }, errorFor)).body);
    const status = str(run.status) ?? '';
    if (RUNNING.has(status)) return { state: 'running' };
    const a = ACTORS[request.channel];
    const usage = num(run.usageTotalUsd) ?? 0;
    if (status !== 'SUCCEEDED') return { state: 'failed', error: `Apify's run ended ${status.toLowerCase() || 'without a result'}`, costUsd: usage };
    const dataset = str(run.defaultDatasetId);
    if (!dataset || !/^[A-Za-z0-9]{1,40}$/.test(dataset)) return { state: 'failed', error: 'Apify’s run has no results', costUsd: usage };
    const items = arr(
      (await callJson('Apify', fetchOf(io, true), `${API}/datasets/${dataset}/items?clean=true&format=json&limit=${ITEMS_MAX}`, token, { method: 'GET', timeoutMs: io.timeoutMs }, errorFor)).body,
    ).filter(isRecord);
    const counted =
      eventPrice(run, 'actor-start', a.start) +
      items.length * (eventPrice(run, 'post', a.post) + (a.details > 0 ? eventPrice(run, 'post-details', a.details) : 0) + (request.since || request.until ? eventPrice(run, 'filter-applied', a.filter) : 0));
    const costUsd = Math.max(usage, counted);
    const read = READERS[request.channel];
    const posts: FetchedPost[] = [];
    let sourceName: string | null = null;
    let lastError: string | undefined;
    let empty = false;
    for (const it of items) {
      const error = str(it.error);
      if (error) {
        if (error === 'no_items' || /no.?items|not.?found.*period/i.test(error)) empty = true;
        else lastError = cleanMessage(str(it.errorDescription) ?? error);
        continue;
      }
      sourceName ??= sourceNameOf(request.channel, it, request.handle);
      const post = read(it, request.handle);
      if (post) posts.push(post);
    }
    if (posts.length === 0 && lastError && !empty) return { state: 'failed', error: `Apify could not read the page: ${lastError}`, costUsd };
    return { state: 'done', posts, sourceName, costUsd };
  },

  async account(creds, io) {
    const limits = dataOf((await callJson('Apify', fetchOf(io), `${API}/users/me/limits`, creds.token ?? '', { method: 'GET', timeoutMs: io.timeoutMs }, errorFor)).body);
    const max = num(isRecord(limits.limits) ? limits.limits.maxMonthlyUsageUsd : undefined);
    const used = num(isRecord(limits.current) ? limits.current.monthlyUsageUsd : undefined);
    return { balanceUsd: max !== undefined && used !== undefined ? Math.max(0, max - used) : null };
  },
};

/** For tests: how an item of each network reads. */
export const readApifyItem = (channel: SocialFetchRequest['channel'], it: Json, handle = ''): FetchedPost | null => READERS[channel](it, handle);

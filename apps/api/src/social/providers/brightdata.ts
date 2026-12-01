import type { ApiProviderField } from '@sitewright/schema';
import { arr, callJson, cleanMessage, fetchOf, isRecord, iso, linkedinActivityId, linkedinHandle, media, postText, str, toDate, uniqueMedia, webUrl, type Json } from './common.js';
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
 * BRIGHT DATA's Web Scraper API (datasets v3): one dataset per network, asked through `trigger` and read back from the
 * snapshot once it is ready (about 1–2.5 minutes, measured 2026-11-30).
 *
 * - Facebook: "Pages Posts by Profile URL" (`gd_lkaxegm826bjpoo9m5`), collected by the page address.
 * - Instagram: "Posts" (`gd_lk5ns7kz21pck8jpis`), discovered by the account address.
 * - LinkedIn: "posts" (`gd_lyy3tktm25m4avu764`), discovered by the company address. Without a limit it reads every
 *   post it finds (70 for one company), so `limit_per_input` always caps it.
 * - `start_date` / `end_date` narrow a read to a window, both ends INCLUDED (measured 2026-12-01):
 *   - Facebook: to the second. A start AT the newest post held returns that post again (and bills it); a start one
 *     second later returns none. So a Facebook window starts a second after and ends a second before its edges, and
 *     the posts at them (read already, kept or not) never come back.
 *   - Instagram: whole days in US Pacific time. A start of 2026-11-30 found a post of 30 Nov 18:59 UTC; a start and end
 *     of 2026-11-12 did not find one of 12 Nov 02:14 UTC (still 11 Nov in California).
 *   - LinkedIn: whole UTC days. On a company page, a window ending a second before a post, one with no post inside
 *     and one starting a second after the newest post each returned that day's newest post. So a read for newer posts
 *     pays again for those held from the newest one's day, and a read for older ones gets the held posts from its end
 *     to the end of that day back first (`heldAhead`: it asks for that many more). A personal profile's posts are its
 *     activity, reposts of others' posts among them, which the window follows rather than the posts' own dates.
 * - `posts_to_not_include` leaves posts out by id: Facebook takes the post id, Instagram only the NUMERIC media id (its
 *   shortcode or address does not work), LinkedIn refuses the field. Instagram leaves them out before counting
 *   `num_of_posts`, so the posts held that its day-wide window takes in are left out, and a read with nothing new
 *   comes back empty — and free. Facebook leaves them out AFTER counting (one post asked for, the newest in the window
 *   left out: none came back), which would make a read look short and end a fill early: it is not used there (the
 *   one-second edges keep the posts read out of a Facebook window).
 * - Instagram's `post_type: "Post"` reads only photo and carousel posts (no reels), newest first. "Reel" reads reels,
 *   but not the newest first, so it is not used.
 * - `num_of_posts` (`limit_per_input` for LinkedIn) counts newest first within the window.
 * - When nothing matches, the snapshot holds one ERROR record ("… for the specified period …", `dead_page`) instead
 *   of posts (LinkedIn: no record at all). That is an empty answer, not a failure — and a real dead page says otherwise.
 * - Billed per SUCCESSFUL record ($1.50 per 1,000 pay as you go); an error record is not. No price comes back, so each
 *   record is booked at the admin's price per 1,000.
 */

const API = 'https://api.brightdata.com';
const DEFAULT_PRICE_PER_1000_USD = 1.5;
const SNAPSHOT_RE = /^s[a-z]?_[a-z0-9]{6,40}$/;

interface Dataset {
  id: string;
  /** `type=discover_new&discover_by=…` for a dataset that discovers posts from a profile. */
  discover: string;
  /** How its date window works: to the second, or by whole days in US Pacific time or in UTC. */
  dates: 'exact' | 'pacificDay' | 'utcDay';
  /** What `posts_to_not_include` takes, where it is used. */
  exclude: 'mediaId' | null;
}

const DATASETS: Readonly<Record<SocialFetchRequest['channel'], Dataset>> = {
  facebook: { id: 'gd_lkaxegm826bjpoo9m5', discover: '', dates: 'exact', exclude: null },
  instagram: { id: 'gd_lk5ns7kz21pck8jpis', discover: '&type=discover_new&discover_by=url', dates: 'pacificDay', exclude: 'mediaId' },
  linkedin: { id: 'gd_lyy3tktm25m4avu764', discover: '&type=discover_new&discover_by=company_url', dates: 'utcDay', exclude: null },
};

/** Where Bright Data's Instagram dataset reads its dates. */
const PACIFIC = 'America/Los_Angeles';
const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * An Instagram shortcode's numeric media id (what `posts_to_not_include` takes): the shortcode IS that number, written
 * in base 64. Undefined for anything that is not a plain shortcode.
 */
export function instagramMediaId(shortcode: string): string | undefined {
  if (!/^[A-Za-z0-9_-]{1,12}$/.test(shortcode)) return undefined;
  let n = 0n;
  for (const ch of shortcode) n = n * 64n + BigInt(SHORTCODE_ALPHABET.indexOf(ch));
  return n.toString();
}

/** The calendar date (YYYY-MM-DD) an instant falls on in California. */
export function pacificDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PACIFIC, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The instant a California calendar date (YYYY-MM-DD) begins. */
function pacificMidnight(date: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  // Midnight UTC of that date, moved by California's offset there (−7 or −8 hours); asked twice across a change of clocks.
  let at = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 2; i++) {
    const wall = new Intl.DateTimeFormat('en-US', { timeZone: PACIFIC, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(at));
    const get = (t: string): number => Number(wall.find((p) => p.type === t)?.value ?? 0);
    const offset = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - at;
    at = Date.UTC(y, m - 1, d) - offset;
  }
  return new Date(at);
}

const DAY_MS = 86_400_000;

/** The instant the UTC day of `at` begins. */
function utcMidnight(at: Date): Date {
  return new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
}

/** The calendar date after a YYYY-MM-DD date. */
function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * What a read asks Bright Data for: the window its dates can express, the posts held that window takes in (left out by
 * id where the dataset can), and how many more posts to ask for so those cannot crowd out the ones wanted.
 */
export function brightDataInput(request: SocialFetchRequest): { input: Json; perInput: number } {
  const ds = DATASETS[request.channel];
  const input: Json = { url: request.sourceUrl };
  // The window as the dataset reads it, which can take in posts outside the one asked for.
  let from = request.since;
  let to = request.until;
  if (ds.dates === 'pacificDay') {
    // Posts BEFORE `until`: its day, unless it is that day's very start.
    const lastDay = request.until ? pacificDate(new Date(request.until.getTime() - 1)) : null;
    if (request.since) input.start_date = pacificDate(request.since);
    if (lastDay) input.end_date = lastDay;
    from = request.since ? pacificMidnight(pacificDate(request.since)) : null;
    to = lastDay ? new Date(pacificMidnight(nextDate(lastDay)).getTime() - 1) : null;
  } else if (ds.dates === 'exact') {
    from = request.since ? new Date(request.since.getTime() + 1000) : null;
    to = request.until ? new Date(request.until.getTime() - 1000) : null;
    if (from) input.start_date = iso(from);
    if (to) input.end_date = iso(to);
  } else {
    // Whole UTC days: `until`'s, unless it is that day's very start.
    const last = request.until ? new Date(request.until.getTime() - 1) : null;
    if (request.since) input.start_date = iso(request.since);
    if (last) input.end_date = iso(last);
    from = request.since ? utcMidnight(request.since) : null;
    to = last ? new Date(utcMidnight(last).getTime() + DAY_MS - 1) : null;
  }
  // Only a window's edges take in posts held; a read for the latest (no window) asks for them as they come.
  const inWindow = from || to ? request.held.filter((p) => (!from || p.postedAt >= from) && (!to || p.postedAt <= to)) : [];
  const ids = ds.exclude === 'mediaId' ? inWindow.map((p) => instagramMediaId(p.id)).filter((x): x is string => x !== undefined) : [];
  if (ids.length > 0) input.posts_to_not_include = ids;
  const perInput = request.limit;
  if (request.channel !== 'linkedin') input.num_of_posts = perInput;
  // Photos and carousels only, when videos are not kept: Instagram's reels are then not read, nor paid for.
  if (request.channel === 'instagram' && !request.types.includes('video') && request.types.includes('image')) input.post_type = 'Post';
  return { input, perInput };
}

const NO_POSTS_RE = /for the specified period/i;

function errorFor(status: number, body: unknown): SocialProviderError {
  const said = cleanMessage(typeof body === 'string' ? body : isRecord(body) ? (body.error ?? body.message) : undefined);
  const detail = said ? ` (${said})` : ` (HTTP ${status})`;
  if (status === 401) return new SocialProviderError('Bright Data refused the API key', 'auth');
  if (status === 402) return new SocialProviderError(`Bright Data has no balance left for this read${detail}`, 'funds');
  if (status === 403) return new SocialProviderError(`Bright Data does not allow this key to use the Web Scraper API${detail}`, 'auth');
  if (status === 429) return new SocialProviderError('Bright Data is limiting the request rate; trying again later', 'rate');
  if (status >= 500) return new SocialProviderError(`Bright Data is unavailable (HTTP ${status})`, 'unavailable');
  return new SocialProviderError(`Bright Data refused the request${detail}`, 'invalid');
}

function pricePerRecord(creds: SocialCredentials): number {
  const p = Number(creds.scraperPricePer1000);
  return creds.scraperPricePer1000 !== undefined && Number.isFinite(p) && p > 0 ? p / 1000 : DEFAULT_PRICE_PER_1000_USD / 1000;
}

/** LinkedIn's own interface images (a placeholder where an article has no picture) are not the post's. */
const isLinkedInChrome = (url: string): boolean => /^https:\/\/static\.licdn\.com\//i.test(url);
/** A LinkedIn "video" that is an embed page, not a file. */
const isEmbedPage = (url: string): boolean => /linkedin\.com\/embed\//i.test(url);

/** A Facebook attachment: a video with its poster, or an image (the link preview's own image is not one). */
function facebookAttachment(a: unknown, linkImage: string | undefined): FetchedMedia | null {
  if (!isRecord(a)) return null;
  if (/video/i.test(str(a.type) ?? '')) return media('video', a.video_url, { posterUrl: a.thumbnail_url });
  return webUrl(a.url) === linkImage ? null : media('image', a.url);
}

function facebookPost(r: Json): FetchedPost | null {
  const id = str(r.post_id);
  const postedAt = toDate(r.date_posted);
  const url = webUrl(r.url);
  if (!id || !postedAt || !url) return null;
  const linkUrl = webUrl(r.post_external_link);
  const linkImage = webUrl(r.post_external_image);
  const items: Array<FetchedMedia | null> = arr(r.attachments).map((a) => facebookAttachment(a, linkImage));
  const orig = isRecord(r.original_post) ? r.original_post : null;
  if (orig) items.push(...arr(orig.attachments).map((a) => facebookAttachment(a, undefined)));
  return {
    id,
    url,
    postedAt,
    title: null,
    text: postText(r.content),
    media: uniqueMedia(items),
    link: linkUrl ? { url: linkUrl, title: str(r.post_external_title) ?? null, description: str(r.link_description_text) ?? null, imageUrl: linkImage ?? null } : null,
    shared: orig ? { author: str(orig.user_name) ?? null, url: webUrl(orig.post_url) ?? null, text: postText(orig.content) } : null,
  };
}

function instagramPost(r: Json): FetchedPost | null {
  const id = str(r.shortcode);
  const postedAt = toDate(r.date_posted);
  const url = webUrl(r.url);
  if (!id || !postedAt || !url) return null;
  const alt = r.alt_text;
  const content = arr(r.post_content).filter(isRecord);
  const items: Array<FetchedMedia | null> =
    content.length > 0
      ? content.map((c) => (/video/i.test(str(c.type) ?? '') ? media('video', c.url, { posterUrl: c.thumbnail ?? r.thumbnail, alt: c.alt_text ?? alt }) : media('image', c.url, { alt: c.alt_text ?? alt })))
      : [...arr(r.videos).map((v) => media('video', v, { posterUrl: r.thumbnail, alt })), ...arr(r.photos).map((p) => media('image', p, { alt }))];
  return { id, url, postedAt, title: null, text: postText(r.description), media: uniqueMedia(items), link: null, shared: null };
}

function linkedinPost(r: Json, handle: string): FetchedPost | null {
  const url = webUrl(r.url);
  const id = linkedinActivityId(url) ?? str(r.id);
  const postedAt = toDate(r.date_posted);
  if (!id || !postedAt || !url) return null;
  const images = arr(r.images).map((u) => (typeof u === 'string' && !isLinkedInChrome(u) ? media('image', u) : null));
  const videos = arr(r.videos).map((u) => (typeof u === 'string' && !isEmbedPage(u) ? media('video', u, { posterUrl: r.video_thumbnail }) : null));
  const repost = isRecord(r.repost) && webUrl(r.repost.repost_url) ? r.repost : null;
  const author = linkedinHandle(r.use_url);
  const byOther = !repost && author !== undefined && author !== handle.toLowerCase();
  const ext = isRecord(r.external_link_data) ? r.external_link_data : null;
  const linkUrl = ext ? webUrl(ext.url ?? ext.link) : undefined;
  return {
    id,
    url,
    postedAt,
    title: null,
    // Someone else's post on the profile (passed on without a comment): their words are the shared post's.
    text: byOther ? '' : postText(r.post_text),
    media: uniqueMedia([...videos, ...images]),
    link: linkUrl ? { url: linkUrl, title: str(ext?.title) ?? null, description: str(ext?.description) ?? null, imageUrl: webUrl(ext?.image) ?? null } : null,
    shared: repost
      ? { author: str(repost.repost_user_name) ?? str(repost.repost_user_id) ?? null, url: webUrl(repost.repost_url) ?? null, text: postText(repost.repost_text) }
      : byOther
        ? { author: str(r.user_id) ?? author ?? null, url, text: postText(r.post_text) }
        : null,
  };
}

const READERS: Readonly<Record<SocialFetchRequest['channel'], (r: Json, handle: string) => FetchedPost | null>> = {
  facebook: facebookPost,
  instagram: instagramPost,
  linkedin: linkedinPost,
};

function sourceNameOf(channel: SocialFetchRequest['channel'], r: Json, handle: string): string | null {
  const name =
    channel === 'facebook'
      ? (str(r.page_name) ?? str(r.user_username_raw))
      : channel === 'instagram'
        ? str(r.user_posted)
        : linkedinHandle(r.use_url) === handle.toLowerCase()
          ? (str(r.user_name) ?? str(r.user_id))
          : undefined;
  return name ? cleanMessage(name).slice(0, 120) : null;
}

const FIELDS: readonly ApiProviderField[] = [
  {
    key: 'apiKey',
    label: 'API key',
    type: 'secret',
    required: true,
    help: 'Account settings → API keys on brightdata.com, with access to the Web Scraper API.',
  },
  {
    key: 'scraperPricePer1000',
    label: 'Web Scraper price per 1,000 records (USD)',
    type: 'text',
    required: false,
    help: 'What your plan charges for social feed posts; $1.50 pay as you go when left blank. Used for the budget.',
    purposes: ['social'],
  },
];

export const brightDataSocial: SocialProvider = {
  id: 'brightdata',
  label: 'Bright Data',
  fields: FIELDS,

  parseCredentials(raw) {
    const apiKey = (raw.apiKey ?? '').trim();
    if (!apiKey) throw new SocialProviderError('Enter the Bright Data API key', 'invalid');
    const out: Record<string, string> = { apiKey };
    const price = (raw.scraperPricePer1000 ?? '').trim();
    if (price) {
      const n = Number(price);
      if (!Number.isFinite(n) || n <= 0 || n > 100) throw new SocialProviderError('The Web Scraper price per 1,000 records is a number of dollars above 0', 'invalid');
      out.scraperPricePer1000 = String(n);
    }
    return out;
  },

  canFill() {
    return true;
  },

  earlierEdge(channel, at) {
    const dates = DATASETS[channel].dates;
    if (dates === 'exact') return new Date(at.getTime() - 1000);
    // The start of `at`'s day, Pacific or UTC: a read for posts before it ends on the day before.
    const last = new Date(at.getTime() - 1);
    return dates === 'pacificDay' ? pacificMidnight(pacificDate(last)) : utcMidnight(last);
  },

  heldAhead(request) {
    const ds = DATASETS[request.channel];
    // Instagram leaves them out by id, Facebook's window ends a second before `until`.
    if (ds.dates !== 'utcDay' || !request.until) return 0;
    const until = request.until;
    const end = utcMidnight(new Date(until.getTime() - 1)).getTime() + DAY_MS;
    return request.held.filter((p) => p.postedAt >= until && p.postedAt.getTime() < end).length;
  },

  estimateCostUsd(posts, _request, creds) {
    return posts * pricePerRecord(creds);
  },

  async submit(creds, request, io) {
    const ds = DATASETS[request.channel];
    const { input, perInput } = brightDataInput(request);
    const { body } = await callJson(
      'Bright Data',
      fetchOf(io),
      `${API}/datasets/v3/trigger?dataset_id=${ds.id}&include_errors=true&limit_per_input=${perInput}${request.channel === 'linkedin' && /linkedin\.com\/in\//.test(request.sourceUrl) ? '&type=discover_new&discover_by=profile_url' : ds.discover}`,
      creds.apiKey ?? '',
      { method: 'POST', body: [input], timeoutMs: io.timeoutMs },
      errorFor,
    );
    const ref = isRecord(body) ? str(body.snapshot_id) : undefined;
    if (!ref || !SNAPSHOT_RE.test(ref)) throw new SocialProviderError('Bright Data did not start the read', 'unavailable');
    return { ref };
  },

  async collect(creds, ref, request, io): Promise<SocialCollectOutcome> {
    if (!SNAPSHOT_RE.test(ref)) return { state: 'failed', error: 'the read’s reference is not a Bright Data snapshot' };
    const token = creds.apiKey ?? '';
    const progress = await callJson('Bright Data', fetchOf(io), `${API}/datasets/v3/progress/${ref}`, token, { method: 'GET', timeoutMs: io.timeoutMs }, errorFor);
    const status = isRecord(progress.body) ? str(progress.body.status) : undefined;
    if (status === 'failed') return { state: 'failed', error: 'Bright Data could not read the page' };
    if (status !== 'ready') return { state: 'running' };
    const snap = await callJson('Bright Data', fetchOf(io, true), `${API}/datasets/v3/snapshot/${ref}?format=json`, token, { method: 'GET', timeoutMs: io.timeoutMs }, errorFor);
    if (snap.status === 202) return { state: 'running' };
    const records = arr(snap.body).filter(isRecord);
    const read = READERS[request.channel];
    const posts: FetchedPost[] = [];
    let errors = 0;
    let lastError: string | undefined;
    let empty = false;
    let sourceName: string | null = null;
    for (const r of records) {
      const error = str(r.error);
      if (error) {
        if (NO_POSTS_RE.test(error)) empty = true;
        else {
          errors += 1;
          lastError = cleanMessage(error);
        }
        continue;
      }
      sourceName ??= sourceNameOf(request.channel, r, request.handle);
      const post = read(r, request.handle);
      if (post) posts.push(post);
    }
    const good = records.length - errors - (empty ? 1 : 0);
    const costUsd = Math.max(0, good) * pricePerRecord(creds);
    if (posts.length === 0 && errors > 0 && !empty) return { state: 'failed', error: `Bright Data could not read the page: ${lastError ?? 'no posts came back'}`, costUsd };
    return { state: 'done', posts, sourceName, costUsd };
  },

  async account(creds, io) {
    // A read the Web Scraper permission allows (the balance needs an admin key): the Facebook dataset's recent snapshots.
    await callJson('Bright Data', fetchOf(io), `${API}/datasets/v3/snapshots?dataset_id=${DATASETS.facebook.id}&status=ready`, creds.apiKey ?? '', { method: 'GET', timeoutMs: io.timeoutMs }, errorFor);
    return { balanceUsd: null };
  },
};

/** For tests: how a record of each network reads. */
export const readBrightDataRecord = (channel: SocialFetchRequest['channel'], r: Json, handle = ''): FetchedPost | null => READERS[channel](r, handle);

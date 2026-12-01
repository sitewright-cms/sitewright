import { z } from 'zod';
import { TimeZoneSchema } from './booking.js';
import type { FieldInput } from './dataset.js';

/**
 * SOCIAL FEEDS: a project's latest posts from a Facebook page, an Instagram account, a LinkedIn company page or an
 * RSS/Atom feed, fetched on a schedule into ONE dataset per channel. Each post keeps its text, its original link, its
 * date and its images/videos (downloaded into the media library, since the networks' own image links expire).
 *
 * - Agency staff (platform admins and developers) set a feed up in the website settings; clients only see its state.
 * - Facebook, Instagram and LinkedIn are read through a paid API provider (Bright Data or Apify, allowed for social
 *   feeds under System Settings → API providers); either reads every channel the same way, so switching costs nothing.
 *   RSS is read directly.
 * - Sites show the posts as they were at publish time, and `{{#sw-feed}}` pages also ask the platform's public JSON
 *   (`/feeds/<feed id>.json`) for newer ones, so new posts appear without publishing again.
 */

export const SOCIAL_CHANNELS = ['facebook', 'instagram', 'linkedin', 'rss'] as const;
export const SocialChannelSchema = z.enum(SOCIAL_CHANNELS);
export type SocialChannel = z.infer<typeof SocialChannelSchema>;

export const SOCIAL_CHANNEL_LABELS: Readonly<Record<SocialChannel, string>> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  rss: 'RSS feed',
};

/**
 * DATA FEEDS are the social channels plus the JSON feed: a JSON document fetched on the same schedule (or before a
 * deploy) and kept as a snapshot the build renders as `{{ website.json_data }}`. It has no posts and no dataset.
 */
export const DATA_FEED_CHANNELS = [...SOCIAL_CHANNELS, 'json'] as const;
export const DataFeedChannelSchema = z.enum(DATA_FEED_CHANNELS);
export type DataFeedChannel = z.infer<typeof DataFeedChannelSchema>;

export const DATA_FEED_LABELS: Readonly<Record<DataFeedChannel, string>> = { ...SOCIAL_CHANNEL_LABELS, json: 'JSON feed' };

/** Whether a data feed channel carries posts (a dataset), as every channel but the JSON feed does. */
export const isPostChannel = (channel: DataFeedChannel): channel is SocialChannel => channel !== 'json';

/** The largest JSON document a JSON feed keeps. */
export const JSON_FEED_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The dataset each channel's posts go into (one per feed: a project has at most one feed per channel). ★ These names
 * are RESERVED: only the feed set-up creates, reshapes, renames or deletes such a dataset, and no other dataset may
 * take one of them. Its entries — the posts — are edited like any others.
 */
export const SOCIAL_CHANNEL_DATASETS: Readonly<Record<SocialChannel, string>> = {
  facebook: 'social_facebook',
  instagram: 'social_instagram',
  linkedin: 'social_linkedin',
  rss: 'social_rss',
};

const RESERVED_SOCIAL_DATASETS: ReadonlySet<string> = new Set(Object.values(SOCIAL_CHANNEL_DATASETS));

/** Whether a dataset id or slug is one of the feeds' own (see {@link SOCIAL_CHANNEL_DATASETS}). */
export const isSocialFeedDataset = (slugOrId: string | undefined | null): boolean => typeof slugOrId === 'string' && RESERVED_SOCIAL_DATASETS.has(slugOrId);

/** The providers that read social channels (RSS needs none). */
export const SOCIAL_PROVIDER_IDS = ['brightdata', 'apify'] as const;
export const SocialProviderIdSchema = z.enum(SOCIAL_PROVIDER_IDS);
export type SocialProviderId = z.infer<typeof SocialProviderIdSchema>;

/** Whether a channel is read through a provider. */
export const channelNeedsProvider = (channel: DataFeedChannel): boolean => channel !== 'rss' && channel !== 'json';

export const SOCIAL_POSTS_PER_FETCH_MAX = 50;
export const SOCIAL_MAX_POSTS_MAX = 200;
/**
 * What a post IS, for the filter that chooses which posts a feed keeps and a component shows: a shared post (someone
 * else's, passed on), one with a video, one with images, a link with its preview, or text alone — in that order, so a
 * shared video counts as `share` and a link post with a photo of its own as `image`.
 */
export const SOCIAL_POST_TYPES = ['text', 'image', 'video', 'link', 'share'] as const;
export const SocialPostTypeSchema = z.enum(SOCIAL_POST_TYPES);
export type SocialPostType = z.infer<typeof SocialPostTypeSchema>;
export const SOCIAL_POST_TYPE_LABELS: Readonly<Record<SocialPostType, string>> = {
  text: 'Text',
  image: 'Images',
  video: 'Videos',
  link: 'Links',
  share: 'Shared posts',
};

export const SOCIAL_DEFAULTS = {
  postsPerFetch: 10,
  maxPosts: 30,
  postTypes: SOCIAL_POST_TYPES,
  /** Once a day, at 06:00 in the feed's time zone. */
  hours: [6],
  /** Every day (2 = every other day, 7 = once a week, on `weekday`). */
  days: 1,
  /** For a weekly feed: 0 = Monday … 6 = Sunday. */
  weekday: 0,
  timeZone: 'UTC',
  fetchOnDeploy: false,
} as const;

/** How many days apart the fetch days are: every day, every other day, once a week. */
export const SOCIAL_SCHEDULE_DAYS = [1, 2, 7] as const;
export type SocialScheduleDays = (typeof SOCIAL_SCHEDULE_DAYS)[number];

/** The longest a publish or deploy waits for a "fetch on deploy" read before building without it. */
export const SOCIAL_DEPLOY_WAIT_MS = 180_000;

/**
 * A post's date as its dataset stores it: the UTC wall time `YYYY-MM-DDTHH:mm:ss` — the shape a datetime field holds
 * (the editor's datetime input takes no zone), read back as UTC by {@link datasetDateTimeIso}.
 */
export const toDatasetDateTime = (d: Date): string => d.toISOString().slice(0, 19);

/** A stored post date (a dataset datetime, or a full ISO time) as an ISO instant; a value without a zone is UTC. */
export function datasetDateTimeIso(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  const zoned = /([zZ]|[+-]\d{2}:?\d{2})$/.test(v) ? v : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? `${v}Z` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v;
  const d = new Date(zoned);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The largest video a feed downloads; a longer one keeps its poster image and its link to the post. */
export const SOCIAL_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

/**
 * A feed's source address, normalised, or what is wrong with it. Facebook takes a page (`facebook.com/<page>` or
 * `facebook.com/profile.php?id=<n>`), Instagram an account (`instagram.com/<name>`), LinkedIn a company page or a
 * person's profile (`linkedin.com/company/<name>`, `linkedin.com/in/<name>`), RSS any public http(s) address of an RSS
 * or Atom feed.
 */
export function normalizeSocialSource(channel: DataFeedChannel, raw: string): { url: string; handle: string } | { error: string } {
  const text = raw.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { error: 'not a web address' };
  }
  if (u.username || u.password) return { error: 'the address may not carry a user name or password' };
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
  const segments = u.pathname.split('/').filter(Boolean);
  switch (channel) {
    case 'facebook': {
      if (host !== 'facebook.com' && host !== 'fb.com') return { error: 'a Facebook page address, such as https://www.facebook.com/YourPage/' };
      if (segments[0] === 'profile.php') {
        const id = u.searchParams.get('id') ?? '';
        if (!/^\d{5,20}$/.test(id)) return { error: 'a profile.php address needs its numeric id' };
        return { url: `https://www.facebook.com/profile.php?id=${id}`, handle: id };
      }
      const page = segments[0] === 'pg' ? segments[1] : segments[0];
      if (!page || !/^[A-Za-z0-9.-]{2,80}$/.test(page) || segments.length > (segments[0] === 'pg' ? 3 : 2)) {
        return { error: 'a Facebook page address, such as https://www.facebook.com/YourPage/' };
      }
      return { url: `https://www.facebook.com/${page}/`, handle: page };
    }
    case 'instagram': {
      const name = segments[0];
      if (host !== 'instagram.com' || !name || segments.length > 1 || !/^[A-Za-z0-9._]{1,30}$/.test(name) || ['p', 'reel', 'explore', 'stories'].includes(name)) {
        return { error: 'an Instagram account address, such as https://www.instagram.com/youraccount/' };
      }
      return { url: `https://www.instagram.com/${name.toLowerCase()}/`, handle: name.toLowerCase() };
    }
    case 'linkedin': {
      const [kind, name] = segments;
      if (host !== 'linkedin.com' || (kind !== 'company' && kind !== 'in') || !name || !/^[A-Za-z0-9_%-]{2,100}$/.test(name) || segments.length > 3) {
        return { error: 'a LinkedIn company page or profile address, such as https://www.linkedin.com/company/your-company/' };
      }
      return { url: `https://www.linkedin.com/${kind}/${name}/`, handle: name };
    }
    case 'json': {
      // An API address: its query string is part of it. https only, and public (the platform checks where it leads).
      if (u.protocol !== 'https:') return { error: 'an https address of a JSON document' };
      if (text.length > 2048) return { error: 'the address is too long' };
      u.hash = '';
      return { url: u.toString(), handle: u.hostname };
    }
    case 'rss': {
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'an https address of an RSS or Atom feed' };
      if (text.length > 500) return { error: 'the address is too long' };
      // Feeds are read over https only (the platform's fetches never go out in clear text); most sites serve both.
      u.protocol = 'https:';
      u.hash = '';
      return { url: u.toString(), handle: u.hostname };
    }
  }
}

const HoursSchema = z
  .array(z.number().int().min(0).max(23))
  .min(1, 'choose at least one hour of the day')
  .max(24)
  .transform((hours) => [...new Set(hours)].sort((a, b) => a - b));

/**
 * `PUT /projects/:id/social-feeds/:channel` — creates the channel's feed or changes it; an absent part keeps its
 * value (or takes the default, for a new feed). Staff only.
 */
export const SocialFeedInputSchema = z.object({
  sourceUrl: z.string().min(1).max(500).optional(),
  /** Required for every channel but RSS; RSS takes none. */
  provider: SocialProviderIdSchema.nullable().optional(),
  enabled: z.boolean().optional(),
  /** The hours of the day (0–23, in `timeZone`) a fetch is due; "every 6 hours" is [0, 6, 12, 18]. */
  hours: HoursSchema.optional(),
  timeZone: TimeZoneSchema.optional(),
  /** The most posts one fetch reads (and pays for). */
  postsPerFetch: z.number().int().min(1).max(SOCIAL_POSTS_PER_FETCH_MAX).optional(),
  /** How many posts the dataset keeps: older ones are deleted with their images and videos. */
  maxPosts: z.number().int().min(1).max(SOCIAL_MAX_POSTS_MAX).optional(),
  /** Every day (1), every other day (2) or once a week (7, on `weekday`) — at the `hours` of those days. */
  days: z.union([z.literal(1), z.literal(2), z.literal(7)]).optional(),
  /** The day of a weekly fetch: 0 = Monday … 6 = Sunday. */
  weekday: z.number().int().min(0).max(6).optional(),
  /** Fetch before every publish and deploy (waiting up to three minutes for the posts), whatever the schedule. */
  fetchOnDeploy: z.boolean().optional(),
  /** The kinds of post the feed keeps (see {@link SOCIAL_POST_TYPES}); the others are not stored or downloaded. */
  postTypes: z
    .array(SocialPostTypeSchema)
    .min(1, 'keep at least one kind of post')
    .max(SOCIAL_POST_TYPES.length)
    .transform((t) => SOCIAL_POST_TYPES.filter((x) => t.includes(x)))
    .optional(),
});
export type SocialFeedInput = z.input<typeof SocialFeedInputSchema>;

const IsoDateTimeSchema = z.string().max(40).datetime();

/**
 * A data feed as a project export carries it (`dataFeeds` in the bundle): its settings, where its reads have got, the
 * posts it holds (their entries and media travel as the project's own) and, for the JSON feed, its document. Never a
 * provider credential (those are the instance's). An RSS or JSON address can carry a key: exported by anyone but agency
 * staff it is only its site (`addressWithheld`), and the JSON document stays out — the feed comes in paused.
 */
export const DataFeedExportSchema = z.object({
  channel: DataFeedChannelSchema,
  sourceUrl: z.string().min(1).max(500),
  addressWithheld: z.boolean().optional(),
  provider: SocialProviderIdSchema.nullable(),
  enabled: z.boolean(),
  config: SocialFeedInputSchema.pick({ hours: true, timeZone: true, postsPerFetch: true, maxPosts: true, days: true, weekday: true, fetchOnDeploy: true, postTypes: true }),
  sourceName: z.string().max(200).nullable(),
  newestPostAt: IsoDateTimeSchema.nullable(),
  lastSuccessAt: IsoDateTimeSchema.nullable(),
  posts: z
    .array(
      z.object({
        postId: z.string().min(1).max(500),
        entryId: z.string().regex(/^post_[a-z0-9]{1,60}$/),
        postedAt: IsoDateTimeSchema,
        mediaIds: z.array(z.string().min(1).max(128)).max(100),
      }),
    )
    .max(SOCIAL_MAX_POSTS_MAX)
    .default([]),
  snapshot: z.object({ data: z.unknown(), fetchedAt: IsoDateTimeSchema }).optional(),
});
export type DataFeedExport = z.infer<typeof DataFeedExportSchema>;

/** What a feed is doing and has done — every project member sees it. */
export interface SocialFeedState {
  /** The last fetch that finished, successfully or not. */
  lastFetchAt: string | null;
  /** The last fetch that succeeded: the posts are as of then. */
  lastSuccessAt: string | null;
  /** When the next fetch is due (null when the feed is off). */
  nextFetchAt: string | null;
  /** A fetch is under way. */
  running: boolean;
  /** Posts in the dataset now (0 for the JSON feed). */
  posts: number;
  /** The JSON feed: the size of the document kept, null before the first fetch. */
  snapshotBytes?: number | null;
  newestPostAt: string | null;
  lastError: { message: string; at: string } | null;
}

/** `GET /projects/:id/social-feeds` — one channel's feed. */
export interface SocialFeedView {
  id: string;
  channel: DataFeedChannel;
  sourceUrl: string;
  provider: SocialProviderId | null;
  enabled: boolean;
  hours: number[];
  days: SocialScheduleDays;
  weekday: number;
  timeZone: string;
  fetchOnDeploy: boolean;
  postsPerFetch: number;
  maxPosts: number;
  postTypes: SocialPostType[];
  /** The dataset slug the posts are in; null for the JSON feed. */
  dataset: string | null;
  /** The public JSON published sites read; null when the platform has no public address (SW_PUBLIC_URL). */
  endpointUrl: string | null;
  state: SocialFeedState;
  /** Staff only: what this feed's fetches cost this month. */
  spentThisMonthUsd?: number;
}

/** A provider staff can choose for a feed. */
export interface SocialProviderChoice {
  id: SocialProviderId;
  label: string;
  /** Credentials stored and social feeds allowed for it. */
  usable: boolean;
  reason?: string;
}

/** `GET /projects/:id/social-feeds` */
export interface ProjectSocialFeeds {
  feeds: SocialFeedView[];
  /** The reader may change the feeds (agency staff). */
  canManage: boolean;
  /** Staff only. */
  providers?: SocialProviderChoice[];
  /**
   * The JSON data URL of the website settings (where it was set before data feeds), when the project has no JSON
   * feed (staff only: it can carry a key): it is read at every publish until a JSON feed is set up, which clears it.
   */
  legacyJsonDataUrl?: string;
}

/** One image or video of a post, as the public endpoint and the dataset describe it. */
export interface SocialFeedMedia {
  type: 'image' | 'video';
  src: string;
  /** A video's still image. */
  poster: string | null;
  width: number | null;
  height: number | null;
  alt: string;
}

/** A link a post carries, with the preview the network showed for it. */
export interface SocialFeedLink {
  url: string;
  title: string | null;
  description: string | null;
  /** The preview's image, downloaded like the post's own. */
  image: SocialFeedMedia | null;
}

/** The post a shared post passes on. */
export interface SocialFeedShared {
  /** Who wrote it. */
  author: string | null;
  url: string | null;
  text: string;
}

/** One post in the public JSON. */
export interface SocialFeedPost {
  id: string;
  type: SocialPostType;
  /** The post on the network (or the article, for RSS). */
  url: string;
  postedAt: string;
  /** An RSS article's title; null for posts. */
  title: string | null;
  text: string;
  /** The first image, or the first video's poster, or the link preview's image — for a card. */
  image: SocialFeedMedia | null;
  media: SocialFeedMedia[];
  link: SocialFeedLink | null;
  shared: SocialFeedShared | null;
}

/** `GET /feeds/:feedId.json` — public, read by published sites. */
export interface SocialFeedPublic {
  channel: SocialChannel;
  /** The page, account or feed the posts come from. */
  source: { url: string; name: string | null };
  /** When the posts were last fetched successfully. */
  fetchedAt: string | null;
  posts: SocialFeedPost[];
}

/**
 * The dataset fields every channel's posts have (RSS uses `title`; the networks leave it empty). `label` comes first:
 * the first text field is what the editor lists an entry by, and a post id says nothing to a person.
 */
export const SOCIAL_DATASET_FIELDS: readonly FieldInput[] = [
  { name: 'label', type: 'text' },
  { name: 'type', type: 'select', required: true, config: { options: [...SOCIAL_POST_TYPES] } },
  { name: 'posted_at', type: 'datetime', required: true },
  { name: 'title', type: 'text' },
  { name: 'text', type: 'text' },
  { name: 'url', type: 'text', required: true },
  { name: 'image', type: 'image' },
  {
    name: 'media',
    type: 'list',
    fields: [
      { name: 'type', type: 'select', config: { options: ['image', 'video'] } },
      { name: 'src', type: 'file' },
      { name: 'poster', type: 'image' },
      { name: 'width', type: 'number' },
      { name: 'height', type: 'number' },
      { name: 'alt', type: 'text' },
    ],
  },
  {
    name: 'link',
    type: 'object',
    fields: [
      { name: 'url', type: 'text' },
      { name: 'title', type: 'text' },
      { name: 'description', type: 'text' },
      { name: 'image', type: 'image' },
    ],
  },
  {
    name: 'shared',
    type: 'object',
    fields: [
      { name: 'author', type: 'text' },
      { name: 'url', type: 'text' },
      { name: 'text', type: 'text' },
    ],
  },
  { name: 'post_id', type: 'text', required: true },
];

/** Instance admins: the social feeds' monthly budget and what was spent. `GET /admin/social-feeds`. */
export interface SocialFeedsAdminView {
  monthlyBudgetUsd: number;
  spentThisMonthUsd: number;
  feeds: number;
  /** Per provider, this month. */
  spentByProvider: Array<{ provider: SocialProviderId; usd: number; fetches: number }>;
}

export const SOCIAL_BUDGET_MAX_USD = 10_000;
export const SocialFeedsAdminInputSchema = z.object({
  monthlyBudgetUsd: z.number().min(0).max(SOCIAL_BUDGET_MAX_USD),
});

import type { ApiProviderField, SocialChannel, SocialPostType, SocialProviderId } from '@sitewright/schema';
import type { FetchLike } from '../../payments/executor.js';

export type { FetchLike };

/**
 * THE SOCIAL-PROVIDER CONTRACT.
 *
 * A provider reads a page's, account's or company's latest posts and hands them back in ONE shape
 * ({@link FetchedPost}), whichever network and provider read them. ★ A post's `id` is the NETWORK's id (a Facebook
 * post id, an Instagram shortcode, a LinkedIn activity id), never the provider's, so a feed switched from one provider
 * to the other recognises the posts it already holds instead of storing them twice.
 *
 * Providers answer later, not at once (a Bright Data snapshot, an Apify run): `submit` starts the read and returns its
 * reference, which the feed stores; `collect` is asked again on later passes until the read has finished. A restart
 * loses nothing.
 */

/** What one fetch asks for. */
export interface SocialFetchRequest {
  channel: Exclude<SocialChannel, 'rss'>;
  /** The normalised page / account / company address. */
  sourceUrl: string;
  /** The page name, account name or company slug from it. */
  handle: string;
  /** The most posts to read. */
  limit: number;
  /** Only posts published after this (a `new` read); null reads the latest whatever their date (a `full` read). */
  since: Date | null;
  /** Only posts published before this (a read that fills in older or skipped posts); null: up to now. */
  until: Date | null;
  /** The kinds of post the feed keeps: a provider that can ask for only those does, so the others cost nothing. */
  types: readonly SocialPostType[];
  /**
   * The posts the feed holds, newest first. A provider whose date filter is coarser than the window (whole days, say)
   * leaves out by id those its window takes in, where it can, so they are not paid for again.
   */
  held: ReadonlyArray<{ id: string; postedAt: Date }>;
}

/** One image or video of a post, at the network's (expiring) address. */
export interface FetchedMedia {
  type: 'image' | 'video';
  url: string;
  /** A video's still image. */
  posterUrl: string | null;
  width: number | null;
  height: number | null;
  alt: string;
}

export interface FetchedPost {
  id: string;
  /** The post on the network. */
  url: string;
  postedAt: Date;
  /** An article's title (RSS); null for a post. */
  title: string | null;
  text: string;
  media: FetchedMedia[];
  /** A link the post carries, with the network's preview of it. */
  link: { url: string; title: string | null; description: string | null; imageUrl: string | null } | null;
  /** Someone else's post the page passed on (a share, a repost). */
  shared: { author: string | null; url: string | null; text: string } | null;
  /** The source gave no date (an RSS item without one): `postedAt` is when it was read, and it moves no read on. */
  undated?: boolean;
}

export type SocialCollectOutcome =
  | { state: 'running' }
  | {
      state: 'done';
      posts: FetchedPost[];
      /** The page's or account's name, when the answer carries it. */
      sourceName: string | null;
      /** What the read cost, when the provider states it (else the platform's estimate stands). */
      costUsd?: number;
    }
  | { state: 'failed'; error: string; costUsd?: number };

/**
 * The provider refused, or could not be reached for, a request. ★ The message is shown to staff, so it never carries
 * a credential, a URL with a key, or a response body.
 */
export class SocialProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'funds' | 'rate' | 'invalid' | 'unavailable',
  ) {
    super(message);
    this.name = 'SocialProviderError';
  }
}

export interface SocialProviderIo {
  fetch: FetchLike;
  /** Snapshot / dataset downloads, which can run to megabytes; `fetch` when absent. */
  largeFetch?: FetchLike;
  timeoutMs?: number;
}

export type SocialCredentials = Readonly<Record<string, string>>;

export interface SocialProvider {
  id: SocialProviderId;
  label: string;
  /**
   * The credential fields reading social feeds needs. A key the provider's keyword-tracking side also has (the API
   * token) is the SAME field: one account, one token.
   */
  fields: readonly ApiProviderField[];
  /** Validates and normalises the fields social feeds use; throws `SocialProviderError('invalid')`. */
  parseCredentials(raw: Readonly<Record<string, string>>): SocialCredentials;
  /** Whether it can read only posts older than a date on that network (`until`), to fill in older or skipped posts. */
  canFill(channel: SocialFetchRequest['channel']): boolean;
  /**
   * Where a read for posts before `at` goes next when one came back crowded (as many posts as it asked for, none of
   * them before `at`): the latest date its window can end at that leaves out everything from `at`'s own unit (second,
   * minute, day) on. Posts in that unit before `at` are given up; a crowded read would otherwise be asked again forever.
   */
  earlierEdge(channel: SocialFetchRequest['channel'], at: Date): Date;
  /**
   * How many posts already held a read for posts before `until` gets back AHEAD of the ones it is after: a window
   * coarser than the one asked for, on a network that cannot leave posts out by id, takes in those from `until` to the
   * end of its last unit, newest first. The read asks for that many more (and books them), or they would crowd it out.
   */
  heldAhead(request: SocialFetchRequest): number;
  /** The price of reading `posts` posts, for the budget check before sending. */
  estimateCostUsd(posts: number, request: Pick<SocialFetchRequest, 'channel' | 'since' | 'until'>, creds: SocialCredentials): number;
  submit(creds: SocialCredentials, request: SocialFetchRequest, io: SocialProviderIo): Promise<{ ref: string }>;
  collect(creds: SocialCredentials, ref: string, request: SocialFetchRequest, io: SocialProviderIo): Promise<SocialCollectOutcome>;
  /** Proves the credentials work for reading posts; the balance, when the provider reports one. */
  account(creds: SocialCredentials, io: SocialProviderIo): Promise<{ balanceUsd: number | null }>;
}

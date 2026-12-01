import { createHash } from 'node:crypto';
import { parse as secureJsonParse } from 'secure-json-parse';
import {
  ORDER_MAX_SCHEMA,
  DATA_FEED_LABELS,
  JSON_FEED_MAX_BYTES,
  SOCIAL_CHANNEL_DATASETS,
  isPostChannel,
  SOCIAL_DEPLOY_WAIT_MS,
  datasetDateTimeIso,
  toDatasetDateTime,
  channelNeedsProvider,
  normalizeSocialSource,
  type DataFeedChannel,
  type SocialChannel,
  type SocialFeedMedia,
  type SocialFeedPost,
  type SocialFeedPublic,
  type SocialFeedView,
  type SocialPostType,
  type SocialProviderId,
} from '@sitewright/schema';
import { NotFoundError, type ProjectContext } from '../repo/context.js';
import type { ApiProviderStore } from '../providers/store.js';
import { isDue } from './schedule.js';
import { FILL_GAPS_MAX, type Feed, type FeedFill, type FillGap, type FeedJobKind, type SocialFeedRepository } from './repo.js';
import { readRssFeed, RssError, type PinnedFetch, FEED_USER_AGENT } from './rss.js';
import { SocialProviderError, type FetchedPost, type SocialFetchRequest, type SocialProvider, type SocialProviderIo } from './providers/types.js';

/**
 * THE SOCIAL FEEDS' WORK: fetching on schedule (and on demand), turning what came back into dataset entries with their
 * images and videos in the media library, and keeping no more than the feed's limit.
 *
 * ★ Money, as for keyword tracking: a paid read is CLAIMED (its estimate booked) before the provider is called, the
 *   provider's own figure replaces the estimate when the read is collected, and a refusal before anything ran is
 *   refunded. The month stops at the admin's budget.
 * ★ A post already held is never written again: its entry is the site's to edit, and a later read must not undo that.
 *   A read asks only for posts after the newest one held (its first read takes the latest), so a deleted entry does
 *   not come back either.
 * ★ QUIET READS FILL IN: a read that finds fewer new posts than it may read spends the rest, at once, on posts the feed
 *   is missing — the windows a read that came back full may have skipped (newest first), then posts older than any
 *   read so far, until the feed holds as many as it keeps (see `fillPlan`). Each fill is a read of its own, booked and
 *   settled like any other; it never changes the feed's shown state, and a failed one is tried at the next quiet read.
 */

/** The longest post text the public JSON carries (an edited entry can hold more). */
const PUBLIC_TEXT_MAX = 5000;

/**
 * The source address the public JSON (and a page's `source-url`) shows: a network page as it is, an RSS feed only as
 * its site's origin — a feed address can carry a private token (`?key=…`) that must not be published.
 */
/** Resolves when `work` settles or after `ms`, whichever is first — and leaves no timer behind. */
function settledOrAfter(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    work.then(done, done);
  });
}

/** A read the platform does itself (RSS, the JSON feed), in the background: nothing to collect from a provider. */
const isLocalJob = (provider: string): boolean => provider === 'rss' || provider === 'json';

/**
 * A feed's address as anyone but agency staff sees it: an RSS or JSON address only by its site, since either can carry a
 * private key or token (`?key=`). A Facebook, Instagram or LinkedIn address is public anyway.
 */
export function publicSourceUrl(channel: DataFeedChannel, sourceUrl: string): string {
  if (channel !== 'rss' && channel !== 'json') return sourceUrl;
  try {
    return `${new URL(sourceUrl).origin}/`;
  } catch {
    return '';
  }
}

/** A read still running after this long is given up (its estimate stays booked). */
const READ_DEADLINE_MS = 30 * 60_000;
/** Feeds a pass works on at once. */
const PASS_CONCURRENCY = 3;
/** After a failed fetch, the slot is tried again no sooner than this. */
const RETRY_AFTER_MS = 15 * 60_000;
/** A claim whose request never left (the process stopped in between) is released after this. */
const STALE_CLAIM_MS = 10 * 60_000;
/** After a fill failed, quiet reads fill nothing in for this long (a failing provider is not paid at every read). */
const FILL_RETRY_MS = 24 * 3_600_000;
/** The read for older posts reads at most this many times the posts kept, looking for the kinds the feed keeps. */
const OLDER_READ_FACTOR = 3;

export interface SocialMediaOps {
  /** Downloads an image or video into the project's media library; null when it could not be fetched or stored. */
  importMedia(
    ctx: ProjectContext,
    url: string,
    opts: { folder: string; alt: string; kind: 'image' | 'video' },
  ): Promise<{ id: string; url: string; width: number | null; height: number | null } | null>;
  /** Deletes the assets for good (a feed can fetch them again) — except any something else on the site now uses. */
  deleteMedia(ctx: ProjectContext, ids: readonly string[]): Promise<void>;
}

export interface SocialContentOps {
  /** Creates the channel's dataset, or adds the fields it lacks. */
  ensureDataset(ctx: ProjectContext, channel: SocialChannel): Promise<void>;
  /** Whether the dataset holds that entry (a post the index lost track of is adopted, not written over). */
  hasEntry(ctx: ProjectContext, dataset: string, entryId: string): Promise<boolean>;
  createEntry(ctx: ProjectContext, dataset: string, entryId: string, values: Record<string, unknown>, order: number): Promise<void>;
  removeEntry(ctx: ProjectContext, dataset: string, entryId: string): Promise<void>;
  removeDataset(ctx: ProjectContext, dataset: string): Promise<void>;
  /** The dataset's published entries' values. */
  listEntries(ctx: ProjectContext, dataset: string): Promise<Array<Record<string, unknown>>>;
}

export interface SocialFeedServiceDeps {
  repo: SocialFeedRepository;
  providerStore: Pick<ApiProviderStore, 'credentialsFor'>;
  providers: Readonly<Record<SocialProviderId, SocialProvider>>;
  io: SocialProviderIo;
  rssFetch: PinnedFetch;
  content: SocialContentOps;
  media: SocialMediaOps | null;
  /** The context jobs act in for a project; null when the project is gone (or deleted). */
  ctxFor: (projectId: string) => Promise<ProjectContext | null>;
  log: { info: (o: unknown, m: string) => void; warn: (o: unknown, m: string) => void };
  now?: () => number;
}

export type FetchNowOutcome = { started: true } | { started: false; error: string };

/** A read that fills in: posts after `since` (when set) and before `until`, at most `limit` of them. */
interface FillPlan {
  since: Date | null;
  until: Date;
  limit: number;
  /** How many posts crowded the window's last read (see `FillGap.ahead`). */
  ahead: number;
}

type FeedJob = NonNullable<Feed['job']>;

/** Newest first. */
const byNewest = (a: FetchedPost, b: FetchedPost): number => b.postedAt.getTime() - a.postedAt.getTime();

/** The oldest date among posts, or null. */
const oldestOf = (posts: readonly FetchedPost[]): Date | null => (posts.length > 0 ? new Date(Math.min(...posts.map((p) => p.postedAt.getTime()))) : null);

/** What a post IS, for the post-type filter (see `SOCIAL_POST_TYPES`). */
export function classifyPost(p: Pick<FetchedPost, 'media' | 'link' | 'shared'>): SocialPostType {
  if (p.shared) return 'share';
  if (p.media.some((m) => m.type === 'video')) return 'video';
  if (p.media.some((m) => m.type === 'image')) return 'image';
  if (p.link) return 'link';
  return 'text';
}

/** A post's entry id: stable for the post, valid as an entry id (lowercase, digits, underscores). */
export function entryIdFor(postId: string): string {
  return /^\d{1,50}$/.test(postId) ? `post_${postId}` : `post_${createHash('sha256').update(postId).digest('hex').slice(0, 24)}`;
}

const TYPE_WORDS: Record<SocialPostType, string> = { text: 'Post', image: 'Photo', video: 'Video', link: 'Link', share: 'Shared post' };

/**
 * What the editor lists a post by (its first text field): an article's title, else the first line of the text, else
 * what it shares or links to, else its kind and date — never a post id, which says nothing to a person.
 */
export function postLabel(post: Pick<FetchedPost, 'title' | 'text' | 'shared' | 'link' | 'postedAt'>, type: SocialPostType): string {
  const clip = (t: string): string => {
    const line = t.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
    return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
  };
  const date = post.postedAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    clip(post.title ?? '') ||
    clip(post.text) ||
    (post.shared ? clip(`Shared from ${post.shared.author ?? 'another page'}: ${post.shared.text}`) : '') ||
    (post.link ? clip(post.link.title ?? post.link.url) : '') ||
    `${TYPE_WORDS[type]} · ${date}`
  );
}

/** Newest first: the entry list's ascending `order` sorts by date without anyone dragging. */
const orderFor = (postedAt: Date): number => Math.max(0, ORDER_MAX_SCHEMA - Math.floor(postedAt.getTime() / 1000));

/** Facebook's CDN serves a smaller crop when asked for one (`ctp=p526x296`); without it, the original size. */
export function fullSizeImageUrl(url: string): string {
  try {
    const u = new URL(url);
    if (!/(^|\.)fbcdn\.net$/i.test(u.hostname) || !u.searchParams.has('ctp')) return url;
    u.searchParams.delete('ctp');
    return u.toString();
  } catch {
    return url;
  }
}

export class SocialFeedService {
  private passing = false;
  private readonly now: () => number;

  constructor(private readonly deps: SocialFeedServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  // ---- The pass ----

  /**
   * One pass: collect what finished, start what is due. Skipped while the previous pass still runs. Feeds are worked
   * a few at a time, so one feed's slow downloads do not hold every other project's back.
   */
  async tick(): Promise<void> {
    if (this.passing) return;
    this.passing = true;
    try {
      const now = this.now();
      await this.deps.repo.releaseStale(new Date(now - STALE_CLAIM_MS), new Date(now));
      const feeds = await this.deps.repo.active();
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < feeds.length) {
          const feed = feeds[next++]!;
          await this.passOne(feed, now);
        }
      };
      await Promise.all(Array.from({ length: Math.min(PASS_CONCURRENCY, feeds.length) }, worker));
    } finally {
      this.passing = false;
    }
  }

  private async passOne(feed: Feed, now: number): Promise<void> {
    try {
      if (feed.job) {
        // An RSS read runs in the background of the process that claimed it; one past the deadline was lost with it.
        if (isLocalJob(feed.job.provider)) {
          if (now - feed.job.startedAt.getTime() > READ_DEADLINE_MS && !this.reading.has(feed.id)) {
            await this.deps.repo.finish(feed, { ok: false, error: 'the fetch was interrupted' }, new Date(now));
          }
          return;
        }
        if (feed.job.ref) await this.collectOnce(feed);
        return;
      }
      if (!feed.enabled) return;
      // A project in the recycle bin fetches nothing (and pays nothing) until it is restored.
      if (!(await this.deps.ctxFor(feed.projectId))) return;
      const due = isDue(now, feed.config, feed.lastSlotAt?.getTime() ?? null);
      if (!due.due || due.slot === null) return;
      // After a failure the slot is tried again, but not at every pass: a provider having a bad hour is left alone.
      if (feed.lastError && feed.lastFetchAt && now - feed.lastFetchAt.getTime() < RETRY_AFTER_MS && feed.lastError.at.getTime() === feed.lastFetchAt.getTime()) return;
      await this.start(feed, new Date(due.slot));
    } catch (err) {
      this.deps.log.warn({ err, feed: feed.id }, 'social feed pass failed for one feed');
      // ★ Never leave a read held by an error nobody expected: it would block the feed for good. The estimate stays
      // booked (the provider may have run it).
      if (feed.job) await this.deps.repo.finish(feed, { ok: false, error: 'the read could not be processed' }, new Date(this.now())).catch(() => undefined);
    }
  }

  /** "Fetch now": starts a read at once (whatever the schedule), unless one is under way. */
  async fetchNow(feed: Feed): Promise<FetchNowOutcome> {
    if (feed.job) return { started: false, error: 'a fetch is already under way' };
    return this.start(feed, null);
  }

  /** What a read asks the provider for. `held` only matters when it is sent (a coarse window leaves those out). */
  private request(feed: Feed, window: { since: Date | null; until?: Date | null; limit?: number }, held: SocialFetchRequest['held'] = []): SocialFetchRequest | null {
    const channel = feed.channel;
    if (channel === 'rss' || channel === 'json') return null;
    const source = normalizeSocialSource(channel, feed.sourceUrl);
    if ('error' in source) return null;
    return {
      channel,
      sourceUrl: source.url,
      handle: source.handle,
      limit: window.limit ?? feed.config.postsPerFetch,
      since: window.since,
      until: window.until ?? null,
      types: feed.config.postTypes,
      held,
    };
  }

  private async start(feed: Feed, slot: Date | null, fill?: FillPlan): Promise<FetchNowOutcome> {
    const { repo } = this.deps;
    if (!(await this.deps.ctxFor(feed.projectId))) return { started: false, error: 'the project is deleted' };
    const since = fill ? fill.since : feed.newestPostAt;
    const kind: FeedJobKind = fill ? 'fill' : since ? 'new' : 'full';
    if (feed.channel === 'rss' || feed.channel === 'json') {
      const local = feed.channel;
      const claimed = await repo.claim(feed, { provider: local, kind, since, estimateMicros: 0, slotAt: slot }, new Date(this.now()));
      if (claimed === null || claimed === 'budget') return { started: false, error: 'a fetch is already under way' };
      // A reference of its own, so the stale-claim release leaves a long read alone (the pass never collects it).
      await repo.setJobRef(feed.id, local);
      // Read in the background: a feed and its articles' pages can take a while, and nobody should wait on them.
      const job = (await repo.getById(feed.id)) ?? feed;
      this.track(local === 'rss' ? this.readRss(job, since) : this.readJson(job), feed.id);
      return { started: true };
    }

    const refuse = async (error: string): Promise<FetchNowOutcome> => {
      // A fill is extra: one that cannot start leaves the feed as the read before it left it.
      if (!fill) await repo.refuse(feed, error, slot, new Date(this.now()));
      return { started: false, error };
    };
    if (!feed.provider) return refuse('choose a provider for this feed');
    const provider = this.deps.providers[feed.provider];
    const raw = await this.deps.providerStore.credentialsFor(feed.provider, 'social').catch(() => null);
    if (!raw) return refuse(`${provider.label} is not set up for social feeds (System Settings → API providers)`);
    let creds: Readonly<Record<string, string>>;
    try {
      creds = provider.parseCredentials(raw);
    } catch (err) {
      return refuse(err instanceof SocialProviderError ? err.message : `${provider.label}'s credentials cannot be read`);
    }
    const held = (await repo.posts(feed.id)).map((p) => ({ id: p.postId, postedAt: p.postedAt }));
    const asked = this.request(feed, { since, until: fill?.until ?? null, limit: fill?.limit }, held);
    if (!asked) return refuse('the feed’s address is not valid any more; enter it again');
    // Posts a fill's window brings back first (the held ones its provider knows of, and others its reads have seen) are
    // asked for on top, and booked. Paid for again on each read, they bring at least as many skipped posts in with them:
    // a busy day takes a few reads, not one per post. A read asks for three times the posts kept at most.
    const ahead = fill ? provider.heldAhead(asked) + fill.ahead : 0;
    const want = fill?.since && ahead > asked.limit ? Math.min(ahead, feed.config.maxPosts) : asked.limit;
    const request = ahead > 0 ? { ...asked, limit: Math.min(ahead + want, OLDER_READ_FACTOR * feed.config.maxPosts) } : asked;
    const estimate = Math.ceil(provider.estimateCostUsd(request.limit, request, creds) * 1_000_000);
    const at = new Date(this.now());
    const budget = await repo.getBudgetMicros();
    // The slot is served the moment the read is claimed: a pass while it runs must not start a second one.
    const claimed = await repo.claim(feed, { provider: feed.provider, kind, since, until: fill?.until ?? null, limit: request.limit, estimateMicros: estimate, budgetMicros: budget, slotAt: slot }, at);
    if (claimed === 'budget') {
      const spent = await repo.spentMicrosInMonth(at);
      return refuse(`this month's social feeds budget is used up ($${(spent / 1e6).toFixed(2)} of $${(budget / 1e6).toFixed(2)})`);
    }
    if (claimed === null) return { started: false, error: 'a fetch is already under way' };
    const job = (await repo.getById(feed.id)) ?? feed;
    try {
      const { ref } = await provider.submit(creds, request, this.deps.io);
      await repo.setJobRef(feed.id, ref);
      return { started: true };
    } catch (err) {
      const known = err instanceof SocialProviderError;
      if (!known) this.deps.log.warn({ err, feed: feed.id }, 'a social feed read could not be started');
      const message = known ? err.message : 'the fetch could not be started';
      // Refused before anything ran (auth, funds, invalid, a rate limit): nothing to pay. Unreachable or unknown: it may
      // have started, so the estimate stays. A rate limit or an outage gives the slot back, to be tried again shortly.
      const transient = !known || err.kind === 'unavailable' || err.kind === 'rate';
      if (fill) this.deps.log.warn({ feed: feed.id, error: message }, 'a social feed read that fills in older posts could not be started');
      await repo.finish(
        job,
        { ok: false, error: message, refund: known && err.kind !== 'unavailable', ...(fill ? { quiet: true, fill: { ...feed.fill, failedAt: new Date(this.now()) } } : {}), ...(transient && slot ? { slotAt: feed.lastSlotAt } : {}) },
        new Date(this.now()),
      );
      return { started: false, error: message };
    }
  }

  /** Reads an RSS feed the pass or "fetch now" claimed, and records the outcome. */
  private async readRss(job: Feed, since: Date | null): Promise<void> {
    const { repo } = this.deps;
    try {
      const known = new Set((await repo.posts(job.id)).map((p) => p.postId));
      const read = await readRssFeed(this.deps.rssFetch, job.sourceUrl, { limit: job.config.postsPerFetch, since, isKnown: (id) => known.has(id) });
      const newest = await this.sync(job, read.posts);
      await repo.finish(job, { ok: true, newestPostAt: newest, sourceName: read.sourceName }, new Date(this.now()));
    } catch (err) {
      if (!(err instanceof RssError)) this.deps.log.warn({ err, feed: job.id }, 'RSS feed read failed');
      await repo.finish(job, { ok: false, error: err instanceof RssError ? err.message : 'the feed could not be read' }, new Date(this.now())).catch(() => undefined);
    }
  }

  /**
   * Reads a JSON feed: the document at its address, through the same guarded fetch (public https only, every redirect
   * checked, at most 2 MB), kept as the snapshot the build renders as `{{ website.json_data }}`.
   */
  private async readJson(job: Feed): Promise<void> {
    const { repo } = this.deps;
    let message: string | null = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      let res;
      try {
        res = await this.deps.rssFetch(job.sourceUrl, { timeoutMs: 15_000, maxBytes: JSON_FEED_MAX_BYTES, maxRedirects: 5, headers: { accept: 'application/json', 'user-agent': FEED_USER_AGENT }, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) {
        message = res.reason === 'status' ? `the address answered ${res.status}` : res.reason === 'oversize' ? 'the document is larger than 2 MB' : res.reason === 'blocked' || res.reason === 'redirects' ? 'the address (or where it redirects) is not a public https address' : 'the address could not be reached';
      } else {
        let data: unknown;
        try {
          data = secureJsonParse(Buffer.from(res.bytes).toString('utf8'), undefined, { protoAction: 'remove', constructorAction: 'remove' });
        } catch {
          message = 'the address did not answer with JSON';
        }
        if (message === null && !(await repo.putSnapshot(job.id, JSON.stringify(data), new Date(this.now())))) return; // the feed is gone
      }
    } catch (err) {
      this.deps.log.warn({ err, feed: job.id }, 'JSON feed read failed');
      message = 'the document could not be read';
    }
    await repo.finish(job, message === null ? { ok: true } : { ok: false, error: message }, new Date(this.now())).catch(() => undefined);
  }

  private readonly pending = new Set<Promise<void>>();
  /** The feeds this process is reading in the background now, with the read (a deploy's wait awaits it). */
  private readonly reading = new Map<string, Promise<void>>();

  private track(work: Promise<void>, feedId?: string): void {
    this.pending.add(work);
    if (feedId) this.reading.set(feedId, work);
    void work.finally(() => {
      this.pending.delete(work);
      if (feedId && this.reading.get(feedId) === work) this.reading.delete(feedId);
    });
  }

  /** Waits for the reads running in the background (tests, and a clean shutdown). */
  async settle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  /** The feeds whose read this process is collecting now: a pass and a deploy's wait never process one read twice. */
  private readonly collecting = new Set<string>();

  private async collectOnce(feed: Feed): Promise<void> {
    if (this.collecting.has(feed.id)) return;
    this.collecting.add(feed.id);
    try {
      await this.collect(feed);
    } finally {
      this.collecting.delete(feed.id);
    }
  }

  /**
   * FETCH ON DEPLOY: before a publish or deploy builds the site, fetch every feed of the project that asks for it, and
   * wait — up to `maxWaitMs` — for the posts to be stored, so the build has them. A feed whose read is already under
   * way is waited for, not read twice. Whatever does not finish in time is left to finish on its own: the build goes
   * ahead with the posts there are.
   */
  async refreshForDeploy(projectId: string, maxWaitMs = SOCIAL_DEPLOY_WAIT_MS, pollMs = 5_000): Promise<void> {
    const feeds = (await this.deps.repo.listForProject(projectId)).filter((f) => f.config.fetchOnDeploy);
    const deadline = this.now() + maxWaitMs;
    await Promise.all(
      feeds.map(async (feed) => {
        try {
          if (!feed.job && !(await this.fetchNow(feed)).started) return;
          // A fill under way (older posts) is not waited for: the newest posts are in already.
          const waiting = (f: Feed | null): f is Feed & { job: FeedJob } => f?.job != null && f.job.kind !== 'fill';
          for (;;) {
            const current = await this.deps.repo.getById(feed.id);
            if (!waiting(current)) return;
            if (!isLocalJob(current.job.provider) && current.job.ref) await this.collectOnce(current);
            if (!waiting(await this.deps.repo.getById(feed.id))) return;
            // A read of our own (RSS, the JSON feed) ends when its promise does: wait for exactly that.
            const read = this.reading.get(feed.id);
            if (read) {
              if (this.now() >= deadline) return;
              await settledOrAfter(read, deadline - this.now());
              continue;
            }
            if (this.now() + pollMs > deadline) return;
            await new Promise((r) => setTimeout(r, pollMs));
          }
        } catch (err) {
          this.deps.log.warn({ err, feed: feed.id }, 'a social feed could not be fetched before the deploy');
        }
      }),
    );
  }

  private async collect(feed: Feed): Promise<void> {
    const { repo } = this.deps;
    const job = feed.job;
    if (!job?.ref) return;
    const providerId = job.provider as SocialProviderId;
    const provider = this.deps.providers[providerId];
    const now = this.now();
    // A fill's failure is logged, not shown (the feed's state is the read's before it), and fills wait a while.
    const fail = async (error: string, cost: { costMicros?: number } = {}): Promise<void> => {
      if (job.kind !== 'fill') return repo.finish(feed, { ok: false, error, ...cost }, new Date(this.now()));
      this.deps.log.warn({ feed: feed.id, error }, 'a social feed read that fills in older posts failed');
      const current = (await repo.getById(feed.id)) ?? feed;
      return repo.finish(feed, { ok: false, error, quiet: true, fill: { ...current.fill, failedAt: new Date(this.now()) }, ...cost }, new Date(this.now()));
    };
    if (!provider) return fail('the read’s provider is unknown');
    const raw = await this.deps.providerStore.credentialsFor(providerId, 'social').catch(() => null);
    const request = this.request(feed, { since: job.since, until: job.until });
    if (!raw || !request) return fail(`${provider.label} is no longer set up for social feeds; the read was given up`);
    let outcome;
    try {
      outcome = await provider.collect(provider.parseCredentials(raw), job.ref, request, this.deps.io);
    } catch (err) {
      if (err instanceof SocialProviderError && (err.kind === 'unavailable' || err.kind === 'rate')) {
        if (now - job.startedAt.getTime() > READ_DEADLINE_MS) return fail(err.message);
        return; // asked again on the next pass
      }
      // A refusal, or an answer the platform could not read: asking again would not help.
      if (!(err instanceof SocialProviderError)) this.deps.log.warn({ err, feed: feed.id }, 'a social feed read could not be collected');
      return fail(err instanceof SocialProviderError ? err.message : 'the provider’s answer could not be read');
    }
    if (outcome.state === 'running') {
      if (now - job.startedAt.getTime() > READ_DEADLINE_MS) await fail(`${provider.label} did not finish the read within 30 minutes`);
      return;
    }
    const costMicros = outcome.costUsd !== undefined ? outcome.costUsd * 1_000_000 : undefined;
    const cost = costMicros !== undefined ? { costMicros } : {};
    if (outcome.state === 'failed') return fail(outcome.error, cost);
    if (job.kind === 'fill') {
      let fill: FeedFill | null;
      try {
        fill = await this.syncFill(feed, job, outcome.posts, (at) => provider.earlierEdge(request.channel, at));
      } catch (err) {
        this.deps.log.warn({ err, feed: feed.id }, 'social feed posts could not be stored');
        return fail('the posts could not be stored', cost);
      }
      if (fill === null) return fail('the posts could not be stored', cost);
      return repo.finish(feed, { ok: true, quiet: true, sourceName: outcome.sourceName, fill, ...cost }, new Date(this.now()));
    }
    let newest: Date | null;
    try {
      newest = await this.sync(feed, outcome.posts);
    } catch (err) {
      this.deps.log.warn({ err, feed: feed.id }, 'social feed posts could not be stored');
      return fail('the posts could not be stored', cost);
    }
    // What is left to fill in as stored NOW: settings changed during the read (more posts kept, a new address) count.
    const current = (await repo.getById(feed.id)) ?? feed;
    const read = this.afterRead(current, job, outcome.posts, job.limit ?? request.limit, provider.canFill(request.channel));
    await repo.finish(feed, { ok: true, newestPostAt: newest, sourceName: outcome.sourceName, fill: read.fill, ...cost }, new Date(this.now()));
    try {
      await this.continueWithFill(feed.id, read.spare);
    } catch (err) {
      this.deps.log.warn({ err, feed: feed.id }, 'a social feed read that fills in older posts could not be started');
    }
  }

  /**
   * After a read for the newest posts: what it leaves to fill in, and how many posts it had to spare. One that came
   * back FULL may have skipped posts between the newest held and the oldest it read: that window is remembered. The
   * first read (the latest, whatever their date) that came back short says there is nothing older.
   */
  private afterRead(feed: Feed, job: FeedJob, posts: readonly FetchedPost[], limit: number, canFill: boolean): { fill: FeedFill; spare: number } {
    const since = job.since;
    const read = posts.filter((p) => !p.undated && (!since || p.postedAt > since));
    const oldest = oldestOf(read);
    let fill = feed.fill;
    // A window only a provider that reads older posts can fill is worth remembering.
    if (canFill && since && oldest && read.length >= limit) fill = { ...fill, gaps: [{ after: since, before: oldest, ahead: 0 }, ...fill.gaps].slice(0, FILL_GAPS_MAX) };
    if (!since) fill = { ...fill, olderBefore: oldest, olderAhead: 0, olderDone: read.length < limit, olderRead: 0 };
    return { fill, spare: Math.max(0, limit - read.length) };
  }

  /**
   * What a quiet read's `spare` posts fill in: the newest skipped window first; else, while the feed holds fewer posts
   * than it keeps, the posts older than any read so far (never more than it has room for: retention would delete them
   * at once). Null when there is nothing to fill in.
   */
  async fillPlan(feed: Feed, spare: number): Promise<FillPlan | null> {
    if (spare <= 0) return null;
    const gap = feed.fill.gaps[0];
    if (gap) return { since: gap.after, until: gap.before, limit: spare, ahead: gap.ahead };
    if (feed.fill.olderDone) return null;
    const held = await this.deps.repo.posts(feed.id);
    const room = feed.config.maxPosts - held.length;
    // How far back reads have got since the feed (re)started; a feed from before fills began goes by its oldest post.
    const until = feed.fill.olderBefore ?? held.at(-1)?.postedAt ?? null;
    if (room <= 0 || !until) return null;
    return { since: null, until, limit: Math.min(spare, room), ahead: feed.fill.olderAhead };
  }

  /**
   * Starts the read a quiet read's spare posts fill in: for a feed that fetches on schedule (a paused one reads only
   * when asked), whose provider can read older posts there, and whose last fill did not fail lately.
   */
  private async continueWithFill(feedId: string, spare: number): Promise<void> {
    if (spare <= 0) return;
    const feed = await this.deps.repo.getById(feedId);
    if (!feed || feed.job || !feed.provider || !feed.enabled) return;
    if (feed.fill.failedAt && this.now() - feed.fill.failedAt.getTime() < FILL_RETRY_MS) return;
    const channel = feed.channel;
    if (channel !== 'facebook' && channel !== 'instagram' && channel !== 'linkedin') return;
    if (!this.deps.providers[feed.provider].canFill(channel)) return;
    const plan = await this.fillPlan(feed, spare);
    if (plan) await this.start(feed, null, plan);
  }

  // ---- Into the dataset ----

  /**
   * Stores the posts the feed does not hold yet (of the kinds it keeps, the newest `maxPosts` at most), then drops
   * what is past the limit. Returns the newest post date seen — of every post read, kept or not, so the next read
   * does not pay for the same ones again.
   */
  async sync(feed: Feed, posts: readonly FetchedPost[]): Promise<Date | null> {
    const { repo } = this.deps;
    const channel = feed.channel;
    if (!isPostChannel(channel)) return feed.newestPostAt;
    const ctx = await this.deps.ctxFor(feed.projectId);
    // A project gone (or in the recycle bin) stores nothing — and moves nothing on, so a restore fetches them again.
    if (!ctx) return feed.newestPostAt;
    const held = new Set((await repo.posts(feed.id)).map((p) => p.postId));
    const fresh = posts
      .filter((p) => !held.has(p.id) && (!feed.newestPostAt || p.postedAt > feed.newestPostAt))
      .filter((p) => feed.config.postTypes.includes(classifyPost(p)))
      .sort(byNewest)
      .slice(0, feed.config.maxPosts);
    const failedFrom = await this.store(feed, ctx, fresh);
    // The newest post seen — of every post read, kept or not, so the next read does not pay for the same ones — but
    // never past one that could not be stored: the next read asks for it again.
    let newest = feed.newestPostAt;
    for (const p of posts) {
      if (p.undated || (failedFrom !== null && p.postedAt.getTime() >= failedFrom)) continue;
      if (!newest || p.postedAt > newest) newest = p.postedAt;
    }
    return newest;
  }

  /**
   * Stores what a fill read found inside its window (the kinds kept, not held yet, newest first) and moves the window
   * on. A read that came back SHORT (fewer posts than it asked for) has read all there is: a skipped window closes, the
   * read for older posts is done. So does a skipped window that brought back a post from before it. Otherwise the
   * window ends at the oldest post read in it — or, when the read came back full of posts from its newer edge on and
   * none inside (a provider's window can be coarser than the one asked for, and bring back posts it cannot leave out),
   * it stays, and the next read asks for those it does not hold on top (`ahead`) — while that number grows, up to
   * `OLDER_READ_FACTOR` times the posts kept; otherwise it steps past that edge's second, minute or day (`edge`),
   * giving up the rest of it. A window that moves on keeps count of them the same way. The read for older posts
   * also ends once it has read `OLDER_READ_FACTOR` times the posts kept: a feed that keeps few kinds would otherwise pay
   * its way through a page's whole history. Null when a post could not be stored (the fill failed; the window stays, to
   * be read again).
   */
  private async syncFill(feed: Feed, job: FeedJob, posts: readonly FetchedPost[], edge: (at: Date) => Date): Promise<FeedFill | null> {
    const current = (await this.deps.repo.getById(feed.id)) ?? feed;
    const after = job.since;
    const before = job.until;
    if (!before || !isPostChannel(feed.channel)) return current.fill;
    const ctx = await this.deps.ctxFor(feed.projectId);
    if (!ctx) return current.fill;
    const rows = await this.deps.repo.posts(feed.id);
    const held = new Set(rows.map((p) => p.postId));
    const inRange = posts.filter((p) => !p.undated && (!after || p.postedAt > after) && p.postedAt < before);
    const wanted = inRange.filter((p) => !held.has(p.id) && current.config.postTypes.includes(classifyPost(p))).sort(byNewest);
    // Older posts only as many as there is room for; a skipped window's are newer than some held, and push those out.
    const fresh = after ? wanted : wanted.slice(0, Math.max(0, current.config.maxPosts - rows.length));
    if ((await this.store(current, ctx, fresh)) !== null) return null;
    const short = posts.length < (job.limit ?? posts.length + 1);
    // Newest first, a post from before a skipped window means every one inside it came back: it is read through. (A
    // LinkedIn profile's window follows its activity: a repost of an older post ends it too, rather than leaving a
    // window to be read again every quiet day.)
    const through = short || (after !== null && posts.some((p) => !p.undated && p.postedAt <= after));
    // The posts from `at` on that the feed does not hold (kinds it does not keep): where a window's read brought back
    // posts from past its end, the next read gets those back first, and asks for them on top (`ahead`).
    const kept = new Set(fresh.map((p) => p.id));
    const unheldFrom = (at: Date): number => posts.filter((p) => !p.undated && p.postedAt >= at && !held.has(p.id) && !kept.has(p.id)).length;
    const coarse = posts.some((p) => !p.undated && p.postedAt >= before);
    const was = after ? (current.fill.gaps.find((g) => g.after.getTime() === after.getTime() && g.before.getTime() === before.getTime())?.ahead ?? 0) : current.fill.olderAhead;
    const cap = OLDER_READ_FACTOR * current.config.maxPosts;
    let next: Date | null;
    let ahead = 0;
    if (inRange.length > 0) {
      // Posts left out for want of room are not gone past: more kept later, they are read again.
      next = fresh.length < wanted.length ? oldestOf(fresh) : oldestOf(inRange);
      if (coarse && next) ahead = Math.min(unheldFrom(next), cap);
    } else if (through) {
      next = null;
    } else {
      // Crowded out: asked again with more on top while that grows; else past `before`'s second, minute or day.
      const crowd = unheldFrom(before);
      ahead = crowd > was && crowd <= cap ? crowd : 0;
      next = ahead > 0 ? before : edge(before);
    }
    const fill = { ...current.fill, failedAt: null };
    if (after) {
      const gaps = fill.gaps
        .map((g) => (g.after.getTime() !== after.getTime() || g.before.getTime() !== before.getTime() ? g : !through && next && next > after ? { after, before: next, ahead } : null))
        .filter((g): g is FillGap => g !== null);
      return { ...fill, gaps };
    }
    // Every post the read paid for counts, inside the window or not.
    const olderRead = fill.olderRead + posts.length;
    return { ...fill, olderBefore: next ?? fill.olderBefore, olderAhead: ahead, olderRead, olderDone: through || next === null || olderRead >= cap };
  }

  /**
   * Stores posts as dataset entries with their media, then drops what is past the feed's limit. Returns the date of
   * the oldest post that could not be stored (ms), or null when all were.
   */
  private async store(feed: Feed, ctx: ProjectContext, fresh: readonly FetchedPost[]): Promise<number | null> {
    const { repo, content } = this.deps;
    const channel = feed.channel;
    if (!isPostChannel(channel)) return null;
    await content.ensureDataset(ctx, channel);
    const dataset = SOCIAL_CHANNEL_DATASETS[channel];
    let failedFrom: number | null = null;
    for (const post of fresh) {
      const mediaIds: string[] = [];
      try {
        const entryId = entryIdFor(post.id);
        // An entry already there (the index lost track of it) is ADOPTED, never written over: it may have been edited.
        if (!(await content.hasEntry(ctx, dataset, entryId))) {
          const values = await this.entryValues(ctx, feed, post, mediaIds);
          await content.createEntry(ctx, dataset, entryId, values, orderFor(post.postedAt));
        }
        await repo.addPost({ feedId: feed.id, postId: post.id, entryId, postedAt: post.postedAt, mediaIds });
      } catch (err) {
        this.deps.log.warn({ err, feed: feed.id }, 'a social post could not be stored');
        if (mediaIds.length > 0 && this.deps.media) await this.deps.media.deleteMedia(ctx, mediaIds).catch(() => undefined);
        failedFrom = failedFrom === null ? post.postedAt.getTime() : Math.min(failedFrom, post.postedAt.getTime());
      }
    }
    await this.enforceRetention(feed, ctx);
    return failedFrom;
  }

  /** The entry for a post, its images and videos downloaded (their ids pushed to `mediaIds` as they land). */
  private async entryValues(ctx: ProjectContext, feed: Feed, post: FetchedPost, mediaIds: string[]): Promise<Record<string, unknown>> {
    const folder = `social/${feed.channel}`;
    const fallbackAlt = (post.title ?? post.text).replace(/\s+/g, ' ').trim().slice(0, 120) || `${DATA_FEED_LABELS[feed.channel]} post`;
    const image = async (url: string | null, alt: string): Promise<{ id: string; url: string; width: number | null; height: number | null } | null> => {
      if (!url || !this.deps.media) return null;
      const full = fullSizeImageUrl(url);
      const got = (await this.deps.media.importMedia(ctx, full, { folder, alt, kind: 'image' })) ?? (full !== url ? await this.deps.media.importMedia(ctx, url, { folder, alt, kind: 'image' }) : null);
      if (got) mediaIds.push(got.id);
      return got;
    };
    const items: SocialFeedMedia[] = [];
    for (const m of post.media) {
      const alt = m.alt || fallbackAlt;
      if (m.type === 'video') {
        const poster = await image(m.posterUrl, alt);
        const video = this.deps.media ? await this.deps.media.importMedia(ctx, m.url, { folder, alt, kind: 'video' }) : null;
        if (video) {
          mediaIds.push(video.id);
          items.push({ type: 'video', src: video.url, poster: poster?.url ?? null, width: video.width ?? m.width ?? poster?.width ?? null, height: video.height ?? m.height ?? poster?.height ?? null, alt });
        } else if (poster) {
          // The file could not be had (a streaming playlist, too large): the still stands in, and the post's link plays it.
          items.push({ type: 'image', src: poster.url, poster: null, width: poster.width, height: poster.height, alt });
        }
        continue;
      }
      const img = await image(m.url, alt);
      if (img) items.push({ type: 'image', src: img.url, poster: null, width: img.width ?? m.width, height: img.height ?? m.height, alt });
    }
    const linkImage = post.link ? await image(post.link.imageUrl, post.link.title ?? fallbackAlt) : null;
    const cover = items.find((m) => m.type === 'image')?.src ?? items.find((m) => m.type === 'video')?.poster ?? linkImage?.url ?? '';
    const type = classifyPost({ media: items.map((m) => ({ type: m.type, url: m.src, posterUrl: m.poster, width: m.width, height: m.height, alt: m.alt })), link: post.link, shared: post.shared });
    return {
      label: postLabel(post, type),
      post_id: post.id,
      type,
      url: post.url,
      posted_at: toDatasetDateTime(post.postedAt),
      title: post.title ?? '',
      text: post.text,
      image: cover,
      media: items.map((m) => ({ type: m.type, src: m.src, poster: m.poster ?? '', width: m.width ?? 0, height: m.height ?? 0, alt: m.alt })),
      ...(post.link ? { link: { url: post.link.url, title: post.link.title ?? '', description: post.link.description ?? '', image: linkImage?.url ?? '' } } : {}),
      ...(post.shared ? { shared: { author: post.shared.author ?? '', url: post.shared.url ?? '', text: post.shared.text } } : {}),
    };
  }

  /** Deletes the posts past the feed's limit (oldest first), with the images and videos the feed downloaded for them. */
  async enforceRetention(feed: Feed, ctx?: ProjectContext | null): Promise<number> {
    const { repo, content } = this.deps;
    const rows = await repo.posts(feed.id);
    const excess = rows.slice(feed.config.maxPosts);
    if (excess.length === 0) return 0;
    const channel = feed.channel;
    if (!isPostChannel(channel)) return 0;
    const c = ctx ?? (await this.deps.ctxFor(feed.projectId));
    if (!c) return 0;
    const dataset = SOCIAL_CHANNEL_DATASETS[channel];
    // A row whose entry could not be removed stays tracked, to be tried again; a missing entry is gone already.
    const removed: typeof excess = [];
    for (const row of excess) {
      try {
        await content.removeEntry(c, dataset, row.entryId);
        removed.push(row);
      } catch (err) {
        if (err instanceof NotFoundError) removed.push(row);
        else this.deps.log.warn({ err, feed: feed.id }, 'an old social post could not be removed');
      }
    }
    const media = removed.flatMap((r) => r.mediaIds);
    if (media.length > 0 && this.deps.media) await this.deps.media.deleteMedia(c, media);
    await repo.removePosts(feed.id, removed.map((r) => r.postId));
    return removed.length;
  }

  /** Removes a feed; with `withPosts`, its dataset and the media it downloaded too. */
  async removeFeed(feed: Feed, withPosts: boolean): Promise<void> {
    const { repo, content } = this.deps;
    if (withPosts) {
      const ctx = await this.deps.ctxFor(feed.projectId);
      if (ctx) {
        const media = (await repo.posts(feed.id)).flatMap((r) => r.mediaIds);
        if (isPostChannel(feed.channel)) await content.removeDataset(ctx, SOCIAL_CHANNEL_DATASETS[feed.channel]).catch(() => undefined);
        if (media.length > 0 && this.deps.media) await this.deps.media.deleteMedia(ctx, media);
      }
    }
    await repo.remove(feed.id);
  }

  // ---- Views ----

  async view(feed: Feed, opts: { staff: boolean; endpointBase: string | null }): Promise<SocialFeedView> {
    const { repo } = this.deps;
    const now = this.now();
    const next = feed.enabled ? (feed.job ? null : isDue(now, feed.config, feed.lastSlotAt?.getTime() ?? null)) : null;
    return {
      id: feed.id,
      channel: feed.channel,
      sourceUrl: opts.staff ? feed.sourceUrl : publicSourceUrl(feed.channel, feed.sourceUrl),
      provider: feed.provider,
      enabled: feed.enabled,
      hours: feed.config.hours,
      days: feed.config.days,
      weekday: feed.config.weekday,
      timeZone: feed.config.timeZone,
      fetchOnDeploy: feed.config.fetchOnDeploy,
      postsPerFetch: feed.config.postsPerFetch,
      maxPosts: feed.config.maxPosts,
      postTypes: feed.config.postTypes,
      dataset: isPostChannel(feed.channel) ? SOCIAL_CHANNEL_DATASETS[feed.channel] : null,
      endpointUrl: opts.endpointBase !== null && isPostChannel(feed.channel) ? `${opts.endpointBase}/feeds/${feed.id}.json` : null,
      state: {
        lastFetchAt: feed.lastFetchAt?.toISOString() ?? null,
        lastSuccessAt: feed.lastSuccessAt?.toISOString() ?? null,
        nextFetchAt: next ? new Date(next.due ? now : next.next).toISOString() : null,
        running: feed.job !== null,
        posts: await repo.countPosts(feed.id),
        ...(feed.channel === 'json' ? { snapshotBytes: await repo.snapshotBytes(feed.id) } : {}),
        newestPostAt: feed.newestPostAt?.toISOString() ?? null,
        // Clients see THAT the last fetch failed; why (a provider's words, its balance, the budget) is for staff.
        lastError: feed.lastError ? { message: opts.staff ? feed.lastError.message : 'the last fetch did not succeed', at: feed.lastError.at.toISOString() } : null,
      },
      ...(opts.staff ? { spentThisMonthUsd: (await repo.spentMicrosInMonth(new Date(now), feed.id)) / 1_000_000 } : {}),
    };
  }

  /**
   * The public JSON: the dataset's published posts (as edited on the site), newest first, at most the feed's limit,
   * with every media address pointing at the feed's own media route under `mediaBase`.
   */
  async publicFeed(feed: Feed & { channel: SocialChannel }, mediaBase: string): Promise<SocialFeedPublic> {
    const ctx = await this.deps.ctxFor(feed.projectId);
    const entries = ctx ? await this.deps.content.listEntries(ctx, SOCIAL_CHANNEL_DATASETS[feed.channel]) : [];
    // Only the feed's own downloads: an address an editor typed into an entry is not served through the public JSON.
    const rewrite = (u: unknown): string | null => {
      if (typeof u !== 'string' || !u) return null;
      const m = /^\/media\/[^/]+\/([A-Za-z0-9]+-[A-Za-z0-9._-]+)(?:\?[^#]*)?$/.exec(u);
      return m ? `${mediaBase}/${m[1]}` : null;
    };
    const mediaOf = (raw: unknown): SocialFeedMedia | null => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as Record<string, unknown>;
      const src = rewrite(r.src);
      if (!src) return null;
      const n = (v: unknown): number | null => (typeof v === 'number' && v > 0 ? v : null);
      return { type: r.type === 'video' ? 'video' : 'image', src, poster: rewrite(r.poster), width: n(r.width), height: n(r.height), alt: typeof r.alt === 'string' ? r.alt : '' };
    };
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    const posts: SocialFeedPost[] = [];
    for (const e of entries) {
      const iso = datasetDateTimeIso(e.posted_at);
      if (!iso || !str(e.post_id)) continue;
      const postedAt = new Date(iso);
      const media = (Array.isArray(e.media) ? e.media : []).map(mediaOf).filter((m): m is SocialFeedMedia => m !== null);
      const link = e.link && typeof e.link === 'object' ? (e.link as Record<string, unknown>) : null;
      const shared = e.shared && typeof e.shared === 'object' ? (e.shared as Record<string, unknown>) : null;
      const linkImage = link ? rewrite(link.image) : null;
      const cover = rewrite(e.image);
      posts.push({
        id: str(e.post_id),
        type: (['text', 'image', 'video', 'link', 'share'] as const).find((t) => t === e.type) ?? 'text',
        url: str(e.url),
        postedAt: postedAt.toISOString(),
        title: str(e.title).slice(0, 500) || null,
        text: str(e.text).slice(0, PUBLIC_TEXT_MAX),
        image: cover ? { type: 'image', src: cover, poster: null, width: null, height: null, alt: media[0]?.alt ?? str(e.title) } : null,
        media,
        link: link && str(link.url) ? { url: str(link.url), title: str(link.title) || null, description: str(link.description) || null, image: linkImage ? { type: 'image', src: linkImage, poster: null, width: null, height: null, alt: str(link.title) } : null } : null,
        shared: shared && (str(shared.text) || str(shared.url)) ? { author: str(shared.author) || null, url: str(shared.url) || null, text: str(shared.text).slice(0, PUBLIC_TEXT_MAX) } : null,
      });
    }
    posts.sort((a, b) => b.postedAt.localeCompare(a.postedAt));
    return {
      channel: feed.channel,
      source: { url: publicSourceUrl(feed.channel, feed.sourceUrl), name: feed.sourceName },
      fetchedAt: feed.lastSuccessAt?.toISOString() ?? null,
      posts: posts.slice(0, feed.config.maxPosts),
    };
  }

  /** Whether `provider` reads this channel (every social provider reads every network; RSS needs none). */
  static providerFits(channel: SocialChannel, provider: SocialProviderId | null): boolean {
    return channelNeedsProvider(channel) ? provider !== null : provider === null;
  }
}

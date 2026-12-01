import { and, count, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import {
  SOCIAL_DEFAULTS,
  SOCIAL_POST_TYPES,
  DataFeedChannelSchema,
  SocialPostTypeSchema,
  SocialProviderIdSchema,
  type DataFeedChannel,
  type SocialPostType,
  type SocialProviderId,
  type SocialScheduleDays,
} from '@sitewright/schema';
import type { Database } from '../db/client.js';
import { dataFeedSnapshots, socialCharges, socialFeedPosts, socialFeeds, socialFeedsConfig } from '../db/schema.js';
import { newId } from '../id.js';

/** The social feeds' monthly budget when an admin has set none. */
export const DEFAULT_SOCIAL_BUDGET_MICROS = 5_000_000;
const CONFIG_ID = 'instance';

export interface FeedConfig {
  hours: number[];
  /** Every day (1), every other day (2), once a week (7, on `weekday`). */
  days: SocialScheduleDays;
  weekday: number;
  timeZone: string;
  /** Fetch before every publish and deploy. */
  fetchOnDeploy: boolean;
  postsPerFetch: number;
  maxPosts: number;
  postTypes: SocialPostType[];
}

/**
 * A window a read may have skipped: posts after `after` and before `before`; `ahead`, how many posts from `before` on
 * crowded its last read (they come back first: the next asks for them on top).
 */
export interface FillGap {
  after: Date;
  before: Date;
  ahead: number;
}

/**
 * What a quiet read's spare posts fill in (see `SocialFeedService`): the windows a full read may have skipped, newest
 * first; how far back the read for older posts has got (`olderBefore`), how many posts crowded its last read
 * (`olderAhead`, as a gap's `ahead`), how many posts it has read (`olderRead`) and whether it is done (`olderDone`);
 * when a fill last failed (`failedAt`: the next waits a while).
 */
export interface FeedFill {
  gaps: FillGap[];
  olderBefore: Date | null;
  olderAhead: number;
  olderDone: boolean;
  olderRead: number;
  failedAt: Date | null;
}

/** The most skipped windows a feed remembers: past that, the oldest is given up. */
export const FILL_GAPS_MAX = 5;

export const EMPTY_FILL: FeedFill = { gaps: [], olderBefore: null, olderAhead: 0, olderDone: false, olderRead: 0, failedAt: null };

export type FeedJobKind = 'new' | 'full' | 'fill';

export interface Feed {
  id: string;
  projectId: string;
  channel: DataFeedChannel;
  sourceUrl: string;
  provider: SocialProviderId | null;
  enabled: boolean;
  config: FeedConfig;
  sourceName: string | null;
  lastFetchAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: { message: string; at: Date } | null;
  newestPostAt: Date | null;
  lastSlotAt: Date | null;
  fill: FeedFill;
  job: { provider: string; ref: string | null; kind: FeedJobKind; since: Date | null; until: Date | null; limit: number | null; startedAt: Date; chargeId: string | null } | null;
  createdAt: Date;
}

export interface FeedPostRow {
  feedId: string;
  postId: string;
  entryId: string;
  postedAt: Date;
  mediaIds: string[];
}

type FeedRow = typeof socialFeeds.$inferSelect;

/** A stored config, read leniently: an unknown value takes the default rather than failing the feed. */
function configOf(raw: unknown): FeedConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const hours = Array.isArray(c.hours) ? c.hours.filter((h): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 23) : [];
  const types = Array.isArray(c.postTypes) ? c.postTypes.filter((t) => SocialPostTypeSchema.safeParse(t).success) as SocialPostType[] : [];
  return {
    hours: hours.length > 0 ? hours : [...SOCIAL_DEFAULTS.hours],
    days: c.days === 2 || c.days === 7 ? c.days : 1,
    weekday: typeof c.weekday === 'number' && Number.isInteger(c.weekday) && c.weekday >= 0 && c.weekday <= 6 ? c.weekday : SOCIAL_DEFAULTS.weekday,
    timeZone: typeof c.timeZone === 'string' && c.timeZone ? c.timeZone : SOCIAL_DEFAULTS.timeZone,
    fetchOnDeploy: c.fetchOnDeploy === true,
    postsPerFetch: typeof c.postsPerFetch === 'number' ? c.postsPerFetch : SOCIAL_DEFAULTS.postsPerFetch,
    maxPosts: typeof c.maxPosts === 'number' ? c.maxPosts : SOCIAL_DEFAULTS.maxPosts,
    postTypes: types.length > 0 ? types : [...SOCIAL_POST_TYPES],
  };
}

/** A stored fill state, read leniently: anything unreadable starts over empty. */
function fillOf(raw: unknown): FeedFill {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const ms = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
  const gaps = (Array.isArray(f.gaps) ? f.gaps : [])
    .map((g): FillGap | null => {
      const raw = (g ?? {}) as Record<string, unknown>;
      const after = ms(raw.after);
      const before = ms(raw.before);
      return after !== null && before !== null && before > after ? { after: new Date(after), before: new Date(before), ahead: count(raw.ahead) } : null;
    })
    .filter((g): g is FillGap => g !== null)
    .slice(0, FILL_GAPS_MAX);
  const olderBefore = ms(f.olderBefore);
  const failedAt = ms(f.failedAt);
  return {
    gaps,
    olderBefore: olderBefore === null ? null : new Date(olderBefore),
    olderAhead: count(f.olderAhead),
    olderDone: f.olderDone === true,
    olderRead: count(f.olderRead),
    failedAt: failedAt === null ? null : new Date(failedAt),
  };
}

/** The fill state as stored: NULL when there is nothing to remember. */
function fillRow(fill: FeedFill): FeedRow['fill'] {
  if (fill.gaps.length === 0 && fill.olderBefore === null && fill.olderAhead === 0 && !fill.olderDone && fill.olderRead === 0 && fill.failedAt === null) return null;
  return {
    gaps: fill.gaps.slice(0, FILL_GAPS_MAX).map((g) => ({ after: g.after.getTime(), before: g.before.getTime(), ...(g.ahead > 0 ? { ahead: g.ahead } : {}) })),
    olderBefore: fill.olderBefore?.getTime() ?? null,
    ...(fill.olderAhead > 0 ? { olderAhead: fill.olderAhead } : {}),
    olderDone: fill.olderDone,
    olderRead: fill.olderRead,
    failedAt: fill.failedAt?.getTime() ?? null,
  };
}

function feedOf(r: FeedRow): Feed {
  const provider = SocialProviderIdSchema.safeParse(r.provider);
  return {
    id: r.id,
    projectId: r.projectId,
    channel: DataFeedChannelSchema.parse(r.channel),
    sourceUrl: r.sourceUrl,
    provider: provider.success ? provider.data : null,
    enabled: r.enabled,
    config: configOf(r.config),
    sourceName: r.sourceName,
    lastFetchAt: r.lastFetchAt,
    lastSuccessAt: r.lastSuccessAt,
    lastError: r.lastError && r.lastErrorAt ? { message: r.lastError, at: r.lastErrorAt } : null,
    newestPostAt: r.newestPostAt,
    lastSlotAt: r.lastSlotAt,
    fill: fillOf(r.fill),
    job:
      r.jobStartedAt && r.jobProvider && r.jobKind
        ? { provider: r.jobProvider, ref: r.jobRef, kind: r.jobKind, since: r.jobSince, until: r.jobUntil, limit: r.jobLimit, startedAt: r.jobStartedAt, chargeId: r.jobChargeId }
        : null,
    createdAt: r.createdAt,
  };
}

const month = (d: Date): string => d.toISOString().slice(0, 7);

export class SocialFeedRepository {
  constructor(private readonly db: Database) {}

  // ---- Feeds ----

  async listForProject(projectId: string): Promise<Feed[]> {
    const rows = await this.db.select().from(socialFeeds).where(eq(socialFeeds.projectId, projectId));
    return rows.map(feedOf).sort((a, b) => DataFeedChannelSchema.options.indexOf(a.channel) - DataFeedChannelSchema.options.indexOf(b.channel));
  }

  async get(projectId: string, channel: DataFeedChannel): Promise<Feed | null> {
    const [row] = await this.db.select().from(socialFeeds).where(and(eq(socialFeeds.projectId, projectId), eq(socialFeeds.channel, channel)));
    return row ? feedOf(row) : null;
  }

  async getById(id: string): Promise<Feed | null> {
    const [row] = await this.db.select().from(socialFeeds).where(eq(socialFeeds.id, id));
    return row ? feedOf(row) : null;
  }

  /** Every enabled feed, and every feed with a read under way (it is collected even when switched off since). */
  async active(): Promise<Feed[]> {
    const rows = await this.db.select().from(socialFeeds).where(or(eq(socialFeeds.enabled, true), isNotNull(socialFeeds.jobStartedAt)));
    return rows.map(feedOf);
  }

  async create(input: { projectId: string; channel: DataFeedChannel; sourceUrl: string; provider: SocialProviderId | null; enabled: boolean; config: FeedConfig }): Promise<Feed> {
    const now = new Date();
    // 24 random characters: the id is the public endpoint's only key, so it must not be guessable.
    const id = `${newId()}${newId()}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
    await this.db.insert(socialFeeds).values({ id, ...input, createdAt: now, updatedAt: now });
    return (await this.getById(id))!;
  }

  /**
   * Changes a feed's settings. `resetSource` starts it over (a new page or account, or kinds of post wanted that were
   * not before); `resetOlder` lets the read for older posts go on again (more posts kept than before).
   */
  async update(id: string, patch: Partial<{ sourceUrl: string; provider: SocialProviderId | null; enabled: boolean; config: FeedConfig; resetSource: boolean; resetOlder: boolean }>): Promise<void> {
    const { resetSource, resetOlder, ...set } = patch;
    let fill: FeedRow['fill'] | undefined;
    if (resetSource) fill = null;
    else if (resetOlder) {
      // From the oldest post held: retention may have deleted posts newer than where the read for older ones had got.
      const current = await this.getById(id);
      if (current) fill = fillRow({ ...current.fill, olderBefore: null, olderAhead: 0, olderDone: false, olderRead: 0 });
    }
    await this.db
      .update(socialFeeds)
      .set({
        ...set,
        // A new page or account starts over: its posts are not the old one's, and its first read takes the latest.
        ...(resetSource ? { newestPostAt: null, lastSlotAt: null, sourceName: null, lastError: null, lastErrorAt: null } : {}),
        ...(fill !== undefined ? { fill } : {}),
        updatedAt: new Date(),
      })
      .where(eq(socialFeeds.id, id));
  }

  /**
   * Sets where a feed's reads had got (a feed brought in by an import or a duplicate): its source's name, its newest
   * post and when its posts were fetched — and, for one that came without its address, why it needs one.
   */
  async restore(id: string, state: { sourceName: string | null; newestPostAt: Date | null; lastSuccessAt: Date | null; lastSlotAt: Date | null; lastError?: string }): Promise<void> {
    await this.db
      .update(socialFeeds)
      .set({
        sourceName: state.sourceName,
        newestPostAt: state.newestPostAt,
        lastSuccessAt: state.lastSuccessAt,
        lastSlotAt: state.lastSlotAt,
        ...(state.lastError ? { lastError: state.lastError.slice(0, 500), lastErrorAt: new Date() } : {}),
      })
      .where(eq(socialFeeds.id, id));
  }

  async remove(id: string): Promise<void> {
    await this.db.batch([
      this.db.delete(socialFeedPosts).where(eq(socialFeedPosts.feedId, id)),
      this.db.delete(dataFeedSnapshots).where(eq(dataFeedSnapshots.feedId, id)),
      this.db.delete(socialFeeds).where(eq(socialFeeds.id, id)),
    ]);
  }

  // ---- The JSON feed's document ----

  async getSnapshot(feedId: string): Promise<{ data: unknown; bytes: number; fetchedAt: Date } | null> {
    const [row] = await this.db.select().from(dataFeedSnapshots).where(eq(dataFeedSnapshots.feedId, feedId));
    if (!row) return null;
    try {
      return { data: JSON.parse(row.data) as unknown, bytes: row.bytes, fetchedAt: row.fetchedAt };
    } catch {
      return null;
    }
  }

  async snapshotBytes(feedId: string): Promise<number | null> {
    const [row] = await this.db.select({ bytes: dataFeedSnapshots.bytes }).from(dataFeedSnapshots).where(eq(dataFeedSnapshots.feedId, feedId));
    return row?.bytes ?? null;
  }

  /** Stores the document, only while the feed still exists (a read can end after its feed or project is gone). */
  async putSnapshot(feedId: string, text: string, at = new Date()): Promise<boolean> {
    const bytes = Buffer.byteLength(text, 'utf8');
    const res = await this.db.run(sql`
      INSERT INTO data_feed_snapshots (feed_id, data, bytes, fetched_at)
      SELECT ${feedId}, ${text}, ${bytes}, ${at.getTime()}
      WHERE EXISTS (SELECT 1 FROM social_feeds WHERE id = ${feedId})
      ON CONFLICT (feed_id) DO UPDATE SET data = excluded.data, bytes = excluded.bytes, fetched_at = excluded.fetched_at`);
    return res.rowsAffected === 1;
  }

  async deleteSnapshot(feedId: string): Promise<void> {
    await this.db.delete(dataFeedSnapshots).where(eq(dataFeedSnapshots.feedId, feedId));
  }

  /**
   * A project's JSON feed and when its document was fetched — one small indexed read, so the per-keystroke preview can
   * tell whether the copy it holds is current without reading the document. null: no JSON feed.
   */
  async jsonSnapshotStamp(projectId: string): Promise<{ feedId: string; fetchedAt: number | null } | null> {
    const [row] = await this.db
      .select({ feedId: socialFeeds.id, fetchedAt: dataFeedSnapshots.fetchedAt })
      .from(socialFeeds)
      .leftJoin(dataFeedSnapshots, eq(dataFeedSnapshots.feedId, socialFeeds.id))
      .where(and(eq(socialFeeds.projectId, projectId), eq(socialFeeds.channel, 'json')));
    return row ? { feedId: row.feedId, fetchedAt: row.fetchedAt ? row.fetchedAt.getTime() : null } : null;
  }

  async countUsing(provider: string): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(socialFeeds).where(eq(socialFeeds.provider, provider));
    return row?.n ?? 0;
  }

  async countAll(): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(socialFeeds);
    return row?.n ?? 0;
  }

  // ---- Reads (jobs) ----

  /**
   * Claims the feed for a read: succeeds only when none is under way, so two passes (or a pass and "fetch now")
   * cannot both send one. ★ MONEY: a paid read books its estimate FIRST, in ONE statement that inserts it only while
   * the month's spending plus it stays within `budgetMicros` — two fetches at once cannot both slip under the budget
   * (SQLite runs a statement whole; a read-then-write would let both read the same total). Answers the charge id
   * ('' for a free read), `null` when a read is already under way, or `'budget'` when the budget is spent.
   */
  async claim(
    feed: Feed,
    job: { provider: string; kind: FeedJobKind; since: Date | null; until?: Date | null; limit?: number | null; estimateMicros: number; budgetMicros?: number; slotAt?: Date | null },
    now = new Date(),
  ): Promise<string | null | 'budget'> {
    let chargeId: string | null = null;
    if (job.estimateMicros > 0) {
      chargeId = newId();
      const m = month(now);
      const res = await this.db.run(sql`
        INSERT INTO social_charges (id, feed_id, project_id, provider, month, cost_micros, settled, created_at)
        SELECT ${chargeId}, ${feed.id}, ${feed.projectId}, ${job.provider}, ${m}, ${job.estimateMicros}, 0, ${now.getTime()}
        WHERE (SELECT coalesce(sum(cost_micros), 0) FROM social_charges WHERE month = ${m}) + ${job.estimateMicros} <= ${job.budgetMicros ?? Number.MAX_SAFE_INTEGER}`);
      if (res.rowsAffected !== 1) return 'budget';
    }
    const res = await this.db
      .update(socialFeeds)
      .set({ jobProvider: job.provider, jobRef: null, jobKind: job.kind, jobSince: job.since, jobUntil: job.until ?? null, jobLimit: job.limit ?? null, jobStartedAt: now, jobChargeId: chargeId, ...(job.slotAt ? { lastSlotAt: job.slotAt } : {}) })
      .where(and(eq(socialFeeds.id, feed.id), isNull(socialFeeds.jobStartedAt)));
    if (res.rowsAffected !== 1) {
      // Someone else holds the feed: the estimate booked a moment ago was for nothing.
      if (chargeId) await this.db.delete(socialCharges).where(eq(socialCharges.id, chargeId));
      return null;
    }
    return chargeId ?? '';
  }

  async setJobRef(feedId: string, ref: string): Promise<void> {
    await this.db.update(socialFeeds).set({ jobRef: ref }).where(eq(socialFeeds.id, feedId));
  }

  /**
   * Ends the read: the job is cleared and the outcome recorded. `costMicros` (when known) replaces the estimate;
   * `refund` deletes it (the provider refused before anything ran). `quiet` (a read that fills in older posts) leaves
   * the feed's last fetch, success and error as they were.
   */
  async finish(
    feed: Feed,
    outcome: {
      ok: boolean;
      error?: string;
      newestPostAt?: Date | null;
      sourceName?: string | null;
      slotAt?: Date | null;
      costMicros?: number;
      refund?: boolean;
      /** What is left to fill in, as the read leaves it. */
      fill?: FeedFill;
      quiet?: boolean;
    },
    now = new Date(),
  ): Promise<void> {
    const chargeId = feed.job?.chargeId;
    if (chargeId) {
      if (outcome.refund) await this.db.delete(socialCharges).where(eq(socialCharges.id, chargeId));
      else if (outcome.costMicros !== undefined) {
        await this.db.update(socialCharges).set({ costMicros: Math.max(0, Math.round(outcome.costMicros)), settled: true }).where(eq(socialCharges.id, chargeId));
      }
    }
    await this.db
      .update(socialFeeds)
      .set({
        jobProvider: null,
        jobRef: null,
        jobKind: null,
        jobSince: null,
        jobUntil: null,
        jobLimit: null,
        jobStartedAt: null,
        jobChargeId: null,
        ...(outcome.quiet
          ? {}
          : {
              lastFetchAt: now,
              ...(outcome.ok ? { lastSuccessAt: now, lastError: null, lastErrorAt: null } : { lastError: (outcome.error ?? 'the read failed').slice(0, 500), lastErrorAt: now }),
            }),
        ...(outcome.newestPostAt !== undefined ? { newestPostAt: outcome.newestPostAt } : {}),
        ...(outcome.sourceName ? { sourceName: outcome.sourceName } : {}),
        ...(outcome.slotAt !== undefined ? { lastSlotAt: outcome.slotAt } : {}),
        ...(outcome.fill !== undefined ? { fill: fillRow(outcome.fill) } : {}),
      })
      .where(eq(socialFeeds.id, feed.id));
  }

  /** Records a refusal without a read (no credentials, no budget), and serves the slot so it is not retried at once. */
  async refuse(feed: Feed, error: string, slotAt: Date | null, now = new Date()): Promise<void> {
    await this.db
      .update(socialFeeds)
      .set({ lastFetchAt: now, lastError: error.slice(0, 500), lastErrorAt: now, ...(slotAt ? { lastSlotAt: slotAt } : {}) })
      .where(eq(socialFeeds.id, feed.id));
  }

  // ---- Posts ----

  async posts(feedId: string): Promise<FeedPostRow[]> {
    const rows = await this.db.select().from(socialFeedPosts).where(eq(socialFeedPosts.feedId, feedId)).orderBy(desc(socialFeedPosts.postedAt));
    return rows.map((r) => ({ feedId: r.feedId, postId: r.postId, entryId: r.entryId, postedAt: r.postedAt, mediaIds: Array.isArray(r.mediaIds) ? r.mediaIds.filter((m): m is string => typeof m === 'string') : [] }));
  }

  async countPosts(feedId: string): Promise<number> {
    const [row] = await this.db.select({ n: count() }).from(socialFeedPosts).where(eq(socialFeedPosts.feedId, feedId));
    return row?.n ?? 0;
  }

  async addPost(row: FeedPostRow): Promise<void> {
    await this.db.insert(socialFeedPosts).values({ ...row, createdAt: new Date() }).onConflictDoNothing();
  }

  async removePosts(feedId: string, postIds: readonly string[]): Promise<void> {
    if (postIds.length === 0) return;
    await this.db.delete(socialFeedPosts).where(and(eq(socialFeedPosts.feedId, feedId), inArray(socialFeedPosts.postId, [...postIds])));
  }

  /** Whether one of the feed's posts holds this media asset (the public media route serves only those). */
  async holdsMedia(feedId: string, mediaId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ n: count() })
      .from(socialFeedPosts)
      .where(and(eq(socialFeedPosts.feedId, feedId), sql`exists (select 1 from json_each(${socialFeedPosts.mediaIds}) where json_each.value = ${mediaId})`));
    return (row?.n ?? 0) > 0;
  }

  // ---- Money ----

  async getBudgetMicros(): Promise<number> {
    const [row] = await this.db.select().from(socialFeedsConfig).where(eq(socialFeedsConfig.id, CONFIG_ID));
    return row?.monthlyBudgetMicros ?? DEFAULT_SOCIAL_BUDGET_MICROS;
  }

  async putBudgetMicros(micros: number): Promise<void> {
    const now = new Date();
    await this.db
      .insert(socialFeedsConfig)
      .values({ id: CONFIG_ID, monthlyBudgetMicros: micros, updatedAt: now })
      .onConflictDoUpdate({ target: socialFeedsConfig.id, set: { monthlyBudgetMicros: micros, updatedAt: now } });
  }

  async spentMicrosInMonth(at: Date, feedId?: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`coalesce(sum(${socialCharges.costMicros}), 0)` })
      .from(socialCharges)
      .where(and(eq(socialCharges.month, month(at)), ...(feedId ? [eq(socialCharges.feedId, feedId)] : [])));
    return Number(row?.n ?? 0);
  }

  async spentByProvider(at: Date): Promise<Array<{ provider: string; micros: number; fetches: number }>> {
    const rows = await this.db
      .select({ provider: socialCharges.provider, micros: sql<number>`coalesce(sum(${socialCharges.costMicros}), 0)`, fetches: count() })
      .from(socialCharges)
      .where(eq(socialCharges.month, month(at)))
      .groupBy(socialCharges.provider);
    return rows.map((r) => ({ provider: r.provider, micros: Number(r.micros), fetches: r.fetches }));
  }

  /**
   * Reads claimed but never sent (the process stopped between): released so the feed can read again, with a note why.
   * Their estimate stays booked: whether the provider got the request is not known.
   */
  async releaseStale(olderThan: Date, now = new Date()): Promise<number> {
    const stale = and(isNotNull(socialFeeds.jobStartedAt), isNull(socialFeeds.jobRef), lt(socialFeeds.jobStartedAt, olderThan));
    const cleared = { jobProvider: null, jobKind: null, jobSince: null, jobUntil: null, jobLimit: null, jobStartedAt: null, jobChargeId: null };
    // A fill is quiet (see `finish`): an interrupted one leaves the feed's shown state alone.
    const fills = await this.db.update(socialFeeds).set(cleared).where(and(stale, eq(socialFeeds.jobKind, 'fill')));
    const reads = await this.db
      .update(socialFeeds)
      .set({ ...cleared, lastError: 'the fetch was interrupted', lastErrorAt: now, lastFetchAt: now })
      .where(stale);
    return fills.rowsAffected + reads.rowsAffected;
  }
}

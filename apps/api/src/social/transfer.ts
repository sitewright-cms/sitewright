import {
  JSON_FEED_MAX_BYTES,
  SOCIAL_DEFAULTS,
  channelNeedsProvider,
  isPostChannel,
  normalizeSocialSource,
  type DataFeedChannel,
  type DataFeedExport,
} from '@sitewright/schema';
import type { FeedConfig, SocialFeedRepository } from './repo.js';
import { publicSourceUrl } from './service.js';

/**
 * DATA FEEDS IN A PROJECT EXPORT, IMPORT AND DUPLICATE. The feeds' posts are the project's own content (dataset
 * entries, media in `social/<channel>`) and travel with it; this carries what makes them a FEED again: the settings,
 * where its reads had got (its newest post, so the first read in the new project asks only for newer ones), the index
 * of the posts it holds (so none is stored twice, and an entry deleted on the site does not come back), and the JSON
 * feed's document. A feed comes in under a new id (it names the public endpoint), and never with a credential: the
 * providers are the instance's.
 */

/** Why a feed exported without its address cannot fetch until it has one. */
export const ADDRESS_WITHHELD = 'the address was left out of the export (it can carry a key): enter it again';
/** Why a feed whose address is not one a feed takes any more came in paused. */
export const ADDRESS_INVALID = 'the address that came with the import is not valid: enter it again';

/** The project's feeds as an export carries them. `staff`: the exporter may see RSS and JSON addresses whole. */
export async function exportDataFeeds(repo: SocialFeedRepository, projectId: string, opts: { staff: boolean }): Promise<DataFeedExport[]> {
  const out: DataFeedExport[] = [];
  for (const feed of await repo.listForProject(projectId)) {
    const withheld = !opts.staff && (feed.channel === 'rss' || feed.channel === 'json');
    const snapshot = feed.channel === 'json' && !withheld ? await repo.getSnapshot(feed.id) : null;
    const posts = isPostChannel(feed.channel) ? await repo.posts(feed.id) : [];
    out.push({
      channel: feed.channel,
      sourceUrl: withheld ? publicSourceUrl(feed.channel, feed.sourceUrl) || feed.channel : feed.sourceUrl,
      ...(withheld ? { addressWithheld: true } : {}),
      provider: feed.provider,
      enabled: feed.enabled,
      config: { ...feed.config },
      sourceName: feed.sourceName,
      newestPostAt: feed.newestPostAt?.toISOString() ?? null,
      lastSuccessAt: feed.lastSuccessAt?.toISOString() ?? null,
      posts: posts.map((p) => ({ postId: p.postId, entryId: p.entryId, postedAt: p.postedAt.toISOString(), mediaIds: p.mediaIds })),
      ...(snapshot ? { snapshot: { data: snapshot.data, fetchedAt: snapshot.fetchedAt.toISOString() } } : {}),
    });
  }
  return out;
}

/** The channels whose feed a bundle brings: their datasets (reserved to a feed) come in with it. */
export function dataFeedChannels(feeds: readonly DataFeedExport[] | undefined): ReadonlySet<DataFeedChannel> {
  return new Set((feeds ?? []).map((f) => f.channel));
}

/**
 * Creates the bundle's feeds in a NEW project (one per channel; the first of a channel counts), its address validated
 * as one set up by hand is — a feed whose address is not valid comes in paused, asking for one, rather than failing the
 * whole import. `media`: the ids the import brought, which are all a feed's posts may point at. A feed comes in as
 * having served its current schedule slot: it reads at its next scheduled time, not the moment it exists (a duplicate
 * would otherwise pay for a read at once). Returns how many.
 */
export async function importDataFeeds(repo: SocialFeedRepository, projectId: string, feeds: readonly DataFeedExport[], known: { media: ReadonlySet<string> }, now = new Date()): Promise<number> {
  const seen = new Set<DataFeedChannel>();
  // A date from the future (a crafted bundle) would make a feed wait for posts that never come.
  const past = (iso: string): Date => new Date(Math.min(Date.parse(iso), now.getTime()));
  for (const f of feeds) {
    if (seen.has(f.channel)) continue;
    seen.add(f.channel);
    const source = normalizeSocialSource(f.channel, f.sourceUrl);
    const invalid = 'error' in source;
    const config: FeedConfig = {
      hours: f.config.hours ?? [...SOCIAL_DEFAULTS.hours],
      days: f.config.days ?? SOCIAL_DEFAULTS.days,
      weekday: f.config.weekday ?? SOCIAL_DEFAULTS.weekday,
      timeZone: f.config.timeZone ?? SOCIAL_DEFAULTS.timeZone,
      fetchOnDeploy: f.config.fetchOnDeploy ?? SOCIAL_DEFAULTS.fetchOnDeploy,
      postsPerFetch: f.config.postsPerFetch ?? SOCIAL_DEFAULTS.postsPerFetch,
      maxPosts: f.config.maxPosts ?? SOCIAL_DEFAULTS.maxPosts,
      postTypes: f.config.postTypes ?? [...SOCIAL_DEFAULTS.postTypes],
    };
    const provider = channelNeedsProvider(f.channel) ? f.provider : null;
    const paused = f.addressWithheld === true || invalid;
    const feed = await repo.create({ projectId, channel: f.channel, sourceUrl: invalid ? f.sourceUrl : source.url, provider, enabled: f.enabled && !paused, config });
    await repo.restore(feed.id, {
      sourceName: f.sourceName,
      newestPostAt: f.newestPostAt ? past(f.newestPostAt) : null,
      lastSuccessAt: f.lastSuccessAt ? past(f.lastSuccessAt) : null,
      lastSlotAt: now,
      ...(invalid ? { lastError: ADDRESS_INVALID } : f.addressWithheld ? { lastError: ADDRESS_WITHHELD } : {}),
    });
    if (isPostChannel(f.channel)) {
      for (const p of f.posts) {
        await repo.addPost({ feedId: feed.id, postId: p.postId, entryId: p.entryId, postedAt: past(p.postedAt), mediaIds: p.mediaIds.filter((id) => known.media.has(id)) });
      }
    }
    if (f.channel === 'json' && f.snapshot && f.snapshot.data !== undefined) {
      const text = JSON.stringify(f.snapshot.data);
      if (Buffer.byteLength(text, 'utf8') <= JSON_FEED_MAX_BYTES) await repo.putSnapshot(feed.id, text, new Date(f.snapshot.fetchedAt));
    }
  }
  return seen.size;
}

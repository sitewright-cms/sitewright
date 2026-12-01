import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  SOCIAL_DEFAULTS,
  SOCIAL_PROVIDER_IDS,
  DataFeedChannelSchema,
  SocialFeedInputSchema,
  SocialFeedsAdminInputSchema,
  channelNeedsProvider,
  isPostChannel,
  normalizeSocialSource,
  type ProjectSocialFeeds,
  type DataFeedChannel,
  type SocialChannel,
  type SocialFeedsAdminView,
  type SocialProviderChoice,
  type SocialProviderId,
} from '@sitewright/schema';
import type { ProjectContext } from '../repo/context.js';
import type { ApiProviderStore } from '../providers/store.js';
import type { Feed, FeedConfig, SocialFeedRepository } from './repo.js';
import type { SocialContentOps, SocialFeedService } from './service.js';
import { SocialProviderError, type SocialProvider } from './providers/types.js';

/**
 * Social feeds' HTTP surface.
 *
 *   GET    /projects/:id/social-feeds                     every channel's feed and its state — anyone who reads the project
 *   PUT    /projects/:id/social-feeds/:channel            set a feed up or change it — agency staff
 *   DELETE /projects/:id/social-feeds/:channel            remove it, with its dataset and downloaded media — agency staff
 *   POST   /projects/:id/social-feeds/:channel/fetch      fetch now — agency staff
 *   GET    /admin/social-feeds                            budget and spend — instance admin
 *   PUT    /admin/social-feeds                            the monthly budget — instance admin
 *   GET    /feeds/:feedId.json                            PUBLIC: the posts, for published pages
 *   GET    /feeds/:feedId/media/:file                     PUBLIC: one of the feed's own images or videos
 *
 * ★ "Agency staff" is the PLATFORM role (admin or developer) of the person acting — in a session, or behind a token
 * (a member token's owner, an API key's creator), so an agent working for staff sets feeds up through MCP while a
 * client's agent, like the client, only reads. Clients (a project owner or member without a platform role) see
 * every feed's state, never its spending or the provider choices.
 */
export interface SocialRouteDeps {
  repo: SocialFeedRepository;
  service: SocialFeedService;
  providers: Readonly<Record<SocialProviderId, SocialProvider>>;
  providerStore: Pick<ApiProviderStore, 'list' | 'get'>;
  content: Pick<SocialContentOps, 'ensureDataset'>;
  resolveProject: (req: FastifyRequest, access: 'content:read' | 'content:write') => Promise<{ ctx: ProjectContext; project: { id: string } }>;
  platformRoleOf: (userId: string) => Promise<'admin' | 'developer' | null>;
  /** The website settings' JSON data URL (where it was set before data feeds), or undefined. */
  legacyJsonDataUrl: (ctx: ProjectContext) => Promise<string | undefined>;
  /** Takes the JSON data URL out of the website settings (a JSON feed replaces it). */
  clearLegacyJsonDataUrl: (ctx: ProjectContext) => Promise<void>;
  requireInstanceAdmin: (req: FastifyRequest) => Promise<unknown>;
  /** The platform's public address (no trailing slash), or '' for root-relative addresses (sites it hosts itself). */
  publicBase: () => string;
  /** Serves one image or video of the project (the route decides first that the feed publishes it). */
  serveFeedMedia: () => ((req: FastifyRequest<{ Querystring: { size?: string; format?: string } }>, reply: FastifyReply, projectId: string, file: string) => Promise<FastifyReply>) | null;
  rl: (max: number) => object;
}

const FEED_ID_RE = /^[A-Za-z0-9]{24}$/;

const isPostFeed = (feed: Feed): feed is Feed & { channel: SocialChannel } => isPostChannel(feed.channel);

export function registerSocialRoutes(app: FastifyInstance, deps: SocialRouteDeps): void {
  const { repo, service, providers, providerStore, content, resolveProject, platformRoleOf, legacyJsonDataUrl, clearLegacyJsonDataUrl, requireInstanceAdmin, publicBase, rl } = deps;

  class Refused extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }

  /** The project and its context, for agency staff (in a session or behind a token) only. */
  async function staff(req: FastifyRequest): Promise<ProjectContext> {
    const { ctx } = await resolveProject(req, 'content:write');
    if ((await platformRoleOf(ctx.userId)) === null) throw new Refused(403, 'only agency staff (an admin or a developer) set up social feeds');
    return ctx;
  }

  const channelOf = (raw: string): DataFeedChannel => {
    const parsed = DataFeedChannelSchema.safeParse(raw);
    if (!parsed.success) throw new Refused(404, 'unknown channel');
    return parsed.data;
  };

  async function providerChoices(): Promise<SocialProviderChoice[]> {
    const listed = await providerStore.list();
    const out: SocialProviderChoice[] = [];
    for (const id of SOCIAL_PROVIDER_IDS) {
      const label = providers[id].label;
      const purposes = listed.get(id);
      if (!purposes) out.push({ id, label, usable: false, reason: 'not set up under System Settings → API providers' });
      else if (!purposes.includes('social')) out.push({ id, label, usable: false, reason: 'not allowed for social feeds under System Settings → API providers' });
      else {
        try {
          const stored = await providerStore.get(id);
          providers[id].parseCredentials(stored?.fields ?? {});
          out.push({ id, label, usable: true });
        } catch (err) {
          out.push({ id, label, usable: false, reason: err instanceof SocialProviderError ? err.message : 'its credentials cannot be read; enter them again' });
        }
      }
    }
    return out;
  }

  async function projectView(ctx: ProjectContext, projectId: string, staffReader: boolean): Promise<ProjectSocialFeeds> {
    const feeds = await repo.listForProject(projectId);
    const endpointBase = publicBase();
    // The JSON data URL of the website settings stays in force until a JSON feed replaces it: say so, so the JSON
    // feed can start from it. Staff only: the address can carry a key.
    const legacy = !staffReader || feeds.some((f) => f.channel === 'json') ? undefined : await legacyJsonDataUrl(ctx).catch(() => undefined);
    return {
      feeds: await Promise.all(feeds.map((f) => service.view(f, { staff: staffReader, endpointBase }))),
      canManage: staffReader,
      ...(staffReader ? { providers: await providerChoices() } : {}),
      ...(legacy ? { legacyJsonDataUrl: legacy } : {}),
    };
  }

  const handle = <P,>(fn: (req: FastifyRequest<{ Params: P }>, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest<{ Params: P }>, reply: FastifyReply) => {
    try {
      return await fn(req, reply);
    } catch (err) {
      if (err instanceof Refused) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  };

  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/social-feeds',
    { config: rl(60) },
    handle(async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      return reply.send(await projectView(ctx, project.id, (await platformRoleOf(ctx.userId)) !== null));
    }),
  );

  app.put<{ Params: { projectId: string; channel: string } }>(
    '/projects/:projectId/social-feeds/:channel',
    { config: rl(30) },
    handle(async (req, reply) => {
      const ctx = await staff(req);
      const channel = channelOf(req.params.channel);
      const parsed = SocialFeedInputSchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid input' });
      const input = parsed.data;
      const existing = await repo.get(ctx.projectId, channel);
      const rawSource = input.sourceUrl ?? existing?.sourceUrl;
      if (!rawSource) return reply.code(400).send({ error: 'enter the address of the page, account or feed' });
      const source = normalizeSocialSource(channel, rawSource);
      if ('error' in source) return reply.code(400).send({ error: source.error });
      const provider = input.provider !== undefined ? input.provider : (existing?.provider ?? null);
      if (!channelNeedsProvider(channel) && provider !== null) return reply.code(400).send({ error: 'an RSS feed is read directly, without a provider' });
      if (channelNeedsProvider(channel)) {
        if (!provider) return reply.code(400).send({ error: 'choose a provider (Bright Data or Apify) for this feed' });
        const choice = (await providerChoices()).find((c) => c.id === provider);
        if (!choice?.usable && provider !== existing?.provider) return reply.code(400).send({ error: `${providers[provider].label} cannot read social feeds: ${choice?.reason ?? 'not set up'}` });
      }
      const base: FeedConfig = existing?.config ?? {
        hours: [...SOCIAL_DEFAULTS.hours],
        days: SOCIAL_DEFAULTS.days,
        weekday: SOCIAL_DEFAULTS.weekday,
        fetchOnDeploy: SOCIAL_DEFAULTS.fetchOnDeploy,
        timeZone: SOCIAL_DEFAULTS.timeZone,
        postsPerFetch: SOCIAL_DEFAULTS.postsPerFetch,
        maxPosts: SOCIAL_DEFAULTS.maxPosts,
        postTypes: [...SOCIAL_DEFAULTS.postTypes],
      };
      const config: FeedConfig = {
        hours: input.hours ?? base.hours,
        days: input.days ?? base.days,
        weekday: input.weekday ?? base.weekday,
        fetchOnDeploy: input.fetchOnDeploy ?? base.fetchOnDeploy,
        timeZone: input.timeZone ?? base.timeZone,
        postsPerFetch: input.postsPerFetch ?? base.postsPerFetch,
        maxPosts: input.maxPosts ?? base.maxPosts,
        postTypes: input.postTypes ?? base.postTypes,
      };
      if (!existing) {
        const feed = await repo.create({ projectId: ctx.projectId, channel, sourceUrl: source.url, provider, enabled: input.enabled ?? true, config });
        // The dataset exists from the start, so pages can be written against it before the first posts arrive.
        if (isPostChannel(channel)) await content.ensureDataset(ctx, channel);
        if (channel === 'json') {
          // The JSON feed replaces the website settings' JSON data URL: that address goes, and the first document is
          // read at once (paused or not), so the site is without one for seconds rather than until the schedule comes
          // round. The feed stands if either step fails: while it exists, the old address is not read anyway, and the
          // schedule or "Fetch now" reads the document.
          await clearLegacyJsonDataUrl(ctx).catch((err: unknown) => req.log.error({ err, project: ctx.projectId }, 'could not clear the JSON data URL of the website settings'));
          await service.fetchNow(feed).catch((err: unknown) => req.log.error({ err, project: ctx.projectId }, 'could not start the first read of the JSON feed'));
        }
        const created = (await repo.getById(feed.id)) ?? feed;
        return reply.code(201).send({ feed: await service.view(created, { staff: true, endpointBase: publicBase() }) });
      }
      const sourceChanged = source.url !== existing.sourceUrl;
      // Kinds of post kept from now on that were not before: the next read takes the latest again (posts already held
      // are not stored twice), so the newly wanted kinds among them come in.
      const widened = config.postTypes.some((t) => !existing.config.postTypes.includes(t));
      // A read under way belongs to the old address and kinds: finishing it would carry them into the new set-up.
      if (existing.job && (sourceChanged || widened || provider !== existing.provider)) {
        return reply.code(409).send({ error: 'a fetch is under way; change the address, provider or kinds of post once it has finished' });
      }
      await repo.update(existing.id, {
        sourceUrl: source.url,
        provider,
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        config,
        resetSource: sourceChanged || widened,
        // More posts kept: quiet reads fill in older posts again, from the oldest held.
        resetOlder: config.maxPosts > existing.config.maxPosts,
      });
      // A JSON feed's document belongs to its old address: until the new one is read, the site has none from the feed.
      if (sourceChanged && existing.channel === 'json') await repo.deleteSnapshot(existing.id);
      // A lower limit applies at once, not at the next fetch.
      const updated = (await repo.getById(existing.id))!;
      if (config.maxPosts < existing.config.maxPosts) await service.enforceRetention(updated, ctx);
      return reply.send({ feed: await service.view(updated, { staff: true, endpointBase: publicBase() }) });
    }),
  );

  app.delete<{ Params: { projectId: string; channel: string } }>(
    '/projects/:projectId/social-feeds/:channel',
    { config: rl(30) },
    handle(async (req, reply) => {
      const ctx = await staff(req);
      const feed = await repo.get(ctx.projectId, channelOf(req.params.channel));
      if (!feed) return reply.code(404).send({ error: 'no feed for this channel' });
      if (feed.job) return reply.code(409).send({ error: 'a fetch is under way; try again in a few minutes' });
      await service.removeFeed(feed, true);
      return reply.send({ ok: true });
    }),
  );

  // Spends money: a low limit, and the monthly budget still applies.
  app.post<{ Params: { projectId: string; channel: string } }>(
    '/projects/:projectId/social-feeds/:channel/fetch',
    { config: rl(6) },
    handle(async (req, reply) => {
      const ctx = await staff(req);
      const feed = await repo.get(ctx.projectId, channelOf(req.params.channel));
      if (!feed) return reply.code(404).send({ error: 'no feed for this channel' });
      const outcome = await service.fetchNow(feed);
      if (!outcome.started) return reply.code(409).send({ error: outcome.error });
      const after = (await repo.getById(feed.id)) ?? feed;
      return reply.send({ feed: await service.view(after, { staff: true, endpointBase: publicBase() }) });
    }),
  );

  // ---- Instance admins ----

  async function adminView(): Promise<SocialFeedsAdminView> {
    const now = new Date();
    const [budget, spent, byProvider, feeds] = await Promise.all([repo.getBudgetMicros(), repo.spentMicrosInMonth(now), repo.spentByProvider(now), repo.countAll()]);
    return {
      monthlyBudgetUsd: budget / 1e6,
      spentThisMonthUsd: spent / 1e6,
      feeds,
      spentByProvider: byProvider
        .filter((p): p is typeof p & { provider: SocialProviderId } => (SOCIAL_PROVIDER_IDS as readonly string[]).includes(p.provider))
        .map((p) => ({ provider: p.provider, usd: p.micros / 1e6, fetches: p.fetches })),
    };
  }

  app.get('/admin/social-feeds', { config: rl(60) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return reply.send(await adminView());
  });

  app.put('/admin/social-feeds', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const parsed = SocialFeedsAdminInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid input' });
    await repo.putBudgetMicros(Math.round(parsed.data.monthlyBudgetUsd * 1e6));
    return reply.send(await adminView());
  });

  // ---- Public, for published pages ----

  /** Any page may read a feed: open CORS, no credentials, cached briefly by browsers and CDNs alike. */
  const publicHeaders = (reply: FastifyReply): FastifyReply =>
    reply
      .header('access-control-allow-origin', '*')
      .header('cross-origin-resource-policy', 'cross-origin')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'public, max-age=300');

  // Every page view of every site showing a feed may ask: answers are kept a minute (a fetch or an edit shows within it).
  // Bounded by BYTES as well as entries: a feed answer can be large (many posts, long edited texts).
  const cache = new Map<string, { at: number; body: string }>();
  const CACHE_MS = 60_000;
  const CACHE_MAX = 2000;
  const CACHE_BYTES_MAX = 32 * 1024 * 1024;
  const CACHE_ENTRY_MAX = 1024 * 1024;
  let cacheBytes = 0;
  const forget = (key: string): void => {
    const hit = cache.get(key);
    if (hit) cacheBytes -= hit.body.length;
    cache.delete(key);
  };

  /** The feed's public JSON, from the cache while it is fresh. */
  async function publicBody(feed: Feed & { channel: SocialChannel }): Promise<string> {
    const hit = cache.get(feed.id);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.body;
    const body = JSON.stringify(await service.publicFeed(feed, `${publicBase()}/feeds/${feed.id}/media`));
    forget(feed.id);
    if (body.length <= CACHE_ENTRY_MAX) {
      // Oldest first: the map keeps insertion order.
      while (cache.size > 0 && (cache.size >= CACHE_MAX || cacheBytes + body.length > CACHE_BYTES_MAX)) forget(cache.keys().next().value!);
      cache.set(feed.id, { at: Date.now(), body });
      cacheBytes += body.length;
    }
    return body;
  }

  app.get<{ Params: { file: string } }>('/feeds/:file', { config: rl(240), logLevel: 'warn' }, async (req, reply) => {
    const m = /^([A-Za-z0-9]{24})\.json$/.exec(req.params.file);
    // A paused feed still serves its posts: pausing stops the fetching, not the site.
    const feed = m ? await repo.getById(m[1]!) : null;
    // The JSON feed is the site's build data, not a public stream.
    if (!feed || !isPostFeed(feed)) return reply.code(404).header('access-control-allow-origin', '*').send({ error: 'no such feed' });
    return publicHeaders(reply).type('application/json; charset=utf-8').send(await publicBody(feed));
  });

  // ★ Serves exactly what the feed's public JSON points at — the images and videos of its posts as the site has them
  // (an editor may have swapped one for another of the project's files) — and nothing else of the project.
  app.get<{ Params: { feedId: string; file: string }; Querystring: { size?: string; format?: string } }>(
    '/feeds/:feedId/media/:file',
    { config: rl(600), logLevel: 'warn' },
    async (req, reply) => {
      const serve = deps.serveFeedMedia();
      const { feedId, file } = req.params;
      if (!serve || !FEED_ID_RE.test(feedId) || !/^[A-Za-z0-9]+-[A-Za-z0-9._-]+$/.test(file)) return reply.code(404).send({ error: 'not found' });
      const feed = await repo.getById(feedId);
      if (!feed || !isPostFeed(feed)) return reply.code(404).send({ error: 'not found' });
      const assetId = file.slice(0, file.indexOf('-'));
      const published = (await repo.holdsMedia(feed.id, assetId)) || (await publicBody(feed)).includes(`/feeds/${feed.id}/media/${file}"`);
      if (!published) return reply.code(404).send({ error: 'not found' });
      return serve(req, reply, feed.projectId, file);
    },
  );
}

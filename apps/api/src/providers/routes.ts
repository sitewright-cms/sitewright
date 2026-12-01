import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  API_PROVIDER_IDS,
  ApiProviderIdSchema,
  ApiProviderInputSchema,
  type ApiProviderId,
  type ApiProviderPurpose,
  type ApiProviderTestResult,
  type ApiProviderView,
  type ApiProvidersAdminView,
} from '@sitewright/schema';
import type { RankProviderIo } from '../rank/providers/types.js';
import { RankProviderError } from '../rank/providers/types.js';
import { SocialProviderError, type SocialProviderIo } from '../social/providers/types.js';
import type { RankRepository } from '../rank/repo.js';
import { parseProviderFields, type ApiProviderDefinition } from './catalog.js';
import type { ApiProviderStore } from './store.js';

/**
 * API PROVIDERS (System Settings → Integrations), instance admins only, interactive sessions only:
 *
 *   GET    /admin/api-providers                   every provider: fields, purposes, what uses it
 *   PUT    /admin/api-providers/:provider         { credentials?, purposes? }
 *   DELETE /admin/api-providers/:provider
 *   POST   /admin/api-providers/:provider/test    one check per allowed purpose
 *
 * ★ A secret is never sent back, only whether it is set. A purpose cannot be taken away while something uses it
 * (keyword tracking's active provider, a social feed): the admin switches that first, so nothing stops silently.
 */
export interface ApiProviderRouteDeps {
  store: ApiProviderStore;
  catalog: Readonly<Record<ApiProviderId, ApiProviderDefinition>>;
  rankRepo: Pick<RankRepository, 'getConfig' | 'setLastError'>;
  /** How many social feeds read through this provider. */
  socialFeedsUsing: (provider: ApiProviderId) => Promise<number>;
  rankIo: RankProviderIo;
  socialIo: SocialProviderIo;
  requireInstanceAdmin: (req: FastifyRequest) => Promise<unknown>;
  rl: (max: number) => object;
}

const PURPOSE_NAMES: Record<ApiProviderPurpose, string> = { rank: 'keyword tracking', social: 'social feeds' };

export function registerApiProviderRoutes(app: FastifyInstance, deps: ApiProviderRouteDeps): void {
  const { store, catalog, rankRepo, socialFeedsUsing, rankIo, socialIo, requireInstanceAdmin, rl } = deps;

  async function view(): Promise<ApiProvidersAdminView> {
    const listed = await store.list();
    const active = (await rankRepo.getConfig()).activeProvider;
    const providers: ApiProviderView[] = [];
    for (const id of API_PROVIDER_IDS) {
      const def = catalog[id];
      // Unreadable (the encryption key changed): shown as configured with nothing set, so the admin re-enters it.
      const stored = (await store.get(id).catch(() => null))?.fields ?? {};
      const values: Record<string, string> = {};
      const secretsSet: Record<string, boolean> = {};
      for (const f of def.fields) {
        const v = stored[f.key];
        if (f.type === 'secret') secretsSet[f.key] = typeof v === 'string' && v.length > 0;
        else if (typeof v === 'string') values[f.key] = v;
      }
      providers.push({
        id,
        label: def.label,
        signupUrl: def.signupUrl,
        fields: def.fields.map((f) => ({ ...f })),
        supportedPurposes: [...def.supportedPurposes],
        purposes: listed.get(id) ?? [],
        configured: listed.has(id),
        values,
        secretsSet,
        usedBy: { rank: active === id, socialFeeds: await socialFeedsUsing(id) },
      });
    }
    return { providers };
  }

  /** Why `purposes` cannot replace what the provider serves now, or null. */
  async function stillNeeded(id: ApiProviderId, purposes: readonly ApiProviderPurpose[]): Promise<string | null> {
    const label = catalog[id].label;
    if (!purposes.includes('rank') && (await rankRepo.getConfig()).activeProvider === id) {
      return `keyword tracking uses ${label}: choose another provider for it (or turn it off) first`;
    }
    if (!purposes.includes('social')) {
      const feeds = await socialFeedsUsing(id);
      if (feeds > 0) return `${feeds} social feed${feeds === 1 ? '' : 's'} read${feeds === 1 ? 's' : ''} through ${label}: switch ${feeds === 1 ? 'it' : 'them'} to another provider first`;
    }
    return null;
  }

  const providerOf = (req: FastifyRequest<{ Params: { provider: string } }>): ApiProviderId | null => {
    const parsed = ApiProviderIdSchema.safeParse(req.params.provider);
    return parsed.success ? parsed.data : null;
  };

  app.get('/admin/api-providers', { config: rl(60) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return reply.send(await view());
  });

  app.put<{ Params: { provider: string } }>('/admin/api-providers/:provider', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const id = providerOf(req);
    if (!id) return reply.code(404).send({ error: 'unknown provider' });
    const parsed = ApiProviderInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid input' });
    const def = catalog[id];
    const stored = await store.get(id).catch(() => null);
    if (!parsed.data.credentials && !stored) return reply.code(400).send({ error: `enter the ${def.label} credentials first` });
    const purposes = parsed.data.purposes ?? stored?.purposes ?? [...def.supportedPurposes];
    const given = parsed.data.credentials ?? {};
    const known = new Set(def.fields.map((f) => f.key));
    const unknown = Object.keys(given).find((k) => !known.has(k));
    if (unknown) return reply.code(400).send({ error: `${def.label} has no field "${unknown}"` });
    const merged: Record<string, string> = {};
    for (const f of def.fields) {
      const value = given[f.key];
      const old = stored?.fields[f.key];
      // A secret left out (or sent empty) keeps the stored one: the form never shows it, so it never resends it.
      const next = f.type === 'secret' && !value ? old : value !== undefined ? value : old;
      if (next !== undefined && next !== '') merged[f.key] = next;
    }
    const result = parseProviderFields(def, merged, purposes);
    if ('error' in result) return reply.code(400).send({ error: result.error });
    const blocked = await stillNeeded(id, purposes);
    if (blocked) return reply.code(409).send({ error: blocked });
    await store.put(id, result.fields, purposes);
    // New credentials deserve a fresh try: keyword tracking's last refusal no longer describes them.
    if ((await rankRepo.getConfig()).activeProvider === id) await rankRepo.setLastError(null);
    return reply.send(await view());
  });

  app.delete<{ Params: { provider: string } }>('/admin/api-providers/:provider', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const id = providerOf(req);
    if (!id) return reply.code(404).send({ error: 'unknown provider' });
    const blocked = await stillNeeded(id, []);
    if (blocked) return reply.code(409).send({ error: blocked });
    await store.remove(id);
    return reply.send(await view());
  });

  app.post<{ Params: { provider: string } }>('/admin/api-providers/:provider/test', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const id = providerOf(req);
    if (!id) return reply.code(404).send({ error: 'unknown provider' });
    const def = catalog[id];
    const stored = await store.get(id).catch(() => null);
    if (!stored) return reply.send({ ok: false, error: `no ${def.label} credentials are stored`, checks: [] } satisfies ApiProviderTestResult);
    const checks: ApiProviderTestResult['checks'] = [];
    let balanceUsd: number | null = null;
    for (const purpose of stored.purposes) {
      try {
        const answer =
          purpose === 'rank' && def.rank
            ? await def.rank.account(def.rank.parseCredentials(stored.fields), rankIo)
            : purpose === 'social' && def.social
              ? await def.social.account(def.social.parseCredentials(stored.fields), socialIo)
              : null;
        if (!answer) continue;
        balanceUsd ??= answer.balanceUsd;
        checks.push({ purpose, ok: true });
      } catch (err) {
        if (!(err instanceof RankProviderError || err instanceof SocialProviderError)) throw err;
        checks.push({ purpose, ok: false, error: `${PURPOSE_NAMES[purpose]}: ${err.message}` });
      }
    }
    const ok = checks.length > 0 && checks.every((c) => c.ok);
    if (checks.some((c) => c.purpose === 'rank' && c.ok)) {
      const config = await rankRepo.getConfig();
      if (config.activeProvider === id && config.lastError) await rankRepo.setLastError(null);
    }
    const failed = checks.filter((c) => !c.ok).map((c) => c.error);
    return reply.send({
      ok,
      balanceUsd,
      ...(ok ? {} : { error: failed.length > 0 ? failed.join('; ') : `allow ${def.label} at least one use` }),
      checks,
    } satisfies ApiProviderTestResult);
  });
}

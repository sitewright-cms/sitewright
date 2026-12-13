import {
  IMAGE_GEN_DEFAULT_FOLDER,
  IMAGE_GEN_DEFAULT_ROUTES,
  IMAGE_GEN_PROVIDER_LABELS,
  IMAGE_GEN_PROVIDERS,
  IMAGE_GEN_QUALITIES,
  parseImageGenModelRef,
  type GeneratedImage as GeneratedImageRecord,
  type ImageAsset,
  type ImageGenAdminInput,
  type ImageGenAdminView,
  type ImageGenerateRequest,
  type ImageGenerateResult,
  type ImageGenModelOption,
  type ImageGenModelPrice,
  type ImageGenModelRef,
  type ImageGenModelsView,
  type ImageGenModelSummary,
  type ImageGenProvider,
  type ImageGenQuality,
  type ProjectImageGenView,
} from '@sitewright/schema';
import { generateThumbnail, markAiGenerated, reduceForReference } from '@sitewright/image-pipeline';
import type { ProjectContext } from '../repo/context.js';
import type { ImageGenConfig, ImageGenRepository } from './repo.js';
import { ImageGenProviderError, type ImageGenClient, type ImageGenCredentials, type ReferenceImage } from './providers/types.js';

/** How long one generation may take before it is given up on (the large models take tens of seconds). */
const GENERATE_TIMEOUT_MS = 150_000;
const LIST_TIMEOUT_MS = 15_000;
/**
 * How long the admin's model list waits for prices it does not hold yet (on a cold cache, a request per OpenRouter
 * model, a few at a time — about three seconds for sixty). Later ones are marked pending; the editor asks again.
 */
const ADMIN_PRICES_WAIT_MS = 8_000;
/** How long a project's view (the tile, an agent's get_image_generation) waits for its few models' prices. */
const STATUS_PRICES_WAIT_MS = 1_500;
const PREVIEW_WIDTH = 512;
/** Where an administrator sets image generation up, as messages name it. */
const WHERE = 'System Settings → AI Assistant → AI images';

/** A request this platform refuses before any service is called, with the HTTP status and a sentence that says why. */
export class ImageGenRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ImageGenRefused';
  }
}

export interface ImageGenServiceDeps {
  repo: ImageGenRepository;
  clients: Readonly<Record<ImageGenProvider, ImageGenClient>>;
  /** The platform AI assistant's OpenRouter key, when the assistant runs on OpenRouter with one. */
  assistantOpenRouterKey: () => Promise<string | null>;
  /** One of the project's own raster images (its stored original), or null when it is not one. */
  readImage: (ctx: ProjectContext, projectSlug: string, assetId: string) => Promise<Buffer | null>;
  /** Stores the image as a media asset of the project. */
  storeImage: (
    ctx: ProjectContext,
    projectSlug: string,
    buffer: Buffer,
    meta: { filename: string; mimetype: string; folder: string; alt?: string; generated: GeneratedImageRecord },
  ) => Promise<ImageAsset>;
  /** The email of the user who switched a project, for "switched on by …". */
  userEmail: (userId: string) => Promise<string | null>;
  now?: () => Date;
}

/** A model to call: its reference, its service and the service's own id. */
interface Resolved {
  ref: ImageGenModelRef;
  provider: ImageGenProvider;
  model: string;
}

export class ImageGenService {
  private readonly now: () => Date;

  constructor(private readonly deps: ImageGenServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ------------------------------------------------------------------ admin

  async adminView(): Promise<ImageGenAdminView> {
    const config = await this.deps.repo.getConfig();
    return {
      cloudflare: config?.cloudflare ? { accountId: config.cloudflare.accountId, hasToken: config.cloudflare.apiToken !== null } : null,
      openrouter: config?.openrouter ? { hasKey: config.openrouter.apiKey !== null, useAssistantKey: config.openrouter.useAssistantKey } : null,
      assistantHasOpenRouterKey: (await this.deps.assistantOpenRouterKey()) !== null,
      routes: config?.routes ?? {},
      allowed: config?.allowed ?? [],
      dailyLimits: config?.dailyLimits ?? (await this.deps.repo.dailyLimits()),
    };
  }

  /** Saves the set-up after checking every model it names belongs to a service that is (or will be) set up. */
  async saveAdmin(input: ImageGenAdminInput): Promise<ImageGenAdminView> {
    const current = await this.deps.repo.getConfig();
    const willHave = (p: ImageGenProvider): boolean => {
      const section = input[p];
      return section === undefined ? Boolean(current?.[p]) : section !== null;
    };
    if (input.cloudflare && !input.cloudflare.apiToken && !current?.cloudflare?.apiToken) {
      throw new ImageGenRefused(400, 'add the Cloudflare API token (it needs Workers AI permission)');
    }
    if (input.openrouter && !input.openrouter.useAssistantKey && !input.openrouter.apiKey && !current?.openrouter?.apiKey) {
      throw new ImageGenRefused(400, "add the OpenRouter API key, or use the AI assistant's key");
    }
    if (input.openrouter?.useAssistantKey && (await this.deps.assistantOpenRouterKey()) === null) {
      throw new ImageGenRefused(400, "the AI assistant does not run on OpenRouter with a key, so there is no key of its to use");
    }
    const named = [...Object.values(input.routes ?? current?.routes ?? {}), ...(input.allowed ?? current?.allowed ?? [])];
    for (const ref of named) {
      const parsed = parseImageGenModelRef(ref)!;
      if (!willHave(parsed.provider)) {
        throw new ImageGenRefused(400, `${ref} is a ${IMAGE_GEN_PROVIDER_LABELS[parsed.provider]} model, and that service is not set up`);
      }
      if (parsed.provider === 'cloudflare' && (await this.deps.clients.cloudflare.referenceLimits(parsed.model)) === null) {
        throw new ImageGenRefused(400, `${ref} is not one of the Cloudflare models this platform can call`);
      }
    }
    await this.deps.repo.saveConfig(input);
    return this.adminView();
  }

  /**
   * Every model an admin can pick, with what an image costs on it and what its images have cost here on average. A
   * service whose list cannot be read is reported, not fatal; a model whose price cannot be read is listed without one.
   */
  async models(): Promise<ImageGenModelsView> {
    const paid = await this.deps.repo.averageCosts(this.now());
    const errors: NonNullable<ImageGenModelsView['errors']> = [];
    let pricesPending = false;
    const lists = await Promise.all(
      IMAGE_GEN_PROVIDERS.map(async (provider): Promise<ImageGenModelOption[]> => {
        const client = this.deps.clients[provider];
        let list: ImageGenModelOption[];
        try {
          list = await client.models(AbortSignal.timeout(LIST_TIMEOUT_MS));
        } catch (err) {
          errors.push({ provider, error: err instanceof ImageGenProviderError ? err.message : 'the model list could not be read' });
          return [];
        }
        const unpriced = list.filter((m) => !m.price).map((m) => modelIdOf(m.ref));
        const { prices, pending } = unpriced.length > 0 ? await client.prices(unpriced, ADMIN_PRICES_WAIT_MS).catch(() => NO_PRICES) : NO_PRICES;
        if (pending) pricesPending = true;
        return list.map((m) => {
          const id = modelIdOf(m.ref);
          const price = m.price ?? prices.get(id);
          const own = paid.filter((p) => p.provider === provider && p.model === id && isQuality(p.quality));
          return {
            ...m,
            ...(price ? { price } : {}),
            ...(own.length > 0 ? { paid: Object.fromEntries(own.map((p) => [p.quality, { averageUsd: p.averageUsd, images: p.images }])) } : {}),
          };
        });
      }),
    );
    const models = lists.flat();
    return { models, ...(errors.length > 0 ? { errors } : {}), ...(pricesPending ? { pricesPending } : {}) };
  }

  /** Checks a service's stored credentials with a call that costs nothing. */
  async test(provider: ImageGenProvider): Promise<{ ok: boolean; error?: string }> {
    const config = await this.deps.repo.getConfig();
    const creds = await this.credentials(config);
    if (!creds[provider]) return { ok: false, error: `${IMAGE_GEN_PROVIDER_LABELS[provider]} is not set up — save its credentials first` };
    try {
      await this.deps.clients[provider].test(creds, AbortSignal.timeout(LIST_TIMEOUT_MS));
      return { ok: true };
    } catch (err) {
      if (err instanceof ImageGenProviderError) return { ok: false, error: err.message };
      throw err;
    }
  }

  // ------------------------------------------------------------------ project

  /** The project's switch. The route lets only a writer in the editor reach this. */
  async setSwitch(projectId: string, enabled: boolean, userId: string): Promise<void> {
    await this.deps.repo.setProject(projectId, enabled, userId, this.now());
  }

  async status(projectId: string, canSwitch: boolean): Promise<ProjectImageGenView> {
    const [config, sw, used] = await Promise.all([this.deps.repo.getConfig(), this.deps.repo.getProject(projectId), this.deps.repo.usedToday(projectId, this.now())]);
    const limits = config?.dailyLimits ?? (await this.deps.repo.dailyLimits());
    const creds = await this.credentials(config);
    const routes = effectiveRoutes(config);
    const missing = IMAGE_GEN_QUALITIES.filter((q) => {
      const r = routes[q];
      return !r || !creds[r.provider];
    });
    // ONE read of each service's model list for the whole view (OpenRouter's is a network call).
    const usable = (r: Resolved | null): r is Resolved => r !== null && Boolean(creds[r.provider]);
    const shown = [routes.draft, routes.final, ...(config?.allowed ?? []).map(resolve)].filter(usable);
    const { index, read } = await this.modelIndex(shown);
    // A model missing from a list that WAS read is gone (a request for it is refused); one whose list could not be
    // read is only unknown.
    const summary = (r: Resolved | null): ImageGenModelSummary | null =>
      usable(r) ? (index.get(r.ref) ?? { ref: r.ref, label: r.model, maxReferences: 0, ...(read.has(r.provider) ? { offered: false } : {}) }) : null;
    const allowed = (config?.allowed ?? []).map((ref) => summary(resolve(ref))).filter((m): m is ImageGenModelSummary => m !== null);
    // Who last switched it (a member's address) is shown only to those who may switch it themselves.
    const changedBy = sw && canSwitch ? await this.deps.userEmail(sw.changedBy) : null;
    return {
      enabled: sw?.enabled ?? false,
      ...(changedBy ? { changedBy } : {}),
      ...(sw ? { changedAt: sw.changedAt.toISOString() } : {}),
      available: missing.length === 0,
      ...(missing.length > 0
        ? { unavailableReason: !config ? 'image generation is not set up on this platform (System Settings → AI Assistant → AI images)' : `no image service is set up for ${missing.join(' and ')} images (System Settings → AI Assistant → AI images)` }
        : {}),
      models: { draft: summary(routes.draft), final: summary(routes.final), allowed },
      today: { draft: { used: used.draft, limit: limits.draft }, final: { used: used.final, limit: limits.final } },
      canSwitch,
    };
  }

  /**
   * Makes one image and stores it as a media asset of the project.
   *
   * ★ The order is the point: the project's switch and the model are checked, the reference images read, and only
   * then is a slot of the day CLAIMED — before the service is called, so two requests cannot both take the last
   * one. A definite refusal gives the slot back; anything that may have produced (and charged for) an image keeps it.
   */
  async generate(
    ctx: ProjectContext,
    project: { id: string; slug: string },
    req: ImageGenerateRequest,
    opts: { preview?: boolean } = {},
  ): Promise<ImageGenerateResult> {
    const sw = await this.deps.repo.getProject(project.id);
    if (!sw?.enabled) {
      throw new ImageGenRefused(
        403,
        'AI image generation is switched off for this project. The agency (an admin or a developer) switches it on in the editor, under Website Settings → AI images — or a project member, when the project has its own AI agent key. It cannot be switched on from here.',
      );
    }
    const config = await this.deps.repo.getConfig();
    const creds = await this.credentials(config);
    const target = this.pick(config, req);
    if (!creds[target.provider]) {
      throw new ImageGenRefused(503, `${IMAGE_GEN_PROVIDER_LABELS[target.provider]} is not set up on this platform (System Settings → AI Assistant → AI images)`);
    }
    const client = this.deps.clients[target.provider];
    // Before the claim: a model the service no longer offers, or a list that cannot be read, costs nothing.
    const described = await this.describe(target);
    const references = await this.references(ctx, project.slug, client, target, req.referenceImages ?? []);
    const limits = config?.dailyLimits ?? (await this.deps.repo.dailyLimits());
    const claim = await this.deps.repo.claim(
      {
        projectId: project.id,
        userId: ctx.userId,
        actor: ctx.actor ?? 'user',
        quality: req.quality,
        provider: target.provider,
        model: target.model,
        limit: limits[req.quality],
      },
      this.now(),
    );
    if (!claim) {
      throw new ImageGenRefused(
        429,
        `this project has made its ${limits[req.quality]} ${req.quality} images for today; the limit resets at 00:00 UTC${req.quality === 'final' ? '' : ' (finals are counted separately)'}`,
      );
    }

    let made: { bytes: Buffer; costUsd?: number };
    try {
      made = await client.generate(
        { model: target.model, prompt: req.prompt, quality: req.quality, aspect: req.aspect, references },
        creds,
        AbortSignal.timeout(GENERATE_TIMEOUT_MS),
      );
    } catch (err) {
      if (err instanceof ImageGenProviderError && err.definite) await this.deps.repo.release(claim);
      else await this.deps.repo.fail(claim);
      throw err;
    }

    let asset: ImageAsset;
    let marked: { buffer: Buffer; format: 'png' | 'jpeg' | 'webp' };
    try {
      marked = await markAiGenerated(made.bytes);
      asset = await this.deps.storeImage(ctx, project.slug, marked.buffer, {
        filename: `${fileStem(req.prompt)}.${marked.format === 'jpeg' ? 'jpg' : marked.format}`,
        mimetype: `image/${marked.format}`,
        folder: req.folder ?? IMAGE_GEN_DEFAULT_FOLDER,
        ...(req.alt ? { alt: req.alt } : {}),
        generated: { provider: target.provider, model: target.model, quality: req.quality, prompt: req.prompt, createdAt: this.now().toISOString() },
      });
    } catch (err) {
      // The service made it and charged for it; only storing it failed. The slot stays used.
      await this.deps.repo.fail(claim);
      throw err;
    }
    await this.deps.repo.settle(claim, asset.id, made.costUsd);

    // ★ The image is stored and paid for: nothing below may turn that into an error (a caller would try again, and
    // pay again). What cannot be worked out is left out of the answer instead.
    const used = await this.deps.repo.usedToday(project.id, this.now()).catch(() => null);
    const result: ImageGenerateResult = {
      item: asset,
      generation: {
        ref: target.ref,
        label: described.label,
        quality: req.quality,
        width: asset.width,
        height: asset.height,
        ...(made.costUsd !== undefined ? { costUsd: made.costUsd } : {}),
        ...(used ? { remaining: { draft: Math.max(0, limits.draft - used.draft), final: Math.max(0, limits.final - used.final) } } : {}),
      },
    };
    if (opts.preview) {
      const thumb = await generateThumbnail(marked.buffer, { width: PREVIEW_WIDTH, format: 'webp' }).catch(() => null);
      if (thumb) result.preview = { mimeType: 'image/webp', base64: thumb.buffer.toString('base64') };
    }
    return result;
  }

  // ------------------------------------------------------------------ internals

  /** The model a request runs on: the one it names (from the admin's list), else its quality's. */
  private pick(config: ImageGenConfig | null, req: ImageGenerateRequest): Resolved {
    const routes = effectiveRoutes(config);
    if (req.model) {
      const permitted = new Set<string>([...(config?.allowed ?? []), ...IMAGE_GEN_QUALITIES.flatMap((q) => (routes[q] ? [routes[q]!.ref] : []))]);
      if (!permitted.has(req.model)) {
        const list = [...permitted];
        throw new ImageGenRefused(
          400,
          list.length > 0
            ? `${req.model} is not one of the models this platform allows; name one of: ${list.join(', ')} — or leave the model out and the quality picks it`
            : `${req.model} is not one of the models this platform allows; leave the model out and the quality picks it`,
        );
      }
      return resolve(req.model)!;
    }
    const r = routes[req.quality];
    if (!r) throw new ImageGenRefused(503, `no image model is set up for ${req.quality} images (System Settings → AI Assistant → AI images)`);
    return r;
  }

  /** Reads and reduces the reference images to what the model accepts. */
  private async references(ctx: ProjectContext, slug: string, client: ImageGenClient, target: Resolved, ids: string[]): Promise<ReferenceImage[]> {
    if (ids.length === 0) return [];
    const limits = await client.referenceLimits(target.model, AbortSignal.timeout(LIST_TIMEOUT_MS)).catch(() => null);
    const max = limits?.maxReferences ?? 0;
    if (ids.length > max) {
      throw new ImageGenRefused(
        400,
        max === 0
          ? `${target.ref} does not take reference images; ask for a model that does (get_image_generation lists each model's limit)`
          : `${target.ref} takes at most ${max} reference images`,
      );
    }
    const out: ReferenceImage[] = [];
    for (const id of ids) {
      const bytes = await this.deps.readImage(ctx, slug, id);
      if (!bytes) throw new ImageGenRefused(400, `reference image "${id}" is not an image in this project's media`);
      out.push(await reduceForReference(bytes, limits!.maxSide));
    }
    return out;
  }

  /** The decrypted credentials per service (OpenRouter's own key, or the assistant's when so set). */
  private async credentials(config: ImageGenConfig | null): Promise<ImageGenCredentials> {
    const creds: ImageGenCredentials = {};
    if (config?.cloudflare?.apiToken) creds.cloudflare = { accountId: config.cloudflare.accountId, apiToken: config.cloudflare.apiToken };
    if (config?.openrouter) {
      const key = config.openrouter.useAssistantKey ? await this.deps.assistantOpenRouterKey() : config.openrouter.apiKey;
      if (key) creds.openrouter = { apiKey: key };
    }
    return creds;
  }

  /**
   * The given models as their services list them, with their prices — each service's list read once. `read` names the
   * services whose list could be read; a list that cannot be read leaves its models out, and a price that cannot be
   * read in time leaves the price out.
   */
  private async modelIndex(models: readonly Resolved[]): Promise<{ index: Map<string, ImageGenModelSummary>; read: Set<ImageGenProvider> }> {
    const index = new Map<string, ImageGenModelSummary>();
    const read = new Set<ImageGenProvider>();
    const providers = [...new Set(models.map((r) => r.provider))];
    await Promise.all(
      providers.map(async (p) => {
        const client = this.deps.clients[p];
        let list: ImageGenModelOption[];
        try {
          list = await client.models(AbortSignal.timeout(LIST_TIMEOUT_MS));
        } catch {
          return;
        }
        read.add(p);
        const wanted = new Set(models.filter((r) => r.provider === p).map((r) => r.ref));
        const listed = list.filter((m) => wanted.has(m.ref));
        const unpriced = listed.filter((m) => !m.price).map((m) => modelIdOf(m.ref));
        const { prices } = unpriced.length > 0 ? await client.prices(unpriced, STATUS_PRICES_WAIT_MS).catch(() => NO_PRICES) : NO_PRICES;
        for (const m of listed) {
          const price = m.price ?? prices.get(modelIdOf(m.ref));
          index.set(m.ref, { ref: m.ref, label: m.label, maxReferences: m.maxReferences, ...(price ? { price } : {}) });
        }
      }),
    );
    return { index, read };
  }

  /** The model a request runs on, as its service lists it — refused (nothing claimed yet) when it cannot be. */
  private async describe(r: Resolved): Promise<ImageGenModelSummary> {
    const service = IMAGE_GEN_PROVIDER_LABELS[r.provider];
    let list: ImageGenModelOption[];
    try {
      list = await this.deps.clients[r.provider].models(AbortSignal.timeout(LIST_TIMEOUT_MS));
    } catch {
      throw new ImageGenRefused(503, `${service}'s model list could not be read, so nothing was made; try again in a moment`);
    }
    const found = list.find((m) => m.ref === r.ref);
    if (!found) throw new ImageGenRefused(400, `${r.ref} is not offered by ${service} (any more); an administrator picks another model in ${WHERE}`);
    return { ref: r.ref, label: found.label, maxReferences: found.maxReferences };
  }
}

const NO_PRICES: { prices: ReadonlyMap<string, ImageGenModelPrice>; pending: boolean } = { prices: new Map(), pending: false };

/** The service's own id in a model reference: `openrouter:a/b` → `a/b`. */
function modelIdOf(ref: string): string {
  return ref.slice(ref.indexOf(':') + 1);
}

function isQuality(q: string): q is ImageGenQuality {
  return (IMAGE_GEN_QUALITIES as readonly string[]).includes(q);
}

function resolve(ref: string): Resolved | null {
  const parsed = parseImageGenModelRef(ref);
  return parsed ? { ref, ...parsed } : null;
}

/** Each quality's model: the admin's choice, else the default while Cloudflare is set up. */
function effectiveRoutes(config: ImageGenConfig | null): Record<ImageGenQuality, Resolved | null> {
  const out = {} as Record<ImageGenQuality, Resolved | null>;
  for (const q of IMAGE_GEN_QUALITIES) {
    const chosen = config?.routes[q];
    out[q] = chosen ? resolve(chosen) : config?.cloudflare ? resolve(IMAGE_GEN_DEFAULT_ROUTES[q]) : null;
  }
  return out;
}

/** A file name from the prompt's first words: "a-lighthouse-at-dusk". */
export function fileStem(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stem = words.slice(0, 48).replace(/-[^-]*$/, (m) => (words.length > 48 ? '' : m)).replace(/-+$/, '');
  return stem ? `ai-${stem}` : 'ai-image';
}

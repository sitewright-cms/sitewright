import type { ImageGenAspect, ImageGenModelOption, ImageGenModelPrice, ImageGenQuality } from '@sitewright/schema';
import { priceFromEndpoints, resolutionFor } from './openrouter-pricing.js';
import {
  ImageGenProviderError,
  isDefiniteRefusal,
  serviceMessage,
  parseJson,
  readAnswer,
  smallJson,
  type FetchFn,
  type GenerateInput,
  type GeneratedImage,
  type ImageGenClient,
  type ImageGenCredentials,
  type ReferenceLimits,
} from './types.js';

/**
 * OPENROUTER — its dedicated Image API (`POST /api/v1/images`), which is where new image models are added. The
 * catalog (`GET /api/v1/images/models`) says what each model accepts, so a request carries only the fields its
 * model takes: the aspect ratio, a resolution tier, reference images. Every answer reports its exact cost in USD.
 */

const API = 'https://openrouter.ai/api/v1';
/** How long the model catalog is reused before it is read again. */
const CATALOG_TTL_MS = 10 * 60 * 1000;
/** How long one read of the catalog may take, whoever is waiting for it. */
const CATALOG_TIMEOUT_MS = 15_000;
/** How long a failed read is remembered: a catalog that is down answers at once, not after another timeout. */
const CATALOG_FAILURE_TTL_MS = 60_000;
/**
 * How long a model's published prices are reused. They change rarely, and reading them takes a request per model
 * (the catalog carries none), so an admin opening the model list does not send sixty requests every time.
 */
const PRICES_TTL_MS = 6 * 60 * 60 * 1000;
/** How many models' prices are read at once. */
const PRICES_CONCURRENCY = 6;
/** How long one model's price read may take. */
const PRICE_TIMEOUT_MS = 10_000;
/** Reference images are sent inline (data URIs) — OpenRouter never fetches a URL of ours. */
const REFERENCE_MAX_SIDE = 1536;
/** Attribution headers OpenRouter asks apps to send (as the AI assistant does). Never seen by a site's visitors. */
const ATTRIBUTION = { 'HTTP-Referer': 'https://github.com/sitewright-cms/sitewright', 'X-Title': 'SiteWright' } as const;

interface ParamSpec {
  type?: string;
  values?: unknown[];
  min?: number;
  max?: number;
}

/** A catalog entry, as far as this client reads it. */
export interface OpenRouterImageModel {
  id: string;
  name: string;
  description: string;
  params: Record<string, ParamSpec>;
  references: { min: number; max: number };
}

export class OpenRouterImageClient implements ImageGenClient {
  readonly id = 'openrouter' as const;
  private catalog: { at: number; models: Map<string, OpenRouterImageModel> } | null = null;
  private inflight: Promise<Map<string, OpenRouterImageModel>> | null = null;
  private failed: { at: number; error: ImageGenProviderError } | null = null;
  /** Each model's price, and until when it is reused (a failed read keeps the price held before, for a minute). */
  private readonly priceCache = new Map<string, { price: ImageGenModelPrice | null; until: number }>();
  private readonly priceReads = new Map<string, Promise<ImageGenModelPrice | null>>();
  private priceSlots = 0;
  private readonly priceQueue: Array<() => void> = [];

  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async models(signal?: AbortSignal): Promise<ImageGenModelOption[]> {
    const catalog = await this.readCatalog(signal);
    return [...catalog.values()]
      // A model that NEEDS a source image only edits; it cannot serve a request that is a prompt alone.
      .filter((m) => m.references.min === 0)
      .map((m) => ({
        ref: `openrouter:${m.id}`,
        provider: 'openrouter' as const,
        label: m.name,
        ...(m.description ? { description: m.description } : {}),
        maxReferences: m.references.max,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /**
   * Each model's price per image, from its endpoints (one request per model, {@link PRICES_CONCURRENCY} at a time,
   * each reused for {@link PRICES_TTL_MS}). ★ It answers at once with what it holds — a price past its time too, while
   * a fresh one is read — and waits at most `waitMs` for the prices it does not hold, so a slow OpenRouter never
   * holds up the page asking. The reads go on after it answers and fill the cache; `pending` says some are still
   * running. A read that fails keeps the price held before (read again a minute later).
   */
  async prices(ids: readonly string[], waitMs: number): Promise<{ prices: Map<string, ImageGenModelPrice>; pending: boolean }> {
    const catalog = await this.readCatalog();
    const todo = [...new Set(ids)].filter((id) => catalog.has(id));
    const found = new Map<string, ImageGenModelPrice>();
    /** Reads of prices not held at all — the only ones worth waiting for (a held price past its time answers now). */
    const missing: Array<Promise<void>> = [];
    for (const id of todo) {
      const held = this.priceCache.get(id);
      if (held?.price) found.set(id, held.price);
      if (held && this.now() < held.until) continue;
      const read = this.readPrice(catalog.get(id)!);
      if (!held?.price) {
        missing.push(
          read.then((price) => {
            if (price) found.set(id, price);
          }),
        );
      }
    }
    if (missing.length > 0 && waitMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all(missing), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))]);
      clearTimeout(timer);
    }
    return { prices: new Map(found), pending: todo.some((id) => !found.has(id) && this.priceReads.has(id)) };
  }

  /** Reads one model's price (one read per model at a time, a few models at once) and keeps it. Never rejects. */
  private readPrice(model: OpenRouterImageModel): Promise<ImageGenModelPrice | null> {
    let read = this.priceReads.get(model.id);
    if (!read) {
      read = this.inPriceSlot(async () => {
        let price: ImageGenModelPrice | null = null;
        try {
          const res = await call(this.fetchFn, `${API}/images/models/${model.id}/endpoints`, {
            headers: { ...ATTRIBUTION },
            signal: AbortSignal.timeout(PRICE_TIMEOUT_MS),
          });
          price = priceFromEndpoints(enumValues(model.params.resolution), parseJson(await readAnswer(res, 'OpenRouter', 1024 * 1024)));
        } catch {
          // No price is a missing price, never an error: the model can still be chosen.
        }
        if (price) this.priceCache.set(model.id, { price, until: this.now() + PRICES_TTL_MS });
        else this.priceCache.set(model.id, { price: this.priceCache.get(model.id)?.price ?? null, until: this.now() + CATALOG_FAILURE_TTL_MS });
        return price ?? this.priceCache.get(model.id)!.price;
      }).finally(() => this.priceReads.delete(model.id));
      this.priceReads.set(model.id, read);
    }
    return read;
  }

  /** Runs `work` once fewer than {@link PRICES_CONCURRENCY} price reads are running. */
  private async inPriceSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.priceSlots >= PRICES_CONCURRENCY) await new Promise<void>((resolve) => this.priceQueue.push(resolve));
    else this.priceSlots++;
    try {
      return await work();
    } finally {
      // Hand the slot straight to the next waiting read, or give it back.
      const next = this.priceQueue.shift();
      if (next) next();
      else this.priceSlots--;
    }
  }

  async referenceLimits(model: string, signal?: AbortSignal): Promise<ReferenceLimits | null> {
    const m = (await this.readCatalog(signal)).get(model);
    return m ? { maxReferences: m.references.max, maxSide: REFERENCE_MAX_SIDE } : null;
  }

  async generate(input: GenerateInput, creds: ImageGenCredentials, signal?: AbortSignal): Promise<GeneratedImage> {
    const key = requireKey(creds);
    // ★ The catalog says which size fields the model takes. Without it the image would be made — and charged — in
    // whatever shape the model defaults to, so no catalog means no request (nothing made, nothing charged).
    let catalog: Map<string, OpenRouterImageModel>;
    try {
      catalog = await this.readCatalog(signal);
    } catch {
      throw new ImageGenProviderError("OpenRouter's model list could not be read, so the image could not be sized; nothing was made — try again in a moment", true);
    }
    const model = catalog.get(input.model);
    if (!model) throw new ImageGenProviderError(`OpenRouter does not offer "${input.model}" as an image model (any more); nothing was made`, true);
    if (input.references.length > model.references.max) {
      throw new ImageGenProviderError(`${model.name} takes ${model.references.max === 0 ? 'no' : `at most ${model.references.max}`} reference images`, true);
    }
    const body: Record<string, unknown> = {
      model: input.model,
      prompt: input.prompt,
      n: 1,
      response_format: 'b64_json',
      ...requestShape(model, input.aspect, input.quality),
    };
    if (input.references.length > 0) {
      body.input_references = input.references.map((r) => ({
        type: 'image_url',
        image_url: { url: `data:${r.mime};base64,${r.bytes.toString('base64')}` },
      }));
    }
    const res = await call(this.fetchFn, `${API}/images`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...ATTRIBUTION },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    const json = parseJson(await readAnswer(res, 'OpenRouter')) as { data?: Array<{ b64_json?: unknown }>; usage?: { cost?: unknown } } | null;
    const b64 = json?.data?.[0]?.b64_json;
    if (typeof b64 !== 'string' || b64.length === 0) {
      // A 200 is billed; an answer without a readable image is not a refusal.
      throw new ImageGenProviderError('OpenRouter answered without an image', false, res.status);
    }
    const cost = json?.usage?.cost;
    return { bytes: Buffer.from(b64, 'base64'), ...(typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? { costUsd: cost } : {}) };
  }

  async test(creds: ImageGenCredentials, signal?: AbortSignal): Promise<void> {
    const key = requireKey(creds);
    await call(this.fetchFn, `${API}/key`, { headers: { authorization: `Bearer ${key}`, ...ATTRIBUTION }, ...(signal ? { signal } : {}) });
  }

  /**
   * The catalog, read at most once per {@link CATALOG_TTL_MS}. Concurrent readers share one request, which runs on
   * its OWN deadline (one reader giving up must not fail the others); each reader still stops waiting at its own
   * signal. A failure is remembered for {@link CATALOG_FAILURE_TTL_MS}.
   */
  private async readCatalog(signal?: AbortSignal): Promise<Map<string, OpenRouterImageModel>> {
    if (this.catalog && this.now() - this.catalog.at < CATALOG_TTL_MS) return this.catalog.models;
    if (this.failed && this.now() - this.failed.at < CATALOG_FAILURE_TTL_MS) throw this.failed.error;
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          const res = await call(this.fetchFn, `${API}/images/models`, { headers: { ...ATTRIBUTION }, signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) });
          const json = parseJson(await readAnswer(res, 'OpenRouter', 16 * 1024 * 1024)) as { data?: unknown } | null;
          if (!Array.isArray(json?.data)) throw new ImageGenProviderError('OpenRouter answered without its model list', false, res.status);
          const models = new Map<string, OpenRouterImageModel>();
          for (const raw of json.data) {
            const m = parseModel(raw);
            if (m) models.set(m.id, m);
          }
          this.catalog = { at: this.now(), models };
          this.failed = null;
          return models;
        } catch (err) {
          const error = err instanceof ImageGenProviderError ? err : new ImageGenProviderError('OpenRouter\'s model list could not be read', false);
          this.failed = { at: this.now(), error };
          throw error;
        }
      })().finally(() => {
        this.inflight = null;
      });
    }
    return signal ? untilAborted(this.inflight, signal) : this.inflight;
  }
}

/** `work`, or a rejection as soon as `signal` aborts (the work itself goes on for whoever else awaits it). */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new ImageGenProviderError('OpenRouter did not answer in time', false));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new ImageGenProviderError('OpenRouter did not answer in time', false));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

function requireKey(creds: ImageGenCredentials): string {
  if (!creds.openrouter) throw new ImageGenProviderError('OpenRouter is not set up', true);
  return creds.openrouter.apiKey;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One catalog entry, or null when it is not one this client can use (no id, not an image model). */
export function parseModel(raw: unknown): OpenRouterImageModel | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  if (!/^[A-Za-z0-9@][A-Za-z0-9@._/:-]{0,159}$/.test(id)) return null;
  const params: Record<string, ParamSpec> = {};
  if (isObj(raw.supported_parameters)) {
    for (const [k, v] of Object.entries(raw.supported_parameters)) if (isObj(v)) params[k] = v as ParamSpec;
  }
  const refSpec = params.input_references;
  const max = typeof refSpec?.max === 'number' ? Math.max(0, Math.floor(refSpec.max)) : 0;
  const min = typeof refSpec?.min === 'number' ? Math.max(0, Math.floor(refSpec.min)) : 0;
  return {
    id,
    name: str(raw.name).slice(0, 120) || id,
    description: str(raw.description).replace(/\s+/g, ' ').trim().slice(0, 300),
    params,
    references: { min, max: Math.min(max, 16) },
  };
}

/**
 * The size fields a model takes: its closest aspect ratio, and the resolution tier for the quality (see
 * {@link resolutionFor} — the tier its price is worked out at, too).
 */
export function requestShape(model: OpenRouterImageModel | undefined, aspect: ImageGenAspect, quality: ImageGenQuality): Record<string, string> {
  if (!model) return {};
  const out: Record<string, string> = {};
  const ratios = enumValues(model.params.aspect_ratio).filter((v) => /^\d+:\d+$/.test(v));
  if (ratios.length > 0) out.aspect_ratio = closestRatio(aspect, ratios);
  const tier = resolutionFor(enumValues(model.params.resolution), quality);
  if (tier) out.resolution = tier;
  return out;
}

function enumValues(spec: ParamSpec | undefined): string[] {
  return Array.isArray(spec?.values) ? spec.values.filter((v): v is string => typeof v === 'string') : [];
}

function closestRatio(aspect: ImageGenAspect, ratios: string[]): string {
  if (ratios.includes(aspect)) return aspect;
  const value = (r: string): number => {
    const [w, h] = r.split(':').map(Number) as [number, number];
    return Math.log(w / h);
  };
  const target = value(aspect);
  return ratios.reduce((best, r) => (Math.abs(value(r) - target) < Math.abs(value(best) - target) ? r : best));
}

async function call(fetchFn: FetchFn, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw new ImageGenProviderError('OpenRouter did not answer in time', false);
    throw new ImageGenProviderError(`could not reach OpenRouter (${(err as Error).message})`, false);
  }
  if (res.ok) return res;
  const json = (await smallJson(res, 'OpenRouter')) as { error?: { message?: unknown } } | null;
  const detail = serviceMessage(json?.error?.message);
  if (res.status === 401) throw new ImageGenProviderError('OpenRouter refused the API key (HTTP 401) — check it was copied in full', true, 401);
  if (res.status === 402) {
    throw new ImageGenProviderError(`OpenRouter: the account has too few credits for this image (HTTP 402)${detail ? ` — ${detail}` : ''}`, true, 402);
  }
  throw new ImageGenProviderError(`OpenRouter refused the request (HTTP ${res.status})${detail ? `: ${detail}` : ''}`, isDefiniteRefusal(res.status), res.status);
}

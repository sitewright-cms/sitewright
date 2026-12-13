import type { ImageGenAspect, ImageGenModelOption, ImageGenQuality } from '@sitewright/schema';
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
        priceNote: 'priced per image by OpenRouter; each result reports what it cost',
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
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

/** Resolution tiers in ascending order, as the Image API names them. */
const RESOLUTIONS = ['512', '768', '1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K'];
const WANTED_RESOLUTION: Readonly<Record<ImageGenQuality, string>> = { draft: '1K', final: '2K' };

/** The size fields a model takes: its closest aspect ratio, and the resolution tier nearest the quality's. */
export function requestShape(model: OpenRouterImageModel | undefined, aspect: ImageGenAspect, quality: ImageGenQuality): Record<string, string> {
  if (!model) return {};
  const out: Record<string, string> = {};
  const ratios = enumValues(model.params.aspect_ratio).filter((v) => /^\d+:\d+$/.test(v));
  if (ratios.length > 0) out.aspect_ratio = closestRatio(aspect, ratios);
  const tiers = enumValues(model.params.resolution).filter((v) => RESOLUTIONS.includes(v));
  if (tiers.length > 0) {
    const want = RESOLUTIONS.indexOf(WANTED_RESOLUTION[quality]);
    // The largest tier not above the one wanted, else the smallest there is.
    const sorted = [...tiers].sort((a, b) => RESOLUTIONS.indexOf(a) - RESOLUTIONS.indexOf(b));
    out.resolution = [...sorted].reverse().find((t) => RESOLUTIONS.indexOf(t) <= want) ?? sorted[0]!;
  }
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

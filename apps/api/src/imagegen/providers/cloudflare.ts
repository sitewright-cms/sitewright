import { IMAGE_GEN_QUALITIES, type ImageGenModelOption, type ImageGenModelPrice, type ImageGenQuality } from '@sitewright/schema';
import { dimensionsFor } from '../dimensions.js';
import {
  ImageGenProviderError,
  isDefiniteRefusal,
  serviceMessage,
  type FetchFn,
  type GenerateInput,
  type GeneratedImage,
  type ImageGenClient,
  type ImageGenCredentials,
  type ReferenceLimits,
  parseJson,
  readAnswer,
  smallJson,
} from './types.js';

/**
 * CLOUDFLARE WORKERS AI — over its REST API (`POST /accounts/{id}/ai/run/{model}`), with an API token that has
 * Workers AI permission. Every account gets 10,000 Neurons a day free (reset 00:00 UTC); on the Workers Free plan
 * a call past that fails, on Workers Paid it is billed.
 *
 * The models are a FIXED list, not the live catalog: each model family takes its input differently (FLUX.2 only
 * as multipart form data, the Leonardo models as JSON, one answering raw JPEG and another base64), so a model
 * this client has not been taught cannot be called anyway. Prices are Cloudflare's published per-model rates.
 */

const API = 'https://api.cloudflare.com/client/v4';
const NEURON_USD = 0.011 / 1000;
const FREE_NEURONS_PER_DAY = 10_000;

type InputStyle = 'flux2' | 'json';

interface CloudflareModel {
  label: string;
  description: string;
  style: InputStyle;
  maxSide: number;
  maxReferences: number;
  /** Sent as `steps` (FLUX.2 [dev]) or `num_steps` (Leonardo); absent = the model's own default. */
  steps?: number;
  /** Neurons for one image of `w`×`h` (references are priced on top for the FLUX.2 models; ignored here). */
  neurons(w: number, h: number): number;
}

const tiles = (w: number, h: number): number => Math.ceil(w / 512) * Math.ceil(h / 512);

export const CLOUDFLARE_MODELS: Readonly<Record<string, CloudflareModel>> = {
  '@cf/black-forest-labs/flux-2-klein-4b': {
    label: 'FLUX.2 [klein] 4B',
    description: 'Fast and cheap; takes up to 4 reference images. The default for drafts.',
    style: 'flux2',
    maxSide: 1920,
    maxReferences: 4,
    neurons: (w, h) => 26.05 * tiles(w, h),
  },
  '@cf/black-forest-labs/flux-2-klein-9b': {
    label: 'FLUX.2 [klein] 9B',
    description: 'Sharper and more faithful to the prompt; takes up to 4 reference images. The default for finals.',
    style: 'flux2',
    maxSide: 1920,
    maxReferences: 4,
    neurons: (w, h) => 1363.64 + 181.82 * Math.max(0, Math.ceil((w * h) / 1_048_576) - 1),
  },
  '@cf/black-forest-labs/flux-2-dev': {
    label: 'FLUX.2 [dev]',
    description: 'The largest FLUX.2 model on Workers AI; slow and costly; takes up to 4 reference images.',
    style: 'flux2',
    maxSide: 1920,
    maxReferences: 4,
    steps: 25,
    neurons: (w, h) => 37.5 * tiles(w, h) * 25,
  },
  '@cf/leonardo/phoenix-1.0': {
    label: 'Leonardo Phoenix 1.0',
    description: "Leonardo's model: strong prompt adherence and legible text in images. No reference images.",
    style: 'json',
    maxSide: 2048,
    maxReferences: 0,
    steps: 25,
    neurons: (w, h) => 530 * tiles(w, h) + 10 * 25,
  },
  '@cf/leonardo/lucid-origin': {
    label: 'Leonardo Lucid Origin',
    description: "Leonardo's photorealistic model. No reference images.",
    style: 'json',
    maxSide: 2500,
    maxReferences: 0,
    steps: 30,
    neurons: (w, h) => 636 * tiles(w, h) + 12 * 30,
  },
};

/**
 * What one image of each quality costs past the free daily allowance (on Workers Paid), at the size that quality asks
 * for (1:1), and how many a day the allowance covers were this the only model used.
 */
function cloudflarePrice(m: CloudflareModel): ImageGenModelPrice {
  const perImage = {} as ImageGenModelPrice['perImage'];
  const freePerDay = {} as Record<ImageGenQuality, number>;
  for (const q of IMAGE_GEN_QUALITIES) {
    const { width, height } = dimensionsFor('1:1', q, m.maxSide);
    const neurons = m.neurons(width, height);
    const usd = Math.round(neurons * NEURON_USD * 1_000_000) / 1_000_000;
    perImage[q] = { min: usd, max: usd };
    freePerDay[q] = Math.floor(FREE_NEURONS_PER_DAY / neurons);
  }
  // FLUX.2 charges for each reference image's tiles too (Cloudflare's rate card); that is not worked out here.
  return { perImage, freePerDay, ...(m.style === 'flux2' && m.maxReferences > 0 ? { referencesExtra: true } : {}) };
}

export class CloudflareImageClient implements ImageGenClient {
  readonly id = 'cloudflare' as const;

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  async models(): Promise<ImageGenModelOption[]> {
    return Object.entries(CLOUDFLARE_MODELS).map(([model, m]) => ({
      ref: `cloudflare:${model}`,
      provider: 'cloudflare' as const,
      label: m.label,
      description: m.description,
      maxReferences: m.maxReferences,
      price: cloudflarePrice(m),
    }));
  }

  /** Worked out from the rates, so always known at once (its list carries the same prices). */
  async prices(ids: readonly string[]): Promise<{ prices: Map<string, ImageGenModelPrice>; pending: boolean }> {
    const prices = new Map<string, ImageGenModelPrice>();
    for (const id of ids) {
      const m = CLOUDFLARE_MODELS[id];
      if (m) prices.set(id, cloudflarePrice(m));
    }
    return { prices, pending: false };
  }

  async referenceLimits(model: string): Promise<ReferenceLimits | null> {
    const m = CLOUDFLARE_MODELS[model];
    // FLUX.2 on Workers AI takes reference images up to 512×512.
    return m ? { maxReferences: m.maxReferences, maxSide: 512 } : null;
  }

  async generate(input: GenerateInput, creds: ImageGenCredentials, signal?: AbortSignal): Promise<GeneratedImage> {
    const cf = requireCreds(creds);
    const m = CLOUDFLARE_MODELS[input.model];
    if (!m) throw new ImageGenProviderError(`Cloudflare Workers AI has no model "${input.model}" that this platform can call`, true);
    if (input.references.length > m.maxReferences) {
      throw new ImageGenProviderError(`${m.label} takes ${m.maxReferences === 0 ? 'no' : `at most ${m.maxReferences}`} reference images`, true);
    }
    const { width, height } = dimensionsFor(input.aspect, input.quality, m.maxSide);
    let body: FormData | string;
    const headers: Record<string, string> = { authorization: `Bearer ${cf.apiToken}` };
    if (m.style === 'flux2') {
      // FLUX.2 takes multipart form data even for a prompt alone; references are input_image_0…3.
      const form = new FormData();
      form.append('prompt', input.prompt);
      form.append('width', String(width));
      form.append('height', String(height));
      if (m.steps) form.append('steps', String(m.steps));
      input.references.forEach((r, i) => {
        form.append(`input_image_${i}`, new Blob([new Uint8Array(r.bytes)], { type: r.mime }), `reference-${i}.${r.mime === 'image/png' ? 'png' : 'jpg'}`);
      });
      body = form;
    } else {
      headers['content-type'] = 'application/json';
      body = JSON.stringify({ prompt: input.prompt, width, height, ...(m.steps ? { num_steps: m.steps } : {}) });
    }
    const url = `${API}/accounts/${encodeURIComponent(cf.accountId)}/ai/run/${input.model}`;
    const res = await call(this.fetchFn, url, { method: 'POST', headers, body, ...(signal ? { signal } : {}) });
    return { bytes: await imageFrom(res) };
  }

  async test(creds: ImageGenCredentials, signal?: AbortSignal): Promise<void> {
    const cf = requireCreds(creds);
    // Listing one model needs the same Workers AI permission a generation does, and costs nothing.
    const url = `${API}/accounts/${encodeURIComponent(cf.accountId)}/ai/models/search?per_page=1`;
    const res = await call(this.fetchFn, url, { headers: { authorization: `Bearer ${cf.apiToken}` }, ...(signal ? { signal } : {}) });
    const json = (await smallJson(res, 'Cloudflare Workers AI')) as { success?: unknown } | null;
    if (json?.success !== true) throw new ImageGenProviderError('Cloudflare answered, but not as expected — check the account ID', true, res.status);
  }
}

function requireCreds(creds: ImageGenCredentials): { accountId: string; apiToken: string } {
  if (!creds.cloudflare) throw new ImageGenProviderError('Cloudflare Workers AI is not set up', true);
  return creds.cloudflare;
}

/** One request; a refusal becomes an {@link ImageGenProviderError} in Cloudflare's own words. */
async function call(fetchFn: FetchFn, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw new ImageGenProviderError('Cloudflare Workers AI did not answer in time', false);
    throw new ImageGenProviderError(`could not reach Cloudflare Workers AI (${(err as Error).message})`, false);
  }
  if (res.ok) return res;
  const json = (await smallJson(res, 'Cloudflare Workers AI')) as { errors?: Array<{ code?: number; message?: string }> } | null;
  const first = json?.errors?.[0];
  if (first?.code === 3036 || /daily free allocation/i.test(first?.message ?? '')) {
    throw new ImageGenProviderError(
      "Cloudflare's free daily allowance (10,000 Neurons) is used up. It renews at 00:00 UTC; on the Workers Paid plan the account keeps going and is billed.",
      true,
      res.status,
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new ImageGenProviderError(`Cloudflare refused the API token (HTTP ${res.status}) — it needs Workers AI permission on this account`, true, res.status);
  }
  const detail = serviceMessage(first?.message);
  throw new ImageGenProviderError(
    `Cloudflare Workers AI refused the request (HTTP ${res.status})${detail ? `: ${detail}` : ''}`,
    isDefiniteRefusal(res.status),
    res.status,
  );
}

/** The image in a Workers AI answer: raw image bytes (Phoenix) or base64 in `result.image` (the rest). */
async function imageFrom(res: Response): Promise<Buffer> {
  const type = res.headers.get('content-type') ?? '';
  const body = await readAnswer(res, 'Cloudflare Workers AI');
  if (type.startsWith('image/')) return body;
  const json = parseJson(body) as { result?: { image?: unknown }; image?: unknown } | null;
  const b64 = json?.result?.image ?? json?.image;
  if (typeof b64 !== 'string' || b64.length === 0) {
    // It answered 200 and charged for it, but the answer holds no image we can read.
    throw new ImageGenProviderError('Cloudflare Workers AI answered without an image', false, res.status);
  }
  return Buffer.from(b64, 'base64');
}

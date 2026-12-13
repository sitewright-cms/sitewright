import type { ImageGenAspect, ImageGenModelOption, ImageGenModelPrice, ImageGenProvider, ImageGenQuality } from '@sitewright/schema';

/** The fetch surface the clients use (tests pass a fake). */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** A reference image, already reduced to what the service accepts. */
export interface ReferenceImage {
  bytes: Buffer;
  mime: 'image/png' | 'image/jpeg';
}

export interface GenerateInput {
  /** The service's own model id (the part after `cloudflare:` / `openrouter:`). */
  model: string;
  prompt: string;
  quality: ImageGenQuality;
  aspect: ImageGenAspect;
  references: ReferenceImage[];
}

export interface GeneratedImage {
  bytes: Buffer;
  /** What the service reported it charged, in USD, when it reports it. */
  costUsd?: number;
}

/** The credentials a client needs, decrypted. */
export interface ImageGenCredentials {
  cloudflare?: { accountId: string; apiToken: string };
  openrouter?: { apiKey: string };
}

/**
 * A failed call to an image service.
 *
 * `definite` says whether the service certainly made (and charged) nothing: it refused the request (a 4xx), or
 * the request never left. Only then is the day's claim given back — a timeout, a network error or a 5xx may mean
 * the image was made and paid for, so the claim stays (see `imageGenerations`).
 */
export class ImageGenProviderError extends Error {
  constructor(
    message: string,
    readonly definite: boolean,
    /** The service's HTTP status, when the failure was one. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ImageGenProviderError';
  }
}

/** The bytes of a reference image for one model: how large it may be on its longer side. */
export interface ReferenceLimits {
  maxReferences: number;
  maxSide: number;
}

export interface ImageGenClient {
  readonly id: ImageGenProvider;
  /** The models this service offers (Cloudflare: a fixed list; OpenRouter: its live catalog). */
  models(signal?: AbortSignal): Promise<ImageGenModelOption[]>;
  /** The reference limits of one model, or null when the model is not one this service offers. */
  referenceLimits(model: string, signal?: AbortSignal): Promise<ReferenceLimits | null>;
  /**
   * What an image costs on each of the given models (the service's own ids), where its prices are known — waiting at
   * most `waitMs` for those still being read. A model missing from the answer has no known price (yet: `pending`).
   */
  prices(models: readonly string[], waitMs: number): Promise<{ prices: Map<string, ImageGenModelPrice>; pending: boolean }>;
  generate(input: GenerateInput, creds: ImageGenCredentials, signal?: AbortSignal): Promise<GeneratedImage>;
  /** Checks the credentials with a call that costs nothing. Throws an {@link ImageGenProviderError} when refused. */
  test(creds: ImageGenCredentials, signal?: AbortSignal): Promise<void>;
}

/** A short, single-line excerpt of a service's own error text (never our request, which holds the key). */
export function serviceMessage(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Whether an HTTP status means the service refused outright (nothing made, nothing charged). */
export function isDefiniteRefusal(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408;
}

/** The most an image service's answer may be: an image as base64 inside JSON, past any image the media library keeps. */
export const MAX_ANSWER_BYTES = 64 * 1024 * 1024;

/**
 * A successful answer's body, read up to `maxBytes`. Whatever goes wrong here happens AFTER the service ran — and
 * charged — so the failure is never definite: the day's slot stays used.
 */
export async function readAnswer(res: Response, service: string, maxBytes = MAX_ANSWER_BYTES): Promise<Buffer> {
  const tooLarge = (): ImageGenProviderError =>
    new ImageGenProviderError(`${service} answered with more than ${Math.round(maxBytes / (1024 * 1024))} MB`, false, res.status);
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof ImageGenProviderError) throw err;
    throw new ImageGenProviderError(`${service}'s answer was cut off (${(err as Error).message})`, false, res.status);
  }
  return Buffer.concat(chunks, total);
}

/** A JSON body read by {@link readAnswer}, or null when it is not JSON. */
export function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/** A small JSON body — an error, a credential check — read up to 1 MB; null when it is not JSON or cannot be read. */
export async function smallJson(res: Response, service: string): Promise<unknown> {
  try {
    return parseJson(await readAnswer(res, service, 1024 * 1024));
  } catch {
    return null;
  }
}

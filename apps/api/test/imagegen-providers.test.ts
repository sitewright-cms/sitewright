import { describe, expect, it, vi } from 'vitest';
import { CloudflareImageClient } from '../src/imagegen/providers/cloudflare.js';
import { OpenRouterImageClient, parseModel, requestShape } from '../src/imagegen/providers/openrouter.js';
import { priceFromEndpoints, resolutionFor } from '../src/imagegen/providers/openrouter-pricing.js';
import { ImageGenProviderError, type FetchFn } from '../src/imagegen/providers/types.js';
import { dimensionsFor } from '../src/imagegen/dimensions.js';

/**
 * The two image services' clients against faked HTTP, shaped as their docs describe them (Cloudflare Workers AI REST,
 * December 2026; OpenRouter's dedicated Image API, June 2026). What matters most: what each request carries, and
 * whether a failure is DEFINITE (nothing made, the day's slot goes back) or not (it may have been made and charged).
 */

const IMG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64');
const CF = { cloudflare: { accountId: 'a'.repeat(32), apiToken: 'cf-token' } };
const OR = { openrouter: { apiKey: 'or-key' } };

interface Seen {
  url: string;
  init: RequestInit | undefined;
}

function fake(answer: (url: string, init?: RequestInit) => Response | Promise<Response>): { fetch: FetchFn; seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url, init });
      return answer(url, init);
    },
  };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function refusal(p: Promise<unknown>): Promise<ImageGenProviderError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ImageGenProviderError);
  return err as ImageGenProviderError;
}

describe('sizes', () => {
  it('asks for the aspect at the quality’s pixel count, in 16-pixel steps, within the model’s longest side', () => {
    expect(dimensionsFor('1:1', 'draft', 1920)).toEqual({ width: 1024, height: 1024 });
    // 2 MP of 16:9 is 1931×1086: the 1920 side limit takes it to 1920×1080, then 16-pixel steps to 1920×1088.
    expect(dimensionsFor('16:9', 'final', 1920)).toEqual({ width: 1920, height: 1088 });
    const wide = dimensionsFor('21:9', 'final', 1920);
    expect(wide.width).toBe(1920);
    expect(Math.abs(wide.width / wide.height - 21 / 9)).toBeLessThan(0.03);
    for (const [w, h] of [Object.values(dimensionsFor('9:16', 'draft', 1920)), Object.values(dimensionsFor('2:3', 'final', 2048))]) {
      expect(w! % 16).toBe(0);
      expect(h! % 16).toBe(0);
    }
  });
});

describe('Cloudflare Workers AI', () => {
  it('sends a FLUX.2 model multipart form data — prompt, size and every reference as input_image_N — and reads base64', async () => {
    const f = fake(() => json({ result: { image: IMG.toString('base64') }, success: true, errors: [], messages: [] }));
    const client = new CloudflareImageClient(f.fetch);
    const out = await client.generate(
      {
        model: '@cf/black-forest-labs/flux-2-klein-4b',
        prompt: 'a lighthouse at dusk',
        quality: 'draft',
        aspect: '16:9',
        references: [{ bytes: IMG, mime: 'image/png' }, { bytes: IMG, mime: 'image/jpeg' }],
      },
      CF,
    );
    expect(out.bytes.equals(IMG)).toBe(true);
    expect(out.costUsd).toBeUndefined();
    const { url, init } = f.seen[0]!;
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`);
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer cf-token');
    // multipart: fetch sets the boundary itself, so no content-type of ours
    expect((init!.headers as Record<string, string>)['content-type']).toBeUndefined();
    const form = init!.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('prompt')).toBe('a lighthouse at dusk');
    const { width, height } = dimensionsFor('16:9', 'draft', 1920);
    expect(form.get('width')).toBe(String(width));
    expect(form.get('height')).toBe(String(height));
    expect(form.get('steps')).toBeNull(); // klein is distilled: it takes no step count
    expect((form.get('input_image_0') as Blob).type).toBe('image/png');
    expect((form.get('input_image_1') as Blob).type).toBe('image/jpeg');
    expect(form.get('input_image_2')).toBeNull();
  });

  it('sends a Leonardo model JSON, and reads the raw JPEG it answers with', async () => {
    const f = fake(() => new Response(IMG, { status: 200, headers: { 'content-type': 'image/jpeg' } }));
    const out = await new CloudflareImageClient(f.fetch).generate(
      { model: '@cf/leonardo/phoenix-1.0', prompt: 'sign that reads OPEN', quality: 'final', aspect: '1:1', references: [] },
      CF,
    );
    expect(out.bytes.equals(IMG)).toBe(true);
    const body = JSON.parse(f.seen[0]!.init!.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ prompt: 'sign that reads OPEN', num_steps: 25 });
    expect(body.width).toBe(body.height);
  });

  it('refuses references a model does not take, and a model it does not know, before any request', async () => {
    const f = fake(() => json({}));
    const client = new CloudflareImageClient(f.fetch);
    const err = await refusal(
      client.generate({ model: '@cf/leonardo/lucid-origin', prompt: 'x', quality: 'draft', aspect: '1:1', references: [{ bytes: IMG, mime: 'image/png' }] }, CF),
    );
    expect(err.definite).toBe(true);
    expect(err.message).toContain('no reference images');
    expect((await refusal(client.generate({ model: '@cf/foo/bar', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF))).definite).toBe(true);
    expect(f.seen).toHaveLength(0);
  });

  it('tells a used-up free allowance (code 3036) apart, and classes refusals as definite and errors as not', async () => {
    const run = (res: Response) =>
      refusal(new CloudflareImageClient(fake(() => res).fetch).generate({ model: '@cf/black-forest-labs/flux-2-klein-4b', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF));
    const allowance = await run(json({ success: false, errors: [{ code: 3036, message: 'You have used up your daily free allocation of 10,000 neurons.' }] }, 429));
    expect(allowance).toMatchObject({ definite: true, status: 429 });
    expect(allowance.message).toContain('00:00 UTC');
    const token = await run(json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, 401));
    expect(token.definite).toBe(true);
    expect(token.message).toContain('Workers AI permission');
    const bad = await run(json({ success: false, errors: [{ code: 5006, message: 'Prompt was flagged' }] }, 400));
    expect(bad).toMatchObject({ definite: true, status: 400 });
    expect(bad.message).toContain('Prompt was flagged');
    expect((await run(json({ success: false, errors: [] }, 500))).definite).toBe(false);
    // 200 without an image: it ran (and charged) — not a refusal.
    expect((await run(json({ success: true, result: {} }))).definite).toBe(false);
  });

  it('a network failure or a timeout is not definite', async () => {
    const down = new CloudflareImageClient(async () => {
      throw new TypeError('fetch failed');
    });
    const err = await refusal(down.generate({ model: '@cf/black-forest-labs/flux-2-klein-4b', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF));
    expect(err.definite).toBe(false);
    const ctl = new AbortController();
    ctl.abort();
    const slow = new CloudflareImageClient(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    const timedOut = await refusal(slow.generate({ model: '@cf/black-forest-labs/flux-2-klein-4b', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF, ctl.signal));
    expect(timedOut).toMatchObject({ definite: false });
    expect(timedOut.message).toContain('in time');
  });

  it('tests a token by listing one model (free), and lists its fixed models with what they cost', async () => {
    const f = fake(() => json({ success: true, result: [{ name: 'x' }] }));
    const client = new CloudflareImageClient(f.fetch);
    await client.test(CF);
    expect(f.seen[0]!.url).toContain('/ai/models/search?per_page=1');
    const models = await client.models();
    const klein = models.find((m) => m.ref === 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b')!;
    expect(klein).toMatchObject({ provider: 'cloudflare', maxReferences: 4 });
    expect(models.find((m) => m.ref.endsWith('phoenix-1.0'))!.maxReferences).toBe(0);
  });

  it('prices each quality at the size it asks for (past the free allowance), and how many the allowance covers', async () => {
    const client = new CloudflareImageClient(fake(() => json({})).fetch);
    const klein = (await client.models()).find((m) => m.ref === 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b')!;
    // A draft is 1024×1024 = 4 tiles of 512² × 26.05 Neurons; a final 1456×1456 = 9 tiles. $0.011 per 1,000 Neurons.
    expect(klein.price).toEqual({
      perImage: { draft: { min: 0.001146, max: 0.001146 }, final: { min: 0.002579, max: 0.002579 } },
      freePerDay: { draft: 95, final: 42 },
      referencesExtra: true, // FLUX.2 bills each reference's tiles too, by an amount not worked out here
    });
    const { prices, pending } = await client.prices(['@cf/black-forest-labs/flux-2-klein-4b', '@cf/nobody/unknown']);
    expect(pending).toBe(false);
    expect([...prices.keys()]).toEqual(['@cf/black-forest-labs/flux-2-klein-4b']);
    expect(prices.get('@cf/black-forest-labs/flux-2-klein-4b')).toEqual(klein.price);
    expect((await client.models()).find((m) => m.ref.endsWith('phoenix-1.0'))!.price!.referencesExtra).toBeUndefined();
  });
});

/** Pricing rows as OpenRouter's `/images/models/{id}/endpoints` publishes them (copied from its answers, December 2026). */
const row = (billable: string, unit: string, cost_usd: number, variant?: string) => ({ billable, unit, cost_usd, ...(variant ? { variant } : {}) });
const endpoints = (...pricings: Array<Array<ReturnType<typeof row>>>) => ({ id: 'x', endpoints: pricings.map((pricing) => ({ provider_name: 'p', pricing })) });
const FLUX3_TIERS = ['768', '1K', '1.5K', '2K', '4K'];

describe('OpenRouter prices', () => {
  it('asks a draft for the largest tier up to 1K (cheap), a final for the smallest from 1.5K up (large enough)', () => {
    expect(resolutionFor(FLUX3_TIERS, 'draft')).toBe('1K');
    expect(resolutionFor(FLUX3_TIERS, 'final')).toBe('1.5K');
    // No 1.5K: a final goes UP to 2K rather than down to a draft's size.
    expect(resolutionFor(['1K', '2K', '4K'], 'final')).toBe('2K');
    expect(resolutionFor(['2K', '4K'], 'draft')).toBe('2K');
    expect(resolutionFor(['512', '1K'], 'final')).toBe('1K');
    expect(resolutionFor([], 'final')).toBeNull();
    expect(resolutionFor(['huge'], 'draft')).toBeNull();
  });

  it('prices each quality at the tier it asks for', () => {
    const flux3 = endpoints([
      row('output_image', 'image', 0.041, '768'),
      row('output_image', 'image', 0.048, '1k'),
      row('output_image', 'image', 0.07, '1.5k'),
      row('output_image', 'image', 0.1, '2k'),
      row('output_image', 'image', 0.607, '4k'),
    ]);
    expect(priceFromEndpoints(FLUX3_TIERS, flux3)).toEqual({ perImage: { draft: { min: 0.048, max: 0.048 }, final: { min: 0.07, max: 0.07 } } });
    // The same answer wrapped in `data` reads the same.
    expect(priceFromEndpoints(FLUX3_TIERS, { data: flux3 })).toEqual(priceFromEndpoints(FLUX3_TIERS, flux3));
  });

  it('a quality this platform never sends ("low_", "high_") makes a range; a row without a variant prices the other tiers', () => {
    const flux31 = endpoints([
      row('output_image', 'image', 0.0075, 'low_1k'),
      row('output_image', 'image', 0.015, 'high_1k'),
      row('output_image', 'image', 0.012, 'low_1.5k'),
      row('output_image', 'image', 0.021, 'high_1.5k'),
    ]);
    expect(priceFromEndpoints(['1K', '1.5K', '2K'], flux31)!.perImage).toEqual({ draft: { min: 0.0075, max: 0.015 }, final: { min: 0.012, max: 0.021 } });
    const riverflow = endpoints([row('output_image', 'image', 0.02), row('output_image', 'image', 0.04, '2k'), row('output_image', 'image', 0.33, '4k')]);
    expect(priceFromEndpoints(['1K', '2K', '4K'], riverflow)!.perImage).toEqual({ draft: { min: 0.02, max: 0.02 }, final: { min: 0.04, max: 0.04 } });
  });

  it('an option that may apply ("style_references", a surcharge) raises only the top of the range', () => {
    const krea = endpoints([
      row('output_image', 'image', 0.06),
      row('output_image', 'image', 0.065, 'style_references'),
      row('output_image', 'image', 0.07, 'moodboards'),
      row('output_image', 'request', 0.02, 'high_thinking_surcharge'),
    ]);
    expect(priceFromEndpoints(['1K'], krea)!.perImage.draft).toEqual({ min: 0.06, max: 0.09 });
  });

  it('prices per megapixel at the tier’s size (about 1 MP without one), adds units up, and spans several endpoints', () => {
    expect(priceFromEndpoints([], endpoints([row('output_image', 'megapixel', 0.03)]))!.perImage.final).toEqual({ min: 0.03, max: 0.03 });
    // 1.5K is 1536² ≈ 2.36 MP.
    expect(priceFromEndpoints(['1.5K'], endpoints([row('output_image', 'megapixel', 0.03)]))!.perImage.final).toEqual({ min: 0.070779, max: 0.070779 });
    // FLUX.2 klein 4B: one endpoint charges $0.014 an image plus $0.001 a megapixel, the other $0.014 a megapixel.
    const klein = endpoints(
      [row('output_image', 'image', 0.014), row('output_image', 'megapixel', 0.001), row('input_image', 'image', 0.001)],
      [row('output_image', 'megapixel', 0.014)],
    );
    expect(priceFromEndpoints([], klein)).toEqual({ perImage: { draft: { min: 0.014, max: 0.015 }, final: { min: 0.014, max: 0.015 } }, perReference: { min: 0, max: 0.001 } });
  });

  it('a token price is not known up front; reference charges are counted, fonts and tokens are not', () => {
    const gemini = endpoints([row('input_image', 'token', 0.000002), row('output_image', 'token', 0.00012)]);
    expect(priceFromEndpoints(['1K', '2K'], gemini)).toEqual({ perImage: { draft: null, final: null }, byTokens: true });
    const riverflow = endpoints([row('output_image', 'image', 0.02), row('input_font', 'image', 0.03), row('input_reference', 'image', 0.2)]);
    expect(priceFromEndpoints(['1K'], riverflow)!.perReference).toEqual({ min: 0.2, max: 0.2 });
    // One endpoint per image, another by tokens: which one serves is not known, so neither is the price.
    expect(priceFromEndpoints([], endpoints([row('output_image', 'image', 0.04)], [row('output_image', 'token', 0.00003)]))!.perImage.draft).toBeNull();
  });

  it('★ priced per tier but not for the tier asked for: unknown — never a price that leaves that charge out', () => {
    // The catalog offers 1.5K, the price table only 1k and 2k; a per-megapixel fee alone must not pass for the price.
    const gap = endpoints([row('output_image', 'image', 0.02, '1k'), row('output_image', 'image', 0.05, '2k'), row('output_image', 'megapixel', 0.001)]);
    const price = priceFromEndpoints(['1K', '1.5K', '2K'], gap)!;
    expect(price.perImage.draft).toEqual({ min: 0.021049, max: 0.021049 }); // $0.02 + 1.05 MP × $0.001
    expect(price.perImage.final).toBeNull();
    expect(price.byTokens).toBeUndefined();
  });

  it('an answer without a priced endpoint has no price', () => {
    expect(priceFromEndpoints(['1K'], { endpoints: [] })).toBeNull();
    expect(priceFromEndpoints(['1K'], { endpoints: [{ pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 'free' }] }] })).toBeNull();
    expect(priceFromEndpoints(['1K'], null)).toBeNull();
    expect(priceFromEndpoints(['1K'], 'nope')).toBeNull();
  });

  it('reads each model’s prices once per six hours, a few at a time; an unreadable price is left out and read again a minute later', async () => {
    let now = 0;
    let inFlight = 0;
    let most = 0;
    const many = { data: Array.from({ length: 14 }, (_, i) => ({ id: `acme/m${i}`, name: `M${i}`, supported_parameters: {} })) };
    let failing = true;
    const f = fake(async (url) => {
      if (url.endsWith('/images/models')) return json(many);
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      if (url.includes('/acme/m13/') && failing) return json({ error: { message: 'down' } }, 503);
      return json(endpoints([row('output_image', 'image', 0.01)]));
    });
    const client = new OpenRouterImageClient(f.fetch, () => now);
    const ids = [...many.data.map((m) => m.id), 'not/in-the-catalog'];
    const first = (await client.prices(ids, 10_000)).prices;
    expect(first.size).toBe(13);
    expect(first.has('acme/m13')).toBe(false);
    expect(most).toBeLessThanOrEqual(6);
    expect(f.seen.filter((s) => s.url === 'https://openrouter.ai/api/v1/images/models/acme/m0/endpoints')).toHaveLength(1);
    expect(f.seen.some((s) => s.url.includes('not/in-the-catalog'))).toBe(false);

    failing = false;
    const reads = (): number => f.seen.filter((s) => s.url.endsWith('/endpoints')).length;
    const before = reads();
    now += 30_000;
    expect((await client.prices(ids, 10_000)).prices.size).toBe(13);
    expect(reads()).toBe(before);
    now += 31_000;
    expect((await client.prices(ids, 10_000)).prices.size).toBe(14);
    expect(reads()).toBe(before + 1);
    now += 6 * 60 * 60 * 1000;
    // Every price is past its time: the held ones answer at once, and all fourteen are read again behind them.
    const stale = await client.prices(ids, 10_000);
    expect(stale.prices.size).toBe(14);
    await vi.waitFor(() => expect(reads()).toBe(before + 1 + 14));
    expect(most).toBeLessThanOrEqual(6);
  });

  it('★ a failed refresh keeps the price held before; a price past its time is answered at once while it is read again', async () => {
    let now = 0;
    let down = false;
    let slow = false;
    const f = fake(async (url) => {
      if (url.endsWith('/images/models')) return json(CATALOG);
      if (slow) await new Promise((r) => setTimeout(r, 300));
      return down ? json({ error: { message: 'down' } }, 503) : json(endpoints([row('output_image', 'image', 0.03)]));
    });
    const client = new OpenRouterImageClient(f.fetch, () => now);
    const id = 'black-forest-labs/flux.2-pro';
    expect((await client.prices([id], 5_000)).prices.get(id)!.perImage.final).toEqual({ min: 0.03, max: 0.03 });
    now += 6 * 60 * 60 * 1000 + 1;
    down = true;
    expect((await client.prices([id], 5_000)).prices.get(id)!.perImage.final).toEqual({ min: 0.03, max: 0.03 });
    // Not asking OpenRouter again for a minute, and the held price still answers.
    const reads = f.seen.filter((s) => s.url.endsWith('/endpoints')).length;
    expect((await client.prices([id], 5_000)).prices.has(id)).toBe(true);
    expect(f.seen.filter((s) => s.url.endsWith('/endpoints'))).toHaveLength(reads);
    // A slow refresh does not hold the answer up: the held price comes back at once.
    now += 61_000;
    down = false;
    slow = true;
    const started = Date.now();
    const answer = await client.prices([id], 5_000);
    expect(Date.now() - started).toBeLessThan(200);
    expect(answer).toMatchObject({ pending: false });
    expect(answer.prices.has(id)).toBe(true);
  });

  it('answers with the prices it has when the caller stops waiting', async () => {
    const f = fake(async (url) => {
      if (url.endsWith('/images/models')) return json(CATALOG);
      if (url.includes('gemini')) await new Promise((r) => setTimeout(r, 200));
      return json(endpoints([row('output_image', 'image', 0.03)]));
    });
    const client = new OpenRouterImageClient(f.fetch);
    await client.models();
    const ids = ['google/gemini-2.5-flash-image', 'black-forest-labs/flux.2-pro'];
    const early = await client.prices(ids, 80);
    expect([...early.prices.keys()]).toEqual(['black-forest-labs/flux.2-pro']);
    expect(early.pending).toBe(true);
    // The read went on; asked again (without waiting), the price is there.
    await new Promise((r) => setTimeout(r, 250));
    const later = await client.prices(ids, 0);
    expect(later.pending).toBe(false);
    expect(later.prices.size).toBe(2);
  });
});

const CATALOG = {
  data: [
    {
      id: 'google/gemini-2.5-flash-image',
      name: 'Google: Nano Banana',
      description: 'Gemini image model.',
      supported_parameters: { aspect_ratio: { type: 'enum', values: ['1:1', '16:9', '9:16', '4:3', '3:4'] }, input_references: { type: 'range', min: 0, max: 3 } },
    },
    {
      id: 'black-forest-labs/flux.2-pro',
      name: 'FLUX.2 Pro',
      supported_parameters: { resolution: { type: 'enum', values: ['1K', '2K', '4K'] }, aspect_ratio: { type: 'enum', values: ['1:1', '3:2', '2:3'] } },
    },
    { id: 'acme/editor-only', name: 'Edits only', supported_parameters: { input_references: { type: 'range', min: 1, max: 1 } } },
    { id: 'bad id with spaces', name: 'nope' },
  ],
};

describe('OpenRouter', () => {
  it('reads the catalog: text-to-image models only, with each one’s reference limit', async () => {
    const f = fake(() => json(CATALOG));
    const models = await new OpenRouterImageClient(f.fetch).models();
    expect(models.map((m) => m.ref)).toEqual(['openrouter:black-forest-labs/flux.2-pro', 'openrouter:google/gemini-2.5-flash-image']);
    expect(models.find((m) => m.label === 'Google: Nano Banana')!.maxReferences).toBe(3);
    expect(f.seen[0]!.url).toBe('https://openrouter.ai/api/v1/images/models');
  });

  it('sends only the size fields a model takes: its closest aspect ratio, and the resolution tier for the quality', () => {
    const nano = parseModel(CATALOG.data[0])!;
    const flux = parseModel(CATALOG.data[1])!;
    expect(requestShape(nano, '16:9', 'final')).toEqual({ aspect_ratio: '16:9' });
    expect(requestShape(nano, '21:9', 'draft')).toEqual({ aspect_ratio: '16:9' });
    expect(requestShape(flux, '16:9', 'final')).toEqual({ aspect_ratio: '3:2', resolution: '2K' });
    expect(requestShape(flux, '1:1', 'draft')).toEqual({ aspect_ratio: '1:1', resolution: '1K' });
    expect(requestShape(undefined, '1:1', 'draft')).toEqual({});
  });

  it('generates through the Image API: b64 answer, reported cost, references as data URIs', async () => {
    const f = fake((url) =>
      url.endsWith('/images/models') ? json(CATALOG) : json({ created: 1, data: [{ b64_json: IMG.toString('base64'), media_type: 'image/png' }], usage: { cost: 0.039 } }),
    );
    const out = await new OpenRouterImageClient(f.fetch).generate(
      { model: 'google/gemini-2.5-flash-image', prompt: 'same cat, as a watercolour', quality: 'final', aspect: '4:3', references: [{ bytes: IMG, mime: 'image/png' }] },
      OR,
    );
    expect(out).toMatchObject({ costUsd: 0.039 });
    expect(out.bytes.equals(IMG)).toBe(true);
    const gen = f.seen.find((s) => s.url === 'https://openrouter.ai/api/v1/images')!;
    const headers = gen.init!.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer or-key');
    const body = JSON.parse(gen.init!.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'google/gemini-2.5-flash-image', n: 1, response_format: 'b64_json', aspect_ratio: '4:3' });
    expect(body.resolution).toBeUndefined();
    expect(body.input_references).toEqual([{ type: 'image_url', image_url: { url: `data:image/png;base64,${IMG.toString('base64')}` } }]);
  });

  it('refuses more references than the model takes, before generating', async () => {
    const f = fake(() => json(CATALOG));
    const err = await refusal(
      new OpenRouterImageClient(f.fetch).generate(
        { model: 'black-forest-labs/flux.2-pro', prompt: 'x', quality: 'draft', aspect: '1:1', references: [{ bytes: IMG, mime: 'image/png' }] },
        OR,
      ),
    );
    expect(err).toMatchObject({ definite: true });
    expect(f.seen.every((s) => s.url.endsWith('/images/models'))).toBe(true);
  });

  it('classes 401/402/4xx as definite, 5xx and an imageless 200 as not; a missing catalog only drops the size fields', async () => {
    const gen = (res: Response) =>
      refusal(new OpenRouterImageClient(fake((url) => (url.endsWith('/images/models') ? json(CATALOG) : res)).fetch).generate({ model: 'google/gemini-2.5-flash-image', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, OR));
    expect((await gen(json({ error: { code: 401, message: 'No auth' } }, 401))).message).toContain('API key');
    const credits = await gen(json({ error: { code: 402, message: 'Insufficient credits' } }, 402));
    expect(credits).toMatchObject({ definite: true, status: 402 });
    expect((await gen(json({ error: { code: 403, message: 'flagged by moderation' } }, 403))).definite).toBe(true);
    expect((await gen(json({ error: { code: 502, message: 'provider down' } }, 502))).definite).toBe(false);
    expect((await gen(json({ data: [] }))).definite).toBe(false);

  });

  it('★ without its model list it sends nothing — an image it cannot size would still be charged', async () => {
    let now = 0;
    const noCatalog = fake((url) => (url.endsWith('/images/models') ? json({ error: { message: 'down' } }, 503) : json({ data: [{ b64_json: IMG.toString('base64') }] })));
    const client = new OpenRouterImageClient(noCatalog.fetch, () => now);
    const input = { model: 'google/gemini-2.5-flash-image', prompt: 'x', quality: 'draft' as const, aspect: '16:9' as const, references: [] };
    const err = await refusal(client.generate(input, OR));
    expect(err.definite).toBe(true);
    expect(err.message).toContain('nothing was made');
    expect(noCatalog.seen.some((s) => s.url === 'https://openrouter.ai/api/v1/images')).toBe(false);
    // The failure is remembered for a minute: a list that is down answers at once, without another request.
    await refusal(client.models());
    expect(noCatalog.seen).toHaveLength(1);
    now += 61_000;
    await refusal(client.models());
    expect(noCatalog.seen).toHaveLength(2);
    // A model the list does not (or no longer) offers is refused the same way.
    const listed = fake((url) => (url.endsWith('/images/models') ? json(CATALOG) : json({ data: [{ b64_json: IMG.toString('base64') }] })));
    const gone = await refusal(new OpenRouterImageClient(listed.fetch).generate({ ...input, model: 'acme/retired-model' }, OR));
    expect(gone.definite).toBe(true);
    expect(listed.seen.some((s) => s.url === 'https://openrouter.ai/api/v1/images')).toBe(false);
  });

  it('one reader giving up does not fail the others sharing the catalog read', async () => {
    let answer!: (r: Response) => void;
    const f = fake(() => new Promise<Response>((resolve) => (answer = resolve)));
    const client = new OpenRouterImageClient(f.fetch);
    const impatient = new AbortController();
    const first = client.models(impatient.signal);
    const second = client.models();
    impatient.abort();
    expect((await refusal(first)).message).toContain('in time');
    answer(json(CATALOG));
    expect((await second).length).toBe(2);
    expect(f.seen).toHaveLength(1);
  });

  it('★ reads an answer only up to its cap, and a cut-off or oversized answer is never definite (it was charged)', async () => {
    const huge = new Response('x', { status: 200, headers: { 'content-type': 'application/json', 'content-length': String(65 * 1024 * 1024) } });
    const big = await refusal(
      new CloudflareImageClient(fake(() => huge).fetch).generate({ model: '@cf/black-forest-labs/flux-2-klein-4b', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF),
    );
    expect(big).toMatchObject({ definite: false });
    expect(big.message).toContain('more than 64 MB');
    const cut = new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"result":{"image":"'));
          c.error(new Error('socket hang up'));
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
    const broken = await refusal(
      new CloudflareImageClient(fake(() => cut).fetch).generate({ model: '@cf/black-forest-labs/flux-2-klein-4b', prompt: 'x', quality: 'draft', aspect: '1:1', references: [] }, CF),
    );
    expect(broken).toMatchObject({ definite: false });
    expect(broken.message).toContain('cut off');
  });

  it('reads the catalog once per ten minutes, sharing one request between concurrent readers', async () => {
    let now = 0;
    const f = fake(() => json(CATALOG));
    const client = new OpenRouterImageClient(f.fetch, () => now);
    await Promise.all([client.models(), client.models(), client.referenceLimits('google/gemini-2.5-flash-image')]);
    expect(f.seen).toHaveLength(1);
    now += 9 * 60_000;
    await client.models();
    expect(f.seen).toHaveLength(1);
    now += 2 * 60_000;
    await client.models();
    expect(f.seen).toHaveLength(2);
  });

  it('tests a key with GET /key', async () => {
    const f = fake(() => json({ data: { label: 'x' } }));
    await new OpenRouterImageClient(f.fetch).test(OR);
    expect(f.seen[0]!.url).toBe('https://openrouter.ai/api/v1/key');
    const bad = await refusal(new OpenRouterImageClient(fake(() => json({ error: { message: 'bad' } }, 401)).fetch).test(OR));
    expect(bad.definite).toBe(true);
  });
});

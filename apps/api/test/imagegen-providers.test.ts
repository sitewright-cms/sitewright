import { describe, expect, it } from 'vitest';
import { CloudflareImageClient } from '../src/imagegen/providers/cloudflare.js';
import { OpenRouterImageClient, parseModel, requestShape } from '../src/imagegen/providers/openrouter.js';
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
    expect(klein.priceNote).toMatch(/about 9\d a day/);
    expect(models.find((m) => m.ref.endsWith('phoenix-1.0'))!.maxReferences).toBe(0);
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

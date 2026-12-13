import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ImageAsset, ImageGenAdminView, ImageGenerateResult, ImageGenModelsView, ProjectImageGenView } from '@sitewright/schema';
import { aiSourceTypeOf, imageSize, renderTrustedSvgToPng } from '@sitewright/image-pipeline';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { addProjectMember, registerAccount } from '../src/repo/accounts.js';
import { ImageGenRepository } from '../src/imagegen/repo.js';
import type { Database } from '../src/db/client.js';

/**
 * Image generation end to end, against a fake Cloudflare and a fake OpenRouter: who sets it up, who switches it on
 * (★ only a person in the editor — never a token, so never an agent), the daily limits and their claims, and the
 * stored image: an ordinary media asset that records how it was made and carries the AI marker in its files.
 */

let app: FastifyInstance;
let base: string;
let db: Database;
let calls: Array<{ url: string; init?: RequestInit }>;
let sends: string[] = [];
/** What the fake Cloudflare answers next (default: an image). */
let cfAnswer: () => Response;
let png: Buffer;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const OR_CATALOG = {
  data: [
    {
      id: 'google/gemini-2.5-flash-image',
      name: 'Google: Nano Banana',
      supported_parameters: { aspect_ratio: { type: 'enum', values: ['1:1', '16:9'] }, input_references: { type: 'range', min: 0, max: 3 } },
    },
  ],
};

async function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  calls.push({ url, ...(init ? { init } : {}) });
  if (url.startsWith('https://api.cloudflare.com/')) {
    if (url.includes('/ai/models/search')) return json({ success: true, result: [] });
    return cfAnswer();
  }
  if (url === 'https://openrouter.ai/api/v1/images/models') return json(OR_CATALOG);
  if (url === 'https://openrouter.ai/api/v1/images/models/google/gemini-2.5-flash-image/endpoints') {
    return json({ id: 'google/gemini-2.5-flash-image', endpoints: [{ pricing: [{ billable: 'output_image', unit: 'image', cost_usd: 0.039 }] }] });
  }
  if (url === 'https://openrouter.ai/api/v1/images') return json({ data: [{ b64_json: png.toString('base64') }], usage: { cost: 0.039 } });
  if (url === 'https://openrouter.ai/api/v1/key') return json({ data: {} });
  return json({ error: 'unexpected' }, 404);
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'sw-imagegen-'));
  calls = [];
  png = await renderTrustedSvgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#2a6"/></svg>', 800, 600);
  cfAnswer = () => json({ success: true, result: { image: png.toString('base64') } });
  db = await makeTestDb();
  app = await createApp({
    db,
    previewRoot: join(base, 'preview'),
    mediaRoot: join(base, 'media'),
    publishRoot: join(base, 'sites'),
    cookieSecret: 'imagegen-test-secret',
    encryptionKey: randomBytes(32),
    rankTickMs: 0,
    socialTickMs: 0,
    imageGenFetch: fakeFetch,
  });
  // Every reply.send, by request. A route that answers twice shows up here — Fastify itself only logs a warning once
  // the first answer has ended, and a second send racing the async onSend hooks has crashed the process before.
  sends = [];
  app.addHook('onRequest', async (req, reply) => {
    const send = reply.send.bind(reply);
    reply.send = ((payload?: unknown) => {
      sends.push(`${req.method} ${req.url}`);
      return send(payload);
    }) as typeof reply.send;
  });
  await app.ready();
  ctx = await cast();
});
afterEach(async () => {
  await app.close();
  await rm(base, { recursive: true, force: true });
});

let ctx: Awaited<ReturnType<typeof cast>>;

async function cast() {
  const login = async (email: string, role?: 'admin' | 'developer') => {
    const { userId } = await registerAccount(db, email, 'Pw-secret-1', role ? { platformRole: role } : {});
    const r = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } });
    return { id: userId, t: r.cookies.find((c) => c.name === 'sw_session')!.value };
  };
  const [admin, dev, client] = await Promise.all([
    login('admin@agency.test', 'admin'),
    login('dev@agency.test', 'developer'),
    login('owner@client.test'),
  ]);
  const created = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: dev.t }, payload: { name: 'Plumbers', slug: 'plumbers' } });
  const pid = (created.json() as { project: { id: string } }).project.id;
  await addProjectMember(db, client.id, pid, 'owner');
  // An agent's token: a project API key the developer mints (what an MCP connection uses).
  const key = await app.inject({
    method: 'POST',
    url: `/projects/${pid}/api-keys`,
    cookies: { sw_session: dev.t },
    payload: { name: 'agent', role: 'member', expiresInDays: 30, capabilities: ['content:read', 'content:write'] },
  });
  expect(key.statusCode, key.body).toBe(201);
  return { admin, dev, client, pid, token: (key.json() as { token: string }).token };
}

const as = (t: string) => ({ cookies: { sw_session: t } });
const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

async function setUp(payload: Record<string, unknown> = {}): Promise<ImageGenAdminView> {
  const r = await app.inject({
    method: 'PUT',
    url: '/admin/image-generation',
    ...as(ctx.admin.t),
    payload: { cloudflare: { accountId: 'ab'.repeat(16), apiToken: 'cf-secret-token' }, ...payload },
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as ImageGenAdminView;
}

/** Agency staff (the developer) switch it on — the default way it happens. */
async function switchOn(t = ctx.dev.t): Promise<ProjectImageGenView> {
  const r = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...as(t), payload: { enabled: true } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as ProjectImageGenView;
}

function generate(payload: Record<string, unknown>, auth: object = as(ctx.client.t), query = '') {
  return app.inject({ method: 'POST', url: `/projects/${ctx.pid}/images/generate${query}`, ...auth, payload });
}

async function status(auth: object = as(ctx.dev.t)): Promise<ProjectImageGenView> {
  const r = await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/image-generation`, ...auth });
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as ProjectImageGenView;
}

describe('setting it up (instance admin)', () => {
  it('stores the services with secrets encrypted and shown only as presence; nobody else may read or change it', async () => {
    const view = await setUp({ openrouter: { apiKey: 'or-secret-key' }, routes: { final: 'openrouter:google/gemini-2.5-flash-image' } });
    expect(view.cloudflare).toEqual({ accountId: 'ab'.repeat(16), hasToken: true });
    expect(view.openrouter).toEqual({ hasKey: true, useAssistantKey: false });
    expect(view.routes).toEqual({ final: 'openrouter:google/gemini-2.5-flash-image' });
    const read = await app.inject({ method: 'GET', url: '/admin/image-generation', ...as(ctx.admin.t) });
    expect(read.body).not.toContain('cf-secret-token');
    expect(read.body).not.toContain('or-secret-key');
    // A save without the secrets keeps them.
    const again = await setUp({ cloudflare: { accountId: 'ab'.repeat(16) } });
    expect(again.cloudflare!.hasToken).toBe(true);
    expect(again.openrouter!.hasKey).toBe(true);
    for (const t of [ctx.dev.t, ctx.client.t]) {
      expect((await app.inject({ method: 'GET', url: '/admin/image-generation', ...as(t) })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: '/admin/image-generation', ...as(t), payload: {} })).statusCode).toBe(403);
    }
  });

  it('refuses a model of a service that is not set up, and a Cloudflare model it cannot call', async () => {
    const r = await app.inject({
      method: 'PUT',
      url: '/admin/image-generation',
      ...as(ctx.admin.t),
      payload: { cloudflare: { accountId: 'ab'.repeat(16), apiToken: 't' }, routes: { final: 'openrouter:google/gemini-2.5-flash-image' } },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('OpenRouter');
    const unknown = await app.inject({
      method: 'PUT',
      url: '/admin/image-generation',
      ...as(ctx.admin.t),
      payload: { cloudflare: { accountId: 'ab'.repeat(16), apiToken: 't' }, allowed: ['cloudflare:@cf/someone/else'] },
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('"use the assistant’s key" needs the assistant to run on OpenRouter with one', async () => {
    const r = await app.inject({ method: 'PUT', url: '/admin/image-generation', ...as(ctx.admin.t), payload: { openrouter: { useAssistantKey: true } } });
    expect(r.statusCode).toBe(400);
    const ai = await app.inject({
      method: 'PUT',
      url: '/admin/settings',
      ...as(ctx.admin.t),
      payload: { ai: { enabled: true, provider: 'openrouter', apiKey: 'assistant-or-key', model: 'some/model' } },
    });
    expect(ai.statusCode, ai.body).toBe(200);
    const view = await setUp({ cloudflare: null, openrouter: { useAssistantKey: true }, routes: { draft: 'openrouter:google/gemini-2.5-flash-image', final: 'openrouter:google/gemini-2.5-flash-image' } });
    expect(view).toMatchObject({ assistantHasOpenRouterKey: true, openrouter: { hasKey: false, useAssistantKey: true }, cloudflare: null });
    await switchOn();
    const made = await generate({ prompt: 'a copper pipe', quality: 'final' });
    expect(made.statusCode, made.body).toBe(201);
    const sent = calls.find((c) => c.url === 'https://openrouter.ai/api/v1/images')!;
    expect((sent.init!.headers as Record<string, string>).authorization).toBe('Bearer assistant-or-key');
  });

  it('tests a service’s credentials, and lists the models to pick from', async () => {
    await setUp({ openrouter: { apiKey: 'k' } });
    const t = await app.inject({ method: 'POST', url: '/admin/image-generation/test', ...as(ctx.admin.t), payload: { provider: 'cloudflare' } });
    expect(t.json()).toEqual({ ok: true });
    const models = (await app.inject({ method: 'GET', url: '/admin/image-generation/models', ...as(ctx.admin.t) })).json() as { models: Array<{ ref: string }> };
    expect(models.models.map((m) => m.ref)).toEqual(expect.arrayContaining(['cloudflare:@cf/black-forest-labs/flux-2-klein-4b', 'openrouter:google/gemini-2.5-flash-image']));
  });

  it('lists each model with its price per image, and what its images have cost here on average', async () => {
    await setUp({ openrouter: { apiKey: 'k' }, allowed: ['openrouter:google/gemini-2.5-flash-image'] });
    await switchOn();
    for (const prompt of ['a sign', 'a door']) {
      const made = await generate({ prompt, quality: 'final', model: 'openrouter:google/gemini-2.5-flash-image' });
      expect(made.statusCode, made.body).toBe(201);
    }
    expect((await generate({ prompt: 'a sketch' })).statusCode).toBe(201); // Cloudflare reports no cost: nothing to average
    const view = (await app.inject({ method: 'GET', url: '/admin/image-generation/models', ...as(ctx.admin.t) })).json() as ImageGenModelsView;
    const nano = view.models.find((m) => m.ref === 'openrouter:google/gemini-2.5-flash-image')!;
    expect(nano.price).toEqual({ perImage: { draft: { min: 0.039, max: 0.039 }, final: { min: 0.039, max: 0.039 } } });
    expect(nano.paid).toEqual({ final: { averageUsd: 0.039, images: 2 } });
    const klein = view.models.find((m) => m.ref === 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b')!;
    expect(klein.price?.freePerDay).toEqual({ draft: 95, final: 42 });
    expect(klein.paid).toBeUndefined();
  });

  it('a project’s view prices its models, and marks one its service no longer lists', async () => {
    await setUp({ openrouter: { apiKey: 'k' }, routes: { final: 'openrouter:acme/retired-model' }, allowed: ['openrouter:google/gemini-2.5-flash-image'] });
    const view = await status();
    expect(view.models.draft?.price?.perImage.draft).toEqual({ min: 0.001146, max: 0.001146 });
    expect(view.models.allowed[0]).toMatchObject({ ref: 'openrouter:google/gemini-2.5-flash-image', price: { perImage: { final: { min: 0.039, max: 0.039 } } } });
    expect(view.models.allowed[0]!.offered).toBeUndefined();
    expect(view.models.final).toMatchObject({ ref: 'openrouter:acme/retired-model', offered: false });
  });
});

describe('the project switch — the agency decides (a project with its own agent key: its members too)', () => {
  it('is off until agency staff switch it on in the editor; the view says who did, and when', async () => {
    await setUp();
    expect(await status()).toMatchObject({ enabled: false, available: true, canSwitch: true });
    const on = await switchOn();
    expect(on).toMatchObject({ enabled: true, changedBy: 'dev@agency.test' });
    expect(Date.parse(on.changedAt!)).toBeGreaterThan(Date.now() - 60_000);
    expect(on.models.draft).toMatchObject({ ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 [klein] 4B', maxReferences: 4 });
    expect(on.today).toEqual({ draft: { used: 0, limit: 40 }, final: { used: 0, limit: 10 } });
  });

  it('★ a client — even the project’s owner — may not switch it, and is not shown who did', async () => {
    await setUp();
    await switchOn();
    const forClient = await status(as(ctx.client.t));
    expect(forClient).toMatchObject({ enabled: true, canSwitch: false });
    expect(forClient.changedBy).toBeUndefined();
    const refused = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...as(ctx.client.t), payload: { enabled: false } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toContain('only your agency (an admin or a developer)');
    expect((await status()).enabled).toBe(true);
  });

  it('★ a project with its OWN agent key lets its members switch it — a key that is off does not count', async () => {
    await setUp();
    const own = (enabled: boolean) =>
      app.inject({
        method: 'PUT',
        url: `/projects/${ctx.pid}/ai-config`,
        ...as(ctx.client.t),
        payload: { enabled, provider: 'openrouter', model: 'some/model', apiKey: 'project-own-key' },
      });
    expect((await own(false)).statusCode).toBe(200);
    expect((await status(as(ctx.client.t))).canSwitch).toBe(false);
    expect((await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...as(ctx.client.t), payload: { enabled: true } })).statusCode).toBe(403);
    expect((await own(true)).statusCode).toBe(200);
    expect((await status(as(ctx.client.t))).canSwitch).toBe(true);
    expect(await switchOn(ctx.client.t)).toMatchObject({ enabled: true, changedBy: 'owner@client.test' });
    // …still never through a token.
    const viaToken = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...bearer(ctx.token), payload: { enabled: false } });
    expect(viaToken.statusCode).toBe(403);
  });

  it('★ no token can switch it — not an agent’s, not a member token — in either direction; a token only reads it', async () => {
    await setUp();
    const viaToken = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...bearer(ctx.token), payload: { enabled: true } });
    expect(viaToken.statusCode).toBe(403);
    expect((await status(bearer(ctx.token))).enabled).toBe(false);
    expect((await status(bearer(ctx.token))).canSwitch).toBe(false);
    await switchOn();
    const forAgent = await status(bearer(ctx.token));
    expect(forAgent.enabled).toBe(true);
    expect(forAgent.changedBy).toBeUndefined(); // the member's address stays in the editor
    const offViaToken = await app.inject({ method: 'PUT', url: `/projects/${ctx.pid}/image-generation`, ...bearer(ctx.token), payload: { enabled: false } });
    expect(offViaToken.statusCode).toBe(403);
    expect((await status()).enabled).toBe(true);
  });

  it('while it is off, generating is refused with what to do — and no service is called', async () => {
    await setUp();
    const r = await generate({ prompt: 'a lighthouse' }, bearer(ctx.token));
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toContain('The agency (an admin or a developer) switches it on');
    expect(r.json().error).toContain('cannot be switched on from here');
    expect(calls.filter((c) => c.url.includes('/ai/run/'))).toHaveLength(0);
  });

  it('says it is unavailable until the instance has a service', async () => {
    const s = await status();
    expect(s.available).toBe(false);
    expect(s.unavailableReason).toContain('System Settings');
  });
});

describe('generating', () => {
  it('an agent makes a draft: stored as media in ai-images, recording how it was made, and its files carry the AI marker', async () => {
    await setUp();
    await switchOn();
    const r = await generate({ prompt: 'A lighthouse at dusk, flat illustration', aspect: '16:9', alt: 'Lighthouse' }, bearer(ctx.token), '?preview=1');
    expect(r.statusCode, r.body).toBe(201);
    expect(sends.filter((s) => s.includes('/images/generate'))).toHaveLength(1); // answered ONCE
    const out = r.json() as ImageGenerateResult;
    expect(out.item).toMatchObject({ kind: 'image', folder: 'ai-images', alt: 'Lighthouse', filename: 'ai-a-lighthouse-at-dusk-flat-illustration.png' });
    expect(out.item.generated).toMatchObject({ provider: 'cloudflare', model: '@cf/black-forest-labs/flux-2-klein-4b', quality: 'draft', prompt: 'A lighthouse at dusk, flat illustration' });
    expect(out.generation).toMatchObject({ ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 [klein] 4B', quality: 'draft', remaining: { draft: 39, final: 10 } });
    expect(out.preview?.mimeType).toBe('image/webp');
    expect(await aiSourceTypeOf(Buffer.from(out.preview!.base64, 'base64'))).toBe('trainedAlgorithmicMedia');

    // The stored original carries the marker…
    const stored = (await readdir(join(base, 'media', 'plumbers'))).find((n) => n.startsWith(`${out.item.id}-`))!;
    const original = await readFile(join(base, 'media', 'plumbers', stored));
    expect(await aiSourceTypeOf(original)).toBe('trainedAlgorithmicMedia');
    // …and so does a size served to the site.
    const served = await app.inject({ method: 'GET', url: `${(out.item as ImageAsset).url}?size=sm&format=webp` });
    expect(served.statusCode).toBe(200);
    expect(await aiSourceTypeOf(served.rawPayload)).toBe('trainedAlgorithmicMedia');
    // A media list read shows the record.
    const listed = (await app.inject({ method: 'GET', url: `/projects/${ctx.pid}/media`, ...as(ctx.client.t) })).json() as { items: ImageAsset[] };
    expect(listed.items.find((a) => a.id === out.item.id)!.generated!.quality).toBe('draft');
  });

  it('a final uses the final model; a reference image of the project goes along, reduced', async () => {
    await setUp();
    await switchOn();
    const ref = (await generate({ prompt: 'a red van' })).json() as ImageGenerateResult;
    const r = await generate({ prompt: 'the same van, at night', quality: 'final', aspect: '3:2', referenceImages: [ref.item.id] });
    expect(r.statusCode, r.body).toBe(201);
    const run = calls.filter((c) => c.url.includes('/ai/run/')).at(-1)!;
    expect(run.url).toContain('@cf/black-forest-labs/flux-2-klein-9b');
    const form = run.init!.body as FormData;
    const sent = form.get('input_image_0') as Blob;
    expect(sent).toBeTruthy();
    const size = await imageSize(Buffer.from(await sent.arrayBuffer()));
    expect(Math.max(size.width, size.height)).toBe(512); // the 800×600 original, reduced to Workers AI's 512
    const missing = await generate({ prompt: 'x', referenceImages: ['nope-not-here'] });
    expect(missing.statusCode).toBe(400);
  });

  it('a request may name a model only from the admin’s list', async () => {
    await setUp({ openrouter: { apiKey: 'k' }, allowed: ['openrouter:google/gemini-2.5-flash-image'] });
    await switchOn();
    const named = await generate({ prompt: 'a sign that reads OPEN', model: 'openrouter:google/gemini-2.5-flash-image' });
    expect(named.statusCode, named.body).toBe(201);
    expect((named.json() as ImageGenerateResult).generation.costUsd).toBe(0.039);
    const notListed = await generate({ prompt: 'x', model: 'cloudflare:@cf/leonardo/phoenix-1.0' });
    expect(notListed.statusCode).toBe(400);
    expect(notListed.json().error).toContain('openrouter:google/gemini-2.5-flash-image');
    // The default models count as listed (they are what the qualities use).
    const byDefault = await generate({ prompt: 'x', model: 'cloudflare:@cf/black-forest-labs/flux-2-klein-9b' });
    expect(byDefault.statusCode, byDefault.body).toBe(201);
  });

  it('★ a model the service does not offer, or a list it cannot read, is refused BEFORE a slot is taken', async () => {
    await setUp({ openrouter: { apiKey: 'k' }, routes: { draft: 'openrouter:acme/retired-model' } });
    await switchOn();
    const gone = await generate({ prompt: 'x' });
    expect(gone.statusCode).toBe(400);
    expect(gone.json().error).toContain('not offered by OpenRouter');
    expect((await status()).today.draft.used).toBe(0);
    expect(calls.some((c) => c.url === 'https://openrouter.ai/api/v1/images')).toBe(false);
  });

  it('a save that leaves the models or the limits out keeps them', async () => {
    await setUp({ routes: { final: 'cloudflare:@cf/leonardo/phoenix-1.0' }, allowed: ['cloudflare:@cf/leonardo/lucid-origin'], dailyLimits: { draft: 7, final: 3 } });
    const r = await app.inject({ method: 'PUT', url: '/admin/image-generation', ...as(ctx.admin.t), payload: { cloudflare: { accountId: 'ab'.repeat(16) } } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ routes: { final: 'cloudflare:@cf/leonardo/phoenix-1.0' }, allowed: ['cloudflare:@cf/leonardo/lucid-origin'], dailyLimits: { draft: 7, final: 3 } });
  });

  it('stops at the daily limit for the quality; finals count separately', async () => {
    await setUp({ dailyLimits: { draft: 2, final: 1 } });
    await switchOn();
    expect((await generate({ prompt: 'one' })).statusCode).toBe(201);
    expect((await generate({ prompt: 'two' })).statusCode).toBe(201);
    const third = await generate({ prompt: 'three' });
    expect(third.statusCode).toBe(429);
    expect(third.json().error).toContain('00:00 UTC');
    expect((await generate({ prompt: 'a final', quality: 'final' })).statusCode).toBe(201);
    expect((await status()).today).toEqual({ draft: { used: 2, limit: 2 }, final: { used: 1, limit: 1 } });
  });

  it('a definite refusal gives the day’s slot back; a server error keeps it (the image may have been made)', async () => {
    await setUp({ dailyLimits: { draft: 5, final: 1 } });
    await switchOn();
    cfAnswer = () => json({ success: false, errors: [{ code: 3036, message: 'You have used up your daily free allocation of 10,000 neurons.' }] }, 429);
    const used = await generate({ prompt: 'x' });
    expect(used.statusCode).toBe(503); // the platform's account ran dry — never this project's own limit (a 429)
    expect(used.json().error).toContain('free daily allowance');
    expect((await status()).today.draft.used).toBe(0);
    cfAnswer = () => json({ success: false, errors: [] }, 500);
    const broken = await generate({ prompt: 'x' });
    expect(broken.statusCode).toBe(502);
    expect(broken.json().error).toContain('may still have been made');
    expect((await status()).today.draft.used).toBe(1);
  });
});

describe('the claim (repository)', () => {
  it('★ two claims at once cannot both take the last slot — the count is inside the insert', async () => {
    const repo = new ImageGenRepository(db);
    const claim = () => repo.claim({ projectId: ctx.pid, userId: ctx.client.id, actor: 'agent', quality: 'draft', provider: 'cloudflare', model: 'm', limit: 1 });
    // No await between them: a count-then-insert would let both read 0.
    const results = await Promise.all([claim(), claim(), claim()]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
    expect((await repo.usedToday(ctx.pid)).draft).toBe(1);
    await repo.release(results.find((r) => r !== null)!);
    expect((await repo.usedToday(ctx.pid)).draft).toBe(0);
  });

  it('a deleted project takes its switch and its claims with it', async () => {
    await setUp();
    await switchOn();
    expect((await generate({ prompt: 'x' })).statusCode).toBe(201);
    const { ProjectRepository } = await import('../src/repo/projects.js');
    await new ProjectRepository(db).remove(ctx.pid);
    const repo = new ImageGenRepository(db);
    expect(await repo.getProject(ctx.pid)).toBeNull();
    expect((await repo.usedToday(ctx.pid)).draft).toBe(0);
  });
});

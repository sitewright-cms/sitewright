import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createSitewrightMcpServer, SitewrightClient, type BridgeAuth, type FetchLike } from '@sitewright/mcp';
import { imageSize, renderTrustedSvgToPng } from '@sitewright/image-pipeline';
import { createApp, type AppOptions } from '../src/http/app.js';
import { registerAccount } from '../src/repo/accounts.js';
import { loadSeedBundle } from '../src/seed-bundle.js';
import { MediaStorage } from '../src/media/storage.js';
import { RenderPool } from '../src/render/render-pool.js';
import { makeTestDb } from './helpers.js';

/**
 * A real API with the Northwind fixture imported, and the MCP server connected to it the way an agent's
 * bridge is: a project key, `introspect()`, and every tool call going through the real routes (over
 * `app.inject`, so no port is opened). What a tool returns here is what an agent would be sent.
 */
export interface McpToolHarness {
  readonly app: FastifyInstance;
  readonly mcp: Client;
  readonly projectId: string;
  call(name: string, args?: Record<string, unknown>): Promise<ToolSize>;
  close(): Promise<void>;
}

type Block = { type: string; text?: string; data?: string; mimeType?: string };

/** One tool result, measured the way it lands in a model's context. */
export interface ToolSize {
  readonly isError: boolean;
  readonly text: string;
  readonly textChars: number;
  readonly images: ReadonlyArray<{ width: number; height: number; bytes: number; mimeType: string }>;
  /** Text at ~4 characters a token, plus each image at Claude's pixel rate (see {@link imageTokens}). */
  readonly tokens: number;
}

/**
 * What one image costs a Claude model: it is scaled to fit 1568px on its long edge and about 1.15
 * megapixels, then billed at width × height / 750 tokens. An estimate, used the same way before and
 * after a change, so a comparison holds even where the absolute figure is rough.
 */
export function imageTokens(width: number, height: number): number {
  let w = width;
  let h = height;
  const edge = Math.max(w, h);
  if (edge > 1568) {
    w = (w * 1568) / edge;
    h = (h * 1568) / edge;
  }
  const maxPixels = 1_150_000;
  if (w * h > maxPixels) {
    const s = Math.sqrt(maxPixels / (w * h));
    w *= s;
    h *= s;
  }
  return Math.ceil((w * h) / 750);
}

export async function measure(raw: unknown): Promise<ToolSize> {
  // callTool's result type is a union across protocol versions; only `content` and `isError` matter here.
  const result = raw as { content?: unknown; isError?: unknown };
  const blocks = (result.content ?? []) as Block[];
  const text = blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('\n');
  const images = await Promise.all(
    blocks
      .filter((b) => b.type === 'image' && b.data)
      .map(async (b) => {
        const buf = Buffer.from(b.data!, 'base64');
        const dim = await imageSize(buf);
        return { width: dim.width, height: dim.height, bytes: buf.length, mimeType: b.mimeType ?? '' };
      }),
  );
  const tokens = Math.ceil(text.length / 4) + images.reduce((n, i) => n + imageTokens(i.width, i.height), 0);
  return { isError: result.isError === true, text, textChars: text.length, images, tokens };
}

const BUNDLE_DIR = fileURLToPath(new URL('./fixtures/northwind-bundle', import.meta.url));
/** Renders for real through the built engine (the production worker, as a forkable .mjs). */
const RENDER_WORKER = fileURLToPath(new URL('./fixtures/blocks-render-worker.mjs', import.meta.url));

/** The image service's fake: Cloudflare answers every generation with this picture. */
async function fakeImageService(png: Buffer): Promise<NonNullable<AppOptions['imageGenFetch']>> {
  const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  return (async (url: string) => {
    if (url.includes('/ai/models/search')) return json({ success: true, result: [] });
    if (url.startsWith('https://api.cloudflare.com/')) return json({ success: true, result: { image: png.toString('base64') } });
    return new Response('{"error":"unexpected"}', { status: 404 });
  }) as NonNullable<AppOptions['imageGenFetch']>;
}

export async function makeMcpToolHarness(options: Partial<AppOptions> = {}): Promise<McpToolHarness> {
  const base = await mkdtemp(join(tmpdir(), 'sw-mcp-tools-'));
  try {
    return await startHarness(base, options);
  } catch (err) {
    // A setup that fails half-way must not leave its temp dir behind (the run's leak check would trip).
    await rm(base, { recursive: true, force: true });
    throw err;
  }
}

async function startHarness(base: string, options: Partial<AppOptions>): Promise<McpToolHarness> {
  const png = await renderTrustedSvgToPng(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768"><rect width="1024" height="768" fill="#2a6"/><circle cx="512" cy="384" r="200" fill="#fd4"/></svg>',
    1024,
    768,
  );
  const db = await makeTestDb();
  const app = await createApp({
    db,
    previewRoot: join(base, 'preview'),
    mediaRoot: join(base, 'media'),
    publishRoot: join(base, 'sites'),
    encryptionKey: randomBytes(32),
    maintenanceSweepMs: 0,
    bookingReminderMs: 0,
    scheduleTickMs: 0,
    rankTickMs: 0,
    socialTickMs: 0,
    imageGenFetch: await fakeImageService(png),
    renderPool: new RenderPool({ size: 1, workerPath: RENDER_WORKER }),
    ...options,
  } as AppOptions);
  await app.ready();
  try {

    const email = 'agency@tools.test';
    await registerAccount(db, email, 'Pw-secret-1', { platformRole: 'admin' });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } });
    const cookies = { sw_session: login.cookies.find((c) => c.name === 'sw_session')!.value };
    const ask = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
      const r = await app.inject({ method, url, cookies, ...(payload !== undefined ? { payload: payload as object } : {}) });
      if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode}: ${r.body.slice(0, 300)}`);
      return r.json() as Record<string, unknown>;
    };

    // The Northwind fixture: three languages, datasets, forms, a blog and a shop — a real site's shape.
    const { bundle } = await loadSeedBundle(BUNDLE_DIR);
    const slug = 'northwind';
    const projectId = ((await ask('POST', '/projects', { name: bundle.project.name, slug })).project as { id: string }).id;
    await ask('POST', `/projects/${projectId}/import`, {
      ...bundle,
      project: {
        identity: bundle.project.identity,
        website: { ...bundle.project.website, siteUrl: 'https://northwind.example' },
        settings: bundle.project.settings,
      },
    });
    const storage = new MediaStorage(join(base, 'media'));
    const mediaDir = join(BUNDLE_DIR, 'media');
    for (const assetId of await readdir(mediaDir)) {
      const assetDir = join(mediaDir, assetId);
      for (const entry of await readdir(assetDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const rel = join(entry.parentPath ?? assetDir, entry.name).slice(assetDir.length + 1).replaceAll('\\', '/');
        await storage.importAssetFile(slug, assetId, rel, await readFile(join(assetDir, rel)));
      }
    }
    // AI images on, so generate_image has something to answer with.
    await ask('PUT', '/admin/image-generation', { cloudflare: { accountId: 'ab'.repeat(16), apiToken: 'cf-test-token' } });
    await ask('PUT', `/projects/${projectId}/image-generation`, { enabled: true });

    const key = await ask('POST', `/projects/${projectId}/api-keys`, {
      name: 'agent',
      role: 'owner',
      expiresInDays: 1,
      capabilities: ['content:read', 'content:write', 'content:delete', 'publish'],
    });
    const token = key.token as string;

    const origin = 'http://tools.test';
    const fetchImpl: FetchLike = async (input, init) => {
      const u = new URL(input);
      const r = await app.inject({
        method: (init?.method ?? 'GET') as 'GET',
        url: `${u.pathname}${u.search}`,
        headers: init?.headers ?? {},
        ...(init?.body !== undefined ? { payload: typeof init.body === 'string' ? init.body : Buffer.from(init.body) } : {}),
      });
      return { ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, statusText: r.statusMessage, text: async () => r.body };
    };
    const client = new SitewrightClient(origin, async () => token, fetchImpl);
    const scope = await client.introspect();
    const auth: BridgeAuth = {
      interactive: false,
      token: async () => token,
      forceRefresh: async () => token,
      beginLogin: () => {
        throw new Error('not interactive');
      },
    };
    const server = createSitewrightMcpServer(client, { scope }, auth);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: 'tool-sizes', version: '0' });
    await Promise.all([server.connect(serverSide), mcp.connect(clientSide)]);

    return {
      app,
      mcp,
      projectId,
      async call(name, args = {}) {
        return measure(await mcp.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }));
      },
      async close() {
        await mcp.close();
        await app.close();
        await rm(base, { recursive: true, force: true });
      },
    };
  } catch (err) {
    await app.close();
    throw err;
  }
}

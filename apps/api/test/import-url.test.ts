import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../src/db/client.js';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { registerAccount } from '../src/repo/accounts.js';
import { pinnedFetchDetailed, type PinnedResult } from '../src/import/pinned-fetch.js';

// A tiny but valid 1x1 PNG — enough for the sharp pipeline to decode and optimize.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==',
  'base64',
);

let app: FastifyInstance;
let db: Database;
let mediaRoot: string;

/**
 * The route's outbound is `pinnedFetchDetailed` (connect-pinned, SSRF-validated) — NOT global `fetch`,
 * which is exactly the point: pinning bypasses `fetch` so a hostname cannot resolve public-then-private
 * between the guard and the connection. So these tests inject the fetcher rather than stubbing a global.
 * The guard itself (which addresses are refused, per redirect hop) is unit-tested in pinned-fetch.test.ts;
 * here we pin down how the route MAPS each outcome to a status + message.
 */
type Fetcher = typeof pinnedFetchDetailed;
const fetcherReturning = (result: PinnedResult): Fetcher => vi.fn(async () => result) as unknown as Fetcher;
const ok = (body: Buffer, contentType: string): PinnedResult => ({
  ok: true,
  status: 200,
  contentType,
  bytes: new Uint8Array(body),
});

async function makeApp(importUrlFetch: Fetcher): Promise<void> {
  app = await createApp({ db, mediaRoot, importUrlFetch });
  await app.ready();
}

beforeEach(async () => {
  mediaRoot = await mkdtemp(join(tmpdir(), 'sw-importurl-'));
  db = await makeTestDb();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  if (app) await app.close();
  await rm(mediaRoot, { recursive: true, force: true });
});

function token(res: { cookies: Array<{ name: string; value: string }> }): string {
  const t = res.cookies.find((c) => c.name === 'sw_session')?.value;
  if (!t) throw new Error('no session cookie');
  return t;
}
async function setup(email = 'importer@e2e.test', slug = 'site') {
  // Project creation is agency-staff-only now; seed the creator as `developer` (agency staff). The
  // register route is invite-only, so seed via the repo, then log in for a session cookie.
  await registerAccount(db, email, 'Pw-secret-1', { platformRole: 'developer' });
  const t = token(await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } }));
  const proj = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: t }, payload: { name: 'Site', slug } });
  return { t, projectId: (proj.json() as { project: { id: string } }).project.id };
}
const post = (projectId: string, t: string, url: string) =>
  app.inject({ method: 'POST', url: `/projects/${projectId}/media/import-url`, cookies: { sw_session: t }, payload: { url } });

describe('POST /projects/:projectId/media/import-url', () => {
  it('downloads + self-hosts a remote IMAGE as an optimized media asset', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/photo.png');
    expect(res.statusCode).toBe(201);
    const item = res.json().item;
    expect(item.kind).toBe('image');
    expect(item.filename).toBe('photo.png');
    expect(item.url.startsWith('/media/site/')).toBe(true); // media keyed by slug ('site'), not project id
  });

  it('stores a non-image download as a file asset', async () => {
    await makeApp(fetcherReturning(ok(Buffer.from('%PDF-1.4 ...'), 'application/pdf')));
    const { t, projectId } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${projectId}/media/import-url`,
      cookies: { sw_session: t },
      payload: { url: 'https://cdn.example.com/doc.pdf', folder: 'Docs' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().item).toMatchObject({ kind: 'file', folder: 'Docs', contentType: 'application/pdf' });
  });

  it('rejects an obviously private / non-https URL up front, without any outbound call', async () => {
    const fetchMock = vi.fn();
    await makeApp(fetchMock as unknown as Fetcher);
    const { t, projectId } = await setup();
    for (const url of ['https://127.0.0.1/x.png', 'https://localhost/x.png', 'http://cdn.example.com/x.png']) {
      const res = await post(projectId, t, url);
      expect(res.statusCode).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // THE regression guard for the DNS-rebinding SSRF: a hostname that LOOKS public passes the cheap
  // string pre-filter, so the binding guard has to be the pinned fetcher resolving it. Drive the REAL
  // pinnedFetchDetailed with an injected resolver — no network, real guard.
  it('rejects a public-looking hostname whose DNS resolves into private space (rebinding SSRF)', async () => {
    const resolve = async () => [{ address: '10.0.0.5', family: 4 }];
    const spy = vi.fn((url: string) => pinnedFetchDetailed(url, { resolve }));
    await makeApp(spy as unknown as Fetcher);
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://images.cdn-that-resolves-internal.example/logo.png');
    expect(spy).toHaveBeenCalled(); // it got past the string pre-filter, as expected
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/non-public/);
    // The error must not disclose the resolved internal address (no internal-DNS oracle).
    expect(res.json().error).not.toMatch(/10\.0\.0\.5/);
  });

  it('imports normally when every resolved address is public', async () => {
    const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
    // Real guard (passes), stubbed transport for the single hop.
    const fetcher = (url: string) =>
      pinnedFetchDetailed(url, { resolve, _fetchOnce: async () => ({ status: 200, contentType: 'image/png', bytes: new Uint8Array(PNG_1X1) }) });
    await makeApp(fetcher as unknown as Fetcher);
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/photo.png');
    expect(res.statusCode).toBe(201);
    expect(res.json().item.kind).toBe('image');
  });

  it('maps a blocked redirect target to 400 (non-public)', async () => {
    await makeApp(fetcherReturning({ ok: false, reason: 'blocked' }));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/evil-redir.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/non-public/);
  });

  it('rejects a redirect LOOP / too many hops', async () => {
    await makeApp(fetcherReturning({ ok: false, reason: 'redirects' }));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/loop.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/too many redirects/);
  });

  it('preserves an SVG download as a sanitized vector image (consistent with the upload route)', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24"/></svg>';
    await makeApp(fetcherReturning(ok(Buffer.from(svg), 'image/svg+xml')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/x.svg');
    expect(res.statusCode).toBe(201);
    expect(res.json().item.format).toBe('svg');
    expect(res.json().item.url).toMatch(/\.svg$/);
  });

  it('rejects a malformed SVG download (nothing usable after sanitization) with 400', async () => {
    await makeApp(fetcherReturning(ok(Buffer.from('not an svg'), 'image/svg+xml')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/x.svg');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/SVG/);
  });

  it('rejects an over-cap download with 413, naming the cap AND the way through it', async () => {
    await makeApp(fetcherReturning({ ok: false, reason: 'oversize' }));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/big.png');
    expect(res.statusCode).toBe(413);
    // A bare "exceeds size limit" told a clone agent nothing, so it hotlinked an 83MB video it had
    // already downloaded. The message must name the escape hatch.
    expect(res.json().error).toMatch(/15MB limit for URL import/);
    expect(res.json().error).toMatch(/upload-ticket|create_media_upload/);
  });

  it('caps PLAYABLE media at the local-upload ceiling, not the image cap', async () => {
    // The store, the `video` media kind and the createVideoAsset branch all accept a large video;
    // only this route's image-sized cap did not, so a site's video was unreachable by URL while the
    // identical file uploaded from disk was fine.
    const calls: Array<{ url: string; maxBytes: number }> = [];
    const capturing = vi.fn(async (url: string, opts: { maxBytes: number }) => {
      calls.push({ url, maxBytes: opts.maxBytes });
      return { ok: false, reason: 'oversize' } as PinnedResult;
    }) as unknown as Fetcher;
    await makeApp(capturing);
    const { t, projectId } = await setup();

    await post(projectId, t, 'https://cdn.example.com/clip.mp4');
    await post(projectId, t, 'https://cdn.example.com/photo.png');
    await post(projectId, t, 'https://cdn.example.com/track.m4a');

    expect(calls.map((c) => c.maxBytes)).toEqual([
      200 * 1024 * 1024, // clip.mp4  — playable, gets the local-upload ceiling
      15 * 1024 * 1024, //  photo.png — image, unchanged
      200 * 1024 * 1024, // track.m4a — playable audio, same as video
    ]);
  });

  it('re-checks the fetched bytes against the REAL content type, so a .mp4 name cannot smuggle a big image', async () => {
    // The pre-fetch cap can only guess from the extension. A URL path ending .mp4 that actually
    // serves an image would otherwise keep the 200MB playable ceiling and go through the full
    // raster decode at 13x the image limit — the byte count, not the pixel count, is what the
    // image cap exists to bound.
    const oversizeImage = Buffer.alloc(15 * 1024 * 1024 + 1);
    await makeApp(fetcherReturning(ok(oversizeImage, 'image/png')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/decoy.mp4');
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatch(/15MB limit/);
  });

  it('does NOT re-reject a genuine video that only the image cap would have refused', async () => {
    // The mirror of the test above: the settled cap must still let real playable media through,
    // otherwise the post-fetch guard would undo the fix it is protecting.
    const bigVideo = Buffer.alloc(15 * 1024 * 1024 + 1);
    await makeApp(fetcherReturning(ok(bigVideo, 'video/mp4')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/real.mp4');
    expect(res.statusCode).toBe(201);
    expect(res.json().item.kind).toBe('video');
  });

  it('sheds excess LARGE imports with a retryable 503 instead of queueing them unboundedly', async () => {
    // This route is an amplifier: a tiny request makes the server fetch and fully buffer up to
    // MAX_UPLOAD_BYTES. rl(20) alone would allow ~20 of those in flight, and the body is buffered
    // several times over — so without a gate the raised cap turns a bounded load into an OOM.
    // 2 concurrent + a 6-deep queue: the 9th caller must be told "later", not admitted.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const hanging = vi.fn(async () => {
      await held;
      return ok(PNG_1X1, 'video/mp4') as PinnedResult;
    }) as unknown as Fetcher;
    await makeApp(hanging);
    const { t, projectId } = await setup();

    // Fire 9 without awaiting: 2 run, 6 queue, the 9th is refused.
    const inflight = Array.from({ length: 9 }, () => post(projectId, t, 'https://cdn.example.com/big.mp4'));
    // Let the gate admit and enqueue before asserting.
    await new Promise((r) => setTimeout(r, 150));
    release();
    const results = await Promise.all(inflight);
    const shed = results.filter((r) => r.statusCode === 503);
    expect(shed.length, 'the overflow caller must be shed, not queued').toBeGreaterThanOrEqual(1);
    expect(shed[0]!.json().error, 'and told it is worth retrying').toMatch(/retry shortly/i);
  });

  it('does not gate image-sized imports — they were never the amplification risk', async () => {
    // The gate must not add latency or shedding to the common path.
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const { t, projectId } = await setup();
    const results = await Promise.all(
      Array.from({ length: 9 }, () => post(projectId, t, 'https://cdn.example.com/photo.png')),
    );
    expect(results.map((r) => r.statusCode), 'every image import succeeds').toEqual(Array(9).fill(201));
  });

  it('gives a LARGE import a deadline that matches its cap, while a normal one still aborts at 10s', { timeout: 40_000 }, async () => {
    // Found by benchmarking, not by unit tests: raising the byte cap to 200MB achieved nothing while
    // the whole-operation deadline stayed at 10s (that needs 20MB/s sustained). Measured against a
    // deployed container, an 83MB import died at exactly 10.0s with "could not fetch the URL".
    // An injected fetcher runs no clock, which is precisely why this needs a real one.
    // Both directions share the same ~11s wall clock by running together.
    const slow = (async (_url: string, opts: { signal?: AbortSignal }) => {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 11_000);
        opts.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('aborted'));
        });
      });
      return ok(PNG_1X1, 'video/mp4');
    }) as unknown as Fetcher;
    await makeApp(slow);
    const { t, projectId } = await setup();

    const [video, image] = await Promise.all([
      post(projectId, t, 'https://cdn.example.com/long.mp4'),
      post(projectId, t, 'https://cdn.example.com/long.png'),
    ]);
    expect(video.statusCode, 'a playable import must outlive the 10s image deadline').toBe(201);
    expect(image.statusCode, 'a normal import keeps the short deadline').toBe(400);
  });

  it('gives every non-image, non-font file the local-upload ceiling — a PDF, an archive, a document, a video', async () => {
    // Upload took any of these at 200MB while URL import held all but video/audio to the image cap:
    // a 20MB brochure was importable from disk and not from its URL. Images and fonts keep the small,
    // ungated class (they are decoded in-process), and so does a URL with no extension (mostly CDN images).
    const calls: number[] = [];
    const capturing = vi.fn(async (_url: string, opts: { maxBytes: number }) => {
      calls.push(opts.maxBytes);
      return { ok: false, reason: 'oversize' } as PinnedResult;
    }) as unknown as Fetcher;
    await makeApp(capturing);
    const { t, projectId } = await setup();
    const large = ['manual.pdf', 'archive.zip', 'deck.pptx', 'clip.mp4', 'track.m4a'];
    // A dynamic endpoint is mostly an image: it must not queue behind the 2-slot large gate.
    const small = ['photo.png', 'photo.JPG', 'logo.svg', 'face.woff2', 'no-extension', 'thumb.php', 'GetImage.aspx'];
    for (const name of [...large, ...small]) await post(projectId, t, `https://cdn.example.com/${name}`);
    expect(calls).toEqual([...large.map(() => 200 * 1024 * 1024), ...small.map(() => 15 * 1024 * 1024)]);
  });

  it('imports a PDF over the image cap as a download-only file', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(15 * 1024 * 1024)]);
    await makeApp(fetcherReturning(ok(pdf, 'application/pdf')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/brochure.pdf');
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item).toMatchObject({ kind: 'file', filename: 'brochure.pdf', contentType: 'application/pdf' });
  });

  it('still holds an IMAGE behind a document name to the image cap', async () => {
    await makeApp(fetcherReturning(ok(Buffer.alloc(15 * 1024 * 1024 + 1), 'image/png')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/decoy.pdf');
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatch(/15MB limit/);
  });

  it('stores a FONT by its bytes as a usable font, named by the metadata given', async () => {
    // It used to land as a download-only file, which no typography slot can use.
    const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.from('x')]);
    await makeApp(fetcherReturning(ok(woff2, 'font/woff2')));
    const { t, projectId } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${projectId}/media/import-url`,
      cookies: { sw_session: t },
      payload: { url: 'https://fonts.example.com/inter-700.woff2', family: 'Inter', weight: 700 },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item).toMatchObject({ kind: 'font', family: 'Inter' });
    expect(res.json().item.files[0]).toMatchObject({ weight: 700, format: 'woff2' });
  });

  it('gives an extensionless URL the extension its type needs, so a CDN video or PDF is not refused', async () => {
    // A stored asset's URL must END in an extension; `…/v/8f3a` serving video/mp4 was refused as an
    // "invalid import" after the whole download.
    await makeApp(fetcherReturning(ok(PNG_1X1, 'video/mp4')));
    const { t, projectId } = await setup();
    const video = await post(projectId, t, 'https://cdn.example.com/v/8f3a');
    expect(video.statusCode, video.body).toBe(201);
    expect(video.json().item).toMatchObject({ kind: 'video', filename: '8f3a.mp4', contentType: 'video/mp4' });

    await app.close();
    await makeApp(fetcherReturning(ok(Buffer.from('%PDF-1.4'), 'application/pdf')));
    const second = await setup('importer2@e2e.test', 'site2');
    const doc = await post(second.projectId, second.t, 'https://files.example.com/download');
    expect(doc.statusCode, doc.body).toBe(201);
    expect(doc.json().item).toMatchObject({ kind: 'file', filename: 'download.pdf' });

    await app.close();
    await makeApp(fetcherReturning(ok(Buffer.from('opaque'), 'application/x-unknown')));
    const third = await setup('importer3@e2e.test', 'site3');
    const blob = await post(third.projectId, third.t, 'https://files.example.com/blob');
    expect(blob.statusCode, blob.body).toBe(201);
    expect(blob.json().item).toMatchObject({ kind: 'file', filename: 'blob.bin', contentType: 'application/x-unknown' });
  });

  it('stores a "video" whose type is not ONE clean media type as a download', async () => {
    // `video/x,text/html` passes a startsWith('video/') test, and a browser reads the LAST type of a
    // comma list — served inline, the "video" would render as HTML on the platform origin.
    await makeApp(fetcherReturning(ok(Buffer.from('<script>alert(1)</script>'), 'video/x,text/html')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://evil.example.com/x.html');
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item.kind).toBe('file');
  });

  it('names a font imported without a family after its file, even when the name is a hash', async () => {
    // `a34f9d1f-s.p.woff2` is no valid family name — that answered 400 for a file that used to import.
    const woff2 = Buffer.concat([Buffer.from('wOF2'), Buffer.from('x')]);
    await makeApp(fetcherReturning(ok(woff2, 'font/woff2')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://site.example.com/_next/static/media/a34f9d1f-s.p.woff2');
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item).toMatchObject({ kind: 'font', family: 'a34f9d1f-s p' });
  });

  it('never sniffs TEXT as a font, even when it starts with "true"', async () => {
    await makeApp(fetcherReturning(ok(Buffer.from('true story, told in plain text'), 'text/plain')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/notes.txt');
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item.kind).toBe('file');
  });

  it('never serves bytes inline as video just because the URL ends in .mp4', async () => {
    await makeApp(fetcherReturning(ok(Buffer.from('<script>alert(1)</script>'), 'text/html')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/not-a-video.mp4');
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item.kind, 'download-only, not an inline video').toBe('file');
  });

  it('is 403 for a cross-tenant request (importer not a member of the other project)', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const a = await setup('owner-a@e2e.test', 'site-a');
    const b = await setup('owner-b@e2e.test', 'site-b');
    // user B's session against user A's project → blocked before any fetch.
    const res = await post(a.projectId, b.t, 'https://cdn.example.com/x.png');
    expect(res.statusCode).toBe(403);
  });

  it('rejects when the remote responds non-OK', async () => {
    await makeApp(fetcherReturning({ ok: false, reason: 'status', status: 404 }));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/missing.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/download failed \(404\)/);
  });

  it('rejects a corrupt image (createMediaAsset → MediaValidationError)', async () => {
    // content-type says image but the bytes aren't a decodable image → the sharp pipeline rejects it.
    await makeApp(fetcherReturning(ok(Buffer.from('not really a png'), 'image/png')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/broken.png');
    expect(res.statusCode).toBe(400);
  });

  it('maps a transport failure to 400', async () => {
    await makeApp(fetcherReturning({ ok: false, reason: 'network' }));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/x.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/could not fetch/);
  });

  it('maps an UNEXPECTED throw from the fetcher to 400, never a 500', async () => {
    await makeApp((async () => { throw new TypeError('network down'); }) as unknown as Fetcher);
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'https://cdn.example.com/x.png');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/could not fetch/);
  });

  // `timeoutMs` in the pinned fetcher is a per-socket INACTIVITY timeout, so it alone would let a server
  // trickle bytes and hold a worker open past the budget. The route must also pass an AbortSignal (its
  // hard whole-operation deadline) and both caps — assert them so a refactor can't quietly drop one.
  it('passes the byte cap, redirect budget AND an abort signal (hard deadline) to the fetcher', async () => {
    let seen: Record<string, unknown> | undefined;
    const spy = (async (_url: string, opts: Record<string, unknown>) => {
      seen = opts;
      return ok(PNG_1X1, 'image/png');
    }) as unknown as Fetcher;
    await makeApp(spy);
    const { t, projectId } = await setup();
    expect((await post(projectId, t, 'https://cdn.example.com/photo.png')).statusCode).toBe(201);
    expect(seen?.maxBytes).toBe(15 * 1024 * 1024);
    expect(seen?.maxRedirects).toBe(4);
    expect(seen?.timeoutMs).toBe(10_000);
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
    expect((seen?.signal as AbortSignal).aborted).toBe(false); // armed, not already spent
  });

  it('rejects an invalid body (missing/!url)', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const { t, projectId } = await setup();
    const res = await post(projectId, t, 'not-a-url');
    expect(res.statusCode).toBe(400);
  });

  it('requires auth (401 without a session)', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const { projectId } = await setup();
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/media/import-url`, payload: { url: 'https://cdn.example.com/x.png' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('per-tenant fair share of the large-import gate', () => {
  it('refuses a project already holding its share, and says WHY', async () => {
    // The gate is instance-wide: two large imports at up to 180s each, plus a six-deep queue, let
    // ONE project deny that path to every other tenant for minutes while staying inside its own rate
    // limit. Half the slots (at least one) stay available to everyone else.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const hanging = vi.fn(async () => {
      await held;
      return ok(PNG_1X1, 'video/mp4') as PinnedResult;
    }) as unknown as Fetcher;
    await makeApp(hanging);
    const { t, projectId } = await setup();

    // Two concurrent large imports from the SAME project: the second is over its share.
    const first = post(projectId, t, 'https://cdn.example.com/a.mp4');
    await new Promise((r) => setTimeout(r, 120));
    const second = await post(projectId, t, 'https://cdn.example.com/b.mp4');

    expect(second.statusCode, 'the tenant is at its share').toBe(503);
    expect(String(second.json().error), 'and is told it is a PROJECT limit, not a broken server').toMatch(
      /this project already has its share/i,
    );
    release();
    await first;
  });

  it('leaves the share available again once the import finishes', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'video/mp4')));
    const { t, projectId } = await setup();
    // Sequential, so the first has released before the second asks.
    expect((await post(projectId, t, 'https://cdn.example.com/a.mp4')).statusCode).toBe(201);
    expect((await post(projectId, t, 'https://cdn.example.com/b.mp4')).statusCode).toBe(201);
  });
})

// `alt` on the URL import — the agent's `import_image` path. Every other way an asset is born (multipart
// upload, upload tickets) and every edit (PATCH, bulk-alt) takes an alt; this one did not, so a cloned
// gallery imported here was always undescribed and needed a second round of calls.
describe('POST /projects/:projectId/media/import-url — alt', () => {
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  const importWith = (projectId: string, t: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/projects/${projectId}/media/import-url`, cookies: { sw_session: t }, payload });

  it.each([
    ['a raster image', PNG_1X1, 'image/png', 'https://cdn.example.com/harbour.png', 'image'],
    ['an SVG', SVG, 'image/svg+xml', 'https://cdn.example.com/logo.svg', 'image'],
    ['a document', Buffer.from('%PDF-1.4 ...'), 'application/pdf', 'https://cdn.example.com/prices.pdf', 'file'],
    ['a video', Buffer.from('not really a video'), 'video/mp4', 'https://cdn.example.com/loop.mp4', 'video'],
  ])('stores the alt on %s', async (_label, body, contentType, url, kind) => {
    await makeApp(fetcherReturning(ok(body, contentType)));
    const { t, projectId } = await setup();
    const res = await importWith(projectId, t, { url, alt: 'Fishing boats in the harbour at dusk' });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().item).toMatchObject({ kind, alt: 'Fishing boats in the harbour at dusk' });
    const listed = (await app.inject({ method: 'GET', url: `/projects/${projectId}/media`, cookies: { sw_session: t } })).json() as {
      items: Array<{ id: string; alt?: string }>;
    };
    expect(listed.items.find((m) => m.id === res.json().item.id)?.alt).toBe('Fishing boats in the harbour at dusk');
  });

  it('an empty alt leaves the asset undescribed; none at all is unchanged', async () => {
    await makeApp(fetcherReturning(ok(PNG_1X1, 'image/png')));
    const { t, projectId } = await setup();
    for (const payload of [{ url: 'https://cdn.example.com/a.png', alt: '' }, { url: 'https://cdn.example.com/b.png' }]) {
      const res = await importWith(projectId, t, payload);
      expect(res.statusCode, res.body).toBe(201);
      expect('alt' in res.json().item).toBe(false);
    }
  });

  it('refuses an alt over the stored bound before fetching anything', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeApp(fetcher);
    const { t, projectId } = await setup();
    const res = await importWith(projectId, t, { url: 'https://cdn.example.com/a.png', alt: 'x'.repeat(501) });
    expect(res.statusCode).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

// THIS instance's own media, as an agent copying another project's photos sends it: `<SW_PUBLIC_URL>/media/…`.
// The instance's own hostname often resolves to a private (LAN) address, so the guarded network fetch refused
// every such URL ("a non-public URL was blocked"). It is now read in-process from the public media route.
describe('POST /projects/:projectId/media/import-url — this instance’s OWN media', () => {
  const PUBLIC_URL = 'https://cms.example.test';

  async function makeOwnApp(importUrlFetch: Fetcher, publicUrl = PUBLIC_URL): Promise<void> {
    app = await createApp({ db, mediaRoot, importUrlFetch, publicUrl });
    await app.ready();
  }
  /** A `src` project holding one imported PNG, and an empty `dst` project, both the caller's. */
  async function twoProjects(): Promise<{ t: string; srcId: string; dstId: string; source: { id: string; url: string } }> {
    const { t, projectId: srcId } = await setup('own-media@e2e.test', 'src');
    const dst = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: t }, payload: { name: 'Dst', slug: 'dst' } });
    const seeded = await post(srcId, t, 'https://cdn.example.com/photo.png');
    expect(seeded.statusCode).toBe(201);
    return { t, srcId, dstId: (dst.json() as { project: { id: string } }).project.id, source: seeded.json().item };
  }

  it('copies another project’s image from storage — the ORIGINAL, named without its id, and no network fetch', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, dstId, source } = await twoProjects();
    expect(source.url).toMatch(/^\/media\/src\/[0-9A-Za-z]{6}-photo\.png$/);
    expect(fetcher).toHaveBeenCalledTimes(1); // the seed only

    const res = await post(dstId, t, `${PUBLIC_URL}${source.url}`);
    expect(res.statusCode).toBe(201);
    expect(fetcher).toHaveBeenCalledTimes(1); // the copy never left the process
    const item = res.json().item;
    expect(item).toMatchObject({ kind: 'image', filename: 'photo.png' });
    expect(item.url).toMatch(/^\/media\/dst\/[0-9A-Za-z]{6}-photo\.png$/);
    expect(item.id).not.toBe(source.id);
    // The original PNG, byte for byte — not the route's default `xl` WebP thumbnail.
    const original = await app.inject({ method: 'GET', url: `${item.url}?size=original` });
    expect(original.statusCode).toBe(200);
    expect(original.rawPayload.equals(PNG_1X1)).toBe(true);
  });

  it('works on an instance whose own URL is plain http (a LAN or dev instance)', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher, 'http://sitewright.lan:8080');
    const { t, dstId, source } = await twoProjects();
    const res = await post(dstId, t, `http://sitewright.lan:8080${source.url}`);
    expect(res.statusCode).toBe(201);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('copies only what the public route serves: a file it does not serve is a 404, never a fetch', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, dstId } = await twoProjects();
    for (const path of ['/media/src/Zz9Zz9-nothing.png', '/media/no-such-project/Zz9Zz9-a.png']) {
      const res = await post(dstId, t, `${PUBLIC_URL}${path}`);
      expect(res.statusCode, path).toBe(400);
      expect(res.json().error).toBe('download failed (404)');
    }
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reads only the public media routes: any other path of the instance is not an own-media import', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, srcId, dstId } = await twoProjects();
    // Not under /media/ → the network path, which the guarded fetcher (here a fake) answers; nothing is read in-process.
    const res = await post(dstId, t, `${PUBLIC_URL}/projects/${srcId}/media`);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith(`${PUBLIC_URL}/projects/${srcId}/media`, expect.anything());
    expect(res.statusCode).toBe(201); // the fake answered a PNG; a real fetch would have met the guard
  });

  it('leaves a /media/ URL of any OTHER host to the guarded network fetch', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, dstId, source } = await twoProjects();
    const res = await post(dstId, t, `https://other-instance.example.com${source.url}`);
    expect(res.statusCode).toBe(201);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(res.json().item.filename).toMatch(/^[0-9A-Za-z]{6}-photo\.png$/); // a foreign name is kept whole
  });

  it('refuses an own ORIGINAL over the cap from its stored size, before reading a byte of it', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, srcId, dstId } = await twoProjects();
    // 16MB behind a `.bin` name: not in the large class, so the import holds it to 15MB.
    const boundary = '----sw-own-media-cap';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="blob.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      Buffer.alloc(16 * 1024 * 1024, 0x41),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await app.inject({
      method: 'POST',
      url: `/projects/${srcId}/media`,
      cookies: { sw_session: t },
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(up.statusCode).toBe(201);
    const inject = vi.spyOn(app, 'inject');
    const res = await post(dstId, t, `${PUBLIC_URL}${up.json().item.url}`);
    expect(res.statusCode).toBe(413);
    expect(res.json().error).toMatch(/15MB limit for URL import/);
    const mediaReads = inject.mock.calls.filter((call) => {
      const [o] = call as unknown[];
      return typeof o === 'object' && o !== null && String((o as { url?: unknown }).url).startsWith('/media/');
    });
    expect(mediaReads).toHaveLength(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('sizes an own file by the same classes as a fetched one', async () => {
    const fetcher = fetcherReturning(ok(PNG_1X1, 'image/png'));
    await makeOwnApp(fetcher);
    const { t, srcId, dstId } = await twoProjects();
    // A 16MB PDF in src (the multipart upload takes it): over the 15MB image class, but its URL ends in `.pdf`,
    // the large class (200MB), so the in-process copy passes exactly as a fetched one would.
    const big = Buffer.alloc(16 * 1024 * 1024, 0x20);
    big.write('%PDF-1.4\n');
    const boundary = '----sw-own-media';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      big,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await app.inject({
      method: 'POST',
      url: `/projects/${srcId}/media`,
      cookies: { sw_session: t },
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(up.statusCode).toBe(201);
    const pdfUrl: string = up.json().item.url;
    expect((await post(dstId, t, `${PUBLIC_URL}${pdfUrl}`)).statusCode).toBe(201);
  });
});

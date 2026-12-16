import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { registerAccount } from '../src/repo/accounts.js';
import { ContentRepository } from '../src/repo/content.js';

let app: FastifyInstance;
let db: Awaited<ReturnType<typeof makeTestDb>>;
let mediaRoot: string;

beforeEach(async () => {
  mediaRoot = await mkdtemp(join(tmpdir(), 'sw-fontmedia-'));
  db = await makeTestDb();
  app = await createApp({ db, mediaRoot });
  await app.ready();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
  await rm(mediaRoot, { recursive: true, force: true });
});

function token(res: { cookies: Array<{ name: string; value: string }> }): string {
  const t = res.cookies.find((c) => c.name === 'sw_session')?.value;
  if (!t) throw new Error('no session cookie');
  return t;
}
async function setup(email = 'fonts@e2e.test', slug = 'site') {
  // Project creation is agency-staff-only now; seed the creator as `developer` (agency staff). The
  // register route is invite-only, so seed via the repo, then log in for a session cookie.
  await registerAccount(db, email, 'Pw-secret-1', { platformRole: 'developer' });
  const t = token(await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } }));
  const proj = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: t }, payload: { name: 'Site', slug } });
  return { t, projectId: (proj.json() as { project: { id: string } }).project.id, slug };
}
/** A single-file multipart body. */
function multipart(bytes: Buffer, filename = 'font.woff2', contentType = 'font/woff2') {
  const boundary = '----swfontmedia';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  return { payload: Buffer.concat([head, bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const woff2Bytes = (s = 'x') => Buffer.concat([Buffer.from('wOF2'), Buffer.from(s)]);

describe('fonts as media assets', () => {
  it('POST /media with a font (magic bytes) creates a kind:font asset', async () => {
    const { t, projectId, slug } = await setup();
    const { payload, headers } = multipart(woff2Bytes(), 'Boombox.woff2');
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${projectId}/media?family=Boombox&weight=700&style=italic&fallback=serif&folder=Brand`,
      cookies: { sw_session: t },
      headers,
      payload,
    });
    expect(res.statusCode).toBe(201);
    const item = res.json().item;
    expect(item).toMatchObject({ kind: 'font', family: 'Boombox', fallback: 'serif', source: 'local', folder: 'Brand' });
    expect(item.files).toEqual([{ weight: 700, style: 'italic', format: 'woff2', file: 'boombox-700-italic.woff2' }]);
    expect(item.url).toBe(`/media/${slug}/${item.id}-boombox-700-italic.woff2`);

    // It appears in the media library (filterable to fonts) + serves INLINE with CORS.
    const list = await app.inject({ method: 'GET', url: `/projects/${projectId}/media`, cookies: { sw_session: t } });
    expect((list.json().items as Array<{ kind: string }>).some((a) => a.kind === 'font')).toBe(true);
    const serve = await app.inject({ method: 'GET', url: `/media/${slug}/${item.id}-boombox-700-italic.woff2` });
    expect(serve.statusCode).toBe(200);
    expect(serve.headers['content-type']).toBe('font/woff2');
    expect(serve.headers['x-content-type-options']).toBe('nosniff');
    expect(serve.headers['access-control-allow-origin']).toBe('*');
    expect(serve.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('POST /media with a font but no metadata uses sensible defaults (family from filename, 400)', async () => {
    const { t, projectId } = await setup();
    const { payload, headers } = multipart(woff2Bytes(), 'My-Font.woff2');
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/media`, cookies: { sw_session: t }, headers, payload });
    expect(res.statusCode).toBe(201);
    expect(res.json().item).toMatchObject({ kind: 'font', family: 'My-Font', source: 'local', files: [{ weight: 400, style: 'normal', format: 'woff2' }] });
  });

  it('POST /fonts/select downloads a Google family → a kind:font asset (self-hosted, never Google)', async () => {
    const css = `/* latin */
@font-face { font-family:'Inter'; font-weight:400; src:url(https://fonts.gstatic.com/s/inter/400.woff2) format('woff2'); }`;
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('css2') ? new Response(css, { headers: { 'content-type': 'text/css' } }) : new Response(Buffer.from('INTER400'), { headers: { 'content-type': 'font/woff2' } }),
    ));
    const { t, projectId, slug } = await setup();
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/fonts/select`, cookies: { sw_session: t }, payload: { family: 'Inter', weights: [400] } });
    expect(res.statusCode).toBe(200);
    const item = res.json().item;
    expect(item).toMatchObject({ kind: 'font', family: 'Inter', source: 'google', files: [{ weight: 400, format: 'woff2', file: 'inter-400.woff2' }] });
    // The downloaded woff2 is self-hosted: serve it from the media route.
    const serve = await app.inject({ method: 'GET', url: `/media/${slug}/${item.id}-inter-400.woff2` });
    expect(serve.statusCode).toBe(200);
    expect(serve.rawPayload.toString()).toBe('INTER400');
  });

  it('POST /fonts/select re-selecting a family merges the new weights into the same asset (no duplicate)', async () => {
    // css2 mock: emit one @font-face per face in the request's `:ital,wght@` list, so the second
    // (missing-faces-only) download returns just the 700 ones.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('css2')) {
        const css = [...url.matchAll(/([01]),(\d+)/g)]
          .map(([, ital, w]) => `@font-face{font-family:'Inter';font-style:${ital === '1' ? 'italic' : 'normal'};font-weight:${w};src:url(https://fonts.gstatic.com/s/inter/${ital}-${w}.woff2) format('woff2');}`)
          .join('\n');
        return new Response(css, { headers: { 'content-type': 'text/css' } });
      }
      return new Response(Buffer.from('FONT'), { headers: { 'content-type': 'font/woff2' } });
    }));
    const { t, projectId } = await setup();
    const sel = (weights: number[]) =>
      app.inject({ method: 'POST', url: `/projects/${projectId}/fonts/select`, cookies: { sw_session: t }, payload: { family: 'Inter', weights } });
    const fontCount = async () =>
      ((await app.inject({ method: 'GET', url: `/projects/${projectId}/media`, cookies: { sw_session: t } })).json().items as Array<{ kind: string }>).filter((x) => x.kind === 'font').length;

    const first = (await sel([400])).json().item as { id: string; files: Array<{ weight: number; style: string }> };
    const second = (await sel([400, 700])).json().item as { id: string; files: Array<{ weight: number; style: string }> };
    // Same library asset, now carrying BOTH weights — and still exactly one font in the library.
    expect(second.id).toBe(first.id);
    expect(second.files.map((f) => `${f.weight} ${f.style}`).sort()).toEqual(['400 italic', '400 normal', '700 italic', '700 normal']);
    expect(await fontCount()).toBe(1);
    // Re-selecting an already-present weight is a no-op reuse (no extra Google contact, no new file).
    const third = (await sel([400])).json().item as { id: string; files: unknown[] };
    expect(third.id).toBe(first.id);
    expect(third.files).toHaveLength(4);
    expect(await fontCount()).toBe(1);
  });

  it('★ POST /fonts/select brings the italics, also into a font picked before they were fetched', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (!url.includes('css2')) return new Response(Buffer.from(url.includes('-i.') ? 'ITALIC' : 'UPRIGHT'), { headers: { 'content-type': 'font/woff2' } });
      const tuples = /ital,wght@([\d,;]+)/.exec(url)?.[1]?.split(';') ?? [];
      const css = [...tuples].reverse().map((t) => {
        const [ital, w] = t.split(',');
        return `@font-face{font-family:'Inter';font-style:${ital === '1' ? 'italic' : 'normal'};font-weight:${w};src:url(https://fonts.gstatic.com/s/inter/${w}${ital === '1' ? '-i' : ''}.woff2) format('woff2');}`;
      }).join('\n');
      return new Response(css, { headers: { 'content-type': 'text/css' } });
    }));
    const { t, projectId, slug } = await setup();
    const select = async (weights: number[]) => {
      const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/fonts/select`, cookies: { sw_session: t }, payload: { family: 'Inter', weights } });
      expect(res.statusCode).toBe(200);
      return res.json().item as { id: string; url: string; files: Array<{ weight: number; style: string; file: string }> };
    };
    const first = await select([400]);
    expect(first.files.map((f) => f.file)).toEqual(['inter-400.woff2', 'inter-400-italic.woff2']);
    expect(first.url).toContain('inter-400.woff2'); // the card and its preview show the upright face
    const italic = await app.inject({ method: 'GET', url: `/media/${slug}/${first.id}-inter-400-italic.woff2` });
    expect(italic.rawPayload.toString()).toBe('ITALIC');

    // A font stored by an older release: the same asset with its upright face only.
    const stored = (await app.inject({ method: 'GET', url: `/projects/${projectId}/media`, cookies: { sw_session: t } })).json().items.find((m: { id: string }) => m.id === first.id);
    await new ContentRepository(db).put({ userId: 'test', projectId, role: 'owner' }, 'media', first.id, { ...stored, files: [stored.files[0]] });
    urls.length = 0;
    const again = await select([400]);
    expect(again.id).toBe(first.id);
    expect(again.files.map((f) => f.style)).toEqual(['normal', 'italic']);
    expect(urls).toEqual(['https://fonts.googleapis.com/css2?family=Inter:ital,wght@1,400&display=swap', 'https://fonts.gstatic.com/s/inter/400-i.woff2']); // only what was missing

    urls.length = 0;
    await select([400]);
    expect(urls).toEqual([]); // complete: Google is not asked
  });

  it('POST /fonts/select is 400 for an unknown family, 403 for a non-writer (cross-tenant)', async () => {
    const { projectId } = await setup('owner-a@e2e.test', 'site-a');
    const a = await app.inject({ method: 'POST', url: `/projects/${projectId}/fonts/select`, payload: { family: 'Inter', weights: [400] } });
    expect(a.statusCode).toBe(401); // no session
    const { t, projectId: pB } = await setup('owner-b@e2e.test', 'site-b');
    const cross = await app.inject({ method: 'POST', url: `/projects/${projectId}/fonts/select`, cookies: { sw_session: t }, payload: { family: 'Inter', weights: [400] } });
    expect(cross.statusCode).toBe(403); // user B not a member of A's project
    const unknown = await app.inject({ method: 'POST', url: `/projects/${pB}/fonts/select`, cookies: { sw_session: t }, payload: { family: 'Not A Font', weights: [400] } });
    expect(unknown.statusCode).toBe(400); // unknown family (own project)
  });

  it('POST /media rejects a CSS-breaking font family name with 400', async () => {
    const { t, projectId } = await setup();
    const { payload, headers } = multipart(woff2Bytes(), 'font.woff2');
    const res = await app.inject({
      method: 'POST',
      url: `/projects/${projectId}/media?family=${encodeURIComponent('Evil"}')}&weight=400`,
      cookies: { sw_session: t },
      headers,
      payload,
    });
    expect(res.statusCode).toBe(400);
  });

  it('POST /media rejects an oversized font with 413', async () => {
    const { t, projectId } = await setup();
    const big = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(5 * 1024 * 1024 + 16)]);
    const { payload, headers } = multipart(big, 'big.woff2');
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/media?family=Big&weight=400`, cookies: { sw_session: t }, headers, payload });
    expect(res.statusCode).toBe(413);
  });
});

describe('correcting a font asset after upload (PATCH /media/:id)', () => {
  /** A dropped `Inter-Bold.woff2` with no metadata — recorded as family "Inter-Bold", weight 400. */
  async function guessedFont() {
    const ctx = await setup('fontfix@e2e.test');
    const { payload, headers } = multipart(woff2Bytes(), 'Inter-Bold.woff2');
    const res = await app.inject({ method: 'POST', url: `/projects/${ctx.projectId}/media`, cookies: { sw_session: ctx.t }, headers, payload });
    expect(res.statusCode).toBe(201);
    return { ...ctx, font: res.json().item as { id: string; url: string; files: Array<{ file: string }> } };
  }
  const patch = (t: string, projectId: string, id: string, body: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: `/projects/${projectId}/media/${id}`, cookies: { sw_session: t }, payload: body });

  it('fixes family, weight, style and fallback in place — the id, file and URL do not move', async () => {
    const { t, projectId, slug, font } = await guessedFont();
    const res = await patch(t, projectId, font.id, { family: 'Inter', weight: 700, style: 'italic', fallback: 'serif' });
    expect(res.statusCode).toBe(200);
    const item = res.json().item;
    expect(item).toMatchObject({ id: font.id, kind: 'font', family: 'Inter', filename: 'Inter', fallback: 'serif', url: font.url });
    expect(item.files).toEqual([{ weight: 700, style: 'italic', format: 'woff2', file: font.files[0]!.file }]);
    // Still served from the same URL — a criticalCss url() pointing at it keeps working.
    expect((await app.inject({ method: 'GET', url: `/media/${slug}/${font.id}-${font.files[0]!.file}` })).statusCode).toBe(200);
  });

  it('checks a rename against the rest of the library — the bold half of a family joins it, a twin face does not', async () => {
    const { t, projectId, font } = await guessedFont();
    const { payload, headers } = multipart(woff2Bytes('r'), 'Inter-Regular.woff2');
    const regular = await app.inject({ method: 'POST', url: `/projects/${projectId}/media?family=Inter&weight=400`, cookies: { sw_session: t }, headers, payload });
    expect(regular.statusCode).toBe(201);

    // Inter-Bold is still recorded at 400 — as "Inter" it would be a second Inter 400 normal.
    const twin = await patch(t, projectId, font.id, { family: 'Inter' });
    expect(twin.statusCode).toBe(400);
    expect(twin.json().error).toMatch(/400 normal/);
    // With its real weight it is simply the 700 of the same family.
    expect((await patch(t, projectId, font.id, { family: 'Inter', weight: 700 })).statusCode).toBe(200);
    // `face` alone changes nothing, so it is refused rather than silently ignored.
    expect((await patch(t, projectId, font.id, { face: font.files[0]!.file })).statusCode).toBe(400);
  });

  it('answers a bad correction with the reason, and stores nothing', async () => {
    const { t, projectId, font } = await guessedFont();
    expect((await patch(t, projectId, font.id, { weight: 450 })).statusCode).toBe(400);
    expect((await patch(t, projectId, font.id, { family: 'Evil"}' })).statusCode).toBe(400);
    const wrongFace = await patch(t, projectId, font.id, { face: 'nope-400.woff2', weight: 700 });
    expect(wrongFace.statusCode).toBe(400);
    expect(wrongFace.json().error).toMatch(/no face/);
    const list = await app.inject({ method: 'GET', url: `/projects/${projectId}/media`, cookies: { sw_session: t } });
    expect((list.json().items as Array<{ id: string; family?: string }>).find((a) => a.id === font.id)?.family).toBe('Inter-Bold');
  });
});

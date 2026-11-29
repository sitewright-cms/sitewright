import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/http/app.js';
import { seedInstance } from '../src/seed.js';
import { EXAMPLE_PROJECTS_DIR, loadSeedBundle } from '../src/seed-bundle.js';
import { makeTestDb } from './helpers.js';

/**
 * A new installation, end to end: the first-boot seed imports the SiteWright website (content and media
 * binaries) with its Local Hosting target, the admin publishes it, and every published page renders with
 * every internal link and every local asset it loads resolving. The render smoke for the seeded bundle.
 */

const ADMIN_EMAIL = 'admin@example.test';
const ADMIN_PASSWORD = 'Pw-secret-1';
const SLUG = 'sitewright';
const { bundle } = await loadSeedBundle(join(EXAMPLE_PROJECTS_DIR, SLUG));

let app: Awaited<ReturnType<typeof createApp>>;
let base: string;
let site: string;
let projectId: string;

/** The site-relative route of every page, from its own path and its parents' (home is ''). */
function routes(): string[] {
  const byId = new Map(bundle.pages.map((p) => [p.id, p]));
  return bundle.pages
    .filter((p) => p.kind !== 'link')
    .map((p) => {
      const segments: string[] = [];
      for (let q: typeof p | undefined = p; q; q = q.parent ? byId.get(q.parent) : undefined) if (q.path) segments.unshift(q.path);
      return segments.join('/');
    });
}

/** Every published HTML file, as its path under the site root. */
function htmlFiles(): string[] {
  return readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.html'))
    .map((e) => relative(site, join(e.parentPath, e.name)).split(sep).join('/'));
}

/** The published file a site-relative URL path is served from: a directory route → its index.html. */
function servedFile(path: string): string | undefined {
  const abs = join(site, decodeURIComponent(path));
  if (existsSync(abs) && statSync(abs).isFile()) return abs;
  const index = join(abs, 'index.html');
  return existsSync(index) ? index : undefined;
}

/** Markup outside the docs' code samples, which show links and Handlebars as text. An unclosed sample
 *  would hide the rest of its page from every check, so the tags must pair up. */
function outsideCode(html: string, file: string): string {
  for (const tag of ['pre', 'code']) {
    const opened = html.match(new RegExp(`<${tag}[\\s>]`, 'g'))?.length ?? 0; // eslint-disable-line security/detect-non-literal-regexp -- a fixed tag name
    expect(html.split(`</${tag}>`).length - 1, `${file}: <${tag}> pairs`).toBe(opened);
  }
  return html.replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<code[\s\S]*?<\/code>/g, '');
}

/** The local URLs a stylesheet loads (fonts, backgrounds): `url(…)` that is neither data nor remote. Quoted
 *  data URIs go first, as an inline SVG can hold its own `url(%23a)` (daisyUI's noise texture does). */
const cssUrls = (css: string): string[] =>
  [...css.replace(/(["'])data:[\s\S]*?\1/g, '""').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)]
    .map((m) => m[2]!.trim())
    .filter((u) => !/^(?:data:|https?:|#)/i.test(u));

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'sw-seed-site-'));
  const db = await makeTestDb();
  await seedInstance({ db, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD, mediaRoot: join(base, 'media') });
  app = await createApp({
    db,
    encryptionKey: Buffer.alloc(32, 7),
    maintenanceSweepMs: 0,
    bookingReminderMs: 0,
    mediaRoot: join(base, 'media'),
    publishRoot: join(base, 'sites'),
  });
  await app.ready();
  const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  expect(login.statusCode, login.body).toBe(200);
  const cookie = login.cookies.find((c) => c.name === 'sw_session')!.value;
  const auth = (opts: InjectOptions) => app.inject({ ...opts, cookies: { ...(opts.cookies ?? {}), sw_session: cookie } });
  const listed = (await auth({ method: 'GET', url: '/projects' })).json() as { projects: Array<{ id: string; slug: string }> };
  projectId = listed.projects.find((p) => p.slug === SLUG)!.id;
  const published = await auth({ method: 'POST', url: `/projects/${projectId}/publish`, payload: {} });
  expect(published.statusCode, published.body).toBe(200);
  site = join(base, 'sites', SLUG);
}, 240_000);

afterAll(async () => {
  await app?.close();
  await rm(base, { recursive: true, force: true });
});

describe('a new installation publishes its example project (the SiteWright website)', () => {
  it('publishes every page, served by Local Hosting', async () => {
    const files = new Set(htmlFiles());
    for (const route of routes()) expect(files.has(route ? `${route}/index.html` : 'index.html'), `/${route}`).toBe(true);
    const home = await app.inject({ method: 'GET', url: `/sites/${SLUG}/` });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('<html lang="en"');
    expect(home.body).toContain(bundle.pages.find((p) => !p.parent && !p.path)!.title);
  });

  it('every internal link and every local asset a page loads resolves to a published file', () => {
    const problems: string[] = [];
    let links = 0;
    const assets = new Set<string>();
    for (const file of htmlFiles()) {
      const pageUrl = new URL(file.replace(/index\.html$/, ''), 'https://site.test/');
      const html = outsideCode(readFileSync(join(site, file), 'utf8'), file);
      const refs: Array<[kind: 'link' | 'asset', raw: string]> = [
        ...[...html.matchAll(/\shref="([^"]*)"/g)].map((m) => ['link', m[1]!] as ['link', string]),
        ...[...html.matchAll(/\s(?:src|data-src|poster)="([^"]+)"/g)].map((m) => ['asset', m[1]!] as ['asset', string]),
        ...[...html.matchAll(/\s(?:srcset|data-srcset)="([^"]+)"/g)].flatMap((m) =>
          m[1]!.split(',').map((c) => ['asset', c.trim().split(/\s+/)[0]!] as ['asset', string]),
        ),
        ...[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>|\sstyle="([^"]*)"/g)].flatMap((m) =>
          cssUrls((m[1] ?? m[2] ?? '').replace(/&quot;/g, '"')).map((u) => ['asset', u] as ['asset', string]),
        ),
      ];
      for (const [kind, raw] of refs) {
        if (!raw || raw.startsWith('#') || /^(?:mailto|tel|data|blob|javascript):/i.test(raw)) continue;
        const url = new URL(raw.replace(/&amp;/g, '&'), pageUrl);
        if (url.origin !== pageUrl.origin) continue; // another site (GitHub, a CDN-free external link)
        if (kind === 'link') links++;
        else assets.add(url.pathname);
        if (!servedFile(url.pathname.slice(1))) problems.push(`${file}: ${kind} ${raw}`);
      }
    }
    expect(problems).toEqual([]);
    expect(links).toBeGreaterThan(1000);
    expect(assets.size).toBeGreaterThan(100);
    // The self-hosted webfonts are declared in each page's inline <style>, so this check is what covers them.
    expect([...assets].filter((a) => a.endsWith('.woff2')).length).toBeGreaterThanOrEqual(bundle.media.filter((m) => m.kind === 'font').length);
  });

  it('every file a published stylesheet loads is a published file', () => {
    const sheets = readdirSync(site, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.css'))
      .map((e) => relative(site, join(e.parentPath, e.name)).split(sep).join('/'));
    expect(sheets.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const sheet of sheets) {
      for (const raw of cssUrls(readFileSync(join(site, sheet), 'utf8'))) {
        const url = new URL(raw, new URL(sheet, 'https://site.test/'));
        if (!servedFile(url.pathname.slice(1))) problems.push(`${sheet}: ${raw}`);
      }
    }
    // The compiled sheet loads nothing local today (fonts are inline, above); this keeps it that way or right.
    expect(problems).toEqual([]);
  });

  it('renders every template: no Handlebars left in the markup', () => {
    const leftovers = htmlFiles().filter((file) => /\{\{[^}]*\}\}/.test(outsideCode(readFileSync(join(site, file), 'utf8'), file)));
    expect(leftovers).toEqual([]);
  });

  it('indexes every page for the site search, each hit linking to a published page', () => {
    const index = JSON.parse(readFileSync(join(site, 'search-index.json'), 'utf8')) as { pages: Array<{ u: string; t: string }> };
    expect(index.pages.length).toBe(routes().length);
    for (const hit of index.pages) expect(servedFile(hit.u.replace(/^\//, '')), `${hit.t} → ${hit.u}`).toBeDefined();
  });
});

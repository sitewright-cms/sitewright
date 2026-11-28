// Turn captured page URLs into a SiteWright page tree. Each page's `path` is a SINGLE slug segment;
// arbitrary-depth source URLs become parent chains (synthesizing stub parents for path levels that
// have no page of their own). Slugs/ids are de-duplicated so the result passes validateProject.
import type { Page } from '@sitewright/schema';
import { pagePath, pagesById } from '@sitewright/core';
import { normalizePageUrl, routePath } from '../url-util.js';
import type { CapturedSite, ImportDiagnostic } from '../types.js';

export interface RouteResult {
  /** Page scaffolds (title placeholders + nav + tree). build.ts fills source/seo/real title by id. */
  pages: Page[];
  /** normalized captured-page URL → the page id (only for pages we actually captured). */
  idByNormUrl: Map<string, string>;
  /** normalized captured-page URL → FINAL route path (for rewriting internal links). */
  internalRoutes: Map<string, string>;
  diagnostics: ImportDiagnostic[];
}

export interface RouteOptions {
  /** Ordered normalized page URLs discovered in the site's primary nav (header). */
  navLinks?: string[];
  /** Max header-nav entries to assign in the fallback (no extracted nav). */
  maxNav?: number;
}

function slugifySegment(seg: string): string {
  let decoded = seg;
  try {
    decoded = decodeURIComponent(seg);
  } catch {
    /* keep raw on malformed %-encoding */
  }
  const s = decoded
    .toLowerCase()
    .replace(/\.html?$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return s || 'page';
}

function titleize(seg: string): string {
  const words = slugifySegment(seg).replace(/-/g, ' ').trim();
  if (!words) return 'Page';
  return words
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Build the page tree + link-rewrite maps from a captured site. */
export function buildRoutes(site: CapturedSite, opts: RouteOptions = {}): RouteResult {
  const diagnostics: ImportDiagnostic[] = [];

  // 1. Unique, internal captured pages with their raw route path.
  const seen = new Set<string>();
  const captured: { norm: string; route: string }[] = [];
  for (const p of site.pages) {
    const norm = normalizePageUrl(p.sourceUrl);
    const route = norm ? routePath(p.sourceUrl, site.baseUrl) : null;
    if (!norm || !route) {
      diagnostics.push({ code: 'page-skipped', message: `page is not an internal URL: ${p.sourceUrl}`, page: p.sourceUrl });
      continue;
    }
    if (seen.has(norm)) continue;
    seen.add(norm);
    captured.push({ norm, route });
  }

  const pages: Page[] = [];
  const byRoute = new Map<string, Page>();
  const usedIds = new Set<string>();
  const usedChildSlug = new Set<string>();
  const idByNormUrl = new Map<string, string>();

  function uniqueId(base: string): string {
    const root = base || 'page';
    let id = root;
    let n = 2;
    while (usedIds.has(id)) id = `${root}-${n++}`;
    usedIds.add(id);
    return id;
  }

  function ensureRoute(route: string): Page {
    const existing = byRoute.get(route);
    if (existing) return existing;
    if (route === '/') {
      const home: Page = { id: uniqueId('home'), path: '', title: 'Home' };
      pages.push(home);
      byRoute.set('/', home);
      return home;
    }
    const segs = route.split('/').filter(Boolean);
    const parentRoute = '/' + segs.slice(0, -1).join('/');
    // Every page nests UNDER home — a top-level page (parentRoute '/') included. Route-neutral: home's
    // path is '', so `/about` stays `/about`; it just roots the tree at home, matching the editor (whose
    // New-page defaults `parent` to home). ensureRoute('/') here ALSO synthesizes home when the crawl
    // captured no '/' of its own.
    const parent = ensureRoute(parentRoute);
    const lastSeg = segs[segs.length - 1] ?? '';
    let slug = slugifySegment(lastSeg);
    let key = `${parent?.id ?? ''}\0${slug}`;
    let n = 2;
    while (usedChildSlug.has(key)) {
      slug = `${slugifySegment(lastSeg)}-${n++}`;
      key = `${parent?.id ?? ''}\0${slug}`;
      diagnostics.push({ code: 'slug-deduped', message: `duplicate route segment "${lastSeg}" → "${slug}"` });
    }
    usedChildSlug.add(key);
    const page: Page = {
      id: uniqueId(segs.map(slugifySegment).join('__')),
      path: slug,
      title: titleize(lastSeg),
      ...(parent ? { parent: parent.id } : {}),
    };
    pages.push(page);
    byRoute.set(route, page);
    return page;
  }

  // 2. Materialize every captured page (creating ancestors on demand).
  for (const c of captured) {
    const page = ensureRoute(c.route);
    idByNormUrl.set(c.norm, page.id);
  }

  // 3. Final routes (post-dedup) for link rewriting.
  const byId = pagesById(pages);
  const internalRoutes = new Map<string, string>();
  for (const [norm, id] of idByNormUrl) {
    const page = byId.get(id);
    if (page) internalRoutes.set(norm, pagePath(page, byId));
  }

  // 4. Navigation membership.
  assignNav(pages, idByNormUrl, opts);

  return { pages, idByNormUrl, internalRoutes, diagnostics };
}

function assignNav(pages: Page[], idByNormUrl: Map<string, string>, opts: RouteOptions): void {
  const byId = new Map(pages.map((p) => [p.id, p] as const));
  const maxNav = opts.maxNav ?? 8;
  const navLinks = opts.navLinks ?? [];
  let order = 0;
  const assigned = new Set<string>();

  // Preferred: the site's own nav order.
  for (const norm of navLinks) {
    const id = idByNormUrl.get(norm);
    if (!id || assigned.has(id)) continue;
    const page = byId.get(id);
    if (!page) continue;
    page.nav = { slots: ['header'], order: order++ };
    assigned.add(id);
    if (order >= maxNav) return;
  }
  if (assigned.size > 0) return;

  // Fallback: the top-level captured pages — now home's DIRECT children (the importer parents
  // top-level pages to home) — excluding home itself, in capture order.
  const homeId = pages.find((p) => p.path === '' && !p.parent)?.id;
  for (const [, id] of idByNormUrl) {
    if (assigned.has(id)) continue;
    const page = byId.get(id);
    if (!page || page.path === '' || page.parent !== homeId) continue; // skip home + deeper pages
    page.nav = { slots: ['header'], order: order++ };
    assigned.add(id);
    if (order >= maxNav) return;
  }
}

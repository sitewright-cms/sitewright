// Website-import routes: crawl a live URL OR ingest an uploaded ZIP/HTML bundle → a mechanical
// SiteWright scaffold → import into a project, streaming progress over SSE. Highest-SSRF surface in the
// app, so: OWNER-only, every outbound request SSRF-guarded (DNS-resolving), budgets clamped server-side,
// per-project lock + global cap, and a hard assertion that no <script> reached any slot before the
// bundle is written. The AI rewrite stage (separate) turns the faithful scaffold into native idioms.
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { targetsPrivateHost } from '@sitewright/schema';
import { buildImportBundle, type CapturedSite, type ImportBundle, type ImportResult, type MediaPort } from '@sitewright/site-import';
import { crawlSite, type FetchedResource } from '../import/crawl.js';
import { makeWorkerCrawl } from '../import/worker-crawl.js';
import { buildCapturedSiteFromUpload, UploadError, type UploadResult } from '../import/upload.js';
import { ImportJobRegistry, type ImportJobView } from '../import/jobs.js';
import { pinnedFetch } from '../import/pinned-fetch.js';
import { renderViaBrowser } from '../import/render.js';
import { downloadGoogleFont } from '../fonts/service.js';
import { isGoogleFamily } from '@sitewright/blocks/google-fonts-catalog';
import type { ReferencePage, CaptureRefsResult } from '../render/source-ref.js';
import type { ProjectContext } from '../repo/context.js';
import type { ContentRepository, ImportBundleOptions } from '../repo/content.js';
import { abortOnClose } from './abort-on-close.js';

const MAX_CONCURRENT_IMPORTS = 2;
const IMPORT_PAGE_CEIL = 200;
const IMPORT_DEPTH_CEIL = 5;
const IMPORT_DEFAULT_PAGES = 50;
const IMPORT_DEFAULT_DEPTH = 3;
const IMPORT_FETCH_TIMEOUT_MS = 12_000;
const MAX_RESOURCE_BYTES = 15 * 1024 * 1024; // per fetched page/asset
// Whole-crawl byte budget (HTML pages + fetched stylesheets; images don't count — they're hosted later).
// 60MB was too low: a small but asset-heavy site (big HTML + many/large stylesheets) blew it and dropped
// pages even on a ~19-page crawl. 200MB comfortably covers a normal small/medium site; still bounded
// (held in memory during the crawl) against a runaway.
const MAX_CRAWL_BYTES = 200 * 1024 * 1024;
const MAX_STYLESHEETS = 40;
const IMPORT_UPLOAD_MAX_BYTES = 50 * 1024 * 1024; // compressed upload cap (uncompressed bounded in upload.ts)

/**
 * The engine's webfont downloader (TransformOptions.fetchWebfont): a page that pulls a Google-Fonts family
 * via a `<link>`/`@import` (no `@font-face` of its own) gets its woff2 downloaded server-side + self-hosted
 * by the import engine — so the clone renders its real fonts locally, never from a font CDN. Non-Google
 * families (unknown to the catalog) and any download failure yield [] (fall back to platform defaults).
 */
/* v8 ignore start */ // network downloader — exercised by the deploy-time end-to-end import check.
async function fetchWebfontFaces(family: string, weights: number[]): Promise<Array<{ weight: number; bytes: Uint8Array }>> {
  if (!isGoogleFamily(family)) return [];
  try {
    // Upright only: the engine stores every face as a font of its own with its own named slot, so italics
    // would double both. Selecting the family afterwards (select_google_font) adds it as ONE font with its
    // italics, beside the imported ones; the typography slots then have to be pointed at it.
    const dl = await downloadGoogleFont(family, (weights.length ? weights : [400]).map((weight) => ({ weight, style: 'normal' })));
    return dl.faces.map((f) => ({ weight: f.weight, bytes: f.bytes }));
  } catch {
    return [];
  }
}
/* v8 ignore stop */

// Framework/noise path segments that don't make a useful media folder name.
const FOLDER_NOISE = new Set(['wp-content', 'wp-includes', 'assets', 'static', 'cdn', 'public', 'dist', 'build', 'sites', 'default', 'content', 'themes', 'plugins', 'i', 'image', 'images', 'img']);

/** Derive a clean media folder mirroring the source path so imported assets are sorted, not dumped flat:
 *  `imported/<last-meaningful-dir>` (e.g. /wp-content/uploads/2024/logo.png → `imported/uploads`). Falls
 *  back to `imported/images` | `imported/files`. Segments are sanitized to MediaFolderSchema's charset. */
export function importMediaFolder(source: string, isImage: boolean): string {
  let path = source;
  try {
    path = new URL(source).pathname;
  } catch {
    /* relative (upload) ref — use as-is */
  }
  const dirs = path
    .split('/')
    .filter(Boolean)
    .slice(0, -1) // drop the filename
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  const clean = dirs
    .map((s) => s.replace(/[^A-Za-z0-9 _-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').trim())
    .filter((s) => s && !/^\d+$/.test(s)); // drop empty + pure-numeric (year/month) segments
  const meaningful = clean.filter((s) => !FOLDER_NOISE.has(s.toLowerCase()));
  const pick = meaningful.at(-1) ?? clean.at(-1);
  return pick ? `imported/${pick}` : `imported/${isImage ? 'images' : 'files'}`;
}

/** Opt-in `?foundation=1` (uniform across the crawl + multipart upload routes): run the deterministic
 *  FOUNDATION extractor (native theme + captured fonts + data-driven chrome, foreign CSS/JS discarded)
 *  instead of the raw foreign-CSS scaffold — the INGEST half of the AI-clone pipeline. */
function wantsFoundation(req: FastifyRequest): boolean {
  const q = (req.query as { foundation?: string } | undefined)?.foundation;
  return q === '1' || q === 'true';
}

/** Opt-in `?inferDatasets=1`: guess DATASETS from repeated markup. Off by default — mechanical inference
 *  produced junk collections more often than real ones, so authoring them is the agent's job now. */
function wantsInferDatasets(req: FastifyRequest): boolean {
  const q = (req.query as { inferDatasets?: string } | undefined)?.inferDatasets;
  return q === '1' || q === 'true';
}

/** Opt-in `?render=always`: run the headless render on EVERY page, not only a page that looks
 *  client-rendered. For a server-rendered site that builds chrome in JS (see CrawlOptions.renderMode). */
function renderModeOf(req: FastifyRequest): 'auto' | 'always' {
  return (req.query as { render?: string } | undefined)?.render === 'always' ? 'always' : 'auto';
}

const ImportWebsiteBody = z.object({
  url: z.string().url().max(2048),
  maxPages: z.number().int().min(1).max(IMPORT_PAGE_CEIL).optional(),
  maxDepth: z.number().int().min(0).max(IMPORT_DEPTH_CEIL).optional(),
});

// Agent-callable import: same body + an explicit `foundation` toggle (ON by default — a clone wants the
// native foundation scaffold, not a raw-CSS literal import) and `inferDatasets` (OFF by default — an
// agent reading the page authors far better datasets than markup-shape guessing).
const AgentImportBody = ImportWebsiteBody.extend({
  foundation: z.boolean().optional(),
  inferDatasets: z.boolean().optional(),
  renderMode: z.enum(['auto', 'always']).optional(),
  /** Block until the import finishes instead of returning a job id (the pre-async behaviour). */
  wait: z.boolean().optional(),
});

/** A crawl that reached the URL but found no importable page — a 422, not a server fault. */
class ImportEmptyError extends Error {}

/**
 * The import was cancelled — the caller hung up, or the job was cancelled — DURING THE CRAWL, so nothing
 * was written. Not a failure of the server: logged at info, never as an error.
 */
class ImportCancelledError extends Error {
  constructor() {
    super('the import was cancelled during the crawl — nothing was written');
  }
}

/**
 * ★ WHERE A CANCEL STOPS AN IMPORT. An import has two phases, and a hang-up (abortOnClose) or a job
 * cancel means different things in each:
 *   · FETCH — the crawl (pages, stylesheets, a render). Cancelling it is free: nothing is stored yet.
 *     The crawler answers an abort by RETURNING what it has so far (truncated), so the route checks the
 *     signal once the crawl returns ({@link endOfFetchPhase}) — importing that remainder would write a
 *     partial site.
 *   · WRITE — media hosting (each remote image fetched, then stored) and then the page/content write.
 *     Neither is transactional, so stopping halfway leaves a PARTIAL import: pages hotlinking or missing
 *     the images whose fetch was aborted. Once writing begins it runs to the end on this signal, which
 *     never fires; a caller that hung up simply never reads the result. (Each fetch keeps its own timeout.)
 */
const WRITE_PHASE: AbortSignal = new AbortController().signal;

/** The end of the fetch phase: a cancel that landed during the crawl stops the import here, unwritten. */
function endOfFetchPhase(signal: AbortSignal): void {
  if (signal.aborted) throw new ImportCancelledError();
}

/** Async import jobs, per process. Created here so it lives exactly as long as the route plugin. */
const importJobs = new ImportJobRegistry();

/** Website slots that are RAW (unsanitized) or validated — all must be script-free after import. */
const SCRIPTABLE_SLOTS = ['mainNav', 'sidebarLeft', 'sidebarRight', 'footer', 'bottom', 'head', 'scripts', 'criticalCss'] as const;
/** Raw HTML code slots nested under `website.effects` (the engine never writes these, but assert anyway). */
const EFFECT_CODE_SLOTS = ['navCode', 'buttonCode', 'preloaderCode'] as const;

export interface ImportRouteDeps {
  resolveProject: (
    req: FastifyRequest<{ Params: { projectId: string } }>,
    access: 'content:write',
  ) => Promise<{ ctx: ProjectContext; project: { id: string; name: string; slug: string } }>;
  contentRepo: Pick<ContentRepository, 'importBundle'>;
  createMediaAsset: (
    ctx: ProjectContext,
    slug: string,
    buffer: Buffer,
    meta: { filename: string; mimetype: string; folder?: string },
    storeOpts?: { cap?: number },
  ) => Promise<{ url: string }>;
  /** Self-host an SVG as a sanitized, verbatim VECTOR image (kind:'image', format:'svg') → its /media
   *  URL (or null if the bytes aren't a usable SVG). Omit to DROP SVGs (the old behaviour). */
  createSvgAsset?: (
    ctx: ProjectContext,
    slug: string,
    svgText: string,
    meta: { filename: string; folder?: string },
  ) => Promise<{ url: string } | null>;
  /** Self-host an `@font-face` web font (validates the bytes are a real font; null if not). Omit to
   *  disable font hosting (e.g. in tests) — the importer then leaves the @font-face url() as-is. */
  hostFontAsset?: (
    ctx: ProjectContext,
    slug: string,
    buffer: Buffer,
    font: { family: string; weight: number; weightRange?: [number, number]; style: 'normal' | 'italic' },
  ) => Promise<{ url: string } | null>;
  /** Self-host a linked document (PDF/doc/…) as-is, served download-only → its /media URL (or null). */
  hostFileAsset?: (ctx: ProjectContext, slug: string, buffer: Buffer, meta: { filename: string; mimetype: string; folder?: string }) => Promise<{ url: string } | null>;
  /** Host the imported CSS as one inline-served stylesheet → its /media URL (or null). Omit to inline. */
  hostStylesheet?: (ctx: ProjectContext, slug: string, css: string) => Promise<string | null>;
  /** Host an imported script's JS → its /media URL (or null). Omit to strip scripts (the safe default). */
  hostScript?: (ctx: ProjectContext, slug: string, js: string) => Promise<string | null>;
  rl: (max: number) => { rateLimit: { max: number; timeWindow: string } };
  log: FastifyBaseLogger;
  // Injectable seams (default to the real implementations) so the routes are testable without a network.
  crawl?: typeof crawlSite;
  buildBundle?: typeof buildImportBundle;
  /** The connect-pinned, SSRF-validated fetcher (the binding outbound guard). */
  pinnedFetch?: typeof pinnedFetch;
  /** Headless render of a client-rendered page (omit to disable SPA rendering, e.g. in tests). */
  render?: (url: string, opts?: { signal?: AbortSignal }) => Promise<string | null>;
  /**
   * Capture + cache each imported page's LIVE source screenshot (for compare_to_source). Called only on
   * a FOUNDATION import (the AI-clone path). Omit to skip (e.g. in tests, or when caching is disabled).
   */
  cacheSourceRefs?: (
    slug: string,
    pages: ReferencePage[],
    onProgress: (e: unknown) => void,
    signal: AbortSignal,
  ) => Promise<CaptureRefsResult>;
  /**
   * What this caller's import must leave as stored (a non-staff caller cannot change the built-in statistics
   * by any route). Omit to import the bundle whole.
   */
  importOptions?: (ctx: ProjectContext) => Promise<ImportBundleOptions>;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

// The ONLY script tags allowed in a bundle: a self-hosted `<script src="/media/<slug>/<id>-<file>.js">`
// (flat) or the legacy `/media/<slug>/<id>/<file>.js` (optional middle segment), optionally
// `defer`/`async` — the importer's JS-hosting output. No inline body, no foreign src, no `on*`/other
// attributes. ONLY the `scripts` slot may carry these; everything else stays script-free.
const SELF_HOSTED_SCRIPT = /<script src="\/media\/[A-Za-z0-9_-]+\/(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.js"(?:\s+(?:defer|async))*><\/script>/gi;
const JS_HOST_SLOTS: ReadonlySet<string> = new Set(['scripts']); // ONLY website.scripts carries hosted <script src> (head holds the CSS <link> only)

/** True if the value contains any `<script>` OTHER than allowed self-hosted refs. */
function hasDisallowedScript(value: string, allowSelfHosted: boolean): boolean {
  const stripped = allowSelfHosted ? value.replace(SELF_HOSTED_SCRIPT, '') : value;
  return /<script[\s/>]/i.test(stripped);
}

/** Throws if any page source or website slot contains a disallowed <script> — defense-in-depth over the
 *  engine. Self-hosted `<script src="/media/…js">` refs ARE allowed in head/scripts (the JS-hosting output);
 *  page sources + all other slots stay strictly script-free. */
export function assertNoScripts(bundle: ImportBundle): void {
  for (const page of bundle.pages) {
    if (page.source && /<script[\s/>]/i.test(page.source)) throw new Error(`page "${page.id}" source contains a script`);
  }
  const website = bundle.project.website as Record<string, unknown> | undefined;
  if (website) {
    for (const slot of SCRIPTABLE_SLOTS) {
      // eslint-disable-next-line security/detect-object-injection -- `slot` is from the constant SCRIPTABLE_SLOTS list
      const value = website[slot];
      if (typeof value === 'string' && hasDisallowedScript(value, JS_HOST_SLOTS.has(slot))) throw new Error(`website.${slot} contains a disallowed script`);
    }
    const effects = website.effects;
    if (effects && typeof effects === 'object') {
      for (const slot of EFFECT_CODE_SLOTS) {
        // eslint-disable-next-line security/detect-object-injection -- `slot` is from the constant EFFECT_CODE_SLOTS list
        const value = (effects as Record<string, unknown>)[slot];
        if (typeof value === 'string' && /<script[\s/>]/i.test(value)) throw new Error(`website.effects.${slot} contains a script`);
      }
    }
  }
}

/** The importBundle input shape (the engine bundle minus its non-importable framing). */
function toImportInput(bundle: ImportBundle): unknown {
  return { project: bundle.project, pages: bundle.pages, templates: bundle.templates, datasets: bundle.datasets, entries: bundle.entries };
}

function buildReport(site: CapturedSite, result: ImportResult, extra: { truncated: boolean; warnings: string[] }): Record<string, unknown> {
  return {
    pagesImported: result.stats.pages,
    pagesFound: site.pages.length,
    mediaSelfHosted: result.stats.imagesHosted,
    scriptsDropped: result.stats.scriptsDropped,
    chromeExtracted: result.stats.chromeExtracted,
    truncated: extra.truncated,
    warnings: [...extra.warnings.slice(0, 30), ...result.diagnostics.map((d) => `${d.code}: ${d.message}`).slice(0, 100)],
  };
}

/** SSE wrapper: hijacks the reply and streams `progress` frames, then `done {report}` / `error`. */
export async function streamImport(
  reply: FastifyReply,
  run: (onProgress: (e: unknown) => void) => Promise<unknown>,
  logCtx: Record<string, unknown>,
  log: FastifyBaseLogger,
  /** Generic client-facing failure message for the SSE `error` frame (never leaks internals). */
  clientErrorMessage = 'import failed: could not crawl or convert the site',
): Promise<void> {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  const send = (event: string, data: unknown): void => {
    raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const report = await run((e) => send('progress', e));
    send('done', { report });
  } catch (err) {
    // A hang-up during the crawl is the client leaving, not the server failing: no error log for it.
    if (err instanceof ImportCancelledError) {
      log.info(logCtx, 'streaming import cancelled during the crawl — nothing written');
      return;
    }
    log.error({ ...logCtx, errMsg: err instanceof Error ? err.message : String(err) }, 'streaming import failed');
    // Generic message only — never leak internals. (Client-fixable upload errors are surfaced as a clean
    // JSON 400 BEFORE the stream is hijacked, so they never reach here.)
    send('error', { message: clientErrorMessage });
  } finally {
    raw.end();
  }
}

export function registerImportRoutes(app: FastifyInstance, deps: ImportRouteDeps): void {
  const { resolveProject, contentRepo, createMediaAsset, rl, log } = deps;
  // `SW_FETCH_WORKER=true` runs the crawl OUT OF PROCESS, in a child with an allowlisted environment
  // and no database handle (issue #831). The importer's job is fetching arbitrary URLs, so it has
  // open egress by design and is the worst place to also hold SW_ENCRYPTION_KEY and every decrypted
  // deploy-target secret. Splitting it removes what is worth stealing rather than the capability.
  // Opt-in for now: it costs a process per import and changes the failure surface, so an operator
  // turns it on deliberately — same shape as SW_BUILD_WORKER.
  const crawl =
    deps.crawl ??
    (process.env.SW_FETCH_WORKER === 'true'
      ? makeWorkerCrawl({ fetchTimeoutMs: IMPORT_FETCH_TIMEOUT_MS, maxResourceBytes: MAX_RESOURCE_BYTES })
      : crawlSite);
  const buildBundle = deps.buildBundle ?? buildImportBundle;
  const fetchPinned = deps.pinnedFetch ?? pinnedFetch;
  const render = 'render' in deps ? deps.render : renderViaBrowser;

  const activeImports = new Set<string>();
  let activeImportCount = 0;

  /**
   * The outbound fetcher for the crawl + media. It is `pinnedFetch`: resolve once, reject any private
   * IP, then connect to the PINNED IP — so there is no DNS-rebinding TOCTOU window (this fetcher stores
   * response bytes, unlike the pixels-only screenshot renderer). https-only, follows redirects (each hop
   * re-pinned + re-guarded), size + timeout bounded. The guard lives in the fetcher so no call path can
   * bypass it. Uses pinnedFetch's default browser UA + Accept so image CDNs don't 403 a bot request.
   */
  function makeFetcher(signal: AbortSignal): (url: string) => Promise<FetchedResource | null> {
    return async (url) => {
      const r = await fetchPinned(url, { timeoutMs: IMPORT_FETCH_TIMEOUT_MS, maxBytes: MAX_RESOURCE_BYTES, signal });
      return r ? { url, status: r.status, contentType: r.contentType, bytes: r.bytes } : null;
    };
  }

  /** MediaPort: host an asset's bytes, or fetch a remote image (pinned-fetch guarded) then self-host it. */
  function makeMediaPort(ctx: ProjectContext, slug: string, fetcher: (url: string) => Promise<FetchedResource | null>): MediaPort {
    // Content-hash dedup for THIS import: the same physical file is routinely referenced via several URLs
    // (depth-relative `./../_data/…` paths that resolve differently per page, thumbnail aliases, etc.) which
    // arrive as distinct asset keys — host the bytes ONCE and reuse the hosted ref for every duplicate, so
    // the media library isn't Nx bloated (measured: a site hosting 98 files as 294 records = every file 3x).
    const byHash = new Map<string, Promise<{ ref: string; srcset?: string } | null>>();
    return {
      hostAsset: async (asset) => {
        let buffer: Buffer | null = null;
        let mimetype = asset.contentType ?? '';
        let filename = 'image';
        if (asset.bytes) {
          buffer = Buffer.from(asset.bytes);
        } else if (asset.remoteUrl) {
          // pinnedFetch enforces https + the SSRF check; this cheap pre-check just skips the obvious.
          if (!/^https:\/\//i.test(asset.remoteUrl) || targetsPrivateHost(asset.remoteUrl)) return null;
          const fetched = await fetcher(asset.remoteUrl);
          if (!fetched) return null;
          buffer = Buffer.from(fetched.bytes);
          mimetype = fetched.contentType;
          try {
            filename = decodeURIComponent(new URL(asset.remoteUrl).pathname.split('/').pop() || 'image') || 'image';
          } catch {
            filename = 'image';
          }
        }
        if (!buffer) return null;
        // Content-hash dedup: the same physical file is routinely referenced via several URLs (depth-relative
        // `./../_data/…` paths that resolve differently per page, thumbnail aliases) → distinct asset keys,
        // hosted CONCURRENTLY. Memoize the host TASK (a promise, stored BEFORE its awaits so it's race-free
        // under the concurrent host pool) so identical bytes are self-hosted ONCE — not Nx (measured: a site
        // hosting 98 files as 294 records = every file 3x).
        const hash = `${asset.kind ?? 'image'}:${createHash('sha256').update(buffer).digest('hex')}`;
        const cached = byHash.get(hash);
        if (cached) return cached;
        // Capture everything the task needs from THIS asset up-front (like buf/mt/fn) — the memoized task
        // that actually runs is the FIRST caller's, so reading these off `asset` inside it would otherwise
        // pin them to whichever URL won the race.
        const buf = buffer;
        const mt = mimetype;
        const fn = filename;
        const kind = asset.kind;
        const fontMeta = asset.font;
        const remoteRef = asset.remoteUrl || asset.sourceRef || '';
        const task: Promise<{ ref: string; srcset?: string } | null> = (async () => {
          // @font-face web fonts → the self-hosted-font pipeline (magic-byte validated, served inline).
          if (kind === 'font') {
            if (!deps.hostFontAsset || !fontMeta) return null;
            const saved = await deps.hostFontAsset(ctx, slug, buf, fontMeta).catch(() => null);
            return saved ? { ref: saved.url } : null;
          }
          // Documents (PDF/doc/…) → the file-asset path: stored as-is, served download-only (no sharp).
          if (kind === 'other') {
            if (!deps.hostFileAsset) return null;
            const folder = importMediaFolder(remoteRef, false);
            const saved = await deps.hostFileAsset(ctx, slug, buf, { filename: fn, mimetype: mt || 'application/octet-stream', folder }).catch(() => null);
            return saved ? { ref: saved.url } : null;
          }
          // SVG: PRESERVED as a vector, not rasterized (keeps animation + infinite scaling + tiny bytes).
          // It is sanitized (scripts / handlers / remote refs stripped) and stored verbatim, then served
          // inline under a locked-down CSP. Old behaviour dropped every SVG logo/illustration outright.
          if (mt === 'image/svg+xml' || mt === 'image/svg') {
            if (!deps.createSvgAsset) return null;
            try {
              const folder = importMediaFolder(remoteRef, true);
              const saved = await deps.createSvgAsset(ctx, slug, buf.toString('utf8'), { filename: fn, folder });
              return saved ? { ref: saved.url } : null;
            } catch {
              return null;
            }
          }
          if (mt && !mt.startsWith('image/')) return null; // only host images
          try {
            const folder = importMediaFolder(remoteRef, true);
            // Importer HARD RULE: cap an oversized cloned image at 2400px, converting to WebP only when the
            // cap actually bites (see storeOriginal). `saved.url` is the id-bearing DELIVERY route, which
            // serves a compressed `xl` thumbnail by default — no eager variant srcset needed.
            const saved = await createMediaAsset(ctx, slug, buf, { filename: fn, mimetype: mt || 'image/jpeg', folder }, { cap: 2400 });
            return { ref: saved.url };
          } catch {
            return null;
          }
        })();
        byHash.set(hash, task);
        return task;
      },
      ...(deps.hostStylesheet ? { hostStylesheet: (css: string) => deps.hostStylesheet!(ctx, slug, css) } : {}),
      ...(deps.hostScript
        ? {
            // Inline script → store its body; external → SSRF-fetch then store. Returns the /media URL.
            hostScript: async (arg: { code: string } | { url: string }): Promise<string | null> => {
              let js: string;
              if ('code' in arg) {
                js = arg.code;
              } else {
                if (!/^https:\/\//i.test(arg.url) || targetsPrivateHost(arg.url)) return null;
                const fetched = await fetcher(arg.url);
                if (!fetched) return null;
                js = Buffer.from(fetched.bytes).toString('utf8');
              }
              return deps.hostScript!(ctx, slug, js);
            },
          }
        : {}),
    };
  }

  /**
   * Convert a CapturedSite → bundle (assert script-free, reject invalid) → write it; returns the report.
   * This is the WRITE phase (see WRITE_PHASE): `media` must fetch on WRITE_PHASE, and `signal` reaches
   * only the best-effort source-screenshot cache that runs after the content is written.
   */
  async function convertAndImport(
    ctx: ProjectContext,
    project: { id: string; name: string; slug: string },
    site: CapturedSite,
    media: MediaPort,
    onProgress: (e: unknown) => void,
    extra: { truncated: boolean; warnings: string[] },
    // Named rather than positional: two independent opt-ins that would otherwise be a pair of
    // indistinguishable booleans at every call site.
    mode: { foundation?: boolean; inferDatasets?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const foundation = mode.foundation ?? false;
    onProgress({ phase: 'transform', detail: `converting ${site.pages.length} pages` });
    const result = await buildBundle(site, {
      media,
      onProgress,
      importedAt: new Date().toISOString(),
      fetchWebfont: fetchWebfontFaces,
      ...(foundation ? { foundation: true } : {}),
      ...(mode.inferDatasets ? { inferDatasets: true } : {}),
    });
    const bundle = result.bundles[0];
    if (!bundle) throw new Error('the import produced no content');
    const invalid = result.diagnostics.filter((d) => d.code === 'bundle-invalid');
    if (invalid.length) {
      // Surface the SPECIFIC validateProject issues (a generic "invalid bundle" hides the real cause).
      throw new Error(`the import produced an invalid bundle: ${invalid.map((d) => d.message).join('; ')}`);
    }
    assertNoScripts(bundle);
    onProgress({ phase: 'assemble', detail: 'saving content' });
    await contentRepo.importBundle(ctx, project, toImportInput(bundle), (await deps.importOptions?.(ctx)) ?? {});
    const report = buildReport(site, result, extra);
    // FOUNDATION (AI-clone) only: cache each page's live-source screenshot so compare_to_source has a
    // stable reference from import time. Best-effort — a failure never fails the import.
    if (foundation && deps.cacheSourceRefs) {
      try {
        const refs = await deps.cacheSourceRefs(project.slug, bundle.pages as ReferencePage[], onProgress, signal ?? new AbortController().signal);
        report.sourceRefsCaptured = refs.captured;
        if (refs.capped) report.sourceRefsCapped = refs.total;
      } catch (err) {
        log.warn({ projectId: project.id, errMsg: err instanceof Error ? err.message : String(err) }, 'source-reference capture failed');
      }
    }
    return report;
  }

  /** Claim the per-project lock + a global slot; sends the 409/429 and returns false if unavailable.
   *  Callers MUST `return reply` (never a bare `return`) on the false branch: the 409/429 is sent
   *  manually here, and an async handler that resolves `undefined` while that send's async onSend
   *  chain is still in flight lets Fastify's wrapThenable fire a SECOND send — an uncaught
   *  ERR_HTTP_HEADERS_SENT that kills the process (took :2003 down on 2026-07-25). Returning the
   *  reply adopts its thenable, resolving the handler only after the response has fully ended. */
  function acquireSlot(reply: FastifyReply, projectId: string): boolean {
    if (activeImports.has(projectId)) {
      reply.code(409).send({ error: 'an import is already in progress for this project' });
      return false;
    }
    if (activeImportCount >= MAX_CONCURRENT_IMPORTS) {
      reply.code(429).send({ error: 'too many imports in progress; try again shortly' });
      return false;
    }
    activeImports.add(projectId);
    activeImportCount += 1;
    return true;
  }
  function releaseSlot(projectId: string): void {
    activeImports.delete(projectId);
    activeImportCount -= 1;
  }

  // ──────────────────────────────── crawl a live URL ────────────────────────────────
  app.post<{ Params: { projectId: string } }>('/projects/:projectId/import/website/stream', { config: rl(5) }, async (req, reply) => {
    const { ctx, project } = await resolveProject(req, 'content:write');
    if (ctx.role !== 'owner') return reply.code(403).send({ error: 'only the project owner can import a website' });

    const parsed = ImportWebsiteBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
    const { url } = parsed.data;
    if (!/^https:\/\//i.test(url) || targetsPrivateHost(url)) return reply.code(400).send({ error: 'only public https URLs can be imported' });

    if (!acquireSlot(reply, project.id)) return reply;
    const foundation = wantsFoundation(req);
    const inferDatasets = wantsInferDatasets(req);
    const renderMode = renderModeOf(req);
    const maxPages = clamp(parsed.data.maxPages ?? IMPORT_DEFAULT_PAGES, 1, IMPORT_PAGE_CEIL);
    const maxDepth = clamp(parsed.data.maxDepth ?? IMPORT_DEFAULT_DEPTH, 0, IMPORT_DEPTH_CEIL);
    const abort = abortOnClose(reply);

    try {
      await streamImport(
        reply,
        async (onProgress) => {
          const crawlResult = await crawl(
            url,
            { maxPages, maxDepth, sameOriginOnly: true, maxBytesTotal: MAX_CRAWL_BYTES, maxStylesheets: MAX_STYLESHEETS, renderMode },
            {
              fetchResource: makeFetcher(abort.signal),
              // Cheap sync pre-filter for the discovery skip; pinnedFetch is the binding SSRF guard.
              isAllowed: async (u) => !targetsPrivateHost(u),
              ...(render ? { render } : {}),
              onProgress: (e) => onProgress({ phase: 'crawl', ...e }),
              signal: abort.signal,
            },
          );
          // A hang-up during the crawl ends the import here, unwritten; from here on it completes (WRITE_PHASE).
          endOfFetchPhase(abort.signal);
          if (crawlResult.site.pages.length === 0) throw new Error('no pages could be crawled from the URL');
          const media = makeMediaPort(ctx, project.slug, makeFetcher(WRITE_PHASE));
          return convertAndImport(ctx, project, crawlResult.site, media, onProgress, { truncated: crawlResult.truncated, warnings: crawlResult.warnings }, { foundation, inferDatasets }, abort.signal);
        },
        { projectId: project.id },
        log,
      );
    } finally {
      releaseSlot(project.id);
    }
  });

  // ──────────── agent-callable crawl import (non-streaming) ────────────
  // The SSE route above is owner-session-only + streams progress; an MCP/AI agent can't consume it. This
  // is the same crawl→foundation import run to COMPLETION with a JSON report, so an agent (the on-page
  // assistant OR an external MCP client via `import_website`) can trigger the import itself — making
  // "clone this URL" one agent-driven flow: import → the swImport scaffold appears → nativize → publish.
  // A bearer `swk_` token with content:write passes (like the other agent routes). Foundation ON by default.
  app.post<{ Params: { projectId: string } }>('/projects/:projectId/agent/import-website', { config: rl(5) }, async (req, reply) => {
    const { ctx, project } = await resolveProject(req, 'content:write');
    if (ctx.role !== 'owner') return reply.code(403).send({ error: 'only the project owner can import a website' });

    const parsed = AgentImportBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
    const { url } = parsed.data;
    if (!/^https:\/\//i.test(url) || targetsPrivateHost(url)) return reply.code(400).send({ error: 'only public https URLs can be imported' });

    if (!acquireSlot(reply, project.id)) return reply; // sends 409/429
    const foundation = parsed.data.foundation ?? true;
    const inferDatasets = parsed.data.inferDatasets ?? false;
    const renderMode = parsed.data.renderMode ?? 'auto';
    const maxPages = clamp(parsed.data.maxPages ?? IMPORT_DEFAULT_PAGES, 1, IMPORT_PAGE_CEIL);
    const maxDepth = clamp(parsed.data.maxDepth ?? IMPORT_DEFAULT_DEPTH, 0, IMPORT_DEPTH_CEIL);
    const abort = new AbortController();
    // ASYNC mode detaches the work from the request, so the caller's socket closing is NOT a cancellation
    // — only an explicit job cancel is. In SYNC mode a dropped connection cancels — but only the CRAWL:
    // once writing has begun the import completes regardless (see WRITE_PHASE), because stopping
    // halfway through the media and content writes would leave a partial site.
    const wait = parsed.data.wait ?? false;
    if (wait) abortOnClose(reply, abort);

    const runImport = async (onProgress: (e: unknown) => void): Promise<Record<string, unknown>> => {
      const crawlResult = await crawl(
        url,
        { maxPages, maxDepth, sameOriginOnly: true, maxBytesTotal: MAX_CRAWL_BYTES, maxStylesheets: MAX_STYLESHEETS, renderMode },
        {
          fetchResource: makeFetcher(abort.signal),
          isAllowed: async (u) => !targetsPrivateHost(u),
          ...(render ? { render } : {}),
          onProgress,
          signal: abort.signal,
        },
      );
      endOfFetchPhase(abort.signal);
      if (crawlResult.site.pages.length === 0) throw new ImportEmptyError('no pages could be crawled from the URL');
      const media = makeMediaPort(ctx, project.slug, makeFetcher(WRITE_PHASE));
      return convertAndImport(ctx, project, crawlResult.site, media, onProgress, { truncated: crawlResult.truncated, warnings: crawlResult.warnings }, { foundation, inferDatasets }, abort.signal);
    };

    // SYNCHRONOUS (`wait: true`) — the original behaviour, kept for a small site and for callers that
    // would rather block than poll. A caller that times out and hangs up DURING THE CRAWL cancels it with
    // nothing written; one that hangs up after writing began gets a COMPLETE import it never hears about
    // (list_pages shows it) — never a half-written one.
    if (wait) {
      try {
        const noop = (): void => {};
        const report = await runImport(noop);
        return reply.send({ ok: true, ...report });
      } catch (err) {
        if (err instanceof ImportEmptyError) return reply.code(422).send({ error: err.message });
        if (err instanceof ImportCancelledError) {
          // The caller is gone; this answer reaches nobody. Logged as what it is, not as a server error.
          log.info({ projectId: project.id, url }, 'agent import cancelled during the crawl — nothing written');
          return reply.code(499).send({ error: err.message });
        }
        throw err;
      } finally {
        releaseSlot(project.id);
      }
    }

    // ASYNC (the DEFAULT) — a real crawl takes minutes, and an agent's tool call times out long before
    // that. The old synchronous-only route reported "The operation timed out" while the import went on
    // server-side, leaving the caller with no job id, no progress and no way to know whether a retry
    // would duplicate the work. Now the job id comes back immediately and the caller polls. An explicit
    // cancel follows the same two-phase rule: it stops the crawl, never a write in progress.
    const job = importJobs.start(project.id, url, abort);
    void runImport((e) => importJobs.progress(job.id, e))
      .then((report) => importJobs.finish(job.id, report))
      .catch((err: unknown) => importJobs.fail(job.id, err instanceof Error ? err.message : 'import failed'))
      .finally(() => releaseSlot(project.id));
    return reply.code(202).send({ ok: true, jobId: job.id, status: 'running', url, poll: `/projects/${project.id}/agent/import-website/${job.id}` });
  });

  // Poll an async import. Terminal states keep their report/error for a while so a caller that polls a
  // little late still gets the outcome rather than a bare 404.
  app.get<{
    Params: { projectId: string; jobId: string };
    Querystring: { waitMs?: string; since?: string };
  }>(
    '/projects/:projectId/agent/import-website/:jobId',
    { config: rl(120) },
    async (req, reply) => {
      const { project } = await resolveProject(req, 'content:write');
      const read = (): ImportJobView | undefined => importJobs.get(project.id, req.params.jobId);
      let job = read();
      if (!job) return reply.code(404).send({ error: 'unknown import job (it may have expired — check list_pages for what landed)' });

      // LONG-POLL. A crawl runs for minutes and there was no way to AWAIT it, only to ask again — so
      // agents spun: one made 25 status calls plus 7 shell `sleep`s (60/75/90/120/180/240/300s) and
      // spent its first ten minutes on nothing; another "burned ~15 turns purely waiting".
      // `waitMs` holds the request open until the job actually MOVES — a new progress line, or a
      // terminal state — so one call replaces a poll loop. Bounded, so it can never hang.
      const waitMs = Math.min(60_000, Math.max(0, Number(req.query.waitMs) || 0));
      const since = Math.max(0, Number(req.query.since) || 0);
      if (waitMs > 0 && job.status === 'running' && job.progress.length <= since) {
        const deadline = Date.now() + waitMs;
        // Server-side polling rather than an event emitter: the registry is a plain in-process Map and
        // this collapses N client round-trips into one, which is the whole point. 250ms is well under
        // any human-visible latency and costs a Map lookup.
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 250));
          job = read();
          if (!job) break; // swept mid-wait — fall through to the 404 below
          if (job.status !== 'running' || job.progress.length > since) break;
        }
        if (!job) return reply.code(404).send({ error: 'unknown import job (it may have expired — check list_pages for what landed)' });
      }
      // `progressCount` is what the caller feeds back as `since` on the next wait, so a long-poll
      // resumes from where it left off instead of returning instantly on already-seen lines.
      return reply.send({ ...job, progressCount: job.progress.length });
    },
  );

  // ──────────────────────────────── upload a ZIP/HTML bundle ────────────────────────────────
  app.post<{ Params: { projectId: string } }>('/projects/:projectId/import/upload/stream', { config: rl(5) }, async (req, reply) => {
    const { ctx, project } = await resolveProject(req, 'content:write');
    if (ctx.role !== 'owner') return reply.code(403).send({ error: 'only the project owner can import a website' });

    let buffer: Buffer;
    let filename: string;
    try {
      const file = await req.file({ limits: { fileSize: IMPORT_UPLOAD_MAX_BYTES, files: 1 } });
      if (!file) return reply.code(400).send({ error: 'no file uploaded' });
      filename = file.filename || 'upload';
      buffer = await file.toBuffer();
      // Belt-and-suspenders: @fastify/multipart throws on oversize by default, but also flag a silent truncation.
      if (file.file.truncated) return reply.code(413).send({ error: 'file exceeds the upload size limit' });
    } catch (err) {
      // toBuffer throws when the file exceeds the per-request size limit.
      if (err instanceof Error && /file too large|maxFileSize|request file too large/i.test(err.message)) {
        return reply.code(413).send({ error: 'file exceeds the upload size limit' });
      }
      return reply.code(400).send({ error: 'expected a multipart file upload' });
    }

    // Extract BEFORE hijacking so a bad archive returns a clean JSON 400 (with a helpful message).
    let upload: UploadResult;
    try {
      upload = await buildCapturedSiteFromUpload(buffer, filename);
    } catch (err) {
      if (err instanceof UploadError) return reply.code(400).send({ error: err.message });
      throw err;
    }

    if (!acquireSlot(reply, project.id)) return reply;
    const foundation = wantsFoundation(req);
    const inferDatasets = wantsInferDatasets(req);
    // No crawl here: the site arrived in the upload, so everything after it is the WRITE phase and runs
    // to completion (WRITE_PHASE). The hang-up only cuts short the optional source-screenshot cache.
    const abort = abortOnClose(reply);

    try {
      await streamImport(
        reply,
        async (onProgress) => {
          const media = makeMediaPort(ctx, project.slug, makeFetcher(WRITE_PHASE));
          return convertAndImport(ctx, project, upload.site, media, onProgress, { truncated: false, warnings: upload.warnings }, { foundation, inferDatasets }, abort.signal);
        },
        { projectId: project.id },
        log,
      );
    } finally {
      releaseSlot(project.id);
    }
  });
}

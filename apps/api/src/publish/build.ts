import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, sep } from 'node:path';
import { minify as minifyHtmlDocument } from 'html-minifier-terser';
import { thumbFileName, type SizeToken } from '@sitewright/image-pipeline';
import {
  ThumbMaterializer,
  rewriteMediaUrlsFlat,
  resolveThumbForHead,
  rebaseMediaHeadUrl,
  addThumbRef,
  addOriginalRef,
  type ThumbRefs,
} from './media-thumbs.js';
import { buildAliasMap, aliasResolver, flatMediaName } from './asset-alias.js';
import { PageWriter } from './page-writer.js';
import { rewriteTextureUrls, materializeTextures } from './publish-textures.js';
import {
  allRoutes,
  buildNav,
  datasetEntries,
  publishedDatasetEntries,
  keyedDatasets,
  extractClassNames,
  MAX_EXTRACTED_CLASS_TOKENS,
  isRichNavLabel,
  publishedPages,
  relativeRoot,
  resolveTemplateSource,
  GLOBAL_TEMPLATE_PREFIX,
  resolveLocaleEntries,
  resolveDatasetPageRefs,
  resolveCodeRef,
  translationsOf,
  localeOf as localeOfPage,
  pagesInLocale,
  pagePath,
  pagesById,
  childrenView,
  parentPageView,
  pagesContext,
  pageUrlsContext,
  reachablePartials,
  referencesChildren,
  referencesParentPage,
  resolveTranslations,
  WIDGET_PARTIALS,
  type ProjectBundle,
} from '@sitewright/core';
import {
  isLinkPage,
  type CaptchaRenderConfig, type Page, type Template } from '@sitewright/schema';
import {
  renderDocument,
  renderTemplate,
  TemplateError,
  type TemplateContext,
  decorateNav,
  resolveInternalUrl,
  relativizeInternalLinks,
  componentTypesInSource,
  formHasPickerField,
  componentAssets,
  systemI18nData,
  usesConsent,
  consentMountMarkup,
  usesThemeToggle,
  THEME_TOGGLE_CSS,
  THEME_TOGGLE_JS,
  preloaderHtml,
  PRELOADER_CSS,
  customPreloaderHtml,
  backToTopHtml,
  BACK_TO_TOP_CSS,
  resolveShopChannels,
  bookingRenderContext,
  resolveFormEndpoints,
  type RenderImageMap,
  type RenderSocialFeed,
  mediaForRender,
  RICH_CONTENT_SAFELIST,
  ciRichClasses,
  escapeHtml,
} from '@sitewright/blocks';
import { minifyJs, minifyCss, MINIFIER_VERSION } from './minify.js';
import {
  CORE_SCRIPT,
  CHROME_RUNTIME_SOURCES,
  backToTopUsesRuntime,
  coreBundleJs,
  coreRuntimes,
  standaloneRuntimes,
  type ChromeContext,
} from './chrome-runtimes.js';
import { compileUtilityCss, brandToTailwindTheme, createUtilityProbe } from '@sitewright/tailwind';
import { BODY_EFFECT_RUNTIMES } from './effect-runtimes.js';
import { relinkStylesheet, renderedClassHarvest, renderedStylesheetVersion } from './rendered-classes.js';
import { companyToOrganization } from './company-seo.js';
import { emitFaviconSet, type IconSet } from './favicon-assets.js';
import {
  renderSitemap,
  renderRobots,
  renderHtaccess,
  renderNetlifyRedirects,
  siteUrlFor,
  siteBase,
  renderSecurityTxt,
  securityTxtContacts,
  securityTxtExpires,
  SECURITY_TXT_PATH,
} from './seo.js';
import { renderContactPhp, hasContactPhpForm, hasPhpSmtpForm, PHP_SMTP_CONFIG_FILE } from './contact-php.js';
import { buildSearchIndex, type SearchPageInput } from './search-index.js';
import {
  validateAuthoredCart,
  cartMountContents,
  createCatalogAccumulator,
  harvestCatalogPages,
  finishCatalog,
  describeCatalogProblems,
  type CatalogProblem,
  type ShopCatalog,
} from '@sitewright/blocks';
import { buildDataFiles } from './data-files.js';
import { STATS_JS, STATS_SCRIPT, statsScriptTag, DEMO_SCRIPT, demoRuntimeJs, demoScriptTag, usesDemoRuntime } from '@sitewright/blocks';
import { demoBuildOptions, demoRuntimeData } from './demo-build.js';
import { statsRouteToken } from '../analytics/token.js';
import { MANIFEST_FILENAME } from './deploy/manifest.js';
import {
  toPublicForm,
  websiteEffectsClasses,
  websiteEffectsCustomCode,
  buildConsentMetaCsp,
  consentRuntimeIntegrations,
  authorContentCspOrigins,
  platformInjectedCspOrigins,
  gateAuthorIframes,
  DEFAULT_EMBED_CATEGORY,
  DEFAULT_SECURITY_TXT_EXPIRY_YEARS,
  RESERVED_TRANSLATION_DEFAULTS,
  type FormPublic,
  type MediaAsset,
} from '@sitewright/schema';

/**
 * The compiled utility stylesheet, written under {@link SCRIPT_DIR} and linked per page.
 *
 * ★ It lives beside the runtimes, NOT at the site root. The runtimes moved out of the root in 0.32.0
 * because a deploy to `/` dropped loose generated files straight into the customer's web root; the
 * stylesheet is exactly the same kind of file and was simply left behind by that move. Generated
 * output belongs in the bundled asset tree.
 */
const UTILITY_STYLESHEET = 'styles.css';
/** Per-component-type runtime chunk filename (e.g. Carousel → `c-carousel.js`). One file per component
 *  TYPE used anywhere on the site (written once, stable name → cached across every page that uses that
 *  type), and each page links ONLY the chunks for the components IT renders — so a simple page no longer
 *  ships the whole interactive-component bundle just because some other page uses a carousel. */
const componentChunkName = (type: string): string => `c-${type.toLowerCase()}.js`;
/** The color-scheme toggle + no-flash runtime, written at the site root and linked SYNC in <head>. */
const THEME_SCRIPT = 'theme.js';
// The CHROME runtimes (nav-link, preloader, nav-effects, nav-active, button-effects, back-to-top,
// sticky-header, scrollspy) own their own filenames in the shared registry — chrome-runtimes.ts — which
// also decides which of them are site-wide (concatenated into core.js) and which stay standalone.

/** A client-correctable publish failure (bad route graph) → maps to HTTP 409. */
export class PublishError extends Error {}

/**
 * A chrome-slot render error, with the one explanation that is never obvious from Handlebars' own.
 *
 * ★ A slot cannot compose SNIPPETS. Slots render with no partials — deliberately, so the editor's
 * click-to-edit bridge over slot content has nothing to drift against — but the error you get is
 * Handlebars' bare "The partial X could not be found", which reads like a missing snippet rather
 * than a capability the surface does not have. An agent rebuilding a site hit exactly this: it
 * factored its menu into a snippet, referenced it from `mainNav`, and the entire header vanished.
 */
export function slotHint(message: string): string {
  return /partial .* could not be found/i.test(message)
    ? `${message} — a chrome slot renders WITHOUT partials, so {{> snippet}} cannot be used here; inline the markup into the slot instead`
    : message;
}

/** One page that could not be rendered, in a build that carried on without it. */
export interface PageBuildFailure {
  /** The page's entity id — what an editor link or a log line needs to name it. */
  page: string;
  /** Its route, so the failure can be reported as a place a visitor would go. */
  path: string;
  /** The template error, verbatim. */
  message: string;
}

/** Metadata about one published build. */
export interface ReleaseManifest {
  publishedAt: string;
  routes: number;
  bytes: number;
  /**
   * Pages that failed to render, DRAFT PREVIEW ONLY — a publish still fails whole on the first bad
   * page, because a broken page must never reach a live site. Empty/absent when everything rendered.
   */
  pageFailures?: PageBuildFailure[];
  /**
   * Pages left OUT of the site-search index because they are raw-fidelity imports, which are not
   * indexed until nativized (docs/site-search.md §3.1). Absent when none were skipped. Reported
   * rather than silent: a partially nativized site has a partially searchable corpus, and an author
   * whose page is unfindable is owed the reason.
   */
  searchSkippedRawHtml?: number;
  /**
   * Locales whose search corpus passed {@link SEARCH_INDEX_WARN_PAGES}. A visitor downloads one
   * locale's index on first search, so this is the number that matters — not the site total.
   */
  searchLargeLocales?: Array<{ locale: string; pages: number }>;
  /**
   * Problems found building the SHOP CATALOG SNAPSHOT that did NOT fail the publish.
   *
   * ★ They only fail a publish when the shop has a `checkout` channel, i.e. when a price is about to
   * become a real charge. For a mini-shop the prices were never authoritative, so a malformed one
   * costs a cart line rather than a wrong amount, and refusing to publish the whole site over it
   * would be a worse trade. Reported either way — a buy button nobody can use is owed a reason.
   */
  shopCatalogWarnings?: string[];
  /**
   * Problems with an AUTHORED cart drawer — a fork that has lost a part the runtime needs, or a
   * button naming a channel that no longer exists.
   *
   * ★ Warnings, never publish errors. A half-forked drawer must not block deploying the rest of a
   * site: the cart is one feature on one page, and refusing the whole publish over it would make
   * forking feel dangerous, which is the opposite of the point. But it must not be SILENT either —
   * the failure mode is a drawer that renders beautifully and does nothing.
   */
  shopCartWarnings?: string[];
  /**
   * The sealed SHOP CATALOG SNAPSHOT — the price list the payment endpoints charge against.
   *
   * ★★ ATTACHED AFTER release.json IS WRITTEN, AND DELIBERATELY NEVER IN IT. release.json is part of
   * the published output and is served to anybody who asks; this object carries every SKU's price AND
   * the author's declared stock levels, which is competitive information no visitor is owed. It rides
   * back to the caller in memory (and through the worker's JSON result) purely so the main process
   * can persist it — the same "attached afterwards" arrangement `pageFailures` uses, for the same
   * reason: the published manifest describes the release, not the platform's bookkeeping.
   */
  shopCatalog?: ShopCatalog;
  /** The same, ONE PER MARKET (keyed by market id), for a shop with markets — instead of `shopCatalog`. */
  shopCatalogs?: Record<string, ShopCatalog>;
  /**
   * Problems with `website.dataFiles` that did NOT fail the publish: a source that resolved to nothing,
   * a duplicate path, a file over the size cap. Each one means the site shipped a data file that is
   * empty — or shipped none where the author declared one — and the page fetching it will render an
   * empty list with no other clue. Absent when every declared file emitted cleanly.
   */
  dataFileWarnings?: string[];
  /**
   * Pages whose `{{#each page.children}}` listing hit {@link MAX_PAGE_CHILDREN} and therefore rendered
   * FEWER children than the page has. Absent when nothing was dropped.
   *
   * ★ This used to be a bare `.slice()` with no signal anywhere: a news index with 831 posts published
   * 500 of them and looked complete. A partial listing the author cannot detect is worse than a loud
   * one — same reasoning as `searchSkippedRawHtml` above. Only pages that actually LOOP their children
   * are reported; a parent that never lists them lost nothing.
   */
  childrenTruncated?: Array<{ page: string; shown: number; total: number }>;
  /**
   * The utility sheet's candidate set hit a ceiling, so some classes the pages use may be missing from
   * `styles.css`: `droppedUtilities` render-only utilities past MAX_RENDERED_CLASS_TOKENS (junk never
   * counts toward it), and `cappedScans` scans of one source, body or slot that hit extractClassNames'
   * per-call cap. Absent when nothing was left out. Logged once per build by the caller.
   */
  utilityClassesCapped?: { renderedUtilities: number; droppedUtilities: number; cappedScans: number };
}

/**
 * The document a failed page serves in the draft preview.
 *
 * ★ The alternative — and what this replaces — was failing the WHOLE build: one page with a dangling
 * reference froze every page of the project on its last good build, serving stale HTML with a 200 and
 * no signal anywhere. The author edits, nothing changes, and nothing says why. Here the damage stays
 * on the page that has the problem, and that page says what the problem is.
 *
 * Self-contained and inert: no styles, scripts or assets from the site, because whatever the site
 * ships may itself be what failed.
 */
function previewErrorPage(failure: PageBuildFailure, title: string | undefined): string {
  const head =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>Preview error — ${escapeHtml(title ?? failure.page)}</title>` +
    '<style>' +
    'body{margin:0;padding:48px 24px;font:16px/1.6 system-ui,sans-serif;color:#1e293b;background:#f8fafc}' +
    'main{max-width:44rem;margin:0 auto}' +
    'h1{margin:0 0 8px;font-size:22px}' +
    'p{margin:0 0 16px;color:#475569}' +
    'code{background:#e2e8f0;border-radius:4px;padding:1px 5px;font-size:14px}' +
    'pre{background:#fff;border:1px solid #e2e8f0;border-left:4px solid #dc2626;border-radius:8px;' +
    'padding:14px 16px;overflow-x:auto;font-size:14px;white-space:pre-wrap;color:#b91c1c}' +
    '</style></head><body><main>';
  return (
    `${head}<h1>This page could not be rendered</h1>` +
    `<p>Every other page in this preview is up to date — only <code>${escapeHtml(failure.path)}</code> is affected.</p>` +
    `<pre>${escapeHtml(failure.message)}</pre>` +
    `<p>Page <code>${escapeHtml(failure.page)}</code>. Fix the source and the preview rebuilds on the next change.</p>` +
    '</main></body></html>'
  );
}

// Output path segments come from validated routes, but we still reject anything
// that could traverse, then confine the resolved path to the output directory.
// `%` is excluded: Fastify percent-decodes serve paths, so a `%`-bearing slug
// would be written but never reachably served.
const SAFE_OUT_SEGMENT = /^[A-Za-z0-9._~-]+$/;

// Bound the total GENERATED bytes a single build writes to disk (pages, CSS, sitemap, search index —
// copied media assets are not counted here). A pathological project could otherwise fill the disk
// during the in-process build.
//
// ★ 100 MiB was too low for an ordinary site, and the comment claimed it was "operator-configurable"
// while nothing wired it to anything. A 1,162-page bilingual school site generated ~102 MiB of HTML —
// so EVERY build failed, the preview silently kept serving the last successful one, and the site
// looked like it was missing content that was in fact present. 512 MiB matches the import worker's
// ceiling and leaves room for a large multilingual site; SW_MAX_OUTPUT_MB overrides it.
const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024 * 1024;
/** Media files copied into a build at once (I/O-bound: the CPU only waits on them). */
const MEDIA_COPY_CONCURRENCY = 8;
/** Page files being written while the next pages render — bounds the HTML held in memory. */
const PAGE_WRITE_CONCURRENCY = 16;
/** Hand the thumbnails found so far to the materializer after every this many pages. */
const THUMB_SCHEDULE_EVERY = 25;

/** Operator override, in MiB (`SW_MAX_OUTPUT_MB=1024`). Invalid/absent → the default above. */
export function configuredMaxOutputBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.SW_MAX_OUTPUT_MB);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) * 1024 * 1024 : DEFAULT_MAX_OUTPUT_BYTES;
}

/** Pages in ONE locale past which the search index is worth sharding (docs/site-search.md §11.2). */
const SEARCH_INDEX_WARN_PAGES = 250;

function relPathForSlug(slug: string | undefined): string {
  if (!slug) return 'index.html';
  const segments = slug.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || !SAFE_OUT_SEGMENT.test(segment)) {
      throw new PublishError(`unsafe route segment: ${segment}`);
    }
  }
  return join(...segments, 'index.html');
}

export interface BuildSiteOptions {
  /** Absolute output directory for this project's site. */
  outDir: string;
  bundle: ProjectBundle;
  /** ISO timestamp for the release (injected for deterministic tests). */
  publishedAt: string;
  /** Project media metadata (enables optimized, bundled `<picture>` output). */
  media?: readonly MediaAsset[];
  /** Reads a media binary (assetId, file) — used to copy assets (incl. `kind:'font'`) into the artifact. */
  readMedia?: (assetId: string, file: string) => Promise<Buffer>;
  /**
   * Writes a generated image derivative back into the media store, so the next build reads it instead
   * of re-encoding it (the same cache the on-demand `/media?size=` route fills). Omit where the build
   * has no writable store — the isolated worker, for one — and it simply encodes every time.
   */
  storeMedia?: (assetId: string, file: string, data: Buffer) => Promise<void>;
  /**
   * The validated on-disk path of a stored media file. With it the build COPIES media and cached
   * derivatives with the kernel (a reflink where the filesystem has them) instead of reading each
   * file into the heap and writing it back, and encodes read originals from disk. Omit where there is
   * no shared filesystem (the isolated worker); `readMedia` is used then.
   */
  mediaFilePath?: (assetId: string, file: string) => string;
  /**
   * Where `readMedia` / `storeMedia` / `mediaFilePath` read and write: the media store's root and this
   * project's slug. The build itself never reads it; a runner that cannot carry those functions — a
   * worker thread — rebuilds them from it. Without it, such a runner builds on the main thread instead.
   */
  mediaSource?: { root: string; projectSlug: string };
  /**
   * Admission for one image encode, with its expected memory cost — the instance's image gate. With it
   * the build encodes up to `encodeConcurrency` images at once; without it, one at a time.
   */
  runEncode?: <T>(estimateBytes: number, fn: () => Promise<T>) => Promise<T>;
  /** Encodes the build may have in flight at once (only with `runEncode`; default 1). */
  encodeConcurrency?: number;
  /** Max total HTML/CSS bytes written before aborting (default 100 MiB). */
  maxOutputBytes?: number;
  /**
   * The SiteWright platform's public base URL (e.g. `https://cms.agency.com`).
   * Exported `Form` blocks post to `<publicBaseUrl>/f/<projectId>/<formId>`; when
   * unset, a same-origin `/f/…` path is emitted (works only when the export is
   * served by the platform itself, e.g. the in-container preview).
   */
  publicBaseUrl?: string;
  /** The PROJECT's captcha provider + site key (public); absent → captcha forms render inert. */
  captcha?: CaptchaRenderConfig;
  /**
   * The project's SOCIAL FEEDS, one per channel: `{{#sw-feed}}` renders the channel's dataset, and — when `live` —
   * points the page's runtime at the feed's public JSON beside the form endpoint (absolute with a `publicBaseUrl`,
   * root-relative otherwise). Not live where the site cannot reach the platform (a remote host, no public address).
   */
  socialFeeds?: ReadonlyArray<{ channel: string; id: string; sourceUrl: string; sourceName: string | null; live: boolean }>;
  /**
   * BUILT-IN STATISTICS: the project's route-signing key (see analytics/token.ts). With it, and with
   * `website.statistics.enabled` on, every page links the tracker and carries its signed route; without it
   * (the draft preview, the page-speed audit's throwaway build) no page does. The collector is
   * `<publicBaseUrl>/a/<projectId>` — root-relative when no public URL is configured, like the form endpoint.
   */
  stats?: { key: string };
  /**
   * The publish-time JSON snapshot fetched from `website.jsonDataUrl` (already SSRF-guarded,
   * fetched + parsed in the main process). Exposed to templates as `{{ website.json_data }}`.
   */
  jsonData?: unknown;
  /**
   * Reusable Handlebars partials (snippet name → source) a source page can compose with
   * `{{> name}}`. Validated by `renderTemplate` like the page source. Matches the editor preview,
   * which already loads these — this closes the publish-side gap.
   */
  snippets?: Record<string, string>;
  /**
   * The runtime GLOBAL template library (admin-edited `global:<id>` templates), stored with bare ids.
   * Omitted → `resolveTemplateSource` uses the built-in constants. Threaded to the isolated worker.
   */
  globalTemplates?: Template[];
  /** Minify each rendered page's HTML before writing (the `website.minifyHtml` publish option). */
  minifyHtml?: boolean;
  /**
   * A DEMO COPY, for a deploy target with `demo` on: the live features work in the browser and nothing is sent.
   * Every receiver is left out (see demo-build.ts), and each page loads the demo runtime in place of the
   * encoded endpoint blob. Never the draft preview, a publish to Local Hosting, or the page-speed audit.
   */
  demo?: boolean;
  /**
   * A copy built only for the page-speed audit, never served to anyone: each page's base stylesheet leaves out the
   * incomplete-form submit dim, so Lighthouse's contrast check judges the button as the author styled it (see
   * `BaseStylesOptions.audit` in @sitewright/blocks).
   */
  audit?: boolean;
  /**
   * The platform's search engine verification tags (`content` values), put in every page's `<head>` so Google and
   * Bing can confirm the platform account owns the site. Publish and deploy builds only; see `SiteRegistrar`.
   */
  siteVerification?: { google?: string; bing?: string };
  /**
   * First-party runtime injected INLINE into every rendered page (preview only). The live
   * preview's parent-bridge reports the iframe's location to the editor shell so it can
   * auto-reload / auto-navigate on a content change. Empty in a published build — the
   * artifact stays clean and self-contained.
   */
  previewRuntime?: string;
  /**
   * The build's CLOCK (ms since the epoch), read once for the whole build: which pages and entries are live
   * (their publishAt/unpublishAt), which elements are inside their show-from/until window, and what
   * `{{sw-date "now"}}` / `sw-where … 'now'` mean. Absent → the time the build starts. A preview "as of" a
   * later date is a build with this clock moved (see `previewAsOf`).
   */
  now?: number;
  /**
   * A preview of the site AS IT WILL BE BUILT at `now`: dataset entries are filtered by their schedule like a
   * published build (the everyday preview shows draft entries too). Only meaningful with `previewRuntime`.
   */
  previewAsOf?: boolean;
  /**
   * Progress reporter for a build a human is WAITING ON — the always-on draft preview, where a cold
   * project renders every page, re-encodes every image and compiles the stylesheet before the first
   * byte reaches the iframe. Without it the wait is a blank shell with nothing to say which of those
   * steps is the slow one. Optional and best-effort: it is dropped on the way into the isolated
   * worker (which serializes its job), and the publish path passes nothing at all.
   */
  onProgress?: (progress: BuildProgress) => void;
  /**
   * Stops the build at its next step boundary (each page, each image, each phase) — for a build whose
   * caller can go away, like the page-speed audit's throwaway build. Without it an abandoned audit
   * kept rendering a whole site inside a render slot nobody was waiting on. The build throws the
   * signal's reason and discards its temp dir exactly as for any other failure.
   */
  signal?: AbortSignal;
}

/** A build step worth telling a waiting human about. `done`/`total` are set where the step is a
 *  countable loop — rendering pages, and re-encoding referenced images — so the UI can say "12 of 93"
 *  instead of an unmoving label. Steps that are one indivisible action report the phase alone. */
export interface BuildProgress {
  phase: 'preparing' | 'media' | 'pages' | 'styles' | 'scripts' | 'finalizing';
  done?: number;
  total?: number;
}

/** The published directory that holds each project's bundled asset binaries. */
export const ASSET_DIR = '_assets';
/**
 * Where the platform's own runtime scripts live: a RESERVED subdirectory of the bundled asset tree.
 *
 * ★ They used to sit at the site ROOT — a 254-file site put 21 loose `.js` files beside `index.html`,
 * and a deploy to `/` dropped them straight into the customer's web root. `_assets/` is where bundled
 * output already belongs; the `_sw/` segment keeps them apart from imported media (flattened to
 * `_assets/<alias>-<name>`) and from platform textures (`_assets/_textures/`), which is what lets the
 * serving layer tell OUR scripts from a cloned site's imported ones — the latter must never execute on
 * the cookie-bearing app origin. See PLATFORM_SCRIPT_PATH in store.ts.
 */
export const SCRIPT_DIR = `${ASSET_DIR}/_sw`;

/**
 * Conservatively minify a rendered page (the `website.minifyHtml` option). `conservativeCollapse`
 * collapses whitespace runs to a single space (never to zero) so inline-element spacing is preserved;
 * inline CSS/JS are left untouched (already compiled/minified upstream). Falls back to the original
 * HTML if the minifier throws on some edge case — minification is cosmetic and must never fail a publish.
 */
async function minifyPageHtml(html: string): Promise<string> {
  try {
    return await minifyHtmlDocument(html, {
      collapseWhitespace: true,
      conservativeCollapse: true,
      removeComments: true,
      keepClosingSlash: true,
      caseSensitive: true,
      minifyCSS: false,
      minifyJS: false,
    });
  } catch {
    return html;
  }
}

/**
 * Copies every NON-image media asset's files FLAT into `<base>/_assets/` as `<alias>-<file>`
 * (path-safe). Fonts (each face), inline stylesheet/script, AND raw (non-image) blobs all land in the
 * single flat dir — the `<alias>-` prefix keeps two same-named files apart, and the raw `/file/`
 * segment the editor URL used is dropped. IMAGES are intentionally NOT copied here: their responsive
 * thumbnails are generated from the retained original by `materializeImageThumbs` once the referenced
 * sizes are known (after the page loop), so the export ships only referenced sizes.
 */
async function copyMedia(
  base: string,
  media: readonly MediaAsset[],
  readMedia: (assetId: string, file: string) => Promise<Buffer>,
  alias: (id: string) => string,
  filePath?: (assetId: string, file: string) => string,
): Promise<void> {
  const dir = join(base, ASSET_DIR);
  /* v8 ignore next -- defensive: constant `_assets` can't escape base */
  if (!resolve(dir).startsWith(base + sep)) return;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant `_assets` under base
  await mkdir(dir, { recursive: true });
  const jobs: Array<{ id: string; file: string; target: string }> = [];
  for (const asset of media) {
    // Images are materialized separately (on-demand thumbnails); skip them here.
    if (asset.kind === 'image') continue;
    const files = asset.kind === 'font' ? asset.files.map((f) => f.file) : [asset.storedName];
    const a = alias(asset.id); // asset.id is IdSchema-validated; file names are FileNameSchema-validated.
    for (const file of files) {
      const target = resolve(dir, flatMediaName(a, file));
      /* v8 ignore next -- defensive: validated id + file name can't escape */
      if (!target.startsWith(resolve(dir) + sep)) continue;
      // A social feed's media has its own sub-folder (`_assets/social/<channel>/`).
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined to base/_assets just above
      if (dirname(target) !== resolve(dir)) await mkdir(dirname(target), { recursive: true });
      jobs.push({ id: asset.id, file, target });
    }
  }
  // Several at a time, and by the KERNEL where there is a shared filesystem: one at a time, each read
  // whole into the heap and written back, a project's 165 files (272 MB) took 2.6 s of a cold preview
  // with the CPU idle. A reflink makes the copy near-free on a copy-on-write store.
  let failure: unknown;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (failure === undefined && next < jobs.length) {
      const { id, file, target } = jobs[next++]!;
      try {
        if (filePath) {
          // The store path is validated by filePath; the target is confined above.
          await copyFile(filePath(id, file), target, fsConstants.COPYFILE_FICLONE);
        } else {
          const data = await readMedia(id, file);
          // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined to base/_assets
          await writeFile(target, data);
        }
      } catch (err) {
        // A missing variant is tolerable; any other I/O error (disk full,
        // permissions) must fail the build so a partial artifact isn't swapped in.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') failure ??= err;
      }
    }
  };
  // Every copy in flight settles before a failure is raised — nothing may still be writing into a
  // directory the caller is about to remove.
  await Promise.all(Array.from({ length: Math.min(MEDIA_COPY_CONCURRENCY, jobs.length) }, worker));
  if (failure !== undefined) throw failure;
}

/**
 * Which file of a font the PAGES should name for a face: the first one of that font with the same bytes.
 *
 * Google serves a variable font as one file for every weight, and the library keeps a copy per weight
 * (`inter-400.woff2`, `inter-700.woff2`). Two addresses are two downloads, so a page with a regular text and
 * a bold heading fetched the same 40 KB twice. One address is fetched once; each weight still has its own
 * `@font-face` rule, which is what makes the browser draw that weight from the shared file.
 *
 * Every file is still copied (copyMedia): the site's own CSS may name any of them. Google fonts only: an uploaded
 * font is as many different files as were uploaded, and reading those (5 MB each) on every build finds nothing.
 */
async function sharedFontFiles(
  media: readonly MediaAsset[],
  readMedia: (assetId: string, file: string) => Promise<Buffer>,
): Promise<(assetId: string, file: string) => string> {
  const shared = new Map<string, string>();
  for (const asset of media) {
    if (asset.kind !== 'font' || asset.source !== 'google' || asset.files.length < 2) continue;
    const firstWith = new Map<string, string>();
    for (const { file } of asset.files) {
      const bytes = await readMedia(asset.id, file).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err; // a missing file is tolerable, as in copyMedia; a failing disk is not
        return undefined;
      });
      if (!bytes) continue;
      const digest = createHash('sha256').update(bytes).digest('hex');
      const first = firstWith.get(digest);
      if (first === undefined) firstWith.set(digest, file);
      else shared.set(`${asset.id}/${file}`, first);
    }
  }
  return (assetId, file) => shared.get(`${assetId}/${file}`) ?? file;
}

/**
 * Generates a static site for a project bundle: one `index.html` per page, rendered by
 * the pure `@sitewright/blocks` renderer. Drafts are excluded (published build).
 * Pure Node — no Astro toolchain — so it runs inside the single API container.
 *
 * The artifact is SELF-CONTAINED: uploaded media is copied into `media/` and
 * referenced by page-relative paths, and Image blocks render optimized
 * `<picture>` (AVIF/WebP + fallback), so the export works unchanged on any
 * external webspace (the product exports; it does not host).
 *
 * NOTE (fidelity): styling uses the framework-free renderer's brand-variable CSS
 * rather than a full Tailwind build — close, not byte-identical to a hypothetical
 * Astro build. NOTE (in-container preview): `/sites/<slug>/` is a build
 * preview only; the downloadable/deployable artifact is the product.
 *
 * The site is built into a sibling temp dir and swapped in via `rename`, so a
 * mid-build failure leaves the previously-published site intact.
 */

/**
 * Embed hosts whose player REQUIRES first-party storage, so it cannot run in a preview at all.
 *
 * A preview document is sandboxed WITHOUT `allow-same-origin` (that is the whole security boundary —
 * see `PREVIEW_SANDBOX_TOKENS`), and sandbox flags are inherited by nested frames. The embed therefore
 * lands on an OPAQUE origin where `localStorage` throws, and these players bail before instantiating.
 *
 * MEASURED, first-party control page vs the same page sandboxed (Chromium 1223):
 *   - no sandbox                         → player ✓ video ✓ storage OK
 *   - `sandbox="allow-scripts"`          → player ✗ video ✗ storage SecurityError
 *   - `+ allow-same-origin`              → player ✓ video ✓ storage OK
 *   - CSP `sandbox allow-scripts`        → player ✗ video ✗ storage SecurityError
 * `youtube-nocookie.com` behaves identically — it is NOT a workaround.
 *
 * Deliberately narrow: Google Maps and OpenStreetMap embeds DO render sandboxed (measured), so a map
 * keeps working and is not swapped. Only add a host here after measuring it fail.
 */
const STORAGE_BOUND_EMBED_HOSTS: ReadonlyArray<{ match: RegExp; label: string }> = [
  { match: /^(?:www\.)?youtube(?:-nocookie)?\.com$/i, label: 'YouTube' },
  { match: /^(?:www\.)?youtu\.be$/i, label: 'YouTube' },
  { match: /^player\.vimeo\.com$/i, label: 'Vimeo' },
];

/**
 * Drop the LOADING-PLACEHOLDER classes when copying an embed's class list onto a static stand-in.
 *
 * The platform's media rule defers iframes via the lazy runtime (`data-src`) + a `.skeleton` shimmer, so a lazy embed's
 * class list usually carries `skeleton` and/or `loading`. Copying those verbatim onto the placeholder
 * breaks it in two ways, and neither is subtle:
 *
 *   · `.skeleton` is an ANIMATED SHIMMER with its own background-color. On a real embed it is covered
 *     the moment the content paints; on the placeholder nothing ever paints over it, so the card sits
 *     under a pulsing grey wash forever.
 *   · `.loading` is worse. base-css neutralises daisyUI's spinner ONLY for media —
 *     `:is(iframe, img, video, embed, object).loading` — and the placeholder is a DIV, so it gets the
 *     raw component instead: a 1.5rem box with `aspect-ratio:1` and a mask. The card collapses to a
 *     small square with its contents masked away, which reads as "the preview is broken".
 *
 * The `loading-*` modifiers go with it: they only mean anything alongside `loading`, and leaving them
 * behind is litter that a future daisyUI could give independent meaning.
 */
function dropLoadingPlaceholderClasses(cls: string): string {
  return cls
    .split(/\s+/)
    .filter((c) => c !== '' && c !== 'skeleton' && c !== 'loading' && !c.startsWith('loading-'))
    .join(' ');
}

/** The watch URL a visitor should be sent to for an embed URL (`/embed/<id>` → a real watch page). */
function watchUrlFor(src: string): string {
  const m = /^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{5,20})/i.exec(src);
  if (m) return `https://www.youtube.com/watch?v=${m[1]}`;
  const v = /^https?:\/\/player\.vimeo\.com\/video\/(\d+)/i.exec(src);
  if (v) return `https://vimeo.com/${v[1]}`;
  return src;
}

/**
 * PREVIEW-ONLY: replace an embed that cannot run sandboxed with a placeholder that OPENS IT.
 *
 * The author still sees the embed's real box (same `class`/`style`, so layout is unchanged) plus a
 * button that opens the video in a new tab — `allow-popups allow-popups-to-escape-sandbox` are in the
 * preview sandbox, so that lands un-sandboxed at the real origin and plays. Previously the frame just
 * painted blank, with nothing to explain why. The PUBLISHED site is untouched and embeds normally.
 */
export function replacePreviewStorageEmbeds(html: string): string {
  return html.replace(/<iframe\b[^>]*>\s*<\/iframe>/gi, (tag) => {
    // `data-src` too: the platform lazy-loads third-party embeds, so the URL is usually NOT in `src`.
    const src = (/\bsrc="([^"]*)"/i.exec(tag)?.[1] || /\bdata-src="([^"]*)"/i.exec(tag)?.[1] || '').replace(/&amp;/g, '&');
    let host: string;
    try {
      host = new URL(src).host;
    } catch {
      return tag; // relative / malformed / about:blank — not a third-party embed
    }
    const hit = STORAGE_BOUND_EMBED_HOSTS.find((h) => h.match.test(host));
    if (!hit) return tag;
    // These come from the ALREADY-serialized page HTML (so `&` and `"` are entity-escaped). Escape the
    // raw `<`/`>` a serializer may leave in an attribute value before re-emitting into text/attributes;
    // NOT `&`, which is already encoded — re-escaping would double-encode it.
    const esc = (v: string): string => v.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const title = esc(/\btitle="([^"]*)"/i.exec(tag)?.[1] || `${hit.label} video`);
    // The loading-placeholder classes are stripped BEFORE escaping — this is a static stand-in, not a
    // thing that will finish loading (see dropLoadingPlaceholderClasses).
    const cls = esc(dropLoadingPlaceholderClasses(/\bclass="([^"]*)"/i.exec(tag)?.[1] || ''));
    const style = esc(/\bstyle="([^"]*)"/i.exec(tag)?.[1] || '');
    // The watch URL is usually rebuilt from an id we matched ourselves — but watchUrlFor FALLS BACK to
    // the author's own src for a host we recognise on a path we don't, so it is not inherently clean.
    // Escape it exactly like the attributes above rather than reasoning about which branch produced it.
    // (`&` is already encoded in this serialized HTML; re-escaping it would double-encode.)
    const watch = esc(watchUrlFor(src)).replace(/"/g, '&quot;');
    return (
      `<div${cls ? ` class="${cls}"` : ''} style="${style};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.6rem;text-align:center;padding:1.25rem;box-sizing:border-box;background:var(--color-base-200,#f3f4f6);color:var(--color-base-content,#4b5563);border:1px dashed var(--color-base-300,#d1d5db);border-radius:var(--radius-box,1rem)">` +
      `<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none"/></svg>` +
      `<strong style="font-weight:600">${title}</strong>` +
      `<span style="font-size:.8125rem;opacity:.8;max-width:38ch">${hit.label} can't play inside the sandboxed preview — its player needs first-party storage. It plays normally on the published site.</span>` +
      `<a href="${watch}" target="_blank" rel="noopener noreferrer" style="font-size:.8125rem;font-weight:600;color:inherit;text-decoration:underline">Watch on ${hit.label} \u2197</a>` +
      `</div>`
    );
  });
}

/**
 * PREVIEW-ONLY: replace a self-hosted PDF `<iframe>` with a static placeholder card. Chromium refuses to
 * instantiate its built-in PDF viewer inside the sandboxed (`sandbox allow-scripts`) preview frame
 * (`ERR_BLOCKED_BY_CLIENT`), so the real iframe would show the browser's "blocked" page in the editor
 * preview + every screenshot tool. The PUBLISHED/deployed site (a real, non-sandboxed origin) keeps the
 * working inline viewer, so this swap is gated on `previewMode` only. No script — pure static markup.
 */
export function replacePreviewPdfEmbeds(html: string): string {
  return html.replace(/<iframe\b[^>]*>\s*<\/iframe>/gi, (tag) => {
    // Match the SRC specifically (not the whole tag) — a non-PDF embed whose title/attr merely mentions a
    // ".pdf" must not be swapped. Only a self-hosted PDF file src qualifies.
    const src = /\bsrc="([^"]*)"/i.exec(tag)?.[1] ?? '';
    if (!/\.pdf(?:[?#]|$)/i.test(src)) return tag;
    // `title`/`style` come from the ALREADY-serialized page HTML, where the serializer entity-escaped `&`
    // and `"`. It may leave `<`/`>` raw in an attribute value, so escape ONLY those before re-emitting into
    // the <strong> text / aria-label (closes the injection vector) — NOT `&`, which is already encoded
    // (re-escaping it would double-encode `&amp;` → `&amp;amp;`).
    const t = (/\btitle="([^"]*)"/i.exec(tag)?.[1] || 'PDF document').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const style = /\bstyle="([^"]*)"/i.exec(tag)?.[1] || 'min-height:80vh';
    return (
      `<div role="img" aria-label="${t} (PDF)" style="${style};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.75rem;text-align:center;padding:2rem;box-sizing:border-box;background:var(--color-base-200,#f3f4f6);color:var(--color-base-content,#4b5563);border:1px dashed var(--color-base-300,#d1d5db);border-radius:var(--radius-box,1rem)">` +
      `<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h4"/></svg>` +
      `<strong style="font-weight:600">${t}</strong>` +
      `<span style="font-size:.8125rem;opacity:.8;max-width:34ch">Inline PDF preview isn't available in the editor — the browser blocks its PDF viewer inside the sandboxed preview. It renders on the published site.</span>` +
      `</div>`
    );
  });
}

export async function buildSite(input: BuildSiteOptions): Promise<ReleaseManifest> {
  // A demo copy is the same build over rewritten inputs: no receiver ever reaches the renderer.
  const opts = input.demo ? demoBuildOptions(input) : input;
  const { outDir, bundle, publishedAt } = opts;
  // ONE clock for the whole build, so every page agrees on what is live (see BuildSiteOptions.now).
  const clock = opts.now ?? Date.now();
  const media = opts.media ?? [];
  const maxOutputBytes = opts.maxOutputBytes ?? configuredMaxOutputBytes();
  // Progress is a courtesy to whoever is watching a spinner, never a build dependency: a throwing
  // reporter must not be able to fail a build that is otherwise fine. The progress points are also
  // the build's step boundaries, so they are where an abort is honoured (OUTSIDE the reporter's
  // try — an abort must fail the build, unlike a broken reporter).
  const report = (progress: BuildProgress): void => {
    opts.signal?.throwIfAborted();
    try {
      opts.onProgress?.(progress);
    } catch {
      /* a broken reporter is not a broken build */
    }
  };
  report({ phase: 'preparing' });
  // The live-preview draft build (set when a previewRuntime is injected). The preview is a faithful
  // WYSIWYG surface, so it now shows the configured loading overlay too (authors asked to SEE it) —
  // its clear runs on the iframe's own `window.load` (same-context, reliable) and has an 8s failsafe
  // in PRELOADER_JS, so it can never stay stuck covering the page. The published site is unaffected.
  const previewMode = opts.previewRuntime !== undefined;
  // The preview injects `opts.previewRuntime` as an INLINE <script>. It runs via the published script-src's
  // `'unsafe-inline'` (which the meta now always carries for the OWNER's authored JS). We DELIBERATELY no
  // longer feed a per-runtime sha256 hash into the meta: per the CSP spec, a hash in the source list makes
  // `'unsafe-inline'` be ignored, which would then block the author's own inline scripts in the (sandboxed,
  // opaque, safe) preview. The sandbox — not a hash allow-list — is the preview's security boundary.
  const base = resolve(outDir);
  const tmp = `${base}.tmp`;

  // Drafts are excluded from EVERY build — published and draft-preview alike: filter once, so routes,
  // auto-nav, `page.children`/`page.parent`, `{{pages.*}}`, hreflang, the sitemap and the site-search
  // index all see only published pages.
  //
  // ★ The preview used to pass the unfiltered list (an `includeDrafts` switch), which made ONE list do
  // two different jobs — the route set AND "which pages exist". A draft page therefore got a route (the
  // point) but also leaked into all eight of the surfaces above, so the preview quietly disagreed with
  // the site it is meant to be a preview OF: a menu entry that will not be there, a sitemap.xml naming
  // draft URLs at the production host, a draft findable in site search. A draft page is now simply not
  // part of the site on either surface. To LOOK at one, use the per-page render
  // (`POST /projects/:id/preview` — the editor's Preview / Live Preview), which takes any page by id.
  //
  // Draft dataset ENTRIES are a separate axis and keep their old behaviour: filtered at the binding
  // boundary below, visible in the preview.
  const pubBundle: ProjectBundle = {
    ...bundle,
    pages: publishedPages(bundle.pages, clock),
  };
  let routes;
  try {
    routes = allRoutes(pubBundle);
  } catch (err) {
    // e.g. duplicate route slugs — author-correctable.
    throw new PublishError(err instanceof Error ? err.message : 'invalid route graph');
  }

  await rm(tmp, { recursive: true, force: true });
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- tmp derives from a resolved, validated dir
  await mkdir(tmp, { recursive: true });
  // Work still running in the background (thumbnails, page writes). A failed build waits for it before
  // removing the temp dir, so nothing is still writing into a directory that is being deleted.
  let drainBackground: () => Promise<void> = async () => {};
  try {
    // Draft ENTRIES appear in the preview but NOT in a published build, so `{{#each dataset.x}}` loops +
    // keyed `{{item.x.key}}` show published entries only once the site is live. Unlike draft PAGES (which
    // are absent from both builds — see `pubBundle` above), an entry has no route of its own: it is only
    // ever visible THROUGH a page, so showing work-in-progress entries cannot make the preview advertise
    // a URL that will not exist. Keyed on `previewMode` — the same switch that injects the parent-bridge.
    const datasets = previewMode && !opts.previewAsOf ? datasetEntries(bundle) : publishedDatasetEntries(bundle, clock);
    // Resolvable `{{> name}}` partials. `opts.snippets` carries the global snippets (a DB read —
    // admin-editable, so it MUST come from the caller, not a constant) ∪ the project's snippets. The
    // MANAGED Widget bodies are added HERE from the constant — before the Tailwind class scan AND the
    // page render — so every build caller (preview-build, worker, scheduled publish) resolves widgets
    // identically without each having to remember to merge them. Widgets are spread LAST so a widget
    // name can't be shadowed by a snippet of the same name. only-used-ships still applies
    // (reachablePartials keeps the reachable subset).
    const snippets = { ...(opts.snippets ?? {}), ...WIDGET_PARTIALS };
    // The unified Corporate Identity drives BOTH the brand tokens (CSS vars/theme)
    // and the schema.org/favicon/OG fields; it's project-level, computed once.
    const identity = bundle.project.identity;
    const brand = identity;
    const baseOrg = companyToOrganization(identity, bundle.project.name);
    // Project-wide website settings (raw head/criticalCss/scripts + validated slots) — same for every page.
    const website = bundle.project.website;
    // Auto-nav: page-tree-derived menus per slot (same for every page; consumed by Nav blocks
    // and code-first skeleton slots via `{{#each nav.header}}`).
    const nav = decorateNav({
      header: buildNav(pubBundle.pages, 'header'),
      footer: buildNav(pubBundle.pages, 'footer'),
      mobile: buildNav(pubBundle.pages, 'mobile'),
      // Author-only slot the default chrome never reads — exposed for {{#each nav.custom}}.
      custom: buildNav(pubBundle.pages, 'custom'),
    });
    // Multilingual model (see docs/i18n-content-model.md): a locale VARIANT of a
    // page is itself a Page (own path/title/description/data), so each route renders
    // ONCE at its own path. The page's `locale` drives `<html lang>` + which
    // dataset variant (`<slug>_<locale>`) its bindings resolve to; `translationGroup`
    // drives the hreflang alternates. No per-locale loop / tree overrides.
    const settings = bundle.project.settings;
    const defaultLocale = settings?.defaultLocale ?? 'en';
    const localeOf = (p: Page): string => localeOfPage(p, defaultLocale);
    /** A page path → its output slug (home '/' → undefined; else the path without the leading '/'). */
    const slugForPath = (p: string): string | undefined => {
      const s = p.replace(/^\/+/, '').replace(/\/+$/, '');
      return s === '' ? undefined : s;
    };
    // Auto-nav is built PER LOCALE — each locale's menus list only that locale's
    // pages, using their own (already-localized) paths. No link rebasing.
    const navByLocale = new Map<string, typeof nav>();
    for (const loc of new Set(pubBundle.pages.map(localeOf))) {
      const pagesIn = pagesInLocale(pubBundle.pages, loc, defaultLocale);
      navByLocale.set(loc, decorateNav({
        header: buildNav(pagesIn, 'header'),
        footer: buildNav(pagesIn, 'footer'),
        mobile: buildNav(pagesIn, 'mobile'),
        custom: buildNav(pagesIn, 'custom'),
      }));
    }
    // The CHROME runtime set (chrome-runtimes.ts) is computed below, once the source/slot/
    // snippet surfaces it scans for an authored <dialog> are in scope (see `usesMarker`).
    // Index for computing each page's full route (`{root}/{parent slugs}/{slug}`) — a
    // page's `path` is only its own slug segment.
    const byId = pagesById(pubBundle.pages);

    // Compile a Tailwind utility sheet / ship component CSS+JS only when used.
    // Sites using none get the previous output (no extra file/request).
    // A page's EFFECTIVE source: its referenced template's (project entity or built-in
    // global) when set, else its own. An unknown reference is an author-correctable
    // publish failure — never a silently blank page.
    const templateMap = new Map<string, Template>((bundle.templates ?? []).map((t) => [t.id, t]));
    // The runtime global-template library (admin-edited), keyed by the full `global:<id>` ref.
    // `undefined` when not supplied so `resolveTemplateSource` falls back to the built-in constants.
    const globalTemplateMap = opts.globalTemplates
      ? new Map<string, Template>(opts.globalTemplates.map((t) => [GLOBAL_TEMPLATE_PREFIX + t.id, t]))
      : undefined;
    const effectiveSource = (page: Page): string | undefined => {
      // A locale variant in INHERIT mode (no own source/template) follows its
      // translation-group owner's code; `resolveCodeRef` returns the owner's source or
      // template ref. Resolve against the FULL page set so a published variant still
      // finds a (rare) draft owner's code. See docs/i18n-content-model.md.
      const ref = resolveCodeRef(page, bundle.pages, defaultLocale);
      if (ref.template) {
        try {
          return resolveTemplateSource(ref.template, templateMap, globalTemplateMap);
        } catch (err) {
          throw new PublishError(err instanceof Error ? err.message : `unknown template: ${ref.template}`);
        }
      }
      return ref.source;
    };
    // Code-first source-pages (and the templates they reference) contribute their
    // literal Tailwind classes to the shared sheet.
    const effectiveSources = routes
      .map((r) => effectiveSource(r.page))
      .filter((s): s is string => Boolean(s));
    // Every source scan below goes through here, so a scan that hit extractClassNames' per-call token cap
    // (classes past it never reach the sheet) is counted and reported on the manifest, not silently lost.
    let cappedSourceScans = 0;
    const scanClasses = (html: string): string[] => {
      const classes = extractClassNames(html);
      if (classes.length >= MAX_EXTRACTED_CLASS_TOKENS) cappedSourceScans += 1;
      return classes;
    };
    const sourceClassNames = effectiveSources.flatMap(scanClasses);
    // Project-wide skeleton slots feed the shared sheet too.
    const slotSources = [
      website?.mainNav,
      website?.sidebarLeft,
      website?.sidebarRight,
      website?.footer,
      website?.bottom,
    ].filter((s): s is string => Boolean(s));
    const slotClassNames = slotSources.flatMap(scanClasses);
    // Only the snippets a page/template/slot actually composes (transitively) contribute — an
    // un-composed snippet (including a built-in global) ships nothing, so a utility-free site
    // stays utility-free.
    const usedSnippets = reachablePartials([...effectiveSources, ...slotSources], snippets);
    // {{> snippet}} partials a source page composes contribute their classes too.
    const snippetClassNames = Object.values(usedSnippets).flatMap(scanClasses);
    // ★ Rich MENU LABELS (a page's `nav.title`, a link placeholder's name) render their own markup —
    // and their own utilities — into every menu, but they live in the CONTENT DB, so not one of the
    // SOURCE scans above can see them. Left out, a styled label is correct in the editor preview
    // (which scans the RENDERED shell) and unstyled on the published site: the exact source-vs-rendered
    // divergence this block exists to close. `extractClassNames` also reads the CLASS ARGUMENT of
    // `{{sw-icon "name" "classes"}}`, so an icon's own sizing compiles too. Labels are capped at 200
    // chars by the schema, so this is bounded by the page count.
    const navLabelClassNames = pubBundle.pages.flatMap((p) => {
      const label = p.nav?.title || (isLinkPage(p) ? p.title : '');
      return isRichNavLabel(label) ? scanClasses(label) : [];
    });
    // The site-wide nav/button effect scheme classes land on <body> (renderDocument), so feed them
    // into the candidate set too — else their (tree-shaken) effect CSS wouldn't be compiled.
    const themeClassNames = websiteEffectsClasses(website?.effects).split(' ').filter(Boolean);
    // The platform-injected BACK-TO-TOP button (renderDocument) carries `btn sw-btn-shape-square` — feed
    // those classes in so the (tree-shaken) square-shape utility compiles into the sheet.
    const backToTopClassNames = website?.effects?.backToTop !== false ? ['btn', 'sw-btn-shape-square'] : [];
    // The consent gate's click-to-load placeholder uses daisyUI `.skeleton` (loading shimmer); it's added by
    // the runtime, so the source scan never sees it — feed it in when consent is on so it compiles.
    const consentClassNames = website?.consent?.enabled === true ? ['skeleton'] : [];
    // Author-styled rich content (dataset `richtext` entries + `page.data` region overrides authored via the
    // WYSIWYG toolbar) emits a BOUNDED set of Tailwind utilities — standard colour/highlight/size/align/indent
    // classes plus this project's CI colour/font classes. That content lives in the content DB / page.data, so
    // the SOURCE scan above never sees it; feed the ones actually used into the candidate set, else they'd
    // render in preview (rendered scan) but vanish on the published site. Only classes PRESENT IN THE STORED
    // content ship (a superset of what a page actually renders — an entry in an unlooped dataset still counts,
    // matching this file's single-shared-sheet model); a project with no toolbar-styled content adds nothing,
    // so a utility-free site stays utility-free.
    const richContentAllowed = new Set([...RICH_CONTENT_SAFELIST, ...ciRichClasses(identity)]);
    const richContentClassNames: string[] = [];
    {
      const found = new Set<string>();
      const scan = (v: unknown): void => {
        if (found.size >= richContentAllowed.size) return; // every possible class already seen
        if (typeof v === 'string') {
          for (const c of extractClassNames(v)) if (richContentAllowed.has(c)) found.add(c);
        } else if (Array.isArray(v)) {
          for (const item of v) scan(item);
        } else if (v && typeof v === 'object') {
          for (const item of Object.values(v)) scan(item);
        }
      };
      for (const p of pubBundle.pages) scan(p.data);
      scan(datasets);
      richContentClassNames.push(...found);
    }
    const classNames = [
      ...sourceClassNames,
      ...slotClassNames,
      ...snippetClassNames,
      ...navLabelClassNames,
      ...themeClassNames,
      ...backToTopClassNames,
      ...consentClassNames,
      ...richContentClassNames,
    ];
    // ★ A UTILITY-FREE SITE STAYS UTILITY-FREE: a site whose sources carry no class ships no sheet and links
    // none — byte-identical to a build without the rendered-class harvest below — unless one of its pages
    // RENDERS a class that compiles to a rule. Rendered classes that compile to nothing (the platform's own
    // `sw-*`, an imported page's `wp-image-12`) never create a sheet, add a link or move the `?v=` token.
    const usesUtilities = classNames.length > 0;
    const utilityTheme = brandToTailwindTheme(brand);
    // ★ …and every class the pages RENDER that this source scan missed, the preview's rule, so a utility
    // that only exists at render time (`bg-{{tone}}-600`, a helper's markup, a data value's HTML) ships too.
    // Only classes that compile to a rule count (the probe is loaded lazily, on the first class that needs
    // asking about). Fed per page in the route loop below; see rendered-classes.ts.
    const renderedClasses = renderedClassHarvest(classNames, { probe: () => createUtilityProbe(utilityTheme) });
    // Interactive component JS/CSS (modal / tabs / carousel / lightbox / banner / form) ships
    // when a CODE-FIRST surface renders its `data-sw-component="…"` marker — page sources, skeleton
    // slots, snippets. Same only-used-ships discipline as the animation/lazyload/ripple runtimes below.
    // A form carrying a date/time/datetime field renders a DateTimePicker marker that a SOURCE scan
    // cannot see (the marker only exists after the form-embed pass). Passing the ids of the forms that
    // actually have one keeps this precise — a plain contact form ships no picker chunk.
    const pickerFormIds = new Set((bundle.forms ?? []).filter(formHasPickerField).map((f) => f.id));
    const scanComponents = (html: string | null | undefined): string[] => componentTypesInSource(html, pickerFormIds);
    const componentTypes = [
      ...new Set([
        ...effectiveSources.flatMap(scanComponents),
        ...slotSources.flatMap(scanComponents),
        ...Object.values(usedSnippets).flatMap(scanComponents),
      ]),
    ];
    // The site-wide union bundle — kept only to seed the `?v=` cache-bust digest (its bytes change iff
    // any per-type chunk changes). Pages link per-TYPE chunks (per-page), never this concatenation.
    const components = componentAssets(componentTypes);
    // Each platform runtime (animations / lazyload / ripple / cart / dialog) ships only when some
    // authored CODE-FIRST surface uses its marker — page sources, skeleton slots, or snippets. Same
    // only-used-ships discipline as components.js; unused sites get byte-identical output.
    const usesMarker = (strFn: (s: string | null | undefined) => boolean): boolean =>
      routes.some((r) => strFn(effectiveSource(r.page))) ||
      slotSources.some(strFn) ||
      Object.values(usedSnippets).some(strFn);
    // The consent runtime also hydrates HELD author iframes/scripts, which only exist when the manager is
    // enabled — so ship it whenever consent is on, not only when a {{sw-consent}} marker is authored. It also
    // loads a cookieless analytics tool the owner lets run WITHOUT consent, banner or not.
    const usesConsentRuntime =
      website?.consent?.enabled === true || consentRuntimeIntegrations(website?.consent).length > 0 || usesMarker(usesConsent);
    // The marker-gated BODY-effect runtimes (animation, parallax, svg-anim, marquee, lazyload, ripple,
    // cart, consent), resolved from the SHARED registry (effect-runtimes.ts) that the editor preview also
    // consumes — so preview + deploy can NEVER ship a different set (the drift that motivated this). Every
    // entry is pure only-used-ships via its marker, EXCEPT consent (its settings-aware gate above).
    const usedBodyEffects = BODY_EFFECT_RUNTIMES.filter((r) => (r.key === 'consent' ? usesConsentRuntime : usesMarker(r.uses)));
    // BUILT-IN STATISTICS: the tracker ships on every page when the site counts visits — never into the
    // draft preview (an author browsing their own draft is not a visitor), and never without a signing key.
    const statsOn = !previewMode && opts.stats !== undefined && website?.statistics?.enabled === true;
    // Cache-bust token (`?v=`) for the shared, fixed-name runtime assets. Derived from the CONTENT
    // that determines those assets — the utility classes + brand theme (→ styles.css), and the
    // component bundle + used effect runtimes + standalone runtime scripts (→ the platform *.js) —
    // rather than the publish TIME. So a rebuild whose runtime assets are byte-identical keeps the
    // same token → byte-identical page heads → an incremental deploy re-uploads only the pages whose
    // OWN body changed, not every page on every publish. It still busts the instant any of these
    // inputs changes (a class added, a brand tweak, a platform runtime upgrade), and the assets stay
    // served `immutable` between publishes. KEEP IN SYNC: a new `?v=`-versioned runtime asset must add
    // its source to this digest, or its cache won't bust when the platform changes it. The MINIFIER
    // version is folded in too: the served bytes are minified, so a minifier/esbuild bump changes them
    // for an unchanged source — hashing its version re-busts `?v=` instead of overwriting an immutable URL.
    const assetVer = createHash('sha256')
      .update(MINIFIER_VERSION)
      .update('\x00')
      .update(classNames.join(' '))
      .update('\x00')
      .update(JSON.stringify(brand ?? null))
      .update('\x00')
      .update(components.js ?? '')
      .update('\x00')
      .update(usedBodyEffects.map((r) => r.js ?? '').join('\x00'))
      .update('\x00')
      // The tracker joins the digest only when it ships, so a site without statistics keeps its token.
      .update([THEME_TOGGLE_JS, ...CHROME_RUNTIME_SOURCES, ...(statsOn ? [STATS_JS] : [])].join('\x00'))
      .digest('hex')
      .slice(0, 16);
    // No-JS un-hide for the runtimes a page ships that hide content from first paint (svg-anim's no-FOUC
    // rule + the entrance-animation first-paint hide): one `<noscript><style>` at body-end so a
    // scripting-off visitor — whom the runtime can never reveal — still sees the content (keeps the
    // PE-first "never hide content without JS" guarantee). Computed PER PAGE from that page's body-effect
    // set (below); a page without a first-paint-hiding runtime emits nothing.
    const effectNoscriptHtmlFor = (effects: readonly { noscript?: string }[]): string | undefined => {
      const css = effects
        .flatMap((r) => (r.noscript ? [r.noscript] : []))
        // Defence-in-depth: neutralize any `</style` so a noscript rule can't break out of its <style>
        // block — matching the inlineStyles renderer. The registry's noscript values are static
        // first-party constants today, but this keeps the path structurally safe if one ever carries data.
        .map((s) => s.replace(/<\/(style)/gi, '<\\/$1'))
        .join('');
      return css ? `<noscript><style>${css}</style></noscript>` : undefined;
    };
    // Color-scheme toggle runtime — ships only when color schemes are ON *and* a page/slot uses
    // {{sw-theme-toggle}}. The source-level scan would match the helper call even on a disabled site
    // (where the helper renders nothing), so the enableThemes gate keeps single-theme output clean.
    const usesThemeToggleRuntime = !!website?.enableThemes && usesMarker(usesThemeToggle);
    // --- CHROME runtimes -------------------------------------------------------------------------
    // Every gate below comes from the SHARED registry (chrome-runtimes.ts), which the editor preview
    // reads too — so preview and deploy cannot disagree about which chrome runtime a page gets, the same
    // guarantee effect-runtimes.ts gives the body effects. `core` is the site-wide set, concatenated
    // into ONE core.js linked by every page; `standalone` is the rest — runtimes only SOME pages need,
    // which keep their own file and their own per-page gate.
    const chromeCtx: ChromeContext = { website, pages: pubBundle.pages, slotSources };
    const core = coreRuntimes(chromeCtx);
    const standalone = standaloneRuntimes(chromeCtx, usesMarker);
    const inCore = (key: string): boolean => core.some((r) => r.key === key);
    // Flags read by the non-script half of a runtime — the markup it injects (preloader overlay,
    // back-to-top button) and the CSS it inlines. Same registry, so the script and the thing it drives
    // can never be gated differently.
    const usesPreloaderRuntime = inCore('preloader');
    const usesBackToTopRuntime = backToTopUsesRuntime(chromeCtx);
    // --- PER-PAGE runtime shipping ---------------------------------------------------------------
    // The *Runtime flags above are the SITE-WIDE union: they decide which runtime files get WRITTEN
    // (a file must exist if ANY page links it). LINKING, however, is per-PAGE (below, in the render
    // loop): a page links a component/effect runtime only when the page's OWN source, a SHARED chrome
    // slot (rendered on every page), or a snippet the page composes trips its marker. That is the
    // accurate chrome-vs-content split — slot/settings-driven runtimes (nav/footer effects, preloader,
    // back-to-top, sticky, a site-wide scheme, the consent manager) ship on every page; content-driven
    // ones (the interactive components, entrance/parallax/svg/cart/…) ship only where authored. These
    // site-wide sub-conditions are the "applies to every page" half of the mixed runtimes; the per-page
    // loop OR's each with a per-PAGE marker scan. Every per-page set is a SUBSET of the union above, so
    // each linked asset was written.
    const themesEnabled = !!website?.enableThemes;
    // Public form definitions (recipient stripped) + the submission endpoint per form — consumed
    // by the form-embed pass in renderTemplate ({{sw-form}} / data-sw-form) and the cart's form
    // channel. Built once (same for every page); absolute when a publicBaseUrl is configured,
    // root-relative same-origin otherwise.
    const forms: Record<string, FormPublic> = Object.fromEntries(
      (bundle.forms ?? []).map((f) => [f.id, toPublicForm(f)]),
    );
    const formBase = (opts.publicBaseUrl ?? '').replace(/\/+$/, '');
    // In the DRAFT PREVIEW every form posts to the dry-run endpoint instead: same parse, same bot
    // filters, same definition-aware validation, then nothing stored and nothing emailed. A shared
    // draft must not fire real leads at the merchant, but the author still has to be able to test the
    // form — which, before this, they could only do by publishing the site.
    const formEndpoint = (formId: string): string =>
      `${formBase}/f/${bundle.project.id}/${formId}${previewMode ? '/preview' : ''}`;
    const resolvedForms = resolveFormEndpoints(forms, formEndpoint);
    // Each channel's feed for {{#sw-feed}}: its id and the public JSON the page refreshes from (beside the forms).
    const socialFeeds: Record<string, RenderSocialFeed> = Object.fromEntries(
      (opts.socialFeeds ?? []).map((f) => [
        f.channel,
        // The preview is served by the platform itself: its own origin. A published site: beside the forms.
        { id: f.id, channel: f.channel, base: f.live ? (previewMode ? '' : formBase) : null, source: { url: f.sourceUrl, name: f.sourceName } },
      ]),
    );
    // The booking set-up as the booking helpers see it; the captcha is the project's, as for forms.
    const bookingForRender = bookingRenderContext(bundle.booking, opts.captcha);
    // The statistics collector lives beside the form endpoint, so it widens the page's `connect-src` the same
    // way: only when the base is ABSOLUTE (a root-relative collector is 'self') and only to an https host.
    let statsConnectHost: string | null = null;
    if (statsOn && formBase) {
      try {
        const u = new URL(formBase);
        statsConnectHost = u.protocol === 'https:' && /^[a-z0-9.-]+(:\d+)?$/i.test(u.host) ? u.host : null;
      } catch {
        statsConnectHost = null;
      }
    }
    // Stored image maps, keyed by entity id — consumed by {{sw-imagemap}} and the
    // data-sw-imagemap pass. Built once (same for every page); the config's authored-markup
    // values are sanitized inside that pass, not here.
    const imageMaps: Record<string, RenderImageMap> = Object.fromEntries(
      (bundle.imageMaps ?? []).map((m) => [m.id, { id: m.id, config: m as unknown as Record<string, unknown> }]),
    );
    let bytes = 0;
    // Absolute URLs for sitemap.xml (when a production site URL is configured);
    // noindex pages are excluded.
    const siteUrl = website?.siteUrl;
    const sitemapUrls: Array<{ loc: string; lastmod?: string }> = [];
    // Locales whose corpus passed the size ceiling — reported on the manifest, not silently grown.
    const searchLargeLocales: Array<{ locale: string; pages: number }> = [];
    // SHOP CATALOG SNAPSHOT — the authoritative price list a processed payment is charged against.
    // Harvested from the RENDERED html of every route (the markers are emitted by a Handlebars
    // helper, so they do not exist in a page's source), then sealed after the loop.
    //
    // Built only when the shop declares a settlement currency: without one the minor-unit exponent
    // is unknowable, and a mini-shop that takes no payments has no use for a price list.
    const shopOn = website?.shop?.enabled === true;
    const shopSettlementCurrency = shopOn ? website?.shop?.currency?.code : undefined;
    // ★ Whether a bad price must STOP the publish. True only once a real charge depends on it.
    const shopTakesPayments = (website?.shop?.channels ?? []).some((c) => c.kind === 'checkout');
    // ONE PRICE LIST PER MARKET, each in its market's currency (the first market is the default, which
    // also prices a button that carries only a plain `price=`). A shop without markets has the one list
    // in its settlement currency, exactly as before markets existed.
    const shopMarkets = shopOn ? (website?.shop?.markets ?? []) : [];
    const catalogAccs =
      shopMarkets.length > 0
        ? shopMarkets.map((m, i) => createCatalogAccumulator(m.currency, { id: m.id, isDefault: i === 0 }))
        : shopSettlementCurrency
          ? [createCatalogAccumulator(shopSettlementCurrency)]
          : [];
    let shopCatalog: ShopCatalog | undefined;
    let shopCatalogs: Record<string, ShopCatalog> | undefined;
    const shopCatalogWarnings: string[] = [];
    const shopCartWarnings: string[] = [];
    const shopChannelKeys = (website?.shop?.channels ?? []).map((c) => c.key);
    const dataFileWarnings: string[] = [];
    let dataFiles: ReturnType<typeof buildDataFiles>['files'] = [];
    // Site-search corpus, collected per rendered route and emitted per locale after the loop.
    // Only pages that finish rendering are collected (see the push after the page write), so a
    // draft preview's error documents never enter the index.
    const searchPages = new Map<string, SearchPageInput[]>();
    // Raw-fidelity imports are excluded until nativized (docs/site-search.md §3.1). Counted rather
    // than dropped in silence: an author whose imported page is unfindable is owed the reason.
    let searchSkippedRawHtml = 0;
    // Pages whose child listing was cut short by MAX_PAGE_CHILDREN. Keyed by page id so a page that
    // renders in several locales/routes is reported once.
    const childrenTruncated = new Map<string, { page: string; shown: number; total: number }>();
    // Referenced-thumbnail accumulator — filled as each page's media URLs are rewritten, then
    // materialized (from originals) into `_assets/` after the loop. Only referenced sizes ship.
    const thumbRefs: ThumbRefs = new Map();
    // Platform textures referenced by any page (`/authoring/textures/<name>.png`) — copied into
    // `_assets/_textures/` after the page loop so the export is self-contained (complete + minimal).
    const usedTextures = new Set<string>();
    // Stable, collision-free short alias per asset — the flat file's `<alias>-` prefix. Computed once
    // so every emit site (copyMedia, the body/head URL rewrites, the font url callback, and
    // materializeImageThumbs) agrees on the same name for a given asset.
    const alias = aliasResolver(buildAliasMap(media));

    // Bundle media into the artifact so the export is self-contained + portable. copyMedia handles
    // every NON-image kind — raw files, stylesheet/script, AND `kind:'font'` (a font's faces are
    // bundled flat as `_assets/<alias>-<face>`, so its `@font-face` media url resolves in the export).
    if (media.length > 0 && opts.readMedia) {
      // No total: copyMedia SKIPS images (they are materialized as thumbnails below), so
      // `media.length` counted assets this step never touches — a 33-asset project with 30 images
      // would have shown "3 of 33" and stalled there.
      report({ phase: 'media' });
      await copyMedia(tmp, media, opts.readMedia, alias, opts.mediaFilePath);
    }
    const fontFile = opts.readMedia ? await sharedFontFiles(media, opts.readMedia) : (_assetId: string, file: string) => file;

    // Favicon / PWA icon set + Web App Manifest, derived ONCE from the single Corporate-Identity
    // `icon` (favicon.ico + 32px PNG + apple-touch-180 + manifest 192/512/maskable). Best-effort:
    // any failure (external icon, missing bytes, sharp error) leaves `iconSet` undefined and each
    // page falls back to a single generic <link rel="icon"> below. `website.installable: false` keeps
    // the set but declares the manifest `display: browser`, so browsers offer no "Install".
    const iconSet: IconSet | undefined = opts.readMedia
      ? await emitFaviconSet(tmp, bundle.project.slug, identity, media, opts.readMedia, website?.installable !== false)
      : undefined;

    // Render a project-wide skeleton slot (mainNav/sidebarLeft/sidebarRight/footer/bottom)
    // for a page, validated; an unsafe or
    // invalid slot fails the publish with a clear, slot-scoped error. Hoisted above the loops
    // so the closure isn't rebuilt per page.
    const renderSlot = (src: string | undefined, name: string, ctx: TemplateContext): string | undefined => {
      if (!src) return undefined;
      try {
        return renderTemplate(src, ctx);
      } catch (err) {
        throw new PublishError(
          err instanceof TemplateError ? `website ${name} template error: ${slotHint(err.message)}` : `website ${name} failed to render`,
        );
      }
    };

    // Each route (incl. every locale variant, which is its own Page) renders ONCE
    // at its own path. Guard against two routes resolving to the same output file.
    const writtenPaths = new Set<string>();
    // A DEMO COPY's runtime address. Its `?v=` starts as the asset token and is re-pointed at a digest of the script
    // once that is written, after the price lists it carries are sealed (see below).
    const demoSrcFor = (siteRoot: string): string => `${siteRoot}${SCRIPT_DIR}/${DEMO_SCRIPT}?v=${assetVer}`;
    let demoUsed = false;
    // Pages a DRAFT build rendered an error document for instead of aborting on — see the catch below.
    const pageFailures: PageBuildFailure[] = [];
    // Thumbnails are materialized WHILE pages render: copies and encodes run off the main thread,
    // which is busy rendering, so they overlap instead of queueing after the last page.
    const thumbs = opts.readMedia
      ? new ThumbMaterializer(tmp, media, opts.readMedia, alias, opts.storeMedia, {
          filePath: opts.mediaFilePath,
          runEncode: opts.runEncode,
          encodeConcurrency: opts.runEncode ? Math.max(1, opts.encodeConcurrency ?? 1) : 1,
        })
      : undefined;
    // A page's file is written while the next page renders, instead of the render waiting on the disk
    // (measured: 2.2 s of a 1,085-page cold preview). Bounded, ordered per path, and drained before
    // anything reads the pages back.
    const pageWrites = new PageWriter(PAGE_WRITE_CONCURRENCY);
    drainBackground = async () => {
      // Skip what has not started; wait only for what is running.
      thumbs?.cancel();
      await Promise.allSettled([pageWrites.drain(), thumbs?.finish()]);
    };
    {
      // The slim media projection every page's render context carries. ONE array for the whole build:
      // built per route it was 7,859 fresh objects for each of a 1,085-page project's pages (measured: a
      // second of garbage collection), and because `mediaIndex` caches by array IDENTITY, every
      // {{sw-image}} then rebuilt its id/url lookup from scratch — 1.25 s more.
      const renderMedia = mediaForRender(media);
      const renderRoute = async (route: (typeof routes)[number], full: string): Promise<void> => {
        // Code-first: the page renders from its Handlebars `source` (resolved below into `bodyHtml`).
        const page = route.page;
        const pageLocale = localeOf(page);
        const navForPage = navByLocale.get(pageLocale) ?? nav;
        const outSlug = route.slug;
        // Sitemap: indexable pages only (skip noindex), absolute URLs. lastmod is a
        // W3C date (YYYY-MM-DD) — the subset crawlers reliably accept.
        if (siteUrl && !page.noindex) {
          sitemapUrls.push({ loc: siteUrlFor(siteUrl, outSlug), lastmod: publishedAt.slice(0, 10) });
        }
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- confined to tmp (checked above)
        await mkdir(dirname(full), { recursive: true });
        // Internal page links + assets are relative to this page's depth (portable).
        const siteRoot = relativeRoot(outSlug);
        // Editor media URLs (`/media/<slug>/<id>/<file>`) bundle under `_assets/<id>/<file>` (the
        // slug segment is dropped). The page-BODY rewrite below handles raw `/media/…` refs, but
        // SEO/head values (favicon, og:image, schema.org logo/image) are resolved HERE first — so
        // `rel()` must do the SAME media→_assets rebase, else a relativised `/media/…` no longer
        // matches that body pass and ships broken (a 404 favicon/og at every page depth).
        const mediaPrefix = `/media/${bundle.project.slug}/`;
        const assetRoot = `${siteRoot}${ASSET_DIR}/`;
        const rel = (src: string | undefined): string | undefined =>
          !src
            ? undefined
            : (rebaseMediaHeadUrl(src, mediaPrefix, assetRoot, thumbRefs, alias) ?? resolveInternalUrl(src, siteRoot));
        // Head/SEO IMAGE urls (og:image, org logo/image, fallback favicon) resolve to a MATERIALIZED
        // thumbnail at a fixed size (recorded for build-time generation) — never the uncapped original.
        // A non-media url falls back to the generic `rel` rebase.
        const relImage = (src: string | undefined, size: SizeToken): string | undefined =>
          !src ? undefined : (resolveThumbForHead(src, mediaPrefix, assetRoot, size, 'webp', thumbRefs, alias) ?? rel(src));
        // Social crawlers and search engines won't resolve a page-relative URL in og:image or the
        // schema.org JSON-LD, so resolve the page-relative form (kept in lockstep with the body rewrite
        // via `rel()`) against THIS page's own absolute URL. Without a configured site URL there's no
        // absolute base, so only the relative form can ship (portable static export). A non-URL value
        // can't reach `new URL()`'s first arg given the AssetRef schema, but fall back to the relative
        // form rather than throwing a raw TypeError out of the publish loop.
        const absolute = (relUrl: string | undefined): string | undefined => {
          if (!siteUrl || !relUrl) return relUrl;
          try {
            return new URL(relUrl, siteUrlFor(siteUrl, outSlug)).href;
          } catch {
            return relUrl;
          }
        };
        // schema.org logo/image point at MATERIALIZED `lg` thumbnails (relImage records the refs for
        // build-time generation), and `url` is the site's home page.
        const organization = baseOrg
          ? {
              ...baseOrg,
              logo: absolute(relImage(baseOrg.logo, 'lg')),
              image: absolute(relImage(baseOrg.image, 'lg')),
              ...(siteUrl ? { url: siteUrlFor(siteUrl, undefined) } : {}),
            }
          : undefined;
        // hreflang alternates from the page's translation group (its locale variants),
        // as absolute URLs (Google requires absolute hreflang hrefs); x-default points
        // at the default-locale variant. Only for a configured site URL + indexable pages.
        const group = translationsOf(pubBundle.pages, page, defaultLocale);
        const xDefault = group.find((m) => m.locale === defaultLocale);
        const alternates =
          siteUrl && group.length > 1 && !page.noindex
            ? [
                ...group.map((m) => ({ hreflang: m.locale, href: siteUrlFor(siteUrl, slugForPath(m.path)) })),
                ...(xDefault ? [{ hreflang: 'x-default', href: siteUrlFor(siteUrl, slugForPath(xDefault.path)) }] : []),
              ]
            : undefined;
        // og:image MUST be an absolute URL (see `absolute`), and points at a MATERIALIZED `lg`
        // thumbnail, not the uncapped original.
        const ogImage = absolute(relImage(page.image ?? identity.image, 'lg'));
        // og:url + canonical: an author-set canonical always wins; otherwise default to this page's
        // OWN absolute URL when a site URL is configured (previously nothing was emitted without an
        // explicit canonical, so most pages shipped no og:url and no canonical link).
        const ogUrl = page.canonical ?? (siteUrl ? siteUrlFor(siteUrl, outSlug) : undefined);
        // og:locale: best-effort `language_TERRITORY` from the page locale (we don't fabricate a
        // territory we don't have — `en` stays `en`, `pt-BR` → `pt_BR`). og:locale:alternate lists
        // this page's OTHER locale variants (independent of siteUrl — these need no absolute URL).
        const ogLocale = pageLocale.replace(/-/g, '_');
        // NOT gated on !page.noindex (unlike the `alternates`/hreflang block above): og:locale:alternate
        // is a social-sharing hint, not an indexing directive — a noindex page can still be shared and
        // naming its sibling locales is valid. hreflang IS gated because search engines must not be
        // pointed at noindex pages.
        const ogLocaleAlternates = group.filter((m) => m.locale !== pageLocale).map((m) => m.locale.replace(/-/g, '_'));
        // `dataset.<name>` resolves to this page's locale variant (`<name>_<locale>`) when
        // present, else the base dataset (auto locale-suffix) with each entry in this page's
        // language where it has a version in it (entry.translations). Translation links for a
        // language switcher (`{{#each page.translations}}<a href="{{sw-url path}}">`) use the
        // ROOT-RELATIVE page path — same as nav — so the `{{sw-url}}` helper (which only
        // accepts `/…`/`http(s)`/`#`) emits a real link rather than its `#` fallback.
        // A `page` field stores an id; a template needs the page's attributes. Resolved against the
        // pages THIS build ships, so a reference to a draft/removed page reads as empty here — which is
        // the honest answer, because on the live site that page is not there.
        const localeData = resolveDatasetPageRefs(
          resolveLocaleEntries(datasets, page.locale),
          bundle.datasets,
          pubBundle.pages,
          defaultLocale,
          // …and to the READER's language: a stored main-language id lands a German page on the German page.
          pageLocale,
        );
        const pageTranslations = group.map((m) => ({ locale: m.locale, path: m.path, title: m.title }));
        // `{{ page.path }}` is the page's FULL route (computed from the parent chain), not
        // its bare slug — so a code-first page can reference its own URL.
        const pageFullPath = pagePath(page, byId);
        // Code-first page: render the Handlebars `source` to a body, then wrap it in the
        // SAME document shell (head/SEO/CSS/nav). Validated by renderTemplate; a bad
        // source fails the publish with a clear, page-scoped error.
        // The page's own source, or its referenced template's (the page then contributes only its
        // data-sw-text / page.data content). Resolved before renderCtx so `page.children` is built referenced-only.
        const pageSource = effectiveSource(page);
        // Locale-resolved translation catalog for this page — shared by the render context AND the
        // SYSTEM i18n dict injected for the component runtimes (window.__SW_T__).
        const pageT = resolveTranslations(website?.translations, pageLocale, defaultLocale);
        // Everything that renders with this page's context: its effective source, the site-wide slots (they
        // share renderCtx), and every snippet the page composes — transitively, each once. The REFERENCED-ONLY
        // bindings below (pages.*, sw-page-url, page.children/code/parent, item.*) are gated on THIS, and so is
        // the per-page runtime scan further down. ★ The gates used to read the page's OWN text alone, so a
        // binding named only inside a `{{> snippet}}` — a hero's page.parent back link, a grid looping
        // pages.x._attributes.children — was never built and rendered as nothing, with no error. Reachable
        // only: a defined-but-unincluded snippet builds nothing, so a page naming none still pays nothing.
        const pageScanSources = [pageSource, ...slotSources].filter((s): s is string => Boolean(s));
        const pagePartials = Object.values(reachablePartials(pageScanSources, snippets));
        const pageScanAll = [...pageScanSources, ...pagePartials];
        const contextScan = pageScanAll.join('\n');
        // `item` reaches the BODY render only (slots never get it), so it reads the body's reach alone.
        const bodyScan = [pageSource ?? '', ...pagePartials].join('\n');
        // Cross-page slug-path access (`{{pages.services.seo._attributes.data.x}}`) — referenced-only +
        // same-locale (a footer/nav can reference another page too); no-ops when nothing names `pages`.
        const pagesForRender = pagesContext(pubBundle.pages, page, defaultLocale, contextScan);
        // `{{sw-page-url "<id>"}}` — each named page's route in THIS page's locale; same scan + subset.
        const pageUrls = pageUrlsContext(pubBundle.pages, pageLocale, defaultLocale, contextScan);
        // Fail fast (clear error) if a pathological source named many data-heavy pages — bound it like
        // the render-IPC ceiling rather than letting an oversized payload OOM the render worker mid-build.
        if (pagesForRender && JSON.stringify(pagesForRender).length > 4 * 1024 * 1024) {
          throw new PublishError(`page "${page.id}" references too much cross-page data to render`);
        }
        // `page.children` — this page's child pages — built only when the source loops them (keeps each
        // child's `data` off the render unless used). Published subset → no drafts. When the cap cut the
        // listing short, record it: the page renders fine and looks complete, so nothing else would say.
        const childListing =
          referencesChildren(contextScan)
            ? childrenView(pubBundle.pages, page, defaultLocale)
            : { children: [], total: 0, truncated: false };
        if (childListing.truncated) {
          childrenTruncated.set(page.id, { page: page.id, shown: childListing.children.length, total: childListing.total });
        }
        const renderCtx = {
          company: identity as unknown as Record<string, unknown>,
          // `json_data` is the publish-time snapshot of `website.jsonDataUrl` (full object — a
          // code-first page/slot can `{{#each website.json_data.items}}`). siteUrl is the only
          // OTHER website field exposed; the raw head/criticalCss/scripts blobs are never surfaced.
          website: { siteUrl: website?.siteUrl, json_data: opts.jsonData, data: website?.data, shop: resolveShopChannels(website?.shop, formEndpoint, opts.captcha), consent: website?.consent, t: pageT, enableThemes: website?.enableThemes },
          page: {
            title: page.title,
            // Flattened SEO/meta fields: bound as {{page.description}} / {{page.image}} and read by the
            // {{sw-control}} current value (canonical/noindex exposed too, for completeness).
            description: page.description,
            image: page.image,
            canonical: page.canonical,
            noindex: page.noindex,
            // Own segment (authored `path` field); `path` above is the full computed route.
            slug: page.path,
            path: pageFullPath,
            locale: pageLocale,
            // The project default alongside the RESOLVED locale, so locale-aware helpers
            // ({{sw-active}}'s locale-home rule) can tell a translated page (under /<locale>/…)
            // from a default-locale one (unprefixed, locale == defaultLocale).
            defaultLocale,
            translations: pageTranslations,
            data: page.data,
            children: childListing.children,
            // The parent's REAL child count, so a capped listing can say so on the page itself
            // ({{page.children.length}} of {{page.childrenTotal}}) rather than quietly showing fewer.
            childrenTotal: childListing.total,
            // `page.template` — the template ref id this page renders from ('' = own code). `page.code` —
            // the EFFECTIVE source rendering this page (resolved through its template, if any). Gated:
            // the (large) source ships only when `{{page.code}}` is referenced.
            template: page.template ?? '',
            code: pageSource && /\bpage\.code\b/.test(contextScan) ? pageSource : '',
          },
          // The page's PARENT as a lean view (`{{page.parent.path}}`, `{{page.parent.data.x}}`); absent at the
          // tree root. Built only when referenced (gates the parent's own `data` like children).
          parentPage: referencesParentPage(contextScan)
            ? (parentPageView(pubBundle.pages, page, defaultLocale) as unknown as Record<string, unknown> | undefined)
            : undefined,
          pages: pagesForRender,
          pageUrls,
          dataset: localeData as Record<string, unknown>,
          nav: navForPage as unknown as Record<string, unknown>,
          // Project media (slim) for {{#sw-folder}} galleries/file lists. Asset `url`s (`/media/<slug>/…`)
          // are rebased to the bundled `_assets/…` by the media rewrite below — portable in the export.
          media: renderMedia,
          // Site-wide AVIF delivery: {{sw-image}} emits a <picture> with an AVIF tier when the project
          // opts in (website.imageDelivery === 'avif'); otherwise a single WebP <img>.
          imageAvif: website?.imageDelivery === 'avif',
          // Form embedding ({{sw-form}} / data-sw-form): the precomputed public definitions, the
          // the project's captcha config, and this page's root path (for the page-relative
          // contact.php endpoint). Slots render with this same ctx — chrome forms work too.
          forms: resolvedForms,
          imageMaps,
          socialFeeds,
          captcha: opts.captcha,
          // {{sw-booking}} / {{sw-booking-status}}: the offerings, the spam gates and the status page.
          booking: bookingForRender,
          siteRoot,
          // The build's clock and the site's zone: element show-from/until windows and the "now" helpers.
          now: clock,
          timeZone: website?.timeZone,
        };
        let bodyHtml: string | undefined;
        if (pageSource) {
          try {
            // Client-edited region overrides (page.data via data-sw-*) baked into the static output, plus
            // the project snippets the page can {{> compose}} (validated by renderTemplate, like preview).
            // No `preview` flag → resolveDirectives STRIPS every data-sw-* marker, leaving clean static
            // HTML; the html sink sanitizes rich values at render (page.data is the single store).
            bodyHtml = renderTemplate(pageSource, {
              ...renderCtx,
              item: keyedDatasets(bodyScan, localeData),
              partials: snippets,
            });
          } catch (err) {
            throw new PublishError(
              err instanceof TemplateError
                ? `page "${page.id}" template error: ${err.message}`
                : `page "${page.id}" failed to render`,
            );
          }
        }
        // Project-wide skeleton slots, validated + rendered per page (the page binding lets a
        // nav highlight the active link).
        const mainNavHtml = renderSlot(website?.mainNav, 'mainNav', renderCtx);
        const sidebarLeftHtml = renderSlot(website?.sidebarLeft, 'sidebarLeft', renderCtx);
        const sidebarRightHtml = renderSlot(website?.sidebarRight, 'sidebarRight', renderCtx);
        const footerHtml = renderSlot(website?.footer, 'footer', renderCtx);
        const bottomHtml = renderSlot(website?.bottom, 'bottom', renderCtx);
        // The classes THIS page rendered — its body + chrome slots, exactly the markup the editor preview
        // compiles from. A RAW-HTML page is skipped: it links no utility sheet (and the editor compiles none
        // for it), so its foreign classes must not reach the shared one.
        const pageRendersUtilities =
          !page.rawHtml &&
          (await renderedClasses.add([bodyHtml, mainNavHtml, sidebarLeftHtml, sidebarRightHtml, footerHtml, bottomHtml]));
        // PRELOADER overlay (first body child). The logo resolves to a MATERIALIZED `lg` thumbnail
        // (`relImage` records the ref so it lands in the export — `copyMedia` skips images now that
        // they're generated on demand; a bare `rel()` would ship a dangling 404). Page-relative, so
        // Custom effect code (the "None / Custom Code" slots): nav/button code injects at body-end
        // (after the tenant's scripts); a custom preloader is the first-body-child overlay. Each
        // applies only when its built-in effect is 'none', so a site without custom code is unchanged.
        const fxCode = websiteEffectsCustomCode(website?.effects);
        // logo-* effects work at any page depth; non-logo effects ignore it (built-in mark fallback).
        // Custom code becomes the overlay's CONTENTS, inside the platform's own `[data-sw-preloader]`
        // wrapper — the author writes the spinner, the platform keeps the show/hide contract.
        const preloaderMarkup = fxCode.preloader
          ? customPreloaderHtml(fxCode.preloader, { backdrop: fxCode.preloaderBackdrop })
          : usesPreloaderRuntime
            ? preloaderHtml(website?.effects?.preloaderEffect, { logo: relImage(identity.logo, 'lg') })
            : undefined;
        const backToTopMarkup = usesBackToTopRuntime ? backToTopHtml(true) : undefined;
        // --- Per-page runtime selection (see the site-wide union + sub-conditions above) ------------
        // A runtime ships on THIS page when the page's own source, a shared chrome slot (rendered on
        // every page), or a snippet the page composes trips its marker — so content-driven runtimes
        // ship per-page while slot/settings-driven ones ship everywhere. Every set here is a SUBSET of
        // the site-wide union used to WRITE the files below, so no link can 404. (`pageScanAll` is the same
        // reach the binding gates above read.)
        const pageUsesMarker = (fn: (s: string | null | undefined) => boolean): boolean => pageScanAll.some(fn);
        const pageComponentTypes = [...new Set(pageScanAll.flatMap(scanComponents))];
        const pageComponents = componentAssets(pageComponentTypes);
        const pageUsesComponents = pageComponentTypes.length > 0;
        // Marker-gated body effects for THIS page (consent stays site-wide when the manager is enabled —
        // it hydrates held iframes on every page). Mirrors the editor preview's per-page scan.
        const pageBodyEffects = BODY_EFFECT_RUNTIMES.filter((r) =>
          r.key === 'consent' ? usesConsentRuntime : pageUsesMarker(r.uses),
        );
        // No-JS un-hide for THIS page's first-paint-hiding runtimes (svg-anim / entrance animations).
        const pageEffectNoscriptHtml = effectNoscriptHtmlFor(pageBodyEffects);
        // Mixed chrome runtimes: the site-wide (settings/shell) half OR a per-page authored marker.
        const pageThemeToggle = themesEnabled && pageUsesMarker(usesThemeToggle);
        // Chrome: core.js on every page, plus the standalone runtimes THIS page's own markup asks for.
        const pageStandalone = standalone.filter((r) => pageUsesMarker(r.perPage!));
        const pageInlineStyles = [
          ...(pageUsesComponents && pageComponents.css ? [pageComponents.css] : []),
          // Shared registry: the inline CSS for every body-effect runtime THIS page uses (animation,
          // parallax, svg-anim, marquee, lazyload, ripple, cart, consent) — same set + order the editor
          // preview inlines for this page.
          // ★ The cart sheet is dropped when the shop asks for it — the escape hatch for a drawer
          // forked far enough that the platform's rules are things to undo.
          ...pageBodyEffects.flatMap((r) => (r.css && !(r.key === 'cart' && website?.shop?.platformCartStyles === false) ? [r.css] : [])),
          ...(pageThemeToggle ? [THEME_TOGGLE_CSS] : []),
          ...(usesPreloaderRuntime ? [PRELOADER_CSS] : []),
          ...(usesBackToTopRuntime ? [BACK_TO_TOP_CSS] : []),
        ];
        const pageScripts = [
          // One external chunk per interactive-component TYPE this page renders (stable name → cached
          // across pages; a component-free page links none of them).
          ...pageComponentTypes.map((t) => `${siteRoot}${SCRIPT_DIR}/${componentChunkName(t)}`),
          // Shared registry: link each body-effect runtime THIS page uses (marquee is CSS-only → no
          // script). Same set as the inline CSS above + the editor preview's inline JS for this page.
          ...pageBodyEffects.flatMap((r) => (r.script ? [`${siteRoot}${SCRIPT_DIR}/${r.script}`] : [])),
          `${siteRoot}${SCRIPT_DIR}/${CORE_SCRIPT}`,
          ...pageStandalone.map((r) => `${siteRoot}${SCRIPT_DIR}/${r.script}`),
        ];
        // Author-content CSP origins for THIS page: every cross-origin `<iframe>` (body / chrome slots /
        // head) → frame-src, and every gated `<script type="text/plain" data-sw-consent>` → script+connect.
        // Independent of consent.enabled (a held iframe still needs its frame-src origin to load on consent).
        const cspScanHtml = [bodyHtml, mainNavHtml, sidebarLeftHtml, sidebarRightHtml, footerHtml, bottomHtml, website?.head, website?.scripts]
          .filter((s): s is string => Boolean(s))
          .join('\n');
        // Harvest this route's buy buttons from the SAME string the CSP scan reads — body plus every
        // chrome slot, so a product tile in a footer is priced exactly as one in a page body is.
        if (catalogAccs.length > 0) harvestCatalogPages(catalogAccs, cspScanHtml, pageFullPath);
        // An AUTHORED cart drawer on this page, checked against the contract and the shop's own
        // channel keys. Only pages that actually mount a cart cost anything here.
        if (website?.shop?.enabled === true) {
          for (const inner of cartMountContents(cspScanHtml)) {
            for (const problem of validateAuthoredCart(inner, { channelKeys: shopChannelKeys })) {
              shopCartWarnings.push(`${pageFullPath}: ${problem.message}`);
            }
          }
        }
        const authorCspOrigins = authorContentCspOrigins(cspScanHtml);
        // …and the origins the PLATFORM injects into the very same page. The publisher used to contradict
        // itself here: it bakes an ABSOLUTE `/f/` endpoint into every platform-routed form, and a published
        // site is served from `<slug>.<sitesDomain>` — a DIFFERENT origin — while the policy said
        // `connect-src 'self'`. The browser blocked the submit before it left, so there was no request to
        // log and no submission to store, and a correctly configured form simply never sent. Same for the
        // captcha script the form runtime loads. Scanned per page, so a page without a form widens nothing.
        const platformCspOrigins = platformInjectedCspOrigins(cspScanHtml, formBase);
        const pageCspOrigins = {
          frame: [...authorCspOrigins.frame, ...platformCspOrigins.frame],
          script: [...authorCspOrigins.script, ...platformCspOrigins.script],
          connect: [...authorCspOrigins.connect, ...platformCspOrigins.connect, ...(statsConnectHost ? [statsConnectHost] : [])],
          media: [...authorCspOrigins.media, ...platformCspOrigins.media],
          style: platformCspOrigins.style,
        };
        const html = renderDocument(page, {
          brand,
          bodyHtml,
          // Minify the inline platform CSS (base/normalize, brand, theme, component/effect styles,
          // typography). Applied on EVERY build including the preview — the comment here used to claim
          // preview skipped it, but the hook has always been passed unconditionally. `minifyCss` is
          // memoized on its input, so this stylesheet (identical across the whole build) is minified
          // once rather than once per route; see minify.ts for the measurement.
          minifyCss,
          ...(opts.audit ? { audit: true } : {}),
          // Opt-in light/dark color schemes (off by default → single-theme as before).
          theme: { enabled: !!website?.enableThemes, default: website?.defaultTheme },
          // The toggle's no-flash init — sync in <head>, only when a {{sw-theme-toggle}} is present.
          headScripts: pageThemeToggle ? [`${siteRoot}${SCRIPT_DIR}/${THEME_SCRIPT}?v=${assetVer}`] : undefined,
          // Site-wide nav/button effect schemes → `<body>` classes (the effect CSS tree-shakes).
          bodyClass: websiteEffectsClasses(website?.effects),
          // Sticky/fixed top-header → the fixed `#main-nav` + `--sw-header-h` offset token, emitted at
          // first paint by renderDocument ('none'/absent = static header, byte-identical).
          stickyHeader: website?.effects?.stickyHeader,
          mainNav: mainNavHtml,
          sidebarLeft: sidebarLeftHtml,
          sidebarRight: sidebarRightHtml,
          footer: footerHtml,
          bottom: bottomHtml,
          preloader: preloaderMarkup,
          backToTop: backToTopMarkup,
          // CONSENT MANAGER mount — auto-injected when consent is enabled (no authored {{sw-consent}}). The
          // copy localizes from the page's reserved consent_* translations → English defaults. grantAll only
          // in the draft whole-site preview (previewMode) so gated embeds render WYSIWYG; never on publish.
          consentMount: consentMountMarkup(
            website?.consent,
            // eslint-disable-next-line security/detect-object-injection -- key is a literal reserved consent_* slug; pageT + RESERVED_TRANSLATION_DEFAULTS are string-valued/frozen registries (missing → '')
            (key) => { const v = (pageT as Record<string, unknown> | undefined)?.[key]; return typeof v === 'string' && v ? v : RESERVED_TRANSLATION_DEFAULTS[key] ?? ''; },
            { grantAll: previewMode },
          ),
          // Custom effect code references the brand's text-on-brand tokens — make sure they're defined
          // even on a themes-off site (themes already emit them; this only fires for custom sites).
          emitBrandContentTokens: !!(fxCode.bodyEnd || fxCode.preloader),
          media,
          lang: pageLocale,
          // Images AND fonts resolve through ONE page-relative resolver (a font's @font-face uses
          // this too) so the export is portable + self-hosted (never a font CDN). Flat: `<alias>-<file>`.
          mediaUrl: (asset, file) => `${assetRoot}${flatMediaName(alias(asset.id), fontFile(asset.id, file))}`,
          seo: {
            // The page title IS the document/og title (renderDocument resolves it from page.title).
            description: page.description,
            // On every page, not only the home page: it costs two short tags, and the home page's route can change.
            ...(opts.siteVerification ? { verification: opts.siteVerification } : {}),
            // og:image falls back to the company image (absolutized above); favicon/PWA icons derive from `icon`.
            image: ogImage,
            url: ogUrl,
            // og:site_name = the brand display name; og:locale (+ alternates) from the page's locale set.
            siteName: identity.name,
            locale: ogLocale,
            localeAlternates: ogLocaleAlternates,
            noindex: page.noindex,
            themeColor: identity.colors.primary,
            // The generated set when the icon is an in-project media asset (page-relative); else a
            // single generic <link rel="icon"> for an external/non-media icon.
            ...(iconSet
              ? {
                  icons: {
                    ico: `${siteRoot}${iconSet.ico}`,
                    png: `${siteRoot}${iconSet.png}`,
                    apple: `${siteRoot}${iconSet.apple}`,
                    manifest: `${siteRoot}${iconSet.manifest}`,
                  },
                }
              : { favicon: relImage(identity.icon, 'sm') }),
            alternates,
          },
          organization,
          criticalCss: website?.criticalCss,
          head: website?.head,
          // Baked CSP for static-export parity (a strict external host then allows the consented
          // third-party origins). Platform-local serving ALSO sets it as a response header. Omit = none.
          // NOTE: we no longer feed the preview-runtime HASH here. The published script-src now carries
          // `'unsafe-inline'` (for the OWNER's authored JS) — and per the CSP spec a hash in the source
          // list makes `'unsafe-inline'` be IGNORED, which would block author inline scripts in the
          // (sandboxed, opaque, safe) preview. The runtime runs via `'unsafe-inline'` instead.
          metaCsp: buildConsentMetaCsp(website?.consent, pageCspOrigins, undefined, website?.cspOrigins),
          // Coordinates for the encoded submission-endpoint resolver at body end. The form markup and the
          // cart's channel config carry only a form ID; the URL is assembled at runtime so it is never a
          // ready-to-POST address sitting in the HTML. Only meaningful with an absolute base — a
          // same-origin deployment keeps its relative endpoints.
          // A DEMO COPY loads its demo runtime in the blob's place, which answers the same builders in the page.
          formApi: opts.demo
            ? { base: '', project: bundle.project.id, demoSrc: demoSrcFor(siteRoot) }
            : { base: formBase, project: bundle.project.id, preview: previewMode },
          // BUILT-IN STATISTICS: the tracker, with this page's route signed so the collector counts only real
          // pages. The route is the URL path the page is served at, relative to the site root.
          statsTag:
            statsOn && opts.stats
              ? statsScriptTag({
                  src: `${siteRoot}${SCRIPT_DIR}/${STATS_SCRIPT}?v=${assetVer}`,
                  base: formBase,
                  project: bundle.project.id,
                  route: outSlug ? `/${outSlug}/` : '/',
                  token: statsRouteToken(opts.stats.key, outSlug ? `/${outSlug}/` : '/'),
                })
              : undefined,
          // Site-wide content width → --sw-container (the .sw-container helper consumes it).
          containerWidth: website?.containerWidth,
          // A RAW-HTML page renders free-form: omit the platform's own CSS + JS (the explicit page setting).
          rawFidelity: page.rawHtml === true,
          // Raw-HTML pages also drop the platform effect JS — only the user's own website.scripts remains.
          customScripts: [website?.scripts, page.rawHtml ? undefined : fxCode.bodyEnd, page.rawHtml ? undefined : pageEffectNoscriptHtml].filter(Boolean).join('\n') || undefined,
          // Shared assets (under the site's asset tree, NOT locale-prefixed), rebased to page depth.
          // Inline-style order: component CSS, then animation CSS; the linked
          // utility sheet stays last so Tailwind wins at equal specificity.
          // A page that RENDERS a utility the source scan missed links it even when that scan found none.
          stylesheets:
            usesUtilities || pageRendersUtilities ? [`${siteRoot}${SCRIPT_DIR}/${UTILITY_STYLESHEET}?v=${assetVer}`] : undefined,
          inlineStyles:
            pageInlineStyles.length > 0 ? pageInlineStyles : undefined,
          scripts: pageScripts.length > 0 ? pageScripts.map((s) => `${s}?v=${assetVer}`) : undefined,
          // SYSTEM i18n dict for the component runtimes — only when interactive components ship.
          systemI18n: pageUsesComponents ? systemI18nData(pageT) : undefined,
          // PREVIEW only: the parent-bridge runtime (reports this iframe's location to the editor
          // shell for auto-reload / auto-navigate). First-party + audited; never set in a publish.
          inlineScripts: opts.previewRuntime ? [opts.previewRuntime] : undefined,
          // PREVIEW only: scroll on <body> so the sandboxed sub-frame shows a real (classic) scrollbar
          // — its viewport scrollbar is an auto-hiding overlay in Chrome. The preview runtime bridges
          // window scroll to the body so scroll-linked JS keeps working.
          previewScroll: previewMode,
        });
        // Rewrite editor media URLs (`/media/<projectSlug>/<assetId>/…`) to the page-relative FLAT
        // bundled path (`<siteRoot>_assets/<alias>-<name…>`) — across ANY attribute (src, data-src,
        // srcset, href, meta), so raw `<img>`/dataset-driven images resolve in both the
        // `/sites/<slug>/` preview and a deployed copy. The project-slug + per-asset folder are dropped:
        // the bundle is a single flat dir keyed by `<alias>-`. Done BEFORE relativize so the result is
        // already relative (and not re-touched).
        //
        // ONE pass both maps image DELIVERY urls (`…/<name>?size=&format=` ⇒ static
        // `<alias>-<name>-<size>.<fmt>`, recording the referenced (asset,size,format) set for build-time
        // generation) AND rebases every other `/media/<slug>/…` ref (svg, raw `/file/` downloads,
        // directly-linked font/css/js) to its flat name. It catches `data-bg`/`data-src`/`srcset` that
        // `relativizeInternalLinks` misses. It matches the `<id>/[file/]<name>` shape, so a stray bare
        // `/media/<slug>/` string (already broken) is left untouched rather than blindly rebased.
        const mediaRebased = rewriteMediaUrlsFlat(html, bundle.project.slug, siteRoot, thumbRefs, alias);
        // Rebase platform-texture refs (`/authoring/textures/<name>.png`) to a page-relative
        // `_assets/_textures/<name>.png` and record which are used — BEFORE relativize (already-relative
        // result is not re-touched), so an authored texture background survives the export self-contained.
        const texRebased = rewriteTextureUrls(mediaRebased, siteRoot, usedTextures);
        // Rebase the remaining internal `/…` links onto this page's depth so the artifact is
        // portable (works at a domain root, in a sub-folder, and at the `/sites/<slug>/`
        // preview) — covers code-first `{{sw-url}}` + literal `href="/…"`; block-tree links are
        // already relative from render time.
        const relativized = relativizeInternalLinks(texRebased, siteRoot);
        // PREVIEW only: a self-hosted PDF <iframe> can't render in the sandboxed preview frame (Chromium
        // blocks its PDF viewer there) — swap it for a static placeholder. Publish keeps the real viewer.
        // …and likewise an embed whose player needs first-party storage (YouTube/Vimeo): the opaque
        // sandbox origin stops it instantiating at all, so it would paint an unexplained blank box.
        const portableHtml = previewMode
          ? replacePreviewStorageEmbeds(replacePreviewPdfEmbeds(relativized))
          : relativized;
        // When the consent manager is enabled, HOLD every cross-origin author `<iframe>` (move its `src`
        // to `data-sw-consent-src`) so nothing third-party loads until consent — the consent runtime then
        // hydrates it (placeholder Allow once / Always allow). Consent off → iframes load normally (their
        // origin is still allow-listed in the baked CSP above). Same-origin / `data-sw-consent-skip` pass.
        const gatedHtml =
          website?.consent?.enabled === true
            ? gateAuthorIframes(portableHtml, { defaultCategory: website?.consent?.defaultEmbedCategory ?? DEFAULT_EMBED_CATEGORY })
            : portableHtml;
        // A DEMO COPY loads its runtime only where something calls the platform: a page with no form, cart, order
        // status or booking would fetch a script it never uses.
        let demoReady = gatedHtml;
        if (opts.demo) {
          if (usesDemoRuntime(gatedHtml)) demoUsed = true;
          else demoReady = gatedHtml.split(demoScriptTag(demoSrcFor(siteRoot))).join('');
        }
        const finalHtml = opts.minifyHtml ? await minifyPageHtml(demoReady) : demoReady;
        // Confined to tmp (checked by the caller); written while the next page renders.
        await pageWrites.write(full, finalHtml);
        bytes += Buffer.byteLength(finalHtml);

        // ---- Site-search corpus -------------------------------------------------------------
        // Collected HERE, after the page is written, so only fully rendered pages are indexed.
        // `bodyHtml` is the page's OWN body — the chrome slots are separate variables and are
        // deliberately not passed: shared nav/footer text in the index makes every page match
        // every nav term (docs/site-search.md §2).
        if (page.rawHtml) {
          // Foreign markup with no separable chrome. Excluded until nativized, at which point the
          // page has an ordinary body and flows through the branch below with no import-specific code.
          searchSkippedRawHtml += 1;
        } else if (!page.noindex && bodyHtml) {
          const list = searchPages.get(pageLocale) ?? [];
          list.push({
            // The canonical route path, WITH a trailing slash — the same form `siteUrlFor` gives the
            // sitemap (seo.ts). A page builds to `<slug>/index.html`, so a slash-less `/roofing` 404s
            // on any host that does not silently redirect to the directory index. NOTE for the
            // runtime: the published artifact is portable (links are relativized for sub-folder and
            // `/sites/<slug>/` hosting), so a result link must be resolved against the index file's
            // own URL rather than used as a root path.
            url: outSlug ? `/${outSlug}/` : '/',
            title: page.title,
            description: page.description,
            bodyHtml,
            // Depth from the route itself. A locale variant carries its `/<locale>/` segment, which
            // is a constant within that locale's index and so cannot reorder its results.
            depth: outSlug ? outSlug.split('/').length : 0,
            // The same predicate `buildNav` uses, so "in the main nav" means what the author sees.
            inNav: page.nav?.slots?.includes('header') ?? false,
          });
          searchPages.set(pageLocale, list);
        }
      };

      let renderedRoutes = 0;
      for (const route of routes) {
        report({ phase: 'pages', done: renderedRoutes, total: routes.length });
        renderedRoutes += 1;
        if (renderedRoutes % THUMB_SCHEDULE_EVERY === 0) thumbs?.schedule(thumbRefs);
        const outSlug = route.slug;
        const path = `/${outSlug ?? ''}`;
        const full = resolve(tmp, relPathForSlug(outSlug));
        // Never isolated: writing outside the output directory is a containment failure, not a
        // content mistake.
        if (full !== tmp && !full.startsWith(tmp + sep)) {
          throw new PublishError('route output escapes the publish directory');
        }
        if (writtenPaths.has(full)) {
          const message = `output path collision at "${path}" — two pages resolve to the same URL`;
          if (!previewMode) throw new PublishError(message);
          // The first page already OWNS this file; the second is the one that cannot be rendered.
          pageFailures.push({ page: route.page.id, path, message });
          continue;
        }
        writtenPaths.add(full);
        try {
          await renderRoute(route, full);
        } catch (err) {
          // ★ A PUBLISH still fails whole — a broken page must not reach a live site. A DRAFT PREVIEW
          // keeps going: failing the build meant one dangling reference froze EVERY page of the
          // project on its last good output, served with a 200 and no signal anywhere, so an author
          // edited and watched nothing change. The blast radius is now the page that has the problem.
          if (!previewMode) throw err;
          const message = err instanceof Error ? err.message : String(err);
          pageFailures.push({ page: route.page.id, path, message });
          const doc = previewErrorPage({ page: route.page.id, path, message }, route.page.title);
          // Through the same writer, so it lands AFTER any write of this page already queued — a page
          // that failed after writing must end up as the error document, as it always did.
          await pageWrites.write(full, doc);
          bytes += Buffer.byteLength(doc);
        }
        // The output cap is a property of the BUILD, not of one page, so it is checked out here and
        // stays fatal — an isolated page failure must not let a runaway project fill the disk.
        if (bytes > maxOutputBytes) {
          throw new PublishError(
            `published site exceeds the maximum output size — generated ${(bytes / 1024 / 1024).toFixed(0)} MB of ${(maxOutputBytes / 1024 / 1024).toFixed(0)} MB across ${routes.length} routes (raise SW_MAX_OUTPUT_MB, or reduce the number of pages)`,
          );
        }
      }
    }
    // Every page is on disk before anything reads the pages back (the styles relink does).
    await pageWrites.drain();
    thumbs?.schedule(thumbRefs);

    // Materialize exactly the thumbnails (+ any referenced originals) the rendered output points at,
    // from the retained originals — so the export is COMPLETE (every referenced variant is produced)
    // AND MINIMAL (only referenced sizes of referenced assets), independent of any preview traffic.
    // DATA FILES — author-declared `.json` next to the pages (website.dataFiles).
    //
    // ★ EMITTED BEFORE the thumbnails are materialized, and that ordering is the whole point. The
    // export ships only the image variants something REFERENCES; a data file listing a folder is such
    // a reference, so it has to register its images while `thumbRefs` is still being collected. Built
    // after this point, a gallery data file would name 3,384 photographs of which the export contained
    // only the handful the pages happened to render.
    //
    // Same delivery shape as the search index: a plain JSON document in the site root, fetched by the
    // page's own script. `.json` is served under `data/`, so this needs no route work.
    const dataFileSpecs = website?.dataFiles ?? [];
    if (dataFileSpecs.length > 0) {
      const built = buildDataFiles({
        specs: dataFileSpecs,
        entries: datasets,
        media,
        // Root-relative, NOT page-relative: one file is read by script from pages at any depth, so it
        // cannot carry the `../../_assets/…` form the rendered pages use. The client resolves it
        // against the site root.
        resolveAssetUrl: (asset, size) => {
          // An IMAGE gets the declared thumbnail; anything else (a dataset's PDF, an audio file) has no
          // thumbnail at all and must reference — and materialize — its ORIGINAL, or the data file names
          // a variant that does not exist for that kind of asset.
          if (asset.kind === 'image') {
            addThumbRef(thumbRefs, asset.id, size, 'webp');
            return `${ASSET_DIR}/${flatMediaName(alias(asset.id), thumbFileName(asset.original, size, 'webp'))}`;
          }
          addOriginalRef(thumbRefs, asset.id);
          const name = 'storedName' in asset ? asset.storedName : asset.filename;
          return `${ASSET_DIR}/${flatMediaName(alias(asset.id), name)}`;
        },
      });
      dataFileWarnings.push(...built.warnings);
      dataFiles = built.files;
    }

    if (thumbs) {
      // Usually the longest single step on a cold project — every referenced size of every referenced
      // image is encoded here — which is exactly why it gets its own label. The data files above add
      // references of their own; everything found while the pages rendered is already running.
      thumbs.schedule(thumbRefs);
      if (thumbRefs.size > 0) {
        report({ phase: 'media', done: 0, total: thumbRefs.size });
        await thumbs.finish((done) => report({ phase: 'media', done, total: thumbRefs.size }));
      } else {
        await thumbs.finish();
      }
    }

    // Copy the platform textures any page referenced into `_assets/_textures/` so the export is
    // self-contained on any host (the URLs were already rebased to relative paths above).
    bytes += await materializeTextures(tmp, usedTextures);

    // One minimal stylesheet for the whole site (shared + cacheable across pages),
    // containing only the utilities actually used, with brand tokens in the theme.
    const renderedUtilities = renderedClasses.utilities();
    if (usesUtilities || renderedUtilities.length > 0) {
      report({ phase: 'styles' });
      // What the source scan alone compiles — exactly the previous build's sheet — and, only when the pages
      // rendered utilities beyond it, the sheet with those too.
      const sourceCss = usesUtilities ? await compileUtilityCss([classNames.join(' ')], utilityTheme) : undefined;
      const css =
        renderedUtilities.length === 0
          ? sourceCss!
          : await compileUtilityCss([[...classNames, ...renderedUtilities].join(' ')], utilityTheme);
      // The pages link the sheet at `assetVer`, which only the SOURCE scan feeds. When the rendered utilities
      // really changed the sheet, its token must follow them — else a dataset edit that changes a rendered
      // class leaves every cached `styles.css?v=` serving the old rule. When they changed nothing, the pages
      // keep their token and stay byte-identical.
      if (css !== sourceCss) {
        await relinkStylesheet(
          writtenPaths,
          `${UTILITY_STYLESHEET}?v=${assetVer}`,
          `${UTILITY_STYLESHEET}?v=${renderedStylesheetVersion(assetVer, css)}`,
        );
      }
      // The runtimes may not be written yet, and a site with no media has no `_assets/` at all, so the
      // directory cannot be assumed to exist.
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant path under the validated tmp dir
      await mkdir(join(tmp, SCRIPT_DIR), { recursive: true });
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
      await writeFile(join(tmp, SCRIPT_DIR, UTILITY_STYLESHEET), css, 'utf8');
      bytes += Buffer.byteLength(css);
    }

    // Write a first-party runtime bundle at the site root, MINIFIED (esbuild via @sitewright/blocks
    // `minifyJs`; falls back to the source on any edge case). `bytes` tracks the minified size so the
    // manifest reflects what actually ships. Vendored library runtimes inside these bundles are already
    // minified; re-minifying the whole concatenation is idempotent-safe.
    report({ phase: 'scripts' });
    // A site with no media has no `_assets/` yet, and the runtimes may be the first thing in it.
    await mkdir(join(tmp, SCRIPT_DIR), { recursive: true });
    const writeJs = async (name: string, code: string): Promise<string> => {
      const min = await minifyJs(code);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant/registry filename under the validated tmp dir
      await writeFile(join(tmp, SCRIPT_DIR, name), min, 'utf8');
      bytes += Buffer.byteLength(min);
      return min;
    };

    // One first-party runtime CHUNK per component type used anywhere on the site (only-used-ships).
    // Each chunk is self-contained (its own enhance + init), so a page links just the chunks for the
    // components it renders. componentTypes is the site-wide union → every per-page link resolves.
    for (const type of componentTypes) {
      const chunk = componentAssets([type]).js;
      if (chunk) await writeJs(componentChunkName(type), chunk);
    }

    // Write each used body-effect runtime's JS at the site root (first-party behavior; only-used-ships).
    // Consolidated from the SHARED registry so the editor preview + deploy never diverge on which
    // runtimes ship (marquee is CSS-only → no script to write).
    for (const r of usedBodyEffects) {
      if (!r.script || !r.js) continue;
      await writeJs(r.script, r.js);
    }
    // The built-in statistics tracker, when the site counts visits.
    if (statsOn) await writeJs(STATS_SCRIPT, STATS_JS);
    // The color-scheme toggle + no-flash runtime (first-party behavior; only-used-ships).
    if (usesThemeToggleRuntime) {
      await writeJs(THEME_SCRIPT, THEME_TOGGLE_JS);
    }
    // The site-wide CHROME bundle — one request for the runtimes every page needs, instead of the four
    // to six separate fetches they used to be. Never empty (sticky-header is unconditional).
    await writeJs(CORE_SCRIPT, coreBundleJs(chromeCtx));
    // …and a file each for the chrome runtimes only SOME pages need (only-used-ships, still per-page).
    for (const r of standalone) {
      await writeJs(r.script, r.js);
    }

    // robots.txt (always) + sitemap.xml (only when a production site URL is set).
    // The Sitemap line is built from the SAME `siteBase` as the sitemap <loc>s so
    // the two can never drift.
    report({ phase: 'finalizing' });
    const robots = renderRobots(siteUrl ? `${siteBase(siteUrl)}/sitemap.xml` : undefined);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
    await writeFile(join(tmp, 'robots.txt'), robots, 'utf8');
    bytes += Buffer.byteLength(robots);
    if (siteUrl && sitemapUrls.length > 0) {
      const sitemap = renderSitemap(sitemapUrls);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
      await writeFile(join(tmp, 'sitemap.xml'), sitemap, 'utf8');
      bytes += Buffer.byteLength(sitemap);
    }

    // Seal the catalog snapshot. A problem here is a price that cannot be charged exactly, or one SKU
    // carrying two different prices — the latter would make "which price is authoritative" depend on
    // the order routes happened to render in, which is the one thing a charge may never depend on.
    if (catalogAccs.length > 0) {
      const problems: CatalogProblem[] = [];
      for (const acc of catalogAccs) {
        const sealed = finishCatalog(acc);
        problems.push(...sealed.problems);
        if (acc.market !== undefined) (shopCatalogs ??= {})[acc.market] = sealed.catalog;
        else shopCatalog = sealed.catalog;
      }
      if (problems.length > 0) {
        const message = describeCatalogProblems(problems);
        // ★ Fail the publish only when a real charge depends on these prices (see shopTakesPayments).
        if (shopTakesPayments && !previewMode) throw new PublishError(message);
        shopCatalogWarnings.push(message);
      }
    }
    // A DEMO COPY's runtime, written once the price lists are sealed: a demo checkout prices from them, as the
    // platform's checkout does. Then every page that loads it is re-pointed at a digest of its bytes, so a changed
    // price (or anything else in it) is a new URL that no cache can serve stale.
    if (opts.demo && demoUsed) {
      const js = await writeJs(DEMO_SCRIPT, demoRuntimeJs(demoRuntimeData(bundle, shopCatalog, shopCatalogs)));
      const version = createHash('sha256').update(js).digest('hex').slice(0, assetVer.length);
      await relinkStylesheet(writtenPaths, `${DEMO_SCRIPT}?v=${assetVer}`, `${DEMO_SCRIPT}?v=${version}`);
    }

    // Site-search index — ONE PAIR PER LOCALE, beside the sitemap. Emitted from the corpus collected
    // during the route loop, so the index and the HTML come from the same render and cannot drift
    // (docs/site-search.md §3.7). The default locale keeps the unsuffixed names; the runtime picks
    // its pair from `<html lang>`.
    // ONLY-USED-SHIPS. The index is a bulk full-text file; a site with no search box should not
    // publish one at all. `componentTypes` is the site-wide union the runtime chunks are written
    // from, so this gate cannot disagree with what actually ships.
    const siteUsesSearch = componentTypes.includes('Search');
    for (const [locale, pagesForLocale] of siteUsesSearch ? searchPages : []) {
      if (pagesForLocale.length === 0) continue;
      const { index, text } = buildSearchIndex(locale, pagesForLocale, {
        fold: website?.search?.foldDiacritics,
      });
      // A visitor downloads ONE locale's pair on first search, so the ceiling is per locale, not
      // site-wide. Measured at ~1.6 KB gzipped per page (docs/site-search.md §10), this threshold is
      // roughly 400 KB gzipped — past which the pair wants sharding rather than growing.
      if (pagesForLocale.length > SEARCH_INDEX_WARN_PAGES) {
        searchLargeLocales.push({ locale, pages: pagesForLocale.length });
      }
      const suffix = locale === defaultLocale ? '' : `.${locale}`;
      for (const [name, payload] of [
        [`search-index${suffix}.json`, index],
        [`search-text${suffix}.json`, text],
      ] as const) {
        const json = JSON.stringify(payload);
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- locale-suffixed constant name under the validated tmp dir
        await writeFile(join(tmp, name), json, 'utf8');
        bytes += Buffer.byteLength(json);
      }
    }

    // The data files themselves, written after materialization so their images exist beside them.
    if (dataFiles.length > 0) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant subdir of the validated tmp dir
      await mkdir(join(tmp, 'data'), { recursive: true });
      for (const file of dataFiles) {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- schema-validated plain filename (no separators, no "..") under the validated tmp dir
        await writeFile(join(tmp, 'data', file.path), file.json, 'utf8');
        bytes += Buffer.byteLength(file.json);
      }
    }

    // security.txt (RFC 9116) — OPT-IN, at the normative `.well-known/` path only.
    //
    // The contact SELECTION is resolved against this publish rather than retyped by the author, so
    // the published file cannot drift from the site's real contact details. A selected source that
    // resolves to nothing FAILS the publish: the author explicitly asked for that channel, and
    // silently dropping it would ship a file promising a way to reach them that isn't there. (The
    // schema already rejects "enabled with nothing selected", so an empty selection can't get here.)
    const security = website?.security;
    if (security?.enabled) {
      /** A selected PAGE as an absolute URL: `undefined` = none selected · `null` = selected but unusable. */
      const pageUrl = (id: string | undefined): string | null | undefined => {
        if (!id) return undefined;
        const route = routes.find((r) => r.page.id === id);
        return siteUrl && route ? siteUrlFor(siteUrl, route.slug) : null;
      };
      // `undefined` = not selected · `null` = selected but unusable. That distinction is what lets
      // the error below name the exact source instead of a generic "no contacts". A CUSTOM value (a
      // contact URL, phone or email typed for security.txt alone) stands in for the page / company one;
      // a chosen page still wins over a typed URL, as the editor presents it.
      const { contacts, unresolved } = securityTxtContacts({
        contactPageUrl: security.contactPageId ? pageUrl(security.contactPageId) : security.contactUrl,
        telephone: security.phone ? security.phone : security.usePhone ? (identity.telephone ?? null) : undefined,
        email: security.email ? security.email : security.useEmail ? (identity.email ?? null) : undefined,
      });
      // Policy / Acknowledgments: a chosen PAGE resolves like the contact page and wins over a typed URL.
      const policy = security.policyPageId ? pageUrl(security.policyPageId) : security.policyUrl;
      const acknowledgments = security.acknowledgmentsPageId ? pageUrl(security.acknowledgmentsPageId) : security.acknowledgmentsUrl;
      const linkProblems = (
        [
          ['policy', policy],
          ['acknowledgments', acknowledgments],
        ] as const
      )
        .filter(([, url]) => url === null)
        .map(([name]) =>
          siteUrl
            ? `the selected ${name} page is not in this publish (deleted, or still a draft)`
            : `the selected ${name} page needs a Site URL (Website settings) so its link can be absolute`,
        );
      // A misconfigured contact fails a PUBLISH but must never take down the always-on draft preview
      // — that preview is a whole-site working surface, and one unrelated setting should not blank it
      // (the same reason a broken page renders an error document there instead of aborting the build).
      // The author still learns about it: the publish they are previewing FOR will fail, loudly and
      // specifically. In preview, the file is simply skipped.
      if ((unresolved.length > 0 || linkProblems.length > 0) && !previewMode) {
        const why = unresolved.map((source) => {
          if (source === 'page') {
            return siteUrl
              ? 'the selected contact page is not in this publish (deleted, or still a draft)'
              : 'the selected contact page needs a Site URL (Website settings) so its link can be absolute';
          }
          if (source === 'phone') {
            if (security.phone) {
              return `the security.txt phone number ("${security.phone}") has no country code — RFC 9116 needs a tel: URI, e.g. +49 30 1234567`;
            }
            return identity.telephone
              ? `the company phone number ("${identity.telephone}") has no country code — RFC 9116 needs a tel: URI, e.g. +49 30 1234567`
              : 'the company phone number is not set (Corporate Identity)';
          }
          return 'the company email address is not set (Corporate Identity)';
        });
        throw new PublishError(`security.txt is enabled but ${[...why, ...linkProblems].join('; ')}`);
      }
      // Only ever write a file that HAS a contact. On a publish that is guaranteed by the throw
      // above; in preview it is not (nothing resolved → nothing to say), and a `Contact`-less
      // security.txt is invalid per RFC 9116 §2.5.3 — better absent than malformed.
      if (contacts.length > 0) {
        // Preferred-Languages: the languages the SITE is published in — the languages a report can
        // realistically be written in. Default locale first (RFC 9116 §2.5.8 gives no preference
        // order, but listing the primary language first is the useful reading), de-duplicated,
        // emitted as ONE line as the RFC requires.
        const locales = [bundle.project.settings?.defaultLocale, ...(bundle.project.settings?.locales ?? [])].filter(
          (l): l is string => Boolean(l),
        );
        const securityTxt = renderSecurityTxt({
          contacts,
          // Recomputed from THIS publish's timestamp, so republishing always rolls the window forward.
          expires: securityTxtExpires(new Date(publishedAt), security.expiryYears ?? DEFAULT_SECURITY_TXT_EXPIRY_YEARS),
          canonical: siteUrl ? `${siteBase(siteUrl)}/${SECURITY_TXT_PATH}` : undefined,
          // An unresolvable page link can only reach here in PREVIEW (a publish threw above) — left out.
          policy: policy ?? undefined,
          acknowledgments: acknowledgments ?? undefined,
          preferredLanguages: [...new Set(locales)].join(', ') || undefined,
        });
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant path under the validated tmp dir
        await mkdir(join(tmp, dirname(SECURITY_TXT_PATH)), { recursive: true });
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant path under the validated tmp dir
        await writeFile(join(tmp, SECURITY_TXT_PATH), securityTxt, 'utf8');
        bytes += Buffer.byteLength(securityTxt);
      }
    }

    // Redirect rules (Apache + Netlify) when configured. The .htaccess is ALSO emitted with no
    // redirects at all when a form ships SMTP credentials, purely to carry the deny rule for
    // `sw-mail.config.php` (the file is written into the deploy payload by the main process, not
    // here — the build worker never sees the secret).
    const redirects = website?.redirects ?? [];
    // The manifest is denied alongside the credentials themselves: it records the NAME, SIZE and
    // content HASH of every uploaded file, so serving it tells a stranger that this site carries
    // sw-mail.config.php and lets them confirm a guessed copy byte-for-byte — recon the deny rule
    // exists to prevent, reachable by a different filename.
    const denyFiles = hasPhpSmtpForm(bundle.forms ?? []) ? [PHP_SMTP_CONFIG_FILE, MANIFEST_FILENAME] : [];
    if (redirects.length > 0 || denyFiles.length > 0) {
      const htaccess = renderHtaccess(redirects, { denyFiles });
      const netlify = renderNetlifyRedirects(redirects);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
      await writeFile(join(tmp, '.htaccess'), htaccess, 'utf8');
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
      await writeFile(join(tmp, '_redirects'), netlify, 'utf8');
      bytes += Buffer.byteLength(htaccess) + Buffer.byteLength(netlify);
    }

    // contact.php (Mode B): ONE handler for every php-backed form (`contactPhp` = host mail(),
    // `contactPhpSmtp` = authenticated SMTP). Recipients are baked SERVER-SIDE in the PHP (never
    // in the page HTML); SMTP CREDENTIALS ARE NOT — they live in a sibling `sw-mail.config.php`
    // the main API process writes into a deploy payload, because this build may run inside the
    // isolated worker, which is guaranteed no secrets.
    const allForms = bundle.forms ?? [];
    if (hasContactPhpForm(allForms)) {
      const php = renderContactPhp(allForms);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- constant filename under the validated tmp dir
      await writeFile(join(tmp, 'contact.php'), php, 'utf8');
      bytes += Buffer.byteLength(php);
    }

    // The page loop enforces the size cap per page; re-check after the SEO/redirect
    // files so a site that squeaks under the cap can't exceed it via these tail writes.
    if (bytes > maxOutputBytes) {
      throw new PublishError(
            `published site exceeds the maximum output size — generated ${(bytes / 1024 / 1024).toFixed(0)} MB of ${(maxOutputBytes / 1024 / 1024).toFixed(0)} MB across ${routes.length} routes (raise SW_MAX_OUTPUT_MB, or reduce the number of pages)`,
          );
    }

    // A candidate ceiling that was hit means a class may be missing from the sheet — say so, never silently.
    const classStats = renderedClasses.stats();
    const cappedScans = cappedSourceScans + classStats.cappedScans;
    const utilityClassesCapped =
      classStats.droppedUtilities > 0 || cappedScans > 0
        ? { renderedUtilities: classStats.utilities, droppedUtilities: classStats.droppedUtilities, cappedScans }
        : undefined;
    // One emitted page per route (locale variants are their own routes/pages now).
    const manifest: ReleaseManifest = {
      publishedAt,
      routes: routes.length,
      bytes,
      // Set BEFORE release.json is written, so the published manifest carries it (unlike
      // `pageFailures`, which is deliberately attached afterwards and only for draft builds).
      ...(searchSkippedRawHtml > 0 ? { searchSkippedRawHtml } : {}),
      ...(searchLargeLocales.length > 0 ? { searchLargeLocales } : {}),
      ...(dataFileWarnings.length > 0 ? { dataFileWarnings } : {}),
      ...(shopCatalogWarnings.length > 0 ? { shopCatalogWarnings } : {}),
      ...(shopCartWarnings.length > 0 ? { shopCartWarnings: [...new Set(shopCartWarnings)].slice(0, 50) } : {}),
      ...(childrenTruncated.size > 0 ? { childrenTruncated: [...childrenTruncated.values()] } : {}),
      ...(utilityClassesCapped ? { utilityClassesCapped } : {}),
    };
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- tmp is a resolved, validated dir
    await writeFile(join(tmp, 'release.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    // AFTER release.json: a published manifest describes the release, and there are no failures in one
    // (a publish throws on the first). This rides back to the caller so a draft build can be REPORTED
    // as partial rather than passing for clean.
    if (pageFailures.length > 0) manifest.pageFailures = pageFailures;
    // Same placement, same reason: this must not be in the file that was just written.
    if (shopCatalog) manifest.shopCatalog = shopCatalog;
    if (shopCatalogs) manifest.shopCatalogs = shopCatalogs;

    // Swap the completed build into place (brief gap only between rm and rename).
    await rm(base, { recursive: true, force: true });
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- both are resolved, validated dirs
    await rename(tmp, base);
    return manifest;
  } catch (err) {
    // Build failed → discard the temp dir; the previous live site is untouched.
    await drainBackground().catch(() => undefined);
    await rm(tmp, { recursive: true, force: true });
    throw err;
  }
}

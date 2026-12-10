// Code-first HTML document shell. Wraps a pre-rendered Handlebars `<body>` (the tenant's page
// `source`) in the brand-themed platform skeleton: data-driven `<head>` (meta / Open-Graph /
// theme-color / favicon / schema.org JSON-LD), brand + typography CSS, the project-wide skeleton
// slots, and the first-party component scripts. The only raw HTML is the tenant's own head/footer;
// output is served only inside a sandboxed preview iframe or written to the exported artifact.
import type { BrandTokens, MediaAsset, Page } from '@sitewright/schema';
import { escapeAttr, escapeHtml, neutralizeInlineScript } from './escape.js';
import { demoScriptTag } from './demo-runtime.js';
import { metaTags, schemaOrgJsonLd, type SeoMeta, type SchemaOrgInfo } from './head.js';
import { brandToCss } from './brand-css.js';
import { baseStyles } from './base-css.js';
import { themeCss, themeHtmlAttr, lightContentTokensCss, type ThemeMode } from './theme-mode.js';
import { previewStyles } from './preview-css.js';
import { typographyCss, fontPreloads, type FontAsset } from './typography-css.js';
import { stickyHeaderCss } from './sticky-header.js';
import type { StickyHeaderSetting } from '@sitewright/schema';

/** Media context for the document shell — the only render-time inputs the code-first shell reads. */
export interface RenderContext {
  /** Project media — resolves self-hosted (`kind:'font'`) `@font-face` URLs in the `<head>`. */
  media?: readonly MediaAsset[];
  /**
   * Resolves the emitted URL for a file of a media asset. Preview returns the
   * API-served absolute URL; the publisher returns a path relative to the page
   * so the exported artifact is self-contained and portable.
   */
  mediaUrl?: (asset: MediaAsset, file: string) => string;
}

/** Options for {@link renderDocument}. */
export interface RenderDocumentOptions extends RenderContext {
  brand: BrandTokens;
  /**
   * Opt-in light/dark themes (Website settings). When `enabled`, the dark token CSS is
   * inlined and the `default` theme is pinned onto `<html data-sw-theme>` ('auto' follows the OS).
   * Absent / `enabled:false` → current single-theme behaviour (no change for existing sites).
   */
  theme?: { enabled: boolean; default?: ThemeMode };
  /**
   * Emit the brand's derived light `--sw-color-*-content` tokens even when themes are off — set when a
   * site uses custom effect code (the "None / Custom Code" slots), whose fork snippets reference those
   * text-on-brand tokens. Themes already emit them, so this only fires for themes-off custom sites;
   * sites without custom code stay byte-for-byte unchanged.
   */
  emitBrandContentTokens?: boolean;
  /**
   * RAW-HTML mode (driven by the page's `rawHtml` setting): render the page as FREE-FORM HTML with NO
   * platform injection — omit the platform's OWN CSS (modern-normalize, the unlayered platform defaults,
   * brand tokens, the typography/@font-face block AND the compiled utility sheet) and the platform's OWN
   * JS (the no-flash theme init + the component runtimes) — so the page's own `<style>`/`<script>` (and
   * the site head/criticalCss/scripts slots) are the only styling/behaviour. Used for pasting a
   * self-contained external page verbatim; the preview bridge runtime still loads in the editor preview.
   */
  rawFidelity?: boolean;
  /**
   * Site-wide CONTENT WIDTH (Website "Content width" setting): a CSS px length (e.g. `1200px`) or
   * `none` (full-bleed). Emitted as `:root{--sw-container:…}`, consumed by the `.sw-container` helper.
   * Unset → the helper's built-in `1200px` default. Sanitized before emit (defense-in-depth).
   */
  containerWidth?: string;
  /**
   * Pre-rendered `<body>` HTML for a code-first (Handlebars `source`) page — used INSTEAD
   * of rendering the block tree. The same head/SEO/CSS/script shell is applied.
   */
  bodyHtml?: string;
  /**
   * Space-separated class(es) for the `<body>` element — the site-wide nav/button effect schemes
   * (`sw-nav-*` / `sw-btn-*`) chosen in Website settings. Cascades to the `.menu` nav links + `.btn`s;
   * the effect CSS tree-shakes per scheme. Caller-computed (see `websiteEffectsClasses`); attribute-escaped.
   */
  bodyClass?: string;
  /**
   * STICKY top-header mode (`website.effects.stickyHeader`). When set (not 'none') the `#main-nav`
   * landmark is fixed to the top and the `--sw-header-h` offset token + `.sw-top-padding` spacer are
   * emitted into the base `<style>` here — at first paint, so there's no layout shift. The 'hide-on-
   * scroll'/'shrink' scroll-state runtime is wired by the caller (publish/preview), gated on the mode.
   */
  stickyHeader?: StickyHeaderSetting;
  /**
   * Pre-rendered project-wide skeleton SLOTS (already validated + Handlebars-rendered HTML),
   * injected around the page body in this source order:
   *   `mainNav`, [body], `sidebarLeft`, `sidebarRight`, `footer`, `bottom`.
   * Shared by every page of a multi-page site (authored once in Website settings). Sidebars
   * render after the body and position themselves via their own classes; `bottom` sits after
   * the footer (global modals / schema.org) and before the raw `customScripts` slot.
   */
  mainNav?: string;
  sidebarLeft?: string;
  sidebarRight?: string;
  footer?: string;
  bottom?: string;
  /**
   * Pre-rendered PRELOADER overlay (`<div data-sw-preloader …>`), injected as the FIRST body child
   * when the site enables a preloader. Built by @sitewright/blocks `preloaderHtml()`. A `<noscript>`
   * rule hiding it is emitted alongside so no-JS visitors are never blocked.
   */
  preloader?: string;
  /**
   * Pre-rendered BACK-TO-TOP button (`<button data-sw-back-to-top …>`), injected at body-END (after the
   * bottom slot, before the script slot) when the site enables it. Built by `backToTopHtml()`.
   */
  backToTop?: string;
  /**
   * Pre-rendered CONSENT MANAGER mount (`<div id="sw-consent" data-sw-consent …>`), auto-injected at
   * body-END whenever `website.consent.enabled`. Built by `consentMountMarkup()`. position:fixed, so its
   * DOM location is irrelevant — the author no longer places a `{{sw-consent}}` marker.
   */
  consentMount?: string;
  /** Document language attribute (defaults to `en`). */
  lang?: string;
  /** SEO/Open-Graph metadata; `title` is always overridden by the page title (there is no separate SEO title). */
  seo?: Partial<SeoMeta>;
  /** Auto-generated schema.org Organization block (from company data). */
  organization?: SchemaOrgInfo;
  /**
   * Raw HTML injected into `<head>` (`head`) and after the page body (`customScripts`) — the
   * contentBase `global_head` / `global_bottom` equivalent (the `website.head` / `website.scripts`
   * raw owner-only slots). Unlike the validated skeleton slots, these are NOT run through the no-JS
   * template validator.
   *
   * @security Intentionally NOT escaped. This is the tenant's own content for
   * their own exported site. Two invariants MUST hold: (1) only owner/admin
   * roles may set these fields, and (2) `renderDocument` output is served to a
   * browser ONLY inside a sandboxed iframe (preview) or written to the exported
   * artifact — NEVER returned as a same-origin `text/html` response in the
   * editor, or raw injection becomes stored XSS against the authed session.
   */
  head?: string;
  customScripts?: string;
  /**
   * Coordinates for the platform's own submission endpoint. Emitted as a single ENCODED blob at body end
   * which defines `window.__swf(formId)`; the URL itself never appears in the markup — see formApiScript.
   * `base` is empty for a same-origin surface (the draft preview), which still gets the blob. A DEMO COPY sets
   * `demoSrc` instead: the address of its demo runtime (demo-runtime.ts), loaded in the blob's place.
   */
  formApi?: { base: string; project: string; preview?: boolean; demoSrc?: string };
  /**
   * The site's content policy, emitted as an INERT `<meta name="sw-csp">` — browsers ignore it; a
   * platform-HOSTED origin promotes it to a real response header. Omit = none.
   */
  metaCsp?: string;
  /**
   * Project-wide critical CSS, inlined in `<head>` after the brand styles
   * (contentBase's `critical_css`). Same raw-trust model as the head/customScripts
   * slots (@security above): tenant's own CSS, owner/admin-set, sandboxed/exported only.
   */
  criticalCss?: string;
  /**
   * External stylesheet hrefs linked at the END of `<head>` (after the inline
   * brand + critical CSS) — the compiled Tailwind utility sheet. Placed last so
   * equal-specificity utilities win by source order. Hrefs are relative to the
   * page (use the page `root`) so the exported bundle stays portable.
   */
  stylesheets?: readonly string[];
  /**
   * The compiled Tailwind utility sheet INLINED — the self-contained equivalent of a `stylesheets`
   * link, emitted at the SAME cascade position (after `criticalCss`), for a surface that cannot link
   * one: the editor/member preview documents, which are served under an opaque-origin `sandbox` CSP.
   *
   * ★ It is deliberately NOT part of {@link inlineStyles}, which sits BEFORE `criticalCss`. Both fields
   * carry machine-generated CSS, so lumping them together looks harmless and is not: `inlineStyles`
   * holds PLATFORM component/effect sheets, which an author's criticalCss must be able to beat, while
   * the utility sheet must beat criticalCss (a class on the element is the most local declaration —
   * the normal Tailwind mental model, and the one the authoring guide promises). Passing the utility
   * sheet as an `inlineStyles` entry put it on the wrong side of criticalCss and inverted exactly one
   * of those two rules, in the page editor only: a header classed `hidden lg:flex` collapsed on the
   * published site and in the whole-site draft preview (both LINK the sheet) but never collapsed in
   * the page editor, because the author's own `.ph-tabs{display:flex}` — identical specificity, later
   * in source order — silently won. Trusted, machine-generated CSS only; never raw user input.
   */
  utilityCss?: string;
  /**
   * CSS inlined as `<style>` blocks BEFORE `criticalCss` — the platform's own component/effect sheets
   * (interactive components, the body-effect runtimes' CSS, fixed-background + theme-toggle support).
   * Emitted ahead of the author's criticalCss ON PURPOSE, so an author rule wins a specificity tie with
   * the platform (see the cascade comment at the emit site). For the compiled Tailwind utilities, which
   * must land on the OTHER side of criticalCss, use {@link utilityCss}. Trusted, machine-generated CSS
   * only (platform sheets); never raw user input.
   */
  inlineStyles?: readonly string[];
  /**
   * External script srcs linked SYNCHRONOUSLY (no `defer`) at the START of `<head>` — the theme
   * NO-FLASH init (theme.js): it re-applies a returning visitor's stored theme onto `<html
   * data-sw-theme>` before first paint, so their choice never flashes the server default. Render-
   * blocking BY DESIGN (it must run pre-paint) but tiny + cached, and shipped only when a page has a
   * `{{sw-theme-toggle}}`. Served from the site's own origin so it loads under `default-src 'self'`.
   * First-party, audited code only; never tenant input.
   */
  headScripts?: readonly string[];
  /**
   * JS inlined SYNCHRONOUSLY in `<head>` (no `defer`) — the PREVIEW's self-contained equivalent of
   * `headScripts` (the preview is served under `Content-Security-Policy: sandbox`, an opaque origin,
   * so inline scripts run but can't touch the editor). Same pre-paint role as `headScripts`. The
   * `</script` sequence is neutralized. First-party, audited platform code only; never tenant input.
   */
  headInlineScripts?: readonly string[];
  /**
   * Deferred external script srcs linked just before `</body>` — the platform's
   * `components.js` (interactive-component behavior), served from the site's own
   * origin so it loads under the `default-src 'self'` CSP. First-party, audited
   * code only; never tenant input. The publish path links these.
   */
  scripts?: readonly string[];
  /**
   * The built-in statistics tracker's `<script>` tag (see `statsScriptTag`), emitted at body end. Unlike
   * `scripts` it is kept on RAW-HTML pages too: a visit to an imported page is still a visit. First-party,
   * built by the publisher; never tenant input.
   */
  statsTag?: string;
  /**
   * JavaScript inlined in `<script>` blocks just before `</body>` — the preview's
   * self-contained equivalent of `scripts` (the preview document is served under
   * `Content-Security-Policy: sandbox`, an opaque isolated origin, so its inline
   * scripts run but cannot touch the editor). First-party, audited platform code
   * only (the bundled component behavior); never tenant input. The `</script`
   * sequence is neutralized so a future component can't break out of the tag.
   */
  inlineScripts?: readonly string[];
  /**
   * PREVIEW-ONLY (the whole-site draft preview): move the page scroll from the iframe VIEWPORT onto
   * the `<body>`. Chrome renders a sandboxed sub-frame's VIEWPORT scrollbar as an auto-hiding overlay
   * (so the brand `::-webkit-scrollbar` never shows), but a non-root scroll container's scrollbar is
   * classic + styleable — so the preview gets a real, visible scrollbar like the published tab. The
   * preview runtime bridges `window.scrollY`/scroll events to the body so scroll-linked JS still works.
   * Never set on publish (a top-level tab's viewport scrollbar is already classic).
   */
  previewScroll?: boolean;
  /**
   * The resolved SYSTEM UI strings as a JSON string (see @sitewright/blocks `systemI18nData`),
   * stamped onto `<html data-sw-i18n="…">` for the first-party component RUNTIMES to read +
   * JSON.parse. It MUST be an ATTRIBUTE, not an inline `<script>`: the published site's CSP is
   * `default-src 'self'` with NO `script-src 'unsafe-inline'`, so an inline dict script is blocked
   * (that's also why the component runtimes are external files). Pass it only when interactive
   * components ship (only-used-ships). First-party; never tenant input.
   */
  systemI18n?: string;
  /**
   * Optional CSS minifier for the platform's INLINE `<style>` blocks (base/normalize, brand, theme,
   * criticalCss, the compiled component/effect `inlineStyles`, and the typography/@font-face block). The
   * publish build passes one (the API's clean-css-backed `minifyCss`); preview and tests omit it →
   * byte-identical output for them (no snapshot churn). Must be defensive (never throw); the impl is.
   */
  minifyCss?: (css: string) => string;
  /**
   * A page built only for the page-speed audit: the base stylesheet leaves out the incomplete-form submit dim
   * (see `BaseStylesOptions.audit`). Never set for a page anyone visits.
   */
  audit?: boolean;
}

/**
 * Renders a complete, self-contained, brand-themed HTML document — the platform
 * skeleton. The `<head>` (meta/Open-Graph, theme-color, favicon, schema.org
 * JSON-LD) is data-driven; page content is escaped; the only raw HTML is the
 * tenant's own custom head/footer. Safe to drop into a sandboxed preview iframe.
 */
/**
 * Wrap a skeleton slot's pre-rendered HTML in its platform-owned semantic landmark + unique id —
 * or emit nothing when the slot is empty (no hollow `<nav></nav>` on every page). The `id` is a
 * fixed constant, never author input, so it needs no escaping. Slot CONTENT is validated to NOT
 * itself contain `<nav>/<main>/<footer>/<aside>`, so these landmarks stay unique per document.
 */
function slotLandmark(tag: 'nav' | 'aside' | 'footer' | 'div', id: string, html: string | undefined): string {
  return html ? `<${tag} id="${id}">${html}</${tag}>` : '';
}

/**
 * The submission-endpoint resolver, as ONE encoded blob at body end.
 *
 * The endpoint used to be written straight onto each element — `data-sw-endpoint="https://…/f/…"` on the
 * form, and the same URL again inside the cart's `data-channels` JSON. That is a ready-to-POST address
 * sitting in the markup for any scraper that greps for it, which is exactly what a spam run wants: it can
 * skip the page entirely and hit the endpoint directly, forever, even after the form is taken down.
 *
 * So the markup now carries only the form's ID, and the address is assembled here, at runtime, from a
 * base64 payload that contains no `/f/` path and no complete URL. `atob` + `JSON.parse` only — never
 * `eval`/`new Function`, which the published CSP does not permit (no 'unsafe-eval') and which would make
 * this an XSS sink besides.
 *
 * Being honest about what this is: OBFUSCATION, not a security control. Anyone who reads the JS can still
 * reconstruct the URL. It raises the cost for the naive harvester that greps HTML for a POST target; the
 * real defences are unchanged and all server-side — honeypot, time-trap, rate limit, captcha, and
 * definition-aware validation.
 */
function formApiScript(api: { base: string; project: string; preview?: boolean; demoSrc?: string } | undefined): string {
  // A DEMO COPY has no endpoint to encode: its runtime defines the same builders and answers them in the page.
  // A plain (not deferred) script, so it runs here, before the deferred runtimes that call the builders.
  if (api?.demoSrc) return demoScriptTag(api.demoSrc);
  // An EMPTY base is normal and must still emit: the draft preview (and a same-origin deployment) use a
  // root-relative `/f/…`, which needs hiding from the markup exactly as much as an absolute one. Only the
  // project id is required — without it there is no URL to build.
  if (!api || !api.project) return '';
  // Base64 of the PARTS. Deliberately not the finished URL: decoding the blob still does not hand a
  // harvester something it can POST to without reading the assembler below.
  const payload = Buffer.from(JSON.stringify({ b: api.base.replace(/\/+$/, ''), p: api.project, v: api.preview ? 1 : 0 }), 'utf8').toString('base64');
  return (
    `<script data-sw-f>(function(){try{var o=JSON.parse(atob(${JSON.stringify(payload)}));` +
    `window.__swf=function(i){return o.b+"/"+"f"+"/"+o.p+"/"+i+(o.v?"/preview":"")};` +
    // ★ The PAY endpoint rides in the SAME blob, for the same reason the form one does: a checkout
    // URL sitting in the markup is a URL a harvester can POST to without reading anything. The
    // preview flag becomes a query parameter rather than a path segment, because a preview checkout
    // is the same endpoint in a different MODE — it prices against the draft snapshot, forces test
    // credentials and touches no stock — not a separate dry-run route like the form one.
    `window.__swp=function(k){return o.b+"/"+"p"+"ay"+"/"+o.p+"/"+k+(o.v?"?preview=1":"")};` +
    `window.__swt=function(t){return o.b+"/"+"p"+"ay"+"/"+o.p+"/txn/"+encodeURIComponent(t)};` +
    // BOOKING, from the same blob: `__swb(path)` for a read, `__swb(offering, 1)` for the booking itself,
    // which the preview turns into a dry run (`?preview=1`: checked, nothing taken). `preview` tells the
    // runtime not to cancel anything from the editor.
    `window.__swb=function(s,w){return o.b+"/"+"b"+"/"+o.p+"/"+s+(w&&o.v?"?preview=1":"")};window.__swb.preview=!!o.v` +
    `}catch(e){}})()</script>`
  );
}

export function renderDocument(page: Page, opts: RenderDocumentOptions): string {
  const {
    brand,
    theme,
    rawFidelity,
    emitBrandContentTokens,
    containerWidth,
    bodyHtml,
    bodyClass,
    stickyHeader,
    preloader,
    backToTop,
    consentMount,
    mainNav,
    sidebarLeft,
    sidebarRight,
    footer,
    bottom,
    lang = 'en',
    seo,
    organization,
    head,
    customScripts,
    formApi,
    statsTag,
    metaCsp,
    criticalCss,
    stylesheets,
    utilityCss,
    inlineStyles,
    headScripts,
    headInlineScripts,
    scripts,
    inlineScripts,
    previewScroll,
    systemI18n,
    minifyCss,
    audit,
    ...ctx
  } = opts;
  // Identity when no minifier is supplied (preview / tests) → byte-identical output; the build passes the
  // API's clean-css-backed `minifyCss` to shrink the inline platform CSS.
  const mc = minifyCss ?? ((s: string) => s);
  // Code-first only: the body is always the pre-rendered Handlebars `source` output. A page with
  // no rendered body (e.g. a brand-new, source-less page) gets an empty `<main>`.
  const body = bodyHtml ?? '';
  // Base layer (modern-normalize + platform defaults) FIRST so the skeleton, brand
  // vars, author criticalCss and the unlayered Tailwind utilities all override it.
  // Site-wide content width → the `--sw-container` var consumed by the `.sw-container` helper (base CSS).
  // Sanitized (schema already constrains it; defense-in-depth keeps any future caller from injecting CSS).
  const containerCss =
    containerWidth && /^(none|\d{2,4}px)$/.test(containerWidth) ? `\n:root{--sw-container:${containerWidth}}` : '';
  // Preview-only: give the sandboxed sub-frame a real, visible scrollbar like the published tab.
  // Two sub-frame-specific problems to beat (neither bites a top-level tab):
  //   1. Chrome paints a sub-frame's VIEWPORT scrollbar as an auto-hiding overlay → move the scroll onto
  //      <body> (a non-root scroll container), whose scrollbar reserves space and stays put.
  //   2. daisyUI's styles.css sets `:root{scrollbar-color: <translucent> transparent}`, which both puts
  //      Chrome in STANDARD-scrollbar mode (so the brand `::-webkit-scrollbar` pseudo never paints in the
  //      sub-frame) AND makes that standard bar see-through. So colour the standard scrollbar with the
  //      OPAQUE brand tokens here — a visible indigo thumb on a page-coloured track. `scrollbar-width:thin`
  //      keeps it slim (like the editor's own bars) so the track isn't the wide OS default.
  // Appended LAST so it wins over previewStyles' `body{min-height:100dvh}`. The preview runtime bridges
  // window scroll → the body so scroll-linked page JS keeps working. NEVER emitted on publish.
  const previewScrollCss = previewScroll
    ? '\nhtml{height:100%;overflow:hidden}' +
      '\nbody{height:100%;min-height:0;overflow-y:auto;scrollbar-width:thin;' +
      // `body` is the scroll container in the preview, so the anchor offset must live here too (it sits
      // on :root for the published site, where html scrolls). `--sw-header-h` is 0 unless a sticky
      // header set it, so this is inert for a static-header preview.
      'scroll-padding-top:var(--sw-header-h,0px);' +
      'scrollbar-color:var(--sw-color-primary,#4f46e5) var(--sw-color-base-100,#ffffff)}' +
      // The published site eases every un-annotated programmatic scroll and anchor jump via
      // `html{scroll-behavior:smooth}` (base-css). That rule is INERT here — html is not the scroller —
      // so the preview snapped where the real site glides. Mirror it onto the actual scroll container,
      // under the same reduced-motion opt-out, so both surfaces resolve `behavior:'auto'` identically.
      // (The bridge's own state RESTORES pass `behavior:'instant'` explicitly, so they stay immediate.)
      '\n@media (prefers-reduced-motion:no-preference){body{scroll-behavior:smooth}}'
    : '';
  // Sticky/fixed top-header CSS. Emitted here so the offset is correct at FIRST PAINT (no layout
  // shift). A STATIC header still gets the `--sw-header-h` token (it is the published "how tall is the
  // bar" number, and author CSS on the universal `html.sw-scrolled` hook needs it) but NOT the fixed
  // positioning, the `.sw-top-padding` spacer or the anchor scroll-offset — those would mis-offset a
  // header that scrolls away.
  const stickyHeaderStyles = stickyHeaderCss(stickyHeader);
  // Brand `--sw-color-*-content` (text-on-brand) tokens. Themes-on emits them via the dark block; for a
  // themes-OFF site emit the derived LIGHT tokens UNCONDITIONALLY. They are purge-proof (inline `:root`,
  // not the Tailwind `@theme`) and the `.btn-<role>` base rules PREFER them — without them, `.btn-accent`/
  // `.btn-secondary` fall through to a hardcoded dark fallback whenever Tailwind purges the matching
  // `--color-<role>-content` (which it does unless a `text-<role>-content` utility keeps it alive), giving
  // dark-on-dark button labels. (`emitBrandContentTokens` is now implied — kept only for API compatibility.)
  void emitBrandContentTokens;
  const css = `${baseStyles({ audit })}\n${previewStyles()}\n${brandToCss(brand)}${
    theme?.enabled ? `\n${themeCss(brand.colors)}` : `\n${lightContentTokensCss(brand.colors)}`
  }${containerCss}${previewScrollCss}${stickyHeaderStyles ? `\n${stickyHeaderStyles}` : ''}`;
  // Opt-in themes pin the project default onto <html data-sw-theme> ('auto' emits nothing →
  // the prefers-color-scheme media query in the CSS above governs).
  const dataThemeAttr = theme?.enabled ? themeHtmlAttr(theme.default) : '';
  // Self-hosted fonts ride in `ctx.media` as `kind:'font'` assets; their `@font-face` urls reuse the
  // media URL resolver (which the publish HTML-rewrite rebases to `_assets/<id>/<file>`).
  const fontAssets = (ctx.media ?? []).filter((m): m is FontAsset => m.kind === 'font');
  const fontUrl = ctx.mediaUrl
    ? (assetId: string, file: string) => {
        const a = fontAssets.find((f) => f.id === assetId);
        return a ? ctx.mediaUrl!(a, file) : '';
      }
    : undefined;
  // Preload the self-hosted body + heading faces (the always-rendered ones) so their fetch starts in
  // parallel with the render-blocking CSS — cutting LCP for text/heading LCP and the swap flash. Skipped
  // for raw-fidelity replicas (they bring their own <head>) and when no self-hosted face resolves.
  const fontPreloadLinks = rawFidelity ? [] : fontPreloads(brand?.typography, fontAssets, { fontUrl });
  // The page title IS the document/og title (there is no separate SEO title).
  const title = page.title;
  const meta = metaTags({ ...seo, title });
  const jsonLd = schemaOrgJsonLd(organization);
  return (
    `<!doctype html>\n` +
    `<html lang="${escapeAttr(lang)}"${dataThemeAttr}${systemI18n ? ` data-sw-i18n="${escapeAttr(systemI18n)}"` : ''}>\n` +
    `<head>\n` +
    `<meta charset="utf-8" />\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1" />\n` +
    // Self-hosted font preloads, high in <head> so the fetch races the render-blocking CSS. `crossorigin`
    // is REQUIRED even same-origin (fonts fetch in CORS mode) — without it the browser double-fetches.
    // `fontPreloadLinks` is already [] under rawFidelity (computed above), so this is inert for replicas.
    fontPreloadLinks
      .map((f) => `<link rel="preload" as="font" type="${escapeAttr(f.type)}" href="${escapeAttr(f.href)}" crossorigin />\n`)
      .join('') +
    // Consent-derived CSP for static-export parity (so a strict external host allows the consented
    // third-party origins); platform-local serving ALSO sets it as a response header. Omitted when no
    // consent integrations are configured, so a consent-off site is byte-identical.
    // The site's content policy travels with the document as an INERT `name="sw-csp"` meta — browsers
    // ignore it; only a PLATFORM-HOSTED origin promotes it to a real `content-security-policy` RESPONSE
    // HEADER (siteCspHeaderFromHtml), where the platform actually has something to protect: many tenants
    // on one parent domain, next to the editor origin.
    // It used to be an ENFORCING `http-equiv` meta, which meant a strict `default-src 'self'` shipped
    // inside every EXPORTED site too. On a customer's own server that protects nobody the platform is
    // responsible for, while `font-src 'self'` / `connect-src 'self'` / `frame-src 'self'` silently break
    // ordinary things they'd expect to work — web fonts, an analytics beacon, an embedded map — and they
    // cannot remove it without editing every built file. (It never bought much anyway: `script-src`
    // carries `'unsafe-inline'` so the owner's own JS runs, so inline-script injection was not blocked.)
    // Same reasoning applies to the signed draft preview, which is already isolated by `sandbox
    // allow-scripts` — an opaque origin, which is what actually keeps author content away from the editor
    // session; the origin allow-list added nothing there but false failures.
    (metaCsp ? `<meta name="sw-csp" content="${escapeAttr(metaCsp)}" />\n` : '') +
    // No-flash color-scheme init FIRST (sync, pre-paint): re-applies a returning visitor's stored
    // scheme before the document renders. External (publish) or inlined (sandboxed preview).
    // RAW-HTML pages omit ALL platform JS (this theme init + the component runtimes below).
    (rawFidelity ? '' : (headScripts ?? []).map((src) => `<script src="${escapeAttr(src)}"></script>\n`).join('')) +
    (rawFidelity
      ? ''
      : (headInlineScripts ?? []).map((js) => `<script>${neutralizeInlineScript(js)}</script>\n`).join('')) +
    `<title>${escapeHtml(title)}</title>\n` +
    `${meta}\n` +
    (jsonLd ? `${jsonLd}\n` : '') +
    (head ? `${head}\n` : '') +
    // RAW-FIDELITY replicas omit the platform's own base CSS so it can't fight the imported stylesheet.
    // Neutralize any `</style` in the (platform + owner-set critical) CSS too — defense-in-depth symmetry
    // with `inlineStyles` below, now that these also pass through the CSS minify transform.
    (rawFidelity ? '' : `<style>${mc(css).replace(/<\/(style)/gi, '<\\/$1')}</style>\n`) +
    // Neutralize any `</style` so inlined CSS can't break out of the <style> element
    // (defense-in-depth; mirrors the inlineScripts guard below). Minify BEFORE the neutralize so the
    // escaped `<\/style` sentinel is never fed to the CSS parser.
    (inlineStyles ?? []).map((style) => `<style>${mc(style).replace(/<\/(style)/gi, '<\\/$1')}</style>\n`).join('') +
    // AUTHOR criticalCss comes AFTER the platform's component/effect sheets, so an author rule WINS a
    // specificity TIE with them. It used to sit before, and the component sheets are written with
    // attribute selectors of exactly the weight an author naturally writes — so ties were common and the
    // platform silently won every one. The author's rule was present in the served CSS and simply never
    // applied, with nothing reporting it: one clone lost `gap`, `flex-wrap`, `display`, `background`,
    // `padding` AND `border-radius` on a single tabs component that way, surfacing as three separate
    // user-visible defects. The only workaround was `!important` on every property the component also
    // sets — which the design guide tells authors not to reach for.
    // NOT done with @layer: the platform base sheet ships UNLAYERED rules (.btn, img/video, iframe, form
    // invalid states), so layering just the component sheets would make all of those start beating
    // component CSS — a far larger behaviour change than the one being fixed.
    // Tailwind's utility sheet still loads AFTER this, so a utility class still beats criticalCss (the
    // normal Tailwind mental model) — only the platform-vs-author tie flips. That holds for BOTH forms
    // the sheet takes: the linked `stylesheets` (publish + whole-site draft preview) and the inlined
    // `utilityCss` (the sandboxed preview documents). They are alternatives — no surface passes both.
    (criticalCss ? `<style>${mc(criticalCss).replace(/<\/(style)/gi, '<\\/$1')}</style>\n` : '') +
    // RAW-FIDELITY replicas also skip the platform's compiled utility sheet (styles.css) — its Tailwind
    // utilities collide with the imported site's same-named classes (e.g. `.w-100` = 100 spacing units
    // here vs. the site's `width:100%`), which would clobber the imported layout. Gated identically in
    // both forms, so an inlining surface can't smuggle utilities into a replica the linking one omits.
    (rawFidelity || !utilityCss
      ? ''
      : `<style>${mc(utilityCss).replace(/<\/(style)/gi, '<\\/$1')}</style>\n`) +
    (rawFidelity ? [] : (stylesheets ?? []))
      .map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}" />\n`)
      .join('') +
    // Heading/body fonts LAST so they win over Tailwind preflight's element resets (utility
    // classes still override per-element). Applies in code-first + block-tree, preview + publish.
    // No `</style` neutralization needed (unlike inlineStyles): the output is built only from
    // hardcoded stacks + schema-validated weights + a regex-checked (no `<`) family name + the
    // app-controlled fontUrl (no `<`). @font-face urls point at LOCAL self-hosted woff2.
    (rawFidelity ? '' : `<style>${mc(typographyCss(brand?.typography, fontAssets, { fontUrl }))}</style>\n`) +
    `</head>\n` +
    // Skeleton landmarks: the platform OWNS the semantic element + unique id for each slot and the
    // page body, so a slot/page author writes neutral HTML (the validator rejects <nav>/<main>/
    // <footer>/<aside> in their content — those landmarks are declared HERE, once). Order:
    // TOP_NAV, MOBILE_NAV, [<main> page body], SIDEBAR_L, SIDEBAR_R, FOOTER, BOTTOM, then the raw
    // `website.scripts` slot (3rd-party widgets) before the platform's own component <script> tags.
    // A slot wrapper is emitted only when that slot has content; <main id="page-content"> is ALWAYS
    // present (every page has a body).
    `<body${bodyClass ? ` class="${escapeAttr(bodyClass)}"` : ''}>` +
    // PRELOADER overlay first (covers first paint + navigation); the <noscript> rule hides it when
    // scripting is off so a no-JS visitor is never trapped behind a never-cleared overlay.
    (preloader ? `${preloader}<noscript><style>[data-sw-preloader]{display:none!important}</style></noscript>` : '') +
    slotLandmark('nav', 'main-nav', mainNav) +
    `<main id="page-content">${body}</main>` +
    slotLandmark('aside', 'sidebar-left', sidebarLeft) +
    slotLandmark('aside', 'sidebar-right', sidebarRight) +
    slotLandmark('footer', 'footer', footer) +
    slotLandmark('div', 'bottom', bottom) +
    `${backToTop ?? ''}` +
    // CONSENT MANAGER mount — auto-injected at body-end when consent is enabled (position:fixed; order N/A).
    `${consentMount ?? ''}` +
    `${customScripts ?? ''}` +
    // RAW-HTML pages omit the platform component runtimes (the page brings its own scripts).
    (rawFidelity ? [] : (scripts ?? []))
      .map((src) => `<script defer src="${escapeAttr(src)}"></script>`)
      .join('') +
    // BEFORE the runtimes: both the form runtime and the cart call `window.__swf` to build their
    // submission URL, so the resolver has to be defined by the time they run.
    formApiScript(formApi) +
    (statsTag ?? '') +
    (inlineScripts ?? [])
      // Neutralize any `</script` so trusted bundled JS can't close the tag early.
      .map((js) => `<script>${neutralizeInlineScript(js)}</script>`)
      .join('') +
    `</body>\n` +
    `</html>`
  );
}

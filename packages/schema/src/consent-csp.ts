import { CAPTCHA_HOSTS, CAPTCHA_PROVIDERS } from './captcha.js';
// CONSENT MANAGER — third-party gating support: the curated CSP origin bundles per preset, the runtime
// descriptors the auto-injected consent mount bakes into the config, and the per-site CSP builders consumed by
// BOTH the serve-time response header (apps/api app.ts /sites/:slug/*) and the build-time <meta> (build.ts).
//
// SECURITY MODEL (the invariants a reviewer checks): CSP allowlists ORIGINS, never URLs. We add only
// SPECIFIC https origins — NEVER 'unsafe-inline' / 'unsafe-eval' / '*'. The bundles are curated + versioned
// in-repo (an owner picks a preset, never types a URL); a `custom` integration contributes only its own
// https `src` host (+ schema-validated bare-hostname `origins`). The widening is PER-SITE and OPT-IN: a
// site with no integrations gets no widened CSP (it keeps the strict `default-src 'self'` default).

import type { Consent, ConsentIntegration, ConsentIntegrationPreset } from './website.js';
import { CONSENT_CATEGORY_VALUES, COOKIELESS_PRESETS, SELF_HOSTABLE_PRESETS, analyticsBase } from './website.js';

type ConsentCategory = (typeof CONSENT_CATEGORY_VALUES)[number];

/** The category an auto-gated author `<iframe>` falls into when it carries no explicit marker / site default. */
export const DEFAULT_EMBED_CATEGORY: ConsentCategory = 'functional';

/** The CSP directives a preset/integration can contribute to (bare hostnames; https:// is prepended later). */
export interface CspOrigins {
  script: string[];
  frame: string[];
  connect: string[];
  img: string[];
  style: string[];
  font: string[];
  media: string[];
}

const EMPTY: CspOrigins = { script: [], frame: [], connect: [], img: [], style: [], font: [], media: [] };

/** `website.cspOrigins` — the author's own extra origins, per directive (all optional). */
export type SiteCspOrigins = Partial<Record<keyof CspOrigins, readonly string[]>>;

/**
 * Curated, versioned origin bundles per preset. Maintained in-repo — the owner picks a preset and never
 * types a URL. Bare hostnames (a single leading `*.` wildcard allowed); the builders prepend `https://`.
 */
// Google's CSP guide now lists `*.google.com` for GA4 collection; the older list (`*.analytics.google.com`) still
// circulates in copied configs, so both shapes are covered. Only `www.google.com` is added, where GA4's own calls
// go: a wildcard over every Google host (Apps Script, Forms, Sites) would be a ready exfiltration channel.
const GOOGLE_CONNECT = ['www.google-analytics.com', '*.analytics.google.com', '*.google-analytics.com', 'www.googletagmanager.com', 'www.google.com'];
const bundle = (o: Partial<CspOrigins>): CspOrigins => ({ ...EMPTY, ...o });
export const CONSENT_PRESET_ORIGINS: Readonly<Partial<Record<ConsentIntegrationPreset, CspOrigins>>> = {
  ga4: bundle({ script: ['www.googletagmanager.com'], connect: GOOGLE_CONNECT, img: ['www.google-analytics.com', '*.google-analytics.com', 'www.googletagmanager.com'] }),
  gtm: bundle({ script: ['www.googletagmanager.com'], connect: GOOGLE_CONNECT, img: ['www.googletagmanager.com', 'www.google-analytics.com', '*.google-analytics.com'] }),
  // The cloud defaults; a self-hosted `host` replaces them (see presetOrigins).
  plausible: bundle({ script: ['plausible.io'], connect: ['plausible.io'] }),
  // Umami Cloud's script now posts to gateway.umami.is (cloud changelog, June 2026).
  umami: bundle({ script: ['cloud.umami.is'], connect: ['gateway.umami.is', 'cloud.umami.is'] }),
  // Pageviews go out as an image beacon, events by sendBeacon.
  fathom: bundle({ script: ['cdn.usefathom.com'], connect: ['cdn.usefathom.com'], img: ['cdn.usefathom.com'] }),
  simpleanalytics: bundle({ script: ['scripts.simpleanalyticscdn.com'], connect: ['queue.simpleanalyticscdn.com'], img: ['queue.simpleanalyticscdn.com'] }),
};

/**
 * Matomo Cloud: `https://<name>.matomo.cloud` serves its script from cdn.matomo.cloud/<name>.matomo.cloud/. That
 * CDN is shared by every Matomo Cloud tenant, so allowing it allows all of them: the price of the vendor's setup.
 */
const MATOMO_CLOUD_RE = /^[a-z0-9-]+\.matomo\.cloud$/i;

/** The self-hosted instance an integration points at (preset allowing it, valid base), as a parsed URL. */
const ownInstance = (i: ConsentIntegration, preset: ConsentIntegrationPreset): URL | null => {
  const base = SELF_HOSTABLE_PRESETS.includes(preset) ? analyticsBase(i.host) : null;
  return base ? new URL(base) : null;
};

/** The CSP hosts one integration preset needs: its curated bundle, or the owner's own instance. */
function presetOrigins(i: ConsentIntegration, preset: ConsentIntegrationPreset): CspOrigins {
  const own = ownInstance(i, preset)?.host ?? null;
  if (preset === 'matomo') {
    if (!own) return EMPTY;
    // Matomo sends by sendBeacon, then XHR, then an image GET — all to the tracker host.
    return bundle({ script: [MATOMO_CLOUD_RE.test(own) ? 'cdn.matomo.cloud' : own], connect: [own], img: [own] });
  }
  const cloud = CONSENT_PRESET_ORIGINS[preset] ?? EMPTY;
  // An owner who types the vendor's own cloud address still needs the whole cloud bundle (Umami posts to its gateway).
  if (own && !cloud.script.includes(own)) return bundle({ script: [own], connect: [own] });
  return cloud;
}

/** True when an integration loads on every page without waiting for consent (a cookieless preset, opted in). */
export function loadsWithoutConsent(i: ConsentIntegration): boolean {
  return i.requireConsent === false && COOKIELESS_PRESETS.includes(i.preset ?? 'custom');
}

// ─────────────────────────────────────────────────────────────────────────────
// AUTHOR-CONTENT GATING — any cross-origin author `<iframe>` (an embed: YouTube/Vimeo/Maps/Calendly/…) is
// held click-to-load when the manager is enabled, and a `<script type="text/plain" data-sw-consent="cat">`
// is activated on consent. The publisher derives the per-page CSP from the origins these reference: every
// cross-origin iframe → `frame-src`, every gated script → `script-src`+`connect-src`. (Replaces the curated
// embed-provider list — origin-agnostic, so any provider works without an in-repo allow-list entry.)
//
// The HTML this scans/rewrites is POST-render + POST-sanitize (well-formed, attribute values escaped), so a
// `<iframe\b[^>]*>` match is safe — an escaped `&gt;` carries no raw `>`. Origins are re-validated as bare
// hostnames before they enter a CSP directive (defence-in-depth, identical to the `custom` integration host).

// Quote-AWARE tag matchers: an attribute value in quotes may itself contain a `>` (e.g. a Maps URL), so a
// naive `[^>]*` would truncate the tag and let an iframe slip past the gate. Each alternative starts with a
// distinct char (`"`, `'`, or other) so there is no backtracking ambiguity (no ReDoS).
const IFRAME_TAG_RE = /<iframe\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
const SCRIPT_OPEN_TAG_RE = /<script\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
// A cross-origin author `<video>`/`<audio>` — either a direct `src` on the media element or a `src` on a
// nested `<source>` child → media-src (a promo clip / podcast served from a CDN). Same quote-aware matcher
// (an attribute value may contain a `>`), same distinct-first-char alternatives (no ReDoS).
const MEDIA_TAG_RE = /<(?:video|audio|source)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;

/** Read an attribute's value from a tag's inner-attribute string (double-quoted, single-quoted, OR unquoted). */
function attrValue(attrs: string, name: string): string | undefined {
  // eslint-disable-next-line security/detect-non-literal-regexp -- `name` is a fixed internal attribute literal (src / data-sw-consent[-src] — `[a-z-]` only, no regex metacharacters), never user input.
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : undefined;
}

/** True when the tag carries a bare/boolean marker attribute (e.g. `data-sw-consent-skip`). */
function hasFlag(attrs: string, name: string): boolean {
  // eslint-disable-next-line security/detect-non-literal-regexp -- `name` is a fixed internal attribute literal (see attrValue), never user input.
  return new RegExp(`(?:^|\\s)${name}(?=[\\s=>/]|$)`, 'i').test(attrs);
}

/**
 * The external https host an author URL points at, or null for a same-origin/relative URL, a non-https
 * scheme, or a host that isn't a clean bare hostname. Protocol-relative `//host/…` is treated as https.
 */
function externalHttpsHost(src: string | null | undefined): string | null {
  if (!src) return null;
  let u: URL;
  try {
    u = new URL(src, 'https://__sw_local__/'); // relative URLs resolve to the dummy host → skipped below
  } catch {
    return null;
  }
  if (u.hostname === '__sw_local__' || u.protocol !== 'https:') return null;
  return HOST_TOKEN_RE.test(u.host) ? u.host : null;
}

/**
 * Embed hosts that REDIRECT the frame to a different host before anything renders. CSP checks every hop
 * of a frame navigation against frame-src, so allowing only the host the author wrote lets the first
 * request through and blocks the frame at the redirect — an empty box where the map should be, with the
 * violation reported only in the visitor's console.
 *
 * Hit by an agent building a client site: `https://maps.google.com/maps?…&output=embed` (the older,
 * still widely copied embed form) answers with a redirect to `https://www.google.com/maps?…`. Every
 * `maps.google.<tld>` does the same to its `www.google.<tld>`, and the bare `google.<tld>` apex to `www.`.
 *
 * Curated and anchored on the WHOLE host: only these exact shapes add a host, and the added host is the
 * same registrable domain the author already allowed, so nothing here can widen the policy to a third
 * party. A look-alike (`maps.google.com.evil.test`) matches nothing. The grant is the whole www.google.*
 * host — CSP matches a redirect hop by host only (its path is ignored), so it cannot be narrowed to /maps.
 * It also applies to ANY iframe on maps.google.<tld> or google.<tld>, not only a /maps path: the scan
 * keys on the host, so a non-maps Google iframe on those hosts gets www.google.<tld> allowed as well.
 */
const EMBED_REDIRECT_HOSTS: ReadonlyArray<{ from: RegExp; to: (m: RegExpExecArray) => string }> = [
  // maps.google.com / maps.google.de / maps.google.co.uk → www.google.<same tld>
  // eslint-disable-next-line security/detect-unsafe-regex -- linear: one optional fixed-width group, anchored, on a hostname
  { from: /^maps\.google\.((?:com?\.)?[a-z]{2,3})$/i, to: (m) => `www.google.${m[1]!.toLowerCase()}` },
  // google.com/maps/embed → www.google.com/maps/embed
  // eslint-disable-next-line security/detect-unsafe-regex -- linear: one optional fixed-width group, anchored, on a hostname
  { from: /^google\.((?:com?\.)?[a-z]{2,3})$/i, to: (m) => `www.google.${m[1]!.toLowerCase()}` },
];

/** The host(s) a frame pointed at `host` will actually be served from: itself, plus any redirect target. */
function frameHosts(host: string): string[] {
  const out = [host];
  for (const r of EMBED_REDIRECT_HOSTS) {
    const m = r.from.exec(host);
    if (m) out.push(r.to(m));
  }
  return out;
}

/** The explicit per-iframe override category from a `data-sw-consent="<category>"` marker (raw HTML only). */
function markerCategory(attrs: string): ConsentCategory | null {
  const v = attrValue(attrs, 'data-sw-consent');
  return v && (CONSENT_CATEGORY_VALUES as readonly string[]).includes(v) ? (v as ConsentCategory) : null;
}

/**
 * CSP origins an author HTML body contributes: each cross-origin `<iframe>` (gated or not) → `frame-src`;
 * each cross-origin `<video>`/`<audio>`/`<source>` → `media-src`; each gated `<script type="text/plain"
 * data-sw-consent …>` with an https `src` → `script-src`+`connect-src`. Reads un-gated `src`, the
 * already-gated `data-sw-consent-src`, AND the lazyload runtime's deferred `data-src` (which becomes the
 * live `src` on scroll-in — without it here, a lazy iframe/video renders then gets CSP-blocked at reveal).
 */
export function authorContentCspOrigins(html: string | null | undefined): Pick<CspOrigins, 'frame' | 'script' | 'connect' | 'media'> {
  const frame = new Set<string>();
  const script = new Set<string>();
  const connect = new Set<string>();
  const media = new Set<string>();
  if (typeof html === 'string' && html.length > 0) {
    // Each attribute is evaluated INDEPENDENTLY (no ?? fallback): a lazy iframe commonly carries BOTH a
    // same-origin/about:blank placeholder `src` AND the real external `data-src` — precedence on `src`
    // would silently drop the data-src host from the CSP (blocked at reveal).
    for (const m of html.matchAll(IFRAME_TAG_RE)) {
      const attrs = m[1] ?? '';
      for (const v of [attrValue(attrs, 'src'), attrValue(attrs, 'data-sw-consent-src'), attrValue(attrs, 'data-src')]) {
        const h = externalHttpsHost(v);
        // …plus the host the embed REDIRECTS to, or the frame is blocked at the hop (EMBED_REDIRECT_HOSTS).
        if (h) for (const fh of frameHosts(h)) frame.add(fh);
      }
    }
    for (const m of html.matchAll(MEDIA_TAG_RE)) {
      const attrs = m[1] ?? '';
      for (const v of [attrValue(attrs, 'src'), attrValue(attrs, 'data-src')]) {
        const h = externalHttpsHost(v);
        if (h) media.add(h);
      }
    }
    for (const m of html.matchAll(SCRIPT_OPEN_TAG_RE)) {
      const attrs = m[1] ?? '';
      if (!/type\s*=\s*("text\/plain"|'text\/plain')/i.test(attrs) || !hasFlag(attrs, 'data-sw-consent')) continue;
      const h = externalHttpsHost(attrValue(attrs, 'src'));
      if (h) {
        script.add(h);
        connect.add(h);
      }
    }
  }
  return { frame: [...frame], script: [...script], connect: [...connect], media: [...media] };
}

/**
 * The widgets whose runtime calls the platform's API from a published page:
 * - a platform-routed form (`data-sw-routed`) posts its submission;
 * - the cart (`data-sw-cart`) posts an order form or starts a checkout;
 * - the thank-you panel (`data-sw-order-status`) reads the payment's status;
 * - the booking widget (`data-sw-booking`) lists times and books, and a booking's own page
 *   (`data-sw-booking-status`) reads the booking and cancels it.
 *
 * ★ The cart and the thank-you panel were missing, so on a hosted site with an absolute API address the
 * browser blocked every checkout and every status read before it left — unless the page happened to carry
 * a form too, or statistics were on (the collector widens the same host). Nothing reached a log.
 *
 * A new widget that calls the API from a published page belongs on this list.
 */
const PLATFORM_API_MARKER_RE = /\sdata-sw-(?:routed|cart|order-status|booking|booking-status|feed-id)[\s=>]/i;

/** A social feed that refreshes from the platform: its videos play from there too (`media-src`). */
const FEED_MARKER_RE = /\sdata-sw-feed-id[\s=>]/i;

/**
 * CSP origins the PLATFORM ITSELF injects into a published page — the sibling of
 * {@link authorContentCspOrigins}, which only ever sees what the AUTHOR wrote.
 *
 * This exists because the publisher was contradicting itself. It bakes an ABSOLUTE submission endpoint
 * into every platform-routed form (`data-sw-endpoint="https://<platform>/f/<project>/<form>"`, absolute
 * whenever a public base URL is configured) while emitting `connect-src 'self'` — and a published site is
 * served from `<slug>.<sitesDomain>`, a DIFFERENT origin from the platform. So the browser blocked the
 * submit before it left, with no request to log and no submission to store: forms "failed to send" while
 * SMTP, CORS, the endpoint and every form definition were all correct. Measured on a real instance: 66
 * forms across every published project, none of which could ever submit.
 *
 * The same page also loads `js.hcaptcha.com` from the form runtime when a form opts into a captcha, which
 * the identical `script-src 'self' 'unsafe-inline'` blocked — so a captcha form could not even render.
 *
 * SCOPED, never blanket: an origin is added only when THIS page actually carries the thing that needs it,
 * so a page with no form widens nothing. Nothing here is author-controlled — `formEndpointBase` comes from
 * the instance's own configuration — so it cannot be used to smuggle an origin into the policy.
 */
export function platformInjectedCspOrigins(
  html: string | null | undefined,
  formEndpointBase: string | null | undefined,
): Pick<CspOrigins, 'script' | 'frame' | 'connect' | 'style' | 'media'> {
  const media = new Set<string>();
  const script = new Set<string>();
  const frame = new Set<string>();
  const connect = new Set<string>();
  const style = new Set<string>();
  if (typeof html !== 'string' || html.length === 0) return { script: [], frame: [], connect: [], style: [], media: [] };

  // The platform's API, when the publisher made its address ABSOLUTE. A root-relative one is same-origin
  // and already covered by 'self'; only the cross-origin call needs widening.
  // Keyed on the markers of the widgets that call it, not on an endpoint attribute: the endpoint must not
  // stay a plain, harvestable URL in the markup, and the policy must not have to change when it moves.
  const base = (formEndpointBase ?? '').trim();
  if (base && PLATFORM_API_MARKER_RE.test(html)) {
    let host: string | null;
    try {
      const u = new URL(base);
      host = u.protocol === 'https:' && HOST_TOKEN_RE.test(u.host) ? u.host : null;
    } catch {
      host = null;
    }
    if (host) {
      connect.add(host);
      if (FEED_MARKER_RE.test(html)) media.add(host);
    }
  }

  // CAPTCHA, whichever provider this project configured. The runtime injects the provider's script the
  // moment a captcha-bearing form is present; the widget then frames and calls its own hosts, and styles
  // itself — so all four directives, or it half-loads.
  //
  // Keyed on the explicit `data-sw-captcha="<provider>"` marker rather than on a widget class, because
  // reCAPTCHA v3 has NO widget to detect: it is a script that runs on submit. A class-based check would
  // have silently omitted the origins for exactly the provider whose failure is hardest to see.
  // The cart names it `data-captcha-provider` on its mount, for the checkout form it builds at runtime.
  for (const provider of CAPTCHA_PROVIDERS) {
    if (!new RegExp(`data-(?:sw-captcha|captcha-provider)\\s*=\\s*["']${provider}["']`, 'i').test(html)) continue;
    for (const h of CAPTCHA_HOSTS[provider]) {
      script.add(h);
      frame.add(h);
      connect.add(h);
      style.add(h);
    }
  }
  return { script: [...script], frame: [...frame], connect: [...connect], style: [...style], media: [...media] };
}

/**
 * Neutralize cross-origin author `<iframe>`s so they don't load until consent: move `src` → a held
 * `data-sw-consent-src`, and read the INPUT category override (`data-sw-consent="x"`, else `defaultCategory`)
 * to stamp the OUTPUT as `data-sw-consent-cat` — the input `data-sw-consent` marker is REMOVED (see below).
 * A LAZY iframe (`data-src`, the lazyload runtime's deferred URL) is gated the same way — the lazyload
 * runtime would otherwise set its `src` on scroll-in with no consent check, silently bypassing the gate.
 * Same-origin/relative iframes, an explicit `data-sw-consent-skip` opt-out, and already-gated iframes pass
 * through untouched. Caller invokes this ONLY when the consent manager is enabled (consent off → iframes load
 * normally, their origin still allow-listed via {@link authorContentCspOrigins}). Idempotent.
 */
export function gateAuthorIframes(html: string, opts: { defaultCategory?: ConsentCategory } = {}): string {
  if (typeof html !== 'string' || !/<iframe\b/i.test(html)) return html;
  const def = opts.defaultCategory ?? DEFAULT_EMBED_CATEGORY;
  return html.replace(IFRAME_TAG_RE, (full, attrs: string) => {
    if (hasFlag(attrs, 'data-sw-consent-skip') || hasFlag(attrs, 'data-sw-consent-src')) return full; // opt-out / already gated
    // An external LAZY target wins over `src`: a lazy iframe commonly pairs the real external
    // `data-src` with a same-origin/about:blank placeholder `src` — precedence on `src` would leave
    // that combination completely ungated (the lazyload runtime then sets the src with no consent).
    const direct = attrValue(attrs, 'src');
    const lazy = attrValue(attrs, 'data-src');
    const src = lazy && externalHttpsHost(lazy) ? lazy : direct;
    if (!src || !externalHttpsHost(src)) return full; // same-origin / relative / non-https → leave as-is
    const cat = markerCategory(attrs) ?? def;
    // Strip `src` (and a lazy `data-src`) AND the author's `data-sw-consent` marker (valued `="<cat>"` OR
    // the rare value-less boolean form). The category is preserved in `data-sw-consent-cat` below; leaving
    // ANY `data-sw-consent` on the held iframe would violate the runtime invariant "data-sw-consent appears
    // only on the mount" — the mount's own selectors (`[data-sw-consent][data-sw-enhanced]`,
    // `querySelectorAll('[data-sw-consent]')`) would then match the iframe and style it as a fixed
    // full-screen banner. The `-skip`/`-cat`/`-src`/`-note` variants (a `-` follows `data-sw-consent`, so
    // neither pattern can match the prefix boundary) are untouched.
    const stripped = attrs
      .replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
      .replace(/\s+data-src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
      .replace(/\s+data-sw-consent\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
      .replace(/\s+data-sw-consent(?=[\s/>]|$)/i, '');
    // `src` may be SINGLE-quoted or unquoted (raw `website.head`/import HTML isn't attribute-escaped), so it can
    // carry a `"`. Re-embedding it in a DOUBLE-quoted attribute requires escaping `"` → `&quot;` (the only
    // breakout char here) so it can't open a new attribute (e.g. onload=/style=). NOT escaping `&` — that would
    // double-encode an already-escaped `&amp;` from rendered rich content and corrupt the URL.
    return `<iframe${stripped} data-sw-consent-src="${src.replace(/"/g, '&quot;')}" data-sw-consent-cat="${cat}">`;
  });
}

/** How the runtime loads one integration: a self-origin bootstrap (ga4/gtm) + an external `src`, or a plain script. */
export interface ConsentIntegrationRuntime {
  /** Stable id (de-dupe key + the data attribute on the injected <script>). */
  id: string;
  /** The gating category. */
  cat: 'functional' | 'analytics' | 'marketing';
  /**
   * ga4 (gtag) | gtm (Tag Manager) | plausible (the per-site script, started by plausible.init()) | matomo (the
   * `_paq` queue) | script (a plain external <script src>, plus any vendor `attrs`).
   */
  kind: 'ga4' | 'gtm' | 'plausible' | 'matomo' | 'script';
  /** The external script URL to inject (always https; for ga4/gtm it's the gtag/gtm loader). */
  src: string;
  /** ga4/gtm measurement/container id, or Matomo's site id (for the self-origin bootstrap consent.js runs). */
  mid?: string;
  /** Load async (default true). */
  async: boolean;
  /** The data-* attributes the vendor's script reads (data-domain, data-website-id, data-site, data-hostname). */
  attrs?: Record<string, string>;
  /** Matomo: the tracker endpoint (`…/matomo.php`). */
  track?: string;
  /** Loads without waiting for consent (a cookieless preset with `requireConsent: false`). */
  free?: true;
  /** Matomo loading without consent: switch its cookies off (`disableCookies`). */
  nocookie?: true;
  /** An analytics PRESET (anything but `custom`): the preview never runs it, whatever category it is filed under. */
  ana?: true;
}

/** A bare hostname with an optional port — no ';'/space/',' (those would break out of a CSP directive). */
const HOST_TOKEN_RE = /^[a-z0-9.-]+(:\d+)?$/i;
/** A bare hostname OR a single leading `*.` wildcard (the shape `origins`/`frameOrigins` allow) — no CSP separators. */
const CSP_HOST_TOKEN_RE = /^(?:\*\.)?[a-z0-9.-]+$/i;

const hostOf = (url: string): string | null => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.host : null;
  } catch {
    return null;
  }
};

const enc = encodeURIComponent;

/** The runtime descriptor the consent mount bakes into the config for one integration. */
export function integrationRuntimeInfo(i: ConsentIntegration): ConsentIntegrationRuntime | null {
  const preset = i.preset ?? 'custom';
  const base = { id: i.id, cat: i.category, ...(loadsWithoutConsent(i) ? { free: true as const } : {}), ...(preset !== 'custom' ? { ana: true as const } : {}) };
  const own = ownInstance(i, preset)?.href ?? null;
  const sid = i.siteId ?? '';
  switch (preset) {
    case 'ga4':
      return i.measurementId ? { ...base, kind: 'ga4', mid: i.measurementId, src: `https://www.googletagmanager.com/gtag/js?id=${enc(i.measurementId)}`, async: true } : null;
    case 'gtm':
      return i.measurementId ? { ...base, kind: 'gtm', mid: i.measurementId, src: `https://www.googletagmanager.com/gtm.js?id=${enc(i.measurementId)}`, async: true } : null;
    case 'plausible':
      if (/^pa-[A-Za-z0-9_-]+$/.test(sid)) return { ...base, kind: 'plausible', src: `${own ?? 'https://plausible.io/'}js/${sid}.js`, async: true };
      return sid ? { ...base, kind: 'script', src: `${own ?? 'https://plausible.io/'}js/script.js`, async: true, attrs: { 'data-domain': sid } } : null;
    case 'umami':
      return sid ? { ...base, kind: 'script', src: `${own ?? 'https://cloud.umami.is/'}script.js`, async: true, attrs: { 'data-website-id': sid } } : null;
    case 'matomo': {
      if (!own || !/^[1-9][0-9]*$/.test(sid)) return null;
      const host = new URL(own).host;
      // Matomo Cloud lives at the root of its own host, whatever path the owner typed.
      const cloud = MATOMO_CLOUD_RE.test(host);
      const src = cloud ? `https://cdn.matomo.cloud/${host}/matomo.js` : `${own}matomo.js`;
      const track = cloud ? `https://${host}/matomo.php` : `${own}matomo.php`;
      return { ...base, kind: 'matomo', mid: sid, src, track, async: true, ...(base.free ? { nocookie: true as const } : {}) };
    }
    case 'fathom':
      return sid ? { ...base, kind: 'script', src: 'https://cdn.usefathom.com/script.js', async: true, attrs: { 'data-site': sid } } : null;
    case 'simpleanalytics':
      return { ...base, kind: 'script', src: 'https://scripts.simpleanalyticscdn.com/latest.js', async: true, ...(sid ? { attrs: { 'data-hostname': sid } } : {}) };
    case 'custom':
      return i.src && hostOf(i.src) ? { ...base, kind: 'script', src: i.src, async: i.async !== false } : null;
  }
  return null; // an invalid integration contributes nothing (defence-in-depth over the schema)
}

/**
 * The integrations a page's runtime loads: all valid ones while the consent manager is on (each still waits for
 * its category unless it is `free`), and only the ones that load WITHOUT consent while it is off.
 */
export function consentRuntimeIntegrations(consent: Consent | undefined): ConsentIntegrationRuntime[] {
  const on = consent?.enabled === true;
  return (consent?.integrations ?? [])
    .filter((i) => on || loadsWithoutConsent(i))
    .map(integrationRuntimeInfo)
    .filter((x): x is ConsentIntegrationRuntime => x !== null);
}

/**
 * Aggregate, deduped CSP origins. The REGISTRY integrations (script-src/connect-src, plus a script SDK's
 * own `frameOrigins` for an injected widget iframe) are gated on `consent.enabled`; the `extraOrigins`
 * (an author page's cross-origin iframes → frame-src and gated scripts → script/connect, from
 * {@link authorContentCspOrigins}) are added independently — a held iframe still needs its frame-src origin
 * whether or not the manager is enabled.
 */
export function consentCspOrigins(consent: Consent | undefined, extraOrigins: Partial<CspOrigins> = {}, siteOrigins?: SiteCspOrigins): CspOrigins {
  const acc: Record<keyof CspOrigins, Set<string>> = { script: new Set(), frame: new Set(), connect: new Set(), img: new Set(), style: new Set(), font: new Set(), media: new Set() };
  const mergeBundle = (b: Partial<CspOrigins>): void => (Object.keys(acc) as (keyof CspOrigins)[]).forEach((k) => (b[k] ?? []).forEach((h) => acc[k].add(h)));
  mergeBundle(extraOrigins);
  // `website.cspOrigins` — the author's OWN allow-list, merged unconditionally (NOT gated on the consent
  // manager). Consent integrations describe trackers that must be held until the visitor agrees; a form
  // endpoint or a captcha is neither, and gating the ability to name one behind a site-wide cookie banner
  // is what pushed authors into planting scanner-bait tags instead. Re-validated here (defence in depth
  // over the schema regex) so a bad value from a direct DB write can't break out of the directive.
  if (siteOrigins) {
    (Object.keys(acc) as (keyof CspOrigins)[]).forEach((k) => {
      for (const h of siteOrigins[k] ?? []) if (CSP_HOST_TOKEN_RE.test(h)) acc[k].add(h);
    });
    // A script host is useless without being able to TALK to it — mirror script → connect, exactly as the
    // advanced integration `origins` already do, so `{script:['x.test']}` doesn't silently half-work.
    for (const h of siteOrigins.script ?? []) if (CSP_HOST_TOKEN_RE.test(h)) acc.connect.add(h);
  }
  // While the manager is off only the integrations that load WITHOUT consent can run, so only they widen it.
  for (const i of (consent?.integrations ?? []).filter((x) => consent?.enabled === true || loadsWithoutConsent(x))) {
    const preset = i.preset ?? 'custom';
    if (preset !== 'custom') mergeBundle(presetOrigins(i, preset));
    if (preset === 'custom') {
      const h = i.src ? hostOf(i.src) : null;
      // Re-validate the extracted host as a bare hostname(+optional port) before it enters the CSP — a
      // ';'/space/',' (from a parseable-but-malformed URL like `https://evil.com;`) must never break out
      // of the directive. No injection risk either way (browsers ignore an invalid token), but stay clean.
      if (h && HOST_TOKEN_RE.test(h)) acc.script.add(h);
    }
    // The advanced `origins` cover a script's own fan-out (CDN / websocket) → script-src + connect-src.
    // Re-validate each as a bare/wildcard host before it enters the CSP (defence-in-depth over the schema's
    // CSP_HOST_RE — a bad value from a direct DB write / restored backup can't break out of the directive).
    for (const o of i.origins ?? []) {
      if (!CSP_HOST_TOKEN_RE.test(o)) continue;
      acc.script.add(o);
      acc.connect.add(o);
    }
    // `frameOrigins` cover a script SDK that injects its OWN widget <iframe> (e.g. a chat bubble) → frame-src.
    for (const o of i.frameOrigins ?? []) if (CSP_HOST_TOKEN_RE.test(o)) acc.frame.add(o);
  }
  return {
    script: [...acc.script],
    frame: [...acc.frame],
    connect: [...acc.connect],
    img: [...acc.img],
    style: [...acc.style],
    font: [...acc.font],
    media: [...acc.media],
  };
}

const hasAny = (o: CspOrigins): boolean => (Object.values(o) as string[][]).some((a) => a.length > 0);
const https = (hosts: string[]): string => hosts.map((h) => `https://${h}`).join(' ');

/**
 * The widened response-header CSP for a consent-enabled site WITH integrations, or `undefined` when there
 * is nothing to widen (caller then leaves the strict `default-src 'self'` default in place). Adds ONLY the
 * specific https origins; never 'unsafe-inline'/'unsafe-eval'/'*'. Keeps frame-ancestors 'none'.
 */
export function buildSiteCspHeader(consent: Consent | undefined, extraOrigins: Partial<CspOrigins> = {}, siteOrigins?: SiteCspOrigins): string | undefined {
  const o = consentCspOrigins(consent, extraOrigins, siteOrigins);
  if (!hasAny(o)) return undefined;
  // `script-src` includes `'unsafe-inline'` so the OWNER'S authored JS (inline `<script>` in a page body or
  // website.head/scripts) runs on the sites the user actually ships to — their own server (export), the
  // isolated `<slug>.<sitesDomain>` subdomain, and the sandboxed preview. It is SAFE there: those are
  // isolated origins (the app's session cookie is host-only → never sent to the subdomain; the preview is an
  // opaque sandbox; export is the user's own domain). The cookie-bearing app origin no longer serves the
  // published site (the `/sites/<slug>/` path is retired → redirects to the subdomain), so author JS can
  // never run on it. `'self'` still blocks arbitrary 3rd-party script ORIGINS unless consent-allow-listed.
  const parts = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${o.script.length ? ' ' + https(o.script) : ''}`,
    'img-src \'self\' data: https:',
    `style-src 'self' 'unsafe-inline'${o.style.length ? ' ' + https(o.style) : ''}`,
    `font-src 'self'${o.font.length ? ' ' + https(o.font) : ''}`,
    `connect-src 'self'${o.connect.length ? ' ' + https(o.connect) : ''}`,
  ];
  if (o.frame.length) parts.push(`frame-src 'self' ${https(o.frame)}`); // author embeds (held click-to-load) + SDK widget iframes
  if (o.media.length) parts.push(`media-src 'self' ${https(o.media)}`); // author <video>/<audio> served from a CDN
  parts.push("object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'");
  return parts.join('; ');
}

/**
 * The baked `<meta http-equiv>` CSP for the published HTML (static-export parity on strict external hosts).
 * Same allow-list as the header MINUS frame-ancestors. Shipped in the document as an INERT
 * `<meta name="sw-csp">` (browsers ignore it) and promoted to a real header only on a platform-hosted
 * origin — see siteCspHeaderFromHtml. `undefined` when there is nothing to widen.
 *
 * `extraScriptSrc` appends extra `script-src` source expressions (e.g. `'sha256-…'` hashes) to the directive.
 * Its ONLY caller is the DRAFT whole-site preview build, which injects an inline first-party runtime (the
 * editor↔iframe bridge). That page is served sandboxed (`Content-Security-Policy: sandbox allow-scripts`), and
 * the browser enforces the INTERSECTION of that header with this meta — so a bare `script-src 'self'` here
 * silently blocks the inline runtime (it has no `'unsafe-inline'`). Passing the runtime's own hash keeps the
 * strict publish-parity CSP intact while letting the one audited platform script run. Published builds never
 * pass it (they have no inline script), so the baked publish CSP is byte-identical to before.
 */
export function buildConsentMetaCsp(
  consent: Consent | undefined,
  extraOrigins: Partial<CspOrigins> = {},
  extraScriptSrc: readonly string[] = [],
  siteOrigins?: SiteCspOrigins,
): string | undefined {
  const header = buildSiteCspHeader(consent, extraOrigins, siteOrigins);
  if (!header) return undefined;
  // Defence-in-depth: every source expression must be one CSP token — a `; ` (or space) inside an item
  // would splice a NEW directive on reassembly. Today's only caller passes a `'sha256-<base64>'` literal
  // (alphabet `[A-Za-z0-9+/=]`), so this never fires; it guards a future misuse of this exported helper.
  if (extraScriptSrc.some((s) => /[;\s]/.test(s.replace(/^'|'$/g, '')))) {
    throw new Error(`buildConsentMetaCsp: extraScriptSrc item is not a single CSP token: ${JSON.stringify(extraScriptSrc)}`);
  }
  return header
    .split('; ')
    .filter((d) => !d.startsWith('frame-ancestors'))
    .map((d) => (extraScriptSrc.length && d.split(' ')[0] === 'script-src') ? `${d} ${extraScriptSrc.join(' ')}` : d)
    .join('; ');
}

/**
 * Reconstruct the response-header CSP for a PUBLISHED page from its own baked `<meta http-equiv>` CSP
 * (the meta is the header minus frame-ancestors). The serve path uses this instead of a per-request
 * settings read, so it costs only a string scan AND is guaranteed consistent with the served HTML. Returns
 * `undefined` when the page has no consent meta (the caller then leaves the strict default in place). The
 * meta content was attribute-escaped at render → decode the standard entities back to a raw header value.
 *
 * SECURITY: match ONLY the PLATFORM-baked CSP meta, which renderDocument emits in <head> BEFORE <title>.
 * Author raw-HTML (website.head / website.scripts) is spliced in AFTER <title> — so an attacker-injected
 * `<meta http-equiv=CSP>` there (website.head is an unfiltered content:write sink) is NEVER reflected into
 * the response header. Otherwise a client could re-enable `script-src 'unsafe-inline'` on the cookie-bearing
 * app-origin path form. The injected meta still applies to the DOCUMENT, but the enforced response-header
 * floor derived here does not trust it, so it can only ever TIGHTEN the effective policy, never widen it.
 */
export function siteCspHeaderFromHtml(html: string): string | undefined {
  const titleAt = html.indexOf('<title');
  const head = titleAt === -1 ? html : html.slice(0, titleAt);
  const m = /<meta name="sw-csp" content="([^"]*)"/i.exec(head);
  if (!m || !m[1]) return undefined;
  const decoded = m[1]
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&'); // &amp; LAST so a literal "&amp;" isn't double-decoded
  return `${decoded}; frame-ancestors 'none'`;
}

// A TRACKER PASTED INTO RAW HTML (website.head / website.scripts) runs before any consent and, on platform
// hosting, is blocked by the site's own CSP while working in the sandboxed preview. The editor and the agent
// guidance point owners at the integration registry instead; this names what was pasted. A gated
// `type="text/plain"` script is fine (the runtime releases it on consent), so those are skipped.
// The gated tag must carry `type` as its OWN attribute (not inside data-type) and its body may not run into another
// <script>: a malformed gated tag must never swallow a real tracker after it. The tempered body also keeps the scan
// linear on pathological input.
const GATED_SCRIPT_RE = /<script\b(?=[^>]*\stype\s*=\s*["']?text\/plain)[^>]*>(?:(?!<script\b)[\s\S])*?<\/script>/gi;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
// Signatures of LOADER CODE, not of words: a `gtm-button` class, a "GTM-2024" order number or a data-website-id on
// some other widget must not make an owner think they pasted a tracker.
const TRACKER_SIGNATURES: ReadonlyArray<[string, RegExp]> = [
  ['Google Tag Manager', /googletagmanager\.com\/(gtm\.js|ns\.html)|['"]GTM-[A-Z0-9]+['"]/],
  ['Google Analytics', /googletagmanager\.com\/gtag\/js|google-analytics\.com\/(analytics|ga)\.js|\bgtag\(\s*['"]config['"]|\bga\(\s*['"]create['"]/],
  ['Plausible', /plausible\.io\/js\/|\/js\/pa-[A-Za-z0-9_-]+\.js|\bplausible\.init\(|window\.plausible\s*=|<script\b[^>]*\sdata-domain\s*=/i],
  ['Umami', /cloud\.umami\.is|<script\b[^>]*\sdata-website-id\s*=/i],
  ['Matomo', /\b_paq\.push\(|window\._paq\b|\/(matomo|piwik)\.js\b/i],
  ['Fathom', /cdn\.usefathom\.com/i],
  ['Simple Analytics', /simpleanalyticscdn\.com/i],
];

/** The analytics tool an UNGATED raw-HTML snippet loads ("Google Analytics", "Plausible"…), or null. */
export function analyticsLoaderIn(html: string | undefined | null): string | null {
  if (!html) return null;
  const ungated = html.replace(HTML_COMMENT_RE, '').replace(GATED_SCRIPT_RE, '');
  for (const [name, re] of TRACKER_SIGNATURES) if (re.test(ungated)) return name;
  return null;
}

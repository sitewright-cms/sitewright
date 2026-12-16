// Opt-in light/dark themes for the rendered site (website.enableThemes). When enabled,
// the platform's theme tokens gain a DARK variant; because every layer reads those tokens — DaisyUI
// components + Tailwind utilities (bg-base-100 / text-base-content) via `--color-*`, and base-css +
// the first-party components via `--sw-color-*` — swapping the neutral tokens flips the whole site at
// once. The per-project DEFAULT scheme is server-rendered onto `<html data-sw-theme>` and 'auto'
// follows the OS via prefers-color-scheme, so the default theme has no flash and needs no script.
//
// A visitor can override the default with the `{{sw-theme-toggle}}` helper (this file's THEME_TOGGLE_*
// runtime): it persists the choice in localStorage and re-applies it BEFORE first paint via a tiny
// sync `<head>` script (so a returning visitor's choice doesn't flash). The toggle's sun/moon icon is
// CSS-driven (themeToggleCss), so it reflects the active scheme even with JS off. OKLCH dark-tuned
// brand shades — so a low-contrast brand colour stays legible on dark — are derived in
// {@link themeCss} from the tenant's brand colours (see ./color-oklch).

import { CssColorSchema } from '@sitewright/schema';
import { darkBrandShade, contrastText } from './color-oklch.js';

export type ThemeMode = 'auto' | 'light' | 'dark';

/** A project's brand colour map (`primary`/`secondary`/`accent`/… → CSS colour string). */
export type BrandColorMap = Readonly<Record<string, string>>;

// DaisyUI v5's curated dark-theme NEUTRALS, applied to BOTH token namespaces (--color-* drives
// DaisyUI + utilities; --sw-color-* drives base-css + the first-party components). The tenant's brand
// roles are NOT here: they are dark-tuned per-project from the brand colours by darkBrandDeclarations,
// and only in the `--sw-color-*` namespace (the DaisyUI `--color-*` brand tokens are a static default
// palette, not the tenant brand — that flows only through `--sw-color-*`).
const DARK_TOKENS = [
  '--color-base-100:oklch(25.33% 0.016 252.42)',
  '--color-base-200:oklch(23.26% 0.014 253.1)',
  '--color-base-300:oklch(21.15% 0.012 254.09)',
  '--color-base-content:oklch(97.807% 0.029 256.847)',
  '--sw-color-base-100:oklch(25.33% 0.016 252.42)',
  '--sw-color-base-200:oklch(23.26% 0.014 253.1)',
  '--sw-color-base-300:oklch(21.15% 0.012 254.09)',
  '--sw-color-base-content:oklch(97.807% 0.029 256.847)',
  'color-scheme:dark',
].join(';');

/**
 * The dark-theme CSS for the rendered document — emitted ONLY when themes are enabled. It is
 * emitted UNLAYERED in the inline base <style>, which gives it two cascade advantages so no
 * `!important` is needed: (a) unlayered always beats the compiled utility sheet's layered token
 * declarations (Tailwind's `@layer theme` + DaisyUI's `@layer base`), and (b) at (0,2,0) it beats the
 * unlayered `:root{…}` light tokens from brandToCss (0,1,0) in any source order. Two paths:
 *  - FORCED dark via `:root[data-sw-theme="dark"]` — the server-set default + the future visitor toggle.
 *  - AUTO dark via `prefers-color-scheme` that YIELDS to an explicit `data-sw-theme` (so a pinned
 *    light/dark default, or a toggle choice, always wins over the OS).
 * We use our OWN `data-sw-theme` attribute (not DaisyUI's `data-theme`) to stay fully decoupled from
 * DaisyUI's attribute handling. DaisyUI runs with themes:false so it emits no brand `[data-theme=…]`
 * block anyway — but owning the attribute keeps this independent of that.
 *
 * When the project's `brandColors` are supplied, the dark block ALSO carries dark-tuned brand shades
 * (lifted lightness, preserved hue) + matching `*-content` text tokens, and a light-mode `:root{}`
 * carries the light `*-content` tokens — see {@link darkBrandDeclarations} / {@link lightContentTokensCss}.
 * With no `brandColors`, the output is exactly the neutral-only block (backwards compatible).
 */
export function themeCss(brandColors?: BrandColorMap): string {
  const darkBrand = brandColors ? darkBrandDeclarations(brandColors) : '';
  const dark = darkBrand ? `${DARK_TOKENS};${darkBrand}` : DARK_TOKENS;
  const lightContent = brandColors ? lightContentTokensCss(brandColors) : '';
  return (
    lightContent +
    `:root[data-sw-theme="dark"]{${dark}}\n` +
    `@media (prefers-color-scheme: dark){:root:not([data-sw-theme]){${dark}}}`
  );
}

/** Brand roles we dark-tune (the tenant brand identity colours). */
const TUNED_BRAND_ROLES = ['primary', 'secondary', 'accent'] as const;

/** The text colour the brand sets for a role itself (`primary-content`), if it is a colour. */
function ownContent(colors: BrandColorMap, role: (typeof TUNED_BRAND_ROLES)[number]): string | undefined {
  const own = colors[`${role}-content`];
  return own && CssColorSchema.safeParse(own).success ? own : undefined;
}

/**
 * Dark-tuned brand declarations for the dark token block. For each parseable brand role,
 * {@link darkBrandShade} lifts its OKLCH lightness to the floor so a low-contrast / dark brand colour
 * stays legible on the dark base (hue + chroma preserved, alpha dropped), and pairs it with a
 * text-on-brand `*-content` token. A text colour the brand sets itself is kept where the fill stays as it
 * is; on a LIFTED fill it is derived, because it was chosen for the darker one and could vanish on this.
 * Absent or non-hex roles are skipped, so the untuned light value carries over. Returns a `;`-joined declaration list (no leading/trailing separator) for inlining.
 */
function darkBrandDeclarations(colors: BrandColorMap): string {
  const decls: string[] = [];
  for (const role of TUNED_BRAND_ROLES) {
    // eslint-disable-next-line security/detect-object-injection -- `role` is a fixed TUNED_BRAND_ROLES literal, not user input
    const shade = darkBrandShade(colors[role] ?? '');
    if (!shade) continue; // absent / non-hex → keep the untuned light value
    decls.push(`--sw-color-${role}:${shade.fill}`);
    decls.push(`--sw-color-${role}-content:${(shade.lifted ? undefined : ownContent(colors, role)) ?? shade.content}`);
  }
  return decls.join(';');
}

/**
 * The LIGHT-mode text-on-brand (`--sw-color-*-content`) tokens, derived from each brand colour's
 * lightness. The platform historically hard-coded white labels on brand fills, which is illegible on a
 * light brand colour; deriving `*-content` fixes that. A text colour the brand sets itself
 * (`colors['primary-content']`) is used as it is. It is emitted here too, not left to brandToCss, which drops
 * a value with parentheses (`rgb(…)`) that the stylesheet's `--color-primary-content` keeps. Emitted as an unlayered `:root{…}` when schemes
 * are enabled OR when a site uses custom effect code (which references these tokens) — so non-scheme,
 * non-custom sites stay byte-for-byte unchanged; the dark block overrides these for dark mode. Returns
 * '' when no role parses.
 */
export function lightContentTokensCss(colors: BrandColorMap): string {
  const decls: string[] = [];
  for (const role of TUNED_BRAND_ROLES) {
    // eslint-disable-next-line security/detect-object-injection -- `role` is a fixed TUNED_BRAND_ROLES literal, not user input
    const content = ownContent(colors, role) ?? contrastText(colors[role] ?? '');
    if (content) decls.push(`--sw-color-${role}-content:${content}`);
  }
  return decls.length ? `:root{${decls.join(';')}}\n` : '';
}

/**
 * The `data-sw-theme` attribute (with a leading space) for the `<html>` tag, given the project's
 * default scheme. A forced 'light'/'dark' is pinned server-side; 'auto' (or unset) emits nothing so
 * the prefers-color-scheme media query governs. The value is a fixed enum literal — never user input.
 */
export function themeHtmlAttr(defaultScheme: ThemeMode | undefined): string {
  return defaultScheme === 'light' || defaultScheme === 'dark' ? ` data-sw-theme="${defaultScheme}"` : '';
}

// ─────────────────────────────────────────────────────────────────────────────
// Visitor toggle ({{sw-theme-toggle}}). The helper emits a <button data-sw-theme-toggle> carrying
// both a sun + a moon icon; the marker drives the only-used-ships of the CSS + JS below.

/**
 * Whether an authored string uses the toggle — drives only-used-ships of THEME_TOGGLE_CSS/JS. Matches
 * the single substring `sw-theme-toggle`, which covers the code-first SOURCE helper call
 * (`{{sw-theme-toggle}}`) AND the rendered output (`data-sw-theme-toggle` / `class="sw-theme-toggle"`),
 * so detection works whether the scan sees source (publish) or rendered HTML (preview). A stray text
 * match only over-ships a tiny inert asset. The publish gate ALSO requires themes to be enabled,
 * so a disabled site whose source still contains the helper never ships the runtime.
 */
export function usesThemeToggle(html: string | null | undefined): boolean {
  return typeof html === 'string' && html.includes('sw-theme-toggle');
}

/**
 * The toggle's styles — a round, currentColor icon button + a CSS-DRIVEN icon picker. The picker
 * shows the moon in light and the sun in dark using the SAME two paths as {@link themeCss}
 * (forced `[data-sw-theme]` + an `auto` `prefers-color-scheme` path that yields to an explicit
 * attribute), so the correct icon shows even before — or without — the JS. Shipped only when a toggle
 * is present. Unlayered like the rest of the inline base styles.
 */
export const THEME_TOGGLE_CSS = [
  '.sw-theme-toggle{display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;padding:0;border:0;border-radius:9999px;background:transparent;color:inherit;cursor:pointer;line-height:0;-webkit-tap-highlight-color:transparent;transition:background-color .2s ease,transform .15s ease}',
  '.sw-theme-toggle:hover{background:color-mix(in oklab,currentColor 12%,transparent)}',
  '.sw-theme-toggle:active{transform:scale(.92)}',
  '.sw-theme-toggle:focus-visible{outline:2px solid var(--sw-color-primary,currentColor);outline-offset:2px}',
  '.sw-theme-toggle svg{width:1.25rem;height:1.25rem;display:block}',
  // icon picker — moon by default (light), sun in dark; forced + auto(OS) paths mirror themeCss
  '.sw-theme-toggle .sw-tt-sun{display:none}',
  ':root[data-sw-theme="dark"] .sw-theme-toggle .sw-tt-sun{display:block}',
  ':root[data-sw-theme="dark"] .sw-theme-toggle .sw-tt-moon{display:none}',
  ':root[data-sw-theme="light"] .sw-theme-toggle .sw-tt-sun{display:none}',
  ':root[data-sw-theme="light"] .sw-theme-toggle .sw-tt-moon{display:block}',
  '@media (prefers-color-scheme: dark){:root:not([data-sw-theme]) .sw-theme-toggle .sw-tt-sun{display:block}:root:not([data-sw-theme]) .sw-theme-toggle .sw-tt-moon{display:none}}',
].join('');

/**
 * The toggle runtime — served as a tiny SYNC `<head>` script (no `defer`) so its no-flash step runs
 * before first paint. ES5-style (var/function), served raw and never transpiled (like the other
 * component bundles), and built to be a no-op when the page has no toggle button.
 *
 * Two jobs: (1) NO-FLASH — re-apply the visitor's stored `sw-theme` choice onto `<html
 * data-sw-theme>` immediately, before the body renders, so a returning visitor never sees the server
 * default flash to their choice. (2) On DOM-ready, wire every `[data-sw-theme-toggle]` button to flip
 * light⇄dark, persist to localStorage, and keep `aria-pressed` in sync (the icon itself is CSS-driven).
 * The flip uses the View Transitions API for a smooth cross-fade where supported (and reduced-motion
 * is honoured); it degrades to an instant swap. It only ever sets an attribute + a localStorage key —
 * no eval/network — so it runs cleanly under the published site's `default-src 'self'` CSP.
 *
 * NOTE: this is a template literal — keep it free of backticks and `${...}` (they would terminate it).
 */
export const THEME_TOGGLE_JS = `(function(){
  'use strict';
  var KEY='sw-theme', root=document.documentElement;
  // (1) No-flash: re-apply a stored visitor choice before first paint (this runs sync in <head>).
  try{var s=localStorage.getItem(KEY);
    if(s==='light'||s==='dark'){root.setAttribute('data-sw-theme',s);}
    else if(s==='auto'){root.removeAttribute('data-sw-theme');}
  }catch(e){}
  // The scheme in effect right now: an explicit attribute, else the OS preference.
  function effective(){
    var a=root.getAttribute('data-sw-theme');
    if(a==='light'||a==='dark'){return a;}
    return (window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';
  }
  function reduced(){return window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;}
  // Set the scheme + run the done callback AFTER the attribute lands (inside the View-Transition
  // callback, which may run async) so aria-pressed never reflects the pre-click state. Persist now.
  function apply(next,done){
    var set=function(){root.setAttribute('data-sw-theme',next);if(done){done();}};
    if(document.startViewTransition&&!reduced()){document.startViewTransition(set);}else{set();}
    try{localStorage.setItem(KEY,next);}catch(e){}
  }
  function wire(){
    var btns=document.querySelectorAll('[data-sw-theme-toggle]');
    function reflect(){var p=effective()==='dark'?'true':'false';
      for(var i=0;i<btns.length;i++){btns[i].setAttribute('aria-pressed',p);}}
    for(var j=0;j<btns.length;j++){
      btns[j].addEventListener('click',function(){apply(effective()==='dark'?'light':'dark',reflect);});
    }
    reflect();
    // Track OS changes while on 'auto' (no explicit choice) so the button state stays correct.
    if(window.matchMedia){var mq=window.matchMedia('(prefers-color-scheme: dark)');
      var onmq=function(){if(!root.getAttribute('data-sw-theme')){reflect();}};
      if(mq.addEventListener){mq.addEventListener('change',onmq);}else if(mq.addListener){mq.addListener(onmq);}}
  }
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',wire);}else{wire();}
})();`;

// Platform-authored behavior + styling for INTERACTIVE component blocks (Carousel,
// Lightbox, Modal, Tabs, Banner, Form).
//
// These are NOT tenant code — they are first-party, audited, static assets shipped
// only when the matching block is used (the same "only-used-ships" discipline as
// icons.ts / brand-icons.ts / the Tailwind sheet). The tenant supplies only DATA
// (slides, captions) through declarative markup; never JavaScript. This keeps the
// "no per-tenant code execution" invariant intact: the JS below is bundled to a
// `components.js` served from the site's own origin (CSP `default-src 'self'`),
// and runs on the published/exported site. Components degrade to usable semantic
// HTML without JS (a carousel stays a swipeable scroll-snap row; a lightbox item
// stays a working link to the full image).
//
// Carousel, Lightbox and DateTimePicker are powered by VENDORED MIT libraries (Embla
// Carousel / SmartPhoto / Vanilla Calendar Pro) bundled together with their first-party wiring
// by scripts/gen-vendor.mjs into the checked-in src/vendor/*-runtime.ts modules (CI guards
// drift via gen:vendor:check). The libraries stay an implementation detail: agents author
// only the declarative data-sw-component / data-sw-part / data-* contract documented in
// COMPONENT_CATALOG — never library API calls.
import { CAROUSEL_RUNTIME_JS } from './vendor/carousel-runtime.js';
// ACTIVE lightbox = SmartPhoto (bottom thumbnail strip, enlarge-from-thumbnail open, header
// counter + caption). The GLightbox runtime (./vendor/lightbox-runtime.js — LIGHTBOX_RUNTIME_JS /
// LIGHTBOX_VENDOR_CSS) is RETAINED as a revertible fallback: still generated + drift-checked by
// gen-vendor, just not imported here. To revert, swap this import and the LIGHTBOX_CSS / LIGHTBOX_JS
// definitions below back to the GLightbox names.
import {
  LIGHTBOX_SMARTPHOTO_RUNTIME_JS,
  LIGHTBOX_SMARTPHOTO_VENDOR_CSS,
} from './vendor/lightbox-smartphoto-runtime.js';
// DateTimePicker = Vanilla Calendar Pro (vendored MIT), bundled with its first-party wiring + the
// vendor's COLOURLESS layout.css (we theme it ourselves below against its data-vc-* hooks). See
// vendor-src/datetimepicker.entry.js for the readable runtime source.
import { DATETIMEPICKER_RUNTIME_JS, DATETIMEPICKER_VENDOR_CSS } from './vendor/datetimepicker-runtime.js';
// ImageMap = interactive hotspot maps. Unlike the runtimes above this bundles no npm package: the
// source under vendor-src/image-map/ is FIRST-PARTY (a licensed fork of Image Map Pro 6.1.11 —
// see vendor-src/image-map/README.md for what was removed, renamed and rewritten). Notably the
// fork has no eval, no custom-JS/CSS injection and no window global, so it sits inside the
// platform's `default-src 'self'` CSP and its "tenants supply data, never code" invariant.
import { IMAGE_MAP_RUNTIME_JS, IMAGE_MAP_VENDOR_CSS } from './vendor/image-map-runtime.js';
import { SEARCH_CSS, SEARCH_JS } from './search.js';
import { SOCIAL_FEED_CSS, SOCIAL_FEED_JS } from './social-feed.js';
// ShaderBg = first-party WebGL animated background (no vendored library). Its CSS/JS are authored in
// shader-bg.ts and the GLSL presets are single-sourced in shader-bg-presets.ts.
import { SHADER_BG_CSS, SHADER_BG_JS } from './shader-bg.js';
import { BANNER_CSS, BANNER_JS } from './banner.js';

/** A component's static styling + behavior (either may be empty). */
export interface ComponentAsset {
  css: string;
  js: string;
}

// --- Carousel -------------------------------------------------------------
// Embla-powered slider. PE-first: the authored track is a CSS scroll-snap row
// (swipeable with no JS); the runtime moves the slides into a generated
// [data-sw-part="container"] and flips the track into Embla's clipping viewport
// via data-sw-enhanced. `--sw-items` is the slides-per-view knob (set it with
// Tailwind arbitrary properties, e.g. class="[--sw-items:1.15] md:[--sw-items:3]";
// fractional values = peek mode) — it drives BOTH the no-JS row and the engine.
// Arrow/dot POSITIONING defaults live in zero-specificity :where() rules so any
// authored utility class repositions them; their visibility gates stay strong so
// inert controls never show before enhancement.
const CAROUSEL_CSS = [
  '[data-sw-component="carousel"]{position:relative}',
  // `scrollbar-width:none` hides it in Firefox (the base layer otherwise gives every
  // element `scrollbar-width:thin`); the ::-webkit rule hides it in Chrome/Safari.
  '[data-sw-component="carousel"] [data-sw-part="track"]{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scroll-behavior:smooth;-webkit-overflow-scrolling:touch;scrollbar-width:none}',
  '[data-sw-component="carousel"] [data-sw-part="track"]::-webkit-scrollbar{display:none}',
  '[data-sw-component="carousel"] [data-sw-part="container"]{display:flex;width:100%}',
  // height:100% on the track + container lets a height set ONCE on the carousel ROOT cascade
  // to the slides, which then fill it via the default align-items:stretch — so a fixed-height
  // slider (hero) needs no per-slide height. No-op when the root has no explicit height
  // (resolves to auto), so card/ticker sliders are unchanged. EXCLUDES data-autoheight, which
  // OWNS its height (the plugin sets it per active slide) — a resolved 100% there would give
  // its height transition a value to animate FROM, flashing the tallest slide on init.
  '[data-sw-component="carousel"]:not([data-autoheight="true"]) [data-sw-part="track"],[data-sw-component="carousel"]:not([data-autoheight="true"]) [data-sw-part="container"]{height:100%}',
  // margin:0 — the rendered-site baseline is modern-normalize (NOT preflight), so UA defaults
  // like figure/blockquote `margin: 1em 40px` survive into slides and break Embla: snaps land
  // 40px apart per slide, fade repositioning drifts, and AutoHeight sizes the container to the
  // border box so overflow:hidden clips the bottom margin. Slides are layout cells; author
  // spacing as padding INSIDE the slide (Embla's documented gap pattern).
  '[data-sw-component="carousel"] [data-sw-part="slide"]{flex:0 0 calc(100%/var(--sw-items,1));scroll-snap-align:start;min-width:0;margin:0}',
  // ZERO-SPECIFICITY. At (0,2,1) this beat any author class — `.brand-logo{height:180px}` is (0,1,0)
  // and so is every Tailwind size utility, so an image inside a slide could not be sized AT ALL.
  // Measured on a clone: a brand strip whose logos the original renders at a uniform 180px tall was
  // stuck at each image's intrinsic size (one logo at 73px against the original's 180px), and no
  // amount of authored CSS moved it. `width:100%` is the useful default for a photo slide; it must
  // stay a DEFAULT, not a decree.
  ':where([data-sw-component="carousel"] [data-sw-part="slide"] img){display:block;width:100%;height:auto}',
  // data-item-align: HORIZONTAL distribution when the slides DON'T fill the row (fewer than
  // --sw-items) — start (default), center, or end. justify-content on the NO-JS scroll-snap TRACK
  // only (gated to the un-enhanced state). The enhanced (Embla) container is handled by the runtime,
  // which applies justify-content ONLY when the content FITS — because justify-content:center on an
  // OVERFLOWING flex container centers the overflow and shoves the first slide off-screen left,
  // fighting Embla's transform. When the track scrolls, Embla's `align` (also driven by
  // data-item-align) does the centering instead.
  '[data-sw-component="carousel"]:not([data-sw-enhanced="true"])[data-item-align="center"] [data-sw-part="track"]{justify-content:center}',
  '[data-sw-component="carousel"]:not([data-sw-enhanced="true"])[data-item-align="end"] [data-sw-part="track"]{justify-content:flex-end}',
  // Enhanced: the track stops being the scroller (Embla translates the container inside it).
  '[data-sw-component="carousel"][data-sw-enhanced="true"] [data-sw-part="track"]{display:block;overflow:hidden;scroll-snap-type:none}',
  // AutoHeight (data-autoheight="true"): the engine sets the container height to the
  // in-view slide; top-align the slides (plugin requirement) and animate the change.
  // NOT gated on data-sw-enhanced: the plugin caches slide heights when Embla inits,
  // BEFORE the runtime marks the root enhanced — a late gate would measure every slide
  // stretched to the tallest. The container only exists once the runtime creates it.
  '[data-sw-component="carousel"][data-autoheight="true"] [data-sw-part="container"]{align-items:flex-start;transition:height .25s ease}',
  // Press-ripple anchoring ("waves"): the runtime adds .sw-waves to arrows/dots (and to the
  // ROOT in click-to-slide mode). Deliberately overflow:VISIBLE on controls — the unbounded
  // Material ripple travels past small buttons/dots. MUST come BEFORE the default control
  // placement below — all these rules are zero-specificity :where(), so source order decides,
  // and the arrows' default position:absolute has to win over this relative fallback.
  ':where([data-sw-component="carousel"] .sw-waves){position:relative;overflow:visible}',
  // No mobile tap flash anywhere in the component — the ripple IS the press feedback.
  ':where([data-sw-component="carousel"],[data-sw-component="carousel"] *){-webkit-tap-highlight-color:transparent}',
  // Click-to-slide roots host the wrapper-level ripple — clip it at the slider bounds.
  ':where([data-sw-component="carousel"][data-click-next="true"].sw-waves){overflow:hidden}',
  // Controls stay hidden until the runtime enhances — the no-JS fallback never shows
  // inert UI. (These gates are deliberately strong; to drop a control, omit its part.)
  '[data-sw-component="carousel"] [data-sw-part="prev"],[data-sw-component="carousel"] [data-sw-part="next"],[data-sw-component="carousel"] [data-sw-part="dots"]{display:none}',
  // justify-content is a zero-specificity default (below) so the edge arrows can re-anchor it and any
  // authored `justify-*` utility still wins; only the visibility gate stays strong here.
  '[data-sw-component="carousel"][data-sw-enhanced="true"] [data-sw-part="prev"],[data-sw-component="carousel"][data-sw-enhanced="true"] [data-sw-part="next"]{display:flex;align-items:center}',
  '[data-sw-component="carousel"][data-sw-enhanced="true"] [data-sw-part="dots"]{display:flex}',
  // DEFAULT placement (zero specificity — any authored utility class wins): dots overlaid centered at
  // the bottom of the slides; arrows overlaid at the edges with a look chosen by slides-per-view below.
  ':where([data-sw-component="carousel"]) :where([data-sw-part="prev"],[data-sw-part="next"]){position:absolute;border:0;color:#fff;cursor:pointer;z-index:1;justify-content:center}',
  // Chevron DEFAULT size (zero-specificity): the arrow markup passes an EMPTY class — `{{sw-icon
  // "chevron-left" ""}}` → `<svg class="">` — so no utility competes and the base CSS owns the glyph size:
  // 1.5rem for circle, overridden to 2rem for the edge look below (both zero-spec, edge later in source
  // wins). NOTE: a BARE `{{sw-icon "chevron-left"}}` would default to the helper's `h-5 w-5` class, which
  // (being a real class) outranks these :where() rules — hence the explicit "". An authored size utility
  // likewise still overrides both.
  ':where([data-sw-component="carousel"]) :where([data-sw-part="prev"],[data-sw-part="next"]) svg{width:1.5rem;height:1.5rem}',
  // The dots sit in a frosted pill on EVERY slider, single slide or a multi-item row alike.
  ':where([data-sw-component="carousel"]) :where([data-sw-part="dots"]){position:absolute;bottom:.75rem;left:50%;transform:translateX(-50%);gap:.4rem;z-index:1;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);padding:6px;border-radius:100em}',
  // ── Arrow LOOK: automatic by slides-per-view, overridable with data-arrows ──────────────────────
  // The runtime stamps data-sw-multi="true" when the effective --sw-items > 1 (re-checked on reInit,
  // so a responsive breakpoint flip is honoured). Two mutually-exclusive, zero-specificity sets — an
  // explicit data-arrows="edge|circle" wins, else (including an absent OR unrecognized value) data-sw-multi
  // decides — so exactly one ALWAYS applies (a typo'd data-arrows degrades to the default, never unstyled):
  //  • EDGE = DEFAULT for a single full-width slide (hero/image slideshow): a WIDE full-height tab
  //    (up to 8rem) with a strong edge-darkening gradient + a large chevron (2rem, growing to 2.5rem
  //    on hover), matching the original hand-built hero arrows; soft opacity + icon-scale/slide
  //    transition on hover.
  //  • CIRCLE = multi-item / peek layouts (or data-arrows="circle"): the compact translucent disc,
  //    right for card rows / tickers where a full-height tab would swamp the slides.
  // The chevron stays centered in both (svg margin:auto below). The EDGE chevron size is owned by the
  // CSS (below) so it stays large on the slimmed bare `{{sw-icon "chevron-left"}}` markup — do NOT put a
  // size utility on the icon (that would win over this zero-spec default and shrink it).
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"],[data-sw-part="next"]){top:0;bottom:0;width:clamp(4.5rem,8vw,8rem);border-radius:0}',
  // BASE gradient (light + transparent) per side.
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"]){left:0;background:linear-gradient(to right,rgb(0 0 0/.5),rgb(0 0 0/.3) 45%,transparent)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="next"]){right:0;background:linear-gradient(to left,rgb(0 0 0/.5),rgb(0 0 0/.3) 45%,transparent)}',
  // A DARKER gradient on ::before, cross-faded in on hover for a SMOOTH darken (a background-image can't
  // transition, so we fade a second layer). z-index:0 sits it above the base bg but below the chevron (svg
  // z-index:1). The button already forms a stacking context (its z-index:1 in the common rule above).
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"],[data-sw-part="next"])::before{content:"";position:absolute;inset:0;z-index:0;opacity:0;transition:opacity .3s ease;pointer-events:none}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"])::before{background:linear-gradient(to right,rgb(0 0 0/.8),rgb(0 0 0/.4) 45%,transparent)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="next"])::before{background:linear-gradient(to left,rgb(0 0 0/.8),rgb(0 0 0/.4) 45%,transparent)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"],[data-sw-part="next"]):hover::before{opacity:1}',
  // Chevron: above the gradient layers; 2rem at rest, growing to 2.5rem (scale 1.25) and sliding
  // outward on hover, sliding FURTHER on press (:active). The growth is a TRANSFORM, not an animated
  // width/height: only transform is composited (no per-frame layout of the flex-centred svg), and the
  // rule already transitions transform for the slide.
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"],[data-sw-part="next"]) svg{position:relative;z-index:1;width:2rem;height:2rem;filter:drop-shadow(0 2px 8px rgb(0 0 0/.6));transition:transform .3s ease}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"]):hover svg{transform:scale(1.25) translateX(-.35rem)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="next"]):hover svg{transform:scale(1.25) translateX(.35rem)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="prev"]):active svg{transform:scale(1.2) translateX(-.8rem)}',
  ':where([data-sw-component="carousel"][data-arrows="edge"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"]):not([data-sw-multi="true"])) :where([data-sw-part="next"]):active svg{transform:scale(1.2) translateX(.8rem)}',
  ':where([data-sw-component="carousel"][data-arrows="circle"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"])[data-sw-multi="true"]) :where([data-sw-part="prev"],[data-sw-part="next"]){top:50%;transform:translateY(-50%);width:2.75rem;height:2.75rem;border-radius:9999px;background:rgb(0 0 0/.45)}',
  ':where([data-sw-component="carousel"][data-arrows="circle"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"])[data-sw-multi="true"]) :where([data-sw-part="prev"]){left:.75rem}',
  ':where([data-sw-component="carousel"][data-arrows="circle"],[data-sw-component="carousel"]:not([data-arrows="edge"]):not([data-arrows="circle"])[data-sw-multi="true"]) :where([data-sw-part="next"]){right:.75rem}',
  '[data-sw-component="carousel"] [data-sw-part="prev"][disabled],[data-sw-component="carousel"] [data-sw-part="next"][disabled]{opacity:.35;cursor:default}',
  ':where([data-sw-component="carousel"] [data-sw-part="prev"] svg,[data-sw-component="carousel"] [data-sw-part="next"] svg){margin:auto}',
  // Dots are runtime-generated buttons holding the Lucide `circle` glyph; the active
  // one fills via aria-current.
  '[data-sw-component="carousel"] [data-sw-part="dots"] button{display:block;border:0;background:none;cursor:pointer}',
  // Dot LOOK — size, colour, resting opacity — is the thing authors restyle most, so it is a
  // zero-specificity default. `display`/`cursor`/`border:0` stay firm: they are what makes the
  // <button> read as a dot at all.
  ':where([data-sw-component="carousel"] [data-sw-part="dots"] button){width:.7rem;height:.7rem;padding:0;color:#fff;opacity:.65}',
  '[data-sw-component="carousel"] [data-sw-part="dots"] button svg{display:block}',
  ':where([data-sw-component="carousel"] [data-sw-part="dots"] button svg){width:100%;height:100%}',
  '[data-sw-component="carousel"] [data-sw-part="dots"] button[aria-current="true"]{opacity:1}',
  '[data-sw-component="carousel"] [data-sw-part="dots"] button[aria-current="true"] svg circle{fill:currentColor}',
  // Caption DEFAULT (zero-specificity): a frosted-glass, centered pill — the hero look, now the baseline
  // for any .sw-caption inside a slider. Author utilities (a light pill, a wider box, no blur) override
  // it; centering the pill within the slide stays the wrapper's job — the hero layouts already wrap the
  // caption in an `absolute inset-0 flex items-center justify-center` box, so a bare .sw-caption there
  // becomes a centered frosted pill with no extra classes. Generous HORIZONTAL padding (3.5rem, 4× the
  // vertical) is what makes it read as a pill rather than a text box, and `text-align:center` is part of
  // that default — a caption is a headline, not a paragraph. Both are overridable with a px-*/text-left
  // utility; box-sizing is border-box (modern-normalize), so the padding eats into the 42rem cap.
  ':where([data-sw-component="carousel"] .sw-caption){max-width:min(90%,42rem);margin-inline:auto;padding:.85rem 3.5rem;border-radius:.85rem;background:rgb(0 0 0/.4);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:#fff;text-align:center;filter:drop-shadow(0 10px 20px rgb(0 0 0/.45))}',
  // A slider caption comes in TWO shapes and BOTH centre by default. The pill above is one; the other is
  // a <figcaption> — the full-bleed gradient strip across the bottom of an image slide. It carries none of
  // the pill's paint (it brings its own gradient), so it gets the ONE thing that makes a caption a caption:
  // centred text. Zero-specificity, so `text-left` on the element still wins for a deliberately
  // left-aligned bar. Scoped to a SLIDE so a <figcaption> elsewhere in the component is untouched.
  ':where([data-sw-component="carousel"] [data-sw-part="slide"] figcaption){text-align:center}',
  // Thicker dot glyph — the hero polish, applied to any SINGLE-item slider (the default look); multi-item
  // rows keep the thinner ring. (The frosted pill is in the base dots rule above, for every slider.)
  // Zero-specificity so an authored utility still wins.
  ':where([data-sw-component="carousel"]:not([data-sw-multi="true"])) :where([data-sw-part="dots"]) button svg{stroke-width:4px}',
  '[data-sw-component="carousel"] .sw-ripple{position:absolute;pointer-events:none;transform:scale(0);animation:sw-ripple .65s ease-out forwards}',
  ':where([data-sw-component="carousel"] .sw-ripple){border-radius:9999px;background:rgb(0 0 0/.35)}',
  // The runtime's live region announcing the active slide — visually hidden, AT-readable.
  '[data-sw-component="carousel"] .sw-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',
  '@keyframes sw-ripple{to{transform:scale(1);opacity:0}}',
  // Click-to-slide (data-click-next="true"): the whole slide is the affordance.
  '[data-sw-component="carousel"][data-click-next="true"][data-sw-enhanced="true"] [data-sw-part="slide"]{cursor:pointer}',
  // ── Hero motion (data-kenburns on the root) ──────────────────────────────────────────────
  // Turns the slideshow into the "standard hero": the active slide's `.sw-kenburns` background
  // layer drifts (alternating direction by slide parity so consecutive slides pan opposite
  // ways), and its `.sw-caption` rises in. Keyed off data-active (JS-set), so without JS the
  // first slide is simply shown static. Keyframes ship with the component (tiny) but are inert
  // unless data-kenburns is authored — the whole point is to retire the per-site @keyframes the
  // hero used to need in criticalCss. The hero-slider Widget uses exactly these hooks.
  '@keyframes sw-kb-a{0%{transform:scale3d(1.18,1.18,1) translate3d(-2.2%,1.6%,0)}100%{transform:scale3d(1,1,1) translate3d(0,0,0)}}',
  '@keyframes sw-kb-b{0%{transform:scale3d(1.18,1.18,1) translate3d(2.2%,-1.6%,0)}100%{transform:scale3d(1,1,1) translate3d(0,0,0)}}',
  '@keyframes sw-cap-in{from{opacity:0;transform:translateY(70px)}to{opacity:1;transform:none}}',
  // The bg layer fills its slide and is the Ken Burns target; the slide clips it AND is the
  // positioning context for the absolute .sw-kenburns/.sw-caption (so authors needn't add
  // `relative` themselves — without it inset:0 would resolve to the carousel root and stack).
  // .sw-kenburns is either a bg <div> (data-sw-bg) or an <img> (the Widget's data-backed slides):
  // width/height + object-fit make the <img> behave like background-size:cover, and the transform
  // animation below applies to both. The two cover declarations are each inert on the other element.
  // POSITIONING + caption rise-in key off the PRESENCE of data-kenburns (the hero layout), so they
  // apply whether the drift is on or off. The image DRIFT (sw-kb-a/b) additionally excludes the
  // explicit off value: `[data-kenburns]:not([data-kenburns="off"])` matches bare `data-kenburns`
  // (back-compat for hand-authored heroes) AND `data-kenburns="on"`, but NOT `data-kenburns="off"`
  // (the Widget's Ken-Burns toggle) — so a static hero still gets the cover layout + caption motion.
  '[data-sw-component="carousel"][data-kenburns] [data-sw-part="slide"]{overflow:hidden;position:relative}',
  '[data-sw-component="carousel"][data-kenburns] .sw-kenburns{position:absolute;inset:0;width:100%;height:100%;background-size:cover;background-position:center;object-fit:cover}',
  // Hero (data-kenburns) caption gets an EXTRA-strong drop-shadow over bright imagery. The frosted dots
  // pill + thicker glyphs now come from the single-item default above (every kenburns hero matches it).
  // ZERO-SPECIFICITY, like the base .sw-caption rule above. At (0,3,0) this out-ranked every author
  // override — a plain `.sw-caption{box-shadow:...}` is (0,1,0) and a Tailwind `shadow-*` utility is
  // (0,1,0) too, so neither could touch it. The catalog PROMISES the opposite ("every default is
  // zero-specificity so utility classes still restyle it"), and a clone measured the cost: its hero
  // caption shipped a 0.85/30px shadow against the original's 0.24/12px, with everything else about
  // the caption — box, background, blur, radius — matched exactly.
    // drop-shadow, not box-shadow: a box-shadow stamps the caption's RECTANGLE onto the photo behind it,
  // which reads as a UI card sitting on the image. drop-shadow follows the element's actual alpha
  // shape (rounded corners, and any transparency in the caption's own content), so the pill looks
  // lifted rather than boxed. Verified it does NOT interfere with the caption's backdrop-filter blur.
  // Blur radii are roughly HALVED: drop-shadow's blur is a standard deviation and reads about twice
  // as strong as the same number in a box-shadow.
  ':where([data-sw-component="carousel"][data-kenburns] .sw-caption){filter:drop-shadow(0 16px 34px rgba(0,0,0,.85)) drop-shadow(0 6px 12px rgba(0,0,0,.6)) drop-shadow(0 1px 3px rgba(0,0,0,.5))}',
  '@media (prefers-reduced-motion: no-preference){' +
    '[data-sw-component="carousel"][data-kenburns]:not([data-kenburns="off"])[data-sw-enhanced="true"] [data-sw-part="slide"][data-active]:nth-child(odd) .sw-kenburns{animation:sw-kb-a 8s ease-out both}' +
    '[data-sw-component="carousel"][data-kenburns]:not([data-kenburns="off"])[data-sw-enhanced="true"] [data-sw-part="slide"][data-active]:nth-child(even) .sw-kenburns{animation:sw-kb-b 8s ease-out both}' +
    '[data-sw-component="carousel"][data-kenburns][data-sw-enhanced="true"] [data-sw-part="slide"][data-active] .sw-caption{animation:sw-cap-in .9s cubic-bezier(.22,1,.36,1) .4s both}' +
    '}',
  '@media (prefers-reduced-motion: reduce){[data-sw-component="carousel"] [data-sw-part="track"]{scroll-behavior:auto}[data-sw-component="carousel"] [data-sw-part="container"]{transition:none}}',
].join('');

// The Embla-powered runtime (vendored library + first-party wiring; see
// vendor-src/carousel.entry.js for the readable source). Wires arrows/dots/keyboard,
// fade or slide effects, autoplay/auto-scroll (paused on hover/focus, skipped under
// reduced motion), wheel gestures, and auto height — all from data-* attributes.
const CAROUSEL_JS = CAROUSEL_RUNTIME_JS;

// --- Lightbox ----------------------------------------------------------------
// SmartPhoto-powered gallery viewer. PE-first: each item is an anchor to the full
// image, so with no JS clicking simply opens the image. With JS each component root
// becomes its own gallery — SmartPhoto supplies the bottom thumbnail strip, a header
// counter + caption, swipe / pinch-zoom / keyboard nav, a per-image loader, and the
// enlarge-from-thumbnail open animation; the viewer DOM is built by the runtime, there
// is no authored overlay. The vendored SmartPhoto stylesheet ships only data: URI icons
// (CSP-safe); the trailing block is a branded reskin (after the vendor sheet so equal-
// specificity rules win): dim + blurred backdrop, bigger rounded/animated arrows + close,
// rounded thumbnails with a brand active-ring, and a brand-coloured loader.
const LIGHTBOX_CSS = [
  '[data-sw-component="lightbox"]{display:block}',
  // Grid + thumbnail DEFAULTS are zero-specificity :where() so any authored layout wins WITHOUT
  // !important: the uniform default is a square cover grid, but `block columns-3` makes a masonry,
  // `aspect-[4/3]`/`h-auto`/`object-contain` change the crop, etc. (same pattern as the Carousel).
  ':where([data-sw-component="lightbox"] [data-sw-part="grid"]){display:grid;grid-template-columns:repeat(auto-fill,minmax(8rem,1fr));gap:.5rem}',
  ':where([data-sw-component="lightbox"] [data-sw-part="item"]){display:block}',
  ':where([data-sw-component="lightbox"] [data-sw-part="item"] img){display:block;width:100%;height:100%;object-fit:cover;aspect-ratio:1}',
  // "Click to enlarge" affordance for ANY lightbox image — keyed on data-sw-component so it covers
  // the one-line minimal forms (bare <img>/<div> with no data-sw-block/data-sw-part scaffolding) too.
  ':where([data-sw-component="lightbox"]) img{cursor:zoom-in}',
  LIGHTBOX_SMARTPHOTO_VENDOR_CSS,
  // Dim + blurred backdrop (vendor ships solid black). z-index lifts the fullscreen viewer above
  // site chrome — the vendor's z-index:100 sits UNDER the consent banner / dismissible banner and other
  // overlays; a fullscreen image modal must be top-most. font-family:inherit adopts the site's CI
  // body font instead of the vendor's hard-coded sans-serif.
  '.sw-lightbox{z-index:999999;background-color:rgb(0 0 0/.82);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);font-family:inherit}',
  // Soft rounding + shadow on the full image.
  '.sw-lightbox-img-wrap img.sw-lightbox-img{border-radius:.5rem;box-shadow:0 12px 40px rgb(0 0 0/.45)}',
  // Open animation = ONE clean enlarge-from-thumbnail zoom. The clone COVERS its box (a cropped
  // thumbnail enlarges without the image being squashed then snapping to aspect) and sits ABOVE the
  // slide list (z 101, vendor list is 101 and the clone is later in source) so the image isn't seen
  // twice during the grow; and we cancel the vendor's secondary "inner slides up 100px" entrance,
  // which moved the real image against the zoom (the content shift).
  '.sw-lightbox-img-clone{object-fit:cover;z-index:101}',
  // The vendor sets `cursor:zoom-in` on the open image unconditionally, but SmartPhoto only zooms
  // an image that had to be SHRUNK to fit (desktop gate: 1/scale > 1). A photo already displayed at
  // 100% therefore showed a zoom cursor and did nothing when clicked — measured: a 1000x668 source
  // on a 1440x900 viewport displays 1000x668, scale 1.00, click → no change. The runtime stamps
  // `data-sw-zoomable` on the viewer only when there is real headroom, so the cursor now tells the
  // truth in both directions instead of promising a zoom that cannot happen.
  '.sw-lightbox .sw-lightbox-img{cursor:default}',
  '.sw-lightbox[data-sw-zoomable] .sw-lightbox-img{cursor:zoom-in}',
  '.sw-lightbox-inner{animation:none}',
  // Arrows: tall semi-transparent edge tabs (rounded inner corners, centered chevron) that DARKEN
  // and GROW WIDER on hover (dune7 behaviour). Shape/colour on the .arrow-* li; size + width-grow on
  // the inner a. margin-top centers the ~94px tab on the top:50% anchor.
  '.sw-lightbox-arrows li{width:auto;height:auto;margin-top:-47px}',
  '.sw-lightbox-arrow-left,.sw-lightbox-arrow-right{padding:5px 0;background-color:rgb(0 0 0/.5);transition:background-color .35s ease}',
  '.sw-lightbox-arrow-right{border-radius:10px 0 0 10px}',
  '.sw-lightbox-arrow-left{border-radius:0 10px 10px 0}',
  '.sw-lightbox-arrow-left:hover,.sw-lightbox-arrow-right:hover{background-color:rgb(0 0 0/.72)}',
  '.sw-lightbox-arrows a{width:3.5rem;height:5.25rem;background-size:34px;background-position:center;background-repeat:no-repeat;transition:width .35s ease}',
  '.sw-lightbox-arrow-left:hover a,.sw-lightbox-arrow-right:hover a{width:4.75rem}',
  // Bigger, rounded close button with a hover affordance.
  '.sw-lightbox-dismiss{width:2rem;height:2rem;top:12px;right:14px;background-size:55%;background-position:center;background-repeat:no-repeat;border-radius:9999px;transition:background-color .2s ease,transform .2s ease}',
  '.sw-lightbox-dismiss:hover{background-color:rgb(255 255 255/.18);transform:scale(1.08)}',
  // Header gradient for legibility over bright images.
  '.sw-lightbox-header{height:auto;min-height:50px;padding:14px 18px;background:linear-gradient(to bottom,rgb(0 0 0/.55),transparent)}',
  // Thumbnail strip: rounded tiles; the active thumb gets a brand ring.
  '.sw-lightbox-nav{padding:0}',
  // The strip itself CENTRES and wraps rather than running off the left edge. The vendor lays the
  // list out left-aligned and full-bleed, so a short gallery's thumbnails sat hard against the
  // arrow and a long one ran under it. The 50px inline padding keeps the first and last thumb
  // clear of the prev/next arrows. z-index sits above the image clone so the strip stays clickable.
  // (`overflow-x`/`white-space` are the vendor's own scroll affordance, kept for the wrap:nowrap
  // fallback path; with `flex-wrap:wrap` a tall gallery stacks into rows instead of scrolling.)
  '.sw-lightbox-nav ul{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;position:relative;z-index:101;overflow-x:auto;list-style:none;margin:0;padding:0 50px;text-align:center;white-space:nowrap;-webkit-overflow-scrolling:touch}',
  '.sw-lightbox-nav li{width:50px;height:50px;border-radius:.5rem;margin:0 .18rem}',
  '.sw-lightbox-nav a{border-radius:.5rem;transition:opacity .2s ease,box-shadow .2s ease}',
  '.sw-lightbox-nav a:hover{opacity:.85}',
  '.sw-lightbox-nav a.current{opacity:1;box-shadow:0 0 0 2px var(--sw-color-primary,#0a7a5a)}',
  // Loader → brand colour (vendor hard-codes teal #17CDDD).
  '.sw-lightbox-loader{border-color:var(--sw-color-primary,#0a7a5a);border-right-color:transparent}',
  // Reduced motion: drop the overlay/clone transitions (the runtime also disables showAnimation).
  '@media (prefers-reduced-motion: reduce){.sw-lightbox,.sw-lightbox-img-clone,.sw-lightbox-list li{transition:none}}',
].join('');

// The SmartPhoto-powered runtime (vendored library + first-party wiring; see
// vendor-src/lightbox-smartphoto.entry.js for the readable source). Per-root galleries from
// the authored anchors (options via data-*), plus an a11y shim (focus restore on close) on top
// of SmartPhoto's own dialog role / keyboard / touch handling. NOTE: aria-modal is intentionally
// not stamped — SmartPhoto re-renders via morphdom, which strips non-template attributes.
const LIGHTBOX_JS = LIGHTBOX_SMARTPHOTO_RUNTIME_JS;

// --- Modal -------------------------------------------------------------------
// A trigger that opens a native <dialog> (which provides focus trap, Escape, ::backdrop, and
// background inerting for free). The dialog is VIEWPORT-CENTERED (CSS position:fixed) so opening it
// never scrolls the page, and the runtime LOCKS page scroll while it is open. A styled close button
// is injected automatically (overhanging the top-right corner) unless data-closebutton="false";
// authored [data-sw-part="close"] buttons + arbitrary content still work; data-backdrop-close="false"
// keeps it open on a backdrop click.
//
// TWO authoring forms (both detected by the same data-sw-component="modal" marker):
//   • LIGHTER (preferred): the marker + an id go on the <dialog>, and the trigger is ANY element that
//     references that id — `<a href="#my-modal">` or `[data-sw-modal="my-modal"]` — anywhere on the
//     page. No wrapper, no data-sw-part. Config attrs (data-closebutton/-backdrop-close/-close-label)
//     go on the <dialog>.
//   • LEGACY: a `data-sw-component="modal"` wrapper containing `[data-sw-part="open"]` + a
//     `[data-sw-part="dialog"]` <dialog>. Still fully supported.
// The dialog FADES + DROPS in from the top on open and FADES + RISES out to the top on close.
// @starting-style + transition-behavior:allow-discrete keep the native <dialog> animating across
// its display toggle (closed ↔ open); engines without that support just show/hide instantly. The
// base (closed) rule doubles as the exit target — opacity:0 + translateY(-24px) — and `[open]`
// is the resting state. Reduced-motion drops straight to a plain show/hide (mirrors the cart drawer).
// Styling keys on the `data-sw-component="modal"` marker (M) so BOTH authoring forms work without a
// parallel data-sw-block: the LIGHTER form puts the marker on the <dialog> itself
// (`<dialog id data-sw-component="modal">`), the LEGACY form puts it on a wrapper whose <dialog> is a
// descendant. `mdlg(suffix)` yields the dialog selector for both (self + descendant).
const M = '[data-sw-component="modal"]';
const mdlg = (suffix = ''): string => `${M} dialog${suffix},dialog${M}${suffix}`;
// The visible box lives in a [data-sw-part="panel"] the JS builds INSIDE the <dialog>; the <dialog>
// itself is only a transparent, full-viewport scroller (see below).
const MP = '[data-sw-part="panel"]';
// The panel is ALWAYS a direct child of the <dialog>. Scope panel appearance/animation rules with a
// `>` child combinator (for both authoring forms) so they never cascade onto a nested component's
// [data-sw-part="panel"] — e.g. a Tabs component's tab panels rendered INSIDE a modal.
const mdlgp = (dsuffix = ''): string => `${M} dialog${dsuffix}>${MP},dialog${M}${dsuffix}>${MP}`;
// The BODY is the visible card (all paint moved here); it's always a direct child of the panel. Scoping
// it as `panel>body` keeps the paint defaults off any nested component's [data-sw-part="body"].
const MB = '[data-sw-part="body"]';
const mbody = (dsuffix = ''): string => `${M} dialog${dsuffix}>${MP}>${MB},dialog${M}${dsuffix}>${MP}>${MB}`;
const MODAL_CSS = [
  // Legacy wrapper stays inline-flowing; the lighter form has no wrapper (the dialog IS the marker,
  // and a closed <dialog> is display:none until opened).
  `${M}:not(dialog){display:inline-block}`,
  // The <dialog> is the CONTAINER: a transparent, full-viewport SCROLLER. `overflow-y:auto` puts the
  // scrollbar at the SCREEN edge (no inner-body scrollbar). `padding` is the all-around SAFETY GUTTER
  // (it replaces the old max-height/max-width caps) so the panel never touches the top/sides — and the
  // overhanging close button, which sits INSIDE this padding, can never be clipped. A panel taller than
  // the viewport top-aligns (the panel's margin:auto in this flex container degrades to top-aligned —
  // no top clip) and scrolls, touching only the bottom. display:none base so a shut modal never lays
  // out; `[open]` → flex (the panel's margin:auto then centers it, or top-aligns a too-tall one). The
  // overlay/display allow-discrete transitions keep it mounted through the exit animation. NOTHING here
  // is author-overridable: the JS SPLITS the author's class off the <dialog> — WIDTH utilities size the
  // panel, everything else + the inline style PAINTS the body — so the one-line `<dialog id
  // data-sw-component="modal" class="…">` authoring is unchanged. box-sizing:border-box keeps the padding
  // inside the 100vw/100dvh.
  // scrollbar-gutter:stable both-edges reserves the scrollbar's space on BOTH sides even when no
  // scrollbar shows, so on native-gutter systems (Windows classic / some Linux) a tall modal's scrollbar
  // never overlaps the overhanging close button, and the centered panel stays symmetric. 100vh precedes
  // 100dvh as a fallback for engines without dvh (old Safari/Firefox).
  // --sw-modal-t is the ONE timing knob shared by the scrim, panel and container (declared here + on the
  // scrim). The container's overlay/display allow-discrete lasts one step so the dialog stays in the top
  // layer while its panel animates OUT (the scrim, a separate element, outlives it and fades after).
  `${mdlg()}{--sw-modal-t:.3s;position:fixed;inset:0;width:100vw;max-width:100vw;height:100vh;height:100dvh;max-height:100vh;max-height:100dvh;margin:0;padding:2rem;box-sizing:border-box;border:0;background:transparent;box-shadow:none;display:none;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable both-edges;transition:overlay var(--sw-modal-t) allow-discrete,display var(--sw-modal-t) allow-discrete}`,
  `${mdlg('[open]')}{display:flex}`,
  // The PANEL is a NEUTRAL positioning wrapper — it paints NOTHING. Its only jobs: (1) hold the WIDTH so
  // the box has a stable, definite size (it's a child of the definite-width dialog flex container, so the
  // author's width utilities — `max-w-*`/`w-11/12`/`w-full` — resolve stably here, unlike on a shrink-wrap
  // parent), (2) be the position:relative anchor for the overhanging close, (3) center via margin:auto
  // (top-aligning a too-tall panel — no top clip). Defaults at ZERO specificity (:where) so the moved
  // author WIDTH utilities win; `width:100%` → full width on mobile, `max-width` caps desktop only. A width
  // the split could NOT recognise (a project CSS class, an id rule, an inline style) sizes the card instead,
  // and the JS then measures the card and pins these two properties to match — see syncPanelWidth.
  `:where(${mdlgp()}){position:relative;margin:auto;width:100%;max-width:32rem}`,
  // GUARANTEE (normal specificity): the panel is never its OWN scroll box and paints nothing, so the
  // overhanging close (its child) is never clipped and all scrolling stays on the container. outline:none
  // because the panel is only PROGRAMMATICALLY focused (tabindex=-1) to anchor the open-focus at the top —
  // it's a non-interactive container (never in the Tab order), so suppressing its ring is correct.
  `${mdlgp()}{overflow:visible;max-height:none;outline:none}`,
  // Panel enter/exit from the top, STAGGERED against the scrim. EXIT (base rule) has NO delay → the panel
  // leaves FIRST; ENTER ([open] rule) is DELAYED by one step → the panel comes in AFTER the scrim has
  // faded in (fresh open) or the previous modal's panel has left (a replace — same one-step delay). Two
  // one-step phases each way: scrim-in → panel-in / panel-out → scrim-out. @starting-style + the
  // container's allow-discrete keep the exit animating.
  `${mdlgp()}{opacity:0;transform:translateY(-24px);transition:opacity var(--sw-modal-t) ease,transform var(--sw-modal-t) ease}`,
  `${mdlgp('[open]')}{opacity:1;transform:translateY(0);transition:opacity var(--sw-modal-t) ease var(--sw-modal-t),transform var(--sw-modal-t) ease var(--sw-modal-t)}`,
  `@starting-style{${mdlgp('[open]')}{opacity:0;transform:translateY(-24px)}}`,
  // Backdrop: a SINGLE SHARED SCRIM element (the JS builds one <div data-sw-modal-scrim> per page), NOT
  // the native per-dialog ::backdrop — so it can PERSIST across a modal swap (opening a modal on top of
  // another keeps one continuous backdrop instead of two semi-transparent ::backdrops flashing/darkening).
  // Its lifecycle rides the scroll-lock ref-count: JS adds .is-open when the FIRST modal opens and removes
  // it when the LAST closes, so a replace/stack (count never hits 0) leaves it untouched. The native
  // ::backdrop is made transparent so it doesn't double the scrim. z-index below the top layer (the dialog
  // + panel are ABOVE it), huge so it dims all normal page content. Colour derives from the CONTENT colour
  // so it INVERTS with the palette (dark dim on a light site, lighter scrim on a dark site); slate fallback
  // for engines without color-mix. STAGGER: .is-open (enter) fades in with NO delay (scrim FIRST); the base
  // (exit) is DELAYED one step so it fades out AFTER the panel has left (panel-out → scrim-out).
  `${mdlg('::backdrop')}{background:transparent}`,
  `[data-sw-modal-scrim]{--sw-modal-t:.3s;position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.45);background:color-mix(in srgb,var(--sw-color-base-content,#0f172a) 45%,transparent);opacity:0;-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0);pointer-events:none;transition:opacity var(--sw-modal-t) ease var(--sw-modal-t),-webkit-backdrop-filter var(--sw-modal-t) ease var(--sw-modal-t),backdrop-filter var(--sw-modal-t) ease var(--sw-modal-t)}`,
  `[data-sw-modal-scrim].is-open{opacity:1;-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);transition:opacity var(--sw-modal-t) ease,-webkit-backdrop-filter var(--sw-modal-t) ease,backdrop-filter var(--sw-modal-t) ease}`,
  // The BODY is the VISIBLE CARD — all paint moved here from the panel. Defaults at ZERO specificity so
  // the author's non-width utilities (bg-*/text-*/p-*/rounded-*/shadow-*/overflow-*) win. `width:100%`
  // fills the panel so the close (on the panel) hugs the body's corner. CRUCIALLY, an author `overflow-
  // hidden` clips the card's content (e.g. a full-bleed image to the rounded corners) WITHOUT touching
  // the close, which lives on the neutral panel OUTSIDE this box. `p-0` → content touches the card edge;
  // `p-0 bg-transparent` → content floats directly on the backdrop.
  `:where(${mbody()}){width:100%;background:var(--sw-color-base-100,#fff);color:var(--sw-color-base-content,#0f172a);border-radius:.75rem;padding:1.5rem;box-shadow:0 10px 40px rgba(0,0,0,.2);overflow:visible}`,
  // GUARANTEE (normal specificity — beats a moved author `max-h-*`): the body grows with content and is
  // never its OWN scroll box, so a clipped card never turns into an inner scrollbar (scrolling stays on
  // the container, at the screen edge). min-width:0 lets it shrink in the flex/grid context.
  `${mbody()}{min-width:0;max-height:none}`,
  // Auto-injected close button OVERHANGS the panel's top-right corner (needs the panel's overflow:visible);
  // it lands inside the container's padding, so it stays fully on-screen. Hover zooms + spins the icon 180°.
  `${M} [data-sw-part="autoclose"]{position:absolute;top:-1rem;right:-1.5rem;z-index:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:transform .2s ease}`,
  // Its LOOK is a default; the overhang (position/offsets/z-index) is what keeps it clear of the card.
  `:where(${M} [data-sw-part="autoclose"]){width:3.25rem;height:2.25rem;padding:0;border:0;border-radius:.5rem;background:var(--sw-color-primary,#4f46e5);color:var(--sw-color-primary-content,#fff)}`,
  `${M} [data-sw-part="autoclose"]>svg{display:block;transition:transform .2s ease}`,
  `:where(${M} [data-sw-part="autoclose"]>svg){width:1.75rem;height:1.75rem}`,
  `${M} [data-sw-part="autoclose"]:hover{transform:scale(1.1)}`,
  `${M} [data-sw-part="autoclose"]:hover>svg{transform:rotate(180deg)}`,
  `@media (prefers-reduced-motion:reduce){${mdlg()},${mdlgp()},[data-sw-modal-scrim],${M} [data-sw-part="autoclose"],${M} [data-sw-part="autoclose"]>svg{transition:none}}`,
].join('');

const MODAL_JS = `(function(){
  // DaisyUI modal class names are DROPPED by the author-class split below rather than relocated onto
  // the body. DaisyUI's .modal is visibility:hidden unless it also carries .modal-open — which this
  // runtime never adds, because it drives its own [open] panel animation — so moving it onto the body
  // silently blanks every child while the dialog still opens full-viewport, with no console error.
  // The rendered-site CSS build already EXCLUDES DaisyUI's modal component (see DAISY_EXCLUDED), so
  // these tokens are normally inert; this is the belt-and-braces path for a project whose stylesheet
  // carries them from somewhere else. hasOwnProperty (not a bare lookup) so a class literally named
  // "constructor" can't match through the prototype.
  var MODAL_DROP_CLASSES={modal:1,'modal-box':1,'modal-open':1,'modal-action':1,'modal-backdrop':1,'modal-toggle':1};
  var CLOSE_SVG='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  // Localized SYSTEM UI string from <html data-sw-i18n="{…}"> (CSP-safe attribute, set per page),
  // flooring to the English fallback. Parsed once.
  var SW_T;
  function swt(k,fb){ if(SW_T===undefined){ try{ SW_T=JSON.parse(document.documentElement.getAttribute('data-sw-i18n')||'{}'); }catch(e){ SW_T={}; } } var v=SW_T[k]; return typeof v==='string'&&v?v:fb; }
  // Page-scroll lock while ANY modal is open: hide the document overflow and pad the body by the
  // scrollbar width so removing it doesn't shift the layout. Ref-counted so nested/sequential
  // modals don't unlock early; the prior inline styles are restored on the last close.
  var docEl=document.documentElement,locks=0,prevOverflow='',prevPad='';
  // The ONE shared backdrop scrim (a single body-level <div>, built lazily on the first open). Its .is-open
  // is tied to the lock ref-count: fades IN when the first modal opens, OUT when the last closes — so a
  // replace/stack (count never hits 0) keeps ONE continuous backdrop (no per-dialog ::backdrop flash).
  var scrim=null;
  function ensureScrim(){
    if(scrim&&scrim.isConnected)return scrim;
    scrim=document.querySelector('[data-sw-modal-scrim]');
    if(!scrim){scrim=document.createElement('div');scrim.setAttribute('data-sw-modal-scrim','');scrim.setAttribute('aria-hidden','true');document.body.appendChild(scrim);}
    return scrim;
  }
  function lock(){
    if(locks===0){
      var gap=window.innerWidth-docEl.clientWidth;
      prevOverflow=docEl.style.overflow;prevPad=document.body.style.paddingRight;
      docEl.style.overflow='hidden';
      if(gap>0)document.body.style.paddingRight=((parseFloat(getComputedStyle(document.body).paddingRight)||0)+gap)+'px';
      ensureScrim().classList.add('is-open'); // scrim was built at init (painted opacity:0) → transitions cleanly
    }
    locks++;
  }
  function unlock(){
    if(locks>0)locks--;
    if(locks===0){docEl.style.overflow=prevOverflow;document.body.style.paddingRight=prevPad;if(scrim)scrim.classList.remove('is-open');}
  }
  // Direct-child lookup for a part — never a NESTED component's same-named part (a Tabs inside a modal
  // has its own [data-sw-part="panel"]s, a Banner its own body).
  function childPart(parent,name){
    if(!parent)return null;
    for(var i=0;i<parent.children.length;i++){if(parent.children[i].getAttribute('data-sw-part')===name)return parent.children[i];}
    return null;
  }
  // WIDTH GUARANTEE. The class split below is NAME-based: it recognises \`max-w-2xl\` and cannot recognise
  // \`.bng-modal{max-width:680px}\`, so a width expressed ANY other way — a project CSS class, an id rule,
  // an inline style (moved onto the body wholesale), a <style> block — sizes the CARD while the PANEL
  // keeps its 32rem default. The panel is what CENTRES the card (margin:auto) and what the close button is
  // anchored to, so the card overflows to one side: visibly off-centre, with the close sitting INSIDE it
  // instead of on its corner. Measured on a real site: a 680px card in the 512px panel came out 84px
  // off-centre with the close 144px inside the card.
  //
  // Rather than teach the name parser every possible spelling of "width", MEASURE THE RESULT: whatever
  // made the card wider than the panel, the panel adopts that width and both invariants hold again.
  // Inline width AND max-width are both set — the :where() default max-width:32rem would otherwise clamp
  // the width straight back down. Released before measuring so a card that got NARROWER (a \`width:92vw\`
  // on a shrunken viewport) is followed back down instead of staying pinned to a stale number; half a
  // pixel of slack so sub-pixel rounding can't pin a panel that is already the right size.
  function syncPanelWidth(dialog){
    var panel=childPart(dialog,'panel'),body=childPart(panel,'body');
    if(!panel||!body)return;
    panel.style.width='';panel.style.maxWidth='';panel.style.minWidth='';body.style.maxWidth='';body.style.minWidth='';
    // NEITHER box may be wider than the container's CONTENT box. Past that there is nothing for
    // margin:auto to centre in (the box start-aligns and overflows one way), and the close — anchored to
    // the panel's corner — leaves the padding, which is the SAFETY GUTTER that exists to keep it on
    // screen. The panel is a flex item, so a plain over-wide \`width\` already shrinks to fit on its own;
    // \`min-width\` is the one that does NOT, and min-width outranks width, so the author's is released
    // here — platform containment outranks a minimum that cannot fit. Clamped in JS rather than CSS
    // because a stylesheet \`max-width:100%\` on the card would ALSO clamp it to the panel's 32rem default,
    // which is the very thing the measurement below exists to move.
    var cs=getComputedStyle(dialog);
    var avail=dialog.clientWidth-(parseFloat(cs.paddingLeft)||0)-(parseFloat(cs.paddingRight)||0);
    var pw=panel.getBoundingClientRect().width,bw=body.getBoundingClientRect().width;
    if(avail>0){
      if(pw>avail){panel.style.minWidth='0';panel.style.width=avail+'px';panel.style.maxWidth=avail+'px';pw=avail;}
      // min-width is released on the card for the same reason, and it has to be INLINE: the stylesheet
      // already guarantees the card min-width:0, but an author's inline style — which the split moves onto
      // the card wholesale — outranks a stylesheet, and min-width beats max-width, so the clamp alone
      // would be ignored.
      if(bw>avail){body.style.minWidth='0';body.style.maxWidth=avail+'px';bw=avail;}
    }
    if(bw>pw+.5){panel.style.width=bw+'px';panel.style.maxWidth=bw+'px';}
  }
  // Re-measure every OPEN modal when the viewport changes (rAF-coalesced): a card sized in vw/% is a
  // different width after a resize or an orientation flip, and the panel must follow it.
  var syncQueued=0;
  function syncOpenModals(){
    syncQueued=0;
    Array.prototype.forEach.call(document.querySelectorAll('dialog[open]'),function(d){
      if(d.closest('[data-sw-component="modal"]'))syncPanelWidth(d);
    });
  }
  function queueSync(){
    if(syncQueued)return;
    syncQueued=1;
    if(window.requestAnimationFrame)window.requestAnimationFrame(syncOpenModals);else setTimeout(syncOpenModals,16);
  }
  // DEFAULT single-modal: opening a modal dismisses any OTHER open SW modal first (so a modal opened from
  // inside a modal REPLACES it). data-allow-multiple="true" (on the marker — the <dialog> in the lighter
  // form, the wrapper in the legacy one) OPTS OUT BOTH WAYS: opening it never dismisses others, AND it is
  // never dismissed when another opens (stacking — the previous behavior). Foreign <dialog>s are untouched.
  function allowMulti(dlg){var m=dlg.closest('[data-sw-component="modal"]');return !!m&&m.getAttribute('data-allow-multiple')==='true';}
  function openOn(dialog){
    if(dialog.open)return;
    if(!allowMulti(dialog)){
      Array.prototype.forEach.call(document.querySelectorAll('dialog[open]'),function(other){
        if(other!==dialog&&other.closest('[data-sw-component="modal"]')&&!allowMulti(other))other.close();
      });
    }
    // Lazy media inside a modal needs NO modal-specific code: a <video data-src>/<source data-src> is
    // promoted + autoplayed by the shared lazyload runtime the moment the opening dialog makes it visible,
    // and paused when it closes — the visibility change fires that IntersectionObserver either way.
    dialog.showModal();lock();
    // Only now is there anything to measure — a shut modal is display:none, so every box is zero.
    syncPanelWidth(dialog);
  }
  function wireTrigger(t,dialog){
    t.addEventListener('click',function(e){
      // <a href="#id"> would otherwise jump + change the URL; buttons need no preventDefault.
      if(t.tagName==='A')e.preventDefault();
      openOn(dialog);
    });
  }
  function enhance(root){
    if(root.getAttribute('data-sw-enhanced'))return;
    // LIGHTER form: the marker IS the <dialog>. LEGACY form: the marker is a wrapper holding the dialog.
    var isDialog=root.tagName==='DIALOG';
    var dialog=isDialog?root:root.querySelector('[data-sw-part="dialog"]');
    if(!dialog||typeof dialog.showModal!=='function')return;
    root.setAttribute('data-sw-enhanced','true');
    // Triggers: lighter form → any <a href="#id"> / [data-sw-modal="id"] anywhere referencing the
    // dialog's id; legacy form → the [data-sw-part="open"] inside the wrapper.
    if(isDialog){
      var id=root.id;
      if(id){
        // Escape the id for the attribute-value selector (author-controlled; an exotic id would
        // otherwise build a malformed selector). try/catch is a further backstop for old engines.
        var eid=(window.CSS&&CSS.escape)?CSS.escape(id):id;
        try{
          Array.prototype.forEach.call(
            document.querySelectorAll('a[href="#'+eid+'"],[data-sw-modal="'+eid+'"]'),
            function(t){wireTrigger(t,dialog);}
          );
        }catch(e){}
      }
    }else{
      var openBtn=root.querySelector('[data-sw-part="open"]');
      if(openBtn)wireTrigger(openBtn,dialog);
    }
    // 'close' fires for EVERY dismissal path (Escape, close button, backdrop, form method=dialog),
    // so the lock is always released exactly once per open.
    dialog.addEventListener('close',unlock);
    // The width sync must run on EVERY open, not only our own trigger path — author script (or any tool)
    // calling showModal() directly deserves the same geometry. <dialog> fires no 'open' event, so watch
    // the attribute; the callback lands on the microtask checkpoint, still before paint. openOn() also
    // syncs synchronously, so the normal path never depends on this timing.
    if(window.MutationObserver){
      new MutationObserver(function(){if(dialog.open)syncPanelWidth(dialog);}).observe(dialog,{attributes:true,attributeFilter:['open']});
    }
    // Build the neutral PANEL + the visible BODY inside the <dialog>, leaving the <dialog> itself a
    // transparent, full-viewport SCROLLER — so a TALL modal scrolls at the SCREEN edge (not inside its
    // body) and the overhanging close is never clipped. The author's class is SPLIT off the <dialog>:
    // WIDTH utilities (w-/max-w-/min-w-) size the panel (whose parent — the dialog — is the definite-width
    // flex container, so % widths resolve stably), everything else + the inline style PAINTS the body
    // (bg/rounded/padding/shadow; an author overflow-hidden clips the card WITHOUT touching the
    // panel-anchored close). Nodes are MOVED, not re-serialized, so listeners / form state / iframes
    // survive. Idempotent (skips if a panel already exists); honours an author-supplied [data-sw-part="body"].
    var panel=childPart(dialog,'panel');
    if(!panel){
      panel=document.createElement('div');
      panel.setAttribute('data-sw-part','panel');
      // Find or create the BODY (the visible card). Content lives in the body; the panel paints nothing.
      var body=childPart(dialog,'body');
      if(body){
        // Author supplied a body part: move it AND any sibling nodes into the panel, preserving order.
        while(dialog.firstChild){panel.appendChild(dialog.firstChild);}
      }else{
        // No body part: wrap ALL authored children in a generated body.
        body=document.createElement('div');body.setAttribute('data-sw-part','body');while(dialog.firstChild){body.appendChild(dialog.firstChild);}
        panel.appendChild(body);
      }
      // SPLIT the author classes: width utilities (with any variant prefix, e.g. sm:w-full) → panel;
      // everything else → body. classList tokenizes robustly; the width regex has NO backslash escape
      // (it lives inside this template literal, where \\s would be mangled). Then the inline style
      // (usually a bg gradient) paints the body too.
      if(dialog.className){
        var wtoks=[],otoks=[],cls=Array.prototype.slice.call(dialog.classList);
        for(var ci=0;ci<cls.length;ci++){
          if(Object.prototype.hasOwnProperty.call(MODAL_DROP_CLASSES,cls[ci]))continue;
          (/^(?:[^:]+:)*(?:w|max-w|min-w)-/.test(cls[ci])?wtoks:otoks).push(cls[ci]);}
        if(wtoks.length){panel.className=wtoks.join(' ');}
        if(otoks.length){body.className=body.className?body.className+' '+otoks.join(' '):otoks.join(' ');}
        dialog.removeAttribute('class');
      }
      var st=dialog.getAttribute('style');
      if(st){body.setAttribute('style',st);dialog.removeAttribute('style');}
      // Land the <dialog>'s open-focus on the TOP of the modal (the panel) so a TALL modal opens at its
      // top — NOT scrolled down to whatever the first focusable content happens to be — and neither the
      // close nor a deep control is ring-highlighted on open. Only when the author hasn't set their own
      // autofocus; tabindex=-1 makes the panel programmatically focusable (Tab still walks into content).
      if(!dialog.querySelector('[autofocus]')){panel.setAttribute('tabindex','-1');panel.setAttribute('autofocus','');}
      dialog.appendChild(panel);
    }
    // Config attrs live on the marker (the wrapper in the legacy form, the <dialog> in the lighter one).
    // Auto close button OVERHANGS the panel's top-right corner, unless opted out with data-closebutton="false".
    // Appended LAST (it's position:absolute, so visually unchanged) so it is NOT the first focusable —
    // the <dialog>'s open-focus then lands on the first CONTENT control instead of the dismiss button.
    if(root.getAttribute('data-closebutton')!=='false'&&!panel.querySelector('[data-sw-part="autoclose"]')){
      var x=document.createElement('button');
      x.type='button';
      // waves ripple on press (the delegated ripple runtime picks late-injected elements up; it SHIPS
      // whenever a modal does — see the effect-runtimes ripple gate). waves-light: the button face is
      // the primary colour, dark in both schemes. The modal CSS's higher-specificity position:absolute
      // beats .waves-effect's position:relative, so the overhang placement is untouched.
      x.className='waves-effect waves-light';
      x.setAttribute('data-sw-part','autoclose');
      x.setAttribute('aria-label',root.getAttribute('data-close-label')||swt('system.close','Close'));
      x.innerHTML=CLOSE_SVG;
      x.addEventListener('click',function(){dialog.close();});
      panel.appendChild(x);
    }
    // Authored close buttons (any number) inside the dialog dismiss too.
    Array.prototype.forEach.call(dialog.querySelectorAll('[data-sw-part="close"]'),function(b){b.addEventListener('click',function(){dialog.close();});});
    // Backdrop click closes unless data-backdrop-close="false".
    if(root.getAttribute('data-backdrop-close')!=='false'){
      dialog.addEventListener('click',function(e){if(e.target===dialog){dialog.close();}});
    }
  }
  function init(){var m=document.querySelectorAll('[data-sw-component="modal"]');if(m.length){ensureScrim();window.addEventListener('resize',queueSync);}Array.prototype.forEach.call(m,enhance);}
  if(document.readyState!=='loading'){init();}else{document.addEventListener('DOMContentLoaded',init);}
})();`;

// --- Tabs --------------------------------------------------------------------
// A tablist + panels (APG Tabs pattern). The JS builds the tablist (creating the
// mount if absent) from each panel's title, wires roving-tabindex + arrow-key
// navigation + aria, slides a floating "magic" selector pill to the active tab,
// and shows one panel at a time. PE-first: with no JS the tablist stays hidden
// and ALL panels render stacked (fully readable content). Styling keys on the
// `data-sw-component="tabs"` marker so `data-sw-block` is NOT required in markup.
const TABS_CSS = [
  // PE-first: any authored tablist stays hidden until the runtime enhances.
  '[data-sw-component="tabs"] [data-sw-part="tablist"]{display:none}',
  // The enhanced tablist is the positioning context for the floating selector pill. Only the two
  // STRUCTURAL declarations live here — the pill is absolutely positioned against this box, and a
  // tablist that is not a flex row cannot lay its buttons out at all.
  '[data-sw-component="tabs"][data-sw-enhanced="true"] [data-sw-part="tablist"]{position:relative;display:flex}',
  // Its LOOK (does the strip wrap, how far apart are the tabs, how much air under it) is a default,
  // not a rule, so it is written at ZERO specificity: any author selector beats it. At the previous
  // (0,3,0) it did not — an author asking for `flex-wrap:nowrap;gap:0;margin:0` on
  // `.their-tabs [data-sw-part="tablist"]` (0,2,0) was silently overruled and got a 16px gap under
  // the tab strip they had explicitly closed up. A platform default no author can beat is a bug.
  ':where([data-sw-component="tabs"][data-sw-enhanced="true"] [data-sw-part="tablist"]){flex-wrap:wrap;gap:.25rem;margin-bottom:1rem}',
  // The "magic" floating background selector — a primary pill the runtime slides to
  // the active tab (transform/width/height set inline from the tab's box). Sits BEHIND
  // the tab labels (z-index:0); zero size until positioned so it never flashes at 0,0.
  '[data-sw-component="tabs"] [data-sw-part="tabindicator"]{position:absolute;top:0;left:0;width:0;height:0;transform:translate(0,0);transition:transform .3s cubic-bezier(.4,0,.2,1),width .3s cubic-bezier(.4,0,.2,1),height .3s cubic-bezier(.4,0,.2,1);pointer-events:none;z-index:0}',
  // Colour + corner only. The zero size is deliberate (the runtime writes the real box inline, so it
  // never flashes at 0,0) and must not be softened, or an author's stray width/height would show it.
  ':where([data-sw-component="tabs"] [data-sw-part="tabindicator"]){border-radius:.5rem;background:var(--sw-color-primary,#0a7a5a)}',
  // Tab buttons: BOLD, default text colour, rounded, above the pill, clipping the ripple.
  '[data-sw-component="tabs"] [data-sw-part="tab"]{position:relative;z-index:1;display:inline-flex;align-items:center;overflow:hidden;cursor:pointer;transition:color .2s ease;-webkit-tap-highlight-color:transparent}',
  // Everything the author might want to say about how a tab LOOKS. `overflow:hidden` stays firm —
  // it is what clips the ripple to the tab — as does the stacking (the pill slides UNDER the label).
  ':where([data-sw-component="tabs"] [data-sw-part="tab"]){gap:.4rem;border:0;background:none;margin:0;padding:.5rem 1rem;border-radius:.5rem;font:inherit;font-weight:700;color:inherit}',
  // A rich-label element (data-sw-part="tabtitle") whose nodes the runtime moves into the
  // tab button. Before enhancement it stays in the panel as that section\'s heading-style
  // label (block + bottom margin so it reads as a heading in the no-JS stack); the runtime
  // removes the wrapper from the panel once it builds the button.
  '[data-sw-component="tabs"] [data-sw-part="tabtitle"]{display:flex;align-items:center}',
  ':where([data-sw-component="tabs"] [data-sw-part="tabtitle"]){gap:.4rem;font-weight:700;margin-block-end:.5rem}',
  // Hover → primary; the active tab (over the primary pill) keeps the on-primary text colour even on hover.
  '[data-sw-component="tabs"] [data-sw-part="tab"]:hover{color:var(--sw-color-primary,#0a7a5a)}',
  '[data-sw-component="tabs"] [data-sw-part="tab"][aria-selected="true"],[data-sw-component="tabs"] [data-sw-part="tab"][aria-selected="true"]:hover{color:var(--sw-color-primary-content,#fff)}',
  // Press ripple ("waves") on the buttons — self-contained so it ships WITH the Tabs bundle (the
  // shared .waves-effect runtime is a separate marker-gated chunk that a tabs-only page doesn't
  // link; its listener is delegated now, but the CSS/JS still wouldn't be present). Primary tint
  // inactive, on-primary tint over the pill.
  '[data-sw-component="tabs"] [data-sw-part="tab"] .sw-ripple{position:absolute;pointer-events:none;transform:scale(0);animation:sw-tab-ripple .6s ease-out forwards}',
  // Tint + corner are decoration; the positioning and the animation ARE the ripple.
  ':where([data-sw-component="tabs"] [data-sw-part="tab"] .sw-ripple){border-radius:9999px;background:color-mix(in srgb,var(--sw-color-primary,#0a7a5a) 28%,transparent)}',
  '[data-sw-component="tabs"] [data-sw-part="tab"][aria-selected="true"] .sw-ripple{background:color-mix(in srgb,var(--sw-color-primary-content,#fff) 50%,transparent)}',
  '@keyframes sw-tab-ripple{to{transform:scale(1);opacity:0}}',
  // One panel at a time once enhanced; reset the UA figure/dl side margins (modern-normalize
  // keeps them — a <figure> panel would otherwise inset its content by 40px).
  '[data-sw-component="tabs"][data-sw-enhanced="true"] [data-sw-part="panel"]:not([data-active]){display:none}',
  ':where([data-sw-component="tabs"] [data-sw-part="panel"]){margin:0}',
  // Automatic + REPEATABLE fade-in: the data-active flip restarts this keyframe every
  // time a panel is selected (not just the first), so each switch fades the panel in.
  '[data-sw-component="tabs"][data-sw-enhanced="true"] [data-sw-part="panel"][data-active]{animation:sw-tab-in .3s ease both}',
  '@keyframes sw-tab-in{from{opacity:0;transform:translateY(.5rem)}to{opacity:1;transform:none}}',
  // Reduced motion: no pill glide, no panel fade (the ripple is JS-gated off too).
  '@media(prefers-reduced-motion:reduce){[data-sw-component="tabs"] [data-sw-part="tabindicator"]{transition:none}[data-sw-component="tabs"][data-sw-enhanced="true"] [data-sw-part="panel"][data-active]{animation:none}}',
].join('');

const TABS_JS = `(function(){
  var uid=0;
  var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Press ripple: build one span sized to cover the button from the press point. Built
  // with createElement + inline numeric styles only — no markup injection from any string.
  function ripple(e){
    if(reduce)return;
    var el=e.currentTarget,rect=el.getBoundingClientRect();
    var x=(e.clientX!=null?e.clientX:rect.left+rect.width/2)-rect.left;
    var y=(e.clientY!=null?e.clientY:rect.top+rect.height/2)-rect.top;
    var size=Math.max(rect.width,rect.height)*2;
    var s=document.createElement('span');
    s.className='sw-ripple';
    s.style.width=s.style.height=size+'px';
    s.style.left=(x-size/2)+'px';s.style.top=(y-size/2)+'px';
    el.appendChild(s);
    var rm=function(){if(s.parentNode)s.parentNode.removeChild(s);};
    s.addEventListener('animationend',rm,{once:true});setTimeout(rm,800);
  }
  function enhance(root){
    if(root.getAttribute('data-sw-enhanced')==='true')return;
    var panels=Array.prototype.slice.call(root.querySelectorAll('[data-sw-part="panel"]'));
    if(panels.length<2)return;
    // The tablist mount is optional in authored markup — create it if absent.
    var tablist=root.querySelector('[data-sw-part="tablist"]');
    if(!tablist){tablist=document.createElement('div');tablist.setAttribute('data-sw-part','tablist');root.insertBefore(tablist,root.firstChild);}
    tablist.setAttribute('role','tablist');
    // The floating "magic" selector pill (positioned behind the tab labels).
    var pill=document.createElement('div');
    pill.setAttribute('data-sw-part','tabindicator');pill.setAttribute('aria-hidden','true');
    tablist.appendChild(pill);
    var gid='sw-tabs-'+(uid++),tabs=[],current=0;
    function movePill(){
      var t=tabs[current];if(!t)return;
      pill.style.width=t.offsetWidth+'px';pill.style.height=t.offsetHeight+'px';
      pill.style.transform='translate('+t.offsetLeft+'px,'+t.offsetTop+'px)';
    }
    function select(i){
      current=i;
      for(var j=0;j<panels.length;j++){
        var on=j===i;
        if(on){panels[j].setAttribute('data-active','');}else{panels[j].removeAttribute('data-active');}
        tabs[j].setAttribute('aria-selected',on?'true':'false');tabs[j].tabIndex=on?0:-1;
      }
      movePill();
    }
    panels.forEach(function(panel,i){
      panel.setAttribute('role','tabpanel');
      var pid=gid+'-p'+i,tid=gid+'-t'+i;
      panel.id=pid;panel.setAttribute('aria-labelledby',tid);
      var btn=document.createElement('button');
      btn.type='button';btn.id=tid;btn.setAttribute('role','tab');btn.setAttribute('data-sw-part','tab');btn.setAttribute('aria-controls',pid);
      // Rich label: a direct-child data-sw-part="tabtitle" holds already-rendered (server
      // -escaped/sanitized) markup — MOVE its nodes into the button (no string is ever parsed
      // into markup, so no XSS sink). data-sw-title is the text fallback + the aria-label.
      var title=null,kids=panel.children;
      for(var k=0;k<kids.length;k++){if(kids[k].getAttribute('data-sw-part')==='tabtitle'){title=kids[k];break;}}
      if(title){
        while(title.firstChild){btn.appendChild(title.firstChild);}
        title.parentNode.removeChild(title);
        // Always give the button an accessible name (icon-only rich titles have no text).
        btn.setAttribute('aria-label',panel.getAttribute('data-sw-title')||('Tab '+(i+1)));
      }else{
        btn.textContent=panel.getAttribute('data-sw-title')||('Tab '+(i+1));
      }
      btn.addEventListener('pointerdown',ripple);
      btn.addEventListener('click',function(){select(i);tabs[i].focus();});
      btn.addEventListener('keydown',function(e){var n=-1;if(e.key==='ArrowRight'){n=(i+1)%tabs.length;}else if(e.key==='ArrowLeft'){n=(i-1+tabs.length)%tabs.length;}else if(e.key==='Home'){n=0;}else if(e.key==='End'){n=tabs.length-1;}if(n>=0){e.preventDefault();select(n);tabs[n].focus();}});
      tablist.appendChild(btn);tabs.push(btn);
    });
    root.setAttribute('data-sw-enhanced','true');
    // Place the pill INSTANTLY on the initial tab (no slide-in from 0,0), then restore the
    // CSS glide one frame later so subsequent tab switches animate.
    pill.style.transition='none';
    select(0);
    requestAnimationFrame(function(){requestAnimationFrame(function(){pill.style.transition='';});});
    // Re-measure the pill when the tab bar reflows (responsive wrap) + after web fonts
    // settle. A ResizeObserver scoped to the tablist avoids leaking a global resize
    // listener per instance (and catches container resizes, not just window resizes).
    var ric;
    function schedule(){clearTimeout(ric);ric=setTimeout(movePill,100);}
    if(typeof ResizeObserver!=='undefined'){new ResizeObserver(schedule).observe(tablist);}
    else{window.addEventListener('resize',schedule);}
    if(document.fonts&&document.fonts.ready&&document.fonts.ready.then){document.fonts.ready.then(movePill);}
  }
  function init(){Array.prototype.forEach.call(document.querySelectorAll('[data-sw-component="tabs"]'),enhance);}
  if(document.readyState!=='loading'){init();}else{document.addEventListener('DOMContentLoaded',init);}
})();`;

// --- Form --------------------------------------------------------------------
// A web form with NO `action=` attribute — submission is JS-only. The handler
// posts the fields as JSON to `data-sw-endpoint` (the SiteWright platform), adds
// a time-trap (`_elapsed` ms since load) the server uses to reject instant bot
// posts, then shows the inline success/error message or follows `data-sw-redirect`.
// PE note: with no JS the form simply cannot submit (no action), by design.
const FORM_CSS = [
  '[data-sw-block="Form"] [data-sw-part="field"]{display:block}',
  ':where([data-sw-block="Form"] [data-sw-part="field"]){margin-bottom:1rem}',
  '[data-sw-block="Form"] [data-sw-part="label"]{display:block}',
  ':where([data-sw-block="Form"] [data-sw-part="label"]){margin-bottom:.25rem;font-size:.875rem}',
  // Field LOOK + full-bleed width are defaults for an otherwise-unstyled field, so they are written
  // at ZERO specificity: a `w-[60%]` (0,1,0) utility on the input has to be able to win. At the
  // previous (0,1,1) it could not — three fields carrying the SAME `w-[60%]` rendered 656/635/620px
  // wide, because each was really at width:100% and then shrunk by whatever its row's label left
  // over. A default an author cannot override is not a default.
  //
  // ★ CHECKBOX / RADIO ARE NOT FIELDS and get NONE of this. They used to receive it and then have it "undone" by
  // a firm `width:auto;padding:0;border-radius:0` at (0,2,1) — which also undid every size the author gave
  // them. On an `appearance:none` control (every daisyUI checkbox / radio / toggle) `width:auto` is ZERO content
  // width, so code-first forms rendered them as 2px bars, and a native box sized `w-5 h-5` lost its width.
  // Lowering the weight would not have helped: daisyUI ships its components in `@layer daisyui.*`, and an
  // unlayered rule beats a layered one whatever its specificity. The only safe amount of platform box styling
  // on these controls is none — they keep their intrinsic size, daisyUI's, or the author's.
  ':where([data-sw-block="Form"] input:not([type=checkbox]):not([type=radio]),[data-sw-block="Form"] textarea,[data-sw-block="Form"] select){width:100%;padding:.5rem .625rem;border:1px solid color-mix(in oklab,var(--sw-color-base-content,#000) 20%,transparent);border-radius:.375rem;font:inherit}',
  // …beyond never shrinking beside a long option label (layout, not look, and zero-weight so `shrink` wins).
  ':where([data-sw-block="Form"] input[type=checkbox],[data-sw-block="Form"] input[type=radio]){flex:none}',
  '[data-sw-block="Form"] fieldset[data-sw-part="field"]{min-inline-size:0}',
  ':where([data-sw-block="Form"] fieldset[data-sw-part="field"]){border:0;padding:0;margin:0 0 1rem}',
  ':where([data-sw-block="Form"] legend[data-sw-part="label"]){padding:0;margin-bottom:.35rem;font-size:.875rem}',
  // option ROWS inside a group sit tight (.25rem); a single-checkbox field keeps the normal field margin.
  '[data-sw-block="Form"] .sw-form-opt{display:flex;align-items:center}',
  ':where([data-sw-block="Form"] .sw-form-opt){gap:.5rem;margin-bottom:.25rem}',
  '[data-sw-block="Form"] .sw-form-check{display:flex;align-items:center}',
  ':where([data-sw-block="Form"] .sw-form-check){gap:.5rem}',
  ':where([data-sw-block="Form"] .sw-form-check [data-sw-part="label"]){margin-bottom:0}',
  // The submit button uses the vendored .btn (rendered with `class="btn btn-primary"`); only the
  // submitting/disabled cursor is kept here.
  '[data-sw-block="Form"] [data-sw-part="submit"][disabled]{cursor:progress}',
  // Honeypot: take it out of the layout + the a11y tree, off-screen (not display:none,
  // which some bots skip). Real users never see or tab to it.
  '[data-sw-block="Form"] [data-sw-part="hp"]{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}',
  ':where([data-sw-block="Form"] [data-sw-part="success"]){color:#0a7a5a;margin-top:.75rem}',
  ':where([data-sw-block="Form"] [data-sw-part="error"]){color:#b00020;margin-top:.75rem}',
].join('');

const FORM_JS = `(function(){
  // CAPTCHA, whichever provider the project configured. The provider is named on the form itself
  // (data-sw-captcha) rather than inferred from a widget class, because reCAPTCHA v3 has NO widget.
  // Each vendor script is injected at most once, and only when a form on this page actually needs it.
  function captchaProvider(form){return form.getAttribute('data-sw-captcha')||'';}
  function siteKeyOf(form){
    var el=form.querySelector('[data-sitekey]');
    return el?el.getAttribute('data-sitekey'):'';
  }
  function loadScript(src,mark){
    if(document.querySelector('script[data-sw-captcha-src="'+mark+'"]'))return;
    var s=document.createElement('script');
    s.src=src;s.async=true;s.defer=true;
    s.setAttribute('data-sw-captcha-src',mark);
    document.head.appendChild(s);
  }
  function ensureCaptcha(){
    var forms=document.querySelectorAll('form[data-sw-captcha]');
    for(var i=0;i<forms.length;i++){
      var p=captchaProvider(forms[i]);
      if(p==='hcaptcha'){if(!window.hcaptcha)loadScript('https://js.hcaptcha.com/1/api.js','hcaptcha');}
      else if(p==='recaptcha-v2'){if(!window.grecaptcha)loadScript('https://www.google.com/recaptcha/api.js','recaptcha');}
      else if(p==='recaptcha-v3'){
        // v3 needs the site key IN THE SCRIPT URL, and it has no widget to read it from later.
        var k=siteKeyOf(forms[i]);
        if(k&&!window.grecaptcha)loadScript('https://www.google.com/recaptcha/api.js?render='+encodeURIComponent(k),'recaptcha-v3-'+k);
      }
    }
  }
  // Resolves this form's captcha token, or rejects so the caller can prompt instead of posting a
  // token-less submission the server would reject anyway (fail-closed on BOTH sides).
  function captchaToken(form){
    var p=captchaProvider(form);
    if(!p)return Promise.resolve(null);
    if(p==='hcaptcha'){
      var h=(window.hcaptcha&&window.hcaptcha.getResponse)?window.hcaptcha.getResponse():'';
      return h?Promise.resolve(null):Promise.reject(new Error('captcha'));
    }
    if(p==='recaptcha-v2'){
      var g=(window.grecaptcha&&window.grecaptcha.getResponse)?window.grecaptcha.getResponse():'';
      return g?Promise.resolve(null):Promise.reject(new Error('captcha'));
    }
    if(p==='recaptcha-v3'){
      // INVISIBLE: no widget, so there is nothing for the visitor to complete and nothing to read
      // back. A fresh token is minted per submit (they expire in two minutes) and written into the
      // hidden field the renderer emitted.
      var key=siteKeyOf(form);
      if(!window.grecaptcha||!window.grecaptcha.execute||!key)return Promise.reject(new Error('captcha'));
      return new Promise(function(res,rej){
        window.grecaptcha.ready(function(){
          window.grecaptcha.execute(key,{action:'submit'}).then(function(t){
            if(!t){rej(new Error('captcha'));return;}
            var f=form.querySelector('input[name="g-recaptcha-response"]');
            if(f)f.value=t;
            res(t);
          },function(){rej(new Error('captcha'));});
        });
      });
    }
    return Promise.resolve(null);
  }
  // Fetch a challenge and scan for its answer. The server publishes sha256(salt + n) for a secret n it
  // chose in [0, maxnumber]; finding n costs maxnumber/2 hashes on average, verifying costs one.
  //
  // ★ REJECTS on failure — it must NOT resolve empty and let the post proceed. The server's response to
  // a missing solution is a SILENT drop returning {ok:true}, which this runtime would then render as the
  // success message: the visitor is thanked and the lead is discarded, every time, with nothing visible
  // anywhere. That is the worst failure this form can have, and it is reachable without any bot:
  // crypto.subtle is undefined outside a SECURE CONTEXT, so a site served over plain http would eat
  // every submission. Failing loudly turns a silent black hole into an error the visitor can act on.
  function powSolve(form){
    if(!form.hasAttribute('data-sw-pow'))return Promise.resolve('');
    if(!window.crypto||!window.crypto.subtle||!window.__swf)return Promise.reject(new Error('pow unavailable'));
    var base=window.__swf(form.getAttribute('data-sw-routed')||'');
    return fetch(base+'/challenge',{headers:{accept:'application/json'}}).then(function(r){
      if(!r.ok)throw new Error('no challenge');
      return r.json();
    }).then(function(c){
      var enc=new TextEncoder(),n=0;
      function step(){
        if(n>c.maxnumber)throw new Error('unsolved');
        return window.crypto.subtle.digest('SHA-256',enc.encode(c.salt+String(n))).then(function(buf){
          var b=new Uint8Array(buf),hex='';
          for(var i=0;i<b.length;i++)hex+=(b[i]<16?'0':'')+b[i].toString(16);
          if(hex===c.challenge)return btoa(JSON.stringify({algorithm:c.algorithm,challenge:c.challenge,salt:c.salt,number:n,signature:c.signature}));
          n++;
          return step();
        });
      }
      return step();
    });
  }
  // The visible LABEL for a control, so the message reads as prose rather than as input names. Tries
  // the associated label element, then an aria-label, then the name — the same order a screen reader
  // would resolve it, so the message says what the visitor saw.
  function labelFor(form,el){
    function clean(t){return t.replace(/\\s+/g,' ').trim().replace(/\\s*\\*$/,'');}
    // A checkbox/radio GROUP is labelled by its fieldset's LEGEND, not by the per-option label —
    // the option text is the VALUE, which is already written on the line. Without this the message
    // says "features: SEO, Hosting", naming the input rather than the question.
    if(el.type==='checkbox'||el.type==='radio'){
      var fs=el.closest?el.closest('fieldset'):null;
      var lg=fs?fs.querySelector('legend'):null;
      if(lg&&lg.textContent)return clean(lg.textContent);
    }
    var id=el.id;
    if(id){
      var l=form.querySelector('label[for="'+(window.CSS&&window.CSS.escape?window.CSS.escape(id):id)+'"]');
      if(l&&l.textContent)return clean(l.textContent);
    }
    var wrap=el.closest?el.closest('label'):null;
    if(wrap&&wrap.textContent)return clean(wrap.textContent);
    return el.getAttribute('aria-label')||el.name||'';
  }
  // Compile the filled form into "Label: value" lines and hand them to WhatsApp. Nothing is posted, so
  // there is no success/failure to report from a server: the visitor's own client takes over, and the
  // inline success panel is shown because the hand-off is all this mode can promise.
  function wireWhatsapp(form,number){
    var success=form.querySelector('[data-sw-part="success"]');
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var lines=[],intro=form.getAttribute('data-sw-wa-intro');
      if(intro)lines.push(intro,'');
      var seen={};
      Array.prototype.forEach.call(form.querySelectorAll('input,textarea,select'),function(el){
        if(!el.name||el.type==='submit'||el.type==='button'||el.type==='hidden')return;
        if((el.type==='checkbox'||el.type==='radio')&&!el.checked)return;
        if(!el.value)return;
        var label=labelFor(form,el);
        // A checkbox GROUP shares one name: join its checked values onto the line already written.
        if(Object.prototype.hasOwnProperty.call(seen,el.name)){
          lines[seen[el.name]]=lines[seen[el.name]]+', '+el.value;
          return;
        }
        seen[el.name]=lines.length;
        lines.push(label?label+': '+el.value:el.value);
      });
      // wa.me wants the number as DIGITS ONLY — a leading '+' makes it 404 rather than open a chat.
      var url='https://wa.me/'+number.replace(/[^0-9]/g,'')+'?text='+encodeURIComponent(lines.join('\\n'));
      window.open(url,'_blank','noopener');
      var redirect=form.getAttribute('data-sw-redirect');
      if(redirect){window.location.assign(redirect);return;}
      form.reset();
      if(success)success.hidden=false;
      form.setAttribute('data-sw-submitted','true');
    });
  }
  function enhance(form){
    // contactPhp keeps a same-origin relative endpoint; a platform-routed form carries only its id and
    // the URL is assembled by the blob renderDocument emits, so it never sits in the markup.
    var endpoint=form.getAttribute('data-sw-endpoint');
    if(!endpoint){var fid=form.getAttribute('data-sw-routed');if(fid&&window.__swf)endpoint=window.__swf(fid);}
    // WHATSAPP hand-off: there is no endpoint by design. Compile the filled fields into a message and
    // open wa.me, the same shape the mini-shop's whatsapp channel uses for a cart. Wired BEFORE the
    // endpoint bail-out below, which would otherwise leave this form inert.
    var waNumber=form.getAttribute('data-sw-whatsapp');
    if(waNumber){wireWhatsapp(form,waNumber);return;}
    if(!endpoint)return;
    var started=Date.now();
    // INTERACTION EVIDENCE — see INTERACTION_FIELD. Counts TRUSTED events only (isTrusted is false for
    // anything dispatched by a script), plus how many distinct named fields were touched. Passive
    // listeners so none of this can delay or block the visitor's typing or scrolling.
    var ixPointer=0,ixKey=0,ixFields={};
    function ixNote(e,kind){
      if(!e||e.isTrusted===false)return;
      if(kind==='p')ixPointer++;else ixKey++;
      var t=e.target;
      if(t&&t.name)ixFields[t.name]=1;
    }
    form.addEventListener('pointerdown',function(e){ixNote(e,'p');},{passive:true});
    form.addEventListener('touchstart',function(e){ixNote(e,'p');},{passive:true});
    form.addEventListener('keydown',function(e){ixNote(e,'k');},{passive:true});
    // The 'input' event catches what neither of the above does: browser AUTOFILL, and a paste from the
    // context menu. Counting it as key-ish evidence is what keeps autofill users from looking like bots.
    // (No backticks in this comment: it lives inside a template literal.)
    form.addEventListener('input',function(e){ixNote(e,'k');},{passive:true});
    var success=form.querySelector('[data-sw-part="success"]');
    var error=form.querySelector('[data-sw-part="error"]');
    var submit=form.querySelector('[data-sw-part="submit"]');
    // A required checkbox GROUP has no native "at least one" rule — enforce it via constraint validation so
    // the browser blocks + focuses the group on submit (custom validity on the first box in each group).
    var groupSyncs=[];
    Array.prototype.forEach.call(form.querySelectorAll('fieldset[data-sw-required]'),function(fs){
      var boxes=fs.querySelectorAll('input[type="checkbox"]');
      if(!boxes.length)return;
      function sync(){
        var any=false;Array.prototype.forEach.call(boxes,function(b){if(b.checked)any=true;});
        boxes[0].setCustomValidity(any?'':'Please select at least one option.');
      }
      Array.prototype.forEach.call(boxes,function(b){b.addEventListener('change',sync);});
      groupSyncs.push(sync);sync();
    });
    // form.reset() (the no-redirect success path) + any reset button unchecks boxes WITHOUT firing 'change',
    // so re-sync AFTER the reset default action (setTimeout, since 'reset' fires BEFORE controls clear) — else
    // a group that was valid at submit stays "valid" with nothing checked on the next submit.
    if(groupSyncs.length){form.addEventListener('reset',function(){setTimeout(function(){for(var i=0;i<groupSyncs.length;i++){groupSyncs[i]();}},0);});}
    form.addEventListener('submit',function(e){
      e.preventDefault();
      if(error)error.hidden=true;
      var data={};
      Array.prototype.forEach.call(form.querySelectorAll('input,textarea,select'),function(el){
        if(!el.name||el.type==='submit'||el.type==='button')return;
        if((el.type==='checkbox'||el.type==='radio')&&!el.checked)return; // only CHECKED options count
        if(el.type==='checkbox'&&Object.prototype.hasOwnProperty.call(data,el.name)){
          // a checkbox GROUP (several boxes share a name) collects into an array; the endpoint joins them
          if(!Array.isArray(data[el.name]))data[el.name]=[data[el.name]];
          data[el.name].push(el.value);
        }else{
          data[el.name]=el.value;
        }
      });
      data['_elapsed']=String(Date.now()-started);
      var ixCount=0;for(var k in ixFields){if(Object.prototype.hasOwnProperty.call(ixFields,k))ixCount++;}
      data['_ix']=ixPointer+'.'+ixKey+'.'+ixCount;
      if(submit)submit.disabled=true;
      // PROOF OF WORK, when this form asks for it. Solved AT SUBMIT rather than on load: the visitor is
      // already waiting for a round-trip and the button already reads as busy, so the hashing hides
      // inside a wait that existed anyway — and doing it on load would burn CPU on every page view of a
      // form nobody fills in. Main thread on purpose: a Worker needs its own asset and a CSP widening
      // (worker-src), and the difficulty is sized so the wait stays short.
      // CAPTCHA first: an interactive widget (hCaptcha, reCAPTCHA v2) has already injected its token
      // into a field the collector picked up, so this only checks it was actually solved. reCAPTCHA v3
      // has no widget — it MINTS a token here, per submit, because v3 tokens expire in two minutes and
      // one fetched on page load would be stale by the time a visitor finished typing.
      captchaToken(form).then(function(tok){
        if(tok)data['g-recaptcha-response']=tok;
        return powSolve(form);
      }).then(function(pow){
        if(pow)data['_pow']=pow;
        return fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
      }).then(function(res){
        if(!res.ok)throw new Error('bad status');
        var redirect=form.getAttribute('data-sw-redirect');
        if(redirect){window.location.assign(redirect);return;}
        form.reset();
        if(success)success.hidden=false;
        form.setAttribute('data-sw-submitted','true');
      }).catch(function(err){
        // Name the captcha specifically: "something went wrong" in front of an unticked checkbox is
        // the difference between a visitor fixing it in two seconds and giving up on the form.
        if(error){
          if(err&&err.message==='captcha')error.textContent='Please complete the captcha.';
          error.hidden=false;
        }
      }).then(function(){
        if(submit)submit.disabled=false;
      });
    });
  }
  function init(){ensureCaptcha();Array.prototype.forEach.call(document.querySelectorAll('form[data-sw-component="form"]'),enhance);}
  if(document.readyState!=='loading'){init();}else{document.addEventListener('DOMContentLoaded',init);}
})();`;

// --- DateTimePicker ----------------------------------------------------------
// Vanilla Calendar Pro-powered date / range / datetime / time picker. data-mode="range" shows a
// DUAL-PANEL two-month view. PE-first: the marker sits on a plain text <input>, so with no JS it
// stays a usable, submittable text field; the runtime upgrades it into the popup picker (or an
// inline calendar when the marker is on a block element).
//
// We ship the vendor's POLISHED index.css (layout + its light theme — compact rounded cells, a clean
// header, muted weekday/weekend accents, a soft popup shadow) so the picker looks finished, then
// RECOLOUR its cyan accent to the site CI primary. The recolours are broad `!important` rules: they
// beat the vendor's (non-important) theme rules regardless of how deeply compound those selectors are
// (weekend/holiday/other-month variants), so every selected day / range band / today / month-year
// selection takes the brand colour. We also adopt the body font, lift the popup above sticky chrome,
// and add a fade+rise OPEN ANIMATION (the vendor toggles the popup via opacity, so a transition
// animates it) — dropped under prefers-reduced-motion. The runtime picks light or dark from the site's
// surface token and follows a live theme flip; the DARK theme is painted from the site's tokens below.
//
// DARK = the SITE's dark, not the vendor's. The vendor dark theme is a fixed slate palette (a #0f172a
// navy surface, white + slate text) that sat on a SiteWright dark page as a foreign box. Every colour
// in it reads a `--vc-*` custom property with that slate as the fallback, so we feed those properties
// from the site tokens: the surface IS --sw-color-base-100, the text IS --sw-color-base-content, and
// the vendor's slate steps become content-into-surface mixes of the same strength (hover 10%, edges
// 18%, disabled 30%, other-month 45%, muted 60%, soft 75%). Scoped to [data-vc-theme=dark] ONLY — the
// light theme reads the very same property names, and stays exactly the vendor's.
const vcMix = (pct: number): string =>
  `color-mix(in srgb,var(--sw-color-base-content,#fff) ${pct}%,var(--sw-color-base-100,#0f172a))`;
const VC_DARK_TOKENS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['var(--sw-color-base-100,#0f172a)', ['bg', 'months-years-bg', 'date-bg', 'date-weekend-outside-bg', 'time-input-bg', 'time-range-bg']],
  [
    'var(--sw-color-base-content,#fff)',
    ['color', 'header-color', 'title-color', 'months-years-color', 'week-day-color', 'week-number-color', 'week-numbers-title-color', 'date-color', 'date-color-hover', 'date-popup-color', 'time-input-color', 'time-separator-color'],
  ],
  [
    vcMix(10),
    ['months-years-bg-hover', 'date-bg-hover', 'date-hover-bg', 'date-today-bg', 'date-weekend-bg-hover', 'date-weekend-hover-bg', 'date-weekend-outside-bg-hover', 'date-weekend-outside-hover-bg', 'date-range-middle-outside-bg', 'date-popup-bg', 'date-range-tooltip-bg', 'time-border-color', 'time-range-thumb-bg'],
  ],
  [vcMix(18), ['date-hover-edge-bg', 'date-weekend-hover-edge-bg', 'date-selected-outside-bg', 'time-input-bg-hover']],
  [
    vcMix(30),
    ['title-color-disabled', 'months-years-color-disabled', 'date-disabled-color', 'date-weekend-disabled-color', 'date-weekend-disabled-outside-color', 'date-weekend-today-disabled-color', 'time-range-track-color'],
  ],
  [vcMix(45), ['date-outside-color', 'date-today-outside-color', 'date-weekend-outside-color', 'collapse-color', 'time-range-thumb-border']],
  [vcMix(60), ['title-color-hover', 'time-keeping-color', 'date-weekend-today-outside-color']],
  [
    vcMix(75),
    ['week-day-color-hover', 'week-number-color-hover', 'date-weekend-outside-color-hover', 'date-selected-outside-color', 'date-range-middle-outside-color', 'date-range-tooltip-color', 'time-keeping-color-hover', 'time-range-thumb-border-hover'],
  ],
];
// Each mix is computed ONCE on the calendar root (`--sw-vc-<n>`) and the vendor properties point at it,
// so the rule stays small; custom properties inherit, so every cell inside the calendar picks them up.
const VC_DARK_CSS =
  '.vc[data-vc-theme=dark]{' +
  VC_DARK_TOKENS.map(([value, names], i) => `--sw-vc-${i}:${value};${names.map((n) => `--vc-${n}:var(--sw-vc-${i})`).join(';')}`).join(';') +
  '}' +
  // The popup's surface now equals the page's, and the vendor's 10%-black shadow vanishes on a dark
  // page, so give the dark popup a hairline edge + a deeper shadow to lift it off the content.
  `[data-vc-theme=dark].vc[data-vc-input]{box-shadow:0 0 0 1px ${vcMix(18)},0 10px 24px rgba(0,0,0,.45)}`;

const DATETIMEPICKER_CSS = [
  // The enhanced input reads as clickable (the picker opens on focus/click).
  ':where(input[data-sw-component="datetimepicker"][data-sw-enhanced="true"]){cursor:pointer}',
  DATETIMEPICKER_VENDOR_CSS,
  VC_DARK_CSS,
  // Adopt the site body font; lift the input-mode popup above sticky chrome.
  '.vc{font-family:var(--sw-font-body,ui-sans-serif,system-ui,sans-serif)}',
  '.vc[data-vc-input]{z-index:1000}',
  // OPEN ANIMATION: the vendor hides the popup with opacity:0 (not display:none), so a transition on
  // the shown vs hidden state animates it — fade in with a small rise + scale.
  '.vc[data-vc-input]{transition:opacity .18s ease,transform .18s ease;transform-origin:top center}',
  '.vc[data-vc-input][data-vc-calendar-hidden]{transform:translateY(-6px) scale(.985)}',
  // When the popup opens ABOVE the input (vendor sets data-vc-position=top near the viewport bottom),
  // flip the animation so it still rises out FROM the input instead of away from it.
  '.vc[data-vc-input][data-vc-position=top]{transform-origin:bottom center}',
  '.vc[data-vc-input][data-vc-position=top][data-vc-calendar-hidden]{transform:translateY(6px) scale(.985)}',
  // --- Recolour the vendor cyan accent → CI primary (broad !important beats its theme rules) ---
  // Selected day(s): single, range endpoints, multiple set — solid primary, white text.
  '[data-vc-theme] .vc-date[data-vc-date-selected] .vc-date__btn{background-color:var(--sw-color-primary,#0a7a5a)!important;color:#fff!important}',
  // Range MIDDLE days: a lighter brand band (the vendor marks them data-vc-date-selected="middle").
  // Text fallback is currentColor (the theme's own text) so it stays legible on the dark theme too,
  // even if --sw-color-base-content is out of scope.
  '[data-vc-theme] .vc-date[data-vc-date-selected="middle"] .vc-date__btn{background-color:color-mix(in srgb,var(--sw-color-primary,#0a7a5a) 16%,transparent)!important;color:var(--sw-color-base-content,currentColor)!important}',
  // Range hover-preview band while dragging the second endpoint.
  '[data-vc-theme] .vc-date[data-vc-date-hover] .vc-date__btn{background-color:color-mix(in srgb,var(--sw-color-primary,#0a7a5a) 16%,transparent)!important;color:var(--sw-color-base-content,currentColor)!important}',
  // Today: brand text (the vendor uses its cyan here).
  '[data-vc-theme] .vc-date[data-vc-date-today] .vc-date__btn{color:var(--sw-color-primary,#0a7a5a)!important}',
  // Neutralise the vendor's RED weekends → the calendar's own neutrals, so the CI primary stays the
  // single accent (cleaner + brand-owned), in BOTH light and dark. Headers match the normal weekday
  // header per theme (light #64748b / dark the site's text token). The weekend day numbers use `inherit`
  // so they take the calendar's theme text colour automatically (dark text on light, light text on dark)
  // — matching the normal days — excluding selected (stay white), today (stays primary), and other-month
  // (stay muted).
  '[data-vc-theme=light] .vc-week__day[data-vc-week-day-off]{color:#64748b!important}',
  '[data-vc-theme=dark] .vc-week__day[data-vc-week-day-off]{color:var(--sw-color-base-content,#fff)!important}',
  '[data-vc-theme] .vc-date[data-vc-date-weekend]:not([data-vc-date-selected]):not([data-vc-date-today]):not([data-vc-date-month="next"]):not([data-vc-date-month="prev"]) .vc-date__btn{color:inherit!important}',
  // TIME-ONLY mode (data-mode="time" → layout is just the time control): the time block is the popup's
  // FIRST child, so drop the calendar-separator border + top spacing it carries when it sits under a
  // calendar (datetime mode keeps them — there the time block is not first-child). VCP 3.1.0: in
  // time-only the .vc root's first child is [data-vc=time] — re-verify if bumping vanilla-calendar-pro.
  '[data-vc=time]:first-child{margin-top:0;padding-top:0;border-width:0}',
  // Month / year drill-in grid: the selected month/year cell = primary.
  '[data-vc-theme] [data-vc-months-month][aria-selected="true"],[data-vc-theme] [data-vc-years-year][aria-selected="true"]{background-color:var(--sw-color-primary,#0a7a5a)!important;color:#fff!important}',
  // Brand-coloured time slider thumbs.
  '.vc input[type=range]{accent-color:var(--sw-color-primary,#0a7a5a)}',
  // Reduced motion: no open/hover transitions.
  '@media (prefers-reduced-motion:reduce){.vc,.vc *{transition:none}}',
].join('');
const DATETIMEPICKER_JS = DATETIMEPICKER_RUNTIME_JS;

// --- ImageMap -------------------------------------------------------------
// Interactive hotspot map: an image (or SVG) with polygon/rect/oval/spot regions that highlight,
// open tooltips, switch "artboards" (floors/layers) and zoom. The authored contract is the marker
// plus a `<script type="application/json" data-sw-part="config">` payload — data, never code.
//
// The runtime's own stylesheet (all `sw-imap-*`) comes from the bundle; the rules after it adopt
// the site's identity so a map doesn't read as a foreign widget. They are deliberately narrow —
// the vendor sheet owns layout and interaction states, we only re-skin type and accent.
const IMAGE_MAP_CSS = [
  // Until the runtime has a usable config the root is just its no-JS fallback; give it no box of
  // its own so an <img> inside lays out normally.
  '[data-sw-component="image-map"]{position:relative}',
  IMAGE_MAP_VENDOR_CSS,
  // Adopt the site body font across the map chrome (object list, search, tooltips).
  '.sw-imap-container,.sw-imap-tooltips-container{font-family:var(--sw-font-body,ui-sans-serif,system-ui,sans-serif)}',
  // Brand the interactive chrome: zoom/fullscreen buttons, the artboard select and the object
  // list's hover/active states pick up the CI primary instead of the vendor's neutral blue.
  '.sw-imap-ui-element:hover{border-color:var(--sw-color-primary,#0a7a5a)}',
  '.sw-imap-search-box-input-wrap:focus-within{border-color:var(--sw-color-primary,#0a7a5a)}',
  '.sw-imap-list-item:hover,.sw-imap-list-item.is-active{color:var(--sw-color-primary,#0a7a5a)}',
  // The map is a pointer-driven surface; keyboard users reach hotspots through the object list.
  // Keep a visible focus ring on every control rather than the vendor's outline:none.
  '.sw-imap-ui-element:focus-visible,.sw-imap-list-item:focus-visible{outline:2px solid var(--sw-color-primary,#0a7a5a);outline-offset:2px}',
  // HOVER MOTION. The vendor transitions `all` in 150ms on the hotspot element, which covers a rect,
  // an oval and a dot. A POLYGON's paint lives on the <polygon> INSIDE its svg, and that child has no
  // transition of its own — so a polygon's hover state snapped while every other shape eased. Name
  // the paint properties on the child, and lengthen the whole thing enough to read as motion.
  '.sw-imap-object{transition-duration:.28s}',
  // Tooltip motion: the vendor animates opacity/transform over 200ms with a curve that starts
  // fast, so a fade barely registers. A slightly longer ease-out is what makes it read as
  // ARRIVING rather than appearing. Named properties only — `all` would also animate the
  // left/top the positioner writes, and the tooltip would visibly slide from its last spot.
  // ★ Two classes, matching the vendor's own `.sw-imap-tooltip-wrap .sw-imap-tooltip` — a single
  // class LOSES to it and the override silently does nothing (measured: still 0.2s).
  '.sw-imap-tooltip-wrap .sw-imap-tooltip{transition-duration:.34s;transition-timing-function:cubic-bezier(.16,1,.3,1)}',
  '.sw-imap-object-poly polygon{transition:fill .28s cubic-bezier(.4,0,.2,1),stroke .28s cubic-bezier(.4,0,.2,1),stroke-width .28s cubic-bezier(.4,0,.2,1)}',
  // PULSING DOT. A ring that grows out of the dot and fades, on the dot's OWN border colour, so it
  // reads as the border pulsing rather than as a separate decoration. `inset:0` + `border-radius`
  // and `border-color` inherited means it tracks whatever size and colour the author picks.
  '.sw-imap-object-pulse::after{content:"";position:absolute;inset:0;border-radius:inherit;' +
    'border:2px solid;border-color:inherit;pointer-events:none;' +
    'animation:sw-imap-pulse 2s cubic-bezier(.22,.61,.36,1) infinite}',
  '@keyframes sw-imap-pulse{0%{transform:scale(1);opacity:.85}70%{opacity:0}100%{transform:scale(2.6);opacity:0}}',
  // Reduced motion: the pageload stagger, zoom easing, tooltip fades and the dot pulse all stand down.
  '@media (prefers-reduced-motion:reduce){.sw-imap-container *,.sw-imap-tooltips-container *{transition-duration:0s!important;animation:none!important}}',
].join('');
const IMAGE_MAP_JS = IMAGE_MAP_RUNTIME_JS;

// Registry keyed by block `type`. Only blocks with behavior/styling belong here
// (child blocks like Slide/LightboxItem/Tab are styled by their
// parent's entry — no entry of their own). Insertion order = bundle order.
const COMPONENTS = new Map<string, ComponentAsset>([
  ['Carousel', { css: CAROUSEL_CSS, js: CAROUSEL_JS }],
  ['Lightbox', { css: LIGHTBOX_CSS, js: LIGHTBOX_JS }],
  ['Modal', { css: MODAL_CSS, js: MODAL_JS }],
  ['Banner', { css: BANNER_CSS, js: BANNER_JS }],
  ['Tabs', { css: TABS_CSS, js: TABS_JS }],
  ['Form', { css: FORM_CSS, js: FORM_JS }],
  ['DateTimePicker', { css: DATETIMEPICKER_CSS, js: DATETIMEPICKER_JS }],
  ['ShaderBg', { css: SHADER_BG_CSS, js: SHADER_BG_JS }],
  ['ImageMap', { css: IMAGE_MAP_CSS, js: IMAGE_MAP_JS }],
  ['Search', { css: SEARCH_CSS, js: SEARCH_JS }],
  ['SocialFeed', { css: SOCIAL_FEED_CSS, js: SOCIAL_FEED_JS }],
]);

/** Block types that are interactive components (have bundled CSS/JS). */
export const COMPONENT_TYPES: ReadonlySet<string> = new Set(COMPONENTS.keys());

/**
 * `data-sw-component` attribute NAME → component block `type`. MUST stay in sync with the names
 * the components above expect on their root marker.
 */
const COMPONENT_NAME_TO_TYPE: ReadonlyMap<string, string> = new Map([
  ['carousel', 'Carousel'],
  ['lightbox', 'Lightbox'],
  ['modal', 'Modal'],
  ['banner', 'Banner'],
  ['tabs', 'Tabs'],
  ['form', 'Form'],
  ['datetimepicker', 'DateTimePicker'],
  ['shader-bg', 'ShaderBg'],
  ['image-map', 'ImageMap'],
  ['search', 'Search'],
  ['social-feed', 'SocialFeed'],
]);

const COMPONENT_MARKER_RE = /data-sw-component="([a-z-]+)"/g;

/**
 * The distinct component block types referenced by `data-sw-component="…"` markers in a rendered /
 * CODE-FIRST Handlebars source string. Pages render from `source`, so this string scan ships the
 * component's CSS/JS the same way animations/lazyload/ripple are detected (a literal-marker scan over
 * page sources, skeleton slots, and snippets). Empty for component-free source.
 */
export function componentTypesInSource(
  html: string | null | undefined,
  /**
   * Ids of the project's forms that contain a `date`/`time`/`datetime` field, i.e. the ones whose
   * rendered markup will carry a DateTimePicker marker. Pass it to ship that runtime ONLY on pages
   * whose form actually needs it. OMIT it and any form reference pulls the picker in: a caller with
   * no form context should cost a page one extra chunk, never a dead widget.
   */
  pickerFormIds?: ReadonlySet<string>,
): string[] {
  if (typeof html !== 'string' || html.length === 0) return [];
  const seen = new Set<string>();
  for (const match of html.matchAll(COMPONENT_MARKER_RE)) {
    const name = match[1];
    if (!name) continue;
    const type = COMPONENT_NAME_TO_TYPE.get(name);
    if (type) seen.add(type);
  }
  let formByReference = false;
  for (const { token, type } of REFERENCE_EMBEDS) {
    if (referenceEmbedRe(token).test(html)) {
      seen.add(type);
      if (type === 'Form') formByReference = true;
    }
  }
  // The picker is emitted INSIDE a form, so it has no reference spelling of its own to scan for.
  // Only the REFERENCE path needs this: source that already contains rendered form markup would
  // equally contain the rendered picker marker, which the marker scan above has already caught.
  if (formByReference && formNeedsPicker(html, pickerFormIds)) seen.add('DateTimePicker');
  return [...seen];
}

/** Every form id this source references, from either spelling. */
function referencedFormIds(html: string): string[] {
  const ids: string[] = [];
  for (const m of html.matchAll(/(?:\{\{\s*sw-form\s+|data-sw-form\s*=\s*)["']([^"']+)["']/g)) ids.push(m[1]!);
  return ids;
}

function formNeedsPicker(html: string, pickerFormIds?: ReadonlySet<string>): boolean {
  // Duck-typed, not just null-checked: `sources.flatMap(componentTypesInSource)` hands this the ARRAY
  // INDEX as the second argument, which is a perfectly ordinary way to call it and would otherwise
  // throw on the second element. A non-Set means "no form context", same as omitting it.
  if (typeof pickerFormIds?.has !== 'function') return true; // → over-ship rather than break
  const ids = referencedFormIds(html);
  // A form referenced in a way we could not read an id from (an unusual spelling) is treated as
  // "might need it" for the same reason.
  return ids.length === 0 || ids.some((id) => pickerFormIds.has(id));
}

/** True when a form definition contains a field the DateTimePicker runtime has to enhance. */
export function formHasPickerField(form: { fields?: ReadonlyArray<{ type?: string }> } | undefined): boolean {
  return (form?.fields ?? []).some((f) => f.type === 'date' || f.type === 'time' || f.type === 'datetime');
}

/**
 * Components embedded BY REFERENCE — `{{sw-x "id"}}` or an authored `data-sw-x="id"`.
 *
 * ★ THESE MUST BE LISTED HERE OR THEY SHIP NO RUNTIME. Such a component gains its
 * `data-sw-component` marker only at RENDER time (the form-embed / image-map-embed pass), and the
 * publish path scans page SOURCES — so a source scan sees no marker, no chunk is emitted and no
 * script is linked. The page still renders the component's no-JS fallback, which is why the failure
 * looks like "the image is there but nothing is interactive" rather than like an error.
 *
 * Adding a `{{sw-*}}` helper that emits `data-sw-component` means adding a row here;
 * `components.test.ts` renders each helper and fails if its marker isn't reachable from the source.
 */
const REFERENCE_EMBEDS: ReadonlyArray<{ token: string; type: string }> = [
  { token: 'sw-form', type: 'Form' },
  { token: 'sw-imagemap', type: 'ImageMap' },
  // `{{sw-search}}` emits data-sw-component at render time; the publish path scans SOURCES.
  { token: 'sw-search', type: 'Search' },
  // `{{#sw-feed}}` (a block helper, hence the `#`) emits data-sw-component at render time too.
  { token: 'sw-feed', type: 'SocialFeed' },
];

/**
 * Anchored to the two real spellings (helper call / attribute) so prose — or a future `sw-formatter`
 * helper — cannot over-ship a component's assets.
 */
function referenceEmbedRe(token: string): RegExp {
  return new RegExp(`(?:\\{\\{~?#?\\s*|data-)${token}\\b`);
}

/**
 * Component types whose stylesheet keys on `[data-sw-block="<Type>"]` (Carousel, Lightbox, Form) — as
 * opposed to the ones that key on `[data-sw-component="<name>"]` directly (Banner, Tabs, Modal, …) and
 * so need no paired block attribute. DERIVED from each component's own CSS so this can never drift as
 * components are added or re-keyed. Used by {@link addComponentBlockMarkers}.
 */
const BLOCK_KEYED_TYPES: ReadonlySet<string> = new Set(
  [...COMPONENTS].filter(([type, asset]) => asset.css.includes(`[data-sw-block="${type}"]`)).map(([type]) => type),
);

/**
 * Pair a `data-sw-component="<name>"` marker with the `data-sw-block="<Type>"` attribute its stylesheet
 * keys on, when (and only when) that component is BLOCK-KEYED (Carousel, Lightbox, Form) and the tag
 * lacks it. For those, `data-sw-component` ships the CSS/JS (via {@link componentTypesInSource}) + is what
 * the runtime enhances, while `data-sw-block` is the CSS selector target — part layout, control chrome,
 * and the visually-hidden `.sw-sr-only` live region. Source that writes ONLY `data-sw-component` (an easy
 * miss when authoring a clone) would otherwise render the component with NONE of its stylesheet applied:
 * an on-screen "Slide x of y" live region, unsized slides, inert controls left visible. Every seed page /
 * snippet / widget already authors both; this makes the single-attribute form work too. Component-keyed
 * components (Banner/Tabs/Modal/…) are left untouched — their CSS needs no block attribute. Idempotent
 * (skips a tag that already has `data-sw-block`) and a no-op for component-free markup. Runs as a
 * renderTemplate post-pass so BOTH the preview and publish paths get it (no drift).
 */
export function addComponentBlockMarkers(html: string): string {
  if (typeof html !== 'string' || html.indexOf('data-sw-component=') === -1) return html;
  return html.replace(/<[a-zA-Z][^>]*\bdata-sw-component="([a-z-]+)"[^>]*>/g, (tag: string, name: string) => {
    let out = tag;
    // ★ A BANNER ALWAYS SHIPS HIDDEN. The attribute is documented as the author's job, and forgetting
    // it fails in a confusing direction: the banner renders immediately at the default bottom-right
    // position, as a card floating over the page that cannot be dismissed until JS loads. That reads
    // as "the banner component is broken" rather than "an attribute is missing". Nothing is lost by
    // supplying it — the banner stylesheet hides `[hidden]` and the runtime removes the attribute to
    // reveal, so a server-visible banner is never what anyone wanted, and with no JS there is nothing
    // to dismiss it with. Injecting here rather than validating means it also fixes hand-authored
    // markup, imported pages, and every page already stored, without touching anyone's source.
    if (name === 'banner' && !/\shidden(?=[\s/>=])/i.test(out)) {
      out = out.replace(`data-sw-component="${name}"`, `data-sw-component="${name}" hidden`);
    }
    const type = COMPONENT_NAME_TO_TYPE.get(name);
    if (!type || !BLOCK_KEYED_TYPES.has(type) || /\bdata-sw-block\s*=/.test(out)) return out;
    return out.replace(`data-sw-component="${name}"`, `data-sw-component="${name}" data-sw-block="${type}"`);
  });
}

/**
 * Bundles the CSS + JS for the given component types into single strings (deduped,
 * in stable registry order). Unknown types are ignored. Empty when none are used,
 * so callers ship nothing for sites that use no components.
 */
export function componentAssets(types: Iterable<string>): { css: string; js: string } {
  const want = new Set(types);
  const css: string[] = [];
  const js: string[] = [];
  for (const [type, asset] of COMPONENTS) {
    if (!want.has(type)) continue;
    if (asset.css) css.push(asset.css);
    if (asset.js) js.push(asset.js);
  }
  return { css: css.join('\n'), js: js.join('\n') };
}

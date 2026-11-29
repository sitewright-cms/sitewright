import { shopOrderFormId } from '@sitewright/schema';
import { SPAM_GUARD_JS } from './spam-guard-runtime.js';
// MINI SHOP — a first-party, dependency-free shopping-cart runtime for PUBLISHED
// static sites.
//
// The cart is FRONT-END only: it lives in `localStorage`, and on checkout it hands its
// contents to a submission CHANNEL — a WhatsApp / mailto deep link, or a payment link.
// There is NO server-side cart and NO payment capture; the submitted cart is an order
// INQUIRY and the prices are NON-AUTHORITATIVE (client-tamperable). The merchant confirms
// price + availability and collects payment out-of-band. (PR-2 adds a Form channel.)
//
// Same "only-used-ships" discipline as components.ts / animations.ts / lazyload.ts: this
// module ships its CSS + a `cart.js` file ONLY when a page actually uses the cart (the
// `data-sw-cart` marker, emitted by the {{sw-cart}} / {{sw-add-to-cart}} helpers). It is
// first-party, audited, static code — tenants supply only DATA (product fields, currency,
// channel config) through escaped attributes; never JavaScript.
//
// Invariants (the security contract a reviewer should check):
// - Cart DATA reaches the DOM only via `textContent` / `setAttribute` — NEVER `innerHTML`
//   (the structure is built with `createElement`), so a product name can't inject markup.
// - Deep-link payloads are `encodeURIComponent`-escaped; a `payment` channel URL is
//   re-checked to be `https://` immediately before `window.open` (defence-in-depth on top
//   of the schema's https-only validation). All external opens use `noopener`.
// - `localStorage` access is wrapped in try/catch (sandboxed preview / disabled storage)
//   and the stored cart is re-validated on read: qty is a bounded integer, price a finite
//   non-negative number, with caps on distinct lines and per-line quantity.
// - The storage key is namespaced per SITE (derived from this script's own URL), so two
//   published sites sharing an origin (e.g. `/sites/<a>/` and `/sites/<b>/`) never share a
//   cart, while every page of one site does.
// - PE note: the cart needs JS to function (a static order form has no client state), so
//   with no JS there is simply no cart UI — by design, like the Form block's JS-only submit.
// Only-used-ships detection. The rendered marker is `data-sw-cart` / `data-sw-cart-add`, but a
// code-first SOURCE (or a skeleton slot) contains the HELPER call `{{sw-cart}}` / `{{sw-add-to-cart}}`
// — the attribute only appears AFTER Handlebars runs (cf. animations.ts: a marker written via a helper
// isn't detected). So we match two substrings that cover every form: `sw-cart` (covers `{{sw-cart}}`,
// `data-sw-cart`, and `data-sw-cart-add`) and `sw-add-to-cart` (covers `{{sw-add-to-cart}}`). A stray
// prose match only over-ships a few KB — benign, like the other runtimes.
/**
 * The attribute the `{{sw-add-to-cart}}` helper puts on a buy button.
 *
 * ★ Exported so the publish-time catalog harvest reads the SAME name the helper writes and the
 * runtime binds to. A private copy on the build side would drift, and the failure would be silent —
 * a SKU that renders a buy button and cannot be priced. (Same reasoning as search-index.ts keeping
 * its tokenizer and file format in this package.)
 */
export const CART_ADD_MARKER = 'data-sw-cart-add';

/**
 * ★★ THE PART CONTRACT — the vocabulary an AUTHORED cart drawer binds to.
 *
 * The cart runtime used to CONSTRUCT its whole drawer: nothing an author wrote could participate, so
 * the only way to change the markup was to not use the cart. Now the mount DESCRIBES ITSELF:
 *
 *  - an **empty** mount (a bare `{{sw-cart}}`, which is every existing site) gets the platform
 *    default built exactly as before — no migration, no behaviour change;
 *  - a mount that already contains **any** `[data-sw-part]` is AUTHORED, and the runtime binds to
 *    what it finds and builds nothing. A part the author left out is a feature they left out.
 *
 * Self-describing rather than flagged, because a flag is a second thing to keep in step with the
 * markup it describes. And both halves are predictable, which matters more here than purity: an
 * author who deletes the clear button must not find the platform has put one back.
 *
 * ★ This const is the ONE source of truth for these names. The helper that emits the default markup,
 * the runtime that binds it, the fork validator and the drift tests all read it — a private copy on
 * any of those sides would drift, and the failure is silent: a drawer that renders and does nothing.
 */
export const CART_PARTS = Object.freeze({
  /** The floating open-the-drawer control. */
  toggle: 'toggle',
  /** The item-count badge inside the toggle. */
  count: 'count',
  /** The `<dialog>` itself. */
  drawer: 'drawer',
  /** The close control inside the drawer. */
  close: 'close',
  /** The `<ul>` lines are cloned into. */
  items: 'items',
  /** An inert `<template>` holding ONE line's markup. */
  lineTemplate: 'line-template',
  /** Shown when the cart is empty. */
  empty: 'empty',
  /** The block holding totals and channel buttons; hidden when the cart is empty. */
  foot: 'foot',
  /** Where the grand total is written. */
  total: 'total',
  /** The post-order confirmation, kept OUTSIDE the foot so it survives the cart emptying. */
  sentMsg: 'sent-msg',
  /** The clear-the-cart control. */
  clear: 'clear',
  /**
   * A buyer-input control's wrapper — one per declared channel field.
   *
   * ★ Named here because an AUTHORED cart must be able to carry the channel's fields: the checkout
   * endpoint validates against them and refuses an order missing a required one. The runtime reads
   * every control inside a wrapper and keys it by the control's `name`.
   */
  orderField: 'order-field',
  /** A checkbox field's wrapper (its own part, because a checkbox contributes only when ticked). */
  orderToggle: 'order-toggle',
  /** A radio group's `<fieldset>` wrapper. */
  orderChoice: 'order-choice',
  /** The `<form>` holding the buyer-input controls; its validity is checked before a checkout POST. */
  channelForm: 'channel-form',
  /** Where a checkout writes progress and refusals. */
  checkoutStatus: 'checkout-status',
  /** The pre-payment review panel the server's authoritative breakdown is rendered into. */
  review: 'review',
  /** A market checkout's ship-to country question (inserted before a checkout button unless authored). */
  shipTo: 'ship-to',
  /**
   * Where the project's captcha is drawn for a checkout that asks for one (inserted before the first such
   * checkout button unless authored). One per cart: an answer is spent on whichever checkout comes next.
   */
  captcha: 'captcha',
  /** The default drawer's market switcher (markets only). */
  market: 'market',
} as const);

/**
 * Field names inside a line template, filled with `textContent` / `setAttribute` ONLY.
 *
 * ★ Never innerHTML. Cart contents are author- and buyer-influenced strings, and the whole reason a
 * line can be author-controlled at all is that filling it cannot introduce a markup sink.
 */
export const CART_FIELDS = Object.freeze({
  name: 'name',
  price: 'price',
  qty: 'qty',
  subtotal: 'subtotal',
  image: 'image',
} as const);

/** Fields inside an ORDER-STATUS line template (the thank-you page), same textContent-only rule. */
export const ORDER_STATUS_FIELDS = Object.freeze({
  name: 'name',
  qty: 'qty',
  /** The line's total, already formatted by the server's ISO-4217 exponent. */
  lineTotal: 'line-total',
} as const);

/**
 * Behaviours an authored control can request, via `data-sw-action`.
 *
 * `channel:<key>` names a configured submission channel; the runtime refuses an unknown key rather
 * than wiring a button to nothing.
 */
export const CART_ACTIONS = Object.freeze({
  open: 'open',
  close: 'close',
  clear: 'clear',
  increment: 'inc',
  decrement: 'dec',
  remove: 'remove',
} as const);

/** Required for a drawer to function at all. A fork missing one of these is warned about. */
export const CART_REQUIRED_PARTS: readonly string[] = Object.freeze([
  CART_PARTS.drawer,
  CART_PARTS.items,
  CART_PARTS.lineTemplate,
]);

function hasCartMarker(s: string): boolean {
  return s.includes('sw-cart') || s.includes('sw-add-to-cart');
}

/**
 * Cart stylesheet. The floating toggle + drawer are hidden until the runtime adds
 * `data-sw-enhanced` (PE-first: no inert UI before JS). Brand-themed via the same
 * `--sw-color-primary` custom property as the other components.
 *
 * Dark-mode aware: every surface/text/divider reads a `--sw-color-*` token whose FALLBACK is the
 * original light value, so light mode is byte-for-byte unchanged (base-200/base-300 are normally
 * unset → fallback wins) while dark mode flips with the palette. Labels on the brand fill use the
 * derived `--sw-color-primary-content` token, and `color-scheme` is inherited (not forced) so native
 * form controls in the drawer follow the active scheme. Semantic reds (count/remove/error) and the
 * shadow/backdrop/ripple alphas are intentionally scheme-independent.
 */
export const CART_CSS = [
  '[data-sw-cart]{display:none}',
  '[data-sw-cart][data-sw-enhanced="true"]{display:block}',
  // SIDEBAR-STYLE toggle TAB on the right edge (icon + "Shopping Cart"), mirroring the editor's
  // SidePanel tab — DETACHED from .btn. The button is a TRANSPARENT WRAPPER (overflow:visible) that
  // carries the count badge + the escaping pulse halo; the inner .sw-cart-tab is the SOLID primary
  // visual and is overflow:hidden so the click ripple clips to the tab shape. The label rides a
  // vertical writing-mode so it reads down the edge. position is !important so no stray site rule unpins it.
  '[data-sw-cart] [data-sw-part="toggle"]{position:fixed !important;overflow:visible !important;right:0;top:50%;translate:0 -50%;z-index:9997;display:block;border:0;background:none;padding:0;cursor:pointer}',
  '[data-sw-cart] [data-sw-part="toggle"] .sw-cart-tab{position:relative;overflow:hidden;display:flex;align-items:center;gap:.5rem;writing-mode:vertical-rl;padding:1.1rem .55rem;border-radius:.9rem 0 0 .9rem;background:var(--sw-color-primary,#0a7a5a);color:var(--sw-color-primary-content,#fff);font:inherit;font-weight:700;font-size:.74rem;text-transform:uppercase;letter-spacing:.07em;box-shadow:-4px 6px 22px rgba(0,0,0,.28)}',
  '[data-sw-cart] [data-sw-part="toggle"] svg{width:1.3rem;height:1.3rem}',
  // hover: GROW the tab inward by widening its edge-side padding (NOT translateX — that would leave a
  // gap at the right edge). The tab stays flush to the edge; its left side extends toward the page.
  '@media (prefers-reduced-motion:no-preference){[data-sw-cart] [data-sw-part="toggle"] .sw-cart-tab{transition:padding-right .2s cubic-bezier(.16,1,.3,1),box-shadow .2s ease}}',
  '[data-sw-cart] [data-sw-part="toggle"]:hover .sw-cart-tab{padding-right:1.15rem;box-shadow:-9px 9px 30px rgba(0,0,0,.36)}',
  '[data-sw-cart] [data-sw-part="count"]{position:absolute;top:-.4rem;left:-.4rem;z-index:1;min-width:1.3rem;height:1.3rem;padding:0 .3rem;border-radius:9999px;background:#b00020;color:#fff;font-size:.72rem;font-weight:700;line-height:1.3rem;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.3)}',
  '[data-sw-cart] [data-sw-part="count"][hidden]{display:none}',
  // Right-side drawer (native <dialog> → focus trap + Esc + ::backdrop). It SLIDES in/out (transform)
  // and the backdrop FADES + BLURS, on both open and close — @starting-style + transition-behavior:
  // allow-discrete keep the <dialog> animating across its display toggle. Older engines fall back to an
  // instant open/close (progressive enhancement). Reduced motion → instant.
  // `inset:0 0 0 auto` (top/right/bottom:0, left:auto) overrides the <dialog> UA `inset:0` so it pins to
  // the RIGHT edge, full height (not centered/left). We MUST override BOTH UA size clamps: the UA sheet
  // sets `max-width:calc(100% - 6px - 2em)` AND `max-height:calc(100% - 6px - 2em)` (~38px at a 16px font),
  // so without `max-height` the drawer renders ~38px short of the viewport bottom despite `height:100vh`.
  // dvh (with a vh fallback) makes "full height" track the *visible* viewport on mobile browser chrome.
  // Solid surface from the base tokens: the background + text flip with the scheme (light fallbacks keep
  // light mode identical), and `color-scheme` is INHERITED from the document (the platform sets
  // `color-scheme:dark` on :root in dark mode) so native form controls in the drawer follow suit. Chrome
  // surfaces stay SOLID (the base-100/200/300 tokens are opaque); only shadows/backdrop/ripple use alpha.
  // HEIGHT lives on the BASE rule (a closed <dialog> is display:none, so a full height is harmless) so it
  // PERSISTS through the close transition — otherwise it would collapse to content height (the drawer
  // "shrinks" as it slides out, since `display:flex` is still held by `transition: display allow-discrete`).
  // HEIGHT + flex-direction live on the BASE rule (a closed <dialog> is display:none, so they're inert)
  // so they PERSIST through the close transition. `display:flex` is the only layout prop on [open] (held
  // by `transition: display allow-discrete`); if flex-direction were on [open] too it would revert to row
  // mid-close while display:flex is still held → the items list collapses + the footer buttons jump up.
  '[data-sw-cart] dialog{position:fixed;inset:0 0 0 auto;margin:0;width:min(92vw,24rem);height:100vh;height:100dvh;max-width:100vw;max-height:100vh;max-height:100dvh;flex-direction:column;border:0;padding:0;background:var(--sw-color-base-100,#fff);color:var(--sw-color-base-content,#1f2937);box-shadow:-8px 0 32px rgba(0,0,0,.25);transform:translateX(100%);transition:transform .3s cubic-bezier(.4,0,.2,1),overlay .3s allow-discrete,display .3s allow-discrete}',
  // transform/display live on [open] ONLY — a closed <dialog> must keep its UA display:none (else it
  // renders off-screen but counts as visible).
  '[data-sw-cart] dialog[open]{transform:translateX(0);display:flex}',
  '@starting-style{[data-sw-cart] dialog[open]{transform:translateX(100%)}}',
  '[data-sw-cart] dialog::backdrop{background:rgba(0,0,0,.35);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);opacity:0;transition:opacity .3s ease,overlay .3s allow-discrete,display .3s allow-discrete}',
  '[data-sw-cart] dialog[open]::backdrop{opacity:1}',
  '@starting-style{[data-sw-cart] dialog[open]::backdrop{opacity:0}}',
  '@media (prefers-reduced-motion:reduce){[data-sw-cart] dialog,[data-sw-cart] dialog::backdrop{transition:none}}',
  // A cart with a visible captcha opens its drawer WITHOUT the modal top layer (see Guards in the runtime): above
  // the page and a scrim of its own, below the captcha vendors' puzzle (theirs sit at z-index 2e9 and up).
  '[data-sw-cart] dialog[data-sw-loose]{z-index:1000000}',
  '[data-sw-cart] [data-sw-part="scrim"]{position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,.35);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}',
  '[data-sw-cart] [data-sw-part="scrim"][hidden]{display:none}',
  '[data-sw-cart] [data-sw-part="head"]{flex:none;display:flex;align-items:center;justify-content:space-between;padding:1rem 1.25rem;border-bottom:1px solid var(--sw-color-base-300,#e5e7eb)}',
  // The drawer title is a DIV, not a heading: the cart ships on every page of a shop, so an <h2> here
  // would inject a heading into every document outline that the author never wrote. It carries the look
  // the <h2> used to get for free — the heading font/weight from the typography block (which styles
  // h1–h6) plus the explicit size — so nothing changes visually.
  '[data-sw-cart] [data-sw-part="head"] [data-sw-part="title"]{margin:0;font-size:1.125rem;font-family:var(--sw-font-heading);font-weight:var(--sw-font-heading-weight,700)}',
  // Flex-centered SQUARE so the (symmetric) icon sits at the box center → the hover rotate() pivots dead-centre
  // (a baseline-positioned text glyph sits off-centre and appears to hinge around an edge when rotated).
  '[data-sw-cart] [data-sw-part="close"]{display:flex;align-items:center;justify-content:center;width:2rem;height:2rem;border:0;background:none;cursor:pointer}',
  '[data-sw-cart] [data-sw-part="close"] svg{width:1.25rem;height:1.25rem}',
  // The items list FILLS the space between the fixed head and foot (flex:1) and scrolls when it overflows.
  // min-height:0 lets a flex item shrink below its content height so overflow-y actually scrolls (the
  // default min-height:auto would otherwise blow the drawer past 100vh on a long cart). This replaces a
  // fragile `max-height:calc(100% - 16rem)` magic constant that left a dead gap on a short cart.
  '[data-sw-cart] [data-sw-part="items"]{list-style:none;margin:0;padding:.5rem 1.25rem;flex:1 1 auto;min-height:0;overflow-y:auto}',
  // A cart line: an optional thumbnail beside a body that stacks the name over ONE controls row
  // (base price · qty stepper · remove · line subtotal). Solid neutral divider.
  '[data-sw-cart] [data-sw-part="line"]{display:flex;gap:.75rem;align-items:flex-start;padding:.75rem 0;border-bottom:1px solid var(--sw-color-base-300,#f0f0f0)}',
  // Product thumbnail: a solid neutral tile (small padding, slightly-rounded border) framing the image.
  '[data-sw-cart] [data-sw-part="thumb"]{flex:none;width:3.5rem;height:3.5rem;padding:.25rem;border:1px solid var(--sw-color-base-300,#e5e7eb);border-radius:.5rem;background:var(--sw-color-base-200,#f3f4f6);display:flex;align-items:center;justify-content:center}',
  '[data-sw-cart] [data-sw-part="thumb"] img{width:100%;height:100%;object-fit:cover;border-radius:.25rem;display:block}',
  '[data-sw-cart] [data-sw-part="line-body"]{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:.4rem}',
  '[data-sw-cart] [data-sw-part="line-name"]{font-weight:600;line-height:1.3}',
  // The controls row; the line subtotal is pushed to the right edge via margin-left:auto.
  '[data-sw-cart] [data-sw-part="line-controls"]{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}',
  '[data-sw-cart] [data-sw-part="line-price"]{color:color-mix(in oklab,var(--sw-color-base-content,#1f2937) 58%,transparent);font-size:.875rem}',
  '[data-sw-cart] [data-sw-part="line-subtotal"]{margin-left:auto;font-weight:600;font-size:.9375rem}',
  // Quantity = a COMPACT connected button group [- n +]: a PILL outer border (border-radius:2rem) + the
  // buttons borderless with inline Lucide minus/plus icons, the value flanked by dividers (its left/right
  // borders). margin-left leaves a slightly bigger gap to the base price (on top of the row gap).
  '[data-sw-cart] [data-sw-part="qty"]{display:inline-flex;align-items:stretch;margin-left:.35rem;border:1px solid var(--sw-color-base-300,#d1d5db);border-radius:2rem;overflow:hidden}',
  '[data-sw-cart] [data-sw-part="qty"] button{display:flex;align-items:center;justify-content:center;width:1.5rem;height:1.5rem;border:0;background:var(--sw-color-base-100,#fff);color:var(--sw-color-base-content,#1f2937);cursor:pointer}',
  '[data-sw-cart] [data-sw-part="qty"] button svg{width:.875rem;height:.875rem}',
  '[data-sw-cart] [data-sw-part="qty"]>span{display:flex;align-items:center;justify-content:center;min-width:1.5rem;padding:0 .25rem;border-left:1px solid var(--sw-color-base-300,#d1d5db);border-right:1px solid var(--sw-color-base-300,#d1d5db);background:var(--sw-color-base-100,#fff);font-variant-numeric:tabular-nums}',
  // Remove = a red trash icon button (square hit area; light-red hover wash).
  '[data-sw-cart] [data-sw-part="remove"]{display:inline-flex;align-items:center;justify-content:center;width:1.75rem;height:1.75rem;padding:0;border:0;border-radius:.375rem;background:none;color:#dc2626;cursor:pointer;transition:background .15s ease}',
  '[data-sw-cart] [data-sw-part="remove"] svg{width:1.125rem;height:1.125rem}',
  '[data-sw-cart] [data-sw-part="empty"]{padding:2rem 1.25rem;color:color-mix(in oklab,var(--sw-color-base-content,#1f2937) 58%,transparent);text-align:center}',
  // The foot is a fixed-size flex item; the list (flex:1) above it consumes the free space, so the foot
  // pins to the bottom without needing `margin-top:auto`. flex:none → it never shrinks the checkout area.
  '[data-sw-cart] [data-sw-part="foot"]{flex:none;padding:1rem 1.25rem;border-top:1px solid var(--sw-color-base-300,#e5e7eb)}',
  '[data-sw-cart] [data-sw-part="total"]{display:flex;justify-content:space-between;font-weight:700;margin-bottom:.25rem}',
  '[data-sw-cart] [data-sw-part="note"]{font-size:.75rem;color:color-mix(in oklab,var(--sw-color-base-content,#1f2937) 58%,transparent);margin:.25rem 0 .75rem}',
  // checkout / channel buttons use the vendored `.btn.btn-primary.btn-block`; only their stacking gap is kept.
  '[data-sw-cart] [data-sw-part="channel"]{margin-top:.5rem}',
  '[data-sw-cart] [data-sw-part="clear"]{display:block;width:100%;border:0;background:none;color:color-mix(in oklab,var(--sw-color-base-content,#1f2937) 58%,transparent);cursor:pointer;margin-top:.5rem;font-size:.875rem}',
  // Inline order form (the `form` channel).
  '[data-sw-cart] [data-sw-part="order"]{margin-top:.75rem}',
  '[data-sw-cart] [data-sw-part="order-field"]{display:block;margin-bottom:.5rem;font-size:.8125rem}',
  '[data-sw-cart] [data-sw-part="ship-to"]{display:block;margin:.25rem 0 .5rem;font-size:.8125rem}',
  '[data-sw-cart] [data-sw-part="ship-to"] select{display:block;width:100%;margin-top:.25rem}',
  '[data-sw-cart] [data-sw-part="market"]{margin-left:auto;margin-right:.5rem;font-size:.8125rem}',
  '[data-sw-cart-add][data-sw-unavailable]{opacity:.55;cursor:not-allowed}',
  '[data-sw-cart] [data-sw-part="order-field"]>span{display:block;margin-bottom:.15rem}',
  // The text-field look. ★ CHECKBOX / RADIO ARE NOT FIELDS and get none of it — an authored cart may put one in
  // an order-field (the runtime reads every control in a wrapper), and width:100% + padding + border on a daisyUI
  // `checkbox` / `toggle` is a stretched, padded bar. The exclusion sits in :where() so the rule keeps its
  // (0,2,1) weight for the text controls it does style.
  '[data-sw-cart] [data-sw-part="order-field"] input:where(:not([type=checkbox]):not([type=radio])),[data-sw-cart] [data-sw-part="order-field"] textarea,[data-sw-cart] [data-sw-part="order-field"] select{width:100%;padding:.4rem .5rem;border:1px solid var(--sw-color-base-300,#d1d5db);border-radius:.375rem;font:inherit}',
  // CHOICE + TOGGLE order fields. A radio group is a <fieldset> (its <legend> replaces the usual >span
  // label, hence the reset), and a radio/checkbox sits inline next to its own label.
  '[data-sw-cart] [data-sw-part="order-choice"]{display:block;margin-bottom:.5rem;font-size:.8125rem;border:0;padding:0;min-width:0}',
  '[data-sw-cart] [data-sw-part="order-choice"]>legend{padding:0;margin-bottom:.15rem}',
  '[data-sw-cart] [data-sw-part="order-option"]{display:flex;align-items:center;gap:.4rem;margin:.15rem 0;font-weight:400}',
  '[data-sw-cart] [data-sw-part="order-toggle"]{display:flex;align-items:center;gap:.4rem;margin-bottom:.5rem;font-size:.8125rem}',
  '[data-sw-cart] [data-sw-part="order-toggle"]>span{margin:0}',
  // ★ The control itself gets LAYOUT only — flush in its flex row (no UA margin) and never shrinking beside a
  // long label — at zero weight, so an author's utility (m-1, shrink) still wins. It used to be a firm
  // `width:auto;padding:0` at (0,3,1): a no-op on the native controls the runtime builds, but on an
  // `appearance:none` control (every daisyUI checkbox / radio / toggle) `width:auto` is ZERO content width, so
  // an authored cart's toggles rendered as 2px bars. Lowering the weight would not have helped: daisyUI ships
  // its components in `@layer daisyui.*`, and an unlayered declaration beats a layered one whatever its
  // specificity. Same fix as the form sheet (components.ts FORM_CSS); see cart-choice-controls.behavior.test.ts.
  ':where([data-sw-cart] [data-sw-part="order-option"] input,[data-sw-cart] [data-sw-part="order-toggle"] input){margin:0;flex:none}',
  // order-submit / channel-submit are checkout CTAs — they render as .btn.btn-primary.btn-block; only
  // their stacking gap + the submitting cursor are kept (the face/hover come from .btn).
  '[data-sw-cart] [data-sw-part="order-submit"]{margin-top:.25rem}',
  '[data-sw-cart] [data-sw-part="order-submit"][disabled]{cursor:progress}',
  '[data-sw-cart] [data-sw-part="order-status"]{margin:.5rem 0 0;font-size:.8125rem}',
  // Collapsible per-channel input form (whatsapp/mailto with custom fields). Reuses the order-field
  // input styling above; hidden until the channel button toggles it open.
  '[data-sw-cart] [data-sw-part="channel-form"]{margin:.25rem 0;padding:.625rem .75rem;border:1px solid var(--sw-color-base-300,#e5e7eb);border-radius:.375rem;background:var(--sw-color-base-200,#f9fafb)}',
  '[data-sw-cart] [data-sw-part="channel-form"][hidden]{display:none}',
  '[data-sw-cart] [data-sw-part="captcha"]{margin:.5rem 0}',
  '[data-sw-cart] [data-sw-part="channel-submit"]{margin-top:.25rem}',
  '[data-sw-cart] [data-sw-part="channel-status"]{margin:.4rem 0 0;font-size:.8125rem;color:#b00020}',
  '[data-sw-cart] [data-sw-part="sent-msg"]{padding:1.5rem 1.25rem;text-align:center;color:var(--sw-color-primary,#0a7a5a);font-weight:600}',
  // A checkout's progress line ("Checking availability…", a refusal): neutral, since it carries both. Empty
  // between steps, when it takes no room.
  '[data-sw-cart] [data-sw-part="checkout-status"]{margin:.5rem 0 0;font-size:.8125rem}',
  '[data-sw-cart] [data-sw-part="checkout-status"]:empty{display:none}',
  // The review step: the server's breakdown as a card under the checkout button, lines in two columns
  // (what, how much), the total ruled off, then Pay and a quiet Back.
  '[data-sw-cart] [data-sw-part="review"]{margin-top:.75rem;padding:.875rem 1rem;border:1px solid var(--sw-color-base-300,#e5e7eb);border-radius:.75rem;background:var(--sw-color-base-200,#f9fafb)}',
  '[data-sw-cart] [data-sw-part="review-title"]{margin-bottom:.5rem;font-weight:700}',
  '[data-sw-cart] [data-sw-part="review-lines"]{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.25rem 1rem;margin:0;font-size:.875rem}',
  '[data-sw-cart] [data-sw-part="review-lines"] dt{margin:0;min-width:0;overflow-wrap:anywhere}',
  '[data-sw-cart] [data-sw-part="review-lines"] dd{margin:0;text-align:end;font-variant-numeric:tabular-nums}',
  '[data-sw-cart] [data-sw-part="review-total"]{display:flex;justify-content:space-between;gap:1rem;margin:.5rem 0 .75rem;padding-top:.5rem;border-top:1px solid var(--sw-color-base-300,#e5e7eb);font-weight:700;font-variant-numeric:tabular-nums}',
  '[data-sw-cart] [data-sw-part="review-pay"]{margin-top:0}',
  '[data-sw-cart] [data-sw-part="review-cancel"]{display:block;width:100%;margin-top:.5rem;border:0;background:none;color:color-mix(in oklab,var(--sw-color-base-content,#1f2937) 58%,transparent);font:inherit;font-size:.875rem;cursor:pointer}',
  // The "added" pulse on an add-to-cart button (runtime toggles data-sw-added briefly).
  '[data-sw-cart-add][data-sw-added="true"]{opacity:.7}',
  // A brief "bump" on the cart tab when an item is added — the non-interrupting add feedback. It animates
  // `scale` ONLY (the tab's translate centring + any hover slide stay independent, so neither clobbers it).
  '@keyframes sw-cart-bump{0%,100%{scale:1}30%{scale:1.1}}',
  '[data-sw-cart] [data-sw-part="toggle"][data-sw-bump]{animation:sw-cart-bump .4s ease}',
  // A PULSE halo that expands out from the tab on every add (a brand-coloured ring behind it; the tab's
  // overflow:visible lets it escape). Matches the tab's rounded-left shape. Reduced motion → bump only.
  // Bigger pulse, biased HORIZONTAL (toward the page): scaleX grows far more than scaleY, and the origin
  // is the RIGHT edge so the halo expands LEFTward into the page (its right side stays at the viewport edge).
  '@keyframes sw-cart-pulse{from{transform:scale(1);opacity:.5}to{transform:scale(3.6,2);opacity:0}}',
  '@media (prefers-reduced-motion:no-preference){[data-sw-cart] [data-sw-part="toggle"][data-sw-pulse]::after{content:"";position:absolute;inset:0;z-index:-1;transform-origin:right center;border-radius:.9rem 0 0 .9rem;background:var(--sw-color-primary,#0a7a5a);animation:sw-cart-pulse .7s ease-out;pointer-events:none}}',
  // Hover affordances on the icon controls (the toggle + checkout buttons get their hover from .btn).
  '[data-sw-cart] [data-sw-part="close"]{transition:color .15s ease,transform .15s ease}',
  '[data-sw-cart] [data-sw-part="close"]:hover{color:#b00020;transform:rotate(90deg)}',
  '[data-sw-cart] [data-sw-part="qty"] button{transition:background .15s ease}',
  '[data-sw-cart] [data-sw-part="qty"] button:hover{background:var(--sw-color-base-200,#f3f4f6)}',
  '[data-sw-cart] [data-sw-part="clear"]:hover{color:var(--sw-color-base-content,#374151);text-decoration:underline}',
  '[data-sw-cart] [data-sw-part="remove"]:hover{background:color-mix(in oklab,#dc2626 16%,transparent)}',
  // Self-contained "waves" ripple (the platform ripple runtime only enhances elements present at load,
  // so the runtime-built cart wires its own — scoped to the cart so it never double-binds page buttons).
  '[data-sw-cart] .waves-effect{position:relative;overflow:hidden;-webkit-tap-highlight-color:transparent}',
  '[data-sw-cart] .waves-ripple{position:absolute;border-radius:50%;pointer-events:none;background:color-mix(in oklab,var(--sw-color-base-content,#000) 18%,transparent);transform:scale(0);opacity:.5;will-change:transform,opacity}',
  '[data-sw-cart] .waves-light .waves-ripple{background:color-mix(in srgb,var(--sw-color-primary-content,#fff) 50%,transparent)}',
  '@media (prefers-reduced-motion:no-preference){[data-sw-cart] .waves-rippling{animation:sw-cart-waves .6s ease-out forwards}}',
  '@keyframes sw-cart-waves{to{transform:scale(1);opacity:0}}',
].join('');

// The runtime. ES5-style (var / function) — served raw, never transpiled, like the other
// component bundles. Built with createElement + textContent; no innerHTML of cart data.
export const CART_JS = `(function(){
  'use strict';
  var MAX_LINES=50, MAX_QTY=99;
  function q(sel,root){return Array.prototype.slice.call((root||document).querySelectorAll(sel));}
  // When this page loaded — the /pay time-trap's reference point, shared by every mount.
  var CART_STARTED=Date.now();
  // The /pay INTERACTION gate wants evidence that a human touched the page at all. Collected here,
  // once, from TRUSTED events only (isTrusted is false for anything a script dispatches), passively
  // so it never delays typing. Deliberately the weakest possible test: a keyboard-only visitor
  // produces no pointer events, autofill produces no keystrokes, and anything sharper costs real
  // buyers — which is far more expensive than a spam order getting through.
  var CART_IX_P=0,CART_IX_K=0,CART_IX_F={};
  function ixGlobal(e,kind){
    if(!e||e.isTrusted===false)return;
    if(kind==='p')CART_IX_P++;else CART_IX_K++;
    var t=e.target;if(t&&t.name)CART_IX_F[t.name]=1;
  }
  document.addEventListener('pointerdown',function(e){ixGlobal(e,'p');},{passive:true});
  document.addEventListener('touchstart',function(e){ixGlobal(e,'p');},{passive:true});
  document.addEventListener('keydown',function(e){ixGlobal(e,'k');},{passive:true});
  document.addEventListener('input',function(e){ixGlobal(e,'k');},{passive:true});
  function ixSnapshot(){var n=0;for(var k in CART_IX_F){if(Object.prototype.hasOwnProperty.call(CART_IX_F,k))n++;}return CART_IX_P+'.'+CART_IX_K+'.'+n;}
  function mk(tag,cls,txt){var n=document.createElement(tag);if(cls){n.className=cls;}if(txt!=null){n.textContent=txt;}return n;}
  function part(tag,name,txt){var n=mk(tag,null,txt);n.setAttribute('data-sw-part',name);return n;}
  // ---- proof of work and captcha: shared with the booking widget (spam-guard-runtime.ts) ----
${SPAM_GUARD_JS}
  // The captchas one cart draws. Each is drawn only once the drawer first opens: the vendor's script is a third
  // party's, and a visitor who never opens the cart should not load it. A project with no captcha set up gets
  // none; the server then refuses the order as unavailable, which is what the buyer is told.
  function Guards(cfg){
    var widgets=[],woken=false,checkout=null,scrim=null;
    function captcha(own,before){
      if(!cfg.captcha){return null;}
      var box=own||part('div','captcha');
      var w=swCaptcha(cfg.captcha.provider,cfg.captcha.siteKey,box);
      if(!own&&w.visible&&before&&before.parentNode){before.parentNode.insertBefore(box,before);}
      widgets.push(w);
      if(woken){w.mount();}
      return w;
    }
    return {
      captcha:captcha,
      // ONE widget for every checkout that asks: an answer is spent on whichever checkout comes next, so a second
      // widget would only be a second puzzle. Drawn into the author's own captcha part when there is one, else
      // just before the first checkout button that needs it.
      checkout:function(own,before){if(!checkout){checkout=captcha(own,before);}return checkout;},
      wake:function(){if(woken){return;}woken=true;for(var i=0;i<widgets.length;i++){widgets[i].mount();}},
      // ★ Opens the drawer WITHOUT the modal top layer when this cart draws a visible captcha, and says whether it
      // did. hCaptcha and reCAPTCHA put their picture puzzle at the end of the page, outside the drawer, and a modal
      // dialog makes everything outside it inert and paints over it: a buyer given a puzzle could neither see nor
      // answer it. So the drawer is shown plainly, over a scrim of its own; the scrim and Esc close it, Tab stays
      // in it, and it says it is modal, as a modal's backdrop, Esc and focus would.
      // ★ Out of the top layer, the drawer is laid out against its ancestors: a transform, a filter or containment
      // on one (a sliding sticky header) would confine it and trap its z-index. The default cart (everything in it
      // is fixed) is therefore moved to the end of the page first, before any captcha is drawn into it; "movable"
      // is that mount. An authored drawer lives in the author's own layout and is not moved: where an ancestor would
      // confine it, it opens as a modal, as before.
      openLoose:function(d,close,movable){
        var visible=false;
        for(var i=0;i<widgets.length;i++){if(widgets[i].visible){visible=true;}}
        if(!visible||typeof d.show!=='function'){return false;}
        if(movable&&movable.parentNode!==document.body){document.body.appendChild(movable);}
        if(!unconfined(d)){return false;}
        if(!scrim){
          scrim=part('div','scrim');scrim.hidden=true;
          if(d.parentNode){d.parentNode.insertBefore(scrim,d);}
          scrim.addEventListener('click',close);
          document.addEventListener('keydown',function(e){
            if(!d.open||!d.hasAttribute('data-sw-loose')){return;}
            // Another dialog's Esc is that dialog's.
            var t=e.target&&e.target.closest?e.target.closest('dialog'):null;
            if((e.key==='Escape'||e.key==='Esc')&&(!t||t===d)){close();return;}
            if(e.key==='Tab'){keepFocus(d,e);}
          });
          d.addEventListener('close',function(){scrim.hidden=true;d.removeAttribute('data-sw-loose');d.removeAttribute('aria-modal');});
        }
        d.setAttribute('data-sw-loose','');d.setAttribute('aria-modal','true');scrim.hidden=false;
        if(!d.open){d.show();}
        return true;
      }
    };
  }
  // Whether a fixed element inside el is laid out against the viewport and stacks with the page: no ancestor
  // confines it (a transform, perspective, filter, containment) or traps its z-index (a stacking context).
  function unconfined(el){
    function on(v){return !!v&&v!=='none'&&v!=='normal'&&v!=='auto';}
    for(var a=el.parentElement;a&&a!==document.body&&a!==document.documentElement;a=a.parentElement){
      var cs=window.getComputedStyle(a);
      if(on(cs.transform)||on(cs.translate)||on(cs.rotate)||on(cs.scale)||on(cs.perspective)||on(cs.filter)||on(cs.backdropFilter)||on(cs.webkitBackdropFilter)){return false;}
      if(/paint|layout|strict|content/.test(cs.contain||'')||/transform|translate|rotate|scale|perspective|filter/.test(cs.willChange||'')||on(cs.containerType)){return false;}
      if(on(cs.zIndex)||parseFloat(cs.opacity)<1||cs.isolation==='isolate'||on(cs.mixBlendMode)){return false;}
    }
    return true;
  }
  // Tab and Shift+Tab go round the drawer's own controls rather than out into the page behind the scrim.
  function keepFocus(d,e){
    var all=q('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"])',d)
      .filter(function(x){return !x.hidden&&x.getClientRects().length>0;});
    if(!all.length){e.preventDefault();return;}
    var first=all[0],last=all[all.length-1],at=document.activeElement;
    if(!d.contains(at)){e.preventDefault();first.focus();}
    else if(e.shiftKey&&at===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&at===last){e.preventDefault();first.focus();}
  }
  // The proof-of-work challenge beside a channel's pay address: the same path plus /challenge, keeping the
  // preview's query, so the work is scoped to this channel exactly as the server scopes it.
  function payChallenge(k){var u=window.__swp(k),i=u.indexOf('?');return i<0?u+'/challenge':u.slice(0,i)+'/challenge'+u.slice(i);}
  // A self-contained "waves" ripple on a control (pointerdown → an expanding circle from the click
  // point). The cart wires this itself because the platform ripple runtime only binds elements present
  // at load. A "light" ripple tints it white for dark/colored buttons. Reduced motion → no ripple.
  function ripple(el,light){
    el.classList.add('waves-effect');if(light){el.classList.add('waves-light');}
    el.addEventListener('pointerdown',function(e){
      if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches){return;}
      var r=el.getBoundingClientRect();var size=Math.max(r.width,r.height)*2;
      var s=document.createElement('span');s.className='waves-ripple waves-rippling';
      s.style.width=s.style.height=size+'px';
      s.style.left=((e.clientX!=null?e.clientX:r.left+r.width/2)-r.left-size/2)+'px';
      s.style.top=((e.clientY!=null?e.clientY:r.top+r.height/2)-r.top-size/2)+'px';
      el.appendChild(s);
      var rm=function(){if(s.parentNode){s.parentNode.removeChild(s);}};
      s.addEventListener('animationend',rm,{once:true});setTimeout(rm,800);
    });
  }
  // ---- per-site storage key: this script's own directory (unique per /sites/<slug>/, stable across
  // a site's pages). Falls back to the page directory only if the script element can't be located. ----
  function siteKey(mount){
    var s=document.currentScript;
    if(!s){var all=q('script[src]');for(var i=0;i<all.length;i++){if(/\\/cart\\.js(\\?|$)/.test(all[i].getAttribute('src')||'')){s=all[i];break;}}}
    // ★ SITE ROOT, not the script's directory — the runtimes moved into '_assets/_sw/', and keying a
    // cart off that would orphan every shopper's basket on the first deploy with the new layout.
    try{if(s&&s.src){var h=new URL('.',s.src).href,d='_assets/_sw/';return h.slice(-d.length)===d?h.slice(0,-d.length):h;}}catch(e){}
    return (mount&&mount.getAttribute('data-cart-key'))||(location.host+location.pathname.replace(/[^\\/]*$/,''));
  }
  // ---- config from the mount's escaped data-* attributes ----
  function readConfig(mount){
    var d=parseInt(mount.getAttribute('data-currency-decimals'),10);
    if(isNaN(d)||d<0||d>4){d=2;}
    var channels=[];
    try{var raw=mount.getAttribute('data-channels');if(raw){var p=JSON.parse(raw);if(Object.prototype.toString.call(p)==='[object Array]'){channels=p;}}}catch(e){channels=[];}
    // NOTE: the {{sw-cart}} helper now ALWAYS emits the drawer-string data-* attrs (its floor is
    // RESERVED_TRANSLATION_DEFAULTS in @sitewright/schema, the single source of truth), so the English
    // fallbacks below are only a safety net for a hand-authored data-sw-cart element with the attribute
    // missing. Change the shipped defaults in the schema registry, not here.
    // The PROJECT's captcha provider + public site key, emitted only when a channel actually asks for
    // one. Both are public by nature (the site key ships in the markup of every captcha-guarded form).
    // MARKETS — where the visitor shops: the price list, the currency, the channels (providers) offered
    // and the countries a checkout ships to. None configured: everything below is exactly as before.
    var markets=readMarkets(mount);
    var market=pickMarket(mount,markets);
    if(market&&market.channels&&market.channels.length!==undefined){
      var offered=market.channels;
      channels=channels.filter(function(c){return !c||c.kind!=='checkout'||offered.indexOf(c.key)>=0;});
    }
    var captcha=null;
    var cp=mount.getAttribute('data-captcha-provider');
    var ck=mount.getAttribute('data-captcha-sitekey');
    if(cp&&ck){captcha={provider:cp,siteKey:ck};}
    return {
      captcha:captcha,
      symbol:mount.getAttribute('data-currency-symbol')||'',
      code:mount.getAttribute('data-currency-code')||'',
      pos:mount.getAttribute('data-currency-pos')==='after'?'after':'before',
      decimals:d,
      title:mount.getAttribute('data-cart-title')||'Your cart',
      toggleLabel:mount.getAttribute('data-toggle-label')||'Shopping Cart',
      addedLabel:mount.getAttribute('data-added-label')||'Added',
      note:mount.getAttribute('data-note')||'Prices are indicative. This sends an order request \\u2014 the seller confirms availability and final price.',
      checkoutNote:mount.getAttribute('data-checkout-note')||'You\\u2019ll see the final total, including any shipping and tax, before you pay.',
      emptyLabel:mount.getAttribute('data-empty-label')||'Your cart is empty.',
      totalLabel:mount.getAttribute('data-total-label')||'Total',
      clearLabel:mount.getAttribute('data-clear-label')||'Clear cart',
      sentLabel:mount.getAttribute('data-sent-label')||'Order sent \\u2014 we will be in touch.',
      // CHECKOUT strings. Every one is a reserved catalog key, so a multilingual shop localizes the
      // whole payment flow without touching a page.
      reviewLabel:mount.getAttribute('data-review-label')||'Confirm your order',
      payLabel:mount.getAttribute('data-pay-label')||'Pay now',
      backLabel:mount.getAttribute('data-back-label')||'Back',
      subtotalLabel:mount.getAttribute('data-subtotal-label')||'Subtotal',
      shippingLabel:mount.getAttribute('data-shipping-label')||'Shipping',
      taxLabel:mount.getAttribute('data-tax-label')||'Tax',
      checkingLabel:mount.getAttribute('data-checking-label')||'Checking availability\\u2026',
      redirectingLabel:mount.getAttribute('data-redirecting-label')||'Taking you to the payment page\\u2026',
      outOfStockLabel:mount.getAttribute('data-oos-label')||'Sorry, that is out of stock.',
      goneLabel:mount.getAttribute('data-gone-label')||'An item in your cart is no longer available.',
      checkoutFailedLabel:mount.getAttribute('data-checkout-failed-label')||'Checkout is unavailable right now. Please try again.',
      captchaLabel:mount.getAttribute('data-captcha-label')||'Please complete the captcha.',
      orderLead:mount.getAttribute('data-order-lead')||'I\\u2019d like to order:', // localized order-summary lead-in
      yesLabel:mount.getAttribute('data-yes-label')||'Yes', // the value a ticked checkbox order field contributes
      brand:mount.getAttribute('data-brand')||'', // merchant brand/business name (for the email greeting)
      markets:markets,
      market:market,
      marketLabel:mount.getAttribute('data-market-label')||'Shop in',
      shipToLabel:mount.getAttribute('data-ship-to-label')||'Ship to',
      unavailableLabel:mount.getAttribute('data-unavailable-label')||'Not available in {market}',
      channels:channels
    };
  }
  // ---- MARKETS -----------------------------------------------------------------------------------
  //
  // ★ The market is chosen HERE, in the browser: a published site is static and may be hosted
  // anywhere, so there is no server to decide per request. The server re-checks everything that
  // matters — the price list, the currency, the channel and the ship-to country — at checkout.
  function readMarkets(mount){
    var raw=mount.getAttribute('data-markets');if(!raw){return [];}
    try{var p=JSON.parse(raw);return Object.prototype.toString.call(p)==='[object Array]'?p.filter(function(m){return m&&typeof m.id==='string';}):[];}catch(e){return [];}
  }
  function marketStoreKey(mount){return 'sw-market:'+siteKey(mount);}
  function browserRegion(){
    var langs=(navigator.languages&&navigator.languages.length)?navigator.languages:[navigator.language||''];
    for(var i=0;i<langs.length;i++){var parts=String(langs[i]||'').split('-');var r=parts.length>1?parts[parts.length-1].toUpperCase():'';if(r.length===2){return r;}}
    return '';
  }
  function shipsTo(m,region){var sh=(m&&m.ship)||[];for(var i=0;i<sh.length;i++){if(sh[i]===region){return true;}}return false;}
  // The visitor's own earlier choice; else the market for the page's language (the browser's region
  // deciding between several that share it); else the market shipping to their region; else the
  // first, the shop's default.
  function pickMarket(mount,markets){
    if(!markets.length){return null;}
    var stored='';try{stored=localStorage.getItem(marketStoreKey(mount))||'';}catch(e){}
    for(var i=0;i<markets.length;i++){if(markets[i].id===stored){return markets[i];}}
    var lang=String(document.documentElement.getAttribute('lang')||'').toLowerCase();
    var region=browserRegion();
    var forLang=markets.filter(function(m){var l=String(m.locale||'').toLowerCase();return !!l&&(l===lang||l===lang.split('-')[0]);});
    if(forLang.length){for(var j=0;j<forLang.length;j++){if(shipsTo(forLang[j],region)){return forLang[j];}}return forLang[0];}
    if(region){for(var k=0;k<markets.length;k++){if(shipsTo(markets[k],region)){return markets[k];}}}
    return markets[0];
  }
  function setMarket(mount,id){try{localStorage.setItem(marketStoreKey(mount),String(id));}catch(e){}window.location.reload();}
  // The cart a visitor is filling: one PER MARKET, so a basket never mixes currencies.
  function cartKey(mount,cfg){
    var base='sw-cart:'+siteKey(mount);
    if(!cfg.market){return base;}
    var key=base+':'+cfg.market.id;
    // A basket filled before the shop had markets moves into the DEFAULT market's cart, once — it was
    // priced in that market's terms — rather than vanishing when the key changed.
    if(cfg.markets[0]&&cfg.markets[0].id===cfg.market.id){
      try{var old=localStorage.getItem(base);if(old&&!localStorage.getItem(key)){localStorage.setItem(key,old);localStorage.removeItem(base);}}catch(e){}
    }
    return key;
  }
  // The price a button (or a {{sw-price}}) carries for the visitor's market — DISPLAY ONLY: the server
  // charges from its own sealed list. null = not sold in this market. Mirrors the publish rule: the
  // default (first) market alone also takes the plain price.
  function priceOf(el,cfg){
    var plain=Number(el.getAttribute('data-price'));
    if(!cfg.market){return isFinite(plain)&&plain>=0?plain:0;}
    var p={};try{p=JSON.parse(el.getAttribute('data-prices')||'{}')||{};}catch(e){p={};}
    if(Object.prototype.hasOwnProperty.call(p,cfg.market.id)){var v=Number(p[cfg.market.id]);return isFinite(v)&&v>=0?v:null;}
    // No price at all is not sold — never 0 (the publish reads it the same way).
    var rawPlain=el.getAttribute('data-price');
    if(cfg.markets[0]&&cfg.markets[0].id===cfg.market.id&&rawPlain!==null&&String(rawPlain).trim()!==''){return isFinite(plain)&&plain>=0?plain:null;}
    return null;
  }
  function unavailableText(cfg){return String(cfg.unavailableLabel||'').split('{market}').join(cfg.market?String(cfg.market.name||cfg.market.id):'');}
  // Every buy button and price on the page, for the visitor's market: a product not sold there cannot
  // be added and says so; a {{sw-price}} shows the market's price in its currency.
  function applyMarket(mount,cfg){
    if(!cfg.market){return;}
    var btns=q('[data-sw-cart-add]');
    for(var i=0;i<btns.length;i++){
      if(priceOf(btns[i],cfg)===null){btns[i].disabled=true;btns[i].setAttribute('aria-disabled','true');btns[i].setAttribute('data-sw-unavailable','');btns[i].title=unavailableText(cfg);}
    }
    var prices=q('[data-sw-price]');
    for(var j=0;j<prices.length;j++){
      var v=priceOf(prices[j],cfg);
      prices[j].textContent=v===null?unavailableText(cfg):money(v,cfg);
      if(v===null){prices[j].setAttribute('data-sw-unavailable','');}
    }
    bindSwitchers(mount,cfg);
  }
  function bindSwitchers(mount,cfg){
    var sws=q('[data-sw-market-switcher]');
    for(var i=0;i<sws.length;i++){(function(sel){
      if(sel.getAttribute('data-sw-bound')==='true'){return;}
      sel.setAttribute('data-sw-bound','true');
      if(!sel.options||!sel.options.length){for(var k=0;k<cfg.markets.length;k++){var o=mk('option',null,String(cfg.markets[k].name||cfg.markets[k].id));o.value=cfg.markets[k].id;sel.appendChild(o);}}
      sel.value=cfg.market.id;
      sel.addEventListener('change',function(){if(sel.value&&sel.value!==cfg.market.id){setMarket(mount,sel.value);}});
    })(sws[i]);}
  }
  // The ship-to country a checkout asks for: the market's countries, by name in the page's language.
  // A market shipping to one country has it chosen already.
  function shipToControl(cfg){
    var wrap=part('label','ship-to');wrap.appendChild(mk('span',null,(cfg.shipToLabel||'Ship to')+' *'));
    var sel=document.createElement('select');sel.required=true;sel.setAttribute('data-sw-ship-to','');sel.appendChild(mk('option',null,''));
    var names=null;try{names=new Intl.DisplayNames([document.documentElement.getAttribute('lang')||'en'],{type:'region'});}catch(e){names=null;}
    var codes=(cfg.market&&cfg.market.ship)||[];var rows=[];
    for(var i=0;i<codes.length;i++){var c=String(codes[i]);var n=c;try{n=(names&&names.of(c))||c;}catch(e){n=c;}rows.push([n,c]);}
    rows.sort(function(a,b){return a[0].localeCompare(b[0]);});
    for(var j=0;j<rows.length;j++){var o=mk('option',null,rows[j][0]);o.value=rows[j][1];sel.appendChild(o);}
    if(codes.length===1){sel.value=String(codes[0]);}
    wrap.appendChild(sel);
    return wrap;
  }
  function money(amount,cfg){
    // A market's prices read in ITS currency, formatted for the page's language.
    if(cfg.market&&cfg.market.currency&&typeof Intl!=='undefined'&&Intl.NumberFormat){
      try{return new Intl.NumberFormat(document.documentElement.getAttribute('lang')||undefined,{style:'currency',currency:String(cfg.market.currency)}).format(isFinite(amount)?amount:0);}catch(e){}
    }
    var n=(isFinite(amount)?amount:0).toFixed(cfg.decimals);
    return cfg.pos==='after'?(n+(cfg.symbol?(' '+cfg.symbol):'')):((cfg.symbol||'')+n);
  }
  // ---- storage (guarded; re-validates on read) ----
  function load(key){
    try{
      var raw=localStorage.getItem(key);if(!raw){return [];}
      var arr=JSON.parse(raw);if(Object.prototype.toString.call(arr)!=='[object Array]'){return [];}
      var out=[];
      for(var i=0;i<arr.length&&out.length<MAX_LINES;i++){
        var it=arr[i];if(!it||typeof it.sku!=='string'){continue;}
        var price=Number(it.price);if(!isFinite(price)||price<0){continue;}
        var qty=parseInt(it.qty,10);if(isNaN(qty)||qty<1){qty=1;}if(qty>MAX_QTY){qty=MAX_QTY;}
        out.push({sku:String(it.sku).slice(0,200),name:String(it.name||it.sku).slice(0,300),price:price,image:typeof it.image==='string'?it.image.slice(0,2048):'',qty:qty});
      }
      return out;
    }catch(e){return [];}
  }
  function save(key,items){try{localStorage.setItem(key,JSON.stringify(items));}catch(e){}}
  function totalOf(items,cfg){var f=Math.pow(10,cfg.decimals),c=0;for(var i=0;i<items.length;i++){c+=Math.round(items[i].price*f)*items[i].qty;}return c/f;}
  function lineTotal(it,cfg){var f=Math.pow(10,cfg.decimals);return Math.round(it.price*f)*it.qty/f;}
  function countOf(items){var n=0;for(var i=0;i<items.length;i++){n+=items[i].qty;}return n;}
  // ---- order summary (plain text, used by the deep-link channels) ----
  function orderText(items,cfg){
    var lines=[];
    for(var i=0;i<items.length;i++){var it=items[i];lines.push(it.qty+' x '+clip(it.name,80)+' ('+money(it.price,cfg)+') = '+money(lineTotal(it,cfg),cfg));}
    lines.push('Total: '+money(totalOf(items,cfg),cfg));
    return lines.join('\\n');
  }
  function itemsSummary(items){var p=[];for(var i=0;i<items.length;i++){p.push(items[i].qty+'x '+items[i].name);}return p.join(', ');}
  // Collected buyer-input fields → "Label: value" lines (blank values dropped). '' when there are none.
  // Reads whatever buyer-input controls exist under the host, in BOTH shapes the runtime needs: an
  // object keyed by the field's 'name' (what the checkout endpoint validates against) and a
  // label/value list (what a deep-link channel writes into its message). One reader, so an authored
  // cart and the default one can never collect different things.
  function collectFields(host,cfg){
    var out={values:{},list:[]};
    if(!host||!host.querySelectorAll){return out;}
    var wraps=host.querySelectorAll('[data-sw-part="order-field"],[data-sw-part="order-toggle"],[data-sw-part="order-choice"]');
    for(var w=0;w<wraps.length;w++){
      var wrap=wraps[w];
      var ctrls=wrap.querySelectorAll('input,select,textarea');
      var lab=wrap.querySelector('span,legend');
      var label=lab?String(lab.textContent||'').replace(/\\s*\\*$/,''):'';
      for(var c=0;c<ctrls.length;c++){
        var el=ctrls[c];
        // A radio group contributes only the checked member; an unticked checkbox contributes nothing.
        if(el.type==='radio'||el.type==='checkbox'){if(!el.checked){continue;}}
        var val=(el.type==='checkbox')?((cfg&&cfg.yesLabel)||'Yes'):String(el.value||'');
        val=val.replace(/^\\s+|\\s+$/g,'');
        if(!val){continue;}
        if(el.name){out.values[el.name]=val;}
        out.list.push({label:label||el.name||'',value:val});
      }
    }
    return out;
  }
  function fieldLines(values){
    if(!values||!values.length){return '';}
    var lines=[];for(var i=0;i<values.length;i++){var v=values[i];if(v&&v.value){lines.push(v.label+': '+v.value);}}
    return lines.join('\\n');
  }
  // The full order MESSAGE for a deep-link channel: a lead (the email greeting "Hi <brand> \\u2014 I'd
  // like to order:" for mailto, else the optional whatsapp intro), the order summary, then the collected
  // input fields as "Label: value" lines BELOW the order. Blocks are blank-line separated.
  function orderMessage(ch,items,cfg,values){
    var blocks=[];
    if(ch.kind==='mailto'){
      var greet=cfg.brand?('Hi '+cfg.brand+' \\u2014 '+cfg.orderLead):cfg.orderLead;
      blocks.push(greet+'\\n'+orderText(items,cfg));
    }else{
      if(ch.intro){blocks.push(ch.intro);}
      blocks.push(orderText(items,cfg));
    }
    var fl=fieldLines(values);if(fl){blocks.push(fl);}
    return blocks.join('\\n\\n');
  }
  // ---- channel execution. "values" (optional) are the collected buyer-input fields. ----
  function runChannel(ch,items,cfg,values){
    if(!items.length){return;}
    if(ch.kind==='whatsapp'){
      var num=String(ch.number||'').replace(/[^0-9]/g,'');if(!num){return;}
      window.open('https://wa.me/'+num+'?text='+encodeURIComponent(orderMessage(ch,items,cfg,values)),'_blank','noopener');
    }else if(ch.kind==='mailto'){
      if(!ch.email){return;}
      var subj=encodeURIComponent(ch.subject||'Order');
      window.location.href='mailto:'+ch.email+'?subject='+subj+'&body='+encodeURIComponent(orderMessage(ch,items,cfg,values));
    }else if(ch.kind==='payment'){
      var tpl=String(ch.urlTemplate||'');if(!tpl){return;}
      var url=tpl.split('{total}').join(encodeURIComponent(totalOf(items,cfg).toFixed(cfg.decimals)))
                 .split('{currency}').join(encodeURIComponent(cfg.code))
                 .split('{items}').join(encodeURIComponent(itemsSummary(items)));
      if(!/^https:\\/\\//i.test(url)){return;}
      window.open(url,'_blank','noopener');
    }
  }
  function channelLabel(ch){
    if(ch.label){return ch.label;}
    if(ch.kind==='whatsapp'){return 'Order via WhatsApp';}
    if(ch.kind==='mailto'){return 'Email your order';}
    if(ch.kind==='payment'){return 'Pay now';}
    if(ch.kind==='form'){return 'Place order';}
    return 'Send order';
  }
  // Clip a name for the order SUMMARY (text + json) so the cart_text/cart_json form fields stay well
  // under the server's per-field cap even for a full cart of long-named products (the canonical item
  // name in localStorage is the un-clipped one).
  function clip(s,n){s=String(s==null?'':s);return s.length>n?s.slice(0,n):s;}
  function cartJson(items){var out=[];for(var i=0;i<items.length;i++){var it=items[i];out.push({sku:clip(it.sku,80),name:clip(it.name,80),price:it.price,qty:it.qty});}return JSON.stringify(out);}
  // ---- cart icon (inline SVG; no external asset) ----
  function cartIcon(){
    var ns='http://www.w3.org/2000/svg';
    var svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','2');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
    var p=document.createElementNS(ns,'path');
    p.setAttribute('d','M6 6h15l-1.5 9h-12z M6 6l-2-3H2 M9 21a1 1 0 100-2 1 1 0 000 2z M18 21a1 1 0 100-2 1 1 0 000 2z');
    svg.appendChild(p);return svg;
  }
  // ---- trash icon (inline SVG) for the line remove button ----
  function trashIcon(){
    var ns='http://www.w3.org/2000/svg';
    var svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','2');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
    var d=['M3 6h18','M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6','M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2','M10 11v6','M14 11v6'];
    for(var i=0;i<d.length;i++){var pa=document.createElementNS(ns,'path');pa.setAttribute('d',d[i]);svg.appendChild(pa);}
    return svg;
  }
  // ---- Lucide minus / plus icons for the qty stepper (a horizontal bar, + a vertical bar when plus) ----
  function signIcon(isPlus){
    var ns='http://www.w3.org/2000/svg';
    var svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','2');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
    var bar=document.createElementNS(ns,'path');bar.setAttribute('d','M5 12h14');svg.appendChild(bar);
    if(isPlus){var v=document.createElementNS(ns,'path');v.setAttribute('d','M12 5v14');svg.appendChild(v);}
    return svg;
  }
  // ---- Lucide "x" close icon — two diagonals crossing at the viewBox centre (12,12), so a hover rotate() is centred ----
  function closeIcon(){
    var ns='http://www.w3.org/2000/svg';
    var svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','2');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
    var d=['M18 6 6 18','M6 6l12 12'];
    for(var i=0;i<d.length;i++){var pa=document.createElementNS(ns,'path');pa.setAttribute('d',d[i]);svg.appendChild(pa);}
    return svg;
  }
  // ---- CHECKOUT (a processed payment) ---------------------------------------------------------
  //
  // ★★ TWO STEPS, AND THE SECOND ONE SHOWS THE SERVER'S NUMBERS. The drawer computes a total for
  // display, but the amount actually charged is recomputed server-side from the publish-time catalog
  // snapshot — the browser never sends a price. So the review step renders the breakdown the SERVER
  // returned, not the one the cart was showing. A drawer showing one total while the provider charges
  // another is the single worst defect this feature can have, and a confirmation step on the server's
  // own figures removes the whole class rather than trying to keep two of them in step.
  //
  // ★ The cart is NOT cleared on redirect. The buyer is leaving for the provider's page and may well
  // come back without paying; clearing here would lose their basket for an abandoned payment. The
  // thank-you page clears it, on a confirmed paid status.
  function postCheckout(ch,items,cfg,values,onDone,prior,shipTo,guard){
    if(!window.__swp){onDone({error:'unavailable'});return;}
    var lines=[];
    for(var i=0;i<items.length;i++){lines.push({sku:items[i].sku,qty:items[i].qty});}
    var payload={items:lines,fields:values||{},_hpt:'',_elapsed:String(Date.now()-CART_STARTED),_ix:ixSnapshot()};
    // The captcha answer (under the provider's own field name) and the proof of work, when the channel asks.
    for(var g in guard){if(Object.prototype.hasOwnProperty.call(guard,g)){payload[g]=guard[g];}}
    // ★ Hands back the token of this buyer's own previous unpaid attempt so the server can cancel it
    // and return its units before reserving again. Without it, Checkout -> Back -> Checkout holds a
    // fresh reservation on every click.
    if(prior){payload.supersede=prior;}
    // The market and ship-to country: re-checked by the server against the market's own countries.
    if(cfg.market){payload.market=cfg.market.id;payload.shipTo=shipTo||'';}
    fetch(window.__swp(ch.key),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
      .then(function(res){return res.json().then(function(body){return {status:res.status,body:body};});})
      .then(function(r){
        if(r.status===200&&r.body&&r.body.redirectUrl){onDone({ok:true,data:r.body});return;}
        onDone({error:(r.body&&r.body.error)||'failed',sku:r.body&&r.body.sku,available:r.body&&r.body.available});
      })
      .catch(function(){onDone({error:'network'});});
  }

  // Hands the buyer to the provider. ★ A TOP-LEVEL NAVIGATION, not window.open: a popup opened after
  // an await is blocked by every browser, and the result would be a buyer who clicked Pay and saw
  // nothing happen. Re-checks https even though the server already did — this is the last place the
  // URL is ours to refuse.
  function goToProvider(url,token,key){
    if(!/^https:\\/\\//i.test(String(url||''))){return false;}
    try{if(token){localStorage.setItem(key+':txn',String(token));localStorage.removeItem(key+':pending');}}catch(e){}
    window.location.assign(url);
    return true;
  }

  // Renders the server's authoritative breakdown and a confirm button. Returns the panel element.
  // ★ Built from the RESPONSE, never from the cart's own arithmetic — that is the whole point of the
  // step. Every value goes in through textContent.
  function reviewPanel(data,cfg,onConfirm,onCancel){
    var panel=part('div','review');
    var h=part('div','review-title',cfg.reviewLabel||'Confirm your order');
    panel.appendChild(h);
    var rows=part('dl','review-lines');
    function row(label,value){
      var dt=document.createElement('dt');dt.textContent=label;
      var dd=document.createElement('dd');dd.textContent=value;
      rows.appendChild(dt);rows.appendChild(dd);
    }
    // A server amount, presented as the rest of the cart presents money: the shop's symbol on its chosen side,
    // or, in a market, that market's currency for the page's language (as money() does). Presentation only:
    // the digits are the server's (the thank-you page does the same). Where Intl cannot format a market's
    // currency, the server's string stands as it is, never re-rounded to the shop's display decimals.
    function shown(v){
      var s=String(v==null?'':v);
      if(!s){return s;}
      if(cfg.market&&cfg.market.currency){
        try{if(typeof Intl!=='undefined'&&Intl.NumberFormat&&isFinite(Number(s))){return new Intl.NumberFormat(document.documentElement.getAttribute('lang')||undefined,{style:'currency',currency:String(cfg.market.currency)}).format(Number(s));}}catch(e){}
        return s;
      }
      return cfg.pos==='after'?(s+(cfg.symbol?(' '+cfg.symbol):'')):((cfg.symbol||'')+s);
    }
    // A zero amount is a row the buyer need not read, whatever the currency's decimals ("0", "0.00", "0.000").
    function nonZero(v){return v!==undefined&&v!==null&&String(v)!==''&&Number(v)!==0;}
    var lines=(data&&data.lines)||[];
    // Every value here came from the server already formatted; the panel adds no arithmetic of its own.
    // (\\u00d7 keeps the shipped runtime ASCII: it is the multiplication sign.)
    for(var i=0;i<lines.length;i++){row(lines[i].qty+' \\u00d7 '+lines[i].name,shown(lines[i].amount||''));}
    var d=(data&&data.display)||{};
    if(d.subtotal!==undefined){row(cfg.subtotalLabel||'Subtotal',shown(d.subtotal));}
    if(nonZero(d.shipping)){row(cfg.shippingLabel||'Shipping',shown(d.shipping));}
    if(nonZero(d.tax)){row(cfg.taxLabel||'Tax',shown(d.tax));}
    panel.appendChild(rows);
    var totalRow=part('div','review-total');
    totalRow.appendChild(mk('span',null,cfg.totalLabel));
    totalRow.appendChild(mk('span',null,shown(d.total!==undefined?d.total:'')));
    panel.appendChild(totalRow);
    var pay=part('button','review-pay',cfg.payLabel||'Pay now');pay.type='button';pay.className='btn btn-primary btn-block';ripple(pay,true);
    pay.addEventListener('click',onConfirm);
    var back=part('button','review-cancel',cfg.backLabel||'Back');back.type='button';
    back.addEventListener('click',onCancel);
    panel.appendChild(pay);panel.appendChild(back);
    return panel;
  }

  // The whole checkout interaction, shared by the default drawer and an authored one.
  function startCheckout(ch,btn,mount,items,cfg,key,guards){
    if(!items.length){return;}
    var host=btn.parentNode;if(!host){return;}
    var prior=host.querySelector('[data-sw-part="review"]');
    if(prior){host.removeChild(prior);}
    var status=btn.nextSibling&&btn.nextSibling.getAttribute&&btn.nextSibling.getAttribute('data-sw-part')==='checkout-status'
      ? btn.nextSibling
      : (function(){var p2=part('p','checkout-status');host.insertBefore(p2,btn.nextSibling);return p2;})();
    status.textContent=cfg.checkingLabel||'Checking availability...';
    btn.disabled=true;

    // Buyer fields, when the channel declares any: collected by the SAME inline form a deep-link
    // channel uses, so one control vocabulary covers every channel kind.
    //
    // ★ VALIDATE FIRST. The server validates against the channel's declared fields and refuses the
    // order if a required one is missing — and a new field defaults to required — so without this a
    // merchant who adds one field turns their own Checkout button into a control that always fails
    // with a generic message. The browser's own bubbles say which field and why.
    var fform=host.querySelector('[data-sw-part="channel-form"]');
    if(fform&&typeof fform.reportValidity==='function'&&!fform.reportValidity()){
      btn.disabled=false;status.textContent='';
      return;
    }
    var values=collectFields(host,cfg).values;
    var shipTo='';
    if(cfg.market){
      var st=mount.querySelector('[data-sw-ship-to]');
      if(!st||!st.value){if(st&&typeof st.reportValidity==='function'){st.reportValidity();}btn.disabled=false;status.textContent='';return;}
      shipTo=st.value;
    }

    // The previous attempt's token, if this buyer already started one and came back.
    var prior='';
    try{prior=localStorage.getItem(key+':pending')||'';}catch(e){}

    // ★ The captcha first, then the proof of work, then the order: a checkout that asks for either is refused
    // without it, and this cart once sent neither, so every buyer was refused. The server's check spends the
    // captcha answer whatever the outcome, so the widget is reset after every answer, ready for the next try.
    var cap=ch.captcha&&guards?guards.checkout():null;
    if(guards){guards.wake();}
    // Drawn again if its script came too late the first time (a no-op once it is on the page).
    if(cap){cap.mount();}
    var guard={};
    (cap?cap.token():Promise.resolve('')).then(function(tk){
      if(tk){guard[cap.field]=tk;}
    },function(){throw new Error('captcha');}).then(function(){
      return ch.pow&&window.__swp?swPowSolve(payChallenge(ch.key)):'';
    }).then(function(sol){
      if(sol){guard._pow=sol;}
      postCheckout(ch,items,cfg,values,function(r){if(cap){cap.reset();}answered(r);},prior,shipTo,guard);
    }).catch(function(err){
      btn.disabled=false;
      status.textContent=err&&err.message==='captcha'?cfg.captchaLabel:(cfg.checkoutFailedLabel||'Checkout is unavailable right now. Please try again.');
    });

    function answered(r){
      btn.disabled=false;
      if(!r.ok){
        // ★ Named, actionable refusals. "Something went wrong" is what a buyer gets today from most
        // shops and it is why they leave; "the mug is out of stock" is a cart they can fix.
        if(r.error==='out_of_stock'){status.textContent=(cfg.outOfStockLabel||'Sorry, this is out of stock.')+(r.sku?' ('+r.sku+')':'');}
        else if(r.error==='unknown-sku'){status.textContent=cfg.goneLabel||'An item in your cart is no longer available.';}
        else{status.textContent=cfg.checkoutFailedLabel||'Checkout is unavailable right now. Please try again.';}
        return;
      }
      status.textContent='';
      // ★ Remembered HERE, not at redirect: a buyer who reaches the review panel and goes back has
      // already cost a provider session and a stock hold, and this is what lets the next attempt
      // reclaim them.
      try{if(r.data.token){localStorage.setItem(key+':pending',String(r.data.token));}}catch(e){}
      var panel=reviewPanel(r.data,cfg,function(){
        status.textContent=cfg.redirectingLabel||'Taking you to the payment page...';
        if(!goToProvider(r.data.redirectUrl,r.data.token,key)){
          status.textContent=cfg.checkoutFailedLabel||'Checkout is unavailable right now. Please try again.';
        }
      },function(){
        if(panel.parentNode){panel.parentNode.removeChild(panel);}
        btn.hidden=false;
      });
      btn.hidden=true;
      host.insertBefore(panel,status.nextSibling);
    }
  }

  // ---- authored-markup binding ----
  //
  // ★★ BIND, DO NOT BUILD. Everything below attaches behaviour to markup that already exists. It
  // creates exactly one kind of node — a clone of the author's own line <template> — and fills it
  // with textContent and setAttribute only, so an author-controlled line can never become a markup
  // sink.
  //
  // A part the author omitted is a feature they omitted: every lookup is tolerant, and nothing is
  // injected to compensate. That is the difference between "you may edit this" and "you may edit
  // this and the platform will put bits back".
  function bindAuthored(mount){
    mount.setAttribute('data-sw-enhanced','true');
    var cfg=readConfig(mount);
    var key=cartKey(mount,cfg);
    var items=load(key);
    var sent=false;
    applyMarket(mount,cfg);
    var guards=Guards(cfg);

    var drawer=part$(mount,'drawer');
    var list=part$(mount,'items');
    var tpl=part$(mount,'line-template');
    var count=part$(mount,'count');
    var empty=part$(mount,'empty');
    var foot=part$(mount,'foot');
    var totalEl=part$(mount,'total');
    var sentMsg=part$(mount,'sent-msg');
    var toggle=part$(mount,'toggle');

    // Without these three there is nothing to drive. Say so once, in the console, rather than
    // failing silently: a drawer that renders and does nothing is the hardest kind of bug to see.
    if(!drawer||!list||!tpl){
      if(window.console&&console.warn){console.warn('sitewright cart: the drawer is missing a required part (drawer / items / line-template) — see data-sw-part');}
      return;
    }

    function removeSku(sku){for(var i=0;i<items.length;i++){if(items[i].sku===sku){items.splice(i,1);return;}}}
    function persist(){save(key,items);render();}

    // ---- open / close -------------------------------------------------------------------------
    var scrollLocked=false,prevOverflow='';
    function lockScroll(){if(scrollLocked){return;}scrollLocked=true;prevOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';}
    function unlockScroll(){if(!scrollLocked){return;}scrollLocked=false;document.documentElement.style.overflow=prevOverflow;}
    function openDrawer(){
      var loose=false;
      try{loose=guards.openLoose(drawer,closeDrawer);}catch(e){loose=false;}
      if(!loose){
        if(drawer.showModal){try{drawer.showModal();}catch(e){drawer.setAttribute('open','');}}
        else{drawer.setAttribute('open','');}
      }
      lockScroll();
      guards.wake();
    }
    function closeDrawer(){if(drawer.close){drawer.close();}else{drawer.removeAttribute('open');unlockScroll();}}
    drawer.addEventListener('close',unlockScroll);
    if(toggle){toggle.addEventListener('click',openDrawer);}
    var openers=actions$(mount,'open');for(var oi=0;oi<openers.length;oi++){openers[oi].addEventListener('click',openDrawer);}
    var closers=actions$(mount,'close').concat(parts$(mount,'close'));
    for(var ci2=0;ci2<closers.length;ci2++){closers[ci2].addEventListener('click',closeDrawer);}
    // Backdrop click: a click whose coordinates fall OUTSIDE the dialog's own box is the backdrop.
    // A plain target check is not enough — the backdrop is the dialog element itself.
    drawer.addEventListener('click',function(e){
      if(e.target!==drawer){return;}
      var r=drawer.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){closeDrawer();}
    });
    var clears=actions$(mount,'clear').concat(parts$(mount,'clear'));
    for(var cl=0;cl<clears.length;cl++){clears[cl].addEventListener('click',function(){items.length=0;persist();});}

    // ---- channel buttons ----------------------------------------------------------------------
    // An authored button declares which channel it fires. An unknown key is REFUSED rather than
    // wired to nothing: a dead checkout button is worse than a missing one, because it looks fine.
    var chButtons=q('[data-sw-action^="channel:"]',mount);
    for(var cb=0;cb<chButtons.length;cb++){
      (function(btn){
        var wanted=String(btn.getAttribute('data-sw-action')||'').slice('channel:'.length);
        var ch=null;
        for(var k=0;k<cfg.channels.length;k++){if(cfg.channels[k].key===wanted){ch=cfg.channels[k];break;}}
        if(!ch){
          if(window.console&&console.warn){console.warn('sitewright cart: no channel named "'+wanted+'" is configured');}
          btn.setAttribute('data-sw-unconfigured','');
          return;
        }
        if(ch.kind==='checkout'){
          // A market's checkout asks where it ships. An author who placed their own
          // [data-sw-ship-to] select keeps it; otherwise the platform's goes in before the button.
          if(cfg.market&&!mount.querySelector('[data-sw-ship-to]')&&btn.parentNode){btn.parentNode.insertBefore(shipToControl(cfg),btn);}
          // Likewise the captcha: into the author's own captcha part, else just before the button.
          if(ch.captcha){guards.checkout(part$(mount,'captcha'),btn);}
          btn.addEventListener('click',function(){startCheckout(ch,btn,mount,items,cfg,key,guards);});
          return;
        }
        // ★ The author's own order-field controls, in the deep-link message shape. The default
        // drawer collects these for whatsapp/mailto through its inline form; an authored drawer that
        // dropped them silently sent an order with the buyer's answers missing.
        btn.addEventListener('click',function(){runChannel(ch,items,cfg,collectFields(btn.parentNode||mount,cfg).list);});
      })(chButtons[cb]);
    }

    // ---- render -------------------------------------------------------------------------------
    function render(){
      var n=countOf(items);
      if(count){count.textContent=String(n);if(n>0){count.removeAttribute('hidden');}else{count.setAttribute('hidden','');}}
      if(sentMsg){sentMsg.style.display=sent?'':'none';}
      if(empty){empty.style.display=(!items.length&&!sent)?'':'none';}
      list.style.display=(items.length&&!sent)?'':'none';
      if(foot){foot.style.display=(items.length&&!sent)?'':'none';}
      while(list.firstChild){list.removeChild(list.firstChild);}
      for(var i=0;i<items.length;i++){
        (function(it){
          // ★ The ONE node this function creates: a clone of the author's own template.
          var frag=tpl.content?tpl.content.cloneNode(true):null;
          if(!frag){return;}
          var nameEl=frag.querySelector('[data-sw-field="name"]');if(nameEl){nameEl.textContent=it.name;}
          var priceEl=frag.querySelector('[data-sw-field="price"]');if(priceEl){priceEl.textContent=money(it.price,cfg);}
          var qtyEl=frag.querySelector('[data-sw-field="qty"]');if(qtyEl){qtyEl.textContent=String(it.qty);}
          var subEl=frag.querySelector('[data-sw-field="subtotal"]');if(subEl){subEl.textContent=money(lineTotal(it,cfg),cfg);}
          var imgEl=frag.querySelector('[data-sw-field="image"]');
          if(imgEl){
            if(it.image){
              // src via setAttribute; no referrer leak, and a broken image removes itself rather
              // than leaving an empty box in the author's layout.
              imgEl.setAttribute('referrerpolicy','no-referrer');
              imgEl.setAttribute('loading','lazy');
              imgEl.onerror=function(){if(imgEl.parentNode){imgEl.parentNode.removeChild(imgEl);}};
              imgEl.setAttribute('src',it.image);
            }else if(imgEl.parentNode){imgEl.parentNode.removeChild(imgEl);}
          }
          var inc=frag.querySelector('[data-sw-action="inc"]');
          if(inc){inc.addEventListener('click',function(){if(it.qty<MAX_QTY){it.qty+=1;}persist();});}
          var dec=frag.querySelector('[data-sw-action="dec"]');
          if(dec){dec.addEventListener('click',function(){it.qty-=1;if(it.qty<1){removeSku(it.sku);}persist();});}
          var rm=frag.querySelector('[data-sw-action="remove"]');
          if(rm){rm.addEventListener('click',function(){removeSku(it.sku);persist();});}
          // The clone is a DocumentFragment; appending it moves its children into the list.
          list.appendChild(frag);
        })(items[i]);
      }
      if(totalEl){totalEl.textContent=money(totalOf(items,cfg),cfg);}
    }

    // ---- add to cart --------------------------------------------------------------------------
    function add(btn){
      sent=false;
      var sku=btn.getAttribute('data-sku')||btn.getAttribute('data-name');if(!sku){return;}
      // Not sold in this market: the button is disabled, and a stray click adds nothing.
      var price=priceOf(btn,cfg);if(price===null){return;}
      var existing=null;for(var i=0;i<items.length;i++){if(items[i].sku===sku){existing=items[i];break;}}
      if(existing){if(existing.qty<MAX_QTY){existing.qty+=1;}}
      else{
        if(items.length>=MAX_LINES){return;}
        items.push({sku:String(sku).slice(0,200),name:(btn.getAttribute('data-name')||sku).slice(0,300),price:price,image:(btn.getAttribute('data-image')||'').slice(0,2048),qty:1});
      }
      persist();
      if(toggle){
        // Same affordance as the default drawer: pulse rather than popping the modal open, so a
        // visitor can add several things without the overlay swallowing their next click.
        toggle.setAttribute('data-sw-pulse','');
        void toggle.offsetWidth;
        setTimeout(function(){toggle.removeAttribute('data-sw-pulse');},700);
      }
    }
    var adders=q('[data-sw-cart-add]');
    for(var ai=0;ai<adders.length;ai++){(function(b){b.addEventListener('click',function(){add(b);});})(adders[ai]);}

    // An authored drawer may be shown from the start (an open dialog, a cart page): its captcha is drawn now.
    if(drawer.open||drawer.hasAttribute('open')){guards.wake();}
    render();
  }


  // Find a part WITHIN this mount, never across mounts.
  function part$(root,name){return root.querySelector('[data-sw-part="'+name+'"]');}
  function parts$(root,name){return q('[data-sw-part="'+name+'"]',root);}
  function field$(root,name){return root.querySelector('[data-sw-field="'+name+'"]');}
  function actions$(root,name){return q('[data-sw-action="'+name+'"]',root);}
  // True when the author supplied their own drawer markup. Self-describing: no flag to keep in step.
  function isAuthored(mount){return !!mount.querySelector('[data-sw-part]');}

  // ---- enhance one mount ----
  function enhance(mount){
    if(mount.getAttribute('data-sw-enhanced')==='true'){return;}
    if(isAuthored(mount)){bindAuthored(mount);return;}
    var cfg=readConfig(mount);
    var key=cartKey(mount,cfg);
    var items=load(key);
    applyMarket(mount,cfg);
    var guards=Guards(cfg);
    var started=Date.now(); // for the /f time-trap (_elapsed must be >= the server minimum)
    // …and for the /f INTERACTION gate, which drops a submission carrying no trusted input at all. The
    // cart builds its own payload rather than reusing the form runtime's, so it has to collect its own
    // evidence — miss this and every order silently vanishes, exactly like a bot. Counts trusted events
    // only (isTrusted is false for anything a script dispatches); passive, so it never delays typing.
    var ixP=0,ixK=0,ixF={};
    function ixNote(e,kind){
      if(!e||e.isTrusted===false)return;
      if(kind==='p')ixP++;else ixK++;
      var t=e.target;if(t&&t.name)ixF[t.name]=1;
    }
    var sent=false; // true after a successful form-channel submit → show the "order sent" panel

    var toggle=part('button','toggle');toggle.type='button';toggle.setAttribute('aria-label',cfg.toggleLabel);
    var tab=mk('span','sw-cart-tab');tab.appendChild(cartIcon());tab.appendChild(mk('span',null,cfg.toggleLabel));toggle.appendChild(tab);ripple(tab,true);
    var count=part('span','count');toggle.appendChild(count);

    var dialog=document.createElement('dialog');
    dialog.setAttribute('aria-label',cfg.title);
    // Title as a DIV (see the CSS note): a per-page drawer must not add to the document outline. The
    // dialog carries the title as its aria-label instead, so it keeps an accessible name — a <dialog>
    // never took one from a contained heading anyway.
    var head=part('div','head');var h=part('div','title',cfg.title);var close=part('button','close');close.type='button';close.setAttribute('aria-label','Close cart');close.appendChild(closeIcon());ripple(close);
    head.appendChild(h);
    // A shop selling in several markets lets the visitor change theirs where they see the prices.
    if(cfg.market&&cfg.markets.length>1){
      var mwrap=part('label','market');var msel=document.createElement('select');
      msel.setAttribute('data-sw-market-switcher','');msel.setAttribute('aria-label',cfg.marketLabel||'Shop in');
      mwrap.appendChild(msel);head.appendChild(mwrap);
    }
    head.appendChild(close);
    var list=part('ul','items');
    var empty=part('p','empty',cfg.emptyLabel);
    var foot=part('div','foot');
    var totalRow=part('div','total');var stLabel=mk('span',null,cfg.totalLabel);var stVal=mk('span',null,'');totalRow.appendChild(stLabel);totalRow.appendChild(stVal);
    // ★ The note has to match what the button DOES. "Prices are indicative, the seller confirms the
    // final price" is true of a WhatsApp/email cart and false above a Pay button that charges a card.
    var takesPayment=false;
    for(var ni=0;ni<cfg.channels.length;ni++){if(cfg.channels[ni].kind==='checkout'){takesPayment=true;break;}}
    var note=part('p','note',takesPayment?cfg.checkoutNote:cfg.note);
    foot.appendChild(totalRow);foot.appendChild(note);
    // Channels: deep-link kinds (whatsapp/mailto/payment) render as a button; a "form" kind renders an
    // inline order form that POSTs to the resolved /f endpoint (the first form channel wins). A whatsapp/
    // mailto channel WITH configured "fields" renders a collapsible input form instead of firing on click.
    var formCh=null;
    for(var ci=0;ci<cfg.channels.length;ci++){
      var chx=cfg.channels[ci];
      if(chx.kind==='form'){if(!formCh){formCh=chx;}continue;}
      (function(ch){
        var b=part('button','channel',channelLabel(ch));b.type='button';b.className='btn btn-primary btn-block';ripple(b,true);
        var cf=(ch.kind==='whatsapp'||ch.kind==='mailto')?buildChannelForm(ch,b):null;
        if(cf){
          // The button toggles the field form; the form's own submit performs the order (after validation).
          b.setAttribute('aria-expanded','false');
          b.addEventListener('click',function(){
            var opening=cf.form.hidden;
            cf.form.hidden=!opening;
            b.setAttribute('aria-expanded',opening?'true':'false');
            if(opening){cf.open();}
          });
          foot.appendChild(b);foot.appendChild(cf.form);
        }else if(ch.kind==='checkout'){
          // ★ The fields go in BEFORE the button, inside the same parent: startCheckout reads them
          // from the button's own parentNode. A checkout channel that declares fields and rendered
          // none was a button that could only ever fail.
          var kf=buildChannelForm(ch,null,true);
          if(kf){foot.appendChild(kf.form);}
          // One ship-to question, however many providers the market offers.
          if(cfg.market&&!foot.querySelector('[data-sw-ship-to]')){foot.appendChild(shipToControl(cfg));}
          b.addEventListener('click',function(){startCheckout(ch,b,mount,items,cfg,key,guards);});
          foot.appendChild(b);
          if(ch.captcha){guards.checkout(null,b);}
        }else{
          b.addEventListener('click',function(){runChannel(ch,items,cfg);});
          foot.appendChild(b);
        }
      })(chx);
    }
    if(formCh&&formCh.formId&&window.__swf){foot.appendChild(buildOrderForm(formCh));}
    var clear=part('button','clear',cfg.clearLabel);clear.type='button';ripple(clear);
    clear.addEventListener('click',function(){items.length=0;persist();});
    foot.appendChild(clear);
    // The post-order confirmation panel (form channel). Kept OUT of the foot (which hides when the cart
    // empties) so the success message stays visible after a submit clears the cart. Toggled in render().
    var sentMsg=part('p','sent-msg',cfg.sentLabel);
    dialog.appendChild(head);dialog.appendChild(empty);dialog.appendChild(list);dialog.appendChild(foot);dialog.appendChild(sentMsg);
    mount.appendChild(toggle);mount.appendChild(dialog);
    if(cfg.market){bindSwitchers(mount,cfg);}

    // A whatsapp/mailto channel WITH custom "fields": a collapsible inline form collecting the buyer
    // inputs, then opening the deep link with them appended as "Label: value" lines (see orderMessage).
    // Returns { form, open } or null when the channel declares no fields (then the button fires directly).
    // "toggleBtn" is the channel button that shows/hides this form — its aria-expanded is re-synced on
    // submit. Values flow through input .value into the (URL-encoded) deep link — never HTML; no new sink.
    // 'bare' builds the FIELDS ONLY — visible, with no submit button and no submit handler. That is
    // what a checkout needs: the buyer fills the fields in place and the channel's own Checkout
    // button reads them, rather than the form submitting itself.
    function buildChannelForm(ch,toggleBtn,bare){
      var fields=(ch&&ch.fields&&ch.fields.length)?ch.fields:null;
      if(!fields){return null;}
      var form=part('form','channel-form');if(!bare){form.hidden=true;}
      var inputs=[];
      for(var i=0;i<fields.length;i++){
        (function(f,idx){
          var label=clip(String(f&&f.label!=null?f.label:''),60);
          if(!label){return;}
          var type=(f&&typeof f.type==='string')?f.type:'text';
          var req=!!(f&&f.required);
          var opts=(f&&f.options&&f.options.length)?f.options:null;
          var prompt=req?(label+' *'):label;

          // SELECT — one <option> per choice. A required select gets a leading EMPTY option so the browser's
          // own validity check fails while nothing is chosen (a select whose first option is a real choice is
          // never "empty", so 'required' would be a no-op).
          if(type==='select'&&opts){
            var wrapS=part('label','order-field');wrapS.appendChild(mk('span',null,prompt));
            var sel=document.createElement('select');if(req){sel.required=true;sel.appendChild(mk('option',null,''));}
            if(f&&f.name){sel.name=String(f.name);}
            for(var s=0;s<opts.length;s++){var o=mk('option',null,String(opts[s]));o.value=String(opts[s]);sel.appendChild(o);}
            wrapS.appendChild(sel);form.appendChild(wrapS);
            inputs.push({label:label,read:function(){return sel.value||'';},focus:function(){sel.focus();}});
            return;
          }

          // RADIO — a <fieldset>/<legend> group. 'required' goes on EVERY input of the group: the browser
          // treats same-name radios as one constraint, so any of them carrying it blocks submit, and marking
          // all keeps it true no matter which the operator reorders to the front.
          if(type==='radio'&&opts){
            var fs=part('fieldset','order-choice');fs.appendChild(mk('legend',null,prompt));
            var gname='sw-of-'+idx+'-'+Math.random().toString(36).slice(2,8); // unique per group, per form
            var radios=[];
            for(var r=0;r<opts.length;r++){
              var rowL=part('label','order-option');
              var ri=document.createElement('input');ri.type='radio';ri.name=(f&&f.name)?String(f.name):gname;ri.value=String(opts[r]);
              if(req){ri.required=true;}
              rowL.appendChild(ri);rowL.appendChild(mk('span',null,String(opts[r])));
              fs.appendChild(rowL);radios.push(ri);
            }
            form.appendChild(fs);
            inputs.push({label:label,read:function(){for(var k=0;k<radios.length;k++){if(radios[k].checked){return radios[k].value;}}return '';},focus:function(){if(radios[0]){radios[0].focus();}}});
            return;
          }

          // CHECKBOX — a single toggle. Ticked contributes the localized "Yes"; UNticked contributes nothing
          // at all (the blank-value drop below), so an order never carries a line the buyer did not ask for.
          if(type==='checkbox'){
            var wrapC=part('label','order-toggle');
            var cb=document.createElement('input');cb.type='checkbox';if(req){cb.required=true;}
            if(f&&f.name){cb.name=String(f.name);}
            wrapC.appendChild(cb);wrapC.appendChild(mk('span',null,prompt));
            form.appendChild(wrapC);
            inputs.push({label:label,read:function(){return cb.checked?cfg.yesLabel:'';},focus:function(){cb.focus();}});
            return;
          }

          // Everything else is a one-line/multi-line text control. An unknown type (an older field written by
          // a newer editor, or a choice type whose options row is empty) degrades to 'text' rather than
          // emitting an input the browser would not understand.
          var t=(type==='textarea'||type==='tel'||type==='email'||type==='number'||type==='url'||type==='date'||type==='time')?type:'text';
          var wrap=part('label','order-field');wrap.appendChild(mk('span',null,prompt));
          var inp=t==='textarea'?document.createElement('textarea'):document.createElement('input');
          if(t!=='textarea'){inp.type=t;}if(req){inp.required=true;}
          if(f&&f.name){inp.name=String(f.name);}
          wrap.appendChild(inp);form.appendChild(wrap);
          inputs.push({label:label,read:function(){return inp.value||'';},focus:function(){inp.focus();}});
        })(fields[i],i);
      }
      // ★ A bare form owns no submit: returning here leaves a form whose only job is to hold the
      // controls, so reportValidity() still guards required fields before the checkout POST.
      if(bare){return {form:form,open:function(){if(inputs[0]){inputs[0].focus();}}};}
      var submit=part('button','channel-submit',channelLabel(ch));submit.type='submit';submit.className='btn btn-primary btn-block';ripple(submit,true);
      var status=part('p','channel-status');
      form.appendChild(submit);form.appendChild(status);
      form.addEventListener('submit',function(e){
        e.preventDefault();
        if(!items.length){status.textContent='Your cart is empty.';return;}
        // Native (in-browser) validation governs required fields now (no novalidate): a required-but-empty
        // field blocks submit before this handler runs, so here we just collect the non-empty values.
        var values=[];
        for(var i=0;i<inputs.length;i++){
          var v=(inputs[i].read()||'').trim();
          if(v){values.push({label:inputs[i].label,value:v});}
        }
        runChannel(ch,items,cfg,values);
        // Collapse + re-sync the toggle's a11y state so it doesn't report "expanded" over a hidden form.
        form.hidden=true;status.textContent='';toggleBtn.setAttribute('aria-expanded','false');
      });
      return {form:form,open:function(){if(inputs[0]){inputs[0].focus();}}};
    }

    // The "form" channel: an inline order form (contact fields) that POSTs name/email/phone/note +
    // cart_text + cart_json to the resolved /f endpoint — reusing the spam-guarded submission pipeline
    // (honeypot _hpt empty, _elapsed time-trap). No new sink: values go through value/JSON, never HTML.
    function buildOrderForm(ch){
      var form=part('form','order');
      form.addEventListener('pointerdown',function(e){ixNote(e,'p');},{passive:true});
      form.addEventListener('touchstart',function(e){ixNote(e,'p');},{passive:true});
      form.addEventListener('keydown',function(e){ixNote(e,'k');},{passive:true});
      form.addEventListener('input',function(e){ixNote(e,'k');},{passive:true}); // autofill + paste
      // ★ The buyer fields are the CHANNEL's own, declared in shop settings — they used to be a fixed
      // name/email/phone/note baked in here. Fixed fields could not ask for a delivery address or a PO
      // number, and worse, the endpoint validates against the FORM, so any required field the cart did
      // not send rejected every order. The platform now provisions that form FROM this same list, so
      // the two cannot disagree. A channel with no fields still posts the order itself.
      var defs=(ch&&ch.fields&&ch.fields.length)?ch.fields:[];
      var inputs=[];
      for(var fi=0;fi<defs.length;fi++){
        (function(f){
          var label=clip(String(f&&f.label!=null?f.label:''),60);
          var name=String(f&&f.name!=null?f.name:'');
          if(!name){return;}
          var wrap=part('label','order-field');wrap.appendChild(mk('span',null,label||name));
          var type=String(f&&f.type!=null?f.type:'text');
          var inp;
          if(type==='textarea'){inp=document.createElement('textarea');}
          else if((type==='select'||type==='radio')&&f.options&&f.options.length){
            inp=document.createElement('select');
            for(var oi=0;oi<f.options.length;oi++){var o=document.createElement('option');o.value=String(f.options[oi]);o.textContent=String(f.options[oi]);inp.appendChild(o);}
          }
          else{inp=document.createElement('input');inp.type=(type==='email'||type==='tel'||type==='number'||type==='date')?type:'text';}
          inp.name=name;if(f&&f.required){inp.required=true;}
          wrap.appendChild(inp);form.appendChild(wrap);
          inputs.push({name:name,el:inp});
        })(defs[fi]);
      }
      var submit=part('button','order-submit',channelLabel(ch));submit.type='submit';submit.className='btn btn-primary btn-block';ripple(submit,true);
      var status=part('p','order-status');
      form.appendChild(submit);form.appendChild(status);
      // CAPTCHA, when the channel asks for it: the project's, drawn by the shared guard, which loads the vendor's
      // script itself. (This form used to borrow a contact form's widget markup and so worked only on a page that
      // also had a captcha contact form loading the script, and never with reCAPTCHA v3.)
      var cap=ch&&ch.captcha?guards.captcha(null,submit):null;
      form.addEventListener('submit',function(e){
        e.preventDefault();
        if(!items.length){return;}
        // Native validation already enforced every required field before submit.
        var ixN=0;for(var ixk in ixF){if(Object.prototype.hasOwnProperty.call(ixF,ixk))ixN++;}
        var payload={_hpt:'',_elapsed:String(Date.now()-started),_ix:ixP+'.'+ixK+'.'+ixN,cart_text:orderText(items,cfg),cart_json:cartJson(items)};
        for(var pi=0;pi<inputs.length;pi++){payload[inputs[pi].name]=inputs[pi].el.value;}
        submit.disabled=true;status.textContent='Sending\u2026';
        if(cap){cap.mount();}
        // An unanswered captcha is said here rather than costing a round trip to be refused by the server.
        (cap?cap.token():Promise.resolve('')).then(function(tk){
          if(tk){payload[cap.field]=tk;}
        },function(){throw new Error('captcha');}).then(function(){
          // Assembled at submit time from the encoded blob — the URL is never in the markup.
          return fetch(window.__swf(ch.formId),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
        }).then(function(res){
          if(!res.ok){throw new Error('bad status');}
          // The answer is spent: a later order gets a fresh puzzle.
          if(cap){cap.reset();}
          // Flip to the sent state BEFORE render() so the confirmation panel (not the now-empty cart)
          // is what shows; submit stays disabled (the form is hidden until a new item is added).
          sent=true;items.length=0;form.reset();status.textContent='';persist();
        }).catch(function(err){
          var unanswered=err&&err.message==='captcha';
          if(cap&&!unanswered){cap.reset();}
          status.textContent=unanswered?cfg.captchaLabel:'Sorry, something went wrong. Please try again.';
          submit.disabled=false;
        });
      });
      return form;
    }

    function render(){
      var n=countOf(items);
      count.textContent=String(n);if(n>0){count.removeAttribute('hidden');}else{count.setAttribute('hidden','');}
      // Three drawer states: the order-sent confirmation (sent), the cart (items), or the empty notice.
      sentMsg.style.display=sent?'block':'none';
      empty.style.display=(!items.length&&!sent)?'block':'none';
      list.style.display=(items.length&&!sent)?'block':'none';
      foot.style.display=(items.length&&!sent)?'block':'none';
      // rebuild the list (textContent only)
      while(list.firstChild){list.removeChild(list.firstChild);}
      for(var i=0;i<items.length;i++){
        (function(it){
          var li=part('li','line');
          // Optional product thumbnail (only when the item carries an image URL; src via setAttribute, never HTML).
          if(it.image){var thumb=part('div','thumb');var img=document.createElement('img');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.onerror=function(){if(thumb.parentNode){thumb.parentNode.removeChild(thumb);}};img.src=it.image;thumb.appendChild(img);li.appendChild(thumb);}
          var body=part('div','line-body');
          body.appendChild(part('div','line-name',it.name));
          // One controls row under the title: base price, qty stepper, remove (trash), then the line subtotal.
          var row=part('div','line-controls');
          var pr=part('span','line-price',money(it.price,cfg));
          var ctrl=part('div','qty');
          var minus=mk('button');minus.type='button';minus.setAttribute('aria-label','Decrease quantity');minus.appendChild(signIcon(false));ripple(minus);
          var qv=mk('span',null,String(it.qty));
          var plus=mk('button');plus.type='button';plus.setAttribute('aria-label','Increase quantity');plus.appendChild(signIcon(true));ripple(plus);
          minus.addEventListener('click',function(){it.qty-=1;if(it.qty<1){removeSku(it.sku);}persist();});
          plus.addEventListener('click',function(){if(it.qty<MAX_QTY){it.qty+=1;}persist();});
          ctrl.appendChild(minus);ctrl.appendChild(qv);ctrl.appendChild(plus);
          var rm=part('button','remove');rm.type='button';rm.setAttribute('aria-label','Remove');rm.appendChild(trashIcon());ripple(rm);
          rm.addEventListener('click',function(){removeSku(it.sku);persist();});
          var sub=part('span','line-subtotal',money(lineTotal(it,cfg),cfg));
          row.appendChild(pr);row.appendChild(ctrl);row.appendChild(rm);row.appendChild(sub);
          body.appendChild(row);li.appendChild(body);
          list.appendChild(li);
        })(items[i]);
      }
      stVal.textContent=money(totalOf(items,cfg),cfg);
    }
    function persist(){save(key,items);render();}
    function removeSku(sku){for(var i=0;i<items.length;i++){if(items[i].sku===sku){items.splice(i,1);return;}}}
    function add(btn){
      sent=false; // a new item returns the drawer from the sent-confirmation back to the cart
      var wasEmpty=items.length===0; // drives the one-time reveal below
      var sku=btn.getAttribute('data-sku')||btn.getAttribute('data-name');if(!sku){return;}
      // Not sold in this market: the button is disabled, and a stray click adds nothing.
      var price=priceOf(btn,cfg);if(price===null){return;}
      var existing=null;for(var i=0;i<items.length;i++){if(items[i].sku===sku){existing=items[i];break;}}
      if(existing){if(existing.qty<MAX_QTY){existing.qty+=1;}}
      else{if(items.length>=MAX_LINES){return;}items.push({sku:String(sku).slice(0,200),name:(btn.getAttribute('data-name')||sku).slice(0,300),price:price,image:(btn.getAttribute('data-image')||'').slice(0,2048),qty:1});}
      persist();
      // Feedback WITHOUT interrupting browsing (so multiple items can be added in a row): pulse the
      // button, bump the floating cart, and update its count badge (in render()). The cart toggle is
      // the affordance to open the drawer + check out — we don't pop a modal on every add.
      btn.setAttribute('data-sw-added','true');setTimeout(function(){btn.removeAttribute('data-sw-added');},800);
      toggle.setAttribute('data-sw-bump','1');setTimeout(function(){toggle.removeAttribute('data-sw-bump');},400);
      // PULSE halo: remove + force reflow + re-set so the ::after animation RESTARTS on every add (even
      // rapid repeat adds within the .6s window); the end state is opacity:0 so leaving it set is invisible.
      toggle.removeAttribute('data-sw-pulse');void toggle.offsetWidth;toggle.setAttribute('data-sw-pulse','1');
      // …EXCEPT on the very first item: open the drawer once, so a first-time shopper actually SEES
      // where the cart lives and that the click worked. From the second item on, the pulse + badge
      // above carry it, so adding several things in a row is still uninterrupted. The trigger is
      // wasEmpty, not a once-per-session flag, so emptying the cart re-arms the reveal — a shopper who
      // cleared it is starting over too. (No backticks in this string: it is a template literal.)
      if(wasEmpty){openDrawer();}
    }

    // Lock PAGE scroll while the drawer is open (the modal <dialog> traps focus but does not stop the
    // page behind from scrolling). Guarded + idempotent; restores the prior inline overflow on close.
    var scrollLocked=false,prevOverflow='';
    function lockScroll(){if(scrollLocked){return;}scrollLocked=true;prevOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';}
    function unlockScroll(){if(!scrollLocked){return;}scrollLocked=false;document.documentElement.style.overflow=prevOverflow;}
    function closeDrawer(){if(dialog.close){dialog.close();}else{dialog.removeAttribute('open');unlockScroll();}}
    // Open first, THEN lock scroll — so a throwing showModal() (e.g. sandboxed iframe) can't strand overflow:hidden.
    // A function DECLARATION so it is hoisted above add()'s first-item call site.
    function openDrawer(){
      if(dialog.open){return;} // already showing (rapid repeat add) — showModal() would throw
      try{if(!guards.openLoose(dialog,closeDrawer,mount)){if(typeof dialog.showModal==='function'){dialog.showModal();}else{dialog.setAttribute('open','');}}}
      catch(e){dialog.setAttribute('open','');}
      lockScroll();
      guards.wake();
    }
    toggle.addEventListener('click',openDrawer);
    close.addEventListener('click',closeDrawer);
    // 'close' fires for Esc + dialog.close() (button/backdrop) → always restore scroll there.
    dialog.addEventListener('close',unlockScroll);
    // Only the BACKDROP closes on a click — a click on the drawer's own empty space must NOT. A native
    // <dialog> reports e.target===dialog for both, so distinguish by the point being outside the panel
    // rect. (Esc still closes natively; both paths trigger the slide-out via the CSS transition.)
    dialog.addEventListener('click',function(e){
      if(e.target!==dialog){return;}
      var r=dialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){closeDrawer();}
    });
    q('[data-sw-cart-add]').forEach(function(btn){btn.addEventListener('click',function(e){e.preventDefault();add(btn);});});

    mount.setAttribute('data-sw-enhanced','true');
    render();
  }
  function init(){
    // Enhance a SINGLE mount (config is identical across mounts — all read website.shop), so a page
    // that has {{sw-cart}} both inline and in the footer slot still shows one cart, not two.
    var mount=q('[data-sw-cart]')[0];
    if(!mount&&q('[data-sw-cart-add]').length){mount=document.createElement('div');mount.setAttribute('data-sw-cart','');document.body.appendChild(mount);}
    if(mount){enhance(mount);}
  }
  if(document.readyState!=='loading'){init();}else{document.addEventListener('DOMContentLoaded',init);}
})();`;

/** Whether an authored HTML/template string uses the mini-shop cart (the {{sw-cart}}/{{sw-add-to-cart}} helpers or the rendered markers). */
export function usesCart(html: string | null | undefined): boolean {
  return typeof html === 'string' && hasCartMarker(html);
}

/**
 * Resolve the submission endpoint for every `form` shop channel — the cart cannot build
 * `/f/<projectId>/<formId>` client-side, so the publish/preview render projection fills `endpoint` here
 * from `formEndpoint(formId)`. Returns a shallow copy; non-form channels and an absent/channel-less shop
 * pass through unchanged. Pure — no side effects. Call when projecting `website.shop` into a render ctx.
 */
export function resolveShopChannels(
  shop: unknown,
  formEndpoint: (formId: string) => string,
  /** The PROJECT's captcha provider + public site key. Carried onto the shop so the {{sw-cart}} helper
   *  can stamp it on the mount — the helper reads `website.shop`, and the render context's own
   *  `captcha` is only visible to the post-render form pass, not to a Handlebars helper. */
  captcha?: { provider: string; siteKey: string },
): unknown {
  if (!shop || typeof shop !== 'object' || Array.isArray(shop)) return shop;
  const s = shop as Record<string, unknown>;
  if (!Array.isArray(s.channels)) return shop;
  const channels = (s.channels as Array<Record<string, unknown>>).map((c) => {
    if (!c || typeof c !== 'object' || c.kind !== 'form') return c;
    // The Form is DERIVED from the channel key: the platform provisions `shop-<key>` on save, so the
    // config carries an address and never an id to keep in sync.
    if (typeof c.email !== 'string' || !c.email) return c;
    const formId = shopOrderFormId(String(c.key ?? ''));
    return { ...c, formId, endpoint: formEndpoint(formId) };
  });
  // Only when a channel actually asks for one — an unused key on every shop would be noise in the
  // markup of every page that has a cart. A checkout counts as much as an order form: without the key on the
  // mount, a checkout that asks for a captcha could never send one, and every buyer was refused.
  const wantsCaptcha = channels.some((c) => c && typeof c === 'object' && (c.kind === 'form' || c.kind === 'checkout') && c.captcha === true);
  return { ...s, channels, ...(wantsCaptcha && captcha ? { captcha } : {}) };
}

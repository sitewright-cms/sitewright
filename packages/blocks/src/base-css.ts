// The platform base stylesheet — shipped inline on every rendered document
// (publish + preview) ahead of the skeleton, brand and utility CSS. Two parts:
//
//   1. modern-normalize (vendored, MIT) — a real cross-browser baseline that
//      fixes UA inconsistencies (and KEEPS the heading font-size scale + list
//      markers). It is wrapped in `@layer sw-normalize` so it is the weakest
//      source in the cascade: the skeleton CSS, author `criticalCss`, and the
//      compiled (intentionally unlayered) Tailwind utilities all override it for
//      free. We do NOT use Tailwind's full preflight (which also flattens the
//      heading scale + list markers).
//
//   2. SiteWright platform defaults — the small set of opinionated choices
//      normalize leaves out (the link/box-sizing/media rules and the custom
//      scrollbar), PLUS a deterministic block-margin reset: UA margins on flow
//      elements (h1–h6, p, ul/ol, blockquote, figure, hr, pre, dl/dd) are zeroed
//      so vertical spacing is set EXPLICITLY (utilities / `.prose`), identical
//      across browsers — the one Tailwind-preflight-style reset we adopt. A
//      lightweight `.prose` restores rhythm for rich/markdown bodies. All in the
//      weak sw-normalize layer (utilities still win). Unlayered platform copy is
//      emitted first in source order so the skeleton + criticalCss win too.
//
// CSP-clean (pure CSS, no runtime dependency); the same on every page so it
// caches well in preview and is a single block on publish.

// modern-normalize v3.0.1 — MIT © Sindre Sorhus
// https://github.com/sindresorhus/modern-normalize
// Vendored verbatim (no runtime dep). To update: replace the block below with the
// contents of the pinned release file and bump the version in this header. The
// `/*!` banner ships in the emitted CSS to satisfy the MIT attribution requirement.
const MODERN_NORMALIZE = `
/*! modern-normalize v3.0.1 | MIT License | https://github.com/sindresorhus/modern-normalize */
*,
::before,
::after {
  box-sizing: border-box;
}
html {
  font-family:
    system-ui, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif,
    'Apple Color Emoji', 'Segoe UI Emoji';
  line-height: 1.15;
  -webkit-text-size-adjust: 100%;
  tab-size: 4;
}
body {
  margin: 0;
}
b,
strong {
  font-weight: bolder;
}
code,
kbd,
samp,
pre {
  font-family:
    ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 1em;
}
small {
  font-size: 80%;
}
sub,
sup {
  font-size: 75%;
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}
sub {
  bottom: -0.25em;
}
sup {
  top: -0.5em;
}
table {
  border-color: currentcolor;
}
button,
input,
optgroup,
select,
textarea {
  font-family: inherit;
  font-size: 100%;
  line-height: 1.15;
  margin: 0;
}
button,
select {
  text-transform: none;
}
button,
[type='button'],
[type='reset'],
[type='submit'] {
  -webkit-appearance: button;
}
::-moz-focus-inner {
  border-style: none;
  padding: 0;
}
:-moz-focusring {
  outline: 1px dotted ButtonText;
}
:-moz-ui-invalid {
  box-shadow: none;
}
legend {
  padding: 0;
}
progress {
  vertical-align: baseline;
}
::-webkit-inner-spin-button,
::-webkit-outer-spin-button {
  height: auto;
}
[type='search'] {
  -webkit-appearance: textfield;
  outline-offset: -2px;
}
::-webkit-search-decoration {
  -webkit-appearance: none;
}
::-webkit-file-upload-button {
  -webkit-appearance: button;
  font: inherit;
}
summary {
  display: list-item;
}
`.trim();

/**
 * The submit of an INCOMPLETE form, dimmed (see where {@link platformDefaults} places it). Its own constant
 * because a build made only for the page-speed audit leaves it out: see {@link BaseStylesOptions.audit}.
 */
export const INCOMPLETE_FORM_SUBMIT_CSS = `
form:invalid [type="submit"] {
  opacity: .4;
  filter: grayscale(100%);
  cursor: not-allowed;
  transform: none;
}
`.trim();

// SiteWright platform defaults — opinionated choices layered on top of normalize.
// The brand primary is read from `--sw-color-primary` (injected per-project by
// brandToCss); the fallback is the default brand indigo.
// `dim`: the incomplete-form submit rule, or '' (an audit build). Its place in the order is kept either way.
const platformDefaults = (dim: string): string => `
/* Foundational box model (kept unlayered so it always wins). */
*, *::before, *::after { box-sizing: border-box; }

/* THE PAGE COLOUR BELONGS ON THE ROOT, AND BODY IS A STACKING CONTEXT.

   A full-bleed background layer — the \`position:fixed; z-index:-1\` video or image that half the web
   uses for a hero — is a NEGATIVE-z descendant of body. Painting order inside a stacking context is:
   that context's own background first, then its negative-z descendants. So whether such a layer is
   visible at all comes down to which element owns the page colour:

     - colour on the ROOT (or nothing set): the root's background is promoted to the canvas, which is
       painted before everything, and the layer shows.
     - colour on BODY: body's background is an ordinary box painted AFTER negative-z descendants —
       it covers the layer completely. No error, no warning, and the video is still loading and
       playing behind it. A clone lost its hero backdrop to exactly this and it was reported twice
       as "the background video is missing"; it had never stopped playing.

   daisyUI already puts a background on \`:root\`, but only when a page uses daisyUI at all, so the
   default cannot be left to it. Two rules make the behaviour the same either way:

   1. The root carries the surface colour (weak layer — a theme or author sets its own freely) and
      body stays transparent, so the out-of-the-box page is background-media-safe.
   2. \`isolation:isolate\` makes BODY a stacking context. That is the part that survives an author
      who sets \`body{background:#000}\` anyway: body's background is now the FIRST paint of its own
      stacking context, so a z-index:-1 child lands above it instead of behind it. Verified in
      Chromium — the same page renders the layer buried without this rule and visible with it.
      Unlayered, because it must hold regardless of where the author's background rule sits. */
@layer sw-normalize {
  html { background-color: var(--sw-color-base-100, #ffffff); }
  body { background-color: transparent; }
}
body { isolation: isolate; }

/* Smooth in-page scrolling for the document viewport — anchor jumps, fragment navigation, and any
   scrollTo/scrollIntoView that leaves behavior at its "auto" default all ease instead of snapping. In
   the weak sw-normalize layer so an author can opt a site back to instant with scroll-behavior:auto. The
   UNLAYERED prefers-reduced-motion override below always wins, so motion-sensitive visitors get instant
   jumps AND the reduced-motion screenshot/compare render contexts (which emulate reduce) stay
   deterministic — their lazy-load/measurement scrolls are not animated.
   PUBLISHED-ONLY, by design: both preview surfaces set html{overflow:hidden} and scroll the BODY via a
   synchronous window.scrollTo bridge (see previewScrollCss / preview-site-runtime), so html is never the
   scroller there and this default has NO visible effect in preview — verify it on PUBLISHED output, and
   don't "fix" its absence in the editor preview. */
@layer sw-normalize {
  html { scroll-behavior: smooth; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
}

/* Links inherit their surrounding text colour (never the unbranded UA blue) AND carry
   NO underline by default — the universal default for a code-first/agent CMS, and what
   modern designs (Tailwind/component-lib sites, the common clone target) actually ship:
   nav/menu/button/card links, CTAs and icon links must not be underlined. Opt IN to an
   underline per element with a utility (\`underline\`, daisyUI \`.link\`) or a component
   class (\`.btn-link\`, \`.sw-consent-link\` — both keep their explicit underline because
   they're unlayered / higher-specificity and outrank this weak layer). Opt into a colour
   the same way (\`text-primary\`, \`.link-primary\`).
   MUST live in the weak sw-normalize layer: an UNLAYERED \`a{…}\` outranks every layered
   rule in the cascade — it would silently override any layered colour/decoration on a
   link (e.g. a themed anchor button). Layered author rules still beat these defaults. */
@layer sw-normalize {
  a { color: inherit; text-decoration: none; }
}

/* Underline OFFSET — a site-wide default of 3px wherever an underline IS drawn.
   \`text-underline-offset\` is an INHERITED property, so one declaration on the root reaches every
   underline the site can produce — the \`underline\` utility, daisyUI \`.link\`, \`.prose\` links, \`<ins>\`,
   \`<u>\`, \`abbr[title]\`, a rich-text underline — without enumerating them, and without a rule that could
   go stale when a new underline source appears. The UA default (\`auto\`) sits the rule close enough to the
   baseline that descenders (g, j, p, y) collide with it; 3px clears them and is what \`.btn-link\` already
   hardcoded, so this generalises an existing decision rather than inventing one.
   In the weak sw-normalize layer, and inherited rather than applied, so BOTH an author rule and a
   Tailwind \`underline-offset-*\` utility win on the element that sets them. */
@layer sw-normalize {
  html { text-underline-offset: 3px; }
}

/* Site-wide CONTENT CONTAINER — one knob (\`--sw-container\`, from the Website "Content width" setting)
   aligns + retunes every section's content. \`width:100%\` keeps it fluid; \`max-width\` caps it; auto
   inline margins centre it. The inline GUTTER is a STATIC \`2rem\` default (\`--sw-container-gutter\`) — a
   fluid \`clamp(…,5vw,5rem)\` ballooned to ~80px on wide screens and squeezed content. \`--sw-container:
   none\` → full-bleed (no cap). In the weak sw-normalize layer so author utilities/CSS override it. */
@layer sw-normalize {
  .sw-container { width: 100%; max-width: var(--sw-container, 1200px); margin-inline: auto; padding-inline: var(--sw-container-gutter, 2rem); }
  /* FULL-BLEED escape hatch: a DIRECT child of a padded \`.sw-container\` (or any box with the same
     gutter) breaks OUT of the inline gutter to span the container edge-to-edge — for a colour band /
     hero / image strip that must touch the container edges while neighbouring content keeps the gutter.
     The element supplies its OWN inner padding (e.g. \`px-6\`) for its content. Cancels exactly the
     \`--sw-container-gutter\` (default 2rem). In the weak layer so an author \`mx-*\` utility still wins. */
  .sw-bleed { margin-inline: calc(var(--sw-container-gutter, 2rem) * -1); }
}

/* Inline code / keyboard / sample / preformatted text get a light "chip" treatment
   (monospace font is already set verbatim by normalize above). MUST live in the weak
   sw-normalize layer: an UNLAYERED bare \`kbd\`/\`code\` rule would outrank daisyUI's
   LAYERED \`.kbd\` / \`.mockup-code\` components (unlayered beats any layer regardless of
   specificity — see the link-rule note above), clobbering them on every site. Layered
   here, daisyUI components + author utilities (\`bg-*\`, \`.kbd\`) + criticalCss all win.
   A <code>/<kbd>/<samp> nested in a <pre> is reset so the block doesn't draw a second
   chip-on-a-chip (the <pre> is the box; its inner text inherits). */
@layer sw-normalize {
  code, kbd, samp, pre {
    /* Theme-aware chip: a faint base-content tint over the surface, so it INVERTS automatically on a
       dark palette (subtle light chip on dark) instead of staying a light-grey block. Fallback #EEE
       for engines without color-mix. */
    background: #EEE;
    background: color-mix(in srgb, var(--sw-color-base-content, #0f172a) 8%, var(--sw-color-base-100, #fff));
    padding: .25rem;
    color: var(--sw-color-base-content, #4a4a4a);
    border-radius: 5px;
  }
  pre code, pre kbd, pre samp { background: none; padding: 0; border-radius: 0; color: inherit; }
}

/* Text inputs / textarea / select get an attractive, THEME-AWARE default (surface + content + a soft
   base-content border, all from the brand vars so they invert on a dark palette) with a clean focus:
   the UA/double outline is dropped for a primary-coloured border + a soft primary ring. Lives in the
   weak sw-normalize layer, so daisyUI's .input/.select/.textarea and author utilities (bg-*, border-*,
   focus:*, rounded-*) still win when used — this only styles OTHERWISE-bare controls (e.g. the
   platform Form component's fields). Scoped to text-like types so checkboxes / radios / range / color
   / file / buttons keep their native appearance. */
@layer sw-normalize {
  input[type="text"], input[type="email"], input[type="password"], input[type="search"],
  input[type="url"], input[type="tel"], input[type="number"], input[type="date"], input[type="time"],
  input[type="datetime-local"], input[type="month"], input[type="week"], input:not([type]),
  textarea, select {
    background: var(--sw-color-base-100, #ffffff);
    color: var(--sw-color-base-content, #0f172a);
    border: 1px solid color-mix(in srgb, var(--sw-color-base-content, #0f172a) 22%, transparent);
    border-radius: .5rem;
    padding: .5rem .75rem;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  /* :focus (not :focus-visible) is deliberate: the active-field ring is useful to ALL users for a
     form control, not only keyboard users. outline:none is safe because the primary border + ring
     is a clearly visible replacement indicator (and forced-colors mode remaps the border colour). */
  input[type="text"]:focus, input[type="email"]:focus, input[type="password"]:focus,
  input[type="search"]:focus, input[type="url"]:focus, input[type="tel"]:focus,
  input[type="number"]:focus, input[type="date"]:focus, input[type="time"]:focus,
  input[type="datetime-local"]:focus, input[type="month"]:focus, input[type="week"]:focus,
  input:not([type]):focus, textarea:focus, select:focus {
    outline: none;
    border-color: var(--sw-color-primary, #4f46e5);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--sw-color-primary, #4f46e5) 22%, transparent);
  }
  /* A bare <select> (e.g. the Form component's dropdown fields): drop the native arrow for a custom
     chevron with room for it, so the arrow is not clipped in Firefox and looks consistent. The
     chevron is a neutral slate (legible on a light OR dark surface); background-color stays the field
     surface from the rule above (this only sets the image layer). */
  select {
    -webkit-appearance: none;
    appearance: none;
    padding-right: 2.25rem;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right .7rem center;
    background-size: .8rem;
  }
}

/* FORM VALIDATION AFFORDANCES — native constraint validation turned into a visible cue, no JS.
   A required-but-empty (or badly-formatted) text field shows a small red dot at its trailing edge: an
   always-visible "still needs input" hint. LONGHAND background properties layer the dot OVER the field
   surface WITHOUT clearing it (the background shorthand would reset the image to none); the explicit
   text-like type list keeps checkbox / radio / range / color / file native and leaves the select its
   chevron background-image untouched. UNLAYERED (like the .btn rules, NOT the weak sw-normalize layer):
   a validation cue should PERSIST through ordinary field styling, so it must beat the layered base field
   rule AND a plain unlayered author input-background rule. Its (0,2,1) selector still yields to a MORE
   specific author rule (e.g. a themed card-scoped input rule) — the escape hatch. (:invalid is immediate;
   swap to :user-invalid to defer the cue until the field is touched or a submit is attempted.) */
input[type="text"]:invalid, input[type="email"]:invalid, input[type="password"]:invalid,
input[type="search"]:invalid, input[type="url"]:invalid, input[type="tel"]:invalid,
input[type="number"]:invalid, input[type="date"]:invalid, input[type="time"]:invalid,
input[type="datetime-local"]:invalid, input[type="month"]:invalid, input[type="week"]:invalid,
input:not([type]):invalid, textarea:invalid {
  background-image: radial-gradient(#cc0000 15%, transparent 16%);
  background-repeat: no-repeat;
  background-position: right center;
  background-size: 3rem 3rem;
}

/* While a form is INCOMPLETE (form:invalid — any required control unfilled / invalid) its submit reads
   as disabled: dimmed, desaturated, not-allowed cursor, no hover lift. It stays CLICKABLE on purpose, so
   a click on a natively-validated form still fires the browser's "please fill this in" prompt on the first
   invalid field (the platform Form component now uses native validation — no novalidate attribute — so this
   dim is a persistent cue and the browser blocks the submit; the JS runtime only submits a valid form).
   UNLAYERED like the .btn rules — an unlayered rule beats any layer
   regardless of specificity, so a layered version would lose to .btn cursor:pointer; as an unlayered
   (0,2,1) selector it still outranks .btn / .btn:hover. Covers button/input type=submit. */
${dim}

/* Deterministic block spacing: ZERO the UA margins on flow elements so vertical spacing is set
   EXPLICITLY (spacing utilities such as mt-N, space-y-N, gap-N, or \`.prose\`), identical across
   browsers — the one Tailwind-preflight-style reset we adopt. We still KEEP the heading font-size
   SCALE and list MARKERS (font-size + list-style/padding untouched). Weak layer → any author utility
   / criticalCss / \`.prose\` wins. (\`body\` margin is already zeroed by normalize.)
   NB: do NOT write Tailwind globs like "mt-(asterisk)" in THIS comment — a literal asterisk-slash
   would close the CSS comment early and drop the rule below (the original bug this fixes). */
@layer sw-normalize {
  h1, h2, h3, h4, h5, h6, p, blockquote, figure, dl, dd, pre, hr, ul, ol, fieldset { margin: 0; }
  /* Tame the UA list indent: browsers default ul/ol to ~40px padding-inline-start, which over-indents
     authored lists (a footer link column reads pushed-in). A 1.25rem default keeps markers visible for
     \`.prose\` lists while looking intentional everywhere else. Weak layer → daisyUI \`.menu\` and author
     utilities (\`pl-0\`, \`list-none\` + \`pl-*\`, \`px-*\`) still win. */
  ul, ol { padding-inline-start: 1.25rem; }
  /* Heading LOOK without a heading TAG. Rich-content headings are rewritten to <p class="sw-h*"> at the
     render sink (sanitize-rich) so a fragment dropped into a page can't join its outline; these rules
     give the paragraph exactly what the h1-h6 it replaced was getting - the UA size scale kept above,
     and bold. The heading FONT comes from typographyCss, which selects these classes alongside h1-h6.
     Weak layer, so an author utility (text-2xl, font-normal) still wins. */
  .sw-h1 { font-size: 2em; font-weight: bold; }
  .sw-h2 { font-size: 1.5em; font-weight: bold; }
  .sw-h3 { font-size: 1.17em; font-weight: bold; }
  .sw-h4 { font-size: 1em; font-weight: bold; }
  .sw-h5 { font-size: .83em; font-weight: bold; }
  .sw-h6 { font-size: .67em; font-weight: bold; }
}

/* BORDER WIDTHS START AT ZERO wherever the browser draws no border of its own.
   Tailwind ships here WITHOUT preflight, and preflight is what normally zeroes every border width. Without
   it each side keeps the UA initial width (medium, 3px), invisible only while its style is none. A
   border-style utility sets the style on ALL FOUR sides, so "border-b border-dashed" drew a 3px dashed
   border on the top, left and right as well as the 1px bottom it asked for ("divide-dashed" the same).
   A zero width shows nothing until a style is set, so this changes no element that has no border style.
   EXCLUDED are the elements that DO carry a UA border, or whose native look depends on no author rule
   touching border at all: the form controls, meter and progress (Chromium drops their native rendering the
   moment an author rule declares a border width, even a no-op one), fieldset, hr, dialog, popovers, and the
   presentational border/frame/rules attributes. Those attributes lose to ANY author rule, layered or not,
   so they have to be excluded rather than out-ranked. Weak layer and zero specificity: every utility,
   daisyUI component and author rule that sets a width still wins.
   Trade-off: a border style set with NO width anywhere (border-solid alone, or style="border-style:solid")
   used to draw a 3px border and now draws none, exactly as Tailwind with preflight does. */
@layer sw-normalize {
  :where(:not(input, button, select, textarea, meter, progress, fieldset, hr, dialog, [popover], [border], [frame], [rules], table:is([border], [rules]) :is(td, th))),
  ::before, ::after { border-width: 0; }
}

/* Rich/markdown content opt-in: class="prose" restores a readable vertical rhythm to authored
   long-form bodies (article / legal / FAQ) AFTER the reset above; escape any child with
   class="not-prose". A LIGHTWEIGHT stand-in for @tailwindcss/typography (margins only — fonts come
   from typographyCss). Specificity (the \`.prose\` class) beats the bare-element reset within the
   layer; utilities + criticalCss still override (weak layer). \`:where()\` keeps the selectors at
   class-level specificity and scopes out \`.not-prose\` subtrees. */
@layer sw-normalize {
  .prose :where(p, ul, ol, blockquote, figure, pre, table, hr, h1, h2, h3, h4, h5, h6):not(:where(.not-prose, .not-prose *)) { margin: 1em 0; }
  .prose :where(h2, h3, h4, h5, h6, .sw-h2, .sw-h3, .sw-h4, .sw-h5, .sw-h6):not(:where(.not-prose, .not-prose *)) { margin-top: 1.5em; }
  .prose > :where(:first-child):not(:where(.not-prose, .not-prose *)) { margin-top: 0; }
  .prose > :where(:last-child):not(:where(.not-prose, .not-prose *)) { margin-bottom: 0; }
}

/* Responsive media (icons are <svg>, sized by classes — intentionally untouched). */
img, video { max-width: 100%; height: auto; }
/* Embeds (YouTube/Vimeo/Maps/…) carry a UA default border + inline-gap — normalize to a clean block so a
   pasted (or consent-gated) iframe has no chrome unless the author styles it. */
iframe { border: 0; max-width: 100%; }

/* Hover dropdowns (the documented \`.dropdown.dropdown-hover\` nav-submenu pattern).
   Two fixes so the recommended markup behaves without per-site CSS:
   1. ALIGNMENT — daisyUI's \`.menu\` adds a nested-submenu indent
      (\`margin-inline-start\`) that leaks onto the absolutely-positioned
      \`.dropdown-content\` (which is also a \`.menu\`), pushing the submenu ~16px to the
      side of its trigger. Reset the inline margin so the submenu lines up under its
      parent item. (Unlayered → wins over daisyUI's layered \`.menu\` rule.)
   2. HOVER BRIDGE — the small visual gap between the trigger and the submenu is a
      dead zone: moving the pointer across it drops \`:hover\` and the menu closes
      before you reach it. An always-present \`::after\` on the \`.dropdown\` li fills the
      gap so the hover region is continuous. (A pseudo on \`.dropdown-content\` can't do
      this — daisyUI only renders that element while \`:hover\`, so it's gone in the
      exact instant the pointer is in the gap.)
   One \`--sw-dropdown-gap\` drives BOTH the submenu offset and the bridge height so
   they can't desync; set it on the \`.dropdown\` to change the spacing. Excludes the
   non-downward placements (\`.dropdown-top/-left/-right\`) where a bottom bridge + top
   margin would be wrong; \`.dropdown-bottom\`/\`.dropdown-center\` ARE downward and keep
   the bridge (center positions via inset + translate, so \`margin-inline:0\` is a no-op
   for it). The bridge MUST stay hit-testable — do NOT add \`pointer-events:none\`: it
   is the hover surface that keeps \`:hover\` alive across the gap; making it pass
   pointer events through reopens the dead zone (the menu closes mid-travel again).
   It carries no behavior/href and spans only the trigger's inline box inside the nav
   strip, so it isn't a meaningful click target. */
.dropdown-hover:not(.dropdown-top):not(.dropdown-left):not(.dropdown-right) > .dropdown-content {
  margin-block-start: var(--sw-dropdown-gap, 0.4rem);
  margin-inline: 0;
}
.dropdown-hover:not(.dropdown-top):not(.dropdown-left):not(.dropdown-right)::after {
  content: ""; position: absolute; inset-inline: 0; top: 100%;
  height: var(--sw-dropdown-gap, 0.4rem);
}

/* ── BUTTONS — VENDORED (daisyUI's button component is EXCLUDED in the Tailwind compile; we own the
   whole .btn here so we control the cascade, contrast and behaviour — no fighting daisy's var system).
   Model: every .btn has a FACE colour (--sw-btn-face / --sw-btn-face-content) and an ACCENT
   (--sw-btn-fx / --sw-btn-fx-content — the hover-fill / effect colour, default secondary). Variants set
   the face with its WCAG-derived foreground; ghost/outline are transparent; on hover the face fills to
   the accent. The EFFECT / SHAPE / ACCENT utilities (@sitewright/tailwind effects.ts) read these vars;
   the ripple needs button-effects.ts (only-when-used). Same class vocabulary as daisyUI. */
.btn {
  /* --sw-btn-face / --sw-btn-face-content are intentionally LEFT UNSET on the base, so a bare .btn is
     transparent (via the property defaults below) BUT a face-CHANGING effect can default to the brand
     primary rather than paint transparent. Variants set them; ghost/outline/soft set them explicitly. */
  --sw-btn-fx: var(--sw-color-secondary, var(--color-secondary, #0ea5e9));
  --sw-btn-fx-content: var(--sw-color-secondary-content, var(--color-secondary-content, #ffffff));
  --sw-btn-hover-bg: var(--sw-btn-fx);
  --sw-btn-hover-fg: var(--sw-btn-fx-content);
  --sw-btn-radius: .7rem;
  --sw-btn-py: .8rem;
  --sw-btn-px: 1.15rem;
  --sw-btn-fs: .95rem;
  /* raised-button z-depth (Material-style): a soft resting shadow that grows on hover. Flat variants
     (ghost / link) reset --sw-btn-shadow to none; clip-path shapes (cut / skewed) can't paint an outer
     box-shadow so they drop-shadow on hover instead. Effects with their own hover shadow override it. */
  --sw-btn-shadow: 0 2px 5px 0 rgba(0, 0, 0, .16), 0 2px 10px 0 rgba(0, 0, 0, .12);
  --sw-btn-shadow-hover: 0 8px 17px 0 rgba(0, 0, 0, .2), 0 6px 20px 0 rgba(0, 0, 0, .19);
  display: inline-flex; align-items: center; justify-content: center; gap: .5rem;
  /* PADDING-based sizing (no fixed height) so a button grows with its content — multi-line labels, an
     icon + text, larger glyphs — instead of clipping. Sizes set --sw-btn-py / --sw-btn-px. */
  padding: var(--sw-btn-py) var(--sw-btn-px);
  font: inherit; font-weight: 600; font-size: var(--sw-btn-fs); line-height: 1.25;
  text-align: center; text-decoration: none; white-space: nowrap; vertical-align: middle;
  cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent;
  border: 0; border-radius: var(--sw-btn-radius);
  /* logical corners so a daisyUI .join group can round only its outer corners (it sets --join-*) */
  border-start-start-radius: var(--join-ss, var(--sw-btn-radius));
  border-start-end-radius: var(--join-se, var(--sw-btn-radius));
  border-end-end-radius: var(--join-ee, var(--sw-btn-radius));
  border-end-start-radius: var(--join-es, var(--sw-btn-radius));
  background: var(--sw-btn-face, transparent);
  color: var(--sw-btn-face-content, var(--sw-color-base-content, var(--color-base-content, #1a1a23)));
  position: relative; isolation: isolate; overflow: hidden;
}
/* Resting + hover z-depth at ZERO specificity (:where → 0,0,0 / the :hover adds the only 0,1,0), so a
   per-button Tailwind shadow utility (shadow-none / shadow-lg / shadow-xl, all 0,1,0 and emitted LATER)
   ALWAYS wins in BOTH states — the platform default yields to the author's class. Flat variants zero
   --sw-btn-shadow; a per-button sw-btn-fx-* effect's own hover box-shadow (>= 0,2,0) still overrides. */
:where(.btn) { box-shadow: var(--sw-btn-shadow); }
:where(.btn:not(.btn-link):not(.btn-disabled):not(:disabled)):hover { box-shadow: var(--sw-btn-shadow-hover); }
/* a checkbox/radio styled as a button (daisyUI's join toggle pattern) must lose its native control */
.btn:is(input[type="checkbox"], input[type="radio"]) { appearance: none; -webkit-appearance: none; }
@media (prefers-reduced-motion: no-preference) {
  /* the .4s ease the design calls for — but an EXPLICIT list, NOT the all keyword, so the :focus-visible
     outline (and disabled opacity) appear INSTANTLY for keyboard users instead of fading in over .4s. */
  .btn { transition: transform .4s ease, box-shadow .4s ease, background-color .4s ease, color .4s ease, filter .4s ease; }
}
.btn:focus-visible { outline: 2px solid var(--sw-btn-fx); outline-offset: 2px; }
/* hover: the face fills to the accent + a small lift + shadow (text-link + disabled stay flat). The
   exclusions ride inside :where() so this stays (0,2,0) — a per-button effect's own
   sw-btn-fx hover rule (0,3,0) OVERRIDES the baseline transform/shadow/fill, while a plain .btn still
   gets this default. (Without :where() the :not() chain would be (0,4,0) and suppress effects.) */
.btn:where(:not(.btn-link):not(.btn-disabled):not(:disabled)):hover {
  background-color: var(--sw-btn-hover-bg);
  color: var(--sw-btn-hover-fg);
  transform: scale(1.05);
}
.btn:where(:not(.btn-link):not(.btn-disabled):not(:disabled)):active { transform: scale(.97); }
.btn:disabled, .btn[disabled], .btn-disabled { cursor: not-allowed; pointer-events: none; opacity: .45; }
/* active / selected (a toggle, or the current item in a join group): the accent-filled state */
.btn-active { background-color: var(--sw-btn-fx); color: var(--sw-btn-fx-content); box-shadow: none; transform: none; }
/* solid variants — face + its WCAG-derived foreground (always contrast-correct) */
.btn-primary   { --sw-btn-face: var(--sw-color-primary,   var(--color-primary,   #4f46e5)); --sw-btn-face-content: var(--sw-color-primary-content,   var(--color-primary-content,   #ffffff)); }
.btn-secondary { --sw-btn-face: var(--sw-color-secondary, var(--color-secondary, #0ea5e9)); --sw-btn-face-content: var(--sw-color-secondary-content, var(--color-secondary-content, #06283a)); }
.btn-accent    { --sw-btn-face: var(--sw-color-accent,    var(--color-accent,    #f59e0b)); --sw-btn-face-content: var(--sw-color-accent-content,    var(--color-accent-content,    #3a2406)); }
.btn-neutral   { --sw-btn-face: var(--sw-color-neutral,   var(--color-neutral,   #171627)); --sw-btn-face-content: var(--sw-color-neutral-content,   var(--color-neutral-content,   #ffffff)); }
.btn-info      { --sw-btn-face: var(--color-info,    #0ea5e9); --sw-btn-face-content: var(--color-info-content,    #ffffff); }
.btn-success   { --sw-btn-face: var(--color-success, #16a34a); --sw-btn-face-content: var(--color-success-content, #ffffff); }
.btn-warning   { --sw-btn-face: var(--color-warning, #f59e0b); --sw-btn-face-content: var(--color-warning-content, #3a2406); }
.btn-error     { --sw-btn-face: var(--color-error,   #dc2626); --sw-btn-face-content: var(--color-error-content,   #ffffff); }
/* ghost: transparent, page-text colour. FLAT AT REST (no resting shadow — a shadow on a transparent
   button would float free); it fills the accent AND lifts with the hover shadow like every button. */
.btn-ghost { --sw-btn-face: transparent; --sw-btn-face-content: var(--sw-color-base-content, var(--color-base-content, #1a1a23)); --sw-btn-shadow: none; }
/* soft: a translucent tint of the face (defaults to primary so a bare btn-soft stays visible) */
.btn-soft { --sw-btn-face: var(--sw-color-primary, var(--color-primary, #4f46e5)); background: color-mix(in oklab, var(--sw-btn-face) 16%, transparent); color: var(--sw-btn-face); }
/* outline: transparent face, the face colour as text + a hairline border (inherits the variant; default primary) */
.btn-outline { --sw-btn-face: var(--sw-color-primary, var(--color-primary, #4f46e5)); background: transparent; color: var(--sw-btn-face); box-shadow: inset 0 0 0 1.5px var(--sw-btn-face); }
/* outline / dash inherit the semantic variant colour */
.btn-outline.btn-secondary, .btn-dash.btn-secondary { --sw-btn-face: var(--sw-color-secondary, var(--color-secondary, #0ea5e9)); }
.btn-outline.btn-accent,    .btn-dash.btn-accent    { --sw-btn-face: var(--sw-color-accent,    var(--color-accent,    #f59e0b)); }
.btn-outline.btn-neutral,   .btn-dash.btn-neutral   { --sw-btn-face: var(--sw-color-neutral,   var(--color-neutral,   #171627)); }
.btn-outline.btn-info,      .btn-dash.btn-info      { --sw-btn-face: var(--color-info,    #0ea5e9); }
.btn-outline.btn-success,   .btn-dash.btn-success   { --sw-btn-face: var(--color-success, #16a34a); }
.btn-outline.btn-warning,   .btn-dash.btn-warning   { --sw-btn-face: var(--color-warning, #f59e0b); }
.btn-outline.btn-error,     .btn-dash.btn-error     { --sw-btn-face: var(--color-error,   #dc2626); }
/* outline keeps its inset border on hover (matches the generic hover's specificity, declared later so
   it wins — else the generic hover box-shadow would drop the border) */
.btn-outline:not(.btn-link):not(.btn-disabled):not(:disabled):hover { box-shadow: inset 0 0 0 1.5px var(--sw-btn-face), var(--sw-btn-shadow-hover); }
/* dash: an outline with a dashed border */
.btn-dash { --sw-btn-face: var(--sw-color-primary, var(--color-primary, #4f46e5)); background: transparent; color: var(--sw-btn-face); border: 1.5px dashed var(--sw-btn-face); box-shadow: none; }
/* link: a bare text button (no fill / lift / vertical padding); FLAT — no resting shadow */
.btn-link { background: transparent; color: var(--sw-color-primary, var(--color-primary, #4f46e5)); padding: 0 .25rem; text-decoration: underline; text-underline-offset: 3px; --sw-btn-shadow: none; }
/* sizes — only the vertical/horizontal padding + font scale (no fixed height) */
.btn-xs { --sw-btn-py: .4rem;  --sw-btn-px: .6rem;  --sw-btn-fs: .75rem; gap: .3rem; }
.btn-sm { --sw-btn-py: .6rem;  --sw-btn-px: .85rem; --sw-btn-fs: .85rem; }
.btn-md { --sw-btn-py: .8rem;  --sw-btn-px: 1.15rem; --sw-btn-fs: .95rem; }
.btn-lg { --sw-btn-py: 1rem;   --sw-btn-px: 1.6rem; --sw-btn-fs: 1.05rem; }
.btn-xl { --sw-btn-py: 1.2rem; --sw-btn-px: 2rem;   --sw-btn-fs: 1.15rem; }
/* width / icon shapes — square/circle stay 1:1 via aspect-ratio (equal padding, no fixed height) */
.btn-block { width: 100%; }
.btn-wide { width: 100%; max-width: 16rem; }
.btn-square { padding-inline: var(--sw-btn-py); aspect-ratio: 1; }
.btn-circle { padding-inline: var(--sw-btn-py); aspect-ratio: 1; --sw-btn-radius: 999px; }
/* daisyUI's file-input styles ::file-selector-button via the daisy --btn-* vars we no longer define;
   restyle it with our tokens so it still reads as a button. */
.file-input::file-selector-button { background: var(--sw-color-neutral, var(--color-neutral, #171627)); color: var(--sw-color-neutral-content, var(--color-neutral-content, #ffffff)); border: 0; border-inline-end: 1px solid color-mix(in oklab, currentColor 12%, transparent); border-radius: 0; padding-inline: 1rem; margin-inline-end: .75rem; font-weight: 600; cursor: pointer; }
/* the injected ripple span (the runtime appends one per pointerdown; clipped by the .btn overflow). The
   white tint is the intentional light-on-coloured-button ripple — see the dark-readiness allowlist. */
.btn .sw-btn-ripple { position: absolute; border-radius: 50%; background: rgb(255 255 255 / .45); transform: translate(-50%, -50%) scale(0); pointer-events: none; z-index: 1; }
@media (prefers-reduced-motion: no-preference) { .btn .sw-btn-ripple { animation: sw-btn-ripple .6s ease-out forwards; } }
@keyframes sw-btn-ripple { to { transform: translate(-50%, -50%) scale(1); opacity: 0; } }

/* MEDIA LOADING STATE — platform rule: iframes defer via the lazy runtime (data-src; images may also use
   native loading="lazy") plus a
   .skeleton shimmer placeholder (shown until the content paints over it). daisyUI .loading is a fixed 1.5rem
   SPINNER meant for inline/button use — on a REPLACED media element it would collapse the box and apply a
   spinner mask, so here we neutralise those spinner-specific props on media and let .loading act as a
   full-width loading placeholder (the shimmer comes from .skeleton). The element's own height (height attr /
   h-* class) is preserved. */
:is(iframe, img, video, embed, object).loading {
  width: 100%; -webkit-mask: none !important; mask: none !important;
  animation-name: skeleton; background-color: var(--color-base-300, #d1d5db);
}
/* The aspect reset lives in its OWN rule, scoped to media that does NOT carry an aspect utility.
   NOTE: no backticks anywhere in this file — the whole stylesheet is a JS template literal, so one would
   end the string and break the build.
   ★ WHY (cost a real defect — a 16/9 video published 1040x150): daisyUI's .loading sets aspect-ratio:1,
   so media needs SOME reset or a lazy iframe renders square. But :is(iframe, ...) takes the specificity of
   its most specific argument, making the selector above (0,1,1) — which outranks EVERY .aspect-* utility
   at (0,1,0). Folding aspect-ratio:auto into it therefore made an authored aspect-video impossible to
   honour: the author's ratio silently lost to a rule meant only to undo daisyUI, and the iframe fell back to
   its 150px HTML default. Excluding "loading" from daisyUI is the wrong trade (it is a useful component and
   the modifier classes carry the real spinner variants), so instead the reset simply steps aside whenever an
   aspect utility is present:
     - no aspect-* --> this matches at (0,2,1), still beating daisyUI's .loading, so auto, box preserved.
     - aspect-video --> this does NOT match, leaving daisyUI's .loading{aspect-ratio:1} (0,1,0) against
       .aspect-video (0,1,0). The utilities are emitted AFTER daisyUI's components, so the author wins.
   The substring match covers aspect-square, aspect-[4/3] and responsive md:aspect-video alike. */
:is(iframe, img, video, embed, object).loading:not([class*="aspect-"]) { aspect-ratio: auto; }

/* Solid scrollbars (NO transparency anywhere): a solid track in the page
   background colour (so it blends with the page) and a solid brand-primary thumb
   that darkens while grabbed; no stepper arrows. WebKit/Blink (Chrome/Safari/Edge)
   use the ::-webkit-scrollbar pseudo-elements; Firefox has no pseudos so it uses
   the standard scrollbar-* props (no per-state colour there). The two are mutually
   exclusive — a non-auto standard scrollbar-color/width DISABLES the pseudos in
   Chrome 121+ — so the standard props are confined to browsers WITHOUT the pseudos,
   and the root is reset to \`auto\` where the pseudos exist (daisyUI sets
   scrollbar-color on :root, which would otherwise keep the page bar in standard
   mode and tint it grey). NOTE: a document scrollbar has ONE track colour, so over
   a differently-coloured section the track keeps the page background colour — a
   colour-fill (non-overlay) scrollbar cannot be per-section transparent. */
@supports selector(::-webkit-scrollbar) {
  html:root { scrollbar-color: auto; scrollbar-width: auto; }
  /* solid track = page background (blends in) */
  *::-webkit-scrollbar { width: 8px; height: 8px; background: var(--sw-color-base-100, #ffffff); }
  *::-webkit-scrollbar-track,
  *::-webkit-scrollbar-track-piece,
  *::-webkit-scrollbar-corner { background: var(--sw-color-base-100, #ffffff); }
  *::-webkit-scrollbar-button { width: 0; height: 0; display: none; }
  /* solid full-width primary thumb */
  *::-webkit-scrollbar-thumb { background-color: var(--sw-color-primary, #4f46e5); border-radius: 9999px; }
  *::-webkit-scrollbar-thumb:active { background-color: var(--sw-color-primary, #4f46e5); background-color: color-mix(in srgb, var(--sw-color-primary, #4f46e5) 82%, #000); }
}
@supports not selector(::-webkit-scrollbar) {
  * { scrollbar-width: thin; scrollbar-color: var(--sw-color-primary, #4f46e5) var(--sw-color-base-100, #ffffff); }
  /* beat daisyUI's :root{scrollbar-color} so the page bar is brand-coloured too */
  html:root { scrollbar-color: var(--sw-color-primary, #4f46e5) var(--sw-color-base-100, #ffffff); }
}
`.trim();

const PLATFORM_DEFAULTS = platformDefaults(INCOMPLETE_FORM_SUBMIT_CSS);
const AUDIT_PLATFORM_DEFAULTS = platformDefaults('');

export interface BaseStylesOptions {
  /**
   * A copy built only for the page-speed audit: the incomplete-form submit dim is left out.
   *
   * The dim is a deliberate cue: a form opens incomplete, so its submit is dimmed on every page load, and
   * Lighthouse's contrast check measured that state and failed it (opacity .4 on any button colour). Agents
   * read the failure as their own and restyled the platform's cue away. Without the rule, the check judges the
   * button as the author styled it, so a submit whose own colours fail is still reported.
   */
  audit?: boolean;
}

/**
 * The platform base stylesheet: the vendored modern-normalize baseline (in its own
 * weakest cascade layer) followed by the unlayered SiteWright platform defaults.
 * Prepended to the per-document base `<style>` so it applies under the skeleton,
 * brand, author critical CSS and Tailwind utilities.
 */
export function baseStyles(opts: BaseStylesOptions = {}): string {
  return `@layer sw-normalize {\n${MODERN_NORMALIZE}\n}\n${opts.audit ? AUDIT_PLATFORM_DEFAULTS : PLATFORM_DEFAULTS}`;
}

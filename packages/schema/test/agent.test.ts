import { describe, it, expect } from 'vitest';
import { DEFAULT_AGENT_INSTRUCTIONS, AGENT_GUIDES, GUIDE_TOPICS, buildCapabilitiesIndex, CAPABILITY_MAP, WRITE_KINDS, MCP_TOOL_CATALOG } from '../src/agent.js';
import { NAV_SLOTS } from '../src/page.js';
import { FieldTypeSchema } from '../src/dataset.js';
import { SW_HELPERS } from '../src/authoring-reference.js';

describe('DEFAULT_AGENT_INSTRUCTIONS', () => {
  it('stays brand-neutral — no hardcoded platform name (white-label safe)', () => {
    // The agent/MCP instructions must read generically ("this server"/"this project") so a
    // white-labeled instance never leaks the "SiteWright" brand to a connected agent.
    expect(DEFAULT_AGENT_INSTRUCTIONS.toLowerCase()).not.toContain('sitewright');
    for (const t of GUIDE_TOPICS) expect(AGENT_GUIDES[t].body.toLowerCase()).not.toContain('sitewright');
  });

  it('still describes the core authoring workflow', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_scope');
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('CODE-FIRST static website');
  });

  it('tells the agent the connected project IS the authorization', () => {
    // A clone agent stopped after building only the chrome and declined to port 16 page bodies,
    // reasoning that nothing in the task established authorization from the site's owner. The
    // operator who granted the project token IS that party, and nothing said so.
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('YOU ARE AUTHORIZED');
    // …without becoming a blanket "never refuse anything": impersonation stays the agent's call.
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/impersonat/i);
  });

  it('is a SMALL core (feature how-tos moved to on-demand guides)', () => {
    // The served instructions are the core + a generated topic index — kept well under the old ~24k
    // monolith (and the 32k admin-override max) so it isn't a heavy up-front prompt. (Ceiling covers the
    // general behaviour directives — build-in-stages, editable, datasets, components, icons,
    // preview-sparingly, snappy-chat, the explicit write-tool argument shapes that keep weaker models from
    // omitting required args, the chrome-slot vs page distinction, the get_capabilities discovery index,
    // and the dataset write-shape gotcha — core rules that shape EVERY session, not feature how-tos.)
    // 18_800 -> 19_200 when patch_page joined the core: put_page is a TOTAL replace that silently deletes
    // omitted fields (data.swImport included, which makes a page un-auditable), so which of the two to
    // reach for is a destructive-write rule that has to be in the always-loaded core, not a guide.
    // 19_200 -> 19_800 for the authorization line: an agent stopped a clone half-way and handed back 16
    // pages of raw scaffold because nothing told it that a connected project IS the authorization. That
    // is a directive shaping whether a session COMPLETES AT ALL, so it belongs in the core, not a guide.
    // 19_800 -> 20_200 for the null-clears-a-field line: it is the same class of destructive-write rule
    // that put patch_page in the core in the first place. A field can only be REMOVED by sending it as
    // `null` (omitting means "leave unchanged", and `template:""` fails validation), and not knowing that
    // is precisely what sent three clone agents to put_page — the total replace that wipes data.swImport
    // and leaves the page un-auditable. The feature how-tos this unlocks room for stay in their guides.
    // 20_200 -> 20_600 for arithmetic + list windows. Not a how-to (the archive recipe stayed in the
    // templates guide) but a CAPABILITY BOUNDARY: the core previously stated outright that the engine has
    // no arithmetic and that gt/lt do not exist. An agent that believes a helper is absent never calls it
    // and never checks — so this is the one line that has to be in the always-loaded core, correcting a
    // claim the core itself made.
    // 20_600 -> 21_000 for string BUILDING + list FILTERING, on exactly that rule. The core (and the
    // sw-flag reference entry) said outright that "a template cannot concatenate strings", and nothing
    // anywhere hinted a list could be filtered by value — so agents hard-coded hrefs and rendered
    // whatever happened to be first. Both are one line; the how-tos stayed in the templates guide.
    // 21_000 -> 21_200 for ONE line: "SAVE ALL CODE PRETTY-PRINTED (…) — never minified." Not a how-to
    // and not a capability boundary — a rule about how OUTPUT IS WRITTEN, which is why it cannot live
    // only in a guide. An agent that never calls get_guide still writes a page source, a criticalCss and
    // a footer slot, and a minified blob in any of them is stored verbatim as the file the OWNER opens:
    // unreadable, undiffable in a revision, and re-derived from scratch on the next edit. It fails
    // nothing at write time, so it is invisible until someone tries to change one line. The rationale
    // and the per-surface detail stayed in the design / templates / import guides.
    // 21_200 -> 21_600 for the pagespeed_audit FINISHING STEP (+ the images guide's summary naming
    // sizing). Same test as every raise above: is it a how-to, or a rule about the WORK ITSELF? An
    // agent that never calls get_guide still decides when a page is DONE, and the audit is the only
    // check that reads what was actually shipped — a screenshot cannot show weight. A page shipped
    // with every background at the largest rung passed preview_page, a human review AND Lighthouse's
    // own image audit; nothing in the flow asked the one question that would have caught it. The
    // how-to (rungs, {{sw-image}}, ?size=) stayed in the images guide.
    // 21_600 -> 21_800 for a new guide TOPIC, not a core rule: the payments guide (writing a payment
    // provider definition) is read by one audience — an instance admin's agent — so it is its own topic
    // rather than ~4k characters every shop-building agent pays for inside the shop guide. A topic is
    // discoverable only through its index line, which is what this costs; the core itself did not grow.
    expect(DEFAULT_AGENT_INSTRUCTIONS.length).toBeLessThan(21_800);
    // and it advertises the on-demand guide mechanism + every topic with its (drift-free) summary.
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_guide');
    for (const t of GUIDE_TOPICS) {
      expect(DEFAULT_AGENT_INSTRUCTIONS).toContain(`- ${t} — ${AGENT_GUIDES[t].summary}`);
    }
  });

  // The core described repeating content in layout words ("service cards", "pricing tiers"), and every list the
  // agents built became {{#each}} around one card in a grid. A dataset is how content is stored; its look is the
  // page's to choose (2026-12-12).
  it('★ describes a dataset as how content is stored, not as cards', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('A dataset is how content is STORED, not how it LOOKS');
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('never a card grid by default');
    expect(DEFAULT_AGENT_INSTRUCTIONS).not.toContain('service cards');
    expect(DEFAULT_AGENT_INSTRUCTIONS).not.toContain('pricing tiers');
  });

  it('the design guide leads the index and the core steers the agent to it', () => {
    // Design is the first (most foundational) guide.
    expect(GUIDE_TOPICS[0]).toBe('design');
    // The core nudges the agent to read it before laying out a page (so it is not under-used).
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_guide("design")');
    // It used to carry ONE copy-paste section toolkit (split hero, 3-up icon cards, alternating rows, stats
    // band, testimonials, pricing, FAQ, CTA band) plus a fixed type scale and a "6-9 sections" quota. Agents
    // followed it faithfully, so every generated site shared one skeleton. It now asks for an art direction
    // first, offers a vocabulary to compose from, and names that skeleton as the thing to avoid.
    const body = AGENT_GUIDES.design.body;
    // The first rewrite (#1122) was A/B-tested on three briefs: the stock skeleton vanished, but all three sites
    // converged on a SECOND look (cream + serif, mono captions, a utility strip over a centred wordmark, a big
    // statement footer) — the first header/footer options the guide listed and its all-paper example ideas.
    // So the guide names that look too, and lists no stock chrome to adopt.
    for (const probe of ['DECIDE THE ART DIRECTION', 'COMPOSE FROM THE VOCABULARY', 'GENERIC-TEMPLATE CHECK', 'SECOND-WAVE TEMPLATE', 'HEADER + FOOTER']) {
      expect(body).toContain(probe);
    }
    // The skeletons must not creep back: a numbered toolkit entry or a quota re-creates the template.
    for (const gone of ['1) HERO', 'ALTERNATING FEATURE ROWS', 'THE SECTION TOOLKIT', '6-9', 'a slim utility strip (hours, phone) above the main bar']) {
      expect(body).not.toContain(gone);
    }
    expect(DEFAULT_AGENT_INSTRUCTIONS).not.toContain('6-9 composed sections');
    // Freeing the LAYOUT must not drop the rules that keep a site WORKING; each is a fact agents need.
    for (const kept of [
      '.sw-container', // aligned width + the owner's one Content-width control
      'PRETTY-PRINTED',
      'identity.typography',
      'LEGACY value that silently DEGRADES', // source:"google" quietly falls back to a generic face
      'minmax(0,1fr)', // a bare 1fr track scrolls the whole page sideways
      'font-body',
      'sw-stagger',
      '--radius-box', // what actually rounds daisyUI components (identity.radii does not)
      'measure_header', // a restyled bar of another height
      '--sw-header-offset:0', // a bar laid over the opening
      // A third face is a NAMED slot; fontFamilies ships no file (agents reached for fontFamilies.mono).
      'identity.typography.named.<name> → class font-<name>',
      'typography.fontFamilies only NAMES a family and ships no file',
    ]) {
      expect(body, kept).toContain(kept);
    }
    // The second-wave check is a real list, list order is declared meaningless, and no paper concept is offered.
    const wave = body.slice(body.indexOf('SECOND-WAVE TEMPLATE'), body.indexOf('CRAFT —'));
    expect(wave.split('\n').filter((l) => l.startsWith('- ')).length).toBeGreaterThanOrEqual(5);
    expect(body).toContain('ORDER of every list in this guide means nothing');
    expect(body).toContain('printed-artefact concept counts against you');
    // The header recipe is mechanics, not a look — the nav guide says so and points back here.
    expect(AGENT_GUIDES.nav.body).toContain('MECHANICS, not the look');
  });

  it('★ treats the familiar logo-left header as a usability convention, not a template hallmark', () => {
    // Round 2 of the A/B (#1123) dropped every stock chrome option, and 4 of 5 sites went back to logo left /
    // links right / button far right. That bar is where visitors look for the menu: counting it against a
    // page pushed agents to restyle navigation instead of varying the page. The footer hallmark stays.
    const body = AGENT_GUIDES.design.body;
    const check = body.slice(body.indexOf('GENERIC-TEMPLATE CHECK'), body.indexOf('SECOND-WAVE TEMPLATE'));
    expect(check).toContain('four-column footer');
    for (const header of ['logo left', 'links right', 'button far right']) expect(check).not.toContain(header);
    const chrome = body.slice(body.indexOf('HEADER + FOOTER'));
    expect(chrome).toContain('a usability convention, not a template');
    expect(chrome).not.toContain('is the first template');
    // The second-wave chrome signature is still named.
    expect(body).toContain('a thin utility strip above a centred wordmark');
  });

  it('★ sends analytics to the integration registry, never into raw head/scripts HTML', () => {
    // A tracker pasted into website.head skips consent and is CSP-blocked on platform hosting while the
    // sandboxed preview shows it working — the exact "works in preview, broken live" trap.
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/Analytics and other third-party\s+tools are website\.consent\.integrations entries/);
    const consent = AGENT_GUIDES.consent.body;
    expect(consent).toContain('NEVER paste a tracker');
    expect(consent).toContain('the id from THEIR snippet');
    for (const preset of ['plausible', 'umami', 'matomo', 'fathom', 'simpleanalytics', 'requireConsent:false']) expect(consent).toContain(preset);
  });

  it('teaches CHROME SLOT authoring (website.mainNav/footer) so header/footer are not built as pages', () => {
    // The exact failure a weaker model hit: it made pages/templates named header/footer instead of
    // filling the site-wide slots. The core AND the nav guide must name the real mechanism.
    for (const probe of ['website.mainNav', 'website.footer']) {
      expect(DEFAULT_AGENT_INSTRUCTIONS).toContain(probe);
      expect(AGENT_GUIDES.nav.body).toContain(probe);
    }
    // and it must be framed as settings (not a page/template)
    expect(AGENT_GUIDES.nav.body).toMatch(/CHROME SLOTS/);
  });

  it('documents the nav-authoring gotchas that broke a real clone run', () => {
    const nav = AGENT_GUIDES.nav.body;
    // A kind:"link" placeholder still needs a (empty) path — the schema rejects a missing path.
    expect(nav).toMatch(/path:""/);
    // Home detection: path "/" is truthy, so {{#unless path}} never fires — must steer to @first/exact.
    expect(nav).toContain('{{#unless path}}');
    expect(nav).toMatch(/@first|exact=true/);
    // A header-triggered global modal lives in website.bottom, a validated slot (must be nativized).
    expect(nav).toContain('website.bottom');
  });

  it('documents the settings merge:true patch option in the core + nav guide', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('merge:true');
    expect(AGENT_GUIDES.nav.body).toContain('merge:true');
  });

  // MCP agents only ever learn about a plain CSS class if a guide names it — there is no registry to
  // derive it from (unlike COMPONENT_CATALOG). Pin both the guide text and the capability index entry,
  // which is what an agent searches when the user asks for "an animated border".
  it('the effects guide teaches sw-border-beam, and the capability map routes to it', () => {
    const body = AGENT_GUIDES.effects.body;
    expect(body).toContain('sw-border-beam');
    for (const knob of ['--sw-beam-color', '--sw-beam-track', '--sw-beam-width', '--sw-beam-speed', '--sw-beam-arc']) {
      expect(body, knob).toContain(knob);
    }
    const hit = CAPABILITY_MAP.find((c) => c.where.includes('sw-border-beam'));
    expect(hit, 'no CAPABILITY_MAP entry points at sw-border-beam').toBeTruthy();
    expect(hit!.need).toMatch(/border/i);
  });

  // A real site's WhatsApp float sat on top of the back-to-top button, and the author needed a CSS
  // override of a platform rule that no guide mentioned. Separately, the open mobile drawer painted
  // UNDER every float, and the guide said the header sat "below the drawer" — true only inside the
  // header's own stacking context, which is the one place it does not matter.
  it('the effects guide teaches the back-to-top position tokens and the drawer stacking rule', () => {
    const body = AGENT_GUIDES.effects.body;
    for (const token of ['--sw-back-to-top-right', '--sw-back-to-top-bottom', '--sw-back-to-top-left']) {
      expect(body, token).toContain(token);
    }
    expect(body).toMatch(/WhatsApp/); // the worked example: lift it above an author float
    expect(body).toContain('website.effects.backToTop');
    // The stock drawer is raised for you; a CUSTOM one is told to do the same, with the selector shape.
    expect(body).toContain('#main-nav:has(');
    expect(body).toMatch(/CUSTOM drawer/);
    expect(body).toContain('99980');
    // The misleading claim is gone.
    expect(body).not.toMatch(/below the mobile drawer/);
    const hit = CAPABILITY_MAP.find((c) => /back-to-top/i.test(c.need));
    expect(hit, 'no CAPABILITY_MAP entry for moving the back-to-top button').toBeTruthy();
    expect(hit!.where).toMatch(/effects/);
  });

  it('every guide has a title, summary, and non-trivial body', () => {
    expect(GUIDE_TOPICS).toEqual(['design', 'components', 'images', 'effects', 'i18n', 'shop', 'payments', 'consent', 'templates', 'icons', 'nav', 'import', 'datasets']);
    for (const t of GUIDE_TOPICS) {
      const g = AGENT_GUIDES[t];
      expect(g.title).toBeTruthy();
      expect(g.summary).toBeTruthy();
      expect(g.body.trim().length).toBeGreaterThan(200);
    }
  });

  // ★ The images guide must keep STEERING agents to a sized image. An agent-built page shipped nine
  // hand-written <img> and ten background urls with no `?size=` — every one of them the 2400px rung —
  // because the guide led with "Plain image — simplest" and never mentioned {{sw-image}} or `?size=`
  // at all. The result was a page that stuttered on first scroll (257ms of decode, 9 dropped frames).
  // These pin the guidance itself; the RUNG VALUES are pinned against image-pipeline in
  // packages/blocks (the only package that can see both).
  it('the images guide tells an agent how to SIZE an image, not just how to import one', () => {
    const body = AGENT_GUIDES.images.body;
    expect(body).toContain('{{sw-image}}'); // the responsive helper, by name
    expect(body).toMatch(/\?size=/); // the background/raw-url escape hatch
    expect(body).toMatch(/sizes/); // the attribute that makes a srcset mean anything
    // The consequence, in the currency that matters — decode is per PIXEL, not per byte.
    expect(body).toMatch(/decode/i);
  });

  it('the images guide is discoverable as the SIZING guide from the topic index alone', () => {
    // The index (guide summaries) is all an agent sees before choosing a guide to fetch, so a page
    // built without ever calling get_guide("images") is the failure mode to design against.
    expect(AGENT_GUIDES.images.summary).toMatch(/size/i);
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/SIZE them to their box/);
  });

  // An agent's blocking time went 0 → 790 ms after adding a few CSS effects, and nothing told it the
  // audit server has no GPU or how to find which effect cost the time.
  it('the effects guide says the audit renders WITHOUT a GPU, names the costly properties, and teaches the bisect', () => {
    const body = AGENT_GUIDES.effects.body;
    expect(body).toMatch(/EFFECT COST/);
    expect(body).toMatch(/WITHOUT a GPU/);
    for (const prop of ['transform: scale', 'background-position', 'filter', 'box-shadow']) {
      expect(body, prop).toContain(prop);
    }
    expect(body).toMatch(/opacity.*transform/s);
    // The bisect: a NAMED block, audit, then the empty-css delete of that same block.
    expect(body).toContain('patch_critical_css({ block:"perf-test", css:"" })');
    // Both expensive effects point at it.
    expect(body).toMatch(/shader background costs far more in the audit/);
    expect(body).toMatch(/pagespeed_audit renders WITHOUT a GPU — see EFFECT COST/);
  });

  it("the pagespeed_audit catalog entry states the tool's real formFactor default and its options", () => {
    const entry = MCP_TOOL_CATALOG.find((t) => t.name === 'pagespeed_audit');
    expect(entry?.description).toMatch(/`formFactor` defaults to mobile/);
    expect(entry?.description).toMatch(/'both'/);
  });

  it('the core PRESCRIBES the page audit as a finishing step, not just as an available tool', () => {
    // pagespeed_audit was in the tool catalog from the start and callable by any agent — and nothing
    // ever told one to run it. A page shipped every background at the largest rung and nobody asked.
    // The tool existing is not the same as the flow requiring it.
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('pagespeed_audit');
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/EVERY PAGE YOU FINISH/);
  });

  it('the import guide teaches the rewrite handoff (marker, draft, checklist) and the core points at it', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_guide("import")');
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('data.swImport');
    const body = AGENT_GUIDES.import.body;
    for (const probe of ['swImport', 'rewritten:false', 'status:"draft"', 'import_media', 'inert <div>']) {
      expect(body).toContain(probe);
    }
  });

  it('the import/nativize guide enumerates EVERY dataset field type + points at the datasets guide', () => {
    // The clone/nativize agent reads the import guide; it must know the FULL field-type palette so it
    // picks the most specific type (datetime/folder/reference/list…) instead of dumping all into text.
    const body = AGENT_GUIDES.import.body;
    for (const t of FieldTypeSchema.options) {
      expect(body, `import guide is missing field type "${t}"`).toMatch(new RegExp(`\\b${t}\\b`));
    }
    expect(body).toContain('get_guide("datasets")');
  });

  it('preserves the original feature content (each section lives in core or a guide)', () => {
    // A distinctive phrase from each former section must survive somewhere (the split lost nothing).
    const all = DEFAULT_AGENT_INSTRUCTIONS + Object.values(AGENT_GUIDES).map((g) => g.body).join('\n');
    for (const probe of [
      'data-sw-component', // components
      'FORMS (contact', // forms (folded into components)
      'search_stock_images', // images
      'data-sw-animation=', // animations (effects)
      'waves-effect', // ripple (effects)
      'sw-nav-', // nav effects (effects)
      'CUSTOM EFFECT', // custom code (effects)
      'translationGroup', // i18n
      'LOCALIZED DATA', // i18n
      'sw-add-to-cart', // shop
      'global:landing', // templates
      'sw-flag', // icons
      'MENU ITEMS', // nav
      'sw-active', // nav
      'sw-control', // core
      'SET THE BRAND', // core
    ]) {
      expect(all).toContain(probe);
    }
  });
});

// The MCP docs (this CORE + every get_guide body, incl. the import/clone guide) are hand-written PROSE
// — unlike the get_reference registries (SW_HELPERS / BINDING_NAMESPACES / SW_DIRECTIVES) they are NOT
// otherwise pinned to the engine, so a binding rename can silently leave a guide EXAMPLE stale. These
// guards pin the docs' binding SYNTAX to the source of truth so that class of drift fails CI.
describe('MCP docs ↔ engine binding drift guards', () => {
  const allDocs = DEFAULT_AGENT_INSTRUCTIONS + '\n' + Object.values(AGENT_GUIDES).map((g) => g.body).join('\n');
  // Same chain scanner as @sitewright/core pages.ts: a `pages.<seg>(.<seg>)*` chain, each seg a dotted
  // identifier or a [bracketed] key.
  // eslint-disable-next-line security/detect-unsafe-regex -- linear (non-overlapping branches); same regex as @sitewright/core pages.ts
  const CHAIN_RE = /(?<![\w.-])pages((?:\.[A-Za-z_][\w-]*|\.\[[^\]]+\])+)/g;
  const SEG_RE = /\.\[([^\]]+)\]|\.([A-Za-z_][\w-]*)/g;

  it('no doc uses the retired pre-_attributes cross-page pages.<slug>.<field> syntax', () => {
    // Since #555 a node's OWN fields live under `_attributes`; a `pages.*` chain that reads one of these
    // fields WITHOUT the `_attributes` hop is the retired syntax and now renders empty.
    const NODE_FIELDS = new Set(['data', 'title', 'path', 'slug', 'locale', 'image', 'description', 'children', 'code', 'template']);
    const stale: string[] = [];
    for (const m of allDocs.matchAll(CHAIN_RE)) {
      const segs: string[] = [];
      for (const s of m[1]!.matchAll(SEG_RE)) segs.push((s[1] ?? s[2])!);
      if (!segs.includes('_attributes') && segs.some((x) => NODE_FIELDS.has(x))) stale.push(`pages${m[1]}`);
    }
    expect(stale, `retired pages.<slug>.<field> — use pages.<slug>._attributes.<field>: ${stale.join(', ')}`).toEqual([]);
  });

  it('every {{sw-*}} helper invoked in the docs is a real registered helper', () => {
    // SW_HELPERS is itself pinned to the engine's registered sw-* helpers (blocks authoring-reference.test),
    // so this transitively pins the docs to the engine. Matches ONLY helper INVOCATIONS ({{sw-x}}, {{#sw-x}},
    // {{/sw-x}}, or a (sw-x …) subexpression) — never a data-sw-* directive or a class="sw-*" effect.
    const known = new Set(SW_HELPERS.map((h) => h.name));
    const unknown = new Set<string>();
    for (const m of allDocs.matchAll(/(?:\{\{[#/]?\s*|\(\s*)(sw-[a-z][a-z-]*)/g)) if (!known.has(m[1]!)) unknown.add(m[1]!);
    expect([...unknown], `docs invoke unknown sw-* helper(s) (typo/renamed/removed?): ${[...unknown].join(', ')}`).toEqual([]);
  });

  it('every nav.<slot> looped in the docs is a real NAV_SLOT', () => {
    // The render binding `{{#each nav.<slot>}}` / `{{nav.<slot>}}` — NOT the page-settings `nav.slots`/
    // `nav.order`/`nav.dropdown` config fields (those never appear inside a mustache).
    const known = new Set<string>(NAV_SLOTS);
    const unknown = new Set<string>();
    for (const m of allDocs.matchAll(/\{\{(?:#each\s+|\s*)nav\.([a-z]+)/g)) if (!known.has(m[1]!)) unknown.add(m[1]!);
    expect([...unknown], `docs loop nav.<slot> that isn't a NAV_SLOT: ${[...unknown].join(', ')}`).toEqual([]);
  });
});

describe('datasets guide — the write shape a weak agent gets wrong', () => {
  const body = AGENT_GUIDES.datasets.body;
  it('teaches that entry row data goes under `values` (the read/write asymmetry)', () => {
    // The exact silent-failure: writing flat entry data strips the fields and saves values:{} empty.
    expect(body).toContain('values');
    expect(body).toMatch(/data = \{ values:/);
    expect(body).toMatch(/saves EMPTY|values:\{\}/);
  });
  it('teaches the underscore-identifier rule for slugs + entry ids (no hyphens)', () => {
    expect(body).toMatch(/faq_passengers/);
    expect(body).toMatch(/NOT ["“]?faq-passengers|not "?faq-passengers/i);
  });
  it('names the two-step write (dataset schema, then entries) and the dataset arg', () => {
    expect(body).toMatch(/put_content\(\{ kind: "dataset"/);
    expect(body).toMatch(/put_content\(\{ kind: "entry".*dataset:/);
  });
  it('the core bootstrap also flags the values gotcha + points at the guide', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('data.values');
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_guide("datasets")');
  });
  it('enumerates EVERY dataset field type (drift guard against FieldTypeSchema)', () => {
    // If a new type is added to the enum, the MCP-agent-facing guide MUST mention it so agents know it
    // exists (word-boundary so `time` isn't spuriously satisfied by `datetime`).
    for (const t of FieldTypeSchema.options) {
      expect(body, `datasets guide is missing field type "${t}"`).toMatch(new RegExp(`\\b${t}\\b`));
    }
  });
});

describe('get_capabilities index', () => {
  const idx = buildCapabilitiesIndex();
  it('composes guides + components + write kinds from the single sources of truth', () => {
    expect(idx.guides.map((g) => g.topic)).toEqual([...GUIDE_TOPICS]);
    expect(idx.components.length).toBeGreaterThan(0); // catalog present
    expect(idx.components.every((c) => c.type && c.marker)).toBe(true);
    expect(idx.writeKinds).toBe(WRITE_KINDS);
    expect(idx.writeKinds.find((w) => w.kind === 'entry')?.shape).toMatch(/values/);
  });
  it('the need→where map covers the primitives that were wrongly assumed missing', () => {
    const needs = CAPABILITY_MAP.map((c) => c.need.toLowerCase()).join(' | ');
    for (const probe of ['ripple', 'modal', 'drawer', 'carousel', 'collections', 'languages']) {
      expect(needs).toContain(probe);
    }
    // and it points ripple at the effects guide (not "unsupported")
    expect(CAPABILITY_MAP.find((c) => c.need.includes('ripple'))?.where).toMatch(/effects/);
  });
  it('routes the shop needs an agent will phrase in its own words (markets, providers, orders, row translations)', () => {
    const where = (probe: string) => CAPABILITY_MAP.find((c) => c.need.toLowerCase().includes(probe))?.where ?? '';
    expect(where('currencies')).toMatch(/markets/);
    expect(where('online payments')).toMatch(/list_payment_providers/);
    expect(where('new payment provider')).toMatch(/get_guide\("payments"\)/);
    expect(where('orders')).toMatch(/list_orders/);
    expect(where('dataset row')).toMatch(/translations/);
    // The entry write shape names the translations overlay, and the legacy kind is no longer offered.
    expect(WRITE_KINDS.find((w) => w.kind === 'entry')?.shape).toMatch(/translations/);
    expect(WRITE_KINDS.some((w) => w.kind === 'translation')).toBe(false);
  });

  it('the shop guide sends an agent to the provider + order tools, and keeps refunds and keys with a person', () => {
    const body = AGENT_GUIDES.shop.body;
    for (const tool of ['list_payment_providers', 'list_orders', 'get_order', 'set_order_fulfilment', 'resend_order_mail', 'shopCatalogs']) {
      expect(body, tool).toContain(tool);
    }
    expect(body).toMatch(/PERSONAL\s+DATA/);
    expect(body).toMatch(/REFUNDS are operator-only/);
    expect(AGENT_GUIDES.shop.summary).toMatch(/markets/);
  });

  it('the payments guide walks the whole flow and names the step only a person can take', () => {
    const body = AGENT_GUIDES.payments.body;
    for (const tool of ['list_gateway_definitions', 'fork_gateway_definition', 'put_gateway_definition', 'list_payment_providers']) {
      expect(body, tool).toContain(tool);
    }
    expect(body).toContain('payments:provider:write');
    expect(body).toMatch(/Prove it works/);
    expect(body).toMatch(/LIVE definition/);
    // The placeholders survive the template literal as text, not as interpolations.
    expect(body).toContain('${CRED:<field>}');
    expect(body).toContain('${#AMOUNT:minor}');
    // Every verification scheme the schema accepts is named.
    for (const scheme of ['hmac-sha256-header', 'hmac-timestamped', 'remote-verify']) expect(body).toContain(scheme);
  });

  it('every tool that writes a gateway definition is gated on payments:provider:write in the catalog', () => {
    for (const name of ['list_gateway_definitions', 'put_gateway_definition', 'fork_gateway_definition', 'delete_gateway_definition']) {
      expect(MCP_TOOL_CATALOG.find((t) => t.name === name)?.capability, name).toBe('payments:provider:write');
    }
    expect(MCP_TOOL_CATALOG.find((t) => t.name === 'list_orders')?.capability).toBe('content:read');
    expect(MCP_TOOL_CATALOG.find((t) => t.name === 'set_order_fulfilment')?.capability).toBe('content:write');
  });

  it('the bootstrap advertises get_capabilities as the anti-"assume-missing" index', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toContain('get_capabilities');
  });
});

describe('AGENT_GUIDES — code is saved pretty-printed', () => {
  /**
   * ★ Pinned because it is a rule about HOW output is written, which is exactly the kind of guidance
   * that evaporates in an edit: nothing breaks when it goes missing, and the cost shows up much later
   * as a page, a criticalCss or a footer slot that the owner opens and cannot read.
   */
  it.each([
    ['import', /pretty-print/i],
    ['design', /pretty-print/i],
    ['templates', /pretty-print/i],
  ])('the %s guide tells the agent to save code pretty-printed', (topic, pattern) => {
    expect(AGENT_GUIDES[topic as keyof typeof AGENT_GUIDES].body).toMatch(pattern);
  });

  // The one-liner is in the ALWAYS-LOADED core, because an agent that never calls get_guide still
  // writes code. The reasoning and the per-surface detail stay in the guides.
  it('states the rule in the core instructions, not only in the guides', () => {
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/SAVE ALL CODE PRETTY-PRINTED/);
    expect(DEFAULT_AGENT_INSTRUCTIONS).toMatch(/criticalCss/);
  });

  it('names the surfaces beyond a page source — the shared ones nobody can safely edit', () => {
    const templates = AGENT_GUIDES.templates.body;
    expect(templates).toMatch(/criticalCss/);
    expect(templates).toMatch(/mainNav/);
  });

  it('says minification happens at BUILD, so compact storage buys nothing', () => {
    for (const topic of ['import', 'design', 'templates'] as const) {
      expect(AGENT_GUIDES[topic].body).toMatch(/minif/i);
    }
  });

  // The import guide is where minified foreign HTML actually arrives, so it gets the strongest form.
  it('warns in the import guide that the imported scaffold is often minified', () => {
    expect(AGENT_GUIDES.import.body).toMatch(/MINIFIED/);
  });
});

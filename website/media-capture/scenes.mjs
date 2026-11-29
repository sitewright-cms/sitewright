// The capture scenes, one function per media slot (or per group of slots that share a set-up).
//
//   CAPTURE_BASE=http://dind.local:<port> node scenes.mjs <scene>…   (no names: all of them)
//
// Every scene starts from a fresh, signed-in browser context and saves nothing it changes in the editor, so the
// scenes are independent and can be re-run in any order. Editor scenes run at 1600×1000 CSS px (the main tab bar
// wraps at 1440), at 1.5× (2400×1500), so a zoomed-in video stays sharp.
import { launch, signedIn, glide, tap, typeSlowly, shot, record, zoomOn, fastForward, api, ok, BASE, SITES_DOMAIN } from './lib.mjs';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ADMIN } from './admin.mjs';

const EDITOR = { width: 1600, height: 1000 };
const EDITOR_SIZE = { viewport: EDITOR };
// Videos: the editor in its own no-GPU look (no backdrop blur, lib/render-mode.ts), which keeps headless Chrome painting
// at full speed. Stills keep the frosted glass a normal machine shows.
const VIDEO = { render: 'software' };
const browser = await launch();

/** A signed-in editor page, the Example Project open. */
async function editor(opts = {}) {
  const context = await signedIn(browser, ADMIN.email, ADMIN.password, { ...EDITOR, scale: opts.scale ?? 1.5, reducedMotion: opts.reducedMotion ?? 'reduce', render: opts.render });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  ! page error: ${e.message}`));
  // Anything that must be in place before the editor's first requests (a faked response).
  if (opts.before) await opts.before(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Northwind Web Studio/ }).first().click();
  await page.getByRole('button', { name: /^Home/ }).first().waitFor();
  return page;
}

/** Opens a page's editor on its Code tab and waits for the preview. */
async function openCode(page, row = /^Home/) {
  await page.getByRole('button', { name: row }).first().click();
  await page.getByRole('button', { name: 'Code Editor', exact: true }).click();
  await page.locator('.cm-content').waitFor();
  await page.frameLocator('iframe[title="Preview"]').locator('body').waitFor();
  await page.waitForTimeout(2500);
}

/** Selects `text` in the CodeMirror document (the first match) and scrolls it into view. */
async function selectInCode(page, text) {
  const found = await page.evaluate((needle) => {
    const el = document.querySelector('.cm-content');
    const view = el?.cmView?.view ?? el?.cmTile?.view;
    if (!view) return -1;
    const at = view.state.doc.toString().indexOf(needle);
    if (at < 0) return -1;
    view.dispatch({ selection: { anchor: at, head: at + needle.length }, scrollIntoView: true });
    view.focus();
    return at;
  }, text);
  if (found < 0) throw new Error(`"${text}" is not in the page source`);
}

/**
 * Where `text` (its first match) sits in the CodeMirror view, in CSS px: from its start, `width` px wide (what is about
 * to be typed runs on to the right), `lines` lines tall.
 */
async function codeBox(page, text, { lines = 1, width = 560 } = {}) {
  const box = await page.evaluate(([needle, n, w]) => {
    const el = document.querySelector('.cm-content');
    const view = el?.cmView?.view ?? el?.cmTile?.view;
    const at = view.state.doc.toString().indexOf(needle);
    if (at < 0) return null;
    const a = view.coordsAtPos(at);
    const line = view.state.doc.lineAt(at);
    const last = view.state.doc.line(Math.min(view.state.doc.lines, line.number + n - 1));
    const b = view.coordsAtPos(last.from) ?? a;
    return a && { x: a.left - 40, y: a.top, width: w, height: Math.max(b.bottom, a.bottom) - a.top };
  }, [text, lines, width]);
  if (!box) throw new Error(`"${text}" is not in the page source`);
  return box;
}

const scenes = {
  // The hero: change the headline in the code, see the page change.
  async hero_product() {
    const page = await editor(VIDEO);
    await openCode(page);
    await glide(page, { x: 1000, y: 700 }, 10);
    const stop = await record(page, 'hero_product');
    await page.waitForTimeout(1500);
    await glide(page, page.locator('.cm-scroller'), 800);
    await page.waitForTimeout(400);
    await selectInCode(page, 'win you more business.');
    // In on the headline's line while it is retyped…
    const typing = await zoomOn(await codeBox(page, 'win you more business.'), 3);
    await page.waitForTimeout(900);
    await typeSlowly(page, 'ship in days, not months.', 70);
    await page.waitForTimeout(700);
    typing();
    // …then back into the preview: the strip folds away and the new headline is in view. (By way of the device rail: the
    // strip folds when the pointer is over the preview's wrapper, and moving straight into the iframe never is.)
    await glide(page, { x: 1494, y: 700 }, 700);
    await page.waitForTimeout(150);
    await glide(page, { x: 1180, y: 880 }, 700);
    await page.waitForTimeout(700);
    const shown = await zoomOn(page.frameLocator('iframe[title="Preview"]').locator('h1').first(), 1);
    await page.waitForTimeout(2600);
    shown();
    await page.waitForTimeout(900);
    await stop({ hold: 300 });
    await page.context().close();
  },
};


/** Scrolls the page (the app scrolls its MAIN element, or the window) so `locator` sits `top` px from the top. */
async function scrollTo(page, locator, top = 90) {
  await locator.scrollIntoViewIfNeeded();
  await page.evaluate(([y]) => window.scrollBy(0, 0), [top]);
  const box = await locator.boundingBox();
  if (box) await page.mouse.wheel(0, box.y - top);
  await page.waitForTimeout(500);
}

/** Moves the real mouse out of the way (a hover can leave a tooltip in the shot). */
const park = (page) => page.mouse.move(1599, 999);

Object.assign(scenes, {
  // The Pages tab with nothing open: the rails at the edges, the page tree in the middle.
  async doc_editor_tour_layout() {
    const page = await editor();
    await park(page);
    await page.waitForTimeout(800);
    await shot(page, 'doc_editor_tour_layout');
    await page.context().close();
  },

  // Corporate Identity: the business details and the design tokens (brand colours, typography).
  async doc_brand_identity() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Corporate Identity' }).click();
    const tokens = page.getByText('Design tokens', { exact: true });
    await tokens.waitFor();
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(700);
    await park(page);
    await shot(page, 'doc_brand_identity', { around: [page.getByText('Business details', { exact: true }), page.getByText('CSS tokens', { exact: true }), page.getByText('#1a1a23')], pad: 40 });
    await page.context().close();
  },

  // Website Settings → the Document section: the skeleton tile and its neighbour.
  async doc_chrome_skeleton() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Website Settings' }).click();
    const head = page.getByText('Document', { exact: true });
    await head.waitFor();
    await head.scrollIntoViewIfNeeded();
    // Just below the floating History / Discard / Save bar, so it covers no tile.
    const box = await head.boundingBox();
    await page.mouse.wheel(0, box.y - 196);
    await page.waitForTimeout(700);
    await park(page);
    // The Document section alone: the skeleton map and the chrome settings beside it.
    await shot(page, 'doc_chrome_skeleton', { around: [head, page.getByText('scripts', { exact: true }).first(), page.getByText('Default theme', { exact: false }).first()], pad: 28 });
    await page.context().close();
  },

  // Forms → the contact form's editor: its fields.
  async doc_form_editor() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Forms' }).click();
    await page.getByRole('button', { name: 'Project enquiry' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(700);
    await park(page);
    await shot(page, 'doc_form_editor', { around: [dialog], pad: 20 });
    await page.context().close();
  },

  // …and further down: how it is delivered, and the spam defences.
  async feat_forms_editor() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Forms' }).click();
    await page.getByRole('button', { name: 'Project enquiry' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(500);
    const add = dialog.getByRole('button', { name: 'Add field' });
    await add.hover();
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(700);
    await park(page);
    await shot(page, 'feat_forms_editor', { around: [dialog], pad: 20 });
    await page.context().close();
  },

  // Settings → Shop: currency, shipping and the checkout channels.
  async doc_shop_channels() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Website Settings' }).click();
    await page.getByRole('button', { name: 'Edit shop settings' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.getByText('Checkout channels', { exact: false }).first().waitFor();
    await dialog.getByText('Shipping & tax', { exact: false }).first().hover();
    await page.mouse.wheel(0, 420);
    await page.waitForTimeout(700);
    await park(page);
    await shot(page, 'doc_shop_channels', { around: [dialog], pad: 20 });
    await page.context().close();
  },

  // The gear menu → System Settings → Ops: logging, storage & backups, database integrity.
  async doc_storage_backups() {
    const page = await editor();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('menuitem', { name: 'System Settings' }).or(page.getByRole('button', { name: 'System Settings' })).first().click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await dialog.getByRole('tab', { name: 'Ops' }).or(dialog.getByRole('button', { name: 'Ops', exact: true })).first().click();
    await page.waitForTimeout(1200);
    await park(page);
    await shot(page, 'doc_storage_backups', { around: [dialog], pad: 16 });
    await page.context().close();
  },

  // Preview options → Manage share links: three links, one running out soon.
  async feat_hosting_share() {
    const page = await editor();
    await page.getByRole('button', { name: 'Preview options' }).click();
    await page.getByRole('menuitem', { name: /Manage share links/ }).or(page.getByRole('button', { name: /Manage share links/ })).first().click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(900);
    await park(page);
    await shot(page, 'feat_hosting_share', { around: [dialog], pad: 20 });
    await page.context().close();
  },

  // Datasets → Team → an entry: the form, with its image picker.
  async doc_datasets_editor() {
    const page = await editor();
    await page.getByRole('button', { name: 'Open Datasets' }).click();
    await page.getByRole('button', { name: /^Team \/team$/ }).click();
    await page.getByRole('button', { name: 'Inés Romero' }).first().click();
    const dialog = page.getByRole('dialog', { name: /Inés Romero/ });
    await dialog.waitFor();
    await page.waitForTimeout(900);
    await park(page);
    await shot(page, 'doc_datasets_editor', { around: [dialog], pad: 40 });
    await page.context().close();
  },

  // An entry in German: the same fields, translated, behind a language tab.
  async feat_templating_entry() {
    const page = await editor();
    await page.getByRole('button', { name: 'Open Datasets' }).click();
    await page.getByRole('button', { name: /^Team \/team$/ }).click();
    await page.getByRole('button', { name: 'Inés Romero' }).first().click();
    const dialog = page.getByRole('dialog', { name: /Inés Romero/ });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: /^German/ }).or(dialog.getByRole('tab', { name: /^German/ })).first().click();
    // Start the German version from the English one, then translate what differs (nothing is saved).
    await dialog.getByRole('button', { name: 'Translate to German' }).click();
    await page.waitForTimeout(700);
    const fields = dialog.locator('input[type="text"]:visible, input:not([type]):visible, textarea:visible');
    const values = await fields.evaluateAll((els) => els.map((e) => e.value));
    const role = values.findIndex((v) => v === 'UX Strategist');
    const bio = values.findIndex((v) => v.startsWith('Turns fuzzy goals'));
    if (role >= 0) await fields.nth(role).fill('UX-Strategin');
    if (bio >= 0) await fields.nth(bio).fill('Macht aus vagen Zielen Wege, die überzeugen.');
    await page.waitForTimeout(600);
    await park(page);
    await shot(page, 'feat_templating_entry', { around: [dialog], pad: 40 });
    await page.context().close();
  },

  // Datasets → Products → its schema: field names, types, required.
  async doc_dataset_schema() {
    const page = await editor();
    await page.getByRole('button', { name: 'Open Datasets' }).click();
    await page.getByRole('button', { name: /^Products \/products$/ }).click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /schema/ }).first().click();
    await page.waitForTimeout(900);
    await park(page);
    // The datasets list, the schema and the entries under it; not the dimmed page behind.
    await shot(page, 'doc_dataset_schema', { around: [page.getByRole('button', { name: /new dataset/i }).first(), page.getByRole('button', { name: 'Save schema' }), page.getByText('Studio Tee').first()], pad: 24 });
    await page.context().close();
  },

  // The System Library rail over the page editor: references, assets, builders & studios.
  async feat_editor_library() {
    const page = await editor();
    await openCode(page);
    await page.getByRole('button', { name: /System Library/i }).first().click();
    await page.getByText('Builders & Studios', { exact: false }).first().waitFor();
    await page.waitForTimeout(900);
    await park(page);
    // The rail, and as much of the editor beside it as the slot's shape takes.
    await shot(page, 'feat_editor_library', { around: [page.getByText('Template reference').first(), page.getByText('Builders & Studios', { exact: false }).first()], pad: 24 });
    await page.context().close();
  },

  // A first site: the Home page's code, the strip opened by hovering it, the page under it.
  async doc_first_site_code() {
    const page = await editor();
    await openCode(page);
    await page.locator('.cm-scroller').hover();
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const c = document.getElementById('__cap_cursor'); if (c) c.style.display = 'none'; });
    await shot(page, 'doc_first_site_code');
    await page.context().close();
  },

  // File Manager → Projects, as a grid, one picture selected with its details.
  async feat_media_library() {
    const page = await editor();
    await page.getByRole('button', { name: 'Open File Manager' }).click();
    await page.getByRole('button', { name: 'grid view' }).click();
    await page.getByRole('button', { name: /^Projects \d/ }).click();
    await page.waitForTimeout(1200);
    await page.locator('figure button:visible').nth(1).click({ timeout: 8000 }).catch(async () => { await page.locator('figure button:visible').nth(1).click({ force: true }); });
    await page.waitForTimeout(1200);
    await park(page);
    await shot(page, 'feat_media_library', { around: [page.getByRole('dialog').last()], pad: 24 });
    await page.context().close();
  },

  // Website Settings → Languages: the main language and its translations.
  async doc_languages() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Website Settings' }).click();
    await page.getByRole('button', { name: 'Open Languages' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(900);
    await park(page);
    await shot(page, 'doc_languages', { around: [dialog], pad: 32 });
    await page.context().close();
  },

  // Website Settings → Translations: every key, every language, what is missing.
  async feat_languages_coverage() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Website Settings' }).click();
    await page.getByRole('button', { name: 'Open Translations' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(1200);
    await park(page);
    await shot(page, 'feat_languages_coverage', { around: [dialog], pad: 16 });
    await page.context().close();
  },

  // Account Settings → Access keys: project tokens and a member token. Made for this shot and revoked after it (every
  // token counts as a connected agent, and that pill's pulse slows every other capture).
  async doc_access_keys() {
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    const pid = projects.find((p) => p.slug === 'example').id;
    for (const key of [
      { name: 'CI deploys', role: 'owner', capabilities: ['content:read', 'deploy'], expiresInDays: 90 },
      { name: 'Staging agent', role: 'member', capabilities: ['content:read', 'content:write'], expiresInDays: 30 },
    ]) await ok(a.post(`/projects/${pid}/api-keys`, { data: key }), `key ${key.name}`);
    await ok(a.post('/account/member-tokens', { data: { currentPassword: ADMIN.password, name: 'Claude Code (laptop)', capabilities: ['content:read', 'content:write', 'publish'], expiresInDays: 60 } }), 'member token');
    try {
      const page = await editor();
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Account Settings' }).or(page.getByRole('button', { name: 'Account Settings' })).first().click();
      const dialog = page.getByRole('dialog').last();
      await dialog.waitFor();
      await dialog.getByRole('tab', { name: /Access keys/ }).or(dialog.getByRole('button', { name: /Access keys/ })).first().click();
      await page.waitForTimeout(1200);
      await park(page);
      await shot(page, 'doc_access_keys', { around: [dialog], pad: 16 });
      await page.context().close();
    } finally {
      for (const k of (await ok(a.get(`/projects/${pid}/api-keys`), 'keys')).items ?? []) await ok(a.delete(`/projects/${pid}/api-keys/${k.id}`), 'revoke');
      for (const t of (await ok(a.get('/account/member-tokens'), 'tokens')).items ?? []) if (!t.revokedAt) await ok(a.delete(`/account/member-tokens/${t.id}`), 'revoke');
    }
  },

  // What an agent's preview_page returns: the live Pricing page at phone, tablet and desktop size.
  async agent_sizes() {
    const url = `http://example.${SITES_DOMAIN}:${new URL(BASE).port}/services/pricing/`;
    // The phone shot starts below the demo's header, which squashes its logo at phone width (the demo is replaced).
    for (const [slot, width, height, scale, top] of [['agent_mobile', 430, 836, 2, 72], ['agent_tablet', 768, 1024, 1.5, 0], ['agent_desktop', 1600, 1000, 1.5, 0]]) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: 'reduce' });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle' });
      // A first visit gets the demo's consent bar; answer it, as a visitor would.
      await page.getByRole('button', { name: 'Accept all' }).click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await shot(page, slot, top ? { clip: { x: 0, y: top, width, height: height - top } } : {});
      await context.close();
    }
  },

  // The OAuth consent screen an agent's sign-in opens: which project, which permissions.
  async agent_consent() {
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    if (!projects.some((p) => p.slug === 'alpine-outfitters')) await ok(a.post('/projects', { data: { name: 'Alpine Outfitters', slug: 'alpine-outfitters' } }), 'second project');
    const client = await ok(a.post('/oauth/register', { data: { client_name: 'Claude Code', redirect_uris: ['http://127.0.0.1:33418/callback'] } }), 'register client');
    const page = await editor();
    const q = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: 'http://127.0.0.1:33418/callback',
      response_type: 'code',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      scope: 'content:read content:write content:delete deploy',
      state: 'capture',
    });
    await page.goto(`/oauth/authorize?${q}`);
    await page.getByRole('heading', { name: /Authorize/ }).waitFor();
    await page.waitForTimeout(1000);
    await park(page);
    // The innermost element holding both the heading and the Approve button: the consent card.
    const card = page.locator('div').filter({ has: page.getByRole('heading', { name: /Authorize/ }) }).filter({ has: page.getByRole('button', { name: 'Approve' }) }).last();
    await shot(page, 'doc_agent_consent', { around: [card], pad: 48 });
    await shot(page, 'feat_agents_consent', { around: [card], pad: 24 });
    await page.context().close();
  },

  // White-label: an agency's name, colours, logo and animated background on the admin chrome and the sign-in screen.
  async branding() {
    const a = await api(ADMIN.email, ADMIN.password);
    const logo = await a.get('/media/example/l5o6Jm-brand-icon.png');
    const data = Buffer.from(await logo.body()).toString('base64');
    await ok(a.put('/admin/settings', { data: {
      platformName: 'Northwind Studio', brandPrimary: '#0f766e', brandSecondary: '#f59e0b',
      platformLogo: { mime: 'image/png', data },
      platformBackground: { preset: 'mesh-gradient', angle: 35, colors: ['#0f766e', '#f59e0b', 'auto'] },
    } }), 'branding');
    try {
      const page = await editor();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('menuitem', { name: 'System Settings' }).or(page.getByRole('button', { name: 'System Settings' })).first().click();
      const dialog = page.getByRole('dialog').last();
      await dialog.waitFor();
      await page.waitForTimeout(1200);
      await park(page);
      await shot(page, 'doc_whitelabel_settings', { around: [dialog], pad: 16 });
      await page.context().close();
      // Signed out: the sign-in screen in the agency's colours, its background animating (motion allowed here).
      const context = await browser.newContext({ baseURL: BASE, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 });
      const signin = await context.newPage();
      await signin.goto('/');
      await signin.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
      await signin.waitForTimeout(2500);
      await shot(signin, 'doc_whitelabel_signin');
      const card = signin.locator('form').filter({ has: signin.getByRole('button', { name: 'Sign in', exact: true }) }).first();
      await shot(signin, 'feat_security_branding', { around: [card], pad: 220 });
      await context.close();
    } finally {
      await ok(a.put('/admin/settings', { data: { platformName: 'SiteWright', brandPrimary: null, brandSecondary: null, platformLogo: null, platformBackground: null } }), 'branding back');
    }
  },

  // Page Audit: a real Lighthouse run against a deploy-equivalent build of the page, then its findings.
  async audits() {
    for (const [slot, row, mode] of [['doc_editor_tour_audit', /^Home/, 'Mobile'], ['feat_seo_audit', /^Services/, 'Desktop']]) {
      const page = await editor();
      await page.getByRole('button', { name: row }).first().click();
      await page.getByRole('button', { name: 'Page Audit', exact: true }).click();
      await page.getByRole('button', { name: mode, exact: true }).click();
      await page.getByRole('button', { name: 'Run Lighthouse audit' }).click();
      // Done when the run button is back (it reads "Running…" meanwhile).
      await page.getByRole('button', { name: /Run Lighthouse audit|Run again|Re-run/ }).waitFor({ timeout: 240_000 });
      await page.waitForTimeout(1500);
      await park(page);
      // The audit column, from the search preview down to the first recommendations, centred on it.
      await shot(page, slot, { around: [page.getByText('SEO preview', { exact: true }), page.getByRole('button', { name: /Run Lighthouse audit|Run again|Re-run/ }), page.getByText(/recommendations/i).first()], pad: 60 });
      await page.context().close();
    }
  },

  // The code view: retype the eyebrow and tint the headline with a Tailwind class; the page follows.
  async feat_editor_code() {
    const page = await editor(VIDEO);
    await openCode(page);
    await glide(page, { x: 1100, y: 760 }, 10);
    const stop = await record(page, 'feat_editor_code');
    await page.waitForTimeout(1200);
    await glide(page, page.locator('.cm-scroller'), 700);
    await page.waitForTimeout(400);
    await selectInCode(page, 'Boutique web studio · San Francisco');
    // In on each edit (the two are close, so OpenScreen pans from one to the other)…
    let zoom = await zoomOn(await codeBox(page, 'Boutique web studio · San Francisco'), 4);
    await page.waitForTimeout(900);
    await typeSlowly(page, 'Now booking autumn projects', 55);
    await page.waitForTimeout(500);
    zoom();
    await selectInCode(page, 'tracking-tight sm:text-6xl');
    await page.evaluate(() => {
      const el = document.querySelector('.cm-content');
      const view = el?.cmView?.view ?? el?.cmTile?.view;
      const doc = view.state.doc.toString();
      const at = doc.indexOf('tracking-tight sm:text-6xl') + 'tracking-tight'.length;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
    });
    zoom = await zoomOn(await codeBox(page, 'tracking-tight sm:text-6xl'), 4);
    await page.waitForTimeout(700);
    await typeSlowly(page, ' text-amber-200', 70);
    await page.waitForTimeout(600);
    zoom();
    // …then out, into the preview, and in on the hero it changed.
    await glide(page, { x: 1494, y: 700 }, 700);
    await page.waitForTimeout(150);
    await glide(page, { x: 1180, y: 880 }, 700);
    await page.waitForTimeout(700);
    zoom = await zoomOn(page.frameLocator('iframe[title="Preview"]').locator('h1').first(), 2);
    await page.waitForTimeout(2600);
    zoom();
    await page.waitForTimeout(800);
    await stop({ hold: 300 });
    await page.context().close();
  },

  // A developer's loop: one {{#each}} over the team dataset, and the page shows a card per person.
  async way_developer() {
    const page = await editor(VIDEO);
    await openCode(page, /^FAQ/);
    await glide(page, { x: 1100, y: 760 }, 10);
    const stop = await record(page, 'way_developer');
    await page.waitForTimeout(1000);
    await glide(page, page.locator('.cm-scroller'), 700);
    await page.evaluate(() => {
      const el = document.querySelector('.cm-content');
      const view = el?.cmView?.view ?? el?.cmTile?.view;
      view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
      view.focus();
    });
    // In on the top of the strip, where the loop is written: nine lines, from the gutter.
    const strip = await page.locator('.cm-scroller').boundingBox();
    const zoom = await zoomOn({ x: strip.x, y: strip.y, width: 760, height: Math.min(strip.height, 260) }, 3);
    await page.waitForTimeout(800);
    const chunks = [
      '<section class="mx-auto grid max-w-6xl gap-6 px-6 pt-16 sm:grid-cols-4">\n',
      '  {{#each dataset.team}}\n',
      '  <div class="rounded-2xl border border-base-300 p-6 text-center">\n',
      '    {{sw-image photo alt=name class="mx-auto h-24 w-24 rounded-full object-cover"}}\n',
      '    <h3 class="mt-4 font-bold">{{name}}</h3>\n',
      '    <p class="text-sm opacity-60">{{role}}</p>\n',
      '  </div>\n',
      '  {{/each}}\n',
      '</section>\n',
    ];
    for (const c of chunks) {
      await page.keyboard.insertText(c);
      await page.waitForTimeout(420);
    }
    await page.waitForTimeout(700);
    zoom();
    await glide(page, { x: 1494, y: 700 }, 700);
    await page.waitForTimeout(150);
    await glide(page, { x: 1150, y: 860 }, 700);
    await page.waitForTimeout(700);
    // The cards the loop made, one per person.
    const cards = await zoomOn(page.frameLocator('iframe[title="Preview"]').locator('section').first(), 1);
    await page.waitForTimeout(2600);
    cards();
    await page.waitForTimeout(600);
    await stop({ hold: 300 });
    await page.context().close();
  },

  // A client edits in place: hover the heading, click, retype it, save.
  async way_client() {
    const page = await editor(VIDEO);
    await page.getByRole('button', { name: /^About/ }).first().click();
    await page.getByRole('button', { name: 'Content Editor', exact: true }).click();
    const preview = page.frameLocator('iframe[title="Preview"]');
    const heading = preview.locator('[data-sw-translate="about.headline"]');
    await heading.waitFor();
    await page.waitForTimeout(2000);
    await glide(page, { x: 1200, y: 800 }, 10);
    const stop = await record(page, 'way_client');
    await page.waitForTimeout(1000);
    await glide(page, heading, 900);
    await page.waitForTimeout(800);
    await tap(page, heading, { ms: 200 });
    const typing = await zoomOn(heading, 2);
    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(300);
    await typeSlowly(page, 'Five people. Every one senior.', 65);
    await page.waitForTimeout(700);
    typing();
    await tap(page, page.getByRole('button', { name: 'Save', exact: true }), { ms: 800 });
    await page.waitForTimeout(2200);
    await stop({ hold: 300 });
    await page.context().close();
  },

  // A client in the content view: the heading's outline and name badge, retype it; then swap the photo from the media
  // library. (Serves doc_client_editing and doc_inline_editing.)
  async doc_client_editing() {
    const page = await editor(VIDEO);
    await page.waitForTimeout(1200);
    await page.getByRole('button', { name: 'Case study: Alpine Outfitters /case-study/' }).click();
    await page.getByRole('dialog', { name: /Case study/ }).waitFor();
    await page.getByRole('button', { name: 'Content Editor', exact: true }).click();
    const preview = page.frameLocator('iframe[title="Preview"]');
    const heading = preview.locator('[data-sw-text="cs_title"]');
    const image = preview.locator('[data-sw-src="cs_image"]');
    await heading.waitFor();
    await page.waitForTimeout(2500);
    await glide(page, { x: 1300, y: 900 }, 10);
    const stop = await record(page, 'doc_client_editing');
    await page.waitForTimeout(900);
    await glide(page, heading, 900);
    await page.waitForTimeout(900);
    await tap(page, heading, { ms: 200 });
    const typing = await zoomOn(heading, 2);
    await page.keyboard.press('ControlOrMeta+a');
    await page.waitForTimeout(250);
    await typeSlowly(page, 'Alpine Outfitters, live in six weeks', 55);
    await page.waitForTimeout(600);
    typing();
    await tap(page, image, { ms: 800 });
    const picker = page.getByRole('dialog', { name: 'Replace image' });
    await picker.waitFor();
    await page.waitForTimeout(700);
    await tap(page, picker.getByRole('button', { name: /^Projects \d/ }), { ms: 700 });
    await page.waitForTimeout(900);
    await tap(page, picker.locator('figure button:visible, button:has(img):visible').nth(3), { ms: 700 });
    await page.waitForTimeout(2600);
    await stop({ hold: 300 });
    await page.context().close();
  },

  // Templating: a card is a dataset entry. Click it, change the role, save, and the card shows it.
  async feat_templating_click() {
    const page = await editor(VIDEO);
    await page.waitForTimeout(1200);
    await page.getByRole('button', { name: 'Case study: Alpine Outfitters /case-study/' }).click();
    await page.getByRole('dialog', { name: /Case study/ }).waitFor();
    await page.getByRole('button', { name: 'Content Editor', exact: true }).click();
    const preview = page.frameLocator('iframe[title="Preview"]');
    await preview.locator('[data-sw-text="cs_title"]').waitFor();
    const card = preview.locator('[data-sw-entry]').nth(1);
    await card.waitFor({ state: 'attached', timeout: 60_000 });
    // Scroll the preview so the team row sits in the middle of it.
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(2000);
    await glide(page, { x: 1300, y: 900 }, 10);
    const stop = await record(page, 'feat_templating_click');
    await page.waitForTimeout(900);
    await glide(page, card, 900);
    await page.waitForTimeout(700);
    await tap(page, card, { ms: 200 });
    const dialog = page.getByRole('dialog', { name: /^Edit / }).last();
    await dialog.waitFor();
    await page.waitForTimeout(700);
    const role = dialog.locator('input:visible').nth(1);
    await tap(page, role, { ms: 700 });
    await page.keyboard.press('ControlOrMeta+a');
    await typeSlowly(page, 'Head of UX', 70);
    await page.waitForTimeout(500);
    await tap(page, dialog.getByRole('button', { name: /^Save/ }).first(), { ms: 700 });
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await glide(page, card, 700);
    await page.waitForTimeout(2600);
    await stop({ hold: 300 });
    await page.context().close();
  },

  // The SVG animation studio: an example plays, an element is picked to show its animation, and it plays again.
  async feat_components_studio() {
    const page = await editor({ ...VIDEO, reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: /System Library/i }).first().click();
    await page.getByRole('button', { name: /^SVG animation studio/ }).click();
    await page.getByRole('button', { name: 'View Orbit mark in the studio' }).click();
    const play = page.getByRole('button', { name: /Play/ }).first();
    await play.waitFor();
    await page.waitForTimeout(1500);
    await glide(page, { x: 1100, y: 760 }, 10);
    const stop = await record(page, 'feat_components_studio');
    await page.waitForTimeout(700);
    await tap(page, play, { ms: 800 });
    await page.waitForTimeout(3800);
    await tap(page, page.getByRole('button', { name: 'ellipse', exact: true }), { ms: 900 });
    await page.waitForTimeout(1600);
    await tap(page, play, { ms: 900 });
    // A gentle zoom on the drawing while it plays again; no zooms on the clicks, which would frame the controls instead.
    const canvas = await zoomOn({ x: 520, y: 260, width: 640, height: 520 }, 1);
    await page.waitForTimeout(3800);
    canvas();
    await stop({ hold: 300, clickZooms: false });
    await page.context().close();
  },

  // Add a language: search, pick French, and every page gains a French version that follows the English layout.
  // (It changes the slot, so it runs last; 21:9 at 1680×720.)
  async feat_languages_add() {
    const size = { width: 1680, height: 720 };
    // Start without French (a previous run added it).
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    const pid = projects.find((p) => p.slug === 'example').id;
    await a.delete(`/projects/${pid}/locales/fr`);
    const context = await signedIn(browser, ADMIN.email, ADMIN.password, { ...size, scale: 1.5, reducedMotion: 'reduce', ...VIDEO });
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: /Northwind Web Studio/ }).first().click();
    await page.getByRole('tab', { name: 'Website Settings' }).click();
    const tile = page.getByRole('button', { name: 'Open Languages' });
    await tile.waitFor();
    await tile.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await glide(page, { x: 1300, y: 600 }, 10);
    const stop = await record(page, 'feat_languages_add');
    await page.waitForTimeout(700);
    await tap(page, tile, { ms: 800 });
    const dialog = page.getByRole('dialog', { name: 'Languages' });
    await dialog.waitFor();
    await page.waitForTimeout(600);
    await tap(page, dialog.getByRole('button', { name: /Add language/ }), { ms: 700 });
    const add = page.getByRole('dialog', { name: 'Add a language' });
    await add.getByRole('searchbox').waitFor();
    await typeSlowly(page, 'Fren', 90);
    await page.waitForTimeout(500);
    await tap(page, add.getByRole('button', { name: 'French fr' }), { ms: 700 });
    await page.waitForTimeout(1200);
    // Picking it adds the language at once (its pages are created); the dialog stays open to show it.
    await page.waitForTimeout(1400);
    await tap(page, dialog.getByRole('button', { name: 'Close', exact: true }), { ms: 700 });
    await page.waitForTimeout(700);
    await tap(page, page.getByRole('tab', { name: 'Pages' }), { ms: 800 });
    await page.waitForTimeout(800);
    const fr = page.getByRole('tab', { name: 'fr', exact: true });
    await tap(page, fr, { ms: 700 });
    await page.waitForTimeout(3000);
    await stop({ hold: 300 });
    await context.close();
  },
});

// ── batch 2: the screens that need data (seed-batch2.mjs) ──────────────────────────────────────────────
/** The Statistics tab, on one of its views (Visits, Search rankings, Search performance). */
async function statistics(page, view = 'Visits') {
  await page.getByRole('tab', { name: 'Statistics' }).click();
  if (view !== 'Visits') await page.getByRole('tab', { name: view }).click();
  await page.waitForTimeout(2500);
}

/**
 * Search performance has no stored data: it asks Google live, and a capture slot has no Google account. The two
 * requests the view makes are answered here with a realistic 28 days, so the real view renders them.
 */
async function fakeSearchConsole(page) {
  const end = Date.now() - 2 * 86_400_000; // Search Console runs two days behind
  const daily = [];
  let clicks = 0, impressions = 0;
  for (let i = 27; i >= 0; i--) {
    const t = end - i * 86_400_000;
    const weekend = [0, 6].includes(new Date(t).getUTCDay());
    const im = Math.round((weekend ? 620 : 980) * (1 + (27 - i) * 0.011) * (0.9 + ((i * 37) % 20) / 100));
    const cl = Math.round(im * (0.041 + ((i * 13) % 9) / 1000));
    daily.push({ date: new Date(t).toISOString().slice(0, 10), clicks: cl, impressions: im });
    clicks += cl; impressions += im;
  }
  const row = (key, c, im, pos) => ({ key, clicks: c, impressions: im, ctr: c / im, position: pos });
  const view = {
    service: 'google',
    siteUrl: 'https://northwindstudio.com/',
    period: { days: 28, start: daily[0].date, end: daily.at(-1).date },
    totals: { clicks, impressions, ctr: clicks / impressions, position: 8.4 },
    previous: { clicks: Math.round(clicks * 0.78), impressions: Math.round(impressions * 0.83), ctr: (clicks * 0.78) / (impressions * 0.83), position: 10.1 },
    daily,
    queries: [
      row('web design studio san francisco', 212, 2410, 2.3), row('northwind web studio', 188, 402, 1.1), row('boutique web agency', 141, 3120, 4.6),
      row('static site vs wordpress speed', 126, 1890, 1.4), row('web design pricing', 94, 4020, 7.2), row('conversion focused web design', 61, 2210, 9.3),
      row('technical seo audit', 47, 3380, 14.8), row('website redesign cost', 29, 2960, 22.6),
    ],
    pages: [
      row('https://northwindstudio.com/', 402, 6120, 3.9), row('https://northwindstudio.com/blog/why-static-sites-win/', 233, 4410, 5.2),
      row('https://northwindstudio.com/services/pricing/', 167, 7240, 8.8), row('https://northwindstudio.com/services/web-design/', 96, 3510, 9.6),
      row('https://northwindstudio.com/about/', 74, 1460, 6.1), row('https://northwindstudio.com/services/seo/', 51, 3660, 13.9),
    ],
    fetchedAt: new Date().toISOString(),
  };
  await page.route('**/search-performance/available', (r) => r.fulfill({ json: { services: ['google'] } }));
  await page.route('**/search-performance?*', (r) => r.fulfill({ json: view }));
}

Object.assign(scenes, {
  // Statistics: the numbers and the month's chart; the home page's tile is the visitor map.
  async stats() {
    const page = await editor();
    await statistics(page);
    await park(page);
    const stats = page.getByRole('region', { name: 'Statistics' });
    await shot(page, 'feat_stats_dashboard', { around: [stats.getByRole('heading', { name: 'Statistics' }), page.getByRole('region', { name: 'Pageviews per day' })], pad: 20 });
    const countries = page.getByRole('region', { name: 'Countries' });
    const map = page.getByRole('region', { name: 'Map' });
    // A taller window, so the editor's floating rail buttons sit below the cut.
    await page.setViewportSize({ width: 1600, height: 1300 });
    await scrollTo(page, countries, 110);
    await park(page);
    // Countries over the map, cut to the tile's 4:3 from the top of the list down, centred on the map.
    const c = await countries.boundingBox();
    const m = await map.boundingBox();
    const height = m.y + m.height + 16 - (c.y - 16);
    const width = (height * 4) / 3;
    await shot(page, 'tile_stats', { clip: { x: Math.max(0, m.x + m.width / 2 - width / 2), y: c.y - 16, width, height } });
    await page.context().close();
  },

  // Search rankings: positions, change, best, the trend line and the ranking page, keyword by keyword.
  async rankings() {
    const page = await editor();
    await statistics(page, 'Search rankings');
    await park(page);
    const table = page.getByRole('table').first();
    await shot(page, 'doc_rankings', { around: [page.getByText(/checked weekly/).first(), table], pad: 20 });
    await shot(page, 'feat_rank_table', { around: [page.getByText(/checked weekly/).first(), table], pad: 16 });
    await page.context().close();
  },

  // Search performance (Google): clicks, impressions, the month's curve and the top searches.
  async search_performance() {
    const page = await editor({ before: fakeSearchConsole });
    await statistics(page, 'Search performance');
    await page.waitForTimeout(1500);
    await park(page);
    // The card from its header down, cut to the slot's 4:3: the totals, the month's curve, the top of the tables. (A taller
    // window keeps the editor's floating rail buttons below the cut.)
    await page.setViewportSize({ width: 1600, height: 1300 });
    await page.waitForTimeout(600);
    const r = await page.getByRole('region', { name: 'Search performance' }).boundingBox();
    await shot(page, 'feat_search_performance', { clip: { x: r.x - 12, y: r.y - 12, width: r.width + 24, height: ((r.width + 24) * 3) / 4 } });
    await page.context().close();
  },

  // The contact form's inbox, the newest enquiry opened.
  async forms_inbox() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Forms' }).click();
    await page.getByRole('button', { name: 'Show submissions' }).first().click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor();
    await page.waitForTimeout(800);
    await dialog.getByText('Priya Raman').first().click();
    await page.waitForTimeout(900);
    await park(page);
    await shot(page, 'feat_forms_inbox', { around: [dialog], pad: 16 });
    await shot(page, 'tile_forms', { around: [dialog.getByText('Priya Raman').first(), dialog.getByText(/patient portal/).first()], pad: 40 });
    await page.context().close();
  },

  // Orders: paid, pending and refunded, and where each one is in fulfilment.
  async orders() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Orders' }).click();
    await page.waitForTimeout(1800);
    await park(page);
    await shot(page, 'feat_shop_orders', { around: [page.getByText('Payments, fulfilment, refunds and receipts'), page.getByRole('table').first()], pad: 24 });
    await page.context().close();
  },

  // Bookings → Requests: a paid workshop waiting for an answer.
  async booking_requests() {
    const page = await editor();
    await page.getByRole('tab', { name: 'Bookings' }).click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: /^Requests/ }).or(page.getByRole('tab', { name: /^Requests/ })).first().click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: /Strategy workshop .*Grace Kim/ }).click();
    await page.waitForTimeout(1000);
    await park(page);
    await shot(page, 'feat_booking_requests', { around: [page.getByRole('region', { name: 'Bookings' })], pad: 12 });
    await page.context().close();
  },
});

// ── batch 2: deploy targets (seed-batch2.mjs targets; the SFTP server from sftp-up.sh) ─────────────────────
/** Deploy → Manage Deploy Targets; returns the dialog. */
async function deployTargets(page) {
  await page.getByRole('button', { name: 'Choose a deploy target' }).click();
  await page.getByRole('menuitem', { name: /Manage Deploy Targets/ }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByText('Your deploy targets', { exact: false }).first().waitFor();
  await page.waitForTimeout(700);
  return dialog;
}

Object.assign(scenes, {
  // The targets a site goes to, the git one a demo copy; then that target's form; then a new SFTP target, tested.
  async deploy_targets() {
    const page = await editor();
    const dialog = await deployTargets(page);
    await park(page);
    await shot(page, 'feat_publish_targets', { around: [dialog], pad: 20 });
    await dialog.getByRole('button', { name: 'Edit GitHub Pages demo' }).click();
    await dialog.getByRole('checkbox', { name: 'Demo copy' }).waitFor();
    await dialog.getByRole('checkbox', { name: 'Demo copy' }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(700);
    await park(page);
    await shot(page, 'doc_demo_toggle', { around: [dialog], pad: 16 });
    await dialog.getByRole('button', { name: 'Cancel' }).or(dialog.getByRole('button', { name: /Back/ })).first().click();
    await page.waitForTimeout(500);
    await dialog.getByRole('button', { name: /SSH \/ SFTP Upload/ }).click();
    await dialog.getByRole('textbox', { name: 'Host', exact: true }).waitFor();
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Staging server');
    await dialog.getByRole('textbox', { name: 'Host', exact: true }).fill('files.northwindstudio.com');
    await dialog.getByRole('textbox', { name: 'User', exact: true }).fill('northwind');
    await dialog.getByRole('textbox', { name: 'Password', exact: true }).fill(process.env.SFTP_PASSWORD ?? '');
    await dialog.getByRole('textbox', { name: 'Remote directory', exact: true }).fill('/upload/northwind/staging');
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await page.waitForTimeout(6000);
    await dialog.getByRole('button', { name: 'Test connection' }).scrollIntoViewIfNeeded();
    await park(page);
    await shot(page, 'doc_deploy_wizard', { around: [dialog], pad: 16 });
    await page.context().close();
  },

  // Local Hosting → Custom domains: the primary and `www` verified, a third waiting for its TXT record. (Run with the
  // `domains` fixtures in place, and remove them afterwards: a verified primary redirects the slot's own site address.)
  async domains() {
    const page = await editor();
    const dialog = await deployTargets(page);
    // A taller window: the whole list and the pending domain's DNS record fit above the editor's floating rail buttons.
    await page.setViewportSize({ width: 1600, height: 1300 });
    await dialog.getByRole('button', { name: 'Edit Local Hosting' }).click();
    const heading = dialog.getByRole('heading', { name: 'Custom domains' });
    await heading.waitFor();
    await heading.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await park(page);
    const list = heading.locator('xpath=following::ul[1]');
    await shot(page, 'doc_custom_domains', { around: [heading, list], pad: 20 });
    await shot(page, 'feat_hosting_domains', { around: [heading, dialog.getByRole('button', { name: 'Verify without DNS' })], pad: 24 });
    await page.context().close();
  },

  // A deploy to the studio's SFTP server, file by file. (The first deploy to a fresh server, so it sends everything.)
  async feat_publish_progress() {
    const page = await editor(VIDEO);
    const dialog = await deployTargets(page);
    await glide(page, { x: 1100, y: 760 }, 10);
    const stop = await record(page, 'feat_publish_progress');
    await page.waitForTimeout(900);
    await tap(page, dialog.getByRole('button', { name: 'Deploy to Studio server' }), { ms: 800 });
    const modal = page.getByRole('dialog', { name: 'Deploy to Studio server' });
    await modal.waitFor();
    await page.waitForTimeout(600);
    const zoom = await zoomOn(modal, 4);
    await page.waitForTimeout(1800);
    // The middle of the upload, quicker; it slows back down for the last files and the summary.
    const fast = fastForward(4);
    await modal.getByText(/Deployed \d+/).waitFor({ timeout: 300_000 });
    fast();
    await page.waitForTimeout(2600);
    zoom();
    await page.waitForTimeout(800);
    await stop({ hold: 300, clickZooms: false });
    await page.context().close();
  },
});

Object.assign(scenes, {
  // Page Audit on a page with oversized images (seed-batch2.mjs audit): the audit's own list of images served larger
  // than they are shown, which Lighthouse does not report.
  async media_audit() {
    const page = await editor();
    await page.getByRole('button', { name: /^Press kit/ }).first().click();
    await page.getByRole('button', { name: 'Page Audit', exact: true }).click();
    await page.getByRole('button', { name: 'Desktop', exact: true }).click();
    await page.getByRole('button', { name: 'Run Lighthouse audit' }).click();
    await page.getByRole('button', { name: /Run Lighthouse audit|Run again|Re-run/ }).waitFor({ timeout: 240_000 });
    await page.waitForTimeout(1500);
    const heading = page.getByRole('heading', { name: 'Image sizing' });
    await heading.scrollIntoViewIfNeeded();
    await page.mouse.move(800, 500);
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(800);
    await park(page);
    await shot(page, 'feat_media_audit', { around: [heading, page.getByText(/A background cannot use a srcset/)], pad: 28 });
    await page.context().close();
  },
});

// ── batch 3: the published Northwind site, as a first-time visitor sees it ──────────────────────────────
/** A first visit to a page of the slot's published Northwind site (no consent stored yet). */
async function visit(path, opts = {}) {
  const context = await browser.newContext({ viewport: { width: opts.width ?? 1600, height: opts.height ?? 1000 }, deviceScaleFactor: opts.scale ?? 1.5, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  ! page error: ${e.message}`));
  await page.goto(`http://example.${SITES_DOMAIN}:${new URL(BASE).port}${path}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  return page;
}

Object.assign(scenes, {
  // The consent bar over a page whose YouTube embed it holds back; then its per-category preferences.
  async consent() {
    const page = await visit('/components/consent/');
    const embed = page.getByRole('button', { name: 'Allow once' });
    const bar = page.getByRole('button', { name: 'Accept all' });
    await shot(page, 'doc_consent_banner', { around: [page.getByRole('heading', { name: 'Consent manager', level: 1 }), embed, bar], pad: 40 });
    await page.getByRole('button', { name: 'Customize' }).click();
    await page.getByText('Strictly necessary').waitFor();
    await page.waitForTimeout(800);
    await shot(page, 'feat_consent_banner', { around: [page.getByText('We value your privacy'), page.getByRole('button', { name: 'Save preferences' }), page.getByRole('heading', { name: 'A gated YouTube embed' })], pad: 32 });
    await page.context().close();
  },
});

// ── batch 3: the DEMO COPY (seed-batch2.mjs demo, served by demo-serve.sh) ──────────────────────────────
const DEMO = process.env.DEMO_BASE ?? 'https://127.0.0.1:8765';

/** A page of the demo copy, consent already answered (a returning visitor), ready to film. */
async function demoPage(path) {
  // The local copy's certificate is a throwaway self-signed one (demo-serve.sh).
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  ! page error: ${e.message}`));
  // CAPTURE_OVERRIDE_CART=<dir with cart.js + cart.css>: films a cart fix that is merged but not yet in the slot's
  // release (the runtime and its rules as the next release ships them; see PR #1316).
  const override = process.env.CAPTURE_OVERRIDE_CART;
  if (override) await page.route('**/_assets/_sw/cart.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(`${override}/cart.js`, 'utf8') }));
  await page.goto(`${DEMO}${path}`, { waitUntil: 'networkidle' });
  if (override) await page.addStyleTag({ content: readFileSync(`${override}/cart.css`, 'utf8') });
  await page.getByRole('button', { name: 'Accept all' }).click({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(1200);
  return page;
}

Object.assign(scenes, {
  // A visitor books a discovery call: a day, a time, their name and email, booked. (A demo copy answers in the page.)
  async feat_booking_widget() {
    const page = await demoPage('/book/');
    const widget = page.locator('[data-sw-booking]').first();
    await widget.waitFor();
    await glide(page, { x: 1150, y: 820 }, 10);
    const stop = await record(page, 'feat_booking_widget');
    await page.waitForTimeout(900);
    const zoom = await zoomOn(widget, 2);
    await page.waitForTimeout(500);
    await tap(page, page.getByRole('button', { name: /^Tue, / }), { ms: 800, after: 700 });
    await tap(page, page.getByRole('button', { name: /^Tue, .*, 10:30 AM/ }), { ms: 800, after: 800 });
    await tap(page, page.getByRole('textbox', { name: 'Name' }), { ms: 600, after: 200 });
    await typeSlowly(page, 'Maya Chen', 70);
    await tap(page, page.getByRole('textbox', { name: 'Email' }), { ms: 500, after: 200 });
    await typeSlowly(page, 'maya@brightloop.io', 55);
    await page.waitForTimeout(400);
    await tap(page, page.getByRole('button', { name: 'Book', exact: true }), { ms: 700, after: 400 });
    await page.getByText('You are booked').waitFor();
    await page.waitForTimeout(2400);
    zoom();
    await page.waitForTimeout(700);
    await stop({ hold: 300, clickZooms: false });
    await page.context().close();
  },
});

Object.assign(scenes, {
  // The shop on a demo copy: two products into the cart, the buyer's details, the order confirmed, paid (in the page).
  async feat_shop_checkout() {
    const page = await demoPage('/shop/');
    await glide(page, { x: 800, y: 900 }, 10);
    const stop = await record(page, 'feat_shop_checkout');
    await page.waitForTimeout(800);
    await tap(page, page.getByRole('button', { name: 'Add to cart' }).nth(0), { ms: 800, after: 900 });
    await tap(page, page.getByRole('button', { name: 'Close' }).last(), { ms: 600, after: 500 });
    await tap(page, page.getByRole('button', { name: 'Add to cart' }).nth(2), { ms: 800, after: 700 });
    if (!(await page.getByRole('textbox', { name: /Your name/ }).isVisible())) await tap(page, page.getByRole('button', { name: /Shopping Cart/ }), { ms: 700, after: 800 });
    // In on the drawer's lower half, where the buyer's details, the checkout button and the review are.
    const d = await page.getByRole('dialog', { name: 'Your cart' }).boundingBox();
    const zoom = await zoomOn({ x: d.x, y: d.y + d.height * 0.45, width: d.width, height: d.height * 0.55 }, 3);
    await tap(page, page.getByRole('textbox', { name: /Your name/ }), { ms: 600, after: 150 });
    await typeSlowly(page, 'Jordan Lee', 60);
    await tap(page, page.getByRole('textbox', { name: /Email/ }), { ms: 400, after: 150 });
    await typeSlowly(page, 'jordan@fastmail.com', 45);
    await tap(page, page.getByRole('textbox', { name: /Delivery address/ }), { ms: 400, after: 150 });
    await typeSlowly(page, '2140 Folsom St, San Francisco', 40);
    await tap(page, page.getByRole('button', { name: 'Pay with card' }), { ms: 600, after: 1200 });
    await tap(page, page.locator('[data-sw-part="review-pay"]'), { ms: 700, after: 300 });
    zoom();
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(2600);
    await stop({ hold: 300, clickZooms: false });
    await page.context().close();
  },
});

// ── the home page's hero: a walkthrough of the whole product, from signing in to the File Manager ─────────
Object.assign(scenes, {
  async hero_walkthrough() {
    // The take really edits the case study and a team entry: keep them as they are and put them back afterwards, so
    // the scene can run again.
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    const pid = projects.find((p) => p.slug === 'example').id;
    const savedPage = (await ok(a.get(`/projects/${pid}/content/page/case-study`), 'page')).item;
    const savedTeam = (await ok(a.get(`/projects/${pid}/content/entry?dataset=team`), 'team')).items ?? [];
    try {
      await heroTake();
    } finally {
      await ok(a.put(`/projects/${pid}/content/page/case-study`, { data: savedPage }), 'restore page');
      for (const e of savedTeam) await ok(a.put(`/projects/${pid}/content/entry/${encodeURIComponent(e.id)}`, { data: e }), `restore ${e.id}`);
    }
  },
});

async function heroTake() {
  {
    const context = await browser.newContext({ baseURL: BASE, ...EDITOR_SIZE, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
    await context.addInitScript(() => { try { localStorage.setItem('sw:render', 'software'); } catch {} });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log(`  ! page error: ${e.message}`));
    const beat = (ms = 500) => page.waitForTimeout(ms);
    await page.goto('/');
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
    await signIn.waitFor();
    await beat(1500);
    await glide(page, { x: 800, y: 760 }, 10);
    const stop = await record(page, 'hero_product');
    await beat(700);

    // Sign in.
    const card = page.locator('form').filter({ has: signIn }).first();
    let zoom = await zoomOn(card, 2);
    await tap(page, page.getByLabel(/email/i).first(), { ms: 600, after: 150 });
    await typeSlowly(page, ADMIN.email, 28);
    await tap(page, page.getByLabel(/password/i).first(), { ms: 350, after: 150 });
    await typeSlowly(page, ADMIN.password, 35);
    await tap(page, signIn, { ms: 400, after: 300 });
    zoom();

    // Pick the project.
    const project = page.getByRole('button', { name: /Northwind Web Studio/ }).first();
    await project.waitFor();
    await beat(700);
    await tap(page, project, { ms: 700, after: 600 });

    // A page: the content view — a heading, an image, a dataset entry.
    await page.getByRole('button', { name: 'Case study: Alpine Outfitters /case-study/' }).waitFor();
    await beat(500);
    await tap(page, page.getByRole('button', { name: 'Case study: Alpine Outfitters /case-study/' }), { ms: 700, after: 400 });
    await tap(page, page.getByRole('button', { name: 'Content Editor', exact: true }), { ms: 600, after: 300 });
    const preview = page.frameLocator('iframe[title="Preview"]');
    const heading = preview.locator('[data-sw-text="cs_title"]');
    await heading.waitFor();
    await beat(1200);
    await tap(page, heading, { ms: 700, after: 200 });
    zoom = await zoomOn(heading, 2);
    await page.keyboard.press('ControlOrMeta+a');
    await typeSlowly(page, 'Alpine Outfitters, live in six weeks', 40);
    await beat(500);
    zoom();
    await tap(page, preview.locator('[data-sw-src="cs_image"]'), { ms: 700, after: 300 });
    const picker = page.getByRole('dialog', { name: 'Replace image' });
    await picker.waitFor();
    zoom = await zoomOn(picker, 1);
    await beat(500);
    await tap(page, picker.getByRole('button', { name: /^Projects \d/ }), { ms: 600, after: 700 });
    await tap(page, picker.locator('figure button:visible, button:has(img):visible').nth(3), { ms: 600, after: 900 });
    zoom();
    const card2 = preview.locator('[data-sw-entry]').nth(1);
    await card2.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await beat(1000);
    await tap(page, card2, { ms: 700, after: 400 });
    const entry = page.getByRole('dialog', { name: /^Edit / }).last();
    await entry.waitFor();
    zoom = await zoomOn(entry, 2);
    await beat(400);
    await tap(page, entry.locator('input:visible').nth(1), { ms: 600, after: 150 });
    await page.keyboard.press('ControlOrMeta+a');
    await typeSlowly(page, 'Head of UX', 45);
    await tap(page, entry.getByRole('button', { name: /^Save/ }).first(), { ms: 600, after: 500 });
    await page.keyboard.press('Escape');
    zoom();
    await beat(700);
    await tap(page, page.getByRole('button', { name: 'Save', exact: true }), { ms: 700, after: 700 });

    // The code view: change a heading in the source, the preview follows.
    await tap(page, page.getByRole('button', { name: 'Code Editor', exact: true }), { ms: 700, after: 300 });
    await page.locator('.cm-content').waitFor();
    await beat(1000);
    await glide(page, page.locator('.cm-scroller'), 500);
    await selectInCode(page, 'The team on this project');
    zoom = await zoomOn(await codeBox(page, 'The team on this project'), 3);
    await beat(600);
    await typeSlowly(page, 'Who built it', 55);
    await beat(600);
    zoom();
    await tap(page, page.getByRole('button', { name: 'Save', exact: true }), { ms: 700, after: 500 });

    // The audit: Lighthouse against a deploy-equivalent build (sped up), then its scores.
    await tap(page, page.getByRole('button', { name: 'Page Audit', exact: true }), { ms: 700, after: 400 });
    await tap(page, page.getByRole('button', { name: 'Desktop', exact: true }), { ms: 500, after: 200 });
    await tap(page, page.getByRole('button', { name: 'Run Lighthouse audit' }), { ms: 500, after: 600 });
    let fast = fastForward(12);
    await page.getByRole('button', { name: /Run Lighthouse audit|Run again|Re-run/ }).waitFor({ timeout: 240_000 });
    fast();
    await beat(600);
    zoom = await zoomOn(page.getByText('Performance', { exact: true }).first().locator('xpath=ancestor::*[4]'), 2);
    await beat(2200);
    zoom();
    await page.mouse.move(800, 600);
    await page.mouse.wheel(0, 380);
    await beat(1200);
    await tap(page, page.getByRole('button', { name: 'Close', exact: true }).first(), { ms: 700, after: 700 });

    // Deploy: the studio's SFTP server, file by file (the waits sped up).
    await tap(page, page.getByRole('button', { name: 'Choose a deploy target' }), { ms: 700, after: 500 });
    await tap(page, page.getByRole('menuitem', { name: /Studio server/ }), { ms: 600, after: 300 });
    const modal = page.getByRole('dialog', { name: 'Deploy to Studio server' });
    await modal.waitFor();
    zoom = await zoomOn(modal, 3);
    await beat(800);
    fast = fastForward(5);
    await modal.getByText(/Deployed \d+/).waitFor({ timeout: 300_000 });
    fast();
    await beat(1500);
    zoom();
    await tap(page, modal.getByRole('button', { name: /^Close$/ }).last(), { ms: 600, after: 600 });

    // The project's settings: Corporate Identity, then Website Settings.
    await tap(page, page.getByRole('tab', { name: 'Corporate Identity' }), { ms: 700, after: 900 });
    await page.mouse.wheel(0, 700);
    await beat(1300);
    await tap(page, page.getByRole('tab', { name: 'Website Settings' }), { ms: 700, after: 900 });
    await page.mouse.wheel(0, 900);
    await beat(900);
    await page.mouse.wheel(0, 900);
    await beat(1100);

    // Forms: the inbox, an enquiry opened.
    await tap(page, page.getByRole('tab', { name: 'Forms' }), { ms: 700, after: 600 });
    await tap(page, page.getByRole('button', { name: 'Show submissions' }).first(), { ms: 600, after: 600 });
    const inbox = page.getByRole('dialog').last();
    await inbox.waitFor();
    zoom = await zoomOn(inbox, 1);
    await tap(page, inbox.getByText('Priya Raman').first(), { ms: 600, after: 1500 });
    zoom();
    await page.keyboard.press('Escape');
    await beat(500);

    // Statistics: the month, then the map.
    await tap(page, page.getByRole('tab', { name: 'Statistics' }), { ms: 700, after: 1600 });
    await page.mouse.move(800, 600);
    await page.mouse.wheel(0, 760);
    await beat(1400);

    // The rails: the System Library, the Datasets, the File Manager.
    await tap(page, page.getByRole('button', { name: /System Library/i }).first(), { ms: 700, after: 1400 });
    await page.keyboard.press('Escape');
    await beat(400);
    await tap(page, page.getByRole('button', { name: 'Open Datasets' }), { ms: 700, after: 600 });
    await tap(page, page.getByRole('button', { name: /^Team \/team$/ }), { ms: 600, after: 1300 });
    await page.keyboard.press('Escape');
    await beat(400);
    await tap(page, page.getByRole('button', { name: 'Open File Manager' }), { ms: 700, after: 600 });
    await tap(page, page.getByRole('button', { name: 'grid view' }), { ms: 500, after: 300 });
    await tap(page, page.getByRole('button', { name: /^Projects \d/ }), { ms: 600, after: 1800 });
    await stop({ hold: 400, clickZooms: false, fps: 30, crf: 27 });
    await context.close();
  }
}

// ── the on-page AI Assistant (the slot's platform AI provider) ───────────────────────────────────────────
Object.assign(scenes, {
  // In the whole-site preview: grant the assistant read and edit (not delete, not publish), ask for a section, and
  // watch it appear. A real model answers; the page is put back as it was afterwards.
  async feat_agents_assistant() {
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    const pid = projects.find((p) => p.slug === 'example').id;
    const savedPage = (await ok(a.get(`/projects/${pid}/content/page/case-study`), 'page')).item;
    // The take starts from the consent step: forget this user's earlier grant on the project (there is no API for that;
    // a capture slot only, in its own container).
    const forget = spawnSync('docker', ['exec', '-i', `sitewright-api-${new URL(BASE).port}`, 'node', '-e',
      "const { createClient } = require('/app/node_modules/@libsql/client'); let i=''; process.stdin.on('data',(d)=>i+=d).on('end',async()=>{ const [p,e]=JSON.parse(i); const c=createClient({url:'file:/app/data/sitewright.db'}); await c.execute({sql:'DELETE FROM agent_grants WHERE project_id = ? AND user_id = (SELECT id FROM users WHERE email = ?)',args:[p,e]}); });"],
      { input: JSON.stringify([pid, ADMIN.email]), encoding: 'utf8' });
    if (forget.status !== 0) throw new Error(`forget the grant: ${forget.stderr}`);
    try {
      const context = await signedIn(browser, ADMIN.email, ADMIN.password, { ...EDITOR, scale: 1.5, reducedMotion: 'reduce', ...VIDEO });
      const page = await context.newPage();
      page.on('pageerror', (e) => console.log(`  ! page error: ${e.message}`));
      await page.goto(`/?preview=${pid}/case-study`);
      const pill = page.getByRole('button', { name: /Open the AI assistant/ });
      await pill.waitFor();
      await page.waitForTimeout(2500);
      await glide(page, { x: 700, y: 760 }, 10);
      const stop = await record(page, 'feat_agents_assistant');
      await page.waitForTimeout(800);
      await tap(page, pill, { ms: 800, after: 900 });
      const approve = page.getByRole('button', { name: 'Approve & start' });
      await approve.waitFor();
      let zoom = await zoomOn({ x: 1190, y: 70, width: 410, height: 400 }, 3);
      await page.waitForTimeout(600);
      // Read and edit only: nothing deleted, nothing published.
      await tap(page, page.getByRole('switch', { name: /Delete content/ }).or(page.getByRole('checkbox', { name: /Delete content/ })).first(), { ms: 600, after: 300 });
      await tap(page, page.getByRole('switch', { name: /Publish/ }).or(page.getByRole('checkbox', { name: /Publish/ })).first(), { ms: 500, after: 400 });
      await tap(page, approve, { ms: 600, after: 900 });
      zoom();
      const box = page.getByRole('textbox', { name: 'Message the assistant' });
      await box.waitFor();
      const b = await box.boundingBox();
      zoom = await zoomOn({ x: b.x - 20, y: b.y - 260, width: b.width + 40, height: 320 }, 3);
      await tap(page, box, { ms: 700, after: 200 });
      await typeSlowly(page, 'On the case study page, add a testimonial from Alpine Outfitters below the team: a large quote from their founder, with her name and role.', 22);
      await page.waitForTimeout(400);
      await tap(page, page.getByRole('button', { name: 'Send' }), { ms: 500, after: 600 });
      zoom();
      // The model reads the page and writes the section; the preview reloads itself when it lands. (Sped up, in on the
      // drawer, where its steps are listed.)
      zoom = await zoomOn({ x: 1190, y: 70, width: 410, height: 860 }, 2);
      const fast = fastForward(6);
      const t0 = Date.now();
      for (;;) {
        const now = (await ok(a.get(`/projects/${pid}/content/page/case-study`), 'page')).item;
        if (now.source !== savedPage.source) break;
        if (Date.now() - t0 > 300_000) throw new Error('the assistant changed nothing in 5 minutes');
        await page.waitForTimeout(1500);
      }
      await page.getByRole('button', { name: 'Close the AI assistant' }).waitFor({ timeout: 300_000 });
      await page.waitForTimeout(2500);
      fast();
      zoom();
      await page.waitForTimeout(600);
      // The drawer closes, and the new section is in view across the whole page.
      await tap(page, page.getByRole('button', { name: 'Close the AI assistant' }), { ms: 700, after: 900 });
      const site = page.frameLocator('iframe[title="Site preview"]');
      const quote = site.locator('blockquote, figure:has(blockquote), section:has(blockquote)').last();
      if (await quote.count()) await quote.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      else await site.locator('section').last().evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1200);
      zoom = await zoomOn({ x: 200, y: 250, width: 1200, height: 500 }, 1);
      await page.waitForTimeout(3500);
      zoom();
      await page.waitForTimeout(800);
      await stop({ hold: 300, clickZooms: false });
      await context.close();
    } finally {
      await ok(a.put(`/projects/${pid}/content/page/case-study`, { data: savedPage }), 'restore page');
    }
  },
});

// ── batch 3: an agent at work ───────────────────────────────────────────────────────────────────────
// The calls are REAL MCP calls to the slot (tools/call over /mcp, with a project token made for the take and revoked
// after it); the terminal beside the editor shows them as an agent's session would, and the editor's preview follows
// each write live, as it does for any change made elsewhere.
const AUTUMN = [
  `<section class="mx-auto max-w-3xl px-6 pt-16 pb-10 text-center">
  <span class="text-sm font-semibold uppercase tracking-[0.18em] text-primary">New season</span>
  <h1 class="mt-4 text-4xl font-bold tracking-tight sm:text-5xl">The autumn collection</h1>
  <p class="mt-5 text-lg leading-relaxed opacity-70">Heavier fabrics, warmer colours, the same studio mark. In the shop from October.</p>
</section>`,
  `
<section class="mx-auto max-w-5xl px-6 pb-12">
  <h2 class="text-2xl font-bold">Made for the cold months</h2>
  <div class="mt-6 grid gap-4 sm:grid-cols-3">
    <div class="rounded-2xl border border-base-300 p-5"><h3 class="font-bold">Heavyweight cotton</h3><p class="mt-2 text-sm opacity-70">400 gsm, garment-dyed, made to last a decade.</p></div>
    <div class="rounded-2xl border border-base-300 p-5"><h3 class="font-bold">Rust and moss</h3><p class="mt-2 text-sm opacity-70">Two new colours, taken from the studio walls.</p></div>
    <div class="rounded-2xl border border-base-300 p-5"><h3 class="font-bold">Made to order</h3><p class="mt-2 text-sm opacity-70">Printed when you buy it, so nothing goes to waste.</p></div>
  </div>
</section>`,
  `
<section class="mx-auto max-w-5xl px-6 pb-20">
  <div class="rounded-3xl bg-primary p-8 text-center text-primary-content">
    <h2 class="text-2xl font-bold">Be first in line</h2>
    <p class="mt-2 opacity-80">One email when the collection drops. Nothing else.</p>
    <a class="btn mt-5" href="/shop/">Visit the shop</a>
  </div>
</section>`,
];

/** A terminal window drawn into the page (a top-layer popover, above the editor's dialog). */
const TERMINAL_JS = `(() => {
  const t = document.createElement('div');
  t.id = '__agent_term';
  t.setAttribute('popover', 'manual');
  t.style.cssText = 'position:fixed;inset:auto;left:76px;top:210px;width:500px;height:500px;margin:0;padding:0;border:1px solid #1e293b;border-radius:16px;background:#0b1020;color:#e2e8f0;box-shadow:0 30px 80px rgba(2,6,23,.45);overflow:hidden;font:15px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  const dot = (c) => '<span style="width:12px;height:12px;border-radius:50%;background:' + c + '"></span>';
  t.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:12px 16px;background:#111831;border-bottom:1px solid #1e293b">' + dot('#f87171') + dot('#fbbf24') + dot('#34d399') + '<span style="margin-left:10px;color:#94a3b8;font-size:13px">claude · northwind-site</span></div><div id="__agent_body" style="padding:18px 20px;white-space:pre-wrap;overflow-wrap:anywhere"></div>';
  document.body.append(t);
  t.showPopover();
})();`;

/** Appends a line to the terminal: [text, colour] runs, typed in when `typed` (ms per character). */
async function termLine(page, runs, typed = 0) {
  const id = await page.evaluate(() => { const d = document.createElement('div'); d.style.marginTop = '8px'; d.id = 'l' + Math.random().toString(36).slice(2); document.getElementById('__agent_body').append(d); return d.id; });
  for (const [text, color] of runs) {
    const span = await page.evaluate(([lid, c]) => { const s = document.createElement('span'); s.style.color = c; s.id = 's' + Math.random().toString(36).slice(2); document.getElementById(lid).append(s); return s.id; }, [id, color]);
    if (!typed) { await page.evaluate(([sid, tx]) => { document.getElementById(sid).textContent = tx; }, [span, text]); continue; }
    for (let i = 1; i <= text.length; i++) {
      await page.evaluate(([sid, tx]) => { document.getElementById(sid).textContent = tx; }, [span, text.slice(0, i)]);
      await page.waitForTimeout(typed);
    }
  }
}

Object.assign(scenes, {
  async way_agent() {
    const a = await api(ADMIN.email, ADMIN.password);
    const { projects } = await ok(a.get('/projects'), 'projects');
    const pid = projects.find((p) => p.slug === 'example').id;
    await ok(a.put(`/projects/${pid}/content/page/autumn`, { data: { id: 'autumn', path: 'autumn', title: 'Autumn collection', status: 'published', data: {}, source: AUTUMN[0] } }), 'autumn page');
    const { token } = await ok(a.post(`/projects/${pid}/api-keys`, { data: { name: 'Claude Code', role: 'member', capabilities: ['content:read', 'content:write'], expiresInDays: 1 } }), 'token');
    let rpc = 0;
    const mcp = async (name, args) => {
      const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }) });
      const body = await res.json();
      if (body.error || body.result?.isError) throw new Error(`${name}: ${JSON.stringify(body.error ?? body.result).slice(0, 300)}`);
      return body.result;
    };
    try {
      const page = await editor(VIDEO);
      await page.getByRole('button', { name: /^Autumn collection/ }).first().click();
      await page.getByRole('button', { name: 'Content Editor', exact: true }).click();
      const preview = page.frameLocator('iframe[title="Preview"]');
      await preview.locator('h1').waitFor();
      await page.getByRole('button', { name: 'Preview: Mobile' }).click();
      await page.waitForTimeout(1500);
      await page.evaluate(TERMINAL_JS);
      await glide(page, { x: 1300, y: 860 }, 10);
      const C = { prompt: '#5eead4', you: '#f8fafc', tool: '#a5b4fc', dim: '#94a3b8', ok: '#86efac', done: '#f8fafc' };
      const stop = await record(page, 'way_agent');
      // In on the terminal's first lines, where the prompt is typed…
      let zoom = await zoomOn({ x: 76, y: 210, width: 500, height: 240 }, 3);
      await page.waitForTimeout(700);
      await termLine(page, [['> ', C.prompt], ['Add a features section and a call to action to the autumn page.', C.you]], 38);
      await page.waitForTimeout(500);
      zoom();
      // Then the terminal and the preview together, while the agent works.
      zoom = await zoomOn({ x: 76, y: 160, width: 920, height: 620 }, 2);
      const fast = fastForward(1.6);
      await termLine(page, [['⏺ ', C.tool], ['get_page', C.tool], ['  id: "autumn"', C.dim]]);
      const got = await mcp('get_page', { id: 'autumn' });
      await termLine(page, [['  ⎿ ', C.dim], [`one section · ${Math.round(JSON.parse(got.content[0].text).source.length / 100) / 10} kB`, C.dim]]);
      await page.waitForTimeout(500);
      await termLine(page, [['⏺ ', C.tool], ['patch_page', C.tool], ['  + features (3 cards)', C.dim]]);
      const r1 = JSON.parse((await mcp('patch_page', { page: { id: 'autumn', source: AUTUMN[0] + AUTUMN[1] } })).content[0].text);
      await termLine(page, [['  ⎿ ', C.dim], [`saved · changed: ${r1.changed.join(', ')}`, C.ok]]);
      await preview.getByRole('heading', { name: 'Made for the cold months' }).waitFor();
      await page.waitForTimeout(400);
      await preview.getByRole('heading', { name: 'Made for the cold months' }).evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      await page.waitForTimeout(1100);
      await termLine(page, [['⏺ ', C.tool], ['patch_page', C.tool], ['  + call to action', C.dim]]);
      const r2 = JSON.parse((await mcp('patch_page', { page: { id: 'autumn', source: AUTUMN[0] + AUTUMN[1] + AUTUMN[2] } })).content[0].text);
      await termLine(page, [['  ⎿ ', C.dim], [`saved · changed: ${r2.changed.join(', ')}`, C.ok]]);
      await preview.getByRole('heading', { name: 'Be first in line' }).waitFor();
      await page.waitForTimeout(400);
      await preview.getByRole('heading', { name: 'Be first in line' }).evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1100);
      await termLine(page, [['⏺ ', C.tool], ['preview_page', C.tool], ['  mobile · tablet · desktop', C.dim]]);
      const shots = await mcp('preview_page', { page: { id: 'autumn' }, viewports: ['mobile', 'tablet', 'desktop'] });
      const images = shots.content.filter((c) => c.type === 'image').length;
      await termLine(page, [['  ⎿ ', C.dim], [`${images} screenshots · rendered as published`, C.ok]]);
      fast();
      await page.waitForTimeout(500);
      await termLine(page, [['● ', C.prompt], ['Done: the autumn page has a features section and a call to action.', C.done]], 14);
      await page.waitForTimeout(2200);
      zoom();
      await page.waitForTimeout(700);
      // Nobody moves the mouse in this one: no cursor.
      await stop({ hold: 300, clickZooms: false, look: { cursor: { show: false } } });
      await page.context().close();
    } finally {
      for (const k of (await ok(a.get(`/projects/${pid}/api-keys`), 'keys')).items ?? []) await ok(a.delete(`/projects/${pid}/api-keys/${k.id}`), 'revoke');
      await a.delete(`/projects/${pid}/content/page/autumn`);
    }
  },
});

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(scenes)) {
  if (!scenes[name]) throw new Error(`no scene "${name}"`);
  console.log(`▶ ${name}`);
  await scenes[name]();
}
await browser.close();

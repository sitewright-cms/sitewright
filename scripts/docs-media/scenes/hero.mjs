// The home page hero: hero_product (a headline retyped in the code) and hero_walkthrough (the whole product, 78 s).
import { ADMIN } from '../admin.mjs';
import { glide, tap, typeSlowly, record, zoomOn, fastForward, api, ok, BASE } from '../lib.mjs';
import { EDITOR_SIZE, VIDEO, browser, editor, openCode, selectInCode, codeBox } from './common.mjs';

export const scenes = {};

Object.assign(scenes, {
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

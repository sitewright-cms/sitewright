// What every scene shares: the browser, the editor sizes, and the editor helpers.
import { ADMIN } from '../admin.mjs';
import { launch, signedIn } from '../lib.mjs';

export const EDITOR = { width: 1600, height: 1000 };
export const EDITOR_SIZE = { viewport: EDITOR };
// Videos: the editor in its own no-GPU look (no backdrop blur, lib/render-mode.ts), which keeps headless Chrome painting
// at full speed. Stills keep the frosted glass a normal machine shows.
export const VIDEO = { render: 'software' };
export const browser = await launch();

/** A signed-in editor page, the Example Project open. */
export async function editor(opts = {}) {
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
export async function openCode(page, row = /^Home/) {
  await page.getByRole('button', { name: row }).first().click();
  await page.getByRole('button', { name: 'Code Editor', exact: true }).click();
  await page.locator('.cm-content').waitFor();
  await page.frameLocator('iframe[title="Preview"]').locator('body').waitFor();
  await page.waitForTimeout(2500);
}

/** Selects `text` in the CodeMirror document (the first match) and scrolls it into view. */
export async function selectInCode(page, text) {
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
export async function codeBox(page, text, { lines = 1, width = 560 } = {}) {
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

/** Scrolls the page (the app scrolls its MAIN element, or the window) so `locator` sits `top` px from the top. */
export async function scrollTo(page, locator, top = 90) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box) await page.mouse.wheel(0, box.y - top);
  await page.waitForTimeout(500);
}

/** Moves the real mouse out of the way (a hover can leave a tooltip in the shot). */
export const park = (page) => page.mouse.move(1599, 999);

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';

/**
 * The font the mobile specs MEASURE with.
 *
 * The editor's text renders in the system's interface font, so in Playwright a label is as wide as whatever
 * `sans-serif` resolves to on the machine running the browser. On 2026-12-16 a package install changed that
 * to DejaVu Sans, which is wide, and two width assertions failed on every version, old releases included.
 *
 * Roboto, because that is the interface font of the phone these specs emulate (a Pixel 7). It comes from a
 * versioned package, so the same commit measures the same widths on every machine.
 */
const FAMILY = 'E2E Roboto';
const FONT_BASE64 = readFileSync(
  createRequire(import.meta.url).resolve('@fontsource-variable/roboto/files/roboto-latin-wght-normal.woff2'),
).toString('base64');

/** Call before the first navigation: from then on every page this tab opens renders its interface in Roboto. */
export async function pinFont(page: Page): Promise<void> {
  await page.addInitScript(
    ({ family, base64 }) => {
      if (window.top !== window) return; // the editor's own chrome, not the site in its preview frame
      // From bytes, not a URL: the app's `font-src 'self'` would refuse a data: URL, and a request could lose
      // the race against the first measurement.
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      document.fonts.add(new FontFace(family, bytes, { weight: '100 900' }));
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`body { font-family: '${family}', sans-serif !important; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    },
    { family: FAMILY, base64: FONT_BASE64 },
  );
}

/** Fails when the page does not render in the pinned font: a pin that stopped working would silently measure the host's font again. */
export async function expectPinnedFont(page: Page): Promise<void> {
  const state = await page.evaluate(async (family) => {
    const faces = await document.fonts.load(`16px '${family}'`);
    return { loaded: faces.map((f) => f.status), body: getComputedStyle(document.body).fontFamily };
  }, FAMILY);
  expect(state.loaded, 'the pinned font must be loaded').toEqual(['loaded']);
  expect(state.body, 'the editor must render in the pinned font').toContain(FAMILY);
}

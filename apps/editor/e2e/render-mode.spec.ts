import { test, expect, type Page } from '@playwright/test';
import { signUpWithProject } from './helpers.js';

const stamp = Date.now();

/**
 * Without a GPU the editor drops its frosted glass (lib/render-mode.ts + styles.css): the blur is recomputed
 * every time anything behind it changes, and drawn in software that held the editor at ~4 fps.
 *
 * ★ jsdom has no layout and no compositing, so only a real browser can check the two things that matter: the
 * blur really is gone, and every glass surface still ANCHORS its `position: fixed` descendants as the filter
 * did. Dropping the filter alone re-anchored the Regions rail (a fixed panel inside the page-editor dialog)
 * to the viewport, 57px outside the dialog.
 */
async function openProject(page: Page, mode: 'software' | 'gpu' | null, name: string) {
  if (mode) await page.addInitScript((m) => localStorage.setItem('sw:render', m), mode);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signUpWithProject(page, `render-${name}-${stamp}@e2e.test`, 'Render Site', `render-${name}-${stamp}`);
  await expect(page.locator('header').first()).toBeVisible();
}

const headerStyle = (page: Page) =>
  page.locator('header').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { backdrop: cs.backdropFilter, rotate: cs.rotate };
  });

test('software drawing drops the blur, and every glass surface still anchors its fixed children', async ({ page }) => {
  await openProject(page, 'software', 'sw');
  await expect(page.locator('html')).toHaveAttribute('data-render', 'software');
  expect(await headerStyle(page)).toEqual({ backdrop: 'none', rotate: '0deg' });

  // Each glass surface on screen: a fixed probe placed inside it at (0,0) must land at the SURFACE's corner,
  // not the viewport's — i.e. the surface is still the probe's containing block.
  const anchoring = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[class*='backdrop-blur']")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px';
        el.appendChild(probe);
        const p = probe.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        probe.remove();
        const s = getComputedStyle(el);
        return { anchored: Math.abs(p.x - (b.x + parseFloat(s.borderLeftWidth))) < 1 && Math.abs(p.y - (b.y + parseFloat(s.borderTopWidth))) < 1, backdrop: s.backdropFilter, cls: el.className.slice(0, 60) };
      }),
  );
  expect(anchoring.length, 'presence guard: glass surfaces on screen').toBeGreaterThan(2);
  expect(anchoring.filter((a) => !a.anchored)).toEqual([]);
  expect(anchoring.filter((a) => a.backdrop !== 'none')).toEqual([]);
});

test('with a GPU the glass stays frosted', async ({ page }) => {
  await openProject(page, 'gpu', 'gpu');
  await expect(page.locator('html')).toHaveAttribute('data-render', 'gpu');
  const style = await headerStyle(page);
  expect(style.backdrop).toContain('blur(');
  expect(style.rotate).toBe('none');
});

test('the Regions rail stays inside the page-editor dialog when the glass is unblurred', async ({ page }) => {
  // The case that made the anchoring necessary: a fixed side panel INSIDE the dialog. With the filter simply
  // dropped, its tab and scrim were re-anchored to the viewport and landed outside the dialog.
  await openProject(page, 'software', 'rail');
  await page.getByRole('button', { name: /^Home/ }).click();
  await page.getByRole('button', { name: 'Content Editor', exact: true }).click();
  const tab = page.getByRole('button', { name: 'Open Regions' });
  await expect(tab).toBeVisible();
  // Measured while the tab is still in the accessibility tree (it leaves it once the rail is open).
  const d = (await page.getByRole('dialog').filter({ has: tab }).boundingBox())!;
  expect(d.x, 'presence guard: the dialog is inset from the viewport edge').toBeGreaterThan(8);
  const inside = (what: string, box: { x: number; y: number; width: number; height: number } | null) => {
    expect(box, `${what} has a box`).not.toBeNull();
    expect(box!.x, `${what} starts inside the dialog`).toBeGreaterThanOrEqual(d.x - 1);
    expect(box!.x + box!.width, `${what} ends inside the dialog`).toBeLessThanOrEqual(d.x + d.width + 1);
  };
  inside('the Regions tab', await tab.boundingBox());
  await tab.click();
  const rail = page.getByRole('region', { name: 'Regions' });
  await expect(rail).toBeVisible();
  // It slides in: wait for it to arrive. Anchored to the viewport it would settle at x=0, outside the dialog.
  await expect.poll(async () => (await rail.boundingBox())?.x ?? -1, { message: 'the rail settles inside the dialog' }).toBeGreaterThanOrEqual(d.x - 1);
  inside('the open rail', await rail.boundingBox());
});

test('without an override the editor decides for itself', async ({ page }) => {
  await openProject(page, null, 'auto');
  // Headless Chromium has no GPU, so this reads `software` in the E2E run; either answer proves the probe ran.
  await expect(page.locator('html')).toHaveAttribute('data-render', /^(software|gpu)$/);
});

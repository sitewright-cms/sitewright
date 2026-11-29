// Batch 3: the published Northwind site (consent) and its DEMO COPY (shop checkout, booking widget; demo-serve.sh).
import { readFileSync } from 'node:fs';
import { glide, tap, typeSlowly, shot, record, zoomOn, BASE, SITES_DOMAIN } from '../lib.mjs';
import { browser } from './common.mjs';

export const scenes = {};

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

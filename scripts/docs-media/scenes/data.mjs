// Batch 2: the screens that need data (seed-batch2.mjs): statistics, rankings, search, forms, orders, bookings, deploy targets, domains.
import { glide, tap, shot, record, zoomOn, fastForward } from '../lib.mjs';
import { VIDEO, editor, scrollTo, park } from './common.mjs';

export const scenes = {};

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
    counts: { queries: { total: 8, more: false }, pages: { total: 6, more: false } },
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

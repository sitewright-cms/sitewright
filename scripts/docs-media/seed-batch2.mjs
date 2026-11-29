// Batch 2 fixtures on the capture slot: statistics, rankings, orders, form submissions, bookings, custom domains and
// deploy targets for the Northwind "Example Project". What an API can make, the API makes. History (past days, past
// orders, past checks) cannot be made through any API, so it goes into the slot's databases directly, through
// `docker exec` in the slot's own container. Never run this against an instance with real projects.
//
//   CAPTURE_BASE=http://dind.local:<port> node seed-batch2.mjs <section…>
//
// Sections: complete (right after seed-base.mjs: every editor scene opens the project by the name it sets), stats, ranks,
// forms, orders, bookings, audit, targets, demo, domains. Order matters (README.md): film Statistics before `targets`,
// and run `domains` last.
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { api, ok, launch, SLOT_CONTAINER } from './lib.mjs';
import { ADMIN } from './admin.mjs';

// It writes SQL straight into the slot's database: lib.mjs has already checked that BASE is a capture slot and that
// SLOT_CONTAINER is the container serving it.
const CONTAINER = SLOT_CONTAINER;

// ── SQL in the slot's container ──────────────────────────────────────────────────────────────────
const RUNNER = `
const { createClient } = require('/app/node_modules/@libsql/client');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', async () => {
  const { db, statements } = JSON.parse(input);
  const c = createClient({ url: 'file:/app/data/' + db });
  const out = await c.batch(statements, 'write');
  process.stdout.write(JSON.stringify(out.map((r) => ({ rows: r.rows.map((row) => Object.fromEntries(r.columns.map((k, i) => [k, row[i]]))), changed: r.rowsAffected }))));
});`;

/** Runs statements ({ sql, args } or strings) in one write transaction; returns each one's rows. */
function sql(db, statements) {
  const res = spawnSync('docker', ['exec', '-i', CONTAINER, 'node', '-e', RUNNER], { input: JSON.stringify({ db, statements }), encoding: 'utf8', maxBuffer: 64 << 20 });
  if (res.status !== 0) throw new Error(`sql on ${db}: ${res.stderr.slice(0, 800)}`);
  return JSON.parse(res.stdout);
}

// ── shared ───────────────────────────────────────────────────────────────────────────────────────
const a = await api(ADMIN.email, ADMIN.password);
const { projects } = await ok(a.get('/projects'), 'projects');
const project = projects.find((p) => p.slug === 'example');
if (!project) throw new Error('the seeded example project is missing');
const pid = project.id;
const DAY = 86_400_000;
const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// A fixed seed, so a re-run draws the same numbers.
let seed = 20261129;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const jitter = (n, spread = 0.12) => Math.max(0, Math.round(n * (1 + (rand() * 2 - 1) * spread)));
/** Splits `total` into integer parts by `weights`, the leftover units to the largest remainders (so shares hold). */
function split(total, weights) {
  const sum = Object.values(weights).reduce((s, w) => s + w, 0);
  const exact = Object.entries(weights).map(([k, w]) => [k, (total * w) / sum]);
  const out = Object.fromEntries(exact.map(([k, v]) => [k, Math.floor(v)]));
  let left = total - Object.values(out).reduce((s, v) => s + v, 0);
  for (const [k] of exact.sort((x, y) => (y[1] % 1) - (x[1] % 1))) {
    if (left-- <= 0) break;
    out[k] += 1;
  }
  return out;
}

/** Deep-merges `patch` into the project's website settings (`?merge=1`), leaving every other setting alone. */
async function patchWebsite(patch) {
  await ok(a.put(`/projects/${pid}/content/settings/settings?merge=1`, { data: { website: patch } }), 'website settings');
}

// ── statistics: 30 days of visits, sources, pages and enquiries ─────────────────────────────────────
async function stats() {
  await patchWebsite({ statistics: { enabled: true } });
  const countries = { US: 34, DE: 14, GB: 10, CA: 6, FR: 5, NL: 4, ES: 4, AU: 3, IN: 3, BR: 2, CH: 2, SE: 2, JP: 2, IT: 2, ZA: 1, MX: 1 };
  const devices = { desktop: 58, mobile: 36, tablet: 6 };
  const pages = { '/': 30, '/work/': 13, '/services/': 11, '/services/pricing/': 9, '/about/': 7, '/blog/': 6, '/blog/why-static-sites-win/': 6, '/contact/': 5, '/shop/': 5, '/services/seo/': 4, '/services/web-design/': 4 };
  const sources = { 'direct|': 38, 'search|google.com': 29, 'search|bing.com': 3, 'search|duckduckgo.com': 2, 'social|linkedin.com': 6, 'social|x.com': 2, 'ai|chatgpt.com': 4, 'ai|perplexity.ai': 1, 'referral|dribbble.com': 4, 'referral|github.com': 3, 'referral|clutch.co': 3, 'campaign|autumn-newsletter': 5 };
  const bots = { search: 60, ai: 25, seo: 30, monitor: 48, social: 6, bot: 40 };
  const st = [`DELETE FROM traffic WHERE project = '${pid}'`, `DELETE FROM pages WHERE project = '${pid}'`, `DELETE FROM sources WHERE project = '${pid}'`, `DELETE FROM goals WHERE project = '${pid}'`];
  for (let d = 29; d >= 0; d--) {
    const t = today - d * DAY;
    const day = dayOf(t);
    const weekend = [0, 6].includes(new Date(t).getUTCDay());
    // A gentle climb over the month (a launch, a newsletter), quieter at weekends; today is only part of a day.
    let visitors = jitter((weekend ? 92 : 150) * (1 + (29 - d) * 0.012));
    if (d === 0) visitors = Math.round(visitors * 0.55);
    const views = Math.round(visitors * (2.2 + rand() * 0.4));
    const byDevice = split(visitors, devices);
    for (const [device, dv] of Object.entries(byDevice)) {
      const byCountry = split(dv, countries);
      for (const [country, cv] of Object.entries(byCountry)) {
        if (!cv) continue;
        st.push({ sql: 'INSERT INTO traffic (project, day, class, device, country, views, visitors) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [pid, day, 'human', device, country, Math.max(cv, Math.round((cv * views) / visitors)), cv] });
      }
    }
    for (const [cls, n] of Object.entries(bots)) {
      st.push({ sql: 'INSERT INTO traffic (project, day, class, device, country, views, visitors) VALUES (?, ?, ?, ?, ?, ?, 0)', args: [pid, day, cls, '', cls === 'monitor' ? 'DE' : 'US', jitter(n, 0.3)] });
    }
    for (const [path, v] of Object.entries(split(views, pages))) {
      st.push({ sql: 'INSERT INTO pages (project, day, path, views, bot_views) VALUES (?, ?, ?, ?, ?)', args: [pid, day, path, v, jitter(v * 0.4, 0.3)] });
    }
    for (const [key, v] of Object.entries(split(visitors, sources))) {
      const [source, host] = key.split('|');
      if (v) st.push({ sql: 'INSERT INTO sources (project, day, source, host, visitors) VALUES (?, ?, ?, ?, ?)', args: [pid, day, source, host, v] });
    }
    const enquiries = Math.round(visitors / 55 + rand() * 1.5);
    if (enquiries) st.push({ sql: 'INSERT INTO goals (project, day, goal, count) VALUES (?, ?, ?, ?)', args: [pid, day, 'form:contact', enquiries] });
  }
  sql('analytics.db', st);
  console.log(`stats: 30 days, ${st.length} rows`);
}

// ── search rankings: eight keywords, twelve weeks of weekly checks ──────────────────────────────────
// The provider is set (DataForSEO's free SANDBOX, with a made-up login) only so the tab counts as configured. The
// weekly schedule and a check dated today keep the tracker from calling it: nothing is due until next week.
async function ranks() {
  await ok(a.put('/admin/rank-tracking', { data: { credentials: { dataforseo: { login: 'demo@northwindstudio.com', password: 'not-a-real-password', environment: 'sandbox' } }, activeProvider: 'dataforseo' } }), 'rank provider');
  const domain = 'northwindstudio.com';
  const site = 'https://northwindstudio.com';
  // keyword, its page, the position 12 weeks ago → now (null: not in the top 100), featured snippet at the end
  const keywords = [
    ['web design studio san francisco', '/', 6, 2],
    ['boutique web agency', '/about/', 11, 4],
    ['static site vs wordpress speed', '/blog/why-static-sites-win/', 9, 1, true],
    ['web design pricing', '/services/pricing/', 18, 7],
    ['conversion focused web design', '/services/web-design/', 31, 9],
    ['technical seo audit', '/services/seo/', 42, 15],
    ['website redesign cost', '/services/pricing/', 64, 23],
    ['headless cms for small business', null, null, null],
  ];
  const now = Date.now();
  const st = [
    { sql: 'DELETE FROM rank_checks WHERE project_id = ?', args: [pid] },
    { sql: 'DELETE FROM rank_keywords WHERE project_id = ?', args: [pid] },
    { sql: 'DELETE FROM rank_projects WHERE project_id = ?', args: [pid] },
    { sql: 'INSERT INTO rank_projects (project_id, domain, include_subdomains, schedule, depth, updated_at) VALUES (?, ?, 0, ?, 100, ?)', args: [pid, domain, 'weekly', now - 90 * DAY] },
  ];
  for (const [keyword, path, from, to, featured] of keywords) {
    const kid = randomUUID();
    st.push({ sql: "INSERT INTO rank_keywords (id, project_id, keyword, engine, device, location_name, country_code, language_code, paused, created_at) VALUES (?, ?, ?, 'google', 'desktop', ?, 'US', 'en', 0, ?)", args: [kid, pid, keyword, 'San Francisco,California,United States', now - 90 * DAY] });
    for (let w = 12; w >= 0; w--) {
      const t = today - w * 7 * DAY;
      // Eased from `from` to `to`, a little noise on the way, never better than 1.
      let position = null;
      if (from != null) {
        const p = to + (from - to) * (w / 12) ** 1.4 + (w >= 2 ? (rand() * 2 - 1) * Math.max(1, from / 8) : 0);
        // Last week a little behind this week: most keywords show a recent climb (one holds, one slips a place).
        position = w === 1 ? to + (keyword.startsWith('web design pricing') ? -1 : keyword.startsWith('boutique') ? 0 : Math.max(1, Math.round((from - to) / 6))) : Math.max(1, Math.round(p));
      }
      const isFeatured = featured && w <= 2;
      if (isFeatured) position = 1;
      st.push({
        sql: `INSERT INTO rank_checks (id, keyword_id, project_id, day, provider, status, domain, include_subdomains, depth, position, absolute_position, url, featured, results_read, pages_read, list_ended, cost_micros, cost_settled_micros, attempts, posted_at, checked_at)
              VALUES (?, ?, ?, ?, 'dataforseo', 'done', ?, 0, 100, ?, ?, ?, ?, 100, 10, 0, 2000, 2000, 1, ?, ?)`,
        args: [randomUUID(), kid, pid, dayOf(t), domain, position, position == null ? null : position + (position > 3 ? 2 : 1), position == null ? null : site + path, isFeatured ? 1 : 0, t + 6 * 3_600_000, t + 6 * 3_600_000 + 40_000],
      });
    }
  }
  sql('sitewright.db', st);
  console.log(`ranks: ${keywords.length} keywords × 13 weekly checks`);
}

// ── form submissions: the contact form's inbox over two weeks, plus what the spam traps held back ─────────
async function forms() {
  const enquiries = [
    ['Priya Raman', 'priya@lumenhealth.io', 'Lumen Health', '$25k – $50k', 'We are relaunching our patient portal marketing site in Q1 and need it in English and Spanish, with a booking flow for consultations. Could we talk next week?'],
    ['Marcus Feld', 'marcus@feldcoffee.com', 'Feld Coffee Roasters', '$10k – $25k', 'Our Shopify theme is slow and we only sell 12 products. Is a static shop with Stripe checkout a fit for us?'],
    ['Ana Souza', 'ana.souza@atelier-sol.com.br', 'Atelier Sol', '$10k – $25k', 'Portfolio site for an architecture studio, about 30 projects, and the team must update them without breaking the layout.'],
    ['Tom Becker', 'tom@becker-legal.de', 'Becker Legal', 'Under $10k', 'Small law firm in Munich. German and English, a contact form, and we need it hosted in the EU. Do you do maintenance plans?'],
    ['Grace Kim', 'grace@northpeak.vc', 'Northpeak Ventures', '$50k+', 'Fund website plus a portfolio database our analysts can edit. We would like to see a case study close to this.'],
    ['Daniel Ortiz', 'dortiz@ortizfitness.com', 'Ortiz Fitness', '$10k – $25k', 'Three studios, class schedules and online booking for personal training. What would a first phase look like?'],
    ['Hannah Weiss', 'hannah@weiss-and-co.ch', 'Weiss & Co', '$25k – $50k', 'Agency partnership: we design, you build. Roughly six sites a year. Can our clients edit content themselves?'],
    ['Leo Martin', 'leo@fieldnotes.fm', 'Fieldnotes Podcast', 'Under $10k', 'Podcast site with episode pages from our RSS feed and a newsletter signup. Fast and simple.'],
  ];
  const st = [{ sql: 'DELETE FROM form_submissions WHERE project_id = ? AND form_id = ?', args: [pid, 'contact'] }, { sql: 'DELETE FROM form_filtered WHERE project_id = ?', args: [pid] }];
  enquiries.forEach(([name, email, company, budget, message], i) => {
    // Newest first in the inbox: spread back over two weeks, at office hours.
    const at = today - Math.round(i * 1.7) * DAY + (9 + ((i * 5) % 8)) * 3_600_000 + i * 7 * 60_000;
    st.push({ sql: "INSERT INTO form_submissions (id, project_id, form_id, data, created_at, delivery_state, delivery_attempts) VALUES (?, ?, 'contact', ?, ?, 'sent', 1)", args: [randomUUID(), pid, JSON.stringify({ name, email, company, budget, message }), Math.min(at, Date.now() - 3_600_000)] });
  });
  for (const [reason, count] of [['honeypot', 37], ['too-fast', 12], ['no-interaction', 9]]) {
    st.push({ sql: "INSERT INTO form_filtered (project_id, form_id, reason, count, last_at) VALUES (?, 'contact', ?, ?, ?)", args: [pid, reason, count, Date.now() - 5 * 3_600_000] });
  }
  sql('sitewright.db', st);
  console.log(`forms: ${enquiries.length} enquiries, 58 held back`);
}

// ── shop orders: a bound Stripe gateway (made-up keys, never called) and six orders ─────────────────────
// Stripe ships as a built-in gateway, disabled and read-only: fork it, enable the fork, bind made-up TEST keys. No order
// below is pending at Stripe (no provider reference, no expiry), so nothing reconciles them or mails anyone.
const GATEWAY = 'stripe-studio';
async function orders() {
  const { gateways } = await ok(a.get('/admin/payment-gateways'), 'gateways');
  let gateway = gateways.find((g) => g.id === GATEWAY);
  if (!gateway) gateway = (await ok(a.post('/admin/payment-gateways/stripe/fork', { data: { id: GATEWAY, name: 'Stripe' } }), 'fork stripe')).gateway;
  if (!gateway.enabled) await ok(a.put(`/admin/payment-gateways/${GATEWAY}`, { data: { ...gateway, enabled: true } }), 'enable gateway');
  // Made-up keys in the LIVE format, so the orders read as a real shop's (a test-mode order carries a TEST badge).
  for (const mode of ['test', 'live']) {
    await ok(a.put(`/projects/${pid}/payment`, { data: { gatewayId: GATEWAY, mode, values: { secretKey: `sk_${mode}_${randomBytes(18).toString('hex')}`, webhookSecret: `whsec_${randomBytes(16).toString('hex')}` } } }), `bind gateway (${mode})`);
  }
  await ok(a.put(`/projects/${pid}/payment/mode`, { data: { mode: 'live', gatewayId: GATEWAY } }), 'live mode');
  // The Orders tab needs the shop on and a bound gateway, not a checkout channel: the shop keeps its own three channels,
  // which is what the shop-settings shot shows.
  const products = { tee: ['TEE-01', 'Studio Tee', 2900], mug: ['MUG-01', 'Ceramic Mug', 1400], nb: ['NB-01', 'Dot-grid Notebook', 1800], poster: ['POS-01', 'Type Poster', 3500], stickers: ['STK-01', 'Sticker Pack', 800], cap: ['CAP-01', 'Dad Cap', 2400] };
  // buyer, email, country, lines [product, qty], status, fulfilment, days ago, refunded
  const list = [
    ['Jordan Lee', 'jordan.lee@fastmail.com', 'US', [['tee', 2], ['stickers', 1]], 'paid', 'new', 0.2],
    ['Sofia Marino', 'sofia.marino@gmail.com', 'IT', [['poster', 1]], 'paid', 'packed', 0.9],
    ['Ben Carter', 'ben@cartermade.co', 'GB', [['mug', 2], ['nb', 1]], 'paid', 'shipped', 2.4],
    ['Mia Hoffmann', 'mia.hoffmann@posteo.de', 'DE', [['cap', 1], ['stickers', 2]], 'pending', 'new', 0.05],
    ['Ethan Brooks', 'ethan.brooks@icloud.com', 'US', [['tee', 1]], 'refunded', 'cancelled', 5.1, true],
    ['Chloé Dubois', 'chloe.dubois@orange.fr', 'FR', [['poster', 1], ['nb', 2], ['mug', 1]], 'paid', 'done', 8.6],
  ];
  const st = [{ sql: 'DELETE FROM shop_transactions WHERE project_id = ?', args: [pid] }];
  for (const [name, email, country, items, status, fulfilment, ago, refunded] of list) {
    const lines = items.map(([p, qty]) => { const [sku, title, unit] = products[p]; return { sku, name: title, unitMinor: unit, qty, lineMinor: unit * qty }; });
    const subtotal = lines.reduce((s2, l) => s2 + l.lineMinor, 0);
    const shipping = country === 'US' ? 600 : 1200;
    const total = subtotal + shipping;
    const at = Date.now() - Math.round(ago * DAY);
    st.push({
      sql: `INSERT INTO shop_transactions (id, project_id, channel_key, gateway_id, mode, preview, status, fulfilment, currency, ship_country, subtotal_minor, shipping_minor, tax_minor, total_minor, refunded_minor, lines, buyer, catalog_digest, provider_ref, public_token, notify_state, receipt_state, customer_email, created_at, updated_at, paid_at, expires_at)
            VALUES (?, ?, 'card', ?, 'live', 0, ?, ?, 'USD', ?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, ?, 'sent', 'sent', ?, ?, ?, ?, NULL)`,
      args: [randomUUID(), pid, GATEWAY, status, fulfilment, country, subtotal, shipping, total, refunded ? total : 0, JSON.stringify(lines), JSON.stringify({ name, email, address: `${country} — shipping address on file` }), randomBytes(8).toString('hex'), randomBytes(24).toString('base64url'), email, at, at + 60_000, status === 'pending' ? null : at + 45_000],
    });
  }
  sql('sitewright.db', st);
  console.log(`orders: ${list.length}`);
}

// ── bookings: a free discovery call and a paid workshop on request; one request waiting, three booked ───────
// Needs the gateway from `orders` (a priced offering is paid through it). No reminder is set, so nobody is mailed.
async function bookings() {
  const config = {
    resources: [{ id: 'studio', name: 'Northwind studio', timeZone: 'America/Los_Angeles', capacity: 1, hours: [{ days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '09:00', to: '17:00' }], blocks: [] }],
    offerings: [
      { id: 'discovery', name: 'Discovery call', mode: 'duration', durationMin: 30, resourceIds: ['studio'], confirmation: 'instant', minNoticeMin: 240, maxAdvanceDays: 45 },
      { id: 'workshop', name: 'Strategy workshop', mode: 'duration', durationMin: 120, bufferAfterMin: 30, resourceIds: ['studio'], confirmation: 'request', minNoticeMin: 2880, maxAdvanceDays: 60, price: { amountMinor: 45000, per: 'booking' } },
    ],
    statusPath: '/booking/',
    payment: { gatewayId: GATEWAY, currency: 'USD' },
  };
  await ok(a.put(`/projects/${pid}/content/booking/booking`, { data: config }), 'booking config');
  // Pacific time is UTC−8 in winter: 10:00 there is 18:00 UTC.
  const at = (days, hourPt, minute = 0) => today + days * DAY + (hourPt + 8) * 3_600_000 + minute * 60_000;
  const nextWeekday = (from) => { let d = from; while ([0, 6].includes(new Date(today + d * DAY).getUTCDay())) d++; return d; };
  const claims = [
    ['workshop', 'pending', nextWeekday(6), 10, 0, 120, { name: 'Grace Kim', email: 'grace@northpeak.vc', phone: '+1 415 555 0187', note: 'Portfolio database for our analysts; three people from our side.' }],
    ['discovery', 'booked', nextWeekday(1), 11, 30, 30, { name: 'Priya Raman', email: 'priya@lumenhealth.io', phone: '+1 628 555 0142', note: 'Patient portal relaunch, EN + ES.' }],
    ['discovery', 'booked', nextWeekday(2), 15, 0, 30, { name: 'Daniel Ortiz', email: 'dortiz@ortizfitness.com', phone: '', note: 'Class schedules and PT booking.' }],
    ['workshop', 'booked', nextWeekday(9), 13, 0, 120, { name: 'Hannah Weiss', email: 'hannah@weiss-and-co.ch', phone: '+41 44 555 01 23', note: 'Agency partnership kickoff.' }],
  ];
  const st = [{ sql: 'DELETE FROM booking_claims WHERE project_id = ?', args: [pid] }];
  for (const [offering, state, day, hour, minute, minutes, customer] of claims) {
    const start = at(day, hour, minute);
    const end = start + minutes * 60_000;
    st.push({
      sql: `INSERT INTO booking_claims (id, project_id, resource_id, offering_id, state, start_at, end_at, busy_start, busy_end, units, exclusive, expires_at, customer, created_at, updated_at, locale)
            VALUES (?, ?, 'studio', ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, 'en')`,
      args: [randomUUID(), pid, offering, state, start, end, start, end + (offering === 'workshop' ? 30 * 60_000 : 0), state === 'pending' ? Date.now() + 2 * DAY : null, JSON.stringify(customer), Date.now() - 3 * 3_600_000, Date.now() - 3 * 3_600_000],
    });
  }
  sql('sitewright.db', st);
  console.log(`bookings: ${claims.length} (one request waiting)`);
}

// ── deploy targets: Local Hosting, the studio's SFTP server and a GitHub Pages demo copy ───────────────
// The SFTP target points at a real throwaway server (`sftp-up.sh` starts it on DinD; its address is SFTP_HOST), so the
// deploy-progress video can run a real deploy. The git target is never deployed: its "last deployed" is written in.
async function targets() {
  const { items = [] } = await ok(a.get(`/projects/${pid}/deploy-targets`), 'targets');
  const have = new Set(items.map((t) => t.protocol));
  if (!have.has('local')) await ok(a.post(`/projects/${pid}/deploy-targets`, { data: { name: 'Local Hosting', protocol: 'local' } }), 'local target');
  if (!have.has('sftp')) {
    const ip = process.env.SFTP_HOST;
    if (!ip) throw new Error('set SFTP_HOST (and SFTP_PASSWORD) to the capture SFTP server — see sftp-up.sh');
    // It goes into a root shell in the slot's container below: an IPv4 address, nothing else.
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error(`SFTP_HOST must be the SFTP container's IPv4 address, not "${ip}"`);
    // A studio hostname for the server, in the slot container's own hosts file, so the editor shows a name, not an IP.
    const host = 'files.northwindstudio.com';
    const added = spawnSync('docker', ['exec', '-u', 'root', CONTAINER, 'sh', '-c', `grep -q ' ${host}$' /etc/hosts || echo '${ip} ${host}' >> /etc/hosts`]);
    if (added.status !== 0) throw new Error(`hosts entry: ${added.stderr}`);
    await ok(a.post(`/projects/${pid}/deploy-targets`, { data: { name: 'Studio server', protocol: 'sftp', host, port: Number(process.env.SFTP_PORT ?? 22), user: 'northwind', password: process.env.SFTP_PASSWORD, remoteDir: '/upload/northwind' } }), 'sftp target');
  }
  let git = items.find((t) => t.protocol === 'git');
  if (!git) git = (await ok(a.post(`/projects/${pid}/deploy-targets`, { data: { name: 'GitHub Pages demo', protocol: 'git', repoUrl: 'https://github.com/northwind-studio/northwind-studio.github.io.git', branch: 'main', token: `github_pat_${randomBytes(20).toString('hex')}`, demo: true } }), 'git target')).target;
  const deployed = new Date(Date.now() - 2 * DAY - 5 * 3_600_000).toISOString();
  sql('sitewright.db', [{ sql: "UPDATE content SET data = json_set(data, '$.lastDeployedAt', ?) WHERE project_id = ? AND kind = 'deploy_target' AND entity_id = ?", args: [deployed, pid, git.id] }]);
  console.log('targets: local, sftp, git (demo copy)');
}

// ── custom domains: the primary verified, `www` verified, a new one waiting for its DNS record ─────────────
async function domains() {
  const { items = [] } = await ok(a.get(`/projects/${pid}/domains`), 'domains');
  const want = [['northwindstudio.com', true], ['www.northwindstudio.com', true], ['northwind.studio', false]];
  for (const [host, verify] of want) {
    let d = items.find((x) => x.host === host);
    if (!d) d = (await ok(a.post(`/projects/${pid}/domains`, { data: { host } }), `claim ${host}`)).domain;
    if (verify && !d.verifiedAt) await ok(a.post(`/projects/${pid}/domains/${d.id}/force-verify`, { data: {} }), `verify ${host}`);
  }
  console.log('domains: 2 verified, 1 pending');
}

// ── a page with oversized images, for the Page Audit's own image check ──────────────────────────────────
// A CSS background and two plain <img>s without a srcset, each shown far smaller than the file: what Lighthouse
// misses and the audit lists.
async function audit() {
  const source = `<section class="mx-auto max-w-5xl px-6 py-20">
  <h1 class="text-4xl font-bold tracking-tight">Press kit</h1>
  <p class="mt-4 max-w-2xl text-lg opacity-70">Logos, photos and a short studio profile for journalists and partners.</p>
  <div class="mt-10 grid gap-6 sm:grid-cols-3">
    <div class="h-40 rounded-2xl bg-[url(/media/example/0Kt7or-proj-flint.png)] bg-cover bg-center"></div>
    <img src="/media/example/rSb3Dh-team-ines.png" alt="Inés Romero" class="h-40 w-40 rounded-2xl object-cover">
    <img src="/media/example/l5o6Jm-brand-icon.png" alt="Northwind mark" class="h-20 w-20">
  </div>
</section>`;
  await ok(a.put(`/projects/${pid}/content/page/press`, { data: { id: 'press', path: 'press', title: 'Press kit', status: 'published', data: {}, source } }), 'press page');
  console.log('audit: press page with oversized images');
}

// ── a DEMO COPY of Northwind for the shop and booking videos ─────────────────────────────────────────
// A demo copy answers checkout and bookings in the page (packages/blocks/src/demo-runtime.ts), so the videos show the
// real flow with nothing sent anywhere. It keeps only checkout and order-form channels, so the shop gains a checkout
// channel, and a "Book a call" page carries the booking widget. Deployed to the throwaway SFTP server (`targets`
// first); `demo-serve.sh` then serves those files on this machine for the scenes.
async function demo() {
  const { item } = await ok(a.get(`/projects/${pid}/content/settings/settings`), 'settings');
  const shop = item.website.shop;
  // The buyer comes back to a thank-you page that reads the order (`{{sw-order-status}}`).
  const checkout = { kind: 'checkout', key: 'card', gatewayId: GATEWAY, email: 'orders@northwindstudio.com', returnPath: '/thank-you/', fields: [{ key: 'name', type: 'text', required: true }, { key: 'mail', type: 'email', required: true }, { key: 'address', type: 'textarea', required: true }] };
  await patchWebsite({ shop: { ...shop, enabled: true, currency: { position: 'before', decimals: 2, ...shop.currency, code: 'USD' }, channels: [checkout, ...shop.channels.filter((c) => c.kind !== 'checkout')] } });
  const thanks = `<section class="mx-auto max-w-2xl px-6 py-20 text-center">
  <span class="text-sm font-semibold uppercase tracking-[0.18em] text-primary">Order received</span>
  <h1 class="mt-4 text-4xl font-bold tracking-tight">Thank you!</h1>
  <p class="mt-4 text-lg opacity-70">Your merch is on its way to the print shop. A receipt is in your inbox.</p>
  <div class="mt-10 rounded-3xl border border-base-300 p-6 text-left shadow-xl">{{sw-order-status}}</div>
</section>`;
  await ok(a.put(`/projects/${pid}/content/page/thank-you`, { data: { id: 'thank-you', path: 'thank-you', title: 'Thank you', status: 'published', data: {}, source: thanks } }), 'thank-you page');
  // The checkout button and the new field read their labels from the catalog (`shop.<key>`).
  await patchWebsite({ translations: { 'shop.card': { en: 'Pay with card', de: 'Mit Karte bezahlen', es: 'Pagar con tarjeta' }, 'shop.mail': { en: 'Email', de: 'E-Mail', es: 'Correo electrónico' } } });
  const source = `<section class="mx-auto grid max-w-6xl gap-12 px-6 py-20 lg:grid-cols-[1fr_1.2fr]">
  <div>
    <span class="text-sm font-semibold uppercase tracking-[0.18em] text-primary">Book a call</span>
    <h1 class="mt-4 text-5xl font-bold tracking-tight">Thirty minutes, no slides.</h1>
    <p class="mt-6 text-lg leading-relaxed opacity-70">Tell us what you are building. We will tell you how we would approach it, what it costs and how long it takes. Free, and no follow-up spam.</p>
  </div>
  <div class="rounded-3xl border border-base-300 p-6 shadow-xl">{{sw-booking "discovery"}}</div>
</section>`;
  await ok(a.put(`/projects/${pid}/content/page/book`, { data: { id: 'book', path: 'book', title: 'Book a call', status: 'published', data: {}, source } }), 'book page');
  await ok(a.post(`/projects/${pid}/publish`, { data: {} }), 'publish');
  const { items } = await ok(a.get(`/projects/${pid}/deploy-targets`), 'targets');
  const target = items.find((t) => t.name === 'Studio server');
  if (!target) throw new Error('run the `targets` section first');
  if (!target.demo) await ok(a.put(`/projects/${pid}/deploy-targets/${target.id}`, { data: { demo: true, demoAck: true } }), 'demo on');
  const res = await a.post(`/projects/${pid}/deploy-targets/${target.id}/deploy/stream`, { data: {}, timeout: 600_000 });
  const text = await res.text();
  if (!/event: done/.test(text)) throw new Error(`demo deploy: ${res.status()} ${text.slice(-400)}`);
  console.log(`demo: deployed a demo copy to ${target.host}${target.remoteDir}`);
}

// ── a complete agency account: the studio's own identity filled in, and more client projects ──────────────
/** Renders small brand images in the browser (transparent PNGs): [{ name, html }] → { name: Buffer }. */
async function renderMarks(items) {
  const browser = await launch();
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  const out = {};
  for (const { name, html } of items) {
    await page.setContent(`<!doctype html><body style="margin:0;background:transparent">${html}</body>`);
    out[name] = await page.locator('body > *').first().screenshot({ omitBackground: true });
  }
  await browser.close();
  return out;
}
async function uploadTo(projectId, folder, name, buffer) {
  const item = (await ok(a.post(`/projects/${projectId}/media?folder=${folder}`, { multipart: { file: { name, mimeType: 'image/png', buffer } } }), `upload ${name}`)).item;
  return item.url ?? item.path;
}
const monogram = (letter, color) => `<div style="width:128px;height:128px;border-radius:30px;background:${color};display:grid;place-items:center;color:#fff;font:700 64px/1 system-ui,sans-serif">${letter}</div>`;
const CLIENTS = [
  ['Alpine Outfitters', 'alpine-outfitters', 'A', '#0f766e', 'https://alpineoutfitters.com'],
  ['Feld Coffee Roasters', 'feld-coffee', 'F', '#9a3412', 'https://feldcoffee.com'],
  ['Lumen Health', 'lumen-health', 'L', '#0369a1', 'https://lumenhealth.io'],
  ['Becker Legal', 'becker-legal', 'B', '#1e3a8a', 'https://becker-legal.de'],
  ['Ortiz Fitness', 'ortiz-fitness', 'O', '#be123c', 'https://ortizfitness.com'],
  ['Fieldnotes Podcast', 'fieldnotes', 'N', '#a16207', 'https://fieldnotes.fm'],
];

async function complete() {
  // The studio's own project, named and addressed as the studio.
  await ok(a.patch(`/projects/${pid}`, { data: { name: 'Northwind Web Studio' } }), 'rename');
  const { item } = await ok(a.get(`/projects/${pid}/content/settings/settings`), 'settings');
  const icon = item.identity.icon;
  const iconData = icon ? Buffer.from(await (await a.get(icon)).body()).toString('base64') : '';
  const word = (color) => `<div style="display:flex;align-items:center;gap:18px;padding:6px 10px;font:700 56px/1 system-ui,sans-serif;color:${color};letter-spacing:-.02em">${iconData ? `<img src="data:image/png;base64,${iconData}" style="width:64px;height:64px">` : ''}Northwind</div>`;
  const marks = await renderMarks([{ name: 'light', html: word('#0f172a') }, { name: 'dark', html: word('#ffffff') }]);
  const logoLight = await uploadTo(pid, 'Brand', 'northwind-wordmark-on-light.png', marks.light);
  const logoDark = await uploadTo(pid, 'Brand', 'northwind-wordmark-on-dark.png', marks.dark);
  await ok(a.put(`/projects/${pid}/content/settings/settings?merge=1`, { data: { identity: {
    logoLight, logoDark,
    mapUrl: 'https://maps.google.com/maps?q=548+Market+St,+San+Francisco&output=embed',
    bookingUrl: 'https://northwindstudio.com/book/',
    colors: { ...item.identity.colors, sand: '#f5efe6' },
    cssTokens: { 'gradient-hero': 'linear-gradient(135deg, #4f46e5 0%, #0ea5e9 100%)', 'shadow-card': '0 24px 60px -24px rgb(15 23 42 / 0.35)' },
  } } }), 'identity');
  await patchWebsite({
    siteUrl: 'https://northwindstudio.com',
    redirects: [{ from: '/portfolio', to: '/work/', status: 301 }, { from: '/team', to: '/about/', status: 301 }],
    security: { enabled: true, useEmail: true, expiryYears: 1 },
  });
  // French was added (and its catalog never translated) by the add-language video; that video adds it again itself.
  await a.delete(`/projects/${pid}/locales/fr`);
  await ok(a.put(`/projects/${pid}/content/page/case-study?merge=1`, { data: { id: 'case-study', description: 'How we relaunched Alpine Outfitters in six weeks: a new storefront, three languages and online fitting appointments.' } }), 'case-study description');
  // The agency's other clients, each with its own mark and address.
  const { projects: all } = await ok(a.get('/projects'), 'projects');
  for (const [name, slug, letter, color, url] of CLIENTS) {
    let project = all.find((p) => p.slug === slug);
    if (!project) project = (await ok(a.post('/projects', { data: { name, slug } }), `project ${slug}`)).project;
    const mark = (await renderMarks([{ name: 'm', html: monogram(letter, color) }])).m;
    const markUrl = await uploadTo(project.id, 'Brand', `${slug}-mark.png`, mark);
    await ok(a.put(`/projects/${project.id}/content/settings/settings?merge=1`, { data: { identity: { name, icon: markUrl, logo: markUrl }, website: { siteUrl: url } } }), `identity ${slug}`);
  }
  console.log(`complete: studio identity filled, ${CLIENTS.length} client projects`);
}

const sections = { stats, ranks, forms, orders, bookings, targets, domains, audit, demo, complete };
const wanted = process.argv.slice(2);
// No "all of them": their order matters, and some scenes must be filmed between them (README.md).
if (!wanted.length) throw new Error(`name the sections to run (${Object.keys(sections).join(', ')}); see the order in README.md`);
for (const name of wanted) {
  if (!sections[name]) throw new Error(`no section "${name}"`);
  await sections[name]();
}

// Batch 3: agents at work: the on-page AI Assistant (needs the slot's platform AI provider) and a real MCP session (way_agent).
import { spawnSync } from 'node:child_process';
import { ADMIN } from '../admin.mjs';
import { signedIn, glide, tap, typeSlowly, record, zoomOn, fastForward, api, ok, BASE, SLOT_CONTAINER } from '../lib.mjs';
import { EDITOR, VIDEO, browser, editor } from './common.mjs';

export const scenes = {};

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
    const forget = spawnSync('docker', ['exec', '-i', SLOT_CONTAINER, 'node', '-e',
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

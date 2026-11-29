// Shared helpers for the media capture: the browser, screenshots, and polished screen videos.
//
// Videos are Chrome's screencast frames (JPEG, with timestamps), resampled to a constant frame rate into a near-lossless
// H.264 source, then finished by OpenScreen (openscreen.mjs): the cursor drawn from the pointer log, zooms on the clicks
// and on the spans a scene marks, sped-up waits. The result is an MP4 (H.264), re-encoded for the web, with a poster.
// Needs ffmpeg with libx264 on the PATH (Debian `ffmpeg`).
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { polish } from './openscreen.mjs';

// Playwright from the editor's dependencies (the version the E2E suite uses).
const require = createRequire(new URL('../../apps/editor/package.json', import.meta.url));
const { chromium, request } = require('@playwright/test');

export const here = dirname(fileURLToPath(import.meta.url));
// The capture slot (`scripts/e2e-deploy.sh up`), never an instance with real projects on it: the scripts rename the
// platform, rebrand it, import and edit projects, and write into the slot's database through `docker exec`. So
// CAPTURE_BASE must be http://<the E2E host>:<a port of the slot pool>, and that port must be published by the slot's
// own container, `sitewright-api-<port>`, as e2e-deploy.sh names it.
function envPort(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a port number, not "${value}"`);
  return Number(value);
}
const SLOT_HOST = process.env.SW_E2E_HOST || 'dind.local';
const [SLOT_MIN, SLOT_MAX] = [envPort('SW_E2E_PORT_MIN', 2005), envPort('SW_E2E_PORT_MAX', 2010)];
if (!process.env.CAPTURE_BASE) throw new Error(`set CAPTURE_BASE to the capture slot, e.g. http://${SLOT_HOST}:2008 (see README.md)`);
const slotUrl = new URL(process.env.CAPTURE_BASE);
const slotPort = Number(slotUrl.port);
if (slotUrl.protocol !== 'http:' || ![SLOT_HOST, '127.0.0.1', 'localhost'].includes(slotUrl.hostname) || !slotUrl.port || slotPort < SLOT_MIN || slotPort > SLOT_MAX) {
  throw new Error(`CAPTURE_BASE must be http://${SLOT_HOST}:<a slot port, ${SLOT_MIN}–${SLOT_MAX}>, not ${process.env.CAPTURE_BASE}`);
}
/** The slot's container: where seed-batch2.mjs and the assistant scene run their SQL. */
export const SLOT_CONTAINER = `sitewright-api-${slotPort}`;
const published = spawnSync('docker', ['port', SLOT_CONTAINER, '80/tcp'], { encoding: 'utf8' });
if (published.status !== 0 || !published.stdout.split('\n').some((line) => line.trim().endsWith(`:${slotPort}`))) {
  throw new Error(`no capture slot container ${SLOT_CONTAINER} publishes port ${slotPort}: start one with scripts/e2e-deploy.sh up`);
}
export const BASE = `${slotUrl.protocol}//${slotUrl.host}`;
export const SITES_DOMAIN = new URL(BASE).hostname;
export const OUT = process.env.CAPTURE_OUT ?? join(here, 'out');
export const W = 1440;
export const H = 900;
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
// The full Chromium build Playwright installs (`npx playwright install chromium`), not the headless shell: its screencast
// and font rendering are what the captures were tuned on.
const CHROME = process.env.CAPTURE_CHROME ?? chromium.executablePath();

mkdirSync(OUT, { recursive: true });

export async function launch() {
  return chromium.launch({
    ...(existsSync(CHROME) ? { executablePath: CHROME } : {}),
    // Sites are served at `<slug>.<sites domain>`; the DinD host has no wildcard DNS.
    // Site isolation off: the editor's sandboxed preview is otherwise an out-of-process iframe, and deviceScaleFactor
    // emulation does not reach it (it lays out at the wrong width, half-painted).
    args: [`--host-resolver-rules=MAP *.${SITES_DOMAIN} ${SITES_DOMAIN}`, '--hide-scrollbars', '--font-render-hinting=none', '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process'],
  });
}

/** A browser context signed in as `email` (a login, so the account must exist). */
export async function signedIn(browser, email, password, opts = {}) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: opts.width ?? W, height: opts.height ?? H },
    deviceScaleFactor: opts.scale ?? 2,
    colorScheme: opts.colorScheme ?? 'light',
    reducedMotion: opts.reducedMotion ?? 'no-preference',
  });
  // Headless Chromium has no GPU, so the editor would drop its frosted glass by itself (lib/render-mode.ts). Stills show
  // the product as it looks on a normal machine; `record()` switches the blur off for videos, where it costs ~25 fps.
  await context.addInitScript((m) => { try { localStorage.setItem('sw:render', m); } catch {} }, opts.render ?? 'gpu');
  const res = await context.request.post('/auth/login', { data: { email, password } });
  if (res.status() !== 200) throw new Error(`login ${email}: ${res.status()} ${await res.text()}`);
  return context;
}

/** An API request context signed in as `email`. */
export async function api(email, password) {
  const ctx = await request.newContext({ baseURL: BASE });
  const res = await ctx.post('/auth/login', { data: { email, password } });
  if (res.status() !== 200) throw new Error(`login ${email}: ${res.status()} ${await res.text()}`);
  return ctx;
}

/** Fails loudly on an unexpected status, with the body, so a seed never half-succeeds silently. */
export async function ok(resPromise, what, expected = [200, 201, 204]) {
  const res = await resPromise;
  if (!expected.includes(res.status())) throw new Error(`${what}: HTTP ${res.status()} ${(await res.text()).slice(0, 400)}`);
  const type = res.headers()['content-type'] ?? '';
  return type.includes('json') ? res.json() : res.text();
}

// ── the pointer ──────────────────────────────────────────────────────────────────────────────────
// Headless Chrome draws no pointer, and none is painted into the page: OpenScreen draws it in the finished video from
// the log kept here (where the pointer was, and when it clicked), gliding between the points as a hand would. The real
// mouse still moves, in a few steps, so hover effects fire on the way.
let pointer = { x: W / 2, y: H / 2 };
let take = null; // the recording in progress: { t0, viewport, events, zooms, speeds }

function log(x, y, click) {
  if (!take) return;
  take.events.push({ at: Date.now() - take.t0, x: Math.min(1, Math.max(0, x / take.viewport.width)), y: Math.min(1, Math.max(0, y / take.viewport.height)), ...(click ? { click: true } : {}) });
}

/** Moves the mouse, eased, to a point or to the middle of a locator. */
export async function glide(page, target, ms = 650) {
  let x, y;
  if (typeof target === 'object' && 'boundingBox' in target) {
    await target.scrollIntoViewIfNeeded().catch(() => {});
    const b = await target.boundingBox();
    if (!b) throw new Error('glide: the target has no box');
    x = b.x + b.width / 2;
    y = b.y + b.height / 2;
  } else {
    ({ x, y } = target);
  }
  const from = { ...pointer };
  log(from.x, from.y);
  const steps = Math.max(2, Math.round(ms / 45));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
    await page.waitForTimeout(ms / steps);
  }
  pointer = { x, y };
  log(x, y);
  return { x, y };
}

/** Glides to the target and clicks it. */
export async function tap(page, target, opts = {}) {
  const at = await glide(page, target, opts.ms);
  log(at.x, at.y, true);
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(opts.after ?? 350);
}

/**
 * Zooms the video in on a locator (or a box, in CSS px) from now until the returned function is called. `depth` is
 * OpenScreen's: 1 = 1.25×, 2 = 1.5×, 3 = 1.8×, 4 = 2.2×.
 */
export async function zoomOn(target, depth = 2) {
  if (!take) return () => {};
  const b = typeof target === 'object' && 'boundingBox' in target ? await target.boundingBox() : target;
  if (!b) throw new Error('zoomOn: the target has no box');
  const zoom = {
    startSec: (Date.now() - take.t0) / 1000,
    depth,
    focus: { cx: (b.x + b.width / 2) / take.viewport.width, cy: (b.y + b.height / 2) / take.viewport.height },
  };
  const t = take;
  return () => { zoom.endSec = (Date.now() - t.t0) / 1000; t.zooms.push(zoom); };
}

/** Plays the video `speed` times faster from now until the returned function is called (a wait, a build). */
export function fastForward(speed = 4) {
  if (!take) return () => {};
  const t = take;
  const startSec = (Date.now() - t.t0) / 1000;
  return () => t.speeds.push({ startSec, endSec: (Date.now() - t.t0) / 1000, speed });
}

/** Types like a person: a steady pace with a little jitter. */
export async function typeSlowly(page, text, delay = 55) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(delay + Math.round(Math.random() * 30));
  }
}

// ── screenshots ──────────────────────────────────────────────────────────────────────────────────
// The slots' aspect ratios, from the media_slots dataset files: a shot is framed at its slot's ratio, because the site
// shows each one `object-cover` in a box of that ratio and would crop anything else.
const RATIOS = {};
for (const f of ['media_slots.json', 'media_slots-features.json', 'media_slots-docs-a.json', 'media_slots-docs-b.json']) {
  const file = join(here, '..', 'datasets', f);
  if (!existsSync(file)) continue;
  for (const e of JSON.parse(readFileSync(file, 'utf8')).entries) {
    const [w, h] = String(e.values.ratio ?? '16x10').split('x').map(Number);
    RATIOS[e.id] = w / h;
  }
}
export const ratioOf = (slot) => RATIOS[slot] ?? 16 / 10;

/**
 * A clip (CSS px) around the union of `boxes`, padded, then widened or heightened about its centre to `ratio`, and kept
 * inside the viewport.
 */
export function frameAround(boxes, ratio, pad = 24, viewport = { width: 1600, height: 1000 }) {
  const x0 = Math.min(...boxes.map((b) => b.x)) - pad;
  const y0 = Math.min(...boxes.map((b) => b.y)) - pad;
  const x1 = Math.max(...boxes.map((b) => b.x + b.width)) + pad;
  const y1 = Math.max(...boxes.map((b) => b.y + b.height)) + pad;
  let w = x1 - x0;
  let h = y1 - y0;
  if (w / h < ratio) w = h * ratio;
  else h = w / ratio;
  if (w > viewport.width) { w = viewport.width; h = w / ratio; }
  if (h > viewport.height) { h = viewport.height; w = h * ratio; }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const x = Math.max(0, Math.min(viewport.width - w, cx - w / 2));
  const y = Math.max(0, Math.min(viewport.height - h, cy - h / 2));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

/** A PNG of the viewport (or of `clip`, in CSS px) into OUT/<slot>.png. */
export async function shot(page, slot, opts = {}) {
  // `around`: locators to frame, at the slot's ratio (`pad` px of margin).
  if (opts.around) {
    const boxes = [];
    for (const l of opts.around) { const b = await l.boundingBox(); if (b) boxes.push(b); }
    if (!boxes.length) throw new Error(`${slot}: nothing to frame`);
    opts = { ...opts, clip: frameAround(boxes, ratioOf(slot), opts.pad ?? 24, page.viewportSize()) };
  }
  const path = join(OUT, `${slot}.png`);
  await page.screenshot({ path, type: 'png', ...(opts.clip ? { clip: opts.clip } : {}), ...(opts.fullPage ? { fullPage: true } : {}) });
  console.log(`  ✓ ${slot}.png`);
  return path;
}

// ── screen videos ────────────────────────────────────────────────────────────────────────────────
/** Runs ffmpeg; rejects with its exit code. `input`, when given, is written to its stdin by the caller. */
function ffmpeg(args, input = false) {
  const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', ...args], { stdio: [input ? 'pipe' : 'ignore', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`)))));
  return { stdin: ff.stdin, done };
}

/**
 * Starts recording the page: the viewport, at its device pixels. Returns `stop(opts)`, which writes OUT/<slot>.mp4 and
 * OUT/<slot>-poster.jpg, plus OUT/review/<slot>-sheet.png (a contact sheet to look at before uploading).
 *   opts.hold        ms to hold the last frame, so the loop's seam is not an abrupt cut (default 600)
 *   opts.clickZooms  zoom on the clicks as well as on the zoomOn() spans (default true)
 *   opts.posterAt    the poster's time in the finished video, in seconds (default: its last frame)
 *   opts.look        OpenScreen settings over openscreen.mjs's LOOK
 *   opts.fps         the finished frame rate, 24, 30 or 60 (default 60; a long video is lighter at 30)
 *   opts.crf         the web encode's quality, x264 CRF (default 26)
 */
export async function record(page, slot) {
  const cdp = await page.context().newCDPSession(page);
  const viewport = page.viewportSize();
  const scale = await page.evaluate(() => devicePixelRatio);
  const frames = [];
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    frames.push({ t: metadata.timestamp, data: Buffer.from(data, 'base64') });
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: Math.round(viewport.width * scale), maxHeight: Math.round(viewport.height * scale), everyNthFrame: 1 });
  // The first frame arrives a moment after the start; the take's clock starts with it, so the log and the video agree.
  for (let i = 0; i < 100 && frames.length === 0; i++) await page.waitForTimeout(20);
  if (frames.length === 0) throw new Error(`${slot}: no frames`);
  const t0 = frames[0].t;
  take = { t0: t0 * 1000, viewport, events: [], zooms: [], speeds: [] };
  log(pointer.x, pointer.y);
  return async function stop(opts = {}) {
    await page.waitForTimeout(opts.hold ?? 600);
    log(pointer.x, pointer.y);
    const t1 = Date.now() / 1000;
    const done = take;
    take = null;
    await cdp.send('Page.stopScreencast').catch(() => {});
    await cdp.detach().catch(() => {});
    // A constant 30 fps, each tick showing the newest frame Chrome had painted by then. Near-lossless: OpenScreen zooms
    // into it, so its detail is what a zoom shows.
    const fps = 30;
    const work = join(OUT, 'work');
    mkdirSync(work, { recursive: true });
    const source = join(work, `${slot}-source.mp4`);
    const w = Math.round(viewport.width * scale / 2) * 2;
    const h = Math.round(viewport.height * scale / 2) * 2;
    const enc = ffmpeg(['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0',
      '-vf', `scale=${w}:${h}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '10', '-an', source], true);
    let i = 0;
    for (let t = t0; t <= t1; t += 1 / fps) {
      while (i + 1 < frames.length && frames[i + 1].t <= t) i++;
      if (!enc.stdin.write(frames[i].data)) await new Promise((r) => enc.stdin.once('drain', r));
    }
    enc.stdin.end();
    await enc.done;
    console.log(`  · ${slot}: ${(t1 - t0).toFixed(1)} s, ${frames.length} frames (${(frames.length / (t1 - t0)).toFixed(1)} fps painted), ${done.events.length} pointer events, ${done.zooms.length} zooms`);
    // The take, kept beside its source: `node refinish.mjs <slot>` finishes it again (a new look) without re-recording.
    const saved = { events: done.events, zooms: done.zooms, speeds: done.speeds, opts: { clickZooms: opts.clickZooms, look: opts.look, crf: opts.crf, fps: opts.fps, posterAt: opts.posterAt } };
    writeFileSync(join(work, `${slot}-take.json`), `${JSON.stringify(saved)}\n`);
    return finish(slot, saved);
  };
}

/** Finishes a recorded take (OUT/work/<slot>-source.mp4 + its take): OpenScreen, the web encode, the poster. */
export async function finish(slot, take) {
  const work = join(OUT, 'work');
  const source = join(work, `${slot}-source.mp4`);
  const opts = take.opts ?? {};
  const polished = join(work, `${slot}-openscreen.mp4`);
  const result = await polish({ source, title: slot, events: take.events, zooms: take.zooms, speeds: take.speeds, clickZooms: opts.clickZooms ?? true, look: opts.look, out: polished, fps: opts.fps ?? 60 });
  const path = join(OUT, `${slot}.mp4`);
  await ffmpeg(['-i', polished, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(opts.crf ?? 26), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', path]).done;
  const poster = join(OUT, `${slot}-poster.jpg`);
  // At most 1920 px wide: it only stands in until the video plays (and the platform re-encodes JPEGs wider than 2400).
  await ffmpeg([...(opts.posterAt != null ? ['-ss', String(opts.posterAt)] : ['-sseof', '-0.1']), '-i', path, '-frames:v', '1', '-vf', "scale='min(1920,iw)':-2", '-q:v', '3', poster]).done;
  mkdirSync(join(OUT, 'review'), { recursive: true });
  const sheet = polished.replace(/\.mp4$/, '-sheet.png');
  if (existsSync(sheet)) writeFileSync(join(OUT, 'review', `${slot}-sheet.png`), readFileSync(sheet));
  rmSync(polished, { force: true });
  console.log(`  ✓ ${slot}.mp4  ${result.autoZooms} click zooms`);
  return { path, poster };
}

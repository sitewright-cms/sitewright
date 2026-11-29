// Polishes a screen video with OpenScreen (https://github.com/getopenscreen/openscreen, MIT): a clean cursor drawn from
// the script's pointer log, zooms on the clicks and on the spans a scene asks for, sped-up waits, and the export.
//
// OpenScreen runs as an MCP server on stdio (`openscreen mcp`). It is an Electron app, so it needs an X display (Xvfb)
// and, to export without a GPU, a software Vulkan driver (Mesa's lavapipe, Debian `mesa-vulkan-drivers`).
//
// `setup-openscreen.sh` puts the pinned release in .tools/ (git-ignored), where this looks by default:
//   OPENSCREEN=/path/to/squashfs-root/openscreen   (the AppImage, extracted with --appimage-extract)
//   OPENSCREEN_HOME=/path/to/state                 (its settings and project list; kept out of the real home)
//   DISPLAY=:97                                    (an Xvfb screen)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOLS = join(dirname(fileURLToPath(import.meta.url)), '.tools', 'openscreen');
const BIN = process.env.OPENSCREEN ?? join(TOOLS, 'squashfs-root', 'openscreen');
const HOME = process.env.OPENSCREEN_HOME ?? join(TOOLS, 'home');

function server() {
  mkdirSync(HOME, { recursive: true });
  const child = spawn(BIN, ['--no-sandbox', 'mcp'], {
    // DO_NOT_TRACK: OpenScreen's anonymous daily usage ping stays off.
    env: { ...process.env, HOME, XDG_CONFIG_HOME: `${HOME}/.config`, DISPLAY: process.env.DISPLAY ?? ':97', DO_NOT_TRACK: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  let id = 0;
  const pending = new Map();
  child.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id != null && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    }
  });
  child.stderr.on('data', (d) => { if (process.env.OPENSCREEN_DEBUG) process.stderr.write(d); });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const m = ++id;
    pending.set(m, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m, method, params })}\n`);
    exited.then((code) => reject(new Error(`openscreen exited (${code}) during ${method}`)));
  });
  return {
    async init() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'sitewright-capture', version: '1' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    /** Calls a tool; returns its JSON answer (or the raw content when it is not JSON). Throws on a tool error. */
    async call(name, args = {}) {
      const msg = await rpc('tools/call', { name, arguments: args });
      if (msg.error) throw new Error(`${name}: ${JSON.stringify(msg.error)}`);
      const { content = [], isError } = msg.result;
      const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      if (isError) throw new Error(`${name}: ${text.slice(0, 600)}`);
      const images = content.filter((c) => c.type === 'image');
      if (images.length) return { text, images };
      try { return JSON.parse(text); } catch { return text; }
    },
    close() { child.stdin.end(); setTimeout(() => child.kill('SIGTERM'), 500).unref(); },
  };
}

// The look on the website: the video fills the page's own browser-window frame, so no wallpaper, padding, corners or
// shadow of OpenScreen's. A cursor about twice the system size, which reads at the ~640 px the site shows a video at.
// No click "impact": it jolts the whole frame on each click, and with no padding that shows the backdrop at the edges
// for a few frames. The backdrop is a quiet neutral in case anything ever does.
export const LOOK = {
  wallpaper: '#f1f5f9',
  padding: 0,
  borderRadius: 0,
  shadowIntensity: 0,
  motionBlurAmount: 0.25,
  cursor: { show: true, size: 2.4, smoothing: 0.3, motionBlur: 0.3, clickBounce: 1, clickImpact: false },
};

/**
 * Makes `out` (MP4, H.264) from the raw video `source`:
 *   events  the pointer, [{ at: ms into the video, x, y (0–1 of the frame), click? }]
 *   zooms   [{ startSec, endSec, focus: { cx, cy }, depth (1–6) }], placed before the click zooms, which fill the gaps
 *   speeds  [{ startSec, endSec, speed }]
 * Writes `<out>-sheet.png`, a contact sheet of the result, for review. Returns what OpenScreen reported.
 */
export async function polish({ source, title, events, zooms = [], speeds = [], clickZooms = true, look = {}, out, fps = 60 }) {
  const os = server();
  try {
    await os.init();
    const { projectId } = await os.call('createProject', { videoPath: source, title });
    // The scene's own zooms go first: the pointer track then plans zooms on its clicks only where none is.
    if (clickZooms && zooms.length) await os.call('addZooms', { projectId, regions: zooms });
    const pointer = await os.call('setPointerTrack', { projectId, events, recordingStartedAt: 0 });
    if (!clickZooms) {
      // A scene that frames everything itself: the click zooms come back out, then its own go in.
      const doc = await os.call('getCurrentDocument', { projectId });
      for (const z of doc.zoomRanges ?? []) await os.call('removeModifier', { projectId, id: z.id });
      if (zooms.length) await os.call('addZooms', { projectId, regions: zooms });
    }
    for (const s of speeds) await os.call('addSpeed', { projectId, ...s });
    await os.call('setEditorSettings', { projectId, ...LOOK, ...look, cursor: { ...LOOK.cursor, ...(look.cursor ?? {}) } });
    const exported = await os.call('exportVideo', { projectId, path: out, quality: 'good', fps });
    const sheet = await os.call('getContactSheet', { projectId, count: 24 });
    if (sheet.images?.[0]) writeFileSync(out.replace(/\.mp4$/, '-sheet.png'), Buffer.from(sheet.images[0].data, 'base64'));
    return { projectId, autoZooms: clickZooms ? pointer.autoZoomsAdded : 0, exported };
  } finally {
    os.close();
  }
}

// Uploads the captures in out/ to the SiteWright website project and fills its `media_slots` entries: a slot's image,
// or its video and poster. It runs against the instance that holds the website project (the captures come from a
// throwaway capture slot), as an account that edits it, signed in in the browser: put that session's Cookie header in
// a file outside the repo.
//
//   CAPTURE_UPLOAD_BASE=https://<instance> CAPTURE_UPLOAD_PROJECT=<project id> CAPTURE_UPLOAD_COOKIE=<cookie file> \
//     node upload.mjs [slot…]
//
// `uploaded.json` remembers what went up: a capture that changed REPLACES its asset's bytes in place (same id, same
// address), an unchanged one is skipped. Asset ids survive a project export and import, so it stays valid when the
// project moves to another instance.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.CAPTURE_OUT ?? join(here, 'out');

const BASE = process.env.CAPTURE_UPLOAD_BASE?.replace(/\/$/, '');
const PROJECT = process.env.CAPTURE_UPLOAD_PROJECT;
const COOKIE_FILE = process.env.CAPTURE_UPLOAD_COOKIE;
if (!BASE || !PROJECT || !COOKIE_FILE) {
  console.error('set CAPTURE_UPLOAD_BASE, CAPTURE_UPLOAD_PROJECT and CAPTURE_UPLOAD_COOKIE (see the header of upload.mjs)');
  process.exit(2);
}
// The cookie is a signed-in session: never over plain http (bar this machine), and kept readable by its owner only.
const target = new URL(BASE);
if (target.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
  console.error(`CAPTURE_UPLOAD_BASE must be https: the session cookie would travel in the clear to ${target.host}`);
  process.exit(2);
}
if (statSync(COOKIE_FILE).mode & 0o077) console.error(`warning: ${COOKIE_FILE} is readable by others; chmod 600 it`);
const cookie = readFileSync(COOKIE_FILE, 'utf8').trim();
const FOLDER = 'docs';
const DATASET = 'media_slots';
const MANIFEST = join(here, 'uploaded.json');
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
// Slots that show another slot's capture.
const ALIAS = { doc_inline_editing: 'doc_client_editing', doc_booking_widget: 'feat_booking_widget' };

async function call(method, path, { body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, { method, headers: { cookie, origin: BASE, ...headers }, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
}

async function send(path, method, file) {
  const form = new FormData();
  const type = file.endsWith('.png') ? 'image/png' : file.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4';
  form.append('file', new Blob([readFileSync(file)], { type }), basename(file));
  return (await call(method, path, { body: form })).item;
}

// The project's assets: a manifest entry only counts if its asset is here (the manifest is keyed by file name, and its
// ids stay valid when the project is exported and imported elsewhere, but not on another project).
const present = new Set((await call('GET', `/projects/${PROJECT}/media`)).items.map((asset) => asset.id));

/** The asset address for a capture file, uploading or replacing it as needed. */
async function put(file) {
  const name = basename(file);
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  const known = manifest[name] && present.has(manifest[name].id) ? manifest[name] : undefined;
  if (known?.sha === sha) return known.url;
  const item = known
    ? await send(`/projects/${PROJECT}/media/${encodeURIComponent(known.id)}/content`, 'PUT', file)
    : await send(`/projects/${PROJECT}/media?folder=${FOLDER}`, 'POST', file);
  present.add(item.id);
  manifest[name] = { id: item.id, url: item.url ?? item.path, sha };
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`  ${known ? 'replaced' : 'uploaded'} ${name} → ${manifest[name].url}`);
  return manifest[name].url;
}

const only = new Set(process.argv.slice(2));
const { items } = await call('GET', `/projects/${PROJECT}/content/entry?dataset=${DATASET}`);
let [filled, updated] = [0, 0];
const missing = [];
for (const { id } of items) {
  if (only.size && !only.has(id)) continue;
  // The stored entry and its version: the write below is refused (409) if someone edited it in the meantime.
  const { item: entry, version } = await call('GET', `/projects/${PROJECT}/content/entry/${encodeURIComponent(id)}?dataset=${DATASET}`);
  const src = ALIAS[id] ?? id;
  const values = { ...entry.values };
  if (values.kind === 'video' && existsSync(join(OUT, `${src}.mp4`))) {
    values.video = await put(join(OUT, `${src}.mp4`));
    if (existsSync(join(OUT, `${src}-poster.jpg`))) values.poster = await put(join(OUT, `${src}-poster.jpg`));
  } else if (values.kind === 'image' && existsSync(join(OUT, `${src}.png`))) {
    values.image = await put(join(OUT, `${src}.png`));
  } else {
    missing.push(id);
    continue;
  }
  filled++;
  if (JSON.stringify(values) === JSON.stringify(entry.values)) continue;
  updated++;
  await call('PUT', `/projects/${PROJECT}/content/entry/${encodeURIComponent(id)}`, {
    body: JSON.stringify({ ...entry, values }),
    headers: { 'content-type': 'application/json', ...(version ? { 'if-match': version } : {}) },
  });
  console.log(`  ${id}: entry updated`);
}
console.log(`${filled} slots have a capture, ${updated} entries updated`);
if (missing.length) console.log(`no capture in out/ for: ${missing.join(', ')}`);

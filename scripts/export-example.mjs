#!/usr/bin/env node
// Export showcase project(s) as UNPACKED seed bundles committed under apps/api/example_projects/
// (<slug>/manifest.json + bundle.json + media/<assetId>/<file>). First boot imports every bundle in
// that folder — so THIS script is how a showcase gets refreshed after editing it in the app.
//
// Modes:
//   node scripts/export-example.mjs --from-instance <baseUrl> <apiToken> <projectId>
//       Export a LIVE project (the normal maintenance loop: edit the showcase in the editor or via
//       an MCP agent on any instance, then re-export). The token needs content:read on the project.
//       The bundle lands under example_projects/<project slug>/.
//   node scripts/export-example.mjs --from-zip [export.zip]
//       Unpack a zip downloaded from the editor (settings menu → "Export project (.zip)") — the same export route,
//       signed in as yourself, so no access token has to be minted for a refresh. Without a path it takes THE zip
//       waiting in example_projects/: a fresh export is dropped there (git and the image build ignore *.zip, and
//       the first boot imports directories only) and stays there once it is integrated.
//       With several zips waiting it takes the newest export; an export OLDER than the committed bundle (a zip left
//       behind after a newer one landed) is refused unless its path is passed.
//   node scripts/export-example.mjs --check [export.zip]
//       Whether that zip differs from the committed bundle, and what changed. Exits 1 when it needs integrating,
//       0 when it is integrated already, older than the committed bundle, or no zip is waiting, 2 on an error.
//   node scripts/export-example.mjs --from-seed
//       Bootstrap a throwaway in-process instance (temp DB + temp media root) and re-export EVERY
//       project its seed produces — i.e. round-trip the committed bundles through import→export
//       (useful to normalize formatting or after an import-shape change).
//
// Requires apps/api to be BUILT (imports from dist). Output is deterministic per source project —
// re-exporting an unchanged project yields an identical bundle (asset ids live in the project).
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile, copyFile, readFile, readdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = join(ROOT, 'apps/api');
const OUT_ROOT = join(API, 'example_projects');

// The fetched zip is REMOTE data: its entry paths and the bundle's slug feed a recursive rm + file
// writes on the DEV MACHINE, so confine them exactly like the server's MediaStorage.importAssetFile
// does — charset-checked segments (no dot-segments/dotfiles) and a resolved-path prefix check.
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function confinedDest(outDir, assetId, rel) {
  const segments = [assetId, ...rel.split('/')];
  for (const seg of segments) {
    if (!SEGMENT_RE.test(seg) || seg === '.' || seg === '..') throw new Error(`unsafe media path segment "${seg}" in export`);
  }
  const dest = join(outDir, 'media', ...segments);
  if (!resolve(dest).startsWith(resolve(outDir) + sep)) throw new Error(`media path escapes the bundle dir: ${assetId}/${rel}`);
  return dest;
}

const mode = process.argv[2];
if (!['--from-instance', '--from-zip', '--check', '--from-seed'].includes(mode)) {
  console.error('usage: export-example.mjs --from-instance <baseUrl> <apiToken> <projectId> | --from-zip [export.zip] | --check [export.zip] | --from-seed');
  process.exit(2);
}

/** Write one project's manifest + bundle + media files into example_projects/<slug> (replacing it). */
async function writeBundleDir({ manifest, bundle, mediaFiles }) {
  const slug = bundle.project.slug;
  if (!SLUG_RE.test(slug)) throw new Error(`refusing to write bundle for unsafe project slug "${slug}"`);
  const out = join(OUT_ROOT, slug);
  // Every media path is checked BEFORE the committed bundle is removed: a bad entry must leave it intact.
  const targets = mediaFiles.map((file) => ({ ...file, dest: confinedDest(out, file.assetId, file.rel) }));
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'media'), { recursive: true });
  // Pretty-printed so PR diffs to a showcase stay reviewable (import parses either form).
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(join(out, 'bundle.json'), JSON.stringify(bundle, null, 2) + '\n');
  let files = 0;
  for (const { read, dest } of targets) {
    await mkdir(dirname(dest), { recursive: true });
    await read(dest);
    files++;
  }
  console.log(`wrote ${out}: ${Object.entries(manifest.counts).map(([k, v]) => `${k}=${v}`).join(' ')}, ${files} media files`);
}

/** An export zip (from the export route) as the manifest, bundle and media files {@link writeBundleDir} writes. */
async function unpackExportZip(buf) {
  const { default: JSZip } = await import(join(API, 'node_modules/jszip/lib/index.js'));
  const zip = await JSZip.loadAsync(buf);
  // Schema-validate the remote documents (same schemas the first-boot loader applies) — a tampered
  // export must fail here, before anything touches the filesystem.
  const { ExportManifestSchema, ProjectExportBundleSchema } = await import(join(ROOT, 'packages/schema/dist/index.js'));
  const document = (name) => {
    const entry = zip.file(name);
    if (!entry) throw new Error(`not a SiteWright project export: the zip has no ${name}`);
    return entry.async('string');
  };
  const manifest = ExportManifestSchema.parse(JSON.parse(await document('manifest.json')));
  const bundle = ProjectExportBundleSchema.parse(JSON.parse(await document('bundle.json')));
  // The notes for agents are the authors' working conventions, not part of the example: this file is public, and
  // every new installation would hand them to its agents.
  delete bundle.agentNotes;
  const mediaFiles = [];
  zip.forEach((path, entry) => {
    const m = /^media\/([^/]+)\/(.+)$/.exec(path);
    if (!m || entry.dir) return;
    const bytes = () => entry.async('nodebuffer');
    mediaFiles.push({ assetId: m[1], rel: m[2], bytes, read: async (dest) => writeFile(dest, await bytes()) });
  });
  return { manifest, bundle, mediaFiles };
}

/** The manifest of a zip, or undefined when it is not a SiteWright project export. */
async function zipManifest(zipPath) {
  try {
    return (await unpackExportZip(await readFile(zipPath))).manifest;
  } catch {
    return undefined;
  }
}

/**
 * The export waiting in example_projects/ (the drop-in): the NEWEST by its own `exportedAt`, since a second
 * download lands beside the first (`sitewright-export (1).zip`). Undefined when no zip is waiting. Matches
 * `.zip` exactly, as the git and docker ignore rules do.
 */
async function waitingZip() {
  const zips = (await readdir(OUT_ROOT, { withFileTypes: true }))
    .filter((e) => e.isFile() && e.name.endsWith('.zip'))
    .map((e) => join(OUT_ROOT, e.name));
  if (zips.length <= 1) return zips[0];
  const dated = [];
  for (const path of zips) {
    const manifest = await zipManifest(path);
    if (manifest) dated.push({ path, at: manifest.exportedAt });
    else console.error(`skipping ${path}: not a SiteWright project export`);
  }
  if (!dated.length) throw new Error('none of the zips in example_projects/ is a SiteWright project export');
  dated.sort((a, b) => b.at.localeCompare(a.at));
  if (dated.length > 1) console.error(`using the newest export, ${dated[0].path}; the older ${dated.slice(1).map((d) => d.path).join(', ')} can be deleted`);
  return dated[0].path;
}

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

/** What differs between two documents, as `path: +added −removed ~changed (ids)` lines; arrays are keyed by id. */
function documentChanges(before, after, path = '') {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const keyed = (items) => new Map(items.map((item, i) => [String(item?.id ?? item?.slug ?? i), JSON.stringify(item)]));
    const [a, b] = [keyed(before), keyed(after)];
    const added = [...b.keys()].filter((k) => !a.has(k));
    const removed = [...a.keys()].filter((k) => !b.has(k));
    const changed = [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k));
    const tally = [added.length && `+${added.length}`, removed.length && `−${removed.length}`, changed.length && `~${changed.length}`].filter(Boolean);
    const ids = [...added, ...changed, ...removed];
    if (!tally.length) return [`${path}: reordered`];
    return [`${path}: ${tally.join(' ')} (${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', …' : ''})`];
  }
  const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (plain(before) && plain(after) && path.split('.').length < 3) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((k) => documentChanges(before[k], after[k], path ? `${path}.${k}` : k));
  }
  return [`${path}: changed`];
}

/** The manifest fields that describe the export itself rather than the project: never a change to integrate. */
const EXPORT_ONLY = new Set(['exportedAt', 'app', 'counts']);
const withoutExportFields = (manifest) => Object.fromEntries(Object.entries(manifest).filter(([key]) => !EXPORT_ONLY.has(key)));

/**
 * How the export in `zipPath` relates to the committed bundle of its project: what differs (empty = integrated
 * already), and whether it is OLDER than the committed one (a zip left in place after a newer bundle landed,
 * which must not roll it back).
 */
async function zipStatus(zipPath) {
  const { manifest, bundle, mediaFiles } = await unpackExportZip(await readFile(zipPath));
  const dir = join(OUT_ROOT, bundle.project.slug);
  const committed = await readFile(join(dir, 'bundle.json'), 'utf8').catch(() => undefined);
  if (committed === undefined) {
    const others = (await readdir(OUT_ROOT, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    return { changes: [`a NEW bundle "${bundle.project.slug}" next to ${others.join(', ') || 'none'}: the first boot would import every one`], stale: false };
  }
  const committedManifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  const changes = [
    ...documentChanges({ manifest: withoutExportFields(committedManifest) }, { manifest: withoutExportFields(manifest) }),
    ...(committed === JSON.stringify(bundle, null, 2) + '\n' ? [] : documentChanges(JSON.parse(committed), bundle)),
  ];
  const shipped = new Map();
  for (const entry of await readdir(join(dir, 'media'), { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) shipped.set(join(entry.parentPath, entry.name).slice(join(dir, 'media').length + 1).split(sep).join('/'), entry);
  }
  const media = { added: [], removed: [], changed: [] };
  for (const { assetId, rel, bytes } of mediaFiles) {
    const key = `${assetId}/${rel}`;
    const entry = shipped.get(key);
    shipped.delete(key);
    if (!entry) media.added.push(key);
    else if (sha(await bytes()) !== sha(await readFile(join(entry.parentPath, entry.name)))) media.changed.push(key);
  }
  media.removed.push(...shipped.keys());
  for (const [kind, files] of Object.entries(media)) if (files.length) changes.push(`media files ${kind}: ${files.join(', ')}`);
  const stale = changes.length > 0 && manifest.exportedAt <= committedManifest.exportedAt;
  return { changes, stale, exportedAt: manifest.exportedAt, committedAt: committedManifest.exportedAt };
}

if (mode === '--from-instance') {
  // Token via argv OR the SW_EXPORT_TOKEN env var (pass "-" as the token arg) — env keeps the
  // bearer out of `ps`/shell history.
  const [baseUrl, tokenArg, projectId] = process.argv.slice(3);
  const token = tokenArg === '-' ? process.env.SW_EXPORT_TOKEN : tokenArg;
  if (!baseUrl || !token || !projectId) {
    console.error('usage: export-example.mjs --from-instance <baseUrl> <apiToken|- (SW_EXPORT_TOKEN)> <projectId>');
    process.exit(2);
  }
  // Use the real export route (zip), then unpack — exercises the exact production export path.
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/projects/${encodeURIComponent(projectId)}/export.zip`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error(`export failed: HTTP ${res.status} ${await res.text().catch(() => '')}`);
    process.exit(1);
  }
  await writeBundleDir(await unpackExportZip(Buffer.from(await res.arrayBuffer())));
} else if (mode === '--from-zip') {
  const given = process.argv[3];
  const zipPath = given ?? (await waitingZip());
  if (!zipPath) {
    console.error('no export zip to unpack: pass its path, or drop it into apps/api/example_projects/');
    process.exit(2);
  }
  const status = await zipStatus(zipPath);
  // An unchanged project still exports with a new `exportedAt`: leave the committed bundle untouched then.
  if (!status.changes.length) {
    console.log(`${zipPath}: integrated already (matches the committed bundle); nothing written`);
    process.exit(0);
  }
  if (status.stale) {
    const ages = `exported ${status.exportedAt}, the committed bundle ${status.committedAt}`;
    // The waiting zip is what a bare run picks up, so an old one must never roll the bundle back. A path passed
    // by hand is a deliberate choice: go ahead, but say what it does.
    if (!given) {
      console.error(`${zipPath} is OLDER than the committed bundle (${ages}): not integrating it. Delete it, or pass its path to roll back.`);
      process.exit(2);
    }
    console.error(`warning: ${zipPath} is older than the committed bundle (${ages}): this rolls it back`);
  }
  await writeBundleDir(await unpackExportZip(await readFile(zipPath)));
} else if (mode === '--check') {
  try {
    const zipPath = process.argv[3] ?? (await waitingZip());
    if (!zipPath) {
      console.log('no export zip waiting in apps/api/example_projects/');
      process.exit(0);
    }
    const status = await zipStatus(zipPath);
    if (!status.changes.length) {
      console.log(`${zipPath}: integrated already (matches the committed bundle)`);
      process.exit(0);
    }
    if (status.stale) {
      console.log(`${zipPath} is older than the committed bundle (exported ${status.exportedAt}, the committed bundle ${status.committedAt}): nothing to integrate; it can be deleted`);
      process.exit(0);
    }
    console.log(`${zipPath} differs from the committed bundle:\n${status.changes.map((c) => `  ${c}`).join('\n')}`);
    process.exit(1);
  } catch (err) {
    console.error(`check failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
} else {
  // --from-seed: throwaway in-process instance via seedInstance — which itself imports the
  // currently-committed bundles — re-exported with the same helpers the export route composes
  // (a genuine import→export round-trip; useful to normalize formatting or after a shape change).
  const { createDb, runMigrations } = await import(join(API, 'dist/db/client.js'));
  const { seedInstance } = await import(join(API, 'dist/seed.js'));
  const { ContentRepository } = await import(join(API, 'dist/repo/content.js'));
  const { buildExportManifest } = await import(join(API, 'dist/export/manifest.js'));
  const { collectExportMedia } = await import(join(API, 'dist/export/build-zip.js'));
  const { buildThumbSkipMap } = await import(join(API, 'dist/export/thumb-skip.js'));
  const { MediaStorage } = await import(join(API, 'dist/media/storage.js'));

  const work = await mkdtemp(join(tmpdir(), 'example-export-'));
  const mediaRoot = join(work, 'media');
  await mkdir(mediaRoot, { recursive: true });
  const { db, client } = await createDb(`file:${join(work, 'seed.db')}`);
  await runMigrations(db);
  await seedInstance({
    db,
    adminEmail: 'bundle-export@sitewright.example',
    adminPassword: 'bundle-export-only',
    mediaRoot,
    log: (m) => process.stderr.write(m + '\n'),
  });
  const projRows = await client.execute('SELECT id, name, slug FROM projects ORDER BY slug');
  if (!projRows.rows.length) { console.error('seed produced no projects'); process.exit(1); }
  const admin = await client.execute('SELECT id FROM users LIMIT 1');
  const version = JSON.parse(await readFile(join(API, 'package.json'), 'utf8')).version;
  const contentRepo = new ContentRepository(db);
  const storage = new MediaStorage(mediaRoot);
  for (const row of projRows.rows) {
    const project = { id: row.id, name: row.name, slug: row.slug };
    const ctx = { userId: admin.rows[0].id, projectId: project.id, role: 'owner' };
    const bundle = await contentRepo.assembleExportBundle(ctx, project);
    const manifest = buildExportManifest(project, bundle, version);
    const thumbSkip = buildThumbSkipMap(bundle.media);
    const media = await collectExportMedia(
      (assetId) => storage.assetFilePaths(project.slug, assetId, thumbSkip.get(assetId)),
      bundle.media.map((a) => a.id),
    );
    const mediaFiles = media.flatMap(({ assetId, files }) =>
      files.map(({ rel, abs }) => ({ assetId, rel, read: (dest) => copyFile(abs, dest) })),
    );
    await writeBundleDir({ manifest, bundle, mediaFiles });
  }
  await rm(work, { recursive: true, force: true });
}

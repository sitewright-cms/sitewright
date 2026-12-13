import { z } from 'zod';
import { IdSchema } from './primitives.js';
import { FontFileSchema, FontFamilyNameSchema, FontFallbackSchema, FontSourceSchema } from './corporate-identity.js';

// Optimized image variant file names (`<name>-<width>.<fmt>`) are pipeline-generated, never
// user-controlled, so this constrains them to a safe charset for path + URL segments.
const VariantFileNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_-]+\.(avif|webp|jpg)$/, 'unexpected variant file name');

// Stored file name for a NON-image asset: a sanitized base + a short original extension. The
// charset excludes `/`, `\`, and dot-segments, so a value can never escape its asset directory.
const StoredFileNameSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,12}$/, 'unexpected stored file name');

/** One generated variant file (one format at one width). */
export const MediaVariantSchema = z.object({
  format: z.enum(['avif', 'webp']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  path: VariantFileNameSchema,
});
export type MediaVariant = z.infer<typeof MediaVariantSchema>;

// One folder path segment — a single linear character class (no nested quantifier → no ReDoS).
const FOLDER_SEGMENT = /^[A-Za-z0-9 _-]+$/;

// A VIRTUAL folder path: purely a grouping label for the editor (on-disk storage stays flat at
// `<projectId>/<assetId>/`). Slash-delimited safe segments, no leading/trailing slash; '' = root.
// Validated per-segment (not via a nested-quantifier regex) so a hostile query param can't ReDoS.
export const MediaFolderSchema = z
  .string()
  .max(200)
  .refine((v) => v === '' || v.split('/').every((seg) => FOLDER_SEGMENT.test(seg)), 'invalid folder path');
const FolderSchema = MediaFolderSchema.default('');

/** Stock-image attribution, recorded to satisfy a provider's license terms. */
const AttributionSchema = z.object({
  provider: z.string().min(1).max(40),
  author: z.string().max(200),
  sourceUrl: z.string().url().max(2048),
  license: z.string().max(120),
});
export type MediaAttribution = z.infer<typeof AttributionSchema>;

/**
 * An asset's alt text — what `{{sw-image}}` falls back to and what a `{{#sw-folder}}` gallery binds as
 * `{{alt}}`. Exported so every surface that SETS it (the media PATCH, the bulk-alt route, upload
 * tickets, the MCP tools) holds it to the one bound the stored record is parsed against.
 */
export const MediaAltSchema = z.string().max(500);

/**
 * How a generated image was made (see image-generation.ts): the service, the model, the quality asked for and
 * the prompt. Shown in the media library, and the reason its files carry the AI marker. Loosely typed on
 * purpose: a record outlives the services and models it names.
 */
export const GeneratedImageSchema = z.object({
  provider: z.string().min(1).max(40),
  model: z.string().min(1).max(200),
  quality: z.string().min(1).max(20),
  prompt: z.string().max(2000),
  createdAt: z.string().datetime(),
});
export type GeneratedImage = z.infer<typeof GeneratedImageSchema>;

// Fields shared by every asset kind.
const baseShape = {
  id: IdSchema,
  /** Original upload file name (for display). */
  filename: z.string().min(1).max(255),
  /** Virtual folder this asset is filed under ('' = root). */
  folder: FolderSchema,
  bytes: z.number().int().nonnegative(),
  alt: MediaAltSchema.optional(),
  attribution: AttributionSchema.optional(),
} as const;

/**
 * An uploaded **image** asset. The retained ORIGINAL lives on disk under the project's media root
 * (source of truth); responsive thumbnails are derived from it ON DEMAND (named sizes → WebP/AVIF)
 * and cached — never eagerly fanned out. This record is the tenant-scoped metadata the editor and
 * renderer reference. `url` is the id-bearing DELIVERY route (no `size=` ⇒ `xl` thumbnail), so any
 * binding that stores it is compressed by default; `?size=original` opts back to the raw original.
 */
export const ImageAssetSchema = z.object({
  kind: z.literal('image'),
  ...baseShape,
  /** Format of the STORED original (sharp): `png`|`jpeg`|`webp`|`gif`|`avif`|`tiff` — or `svg` for a
   *  vector image (stored verbatim after sanitization, served inline as-is, never rasterized). */
  format: z.string().min(1).max(20),
  /** Intrinsic dimensions of the stored original (for `width`/`height` attrs → no CLS). */
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Tiny blurred inline LQIP data URI. */
  placeholder: z.string().max(20_000).optional(),
  /** Source carries an alpha channel (governs the `{{sw-image}}` fallback-format choice). */
  hasAlpha: z.boolean().default(false),
  /** Source is multi-frame (animated GIF/WebP → animated WebP thumbnails). */
  animated: z.boolean().default(false),
  /** Made by a generative model (absent for uploads, imports and stock photos). */
  generated: GeneratedImageSchema.optional(),
  /** Stored ORIGINAL file name on disk (sanitized base + extension) — the retained source of truth. */
  original: StoredFileNameSchema,
  /** Root-relative DELIVERY URL — id-bearing, ends in the stored original's (image) name; a bare fetch
   *  defaults to the `xl` thumbnail. The extension is a raster image type (storeOriginal normalizes the
   *  stored name to the detected format) — OR `svg` for a vector image, served inline as-is (never
   *  rasterized/thumbnailed). Never an arbitrary/executable one. Accepts the flat `/media/<slug>/<id>-<name>`
   *  shape and the legacy `/media/<slug>/<id>/<name>` (optional middle segment) during the migration. */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.(avif|webp|jpg|jpeg|png|gif|tiff|svg)$/),
});
export type ImageAsset = z.infer<typeof ImageAssetSchema>;

/**
 * An uploaded **non-image** file (PDF, archive, document, …) stored as-is. It is served ONLY as a
 * download (`Content-Disposition: attachment` + `nosniff`), never inline, so an uploaded
 * HTML/SVG can never execute on the API/site origin.
 */
export const FileAssetSchema = z.object({
  kind: z.literal('file'),
  ...baseShape,
  /** The served MIME type (informational; the raw route forces octet-stream + attachment). */
  contentType: z.string().min(1).max(150),
  /** On-disk stored file name (sanitized base + original extension). */
  storedName: StoredFileNameSchema,
  /** Root-relative download URL. Flat `/media/<slug>/<id>-<name>` (served download-only by kind) or the
   *  legacy attachment-only `/media/<slug>/<id>/file/<name>` (optional middle segment) during migration. */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+\/file\/)?[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,12}$/),
});
export type FileAsset = z.infer<typeof FileAssetSchema>;

/**
 * A self-hosted **video or audio** file (kind `video`). Served INLINE with its real content type and
 * HTTP range support, because a `<video>` has to be playable — the download-only `file` kind cannot
 * back a background video or a player.
 *
 * It exists because it was MISSING: a clone of a site whose hero is a full-viewport autoplay
 * `bg_video.webm` came back with no video, no video asset, and no warning. The importer had nowhere to
 * put one, so it silently dropped it.
 *
 * No size cap — a real background video is tens of megabytes and truncating it is worse than storing it.
 */
export const VideoAssetSchema = z.object({
  kind: z.literal('video'),
  ...baseShape,
  /** The served MIME type, e.g. `video/webm`, `video/mp4`, `audio/mpeg`. */
  contentType: z.string().min(1).max(150),
  /** On-disk stored file name (sanitized base + original extension). */
  storedName: StoredFileNameSchema,
  /** Intrinsic dimensions when known (video only) — lets an author avoid layout shift. */
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** A poster image asset id, when one was captured alongside. */
  poster: z.string().max(64).optional(),
  /** Root-relative INLINE URL — flat `/media/<slug>/<id>-<name>`. */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,12}$/),
});
export type VideoAsset = z.infer<typeof VideoAssetSchema>;

/** Media types served inline as playable video/audio. Anything else stays a download-only `file`. */
export const VIDEO_CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['webm', 'video/webm'],
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['ogv', 'video/ogg'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['oga', 'audio/ogg'],
  ['wav', 'audio/wav'],
]);

/** Is this filename/extension a playable video or audio asset? */
export function isVideoExt(nameOrExt: string): boolean {
  const ext = nameOrExt.includes('.') ? nameOrExt.split('.').pop()! : nameOrExt;
  return VIDEO_CONTENT_TYPES.has(ext.toLowerCase());
}

/**
 * A self-hosted **font** family (kind `font`): the family name, a generic CSS `fallback`, its
 * `source` (downloaded Google family or a local upload), and the stored `files` (one per weight×
 * style). Served INLINE (`font/*` + nosniff + CORS) so `@font-face` can load it; bundled like any
 * media into a flat `_assets/` dir. Typography slots reference a font asset by `id` + a weight.
 */
export const FontAssetSchema = z.object({
  kind: z.literal('font'),
  ...baseShape,
  family: FontFamilyNameSchema,
  fallback: FontFallbackSchema,
  source: FontSourceSchema,
  files: z
    .array(FontFileSchema)
    .min(1)
    .max(18)
    .refine((fs) => new Set(fs.map((x) => `${x.weight}-${x.style}-${x.format}`)).size === fs.length, 'duplicate font file'),
  /** Root-relative URL of a representative face file. Flat `/media/<slug>/<id>-<face>` or legacy
   *  `/media/<slug>/<id>/<face>` (optional middle segment) during migration. */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.(woff2|woff|ttf|otf)$/),
});
export type FontAsset = z.infer<typeof FontAssetSchema>;

/**
 * A self-hosted **stylesheet** (kind `stylesheet`): an imported site's CSS, stored as one `.css` file
 * and served INLINE (`text/css` + nosniff + CORS) so a page can `<link>` it — keeping the bulk CSS OUT
 * of the page `source` (which stays editable HTML). Bundled into a flat `_assets/` dir like other media.
 */
export const StylesheetAssetSchema = z.object({
  kind: z.literal('stylesheet'),
  ...baseShape,
  /** On-disk stored file name (e.g. `styles.css`). */
  storedName: StoredFileNameSchema,
  /** Root-relative URL of the inline-served stylesheet (flat `<id>-<name>` or legacy `<id>/<name>`). */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.css$/),
});
export type StylesheetAsset = z.infer<typeof StylesheetAssetSchema>;

/**
 * A self-hosted JavaScript file from a WEBSITE IMPORT (the cloned site's own + third-party scripts),
 * inline-served as `text/javascript` and `<script src>`-linked from `website.scripts` so the imported
 * site stays interactive. @security Foreign script execution is a deliberate, owner-only import choice
 * (the cornerstone "no foreign scripts" rule is relaxed ONLY for these self-hosted refs); preview runs
 * sandboxed and the published site is the owner's own origin. Bundled into a flat `_assets/` dir.
 */
export const ScriptAssetSchema = z.object({
  kind: z.literal('script'),
  ...baseShape,
  /** On-disk stored file name (e.g. `script.js`). */
  storedName: StoredFileNameSchema,
  /** Root-relative URL of the inline-served script (flat `<id>-<name>` or legacy `<id>/<name>`). */
  url: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^\/media\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.js$/),
});
export type ScriptAsset = z.infer<typeof ScriptAssetSchema>;

/** Any uploaded asset — an optimized image, a raw file, a font, a stylesheet, or an imported script. */
export const MediaAssetSchema = z.discriminatedUnion('kind', [ImageAssetSchema, FileAssetSchema, VideoAssetSchema, FontAssetSchema, StylesheetAssetSchema, ScriptAssetSchema]);
export type MediaAsset = z.infer<typeof MediaAssetSchema>;

/**
 * A PERSISTED folder record. Folders used to exist only implicitly (an asset's `folder`
 * label), so an empty folder vanished on reload. A `mediafolder` record makes folders
 * first-class: empty folders persist, and rename/move/delete operate on them. `path` is
 * the full slash-delimited folder path (never `''` — the root needs no record).
 */
export const MediaFolderRecordSchema = z.object({
  id: IdSchema,
  path: MediaFolderSchema.refine((v) => v !== '', 'a folder record needs a non-empty path'),
});
export type MediaFolderRecord = z.infer<typeof MediaFolderRecordSchema>;

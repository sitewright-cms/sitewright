import { googleFont, isGoogleFamily } from '@sitewright/blocks/google-fonts-catalog';
import { targetsPrivateHost, FontFallbackSchema } from '@sitewright/schema';

/** One face of a Google family: a weight, upright or in italics. */
export interface GoogleFace {
  weight: number;
  style: 'normal' | 'italic';
}

/** A downloaded Google webfont: the family + generic fallback + one woff2 per face. */
export interface DownloadedFont {
  family: string;
  fallback: 'serif' | 'sans-serif' | 'monospace' | 'cursive';
  faces: Array<GoogleFace & { format: 'woff2'; bytes: Buffer }>;
  /** Wanted faces the catalogue lists but Google did not deliver — picking the font again asks for them again. */
  missing: GoogleFace[];
}

// Self-hosting fetch for Google Fonts. The browser NEVER loads from Google on a preview/published
// page — only this server-side path contacts Google, ONCE per family, to download the woff2 into
// the instance cache. Guards mirror the stock-image downloader (apps/api/src/stock/service.ts):
// https-only, EXACT host allowlist, no redirects, a per-file size cap, and a timeout.

const CSS_HOST = 'fonts.googleapis.com';
const FONT_HOST = 'fonts.gstatic.com';
const MAX_WOFF2_BYTES = 2 * 1024 * 1024; // 2 MiB per face (a latin woff2 is ~20–80 KiB)
const MAX_CSS_BYTES = 256 * 1024;
const TIMEOUT_MS = 10_000;
// A modern desktop UA so the css2 endpoint returns woff2 (older UAs get woff/ttf).
const WOFF2_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export class FontFetchError extends Error {}

/** Rejects anything that isn't `https://<exactHost>/…` on a public host (SSRF guard). */
function assertAllowed(url: string, exactHost: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new FontFetchError('invalid font url');
  }
  if (u.protocol !== 'https:' || u.hostname !== exactHost || targetsPrivateHost(url)) {
    throw new FontFetchError(`refusing to fetch a non-allowlisted url (${u.hostname || '?'})`);
  }
}

async function fetchGuarded(url: string, host: string, accept: string, maxBytes: number): Promise<{ buffer: Buffer; contentType: string }> {
  assertAllowed(url, host);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error', // a 3xx to a private host can't bypass the allowlist
      headers: { 'user-agent': WOFF2_UA, accept },
    });
    if (!res.ok) throw new FontFetchError(`font fetch failed (${res.status})`);
    if (Number(res.headers.get('content-length') ?? '0') > maxBytes) throw new FontFetchError('font exceeds size limit');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxBytes) throw new FontFetchError('font exceeds size limit');
    return { buffer, contentType: (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '' };
  } finally {
    clearTimeout(timer);
  }
}

// Each css2 `@font-face { … }` block. `[^{}]*` (css2 faces have no nested braces) keeps this LINEAR —
// no catastrophic backtracking. Weight + src are read INDEPENDENTLY of their order within the block
// (Google's declaration order isn't guaranteed). The src is hard-locked to gstatic (the SSRF gate).
const BLOCK_RE = /@font-face\s*\{([^{}]*)\}/g;
const WEIGHT_RE = /font-weight:\s*(\d+)/;
// Google lists the italics FIRST, so a face whose style went unread would be stored as the upright one.
const ITALIC_RE = /font-style:\s*italic/;
// Capture the whole gstatic url (one bounded `[^\s)]+`, no `\.woff2` overlap → linear, ReDoS-free);
// the `.woff2` suffix is asserted in code below. The host is still hard-locked to gstatic (SSRF gate).
const SRC_RE = /src:\s*url\((https:\/\/fonts\.gstatic\.com\/[^\s)]+)\)/;
// The `/* subset */` comment Google emits just before each block (used to PREFER the latin woff2).
const SUBSET_RE = /\/\*\s*([a-z-]+)\s*\*\/\s*$/;

interface Face extends GoogleFace {
  subset: string;
  url: string;
}

function parseFaces(css: string): Face[] {
  const out: Face[] = [];
  for (const m of css.matchAll(BLOCK_RE)) {
    const body = m[1]!;
    const wm = WEIGHT_RE.exec(body);
    const sm = SRC_RE.exec(body);
    if (!wm || !sm || !sm[1]!.endsWith('.woff2')) continue;
    // Read the subset name from the short comment immediately preceding this block (if any).
    const lead = css.slice(Math.max(0, (m.index ?? 0) - 40), m.index);
    out.push({ subset: SUBSET_RE.exec(lead)?.[1] ?? '', weight: Number(wm[1]), style: ITALIC_RE.test(body) ? 'italic' : 'normal', url: sm[1]! });
  }
  return out;
}

/**
 * The faces a catalog family offers for these weights: each weight upright, then each in italics where the
 * family has it. Without the italic file a browser slants the upright one, which is not the designed italic.
 */
export function googleFaces(family: string, weights: readonly number[]): GoogleFace[] {
  const meta = googleFont(family);
  if (!meta) return [];
  const wanted = [...new Set(weights)].sort((a, b) => a - b);
  return [
    ...wanted.filter((w) => meta.weights.includes(w)).map((weight) => ({ weight, style: 'normal' as const })),
    ...wanted.filter((w) => meta.italics?.includes(w)).map((weight) => ({ weight, style: 'italic' as const })),
  ];
}

/** Builds the keyless css2 URL for a (catalog-validated) family + faces, given upright first, weights ascending. */
function css2Url(family: string, faces: readonly GoogleFace[]): string {
  const fam = encodeURIComponent(family).replace(/%20/g, '+'); // family is catalog-allowlisted
  const axes = faces.some((f) => f.style === 'italic')
    ? `ital,wght@${faces.map((f) => `${f.style === 'italic' ? 1 : 0},${f.weight}`).join(';')}`
    : `wght@${faces.map((f) => f.weight).join(';')}`;
  return `https://${CSS_HOST}/css2?family=${fam}:${axes}&display=swap`;
}

/**
 * Downloads the latin woff2 for the wanted faces of a Google family and returns the bytes (the caller
 * self-hosts them as a `kind:'font'` media asset). The family MUST be in the bundled catalog (a positive
 * allowlist); the faces are intersected with what the family offers.
 *
 * Google refuses a whole request over one face it does not have, so a wrong italic in the catalogue must not
 * cost the upright weights: they are then asked for alone, and the italics are reported as `missing`.
 */
export async function downloadGoogleFont(family: string, wanted: readonly GoogleFace[]): Promise<DownloadedFont> {
  if (!isGoogleFamily(family)) throw new FontFetchError('unknown font family');
  const meta = googleFont(family)!;
  const offered = googleFaces(family, wanted.map((f) => f.weight)).filter((o) => wanted.some((f) => f.weight === o.weight && f.style === o.style));
  if (offered.length === 0) throw new FontFetchError('no available weights requested');

  const fetchFaces = async (faces: readonly GoogleFace[]): Promise<Face[]> =>
    parseFaces((await fetchGuarded(css2Url(meta.family, faces), CSS_HOST, 'text/css,*/*', MAX_CSS_BYTES)).buffer.toString('utf8'));
  const upright = offered.filter((f) => f.style === 'normal');
  const parsedFaces = await fetchFaces(offered).catch((err: unknown) => {
    if (!(err instanceof FontFetchError) || upright.length === 0 || upright.length === offered.length) throw err;
    return fetchFaces(upright);
  });

  const faces: DownloadedFont['faces'] = [];
  const missing: GoogleFace[] = [];
  // A variable font is one file for every weight of a style: Google names the same url each time.
  const byUrl = new Map<string, Buffer>();
  for (const { weight, style } of offered) {
    const candidates = parsedFaces.filter((f) => f.weight === weight && f.style === style);
    // Prefer the `latin` subset; fall back to the first one offered for the face.
    const face = candidates.find((f) => f.subset === 'latin') ?? candidates[0];
    if (!face) {
      missing.push({ weight, style });
      continue;
    }
    const bytes = byUrl.get(face.url) ?? (await fetchGuarded(face.url, FONT_HOST, 'font/woff2,*/*', MAX_WOFF2_BYTES)).buffer;
    byUrl.set(face.url, bytes);
    faces.push({ weight, style, format: 'woff2', bytes });
  }
  if (faces.length === 0) throw new FontFetchError('no font files could be downloaded');
  // Validate the catalog-derived fallback at the source (clear error here, not deep in createFontAsset).
  const fallback = FontFallbackSchema.safeParse(meta.fallback);
  if (!fallback.success) throw new FontFetchError('unsupported font fallback');
  return { family: meta.family, fallback: fallback.data, faces, missing };
}

// Parse `@font-face` rules out of the imported CSS so the web fonts can be self-hosted (and the rule's
// url() rewritten to the hosted ref). Operates on the already-collected CSS whose url()s are absolute
// (collectCssRefs), so the returned refs key + merge into the same host pass as images — buildPageStyles'
// url rewrite then swaps the @font-face url() to the hosted file automatically. Pure + regex-based (no
// CSS engine): tolerant of real-world CSS, conservative on anything it can't confidently read.
import { assetKey } from '../url-util.js';
import type { CapturedAsset } from '../types.js';

// One `@font-face { … }` block. `[^{}]` keeps it flat (no nested braces in a face) → no ReDoS.
const FACE_RE = /@font-face\s*\{([^{}]*)\}/gi;
const FAMILY_RE = /font-family\s*:\s*(['"]?)([^'";]+)\1/i;
const WEIGHT_RE = /font-weight\s*:\s*([^;]+)/i;
const STYLE_RE = /font-style\s*:\s*([^;]+)/i;
// Each `url(...)` in the src, with an optional `format('woff2')` hint right after.
const SRC_URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)(?:\s*format\(\s*['"]?([^'")]+)['"]?\s*\))?/gi;
const FONT_EXT = /\.(woff2|woff|ttf|otf)(?:[?#]|$)/i;
const FORMAT_RANK: Record<string, number> = { woff2: 4, woff: 3, ttf: 2, otf: 1 };

const RANGE_RE = /unicode-range\s*:\s*([^;]+)/i;

/**
 * Whether a face covers basic Latin: no `unicode-range` at all, or one that includes "A" (U+0041). Google's
 * stylesheets list a family's subsets with Latin LAST, so "the first file of the family" is Cyrillic or Vietnamese.
 */
function coversLatin(block: string): boolean {
  const ranges = RANGE_RE.exec(block)?.[1];
  if (!ranges) return true;
  return ranges.split(',').some((r) => {
    const m = /^\s*u\+([0-9a-f?]{1,6})(?:-([0-9a-f]{1,6}))?\s*$/i.exec(r);
    if (!m) return false;
    const lo = parseInt(m[1]!.replace(/\?/g, '0'), 16);
    const hi = parseInt(m[2] ?? m[1]!.replace(/\?/g, 'f'), 16);
    return lo <= 0x41 && hi >= 0x41;
  });
}

/** Round a declared weight onto the real CSS weight grid (100–900 by 100). */
function snapWeight(n: number): number {
  return Math.min(900, Math.max(100, Math.round(n / 100) * 100));
}

/**
 * The `font-weight` descriptor of one `@font-face`: a single weight, or a VARIABLE axis (`300 700`).
 *
 * A variable face is ONE file spanning a range; collapsing it to a number (as this used to do) makes
 * the stored file claim to be a static face, so the renderer synthesises faux-bold for every other
 * weight and cannot preload it. `weight` remains the file's DEFAULT (400 when the axis covers it, else
 * the low end) — that is what names + dedupes the file.
 */
function parseWeightSpec(raw: string | undefined): { weight: number; weightRange?: [number, number] } {
  if (!raw) return { weight: 400 };
  const t = raw.trim().toLowerCase();
  if (t === 'bold') return { weight: 700 };
  if (t === 'normal') return { weight: 400 };
  const nums = t.match(/\d+/g)?.map(Number).filter((n) => Number.isFinite(n) && n >= 1 && n <= 1000) ?? [];
  if (nums.length === 0) return { weight: 400 };
  const single = nums[0]!;
  if (nums.length === 1) return { weight: snapWeight(single) };
  const [lo, hi] = [snapWeight(Math.min(nums[0]!, nums[1]!)), snapWeight(Math.max(nums[0]!, nums[1]!))];
  // A range that snaps flat is just a static face — never emit a non-ascending axis (schema rejects it).
  if (lo >= hi) return { weight: lo };
  return { weight: lo <= 400 && hi >= 400 ? 400 : lo, weightRange: [lo, hi] };
}

/** Rank a font src candidate (a url + optional format hint) — prefer woff2 > woff > ttf > otf. */
function rank(url: string, formatHint?: string): number {
  const ext = FONT_EXT.exec(url)?.[1]?.toLowerCase();
  return (ext && FORMAT_RANK[ext]) || (formatHint && FORMAT_RANK[formatHint.toLowerCase().replace('truetype', 'ttf').replace('opentype', 'otf')]) || 0;
}

/**
 * Collect the best self-hostable font file per `@font-face` rule, keyed (like images) by canonical
 * asset key, with parsed family/weight/style for createFontAsset. url()s are expected absolute. Faces that
 * cover basic Latin come first, because the theme picks a family's FIRST file for its headings and body.
 */
export function collectFontFaces(cssText: string): Map<string, CapturedAsset> {
  const refs = new Map<string, CapturedAsset>();
  const blocks = [...cssText.matchAll(FACE_RE)].map((face) => face[1] ?? '');
  for (const block of [...blocks.filter(coversLatin), ...blocks.filter((b) => !coversLatin(b))]) {
    const family = FAMILY_RE.exec(block)?.[2]?.trim();
    if (!family) continue;
    const { weight, weightRange } = parseWeightSpec(WEIGHT_RE.exec(block)?.[1]);
    const style = /italic|oblique/i.test(STYLE_RE.exec(block)?.[1] ?? '') ? 'italic' : 'normal';
    // Pick the single best-format url() in this rule's src.
    let best: { url: string; score: number } | undefined;
    for (const m of block.matchAll(SRC_URL_RE)) {
      const url = m[2]?.trim();
      if (!url || !/^https?:\/\//i.test(url) || !FONT_EXT.test(url)) continue; // absolute font files only
      const score = rank(url, m[3]);
      if (!best || score > best.score) best = { url, score };
    }
    if (!best) continue;
    const key = assetKey(best.url, best.url);
    if (!key || refs.has(key)) continue;
    refs.set(key, { sourceRef: key, kind: 'font', remoteUrl: best.url, font: { family, weight, ...(weightRange ? { weightRange } : {}), style } });
  }
  return refs;
}

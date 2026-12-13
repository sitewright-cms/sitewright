import { IMAGE_GEN_QUALITIES, type ImageGenCost, type ImageGenModelPrice, type ImageGenQuality } from '@sitewright/schema';

/**
 * OPENROUTER PRICES — what one image costs, from the prices a model's endpoints publish
 * (`GET /api/v1/images/models/{id}/endpoints` → `endpoints[].pricing[]`, rows of `{ billable, unit, cost_usd, variant }`).
 *
 * How the rows read (as surveyed across all 67 image models, December 2026):
 *  - a row is per IMAGE, per MEGAPIXEL, per REQUEST or per TOKEN;
 *  - its `variant` names the resolution tier it applies to ("1k", "1.5k"), sometimes behind a quality this platform
 *    never sends ("low_1k", "high_1k" — so either may apply: a range); a row WITHOUT a variant is the price for any
 *    tier not listed; any other variant is an option that may or may not apply ("style_references",
 *    "high_resolution", "high_thinking_surcharge"), so it raises only the top of the range;
 *  - the rows of one endpoint ADD UP across units (a fee per image plus a fee per megapixel);
 *  - a model served by several endpoints costs what the one OpenRouter routes to asks, so the range spans them;
 *  - a TOKEN price depends on how many tokens the image takes, known only afterwards: that quality's price is
 *    unknown up front (null, with `byTokens`) — each result reports what it cost. A row for other tiers only (no
 *    price for the one asked for) leaves the price unknown as well, rather than leaving that charge out.
 */

/** Resolution tiers in ascending order, as the Image API names them. */
export const RESOLUTIONS: readonly string[] = ['512', '768', '1K', '1.5K', '2K', '2.5K', '3.5K', '4K', '8K'];
/** Each tier's longer side in pixels, to price a per-megapixel row (at 1:1, the most pixels a tier has). */
const TIER_SIDE: Readonly<Record<string, number>> = { '512': 512, '768': 768, '1K': 1024, '1.5K': 1536, '2K': 2048, '2.5K': 2560, '3.5K': 3584, '4K': 4096, '8K': 8192 };

/**
 * The tier each quality aims for. A final at 1.5K is about 2.4 megapixels at 1:1 — near the 2 MP a Cloudflare final is
 * made at, and wide enough for a full-width image — where 2K (4.2 MP) costs 40 % more on FLUX 3 Image ($0.10 vs $0.07).
 */
const WANTED: Readonly<Record<ImageGenQuality, string>> = { draft: '1K', final: '1.5K' };
/** A model without a resolution field makes its default size: about one megapixel. */
const DEFAULT_MEGAPIXELS = 1;
/** A reference image is sent at most 1536 pixels on its longer side (see `REFERENCE_MAX_SIDE`): up to 2.4 MP. */
const REFERENCE_MEGAPIXELS: ImageGenCost = { min: 0.25, max: (1536 * 1536) / 1_000_000 };

const tierIndex = (t: string): number => RESOLUTIONS.indexOf(t);

/**
 * The resolution tier to ask for, of those a model takes (null when it takes none): a DRAFT gets the largest tier not
 * above 1K (it should stay cheap), a FINAL the smallest not below 1.5K (it should be large enough) — else the
 * nearest one there is.
 */
export function resolutionFor(tiers: readonly string[], quality: ImageGenQuality): string | null {
  const known = RESOLUTIONS.filter((t) => tiers.includes(t));
  if (known.length === 0) return null;
  const want = tierIndex(WANTED[quality]);
  if (quality === 'draft') return [...known].reverse().find((t) => tierIndex(t) <= want) ?? known[0]!;
  return known.find((t) => tierIndex(t) >= want) ?? known[known.length - 1]!;
}

interface PriceRow {
  billable: string;
  unit: string;
  cost: number;
  /** Lower-cased; null when the row has none. */
  variant: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function rowsOf(endpoint: unknown): PriceRow[] {
  if (!isObj(endpoint) || !Array.isArray(endpoint.pricing)) return [];
  const rows: PriceRow[] = [];
  for (const raw of endpoint.pricing) {
    if (!isObj(raw)) continue;
    const cost = raw.cost_usd;
    if (typeof raw.billable !== 'string' || typeof raw.unit !== 'string' || typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) continue;
    rows.push({ billable: raw.billable, unit: raw.unit, cost, variant: typeof raw.variant === 'string' && raw.variant ? raw.variant.toLowerCase() : null });
  }
  return rows;
}

/** Whether a variant names a resolution tier ("2k", "low_2k") — the price of another tier, not an option. */
function namesATier(variant: string): boolean {
  return RESOLUTIONS.some((t) => variant === t.toLowerCase() || variant.endsWith(`_${t.toLowerCase()}`));
}

/** One endpoint's price for one image at a tier, or null when it is priced by tokens or not at all. */
function outputCost(rows: readonly PriceRow[], tier: string | null): ImageGenCost | null {
  const out = rows.filter((r) => r.billable === 'output_image');
  if (out.length === 0 || out.some((r) => r.unit === 'token')) return null;
  const megapixels = tier ? TIER_SIDE[tier]! ** 2 / 1_000_000 : DEFAULT_MEGAPIXELS;
  const wanted = tier?.toLowerCase();
  let min = 0;
  let max = 0;
  let priced = false;
  for (const unit of ['image', 'megapixel', 'request']) {
    const ofUnit = out.filter((r) => r.unit === unit);
    if (ofUnit.length === 0) continue;
    const scale = unit === 'megapixel' ? megapixels : 1;
    let chosen = wanted ? ofUnit.filter((r) => r.variant === wanted || Boolean(r.variant?.endsWith(`_${wanted}`))) : [];
    if (chosen.length === 0) chosen = ofUnit.filter((r) => r.variant === null);
    // Priced per tier, but not for the tier asked for: what it charges is not known — never a price that leaves it out.
    if (chosen.length === 0 && ofUnit.some((r) => r.variant !== null && namesATier(r.variant))) return null;
    const options = ofUnit.filter((r) => r.variant !== null && !chosen.includes(r) && !namesATier(r.variant));
    if (chosen.length > 0) {
      min += Math.min(...chosen.map((r) => r.cost)) * scale;
      priced = true;
    }
    const top = [...chosen, ...options];
    if (top.length > 0) max += Math.max(...top.map((r) => r.cost)) * scale;
  }
  return priced ? { min, max } : null;
}

/** One endpoint's charge for one reference image (zero when it charges none, or by tokens). */
function referenceCost(rows: readonly PriceRow[]): ImageGenCost {
  let min = 0;
  let max = 0;
  for (const r of rows) {
    // Fonts and option-specific rows are inputs this platform never sends.
    if ((r.billable !== 'input_image' && r.billable !== 'input_reference') || r.variant !== null) continue;
    if (r.unit === 'image' || r.unit === 'request') {
      min += r.cost;
      max += r.cost;
    } else if (r.unit === 'megapixel') {
      min += r.cost * REFERENCE_MEGAPIXELS.min;
      max += r.cost * REFERENCE_MEGAPIXELS.max;
    }
  }
  return { min, max };
}

const round = (usd: number): number => Math.round(usd * 1_000_000) / 1_000_000;
const span = (costs: readonly ImageGenCost[]): ImageGenCost => ({
  min: round(Math.min(...costs.map((c) => c.min))),
  max: round(Math.max(...costs.map((c) => c.max))),
});

/**
 * A model's price per image for each quality, from its endpoints answer — null when the answer lists no priced
 * endpoint. `tiers` are the resolution tiers the model takes (from the catalog), so each quality is priced at the
 * tier a request for it asks for.
 */
export function priceFromEndpoints(tiers: readonly string[], answer: unknown): ImageGenModelPrice | null {
  const body = isObj(answer) && isObj(answer.data) ? answer.data : answer;
  const endpoints = isObj(body) && Array.isArray(body.endpoints) ? body.endpoints.map(rowsOf).filter((rows) => rows.length > 0) : [];
  if (endpoints.length === 0) return null;
  const perImage = {} as Record<ImageGenQuality, ImageGenCost | null>;
  for (const q of IMAGE_GEN_QUALITIES) {
    const tier = resolutionFor(tiers, q);
    const costs = endpoints.map((rows) => outputCost(rows, tier));
    perImage[q] = costs.every((c): c is ImageGenCost => c !== null) ? span(costs) : null;
  }
  const references = span(endpoints.map(referenceCost));
  const byTokens = endpoints.some((rows) => rows.some((r) => r.billable === 'output_image' && r.unit === 'token'));
  return { perImage, ...(references.max > 0 ? { perReference: references } : {}), ...(byTokens ? { byTokens } : {}) };
}

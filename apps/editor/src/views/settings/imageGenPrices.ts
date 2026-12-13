import {
  formatImageGenCost,
  formatUsd,
  IMAGE_GEN_RECOMMENDED,
  type ImageGenModelOption,
  type ImageGenModelPrice,
  type ImageGenModelSummary,
  type ImageGenQuality,
  type ImageGenRecommendation,
} from '@sitewright/schema';

/**
 * How an image model's price reads in the editor: short in a list ("$0.07", "$0.0011 · 95 a day free"), in full under
 * a choice ("About $0.07 a final · + $0.003 per reference image · you paid $0.10 on average (2 finals, last 90 days)").
 */

const PLURAL: Record<ImageGenQuality, string> = { draft: 'drafts', final: 'finals' };

/** Why a quality's price is not known up front. */
const unknownShort = (p: ImageGenModelPrice): string => (p.byTokens ? 'priced by tokens' : 'price not known up front');
const unknownLong = (p: ImageGenModelPrice): string =>
  p.byTokens ? 'Priced by tokens: known once an image is made' : 'Not known up front: each image reports what it cost';

/** "$0.07", "$0.0011 · 95 a day free", "priced by tokens" — or "" when the price could not be read. */
export function shortPrice(m: ImageGenModelSummary | undefined, q: ImageGenQuality): string {
  if (!m?.price) return '';
  const cost = formatImageGenCost(m.price.perImage[q]);
  if (!cost) return unknownShort(m.price);
  const free = m.price.freePerDay?.[q] ?? 0;
  return free > 0 ? `${cost} · ${free} a day free` : cost;
}

/** "+ $0.003 per reference image" / "reference images cost extra" — or nothing. */
function referenceNote(p: ImageGenModelPrice): string[] {
  const ref = formatImageGenCost(p.perReference);
  if (ref) return [`+ ${ref} per reference image`];
  return p.referencesExtra ? ['reference images cost extra'] : [];
}

/** What this platform paid on average, as the service reported each image (every size, with any references). */
function paidNote(m: ImageGenModelOption | ImageGenModelSummary, q: ImageGenQuality): string[] {
  const paid = 'paid' in m ? m.paid?.[q] : undefined;
  return paid ? [`you paid ${formatUsd(paid.averageUsd)} a ${q} on average (${paid.images} ${paid.images === 1 ? q : PLURAL[q]}, last 90 days)`] : [];
}

/** The price of one model for one quality, as sentences, for under the choice. */
export function priceLine(m: ImageGenModelOption | ImageGenModelSummary | undefined, q: ImageGenQuality): string {
  if (!m) return '';
  const parts: string[] = [];
  if (m.price) {
    const cost = formatImageGenCost(m.price.perImage[q]);
    const free = m.price.freePerDay?.[q] ?? 0;
    if (!cost) parts.push(unknownLong(m.price));
    else if (free > 0) parts.push(`About ${free} ${PLURAL[q]} a day free (Cloudflare's daily allowance, shared by all its models), then ${cost} each`);
    else parts.push(`About ${cost} a ${q}`);
    parts.push(...referenceNote(m.price));
  } else {
    parts.push('Price not known');
  }
  parts.push(...paidNote(m, q));
  return parts.join(' · ');
}

/** A model's price for either quality, in a line for a list: "$0.039 an image", "$0.048 a draft · $0.07 a final". */
export function listPrice(m: ImageGenModelOption): string {
  if (!m.price) return 'Price not known';
  const draft = formatImageGenCost(m.price.perImage.draft);
  const final = formatImageGenCost(m.price.perImage.final);
  const parts: string[] = [];
  if (!draft && !final) parts.push(unknownLong(m.price));
  else if (draft === final) parts.push(`${final} an image`);
  else parts.push(`${draft ?? unknownShort(m.price)} a draft · ${final ?? unknownShort(m.price)} a final`);
  const free = m.price.freePerDay;
  if (free && (free.draft > 0 || free.final > 0)) parts.push(`free: about ${free.draft} drafts or ${free.final} finals a day`);
  parts.push(...referenceNote(m.price));
  for (const q of ['final', 'draft'] as const) parts.push(...paidNote(m, q));
  return parts.join(' · ');
}

/** Models cheapest first for a quality; those whose price is not known up front go last. */
export function byPrice<T extends ImageGenModelSummary>(models: readonly T[], q: ImageGenQuality): T[] {
  const key = (m: T): number => m.price?.perImage[q]?.max ?? Number.POSITIVE_INFINITY;
  return [...models].sort((a, b) => key(a) - key(b) || a.label.localeCompare(b.label));
}

/** The recommended models a list offers, for one quality or for any (named models serve either). */
export function recommended<T extends ImageGenModelSummary>(
  offered: readonly T[],
  q?: ImageGenQuality,
): Array<{ rec: ImageGenRecommendation; model: T }> {
  const out: Array<{ rec: ImageGenRecommendation; model: T }> = [];
  for (const rec of IMAGE_GEN_RECOMMENDED) {
    if (q && !rec.for.includes(q)) continue;
    const model = offered.find((m) => m.ref === rec.ref);
    if (model) out.push({ rec, model });
  }
  return out;
}

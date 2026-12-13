import sharp from 'sharp';

/**
 * AI PROVENANCE — the machine-readable "this image was made by a generative model" marker.
 *
 * The marker is the IPTC `DigitalSourceType` property, written as XMP. It is the vocabulary the C2PA
 * and IPTC specifications use, and the one image tools and platforms read to label synthetic media.
 *
 * ★ Every re-encode in this package (thumbnails, a capped original, a transform) STRIPS metadata. That
 * is deliberate for ordinary photos: camera XMP can carry the author's name, their software, even a
 * location. So the marker is not "kept" by copying the source's XMP. It is DETECTED in the source and
 * written again as this package's own minimal packet, which holds nothing but the source type. An image
 * that declares it keeps declaring it through every derived file; an image that does not stays bare.
 */

/** The IPTC digital-source-type codes that say a generative model made (or helped make) the image. */
export const AI_SOURCE_TYPES = ['trainedAlgorithmicMedia', 'compositeWithTrainedAlgorithmicMedia'] as const;
export type AiSourceType = (typeof AI_SOURCE_TYPES)[number];

const SOURCE_TYPE_BASE = 'http://cv.iptc.org/newscodes/digitalsourcetype/';

/** The XMP packet that declares `type`, and nothing else. */
export function aiProvenanceXmp(type: AiSourceType = 'trainedAlgorithmicMedia'): string {
  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">',
    `<Iptc4xmpExt:DigitalSourceType>${SOURCE_TYPE_BASE}${type}</Iptc4xmpExt:DigitalSourceType>`,
    '</rdf:Description>',
    '</rdf:RDF>',
    '</x:xmpmeta>',
  ].join('');
}

/**
 * The AI source type an image's XMP declares, or null. Reads the IPTC property in either XMP form (an
 * element or an attribute) and accepts only the two codes above, so a packet that merely MENTIONS the
 * vocabulary (another property, a comment) is not mistaken for a declaration.
 */
export function declaredAiSourceType(xmp: Buffer | string | undefined): AiSourceType | null {
  if (!xmp) return null;
  const text = typeof xmp === 'string' ? xmp : xmp.toString('utf8');
  // Bounded: an XMP packet is metadata, and nothing about provenance needs more than the first 256 KB.
  const head = text.length > 262_144 ? text.slice(0, 262_144) : text;
  const re = /DigitalSourceType(?:>\s*|\s*=\s*["'])\s*https?:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/([A-Za-z]+)/g;
  for (const m of head.matchAll(re)) {
    const code = m[1] as AiSourceType;
    if ((AI_SOURCE_TYPES as readonly string[]).includes(code)) return code;
  }
  return null;
}

/** The marker to write into a file derived from a source with this metadata, or null to write none. */
export function provenanceXmpFor(meta: { xmp?: Buffer }): string | null {
  const type = declaredAiSourceType(meta.xmp);
  return type ? aiProvenanceXmp(type) : null;
}

/**
 * Re-encodes a freshly generated image in its own format with the AI marker written in. The output
 * keeps the input's pixels (lossless formats) or near enough (JPEG/WebP at a high quality), and keeps
 * no other metadata the model's service may have added.
 */
export async function markAiGenerated(input: Buffer): Promise<{ buffer: Buffer; format: 'png' | 'jpeg' | 'webp' }> {
  const meta = await sharp(input, { limitInputPixels: 50_000_000 }).metadata();
  const xmp = aiProvenanceXmp('trainedAlgorithmicMedia');
  const pipe = sharp(input, { limitInputPixels: 50_000_000, autoOrient: true }).withXmp(xmp);
  if (meta.format === 'png') return { buffer: await pipe.png().toBuffer(), format: 'png' };
  if (meta.format === 'webp') return { buffer: await pipe.webp({ quality: 92 }).toBuffer(), format: 'webp' };
  // JPEG, and anything else a service might hand back (AVIF/HEIF, TIFF): a high-quality JPEG is the
  // one format every later step stores verbatim and every browser shows.
  return { buffer: await pipe.jpeg({ quality: 92, mozjpeg: true }).toBuffer(), format: 'jpeg' };
}

/** The AI source type an image file declares in its XMP, or null (also for bytes that are not an image). */
export async function aiSourceTypeOf(input: Buffer): Promise<AiSourceType | null> {
  try {
    return declaredAiSourceType((await sharp(input, { limitInputPixels: 50_000_000 }).metadata()).xmp);
  } catch {
    return null;
  }
}

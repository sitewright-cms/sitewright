import sharp from 'sharp';

/**
 * An image reduced to send to an image-generation model as a REFERENCE (a subject, a style, a photo to edit):
 * at most `maxSide` on its longer side, upright, as PNG when it has transparency and JPEG otherwise. Pure compute;
 * the decode is bounded like every other path in this package.
 */
export async function reduceForReference(input: Buffer, maxSide: number): Promise<{ bytes: Buffer; mime: 'image/png' | 'image/jpeg' }> {
  if (!Number.isInteger(maxSide) || maxSide < 16 || maxSide > 4096) throw new Error('invalid reference size');
  const opts = { limitInputPixels: 50_000_000 } as const;
  const meta = await sharp(input, opts).metadata();
  const pipe = sharp(input, { ...opts, autoOrient: true }).resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  if (meta.hasAlpha) return { bytes: await pipe.png().toBuffer(), mime: 'image/png' };
  return { bytes: await pipe.jpeg({ quality: 90 }).toBuffer(), mime: 'image/jpeg' };
}

import type { ImageGenAspect, ImageGenQuality } from '@sitewright/schema';

/** The pixel count each quality aims for: a draft is a 1-megapixel sketch, a final twice that. */
const TARGET_PIXELS: Readonly<Record<ImageGenQuality, number>> = { draft: 1_048_576, final: 2_097_152 };
const MIN_SIDE = 256;
/** Image models work in 16-pixel blocks; other sizes are padded or refused. */
const STEP = 16;

/**
 * The width and height to ask a model for: the aspect at the quality's pixel count, in 16-pixel steps, with
 * neither side over the model's maximum (the other side shrinks with it, so the aspect holds).
 */
export function dimensionsFor(aspect: ImageGenAspect, quality: ImageGenQuality, maxSide: number): { width: number; height: number } {
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  const ratio = w / h;
  let width = Math.sqrt(TARGET_PIXELS[quality] * ratio);
  let height = width / ratio;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  width *= scale;
  height *= scale;
  const snap = (v: number): number => Math.max(MIN_SIDE, Math.min(Math.floor(maxSide / STEP) * STEP, Math.round(v / STEP) * STEP));
  return { width: snap(width), height: snap(height) };
}

import { describe, expect, it } from 'vitest';
import {
  IMAGE_GEN_DEFAULT_DAILY_LIMITS,
  IMAGE_GEN_DEFAULT_ROUTES,
  IMAGE_GEN_MAX_ALLOWED_MODELS,
  IMAGE_GEN_MAX_REFERENCES,
  IMAGE_GEN_RECOMMENDED,
  formatImageGenCost,
  formatUsd,
  ImageAssetSchema,
  ImageGenAdminInputSchema,
  ImageGenerateRequestSchema,
  ImageGenModelRefSchema,
  parseImageGenModelRef,
} from '../src/index.js';

describe('image generation schema', () => {
  it('names a model with its service, and splits it back', () => {
    expect(parseImageGenModelRef('cloudflare:@cf/black-forest-labs/flux-2-klein-4b')).toEqual({
      provider: 'cloudflare',
      model: '@cf/black-forest-labs/flux-2-klein-4b',
    });
    expect(parseImageGenModelRef('openrouter:google/gemini-2.5-flash-image')).toEqual({
      provider: 'openrouter',
      model: 'google/gemini-2.5-flash-image',
    });
    for (const bad of ['flux-2', 'fal:flux', 'openrouter:', 'openrouter:a b', 'cloudflare:../x?y']) {
      expect(ImageGenModelRefSchema.safeParse(bad).success, bad).toBe(false);
      expect(parseImageGenModelRef(bad), bad).toBeNull();
    }
    // The defaults are themselves valid references.
    for (const ref of Object.values(IMAGE_GEN_DEFAULT_ROUTES)) expect(ImageGenModelRefSchema.parse(ref)).toBe(ref);
  });

  it('writes a price as people read it: cents to the tenth, fractions of a cent to two figures, a range once', () => {
    expect(formatUsd(0.07)).toBe('$0.07');
    expect(formatUsd(0.1)).toBe('$0.10');
    expect(formatUsd(0.048)).toBe('$0.048');
    expect(formatUsd(0.607)).toBe('$0.607');
    expect(formatUsd(0.001146)).toBe('$0.0011');
    expect(formatUsd(0.0075)).toBe('$0.0075');
    expect(formatUsd(1.2)).toBe('$1.20');
    expect(formatUsd(0)).toBe('$0');
    expect(formatUsd(0.00000005)).toBe('<$0.0001'); // never "$5e-8"
    expect(formatImageGenCost({ min: 0.04, max: 0.06 })).toBe('$0.04–0.06');
    expect(formatImageGenCost({ min: 0.0701, max: 0.0704 })).toBe('$0.07'); // the same once written
    expect(formatImageGenCost({ min: 0, max: 0.001 })).toBe('up to $0.001'); // a charge only some endpoints make
    expect(formatImageGenCost(null)).toBeNull();
  });

  it('recommends a few valid models: a starred one per quality, and never more to allow than the list holds', () => {
    for (const rec of IMAGE_GEN_RECOMMENDED) expect(ImageGenModelRefSchema.parse(rec.ref)).toBe(rec.ref);
    expect(new Set(IMAGE_GEN_RECOMMENDED.map((r) => r.ref)).size).toBe(IMAGE_GEN_RECOMMENDED.length);
    for (const q of ['draft', 'final'] as const) expect(IMAGE_GEN_RECOMMENDED.filter((r) => r.star && r.for.includes(q)), q).toHaveLength(1);
    expect(IMAGE_GEN_RECOMMENDED.filter((r) => r.allow).length).toBeLessThanOrEqual(IMAGE_GEN_MAX_ALLOWED_MODELS);
    // The free models are what the qualities use by default; recommending them must not contradict that.
    expect(IMAGE_GEN_RECOMMENDED.find((r) => r.ref === IMAGE_GEN_DEFAULT_ROUTES.draft)?.for).toContain('draft');
  });

  it('defaults a request to a square draft and bounds what it may carry', () => {
    expect(ImageGenerateRequestSchema.parse({ prompt: '  a lighthouse at dusk ' })).toEqual({
      prompt: 'a lighthouse at dusk',
      quality: 'draft',
      aspect: '1:1',
    });
    expect(ImageGenerateRequestSchema.safeParse({ prompt: '   ' }).success).toBe(false);
    expect(ImageGenerateRequestSchema.safeParse({ prompt: 'x'.repeat(2001) }).success).toBe(false);
    expect(ImageGenerateRequestSchema.safeParse({ prompt: 'x', aspect: '5:4' }).success).toBe(false);
    const refs = Array.from({ length: IMAGE_GEN_MAX_REFERENCES + 1 }, (_, i) => `img-${i}`);
    expect(ImageGenerateRequestSchema.safeParse({ prompt: 'x', referenceImages: refs }).success).toBe(false);
    expect(ImageGenerateRequestSchema.safeParse({ prompt: 'x', folder: '../etc' }).success).toBe(false);
  });

  it('admin input: a Cloudflare account ID is 32 hex characters; what it leaves out stays as stored; limits are bounded', () => {
    const parsed = ImageGenAdminInputSchema.parse({ cloudflare: { accountId: 'a'.repeat(32), apiToken: 't' } });
    // Left out = keep what is stored (the repository merges), never a reset to the defaults.
    expect(parsed.dailyLimits).toBeUndefined();
    expect(parsed.routes).toBeUndefined();
    expect(parsed.allowed).toBeUndefined();
    expect(ImageGenAdminInputSchema.parse({ dailyLimits: IMAGE_GEN_DEFAULT_DAILY_LIMITS }).dailyLimits).toEqual({ draft: 40, final: 10 });
    const bad = ImageGenAdminInputSchema.safeParse({ cloudflare: { accountId: 'my-account' } });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain('32 hexadecimal');
    expect(ImageGenAdminInputSchema.safeParse({ dailyLimits: { draft: 1001, final: 1 } }).success).toBe(false);
    expect(ImageGenAdminInputSchema.safeParse({ cloudflare: null, openrouter: null }).success).toBe(true);
  });

  it('an image asset may record how it was generated', () => {
    const base = {
      kind: 'image',
      id: 'a1',
      filename: 'ai.png',
      bytes: 10,
      format: 'png',
      width: 10,
      height: 10,
      original: 'ai.png',
      url: '/media/site/a1-ai.png',
    };
    const generated = {
      provider: 'cloudflare',
      model: '@cf/black-forest-labs/flux-2-klein-4b',
      quality: 'draft',
      prompt: 'a lighthouse',
      createdAt: '2026-12-13T10:00:00.000Z',
    };
    expect(ImageAssetSchema.parse({ ...base, generated }).generated).toEqual(generated);
    expect(ImageAssetSchema.parse(base).generated).toBeUndefined();
    expect(ImageAssetSchema.safeParse({ ...base, generated: { ...generated, createdAt: 'today' } }).success).toBe(false);
  });
});

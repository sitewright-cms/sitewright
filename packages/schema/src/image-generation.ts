import { z } from 'zod';
import { IdSchema } from './primitives.js';
import { MediaAltSchema, MediaFolderSchema, type ImageAsset } from './media.js';

/**
 * AI IMAGE GENERATION — images made by a generative model, stored as ordinary media assets.
 *
 * Who decides what:
 *  - The INSTANCE ADMIN sets the services up (System Settings → AI Assistant → AI images): the accounts, which
 *    model serves each quality, which further models may be named, and how many images a project may make a day.
 *  - The AGENCY (an admin or a developer) decides whether a project uses generated images at all, with a switch
 *    only a person in the editor can turn — never an agent or an API key. A project with its own AI agent key lets
 *    its members switch it too.
 *  - The AGENT makes an image only when the person it works for asks (its instructions say so). It says what it
 *    needs — draft or final, the shape, reference images — and the server picks the model. It may name a model
 *    only from the admin's list.
 */

export const IMAGE_GEN_PROVIDERS = ['cloudflare', 'openrouter'] as const;
export const ImageGenProviderSchema = z.enum(IMAGE_GEN_PROVIDERS);
export type ImageGenProvider = z.infer<typeof ImageGenProviderSchema>;

export const IMAGE_GEN_PROVIDER_LABELS: Readonly<Record<ImageGenProvider, string>> = {
  cloudflare: 'Cloudflare Workers AI',
  openrouter: 'OpenRouter',
};

/** `draft`: cheap, for trying ideas. `final`: the version that goes on the site. */
export const IMAGE_GEN_QUALITIES = ['draft', 'final'] as const;
export const ImageGenQualitySchema = z.enum(IMAGE_GEN_QUALITIES);
export type ImageGenQuality = z.infer<typeof ImageGenQualitySchema>;

export const IMAGE_GEN_ASPECTS = ['1:1', '4:3', '3:2', '16:9', '21:9', '3:4', '2:3', '9:16'] as const;
export const ImageGenAspectSchema = z.enum(IMAGE_GEN_ASPECTS);
export type ImageGenAspect = z.infer<typeof ImageGenAspectSchema>;

export const IMAGE_GEN_PROMPT_MAX = 2000;
/** Reference images one request may pass (the most the Cloudflare FLUX.2 models take). */
export const IMAGE_GEN_MAX_REFERENCES = 4;
export const IMAGE_GEN_MAX_ALLOWED_MODELS = 30;
export const IMAGE_GEN_MAX_DAILY_LIMIT = 1000;

/**
 * A model, named with its service: `cloudflare:@cf/black-forest-labs/flux-2-klein-4b`,
 * `openrouter:google/gemini-2.5-flash-image`. One string, so a route, the allowlist and an agent's request all
 * name a model the same way.
 */
export const ImageGenModelRefSchema = z
  .string()
  .max(200)
  .regex(
    /^(cloudflare|openrouter):[A-Za-z0-9@][A-Za-z0-9@._/:-]{0,159}$/,
    'name a model as "cloudflare:<model id>" or "openrouter:<model id>"',
  );
export type ImageGenModelRef = z.infer<typeof ImageGenModelRefSchema>;

/** Splits a model reference into its service and the service's own model id. */
export function parseImageGenModelRef(ref: string): { provider: ImageGenProvider; model: string } | null {
  const parsed = ImageGenModelRefSchema.safeParse(ref);
  if (!parsed.success) return null;
  const at = ref.indexOf(':');
  return { provider: ref.slice(0, at) as ImageGenProvider, model: ref.slice(at + 1) };
}

/** What each quality uses when the admin has not chosen: both run on Cloudflare's free daily allowance. */
export const IMAGE_GEN_DEFAULT_ROUTES: Readonly<Record<ImageGenQuality, ImageGenModelRef>> = {
  draft: 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b',
  final: 'cloudflare:@cf/black-forest-labs/flux-2-klein-9b',
};

export const IMAGE_GEN_DEFAULT_DAILY_LIMITS: Readonly<Record<ImageGenQuality, number>> = { draft: 40, final: 10 };

/** Where a generated image is filed when the request names no folder. */
export const IMAGE_GEN_DEFAULT_FOLDER = 'ai-images';

const DailyLimitSchema = z.number().int().min(0).max(IMAGE_GEN_MAX_DAILY_LIMIT);

/** `POST /projects/:id/images/generate` */
export const ImageGenerateRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'describe the image').max(IMAGE_GEN_PROMPT_MAX),
  quality: ImageGenQualitySchema.default('draft'),
  aspect: ImageGenAspectSchema.default('1:1'),
  /** Images of this project (media ids) the model works from: a subject to keep, a style to follow, a photo to edit. */
  referenceImages: z.array(IdSchema).max(IMAGE_GEN_MAX_REFERENCES).optional(),
  /** A model from the admin's list, instead of the one the quality uses. */
  model: ImageGenModelRefSchema.optional(),
  alt: MediaAltSchema.optional(),
  folder: MediaFolderSchema.optional(),
});
export type ImageGenerateRequest = z.infer<typeof ImageGenerateRequestSchema>;

/** An amount in USD: the lowest and the highest it can come to (the same when the price is exact). */
export interface ImageGenCost {
  min: number;
  max: number;
}

/**
 * What one image from a model costs, worked out BEFORE it is made from the service's published prices — the price
 * past any free allowance. Each result still reports what it really cost (OpenRouter), and that is what is recorded.
 */
export interface ImageGenModelPrice {
  /** One image of each quality, at the size that quality asks for; null when it cannot be known up front (priced by tokens). */
  perImage: Record<ImageGenQuality, ImageGenCost | null>;
  /** Charged on top for each reference image, when the service charges for them. */
  perReference?: ImageGenCost;
  /** Reference images cost extra, by an amount not worked out here. */
  referencesExtra?: boolean;
  /** It is priced by the tokens an image takes — why a quality's price can be null. */
  byTokens?: boolean;
  /** Images of each quality a day that cost nothing (Cloudflare's free allowance, were this the only model used). */
  freePerDay?: Record<ImageGenQuality, number>;
}

/** A model as a person or an agent chooses it. */
export interface ImageGenModelSummary {
  ref: ImageGenModelRef;
  label: string;
  /** How many reference images it takes (0 = none). */
  maxReferences: number;
  /** What an image costs, when the service's prices could be read. */
  price?: ImageGenModelPrice;
  /** False when its service's model list was read and the model is no longer in it — a request for it is refused. */
  offered?: boolean;
}

/** A model the admin can pick, with what it costs. */
export interface ImageGenModelOption extends ImageGenModelSummary {
  provider: ImageGenProvider;
  description?: string;
  /** What this platform has paid for it so far, per quality, as the service reported each image's cost. */
  paid?: Partial<Record<ImageGenQuality, { averageUsd: number; images: number }>>;
}

/**
 * A model to suggest to an administrator who does not know the field: a few choices that cover what a website needs,
 * with what each is for. ★ Only a model its service still lists is shown, so an entry that goes stale disappears
 * rather than misleads; revisit the list when the services' catalogs move on.
 */
export interface ImageGenRecommendation {
  ref: ImageGenModelRef;
  /** What it is for, in a word or two: "Free drafts", "Balanced". */
  pick: string;
  /** The qualities it suits. */
  for: readonly ImageGenQuality[];
  /** Why, in one sentence an administrator can act on. */
  why: string;
  /** The one to choose when unsure, for each of its qualities. */
  star?: boolean;
  /** Ticked in a new set-up's list of models a request may name — those worth naming, never the costliest. */
  allow?: boolean;
}

export const IMAGE_GEN_RECOMMENDED: readonly ImageGenRecommendation[] = [
  {
    ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-4b',
    pick: 'Free drafts',
    for: ['draft'],
    star: true,
    why: "Quick sketches to try ideas, within Cloudflare's free daily allowance.",
  },
  {
    ref: 'cloudflare:@cf/black-forest-labs/flux-2-klein-9b',
    pick: 'Free finals',
    for: ['final'],
    why: "Finals at no cost while the day's free allowance lasts (a handful a day), then billed by Cloudflare.",
  },
  {
    ref: 'openrouter:black-forest-labs/flux-3-image-klein',
    pick: 'Budget',
    for: ['draft', 'final'],
    allow: true,
    why: 'The small FLUX 3 model: about a cent an image, and it keeps a subject from reference images.',
  },
  {
    ref: 'openrouter:black-forest-labs/flux-3-image',
    pick: 'Balanced',
    for: ['final'],
    star: true,
    allow: true,
    why: "Black Forest Labs' flagship: sharp, true to the prompt, up to 10 reference images — good value for a site's photos.",
  },
  {
    ref: 'openrouter:qwen/qwen-image-3',
    pick: 'Lettering',
    for: ['final'],
    allow: true,
    why: 'Renders text in an image precisely (signs, posters, labels) — the model to name when an image needs words.',
  },
  {
    ref: 'openrouter:google/gemini-nano-banana-3',
    pick: 'Premium',
    for: ['final'],
    why: "Google's newest image model, for edits from many reference images (up to 14).",
  },
];

/** "$0.07", "$0.0011", "$1.20" — a price as people read it. */
export function formatUsd(usd: number): string {
  if (usd <= 0) return '$0';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 0.01) return `$${Number(usd.toPrecision(2))}`;
  const cents = usd.toFixed(3);
  return `$${cents.endsWith('0') ? cents.slice(0, -1) : cents}`;
}

/** "$0.07", "$0.04–0.06", "up to $0.001" — or null when it is not known up front. */
export function formatImageGenCost(cost: ImageGenCost | null | undefined): string | null {
  if (!cost) return null;
  const low = formatUsd(cost.min);
  const high = formatUsd(cost.max);
  if (low === high) return low;
  return cost.min <= 0 ? `up to ${high}` : `${low}–${high.slice(1)}`;
}

/** `GET /admin/image-generation/models` */
export interface ImageGenModelsView {
  models: ImageGenModelOption[];
  /** A service whose list could not be read (its models are then missing above). */
  errors?: Array<{ provider: ImageGenProvider; error: string }>;
  /** Some prices are still being read (a cold cache, a slow service): asking again in a few seconds shows them. */
  pricesPending?: boolean;
}

/** `PUT /admin/image-generation` — a section `null` removes it, an omitted one keeps what is stored. */
export const ImageGenAdminInputSchema = z.object({
  cloudflare: z
    .object({
      accountId: z
        .string()
        .trim()
        .regex(/^[A-Fa-f0-9]{32}$/, 'the Cloudflare account ID is 32 hexadecimal characters (Workers AI → "Use REST API")'),
      /** Omit to keep the stored token. */
      apiToken: z.string().trim().min(1).max(512).optional(),
    })
    .nullable()
    .optional(),
  openrouter: z
    .object({
      /** Omit to keep the stored key. */
      apiKey: z.string().trim().min(1).max(512).optional(),
      /** Use the platform AI assistant's OpenRouter key instead of a key of its own. */
      useAssistantKey: z.boolean().default(false),
    })
    .nullable()
    .optional(),
  /** Each quality's model; a quality left unset uses {@link IMAGE_GEN_DEFAULT_ROUTES}. Omit to keep what is stored. */
  routes: z.object({ draft: ImageGenModelRefSchema.optional(), final: ImageGenModelRefSchema.optional() }).optional(),
  /** The other models a request may name. Omit to keep what is stored. */
  allowed: z.array(ImageGenModelRefSchema).max(IMAGE_GEN_MAX_ALLOWED_MODELS).optional(),
  /** Images per project per UTC day. Omit to keep what is stored. */
  dailyLimits: z.object({ draft: DailyLimitSchema, final: DailyLimitSchema }).optional(),
});
export type ImageGenAdminInput = z.infer<typeof ImageGenAdminInputSchema>;

/** `GET /admin/image-generation` — secrets as presence flags only. */
export interface ImageGenAdminView {
  cloudflare: { accountId: string; hasToken: boolean } | null;
  openrouter: { hasKey: boolean; useAssistantKey: boolean } | null;
  /** The platform assistant runs on OpenRouter with a key, so `useAssistantKey` has a key to use. */
  assistantHasOpenRouterKey: boolean;
  /** As stored; a quality left unset uses {@link IMAGE_GEN_DEFAULT_ROUTES}. */
  routes: Partial<Record<ImageGenQuality, ImageGenModelRef>>;
  allowed: ImageGenModelRef[];
  dailyLimits: Record<ImageGenQuality, number>;
}

/** `POST /admin/image-generation/test` */
export const ImageGenTestInputSchema = z.object({ provider: ImageGenProviderSchema });

/** `PUT /projects/:id/image-generation` — a person in the editor only. */
export const ProjectImageGenInputSchema = z.object({ enabled: z.boolean() });

/** `GET /projects/:id/image-generation` */
export interface ProjectImageGenView {
  /** A project member switched generated images on for this project. */
  enabled: boolean;
  /** Who last switched it, and when (ISO). */
  changedBy?: string;
  changedAt?: string;
  /** The instance has a service set up for both qualities; without it nothing can be generated. */
  available: boolean;
  /** Why it is not available, in a sentence, when it is not. */
  unavailableReason?: string;
  models: { draft: ImageGenModelSummary | null; final: ImageGenModelSummary | null; allowed: ImageGenModelSummary[] };
  /** Today's use (UTC day): images made and the project's daily limit, per quality. */
  today: Record<ImageGenQuality, { used: number; limit: number }>;
  /** The caller may switch it: a writer, in the editor (not through a token). */
  canSwitch: boolean;
}

/** `POST /projects/:id/images/generate` → 201 */
export interface ImageGenerateResult {
  item: ImageAsset;
  generation: {
    ref: ImageGenModelRef;
    label: string;
    quality: ImageGenQuality;
    width: number;
    height: number;
    /** What the service reported it charged, in USD, when it reports it. */
    costUsd?: number;
    /** Images left today for each quality (left out in the rare case it could not be read after the image was stored). */
    remaining?: Record<ImageGenQuality, number>;
  };
  /** A small WebP of the result (only when `?preview=1`), so an agent can look at what it made. */
  preview?: { mimeType: 'image/webp'; base64: string };
}

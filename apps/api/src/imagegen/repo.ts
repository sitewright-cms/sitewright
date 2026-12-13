import { and, count, eq, gte, isNotNull, sql } from 'drizzle-orm';
import {
  IMAGE_GEN_DEFAULT_DAILY_LIMITS,
  IMAGE_GEN_QUALITIES,
  ImageGenModelRefSchema,
  type ImageGenAdminInput,
  type ImageGenModelRef,
  type ImageGenQuality,
} from '@sitewright/schema';
import type { Database } from '../db/client.js';
import { IMAGE_GEN_CONFIG_ID, imageGenConfig, imageGenerations, imageGenProjects } from '../db/schema.js';
import { decryptSecret, encryptSecret } from '../crypto/secret.js';
import { EncryptionUnavailableError } from '../repo/instance-settings.js';
import { newId } from '../id.js';

/** The instance's image-generation set-up, secrets decrypted (server-side use only). */
export interface ImageGenConfig {
  cloudflare: { accountId: string; apiToken: string | null } | null;
  openrouter: { apiKey: string | null; useAssistantKey: boolean } | null;
  routes: Partial<Record<ImageGenQuality, ImageGenModelRef>>;
  allowed: ImageGenModelRef[];
  dailyLimits: Record<ImageGenQuality, number>;
}

interface Secrets {
  cloudflareToken?: string;
  openrouterKey?: string;
}

/** How far back "what it cost on average" looks: long enough to have images, short enough to follow price changes. */
export const PAID_WINDOW_DAYS = 90;

/** The UTC day a moment falls in, as the daily limits count it. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Model references from storage, keeping only valid ones (a hand-edited row cannot smuggle in anything else). */
function refs(raw: unknown): ImageGenModelRef[] {
  return Array.isArray(raw) ? raw.filter((r): r is string => ImageGenModelRefSchema.safeParse(r).success) : [];
}

export class ImageGenRepository {
  constructor(
    private readonly db: Database,
    private readonly encryptionKey?: Buffer,
  ) {}

  /** The set-up, or null when nothing is stored. Throws when secrets are stored but the encryption key is missing. */
  async getConfig(): Promise<ImageGenConfig | null> {
    const [row] = await this.db.select().from(imageGenConfig).where(eq(imageGenConfig.id, IMAGE_GEN_CONFIG_ID));
    if (!row) return null;
    const secrets = this.readSecrets(row.secret);
    const routes: Partial<Record<ImageGenQuality, ImageGenModelRef>> = {};
    for (const q of IMAGE_GEN_QUALITIES) {
      const ref = (row.routes as Record<string, unknown>)[q];
      if (typeof ref === 'string' && ImageGenModelRefSchema.safeParse(ref).success) routes[q] = ref;
    }
    return {
      cloudflare: row.cloudflareAccountId ? { accountId: row.cloudflareAccountId, apiToken: secrets.cloudflareToken ?? null } : null,
      openrouter: row.openrouterEnabled ? { apiKey: secrets.openrouterKey ?? null, useAssistantKey: row.openrouterUseAssistantKey } : null,
      routes,
      allowed: refs(row.allowed),
      dailyLimits: { draft: row.draftDailyLimit, final: row.finalDailyLimit },
    };
  }

  /**
   * Saves the set-up. A service given as an object is set (a secret left out keeps the stored one), `null` removes
   * it with its secret, and anything left out — a service, the routes, the list, the limits — stays as it is.
   */
  async saveConfig(input: ImageGenAdminInput): Promise<void> {
    const current = await this.getConfig();
    const secrets: Secrets = {};
    let accountId: string | null = current?.cloudflare?.accountId ?? null;
    if (input.cloudflare === null) accountId = null;
    else if (input.cloudflare) accountId = input.cloudflare.accountId.toLowerCase();
    if (input.cloudflare !== null) {
      const token = input.cloudflare?.apiToken ?? current?.cloudflare?.apiToken ?? undefined;
      if (accountId && token) secrets.cloudflareToken = token;
    }
    let openrouterEnabled = current?.openrouter !== null && current?.openrouter !== undefined;
    let useAssistantKey = current?.openrouter?.useAssistantKey ?? false;
    if (input.openrouter === null) {
      openrouterEnabled = false;
      useAssistantKey = false;
    } else if (input.openrouter) {
      openrouterEnabled = true;
      useAssistantKey = input.openrouter.useAssistantKey;
    }
    if (openrouterEnabled) {
      const key = input.openrouter?.apiKey ?? current?.openrouter?.apiKey ?? undefined;
      if (key) secrets.openrouterKey = key;
    }
    const secret = Object.keys(secrets).length > 0 ? this.encrypt(JSON.stringify(secrets)) : null;
    const values = {
      cloudflareAccountId: accountId,
      secret,
      openrouterEnabled,
      openrouterUseAssistantKey: useAssistantKey,
      routes: { ...(input.routes ?? current?.routes ?? {}) },
      allowed: [...new Set(input.allowed ?? current?.allowed ?? [])],
      draftDailyLimit: (input.dailyLimits ?? current?.dailyLimits ?? IMAGE_GEN_DEFAULT_DAILY_LIMITS).draft,
      finalDailyLimit: (input.dailyLimits ?? current?.dailyLimits ?? IMAGE_GEN_DEFAULT_DAILY_LIMITS).final,
      updatedAt: new Date(),
    };
    await this.db
      .insert(imageGenConfig)
      .values({ id: IMAGE_GEN_CONFIG_ID, ...values })
      .onConflictDoUpdate({ target: imageGenConfig.id, set: values });
  }

  /** The daily limits in force (the defaults until an admin saves the set-up). */
  async dailyLimits(): Promise<Record<ImageGenQuality, number>> {
    const [row] = await this.db
      .select({ draft: imageGenConfig.draftDailyLimit, final: imageGenConfig.finalDailyLimit })
      .from(imageGenConfig)
      .where(eq(imageGenConfig.id, IMAGE_GEN_CONFIG_ID));
    return row ? { draft: row.draft, final: row.final } : { ...IMAGE_GEN_DEFAULT_DAILY_LIMITS };
  }

  /** The project's switch, or null when nobody has ever switched it (off). */
  async getProject(projectId: string): Promise<{ enabled: boolean; changedBy: string; changedAt: Date } | null> {
    const [row] = await this.db.select().from(imageGenProjects).where(eq(imageGenProjects.projectId, projectId));
    return row ? { enabled: row.enabled, changedBy: row.changedBy, changedAt: row.changedAt } : null;
  }

  async setProject(projectId: string, enabled: boolean, userId: string, at = new Date()): Promise<void> {
    await this.db
      .insert(imageGenProjects)
      .values({ projectId, enabled, changedBy: userId, changedAt: at })
      .onConflictDoUpdate({ target: imageGenProjects.projectId, set: { enabled, changedBy: userId, changedAt: at } });
  }

  /**
   * Claims one generation against the project's daily limit for its quality. ★ ONE statement inserts the claim only
   * while the day's count is under the limit, so two requests at once cannot both take the last image (SQLite runs a
   * statement whole; a count-then-insert would let both read the same count). Answers the claim's id, or null when
   * the limit is reached.
   */
  async claim(
    c: { projectId: string; userId: string; actor: 'agent' | 'user'; quality: ImageGenQuality; provider: string; model: string; limit: number },
    at = new Date(),
  ): Promise<string | null> {
    const id = newId();
    const day = utcDay(at);
    const res = await this.db.run(sql`
      INSERT INTO image_generations (id, project_id, user_id, actor, day, quality, provider, model, status, created_at)
      SELECT ${id}, ${c.projectId}, ${c.userId}, ${c.actor}, ${day}, ${c.quality}, ${c.provider}, ${c.model}, 'pending', ${at.getTime()}
      WHERE (SELECT count(*) FROM image_generations WHERE project_id = ${c.projectId} AND day = ${day} AND quality = ${c.quality}) < ${c.limit}`);
    return res.rowsAffected === 1 ? id : null;
  }

  /** The image was made and stored. */
  async settle(id: string, assetId: string, costUsd?: number): Promise<void> {
    await this.db
      .update(imageGenerations)
      .set({ status: 'done', assetId, ...(costUsd !== undefined ? { costMicros: Math.round(costUsd * 1_000_000) } : {}) })
      .where(eq(imageGenerations.id, id));
  }

  /** The service certainly made nothing: the claim is given back. */
  async release(id: string): Promise<void> {
    await this.db.delete(imageGenerations).where(eq(imageGenerations.id, id));
  }

  /** It may have been made (and charged): the claim stays, counting against the day. */
  async fail(id: string): Promise<void> {
    await this.db.update(imageGenerations).set({ status: 'failed' }).where(eq(imageGenerations.id, id));
  }

  /**
   * What each model's images cost on average over the last {@link PAID_WINDOW_DAYS} days, per quality, across every
   * project — from the costs the services reported (OpenRouter does; Cloudflare does not, so its models have none).
   */
  async averageCosts(at = new Date()): Promise<Array<{ provider: string; model: string; quality: string; averageUsd: number; images: number }>> {
    const since = new Date(at.getTime() - PAID_WINDOW_DAYS * 86_400_000);
    const rows = await this.db
      .select({
        provider: imageGenerations.provider,
        model: imageGenerations.model,
        quality: imageGenerations.quality,
        micros: sql<number>`avg(${imageGenerations.costMicros})`,
        images: count(),
      })
      .from(imageGenerations)
      .where(and(eq(imageGenerations.status, 'done'), isNotNull(imageGenerations.costMicros), gte(imageGenerations.createdAt, since)))
      .groupBy(imageGenerations.provider, imageGenerations.model, imageGenerations.quality);
    return rows.map((r) => ({ provider: r.provider, model: r.model, quality: r.quality, averageUsd: Math.round(Number(r.micros)) / 1_000_000, images: r.images }));
  }

  /** Images claimed today per quality. */
  async usedToday(projectId: string, at = new Date()): Promise<Record<ImageGenQuality, number>> {
    const rows = await this.db
      .select({ quality: imageGenerations.quality, n: count() })
      .from(imageGenerations)
      .where(and(eq(imageGenerations.projectId, projectId), eq(imageGenerations.day, utcDay(at))))
      .groupBy(imageGenerations.quality);
    const out: Record<ImageGenQuality, number> = { draft: 0, final: 0 };
    for (const r of rows) if (r.quality === 'draft' || r.quality === 'final') out[r.quality] = r.n;
    return out;
  }

  private encrypt(plaintext: string): { iv: string; ct: string; tag: string } {
    if (!this.encryptionKey) throw new EncryptionUnavailableError();
    return encryptSecret(plaintext, this.encryptionKey);
  }

  private readSecrets(raw: { iv: string; ct: string; tag: string } | null): Secrets {
    if (!raw) return {};
    if (!this.encryptionKey) throw new EncryptionUnavailableError();
    const parsed = JSON.parse(decryptSecret(raw, this.encryptionKey)) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const p = parsed as Record<string, unknown>;
    return {
      ...(typeof p.cloudflareToken === 'string' ? { cloudflareToken: p.cloudflareToken } : {}),
      ...(typeof p.openrouterKey === 'string' ? { openrouterKey: p.openrouterKey } : {}),
    };
  }
}

import { newId } from '../id.js';
import { and, eq, gte, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { aiUsage } from '../db/schema.js';
import type { AiUsage } from '../ai/provider.js';

/** What a prompt-cache write and a cache read cost next to an ordinary input token (Anthropic pricing). */
export const CACHE_WRITE_WEIGHT = 1.25;
export const CACHE_READ_WEIGHT = 0.1;

/** A provider-reported count as a whole, non-negative number, so a malformed figure can't lower the totals. */
function tokenCount(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** Append-only AI usage ledger + monthly aggregation for quota enforcement (per-user + global). */
export class AiUsageRepository {
  constructor(private readonly db: Database) {}

  /** Records one completion's token usage. `projectId` is null for non-project ops. */
  async record(
    userId: string,
    projectId: string | null,
    model: string,
    usage: AiUsage,
  ): Promise<void> {
    await this.db.insert(aiUsage).values({
      id: newId(),
      userId,
      projectId,
      model,
      inputTokens: tokenCount(usage.inputTokens),
      outputTokens: tokenCount(usage.outputTokens),
      cacheReadTokens: tokenCount(usage.cacheReadTokens),
      cacheWriteTokens: tokenCount(usage.cacheWriteTokens),
      createdAt: new Date(),
    });
  }

  /**
   * Tokens charged since `since` — across the whole platform, or scoped to a single user (`userId`) and/or a
   * single project (`projectId`). The basis for the monthly platform / per-user / per-project quotas.
   *
   * Input and output count in full. Prompt-cache tokens count at their price next to an ordinary input token, so a
   * cap bounds spend whether or not the prefix was cached: a cache write costs 1.25×, a cache read 0.1×.
   */
  async tokensSince(since: Date, userId?: string, projectId?: string): Promise<number> {
    const filters = [gte(aiUsage.createdAt, since)];
    if (userId) filters.push(eq(aiUsage.userId, userId));
    if (projectId) filters.push(eq(aiUsage.projectId, projectId));
    const where = filters.length === 1 ? filters[0] : and(...filters);
    const [row] = await this.db
      .select({
        total: sql<number>`coalesce(round(sum(
          ${aiUsage.inputTokens} + ${aiUsage.outputTokens}
          + ${aiUsage.cacheWriteTokens} * ${CACHE_WRITE_WEIGHT} + ${aiUsage.cacheReadTokens} * ${CACHE_READ_WEIGHT}
        )), 0)`,
      })
      .from(aiUsage)
      .where(where);
    return Number(row?.total ?? 0);
  }
}

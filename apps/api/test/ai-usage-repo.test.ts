import { describe, it, expect } from 'vitest';
import { makeTestDb } from './helpers.js';
import { registerAccount } from '../src/repo/accounts.js';
import { AiUsageRepository, CACHE_READ_WEIGHT, CACHE_WRITE_WEIGHT } from '../src/repo/ai-usage.js';

describe('AiUsageRepository', () => {
  it('counts prompt-cache tokens toward the totals at their price next to an input token', async () => {
    const db = await makeTestDb();
    const { userId } = await registerAccount(db, `usage-${Date.now()}@e2e.test`, 'Pw-secret-1');
    const repo = new AiUsageRepository(db);
    const since = new Date(Date.now() - 60_000);

    // A provider that reports no cache counts (OpenAI-compatible) records zeros.
    await repo.record(userId, 'p1', 'gpt-4o-mini', { inputTokens: 100, outputTokens: 20 });
    expect(await repo.tokensSince(since)).toBe(120);

    // 40 written + 1000 read: 40 × 1.25 + 1000 × 0.1 = 150 on top of the 10 + 5 uncached.
    await repo.record(userId, 'p1', 'claude-opus-5', { inputTokens: 10, outputTokens: 5, cacheWriteTokens: 40, cacheReadTokens: 1000 });
    expect(CACHE_WRITE_WEIGHT * 40 + CACHE_READ_WEIGHT * 1000).toBe(150);
    expect(await repo.tokensSince(since)).toBe(120 + 15 + 150);
    expect(await repo.tokensSince(since, userId, 'p1')).toBe(285);
    expect(await repo.tokensSince(since, undefined, 'other-project')).toBe(0);
  });

  it('records a malformed provider count as zero, so it cannot lower the totals', async () => {
    const db = await makeTestDb();
    const { userId } = await registerAccount(db, `usage-bad-${Date.now()}@e2e.test`, 'Pw-secret-1');
    const repo = new AiUsageRepository(db);
    await repo.record(userId, 'p1', 'm', { inputTokens: 10.7, outputTokens: -50, cacheReadTokens: Number.NaN, cacheWriteTokens: Infinity });
    expect(await repo.tokensSince(new Date(Date.now() - 60_000))).toBe(10);
  });
});

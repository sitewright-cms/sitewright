import { describe, expect, it, vi } from 'vitest';
import { JsonSnapshotCache } from '../src/social/json-snapshot-cache.js';

/** A repo with one JSON feed per project, whose document and fetch time the test sets. */
function fakeRepo() {
  const docs = new Map<string, { data: unknown; bytes: number; fetchedAt: Date }>();
  const repo = {
    jsonSnapshotStamp: vi.fn(async (projectId: string) => {
      if (projectId === 'none') return null;
      const doc = docs.get(projectId);
      return { feedId: `feed-${projectId}`, fetchedAt: doc ? doc.fetchedAt.getTime() : null };
    }),
    getSnapshot: vi.fn(async (feedId: string) => docs.get(feedId.replace(/^feed-/, '')) ?? null),
  };
  const put = (projectId: string, data: unknown, bytes: number, at: number) => docs.set(projectId, { data, bytes, fetchedAt: new Date(at) });
  return { repo, put };
}

describe('JsonSnapshotCache', () => {
  it('reads a document once per fetch, and again after a newer fetch', async () => {
    const { repo, put } = fakeRepo();
    const cache = new JsonSnapshotCache(repo);
    put('p1', { title: 'A' }, 10, 1000);
    expect(await cache.get('p1')).toEqual({ data: { title: 'A' } });
    expect(await cache.get('p1')).toEqual({ data: { title: 'A' } });
    expect(repo.getSnapshot).toHaveBeenCalledTimes(1);
    put('p1', { title: 'B' }, 10, 2000);
    expect(await cache.get('p1')).toEqual({ data: { title: 'B' } });
    expect(repo.getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('without a JSON feed it gives nothing, so the old JSON data URL is read; before its first document, an empty one', async () => {
    const { repo } = fakeRepo();
    const cache = new JsonSnapshotCache(repo);
    expect(await cache.get('none')).toBeNull();
    expect(await cache.get('p2')).toEqual({ data: undefined });
    expect(repo.getSnapshot).not.toHaveBeenCalled();
  });

  it('holds at most its byte budget, letting the least recently used go first', async () => {
    const { repo, put } = fakeRepo();
    const cache = new JsonSnapshotCache(repo, 25);
    put('a', 'A', 10, 1);
    put('b', 'B', 10, 1);
    put('c', 'C', 10, 1);
    await cache.get('a');
    await cache.get('b');
    await cache.get('a'); // a is now the most recently used
    await cache.get('c'); // 30 bytes > 25: b goes
    repo.getSnapshot.mockClear();
    await cache.get('a');
    await cache.get('c');
    expect(repo.getSnapshot).not.toHaveBeenCalled();
    await cache.get('b');
    expect(repo.getSnapshot).toHaveBeenCalledTimes(1);
  });

  it('serves a document larger than the budget without keeping it', async () => {
    const { repo, put } = fakeRepo();
    const cache = new JsonSnapshotCache(repo, 5);
    put('big', { x: 1 }, 50, 1);
    expect(await cache.get('big')).toEqual({ data: { x: 1 } });
    expect(await cache.get('big')).toEqual({ data: { x: 1 } });
    expect(repo.getSnapshot).toHaveBeenCalledTimes(2);
  });
});

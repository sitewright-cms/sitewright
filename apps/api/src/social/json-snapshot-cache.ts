import type { SocialFeedRepository } from './repo.js';

/**
 * The JSON feed documents `{{ website.json_data }}` renders, parsed once per fetch. The single-page preview renders on
 * every keystroke and a document can be 2 MB, so reading and parsing it per render is not an option: one small query
 * (the feed and its fetch time) says whether the copy held here is still the stored one, and only a newer fetch reads
 * the document again. Bounded in bytes, least recently used first. The parsed value is shared: renders only read it.
 */
export class JsonSnapshotCache {
  private readonly entries = new Map<string, { feedId: string; fetchedAt: number; bytes: number; data: unknown }>();
  private total = 0;

  constructor(
    private readonly repo: Pick<SocialFeedRepository, 'jsonSnapshotStamp' | 'getSnapshot'>,
    private readonly maxBytes = 32 * 1024 * 1024,
  ) {}

  /**
   * The project's JSON feed document; `data` is undefined while the feed has not fetched one yet. Null when the
   * project has no JSON feed: then the website settings' JSON data URL (if any) is read instead, as before data feeds.
   * A JSON feed replaces that address for good (setting it up clears it), so it is never the fallback for one.
   */
  async get(projectId: string): Promise<{ data: unknown } | null> {
    const stamp = await this.repo.jsonSnapshotStamp(projectId);
    if (!stamp || stamp.fetchedAt === null) {
      this.drop(projectId);
      return stamp ? { data: undefined } : null;
    }
    const held = this.entries.get(projectId);
    if (held && held.feedId === stamp.feedId && held.fetchedAt === stamp.fetchedAt) {
      // Most recently used goes last: eviction starts at the front.
      this.entries.delete(projectId);
      this.entries.set(projectId, held);
      return { data: held.data };
    }
    this.drop(projectId);
    const snapshot = await this.repo.getSnapshot(stamp.feedId);
    if (!snapshot) return { data: undefined }; // dropped since the stamp was read: a new address, or the feed removed
    if (snapshot.bytes <= this.maxBytes) {
      this.entries.set(projectId, { feedId: stamp.feedId, fetchedAt: snapshot.fetchedAt.getTime(), bytes: snapshot.bytes, data: snapshot.data });
      this.total += snapshot.bytes;
      for (const [key, entry] of this.entries) {
        if (this.total <= this.maxBytes) break;
        this.entries.delete(key);
        this.total -= entry.bytes;
      }
    }
    return { data: snapshot.data };
  }

  private drop(projectId: string): void {
    const entry = this.entries.get(projectId);
    if (!entry) return;
    this.entries.delete(projectId);
    this.total -= entry.bytes;
  }
}

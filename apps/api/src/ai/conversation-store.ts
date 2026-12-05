import type { AgentMessage } from './agent-provider.js';

/** One chat with the on-page assistant, kept between messages so a follow-up carries the conversation. */
export interface Conversation {
  userId: string;
  projectId: string;
  messages: AgentMessage[];
  /** Fingerprint of the system prompt + tool set the stored reasoning blocks were produced under (they are bound to both). */
  binding?: string;
  updatedAt: number;
  /** A message is being handled. A busy conversation is never evicted. */
  busy: boolean;
}

export interface ConversationLimits {
  /** An idle conversation is dropped after this long. */
  ttlMs: number;
  /** A conversation claimed this long ago and never released is dropped: its request failed without letting go. */
  busyTtlMs: number;
  /** Conversations held at once, across all users. */
  maxConversations: number;
  /** Conversations one user may hold at once. */
  maxPerUser: number;
  /** Characters of history held between messages, across all users: a stand-in for its memory, as attachments and
   *  screenshots are base64 text. A conversation's growth while a message is being handled counts once it is done. */
  maxChars: number;
  /** The same, for one user's conversations. A conversation larger than this on its own is not kept. */
  maxCharsPerUser: number;
}

export type BeginResult =
  | { ok: true; conversation: Conversation }
  | { ok: false; reason: 'not_found' | 'busy' | 'user_limit' | 'full' };

/** Characters a transcript holds, as a stand-in for its memory. */
export function transcriptChars(messages: readonly AgentMessage[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.role === 'user') n += m.content.length + (m.attachments ?? []).reduce((s, a) => s + a.data.length, 0);
    else if (m.role === 'assistant') n += (JSON.stringify(m.parts) ?? '').length;
    else n += m.content.reduce((s, p) => s + (p.type === 'text' ? p.text.length : p.data.length), 0);
  }
  return n;
}

/**
 * The on-page assistant's conversations, in memory, within fixed limits: how many conversations are held in all and
 * per user, and how much history they hold. When a limit is reached the idle conversation updated longest ago goes
 * first (its next message starts afresh, as after the idle timeout), one of the same user's while that user is over
 * their share. Conversations being worked on stay.
 */
export class ConversationStore {
  private readonly items = new Map<string, { conversation: Conversation; chars: number; claimedAt: number }>();
  private chars = 0;

  constructor(
    private readonly limits: ConversationLimits,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.items.size;
  }

  get storedChars(): number {
    return this.chars;
  }

  /**
   * Claim a conversation for one message: resume the user's own, or start one when the id is new. A conversation
   * belongs to the user and project that started it; for anyone else it does not exist.
   */
  begin(id: string, userId: string, projectId: string): BeginResult {
    this.sweep();
    const item = this.items.get(id);
    if (item) {
      const existing = item.conversation;
      if (existing.userId !== userId || existing.projectId !== projectId) return { ok: false, reason: 'not_found' };
      if (existing.busy) return { ok: false, reason: 'busy' };
      existing.busy = true;
      item.claimedAt = this.now();
      return { ok: true, conversation: existing };
    }
    // Making room for the user evicts one of theirs, which also takes the total below its limit.
    if (this.countFor(userId) >= this.limits.maxPerUser && !this.evictOldest(userId)) return { ok: false, reason: 'user_limit' };
    if (this.items.size >= this.limits.maxConversations && !this.evictOldest()) return { ok: false, reason: 'full' };
    const conversation: Conversation = { userId, projectId, messages: [], updatedAt: this.now(), busy: true };
    this.items.set(id, { conversation, chars: 0, claimedAt: this.now() });
    return { ok: true, conversation };
  }

  /**
   * The message is handled: release the conversation `begin` handed out, then make room if its history took its user
   * or the store past a limit. A conversation too large to keep on its own is let go rather than making room for it.
   */
  end(id: string, conversation: Conversation): void {
    const item = this.items.get(id);
    // Gone (dropped as stuck), or since started afresh by another request: nothing of this one's to release.
    if (item?.conversation !== conversation) return;
    conversation.busy = false;
    conversation.updatedAt = this.now();
    const chars = transcriptChars(conversation.messages);
    this.chars += chars - item.chars;
    item.chars = chars;
    if (chars > this.limits.maxCharsPerUser) return this.remove(id);
    while (this.charsFor(conversation.userId) > this.limits.maxCharsPerUser) if (!this.evictOldest(conversation.userId)) break;
    while (this.chars > this.limits.maxChars) if (!this.evictOldest()) break;
  }

  private sweep(): void {
    const idleCutoff = this.now() - this.limits.ttlMs;
    const busyCutoff = this.now() - this.limits.busyTtlMs;
    for (const [id, { conversation, claimedAt }] of this.items) {
      if (conversation.busy ? claimedAt < busyCutoff : conversation.updatedAt < idleCutoff) this.remove(id);
    }
  }

  private countFor(userId: string): number {
    let n = 0;
    for (const { conversation } of this.items.values()) if (conversation.userId === userId) n++;
    return n;
  }

  private charsFor(userId: string): number {
    let n = 0;
    for (const { conversation, chars } of this.items.values()) if (conversation.userId === userId) n += chars;
    return n;
  }

  /** Drop the idle conversation updated longest ago (of one user, when given). False when every one is busy. */
  private evictOldest(userId?: string): boolean {
    let oldest: { id: string; at: number } | undefined;
    for (const [id, { conversation }] of this.items) {
      if (conversation.busy || (userId !== undefined && conversation.userId !== userId)) continue;
      if (!oldest || conversation.updatedAt < oldest.at) oldest = { id, at: conversation.updatedAt };
    }
    if (!oldest) return false;
    this.remove(oldest.id);
    return true;
  }

  private remove(id: string): void {
    const item = this.items.get(id);
    if (!item) return;
    this.chars -= item.chars;
    this.items.delete(id);
  }
}

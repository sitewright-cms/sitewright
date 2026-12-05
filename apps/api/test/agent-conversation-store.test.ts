import { describe, it, expect } from 'vitest';
import { ConversationStore, transcriptChars, type Conversation, type ConversationLimits } from '../src/ai/conversation-store.js';
import { TurnTally, estimateInputTokens, estimateTokens } from '../src/ai/usage-estimate.js';
import type { AgentMessage } from '../src/ai/agent-provider.js';

const LIMITS: ConversationLimits = { ttlMs: 1_000, busyTtlMs: 5_000, maxConversations: 4, maxPerUser: 2, maxChars: 100, maxCharsPerUser: 60 };

/** A store on a clock the test moves by hand. */
function storeAt(limits: ConversationLimits = LIMITS): { store: ConversationStore; tick: (ms: number) => void } {
  let now = 0;
  return { store: new ConversationStore(limits, () => now), tick: (ms) => (now += ms) };
}

/** Claim a conversation for one message, failing the test if the store refuses. */
function claim(store: ConversationStore, id: string, userId: string): Conversation {
  const result = store.begin(id, userId, 'p');
  if (!result.ok) throw new Error(`could not claim ${id}: ${result.reason}`);
  return result.conversation;
}

/** Claim a conversation, give it a history, and release it. */
function converse(store: ConversationStore, id: string, userId: string, messages: AgentMessage[] = []): void {
  const conversation = claim(store, id, userId);
  conversation.messages = messages;
  store.end(id, conversation);
}

const said = (text: string): AgentMessage[] => [{ role: 'user', content: text }];

describe('ConversationStore', () => {
  it('resumes a conversation for its owner, and hides it from any other user or project', () => {
    const { store } = storeAt();
    converse(store, 'c1', 'u1', said('hi'));
    const again = claim(store, 'c1', 'u1');
    expect(again.messages).toEqual(said('hi'));
    store.end('c1', again);
    expect(store.begin('c1', 'u2', 'p')).toEqual({ ok: false, reason: 'not_found' });
    expect(store.begin('c1', 'u1', 'other-project')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('refuses a second message while the first is still being handled', () => {
    const { store } = storeAt();
    const first = claim(store, 'c1', 'u1');
    expect(store.begin('c1', 'u1', 'p')).toEqual({ ok: false, reason: 'busy' });
    store.end('c1', first);
    expect(store.begin('c1', 'u1', 'p').ok).toBe(true);
  });

  it('drops a conversation left idle past the timeout, but not one in progress', () => {
    const { store, tick } = storeAt();
    converse(store, 'idle', 'u1', said('old'));
    claim(store, 'working', 'u1');
    tick(1_001);
    claim(store, 'new', 'u2');
    expect(store.size).toBe(2);
    expect(claim(store, 'idle', 'u1').messages).toEqual([]);
    expect(store.begin('working', 'u1', 'p')).toEqual({ ok: false, reason: 'busy' });
  });

  it('drops a conversation whose request never let go of it, and its late release touches nothing', () => {
    const { store, tick } = storeAt();
    const stuck = claim(store, 'c1', 'u1');
    tick(5_001);
    const retry = claim(store, 'c1', 'u1'); // the stuck claim was dropped, so this starts afresh
    expect(retry).not.toBe(stuck);
    store.end('c1', stuck);
    expect(store.begin('c1', 'u1', 'p')).toEqual({ ok: false, reason: 'busy' }); // the retry still holds it
    store.end('c1', retry);
    expect(store.begin('c1', 'u1', 'p').ok).toBe(true);
  });

  it('makes room for a user’s new conversation by dropping their oldest idle one, never someone else’s', () => {
    const { store, tick } = storeAt();
    converse(store, 'a1', 'u1', said('a1'));
    tick(1);
    converse(store, 'b1', 'u2', said('b1'));
    tick(1);
    converse(store, 'a2', 'u1', said('a2'));
    tick(1);
    converse(store, 'a3', 'u1', said('a3'));
    expect(store.size).toBe(3);
    // a1 went (u1's oldest), so it starts afresh; u2's b1, though older than a2, kept its history.
    expect(claim(store, 'a1', 'u1').messages).toEqual([]);
    expect(claim(store, 'b1', 'u2').messages).toEqual(said('b1'));
  });

  it('refuses a user who already has the limit of conversations in progress', () => {
    const { store } = storeAt();
    claim(store, 'a1', 'u1');
    claim(store, 'a2', 'u1');
    expect(store.begin('a3', 'u1', 'p')).toEqual({ ok: false, reason: 'user_limit' });
  });

  it('at the overall limit drops the oldest idle conversation, and refuses when every one is in progress', () => {
    const { store, tick } = storeAt({ ...LIMITS, maxConversations: 2 });
    converse(store, 'old', 'u1');
    tick(1);
    claim(store, 'working', 'u2');
    claim(store, 'new', 'u3');
    expect(store.size).toBe(2);
    expect(store.begin('newer', 'u4', 'p')).toEqual({ ok: false, reason: 'full' });
  });

  it('keeps the stored history within its size, dropping the oldest idle conversations first', () => {
    const { store, tick } = storeAt();
    converse(store, 'a', 'u1', said('x'.repeat(40)));
    tick(1);
    converse(store, 'b', 'u2', said('x'.repeat(40)));
    expect(store.storedChars).toBe(80);
    tick(1);
    converse(store, 'c', 'u3', said('x'.repeat(40)));
    expect(store.storedChars).toBe(80);
    expect(store.size).toBe(2);
    expect(claim(store, 'a', 'u1').messages).toEqual([]); // the oldest went, so it starts afresh
    expect(claim(store, 'b', 'u2').messages).toHaveLength(1);
  });

  it('a user over their share loses their own oldest history, not anyone else’s', () => {
    const { store, tick } = storeAt();
    converse(store, 'other', 'u2', said('x'.repeat(30)));
    tick(1);
    converse(store, 'a1', 'u1', said('x'.repeat(35)));
    tick(1);
    converse(store, 'a2', 'u1', said('x'.repeat(35)));
    expect(store.storedChars).toBe(65);
    expect(claim(store, 'other', 'u2').messages).toHaveLength(1);
    expect(claim(store, 'a1', 'u1').messages).toEqual([]);
  });

  it('lets go of a conversation too large to keep on its own, without making room for it first', () => {
    const { store, tick } = storeAt();
    converse(store, 'small', 'u2', said('x'.repeat(30)));
    tick(1);
    const huge = claim(store, 'huge', 'u1');
    huge.messages = said('x'.repeat(61));
    store.end('huge', huge);
    expect(store.size).toBe(1);
    expect(store.storedChars).toBe(30);
    expect(claim(store, 'small', 'u2').messages).toHaveLength(1);
    store.end('huge', huge); // already gone: nothing to release
  });
});

describe('transcriptChars', () => {
  it('counts text, base64 attachments and screenshots, and assistant turns', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'abc', attachments: [{ kind: 'image', mimeType: 'image/png', data: 'AAAA' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'ok' }] },
      { role: 'tool', toolCallId: 't', name: 'preview_page', content: [{ type: 'text', text: 'rendered' }, { type: 'image', data: 'BBBBBB', mimeType: 'image/jpeg' }] },
    ];
    expect(transcriptChars(messages)).toBe(3 + 4 + JSON.stringify([{ type: 'text', text: 'ok' }]).length + 8 + 6);
  });
});

describe('usage estimates', () => {
  it('estimates tokens at about two and a half characters each, rounding up', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(10)).toBe(4);
    expect(estimateTokens(11)).toBe(5);
  });

  it('counts a request’s text and a flat amount per image', () => {
    const tokens = estimateInputTokens({
      system: 'ssss',
      tools: [],
      messages: [
        { role: 'user', content: 'uuuu', attachments: [{ kind: 'image', mimeType: 'image/png', data: 'A'.repeat(1000) }] },
        { role: 'assistant', parts: [{ type: 'text', text: 'aaaa' }, { type: 'tool_use', id: 't', name: 'n', input: undefined }, { type: 'reasoning', block: {} }] },
        { role: 'tool', toolCallId: 't', name: 'n', content: [{ type: 'text', text: 'tttt' }, { type: 'image', data: 'B', mimeType: 'image/png' }] },
      ],
    });
    // 4 + "[]" + 4 + 4 + "" + "{}" + 4 = 20 characters → 8, plus two images.
    expect(tokens).toBe(8 + 2 * 1_600);
  });

  it('bills a turn as counted, estimating only what was never counted, and nothing before the provider accepted it', () => {
    const req = { system: 'x'.repeat(40), tools: [], messages: [] };
    const tally = new TurnTally();
    expect(tally.billed(req)).toEqual({ inputTokens: 0, outputTokens: 0 });
    tally.started = true;
    tally.wrote('y'.repeat(12));
    tally.wrote(undefined);
    expect(tally.billed(req)).toEqual({ inputTokens: 17, outputTokens: 5 });
    tally.usage.inputTokens = 7;
    tally.inputCounted = true;
    tally.usage.outputTokens = 1;
    tally.outputCounted = true;
    tally.usage.cacheReadTokens = 50;
    expect(tally.billed(req)).toEqual({ inputTokens: 7, outputTokens: 1, cacheReadTokens: 50 });
  });
});

import { AiProviderError } from './provider.js';
import type {
  AgentAttachment,
  AgentMessage,
  AgentProvider,
  AgentStopReason,
  AgentStreamEvent,
  AgentToolDef,
  AgentTurnRequest,
} from './agent-provider.js';
import { parseSseStream } from './sse-parse.js';
import { TurnTally } from './usage-estimate.js';

type FetchLike = typeof fetch;

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
/**
 * Per-turn output ceiling when the operator sets none. It caps thinking and the reply together: a full page's HTML in
 * one `put_page` call is ~8K, and a model that thinks by default spends part of the ceiling before it writes.
 */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 16_384;

/**
 * Anthropic Messages API adapter (streaming tool-use) for the on-page agent. Raw
 * `fetch`, no SDK — matches {@link AnthropicProvider}. Translates the neutral
 * {@link AgentMessage} model to Anthropic content blocks and normalizes the
 * streamed events back to {@link AgentStreamEvent}s.
 */
export class AnthropicAgentProvider implements AgentProvider {
  readonly model: string;

  constructor(
    private readonly apiKey: string,
    model: string = DEFAULT_MODEL,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly url: string = ANTHROPIC_URL,
  ) {
    this.model = model;
  }

  async *runTurn(req: AgentTurnRequest): AsyncIterable<AgentStreamEvent> {
    const tally = new TurnTally();
    try {
      yield* this.stream(req, tally);
    } catch (err) {
      // Cut off mid-stream: report what the turn was billed before failing it.
      if (tally.started) yield { type: 'usage', usage: tally.billed(req) };
      throw err;
    }
  }

  private async *stream(req: AgentTurnRequest, tally: TurnTally): AsyncIterable<AgentStreamEvent> {
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: req.model ?? this.model,
        max_tokens: req.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
        // No `thinking` parameter: models that think by default run adaptive thinking. Manual `budget_tokens`
        // thinking would require every final assistant turn to open with a thinking block, which the loop's
        // screenshot pruning and the route's reasoning reset (both drop blocks) do not keep.
        stream: true,
        // PROMPT CACHING: the system prompt + the (large, always-identical) tool schemas are resent on
        // EVERY turn of the loop (up to 25 per user message). Two ephemeral cache breakpoints — one on
        // the last tool, one on the system block — let Anthropic reuse that prefix (tool-defs cache
        // across ALL messages; system caches across the whole conversation), cutting input
        // cost + latency. (Prompt caching is GA; no beta header needed. OpenAI-compat caches server-side.)
        system: cacheableSystem(req.system),
        tools: withToolCache(req.tools.map(toAnthropicTool)),
        messages: toAnthropicMessages(req.messages),
      }),
      signal: req.signal,
    });
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '');
      throw new AiProviderError(`AI provider error ${res.status}: ${detail.slice(0, 200)}`, res.status);
    }

    tally.started = true;
    const usage = tally.usage;
    let stop: AgentStopReason = 'other';
    // Accumulate the JSON for each in-flight tool_use block, keyed by stream index.
    const toolBlocks = new Map<number, { id: string; name: string; json: string }>();
    // In-flight thinking / redacted_thinking blocks, built up from their deltas and handed on whole when they close.
    const reasoningBlocks = new Map<number, Record<string, unknown>>();

    for await (const ev of parseSseStream(res.body, req.signal)) {
      if (!ev.data || ev.data === '[DONE]') continue;
      let msg: AnthropicStreamMessage;
      try {
        msg = JSON.parse(ev.data) as AnthropicStreamMessage;
      } catch {
        continue;
      }
      switch (msg.type) {
        case 'message_start': {
          const u = msg.message?.usage;
          usage.inputTokens = u?.input_tokens ?? 0;
          // input_tokens is only the uncached tail; the cached prefix (tools + system + history) is reported apart.
          if (u?.cache_read_input_tokens != null) usage.cacheReadTokens = u.cache_read_input_tokens;
          if (u?.cache_creation_input_tokens != null) usage.cacheWriteTokens = u.cache_creation_input_tokens;
          tally.inputCounted = u?.input_tokens != null;
          break;
        }
        case 'content_block_start':
          if (msg.index == null || !msg.content_block) break;
          if (msg.content_block.type === 'tool_use') {
            toolBlocks.set(msg.index, { id: msg.content_block.id ?? '', name: msg.content_block.name ?? '', json: '' });
          } else if (REASONING_TYPES.has(msg.content_block.type ?? '')) {
            reasoningBlocks.set(msg.index, { ...msg.content_block });
          }
          break;
        case 'content_block_delta': {
          tally.wrote(msg.delta?.text ?? msg.delta?.partial_json ?? msg.delta?.thinking);
          if (msg.delta?.type === 'text_delta' && msg.delta.text) {
            yield { type: 'text_delta', text: msg.delta.text, block: msg.index };
            break;
          }
          if (msg.index == null) break;
          if (msg.delta?.type === 'input_json_delta') {
            const b = toolBlocks.get(msg.index);
            if (b) b.json += msg.delta.partial_json ?? '';
            break;
          }
          const r = reasoningBlocks.get(msg.index);
          if (r && msg.delta?.type === 'thinking_delta') r.thinking = String(r.thinking ?? '') + (msg.delta.thinking ?? '');
          else if (r && msg.delta?.type === 'signature_delta') r.signature = String(r.signature ?? '') + (msg.delta.signature ?? '');
          break;
        }
        case 'content_block_stop': {
          if (msg.index == null) break;
          const b = toolBlocks.get(msg.index);
          if (b) {
            toolBlocks.delete(msg.index);
            yield { type: 'tool_call', id: b.id, name: b.name, input: safeJson(b.json) };
          }
          const r = reasoningBlocks.get(msg.index);
          if (r) {
            reasoningBlocks.delete(msg.index);
            // A thinking block that never got its signature (a cut-off stream) could only ever be rejected on replay.
            if (r.type !== 'thinking' || r.signature) yield { type: 'reasoning', block: r };
          }
          break;
        }
        case 'message_delta':
          if (msg.usage?.output_tokens != null) {
            usage.outputTokens = msg.usage.output_tokens;
            tally.outputCounted = true;
          }
          if (msg.delta?.stop_reason) stop = mapStop(msg.delta.stop_reason);
          break;
        case 'error':
          // The provider failed the turn mid-stream (overloaded, say). Without this the cut-off reply would read as finished.
          throw new AiProviderError(`AI provider error: ${(msg.error?.message ?? 'the response stream failed').slice(0, 200)}`, 502);
        case 'message_stop':
          break;
        default:
          break;
      }
    }

    yield { type: 'usage', usage: tally.billed(req) };
    yield { type: 'stop', reason: stop };
  }
}

function toAnthropicTool(def: AgentToolDef): Record<string, unknown> {
  return { name: def.name, description: def.description, input_schema: def.parameters };
}

/** A user attachment → an Anthropic image or document content block (both take base64 sources). */
function toAnthropicAttachment(a: AgentAttachment): Record<string, unknown> {
  const type = a.kind === 'document' ? 'document' : 'image';
  return { type, source: { type: 'base64', media_type: a.mimeType, data: a.data } };
}

/** Content blocks that carry the model's reasoning; they go back to the API unchanged on every later request. */
const REASONING_TYPES = new Set(['thinking', 'redacted_thinking']);

/** The `ephemeral` cache breakpoint marker (5-minute TTL, GA prompt caching). */
const CACHE_CONTROL = { type: 'ephemeral' as const };

/**
 * System prompt as a cacheable content block. An ephemeral breakpoint here caches the whole prefix up
 * to and including the system prompt (tools + system) — reused across a loop's turns and every
 * follow-up message in the conversation. Empty system → omit (nothing to cache).
 */
function cacheableSystem(system: string): Array<Record<string, unknown>> | undefined {
  return system ? [{ type: 'text', text: system, cache_control: CACHE_CONTROL }] : undefined;
}

/**
 * Mark the LAST tool with a cache breakpoint so the entire (large, always-identical) tool-schema block
 * is cached and reused on every request — including across user messages, since the tool set never
 * changes within a conversation. Returns a NEW array (no mutation of the caller's tools).
 */
function withToolCache(tools: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  if (tools.length === 0) return tools;
  return tools.map((t, i) => (i === tools.length - 1 ? { ...t, cache_control: CACHE_CONTROL } : t));
}

/** Neutral → Anthropic: merge consecutive tool results into one user message. */
function toAnthropicMessages(messages: AgentMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let pendingToolResults: Array<Record<string, unknown>> | null = null;
  const flush = (): void => {
    if (pendingToolResults) {
      out.push({ role: 'user', content: pendingToolResults });
      pendingToolResults = null;
    }
  };
  for (const m of messages) {
    if (m.role === 'tool') {
      const content = m.content.map((p) =>
        p.type === 'text'
          ? { type: 'text', text: p.text }
          : { type: 'image', source: { type: 'base64', media_type: p.mimeType, data: p.data } },
      );
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content, ...(m.isError ? { is_error: true } : {}) };
      (pendingToolResults ??= []).push(block);
      continue;
    }
    flush();
    if (m.role === 'user') {
      if (m.attachments?.length) {
        // Attachments FIRST, then the text that refers to them (Anthropic's recommended order).
        const content = [...m.attachments.map(toAnthropicAttachment), { type: 'text', text: m.content }];
        out.push({ role: 'user', content });
      } else {
        out.push({ role: 'user', content: m.content });
      }
    } else {
      out.push({
        role: 'assistant',
        content: m.parts.map((p) =>
          p.type === 'reasoning'
            ? p.block // replayed exactly as received: its signature covers it
            : p.type === 'text'
              ? { type: 'text', text: p.text }
              : { type: 'tool_use', id: p.id, name: p.name, input: p.input },
        ),
      });
    }
  }
  flush();
  markHistoryForCache(out);
  return out;
}

/**
 * Add an incremental cache breakpoint on the LAST message so the whole prior transcript is cached and
 * reused next turn — including any UPLOADED ATTACHMENT (it sits in the first user message and would
 * otherwise be reprocessed on every turn). Anthropic matches the longest cached prefix, so the
 * breakpoint moving forward each turn extends the cache. 3rd ephemeral breakpoint (with system + the
 * last tool) — within Anthropic's 4-breakpoint limit.
 */
function markHistoryForCache(out: Array<Record<string, unknown>>): void {
  const last = out[out.length - 1];
  if (!last) return;
  if (typeof last.content === 'string') {
    last.content = [{ type: 'text', text: last.content, cache_control: CACHE_CONTROL }];
  } else if (Array.isArray(last.content) && last.content.length > 0) {
    const blocks = last.content as Array<Record<string, unknown>>;
    blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: CACHE_CONTROL };
  }
}

function mapStop(reason: string): AgentStopReason {
  if (reason === 'tool_use') return 'tool_use';
  if (reason === 'end_turn' || reason === 'stop_sequence') return 'end_turn';
  if (reason === 'max_tokens') return 'max_tokens';
  if (reason === 'refusal') return 'refusal';
  return 'other';
}

function safeJson(json: string): unknown {
  if (!json.trim()) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

interface AnthropicStreamMessage {
  type: string;
  index?: number;
  message?: { usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
  content_block?: { type?: string; id?: string; name?: string; [key: string]: unknown };
  delta?: { type?: string; text?: string; partial_json?: string; thinking?: string; signature?: string; stop_reason?: string };
  usage?: { output_tokens?: number };
  error?: { type?: string; message?: string };
}

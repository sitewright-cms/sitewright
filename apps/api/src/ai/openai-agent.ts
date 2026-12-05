import { AiProviderError } from './provider.js';
import type {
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

const DEFAULT_MODEL = 'gpt-4o-mini';
/** Per-turn output ceiling when the operator sets none — within what OpenAI-compatible models commonly accept. */
export const OPENAI_DEFAULT_MAX_TOKENS = 8192;

/**
 * OpenAI-compatible `/chat/completions` adapter (streaming function-calling). Works
 * with any endpoint that speaks the OpenAI wire format — OpenAI, OpenRouter, Groq,
 * Together, Mistral, a local llama.cpp server, or Gemini's compat endpoint — via a
 * configurable `baseURL` + `model`. Raw `fetch`, no SDK.
 *
 * Divergence handled here vs Anthropic: a separate `tool` role (not tool_result
 * content blocks), tool-call fragments keyed by `.index`, usage only in the trailing
 * chunk (needs `stream_options.include_usage`; estimated when a server omits it),
 * and no image support in a `tool` message (screenshots are replaced with a text note).
 */
export class OpenAiAgentProvider implements AgentProvider {
  readonly model: string;
  /** OpenRouter-only extras (attribution headers + Anthropic-style cache breakpoints) are gated on this,
   *  because `cache_control` in message content is rejected by real OpenAI + most other compat servers. */
  private readonly isOpenRouter: boolean;

  constructor(
    private readonly apiKey: string,
    model: string = DEFAULT_MODEL,
    private readonly baseURL: string = 'https://api.openai.com/v1',
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.model = model;
    this.isOpenRouter = isOpenRouterUrl(baseURL);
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
    const url = `${this.baseURL.replace(/\/$/, '')}/chat/completions`;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.apiKey}`,
    };
    if (this.isOpenRouter) {
      // OpenRouter's OPTIONAL app-attribution headers (used for its model rankings). Only sent to
      // OpenRouter; other providers would just ignore them, but we scope it to avoid leaking a referer.
      headers['HTTP-Referer'] = 'https://github.com/sitewright-cms/sitewright';
      headers['X-Title'] = 'SiteWright';
    }
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: req.model ?? this.model,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: req.maxTokens ?? OPENAI_DEFAULT_MAX_TOKENS,
        tools: req.tools.map(toOpenAiTool),
        // On OpenRouter, add Anthropic-style ephemeral cache breakpoints (system + the last user
        // message) so Anthropic/Gemini models cache their large static prefix — same win as our native
        // Anthropic path. (Tool definitions can't carry cache_control in the OpenAI wire format.)
        messages: toOpenAiMessages(req.system, req.messages, this.isOpenRouter),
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
    // Tool-call fragments keyed by `.index` (streamed piecemeal across chunks).
    const toolCalls = new Map<number, { id: string; name: string; args: string }>();

    for await (const ev of parseSseStream(res.body, req.signal)) {
      if (!ev.data || ev.data === '[DONE]') continue;
      let chunk: OpenAiChunk;
      try {
        chunk = JSON.parse(ev.data) as OpenAiChunk;
      } catch {
        continue;
      }
      if (chunk.usage) {
        usage.inputTokens = chunk.usage.prompt_tokens ?? usage.inputTokens;
        usage.outputTokens = chunk.usage.completion_tokens ?? usage.outputTokens;
        // A zero is no count: some servers send one early, before the real figures.
        tally.inputCounted ||= (chunk.usage.prompt_tokens ?? 0) > 0;
        tally.outputCounted ||= (chunk.usage.completion_tokens ?? 0) > 0;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      tally.wrote(choice.delta?.content ?? choice.delta?.refusal);
      tally.wrote(choice.delta?.reasoning ?? choice.delta?.reasoning_content); // a thinking model's reasoning, where the server streams it
      for (const tc of choice.delta?.tool_calls ?? []) tally.wrote(tc.function?.arguments);
      if (choice.delta?.content) yield { type: 'text_delta', text: choice.delta.content };
      // A streamed refusal (the model declining) arrives as its own field, with a plain finish_reason.
      if (choice.delta?.refusal && stop !== 'max_tokens') stop = 'refusal';
      for (const tc of choice.delta?.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const cur = toolCalls.get(idx) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name = tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        toolCalls.set(idx, cur);
      }
      // Only RECORD the stop reason here — do NOT emit tool calls inside the loop. Gemini / some
      // OpenRouter-normalised streams repeat `finish_reason` across chunks (or send it alongside a
      // trailing usage chunk), which previously re-emitted every accumulated tool call → the agent ran
      // each action twice (double tokens + duplicate edits). Emit exactly once, after the stream ends.
      if (choice.finish_reason) {
        if (choice.finish_reason === 'length') {
          stop = 'max_tokens';
        } else if (stop !== 'max_tokens' && stop !== 'refusal') {
          // A truncation or a refusal is STICKY — never let a later (re-ordered) finish_reason downgrade it, or
          // the guard below would emit a partial, malformed tool call (or run one the provider withheld).
          stop =
            choice.finish_reason === 'content_filter' ? 'refusal' : choice.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn';
        }
      }
    }

    // Emit the accumulated tool calls ONCE. Skip on a `length` truncation: a cut-off tool call is
    // malformed and must be dropped (it surfaces as a max_tokens error), matching the Anthropic path. Skip on a
    // refusal too: the loop reports it and drops the turn.
    // Presence of a completed tool call drives `tool_use` even if the provider mislabelled finish_reason
    // as `stop` (some do) — otherwise a real tool call would be silently swallowed as "done".
    if (toolCalls.size > 0 && stop !== 'max_tokens' && stop !== 'refusal') {
      for (const c of toolCalls.values()) {
        yield { type: 'tool_call', id: c.id || `call_${c.name}`, name: c.name, input: safeJson(c.args) };
      }
      stop = 'tool_use';
    }

    // A server that never counts (no `include_usage` support) is metered by estimate rather than not at all.
    yield { type: 'usage', usage: tally.billed(req) };
    yield { type: 'stop', reason: stop };
  }
}

function toOpenAiTool(def: AgentToolDef): Record<string, unknown> {
  return { type: 'function', function: { name: def.name, description: def.description, parameters: def.parameters } };
}

/** Is this base URL OpenRouter? (host is openrouter.ai or a subdomain). Unparseable → false. */
export function isOpenRouterUrl(baseURL: string): boolean {
  try {
    return /(^|\.)openrouter\.ai$/i.test(new URL(baseURL).host);
  } catch {
    return false;
  }
}

/** The ephemeral cache marker OpenRouter forwards to Anthropic/Gemini (5-min TTL, like the native path). */
const OR_CACHE = { type: 'ephemeral' as const };

/**
 * Add an incremental cache breakpoint to the LAST message's last content part (mirrors the native
 * Anthropic history caching). Only touches system/user messages — a string content is promoted to the
 * parts form so `cache_control` has somewhere to live; a tool/assistant last message is left alone.
 */
function markOpenAiLastForCache(out: Array<Record<string, unknown>>): void {
  const last = out[out.length - 1];
  if (!last || (last.role !== 'user' && last.role !== 'system')) return;
  if (typeof last.content === 'string' && last.content) {
    last.content = [{ type: 'text', text: last.content, cache_control: OR_CACHE }];
  } else if (Array.isArray(last.content) && last.content.length > 0) {
    const parts = last.content as Array<Record<string, unknown>>;
    parts[parts.length - 1] = { ...parts[parts.length - 1], cache_control: OR_CACHE };
  }
}

/** Neutral → OpenAI chat messages (system first; tool results as `tool` role). */
function toOpenAiMessages(system: string, messages: AgentMessage[], cacheable = false): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [
    cacheable ? { role: 'system', content: [{ type: 'text', text: system, cache_control: OR_CACHE }] } : { role: 'system', content: system },
  ];
  for (const m of messages) {
    if (m.role === 'user') {
      if (m.attachments?.length) {
        const images = m.attachments.filter((a) => a.kind === 'image');
        const docs = m.attachments.filter((a) => a.kind === 'document');
        // The OpenAI chat message accepts images via `image_url` (data URL). A PDF `document` can't
        // ride this path, so note it as text rather than dropping it silently.
        const text = docs.length ? `${m.content}\n[${docs.length} document attachment(s) not supported by this provider]` : m.content;
        const parts: Array<Record<string, unknown>> = [{ type: 'text', text }];
        for (const a of images) parts.push({ type: 'image_url', image_url: { url: `data:${a.mimeType};base64,${a.data}` } });
        out.push({ role: 'user', content: parts });
      } else {
        out.push({ role: 'user', content: m.content });
      }
    } else if (m.role === 'assistant') {
      const text = m.parts.filter((p): p is { type: 'text'; text: string } => p.type === 'text').map((p) => p.text).join('');
      const toolCalls = m.parts
        .filter((p): p is { type: 'tool_use'; id: string; name: string; input: unknown } => p.type === 'tool_use')
        .map((p) => ({ id: p.id, type: 'function', function: { name: p.name, arguments: JSON.stringify(p.input ?? {}) } }));
      out.push({
        role: 'assistant',
        content: text || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
    } else {
      // tool: flatten to text; note (not embed) any images the OpenAI tool role can't carry.
      const content = m.content
        .map((p) => (p.type === 'text' ? p.text : `[image omitted — ${p.mimeType}]`))
        .join('\n');
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content });
    }
  }
  if (cacheable) markOpenAiLastForCache(out);
  return out;
}

function safeJson(json: string): unknown {
  if (!json.trim()) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

interface OpenAiChunk {
  choices?: Array<{
    delta?: {
      content?: string;
      refusal?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

import type { AiUsage } from './provider.js';

/** A JSON Schema object (the tool input contract, as emitted by the MCP registry). */
export type JsonSchema = Record<string, unknown>;

/** One tool the agent may call, named + described + JSON-Schema-typed. */
export interface AgentToolDef {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface TextPart {
  type: 'text';
  text: string;
}
export interface ToolUsePart {
  type: 'tool_use';
  id: string;
  name: string;
  input: unknown;
}
/**
 * A provider's own reasoning block — Anthropic `thinking` / `redacted_thinking` — kept exactly as received. Its
 * signature binds it to the model and to the conversation before it, so it is replayed byte-for-byte or not at all;
 * adapters that can't carry it (OpenAI-compatible) leave it out.
 */
export interface ReasoningPart {
  type: 'reasoning';
  block: Record<string, unknown>;
}
/** The assistant turn, in the order the model produced it: reasoning, prose and tool invocations. */
export type AssistantPart = TextPart | ToolUsePart | ReasoningPart;

export interface ToolResultTextPart {
  type: 'text';
  text: string;
}
export interface ToolResultImagePart {
  type: 'image';
  data: string; // base64
  mimeType: string;
}
export type ToolResultPart = ToolResultTextPart | ToolResultImagePart;

/**
 * A user-supplied attachment (image or PDF) sent alongside a chat message so the model can SEE it.
 * `data` is base64 (no `data:` prefix). Images work on both providers; a `document` (PDF) is
 * Anthropic-only — the OpenAI-compat adapter notes it as text rather than embedding it.
 */
export interface AgentAttachment {
  kind: 'image' | 'document';
  mimeType: string;
  data: string;
  name?: string;
}

/**
 * Provider-neutral conversation model. This is the seam that hides the biggest
 * Anthropic↔OpenAI divergence (single-array tool_use/tool_result blocks vs a
 * separate `tool` role). The loop only ever builds/reads these; each adapter
 * translates on the way out.
 */
export type AgentMessage =
  | { role: 'user'; content: string; attachments?: AgentAttachment[] }
  | { role: 'assistant'; parts: AssistantPart[] }
  | { role: 'tool'; toolCallId: string; name: string; content: ToolResultPart[]; isError?: boolean };

export type AgentStopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

/** Streamed, provider-neutral events for one model turn. */
export type AgentStreamEvent =
  /** `block` tells separate text blocks apart where the provider has them, so a turn replays as it was written. */
  | { type: 'text_delta'; text: string; block?: number }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'reasoning'; block: Record<string, unknown> }
  | { type: 'usage'; usage: AiUsage }
  | { type: 'stop'; reason: AgentStopReason };

export interface AgentTurnRequest {
  system: string;
  messages: AgentMessage[];
  tools: AgentToolDef[];
  /** Operator-pinned; never client-supplied. Falls back to the provider default. */
  model?: string;
  maxTokens?: number;
  signal?: AbortSignal;
}

/**
 * Pluggable, streaming, tool-using AI provider (the universal seam). Two built-in
 * adapters implement it — {@link AnthropicAgentProvider} and {@link OpenAiAgentProvider}.
 * Metered + quota-gated by the caller; `fetchImpl` is injectable so both the request
 * shape and the streaming parse are unit-testable offline.
 */
export interface AgentProvider {
  readonly model: string;
  runTurn(req: AgentTurnRequest): AsyncIterable<AgentStreamEvent>;
}

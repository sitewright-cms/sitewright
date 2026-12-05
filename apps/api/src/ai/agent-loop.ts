import type { AgentMessage, AgentProvider, AgentStopReason, AgentToolDef, AssistantPart, ToolResultPart } from './agent-provider.js';
import type { AiUsage } from './provider.js';
import type { McpToolBridge } from './tool-bridge.js';

/** Provider-neutral events emitted while one user message is being handled. */
export type LoopEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; name: string; ok: boolean; summary: string }
  | { type: 'usage'; usage: AiUsage }
  | { type: 'done'; message: string }
  | { type: 'error'; code: LoopErrorCode; message: string };

export type LoopErrorCode = 'provider' | 'quota' | 'tool' | 'max_iterations' | 'max_tokens' | 'refusal' | 'aborted' | 'stuck';

/**
 * Two independent flail bounds. A capable model reads the error it's handed and recovers next turn; a
 * weak one loops forever on the same mistake (omitting a required argument, hammering a rate-limit)
 * and silently burns the whole token budget — worse, every failed attempt is appended to the
 * transcript and RESENT next turn, so an unbounded flail balloons cost super-linearly.
 *
 * - CONSECUTIVE: turns where EVERY call failed, back to back. Trips fast on a PURE flail; any single
 *   successful call resets it.
 * - TOTAL: failed tool calls across the WHOLE message, and it NEVER resets. This is the one that
 *   matters — a weak model interleaves successful READS (list/get) with failing WRITES, which keeps
 *   resetting the consecutive counter while it never actually accomplishes anything. A healthy session
 *   almost never accumulates this many failures (a capable model fails ~0 times), so the ceiling is
 *   safe; if it does trip a productive run the user just sends "continue".
 *
 * The TOTAL ceiling is deliberately generous (raised 6 → 11): the failures that actually accrue in a
 * long, PRODUCTIVE session are mostly environmental rather than model incompetence — a 429 from a
 * shared rate-limit bucket while other agents work the same key, a transient render/screenshot slot,
 * a validation error the model then fixes. Six was low enough that a real multi-hour build could trip
 * it after making genuine progress, and the "stuck" message then blames the model, which misleads.
 * Eleven still ends a true flail quickly (the consecutive guard fires at 4 turns regardless).
 */
const MAX_CONSECUTIVE_FAILED_TURNS = 4;
export const MAX_TOTAL_TOOL_FAILURES = 11;

export interface LoopOptions {
  provider: AgentProvider;
  bridge: McpToolBridge;
  system: string;
  tools: AgentToolDef[];
  /** Full transcript including the new user message. */
  messages: AgentMessage[];
  maxIterations?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Per-turn metering hook: record usage; THROW to stop the loop (quota exceeded). */
  onUsage?: (usage: AiUsage) => Promise<void> | void;
}

export interface LoopResult {
  state: 'done' | 'error';
  /** The updated transcript, to seed the next turn of the conversation. */
  messages: AgentMessage[];
}

/**
 * The agentic tool-use loop. Streams the model's turn; if it emitted tool calls, runs
 * them through the MCP bridge and loops with the results appended; if it stopped with
 * ZERO tool calls, that hands control back to the user (`done`) — a question and a
 * completion look identical here by design, so both close the turn and the next user
 * message resumes the conversation. Metering runs per-turn so a breach halts before the
 * next turn (≤ one turn of overshoot). Bounded by `maxIterations` and `signal`.
 */
export async function* runAgentLoop(opts: LoopOptions): AsyncGenerator<LoopEvent, LoopResult> {
  const messages = [...opts.messages];
  const maxIterations = opts.maxIterations ?? 25;
  let consecutiveFailedTurns = 0;
  let totalToolFailures = 0;

  for (let iter = 0; iter < maxIterations; iter++) {
    if (opts.signal?.aborted) return { state: 'error', messages };
    // Consistent rollback point: if we abort partway through this turn's tool calls, we return the
    // transcript from BEFORE the turn — never an assistant `tool_use` turn with only some `tool_result`s
    // filled in (Anthropic rejects an unmatched tool_use on the next request).
    const historyBeforeTurn = messages.slice();

    let text = '';
    const toolCalls: Array<{ id: string; name: string; input: unknown }> = [];
    // The assistant turn in the order the model produced it. Reasoning blocks are bound to everything before them,
    // so the turn has to go back exactly as it came — text gathered up ahead of the tool calls would not.
    const parts: AssistantPart[] = [];
    let textBlock: number | undefined; // the provider block the last text part came from
    let usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
    let stopReason: AgentStopReason = 'other';

    try {
      for await (const ev of opts.provider.runTurn({
        system: opts.system,
        messages,
        tools: opts.tools,
        maxTokens: opts.maxTokens,
        signal: opts.signal,
      })) {
        if (ev.type === 'text_delta') {
          text += ev.text;
          const last = parts.at(-1);
          if (last?.type === 'text' && ev.block === textBlock) parts[parts.length - 1] = { type: 'text', text: last.text + ev.text };
          else parts.push({ type: 'text', text: ev.text });
          textBlock = ev.block;
          yield { type: 'text', delta: ev.text };
        } else if (ev.type === 'tool_call') {
          toolCalls.push({ id: ev.id, name: ev.name, input: ev.input });
          parts.push({ type: 'tool_use', id: ev.id, name: ev.name, input: ev.input });
        } else if (ev.type === 'reasoning') {
          parts.push({ type: 'reasoning', block: ev.block });
        } else if (ev.type === 'usage') {
          usage = ev.usage;
        } else if (ev.type === 'stop') {
          stopReason = ev.reason;
        }
      }
    } catch (err) {
      // A turn cut off mid-stream was still billed for what the provider read and wrote before the cut, and the adapter
      // reports that just before it fails. Record it; the cap no longer matters, as the turn is over either way.
      if (usage.inputTokens || usage.outputTokens || usage.cacheReadTokens || usage.cacheWriteTokens) {
        await Promise.resolve()
          .then(() => opts.onUsage?.(usage))
          .catch(() => {});
        yield { type: 'usage', usage };
      }
      yield { type: 'error', code: 'provider', message: errMsg(err) };
      return { state: 'error', messages };
    }

    // Record the assistant turn so the next request has full context. A turn of reasoning alone said nothing:
    // leave it out (dropping trailing reasoning invalidates nothing after it).
    if (parts.some((p) => p.type !== 'reasoning')) messages.push({ role: 'assistant', parts });

    // Meter per turn — record, and stop if the hook signals the cap was hit.
    try {
      await opts.onUsage?.(usage);
    } catch (err) {
      yield { type: 'error', code: 'quota', message: errMsg(err) };
      // Tool calls that will never run would leave a tool_use without its result, which the next request is
      // rejected for: roll back to before the turn. A turn of text alone is complete and stays.
      return { state: 'error', messages: toolCalls.length ? historyBeforeTurn : messages };
    }
    yield { type: 'usage', usage };

    if (stopReason === 'refusal') {
      // The provider's safety classifier declined the turn (a normal 200, not an error). Drop the partial turn — a
      // tool_use in it would have no result — and say so instead of reporting a silent "done".
      yield {
        type: 'error',
        code: 'refusal',
        message: 'The model declined this request. Rephrase it, or choose a different model in the assistant settings.',
      };
      return { state: 'error', messages: historyBeforeTurn };
    }

    if (toolCalls.length === 0) {
      // The model produced NO (completed) tool call this turn. Two very different reasons look
      // identical at the API surface, so disambiguate on the stop reason:
      //   • max_tokens → the turn was CUT OFF at the model's output limit — very likely mid tool
      //     call while streaming a large edit (e.g. a whole page's HTML), so the call never
      //     completed and was dropped. Silently reporting "done" here is what made large edits
      //     appear to do nothing ("Waiting for you"). Surface it as an actionable error instead.
      //   • otherwise → a genuine completion or a question back to the user; hand control back.
      if (stopReason === 'max_tokens') {
        yield {
          type: 'error',
          code: 'max_tokens',
          message:
            'The response hit the model’s output-token limit before it could finish the edit. ' +
            'Ask for a smaller change (e.g. one section at a time), or raise the assistant’s output-token limit in settings.',
        };
        return { state: 'error', messages };
      }
      yield { type: 'done', message: text };
      return { state: 'done', messages };
    }

    let turnFailures = 0;
    for (const call of toolCalls) {
      if (opts.signal?.aborted) return { state: 'error', messages: historyBeforeTurn };
      yield { type: 'tool', id: call.id, name: call.name, input: call.input };
      try {
        const result = await opts.bridge.callTool(call.name, call.input);
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: result.content, isError: result.isError });
        if (result.content.some((p) => p.type === 'image')) pruneStaleScreenshots(messages);
        if (result.isError) turnFailures++;
        yield { type: 'tool_result', id: call.id, name: call.name, ok: !result.isError, summary: summarize(result.content) };
      } catch (err) {
        // Feed the failure back to the model as an error result so it can recover next turn.
        const message = errMsg(err);
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: [{ type: 'text', text: message }], isError: true });
        turnFailures++;
        yield { type: 'tool_result', id: call.id, name: call.name, ok: false, summary: message };
      }
    }

    // Flail guards (see the constants above). CONSECUTIVE trips on a pure back-to-back flail and resets
    // on any success; TOTAL accumulates every failure across the message and never resets — so a model
    // that interleaves successful reads with failing writes (which keeps the consecutive counter at 0
    // yet never accomplishes anything) is still caught. Either bound → give up with an actionable error
    // rather than grinding through every iteration and ballooning the resent transcript.
    totalToolFailures += turnFailures;
    if (turnFailures === toolCalls.length) consecutiveFailedTurns++;
    else consecutiveFailedTurns = 0;

    if (consecutiveFailedTurns >= MAX_CONSECUTIVE_FAILED_TURNS || totalToolFailures >= MAX_TOTAL_TOOL_FAILURES) {
      yield {
        type: 'error',
        code: 'stuck',
        message:
          'The assistant kept making tool calls that failed and isn’t recovering. This usually means the ' +
          'selected model isn’t strong enough at tool use — try a more capable model, or restate the ' +
          'request more simply.',
      };
      return { state: 'error', messages };
    }
  }

  yield { type: 'error', code: 'max_iterations', message: 'Reached the step limit for one message — send “continue” to keep going.' };
  return { state: 'error', messages };
}

/** Placeholder swapped in for a pruned screenshot (the tool_use still needs a matching result). */
const STALE_SHOT_NOTE = '[earlier screenshot omitted from history — call preview_page / compare_to_source again to see the current render]';

/**
 * Screenshots allowed in tool results other than the newest one that carries images, before they are pruned. A
 * stale render never needs resending once the model has seen it and acted, yet the whole transcript is resent every
 * turn, so a design-iteration loop would otherwise grow by megabytes per render (past the request size limit on a
 * long clone, and past a 200K context window much sooner).
 */
export const MAX_STALE_SCREENSHOTS = 8;

type ToolMessage = Extract<AgentMessage, { role: 'tool' }>;
const isImage = (p: ToolResultPart): boolean => p.type === 'image';

/**
 * Once the screenshots in EARLIER tool results exceed {@link MAX_STALE_SCREENSHOTS}, replace them all with a note — in
 * one batch, so the history changes rarely (each change restarts the prompt cache from that point). The newest
 * render always survives, and the agent re-renders when it wants to look again.
 *
 * Changing an earlier turn invalidates every reasoning block after it (the API rejects a replayed block whose
 * conversation prefix changed), so those blocks leave the transcript too; blocks before the first pruned result are
 * unaffected. That includes the turn whose tool results are being returned: it goes back without its reasoning,
 * which adaptive thinking allows (only manual `budget_tokens` thinking, never sent here, requires the last assistant
 * turn to open with a thinking block). Replaces messages rather than editing them, so a rollback to an earlier
 * snapshot of the array still holds the transcript as it was.
 */
function pruneStaleScreenshots(messages: AgentMessage[]): void {
  const withImages = messages.flatMap((m, i): Array<{ i: number; m: ToolMessage }> =>
    m.role === 'tool' && m.content.some(isImage) ? [{ i, m }] : [],
  );
  const stale = withImages.slice(0, -1);
  if (stale.reduce((n, { m }) => n + m.content.filter(isImage).length, 0) <= MAX_STALE_SCREENSHOTS) return;
  for (const { i, m } of stale) {
    messages[i] = { ...m, content: m.content.map((p): ToolResultPart => (isImage(p) ? { type: 'text', text: STALE_SHOT_NOTE } : p)) };
  }
  for (let i = stale[0]!.i + 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.parts.some((p) => p.type === 'reasoning')) {
      messages[i] = { ...m, parts: m.parts.filter((p) => p.type !== 'reasoning') };
    }
  }
}

/**
 * The transcript without any reasoning blocks — what to send once the system prompt or the tool set has changed
 * since the blocks were produced (they are bound to both, so replaying them would be rejected).
 */
export function withoutReasoning(messages: readonly AgentMessage[]): AgentMessage[] {
  return messages.map((m) =>
    m.role === 'assistant' && m.parts.some((p) => p.type === 'reasoning') ? { ...m, parts: m.parts.filter((p) => p.type !== 'reasoning') } : m,
  );
}

function summarize(content: ToolResultPart[]): string {
  const text = content
    .map((p) => (p.type === 'text' ? p.text : `[image ${p.mimeType}]`))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

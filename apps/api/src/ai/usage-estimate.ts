import type { AgentTurnRequest } from './agent-provider.js';
import type { AiUsage } from './provider.js';

/**
 * Characters per token, what the estimates below divide by. Measured on the assistant's own requests (instructions and
 * tool schemas) against the provider's count: about 2.5. Prose runs longer per token, so it is overcounted a little,
 * which errs the safe way for a turn that was billed but never counted.
 */
const CHARS_PER_TOKEN = 2.5;
/** What one image costs as input, roughly: Claude bills about 1,600 tokens for a full-size one, OpenAI about 1,100. */
const IMAGE_TOKENS = 1_600;

/** Tokens in `chars` characters of model output or text input, estimated. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/**
 * Input tokens of a request, estimated: for a turn the provider billed but never counted for us. Images count a flat
 * amount each, since their base64 length says little about what they cost.
 */
export function estimateInputTokens(req: Pick<AgentTurnRequest, 'system' | 'messages' | 'tools'>): number {
  let chars = req.system.length + JSON.stringify(req.tools).length;
  let images = 0;
  for (const m of req.messages) {
    if (m.role === 'user') {
      chars += m.content.length;
      images += m.attachments?.length ?? 0;
    } else if (m.role === 'assistant') {
      for (const p of m.parts) chars += p.type === 'text' ? p.text.length : (JSON.stringify(p.type === 'tool_use' ? p.input : p.block) ?? '').length;
    } else {
      for (const p of m.content) {
        if (p.type === 'text') chars += p.text.length;
        else images++;
      }
    }
  }
  return estimateTokens(chars) + images * IMAGE_TOKENS;
}

/**
 * What one turn has been billed, tallied as its stream comes in. Providers count a turn's tokens at the end of the
 * stream (OpenAI-compatible) or in two parts (Anthropic: input first, output last). A stream cut off before then
 * (stopped, dropped, failed mid-way) was still billed for what the provider read and the model wrote, and a server
 * may not count at all, so whatever is missing is estimated.
 */
export class TurnTally {
  /** The counts the provider reported; an adapter fills them in as they arrive. */
  readonly usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
  /** The provider accepted the request, so from here on the turn costs something. */
  started = false;
  inputCounted = false;
  outputCounted = false;
  private chars = 0;

  /** Model output as it streams: text, tool arguments, reasoning. */
  wrote(text: string | null | undefined): void {
    this.chars += text?.length ?? 0;
  }

  /** The turn's usage: as counted, with an estimate standing in for any count that never came. */
  billed(req: Pick<AgentTurnRequest, 'system' | 'messages' | 'tools'>): AiUsage {
    if (!this.started) return { ...this.usage };
    return {
      ...this.usage,
      inputTokens: this.inputCounted ? this.usage.inputTokens : Math.max(this.usage.inputTokens, estimateInputTokens(req)),
      outputTokens: this.outputCounted ? this.usage.outputTokens : Math.max(this.usage.outputTokens, estimateTokens(this.chars)),
    };
  }
}

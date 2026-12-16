import type { FastifyInstance } from 'fastify';
import type { Capability } from '@sitewright/mcp';
import { MCP_TOOL_CATALOG } from '@sitewright/schema';
import type { AgentToolDef, ToolResultPart } from './agent-provider.js';

/** The stateless-JSON `/mcp` transport wants both accept types. */
const MCP_HEADERS = { accept: 'application/json, text/event-stream', 'content-type': 'application/json' } as const;

/** Orientation/auth tools that make no sense server-side (the loop is pre-connected + pre-scoped). */
// `publish_project` is a deprecated alias kept for STORED prompts; the on-page assistant has none, so it
// is offered only deploy_project.
const EXCLUDED_TOOLS = new Set(['login', 'switch_project', 'get_scope', 'publish_project']);

/** name → required capability, from the pinned catalog (tools/list doesn't carry it). */
const TOOL_CAPABILITY = new Map<string, Capability | undefined>(
  MCP_TOOL_CATALOG.map((t) => [t.name, t.capability as Capability | undefined]),
);

/** What a server-side loop may not use, whatever its capabilities. */
export interface WithheldTools {
  /** Tools it is not offered at all. */
  tools: ReadonlySet<string>;
  /** Tools it is offered WITHOUT these arguments. */
  args: ReadonlyMap<string, readonly string[]>;
}

const NOTHING_WITHHELD: WithheldTools = { tools: new Set(), args: new Map() };

/** A tool's JSON Schema without the withheld arguments. */
function withoutArgs(schema: Record<string, unknown>, args: readonly string[]): Record<string, unknown> {
  if (args.length === 0) return schema;
  const properties = Object.fromEntries(Object.entries((schema.properties ?? {}) as Record<string, unknown>).filter(([k]) => !args.includes(k)));
  return { ...schema, properties };
}

export interface ToolCallResult {
  content: ToolResultPart[];
  isError: boolean;
}

interface JsonRpcResponse {
  result?: { tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>; content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };
  error?: { message?: string };
}

/**
 * Drives the platform's MCP tools IN-PROCESS by injecting JSON-RPC into the deployed
 * `/mcp` route (the exact same path hosted MCP clients use) with a scoped bearer token.
 * So every tool call gets capability gating, template validation, revision history and
 * `actor:'agent'` change events for free — no bespoke duplication. The token's
 * capabilities are the real enforcement of what it may touch. What is WITHHELD is finer than a
 * capability, so it is enforced here: once {@link McpToolBridge.listTools} has said what is on offer,
 * {@link McpToolBridge.callTool} refuses anything else. Leaving a tool out of the prompt is not enough,
 * because text planted in a page can name it.
 */
export class McpToolBridge {
  private rpcId = 0;
  /** Set by {@link listTools}: each tool on offer, with the arguments withheld from it. */
  private offered: ReadonlyMap<string, readonly string[]> | undefined;

  constructor(
    private readonly app: FastifyInstance,
    private readonly token: string,
  ) {}

  /**
   * The tool definitions offered to the model — the live registry (JSON-Schema typed),
   * minus orientation tools, minus any whose capability isn't in `allowed`, minus
   * `withhold` (e.g. `ai_clone`, which would start another server-side run). From here on
   * {@link callTool} accepts only these.
   */
  async listTools(allowed: ReadonlySet<Capability>, withhold: WithheldTools = NOTHING_WITHHELD): Promise<AgentToolDef[]> {
    const res = await this.rpc('tools/list', {});
    const tools = (res.result?.tools ?? [])
      .filter((t) => !EXCLUDED_TOOLS.has(t.name) && !withhold.tools.has(t.name))
      .filter((t) => {
        // Fail closed: a tool present in the live registry but ABSENT from the pinned catalog is not
        // offered (catalog-drift guard). A catalogued tool with no capability (get_guide/get_reference/
        // get_components) is ungated and always offered; otherwise its capability must be granted.
        if (!TOOL_CAPABILITY.has(t.name)) return false;
        const cap = TOOL_CAPABILITY.get(t.name);
        return !cap || allowed.has(cap);
      });
    this.offered = new Map(tools.map((t) => [t.name, withhold.args.get(t.name) ?? []]));
    return tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      parameters: withoutArgs(t.inputSchema ?? { type: 'object' }, withhold.args.get(t.name) ?? []),
    }));
  }

  /** Why a call is refused before it is sent, or undefined when it may run. */
  private refusal(name: string, args: unknown): string | undefined {
    if (!this.offered) return undefined;
    const withheld = this.offered.get(name);
    if (!withheld) return `${name} is not available here. The tools you were given are exactly what you may use.`;
    const used = withheld.filter((k) => (args as Record<string, unknown> | null | undefined)?.[k] !== undefined);
    return used.length > 0 ? `${name} cannot take ${used.map((k) => `\`${k}\``).join(', ')} here: call it once per item.` : undefined;
  }

  /** Invoke a tool; result content maps to neutral tool-result parts. */
  async callTool(name: string, args: unknown): Promise<ToolCallResult> {
    const refused = this.refusal(name, args);
    if (refused) return { content: [{ type: 'text', text: refused }], isError: true };
    const res = await this.rpc('tools/call', { name, arguments: args ?? {} });
    const content: ToolResultPart[] = (res.result?.content ?? []).map((c) =>
      c.type === 'image'
        ? { type: 'image', data: c.data ?? '', mimeType: c.mimeType ?? 'image/png' }
        : { type: 'text', text: c.text ?? '' },
    );
    return { content, isError: res.result?.isError ?? false };
  }

  private async rpc(method: string, params: unknown): Promise<JsonRpcResponse> {
    const injected = (await this.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...MCP_HEADERS, authorization: `Bearer ${this.token}` },
      payload: { jsonrpc: '2.0', id: ++this.rpcId, method, params },
    })) as unknown as { statusCode: number; payload: string };
    if (injected.statusCode < 200 || injected.statusCode >= 300) {
      throw new Error(`MCP ${method} failed (${injected.statusCode})`);
    }
    const body = JSON.parse(injected.payload) as JsonRpcResponse;
    if (body.error) throw new Error(body.error.message ?? `MCP ${method} error`);
    return body;
  }
}

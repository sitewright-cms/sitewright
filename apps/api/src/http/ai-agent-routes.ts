import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { agentNotesPrompt } from '@sitewright/schema';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import type { ProjectContext } from '../repo/context.js';
import type { ApiKeyCapability } from '../db/schema.js';
import type { AiUsageRepository } from '../repo/ai-usage.js';
import type { AgentProvider, AgentMessage } from '../ai/agent-provider.js';
import type { AiUsage } from '../ai/provider.js';
import { runAgentLoop, withoutReasoning } from '../ai/agent-loop.js';
import { McpToolBridge, type WithheldTools } from '../ai/tool-bridge.js';
import { mintAgentToken, revokeAgentToken, clearAgentTokenActive } from '../ai/agent-token.js';
import { runCloneOrchestration, type ClonePageTask, type CloneGateResult } from '../ai/clone-orchestrator.js';
import { ConversationStore } from '../ai/conversation-store.js';
import type { AgentGrantsRepository } from '../repo/agent-grants.js';
import { abortOnClose } from './abort-on-close.js';

/** First instant of the current UTC month — the basis for monthly token quotas. */
function startOfMonthUTC(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Capabilities an on-page agent may ever hold (never `deploy` — there is no deploy tool). */
const AGENT_MAX_CAPS: readonly ApiKeyCapability[] = ['content:read', 'content:write', 'content:delete', 'publish'];
/** Tools never offered to a SERVER-SIDE agent loop regardless of capability. `delete_media` is safe
 *  behind `content:delete` now that deletes are recoverable (soft-delete → 90-day Recycle Bin). But
 *  `ai_clone` is withheld here: it triggers THIS same server-side clone orchestrator, so handing it to an
 *  authoring/assistant loop (which holds `publish`) would let a run recursively kick off another whole
 *  clone. `delete_media` is offered without its `ids`: the loop reads page and imported content (text planted
 *  there can steer it) and its token is exempt from rate limiting, so 200 files a call would put a whole
 *  library in one turn's reach, where one `id` bounds it to one file per call. External MCP clients (the
 *  `packages/mcp` bridge) connect straight to `/mcp` and are unaffected — both stay available to them. */
const WITHHELD: WithheldTools = { tools: new Set(['ai_clone']), args: new Map([['delete_media', ['ids']]]) };
/** Scoped token lifetime — comfortably longer than any single loop, revoked at the end. */
const AGENT_TOKEN_TTL_MS = 15 * 60_000;
// A full landing page built incrementally (get_page + put_page per section, plus previews) can take
// dozens of tool-use turns, so give the loop generous headroom before it hands back for a "continue".
const MAX_ITERATIONS = 60;
/** Facts every server-side loop needs that the shared MCP instructions (written for external clients) get wrong here. */
const SERVER_AGENT_CONTEXT =
  'You are running inside SiteWright, already connected to this project with the capabilities the user granted. ' +
  'get_scope, login and switch_project are not available or needed here, and neither are MCP prompts such as ' +
  'clone_site; for a clone, follow get_guide("import"). The tools you are given are exactly what you may do. ' +
  'A reply without a tool call ends your turn.';
/** How the on-page chat reads: a small panel, a non-developer, tool calls already on screen. */
const ON_PAGE_CHAT_STYLE =
  'You are talking to a non-developer in a small chat panel. Keep replies short: confirm what you did in a line or ' +
  'two ("Added a 3-column footer with your offices."), not a long feature breakdown, and give a detailed outline ' +
  'only when it matters or the user asks. The panel already shows your tool calls, so don\'t narrate each step.';
/** What the in-memory conversation store holds at most (see ConversationStore). A history is mostly base64 attachments
 *  and screenshots, so its characters are roughly its bytes; one user's share matches what a single request to the
 *  Claude API may carry (32 MB), beyond which the conversation could not be sent anyway. */
const CONVERSATION_LIMITS = {
  ttlMs: 30 * 60_000,
  busyTtlMs: 60 * 60_000,
  maxConversations: 200,
  maxPerUser: 10,
  maxChars: 64 * 1024 * 1024,
  maxCharsPerUser: 32 * 1024 * 1024,
};
/** A whole-site clone authors many pages across many turns — give its scoped token a long lease (revoked
 *  at the end regardless). */
const CLONE_TOKEN_TTL_MS = 2 * 60 * 60_000;
/** Author→gate→fix rounds per page before the orchestrator moves on (bounds runaway cost per page). */
const CLONE_MAX_ROUNDS = 4;

const CapabilityEnum = z.enum(['content:read', 'content:write', 'content:delete', 'publish']);

/** Allowed attachment MIME types — raster images (both providers) + PDF (Anthropic only). */
const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
/** ~7.5 MB of raw bytes per attachment (base64 is ~1.34×); the route bodyLimit bounds the whole request. */
const MAX_ATTACHMENT_B64 = 10_000_000;

const AttachmentSchema = z
  .object({
    kind: z.enum(['image', 'document']),
    mimeType: z.string().min(1).max(100),
    data: z.string().min(1).max(MAX_ATTACHMENT_B64),
    name: z.string().max(255).optional(),
  })
  // kind ⇔ mime must agree, and only the allowlisted types are accepted (no arbitrary bytes to the model).
  .refine(
    (a) => (a.kind === 'image' ? (IMAGE_MIME as readonly string[]).includes(a.mimeType) : a.mimeType === 'application/pdf'),
    'unsupported attachment type',
  );

const MessageBody = z.object({
  conversationId: z.string().min(1).max(64).optional(),
  // A message may be attachment-only, so allow empty text when attachments are present (checked below).
  message: z.string().max(8000),
  attachments: z.array(AttachmentSchema).max(6).optional(),
  context: z
    .object({
      pageId: z.string().max(200).optional(),
      path: z.string().max(400).optional(),
      selection: z.string().max(2000).optional(),
    })
    .optional(),
  /** Which configuration to answer with. A REQUEST, not a grant: honoured only for a caller the
   *  resolver considers allowed to choose, ignored otherwise. */
  agentSource: z.enum(['project', 'instance']).optional(),
});

const GrantBody = z.object({
  capabilities: z.array(CapabilityEnum),
  autonomy: z.enum(['full', 'ask']).default('full'),
});

/**
 * Which configuration the effective assistant came from — the project's own key, the platform-wide
 * instance config, or the deploy-time env fallback. Reported to the client so the chat can say whose
 * agent (and whose budget) is answering, and so staff can switch between them.
 */
export type AgentSource = 'project' | 'instance' | 'env';

export interface ResolvedAgent {
  provider: AgentProvider;
  /** Where this config came from. */
  source: AgentSource;
  /** Effective per-project monthly token cap (undefined/0 = unlimited). */
  projectMonthlyTokens?: number;
  /** Per-turn output-token ceiling for this project's model (undefined → the adapter's default, which allows for thinking on Claude). */
  maxOutputTokens?: number;
  /** Whether platform admins bypass all caps under this config. */
  adminsUnlimited: boolean;
  /** true = the platform's key (the org + per-user caps apply); false = a project's OWN key (BYO —
   *  only its own per-project cap applies, never the platform budget). */
  platformFunded: boolean;
}

export interface AiAgentRoutesDeps {
  db: Database;
  /** Resolves the effective assistant for a project (per-project BYO → instance → env), or null when
   *  the assistant is not configured for this project.
   *
   *  `prefer` overrides that order for a caller allowed to choose (staff): `instance` skips the
   *  project's own key, `project` refuses to fall back past it. Ignored for everyone else, so a
   *  client cannot spend the operator's budget by asking for it. */
  resolveAgent: (ctx: ProjectContext, prefer?: AgentSource) => Promise<ResolvedAgent | null>;
  /** Which agent sources are configured + selectable for this caller — powers the chat switcher. */
  agentSources: (ctx: ProjectContext) => Promise<{ project: boolean; instance: boolean; canChoose: boolean }>;
  agentGrants: AgentGrantsRepository;
  aiUsageRepo: AiUsageRepository;
  /** Platform + per-user monthly caps (from env). The per-project cap comes from the resolved agent. */
  aiQuota: { orgMonthlyTokens?: number; userMonthlyTokens?: number };
  resolveProject: (
    req: FastifyRequest<{ Params: { projectId: string } }>,
    access: ApiKeyCapability | 'session-only',
  ) => Promise<{ ctx: ProjectContext; apiKey: { capabilities: ApiKeyCapability[]; viaMemberToken?: boolean } | null }>;
  isWriter: (ctx: ProjectContext) => boolean;
  isAdmin: (userId: string) => Promise<boolean>;
  getAgentInstructions: () => Promise<string>;
  /** What this project's people want every agent to know, or null. The loop has no get_scope to read them with. */
  getProjectNotes: (ctx: ProjectContext) => Promise<string | null>;
  rl: (max: number) => { rateLimit: { max: number; timeWindow: string } };
  /** Runs a callback when the server begins shutting down (see shutdown-notice.ts); returns its remover. */
  onShutdown: (fn: () => void) => () => void;
  /** Optional clone-orchestration hooks (app.ts supplies them — they need contentRepo + the render/gate
   *  functions). When present, the owner-only `POST /projects/:id/ai-clone` route is registered. */
  cloneOrchestration?: {
    /** The imported pages that still need authoring, in a sensible order (home first). */
    listPages: (ctx: ProjectContext) => Promise<ClonePageTask[]>;
    /** The AUTHORITATIVE per-page gate — re-renders + re-reads server-side, ignoring the agent's claim.
     *  `token` is the scoped agent token (so it can reuse the audit routes); returns the combined verdict. */
    runGate: (token: string, ctx: ProjectContext, pageId: string) => Promise<CloneGateResult>;
  };
}

/**
 * What a run stopped by a server restart reports. A restart stops it the way a hang-up does, through its abort
 * path (the conversation is kept, the run's token revoked, what it used metered), instead of the process being
 * ended under it by the shutdown's failsafe with nothing said.
 */
export const STOPPED_FOR_RESTART = 'The server is restarting, so this was stopped. Send it again in a moment.';

/**
 * The on-page AI assistant's streaming chat endpoint. The browser calls it with the
 * session cookie (never a token); the server reads the requested capabilities, mints a
 * SHORT-LIVED scoped `swk_` token internally, and runs the agent loop — so all tool
 * calls land through the gated MCP path as `actor:'agent'` writes (which auto-reload any
 * open preview). Streams provider-neutral status over SSE. The token never leaves the server.
 */
export function registerAiAgentRoutes(app: FastifyInstance, deps: AiAgentRoutesDeps): void {
  const conversations = new ConversationStore(CONVERSATION_LIMITS);

  /** The system prompt every run starts from: the instance's instructions, where it runs, and the project's own notes. */
  const agentInstructions = async (ctx: ProjectContext): Promise<string> => {
    const [instructions, notes] = await Promise.all([deps.getAgentInstructions(), deps.getProjectNotes(ctx)]);
    return [instructions, SERVER_AGENT_CONTEXT, ...(notes === null ? [] : [agentNotesPrompt(notes)])].join('\n\n');
  };

  /**
   * Month-to-date token usage vs the configured caps. `userIsAdmin` + `since` are hoisted by the
   * caller (they don't change within a request), so a 25-turn loop doesn't re-query the platform role
   * or recompute the month window on every turn.
   */
  const overQuota = async (
    ctx: ProjectContext,
    userIsAdmin: boolean,
    since: Date,
    resolved: ResolvedAgent,
  ): Promise<'platform' | 'user' | 'project' | null> => {
    if (userIsAdmin && resolved.adminsUnlimited) return null;
    // The platform org/user budget applies only to the platform-funded key — a project's own BYO key
    // is metered solely against its own per-project cap.
    if (resolved.platformFunded) {
      if (deps.aiQuota.orgMonthlyTokens && (await deps.aiUsageRepo.tokensSince(since)) >= deps.aiQuota.orgMonthlyTokens) return 'platform';
      if (deps.aiQuota.userMonthlyTokens && (await deps.aiUsageRepo.tokensSince(since, ctx.userId)) >= deps.aiQuota.userMonthlyTokens) return 'user';
    }
    if (resolved.projectMonthlyTokens && (await deps.aiUsageRepo.tokensSince(since, undefined, ctx.projectId)) >= resolved.projectMonthlyTokens) return 'project';
    return null;
  };

  // First-connect CONSENT: the capabilities the user has granted the assistant on this project.
  app.get<{ Params: { projectId: string } }>('/projects/:projectId/agent/grant', { config: deps.rl(30) }, async (req, reply) => {
    const { ctx } = await deps.resolveProject(req, 'session-only');
    if (!deps.isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
    const grant = await deps.agentGrants.get(ctx.userId, ctx.projectId);
    // Default = full autonomy (all caps pre-checked in the consent panel) until the user narrows it.
    return reply.send({ configured: grant !== null, capabilities: grant?.capabilities ?? AGENT_MAX_CAPS, autonomy: grant?.autonomy ?? 'full' });
  });

  app.put<{ Params: { projectId: string } }>('/projects/:projectId/agent/grant', { config: deps.rl(30) }, async (req, reply) => {
    const { ctx } = await deps.resolveProject(req, 'session-only');
    if (!deps.isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
    const body = GrantBody.parse(req.body);
    // Clamp to what an agent may ever hold (never deploy); content:read is always implied.
    const granted = body.capabilities as ApiKeyCapability[];
    const capabilities = AGENT_MAX_CAPS.filter((c) => granted.includes(c));
    if (!capabilities.includes('content:read')) capabilities.unshift('content:read');
    const saved = await deps.agentGrants.upsert(ctx.userId, ctx.projectId, { capabilities, autonomy: body.autonomy });
    return reply.send({ configured: true, ...saved });
  });

  // Whether the assistant is available on this project — gates the preview "AI" button — and, for a
  // caller who may choose, which configurations are available to switch between.
  app.get<{ Params: { projectId: string } }>('/projects/:projectId/agent/status', { config: deps.rl(60) }, async (req, reply) => {
    const { ctx } = await deps.resolveProject(req, 'session-only');
    const resolved = deps.isWriter(ctx) ? await deps.resolveAgent(ctx) : null;
    const sources = deps.isWriter(ctx) ? await deps.agentSources(ctx) : { project: false, instance: false, canChoose: false };
    return reply.send({
      enabled: resolved !== null,
      source: resolved?.source ?? null,
      sources,
    });
  });

  // A higher bodyLimit than the app default: attachments (base64 images/PDFs) make this request large.
  // 6 × ~7.5 MB attachments + overhead → 60 MB ceiling.
  app.post<{ Params: { projectId: string } }>('/projects/:projectId/agent/messages', { config: deps.rl(20), bodyLimit: 60 * 1024 * 1024 }, async (req, reply) => {
    // --- Preflight (JSON errors) BEFORE hijacking the socket ---
    const { ctx } = await deps.resolveProject(req, 'session-only');
    if (!deps.isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
    // Parsed BEFORE resolving: the body carries which configuration to answer with.
    const body = MessageBody.parse(req.body);
    const resolved = await deps.resolveAgent(ctx, body.agentSource);
    if (!resolved) return reply.code(501).send({ error: 'AI assistant is not configured' });
    // A turn needs SOMETHING — text or at least one attachment.
    if (body.message.trim() === '' && !body.attachments?.length) {
      return reply.code(400).send({ error: 'a message or an attachment is required' });
    }

    // Hoisted for the whole request (admin status + month window don't change mid-loop).
    const userIsAdmin = await deps.isAdmin(ctx.userId);
    const since = startOfMonthUTC(new Date());
    const over = await overQuota(ctx, userIsAdmin, since, resolved);
    if (over) return reply.code(429).send({ error: `AI ${over} quota exhausted for this month` });

    // Capabilities come from the stored consent grant — the user chose them on first connect. No grant
    // yet → FULL autonomy by default (a deliberate product choice: the consent panel pre-checks all and
    // lets the user NARROW it). Not an escalation: the caller is already a session writer who holds all
    // of these caps directly, and `deploy` is never included. The editor always PUTs a grant via the
    // consent panel before the first message, so the no-grant default only applies to direct API use.
    const grant = await deps.agentGrants.get(ctx.userId, ctx.projectId);
    const requested = (grant?.capabilities ?? AGENT_MAX_CAPS) as ApiKeyCapability[];
    const capabilities = AGENT_MAX_CAPS.filter((c) => requested.includes(c));
    if (!capabilities.includes('content:read')) capabilities.unshift('content:read');

    const provider = resolved.provider;
    const instructions = await agentInstructions(ctx);
    // The system prompt stays the same for the whole conversation, so it and the history after it keep hitting
    // the prompt cache; what the user is looking at changes per message, so it rides on the user turn.
    const system = `${instructions}\n\n${ON_PAGE_CHAT_STYLE}`;

    const conversationId = body.conversationId ?? randomUUID();
    const claim = conversations.begin(conversationId, ctx.userId, ctx.projectId);
    if (!claim.ok) {
      // A conversation is bound to the user + project that created it — never replay another user's
      // (or another project's) history. 404 (not 403) so a guessed id can't be confirmed to exist.
      if (claim.reason === 'not_found') return reply.code(404).send({ error: 'conversation not found' });
      if (claim.reason === 'busy') return reply.code(409).send({ error: 'this conversation is already processing a message' });
      if (claim.reason === 'user_limit') return reply.code(429).send({ error: 'too many of your assistant chats are running at once; wait for one to finish' });
      return reply.code(503).send({ error: 'the assistant is handling too many chats right now; try again shortly' });
    }
    const convo = claim.conversation;
    // Seed a LOCAL copy — don't mutate the stored history until the turn completes, so a failed
    // mint/tool-load (502) doesn't leave a dangling user message that would double up on retry.
    // Attachments (images / PDFs) ride on the user turn so the model can SEE them.
    const seed: AgentMessage[] = [
      ...convo.messages,
      {
        role: 'user',
        content: `${pageContext(body.context)}\n\n${body.message}`,
        ...(body.attachments?.length ? { attachments: body.attachments } : {}),
      },
    ];

    // --- Mint the scoped token, build the tool bridge, then stream ---
    const abort = new AbortController();
    let minted: { token: string; keyId: string } | undefined;
    let bridge: McpToolBridge;
    let tools;
    try {
      minted = await mintAgentToken(deps.db, {
        projectId: ctx.projectId,
        userId: ctx.userId,
        role: ctx.role === 'owner' ? 'owner' : 'member',
        capabilities,
        ttlMs: AGENT_TOKEN_TTL_MS,
      });
      bridge = new McpToolBridge(app, minted.token);
      tools = await bridge.listTools(new Set(capabilities), WITHHELD);
    } catch {
      if (minted) {
        clearAgentTokenActive(minted.token);
        await revokeAgentToken(deps.db, minted.keyId).catch(() => {});
      }
      conversations.end(conversationId, convo);
      return reply.code(502).send({ error: 'failed to start the assistant' });
    }
    const agentKeyId = minted.keyId;
    const agentToken = minted.token;
    // The system prompt and tool set only change mid-conversation when an admin edits the instructions or the user
    // changes the grant — but then every stored reasoning block would be rejected, so send the history without them.
    const binding = createHash('sha256').update(system).update(JSON.stringify(tools)).digest('hex');
    const rebound = convo.binding !== undefined && convo.binding !== binding;
    const sent = rebound ? withoutReasoning(seed) : seed;
    if (rebound) convo.messages = withoutReasoning(convo.messages);
    convo.binding = binding;

    reply.hijack();
    const raw = reply.raw;
    // (A long agentic build can stream for minutes; Node/Fastify apply no default socket idle timeout,
    //  and the 15s heartbeat below keeps intermediaries from dropping the connection.)
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      // The hijack bypasses the security-headers hook — replicate the essentials.
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'x-frame-options': 'DENY',
    });
    const send = (event: string, data: unknown): void => {
      if (raw.writable) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // Heartbeat every 15s keeps intermediaries from dropping an idle connection; it also DETECTS a
    // dead client (write fails / socket gone) and aborts the loop, so the agent doesn't keep burning
    // tokens + editing after the user has navigated away or the connection stalled.
    const heartbeat = setInterval(() => {
      if (raw.writable && !raw.destroyed) raw.write(': ping\n\n');
      else abort.abort();
    }, 15_000);
    abortOnClose(reply, abort);
    // Nothing the loop emits after the restart notice is sent: the notice is the turn's last word.
    let stoppedForRestart = false;
    const stopOnShutdown = deps.onShutdown(() => {
      stoppedForRestart = true;
      send('error', { code: 'aborted', message: STOPPED_FOR_RESTART });
      abort.abort();
    });

    send('start', { conversationId, model: provider.model });

    const meter = async (usage: AiUsage): Promise<void> => {
      // A turn a restart stopped is still metered; it just reports nothing after the notice.
      await deps.aiUsageRepo.record(ctx.userId, ctx.projectId, provider.model, usage);
      if (stoppedForRestart) return;
      send('usage', {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        // Recorded and weighted into the caps (see tokensSince); sent apart so a cold or missed prompt cache shows.
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        projectMonthToDate: await deps.aiUsageRepo.tokensSince(since, undefined, ctx.projectId),
      });
      const over2 = await overQuota(ctx, userIsAdmin, since, resolved);
      if (over2) throw new Error(`AI ${over2} quota exhausted for this month`);
    };

    try {
      let failedAtProvider = false;
      const result = await drain(
        runAgentLoop({
          provider,
          bridge,
          system,
          tools,
          messages: sent,
          maxIterations: MAX_ITERATIONS,
          maxTokens: resolved.maxOutputTokens,
          signal: abort.signal,
          onUsage: meter,
        }),
        (ev) => {
          if (ev.type === 'usage') return; // already sent inside meter
          if (ev.type === 'error' && (ev.code === 'refusal' || ev.code === 'provider')) failedAtProvider = true;
          if (stoppedForRestart) return;
          send(ev.type, ev);
        },
      );
      // Declined or rejected by the provider before the model added anything (an attachment too large to send, say):
      // keep the message out of the history, or every follow-up would be sent along with it and fail the same way.
      convo.messages = failedAtProvider && result.messages.length === sent.length ? convo.messages : result.messages;
    } catch (err) {
      if (!stoppedForRestart) send('error', { code: 'provider', message: err instanceof Error ? err.message : 'agent error' });
    } finally {
      stopOnShutdown();
      clearInterval(heartbeat);
      conversations.end(conversationId, convo);
      clearAgentTokenActive(agentToken);
      await revokeAgentToken(deps.db, agentKeyId).catch(() => {});
      if (raw.writable) raw.end();
    }
  });

  // ── The autonomous CLONE ORCHESTRATOR (owner-initiated). Authors EVERY imported page to the acceptance
  // gate automatically: import → author → AUTHORITATIVE gate (vision diff vs the live original + structure/
  // behaviour + an anti-lie marker check on the stored source) → feed defects back → iterate until green.
  // Streams per-page progress over SSE. Only registered when app.ts wires the clone hooks (contentRepo +
  // the render/gate functions live there). This is the missing automation layer the tools always lacked.
  if (deps.cloneOrchestration) {
    const clone = deps.cloneOrchestration;
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/ai-clone', { config: deps.rl(3) }, async (req, reply) => {
      const { ctx } = await deps.resolveProject(req, 'session-only');
      if (!deps.isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const resolved = await deps.resolveAgent(ctx);
      if (!resolved) return reply.code(501).send({ error: 'AI assistant is not configured' });
      const userIsAdmin = await deps.isAdmin(ctx.userId);
      const since = startOfMonthUTC(new Date());
      if (await overQuota(ctx, userIsAdmin, since, resolved)) return reply.code(429).send({ error: 'AI quota exhausted for this month' });
      const pages = await clone.listPages(ctx);
      if (pages.length === 0) return reply.code(400).send({ error: 'no imported pages to author — import a site with ?foundation=1 first' });

      // An owner-run whole-site clone gets the full (non-deploy) capability set: it authors, deletes junk
      // datasets/media, and publishes. Same gated MCP path as the on-page assistant (actor:'agent').
      const capabilities = [...AGENT_MAX_CAPS];
      const abort = new AbortController();
      let minted: { token: string; keyId: string } | undefined;
      let bridge: McpToolBridge;
      let tools;
      try {
        minted = await mintAgentToken(deps.db, {
          projectId: ctx.projectId,
          userId: ctx.userId,
          role: ctx.role === 'owner' ? 'owner' : 'member',
          capabilities,
          ttlMs: CLONE_TOKEN_TTL_MS,
        });
        bridge = new McpToolBridge(app, minted.token);
        tools = await bridge.listTools(new Set(capabilities), WITHHELD);
      } catch {
        if (minted) {
          clearAgentTokenActive(minted.token);
          await revokeAgentToken(deps.db, minted.keyId).catch(() => {});
        }
        return reply.code(502).send({ error: 'failed to start the clone' });
      }
      const cloneToken = minted.token;
      const cloneKeyId = minted.keyId;

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'x-frame-options': 'DENY',
      });
      const send = (event: string, data: unknown): void => {
        if (raw.writable) raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const heartbeat = setInterval(() => {
        if (raw.writable && !raw.destroyed) raw.write(': ping\n\n');
        else abort.abort();
      }, 15_000);
      abortOnClose(reply, abort);
      let stoppedForRestart = false;
      const stopOnShutdown = deps.onShutdown(() => {
        stoppedForRestart = true;
        send('error', { code: 'aborted', message: STOPPED_FOR_RESTART });
        abort.abort();
      });
      send('start', { model: resolved.provider.model, pages: pages.length });

      const meter = async (usage: { inputTokens: number; outputTokens: number }): Promise<void> => {
        await deps.aiUsageRepo.record(ctx.userId, ctx.projectId, resolved.provider.model, usage);
        if (await overQuota(ctx, userIsAdmin, since, resolved)) throw new Error('AI quota exhausted for this month');
      };
      const system = await agentInstructions(ctx);
      try {
        const gen = runCloneOrchestration({
          provider: resolved.provider,
          bridge,
          system,
          tools,
          pages,
          runGate: (pageId) => clone.runGate(cloneToken, ctx, pageId),
          maxIterations: MAX_ITERATIONS,
          maxTokens: resolved.maxOutputTokens,
          maxRounds: CLONE_MAX_ROUNDS,
          signal: abort.signal,
          onUsage: meter,
        });
        let next = await gen.next();
        while (!next.done) {
          if (!stoppedForRestart) send(next.value.type, next.value);
          next = await gen.next();
        }
      } catch (err) {
        if (!stoppedForRestart) send('error', { message: err instanceof Error ? err.message : 'clone error' });
      } finally {
        stopOnShutdown();
        clearInterval(heartbeat);
        clearAgentTokenActive(cloneToken);
        await revokeAgentToken(deps.db, cloneKeyId).catch(() => {});
        if (raw.writable) raw.end();
      }
    });

    // ── The SAME autonomous clone orchestrator, exposed NON-STREAMING + BEARER-accepting so an MCP agent
    // (the `ai_clone` tool) — or a session owner — can drive the whole server-side loop with one call and
    // get a JSON verdict back. `resolveProject(req,'publish')` accepts a `swk_` agent token with the publish
    // capability OR a session writer (the SSE route above is session-only, so no MCP tool could reach it).
    // We consume the generator to COMPLETION (no hijack/stream), collect each page's gate outcome, and reply
    // once every page has been driven to (or past its round budget short of) the acceptance gate.
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/agent/clone', { config: deps.rl(3) }, async (req, reply) => {
      const { ctx, apiKey } = await deps.resolveProject(req, 'publish');
      // The loop below is handed the FULL authoring set, whatever the caller holds. For a project key
      // that stays inside the one project it was minted for. A member token reaches every project its
      // owner can, so it must itself hold everything it is about to be given — otherwise `publish`
      // alone would become write + delete across the whole account.
      if (apiKey?.viaMemberToken) {
        const missing = AGENT_MAX_CAPS.find((c) => !apiKey.capabilities.includes(c));
        if (missing) return reply.code(403).send({ error: `this member token lacks the "${missing}" capability` });
      }
      if (!deps.isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const resolved = await deps.resolveAgent(ctx);
      if (!resolved) return reply.code(501).send({ error: 'AI assistant is not configured' });
      const userIsAdmin = await deps.isAdmin(ctx.userId);
      const since = startOfMonthUTC(new Date());
      if (await overQuota(ctx, userIsAdmin, since, resolved)) return reply.code(429).send({ error: 'AI quota exhausted for this month' });
      const pages = await clone.listPages(ctx);
      if (pages.length === 0) return reply.code(400).send({ error: 'no imported pages to author — import a site with ?foundation=1 first' });

      // The orchestration path below drives a real AI provider + the browser gate — integration-only, so
      // it's excluded from coverage (like runCloneOrchestration itself). The auth/quota/pages gate above
      // IS unit-tested (session + swk_ token accepted, content:read rejected).
      /* v8 ignore start */
      // Full (non-deploy) capability set — same as the SSE clone: it authors and prunes junk; the orchestrator itself never deploys.
      const capabilities = [...AGENT_MAX_CAPS];
      const abort = new AbortController();
      let minted: { token: string; keyId: string } | undefined;
      let bridge: McpToolBridge;
      let tools;
      try {
        minted = await mintAgentToken(deps.db, {
          projectId: ctx.projectId,
          userId: ctx.userId,
          role: ctx.role === 'owner' ? 'owner' : 'member',
          capabilities,
          ttlMs: CLONE_TOKEN_TTL_MS,
        });
        bridge = new McpToolBridge(app, minted.token);
        tools = await bridge.listTools(new Set(capabilities), WITHHELD);
      } catch {
        if (minted) {
          clearAgentTokenActive(minted.token);
          await revokeAgentToken(deps.db, minted.keyId).catch(() => {});
        }
        return reply.code(502).send({ error: 'failed to start the clone' });
      }
      const cloneToken = minted.token;
      const cloneKeyId = minted.keyId;

      // Cancel the run if the client disconnects before we've replied. The response side, not
      // `req.raw`: a POST's request stream has already closed by now (see abortOnClose), so a
      // request-side listener never fired; the helper also ignores the close after a sent reply.
      abortOnClose(reply, abort);
      let stoppedForRestart = false;
      const stopOnShutdown = deps.onShutdown(() => {
        stoppedForRestart = true;
        abort.abort();
      });

      const meter = async (usage: { inputTokens: number; outputTokens: number }): Promise<void> => {
        await deps.aiUsageRepo.record(ctx.userId, ctx.projectId, resolved.provider.model, usage);
        if (await overQuota(ctx, userIsAdmin, since, resolved)) throw new Error('AI quota exhausted for this month');
      };
      const system = await agentInstructions(ctx);
      // pageId → human label (title, else slug, else "home") for the JSON summary.
      const labels = new Map(pages.map((p) => [p.pageId, p.title || p.slug || 'home']));
      const results: { pageId: string; label: string; passed: boolean; rounds: number }[] = [];
      let total = pages.length;
      let passedCount = 0;
      try {
        const gen = runCloneOrchestration({
          provider: resolved.provider,
          bridge,
          system,
          tools,
          pages,
          runGate: (pageId) => clone.runGate(cloneToken, ctx, pageId),
          maxIterations: MAX_ITERATIONS,
          maxTokens: resolved.maxOutputTokens,
          maxRounds: CLONE_MAX_ROUNDS,
          signal: abort.signal,
          onUsage: meter,
        });
        let next = await gen.next();
        while (!next.done) {
          const ev = next.value;
          if (ev.type === 'page-done') {
            results.push({ pageId: ev.pageId, label: labels.get(ev.pageId) ?? ev.pageId, passed: ev.pass, rounds: ev.rounds });
          } else if (ev.type === 'done') {
            total = ev.total;
            passedCount = ev.passed;
          }
          next = await gen.next();
        }
        if (stoppedForRestart) return reply.code(503).send({ error: STOPPED_FOR_RESTART, pages: results });
        return reply.send({ ok: passedCount === total, model: resolved.provider.model, pages: results, total, passed: passedCount });
      } catch (err) {
        if (stoppedForRestart) return reply.code(503).send({ error: STOPPED_FOR_RESTART, pages: results });
        return reply.code(500).send({ error: err instanceof Error ? err.message : 'clone error' });
      } finally {
        stopOnShutdown();
        clearAgentTokenActive(cloneToken);
        await revokeAgentToken(deps.db, cloneKeyId).catch(() => {});
      }
      /* v8 ignore stop */
    });
  }
}

/** Consume the loop generator, forwarding each event, and return its final result. */
async function drain<T, R>(gen: AsyncGenerator<T, R>, onEvent: (ev: T) => void): Promise<R> {
  let next = await gen.next();
  while (!next.done) {
    onEvent(next.value);
    next = await gen.next();
  }
  return next.value;
}

function pageContext(context?: { pageId?: string; path?: string; selection?: string }): string {
  if (!context || (!context.pageId && !context.path)) {
    return 'The user is viewing the site preview. Ask which page to edit if it is unclear; resolve page names with list_content("page").';
  }
  // Strip line breaks of every kind — these are client-supplied and go verbatim into the user turn; a break could
  // otherwise fake extra context lines. The highlighted text is page content anyone may have written, so its double
  // quotes become single ones: it cannot close its own quotation and continue as another line item.
  const clean = (s: string): string => s.replace(/[\r\n\u2028\u2029\u0085\v\f]+/g, ' ').trim();
  const parts = [
    'The user is currently viewing this page in the live preview:',
    context.path ? `- path: ${clean(context.path)}` : '',
    context.pageId ? `- page id: ${clean(context.pageId)}` : '',
    context.selection
      ? `- the user highlighted this text on the page: "${clean(context.selection).replace(/"/g, "'").slice(0, 500)}"`
      : '',
    'When they say "this page" they mean the one above. Resolve other page names with list_content("page").',
  ];
  return parts.filter(Boolean).join('\n');
}

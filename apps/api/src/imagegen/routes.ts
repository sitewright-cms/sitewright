import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ImageGenAdminInputSchema, ImageGenerateRequestSchema, ImageGenTestInputSchema, ProjectImageGenInputSchema } from '@sitewright/schema';
import type { ProjectContext } from '../repo/context.js';
import { EncryptionUnavailableError } from '../repo/instance-settings.js';
import { MediaValidationError } from '../media/errors.js';
import { ImageGenProviderError } from './providers/types.js';
import { ImageGenRefused, type ImageGenService } from './service.js';

/**
 * Image generation's HTTP surface.
 *
 *   GET  /admin/image-generation                  the set-up (secrets as presence flags) — instance admin
 *   PUT  /admin/image-generation                  save it — instance admin
 *   GET  /admin/image-generation/models           every model an admin can pick — instance admin
 *   POST /admin/image-generation/test             check a service's credentials — instance admin
 *   GET  /projects/:id/image-generation           the project's switch, its models and today's use — anyone who reads it
 *   PUT  /projects/:id/image-generation           switch it on or off — ★ agency staff (an admin or a developer), or
 *                                                 a project member when the project has its own AI agent key; IN THE
 *                                                 EDITOR only, never through a token
 *   POST /projects/:id/images/generate            make one image (needs the switch on) — a writer, in the editor or by token
 */
export interface ImageGenRouteDeps {
  service: ImageGenService;
  resolveProject: (
    req: FastifyRequest<{ Params: { projectId: string } }>,
    access: 'content:read' | 'content:write' | 'session-only',
  ) => Promise<{ ctx: ProjectContext; project: { id: string; slug: string }; apiKey: unknown }>;
  isWriter: (ctx: ProjectContext) => boolean;
  /** May this person switch the project's AI images: agency staff, or a writer on a project with its own agent key. */
  maySwitch: (ctx: ProjectContext) => Promise<boolean>;
  requireInstanceAdmin: (req: FastifyRequest) => Promise<unknown>;
  rl: (max: number) => object;
}

const SWITCH_REFUSED =
  'only your agency (an admin or a developer) can switch AI images on or off for this project — or its members, once the project has its own AI agent key (Website Settings → AI Agent)';

type ProjectReq = FastifyRequest<{ Params: { projectId: string }; Querystring: { preview?: string } }>;

export function registerImageGenRoutes(app: FastifyInstance, deps: ImageGenRouteDeps): void {
  const { service, resolveProject, isWriter, maySwitch, requireInstanceAdmin, rl } = deps;

  app.get('/admin/image-generation', { config: rl(60) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return guarded(reply, () => service.adminView());
  });

  app.put('/admin/image-generation', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const body = ImageGenAdminInputSchema.parse(req.body);
    return guarded(reply, () => service.saveAdmin(body));
  });

  app.get('/admin/image-generation/models', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return guarded(reply, () => service.models());
  });

  app.post('/admin/image-generation/test', { config: rl(20) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const { provider } = ImageGenTestInputSchema.parse(req.body);
    return guarded(reply, () => service.test(provider));
  });

  app.get<{ Params: { projectId: string } }>('/projects/:projectId/image-generation', { config: rl(60) }, async (req, reply) => {
    const { ctx, project, apiKey } = await resolveProject(req, 'content:read');
    // Only a person in the editor may switch it — the agent (or anything else holding a token) reads it. Who last
    // switched it (a member's address) is shown to those who may switch it too, and to nobody else.
    const canSwitch = apiKey === null && (await maySwitch(ctx));
    return guarded(reply, () => service.status(project.id, canSwitch));
  });

  app.put<{ Params: { projectId: string } }>('/projects/:projectId/image-generation', { config: rl(30) }, async (req, reply) => {
    // ★ 'session-only' refuses every bearer token — an API key, a member token, an MCP agent and the editor's own
    // AI assistant (which acts through a scoped token). The agency decides, in the editor; a project with its own
    // AI agent key lets its members decide too.
    const { ctx, project } = await resolveProject(req, 'session-only');
    if (!(await maySwitch(ctx))) return reply.code(403).send({ error: SWITCH_REFUSED });
    const { enabled } = ProjectImageGenInputSchema.parse(req.body);
    return guarded(reply, async () => {
      await service.setSwitch(project.id, enabled, ctx.userId);
      return service.status(project.id, true);
    });
  });

  app.post<{ Params: { projectId: string }; Querystring: { preview?: string } }>(
    '/projects/:projectId/images/generate',
    { config: rl(30) },
    async (req: ProjectReq, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = ImageGenerateRequestSchema.parse(req.body);
      const preview = req.query.preview === '1' || req.query.preview === 'true';
      return guarded(reply, async () => {
        const made = await service.generate(ctx, project, body, { preview });
        reply.code(201);
        return made;
      });
    },
  );
}

/**
 * Runs a handler and turns this feature's refusals into their status and sentence.
 *
 * ★ `fn` returns the BODY and never sends. A reply is a thenable: an async `fn` that returns `reply.send(…)` resolves
 * to `undefined` once the response has ended, not to the reply — so the body was sent a second time ("Reply was already
 * sent"). The answer is sent here, once, and the reply returned (a handler that resolves to it cannot be re-sent).
 */
async function guarded(reply: FastifyReply, fn: () => Promise<unknown>): Promise<FastifyReply> {
  try {
    return reply.send(await fn());
  } catch (err) {
    if (err instanceof ImageGenRefused) return reply.code(err.status).send({ error: err.message });
    if (err instanceof EncryptionUnavailableError) return reply.code(503).send({ error: err.message });
    if (err instanceof MediaValidationError) return reply.code(502).send({ error: `the image service returned something that is not a usable image (${err.message})` });
    if (err instanceof ImageGenProviderError) {
      // A definite refusal is the service's answer to THIS request (often its own words: a moderation refusal, a used-up
      // allowance). Otherwise it may still have made — and charged for — the image, which the author should know.
      const message = err.definite ? err.message : `${err.message}. The image may still have been made and charged; try again in a moment.`;
      // The service's own 402/429 (out of credit, its rate limit, a used-up free allowance) is the PLATFORM's account
      // running dry, not this request's fault: 503, so it never reads as this project's own daily limit (a 429).
      const status = err.status === 402 || err.status === 429 ? 503 : err.definite ? 422 : 502;
      return reply.code(status).send({ error: message });
    }
    throw err;
  }
}

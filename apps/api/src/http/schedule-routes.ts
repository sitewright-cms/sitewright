// SCHEDULED PUBLISHING — what is scheduled, and how the scheduled deploys went (see schedule/scheduler.ts).
//
//   GET  /projects/:projectId/schedule                     moments still to come + recent scheduled deploys
//   POST /projects/:projectId/schedule/runs/:runId/retry   try a failed scheduled deploy again
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { upcomingMoments } from '@sitewright/core';
import type { ApiKeyCapability } from '../db/schema.js';
import { SETTINGS_ENTITY_ID, type ContentRepository } from '../repo/content.js';
import { NotFoundError, type ProjectContext } from '../repo/context.js';
import type { ScheduleRun, ScheduleRunsRepository } from '../schedule/runs.js';

type ProjectReq = FastifyRequest<{ Params: { projectId: string } }>;

export interface ScheduleRoutesDeps {
  resolveProject: (
    req: ProjectReq,
    access: ApiKeyCapability | 'session-only',
  ) => Promise<{ ctx: ProjectContext; project: { id: string; slug: string }; apiKey?: { capabilities: readonly string[] } | null }>;
  contentRepo: ContentRepository;
  runs: ScheduleRunsRepository;
  isWriter: (ctx: ProjectContext) => boolean;
  /** Runs a scheduler pass now, so a retried deploy does not wait for the next tick. */
  kick: () => void;
  rl: (max: number) => { rateLimit: { max: number; timeWindow: string } };
}

/** One moment still to come, as the editor and agents read it. */
export interface UpcomingView {
  kind: 'page' | 'entry';
  /** The dataset of an entry; `''` for a page. */
  scope: string;
  entityId: string;
  label: string;
  action: 'publish' | 'unpublish';
  at: string;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/**
 * A run as the editor and agents read it. A target's error can name a host, a user or a path on the customer's
 * server, so only those who may deploy see it (a member in the editor, a token with `deploy`); a read-only token
 * sees which target failed, not why.
 */
function runView(r: ScheduleRun, mayDeploy: boolean) {
  return {
    id: r.id,
    state: r.state,
    items: r.items,
    // `undefined` is left out of the JSON: a reader sees which targets failed, not the host or the reason.
    targets: mayDeploy ? r.targets : r.targets.map((t) => ({ ...t, error: undefined })),
    attempts: r.attempts,
    lastError: mayDeploy || r.targets.every((t) => t.ok) ? r.lastError : 'a deploy target did not take the site',
    createdAt: iso(r.createdAt),
    finishedAt: iso(r.finishedAt),
    // When a waiting run is next tried (a lease, while one is running).
    nextAt: r.state === 'pending' || r.state === 'running' ? iso(r.nextAt) : null,
  };
}

export function registerScheduleRoutes(app: FastifyInstance, deps: ScheduleRoutesDeps): void {
  const { resolveProject, contentRepo, runs, isWriter, kick, rl } = deps;

  app.get<{ Params: { projectId: string } }>('/projects/:projectId/schedule', { config: rl(120) }, async (req, reply) => {
    const { ctx, project, apiKey } = await resolveProject(req, 'content:read');
    const mayDeploy = isWriter(ctx) && (!apiKey || apiKey.capabilities.includes('deploy'));
    const now = Date.now();
    const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch((err: unknown) => {
      if (err instanceof NotFoundError) return null;
      throw err;
    })) as { website?: { timeZone?: string } } | null;
    const upcoming: UpcomingView[] = (await contentRepo.scheduled(project.id))
      .flatMap((i) => upcomingMoments(i, now).map((m) => ({ kind: i.kind, scope: i.scope, entityId: i.entityId, label: i.label, action: m.action, at: m.at })))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    return reply.send({
      timeZone: settings?.website?.timeZone ?? null,
      upcoming,
      runs: (await runs.forProject(project.id)).map((r) => runView(r, mayDeploy)),
    });
  });

  app.post<{ Params: { projectId: string; runId: string } }>('/projects/:projectId/schedule/runs/:runId/retry', { config: rl(20) }, async (req, reply) => {
    const { ctx, project } = await resolveProject(req, 'deploy');
    if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
    if (!(await runs.retry(project.id, req.params.runId, new Date()))) {
      return reply.code(404).send({ error: 'no failed scheduled deploy with that id in this project' });
    }
    kick();
    return reply.send({ ok: true });
  });
}

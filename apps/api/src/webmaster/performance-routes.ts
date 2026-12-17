import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  SEARCH_PERFORMANCE_MAX,
  SEARCH_PERFORMANCE_PERIODS,
  SEARCH_PERFORMANCE_TOP,
  SEARCH_SUBJECT_MAX_LENGTH,
  WebmasterServiceSchema,
  type SearchPerformanceAvailability,
  type SearchPerformanceDetails,
  type SearchPerformanceList,
  type SearchPerformancePeriod,
  type SearchPerformanceView,
  type WebmasterService,
} from '@sitewright/schema';
import type { ProjectContext } from '../repo/context.js';
import type { SearchPerformance } from './performance.js';
import { WebmasterError } from './request.js';
import type { SearchSubject } from './search-data.js';

/**
 * A project's search numbers, for anyone who may read the project (the client too, and a read token) — the same as
 * its search rankings:
 *
 *   GET /projects/:projectId/search-performance/available              which search engines have data (no request out)
 *   GET /projects/:projectId/search-performance?service=google&days=28 the numbers
 *   GET /projects/:projectId/search-performance/details?…&page=<url>   one page's numbers, and the searches that led to it
 *   GET /projects/:projectId/search-performance/details?…&query=<text> one search's numbers, and the pages shown for it
 *
 * `limit` (both): how many rows each list has, 25 unless asked for more. Every list says how many there are.
 *
 * 404 when the site has no data at that search engine (not switched on and verified in the Search engines tile);
 * 502 when the search engine refused or could not be reached — worded for whoever reads it (a client, too), with the
 * search engine's own reason, which can name the platform's accounts, in the server log only.
 */

export interface SearchPerformanceRouteDeps {
  performance: SearchPerformance;
  resolveProject: (req: FastifyRequest<{ Params: { projectId: string } }>, access: 'content:read') => Promise<{ ctx: ProjectContext }>;
  /** The website's Production URL as saved (`website.siteUrl`). */
  siteUrlOf: (ctx: ProjectContext) => Promise<string | undefined>;
  rl: (max: number) => { rateLimit: { max: number; timeWindow: string } };
  log: { warn: (obj: object, msg: string) => void };
}

const NAME = { google: 'Google', bing: 'Bing' } as const;

/** A refusal as a reader sees it: what happened, never which account or key. */
function forReaders(err: WebmasterError, name: string): string {
  if (err.kind === 'rate') return `${name} is limiting requests; try again in a minute`;
  if (err.kind === 'unverified') return `The site is no longer verified at ${name}: agency staff can verify it again in Website settings → Search engines`;
  // No answer, or one it cannot be read from: the log says which.
  if (err.kind === 'unavailable') return `${name} gave no usable answer; try again later`;
  return `${name}'s search numbers cannot be read at the moment; agency staff can check the platform's ${name} account`;
}

type Query = Record<string, unknown>;

/** What both reads are asked with, or why it cannot be answered. */
function parseRead(q: Query): { service: WebmasterService; days: SearchPerformancePeriod; limit: number } | { error: string } {
  const service = WebmasterServiceSchema.safeParse(q.service);
  if (!service.success) return { error: 'service is google or bing' };
  const days = Number(q.days ?? 28) as SearchPerformancePeriod;
  if (!SEARCH_PERFORMANCE_PERIODS.includes(days)) return { error: `days is one of ${SEARCH_PERFORMANCE_PERIODS.join(', ')}` };
  const limit = Number(q.limit ?? SEARCH_PERFORMANCE_TOP);
  if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_PERFORMANCE_MAX) return { error: `limit is a whole number from 1 to ${SEARCH_PERFORMANCE_MAX}` };
  return { service: service.data, days, limit };
}

/** The page or the search asked about, or why it cannot be answered. It goes to the search engine as text, and is never fetched. */
function parseSubject(q: Query): SearchSubject | { error: string } {
  if ((q.page === undefined) === (q.query === undefined)) return { error: 'Give either page (an address of the site) or query (a search)' };
  const by = q.page === undefined ? 'query' : 'page';
  const raw = q.page ?? q.query;
  const key = typeof raw === 'string' ? raw.trim() : '';
  // eslint-disable-next-line no-control-regex -- control characters are what it refuses
  if (!key || key.length > SEARCH_SUBJECT_MAX_LENGTH || /[\u0000-\u001f\u007f]/.test(key)) return { error: `${by} is a text of at most ${SEARCH_SUBJECT_MAX_LENGTH} characters` };
  if (by === 'page' && (!/^(https?:\/\/|\/(?![/\\]))/i.test(key) || !URL.canParse(key, 'https://site.invalid/'))) return { error: 'page is a full address (https://…) or a path on the site (/…)' };
  return { by, key };
}

const first = (list: SearchPerformanceList, limit: number): SearchPerformanceList => ({ ...list, rows: list.rows.slice(0, limit) });

export function registerSearchPerformanceRoutes(app: FastifyInstance, deps: SearchPerformanceRouteDeps): void {
  const { performance, resolveProject, siteUrlOf, rl, log } = deps;

  /** Sends what `read` answers: 404 when the site has no data at the search engine, 502 when it refused. */
  async function answer<T>(reply: FastifyReply, projectId: string, service: WebmasterService, read: () => Promise<T | null>): Promise<FastifyReply> {
    // eslint-disable-next-line security/detect-object-injection -- service is a validated WebmasterService
    const name = NAME[service];
    try {
      const value = await read();
      return value ? reply.send(value) : reply.code(404).send({ error: `This site has no search data at ${name} yet` });
    } catch (err) {
      if (!(err instanceof WebmasterError)) throw err;
      log.warn({ projectId, service, kind: err.kind, detail: err.message }, 'search performance: not read');
      return reply.code(502).send({ error: forReaders(err, name) });
    }
  }

  app.get<{ Params: { projectId: string } }>('/projects/:projectId/search-performance/available', { config: rl(60) }, async (req, reply) => {
    const { ctx } = await resolveProject(req, 'content:read');
    return reply.send((await performance.available(ctx.projectId, await siteUrlOf(ctx))) satisfies SearchPerformanceAvailability);
  });

  app.get<{ Params: { projectId: string }; Querystring: Query }>('/projects/:projectId/search-performance', { config: rl(30) }, async (req, reply) => {
    const { ctx } = await resolveProject(req, 'content:read');
    const q = parseRead(req.query);
    if ('error' in q) return reply.code(400).send(q);
    return answer<SearchPerformanceView>(reply, ctx.projectId, q.service, async () => {
      const view = await performance.view(ctx.projectId, await siteUrlOf(ctx), q.service, q.days);
      return view && { ...view, queries: view.queries.slice(0, q.limit), pages: view.pages.slice(0, q.limit) };
    });
  });

  app.get<{ Params: { projectId: string }; Querystring: Query }>('/projects/:projectId/search-performance/details', { config: rl(30) }, async (req, reply) => {
    const { ctx } = await resolveProject(req, 'content:read');
    const q = parseRead(req.query);
    if ('error' in q) return reply.code(400).send(q);
    const subject = parseSubject(req.query);
    if ('error' in subject) return reply.code(400).send(subject);
    return answer<SearchPerformanceDetails>(reply, ctx.projectId, q.service, async () => {
      const d = await performance.detailsOf(ctx.projectId, await siteUrlOf(ctx), q.service, q.days, subject);
      return d && { ...d, list: d.list && first(d.list, q.limit), countries: d.countries && first(d.countries, q.limit) };
    });
  });
}

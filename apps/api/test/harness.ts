import { randomUUID } from 'node:crypto';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { createApp } from '../src/http/app.js';
import { getPlatformRole, registerAccount, setPlatformRole } from '../src/repo/accounts.js';
import { makeTestDb } from './helpers.js';

const SESSION_COOKIE = 'sw_session';
type AppOptions = Parameters<typeof createApp>[0];
type Resp = LightMyRequestResponse;

/** Reads the session token from a response's Set-Cookie (unsigned test cookies). */
export function sessionToken(res: Resp): string {
  const c = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!c?.value) throw new Error(`no ${SESSION_COOKIE} cookie (status ${res.statusCode})`);
  return c.value;
}

/**
 * A LIVE project API key owned by `client`, on a new project of theirs — for asserting what a real bearer
 * may not do. A made-up token no longer stands in for one: a write that carries a body is refused with 401
 * for a dead credential before the route's own rule (a 403 for any bearer, say) is ever reached.
 */
export async function liveApiKey(client: TestClient): Promise<string> {
  const projectId = await client.createProject(undefined, undefined, { localHosting: false });
  const res = await client.post(`/projects/${projectId}/api-keys`, { name: 'agent', role: 'owner', capabilities: ['content:read'], expiresInDays: 30 });
  if (res.statusCode !== 201) throw new Error(`api key mint failed (${res.statusCode}): ${res.body}`);
  return (res.json() as { token: string }).token;
}

/** Content + publish helpers scoped to one project. */
export interface ProjectClient {
  readonly projectId: string;
  /** `/projects/<projectId>` */
  readonly base: string;
  putContent(kind: string, key: string, payload: unknown): Promise<Resp>;
  getContent(kind: string, key: string): Promise<Resp>;
  listContent(kind: string): Promise<Resp>;
  exportBundle(): Promise<Resp>;
  importBundle(bundle: unknown): Promise<Resp>;
}

/** A request client bound to one authenticated user (session auto-attached). */
export interface TestClient {
  readonly token: string;
  readonly userId: string;
  inject(opts: InjectOptions): Promise<Resp>;
  get(url: string): Promise<Resp>;
  post(url: string, payload?: unknown): Promise<Resp>;
  put(url: string, payload?: unknown): Promise<Resp>;
  patch(url: string, payload?: unknown): Promise<Resp>;
  del(url: string): Promise<Resp>;
  /**
   * Creates a project owned by this client; returns its id. By default it also configures a `local`
   * deploy target (Local Hosting) so the project is served at `/sites/<slug>/` after a publish — the
   * common case for the publish suites. Pass `{ localHosting: false }` to skip it (e.g. tests that
   * assert the no-local-target → 404 gate, or that enumerate deploy targets).
   */
  createProject(name?: string, slug?: string, opts?: { localHosting?: boolean }): Promise<string>;
  /** A content/publish helper bound to a project the client can access. */
  project(projectId: string): ProjectClient;
}

export interface Harness {
  readonly app: FastifyInstance;
  /** The underlying DB — for tests that must plant rows the product itself can no longer create
   *  (e.g. legacy orphans that predate a guard) or assert directly against storage. */
  readonly db: Awaited<ReturnType<typeof makeTestDb>>;
  /** Registers a fresh user and returns a client scoped to them. `admin: true` promotes the user to the
   *  persisted `platform_role='admin'` (instance admin) — the only way to grant admin now. */
  signup(opts?: { email?: string; password?: string; admin?: boolean }): Promise<TestClient>;
  close(): Promise<void>;
}

/**
 * Boots a fully-migrated app over a unique temp DB and returns a harness whose
 * `signup()` yields isolated, session-scoped {@link TestClient}s. Consolidates
 * the register→project→token boilerplate so integration suites stay focused
 * on behavior (multi-tenancy, RBAC, publish, …). Pass `options` to override
 * AppOptions (e.g. `encryptionKey`, `deployAllowedHosts`, `buildRunner`).
 */
export async function makeHarness(options?: Partial<AppOptions>): Promise<Harness> {
  const db = await makeTestDb();
  // Disable the background maintenance timer by default (tests don't want a live interval); a test
  // can still override via options. The sweep function is unit-tested directly.
  // A fixed 32-byte encryption key by default so deploy targets (incl. Local Hosting) are available;
  // a test can pass `encryptionKey: undefined` to exercise the no-key path.
  const app = await createApp({
    db,
    maintenanceSweepMs: 0,
    bookingReminderMs: 0,
    scheduleTickMs: 0,
    encryptionKey: Buffer.alloc(32, 7),
    ...options,
  } as AppOptions);
  await app.ready();

  async function signup(
    opts: { email?: string; password?: string; admin?: boolean } = {},
  ): Promise<TestClient> {
    const email = opts.email ?? `u-${randomUUID()}@test.local`;
    const password = opts.password ?? 'Pw-secret-1';
    // The /auth/register ROUTE is invite-only now, so seed the account directly via the repo (seeding
    // has always bypassed the registration gate + password policy), then log in for a session. `admin`
    // seeds the instance-admin platform role.
    const { userId } = await registerAccount(db, email, password, opts.admin ? { platformRole: 'admin' } : {});
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
    if (res.statusCode !== 200) throw new Error(`login failed (${res.statusCode}): ${res.body}`);
    const token = sessionToken(res);

    const inject = (o: InjectOptions): Promise<Resp> =>
      app.inject({ ...o, cookies: { ...(o.cookies ?? {}), [SESSION_COOKIE]: token } });

    const client: TestClient = {
      token,
      userId,
      inject,
      get: (url) => inject({ method: 'GET', url }),
      post: (url, payload) => inject({ method: 'POST', url, payload: payload as InjectOptions['payload'] }),
      put: (url, payload) => inject({ method: 'PUT', url, payload: payload as InjectOptions['payload'] }),
      patch: (url, payload) => inject({ method: 'PATCH', url, payload: payload as InjectOptions['payload'] }),
      del: (url) => inject({ method: 'DELETE', url }),
      async createProject(name = 'Site', slug = `s-${randomUUID().slice(0, 8)}`, opts = {}) {
        // Project creation is agency-staff-only now (admin/developer). Tests just want a project, so
        // promote a plain user to the minimal agency role (`developer`); admins already qualify. This
        // mirrors the real model where the agency — never an invited client — creates projects.
        if (!(await getPlatformRole(db, userId))) await setPlatformRole(db, userId, 'developer');
        const r = await inject({
          method: 'POST',
          url: `/projects`,
          payload: { name, slug },
        });
        if (r.statusCode !== 200 && r.statusCode !== 201) {
          throw new Error(`createProject failed (${r.statusCode}): ${r.body}`);
        }
        const id = (r.json() as { project: { id: string } }).project.id;
        // Configure Local Hosting (a `local` deploy target) so the project serves at /sites/<slug>/.
        if (opts.localHosting !== false) {
          const lt = await inject({
            method: 'POST',
            url: `/projects/${id}/deploy-targets`,
            payload: { name: 'Local Hosting', protocol: 'local' },
          });
          if (lt.statusCode !== 201) throw new Error(`local-target setup failed (${lt.statusCode}): ${lt.body}`);
        }
        return id;
      },
      project(projectId: string): ProjectClient {
        const base = `/projects/${projectId}`;
        return {
          projectId,
          base,
          putContent: (kind, key, payload) =>
            inject({ method: 'PUT', url: `${base}/content/${kind}/${key}`, payload: payload as InjectOptions['payload'] }),
          getContent: (kind, key) => inject({ method: 'GET', url: `${base}/content/${kind}/${key}` }),
          listContent: (kind) => inject({ method: 'GET', url: `${base}/content/${kind}` }),
          exportBundle: () => inject({ method: 'GET', url: `${base}/export` }),
          importBundle: (bundle) =>
            inject({ method: 'POST', url: `${base}/import`, payload: bundle as InjectOptions['payload'] }),
        };
      },
    };
    return client;
  }

  return { app, db, signup, close: () => app.close() };
}

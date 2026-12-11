import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import { memberTokenCreations, memberTokenProjects, memberTokens, projectMembers, users } from '../src/db/schema.js';
import { addProjectMember, setPlatformRole } from '../src/repo/accounts.js';
import { MemberTokenRepository, MAX_ACTIVE_MEMBER_TOKENS } from '../src/repo/member-tokens.js';
import { GLOBAL_SCOPE_ID, ensureGlobalProject } from '../src/repo/global-library.js';

let h: Harness;
let admin: TestClient;
let dev: TestClient;
let otherDev: TestClient;
let client: TestClient;

type Res = Awaited<ReturnType<TestClient['get']>>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const PAGE = { id: 'home', path: '', title: 'Home', root: { id: 'r', type: 'Section' } };
const CONTENT = ['content:read', 'content:write'];
/** Every harness account signs up with this password; minting re-authenticates with it. */
const PASSWORD = 'Pw-secret-1';

/** Sends a request authenticated ONLY by a bearer token — no session cookie anywhere near it. */
function withToken(token: string, method: Method, url: string, payload?: unknown): Promise<Res> {
  return h.app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
}

async function mint(who: TestClient, capabilities: string[], extra: Record<string, unknown> = {}): Promise<{ token: string; id: string }> {
  const res = await who.post('/account/member-tokens', { name: 'automation', expiresInDays: 30, currentPassword: PASSWORD, capabilities, ...extra });
  if (res.statusCode !== 201) throw new Error(`mint failed (${res.statusCode}): ${res.body}`);
  const body = res.json() as { token: string; key: { id: string } };
  return { token: body.token, id: body.key.id };
}

beforeEach(async () => {
  h = await makeHarness();
  // Together, not one after another: each signup hashes and then verifies a password with production-cost scrypt,
  // which runs on libuv's thread pool. Four in a row took ~1.1 s idle and pushed this hook past its 10 s limit
  // under a full parallel verify; four at once take ~0.4 s.
  [admin, dev, otherDev, client] = await Promise.all([
    h.signup({ admin: true }),
    h.signup({ email: 'dev@agency.test' }),
    h.signup({ email: 'other@agency.test' }),
    h.signup({ email: 'client@customer.test' }),
  ]);
  await setPlatformRole(h.db, dev.userId, 'developer');
  await setPlatformRole(h.db, otherDev.userId, 'developer');
});
afterEach(async () => {
  await h.close();
});

describe('member tokens — management', () => {
  it('a staff member mints a token: shown once, listed redacted, capabilities in canonical order', async () => {
    const res = await dev.post('/account/member-tokens', {
      name: 'fleet',
      expiresInDays: 30,
      currentPassword: PASSWORD,
      capabilities: ['projects:create', 'content:write', 'content:read'],
    });
    expect(res.statusCode).toBe(201);
    const made = res.json() as { token: string; key: Record<string, unknown> };
    expect(made.token.startsWith('swm_')).toBe(true);
    expect(made.key.capabilities).toEqual(['content:read', 'content:write', 'projects:create']);
    expect(made.key.tokenPrefix).toBe(made.token.slice(0, 12));
    expect(JSON.stringify(made.key)).not.toContain(made.token);

    const list = await dev.get('/account/member-tokens');
    expect(list.statusCode).toBe(200);
    const body = list.json() as { items: Array<Record<string, unknown>>; dailyProjectMax: number };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.name).toBe('fleet');
    expect(body.dailyProjectMax).toBe(50);
    // No limit of its own was asked for, so it follows the instance maximum.
    expect(body.items[0]?.dailyProjectLimit).toBeNull();
    // Neither the secret nor its hash ever leaves the server again.
    expect(list.body).not.toContain(made.token);
    expect(list.body).not.toContain('tokenHash');
    const [row] = await h.db.select().from(memberTokens);
    expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.tokenHash).not.toBe(made.token);
  });

  it('only staff may mint — an invited client is refused, and sees an empty list', async () => {
    const res = await client.post('/account/member-tokens', { name: 'x', expiresInDays: 1, currentPassword: PASSWORD, capabilities: ['content:read'] });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'only agency staff can create member tokens' });
    expect(((await client.get('/account/member-tokens')).json() as { items: unknown[] }).items).toEqual([]);
    expect(await h.db.select().from(memberTokens)).toHaveLength(0);
  });

  it('★ a token can never mint, list or revoke tokens — management is session-only', async () => {
    const { token, id } = await mint(dev, [...CONTENT, 'projects:create']);
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const key = (
      (await dev.post(`/projects/${projectId}/api-keys`, { name: 'k', role: 'owner', expiresInDays: 1, capabilities: CONTENT })).json() as { token: string }
    ).token;

    for (const bearer of [token, key]) {
      for (const res of [
        await withToken(bearer, 'POST', '/account/member-tokens', { name: 'again', expiresInDays: 1, currentPassword: PASSWORD, capabilities: ['content:read'] }),
        await withToken(bearer, 'GET', '/account/member-tokens'),
        await withToken(bearer, 'DELETE', `/account/member-tokens/${id}`),
        // …nor a project key for a project it can reach.
        await withToken(bearer, 'POST', `/projects/${projectId}/api-keys`, { name: 'k2', role: 'owner', expiresInDays: 1, capabilities: CONTENT }),
        await withToken(bearer, 'GET', `/projects/${projectId}/api-keys`),
      ]) {
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: 'this operation requires an interactive session' });
      }
    }
    expect(await h.db.select().from(memberTokens)).toHaveLength(1);
  });

  it('rejects a token with no capability, an unknown one, or a lifetime over a year', async () => {
    for (const body of [
      { name: 'x', expiresInDays: 30, capabilities: [] },
      { name: 'x', expiresInDays: 30, capabilities: ['instance:admin'] },
      { name: 'x', expiresInDays: 366, capabilities: ['content:read'] },
      { name: '', expiresInDays: 30, capabilities: ['content:read'] },
    ]) {
      expect((await dev.post('/account/member-tokens', { currentPassword: PASSWORD, ...body })).statusCode).toBe(400);
    }
    expect(await h.db.select().from(memberTokens)).toHaveLength(0);
  });

  it('★ minting re-authenticates: a session alone — a stolen one, say — cannot mint a token', async () => {
    const body = { name: 'x', expiresInDays: 30, capabilities: ['content:read'] };
    // No password at all is a malformed request; a wrong one is refused as 403, not 401, so the
    // editor does not sign the member out for a typo.
    expect((await dev.post('/account/member-tokens', body)).statusCode).toBe(400);
    const wrong = await dev.post('/account/member-tokens', { ...body, currentPassword: 'not-the-password' });
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json()).toEqual({ error: 'current password is incorrect' });

    // A single-sign-on account has no password to confirm with, and is told what to do about it.
    await h.db.update(users).set({ passwordHash: null }).where(eq(users.id, otherDev.userId));
    const sso = await otherDev.post('/account/member-tokens', { ...body, currentPassword: 'anything' });
    expect(sso.statusCode).toBe(403);
    expect((sso.json() as { error: string }).error).toMatch(/has no password — confirm with a passkey, or set a password/);

    expect(await h.db.select().from(memberTokens)).toHaveLength(0);
    expect((await dev.post('/account/member-tokens', { ...body, currentPassword: PASSWORD })).statusCode).toBe(201);
  });

  it('revoking kills the token at once; a second revoke, or someone else’s token, is a 404', async () => {
    const { token, id } = await mint(dev, CONTENT);
    expect((await withToken(token, 'GET', '/projects')).statusCode).toBe(200);

    // Another member cannot revoke it, and cannot tell it exists.
    expect((await otherDev.del(`/account/member-tokens/${id}`)).statusCode).toBe(404);
    expect((await withToken(token, 'GET', '/projects')).statusCode).toBe(200);

    expect((await dev.del(`/account/member-tokens/${id}`)).statusCode).toBe(204);
    const dead = await withToken(token, 'GET', '/projects');
    expect(dead.statusCode).toBe(401);
    expect(dead.json()).toEqual({ error: 'invalid or expired API key' });
    expect((await dev.del(`/account/member-tokens/${id}`)).statusCode).toBe(404);
    expect(((await dev.get('/account/member-tokens')).json() as { items: unknown[] }).items).toEqual([]);
  });

  it(`caps one account at ${MAX_ACTIVE_MEMBER_TOKENS} live tokens, and a revoked one frees a slot`, async () => {
    const repo = new MemberTokenRepository(h.db);
    const expiresAt = new Date(Date.now() + 86_400_000);
    const ids: string[] = [];
    for (let i = 0; i < MAX_ACTIVE_MEMBER_TOKENS; i += 1) {
      ids.push((await repo.create(dev.userId, { name: `t${i}`, capabilities: ['content:read'], expiresAt })).key.id);
    }
    const over = await dev.post('/account/member-tokens', { name: 'one more', expiresInDays: 1, currentPassword: PASSWORD, capabilities: ['content:read'] });
    expect(over.statusCode).toBe(403);
    expect((over.json() as { error: string }).error).toMatch(/already have 25 active member tokens/);

    await repo.revoke(dev.userId, ids[0] as string);
    expect((await dev.post('/account/member-tokens', { name: 'one more', expiresInDays: 1, currentPassword: PASSWORD, capabilities: ['content:read'] })).statusCode).toBe(201);
  });
});

describe('member tokens — reaching projects', () => {
  it('reaches EVERY project its owner can, with no per-project key', async () => {
    const a = await dev.createProject('A', 'a', { localHosting: false });
    const b = await dev.createProject('B', 'b', { localHosting: false });
    const { token } = await mint(dev, CONTENT);
    for (const id of [a, b]) {
      expect((await withToken(token, 'PUT', `/projects/${id}/content/page/home`, PAGE)).statusCode).toBe(200);
      expect((await withToken(token, 'GET', `/projects/${id}/content/page`)).statusCode).toBe(200);
    }
  });

  it('★ access follows the member’s CURRENT membership — granted and withdrawn without touching the token', async () => {
    const theirs = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    const { token } = await mint(dev, CONTENT);
    const read = () => withToken(token, 'GET', `/projects/${theirs}/content/page`);

    // Not a member: the project does not exist as far as the token can tell (404, never 403).
    const before = await read();
    expect(before.statusCode).toBe(404);
    expect(before.json()).toEqual({ error: 'project not found' });

    await addProjectMember(h.db, dev.userId, theirs, 'member');
    expect((await read()).statusCode).toBe(200);
    // …at the role held THERE: a `member` is not an owner, whatever the token was minted with.
    const rename = await mint(dev, [...CONTENT, 'projects:rename']);
    const denied = await withToken(rename.token, 'PATCH', `/projects/${theirs}`, { name: 'Mine now' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'insufficient role to rename this project' });

    await h.db.delete(projectMembers).where(eq(projectMembers.userId, dev.userId));
    expect((await read()).statusCode).toBe(404);
  });

  it('an instance admin’s token reaches every project, as the admin does', async () => {
    const theirs = await dev.createProject('Dev site', 'dev-site', { localHosting: false });
    const { token } = await mint(admin, CONTENT);
    expect((await withToken(token, 'PUT', `/projects/${theirs}/content/page/home`, PAGE)).statusCode).toBe(200);
  });

  it('capabilities narrow it: a read-only token cannot write or delete', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const { token } = await mint(dev, ['content:read']);
    const write = await withToken(token, 'PUT', `/projects/${projectId}/content/page/home`, PAGE);
    expect(write.statusCode).toBe(403);
    expect(write.json()).toEqual({ error: 'this member token lacks the "content:write" capability' });
    expect((await withToken(token, 'DELETE', `/projects/${projectId}/content/page/home`)).statusCode).toBe(403);
    expect((await withToken(token, 'GET', `/projects/${projectId}/content/page`)).statusCode).toBe(200);
  });

  it('★ a token that lacks the capability cannot map which projects its owner reaches', async () => {
    const mine = await dev.createProject('Mine', 'mine', { localHosting: false });
    const theirs = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    // No content:read. If the project were looked up first, "403 here, 404 there" would tell a
    // reachable id from an unreachable one; checking the capability first gives one answer for all.
    const { token } = await mint(dev, ['projects:create']);
    const answers = await Promise.all(
      [mine, theirs, 'no-such-project'].map(async (id) => {
        const res = await withToken(token, 'GET', `/projects/${id}/content/page`);
        return { status: res.statusCode, body: res.json() as unknown };
      }),
    );
    expect(answers[0]).toEqual({ status: 403, body: { error: 'this member token lacks the "content:read" capability' } });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // …and a refused request leaves no trace of the token on the project.
    await new Promise((r) => setTimeout(r, 50));
    expect(await h.db.select().from(memberTokenProjects)).toHaveLength(0);
  });

  it('refuses a session cookie and a bearer together, an unknown token, and the global library scope', async () => {
    await ensureGlobalProject(h.db);
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const { token } = await mint(admin, CONTENT);

    const both = await dev.inject({ method: 'GET', url: `/projects/${projectId}/content/page`, headers: { authorization: `Bearer ${token}` } });
    expect(both.statusCode).toBe(401);
    const bothOnList = await dev.inject({ method: 'GET', url: '/projects', headers: { authorization: `Bearer ${token}` } });
    expect(bothOnList.statusCode).toBe(401);

    expect((await withToken(`swm_${'0'.repeat(64)}`, 'GET', `/projects/${projectId}/content/page`)).statusCode).toBe(401);
    expect((await withToken(`swm_${'0'.repeat(64)}`, 'GET', '/projects')).statusCode).toBe(401);

    // Even an ADMIN's token: the library is reachable only through its own session-only routes.
    for (const res of [
      await withToken(token, 'GET', `/projects/${GLOBAL_SCOPE_ID}/content/page`),
      await withToken(token, 'GET', `/projects/${GLOBAL_SCOPE_ID}`),
      await withToken(token, 'DELETE', `/projects/${GLOBAL_SCOPE_ID}`),
    ]) {
      expect(res.statusCode).toBe(404);
    }
  });

  it('an expired token stops working, and a soft-deleted project is unreachable', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const repo = new MemberTokenRepository(h.db);
    // Minted two days ago with a one-day life: valid when made, expired now.
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
    const expired = await repo.create(dev.userId, { name: 'old', capabilities: ['content:read'], expiresAt: new Date(Date.now() - 86_400_000) }, twoDaysAgo);
    expect((await withToken(expired.token, 'GET', `/projects/${projectId}/content/page`)).statusCode).toBe(401);

    const { token } = await mint(dev, CONTENT);
    expect((await withToken(token, 'GET', `/projects/${projectId}/content/page`)).statusCode).toBe(200);
    expect((await dev.del(`/projects/${projectId}`)).statusCode).toBe(204);
    expect((await withToken(token, 'GET', `/projects/${projectId}/content/page`)).statusCode).toBe(404);
    expect((await withToken(token, 'GET', `/projects/${projectId}`)).statusCode).toBe(404);
  });

  it('★ losing staff rights ends the token immediately, and re-promotion does not bring it back', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const { token } = await mint(dev, CONTENT);
    const read = () => withToken(token, 'GET', `/projects/${projectId}/content/page`);
    expect((await read()).statusCode).toBe(200);

    // The role alone is enough — nothing has revoked the row yet.
    await setPlatformRole(h.db, dev.userId, null);
    expect((await read()).statusCode).toBe(401);
    const [live] = await h.db.select().from(memberTokens);
    expect(live?.revokedAt).toBeNull();
    await setPlatformRole(h.db, dev.userId, 'developer');
    expect((await read()).statusCode).toBe(200);

    // The admin's "remove from the platform team" action revokes as well, so promoting the same
    // person again later hands back nothing.
    expect((await admin.del(`/admin/users/${dev.userId}`)).statusCode).toBe(204);
    expect((await read()).statusCode).toBe(401);
    await setPlatformRole(h.db, dev.userId, 'developer');
    expect((await read()).statusCode).toBe(401);
    const [revoked] = await h.db.select().from(memberTokens);
    expect(revoked?.revokedAt).toBeInstanceOf(Date);
  });

  const works = async (token: string): Promise<number> => (await withToken(token, 'GET', '/projects')).statusCode;

  it('★ a password change revokes the member’s tokens when they say so — and when they say nothing', async () => {
    const mine = await mint(dev, CONTENT);
    const theirs = await mint(otherDev, CONTENT);
    expect(await works(mine.token)).toBe(200);

    // "Someone may know my password": the tokens go with it.
    const changed = await dev.put('/account/password', { currentPassword: PASSWORD, newPassword: 'A-brand-new-pw-7', revokeMemberTokens: true });
    expect(changed.statusCode).toBe(204);
    expect(await works(mine.token)).toBe(401);
    expect(((await dev.get('/account/member-tokens')).json() as { items: unknown[] }).items).toEqual([]);
    // Nobody else's token is touched.
    expect(await works(theirs.token)).toBe(200);

    // A caller that does not answer the question gets the cautious reading.
    expect((await otherDev.put('/account/password', { currentPassword: PASSWORD, newPassword: 'Another-new-pw-8' })).statusCode).toBe(204);
    expect(await works(theirs.token)).toBe(401);
  });

  it('★ a routine password change keeps the tokens working when the member chooses to keep them', async () => {
    const mine = await mint(dev, CONTENT);
    const changed = await dev.put('/account/password', { currentPassword: PASSWORD, newPassword: 'A-brand-new-pw-7', revokeMemberTokens: false });
    expect(changed.statusCode).toBe(204);
    expect(await works(mine.token)).toBe(200);
    expect(((await dev.get('/account/member-tokens')).json() as { items: unknown[] }).items).toHaveLength(1);
    // The password itself did change: the old one no longer confirms anything.
    const stale = await dev.post('/account/member-tokens', { name: 'x', expiresInDays: 1, capabilities: ['content:read'], currentPassword: PASSWORD });
    expect(stale.statusCode).toBe(403);
    // A wrong current password changes nothing at all — the choice is not a way around it.
    const wrong = await dev.put('/account/password', { currentPassword: 'not-it', newPassword: 'Yet-another-pw-9', revokeMemberTokens: true });
    expect(wrong.statusCode).toBe(403);
    expect(await works(mine.token)).toBe(200);
  });

  it('an admin resetting a password revokes that account’s tokens unless told to keep them, and says how many', async () => {
    const first = await mint(otherDev, CONTENT);
    const second = await mint(otherDev, ['content:read']);
    const kept = await admin.post(`/admin/users/${otherDev.userId}/password`, { revokeMemberTokens: false });
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { revokedMemberTokens: number }).revokedMemberTokens).toBe(0);
    expect(await works(first.token)).toBe(200);

    // No body at all — what an older client sends — is the "this account may be compromised" reading.
    const reset = await admin.post(`/admin/users/${otherDev.userId}/password`);
    expect(reset.statusCode).toBe(200);
    expect((reset.json() as { revokedMemberTokens: number }).revokedMemberTokens).toBe(2);
    expect(await works(first.token)).toBe(401);
    expect(await works(second.token)).toBe(401);
  });

  it('introspects as a member token (no project), while a project key still names its project', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const { token } = await mint(dev, ['content:read', 'projects:create']);
    const self = await withToken(token, 'GET', '/api-key/self');
    expect(self.statusCode).toBe(200);
    const body = self.json() as Record<string, unknown>;
    expect(body.kind).toBe('member');
    expect(body.capabilities).toEqual(['content:read', 'projects:create']);
    expect(body).not.toHaveProperty('projectId');
    expect(typeof body.agentInstructions).toBe('string');

    const key = ((await dev.post(`/projects/${projectId}/api-keys`, { name: 'k', role: 'owner', expiresInDays: 1, capabilities: CONTENT })).json() as { token: string }).token;
    const keySelf = (await withToken(key, 'GET', '/api-key/self')).json() as Record<string, unknown>;
    expect(keySelf.kind).toBe('project');
    expect(keySelf.projectId).toBe(projectId);
  });

  it('drives the MCP endpoint too — see mcp-http.test.ts for the per-call `project` argument', async () => {
    const { token } = await mint(dev, CONTENT);
    const res = await h.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${token}` },
      payload: { jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} },
    });
    expect(res.statusCode).toBe(200);
    const names = (res.json() as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
    expect(names).toContain('list_projects');
  });
});

describe('member tokens — the project list, and creating projects', () => {
  it('lists what its owner can reach (needs content:read); a project key still cannot list', async () => {
    const mine = await dev.createProject('Mine', 'mine', { localHosting: false });
    await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    const { token } = await mint(dev, ['content:read']);
    const list = await withToken(token, 'GET', '/projects');
    expect(list.statusCode).toBe(200);
    expect((list.json() as { projects: Array<{ id: string; role: string }> }).projects).toEqual([
      expect.objectContaining({ id: mine, role: 'owner' }),
    ]);
    const one = await withToken(token, 'GET', `/projects/${mine}`);
    expect((one.json() as { project: { id: string } }).project.id).toBe(mine);

    const blind = await mint(dev, ['projects:create']);
    expect((await withToken(blind.token, 'GET', '/projects')).statusCode).toBe(403);
    expect((await withToken(blind.token, 'GET', `/projects/${mine}`)).statusCode).toBe(403);

    const key = ((await dev.post(`/projects/${mine}/api-keys`, { name: 'k', role: 'owner', expiresInDays: 1, capabilities: CONTENT })).json() as { token: string }).token;
    expect((await withToken(key, 'GET', '/projects')).statusCode).toBe(401);
  });

  it('★ creates a project and manages it at once with the SAME token', async () => {
    const { token, id } = await mint(dev, [...CONTENT, 'projects:create']);
    const made = await withToken(token, 'POST', '/projects', { name: 'Fresh', slug: 'fresh' });
    expect(made.statusCode).toBe(201);
    const project = (made.json() as { project: { id: string; role: string } }).project;
    expect(project.role).toBe('owner');

    expect((await withToken(token, 'PUT', `/projects/${project.id}/content/page/about`, { ...PAGE, id: 'about', path: 'about', title: 'About' })).statusCode).toBe(200);
    // The member can open it in the editor too — it is THEIR project, not the token's.
    expect(((await dev.get('/projects')).json() as { projects: Array<{ id: string }> }).projects.map((p) => p.id)).toContain(project.id);
    // Provenance: which token made it — kept in a ledger that does not depend on the project surviving.
    const [made1] = await h.db.select().from(memberTokenCreations).where(eq(memberTokenCreations.projectId, project.id));
    expect(made1?.tokenId).toBe(id);
    expect(made1?.createdAt).toBeInstanceOf(Date);
    // …and the new project lists the token as connected straight away.
    const [row] = await h.db.select().from(memberTokenProjects).where(eq(memberTokenProjects.projectId, project.id));
    expect(row?.tokenId).toBe(id);
  });

  it('needs projects:create — and a project key still cannot create a project at all', async () => {
    const { token } = await mint(dev, CONTENT);
    const denied = await withToken(token, 'POST', '/projects', { name: 'No', slug: 'no' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'this member token lacks the "projects:create" capability' });

    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const key = ((await dev.post(`/projects/${projectId}/api-keys`, { name: 'k', role: 'owner', expiresInDays: 1, capabilities: CONTENT })).json() as { token: string }).token;
    for (const res of [
      await withToken(key, 'POST', '/projects', { name: 'No', slug: 'no' }),
      await withToken(key, 'POST', `/projects/${projectId}/duplicate`),
      await withToken(key, 'POST', '/projects/import/zip'),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'this operation requires an interactive session' });
    }
  });
});

describe('member tokens — creation is rate-limited as well as capped', () => {
  it('a token asking faster than 30 times a minute is told to slow down; a session keeps its own ceiling', async () => {
    const { token } = await mint(dev, ['projects:create']);
    // Malformed on purpose: the limiter counts requests, so this needs no thirty real projects.
    // A bearer only becomes its own bucket once it has PROVEN to be a live token — before that, a made-up
    // `Authorization` header would buy a fresh bucket per request. So the token's FIRST call is measured against
    // the caller's address, and the thirty after it against the token: the 32nd is the one refused.
    const statuses: number[] = [];
    for (let i = 0; i < 32; i += 1) statuses.push((await withToken(token, 'POST', '/projects', { name: '' })).statusCode);
    expect(statuses.slice(0, 31).every((s) => s === 400)).toBe(true);
    expect(statuses[31]).toBe(429);
    // The member, signed in, is not sharing that bucket.
    expect((await dev.post('/projects', { name: 'By hand', slug: 'by-hand' })).statusCode).toBe(201);
  });
});

describe('member tokens — the daily project cap', () => {
  beforeEach(async () => {
    await h.close();
    h = await makeHarness({ memberTokenDailyProjectCap: 2 });
    dev = await h.signup({ email: 'dev@agency.test' });
    await setPlatformRole(h.db, dev.userId, 'developer');
  });

  it('stops at the cap with a 429, per token — a session and another token are unaffected', async () => {
    const { token } = await mint(dev, ['projects:create']);
    expect((await withToken(token, 'POST', '/projects', { name: 'One', slug: 'one' })).statusCode).toBe(201);
    expect((await withToken(token, 'POST', '/projects', { name: 'Two', slug: 'two' })).statusCode).toBe(201);
    const third = await withToken(token, 'POST', '/projects', { name: 'Three', slug: 'three' });
    expect(third.statusCode).toBe(429);
    expect(third.json()).toEqual({ error: 'this member token has reached its limit of 2 new projects per 24 hours' });

    expect((await dev.post('/projects', { name: 'By hand', slug: 'by-hand' })).statusCode).toBe(201);
    const second = await mint(dev, ['projects:create']);
    expect((await withToken(second.token, 'POST', '/projects', { name: 'Other', slug: 'other' })).statusCode).toBe(201);
  });

  it('★ a token can be minted with a LOWER limit of its own — never a higher one', async () => {
    const tooHigh = await dev.post('/account/member-tokens', {
      name: 'greedy', expiresInDays: 30, currentPassword: PASSWORD, capabilities: ['projects:create'], dailyProjectLimit: 3,
    });
    expect(tooHigh.statusCode).toBe(400);
    expect(tooHigh.json()).toEqual({ error: 'the daily project limit cannot exceed 2, the maximum set for this instance' });
    for (const bad of [0, -1, 1.5, 100_000]) {
      const res = await dev.post('/account/member-tokens', {
        name: 'bad', expiresInDays: 30, currentPassword: PASSWORD, capabilities: ['projects:create'], dailyProjectLimit: bad,
      });
      expect(res.statusCode, `limit ${bad}`).toBe(400);
    }
    expect(await h.db.select().from(memberTokens)).toHaveLength(0);

    const { token, id } = await mint(dev, ['projects:create'], { dailyProjectLimit: 1 });
    const listed = ((await dev.get('/account/member-tokens')).json() as { items: Array<{ id: string; dailyProjectLimit: number | null }> }).items;
    expect(listed.find((t) => t.id === id)?.dailyProjectLimit).toBe(1);
    expect((await withToken(token, 'POST', '/projects', { name: 'One', slug: 'one' })).statusCode).toBe(201);
    const second = await withToken(token, 'POST', '/projects', { name: 'Two', slug: 'two' });
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({ error: 'this member token has reached its limit of 1 new projects per 24 hours' });
  });

  it('a limit on creating projects is not kept on a token that cannot create them', async () => {
    const { id } = await mint(dev, CONTENT, { dailyProjectLimit: 1 });
    const [row] = await h.db.select().from(memberTokens).where(eq(memberTokens.id, id));
    expect(row?.dailyProjectLimit).toBeNull();
  });
});

describe('member tokens — the instance maximum (admin setting)', () => {
  it('★ an admin sets the maximum, and lowering it tightens tokens that already exist', async () => {
    const { token, id } = await mint(dev, ['projects:create'], { dailyProjectLimit: 40 });
    const unlimited = await mint(dev, ['projects:create']);

    // Only an instance admin may change it, and only within range.
    expect((await dev.put('/admin/settings', { memberTokenDailyProjectMax: 1 })).statusCode).toBe(403);
    expect((await admin.put('/admin/settings', { memberTokenDailyProjectMax: 0 })).statusCode).toBe(400);
    expect((await admin.put('/admin/settings', { memberTokenDailyProjectMax: 1001 })).statusCode).toBe(400);
    const saved = await admin.put('/admin/settings', { memberTokenDailyProjectMax: 1 });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as { settings: { memberTokenDailyProjectMax?: number } }).settings.memberTokenDailyProjectMax).toBe(1);

    // The members' own list reports the new maximum…
    const listed = (await dev.get('/account/member-tokens')).json() as { dailyProjectMax: number; items: Array<{ id: string; dailyProjectLimit: number | null }> };
    expect(listed.dailyProjectMax).toBe(1);
    // …the token keeps what it was minted with (40), but the smaller number is what binds it.
    expect(listed.items.find((t) => t.id === id)?.dailyProjectLimit).toBe(40);
    expect((await withToken(token, 'POST', '/projects', { name: 'One', slug: 'one' })).statusCode).toBe(201);
    const second = await withToken(token, 'POST', '/projects', { name: 'Two', slug: 'two' });
    expect(second.statusCode).toBe(429);
    expect(second.json()).toEqual({ error: 'this member token has reached its limit of 1 new projects per 24 hours' });
    // A token minted without a limit follows the maximum the same way.
    expect((await withToken(unlimited.token, 'POST', '/projects', { name: 'Three', slug: 'three' })).statusCode).toBe(201);
    expect((await withToken(unlimited.token, 'POST', '/projects', { name: 'Four', slug: 'four' })).statusCode).toBe(429);
    // …and a new token cannot be minted above it.
    const over = await dev.post('/account/member-tokens', {
      name: 'x', expiresInDays: 30, currentPassword: PASSWORD, capabilities: ['projects:create'], dailyProjectLimit: 2,
    });
    expect(over.statusCode).toBe(400);

    // Clearing the setting returns to the default of 50.
    expect((await admin.put('/admin/settings', { memberTokenDailyProjectMax: null })).statusCode).toBe(200);
    expect(((await dev.get('/account/member-tokens')).json() as { dailyProjectMax: number }).dailyProjectMax).toBe(50);
    expect((await withToken(unlimited.token, 'POST', '/projects', { name: 'Four', slug: 'four' })).statusCode).toBe(201);
  });
});

describe('member tokens — the daily project cap, under load', () => {
  beforeEach(async () => {
    await h.close();
    h = await makeHarness({ memberTokenDailyProjectCap: 2 });
    dev = await h.signup({ email: 'dev@agency.test' });
    await setPlatformRole(h.db, dev.userId, 'developer');
  });

  it('★ holds under concurrency: five simultaneous creations, exactly two get through', async () => {
    const { token } = await mint(dev, ['projects:create']);
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => withToken(token, 'POST', '/projects', { name: `P${n}`, slug: `p${n}` })),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 201, 429, 429, 429]);
    expect(((await dev.get('/projects')).json() as { projects: unknown[] }).projects).toHaveLength(2);
  });

  it('a creation that never happened costs nothing — and frees its place for the next', async () => {
    const { token } = await mint(dev, ['projects:create', 'content:read']);
    // Refused for a bad body, a taken slug, and an empty upload: none of them made a project.
    expect((await withToken(token, 'POST', '/projects', { name: '' })).statusCode).toBe(400);
    expect((await withToken(token, 'POST', '/projects', { name: 'One', slug: 'one' })).statusCode).toBe(201);
    expect((await withToken(token, 'POST', '/projects', { name: 'Dup', slug: 'one' })).statusCode).toBe(409);
    expect((await withToken(token, 'POST', '/projects/import/zip')).statusCode).toBe(400);
    expect((await withToken(token, 'POST', '/projects', { name: 'Two', slug: 'two' })).statusCode).toBe(201);
    expect((await withToken(token, 'POST', '/projects', { name: 'Three', slug: 'three' })).statusCode).toBe(429);
  });

  it('counts a duplicated project against the same cap, and needs content:read on the source', async () => {
    const source = await dev.createProject('Template', 'template', { localHosting: false });
    const noRead = await mint(dev, ['projects:create']);
    const denied = await withToken(noRead.token, 'POST', `/projects/${source}/duplicate`);
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'this member token lacks the "content:read" capability' });

    const { token } = await mint(dev, ['projects:create', 'content:read']);
    const copy = await withToken(token, 'POST', `/projects/${source}/duplicate`);
    expect(copy.statusCode).toBe(201);
    const copyId = (copy.json() as { project: { id: string; name: string } }).project;
    expect(copyId.name).toBe('Template (copy)');
    expect((await withToken(token, 'GET', `/projects/${copyId.id}/content/page`)).statusCode).toBe(200);

    // A source the member cannot reach is a 404, and takes nothing from the cap…
    expect((await withToken(token, 'POST', '/projects/does-not-exist/duplicate')).statusCode).toBe(404);
    // …so the second real copy still fits, and the third is the one refused.
    expect((await withToken(token, 'POST', `/projects/${source}/duplicate`)).statusCode).toBe(201);
    expect((await withToken(token, 'POST', `/projects/${source}/duplicate`)).statusCode).toBe(429);
  });
});

describe('member tokens — renaming and deleting projects (opt-in)', () => {
  it('renames only with projects:rename', async () => {
    const projectId = await dev.createProject('Before', 'before', { localHosting: false });
    const plain = await mint(dev, CONTENT);
    const denied = await withToken(plain.token, 'PATCH', `/projects/${projectId}`, { name: 'After' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'this member token lacks the "projects:rename" capability' });

    const { token } = await mint(dev, ['projects:rename']);
    const ok = await withToken(token, 'PATCH', `/projects/${projectId}`, { name: 'After', slug: 'after' });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { project: { name: string; slug: string } }).project).toMatchObject({ name: 'After', slug: 'after' });
    // Unreachable projects stay invisible.
    const theirs = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    expect((await withToken(token, 'PATCH', `/projects/${theirs}`, { name: 'Taken' })).statusCode).toBe(404);
  });

  it('deletes only with projects:delete — and it is the recoverable soft-delete', async () => {
    const projectId = await dev.createProject('Doomed', 'doomed', { localHosting: false });
    const plain = await mint(dev, [...CONTENT, 'content:delete', 'projects:rename']);
    const denied = await withToken(plain.token, 'DELETE', `/projects/${projectId}`);
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'this member token lacks the "projects:delete" capability' });

    const { token } = await mint(dev, ['projects:delete']);
    expect((await withToken(token, 'DELETE', `/projects/${projectId}`)).statusCode).toBe(204);
    expect((await withToken(token, 'DELETE', `/projects/${projectId}`)).statusCode).toBe(404);
    // Still restorable by an admin: nothing was reaped.
    const deleted = (await admin.get('/admin/deleted-projects')).json() as { projects: Array<{ id: string }> };
    expect(deleted.projects.map((p) => p.id)).toContain(projectId);
  });
});

describe('member tokens — members and invites (opt-in)', () => {
  it('manages a project’s members and invites only with members:manage', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    await addProjectMember(h.db, client.userId, projectId, 'member');
    const pending = (await dev.post(`/projects/${projectId}/invites`, { email: 'pending@customer.test' })).json() as { invite: { id: string } };
    const plain = await mint(dev, CONTENT);
    for (const res of [
      await withToken(plain.token, 'GET', `/projects/${projectId}/members`),
      await withToken(plain.token, 'GET', `/projects/${projectId}/invites`),
      await withToken(plain.token, 'DELETE', `/projects/${projectId}/members/${client.userId}`),
      await withToken(plain.token, 'DELETE', `/invites/${pending.invite.id}`),
      // …and it learns nothing about an invite id either way.
      await withToken(plain.token, 'DELETE', '/invites/whatever'),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'this member token lacks the "members:manage" capability' });
    }

    const { token } = await mint(dev, ['members:manage']);
    const members = await withToken(token, 'GET', `/projects/${projectId}/members`);
    expect(members.statusCode).toBe(200);
    expect((members.json() as { members: Array<{ userId: string }> }).members.map((m) => m.userId)).toContain(client.userId);

    const listed = (await withToken(token, 'GET', `/projects/${projectId}/invites`)).json() as { invites: Array<{ id: string }> };
    expect(listed.invites.map((i) => i.id)).toEqual([pending.invite.id]);
    expect((await withToken(token, 'DELETE', `/invites/${pending.invite.id}`)).statusCode).toBe(204);
    expect((await withToken(token, 'DELETE', '/invites/nope')).statusCode).toBe(404);

    expect((await withToken(token, 'DELETE', `/projects/${projectId}/members/${client.userId}`)).statusCode).toBe(204);
    expect((await client.get(`/projects/${projectId}`)).statusCode).toBe(403);
  });

  it('★ CREATING an invite is its own capability — managing members does not quietly mint a login', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    // An invite becomes a person's own login on the project: not narrowed by the token's capabilities,
    // able to open settings no bearer can, and still there after the token is revoked. So "may remove a
    // member" must not imply it.
    const manage = await mint(dev, [...CONTENT, 'members:manage', 'projects:create', 'projects:delete']);
    const denied = await withToken(manage.token, 'POST', `/projects/${projectId}/invites`, { email: 'me@elsewhere.test' });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: 'this member token lacks the "members:invite" capability' });
    expect(((await dev.get(`/projects/${projectId}/invites`)).json() as { invites: unknown[] }).invites).toEqual([]);

    const { token } = await mint(dev, ['members:invite']);
    const invited = await withToken(token, 'POST', `/projects/${projectId}/invites`, { email: 'new@customer.test' });
    expect(invited.statusCode).toBe(201);
    const made = invited.json() as { invite: { id: string; role: string }; token: string };
    expect(made.invite.role).toBe('member'); // never more than a member, whatever the token's owner is
    expect(typeof made.token).toBe('string');
    // Inviting alone does not let it look at, or undo, what is there.
    expect((await withToken(token, 'GET', `/projects/${projectId}/invites`)).statusCode).toBe(403);
    expect((await withToken(token, 'DELETE', `/invites/${made.invite.id}`)).statusCode).toBe(403);
  });

  it('gives a token the same "not found" for an invite it cannot reach as for one that does not exist', async () => {
    const theirs = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    const hidden = (await otherDev.post(`/projects/${theirs}/invites`, { email: 'x@customer.test' })).json() as { invite: { id: string } };
    const { token } = await mint(dev, ['members:manage']);
    const unreachable = await withToken(token, 'DELETE', `/invites/${hidden.invite.id}`);
    const absent = await withToken(token, 'DELETE', '/invites/no-such-invite');
    expect(unreachable.statusCode).toBe(404);
    expect(unreachable.json()).toEqual(absent.json());
    expect(unreachable.json()).toEqual({ error: 'invite not found' });
    // The invite is untouched.
    expect(((await otherDev.get(`/projects/${theirs}/invites`)).json() as { invites: Array<{ id: string }> }).invites.map((i) => i.id)).toEqual([hidden.invite.id]);
  });

  it('only on projects the member OWNS, and never on one it cannot reach', async () => {
    const theirs = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    const { token } = await mint(dev, ['members:manage', 'members:invite']);
    expect((await withToken(token, 'GET', `/projects/${theirs}/members`)).statusCode).toBe(404);
    await addProjectMember(h.db, dev.userId, theirs, 'member');
    const asMember = await withToken(token, 'POST', `/projects/${theirs}/invites`, { email: 'x@customer.test' });
    expect(asMember.statusCode).toBe(403);
    expect(asMember.json()).toEqual({ error: 'insufficient role for this operation' });
  });

  it('★ approves an invite without its link, with members:invite — creating the account if there is none', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const { token } = await mint(dev, ['members:invite']);
    const invited = (await withToken(token, 'POST', `/projects/${projectId}/invites`, { email: 'new@customer.test' })).json() as { invite: { id: string } };

    const approved = await withToken(token, 'POST', `/projects/${projectId}/invites/${invited.invite.id}/approve`);
    expect(approved.statusCode).toBe(200);
    const result = approved.json() as { email: string; userId: string; created: boolean; password?: string; passwordExpiresAt?: string };
    expect(result).toMatchObject({ email: 'new@customer.test', created: true });
    // A new account: the temporary password comes back to the caller, and it really signs in.
    expect(typeof result.password).toBe('string');
    const login = await h.app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'new@customer.test', password: result.password } });
    expect(login.statusCode).toBe(200);
    // ★ TEMPORARY, because the token's holder has now seen it: the caller is told when it stops
    // working, and the session it opens is held until its owner has chosen their own (the rule itself
    // is temporary-passwords.test.ts). Revoking this token does not make the password it saw go away —
    // this does.
    expect(new Date(result.passwordExpiresAt!).getTime()).toBeGreaterThan(Date.now());
    const theirSession = login.cookies.find((c) => c.name === 'sw_session')!.value;
    const held = await h.app.inject({ method: 'GET', url: '/projects', cookies: { sw_session: theirSession } });
    expect(held.statusCode).toBe(403);
    expect((held.json() as { error: string }).error).toBe('password-change-required');
    // They are a MEMBER of that project — a client, not staff.
    const [membership] = await h.db.select().from(projectMembers).where(eq(projectMembers.userId, result.userId));
    expect(membership).toMatchObject({ projectId, role: 'member' });
    const [account] = await h.db.select().from(users).where(eq(users.id, result.userId));
    expect(account?.platformRole).toBeNull();
    // The link is burned with the approval: the same grant cannot be redeemed twice.
    expect((await withToken(token, 'POST', `/projects/${projectId}/invites/${invited.invite.id}/approve`)).statusCode).toBe(409);

    // An address that ALREADY has an account is simply granted access — no password is issued for it.
    const existing = (await withToken(token, 'POST', `/projects/${projectId}/invites`, { email: 'client@customer.test' })).json() as { invite: { id: string } };
    const granted = (await withToken(token, 'POST', `/projects/${projectId}/invites/${existing.invite.id}/approve`)).json() as Record<string, unknown>;
    expect(granted).toMatchObject({ email: 'client@customer.test', created: false, userId: client.userId });
    expect(granted).not.toHaveProperty('password');
  });

  it('approving needs members:invite, on a project the member owns — managing members is not enough', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    const foreign = await otherDev.createProject('Theirs', 'theirs', { localHosting: false });
    const inviter = await mint(dev, ['members:invite']);
    const manager = await mint(dev, ['members:manage', ...CONTENT]);
    const mine = (await withToken(inviter.token, 'POST', `/projects/${projectId}/invites`, { email: 'a@customer.test' })).json() as { invite: { id: string } };
    const theirs = (await otherDev.post(`/projects/${foreign}/invites`, { email: 'b@customer.test' })).json() as { invite: { id: string } };

    const refused = await withToken(manager.token, 'POST', `/projects/${projectId}/invites/${mine.invite.id}/approve`);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: 'this member token lacks the "members:invite" capability' });
    // A project it cannot reach is a 404, and an invite from ANOTHER project is not reachable by
    // quoting its id under a project the token does own.
    expect((await withToken(inviter.token, 'POST', `/projects/${foreign}/invites/${theirs.invite.id}/approve`)).statusCode).toBe(404);
    expect((await withToken(inviter.token, 'POST', `/projects/${projectId}/invites/${theirs.invite.id}/approve`)).statusCode).toBe(404);
    // A project key still cannot approve at all.
    const key = (await dev.post(`/projects/${projectId}/api-keys`, { name: 'k', role: 'owner', expiresInDays: 1, capabilities: CONTENT })).json() as { token: string };
    expect((await withToken(key.token, 'POST', `/projects/${projectId}/invites/${mine.invite.id}/approve`)).statusCode).toBe(403);
    expect(await h.db.select().from(users).where(eq(users.email, 'a@customer.test'))).toHaveLength(0);
  });

  it('★ never replaces an existing account’s password or touches staff invites — those stay interactive', async () => {
    const projectId = await dev.createProject('Site', 'site', { localHosting: false });
    await addProjectMember(h.db, client.userId, projectId, 'member');
    // An ADMIN's token with everything ticked: still no.
    const { token } = await mint(admin, [...CONTENT, 'members:manage', 'members:invite', 'projects:create', 'projects:delete', 'projects:rename']);
    const staffInvite = (await admin.post('/admin/invites', { email: 'hire@agency.test' })).json() as { invite: { id: string } };

    for (const res of [
      await withToken(token, 'POST', `/projects/${projectId}/members/${client.userId}/password`),
      await withToken(token, 'POST', `/admin/invites/${staffInvite.invite.id}/approve`),
      await withToken(token, 'POST', '/admin/invites', { email: 'mole@agency.test', role: 'admin' }),
      await withToken(token, 'GET', '/admin/invites'),
      await withToken(token, 'GET', '/admin/users'),
      await withToken(token, 'DELETE', `/admin/users/${dev.userId}`),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'this operation requires an interactive session' });
    }
    // A staff invite is simply not there for a token — it cannot revoke one, or learn that it exists.
    expect((await withToken(token, 'DELETE', `/invites/${staffInvite.invite.id}`)).statusCode).toBe(404);
    expect(((await admin.get('/admin/invites')).json() as { invites: Array<{ id: string }> }).invites.map((i) => i.id)).toContain(staffInvite.invite.id);
  });
});

describe('member tokens — visible on the projects they act on', () => {
  /** recordUse is fire-and-forget; give its write a moment to land. */
  async function connections(who: TestClient, projectId: string): Promise<Array<Record<string, unknown>>> {
    // Generous on purpose: this waits on a background write, and a starved CI runner is slow. It
    // returns as soon as the row is there, so the ceiling costs nothing when things are healthy.
    for (let i = 0; i < 500; i += 1) {
      const items = ((await who.get(`/projects/${projectId}/agent-connections`)).json() as { items: Array<Record<string, unknown>> }).items;
      if (items.some((c) => c.kind === 'member')) return items;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('no member-token connection appeared on the project within 5s');
  }

  it('appears in a project’s agent connections once it has acted there — not before, not elsewhere', async () => {
    const used = await otherDev.createProject('Used', 'used', { localHosting: false });
    const untouched = await otherDev.createProject('Untouched', 'untouched', { localHosting: false });
    await addProjectMember(h.db, dev.userId, used, 'member');
    await addProjectMember(h.db, dev.userId, untouched, 'member');
    await addProjectMember(h.db, client.userId, used, 'member');
    const { token, id } = await mint(dev, CONTENT);

    expect(((await otherDev.get(`/projects/${used}/agent-connections`)).json() as { items: unknown[] }).items).toEqual([]);
    expect((await withToken(token, 'GET', `/projects/${used}/content/page`)).statusCode).toBe(200);

    const [row] = await connections(otherDev, used);
    expect(row).toMatchObject({ id: `member:${id}`, kind: 'member', name: 'automation', role: 'member', owner: 'dev@agency.test', capabilities: CONTENT });
    // A client member sees that automation is attached, but not whose staff account it belongs to.
    const [forClient] = await connections(client, used);
    expect(forClient).toMatchObject({ id: `member:${id}`, kind: 'member' });
    expect(forClient).not.toHaveProperty('owner');
    expect(((await otherDev.get(`/projects/${untouched}/agent-connections`)).json() as { items: unknown[] }).items).toEqual([]);
  });

  it('a member that can no longer reach the project is no longer listed as connected to it', async () => {
    const projectId = await otherDev.createProject('Used', 'used', { localHosting: false });
    await addProjectMember(h.db, dev.userId, projectId, 'member');
    const { token } = await mint(dev, CONTENT);
    await withToken(token, 'GET', `/projects/${projectId}/content/page`);
    expect(await connections(otherDev, projectId)).toHaveLength(1);

    await h.db.delete(projectMembers).where(eq(projectMembers.userId, dev.userId));
    expect(((await otherDev.get(`/projects/${projectId}/agent-connections`)).json() as { items: unknown[] }).items).toEqual([]);
  });

  it('★ only its owner or an instance admin can revoke it from there — not the project’s owner', async () => {
    const projectId = await otherDev.createProject('Shared', 'shared', { localHosting: false });
    await addProjectMember(h.db, dev.userId, projectId, 'member');
    const first = await mint(dev, CONTENT);
    const second = await mint(dev, CONTENT);
    for (const t of [first, second]) await withToken(t.token, 'GET', `/projects/${projectId}/content/page`);
    await connections(otherDev, projectId);

    // otherDev owns the project, but the token is a colleague's and reaches other projects too.
    const denied = await otherDev.del(`/projects/${projectId}/agent-connections/member:${first.id}`);
    expect(denied.statusCode).toBe(403);
    expect((await withToken(first.token, 'GET', '/projects')).statusCode).toBe(200);

    // Its owner may (even as a mere member here); so may an admin.
    expect((await dev.del(`/projects/${projectId}/agent-connections/member:${first.id}`)).statusCode).toBe(204);
    expect((await withToken(first.token, 'GET', '/projects')).statusCode).toBe(401);
    expect((await admin.del(`/projects/${projectId}/agent-connections/member:${second.id}`)).statusCode).toBe(204);
    expect((await withToken(second.token, 'GET', '/projects')).statusCode).toBe(401);
    expect((await admin.del(`/projects/${projectId}/agent-connections/member:${second.id}`)).statusCode).toBe(404);
    // A token cannot do any of this itself.
    const third = await mint(dev, CONTENT);
    expect((await withToken(third.token, 'DELETE', `/projects/${projectId}/agent-connections/member:${third.id}`)).statusCode).toBe(403);
    expect((await withToken(third.token, 'GET', `/projects/${projectId}/agent-connections`)).statusCode).toBe(403);
  });
});

describe('member tokens — the instance-wide list (admin)', () => {
  type AdminRow = {
    id: string;
    name: string;
    status: string;
    owner: { userId: string; email: string; role: string | null };
    capabilities: string[];
    dailyProjectLimit: number | null;
    projectsUsed: number;
    projectsCreatedToday: number;
    revokedAt: string | null;
  };
  const listAll = async (): Promise<{ items: AdminRow[]; dailyProjectMax: number }> => {
    const res = await admin.get('/admin/member-tokens');
    expect(res.statusCode).toBe(200);
    return res.json() as { items: AdminRow[]; dailyProjectMax: number };
  };

  it('★ shows every member’s tokens with their owner, what they did, and whether they still work', async () => {
    const devToken = await mint(dev, [...CONTENT, 'projects:create'], { name: 'fleet', dailyProjectLimit: 5 });
    const adminToken = await mint(admin, ['content:read'], { name: 'reporting' });
    const stale = await mint(otherDev, ['content:read'], { name: 'old' });
    await otherDev.del(`/account/member-tokens/${stale.id}`);
    // The dev's token makes a project and so has used one; the admin's has done nothing yet.
    expect((await withToken(devToken.token, 'POST', '/projects', { name: 'Made', slug: 'made' })).statusCode).toBe(201);

    const { items, dailyProjectMax } = await listAll();
    expect(dailyProjectMax).toBe(50);
    expect(items).toHaveLength(3);
    const fleet = items.find((t) => t.id === devToken.id);
    expect(fleet).toMatchObject({
      name: 'fleet',
      status: 'active',
      owner: { userId: dev.userId, email: 'dev@agency.test', role: 'developer' },
      dailyProjectLimit: 5,
      projectsUsed: 1,
      projectsCreatedToday: 1,
    });
    expect(items.find((t) => t.id === adminToken.id)).toMatchObject({ status: 'active', owner: { role: 'admin' }, projectsUsed: 0, projectsCreatedToday: 0 });
    const old = items.find((t) => t.id === stale.id);
    expect(old?.status).toBe('revoked');
    expect(old?.revokedAt).not.toBeNull();
    // Working tokens come first.
    expect(items.map((t) => t.status)).toEqual(['active', 'active', 'revoked']);
    // No secret, no hash.
    const raw = (await admin.get('/admin/member-tokens')).body;
    expect(raw).not.toContain(devToken.token);
    expect(raw).not.toContain('tokenHash');
  });

  it('reports an expired token, and one whose owner is no longer staff, as what they are', async () => {
    const expired = await mint(dev, ['content:read'], { name: 'lapsed' });
    const orphan = await mint(otherDev, ['content:read'], { name: 'orphan' });
    await h.db.update(memberTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(memberTokens.id, expired.id));
    // Staff rights removed behind the routes' back (the demote route would also revoke).
    await setPlatformRole(h.db, otherDev.userId, null);

    const { items } = await listAll();
    expect(items.find((t) => t.id === expired.id)?.status).toBe('expired');
    expect(items.find((t) => t.id === orphan.id)).toMatchObject({ status: 'suspended', owner: { role: null } });
  });

  it('★ an admin revokes anyone’s token; the list and the route are closed to everyone else', async () => {
    const { token, id } = await mint(dev, CONTENT);
    const adminBearer = await mint(admin, [...CONTENT, 'members:manage', 'projects:delete']);

    // A developer, a client, an anonymous caller and ANY bearer — an admin's own token included.
    expect((await dev.get('/admin/member-tokens')).statusCode).toBe(403);
    expect((await client.get('/admin/member-tokens')).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'GET', url: '/admin/member-tokens' })).statusCode).toBe(401);
    expect((await dev.del(`/admin/member-tokens/${id}`)).statusCode).toBe(403);
    for (const res of [
      await withToken(adminBearer.token, 'GET', '/admin/member-tokens'),
      await withToken(adminBearer.token, 'DELETE', `/admin/member-tokens/${id}`),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'this operation requires an interactive session' });
    }
    expect((await withToken(token, 'GET', '/projects')).statusCode).toBe(200);

    expect((await admin.del(`/admin/member-tokens/${id}`)).statusCode).toBe(204);
    expect((await withToken(token, 'GET', '/projects')).statusCode).toBe(401);
    expect((await listAll()).items.find((t) => t.id === id)?.status).toBe('revoked');
    // Already revoked, or never existed: the same answer.
    expect((await admin.del(`/admin/member-tokens/${id}`)).statusCode).toBe(404);
    expect((await admin.del('/admin/member-tokens/nope')).statusCode).toBe(404);
  });
});

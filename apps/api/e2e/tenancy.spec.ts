import { test, expect } from '@playwright/test';
import { ADMIN_EMAIL, ADMIN_PASSWORD } from './helpers.js';

// Flat-tenancy end-to-end coverage (post org-removal): platform admin reach, the project
// invite → member flow, the constrained-write relaxation (members edit freely), per-project
// isolation, and the platform-staff invite being admin-gated. Runs against the deployed DinD
// instance (baseURL); all routes are flat (no org segment).
//
// NOTE: registration is rate-limited per IP (10/min). This spec registers exactly TWO users and is
// meant to be run on its own or spaced from the other suites that also register.

const stamp = Date.now();
// Sourced from helpers so they can never drift from what the deploy script actually seeds.
const ADMIN_PW = ADMIN_PASSWORD;

test('project invite → member edits freely; isolation holds; platform invite is admin-gated', async ({
  playwright,
  baseURL,
}) => {
  const admin = await playwright.request.newContext({ baseURL });
  const client = await playwright.request.newContext({ baseURL });

  // ---- Platform admin signs in (seeded with platform_role='admin') ----
  expect((await admin.post('/auth/login', { data: { email: ADMIN_EMAIL, password: ADMIN_PW } })).status()).toBe(200);
  const me = await (await admin.get('/me')).json();
  expect(me.isInstanceAdmin).toBe(true);
  expect(me.platformRole).toBe('admin');
  // A platform admin reaches every project as owner; the seeded example project (the SiteWright website) is visible.
  expect((me.projects as Array<{ slug: string }>).some((p) => p.slug === 'sitewright')).toBe(true);

  // ---- Admin creates a project (becomes its owner, atomically) ----
  const created = await admin.post('/projects', {
    data: { name: 'Tenancy E2E', slug: `tenancy-e2e-${stamp}` },
  });
  expect(created.status()).toBe(201);
  const projectId = (await created.json()).project.id as string;

  // Seed a page so the member has something to read/extend.
  expect(
    (
      await admin.put(`/projects/${projectId}/content/page/home`, {
        data: { id: 'home', path: '', title: 'Home', root: { id: 'r', type: 'Section' } },
      })
    ).status(),
  ).toBe(200);

  // ---- Admin invites a client to THIS project (project invite → role 'member') ----
  const inv = await admin.post(`/projects/${projectId}/invites`, {
    data: { email: `member-${stamp}@e2e.test` },
  });
  expect(inv.status()).toBe(201);
  const inviteBody = await inv.json();
  expect(inviteBody.invite.role).toBe('member');
  expect(inviteBody.invite.projectId).toBe(projectId);
  const token = inviteBody.token as string;

  // peek surfaces the invite to whoever holds the token. It returns the invited email UNMASKED by
  // design (#465): the landing page shows that address in a disabled field, and the token holder was
  // sent the invite at it, so echoing it back leaks nothing they were not already given.
  const peek = await (await admin.get(`/invites/peek?token=${encodeURIComponent(token)}`)).json();
  expect(peek.invite.role).toBe('member');
  expect(peek.invite.email).toBe(`member-${stamp}@e2e.test`);

  // ---- Client registers (open registration) and accepts ----
  expect(
    (await client.post('/auth/register', { data: { email: `member-${stamp}@e2e.test`, password: 'Pw-secret-1' } })).status(),
  ).toBe(201);
  const accept = await client.post('/invites/accept', { data: { token } });
  expect(accept.status()).toBe(200);
  expect(await accept.json()).toMatchObject({ projectId, role: 'member' });

  // /me surfaces ONLY the invited project, as a member.
  const clientMe = await (await client.get('/me')).json();
  expect(clientMe.platformRole).toBeNull();
  expect((clientMe.projects as Array<{ id: string; role: string }>)).toEqual([
    expect.objectContaining({ id: projectId, role: 'member' }),
  ]);

  // ---- Constrained-write relaxation: a member writes freely (all kinds) ----
  expect(
    (
      await client.put(`/projects/${projectId}/content/page/about`, {
        data: { id: 'about', path: 'about', title: 'About', root: { id: 'r', type: 'Section' } },
      })
    ).status(),
  ).toBe(200);
  // …and may publish the project.
  expect((await client.post(`/projects/${projectId}/publish`, { data: {} })).status()).toBe(200);

  // ---- Isolation: the member cannot reach the admin's other (seeded example) project ----
  const example = (me.projects as Array<{ id: string; slug: string }>).find(
    (p) => p.slug === 'sitewright',
  );
  if (example) {
    expect((await client.get(`/projects/${example.id}/content/page`)).status()).toBe(403);
  }

  // ---- Platform-staff invite is platform-admin-only ----
  // The plain member cannot invite platform staff.
  expect(
    (await client.post('/admin/invites', { data: { email: `dev-${stamp}@e2e.test` } })).status(),
  ).toBe(403);
  // The admin can (grants the 'developer' platform role; no project).
  const platformInvite = await admin.post('/admin/invites', {
    data: { email: `dev-${stamp}@e2e.test`, role: 'developer' },
  });
  expect(platformInvite.status()).toBe(201);
  expect((await platformInvite.json()).invite).toMatchObject({ role: 'developer', projectId: null });

  await admin.dispose();
  await client.dispose();
});

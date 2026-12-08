import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../src/http/app.js';
import { seedInstance } from '../src/seed.js';
import { makeTestDb } from './helpers.js';

/**
 * Exercises the full `GET /projects/:id/pagespeed-audit/:pageId` route against the seeded flagship. When a
 * headless browser is available it runs a real Lighthouse audit and asserts real category scores; in a
 * browserless environment the route degrades to a clean 503 (never an opaque 500). Either way the route
 * body — build → serve → audit → teardown — is covered. Mirrors the preview screenshot test's pattern.
 */

const ADMIN_EMAIL = 'admin@example.test';
const ADMIN_PASSWORD = 'Pw-secret-1';

let app: Awaited<ReturnType<typeof createApp>>;
let base = '';

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'lh-route-'));
  const db = await makeTestDb();
  await seedInstance({ db, adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD, mediaRoot: join(base, 'media') });
  app = await createApp({
    db,
    encryptionKey: Buffer.alloc(32, 7),
    maintenanceSweepMs: 0,
    mediaRoot: join(base, 'media'),
    publishRoot: join(base, 'sites'),
    // The audit routes register only when the preview subsystem is enabled (previewSiteStore); set it.
    previewRoot: join(base, 'preview'),
  });
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  if (base) await rm(base, { recursive: true, force: true }); // the seeded site and its builds: ~40 MB
});

async function adminClient() {
  const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  expect(login.statusCode, login.body).toBe(200);
  const cookie = login.cookies.find((c) => c.name === 'sw_session')?.value;
  if (!cookie) throw new Error('no session cookie');
  const auth = (opts: InjectOptions) => app.inject({ ...opts, cookies: { ...(opts.cookies ?? {}), sw_session: cookie } });
  const list = await auth({ method: 'GET', url: '/projects' });
  const parsed = list.json() as { projects?: Array<{ id: string; slug: string }> } | Array<{ id: string; slug: string }>;
  const projects = Array.isArray(parsed) ? parsed : (parsed.projects ?? []);
  const example = projects.find((p) => p.slug === 'sitewright');
  if (!example) throw new Error('no seeded example project');
  return { auth, projectId: example.id };
}

test('audits a real page — real scores when a browser is present, else a clean 503', async () => {
  const { auth, projectId } = await adminClient();
  const pages = (await auth({ method: 'GET', url: `/projects/${projectId}/content/page` })).json() as {
    items: Array<{ id: string; kind?: string }>;
  };
  const home = pages.items.find((p) => p.kind !== 'link');
  expect(home, 'a rendered page to audit').toBeTruthy();

  const res = await auth({ method: 'GET', url: `/projects/${projectId}/pagespeed-audit/${home!.id}?formFactor=mobile` });
  expect([200, 503], `unexpected ${res.statusCode}: ${res.body}`).toContain(res.statusCode);

  if (res.statusCode === 200) {
    const r = res.json() as {
      formFactor: string;
      scores: Record<string, number | null>;
      findings: unknown[];
      lighthouseVersion: string;
    };
    expect(r.formFactor).toBe('mobile');
    for (const key of ['performance', 'accessibility', 'bestPractices', 'seo']) {
      expect(typeof r.scores[key], `${key} score`).toBe('number');
    }
    expect(Array.isArray(r.findings)).toBe(true);
    expect(typeof r.lighthouseVersion).toBe('string');
    console.info(`pagespeed(example/home, mobile): perf=${r.scores.performance} a11y=${r.scores.accessibility} bp=${r.scores.bestPractices} seo=${r.scores.seo}`);
  } else {
    expect((res.json() as { error: string }).error).toMatch(/browser/i);
  }
}, 240_000);

test('404s an unknown page id', async () => {
  const { auth, projectId } = await adminClient();
  const res = await auth({ method: 'GET', url: `/projects/${projectId}/pagespeed-audit/does-not-exist` });
  expect(res.statusCode).toBe(404);
});

test('with no formFactor, ONE run returns BOTH devices', async () => {
  const { auth, projectId } = await adminClient();
  const pages = (await auth({ method: 'GET', url: `/projects/${projectId}/content/page` })).json() as {
    items: Array<{ id: string; kind?: string }>;
  };
  const home = pages.items.find((p) => p.kind !== 'link')!;

  const res = await auth({ method: 'GET', url: `/projects/${projectId}/pagespeed-audit/${home.id}` });
  expect([200, 503], `unexpected ${res.statusCode}: ${res.body}`).toContain(res.statusCode);
  if (res.statusCode !== 200) return; // browserless environment — covered by the test above

  // The build + ephemeral server are the expensive half and are SHARED; the panel used to pay for
  // them twice because switching device re-ran the whole audit.
  const pair = res.json() as Record<string, { formFactor: string; scores: Record<string, number | null> }>;
  expect(Object.keys(pair).sort()).toEqual(['desktop', 'mobile']);
  expect(pair.mobile!.formFactor).toBe('mobile');
  expect(pair.desktop!.formFactor).toBe('desktop');
  for (const device of ['mobile', 'desktop'] as const) {
    expect(typeof pair[device]!.scores.performance, `${device} performance`).toBe('number');
  }
}, 480_000);

test('an explicit formFactor still returns that ONE result, unwrapped', async () => {
  const { auth, projectId } = await adminClient();
  const pages = (await auth({ method: 'GET', url: `/projects/${projectId}/content/page` })).json() as {
    items: Array<{ id: string; kind?: string }>;
  };
  const home = pages.items.find((p) => p.kind !== 'link')!;

  const res = await auth({ method: 'GET', url: `/projects/${projectId}/pagespeed-audit/${home.id}?formFactor=desktop` });
  if (res.statusCode !== 200) return;
  const r = res.json() as { formFactor?: string; mobile?: unknown; desktop?: unknown };
  // Unwrapped — an existing caller asking for one device keeps the shape it had.
  expect(r.formFactor).toBe('desktop');
  expect(r.mobile).toBeUndefined();
  expect(r.desktop).toBeUndefined();
}, 240_000);

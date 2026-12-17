import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import { ContentRepository } from '../src/repo/content.js';
import { deployState, isBehind } from '../src/publish/deploy-state.js';

/**
 * What `GET /projects/:id/publish` says about a project whose site is served somewhere else (SFTP, git): the answer
 * has to follow the deploys to its targets, not the build this server keeps for Local Hosting. The upload is faked;
 * the build and the bookkeeping are real.
 */
const upload = vi.hoisted(() => ({ meanwhile: undefined as undefined | (() => Promise<void>) }));
vi.mock('../src/publish/adapters.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/publish/adapters.js')>()),
  deploySite: vi.fn(async () => {
    await upload.meanwhile?.();
    return { protocol: 'sftp', files: 1, uploaded: 1, skipped: 0, removed: 0, strategy: 'full', bytes: 1 };
  }),
}));

interface Status {
  status: 'published' | 'unpublished';
  release: { publishedAt: string } | null;
  dirty: boolean;
  reason?: string;
  targets: Array<{ id: string; name: string; protocol: string; lastDeployedAt: string | null; upToDate: boolean }>;
}

let h: Harness;
let owner: TestClient;
let projectId: string;
let publishRoot: string;

const status = async (): Promise<Status> => (await owner.get(`/projects/${projectId}/publish`)).json() as Status;
const save = async (title: string) => {
  // Saved times have milliseconds: a save must not share one with the deploy before it.
  await new Promise((r) => setTimeout(r, 5));
  const res = await owner.project(projectId).putContent('page', 'home', { id: 'home', path: '', title, root: { id: 'r', type: 'Section' }, source: '<h1>Hi</h1>' });
  expect(res.statusCode, res.body).toBeLessThan(400);
  await new Promise((r) => setTimeout(r, 5));
};
const addTarget = async (name: string): Promise<string> => {
  const res = await owner.post(`/projects/${projectId}/deploy-targets`, { name, protocol: 'sftp', host: 'allowed.example.com', user: 'deployer', password: 'pw', remoteDir: '/var/www' });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { target: { id: string } }).target.id;
};
const deploy = async (id: string) => expect((await owner.post(`/projects/${projectId}/deploy-targets/${id}/deploy`, {})).statusCode).toBe(200);
/** A new project is hosted here already; most tests are about one that is not. */
const removeLocal = async () => {
  const { items } = (await owner.get(`/projects/${projectId}/deploy-targets`)).json() as { items: Array<{ id: string; protocol: string }> };
  const local = items.find((t) => t.protocol === 'local')!;
  expect((await owner.del(`/projects/${projectId}/deploy-targets/${local.id}`)).statusCode).toBeLessThan(300);
};

beforeEach(async () => {
  upload.meanwhile = undefined;
  publishRoot = await mkdtemp(join(tmpdir(), 'sw-publish-status-'));
  h = await makeHarness({ encryptionKey: Buffer.alloc(32, 7), publicUrl: 'https://sw.test', publishRoot, deployAllowedHosts: ['allowed.example.com'] });
  owner = await h.signup({ admin: true });
  projectId = await owner.createProject('Site', 'site');
  await save('Home');
});
afterEach(async () => {
  await h.close?.();
  await rm(publishRoot, { recursive: true, force: true });
});

describe('the publish status of a site served elsewhere', () => {
  it('★ is up to date right after a deploy, and behind again after a save', async () => {
    await removeLocal();
    const id = await addTarget('Webspace');
    const before = await status();
    expect(before).toMatchObject({ status: 'unpublished', dirty: true, targets: [{ id, name: 'Webspace', protocol: 'sftp', lastDeployedAt: null, upToDate: false }] });
    expect(before.reason).toContain('Deploy it');

    await deploy(id);
    const after = await status();
    expect(after).toMatchObject({ status: 'published', dirty: false, release: null, targets: [{ id, upToDate: true }] });
    expect(Date.parse(after.targets[0]!.lastDeployedAt!)).toBeGreaterThan(0);
    expect(after.reason).toBeUndefined();

    await save('Home, changed');
    expect(await status()).toMatchObject({ status: 'published', dirty: true, targets: [{ upToDate: false }] });
  });

  it('★ an old build on this server does not make it look out of date', async () => {
    // As on a site that was hosted here once: the build record stays after Local Hosting is removed.
    expect((await owner.post(`/projects/${projectId}/publish`, {})).statusCode).toBe(200);
    await removeLocal();
    const id = await addTarget('Webspace');
    expect(await status(), 'a build nobody serves is not a live site').toMatchObject({ status: 'unpublished', dirty: true });
    await save('Newer than the build');
    await deploy(id);
    const s = await status();
    expect(Date.parse(s.targets[0]!.lastDeployedAt!)).toBeGreaterThan(Date.parse(s.release!.publishedAt));
    expect(s).toMatchObject({ status: 'published', dirty: false });
  });

  it('★ a page saved while the upload runs still waits: the deploy does not have it', async () => {
    await removeLocal();
    const id = await addTarget('Webspace');
    upload.meanwhile = () => save('Saved during the upload');
    await deploy(id);
    expect(await status()).toMatchObject({ status: 'published', dirty: true, targets: [{ upToDate: false }] });
    upload.meanwhile = undefined;
    await deploy(id);
    expect(await status()).toMatchObject({ dirty: false, targets: [{ upToDate: true }] });
  });

  it('★ a page saved just after the build has read the pages still waits', async () => {
    const list = ContentRepository.prototype.list;
    let saved = false;
    const spy = vi.spyOn(ContentRepository.prototype, 'list').mockImplementation(async function (this: ContentRepository, ...args: Parameters<typeof list>) {
      // The snippets are read after the pages.
      if (args[1] === 'snippet' && !saved) {
        saved = true;
        await save('Saved during the build');
      }
      return list.apply(this, args);
    } as typeof list);
    const answer = (await owner.post(`/projects/${projectId}/publish`, {})).json() as Status;
    spy.mockRestore();
    expect(saved).toBe(true);
    expect(answer).toMatchObject({ status: 'published', dirty: true, targets: [{ protocol: 'local', upToDate: false }] });
  });

  it('says which of several targets waits', async () => {
    const remote = await addTarget('Webspace');
    const published = (await owner.post(`/projects/${projectId}/publish`, {})).json() as Status;
    expect(published, 'the webspace has not got it yet').toMatchObject({ status: 'published', dirty: true });
    const s = await status();
    expect(s.dirty).toBe(true);
    expect(s.targets.map((t) => [t.protocol, t.upToDate])).toEqual(expect.arrayContaining([['local', true], ['sftp', false]]));

    await deploy(remote);
    expect(await status()).toMatchObject({ status: 'published', dirty: false });
  });

  it('shows no address, account or folder of a target', async () => {
    await addTarget('Webspace');
    const body = (await owner.get(`/projects/${projectId}/publish`)).body;
    expect(body).toContain('Webspace');
    for (const secret of ['allowed.example.com', 'deployer', '/var/www', 'password']) expect(body).not.toContain(secret);
  });
});

describe('the rule itself', () => {
  const noon = new Date('2026-12-17T12:00:00.000Z');
  const local = { id: 'l', name: 'Local Hosting', protocol: 'local' as const };

  it('a target is behind when it was deployed before the last save, or never', () => {
    expect(isBehind('2026-12-17T11:59:59.999Z', noon)).toBe(true);
    expect(isBehind('2026-12-17T12:00:00.000Z', noon)).toBe(false);
    expect(isBehind(null, noon)).toBe(true);
    expect(isBehind(null, null), 'nothing to deploy').toBe(false);
  });

  it('without a target it follows the build, so a first build clears the hint', () => {
    expect(deployState([], null, noon)).toEqual({ published: false, dirty: true, targets: [] });
    expect(deployState([], { publishedAt: noon.toISOString() }, noon)).toEqual({ published: false, dirty: false, targets: [] });
  });

  it('a site hosted here stays published while its target waits for a new set-up', () => {
    // Switching minified HTML on forgets when the target was deployed, but the site is still being served.
    const s = deployState([local], { publishedAt: noon.toISOString() }, noon);
    expect(s).toMatchObject({ published: true, dirty: true });
  });
});

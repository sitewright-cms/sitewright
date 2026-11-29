import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { Transform } from 'node:stream';
import { deployGit, type GitDeployProgress } from '../src/publish/git-deploy.js';
import { deployGitSsh, pushProgressReader } from '../src/publish/git-ssh-deploy.js';
import { pushHttpClient } from '../src/publish/git-push-http.js';

/**
 * A git deploy reports what it is doing while it does it: staging (files of total), packing, the upload (bytes of
 * total over HTTPS), and the remote's answer. The HTTPS deployer is pushed END TO END here to a real `git http-backend`
 * behind a local HTTP server, which is also the only test that drives isomorphic-git's push through our own client.
 */

const dirs: string[] = [];
const servers: Server[] = [];
const mkTmp = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections(); // a held push keeps its connection open, which close() would wait on forever
      return new Promise((r) => s.close(r));
    }),
  );
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

/** A built site: a few pages and one incompressible file (1.5 MB by default), so the pack goes out in many chunks. */
async function builtSite(videoBytes = 1_500_000): Promise<string> {
  const site = await mkTmp('sw-built-');
  await mkdir(join(site, '_assets'));
  await mkdir(join(site, 'docs'));
  await writeFile(join(site, 'index.html'), '<h1>Home</h1>');
  await writeFile(join(site, 'docs', 'index.html'), '<h1>Docs</h1>');
  await writeFile(join(site, '_assets', 'site.css'), 'body{margin:0}');
  await writeFile(join(site, '_assets', 'hero.mp4'), randomBytes(videoBytes));
  return site;
}

/** A bare repo the deploy can push to. */
async function bareRepo(): Promise<{ root: string; path: string }> {
  const root = await mkTmp('sw-remote-');
  execFileSync('git', ['init', '-q', '--bare', join(root, 'site.git')]);
  return { root, path: join(root, 'site.git') };
}

/** A stream that passes data on at `rate` bytes per second, as a slow uplink delivers it. */
const throttled = (rate: number): Transform =>
  new Transform({
    transform(chunk: Buffer, _enc, done) {
      setTimeout(() => done(null, chunk), (chunk.length / rate) * 1000);
    },
  });

/** Runs one request through `git http-backend` (CGI): the request body in (read at `rate`, if given), the CGI headers
 *  and body back out. */
function cgi(root: string, req: IncomingMessage, res: ServerResponse, rate?: number): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const child = spawn('git', ['http-backend'], {
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: '1',
      REMOTE_USER: 'deployer', // http-backend accepts a push only from an authenticated user
      REQUEST_METHOD: req.method ?? 'GET',
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: req.headers['content-type'] ?? '',
      CONTENT_LENGTH: req.headers['content-length'] ?? '',
    },
  });
  (rate && req.method === 'POST' ? req.pipe(throttled(rate)) : req).pipe(child.stdin);
  let head = Buffer.alloc(0);
  let headDone = false;
  child.stdout.on('data', (chunk: Buffer) => {
    if (headDone) return void res.write(chunk);
    head = Buffer.concat([head, chunk]);
    const crlf = head.indexOf('\r\n\r\n');
    const lf = head.indexOf('\n\n');
    const end = crlf !== -1 ? crlf : lf;
    if (end === -1) return;
    headDone = true;
    for (const line of head.subarray(0, end).toString().split(/\r?\n/)) {
      const colon = line.indexOf(':');
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (name.toLowerCase() === 'status') res.statusCode = parseInt(value, 10);
      else res.setHeader(name, value);
    }
    res.write(head.subarray(end + (crlf !== -1 ? 4 : 2)));
  });
  child.stdout.on('end', () => res.end());
}

/**
 * A local git HTTP server that, like GitHub, asks for credentials (a 401 challenge) before it serves anything: git
 * clients send them only when challenged. `hold: 'answer'` takes the push's POST in full and then never answers it;
 * `hold: 'read'` never even reads it. (Only the first can see the client hang up: a socket left paused with data
 * unread never notices.)
 */
async function gitHttpServer(root: string, opts: { hold?: 'answer' | 'read'; rate?: number } = {}) {
  const seen = { auth: [] as string[], held: false, heldClosed: false };
  const control = { refuse: false };
  const server = createServer((req, res) => {
    const auth = req.headers.authorization;
    if (!auth) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="git"' }).end();
      return;
    }
    seen.auth.push(auth);
    if (control.refuse && req.method === 'POST') {
      res.writeHead(413, { 'content-type': 'text/plain' }).end('push too large');
      return;
    }
    if (opts.hold && req.method === 'POST') {
      seen.held = true;
      req.socket.on('close', () => (seen.heldClosed = true));
      if (opts.hold === 'answer') req.resume();
      else req.pause();
      return;
    }
    cgi(root, req, res, opts.rate);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/site.git`,
    seen,
    set refuse(v: boolean) {
      control.refuse = v;
    },
  };
}

describe('git deploy over HTTPS: progress', () => {
  it('reports staging, packing, every stretch of the upload and the remote answer, then pushes the site', async () => {
    const site = await builtSite();
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root);
    const events: GitDeployProgress[] = [];

    const result = await deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 'tok-123' }, (p) => events.push(p));

    expect(result).toMatchObject({ protocol: 'git', branch: 'gh-pages' });
    expect(result.bytes).toBeGreaterThan(1_500_000);
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    const tree = execFileSync('git', ['--git-dir', remote.path, 'ls-tree', '-r', '--name-only', 'gh-pages'], { encoding: 'utf8' });
    expect(tree.trim().split('\n').sort()).toEqual(['.nojekyll', '_assets/hero.mp4', '_assets/site.css', 'docs/index.html', 'index.html']);
    // The token is the basic-auth username, as GitHub accepts it.
    expect(server.seen.auth).toContain(`Basic ${Buffer.from('tok-123:').toString('base64')}`);

    // The phases, in order (repeats collapsed), and packing once: the 401 challenge before the advertisement is not one.
    expect(events.filter((e) => e.phase === 'packing')).toHaveLength(1);
    const phases = events.map((e) => e.phase).filter((p, i, all) => p !== all[i - 1]);
    expect(phases).toEqual(['preparing', 'committing', 'packing', 'uploading', 'confirming']);
    // Staging counts the files, .nojekyll included, up to all of them.
    const staged = events.filter((e) => e.phase === 'preparing' && e.total !== undefined);
    expect(staged[0]).toEqual({ phase: 'preparing', index: 0, total: 5 });
    expect(staged.at(-1)).toEqual({ phase: 'preparing', index: 5, total: 5 });
    expect(events.find((e) => e.phase === 'packing')).toEqual({ phase: 'packing', total: 5 });
    // The upload climbs from 0 to its total, which is the whole pack. (On loopback it takes less than one report
    // interval, so only its first and last byte are reported here; the next suite shows the stretches between.)
    const upload = events.filter((e) => e.phase === 'uploading');
    expect(upload[0]?.bytes).toBe(0);
    const sent = upload.map((e) => e.bytes ?? -1);
    expect(sent).toEqual([...sent].sort((a, b) => a - b));
    expect(upload.at(-1)?.bytes).toBe(upload.at(-1)?.bytesTotal);
    expect(upload.at(-1)?.bytesTotal).toBe(result.bytes);
    expect(events.at(-1)).toMatchObject({ phase: 'confirming', bytes: result.bytes });
  });

  it('measures the speed from the network, not from what the send buffer takes at once', async () => {
    // ★ The first few MB go into the system's buffers instantly: counted from the first byte, a push looked many times
    // faster than the link (904 MB/s against a server reading 600 KB/s). The server here reads 4 MB/s.
    const rate = 4 * 1024 * 1024;
    const site = await builtSite(24 * 1024 * 1024);
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root, { rate });
    const events: GitDeployProgress[] = [];

    const result = await deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 't' }, (p) => events.push(p));

    const measured = events.map((e) => e.bytesPerSec).filter((r): r is number => r !== undefined);
    expect(measured.length).toBeGreaterThan(0);
    // Never faster than the link (with room for the server's own buffering at the edges of the window).
    expect(Math.max(...measured)).toBeLessThan(rate * 1.5);
    // The push's time runs to the answer, so its overall speed is the link's too, not the buffer's.
    expect((result.bytes! / result.elapsedMs!) * 1000).toBeLessThan(rate * 1.5);
  }, 30_000);

  it('gives up on an upload that stops moving', async () => {
    // 24 MB is more than the connection buffers, so the upload stalls once the server stops reading. Packing it is
    // local work, which no stall timer counts, however slow the machine.
    const site = await builtSite(24 * 1024 * 1024);
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root, { hold: 'read' });
    const events: GitDeployProgress[] = [];

    await expect(
      deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 't' }, (p) => events.push(p), { stallMs: 2000 }),
    ).rejects.toThrow(/timed out: nothing was sent or received for 2 s/);
    expect(server.seen.held).toBe(true);
    const sent = events.filter((e) => e.phase === 'uploading').at(-1);
    expect(sent?.bytes).toBeLessThan(sent?.bytesTotal ?? 0);
    expect(events.some((e) => e.phase === 'confirming')).toBe(false);
  });

  it('gives up when the remote never answers a push it received, and drops the connection', async () => {
    const site = await builtSite();
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root, { hold: 'answer' });

    await expect(
      deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 't' }, undefined, { answerMs: 500 }),
    ).rejects.toThrow(/timed out: the remote did not answer within 500 ms/);
    // The give-up aborts the request rather than leaving it to run on detached.
    expect(server.seen.held).toBe(true);
    await expect.poll(() => server.seen.heldClosed, { timeout: 5000 }).toBe(true);
  });

  it('gives up on a push that takes too long in all', async () => {
    const site = await builtSite();
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root, { hold: 'answer' });
    await expect(
      deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 't' }, undefined, { stallMs: 60_000, maxMs: 300 }),
    ).rejects.toThrow(/timed out after 300 ms/);
  });

  it('fails with the remote’s own answer when it refuses the push', async () => {
    const site = await builtSite();
    const remote = await bareRepo();
    const server = await gitHttpServer(remote.root);
    server.refuse = true; // as a host does for a push over its size limit
    await expect(deployGit(site, { repoUrl: server.url, branch: 'gh-pages', token: 't' })).rejects.toThrow(/413/);
  });
});

describe('pushHttpClient', () => {
  it('counts the pack as the connection takes it, not as it is queued', async () => {
    // ★ The stock client queues the whole body at once, so a counter would read 100% before a byte had left. Here the
    // server does not read for a while: the count must stop short of the total until it does.
    const total = 24 * 1024 * 1024;
    const reported: number[] = [];
    let received = 0;
    const server = createServer((req, res) => {
      req.pause();
      setTimeout(() => {
        req.on('data', (c: Buffer) => (received += c.length));
        req.on('end', () => res.end('ok'));
        req.resume();
      }, 400);
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    let uploaded = false;
    const client = pushHttpClient({
      signal: new AbortController().signal,
      onAdvertised: () => {},
      onSent: (sent) => reported.push(sent),
      onUploaded: () => (uploaded = true),
    });

    const pending = client.request({
      url: `http://127.0.0.1:${port}/site.git/git-receive-pack`,
      method: 'POST',
      headers: {},
      body: [new Uint8Array(1024), new Uint8Array(total - 1024)] as unknown as AsyncIterableIterator<Uint8Array>,
    });
    await new Promise((r) => setTimeout(r, 200));
    // While the server is not reading, the count has stalled short of the total.
    expect(reported.at(-1)).toBeLessThan(total);
    const res = await pending;
    expect(res.statusCode).toBe(200);
    expect(received).toBe(total);
    expect(uploaded).toBe(true);
    expect(reported.at(-1)).toBe(total);
    expect(reported.length).toBeGreaterThan(100);
  });
});

describe('git deploy over SSH: progress', () => {
  it('reads git’s own progress: packing, objects written with their bytes, then the remote answer', async () => {
    const site = await builtSite();
    const remote = await bareRepo();
    const events: GitDeployProgress[] = [];
    // A local path needs no ssh, so the key is never used; git still prints its push progress.
    const result = await deployGitSsh(site, { repoUrl: remote.path, branch: 'gh-pages', privateKey: 'unused' }, (p) => events.push(p));

    const phases = events.map((e) => e.phase).filter((p, i, all) => p !== all[i - 1]);
    expect(phases).toEqual(['preparing', 'committing', 'packing', 'uploading', 'confirming']);
    const last = events.filter((e) => e.phase === 'uploading').at(-1);
    expect(last?.index).toBe(last?.total);
    expect(last?.bytes).toBeGreaterThan(1_400_000);
    expect(result.bytes).toBe(last?.bytes);
  });
});

describe('pushProgressReader', () => {
  it('turns git’s progress lines into packing, uploading and confirming', () => {
    const events: GitDeployProgress[] = [];
    const read = pushProgressReader((p) => events.push(p));
    for (const line of [
      'Enumerating objects: 7, done.',
      'Counting objects: 100% (7/7), done.',
      'Compressing objects:  50% (2/4)',
      'remote: Resolving deltas: 0% (0/1)',
      'Writing objects:  42% (3/7), 1.50 MiB | 3.00 MiB/s',
      'Writing objects: 100% (7/7), 3.50 MiB | 3.10 MiB/s, done.',
      'Total 7 (delta 0), reused 0 (delta 0), pack-reused 0',
    ]) read(line);

    expect(events.map((e) => e.phase)).toEqual(['packing', 'packing', 'uploading', 'uploading', 'confirming']);
    expect(events[0]).toEqual({ phase: 'packing', index: 7, total: 7 });
    expect(events[2]).toMatchObject({ phase: 'uploading', index: 3, total: 7, bytes: 1.5 * 1024 * 1024 });
    expect(events[3]).toMatchObject({ phase: 'uploading', index: 7, total: 7, bytes: 3.5 * 1024 * 1024 });
    expect(events[4]).toMatchObject({ phase: 'confirming', bytes: 3.5 * 1024 * 1024 });
  });

  it('reads a size in bytes', () => {
    const events: GitDeployProgress[] = [];
    pushProgressReader((p) => events.push(p))('Writing objects: 100% (3/3), 380 bytes | 380.00 KiB/s, done.');
    expect(events[0]).toMatchObject({ phase: 'uploading', bytes: 380 });
  });
});

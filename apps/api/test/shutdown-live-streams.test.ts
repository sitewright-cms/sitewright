import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq, like } from 'drizzle-orm';
import type { Database } from '../src/db/client.js';
import { aiUsage, apiKeys } from '../src/db/schema.js';
import { makeTestDb } from './helpers.js';
import { createApp } from '../src/http/app.js';
import { createShutdownNotice } from '../src/http/shutdown-notice.js';
import { STOPPED_FOR_RESTART } from '../src/http/ai-agent-routes.js';
import { registerAccount } from '../src/repo/accounts.js';
import type { AgentProvider, AgentStreamEvent, AgentTurnRequest } from '../src/ai/agent-provider.js';

describe('createShutdownNotice', () => {
  it('runs each callback once when close() begins, skips removed ones, and survives one that throws', async () => {
    const app = Fastify();
    const notice = createShutdownNotice(app);
    const ran: string[] = [];
    notice.onShutdown(() => ran.push('a'));
    notice.onShutdown(() => {
      throw new Error('boom');
    });
    const remove = notice.onShutdown(() => ran.push('removed'));
    notice.onShutdown(() => ran.push('b'));
    remove();
    await app.ready();
    expect(notice.shuttingDown).toBe(false);
    await app.close();
    expect(notice.shuttingDown).toBe(true);
    expect(ran).toEqual(['a', 'b']);
  });

  it('runs a callback registered after shutdown began on the next microtask, never synchronously, unless removed first', async () => {
    const app = Fastify();
    const notice = createShutdownNotice(app);
    await app.ready();
    await app.close();
    const ran: string[] = [];
    notice.onShutdown(() => ran.push('late'));
    const cancel = notice.onShutdown(() => ran.push('cancelled'));
    expect(ran).toEqual([]); // the caller may still be assigning the remover
    cancel();
    await Promise.resolve();
    expect(ran).toEqual(['late']);
  });
});

/** A provider whose turn runs until it is aborted, as a long model call does (it has reported usage by then). */
function untilAborted(onRunning: () => void): AgentProvider {
  return {
    model: 'test-model',
    async *runTurn(req: AgentTurnRequest): AsyncIterable<AgentStreamEvent> {
      yield { type: 'text_delta', text: 'Working on it' };
      yield { type: 'usage', usage: { inputTokens: 1200, outputTokens: 40 } };
      onRunning();
      await new Promise<never>((_, reject) => {
        const fail = (): void => reject(new Error('This operation was aborted'));
        if (req.signal?.aborted) fail();
        req.signal?.addEventListener('abort', fail, { once: true });
      });
    },
  };
}

describe('a graceful shutdown ends the connections that never end by themselves', () => {
  let db: Database;
  let publishRoot: string;
  let app: FastifyInstance;
  let running: () => void = () => {};
  const turnRunning = (): Promise<void> => new Promise((resolve) => (running = resolve));

  beforeEach(async () => {
    publishRoot = await mkdtemp(join(tmpdir(), 'sw-shutdown-'));
    db = await makeTestDb();
    app = await createApp({ db, publishRoot, encryptionKey: randomBytes(32), agentProvider: untilAborted(() => running()) });
    await app.ready();
  });
  afterEach(async () => {
    await app.close(); // a second close is a no-op
    await rm(publishRoot, { recursive: true, force: true });
  });

  async function ownerSession(): Promise<{ cookie: string; projectId: string }> {
    const email = `shutdown-${Date.now()}-${Math.random().toString(36).slice(2)}@e2e.test`;
    await registerAccount(db, email, 'Pw-secret-1', { platformRole: 'developer' });
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'Pw-secret-1' } });
    const cookie = login.cookies.find((c) => c.name === 'sw_session')!.value;
    const proj = await app.inject({ method: 'POST', url: '/projects', cookies: { sw_session: cookie }, payload: { name: 'Site', slug: `shutdown-${Date.now()}` } });
    return { cookie, projectId: (proj.json() as { project: { id: string } }).project.id };
  }

  it('★ an open editor tab (the live change stream) no longer holds close() open, and its stream ends cleanly', async () => {
    const { cookie, projectId } = await ownerSession();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };

    // A real socket, as a browser's EventSource holds one: inject() never touches the server's connections.
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: `/projects/${projectId}/events`, headers: { cookie: `sw_session=${cookie}` } }, resolve);
      req.on('error', reject);
      req.end();
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream');
    let body = '';
    const ended = new Promise<void>((resolve) => res.on('end', () => resolve()));
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (body += chunk));
    await expect.poll(() => body).toContain(': connected');

    const started = Date.now();
    await app.close();
    // Before, close() waited on this stream until the server's 10-second failsafe forced the process out.
    expect(Date.now() - started).toBeLessThan(2000);
    await ended; // the client saw the stream END (EventSource then reconnects), not an error
  });

  it('a stream the client drops frees its place under the per-project cap', async () => {
    const { cookie, projectId } = await ownerSession();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const open = (): Promise<IncomingMessage> =>
      new Promise((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: `/projects/${projectId}/events`, headers: { cookie: `sw_session=${cookie}` } }, resolve);
        req.on('error', reject);
        req.end();
      });
    const streams: IncomingMessage[] = [];
    for (let i = 0; i < 20; i++) streams.push(await open());
    expect(streams.every((s) => s.statusCode === 200)).toBe(true);
    const over = await open();
    expect(over.statusCode).toBe(429);
    over.resume();
    for (const s of streams) s.destroy();
    await expect
      .poll(async () => {
        const again = await open();
        again.destroy();
        return again.statusCode;
      })
      .toBe(200);
  });

  it('★ a running assistant turn is stopped with a restart notice, its token revoked — not cut off by the failsafe', async () => {
    const { cookie, projectId } = await ownerSession();
    const isRunning = turnRunning();
    const turn = app.inject({ method: 'POST', url: `/projects/${projectId}/agent/messages`, cookies: { sw_session: cookie }, payload: { message: 'rebuild the homepage' } });
    await isRunning;
    const minted = await db.select().from(apiKeys).where(like(apiKeys.name, 'agent:%'));
    expect(minted).toHaveLength(1);
    expect(minted[0]!.revokedAt).toBeNull();

    await app.close();
    const res = await turn;
    expect(res.statusCode).toBe(200);
    const frames = res.payload.split('\n\n').filter((f) => f.startsWith('event:'));
    expect(frames.at(-1)).toBe(`event: error\ndata: ${JSON.stringify({ code: 'aborted', message: STOPPED_FOR_RESTART })}`);
    // The abort the restart caused is not reported on top of it as a provider failure, nor is anything else.
    expect(res.payload).not.toContain('This operation was aborted');
    // What the stopped turn used is still metered.
    const metered = await db.select().from(aiUsage);
    expect(metered.map((u) => [u.inputTokens, u.outputTokens])).toEqual([[1200, 40]]);
    const [after] = await db.select().from(apiKeys).where(eq(apiKeys.id, minted[0]!.id));
    expect(after!.revokedAt).not.toBeNull();
  });
});

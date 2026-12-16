import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AGENT_NOTES_MAX } from '@sitewright/schema';
import { makeHarness, type Harness, type TestClient } from './harness.js';

/**
 * A project's notes for agents as content: one entity per project, id `agent_notes`, versioned and copied with
 * the project like its other content, but not part of the SITE, so writing them never asks for a publish.
 */

let h: Harness;
let client: TestClient;
let pid: string;

beforeEach(async () => {
  h = await makeHarness();
  client = await h.signup({ email: 'notes@e2e.test', admin: true });
  pid = await client.createProject('Notes', 'notes');
});
afterEach(() => h.close());

const url = (id = 'agent_notes', project = pid) => `/projects/${project}/content/agent_notes/${id}`;

describe("a project's notes for agents", () => {
  it('a new project has none; the first write creates them, with no id of their own', async () => {
    expect((await client.get(url())).statusCode).toBe(404);
    const put = await client.put(url(), { text: 'Say "guests", never "customers".' });
    expect(put.statusCode, put.body).toBe(200);
    expect((await client.get(url())).json().item).toEqual({ text: 'Say "guests", never "customers".' });
  });

  it('there is only ever one, it has a length limit, and an unknown field is refused', async () => {
    expect((await client.put(url('second'), { text: 'x' })).statusCode).toBe(409);
    expect((await client.put(url(), { text: 'x'.repeat(AGENT_NOTES_MAX) })).statusCode).toBe(200);
    expect((await client.put(url(), { text: 'x'.repeat(AGENT_NOTES_MAX + 1) })).statusCode).toBe(400);
    expect((await client.put(url(), { text: 'x', note: 'y' })).statusCode).toBe(400);
  });

  it('keeps a history, and restoring an earlier version brings it back', async () => {
    await client.put(url(), { text: 'first' });
    await client.put(url(), { text: 'second' });
    const items = (await client.get(`${url()}/revisions`)).json().items as Array<{ id: string }>;
    expect(items).toHaveLength(2);
    const restore = await client.post(`${url()}/revisions/${items[1]!.id}/restore`);
    expect(restore.statusCode, restore.body).toBe(200);
    expect((await client.get(url())).json().item.text).toBe('first');
  });

  it('are not part of the site: writing or deleting them never says there is something to publish', async () => {
    const changedAt = async () => (await client.get(`/projects/${pid}/publish`)).json().latestContentAt as string | null;
    const before = await changedAt();
    expect(before).not.toBeNull();
    await client.put(url(), { text: 'x' });
    expect(await changedAt()).toBe(before);
    expect((await client.del(url())).statusCode).toBeLessThan(300);
    expect((await client.get(url())).statusCode).toBe(404);
    expect(await changedAt()).toBe(before);
  });

  it('an import brings notes to a project without any, and never replaces the ones it has', async () => {
    const importNotes = async (text: string) => {
      const res = await client.post(`/projects/${pid}/import`, { pages: [], agentNotes: { text } });
      expect(res.statusCode, res.body).toBe(200);
      return (await client.get(url())).json().item.text as string;
    };
    expect(await importNotes('From the bundle.')).toBe('From the bundle.');
    expect(await importNotes('From another bundle.')).toBe('From the bundle.');
  });

  it('travels with the project: a copy has the same notes, and a project without any copies without any', async () => {
    const bare = await client.post(`/projects/${pid}/duplicate`, {});
    expect(bare.statusCode, bare.body).toBe(201);
    expect((await client.get(url('agent_notes', bare.json().project.id as string))).statusCode).toBe(404);

    await client.put(url(), { text: 'Prices always include VAT.' });
    const copy = await client.post(`/projects/${pid}/duplicate`, {});
    expect(copy.statusCode, copy.body).toBe(201);
    expect((await client.get(url('agent_notes', copy.json().project.id as string))).json().item.text).toBe('Prices always include VAT.');
  });
});

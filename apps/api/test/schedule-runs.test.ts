import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { projects, scheduleRuns, type ScheduleRunItem } from '../src/db/schema.js';
import { SCHEDULE_LIMITS, ScheduleRunsRepository } from '../src/schedule/runs.js';
import { makeTestDb } from './helpers.js';

const T0 = new Date('2026-12-20T08:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const item = (entityId: string, action: 'publish' | 'unpublish' = 'publish'): ScheduleRunItem => ({
  kind: 'page',
  scope: '',
  entityId,
  label: entityId,
  action,
  at: T0.toISOString(),
});
const target = (id: string, ok: boolean) => ({ id, name: id, protocol: 'sftp', ok, ...(ok ? {} : { error: 'refused' }), at: T0.toISOString() });

let db: Awaited<ReturnType<typeof makeTestDb>>;
let runs: ScheduleRunsRepository;
let projectId: string;

beforeEach(async () => {
  db = await makeTestDb();
  runs = new ScheduleRunsRepository(db);
  projectId = randomUUID();
  await db.insert(projects).values({ id: projectId, name: 'Site', slug: `s-${projectId.slice(0, 8)}`, createdAt: T0 } as typeof projects.$inferInsert);
});

describe('ScheduleRunsRepository', () => {
  it('opens one waiting run per project, and adds to it without repeating an item', async () => {
    const a = await runs.open(projectId, [item('launch')], T0);
    const b = await runs.open(projectId, [item('launch'), item('sale', 'unpublish')], at(1000));
    expect(b).toBe(a);
    const [run] = await runs.forProject(projectId);
    expect(run?.items.map((i) => `${i.entityId}:${i.action}`)).toEqual(['launch:publish', 'sale:unpublish']);
  });

  it('★ never adds to a RUNNING run: its build may already be made, so the new item gets a run of its own', async () => {
    const first = await runs.open(projectId, [item('launch')], T0);
    expect((await runs.claimDue(T0)).map((r) => r.id)).toEqual([first]);
    const second = await runs.open(projectId, [item('sale')], at(1000));
    expect(second).not.toBe(first);
    const listed = await runs.forProject(projectId);
    expect(listed.map((r) => r.state).sort()).toEqual(['pending', 'running']);
  });

  it('new items in a run waiting out a failure: every target again, and due now', async () => {
    const id = await runs.open(projectId, [item('launch')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.notDone(claimed!, [target('local', true), target('sftp', false)], 'sftp: refused', T0, at(5 * 60_000));
    await runs.open(projectId, [item('sale')], at(1000));
    const [run] = await runs.forProject(projectId);
    expect(run).toMatchObject({ id, state: 'pending', targets: [] });
    expect(run?.nextAt.getTime()).toBe(at(1000).getTime());
  });

  it('★ a moment is recorded ONCE, ever: a later pass that still finds it due (its settle failed) deploys nothing new', async () => {
    const first = await runs.open(projectId, [item('launch')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.done(claimed!, [], T0);
    expect(await runs.open(projectId, [item('launch')], at(30_000))).toBeNull();
    expect(await runs.claimDue(at(30_000))).toEqual([]);
    // Another moment of the same page — or the same page at another time — is new.
    const next = await runs.open(projectId, [item('launch'), item('launch', 'unpublish')], at(60_000));
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
    expect((await runs.forProject(projectId))[0]?.items.map((i) => i.action)).toEqual(['unpublish']);
  });

  it('new items in a waiting run start its retries over', async () => {
    await runs.open(projectId, [item('launch')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.notDone(claimed!, [target('sftp', false)], 'refused', T0, at(60_000));
    await runs.open(projectId, [item('sale')], at(1000));
    expect((await runs.forProject(projectId))[0]).toMatchObject({ state: 'pending', attempts: 0 });
  });

  it('★ after a restart, a run left RUNNING is due at once — not when its 30-minute lease runs out', async () => {
    await runs.open(projectId, [item('launch')], T0);
    await runs.claimDue(T0); // running… and then the process is restarted
    expect(await runs.claimDue(at(60_000))).toEqual([]);
    expect(await runs.recoverInterrupted(at(60_000))).toBe(1);
    const again = await runs.claimDue(at(60_000));
    expect(again).toHaveLength(1);
    expect(again[0]?.attempts).toBe(1); // the cut-off attempt did not count
    expect(await runs.recoverInterrupted(at(60_000))).toBe(1); // (it is running again now)
  });

  it('a claim is a lease: not handed out twice, and taken again only once it runs out (the process died)', async () => {
    await runs.open(projectId, [item('launch')], T0);
    expect(await runs.claimDue(T0)).toHaveLength(1);
    expect(await runs.claimDue(at(1000))).toHaveLength(0);
    expect(await runs.claimDue(at(SCHEDULE_LIMITS.leaseMs - 1))).toHaveLength(0);
    const again = await runs.claimDue(at(SCHEDULE_LIMITS.leaseMs));
    expect(again).toHaveLength(1);
    expect(again[0]?.attempts).toBe(2);
  });

  it('a waiting run is not due before its time', async () => {
    await runs.open(projectId, [item('launch')], at(60_000));
    expect(await runs.claimDue(T0)).toHaveLength(0);
    expect(await runs.claimDue(at(60_000))).toHaveLength(1);
  });

  it('postponing (the project was busy) does not count as an attempt', async () => {
    await runs.open(projectId, [item('launch')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.postpone(claimed!, at(30_000));
    const [run] = await runs.forProject(projectId);
    expect(run).toMatchObject({ state: 'pending', attempts: 0 });
    expect(await runs.claimDue(at(29_999))).toHaveLength(0);
    expect(await runs.claimDue(at(30_000))).toHaveLength(1);
  });

  it('failed for good, then retried from the editor: due again with fresh attempts', async () => {
    const id = await runs.open(projectId, [item('launch')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.notDone(claimed!, [target('sftp', false)], 'sftp: refused', T0, null);
    expect((await runs.forProject(projectId))[0]).toMatchObject({ state: 'failed', lastError: 'sftp: refused' });
    expect(await runs.retry(projectId, id!, at(1000))).toBe(true);
    expect((await runs.forProject(projectId))[0]).toMatchObject({ state: 'pending', attempts: 0, finishedAt: null });
    // Only a FAILED run of THIS project can be retried.
    expect(await runs.retry(projectId, id!, at(2000))).toBe(false);
    expect(await runs.retry(randomUUID(), id!, at(2000))).toBe(false);
  });

  it('sweeps finished runs after 90 days, never a waiting one', async () => {
    await runs.open(projectId, [item('old')], T0);
    const [claimed] = await runs.claimDue(T0);
    await runs.done(claimed!, [], T0);
    await runs.open(projectId, [item('waiting')], T0);
    expect(await runs.sweep(at(SCHEDULE_LIMITS.historyMs - 1).getTime())).toBe(0);
    expect(await runs.sweep(at(SCHEDULE_LIMITS.historyMs + 1).getTime())).toBe(1);
    expect((await db.select().from(scheduleRuns)).map((r) => r.state)).toEqual(['pending']);
  });
});

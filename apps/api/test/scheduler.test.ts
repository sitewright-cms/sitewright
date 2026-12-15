import { describe, it, expect, beforeEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { projects, type ScheduleRunTarget } from '../src/db/schema.js';
import type { ScheduledItem } from '../src/repo/content.js';
import { SCHEDULE_LIMITS, ScheduleRunsRepository } from '../src/schedule/runs.js';
import { Scheduler, dueItems, settleNote, type SchedulerDeps } from '../src/schedule/scheduler.js';
import { makeTestDb } from './helpers.js';

const T0 = new Date('2026-12-20T08:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const ok = (id: string): ScheduleRunTarget => ({ id, name: id, protocol: id === 'local' ? 'local' : 'sftp', ok: true, at: T0.toISOString() });
const bad = (id: string): ScheduleRunTarget => ({ id, name: id, protocol: 'sftp', ok: false, error: 'connection refused', at: T0.toISOString() });

let runs: ScheduleRunsRepository;
let projectId: string;
let items: ScheduledItem[];
let settle: ReturnType<typeof vi.fn<SchedulerDeps['settle']>>;
let deploy: ReturnType<typeof vi.fn<SchedulerDeps['deploy']>>;
let warn: ReturnType<typeof vi.fn<(obj: object, msg: string) => void>>;
let scheduler: Scheduler;
/** The scheduler's clock. A tick at `t` moves it there; a fake deploy may move it on (deploys take time). */
let clock: Date;

beforeEach(async () => {
  const db = await makeTestDb();
  runs = new ScheduleRunsRepository(db);
  projectId = randomUUID();
  await db.insert(projects).values({ id: projectId, name: 'Site', slug: `s-${projectId.slice(0, 8)}`, createdAt: T0 } as typeof projects.$inferInsert);
  items = [{ projectId, kind: 'page', scope: '', entityId: 'launch', status: 'draft', publishAt: T0.toISOString(), label: 'Launch' }];
  // Settling removes the moment, as the real one does.
  settle = vi.fn<SchedulerDeps['settle']>(async (item) => {
    items = items.filter((i) => i !== item);
  });
  deploy = vi.fn<SchedulerDeps['deploy']>(async () => [ok('local'), ok('sftp')]);
  warn = vi.fn<(obj: object, msg: string) => void>();
  clock = T0;
  const sched = new Scheduler({ content: { scheduled: async () => items }, runs, settle, deploy, log: { warn, info: vi.fn<(obj: object, msg: string) => void>() }, now: () => clock });
  // Every pass a test runs happens at the time it names.
  scheduler = { tick: (now: Date) => ((clock = now), sched.tick(now)) } as unknown as Scheduler;
});

const latest = async () => (await runs.forProject(projectId))[0];

describe('Scheduler', () => {
  it('a moment still to come does nothing', async () => {
    await scheduler.tick(at(-1));
    expect(await runs.forProject(projectId)).toEqual([]);
    expect(settle).not.toHaveBeenCalled();
    expect(deploy).not.toHaveBeenCalled();
  });

  it('a passed moment: the run is recorded BEFORE the item is settled, then the project is deployed', async () => {
    const order: string[] = [];
    settle.mockImplementation(async (item) => {
      order.push(`settle (runs: ${(await runs.forProject(projectId)).length})`);
      items = items.filter((i) => i !== item);
    });
    await scheduler.tick(T0);
    expect(order).toEqual(['settle (runs: 1)']);
    expect(deploy).toHaveBeenCalledWith(projectId, new Set());
    expect(await latest()).toMatchObject({ state: 'done', targets: [ok('local'), ok('sftp')], items: [{ entityId: 'launch', action: 'publish', label: 'Launch' }] });
    // Settled, so the next pass has nothing to do.
    await scheduler.tick(at(1000));
    expect(deploy).toHaveBeenCalledTimes(1);
  });

  it('★ a target that failed is tried again alone, after 1, 5 and 15 minutes; then the run has failed', async () => {
    deploy.mockResolvedValueOnce([ok('local'), bad('sftp')]);
    await scheduler.tick(T0);
    expect(await latest()).toMatchObject({ state: 'pending', attempts: 1, lastError: 'sftp: connection refused' });
    deploy.mockResolvedValue([bad('sftp')]);
    const waits = SCHEDULE_LIMITS.backoffMs;
    let clock = T0.getTime();
    for (const wait of waits) {
      await scheduler.tick(new Date(clock + wait - 1)); // not yet
      clock += wait;
      await scheduler.tick(new Date(clock));
    }
    // Every retry skipped the target that had succeeded.
    for (const call of deploy.mock.calls.slice(1)) expect(call[1]).toEqual(new Set(['local']));
    expect(deploy).toHaveBeenCalledTimes(1 + waits.length);
    const run = await latest();
    expect(run).toMatchObject({ state: 'failed', attempts: 1 + waits.length });
    expect(run?.targets.map((t) => `${t.id}:${t.ok}`)).toEqual(['local:true', 'sftp:false']);
  });

  it('a failed target that succeeds on a retry finishes the run', async () => {
    deploy.mockResolvedValueOnce([ok('local'), bad('sftp')]).mockResolvedValueOnce([ok('sftp')]);
    await scheduler.tick(T0);
    await scheduler.tick(at(SCHEDULE_LIMITS.backoffMs[0]!));
    expect(await latest()).toMatchObject({ state: 'done', lastError: null });
    expect((await latest())?.targets.map((t) => t.id)).toEqual(['local', 'sftp']);
  });

  it('the wait after a failure counts from when the deploy ENDED, not when the pass began', async () => {
    deploy.mockImplementationOnce(async () => {
      clock = at(10 * 60_000); // a slow upload: ten minutes
      return [bad('sftp')];
    });
    await scheduler.tick(T0);
    expect((await latest())?.nextAt.getTime()).toBe(at(10 * 60_000 + SCHEDULE_LIMITS.backoffMs[0]!).getTime());
  });

  it('a project being published or deployed already: the run waits 30 seconds, and that is no attempt', async () => {
    deploy.mockResolvedValueOnce('busy');
    await scheduler.tick(T0);
    expect(await latest()).toMatchObject({ state: 'pending', attempts: 0 });
    await scheduler.tick(at(SCHEDULE_LIMITS.busyWaitMs - 1));
    expect(deploy).toHaveBeenCalledTimes(1);
    await scheduler.tick(at(SCHEDULE_LIMITS.busyWaitMs));
    expect(deploy).toHaveBeenCalledTimes(2);
    expect(await latest()).toMatchObject({ state: 'done', attempts: 1 });
  });

  it('a deleted project: the run ends, saying nothing was deployed', async () => {
    deploy.mockResolvedValueOnce('gone');
    await scheduler.tick(T0);
    expect(await latest()).toMatchObject({ state: 'done', lastError: 'the project was deleted, so nothing was deployed' });
  });

  it('a project with no deploy target: the moment settles and the run ends with nothing deployed', async () => {
    deploy.mockResolvedValueOnce([]);
    await scheduler.tick(T0);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(await latest()).toMatchObject({ state: 'done', targets: [] });
  });

  it('an item that cannot be settled (saved at the same moment) is logged, the deploy still runs, and it is tried next pass', async () => {
    settle.mockRejectedValueOnce(new Error('version conflict'));
    await scheduler.tick(T0);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'launch', errMsg: 'version conflict' }), 'a scheduled item could not be settled');
    expect(deploy).toHaveBeenCalledTimes(1);
    await scheduler.tick(at(1000));
    expect(settle).toHaveBeenCalledTimes(2);
    // The build already counted the moment: settling late needs no second deploy.
    expect(deploy).toHaveBeenCalledTimes(1);
  });

  it('★★ an item that can NEVER be settled (its template was deleted) is deployed ONCE, and logged once — not every 30 seconds', async () => {
    settle.mockRejectedValue(new Error('template "gone" not found'));
    for (let pass = 0; pass < 10; pass += 1) await scheduler.tick(at(pass * 30_000));
    expect(settle).toHaveBeenCalledTimes(10); // still tried — a fix to the page lets it settle
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(await runs.forProject(projectId)).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => c[1] === 'a scheduled item could not be settled')).toHaveLength(1);
  });

  it('★ a deploy that never answers counts as failed after its deadline, and the scheduler goes on', async () => {
    const hung = new Scheduler({
      content: { scheduled: async () => items },
      runs,
      settle,
      deploy: () => new Promise(() => {}),
      log: { warn, info: vi.fn<(obj: object, msg: string) => void>() },
      now: () => clock,
      deployDeadlineMs: 20,
    });
    await hung.tick(T0);
    expect(await latest()).toMatchObject({ state: 'pending', attempts: 1, lastError: expect.stringMatching(/took longer than/) });
  });

  it('★ while one deploy is still running, a later pass still settles what came due (the next deploy waits its turn)', async () => {
    let release!: () => void;
    deploy.mockImplementationOnce(() => new Promise((r) => (release = () => r([ok('local')]))));
    const first = scheduler.tick(T0);
    await vi.waitFor(() => expect(deploy).toHaveBeenCalledTimes(1));
    items.push({ projectId, kind: 'page', scope: '', entityId: 'sale', status: 'draft', publishAt: at(30_000).toISOString(), label: 'Sale' });
    await scheduler.tick(at(30_000));
    expect(settle).toHaveBeenLastCalledWith(expect.objectContaining({ entityId: 'sale' }), at(30_000).getTime());
    expect(deploy).toHaveBeenCalledTimes(1); // its deploy waits for the running one
    release();
    await first;
    await scheduler.tick(at(31_000));
    expect(deploy).toHaveBeenCalledTimes(2);
  });

  it('one project whose run cannot be recorded does not cost another project its moment', async () => {
    const other = randomUUID();
    const db = (runs as unknown as { db: Awaited<ReturnType<typeof makeTestDb>> }).db;
    await db.insert(projects).values({ id: other, name: 'Other', slug: `o-${other.slice(0, 8)}`, createdAt: T0 } as typeof projects.$inferInsert);
    items.push({ projectId: other, kind: 'page', scope: '', entityId: 'home', publishAt: T0.toISOString(), label: 'Home' });
    const open = runs.open.bind(runs);
    vi.spyOn(runs, 'open').mockImplementation(async (pid, due, now) => {
      if (pid === projectId) throw new Error('database is locked');
      return open(pid, due, now);
    });
    await scheduler.tick(T0);
    expect(deploy.mock.calls.map((c) => c[0])).toEqual([other]);
    // The project whose run was not recorded is not settled either: settling without it could lose the deploy.
    expect(settle.mock.calls.map((c) => c[0].projectId)).toEqual([other]);
  });

  it('a deploy that throws before reaching any target is retried like a failure', async () => {
    deploy.mockRejectedValueOnce(new Error('database is locked'));
    await scheduler.tick(T0);
    expect(await latest()).toMatchObject({ state: 'pending', attempts: 1, lastError: 'database is locked' });
  });

  it('is single-flight: a pass that is still deploying lets the next one go', async () => {
    let release!: () => void;
    deploy.mockImplementationOnce(() => new Promise((r) => (release = () => r([ok('local')]))));
    const first = scheduler.tick(T0);
    await vi.waitFor(() => expect(deploy).toHaveBeenCalledTimes(1));
    await scheduler.tick(at(1000)); // returns at once
    release();
    await first;
    expect(deploy).toHaveBeenCalledTimes(1);
  });

  it('items of several projects due in one pass: one run each', async () => {
    const other = randomUUID();
    const db = (runs as unknown as { db: Awaited<ReturnType<typeof makeTestDb>> }).db;
    await db.insert(projects).values({ id: other, name: 'Other', slug: `o-${other.slice(0, 8)}`, createdAt: T0 } as typeof projects.$inferInsert);
    items.push({ projectId: other, kind: 'entry', scope: 'posts', entityId: 'post_1', publishAt: T0.toISOString(), label: 'post_1' });
    await scheduler.tick(T0);
    expect(deploy.mock.calls.map((c) => c[0]).sort()).toEqual([projectId, other].sort());
  });
});

describe('what a run records, and what a settled item says', () => {
  const base: ScheduledItem = { projectId: 'p', kind: 'page', scope: '', entityId: 'launch', label: 'Launch' };

  it('dueItems: only the moments that have passed', () => {
    const item = { ...base, publishAt: at(0).toISOString(), unpublishAt: at(60_000).toISOString() };
    expect(dueItems(item, T0.getTime()).map((i) => i.action)).toEqual(['publish']);
    expect(dueItems(item, at(60_000).getTime()).map((i) => i.action)).toEqual(['publish', 'unpublish']);
    expect(dueItems(item, at(-1).getTime())).toEqual([]);
  });

  it('settleNote', () => {
    expect(settleNote({ ...base, publishAt: T0.toISOString() }, T0.getTime())).toBe('Went live as scheduled');
    expect(settleNote({ ...base, unpublishAt: T0.toISOString() }, T0.getTime())).toBe('Taken down as scheduled');
    expect(settleNote({ ...base, publishAt: at(-1000).toISOString(), unpublishAt: T0.toISOString() }, T0.getTime())).toBe('Went live and came down as scheduled');
  });
});

describe('Scheduler — element times and the daily rebuild', () => {
  const rebuild = { kind: 'rebuild' as const, scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild' as const, at: T0.toISOString() };
  const element = { projectId: '', at: T0.getTime(), action: 'show' as const, sourceKind: 'page', sourceScope: '', sourceId: 'home', label: 'banner on page “Home”' };

  function make(extra: Partial<SchedulerDeps>) {
    const sched = new Scheduler({ content: { scheduled: async () => items }, runs, settle, deploy, log: { warn, info: vi.fn() }, now: () => clock, ...extra });
    return (now: Date) => ((clock = now), sched.tick(now));
  }

  it('an element time: recorded with the deploy, then removed from the index; a failing read does not hold back pages', async () => {
    const remove = vi.fn(async () => {});
    const onElementsDue = vi.fn();
    const tick = make({ elements: { due: async () => [{ ...element, projectId }], remove }, onElementsDue });
    await tick(T0);
    expect((await latest())?.items.map((i) => `${i.kind}:${i.action}`)).toEqual(['page:publish', 'element:show']);
    expect(remove).toHaveBeenCalledWith([{ ...element, projectId }]);
    // The draft preview's build is forgotten: what it shows changed without the content changing.
    expect(onElementsDue).toHaveBeenCalledWith(projectId);
    const broken = make({ elements: { due: async () => Promise.reject(new Error('index gone')), remove } });
    items = [{ projectId, kind: 'page', scope: '', entityId: 'later', status: 'draft', publishAt: at(1000).toISOString(), label: 'Later' }];
    await broken(at(1000));
    expect((await latest())?.items.map((i) => i.entityId)).toEqual(['later']);
    expect(warn).toHaveBeenCalledWith({ errMsg: 'index gone' }, 'scheduled element times could not be read');
  });

  it('a rebuild that is all there is: asks first, and a blocked one is recorded as done with the reason, once', async () => {
    items = [];
    const blocker = vi.fn(async () => 'Not rebuilt: there are saved changes not deployed yet.');
    const tick = make({ rebuilds: { due: async () => [{ projectId, item: rebuild }] }, rebuildBlocker: blocker });
    await tick(T0);
    await tick(at(30_000));
    // Recorded once, and known to be: later passes neither ask again nor read the run history for it.
    const unrecorded = vi.spyOn(runs, 'unrecorded');
    await tick(at(60_000));
    expect(unrecorded).not.toHaveBeenCalled();
    expect(blocker).toHaveBeenCalledTimes(1);
    expect(deploy).not.toHaveBeenCalled();
    expect(await runs.forProject(projectId)).toMatchObject([{ state: 'done', lastError: 'Not rebuilt: there are saved changes not deployed yet.', items: [rebuild] }]);
  });

  it('a rebuild with a scheduled moment due: not asked — the project is deployed anyway, as saved', async () => {
    const blocker = vi.fn(async () => 'blocked');
    const tick = make({ rebuilds: { due: async () => [{ projectId, item: rebuild }] }, rebuildBlocker: blocker });
    await tick(T0);
    expect(blocker).not.toHaveBeenCalled();
    expect((await latest())?.items.map((i) => i.kind)).toEqual(['page', 'rebuild']);
    expect(deploy).toHaveBeenCalledTimes(1);
  });
});

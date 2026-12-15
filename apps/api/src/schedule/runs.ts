import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { scheduleRuns, type ScheduleRunItem, type ScheduleRunTarget } from '../db/schema.js';

/**
 * THE SCHEDULED DEPLOYS — one row per deploy a scheduled moment asked for (see `scheduleRuns` in db/schema.ts).
 *
 * Same shape as the other outboxes (booking mails, order mails): claim with a lease, attempt, record the outcome,
 * back off. The finished rows are the history the editor's Scheduled list shows, swept after 90 days.
 */

export const SCHEDULE_LIMITS = {
  /**
   * How long an attempt holds its run. Longer than any deploy (a build is cut off at 2 minutes, a feed refresh
   * before it at 3, an upload of a big site over FTP takes minutes), so only a crashed attempt runs out.
   */
  leaseMs: 30 * 60 * 1000,
  /** Waits after a failed attempt: 1, then 5, then 15 minutes. After the last one the run has failed for good. */
  backoffMs: [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000] as readonly number[],
  /** How long a run waits when the project is already being published or deployed. */
  busyWaitMs: 30 * 1000,
  /**
   * How long the scheduler waits for one project's deploy before it counts as failed and the next project gets
   * its turn. Under the lease, so a run is never taken again while this process still waits on it. (The upload
   * itself may go on; it holds the project's deploy lock, so the retry waits for it as "busy".)
   */
  deployDeadlineMs: 25 * 60 * 1000,
  /** Runs one pass starts. A pass deploys them one after another. */
  perPass: 4,
  /** How long finished runs are kept. */
  historyMs: 90 * 24 * 60 * 60 * 1000,
  /** Runs the editor's list shows. */
  listed: 20,
  /** How long a failure mail being sent holds its run (longer than the mail transport's own time-outs). */
  notifyLeaseMs: 5 * 60 * 1000,
} as const;

export interface ScheduleRun {
  id: string;
  projectId: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  items: ScheduleRunItem[];
  targets: ScheduleRunTarget[];
  attempts: number;
  nextAt: Date;
  lastError: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  notifyState: 'pending' | 'sent' | 'unsent' | null;
  notifyAttempts: number;
  notifyNextAt: Date | null;
}

const itemKey = (i: ScheduleRunItem): string => `${i.kind}\u0000${i.scope}\u0000${i.entityId}\u0000${i.action}\u0000${i.at}`;

export class ScheduleRunsRepository {
  constructor(private readonly db: Database) {}

  /**
   * Records that `items` came due: added to the project's waiting run, or a new one. Null when every item is
   * already recorded.
   *
   * ★ An item (one moment of one page or entry) is recorded ONCE, in any run, ever. An item stays due until it is
   * settled, and settling can fail for good (the page names a template since deleted, the entry a language the site
   * dropped): recording it on every pass deployed the whole project every 30 seconds. One deploy is enough — the
   * build decides by the time, so it was already right — and a crash before settling is covered by that same run.
   *
   * A RUNNING run is never added to — its build may already have been made without the new items — so they wait
   * in a new run, deployed when that one is done. New items in a waiting run mean every target needs the new
   * build, so the targets it had already deployed are forgotten, its retries start over, and a run waiting out a
   * failure is due now: the new moment should not wait for that.
   */
  async open(projectId: string, due: readonly ScheduleRunItem[], now: Date): Promise<string | null> {
    const items = await this.unrecorded(projectId, due);
    if (items.length === 0) return null;
    const [waiting] = await this.db
      .select()
      .from(scheduleRuns)
      .where(and(eq(scheduleRuns.projectId, projectId), eq(scheduleRuns.state, 'pending')))
      .orderBy(asc(scheduleRuns.createdAt))
      .limit(1);
    if (!waiting) {
      const id = randomUUID();
      await this.db.insert(scheduleRuns).values({ id, projectId, state: 'pending', items: [...items], targets: [], attempts: 0, nextAt: now, createdAt: now });
      return id;
    }
    await this.db
      .update(scheduleRuns)
      .set({ items: [...waiting.items, ...items], targets: [], attempts: 0, nextAt: waiting.nextAt < now ? waiting.nextAt : now })
      .where(and(eq(scheduleRuns.id, waiting.id), eq(scheduleRuns.state, 'pending')));
    return waiting.id;
  }

  /** Those of `due` no run of the project has recorded yet. */
  async unrecorded(projectId: string, due: readonly ScheduleRunItem[]): Promise<ScheduleRunItem[]> {
    const recorded = new Set(
      (await this.db.select({ items: scheduleRuns.items }).from(scheduleRuns).where(eq(scheduleRuns.projectId, projectId))).flatMap((r) => r.items.map(itemKey)),
    );
    return due.filter((i) => !recorded.has(itemKey(i)));
  }

  /** `items` came due and were NOT deployed, for `reason` (a daily rebuild with saved changes waiting): recorded as done, once. */
  async skipped(projectId: string, items: readonly ScheduleRunItem[], reason: string, now: Date): Promise<string | null> {
    const fresh = await this.unrecorded(projectId, items);
    if (fresh.length === 0) return null;
    const id = randomUUID();
    await this.db
      .insert(scheduleRuns)
      .values({ id, projectId, state: 'done', items: [...fresh], targets: [], attempts: 0, nextAt: now, createdAt: now, finishedAt: now, lastError: reason });
    return id;
  }

  /**
   * At start-up: a run still RUNNING was cut off by the restart (this platform runs ONE server process), so it is
   * due again now rather than when its 30-minute lease would have run out — a launch must not wait half an hour
   * for a hot-patch. The interrupted attempt does not count.
   */
  async recoverInterrupted(now: Date): Promise<number> {
    const res = await this.db
      .update(scheduleRuns)
      .set({ state: 'pending', nextAt: now, attempts: sql`max(${scheduleRuns.attempts} - 1, 0)` })
      .where(eq(scheduleRuns.state, 'running'));
    return res.rowsAffected ?? 0;
  }

  /**
   * Due runs, each leased by a conditional write: a waiting run whose time has come, or a running one whose lease
   * ran out (the process died mid-deploy). Two passes never take the same run.
   */
  async claimDue(now: Date, limit: number = SCHEDULE_LIMITS.perPass): Promise<ScheduleRun[]> {
    const due = await this.db
      .select()
      .from(scheduleRuns)
      .where(and(inArray(scheduleRuns.state, ['pending', 'running']), lte(scheduleRuns.nextAt, now)))
      .orderBy(asc(scheduleRuns.nextAt))
      .limit(limit);
    const leased = new Date(now.getTime() + SCHEDULE_LIMITS.leaseMs);
    const claimed: ScheduleRun[] = [];
    for (const r of due) {
      const res = await this.db
        .update(scheduleRuns)
        .set({ state: 'running', nextAt: leased, attempts: r.attempts + 1 })
        .where(and(eq(scheduleRuns.id, r.id), eq(scheduleRuns.state, r.state), eq(scheduleRuns.nextAt, r.nextAt)));
      if ((res.rowsAffected ?? 0) === 0) continue; // another pass took it
      claimed.push({ ...r, state: 'running', nextAt: leased, attempts: r.attempts + 1 });
    }
    return claimed;
  }

  /** The project was busy: the run waits until `nextAt`, and the attempt it was claimed for does not count. */
  async postpone(run: ScheduleRun, nextAt: Date): Promise<void> {
    await this.db
      .update(scheduleRuns)
      .set({ state: 'pending', nextAt, attempts: Math.max(0, run.attempts - 1) })
      .where(eq(scheduleRuns.id, run.id));
  }

  /** Every target took the build (or there was none to take it). */
  async done(run: ScheduleRun, targets: readonly ScheduleRunTarget[], now: Date, note: string | null = null): Promise<void> {
    await this.db
      .update(scheduleRuns)
      .set({ state: 'done', targets: [...targets], lastError: note, finishedAt: now, nextAt: now })
      .where(eq(scheduleRuns.id, run.id));
  }

  /** Some target did not: tried again at `retryAt`, or failed for good when there is none. */
  async notDone(run: ScheduleRun, targets: readonly ScheduleRunTarget[], error: string, now: Date, retryAt: Date | null): Promise<void> {
    await this.db
      .update(scheduleRuns)
      .set(
        retryAt
          ? { state: 'pending', targets: [...targets], lastError: error, nextAt: retryAt }
          : // Failed for good: the project's people are told (failure-mail.ts).
            { state: 'failed', targets: [...targets], lastError: error, finishedAt: now, nextAt: now, notifyState: 'pending', notifyAttempts: 0, notifyNextAt: now },
      )
      .where(eq(scheduleRuns.id, run.id));
  }

  /** The project's runs, newest first: what is waiting, what is running, and how the last ones went. */
  async forProject(projectId: string, limit: number = SCHEDULE_LIMITS.listed): Promise<ScheduleRun[]> {
    return this.db.select().from(scheduleRuns).where(eq(scheduleRuns.projectId, projectId)).orderBy(desc(scheduleRuns.createdAt)).limit(limit);
  }

  /** A run that failed for good, tried again now (from the editor). False when there is no such failed run. */
  async retry(projectId: string, id: string, now: Date): Promise<boolean> {
    const res = await this.db
      .update(scheduleRuns)
      // Someone is looking at it: a mail not sent yet is not needed, and failing again mails again.
      .set({ state: 'pending', attempts: 0, nextAt: now, finishedAt: null, notifyState: null, notifyAttempts: 0, notifyNextAt: null })
      .where(and(eq(scheduleRuns.id, id), eq(scheduleRuns.projectId, projectId), eq(scheduleRuns.state, 'failed')));
    return (res.rowsAffected ?? 0) > 0;
  }

  /** Failure mails due, each leased (like a run) so two passes never send the same one. */
  async claimNotify(now: Date, limit: number = SCHEDULE_LIMITS.perPass): Promise<ScheduleRun[]> {
    const due = await this.db
      .select()
      .from(scheduleRuns)
      .where(and(eq(scheduleRuns.notifyState, 'pending'), lte(scheduleRuns.notifyNextAt, now)))
      .orderBy(asc(scheduleRuns.notifyNextAt))
      .limit(limit);
    const leased = new Date(now.getTime() + SCHEDULE_LIMITS.notifyLeaseMs);
    const claimed: ScheduleRun[] = [];
    for (const r of due) {
      const res = await this.db
        .update(scheduleRuns)
        .set({ notifyNextAt: leased, notifyAttempts: r.notifyAttempts + 1 })
        .where(and(eq(scheduleRuns.id, r.id), eq(scheduleRuns.notifyState, 'pending'), eq(scheduleRuns.notifyNextAt, r.notifyNextAt!)));
      if ((res.rowsAffected ?? 0) === 0) continue;
      claimed.push({ ...r, notifyNextAt: leased, notifyAttempts: r.notifyAttempts + 1 });
    }
    return claimed;
  }

  /** The failure mail went (`sent`), will not (`unsent`), or is tried again at `retryAt`. */
  async notified(run: ScheduleRun, outcome: 'sent' | 'unsent' | Date): Promise<void> {
    await this.db
      .update(scheduleRuns)
      .set(outcome instanceof Date ? { notifyNextAt: outcome } : { notifyState: outcome, notifyNextAt: null })
      .where(and(eq(scheduleRuns.id, run.id), eq(scheduleRuns.notifyState, 'pending')));
  }

  /** Finished runs older than the history keeps. */
  async sweep(now: number): Promise<number> {
    const res = await this.db
      .delete(scheduleRuns)
      .where(and(or(eq(scheduleRuns.state, 'done'), eq(scheduleRuns.state, 'failed')), lt(scheduleRuns.finishedAt, new Date(now - SCHEDULE_LIMITS.historyMs))));
    return res.rowsAffected ?? 0;
  }
}

import type { ScheduleRunItem, ScheduleRunTarget } from '../db/schema.js';
import type { ScheduledItem } from '../repo/content.js';
import { SCHEDULE_LIMITS, type ScheduleRun, type ScheduleRunsRepository } from './runs.js';

/**
 * THE SCHEDULER — carries out scheduled go-live and take-down moments (see `packages/core/src/schedule.ts`).
 *
 * A pass, every 30 seconds:
 *   1. finds every page and entry whose moment has passed, and for each project records a deploy (a run) FIRST,
 *      so a crash after the next step still deploys;
 *   2. settles each item: its stored status takes the new state and the moment is removed;
 *   3. deploys the projects whose run is due, to every deploy target, one project after another.
 *
 * A project that is being published or deployed already waits for the next pass. A target that fails is tried
 * again after 1, 5 and 15 minutes, and only that target; then the run has failed, and says so in the editor.
 * Nothing here decides what a deploy contains: the build does, by the time it runs.
 */

export interface SchedulerDeps {
  content: { scheduled: (projectId?: string) => Promise<ScheduledItem[]> };
  runs: ScheduleRunsRepository;
  /** Writes the item's settled state. Throws on a failure; the item stays due and is tried next pass. */
  settle: (item: ScheduledItem, now: number) => Promise<void>;
  /**
   * Deploys the project to each of its targets except those in `skip`, and says how each went. `busy` when a
   * publish or deploy of it is running; `gone` when the project was deleted (or is in the bin).
   */
  deploy: (projectId: string, skip: ReadonlySet<string>) => Promise<ScheduleRunTarget[] | 'busy' | 'gone'>;
  log: { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };
  /** The clock: when a pass runs, and when a deploy ends (retries and waits are counted from there). */
  now?: () => Date;
  /** How long one project's deploy may take before it counts as failed (default SCHEDULE_LIMITS.deployDeadlineMs). */
  deployDeadlineMs?: number;
}

/** The moments of `item` that have passed by `now`, as the run records them. */
export function dueItems(item: ScheduledItem, now: number): ScheduleRunItem[] {
  const base = { kind: item.kind, scope: item.scope, entityId: item.entityId, label: item.label };
  const due: ScheduleRunItem[] = [];
  if (item.publishAt !== undefined && Date.parse(item.publishAt) <= now) due.push({ ...base, action: 'publish', at: item.publishAt });
  if (item.unpublishAt !== undefined && Date.parse(item.unpublishAt) <= now) due.push({ ...base, action: 'unpublish', at: item.unpublishAt });
  return due;
}

/** What a settled item's revision says. */
export function settleNote(item: ScheduledItem, now: number): string {
  const due = dueItems(item, now);
  if (due.length > 1) return 'Went live and came down as scheduled';
  return due[0]?.action === 'unpublish' ? 'Taken down as scheduled' : 'Went live as scheduled';
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const itemKeyOf = (item: ScheduledItem): string => `${item.projectId}\u0000${item.kind}\u0000${item.scope}\u0000${item.entityId}`;

/** `work`, or a rejection once `ms` have passed without an answer. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the deploy took longer than ${Math.round(ms / 60_000)} minutes`)), ms);
    timer.unref?.();
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export class Scheduler {
  /** Steps 1–2 and step 3 are single-flight APART: a long deploy must not hold back another project's moment. */
  private collecting = false;
  private deploying = false;
  /** The last settle failure logged per item, so one that fails for good is logged once, not every pass. */
  private readonly settleWarned = new Map<string, string>();

  private readonly now: () => Date;

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * One pass. Each half is single-flight on its own: while a deploy from an earlier pass still runs, this pass
   * still records and settles what came due (the editor shows it at once), and its deploy waits its turn.
   */
  async tick(now: Date = this.now()): Promise<void> {
    if (!this.collecting) {
      this.collecting = true;
      try {
        await this.collect(now);
      } catch (err) {
        this.deps.log.warn({ errMsg: messageOf(err) }, 'scheduled items could not be read');
      } finally {
        this.collecting = false;
      }
    }
    if (this.deploying) return;
    this.deploying = true;
    try {
      await this.deployDue(now);
    } catch (err) {
      this.deps.log.warn({ errMsg: messageOf(err) }, 'scheduled deploys could not be claimed');
    } finally {
      this.deploying = false;
    }
  }

  /** Steps 1 and 2: record a run for every project with an item due, then settle the items. */
  private async collect(now: Date): Promise<void> {
    const at = now.getTime();
    const due = (await this.deps.content.scheduled()).filter((i) => dueItems(i, at).length > 0);
    const byProject = new Map<string, ScheduledItem[]>();
    for (const item of due) byProject.set(item.projectId, [...(byProject.get(item.projectId) ?? []), item]);
    for (const [projectId, items] of byProject) {
      // One project's failure (a database hiccup) must not cost the others their moment.
      try {
        await this.deps.runs.open(projectId, items.flatMap((i) => dueItems(i, at)), now);
      } catch (err) {
        this.deps.log.warn({ projectId, errMsg: messageOf(err) }, 'a scheduled deploy could not be recorded');
        continue; // not settled either: settling without a recorded run could lose the deploy in a crash
      }
      for (const item of items) await this.settleOne(item, at);
    }
  }

  private async settleOne(item: ScheduledItem, at: number): Promise<void> {
    const key = itemKeyOf(item);
    try {
      await this.deps.settle(item, at);
      this.settleWarned.delete(key);
    } catch (err) {
      // Most often someone saved it at that moment, and the next pass settles it. It can also fail for good (a
      // template since deleted). Either way the build already counts the moment, and its deploy is recorded once.
      const errMsg = messageOf(err);
      if (this.settleWarned.get(key) === errMsg) return;
      this.settleWarned.set(key, errMsg);
      this.deps.log.warn({ projectId: item.projectId, kind: item.kind, entityId: item.entityId, errMsg }, 'a scheduled item could not be settled');
    }
  }

  /** Step 3. */
  private async deployDue(now: Date): Promise<void> {
    for (const run of await this.deps.runs.claimDue(now)) {
      try {
        await this.deployRun(run);
      } catch (err) {
        // Recording the outcome failed. The run keeps its lease and is taken again once that runs out.
        this.deps.log.warn({ projectId: run.projectId, errMsg: messageOf(err) }, 'a scheduled deploy outcome could not be recorded');
      }
    }
  }

  private async deployRun(run: ScheduleRun): Promise<void> {
    const { runs, log } = this.deps;
    const succeeded = run.targets.filter((t) => t.ok);
    let result: ScheduleRunTarget[] | 'busy' | 'gone';
    try {
      result = await withDeadline(this.deps.deploy(run.projectId, new Set(succeeded.map((t) => t.id))), this.deps.deployDeadlineMs ?? SCHEDULE_LIMITS.deployDeadlineMs);
    } catch (err) {
      // Not a target failing (each answers for itself), so something before them: retried like a failure.
      const error = messageOf(err);
      log.warn({ projectId: run.projectId, errMsg: error }, 'scheduled deploy could not start');
      const failedAt = this.now();
      await runs.notDone(run, run.targets, error, failedAt, this.retryAt(run, failedAt));
      return;
    }
    // Deploys take real time: what follows is counted from when this one ended.
    const finished = this.now();
    if (result === 'busy') return runs.postpone(run, new Date(finished.getTime() + SCHEDULE_LIMITS.busyWaitMs));
    if (result === 'gone') return runs.done(run, run.targets, finished, 'the project was deleted, so nothing was deployed');
    const targets = [...succeeded, ...result];
    const failed = targets.filter((t) => !t.ok);
    if (failed.length === 0) {
      log.info({ projectId: run.projectId, targets: targets.length, items: run.items.length }, 'scheduled deploy done');
      return runs.done(run, targets, finished);
    }
    const error = failed.map((t) => `${t.name}: ${t.error ?? 'failed'}`).join('; ');
    log.warn({ projectId: run.projectId, attempt: run.attempts, errMsg: error }, 'scheduled deploy failed at a target');
    await runs.notDone(run, targets, error, finished, this.retryAt(run, finished));
  }

  /** When to try a run again after its `attempts`-th attempt failed; `null` once the waits are used up. */
  private retryAt(run: ScheduleRun, now: Date): Date | null {
    const wait = SCHEDULE_LIMITS.backoffMs[run.attempts - 1];
    return wait === undefined ? null : new Date(now.getTime() + wait);
  }
}

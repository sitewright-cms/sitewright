import { rm } from 'node:fs/promises';

/**
 * PREVIEW AS OF A DATE — the draft site built with its clock moved, so an author sees what visitors will see then:
 * the pages and entries that will have gone live or come down, the banners inside their show-from/until window,
 * and every `sw-date 'now'` / `sw-where … 'now'` read at that moment.
 *
 * ONE slot per project, in its own store next to the everyday draft (never in place of it): a build for a new
 * moment replaces the last one. Rebuilt when the content changes, like the draft. A slot nobody has looked at for
 * `idleMs` is removed from disk — a preview of next Tuesday is a passing look, not something to keep.
 */

export interface AsOfBuildResult {
  pageFailures: ReadonlyArray<{ page: string; message: string }>;
}

export interface AsOfPreviewsOptions {
  /** Removes a project's as-of build from disk. */
  remove: (slug: string) => Promise<void>;
  /** Builds the project's draft as of `asOf` into its as-of directory. */
  build: (project: AsOfProject, asOf: number) => Promise<AsOfBuildResult>;
  /** The project's content version (the draft preview's key): a change rebuilds. */
  version: (projectId: string) => Promise<string>;
  log: { warn: (obj: object, msg: string) => void };
  idleMs?: number;
  /** Settles once the store is ready (a previous process's builds removed); no build starts before it. */
  ready?: Promise<unknown>;
  /** Builds of a NEW moment allowed per project in `momentWindowMs` (default 30 in 10 minutes). */
  maxMoments?: number;
  momentWindowMs?: number;
}

/**
 * Too many different moments asked for one project lately. Each new moment is a whole-site build on the shared
 * preview lane, and anyone who can read the project may ask, so it is capped; a rebuild of the SAME moment (after
 * an edit) is not counted.
 */
export class AsOfTooManyMomentsError extends Error {
  constructor(readonly retryAfterSec: number) {
    super('too many different moments asked for this project lately; try again in a few minutes');
    this.name = 'AsOfTooManyMomentsError';
  }
}

export interface AsOfProject {
  id: string;
  slug: string;
}

interface Slot {
  slug: string;
  asOf: number;
  version: string;
  result: AsOfBuildResult;
  timer?: ReturnType<typeof setTimeout>;
}

/** How long an as-of build nobody looks at is kept. */
export const AS_OF_IDLE_MS = 30 * 60 * 1000;

export class AsOfPreviews {
  private readonly slots = new Map<string, Slot>();
  /** The build running per project; another moment waits for it (one build per project at a time). */
  private readonly running = new Map<string, Promise<void>>();
  private readonly failed = new Map<string, { asOf: number; version: string; at: number; message: string }>();
  /** The moment asked for last, per project: while a build runs, only the newest waiting request is built next. */
  private readonly wanted = new Map<string, number>();
  /** The moment the running build is for, per project. */
  private readonly runningAsOf = new Map<string, number>();
  /** When each recent build of a new moment started, per project (the cap; see AsOfTooManyMomentsError). */
  private readonly momentStarts = new Map<string, number[]>();
  private closed = false;

  constructor(private readonly opts: AsOfPreviewsOptions) {}

  /**
   * The project's as-of build for `asOf`, built (or rebuilt) when the slot holds another moment or older content.
   * Throws when the build fails; the same failure is not retried for a few seconds (a broken template must not
   * rebuild the whole site on every asset request).
   */
  async ensure(project: AsOfProject, asOf: number): Promise<AsOfBuildResult> {
    await this.opts.ready?.catch(() => {});
    this.wanted.set(project.id, asOf);
    for (let i = 0; i < 4; i++) {
      const version = await this.opts.version(project.id);
      const slot = this.slots.get(project.id);
      if (slot && slot.asOf === asOf && slot.version === version && slot.slug === project.slug) {
        this.touch(project.id, slot);
        return slot.result;
      }
      const fail = this.failed.get(project.id);
      if (fail && fail.asOf === asOf && fail.version === version && Date.now() - fail.at < 3_000) throw new Error(fail.message);
      const running = this.running.get(project.id);
      if (running) {
        await running.catch(() => {});
        // Requests for many moments at once (someone scrubbing through dates, or a loop) cost two builds — the one
        // running and the newest — not one each: a request overtaken while it waited is answered as such.
        if (this.wanted.get(project.id) !== asOf && this.slots.get(project.id)?.asOf !== asOf) {
          throw new Error('another moment was asked for since; ask again');
        }
        continue;
      }
      if (slot?.asOf !== asOf) this.countMoment(project.id);
      const work = this.buildInto(project, asOf, version);
      this.running.set(project.id, work);
      this.runningAsOf.set(project.id, asOf);
      try {
        await work;
      } finally {
        this.running.delete(project.id);
        this.runningAsOf.delete(project.id);
      }
    }
    const slot = this.slots.get(project.id);
    if (slot && slot.asOf === asOf) return slot.result; // content kept changing: serve the last build
    throw new Error('the preview could not keep up with the changes being made');
  }

  /** Counts a build of a new moment, or throws when the project has had its share of them lately. */
  private countMoment(projectId: string): void {
    const windowMs = this.opts.momentWindowMs ?? 10 * 60 * 1000;
    const now = Date.now();
    const recent = (this.momentStarts.get(projectId) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= (this.opts.maxMoments ?? 30)) {
      this.momentStarts.set(projectId, recent);
      throw new AsOfTooManyMomentsError(Math.max(1, Math.ceil((recent[0]! + windowMs - now) / 1000)));
    }
    recent.push(now);
    this.momentStarts.set(projectId, recent);
  }

  /**
   * Whether the project's as-of build on disk is for `asOf` — what the serve route may hand out under that link.
   * Not while a build for ANOTHER moment is replacing it; a rebuild of the same moment (after an edit) swaps its
   * output in whole, so the current files stay good until then.
   */
  holds(projectId: string, asOf: number): boolean {
    const building = this.runningAsOf.get(projectId);
    return this.slots.get(projectId)?.asOf === asOf && (building === undefined || building === asOf);
  }

  private async buildInto(project: AsOfProject, asOf: number, version: string): Promise<void> {
    // A renamed project leaves its old directory behind otherwise.
    const old = this.slots.get(project.id);
    if (old && old.slug !== project.slug) await this.remove(project.id);
    try {
      const result = await this.opts.build(project, asOf);
      if (this.closed) return;
      const slot: Slot = { slug: project.slug, asOf, version, result };
      clearTimeout(this.slots.get(project.id)?.timer);
      this.slots.set(project.id, slot);
      this.failed.delete(project.id);
      this.touch(project.id, slot);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.failed.set(project.id, { asOf, version, at: Date.now(), message });
      this.opts.log.warn({ projectId: project.id, errMsg: message }, 'preview as of a date: build failed');
      throw err;
    }
  }

  private touch(projectId: string, slot: Slot): void {
    clearTimeout(slot.timer);
    slot.timer = setTimeout(() => void this.drop(projectId), this.opts.idleMs ?? AS_OF_IDLE_MS);
    slot.timer.unref?.();
  }

  /**
   * Forgets the project's slot and removes its build from disk — unless a build is writing into that directory
   * right now: then nothing is removed, and the finished build arms its own idle timer.
   */
  async drop(projectId: string): Promise<void> {
    if (this.running.has(projectId)) return;
    await this.remove(projectId);
  }

  private async remove(projectId: string): Promise<void> {
    const slot = this.slots.get(projectId);
    if (!slot) return;
    clearTimeout(slot.timer);
    this.slots.delete(projectId);
    await this.opts.remove(slot.slug).catch((err: unknown) => this.opts.log.warn({ projectId, errMsg: err instanceof Error ? err.message : String(err) }, 'preview as of a date: could not remove'));
  }

  /** Every slot removed (shutdown). */
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.running.values()].map((p) => p.catch(() => {})));
    await Promise.all([...this.slots.keys()].map((id) => this.remove(id)));
  }
}

/** Removes a directory tree, quietly when it is not there. */
export const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true });

import { and, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { SHOW_FROM_ATTR, SHOW_UNTIL_ATTR, elementMomentsAfter, isLiveAt, readElementWindow, type Schedulable } from '@sitewright/core';
import type { Database } from '../db/client.js';
import { content, projects, scheduleMoments } from '../db/schema.js';

/**
 * ELEMENT TIMES — `data-sw-show-from` / `data-sw-show-until` written in a project's saved markup.
 *
 * The build decides by its clock whether each element is in the page (packages/blocks directives.ts); this
 * module finds the times at which that answer CHANGES, so the scheduler can deploy then. It reads the saved
 * source — pages, templates, snippets and the site's shared parts (header, footer, menu, end of page) — so a
 * banner scheduled and saved goes out at its time like a scheduled page does, deployed as the site is saved then.
 *
 * Only LITERAL times are found here. A time filled in by a template (`{{item.ends}}`) is judged each time the
 * page is built; the daily rebuild keeps such pages current. Draft pages are skipped (they are not built), and
 * entries cannot carry these attributes (their rich text keeps no data-* attributes).
 */

/** The content kinds whose markup is built into pages. */
const SCANNED_KINDS = ['page', 'template', 'snippet', 'settings'] as const;
const MARKER = 'data-sw-show-';
/**
 * Strings one row's walk looks at. Generous — a row is size-capped, and only strings holding the marker are
 * parsed — so an honest page full of data is read whole; past it the rest of a row is not indexed (its build
 * still decides by the clock). The write guard (guard.ts) has no such limit: it can never miss what this finds.
 */
const MAX_STRINGS = 200_000;

export interface ElementMoment {
  at: number;
  action: 'show' | 'hide';
  sourceKind: string;
  sourceScope: string;
  sourceId: string;
  label: string;
}

/** An element whose time cannot be read: the build leaves it out, and the Scheduled list says why. */
export interface ElementProblem {
  sourceKind: string;
  sourceScope: string;
  sourceId: string;
  label: string;
  message: string;
}

export interface ScannedRow {
  kind: string;
  scope: string;
  entityId: string;
  data: unknown;
}

const SLOT_NAMES: Readonly<Record<string, string>> = {
  mainNav: 'the menu',
  footer: 'the footer',
  bottom: 'the end of every page',
  sidebarLeft: 'the left sidebar',
  sidebarRight: 'the right sidebar',
};

// Linear in practice: an attribute name excludes whitespace and `=`, so the repeated group cannot split one input two
// ways. MEASURED on 200–260 KB hostile inputs (open tags without `>`, runs of `x = `, unclosed quotes): ≤ 5 ms.
// eslint-disable-next-line security/detect-unsafe-regex -- see above
const TAG_RE = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
// eslint-disable-next-line security/detect-unsafe-regex -- one optional `=value` per name; no nested repetition
const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attributesOf(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const m of raw.matchAll(ATTR_RE)) attrs.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

/** "banner", "#sale" or "<section.promo>": enough to find the element again. */
function describeElement(tag: string, attrs: Map<string, string>): string {
  const component = attrs.get('data-sw-component');
  if (component) return component;
  const id = attrs.get('id');
  if (id) return `#${id}`;
  const cls = attrs.get('class')?.trim().split(/\s+/)[0];
  return `<${tag.toLowerCase()}${cls ? `.${cls}` : ''}>`;
}

function whereOf(row: ScannedRow, path: readonly string[]): string {
  const data = (row.data ?? {}) as { title?: unknown; name?: unknown };
  const named = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : row.entityId);
  switch (row.kind) {
    case 'page':
      return `on page “${named(data.title)}”`;
    case 'template':
      return `in template “${named(data.name)}”`;
    case 'snippet':
      return `in snippet “${named(data.name)}”`;
    case 'settings':
      return `in ${(path[0] === 'website' && path[1] && SLOT_NAMES[path[1]]) || 'the site settings'}`;
    default:
      return `in ${row.kind} ${row.entityId}`;
  }
}

/** Every string in `value` that may hold a scheduled element, with the path it was found at (iterative: any depth). */
function markupStrings(value: unknown): Array<{ text: string; path: string[] }> {
  const found: Array<{ text: string; path: string[] }> = [];
  const stack: Array<{ v: unknown; path: string[] }> = [{ v: value, path: [] }];
  let seen = 0;
  while (stack.length > 0 && seen < MAX_STRINGS) {
    const { v, path } = stack.pop()!;
    if (typeof v === 'string') {
      seen++;
      if (v.includes(MARKER)) found.push({ text: v, path });
    } else if (v && typeof v === 'object') {
      // Pushed in reverse, so the walk reads a row in document order. Only the first few keys name a place
      // ("website.footer"); deeper ones are not kept, so a deep row costs no more.
      const children: Array<[string, unknown]> = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v);
      for (const [key, x] of children.reverse()) stack.push({ v: x, path: path.length < 4 ? [...path, key] : path });
    }
  }
  return found;
}

/** Whether a row's markup is built at all from `now` on: a draft page without a go-live is not. */
function builtFromNowOn(row: ScannedRow, now: number): boolean {
  if (row.kind !== 'page') return true;
  const page = (row.data ?? {}) as { status?: 'draft' | 'published'; publishAt?: string; unpublishAt?: string };
  return isLiveAt(page, true, now) || (typeof page.publishAt === 'string' && Date.parse(page.publishAt) > now);
}

/**
 * The element times after `now` in `rows`, and the elements whose time cannot be read. `zone` is the site's time
 * zone (Website settings), for times written without one. Same time read twice in one row counts once.
 */
export function scanElementMoments(rows: readonly ScannedRow[], zone: string, now: number): { moments: ElementMoment[]; problems: ElementProblem[] } {
  const moments = new Map<string, ElementMoment>();
  const problems: ElementProblem[] = [];
  for (const row of rows) {
    if (!(SCANNED_KINDS as readonly string[]).includes(row.kind) || !builtFromNowOn(row, now)) continue;
    for (const { text, path } of markupStrings(row.data)) {
      for (const tag of text.matchAll(TAG_RE)) {
        if (!tag[2]?.includes(MARKER)) continue;
        const attrs = attributesOf(tag[2]);
        const from = attrs.get(SHOW_FROM_ATTR);
        const until = attrs.get(SHOW_UNTIL_ATTR);
        if (from === undefined && until === undefined) continue;
        // A template fills it in at build time: judged then (see the module comment).
        if (from?.includes('{{') || until?.includes('{{')) continue;
        const source = { sourceKind: row.kind, sourceScope: row.scope, sourceId: row.entityId };
        const label = `${describeElement(tag[1]!, attrs)} ${whereOf(row, path)}`;
        const window = readElementWindow(from, until, zone);
        if (window.problem) {
          problems.push({ ...source, label, message: window.problem });
          continue;
        }
        for (const m of elementMomentsAfter(window, now)) {
          // On a page that is not live at that time, the element changes nothing anyone sees: no deploy for it.
          if (row.kind === 'page' && !isLiveAt(row.data as Schedulable, true, m.at)) continue;
          const key = `${row.kind}\u0000${row.scope}\u0000${row.entityId}\u0000${m.action}\u0000${m.at}`;
          if (!moments.has(key)) moments.set(key, { ...source, at: m.at, action: m.action, label });
        }
      }
    }
  }
  return { moments: [...moments.values()].sort((a, b) => a.at - b.at), problems };
}

/** A time that has come, as the scheduler takes it. */
export interface DueElementMoment extends ElementMoment {
  projectId: string;
}

const MARKER_CONDITION = sql`${content.data} LIKE ${`%${MARKER}%`}`;

export class ElementMomentsRepository {
  constructor(private readonly db: Database) {}

  /** The project's saved rows that may hold a scheduled element (live rows only, not those in the bin). */
  async rowsOf(projectId: string): Promise<ScannedRow[]> {
    const rows = await this.db
      .select({ kind: content.kind, scope: content.scope, entityId: content.entityId, data: content.data })
      .from(content)
      .where(and(eq(content.projectId, projectId), isNull(content.deletedAt), inArray(content.kind, [...SCANNED_KINDS]), MARKER_CONDITION));
    return rows;
  }

  /** The site's time zone (Website settings), else UTC. */
  async zoneOf(projectId: string): Promise<string> {
    const [row] = await this.db
      .select({ zone: sql<string | null>`json_extract(${content.data}, '$.website.timeZone')` })
      .from(content)
      .where(and(eq(content.projectId, projectId), eq(content.kind, 'settings'), eq(content.entityId, 'settings'), isNull(content.deletedAt)))
      .limit(1);
    return typeof row?.zone === 'string' && row.zone ? row.zone : 'UTC';
  }

  /** Projects with any saved row that may hold a scheduled element (start-up scan). */
  async projectsWithMarkers(): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ projectId: content.projectId })
      .from(content)
      .where(and(isNull(content.deletedAt), inArray(content.kind, [...SCANNED_KINDS]), MARKER_CONDITION));
    return rows.map((r) => r.projectId);
  }

  /**
   * The project's times still to come become `moments`. Times that have come already are left: the scheduler
   * has not recorded their deploy yet, and dropping one here would lose it.
   */
  async replaceUpcoming(projectId: string, moments: readonly ElementMoment[], now: Date): Promise<void> {
    const upcoming = moments.filter((m) => m.at > now.getTime());
    await this.db.transaction(async (tx) => {
      await tx.delete(scheduleMoments).where(and(eq(scheduleMoments.projectId, projectId), gt(scheduleMoments.at, now)));
      for (let i = 0; i < upcoming.length; i += 200) {
        await tx
          .insert(scheduleMoments)
          .values(upcoming.slice(i, i + 200).map((m) => ({ projectId, at: new Date(m.at), action: m.action, sourceKind: m.sourceKind, sourceScope: m.sourceScope, sourceId: m.sourceId, label: m.label })))
          .onConflictDoNothing();
      }
    });
  }

  /** Every project's times still to come, forgotten (start-up: each project is scanned again). */
  async clearUpcoming(now: Date): Promise<void> {
    await this.db.delete(scheduleMoments).where(gt(scheduleMoments.at, now));
  }

  /** Times that have come, of live projects (a project in the bin waits, like its pages do). */
  async due(now: Date): Promise<DueElementMoment[]> {
    const rows = await this.db
      .select({ m: scheduleMoments })
      .from(scheduleMoments)
      .innerJoin(projects, eq(projects.id, scheduleMoments.projectId))
      .where(and(lte(scheduleMoments.at, now), isNull(projects.deletedAt)));
    return rows.map(({ m }) => ({ projectId: m.projectId, at: m.at.getTime(), action: m.action, sourceKind: m.sourceKind, sourceScope: m.sourceScope, sourceId: m.sourceId, label: m.label }));
  }

  /** Times whose deploy is recorded: done here. */
  async remove(moments: readonly DueElementMoment[]): Promise<void> {
    for (const m of moments) {
      await this.db
        .delete(scheduleMoments)
        .where(
          and(
            eq(scheduleMoments.projectId, m.projectId),
            eq(scheduleMoments.sourceKind, m.sourceKind),
            eq(scheduleMoments.sourceScope, m.sourceScope),
            eq(scheduleMoments.sourceId, m.sourceId),
            eq(scheduleMoments.action, m.action),
            eq(scheduleMoments.at, new Date(m.at)),
          ),
        );
    }
  }

  /** The project's times still to come, earliest first. */
  async upcoming(projectId: string, now: Date): Promise<ElementMoment[]> {
    const rows = await this.db
      .select()
      .from(scheduleMoments)
      .where(and(eq(scheduleMoments.projectId, projectId), gt(scheduleMoments.at, now)))
      .orderBy(scheduleMoments.at);
    return rows.map((m) => ({ at: m.at.getTime(), action: m.action, sourceKind: m.sourceKind, sourceScope: m.sourceScope, sourceId: m.sourceId, label: m.label }));
  }
}

/**
 * Keeps the index current: a project is scanned again shortly after its content changes (several saves in a row
 * are one scan), and every project at start-up. Best effort by design — a failed scan is logged and the next
 * change (or restart) scans again; the build itself never depends on this index.
 */
export class ElementMomentIndexer {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The scan running (or last run) per project: a project's scans run one after another, never interleaved. */
  private readonly chains = new Map<string, Promise<unknown>>();
  private closed = false;

  constructor(
    private readonly repo: ElementMomentsRepository,
    private readonly log: { warn: (obj: object, msg: string) => void },
    private readonly opts: { debounceMs?: number; now?: () => Date } = {},
  ) {}

  private now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  /** Scan the project again soon. */
  request(projectId: string): void {
    if (this.closed) return;
    const existing = this.timers.get(projectId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.timers.delete(projectId);
      this.scan(projectId).catch((err: unknown) => this.log.warn({ projectId, errMsg: err instanceof Error ? err.message : String(err) }, 'element times could not be read'));
    }, this.opts.debounceMs ?? 2_000);
    timer.unref?.();
    this.timers.set(projectId, timer);
  }

  /**
   * Reads the project's element times and stores those still to come. Returns what it found. Serialized per
   * project: a slow scan that read the rows before a save must not write its older answer over a newer scan's.
   */
  scan(projectId: string): Promise<{ moments: ElementMoment[]; problems: ElementProblem[] }> {
    const run = (this.chains.get(projectId) ?? Promise.resolve()).catch(() => {}).then(() => this.scanNow(projectId));
    this.chains.set(projectId, run);
    void run.finally(() => {
      if (this.chains.get(projectId) === run) this.chains.delete(projectId);
    }).catch(() => {});
    return run;
  }

  private async scanNow(projectId: string): Promise<{ moments: ElementMoment[]; problems: ElementProblem[] }> {
    const now = this.now();
    const [rows, zone] = await Promise.all([this.repo.rowsOf(projectId), this.repo.zoneOf(projectId)]);
    const found = scanElementMoments(rows, zone, now.getTime());
    await this.repo.replaceUpcoming(projectId, found.moments, now);
    return found;
  }

  /** Start-up: forget every time still to come and scan each project that may hold one. */
  async scanAll(): Promise<number> {
    const now = this.now();
    await this.repo.clearUpcoming(now);
    const ids = await this.repo.projectsWithMarkers();
    for (const id of ids) {
      try {
        await this.scan(id);
      } catch (err) {
        this.log.warn({ projectId: id, errMsg: err instanceof Error ? err.message : String(err) }, 'element times could not be read');
      }
    }
    return ids.length;
  }

  close(): void {
    this.closed = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

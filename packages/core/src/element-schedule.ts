import { wallMsToUtc } from './zoned-time.js';

/**
 * ELEMENT SCHEDULING — any element in a site's markup can carry
 *
 *   data-sw-show-from="2026-12-24T18:00"   data-sw-show-until="2026-12-27"
 *
 * and the BUILD leaves it out of the page outside that window (it is removed, never just hidden: a sale banner
 * built before its time is not in the HTML at all). The scheduler deploys the project at each of these times, so
 * the live site follows them (see docs/scheduled-publishing.md).
 *
 * A time is read as:
 *   - `2026-12-24T18:00:00+01:00` / `…Z`  — that exact moment;
 *   - `2026-12-24T18:00` (or with seconds) — on the SITE's clock (Website settings → Time zone);
 *   - `2026-12-24`                          — the START of that day for show-from, the END of it for show-until
 *                                             (show-until="2026-12-26" shows it through the 26th).
 * An empty value sets no limit (a template that had nothing to fill in). A value that cannot be read leaves the
 * element OUT: a typo must never show an announcement early.
 */

export const SHOW_FROM_ATTR = 'data-sw-show-from';
export const SHOW_UNTIL_ATTR = 'data-sw-show-until';

export type ElementEdge = 'from' | 'until';

// eslint-disable-next-line security/detect-unsafe-regex -- anchored, fixed-width digit groups, nested optionals only: linear
const MOMENT_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a show-from / show-until value means, as UTC ms; `null` when it cannot be read (see the module comment).
 * `zone` is the site's IANA time zone, for values without one.
 */
export function readElementMoment(value: string, edge: ElementEdge, zone: string): number | null {
  const m = MOMENT_RE.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, offset] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = h === undefined ? 0 : Number(h);
  const minute = mi === undefined ? 0 : Number(mi);
  const second = s === undefined ? 0 : Number(s);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  // 2026-02-30 rolls over into March: not a date.
  if (new Date(wall).getUTCDate() !== day) return null;
  if (offset !== undefined) {
    const at = Date.parse(value.trim().replace(' ', 'T'));
    return Number.isNaN(at) ? null : at;
  }
  if (h === undefined && edge === 'until') return wallMsToUtc(wall + DAY_MS, zone); // through the end of that day
  return wallMsToUtc(wall, zone);
}

/** An element's window, read. `problem` says why the element is left out regardless of the time. */
export interface ElementWindow {
  from?: number;
  until?: number;
  problem?: string;
}

/**
 * Reads an element's two attribute values (`undefined` when absent). A value with a template expression left in
 * it (`{{…}}`) is a problem here: the build reads the values AFTER templates are filled in, so seeing one means
 * the caller read the source.
 */
export function readElementWindow(from: string | undefined, until: string | undefined, zone: string): ElementWindow {
  const window: ElementWindow = {};
  const problems: string[] = [];
  const read = (value: string | undefined, edge: ElementEdge, attr: string): number | undefined => {
    if (value === undefined || value.trim() === '') return undefined;
    const at = readElementMoment(value, edge, zone);
    if (at === null) problems.push(`${attr}="${value.slice(0, 60)}" is not a date and time (use 2026-12-24T18:00 or 2026-12-24)`);
    return at ?? undefined;
  };
  const f = read(from, 'from', SHOW_FROM_ATTR);
  const u = read(until, 'until', SHOW_UNTIL_ATTR);
  if (f !== undefined) window.from = f;
  if (u !== undefined) window.until = u;
  if (f !== undefined && u !== undefined && u <= f) problems.push(`${SHOW_UNTIL_ATTR} must come after ${SHOW_FROM_ATTR}`);
  if (problems.length) window.problem = problems.join('; ');
  return window;
}

/** Whether an element with this window is in the page built at `now`. */
export function isElementShownAt(window: ElementWindow, now: number): boolean {
  if (window.problem) return false;
  if (window.from !== undefined && now < window.from) return false;
  if (window.until !== undefined && now >= window.until) return false;
  return true;
}

/** The times after `now` at which this window changes the page, earliest first. */
export function elementMomentsAfter(window: ElementWindow, now: number): Array<{ at: number; action: 'show' | 'hide' }> {
  if (window.problem) return [];
  const moments: Array<{ at: number; action: 'show' | 'hide' }> = [];
  if (window.from !== undefined && window.from > now) moments.push({ at: window.from, action: 'show' });
  if (window.until !== undefined && window.until > now) moments.push({ at: window.until, action: 'hide' });
  return moments.sort((a, b) => a.at - b.at);
}

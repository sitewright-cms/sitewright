/**
 * Scheduled moments are stored in UTC; people set and read them as a wall-clock time in the SITE's time zone
 * (Website settings), or the browser's when the site has none. A `<input type="datetime-local">` speaks
 * "YYYY-MM-DDTHH:mm" with no zone, so these helpers turn one into the other for a named IANA zone.
 */

/** The browser's own zone — what a time means when the site has not named one. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partsFormatters.set(zone, f);
  }
  return f;
}

/** The zone's wall clock at `utcMs`, as if it were UTC (so wall − utc = the zone's offset then). */
function wallAsUtc(utcMs: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

const TWO_DAYS = 48 * 60 * 60 * 1000;
const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * "2026-12-20T09:00" in `zone` → the UTC ISO moment, or null when the text is not a datetime-local value.
 * A wall time the clocks skip (the spring-forward hour) lands on the moment just after the gap; one that
 * happens twice (autumn) takes the first.
 */
export function wallTimeToUtc(local: string, zone: string): string | null {
  const m = LOCAL_RE.exec(local);
  if (!m) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  // The zone's offset two days either side: well clear of any change (zones sit within ±14 h of UTC, and no zone
  // changes its clock twice in four days), so these are the offsets before and after the one near `wall`. A wall
  // time that maps back to itself is real; in the repeated autumn hour both are, and the earlier is the first.
  const offset = (t: number) => wallAsUtc(t, zone) - t;
  const before = wall - offset(wall - TWO_DAYS);
  const after = wall - offset(wall + TWO_DAYS);
  const real = [before, after].filter((c) => wallAsUtc(c, zone) === wall);
  // None is real in the spring-forward gap: read the time on the clock from before the change (02:30 → 03:30).
  const utc = real.length ? Math.min(...real) : before;
  return new Date(utc).toISOString();
}

/** A UTC ISO moment → "YYYY-MM-DDTHH:mm" on `zone`'s wall clock, for a datetime-local input. */
export function utcToWallTime(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(wallAsUtc(ms, zone)).toISOString().slice(0, 16);
}

/** "Sat, 20 Dec 2026, 09:00" — a moment as people read it, on `zone`'s clock. */
export function formatInZone(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms));
}

/** "20 Dec, 09:00" — the short form for a badge in a list. */
export function formatShortInZone(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

/** "YYYY-MM-DD" moved by `days` (calendar days; no clock involved). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for a "YYYY-MM-DD". */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "in 5 days", "tomorrow", "in 3 hours", "in 20 minutes", "now" — how far off a moment is. Past moments read "passed". */
export function relativeFromNow(iso: string, now: number): string {
  const ms = Date.parse(iso) - now;
  if (Number.isNaN(ms)) return '';
  if (ms <= 0) return 'passed';
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, size] of RELATIVE_UNITS) {
    if (ms >= size) return rtf.format(Math.round(ms / size), unit);
  }
  return 'in under a minute';
}

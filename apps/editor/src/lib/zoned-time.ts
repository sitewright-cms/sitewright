/**
 * Scheduled moments are stored in UTC; people set and read them as a wall-clock time in the SITE's time zone
 * (Website settings), or the browser's when the site has none. A `<input type="datetime-local">` speaks
 * "YYYY-MM-DDTHH:mm" with no zone, so these helpers turn one into the other for a named IANA zone.
 */

/** The browser's own zone — what a time means when the site has not named one. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

// The conversions themselves are shared with the build and the scheduler: one meaning for a time everywhere.
export { utcToWallTime, wallTimeToUtc } from '@sitewright/core';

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

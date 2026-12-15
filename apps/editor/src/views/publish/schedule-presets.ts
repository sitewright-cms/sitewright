import { addDays, utcToWallTime, wallTimeToUtc, weekdayOf } from '../../lib/zoned-time';

/** A one-click choice in the date-time picker: its label and the wall time it sets, on the zone's clock. */
export interface DateTimePreset {
  label: string;
  /** "YYYY-MM-DDTHH:mm" on the zone's clock. */
  wall: string;
}

/** "YYYY-MM-DDTHH:mm" now, on the zone's clock. */
export function wallNow(zone: string, now: number): string {
  return utcToWallTime(new Date(now).toISOString(), zone);
}

/** The next Monday after `date` (a week on when `date` is a Monday). */
function nextMonday(date: string): string {
  const step = (8 - weekdayOf(date)) % 7 || 7;
  return addDays(date, step);
}

/** The time a fresh picker shows: 09:00 today, or tomorrow once today's 09:00 has gone. */
export function defaultWall(zone: string, now: number): string {
  const [today, clock] = wallNow(zone, now).split('T') as [string, string];
  return clock < '09:00' ? `${today}T09:00` : `${addDays(today, 1)}T09:00`;
}

/** One hour on, rounded up to the next five minutes — on the zone's clock. */
function inAnHour(zone: string, now: number): string {
  const step = 5 * 60_000;
  const at = Math.ceil((now + 3_600_000) / step) * step;
  return utcToWallTime(new Date(at).toISOString(), zone);
}

/** Choices for when something goes LIVE. */
export function goLivePresets(zone: string, now: number): DateTimePreset[] {
  const today = wallNow(zone, now).slice(0, 10);
  const month = today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const firstOfNext = new Date(Date.UTC(y!, m!, 1)).toISOString().slice(0, 10);
  return [
    { label: 'In 1 hour', wall: inAnHour(zone, now) },
    { label: 'Tomorrow, 09:00', wall: `${addDays(today, 1)}T09:00` },
    { label: 'Monday, 09:00', wall: `${nextMonday(today)}T09:00` },
    { label: '1st of next month', wall: `${firstOfNext}T00:00` },
  ];
}

/** Choices for when something comes DOWN — the ends of days, and a week or a month after it went live. */
export function takeDownPresets(zone: string, now: number, goLive: string): DateTimePreset[] {
  const today = wallNow(zone, now).slice(0, 10);
  const sunday = addDays(today, (7 - weekdayOf(today)) % 7);
  const presets: DateTimePreset[] = [
    { label: 'Tonight, 23:59', wall: `${today}T23:59` },
    { label: 'Sunday, 23:59', wall: `${sunday}T23:59` },
  ];
  if (goLive) {
    const start = utcToWallTime(goLive, zone);
    presets.push({ label: '1 week after go-live', wall: `${addDays(start.slice(0, 10), 7)}T${start.slice(11)}` });
    presets.push({ label: '30 days after go-live', wall: `${addDays(start.slice(0, 10), 30)}T${start.slice(11)}` });
  } else {
    presets.push({ label: 'In 1 week', wall: `${addDays(today, 7)}T23:59` });
  }
  // A choice that has already passed (tonight, late in the evening) is no choice, nor is one before the go-live
  // (the form would refuse it); and on a Sunday "Sunday, 23:59" is tonight: offered once.
  const after = goLive ? Math.max(now, Date.parse(goLive)) : now;
  const seen = new Set<string>();
  return presets.filter((p) => {
    const at = wallTimeToUtc(p.wall, zone);
    if (at === null || Date.parse(at) <= after || seen.has(p.wall)) return false;
    seen.add(p.wall);
    return true;
  });
}

/**
 * Where an empty take-down picker opens, and the first day it lets be picked: a week after the go-live (which it
 * must come after), else the usual fresh time.
 */
export function takeDownStart(zone: string, now: number, goLive: string): { seed: string; minDay?: string } {
  if (!goLive) return { seed: defaultWall(zone, now) };
  const start = utcToWallTime(goLive, zone);
  return { seed: `${addDays(start.slice(0, 10), 7)}T${start.slice(11)}`, minDay: start.slice(0, 10) };
}

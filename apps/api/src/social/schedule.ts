import { addDays, localDateOf, weekdayIndex, zonedToInstant, type Ymd } from '../booking/zoned.js';

/**
 * A feed's schedule: the hours of the day (in its time zone) a fetch is due, on its fetch DAYS — every day, every
 * other day, or one day a week. Each hour of a fetch day is a SLOT that runs once: a feed is due when the latest slot
 * at or before now has not been served yet (`lastSlotAt` is older). A server that was down over several slots fetches
 * once on its return, not once per missed slot.
 */
export interface SlotTimes {
  /** The start of the latest slot at or before `now`, or null when there is none in the week before. */
  current: number | null;
  /** The start of the first slot after `now`. */
  next: number;
}

export interface Schedule {
  hours: readonly number[];
  timeZone: string;
  /** 1 = every day, 2 = every other day, 7 = once a week (on `weekday`). */
  days?: number;
  /** 0 = Monday … 6 = Sunday, for a weekly schedule. */
  weekday?: number;
}

/** Whole days since 1970-01-01 for a calendar date — the same count in every time zone, for "every other day". */
const epochDay = (d: Ymd): number => Math.round(Date.UTC(d.y, d.m - 1, d.d) / 86_400_000);

function isFetchDay(date: Ymd, s: Schedule): boolean {
  if (s.days === 7) return weekdayIndex(date) === (s.weekday ?? 0);
  if (s.days === 2) return epochDay(date) % 2 === 0;
  return true;
}

export function slotsAround(now: number, schedule: Schedule): SlotTimes {
  const today = localDateOf(now, schedule.timeZone);
  let current: number | null = null;
  let next = Number.POSITIVE_INFINITY;
  // Eight days either side: a weekly schedule always has a slot behind and one ahead in it.
  for (let offset = -8; offset <= 8; offset += 1) {
    const date = addDays(today, offset);
    if (!isFetchDay(date, schedule)) continue;
    for (const h of schedule.hours) {
      const t = zonedToInstant(date, h * 60, schedule.timeZone);
      if (t <= now) current = current === null || t > current ? t : current;
      else if (t < next) next = t;
    }
  }
  return { current, next: Number.isFinite(next) ? next : now + 86_400_000 };
}

/** Whether a fetch is due now, given when the last scheduled one ran. */
export function isDue(now: number, schedule: Schedule, lastSlotAt: number | null): { due: boolean; slot: number | null; next: number } {
  const { current, next } = slotsAround(now, schedule);
  return { due: current !== null && (lastSlotAt === null || lastSlotAt < current), slot: current, next };
}

import { addDays, localDateOf, zonedToInstant } from '../booking/zoned.js';

/**
 * A feed's schedule: the hours of the day (in its time zone) a fetch is due. Each hour is a SLOT that runs once: a
 * feed is due when the latest slot at or before now has not been served yet (`lastSlotAt` is older). A server that
 * was down over several slots fetches once on its return, not once per missed slot.
 */
export interface SlotTimes {
  /** The start of the latest slot at or before `now`, or null when there is none in the day before. */
  current: number | null;
  /** The start of the first slot after `now`. */
  next: number;
}

export function slotsAround(now: number, hours: readonly number[], timeZone: string): SlotTimes {
  const today = localDateOf(now, timeZone);
  let current: number | null = null;
  let next = Number.POSITIVE_INFINITY;
  for (const offset of [-1, 0, 1, 2]) {
    const date = addDays(today, offset);
    for (const h of hours) {
      const t = zonedToInstant(date, h * 60, timeZone);
      if (t <= now) current = current === null || t > current ? t : current;
      else if (t < next) next = t;
    }
  }
  return { current, next: Number.isFinite(next) ? next : now + 86_400_000 };
}

/** Whether a fetch is due now, given when the last scheduled one ran. */
export function isDue(now: number, hours: readonly number[], timeZone: string, lastSlotAt: number | null): { due: boolean; slot: number | null; next: number } {
  const { current, next } = slotsAround(now, hours, timeZone);
  return { due: current !== null && (lastSlotAt === null || lastSlotAt < current), slot: current, next };
}

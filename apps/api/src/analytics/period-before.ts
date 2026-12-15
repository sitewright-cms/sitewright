import { shiftStatsDay, smallCount, statsDay, STATS_MIN_COUNT, type StatsPrevious, type StatsSmallCount } from '@sitewright/schema';
import type { StatsPeriodDays } from './store.js';

const DAY_MS = 86_400_000;

/** The days of a range, both ends included. */
export function daysIn(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** As many days just before `from`…`to`: 30 days → the 30 days before them. */
export function periodBefore(from: string, to: string): { from: string; to: string; days: number } {
  const days = daysIn(from, to);
  return { from: shiftStatsDay(from, -days), to: shiftStatsDay(from, -1), days };
}

/**
 * The period before, added up from its days (see StatsPrevious). Each day counts as much as the day it is matched
 * with — the day `days` later — has happened: a finished day in full, today by the share of it that has passed (UTC),
 * a day still to come (a viewer ahead of UTC asks up to tomorrow) not at all. Null when the site was not counting
 * yet on the period's first day: a period counted in part would read as growth.
 */
export function previousFigures(
  period: { from: string; to: string; days: number },
  read: StatsPeriodDays,
  opts: { now: Date; filtered: boolean },
): StatsPrevious | null {
  if (read.firstDay === null || read.firstDay > period.from) return null;
  const today = statsDay(opts.now);
  const share = Math.min(1, Math.max(0, (opts.now.getTime() - Date.parse(`${today}T00:00:00Z`)) / DAY_MS));
  const weight = (day: string): number => {
    const matched = shiftStatsDay(day, period.days);
    return matched < today ? 1 : matched > today ? 0 : share;
  };
  const sum = read.days.reduce(
    (t, d) => {
      const w = weight(d.day);
      return { views: t.views + d.views * w, visitors: t.visitors + d.visitors * w, botViews: t.botViews + d.botViews * w, goals: t.goals + d.goals * w };
    },
    { views: 0, visitors: 0, botViews: 0, goals: 0 },
  );
  return {
    from: period.from,
    to: period.to,
    human: { views: Math.round(sum.views), visitors: Math.round(sum.visitors) },
    botViews: Math.round(sum.botViews),
    goals: opts.filtered ? filteredGoals(Math.round(sum.goals), read) : Math.round(sum.goals),
    // Its last day is matched with the range's last: under 1 exactly when the range reaches today.
    prorated: weight(period.to) < 1,
  };
}

/**
 * ★ PRIVACY. A filtered goal total of the period before, under the rules the period's own total follows (see
 * `goalTotal` in engine.ts): never an exact count below the minimum, and none at all when the forms a list of that
 * period leaves out add up to fewer than the minimum — the period's own query lists the other forms, so an exact
 * total would give the small remainder away by subtraction ("5 before" against a listed 3 is 2 hidden; with nothing
 * listed, the total is that remainder: `'few'`). Null, too, when some of its goals were not broken down: no filtered
 * total exists then.
 */
function filteredGoals(goals: number, read: StatsPeriodDays): StatsSmallCount | null {
  if (read.goalsUnplaced > 0) return null;
  if (read.goalsUnlisted > 0 && read.goalsUnlisted < STATS_MIN_COUNT) {
    // Nothing listed: the whole total is the small remainder, "fewer than the minimum" (as goalTotal says it).
    const listed = read.days.reduce((n, d) => n + d.goals, 0) - read.goalsUnlisted;
    return listed > 0 ? null : 'few';
  }
  return smallCount(goals);
}

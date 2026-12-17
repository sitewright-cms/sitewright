import {
  SEARCH_PERFORMANCE_MAX,
  type SearchPerformanceCount,
  type SearchPerformanceDay,
  type SearchPerformanceDetails,
  type SearchPerformanceFigures,
  type SearchPerformanceList,
  type SearchPerformancePeriod,
  type SearchPerformanceRow,
  type SearchSubjectKind,
} from '@sitewright/schema';
import type { BingStat } from './bing.js';
import { alpha2 } from './country-codes.js';
import type { GoogleSearchQuery, GoogleSearchRow } from './google.js';

/**
 * SEARCH DATA, shaped: the period a view covers, and Google's and Bing's answers turned into the same numbers —
 * totals, the period before, a value per day, and the top queries and pages. Pure: no requests here.
 *
 * Days are Pacific (both search engines count them that way).
 *
 * ★ Both search engines report a day or two late. A period that ended "today" would add up fewer reported days than
 * the full period before it, and read as a drop that is not there. So a period ENDS on the newest day the search
 * engine has reported (looking back at most {@link MAX_LAG_DAYS}), and the period before is exactly as long and added
 * up the same way.
 */

export interface SearchPeriod {
  days: SearchPerformancePeriod;
  start: string;
  end: string;
  previous: { start: string; end: string };
}

/** One page of the site, or one search, as the search engine writes it. */
export interface SearchSubject {
  by: SearchSubjectKind;
  key: string;
}

/** What one search engine says about one period, in the shape every view shows; its lists with every row read. */
export interface SearchPerformanceData {
  /** The days actually shown: the period moved back to the newest reported day. */
  period: { start: string; end: string };
  totals: SearchPerformanceFigures;
  previous: SearchPerformanceFigures | null;
  daily: SearchPerformanceDay[];
  queries: SearchPerformanceRow[];
  pages: SearchPerformanceRow[];
  counts: { queries: SearchPerformanceCount; pages: SearchPerformanceCount };
}

/** What one search engine says about one page or search over a period. */
export type SearchDetailsData = Pick<SearchPerformanceDetails, 'totals' | 'previous' | 'trend' | 'list' | 'countries' | 'devices'>;

const DAY_MS = 86_400_000;
const PACIFIC = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The calendar day `at` falls on in Pacific time, YYYY-MM-DD. */
export const pacificDay = (at: Date): string => PACIFIC.format(at);

/** `day` moved by `n` days. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The last `days` days up to `end`, and as many days before them. */
export function periodEnding(days: SearchPerformancePeriod, end: string): SearchPeriod {
  const start = addDays(end, -(days - 1));
  return { days, start, end, previous: { start: addDays(start, -days), end: addDays(start, -1) } };
}

/** The last `days` days up to today (Pacific), and as many days before them. */
export function searchPeriod(days: SearchPerformancePeriod, now: Date): SearchPeriod {
  return periodEnding(days, pacificDay(now));
}

/** How far back a period's end moves to the newest reported day: a quiet site's empty days stay empty days. */
export const MAX_LAG_DAYS = 3;

/** Where a period is expected to end before anything is known about the site: Google's newest day is most often yesterday. */
export const DEFAULT_LAG_DAYS = 1;

/** How many days `end` lies before `day` (both YYYY-MM-DD). */
export const daysBefore = (day: string, end: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${end}T00:00:00Z`)) / DAY_MS);

/** `p` moved back to end on the newest day in `reported` (at most {@link MAX_LAG_DAYS} back). */
export function reportedPeriod(p: SearchPeriod, reported: Iterable<string>): SearchPeriod {
  const floor = addDays(p.end, -MAX_LAG_DAYS);
  let newest = floor;
  for (const d of reported) if (d <= p.end && d > newest) newest = d;
  return newest === p.end ? p : periodEnding(p.days, newest);
}

/** Clicks, impressions and an impression-weighted position sum, as the figures shown. */
function figures(clicks: number, impressions: number, positionSum: number, positionWeight: number): SearchPerformanceFigures {
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: positionWeight > 0 ? positionSum / positionWeight : null,
  };
}

/** One day's numbers, with the impression-weighted position sum where the search engine gives a position. */
interface DayFigures {
  clicks: number;
  impressions: number;
  positionSum: number;
  positionWeight: number;
}

/** One value per day of the period (a day the search engine did not report is a zero); none when it reported none. */
function fillDays(byDay: ReadonlyMap<string, DayFigures>, p: SearchPeriod): SearchPerformanceDay[] {
  if (![...byDay.keys()].some((d) => d >= p.start && d <= p.end)) return [];
  const out: SearchPerformanceDay[] = [];
  for (let day = p.start; day <= p.end; day = addDays(day, 1)) {
    const v = byDay.get(day);
    out.push({ date: day, clicks: v?.clicks ?? 0, impressions: v?.impressions ?? 0 });
  }
  return out;
}

/** The days from `from` to `to`, added up. */
function sumDays(byDay: ReadonlyMap<string, DayFigures>, from: string, to: string): SearchPerformanceFigures {
  let clicks = 0;
  let impressions = 0;
  let positionSum = 0;
  let positionWeight = 0;
  for (const [day, v] of byDay) {
    if (day < from || day > to) continue;
    clicks += v.clicks;
    impressions += v.impressions;
    positionSum += v.positionSum;
    positionWeight += v.positionWeight;
  }
  return figures(clicks, impressions, positionSum, positionWeight);
}

/** The busiest first: clicks, then impressions, then the key, so the order is stable. */
const byClicks = (a: SearchPerformanceRow, b: SearchPerformanceRow): number => b.clicks - a.clicks || b.impressions - a.impressions || a.key.localeCompare(b.key);

/** `rows` as a list: the most clicked first, {@link SEARCH_PERFORMANCE_MAX} at most. */
function listOf(rows: SearchPerformanceRow[]): SearchPerformanceList {
  const kept = rows.filter((r) => r.key).sort(byClicks);
  return { rows: kept.slice(0, SEARCH_PERFORMANCE_MAX), total: Math.min(kept.length, SEARCH_PERFORMANCE_MAX), more: kept.length > SEARCH_PERFORMANCE_MAX };
}

const countOf = ({ total, more }: SearchPerformanceList): SearchPerformanceCount => ({ total, more });

/** One row more than a list holds, so it is known whether Google has further ones. */
const GOOGLE_ROWS = SEARCH_PERFORMANCE_MAX + 1;

const googleRow = (r: GoogleSearchRow): SearchPerformanceRow => ({
  key: r.keys[0] ?? '',
  clicks: r.clicks,
  impressions: r.impressions,
  ctr: r.impressions > 0 ? r.ctr : null,
  position: r.impressions > 0 ? r.position : null,
});

/** Google's countries under their two-letter codes; codes that come to the same one (the unknown) are one row. */
function googleCountries(rows: readonly GoogleSearchRow[]): SearchPerformanceRow[] {
  const byCode = new Map<string, DayFigures>();
  for (const r of rows) {
    const code = alpha2(r.keys[0] ?? '');
    const v = byCode.get(code) ?? { clicks: 0, impressions: 0, positionSum: 0, positionWeight: 0 };
    byCode.set(code, {
      clicks: v.clicks + r.clicks,
      impressions: v.impressions + r.impressions,
      positionSum: v.positionSum + r.position * r.impressions,
      positionWeight: v.positionWeight + r.impressions,
    });
  }
  return [...byCode].map(([key, v]) => ({ key, ...figures(v.clicks, v.impressions, v.positionSum, v.positionWeight) }));
}

/** Google's answer per day. */
function googleDays(rows: readonly GoogleSearchRow[]): Map<string, DayFigures> {
  const byDay = new Map<string, DayFigures>();
  for (const r of rows) {
    const day = r.keys[0];
    if (day) byDay.set(day, { clicks: r.clicks, impressions: r.impressions, positionSum: r.position * r.impressions, positionWeight: r.impressions });
  }
  return byDay;
}

/** The rows Google answers one Search Analytics query with, per query asked (see `googleSearchAnalytics`). */
export type GoogleAsk = (queries: readonly GoogleSearchQuery[]) => Promise<GoogleSearchRow[][]>;

/**
 * Google's numbers for one period. The days — this period's and the one before, with room for Google's delay — say
 * the newest reported day, and the top searches and pages are for the period ending on it. Each round to Google is
 * about a second (measured), so the top searches and pages are asked WITH the days, for the period ending on
 * `expectedEnd` (where this site's last answer ended); only when the days say otherwise is there a second round.
 */
export async function googleReport(ask: GoogleAsk, p: SearchPeriod, expectedEnd: string = addDays(p.end, -DEFAULT_LAG_DAYS)): Promise<SearchPerformanceData> {
  const top = (w: { start: string; end: string }): GoogleSearchQuery[] => [
    { startDate: w.start, endDate: w.end, dimensions: ['query'], rowLimit: GOOGLE_ROWS },
    { startDate: w.start, endDate: w.end, dimensions: ['page'], rowLimit: GOOGLE_ROWS },
  ];
  // ONE round when the period ends where it is expected to: the days, and the top searches and pages over the period
  // ending on the expected day, asked together. The searches and pages wait for the days only when the guess was off.
  const floor = addDays(p.end, -MAX_LAG_DAYS);
  const guess = periodEnding(p.days, expectedEnd < floor ? floor : expectedEnd > p.end ? p.end : expectedEnd);
  const [daily = [], guessedQueries = [], guessedPages = []] = await ask([
    { startDate: addDays(p.previous.start, -MAX_LAG_DAYS), endDate: p.end, dimensions: ['date'], rowLimit: 500 },
    ...top(guess),
  ]);
  const byDay = googleDays(daily);
  const shown = reportedPeriod(p, byDay.keys());
  const [queryRows = [], pageRows = []] = shown.end === guess.end ? [guessedQueries, guessedPages] : await ask(top(shown));
  const queries = listOf(queryRows.map(googleRow));
  const pages = listOf(pageRows.map(googleRow));
  return {
    period: { start: shown.start, end: shown.end },
    totals: sumDays(byDay, shown.start, shown.end),
    previous: sumDays(byDay, shown.previous.start, shown.previous.end),
    daily: fillDays(byDay, shown),
    queries: queries.rows,
    pages: pages.rows,
    counts: { queries: countOf(queries), pages: countOf(pages) },
  };
}

/**
 * Google's numbers for one page or one search over the period `p` (the days the site's own numbers cover), in ONE round:
 * the days of both periods, the searches that led to the page or the pages shown for the search, countries and devices.
 */
export async function googleDetails(ask: GoogleAsk, p: SearchPeriod, subject: SearchSubject): Promise<SearchDetailsData> {
  const only: Pick<GoogleSearchQuery, 'dimensionFilterGroups'> = {
    dimensionFilterGroups: [{ filters: [{ dimension: subject.by, operator: 'equals', expression: subject.key }] }],
  };
  const per = (dimension: 'page' | 'query' | 'country' | 'device'): GoogleSearchQuery => ({ startDate: p.start, endDate: p.end, dimensions: [dimension], ...only, rowLimit: GOOGLE_ROWS });
  const [daily = [], list = [], countries = [], devices = []] = await ask([
    { startDate: p.previous.start, endDate: p.end, dimensions: ['date'], ...only, rowLimit: 500 },
    per(subject.by === 'page' ? 'query' : 'page'),
    per('country'),
    per('device'),
  ]);
  const byDay = googleDays(daily);
  return {
    totals: sumDays(byDay, p.start, p.end),
    previous: sumDays(byDay, p.previous.start, p.previous.end),
    trend: { every: 'day', points: fillDays(byDay, p) },
    list: listOf(list.map(googleRow)),
    countries: listOf(googleCountries(countries)),
    devices: listOf(devices.map(googleRow).map((r) => ({ ...r, key: r.key.toLowerCase() }))).rows,
  };
}

/** The earliest date of a Bing week that overlaps a period starting on `from`: Bing dates a week by one day of it. */
const earliestWeek = (from: string): string => addDays(from, -6);

/**
 * Bing's per-query (or per-page) stats over a period, added up per key. Bing reports these per WEEK, dated by one day
 * of it: a week dated up to six days before the period still overlaps it, and counts.
 */
function bingTop(stats: readonly BingStat[], from: string, to: string): SearchPerformanceList {
  const keys = new Map<string, { clicks: number; impressions: number; positionSum: number; weight: number }>();
  for (const s of stats) {
    if (!s.key || s.date < earliestWeek(from) || s.date > to) continue;
    const k = keys.get(s.key) ?? { clicks: 0, impressions: 0, positionSum: 0, weight: 0 };
    k.clicks += s.clicks;
    k.impressions += s.impressions;
    if (s.position !== null && s.impressions > 0) {
      k.positionSum += s.position * s.impressions;
      k.weight += s.impressions;
    }
    keys.set(s.key, k);
  }
  return listOf([...keys].map(([key, k]) => ({ key, ...figures(k.clicks, k.impressions, k.positionSum, k.weight) })));
}

/**
 * Bing's history, shaped for one period (ending on Bing's newest reported day, as Google's). Bing's site traffic has
 * no position, so the totals have none. The period before is null when Bing keeps no traffic that old (a site added
 * recently).
 */
export function bingData(stats: { daily: readonly BingStat[]; queries: readonly BingStat[]; pages: readonly BingStat[] }, p: SearchPeriod): SearchPerformanceData {
  const byDay = new Map<string, DayFigures>();
  for (const s of stats.daily) {
    const v = byDay.get(s.date) ?? { clicks: 0, impressions: 0, positionSum: 0, positionWeight: 0 };
    byDay.set(s.date, { ...v, clicks: v.clicks + s.clicks, impressions: v.impressions + s.impressions });
  }
  const shown = reportedPeriod(p, byDay.keys());
  const oldest = [...byDay.keys()].sort()[0];
  const queries = bingTop(stats.queries, shown.start, shown.end);
  const pages = bingTop(stats.pages, shown.start, shown.end);
  return {
    period: { start: shown.start, end: shown.end },
    totals: sumDays(byDay, shown.start, shown.end),
    previous: oldest !== undefined && oldest <= shown.previous.start ? sumDays(byDay, shown.previous.start, shown.previous.end) : null,
    daily: fillDays(byDay, shown),
    queries: queries.rows,
    pages: pages.rows,
    counts: { queries: countOf(queries), pages: countOf(pages) },
  };
}

/** A page's address, as Bing lists pages. */
const isAddress = (key: string): boolean => /^(https?:\/\/|\/)/i.test(key);

/**
 * Bing's numbers for one page or one search over the period `p`. `answer`: what Bing answered about it (the searches of the
 * page, or the pages of the search), null when it refused; `history`: every page's weeks, or every search's, which its own totals and weeks
 * come from, so they are the numbers the site's list shows. No period before: the weeks overlap its edge, so two
 * periods would share one.
 */
export function bingDetails(answer: readonly BingStat[] | null, history: readonly BingStat[], p: SearchPeriod, subject: SearchSubject): SearchDetailsData {
  const listed = answer ?? [];
  const inPeriod = (s: BingStat): boolean => s.date >= earliestWeek(p.start) && s.date <= p.end;
  const own = history.filter((s) => s.key === subject.key && inPeriod(s));
  // Bing lists the TOP pages and searches: one it left out there is what its own answer adds up to.
  const weeks = (own.length ? own : listed.filter(inPeriod)).map((s) => ({ ...s, key: subject.key }));
  const [totals] = bingTop(weeks, p.start, p.end).rows;
  const byWeek = new Map<string, SearchPerformanceDay>();
  // Every week Bing reported for the site, so one without this page or search shows as an empty week.
  if (weeks.length) for (const { date } of history) if (date >= earliestWeek(p.start) && date <= p.end) byWeek.set(date, { date, clicks: 0, impressions: 0 });
  for (const s of weeks) {
    const w = byWeek.get(s.date) ?? { date: s.date, clicks: 0, impressions: 0 };
    byWeek.set(s.date, { ...w, clicks: w.clicks + s.clicks, impressions: w.impressions + s.impressions });
  }
  // Bing puts the page in the field it calls `Query`, as in its list of pages. An answer that names no page says nothing.
  const named = subject.by === 'page' ? listed : listed.filter((s) => isAddress(s.key));
  return {
    totals: totals ? { clicks: totals.clicks, impressions: totals.impressions, ctr: totals.ctr, position: totals.position } : figures(0, 0, 0, 0),
    previous: null,
    trend: { every: 'week', points: [...byWeek.values()].sort((a, b) => a.date.localeCompare(b.date)) },
    list: answer === null || (listed.length > 0 && named.length === 0) ? null : bingTop(named, p.start, p.end),
    countries: null,
    devices: null,
  };
}

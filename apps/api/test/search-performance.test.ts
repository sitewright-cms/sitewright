import { describe, expect, it, vi } from 'vitest';
import { COUNTRY_CODES } from '@sitewright/schema';
import { bingDay, bingSubjectStats, type BingStat } from '../src/webmaster/bing.js';
import { alpha2 } from '../src/webmaster/country-codes.js';
import type { GoogleSearchQuery, GoogleSearchRow } from '../src/webmaster/google.js';
import { SearchPerformance, type SearchDataSource } from '../src/webmaster/performance.js';
import { WebmasterError } from '../src/webmaster/request.js';
import { bingData, bingDetails, googleDetails, googleReport, periodEnding, reportedPeriod, searchPeriod, type GoogleAsk, type SearchDetailsData } from '../src/webmaster/search-data.js';

/**
 * Search performance, shaped: the period (Pacific days, as both search engines count them), Google's and Bing's
 * answers turned into the same numbers, and the hour-long cache in front of them.
 */

// 05:00 UTC on the 22nd is still the 21st in California.
const NOW = new Date('2026-10-22T05:00:00Z');

describe('searchPeriod', () => {
  it('ends today in Pacific time, and the period before is as long', () => {
    expect(searchPeriod(28, NOW)).toEqual({ days: 28, start: '2026-09-24', end: '2026-10-21', previous: { start: '2026-08-27', end: '2026-09-23' } });
    expect(searchPeriod(7, new Date('2026-10-22T09:00:00Z'))).toMatchObject({ start: '2026-10-16', end: '2026-10-22' });
  });

  it('counts calendar days across a daylight-saving change', () => {
    // 1 Nov 2026 has 25 hours in California, 8 Mar 2026 has 23.
    expect(searchPeriod(7, new Date('2026-11-04T20:00:00Z'))).toMatchObject({ start: '2026-10-29', end: '2026-11-04', previous: { start: '2026-10-22', end: '2026-10-28' } });
    expect(searchPeriod(7, new Date('2026-03-10T20:00:00Z'))).toMatchObject({ start: '2026-03-04', end: '2026-03-10', previous: { start: '2026-02-25', end: '2026-03-03' } });
  });

  it('moves back to the newest reported day — at most three days, so a quiet site stays quiet', () => {
    const p = searchPeriod(7, NOW); // … 2026-10-21
    expect(reportedPeriod(p, ['2026-10-19', '2026-10-12'])).toMatchObject({ start: '2026-10-13', end: '2026-10-19', previous: { start: '2026-10-06', end: '2026-10-12' } });
    expect(reportedPeriod(p, ['2026-10-21'])).toBe(p);
    expect(reportedPeriod(p, ['2026-10-01'])).toMatchObject({ end: '2026-10-18' });
    expect(reportedPeriod(p, [])).toMatchObject({ end: '2026-10-18' });
  });
});

const g = (key: string, clicks: number, impressions: number, position: number): GoogleSearchRow => ({
  keys: [key],
  clicks,
  impressions,
  ctr: impressions ? clicks / impressions : 0,
  position,
});

describe('googleReport', () => {
  const p = searchPeriod(7, NOW); // 2026-10-15 … 2026-10-21

  /** Google's answers, by the dimension asked for; every query asked is kept, and every round (one `ask`) counted. */
  function google(byDimension: Record<string, GoogleSearchRow[]>) {
    const asked: GoogleSearchQuery[] = [];
    let rounds = 0;
    const ask: GoogleAsk = async (queries) => {
      rounds++;
      asked.push(...queries);
      return queries.map((q) => byDimension[q.dimensions?.[0] ?? ''] ?? []);
    };
    return { ask, asked, rounds: () => rounds };
  }
  const answers = {
    date: [g('2026-10-12', 1, 30, 9), g('2026-10-13', 2, 100, 10), g('2026-10-15', 6, 300, 4), g('2026-10-19', 1, 20, 5)],
    query: [g('roofing windhoek', 5, 50, 3.2), g('roof repair', 3, 350, 8)],
    page: [g('https://www.example.com/', 8, 400, 5)],
  };

  it('asks for the days, searches and pages in ONE round when the period ends where expected', async () => {
    const { ask, asked, rounds } = google(answers);
    const data = await googleReport(ask, p, '2026-10-19');
    expect(rounds()).toBe(1);
    expect(asked.map((q) => [q.dimensions ?? [], q.startDate, q.endDate])).toEqual([
      [['date'], '2026-10-05', '2026-10-21'],
      [['query'], '2026-10-13', '2026-10-19'],
      [['page'], '2026-10-13', '2026-10-19'],
    ]);
    // Google's newest day is the 19th: the week shown ends there, and the week before is added up the same way.
    expect(data.period).toEqual({ start: '2026-10-13', end: '2026-10-19' });
    expect(data.totals).toEqual({ clicks: 9, impressions: 420, ctr: 9 / 420, position: (10 * 100 + 4 * 300 + 5 * 20) / 420 });
    expect(data.previous).toEqual({ clicks: 1, impressions: 30, ctr: 1 / 30, position: 9 });
    expect(data.daily.map((d) => [d.date, d.clicks])).toEqual([
      ['2026-10-13', 2],
      ['2026-10-14', 0],
      ['2026-10-15', 6],
      ['2026-10-16', 0],
      ['2026-10-17', 0],
      ['2026-10-18', 0],
      ['2026-10-19', 1],
    ]);
    expect(data.queries.map((q) => q.key)).toEqual(['roofing windhoek', 'roof repair']);
    expect(data.queries[0]).toEqual({ key: 'roofing windhoek', clicks: 5, impressions: 50, ctr: 0.1, position: 3.2 });
  });

  it('asks for the searches and pages again when Google’s newest day is not the expected one, and shows those', async () => {
    const { ask, asked, rounds } = google(answers);
    // Nothing known: expected yesterday (the 20th); Google's newest is the 19th.
    const data = await googleReport(ask, p);
    expect(rounds()).toBe(2);
    expect(asked.map((q) => [q.dimensions ?? [], q.startDate, q.endDate])).toEqual([
      [['date'], '2026-10-05', '2026-10-21'],
      [['query'], '2026-10-14', '2026-10-20'],
      [['page'], '2026-10-14', '2026-10-20'],
      [['query'], '2026-10-13', '2026-10-19'],
      [['page'], '2026-10-13', '2026-10-19'],
    ]);
    expect(data.period).toEqual({ start: '2026-10-13', end: '2026-10-19' });
  });

  it('keeps an expected day inside the days a period can end on', async () => {
    const early = google({});
    await googleReport(early.ask, p, '2026-09-01'); // before the three days a period moves back at most
    expect(early.asked[1]).toMatchObject({ startDate: '2026-10-12', endDate: '2026-10-18' });
    expect(early.rounds()).toBe(1); // a quiet site: the period ends three days back, as expected
    const late = google({});
    await googleReport(late.ask, p, '2026-12-01');
    expect(late.asked[1]).toMatchObject({ startDate: '2026-10-15', endDate: '2026-10-21' });
  });

  it('reads an empty answer as nothing at all', async () => {
    const data = await googleReport(google({}).ask, p);
    expect(data).toEqual({
      period: { start: '2026-10-12', end: '2026-10-18' },
      totals: { clicks: 0, impressions: 0, ctr: null, position: null },
      previous: { clicks: 0, impressions: 0, ctr: null, position: null },
      daily: [],
      queries: [],
      pages: [],
      counts: { queries: { total: 0, more: false }, pages: { total: 0, more: false } },
    });
  });

  // Google answers at most what it is asked for, so one row more than a list holds tells whether there are further ones.
  it('reads up to 250 searches and pages in the same round, and says when Google has more', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => g(`search ${i}`, 0, 1000 - i, 5));
    const full = google({ ...answers, query: many(251), page: many(250) });
    const data = await googleReport(full.ask, p, '2026-10-19');
    expect(full.rounds()).toBe(1);
    expect(full.asked.slice(1).map((q) => q.rowLimit)).toEqual([251, 251]);
    expect(data.queries).toHaveLength(250);
    expect(data.pages).toHaveLength(250);
    expect(data.counts).toEqual({ queries: { total: 250, more: true }, pages: { total: 250, more: false } });
  });
});

describe('googleDetails', () => {
  const p = periodEnding(7, '2026-10-19'); // 2026-10-13 … 2026-10-19
  const page = 'https://www.example.com/Roofing/';
  const answers: Record<string, GoogleSearchRow[]> = {
    date: [g('2026-10-08', 4, 100, 8), g('2026-10-13', 2, 50, 4), g('2026-10-19', 1, 50, 6)],
    query: [g('roof repair', 0, 20, 7), g('roofing windhoek', 2, 60, 3)],
    page: [g(page, 2, 60, 3), g('https://www.example.com/', 0, 40, 9)],
    country: [g('nam', 3, 80, 5), g('zzz', 0, 5, 9), g('xxx', 0, 15, 5)],
    device: [g('MOBILE', 2, 70, 5), g('DESKTOP', 1, 30, 5)],
  };
  function google() {
    const rounds: GoogleSearchQuery[][] = [];
    const ask: GoogleAsk = async (queries) => {
      rounds.push([...queries]);
      return queries.map((q) => answers[q.dimensions![0]!] ?? []);
    };
    return { ask, rounds };
  }

  it('reads one page in one round: its days against the period before, its searches, countries and devices', async () => {
    const { ask, rounds } = google();
    const d = await googleDetails(ask, p, { by: 'page', key: page });
    expect(rounds).toHaveLength(1);
    expect(rounds[0]!.map((q) => [q.dimensions, q.startDate, q.endDate])).toEqual([
      [['date'], '2026-10-06', '2026-10-19'],
      [['query'], '2026-10-13', '2026-10-19'],
      [['country'], '2026-10-13', '2026-10-19'],
      [['device'], '2026-10-13', '2026-10-19'],
    ]);
    // Every question is about this page only: one without the filter would show the whole site's numbers as the page's.
    for (const q of rounds[0]!) expect(q.dimensionFilterGroups).toEqual([{ filters: [{ dimension: 'page', operator: 'equals', expression: page }] }]);
    expect(d.totals).toEqual({ clicks: 3, impressions: 100, ctr: 0.03, position: 5 });
    expect(d.previous).toEqual({ clicks: 4, impressions: 100, ctr: 0.04, position: 8 });
    expect(d.trend.every).toBe('day');
    expect(d.trend.points).toHaveLength(7);
    expect(d.trend.points[0]).toEqual({ date: '2026-10-13', clicks: 2, impressions: 50 });
    expect(d.list).toMatchObject({ rows: [{ key: 'roofing windhoek' }, { key: 'roof repair' }], total: 2, more: false });
    // Three-letter codes become the two-letter ones; the ones nobody knows are ONE row.
    expect(d.countries!.rows).toEqual([
      { key: 'NA', clicks: 3, impressions: 80, ctr: 3 / 80, position: 5 },
      { key: 'ZZ', clicks: 0, impressions: 20, ctr: 0, position: 6 },
    ]);
    expect(d.devices!.map((r) => r.key)).toEqual(['mobile', 'desktop']);
  });

  it('reads one search the same way, with the pages shown for it', async () => {
    const { ask, rounds } = google();
    const d = await googleDetails(ask, p, { by: 'query', key: 'roofing windhoek' });
    expect(rounds[0]!.map((q) => q.dimensions![0])).toEqual(['date', 'page', 'country', 'device']);
    for (const q of rounds[0]!) expect(q.dimensionFilterGroups![0]!.filters[0]).toEqual({ dimension: 'query', operator: 'equals', expression: 'roofing windhoek' });
    expect(d.list!.rows.map((r) => r.key)).toEqual([page, 'https://www.example.com/']);
  });

  it('knows a three-letter code for every country', () => {
    expect([alpha2('nam'), alpha2('DEU'), alpha2('xkk'), alpha2('zzz'), alpha2('')]).toEqual(['NA', 'DE', 'XK', 'ZZ', 'ZZ']);
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    const known = new Set(letters.flatMap((a) => letters.flatMap((b) => letters.map((c) => alpha2(a + b + c)))));
    expect([...known].filter((c) => c !== 'ZZ').sort()).toEqual([...COUNTRY_CODES].sort());
  });
});

const b = (date: string, key: string, clicks: number, impressions: number, position: number | null = null): BingStat => ({ date, key, clicks, impressions, position });

describe('bingData', () => {
  const p = searchPeriod(7, NOW);

  it('reads Bing’s WCF dates as Pacific days', () => {
    expect(bingDay('/Date(1316156400000-0700)/')).toBe('2011-09-16');
    expect(bingDay('/Date(1792652400000)/')).toBe('2026-10-22'); // 07:00 UTC = midnight Pacific
    for (const bad of ['2026-10-21', '/Date(abc)/', null, 5]) expect(bingDay(bad)).toBeNull();
  });

  it('ends on Bing’s newest day, adds the queries up across the weeks that overlap it, and weights their position', () => {
    const data = bingData(
      {
        daily: [b('2026-10-01', '', 9, 90), b('2026-10-13', '', 1, 20), b('2026-10-19', '', 3, 30), b('2026-10-09', '', 2, 40)],
        queries: [
          b('2026-10-08', 'roofing', 2, 10, 4), // a week dated before the period that still overlaps it
          b('2026-10-15', 'roofing', 1, 30, 8),
          b('2026-10-15', 'gutters', 0, 5, null),
          b('2026-10-05', 'old query', 50, 500, 1), // a week that ended before the period
        ],
        pages: [b('2026-10-15', 'https://www.example.com/', 4, 50, 6)],
      },
      p,
    );
    expect(data.period).toEqual({ start: '2026-10-13', end: '2026-10-19' });
    expect(data.totals).toEqual({ clicks: 4, impressions: 50, ctr: 0.08, position: null });
    expect(data.previous).toEqual({ clicks: 2, impressions: 40, ctr: 0.05, position: null });
    expect(data.daily.map((d) => d.date)).toEqual(['2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18', '2026-10-19']);
    expect(data.queries).toEqual([
      { key: 'roofing', clicks: 3, impressions: 40, ctr: 0.075, position: (4 * 10 + 8 * 30) / 40 },
      { key: 'gutters', clicks: 0, impressions: 5, ctr: 0, position: null },
    ]);
    expect(data.pages[0]!.key).toBe('https://www.example.com/');
  });

  it('has no "before" when Bing keeps no traffic that old', () => {
    expect(bingData({ daily: [b('2026-10-16', '', 1, 10)], queries: [], pages: [] }, p).previous).toBeNull();
  });
});

describe('bingDetails', () => {
  const p = periodEnding(28, '2026-10-19'); // 2026-09-22 … 2026-10-19
  const page = 'https://www.example.com/roofing/';

  it('takes a page’s weeks from Bing’s page history and its searches from the answer about it', () => {
    const history = [
      b('2026-10-01', page, 2, 40, 5),
      b('2026-10-08', 'https://www.example.com/', 9, 90, 1), // a week this page was not shown in
      b('2026-10-15', page, 1, 60, 7),
      b('2026-09-01', page, 50, 500, 1), // before the period
    ];
    const d = bingDetails([b('2026-10-01', 'roofing', 2, 30, 4), b('2026-10-15', 'roofing', 1, 10, 8), b('2026-10-15', 'gutters', 0, 5, null), b('2026-09-01', 'old', 9, 90, 1)], history, p, { by: 'page', key: page });
    expect(d.totals).toEqual({ clicks: 3, impressions: 100, ctr: 0.03, position: (5 * 40 + 7 * 60) / 100 });
    expect(d.trend).toEqual({
      every: 'week',
      points: [
        { date: '2026-10-01', clicks: 2, impressions: 40 },
        { date: '2026-10-08', clicks: 0, impressions: 0 },
        { date: '2026-10-15', clicks: 1, impressions: 60 },
      ],
    });
    expect(d.list).toEqual({
      rows: [
        { key: 'roofing', clicks: 3, impressions: 40, ctr: 0.075, position: 5 },
        { key: 'gutters', clicks: 0, impressions: 5, ctr: 0, position: null },
      ],
      total: 2,
      more: false,
    });
    // Bing gives none of these for one page: not zeros, nothing.
    expect([d.previous, d.countries, d.devices]).toEqual([null, null, null]);
  });

  it('adds up the answer itself for a page Bing’s history leaves out', () => {
    const d = bingDetails([b('2026-10-15', 'roofing', 1, 10, 8), b('2026-10-15', 'gutters', 1, 30, 4)], [b('2026-10-15', 'https://www.example.com/', 9, 90, 1)], p, { by: 'page', key: page });
    expect(d.totals).toEqual({ clicks: 2, impressions: 40, ctr: 0.05, position: 5 });
    expect(d.trend.points).toEqual([{ date: '2026-10-15', clicks: 2, impressions: 40 }]);
  });

  it('lists a search’s pages, and says so when Bing names none of them', () => {
    const history = [b('2026-10-15', 'roofing', 3, 40, 5)];
    expect(bingDetails([b('2026-10-15', page, 3, 40, 5)], history, p, { by: 'query', key: 'roofing' }).list).toMatchObject({ rows: [{ key: page, clicks: 3 }], total: 1 });
    // The answer repeats the search where the page belongs: that is no page, and not "no pages" either.
    expect(bingDetails([b('2026-10-15', 'roofing', 3, 40, 5)], history, p, { by: 'query', key: 'roofing' }).list).toBeNull();
    expect(bingDetails([], history, p, { by: 'query', key: 'roofing' }).list).toEqual({ rows: [], total: 0, more: false });
  });

  it('★ asks about a page or a search as it is, without the quotation marks of Bing’s samples: Bing refuses those', async () => {
    const asked: URL[] = [];
    const io = { fetch: async (url: string) => (asked.push(new URL(url)), { ok: true, status: 200, text: async () => '{"d":[]}' }) };
    await bingSubjectStats('k'.repeat(32), 'https://www.example.com/', { by: 'page', key: `${page}?a=1&b=2` }, io);
    await bingSubjectStats('k'.repeat(32), 'https://www.example.com/', { by: 'query', key: '"roof repair" windhoek' }, io);
    expect(asked.map((u) => u.pathname.split('/').pop())).toEqual(['GetPageQueryStats', 'GetQueryPageStats']);
    expect(asked[0]!.searchParams.get('page')).toBe(`${page}?a=1&b=2`);
    expect(asked[0]!.searchParams.get('siteUrl')).toBe('https://www.example.com/');
    // Bing knows nothing about a page it never showed. That is no data, and says nothing about the site being verified.
    const unknown = { fetch: async () => ({ ok: false, status: 400, text: async () => '{"ErrorCode":11,"Message":"ERROR!!! NotFound"}' }) };
    expect(await bingSubjectStats('k'.repeat(32), 'https://www.example.com/', { by: 'page', key: page }, unknown)).toEqual([]);
    expect(asked[1]!.searchParams.get('query')).toBe('"roof repair" windhoek');
  });

  it('★ a page Bing refuses keeps its own numbers, and its list says nothing', async () => {
    const reply = (status: number, body: string) => ({ fetch: async () => ({ ok: status < 400, status, text: async () => body }) });
    const heard: unknown[] = [];
    const ask = (status: number, body: string) => bingSubjectStats('k'.repeat(32), 'https://www.example.com/', { by: 'page', key: page }, reply(status, body), (how) => heard.push(how));
    // Bing does this for single pages it has just listed itself: "InvalidUrl", or an answer with nothing in it.
    expect(await ask(400, '{"ErrorCode":7,"Message":"ERROR!!! InvalidUrl"}')).toBeNull();
    expect(await ask(200, '')).toBeNull();
    expect(heard).toEqual([{ status: 400, code: 7 }, { status: 200 }]); // for the log
    const d = bingDetails(null, [b('2026-10-15', page, 1, 60, 7)], p, { by: 'page', key: page });
    expect(d.totals).toMatchObject({ clicks: 1, impressions: 60 });
    expect(d.list).toBeNull();
    // Trouble of Bing's own, or with the key, is no answer about the page.
    await expect(ask(503, '')).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(ask(400, '{"ErrorCode":3,"Message":"ERROR!!! InvalidApiKey"}')).rejects.toMatchObject({ kind: 'auth' });
    await expect(ask(400, '{"ErrorCode":8,"Message":"ERROR!!! InvalidParameter"}')).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(ask(400, '{"ErrorCode":1,"Message":"ERROR!!! InternalError"}')).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('SearchPerformance (the cache)', () => {
  const none = { total: 0, more: false };
  const data = {
    period: { start: '2026-09-21', end: '2026-10-18' },
    totals: { clicks: 1, impressions: 2, ctr: 0.5, position: 3 },
    previous: null,
    daily: [],
    queries: [],
    pages: [],
    counts: { queries: none, pages: none },
  };
  const detail: SearchDetailsData = { totals: data.totals, previous: null, trend: { every: 'day', points: [] }, list: { rows: [], ...none }, countries: null, devices: null };
  const source = (read: SearchDataSource['read'], over: Partial<SearchDataSource> = {}): SearchDataSource => ({
    service: 'google',
    siteUrl: 'https://www.example.com/',
    accountId: 'sa@x.iam.gserviceaccount.com',
    read,
    details: async () => detail,
    ...over,
  });

  it('asks once per hour, and once for requests that arrive together', async () => {
    let now = NOW;
    const read = vi.fn(async () => data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => now });
    const [a, b2] = await Promise.all([perf.view('p1', 'x', 'google', 28), perf.view('p1', 'x', 'google', 28)]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(a).toBe(b2);
    // The days shown are the ones the search engine's answer covers.
    expect(a).toMatchObject({ service: 'google', period: { days: 28, start: '2026-09-21', end: '2026-10-18' }, totals: data.totals, fetchedAt: NOW.toISOString() });
    now = new Date(NOW.getTime() + 59 * 60_000);
    await perf.view('p1', 'x', 'google', 28);
    expect(read).toHaveBeenCalledTimes(1);
    now = new Date(NOW.getTime() + 61 * 60_000);
    await perf.view('p1', 'x', 'google', 28);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tells the next read of the site where its last answer ended, so Google is asked in one round', async () => {
    const read = vi.fn<SearchDataSource['read']>(async () => data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => NOW });
    await perf.view('p1', 'x', 'google', 28);
    expect(read.mock.calls[0]![1]).toBeUndefined(); // nothing known yet
    await perf.view('p1', 'x', 'google', 7);
    // The 28 days ended on the 18th, three days before today (the 21st in California): so will the 7.
    expect(read.mock.calls[1]![1]).toBe('2026-10-18');
    await perf.view('p2', 'x', 'google', 7);
    expect(read.mock.calls[2]![1]).toBeUndefined(); // another project's site is not this one
  });

  it('remembers a bounded number of sites’ delays', async () => {
    const read = vi.fn<SearchDataSource['read']>(async () => data);
    const perf = new SearchPerformance({ sources: async (projectId) => [source(read, { siteUrl: `https://${projectId}.example/` })], now: () => NOW, maxEntries: 2 });
    for (const p of ['p1', 'p2', 'p3']) await perf.view(p, 'x', 'google', 28);
    await perf.view('p1', 'x', 'google', 7);
    expect(read.mock.calls.at(-1)![1]).toBeUndefined(); // p1's went to make room
    await perf.view('p3', 'x', 'google', 7);
    expect(read.mock.calls.at(-1)![1]).toBe('2026-10-18');
  });

  it('never reuses an answer for another period, URL or account', async () => {
    const read = vi.fn(async () => data);
    let over: Partial<SearchDataSource> = {};
    const perf = new SearchPerformance({ sources: async () => [source(read, over)], now: () => NOW });
    await perf.view('p1', 'x', 'google', 28);
    await perf.view('p1', 'x', 'google', 7);
    over = { siteUrl: 'https://new.example.com/' };
    await perf.view('p1', 'x', 'google', 7);
    over = { siteUrl: 'https://new.example.com/', accountId: 'other@x.iam.gserviceaccount.com' };
    await perf.view('p1', 'x', 'google', 7);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('remembers a refusal for two minutes, then asks again — and an answer then replaces it', async () => {
    let now = NOW;
    const read = vi.fn<SearchDataSource['read']>().mockRejectedValueOnce(new Error('down')).mockResolvedValue(data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => now });
    await expect(perf.view('p1', 'x', 'google', 28)).rejects.toThrow('down');
    await expect(perf.view('p1', 'x', 'google', 28)).rejects.toThrow('down');
    expect(read).toHaveBeenCalledTimes(1); // the second viewer did not ask a search engine that is down
    now = new Date(NOW.getTime() + 2 * 60_000 + 1);
    expect(await perf.view('p1', 'x', 'google', 28)).toMatchObject({ totals: data.totals });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('answers null for a search engine without data, and lists the ones with data', async () => {
    const perf = new SearchPerformance({ sources: async () => [source(async () => data, { service: 'bing' })], now: () => NOW });
    expect(await perf.view('p1', 'x', 'google', 28)).toBeNull();
    expect(await perf.available('p1', 'x')).toEqual({ services: ['bing'] });
  });

  it('keeps a bounded number of answers, dropping the oldest', async () => {
    const read = vi.fn(async () => data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => NOW, maxEntries: 2 });
    await perf.view('p1', 'x', 'google', 7);
    await perf.view('p2', 'x', 'google', 7);
    await perf.view('p3', 'x', 'google', 7);
    await perf.view('p1', 'x', 'google', 7); // dropped: asked again
    await perf.view('p3', 'x', 'google', 7); // kept
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('forgets a deleted project’s answers, refusals and lag, and only that project’s', async () => {
    const read = vi.fn<SearchDataSource['read']>(async () => data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => NOW });
    await perf.view('p1', 'x', 'google', 28);
    await perf.view('p10', 'x', 'google', 28); // a prefix of another id is not the same project
    read.mockRejectedValueOnce(new Error('down'));
    await expect(perf.view('p1', 'x', 'google', 7)).rejects.toThrow('down');
    expect(read.mock.calls.at(-1)![1]).toBe('2026-10-18'); // p1's lag was known
    perf.forgetProject('p1');
    await perf.view('p1', 'x', 'google', 28); // asked again…
    expect(read.mock.calls.at(-1)![1]).toBeUndefined(); // …with no lag remembered
    await perf.view('p1', 'x', 'google', 7); // the refusal is forgotten too
    await perf.view('p10', 'x', 'google', 28); // still kept
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('drops expired answers and refusals when it stores a new one, instead of keeping them until it overflows', async () => {
    let now = NOW;
    const read = vi.fn<SearchDataSource['read']>().mockRejectedValueOnce(new Error('down')).mockResolvedValue(data);
    const perf = new SearchPerformance({ sources: async () => [source(read)], now: () => now });
    const kept = (perf as unknown as { views: { answers: Map<string, unknown>; failures: Map<string, unknown> } }).views;
    await expect(perf.view('p1', 'x', 'google', 7)).rejects.toThrow('down');
    await perf.view('p2', 'x', 'google', 28);
    expect([kept.answers.size, kept.failures.size]).toEqual([1, 1]);
    now = new Date(NOW.getTime() + 61 * 60_000);
    await perf.view('p3', 'x', 'google', 28);
    expect([...kept.answers.keys()].map((k) => k.split('\n')[0])).toEqual(['p3']);
    expect(kept.failures.size).toBe(0);
  });

  describe('one page or one search', () => {
    const row = (key: string) => ({ key, clicks: 1, impressions: 2, ctr: 0.5, position: 3 });
    const listed = { ...data, pages: [row('https://www.example.com/Roofing/')], queries: [row('roofing windhoek')] };
    const make = (over: Partial<SearchDataSource> = {}, now: () => Date = () => NOW) => {
      const read = vi.fn<SearchDataSource['read']>(async () => listed);
      const details = vi.fn<SearchDataSource['details']>(async () => detail);
      return { read, details, perf: new SearchPerformance({ sources: async () => [source(read, { details, ...over })], now }) };
    };

    it('covers the days the site’s own numbers cover, and is asked for once an hour', async () => {
      let now = NOW;
      const { read, details, perf } = make({}, () => now);
      const subject = { by: 'query', key: 'roofing windhoek' } as const;
      const [a, b2] = await Promise.all([perf.detailsOf('p1', 'x', 'google', 28, subject), perf.detailsOf('p1', 'x', 'google', 28, subject)]);
      expect(a).toMatchObject({ service: 'google', by: 'query', key: 'roofing windhoek', period: { days: 28, start: '2026-09-21', end: '2026-10-18' }, totals: detail.totals });
      expect(a).toBe(b2);
      expect(details.mock.calls).toEqual([[periodEnding(28, '2026-10-18'), subject]]);
      await perf.view('p1', 'x', 'google', 28);
      expect(read).toHaveBeenCalledTimes(1); // the site's own numbers are the kept ones
      now = new Date(NOW.getTime() + 61 * 60_000);
      await perf.detailsOf('p1', 'x', 'google', 28, subject);
      expect(details).toHaveBeenCalledTimes(2);
    });

    it('never takes one page’s answer for another page, search or period', async () => {
      const { details, perf } = make();
      await perf.detailsOf('p1', 'x', 'google', 28, { by: 'page', key: 'https://www.example.com/a' });
      await perf.detailsOf('p1', 'x', 'google', 28, { by: 'page', key: 'https://www.example.com/b' });
      await perf.detailsOf('p1', 'x', 'google', 28, { by: 'query', key: 'https://www.example.com/a' });
      expect(details).toHaveBeenCalledTimes(3);
    });

    it('asks the way the search engine writes the page or search', async () => {
      const { details, perf } = make();
      const asked = async (by: 'page' | 'query', key: string) => {
        await perf.detailsOf('p1', 'x', 'google', 28, { by, key });
        return details.mock.calls.at(-1)![1].key;
      };
      expect(await asked('page', '/Roofing')).toBe('https://www.example.com/Roofing/'); // a path, without its slash
      expect(await asked('page', 'https://www.example.com/Roofing')).toBe('https://www.example.com/Roofing/');
      expect(await asked('query', ' Roofing  Windhoek ')).toBe('roofing windhoek');
      expect(details).toHaveBeenCalledTimes(2);
      expect(await asked('page', '/roofing/')).toBe('https://www.example.com/roofing/'); // capitals count in an address
      expect(await asked('page', '/dächer/')).toBe('https://www.example.com/d%C3%A4cher/');
      expect(await asked('query', 'New Roof')).toBe('new roof'); // not in the list: search engines write lower case
    });

    it('asks the search engine nothing more while it limits requests, whichever project asks — but only then', async () => {
      const subject = (key: string) => ({ by: 'query', key }) as const;
      let now = NOW;
      const limited = make({}, () => now);
      limited.details.mockRejectedValueOnce(new WebmasterError('slow down', 'rate'));
      await expect(limited.perf.detailsOf('p1', 'x', 'google', 28, subject('a'))).rejects.toThrow('slow down');
      await expect(limited.perf.detailsOf('p1', 'x', 'google', 28, subject('b'))).rejects.toThrow('slow down');
      // It limits the platform's one account: another project's numbers would be refused too, and make it last longer.
      await expect(limited.perf.view('p2', 'x', 'google', 28)).rejects.toThrow('slow down');
      expect([limited.details.mock.calls.length, limited.read.mock.calls.length]).toEqual([1, 1]);
      expect(await limited.perf.view('p1', 'x', 'google', 28)).not.toBeNull(); // what is kept is still shown
      now = new Date(NOW.getTime() + 2 * 60_000 + 1);
      expect(await limited.perf.detailsOf('p1', 'x', 'google', 28, subject('b'))).not.toBeNull();
      const odd = make();
      odd.details.mockRejectedValueOnce(new WebmasterError('HTTP 400', 'unavailable'));
      await expect(odd.perf.detailsOf('p1', 'x', 'google', 28, subject('a'))).rejects.toThrow('HTTP 400');
      await odd.perf.detailsOf('p1', 'x', 'google', 28, subject('b'));
      expect(odd.details).toHaveBeenCalledTimes(2);
    });

    it('limits the new pages and searches a project, and all projects together, can ask about in a minute', async () => {
      let now = NOW;
      const { details, perf } = make({}, () => now);
      const ask = (project: string, key: string) => perf.detailsOf(project, 'x', 'google', 28, { by: 'query', key });
      for (let i = 0; i < 30; i++) await ask('p1', `search ${i}`);
      await expect(ask('p1', 'one more')).rejects.toMatchObject({ kind: 'rate' });
      await ask('p1', 'search 3'); // kept: costs nothing
      for (const p of ['p2', 'p3']) for (let i = 0; i < 30; i++) await ask(p, `search ${i}`); // the others are not held up by p1
      await expect(ask('p4', 'a')).rejects.toMatchObject({ kind: 'rate' });
      expect(details).toHaveBeenCalledTimes(90);
      now = new Date(NOW.getTime() + 60_000); // the next minute, not two later: it was the platform that said no
      await ask('p1', 'one more');
      expect(details).toHaveBeenCalledTimes(91);
    });

    it('is null without data at the search engine, and forgotten with its project', async () => {
      const { details, perf } = make();
      const subject = { by: 'query', key: 'a' } as const;
      expect(await perf.detailsOf('p1', 'x', 'bing', 28, subject)).toBeNull();
      await perf.detailsOf('p1', 'x', 'google', 28, subject);
      perf.forgetProject('p1');
      await perf.detailsOf('p1', 'x', 'google', 28, subject);
      expect(details).toHaveBeenCalledTimes(2);
    });
  });
});

import type { SearchPerformanceAvailability, SearchPerformanceDetails, SearchPerformancePeriod, SearchPerformanceView, WebmasterService } from '@sitewright/schema';
import { WebmasterError } from './request.js';
import { addDays, daysBefore, periodEnding, searchPeriod, type SearchDetailsData, type SearchPerformanceData, type SearchPeriod, type SearchSubject } from './search-data.js';

/**
 * SEARCH PERFORMANCE — a project's search numbers from the platform's Google and Bing accounts, for the Statistics
 * tab. The search engines are asked on demand, and an answer is kept for an hour: their data moves once a day at
 * most, and every viewer of a project would otherwise ask again. Two requests for the same answer while it is being
 * fetched share one round of requests. A refusal is remembered for a couple of minutes too: a search engine that is
 * down or limiting requests is not asked again by every viewer and every period switch meanwhile.
 *
 * Answers hold every row read (`SEARCH_PERFORMANCE_MAX`), so a longer list costs no further request: the routes cut
 * them to what was asked for. One page's or one search's numbers are asked for only when someone opens it.
 */

/** One search engine a project's site has data at (switched on and verified there), and what reads it. */
export interface SearchDataSource {
  service: WebmasterService;
  siteUrl: string;
  /** The account that verified it: an answer is never reused for another account. */
  accountId: string;
  /** `expectedEnd`: the day the period most likely ends on (Google asks in one round when it does). */
  read: (period: SearchPeriod, expectedEnd?: string) => Promise<SearchPerformanceData>;
  /** One page's or one search's numbers over a period whose days are known. */
  details: (period: SearchPeriod, subject: SearchSubject) => Promise<SearchDetailsData>;
}

export interface SearchPerformanceDeps {
  sources: (projectId: string, rawSiteUrl: string | null | undefined) => Promise<SearchDataSource[]>;
  now?: () => Date;
  ttlMs?: number;
  maxEntries?: number;
}

const TTL_MS = 60 * 60_000;
const FAILURE_TTL_MS = 2 * 60_000;
/** Mostly a few KB each, about 75 KB for a site with every list full: 10 MB or so at the very most, per kind of answer. */
const MAX_ENTRIES = 150;
/**
 * New pages and searches asked about per minute. Anyone who reads a project can ask about any address, each is four
 * requests to Google, and Google counts what the platform's ONE account asks for every project (1,200 a minute).
 */
const DETAILS_PER_MINUTE = { project: 30, account: 90 };

/** Drops the oldest entries over `max` (a Map keeps insertion order). */
function cut(map: Map<string, unknown>, max: number): void {
  for (const old of map.keys()) {
    if (map.size <= max) break;
    map.delete(old);
  }
}

/** Answers kept for a while by key, refusals for a shorter one, and one request for everyone who asks meanwhile. */
class KeptAnswers<T> {
  private readonly answers = new Map<string, { at: number; value: T }>();
  private readonly running = new Map<string, Promise<T>>();
  private readonly failures = new Map<string, { at: number; error: unknown }>();

  /** `limited`: the accounts a search engine is limiting right now. It limits the ACCOUNT, so every kind of answer shares it. */
  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly limited: Map<string, { at: number; error: unknown }>,
  ) {}

  /**
   * The answer for `key`: the kept one, the one being asked for, or a new one from `ask`. `mayAsk` runs before a new one
   * and throws when it must not be asked for now, which is not remembered as the search engine's refusal.
   */
  async get(key: string, account: string, now: number, ask: () => Promise<T>, mayAsk?: () => void): Promise<T> {
    const kept = this.answers.get(key);
    if (kept && now - kept.at < this.ttlMs) return kept.value;
    for (const failed of [this.failures.get(key), this.limited.get(account)]) {
      if (failed && now - failed.at < FAILURE_TTL_MS) throw failed.error;
    }
    const inFlight = this.running.get(key);
    if (inFlight) return inFlight;
    mayAsk?.();
    const work = ask()
      .then(
        (value) => {
          this.failures.delete(key);
          this.dropExpired(now);
          this.answers.delete(key);
          this.answers.set(key, { at: now, value });
          cut(this.answers, this.maxEntries);
          return value;
        },
        (error: unknown) => {
          this.dropExpired(now);
          if (error instanceof WebmasterError && error.kind === 'rate') {
            this.limited.set(account, { at: now, error });
            cut(this.limited, this.maxEntries);
          } else {
            this.failures.delete(key);
            this.failures.set(key, { at: now, error });
            cut(this.failures, this.maxEntries);
          }
          throw error;
        },
      )
      .finally(() => this.running.delete(key));
    this.running.set(key, work);
    return work;
  }

  /** Forgets every key that starts with `prefix`. */
  forget(prefix: string): void {
    for (const kept of [this.answers, this.failures]) {
      for (const key of kept.keys()) if (key.startsWith(prefix)) kept.delete(key);
    }
  }

  /** Drops what is past its time, so stale answers do not sit in memory until the overflow pushes them out. */
  private dropExpired(now: number): void {
    for (const [key, a] of this.answers) if (now - a.at >= this.ttlMs) this.answers.delete(key);
    for (const [key, f] of this.failures) if (now - f.at >= FAILURE_TTL_MS) this.failures.delete(key);
  }
}

/** A page's address without its closing slash, and a search as search engines write it: how near misses are found. */
const pageForm = (url: string): string => url.replace(/\/$/, '');
const queryForm = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * `subject` as the search engine writes it: it matches a page or search exactly, so one typed a little differently (a
 * path, a missing closing slash, capitals) would read as one without any numbers. Looked up in the site's own lists.
 */
function asListed({ by, key }: SearchSubject, view: SearchPerformanceView): SearchSubject {
  const rows = by === 'page' ? view.pages : view.queries;
  if (rows.some((r) => r.key === key)) return { by, key };
  if (by === 'query') return { by, key: rows.find((r) => queryForm(r.key) === queryForm(key))?.key ?? queryForm(key) };
  // In a URL's own spelling (`ü` as `%C3%BC`), which is how search engines list addresses.
  const href = new URL(key, view.siteUrl).href;
  return { by, key: rows.find((r) => pageForm(r.key) === pageForm(href))?.key ?? (key.startsWith('/') ? href : key) };
}

/** The account a search engine counts requests for, whichever project they are about. */
const accountOf = (source: SearchDataSource): string => `${source.service}\n${source.accountId}`;

export class SearchPerformance {
  private readonly views: KeptAnswers<SearchPerformanceView>;
  private readonly details: KeptAnswers<SearchPerformanceDetails>;
  /** New details asked for in the current minute, per project and per account. */
  private readonly asked = { minute: 0, counts: new Map<string, number>() };
  /** How many days each site's search engine reports late, as its last answer showed: where the next period ends. */
  private readonly lags = new Map<string, number>();

  constructor(private readonly deps: SearchPerformanceDeps) {
    const max = deps.maxEntries ?? MAX_ENTRIES;
    const limited = new Map<string, { at: number; error: unknown }>();
    this.views = new KeptAnswers(deps.ttlMs ?? TTL_MS, max, limited);
    this.details = new KeptAnswers(deps.ttlMs ?? TTL_MS, max, limited);
  }

  /** Counts one more page or search asked about, or refuses it: see {@link DETAILS_PER_MINUTE}. */
  private countDetails(projectId: string, account: string, now: number): void {
    const minute = Math.floor(now / 60_000);
    if (minute !== this.asked.minute) {
      this.asked.minute = minute;
      this.asked.counts.clear();
    }
    const limits: Array<[who: string, max: number]> = [
      [`project ${projectId}`, DETAILS_PER_MINUTE.project],
      [`account ${account}`, DETAILS_PER_MINUTE.account],
    ];
    for (const [who, max] of limits) {
      if ((this.asked.counts.get(who) ?? 0) >= max) throw new WebmasterError('More new pages and searches were asked about than the platform allows a minute', 'rate');
    }
    for (const [who] of limits) this.asked.counts.set(who, (this.asked.counts.get(who) ?? 0) + 1);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** Forgets everything kept for a project (answers, refusals, its sites' lag): it was deleted, and they would otherwise wait for the overflow. */
  forgetProject(projectId: string): void {
    const prefix = `${projectId}\n`;
    this.views.forget(prefix);
    this.details.forget(prefix);
    for (const key of this.lags.keys()) if (key.startsWith(prefix)) this.lags.delete(key);
  }

  private async source(projectId: string, rawSiteUrl: string | null | undefined, service: WebmasterService): Promise<SearchDataSource | undefined> {
    return (await this.deps.sources(projectId, rawSiteUrl)).find((s) => s.service === service);
  }

  /** Which search engines have data for the site. Asks no search engine. */
  async available(projectId: string, rawSiteUrl: string | null | undefined): Promise<SearchPerformanceAvailability> {
    return { services: (await this.deps.sources(projectId, rawSiteUrl)).map((s) => s.service) };
  }

  /** The numbers for the last `days` days; null when the site has no data at `service`. Throws what the search engine refused with. */
  async view(projectId: string, rawSiteUrl: string | null | undefined, service: WebmasterService, days: SearchPerformancePeriod): Promise<SearchPerformanceView | null> {
    const source = await this.source(projectId, rawSiteUrl, service);
    return source ? this.viewOf(projectId, source, days) : null;
  }

  private viewOf(projectId: string, source: SearchDataSource, days: SearchPerformancePeriod): Promise<SearchPerformanceView> {
    const now = this.now();
    const { service, siteUrl, accountId } = source;
    const period = searchPeriod(days, now);
    const key = [projectId, service, days, siteUrl, accountId, period.end].join('\n');
    const site = [projectId, service, siteUrl, accountId].join('\n');
    return this.views.get(key, accountOf(source), now.getTime(), async () => {
      const lag = this.lags.get(site);
      const { period: shown, ...figures } = await source.read(period, lag === undefined ? undefined : addDays(period.end, -lag));
      this.lags.delete(site);
      this.lags.set(site, daysBefore(period.end, shown.end));
      cut(this.lags, this.deps.maxEntries ?? MAX_ENTRIES);
      return { service, siteUrl, period: { days, start: shown.start, end: shown.end }, ...figures, fetchedAt: now.toISOString() };
    });
  }

  /**
   * One page's or one search's numbers, for the same days as the site's own (asked for first, when they are not kept):
   * the two are read side by side. Null when the site has no data at `service`; throws what the search engine refused with.
   */
  async detailsOf(
    projectId: string,
    rawSiteUrl: string | null | undefined,
    service: WebmasterService,
    days: SearchPerformancePeriod,
    subject: SearchSubject,
  ): Promise<SearchPerformanceDetails | null> {
    const source = await this.source(projectId, rawSiteUrl, service);
    if (!source) return null;
    const view = await this.viewOf(projectId, source, days);
    const now = this.now();
    const asked = asListed(subject, view);
    const site = [projectId, service, source.siteUrl, source.accountId].join('\n');
    return this.details.get(
      [site, view.period.start, view.period.end, asked.by, asked.key].join('\n'),
      accountOf(source),
      now.getTime(),
      async () => ({
        service,
        siteUrl: source.siteUrl,
        ...asked,
        period: view.period,
        ...(await source.details(periodEnding(days, view.period.end), asked)),
        fetchedAt: now.toISOString(),
      }),
      () => this.countDetails(projectId, accountOf(source), now.getTime()),
    );
  }
}

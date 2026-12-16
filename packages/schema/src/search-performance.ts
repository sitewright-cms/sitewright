import type { WebmasterService } from './webmaster.js';

/**
 * SEARCH PERFORMANCE — how a project's site does in Google and Bing search: clicks, impressions (how often it was
 * shown), click-through rate and average position, per day and for the top queries and pages. Read from the
 * platform's own Search Console and Bing Webmaster accounts once the site is verified there (the Search engines
 * tile), so the client needs no account of their own. Anyone who can read the project can see it.
 */

/** The periods offered, in days, ending today. */
export const SEARCH_PERFORMANCE_PERIODS = [7, 28, 90] as const;
export type SearchPerformancePeriod = (typeof SEARCH_PERFORMANCE_PERIODS)[number];

/** How many queries and pages are listed unless more are asked for. */
export const SEARCH_PERFORMANCE_TOP = 25;
/** The most rows of one list that are read from a search engine, and so the most that can be asked for. */
export const SEARCH_PERFORMANCE_MAX = 250;
/** The longest page address or search that can be asked about. */
export const SEARCH_SUBJECT_MAX_LENGTH = 2048;

/** One set of numbers: a whole period, one day, or one query or page in it. */
export interface SearchPerformanceFigures {
  clicks: number;
  impressions: number;
  /** clicks / impressions, 0..1; null with no impressions. */
  ctr: number | null;
  /** Average position in the results (1 = first); null when the search engine gives none. */
  position: number | null;
}

export interface SearchPerformanceDay {
  /** YYYY-MM-DD. */
  date: string;
  clicks: number;
  impressions: number;
}

export interface SearchPerformanceRow extends SearchPerformanceFigures {
  /** The search query, the page's URL, the country (ISO 3166-1 alpha-2, `ZZ` unknown) or the device (`desktop`, `mobile`, `tablet`). */
  key: string;
}

/** How long a list is, whatever part of it an answer carries. */
export interface SearchPerformanceCount {
  /** The rows read from the search engine: at most {@link SEARCH_PERFORMANCE_MAX}. */
  total: number;
  /** The search engine has more rows than were read. */
  more: boolean;
}

/** A list, the most clicked first: the first rows of it, and how long it is. */
export interface SearchPerformanceList extends SearchPerformanceCount {
  rows: SearchPerformanceRow[];
}

/** Which search engines a project's site has data at: switched on and verified for its current Production URL. */
export interface SearchPerformanceAvailability {
  services: WebmasterService[];
}

export interface SearchPerformanceView {
  service: WebmasterService;
  /** The registered address the numbers are for. */
  siteUrl: string;
  /**
   * The days shown, inclusive. It ends on the newest day the search engine has reported (they report a day or two
   * late), so it never adds up fewer reported days than the period before it.
   */
  period: { days: SearchPerformancePeriod; start: string; end: string };
  totals: SearchPerformanceFigures;
  /** The same numbers for as many days before; null when the search engine keeps no data that old (Bing). */
  previous: SearchPerformanceFigures | null;
  daily: SearchPerformanceDay[];
  queries: SearchPerformanceRow[];
  pages: SearchPerformanceRow[];
  /** How many queries and pages there are in all: `queries` and `pages` are the first of them. */
  counts: { queries: SearchPerformanceCount; pages: SearchPerformanceCount };
  /** When the platform asked the search engine; answers are kept for a while. */
  fetchedAt: string;
}

/** What a closer look is at: one page of the site, or one search. */
export type SearchSubjectKind = 'page' | 'query';

/** One page's numbers, or one search's: over time, and the searches that led to it or the pages shown for it. */
export interface SearchPerformanceDetails {
  service: WebmasterService;
  siteUrl: string;
  by: SearchSubjectKind;
  /** The page's URL, or the search. */
  key: string;
  /** The same days the site's own numbers are for. */
  period: { days: SearchPerformancePeriod; start: string; end: string };
  totals: SearchPerformanceFigures;
  /** The same numbers for as many days before; null when the search engine gives none for a single page or search (Bing). */
  previous: SearchPerformanceFigures | null;
  /** Clicks and impressions per day (Google) or per week, each dated by one of its days (Bing). */
  trend: { every: 'day' | 'week'; points: SearchPerformanceDay[] };
  /**
   * For a page, the searches it was shown for. Google leaves out searches made by few people, so they can add up to less than
   * `totals`. For a search, the pages shown; each counts its own impression, so they can add up to more. Null when the
   * search engine does not name them.
   */
  list: SearchPerformanceList | null;
  /** Null when the search engine does not give countries (Bing). */
  countries: SearchPerformanceList | null;
  /** Null when the search engine does not give devices (Bing). */
  devices: SearchPerformanceRow[] | null;
  fetchedAt: string;
}

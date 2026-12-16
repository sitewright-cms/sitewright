import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { SEARCH_PERFORMANCE_PERIODS, type SearchPerformancePeriod, type WebmasterService } from '@sitewright/schema';
import { api } from '../../api';
import { httpHref } from '../../lib/external-href';
import { accentChip, glassCard, gradientHover, gradientSurface } from '../../theme';
import { Panel } from './Breakdowns';
import { SearchDetails, type SearchSubject } from './SearchDetails';
import { ENGINE, Figures, pathOf, SearchChart, SearchSkeleton, SourceNote, TopTable } from './search-performance-parts';
import { useAnswer } from './use-answer';

/**
 * SEARCH PERFORMANCE — how the site does in Google and Bing search, from the platform's own Search Console and Bing
 * Webmaster accounts (verified in Website settings → Search engines): clicks, impressions, click-through rate and
 * average position, per day and for the top searches and pages, against the period before. A click on a page or a
 * search opens a closer look at it. The client sees it too.
 */

/** The period the view opens on (the Statistics tab asks for it ahead, so it is ready when the view opens). */
export const SEARCH_PERFORMANCE_DEFAULT_DAYS: SearchPerformancePeriod = 28;

export function SearchPerformanceView({ projectId, services }: { projectId: string; services: WebmasterService[] }) {
  const [service, setService] = useState<WebmasterService>(services[0] ?? 'google');
  const [days, setDays] = useState<SearchPerformancePeriod>(SEARCH_PERFORMANCE_DEFAULT_DAYS);
  const { answer: view, error, loading: siteLoading } = useAnswer(useCallback(() => api.getSearchPerformance(projectId, service, days), [projectId, service, days]));

  // The pages and searches opened, each from the one before it (`from`: the button pressed there); none: the site's own
  // numbers. All of them stay in place behind the last one, so going back finds the rows, the order and the place as they were.
  const [path, setPath] = useState<Array<{ subject: SearchSubject; from: HTMLElement }>>([]);
  const [closerLoading, setCloserLoading] = useState(false);
  const open = (subject: SearchSubject, from: HTMLElement) => setPath([...path, { subject, from }]);
  const loading = path.length ? closerLoading : siteLoading;

  // Going back moves the focus to the button that opened what closed; to the view's title when its row is gone (another
  // period lists other rows). What opens takes the focus itself.
  const title = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const back = () => {
    returnTo.current = path.at(-1)?.from ?? null;
    setPath(path.slice(0, -1));
  };
  useEffect(() => {
    const from = returnTo.current;
    returnTo.current = null;
    if (from) (from.isConnected ? from : title.current)?.focus();
  }, [path]);

  // A search engine that stopped having data (switched off) is not kept selected.
  useEffect(() => {
    if (services.length && !services.includes(service)) setService(services[0]!);
  }, [services, service]);

  const empty = view && view.totals.impressions === 0 && view.daily.length === 0;
  return (
    <section className={`${glassCard} overflow-hidden`} aria-labelledby="search-performance-heading">
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-200/70 bg-slate-100/70 px-5 py-3 dark:border-slate-700/70 dark:bg-white/10">
        <span className={accentChip} aria-hidden>
          <Search className="h-4 w-4" />
        </span>
        <h2 ref={title} tabIndex={-1} id="search-performance-heading" className="text-sm font-bold uppercase tracking-wide text-slate-700 outline-none dark:text-slate-200">
          Search performance
        </h2>
        {/* On a phone the line goes under the title, so the spinner keeps its place beside it. */}
        <span className="text-sm text-slate-500 max-sm:order-last max-sm:basis-full dark:text-slate-400">How often the site is shown and clicked in search results</span>
        {/* The search engines take a second or two to answer: the title bar says something is coming. */}
        <span role="status" className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          {loading && (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" aria-hidden />
              <span className="max-sm:sr-only">Asking {ENGINE[service]}…</span>
            </>
          )}
        </span>
      </header>
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          {services.length > 1 && (
            <div role="radiogroup" aria-label="Search engine" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/10">
              {services.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={service === s}
                  className={`rounded-lg px-2.5 py-1 text-sm font-medium transition ${service === s ? gradientSurface : `text-slate-600 dark:text-slate-300 ${gradientHover}`}`}
                  onClick={() => setService(s)}
                >
                  {ENGINE[s]}
                </button>
              ))}
            </div>
          )}
          <div role="radiogroup" aria-label="Period" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/10">
            {SEARCH_PERFORMANCE_PERIODS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={days === d}
                className={`rounded-lg px-2.5 py-1 text-sm font-medium transition ${days === d ? gradientSurface : `text-slate-600 dark:text-slate-300 ${gradientHover}`}`}
                onClick={() => setDays(d)}
              >
                {d} days
              </button>
            ))}
          </div>
        </div>

        {path.map(({ subject }, i) => (
          <SearchDetails
            key={`${i} ${subject.by} ${subject.key}`}
            projectId={projectId}
            service={service}
            days={days}
            subject={subject}
            siteUrl={view?.siteUrl ?? ''}
            active={i === path.length - 1}
            onLoading={setCloserLoading}
            onBack={back}
            onOpen={open}
          />
        ))}

        <div hidden={path.length > 0} className="flex flex-col gap-4">
          {error && (
            <p role="alert" className="rounded-lg border border-rose-300/70 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              {error}
            </p>
          )}
          {empty && (
            <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
              {ENGINE[view.service]} has no searches for this site in this period yet. A newly verified site takes a few days to show data.
            </p>
          )}

          {!view && !error && <SearchSkeleton />}
          {view && (
            // The numbers on screen while another search engine or period loads are the previous choice's: dimmed.
            <div aria-busy={siteLoading} className={`flex flex-col gap-4 transition-opacity ${siteLoading ? 'opacity-50' : ''}`}>
              <Figures totals={view.totals} before={view.previous} />
              <Panel title="Clicks and impressions per day">
                <SearchChart daily={view.daily} />
              </Panel>
              <div className="grid items-start gap-4 xl:grid-cols-2">
                <TopTable title="Top searches" keyLabel="Search" list={{ rows: view.queries, ...view.counts.queries }} keyOf={(r) => r.key} onOpen={(key, from) => open({ by: 'query', key }, from)} />
                <TopTable
                  title="Top pages"
                  keyLabel="Page"
                  list={{ rows: view.pages, ...view.counts.pages }}
                  keyOf={(r) => pathOf(r.key, view.siteUrl)}
                  hrefOf={(r) => httpHref(r.key, view.siteUrl)}
                  onOpen={(key, from) => open({ by: 'page', key }, from)}
                />
              </div>
              <SourceNote
                service={view.service}
                extra={view.service === 'bing' ? 'Bing updates searches and pages once a week, and gives no overall position. ' : ''}
                fetchedAt={view.fetchedAt}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

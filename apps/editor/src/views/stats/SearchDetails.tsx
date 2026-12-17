import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { SearchPerformanceDetails, SearchPerformancePeriod, SearchPerformanceRow, SearchSubjectKind, WebmasterService } from '@sitewright/schema';
import { api } from '../../api';
import { httpHref } from '../../lib/external-href';
import { DEVICE_LABELS, Panel } from './Breakdowns';
import { countryFlag, countryName, fmt } from './format';
import { ENGINE, Figures, LiveLink, pathOf, SearchChart, SearchSkeleton, SourceNote, TopTable } from './search-performance-parts';
import { useAnswer } from './use-answer';

/** One page of the site, or one search, as the search engine writes it. */
export interface SearchSubject {
  by: SearchSubjectKind;
  key: string;
}

/** How many countries show before "Show all". */
const COUNTRIES_SHOWN = 8;

/** Where the searches came from: clicks and impressions per country or device, over a bar as long as its part of the clicks. */
function SharePanel({ title, of, rows, labelOf }: { title: string; of: string; rows: SearchPerformanceRow[]; labelOf: (key: string) => ReactNode }) {
  const [all, setAll] = useState(false);
  const clicks = rows.reduce((n, r) => n + r.clicks, 0);
  return (
    <Panel
      title={title}
      heading="h4"
      action={
        rows.length > COUNTRIES_SHOWN && (
          <button type="button" className="sw-brand-focus-visible rounded text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )
      }
    >
      <div aria-hidden className="flex gap-2 px-2 pb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <span className="flex-1">{of}</span>
        <span className="w-12 text-right">Clicks</span>
        <span className="w-22 text-right">Impressions</span>
      </div>
      <ul className="flex flex-col gap-1 text-sm text-slate-700 dark:text-slate-200">
        {(all ? rows : rows.slice(0, COUNTRIES_SHOWN)).map((r) => (
          <li key={r.key} className="relative flex items-center gap-2 overflow-hidden rounded-md px-2 py-1.5">
            <span aria-hidden className="absolute inset-y-0 left-0 rounded-md bg-indigo-500/10 dark:bg-indigo-400/15" style={{ width: `${clicks ? (r.clicks / clicks) * 100 : 0}%` }} />
            <span className="relative min-w-0 flex-1">{labelOf(r.key)}</span>
            <span className="relative w-12 shrink-0 text-right font-semibold tabular-nums">
              {fmt(r.clicks)}
              <span className="sr-only"> {r.clicks === 1 ? 'click' : 'clicks'}, </span>
            </span>
            <span className="relative w-22 shrink-0 text-right tabular-nums">
              {fmt(r.impressions)}
              <span className="sr-only"> {r.impressions === 1 ? 'impression' : 'impressions'}</span>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const deviceLabel = (key: string): string => (DEVICE_LABELS as Record<string, string>)[key] ?? key; // eslint-disable-line security/detect-object-injection -- a label lookup

const countryLabel = (code: string): ReactNode => (
  <>
    <span aria-hidden className="mr-1.5">{countryFlag(code)}</span>
    {countryName(code)}
  </>
);

/**
 * The clicks and impressions of the searches Google leaves out of a page's list; nothing when the list adds up. On a small
 * site they are often ALL the clicks: without them the list reads as searches that bring nobody.
 */
function unnamedSearches({ by, service, totals, list }: SearchPerformanceDetails): { label: string; clicks: number; impressions: number } | undefined {
  // A list cut at the most rows read leaves out searches Google does name, too.
  if (by !== 'page' || service !== 'google' || !list || list.more) return undefined;
  const clicks = Math.max(0, totals.clicks - list.rows.reduce((n, r) => n + r.clicks, 0));
  const impressions = Math.max(0, totals.impressions - list.rows.reduce((n, r) => n + r.impressions, 0));
  return clicks > 0 || impressions > 0 ? { label: 'Searches Google does not name', clicks, impressions } : undefined;
}

/** What the list leaves out or counts twice, so it is not read as the whole; nothing when it adds up. */
function listNote(details: SearchPerformanceDetails): string | undefined {
  if (details.by === 'query') return (details.list?.rows.length ?? 0) > 1 ? 'Each page counts on its own, so together they can have more impressions than the search.' : undefined;
  return details.list?.rows.length && unnamedSearches(details)
    ? 'Google does not name searches that only a few people made, to protect their privacy. The last row adds up their clicks and impressions.'
    : undefined;
}

/**
 * A CLOSER LOOK at one page or one search, in place of the site's numbers: its figures and how they moved, the searches
 * that led to the page (or the pages shown for the search), and where the searches came from. Every page and search in
 * it opens in turn, and this one waits behind it (not `active`: out of sight, and asking for nothing).
 */
export function SearchDetails({
  projectId,
  service,
  days,
  subject,
  siteUrl: knownSiteUrl,
  active,
  onLoading,
  onBack,
  onOpen,
}: {
  projectId: string;
  service: WebmasterService;
  days: SearchPerformancePeriod;
  subject: SearchSubject;
  siteUrl: string;
  active: boolean;
  onLoading: (loading: boolean) => void;
  onBack: () => void;
  onOpen: (subject: SearchSubject, from: HTMLElement) => void;
}) {
  const { by, key } = subject;
  const { answer: details, error, loading } = useAnswer(
    useCallback(() => api.getSearchPerformanceDetails(projectId, service, days, { by, key }), [projectId, service, days, by, key]),
    active,
  );
  useEffect(() => {
    if (active) onLoading(loading);
  }, [active, loading, onLoading]);
  // The focus comes here when it opens, so a screen reader says what opened.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const siteUrl = details?.siteUrl ?? knownSiteUrl;
  const isPage = by === 'page';
  const name = isPage ? pathOf(key, siteUrl) : key;
  const href = isPage ? httpHref(key, siteUrl) : null;
  return (
    <div hidden={!active} className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <button
          type="button"
          className="sw-brand-focus-visible inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white/70 px-2.5 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back
        </button>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{isPage ? 'Page' : 'Search'}</p>
          <div className="flex items-start gap-1">
            {/* `scroll-mt`: clear of the top bar when the focus scrolls to it. */}
            <h3 ref={heading} tabIndex={-1} className="scroll-mt-40 text-base font-semibold text-slate-800 outline-none [overflow-wrap:anywhere] dark:text-slate-100">
              {name}
            </h3>
            {href && <LiveLink href={href} name={name} className="-my-1" />}
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="rounded-lg border border-rose-300/70 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          {error}
        </p>
      )}
      {!details && !error && <SearchSkeleton />}
      {details && (
        // While another period or search engine loads, the numbers on screen are the previous choice's: dimmed.
        <div aria-busy={loading} className={`flex flex-col gap-4 transition-opacity ${loading ? 'opacity-50' : ''}`}>
          <Figures totals={details.totals} before={details.previous} />
          {details.totals.impressions === 0 ? (
            <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
              {isPage ? `${ENGINE[details.service]} did not show this page in this period.` : `${ENGINE[details.service]} has no numbers for this search in this period.`}
            </p>
          ) : (
            <>
              <Panel title={`Clicks and impressions per ${details.trend.every}`} heading="h4">
                <SearchChart daily={details.trend.points} every={details.trend.every} />
              </Panel>
              <div className={`grid items-start gap-4 ${details.devices || details.countries ? 'xl:grid-cols-2' : ''}`}>
                {details.list ? (
                  <TopTable
                    heading="h4"
                    title={isPage ? 'Searches that show this page' : 'Pages shown for this search'}
                    keyLabel={isPage ? 'Search' : 'Page'}
                    list={details.list}
                    keyOf={(r) => (isPage ? r.key : pathOf(r.key, siteUrl))}
                    hrefOf={isPage ? undefined : (r) => httpHref(r.key, siteUrl)}
                    onOpen={(opened, from) => onOpen({ by: isPage ? 'query' : 'page', key: opened }, from)}
                    empty={isPage && details.service === 'google' ? 'Google names none of these searches: each was made by only a few people.' : undefined}
                    note={listNote(details)}
                    rest={unnamedSearches(details)}
                  />
                ) : (
                  <Panel title={isPage ? 'Searches that show this page' : 'Pages shown for this search'} heading="h4">
                    <p className="py-3 text-center text-sm text-slate-500 dark:text-slate-400">
                      {`${ENGINE[details.service]} does not say which ${isPage ? 'searches showed it' : 'pages it showed'}.`}
                    </p>
                  </Panel>
                )}
                {(details.devices || details.countries) && (
                  <div className="flex min-w-0 flex-col gap-4">
                    {details.devices && <SharePanel title="Devices" of="Device" rows={details.devices} labelOf={deviceLabel} />}
                    {details.countries && <SharePanel title="Countries" of="Country" rows={details.countries.rows} labelOf={countryLabel} />}
                  </div>
                )}
              </div>
            </>
          )}
          <SourceNote
            service={details.service}
            extra={details.service === 'bing' ? `Bing updates these once a week, and gives no countries or devices for a ${isPage ? 'page' : 'search'}. ` : ''}
            fetchedAt={details.fetchedAt}
          />
        </div>
      )}
    </div>
  );
}

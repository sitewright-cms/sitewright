import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, RefreshCw, Settings2 } from 'lucide-react';
import type { ProjectRankings, RankKeywordView, RankStatus } from '@sitewright/schema';
import { api, type Project } from '../../api';
import { httpHref } from '../../lib/external-href';
import { ghostButton, gradientHover, gradientSurface } from '../../theme';
import { Tooltip } from '../ui/Tooltip';
import { Panel } from './Breakdowns';
import { RankChart, RankSparkline, positionText } from './RankChart';
import { ManageKeywords } from './ManageKeywords';
import { placeLabel } from './PlacePicker';
import { RankSettingsForm } from './RankSetup';
import { longDay, rangeDays, type StatsRangeId } from './format';
import { SortHeader, sortRows, useTableSort, type SortColumns } from './table-sort';

/**
 * SEARCH RANKINGS — where the site appears in Google for the keywords the agency tracks.
 *
 * Everyone on the project reads it, and the results are read-only for everyone. Agency staff (the server says so
 * with `canManage`) also see the setup, why checks may not be running, and MANAGE KEYWORDS — the one place a
 * keyword is added, paused, resumed, removed or checked now.
 */

const RANGES: ReadonlyArray<{ id: StatsRangeId; label: string }> = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: '12m', label: '12 months' },
];

const STATUS_TEXT: Record<Exclude<RankStatus, 'ok'>, string> = {
  'no-provider':
    'No rank-tracking provider is set up, so nothing is checked. An instance admin can add one in System Settings → Integrations.',
  'budget-reached': "This month's rank-tracking budget is used up. Checks resume on the 1st, or an instance admin can raise the budget.",
  'provider-error': 'The provider refused the last checks. An instance admin can see why in System Settings → Integrations.',
};

/** `https://www.example.com/services/` → `/services/`; another host is shown whole. */
function pagePath(url: string, domain: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    return host === domain ? `${u.pathname}${u.search}` : `${host}${u.pathname}`;
  } catch {
    return url;
  }
}

type KeywordColumn = 'keyword' | 'position' | 'change' | 'best' | 'page';

/**
 * What each column sorts by. A keyword outside the results checked is below every position (Infinity: they are
 * equal, as nobody knows how far down each is), and one not checked yet has no position at all, so it is last.
 */
const keywordColumns = (domain: string): SortColumns<RankKeywordView, KeywordColumn> => ({
  keyword: { value: (k) => k.keyword, first: 'asc' },
  position: { value: (k) => (k.latest ? (k.latest.position ?? Infinity) : null), first: 'asc' },
  change: { value: (k) => k.change, first: 'desc' },
  best: { value: (k) => k.best, first: 'asc' },
  page: { value: (k) => (k.latest?.url ? pagePath(k.latest.url, domain) : null), first: 'asc' },
});

/** The day Google stopped showing results past the 30th to a search that is not signed in. */
const THIRTY_RESULTS_SINCE = '2026-12-16';
/** A keyword whose last check could not see it any more: it ranked past the 30th result before that day. */
const outOfSight = (k: RankKeywordView): boolean =>
  k.latest !== null && k.latest.position === null && k.latest.depth >= 30 && k.latest.day >= THIRTY_RESULTS_SINCE && k.series.some((p) => p.position !== null && p.position > 30);

function Change({ value }: { value: number | null }) {
  if (value === null || value === 0) return <span className="text-slate-400 dark:text-slate-500">{value === 0 ? '±0' : '—'}</span>;
  const up = value > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${up ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
      {up ? <ArrowUp className="h-3.5 w-3.5" aria-hidden /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden />}
      <span className="sr-only">{up ? 'up' : 'down'}</span>
      {Math.abs(value)}
    </span>
  );
}

function Position({ k }: { k: RankKeywordView }) {
  if (!k.latest) return <span className="text-sm text-slate-500 dark:text-slate-400">{k.pending ? 'Checking…' : 'Not checked yet'}</span>;
  if (k.latest.position === null) {
    const { resultsRead: read, listEnded, depth } = k.latest;
    // Fewer results than the depth: Google's answers ended there, or the check stopped short of them.
    const [text, note] =
      read === undefined
        ? [`Not in top ${depth}`]
        : listEnded === true
          ? [`Not in the ${read} results Google returned`]
          : listEnded === false
            ? [`Not in the first ${read} results`, 'The check stopped there']
            : [`Not in the ${read} results read`];
    return (
      <span className="text-sm text-slate-500 dark:text-slate-400">
        {text}
        {note && <span className="block text-xs text-slate-500 dark:text-slate-400">{note}</span>}
      </span>
    );
  }
  return (
    <span className="text-lg font-bold tabular-nums text-slate-800 dark:text-slate-100">
      {k.latest.position}
      {k.latest.featured && <span className="ml-1.5 align-middle text-xs font-medium text-slate-500 dark:text-slate-400">featured snippet</span>}
    </span>
  );
}

export function RankingsView({
  project,
  initial,
  onLoaded,
  guided = false,
}: {
  project: Project;
  initial?: ProjectRankings | null;
  /** Each fresh answer, so the parent's copy (its first answer for the next visit) stays current. */
  onLoaded?: (r: ProjectRankings) => void;
  /** A setup guide is drawn above (staff, rankings not live): it already says that no provider is set up. */
  guided?: boolean;
}) {
  const [range, setRange] = useState<StatsRangeId>('90d');
  const [data, setData] = useState<ProjectRankings | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await api.getRankings(project.id, rangeDays(range));
      if (mine !== seq.current) return;
      setData(res);
      setError(null);
      onLoaded?.(res);
    } catch (err) {
      if (mine === seq.current) setError(err instanceof Error ? err.message : 'Could not load the rankings');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
    // `onLoaded` is the parent's setter wrapper; a new identity must not refetch.
  }, [project.id, range]);

  useEffect(() => {
    void load();
  }, [load]);

  async function checkNow(): Promise<void> {
    setChecking(true);
    setNotice(null);
    try {
      const r = await api.checkRankingsNow(project.id);
      setNotice(
        r.sent > 0
          ? `Sent ${r.sent} check${r.sent === 1 ? '' : 's'}. Results usually arrive within minutes; this page shows them on refresh.`
          : r.status === 'ok'
            ? 'Every keyword was already checked today.'
            : STATUS_TEXT[r.status],
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not start the check');
    } finally {
      setChecking(false);
    }
  }

  const manage = data?.canManage ?? false;
  const tracking = data?.tracking ?? null;
  const domain = tracking?.domain ?? '';
  const columns = useMemo(() => keywordColumns(domain), [domain]);
  // The server sends the keywords A to Z; the sort chosen stays across ranges and refreshes.
  const { sort, toggle } = useTableSort(columns, { key: 'keyword', dir: 'asc' });
  const keywords = useMemo(() => sortRows(data?.keywords ?? [], columns, sort), [data, columns, sort]);
  // The range the DATA is for: while a new range loads, the old answer is still drawn on its own axis.
  const { from, to } = data ? { from: data.from, to: data.to } : rangeDays(range);
  const lastChecked = data?.keywords.reduce<string | null>((max, k) => (k.latest && (!max || k.latest.checkedAt > max) ? k.latest.checkedAt : max), null);
  const suggested = project.siteUrl ? project.siteUrl.replace(/^https?:\/\//, '').split('/')[0] : undefined;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Rankings period" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/10">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={range === r.id}
              className={`rounded-lg px-2.5 py-1 text-sm font-medium transition ${range === r.id ? gradientSurface : `text-slate-600 dark:text-slate-300 ${gradientHover}`}`}
              onClick={() => setRange(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        {tracking && (
          <span className="text-sm text-slate-600 dark:text-slate-300">
            <span className="font-medium">{tracking.domain}</span> · checked {tracking.schedule} · top {tracking.depth}
            {lastChecked && ` · last result ${longDay(lastChecked.slice(0, 10))}`}
          </span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Tooltip tip="Refresh">
            <button type="button" className={ghostButton} onClick={() => void load()} aria-label="Refresh rankings" disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden />
            </button>
          </Tooltip>
          {manage && tracking && (
            <button type="button" className={ghostButton} aria-expanded={setupOpen} onClick={() => setSetupOpen(!setupOpen)}>
              <Settings2 className="h-4 w-4" aria-hidden /> Setup
            </button>
          )}
        </span>
      </div>

      {manage && data?.status && data.status !== 'ok' && !(guided && data.status === 'no-provider') && (
        <p role="status" className="rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {STATUS_TEXT[data.status]}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-sky-300/70 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-rose-300/70 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          {error}
        </p>
      )}

      {data && !tracking && !manage && (
        <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
          Search rankings are not tracked for this site yet.
        </p>
      )}

      {data && manage && (!tracking || setupOpen) && (
        <Panel title={tracking ? 'Tracking setup' : 'Set up rank tracking'}>
          {!tracking && (
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
              Choose the domain whose positions are tracked, then add keywords. Each keyword is one paid check a day or a week, as
              scheduled, and the instance's monthly budget caps the total.
            </p>
          )}
          <RankSettingsForm
            projectId={project.id}
            current={tracking}
            suggestedDomain={suggested}
            onSaved={() => {
              setSetupOpen(false);
              void load();
            }}
          />
        </Panel>
      )}

      {data && manage && tracking && (
        <ManageKeywords
          projectId={project.id}
          keywords={data.keywords}
          checking={checking}
          onCheckNow={() => void checkNow()}
          onChanged={load}
          onNotice={setNotice}
        />
      )}

      {data && tracking && data.keywords.length === 0 && !manage && (
        <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
          No keywords are tracked yet.
        </p>
      )}

      {data && data.keywords.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/10">
          <table className="w-full text-sm md:min-w-[640px]">
            <caption className="sr-only">Tracked keywords and where the site ranks for each</caption>
            <thead className="bg-slate-100/70 text-left text-xs font-bold uppercase tracking-wide text-slate-500 dark:bg-white/10 dark:text-slate-400">
              <tr>
                <SortHeader column="keyword" sort={sort} onSort={toggle} className="px-3 py-2">
                  Keyword
                </SortHeader>
                <SortHeader column="position" sort={sort} onSort={toggle} className="px-3 py-2">
                  Position
                </SortHeader>
                <SortHeader column="change" sort={sort} onSort={toggle} className="px-3 py-2">
                  Change
                </SortHeader>
                <SortHeader column="best" sort={sort} onSort={toggle} className="hidden px-3 py-2 md:table-cell">
                  Best
                </SortHeader>
                <th scope="col" className="hidden px-3 py-2 md:table-cell">Trend</th>
                <SortHeader column="page" sort={sort} onSort={toggle} className="hidden px-3 py-2 md:table-cell">
                  Page
                </SortHeader>
              </tr>
            </thead>
            <tbody>
              {keywords.map((k) => (
                <KeywordRow
                  key={k.id}
                  k={k}
                  domain={domain}
                  depth={k.latest?.depth ?? tracking?.depth ?? 30}
                  open={open === k.id}
                  onToggle={() => setOpen(open === k.id ? null : k.id)}
                  from={from}
                  to={to}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data?.keywords.some(outOfSight) && (
        <p role="note" className="text-sm text-slate-600 dark:text-slate-300">
          Since 16 December 2026, Google shows results past the first 30 only to people who are signed in, so checks cannot read further. A
          keyword that ranked lower than that now reads “Not in top 30”: it may still be where it was.
        </p>
      )}

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Positions count as Google counts them: 1 is the first result, and a featured snippet (the answer at the top) is a result. Ads and maps are not counted. Days are UTC.
      </p>
    </div>
  );
}

function KeywordRow({
  k,
  domain,
  depth,
  open,
  onToggle,
  from,
  to,
}: {
  k: RankKeywordView;
  domain: string;
  depth: number;
  open: boolean;
  onToggle: () => void;
  from: string;
  to: string;
}) {
  // The place first; its region and country only where there is room for them.
  const [place, ...within] = placeLabel(k.location.name).split(', ');
  const region = within.join(', ');
  // A results page's URL is the search provider's text: only an http(s) one is linked (see httpHref).
  const latestHref = k.latest?.url ? httpHref(k.latest.url) : null;
  return (
    <>
      <tr className={`border-t border-slate-200/70 dark:border-white/10 ${k.paused ? 'opacity-60' : ''}`}>
        <td className="px-3 py-2">
          <button type="button" className="flex items-start gap-1.5 text-left" aria-expanded={open} onClick={onToggle}>
            <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition ${open ? '' : '-rotate-90'}`} aria-hidden />
            <span>
              <span className="font-medium text-slate-800 dark:text-slate-100">{k.keyword}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {place}
                {region && <span className="hidden sm:inline">, {region}</span>} · {k.device === 'mobile' ? 'Mobile' : 'Desktop'} · {k.languageCode}
                {k.paused && ' · paused'}
              </span>
            </span>
          </button>
        </td>
        <td className="px-3 py-2">
          <Position k={k} />
        </td>
        <td className="px-3 py-2">
          <Change value={k.change} />
        </td>
        <td className="hidden px-3 py-2 tabular-nums text-slate-700 md:table-cell dark:text-slate-200">{k.best ?? '—'}</td>
        <td className="hidden px-3 py-2 md:table-cell">
          <RankSparkline series={k.series} depth={depth} />
        </td>
        <td className="hidden max-w-[16rem] px-3 py-2 md:table-cell">
          {k.latest?.url ? (
            latestHref ? (
              <a href={latestHref} target="_blank" rel="noopener noreferrer" className="relative block truncate text-slate-700 underline decoration-slate-300 hover:decoration-slate-500 dark:text-slate-200">
                {pagePath(k.latest.url, domain)}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              // Not an address we link: the provider's text exactly as it came, not a path read out of it.
              <span className="block truncate text-slate-700 dark:text-slate-200">{k.latest.url}</span>
            )
          ) : (
            <span className="text-slate-400 dark:text-slate-500">—</span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-t border-slate-200/40 dark:border-white/5">
          <td colSpan={6} className="px-3 py-3">
            {k.series.length > 0 ? (
              <RankChart keyword={k.keyword} series={k.series} from={from} to={to} depth={depth} />
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">No finished checks in this period.</p>
            )}
            {k.latest && (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Latest: {positionText(k.latest.position, k.latest.depth, k.latest)} on {longDay(k.latest.day)}
                {k.best !== null && ` · best in this period: ${k.best}`}
                {k.latest.url && (
                  <>
                    {' · page: '}
                    {latestHref ? (
                      <a href={latestHref} target="_blank" rel="noopener noreferrer" className="relative break-all underline">
                        {pagePath(k.latest.url, domain)}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : (
                      <span className="break-all">{k.latest.url}</span>
                    )}
                  </>
                )}
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

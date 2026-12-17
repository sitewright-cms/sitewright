import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import type { SearchPerformanceDay, SearchPerformanceFigures, SearchPerformanceList, SearchPerformanceRow, WebmasterService } from '@sitewright/schema';
import { Skeleton } from '../ui/Skeleton';
import { Tooltip } from '../ui/Tooltip';
import { Panel } from './Breakdowns';
import { Change } from './Change';
import { useChartTip } from './ChartTip';
import { fmt, longDay, shortDay } from './format';
import { SortHeader, sortRows, useTableSort, type SortColumns } from './table-sort';

/** What the site's search numbers and a closer look at one page or search are both made of. */

export const ENGINE: Record<WebmasterService, string> = { google: 'Google', bing: 'Bing' };

export const percent = (v: number | null): string => (v === null ? '—' : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);
const position = (v: number | null): string => (v === null ? '—' : v.toFixed(1));

/**
 * A page's address as a path on the site, when it is on the site; else the whole address.
 * ★ The prefix always ends in `/`. Without it, a site URL saved as `https://example.com` would also prefix
 * `https://example.com.evil.net/x`, showing an address on another host as a path on this one while it links there.
 */
export function pathOf(url: string, siteUrl: string): string {
  const base = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  if (url === siteUrl || url === base) return '/';
  return url.startsWith(base) ? `/${url.slice(base.length)}` : url;
}

function Kpi({ label, value, change }: { label: string; value: string; change?: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="rounded-xl border border-slate-200/70 bg-white/60 p-4 dark:border-white/10 dark:bg-white/5">
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-slate-800 dark:text-slate-100">{value}</div>
      {change && <div className="mt-0.5">{change}</div>}
    </div>
  );
}

/** The four figures, against the period before (a lower position is the better one). */
export function Figures({ totals, before }: { totals: SearchPerformanceFigures; before: SearchPerformanceFigures | null }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Kpi label="Clicks" value={fmt(totals.clicks)} change={<Change now={totals.clicks} before={before?.clicks} format={fmt} />} />
      <Kpi label="Impressions" value={fmt(totals.impressions)} change={<Change now={totals.impressions} before={before?.impressions} format={fmt} />} />
      <Kpi label="Click-through rate" value={percent(totals.ctr)} change={<Change now={totals.ctr} before={before?.ctr} format={(n) => percent(n)} />} />
      <Kpi
        label="Average position"
        value={position(totals.position)}
        change={<Change now={totals.position} before={before?.position} lowerIsBetter format={(n) => position(n)} />}
      />
    </div>
  );
}

/**
 * Impressions per day (Bing, for one page or search: per week) as light bars, clicks as a line over them (each on its own
 * scale, as Search Console does).
 */
export function SearchChart({ daily, every = 'day' }: { daily: SearchPerformanceDay[]; every?: 'day' | 'week' }) {
  const tip = useChartTip();
  const { hide } = tip;
  useEffect(() => hide(), [daily, hide]);
  const W = 720;
  const H = 160;
  const maxImpr = Math.max(1, ...daily.map((d) => d.impressions));
  const maxClicks = Math.max(1, ...daily.map((d) => d.clicks));
  const slot = W / Math.max(1, daily.length);
  const gap = slot > 6 ? Math.min(4, slot * 0.2) : 0;
  const bar = Math.max(0.5, slot - gap);
  const line = daily.map((d, i) => `${i === 0 ? 'M' : 'L'}${(i + 0.5) * slot},${H - 2 - (d.clicks / maxClicks) * (H - 8)}`).join(' ');
  const clicks = daily.reduce((n, d) => n + d.clicks, 0);
  const impressions = daily.reduce((n, d) => n + d.impressions, 0);
  const label = daily.length
    ? `Clicks and impressions per ${every} from ${shortDay(daily[0]!.date)} to ${shortDay(daily[daily.length - 1]!.date)}: ${fmt(clicks)} clicks, ${fmt(impressions)} impressions`
    : `No ${every}s with search data`;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={label}>
        {daily.map((d, i) => {
          const h = (d.impressions / maxImpr) * (H - 4);
          const x = i * slot + gap / 2;
          return (
            <g
              key={d.date}
              data-day={d.date}
              onMouseEnter={(e) =>
                tip.showAt(e.currentTarget.lastElementChild ?? e.currentTarget, [
                  every === 'week' ? `Week of ${longDay(d.date)}` : longDay(d.date),
                  `${fmt(d.clicks)} click${d.clicks === 1 ? '' : 's'}`,
                  `${fmt(d.impressions)} impression${d.impressions === 1 ? '' : 's'}`,
                  ...(d.impressions ? [`${percent(d.clicks / d.impressions)} click-through`] : []),
                ])
              }
              onMouseLeave={tip.hide}
            >
              <rect x={x} y={0} width={bar} height={H} fill="transparent" />
              <rect x={x} y={H - h} width={bar} height={h} rx={bar > 4 ? 2 : 0} className="fill-sky-200 dark:fill-sky-900" />
            </g>
          );
        })}
        {daily.length > 1 && <path d={line} fill="none" strokeWidth={2.5} vectorEffect="non-scaling-stroke" className="stroke-indigo-600 dark:stroke-indigo-300" pointerEvents="none" />}
      </svg>
      {tip.bubble}
      {daily.length > 0 && (
        <figcaption className="mt-1 flex justify-between text-xs tabular-nums text-slate-500 dark:text-slate-400">
          <span>{shortDay(daily[0]!.date)}</span>
          <span>{shortDay(daily[daily.length - 1]!.date)}</span>
        </figcaption>
      )}
      <p className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-0.5 w-3 rounded bg-indigo-600 dark:bg-indigo-300" /> Clicks
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-sky-200 dark:bg-sky-900" /> Impressions
        </span>
      </p>
    </figure>
  );
}

type TopColumn = 'key' | 'clicks' | 'impressions' | 'ctr' | 'position';

/** What each column sorts by: the key as shown (a page by its path), and a missing rate or position ("—") last. */
const topColumns = (keyOf: (r: SearchPerformanceRow) => string): SortColumns<SearchPerformanceRow, TopColumn> => ({
  key: { value: keyOf, first: 'asc' },
  clicks: { value: (r) => r.clicks, first: 'desc' },
  impressions: { value: (r) => r.impressions, first: 'desc' },
  ctr: { value: (r) => r.ctr, first: 'desc' },
  position: { value: (r) => r.position, first: 'asc' },
});

/** How many rows a list opens with, and how many more each click shows. */
const ROWS_SHOWN = 25;

/**
 * The top searches or pages: on a phone the key, clicks and impressions; the rate and position from `sm` up.
 * A click on the key opens a closer look at it (`onOpen`, with the button to come back to); `hrefOf` puts a link to the
 * live page beside it (in a new tab), and gives null for one that cannot be linked.
 * Sorted by a header's click, over every row there is, not only the ones shown; it opens on the server's order, the most
 * clicked first.
 */
export function TopTable({
  title,
  keyLabel,
  list,
  keyOf,
  hrefOf,
  onOpen,
  empty = 'Nothing in this period yet.',
  note,
  rest,
  heading,
}: {
  title: string;
  keyLabel: string;
  list: SearchPerformanceList;
  keyOf: (r: SearchPerformanceRow) => string;
  hrefOf?: (r: SearchPerformanceRow) => string | null;
  onOpen: (key: string, from: HTMLElement) => void;
  empty?: string;
  note?: string;
  /** What the list leaves out, as a last row: it stays there however the list is sorted. */
  rest?: { label: string; clicks: number; impressions: number };
  heading?: 'h3' | 'h4';
}) {
  const [limit, setLimit] = useState(ROWS_SHOWN);
  // At most SEARCH_PERFORMANCE_MAX (250) rows: sorted on every render, nothing worth memoising.
  const columns = topColumns(keyOf);
  const { sort, toggle } = useTableSort(columns, { key: 'clicks', dir: 'desc' });
  const { rows, total, more } = list;
  const sorted = sortRows(rows, columns, sort).slice(0, limit);
  const left = rows.length - sorted.length;
  return (
    <Panel title={title} heading={heading}>
      {rows.length === 0 ? (
        <p className="py-3 text-center text-sm text-slate-500 dark:text-slate-400">{empty}</p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold text-slate-500 dark:text-slate-400">
              <SortHeader column="key" sort={sort} onSort={toggle} className="pb-2 pr-2">
                {keyLabel}
              </SortHeader>
              <SortHeader column="clicks" sort={sort} onSort={toggle} align="right" className="w-16 pb-2 text-right">
                Clicks
              </SortHeader>
              <SortHeader column="impressions" sort={sort} onSort={toggle} align="right" className="w-24 pb-2 text-right xl:w-28">
                Impressions
              </SortHeader>
              <SortHeader column="ctr" sort={sort} onSort={toggle} align="right" className="w-14 pb-2 text-right max-sm:hidden">
                CTR
              </SortHeader>
              {/* w-20: "Position" and its sort arrow need 68px (measured); w-16 cut the word off. */}
              <SortHeader column="position" sort={sort} onSort={toggle} align="right" className="w-20 pb-2 text-right max-sm:hidden">
                Position
              </SortHeader>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const href = hrefOf?.(r) ?? null;
              return (
                <tr key={r.key} className="border-t border-slate-200/70 text-slate-700 dark:border-white/10 dark:text-slate-200">
                  <td className="py-1.5 pr-2">
                    <span className="flex items-center gap-1">
                      {/* The whole search or address in the editor's tooltip: the cell cuts a long one off. The tooltip's
                          host is inline-flex, so it takes the width that is left and the text inside it truncates. */}
                      <Tooltip tip={r.key} className="flex min-w-0 flex-1">
                        {/* `-my-1.5 py-1.5` and the full width: the button covers the whole cell, so "/" is as easy to hit as a
                            long name, with nothing on screen moving. On a phone the name takes two lines: the touch height
                            has room for them, and one line showed about ten characters (measured at 360px). */}
                        <button
                          type="button"
                          className="sw-brand-focus-visible -my-1.5 w-full min-w-0 rounded py-1.5 text-left underline decoration-slate-300 hover:decoration-slate-500 dark:decoration-slate-600 dark:hover:decoration-slate-400"
                          onClick={(e) => onOpen(r.key, e.currentTarget)}
                        >
                          <span className="max-sm:line-clamp-2 max-sm:leading-tight max-sm:[overflow-wrap:anywhere] sm:block sm:truncate">{keyOf(r)}</span>
                        </button>
                      </Tooltip>
                      {/* Not on a phone, where it left the address 56px (measured at 360px): the closer look has it too. */}
                      {href && <LiveLink href={href} name={keyOf(r)} className="-my-1.5 max-sm:hidden" />}
                    </span>
                  </td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{fmt(r.clicks)}</td>
                  <td className="py-1.5 text-right tabular-nums">{fmt(r.impressions)}</td>
                  <td className="py-1.5 text-right tabular-nums max-sm:hidden">{percent(r.ctr)}</td>
                  <td className="py-1.5 text-right tabular-nums max-sm:hidden">{position(r.position)}</td>
                </tr>
              );
            })}
          </tbody>
          {rest && (
            <tfoot>
              <tr className="border-t border-slate-300 text-slate-600 dark:border-white/20 dark:text-slate-300">
                <th scope="row" className="py-1.5 pr-2 text-left font-normal italic">
                  {rest.label}
                </th>
                <td className="py-1.5 text-right font-semibold tabular-nums">{fmt(rest.clicks)}</td>
                <td className="py-1.5 text-right tabular-nums">{fmt(rest.impressions)}</td>
                <td className="py-1.5 text-right tabular-nums max-sm:hidden">{percent(rest.impressions >= rest.clicks && rest.impressions > 0 ? rest.clicks / rest.impressions : null)}</td>
                <td className="py-1.5 text-right tabular-nums max-sm:hidden">{position(null)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {(rows.length > ROWS_SHOWN || more) && (
        <p className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span role="status">
            {sorted.length} of {more ? `the ${total} most clicked` : total}
          </span>
          {rows.length > ROWS_SHOWN && (
            <button
              type="button"
              className="sw-brand-focus-visible -mx-2 rounded px-2 py-1 text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              onClick={() => setLimit(left > 0 ? limit + ROWS_SHOWN : ROWS_SHOWN)}
            >
              {left > 0 ? `Show ${Math.min(left, ROWS_SHOWN)} more` : 'Show fewer'}
            </button>
          )}
        </p>
      )}
      {note && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{note}</p>}
    </Panel>
  );
}

/** The live page behind an address, in a new tab. */
export function LiveLink({ href, name, className = '' }: { href: string; name: string; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${name} on the site (opens in a new tab)`}
      className={`sw-brand-focus-visible inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 ${className}`}
    >
      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

/** Where the numbers come from, and how fresh they are. */
export function SourceNote({ service, extra, fetchedAt }: { service: WebmasterService; extra: string; fetchedAt: string }) {
  return (
    <p className="text-xs text-slate-500 dark:text-slate-400">
      {service === 'google' ? 'From the platform’s Google Search Console. The newest days can still change. ' : 'From the platform’s Bing Webmaster Tools. '}
      {extra}Read {new Date(fetchedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}; asked again at most once an hour.
    </p>
  );
}

/** The shape of the numbers while the first answer is on its way: the same boxes, pulsing. */
export function SearchSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden data-testid="search-performance-skeleton">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-slate-200/70 bg-white/60 p-4 dark:border-white/10 dark:bg-white/5">
            <Skeleton className="h-3 w-20 rounded" />
            <Skeleton className="mt-2.5 h-7 w-16 rounded-md" />
            <Skeleton className="mt-2 h-3 w-24 rounded" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-slate-200/70 bg-white/60 p-4 dark:border-white/10 dark:bg-white/5">
        <Skeleton className="h-3 w-48 rounded" />
        <Skeleton className="mt-3 h-40 w-full rounded-lg" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {[0, 1].map((t) => (
          <div key={t} className="flex flex-col gap-2.5 rounded-xl border border-slate-200/70 bg-white/60 p-4 dark:border-white/10 dark:bg-white/5">
            <Skeleton className="h-3 w-28 rounded" />
            {[0, 1, 2, 3, 4].map((r) => (
              <Skeleton key={r} className={`h-4 rounded ${r % 2 ? 'w-4/5' : 'w-full'}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

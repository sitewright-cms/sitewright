import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, Check, Eye, RefreshCw, RotateCcw, X } from 'lucide-react';
import { api, type ScheduleRunView, type ScheduleUpcoming, type ScheduleView } from '../../api';
import { browserTimeZone, formatInZone } from '../../lib/zoned-time';
import { buildPreviewUrl } from '../../lib/preview-target';
import { smallGhostButton } from '../../theme';

const ACTION_LABEL: Record<ScheduleUpcoming['action'], string> = {
  publish: 'Goes live',
  unpublish: 'Comes down',
  show: 'Shows',
  hide: 'Hides',
  rebuild: 'Rebuild',
};

const ACTION_TONE: Record<ScheduleUpcoming['action'], string> = {
  publish: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  show: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  unpublish: 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300',
  hide: 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300',
  rebuild: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300',
};

/** What a run did, item by item: "Sale went live", "banner on page “Home” appeared", "Daily rebuild". */
export function doneText(item: ScheduleUpcoming): string {
  switch (item.action) {
    case 'publish':
      return `${item.label} went live`;
    case 'unpublish':
      return `${item.label} came down`;
    case 'show':
      return `${item.label} appeared`;
    case 'hide':
      return `${item.label} disappeared`;
    default:
      return item.label;
  }
}

/** The small grey words after an upcoming item's name. */
function kindNote(u: ScheduleUpcoming): string {
  if (u.kind === 'page') return 'page';
  if (u.kind === 'entry') return `entry in ${u.scope}`;
  if (u.kind === 'rebuild') return 'the whole site, every day';
  return '';
}

const STATE_CHIP: Record<ScheduleRunView['state'], { label: string; tone: string }> = {
  pending: { label: 'Waiting', tone: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
  running: { label: 'Deploying', tone: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300' },
  done: { label: 'Done', tone: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' },
  failed: { label: 'Failed', tone: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300' },
};

/** The zone times are shown in: the site's own, else the browser's — and a sentence saying which. */
export function scheduleZone(siteZone: string | null | undefined): { zone: string; note: string } {
  if (siteZone) return { zone: siteZone, note: `Times are in ${siteZone}, the site’s time zone.` };
  const zone = browserTimeZone();
  return { zone, note: `Times are in your browser’s time zone (${zone}). Set the site’s own under Website settings → Time zone.` };
}

/**
 * What is scheduled to go live or come down by itself, and how the deploys those moments started went. Shown
 * from the Deploy menu (and in the deploy-targets modal, which is how a phone reaches it).
 */
export function ScheduledPublishing({ projectId }: { projectId: string }) {
  const [view, setView] = useState<ScheduleView | null>(null);
  const [status, setStatus] = useState<{ dirty: boolean; deployTargets: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [schedule, publish] = await Promise.all([api.getSchedule(projectId), api.publishStatus(projectId)]);
      setView(schedule);
      setStatus({ dirty: publish.dirty, deployTargets: publish.deployTargets ?? 0 });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a deploy is waiting or running, keep the list current (the scheduler passes every 30 seconds).
  const active = view?.runs.some((r) => r.state === 'pending' || r.state === 'running') ?? false;
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [active, load]);

  async function retry(run: ScheduleRunView) {
    setRetrying(run.id);
    try {
      await api.retryScheduleRun(projectId, run.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(null);
    }
  }

  if (!view) {
    return error ? <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p> : <p className="text-sm text-slate-500 dark:text-slate-400">Loading…</p>;
  }
  const { zone, note } = scheduleZone(view.timeZone);
  const when = (iso: string) => formatInZone(iso, zone);

  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="text-xs text-slate-500 dark:text-slate-400">{note}</p>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}

      {(view.problems ?? []).length > 0 && (
        <section aria-label="Times that cannot be read">
          <Warning>
            {view.problems!.length === 1 ? 'An element has a show time that cannot be read' : `${view.problems!.length} elements have show times that cannot be read`}, so
            it is left out of the site until it is fixed:
            <ul className="mt-1 list-disc pl-4">
              {view.problems!.slice(0, 5).map((p, i) => (
                <li key={`${p.sourceKind}:${p.sourceId}:${i}`}>
                  <span className="font-medium">{p.label}</span> — {p.message}
                </li>
              ))}
            </ul>
          </Warning>
        </section>
      )}

      <section aria-label="Upcoming">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Upcoming</h3>
        {view.upcoming.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">
            Nothing is scheduled. Set a go-live or take-down time in a page’s settings or on a dataset entry, give an element a
            show-from or show-until time, or switch on the daily rebuild in Website settings.
          </p>
        ) : (
          <>
            {status && status.deployTargets === 0 && (
              <Warning>
                This project has no deploy target. At each time the page or entry changes in the editor and the preview, but no
                site is deployed.
              </Warning>
            )}
            {status && status.deployTargets > 0 && status.dirty && (
              <Warning>
                There are saved changes that are not deployed yet. At each time below the whole site is deployed as it is saved
                then, so those changes go out with it.
              </Warning>
            )}
            <ul className="flex flex-col divide-y divide-slate-100 dark:divide-white/10">
              {view.upcoming.map((u) => (
                <li key={`${u.kind}:${u.scope}:${u.entityId}:${u.action}:${u.at}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${ACTION_TONE[u.action]}`}>
                    {u.kind === 'rebuild' && <RefreshCw aria-hidden className="h-3 w-3" />}
                    {ACTION_LABEL[u.action]}
                  </span>
                  {/* Wraps instead of cutting off: a phone must still say WHICH element on which page. The basis keeps it
                      beside its badge; the time and the Preview link wrap under it when the row is narrow. */}
                  <span className="min-w-0 flex-1 basis-40 break-words font-medium text-slate-800 dark:text-slate-100">
                    {u.label}
                    {kindNote(u) && <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">{kindNote(u)}</span>}
                  </span>
                  <time dateTime={u.at} className="shrink-0 tabular-nums text-slate-600 dark:text-slate-300">
                    {when(u.at)}
                  </time>
                  {u.kind !== 'rebuild' && (
                    // The site as it will be at that moment, in the preview tab.
                    <a
                      href={buildPreviewUrl(window.location.origin, window.location.pathname, projectId, '', u.at)}
                      target="_blank"
                      rel="noopener"
                      className={smallGhostButton}
                      aria-label={`Preview the site at ${when(u.at)}`}
                      title="Preview the site as it will be then"
                    >
                      <Eye aria-hidden className="h-3.5 w-3.5" />
                      Preview
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {view.runs.length > 0 && (
        <section aria-label="Recent scheduled deploys">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Recent scheduled deploys</h3>
          <ul className="flex flex-col gap-2">
            {view.runs.map((r) => (
              <RunRow key={r.id} run={r} when={when} retrying={retrying === r.id} onRetry={() => void retry(r)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="mb-2 flex gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
      <AlertTriangle aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function RunRow({ run, when, retrying, onRetry }: { run: ScheduleRunView; when: (iso: string) => string; retrying: boolean; onRetry: () => void }) {
  const chip = STATE_CHIP[run.state];
  const what = run.items.map(doneText).join(' · ');
  return (
    <li className="rounded-lg border border-slate-200 p-2.5 dark:border-white/10">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${chip.tone}`}>{chip.label}</span>
        <time dateTime={run.createdAt} className="tabular-nums text-xs text-slate-500 dark:text-slate-400">
          {when(run.createdAt)}
        </time>
        {run.state === 'failed' && (
          <button type="button" onClick={onRetry} disabled={retrying} className={`ml-auto ${smallGhostButton}`}>
            <RotateCcw aria-hidden className="h-3.5 w-3.5" />
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        )}
      </div>
      <p className="mt-1.5 flex gap-1.5 text-slate-800 dark:text-slate-100">
        <CalendarClock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>{what}</span>
      </p>
      {run.targets.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-0.5 text-xs">
          {run.targets.map((t) => (
            <li key={t.id} className={`flex gap-1.5 ${t.ok ? 'text-slate-600 dark:text-slate-300' : 'text-rose-700 dark:text-rose-300'}`}>
              {t.ok ? <Check aria-label="deployed" className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <X aria-label="failed" className="mt-px h-3.5 w-3.5 shrink-0" />}
              <span className="min-w-0">
                <span className="font-medium">{t.name}</span>
                {t.error && <span className="ml-1 break-words">— {t.error}</span>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        run.state === 'done' && !run.lastError && <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">No deploy target, so nothing was deployed.</p>
      )}
      {run.lastError && run.targets.every((t) => t.ok) && <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{run.lastError}</p>}
      {run.state === 'pending' && run.nextAt && (
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          {run.attempts > 0 ? 'Tried again' : 'Deploys'} at {when(run.nextAt)}.
        </p>
      )}
      {run.state === 'failed' && (
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Tried {run.attempts} times. The pages and entries changed in the editor; the targets marked ✕ still show the site as it was.
          {run.notified === 'sent' && ' Everyone on the project was emailed.'}
        </p>
      )}
    </li>
  );
}

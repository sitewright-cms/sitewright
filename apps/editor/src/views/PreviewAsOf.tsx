import { useEffect, useId, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, X } from 'lucide-react';
import { api, type ScheduleUpcoming } from '../api';
import { formatInZone, relativeFromNow, utcToWallTime } from '../lib/zoned-time';
import { DateTimeSelect } from './ui/DateTimeSelect';
import { goLivePresets, type DateTimePreset } from './publish/schedule-presets';
import { scheduleZone } from './publish/ScheduledPublishing';

/** How many of the upcoming scheduled times are offered as one-click choices. */
const MOMENT_CHOICES = 5;

const MOMENT_VERB: Record<ScheduleUpcoming['action'], string> = {
  publish: 'goes live',
  unpublish: 'comes down',
  show: 'shows',
  hide: 'hides',
  rebuild: '',
};

/** "Sale goes live" — what changes at a scheduled moment, short enough for a chip. */
export function momentCaption(u: ScheduleUpcoming): string {
  if (u.kind === 'rebuild') return 'Daily rebuild';
  return `${u.label} ${MOMENT_VERB[u.action]}`;
}

/**
 * The site preview's TIME control: "Today" — or the moment the preview is showing the site as of, with a way back.
 * Opens our date-time select, with the project's next scheduled times as one-click choices (so "what will the
 * site look like when the sale starts?" is one click), then the usual quick picks. A day and time picked in the
 * calendar apply on Done (each moment rebuilds the whole site, so the steps on the way must not). Every choice
 * rebuilds the preview as of that moment; nothing is saved or deployed.
 *
 * It sits at the BOTTOM left of the preview (a site's logo and name live at the top left) and opens upwards. The
 * choices are a non-modal popover: focus moves into it on open, Escape or leaving it closes it and focus returns
 * to the chip.
 */
export function PreviewAsOf({
  projectId,
  asOf,
  busy,
  onChange,
  className = '',
}: {
  projectId: string;
  /** The moment shown (UTC ISO), or null for today. */
  asOf: string | null;
  /** A preview for a new moment is being built. */
  busy: boolean;
  onChange: (asOf: string | null) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [zone, setZone] = useState<string>(() => scheduleZone(null).zone);
  const [upcoming, setUpcoming] = useState<ScheduleUpcoming[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  // Focus goes to the choices when they open, so the keyboard does not have to cross the page to reach them. To the
  // popover itself: the scheduled times arrive a moment later, above the picker, and Tab must reach them first.
  useEffect(() => {
    if (open) popoverRef.current?.focus();
  }, [open]);

  // The site's clock and its next scheduled times, read when the control is opened (they change as people work).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .getSchedule(projectId)
      .then((s) => {
        if (!alive) return;
        setZone(scheduleZone(s.timeZone).zone);
        setUpcoming(s.upcoming.filter((u) => u.kind !== 'rebuild').slice(0, MOMENT_CHOICES));
      })
      .catch(() => {}); // the quick picks and the picker still work
    return () => {
      alive = false;
    };
  }, [open, projectId]);

  // Escape or a click outside closes it; Escape gives focus back to the chip.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      chipRef.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    // Focus going into the preview frame (a click or Tab into the site) blurs this window: the choices close.
    const onWindowBlur = () => setOpen(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [open]);

  const now = Date.now();
  const presets: DateTimePreset[] = goLivePresets(zone, now);
  const pick = (iso: string | null) => {
    onChange(iso);
    setOpen(false);
    chipRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      className={`pointer-events-auto relative ${className}`}
      // Tabbing out of the choices closes them (a click outside does, above), read once focus has settled: Tab past
      // the last control lands on the page itself, with nothing to say where it went. A click on a bare part of the
      // popover focuses the popover (tabIndex -1), so it stays. Focus that fell to the page because the calendar
      // redrew the day that had it (the element is gone) is not a move away: it goes back to the popover.
      onBlur={(e) => {
        if (!open) return;
        const left = e.target;
        setTimeout(() => {
          const now = document.activeElement;
          if (rootRef.current?.contains(now)) return;
          if (now === document.body && !left.isConnected) {
            popoverRef.current?.focus();
            return;
          }
          setOpen(false);
        }, 0);
      }}
    >
      <div className="inline-flex items-center overflow-hidden rounded-full bg-white/95 text-[12px] font-medium text-slate-700 shadow-md ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/95 dark:text-slate-200 dark:ring-white/15">
        <button
          ref={chipRef}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? popoverId : undefined}
          aria-label={asOf ? `Showing the site as of ${formatInZone(asOf, zone)} — change` : 'Show the site as of another date'}
          title={asOf ? undefined : 'Show the site as of another date'}
          className={`inline-flex items-center gap-1.5 py-1 pl-2.5 pr-2 hover:bg-slate-50 dark:hover:bg-white/10 ${asOf ? 'text-indigo-700 dark:text-indigo-300' : ''}`}
        >
          {busy ? (
            <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
          ) : (
            <CalendarClock aria-hidden className="h-3.5 w-3.5" />
          )}
          <span>{asOf ? `As of ${formatInZone(asOf, zone)}` : 'Today'}</span>
          <ChevronDown aria-hidden className="h-3 w-3 opacity-60" />
        </button>
        {asOf && (
          <button type="button" onClick={() => pick(null)} aria-label="Back to today" title="Back to today" className="border-l border-slate-200 px-2 py-1 hover:bg-slate-50 dark:border-white/15 dark:hover:bg-white/10">
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {open && (
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-label="Show the site as of"
          tabIndex={-1}
          // Opens upwards from the chip, and scrolls inside itself rather than off the top of a short window.
          className="absolute bottom-full left-0 mb-2 max-h-[calc(100dvh-4.5rem)] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl bg-white p-3 outline-none text-[13px] text-slate-700 shadow-xl ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-white/15"
        >
          <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
            See the site as it will be at a moment: the pages, entries and elements scheduled by then. Nothing is saved or deployed.
          </p>
          {upcoming.length > 0 && (
            <div className="mb-3">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Scheduled</p>
              <ul className="flex flex-col gap-1">
                {upcoming.map((u) => (
                  <li key={`${u.kind}:${u.scope}:${u.entityId}:${u.action}:${u.at}`}>
                    <button type="button" onClick={() => pick(u.at)} className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1 text-left hover:bg-indigo-50 dark:hover:bg-white/10">
                      {/* Wraps rather than cutting off: two banners on one page differ only at the end of the line. */}
                      <span className="min-w-0 flex-1 break-words">{momentCaption(u)}</span>
                      <time dateTime={u.at} className="shrink-0 tabular-nums text-xs text-slate-500 dark:text-slate-400" title={relativeFromNow(u.at, now)}>
                        {formatInZone(u.at, zone)}
                      </time>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <DateTimeSelect label="Show the site as of" value={asOf ?? ''} zone={zone} presets={presets} onChange={(iso) => pick(iso)} now={now} stacked applyOn="done" />
          {asOf && (
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              On the site’s clock: {utcToWallTime(asOf, zone).replace('T', ' ')} ({zone}).
            </p>
          )}
        </div>
      )}
    </div>
  );
}

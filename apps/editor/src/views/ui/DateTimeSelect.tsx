import { useEffect, useId, useRef, useState } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { Calendar, time, type FormatDateString, type Options } from 'vanilla-calendar-pro';
import 'vanilla-calendar-pro/styles/index.css';
import './date-time-select.css';
import { formatInZone, relativeFromNow, utcToWallTime, wallTimeToUtc } from '../../lib/zoned-time';
import { defaultWall, wallNow, type DateTimePreset } from '../publish/schedule-presets';
import { glassInput, smallGhostButton } from '../../theme';

interface Draft {
  /** "YYYY-MM-DD" on the zone's clock. */
  date: string;
  /** "HH:mm" on the zone's clock. */
  time: string;
}

const split = (wall: string): Draft => ({ date: wall.slice(0, 10), time: wall.slice(11, 16) });
/** The library reports "9:05" for 09:05 on some paths; the wall-time format wants two digits each. */
const pad = (t: string): string => t.replace(/^(\d):/, '0$1:');

/**
 * A date and time on a named zone's clock, kept as a UTC moment: the platform's date-time picker (the same
 * Vanilla Calendar Pro calendar with its 24-hour time control the sites' DateTimePicker component uses), opened
 * from a field that reads the moment in words ("Sun, 20 Dec 2026, 09:00 · in 5 days").
 *
 * The calendar opens IN PLACE under the field rather than as a floating popup: inside a scrolling modal a popup
 * has to be pinned to its field by hand, and the sites' runtime needed exactly that fix. One-click `presets`
 * ("Tomorrow, 09:00") come first, because a schedule is usually one of a handful of obvious times.
 *
 * Every pick takes effect at once. Opening an empty field shows a sensible time (09:00 today, or tomorrow once
 * that has passed) without setting it; Done sets what is shown. Escape closes the picker (not the dialog around
 * it) and focus returns to the field.
 */
export function DateTimeSelect({
  label,
  value,
  zone,
  onChange,
  presets = [],
  disabled = false,
  disabledText = '',
  placeholder = 'Pick a date and time',
  seed,
  minDay,
  now = Date.now(),
  stacked = false,
  applyOn = 'change',
}: {
  /** The field's accessible name (the visible label is the caller's). */
  label: string;
  /** UTC ISO moment, '' = none. */
  value: string;
  /** IANA zone whose clock the picker shows. */
  zone: string;
  onChange: (iso: string) => void;
  presets?: readonly DateTimePreset[];
  disabled?: boolean;
  /** Shown in the field while it is disabled. */
  disabledText?: string;
  placeholder?: string;
  /** Where an empty picker opens ("YYYY-MM-DDTHH:mm" on the zone's clock); default 09:00 today or tomorrow. */
  seed?: string;
  /** The first day that can be picked when later than today ("YYYY-MM-DD"), e.g. a take-down's go-live day. */
  minDay?: string;
  now?: number;
  /**
   * Always one column (quick picks, calendar, Done) — for a narrow container such as a popover. The side-by-side
   * layout keys off the WINDOW's width, so in a narrow box on a wide screen it would spill out of it.
   */
  stacked?: boolean;
  /**
   * When a value is handed to `onChange`: on every day and time picked (a form field, saved later), or only on Done
   * and on a quick pick — where each value costs something, such as the preview rebuilding the site as of it.
   */
  applyOn?: 'change' | 'done';
}) {
  // The side-by-side classes, or none when stacked (each literal stays whole, so Tailwind still sees it).
  const wide = (classes: string): string => (stacked ? '' : classes);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => split(value ? utcToWallTime(value, zone) : (seed ?? defaultWall(zone, now))));
  // The calendar's callbacks are bound once per build; they read the latest draft and onChange through refs.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const hostRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLButtonElement>(null);
  const valueId = useId();
  // Rebuilds the calendar on the draft each time the field is opened.
  const [build, setBuild] = useState(0);
  const today = wallNow(zone, now).slice(0, 10);
  const firstDay = minDay && minDay > today ? minDay : today;
  // What the field holds, on the zone's clock to the minute — what an untouched picker shows.
  const shown = value ? utcToWallTime(value, zone) : '';

  // A field switched off while open (the page was set to Published) must not reopen when switched back on.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const applyOnRef = useRef(applyOn);
  applyOnRef.current = applyOn;
  /** Takes `next` as the draft, and hands it on — unless it is a step on the way (`final` false) and only Done applies. */
  const commit = (next: Draft, final = true): void => {
    setDraft(next);
    draftRef.current = next;
    if (!final && applyOnRef.current === 'done') return;
    const at = wallTimeToUtc(`${next.date}T${next.time}`, zone);
    if (at) onChangeRef.current(at);
  };

  const toggle = (): void => {
    if (!open) {
      setDraft(split(shown || seed || defaultWall(zone, now)));
      setBuild((b) => b + 1);
    }
    setOpen(!open);
  };

  /** Closes the picker and puts focus back on the field (the control that had it may be gone). */
  const close = (): void => {
    setOpen(false);
    fieldRef.current?.focus();
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!open || !host) return;
    const { date, time: clock } = draftRef.current;
    const [year, month] = date.split('-').map(Number);
    const options: Options = {
      extensions: [time],
      selectionTimeMode: 24,
      selectionDatesMode: 'single',
      enableDateToggle: false,
      selectedDates: [date as FormatDateString],
      selectedTime: clock,
      selectedMonth: (month! - 1) as Options['selectedMonth'],
      selectedYear: year!,
      // A schedule looks forward: days before today (on the site's clock) cannot be picked — except the day of a
      // time that has already passed, which has to show as the one selected.
      dateMin: (date < firstDay ? date : firstDay) as FormatDateString,
      firstWeekday: 1,
      // One-minute steps: a range input snaps its value to its step, and 23:59 must not become 23:55.
      timeStepMinute: 1,
      locale: 'en-GB',
      onClickDate(self) {
        const picked = self.context.selectedDates[0];
        if (picked) commit({ ...draftRef.current, date: picked }, false);
      },
      onChangeTime(self, _event, isError) {
        if (!isError && self.context.selectedTime) commit({ ...draftRef.current, time: pad(self.context.selectedTime) }, false);
      },
    };
    // SECURITY: no HTML-accepting options (popups, labels, custom layouts) — as in the sites' runtime.
    const calendar = new Calendar(host, options);
    calendar.init();
    return () => calendar.destroy();
    // `commit` only reads refs; the calendar is rebuilt when opened, not on every render.
  }, [open, build, firstDay]);

  const pickPreset = (p: DateTimePreset): void => {
    commit(split(p.wall));
    close();
  };

  return (
    <div
      className="flex flex-col gap-2"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation(); // close the picker, not the dialog around it — from the field or from inside
          close();
        }
      }}
    >
      <div className="flex items-center gap-1.5">
        <button
          ref={fieldRef}
          type="button"
          aria-label={label}
          // The name is the field's; what it holds (or why it is off) is read after it.
          aria-describedby={valueId}
          aria-expanded={open}
          disabled={disabled}
          onClick={toggle}
          className={`${glassInput} flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left font-normal disabled:cursor-not-allowed disabled:opacity-60`}
        >
          <CalendarClock aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
          {disabled ? (
            <span className="min-w-0 truncate text-slate-500 dark:text-slate-400">{disabledText}</span>
          ) : value ? (
            <>
              <span className="min-w-0 truncate text-slate-800 dark:text-slate-100">{formatInZone(value, zone)}</span>
              <span className="ml-auto shrink-0 text-[11px] text-slate-500 dark:text-slate-400">{relativeFromNow(value, now)}</span>
            </>
          ) : (
            <span className="min-w-0 truncate text-slate-500 dark:text-slate-400">{placeholder}</span>
          )}
        </button>
        <span id={valueId} hidden>
          {disabled ? disabledText : value ? `${formatInZone(value, zone)}, ${relativeFromNow(value, now)}` : placeholder}
        </span>
        {value && !disabled && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => {
              onChange('');
              close(); // this button goes with the value: focus goes back to the field
            }}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {open && !disabled && (
        <div
          role="group"
          aria-label={`Choose ${label.toLowerCase()}`}
          // Phone: quick picks, then the calendar, then Done. Wider: the calendar on the left, the quick picks
          // beside it, Done under them — every choice in view without scrolling the modal.
          className={`sw-dts grid gap-3 rounded-xl border border-slate-200 bg-white/80 p-3 shadow-sm ${wide('sm:grid-cols-[auto_1fr]')} dark:border-white/10 dark:bg-slate-900/80`}
        >
          {presets.length > 0 && (
            <div className={`flex flex-col gap-1.5 ${wide('sm:col-start-2 sm:row-start-1')}`}>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Quick picks</span>
              <div className={`flex flex-wrap gap-1.5 ${wide('sm:flex-col sm:items-stretch')}`}>
                {presets.map((p) => (
                  <button key={p.label} type="button" className={`${smallGhostButton} ${wide('sm:justify-start')}`} onClick={() => pickPreset(p)}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div key={build} ref={hostRef} className={`min-w-0 ${wide('sm:col-start-1 sm:row-span-2 sm:row-start-1')}`} />
          <div className={`flex flex-wrap items-center justify-between gap-2 ${wide('sm:col-start-2 sm:row-start-2 sm:flex-col sm:items-stretch sm:self-end')}`}>
            <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
              {formatInZone(wallTimeToUtc(`${draft.date}T${draft.time}`, zone) ?? '', zone)}
            </span>
            <button
              type="button"
              className={smallGhostButton}
              onClick={() => {
                // Only a change is written: a stored time re-read to the minute (seconds from an agent, the
                // repeated autumn hour) must not be rewritten by opening and closing the picker.
                const { date, time: clock } = draftRef.current;
                if (`${date}T${clock}` !== shown) commit(draftRef.current);
                close();
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

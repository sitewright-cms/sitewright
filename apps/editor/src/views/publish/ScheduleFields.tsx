import { DateTimeSelect } from '../ui/DateTimeSelect';
import { scheduleZone } from './ScheduledPublishing';
import { goLivePresets, takeDownPresets, takeDownStart } from './schedule-presets';

/** The two scheduled moments as the forms hold them: UTC ISO strings, '' = none. */
export interface ScheduleValues {
  publishAt: string;
  unpublishAt: string;
}

/**
 * Why the moments cannot be saved, or null. The server refuses the same thing. Judged on what a save WRITES: a
 * published item's go-live is dropped, so it cannot block a take-down the person can see.
 */
export function scheduleProblem(value: ScheduleValues, status: 'draft' | 'published'): string | null {
  const v = scheduleToSave(value, status);
  if (v.publishAt && v.unpublishAt && Date.parse(v.unpublishAt) <= Date.parse(v.publishAt)) {
    return 'The take-down time must come after the go-live time.';
  }
  return null;
}

/**
 * What a save writes. A go-live only means something for an item that is not live yet, so a published item
 * drops it (the field is disabled then); empty means "not scheduled" and is left out.
 */
export function scheduleToSave(v: ScheduleValues, status: 'draft' | 'published'): { publishAt?: string; unpublishAt?: string } {
  return {
    ...(v.publishAt && status === 'draft' ? { publishAt: v.publishAt } : {}),
    ...(v.unpublishAt ? { unpublishAt: v.unpublishAt } : {}),
  };
}

/**
 * Go-live and take-down times for a page or a dataset entry, picked with the platform's date-time picker on the
 * SITE's clock (its time zone, else the browser's — said under the fields) and kept in UTC. Each field offers the
 * obvious times in one click; `noun` reads "page" or "entry".
 */
export function ScheduleFields({
  value,
  status,
  timeZone,
  noun,
  onChange,
  now = Date.now(),
}: {
  value: ScheduleValues;
  status: 'draft' | 'published';
  timeZone: string | null | undefined;
  noun: 'page' | 'entry';
  onChange: (next: ScheduleValues) => void;
  now?: number;
}) {
  const { zone, note } = scheduleZone(timeZone);
  const problem = scheduleProblem(value, status);
  const live = status === 'published';
  const passed = (iso: string) => iso !== '' && Date.parse(iso) <= now;
  const goLive = live ? '' : value.publishAt;

  const label = (text: string) => <span className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-200">{text}</span>;
  const hint = (text: string) => <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">{text}</span>;

  return (
    <div className="flex flex-col gap-4">
      <div>
        {label('Goes live')}
        <DateTimeSelect
          label="Goes live at"
          value={goLive}
          zone={zone}
          now={now}
          presets={goLivePresets(zone, now)}
          disabled={live}
          disabledText={`Already live — switch the ${noun} to Draft to schedule when it goes live`}
          placeholder={`Not scheduled — the ${noun} stays a draft`}
          onChange={(publishAt) => onChange({ ...value, publishAt })}
        />
        {passed(goLive) && hint(`This time has passed: the ${noun} goes live within a minute of saving.`)}
      </div>
      <div>
        {label('Comes down')}
        <DateTimeSelect
          label="Comes down at"
          value={value.unpublishAt}
          zone={zone}
          now={now}
          presets={takeDownPresets(zone, now, goLive)}
          {...takeDownStart(zone, now, goLive)}
          placeholder={live ? `Not scheduled — the ${noun} stays live` : `Not scheduled — once live, the ${noun} stays live`}
          onChange={(unpublishAt) => onChange({ ...value, unpublishAt })}
        />
        {passed(value.unpublishAt) && hint(`This time has passed: the ${noun} comes down within a minute of saving.`)}
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {note} At each time the site is deployed to all its deploy targets, as it is saved then.
      </p>
      {problem && (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {problem}
        </p>
      )}
    </div>
  );
}

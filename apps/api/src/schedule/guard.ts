import { ScheduleInstantSchema } from '@sitewright/schema';

/**
 * Who may schedule. A go-live or take-down time, an element's show time and the daily rebuild each deploy the
 * project at their moment, so behind a token (an agent, an API key) setting or moving one needs the `deploy`
 * capability, exactly as deploying now does. Clearing one
 * needs nothing more than the write: it deploys nothing. A signed-in member may deploy, so may schedule.
 */

export const SCHEDULE_NEEDS_DEPLOY =
  'Setting a scheduled time — a go-live or take-down (publishAt / unpublishAt), an element\'s data-sw-show-from / data-sw-show-until, or the daily rebuild (website.dailyRebuild) — deploys the site at that moment, so it needs the "deploy" capability, which this connection does not have. Ask the user to grant it, or to set the time in the editor.';

const MOMENTS = ['publishAt', 'unpublishAt'] as const;

/** The content kinds a scheduled time can be written in: its own (page, entry), in markup (page, template, snippet, the settings' shared parts), and the daily rebuild (settings). */
export const SCHEDULABLE_KINDS: ReadonlySet<string> = new Set(['page', 'entry', 'template', 'snippet', 'settings']);

/** An element time written as a literal: `data-sw-show-from="…"` / `data-sw-show-until=…` (a template-filled one deploys nothing). */
const ELEMENT_TIME_RE = /data-sw-show-(from|until)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
/**
 * Every literal element time in `item` (any string at any depth), as "from|value" / "until|value".
 *
 * ★ UNBOUNDED on purpose: this decides whether a token may write, so it must find every time the indexer could
 * (schedule/element-moments.ts) — a walk that stopped after N strings or at some depth was a way past it. The body
 * is size-capped, and the walk is iterative, so no shape costs more than one pass over it.
 */
export function elementTimes(item: unknown): Set<string> {
  const found = new Set<string>();
  const stack: unknown[] = [item];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') {
      if (!v.includes('data-sw-show-')) continue;
      for (const m of v.matchAll(ELEMENT_TIME_RE)) {
        const value = (m[2] ?? m[3] ?? m[4] ?? '').trim();
        if (value && !value.includes('{{')) found.add(`${m[1]!.toLowerCase()}|${value}`);
      }
    } else if (Array.isArray(v)) {
      for (const x of v) stack.push(x);
    } else if (v && typeof v === 'object') {
      for (const x of Object.values(v)) stack.push(x);
    }
  }
  return found;
}

const dailyRebuildAt = (item: unknown): unknown => field(field(field(item, 'website'), 'dailyRebuild'), 'at');

/** A moment as stored (UTC), or the raw value when it is not a valid one (the schema refuses it later). */
function canonical(v: unknown): unknown {
  const parsed = ScheduleInstantSchema.safeParse(v);
  return parsed.success ? parsed.data : v;
}

const field = (item: unknown, key: string): unknown =>
  item !== null && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>)[key] : undefined;

/**
 * Whether the write sets a scheduled time the stored item does not already have (a new one, or one moved): a
 * page's or entry's go-live / take-down, an element's show-from / show-until written in its markup, or the daily
 * rebuild in the settings. Any content kind may be passed; each check only finds what that kind can hold.
 */
export function introducesSchedule(prior: unknown, next: unknown): boolean {
  const moment = MOMENTS.some((key) => {
    const value = field(next, key);
    return value !== undefined && value !== null && canonical(value) !== canonical(field(prior, key));
  });
  if (moment) return true;
  const rebuild = dailyRebuildAt(next);
  if (rebuild !== undefined && rebuild !== null && rebuild !== dailyRebuildAt(prior)) return true;
  const times = elementTimes(next);
  if (times.size === 0) return false;
  const before = elementTimes(prior);
  return [...times].some((t) => !before.has(t));
}

/** Whether an import bundle's pages or entries carry a moment, or anything in it an element time or the daily rebuild. */
export function bundleSchedules(bundle: unknown): boolean {
  const list = (key: string): unknown[] => {
    const v = field(bundle, key);
    return Array.isArray(v) ? v : [];
  };
  if ([...list('pages'), ...list('entries')].some((item) => MOMENTS.some((key) => field(item, key) !== undefined && field(item, key) !== null))) return true;
  if (dailyRebuildAt(field(bundle, 'project')) !== undefined || dailyRebuildAt(bundle) !== undefined) return true;
  return elementTimes(bundle).size > 0;
}

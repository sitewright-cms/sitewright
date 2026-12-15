import { ScheduleInstantSchema } from '@sitewright/schema';

/**
 * Who may schedule. A go-live or take-down time deploys the project at that moment, so behind a token (an agent,
 * an API key) setting or moving one needs the `deploy` capability, exactly as deploying now does. Clearing one
 * needs nothing more than the write: it deploys nothing. A signed-in member may deploy, so may schedule.
 */

export const SCHEDULE_NEEDS_DEPLOY =
  'Setting a go-live or take-down time (publishAt / unpublishAt) deploys the site at that moment, so it needs the "deploy" capability, which this connection does not have. Ask the user to grant it, or to set the time in the editor.';

const MOMENTS = ['publishAt', 'unpublishAt'] as const;

/** A moment as stored (UTC), or the raw value when it is not a valid one (the schema refuses it later). */
function canonical(v: unknown): unknown {
  const parsed = ScheduleInstantSchema.safeParse(v);
  return parsed.success ? parsed.data : v;
}

const field = (item: unknown, key: string): unknown =>
  item !== null && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>)[key] : undefined;

/** Whether the write sets a moment the stored item does not already have (a new one, or one moved). */
export function introducesSchedule(prior: unknown, next: unknown): boolean {
  return MOMENTS.some((key) => {
    const value = field(next, key);
    return value !== undefined && value !== null && canonical(value) !== canonical(field(prior, key));
  });
}

/** Whether an import bundle's pages or entries carry a moment. */
export function bundleSchedules(bundle: unknown): boolean {
  const list = (key: string): unknown[] => {
    const v = field(bundle, key);
    return Array.isArray(v) ? v : [];
  };
  return [...list('pages'), ...list('entries')].some((item) => MOMENTS.some((key) => field(item, key) !== undefined && field(item, key) !== null));
}

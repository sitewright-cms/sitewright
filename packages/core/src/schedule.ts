/**
 * SCHEDULED PUBLISHING — the one rule for "is this page or entry live at this moment?".
 *
 * A page or a dataset entry may carry two moments (see `ScheduleFields` in the schema): at `publishAt` it goes
 * live, at `unpublishAt` it comes down. The site only changes when it is built, so the server deploys a project
 * at each of its moments and then SETTLES them ({@link settleSchedule}): the stored status takes the new state
 * and the moment is removed. Every build also decides by the time it runs ({@link isLiveAt}), so a moment that
 * has passed counts even in a build that runs before it is settled — a deploy a second after the go-live
 * already contains the page.
 */

/** The fields this module reads: a stored status and the two optional moments (UTC ISO strings). */
export interface Schedulable {
  status?: 'draft' | 'published' | undefined;
  publishAt?: string | undefined;
  unpublishAt?: string | undefined;
}

/** One moment still to come. */
export interface UpcomingMoment {
  at: string;
  action: 'publish' | 'unpublish';
}

const passed = (at: string | undefined, now: number): boolean => at !== undefined && Date.parse(at) <= now;

/**
 * Whether the item is live at `now` (ms since the epoch).
 *
 * The stored status, then each moment that has passed. The schema guarantees a take-down comes after a go-live,
 * so a passed take-down always has the last word. `publishedByDefault`: what an ABSENT status means — a page is
 * published unless it says otherwise, an entry is a draft.
 */
export function isLiveAt(item: Schedulable, publishedByDefault: boolean, now: number): boolean {
  if (passed(item.unpublishAt, now)) return false;
  if (passed(item.publishAt, now)) return true;
  return item.status === undefined ? publishedByDefault : item.status === 'published';
}

/**
 * The item with every moment that has passed applied: `status` set to what {@link isLiveAt} says, the passed
 * moments removed, a moment still to come kept. `null` when nothing has passed, so a caller writes only what
 * changed. Returns a new object; the one given is not changed.
 */
export function settleSchedule<T extends Schedulable>(item: T, publishedByDefault: boolean, now: number): T | null {
  const goLivePassed = passed(item.publishAt, now);
  const takeDownPassed = passed(item.unpublishAt, now);
  if (!goLivePassed && !takeDownPassed) return null;
  const { publishAt, unpublishAt, ...rest } = item;
  return {
    ...rest,
    status: isLiveAt(item, publishedByDefault, now) ? 'published' : 'draft',
    ...(goLivePassed || publishAt === undefined ? {} : { publishAt }),
    ...(takeDownPassed || unpublishAt === undefined ? {} : { unpublishAt }),
  } as T;
}

/** The item's moments still to come, earliest first. */
export function upcomingMoments(item: Schedulable, now: number): UpcomingMoment[] {
  const moments: UpcomingMoment[] = [];
  if (item.publishAt !== undefined && !passed(item.publishAt, now)) moments.push({ at: item.publishAt, action: 'publish' });
  if (item.unpublishAt !== undefined && !passed(item.unpublishAt, now)) moments.push({ at: item.unpublishAt, action: 'unpublish' });
  return moments.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

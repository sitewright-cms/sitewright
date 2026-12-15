import { and, eq, isNull, sql } from 'drizzle-orm';
import { utcToWallTime, wallTimeToUtc } from '@sitewright/core';
import type { Database } from '../db/client.js';
import { content, projects, type ScheduleRunItem } from '../db/schema.js';

/**
 * THE DAILY REBUILD — `website.dailyRebuild.at` ("03:00" on the site's clock): the project is built and deployed
 * once a day, so what depends on the date stays current (see the setting in packages/schema/src/website.ts). The
 * scheduler records it like any scheduled moment — once per day, ever — and skips it while saved changes are not
 * deployed yet (scheduler.ts).
 */

export const DAILY_REBUILD_LABEL = 'Daily rebuild';

/** "YYYY-MM-DD" moved by `days`. */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** `at` (HH:MM) on `zone`'s clock on the day `date`, as UTC ms. */
function atOn(date: string, at: string, zone: string): number {
  return Date.parse(wallTimeToUtc(`${date}T${at}`, zone) ?? `${date}T${at}:00Z`);
}

/** The latest daily time at or before `now`. */
export function lastDailyAt(at: string, zone: string, now: number): number {
  const today = utcToWallTime(new Date(now).toISOString(), zone).slice(0, 10);
  const t = atOn(today, at, zone);
  return t <= now ? t : atOn(addDays(today, -1), at, zone);
}

/** The first daily time after `now`. */
export function nextDailyAt(at: string, zone: string, now: number): number {
  const today = utcToWallTime(new Date(now).toISOString(), zone).slice(0, 10);
  const t = atOn(today, at, zone);
  return t > now ? t : atOn(addDays(today, 1), at, zone);
}

export function dailyRebuildItem(at: number): ScheduleRunItem {
  return { kind: 'rebuild', scope: '', entityId: 'daily', label: DAILY_REBUILD_LABEL, action: 'rebuild', at: new Date(at).toISOString() };
}

export interface DailyRebuildSetting {
  projectId: string;
  /** HH:MM on the site's clock. */
  at: string;
  zone: string;
  /** When the settings were last saved: a time before that is not owed (switching it on at 15:00 does not rebuild for 03:00). */
  updatedAt: number;
}

/**
 * The condition `content_daily_rebuild_idx` is defined by (db/schema.ts), repeated word for word: SQLite uses a
 * partial index only when the query's WHERE contains its condition.
 */
const DAILY_REBUILD_CONDITION = sql`${content.kind} = 'settings' AND json_extract(${content.data}, '$.website.dailyRebuild') IS NOT NULL`;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class DailyRebuildSource {
  constructor(private readonly db: Database) {}

  /** The query {@link settings} runs, unexecuted (a test asks SQLite for its plan, to prove the index is used). */
  settingsQuery(projectId?: string) {
    return this.db
      .select({
        projectId: content.projectId,
        at: sql<string | null>`json_extract(${content.data}, '$.website.dailyRebuild.at')`,
        zone: sql<string | null>`json_extract(${content.data}, '$.website.timeZone')`,
        updatedAt: content.updatedAt,
      })
      .from(content)
      .innerJoin(projects, eq(projects.id, content.projectId))
      .where(and(DAILY_REBUILD_CONDITION, isNull(content.deletedAt), isNull(projects.deletedAt), projectId ? eq(content.projectId, projectId) : undefined));
  }

  /** The projects (or one project) with a daily rebuild switched on. */
  async settings(projectId?: string): Promise<DailyRebuildSetting[]> {
    const rows = await this.settingsQuery(projectId);
    return rows
      .filter((r) => typeof r.at === 'string' && HHMM.test(r.at))
      .map((r) => ({ projectId: r.projectId, at: r.at!, zone: typeof r.zone === 'string' && r.zone ? r.zone : 'UTC', updatedAt: r.updatedAt.getTime() }));
  }

  /** The rebuilds owed by `now`: each project's latest daily time, when it came after the settings were saved. */
  async due(now: Date): Promise<Array<{ projectId: string; item: ScheduleRunItem }>> {
    const t = now.getTime();
    return (await this.settings())
      .map((s) => ({ s, at: lastDailyAt(s.at, s.zone, t) }))
      .filter(({ s, at }) => at > s.updatedAt)
      .map(({ s, at }) => ({ projectId: s.projectId, item: dailyRebuildItem(at) }));
  }
}

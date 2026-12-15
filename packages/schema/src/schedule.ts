import { z } from 'zod';

/**
 * A moment a page or dataset entry goes live, or comes down, by itself. Written as an ISO 8601 date-time with a
 * zone (`2026-12-20T08:00:00Z`, or `2026-12-20T09:00:00+01:00`); stored in UTC (`2026-12-20T08:00:00.000Z`), so
 * one moment is one string and stored moments compare as text.
 */
export const ScheduleInstantSchema = z.iso
  .datetime({ offset: true, message: 'a date and time with its zone, e.g. 2026-12-20T08:00:00Z or 2026-12-20T09:00:00+01:00' })
  .transform((v) => new Date(v).toISOString());

/**
 * The two scheduled moments a page or an entry may carry. At `publishAt` the item becomes published; at
 * `unpublishAt` it becomes a draft. The site only changes when it is built, so the server deploys the project at
 * each moment; a build also decides by the time it runs, so a moment that has passed counts even before then.
 */
export const ScheduleFields = {
  /** When the item goes live by itself. Until then it is not on the site (unless it is published already). */
  publishAt: ScheduleInstantSchema.optional(),
  /** When the item comes down by itself: from then on it is a draft, off the site. */
  unpublishAt: ScheduleInstantSchema.optional(),
};

/** The shape {@link checkScheduleOrder} reads. */
export interface ScheduleMoments {
  publishAt?: string | undefined;
  unpublishAt?: string | undefined;
}

/** A take-down at or before the go-live would leave the item never shown, which is never what was meant. */
export function checkScheduleOrder(item: ScheduleMoments, ctx: z.RefinementCtx): void {
  if (item.publishAt !== undefined && item.unpublishAt !== undefined && Date.parse(item.unpublishAt) <= Date.parse(item.publishAt)) {
    ctx.addIssue({ code: 'custom', path: ['unpublishAt'], message: 'the take-down time must come after the go-live time' });
  }
}

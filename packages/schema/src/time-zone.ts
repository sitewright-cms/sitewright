import { z } from 'zod';

/** True for an IANA time zone this runtime knows (`Europe/Berlin`, `Africa/Windhoek`, `UTC`). */
export function isTimeZone(value: unknown): boolean {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
/** A time zone, stored by its canonical name (`europe/berlin` becomes `Europe/Berlin`), so one zone is one string. */
export const TimeZoneSchema = z
  .string()
  .refine(isTimeZone, 'an IANA time zone, e.g. Europe/Berlin')
  .transform((tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone);

import { describe, it, expect } from 'vitest';
import { EntrySchema, PageSchema, PagePatchSchema, ScheduleInstantSchema, WebsiteSettingsSchema } from '../src/index.js';

const page = { id: 'launch', path: 'launch', title: 'Launch' };
const entry = { id: 'post_1', dataset: 'posts' };

describe('scheduled moments', () => {
  it('stores a moment in UTC, whatever zone it was written in', () => {
    expect(ScheduleInstantSchema.parse('2026-12-20T09:00:00+01:00')).toBe('2026-12-20T08:00:00.000Z');
    expect(ScheduleInstantSchema.parse('2026-12-20T08:00:00Z')).toBe('2026-12-20T08:00:00.000Z');
    expect(PageSchema.parse({ ...page, status: 'draft', publishAt: '2026-12-20T09:00:00+01:00' }).publishAt).toBe('2026-12-20T08:00:00.000Z');
    expect(EntrySchema.parse({ ...entry, unpublishAt: '2027-01-01T00:00:00Z' }).unpublishAt).toBe('2027-01-01T00:00:00.000Z');
  });

  it('refuses a moment without its zone: it would mean a different time to every reader', () => {
    for (const v of ['2026-12-20T08:00:00', '2026-12-20 08:00', '2026-12-20', 'tomorrow', 1734681600000]) {
      expect(ScheduleInstantSchema.safeParse(v).success, String(v)).toBe(false);
    }
  });

  it('refuses a take-down at or before the go-live, on a page and on an entry', () => {
    const at = { publishAt: '2026-12-20T08:00:00Z', unpublishAt: '2026-12-20T08:00:00Z' };
    const p = PageSchema.safeParse({ ...page, ...at });
    expect(p.success).toBe(false);
    expect(p.error?.issues[0]?.path).toEqual(['unpublishAt']);
    expect(EntrySchema.safeParse({ ...entry, ...at }).success).toBe(false);
    expect(EntrySchema.safeParse({ ...entry, ...at, unpublishAt: '2026-12-31T23:00:00Z' }).success).toBe(true);
  });

  it('a page patch may set or clear the moments', () => {
    expect(PagePatchSchema.parse({ id: 'launch', publishAt: '2026-12-20T08:00:00Z' })).toMatchObject({ publishAt: '2026-12-20T08:00:00.000Z' });
  });

  it('the site time zone is stored by its canonical name', () => {
    expect(WebsiteSettingsSchema.parse({ timeZone: 'europe/berlin' }).timeZone).toBe('Europe/Berlin');
    expect(WebsiteSettingsSchema.safeParse({ timeZone: 'Mars/Olympus' }).success).toBe(false);
  });
});

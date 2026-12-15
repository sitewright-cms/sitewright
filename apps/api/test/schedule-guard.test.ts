import { describe, it, expect } from 'vitest';
import { bundleSchedules, introducesSchedule } from '../src/schedule/guard.js';

const AT = '2026-12-20T08:00:00.000Z';

describe('what counts as scheduling (needs `deploy` through a token)', () => {
  it('setting a moment, or moving one, does', () => {
    expect(introducesSchedule({}, { publishAt: AT })).toBe(true);
    expect(introducesSchedule(null, { unpublishAt: AT })).toBe(true);
    expect(introducesSchedule({ publishAt: AT }, { publishAt: '2026-12-20T09:00:00.000Z' })).toBe(true);
    expect(introducesSchedule({ publishAt: AT }, { publishAt: AT, unpublishAt: '2026-12-21T08:00:00.000Z' })).toBe(true);
  });

  it('keeping a moment does not — however its zone is written', () => {
    expect(introducesSchedule({ publishAt: AT }, { publishAt: AT })).toBe(false);
    expect(introducesSchedule({ publishAt: AT }, { publishAt: '2026-12-20T09:00:00+01:00' })).toBe(false);
    expect(introducesSchedule({ publishAt: AT }, { publishAt: '2026-12-20T08:00:00Z' })).toBe(false);
  });

  it('clearing one, or leaving it out, does not', () => {
    expect(introducesSchedule({ publishAt: AT }, {})).toBe(false);
    expect(introducesSchedule({ publishAt: AT }, { publishAt: null })).toBe(false);
    expect(introducesSchedule({ publishAt: AT }, 'not an object')).toBe(false);
  });

  it('a value that is not a moment is compared as written (the schema refuses it afterwards)', () => {
    expect(introducesSchedule({}, { publishAt: 'tomorrow' })).toBe(true);
  });

  it('an import carrying any moment on a page or an entry', () => {
    expect(bundleSchedules({ pages: [{ id: 'a' }], entries: [{ id: 'e' }] })).toBe(false);
    expect(bundleSchedules({ pages: [{ id: 'a', publishAt: AT }] })).toBe(true);
    expect(bundleSchedules({ entries: [{ id: 'e', unpublishAt: AT }] })).toBe(true);
    expect(bundleSchedules({ pages: 'nope' })).toBe(false);
    expect(bundleSchedules(null)).toBe(false);
  });
});

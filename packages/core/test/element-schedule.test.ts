import { describe, it, expect } from 'vitest';
import { elementMomentsAfter, isElementShownAt, readElementMoment, readElementWindow } from '../src/element-schedule.js';
import { utcToWallTime, wallTimeToUtc } from '../src/zoned-time.js';

const BERLIN = 'Europe/Berlin';
const iso = (ms: number | null | undefined) => (ms == null ? ms : new Date(ms).toISOString());

describe('readElementMoment — what a show-from / show-until value means', () => {
  it('a time with a zone is that moment; without one, the site clock', () => {
    expect(iso(readElementMoment('2026-12-24T18:00:00+01:00', 'from', 'UTC'))).toBe('2026-12-24T17:00:00.000Z');
    expect(iso(readElementMoment('2026-12-24T18:00:00Z', 'from', BERLIN))).toBe('2026-12-24T18:00:00.000Z');
    expect(iso(readElementMoment('2026-12-24T18:00', 'from', BERLIN))).toBe('2026-12-24T17:00:00.000Z');
    expect(iso(readElementMoment('2026-07-24 18:00:30', 'from', BERLIN))).toBe('2026-07-24T16:00:30.000Z'); // summer time, a space, seconds
  });

  it('a date alone: the start of that day for show-from, the END of it for show-until', () => {
    expect(iso(readElementMoment('2026-12-24', 'from', BERLIN))).toBe('2026-12-23T23:00:00.000Z');
    expect(iso(readElementMoment('2026-12-26', 'until', BERLIN))).toBe('2026-12-26T23:00:00.000Z');
    // The day the clocks go back is 25 hours long: its end is still midnight on the clock.
    expect(iso(readElementMoment('2026-10-25', 'until', BERLIN))).toBe('2026-10-25T23:00:00.000Z');
    expect(iso(readElementMoment('2026-12-31', 'until', 'UTC'))).toBe('2027-01-01T00:00:00.000Z');
  });

  it('what is not a date and time is null', () => {
    for (const bad of ['', 'tomorrow', '24.12.2026', '2026-02-30', '2026-13-01', '2026-12-24T25:00', '2026-12-24T18:61', '{{item.start}}', '2026-12-24T18']) {
      expect(readElementMoment(bad, 'from', BERLIN), bad).toBeNull();
    }
  });
});

describe('an element window', () => {
  const NOW = Date.parse('2026-12-20T12:00:00Z');

  it('shows between its times — from included, until excluded', () => {
    const w = readElementWindow('2026-12-24T18:00', '2026-12-26', BERLIN);
    expect(w.problem).toBeUndefined();
    expect(isElementShownAt(w, NOW)).toBe(false);
    expect(isElementShownAt(w, w.from!)).toBe(true);
    expect(isElementShownAt(w, w.until! - 1)).toBe(true);
    expect(isElementShownAt(w, w.until!)).toBe(false);
    expect(elementMomentsAfter(w, NOW).map((m) => `${m.action}@${iso(m.at)}`)).toEqual(['show@2026-12-24T17:00:00.000Z', 'hide@2026-12-26T23:00:00.000Z']);
    expect(elementMomentsAfter(w, w.from!).map((m) => m.action)).toEqual(['hide']);
  });

  it('one side only; an empty value (a template with nothing to fill in) sets no limit', () => {
    expect(isElementShownAt(readElementWindow(undefined, '2026-12-19', BERLIN), NOW)).toBe(false);
    expect(isElementShownAt(readElementWindow('', '2026-12-21', BERLIN), NOW)).toBe(true);
    expect(isElementShownAt(readElementWindow('  ', undefined, BERLIN), NOW)).toBe(true);
  });

  it('a value that cannot be read leaves the element OUT, says why, and has no moments', () => {
    const w = readElementWindow('Christmas', undefined, BERLIN);
    expect(w.problem).toMatch(/data-sw-show-from="Christmas" is not a date and time/);
    expect(isElementShownAt(w, NOW)).toBe(false);
    expect(elementMomentsAfter(w, NOW)).toEqual([]);
    const backwards = readElementWindow('2026-12-26', '2026-12-24', BERLIN);
    expect(backwards.problem).toMatch(/must come after/);
    expect(isElementShownAt(backwards, Date.parse('2026-12-27T12:00:00Z'))).toBe(false);
  });
});

describe('zoned time (shared with the editor)', () => {
  it('round-trips a wall time, and settles the gap and the repeated hour', () => {
    expect(wallTimeToUtc('2026-12-20T09:00', BERLIN)).toBe('2026-12-20T08:00:00.000Z');
    expect(utcToWallTime('2026-12-20T08:00:00.000Z', BERLIN)).toBe('2026-12-20T09:00');
    expect(wallTimeToUtc('2026-03-29T02:30', BERLIN)).toBe('2026-03-29T01:30:00.000Z'); // the skipped hour → 03:30
    expect(wallTimeToUtc('2026-10-25T02:30', BERLIN)).toBe('2026-10-25T00:30:00.000Z'); // twice → the first
    expect(wallTimeToUtc('20.12.2026 09:00', BERLIN)).toBeNull();
  });
});

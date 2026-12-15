import { describe, it, expect } from 'vitest';
import { formatInZone, utcToWallTime, wallTimeToUtc } from '../src/lib/zoned-time';

describe('scheduled times on the site clock', () => {
  it('a wall time in a zone is the right UTC moment, winter and summer', () => {
    expect(wallTimeToUtc('2026-12-20T09:00', 'Europe/Berlin')).toBe('2026-12-20T08:00:00.000Z');
    expect(wallTimeToUtc('2026-07-01T09:00', 'Europe/Berlin')).toBe('2026-07-01T07:00:00.000Z');
    expect(wallTimeToUtc('2026-12-20T09:00', 'America/New_York')).toBe('2026-12-20T14:00:00.000Z');
    expect(wallTimeToUtc('2026-12-20T09:00', 'Asia/Kolkata')).toBe('2026-12-20T03:30:00.000Z');
    expect(wallTimeToUtc('2026-12-20T09:00', 'UTC')).toBe('2026-12-20T09:00:00.000Z');
  });

  it('round-trips through the input value', () => {
    for (const zone of ['Europe/Berlin', 'America/Los_Angeles', 'Australia/Sydney', 'Asia/Kathmandu']) {
      for (const local of ['2026-01-15T00:00', '2026-06-30T23:59', '2026-12-31T12:30']) {
        expect(utcToWallTime(wallTimeToUtc(local, zone)!, zone)).toBe(local);
      }
    }
  });

  it('the DST edges: a skipped hour moves to just after the gap; a repeated hour takes its first time', () => {
    // Berlin springs forward 2026-03-29 02:00 → 03:00; 02:30 does not exist.
    expect(wallTimeToUtc('2026-03-29T02:30', 'Europe/Berlin')).toBe('2026-03-29T01:30:00.000Z');
    expect(utcToWallTime('2026-03-29T01:30:00.000Z', 'Europe/Berlin')).toBe('2026-03-29T03:30');
    // Berlin falls back 2026-10-25 03:00 → 02:00; 02:30 happens twice (00:30Z and 01:30Z).
    expect(wallTimeToUtc('2026-10-25T02:30', 'Europe/Berlin')).toBe('2026-10-25T00:30:00.000Z');
    // New York: 2026-03-08 02:00 → 03:00.
    expect(wallTimeToUtc('2026-03-08T02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
    // East of UTC+12, where half a day either side was still on the far side of the change (review finding).
    // Auckland springs forward 2026-09-27 02:00 → 03:00 (+12 → +13), falls back 2027-04-04 03:00 → 02:00.
    expect(utcToWallTime(wallTimeToUtc('2026-09-27T02:30', 'Pacific/Auckland')!, 'Pacific/Auckland')).toBe('2026-09-27T03:30');
    expect(wallTimeToUtc('2027-04-04T02:30', 'Pacific/Auckland')).toBe('2027-04-03T13:30:00.000Z');
    expect(utcToWallTime(wallTimeToUtc('2026-09-27T02:50', 'Pacific/Chatham')!, 'Pacific/Chatham')).toBe('2026-09-27T03:50');
    for (const zone of ['Pacific/Auckland', 'Pacific/Chatham', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      expect(utcToWallTime(wallTimeToUtc('2026-12-20T09:00', zone)!, zone)).toBe('2026-12-20T09:00');
    }
  });

  it('refuses what is not a datetime-local value', () => {
    expect(wallTimeToUtc('', 'UTC')).toBeNull();
    expect(wallTimeToUtc('2026-12-20', 'UTC')).toBeNull();
    expect(utcToWallTime('nope', 'UTC')).toBe('');
  });

  it('formats a moment on the zone clock', () => {
    expect(formatInZone('2026-12-20T08:00:00.000Z', 'Europe/Berlin')).toBe('Sun, 20 Dec 2026, 09:00');
  });
});

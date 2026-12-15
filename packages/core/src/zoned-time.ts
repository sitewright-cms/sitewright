/**
 * Wall-clock time in a named IANA zone ⇄ UTC. People write and read scheduled times on the SITE's clock (Website
 * settings → Time zone); the server and the build keep and compare UTC. Shared by the editor (its pickers), the
 * build (element show-from/until) and the scheduler, so a time means the same thing everywhere.
 */

const partsFormatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partsFormatters.set(zone, f);
  }
  return f;
}

/** The zone's wall clock at `utcMs`, as if it were UTC (so wall − utc = the zone's offset then). */
export function wallAsUtc(utcMs: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

const TWO_DAYS = 48 * 60 * 60 * 1000;

/**
 * A wall-clock time in `zone` (given as the same fields read as UTC, i.e. `Date.UTC(y, m, d, h, min, s)`) → the
 * UTC instant in ms. A wall time the clocks skip (the spring-forward hour) lands on the moment just after the gap;
 * one that happens twice (autumn) takes the first.
 */
export function wallMsToUtc(wall: number, zone: string): number {
  // The zone's offset two days either side: well clear of any change (zones sit within ±14 h of UTC, and no zone
  // changes its clock twice in four days), so these are the offsets before and after the one near `wall`. A wall
  // time that maps back to itself is real; in the repeated autumn hour both are, and the earlier is the first.
  const offset = (t: number) => wallAsUtc(t, zone) - t;
  const before = wall - offset(wall - TWO_DAYS);
  const after = wall - offset(wall + TWO_DAYS);
  const real = [before, after].filter((c) => wallAsUtc(c, zone) === wall);
  // None is real in the spring-forward gap: read the time on the clock from before the change (02:30 → 03:30).
  return real.length ? Math.min(...real) : before;
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "2026-12-20T09:00" in `zone` → the UTC ISO moment, or null when the text is not a datetime-local value. */
export function wallTimeToUtc(local: string, zone: string): string | null {
  const m = LOCAL_RE.exec(local);
  if (!m) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return new Date(wallMsToUtc(wall, zone)).toISOString();
}

/** A UTC ISO moment → "YYYY-MM-DDTHH:mm" on `zone`'s wall clock. */
export function utcToWallTime(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(wallAsUtc(ms, zone)).toISOString().slice(0, 16);
}

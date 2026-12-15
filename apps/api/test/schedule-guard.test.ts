import { describe, it, expect } from 'vitest';
import { bundleSchedules, elementTimes, introducesSchedule } from '../src/schedule/guard.js';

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

describe('element times and the daily rebuild count as scheduling too', () => {
  const src = (html: string) => ({ id: 'home', title: 'Home', source: html });

  it('a new or moved element time does; keeping one, removing one, or a template-filled one does not', () => {
    const banner = '<div data-sw-show-from="2026-12-24T18:00">Sale</div>';
    expect(introducesSchedule(src('<p>x</p>'), src(banner))).toBe(true);
    expect(introducesSchedule(src(banner), src(banner.replace('18:00', '19:00')))).toBe(true);
    expect(introducesSchedule(src(banner), src(`${banner}<p>edit</p>`))).toBe(false);
    expect(introducesSchedule(src(banner), src('<p>gone</p>'))).toBe(false);
    expect(introducesSchedule(src('<p>x</p>'), src('<li data-sw-show-until="{{item.ends}}">x</li>'))).toBe(false);
    // Anywhere in the row: the site's shared parts, a page's data.
    expect(introducesSchedule({ website: {} }, { website: { footer: "<p data-sw-show-until='2026-12-26'>x</p>" } })).toBe(true);
    expect(introducesSchedule({}, { data: { hero: { html: '<b data-sw-show-from=2027-01-01>x</b>' } } })).toBe(true);
  });

  it('switching the daily rebuild on, or moving it, does; switching it off does not', () => {
    expect(introducesSchedule({ website: {} }, { website: { dailyRebuild: { at: '03:00' } } })).toBe(true);
    expect(introducesSchedule({ website: { dailyRebuild: { at: '03:00' } } }, { website: { dailyRebuild: { at: '04:00' } } })).toBe(true);
    expect(introducesSchedule({ website: { dailyRebuild: { at: '03:00' } } }, { website: { dailyRebuild: { at: '03:00' }, timeZone: 'UTC' } })).toBe(false);
    expect(introducesSchedule({ website: { dailyRebuild: { at: '03:00' } } }, { website: {} })).toBe(false);
  });

  it('an import carrying an element time or the daily rebuild', () => {
    expect(bundleSchedules({ pages: [src('<div data-sw-show-from="2026-12-24">x</div>')], entries: [] })).toBe(true);
    expect(bundleSchedules({ project: { website: { dailyRebuild: { at: '03:00' } } }, pages: [] })).toBe(true);
    expect(bundleSchedules({ pages: [src('<p>x</p>')], project: { website: {} } })).toBe(false);
  });

  it('elementTimes reads every quoting style, at ANY depth and past any number of strings (no way around the guard)', () => {
    expect([...elementTimes('<a data-sw-show-from="a" data-sw-show-until=\'b\'></a><i DATA-SW-SHOW-FROM=c></i>')]).toEqual(['from|a', 'until|b', 'from|c']);
    let deep: unknown = '<b data-sw-show-from="x">';
    for (let i = 0; i < 5_000; i++) deep = [deep];
    expect([...elementTimes(deep)]).toEqual(['from|x']);
    const padded = { pages: [...Array.from({ length: 300_000 }, () => 'padding'), { source: '<b data-sw-show-from="y">' }] };
    expect(bundleSchedules(padded)).toBe(true);
  });
});

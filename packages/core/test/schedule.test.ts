import { describe, it, expect } from 'vitest';
import type { Entry, Page } from '@sitewright/schema';
import { isLiveAt, publishedDatasetEntries, publishedPages, settleSchedule, upcomingMoments } from '../src/index.js';

const T = (iso: string) => Date.parse(iso);
const NOW = T('2026-12-20T08:00:00.000Z');
const BEFORE = '2026-12-20T07:59:59.000Z';
const AT = '2026-12-20T08:00:00.000Z';
const LATER = '2026-12-20T09:00:00.000Z';

describe('isLiveAt', () => {
  it('without moments, the stored status decides (a page is published by default, an entry is not)', () => {
    expect(isLiveAt({}, true, NOW)).toBe(true);
    expect(isLiveAt({}, false, NOW)).toBe(false);
    expect(isLiveAt({ status: 'draft' }, true, NOW)).toBe(false);
    expect(isLiveAt({ status: 'published' }, false, NOW)).toBe(true);
  });

  it('a go-live counts from its exact moment, not a millisecond earlier', () => {
    expect(isLiveAt({ status: 'draft', publishAt: AT }, true, NOW - 1)).toBe(false);
    expect(isLiveAt({ status: 'draft', publishAt: AT }, true, NOW)).toBe(true);
  });

  it('a take-down counts from its moment, whatever the stored status', () => {
    expect(isLiveAt({ status: 'published', unpublishAt: AT }, true, NOW - 1)).toBe(true);
    expect(isLiveAt({ status: 'published', unpublishAt: AT }, true, NOW)).toBe(false);
    expect(isLiveAt({ unpublishAt: BEFORE }, true, NOW)).toBe(false);
  });

  it('a window: live between the two moments only', () => {
    const item = { status: 'draft' as const, publishAt: AT, unpublishAt: LATER };
    expect(isLiveAt(item, false, NOW - 1)).toBe(false);
    expect(isLiveAt(item, false, NOW)).toBe(true);
    expect(isLiveAt(item, false, T(LATER))).toBe(false);
  });

  it('a go-live still to come does not take down an item that is published already', () => {
    expect(isLiveAt({ status: 'published', publishAt: LATER }, true, NOW)).toBe(true);
  });
});

describe('settleSchedule', () => {
  it('nothing has passed: nothing to settle', () => {
    expect(settleSchedule({ id: 'a', status: 'draft' as const, publishAt: LATER }, true, NOW)).toBeNull();
    expect(settleSchedule({ id: 'a', status: 'published' as const }, true, NOW)).toBeNull();
  });

  it('a passed go-live becomes the status, and the moment is removed; a moment still to come stays', () => {
    const settled = settleSchedule({ id: 'a', status: 'draft' as const, publishAt: AT, unpublishAt: LATER }, true, NOW);
    expect(settled).toEqual({ id: 'a', status: 'published', unpublishAt: LATER });
  });

  it('a passed take-down leaves a draft', () => {
    expect(settleSchedule({ id: 'a', status: 'published' as const, unpublishAt: BEFORE }, true, NOW)).toEqual({ id: 'a', status: 'draft' });
  });

  it('both passed (the server was down through the window): a draft, both moments removed', () => {
    expect(settleSchedule({ id: 'a', status: 'draft' as const, publishAt: BEFORE, unpublishAt: AT }, false, NOW)).toEqual({ id: 'a', status: 'draft' });
  });

  it('does not change the item it was given', () => {
    const item = { id: 'a', status: 'draft' as const, publishAt: AT };
    settleSchedule(item, true, NOW);
    expect(item).toEqual({ id: 'a', status: 'draft', publishAt: AT });
  });
});

describe('upcomingMoments', () => {
  it('lists the moments still to come, earliest first', () => {
    expect(upcomingMoments({ publishAt: AT, unpublishAt: LATER }, NOW - 1)).toEqual([
      { at: AT, action: 'publish' },
      { at: LATER, action: 'unpublish' },
    ]);
    expect(upcomingMoments({ publishAt: AT, unpublishAt: LATER }, NOW)).toEqual([{ at: LATER, action: 'unpublish' }]);
    expect(upcomingMoments({}, NOW)).toEqual([]);
  });
});

describe('the publish boundary decides by time', () => {
  const pages = [
    { id: 'home', path: '', title: 'Home' },
    { id: 'launch', path: 'launch', title: 'Launch', status: 'draft', publishAt: AT },
    { id: 'sale', path: 'sale', title: 'Sale', unpublishAt: AT },
  ] as Page[];

  it('publishedPages: a page is in the site from its go-live, and out from its take-down', () => {
    expect(publishedPages(pages, NOW - 1).map((p) => p.id)).toEqual(['home', 'sale']);
    expect(publishedPages(pages, NOW).map((p) => p.id)).toEqual(['home', 'launch']);
  });

  it('publishedDatasetEntries: the same for entries', () => {
    const entries = [
      { id: 'a', dataset: 'posts', status: 'published', values: {} },
      { id: 'b', dataset: 'posts', status: 'draft', publishAt: AT, values: {} },
      { id: 'c', dataset: 'posts', status: 'published', unpublishAt: AT, values: {} },
    ] as Entry[];
    const bundle = { pages: [], entries } as never;
    expect(publishedDatasetEntries(bundle, NOW - 1).posts?.map((e) => e.id)).toEqual(['a', 'c']);
    expect(publishedDatasetEntries(bundle, NOW).posts?.map((e) => e.id)).toEqual(['a', 'b']);
  });
});

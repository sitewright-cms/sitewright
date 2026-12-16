import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ApiProvidersAdminView, ProjectRankings, RankKeywordView, RankTrackingAdminView } from '@sitewright/schema';

const api = vi.hoisted(() => ({
  getStats: vi.fn(),
  getRankings: vi.fn(),
  putRankSettings: vi.fn(),
  addRankKeywords: vi.fn(),
  setRankKeywordPaused: vi.fn(),
  removeRankKeyword: vi.fn(),
  checkRankingsNow: vi.fn(),
  searchRankLocations: vi.fn(),
  getRankTracking: vi.fn(),
  putRankTracking: vi.fn(),
  getApiProviders: vi.fn(),
  putApiProvider: vi.fn(),
  deleteApiProvider: vi.fn(),
  testApiProvider: vi.fn(),
  getSearchPerformanceAvailability: vi.fn(),
  getSearchPerformance: vi.fn(),
  getSiteRegistration: vi.fn(),
}));
vi.mock('../src/api', () => ({ api, downloadStatsCsv: vi.fn() }));

import { StatisticsTab } from '../src/views/stats/StatisticsTab';
import type { StatisticsAccess } from '../src/lib/statistics-enabled';
import { RankingsView } from '../src/views/stats/RankingsView';
import { RankChart, RankSparkline, axisBottom, positionText } from '../src/views/stats/RankChart';
import { RankTrackingSettings, type RankTrackingSettingsHandle } from '../src/views/settings/RankTrackingSettings';
import { ApiProvidersSettings } from '../src/views/settings/ApiProvidersSettings';

const project = { id: 'p1', name: 'Plumbers', slug: 'plumbers', role: 'owner' as const, siteUrl: 'https://www.plumbers.na/' };

function keyword(over: Partial<RankKeywordView> = {}): RankKeywordView {
  return {
    id: 'k1',
    keyword: 'plumber windhoek',
    engine: 'google',
    device: 'desktop',
    location: { name: 'Windhoek,Khomas Region,Namibia', countryCode: 'NA' },
    languageCode: 'en',
    paused: false,
    latest: { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: 3, url: 'https://www.plumbers.na/emergency/', depth: 100 },
    change: 2,
    best: 3,
    series: [
      { day: '2026-10-13', position: 5 },
      { day: '2026-10-20', position: 3 },
    ],
    pending: false,
    ...over,
  };
}

function rankings(over: Partial<ProjectRankings> = {}): ProjectRankings {
  return {
    from: '2026-07-23',
    to: '2026-10-20',
    tracking: { domain: 'plumbers.na', includeSubdomains: true, schedule: 'weekly', depth: 30 },
    keywords: [keyword(), keyword({ id: 'k2', keyword: 'geyser repair', latest: { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: null, url: null, depth: 100 }, change: null, best: null, series: [{ day: '2026-10-20', position: null }] })],
    canManage: false,
    configured: true,
    ...over,
  };
}

const minimalStats = {
  from: '2026-09-21',
  to: '2026-10-20',
  enabled: true,
  human: { views: 0, visitors: 0 },
  botViews: 0,
  daily: [{ day: '2026-10-20', views: 0, visitors: 0, botViews: 0 }],
  devices: [],
  countries: [],
  bots: [],
  pages: [],
  sources: [],
  goals: [],
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.getStats.mockResolvedValue(minimalStats);
  api.searchRankLocations.mockResolvedValue({ locations: [] });
  api.getSearchPerformanceAvailability.mockResolvedValue({ services: [] });
  api.getSiteRegistration.mockRejectedValue(new Error('not staff'));
});

/** App's answer (useStatisticsAccess): which views the project has. Visits on, the rest not live, unless told. */
const access = (over: Partial<StatisticsAccess> = {}): StatisticsAccess => ({ statistics: true, rankings: false, search: [], ...over });

describe('the Statistics tab', () => {
  it('shows no rankings tab to a client whose site is not tracked', async () => {
    api.getRankings.mockResolvedValue(rankings({ tracking: null, keywords: [] }));
    render(<StatisticsTab project={project} access={access()} />);
    await waitFor(() => expect(api.getRankings).toHaveBeenCalled());
    await screen.findByRole('group', { name: 'Visitors' });
    expect(screen.queryByRole('tab', { name: /Search rankings/ })).toBeNull();
  });

  it('offers the rankings next to the visits when the site is tracked', async () => {
    api.getRankings.mockResolvedValue(rankings());
    render(<StatisticsTab project={project} access={access({ rankings: true })} />);
    // The switcher is the prominent, SOLID bar (not the frosted one other tab strips use), centred.
    const bar = await screen.findByRole('tablist', { name: 'Statistics' });
    expect(bar).toHaveClass('bg-white', 'dark:bg-slate-800');
    expect(bar).not.toHaveClass('backdrop-blur-3xl');
    expect(bar.parentElement).toHaveClass('justify-center');
    fireEvent.click(await screen.findByRole('tab', { name: /Search rankings/ }));
    expect(await screen.findByRole('heading', { name: 'Search rankings' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: /Tracked keywords/ })).toBeInTheDocument();
  });

  it('does not tear down and refetch the visits when the rankings tab appears', async () => {
    api.getRankings.mockResolvedValue(rankings());
    const { rerender } = render(<StatisticsTab project={project} access={access({ rankings: undefined })} />);
    await screen.findByRole('group', { name: 'Visitors' });
    expect(api.getStats).toHaveBeenCalledTimes(1);
    rerender(<StatisticsTab project={project} access={access({ rankings: true })} />);
    expect(await screen.findByRole('tab', { name: /Search rankings/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Visitors' })).toBeInTheDocument();
    expect(api.getStats).toHaveBeenCalledTimes(1);
  });

  it('offers the search performance once a search engine verified the site, beside the others', async () => {
    api.getRankings.mockResolvedValue(rankings());
    api.getSearchPerformance.mockResolvedValue({
      service: 'bing',
      siteUrl: 'https://www.plumbers.na/',
      period: { days: 28, start: '2026-09-24', end: '2026-10-21' },
      totals: { clicks: 3, impressions: 40, ctr: 0.075, position: null },
      previous: null,
      daily: [],
      queries: [],
      pages: [],
      counts: { queries: { total: 0, more: false }, pages: { total: 0, more: false } },
      fetchedAt: '2026-10-21T10:00:00.000Z',
    });
    render(<StatisticsTab project={project} access={access({ rankings: true, search: ['bing'] })} />);
    const bar = await screen.findByRole('tablist', { name: 'Statistics' });
    await waitFor(() => expect(within(bar).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Visits', 'Search rankings', 'Search performance']));
    // Asked for ahead, while the visits show: the view it opens on is ready (or on its way) when it is opened.
    await waitFor(() => expect(api.getSearchPerformance).toHaveBeenCalledWith('p1', 'bing', 28));
    expect(screen.queryByRole('heading', { name: 'Search performance' })).toBeNull();
    fireEvent.click(within(bar).getByRole('tab', { name: /Search performance/ }));
    expect(await screen.findByRole('heading', { name: 'Search performance' })).toBeInTheDocument();
    await waitFor(() => expect(api.getSearchPerformance).toHaveBeenCalledWith('p1', 'bing', 28));
  });

  it('a search engine that refuses the numbers asked ahead changes nothing until the view is opened', async () => {
    api.getRankings.mockResolvedValue(rankings());
    api.getSearchPerformance.mockRejectedValue(new Error('Google is limiting requests; try again in a minute'));
    render(<StatisticsTab project={project} access={access({ rankings: true, search: ['google'] })} />);
    const bar = await screen.findByRole('tablist', { name: 'Statistics' });
    await waitFor(() => expect(api.getSearchPerformance).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull(); // the visits are not interrupted by it
    fireEvent.click(within(bar).getByRole('tab', { name: /Search performance/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Google is limiting requests');
  });

  it('without the visit counter (a client, statistics off) the rankings are the whole tab', async () => {
    api.getRankings.mockResolvedValue(rankings());
    render(<StatisticsTab project={project} access={access({ statistics: false, rankings: true })} />);
    expect(await screen.findByRole('heading', { name: 'Search rankings' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Visits/ })).toBeNull();
    expect(api.getStats).not.toHaveBeenCalled();
  });

  it('offers staff the tab to set tracking up', async () => {
    api.getRankings.mockResolvedValue(rankings({ tracking: null, keywords: [], canManage: true, status: 'no-provider', configured: false }));
    render(<StatisticsTab project={project} isStaff access={access()} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Search rankings/ }));
    expect(await screen.findByRole('form', { name: 'Rank tracking setup' })).toBeInTheDocument();
    // The site URL is the suggested domain.
    expect(screen.getByLabelText('Domain the site is published at')).toHaveValue('www.plumbers.na');
    // Three depths, as far as Google shows results; the help says further pages cost only while the site has not turned up, and the most a check reads.
    const depth = screen.getByRole('combobox', { name: /Results read per check/ });
    expect(within(depth).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['10', '20', '30']);
    expect(depth).toHaveValue('30');
    expect(depth).toHaveAccessibleDescription(/only while the site has not turned up.*At most 3 pages a check.*Google shows no more than 30/);
    fireEvent.change(depth, { target: { value: '10' } });
    expect(depth).toHaveAccessibleDescription(/At most 1 page a check/);
  });
});

describe('what a client reads', () => {
  it('lists each keyword with its position, change, best and ranking page — and nothing to manage', async () => {
    api.getRankings.mockResolvedValue(rankings());
    render(<RankingsView project={project} />);
    const table = await screen.findByRole('table', { name: /Tracked keywords/ });
    const rows = within(table).getAllByRole('row');
    // A to Z by keyword, as the server sends them: "geyser repair" is the first row.
    expect(rows[2]).toHaveTextContent('plumber windhoek');
    expect(rows[2]).toHaveTextContent('Windhoek, Khomas Region, Namibia · Desktop · en');
    expect(rows[2]).toHaveTextContent('up2');
    expect(within(rows[2]!).getByRole('link', { name: /^\/emergency\/ ?\(opens in a new tab\)$/ })).toHaveAttribute('href', 'https://www.plumbers.na/emergency/');
    expect(rows[1]).toHaveTextContent('Not in top 100');
    expect(screen.getByText(/plumbers\.na/, { selector: 'span.font-medium' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pause|Resume|Remove|Check now|Setup/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Manage keywords/ })).toBeNull();
    expect(screen.queryByRole('region', { name: /Manage keywords/ })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add keywords' })).toBeNull();
    expect(screen.queryByText(/provider/)).toBeNull();
  });

  it('names a featured snippet, and a miss in a short list by the results that came back', async () => {
    api.getRankings.mockResolvedValue(
      rankings({
        keywords: [
          keyword({ latest: { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: 1, url: 'https://www.plumbers.na/', depth: 100, featured: true } }),
          keyword({
            id: 'k2',
            keyword: 'geyser repair',
            latest: { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: null, url: null, depth: 100, resultsRead: 29 },
            change: null,
            best: null,
            series: [{ day: '2026-10-20', position: null, resultsRead: 29 }],
          }),
        ],
      }),
    );
    render(<RankingsView project={project} />);
    const rows = within(await screen.findByRole('table', { name: /Tracked keywords/ })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Not in the 29 results read');
    expect(rows[1]).not.toHaveTextContent('Not in top 100');
    expect(rows[2]).toHaveTextContent('1featured snippet');
  });

  it('says why a short list ended: Google returned no more, or the check stopped there', async () => {
    const miss = (id: string, name: string, resultsRead: number, listEnded: boolean) =>
      keyword({
        id,
        keyword: name,
        latest: { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: null, url: null, depth: 100, resultsRead, listEnded },
        change: null,
        best: null,
        series: [{ day: '2026-10-20', position: null, resultsRead, listEnded }],
      });
    api.getRankings.mockResolvedValue(rankings({ keywords: [miss('k3', 'boiler service', 74, true), miss('k4', 'tap repair', 20, false)] }));
    render(<RankingsView project={project} />);
    const rows = within(await screen.findByRole('table', { name: /Tracked keywords/ })).getAllByRole('row');
    const row = (name: string) => rows.find((r) => r.textContent?.includes(name))!;
    // Google's answers ended at 74 (another search may get more): no claim about the top 100.
    expect(row('boiler service')).toHaveTextContent('Not in the 74 results Google returned');
    expect(row('boiler service')).not.toHaveTextContent('Not in top 100');
    // The check stopped after 20: the site may be just below them.
    expect(row('tap repair')).toHaveTextContent('Not in the first 20 resultsThe check stopped there');
    expect(row('tap repair')).not.toHaveTextContent('Not in top 100');
  });

  it('★ explains a keyword that went out of sight when Google stopped showing more than 30 results', async () => {
    const at = (id: string, name: string, before: number, now: number | null, day = '2026-12-17') =>
      keyword({
        id,
        keyword: name,
        latest: { day, checkedAt: `${day}T06:00:00.000Z`, position: now, url: null, depth: 30 },
        change: null,
        best: before,
        series: [{ day: '2026-12-10', position: before }, { day, position: now }],
      });
    const explanation = /only to people who are signed in.*may still be where it was/;
    const shown = async (keywords: RankKeywordView[]) => {
      api.getRankings.mockResolvedValue(rankings({ keywords }));
      const { unmount } = render(<RankingsView project={project} />);
      await screen.findByRole('table', { name: /Tracked keywords/ });
      const note = screen.queryByText(explanation) !== null;
      unmount();
      return note;
    };
    expect(await shown([at('a', 'was 47', 47, null), keyword()])).toBe(true);
    expect(await shown([at('a', 'fell from 12', 12, null)])).toBe(false); // a real drop
    expect(await shown([at('a', 'climbed', 47, 9)])).toBe(false); // still seen
    expect(await shown([at('a', 'fell before the limit', 47, null, '2026-12-15')])).toBe(false);
  });

  it('never links a ranking page whose address is not http(s): the provider’s text is shown, not run', async () => {
    const latest = { day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position: 3, url: 'javascript:alert(1)', depth: 100 };
    api.getRankings.mockResolvedValue(rankings({ keywords: [keyword({ latest })] }));
    render(<RankingsView project={project} />);
    const table = await screen.findByRole('table', { name: /Tracked keywords/ });
    const row = within(table).getAllByRole('row')[1]!;
    expect(within(row).queryByRole('link')).toBeNull();
    expect(within(row).getByText('javascript:alert(1)')).toBeInTheDocument(); // as it came, not a path read out of it
    fireEvent.click(within(row).getByRole('button', { name: /plumber windhoek/ })); // the detail names the page too
    expect(await screen.findByText(/· page:/)).toBeInTheDocument();
    expect(within(table).getAllByText('javascript:alert(1)')).toHaveLength(2);
    expect(within(table).queryByRole('link')).toBeNull();
  });

  it('sorts the keywords by the header clicked: not in the results below every position, not checked yet always last', async () => {
    const checked = (position: number | null, url: string | null) => ({ day: '2026-10-20', checkedAt: '2026-10-20T06:00:00.000Z', position, url, depth: 100 });
    api.getRankings.mockResolvedValue(
      rankings({
        keywords: [
          keyword(), // plumber windhoek: 3, up 2, best 3, /emergency/
          keyword({ id: 'k2', keyword: 'geyser repair', latest: checked(null, null), change: null, best: null, series: [] }),
          keyword({ id: 'k3', keyword: 'blocked drain', latest: null, change: null, best: null, series: [], pending: true }),
          keyword({ id: 'k4', keyword: 'Water heater', latest: checked(12, 'https://www.plumbers.na/geysers/'), change: -4, best: 9 }),
        ],
      }),
    );
    render(<RankingsView project={project} />);
    const table = await screen.findByRole('table', { name: /Tracked keywords/ });
    const order = (): string[] =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .flatMap((r) => (r.querySelector('.font-medium')?.textContent ? [r.querySelector('.font-medium')!.textContent!] : []));
    const sortBy = (name: string) => fireEvent.click(within(within(table).getByRole('columnheader', { name })).getByRole('button'));

    expect(order()).toEqual(['blocked drain', 'geyser repair', 'plumber windhoek', 'Water heater']); // A to Z, ignoring case
    expect(within(table).getByRole('columnheader', { name: 'Keyword' })).toHaveAttribute('aria-sort', 'ascending');

    sortBy('Position');
    expect(order()).toEqual(['plumber windhoek', 'Water heater', 'geyser repair', 'blocked drain']);
    expect(within(table).getByRole('columnheader', { name: 'Position' })).toHaveAttribute('aria-sort', 'ascending');
    sortBy('Position');
    expect(order()).toEqual(['geyser repair', 'Water heater', 'plumber windhoek', 'blocked drain']);

    sortBy('Change');
    expect(order()).toEqual(['plumber windhoek', 'Water heater', 'geyser repair', 'blocked drain']); // the biggest climb first
    sortBy('Best');
    expect(order()).toEqual(['plumber windhoek', 'Water heater', 'geyser repair', 'blocked drain']);
    sortBy('Page');
    expect(order()).toEqual(['plumber windhoek', 'Water heater', 'geyser repair', 'blocked drain']); // /emergency/, /geysers/, then none
    sortBy('Page');
    expect(order()).toEqual(['Water heater', 'plumber windhoek', 'geyser repair', 'blocked drain']);

    // The sparklines have no one value to sort by.
    expect(within(within(table).getByRole('columnheader', { name: 'Trend' })).queryByRole('button')).toBeNull();

    // An opened keyword keeps its chart right under it when the order changes.
    fireEvent.click(within(table).getByRole('button', { name: /plumber windhoek/ }));
    sortBy('Keyword');
    const rows = within(table).getAllByRole('row');
    const at = rows.findIndex((r) => r.textContent?.includes('plumber windhoek'));
    expect(within(rows[at + 1]!).getByRole('img', { name: /plumber windhoek: 2 checks/ })).toBeInTheDocument();
  });

  it('opens a keyword into a chart of its position, with the editor tooltip and no native one', async () => {
    api.getRankings.mockResolvedValue(rankings());
    const { container } = render(<RankingsView project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: /plumber windhoek/ }));
    const chart = await screen.findByRole('img', { name: /plumber windhoek: 2 checks, best position 3/ });
    expect(container.querySelector('svg title')).toBeNull();
    fireEvent.mouseEnter(chart.querySelector('circle[data-day="2026-10-13"]')!);
    const tip = await screen.findByRole('tooltip');
    expect([...tip.children].map((c) => c.textContent)).toEqual(['Tue, 13 Oct 2026', 'Position 5']);
  });
});

describe('what staff manage', () => {
  it('says why nothing is checked', async () => {
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'budget-reached' }));
    render(<RankingsView project={project} />);
    expect(await screen.findByRole('status')).toHaveTextContent("This month's rank-tracking budget is used up");
  });

  it('keeps the results read-only for staff too: the keyword lifecycle lives in Manage keywords', async () => {
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok' }));
    render(<RankingsView project={project} />);
    const table = await screen.findByRole('table', { name: /Tracked keywords/ });
    expect(within(table).queryByRole('button', { name: /Pause|Resume|Remove/ })).toBeNull();
    expect(within(table).queryAllByRole('columnheader')).toHaveLength(6);
    // With keywords tracked the section starts folded, its summary and "Check now" still in view.
    const section = screen.getByRole('region', { name: /Manage keywords/ });
    expect(within(section).getByRole('button', { name: /Manage keywords/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(section).getByText('2 tracked')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Check now' })).toBeInTheDocument();
    expect(within(section).queryByRole('form', { name: 'Add keywords' })).toBeNull();
  });

  it('checks now, pauses, resumes and removes — all inside Manage keywords', async () => {
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok', keywords: [keyword(), keyword({ id: 'k2', keyword: 'geyser repair', paused: true })] }));
    api.checkRankingsNow.mockResolvedValue({ status: 'ok', sent: 2, collected: 0, failed: 0 });
    api.setRankKeywordPaused.mockResolvedValue({ ok: true });
    api.removeRankKeyword.mockResolvedValue({ ok: true });
    render(<RankingsView project={project} />);
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    expect(within(section).getByText('2 tracked, 1 paused')).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: 'Check now' }));
    expect(await screen.findByText(/Sent 2 checks/)).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: /Manage keywords/ }));
    const list = within(section).getByRole('list', { name: 'Keywords to manage' });
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent('geyser repairWindhoek, Khomas Region, Namibia · Desktop · enPaused');

    fireEvent.click(within(list).getByRole('button', { name: 'Pause plumber windhoek' }));
    await waitFor(() => expect(api.setRankKeywordPaused).toHaveBeenCalledWith('p1', 'k1', true));
    fireEvent.click(within(list).getByRole('button', { name: 'Resume geyser repair' }));
    await waitFor(() => expect(api.setRankKeywordPaused).toHaveBeenCalledWith('p1', 'k2', false));

    // The row stays busy (its buttons disabled) until the list has been read again. Clicking Remove before that
    // clicked a disabled button: no confirmation opened, and the wait for its "Remove" failed whenever the read
    // was slow.
    const removeGeyser = () => within(list).getByRole('button', { name: 'Remove geyser repair' });
    await waitFor(() => expect(removeGeyser()).toBeEnabled());
    fireEvent.click(removeGeyser());
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.removeRankKeyword).toHaveBeenCalledWith('p1', 'k2'));
    // Every change reads the rankings again (the first read, then pause, resume, remove, and the check).
    await waitFor(() => expect(api.getRankings).toHaveBeenCalledTimes(5));
  });

  it('does not remove a keyword the confirmation was cancelled for, and shows a refused change', async () => {
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok' }));
    api.setRankKeywordPaused.mockRejectedValue(new Error('only agency staff can change keyword tracking'));
    render(<RankingsView project={project} />);
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    fireEvent.click(within(section).getByRole('button', { name: /Manage keywords/ }));
    fireEvent.click(within(section).getByRole('button', { name: 'Remove geyser repair' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Pause plumber windhoek' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent('only agency staff can change keyword tracking');
    expect(api.removeRankKeyword).not.toHaveBeenCalled();
  });

  it('filters a long keyword list', async () => {
    const many = Array.from({ length: 9 }, (_, i) => keyword({ id: `k${i}`, keyword: i === 4 ? 'geyser repair' : `plumber ${i}` }));
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok', keywords: many }));
    render(<RankingsView project={project} />);
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    fireEvent.click(within(section).getByRole('button', { name: /Manage keywords/ }));
    const list = within(section).getByRole('list', { name: 'Keywords to manage' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(9);
    fireEvent.change(within(section).getByLabelText('Filter keywords'), { target: { value: 'GEYSER' } });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('geyser repair')]);
    fireEvent.change(within(section).getByLabelText('Filter keywords'), { target: { value: 'nothing' } });
    expect(within(list).getByRole('listitem')).toHaveTextContent('No keyword matches “nothing”.');
  });

  it('drops the filter when the list shrinks below the length that shows it', async () => {
    const many = Array.from({ length: 9 }, (_, i) => keyword({ id: `k${i}`, keyword: i === 4 ? 'geyser repair' : `plumber ${i}` }));
    api.getRankings.mockResolvedValueOnce(rankings({ canManage: true, status: 'ok', keywords: many }));
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok', keywords: many.filter((k) => k.id !== 'k4') }));
    api.removeRankKeyword.mockResolvedValue({ ok: true });
    render(<RankingsView project={project} />);
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    fireEvent.click(within(section).getByRole('button', { name: /Manage keywords/ }));
    fireEvent.change(within(section).getByLabelText('Filter keywords'), { target: { value: 'geyser' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Remove geyser repair' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    // Eight left: the filter input is gone, so its text no longer hides rows nobody could then clear.
    await waitFor(() => expect(within(section).queryByLabelText('Filter keywords')).toBeNull());
    expect(within(section).getAllByRole('listitem')).toHaveLength(8);
  });

  it('keeps a row busy until the list has been read again', async () => {
    api.getRankings.mockResolvedValueOnce(rankings({ canManage: true, status: 'ok' }));
    let reread: (v: ProjectRankings) => void = () => {};
    api.getRankings.mockImplementation(() => new Promise<ProjectRankings>((r) => (reread = r)));
    api.setRankKeywordPaused.mockResolvedValue({ ok: true });
    render(<RankingsView project={project} />);
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    fireEvent.click(within(section).getByRole('button', { name: /Manage keywords/ }));
    const pause = within(section).getByRole('button', { name: 'Pause plumber windhoek' });
    fireEvent.click(pause);
    await waitFor(() => expect(api.setRankKeywordPaused).toHaveBeenCalledTimes(1));
    // The change is saved but the list still shows the old state: a second click must not send it again.
    expect(pause).toBeDisabled();
    fireEvent.click(pause);
    expect(api.setRankKeywordPaused).toHaveBeenCalledTimes(1);
    reread(rankings({ canManage: true, status: 'ok', keywords: [keyword({ paused: true }), keyword({ id: 'k2', keyword: 'geyser repair' })] }));
    expect(await within(section).findByRole('button', { name: 'Resume plumber windhoek' })).toBeEnabled();
  });

  it('adds keywords searched from a place chosen from the provider’s list', async () => {
    api.getRankings.mockResolvedValue(rankings({ canManage: true, status: 'ok', keywords: [] }));
    api.searchRankLocations.mockImplementation(async (_country: string, q: string) => ({
      locations: q
        ? [{ name: 'Windhoek,Khomas Region,Namibia', type: 'City', countryCode: 'NA' }]
        : [{ name: 'Namibia', type: 'Country', countryCode: 'NA' }],
    }));
    api.addRankKeywords.mockResolvedValue({ added: 2, existing: 0 });
    render(<RankingsView project={project} />);
    // Nothing tracked yet: Manage keywords is open on the form.
    const section = await screen.findByRole('region', { name: /Manage keywords/ });
    expect(within(section).getByText('none tracked yet')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Check now' })).toBeNull();
    const form = within(section).getByRole('form', { name: 'Add keywords' });
    fireEvent.change(within(form).getByLabelText('Keywords, one per line'), { target: { value: 'plumber windhoek\n\nemergency plumber\n' } });
    // Country, Searched from and Language are searchable pickers; their lists are portalled to the body.
    fireEvent.click(within(form).getByRole('combobox', { name: 'Country' }));
    fireEvent.change(screen.getByLabelText('Search Country'), { target: { value: 'namib' } });
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Country' })).getByText('Namibia'));
    // The country itself is the starting place.
    const place = within(form).getByRole('combobox', { name: 'Searched from' });
    await waitFor(() => expect(place).toHaveTextContent('NamibiaCountry'));
    fireEvent.click(place);
    fireEvent.change(screen.getByLabelText('Search places'), { target: { value: 'wind' } });
    fireEvent.click(await within(screen.getByRole('listbox', { name: 'Searched from' })).findByText('Windhoek, Khomas Region, Namibia'));
    expect(place).toHaveTextContent('Windhoek, Khomas Region, NamibiaCity');
    fireEvent.click(within(form).getByRole('radio', { name: 'Mobile' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add 2 keywords' }));
    await waitFor(() =>
      expect(api.addRankKeywords).toHaveBeenCalledWith('p1', {
        keywords: ['plumber windhoek', 'emergency plumber'],
        location: { name: 'Windhoek,Khomas Region,Namibia', countryCode: 'NA' },
        languageCode: 'en',
        device: 'mobile',
      }),
    );
    expect(await screen.findByText(/Added 2 keywords\./)).toBeInTheDocument();
  });
});

describe('RankChart', () => {
  it('marks a check outside the results on the bottom line and breaks the line there', () => {
    const { container } = render(
      <RankChart
        keyword="k"
        from="2026-10-01"
        to="2026-10-31"
        depth={100}
        series={[
          { day: '2026-10-01', position: 10 },
          { day: '2026-10-08', position: 8 },
          { day: '2026-10-15', position: null },
          { day: '2026-10-22', position: 4 },
        ]}
      />,
    );
    expect(container.querySelectorAll('polyline')).toHaveLength(1); // only the 10→8 run has two points
    const missing = container.querySelector('circle[data-day="2026-10-15"]')!;
    expect(Number(missing.getAttribute('cy'))).toBe(180 - 22);
    expect(screen.getByRole('img')).toHaveAccessibleName('k: 4 checks, best position 4, latest position 4');
  });

  it('keeps an older, deeper position on the chart rather than pinning it to the bottom', () => {
    const { container } = render(
      <RankChart keyword="k" from="2026-10-01" to="2026-10-31" depth={10} series={[{ day: '2026-10-01', position: 40 }, { day: '2026-10-08', position: null }, { day: '2026-10-15', position: 6 }]} />,
    );
    const deep = Number(container.querySelector('circle[data-day="2026-10-01"]')!.getAttribute('cy'));
    const miss = Number(container.querySelector('circle[data-day="2026-10-08"]')!.getAttribute('cy'));
    expect(deep).toBeLessThan(miss); // 40 sits above the "not in the results" line of a 50-deep axis
    expect(screen.getByRole('img')).toHaveAccessibleName('k: 3 checks, best position 6, latest position 6');
  });
});

describe('RankChart: featured snippets and short result lists', () => {
  it('rings the site’s featured snippet and names it', () => {
    const { container } = render(
      <RankChart keyword="k" from="2026-10-01" to="2026-10-31" depth={100} series={[{ day: '2026-10-01', position: 3 }, { day: '2026-10-08', position: 1, featured: true }]} />,
    );
    expect(container.querySelector('circle[data-day="2026-10-08"]')!.hasAttribute('data-featured')).toBe(true);
    expect(container.querySelector('circle[data-day="2026-10-01"]')!.hasAttribute('data-featured')).toBe(false);
    expect(screen.getByRole('img')).toHaveAccessibleName('k: 2 checks, best position 1, latest position 1 (featured snippet)');
  });

  it('draws a miss in a short list just below the results that came back, not on the top-100 line', () => {
    const { container } = render(
      <RankChart
        keyword="k"
        from="2026-10-01"
        to="2026-10-31"
        depth={100}
        series={[
          { day: '2026-10-01', position: 12 },
          { day: '2026-10-08', position: null, resultsRead: 29 },
          { day: '2026-10-15', position: 14 },
        ]}
      />,
    );
    const short = container.querySelector('circle[data-day="2026-10-08"]')!;
    expect(short.hasAttribute('data-short')).toBe(true);
    // Presence guard: the axis is zoomed to 30 (the short list), not stretched to 100 as a real miss would need.
    expect(screen.getByText('30')).toBeInTheDocument();
    expect(screen.queryByText('100')).toBeNull();
    expect(Number(short.getAttribute('cy'))).toBe(180 - 22); // position 30, the floor of a 30-deep axis
    expect(screen.getByRole('img')).toHaveAccessibleName('k: 3 checks, best position 12, latest position 14');
  });

  it('draws a miss where Google’s answers ended like any short list: dashed, just below the results', () => {
    const { container } = render(
      <RankChart
        keyword="k"
        from="2026-10-01"
        to="2026-10-31"
        depth={100}
        series={[
          { day: '2026-10-01', position: 12 },
          { day: '2026-10-08', position: null, resultsRead: 29, listEnded: true },
        ]}
      />,
    );
    const miss = container.querySelector('circle[data-day="2026-10-08"]')!;
    expect(miss.hasAttribute('data-short')).toBe(true);
    expect(screen.getByText('30')).toBeInTheDocument();
    expect(screen.queryByText('100')).toBeNull();
    expect(screen.getByRole('img')).toHaveAccessibleName('k: 2 checks, best position 12, latest not in the 29 results google returned');
  });

  it('the table’s trend line does not stretch to the full depth for a miss in a short list', () => {
    const ys = (series: Parameters<typeof RankSparkline>[0]['series']) => {
      const { container, unmount } = render(<RankSparkline series={series} depth={100} />);
      const points = container.querySelector('polyline')!.getAttribute('points')!.split(' ').map((p) => Number(p.split(',')[1]));
      unmount();
      return points;
    };
    const short = ys([{ day: 'a', position: 12 }, { day: 'b', position: null, resultsRead: 29 }, { day: 'c', position: 14 }]);
    const full = ys([{ day: 'a', position: 12 }, { day: 'b', position: null }, { day: 'c', position: 14 }]);
    const ended = ys([{ day: 'a', position: 12 }, { day: 'b', position: null, resultsRead: 29, listEnded: true }, { day: 'c', position: 14 }]);
    // Scaled 12…30, the move from 12 to 14 shows; scaled 12…100 for a real miss, it all but disappears.
    expect(short[2]! - short[0]!).toBeGreaterThan(2);
    expect(full[2]! - full[0]!).toBeLessThan(1);
    expect(short[1]).toBeCloseTo(22); // the short miss sits at the bottom of its own, shorter scale
    expect(ended).toEqual(short); // Google's answers ended: a short list all the same
    // Older checks read deeper than today's 30: their shape stays, above the miss.
    const { container } = render(<RankSparkline series={[{ day: 'a', position: 60 }, { day: 'b', position: 40 }, { day: 'c', position: null }]} depth={30} />);
    const [a, b, c] = container.querySelector('polyline')!.getAttribute('points')!.split(' ').map((p) => Number(p.split(',')[1]));
    expect(b!).toBeLessThan(a! - 2);
    expect(c!).toBeGreaterThanOrEqual(a!);
  });

  it('says what a short list means, and keeps "not in the top N" for a full one', () => {
    expect(positionText(null, 100, { resultsRead: 29 })).toBe('Not in the 29 results read');
    expect(positionText(null, 100, { resultsRead: 29, listEnded: true })).toBe('Not in the 29 results Google returned');
    expect(positionText(null, 100, { resultsRead: 29, listEnded: false })).toBe('Not in the first 29 results (the check stopped there)');
    expect(positionText(null, 100)).toBe('Not in the top 100');
    expect(positionText(1, 100, { featured: true })).toBe('Position 1 (featured snippet)');
    expect(axisBottom([{ day: 'd', position: null, resultsRead: 29 }, { day: 'e', position: 4 }], 100)).toBe(30);
    expect(axisBottom([{ day: 'd', position: null }, { day: 'e', position: 4 }], 100)).toBe(100);
    expect(axisBottom([{ day: 'd', position: null, resultsRead: 29, listEnded: true }, { day: 'e', position: 4 }], 100)).toBe(30);
    expect(axisBottom([{ day: 'd', position: null, resultsRead: 29, listEnded: false }, { day: 'e', position: 4 }], 100)).toBe(30);
  });
});

describe('System Settings: rank tracking', () => {
  const view: RankTrackingAdminView = {
    activeProvider: null,
    monthlyBudgetUsd: 10,
    spentThisMonthUsd: 0.006,
    projectsTracked: 1,
    keywordsTracked: 3,
    lastError: { message: 'The DataForSEO balance is too low; add funds to the account', at: '2026-10-20T06:00:00.000Z' },
    recent: [
      { day: '2026-10-20', provider: 'brightdata', checks: 120, found: 96, notFound: 20, failed: 3, running: 1, retried: 7, confirmed: 4, pages: 410, costUsd: 0.615 },
      { day: '2026-10-19', provider: 'apify', checks: 2, found: 2, notFound: 0, failed: 0, running: 0, retried: 0, confirmed: 0, pages: 2, costUsd: 0.01 },
    ],
    providers: [
      { id: 'dataforseo', label: 'DataForSEO', usable: true },
      { id: 'apify', label: 'Apify', usable: false, reason: 'not set up under API providers' },
      { id: 'brightdata', label: 'Bright Data (SERP API)', usable: false, reason: 'not allowed for keyword tracking under API providers' },
    ],
  };

  it('shows the spend and the last refusal, offers only usable providers, and saves only what changed', async () => {
    api.getRankTracking.mockResolvedValue(view);
    api.putRankTracking.mockResolvedValue({ ...view, activeProvider: 'dataforseo', monthlyBudgetUsd: 25 });
    const ref = createRef<RankTrackingSettingsHandle>();
    render(<RankTrackingSettings ref={ref} />);
    expect(await screen.findByText(/\$0\.006 spent this month · 3 keywords in 1 project$/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('balance is too low');

    // Nothing changed: nothing sent.
    await act(async () => ref.current!.save());
    expect(api.putRankTracking).not.toHaveBeenCalled();

    // An emptied budget is a mistake, caught before any save.
    fireEvent.change(screen.getByLabelText('Monthly budget in US dollars'), { target: { value: '' } });
    expect(ref.current!.validate()).toMatch(/budget must be a number/);

    // A provider that is not set up, or not allowed keyword tracking, says why and cannot be chosen.
    expect(screen.getByRole('option', { name: 'Apify (not set up under API providers)' })).toBeDisabled();
    expect(screen.getByRole('option', { name: 'Bright Data (SERP API) (not allowed for keyword tracking under API providers)' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Rank tracking provider'), { target: { value: 'dataforseo' } });
    fireEvent.change(screen.getByLabelText('Monthly budget in US dollars'), { target: { value: '25' } });
    await act(async () => ref.current!.save());
    expect(api.putRankTracking).toHaveBeenCalledWith({ activeProvider: 'dataforseo', monthlyBudgetUsd: 25 });
  });

  it('shows each day’s checks per provider: failures in red, nothing as a dash', async () => {
    api.getRankTracking.mockResolvedValue(view);
    render(<RankTrackingSettings />);
    const table = await screen.findByRole('table', { name: 'Checks in the last 7 days' });
    const rows = within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows).toEqual([
      ['2026-10-20', 'Bright Data', '120', '96', '20', '3', '1', '7', '4', '410', '$0.615'],
      ['2026-10-19', 'Apify', '2', '2', '—', '—', '—', '—', '—', '2', '$0.010'],
    ]);
    expect(within(table).getByText('3')).toHaveClass('text-red-600');
  });

  it('says so when there were no checks in the last 7 days', async () => {
    api.getRankTracking.mockResolvedValue({ ...view, recent: [] });
    render(<RankTrackingSettings />);
    expect(await screen.findByText('No checks in the last 7 days.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('System Settings: API providers', () => {
  const providers: ApiProvidersAdminView = {
    providers: [
      {
        id: 'brightdata',
        label: 'Bright Data',
        signupUrl: 'https://brightdata.com',
        supportedPurposes: ['rank', 'social'],
        purposes: ['social'],
        configured: true,
        values: {},
        secretsSet: { apiKey: true },
        usedBy: { rank: false, socialFeeds: 2 },
        fields: [
          { key: 'apiKey', label: 'API key', type: 'secret', required: true },
          { key: 'zone', label: 'SERP API zone', type: 'text', required: true, purposes: ['rank'] },
          { key: 'scraperPricePer1000', label: 'Web Scraper price per 1,000 records (USD)', type: 'text', required: false, purposes: ['social'] },
        ],
      },
    ],
  };

  it('shows only the fields of the ticked uses, never a secret, and tests the saved credentials', async () => {
    api.getApiProviders.mockResolvedValue(providers);
    // The saved view differs (a new use), so the card is re-keyed: it must stay open.
    api.putApiProvider.mockResolvedValue({ providers: [{ ...providers.providers[0]!, purposes: ['social', 'rank'] }] });
    api.testApiProvider.mockResolvedValue({ ok: true, balanceUsd: null, checks: [{ purpose: 'social', ok: true }] });
    render(<ApiProvidersSettings />);
    // Collapsed at first: the provider, its state and its uses, nothing to fill in.
    const head = await screen.findByRole('button', { name: /Bright Data/ });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(head).toHaveTextContent('Set up');
    expect(head).toHaveTextContent('Social feeds');
    expect(head).not.toHaveTextContent('Keyword tracking');
    expect(screen.queryByLabelText('Bright Data API key')).toBeNull();
    expect(screen.queryByText('Used by 2 social feeds')).toBeNull();
    fireEvent.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Used by 2 social feeds')).toBeInTheDocument();
    expect(screen.getByLabelText('Bright Data API key')).toHaveValue('');
    expect(screen.getByLabelText('Bright Data API key')).toHaveAttribute('placeholder', '•••••• (leave blank to keep)');
    // The uses are DaisyUI toggles, not plain checkboxes.
    expect(screen.getByRole('switch', { name: 'Social feeds' })).toHaveClass('toggle');
    // Keyword tracking is switched off: its zone is not asked for.
    expect(screen.queryByLabelText('Bright Data SERP API zone')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Keyword tracking' }));
    expect(screen.getByLabelText('Bright Data SERP API zone')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bright Data SERP API zone'), { target: { value: 'serp_api1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.putApiProvider).toHaveBeenCalledWith('brightdata', { credentials: { zone: 'serp_api1' }, purposes: ['social', 'rank'] }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Bright Data/ })).toHaveTextContent('Keyword tracking'));
    expect(screen.getByRole('button', { name: /Bright Data/ })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Test saved credentials' }));
    expect(await screen.findByText('✓ Connected')).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SearchPerformanceDetails as Details, SearchPerformanceView as View } from '@sitewright/schema';

/**
 * Statistics → Search performance: the figures against the period before (a lower position is the better one),
 * clicks and impressions per day, the top searches and pages, the search engine and period choices, what it says when
 * a search engine has nothing yet or refused, and the closer look at one page or search.
 */

const api = vi.hoisted(() => ({ getSearchPerformance: vi.fn(), getSearchPerformanceDetails: vi.fn() }));
vi.mock('../src/api', () => ({ api }));

import { SearchPerformanceView } from '../src/views/stats/SearchPerformanceView';

const SITE = 'https://www.example.com/';
const view = ({ counts, ...over }: Partial<View> = {}): View => {
  const v = { ...base, ...over };
  return { ...v, counts: counts ?? { queries: { total: v.queries.length, more: false }, pages: { total: v.pages.length, more: false } } };
};
const base: Omit<View, 'counts'> = {
  service: 'google',
  siteUrl: SITE,
  period: { days: 28, start: '2026-09-24', end: '2026-10-21' },
  totals: { clicks: 120, impressions: 4000, ctr: 0.03, position: 7.4 },
  previous: { clicks: 80, impressions: 5000, ctr: 0.016, position: 9.1 },
  daily: [
    { date: '2026-10-18', clicks: 5, impressions: 100 },
    { date: '2026-10-19', clicks: 0, impressions: 0 },
  ],
  queries: [{ key: 'roofing windhoek', clicks: 40, impressions: 600, ctr: 0.0667, position: 3.2 }],
  pages: [{ key: `${SITE}services/roofing/`, clicks: 30, impressions: 500, ctr: 0.06, position: 4.1 }],
  fetchedAt: '2026-10-21T10:00:00.000Z',
};

beforeEach(() => {
  api.getSearchPerformance.mockReset();
  api.getSearchPerformanceDetails.mockReset();
});

describe('Search performance', () => {
  it('shows the figures against the period before — a lower position is better', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const clicks = await screen.findByRole('group', { name: 'Clicks' });
    expect(clicks).toHaveTextContent('120');
    expect(within(clicks).getByText(/80 before/).closest('span')).toHaveClass('text-emerald-700');
    expect(within(screen.getByRole('group', { name: 'Impressions' })).getByText(/5,000 before/).closest('span')).toHaveClass('text-rose-700');
    expect(screen.getByRole('group', { name: 'Click-through rate' })).toHaveTextContent('3.0%');
    const pos = screen.getByRole('group', { name: 'Average position' });
    expect(pos).toHaveTextContent('7.4');
    expect(within(pos).getByText(/9.1 before/).closest('span')).toHaveClass('text-emerald-700'); // 9.1 → 7.4 is up the results
    expect(screen.queryByRole('radiogroup', { name: 'Search engine' })).toBeNull(); // one search engine: no choice
    expect(api.getSearchPerformance).toHaveBeenCalledWith('p1', 'google', 28);
  });

  it('shows the shape of the numbers, and a spinner in its title bar, while a search engine answers', async () => {
    let answer!: (v: View) => void;
    api.getSearchPerformance.mockImplementationOnce(() => new Promise<View>((r) => (answer = r)));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Asking Google…');
    expect(status.querySelector('.animate-spin')).not.toBeNull();
    expect(screen.getByTestId('search-performance-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Clicks' })).toBeNull();
    answer(view());
    expect(await screen.findByRole('group', { name: 'Clicks' })).toHaveTextContent('120');
    expect(screen.queryByTestId('search-performance-skeleton')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
    // Another period: the numbers on screen stay (dimmed), and the spinner comes back until it answers.
    let next!: (v: View) => void;
    api.getSearchPerformance.mockImplementationOnce(() => new Promise<View>((r) => (next = r)));
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    expect(screen.getByRole('status')).toHaveTextContent('Asking Google…');
    expect(screen.queryByTestId('search-performance-skeleton')).toBeNull();
    expect(screen.getByRole('group', { name: 'Clicks' }).parentElement?.parentElement).toHaveClass('opacity-50');
    next(view({ totals: { clicks: 7, impressions: 70, ctr: 0.1, position: 2 } }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Clicks' })).toHaveTextContent('7'));
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('charts the days and lists the top searches and pages, a page as its path', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    expect(await screen.findByRole('img', { name: /Clicks and impressions per day from .*: 5 clicks, 100 impressions/ })).toBeInTheDocument();
    const searches = screen.getByRole('region', { name: 'Top searches' });
    expect(within(searches).getByRole('row', { name: /roofing windhoek 40 600 6.7% 3.2/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Top pages' })).getByText('/services/roofing/')).toBeInTheDocument();
    expect(screen.getByText(/From the platform’s Google Search Console. The newest days can still change./)).toBeInTheDocument();
  });

  it('links every page to its live address in a new tab, beside its name, and never a search', async () => {
    const row = { clicks: 1, impressions: 10, ctr: 0.1, position: 5 };
    api.getSearchPerformance.mockResolvedValue(
      view({
        pages: [
          { key: `${SITE}services/roofing/`, ...row },
          { key: 'https://blog.example.com/post', ...row }, // another host: still a page, shown in full
          { key: '/contact/', ...row }, // a relative address: resolved against the site
          // The page list is the search engine's text. A scheme that would run script is never a link.
          { key: 'javascript:alert(1)', ...row },
        ],
      }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const pages = await screen.findByRole('region', { name: 'Top pages' });
    const roofing = within(pages).getByRole('link', { name: 'Open /services/roofing/ on the site (opens in a new tab)' });
    expect(roofing).toHaveAttribute('href', `${SITE}services/roofing/`);
    expect(roofing).toHaveAttribute('target', '_blank');
    expect(roofing).toHaveAttribute('rel', 'noopener noreferrer');
    // The editor's tooltip still carries the whole address (the cell shows the path).
    expect(within(pages).getByRole('button', { name: '/services/roofing/' }).closest('[data-tip]')).toHaveAttribute('data-tip', `${SITE}services/roofing/`);
    expect(within(pages).getByRole('link', { name: /https:\/\/blog\.example\.com\/post/ })).toHaveAttribute('href', 'https://blog.example.com/post');
    expect(within(pages).getByRole('link', { name: /Open \/contact\// })).toHaveAttribute('href', `${SITE}contact/`);
    expect(within(pages).getAllByRole('link')).toHaveLength(3);
    expect(within(pages).getByText('javascript:alert(1)').closest('a')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Top searches' })).queryByRole('link')).toBeNull();
  });

  it('never shows an address on a look-alike host as a path on the site', async () => {
    // A site URL saved without its trailing slash used to prefix `https://www.example.com.evil.net/…` as text.
    const row = { clicks: 1, impressions: 10, ctr: 0.1, position: 5 };
    api.getSearchPerformance.mockResolvedValue(
      view({
        siteUrl: 'https://www.example.com',
        pages: [
          { key: 'https://www.example.com/services/', ...row },
          { key: 'https://www.example.com.evil.net/x', ...row },
        ],
      }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const pages = await screen.findByRole('region', { name: 'Top pages' });
    expect(within(pages).getByRole('link', { name: /Open \/services\// })).toHaveAttribute('href', 'https://www.example.com/services/');
    const lookalike = within(pages).getByRole('link', { name: /evil\.net/ });
    expect(within(pages).getByRole('button', { name: 'https://www.example.com.evil.net/x' })).toBeInTheDocument();
    expect(lookalike).toHaveAttribute('href', 'https://www.example.com.evil.net/x');
  });

  it('switches the search engine and the period', async () => {
    api.getSearchPerformance.mockImplementation(async (_p: string, service: 'google' | 'bing', days: number) =>
      view({ service, period: { days: days as 7, start: '2026-10-15', end: '2026-10-21' }, totals: { clicks: 9, impressions: 90, ctr: 0.1, position: null }, previous: null }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google', 'bing']} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Bing' }));
    await waitFor(() => expect(api.getSearchPerformance).toHaveBeenLastCalledWith('p1', 'bing', 28));
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => expect(api.getSearchPerformance).toHaveBeenLastCalledWith('p1', 'bing', 90));
    expect(await screen.findByText(/Bing updates searches and pages once a week, and gives no overall position./)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Average position' })).toHaveTextContent('—');
  });

  it('sorts a top table by the header clicked, and flips it on a second click', async () => {
    // The server sends the most clicked first; a missing CTR or position ("—") stays last whichever way.
    api.getSearchPerformance.mockResolvedValue(
      view({
        queries: [
          { key: 'roof repair', clicks: 40, impressions: 600, ctr: 0.0667, position: 6.5 },
          { key: 'Gutters', clicks: 25, impressions: 900, ctr: null, position: null },
          { key: 'awning', clicks: 10, impressions: 100, ctr: 0.1, position: 2.1 },
        ],
      }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const searches = await screen.findByRole('region', { name: 'Top searches' });
    const order = (): string[] => within(searches).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0]!.textContent ?? '');
    const header = (name: string): HTMLElement => within(searches).getByRole('columnheader', { name });

    // It opens on the server's order, and the Clicks header says so.
    expect(order()).toEqual(['roof repair', 'Gutters', 'awning']);
    expect(header('Clicks')).toHaveAttribute('aria-sort', 'descending');
    expect(header('Impressions')).not.toHaveAttribute('aria-sort');

    fireEvent.click(within(header('Impressions')).getByRole('button'));
    expect(order()).toEqual(['Gutters', 'roof repair', 'awning']); // a count's first click: the most first
    expect(header('Impressions')).toHaveAttribute('aria-sort', 'descending');
    expect(header('Clicks')).not.toHaveAttribute('aria-sort');

    fireEvent.click(within(header('Position')).getByRole('button'));
    expect(order()).toEqual(['awning', 'roof repair', 'Gutters']); // a position's first click: the top of the results first
    expect(header('Position')).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(within(header('Position')).getByRole('button'));
    expect(order()).toEqual(['roof repair', 'awning', 'Gutters']); // flipped; no position is still last
    expect(header('Position')).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(within(header('CTR')).getByRole('button'));
    expect(order()).toEqual(['awning', 'roof repair', 'Gutters']);

    fireEvent.click(within(header('Search')).getByRole('button'));
    expect(order()).toEqual(['awning', 'Gutters', 'roof repair']); // A to Z, ignoring case
    expect(header('Search')).toHaveAttribute('aria-sort', 'ascending');

    // Each table sorts on its own: Top pages is still on its clicks.
    expect(within(screen.getByRole('region', { name: 'Top pages' })).getByRole('columnheader', { name: 'Clicks' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('keeps the chosen sort when another period loads', async () => {
    const q = (key: string, clicks: number, impressions: number) => ({ key, clicks, impressions, ctr: 0.1, position: 3 });
    api.getSearchPerformance
      .mockResolvedValueOnce(view({ queries: [q('alpha', 9, 10), q('beta', 5, 50)] }))
      .mockResolvedValueOnce(view({ queries: [q('gamma', 8, 20), q('delta', 2, 80)] }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const searches = await screen.findByRole('region', { name: 'Top searches' });
    fireEvent.click(within(within(searches).getByRole('columnheader', { name: 'Impressions' })).getByRole('button'));
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() => expect(within(searches).getAllByRole('row')[1]).toHaveTextContent('delta'));
    expect(within(searches).getAllByRole('row')[2]).toHaveTextContent('gamma');
    expect(within(searches).getByRole('columnheader', { name: 'Impressions' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('says when a search engine has nothing yet, and when it refused', async () => {
    api.getSearchPerformance.mockResolvedValueOnce(
      view({ totals: { clicks: 0, impressions: 0, ctr: null, position: null }, previous: null, daily: [], queries: [], pages: [] }),
    );
    const { unmount } = render(<SearchPerformanceView projectId="p1" services={['google']} />);
    expect(await screen.findByRole('note')).toHaveTextContent('Google has no searches for this site in this period yet. A newly verified site takes a few days to show data.');
    unmount();
    api.getSearchPerformance.mockRejectedValueOnce(new Error('Google is unavailable (HTTP 503)'));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Google is unavailable (HTTP 503)');
  });

  it('shows 25 more at a time, says how many there are, and sorts over all of them', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ key: `search ${i}`, clicks: 100 - i, impressions: i, ctr: 0.1, position: 5 }));
    api.getSearchPerformance.mockResolvedValue(view({ queries: many }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    const searches = await screen.findByRole('region', { name: 'Top searches' });
    const shown = (): number => within(searches).getAllByRole('row').length - 1;
    expect(shown()).toBe(25);
    expect(within(searches).getByText('25 of 60')).toBeInTheDocument();
    fireEvent.click(within(searches).getByRole('button', { name: 'Show 25 more' }));
    expect(shown()).toBe(50);
    fireEvent.click(within(searches).getByRole('button', { name: 'Show 10 more' }));
    expect(shown()).toBe(60);
    expect(within(searches).getByText('60 of 60')).toBeInTheDocument();
    fireEvent.click(within(searches).getByRole('button', { name: 'Show fewer' }));
    expect(shown()).toBe(25);
    // The most impressions belong to the last row of the list, which is not among the 25 on screen.
    fireEvent.click(within(within(searches).getByRole('columnheader', { name: 'Impressions' })).getByRole('button'));
    expect(within(searches).getAllByRole('row')[1]).toHaveTextContent('search 59');
    expect(api.getSearchPerformance).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('region', { name: 'Top pages' })).queryByText(/ of /)).toBeNull(); // one page: nothing to show more of
  });

  it('does not pass 250 rows off as all of them', async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ key: `search ${i}`, clicks: 0, impressions: 1, ctr: 0, position: 5 }));
    api.getSearchPerformance.mockResolvedValue(view({ queries: many, counts: { queries: { total: 250, more: true }, pages: { total: 1, more: false } } }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    expect(await screen.findByText('25 of the 250 most clicked')).toBeInTheDocument();
  });
});

describe('A closer look at one page or search', () => {
  const PAGE = `${SITE}services/roofing/`;
  const row = (key: string, clicks: number, impressions: number) => ({ key, clicks, impressions, ctr: clicks / impressions, position: 4 });
  const details = (over: Partial<Details> = {}): Details => ({
    service: 'google',
    siteUrl: SITE,
    by: 'page',
    key: PAGE,
    period: { days: 28, start: '2026-09-24', end: '2026-10-21' },
    totals: { clicks: 30, impressions: 500, ctr: 0.06, position: 4.1 },
    previous: { clicks: 45, impressions: 510, ctr: 0.088, position: 3 },
    trend: { every: 'day', points: [{ date: '2026-10-18', clicks: 30, impressions: 500 }] },
    list: { rows: [row('roofing windhoek', 20, 300), row('roof repair', 4, 60)], total: 2, more: false },
    countries: { rows: [row('NA', 27, 400), row('ZZ', 3, 100)], total: 2, more: false },
    devices: [row('mobile', 25, 350), row('desktop', 5, 150)],
    fetchedAt: '2026-10-21T10:05:00.000Z',
    ...over,
  });
  /** Opens the one page the site's numbers list. */
  const openPage = async () => fireEvent.click(await screen.findByRole('button', { name: '/services/roofing/' }));

  it('opens a page: its figures, its searches, countries and devices, in place of the site’s', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValue(details());
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    expect(api.getSearchPerformanceDetails).toHaveBeenCalledWith('p1', 'google', 28, { by: 'page', key: PAGE });
    const clicks = await screen.findByRole('group', { name: 'Clicks' }); // one: the site's are hidden meanwhile
    expect(clicks).toHaveTextContent('30');
    expect(within(clicks).getByText(/45 before/).closest('span')).toHaveClass('text-rose-700');
    expect(screen.getByRole('heading', { name: '/services/roofing/' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Open /services/roofing/ on the site (opens in a new tab)' })).toHaveAttribute('href', PAGE);
    expect(screen.queryByRole('region', { name: 'Top pages' })).toBeNull();
    const searches = screen.getByRole('region', { name: 'Searches that show this page' });
    expect(within(searches).getByRole('row', { name: /roofing windhoek 20 300/ })).toBeInTheDocument();
    // The list is short of the totals: a last row adds up the rest, and the note says why.
    expect(within(searches).getByRole('row', { name: /Searches Google does not name 6 140 4\.3%/ })).toBeInTheDocument();
    expect(within(searches).getByText(/Google does not name searches that only a few people made/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Devices' })).toHaveTextContent(/Mobile25 clicks, 350 impressions ?Desktop5 clicks, 150 impressions/);
    expect(screen.getByRole('region', { name: 'Countries' })).toHaveTextContent(/Namibia27 clicks, 400 impressions ?.*Unknown3 clicks, 100 impressions/);
  });

  it('opens a search from the site’s numbers, and names the week under the pointer', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValue(details({ by: 'query', key: 'roofing windhoek', trend: { every: 'week', points: [{ date: '2026-10-15', clicks: 2, impressions: 40 }] } }));
    const { container } = render(<SearchPerformanceView projectId="p1" services={['google']} />);
    fireEvent.click(await screen.findByRole('button', { name: 'roofing windhoek' }));
    expect(api.getSearchPerformanceDetails).toHaveBeenCalledWith('p1', 'google', 28, { by: 'query', key: 'roofing windhoek' });
    await screen.findByRole('img', { name: /per week/ });
    fireEvent.mouseEnter(container.querySelector('g[data-day="2026-10-15"]')!);
    expect([...(await screen.findByRole('tooltip')).children].map((c) => c.textContent)).toEqual(['Week of Thu, 15 Oct 2026', '2 clicks', '40 impressions', '5.0% click-through']);
  });

  it('shows eight countries, and all of them when asked', async () => {
    const countries = ['NA', 'ZA', 'DE', 'BW', 'AO', 'GB', 'US', 'NL', 'ZW', 'FR'].map((c, i) => row(c, 10 - i, 100));
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValue(details({ countries: { rows: countries, total: 10, more: false } }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    const panel = await screen.findByRole('region', { name: 'Countries' });
    expect(within(panel).getAllByRole('listitem')).toHaveLength(8);
    fireEvent.click(within(panel).getByRole('button', { name: 'Show all 10' }));
    expect(within(panel).getAllByRole('listitem')).toHaveLength(10);
    expect(panel).toHaveTextContent('France1 click, 100 impressions');
    fireEvent.click(within(panel).getByRole('button', { name: 'Show fewer' }));
    expect(within(panel).getAllByRole('listitem')).toHaveLength(8);
  });

  it('opens a search from a page, and goes back one step at a time to where it was opened', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockImplementation(async (_p: string, _s: string, _d: number, subject: { by: 'page' | 'query'; key: string }) =>
      subject.by === 'page' ? details() : details({ ...subject, list: { rows: [row(PAGE, 20, 300), row(SITE, 0, 200)], total: 2, more: false } }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'roofing windhoek' }));
    expect(api.getSearchPerformanceDetails).toHaveBeenLastCalledWith('p1', 'google', 28, { by: 'query', key: 'roofing windhoek' });
    const pages = await screen.findByRole('region', { name: 'Pages shown for this search' });
    expect(within(pages).getByRole('button', { name: '/' })).toBeInTheDocument();
    expect(within(pages).getByText('Each page counts on its own, so together they can have more impressions than the search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'roofing windhoek' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: '/services/roofing/' })).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Clicks' })).toHaveTextContent('120');
  });

  it('never shows one page’s numbers under another’s name while they load', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValueOnce(details()).mockReturnValueOnce(new Promise(() => undefined));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'roofing windhoek' }));
    expect(screen.getByRole('heading', { name: 'roofing windhoek' })).toHaveFocus();
    expect(screen.getByTestId('search-performance-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Clicks' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Asking Google…');
  });

  it('follows the period and search engine chosen while it is open', async () => {
    api.getSearchPerformance.mockImplementation(async (_p: string, service: 'google' | 'bing') => view({ service }));
    api.getSearchPerformanceDetails.mockImplementation(async (_p: string, service: 'google' | 'bing') =>
      service === 'google'
        ? details()
        : details({ service, previous: null, countries: null, devices: null, trend: { every: 'week', points: [{ date: '2026-10-15', clicks: 2, impressions: 9 }] }, list: { rows: [row('roofing', 2, 9)], total: 1, more: false } }),
    );
    render(<SearchPerformanceView projectId="p1" services={['google', 'bing']} />);
    await openPage();
    await screen.findByRole('region', { name: 'Clicks and impressions per day' });
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => expect(api.getSearchPerformanceDetails).toHaveBeenLastCalledWith('p1', 'google', 90, { by: 'page', key: PAGE }));
    fireEvent.click(screen.getByRole('radio', { name: 'Bing' }));
    expect(await screen.findByRole('img', { name: /Clicks and impressions per week from/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Countries' })).toBeNull(); // Bing gives none: no empty box
    expect(screen.getByText(/Bing updates these once a week, and gives no countries or devices for a page\./)).toBeInTheDocument();
    expect(screen.queryByText(/Google does not name/)).toBeNull();
  });

  it('★ searches without clicks on a page with clicks: the last row says where the clicks are', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValue(details({ totals: { clicks: 7, impressions: 90, ctr: 7 / 90, position: 5 }, list: { rows: [row('roofing windhoek', 0, 30), row('roof repair', 0, 20)], total: 2, more: false } }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    const searches = await screen.findByRole('region', { name: 'Searches that show this page' });
    const rows = within(searches).getAllByRole('row');
    expect(rows.at(-1)).toHaveTextContent(/^Searches Google does not name74018%—$/);
    // It stays last whatever the list is sorted by, and is no search to open.
    fireEvent.click(within(within(searches).getByRole('columnheader', { name: 'Impressions' })).getByRole('button'));
    expect(within(searches).getAllByRole('row').at(-1)).toHaveTextContent('Searches Google does not name');
    expect(within(searches).queryByRole('button', { name: /Google does not name/ })).toBeNull();
  });

  it('adds no last row when the list adds up, or is cut at the most rows read', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    const full = { rows: [row('roofing windhoek', 30, 500)], total: 1, more: false };
    for (const list of [full, { rows: [row('roofing windhoek', 1, 20)], total: 250, more: true }]) {
      api.getSearchPerformanceDetails.mockResolvedValue(details({ list }));
      const { unmount } = render(<SearchPerformanceView projectId="p1" services={['google']} />);
      await openPage();
      const searches = await screen.findByRole('region', { name: 'Searches that show this page' });
      expect(within(searches).getByRole('row', { name: /roofing windhoek/ })).toBeInTheDocument();
      expect(within(searches).queryByText(/Google does not name/)).toBeNull();
      unmount();
    }
  });

  it('a page or a search whose list Bing does not give says so, and shows its numbers', async () => {
    api.getSearchPerformance.mockResolvedValue(view({ service: 'bing' }));
    api.getSearchPerformanceDetails.mockResolvedValue(details({ service: 'bing', previous: null, countries: null, devices: null, list: null }));
    render(<SearchPerformanceView projectId="p1" services={['bing']} />);
    await openPage();
    const searches = await screen.findByRole('region', { name: 'Searches that show this page' });
    expect(searches).toHaveTextContent('Bing does not say which searches showed it.');
    expect(screen.getByRole('group', { name: 'Clicks' })).toHaveTextContent('30');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    api.getSearchPerformanceDetails.mockResolvedValue(details({ service: 'bing', by: 'query', key: 'roofing windhoek', previous: null, countries: null, devices: null, list: null }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Top searches' })).getAllByRole('button', { name: /roof/ })[0]!);
    expect(await screen.findByRole('region', { name: 'Pages shown for this search' })).toHaveTextContent('Bing does not say which pages it showed.');
  });

  it('finds a page as it was left when coming back to it: its order, its rows, and nothing asked again', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(`search ${i}`, 40 - i, 100 + i));
    api.getSearchPerformance.mockResolvedValue(view());
    api.getSearchPerformanceDetails.mockResolvedValueOnce(details({ list: { rows, total: 40, more: false } })).mockResolvedValueOnce(details({ by: 'query', key: 'search 39' }));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    const searches = await screen.findByRole('region', { name: 'Searches that show this page' });
    fireEvent.click(within(within(searches).getByRole('columnheader', { name: 'Impressions' })).getByRole('button'));
    fireEvent.click(within(searches).getByRole('button', { name: 'Show 15 more' }));
    fireEvent.click(within(searches).getByRole('button', { name: 'search 39' }));
    await screen.findByRole('region', { name: 'Pages shown for this search' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    const again = screen.getByRole('region', { name: 'Searches that show this page' });
    expect(within(again).getAllByRole('row')).toHaveLength(41);
    expect(within(again).getAllByRole('row')[1]).toHaveTextContent('search 39');
    expect(api.getSearchPerformanceDetails).toHaveBeenCalledTimes(2);
  });

  it('asks again for what another period was chosen over, only once it is back on screen', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    let answer!: (d: Details) => void;
    api.getSearchPerformanceDetails
      .mockResolvedValueOnce(details())
      .mockResolvedValueOnce(details({ by: 'query', key: 'roofing windhoek' }))
      .mockResolvedValueOnce(details({ by: 'query', key: 'roofing windhoek' }))
      .mockImplementationOnce(() => new Promise<Details>((r) => (answer = r)));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    fireEvent.click(await screen.findByRole('button', { name: 'roofing windhoek' }));
    await screen.findByRole('region', { name: 'Pages shown for this search' });
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(''));
    expect(api.getSearchPerformanceDetails).toHaveBeenCalledTimes(3); // the search on screen; not the page behind it
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(api.getSearchPerformanceDetails).toHaveBeenLastCalledWith('p1', 'google', 90, { by: 'page', key: PAGE });
    // The 28 days are still there, and dimmed from the first moment: they are not the 90 days chosen.
    const figures = () => screen.getByRole('group', { name: 'Clicks' }).parentElement!.parentElement!;
    expect(figures()).toHaveClass('opacity-50');
    expect(screen.getByRole('status')).toHaveTextContent('Asking Google…');
    answer(details({ totals: { clicks: 77, impressions: 900, ctr: 0.08, position: 4 } }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Clicks' })).toHaveTextContent('77'));
    expect(figures()).not.toHaveClass('opacity-50');
  });

  it('keeps the newest choice when an older answer arrives late', async () => {
    api.getSearchPerformance.mockResolvedValue(view());
    const answers: Array<(d: Details) => void> = [];
    api.getSearchPerformanceDetails.mockImplementation(() => new Promise<Details>((r) => answers.push(r)));
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(details({ totals: { clicks: 90, impressions: 900, ctr: 0.1, position: 4 } }));
    expect(await screen.findByRole('group', { name: 'Clicks' })).toHaveTextContent('90');
    answers[0]!(details({ totals: { clicks: 28, impressions: 280, ctr: 0.1, position: 4 } }));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('group', { name: 'Clicks' })).toHaveTextContent('90');
  });

  it('goes back to the title when the row it was opened from is gone, and works without the site’s numbers', async () => {
    api.getSearchPerformance.mockResolvedValueOnce(view()).mockRejectedValueOnce(new Error('Google could not be reached; try again later'));
    api.getSearchPerformanceDetails.mockResolvedValue(details());
    render(<SearchPerformanceView projectId="p1" services={['google']} />);
    await openPage();
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() => expect(api.getSearchPerformanceDetails).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('group', { name: 'Clicks' })).toHaveTextContent('30');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Google could not be reached');
    expect(screen.getByRole('heading', { name: 'Search performance' })).toHaveFocus();
  });

  it('says what it cannot show: no numbers, no named searches or pages, a refusal — and Back still works', async () => {
    const none = { clicks: 0, impressions: 0, ctr: null, position: null };
    api.getSearchPerformance.mockResolvedValue(view());
    const cases: Array<[answer: () => Promise<Details>, says: RegExp | string]> = [
      [async () => details({ totals: none, list: { rows: [], total: 0, more: false } }), 'Google did not show this page in this period.'],
      [async () => details({ list: { rows: [], total: 0, more: false } }), 'Google names none of these searches: each was made by only a few people.'],
      [async () => details({ service: 'bing', list: null, countries: null, devices: null }), 'Bing does not say which searches showed it.'],
      [() => Promise.reject(new Error('Google is limiting requests; try again in a minute')), 'Google is limiting requests; try again in a minute'],
    ];
    for (const [answer, says] of cases) {
      api.getSearchPerformanceDetails.mockImplementationOnce(answer);
      const { unmount } = render(<SearchPerformanceView projectId="p1" services={['google']} />);
      await openPage();
      expect(await screen.findByText(says)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('region', { name: 'Top pages' })).toBeInTheDocument();
      unmount();
    }
  });
});

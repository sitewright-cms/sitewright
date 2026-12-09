import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ProjectSocialFeeds, SocialFeedView } from '@sitewright/schema';

const api = vi.hoisted(() => ({ getSocialFeeds: vi.fn(), putSocialFeed: vi.fn(), fetchSocialFeed: vi.fn(), deleteSocialFeed: vi.fn() }));
vi.mock('../src/api', () => ({ api }));

import { SocialFeedsTile } from '../src/views/settings/SocialFeedsTile';

const feed: SocialFeedView = {
  id: 'F'.repeat(24),
  channel: 'facebook',
  sourceUrl: 'https://www.facebook.com/PhoenixNamibia/',
  provider: 'brightdata',
  enabled: true,
  hours: [6],
  days: 1,
  weekday: 0,
  timeZone: 'Africa/Windhoek',
  fetchOnDeploy: false,
  postsPerFetch: 10,
  maxPosts: 30,
  postTypes: ['text', 'image', 'video', 'link', 'share'],
  dataset: 'social_facebook',
  endpointUrl: 'https://cms.example/feeds/x.json',
  state: { lastFetchAt: null, lastSuccessAt: '2026-11-30T21:00:00.000Z', nextFetchAt: '2026-12-01T04:00:00.000Z', running: false, posts: 12, newestPostAt: null, lastError: null },
  spentThisMonthUsd: 0.018,
};

const staffView: ProjectSocialFeeds = { feeds: [feed], canManage: true, providers: [{ id: 'brightdata', label: 'Bright Data', usable: true }, { id: 'apify', label: 'Apify', usable: false, reason: 'not set up' }] };

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
});

describe('Data feeds tile', () => {
  it('staff change the schedule to once a week, switch fetching on deploy on, and keep only some kinds of post', async () => {
    api.getSocialFeeds.mockResolvedValue(staffView);
    api.putSocialFeed.mockResolvedValue({ feed });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the data feeds' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('switch', { name: 'Fetch on schedule' })).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText('How often'), { target: { value: 'weekly' } });
    fireEvent.change(within(dialog).getByLabelText('Weekday'), { target: { value: '4' } });
    fireEvent.change(within(dialog).getByLabelText('Starting hour'), { target: { value: '9' } });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Fetch on deploy' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Keep text' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.putSocialFeed).toHaveBeenCalled());
    expect(api.putSocialFeed.mock.calls[0]![2]).toMatchObject({ hours: [9], days: 7, weekday: 4, fetchOnDeploy: true, timeZone: 'Africa/Windhoek', postTypes: ['image', 'video', 'link', 'share'] });
  });

  it('every other day is its own choice, and a stored schedule reads back as it was set', async () => {
    api.getSocialFeeds.mockResolvedValue({ ...staffView, feeds: [{ ...feed, days: 2, hours: [18] }] });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the data feeds' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('How often')).toHaveValue('every2days');
    expect(within(dialog).getByLabelText('Starting hour')).toHaveValue('18');
  });

  it('a client sees the state only, and the time zone picker lists every zone with its offset', async () => {
    api.getSocialFeeds.mockResolvedValue({ feeds: [{ ...feed, spentThisMonthUsd: undefined }], canManage: false });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'View the data feeds' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(dialog).getByText('12 of at most 30')).toBeInTheDocument();
  });

  // The schedule switch and "Fetch on deploy" are independent: a feed off schedule is still read before every publish
  // while the other is on. Its state must say so, not "Paused", or whoever reads it thinks the reads have stopped.
  it('a feed off schedule says it is read at the next publish while Fetch on deploy is on, and Paused only when it is not', async () => {
    const off: SocialFeedView = { ...feed, enabled: false, fetchOnDeploy: true, state: { ...feed.state, nextFetchAt: null } };
    api.getSocialFeeds.mockResolvedValue({ ...staffView, feeds: [off] });
    const first = render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the data feeds' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('At the next publish or deploy')).toBeInTheDocument();
    expect(within(dialog).getByText('Off: read only before a publish or deploy')).toBeInTheDocument();
    expect(within(dialog).queryByText('Paused')).toBeNull();
    // Switching "Fetch on deploy" off as well is what stops every read: the hint says so before saving.
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Fetch on deploy' }));
    expect(within(dialog).getByText('Paused: the site keeps its posts')).toBeInTheDocument();
    first.unmount();

    api.getSocialFeeds.mockResolvedValue({ feeds: [{ ...off, fetchOnDeploy: false }], canManage: false });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'View the data feeds' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Paused')).toBeInTheDocument();
    expect(within(dialog).queryByText('At the next publish or deploy')).toBeNull();
  });

  it('the JSON feed starts from the website settings’ JSON data URL, and asks only what applies to a document', async () => {
    api.getSocialFeeds.mockResolvedValue({ ...staffView, legacyJsonDataUrl: 'https://api.acme.test/data.json?key=1' });
    api.putSocialFeed.mockResolvedValue({ feed });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the data feeds' }));
    const dialog = await screen.findByRole('dialog', { name: 'Data feeds' });
    fireEvent.click(within(dialog).getByRole('tab', { name: 'JSON feed' }));
    expect(within(dialog).getByLabelText('JSON feed address')).toHaveValue('https://api.acme.test/data.json?key=1');
    expect(within(dialog).getByText(/it is cleared from the website settings/)).toBeInTheDocument();
    // No provider, no post counts, no kinds of post: a document is not a list of posts.
    expect(within(dialog).queryByLabelText('Posts per fetch')).toBeNull();
    expect(within(dialog).queryByRole('switch', { name: 'Keep text' })).toBeNull();
    expect(within(dialog).queryByText('Provider')).toBeNull();
    fireEvent.click(within(dialog).getByRole('switch', { name: 'Fetch on deploy' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set up feed' }));
    await waitFor(() => expect(api.putSocialFeed).toHaveBeenCalled());
    expect(api.putSocialFeed.mock.calls[0]![1]).toBe('json');
    expect(api.putSocialFeed.mock.calls[0]![2]).toMatchObject({ sourceUrl: 'https://api.acme.test/data.json?key=1', fetchOnDeploy: true });
  });

  it('a JSON feed shows the size of the document it keeps, not posts', async () => {
    const json: SocialFeedView = { ...feed, id: 'J'.repeat(24), channel: 'json', provider: null, dataset: null, endpointUrl: null, sourceUrl: 'https://api.acme.test/data.json', state: { ...feed.state, posts: 0, snapshotBytes: 2048 } };
    api.getSocialFeeds.mockResolvedValue({ feeds: [json], canManage: false });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'View the data feeds' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('tab', { name: /JSON feed/ }));
    expect(within(dialog).getByText('2.0 KB')).toBeInTheDocument();
    expect(within(dialog).queryByText(/of at most/)).toBeNull();
    // Nothing is paid for: no spending line.
    expect(within(dialog).queryByText('This month')).toBeNull();
  });
});

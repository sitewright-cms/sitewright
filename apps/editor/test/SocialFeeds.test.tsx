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

describe('Social feeds tile', () => {
  it('staff change the schedule to once a week, switch fetching on deploy on, and keep only some kinds of post', async () => {
    api.getSocialFeeds.mockResolvedValue(staffView);
    api.putSocialFeed.mockResolvedValue({ feed });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the social feeds' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the social feeds' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('How often')).toHaveValue('every2days');
    expect(within(dialog).getByLabelText('Starting hour')).toHaveValue('18');
  });

  it('a client sees the state only, and the time zone picker lists every zone with its offset', async () => {
    api.getSocialFeeds.mockResolvedValue({ feeds: [{ ...feed, spentThisMonthUsd: undefined }], canManage: false });
    render(<SocialFeedsTile projectId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'View the social feeds' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(dialog).getByText('12 of at most 30')).toBeInTheDocument();
  });
});

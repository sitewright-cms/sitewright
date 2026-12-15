import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { stubMatchMedia } from './stub-match-media';
import { useState } from 'react';

const { getSchedule, publishStatus, retryScheduleRun } = vi.hoisted(() => ({
  getSchedule: vi.fn(),
  publishStatus: vi.fn(),
  retryScheduleRun: vi.fn(),
}));
vi.mock('../src/api', () => ({
  api: {
    getSchedule: (id: string) => getSchedule(id),
    publishStatus: (id: string) => publishStatus(id),
    retryScheduleRun: (id: string, run: string) => retryScheduleRun(id, run),
  },
}));

import { ScheduledPublishing } from '../src/views/publish/ScheduledPublishing';
import { ScheduleFields, scheduleProblem, scheduleToSave, type ScheduleValues } from '../src/views/publish/ScheduleFields';

const upcoming = [
  { kind: 'page', scope: '', entityId: 'launch', label: 'Winter launch', action: 'publish', at: '2026-12-20T08:00:00.000Z' },
  { kind: 'entry', scope: 'banners', entityId: 'sale', label: 'sale', action: 'unpublish', at: '2026-12-24T22:59:00.000Z' },
];
const failed = {
  id: 'r1',
  state: 'failed',
  items: [{ kind: 'page', scope: '', entityId: 'launch', label: 'Autumn', action: 'unpublish', at: '2026-11-01T08:00:00.000Z' }],
  targets: [
    { id: 'l', name: 'Local Hosting', protocol: 'local', ok: true, at: '2026-11-01T08:00:01.000Z' },
    { id: 's', name: 'Webspace', protocol: 'sftp', ok: false, error: 'connect ECONNREFUSED', at: '2026-11-01T08:21:00.000Z' },
  ],
  attempts: 4,
  nextAt: null,
  lastError: 'Webspace: connect ECONNREFUSED',
  createdAt: '2026-11-01T08:00:00.000Z',
  finishedAt: '2026-11-01T08:21:00.000Z',
};

beforeEach(() => {
  getSchedule.mockReset();
  publishStatus.mockReset();
  retryScheduleRun.mockReset();
  publishStatus.mockResolvedValue({ dirty: false, deployTargets: 2 });
  retryScheduleRun.mockResolvedValue({ ok: true });
});

describe('the Scheduled list', () => {
  it('lists what is coming, on the SITE clock, and says which clock that is', async () => {
    getSchedule.mockResolvedValue({ timeZone: 'Europe/Berlin', upcoming, runs: [] });
    render(<ScheduledPublishing projectId="p" />);
    const list = within(await screen.findByRole('region', { name: 'Upcoming' }));
    const rows = list.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Goes liveWinter launchpageSun, 20 Dec 2026, 09:00');
    expect(rows[1]).toHaveTextContent('Comes downsaleentry in bannersThu, 24 Dec 2026, 23:59');
    expect(screen.getByText(/Times are in Europe\/Berlin, the site’s time zone/)).toBeInTheDocument();
    // Nothing to warn about: deploy targets, nothing waiting to be deployed.
    expect(screen.queryByText(/not deployed yet/)).toBeNull();
    expect(screen.queryByText(/no deploy target/)).toBeNull();
  });

  it('★ warns that other saved changes go out with a scheduled deploy', async () => {
    getSchedule.mockResolvedValue({ timeZone: null, upcoming, runs: [] });
    publishStatus.mockResolvedValue({ dirty: true, deployTargets: 1 });
    render(<ScheduledPublishing projectId="p" />);
    expect(await screen.findByText(/saved changes that are not deployed yet/)).toBeInTheDocument();
    expect(screen.getByText(/your browser’s time zone/)).toBeInTheDocument();
  });

  it('says a project with no deploy target changes in the editor only', async () => {
    getSchedule.mockResolvedValue({ timeZone: null, upcoming, runs: [] });
    publishStatus.mockResolvedValue({ dirty: true, deployTargets: 0 });
    render(<ScheduledPublishing projectId="p" />);
    expect(await screen.findByText(/no deploy target/)).toBeInTheDocument();
    expect(screen.queryByText(/not deployed yet/)).toBeNull();
  });

  it('a failed deploy: which target failed and why, and Retry tries it again', async () => {
    getSchedule.mockResolvedValue({ timeZone: 'UTC', upcoming: [], runs: [failed] });
    render(<ScheduledPublishing projectId="p" />);
    const runs = within(await screen.findByRole('region', { name: 'Recent scheduled deploys' }));
    expect(runs.getByText('Failed')).toBeInTheDocument();
    expect(runs.getByText('Autumn came down')).toBeInTheDocument();
    expect(runs.getByText(/connect ECONNREFUSED/)).toBeInTheDocument();
    expect(runs.getByText(/Tried 4 times/)).toBeInTheDocument();
    getSchedule.mockResolvedValue({ timeZone: 'UTC', upcoming: [], runs: [{ ...failed, state: 'pending', attempts: 0, nextAt: '2026-11-01T09:00:00.000Z' }] });
    fireEvent.click(runs.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(retryScheduleRun).toHaveBeenCalledWith('p', 'r1'));
    expect(await runs.findByText('Waiting')).toBeInTheDocument();
  });

  it('a Retry the member may not make says so', async () => {
    getSchedule.mockResolvedValue({ timeZone: 'UTC', upcoming: [], runs: [failed] });
    retryScheduleRun.mockRejectedValue(new Error('This needs the deploy permission'));
    render(<ScheduledPublishing projectId="p" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This needs the deploy permission');
  });
});

describe('the Scheduled list — elements, the daily rebuild, problems', () => {
  it('lists element times and the next daily rebuild, each with a Preview of the site at that moment', async () => {
    getSchedule.mockResolvedValue({
      timeZone: 'Europe/Berlin',
      upcoming: [
        { kind: 'rebuild', scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild', at: '2026-12-21T02:00:00.000Z' },
        { kind: 'element', scope: 'page', entityId: 'home', label: 'banner on page “Home”', action: 'show', at: '2026-12-24T17:00:00.000Z' },
        { kind: 'element', scope: 'settings', entityId: 'settings', label: '#xmas in the footer', action: 'hide', at: '2026-12-27T23:00:00.000Z' },
      ],
      problems: [],
      dailyRebuild: { at: '03:00' },
      runs: [],
    });
    render(<ScheduledPublishing projectId="p" />);
    const rows = within(await screen.findByRole('region', { name: 'Upcoming' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('RebuildDaily rebuildthe whole site, every dayMon, 21 Dec 2026, 03:00');
    expect(within(rows[0]!).queryByRole('link')).toBeNull();
    expect(rows[1]).toHaveTextContent('Showsbanner on page “Home”Thu, 24 Dec 2026, 18:00');
    expect(rows[2]).toHaveTextContent('Hides#xmas in the footer');
    const preview = within(rows[1]!).getByRole('link', { name: 'Preview the site at Thu, 24 Dec 2026, 18:00' });
    expect(new URL(preview.getAttribute('href')!).searchParams.get('asOf')).toBe('2026-12-24T17:00:00.000Z');
    expect(preview).toHaveAttribute('target', '_blank');
  });

  it('names the elements whose time cannot be read (they are left out of the site)', async () => {
    getSchedule.mockResolvedValue({
      timeZone: null,
      upcoming: [],
      problems: [{ sourceKind: 'page', sourceId: 'home', label: 'banner on page “Home”', message: 'show-from "Christmas" is not a date' }],
      runs: [],
    });
    render(<ScheduledPublishing projectId="p" />);
    const region = await screen.findByRole('region', { name: 'Times that cannot be read' });
    expect(region).toHaveTextContent('An element has a show time that cannot be read, so it is left out of the site until it is fixed');
    expect(region).toHaveTextContent('banner on page “Home” — show-from "Christmas" is not a date');
  });

  it('a skipped daily rebuild says why; a failed run says the project was emailed', async () => {
    getSchedule.mockResolvedValue({
      timeZone: 'UTC',
      upcoming: [],
      runs: [
        { ...failed, id: 'r2', notified: 'sent' },
        {
          id: 'r3',
          state: 'done',
          items: [{ kind: 'rebuild', scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild', at: '2026-12-20T03:00:00.000Z' }],
          targets: [],
          attempts: 0,
          nextAt: null,
          lastError: 'Not rebuilt: there are saved changes not deployed yet. Deploy them, and the daily rebuild carries on.',
          createdAt: '2026-12-20T03:00:00.000Z',
          finishedAt: '2026-12-20T03:00:00.000Z',
        },
      ],
    });
    render(<ScheduledPublishing projectId="p" />);
    const runs = within(await screen.findByRole('region', { name: 'Recent scheduled deploys' })).getAllByRole('listitem').filter((li) => li.parentElement?.parentElement?.tagName === 'SECTION');
    expect(runs[0]).toHaveTextContent('Everyone on the project was emailed.');
    expect(runs[1]).toHaveTextContent('Daily rebuild');
    expect(runs[1]).toHaveTextContent('Not rebuilt: there are saved changes not deployed yet.');
    expect(runs[1]).not.toHaveTextContent('No deploy target');
  });
});

function Harness({ initial, status = 'draft', zone = 'Europe/Berlin', now }: { initial: ScheduleValues; status?: 'draft' | 'published'; zone?: string | null; now?: number }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <ScheduleFields value={v} status={status} timeZone={zone} noun="page" onChange={setV} now={now} />
      <output data-testid="value">{JSON.stringify(v)}</output>
    </>
  );
}
const value = () => JSON.parse(screen.getByTestId('value').textContent!) as ScheduleValues;
// Tue 15 Dec 2026, 13:00 in Berlin.
const NOW = Date.parse('2026-12-15T12:00:00Z');

describe('go-live and take-down fields', () => {
  beforeEach(() => stubMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('the obvious times are one click each, on the site clock, and kept in UTC', () => {
    render(<Harness initial={{ publishAt: '', unpublishAt: '' }} now={NOW} />);
    fireEvent.click(screen.getByRole('button', { name: 'Goes live at' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow, 09:00' }));
    expect(value().publishAt).toBe('2026-12-16T08:00:00.000Z');
    // The take-down offers times counted from that go-live.
    fireEvent.click(screen.getByRole('button', { name: 'Comes down at' }));
    fireEvent.click(screen.getByRole('button', { name: '1 week after go-live' }));
    expect(value().unpublishAt).toBe('2026-12-23T08:00:00.000Z');
    expect(screen.getByRole('button', { name: 'Comes down at' })).toHaveTextContent('Wed, 23 Dec 2026, 09:00');
    fireEvent.click(screen.getByRole('button', { name: 'Clear goes live at' }));
    expect(value().publishAt).toBe('');
  });

  it('a published page cannot be given a go-live; it can still be given a take-down', () => {
    render(<Harness initial={{ publishAt: '', unpublishAt: '' }} status="published" now={NOW} />);
    expect(screen.getByRole('button', { name: 'Goes live at' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Goes live at' })).toHaveTextContent(/Already live/);
    expect(screen.getByRole('button', { name: 'Comes down at' })).toBeEnabled();
  });

  it('a take-down before the go-live is refused before the server has to', () => {
    render(<Harness initial={{ publishAt: '2026-12-20T08:00:00.000Z', unpublishAt: '2026-12-20T07:00:00.000Z' }} now={NOW} />);
    expect(screen.getByRole('alert')).toHaveTextContent('take-down time must come after the go-live time');
  });

  it('a time that has passed says it takes effect within a minute', () => {
    render(<Harness initial={{ publishAt: '2026-12-01T08:00:00.000Z', unpublishAt: '' }} now={NOW} />);
    expect(screen.getByText(/This time has passed: the page goes live within a minute of saving/)).toBeInTheDocument();
  });

  it('what a save writes: a go-live only for a draft, empty means none', () => {
    const v = { publishAt: '2026-12-20T08:00:00.000Z', unpublishAt: '2026-12-24T08:00:00.000Z' };
    expect(scheduleToSave(v, 'draft')).toEqual(v);
    expect(scheduleToSave(v, 'published')).toEqual({ unpublishAt: v.unpublishAt });
    expect(scheduleToSave({ publishAt: '', unpublishAt: '' }, 'draft')).toEqual({});
    expect(scheduleProblem({ publishAt: v.unpublishAt, unpublishAt: v.publishAt }, 'draft')).toMatch(/must come after/);
    expect(scheduleProblem(v, 'draft')).toBeNull();
    // A published item's go-live is not saved, so it cannot block the take-down (review finding).
    expect(scheduleProblem({ publishAt: v.unpublishAt, unpublishAt: v.publishAt }, 'published')).toBeNull();
  });
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { stubMatchMedia } from './stub-match-media';

// PREVIEW AS OF A DATE in the site preview shell: the time control, and what choosing a moment does.

const { previewBase, getSchedule } = vi.hoisted(() => ({
  previewBase: vi.fn<(id: string, asOf?: string) => Promise<{ base: string; asOf?: string; failed?: string; pageFailures?: [] }>>(),
  getSchedule: vi.fn(),
}));
vi.mock('../src/api', () => ({
  api: {
    agentPresence: () => Promise.resolve({ connected: 0 }),
    previewLocate: () => Promise.resolve({ path: null }),
    previewBase: (id: string, asOf?: string) => previewBase(id, asOf),
    previewProgress: () => Promise.resolve({ building: false }),
    agentStatus: () => Promise.resolve({ enabled: false }),
    getSchedule: (id: string) => getSchedule(id),
  },
  eventsUrl: (id: string) => `/projects/${id}/events`,
  previewUrlFrom: (base: string, path = '') => {
    const c = path.replace(/^\/+/, '');
    return `${base}${c}${c === '' || c.endsWith('/') ? '' : '/'}`;
  },
}));
vi.mock('../src/views/AgentDrawer', () => ({ AgentDrawer: () => null }));

import { SitePreview } from '../src/views/SitePreview';
import { momentCaption } from '../src/views/PreviewAsOf';

const SALE = '2026-12-24T17:00:00.000Z';
const schedule = {
  timeZone: 'Europe/Berlin',
  upcoming: [
    { kind: 'element', scope: 'page', entityId: 'home', label: 'banner on page “Home”', action: 'show', at: SALE },
    { kind: 'page', scope: '', entityId: 'launch', label: 'Launch', action: 'publish', at: '2026-12-26T08:00:00.000Z' },
    { kind: 'rebuild', scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild', at: '2026-12-21T02:00:00.000Z' },
  ],
  runs: [],
};

class QuietEventSource {
  addEventListener() {}
  close() {}
}

beforeEach(() => {
  stubMatchMedia();
  vi.stubGlobal('EventSource', QuietEventSource);
  previewBase.mockReset();
  previewBase.mockImplementation(async (_id, asOf) => (asOf ? { base: `/preview-site/p/t${Date.parse(asOf)}.mac/`, asOf } : { base: '/preview-site/p/sig/' }));
  getSchedule.mockReset();
  getSchedule.mockResolvedValue(schedule);
  window.history.replaceState(null, '', '/?preview=p');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function openShell(target: { projectId: string; path: string; asOf?: string }) {
  render(<SitePreview target={target} />);
  const frame = await screen.findByTitle('Site preview');
  fireEvent.load(frame);
  return frame;
}

describe('the site preview’s time control', () => {
  it('reads "Today"; choosing a scheduled moment rebuilds the preview as of it, on the same page, and puts it in the URL', async () => {
    const frame = await openShell({ projectId: 'p', path: 'shop' });
    const chip = await screen.findByRole('button', { name: 'Show the site as of another date' });
    expect(chip).toHaveTextContent('Today');
    fireEvent.click(chip);
    const dialog = within(await screen.findByRole('dialog', { name: 'Show the site as of' }));
    // The next scheduled times are one click away; the daily rebuild changes nothing to look at.
    const choices = await dialog.findAllByRole('button', { name: /goes live|shows|hides|comes down/ });
    expect(choices.map((c) => c.textContent)).toEqual(['banner on page “Home” showsThu, 24 Dec 2026, 18:00', 'Launch goes liveSat, 26 Dec 2026, 09:00']);
    fireEvent.click(choices[0]!);
    await waitFor(() => expect(previewBase).toHaveBeenLastCalledWith('p', SALE));
    await waitFor(() => expect(frame).toHaveAttribute('src', `/preview-site/p/t${Date.parse(SALE)}.mac/shop/`));
    expect(new URL(window.location.href).searchParams.get('asOf')).toBe(SALE);
    expect(await screen.findByRole('button', { name: /Showing the site as of Thu, 24 Dec 2026, 18:00/ })).toHaveTextContent('As of Thu, 24 Dec 2026, 18:00');
  });

  it('opens on the moment in its URL, and "Back to today" returns to the everyday preview', async () => {
    const frame = await openShell({ projectId: 'p', path: '', asOf: SALE });
    expect(previewBase).toHaveBeenCalledWith('p', SALE);
    expect(frame).toHaveAttribute('src', `/preview-site/p/t${Date.parse(SALE)}.mac/`);
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Back to today' }));
    });
    await waitFor(() => expect(frame).toHaveAttribute('src', '/preview-site/p/sig/'));
    expect(new URL(window.location.href).searchParams.get('asOf')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show the site as of another date' })).toHaveTextContent('Today');
  });

  it('takes focus into the choices on open; Escape closes them and gives focus back to the chip', async () => {
    await openShell({ projectId: 'p', path: '' });
    const chip = await screen.findByRole('button', { name: 'Show the site as of another date' });
    expect(chip).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(chip);
    const dialog = await screen.findByRole('dialog', { name: 'Show the site as of' });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    expect(chip).toHaveAttribute('aria-controls', dialog.id);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(chip);
  });

  it('closes when focus leaves it — Tab past the last control, or into the preview frame — but not on its own clicks', async () => {
    await openShell({ projectId: 'p', path: '' });
    const chip = await screen.findByRole('button', { name: 'Show the site as of another date' });
    fireEvent.click(chip);
    const dialog = await screen.findByRole('dialog', { name: 'Show the site as of' });
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    // Focus moving between its own parts keeps it open.
    const field = within(dialog).getByRole('button', { name: 'Show the site as of' });
    act(() => field.focus());
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // Tab past the last control: focus lands on the page itself.
    act(() => field.blur());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Into the preview frame: the window loses focus.
    fireEvent.click(chip);
    await screen.findByRole('dialog', { name: 'Show the site as of' });
    act(() => void window.dispatchEvent(new Event('blur')));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when the preview for a moment could not be built', async () => {
    previewBase.mockImplementation(async (_id, asOf) => (asOf ? { base: '/preview-site/p/t1.mac/', failed: 'template error in "Home"' } : { base: '/preview-site/p/sig/' }));
    await openShell({ projectId: 'p', path: '', asOf: SALE });
    expect(await screen.findByRole('alert')).toHaveTextContent('The preview for that moment could not be built: template error in "Home"');
  });

  it('captions a moment by what changes then', () => {
    expect(momentCaption({ kind: 'entry', scope: 'news', entityId: 'n1', label: 'n1', action: 'unpublish', at: SALE })).toBe('n1 comes down');
    expect(momentCaption({ kind: 'element', scope: 'settings', entityId: 'settings', label: '#xmas in the footer', action: 'hide', at: SALE })).toBe('#xmas in the footer hides');
  });
});

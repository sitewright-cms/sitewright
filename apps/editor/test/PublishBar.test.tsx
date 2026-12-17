import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';

const { publishStatus, publish, archiveUrl, listDeployTargets, listAgentConnections, getSchedule } = vi.hoisted(() => ({
  getSchedule: vi.fn<(id: string) => Promise<unknown>>(() => Promise.resolve({ timeZone: null, upcoming: [], runs: [] })),
  publishStatus: vi.fn(),
  publish: vi.fn(),
  archiveUrl: vi.fn<(id: string) => string>(() => '/projects/p/publish/archive'),
  listDeployTargets: vi.fn<(id: string) => Promise<{ items: unknown[] }>>(() => Promise.resolve({ items: [] })),
  listAgentConnections: vi.fn<(id: string) => Promise<{ items: unknown[] }>>(() => Promise.resolve({ items: [] })),
}));
vi.mock('../src/api', () => ({
  api: {
    publishStatus: (id: string) => publishStatus(id),
    publish: (id: string) => publish(id),
    archiveUrl: (id: string) => archiveUrl(id),
    listDeployTargets: (id: string) => listDeployTargets(id),
    listAgentConnections: (id: string) => listAgentConnections(id),
    // The preview dropdown reads the project's share links when it opens. Present here even though no
    // test opens the menu today: without it, the first test that does would die on `undefined(...)`
    // inside an effect, and the failure would point at the menu rather than at this mock.
    listPreviewShares: vi.fn(() => Promise.resolve({ defaultExpiryDays: 30, items: [] })),
    disconnectAgent: vi.fn(() => Promise.resolve()),
    // The Local Hosting deploy dialog reads the production URL to decide what else to link.
    getSettings: vi.fn(() => Promise.resolve({ item: { website: {} } })),
    getSchedule: (id: string) => getSchedule(id),
    retryScheduleRun: vi.fn(() => Promise.resolve({ ok: true })),
  },
  eventsUrl: (id: string) => `/projects/${id}/events`,
}));
// PublishBar renders the streaming DeployModal for remote deploys; stub it to a probe.
vi.mock('../src/views/publish/DeployModal', () => ({
  DeployModal: ({ target }: { target: { name: string } }) => <div data-testid="deploy-modal">{target.name}</div>,
}));

import { PublishBar, failedSinceLastSuccess } from '../src/views/PublishBar';
import { LONG_PRESS_MS } from '../src/lib/use-long-press';

const project = { id: 'p', name: 'Acme', slug: 'acme', role: 'owner' as const };
const release = { publishedAt: '2026-01-01T00:00:00.000Z', routes: 3, bytes: 100 };
const local = { id: 'lt', name: 'Local Hosting', protocol: 'local' as const };
const remote = { id: 'rt', name: 'Production', protocol: 'sftp' as const, host: 'host.example' };

beforeEach(() => {
  publishStatus.mockReset();
  publishStatus.mockResolvedValue({ release: null, url: '/sites/acme/', dirty: false, localHosting: false });
  publish.mockReset();
  listDeployTargets.mockReset();
  listDeployTargets.mockResolvedValue({ items: [] });
  listAgentConnections.mockReset();
  listAgentConnections.mockResolvedValue({ items: [] });
  getSchedule.mockReset();
  getSchedule.mockResolvedValue({ timeZone: null, upcoming: [], runs: [] });
  try {
    localStorage.clear();
  } catch {
    /* no-op */
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PublishBar — deploy split button', () => {
  it('with no targets, the Deploy button opens the config modal', async () => {
    const onOpenDeploy = vi.fn();
    render(<PublishBar project={project} onOpenDeploy={onOpenDeploy} />);
    const btn = await screen.findByRole('button', { name: 'Deploy' });
    btn.click();
    expect(onOpenDeploy).toHaveBeenCalled();
  });

  it('with targets, the primary defaults to Local Hosting and deploys it via publish', async () => {
    listDeployTargets.mockResolvedValue({ items: [remote, local] });
    publish.mockResolvedValue({ release, url: '/sites/acme/', dirty: false });
    render(<PublishBar project={project} />);
    // Accessible name keeps the target (aria-label/title), but the VISIBLE label is just "Deploy".
    const primary = await screen.findByRole('button', { name: 'Deploy to Local Hosting' });
    expect(primary).toHaveTextContent('Deploy');
    expect(primary.textContent).not.toContain('Local Hosting');
    primary.click();
    await waitFor(() => expect(publish).toHaveBeenCalledWith('p'));
  });

  it('★ a Local Hosting deploy ends on its live address, as a remote deploy ends on its production URL', async () => {
    // It used to end in a toast that counted pages and said nothing about WHERE.
    listDeployTargets.mockResolvedValue({ items: [local] });
    publishStatus.mockResolvedValue({ release: null, url: null, dirty: true, localHosting: true, previewToken: 'tok' });
    publish.mockResolvedValue({ release, url: 'https://acme.sites.example/', dirty: false });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Deploy to Local Hosting' })).click();

    const dialog = await screen.findByRole('dialog', { name: 'Deploy to Local Hosting' });
    expect(await within(dialog).findByText('Published to Local Hosting · 3 pages')).toBeInTheDocument();
    // The target's preview-token gate travels with the link, exactly as View live carries it.
    expect(within(dialog).getByRole('link', { name: /Open live site/ })).toHaveAttribute('href', 'https://acme.sites.example/?token=tok');
  });

  it('a failed Local Hosting deploy says why in the dialog', async () => {
    listDeployTargets.mockResolvedValue({ items: [local] });
    publish.mockRejectedValue(new Error('a build is already in progress for this project'));
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Deploy to Local Hosting' })).click();
    const dialog = await screen.findByRole('dialog', { name: 'Deploy to Local Hosting' });
    expect(await within(dialog).findByText('a build is already in progress for this project')).toBeInTheDocument();
  });

  it('closing the dialog mid-build does not bring it back when the build finishes', async () => {
    listDeployTargets.mockResolvedValue({ items: [local] });
    let finish: (v: unknown) => void = () => {};
    publish.mockReturnValue(new Promise((r) => (finish = r)));
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Deploy to Local Hosting' })).click();
    const dialog = await screen.findByRole('dialog', { name: 'Deploy to Local Hosting' });
    expect(within(dialog).getByText('Building and publishing…')).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Deploy to Local Hosting' })).toBeNull());

    await act(async () => finish({ release, url: '/sites/acme/', dirty: false }));
    // Presence guard: the publish really settled — the button is no longer busy…
    await waitFor(() => expect(screen.getByRole('button', { name: 'Deploy to Local Hosting' })).toBeEnabled());
    // …and nobody is shown a dialog they already dismissed.
    expect(screen.queryByRole('dialog', { name: 'Deploy to Local Hosting' })).toBeNull();
  });

  it('CLEARS the deploy dot once that target has received the content — the reported bug', async () => {
    // ★ The dot came from the project-wide `dirty`, which was derived from the LOCAL release record.
    // A project deployed only over SFTP has no local release at all, so it stayed green with "changes
    // to deploy" FOREVER — seconds after a successful upload. Confirmed on a real instance: right
    // after a 255-file SFTP deploy the API still reported status "unpublished", dirty true.
    const deployed = { ...remote, lastDeployedAt: '2026-01-02T00:00:00.000Z' };
    listDeployTargets.mockResolvedValue({ items: [deployed] });
    publishStatus.mockResolvedValue({
      release: null, // remote-only: there is no local release, and there never will be
      url: '',
      dirty: true, // the project-wide flag can be true for another target — the button must not believe it
      latestContentAt: '2026-01-01T00:00:00.000Z', // content is OLDER than the deploy
      localHosting: false,
    });
    render(<PublishBar project={project} />);
    const primary = await screen.findByRole('button', { name: 'Deploy to Production' });
    await waitFor(() => expect(primary.className).not.toContain('emerald'));
    expect(primary.querySelector('span[aria-hidden]')).toBeNull();
  });

  it('KEEPS the dot when the content is newer than that target\'s last deploy', async () => {
    const stale = { ...remote, lastDeployedAt: '2026-01-01T00:00:00.000Z' };
    listDeployTargets.mockResolvedValue({ items: [stale] });
    publishStatus.mockResolvedValue({
      release: null, url: '', dirty: false, // even with the project-wide flag CLEAR…
      latestContentAt: '2026-01-02T00:00:00.000Z', // …this target is behind
      localHosting: false,
    });
    render(<PublishBar project={project} />);
    const primary = await screen.findByRole('button', { name: 'Deploy to Production' });
    await waitFor(() => expect(primary.className).toContain('emerald'));
    expect(primary.querySelector('span[aria-hidden]')).not.toBeNull();
  });

  /**
   * ★ The two halves of the REPORTED bug. `targetStale()` compares `latestContentAt` against the
   * target's `lastDeployedAt` — and NEITHER was refreshed by the event that changes it:
   *   · a content save fires the SSE `content` event, which only set the project-wide `dirty`; that
   *     flag is consulted ONLY when there is no target, so with a target the dot never appeared;
   *   · a deploy moves `lastDeployedAt` server-side, but the client never re-fetched the targets, so
   *     the dot never cleared.
   */
  it('★ a content change AFTER load makes the target stale again', async () => {
    const deployed = { ...remote, lastDeployedAt: '2026-01-02T00:00:00.000Z' };
    listDeployTargets.mockResolvedValue({ items: [deployed] });
    // Clean at load: the deploy is NEWER than the content.
    publishStatus.mockResolvedValue({
      release: null, url: '', dirty: false,
      latestContentAt: '2026-01-01T00:00:00.000Z',
      localHosting: false,
    });
    const listeners: Array<(e: { data: string }) => void> = [];
    class CtrlEventSource {
      addEventListener(_t: string, cb: (e: { data: string }) => void) { listeners.push(cb); }
      close() {}
    }
    vi.stubGlobal('EventSource', CtrlEventSource);

    render(<PublishBar project={project} />);
    const primary = await screen.findByRole('button', { name: 'Deploy to Production' });
    await waitFor(() => expect(primary.className).not.toContain('emerald')); // clean to begin with

    // A save lands. The server now reports content NEWER than the deploy.
    publishStatus.mockResolvedValue({
      release: null, url: '', dirty: true,
      latestContentAt: '2026-01-03T00:00:00.000Z',
      localHosting: false,
    });
    act(() => listeners.forEach((cb) => cb({ data: JSON.stringify({ actor: 'user' }) })));

    await waitFor(() => expect(primary.className).toContain('emerald'));
    expect(primary.querySelector('span[aria-hidden]')).not.toBeNull();
  });

  it('★ deploying CLEARS the dot without a reload — the targets are re-read', async () => {
    const stale = { ...local, lastDeployedAt: '2026-01-01T00:00:00.000Z' };
    const fresh = { ...local, lastDeployedAt: '2026-01-03T00:00:00.000Z' };
    // First read: behind. Every read after the deploy: up to date.
    listDeployTargets.mockResolvedValueOnce({ items: [stale] }).mockResolvedValue({ items: [fresh] });
    publishStatus.mockResolvedValueOnce({
      release: null, url: '', dirty: true,
      latestContentAt: '2026-01-02T00:00:00.000Z',
      localHosting: false,
    }).mockResolvedValue({
      release, url: '/sites/acme/', dirty: false,
      latestContentAt: '2026-01-02T00:00:00.000Z',
      localHosting: true,
    });
    publish.mockResolvedValue({ release, url: '/sites/acme/', dirty: false });

    render(<PublishBar project={project} />);
    const primary = await screen.findByRole('button', { name: 'Deploy to Local Hosting' });
    await waitFor(() => expect(primary.className).toContain('emerald')); // behind at first

    primary.click();
    await waitFor(() => expect(publish).toHaveBeenCalledWith('p'));
    // The deploy moved lastDeployedAt past the content — the dot must go without a page reload.
    await waitFor(() => expect(primary.className).not.toContain('emerald'));
    expect(primary.querySelector('span[aria-hidden]')).toBeNull();
  });

  it('a target that has NEVER been deployed always has something to send', async () => {
    listDeployTargets.mockResolvedValue({ items: [remote] }); // no lastDeployedAt
    publishStatus.mockResolvedValue({ release: null, url: '', dirty: false, latestContentAt: '2026-01-01T00:00:00.000Z', localHosting: false });
    render(<PublishBar project={project} />);
    const primary = await screen.findByRole('button', { name: 'Deploy to Production' });
    await waitFor(() => expect(primary.className).toContain('emerald'));
  });

  it('the ▾ opens a dropdown listing every target plus Add + Download', async () => {
    listDeployTargets.mockResolvedValue({ items: [local, remote] });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Choose a deploy target' })).click();
    expect(await screen.findByRole('menuitem', { name: /Local Hosting/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Production/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Manage Deploy Targets/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Download/ })).toBeInTheDocument();
  });

  it('offers Download .zip with NOTHING configured — no target, no hosting, never published', async () => {
    // ★ The three preconditions this item must NOT have. It was gated on a release, which greyed it
    // out for exactly the project that has no other way to get its site out: never published, no
    // deploy target, no Local Hosting. The route renders the current content in that case.
    publishStatus.mockResolvedValue({ release: null, url: '', dirty: false, localHosting: false });
    listDeployTargets.mockResolvedValue({ items: [] });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Choose a deploy target' })).click();
    const download = await screen.findByRole('menuitem', { name: /Download/ });
    // A real link, not an aria-disabled span with a "publish first" tooltip.
    expect(download).toHaveAttribute('href', '/projects/p/publish/archive');
    expect(download).not.toHaveAttribute('aria-disabled');
    expect(download.tagName).toBe('A');
  });

  it('offers Download .zip with NO targets configured — the manual deployment path', async () => {
    // ★ THE BUG: the ▾ only rendered when targets.length > 0, so the menu holding "Download .zip"
    // could not be opened at all without a deploy target — and a zip download is what you reach for
    // precisely BECAUSE you have no target. The route agrees: with no retained build it builds a
    // fresh archive for exactly this case.
    publishStatus.mockResolvedValue({ release, url: '/sites/acme/', dirty: false, localHosting: false });
    listDeployTargets.mockResolvedValue({ items: [] });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Choose a deploy target' })).click();
    const download = await screen.findByRole('menuitem', { name: /Download/ });
    expect(download).toHaveAttribute('href', '/projects/p/publish/archive');
    // …and no empty "Deploy to…" heading above a list of nothing.
    expect(screen.queryByText('Deploy to…')).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Manage Deploy Targets/ })).toBeInTheDocument();
  });

  it('with no targets the primary button still opens the config modal', async () => {
    const onOpenDeploy = vi.fn();
    listDeployTargets.mockResolvedValue({ items: [] });
    render(<PublishBar project={project} onOpenDeploy={onOpenDeploy} />);
    (await screen.findByRole('button', { name: 'Deploy' })).click();
    expect(onOpenDeploy).toHaveBeenCalled(); // unchanged behaviour — only the ▾ beside it is new
  });

  it('Download .zip stays a live link WITH a target configured but nothing published', async () => {
    // The other half of the "never refuses" rule: having a deploy target must not re-introduce a
    // publish precondition. This case used to assert the opposite — aria-disabled with a
    // "publish the site first" tooltip — which was the behaviour being removed, not a regression.
    publishStatus.mockResolvedValue({ release: null, url: '', dirty: false, localHosting: false });
    listDeployTargets.mockResolvedValue({ items: [local] });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Choose a deploy target' })).click();
    const download = await screen.findByRole('menuitem', { name: /Download/ });
    expect(download).toHaveAttribute('href', '/projects/p/publish/archive');
    expect(download).not.toHaveAttribute('aria-disabled');
  });

  it('deploying a remote target from the dropdown opens the streaming deploy modal', async () => {
    listDeployTargets.mockResolvedValue({ items: [local, remote] });
    render(<PublishBar project={project} />);
    (await screen.findByRole('button', { name: 'Choose a deploy target' })).click();
    (await screen.findByRole('menuitem', { name: /Production/ })).click();
    expect(await screen.findByTestId('deploy-modal')).toHaveTextContent('Production');
    expect(publish).not.toHaveBeenCalled(); // remote → no local publish
  });

  it('the last-used target (localStorage) becomes the primary action', async () => {
    localStorage.setItem('sw:lastDeployTarget:p', 'rt'); // last deployed Production
    listDeployTargets.mockResolvedValue({ items: [local, remote] });
    render(<PublishBar project={project} />);
    expect(await screen.findByRole('button', { name: 'Deploy to Production' })).toBeInTheDocument();
  });

  it('shows a View-live link only when local hosting is configured + published + clean', async () => {
    publishStatus.mockResolvedValue({ release, url: '/sites/acme/', dirty: false, localHosting: true });
    listDeployTargets.mockResolvedValue({ items: [local] });
    render(<PublishBar project={project} />);
    // It lives in the deploy dropdown now, not in the bar — same family as the rest of that menu, and
    // it stops being a control that comes and goes as you edit.
    fireEvent.click(screen.getByRole('button', { name: 'Choose a deploy target' }));
    const view = await screen.findByRole('menuitem', { name: 'View the live site' });
    expect(view).toHaveAttribute('href', '/sites/acme/');
  });

  it('View-live follows the build here, not another target that still waits', async () => {
    const at = { ...release, publishedAt: '2026-01-02T00:00:00.000Z' };
    listDeployTargets.mockResolvedValue({ items: [local, remote] });
    publishStatus.mockResolvedValue({ release: at, url: '/sites/acme/', dirty: true, latestContentAt: '2026-01-01T00:00:00.000Z', localHosting: true });
    const { unmount } = render(<PublishBar project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a deploy target' }));
    expect(await screen.findByRole('menuitem', { name: 'View the live site' })).toBeInTheDocument();
    unmount();

    publishStatus.mockResolvedValue({ release: at, url: '/sites/acme/', dirty: true, latestContentAt: '2026-01-03T00:00:00.000Z', localHosting: true });
    render(<PublishBar project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a deploy target' }));
    await screen.findByRole('menuitem', { name: /Production/ });
    await waitFor(() => expect(publishStatus).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('menuitem', { name: 'View the live site' })).toBeNull();
  });

  it('hides View-live when there is no local hosting target', async () => {
    publishStatus.mockResolvedValue({ release, url: '/sites/acme/', dirty: false, localHosting: false });
    listDeployTargets.mockResolvedValue({ items: [remote] });
    render(<PublishBar project={project} />);
    await screen.findByRole('button', { name: 'Deploy to Production' });
    fireEvent.click(screen.getByRole('button', { name: 'Choose a deploy target' }));
    expect(screen.queryByRole('menuitem', { name: 'View the live site' })).toBeNull();
  });
});

describe('PublishBar — scheduled publishing', () => {
  const run = (state: string, extra: Record<string, unknown> = {}) => ({
    id: `run-${state}`, state, items: [{ kind: 'page', scope: '', entityId: 'launch', label: 'Launch', action: 'publish', at: '2026-12-20T08:00:00.000Z' }],
    targets: [], attempts: 1, nextAt: null, lastError: null, createdAt: '2026-12-20T08:00:00.000Z', finishedAt: null, ...extra,
  });

  it('the menu offers Scheduled, with how many moments are coming — or how many deploys FAILED', async () => {
    getSchedule.mockResolvedValue({ timeZone: null, upcoming: [{}, {}], runs: [] });
    const { unmount } = render(<PublishBar project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a deploy target' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Scheduled/ })).toHaveTextContent('Scheduled2'));
    unmount();

    getSchedule.mockResolvedValue({ timeZone: null, upcoming: [{}], runs: [run('failed')] });
    render(<PublishBar project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a deploy target' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Scheduled/ })).toHaveTextContent('1 failed'));
  });

  it('★ while a scheduled deploy runs, the targets are re-read — and once more when it ends, which clears the dot', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const intervals = vi.spyOn(globalThis, 'setInterval');
    getSchedule.mockResolvedValue({ timeZone: null, upcoming: [], runs: [run('running')] });
    render(<PublishBar project={project} />);
    await waitFor(() => expect(listDeployTargets).toHaveBeenCalledTimes(1));
    // The re-read is armed by an effect once the running schedule has rendered, which nothing on screen
    // shows: wait for the poll itself, or the clock moves on before there is anything to fire.
    await waitFor(() => expect(intervals).toHaveBeenCalledWith(expect.any(Function), 10_000));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(listDeployTargets).toHaveBeenCalledTimes(2);
    getSchedule.mockResolvedValue({ timeZone: null, upcoming: [], runs: [run('done')] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    // The poll that saw it end, plus the read for the end itself (an effect of that render, so waited for);
    // then no more polling.
    await waitFor(() => expect(listDeployTargets.mock.calls.length).toBeGreaterThanOrEqual(4));
    const settled = listDeployTargets.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(listDeployTargets).toHaveBeenCalledTimes(settled);
    intervals.mockRestore();
  });

  it('counts only the failures since the last scheduled deploy that went through', () => {
    expect(failedSinceLastSuccess([run('failed'), run('done'), run('failed'), run('failed')])).toBe(1);
    expect(failedSinceLastSuccess([run('done'), run('failed')])).toBe(0);
    expect(failedSinceLastSuccess([run('pending'), run('failed'), run('failed')])).toBe(2);
  });

  it('a schedule the member cannot read (or a failed read) leaves the menu working', async () => {
    getSchedule.mockRejectedValue(new Error('403'));
    render(<PublishBar project={project} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a deploy target' }));
    expect(await screen.findByRole('menuitem', { name: /Scheduled/ })).toHaveTextContent(/^Scheduled$/);
  });
});

describe('PublishBar — agent presence', () => {
  it('nudges "Connect an agent" when none is connected', async () => {
    render(<PublishBar project={project} />);
    expect(await screen.findByText('Connect an agent')).toBeInTheDocument();
  });

  it('shows the WORKING indicator on an agent-sourced change', async () => {
    const listeners: Array<(e: { data: string }) => void> = [];
    class CtrlEventSource {
      addEventListener(_t: string, cb: (e: { data: string }) => void) {
        listeners.push(cb);
      }
      close() {}
    }
    vi.stubGlobal('EventSource', CtrlEventSource);
    render(<PublishBar project={project} />);
    await screen.findByText('Connect an agent');
    act(() => listeners.forEach((cb) => cb({ data: JSON.stringify({ actor: 'agent' }) })));
    expect(await screen.findByText('Agent working…')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('shows the IDLE indicator when a connection exists but no agent is editing', async () => {
    listAgentConnections.mockResolvedValue({
      items: [{ id: 'oauth:u1', kind: 'oauth', name: 'ChatGPT', role: 'owner', capabilities: ['content:read'], connectedAt: '2026-06-09T00:00:00.000Z', expiresAt: null, lastUsedAt: null }],
    });
    render(<PublishBar project={project} />);
    expect(await screen.findByText('Agent connected')).toBeInTheDocument();
  });

  it('opens the AI agent details modal when the indicator is clicked', async () => {
    render(<PublishBar project={project} />);
    (await screen.findByText('Connect an agent')).click();
    expect(await screen.findByRole('heading', { name: 'AI agent details' })).toBeInTheDocument();
  });
});

/**
 * COMPACT (a phone-sized header). Found by the mobile E2E overflow guard, not by reading the code: at
 * 412px this bar measured 447px — wider than the whole screen on its own. That is not just ugly.
 * Mobile Chrome WIDENS THE LAYOUT VIEWPORT to fit overflowing content, and `position: fixed` is
 * relative to that viewport — so the bottom rail tabs were laid out at y=1136 on a 915px-tall device
 * and no tap could reach them. An overflowing header broke controls nowhere near it.
 */
describe('PublishBar in a compact header', () => {
  const both = { ...project };

  it('keeps BOTH primary actions, as icons, and drops the labels', async () => {
    listDeployTargets.mockResolvedValue({ items: [local] });
    render(<PublishBar project={both} compact />);
    // Still reachable — and still named, so nothing is lost to a screen reader.
    expect(await screen.findByRole('button', { name: 'Preview the live site' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^Deploy/ })).toBeInTheDocument();
    // …but the visible text labels are what cost the width.
    expect(screen.queryByText('Preview')).not.toBeInTheDocument();
    expect(screen.queryByText('Deploy')).not.toBeInTheDocument();
  });

  it('drops the split-button carets — those open CONFIGURATION, not the action', async () => {
    listDeployTargets.mockResolvedValue({ items: [local, remote] });
    render(<PublishBar project={both} compact />);
    await screen.findByRole('button', { name: 'Preview the live site' });
    // Share links, choosing a target and Download .zip all remain reachable from the gear menu's
    // Publish & Deploy Options.
    expect(screen.queryByRole('button', { name: 'Preview options' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose a deploy target' })).not.toBeInTheDocument();
  });

  it('drops the "Connect an agent" nudge, but NOT a live agent indicator', async () => {
    // Nothing connected → the pill is pure suggestion, and suggestion is what a 412px row cannot afford.
    const { unmount } = render(<PublishBar project={both} compact />);
    await screen.findByRole('button', { name: 'Preview the live site' });
    expect(screen.queryByRole('button', { name: /Connect an agent/i })).not.toBeInTheDocument();
    unmount();

    // Connected → it is live status, and it stays.
    listAgentConnections.mockResolvedValue({ items: [{ id: 'a1', name: 'agent' }] });
    render(<PublishBar project={both} compact />);
    expect(await screen.findByRole('button', { name: /Agent connected/i })).toBeInTheDocument();
    // …as its dot alone. The labelled pill never shrinks, and at 320–390px it painted over the
    // project switcher; the words stay for screen readers.
    expect(screen.getByText('Agent connected')).toHaveClass('sr-only');
  });

  it('★ LONG-PRESS opens what the dropped caret used to open', async () => {
    // Dropping a control is only acceptable if what it opened is still reachable. The caret bought
    // ~88px of a 412px header; the gesture gives its menu back on the button it was attached to.
    vi.useFakeTimers();
    try {
      listDeployTargets.mockResolvedValue({ items: [local] });
      render(<PublishBar project={both} compact />);
      await act(async () => {});
      const deploy = screen.getByRole('button', { name: /^Deploy/ });
      fireEvent.touchStart(deploy, { touches: [{ clientX: 10, clientY: 10 }] });
      act(() => {
        vi.advanceTimersByTime(LONG_PRESS_MS);
      });
      expect(screen.getByRole('menu')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps every one of them at full size on desktop', async () => {
    listDeployTargets.mockResolvedValue({ items: [local] });
    render(<PublishBar project={both} />);
    expect(await screen.findByRole('button', { name: 'Preview options' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Choose a deploy target' })).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
  });
});

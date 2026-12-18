// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StrictMode } from 'react';
import { render, waitFor, act } from '@testing-library/react';

// jsdom has no WebGL and no canvas 2d context, so mock the shader engine (shaderRenderer non-null) and
// stub the canvas 2d context + rAF, so the render-loop effect runs past its `if (!ctx) return` guard and
// we can assert its lifecycle (class toggle, observer/listener/RAF cleanup, StrictMode no-leak).
vi.mock('../src/lib/shader-engine', () => ({
  shaderRenderer: () => ({ canvas: document.createElement('canvas'), draw: () => true }),
  paletteFromSlots: () => ({ c1: [0, 0, 0], c2: [0, 0, 0], c3: [0, 0, 0] }),
  editorIsDark: () => false,
}));

import { api } from '../src/api';
import { PlatformBackground, PLATFORM_BG_EVENT, REDUCED_MOTION_QUERY, TOUCH_DEVICE_QUERY } from '../src/views/PlatformBackground';

/** A controllable `matchMedia`: each query answers `matches` and reports a flip to its listeners. */
function stubMedia(initial: Record<string, boolean>) {
  const start = new Map(Object.entries(initial));
  const lists = new Map<string, { matches: boolean; listeners: Set<(e: MediaQueryListEvent) => void> }>();
  const state = (q: string) => {
    if (!lists.has(q)) lists.set(q, { matches: start.get(q) ?? false, listeners: new Set() });
    return lists.get(q)!;
  };
  vi.stubGlobal('matchMedia', (q: string) => {
    const s = state(q);
    return {
      media: q,
      get matches() {
        return s.matches;
      },
      addEventListener: (type: string, l: (e: MediaQueryListEvent) => void) => {
        expect(type).toBe('change');
        s.listeners.add(l);
      },
      removeEventListener: (type: string, l: (e: MediaQueryListEvent) => void) => {
        expect(type).toBe('change');
        s.listeners.delete(l);
      },
    } as unknown as MediaQueryList;
  });
  return {
    flip: (q: string, matches: boolean) => {
      const s = state(q);
      s.matches = matches;
      act(() => s.listeners.forEach((l) => l({ matches, media: q } as MediaQueryListEvent)));
    },
    listening: (q: string) => state(q).listeners.size,
  };
}

const CONFIG = { preset: 'mesh-gradient', angle: 0, colors: ['primary', 'secondary', 'auto'] as [string, string, string] };
const hasClass = () => document.documentElement.classList.contains('sw-platform-bg');
const canvas = () => document.querySelector('canvas.sw-platform-canvas');

let rafCancel: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // A fake 2d context so the render-loop effect proceeds past `getContext('2d')`.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  rafCancel = vi.fn();
  vi.stubGlobal('cancelAnimationFrame', rafCancel);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('sw-platform-bg');
});

describe('PlatformBackground', () => {
  it('renders the canvas + adds the sw-platform-bg class once the config loads', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    render(<PlatformBackground />);
    // The class toggles in a post-commit effect, so wait on the class itself (the assertion target) —
    // once it's on, the config-driven canvas has necessarily committed too. Waiting on the canvas alone
    // races the effect and flakes under load.
    await waitFor(() => expect(hasClass()).toBe(true));
    expect(canvas()).not.toBeNull();
  });

  it('is inert (no canvas, no class) when no platform background is configured', async () => {
    const spy = vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: null });
    render(<PlatformBackground />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(canvas()).toBeNull();
    expect(hasClass()).toBe(false);
  });

  it('removes the class + canvas when an admin clears it (refetch on the change event)', async () => {
    const spy = vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    render(<PlatformBackground />);
    await waitFor(() => expect(hasClass()).toBe(true));
    // now the admin clears it → next fetch returns null
    spy.mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: null });
    act(() => window.dispatchEvent(new Event(PLATFORM_BG_EVENT)));
    await waitFor(() => expect(hasClass()).toBe(false));
    expect(canvas()).toBeNull();
  });

  it('cleans up on unmount (removes the class + the visibilitychange listener, cancels the RAF)', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<PlatformBackground />);
    await waitFor(() => expect(hasClass()).toBe(true));
    expect(add.mock.calls.filter((c) => c[0] === 'visibilitychange').length).toBeGreaterThan(0);
    unmount();
    expect(hasClass()).toBe(false);
    expect(remove.mock.calls.filter((c) => c[0] === 'visibilitychange').length).toBeGreaterThan(0);
    expect(rafCancel).toHaveBeenCalled();
  });

  it('animates on a GPU, but holds one still frame when the browser draws in software', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);

    // Presence guard: the same setup on a GPU does start the loop.
    const gpu = render(<PlatformBackground />);
    await waitFor(() => expect(raf).toHaveBeenCalled());
    gpu.unmount();

    raf.mockClear();
    drawImage.mockClear();
    document.documentElement.dataset.render = 'software';
    try {
      render(<PlatformBackground />);
      await waitFor(() => expect(drawImage).toHaveBeenCalled()); // the one frame is painted…
      expect(raf).not.toHaveBeenCalled(); // …and no animation loop runs
    } finally {
      delete document.documentElement.dataset.render;
    }
  });

  it('★ holds one still frame on a phone or tablet: a full-screen shader under frosted glass is too slow there', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    stubMedia({ [TOUCH_DEVICE_QUERY]: true });
    render(<PlatformBackground />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled()); // the background still shows…
    expect(hasClass()).toBe(true);
    expect(raf).not.toHaveBeenCalled(); // …as a picture, not an animation
  });

  it('holds still under reduced motion too', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    stubMedia({ [REDUCED_MOTION_QUERY]: true });
    render(<PlatformBackground />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled());
    expect(raf).not.toHaveBeenCalled();
  });

  it('follows the media queries while open: a device that starts reporting a hovering pointer animates, and stops when that goes', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    const media = stubMedia({ [TOUCH_DEVICE_QUERY]: true });
    const { unmount } = render(<PlatformBackground />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled());
    expect(raf).not.toHaveBeenCalled();

    media.flip(TOUCH_DEVICE_QUERY, false); // a pointer that hovers now drives it
    expect(raf).toHaveBeenCalledTimes(1);
    media.flip(TOUCH_DEVICE_QUERY, true);
    expect(rafCancel).toHaveBeenCalled();
    // Reduced motion switched on while it runs stops it as well.
    media.flip(TOUCH_DEVICE_QUERY, false);
    rafCancel.mockClear();
    media.flip(REDUCED_MOTION_QUERY, true);
    expect(rafCancel).toHaveBeenCalled();

    unmount();
    expect(media.listening(TOUCH_DEVICE_QUERY)).toBe(0); // no listener outlives the background
    expect(media.listening(REDUCED_MOTION_QUERY)).toBe(0);
  });

  it('a phone that stops matching while reduced motion is still on stays still', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    const media = stubMedia({ [TOUCH_DEVICE_QUERY]: true, [REDUCED_MOTION_QUERY]: true });
    render(<PlatformBackground />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled());
    media.flip(TOUCH_DEVICE_QUERY, false);
    expect(raf).not.toHaveBeenCalled();
  });

  it('allowed to move while the tab is hidden, it waits for the tab to show before it starts', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const raf = vi.fn(() => 1);
    vi.stubGlobal('requestAnimationFrame', raf);
    const media = stubMedia({ [TOUCH_DEVICE_QUERY]: true });
    render(<PlatformBackground />);
    await waitFor(() => expect(drawImage).toHaveBeenCalled());
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    media.flip(TOUCH_DEVICE_QUERY, false);
    expect(raf).not.toHaveBeenCalled(); // no loop for a tab nobody sees
    hidden.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('StrictMode double-invoke leaves exactly one active visibilitychange listener (no leak)', async () => {
    vi.spyOn(api, 'loginConfig').mockResolvedValue({ oidcProviders: [], branding: {} as never, platformBackground: CONFIG });
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    render(
      <StrictMode>
        <PlatformBackground />
      </StrictMode>,
    );
    await waitFor(() => expect(hasClass()).toBe(true));
    const added = add.mock.calls.filter((c) => c[0] === 'visibilitychange').length;
    const removed = remove.mock.calls.filter((c) => c[0] === 'visibilitychange').length;
    // StrictMode mounts→cleans up→remounts in dev; the net must be one active listener, proving the
    // first invocation's cleanup ran (no duplicate observers/listeners leak).
    expect(added - removed).toBe(1);
  });
});

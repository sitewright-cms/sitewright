import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  openLiveStream,
  retryPause,
  LIVE_STREAM_RETRY_MS,
  LIVE_STREAM_PATIENT_AFTER,
  LIVE_STREAM_PATIENT_MS,
  LIVE_STREAM_JITTER,
} from '../src/lib/live-stream';

/** An EventSource the test drives: the browser's states, and its two kinds of failure. */
class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners: Array<(e: { data: string }) => void> = [];
  constructor(
    readonly url: string,
    readonly init: { withCredentials?: boolean },
  ) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, cb: (e: { data: string }) => void): void {
    if (type === 'content') this.listeners.push(cb);
  }
  close(): void {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
  open(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  emit(data: string): void {
    for (const cb of this.listeners) cb({ data });
  }
  /** The stream ended or dropped: the browser reconnects by itself. */
  drop(): void {
    this.readyState = FakeEventSource.CONNECTING;
    this.onerror?.();
  }
  /** A reconnect answered by something that is not the stream (a proxy's 502): the browser gives up. */
  giveUp(): void {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
}

const latest = (): FakeEventSource => FakeEventSource.instances.at(-1)!;

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeEventSource);
  // The middle of the jitter range: every pause is exactly its tier.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openLiveStream', () => {
  it('opens the stream with credentials and forwards open, error and content', () => {
    const seen: string[] = [];
    openLiveStream('/projects/p1/events', {
      open: (reopened) => seen.push(reopened ? 'reopen' : 'open'),
      error: () => seen.push('error'),
      content: (e) => seen.push(`content:${e.data as string}`),
    });
    const es = latest();
    expect(es.url).toBe('/projects/p1/events');
    expect(es.init).toEqual({ withCredentials: true });
    es.open();
    es.emit('{"kind":"page"}');
    es.drop();
    expect(seen).toEqual(['open', 'content:{"kind":"page"}', 'error']);
    es.open(); // the browser reconnected by itself
    expect(seen.at(-1)).toBe('reopen');
    es.giveUp();
    vi.advanceTimersByTime(retryPause(0));
    latest().open(); // a replacement source opening is a reopen too
    expect(seen.at(-1)).toBe('reopen');
  });

  it('leaves a dropped stream to the browser, which reconnects by itself', () => {
    openLiveStream('/e', { content: () => {} });
    latest().drop();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('★ reopens a stream the browser gave up on (a 502 while the server restarts), backing off until one opens', () => {
    const content = vi.fn();
    openLiveStream('/e', { content });
    const first = latest();
    first.giveUp();
    expect(first.closed).toBe(true);

    // Each failed attempt waits longer; the last pause repeats.
    const pauses = [...LIVE_STREAM_RETRY_MS, LIVE_STREAM_RETRY_MS.at(-1)!];
    for (const [i, pause] of pauses.entries()) {
      vi.advanceTimersByTime(pause - 1);
      expect(FakeEventSource.instances).toHaveLength(i + 1);
      vi.advanceTimersByTime(1);
      expect(FakeEventSource.instances).toHaveLength(i + 2);
      if (i < pauses.length - 1) latest().giveUp();
    }

    // The new stream works, and a later failure starts from the shortest pause again.
    const reopened = latest();
    reopened.open();
    reopened.emit('x');
    expect(content).toHaveBeenCalledTimes(1);
    reopened.giveUp();
    const count = FakeEventSource.instances.length;
    vi.advanceTimersByTime(LIVE_STREAM_RETRY_MS[0]!);
    expect(FakeEventSource.instances).toHaveLength(count + 1);
  });

  it('after many reopenings that never opened, tries only every few minutes (a signed-out or deleted-project tab)', () => {
    openLiveStream('/e', { content: () => {} });
    for (let i = 0; i < LIVE_STREAM_PATIENT_AFTER; i++) {
      latest().giveUp();
      vi.advanceTimersByTime(retryPause(i));
    }
    const count = FakeEventSource.instances.length;
    expect(count).toBe(LIVE_STREAM_PATIENT_AFTER + 1);
    latest().giveUp();
    vi.advanceTimersByTime(LIVE_STREAM_PATIENT_MS - 1);
    expect(FakeEventSource.instances).toHaveLength(count);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(count + 1);
  });

  it('spreads each pause by the jitter, so tabs a restart cut off do not all come back at once', () => {
    const tier = LIVE_STREAM_RETRY_MS[0]!;
    expect(retryPause(0, () => 0)).toBe(Math.round(tier * (1 - LIVE_STREAM_JITTER)));
    expect(retryPause(0, () => 1)).toBe(Math.round(tier * (1 + LIVE_STREAM_JITTER)));
    expect(retryPause(99, () => 0.5)).toBe(LIVE_STREAM_PATIENT_MS);
  });

  it('tries again when a REOPEN is refused at construction, but not when the first open is', () => {
    let refuse = false;
    class Refusing extends FakeEventSource {
      constructor(url: string, init: { withCredentials?: boolean }) {
        if (refuse) throw new Error('refused');
        super(url, init);
      }
    }
    vi.stubGlobal('EventSource', Refusing);
    openLiveStream('/e', { content: () => {} });
    latest().giveUp();
    refuse = true;
    vi.advanceTimersByTime(retryPause(0)); // this reopen is refused…
    refuse = false;
    vi.advanceTimersByTime(retryPause(1)); // …and tried again
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('reports nothing after close(), even if the source still fires', () => {
    const error = vi.fn();
    const stream = openLiveStream('/e', { content: () => {}, error });
    const es = latest();
    stream.close();
    es.onerror?.();
    expect(error).not.toHaveBeenCalled();
  });

  it('close() stops a pending reopen and closes the stream', () => {
    const stream = openLiveStream('/e', { content: () => {} });
    latest().giveUp();
    stream.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(1);

    const other = openLiveStream('/e', { content: () => {} });
    const es = latest();
    other.close();
    expect(es.closed).toBe(true);
    es.giveUp(); // an error after close() does nothing
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('degrades to a no-op when EventSource is missing or refuses to construct', () => {
    vi.stubGlobal('EventSource', undefined);
    expect(() => openLiveStream('/e', { content: () => {} }).close()).not.toThrow();
    vi.stubGlobal('EventSource', FakeEventSource);
    const unbuildable = () => {
      throw new Error('no URL');
    };
    expect(() => openLiveStream(unbuildable, { content: () => {} }).close()).not.toThrow();
    expect(FakeEventSource.instances).toHaveLength(0);
    vi.stubGlobal(
      'EventSource',
      class {
        constructor() {
          throw new Error('blocked by CSP');
        }
      },
    );
    expect(() => openLiveStream('/e', { content: () => {} }).close()).not.toThrow();
  });
});

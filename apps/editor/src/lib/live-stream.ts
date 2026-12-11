/**
 * The project's live change stream, kept open across a server restart.
 *
 * The browser's EventSource reconnects by itself when a stream ENDS or the connection DROPS, but it gives up for
 * good when a reconnect is answered by anything other than the stream: a reverse proxy's 502 while the server is
 * down, or the 503 a server sends while it is shutting down. It then sits CLOSED, and the tab silently stops
 * live-refreshing until it is reloaded. Here a stream in that state is opened again, after a growing pause, for as
 * long as the view wants it.
 */
export interface LiveStreamHandlers {
  /** One `content` event from the stream. */
  content: (event: MessageEvent) => void;
  /**
   * The stream is open. `reopened` is false the first time and true after a drop: a change made while the stream
   * was not open is never sent (it has no history), so a view re-reads what it shows then.
   */
  open?: (reopened: boolean) => void;
  /** The stream dropped; it is being reconnected either way. */
  error?: () => void;
}

export interface LiveStream {
  close(): void;
}

/** The pauses before reopening a stream the browser gave up on, by attempt; the last one repeats. */
export const LIVE_STREAM_RETRY_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
/**
 * After this many reopenings in a row that never opened, the cause is likely to last (the session ended, the
 * project is gone, the tab is over the per-project stream cap), so it is only tried every few minutes: a dead
 * tab must not keep asking twice a minute for ever. A long restart (a migration) is still picked up.
 */
export const LIVE_STREAM_PATIENT_AFTER = 10;
export const LIVE_STREAM_PATIENT_MS = 5 * 60_000;
/** Each pause is spread by up to this share either way, so tabs a restart cut off do not all return at once. */
export const LIVE_STREAM_JITTER = 0.2;

/** EventSource.CLOSED, as a literal: a stand-in without the static constant then behaves the same. */
const CLOSED = 2;

export function retryPause(attempt: number, random: () => number = Math.random): number {
  const base =
    attempt >= LIVE_STREAM_PATIENT_AFTER
      ? LIVE_STREAM_PATIENT_MS
      : LIVE_STREAM_RETRY_MS[Math.min(attempt, LIVE_STREAM_RETRY_MS.length - 1)]!;
  return Math.round(base * (1 - LIVE_STREAM_JITTER + 2 * LIVE_STREAM_JITTER * random()));
}

/** `url` may be a function, so that a failure to even build it degrades like a refused connection. */
export function openLiveStream(url: string | (() => string), handlers: LiveStreamHandlers): LiveStream {
  // No EventSource (SSR / unsupported) → degrade to a no-op; live-refresh is an enhancement.
  if (typeof EventSource === 'undefined') return { close: () => {} };
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let closed = false;
  let opened = false;

  const reopenLater = (): void => {
    retry = setTimeout(connect, retryPause(attempt));
    attempt += 1;
  };

  function connect(): void {
    retry = undefined;
    if (closed) return;
    let next: EventSource;
    try {
      next = new EventSource(typeof url === 'function' ? url() : url, { withCredentials: true });
    } catch {
      // Refused at once (CSP / bad URL) → no live-refresh, the view still works. A refusal on a REOPEN is
      // not that, so it is tried again.
      if (attempt > 0) reopenLater();
      return;
    }
    source = next;
    next.addEventListener('content', (e) => handlers.content(e as MessageEvent));
    next.onopen = () => {
      attempt = 0;
      const reopened = opened;
      opened = true;
      handlers.open?.(reopened);
    };
    next.onerror = () => {
      if (closed) return;
      handlers.error?.();
      // CONNECTING means the browser is retrying by itself; only a CLOSED source needs a new one.
      if (next.readyState !== CLOSED) return;
      next.close();
      if (source === next) source = null;
      reopenLater();
    };
  }

  connect();
  return {
    close() {
      closed = true;
      if (retry) clearTimeout(retry);
      source?.close();
      source = null;
    },
  };
}

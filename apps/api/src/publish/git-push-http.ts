import nodeHttp from 'node:http';
import nodeHttps from 'node:https';
import { once } from 'node:events';
import http from 'isomorphic-git/http/node';
import type { GitHttpRequest, GitHttpResponse, HttpClient } from 'isomorphic-git';

/** What one HTTPS push's traffic reports, in order: the ref advertisement, the pack going out, the pack sent. */
export interface PushHttpHooks {
  /** The ref advertisement came back (200). isomorphic-git now lists and packs the objects it will send. */
  onAdvertised: () => void;
  /**
   * `sent` of the pack's `total` bytes have been handed to the connection. Handed over, not delivered: the system's
   * send buffer takes the first few MB at once, so a small push is "sent" in milliseconds.
   */
  onSent: (sent: number, total: number) => void;
  /**
   * The whole pack is out: written to the connection, though on a slow link the last few MB may still be in the
   * system's send buffer (as `onSent` counts bytes handed over, not acknowledged). The remote then unpacks it and
   * checks the update before it answers.
   */
  onUploaded: () => void;
  /** Aborts whichever request is in flight. */
  signal: AbortSignal;
}

/** The size of each write. Small enough for a smooth bar, large enough that counting costs nothing. */
const CHUNK_BYTES = 64 * 1024;

/**
 * isomorphic-git's Node HTTP client, with the push's request body sent by hand so its progress can be reported.
 *
 * ★ The stock client reports no upload progress (its `onProgress` is "reserved for future use"): it collects the pack
 * into one buffer and sends it whole. Handing it a streamed body instead does not help, because it copies an iterator
 * into a stream without waiting for it to drain, so a byte counter on the iterator reads 100% at once. Here the pack
 * goes out in chunks, each written only once the previous one has drained, and is counted as it goes. Every other
 * request (the ref advertisement) still goes through the stock client.
 */
export function pushHttpClient(hooks: PushHttpHooks): HttpClient {
  return {
    async request(req: GitHttpRequest): Promise<GitHttpResponse> {
      // At run time a push's body is an ARRAY of buffers (the request line and the pack), whatever the type says.
      const parts: unknown = req.body;
      if (req.method !== 'POST' || !Array.isArray(parts)) {
        const res = await untilAnswered(hooks.signal, (signal) => http.request({ ...req, signal }));
        // Not on the 401 that asks for credentials first: the advertisement comes with the retry.
        if (res.statusCode === 200) hooks.onAdvertised();
        return res;
      }
      return postCounted(req, parts as Uint8Array[], hooks);
    },
  };
}

/**
 * Runs a stock-client request with a signal that reaches it only until it is answered. ★ Aborting a request that has
 * already been answered (a 401 whose body nobody reads, say) makes its stream emit an AbortError that no one listens
 * for: an uncaught exception, which takes the whole API process down. Giving up on a push aborts the shared signal, so
 * every request it reaches must still be waiting.
 */
async function untilAnswered<T>(shared: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const own = new AbortController();
  const forward = (): void => own.abort();
  if (shared.aborted) own.abort();
  else shared.addEventListener('abort', forward, { once: true });
  try {
    return await run(own.signal);
  } finally {
    shared.removeEventListener('abort', forward);
  }
}

/** Node's response headers as isomorphic-git expects them: one string per name. */
function flatHeaders(headers: nodeHttp.IncomingHttpHeaders): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter((entry): entry is [string, string | string[]] => entry[1] !== undefined)
      .map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value]),
  );
}

function postCounted(req: GitHttpRequest, parts: Uint8Array[], hooks: PushHttpHooks): Promise<GitHttpResponse> {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const url = new URL(req.url);
  const send = url.protocol === 'https:' ? nodeHttps.request : nodeHttp.request;
  return new Promise((resolve, reject) => {
    const outgoing = send(
      url,
      // A Content-Length, as the stock client sends: some hosts refuse a chunked git POST. ★ Its own connection
      // (`agent: false`) and no `signal` option: with both, a push aborted after its answer destroyed a keep-alive
      // socket already back in the pool, whose AbortError nobody listened for (an uncaught exception, found by the
      // test of a refused push). It is aborted by hand below, and only while the request is still open.
      { method: 'POST', headers: { ...req.headers, 'content-length': String(total) }, agent: false },
      (res) =>
        resolve({
          url: req.url,
          method: 'POST',
          statusCode: res.statusCode ?? 0,
          statusMessage: res.statusMessage ?? '',
          headers: flatHeaders(res.headers),
          body: res[Symbol.asyncIterator]() as AsyncIterableIterator<Uint8Array>,
        }),
    );
    outgoing.on('error', reject);
    const stop = (): void => {
      if (!outgoing.destroyed) outgoing.destroy(new Error('git push aborted'));
    };
    if (hooks.signal.aborted) stop();
    else hooks.signal.addEventListener('abort', stop, { once: true });
    outgoing.on('close', () => hooks.signal.removeEventListener('abort', stop));
    void (async () => {
      let sent = 0;
      hooks.onSent(0, total);
      for (const part of parts) {
        for (let at = 0; at < part.byteLength; at += CHUNK_BYTES) {
          if (hooks.signal.aborted || outgoing.destroyed) return;
          const chunk = part.subarray(at, at + CHUNK_BYTES);
          // `once` rejects on an 'error' event, so a dropped connection cannot leave this loop waiting forever.
          if (!outgoing.write(chunk)) await once(outgoing, 'drain');
          sent += chunk.byteLength;
          hooks.onSent(sent, total);
        }
      }
      outgoing.end(() => hooks.onUploaded());
    })().catch((err: unknown) => outgoing.destroy(err instanceof Error ? err : new Error(String(err))));
  });
}

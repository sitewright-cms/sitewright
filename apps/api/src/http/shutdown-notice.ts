import type { FastifyInstance } from 'fastify';

/**
 * Tells the routes that hold a connection open on purpose that the server is shutting down.
 *
 * A graceful shutdown (`app.close()`) stops taking requests and then waits for every open one to finish. Most
 * finish in milliseconds, but a few never finish by themselves: the editor's live change stream stays open as
 * long as a tab is, and an assistant turn can run for minutes. Each of those held every restart open until
 * the shutdown's 10-second failsafe forced the process out, which also skipped the clean-up a turn does when
 * it stops (revoking its token, metering what it used). A route registers what to do instead (end the stream,
 * stop the turn) and it runs as `close()` begins, in Fastify's `preClose` hook, before the server waits.
 *
 * Callbacks are kept in a Set, not as listeners on an AbortSignal: there is one per open editor tab, and an
 * AbortSignal warns about a listener leak past ten.
 */
export interface ShutdownNotice {
  /**
   * Run `fn` once when shutdown begins. If it has already begun, `fn` runs on the next microtask (never
   * synchronously, so a caller can still be assigning the remover this returns). The remover drops `fn`,
   * for a connection that ends first; calling it after `fn` ran is harmless.
   */
  onShutdown(fn: () => void): () => void;
  /** True once shutdown has begun. */
  readonly shuttingDown: boolean;
}

export function createShutdownNotice(app: Pick<FastifyInstance, 'addHook'>): ShutdownNotice {
  const callbacks = new Set<() => void>();
  let shuttingDown = false;

  app.addHook('preClose', (done) => {
    shuttingDown = true;
    const pending = [...callbacks];
    callbacks.clear();
    for (const fn of pending) {
      try {
        fn();
      } catch {
        // One connection failing to end must not keep the others open, nor stop the shutdown.
      }
    }
    done();
  });

  return {
    onShutdown(fn) {
      if (shuttingDown) {
        let cancelled = false;
        queueMicrotask(() => {
          if (!cancelled) fn();
        });
        return () => {
          cancelled = true;
        };
      }
      callbacks.add(fn);
      return () => {
        callbacks.delete(fn);
      };
    },
    get shuttingDown() {
      return shuttingDown;
    },
  };
}

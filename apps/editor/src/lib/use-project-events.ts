import { useEffect, useRef } from 'react';
import { eventsUrl } from '../api';
import { openLiveStream, type LiveStream } from './live-stream';

/** One content-change event from the project change-stream (`GET /projects/:id/events`). */
export interface ContentChange {
  kind: string;
  entityId: string;
  op: 'put' | 'delete';
  /** Who made the change; absent is treated as a user edit. */
  actor?: 'user' | 'agent';
  /** The owning DATASET SLUG for an `entry`, `''`/absent otherwise — an entry id alone is ambiguous. */
  scope?: string;
  /** The entity's version after the write (absent on delete) — matches ours when WE made the change. */
  version?: string;
}

type Listener = (change: ContentChange) => void;

interface Subscriber {
  change: Listener;
  /** The stream opened: what was written before (or while it was reconnecting) was not sent. */
  resync?: () => void;
}

interface Channel {
  stream: LiveStream;
  subscribers: Set<Subscriber>;
}

// ONE shared EventSource per projectId across the whole SPA, ref-counted. The server caps subscribers
// per project (and a browser caps connections per origin), so views must not each open their own.
const channels = new Map<string, Channel>();

function subscribe(projectId: string, subscriber: Subscriber): () => void {
  let channel = channels.get(projectId);
  if (!channel) {
    const subscribers = new Set<Subscriber>();
    // Reopened after a server restart even when the browser gives up on it (see live-stream.ts).
    const stream = openLiveStream(() => eventsUrl(projectId), {
      content: (e) => {
        let change: ContentChange | null;
        try {
          change = JSON.parse(e.data as string) as ContentChange;
        } catch {
          return; // non-JSON payload — ignore
        }
        // Snapshot the set so a listener that unsubscribes during dispatch can't mutate mid-iteration.
        for (const s of [...subscribers]) s.change(change);
      },
      // Every open, the FIRST included: a view reads its data as it mounts, and a write landing between that
      // read and the stream opening was never announced, so the list missed it until the next change.
      open: () => {
        for (const s of [...subscribers]) s.resync?.();
      },
    });
    channel = { stream, subscribers };
    channels.set(projectId, channel);
  }
  channel.subscribers.add(subscriber);
  return () => {
    const c = channels.get(projectId);
    if (!c) return;
    c.subscribers.delete(subscriber);
    if (c.subscribers.size === 0) {
      c.stream.close();
      channels.delete(projectId);
    }
  };
}

/**
 * Subscribe to a project's content-change stream and run `onChange` for each event — the editor's data
 * views use this to LIVE-REFRESH when the agent (or any actor / another tab) edits content, so a list
 * no longer goes stale until a full SPA reload. One shared, ref-counted EventSource per project; the
 * latest callbacks are always used (no re-subscribe on every render).
 *
 * `onResync` runs whenever the stream opens (first, and again after a server restart or a dropped
 * connection): changes made while it was not open were never sent, so a view re-reads what it shows.
 */
export function useProjectEvents(projectId: string, onChange: Listener, onResync?: () => void): void {
  const cb = useRef(onChange);
  cb.current = onChange;
  const resync = useRef(onResync);
  resync.current = onResync;
  useEffect(() => subscribe(projectId, { change: (change) => cb.current(change), resync: () => resync.current?.() }), [projectId]);
}

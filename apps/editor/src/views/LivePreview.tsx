import { useCallback, useEffect, useState } from 'react';
import { Circle } from 'lucide-react';
import { api, eventsUrl, previewDocUrl } from '../api';
import { openLiveStream } from '../lib/live-stream';
import type { LiveTarget } from '../lib/live-target';
import { PreviewPane } from './editor/PreviewPane';
import { glassPanel } from '../theme';

const RELOAD_DEBOUNCE_MS = 250;

interface LivePreviewProps {
  target: LiveTarget;
}

/**
 * Standalone, pop-out live preview of a page's SAVED content. Subscribes to the
 * project's change stream and re-renders whenever ANY channel (editor, CLI, MCP,
 * webchat) writes — so an author watching this window sees agent edits appear.
 * The render still goes through the sandboxed preview-doc (this same-origin page
 * just swaps the iframe `src`).
 */
export function LivePreview({ target }: LivePreviewProps) {
  const { projectId, pageId } = target;
  const [preview, setPreview] = useState<{ src: string; loading: boolean; error: string | null }>({
    src: '',
    loading: true,
    error: null,
  });
  const [connected, setConnected] = useState(false);

  // Render the current saved page through the preview-doc pipeline.
  const render = useCallback(async () => {
    setPreview((prev) => ({ ...prev, loading: true }));
    try {
      const { item } = await api.getPage(projectId, pageId);
      const res = await api.preview(projectId, item);
      setPreview({ src: previewDocUrl(res.slug, res.token), loading: false, error: null });
    } catch (err) {
      setPreview((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'failed to load preview',
      }));
    }
  }, [projectId, pageId]);

  useEffect(() => {
    void render();
  }, [render]);

  // Subscribe to the change stream; coalesce bursts of edits into one reload.
  useEffect(() => {
    let handle: ReturnType<typeof setTimeout> | undefined;
    const stream = openLiveStream(eventsUrl(projectId), {
      open: (reopened) => {
        setConnected(true);
        // A change made while the stream was down was never sent: render again (not on the first open — the
        // render that mounted the view is new enough, and a preview render is not cheap).
        if (reopened) void render();
      },
      error: () => setConnected(false),
      content: () => {
        if (handle) clearTimeout(handle);
        handle = setTimeout(() => void render(), RELOAD_DEBOUNCE_MS);
      },
    });
    return () => {
      if (handle) clearTimeout(handle);
      stream.close();
    };
  }, [projectId, render]);

  return (
    <div className="flex h-dvh flex-col">
      <div className={`m-2 mb-0 flex items-center gap-2 px-4 py-2.5 text-xs ${glassPanel}`}>
        <span className="font-bold tracking-tight text-slate-800">Live preview</span>
        <span className={`inline-flex items-center gap-1 ${connected ? 'text-emerald-600' : 'text-slate-500 dark:text-slate-400'}`} aria-label="connection status">
          <Circle className="h-2.5 w-2.5" fill={connected ? 'currentColor' : 'none'} />
          {connected ? 'live' : 'connecting…'}
        </span>
        <span className="ml-auto text-slate-500 dark:text-slate-400">{pageId}</span>
      </div>
      <div className="min-h-0 flex-1 p-2">
        <PreviewPane src={preview.src} loading={preview.loading} error={preview.error} />
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { WandSparkles } from 'lucide-react';
import type { ImageGenQuality, ProjectImageGenView } from '@sitewright/schema';
import { api } from '../../api';
import { Row, RowBlock, SwitchRow, Tile } from './board/Tile';
import type { TileStatus } from './board/summaries';

/**
 * AI IMAGES, on the Website Settings board: whether this project uses AI-generated images.
 *
 * ★ The decision belongs to the people working on the project. Only a member who may edit it can switch it, here in
 * the editor; the server refuses every token, so no AI agent (nor the on-page assistant) can switch it on — or off.
 * While it is on, images can be generated into the media library, each marked as AI-generated; the instance admin
 * picks the services and models and sets the daily allowance.
 */

const HELP =
  'Whether this site may use AI-generated images. The people working on the project decide: only a member can switch it, here in the editor — an AI agent cannot. While it is on, an agent (or you) can generate images into the media library, marked as AI-generated. Drafts are for trying ideas; finals use the better model and have a smaller daily allowance.';

export function aiImagesStatus(view: ProjectImageGenView | null): TileStatus {
  if (view?.enabled) return { kind: 'set', label: 'On' };
  if (view && !view.available) return { kind: 'na', label: 'Not set up' };
  return { kind: 'default', label: 'Off' };
}

const QUALITY_LABEL: Record<ImageGenQuality, string> = { draft: 'Drafts', final: 'Finals' };

function switchedOn(view: ProjectImageGenView): string {
  if (!view.changedAt) return 'never';
  const day = new Date(view.changedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return view.changedBy ? `${view.changedBy} · ${day}` : day;
}

function disabledReason(view: ProjectImageGenView, busy: boolean): string | undefined {
  if (!view.canSwitch) return 'Only a member who may edit this project can switch AI images on or off.';
  // Switching OFF stays possible when the instance has lost its service; switching ON needs one.
  if (!view.enabled && !view.available) return view.unavailableReason ?? 'AI image generation is not set up on this instance.';
  return busy ? 'Saving…' : undefined;
}

export function AiImagesTile({ projectId }: { projectId: string }) {
  const [view, setView] = useState<ProjectImageGenView | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // A read for the project shown before (a quick switch between projects) must not land on this one.
    let live = true;
    // Through a promise, so even a call that throws at once lands in the tile's "Unavailable" row, never the board.
    Promise.resolve()
      .then(() => api.getProjectImageGen(projectId))
      .then((v) => {
        if (!live) return;
        setView(v);
        setUnavailable(null);
      })
      .catch((err: unknown) => live && setUnavailable(err instanceof Error ? err.message : 'AI images are not available'));
    return () => {
      live = false;
    };
  }, [projectId]);

  async function toggle(on: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setView(await api.setProjectImageGen(projectId, on));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change AI images');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Tile title="AI images" icon={<WandSparkles className="h-4 w-4" />} status={aiImagesStatus(view)} span="c6" md={6} help={HELP}>
      <RowBlock n={4}>
        {unavailable ? (
          <Row label="Unavailable" value={unavailable} />
        ) : !view ? null : (
          <>
            <SwitchRow
              label="Use AI-generated images"
              ariaLabel="Use AI-generated images on this project"
              checked={view.enabled}
              onChange={(on) => void toggle(on)}
              disabledReason={disabledReason(view, busy)}
            />
            {error ? (
              <Row label="Not saved" value={error} tip={error} />
            ) : (
              <Row label={view.enabled ? 'Switched on' : 'Last switched'} value={switchedOn(view)} />
            )}
            {(['draft', 'final'] as const).map((q) => {
              const model = view.models[q];
              const { used, limit } = view.today[q];
              return (
                <Row
                  key={q}
                  label={QUALITY_LABEL[q]}
                  value={model ? `${model.label} · ${used} of ${limit} today` : 'no model'}
                  tip={model ? `${model.ref} — the day resets at 00:00 UTC` : undefined}
                />
              );
            })}
          </>
        )}
      </RowBlock>
    </Tile>
  );
}

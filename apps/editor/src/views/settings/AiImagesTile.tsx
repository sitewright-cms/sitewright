import { useEffect, useState } from 'react';
import { WandSparkles } from 'lucide-react';
import type { ImageGenModelSummary, ImageGenQuality, ProjectImageGenView } from '@sitewright/schema';
import { api } from '../../api';
import { priceLine, shortPrice } from './imageGenPrices';
import { Row, RowBlock, SwitchRow, Tile } from './board/Tile';
import type { TileStatus } from './board/summaries';

/**
 * AI IMAGES, on the Website Settings board: whether this project uses AI-generated images.
 *
 * ★ The agency decides (an admin or a developer), here in the editor. A project with its own AI agent key lets its
 * members decide too; anyone else never sees the tile. The server refuses every token, so no AI agent (nor the
 * on-page assistant) can switch it on — or off. While it is on, an agent still generates only when the person it
 * works for asks (its instructions say so). The instance admin picks the services and models and the daily
 * allowance.
 */

const HELP =
  'Whether this site may use AI-generated images, marked as AI-generated in the media library. Your agency switches it on (or, when the project has its own AI agent key, its members) — an AI agent cannot. Even while it is on, an agent makes an image only when you ask it for one; it may suggest it. Drafts are for trying ideas; finals use the better model and have a smaller daily allowance.';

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

/** "FLUX 3 Image · $0.07 · 2 of 10 today" — or that the model is gone, which refuses every request for it. */
export function modelValue(model: ImageGenModelSummary | null, q: ImageGenQuality, used: number, limit: number): string {
  if (!model) return 'no model';
  if (model.offered === false) return `${model.label} — no longer offered`;
  const price = shortPrice(model, q);
  return `${model.label}${price ? ` · ${price}` : ''} · ${used} of ${limit} today`;
}

export function modelTip(model: ImageGenModelSummary, q: ImageGenQuality): string {
  if (model.offered === false) {
    return `${model.ref} is no longer offered by its service, so every ${q} request is refused — an administrator picks another model in System Settings → AI Assistant → AI images`;
  }
  const price = priceLine(model, q);
  return `${model.ref}${price ? ` — ${price}` : ''} — the day resets at 00:00 UTC`;
}

function disabledReason(view: ProjectImageGenView, busy: boolean): string | undefined {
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

  // Only those who may switch it see it (agency staff; a project's members when it has its own agent key). Nothing is
  // drawn before the server says so: a client must not see it flash in and vanish.
  if (!unavailable && (!view || !view.canSwitch)) return null;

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
              return <Row key={q} label={QUALITY_LABEL[q]} value={modelValue(model, q, used, limit)} tip={model ? modelTip(model, q) : undefined} />;
            })}
          </>
        )}
      </RowBlock>
    </Tile>
  );
}

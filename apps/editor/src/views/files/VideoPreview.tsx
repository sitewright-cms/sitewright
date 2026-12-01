import type { MediaAsset } from '@sitewright/schema';
import { ghostButton, glassPanel } from '../../theme';
import { Tooltip } from '../ui/Tooltip';
import { assetEmbedUrls } from './media-embed';
import { EmbedUrlList, PreviewStepper } from './preview-parts';

/**
 * The in-app preview of a video or audio asset (one asset kind): the file played in place, its type,
 * dimensions and size, and its embed URL — the counterpart of the image preview, so watching a clip no
 * longer means leaving the editor for a new tab.
 */
export function VideoPreview({
  asset,
  posterUrl,
  sizeLabel,
  copiedId,
  onCopy,
  onReplace,
  nonce,
  position,
  onPrev,
  onNext,
}: {
  asset: MediaAsset & { kind: 'video' };
  /** The URL of the asset's poster image, when the library holds it. */
  posterUrl?: string;
  /** The file size, formatted. */
  sizeLabel: string;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
  /** Swap the FILE behind this asset, keeping its id and URL. */
  onReplace?: () => void;
  /** Bumped after an in-place replace; appended to the src so the browser refetches. */
  nonce?: number;
  /** Where this file sits among the folder's videos (or, for an audio file, its audio files). */
  position?: { index: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const audio = asset.contentType.startsWith('audio/');
  const src = nonce ? `${asset.url}${asset.url.includes('?') ? '&' : '?'}v=${nonce}` : asset.url;
  const facts = [asset.contentType, asset.width && asset.height ? `${asset.width}×${asset.height}` : null, sizeLabel].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col items-center gap-3 p-4">
      <PreviewStepper noun={audio ? 'audio file' : 'video'} position={position} onPrev={onPrev} onNext={onNext}>
        {/* Keyed by asset, so stepping loads the next file instead of keeping the last one's playback.
            `preload="metadata"`: the length and first frame, not the whole file, until play is pressed. */}
        {audio ? (
          <audio key={asset.id} src={src} controls preload="metadata" aria-label={asset.filename} className="w-full max-w-md" />
        ) : (
          <video
            key={asset.id}
            src={src}
            poster={posterUrl}
            controls
            playsInline
            preload="metadata"
            aria-label={asset.filename}
            // The frame's shape before the metadata arrives, when it is known: otherwise the player opens at the
            // browser's 300×150 and jumps, taking the chevrons with it.
            style={asset.width && asset.height ? { aspectRatio: `${asset.width} / ${asset.height}` } : undefined}
            className="max-h-[50dvh] w-auto min-w-0 max-w-full rounded-lg bg-black shadow-lg"
          />
        )}
      </PreviewStepper>
      <div className="flex w-full items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>{facts}</span>
        <span className="flex items-center gap-2">
          {onReplace && (
            <Tooltip tip="Swap the file behind this asset — its URL does not change">
              <button type="button" onClick={onReplace} className={`${ghostButton} px-3 py-1`}>
                Replace file
              </button>
            </Tooltip>
          )}
          <a href={asset.url} target="_blank" rel="noreferrer" className={`${ghostButton} px-3 py-1`}>
            Open original
          </a>
        </span>
      </div>
      <EmbedUrlList assetId={asset.id} urls={assetEmbedUrls(asset)} copiedId={copiedId} onCopy={onCopy} />
      {asset.attribution && (
        <p className={`w-full text-[11px] text-slate-500 dark:text-slate-400 ${glassPanel} p-2`}>
          {asset.attribution.provider} · {asset.attribution.author} · {asset.attribution.license}
        </p>
      )}
    </div>
  );
}

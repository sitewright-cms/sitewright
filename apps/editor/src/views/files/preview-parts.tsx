import type { ReactNode } from 'react';
import { glassPanel } from '../../theme';
import { Tooltip } from '../ui/Tooltip';
import type { EmbedUrl } from './media-embed';

const chevron = (d: string) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const navButton =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 transition hover:bg-white/70 dark:hover:bg-white/10 disabled:opacity-25 disabled:hover:bg-transparent';

/**
 * The previewed media between its previous / next chevrons, and the "3 of 12" counter under it.
 *
 * Chevrons FLANK the media rather than overlaying it: a media library is full of pictures with light
 * edges, and an overlaid control on one of those is invisible exactly when it is needed (and on a video
 * it would sit on the player's own controls).
 *
 * They are DISABLED at the ends rather than wrapping. Wrapping saves a click but costs the author their
 * place — with no visible list position, "back to the first" and "no more images" look identical. The
 * counter states the position outright, so the ends are legible.
 */
export function PreviewStepper({
  noun,
  position,
  onPrev,
  onNext,
  children,
}: {
  /** What is stepped through, for the labels: "Previous image", "Next video". */
  noun: 'image' | 'video' | 'audio file';
  /** Where this asset sits among the folder's assets of its kind. */
  position?: { index: number; total: number };
  /** Step to the previous / next asset. ABSENT at the ends. */
  onPrev?: () => void;
  onNext?: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <div className="flex w-full items-center justify-center gap-2">
        <Tooltip tip={`Previous ${noun} (←)`}>
          <button type="button" onClick={onPrev} disabled={!onPrev} aria-label={`Previous ${noun}`} className={navButton}>
            {chevron('m15 18-6-6 6-6')}
          </button>
        </Tooltip>
        {children}
        <Tooltip tip={`Next ${noun} (→)`}>
          <button type="button" onClick={onNext} disabled={!onNext} aria-label={`Next ${noun}`} className={navButton}>
            {chevron('m9 18 6-6-6-6')}
          </button>
        </Tooltip>
      </div>
      {position && position.total > 1 && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400" role="status">
          {position.index + 1} of {position.total} in this folder · use ← → to step through
        </p>
      )}
    </>
  );
}

/** The **Embed URLs** panel: one copy-to-clipboard row per URL, each its root-relative `/media/…` address. */
export function EmbedUrlList({
  assetId,
  urls,
  copiedId,
  onCopy,
}: {
  assetId: string;
  urls: readonly EmbedUrl[];
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
}) {
  return (
    <div className="w-full">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Embed URLs</p>
      <ul className="flex flex-col gap-1">
        {urls.map((u) => {
          const id = `${assetId}:${u.label}`;
          const copied = copiedId === id;
          return (
            <li key={u.label}>
              {/* DaisyUI tooltip carries the variant description on hover (e.g. "responsive delivery
                  — use this in code. Click to Copy"); `block` keeps the wrapped button full-width. */}
              <span
                className="tooltip tooltip-top block before:z-20 before:max-w-[18rem] before:whitespace-normal before:text-left"
                data-tip={`${u.hint}. Click to Copy`}
              >
                <button
                  type="button"
                  onClick={() => onCopy(u.url, id)}
                  aria-label={`Copy ${u.label} URL: ${u.url}`}
                  className={`group flex w-full items-center gap-2.5 rounded-lg border border-white/60 dark:border-white/10 ${glassPanel} px-2.5 py-1.5 text-left transition hover:border-indigo-300 dark:hover:border-indigo-500/40`}
                >
                  <span className="w-12 shrink-0 text-sm font-semibold text-slate-700 dark:text-slate-200">{u.label}</span>
                  <code className="min-w-0 flex-1 truncate text-sm text-slate-500 dark:text-slate-400">{u.url}</code>
                  <span className={`shrink-0 text-sm font-semibold ${copied ? 'text-emerald-600 dark:text-emerald-400' : 'text-indigo-600 dark:text-indigo-400 opacity-0 group-hover:opacity-100'}`}>
                    {copied ? 'Copied ✓' : 'Copy'}
                  </span>
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

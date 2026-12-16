import { CircleHelp } from 'lucide-react';
import { Tooltip } from './Tooltip';

type Side = 'top' | 'bottom' | 'left' | 'right';

/**
 * A small "?" help affordance next to a section heading: it reveals `tip` in a DaisyUI tooltip on
 * hover/focus, replacing the inline description paragraph that used to sit under the heading. The
 * `tip` text is also the trigger's `aria-label`, so screen-reader users get the help text directly.
 * `type="button"` is required — these live inside settings `<form>`s and must not submit.
 *
 * On a touch screen every button is at least 44px square (styles.css). The margins take that growth back out of
 * the LAYOUT: the tap area stays 44px, the icon keeps its 14px beside the heading. Without them the box pushed a
 * settings tile's fixed-height head apart, clipping the icon and dropping the state line onto the edge.
 * The tap area then reaches over its neighbours, so the wrapper is `static`: a positioned one (DaisyUI's default)
 * lies on top of the field below and took up to 12px of its taps. The bubble is a portal and needs no anchor.
 */
export function SectionHelp({ tip, side = 'bottom' }: { tip: string; side?: Side }) {
  return (
    <Tooltip tip={tip} side={side} className="static align-middle">
      <button
        type="button"
        aria-label={tip}
        className="inline-flex cursor-help items-center justify-center text-slate-500 outline-none transition hover:text-slate-600 focus-visible:text-slate-600 dark:text-slate-400 dark:hover:text-slate-300 dark:focus-visible:text-slate-300 pointer-coarse:-m-[15px]"
      >
        <CircleHelp className="h-3.5 w-3.5" />
      </button>
    </Tooltip>
  );
}

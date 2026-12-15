import { ArrowDown, ArrowUp } from 'lucide-react';

interface ChangeProps {
  now: number | null;
  before: number | null | undefined;
  /** Down is the good direction (a search position). */
  lowerIsBetter?: boolean;
  /** Neither direction is good or bad (bot traffic): grey, not green or red. */
  neutral?: boolean;
  format: (n: number) => string;
}

/**
 * The change against the period before, under a headline figure: an arrow and the figure before, green when it moved
 * the good way and red when not. Nothing when there is no figure before, it was zero (no direction to speak of), or
 * nothing changed.
 */
export function Change({ now, before, lowerIsBetter = false, neutral = false, format }: ChangeProps) {
  if (now === null || before === null || before === undefined || before === 0 || now === before) return null;
  const up = now > before;
  const good = lowerIsBetter ? !up : up;
  const Icon = up ? ArrowUp : ArrowDown;
  const tone = neutral ? 'text-slate-600 dark:text-slate-300' : good ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400';
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${tone}`}>
      <Icon className="h-3 w-3" aria-hidden />
      <span className="sr-only">{up ? 'up' : 'down'} from</span> {format(before)} before
    </span>
  );
}

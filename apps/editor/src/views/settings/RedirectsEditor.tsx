import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, X } from 'lucide-react';
import { glassInput, ghostButton } from '../../theme';
import { newRedirect, type KeyedRedirect } from './model';
import { REDIRECT_STATUSES, redirectLabel } from './redirect-meaning';

/** Controlled editor for publish-time redirect rules (from path → to path/URL + status). */
export function RedirectsEditor({ rows, onChange }: { rows: KeyedRedirect[]; onChange: (rows: KeyedRedirect[]) => void }) {
  const set = (id: string, patch: Partial<KeyedRedirect>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    // On a phone a rule takes two lines, so the rules stand further apart than their own lines.
    <div className="flex flex-col gap-4 sm:gap-2">
      <AnimatePresence initial={false}>
        {rows.map((r, i) => (
          <motion.div
            key={r.id}
            layout
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            // A phone has no room for both paths and the status side by side: the status gets its own line.
            className="flex flex-wrap items-center gap-2 sm:flex-nowrap"
          >
            <div className="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto">
              <input
                aria-label={`Redirect from ${i + 1}`}
                className={`${glassInput} min-w-0`}
                value={r.from}
                placeholder="/old-path"
                onChange={(e) => set(r.id, { from: e.target.value })}
              />
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <input
                aria-label={`Redirect to ${i + 1}`}
                className={`${glassInput} min-w-0`}
                value={r.to}
                placeholder="/new-path"
                onChange={(e) => set(r.id, { to: e.target.value })}
              />
            </div>
            <select
              aria-label={`Redirect status ${i + 1}`}
              className={`${glassInput} min-w-0 flex-1 sm:w-72 sm:flex-none`}
              value={r.status}
              onChange={(e) => set(r.id, { status: Number(e.target.value) })}
            >
              {REDIRECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {redirectLabel(s)}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={`Remove redirect ${i + 1}`}
              onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
              className="shrink-0 rounded-md px-2 py-1 text-slate-500 dark:text-slate-400 transition hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
      <button type="button" onClick={() => onChange([...rows, newRedirect()])} className={`${ghostButton} self-start`}>
        + Add redirect
      </button>
      {rows.length > 0 && (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          <strong className="font-semibold text-slate-600 dark:text-slate-300">Permanent</strong> means the page has moved for
          good: search engines pass its ranking to the new address, and browsers remember the move.{' '}
          <strong className="font-semibold text-slate-600 dark:text-slate-300">Temporary</strong> means it will be back:
          search engines keep the old address. A form sent to the old address reaches the new one only with 307 or 308.
        </p>
      )}
    </div>
  );
}

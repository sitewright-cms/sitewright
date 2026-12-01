import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { COOKIELESS_PRESETS, SELF_HOSTABLE_PRESETS, type ConsentIntegration } from '@sitewright/schema';
import { glassInput, ghostButton, toggleInput } from '../../theme';
import { newConsentIntegration } from './model';

/** Glass select styling WITHOUT a width util, so a native <select> auto-sizes to its widest option. */
const glassSelectAuto =
  'sw-brand-focus shrink-0 rounded-lg border border-white/60 dark:border-white/10 bg-white/70 dark:bg-slate-900/70 px-2 py-2 text-sm text-slate-800 dark:text-slate-100 shadow-sm outline-none transition';

type Preset = NonNullable<ConsentIntegration['preset']>;
const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: 'ga4', label: 'Google Analytics 4' },
  { value: 'gtm', label: 'Google Tag Manager' },
  { value: 'plausible', label: 'Plausible' },
  { value: 'umami', label: 'Umami' },
  { value: 'matomo', label: 'Matomo' },
  { value: 'fathom', label: 'Fathom' },
  { value: 'simpleanalytics', label: 'Simple Analytics' },
  { value: 'custom', label: 'Custom script' },
];
/** Where each tool's identifier comes from: copied from the owner's own snippet, never guessed. */
const SITE_ID_PLACEHOLDER: Partial<Record<Preset, string>> = {
  plausible: 'pa-XXXXXXXX from your snippet (or the site domain)',
  umami: 'Website ID from your snippet (a UUID)',
  matomo: 'Site ID from your snippet, e.g. 1',
  fathom: 'data-site code from your snippet',
  simpleanalytics: 'Hostname to report as (optional)',
};
const CATEGORIES: Array<{ value: ConsentIntegration['category']; label: string }> = [
  { value: 'functional', label: 'Functional' },
  { value: 'analytics', label: 'Analytics' },
  { value: 'marketing', label: 'Marketing' },
];
const MAX = 20;

/**
 * The managed third-party INTEGRATIONS list. Each row is loaded only after its category is consented; the
 * per-site CSP origin allow-list is derived from these on publish. Mirrors the Shop-channels editor: a stable
 * `id` keys React, a "type" (preset) select drives which fields show (a measurement id for GA4/GTM, a script
 * url + optional extra origins for a custom script). The `id` is auto-generated and never edited.
 */
export function ConsentIntegrationsEditor({
  rows,
  onChange,
  addLabel = '+ Add integration',
  max = MAX,
}: {
  rows: ConsentIntegration[];
  onChange: (rows: ConsentIntegration[]) => void;
  addLabel?: string;
  /** How many rows THIS list may hold: a caller showing part of the registry passes what the shared cap leaves. */
  max?: number;
}) {
  const set = (id: string, patch: Partial<ConsentIntegration>): void => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const splitHosts = (text: string): string[] => text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const setOrigins = (id: string, text: string): void => {
    const arr = splitHosts(text);
    set(id, { origins: arr.length ? arr : undefined });
  };
  const setFrameOrigins = (id: string, text: string): void => {
    const arr = splitHosts(text);
    set(id, { frameOrigins: arr.length ? arr : undefined });
  };
  return (
    <div className="flex flex-col gap-2">
      <AnimatePresence initial={false}>
        {rows.map((r, i) => {
          const preset = r.preset ?? 'custom';
          return (
            <motion.div key={r.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden rounded-xl border border-white/60 dark:border-white/10 bg-white/50 dark:bg-white/5 p-3 shadow-sm">
              <div className="flex items-start gap-2">
                <input aria-label={`Integration ${i + 1} name`} className={`${glassInput} min-w-0 flex-1`} value={r.name} placeholder="Google Analytics" onChange={(e) => set(r.id, { name: e.target.value })} />
                <select
                  aria-label={`Integration ${i + 1} type`}
                  className={glassSelectAuto}
                  value={preset}
                  // Clear the OTHER preset's identifying fields so a stale G-XXX / src / host doesn't fail the new
                  // preset's validation on save (e.g. a ga4 measurementId left on a gtm row → 400), and a
                  // "load without consent" never carries over to a tool that sets cookies.
                  onChange={(e) =>
                    set(r.id, {
                      preset: e.target.value as Preset,
                      measurementId: undefined,
                      siteId: undefined,
                      host: undefined,
                      requireConsent: undefined,
                      src: undefined,
                      origins: undefined,
                      frameOrigins: undefined,
                    })
                  }
                >
                  {PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <select aria-label={`Integration ${i + 1} category`} className={glassSelectAuto} value={r.category} onChange={(e) => set(r.id, { category: e.target.value as ConsentIntegration['category'] })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button type="button" aria-label={`Remove integration ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.id !== r.id))} className="shrink-0 rounded-md px-2 py-1 text-slate-500 dark:text-slate-400 transition hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {(preset === 'ga4' || preset === 'gtm') && (
                  <input aria-label={`Integration ${i + 1} measurement id`} className={glassInput} value={r.measurementId ?? ''} placeholder={preset === 'ga4' ? 'G-XXXXXXX' : 'GTM-XXXXXX'} onChange={(e) => set(r.id, { measurementId: e.target.value })} />
                )}
                {SITE_ID_PLACEHOLDER[preset] && (
                  <input aria-label={`Integration ${i + 1} site id`} className={glassInput} value={r.siteId ?? ''} placeholder={SITE_ID_PLACEHOLDER[preset]} onChange={(e) => set(r.id, { siteId: e.target.value.trim() || undefined })} />
                )}
                {preset === 'matomo' ? (
                  <input aria-label={`Integration ${i + 1} Matomo address`} className={glassInput} value={r.host ?? ''} placeholder="https://stats.example.com/ or https://name.matomo.cloud" onChange={(e) => set(r.id, { host: e.target.value.trim() || undefined })} />
                ) : (
                  SELF_HOSTABLE_PRESETS.includes(preset) && (
                    <input aria-label={`Integration ${i + 1} self-hosted address`} className={glassInput} value={r.host ?? ''} placeholder="Self-hosted address (optional): https://…" onChange={(e) => set(r.id, { host: e.target.value.trim() || undefined })} />
                  )
                )}
                {COOKIELESS_PRESETS.includes(preset) && (
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 sm:col-span-2">
                    <input
                      type="checkbox"
                      className={toggleInput}
                      checked={r.requireConsent === false}
                      onChange={(e) => set(r.id, { requireConsent: e.target.checked ? false : undefined })}
                    />
                    {preset === 'matomo' ? 'Load without consent (Matomo then sets no cookies)' : 'Load without consent (it sets no cookies)'}
                  </label>
                )}
                {preset === 'custom' && (
                  <>
                    <input aria-label={`Integration ${i + 1} script url`} className={glassInput} value={r.src ?? ''} placeholder="https://widget.example.com/c.js" onChange={(e) => set(r.id, { src: e.target.value.trim() || undefined })} />
                    <input aria-label={`Integration ${i + 1} extra origins`} className={glassInput} value={(r.origins ?? []).join(' ')} placeholder="Extra script hosts (optional): *.intercom.io" onChange={(e) => setOrigins(r.id, e.target.value)} />
                    <input aria-label={`Integration ${i + 1} widget iframe hosts`} className={`${glassInput} sm:col-span-2`} value={(r.frameOrigins ?? []).join(' ')} placeholder="Widget iframe hosts (optional, for a chat bubble): *.intercom.io" onChange={(e) => setFrameOrigins(r.id, e.target.value)} />
                  </>
                )}
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
      {rows.length < max && (
        <button type="button" onClick={() => onChange([...rows, newConsentIntegration()])} className={`${ghostButton} self-start`}>
          {addLabel}
        </button>
      )}
    </div>
  );
}

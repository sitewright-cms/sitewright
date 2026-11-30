import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { RankProviderId, RankTrackingAdminInput, RankTrackingAdminView } from '@sitewright/schema';
import { api } from '../../api';
import { glassCard, glassInput } from '../../theme';
import { SectionHelp } from '../ui/SectionHelp';
import { RankTrackingStats } from './RankTrackingStats';

/**
 * KEYWORD RANK TRACKING in System Settings (instance admins): which API provider runs the searches, and the monthly
 * budget. The providers' credentials, and whether each may track keywords at all, are set under API providers; here
 * only one of the allowed ones is chosen. Saved with the rest of the settings — the parent calls
 * {@link RankTrackingSettingsHandle.save} after its own save succeeds.
 */

export interface RankTrackingSettingsHandle {
  /** What is wrong with the form, checked BEFORE the parent saves anything; null when it can be saved. */
  validate: () => string | null;
  /** Saves what changed; resolves at once when nothing did. Throws with a message the parent shows. */
  save: () => Promise<void>;
  /** Reads the provider choices again (after the API providers changed). */
  reload: () => void;
}

const usd = (n: number): string => `$${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`;

export const RankTrackingSettings = forwardRef<RankTrackingSettingsHandle, { onReady?: () => void }>(function RankTrackingSettings({ onReady }, ref) {
  const [view, setView] = useState<RankTrackingAdminView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [active, setActive] = useState<RankProviderId | ''>('');
  const [budget, setBudget] = useState('10');
  const [touched, setTouched] = useState(false);

  function hydrate(v: RankTrackingAdminView, keepEdits = false): void {
    setView(v);
    if (!keepEdits) {
      setActive(v.activeProvider ?? '');
      setBudget(String(v.monthlyBudgetUsd));
    }
  }

  function load(keepEdits: boolean): Promise<void> {
    return api
      .getRankTracking()
      .then((v) => hydrate(v, keepEdits))
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : 'Could not load rank tracking'));
  }

  useEffect(() => {
    // The section has its height now (System Settings may be waiting to scroll to it).
    void load(false).finally(() => onReady?.());
    // Read once; `onReady` is a stable callback from the parent.
  }, []);

  const budgetError = (): string | null => {
    const n = Number(budget);
    return budget.trim() === '' || !Number.isFinite(n) || n < 0 ? 'The rank-tracking budget must be a number of dollars, 0 or more.' : null;
  };

  useImperativeHandle(ref, () => ({
    validate: () => (view ? budgetError() : null),
    async save() {
      if (!view) return;
      const invalid = budgetError();
      if (invalid) throw new Error(invalid);
      const input: RankTrackingAdminInput = {};
      if ((view.activeProvider ?? '') !== active) input.activeProvider = active || null;
      const budgetUsd = Number(budget);
      if (budgetUsd !== view.monthlyBudgetUsd) input.monthlyBudgetUsd = budgetUsd;
      if (Object.keys(input).length === 0) return;
      hydrate(await api.putRankTracking(input));
      setTouched(false);
    },
    reload: () => void load(touched),
  }));

  const chosen = view?.providers.find((p) => p.id === active);
  return (
    <fieldset className={`${glassCard} p-4`}>
      <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
        Keyword rank tracking
        <SectionHelp tip="Where each project's site ranks in Google for keywords the agency chooses, checked daily or weekly by a paid provider. Agency staff choose each project's keywords; clients only see the results. Set the provider up under API providers and allow it keyword tracking, then choose it here." />
      </legend>
      {loadError && <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>}
      {view && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Provider
              <select
                className={glassInput}
                aria-label="Rank tracking provider"
                value={active}
                onChange={(e) => {
                  setActive(e.target.value as RankProviderId | '');
                  setTouched(true);
                }}
              >
                <option value="">Off: no checks are made</option>
                {view.providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.usable && p.id !== view.activeProvider}>
                    {p.label}
                    {p.usable ? '' : ` (${p.reason ?? 'not available'})`}
                  </option>
                ))}
              </select>
              {chosen && !chosen.usable && <span className="mt-1 text-amber-700 dark:text-amber-400">{chosen.reason}</span>}
              {!view.providers.some((p) => p.usable) && <span className="mt-1">Set a provider up under API providers and allow it keyword tracking first.</span>}
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Monthly budget (USD)
              <input
                className={glassInput}
                aria-label="Monthly budget in US dollars"
                type="number"
                min={0}
                step="0.5"
                value={budget}
                onChange={(e) => {
                  setBudget(e.target.value);
                  setTouched(true);
                }}
              />
              <span className="mt-1">
                {usd(view.spentThisMonthUsd)} spent this month · {view.keywordsTracked} keyword{view.keywordsTracked === 1 ? '' : 's'} in {view.projectsTracked} project
                {view.projectsTracked === 1 ? '' : 's'}
              </span>
            </label>
          </div>

          {view.lastError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              Last refusal ({new Date(view.lastError.at).toLocaleString()}): {view.lastError.message}
            </p>
          )}

          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">Last 7 days</h3>
            <RankTrackingStats recent={view.recent} />
          </div>
        </div>
      )}
    </fieldset>
  );
});

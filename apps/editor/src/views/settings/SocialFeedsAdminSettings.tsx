import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { SocialFeedsAdminView } from '@sitewright/schema';
import { api } from '../../api';
import { glassCard, glassInput } from '../../theme';
import { SectionHelp } from '../ui/SectionHelp';

/**
 * SOCIAL FEEDS in System Settings (instance admins): the monthly budget every project's feeds share, and what they
 * spent this month per provider. The feeds themselves are set up per project, in its website settings. Saved with the
 * rest of the settings, like keyword tracking.
 */

export interface SocialFeedsAdminSettingsHandle {
  validate: () => string | null;
  save: () => Promise<void>;
}

const usd = (n: number): string => `$${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`;

export const SocialFeedsAdminSettings = forwardRef<SocialFeedsAdminSettingsHandle>(function SocialFeedsAdminSettings(_props, ref) {
  const [view, setView] = useState<SocialFeedsAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState('5');

  useEffect(() => {
    let live = true;
    api
      .getSocialFeedsAdmin()
      .then((v) => {
        if (!live) return;
        setView(v);
        setBudget(String(v.monthlyBudgetUsd));
      })
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : 'Could not load the social feeds'));
    return () => {
      live = false;
    };
  }, []);

  const budgetError = (): string | null => {
    const n = Number(budget);
    return budget.trim() === '' || !Number.isFinite(n) || n < 0 ? 'The social feeds budget must be a number of dollars, 0 or more.' : null;
  };

  useImperativeHandle(ref, () => ({
    validate: () => (view ? budgetError() : null),
    async save() {
      if (!view) return;
      const invalid = budgetError();
      if (invalid) throw new Error(invalid);
      const n = Number(budget);
      if (n === view.monthlyBudgetUsd) return;
      setView(await api.putSocialFeedsAdmin({ monthlyBudgetUsd: n }));
    },
  }));

  return (
    <fieldset className={`${glassCard} p-4`}>
      <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
        Social feeds
        <SectionHelp tip="Posts from Facebook, Instagram and LinkedIn are read through a paid provider allowed for social feeds under API providers (RSS feeds cost nothing). Agency staff set each project's feeds up in its website settings. Fetches stop for the month once the budget is spent." />
      </legend>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {view && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
            Monthly budget (USD)
            <input className={glassInput} aria-label="Social feeds monthly budget in US dollars" type="number" min={0} step="0.5" value={budget} onChange={(e) => setBudget(e.target.value)} />
            <span className="mt-1">
              {usd(view.spentThisMonthUsd)} spent this month · {view.feeds} feed{view.feeds === 1 ? '' : 's'}
            </span>
          </label>
          <div className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
            This month
            {view.spentByProvider.length === 0 ? (
              <span>No paid fetches yet.</span>
            ) : (
              <ul className="flex flex-col gap-0.5">
                {view.spentByProvider.map((p) => (
                  <li key={p.provider}>
                    {p.provider === 'brightdata' ? 'Bright Data' : 'Apify'}: {usd(p.usd)} · {p.fetches} fetch{p.fetches === 1 ? '' : 'es'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
});

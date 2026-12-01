import { useEffect, useState } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { API_PROVIDER_PURPOSE_LABELS, type ApiProviderPurpose, type ApiProviderView, type ApiProvidersAdminView } from '@sitewright/schema';
import { api } from '../../api';
import { secretFieldProps } from '../../lib/secret-field';
import { ghostButton, glassCard, glassInput, primaryButton, toggleInput } from '../../theme';
import { SectionHelp } from '../ui/SectionHelp';
import { useDialogs } from '../ui/Dialogs';

/**
 * API PROVIDERS in System Settings (instance admins): the paid data services the platform calls — DataForSEO, Apify,
 * Bright Data — each set up once and allowed only the uses the admin switches on (keyword tracking, social feeds). The
 * cards start collapsed, showing each provider's state and uses; each saves on its own. Secret fields are never shown
 * back: a stored one reads "leave blank to keep".
 */

const usd = (n: number): string => `$${n.toFixed(n > 0 && n < 1 ? 3 : 2)}`;

/** What a field holds when nothing is stored: a select shows (and the server assumes) its first option. */
const baselineOf = (f: ApiProviderView['fields'][number], stored: Record<string, string>): string =>
  stored[f.key] ?? (f.type === 'select' ? (f.options?.[0]?.value ?? '') : '');

interface ProviderCardProps {
  provider: ApiProviderView;
  onSaved: (v: ApiProvidersAdminView) => void;
  /** Open state lives in the list, so a save (which re-keys the card) leaves it open. */
  open: boolean;
  onToggle: () => void;
}

function ProviderCard({ provider, onSaved, open, onToggle }: ProviderCardProps) {
  const [purposes, setPurposes] = useState<ApiProviderPurpose[]>(provider.configured ? provider.purposes : [...provider.supportedPurposes]);
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(provider.fields.filter((f) => f.type !== 'secret').map((f) => [f.key, baselineOf(f, provider.values)])),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const { confirm, dialog } = useDialogs();

  const shown = provider.fields.filter((f) => !f.purposes || f.purposes.some((p) => purposes.includes(p)));
  const usedBy = [provider.usedBy.rank ? 'keyword tracking' : null, provider.usedBy.socialFeeds > 0 ? `${provider.usedBy.socialFeeds} social feed${provider.usedBy.socialFeeds === 1 ? '' : 's'}` : null].filter(Boolean);

  async function save(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const credentials: Record<string, string> = {};
      for (const f of provider.fields) {
        const value = (draft[f.key] ?? '').trim();
        if (f.type === 'secret') {
          if (value) credentials[f.key] = value;
        } else if (value !== baselineOf(f, provider.values) || !provider.configured) {
          credentials[f.key] = value;
        }
      }
      const view = await api.putApiProvider(provider.id, { credentials, purposes });
      onSaved(view);
      setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => provider.fields.find((f) => f.key === k)?.type !== 'secret')));
      setMessage({ ok: true, text: 'Saved' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  }

  async function test(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.testApiProvider(provider.id);
      setMessage(r.ok ? { ok: true, text: r.balanceUsd != null ? `Connected · balance ${usd(r.balanceUsd)}` : 'Connected' } : { ok: false, text: r.error ?? 'The provider refused' });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'The test failed' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    const ok = await confirm({ title: `Remove ${provider.label}`, message: `Delete the stored ${provider.label} credentials? Nothing can use ${provider.label} until they are entered again.`, confirmLabel: 'Remove' });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      onSaved(await api.deleteApiProvider(provider.id));
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Could not remove' });
    } finally {
      setBusy(false);
    }
  }

  const bodyId = `api-provider-${provider.id}`;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200/70 p-3 dark:border-slate-700/70" role="group" aria-label={`${provider.label} provider`}>
      {dialog}
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-left" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={onToggle}>
        <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-slate-500 transition-transform dark:text-slate-400 ${open ? 'rotate-90' : ''}`} />
        <span className="text-sm font-semibold">{provider.label}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${provider.configured ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
          {provider.configured ? 'Set up' : 'Not set up'}
        </span>
        {provider.configured &&
          provider.purposes.map((p) => (
            <span key={p} className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300">
              {API_PROVIDER_PURPOSE_LABELS[p]}
            </span>
          ))}
      </button>
      {open && (
        <div id={bodyId} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {usedBy.length > 0 && <span className="text-xs text-slate-500 dark:text-slate-400">Used by {usedBy.join(' and ')}</span>}
            <a href={provider.signupUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs underline">
              {provider.label} account <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          </div>
          <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
            <legend className="mb-2 text-xs text-slate-500 dark:text-slate-400">Use it for</legend>
            {provider.supportedPurposes.map((p) => (
              <label key={p} className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  role="switch"
                  className={toggleInput}
                  checked={purposes.includes(p)}
                  onChange={(e) => setPurposes((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))}
                />
                {API_PROVIDER_PURPOSE_LABELS[p]}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {shown.map((f) => {
              const value = draft[f.key] ?? '';
              const set = (v: string): void => setDraft((prev) => ({ ...prev, [f.key]: v }));
              return (
                <label key={f.key} className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                  {f.label}
                  {f.type === 'select' ? (
                    <select className={glassInput} aria-label={`${provider.label} ${f.label}`} value={value} onChange={(e) => set(e.target.value)}>
                      {f.options?.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className={glassInput}
                      aria-label={`${provider.label} ${f.label}`}
                      type={f.type === 'secret' ? 'password' : 'text'}
                      {...(f.type === 'secret' ? secretFieldProps : { autoComplete: 'off' })}
                      value={value}
                      placeholder={f.type === 'secret' && provider.secretsSet[f.key] ? '•••••• (leave blank to keep)' : ''}
                      onChange={(e) => set(e.target.value)}
                    />
                  )}
                  {f.help && <span className="mt-1">{f.help}</span>}
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" className={`${primaryButton} px-3 py-1 text-xs`} disabled={busy || purposes.length === 0} onClick={() => void save()}>
              {busy ? 'Working…' : 'Save'}
            </button>
            <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} disabled={busy || !provider.configured} onClick={() => void test()}>
              Test saved credentials
            </button>
            {provider.configured && (
              <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} disabled={busy} onClick={() => void remove()}>
                Remove
              </button>
            )}
            {purposes.length === 0 && <span className="text-xs text-amber-700 dark:text-amber-400">Switch on at least one use.</span>}
            {message && (
              <span role={message.ok ? 'status' : 'alert'} className={`text-xs ${message.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                {message.ok ? '✓' : '✗'} {message.text}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ApiProvidersSettings({ onChange }: { onChange?: () => void }) {
  const [view, setView] = useState<ApiProvidersAdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Every card starts collapsed: the list reads as each provider's state and uses until one is opened.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string): void =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  useEffect(() => {
    let live = true;
    api
      .getApiProviders()
      .then((v) => live && setView(v))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : 'Could not load the API providers'));
    return () => {
      live = false;
    };
  }, []);

  const saved = (v: ApiProvidersAdminView): void => {
    setView(v);
    onChange?.();
  };

  return (
    <fieldset className={`${glassCard} p-4`}>
      <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
        API providers
        <SectionHelp tip="The paid data services the platform calls. Set each one up once and switch on what it may be used for: keyword tracking (where sites rank in Google) and/or social feeds (posts from Facebook, Instagram and LinkedIn). A use that is switched off never reaches the account. Open a provider to change it. Credentials are encrypted at rest and never leave the server." />
      </legend>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {view && (
        <div className="flex flex-col gap-3">
          {view.providers.map((p) => (
            // Keyed by what is stored, so a save or a removal starts the card's form over from the new state.
            <ProviderCard key={`${p.id}:${p.configured}:${p.purposes.join(',')}`} provider={p} onSaved={saved} open={open.has(p.id)} onToggle={() => toggle(p.id)} />
          ))}
        </div>
      )}
    </fieldset>
  );
}


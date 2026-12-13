import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  IMAGE_GEN_MAX_ALLOWED_MODELS,
  IMAGE_GEN_MAX_DAILY_LIMIT,
  IMAGE_GEN_PROVIDER_LABELS,
  IMAGE_GEN_RECOMMENDED,
  type ImageGenAdminInput,
  type ImageGenAdminView,
  type ImageGenModelOption,
  type ImageGenProvider,
  type ImageGenQuality,
} from '@sitewright/schema';
import { api } from '../../api';
import { ghostButton, glassCard, glassInput, toggleInput } from '../../theme';
import { secretFieldProps } from '../../lib/secret-field';
import { SectionHelp } from '../ui/SectionHelp';
import { Tooltip } from '../ui/Tooltip';
import { ImageGenModels } from './ImageGenModels';

/**
 * AI IMAGES in System Settings (instance admins): the services images are generated with (Cloudflare Workers AI,
 * OpenRouter), the model each quality uses, the models a request may name instead, and each project's daily
 * allowance. Whether a project uses generated images at all is switched per project in its website settings (by
 * agency staff, or its members when it has its own agent key). Saved with the rest of the settings.
 */

export interface ImageGenerationSettingsHandle {
  validate: () => string | null;
  save: () => Promise<void>;
}

const QUALITIES: readonly ImageGenQuality[] = ['draft', 'final'];
const CF_ACCOUNT = /^[A-Fa-f0-9]{32}$/;

interface Form {
  cfOn: boolean;
  cfAccount: string;
  cfToken: string;
  orOn: boolean;
  orKey: string;
  orUseAssistant: boolean;
  routes: Partial<Record<ImageGenQuality, string>>;
  allowed: string[];
  limits: Record<ImageGenQuality, string>;
}

/** How often, and how far apart, the model list is asked for again while the server still reads prices. */
const PRICE_ASKS = 4;
const PRICE_ASK_MS = 4_000;

/** The models a new set-up lets requests name: the recommended ones worth naming (never the costliest). */
const FIRST_ALLOWED = IMAGE_GEN_RECOMMENDED.filter((r) => r.allow).map((r) => r.ref);

/** Nothing is set up yet: no service, no model a request may name. */
function isFresh(view: ImageGenAdminView): boolean {
  return view.cloudflare === null && view.openrouter === null && view.allowed.length === 0;
}

function formOf(view: ImageGenAdminView): Form {
  return {
    cfOn: view.cloudflare !== null,
    cfAccount: view.cloudflare?.accountId ?? '',
    cfToken: '',
    orOn: view.openrouter !== null,
    orKey: '',
    orUseAssistant: view.openrouter?.useAssistantKey ?? false,
    routes: { ...view.routes },
    allowed: [...view.allowed],
    limits: { draft: String(view.dailyLimits.draft), final: String(view.dailyLimits.final) },
  };
}

/** What is wrong with the form, in a sentence, or null. */
export function imageGenFormError(form: Form, view: ImageGenAdminView): string | null {
  if (form.cfOn && !CF_ACCOUNT.test(form.cfAccount.trim())) return 'The Cloudflare account ID is 32 hexadecimal characters (Workers AI → “Use REST API”).';
  if (form.cfOn && !form.cfToken.trim() && !view.cloudflare?.hasToken) return 'Add the Cloudflare API token (it needs the Workers AI permission).';
  if (form.orOn && !form.orUseAssistant && !form.orKey.trim() && !view.openrouter?.hasKey) return 'Add the OpenRouter API key, or use the AI assistant’s key.';
  for (const q of QUALITIES) {
    const n = Number(form.limits[q]);
    if (form.limits[q].trim() === '' || !Number.isInteger(n) || n < 0 || n > IMAGE_GEN_MAX_DAILY_LIMIT) {
      return `The daily ${q} allowance must be a whole number from 0 to ${IMAGE_GEN_MAX_DAILY_LIMIT}.`;
    }
  }
  if (form.allowed.filter((ref) => (ref.startsWith('cloudflare:') ? form.cfOn : form.orOn)).length > IMAGE_GEN_MAX_ALLOWED_MODELS) return `Allow at most ${IMAGE_GEN_MAX_ALLOWED_MODELS} models.`;
  return null;
}

/** The request that saves the form: a section switched off is removed, a secret left blank is kept. */
export function imageGenInput(form: Form, view: ImageGenAdminView): ImageGenAdminInput {
  const on = (p: ImageGenProvider): boolean => (p === 'cloudflare' ? form.cfOn : form.orOn);
  const usable = (ref: string): boolean => on(ref.slice(0, ref.indexOf(':')) as ImageGenProvider);
  const routes = Object.fromEntries(Object.entries(form.routes).filter(([, ref]) => ref && usable(ref)));
  return {
    cloudflare: form.cfOn ? { accountId: form.cfAccount.trim(), ...(form.cfToken.trim() ? { apiToken: form.cfToken.trim() } : {}) } : view.cloudflare ? null : undefined,
    openrouter: form.orOn
      ? { useAssistantKey: form.orUseAssistant, ...(!form.orUseAssistant && form.orKey.trim() ? { apiKey: form.orKey.trim() } : {}) }
      : view.openrouter
        ? null
        : undefined,
    routes,
    allowed: form.allowed.filter(usable),
    dailyLimits: { draft: Number(form.limits.draft), final: Number(form.limits.final) },
  };
}

export const ImageGenerationSettings = forwardRef<ImageGenerationSettingsHandle>(function ImageGenerationSettings(_props, ref) {
  const [view, setView] = useState<ImageGenAdminView | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<ImageGenModelOption[]>([]);
  const [modelErrors, setModelErrors] = useState<Array<{ provider?: ImageGenProvider; error: string }>>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  /** Prices the server was still reading, and how often the list has been asked for again since. */
  const [pricesPending, setPricesPending] = useState(false);
  const [priceAsks, setPriceAsks] = useState(0);
  /** A new set-up: the recommended models worth naming get ticked once their service is on and listed. */
  const fresh = useRef(false);
  const [tests, setTests] = useState<Partial<Record<ImageGenProvider, { ok: boolean; error?: string } | 'testing'>>>({});

  useEffect(() => {
    let live = true;
    api
      .getImageGenAdmin()
      .then((v) => {
        if (!live) return;
        setView(v);
        fresh.current = isFresh(v);
        setForm(formOf(v));
      })
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : 'Could not load AI image settings'));
    return () => {
      live = false;
    };
  }, []);

  // The model lists (Cloudflare's fixed set, OpenRouter's catalog) — read once a service is switched on.
  const anyOn = Boolean(form?.cfOn || form?.orOn);
  useEffect(() => {
    if (!anyOn || models.length > 0) return;
    let live = true;
    api
      .getImageGenModels()
      .then((m) => {
        if (!live) return;
        setModels(m.models);
        setModelErrors(m.errors ?? []);
        setModelsLoaded(true);
        setPricesPending(Boolean(m.pricesPending));
      })
      .catch((err: unknown) => live && setModelErrors([{ error: err instanceof Error ? err.message : 'The model lists could not be read' }]));
    return () => {
      live = false;
    };
  }, [anyOn, models.length]);

  // Prices still being read (a cold cache on the server): ask again a few times, so they appear without a reload.
  useEffect(() => {
    if (!pricesPending || priceAsks >= PRICE_ASKS) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .getImageGenModels()
        .then((m) => {
          if (!live) return;
          if (m.models.length > 0) setModels(m.models);
          setPricesPending(Boolean(m.pricesPending));
          setPriceAsks((n) => n + 1);
        })
        .catch(() => live && setPricesPending(false));
    }, PRICE_ASK_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pricesPending, priceAsks]);

  // A new set-up ticks the recommended models worth naming — once a service of theirs is on and lists them (never a
  // model of a service that is off, which would only be dropped again at the save).
  useEffect(() => {
    if (!fresh.current || !form || models.length === 0) return;
    const on = (ref: string): boolean => (ref.startsWith('cloudflare:') ? form.cfOn : form.orOn);
    const listed = FIRST_ALLOWED.filter((ref) => on(ref) && models.some((m) => m.ref === ref));
    if (listed.length === 0) return;
    fresh.current = false;
    setForm((f) => (f && f.allowed.length === 0 ? { ...f, allowed: listed } : f));
    // Runs when the lists or the services change — not on every keystroke in the form.
  }, [models, form?.cfOn, form?.orOn]);

  useImperativeHandle(ref, () => ({
    validate: () => (view && form ? imageGenFormError(form, view) : null),
    async save() {
      if (!view || !form) return;
      if (JSON.stringify(form) === JSON.stringify(formOf(view))) return; // untouched
      const invalid = imageGenFormError(form, view);
      if (invalid) throw new Error(invalid);
      const saved = await api.putImageGenAdmin(imageGenInput(form, view));
      setView(saved);
      setForm(formOf(saved));
      setTests({});
    },
  }));

  const offered = useMemo(
    () => models.filter((m) => (m.provider === 'cloudflare' ? form?.cfOn : form?.orOn)),
    [models, form?.cfOn, form?.orOn],
  );
  const unread = useMemo(() => new Set(modelErrors.flatMap((e) => (e.provider ? [e.provider] : []))), [modelErrors]);

  if (error) {
    return (
      <fieldset className={`${glassCard} p-4`}>
        <legend className="px-1 text-sm font-bold">AI images</legend>
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      </fieldset>
    );
  }
  if (!view || !form) return null;

  const patch = (p: Partial<Form>): void => setForm((f) => (f ? { ...f, ...p } : f));
  const stored = (p: ImageGenProvider): boolean => (p === 'cloudflare' ? Boolean(view.cloudflare?.hasToken) : Boolean(view.openrouter && (view.openrouter.hasKey || view.openrouter.useAssistantKey)));

  async function test(provider: ImageGenProvider): Promise<void> {
    setTests((t) => ({ ...t, [provider]: 'testing' }));
    try {
      const res = await api.testImageGen(provider);
      setTests((t) => ({ ...t, [provider]: res }));
    } catch (err) {
      setTests((t) => ({ ...t, [provider]: { ok: false, error: err instanceof Error ? err.message : 'The test failed' } }));
    }
  }

  const testRow = (provider: ImageGenProvider) => {
    const result = tests[provider];
    return (
      <span className="mt-1 flex items-center gap-2">
        <Tooltip tip={stored(provider) ? 'Checks the saved credentials; it costs nothing' : 'Save first, then test'}>
          <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} onClick={() => void test(provider)} disabled={!stored(provider) || result === 'testing'}>
            {result === 'testing' ? 'Testing…' : `Test ${IMAGE_GEN_PROVIDER_LABELS[provider]}`}
          </button>
        </Tooltip>
        {result && result !== 'testing' && (result.ok ? <span className="text-xs text-green-600 dark:text-green-400">✓ Connected</span> : <span className="text-xs text-red-600 dark:text-red-400">✗ {result.error}</span>)}
      </span>
    );
  };

  return (
    <fieldset className={`${glassCard} p-4`}>
      <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
        AI images
        <SectionHelp tip="Generate images into a project's media library with Cloudflare Workers AI (a free daily allowance, then billed to your Cloudflare account) and/or OpenRouter (more models, billed to your OpenRouter credits). Agency staff switch it on per project (Website Settings → AI images) — or a project's members, when it has its own AI agent key; an AI agent cannot. Even then an agent makes an image only when asked for one. Every generated image is marked as AI-generated in its file. Keys are encrypted at rest and never leave the server." />
      </legend>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={toggleInput} aria-label="Use Cloudflare Workers AI" checked={form.cfOn} onChange={(e) => patch({ cfOn: e.target.checked })} />
            Cloudflare Workers AI
          </label>
          {form.cfOn && (
            <>
              <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                Account ID
                <input className={glassInput} aria-label="Cloudflare account ID" value={form.cfAccount} spellCheck={false} onChange={(e) => patch({ cfAccount: e.target.value })} />
              </label>
              <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                API token (Workers AI permission)
                <input
                  className={glassInput}
                  aria-label="Cloudflare API token"
                  type="password"
                  {...secretFieldProps}
                  value={form.cfToken}
                  placeholder={view.cloudflare?.hasToken ? '•••••• (leave blank to keep)' : ''}
                  onChange={(e) => patch({ cfToken: e.target.value })}
                />
              </label>
              {testRow('cloudflare')}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={toggleInput} aria-label="Use OpenRouter" checked={form.orOn} onChange={(e) => patch({ orOn: e.target.checked })} />
            OpenRouter
          </label>
          {form.orOn && (
            <>
              <label className={`flex items-center gap-2 text-xs ${view.assistantHasOpenRouterKey ? 'text-slate-600 dark:text-slate-300' : 'text-slate-400 dark:text-slate-500'}`}>
                <input
                  type="checkbox"
                  className={toggleInput}
                  checked={form.orUseAssistant}
                  disabled={!view.assistantHasOpenRouterKey && !form.orUseAssistant}
                  onChange={(e) => patch({ orUseAssistant: e.target.checked })}
                />
                Use the AI assistant’s OpenRouter key{view.assistantHasOpenRouterKey ? '' : ' (the assistant has none)'}
              </label>
              {!form.orUseAssistant && (
                <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                  API key
                  <input
                    className={glassInput}
                    aria-label="OpenRouter API key"
                    type="password"
                    {...secretFieldProps}
                    value={form.orKey}
                    placeholder={view.openrouter?.hasKey ? '•••••• (leave blank to keep)' : ''}
                    onChange={(e) => patch({ orKey: e.target.value })}
                  />
                </label>
              )}
              {testRow('openrouter')}
            </>
          )}
        </div>
      </div>

      {anyOn && (
        <div className="mt-4 flex flex-col gap-3">
          {modelErrors.map((e) => (
            <p key={e.error} className="text-xs text-amber-700 dark:text-amber-300">
              {e.provider ? `${IMAGE_GEN_PROVIDER_LABELS[e.provider]}: ${e.error}` : e.error}
            </p>
          ))}
          <ImageGenModels
            choices={{ routes: form.routes, allowed: form.allowed }}
            onChange={(next) => patch(next)}
            offered={offered}
            on={(p) => (p === 'cloudflare' ? form.cfOn : form.orOn)}
            loaded={modelsLoaded}
            unread={unread}
            pricesPending={pricesPending}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {QUALITIES.map((q) => (
              <label key={`limit-${q}`} className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                {q === 'draft' ? 'Drafts' : 'Finals'} per project per day
                <input
                  className={glassInput}
                  aria-label={`${q === 'draft' ? 'Drafts' : 'Finals'} per project per day`}
                  type="number"
                  min={0}
                  max={IMAGE_GEN_MAX_DAILY_LIMIT}
                  value={form.limits[q]}
                  onChange={(e) => patch({ limits: { ...form.limits, [q]: e.target.value } })}
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </fieldset>
  );
});

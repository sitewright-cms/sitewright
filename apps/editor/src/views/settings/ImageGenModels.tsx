import { useState } from 'react';
import {
  IMAGE_GEN_DEFAULT_ROUTES,
  IMAGE_GEN_MAX_ALLOWED_MODELS,
  IMAGE_GEN_PROVIDER_LABELS,
  type ImageGenModelOption,
  type ImageGenProvider,
  type ImageGenQuality,
  type ImageGenRecommendation,
} from '@sitewright/schema';
import { ghostButton, glassInput, toggleInput } from '../../theme';
import { SectionHelp } from '../ui/SectionHelp';
import { byPrice, listPrice, priceLine, recommended, shortPrice } from './imageGenPrices';

/**
 * The MODEL CHOICES of AI images (System Settings → AI Assistant → AI images): the model each quality uses and the
 * other models a request may name. ★ An administrator who does not know the field chooses from a few RECOMMENDED
 * models, each saying what it is for and what an image costs; every other model of the services is one click away,
 * cheapest first. A chosen model its service no longer lists is called out, since a request for it is refused.
 */

const QUALITIES: readonly ImageGenQuality[] = ['draft', 'final'];
const QUALITY_LABEL: Record<ImageGenQuality, string> = { draft: 'Draft model', final: 'Final model' };

export interface ModelChoices {
  routes: Partial<Record<ImageGenQuality, string>>;
  allowed: string[];
}

interface Props {
  choices: ModelChoices;
  onChange: (next: Partial<ModelChoices>) => void;
  /** Every model of the services switched on. */
  offered: readonly ImageGenModelOption[];
  /** The services switched on. */
  on: (provider: ImageGenProvider) => boolean;
  /** The model lists have been read (until then nothing is said to be missing). */
  loaded: boolean;
  /** Services whose list could not be read: their models are unknown, not gone. */
  unread: ReadonlySet<ImageGenProvider>;
  /** Some prices are still being read (they are asked for again). */
  pricesPending?: boolean;
}

const providerOf = (ref: string): ImageGenProvider => ref.slice(0, ref.indexOf(':')) as ImageGenProvider;

export function ImageGenModels({ choices, onChange, offered, on, loaded, unread, pricesPending = false }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState('');
  const known = (ref: string): boolean => offered.some((m) => m.ref === ref);
  const gone = (ref: string): boolean => loaded && on(providerOf(ref)) && !unread.has(providerOf(ref)) && !known(ref);
  const allowedOn = choices.allowed.filter((ref) => on(providerOf(ref)));
  const missing = [
    ...QUALITIES.flatMap((q) => (choices.routes[q] && gone(choices.routes[q]!) ? [{ ref: choices.routes[q]!, as: `the ${q} model`, route: q }] : [])),
    ...choices.allowed.filter(gone).map((ref) => ({ ref, as: 'a model requests may name', route: null })),
  ];

  const recs = recommended(offered);
  const recRefs = new Set(recs.map((r) => r.model.ref));
  const needle = filter.trim().toLowerCase();
  // Collapsed: only the ticked ones. Open: every model the filter matches — and the ticked ones under any filter.
  const others = byPrice(
    offered.filter((m) => !recRefs.has(m.ref)),
    'final',
  ).filter((m) => choices.allowed.includes(m.ref) || (showAll && (!needle || m.label.toLowerCase().includes(needle) || m.ref.toLowerCase().includes(needle))));
  const toggle = (ref: string, checked: boolean): void => onChange({ allowed: checked ? [...choices.allowed, ref] : choices.allowed.filter((r) => r !== ref) });
  const row = (m: ImageGenModelOption, rec?: ImageGenRecommendation) => {
    const checked = choices.allowed.includes(m.ref);
    return (
      <li key={m.ref}>
        <label className="flex items-start gap-2 rounded px-2 py-1 hover:bg-slate-100/70 dark:hover:bg-white/5">
          <input
            type="checkbox"
            className={`${toggleInput} mt-0.5 shrink-0`}
            aria-label={`Allow ${m.label}`}
            checked={checked}
            disabled={!checked && allowedOn.length >= IMAGE_GEN_MAX_ALLOWED_MODELS}
            onChange={(e) => toggle(m.ref, e.target.checked)}
          />
          <span className="min-w-0">
            <span className="text-slate-700 dark:text-slate-200">
              {rec ? `${rec.star ? '★ ' : ''}${rec.pick}: ` : ''}
              {m.label}
            </span>{' '}
            · {IMAGE_GEN_PROVIDER_LABELS[m.provider]}
            {m.maxReferences > 0 ? ` · up to ${m.maxReferences} reference images` : ''}
            <span className="block">{listPrice(m)}</span>
            {rec && <span className="block text-slate-400 dark:text-slate-500">{rec.why}</span>}
          </span>
        </label>
      </li>
    );
  };

  return (
    <>
      {missing.map(({ ref, as, route }) => (
        <p key={`${as}-${ref}`} className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
          <span>
            {ref} — {as} — is no longer offered by {IMAGE_GEN_PROVIDER_LABELS[providerOf(ref)]}: a request that uses it is refused.{' '}
            {route ? 'Choose another below.' : ''}
          </span>
          {!route && (
            <button type="button" className={`${ghostButton} px-2 py-0.5 text-xs`} onClick={() => toggle(ref, false)}>
              Remove it
            </button>
          )}
        </p>
      ))}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {QUALITIES.map((q) => (
          <RouteChoice key={q} q={q} chosen={choices.routes[q]} offered={offered} cloudflareOn={on('cloudflare')} onChoose={(ref) => onChange({ routes: { ...choices.routes, [q]: ref } })} />
        ))}
      </div>

      <div className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="flex items-center gap-1.5">
          Other models a request may name ({allowedOn.length} of {IMAGE_GEN_MAX_ALLOWED_MODELS})
          <SectionHelp tip="By default every request uses the draft or the final model. Tick models here to let an agent (or a person) ask for one of them by name — for example the lettering model, for an image that needs words. A price is what the service charges for one square image at the size the quality asks for, past any free allowance. OpenRouter reports what each image really cost; the average you paid (last 90 days) covers every size and reference image, so it can differ." />
        </span>
        {pricesPending && <span>Some prices are still being read…</span>}
        {/* The few to choose from, whole; the full list opens in a box of its own below. */}
        <ul className="rounded-lg border border-slate-200/80 p-1 dark:border-slate-700/70">
          {offered.length === 0 && <li className="px-2 py-1">{loaded ? 'No models.' : 'Reading the model lists and prices…'}</li>}
          {recs.length > 0 && <li className="px-2 pt-1 font-semibold text-slate-600 dark:text-slate-300">Recommended</li>}
          {recs.map(({ rec, model }) => row(model, rec))}
          {!showAll && others.length > 0 && <li className="px-2 pt-2 font-semibold text-slate-600 dark:text-slate-300">Also allowed</li>}
          {!showAll && others.map((m) => row(m))}
        </ul>
        {offered.length > recs.length && (
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
              {showAll ? 'Hide the other models' : `Show all ${offered.length} models`}
            </button>
            {showAll && (
              <input className={`${glassInput} sm:w-64`} aria-label="Filter models" placeholder="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />
            )}
          </span>
        )}
        {showAll && (
          <ul className="max-h-80 overflow-y-auto rounded-lg border border-slate-200/80 p-1 dark:border-slate-700/70">
            <li className="px-2 pt-1 font-semibold text-slate-600 dark:text-slate-300">All other models, cheapest first</li>
            {others.map((m) => row(m))}
            {needle && !others.some((m) => !choices.allowed.includes(m.ref)) && <li className="px-2 py-1">No other model matches.</li>}
          </ul>
        )}
      </div>
    </>
  );
}

function RouteChoice({
  q,
  chosen,
  offered,
  cloudflareOn,
  onChoose,
}: {
  q: ImageGenQuality;
  chosen: string | undefined;
  offered: readonly ImageGenModelOption[];
  cloudflareOn: boolean;
  onChoose: (ref: string | undefined) => void;
}) {
  const fallbackRef = cloudflareOn ? IMAGE_GEN_DEFAULT_ROUTES[q] : undefined;
  const effectiveRef = chosen ?? fallbackRef;
  const effective = offered.find((m) => m.ref === effectiveRef);
  const recs = recommended(offered, q);
  const rec = recs.find((r) => r.model.ref === effectiveRef)?.rec;
  const fallback = offered.find((m) => m.ref === fallbackRef);
  const priced = (m: ImageGenModelOption): string => {
    const p = shortPrice(m, q);
    return p ? ` — ${p}` : '';
  };
  const defaultLabel = !fallbackRef
    ? 'Choose a model'
    : `Default — ${fallback?.label ?? fallbackRef.slice(fallbackRef.lastIndexOf('/') + 1)}${fallback ? priced(fallback) : ''}`;
  return (
    <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
      {QUALITY_LABEL[q]}
      <select className={glassInput} aria-label={QUALITY_LABEL[q]} value={chosen ?? ''} onChange={(e) => onChoose(e.target.value || undefined)}>
        <option value="">{defaultLabel}</option>
        {/* A stored choice that is not listed (gone, or its list unread) stays selectable. */}
        {chosen && !offered.some((m) => m.ref === chosen) && <option value={chosen}>{chosen}</option>}
        {recs.length > 0 && (
          <optgroup label="Recommended">
            {recs.map(({ rec: r, model }) => (
              <option key={`rec:${model.ref}`} value={model.ref}>
                {r.star ? '★ ' : ''}
                {r.pick}: {model.label}
                {priced(model)}
              </option>
            ))}
          </optgroup>
        )}
        {offered.length > 0 && (
          <optgroup label={`All ${offered.length} models, cheapest first`}>
            {byPrice(offered, q).map((m) => (
              <option key={m.ref} value={m.ref}>
                {m.label} · {IMAGE_GEN_PROVIDER_LABELS[m.provider]}
                {priced(m)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {effective && <span className="mt-1">{priceLine(effective, q)}</span>}
      {rec && (
        <span className="mt-0.5 text-slate-400 dark:text-slate-500">
          {rec.pick}: {rec.why}
        </span>
      )}
    </label>
  );
}

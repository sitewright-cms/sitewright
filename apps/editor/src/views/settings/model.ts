import type { CorporateIdentity, SettingsBundle, WebsiteSettings } from '../../api';
import { DEFAULT_BRAND_COLORS, MANDATORY_COLOR_TOKENS, type JsonValue, type NavEffect, type ButtonEffect, type ButtonAccent, type ButtonDefaultShape, type PreloaderEffect, type StickyHeaderMode, normalizeStickyHeader, type WebsiteEffects, type ShopChannel, type ShopChannelField, type ShopCurrency, type ShopFieldType, type ShopMarket, SHOP_CHOICE_FIELD_TYPES, SHOP_OPTIONS_KEY_SUFFIX, type Consent, type ConsentIntegration, ConsentIntegrationSchema, type WebsiteStatistics, DEFAULT_SECURITY_TXT_EXPIRY_YEARS, type SecurityTxtExpiryYears } from '@sitewright/schema';
import { pageDataObject } from '../../lib/page-data';

const MANDATORY_COLOR_SET = new Set<string>(MANDATORY_COLOR_TOKENS);

/** Updater passed to the section components. */
export type Patch = (p: Partial<SettingsForm>) => void;

// Rows carry a stable `id` so list editors can key on identity (not index) — index
// keys mis-animate and can show a stale value when a middle row is removed.
export interface KeyedPair {
  id: string;
  key: string;
  value: string;
}
export interface KeyedStr {
  id: string;
  value: string;
}
/** A social profile row: link + display name + icon (Lucide name or `brand:<slug>`). */
export interface KeyedSocial {
  id: string;
  link: string;
  name: string;
  icon: string;
}
export interface KeyedRedirect {
  id: string;
  from: string;
  to: string;
  status: number;
}

/** One project-translation row: an identifier `key` + its per-locale cells (`{ en: "…", de: "…" }`). */
export interface TranslationRow {
  id: string;
  key: string;
  cells: Record<string, string>;
}

/**
 * A MINI SHOP submission channel as edited in the form — a FLAT row holding every kind's fields; only
 * the ones relevant to `kind` are surfaced + persisted (the rest stay blank). Mirrors the schema's
 * `ShopChannel` discriminated union (whatsapp/mailto/payment/form).
 */
/**
 * Minor units → the major-unit string a merchant types.
 *
 * ★ The editor speaks in major units throughout. The schema stores integer minor units because that
 * is what a payment provider charges, but a merchant setting a shipping fee should never have to do
 * that arithmetic — and a field that silently wanted cents would produce a €499 delivery charge.
 */
export function minorToMajor(minor: number, currencyCode?: string): string {
  const places = minorPlaces(currencyCode);
  return (minor / 10 ** places).toFixed(places);
}

/** Major-unit string → integer minor units, or undefined when blank/unparseable. */
export function majorToMinor(value: string, currencyCode?: string): number | undefined {
  const raw = value.trim();
  if (raw === '') return undefined;
  if (!/^\d+(\.\d+)?$/.test(raw)) return undefined;
  const places = minorPlaces(currencyCode);
  // Rounded rather than truncated: a merchant typing 4.999 means five, not four-ninety-nine.
  return Math.round(Number(raw) * 10 ** places);
}

/** Decimal places for a currency. Mirrors the ISO exponent the server charges in. */
export function minorPlaces(currencyCode?: string): number {
  const zero = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'XOF', 'XAF', 'XPF', 'BIF', 'DJF', 'GNF', 'KMF', 'PYG', 'RWF', 'UGX', 'VUV']);
  const three = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
  const c = (currencyCode ?? '').toUpperCase();
  if (zero.has(c)) return 0;
  if (three.has(c)) return 3;
  return 2;
}

export interface KeyedShopChannel {
  id: string;
  kind: ShopChannel['kind'];
  /** Stable key — the channel's display LABEL is translatable, edited in Translations & Labels under `shop.<key>`. */
  key: string;
  number: string; // whatsapp
  intro: string; // whatsapp
  email: string; // mailto
  subject: string; // mailto
  urlTemplate: string; // payment
  provider: string; // payment ('' | paypal | stripe | custom)
  /** checkout: which stored gateway processes it. Resolved server-side; never emitted to the page. */
  gatewayId: string;
  /** checkout: where the buyer lands after paying / after abandoning. Same-site PATHS, never URLs. */
  returnPath: string;
  cancelPath: string;
  /** checkout: require a proof-of-work solve, as a contact form can. */
  pow: boolean;
  /** form: require a captcha solve, exactly as a contact form can. */
  captcha: boolean;
  /** Buyer-input fields collected in the cart. whatsapp/mailto append them to the deep link; the
   *  `form` channel POSTs them, and the managed order Form is provisioned from this same list. */
  fields: KeyedShopField[];
}

/** A buyer-input order field as edited in the form — mirrors schema `ShopChannelField`, with a stable row id. */
export interface KeyedShopField {
  id: string;
  /** Stable key — the field's display LABEL is translatable, edited in Translations & Labels under `shop.<key>`. */
  key: string;
  type: ShopFieldType;
  required: boolean;
}

/** A security.txt phone/email source: off, the Corporate Identity value (`ci`), or a value of its own. */
export type SecurityContactMode = 'off' | 'ci' | 'custom';

/** A typography slot (heading/body/custom) as edited in the form — mirrors schema `FontSlot`. */
export interface FontSlotForm {
  source: 'system' | 'asset';
  family: string;
  weight: number;
  /** For `source: 'asset'`: the `kind:'font'` media asset id. */
  assetId?: string;
}
/** A custom named slot row → a `font-<name>` utility. `name` is a CSS-ident slug. */
export interface NamedSlotForm {
  id: string;
  name: string;
  slot: FontSlotForm;
}
/** Platform defaults applied when a project has no typography configured yet. */
export const DEFAULT_HEADING: FontSlotForm = { source: 'system', family: 'serif', weight: 700 };
export const DEFAULT_BODY: FontSlotForm = { source: 'system', family: 'sans-serif', weight: 400 };

// A monotonic counter — unique-per-session ids for React keys. (Not crypto.randomUUID:
// that's only defined in a secure context, so it's absent over plain-HTTP previews.)
let rowSeq = 0;
const rowId = (): string => `row-${rowSeq++}`;

/** Flat, fully-controlled editable form model for the Settings surface. */
export interface SettingsForm {
  // identity — basics
  name: string;
  legalName: string;
  shortName: string;
  slogan: string;
  description: string;
  businessType: string;
  // identity — assets
  logo: string;
  logoLight: string;
  logoDark: string;
  icon: string;
  image: string;
  // identity — contact + location
  email: string;
  telephone: string;
  street: string;
  locality: string;
  region: string;
  country: string;
  postalCode: string;
  latitude: string;
  longitude: string;
  mapUrl: string;
  bookingUrl: string;
  social: KeyedSocial[];
  // identity — brand tokens
  colors: KeyedPair[];
  fonts: KeyedPair[];
  /** Free-form CSS custom properties (`identity.cssTokens`) → `--sw-<key>`: gradients, shadows, easings. */
  cssTokens: KeyedPair[];
  // identity — typography slots (heading + body font + weight), custom named slots, + self-hosted fonts
  heading: FontSlotForm;
  body: FontSlotForm;
  named: NamedSlotForm[];
  // website
  siteUrl: string;
  /** IANA time zone scheduled times are set and read in ('' = each editor's browser). */
  timeZone: string;
  /** website.dailyRebuild.at — "HH:MM" on the site's clock, '' = no daily rebuild. */
  dailyRebuildAt: string;
  /** website.scheduleFailureMails — mail the project's people when a scheduled deploy fails; default true. */
  scheduleFailureMails: boolean;
  jsonDataUrl: string;
  /** Editable JSON object → {{ website.data.* }}. */
  data: JsonValue;
  criticalCss: string;
  head: string;
  scripts: string;
  // validated skeleton slots (Handlebars partials)
  mainNav: string;
  sidebarLeft: string;
  sidebarRight: string;
  footer: string;
  bottom: string;
  // nav/button/preloader effect schemes ('none' = off / custom code) → website.effects
  navEffect: 'none' | NavEffect;
  buttonEffect: 'none' | ButtonEffect;
  // site-wide DEFAULT button accent + shape ('' = baseline: secondary accent / rounded shape) → website.effects
  buttonAccent: '' | ButtonAccent;
  buttonShape: '' | ButtonDefaultShape;
  preloaderEffect: 'none' | PreloaderEffect;
  backToTop: boolean;
  // sticky/fixed top-header mode ('none' = static header) → website.effects.stickyHeader
  stickyHeader: 'none' | StickyHeaderMode;
  // site-wide scrollspy: highlight the main/mobile nav link whose in-page section is in view → website.effects.scrollSpy
  scrollSpy: boolean;
  // custom effect code (the "None / Custom Code" slots) → website.effects.*Code
  navCode: string;
  buttonCode: string;
  preloaderCode: string;
  /** Opt-in platform backdrop behind CUSTOM preloader markup (built-ins always have one). */
  preloaderBackdrop: boolean;
  // opt-in light/dark themes (website.enableThemes / defaultTheme)
  enableThemes: boolean;
  defaultTheme: 'auto' | 'light' | 'dark';
  // site-wide content width (website.containerWidth); '' = platform default (1200px)
  containerWidth: string;
  // image delivery format for {{sw-image}} (website.imageDelivery); '' = inherit the instance default
  imageDelivery: '' | 'webp' | 'avif';
  // cap uploaded image originals to this width (website.imageUploadCap); '' = uncapped
  imageUploadCap: string;
  redirects: KeyedRedirect[];
  // security.txt (website.security): opt-in RFC 9116 file at .well-known/security.txt. The contacts are
  // SELECTED from what the project already holds (a page + Corporate Identity), never retyped here.
  securityEnabled: boolean;
  securityContactPageId: string; // '' = no page contact
  /** A custom Contact URL, used when no contact page is chosen. */
  securityContactUrl: string;
  /** Phone contact: none, the Corporate Identity number, or a number typed for security.txt alone. */
  securityPhoneMode: SecurityContactMode;
  securityPhone: string;
  securityEmailMode: SecurityContactMode;
  securityEmail: string;
  securityExpiryYears: SecurityTxtExpiryYears;
  /** Policy / Acknowledgments: a page of this site (wins) or a typed URL. */
  securityPolicyPageId: string;
  securityPolicyUrl: string;
  securityAcknowledgmentsPageId: string;
  securityAcknowledgmentsUrl: string;
  // mini shop (website.shop): master switch + currency FORMATTING + submission channels. The cart's
  // display TEXT (labels, currency symbol/code, channel/field labels) is translatable → Translations & Labels.
  shopEnabled: boolean;
  shopCurrencyPosition: 'before' | 'after';
  shopCurrencyDecimals: string;
  /** ISO-4217 SETTLEMENT currency — required once a checkout channel exists. Distinct from the
   *  translatable display code; see the schema note on ShopCurrencySchema.code. */
  shopCurrencyCode: string;
  /** Shipping, in MAJOR units as typed; converted on save. Blank = no shipping charge. */
  shopShippingFlat: string;
  shopShippingFreeOver: string;
  /** Tax as a percentage as typed (19 = 19%); converted to basis points on save. Blank = no tax line. */
  shopTaxRate: string;
  shopTaxMode: 'inclusive' | 'exclusive';
  /** False ships NO platform cart CSS — the escape hatch for a fully-forked drawer. */
  shopPlatformCartStyles: boolean;
  shopChannels: KeyedShopChannel[];
  /**
   * website.shop.markets — preserved verbatim through the form so a settings save never drops them
   * (they are set via API/MCP until the Markets board lands). Empty = a shop without markets.
   */
  shopMarkets: ShopMarket[];
  // CONSENT MANAGER (website.consent): preserved verbatim through the form so a settings save never drops
  // it. PR2 ships the engine; the dedicated config panel + enable toggle land in a later PR (set via API/MCP
  // until then). The reserved consent_* translation rows surface when `consent.enabled` is true.
  consent?: Consent;
  /** BUILT-IN STATISTICS (website.statistics) — switched from the Analytics tile. Off when unset. */
  statisticsEnabled: boolean;
  /** website.search.foldDiacritics — default true when unset. */
  searchFoldDiacritics: boolean;
  /** website.installable — browsers may offer to install the site as an app; default true when unset. */
  installable: boolean;
  // localization
  defaultLocale: string;
  locales: KeyedStr[];
  /** Project i18n message catalog (website.translations) → editable key × locale rows. */
  translations: TranslationRow[];
}

const recordToPairs = (r: Record<string, string> | undefined): KeyedPair[] =>
  Object.entries(r ?? {}).map(([k, v]) => ({ id: rowId(), key: k, value: String(v) }));

/**
 * Brand colors → editable rows with the MANDATORY tokens ALWAYS present and FIRST (filled from
 * {@link DEFAULT_BRAND_COLORS} when a project hasn't set one yet), followed by any custom colors.
 * Keeps the settings page's fixed color rows populated regardless of the stored value.
 */
const colorsToPairs = (r: Record<string, string> | undefined): KeyedPair[] => {
  const rec = r ?? {};
  const valueOf = (k: string): string | undefined => Object.entries(rec).find(([rk]) => rk === k)?.[1];
  const mandatory = Object.entries(DEFAULT_BRAND_COLORS).map(([key, def]) => ({ id: rowId(), key, value: valueOf(key) ?? def }));
  const custom = Object.entries(rec)
    .filter(([k]) => !MANDATORY_COLOR_SET.has(k))
    .map(([k, v]) => ({ id: rowId(), key: k, value: String(v) }));
  return [...mandatory, ...custom];
};

const strsToKeyed = (items: string[] | undefined): KeyedStr[] => (items ?? []).map((value) => ({ id: rowId(), value }));

/** website.translations (`key → { locale → string }`) → editable rows. Sorted alphabetically by key so the
 *  operator catalog reads A→Z on load; rows are held in component state afterward, so editing a key or
 *  adding a row never live-re-sorts (new rows append and stay put, dotted keys cluster by scope). */
const translationsToRows = (t: Record<string, Record<string, string>> | undefined): TranslationRow[] =>
  Object.entries(t ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, cells]) => ({ id: rowId(), key, cells: { ...cells } }));

/**
 * Editable rows → website.translations, dropping blank/dangerous keys, blank/whitespace-only cells, and
 * cells for any locale NOT in `localeSet` (self-heals after a locale removal). A key left with no cell
 * is omitted entirely. Mirrors the server-side {@link setTranslationCell}/{@link pruneTranslationsLocale}.
 */
const rowsToTranslations = (
  rows: TranslationRow[],
  localeSet: ReadonlySet<string>,
): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = {};
  for (const { key, cells } of rows) {
    const k = key.trim();
    if (!k || DANGEROUS_KEYS.has(k)) continue;
    const cellOut: Record<string, string> = {};
    for (const [loc, val] of Object.entries(cells)) {
      if (!loc || DANGEROUS_KEYS.has(loc) || !localeSet.has(loc) || val.trim() === '') continue;
      // eslint-disable-next-line security/detect-object-injection -- loc guarded (non-dangerous, in localeSet); fresh local object
      cellOut[loc] = val;
    }
    // eslint-disable-next-line security/detect-object-injection -- k guarded above; written to a fresh local object
    if (Object.keys(cellOut).length) out[k] = cellOut;
  }
  return out;
};

// Prototype-pollution keys are rejected server-side (safeRecord); mirror the guard
// client-side so they're dropped before the PUT (defense-in-depth).
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const pairsToRecord = (pairs: KeyedPair[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const { key, value } of pairs) {
    const k = key.trim();
    // Skip blank values: an emptied token is "unset", not a (schema-invalid) empty color/font.
    // For a cleared MANDATORY color this means the server's fill-missing restores its default.
    if (!k || DANGEROUS_KEYS.has(k) || !value.trim()) continue;
    // eslint-disable-next-line security/detect-object-injection -- k is a user token name, guarded above, written to a fresh local object only
    out[k] = value;
  }
  return out;
};

/** Normalizes a font slot for persistence — non-empty family, `assetId` only for `asset` slots. */
const cleanSlot = (s: FontSlotForm): FontSlotForm => ({
  source: s.source,
  family: s.family.trim() || 'sans-serif',
  weight: s.weight,
  ...(s.source === 'asset' && s.assetId ? { assetId: s.assetId } : {}),
});

/**
 * Whether a FORM slot (`a`) equals a DEFAULT constant (`b`) — so unchanged defaults aren't
 * persisted. Directional: `a` is the (possibly whitespace-padded) form value, `b` the trimmed,
 * fontId-less default constant. Always call as `slotEqual(form.slot, DEFAULT_x)`.
 */
const slotEqual = (a: FontSlotForm, b: FontSlotForm): boolean =>
  a.source === b.source && a.family.trim() === b.family && a.weight === b.weight && !a.assetId;

/** Hydrate the editable form from a settings bundle (empties for absent optionals). */
export function toForm(bundle: SettingsBundle): SettingsForm {
  const id = bundle.identity;
  const w = bundle.website;
  return {
    name: id.name ?? '',
    legalName: id.legalName ?? '',
    shortName: id.shortName ?? '',
    slogan: id.slogan ?? '',
    description: id.description ?? '',
    businessType: id.businessType ?? '',
    logo: id.logo ?? '',
    logoLight: id.logoLight ?? '',
    logoDark: id.logoDark ?? '',
    icon: id.icon ?? '',
    image: id.image ?? '',
    email: id.email ?? '',
    telephone: id.telephone ?? '',
    street: id.address?.street ?? '',
    locality: id.address?.locality ?? '',
    region: id.address?.region ?? '',
    country: id.address?.country ?? '',
    postalCode: id.address?.postalCode ?? '',
    latitude: id.geo?.latitude ?? '',
    longitude: id.geo?.longitude ?? '',
    mapUrl: id.mapUrl ?? '',
    bookingUrl: id.bookingUrl ?? '',
    social: (id.social ?? []).map((s) => ({ id: rowId(), link: s.link, name: s.name ?? '', icon: s.icon ?? '' })),
    colors: colorsToPairs(id.colors),
    fonts: recordToPairs(id.typography?.fontFamilies),
    cssTokens: recordToPairs(id.cssTokens),
    heading: { ...DEFAULT_HEADING, ...id.typography?.heading },
    body: { ...DEFAULT_BODY, ...id.typography?.body },
    named: Object.entries(id.typography?.named ?? {}).map(([name, slot]) => ({ id: rowId(), name, slot: { ...slot } })),
    siteUrl: w?.siteUrl ?? '',
    timeZone: w?.timeZone ?? '',
    dailyRebuildAt: w?.dailyRebuild?.at ?? '',
    scheduleFailureMails: w?.scheduleFailureMails !== false, // ON by default; only an explicit `false` turns it off
    jsonDataUrl: w?.jsonDataUrl ?? '',
    data: (w?.data as JsonValue | undefined) ?? {},
    criticalCss: w?.criticalCss ?? '',
    head: w?.head ?? '',
    scripts: w?.scripts ?? '',
    mainNav: w?.mainNav ?? '',
    sidebarLeft: w?.sidebarLeft ?? '',
    sidebarRight: w?.sidebarRight ?? '',
    footer: w?.footer ?? '',
    bottom: w?.bottom ?? '',
    navEffect: w?.effects?.navEffect ?? 'none',
    buttonEffect: w?.effects?.buttonEffect ?? 'none',
    buttonAccent: w?.effects?.buttonAccent ?? '',
    buttonShape: w?.effects?.buttonShape ?? '',
    preloaderEffect: w?.effects?.preloaderEffect ?? 'none',
    backToTop: w?.effects?.backToTop !== false, // ON by default; only an explicit `false` disables it
    // NORMALIZED on load: a retired stored value (`shrink`) has no matching <option>, so the picker
    // would silently render the first one and misreport the site's actual mode. Resolving it here shows
    // the mode it really behaves as (pinned) and quietly migrates the value on the next save.
    stickyHeader: normalizeStickyHeader(w?.effects?.stickyHeader) ?? 'none',
    scrollSpy: w?.effects?.scrollSpy === true, // OFF by default; only an explicit `true` enables it
    navCode: w?.effects?.navCode ?? '',
    buttonCode: w?.effects?.buttonCode ?? '',
    preloaderCode: w?.effects?.preloaderCode ?? '',
    preloaderBackdrop: w?.effects?.preloaderBackdrop ?? false,
    enableThemes: w?.enableThemes === true,
    consent: w?.consent,
    statisticsEnabled: w?.statistics?.enabled === true,
    searchFoldDiacritics: w?.search?.foldDiacritics !== false,
    installable: w?.installable !== false, // ON by default; only an explicit `false` turns it off
    defaultTheme: w?.defaultTheme ?? 'auto',
    containerWidth: w?.containerWidth ?? '',
    imageDelivery: w?.imageDelivery ?? '',
    imageUploadCap: w?.imageUploadCap != null ? String(w.imageUploadCap) : '',
    redirects: (w?.redirects ?? []).map((r) => ({ id: rowId(), from: r.from, to: r.to, status: r.status })),
    securityEnabled: w?.security?.enabled === true,
    securityContactPageId: w?.security?.contactPageId ?? '',
    securityContactUrl: w?.security?.contactUrl ?? '',
    // A value of its own wins over the company one, exactly as the publish resolves it.
    securityPhoneMode: w?.security?.phone ? 'custom' : w?.security?.usePhone === true ? 'ci' : 'off',
    securityPhone: w?.security?.phone ?? '',
    securityEmailMode: w?.security?.email ? 'custom' : w?.security?.useEmail === true ? 'ci' : 'off',
    securityEmail: w?.security?.email ?? '',
    securityExpiryYears: w?.security?.expiryYears ?? DEFAULT_SECURITY_TXT_EXPIRY_YEARS,
    securityPolicyPageId: w?.security?.policyPageId ?? '',
    securityPolicyUrl: w?.security?.policyUrl ?? '',
    securityAcknowledgmentsPageId: w?.security?.acknowledgmentsPageId ?? '',
    securityAcknowledgmentsUrl: w?.security?.acknowledgmentsUrl ?? '',
    shopEnabled: w?.shop?.enabled === true,
    shopCurrencyPosition: w?.shop?.currency?.position ?? 'before',
    shopCurrencyDecimals: w?.shop?.currency?.decimals != null ? String(w.shop.currency.decimals) : '2',
    shopCurrencyCode: w?.shop?.currency?.code ?? '',
    // Shown in MAJOR units because that is how a merchant thinks about a shipping charge; the minor
    // units the schema stores are an implementation detail they should never have to do arithmetic in.
    shopShippingFlat: w?.shop?.pricing?.shipping?.flatMinor != null ? minorToMajor(w.shop.pricing.shipping.flatMinor, w?.shop?.currency?.code) : '',
    shopShippingFreeOver: w?.shop?.pricing?.shipping?.freeOverMinor != null ? minorToMajor(w.shop.pricing.shipping.freeOverMinor, w?.shop?.currency?.code) : '',
    shopTaxRate: w?.shop?.pricing?.tax?.rateBp != null ? String(w.shop.pricing.tax.rateBp / 100) : '',
    shopTaxMode: w?.shop?.pricing?.tax?.mode ?? 'inclusive',
    shopPlatformCartStyles: w?.shop?.platformCartStyles !== false,
    shopMarkets: w?.shop?.markets ?? [],
    shopChannels: (w?.shop?.channels ?? []).map((c) => ({
      id: rowId(),
      kind: c.kind,
      key: c.key ?? '',
      number: c.kind === 'whatsapp' ? c.number : '',
      intro: c.kind === 'whatsapp' ? c.intro ?? '' : '',
      // `email`/`subject` are shared by mailto (a deep link) and form (a server-side send).
      email: c.kind === 'mailto' || c.kind === 'form' || c.kind === 'checkout' ? c.email ?? '' : '',
      subject: c.kind === 'mailto' || c.kind === 'form' || c.kind === 'checkout' ? c.subject ?? '' : '',
      urlTemplate: c.kind === 'payment' ? c.urlTemplate : '',
      provider: c.kind === 'payment' ? c.provider ?? '' : '',
      gatewayId: c.kind === 'checkout' ? c.gatewayId : '',
      returnPath: c.kind === 'checkout' ? c.returnPath ?? '' : '',
      cancelPath: c.kind === 'checkout' ? c.cancelPath ?? '' : '',
      pow: c.kind === 'checkout' ? c.pow === true : false,
      // `email`/`subject`/`captcha` are shared by mailto, form and checkout.
      captcha: c.kind === 'form' || c.kind === 'checkout' ? c.captcha === true : false,
      fields: c.kind !== 'payment' ? (c.fields ?? []).map(shopFieldToForm) : [],
    })),
    defaultLocale: bundle.settings.defaultLocale ?? 'en',
    locales: strsToKeyed(bundle.settings.locales ?? ['en']),
    translations: translationsToRows(w?.translations),
  };
}

/** Currency decimals: empty/non-numeric → 2 (schema default); else a truncated, [0,4]-clamped integer. */
function decimalsOf(raw: string): number {
  const n = Number(raw.trim());
  return raw.trim() && Number.isFinite(n) ? Math.max(0, Math.min(4, Math.trunc(n))) : 2;
}

/** Map a stored order field into an editable row (with a stable id; type defaults applied by the schema). */
function shopFieldToForm(f: ShopChannelField): KeyedShopField {
  return { id: rowId(), key: f.key, type: f.type, required: f.required ?? false };
}

/** Map editable order-field rows to schema `ShopChannelField`s, dropping keyless rows + trimming. */
function formFieldsToShop(fields: KeyedShopField[]): ShopChannelField[] {
  return fields
    .filter((f) => f.key.trim())
    .map((f) => ({ key: f.key.trim(), type: f.type, ...(f.required ? { required: true } : {}) }));
}

/** Build a `ShopChannel` from a form row, dropping the row when its `key` or required config field is blank. */
function formChannelToShop(c: KeyedShopChannel): ShopChannel | null {
  const key = c.key.trim();
  if (!key) return null; // a channel needs a stable key (its label lives in the catalog under shop.<key>)
  if (c.kind === 'whatsapp') {
    const fields = formFieldsToShop(c.fields);
    return c.number.trim()
      ? { kind: 'whatsapp', key, number: c.number.trim(), ...(c.intro.trim() ? { intro: c.intro.trim() } : {}), ...(fields.length ? { fields } : {}) }
      : null;
  }
  if (c.kind === 'mailto') {
    const fields = formFieldsToShop(c.fields);
    return c.email.trim()
      ? { kind: 'mailto', key, email: c.email.trim(), ...(c.subject.trim() ? { subject: c.subject.trim() } : {}), ...(fields.length ? { fields } : {}) }
      : null;
  }
  if (c.kind === 'payment') {
    // A legacy `stripe` (offered by an earlier UI) folds to `custom` — Stripe Payment Links are fixed-amount.
    const provider = c.provider.trim() === 'stripe' ? 'custom' : c.provider.trim();
    return c.urlTemplate.trim()
      ? {
          kind: 'payment',
          key,
          urlTemplate: c.urlTemplate.trim(),
          ...(provider === 'paypal' || provider === 'custom' ? { provider } : {}),
        }
      : null;
  }
  if (c.kind === 'checkout') {
    // A CHECKOUT needs a gateway and an address: the gateway is what takes the money, the address is
    // where the order lands. Without either it is a button that cannot work, so the row is dropped
    // rather than persisted as a dead checkout — which looks identical to a working one.
    const gatewayId = c.gatewayId.trim();
    const email = c.email.trim();
    if (!gatewayId || !email) return null;
    const fields = formFieldsToShop(c.fields);
    return {
      kind: 'checkout',
      key,
      gatewayId,
      email,
      ...(c.subject.trim() ? { subject: c.subject.trim() } : {}),
      ...(c.returnPath.trim() ? { returnPath: c.returnPath.trim() } : {}),
      ...(c.cancelPath.trim() ? { cancelPath: c.cancelPath.trim() } : {}),
      captcha: c.captcha === true,
      pow: c.pow === true,
      ...(fields.length ? { fields } : {}),
    };
  }
  // FORM: an address is what makes it dispatchable now. A row that still carries only a legacy
  // formId is preserved rather than dropped — dropping it would silently delete a working channel
  // from a project that has not been re-saved since the shape changed.
  if (c.email.trim()) {
    return {
      kind: 'form',
      key,
      email: c.email.trim(),
      ...(c.subject.trim() ? { subject: c.subject.trim() } : {}),
      // Always present: `.default(false)` makes it a REQUIRED output field on the schema, so omitting
      // it here would not type-check against ShopChannel even though the parser would fill it in.
      captcha: c.captcha,
      ...(formFieldsToShop(c.fields).length ? { fields: formFieldsToShop(c.fields) } : {}),
    };
  }
  return null; // a form channel with no address is not dispatchable
}

const trimmed = (s: string): string | undefined => (s.trim() ? s.trim() : undefined);
const put = <T extends object, K extends string, V>(obj: T, key: K, value: V | undefined): T =>
  value === undefined ? obj : ({ ...obj, [key]: value } as T);

/**
 * Drop incomplete integration rows the editor can produce (a half-filled row would 400 the save) and omit
 * an empty list, so the consent the editor emits always validates against ConsentIntegrationSchema; every
 * other consent field is preserved verbatim. (`integrations: undefined` is JSON-dropped + toEqual-ignored.)
 */
function cleanConsent(c: Consent): Consent {
  // A row the API would reject (half-filled in the editor) is dropped so the save validates; a complete one is
  // kept. The schema itself decides, so a preset added on the server can never be dropped here by a stale
  // per-preset check — the editor once deleted every non-Google analytics row an agent had set up.
  const ok = (it: ConsentIntegration): boolean => !!it.name && ConsentIntegrationSchema.safeParse(it).success;
  const ints = (c.integrations ?? []).filter(ok);
  return { ...c, integrations: ints.length ? ints : undefined };
}

/** `website.*` fields with no editor surface (set via MCP/API), carried through a save untouched. */
const UNEDITED_WEBSITE_FIELDS = ['dataFiles', 'cspOrigins'] as const satisfies readonly (keyof WebsiteSettings)[];
function carriedWebsiteFields(website: WebsiteSettings | undefined): Partial<WebsiteSettings> {
  const out: Partial<WebsiteSettings> = {};
  for (const key of UNEDITED_WEBSITE_FIELDS) {
    // eslint-disable-next-line security/detect-object-injection -- key is from a constant list
    if (website?.[key] !== undefined) Object.assign(out, { [key]: website[key] });
  }
  return out;
}

/**
 * Assemble a settings bundle from the form, omitting empty optionals. `base` is the
 * originally-loaded bundle: fields the form does NOT surface (spacing, radii,
 * typography.scale — e.g. set via the CLI/MCP) are carried through so a GUI save
 * never silently drops them.
 */

export function toBundle(form: SettingsForm, base?: SettingsBundle): SettingsBundle {
  const baseId = base?.identity;
  let identity: CorporateIdentity = { name: form.name.trim() || 'Untitled', colors: pairsToRecord(form.colors) };
  identity = put(identity, 'legalName', trimmed(form.legalName));
  identity = put(identity, 'shortName', trimmed(form.shortName));
  identity = put(identity, 'slogan', trimmed(form.slogan));
  identity = put(identity, 'description', trimmed(form.description));
  identity = put(identity, 'businessType', trimmed(form.businessType));
  identity = put(identity, 'logo', trimmed(form.logo));
  identity = put(identity, 'logoLight', trimmed(form.logoLight));
  identity = put(identity, 'logoDark', trimmed(form.logoDark));
  identity = put(identity, 'icon', trimmed(form.icon));
  identity = put(identity, 'image', trimmed(form.image));
  identity = put(identity, 'email', trimmed(form.email));
  identity = put(identity, 'telephone', trimmed(form.telephone));

  const address = stripEmpty({
    street: trimmed(form.street),
    locality: trimmed(form.locality),
    region: trimmed(form.region),
    country: trimmed(form.country),
    postalCode: trimmed(form.postalCode),
  });
  if (address) identity = put(identity, 'address', address);
  if (form.latitude.trim() && form.longitude.trim()) {
    identity = put(identity, 'geo', { latitude: form.latitude.trim(), longitude: form.longitude.trim() });
  }
  identity = put(identity, 'mapUrl', trimmed(form.mapUrl));
  identity = put(identity, 'bookingUrl', trimmed(form.bookingUrl));
  // Social: keep the author's order; drop rows with no link; omit empty name/icon.
  const social = form.social
    .filter((s) => s.link.trim())
    .map((s) => ({
      link: s.link.trim(),
      ...(s.name.trim() ? { name: s.name.trim() } : {}),
      ...(s.icon.trim() ? { icon: s.icon.trim() } : {}),
    }));
  if (social.length) identity = put(identity, 'social', social);

  // typography: surfaced fontFamilies + preserved scale + heading/body slots + custom named slots.
  // Only NON-default heading/body are written (the renderer applies the serif/700 + sans/400 defaults
  // when absent), so a project that never touched fonts stays minimal.
  const fonts = pairsToRecord(form.fonts);
  const scale = baseId?.typography?.scale;
  const heading = slotEqual(form.heading, DEFAULT_HEADING) ? undefined : cleanSlot(form.heading);
  const body = slotEqual(form.body, DEFAULT_BODY) ? undefined : cleanSlot(form.body);
  // Custom named slots → a `{ <slug>: FontSlot }` record (drop empty/dangerous names).
  const named: Record<string, FontSlotForm> = {};
  for (const { name, slot } of form.named) {
    // Strip a transient trailing hyphen left from typing (the schema rejects it) → a clean CSS ident.
    const k = name.trim().replace(/-+$/, '');
    if (!k || DANGEROUS_KEYS.has(k)) continue;
    // eslint-disable-next-line security/detect-object-injection -- k is a user slot name, guarded above, written to a fresh local object only
    named[k] = cleanSlot(slot);
  }
  const hasNamed = Object.keys(named).length > 0;
  // Self-hosted fonts are media assets now (referenced by a slot's `assetId`) — nothing to persist
  // here; an `asset` slot whose font was deleted from the library degrades to the family name.
  if (Object.keys(fonts).length || scale || heading || body || hasNamed) {
    identity = put(identity, 'typography', {
      fontFamilies: fonts,
      ...(scale ? { scale } : {}),
      ...(heading ? { heading } : {}),
      ...(body ? { body } : {}),
      ...(hasNamed ? { named } : {}),
    });
  }
  // Free-form `--sw-<key>` values (gradients, shadow ramps, easings) — an EDITED record, so an emptied
  // list must clear the stored one rather than fall back to `base` (which would make deletion impossible).
  const cssTokens = pairsToRecord(form.cssTokens);
  identity = put(identity, 'cssTokens', Object.keys(cssTokens).length ? cssTokens : undefined);
  // Carry through token fields the form still doesn't expose.
  identity = put(identity, 'spacing', baseId?.spacing);
  identity = put(identity, 'radii', baseId?.radii);

  // website — only include the section when something is set
  let website: WebsiteSettings | undefined;
  const redirects = form.redirects
    .filter((r) => r.from.trim() && r.to.trim())
    .map((r) => ({ from: r.from.trim(), to: r.to.trim(), status: r.status as 301 | 302 | 307 | 308 }));
  const w = stripEmpty({
    siteUrl: trimmed(form.siteUrl),
    timeZone: trimmed(form.timeZone),
    dailyRebuild: form.dailyRebuildAt ? { at: form.dailyRebuildAt } : undefined,
    jsonDataUrl: trimmed(form.jsonDataUrl),
    data: pageDataObject(form.data),
    criticalCss: trimmed(form.criticalCss),
    head: trimmed(form.head),
    scripts: trimmed(form.scripts),
    mainNav: trimmed(form.mainNav),
    sidebarLeft: trimmed(form.sidebarLeft),
    sidebarRight: trimmed(form.sidebarRight),
    footer: trimmed(form.footer),
    bottom: trimmed(form.bottom),
  });
  // mini shop: currency FORMATTING (symbol/code are translatable → catalog, not here) + channels. Emit
  // `currency` only when it deviates from the schema defaults (position 'before', decimals 2) to stay minimal.
  const shopDecimals = decimalsOf(form.shopCurrencyDecimals);
  const shopCode = form.shopCurrencyCode.trim().toUpperCase();
  const shopCurrency: ShopCurrency | undefined =
    form.shopCurrencyPosition !== 'before' || shopDecimals !== 2 || shopCode
      ? { position: form.shopCurrencyPosition, decimals: shopDecimals, ...(shopCode ? { code: shopCode } : {}) }
      : undefined;
  // Shipping + tax, converted from what the merchant typed. Each half is emitted only when it has a
  // value, so an untouched shop stays byte-identical.
  const flatMinor = majorToMinor(form.shopShippingFlat, shopCode);
  const freeOverMinor = majorToMinor(form.shopShippingFreeOver, shopCode);
  const taxPercent = form.shopTaxRate.trim();
  const rateBp = /^\d+(\.\d+)?$/.test(taxPercent) ? Math.round(Number(taxPercent) * 100) : undefined;
  const shopPricing =
    flatMinor !== undefined || rateBp !== undefined
      ? {
          ...(flatMinor !== undefined ? { shipping: { flatMinor, ...(freeOverMinor !== undefined ? { freeOverMinor } : {}) } } : {}),
          ...(rateBp !== undefined ? { tax: { rateBp, mode: form.shopTaxMode } } : {}),
        }
      : undefined;
  const shopChannels = form.shopChannels
    .map(formChannelToShop)
    .filter((c): c is ShopChannel => c !== null);
  // The master switch is part of the shop object; `enabled` is emitted only when ON (omitted = off, the
  // schema default), so a fresh/disabled shop stays minimal. The object is built when enabled OR any
  // config is present (so toggling off keeps the config but drops `enabled` → the cart is gated off).
  const shop =
    form.shopEnabled || shopCurrency || shopPricing || shopChannels.length || form.shopMarkets.length || !form.shopPlatformCartStyles
      ? {
          ...(form.shopEnabled ? { enabled: true } : {}),
          ...(shopCurrency ? { currency: shopCurrency } : {}),
          ...(shopPricing ? { pricing: shopPricing } : {}),
          // Emitted only when turned OFF: `true` is the default, and writing it would churn the
          // settings of every project that never touched the switch.
          ...(form.shopPlatformCartStyles ? {} : { platformCartStyles: false }),
          ...(shopChannels.length ? { channels: shopChannels } : {}),
          ...(form.shopMarkets.length ? { markets: form.shopMarkets } : {}),
        }
      : undefined;
  // security.txt: `enabled` is emitted only when ON (omitted = off, the schema default), but the
  // SELECTION is kept either way, so toggling the feature off and on again doesn't lose the setup.
  // Emitting the object at all is gated on there being something in it, so an untouched project
  // stays byte-identical. (`expiryYears` is emitted only when it deviates from the 5-year default.)
  // Each choice is EXCLUSIVE in the editor (a page OR a URL; off OR company OR custom), and only the
  // chosen half is written — so the stored record never carries a stale alternative the publish would
  // then have to rank.
  const securitySelection = {
    ...(form.securityContactPageId
      ? { contactPageId: form.securityContactPageId }
      : trimmed(form.securityContactUrl)
        ? { contactUrl: form.securityContactUrl.trim() }
        : {}),
    ...(form.securityPhoneMode === 'ci' ? { usePhone: true as const } : {}),
    ...(form.securityPhoneMode === 'custom' && trimmed(form.securityPhone) ? { phone: form.securityPhone.trim() } : {}),
    ...(form.securityEmailMode === 'ci' ? { useEmail: true as const } : {}),
    ...(form.securityEmailMode === 'custom' && trimmed(form.securityEmail) ? { email: form.securityEmail.trim() } : {}),
    ...(form.securityExpiryYears !== DEFAULT_SECURITY_TXT_EXPIRY_YEARS ? { expiryYears: form.securityExpiryYears } : {}),
    ...(form.securityPolicyPageId
      ? { policyPageId: form.securityPolicyPageId }
      : trimmed(form.securityPolicyUrl)
        ? { policyUrl: form.securityPolicyUrl.trim() }
        : {}),
    ...(form.securityAcknowledgmentsPageId
      ? { acknowledgmentsPageId: form.securityAcknowledgmentsPageId }
      : trimmed(form.securityAcknowledgmentsUrl)
        ? { acknowledgmentsUrl: form.securityAcknowledgmentsUrl.trim() }
        : {}),
  };
  const security =
    form.securityEnabled || Object.keys(securitySelection).length > 0
      ? { ...(form.securityEnabled ? { enabled: true as const } : {}), ...securitySelection }
      : undefined;
  // nav/button effect schemes ('none' = off, so omit them).
  const nav = form.navEffect !== 'none' ? { navEffect: form.navEffect } : {};
  const btn = form.buttonEffect !== 'none' ? { buttonEffect: form.buttonEffect } : {};
  // button accent/shape: '' = the baseline default (secondary / rounded), so omit them.
  const btnA = form.buttonAccent ? { buttonAccent: form.buttonAccent } : {};
  const btnSh = form.buttonShape ? { buttonShape: form.buttonShape } : {};
  const pre = form.preloaderEffect !== 'none' ? { preloaderEffect: form.preloaderEffect } : {};
  // back-to-top button: ON by default, so emit only the explicit OFF state (omitted = on).
  const bk = form.backToTop ? {} : { backToTop: false as const };
  // sticky/fixed top-header: 'none' = static header (the default), so omit it.
  const sticky = form.stickyHeader !== 'none' ? { stickyHeader: form.stickyHeader } : {};
  // scrollspy: OFF by default, so emit only the explicit ON state (omitted = off).
  const spy = form.scrollSpy ? { scrollSpy: true as const } : {};
  // Custom-code slots are PRESERVED even when a built-in effect is chosen (so toggling between a
  // preset and "None / Custom Code" doesn't lose the draft); render applies a code only when its
  // effect is 'none' (see websiteEffectsCustomCode). Omitted when empty.
  const navC = form.navCode.trim() ? { navCode: form.navCode } : {};
  const btnC = form.buttonCode.trim() ? { buttonCode: form.buttonCode } : {};
  const preC = form.preloaderCode.trim() ? { preloaderCode: form.preloaderCode } : {};
  // Tied to the code being present, so the flag can't linger on a site that switched to a built-in
  // effect (or cleared its code) and then read back as an opted-in setting with nothing to apply to.
  const preBd = form.preloaderCode.trim() && form.preloaderBackdrop ? { preloaderBackdrop: true } : {};
  // Annotated (not inferred): the conditional-spread chain otherwise widens into a union too complex
  // for tsc to represent. All WebsiteEffects fields are optional, so the typed target is exact.
  const mergedEffects: WebsiteEffects = { ...nav, ...btn, ...btnA, ...btnSh, ...pre, ...bk, ...sticky, ...spy, ...navC, ...btnC, ...preC, ...preBd };
  const effects = Object.keys(mergedEffects).length > 0 ? mergedEffects : undefined;
  // Opt-in light/dark themes. `enableThemes` is emitted only when ON (omitted = off, the
  // schema default); `defaultTheme` only when it deviates from 'auto' (the default) AND the
  // feature is on — so a single-theme site stays byte-identical and toggling off drops both keys.
  const themes = form.enableThemes
    ? {
        enableThemes: true as const,
        ...(form.defaultTheme !== 'auto' ? { defaultTheme: form.defaultTheme } : {}),
      }
    : undefined;
  // i18n catalog — cells are kept only for CONFIGURED locales (defaultLocale + locales), so a settings
  // save self-heals stale columns and never clobbers the catalog (it always round-trips through the form).
  const localeSet = new Set<string>([
    form.defaultLocale.trim() || 'en',
    ...form.locales.map((l) => l.value.trim()).filter(Boolean),
  ]);
  const translations = rowsToTranslations(form.translations, localeSet);
  const hasTranslations = Object.keys(translations).length > 0;
  // A non-numeric entry (`Number('abc')` → NaN) must clear the field, not send NaN (which trips the
  // server's z.number() with an opaque 400 and no inline form error).
  const capNum = form.imageUploadCap.trim() ? Number(form.imageUploadCap) : NaN;
  const imageUploadCap = Number.isFinite(capNum) ? capNum : undefined;
  const statistics: WebsiteStatistics | undefined = form.statisticsEnabled ? { enabled: true } : undefined;
  // ★ Website fields the form does not edit — set by an agent or the API — ride through from `base`. The
  // whole `website` object is REPLACED on save, so a field nobody carries is deleted by an unrelated edit:
  // that is how a GUI save used to wipe an agent's data files and extra CSP origins.
  const carried = carriedWebsiteFields(base?.website);
  if (
    w ||
    statistics ||
    Object.keys(carried).length > 0 ||
    redirects.length ||
    security ||
    shop ||
    form.consent ||
    effects ||
    themes ||
    !form.searchFoldDiacritics ||
    !form.installable ||
    !form.scheduleFailureMails ||
    hasTranslations ||
    form.containerWidth.trim() ||
    form.imageDelivery ||
    imageUploadCap !== undefined
  ) {
    website = {
      ...(w ?? {}),
      ...(redirects.length ? { redirects } : {}),
      ...(security ? { security } : {}),
      ...(shop ? { shop } : {}),
      ...(form.consent ? { consent: cleanConsent(form.consent) } : {}),
      ...(statistics ? { statistics } : {}),
      ...carried,
      // Only persisted when turned OFF: the default (fold) stays absent, so an untouched project
      // writes nothing new into website.*.
      ...(form.searchFoldDiacritics ? {} : { search: { foldDiacritics: false } }),
      // The same: only an explicit `false` is written (the default lets browsers offer the install).
      ...(form.installable ? {} : { installable: false as const }),
      // The same: only an explicit `false` is written (the default mails the project's people).
      ...(form.scheduleFailureMails ? {} : { scheduleFailureMails: false }),
      ...(effects ? { effects } : {}),
      ...(themes ?? {}),
      ...(hasTranslations ? { translations } : {}),
      // '' clears it (→ platform default); a value pins the site-wide content width.
      containerWidth: form.containerWidth.trim() || undefined,
      // '' → inherit the instance default; 'webp'|'avif' pins the {{sw-image}} delivery format.
      imageDelivery: form.imageDelivery || undefined,
      // undefined → uncapped originals; a number caps uploads to that width.
      imageUploadCap,
    };
  }

  const locales = form.locales.map((l) => l.value.trim()).filter(Boolean);
  const bundle: SettingsBundle = {
    identity,
    settings: {
      defaultLocale: form.defaultLocale.trim() || 'en',
      locales: locales.length ? locales : ['en'],
    },
  };
  return website ? { ...bundle, website } : bundle;
}

/** A fresh custom named-slot row (defaults to a system serif). */
export const newNamedSlot = (): NamedSlotForm => ({ id: rowId(), name: '', slot: { source: 'system', family: 'serif', weight: 400 } });

/** A fresh keyed row for the list editors. */
export const newPair = (): KeyedPair => ({ id: rowId(), key: '', value: '' });
export const newStr = (): KeyedStr => ({ id: rowId(), value: '' });
export const newSocial = (): KeyedSocial => ({ id: rowId(), link: '', name: '', icon: '' });
export const newRedirect = (): KeyedRedirect => ({ id: rowId(), from: '', to: '', status: 301 });
/** A fresh, empty translation row (no cells yet — the editor fills one per configured locale). */
export const newTranslationRow = (): TranslationRow => ({ id: rowId(), key: '', cells: {} });
/** A fresh shop-channel row (defaults to WhatsApp). */
export const newShopChannel = (): KeyedShopChannel => ({
  id: rowId(),
  kind: 'whatsapp',
  key: '',
  number: '',
  intro: '',
  email: '',
  subject: '',
  urlTemplate: '',
  provider: '',
  gatewayId: '',
  returnPath: '',
  cancelPath: '',
  pow: false,
  captcha: false,
  fields: [],
});

/** A fresh order-field row (defaults to a required single-line text input). */
export const newShopField = (): KeyedShopField => ({ id: rowId(), key: '', type: 'text', required: true });

/**
 * A fresh consent-integration row (defaults to a GA4 analytics tracker). The `id` is auto-generated +
 * unique (also the runtime de-dupe key) so the list editor can key React on it stably — the operator never
 * edits it. It satisfies ConsentIntegrationSchema's slug regex (`/^[a-z0-9][a-z0-9-]{0,63}$/`).
 */
export const newConsentIntegration = (): ConsentIntegration => ({ id: `int-${rowSeq++}`, name: '', category: 'analytics', preset: 'ga4' });

const SHOP_KIND_LABEL: Record<KeyedShopChannel['kind'], string> = {
  whatsapp: 'WhatsApp button',
  mailto: 'Email button',
  // ★ These two must never read alike. `payment` opens a deep link and the platform learns nothing;
  // `checkout` takes an actual payment, records a transaction and notifies the shop. Two options
  // that both say "payment" is a support ticket waiting to happen.
  payment: 'Payment link button (no processing)',
  form: 'Order-form button',
  checkout: 'Checkout button (processed payment)',
};

/**
 * The translatable LABEL keys a shop config implies — one `shop.<key>` per configured channel and order
 * field, PLUS a `shop.<key>.options` row for every CHOICE field (select/radio), which holds that field's
 * comma-separated choices. The editor surfaces these as ghost rows in Translations & Labels so the operator
 * can fill the text (per locale) without hand-typing the keys — and so the choices localize like everything
 * else. Deduped by key (a field key reused across channels — e.g. `name` — is one row); blank keys skipped.
 * The cart resolves both at render via `shop.<key>` / `shop.<key>.options`.
 */
export function shopLabelKeys(channels: KeyedShopChannel[]): Array<{ key: string; label: string; default: string }> {
  const byKey = new Map<string, { key: string; label: string; default: string }>();
  const add = (key: string, label: string) => {
    if (!byKey.has(key)) byKey.set(key, { key, label, default: '' });
  };
  for (const c of channels) {
    const ck = c.key.trim();
    if (ck) add(`shop.${ck}`, SHOP_KIND_LABEL[c.kind]);
    for (const f of c.fields) {
      const fk = f.key.trim();
      if (!fk) continue;
      add(`shop.${fk}`, 'Order field');
      // A choice field is useless without its options, so the row is offered the moment the type is picked.
      // The label doubles as the how-to: this is the only place the CSV format is explained.
      if ((SHOP_CHOICE_FIELD_TYPES as readonly string[]).includes(f.type)) {
        add(`shop.${fk}${SHOP_OPTIONS_KEY_SUFFIX}`, 'Order field choices — comma-separated, e.g. Small, Medium, Large');
      }
    }
  }
  return [...byKey.values()];
}

/** Returns the object only if at least one value is defined, else undefined. */
function stripEmpty<T extends Record<string, unknown>>(obj: T): T | undefined {
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

import { describe, it, expect } from 'vitest';
import { DEFAULT_BRAND_COLORS, MANDATORY_COLOR_TOKENS } from '@sitewright/schema';
import { toForm, toBundle, newShopChannel, newShopField, shopLabelKeys, newConsentIntegration } from '../src/views/settings/model';
import type { SettingsBundle } from '../src/api';

const full: SettingsBundle = {
  identity: {
    name: 'Acme',
    legalName: 'Acme Inc.',
    shortName: 'Acme',
    slogan: 'Build',
    description: 'Maker of things',
    businessType: 'Organization',
    logo: '/logo.svg',
    icon: '/icon.png',
    image: '/og.png',
    email: 'hi@acme.test',
    telephone: '+1 555',
    address: { street: '1 Main', locality: 'Town', region: 'CA', country: 'US', postalCode: '90001' },
    geo: { latitude: '34.0', longitude: '-118.2' },
    mapUrl: 'https://www.google.com/maps/embed?pb=test',
    bookingUrl: 'https://calendly.com/acme/intro',
    social: [{ link: 'https://x.com/acme', name: 'X', icon: 'brand:x' }],
    // All six mandatory tokens set to non-default values, so the round-trip proves explicit
    // values survive (and aren't clobbered by the fill-missing defaults).
    colors: { primary: '#0a7', secondary: '#0bd', accent: '#f50', neutral: '#123', 'base-100': '#fefefe', 'base-content': '#111' },
    typography: { fontFamilies: { body: 'Inter' } },
    cssTokens: { 'grad-hero': 'linear-gradient(135deg,#06f,#0cf)', z1: '0 2px 5px rgba(0,0,0,.2)' },
  },
  website: {
    siteUrl: 'https://acme.com',
    timeZone: 'Europe/Berlin',
    jsonDataUrl: 'https://api.acme.com/data.json',
    data: { hero: { headline: 'Hi' }, tags: ['a', 'b'] },
    criticalCss: '.hero{}',
    head: '<meta>',
    scripts: '<script></script>',
    mainNav: '<nav class="navbar">{{ company.name }}</nav>',
    sidebarLeft: '<aside class="menu">l</aside>',
    sidebarRight: '<aside class="menu">r</aside>',
    footer: '<footer class="footer">f</footer>',
    bottom: '<div class="modal">b</div>',
    redirects: [{ from: '/old', to: '/new', status: 301 }],
    translations: { nav_cta: { en: 'Go', de: 'Los' }, only_en: { en: 'Only EN' } },
  },
  settings: { defaultLocale: 'en', locales: ['en', 'de'] },
};

const empty = (): SettingsBundle => ({ identity: { name: 'X', colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] } });

describe('settings model', () => {
  it('round-trips a full bundle through toForm → toBundle', () => {
    const back = toBundle(toForm(full), full);
    expect(back.identity).toEqual(full.identity);
    expect(back.website).toEqual(full.website);
    expect(back.settings).toEqual(full.settings);
  });

  it('round-trips the mini-shop currency formatting + all four channel kinds (keyed, no labels)', () => {
    const withShop: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: {
        shop: {
          currency: { position: 'after', decimals: 2 },
          channels: [
            { kind: 'whatsapp', key: 'whatsapp', number: '+14155550123', intro: 'Hi' },
            { kind: 'mailto', key: 'email', email: 'orders@acme.test', subject: 'Order' },
            { kind: 'payment', key: 'pay', urlTemplate: 'https://paypal.me/acme/{total}', provider: 'paypal' },
            { kind: 'form', captcha: false, key: 'order_form', email: 'orders@acme.test' },
          ],
        },
      },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    const back = toBundle(toForm(withShop), withShop);
    expect(back.website?.shop).toEqual(withShop.website!.shop);
  });

  it('round-trips website.consent (no data loss on save)', () => {
    const withConsent: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { consent: { enabled: true, version: 2, layout: 'box', categories: ['analytics'], denyButton: false, privacyHref: '/privacy' } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toForm(withConsent).consent?.enabled).toBe(true);
    // A settings save (toForm → edit something else → toBundle) MUST preserve the whole consent object.
    expect(toBundle(toForm(withConsent), withConsent).website?.consent).toEqual(withConsent.website!.consent);
  });

  it('round-trips consent integrations + drops an incomplete row so the save validates', () => {
    const withInts: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: {
        consent: {
          enabled: true,
          integrations: [
            { id: 'ga', name: 'GA', category: 'analytics', preset: 'ga4', measurementId: 'G-X' },
            { id: 'chat', name: 'Chat', category: 'functional', preset: 'custom', src: 'https://w.example/c.js' },
          ],
        },
      },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toBundle(toForm(withInts), withInts).website?.consent?.integrations).toEqual(withInts.website!.consent!.integrations);
    // Half-filled rows the editor can produce (no src / no measurementId / no name) are dropped on save.
    const form = toForm(withInts);
    form.consent = {
      enabled: true,
      integrations: [
        { id: 'ga', name: 'GA', category: 'analytics', preset: 'ga4', measurementId: 'G-X' },
        { id: 'half', name: 'Half', category: 'marketing', preset: 'custom' }, // no src → dropped
        { id: 'noname', name: '', category: 'analytics', preset: 'gtm', measurementId: 'GTM-Y' }, // no name → dropped
      ],
    };
    expect(toBundle(form, withInts).website?.consent?.integrations?.map((i) => i.id)).toEqual(['ga']);
  });

  it('★ keeps the non-Google analytics presets an agent set up when the owner saves settings', () => {
    const integrations = [
      { id: 'pl', name: 'Plausible', category: 'analytics' as const, preset: 'plausible' as const, siteId: 'pa-AbC123', requireConsent: false },
      { id: 'um', name: 'Umami', category: 'analytics' as const, preset: 'umami' as const, siteId: '94db1cb1-74f4-4a40-ad6c-962362670409', host: 'https://u.example.com' },
      { id: 'mt', name: 'Matomo', category: 'analytics' as const, preset: 'matomo' as const, siteId: '7', host: 'https://s.example.com/' },
      { id: 'sa', name: 'Simple Analytics', category: 'analytics' as const, preset: 'simpleanalytics' as const }, // needs no id
    ];
    const bundle: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { consent: { enabled: true, integrations } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toBundle(toForm(bundle), bundle).website?.consent?.integrations).toEqual(integrations);
    // …while half-filled rows of these presets are still dropped so the save validates.
    const form = toForm(bundle);
    form.consent = {
      enabled: true,
      integrations: [
        { id: 'pl2', name: 'Plausible', category: 'analytics', preset: 'plausible' }, // no site id
        { id: 'mt2', name: 'Matomo', category: 'analytics', preset: 'matomo', siteId: '7' }, // no host
        ...integrations,
      ],
    };
    expect(toBundle(form, bundle).website?.consent?.integrations?.map((i) => i.id)).toEqual(['pl', 'um', 'mt', 'sa']);
  });

  it("newConsentIntegration produces a valid, uniquely-id'd GA4 row", () => {
    const a = newConsentIntegration();
    const b = newConsentIntegration();
    expect(a.id).not.toBe(b.id);
    expect(a.preset).toBe('ga4');
    expect(a.category).toBe('analytics');
    expect(/^[a-z0-9][a-z0-9-]{0,63}$/.test(a.id)).toBe(true);
  });

  it('round-trips the shop enabled toggle (and toggling on with no config yields a bare {enabled})', () => {
    const enabled: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { shop: { enabled: true, currency: { position: 'after', decimals: 2 } } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toForm(enabled).shopEnabled).toBe(true);
    expect(toBundle(toForm(enabled), enabled).website?.shop).toEqual(enabled.website!.shop);
    // toggling on with no other config → a minimal { enabled: true }
    const form = toForm(empty());
    form.shopEnabled = true;
    expect(toBundle(form, empty()).website?.shop).toEqual({ enabled: true });
    // a disabled shop omits `enabled` (off = the schema default), keeping any config
    expect(toForm(empty()).shopEnabled).toBe(false);
    const cfgOnly = toForm(empty());
    cfgOnly.shopCurrencyPosition = 'after';
    expect(toBundle(cfgOnly, empty()).website?.shop).toEqual({ currency: { position: 'after', decimals: 2 } });
  });

  it('★ a settings save keeps the shop’s MARKETS — the form must never drop what it does not edit yet', () => {
    const markets = [
      { id: 'eu', name: 'Europe', currency: 'EUR', countries: ['DE', 'AT'], locale: 'de' },
      { id: 'row', name: 'Rest of world', currency: 'USD', countries: [], restOfWorld: true, pricing: {} },
    ];
    const bundle: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { shop: { enabled: true, markets } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    } as never;
    expect(toBundle(toForm(bundle), bundle).website?.shop).toEqual({ enabled: true, markets });
    // Markets alone are config too: a disabled shop keeps them.
    const off = { ...bundle, website: { shop: { markets } } } as never;
    expect(toBundle(toForm(off), off).website?.shop).toEqual({ markets });
  });

  it('round-trips per-channel order fields (whatsapp + mailto) and defaults the field type to text', () => {
    const withFields: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: {
        shop: {
          channels: [
            {
              kind: 'whatsapp',
              key: 'whatsapp',
              number: '+14155550123',
              fields: [{ key: 'name', type: 'text', required: true }, { key: 'address', type: 'textarea' }],
            },
            { kind: 'mailto', key: 'email', email: 'orders@acme.test', fields: [{ key: 'phone', type: 'tel' }] },
          ],
        },
      },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    const back = toBundle(toForm(withFields), withFields);
    expect(back.website?.shop).toEqual(withFields.website!.shop);
  });

  it('drops keyless order fields and omits the fields key when none remain', () => {
    const form = toForm(empty());
    form.shopChannels = [
      {
        ...newShopChannel(),
        kind: 'whatsapp',
        key: 'whatsapp',
        number: '+14155550123',
        fields: [
          { id: 'a', key: '  ', type: 'text', required: true }, // blank key → dropped
          { id: 'b', key: 'name', type: 'text', required: false }, // kept (required omitted when false)
        ],
      },
      { ...newShopChannel(), kind: 'mailto', key: 'email', email: 'a@b.test', fields: [{ id: 'c', key: '', type: 'text', required: false }] },
    ];
    const back = toBundle(form, empty());
    expect(back.website?.shop?.channels).toEqual([
      { kind: 'whatsapp', key: 'whatsapp', number: '+14155550123', fields: [{ key: 'name', type: 'text' }] },
      { kind: 'mailto', key: 'email', email: 'a@b.test' }, // all fields keyless → no fields key
    ]);
  });

  it('shopLabelKeys derives a deduped shop.<key> per channel + field (for the Translations ghost rows)', () => {
    const channels = [
      { ...newShopChannel(), kind: 'whatsapp' as const, key: 'whatsapp', number: '+1', fields: [{ ...newShopField(), key: 'name' }, { ...newShopField(), key: 'address' }] },
      { ...newShopChannel(), kind: 'mailto' as const, key: 'email', email: 'a@b.test', fields: [{ ...newShopField(), key: 'name' }] }, // name reused → deduped
      { ...newShopChannel(), kind: 'payment' as const, key: '', urlTemplate: 'https://x.test' }, // blank key → skipped
    ];
    expect(shopLabelKeys(channels)).toEqual([
      { key: 'shop.whatsapp', label: 'WhatsApp button', default: '' },
      { key: 'shop.name', label: 'Order field', default: '' },
      { key: 'shop.address', label: 'Order field', default: '' },
      { key: 'shop.email', label: 'Email button', default: '' },
    ]);
  });

  it('shopLabelKeys adds a shop.<key>.options row for CHOICE fields only, next to the label row', () => {
    const channels = [
      {
        ...newShopChannel(),
        kind: 'whatsapp' as const,
        key: 'whatsapp',
        number: '+1',
        fields: [
          { ...newShopField(), key: 'size', type: 'select' as const },
          { ...newShopField(), key: 'delivery', type: 'radio' as const },
          { ...newShopField(), key: 'wrap', type: 'checkbox' as const }, // a toggle needs no choices
          { ...newShopField(), key: 'note', type: 'text' as const },
        ],
      },
    ];
    const keys = shopLabelKeys(channels).map((k) => k.key);
    // the options row sits immediately after its own label row, so the two read as a pair in the table
    expect(keys).toEqual([
      'shop.whatsapp',
      'shop.size',
      'shop.size.options',
      'shop.delivery',
      'shop.delivery.options',
      'shop.wrap',
      'shop.note',
    ]);
    // the row label is the only place the CSV format is explained, so it must carry an example
    expect(shopLabelKeys(channels).find((k) => k.key === 'shop.size.options')!.label).toMatch(/comma-separated/i);
  });

  it('round-trips website.effects (nav/button effects) and omits "None"', () => {
    const withEffects: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { effects: { navEffect: 'box-solid', buttonEffect: 'lift' } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toBundle(toForm(withEffects), withEffects).website?.effects).toEqual({ navEffect: 'box-solid', buttonEffect: 'lift' });

    // 'none' (and an unset effect) drop out — only the chosen one is serialized.
    const f = toForm(empty());
    f.navEffect = 'line-bottom';
    f.buttonEffect = 'none';
    expect(toBundle(f, empty()).website?.effects).toEqual({ navEffect: 'line-bottom' });

    // both off → no effects block at all.
    expect(toBundle(toForm(empty()), empty()).website?.effects).toBeUndefined();

    // A project with no effects loads as "none" (not ''), so it never falsely shows as unsaved.
    expect(toForm(empty()).navEffect).toBe('none');
    expect(toForm(empty()).buttonEffect).toBe('none');
  });

  it('round-trips the scrollSpy toggle (OFF by default; only the explicit ON state is serialized)', () => {
    const on: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { effects: { scrollSpy: true } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    expect(toForm(on).scrollSpy).toBe(true);
    expect(toBundle(toForm(on), on).website?.effects).toEqual({ scrollSpy: true });

    // default OFF: loads as false, and toBundle drops it (no effects block when nothing else is set).
    expect(toForm(empty()).scrollSpy).toBe(false);
    expect(toBundle(toForm(empty()), empty()).website?.effects).toBeUndefined();

    // composes with other effects without disturbing them.
    const f = toForm(empty());
    f.navEffect = 'box-solid';
    f.scrollSpy = true;
    expect(toBundle(f, empty()).website?.effects).toEqual({ navEffect: 'box-solid', scrollSpy: true });
  });

  it('round-trips per-effect custom code (preserved even when a built-in effect is chosen)', () => {
    const withCode: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      // nav has a built-in effect AND custom code (preserved); preloader is custom-only.
      website: { effects: { navEffect: 'box-solid', navCode: '<style>n</style>', preloaderCode: '<div>p</div>' } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    const form = toForm(withCode);
    expect(form.navCode).toBe('<style>n</style>');
    expect(form.preloaderCode).toBe('<div>p</div>');
    expect(form.buttonCode).toBe('');
    expect(toBundle(form, withCode).website?.effects).toEqual({
      navEffect: 'box-solid',
      navCode: '<style>n</style>',
      preloaderCode: '<div>p</div>',
    });

    // Empty custom code drops out; whitespace-only counts as empty.
    const f = toForm(empty());
    f.buttonCode = '   ';
    expect(toBundle(f, empty()).website?.effects).toBeUndefined();
  });

  it('round-trips the themes opt-in (enableThemes + defaultTheme); omitted when off / on auto', () => {
    const on: SettingsBundle = {
      identity: { name: 'Acme', colors: {} },
      website: { enableThemes: true, defaultTheme: 'dark' },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    const w = toBundle(toForm(on), on).website;
    expect(w?.enableThemes).toBe(true);
    expect(w?.defaultTheme).toBe('dark');

    // OFF (default) → both keys omitted, so a single-theme site stays byte-identical.
    expect(toBundle(toForm(empty()), empty()).website?.enableThemes).toBeUndefined();

    // ON but 'auto' → enableThemes emitted, defaultTheme omitted (auto is the default).
    const auto: SettingsBundle = { ...on, website: { enableThemes: true } };
    const wa = toBundle(toForm(auto), auto).website;
    expect(wa?.enableThemes).toBe(true);
    expect(wa?.defaultTheme).toBeUndefined();
  });

  it('drops incomplete shop channels (every kind), a keyless channel, and a default currency', () => {
    const form = toForm(empty());
    form.shopChannels = [
      { ...newShopChannel(), kind: 'whatsapp', key: 'whatsapp', number: '' }, // no number → dropped
      { ...newShopChannel(), kind: 'payment', key: 'pay', urlTemplate: '' }, // no urlTemplate → dropped
      { ...newShopChannel(), kind: 'form', key: 'order_form', email: '' }, // no address → dropped
      { ...newShopChannel(), kind: 'mailto', key: '', email: 'a@b.test' }, // no KEY → dropped
      { ...newShopChannel(), kind: 'mailto', key: 'email', email: 'b@c.test' }, // kept
    ];
    const back = toBundle(form, empty());
    expect(back.website?.shop?.channels).toEqual([{ kind: 'mailto', key: 'email', email: 'b@c.test' }]);
    expect(back.website?.shop?.currency).toBeUndefined(); // defaults (before / 2) → currency omitted
  });

  it('currency decimals: a cleared field falls back to 2 (not 0) and non-integers are truncated + clamped', () => {
    // position 'after' (non-default) forces the currency object to be emitted so decimals is observable.
    const mk = (decimals: string) => {
      const form = toForm(empty());
      form.shopCurrencyPosition = 'after';
      form.shopCurrencyDecimals = decimals;
      return toBundle(form, empty()).website?.shop?.currency?.decimals;
    };
    expect(mk('')).toBe(2); // cleared → schema default, NOT 0
    expect(mk('0')).toBe(0); // an explicit 0 (e.g. JPY) is honored
    expect(mk('1.5')).toBe(1); // truncated to a valid int (the schema is .int())
    expect(mk('9')).toBe(4); // clamped to the schema max
    expect(mk('abc')).toBe(2); // non-numeric → default
  });

  it('strips empty optionals so a minimal identity stays minimal', () => {
    const minimal: SettingsBundle = { identity: { name: 'Bare', colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] } };
    const back = toBundle(toForm(minimal), minimal);
    // "Minimal" no longer means zero colors: the six mandatory tokens are always present (at their
    // defaults). Everything else optional is still stripped.
    expect(back.identity).toEqual({ name: 'Bare', colors: { ...DEFAULT_BRAND_COLORS } });
    expect('legalName' in back.identity).toBe(false);
    expect(back.website).toBeUndefined(); // no website fields → section omitted
  });

  it('hydrates the six mandatory color rows (first, in order) and keeps custom colors after them', () => {
    const form = toForm({
      identity: { name: 'X', colors: { primary: '#0a7', 'brand-teal': '#0d9488' } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    });
    const keys = form.colors.map((r) => r.key);
    expect(keys.slice(0, MANDATORY_COLOR_TOKENS.length)).toEqual([...MANDATORY_COLOR_TOKENS]);
    expect(keys).toContain('brand-teal');
    // The set value is preserved; a missing mandatory token shows its default.
    expect(form.colors.find((r) => r.key === 'primary')?.value).toBe('#0a7');
    expect(form.colors.find((r) => r.key === 'base-100')?.value).toBe(DEFAULT_BRAND_COLORS['base-100']);
  });

  it('clearing a mandatory color drops it on save (so the server fill-missing restores its default)', () => {
    const form = toForm({ identity: { name: 'X', colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] } });
    // Emulate the editor clearing the Background Color field.
    form.colors = form.colors.map((r) => (r.key === 'base-100' ? { ...r, value: '  ' } : r));
    const colors = toBundle(form).identity.colors;
    expect('base-100' in colors).toBe(false); // blank → omitted (not persisted as an invalid empty color)
    expect(colors.primary).toBe(DEFAULT_BRAND_COLORS.primary); // untouched mandatory still sent
  });

  it('preserves unsurfaced tokens (spacing/radii/scale) and round-trips the surfaced logo fields', () => {
    const withExtra: SettingsBundle = {
      identity: {
        name: 'X',
        colors: { primary: '#000' },
        spacing: { md: '1rem' },
        radii: { lg: '12px' },
        typography: { fontFamilies: { body: 'Inter' }, scale: { base: '16px' } },
        logoLight: '/light.svg',
        logoDark: '/dark.svg',
      },
      settings: { defaultLocale: 'en', locales: ['en'] },
    };
    const back = toBundle(toForm(withExtra), withExtra);
    expect(back.identity.spacing).toEqual({ md: '1rem' });
    expect(back.identity.radii).toEqual({ lg: '12px' });
    // Default heading/body slots are NOT persisted (the renderer applies them) — typography stays
    // as it was.
    expect(back.identity.typography).toEqual({ fontFamilies: { body: 'Inter' }, scale: { base: '16px' } });
    // logoLight/logoDark are now editable form fields → they survive a full toForm→toBundle round-trip.
    expect(back.identity.logoLight).toBe('/light.svg');
    expect(back.identity.logoDark).toBe('/dark.svg');
  });

  it('converts color/font token rows to records, dropping blank keys, blank values, and dangerous keys', () => {
    const form = toForm(empty());
    form.colors = [
      { id: '1', key: 'primary', value: '#000' },
      { id: '2', key: '', value: '#fff' }, // blank key → dropped
      { id: '3', key: '__proto__', value: 'x' }, // dangerous key → dropped
      { id: '4', key: 'brand-teal', value: '   ' }, // blank value → dropped
    ];
    form.fonts = [
      { id: '5', key: 'body', value: 'Inter' },
      { id: '6', key: 'heading', value: '' }, // blank font value → dropped (renderer uses its default)
    ];
    const back = toBundle(form);
    expect(back.identity.colors).toEqual({ primary: '#000' });
    expect(back.identity.typography).toEqual({ fontFamilies: { body: 'Inter' } });
  });

  it('surfaces default heading/body slots but only PERSISTS them when customized', () => {
    // Absent slots → platform defaults surface in the form…
    const f = toForm(empty());
    expect(f.heading).toEqual({ source: 'system', family: 'serif', weight: 700 });
    expect(f.body).toEqual({ source: 'system', family: 'sans-serif', weight: 400 });
    // …and unchanged defaults are NOT written back (project stays minimal, renderer applies them).
    expect(toBundle(f).identity.typography).toBeUndefined();
    // Customizing a slot persists it.
    f.heading = { source: 'system', family: 'monospace', weight: 800 };
    const back = toBundle(f);
    expect(back.identity.typography?.heading).toEqual({ source: 'system', family: 'monospace', weight: 800 });
    expect(back.identity.typography?.body).toBeUndefined(); // body still default → not written
  });

  it('round-trips custom named slots — an asset slot keeps its assetId', () => {
    const f = toForm(empty());
    f.named = [
      { id: 'r1', name: 'boombox', slot: { source: 'asset', family: 'Boombox', weight: 800, assetId: 'fa-1' } },
      { id: 'r2', name: '', slot: { source: 'system', family: 'serif', weight: 400 } }, // empty name → dropped
    ];
    const typ = toBundle(f).identity.typography!;
    expect(typ.named).toEqual({ boombox: { source: 'asset', family: 'Boombox', weight: 800, assetId: 'fa-1' } });

    // toForm restores the named slots (incl. the asset reference) from the record.
    const reloaded = toForm({ identity: { name: 'X', colors: {}, typography: typ }, settings: { defaultLocale: 'en', locales: ['en'] } });
    expect(reloaded.named.map((n) => ({ name: n.name, family: n.slot.family, assetId: n.slot.assetId }))).toEqual([
      { name: 'boombox', family: 'Boombox', assetId: 'fa-1' },
    ]);
  });

  it('only emits geo when both latitude and longitude are present', () => {
    const form = toForm(empty());
    form.latitude = '34.0'; // longitude blank
    expect(toBundle(form).identity.geo).toBeUndefined();
    form.longitude = '-118.2';
    expect(toBundle(form).identity.geo).toEqual({ latitude: '34.0', longitude: '-118.2' });
  });

  it('round-trips website.data and omits it when empty', () => {
    const form = toForm(empty());
    expect(form.data).toEqual({}); // default: an empty object, so the section stays omitted
    expect(toBundle(form).website).toBeUndefined();

    form.data = { hero: { headline: 'Hi' }, tags: ['a', 'b'] };
    expect(toBundle(form).website).toEqual({ data: { hero: { headline: 'Hi' }, tags: ['a', 'b'] } });

    // An empty object or array is treated as "no data" and dropped from the payload.
    form.data = {};
    expect(toBundle(form).website).toBeUndefined();
    form.data = [];
    expect(toBundle(form).website).toBeUndefined();
  });

  it('includes the website section when only redirects are set', () => {
    const form = toForm(empty());
    form.redirects = [{ id: 'r1', from: '/a', to: '/b', status: 308 }];
    expect(toBundle(form).website).toEqual({ redirects: [{ from: '/a', to: '/b', status: 308 }] });
  });

  it('falls back locales to ["en"] when emptied', () => {
    const form = toForm({ identity: { name: 'X', colors: {} }, settings: { defaultLocale: '', locales: [] } });
    expect(toBundle(form).settings).toEqual({ defaultLocale: 'en', locales: ['en'] });
  });
});

describe('settings model — translations', () => {
  const bundle = (translations: Record<string, Record<string, string>>, locales = ['en', 'de']): SettingsBundle => ({
    identity: { name: 'X', colors: {} },
    website: { translations },
    settings: { defaultLocale: 'en', locales },
  });

  it('round-trips a translation catalog for configured locales', () => {
    const b = bundle({ nav_cta: { en: 'Go', de: 'Los' }, only_en: { en: 'Hi' } });
    expect(toBundle(toForm(b), b).website?.translations).toEqual({ nav_cta: { en: 'Go', de: 'Los' }, only_en: { en: 'Hi' } });
  });

  it('drops cells for locales no longer configured (self-heal on locale removal)', () => {
    const b = bundle({ k: { en: 'E', de: 'D', fr: 'F' } }, ['en', 'de']); // fr was removed
    expect(toBundle(toForm(b), b).website?.translations).toEqual({ k: { en: 'E', de: 'D' } });
  });

  it('drops blank/whitespace cells and a key left with none', () => {
    const b = bundle({ keep: { en: 'A', de: '   ' }, gone: { en: '' } });
    expect(toBundle(toForm(b), b).website?.translations).toEqual({ keep: { en: 'A' } });
  });

  it('omits the catalog entirely when there are no (non-blank) translations', () => {
    const b = bundle({ blank: { en: '' } });
    expect(toBundle(toForm(b), b).website?.translations).toBeUndefined();
  });
});

// cssTokens is now an EDITED form field, not a carried-through one — so the round trip must preserve
// it, an edit must reach the bundle, and clearing every row must actually delete it (a carry-through
// would silently resurrect the old value and make deletion impossible in the UI).
describe('settings model — cssTokens', () => {
  it('surfaces stored tokens as editable rows and round-trips them', () => {
    const form = toForm(full);
    expect(form.cssTokens.map((r) => [r.key, r.value])).toEqual([
      ['grad-hero', 'linear-gradient(135deg,#06f,#0cf)'],
      ['z1', '0 2px 5px rgba(0,0,0,.2)'],
    ]);
    expect(toBundle(form, full).identity.cssTokens).toEqual(full.identity.cssTokens);
  });

  it('persists an added token and drops one whose value was cleared', () => {
    const form = toForm(full);
    const edited = {
      ...form,
      cssTokens: [
        ...form.cssTokens.filter((r) => r.key !== 'z1'),
        { id: 'new', key: 'ease-out', value: 'cubic-bezier(.16,1,.3,1)' },
        { id: 'blank', key: 'unset-me', value: '   ' }, // blank = unset, never persisted
      ],
    };
    expect(toBundle(edited, full).identity.cssTokens).toEqual({
      'grad-hero': 'linear-gradient(135deg,#06f,#0cf)',
      'ease-out': 'cubic-bezier(.16,1,.3,1)',
    });
  });

  it('DELETES the record when the author removes every row', () => {
    const cleared = toBundle({ ...toForm(full), cssTokens: [] }, full);
    expect(cleared.identity.cssTokens).toBeUndefined();
  });

  it('leaves a project that never used them absent, not an empty object', () => {
    const base = empty();
    expect(toForm(base).cssTokens).toEqual([]);
    expect(toBundle(toForm(base), base).identity.cssTokens).toBeUndefined();
  });
});

describe('settings model — security.txt', () => {
  it('leaves a project that never used it absent, not an empty object', () => {
    const base = empty();
    const form = toForm(base);
    expect(form.securityEnabled).toBe(false);
    expect(form.securityContactPageId).toBe('');
    expect(form.securityExpiryYears).toBe(5); // the default the picker opens on
    expect(toBundle(form, base).website?.security).toBeUndefined();
  });

  it('round-trips a full selection', () => {
    const base = empty();
    const saved = toBundle(
      {
        ...toForm(base),
        securityEnabled: true,
        securityContactPageId: 'page-contact',
        securityPhoneMode: 'ci',
        securityEmailMode: 'ci',
        securityExpiryYears: 1,
        securityPolicyUrl: 'https://acme.com/policy/',
        securityAcknowledgmentsUrl: 'https://acme.com/thanks/',
      },
      base,
    );
    expect(saved.website?.security).toEqual({
      enabled: true,
      contactPageId: 'page-contact',
      usePhone: true,
      useEmail: true,
      expiryYears: 1,
      policyUrl: 'https://acme.com/policy/',
      acknowledgmentsUrl: 'https://acme.com/thanks/',
    });
    // …and back into the form unchanged.
    const back = toForm({ ...base, website: saved.website });
    expect(back.securityEnabled).toBe(true);
    expect(back.securityContactPageId).toBe('page-contact');
    expect(back.securityExpiryYears).toBe(1);
    expect(back.securityPolicyUrl).toBe('https://acme.com/policy/');
  });

  it('emits the default expiry implicitly, so an untouched window adds no key', () => {
    const base = empty();
    const saved = toBundle({ ...toForm(base), securityEnabled: true, securityEmailMode: 'ci' }, base);
    expect(saved.website?.security).toEqual({ enabled: true, useEmail: true });
  });

  it('KEEPS the selection when the feature is switched off, so toggling back does not lose the setup', () => {
    const base = empty();
    const saved = toBundle(
      { ...toForm(base), securityEnabled: false, securityContactPageId: 'page-contact', securityPhoneMode: 'ci' },
      base,
    );
    // No `enabled` key → the publisher emits nothing; the selection survives for the next toggle.
    expect(saved.website?.security).toEqual({ contactPageId: 'page-contact', usePhone: true });
    expect(toForm({ ...base, website: saved.website }).securityEnabled).toBe(false);
  });

  it('drops blank optional links rather than saving empty strings', () => {
    const base = empty();
    const saved = toBundle(
      { ...toForm(base), securityEnabled: true, securityEmailMode: 'ci', securityPolicyUrl: '   ', securityAcknowledgmentsUrl: '' },
      base,
    );
    expect(saved.website?.security).toEqual({ enabled: true, useEmail: true });
  });

  it('round-trips CUSTOM contacts and PAGE links — and writes only the chosen half of each choice', () => {
    const base = empty();
    const saved = toBundle(
      {
        ...toForm(base),
        securityEnabled: true,
        // No contact page → the custom URL is the contact.
        securityContactUrl: ' https://hackerone.com/acme ',
        securityPhoneMode: 'custom',
        securityPhone: '+1 415 555 0100',
        securityEmailMode: 'custom',
        securityEmail: 'security@acme.com',
        // A page is chosen for the policy, so the typed URL beside it is NOT written.
        securityPolicyPageId: 'page-policy',
        securityPolicyUrl: 'https://stale.example/policy/',
        securityAcknowledgmentsPageId: 'page-thanks',
      },
      base,
    );
    expect(saved.website?.security).toEqual({
      enabled: true,
      contactUrl: 'https://hackerone.com/acme',
      phone: '+1 415 555 0100',
      email: 'security@acme.com',
      policyPageId: 'page-policy',
      acknowledgmentsPageId: 'page-thanks',
    });
    const back = toForm({ ...base, website: saved.website });
    expect(back).toMatchObject({
      securityContactUrl: 'https://hackerone.com/acme',
      securityPhoneMode: 'custom',
      securityPhone: '+1 415 555 0100',
      securityEmailMode: 'custom',
      securityEmail: 'security@acme.com',
      securityPolicyPageId: 'page-policy',
      securityAcknowledgmentsPageId: 'page-thanks',
    });
  });

  it('a contact page wins over a typed contact URL; "custom" with nothing typed writes nothing', () => {
    const base = empty();
    const saved = toBundle(
      {
        ...toForm(base),
        securityEnabled: true,
        securityContactPageId: 'page-contact',
        securityContactUrl: 'https://hackerone.com/acme',
        securityPhoneMode: 'custom',
        securityPhone: '  ',
      },
      base,
    );
    expect(saved.website?.security).toEqual({ enabled: true, contactPageId: 'page-contact' });
    // A stored company selection reads back as the company mode.
    expect(toForm({ ...base, website: { security: { usePhone: true } } }).securityPhoneMode).toBe('ci');
    expect(toForm({ ...base, website: { security: { useEmail: true, email: 'x@y.zz' } } }).securityEmailMode).toBe('custom');
  });
});

describe('preloaderBackdrop round-trip', () => {
  // `full` already carries a complete identity; only the effects under test vary.
  type Effects = NonNullable<NonNullable<SettingsBundle['website']>['effects']>;
  const withEffects = (effects: Effects): SettingsBundle => ({
    ...full,
    website: { ...full.website, effects },
  });

  it('is omitted unless there is custom code AND the author opted in', () => {
    const base = toForm(full);
    // Default: no code, no flag → the key never reaches storage, so a default site stays byte-identical.
    expect(toBundle({ ...base, preloaderCode: '', preloaderBackdrop: false }, full).website?.effects?.preloaderBackdrop).toBeUndefined();
    // Flag on but no code → still omitted; it would have nothing to apply to.
    expect(toBundle({ ...base, preloaderCode: '', preloaderBackdrop: true }, full).website?.effects?.preloaderBackdrop).toBeUndefined();
    // Code without the flag → omitted (off is the default).
    expect(
      toBundle({ ...base, preloaderCode: '<div class="spin"></div>', preloaderBackdrop: false }, full).website?.effects?.preloaderBackdrop,
    ).toBeUndefined();
    // Code + flag → emitted.
    expect(
      toBundle({ ...base, preloaderCode: '<div class="spin"></div>', preloaderBackdrop: true }, full).website?.effects?.preloaderBackdrop,
    ).toBe(true);
  });

  it('reads a stored flag back into the form', () => {
    const stored = withEffects({ preloaderCode: '<div></div>', preloaderBackdrop: true });
    const form = toForm(stored);
    expect(form.preloaderBackdrop).toBe(true);
    expect(form.preloaderCode).toBe('<div></div>');
  });

  it('defaults to false when absent from storage', () => {
    expect(toForm(full).preloaderBackdrop).toBe(false);
  });
});

describe('installable round-trip', () => {
  it('is on by default and never written while on, so an untouched site stays byte-identical', () => {
    expect(toForm(full).installable).toBe(true);
    expect(toBundle(toForm(full), full).website).not.toHaveProperty('installable');
  });

  it('writes and reads back an explicit false', () => {
    const saved = toBundle({ ...toForm(full), installable: false }, full);
    expect(saved.website?.installable).toBe(false);
    expect(toForm(saved).installable).toBe(false);
    // Switching it back on removes the key rather than storing `true`.
    expect(toBundle({ ...toForm(saved), installable: true }, saved).website).not.toHaveProperty('installable');
  });

  it('survives on a project with no other website setting (like the search switch beside it)', () => {
    const off = toBundle({ ...toForm(empty()), installable: false }, empty());
    expect(off.website).toEqual({ installable: false });
    const exact = toBundle({ ...toForm(empty()), searchFoldDiacritics: false }, empty());
    expect(exact.website).toEqual({ search: { foldDiacritics: false } });
  });
});

describe('scheduling settings round-trip (daily rebuild, failure mails)', () => {
  it('the daily rebuild: off by default, a time of day when set, and gone when switched off', () => {
    expect(toForm(full).dailyRebuildAt).toBe('');
    const on = toBundle({ ...toForm(empty()), dailyRebuildAt: '03:00' }, empty());
    expect(on.website).toEqual({ dailyRebuild: { at: '03:00' } });
    expect(toForm(on).dailyRebuildAt).toBe('03:00');
    expect(toBundle({ ...toForm(on), dailyRebuildAt: '' }, on).website).toBeUndefined();
  });

  it('failure mails: on by default and never written while on; an explicit false reads back', () => {
    expect(toForm(full).scheduleFailureMails).toBe(true);
    expect(toBundle(toForm(full), full).website).not.toHaveProperty('scheduleFailureMails');
    const off = toBundle({ ...toForm(empty()), scheduleFailureMails: false }, empty());
    expect(off.website).toEqual({ scheduleFailureMails: false });
    expect(toForm(off).scheduleFailureMails).toBe(false);
  });
});

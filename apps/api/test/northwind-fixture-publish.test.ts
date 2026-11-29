import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeHarness, type Harness, type TestClient } from './harness.js';
import { loadSeedBundle } from '../src/seed-bundle.js';
import { MediaStorage } from '../src/media/storage.js';

// The Northwind Web Studio project, the built-in example until the SiteWright website replaced it, kept as
// a TEST FIXTURE (an unpacked export, not shipped in the image): the one trilingual project with localized
// datasets, forms, slugs, a blog and a shop. This suite pushes it through the real import + publish
// pipeline. Image URLs are baked into the export; the bundle's media binaries are restored into the
// harness media root so the published site is complete.
const BUNDLE_DIR = fileURLToPath(new URL('./fixtures/northwind-bundle', import.meta.url));
const { bundle } = await loadSeedBundle(BUNDLE_DIR);

/**
 * End-to-end guard for the multilingual publish pipeline: pushes the Northwind fixture through the
 * actual publish pipeline ONCE (a single import + publish — the fixture is large) and asserts
 * the exported site carries the multilingual story it exists to demonstrate — inherit-mode
 * German pages (shared code, translated data), localized slugs/datasets/forms/chrome, hreflang,
 * the flag switcher — plus the feature showcases (carousel/tabs/lightbox/modal/
 * data-sw-animation/form embed) and the sitemap/noindex behavior of the legal pages.
 */
describe('the Northwind fixture — a multilingual project publishes correctly', () => {
  let harness: Harness;
  let client: TestClient;
  let projectId: string;
  const slug = 'example';
  let publishRoot: string;
  let mediaRoot: string;
  const page = async (path: string): Promise<string> => {
    const res = await client.get(`/sites/${slug}/${path}`);
    expect(res.statusCode, path).toBe(200);
    return res.body;
  };

  beforeAll(async () => {
    publishRoot = await mkdtemp(join(tmpdir(), 'sw-seed-sites-'));
    mediaRoot = await mkdtemp(join(tmpdir(), 'sw-seed-media-'));
    harness = await makeHarness({ publishRoot, mediaRoot });
    client = await harness.signup();
    projectId = await client.createProject(bundle.project.name, slug);
    const proj = client.project(projectId);
    // ONE whole-bundle import (mirrors what seedInstance does via importSeedBundle) plus a
    // deterministic siteUrl override so the hreflang/sitemap assertions don't chase the live
    // instance's own URL.
    const res = await client.post(`${proj.base}/import`, {
      ...bundle,
      project: {
        identity: bundle.project.identity,
        website: { ...bundle.project.website, siteUrl: 'https://northwind.example' },
        settings: bundle.project.settings,
      },
    });
    expect(res.statusCode).toBe(200);
    // Restore the bundle's media binaries (importSeedBundle's media loop) so images publish too.
    const storage = new MediaStorage(mediaRoot);
    const mediaDir = join(BUNDLE_DIR, 'media');
    for (const assetId of await readdir(mediaDir)) {
      const assetDir = join(mediaDir, assetId);
      for (const entry of await readdir(assetDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const rel = join(entry.parentPath ?? assetDir, entry.name).slice(assetDir.length + 1).replaceAll('\\', '/');
        await storage.importAssetFile(slug, assetId, rel, await readFile(join(assetDir, rel)));
      }
    }
    expect((await client.post(`${proj.base}/publish`)).statusCode).toBe(200);
  }, 120_000);

  afterAll(async () => {
    await harness.close();
    await rm(publishRoot, { recursive: true, force: true });
    await rm(mediaRoot, { recursive: true, force: true });
  });

  it('renders the English home at the root with English service data and localized chrome', async () => {
    const en = await page('index.html');
    expect(en).toContain('<html lang="en"'); // may carry data-sw-i18n when the page ships components
    expect(en).toContain('Web Design'); // services (base) dataset
    expect(en).not.toContain('Webdesign'); // not the German variant
    expect(en).toContain('Start a project'); // chrome strings (en)
    expect(en).not.toContain('Projekt starten');
  });

  it('renders the German home at /de from the SAME inherited code with translated data + datasets + chrome', async () => {
    const de = await page('de/index.html');
    expect(de).toContain('<html lang="de"'); // page.locale drives <html lang> (may carry data-sw-i18n)
    // SYSTEM i18n: the home page ships a slider, so the localized component-runtime strings ride on
    // <html data-sw-i18n="…"> (a CSP-safe attribute, not an inline script) in German.
    expect(de).toContain('data-sw-i18n=');
    expect(de).toContain('Schließen'); // close → "Schließen" in the German dict
    expect(de).toContain('Folie {n} von {total}'); // slide_x_of_y localized
    expect(de).toContain('Websites, die Ihnen mehr Geschäft'); // hero headline via the scoped catalog (data-sw-translate="home.headline")
    expect(de).toContain('Webdesign'); // data.services auto-resolved → services-de
    expect(de).not.toContain('Web Design');
    // INHERIT proof: a structural marker unique to the EN home source renders in German too.
    expect(de).toContain('data-sw-component="carousel"');
    expect(de).toContain('Projekt starten'); // chrome strings (de)
    // The spotlight keyed lookup resolved the GERMAN entry (page.data.spotlight → proj-harbor-de).
    expect(de).toContain('genussgetriebener Shop');
  });

  it('publishes the localized German slugs through the in-locale parent chain', async () => {
    for (const path of ['de/arbeiten', 'de/leistungen', 'de/leistungen/webdesign', 'de/leistungen/preise', 'de/ueber-uns', 'de/ueber-uns/karriere', 'de/kontakt', 'de/faq', 'de/datenschutz', 'de/impressum', 'de/blog', 'de/blog/warum-statische-websites-gewinnen']) {
      expect((await client.get(`/sites/${slug}/${path}/index.html`)).statusCode, path).toBe(200);
    }
    const services = await page('de/leistungen/index.html');
    expect(services).toContain('Strategie &amp; UX'); // services-de entries
    expect(services).toContain('Wartungspakete');
  });

  it('embeds the locale\'s own form on the contact pages ({{sw-form}} suffix resolution)', async () => {
    const en = await page('contact/index.html');
    expect(en).toContain('data-sw-routed="contact"');
    expect(en).toContain('>Send enquiry</button>');
    expect(en).toContain('name="_hpt"'); // honeypot injected
    expect(en).not.toContain('hello@northwindstudio.com</p>'); // recipient never rendered as content
    const de = await page('de/kontakt/index.html');
    expect(de).toContain('data-sw-routed="contact-de"');
    expect(de).toContain('>Anfrage senden</button>');
    expect(de).toContain('Erzählen Sie uns von Ihrem Projekt'); // translated field label
  });

  it('showcases the first-party components: carousel, tabs, lightbox, modal, data-sw-animation', async () => {
    const home = await page('index.html');
    expect(home).toContain('data-sw-component="carousel"');
    expect(home).toContain('data-sw-animation="fade-up"');
    // PER-PAGE runtime shipping: home renders the carousel → links ONLY the carousel chunk, NOT the
    // tabs/lightbox/modal chunks that live on other pages (the whole point of per-type splitting).
    expect(home).toContain('c-carousel.js');
    expect(home).not.toContain('c-tabs.js');
    expect(home).not.toContain('c-lightbox.js');
    expect(home).not.toContain('c-modal.js');
    expect(home).toContain('data-src'); // lazy-loaded hero
    expect(home).toContain('lazyload.js'); // its runtime ships (only-used-ships)
    const pricing = await page('services/pricing/index.html');
    expect(pricing).toContain('data-sw-component="tabs"');
    expect(pricing).toContain('c-tabs.js'); // links the tabs chunk…
    expect(pricing).not.toContain('c-carousel.js'); // …and NOT the home page's carousel chunk
    expect(pricing).toContain('data-sw-title="Project work"');
    expect(pricing).toContain('$4,800'); // plans dataset (locale-formatted `display` string)
    expect(pricing).toContain('Most popular'); // featured plan's gradient badge (pr_badge)
    const work = await page('work/index.html');
    expect(work).toContain('data-sw-component="lightbox"');
    expect(work).toContain('c-lightbox.js');
    const contact = await page('contact/index.html');
    expect(contact).toContain('data-sw-component="modal"');
    expect(contact).toContain('c-modal.js');
    expect(contact).toContain('<dialog');
    const faq = await page('faq/index.html');
    // the accordion is the PATTERN (native <details> + DaisyUI collapse), not a component
    expect(faq).toContain('class="collapse collapse-plus join-item');
    expect(faq).toContain('<strong>4–8 weeks</strong>'); // {{sw-html}} kept the sanitized markup
    const deFaq = await page('de/faq/index.html');
    expect(deFaq).toContain('<strong>4–8 Wochen</strong>'); // faq-de dataset auto-resolved
  });

  it('renders the careers page from every dataset field type (select/boolean/date/richtext/reference)', async () => {
    const en = await page('about/careers/index.html');
    expect(en).toContain('Senior Product Designer');
    expect(en).toContain('Remote OK'); // boolean badge via page.data label
    expect(en).toContain('<time>2026-05-18</time>'); // {{sw-date posted}}
    expect(en).toContain('Mara Whitfield'); // manager REFERENCE via keyed item.team lookup
    const de = await page('de/ueber-uns/karriere/index.html');
    expect(de).toContain('Senior Product Designer (m/w/d)'); // roles-de
    expect(de).toContain('Remote möglich');
    expect(de).toContain('Gründerin &amp; Design-Direktorin'); // manager resolved within team-de
  });

  it('localizes the site chrome from one shared source (Consent Manager banner, footer columns, mobile nav)', async () => {
    const en = await page('index.html');
    expect(en).toContain('data-sw-consent'); // the AUTO-INJECTED consent-manager banner mount
    expect(en).toContain('We value your privacy'); // consent banner heading (en), from the consent.title catalog key
    expect(en).toContain('>Legal<'); // footer Legal column heading
    // The chrome now localizes via the EDITABLE data-sw-translate directive (S()→T()); the marker must
    // still be stripped from the published artifact (only the resolved text remains).
    expect(en).not.toContain('data-sw-translate');
    expect(en).toMatch(/aria-label="Menu"/); // mobile slot hamburger
    const de = await page('de/index.html');
    expect(de).toContain('Wir schätzen Ihre Privatsphäre'); // consent banner (de), from consent.title
    expect(de).toContain('>Rechtliches<');
    expect(de).toMatch(/aria-label="Menü"/);
    expect(de).toContain('Datenschutz'); // the Legal column lists the German legal pages
  });

  it('emits hreflang alternates + x-default for every translated page', async () => {
    for (const [path, en, de] of [
      ['de/index.html', '/', '/de/'],
      ['services/index.html', '/services/', '/de/leistungen/'],
    ] as const) {
      const html = await page(path);
      expect(html).toContain(`<link rel="alternate" hreflang="en" href="https://northwind.example${en}" />`);
      expect(html).toContain(`<link rel="alternate" hreflang="de" href="https://northwind.example${de}" />`);
      expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="https://northwind.example${en}" />`);
    }
  });

  it('shows the flag language switcher on every page (the whole site is translated)', async () => {
    const en = await page('index.html');
    expect(en).toContain('aria-label="Language"');
    expect(en).toContain('href="de/"'); // the German home, rebased page-relative
    expect(en).toMatch(/<svg[^>]*aria-label="Germany"/);
    expect(en).toMatch(/<svg[^>]*aria-label="United Kingdom"/);
    const deAbout = await page('de/ueber-uns/index.html');
    expect(deAbout).toContain('aria-label="Sprache"'); // localized switcher label
  });

  it('keeps the noindex legal pages out of the sitemap but includes the localized routes', async () => {
    const sitemap = (await client.get(`/sites/${slug}/sitemap.xml`)).body;
    expect(sitemap).toContain('https://northwind.example/de/leistungen/preise/');
    expect(sitemap).toContain('https://northwind.example/about/careers/');
    expect(sitemap).not.toContain('/privacy/');
    expect(sitemap).not.toContain('/impressum/');
    const privacy = await page('privacy/index.html');
    expect(privacy).toContain('noindex');
  });

  it('publishes the content-only blog with dated, truncated overview cards in both locales', async () => {
    const en = await page('blog/index.html');
    expect(en).toContain('Why static sites win on speed');
    expect(en).toContain('<time class="font-mono text-xs text-base-content/40">2026-05-28</time>');
    expect(en).not.toContain('data-sw-text'); // markers stripped on publish
    const article = await page('blog/why-static-sites-win/index.html');
    expect(article).toContain('Every millisecond of load time');
    const de = await page('de/blog/index.html');
    expect(de).toContain('Warum statische Websites beim Tempo gewinnen');
    const deArticle = await page('de/blog/warum-statische-websites-gewinnen/index.html');
    expect(deArticle).toContain('Jede Millisekunde Ladezeit kostet Besucher');
  });

  it('localizes the shop drawer + add-to-cart label from the translation catalog (reserved cart_* keys)', async () => {
    const en = await page('shop/index.html');
    expect(en).toContain('data-cart-title="Your cart"'); // cart.title (en) from website.translations
    expect(en).toContain('>Add to cart</button>'); // cart.add (en)
    expect(en).toContain('Studio Tee'); // products (en)
    expect(en).toContain('Order on WhatsApp'); // channel label (en) from shop.whatsapp
    expect(en).toContain('data-currency-symbol="$"'); // cart.currency_symbol (en)
    const de = await page('de/shop/index.html');
    expect(de).toContain('data-cart-title="Warenkorb"'); // cart.title (de) — bare {{sw-cart}}, no per-page hash
    expect(de).toContain('data-empty-label="Ihr Warenkorb ist leer."');
    expect(de).toContain('>In den Warenkorb</button>'); // cart.add (de) — the button now localizes too
    expect(de).toContain('Per WhatsApp bestellen'); // channel label (de) from shop.whatsapp (in data-channels JSON)
    expect(de).toContain('Studio-Shirt'); // products-de auto-resolved
    const es = await page('es/tienda/index.html');
    expect(es).toContain('data-cart-title="Su carrito"');
    expect(es).toContain('>Añadir al carrito</button>'); // cart.add (es)
    expect(es).toContain('Pedir por WhatsApp'); // channel label (es) from shop.whatsapp
  });

  it('renders the shared hero CTA from the translation catalog (data-sw-translate), stripped on publish', async () => {
    // The home hero CTA is `data-sw-translate="nav_cta"` — it renders the per-locale catalog value
    // (shared with the nav) and the marker is stripped from the published HTML.
    const en = await page('index.html');
    expect(en).toContain('>Start a project<'); // nav_cta (en)
    expect(en).not.toContain('data-sw-translate'); // directive marker stripped on publish
    const de = await page('de/index.html');
    expect(de).toContain('>Projekt starten<'); // nav_cta (de) — hero CTA localizes via the catalog
    expect(de).not.toContain('data-sw-translate');
    const es = await page('es/index.html');
    expect(es).toContain('>Empezar un proyecto<'); // nav_cta (es)
    expect(es).not.toContain('data-sw-translate');
  });

  it('renders the Spanish locale end-to-end: /es home, localized slugs, dataset/form/chrome resolution', async () => {
    const es = await page('es/index.html');
    expect(es).toContain('<html lang="es"'); // may carry data-sw-i18n when the page ships components
    expect(es).toContain('Webs que le traen más negocio'); // hero headline via the scoped catalog (home.headline)
    expect(es).toContain('Diseño web'); // services-es auto-resolved
    expect(es).toContain('Empezar un proyecto'); // chrome strings (es)
    for (const path of ['es/trabajos', 'es/servicios', 'es/servicios/diseno-web', 'es/servicios/precios', 'es/nosotros', 'es/nosotros/empleo', 'es/contacto', 'es/preguntas-frecuentes', 'es/privacidad', 'es/aviso-legal', 'es/tienda', 'es/blog/por-que-ganan-los-sitios-estaticos']) {
      expect((await client.get(`/sites/${slug}/${path}/index.html`)).statusCode, path).toBe(200);
    }
    const contacto = await page('es/contacto/index.html');
    expect(contacto).toContain('data-sw-routed="contact-es"');
    expect(contacto).toContain('>Enviar consulta</button>');
    const tienda = await page('es/tienda/index.html');
    expect(tienda).toContain('data-cart-title="Su carrito"');
    expect(tienda).toContain('Camiseta del estudio'); // products-es
  });

  it('emits the full hreflang trio + a three-flag switcher on translated pages', async () => {
    const html = await page('services/index.html');
    expect(html).toContain('<link rel="alternate" hreflang="en" href="https://northwind.example/services/" />');
    expect(html).toContain('<link rel="alternate" hreflang="de" href="https://northwind.example/de/leistungen/" />');
    expect(html).toContain('<link rel="alternate" hreflang="es" href="https://northwind.example/es/servicios/" />');
    expect(html).toContain('<link rel="alternate" hreflang="x-default" href="https://northwind.example/services/" />');
    expect(html).toMatch(/<svg[^>]*aria-label="United Kingdom"/);
    expect(html).toMatch(/<svg[^>]*aria-label="Germany"/);
    expect(html).toMatch(/<svg[^>]*aria-label="Spain"/);
  });

  it('renders the rich nav link placeholder with its translated label', async () => {
    const en = await page('index.html');
    expect(en).toContain('Free site audit');
    const de = await page('de/index.html');
    expect(de).toContain('Gratis Site-Check');
    const es = await page('es/index.html');
    expect(es).toContain('Auditoría gratis');
  });
});

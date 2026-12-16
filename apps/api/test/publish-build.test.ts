import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectBundle } from '@sitewright/core';
import { WIDGET_MANIFESTS } from '@sitewright/core';
import { buildSite, replacePreviewPdfEmbeds } from '../src/publish/build.js';
import { assetAlias } from '../src/publish/asset-alias.js';
import { renderTrustedSvgToPng } from '@sitewright/image-pipeline';

let outDir: string;

beforeEach(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'sw-publish-'));
});
afterEach(async () => {
  await rm(outDir, { recursive: true, force: true });
});

function bundle(over: Partial<ProjectBundle> = {}): ProjectBundle {
  return {
    project: {
      formatVersion: 2 as const,
      id: 'p',
      name: 'Acme',
      slug: 'acme',
      identity: { name: 'Acme', colors: { primary: '#0a7' } },
      settings: { defaultLocale: 'en', locales: ['en'] },
    },
    pages: [],
    datasets: [],
    entries: [],
    ...over,
  } as ProjectBundle;
}

/**
 * The SITE-WIDE chrome runtimes no longer ship as one file each — they are concatenated into a single
 * core.js (chrome-runtimes.ts), so "did this runtime ship" is a question about the BUNDLE's contents,
 * not about a filename in the page. Each token below is a stable identifier that survives minification
 * and appears in exactly one runtime. A runtime only SOME pages need still gets its own file, and those
 * assertions stay filename-based.
 */
const coreJs = (): Promise<string> => readFile(join(outDir, '_assets/_sw/core.js'), 'utf8');
const IN_CORE = {
  navEffects: 'sw-nav-indicator',
  navActive: '.menu a.active',
  preloader: 'sw-loading',
  backToTop: 'data-sw-back-to-top',
  stickyHeader: 'sw-nav-hidden',
  scrollspy: 'sw-scrollspy',
} as const;

describe('buildSite', () => {
  it('renders a code-first source-page (Handlebars) to static HTML + feeds its classes to the shared sheet', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            // placeholder block tree, ignored when source is set
            source: '<div class="grid"><h1>{{ company.name }}</h1></div>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home.startsWith('<!doctype html>')).toBe(true);
    // Rendered from the Handlebars source ({{ company.name }} → Acme); block tree NOT rendered.
    // The skeleton wraps the page body in <main id="page-content"> (the author wrote a neutral <div>).
    expect(home).toContain('<body><main id="page-content"><div class="grid"><h1>Acme</h1></div></main>');
    expect(home).not.toContain('<section data-sw-block="Section"');
    // The source's literal Tailwind class is compiled into the shared, root-linked sheet, with a
    // content-hash cache-bust `?v=` token (busts iff the runtime assets change; stable otherwise).
    expect(home).toMatch(/<link rel="stylesheet" href="_assets\/_sw\/styles\.css\?v=[0-9a-f]{16}"/);
    expect(await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8')).toContain('display:grid');
  });

  it('materialises referenced platform textures into _assets/_textures + rewrites the url; unreferenced are skipped', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source:
              `<section style="background-color:var(--sw-color-primary);background-image:url('/authoring/textures/cartographer.png')"><h1>{{ company.name }}</h1></section>`,
          },
          { id: 'about', path: 'about', title: 'About', source: '<div><h1>About</h1></div>' }, // references no texture
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The authored absolute /authoring/textures/ URL is rebased to a page-relative _assets/_textures/ path
    // (self-contained), and the var(--sw-color-*) tint is preserved.
    expect(home).toContain(`background-image:url('_assets/_textures/cartographer.png')`);
    expect(home).toContain('background-color:var(--sw-color-primary)');
    expect(home).not.toContain('/authoring/textures/');
    // The referenced PNG was copied into the export; only it (minimal — the unreferenced textures are not).
    const png = await readFile(join(outDir, '_assets', '_textures', 'cartographer.png'));
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47])); // PNG magic
    expect(await readdir(join(outDir, '_assets', '_textures'))).toEqual(['cartographer.png']);
  });

  it('safelists the rich-text toolbar classes used in author content (page.data + dataset richtext) — invisible to the source scan', async () => {
    // The page SOURCE carries no utility classes at all; the toolbar-styled classes live ONLY in page.data
    // (a data-sw-html region override) and a dataset richtext entry — content the source scan can't see. The
    // build must still compile them (standard palette + this project's CI colour) into the shared sheet.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div><h1>{{ company.name }}</h1></div>', // NO utility class in the source
            data: { intro: '<p class="text-center pl-8"><span class="text-red-600 text-lg text-primary zzz-not-real">hi</span></p>' },
          },
        ],
        datasets: [{ id: 'posts', name: 'Posts', slug: 'posts', fields: [{ name: 'body', type: 'richtext', required: false, localized: false }] }],
        entries: [{ id: 'e1', dataset: 'posts', status: 'published', values: { body: '<p class="bg-yellow-200 font-heading">entry</p>' } }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // Author content flipped the site into "uses utilities" → the sheet is linked + written.
    expect(home).toMatch(/<link rel="stylesheet" href="_assets\/_sw\/styles\.css\?v=[0-9a-f]{16}"/);
    const css = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    for (const cls of ['text-center', 'pl-8', 'text-red-600', 'text-lg', 'text-primary', 'bg-yellow-200', 'font-heading']) {
      expect(css).toContain(cls);
    }
    // A NON-palette class authored in content is NOT force-safelisted (only the bounded toolbar set is).
    expect(css).not.toContain('zzz-not-real');
  });

  it('only USED palette classes are safelisted — the whole palette is never dumped', async () => {
    // A site with no toolbar-styled content still ships a sheet (the platform back-to-top button uses `btn`),
    // but the rich-content safelist must add NOTHING: unused palette classes stay out of the compiled sheet.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [{ id: 'home', path: '', title: 'Home', source: '<div><h1>{{ company.name }}</h1></div>', data: { note: 'just plain text, no html' } }],
      }),
    });
    const css = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    for (const cls of ['text-red-600', 'bg-yellow-200', 'pl-8', 'text-lg']) {
      expect(css).not.toContain(cls);
    }
  });

  it('cache-bust token is content-derived: same content across publishes → byte-identical pages (incremental-deploy friendly)', async () => {
    const homeSrc = '<div class="grid"><h1>{{ company.name }}</h1></div>';
    const pages = [{ id: 'home', path: '', title: 'Home', source: homeSrc }];
    const outB = await mkdtemp(join(tmpdir(), 'sw-publish-b-'));
    const outC = await mkdtemp(join(tmpdir(), 'sw-publish-c-'));
    try {
      // Two publishes of the SAME content, at DIFFERENT times.
      await buildSite({ publishedAt: '2026-05-29T00:00:00.000Z', outDir, bundle: bundle({ pages }) });
      await buildSite({ publishedAt: '2027-11-11T11:11:11.111Z', outDir: outB, bundle: bundle({ pages }) });
      const a = await readFile(join(outDir, 'index.html'), 'utf8');
      const b = await readFile(join(outB, 'index.html'), 'utf8');
      // Byte-identical → an incremental deploy re-uploads nothing (the old publish-timestamp token
      // re-busted every page on every publish, forcing a full HTML re-upload each time).
      expect(a).toBe(b);
      const token = a.match(/styles\.css\?v=([0-9a-f]{16})/)?.[1];
      expect(token).toBeTruthy();

      // A content change that adds a utility class → styles.css changes → the token busts.
      await buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir: outC,
        bundle: bundle({ pages: [{ id: 'home', path: '', title: 'Home', source: '<div class="grid flex"><h1>{{ company.name }}</h1></div>' }] }),
      });
      const c = await readFile(join(outC, 'index.html'), 'utf8');
      expect(c.match(/styles\.css\?v=([0-9a-f]{16})/)?.[1]).not.toBe(token);
    } finally {
      await rm(outB, { recursive: true, force: true });
      await rm(outC, { recursive: true, force: true });
    }
  });

  it('resolves the `pages` namespace — cross-page data by slug path — at publish', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<p>X={{pages.services.seo._attributes.data.header_title}}</p><a href="{{sw-url pages.services._attributes.path}}">{{pages.services._attributes.title}}</a>' },
          { id: 'services', path: 'services', parent: 'home', title: 'Services', data: { svc: 'ours' } },
          { id: 'service-seo', path: 'seo', parent: 'services', title: 'SEO', data: { header_title: 'SEO & Performance' } },
        ] as unknown as ProjectBundle['pages'],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('X=SEO &amp; Performance'); // grand-child page's data, walked by slug
    expect(home).toContain('<a href="services/">Services</a>'); // pages.services.path (sw-url page-relative) + .title
    // A page that doesn't reference `pages` ships no pages payload — covered by the referenced-only core tests.
  });

  it('exposes page.template (the template id) + page.code (the effective rendered source) at publish', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        templates: [{ id: 't1', name: 'T1', source: 'TPL[{{page.template}}][{{page.code}}]' }],
        pages: [
          // Code-first page: page.template is '' (own code); page.code is its OWN effective source (HTML-escaped).
          { id: 'home', path: '', title: 'Home', source: 'OWN[{{page.template}}][{{page.code}}]' },
          // Template-driven page: page.template is the template id; page.code is the RESOLVED template source.
          { id: 'tp', path: 'tp', parent: 'home', title: 'TP', template: 't1' },
        ] as unknown as ProjectBundle['pages'],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('OWN[][OWN[{{page.template}}][{{page.code}}]]'); // template '' + own source echoed
    const tp = await readFile(join(outDir, 'tp', 'index.html'), 'utf8');
    expect(tp).toContain('TPL[t1][TPL[{{page.template}}][{{page.code}}]]'); // template id + resolved source
  });

  it('resolves a composed Widget ({{> hero-slider}}) at publish AND feeds its classes to the sheet', async () => {
    // The Widget body is NOT a project snippet — it must come from WIDGET_PARTIALS, merged inside
    // buildSite (no opts.snippets here). Its `hero` dataset + config entry drive the render.
    const heroDs = WIDGET_MANIFESTS['hero-slider']!.datasets[0]!;
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      // A project snippet of the SAME name must NOT shadow the managed widget (widgets win).
      snippets: { 'hero-slider': '<p>SHADOW</p>' },
      bundle: bundle({
        pages: [{ id: 'home', path: '', title: 'Home', source: '<div>{{> hero-slider}}</div>' }],
        datasets: [{ id: heroDs.slug, name: heroDs.name, slug: heroDs.slug, fields: heroDs.fields }],
        entries: [
          {
            id: 'config',
            dataset: 'hero',
            status: 'published',
            values: { autoplay: true, interval: 6000, show_arrows: true, show_indicators: true, slides: [{ image: '/media/a.jpg', caption: 'Harbor & Co.' }] },
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The managed Widget body won over the same-named project snippet (reserved name).
    expect(home).not.toContain('SHADOW');
    // The Widget rendered from its dataset: carousel root, an <img> slide, and the caption.
    expect(home).toContain('data-sw-component="carousel"');
    // sw-url rebases the asset to the page-relative root at publish (/media/a.jpg → media/a.jpg).
    expect(home).toMatch(/<img class="sw-kenburns"[^>]*src="[^"]*a\.jpg"/);
    expect(home).toContain('Harbor &amp; Co.');
    // The class-extraction gotcha guard: a utility from the WIDGET body (h-[60vh]) must be compiled,
    // proving referencedSnippets scanned the merged widget partial — not just project snippets.
    expect(await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8')).toContain('height:60vh');
  });

  it('renders a source-less page as an empty body (no crash)', async () => {
    // A page with neither `source` nor a referenced template (e.g. a brand-new page) publishes the
    // skeleton with an empty <main> — the body is always the rendered source, never a block tree.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [{ id: 'home', path: '', title: 'Home' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home.startsWith('<!doctype html>')).toBe(true);
    expect(home).toContain('<main id="page-content"></main>'); // empty body, no crash
  });

  it('exposes page.slug + the page.parent view (title/data) to a child page', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div>{{ company.name }}</div>', data: { section_color: 'tomato' },
          },
          {
            id: 'services', path: 'services', parent: 'home', title: 'Services',
            source: '<div><b>{{page.slug}}</b> up:{{page.parent.title}} c:{{page.parent.data.section_color}}</div>',
          },
        ],
      }),
    });
    const svc = await readFile(join(outDir, 'services', 'index.html'), 'utf8');
    expect(svc).toContain('<b>services</b>'); // page.slug = the page's OWN segment (not the full /services route)
    expect(svc).toContain('up:Home'); // page.parent.title — the parent (home)
    expect(svc).toContain('c:tomato'); // page.parent.data.section_color — inherited from the parent's page.data
  });

  it('publishes a data-sw-html rich region: override applied, sanitized, markers stripped', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div><section data-sw-html="intro"><p>fallback</p></section></div>',
            data: { intro: '<p>Hello <strong>there</strong></p><script>alert(1)</script>' },
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The override replaced the default, the script was stripped at render, and the marker is gone.
    expect(home).toContain('<section><p>Hello <strong>there</strong></p></section>');
    expect(home).not.toContain('data-sw-html');
    expect(home).not.toContain('<script>alert(1)');
    expect(home).not.toContain('fallback');
  });

  it('publishes {{item.<dataset>.<key>}} — direct keyed entry access (no loop)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        datasets: [{ id: 'posts', name: 'Posts', slug: 'posts', fields: [{ name: 'title', type: 'text', required: false, localized: false }] }],
        entries: [{ id: 'hello', dataset: 'posts', status: 'published', values: { title: 'Hi there' } }],
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div><h1>{{item.posts.hello.title}}</h1></div>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<h1>Hi there</h1>');
  });

  it('excludes DRAFT dataset entries from {{#each}} loops AND keyed access in a published build', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        datasets: [{ id: 'posts', name: 'Posts', slug: 'posts', fields: [{ name: 'title', type: 'text', required: false, localized: false }] }],
        entries: [
          { id: 'live', dataset: 'posts', status: 'published', values: { title: 'Live post' } },
          { id: 'wip', dataset: 'posts', status: 'draft', values: { title: 'Draft post' } },
        ],
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<ul>{{#each dataset.posts}}<li class="p">{{title}}</li>{{/each}}</ul><div class="k">{{item.posts.wip.title}}</div>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('Live post'); // the published entry renders
    expect(home).not.toContain('Draft post'); // the draft is absent from the loop AND keyed `{{item.posts.wip}}`
  });

  it('compiles brand-themed DaisyUI components into the shared sheet for a source page', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7fae' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div><button class="btn btn-primary">Sign up</button></div>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<button class="btn btn-primary">Sign up</button>');
    expect(home).toContain('<link rel="stylesheet" href="_assets/_sw/styles.css?v=');
    // The button is VENDORED (daisyUI's button component is excluded): its CSS + the brand primary
    // ship INLINE in the page head (baseStyles + brandToCss), not the compiled sheet.
    expect(home).toMatch(/\.btn\s*\{/); // the vendored .btn base
    expect(home).toContain('#0a7fae'); // themed by the brand primary (--sw-color-primary), not DaisyUI's default
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).not.toContain('oklch(45% 0.24 277.023)'); // DaisyUI's indigo default is gone
  });

  it('renders project-wide skeleton slots (mainNav/footer + auto-nav) into every page', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            // Slot content uses NEUTRAL elements (a <div> with the DaisyUI .navbar / .footer
            // classes) — the skeleton owns the <nav id="main-nav"> / <footer id="footer"> landmarks.
            mainNav:
              '<div class="navbar bg-base-100"><a class="btn btn-ghost" href="/">{{ company.name }}</a>' +
              '<ul class="menu menu-horizontal">{{#each nav.header}}<li><a href="{{sw-url path}}">{{label}}</a></li>{{/each}}</ul></div>',
            footer: '<div class="footer">© {{ company.name }}</div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home body</div>', nav: { slots: ['header'], order: 1 } },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>About body</div>', nav: { slots: ['header'], order: 2 } },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('Home body'); // the page's own source
    // The shared mainNav slot is wrapped in the platform's <nav id="main-nav"> landmark.
    expect(home).toContain('<nav id="main-nav"><div class="navbar bg-base-100">');
    // The auto-nav lists BOTH pages (built from each page's nav settings); internal links
    // are rebased page-relative (portable): from the home page, "/" → "./", "/about" → "about".
    expect(home).toContain('<a href="./">Home</a>');
    expect(home).toContain('<a href="about/">About</a>');
    // The shared footer slot is wrapped in the platform's <footer id="footer"> landmark.
    expect(home).toContain('<footer id="footer"><div class="footer">© Acme</div></footer>'); // shared footer + brand
    expect(home).toContain('<link rel="stylesheet" href="_assets/_sw/styles.css?v=');
    // The slot's DaisyUI/Tailwind classes are compiled into the shared sheet (the button is vendored
    // inline, but .navbar / .menu are real daisyUI components and still compile here).
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).toMatch(/\.navbar/);

    // A second page shares the exact same nav + footer (authored once); from /about/
    // (depth 1) the internal links rebase onto '../'.
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain('About body');
    expect(about).toContain('<a href="../about/">About</a>');
    expect(about).toContain('<footer id="footer"><div class="footer">© Acme</div></footer>');
  });

  it('rebases CI favicon + og:image media URLs to the bundled _assets path at every page depth', async () => {
    // Regression: SEO/head values (favicon, og:image, schema.org logo/image) are resolved through
    // rel() BEFORE the body media-rewrite, so rel() must do the same /media/<slug>/ → _assets/<id>/
    // rebase — otherwise a relativised /media URL escapes that pass and ships a 404 favicon/og.
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const,
          id: 'p',
          name: 'Acme',
          slug: 'acme',
          identity: {
            name: 'Acme',
            colors: { primary: '#0a7' },
            icon: '/media/acme/ic/ic-64.jpg',
            image: '/media/acme/og/og-1200.jpg',
          },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home</div>' },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>About</div>' },
        ],
      }),
    });
    // Head IMAGE urls now resolve to a MATERIALIZED thumbnail (og:image → `lg` WebP; the fallback
    // favicon → `sm` WebP), bundled FLAT as `_assets/<alias>-…` (slug + folder dropped), page-relative.
    const ic = assetAlias('ic'), og = assetAlias('og');
    // Depth 0:
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain(`<link rel="icon" href="_assets/${ic}-ic-64-sm.webp" />`);
    expect(home).toContain(`content="_assets/${og}-og-1200-lg.webp"`);
    expect(home).not.toContain('/media/acme/');
    // Depth 1: rebased onto '../' — never a bare /media path or a malformed dotted path.
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain(`<link rel="icon" href="../_assets/${ic}-ic-64-sm.webp" />`);
    expect(about).toContain(`content="../_assets/${og}-og-1200-lg.webp"`);
    expect(about).not.toContain('/media/acme/');
  });

  it('emits ABSOLUTE og:image + og:url/canonical + og:site_name + og:locale when a site URL is configured', async () => {
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const,
          id: 'p',
          name: 'Acme',
          slug: 'acme',
          identity: { name: 'Acme Inc', colors: { primary: '#0a7' }, image: '/media/acme/og/og-1200.jpg' },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { siteUrl: 'https://acme.example' },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home</div>' },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>About</div>' },
          { id: 'svc', path: 'services', parent: 'home', title: 'Services', source: '<div>Services</div>' },
          { id: 'web', path: 'web', parent: 'svc', title: 'Web', source: '<div>Web</div>' },
        ],
      }),
    });
    // Home: og:image is absolutized to the SITE-ROOT _assets path (assets are shared, not per-dir).
    const og = assetAlias('og');
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain(`property="og:image" content="https://acme.example/_assets/${og}-og-1200-lg.webp"`);
    expect(home).toContain('property="og:url" content="https://acme.example/"');
    expect(home).toContain('rel="canonical" href="https://acme.example/"');
    expect(home).toContain('property="og:site_name" content="Acme Inc"');
    expect(home).toContain('property="og:locale" content="en"');
    expect(home).toContain(`name="twitter:image" content="https://acme.example/_assets/${og}-og-1200-lg.webp"`);
    expect(home).not.toContain('/media/acme/');
    // Nested page (depth 1): the page-relative '../_assets/…' resolves to the SAME site-root asset —
    // NOT a broken '/about/_assets/…'. This is the bug the absolutize-against-page-URL approach avoids.
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain(`property="og:image" content="https://acme.example/_assets/${og}-og-1200-lg.webp"`);
    expect(about).toContain('property="og:url" content="https://acme.example/about/"');
    expect(about).toContain('rel="canonical" href="https://acme.example/about/"');
    expect(about).not.toContain('/about/_assets/');
    // Depth 2 (services/web): '../../_assets/…' must still back all the way up to the site root.
    const web = await readFile(join(outDir, 'services', 'web', 'index.html'), 'utf8');
    expect(web).toContain(`property="og:image" content="https://acme.example/_assets/${og}-og-1200-lg.webp"`);
    expect(web).toContain('property="og:url" content="https://acme.example/services/web/"');
    expect(web).not.toContain('/services/web/_assets/');
  });

  it('emits ABSOLUTE schema.org logo/image + the site url when a site URL is configured', async () => {
    // Regression: og:image was absolutized but the JSON-LD logo/image shipped page-relative
    // (`_assets/…`, `../_assets/…` deeper down), which search engines can't resolve, and `url` was never set.
    const ldOf = (html: string): Record<string, unknown> => {
      const m = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html);
      expect(m, 'the page carries the schema.org JSON-LD').not.toBeNull();
      return JSON.parse(m![1]!) as Record<string, unknown>;
    };
    const site = (website?: { siteUrl: string }) =>
      bundle({
        project: {
          formatVersion: 2 as const,
          id: 'p',
          name: 'Acme',
          slug: 'acme',
          identity: {
            name: 'Acme Inc',
            colors: { primary: '#0a7' },
            legalName: 'Acme Inc',
            logo: '/media/acme/lg/logo.png',
            image: '/media/acme/og/og-1200.jpg',
          },
          settings: { defaultLocale: 'en', locales: ['en'] },
          ...(website ? { website } : {}),
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home</div>' },
          { id: 'svc', path: 'services', parent: 'home', title: 'Services', source: '<div>Services</div>' },
          { id: 'web', path: 'web', parent: 'svc', title: 'Web', source: '<div>Web</div>' },
        ],
      });
    const lg = assetAlias('lg'), og = assetAlias('og');
    await buildSite({ publishedAt: '2026-05-30T00:00:00.000Z', outDir, bundle: site({ siteUrl: 'https://acme.example' }) });
    for (const file of ['index.html', join('services', 'index.html'), join('services', 'web', 'index.html')]) {
      const ld = ldOf(await readFile(join(outDir, file), 'utf8'));
      expect(ld.logo, file).toBe(`https://acme.example/_assets/${lg}-logo-lg.webp`);
      expect(ld.image, file).toBe(`https://acme.example/_assets/${og}-og-1200-lg.webp`);
      expect(ld.url, file).toBe('https://acme.example/');
    }

    // No site URL: there is no absolute base, so the portable page-relative form stays and no `url`.
    await rm(outDir, { recursive: true, force: true });
    await buildSite({ publishedAt: '2026-05-30T00:00:00.000Z', outDir, bundle: site() });
    const nested = ldOf(await readFile(join(outDir, 'services', 'web', 'index.html'), 'utf8'));
    expect(nested.logo).toBe(`../../_assets/${lg}-logo-lg.webp`);
    expect(nested.url).toBeUndefined();
  });

  it('leaves an already-absolute og:image URL untouched (external CDN)', async () => {
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' }, image: 'https://cdn.example/og.jpg' },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { siteUrl: 'https://acme.example' },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<div>H</div>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The external URL wins over the base in new URL(rel, base) — it is NOT re-rooted onto acme.example.
    expect(home).toContain('property="og:image" content="https://cdn.example/og.jpg"');
    expect(home).toContain('name="twitter:image" content="https://cdn.example/og.jpg"');
  });

  it('an author-set page.canonical overrides the computed og:url', async () => {
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { siteUrl: 'https://acme.example' },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>H</div>', canonical: 'https://canonical.example/x' },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('property="og:url" content="https://canonical.example/x"');
    expect(home).toContain('rel="canonical" href="https://canonical.example/x"');
    expect(home).not.toContain('og:url" content="https://acme.example/"');
  });

  it('generates the favicon / PWA icon set + manifest from the single CI icon (media-backed)', async () => {
    const iconPng = await renderTrustedSvgToPng(
      '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#0a7"/><circle cx="256" cy="256" r="180" fill="#fff"/></svg>',
      512,
      512,
    );
    const iconAsset = {
      kind: 'image' as const,
      folder: 'Brand',
      id: 'ic',
      filename: 'icon.png',
      format: 'png',
      bytes: iconPng.length,
      width: 512,
      height: 512,
      hasAlpha: false,
      animated: false,
      original: 'icon.png',
      url: '/media/acme/ic/icon.png',
    };
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      media: [iconAsset],
      readMedia: async (id, file) => {
        // The favicon/PWA set is generated from the retained ORIGINAL (sharp downscales it).
        if (id === 'ic' && file === 'icon.png') return iconPng;
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      bundle: bundle({
        project: {
          formatVersion: 2 as const,
          id: 'p',
          name: 'Acme',
          slug: 'acme',
          identity: { name: 'Acme', shortName: 'Acme', colors: { primary: '#0a7' }, icon: '/media/acme/ic/icon.png' },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home</div>' },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>About</div>' },
        ],
      }),
    });
    // The derived files exist: the icon set under _assets/_icons/, the manifest at the root.
    await expect(readFile(join(outDir, '_assets', '_icons', 'favicon.ico'))).resolves.toBeTruthy();
    await expect(readFile(join(outDir, '_assets', '_icons', 'apple-touch-icon.png'))).resolves.toBeTruthy();
    await expect(readFile(join(outDir, '_assets', '_icons', 'icon-512-maskable.png'))).resolves.toBeTruthy();
    const manifest = JSON.parse(await readFile(join(outDir, 'site.webmanifest'), 'utf8'));
    expect(manifest.name).toBe('Acme');
    expect(manifest.theme_color).toBe('#0a7');
    expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512', '512x512']);
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
    // Installable unless the site says otherwise.
    expect(manifest.display).toBe('standalone');
    // Head links — depth 0 (page-relative to root).
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<link rel="icon" href="_assets/_icons/favicon.ico" sizes="any" />');
    expect(home).toContain('<link rel="icon" type="image/png" sizes="32x32" href="_assets/_icons/favicon-32.png" />');
    expect(home).toContain('<link rel="apple-touch-icon" href="_assets/_icons/apple-touch-icon.png" />');
    expect(home).toContain('<link rel="manifest" href="site.webmanifest" />');
    // Head links — depth 1 (rebased onto '../').
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain('<link rel="apple-touch-icon" href="../_assets/_icons/apple-touch-icon.png" />');
    expect(about).toContain('<link rel="manifest" href="../site.webmanifest" />');
  });

  it('declares the manifest `display: browser` when website.installable is false, keeping the icons', async () => {
    const iconPng = await renderTrustedSvgToPng(
      '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#0a7"/></svg>',
      512,
      512,
    );
    const iconAsset = {
      kind: 'image' as const, folder: 'Brand', id: 'ic', filename: 'icon.png', format: 'png', bytes: iconPng.length,
      width: 512, height: 512, hasAlpha: false, animated: false, original: 'icon.png', url: '/media/acme/ic/icon.png',
    };
    await buildSite({
      publishedAt: '2026-10-27T00:00:00.000Z',
      outDir,
      media: [iconAsset],
      readMedia: async (id, file) => {
        if (id === 'ic' && file === 'icon.png') return iconPng;
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' }, icon: '/media/acme/ic/icon.png' },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { installable: false },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<div>Home</div>' }],
      }),
    });
    const manifest = JSON.parse(await readFile(join(outDir, 'site.webmanifest'), 'utf8'));
    expect(manifest.display).toBe('browser');
    expect(manifest.icons).toHaveLength(3);
    // The head still links everything: a shortcut keeps the site's name and icon.
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<link rel="manifest" href="site.webmanifest" />');
    expect(home).toContain('<link rel="apple-touch-icon" href="_assets/_icons/apple-touch-icon.png" />');
  });

  it('marks the current nav item active via {{sw-active}} — class + aria-current swap per page', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            mainNav:
              '<div class="navbar"><ul class="menu">{{#each nav.header}}' +
              '<li><a class="{{#if (sw-active path)}}active{{/if}}" href="{{sw-url path}}"' +
              '{{#if (sw-active path exact=true)}} aria-current="page"{{/if}}>{{label}}</a></li>' +
              '{{/each}}</ul></div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>Home body</div>', nav: { slots: ['header'], order: 1 } },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>About body</div>', nav: { slots: ['header'], order: 2 } },
        ],
      }),
    });
    // On HOME, the Home item is active (exact ⇒ aria-current="page"); About is inactive. Hrefs are
    // rebased page-relative ('/' → './', '/about' → 'about') — sw-active compares the ROOT-relative
    // route, so the highlight is unaffected by the rebasing.
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<a class="active" href="./" aria-current="page">Home</a>');
    expect(home).toContain('<a class="" href="about/">About</a>'); // not current → aria-current omitted
    // On ABOUT, the roles swap.
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain('<a class="active" href="../about/" aria-current="page">About</a>');
    expect(about).toContain('<a class="" href="../">Home</a>');
  });

  it('applies website.effects nav/button effects as <body> classes + ships the (tree-shaken) effect CSS', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            effects: { navEffect: 'box-solid', buttonEffect: 'lift' },
            mainNav:
              '<div class="navbar"><ul class="menu">{{#each nav.header}}<li><a class="{{#if (sw-active path)}}active{{/if}}" href="{{sw-url path}}">{{label}}</a></li>{{/each}}</ul></div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<a class="btn btn-primary" href="/x">Go</a>', nav: { slots: ['header'], order: 1 } },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The chosen schemes become <body> classes (cascade to the nav landmarks + .btn).
    expect(home).toContain('<body class="sw-nav-box-solid sw-btn-fx-lift">');
    // A pure-CSS nav scheme ships NO nav runtime.
    expect(await coreJs()).not.toContain(IN_CORE.navEffects);
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    // Only the chosen schemes ship, scoped to the .menu nav links, themed by the brand.
    expect(sheet).toContain('.sw-nav-box-solid');
    expect(sheet).toMatch(/\.menu/);
    expect(sheet).toContain('.sw-btn-fx-lift');
    expect(sheet).not.toContain('sw-nav-line-bottom'); // tree-shaken (not chosen)
    expect(sheet).not.toContain('sw-btn-fx-glow');
  });

  it('ships the nav-effects runtime + indicator CSS only for a JS-backed nav scheme', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            effects: { navEffect: 'sliding-pill' },
            mainNav:
              '<div class="navbar"><ul class="menu">{{#each nav.header}}<li><a class="{{#if (sw-active path)}}active{{/if}}" href="{{sw-url path}}">{{label}}</a></li>{{/each}}</ul></div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<p>Hi</p>', nav: { slots: ['header'], order: 1 } },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<body class="sw-nav-sliding-pill">');
    expect(home).toContain('core.js'); // the site-wide chrome bundle is linked
    expect(await coreJs()).toContain(IN_CORE.navEffects); // … and the nav-effects runtime is inside it
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).toContain('.sw-nav-indicator'); // the indicator CSS shipped with the scheme
    expect(sheet).toContain('--sw-ind-left');
  });

  it('injects custom effect code: nav/button at body-end (when "none"), preloader as the first body child', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            effects: {
              // nav + preloader are "none" → their custom code applies; a built-in button stays a class.
              navCode: '<style id="nav-fx">.menu a{color:red}</style>',
              preloaderCode: '<div data-sw-preloader id="pre-fx">loading…</div>',
              buttonEffect: 'lift',
              buttonCode: '<style id="btn-fx">.btn{}</style>', // INERT — buttonEffect is a built-in
            },
          },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<p>Hi</p>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<style id="nav-fx">'); // custom nav code injected
    expect(home).not.toContain('id="btn-fx"'); // button code inert (a built-in effect is chosen)
    expect(home).toContain('sw-btn-fx-lift'); // the built-in button effect still applies
    // custom preloader is the FIRST body child — it sits right after the opening <body> tag, before
    // the <main id="page-content"> landmark (whereas the nav code lands at body-end, after <main>).
    const bodyOpenEnd = home.indexOf('>', home.indexOf('<body')) + 1;
    // The platform's overlay is the first body child; the author's markup is its content. (It used to
    // be emitted raw — and then nothing ever cleared it. See the custom-preloader runtime test.)
    expect(home.slice(bodyOpenEnd, bodyOpenEnd + 60)).toContain('data-sw-preloader');
    expect(home.slice(bodyOpenEnd, bodyOpenEnd + 200)).toContain('id="pre-fx"');
    expect(home.indexOf('id="pre-fx"')).toBeLessThan(home.indexOf('<main id="page-content"'));
    expect(home.indexOf('id="nav-fx"')).toBeGreaterThan(home.indexOf('<main id="page-content"'));
    // the brand's text-on-brand tokens are DECLARED (themes off) so a forked fill effect stays legible
    // (a trailing ":" distinguishes a declaration from a var(--sw-color-primary-content, …) usage).
    expect(home).toContain('--sw-color-primary-content:');
  });

  it('emits the derived brand content tokens even with no custom effect code (button legibility)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<p>Hi</p>' }],
      }),
    });
    // A themes-off site now DECLARES the derived text-on-brand tokens UNCONDITIONALLY (not only when a
    // custom effect fork needs them): without them a purged `.btn-<role>` label falls through to a
    // hardcoded dark fallback → dark-on-dark. (See blocks/render.ts.)
    expect(await readFile(join(outDir, 'index.html'), 'utf8')).toContain('--sw-color-primary-content:');
  });

  it('ships the nav-effects runtime for a PER-ELEMENT JS scheme even when the site-wide picker is unset', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          // no website.effects.navEffect — the scheme is applied per-element in the source instead
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<ul class="menu menu-horizontal sw-nav-sliding-pill"><li><a class="active">x</a></li></ul>' },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('nav-effects.js'); // source-scan gate caught the per-element class
    expect(await readFile(join(outDir, '_assets/_sw/nav-effects.js'), 'utf8')).toContain('sw-nav-indicator');
  });

  it('ships the nav active-on-click runtime wherever a nav menu exists — and nothing without one', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            mainNav:
              '<ul class="menu menu-horizontal">{{#each nav.header}}' +
              '<li><a href="{{sw-url path}}" class="{{#if (sw-active path)}}active{{/if}}">{{sw-label}}</a></li>{{/each}}</ul>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<p>Hi</p>', nav: { slots: ['header'], order: 1 } },
          { id: 'about', path: 'about', title: 'About', source: '<p>Us</p>', nav: { slots: ['header'], order: 2 } },
        ],
      }),
    });
    // The nav is CHROME — every page gets the runtime, and the asset it links exists.
    for (const file of ['index.html', 'about/index.html']) {
      expect(await readFile(join(outDir, file), 'utf8')).toContain('core.js');
    }
    const runtime = await coreJs();
    expect(runtime).toContain(IN_CORE.navActive);
    expect(runtime).toContain('pathname'); // the same-page (in-page anchor) guard survived minification
  });

  it('ships no nav active-on-click runtime for a site with no menu', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<p>Hi</p><a href="/about">About</a>' }],
      }),
    });
    expect(await coreJs()).not.toContain(IN_CORE.navActive);
    await expect(readFile(join(outDir, '_assets/_sw/nav-active.js'), 'utf8')).rejects.toThrow();
  });

  it('ships the preloader overlay + runtime when effects.preloaderEffect is set (and nothing when not)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { effects: { preloaderEffect: 'logo-pulse' } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // Overlay injected as the first body child, in loading state, with the chosen effect + noscript hide.
    expect(home).toContain('data-sw-preloader');
    expect(home).toContain('sw-preloader-logo-pulse');
    expect(home).toContain('class="sw-loading sw-preloader-logo-pulse"');
    expect(home).toContain('[data-sw-preloader]{display:none!important}'); // noscript no-JS safety
    expect(home).toContain('core.js'); // runtime linked (inside the chrome bundle)
    // The runtime file is emitted at the site root.
    expect(await coreJs()).toContain(IN_CORE.preloader); // minified — assert the stable class token
  });

  it('says WHY a chrome slot with a snippet fails, instead of just "partial not found"', async () => {
    // ★ A slot renders without partials — deliberate — but the bare Handlebars message reads like a
    // missing snippet rather than a capability the surface lacks. An agent factored its menu into a
    // snippet, referenced it from mainNav, and lost the entire header with no idea why.
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          project: {
            formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
            identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
            settings: { defaultLocale: 'en', locales: ['en'] },
            website: { mainNav: '<div>{{> my_menu}}</div>' },
          },
          pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
        }),
        snippets: { my_menu: '<a href="/">Home</a>' },
      }),
    ).rejects.toThrow(/chrome slot renders WITHOUT partials/);
  });

  it('a CUSTOM preloader ships the runtime that clears it', async () => {
    // ★ THE BUG, end to end: the clearing runtime shipped only when `preloaderEffect !== 'none'`, and
    // custom code only applies when it IS 'none' — opposite conditions. The one configuration that
    // emitted an overlay was the one with nothing to remove it, so every page of the site sat behind
    // a fixed pane forever. Found by an agent rebuilding a real site's loading animation.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { effects: { preloaderEffect: 'none', preloaderCode: '<style>.mine{color:red}</style><div class="mine">…</div>' } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<div class="mine">…</div>'); // the author's markup, verbatim
    expect(home).toContain('data-sw-preloader'); // …inside the platform's overlay
    expect(home).toContain('sw-preloader-custom');
    expect(home).toContain('core.js'); // ← the whole point: something now clears it
    expect(await coreJs()).toContain(IN_CORE.preloader);
  });

  it('materializes the preloader logo thumbnail into the export (no dangling original ref)', async () => {
    // Regression: `copyMedia` skips images (they are generated on demand), so the preloader logo must
    // resolve via `relImage` (records + materializes a thumbnail) — a bare `rel()` shipped a 404.
    const logoPng = await renderTrustedSvgToPng(
      '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#4f46e5"/><circle cx="256" cy="256" r="180" fill="#fff"/></svg>',
      512,
      512,
    );
    const logoAsset = {
      kind: 'image' as const,
      folder: '',
      id: 'lg1',
      filename: 'logo.png',
      format: 'png',
      bytes: logoPng.length,
      width: 512,
      height: 512,
      hasAlpha: false,
      animated: false,
      original: 'logo.png',
      url: '/media/acme/lg1/logo.png',
    };
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      media: [logoAsset],
      readMedia: async (id, file) => {
        if (id === 'lg1' && file === 'logo.png') return logoPng;
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' }, logo: '/media/acme/lg1/logo.png' },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { effects: { preloaderEffect: 'logo-pulse' } },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<h1>About</h1>' },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    const lg1 = assetAlias('lg1');
    // The preloader <img> points at the MATERIALIZED lg thumbnail — never the bare original.
    expect(home).toContain(`class="pl-logo-img" src="_assets/${lg1}-logo-lg.webp"`);
    expect(home).not.toContain(`src="_assets/${lg1}-logo.png"`);
    // And that thumbnail actually exists on disk in the export (not a dangling reference).
    await expect(readFile(join(outDir, '_assets', `${lg1}-logo-lg.webp`))).resolves.toBeTruthy();
    // At depth 1 the src is rebased onto '../' and still resolves to the same materialized file.
    const about = await readFile(join(outDir, 'about', 'index.html'), 'utf8');
    expect(about).toContain(`class="pl-logo-img" src="../_assets/${lg1}-logo-lg.webp"`);
  });

  it('ships the back-to-top button + CSS + runtime BY DEFAULT (no setting needed)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          // no website.effects.backToTop → ON by default
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('data-sw-back-to-top'); // platform-injected button at body-end
    expect(home).toContain('class="btn btn-primary sw-btn-shape-square"'); // the requested classes (solid primary FAB)
    expect(home).toContain('core.js'); // runtime linked (inside the chrome bundle)
    expect(home).toContain('position:fixed'); // BACK_TO_TOP_CSS inlined
    // The square-shape utility (tree-shaken) compiles into the sheet because build feeds the injected classes in.
    expect(await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8')).toContain('sw-btn-shape-square');
    expect(await coreJs()).toContain(IN_CORE.backToTop);
  });

  it('omits the back-to-top button entirely when effects.backToTop is explicitly false', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { effects: { backToTop: false } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).not.toContain('data-sw-back-to-top');
    expect(await coreJs()).not.toContain(IN_CORE.backToTop);
  });

  it('sticky header (hide-on-scroll): fixes #main-nav, emits the offset token + ships the runtime', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { mainNav: '<div class="navbar">Acme</div>', effects: { stickyHeader: 'hide-on-scroll' } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<section class="sw-top-padding"><h1>Hi</h1></section>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('#main-nav{position:fixed;top:0;left:0;right:0;z-index:30}'); // landmark pinned
    expect(home).toContain('--sw-header-h:4.5rem'); // offset token, first-paint (breakpoint-aware)
    expect(home).toContain('.sw-top-padding{padding-top:var(--sw-header-h)}'); // the opt-in spacer
    expect(home).toContain('html.sw-nav-hidden #main-nav{translate:0 -100%}'); // hide-on-scroll rule
    expect(home).toContain('sw-header-hide-on-scroll'); // the <body> mode class (runtime reads it)
    expect(home).toContain('core.js'); // runtime linked (inside the chrome bundle)
    expect(await coreJs()).toContain(IN_CORE.stickyHeader);
  });

  it('sticky header (pinned): fixed + offset CSS, but NO runtime (pure CSS); none = static', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { effects: { stickyHeader: 'pinned' } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('#main-nav{position:fixed'); // fixed
    // The runtime ships for EVERY mode now — `html.sw-scrolled` is a universal authoring hook, not a
    // private detail of hide-on-scroll/shrink. `pinned` contributes no scroll-state CSS of its own,
    // but a pinned site's author CSS can still key off the class.
    expect(await coreJs()).toContain(IN_CORE.stickyHeader);
    expect(home).not.toContain('sw-nav-hidden'); // no scroll-state rules of the platform's own
  });

  it('static header (no stickyHeader): offset token + runtime ship, but no fixed positioning/spacer', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The offset TOKEN and the scroll-state runtime ship even for a static header: `--sw-header-h` is
    // the published "how tall is the bar" number and `html.sw-scrolled` is a universal authoring hook.
    expect(home).toContain('--sw-header-h');
    expect(await coreJs()).toContain(IN_CORE.stickyHeader);
    // …but nothing CONSUMES the token on a header that scrolls away, so the fixed positioning, the
    // spacer utility and the anchor offset stay out — emitting them would push every page carrying
    // `.sw-top-padding` down by a phantom header height.
    expect(home).not.toContain('#main-nav{position:fixed');
    expect(home).not.toContain('.sw-top-padding');
    expect(home).not.toContain('scroll-padding-top');
    expect(await coreJs()).not.toContain(IN_CORE.scrollspy);
  });

  it('scrollspy (site-wide toggle): emits the sw-scrollspy body class + ships the runtime', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { mainNav: '<ul class="menu"><li><a href="#a">A</a></li></ul>', effects: { scrollSpy: true } },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<section id="a"><h1>A</h1></section>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('sw-scrollspy'); // the <body> flag class (runtime governs #main-nav menus)
    expect(home).toContain('core.js'); // runtime linked (inside the chrome bundle)
    // Site-wide scrollspy makes the smooth-scroll runtime site-wide too, so it rides in the bundle.
    expect(await coreJs()).toContain('scrollIntoView');
    expect(await coreJs()).toContain(IN_CORE.scrollspy); // minified — assert the stable class token
  });

  it('scrollspy (per-element attribute): source scan ships the runtime without the site-wide flag', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<ul class="menu" data-sw-scrollspy><li><a href="#a">A</a></li></ul><section id="a"><h1>A</h1></section>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<body>'); // bare body — no site-wide sw-scrollspy class (opted in per element)
    expect(home).toContain('data-sw-scrollspy'); // the author attribute survives to the published page
    expect(home).toContain('scrollspy.js'); // source-scan gate caught the per-element attribute
    expect(home).toContain('nav-link.js'); // and the smooth-scroll runtime ships alongside it
  });

  it('scrollspy (off): no flag, no attribute → no runtime', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(await coreJs()).not.toContain(IN_CORE.scrollspy);
    expect(home).not.toContain('sw-scrollspy');
    expect(home).not.toContain('nav-link.js'); // no scrollspy / dialog / link-placeholder → no smooth-scroll runtime
    expect(await coreJs()).not.toContain('scrollIntoView'); // …and it is not hiding in the bundle either
  });

  it('themes: inlines the dark CSS, and a {{sw-theme-toggle}} ships theme.js SYNC in <head>', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: { enableThemes: true, defaultTheme: 'light' },
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<header>{{sw-theme-toggle}}</header><h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toMatch(/:root\[data-sw-theme=("?)dark\1\]\s*\{/); // dark token block inlined (attr quotes are minifier-optional)
    expect(home).toContain('data-sw-theme="light"'); // pinned default → no flash
    expect(home).toContain('data-sw-theme-toggle'); // the toggle rendered
    // theme.js is linked SYNC in <head> (no defer) — its no-flash step must run pre-paint.
    const head = home.slice(home.indexOf('<head>'), home.indexOf('</head>'));
    expect(head).toContain('<script src="_assets/_sw/theme.js?v=');
    expect(await readFile(join(outDir, '_assets/_sw/theme.js'), 'utf8')).toContain('localStorage.setItem'); // minified — locals are renamed, assert the API call
  });

  it('themes OFF: no dark CSS, no theme.js, and the toggle helper renders nothing', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {},
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<header>{{sw-theme-toggle}}</header><h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).not.toContain('data-sw-theme');
    expect(home).not.toContain('data-sw-theme-toggle');
    expect(home).not.toContain('theme.js');
  });

  it('does NOT ship the preloader when no effect is chosen', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#4f46e5' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {},
        },
        pages: [{ id: 'home', path: '', title: 'Home', source: '<h1>Hi</h1>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).not.toContain('data-sw-preloader');
    expect(await coreJs()).not.toContain(IN_CORE.preloader);
  });

  it('composes {{> snippet}} Handlebars partials into a published source page', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      snippets: { promo: '<div class="alert">{{ company.name }} promo</div>' },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div><h1>Home</h1>{{> promo}}</div>' },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<div class="alert">Acme promo</div>'); // the snippet expanded + bound
    // The snippet's classes feed the shared utility sheet (compiled output lives in styles.css).
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).toMatch(/\.alert/);
  });

  it('ships the component + dialog runtimes when a COMPOSED snippet authors a modal', async () => {
    // The interactive component lives only in a {{> snippet}} partial — detection must scan the
    // referenced-snippet surface (not just page sources), so its platform JS still ships.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      snippets: {
        promo:
          '<div data-sw-component="modal"><button data-sw-part="open">Open</button>' +
          '<dialog data-sw-part="dialog"><p>Hi</p></dialog></div>',
      },
      bundle: bundle({
        pages: [{ id: 'home', path: '', title: 'Home', source: '<div>{{> promo}}</div>' }],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('data-sw-component="modal"'); // the snippet's component expanded into the page
    // Per-page scan includes the snippets a page composes → the Modal chunk is linked on this page.
    expect(home).toContain('<script defer src="_assets/_sw/c-modal.js?v=');
    expect(home).toContain('<script defer src="_assets/_sw/nav-link.js?v=');
    expect(await readFile(join(outDir, '_assets/_sw/c-modal.js'), 'utf8')).toContain('[data-sw-component="modal"]');
    expect(await readFile(join(outDir, '_assets/_sw/nav-link.js'), 'utf8')).toContain('scrollIntoView');
  });

  it('ships classes only for snippets the site actually composes (an un-included one adds no weight)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      // Two snippets are AVAILABLE (as the built-in globals always are), but the page includes only one.
      snippets: {
        used: '<span class="flex">{{ company.name }}</span>',
        unused: '<span class="grid">never composed</span>',
      },
      bundle: bundle({
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>{{> used}}</div>' },
        ],
      }),
    });
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).toContain('display:flex'); // the composed snippet's utility ships
    expect(sheet).not.toContain('display:grid'); // the un-composed snippet's utility does NOT
  });

  it('fails the publish when a referenced snippet is undefined', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>{{> missing}}</div>' }],
        }),
      }),
    ).rejects.toThrow(/page "home" template error.*missing/); // pins the cause: the named partial
  });

  it('fails the publish (does not crash) on mutually-recursive snippets', async () => {
    // a → b → a passes per-snippet validation but recurses at render; renderTemplate catches the
    // stack overflow and the publish fails gracefully with a clear, page-scoped error.
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        snippets: { a: '<div>{{> b}}</div>', b: '<div>{{> a}}</div>' },
        bundle: bundle({
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>{{> a}}</div>' }],
        }),
      }),
    ).rejects.toThrow(/page "home" template error/);
  });

  it('fails the publish when a snippet is unsafe (partials are validated too)', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        snippets: { evil: '<div onclick="steal()">{{x}}</div>' },
        bundle: bundle({
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>{{> evil}}</div>' }],
        }),
      }),
    ).rejects.toThrow(/page "home" template error.*handler/i); // pins the cause: the validator rejects <script>
  });

  it('decodes the publish-time JSON snapshot into {{ website.json_data }} (source page + slot)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      // The snapshot is fetched in the main process and passed into the build job.
      jsonData: { title: 'Berlin', extract: 'Capital of Germany', tags: ['a', 'b'] },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            jsonDataUrl: 'https://en.wikipedia.org/api/rest_v1/page/summary/Berlin',
            footer: '<div>{{ website.json_data.title }} tags: {{#each website.json_data.tags}}{{this}}{{/each}}</div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div><h1>{{ website.json_data.title }}</h1><p>{{ website.json_data.extract }}</p></div>', nav: { slots: ['header'], order: 1 } },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<h1>Berlin</h1>'); // source page reads the snapshot
    expect(home).toContain('<p>Capital of Germany</p>');
    // The footer slot ({{#each}} over the array) wrapped in the platform's <footer id="footer">.
    expect(home).toContain('<footer id="footer"><div>Berlin tags: ab</div></footer>'); // a slot can {{#each}} the array
  });

  it('HTML-escapes json_data string values (the snapshot is untrusted external input)', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      jsonData: { title: '<script>alert(1)</script>', note: '"&<>' },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div><h1>{{ website.json_data.title }}</h1><p>{{ website.json_data.note }}</p></div>' },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    const body = home.slice(home.indexOf('<body'));
    expect(body).not.toContain('<script>alert(1)</script>'); // never injected raw
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;'); // HTML-escaped
  });

  it('renders all validated skeleton slots (mainNav/sidebars/bottom) in source order', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' } },
          settings: { defaultLocale: 'en', locales: ['en'] },
          website: {
            // Slot content uses NEUTRAL elements (a <div> keeps the author's id + DaisyUI classes);
            // the skeleton wraps each non-empty slot in its own landmark (<nav id="main-nav"> etc.).
            mainNav: '<div id="slot-top" class="navbar">top</div>',
            sidebarLeft: '<div id="slot-sl" class="menu">left</div>',
            sidebarRight: '<div id="slot-sr" class="menu">right</div>',
            footer: '<div id="slot-foot" class="footer">foot</div>',
            bottom: '<div id="slot-bottom" class="modal">{{ company.name }}</div>',
          },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div id="page-body">Home body</div>', nav: { slots: ['header'], order: 1 } },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    const order = ['slot-top', 'page-body', 'slot-sl', 'slot-sr', 'slot-foot', 'slot-bottom'].map((id) => home.indexOf(id));
    order.forEach((p) => expect(p).toBeGreaterThanOrEqual(0));
    expect(order).toEqual([...order].sort((a, b) => a - b)); // strictly increasing
    expect(home).toContain('>Acme</div>'); // the bottom slot got the company-name binding
    // Every validated slot's classes feed the shared utility sheet.
    const sheet = await readFile(join(outDir, '_assets', '_sw', 'styles.css'), 'utf8');
    expect(sheet).toMatch(/\.navbar/);
    expect(sheet).toMatch(/\.menu/);
  });

  it('fails the publish when a NEW validated slot (e.g. bottom) is unsafe', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          project: {
            formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
            identity: { name: 'Acme', colors: { primary: '#0a7' } },
            settings: { defaultLocale: 'en', locales: ['en'] },
            website: { bottom: '<div onclick="x()">{{website.json}}</div>' },
          },
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>h</div>' }],
        }),
      }),
    ).rejects.toThrow(/website bottom/);
  });

  it('builds per-locale auto-nav from each locale\'s own pages', async () => {
    // Locale variants are their own pages now; each locale's auto-nav lists only that
    // locale's pages, using their own (already-localized) paths — no link rebasing.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: {} },
          settings: { defaultLocale: 'en', locales: ['en', 'de'] },
          website: { mainNav: '<div>{{#each nav.header}}<a href="{{sw-url path}}">{{label}}</a>{{/each}}</div>' },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>h</div>', nav: { slots: ['header'], order: 1 }, translationGroup: 'home' },
          { id: 'about', path: 'about', parent: 'home', title: 'About', source: '<div>a</div>', nav: { slots: ['header'], order: 2 } },
          { id: 'home-de', path: 'de', parent: 'home', title: 'Start', locale: 'de', translationGroup: 'home', source: '<div>hd</div>', nav: { slots: ['header'], order: 1 } },
          { id: 'about-de', path: 'about', parent: 'home-de', title: 'Über', locale: 'de', source: '<div>ad</div>', nav: { slots: ['header'], order: 2 } },
        ],
      }),
    });
    // The en home's nav lists the EN pages; links are rebased page-relative (portable).
    const en = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(en).toContain('href="about/"'); // "/about" → the canonical "about/" from the root
    expect(en).not.toContain('href="/about"'); // not absolute
    expect(en).not.toContain('de/about'); // EN nav lists only EN pages
    // The de home (/de/index.html, depth 1) lists the DE pages only, rebased from '../'.
    const de = await readFile(join(outDir, 'de', 'index.html'), 'utf8');
    expect(de).toContain('href="../de/about/"'); // "/de/about" → "../de/about"
    expect(de).not.toContain('href="/de/about"'); // not absolute
  });

  it('an inherit-mode locale variant renders the OWNER code with its OWN data', async () => {
    // The de variant carries NO source/template → it follows the en owner's code
    // (`resolveCodeRef`), rendering the main language's layout with the variant's data.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: {} },
          settings: { defaultLocale: 'en', locales: ['en', 'de'] },
        },
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<h1 data-sw-text="headline" class="text-2xl">EN</h1>', data: { headline: 'Welcome' },
            translationGroup: 'home',
          },
          // Inherit-mode: no source, no template — code follows the owner; own data only.
          {
            id: 'home-de', path: 'de', parent: 'home', title: 'Start', locale: 'de',
            translationGroup: 'home', data: { headline: 'Willkommen' },
          },
        ],
      }),
    });
    const en = await readFile(join(outDir, 'index.html'), 'utf8');
    const de = await readFile(join(outDir, 'de', 'index.html'), 'utf8');
    // Both render the SAME owner layout (the <h1>), but each shows its own data value.
    expect(en).toContain('>Welcome</h1>');
    expect(de).toContain('>Willkommen</h1>');
    expect(de).toContain('<html lang="de">'); // the variant's locale drives <html lang>
    // The owner's Tailwind class reaches the shared sheet, so the inheriting variant is styled.
    expect(de).toContain('text-2xl');
  });

  it('a locale-only page (no owner) renders from its OWN code', async () => {
    // A page that exists only in `de` with no en counterpart carries its own source.
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: {} },
          settings: { defaultLocale: 'en', locales: ['en', 'de'] },
        },
        pages: [
          { id: 'home', path: '', title: 'Home', source: '<div>home</div>' },
          { id: 'home-de', path: 'de', parent: 'home', title: 'Start', locale: 'de', source: '<div>start</div>' },
          // Locale-only: only exists in de, own code, no translationGroup.
          { id: 'kontakt-de', path: 'kontakt', parent: 'home-de', title: 'Kontakt', locale: 'de', source: '<h1>Kontakt DE</h1>' },
        ],
      }),
    });
    const page = await readFile(join(outDir, 'de', 'kontakt', 'index.html'), 'utf8');
    expect(page).toContain('<h1>Kontakt DE</h1>');
    expect(page).toContain('<html lang="de">');
  });

  it('fails the publish with a template-error message when a skeleton slot is malformed', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          project: {
            formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
            identity: { name: 'Acme', colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] },
            website: { mainNav: '<div>{{#each nav.header}}<a>{{label}}</a></div>' }, // unclosed {{#each}}
          },
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>x</div>' }],
        }),
      }),
    ).rejects.toThrow(/website mainNav template error/);
  });

  it('fails the publish with a clear error when a skeleton slot is unsafe', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          project: {
            formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
            identity: { name: 'Acme', colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] },
            website: { mainNav: '<div>{{#each nav.header}}<a href="{{sw-url path}}">{{label}}</a>{{/each}}</div><b onclick="x()">x</b>' },
          },
          pages: [{ id: 'home', path: '', title: 'Home', source: '<div>x</div>' }],
        }),
      }),
    ).rejects.toThrow(/website mainNav/);
  });

  it('bakes client-edited region content ({{edit}} overrides) into a source-page build', async () => {
    await buildSite({
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home', path: '', title: 'Home',
            source: '<div><h1 data-sw-text="headline">Default headline</h1></div>',
            data: { headline: 'Client wrote this' }, // the override now lives in page.data ({{edit}} reads it)
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('<h1>Client wrote this</h1>'); // override applied
    expect(home).not.toContain('Default headline'); // the template default replaced
  });

  it('fails the publish with a page-scoped error when a source-page is unsafe', async () => {
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        bundle: bundle({
          pages: [{ id: 'bad', path: '', title: 'Bad', source: '<div onclick="x()">x</div>' }],
        }),
      }),
    ).rejects.toThrow(/page "bad"/);
  });

  it('aborts when the build exceeds maxOutputBytes (disk-fill DoS guard)', async () => {
    const big = 'x'.repeat(5000);
    await expect(
      buildSite({
        publishedAt: '2026-05-29T00:00:00.000Z',
        outDir,
        maxOutputBytes: 1024, // tiny cap → the first page already overflows
        bundle: bundle({
          pages: [
            { id: 'home', path: '', title: 'Home', source: `<div>${big}</div>` },
          ],
        }),
      }),
    ).rejects.toThrow(/maximum output size/);
  });

  it('tolerates a missing ORIGINAL without failing the build (referenced thumbnail skipped)', async () => {
    const asset = {
      kind: 'image' as const,
      folder: '',
      id: 'a2',
      filename: 'x.png',
      format: 'png',
      bytes: 10,
      width: 100,
      height: 100,
      hasAlpha: false,
      animated: false,
      original: 'x.png',
      url: '/media/p/a2/x.png',
    };
    const manifest = await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      media: [asset],
      readMedia: async () => {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      bundle: bundle({
        pages: [{ id: 'home', path: '', title: 'Home', source: '<img src="/media/acme/a2/x.png?size=lg" alt="x" />' }],
      }),
    });
    expect(manifest.routes).toBe(1);
    // The missing original → the referenced thumbnail is skipped, not a build failure.
    await expect(readFile(join(outDir, '_assets', `${assetAlias('a2')}-x-lg.webp`), 'utf8')).rejects.toBeTruthy();
  });

  it('fails the build on a non-missing media read error (no partial artifact)', async () => {
    const asset = {
      kind: 'image' as const, folder: '',
      id: 'a4', filename: 'x.png', format: 'png', bytes: 1, width: 10, height: 10,
      hasAlpha: false, animated: false, original: 'x.png', url: '/media/p/a4/x.png',
    };
    await expect(
      buildSite({
        publishedAt: '2026-05-30T00:00:00.000Z',
        outDir,
        media: [asset],
        readMedia: async () => {
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        },
        bundle: bundle({ pages: [{ id: 'home', path: '', title: 'Home', source: '<img src="/media/acme/a4/x.png?size=lg" alt="x" />' }] }),
      }),
    ).rejects.toThrow('disk full');
    // The previous (absent) build dir was not replaced with a partial one.
    await expect(readFile(join(outDir, 'index.html'), 'utf8')).rejects.toBeTruthy();
  });

  it('★ publishes an ABSOLUTE media url exactly as written — only a root-relative one is rebased', async () => {
    // Unanchored, the rewrite matched the `/media/<slug>/` INSIDE an absolute url and shipped
    // `https://cms.example.com../_assets/…`. Root-relative refs (incl. in CSS url()) still rebase.
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      bundle: bundle({
        pages: [
          {
            id: 'home',
            path: '',
            title: 'Home',
            source:
              '<img src="https://cms.example.com/media/acme/a7-hero.png" alt="abs">' +
              '<div style="background:url(/media/acme/a8-bg.png?size=md)"></div>',
          },
        ],
      }),
    });
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(home).toContain('src="https://cms.example.com/media/acme/a7-hero.png"');
    expect(home).not.toContain('example.com../');
    expect(home).not.toContain('example.com_assets');
    expect(home).toContain(`_assets/${assetAlias('a8')}-bg-md.webp`);
  });

  it('ignores media when no reader is provided (no copy)', async () => {
    const asset = {
      kind: 'image' as const, folder: '',
      id: 'a3', filename: 'x.png', format: 'png', bytes: 1, width: 10, height: 10,
      hasAlpha: false, animated: false, original: 'x.png', url: '/media/p/a3/x.png',
    };
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      media: [asset], // no readMedia
      bundle: bundle({ pages: [{ id: 'home', path: '', title: 'Home' }] }),
    });
    await expect(readFile(join(outDir, '_assets', `${assetAlias('a3')}-x.png`), 'utf8')).rejects.toBeTruthy();
  });

  it('★ names ONE file for the weights of a variable font, so a page downloads it once', async () => {
    // Google serves one file for every weight of a variable font; the library keeps a copy per weight.
    const face = (weight: 400 | 500 | 700, style: 'normal' | 'italic', file: string) => ({ weight, style, format: 'woff2' as const, file });
    const bytes: Record<string, string> = {
      'inter-400.woff2': 'VARIABLE', 'inter-700.woff2': 'VARIABLE', 'inter-500.woff2': 'A STATIC CUT', 'inter-400-italic.woff2': 'ITALICS',
    };
    const font = {
      kind: 'font' as const, id: 'fa-inter', filename: 'Inter', folder: '', bytes: 4, family: 'Inter', fallback: 'sans-serif' as const, source: 'google' as const,
      files: [
        face(400, 'normal', 'inter-400.woff2'), face(700, 'normal', 'inter-700.woff2'), face(500, 'normal', 'inter-500.woff2'),
        face(400, 'italic', 'inter-400-italic.woff2'), face(700, 'italic', 'lost.woff2'),
      ],
      url: '/media/acme/fa-inter-inter-400.woff2',
    };
    const slot = (weight: 400 | 700) => ({ source: 'asset' as const, family: 'Inter', weight, assetId: 'fa-inter' });
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      media: [font],
      readMedia: async (_id, file) => {
        if (file in bytes) return Buffer.from(bytes[file]!);
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: { name: 'Acme', colors: { primary: '#0a7' }, typography: { fontFamilies: {}, heading: slot(700), body: slot(400) } },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home' }],
      }),
    });
    const fa = assetAlias('fa-inter');
    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    const faces = [...home.matchAll(/@font-face\{[^}]*font-style:(\w+);font-weight:(\d+);[^}]*url\(([^)]+)\)/g)].map((m) => `${m[2]} ${m[1]} ${m[3]!.split('/').pop()}`);
    expect(faces).toEqual([
      `400 normal ${fa}-inter-400.woff2`,
      `700 normal ${fa}-inter-400.woff2`, // the same bytes → the same address, and still its own weight
      `500 normal ${fa}-inter-500.woff2`, // different bytes keep their own
      `400 italic ${fa}-inter-400-italic.woff2`,
      `700 italic ${fa}-lost.woff2`, // a file missing from the store does not fail the build, as before
    ]);
    // Text and headings preload it once, not once per weight.
    expect(home.match(/<link rel="preload" as="font"[^>]*>/g)).toHaveLength(1);
    // The site's own CSS may name the other copy, so it still ships.
    expect((await readFile(join(outDir, '_assets', `${fa}-inter-700.woff2`))).toString()).toBe('VARIABLE');
  });

  it('bundles a kind:font asset via copyMedia + emits @font-face at the media path (never Google)', async () => {
    // A self-hosted font is just a media asset (kind 'font'); a typography slot references it by id.
    const fontAsset = {
      kind: 'font' as const,
      id: 'fa-boombox',
      filename: 'Boombox',
      folder: 'Brand',
      bytes: 6,
      family: 'Boombox',
      fallback: 'sans-serif' as const,
      source: 'local' as const,
      files: [{ weight: 400 as const, style: 'normal' as const, format: 'ttf' as const, file: '400.ttf' }],
      url: '/media/p/fa-boombox/400.ttf',
    };
    const reads: string[] = [];
    await buildSite({
      publishedAt: '2026-05-30T00:00:00.000Z',
      outDir,
      media: [fontAsset],
      readMedia: async (assetId, file) => {
        reads.push(`${assetId}/${file}`);
        if (assetId === 'fa-boombox' && file === '400.ttf') return Buffer.from('TTFBYT');
        const err = new Error('missing') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      },
      bundle: bundle({
        project: {
          formatVersion: 2 as const, id: 'p', name: 'Acme', slug: 'acme',
          identity: {
            name: 'Acme', colors: { primary: '#0a7' },
            typography: {
              fontFamilies: {},
              heading: { source: 'asset', family: 'Boombox', weight: 400, assetId: 'fa-boombox' },
            },
          },
          settings: { defaultLocale: 'en', locales: ['en'] },
        },
        pages: [{ id: 'home', path: '', title: 'Home' }],
      }),
    });

    // The font's face is bundled flat as _assets/<alias>-<face> (like an image), via copyMedia.
    const fa = assetAlias('fa-boombox');
    expect(reads).toContain('fa-boombox/400.ttf'); // readMedia is keyed by the ORIGINAL asset id
    expect((await readFile(join(outDir, '_assets', `${fa}-400.ttf`))).toString()).toBe('TTFBYT');

    const home = await readFile(join(outDir, 'index.html'), 'utf8');
    // The inline @font-face points at the bundled media path, page-relative — never Google — ttf format.
    expect(home).toContain('@font-face');
    expect(home).toContain(`src:url(_assets/${fa}-400.ttf) format("truetype")`);
    expect(home).toMatch(/--sw-font-heading:"Boombox",\s*sans-serif/); // CSS minified (comma spacing varies)
    expect(home).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });

  it('rebuilds cleanly, removing files from a previous build', async () => {
    const opts = {
      publishedAt: '2026-05-29T00:00:00.000Z',
      outDir,
      bundle: bundle({ pages: [{ id: 'gone', path: 'gone', title: 'Gone' }] }),
    };
    await buildSite(opts);
    await expect(readFile(join(outDir, 'gone', 'index.html'), 'utf8')).resolves.toBeTruthy();

    await buildSite({ ...opts, bundle: bundle({ pages: [{ id: 'home', path: '', title: 'Home' }] }) });
    await expect(readFile(join(outDir, 'gone', 'index.html'), 'utf8')).rejects.toBeTruthy();
    await expect(readFile(join(outDir, 'index.html'), 'utf8')).resolves.toBeTruthy();
  });
});

describe('replacePreviewPdfEmbeds', () => {
  const pdf = '<iframe src="_assets/a1-brochure.pdf" title="Company Profile" loading="lazy" class="skeleton loading w-full border-0" style="min-height:80vh"></iframe>';

  it('swaps a self-hosted PDF iframe for a static placeholder card (preserving the title, dropping the iframe)', () => {
    const out = replacePreviewPdfEmbeds(`<section>${pdf}</section>`);
    expect(out).not.toContain('<iframe');
    expect(out).toContain("Inline PDF preview isn't available");
    expect(out).toContain('Company Profile'); // title carried onto the placeholder
    expect(out).toContain('role="img"');
    expect(out).toContain('min-height:80vh'); // keeps the reserved space
  });

  it('leaves a non-PDF iframe untouched — matches the SRC, not a ".pdf" mention in another attribute', () => {
    const yt = '<iframe src="https://www.youtube.com/embed/x" title="v"></iframe>';
    expect(replacePreviewPdfEmbeds(yt)).toBe(yt);
    // a real video embed whose TITLE merely says ".pdf" must NOT be swapped
    const vimeo = '<iframe src="https://player.vimeo.com/video/123" title="Download brochure.pdf here"></iframe>';
    expect(replacePreviewPdfEmbeds(vimeo)).toBe(vimeo);
    // a query/hash after .pdf still qualifies
    expect(replacePreviewPdfEmbeds('<iframe src="_assets/a-x.pdf?v=2"></iframe>')).toContain("Inline PDF preview isn't available");
  });

  it('carries the already-escaped title through without double-encoding, but escapes a raw < / >', () => {
    // The title comes from the serialized page HTML where `&`/`"` are already entity-escaped.
    const out = replacePreviewPdfEmbeds('<iframe src="_assets/a-x.pdf" title="A &amp; B &lt;c&gt;"></iframe>');
    expect(out).toContain('A &amp; B &lt;c&gt;'); // preserved, NOT re-escaped to &amp;amp;
    expect(out).not.toContain('&amp;amp;');
    // A raw `<` (if the serializer left one) is escaped so it can't inject into the placeholder markup.
    const inj = replacePreviewPdfEmbeds('<iframe src="_assets/a-x.pdf" title="a<b onerror=x"></iframe>');
    expect(inj).toContain('a&lt;b onerror=x');
    expect(inj).not.toContain('<b onerror');
  });
});

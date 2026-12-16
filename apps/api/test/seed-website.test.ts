import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { validateTemplate } from '@sitewright/blocks';
import { GLOBAL_SNIPPET_PARTIALS, WIDGET_PARTIALS } from '@sitewright/core';
import { EXAMPLE_PROJECTS_DIR, loadSeedBundle } from '../src/seed-bundle.js';

// The built-in example project is the SiteWright website (its pitch and documentation), exported from
// the instance it is authored on by scripts/export-example.mjs. Every new installation imports it, so
// these guards read the committed bundle and fail on an export that would ship something broken, or
// something of the authoring instance's, to every installation.
const DIR = join(EXAMPLE_PROJECTS_DIR, 'sitewright');
const { manifest, bundle } = await loadSeedBundle(DIR);
const { pages, snippets, datasets, entries } = bundle;
const website = bundle.project.website!;

/** The docs' code samples (`<pre>`/`<code>`, and Handlebars written escaped as `\{{#each dataset.team}}`)
 *  render as text, so what they name (`/media/acme/…`, `dataset.faq_passengers`) is not used by the site:
 *  drop them before looking for what the templates really bind and load. */
const live = (text: string): string =>
  text
    .replace(/<pre[\s\S]*?<\/pre>/g, '')
    .replace(/<code[\s\S]*?<\/code>/g, '')
    .replace(/\\\{\{[^}]*\}\}/g, '');
const templates = [...pages.map((p) => p.source ?? ''), ...snippets.map((s) => s.source), website.mainNav ?? '', website.footer ?? ''];
const LIVE = templates.map(live).join('\n');
/** The bundle's documents without the media list itself: everything that can REFERENCE an asset. The
 *  credential and address checks read all of it, code samples included. */
const REFERENCING = JSON.stringify({ ...bundle, media: [] });
// 35.2 MB when it was first bundled (20 MB of it screen videos); the ceiling leaves room for the last
// few captures but stops an accidental upload from growing the image unnoticed.
const SIZE_BUDGET = 40 * 1024 * 1024;

/** The first match with a little context (an assertion on the whole bundle would print all of it). */
function firstMatch(text: string, re: RegExp): string | undefined {
  const m = re.exec(text);
  return m ? text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 20) : undefined;
}

function bytesUnder(dir: string): number {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .reduce((sum, e) => sum + statSync(join(e.parentPath, e.name)).size, 0);
}

describe('the seeded example project (the SiteWright website bundle)', () => {
  it('is the English-only SiteWright site with every page published', () => {
    expect(manifest.source.slug).toBe('sitewright');
    expect(bundle.project).toMatchObject({ name: 'SiteWright', slug: 'sitewright' });
    expect(bundle.project.settings).toMatchObject({ defaultLocale: 'en', locales: ['en'] });
    expect(bundle, "the authors' own notes for agents stay out of a public bundle").not.toHaveProperty('agentNotes');
    expect(pages.length).toBeGreaterThan(50);
    for (const page of pages) expect(page.status, page.id).toBe('published');
  });

  it('every page source, snippet and skeleton slot passes the no-JS template validator', () => {
    expect(website.mainNav, 'a mainNav slot').toBeTruthy();
    expect(website.footer, 'a footer slot').toBeTruthy();
    for (const page of pages) if (page.source) expect(() => validateTemplate(page.source!), `page "${page.id}"`).not.toThrow();
    for (const snippet of snippets) expect(() => validateTemplate(snippet.source), `snippet "${snippet.id}"`).not.toThrow();
    expect(() => validateTemplate(website.mainNav!)).not.toThrow();
    expect(() => validateTemplate(website.footer!)).not.toThrow();
  });

  it('every code sample is closed, so skipping the samples cannot hide the rest of a page from these checks', () => {
    for (const [i, source] of templates.entries()) {
      for (const tag of ['pre', 'code']) {
        const opened = source.match(new RegExp(`<${tag}[\\s>]`, 'g'))?.length ?? 0; // eslint-disable-line security/detect-non-literal-regexp -- a fixed tag name
        expect(source.split(`</${tag}>`).length - 1, `template #${i}: <${tag}> pairs`).toBe(opened);
      }
    }
  });

  it('every partial a template names is one of its snippets or a platform partial', () => {
    const own = new Set(snippets.map((s) => s.id));
    const named = [...new Set([...LIVE.matchAll(/\{\{>\s*([a-zA-Z0-9_-]+)/g)].map((m) => m[1]!))];
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) {
      expect(own.has(name) || name in GLOBAL_SNIPPET_PARTIALS || name in WIDGET_PARTIALS, `partial "${name}"`).toBe(true);
    }
  });

  it('every dataset a template binds has a schema and entries, and every entry belongs to a dataset', () => {
    const slugs = new Set(datasets.map((d) => d.slug));
    const withEntries = new Set(entries.map((e) => e.dataset));
    const bound = [...new Set([...LIVE.matchAll(/\bdataset\.([a-z0-9_-]+)/g)].map((m) => m[1]!))];
    expect(bound.length).toBeGreaterThan(0);
    for (const slug of bound) {
      expect(slugs.has(slug), `dataset "${slug}" is defined`).toBe(true);
      expect(withEntries.has(slug), `dataset "${slug}" has entries`).toBe(true);
    }
    for (const entry of entries) expect(slugs.has(entry.dataset), `entry ${entry.id} → ${entry.dataset}`).toBe(true);
  });

  it('every media URL in the content is an asset of the bundle, and every asset ships its files', () => {
    const ids = new Set(bundle.media.map((m) => m.id));
    const refs = [...live(REFERENCING).matchAll(/\/media\/([a-z0-9-]+)\/([A-Za-z0-9]+)-[^"'\\\s)<>]+/g)];
    expect(refs.length).toBeGreaterThan(50);
    for (const [url, slug, id] of refs) {
      expect(slug, url).toBe('sitewright');
      expect(ids.has(id!), `${url} names a bundled asset`).toBe(true);
    }
    for (const asset of bundle.media) {
      const dir = join(DIR, 'media', asset.id);
      expect(existsSync(dir), `media/${asset.id} (${asset.filename})`).toBe(true);
      expect(readdirSync(dir, { recursive: true }).length, `media/${asset.id} holds a file`).toBeGreaterThan(0);
    }
    // No remote image or video host: the site works offline and on a fresh install.
    expect(firstMatch(live(REFERENCING), /https?:\/\/[^"'\s]*\.(?:jpe?g|png|webp|gif|avif|svg|mp4|webm)\b/i)).toBeUndefined();
  });

  it('carries nothing of the instance it was exported from: no real addresses, no credentials', () => {
    // Only reserved example domains (RFC 2606): no real person's or organisation's mail address ships.
    const domains = [...new Set([...REFERENCING.matchAll(/[\w.%+-]@([\w.-]+)/g)].map((m) => m[1]!.toLowerCase().replace(/\.+$/, '')))].filter(
      (d) => /\.[a-z]{2,}$/.test(d), // a mail domain, not `@media` or a package scope
    );
    expect(domains.length).toBeGreaterThan(0);
    for (const domain of domains) expect(/(^|\.)example(\.(com|org|net))?$/.test(domain), `mail domain ${domain}`).toBe(true);
    for (const form of bundle.forms) if (form.recipient) expect(form.recipient, form.id).toMatch(/@example\.com$/);
    // Token shapes: SiteWright access keys, GitHub tokens, provider API keys. The docs name the
    // prefixes (`swk_…`), never a value.
    expect(firstMatch(REFERENCING, /\bsw[km]_[A-Za-z0-9]{12,}/)).toBeUndefined();
    expect(firstMatch(REFERENCING, /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/)).toBeUndefined();
    expect(firstMatch(REFERENCING, /\bsk-(?:or-|ant-|proj-)?[A-Za-z0-9]{20,}/)).toBeUndefined();
    // The export leaves deploy targets, SMTP and captcha secrets, members and keys out.
    expect(manifest.omitted).toEqual(expect.arrayContaining(['deploy_target_credentials', 'project_smtp_password', 'members', 'api_keys']));
    // No private-network address (the authoring instance's own host would be one). The docs' loopback
    // samples (`127.0.0.1:8080` behind a proxy) are not.
    const privateHost =
      /https?:\/\/(?:[^"'\s/:]+\.(?:local|lan|internal|home\.arpa)|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/;
    expect(firstMatch(REFERENCING, privateHost)).toBeUndefined();
    // …nor a host with a port (`http://tower:2003`), bar the loopback the docs put a proxy in front of.
    expect(firstMatch(REFERENCING, /https?:\/\/(?!(?:127\.0\.0\.1|localhost):)[^/"'\s<>\\]+:\d+/)).toBeUndefined();
  });

  it('stays within the image size budget', () => {
    expect(bytesUnder(DIR)).toBeLessThanOrEqual(SIZE_BUDGET);
  });
});

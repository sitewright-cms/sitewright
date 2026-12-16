import { describe, expect, it } from 'vitest';
import type { Page, Snippet, Template } from '@sitewright/schema';
import { WIDGET_PARTIALS } from '@sitewright/core';
import { libraryRowsInUse, type LibraryUseInput } from '../src/repo/library-use.js';

const page = (id: string, over: Partial<Page> = {}): Page => ({ id, path: id, title: id, ...over }) as Page;
const snippet = (name: string, source = '<p>x</p>'): Snippet => ({ id: name, name, source }) as Snippet;
const template = (id: string, source: string): Template => ({ id, name: id, source }) as Template;

function use(over: Partial<LibraryUseInput>): { templates: string[]; snippets: string[] } {
  const used = libraryRowsInUse({ pages: [], templates: [], snippets: [], defaultLocale: 'en', library: { templates: [], snippets: [] }, ...over });
  return { templates: [...used.templates].sort(), snippets: [...used.snippets].sort() };
}

describe('libraryRowsInUse', () => {
  it('names the library snippets a page includes, directly and through another snippet — and no others', () => {
    const library = { templates: [], snippets: [snippet('cta', '{{> badge}}'), snippet('badge'), snippet('unused')] };
    expect(use({ pages: [page('home', { source: '<div>{{> cta}}</div>' })], library }).snippets).toEqual(['badge', 'cta']);
  });

  it('reads a quoted include, which renders the same', () => {
    const library = { templates: [], snippets: [snippet('cta'), snippet('badge')] };
    expect(use({ pages: [page('home', { source: `{{> "cta"}}{{~> 'badge'}}` })], library }).snippets).toEqual(['badge', 'cta']);
  });

  it('follows a project snippet into the library, but only one that something includes', () => {
    const library = { templates: [], snippets: [snippet('badge'), snippet('card')] };
    const snippets = [snippet('mine', '{{> badge}}'), snippet('idle', '{{> card}}')];
    expect(use({ pages: [page('home', { source: '{{> mine}}' })], snippets, library }).snippets).toEqual(['badge']);
  });

  it('reads the chrome slots', () => {
    const library = { templates: [], snippets: [snippet('nav'), snippet('foot')] };
    expect(use({ website: { mainNav: '{{> nav}}', footer: '{{> foot}}' }, library }).snippets).toEqual(['foot', 'nav']);
  });

  it('★ a project snippet of the same name wins, and so does a widget: the library’s one is not in use', () => {
    const widget = Object.keys(WIDGET_PARTIALS)[0]!;
    const library = { templates: [], snippets: [snippet('cta'), snippet(widget)] };
    const pages = [page('home', { source: `{{> cta}}{{> ${widget}}}` })];
    expect(use({ pages, snippets: [snippet('cta')], library }).snippets).toEqual([]);
    expect(use({ pages, library }).snippets).toEqual(['cta']); // presence guard: without the project's own it IS in use
  });

  it('names the global templates pages use, and the snippets those include', () => {
    const library = { templates: [template('landing', '{{> badge}}'), template('article', '<p></p>')], snippets: [snippet('badge')] };
    expect(use({ pages: [page('home', { template: 'global:landing' })], library })).toEqual({ templates: ['landing'], snippets: ['badge'] });
  });

  it('a project template with the same id as a library one is the project’s own', () => {
    const library = { templates: [template('landing', '<p></p>')], snippets: [] };
    expect(use({ pages: [page('home', { template: 'landing' })], templates: [template('landing', '<b></b>')], library }).templates).toEqual([]);
  });

  it('a translation renders its owner’s code', () => {
    const library = { templates: [], snippets: [snippet('cta')] };
    const pages = [page('home', { source: '{{> cta}}', translationGroup: 'g' }), page('home-de', { locale: 'de', translationGroup: 'g' })];
    expect(use({ pages, library }).snippets).toEqual(['cta']);
  });
});

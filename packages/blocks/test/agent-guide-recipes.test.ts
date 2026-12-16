import { describe, it, expect } from 'vitest';
import { AGENT_GUIDES, SW_HELPERS } from '@sitewright/schema';
import Handlebars from 'handlebars';
import { findUnknownHelpers, renderTemplate, validateTemplate, type TemplateContext } from '../src/template.js';

/**
 * Agents copy a guide's recipe literally, so a recipe that is wrong ships on every site. Each test takes the recipe
 * OUT OF THE GUIDE (a reworded guide fails here instead of drifting away from what is tested) and renders it.
 */
const recipe = (topic: keyof typeof AGENT_GUIDES, snippet: string): string => {
  expect(AGENT_GUIDES[topic].body, `the ${topic} guide no longer contains this recipe`).toContain(snippet);
  expect(findUnknownHelpers(snippet)).toEqual([]);
  expect(() => validateTemplate(snippet)).not.toThrow();
  return snippet;
};
const ctx = (over: Record<string, unknown>): TemplateContext => over as TemplateContext;

describe('recipes in the agent guides render what they promise', () => {
  it('★ the phone link drops the (0) that would misdial', () => {
    const src = recipe('authoring', `<a href="tel:{{sw-join (sw-split company.telephone '(0)') ''}}">{{company.telephone}}</a>`);
    const html = renderTemplate(src, ctx({ company: { telephone: '+49 (0)40 123' } }));
    expect(html).toBe('<a href="tel:+4940 123">+49 (0)40 123</a>');
    expect(renderTemplate(src, ctx({ company: { telephone: '+49 40 123' } }))).toContain('tel:+49 40 123"'); // nothing to drop
  });

  it('★ the archive link stays in the reader\'s language', () => {
    const src = recipe('templates', `{{sw-url (sw-concat page.data.base '/news-' (sw-add page.data.page_no 1))}}`);
    expect(renderTemplate(src, ctx({ page: { data: { base: '/de', page_no: 2 } } }))).toBe('/de/news-3');
    expect(renderTemplate(src, ctx({ page: { data: { base: '', page_no: 2 } } }))).toBe('/news-3');
    // The premise: sw-url adds no locale prefix of its own.
    expect(renderTemplate(`{{sw-url '/news-3'}}`, ctx({ page: { locale: 'de', data: {} } }))).toBe('/news-3');
  });

  it('★ child pages sort newest first by a field in their data', () => {
    recipe('templates', '(sw-sort page.children "data.date" "desc")');
    const children = [
      { title: 'old', path: '/a', data: { date: '2026-01-01' } },
      { title: 'new', path: '/b', data: { date: '2026-09-01' } },
    ];
    expect(renderTemplate('{{#each (sw-sort page.children "data.date" "desc")}}[{{title}}]{{/each}}', ctx({ page: { children, data: {} } }))).toBe('[new][old]');
  });

  it('the third menu level lists the children of a child page', () => {
    const src = recipe('nav', '{{#each pages.services.seo._attributes.children}}<a href="{{sw-url path}}">{{title}}</a>{{/each}}');
    const pages = { services: { seo: { _attributes: { children: [{ title: 'Audit', path: '/services/seo/audit' }] } } } };
    expect(renderTemplate(src, ctx({ page: { data: {} }, pages }))).toBe('<a href="/services/seo/audit">Audit</a>');
  });

  it('an entry block rebinds the context, and @root reaches out of it', () => {
    expect(SW_HELPERS.find((h) => h.name === 'sw-pick-entry')?.summary).toContain('@root.company.name');
    const dataset = { team: [{ id: 'ana', values: { name: 'Ana' } }] };
    const html = renderTemplate('{{#sw-pick-entry dataset.team "ana"}}{{name}}|{{company.name}}|{{@root.company.name}}{{/sw-pick-entry}}', ctx({ dataset, company: { name: 'Acme' }, page: { data: {} } }));
    expect(html).toBe('Ana||Acme');
  });

  it('the image options are written so that they parse: a bare word would be read as a variable', () => {
    const syntax = SW_HELPERS.find((h) => h.name === 'sw-image')!.syntax;
    expect(syntax).toContain('loading="eager"');
    expect(syntax).toContain('format="avif"');
    const hashOf = (src: string) => {
      const node = Handlebars.parse(src).body[0] as unknown as { hash: { pairs: Array<{ value: { type: string } }> } };
      return node.hash.pairs[0]!.value.type;
    };
    expect(hashOf('{{sw-image url loading="eager"}}')).toBe('StringLiteral');
    expect(hashOf('{{sw-image url loading=eager}}')).toBe('PathExpression');
  });
});

import { describe, it, expect } from 'vitest';
import { renderTemplate } from '../src/template.js';

// Sat 20 Dec 2026, 13:00 in Berlin.
const NOW = Date.parse('2026-12-20T12:00:00Z');
const ZONE = 'Europe/Berlin';
const render = (source: string, extra: Record<string, unknown> = {}) => renderTemplate(source, { now: NOW, timeZone: ZONE, ...extra });

describe('data-sw-show-from / data-sw-show-until — the build leaves an element out of its window', () => {
  it('before its show-from the element is not in the HTML at all; from then on it is, without the attributes', () => {
    const src = '<section><div class="banner" data-sw-show-from="2026-12-24T18:00">Sale!</div><p>always</p></section>';
    expect(render(src)).toBe('<section><p>always</p></section>');
    // 18:00 on the SITE's clock = 17:00Z.
    expect(render(src, { now: Date.parse('2026-12-24T16:59:59Z') })).not.toContain('Sale!');
    expect(render(src, { now: Date.parse('2026-12-24T17:00:00Z') })).toBe('<section><div class="banner">Sale!</div><p>always</p></section>');
  });

  it('from its show-until on it is gone; a whole day means through that day', () => {
    const src = '<div data-sw-show-until="2026-12-26">Order now</div>';
    expect(render(src)).toBe('<div>Order now</div>');
    expect(render(src, { now: Date.parse('2026-12-26T22:59:59Z') })).toBe('<div>Order now</div>');
    expect(render(src, { now: Date.parse('2026-12-26T23:00:00Z') })).toBe('');
  });

  it('the preview shows the page as built at that time — same elements — and keeps the markers for the editor', () => {
    const src = '<p data-sw-show-until="2026-12-31">Live</p><p data-sw-show-from="2027-01-01">Later</p>';
    expect(render(src, { preview: true })).toBe('<p data-sw-show-until="2026-12-31">Live</p>');
  });

  it('removes the whole element with what is inside it, and nothing around it', () => {
    const src = '<ul><li>a</li><li data-sw-show-from="2027-01-01"><a href="/sale">Sale <b>soon</b></a></li><li>b</li></ul>';
    expect(render(src)).toBe('<ul><li>a</li><li>b</li></ul>');
  });

  it('a time that cannot be read leaves the element out (an announcement is never shown early)', () => {
    expect(render('<div data-sw-show-from="Christmas">Big news</div><i>x</i>')).toBe('<i>x</i>');
    expect(render('<div data-sw-show-from="2026-12-30" data-sw-show-until="2026-12-01">Backwards</div>')).toBe('');
  });

  it('a value filled in by a template is judged per entry; an empty one sets no limit', () => {
    const src = '{{#each dataset.events}}<li data-sw-show-until="{{ends}}">{{title}}</li>{{/each}}';
    const events = [
      { title: 'Past', ends: '2026-12-19' },
      { title: 'Today', ends: '2026-12-20' },
      { title: 'Open-ended', ends: '' },
    ];
    expect(render(src, { dataset: { events } })).toBe('<li>Today</li><li>Open-ended</li>');
  });

  it('without a zone the times are UTC; a time with its own zone is that moment everywhere', () => {
    const src = '<b data-sw-show-from="2026-12-20T12:30">x</b><i data-sw-show-from="2026-12-20T12:30+01:00">y</i>';
    // 12:00Z: the bare 12:30 (UTC) is still ahead; 12:30+01:00 = 11:30Z has passed.
    expect(renderTemplate(src, { now: NOW })).toBe('<i>y</i>');
  });
});

describe('the build clock — one "now" for the whole build', () => {
  it('{{sw-date "now"}} and sw-where … "now" read it, so a build "as of" a later date agrees with itself', () => {
    const later = Date.parse('2027-03-01T10:00:00Z');
    expect(renderTemplate('{{sw-date "now" "YYYY-MM-DD"}}', { now: later })).toBe('2027-03-01');
    const src = '{{#each (sw-where dataset.events "starts" "gte" "now")}}{{title}} {{/each}}';
    const events = [
      { title: 'Feb', starts: '2027-02-10' },
      { title: 'Mar', starts: '2027-03-01' },
      { title: 'Apr', starts: '2027-04-10' },
    ];
    expect(renderTemplate(src, { now: later, dataset: { events } })).toBe('Mar Apr ');
    expect(renderTemplate(src, { now: NOW, dataset: { events } })).toBe('Feb Mar Apr ');
  });

  it('is not an author binding: {{now}} renders nothing', () => {
    expect(renderTemplate('[{{now}}]', { now: NOW })).toBe('[]');
  });
});

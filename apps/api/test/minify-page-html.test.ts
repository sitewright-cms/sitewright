import { describe, expect, it } from 'vitest';
import { minifyPageHtml } from '../src/publish/build.js';

// The optional page minifier (`website.minifyHtml`) runs over author and imported markup, so it must neither
// change what that markup means nor stall a publish.
describe('minifyPageHtml', () => {
  it('collapses whitespace to one space, drops comments and keeps case, slashes and inline code', async () => {
    const out = await minifyPageHtml(
      '<!DOCTYPE html><html><head><style>\n.a { color: red }\n</style></head><body>\n\n  <!-- note -->' +
        '<p>one   <b>two</b>\n  <i>three</i></p><svg viewBox="0 0 1 1"><path d="M0 0" /></svg>' +
        '<pre>  a\n  b</pre><script>\n  let x = 1;\n</script></body></html>',
    );
    expect(out).not.toContain('note');
    expect(out).toContain('<p>one <b>two</b> <i>three</i></p>');
    expect(out).toMatch(/<svg viewBox="0 0 1 1"><path d="M0 0" ?\/><\/svg>/);
    expect(out).toContain('<pre>  a\n  b</pre>');
    expect(out).toContain('.a { color: red }');
    expect(out).toContain('let x = 1;');
  });

  it('leaves misnested and unclosed tags as written, so browsers read the page the same way', async () => {
    // Writing the implied end tags changes the result: `<b>` closed early no longer covers what follows.
    for (const html of ['<div><b>a </div> c', '<b><i>x</b> y</i> z', '<ul><li>a <li>b</ul>']) {
      expect(await minifyPageHtml(html)).toBe(html);
    }
  });

  it('does not turn a quoted value on an end tag into markup (GHSA-8qm5-hj8f-2jcg)', async () => {
    const out = await minifyPageHtml('<p>before</p><b>x</b a="><img src=x onerror=alert(1)>"><p>after</p>');
    expect(out).toContain('before');
    expect(out).toContain('after');
    expect(out).not.toMatch(/<\/b><img/);
  });

  it('handles long runs of whitespace in linear time (GHSA-8hjf-fpv2-qp3w)', async () => {
    const run = ' '.repeat(65_536);
    const started = performance.now();
    const out = await minifyPageHtml(`<img srcset="a${run}b"><p style="a:b${run}c;">text</p><!--a${run}b-->`);
    // About 19 s with html-minifier-terser 7, a few milliseconds now; the wide margin is for a loaded CI machine.
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(out).toContain('text');
    expect(out).not.toContain('<!--');
  }, 60_000);
});

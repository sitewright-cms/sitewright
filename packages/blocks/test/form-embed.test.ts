import { describe, it, expect } from 'vitest';
import type { FormPublic } from '@sitewright/schema';
import {
  resolveFormEndpoints,
  resolveFormId,
  renderFormMarkup,
  resolveFormEmbeds,
  unknownFormMessage,
  type RenderForm,
} from '../src/form-embed.js';
import { renderTemplate, TemplateError } from '../src/template.js';

const pub = (over: Partial<FormPublic> = {}): FormPublic => ({
  id: 'contact',
  fields: [
    { name: 'name', label: 'Your name', type: 'text', required: true },
    { name: 'email', label: 'Email', type: 'email', required: true, placeholder: 'you@example.com' },
    { name: 'budget', label: 'Budget', type: 'select', required: false, options: ['Under $10k', '$10k & up'] },
    { name: 'message', label: 'Message', type: 'textarea', required: true },
  ],
  submitLabel: 'Send enquiry',
  successMessage: 'Thanks — we got it.',
  errorMessage: 'Sorry, that & failed.',
  captcha: false, pow: false,
  mode: 'globalSmtp',
  ...over,
});

const ep = (id: string): string => `/f/proj1/${id}`;

/** A resolved one-form map (id `contact` unless overridden). */
const formsOf = (...defs: FormPublic[]): Record<string, RenderForm> =>
  resolveFormEndpoints(Object.fromEntries(defs.map((f) => [f.id, f])), ep);

describe('resolveFormEndpoints — per-mode endpoint precompute', () => {
  it('platform-routed modes get the caller-resolved /f endpoint', () => {
    const out = resolveFormEndpoints({ a: pub({ id: 'a' }), b: pub({ id: 'b', mode: 'userSmtp' }) }, ep);
    expect(out.a!.endpoint).toBe('/f/proj1/a');
    expect(out.b!.endpoint).toBe('/f/proj1/b');
  });
  it('thirdParty carries its own URL; a missing URL yields an empty endpoint', () => {
    const out = resolveFormEndpoints(
      { t: pub({ id: 't', mode: 'thirdParty', thirdPartyUrl: 'https://hooks.example/x' }), bare: pub({ id: 'bare', mode: 'thirdParty' }) },
      ep,
    );
    expect(out.t!.endpoint).toBe('https://hooks.example/x');
    expect(out.bare!.endpoint).toBe('');
  });
  it('contactPhp endpoints are deferred to the pass (empty here)', () => {
    expect(resolveFormEndpoints({ p: pub({ id: 'p', mode: 'contactPhp' }) }, ep).p!.endpoint).toBe('');
    expect(resolveFormEndpoints({ p: pub({ id: 'p', mode: 'contactPhpSmtp' }) }, ep).p!.endpoint).toBe('');
  });
  it('skips prototype-polluting ids', () => {
    const out = resolveFormEndpoints({ __proto__: pub({ id: '__proto__' }) } as Record<string, FormPublic>, ep);
    expect(Object.keys(out)).toEqual([]);
  });
});

describe('resolveFormId — locale-aware suffix resolution (dataset convention)', () => {
  const forms = formsOf(pub(), pub({ id: 'contact-de' }), pub({ id: 'contact-pt-br' }));
  it('prefers the locale-suffixed form, else the bare id', () => {
    expect(resolveFormId('contact', 'de', forms)).toBe('contact-de');
    expect(resolveFormId('contact', 'fr', forms)).toBe('contact');
    expect(resolveFormId('contact', undefined, forms)).toBe('contact');
  });
  it('lowercases the locale tag (pt-BR → -pt-br)', () => {
    expect(resolveFormId('contact', 'pt-BR', forms)).toBe('contact-pt-br');
  });
  it('an explicitly-suffixed id resolves itself', () => {
    expect(resolveFormId('contact-de', 'de', forms)).toBe('contact-de');
  });
  it('unknown ids and proto keys miss', () => {
    expect(resolveFormId('nope', 'de', forms)).toBeUndefined();
    expect(resolveFormId('__proto__', undefined, forms)).toBeUndefined();
    expect(resolveFormId('', undefined, forms)).toBeUndefined();
  });
  it('unknownFormMessage names every candidate tried', () => {
    expect(unknownFormMessage('x', 'de')).toContain('"x-de" or "x"');
    expect(unknownFormMessage('x', undefined)).toContain('"x"');
  });
});

describe('renderFormMarkup — the {{sw-form}} markup contract', () => {
  const form = formsOf(pub())['contact']!;
  const html = renderFormMarkup('contact', form);
  it('emits the FORM_CSS/FORM_JS wrapper contract with the reference and NO endpoint', () => {
    // Native constraint validation is ON (no `novalidate`) so a click on an incomplete form fires the
    // browser's own "please fill this in" prompt on the first invalid field.
    expect(html).toContain('<form data-sw-block="Form" data-sw-component="form" data-sw-form="contact">');
    expect(html).not.toContain('novalidate');
    expect(html).not.toContain('data-sw-endpoint');
    expect(html).not.toContain('action=');
  });
  it('renders every field type with label/required/placeholder/options', () => {
    expect(html).toContain('<label data-sw-part="field"><span data-sw-part="label">Your name</span><input type="text" name="name" required /></label>');
    expect(html).toContain('<input type="email" name="email" required placeholder="you@example.com" />');
    expect(html).toContain('<select name="budget"><option value="">—</option><option value="Under $10k">Under $10k</option><option value="$10k &amp; up">$10k &amp; up</option></select>');
    expect(html).toContain('<textarea name="message" required></textarea>');
  });
  it('★ a select shows its placeholder as the empty first option (it used to be dropped for a dash)', () => {
    const size = { name: 'size', label: 'Size', type: 'select' as const, required: true, placeholder: 'Choose <one>', options: ['S'] };
    const out = renderFormMarkup('contact', formsOf(pub({ fields: [size] }))['contact']!);
    expect(out).toContain('<option value="">Choose &lt;one&gt;</option><option value="S">S</option>');
  });
  it('renders a radio group as a fieldset of option inputs (required propagates to the inputs)', () => {
    const f = formsOf(pub({ fields: [{ name: 'plan', label: 'Plan', type: 'radio', required: true, options: ['Basic', 'Pro'] }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    expect(out).toContain('<fieldset data-sw-part="field"><legend data-sw-part="label">Plan</legend>');
    expect(out).toContain('<label class="sw-form-opt"><input type="radio" name="plan" value="Basic" required /><span>Basic</span></label>');
    expect(out).toContain('<input type="radio" name="plan" value="Pro" required />');
  });
  it('renders a REQUIRED checkbox GROUP — same name, no per-box HTML required, fieldset carries data-sw-required', () => {
    const f = formsOf(pub({ fields: [{ name: 'features', label: 'Features', type: 'checkbox', required: true, options: ['SEO', 'Analytics'] }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    // HTML has no "at least one checkbox" rule, so the group carries `data-sw-required` — FORM_JS enforces it
    // via setCustomValidity so the browser still blocks + focuses the group on submit.
    expect(out).toContain('<fieldset data-sw-part="field" data-sw-required><legend data-sw-part="label">Features</legend>');
    expect(out).toContain('<input type="checkbox" name="features" value="SEO" /><span>SEO</span>');
    expect(out).toContain('<input type="checkbox" name="features" value="Analytics" />');
    expect(out).not.toContain('value="SEO" required'); // a checkbox group box is never HTML-required
  });
  it('an OPTIONAL checkbox group carries no data-sw-required marker', () => {
    const f = formsOf(pub({ fields: [{ name: 'features', label: 'Features', type: 'checkbox', required: false, options: ['SEO', 'Analytics'] }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    expect(out).toContain('<fieldset data-sw-part="field"><legend data-sw-part="label">Features</legend>');
    expect(out).not.toContain('data-sw-required');
  });
  it('renders a single (option-less) checkbox as an inline box + label, honouring required', () => {
    const f = formsOf(pub({ fields: [{ name: 'agree', label: 'I agree to the terms', type: 'checkbox', required: true }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    expect(out).toContain('<label data-sw-part="field" class="sw-form-check"><input type="checkbox" name="agree" value="Yes" required /><span data-sw-part="label">I agree to the terms</span></label>');
    expect(out).not.toContain('<fieldset'); // not a group
  });

  // DATE / TIME / DATETIME — a TEXT input carrying the DateTimePicker marker, never `type="date"`.
  // Putting the marker on a native date input stacks the brand popup on top of the browser's own
  // picker; the component's contract is explicit that the marker belongs on a text input. Without JS
  // the field stays an ordinary text box the visitor can type into, and it still submits.
  it.each([
    ['date', 'date'],
    ['time', 'time'],
    ['datetime', 'datetime'],
  ])('renders a %s field as a themed picker on a text input', (type, mode) => {
    const f = formsOf(pub({ fields: [{ name: 'slot', label: 'Preferred slot', type: type as 'date', required: true }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    expect(out).toContain(
      `<label data-sw-part="field"><span data-sw-part="label">Preferred slot</span>` +
        `<input type="text" name="slot" required data-sw-component="datetimepicker" data-mode="${mode}" /></label>`,
    );
    expect(out).not.toContain(`type="${type}"`); // never the native control
  });

  it('a date field keeps its placeholder and optional state', () => {
    const f = formsOf(pub({ fields: [{ name: 'when', label: 'When', type: 'date', required: false, placeholder: 'Pick a day' }] }))['contact']!;
    const out = renderFormMarkup('contact', f);
    expect(out).toContain('<input type="text" name="when" placeholder="Pick a day" data-sw-component="datetimepicker" data-mode="date" />');
  });

  it('renders submit + hidden success/error parts with escaped copy', () => {
    expect(html).toContain('<button type="submit" data-sw-part="submit" class="btn btn-primary">Send enquiry</button>');
    expect(html).toContain('<p data-sw-part="success" role="status" hidden>Thanks — we got it.</p>');
    expect(html).toContain('<p data-sw-part="error" role="alert" hidden>Sorry, that &amp; failed.</p>');
  });
  it('omits the honeypot (the pass injects it) and adds a class= when given', () => {
    expect(html).not.toContain('_hpt');
    expect(renderFormMarkup('contact', form, { class: 'card p-8' })).toContain('<form data-sw-block="Form" class="card p-8" data-sw-component="form"');
  });
  it('emits the inert captcha placeholder only for opted-in platform-routed forms', () => {
    const cap = formsOf(pub({ captcha: true }))['contact']!;
    expect(renderFormMarkup('contact', cap)).toContain('<div data-sw-part="captcha"></div>');
    const third = formsOf(pub({ captcha: true, pow: false, mode: 'thirdParty', thirdPartyUrl: 'https://x.example/y' }))['contact']!;
    expect(renderFormMarkup('contact', third)).not.toContain('data-sw-part="captcha"');
  });
});

describe('resolveFormEmbeds — the data-sw-form resolution pass', () => {
  const authored = '<form data-sw-form="contact"><input name="name" /></form>';

  it('injects the platform endpoint + component marker + honeypot, and strips the marker on publish', () => {
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub()) });
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
    expect(out).toContain('data-sw-component="form"');
    expect(out).toContain('name="_hpt"');
    expect(out).not.toContain('data-sw-form');
    // The honeypot carries its OWN inline hiding style, so it stays invisible wherever FORM_CSS's
    // `[data-sw-block="Form"]`-scoped rule does not reach (see the marker tests below).
    expect(out).toMatch(/data-sw-part="hp"[^>]*style="position:absolute;left:-9999px/);
  });
  // WHERE `data-sw-block="Form"` COMES FROM on a hand-authored form. This pass does not add it; renderTemplate's
  // later addComponentBlockMarkers pass does, on BOTH surfaces (preview and publish both render through
  // renderTemplate). FORM_CSS keys on it, so hand-authored forms get the platform form sheet everywhere.
  it('does not stamp data-sw-block itself — only the component marker', () => {
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub()) });
    expect(out).toContain('data-sw-component="form"');
    expect(out).not.toContain('data-sw-block');
  });
  it.each([
    ['preview', true],
    ['publish', false],
  ])('a hand-authored form rendered for %s DOES carry data-sw-block="Form"', (_surface, preview) => {
    const out = renderTemplate(authored, { forms: formsOf(pub()), preview });
    expect(out).toMatch(/<form [^>]*data-sw-component="form" data-sw-block="Form"/);
  });
  it('an author-written data-sw-block LABEL is kept, so only the inline style hides the honeypot there', () => {
    const labelled = '<form data-sw-form="contact" data-sw-block="Contact form"><input name="name" /></form>';
    const out = renderTemplate(labelled, { forms: formsOf(pub()) });
    expect(out).toContain('data-sw-block="Contact form"');
    expect(out).not.toContain('data-sw-block="Form"');
    expect(out).toMatch(/data-sw-part="hp"[^>]*style="position:absolute;left:-9999px/);
  });
  it('keeps the data-sw-form marker in preview', () => {
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub()), preview: true });
    expect(out).toContain('data-sw-routed="contact"');
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
  });
  it('resolves the locale-suffixed form on a locale page', () => {
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub(), pub({ id: 'contact-de' })), locale: 'de' });
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact-de"');
  });
  it('thirdParty posts to its own URL', () => {
    const out = resolveFormEmbeds(authored, {
      forms: formsOf(pub({ mode: 'thirdParty', thirdPartyUrl: 'https://hooks.example/x?a=1&b=2' })),
    });
    expect(out).toContain('data-sw-endpoint="https://hooks.example/x?a=1&amp;b=2"');
  });
  it('contactPhp gets the page-relative contact.php + the hidden _form dispatch field', () => {
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub({ mode: 'contactPhp' })), siteRoot: '../../' });
    expect(out).toContain('data-sw-endpoint="../../contact.php"');
    expect(out).toContain('<input type="hidden" name="_form" value="contact"');
  });
  it('contactPhpSmtp is indistinguishable from contactPhp at the markup layer', () => {
    // The two php modes differ only INSIDE the generated PHP; the page must not reveal which.
    const out = resolveFormEmbeds(authored, { forms: formsOf(pub({ mode: 'contactPhpSmtp' })), siteRoot: '../../' });
    expect(out).toContain('data-sw-endpoint="../../contact.php"');
    expect(out).toContain('<input type="hidden" name="_form" value="contact"');
    expect(out).not.toMatch(/smtp/i);
  });
  it('does not duplicate an authored _form input or honeypot', () => {
    const src = '<form data-sw-form="contact"><input name="_form" value="contact" /><input name="_hpt" /></form>';
    const out = resolveFormEmbeds(src, { forms: formsOf(pub({ mode: 'contactPhp' })) });
    expect(out.match(/name="_form"/g)).toHaveLength(1);
    expect(out.match(/name="_hpt"/g)).toHaveLength(1);
  });
  it('owns endpoint + redirect: overwrites an authored endpoint, sets/deletes redirect from the definition', () => {
    const src = '<form data-sw-form="contact" data-sw-endpoint="https://evil.example/steal" data-sw-redirect="/stale"></form>';
    const out = resolveFormEmbeds(src, { forms: formsOf(pub()) });
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
    expect(out).not.toContain('data-sw-redirect');
    const withRedirect = resolveFormEmbeds(authored, { forms: formsOf(pub({ redirectUrl: '/thanks' })) });
    expect(withRedirect).toContain('data-sw-redirect="/thanks"');
  });
  describe('captcha widget — one project provider, three shapes', () => {
    const cap = formsOf(pub({ captcha: true }));
    const HC = { provider: 'hcaptcha' as const, siteKey: 'site-1' };
    const V2 = { provider: 'recaptcha-v2' as const, siteKey: '6Labc' };
    const V3 = { provider: 'recaptcha-v3' as const, siteKey: '6Lxyz' };

    it('upgrades an authored/helper placeholder with the provider’s class + sitekey', () => {
      const src = '<form data-sw-form="contact"><div data-sw-part="captcha" class="my-cap"></div></form>';
      expect(resolveFormEmbeds(src, { forms: cap, captcha: HC })).toContain('class="my-cap h-captcha"');
      expect(resolveFormEmbeds(src, { forms: cap, captcha: V2 })).toContain('class="my-cap g-recaptcha"');
      expect(resolveFormEmbeds(src, { forms: cap, captcha: HC })).toContain('data-sitekey="site-1"');
    });

    it('appends the widget div when no placeholder exists', () => {
      expect(resolveFormEmbeds(authored, { forms: cap, captcha: HC })).toContain('<div class="h-captcha" data-sw-part="captcha" data-sitekey="site-1"></div>');
      expect(resolveFormEmbeds(authored, { forms: cap, captcha: V2 })).toContain('<div class="g-recaptcha" data-sw-part="captcha" data-sitekey="6Labc"></div>');
    });

    it('★ marks the FORM with the provider, which is the only way v3 is detectable', () => {
      // reCAPTCHA v3 renders no widget at all — it is a script that runs on submit. The runtime and
      // the published page's CSP both switch on this attribute; a widget class could not carry it.
      const out = resolveFormEmbeds(authored, { forms: cap, captcha: V3 });
      expect(out).toContain('data-sw-captcha="recaptcha-v3"');
      expect(out).toContain('name="g-recaptcha-response"');
      expect(out).not.toContain('g-recaptcha"'); // no widget div
      expect(resolveFormEmbeds(authored, { forms: cap, captcha: HC })).toContain('data-sw-captcha="hcaptcha"');
    });

    it('withholds everything when the PROJECT has configured no captcha (inert, not broken)', () => {
      const out = resolveFormEmbeds('<form data-sw-form="contact"><div data-sw-part="captcha"></div></form>', { forms: cap });
      expect(out).not.toContain('h-captcha"');
      expect(out).not.toContain('data-sitekey');
      expect(out).not.toContain('data-sw-captcha');
    });

    it('withholds the widget for non-platform-routed modes (cannot be verified)', () => {
      const third = formsOf(pub({ captcha: true, pow: false, mode: 'thirdParty', thirdPartyUrl: 'https://x.example/y' }));
      const out = resolveFormEmbeds(authored, { forms: third, captcha: HC });
      expect(out).not.toContain('h-captcha');
      expect(out).not.toContain('data-sw-captcha');
    });
  });

  describe('status markers (a code-first form used to confirm nothing)', () => {
    it('marks the submit control and appends the definition’s success + error panels', () => {
      const out = resolveFormEmbeds(
        '<form data-sw-form="contact"><input name="name" /><button type="submit">Send</button></form>',
        { forms: formsOf(pub()) },
      );
      expect(out).toContain('<button type="submit" data-sw-part="submit">Send</button>');
      // non-ASCII stays literal (the pass serializes in utf8 entity mode, like directives.ts)
      expect(out).toContain('<p data-sw-part="success" role="status" hidden>Thanks — we got it.</p>');
      // the message is escaped on the way in (the fixture's error text carries a bare &)
      expect(out).toContain('<p data-sw-part="error" role="alert" hidden>Sorry, that &amp; failed.</p>');
    });
    it('marks a <button> with no type, which submits by default', () => {
      const out = resolveFormEmbeds('<form data-sw-form="contact"><button>Go</button></form>', { forms: formsOf(pub()) });
      expect(out).toContain('<button data-sw-part="submit">Go</button>');
    });
    it('never mistakes a type="button" control for the submit', () => {
      const out = resolveFormEmbeds(
        '<form data-sw-form="contact"><button type="button">+</button></form>',
        { forms: formsOf(pub()) },
      );
      expect(out).not.toContain('data-sw-part="submit"');
    });
    it('marks an <input type="submit"> too', () => {
      const out = resolveFormEmbeds('<form data-sw-form="contact"><input type="submit" value="Go" /></form>', {
        forms: formsOf(pub()),
      });
      expect(out).toMatch(/<input type="submit" value="Go" data-sw-part="submit"/);
    });
    it('leaves the author’s own status markup alone — placement, wording and classes', () => {
      const authoredParts =
        '<form data-sw-form="contact">' +
        '<p data-sw-part="success" class="ok" hidden>Bestellung eingegangen</p>' +
        '<p data-sw-part="error" class="bad" hidden>Fehler</p>' +
        '<button type="button" data-sw-part="submit">Senden</button>' +
        '<button type="submit">decoy</button>' +
        '</form>';
      const out = resolveFormEmbeds(authoredParts, { forms: formsOf(pub()) });
      expect(out).toContain('<p data-sw-part="success" class="ok" hidden>Bestellung eingegangen</p>');
      expect(out).toContain('<p data-sw-part="error" class="bad" hidden>Fehler</p>');
      expect(out).toContain('<button type="button" data-sw-part="submit">Senden</button>');
      expect(out).toContain('<button type="submit">decoy</button>'); // the marked one already exists
      expect(out.match(/data-sw-part="success"/g)).toHaveLength(1);
      expect(out.match(/data-sw-part="submit"/g)).toHaveLength(1);
    });
    it('gives each form on the page its own panels', () => {
      const out = resolveFormEmbeds('<form data-sw-form="contact"></form><form data-sw-form="newsletter"></form>', {
        forms: formsOf(pub(), pub({ id: 'newsletter' })),
      });
      expect(out.match(/data-sw-part="success"/g)).toHaveLength(2);
      expect(out.match(/data-sw-part="error"/g)).toHaveLength(2);
    });
    it('a form with no submit control still gets its panels', () => {
      const out = resolveFormEmbeds(authored, { forms: formsOf(pub()) });
      expect(out).not.toContain('data-sw-part="submit"');
      expect(out).toContain('data-sw-part="success"');
    });
  });
  it('resolves two distinct forms on the same page independently', () => {
    const html = '<form data-sw-form="contact"></form><form data-sw-form="newsletter"></form>';
    const out = resolveFormEmbeds(html, { forms: formsOf(pub(), pub({ id: 'newsletter' })) });
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
    expect(out).toContain('data-sw-routed="newsletter"');
    // each form gets its own honeypot, not a shared one
    expect(out.match(/name="_hpt"/g)).toHaveLength(2);
  });
  it('throws for a non-<form> carrier', () => {
    expect(() => resolveFormEmbeds('<div data-sw-form="contact"></div>', { forms: formsOf(pub()) })).toThrow(/must be on a <form>/);
  });
  it('throws loudly for an unknown form id, naming every candidate', () => {
    expect(() => resolveFormEmbeds(authored, { forms: formsOf(pub({ id: 'other' })), locale: 'de' })).toThrow(
      /unknown form "contact" — no form "contact-de" or "contact" exists/,
    );
  });
  it('is a byte-identical no-op without a forms map (surface unsupported) or without a real carrier', () => {
    expect(resolveFormEmbeds(authored, {})).toBe(authored);
    const prose = '<p>Use the data-sw-form attribute to embed a form.</p>';
    expect(resolveFormEmbeds(prose, { forms: formsOf(pub()) })).toBe(prose);
  });
  it('survives an attribute round-trip with quotes/ampersands intact', () => {
    const src = '<form data-sw-form="contact" data-x="a &quot;b&quot; &amp; c"><input name="name" /></form>';
    const out = resolveFormEmbeds(src, { forms: formsOf(pub()) });
    expect(out).toContain('data-x="a &quot;b&quot; &amp; c"');
  });
});

describe('{{sw-form}} through renderTemplate (helper + pass composed)', () => {
  const forms = formsOf(pub(), pub({ id: 'contact-de', submitLabel: 'Absenden' }));
  it('renders the full form with the endpoint injected', () => {
    const out = renderTemplate('<section>{{sw-form "contact"}}</section>', { forms });
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
    expect(out).toContain('<button type="submit" data-sw-part="submit" class="btn btn-primary">Send enquiry</button>');
    expect(out).toContain('name="_hpt"');
    expect(out).not.toContain('data-sw-form');
  });
  it('resolves the locale variant from page.locale and keeps the marker in preview', () => {
    const out = renderTemplate('{{sw-form "contact"}}', { forms, page: { locale: 'de' }, preview: true });
    expect(out).toContain('data-sw-routed="contact-de"');
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact-de"');
    expect(out).toContain('>Absenden</button>');
  });
  it('passes the class= hash onto the wrapper', () => {
    const out = renderTemplate('{{sw-form "contact" class="card p-8"}}', { forms });
    expect(out).toContain('class="card p-8"');
  });
  it('renders nothing on a surface without a forms map (e.g. snippet hover preview)', () => {
    expect(renderTemplate('<div>{{sw-form "contact"}}</div>', {})).toBe('<div></div>');
  });
  it('throws a TemplateError for an unknown id', () => {
    expect(() => renderTemplate('{{sw-form "nope"}}', { forms })).toThrow(TemplateError);
    expect(() => renderTemplate('{{sw-form "nope"}}', { forms })).toThrow(/unknown form "nope"/);
  });
  it('throws a clear error for a missing/empty form id ({{sw-form}} with no argument)', () => {
    expect(() => renderTemplate('{{sw-form}}', { forms })).toThrow(/needs a form id/);
    expect(() => renderTemplate('<form data-sw-form=""></form>', { forms })).toThrow(/needs a form id/);
  });
  it('throws a TemplateError for an authored unknown data-sw-form reference too', () => {
    expect(() => renderTemplate('<form data-sw-form="nope"></form>', { forms })).toThrow(TemplateError);
  });
  it('exposes the public definitions as {{forms.*}} (recipient is stripped upstream)', () => {
    expect(renderTemplate('{{forms.contact.submitLabel}}', { forms })).toBe('Send enquiry');
  });
  it('composes with data-sw-text directives inside a hand-authored form (directives resolve first)', () => {
    const src = '<form data-sw-form="contact"><span data-sw-text="cta">Default</span><input name="name" /></form>';
    const out = renderTemplate(src, { forms, page: { data: { cta: 'Localized label' } } });
    expect(out).toContain('Localized label');
    // ROUTED forms carry no endpoint: only their id + the routed marker. The URL is assembled at
    // runtime from the encoded blob, so it is never a ready-to-POST address in the markup.
    expect(out).not.toContain('data-sw-endpoint');
    expect(out).toContain('data-sw-routed="contact"');
  });
});

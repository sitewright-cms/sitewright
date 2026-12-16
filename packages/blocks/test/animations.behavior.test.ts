// @vitest-environment jsdom
/// <reference lib="dom" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANIMATION_JS } from '../src/animations.js';
import { SW_DURATION_DEFAULT } from '../src/timing.js';

// Runs the REAL shipped runtime and reads the inline transition it leaves on the element. jsdom computes no
// stylesheet transitions, so the computed style (what the author's CSS resolved to) is supplied.
function armWith(transitionProperty: string, transitionDuration: string, attrs = ''): CSSStyleDeclaration {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, addListener() {} }));
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const cs = real(el, pseudo);
    if (!(el as Element).hasAttribute('data-sw-animation')) return cs;
    return new Proxy(cs, {
      get: (t, k) => (k === 'transitionProperty' ? transitionProperty : k === 'transitionDuration' ? transitionDuration : Reflect.get(t, k)),
    });
  });
  document.body.innerHTML = `<div data-sw-animation="fade-up" ${attrs}>x</div>`;
  (0, eval)(ANIMATION_JS);
  return document.querySelector<HTMLElement>('[data-sw-animation]')!.style;
}

describe('an entrance survives the author’s own transition', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('★ adds the fade when a hover effect names only transform, and leaves the hover its own duration', () => {
    const s = armWith('transform', '0.2s');
    expect(s.transitionProperty.replace(/\s/g, '')).toBe('transform,opacity');
    expect(s.transitionDuration.replace(/\s/g, '')).toBe(`0.2s,${SW_DURATION_DEFAULT}ms`);
  });

  it.each([
    ['box-shadow, transform', '0.1s, 0.3s', '0.1s,0.3s'],
    ['transform, translate, scale', '0.3s', '0.3s,0.3s,0.3s'], // a shorter list repeats
  ])('pairs every named property with its own duration: %s', (named, durations, kept) => {
    expect(armWith(named, durations).transitionDuration.replace(/\s/g, '')).toBe(`${kept},${SW_DURATION_DEFAULT}ms`);
  });

  it('restores both when the author’s transition names neither', () => {
    expect(armWith('outline-color', '0.2s').transitionProperty.replace(/\s/g, '')).toBe('outline-color,opacity,transform');
  });

  it('does not take a longer name for the one it looks for', () => {
    expect(armWith('transform-origin', '0.2s').transitionProperty.replace(/\s/g, '')).toBe('transform-origin,opacity,transform');
  });

  it.each(['opacity', 'opacity, transform', 'all'])('leaves a transition that covers the fade alone: %s', (named) => {
    expect(armWith(named, '0.8s').transitionProperty).toBeFalsy();
  });

  it('data-sw-duration still sets the whole entrance', () => {
    expect(armWith('transform', '0.2s', 'data-sw-duration="900"').transitionDuration).toBe('900ms');
  });
});

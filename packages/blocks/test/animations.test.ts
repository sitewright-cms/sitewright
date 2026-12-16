import { describe, it, expect } from 'vitest';
import {
  ANIMATION_CSS,
  ANIMATION_JS,
  ANIMATION_NOSCRIPT,
  ANIMATION_EFFECTS,
  usesAnimations,
} from '../src/animations.js';

describe('animation stylesheet', () => {
  it('gates ALL motion behind prefers-reduced-motion: no-preference', () => {
    expect(ANIMATION_CSS.startsWith('@media (prefers-reduced-motion: no-preference){')).toBe(true);
    expect(ANIMATION_CSS.trimEnd().endsWith('}')).toBe(true);
  });

  it('hides non-banner content from FIRST PAINT (not gated on a JS-added class → no show/hide flash)', () => {
    // The hidden rule is 0-specificity-wrapped so the non-banner branch hides BEFORE the runtime runs:
    // there is no `.sw-XXX-init{opacity:0}` class gate that would leave content painted visible until the
    // deferred script hides it (the old cause of the show→hide→animate flash behind the preloader).
    expect(ANIMATION_CSS).toContain(
      '[data-sw-animation]:where(:not([data-sw-component="banner"]):not(.sw-animation-active),.sw-animation-init){opacity:0',
    );
    // The hide still lives inside the reduced-motion gate, so a reduced-motion visitor is never hidden.
    for (const line of ANIMATION_CSS.split('\n')) {
      if (line.includes('opacity:0')) expect(line).not.toMatch(/^\s*\[data-sw-animation\]\s*\{/);
    }
  });

  it('declares the reveal transition UNCONDITIONALLY (not on the hidden selector) so the reveal ANIMATES, not pops', () => {
    // REGRESSION GUARD: if the transition-property lived on the `:where()` hidden selector, adding
    // `.sw-animation-active` would make the element STOP matching it — so the transition would vanish in
    // the SAME style recalc that flips opacity/transform → the reveal would POP. It MUST sit on a bare
    // `[data-sw-animation]{…}` rule so it is present in BOTH the hidden and revealed states.
    expect(ANIMATION_CSS).toContain('[data-sw-animation]{transition-property:opacity,transform;transition-duration:450ms');
    // No `:where(...)`-gated rule may (re)declare transition-property — that reintroduces the pop coupling.
    for (const line of ANIMATION_CSS.split('\n')) {
      if (line.includes('transition-property')) expect(line).not.toContain(':where(');
    }
  });

  it('is PE-first via a CSS self-heal failsafe + a noscript un-hide (never strands content hidden)', () => {
    // A non-banner element the runtime never ARMS reveals itself after a grace period (JS off / script
    // failed) — content is never stranded invisible.
    expect(ANIMATION_CSS).toContain(
      '[data-sw-animation]:not([data-sw-component="banner"]):not(.sw-animation-armed):not(.sw-animation-active){animation:sw-anim-reveal',
    );
    expect(ANIMATION_CSS).toContain('@keyframes sw-anim-reveal{to{opacity:1;transform:none;pointer-events:auto}}');
    // The no-JS override cancels the first-paint hide + failsafe immediately (mirrors SVG_ANIM_NOSCRIPT).
    expect(ANIMATION_NOSCRIPT).toContain('[data-sw-animation]{opacity:1!important');
    expect(ANIMATION_NOSCRIPT).toContain('animation:none!important');
    expect(ANIMATION_NOSCRIPT).toContain('pointer-events:auto!important');
  });

  it('defines an initial transform for every directional effect (plain fade is the base rule)', () => {
    for (const effect of ANIMATION_EFFECTS) {
      if (effect === 'fade') continue; // base rule, no dedicated transform
      expect(ANIMATION_CSS).toContain(`[data-sw-animation="${effect}"]:where(`);
      expect(ANIMATION_CSS).toMatch(new RegExp(`\\[data-sw-animation="${effect}"\\]:where\\([^{]*\\)\\{transform:`));
    }
  });

  it('reveals via .sw-animation-active as the LAST rule (wins on specificity — (0,2,0) beats (0,1,0))', () => {
    const reveal = ANIMATION_CSS.indexOf('[data-sw-animation].sw-animation-active');
    expect(reveal).toBeGreaterThan(-1);
    expect(ANIMATION_CSS).toContain('opacity:1;pointer-events:auto;transform:none');
    // No effect/hidden transform rule after the reveal rule (it must be last so nothing overrides it).
    expect(ANIMATION_CSS.slice(reveal)).not.toContain(']:where(');
  });

  it('suspends pointer-events while hidden (invisible content must not be clickable)', () => {
    expect(ANIMATION_CSS).toContain('pointer-events:none');
  });

  it('cannot break out of a <style> block', () => {
    expect(ANIMATION_CSS.toLowerCase()).not.toContain('</style');
    expect(ANIMATION_NOSCRIPT.toLowerCase()).not.toContain('</style');
  });
});

describe('animation runtime', () => {
  it('bails out without IntersectionObserver and under prefers-reduced-motion', () => {
    expect(ANIMATION_JS).toContain("'IntersectionObserver' in window");
    expect(ANIMATION_JS).toContain('(prefers-reduced-motion: reduce)');
  });

  it('ARMS each element (cancels the CSS failsafe) and reveals via sw-animation-active', () => {
    // The runtime no longer HIDES via JS (CSS hides from first paint); it ARMS so the self-heal failsafe
    // stands down, then reveals in-view elements by adding .sw-animation-active.
    expect(ANIMATION_JS).toContain("classList.add('sw-animation-armed')");
    expect(ANIMATION_JS).toContain("classList.add('sw-animation-active')");
  });

  it('never suppresses/restores an inline transition (no transition:none reflow hack) — CSS hides pre-paint', () => {
    // Since content is hidden from FIRST PAINT by CSS, there is no already-painted state to suppress an
    // animate-OUT for: the reveal is the only transition, so the runtime must not touch el.style.transition.
    // THE TRANSITION WRITES ARE THE REAL GUARD — the hack is "set transition:none, force a reflow,
    // restore", and it is impossible without them. A blanket ban on `offsetHeight` used to stand in for
    // it, but that proxy stopped being valid once the runtime read layout legitimately (measuring an
    // element's untransformed box, so an animation cannot feed its own trigger). Ban the hack itself.
    expect(ANIMATION_JS).not.toContain("el.style.transition='none'");
    expect(ANIMATION_JS).not.toContain("el.style.transition=''");
  });

  it('EXCLUDES Banner roots from the scroll observer (a data-sw-animation Banner drives its own entrance on reveal)', () => {
    expect(ANIMATION_JS).toContain('[data-sw-animation]:not([data-sw-component="banner"])');
  });

  it('applies data-sw-delay + data-sw-duration inline (clamped via swMs) and resolves easing via a fixed allowlist', () => {
    expect(ANIMATION_JS).toContain('Math.max(0,Math.min(v,20000))'); // shared swMs clamp (timing.ts)
    expect(ANIMATION_JS).toContain('parseInt');
    expect(ANIMATION_JS).toContain('isNaN(v)?def'); // non-numeric attribute → falls back to the default → no inline style
    expect(ANIMATION_JS).toContain("swMs(el,'data-sw-duration',0)"); // custom duration read via the shared primitive
    expect(ANIMATION_JS).toContain("swMs(el,'data-sw-delay',0)"); // custom delay read via the shared primitive
    expect(ANIMATION_JS).toContain('el.style.transitionDuration=duration'); // applied inline
    expect(ANIMATION_JS).toContain('el.style.transitionDelay=delay'); // applied inline
    // Easing values resolve through a NULL-PROTOTYPE map, so a hostile key
    // ('constructor', 'toString') misses instead of resolving to an inherited
    // member; the attribute string itself is never assigned to a style property.
    expect(ANIMATION_JS).toContain('var EASINGS=Object.create(null)');
    expect(ANIMATION_JS).not.toMatch(/style\.transitionTimingFunction=el\.getAttribute/);
  });

  it('default duration is 450ms (SW_DURATION_DEFAULT) in the CSS; a custom data-sw-duration overrides inline', () => {
    expect(ANIMATION_CSS).toContain('transition-duration:450ms');
    // The runtime only writes an inline transitionDuration when data-sw-duration>0, so unset falls through
    // to the CSS default; when set, the inline value wins.
    expect(ANIMATION_JS).toContain('if(duration>0)el.style.transitionDuration=duration');
  });

  it('REPLAYS by default via a SEPARATE full-viewport RESET observer (exitIo); resets only on a FULL exit, either direction', () => {
    // Default = replay: the element is only unobserved when the author opts into play-once.
    expect(ANIMATION_JS).toContain("getAttribute('data-sw-once')==='true'");
    expect(ANIMATION_JS).not.toContain("getAttribute('data-sw-once')!=='false'"); // old play-once default is gone
    expect(ANIMATION_JS).toContain('el.__swIo.unobserve(el)');
    // The reset lives in a DEDICATED full-viewport observer (rootMargin 0, threshold [0]) whose ratio===0
    // fires EXACTLY when no part is on screen — top OR bottom. So (a) content resting in view (incl. the -20%
    // observer's bottom-margin band) is never reset while visible, and (b) an element scrolled fully off the
    // BOTTOM still resets — which a single -20% observer can't see (it reads ratio 0 at the -20% line and
    // never fires again below it), which is what broke bottom-exit replay.
    expect(ANIMATION_JS).toContain('var exitIo=new IntersectionObserver(');
    expect(ANIMATION_JS).toMatch(/exitIo=new IntersectionObserver\([\s\S]*?\},\{threshold:\[0\],root:scrollRoot\}\)/);
    expect(ANIMATION_JS).toContain("!entry.isIntersecting&&entry.target.classList.contains('sw-animation-active')");
    expect(ANIMATION_JS).toContain("entry.target.classList.remove('sw-animation-active')");
    // Every armed element is observed by BOTH its reveal observer and the reset observer.
    expect(ANIMATION_JS).toContain('revealIo.observe(el)');
    expect(ANIMATION_JS).toContain('exitIo.observe(el)');
    // The old single-observer reset machinery (WeakSet gate + boundingClientRect off-screen probe) is GONE.
    expect(ANIMATION_JS).not.toContain('new WeakSet()');
    expect(ANIMATION_JS).not.toContain('r.top>=vp');
  });

  it('★ resets on !isIntersecting, NEVER on intersectionRatio===0', () => {
    // These are not interchangeable. The ratio is ALSO 0 when the element is exactly TOUCHING the root
    // edge — zero area, but present — which is the instant it arrives while scrolling UP. Testing the
    // ratio therefore reset an element at the very moment the reveal observer was announcing it: the
    // two fought over one frame, the reset won, and with a single threshold there was no later
    // callback to undo it, so the element stayed hidden for the rest of the session.
    expect(ANIMATION_JS).toContain('!entry.isIntersecting');
    expect(ANIMATION_JS).not.toContain('entry.intersectionRatio===0');
  });

  it('★ RE-OFFERS a reveal the layout check declined, instead of dropping it', () => {
    // intersectionRatio saturates as an element enters, so once the last threshold is crossed the
    // observer goes quiet. A declined reveal is therefore declined FOREVER unless something re-offers
    // it — which is precisely how the flicker fix (#900) left fade-up and slide-up permanently
    // invisible on the way back up. The queue is drained against the LAYOUT box on scroll.
    expect(ANIMATION_JS).toContain('swDefer(el)');
    expect(ANIMATION_JS).toContain('swDrainDeferred');
    expect(ANIMATION_JS).toContain('swLayoutInRoot');
    expect(ANIMATION_JS).toMatch(/addEventListener\('scroll',swDeferredTick/);
    // A ladder of thresholds so the common cases resolve inside the observer rather than on the queue.
    expect(ANIMATION_JS).toContain('[0.01,0.1,0.25,0.5,0.75,1]');
  });

  it('★ keeps slide-* on the queue: the observer can never report them in time', () => {
    // slide-* translate by 100% of the element's OWN size, so a tall one is drawn an entire height away
    // from where it belongs — centre a 1200px slide-up in an 800px viewport and the box the observer
    // watches is 1200px below the fold, never intersecting, never reported. There is no callback to
    // re-offer, so these hold their place in the queue from init and again after every reset.
    expect(ANIMATION_JS).toContain("indexOf('slide-')===0");
    expect(ANIMATION_JS).toContain('if(swBlind(el))swDefer(el)');
    expect(ANIMATION_JS).toContain('if(swBlind(entry.target))swDefer(entry.target)');
    // …and they are exempt from the out-of-range eviction that keeps the queue small.
    expect(ANIMATION_JS).toContain('&&!swBlind(el))deferred.splice');
  });

  it('reveals at the VIEWPORT reveal line, with NO element-fraction gate by default', () => {
    // The default threshold is 0: crossing the line is enough. It used to be 0.2 — a fraction of the
    // ELEMENT — which made the trigger point depend on content length: an element taller than the viewport
    // can only ever reach viewportH/elementH, so a tall section revealed far too late (measured: a 2960px
    // card stayed invisible until scrollY ~300-600) or, past ~5x the viewport, never at all.
    expect(ANIMATION_JS).toContain("entry.intersectionRatio>=swRatio(el,'data-sw-threshold',0)");
    expect(ANIMATION_JS).not.toContain("swRatio(el,'data-sw-threshold',0.2)");
    // A single observer applies ONE threshold list to all targets → the runtime UNIONS every element's
    // threshold (+ 0 for the reset) so the callback fires at each element's own crossing.
    expect(ANIMATION_JS).toContain("thrSet[swRatio(el,'data-sw-threshold',0)]=1");
    expect(ANIMATION_JS).toContain('threshold:THRESHOLDS');
    // The height-INDEPENDENT gate that actually decides "meaningfully in view" is the observer's rootMargin:
    // 20% up from the viewport bottom, or data-sw-offset px.
    expect(ANIMATION_JS).toContain("'0px 0px '+(off===null?'-20%':'-'+off+'px')+' 0px'");
    // The observer root is PINNED to the body when it is the scroll container (whole-site preview's
    // body-scroll), else null — so a percentage rootMargin resolves against the real scrollport on every
    // engine, not just Chromium. Every reveal observer passes root:scrollRoot alongside its margin.
    expect(ANIMATION_JS).toContain("if(getComputedStyle(document.body).overflowY==='auto')scrollRoot=document.body");
    expect(ANIMATION_JS).toMatch(/threshold:THRESHOLDS,rootMargin:[^,]+,root:scrollRoot/);
    // swRatio parses + CLAMPS the threshold to [0,1] (never injects — compared only as a number).
    expect(ANIMATION_JS).toContain('function swRatio(el,attr,def){var v=parseFloat(el.getAttribute(attr));return isNaN(v)?def:Math.max(0,Math.min(v,1));}');
  });

  it('data-sw-once reveals once and stops BOTH observers (reveal + reset) watching it, so it can never re-hide', () => {
    // Reveal goes through the shared swReveal(el) helper: add the class, then for data-sw-once="true" detach
    // the element from the reveal observer AND the reset observer — otherwise the reset observer would still
    // hide the once-element when it later scrolls fully off. No `!contains(active)` guard (add is idempotent).
    expect(ANIMATION_JS).not.toContain("if(!el.classList.contains('sw-animation-active'))");
    expect(ANIMATION_JS).toContain('function swReveal(el){');
    expect(ANIMATION_JS).toContain("el.classList.add('sw-animation-active')");
    expect(ANIMATION_JS).toContain("if(el.getAttribute('data-sw-once')==='true'){if(el.__swIo)el.__swIo.unobserve(el);exitIo.unobserve(el);}");
  });

  it('gates the reveal on the page-ready signal (starts after preloader clear / load, not behind it)', () => {
    // Elements are armed as soon as JS runs, but OBSERVING (the reveal) waits for swWhenReady.
    expect(ANIMATION_JS).toContain('function swWhenReady(');
    expect(ANIMATION_JS).toContain("addEventListener('sw:ready'");
    expect(ANIMATION_JS).toContain('swWhenReady(function(){');
    // observation happens inside the ready callback, not eagerly in the setup loop.
    expect(ANIMATION_JS).toMatch(/swWhenReady\(function\(\)\{[\s\S]*revealIo\.observe\(el\)/);
  });

  it('data-sw-offset sets the reveal line in PIXELS, via its own grouped observer', () => {
    // rootMargin belongs to the OBSERVER, not the target, so a per-element px line needs one observer per
    // distinct offset — grouped by key so a page using one offset throughout creates exactly one extra.
    expect(ANIMATION_JS).toContain("function swOffset(el){var v=parseInt(el.getAttribute('data-sw-offset'),10);return isNaN(v)?null:Math.max(0,Math.min(v,4000));}");
    expect(ANIMATION_JS).toContain("var key=off===null?'d':'o'+off;");
    expect(ANIMATION_JS).toContain('if(!revealIos[key])revealIos[key]=new IntersectionObserver(');
    // null-prototype map: a hostile offset key can never resolve to an inherited Object.prototype member.
    expect(ANIMATION_JS).toContain('var revealIos=Object.create(null);');
    // Each element remembers ITS observer so data-sw-once detaches from the right one.
    expect(ANIMATION_JS).toContain('el.__swIo=revealIo;');
  });

  it('reveals ON LOAD via a SECOND full-viewport observer (loadIo) — no -20% margin, so on-screen content animates in without a scroll', () => {
    // The primary observer's negative bottom rootMargin is a SCROLL-reveal nicety, but at LOAD it would trap
    // on-screen content hidden — a section right under a tall hero is only a sliver past the shrink line, and
    // a card pinned to the bottom edge sits entirely below it, so both stay blank until the visitor scrolls.
    // A SECOND observer over the FULL viewport (default rootMargin) reveals them at load; being an observer it
    // also catches a near-fold element a late lazy image shifts into view AFTER ready.
    expect(ANIMATION_JS).toContain('var loadIo=new IntersectionObserver(');
    // loadIo has NO negative rootMargin (full viewport) — that is the whole point. The only observer that
    // carries the -20% bottom margin is the primary `io`. Both share the resolved scroll `root`.
    expect(ANIMATION_JS).toMatch(/loadIo=new IntersectionObserver\([\s\S]*?\},\{threshold:THRESHOLDS,root:scrollRoot\}\)/);
    // It only reveals (via swReveal — no reset branch) …
    expect(ANIMATION_JS).toContain('swReveal(entry.target)');
    expect(ANIMATION_JS).toContain('loadIo.observe(el)');
    // … and disconnects at the FIRST scroll so the primary -20% observer owns reveal-as-you-scroll after that.
    // capture:true also catches an inner-container scroll (scroll doesn't bubble) so loadIo never lingers.
    expect(ANIMATION_JS).toMatch(/addEventListener\('scroll',function\(\)\{loadIo\.disconnect\(\);\},\{once:true,capture:true,passive:true\}\)/);
    // The disconnect is ARMED only after loadIo's first async delivery (loadArmed flag) — an early scroll
    // before loadIo has ever revealed must NOT be able to disconnect it (else the blank band returns).
    expect(ANIMATION_JS).toContain('var loadArmed=false');
    expect(ANIMATION_JS).toContain('if(!loadArmed){loadArmed=true;addEventListener(');
  });

  it('cannot break out of a <script> block', () => {
    expect(ANIMATION_JS.toLowerCase()).not.toContain('</script');
  });
});

describe('animation detection', () => {
  it('detects data-sw-animation in an authored HTML/template string', () => {
    expect(usesAnimations('<div data-sw-animation="fade-up">x</div>')).toBe(true);
    expect(usesAnimations('<div class="card">plain</div>')).toBe(false);
    expect(usesAnimations('')).toBe(false);
    expect(usesAnimations(undefined)).toBe(false);
    expect(usesAnimations(null)).toBe(false);
  });

});

describe('bottom-of-document reveal failsafe', () => {
  // The reveal line is 20% up from the viewport bottom, which an element reaches by having content BELOW
  // it to scroll past. The LAST things on the page have none: at maximum scroll the footer still lies in
  // that excluded band, never crosses the line, and stays at opacity 0 forever. Measured on a real clone:
  // 4 animated elements, the 1 in the page body revealed, all 3 in the footer slot permanently invisible
  // — which reads as missing content, not as a broken animation.
  it('reveals on-screen elements once the scroller cannot move further', () => {
    expect(ANIMATION_JS).toContain('swRevealTrailing');
    expect(ANIMATION_JS).toContain('swAtBottom');
    // it must be driven by scroll/resize, not run once at load
    expect(ANIMATION_JS).toMatch(/addEventListener\('scroll',swRevealTrailing/);
    expect(ANIMATION_JS).toMatch(/addEventListener\('resize',swRevealTrailing/);
  });

  it('only reveals what is actually on screen, and never re-reveals', () => {
    // guard the two conditions that keep it from becoming "reveal everything at the bottom"
    expect(ANIMATION_JS).toContain("if(el.classList.contains('sw-animation-active'))return;");
    expect(ANIMATION_JS).toContain('if(r.bottom>0&&r.top<vh)swReveal(el);');
  });

  it('honours a body scroller, which is what the preview shell uses', () => {
    expect(ANIMATION_JS).toContain('if(scrollRoot)scrollRoot.addEventListener');
  });
});

describe('a clobbered transition heals itself', () => {
  it('re-declares opacity/transform inline when an author shorthand replaced them', () => {
    const js = ANIMATION_JS;
    // The reveal rides on `[data-sw-animation]{transition-property:opacity,transform}` at (0,1,0) —
    // low on purpose, so an author can retune it. But a plain `transition:` SHORTHAND on the same
    // element is also (0,1,0) and REPLACES transition-property, so an ordinary hover effect deletes
    // the reveal: the element arms, activates, and snaps from hidden to visible with no travel and no
    // stagger. Measured on a clone: four tiles at 0 -> 1 opacity inside 80ms with their 0/90/180/270ms
    // delays doing nothing. Reads as "the animation is broken", never as "my CSS did that".
    expect(js).toContain('transitionProperty');
    expect(js).toMatch(/indexOf\('opacity'\)<0/);
    // An author who names opacity or transform themselves is a deliberate retune — left alone.
    expect(js).toMatch(/indexOf\('transform'\)<0/);
    expect(js).toMatch(/indexOf\('all'\)<0/);
  });
});

describe('★ an animation must not feed its own trigger', () => {
  // The reported symptom: elements at the TOP edge of the screen flickering — animating above the edge
  // and back below, over and over, for as long as you rested there.
  //
  // IntersectionObserver measures the TRANSFORMED box. An element leaving past the top was reset, its
  // hidden transform shoved it back into view (fade-up is 4rem down; slide-up is a FULL ELEMENT HEIGHT
  // down), the reveal fired, the transform came off, it snapped back out, and it reset again. The
  // hidden state was moving the element into the very region that triggers it.
  it('decides both reveal and reset on the LAYOUT box, not the transformed one', () => {
    // Reset: only once the element has genuinely left, not when its own transform carried it out.
    expect(ANIMATION_JS).toContain("classList.contains('sw-animation-active')&&swLayoutOffscreen(entry.target)");
    // Reveal: a hidden element pushed back into view by its transform is not something to reveal. The
    // test is now `swLayoutInRoot` rather than `!swLayoutOffscreen` — same idea, held to the reveal
    // LINE instead of merely the viewport, so the queue drain and the observer apply one criterion.
    expect(ANIMATION_JS).toContain('if(swLayoutInRoot(el))swReveal(el);');
    expect(ANIMATION_JS).toMatch(/function swLayoutInRoot\(el\)\{[\s\S]*?b\.bottom>0&&b\.top</);
  });

  it('★ leaves content inside a <dialog> to the observer: its offset chain does not move with the page', () => {
    // swLayoutBox subtracts the page scroll. In an open modal on a scrolled page that put every element far
    // above the viewport, so nothing in the dialog was ever revealed.
    expect(ANIMATION_JS).toMatch(/function swLayoutBox\(el\)\{\s*if\(el\.closest&&el\.closest\('dialog'\)\)return null;/);
  });

  it('measures with layout properties, which transforms do not move', () => {
    // offsetTop/offsetHeight are layout values — the whole point. getBoundingClientRect would carry
    // the transform straight back in and reinstate the loop.
    expect(ANIMATION_JS).toContain('offsetTop');
    expect(ANIMATION_JS).toContain('offsetHeight');
  });

  it('falls back to the observer when the layout box cannot be measured', () => {
    // A fixed or detached element has no offsetParent chain to walk; guessing there would be worse
    // than deferring to the observer, so an unmeasurable element keeps the old verdict.
    expect(ANIMATION_JS).toContain('if(!b)return true');
  });

  it('still parses as a function (the template-literal backtick trap)', () => {
    expect(() => new Function(ANIMATION_JS)).not.toThrow();
  });
});

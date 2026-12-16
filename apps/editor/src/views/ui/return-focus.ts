import { useEffect, useState, type RefObject } from 'react';

/**
 * Keyboard focus goes back where it came from when an overlay (a dialog, a menu) closes.
 *
 * Closing removes the focused control, and the browser then puts focus on the page itself: the next Tab
 * starts at the top, and a screen reader loses its place. So an overlay notes what had focus when it opened.
 *
 * What opened it is often gone by then — a menu entry disappears with its menu, a dialog opened from another
 * dialog may outlive it — so it notes a CHAIN: the control, the overlay it sits in, then what opened that one.
 * The first that can still take focus gets it.
 */
const OPENERS = new WeakMap<Element, HTMLElement[]>();
const OVERLAY = '[role="dialog"], [role="menu"]';

/** On a touch screen, focus in a text field opens the keyboard over half the screen; nobody asked for it here. */
const opensKeyboard = (el: HTMLElement): boolean =>
  el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]') && window.matchMedia?.('(pointer: coarse)').matches === true;

let returning = false;
/** True while focus is being put back. A tooltip must not open for it: nobody moved to the control. */
export const isReturningFocus = (): boolean => returning;

function openerChain(from: Element | null): HTMLElement[] {
  if (!(from instanceof HTMLElement) || from === document.body) return [];
  const overlay = from.closest<HTMLElement>(OVERLAY);
  if (!overlay) return [from];
  // A dropdown menu sits beside its button and is not registered here; the button is what opened it.
  const behind = OPENERS.get(overlay) ?? (overlay.getAttribute('role') === 'menu' ? openerChain(overlay.parentElement?.querySelector('[aria-haspopup="menu"]') ?? null) : []);
  return from === overlay ? [from, ...behind] : [from, overlay, ...behind];
}

/** For the component that renders the overlay; `overlayRef` is its dialog or menu element. */
export function useReturnFocus(overlayRef: RefObject<HTMLElement | null>): void {
  // Read while rendering: a child's `autoFocus` has already moved focus by the time an effect runs.
  const [chain] = useState(() => openerChain(document.activeElement));
  useEffect(() => {
    if (overlayRef.current) OPENERS.set(overlayRef.current, chain);
    return () => {
      // Only when closing LOST the focus: a control or a following dialog that took it keeps it.
      const now = document.activeElement;
      if (now && now !== document.body) return;
      returning = true;
      try {
        for (const el of chain) {
          if (!el.isConnected || opensKeyboard(el)) continue;
          el.focus({ preventScroll: true });
          if (document.activeElement === el) return; // a disabled or hidden control refuses it
        }
      } finally {
        returning = false;
      }
    };
  }, [chain, overlayRef]);
}

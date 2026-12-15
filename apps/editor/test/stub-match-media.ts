import { vi } from 'vitest';

/** The date-time picker's calendar (vanilla-calendar-pro) reads matchMedia, which jsdom lacks. Undo with vi.unstubAllGlobals(). */
export function stubMatchMedia(): void {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
}

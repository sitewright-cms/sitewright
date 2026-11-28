// Does this browser draw the editor with a GPU, or in software?
//
// Every editor surface is frosted glass (`backdrop-blur-*`). With a GPU that blur is cheap; drawn in software
// (a VM, a remote desktop, a blocklisted driver) it is re-computed for the whole surface every time anything
// behind it changes. One pulsing status dot behind an open dialog was enough to drop the editor to ~4 frames
// a second, and turning the blur off brought it back to ~26. So when the browser has no GPU to give the page,
// <html> gets `data-render="software"`: styles.css turns the blur off and the platform background holds still.
//
// The signal is WebGL's own: a context that asks `failIfMajorPerformanceCaveat` is refused when the browser
// would draw it in software, and a renderer that names a software rasteriser is one. No WebGL at all
// (Chrome without a GPU no longer falls back to one) reads as software too — which also catches a browser
// that blocks WebGL on purpose (a policy, a privacy setting). That costs such a browser only the blur.
//
// `localStorage['sw:render']` = `gpu` | `software` overrides the guess — for a machine it gets wrong, and for
// screenshots taken in a headless browser that should still show the frosted look.

export type RenderMode = 'gpu' | 'software';

/** localStorage key (shares the app-wide `sw:` prefix). */
const STORAGE_KEY = 'sw:render';

/** Renderer names of the software rasterisers browsers fall back to. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|\bwarp\b|mesa offscreen/i;

function isRenderMode(v: unknown): v is RenderMode {
  return v === 'gpu' || v === 'software';
}

/** The override, when one is set. Guarded — storage may be unavailable (private mode). */
function forcedMode(): RenderMode | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isRenderMode(v) ? v : null;
  } catch {
    return null;
  }
}

/** Probe WebGL once. Any failure of the probe itself answers `gpu`: the frosted look is the default. */
export function detectRenderMode(): RenderMode {
  const forced = forcedMode();
  if (forced) return forced;
  try {
    const canvas = document.createElement('canvas');
    // `low-power` so the probe never wakes a laptop's discrete GPU.
    const gl = canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' });
    if (!gl) return 'software';
    try {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      return SOFTWARE_RENDERER.test(renderer) ? 'software' : 'gpu';
    } finally {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    return 'gpu';
  }
}

/** Stamp the mode on <html> (`data-render`), where styles.css and the platform background read it. */
export function applyRenderMode(): RenderMode {
  const mode = detectRenderMode();
  document.documentElement.dataset.render = mode;
  return mode;
}

/** Whether the editor is being drawn in software (as stamped by `applyRenderMode`). */
export function isSoftwareRendering(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.render === 'software';
}

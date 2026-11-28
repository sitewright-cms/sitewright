// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { applyRenderMode, detectRenderMode, isSoftwareRendering } from '../src/lib/render-mode';

const UNMASKED_RENDERER_WEBGL = 0x9246;
const RENDERER = 0x1f01;

/** A WebGL context whose renderer is `renderer`, reported through the debug extension unless `masked`. */
function fakeGl(renderer: string, { masked = false } = {}) {
  const loseContext = vi.fn();
  const gl = {
    RENDERER,
    getExtension: (name: string) =>
      name === 'WEBGL_debug_renderer_info' ? (masked ? null : { UNMASKED_RENDERER_WEBGL }) : name === 'WEBGL_lose_context' ? { loseContext } : null,
    getParameter: (p: number) => (p === UNMASKED_RENDERER_WEBGL ? renderer : p === RENDERER ? (masked ? renderer : 'WebKit WebGL') : null),
  };
  return { gl, loseContext };
}
const contextIs = (value: unknown) =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(value as unknown as RenderingContext);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.render;
});

describe('detectRenderMode', () => {
  it('asks WebGL to refuse a software context, on the low-power GPU', () => {
    const spy = contextIs(fakeGl('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)').gl);
    detectRenderMode();
    expect(spy).toHaveBeenCalledWith('webgl', { failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' });
  });

  it('reads a refused (or absent) WebGL context as software', () => {
    contextIs(null);
    expect(detectRenderMode()).toBe('software');
  });

  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Apple Software Renderer',
    'Mesa OffScreen',
  ])('reads a software rasteriser as software: %s', (renderer) => {
    contextIs(fakeGl(renderer).gl);
    expect(detectRenderMode()).toBe('software');
  });

  it.each([
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Mesa Intel(R) UHD Graphics 620 (KBL GT2)',
    'AMD Radeon Pro 5500M OpenGL Engine',
  ])('reads a real GPU as gpu: %s', (renderer) => {
    contextIs(fakeGl(renderer).gl);
    expect(detectRenderMode()).toBe('gpu');
  });

  it('falls back to the plain RENDERER parameter when the debug extension is withheld', () => {
    contextIs(fakeGl('llvmpipe (LLVM 15.0.7, 256 bits)', { masked: true }).gl);
    expect(detectRenderMode()).toBe('software');
  });

  it('lets go of the probe context', () => {
    const { gl, loseContext } = fakeGl('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)');
    contextIs(gl);
    detectRenderMode();
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it('lets go of the probe context even when reading its renderer throws', () => {
    const { gl, loseContext } = fakeGl('irrelevant');
    contextIs({ ...gl, getParameter: () => { throw new Error('context lost'); } });
    expect(detectRenderMode()).toBe('gpu');
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it('answers gpu (the frosted default) when the probe itself throws', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(detectRenderMode()).toBe('gpu');
  });

  it('honours the sw:render override without probing', () => {
    const spy = contextIs(null);
    localStorage.setItem('sw:render', 'gpu');
    expect(detectRenderMode()).toBe('gpu');
    localStorage.setItem('sw:render', 'software');
    expect(detectRenderMode()).toBe('software');
    expect(spy).not.toHaveBeenCalled();
  });

  it('ignores an override it does not know, and storage that throws', () => {
    contextIs(null);
    localStorage.setItem('sw:render', 'fast');
    expect(detectRenderMode()).toBe('software');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(detectRenderMode()).toBe('software');
  });
});

describe('applyRenderMode / isSoftwareRendering', () => {
  it('stamps the mode on <html> and reads it back', () => {
    contextIs(null);
    expect(applyRenderMode()).toBe('software');
    expect(document.documentElement.dataset.render).toBe('software');
    expect(isSoftwareRendering()).toBe(true);

    contextIs(fakeGl('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)').gl);
    expect(applyRenderMode()).toBe('gpu');
    expect(document.documentElement.dataset.render).toBe('gpu');
    expect(isSoftwareRendering()).toBe(false);
  });

  it('is not software before anything was stamped', () => {
    expect(isSoftwareRendering()).toBe(false);
  });
});

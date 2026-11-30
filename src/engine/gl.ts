/** WebGL 2.0 context creation and capability detection. */

export interface GLCaps {
  /** EXT_color_buffer_float: R32F / RGBA32F are renderable. */
  floatRT: boolean;
  /** EXT_color_buffer_half_float (or float): R16F / RGBA16F are renderable. */
  halfFloatRT: boolean;
  /** OES_texture_float_linear: hardware filtering of 32-bit float textures. */
  floatLinear: boolean;
  maxTextureSize: number;
  renderer: string;
  isMobile: boolean;
}

export function createGL(canvas: HTMLCanvasElement): { gl: WebGL2RenderingContext; caps: GLCaps } {
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: false,
    stencil: true, // marks where buildings hide the hero, for his silhouette (scene.ts heroThroughWalls)
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('WebGL 2.0 is not supported by this browser.');
  const floatRT = !!gl.getExtension('EXT_color_buffer_float');
  const halfFloatRT = floatRT || !!gl.getExtension('EXT_color_buffer_half_float');
  const floatLinear = !!gl.getExtension('OES_texture_float_linear');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent);
  return {
    gl,
    caps: { floatRT, halfFloatRT, floatLinear, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), renderer, isMobile },
  };
}

/** Allow the user to emulate a device without float render targets (?nofloat) to exercise the fallback. */
export function applyCapOverrides(caps: GLCaps, params: URLSearchParams): GLCaps {
  const c = { ...caps };
  if (params.has('nofloat')) { c.floatRT = false; c.halfFloatRT = params.has('half'); }
  if (params.has('half')) c.floatRT = false;
  return c;
}

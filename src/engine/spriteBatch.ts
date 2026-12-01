import { GLSL_GRADE, createProgram, type Program } from './shader';

/** A sub-rectangle of the atlas with its anchor (the world "foot" point) in sprite pixels at 1x. */
export interface SpriteFrame {
  /** Atlas page (texture array layer). */
  layer: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Size in iso pixels at zoom 1. */
  w: number;
  h: number;
  /** Anchor offset from the top-left, iso pixels. */
  ax: number;
  ay: number;
}

const VS = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
layout(location = 3) in float aEmissive;
layout(location = 4) in float aLayer;
uniform vec4 uXform;
out vec2 vUv;
flat out float vLayer;
out vec4 vColor;
out float vEmissive;
void main() {
  gl_Position = vec4(aPos * uXform.xy + uXform.zw, 0.0, 1.0);
  vUv = aUv;
  vColor = aColor;
  vEmissive = aEmissive;
  vLayer = aLayer;
}`;

const FS = `#version 300 es
precision mediump float;
precision mediump sampler2DArray;
uniform sampler2DArray uTex;
uniform vec3 uAmbient;
in vec2 vUv;
flat in float vLayer;
in vec4 vColor;
in float vEmissive;
out vec4 o;
${GLSL_GRADE}
void main() {
  // Negative LOD bias keeps sprites crisp when zoomed out (the mip chain is otherwise soft).
  vec4 t = texture(uTex, vec3(vUv, vLayer), -0.6);
  // emissive 4..5: toxic fire (the furnace, the user 2026-11-30: "the flames green, not yellow"): the sprite's fire
  // colours turned lime (orange -> lime, yellow -> pale lime, red -> deep green, white-hot -> greenish white), then drawn
  // as emissive (vEmissive - 4). A linear remap (and a max), so it works on the premultiplied texel as it is.
  float em = vEmissive;
  if (em > 3.5) {
    t.rgb = vec3(0.25 * t.r + 0.6 * t.g, max(t.r, t.g), 0.8 * t.b + 0.1 * t.g);
    em -= 4.0;
  }
  // emissive 3: a mask, for the stencil buffer only: the sprite's solid pixels, nothing else.
  else if (em > 2.5) { if (t.a < 0.5) discard; o = vec4(0.0); return; }
  // emissive 2: a flat silhouette in the given colour (someone seen through what hides them).
  if (em > 1.5) { o = vColor * t.a; return; }
  vec4 c = t * vColor; // premultiplied
  vec3 lit = mix(c.rgb * uAmbient, c.rgb, em);
  // Grade in straight alpha so soft edges don't darken.
  vec3 s = c.a > 0.004 ? grade(lit / c.a) * c.a : lit;
  o = vec4(s, c.a);
}`;

const FLOATS_PER_VERT = 7; // x, y, u, v, color(packed u32), emissive, layer
const MAX_QUADS = 16384;

/** Batched textured quads: one dynamic VBO, one static index buffer, one draw per flush. */
export class SpriteBatch {
  private prog: Program;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  private data = new ArrayBuffer(MAX_QUADS * 4 * FLOATS_PER_VERT * 4);
  private f32 = new Float32Array(this.data);
  private u32 = new Uint32Array(this.data);
  private count = 0;
  drawCalls = 0;
  quads = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.prog = createProgram(gl, VS, FS);
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_VERT * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, stride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 24);
    const idx = new Uint16Array(MAX_QUADS * 6);
    // 16-bit indices address 65536 vertices = 16384 quads exactly.
    for (let i = 0, v = 0; i < idx.length; i += 6, v += 4) {
      idx[i] = v; idx[i + 1] = v + 1; idx[i + 2] = v + 2;
      idx[i + 3] = v; idx[i + 4] = v + 2; idx[i + 5] = v + 3;
    }
    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  private tex: WebGLTexture | null = null;
  private xform: [number, number, number, number] = [1, 1, 0, 0];
  private ambient: [number, number, number] = [1, 1, 1];

  begin(tex: WebGLTexture, xform: [number, number, number, number], ambient: [number, number, number]): void {
    this.tex = tex;
    this.xform = xform;
    this.ambient = ambient;
    this.count = 0;
  }

  /**
   * Draw a frame with its anchor at iso-pixel position (x, y).
   * color is 0xAABBGGRR (little-endian RGBA bytes), premultiplied by the caller if alpha < 1.
   */
  draw(f: SpriteFrame, x: number, y: number, scale = 1, color = 0xffffffff, emissive = 0, flip = false): void {
    if (this.count >= MAX_QUADS) this.flush();
    const x0 = x - f.ax * scale;
    const y0 = y - f.ay * scale;
    const x1 = x0 + f.w * scale;
    const y1 = y0 + f.h * scale;
    const ua = flip ? f.u1 : f.u0;
    const ub = flip ? f.u0 : f.u1;
    this.quad(x0, y0, x1, y1, ua, f.v0, ub, f.v1, color, emissive, f.layer);
  }

  /**
   * Draw only the columns t0..t1 (fractions of the width) of a frame, anchored like `draw`:
   * progress bars, and half fence segments.
   */
  drawCropped(f: SpriteFrame, x: number, y: number, t0: number, t1: number, scale = 1, color = 0xffffffff, emissive = 0): void {
    const a = Math.max(0, Math.min(1, t0));
    const b = Math.max(a, Math.min(1, t1));
    const x0 = x - f.ax * scale;
    const y0 = y - f.ay * scale;
    const du = f.u1 - f.u0;
    this.quad(x0 + f.w * scale * a, y0, x0 + f.w * scale * b, y0 + f.h * scale, f.u0 + du * a, f.v0, f.u0 + du * b, f.v1, color, emissive, f.layer);
  }

  quad(x0: number, y0: number, x1: number, y1: number, u0: number, v0: number, u1: number, v1: number, color: number, emissive: number, layer = 0): void {
    this.quad4(x0, y0, x1, y0, x1, y1, x0, y1, u0, v0, u1, v1, color, emissive, layer);
  }

  /** Arbitrary quad: corners top-left, top-right, bottom-right, bottom-left. */
  quad4(
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number,
    u0: number, v0: number, u1: number, v1: number, color: number, emissive: number, layer = 0,
  ): void {
    if (this.count >= MAX_QUADS) this.flush();
    const f = this.f32;
    const u = this.u32;
    let o = this.count * 4 * FLOATS_PER_VERT;
    f[o] = ax; f[o + 1] = ay; f[o + 2] = u0; f[o + 3] = v0; u[o + 4] = color; f[o + 5] = emissive; f[o + 6] = layer; o += FLOATS_PER_VERT;
    f[o] = bx; f[o + 1] = by; f[o + 2] = u1; f[o + 3] = v0; u[o + 4] = color; f[o + 5] = emissive; f[o + 6] = layer; o += FLOATS_PER_VERT;
    f[o] = cx; f[o + 1] = cy; f[o + 2] = u1; f[o + 3] = v1; u[o + 4] = color; f[o + 5] = emissive; f[o + 6] = layer; o += FLOATS_PER_VERT;
    f[o] = dx; f[o + 1] = dy; f[o + 2] = u0; f[o + 3] = v1; u[o + 4] = color; f[o + 5] = emissive; f[o + 6] = layer;
    this.count++;
  }

  /**
   * Draw a frame rotated by `angle` radians (clockwise on screen) and scaled by (sx, sy)
   * around a pivot given in sprite pixels (defaults to the frame's anchor), placed at (x, y).
   * `flip` mirrors the sprite about the pivot before rotating.
   */
  drawRotated(
    f: SpriteFrame, x: number, y: number, angle: number, sx = 1, sy = 1, color = 0xffffffff, emissive = 0, flip = false,
    pivotX = f.ax, pivotY = f.ay,
  ): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const mx = flip ? -sx : sx;
    const pt = (lx: number, ly: number): [number, number] => {
      const rx = (lx - pivotX) * mx;
      const ry = (ly - pivotY) * sy;
      return [x + rx * c - ry * s, y + rx * s + ry * c];
    };
    const a = pt(0, 0);
    const b = pt(f.w, 0);
    const d = pt(f.w, f.h);
    const e = pt(0, f.h);
    this.quad4(a[0], a[1], b[0], b[1], d[0], d[1], e[0], e[1], f.u0, f.v0, f.u1, f.v1, color, emissive, f.layer);
  }

  flush(): void {
    if (this.count === 0 || !this.tex) return;
    const gl = this.gl;
    this.prog.use();
    gl.uniform4fv(this.prog.uniforms.uXform, this.xform);
    gl.uniform3fv(this.prog.uniforms.uAmbient, this.ambient);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.uniform1i(this.prog.uniforms.uTex, 0);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.f32, 0, this.count * 4 * FLOATS_PER_VERT);
    gl.drawElements(gl.TRIANGLES, this.count * 6, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    this.drawCalls++;
    this.quads += this.count;
    this.count = 0;
  }
}

/** Pack an RGBA colour (0..1 floats) into 0xAABBGGRR, premultiplying alpha. */
export function rgba(r: number, g: number, b: number, a = 1): number {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return ((c(a) << 24) | (c(b * a) << 16) | (c(g * a) << 8) | c(r * a)) >>> 0;
}
export const WHITE = 0xffffffff;

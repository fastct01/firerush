import { createProgram, type Program } from '../engine/shader';

/**
 * GPU blizzard: particle state lives in buffers and is advanced entirely on the
 * GPU with transform feedback (no CPU per-particle work). Each particle stores
 * world position (x, y, z in tiles) and a random seed.
 */
const UPDATE_VS = `#version 300 es
layout(location = 0) in vec4 aState; // x, y, z, seed
uniform float uDt;
uniform float uTime;
uniform vec2 uWind;     // tiles/s along the ground
uniform float uStorm;   // 0..1
uniform vec4 uRegion;   // spawn area in world tiles: x0, y0, x1, y1
out vec4 vState;
float hash(float n) { return fract(sin(n) * 43758.5453123); }
void main() {
  vec4 s = aState;
  float seed = s.w;
  float fall = mix(1.1, 1.8, hash(seed * 3.1)) * (1.0 + uStorm * 0.6);
  float flutter = sin(uTime * (1.5 + hash(seed) * 2.0) + seed * 40.0) * (0.4 + uStorm);
  vec2 drift = uWind * mix(0.6, 1.3, hash(seed * 7.7)) + vec2(flutter, -flutter) * 0.3;
  s.xy += drift * uDt;
  s.z -= fall * uDt;
  bool outside = s.x < uRegion.x - 4.0 || s.y < uRegion.y - 4.0 || s.x > uRegion.z + 4.0 || s.y > uRegion.w + 4.0;
  if (s.z < 0.0 || outside) {
    float r = uTime * 0.137 + seed;
    s.x = mix(uRegion.x, uRegion.z, hash(r * 12.9898));
    s.y = mix(uRegion.y, uRegion.w, hash(r * 78.233));
    s.z = mix(2.0, 9.0, hash(r * 3.7));
    // Push upwind so snow drifts into view.
    s.xy -= uWind * s.z / fall * 0.5;
  }
  vState = s;
}`;

const UPDATE_FS = `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0); }`;

const RENDER_VS = `#version 300 es
layout(location = 0) in vec4 aState;
uniform vec4 uXform;
uniform float uZoom;
uniform float uPxScale;
out float vAlpha;
float hash(float n) { return fract(sin(n) * 43758.5453123); }
void main() {
  vec2 iso = vec2((aState.x - aState.y) * 32.0, (aState.x + aState.y) * 16.0 - aState.z * 32.0);
  gl_Position = vec4(iso * uXform.xy + uXform.zw, 0.0, 1.0);
  float size = mix(1.6, 4.2, hash(aState.w * 5.3));
  gl_PointSize = max(1.0, size * uZoom * uPxScale);
  vAlpha = mix(0.55, 0.95, hash(aState.w * 9.1)) * smoothstep(0.0, 0.6, aState.z);
}`;

const RENDER_FS = `#version 300 es
precision mediump float;
uniform vec3 uTint;
in float vAlpha;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.32, length(d)) * vAlpha; // crisp flakes, soft only at the rim
  o = vec4(uTint * a, a);
}`;

export class SnowParticles {
  private update: Program;
  private render: Program;
  private vaos: WebGLVertexArrayObject[] = [];
  private bufs: WebGLBuffer[] = [];
  private tfs: WebGLTransformFeedback[] = [];
  private cur = 0;
  readonly max: number;
  /** Active particle count (adjusted by the quality controller). */
  count: number;

  constructor(private gl: WebGL2RenderingContext, max = 30000) {
    this.max = max;
    this.count = Math.min(max, 8000);
    this.update = createProgram(gl, UPDATE_VS, UPDATE_FS, { feedback: ['vState'] });
    this.render = createProgram(gl, RENDER_VS, RENDER_FS);
    const init = new Float32Array(max * 4);
    for (let i = 0; i < max; i++) {
      init[i * 4] = Math.random() * 64;
      init[i * 4 + 1] = Math.random() * 64;
      init[i * 4 + 2] = Math.random() * 9;
      init[i * 4 + 3] = Math.random() * 1000;
    }
    for (let k = 0; k < 2; k++) {
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, init, gl.STREAM_DRAW);
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
      gl.bindVertexArray(null);
      const tf = gl.createTransformFeedback()!;
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      this.bufs.push(buf);
      this.vaos.push(vao);
      this.tfs.push(tf);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  step(dt: number, time: number, wind: [number, number], storm: number, region: [number, number, number, number]): void {
    if (this.count <= 0) return;
    const gl = this.gl;
    const next = 1 - this.cur;
    const p = this.update;
    p.use();
    gl.uniform1f(p.uniforms.uDt, Math.min(dt, 0.1));
    gl.uniform1f(p.uniforms.uTime, time);
    gl.uniform2f(p.uniforms.uWind, wind[0], wind[1]);
    gl.uniform1f(p.uniforms.uStorm, storm);
    gl.uniform4fv(p.uniforms.uRegion, region);
    gl.bindVertexArray(this.vaos[this.cur]);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.tfs[next]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
    this.cur = next;
  }

  draw(xform: [number, number, number, number], zoom: number, pxScale: number, tint: [number, number, number]): void {
    if (this.count <= 0) return;
    const gl = this.gl;
    const p = this.render;
    p.use();
    gl.uniform4fv(p.uniforms.uXform, xform);
    gl.uniform1f(p.uniforms.uZoom, zoom);
    gl.uniform1f(p.uniforms.uPxScale, pxScale);
    gl.uniform3fv(p.uniforms.uTint, tint);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vaos[this.cur]);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.bindVertexArray(null);
  }
}

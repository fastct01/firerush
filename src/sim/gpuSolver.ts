import { FULLSCREEN_VS, GLSL_BILINEAR, createProgram, type Program } from '../engine/shader';
import { PARAM_STRIDE, PROBE_MIN, PROBE_RANGE, substepsFor, unpackProbe, type HeatUniforms, type SolverScheme } from './heatModel';
import { emptyStats, type HeatSolver, type ProbeResult, type ReadbackMode } from './solver';

const PROBE_W = 64;
const PROBE_H = 8;
export const MAX_PROBES = PROBE_W * PROBE_H;
const ASYNC_SLOTS = 3;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

const EXPLICIT_FS = `${HEADER}
uniform sampler2D uT;
uniform sampler2D uP;
uniform float uDt, uInvDx2, uLambda, uTamb;
out vec4 o;
float kf(float a, float b) { float s = a + b; return s > 1e-6 ? 2.0 * a * b / s : 0.0; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uT, 0) - 1;
  ivec2 cE = min(c + ivec2(1, 0), mx), cW = max(c - ivec2(1, 0), ivec2(0));
  ivec2 cS = min(c + ivec2(0, 1), mx), cN = max(c - ivec2(0, 1), ivec2(0));
  float T = texelFetch(uT, c, 0).r;
  vec4 p = texelFetch(uP, c, 0);
  float lap = (kf(p.x, texelFetch(uP, cE, 0).x) * (texelFetch(uT, cE, 0).r - T)
             + kf(p.x, texelFetch(uP, cW, 0).x) * (texelFetch(uT, cW, 0).r - T)
             + kf(p.x, texelFetch(uP, cN, 0).x) * (texelFetch(uT, cN, 0).r - T)
             + kf(p.x, texelFetch(uP, cS, 0).x) * (texelFetch(uT, cS, 0).r - T)) * uInvDx2;
  o = vec4(T + uDt * (lap + p.y - uLambda * p.z * (T - uTamb)), 0.0, 0.0, 1.0);
}`;

const JACOBI_FS = `${HEADER}
uniform sampler2D uOld;
uniform sampler2D uIter;
uniform sampler2D uP;
uniform float uDt, uR, uLambda, uTamb;
out vec4 o;
float kf(float a, float b) { float s = a + b; return s > 1e-6 ? 2.0 * a * b / s : 0.0; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(uOld, 0) - 1;
  ivec2 cE = min(c + ivec2(1, 0), mx), cW = max(c - ivec2(1, 0), ivec2(0));
  ivec2 cS = min(c + ivec2(0, 1), mx), cN = max(c - ivec2(0, 1), ivec2(0));
  vec4 p = texelFetch(uP, c, 0);
  // Boundary faces carry no flux (a clamped neighbour is the cell itself).
  float kE = cE.x != c.x ? kf(p.x, texelFetch(uP, cE, 0).x) : 0.0;
  float kW = cW.x != c.x ? kf(p.x, texelFetch(uP, cW, 0).x) : 0.0;
  float kN = cN.y != c.y ? kf(p.x, texelFetch(uP, cN, 0).x) : 0.0;
  float kS = cS.y != c.y ? kf(p.x, texelFetch(uP, cS, 0).x) : 0.0;
  float le = uDt * uLambda * p.z;
  float num = texelFetch(uOld, c, 0).r + uDt * p.y + le * uTamb
    + uR * (kE * texelFetch(uIter, cE, 0).r + kW * texelFetch(uIter, cW, 0).r
          + kN * texelFetch(uIter, cN, 0).r + kS * texelFetch(uIter, cS, 0).r);
  o = vec4(num / (1.0 + le + uR * (kE + kW + kN + kS)), 0.0, 0.0, 1.0);
}`;

const RESAMPLE_FS = `${HEADER}
uniform sampler2D uSrc;
uniform vec2 uScale;
out vec4 o;
${GLSL_BILINEAR}
void main() { o = vec4(sampleHeat(uSrc, gl_FragCoord.xy * uScale), 0.0, 0.0, 1.0); }`;

/** Probe pass: one point per probe, written into an RGBA8 target as a 16-bit packed temperature. */
const PROBE_VS = `${HEADER}
layout(location = 0) in vec2 aCell;
uniform vec2 uTarget;
out vec2 vCell;
void main() {
  int i = gl_VertexID;
  vec2 px = vec2(float(i % ${PROBE_W}), float(i / ${PROBE_W})) + 0.5;
  gl_Position = vec4(px / uTarget * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
  vCell = aCell;
}`;
const PROBE_FS = `${HEADER}
uniform sampler2D uT;
in vec2 vCell;
out vec4 o;
${GLSL_BILINEAR}
void main() {
  float v = clamp((sampleHeat(uT, vCell) - (${PROBE_MIN.toFixed(1)})) / ${PROBE_RANGE.toFixed(1)}, 0.0, 1.0);
  float q = floor(v * 65535.0 + 0.5);
  float hi = floor(q / 256.0);
  o = vec4(hi / 255.0, (q - hi * 256.0) / 255.0, 0.0, 1.0);
}`;

interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer }
interface AsyncSlot { buf: WebGLBuffer; sync: WebGLSync | null; id: number; count: number; t0: number; frame: number }

/**
 * GPU heat solver: GLSL ES 3.00 fragment shaders rendering back and forth between
 * float textures (Harris, 2004). Uses R32F when EXT_color_buffer_float is present,
 * otherwise R16F with EXT_color_buffer_half_float.
 */
export class GpuHeatSolver implements HeatSolver {
  readonly kind = 'gpu' as const;
  readonly precision: string;
  scheme: SolverScheme = 'explicit';
  jacobiIterations = 20;
  readbackMode: ReadbackMode = 'async';
  readonly stats = emptyStats();
  width: number;
  height: number;

  private internalFormat: number;
  private targets: Target[] = [];
  private cur = 0;
  private paramTex: WebGLTexture;
  private kMax = 0;
  private eMax = 0;
  private progExplicit: Program;
  private progJacobi: Program;
  private progResample: Program;
  private progProbe: Program;
  private emptyVao: WebGLVertexArrayObject;
  private probeVao: WebGLVertexArrayObject;
  private probeVbo: WebGLBuffer;
  private probeTarget: Target;
  private slots: AsyncSlot[] = [];
  private frame = 0;
  private nextId = 1;
  private ready: ProbeResult[] = [];
  private timerExt: any;
  private timerQuery: WebGLQuery | null = null;
  private timerPending = false;

  constructor(private gl: WebGL2RenderingContext, width: number, height: number, useFloat32: boolean) {
    this.width = width;
    this.height = height;
    this.internalFormat = useFloat32 ? gl.R32F : gl.R16F;
    this.precision = useFloat32 ? 'f32' : 'f16';
    this.progExplicit = createProgram(gl, FULLSCREEN_VS, EXPLICIT_FS);
    this.progJacobi = createProgram(gl, FULLSCREEN_VS, JACOBI_FS);
    this.progResample = createProgram(gl, FULLSCREEN_VS, RESAMPLE_FS);
    this.progProbe = createProgram(gl, PROBE_VS, PROBE_FS);
    this.emptyVao = gl.createVertexArray()!;
    this.probeVao = gl.createVertexArray()!;
    this.probeVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.probeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.probeVbo);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_PROBES * 8, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.paramTex = this.makeTex(gl.RGBA32F, width, height);
    this.targets = [0, 1, 2].map(() => this.makeTarget(this.internalFormat, width, height));
    this.probeTarget = this.makeTarget(gl.RGBA8, PROBE_W, PROBE_H);
    for (let i = 0; i < ASYNC_SLOTS; i++) {
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, PROBE_W * PROBE_H * 4, gl.STREAM_READ);
      this.slots.push({ buf, sync: null, id: 0, count: 0, t0: 0, frame: 0 });
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  /** True if this device can run the GPU solver at all. */
  static supported(caps: { floatRT: boolean; halfFloatRT: boolean }): boolean {
    return caps.floatRT || caps.halfFloatRT;
  }

  private makeTex(fmt: number, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private makeTarget(fmt: number, w: number, h: number): Target {
    const gl = this.gl;
    const tex = this.makeTex(fmt, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Heat framebuffer incomplete (0x${status.toString(16)})`);
    return { tex, fbo };
  }

  private freeTarget(t: Target): void {
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  setParams(params: Float32Array): void {
    const gl = this.gl;
    let kMax = 0;
    let eMax = 0;
    for (let i = 0; i < params.length; i += PARAM_STRIDE) {
      if (params[i] > kMax) kMax = params[i];
      if (params[i + 2] > eMax) eMax = params[i + 2];
    }
    this.kMax = kMax;
    this.eMax = eMax;
    gl.bindTexture(gl.TEXTURE_2D, this.paramTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RGBA, gl.FLOAT, params);
  }

  reset(value: number | Float32Array): void {
    const gl = this.gl;
    if (typeof value === 'number') {
      for (const t of this.targets) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.clearBufferfv(gl.COLOR, 0, [value, 0, 0, 1]);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.targets[this.cur].tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RED, gl.FLOAT, value);
    }
  }

  private bindTex(unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  step(heatDt: number, u: HeatUniforms): number {
    const gl = this.gl;
    const t0 = performance.now();
    this.pollTimer();
    const timing = this.timerExt && !this.timerPending;
    if (timing) {
      this.timerQuery = gl.createQuery();
      gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, this.timerQuery!);
    }
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    const invDx2 = 1 / (u.dx * u.dx);
    let steps: number;
    if (this.scheme === 'explicit') {
      const rate = 4 * this.kMax * invDx2 + u.lambda * this.eMax;
      steps = substepsFor(heatDt, rate > 0 ? 0.9 / rate : Infinity);
      const dt = heatDt / steps;
      const p = this.progExplicit;
      p.use();
      gl.uniform1f(p.uniforms.uDt, dt);
      gl.uniform1f(p.uniforms.uInvDx2, invDx2);
      gl.uniform1f(p.uniforms.uLambda, u.lambda);
      gl.uniform1f(p.uniforms.uTamb, u.ambient);
      this.bindTex(1, this.paramTex, p.uniforms.uP);
      for (let s = 0; s < steps; s++) {
        const next = this.cur === 0 ? 1 : 0;
        this.bindTex(0, this.targets[this.cur].tex, p.uniforms.uT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[next].fbo);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.cur = next;
      }
    } else {
      steps = 1;
      const p = this.progJacobi;
      p.use();
      gl.uniform1f(p.uniforms.uDt, heatDt);
      gl.uniform1f(p.uniforms.uR, heatDt * invDx2);
      gl.uniform1f(p.uniforms.uLambda, u.lambda);
      gl.uniform1f(p.uniforms.uTamb, u.ambient);
      this.bindTex(2, this.paramTex, p.uniforms.uP);
      // old = cur; iterate between the two other targets, starting from old.
      const old = this.cur;
      const others = [0, 1, 2].filter((i) => i !== old);
      this.bindTex(0, this.targets[old].tex, p.uniforms.uOld);
      let src = old;
      let dst = others[0];
      for (let it = 0; it < this.jacobiIterations; it++) {
        this.bindTex(1, this.targets[src].tex, p.uniforms.uIter);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[dst].fbo);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        src = dst;
        dst = dst === others[0] ? others[1] : others[0];
      }
      this.cur = src;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    if (timing) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.timerPending = true;
    }
    this.stats.substeps = steps;
    this.stats.stepMs = performance.now() - t0;
    return steps;
  }

  private pollTimer(): void {
    if (!this.timerPending || !this.timerQuery) return;
    const gl = this.gl;
    if (gl.getParameter(this.timerExt.GPU_DISJOINT_EXT)) {
      gl.deleteQuery(this.timerQuery);
      this.timerPending = false;
      return;
    }
    if (gl.getQueryParameter(this.timerQuery, gl.QUERY_RESULT_AVAILABLE)) {
      this.stats.gpuMs = (gl.getQueryParameter(this.timerQuery, gl.QUERY_RESULT) as number) / 1e6;
      gl.deleteQuery(this.timerQuery);
      this.timerPending = false;
    }
  }

  /** Run the probe pass into the RGBA8 probe target. */
  private renderProbes(points: Float32Array, count: number): void {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.probeVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, points, 0, count * 2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeTarget.fbo);
    gl.viewport(0, 0, PROBE_W, PROBE_H);
    gl.disable(gl.BLEND);
    const p = this.progProbe;
    p.use();
    gl.uniform2f(p.uniforms.uTarget, PROBE_W, PROBE_H);
    this.bindTex(0, this.targets[this.cur].tex, p.uniforms.uT);
    gl.bindVertexArray(this.probeVao);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.bindVertexArray(null);
  }

  private decode(bytes: Uint8Array, count: number): Float32Array {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = unpackProbe(bytes[i * 4], bytes[i * 4 + 1]);
    return out;
  }

  probe(points: Float32Array, count: number): number {
    const gl = this.gl;
    count = Math.min(count, MAX_PROBES);
    if (count === 0) return -1;
    const rows = Math.ceil(count / PROBE_W);
    if (this.readbackMode === 'sync') {
      const t0 = performance.now();
      this.renderProbes(points, count);
      const bytes = new Uint8Array(PROBE_W * rows * 4);
      gl.readPixels(0, 0, PROBE_W, rows, gl.RGBA, gl.UNSIGNED_BYTE, bytes); // stalls until the GPU is done
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const id = this.nextId++;
      const ms = performance.now() - t0;
      this.stats.readbackBlockMs = ms;
      this.stats.readbackLatencyFrames = 0;
      this.stats.readbackLatencyMs = ms;
      this.ready.push({ id, values: this.decode(bytes, count), count, latencyFrames: 0, latencyMs: ms });
      return id;
    }
    const slot = this.slots.find((s) => s.sync === null);
    if (!slot) {
      this.stats.readbackSkipped++;
      return -1;
    }
    const t0 = performance.now();
    this.renderProbes(points, count);
    // A fresh buffer per request: Chrome keeps a readback shadow copy per PBO and
    // discards it (with a warning, and a slow path) when a PBO is written twice.
    gl.deleteBuffer(slot.buf);
    slot.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, PROBE_W * PROBE_H * 4, gl.STREAM_READ);
    gl.readPixels(0, 0, PROBE_W, rows, gl.RGBA, gl.UNSIGNED_BYTE, 0); // into PBO: does not stall
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    slot.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    slot.id = this.nextId++;
    slot.count = count;
    slot.t0 = t0;
    slot.frame = this.frame;
    this.stats.readbackBlockMs = performance.now() - t0;
    return slot.id;
  }

  poll(): ProbeResult[] {
    const gl = this.gl;
    this.frame++;
    const pending = this.slots.filter((s) => s.sync !== null).sort((a, b) => a.id - b.id);
    for (const slot of pending) {
      const status = gl.clientWaitSync(slot.sync!, 0, 0);
      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) break; // in order
      gl.deleteSync(slot.sync!);
      slot.sync = null;
      // Read the whole buffer: Chrome only consumes its readback shadow copy on a full read.
      const bytes = new Uint8Array(PROBE_W * PROBE_H * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      const latencyFrames = this.frame - slot.frame;
      const latencyMs = performance.now() - slot.t0;
      this.stats.readbackLatencyFrames = latencyFrames;
      this.stats.readbackLatencyMs = latencyMs;
      this.ready.push({ id: slot.id, values: this.decode(bytes, slot.count), count: slot.count, latencyFrames, latencyMs });
    }
    const out = this.ready;
    this.ready = [];
    return out;
  }

  texture(): WebGLTexture {
    return this.targets[this.cur].tex;
  }

  readField(): Float32Array {
    const gl = this.gl;
    const n = this.width * this.height;
    const rgba = new Float32Array(n * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[this.cur].fbo);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.FLOAT, rgba);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = rgba[i * 4];
    return out;
  }

  resize(w: number, h: number, params: Float32Array): void {
    const gl = this.gl;
    const old = this.targets[this.cur];
    const fresh = [0, 1, 2].map(() => this.makeTarget(this.internalFormat, w, h));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fresh[0].fbo);
    gl.viewport(0, 0, w, h);
    const p = this.progResample;
    p.use();
    gl.uniform2f(p.uniforms.uScale, this.width / w, this.height / h);
    this.bindTex(0, old.tex, p.uniforms.uSrc);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const t of this.targets) this.freeTarget(t);
    this.targets = fresh;
    this.cur = 0;
    gl.deleteTexture(this.paramTex);
    this.width = w;
    this.height = h;
    this.paramTex = this.makeTex(gl.RGBA32F, w, h);
    this.setParams(params);
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.targets) this.freeTarget(t);
    this.freeTarget(this.probeTarget);
    gl.deleteTexture(this.paramTex);
    for (const s of this.slots) {
      if (s.sync) gl.deleteSync(s.sync);
      gl.deleteBuffer(s.buf);
    }
    gl.deleteBuffer(this.probeVbo);
    gl.deleteVertexArray(this.probeVao);
    gl.deleteVertexArray(this.emptyVao);
    for (const p of [this.progExplicit, this.progJacobi, this.progResample, this.progProbe]) gl.deleteProgram(p.program);
  }
}

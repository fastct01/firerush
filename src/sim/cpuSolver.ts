import {
  PARAM_STRIDE,
  computeFaces,
  explicitStepFast,
  jacobiIterationFast,
  type Faces,
  resampleField,
  sampleBilinear,
  substepsFor,
  type HeatUniforms,
  type SolverScheme,
} from './heatModel';
import { emptyStats, type HeatSolver, type ProbeResult, type ReadbackMode } from './solver';

/**
 * CPU reference solver. Also the fallback on devices without float render targets.
 * When given a GL context it uploads the field to an R32F texture for rendering
 * (sampling float textures needs no extension in WebGL 2).
 */
export class CpuHeatSolver implements HeatSolver {
  readonly kind = 'cpu' as const;
  readonly precision = 'f32';
  scheme: SolverScheme = 'explicit';
  jacobiIterations = 20;
  readbackMode: ReadbackMode = 'sync';
  readonly stats = emptyStats();

  width: number;
  height: number;
  private cur: Float32Array;
  private tmp: Float32Array;
  private tmp2: Float32Array;
  private params: Float32Array;
  private faces: Faces;
  private source: Float32Array;
  private loss: Float32Array;
  private kMax = 0;
  private eMax = 0;
  private tex: WebGLTexture | null = null;
  private texDirty = true;
  private nextId = 1;
  private pending: ProbeResult[] = [];

  constructor(width: number, height: number, private gl: WebGL2RenderingContext | null = null) {
    this.width = width;
    this.height = height;
    const n = width * height;
    this.cur = new Float32Array(n);
    this.tmp = new Float32Array(n);
    this.tmp2 = new Float32Array(n);
    this.params = new Float32Array(n * PARAM_STRIDE);
    this.faces = { east: new Float32Array(n), south: new Float32Array(n) };
    this.source = new Float32Array(n);
    this.loss = new Float32Array(n);
    if (gl) this.allocTexture();
  }

  private allocTexture(): void {
    const gl = this.gl!;
    if (this.tex) gl.deleteTexture(this.tex);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, this.width, this.height);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texDirty = true;
  }

  setParams(params: Float32Array): void {
    this.params.set(params);
    let kMax = 0;
    let eMax = 0;
    for (let i = 0; i < params.length; i += PARAM_STRIDE) {
      if (params[i] > kMax) kMax = params[i];
      if (params[i + 2] > eMax) eMax = params[i + 2];
    }
    this.kMax = kMax;
    this.eMax = eMax;
    this.faces = computeFaces(params, this.width, this.height);
    const n = this.width * this.height;
    for (let i = 0; i < n; i++) {
      this.source[i] = params[i * PARAM_STRIDE + 1];
      this.loss[i] = params[i * PARAM_STRIDE + 2];
    }
  }

  reset(value: number | Float32Array): void {
    if (typeof value === 'number') this.cur.fill(value);
    else this.cur.set(value);
    this.texDirty = true;
  }

  dtMax(u: HeatUniforms): number {
    const rate = (4 * this.kMax) / (u.dx * u.dx) + u.lambda * this.eMax;
    return rate > 0 ? 0.9 / rate : Infinity;
  }

  step(heatDt: number, u: HeatUniforms): number {
    const t0 = performance.now();
    const w = this.width;
    const h = this.height;
    let steps: number;
    if (this.scheme === 'explicit') {
      steps = substepsFor(heatDt, this.dtMax(u));
      const dt = heatDt / steps;
      for (let s = 0; s < steps; s++) {
        explicitStepFast(this.cur, this.tmp, this.faces, this.source, this.loss, w, h, dt, u);
        const t = this.cur;
        this.cur = this.tmp;
        this.tmp = t;
      }
    } else {
      steps = 1;
      // Jacobi: old = cur, iterate tmp <-> tmp2 starting from old.
      this.tmp.set(this.cur);
      for (let it = 0; it < this.jacobiIterations; it++) {
        jacobiIterationFast(this.cur, this.tmp, this.tmp2, this.faces, this.source, this.loss, w, h, heatDt, u);
        const t = this.tmp;
        this.tmp = this.tmp2;
        this.tmp2 = t;
      }
      const t = this.cur;
      this.cur = this.tmp;
      this.tmp = t;
    }
    this.texDirty = true;
    this.stats.substeps = steps;
    this.stats.stepMs = performance.now() - t0;
    return steps;
  }

  /** Direct sample; CPU results are available immediately. */
  sample(cx: number, cy: number): number {
    return sampleBilinear(this.cur, this.width, this.height, cx, cy);
  }

  probe(points: Float32Array, count: number): number {
    const t0 = performance.now();
    const values = new Float32Array(count);
    for (let i = 0; i < count; i++) values[i] = this.sample(points[i * 2], points[i * 2 + 1]);
    const id = this.nextId++;
    this.pending.push({ id, values, count, latencyFrames: 0, latencyMs: 0 });
    this.stats.readbackBlockMs = performance.now() - t0;
    this.stats.readbackLatencyFrames = 0;
    this.stats.readbackLatencyMs = 0;
    return id;
  }

  poll(): ProbeResult[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  texture(): WebGLTexture | null {
    if (this.gl && this.tex && this.texDirty) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RED, gl.FLOAT, this.cur);
      this.texDirty = false;
    }
    return this.tex;
  }

  readField(): Float32Array {
    return this.cur.slice();
  }

  resize(w: number, h: number, params: Float32Array): void {
    const field = resampleField(this.cur, this.width, this.height, w, h);
    this.width = w;
    this.height = h;
    this.cur = field;
    this.tmp = new Float32Array(w * h);
    this.tmp2 = new Float32Array(w * h);
    this.params = new Float32Array(w * h * PARAM_STRIDE);
    this.source = new Float32Array(w * h);
    this.loss = new Float32Array(w * h);
    this.setParams(params);
    if (this.gl) this.allocTexture();
  }

  dispose(): void {
    if (this.gl && this.tex) this.gl.deleteTexture(this.tex);
    this.tex = null;
  }
}

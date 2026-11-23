/**
 * Heat model shared by the CPU reference solver, the GPU solver and the tests.
 *
 *   dT/dt = div(k grad T) + S - lambda * e * (T - Tamb)
 *
 * Units: length in tiles, time in "heat seconds", temperature in degrees C.
 * Per-cell parameters are packed 4 floats per cell: [k, S, e, tag].
 *   k   - conductivity (tiles^2/s); low for walls
 *   S   - source term (degC/s) from furnace / heaters
 *   e   - exposure multiplier of the global loss rate (wind exposure * insulation)
 *   tag - unused by the solver; available for rendering
 *
 * Boundaries are zero-flux (Neumann): neighbours outside the grid are clamped
 * to the edge, exactly as texelFetch with clamped coordinates does on the GPU.
 */

export const PARAM_STRIDE = 4;

export interface HeatUniforms {
  /** Ambient (outside) temperature, degC. */
  ambient: number;
  /** Global loss rate lambda (1/s), already including the wind multiplier. */
  lambda: number;
  /** Cell size in tiles (1 / cellsPerTile). */
  dx: number;
}

export type SolverScheme = 'explicit' | 'implicit';

/** Harmonic mean used for face conductivity between two cells. */
export function faceK(a: number, b: number): number {
  const s = a + b;
  return s > 1e-6 ? (2 * a * b) / s : 0;
}

/** Largest stable explicit step (with a safety factor) for the given grid. */
export function stableDt(params: Float32Array, u: HeatUniforms, safety = 0.9): number {
  let kMax = 0;
  let eMax = 0;
  for (let i = 0; i < params.length; i += PARAM_STRIDE) {
    if (params[i] > kMax) kMax = params[i];
    if (params[i + 2] > eMax) eMax = params[i + 2];
  }
  const rate = (4 * kMax) / (u.dx * u.dx) + u.lambda * eMax;
  return rate > 0 ? safety / rate : Infinity;
}

/** Number of explicit sub-steps needed to advance `heatDt` stably. */
export function substepsFor(heatDt: number, dtMax: number, maxSteps = 256): number {
  if (!isFinite(dtMax)) return 1;
  return Math.min(maxSteps, Math.max(1, Math.ceil(heatDt / dtMax)));
}

/**
 * One forward-Euler (FTCS) step: src -> dst. Arrays are row-major w*h.
 * Arithmetic is done in Float32 storage so it matches the GPU closely.
 */
export function explicitStep(
  src: Float32Array,
  dst: Float32Array,
  params: Float32Array,
  w: number,
  h: number,
  dt: number,
  u: HeatUniforms,
): void {
  const invDx2 = 1 / (u.dx * u.dx);
  const lam = u.lambda;
  const amb = u.ambient;
  for (let y = 0; y < h; y++) {
    const yN = y > 0 ? y - 1 : 0;
    const yS = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xW = x > 0 ? x - 1 : 0;
      const xE = x < w - 1 ? x + 1 : w - 1;
      const i = y * w + x;
      const iE = y * w + xE;
      const iW = y * w + xW;
      const iN = yN * w + x;
      const iS = yS * w + x;
      const p = i * PARAM_STRIDE;
      const k = params[p];
      const T = src[i];
      const lap =
        (faceK(k, params[iE * PARAM_STRIDE]) * (src[iE] - T) +
          faceK(k, params[iW * PARAM_STRIDE]) * (src[iW] - T) +
          faceK(k, params[iN * PARAM_STRIDE]) * (src[iN] - T) +
          faceK(k, params[iS * PARAM_STRIDE]) * (src[iS] - T)) *
        invDx2;
      dst[i] = T + dt * (lap + params[p + 1] - lam * params[p + 2] * (T - amb));
    }
  }
}

/**
 * One Jacobi iteration of the backward-Euler (implicit) system:
 *   T'(1 + dt*lam*e + r*sum kf) = T0 + dt*S + dt*lam*e*Tamb + r*sum kf*T'_n
 * `old` is T at the start of the step, `iter` the current iterate, result in `dst`.
 */
export function jacobiIteration(
  old: Float32Array,
  iter: Float32Array,
  dst: Float32Array,
  params: Float32Array,
  w: number,
  h: number,
  dt: number,
  u: HeatUniforms,
): void {
  const r = dt / (u.dx * u.dx);
  const lam = u.lambda;
  const amb = u.ambient;
  for (let y = 0; y < h; y++) {
    const yN = y > 0 ? y - 1 : 0;
    const yS = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xW = x > 0 ? x - 1 : 0;
      const xE = x < w - 1 ? x + 1 : w - 1;
      const i = y * w + x;
      const iE = y * w + xE;
      const iW = y * w + xW;
      const iN = yN * w + x;
      const iS = yS * w + x;
      const p = i * PARAM_STRIDE;
      const k = params[p];
      // Boundary faces carry no flux (a clamped neighbour is the cell itself).
      const kE = xE !== x ? faceK(k, params[iE * PARAM_STRIDE]) : 0;
      const kW = xW !== x ? faceK(k, params[iW * PARAM_STRIDE]) : 0;
      const kN = yN !== y ? faceK(k, params[iN * PARAM_STRIDE]) : 0;
      const kS = yS !== y ? faceK(k, params[iS * PARAM_STRIDE]) : 0;
      const le = dt * lam * params[p + 2];
      const num = old[i] + dt * params[p + 1] + le * amb + r * (kE * iter[iE] + kW * iter[iW] + kN * iter[iN] + kS * iter[iS]);
      dst[i] = num / (1 + le + r * (kE + kW + kN + kS));
    }
  }
}

/** Bilinear sample at continuous cell coordinates (cell centres at i + 0.5). */
export function sampleBilinear(field: Float32Array, w: number, h: number, cx: number, cy: number): number {
  const fx = Math.min(Math.max(cx - 0.5, 0), w - 1);
  const fy = Math.min(Math.max(cy - 0.5, 0), h - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = field[y0 * w + x0] * (1 - tx) + field[y0 * w + x1] * tx;
  const b = field[y1 * w + x0] * (1 - tx) + field[y1 * w + x1] * tx;
  return a * (1 - ty) + b * ty;
}

/** Resample a field to a new resolution (bilinear). Used when quality changes. */
export function resampleField(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  const sx = sw / dw;
  const sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      out[y * dw + x] = sampleBilinear(src, sw, sh, (x + 0.5) * sx, (y + 0.5) * sy);
    }
  }
  return out;
}

/** RMS and max absolute error between two equally sized fields. */
export function fieldError(a: Float32Array, b: Float32Array): { rms: number; max: number } {
  let sq = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    sq += d * d;
    if (d > max) max = d;
  }
  return { rms: Math.sqrt(sq / a.length), max };
}

/** Pack/unpack a temperature into two bytes (used by the GPU probe pass and its tests). */
export const PROBE_MIN = -128;
export const PROBE_RANGE = 256;
export function packProbe(t: number): [number, number] {
  const v = Math.round(Math.min(Math.max((t - PROBE_MIN) / PROBE_RANGE, 0), 1) * 65535);
  return [v >> 8, v & 255];
}
export function unpackProbe(hi: number, lo: number): number {
  return ((hi * 256 + lo) / 65535) * PROBE_RANGE + PROBE_MIN;
}

/**
 * Precomputed face conductivities for the optimised CPU kernels:
 * east[i] couples cell i with i+1, south[i] couples i with i+w. Faces on the
 * outer boundary are 0, which is exactly the zero-flux (clamped) condition.
 */
export interface Faces { east: Float32Array; south: Float32Array }

export function computeFaces(params: Float32Array, w: number, h: number): Faces {
  const east = new Float32Array(w * h);
  const south = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const k = params[i * PARAM_STRIDE];
      if (x < w - 1) east[i] = faceK(k, params[(i + 1) * PARAM_STRIDE]);
      if (y < h - 1) south[i] = faceK(k, params[(i + w) * PARAM_STRIDE]);
    }
  return { east, south };
}

/** Optimised explicit step; numerically identical to explicitStep(). */
export function explicitStepFast(
  src: Float32Array, dst: Float32Array, faces: Faces, source: Float32Array, loss: Float32Array,
  w: number, h: number, dt: number, u: HeatUniforms,
): void {
  const invDx2 = 1 / (u.dx * u.dx);
  const lam = u.lambda;
  const amb = u.ambient;
  const { east, south } = faces;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const T = src[i];
      let flux = 0;
      if (x < w - 1) flux += east[i] * (src[i + 1] - T);
      if (x > 0) flux += east[i - 1] * (src[i - 1] - T);
      if (y < h - 1) flux += south[i] * (src[i + w] - T);
      if (y > 0) flux += south[i - w] * (src[i - w] - T);
      dst[i] = T + dt * (flux * invDx2 + source[i] - lam * loss[i] * (T - amb));
    }
  }
}

/** Optimised Jacobi iteration; numerically identical to jacobiIteration(). */
export function jacobiIterationFast(
  old: Float32Array, iter: Float32Array, dst: Float32Array, faces: Faces, source: Float32Array, loss: Float32Array,
  w: number, h: number, dt: number, u: HeatUniforms,
): void {
  const r = dt / (u.dx * u.dx);
  const lam = u.lambda;
  const amb = u.ambient;
  const { east, south } = faces;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      let sumK = 0;
      let sumKT = 0;
      if (x < w - 1) { const k = east[i]; sumK += k; sumKT += k * iter[i + 1]; }
      if (x > 0) { const k = east[i - 1]; sumK += k; sumKT += k * iter[i - 1]; }
      if (y < h - 1) { const k = south[i]; sumK += k; sumKT += k * iter[i + w]; }
      if (y > 0) { const k = south[i - w]; sumK += k; sumKT += k * iter[i - w]; }
      const le = dt * lam * loss[i];
      dst[i] = (old[i] + dt * source[i] + le * amb + r * sumKT) / (1 + le + r * sumK);
    }
  }
}

import { describe, expect, it } from 'vitest';
import {
  PARAM_STRIDE, computeFaces, explicitStep, explicitStepFast, faceK, fieldError, jacobiIteration, jacobiIterationFast,
  packProbe, resampleField, sampleBilinear, stableDt, substepsFor, unpackProbe, type HeatUniforms,
} from '../src/sim/heatModel';
import { CpuHeatSolver } from '../src/sim/cpuSolver';
import { Rng } from '../src/engine/rng';

function uniformParams(n: number, k: number, s = 0, e = 1): Float32Array {
  const p = new Float32Array(n * PARAM_STRIDE);
  for (let i = 0; i < n; i++) { p[i * 4] = k; p[i * 4 + 1] = s; p[i * 4 + 2] = e; }
  return p;
}

function gaussian(w: number, dx: number, amp: number, s0: number, k: number, t: number): Float32Array {
  const out = new Float32Array(w * w);
  const s2 = s0 * s0 + 2 * k * t;
  const c = (w * dx) / 2;
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const r2 = ((x + 0.5) * dx - c) ** 2 + ((y + 0.5) * dx - c) ** 2;
      out[y * w + x] = ((amp * s0 * s0) / s2) * Math.exp(-r2 / (2 * s2));
    }
  return out;
}

/** Run the CPU solver on a Gaussian bump and return the RMS error against the analytical solution. */
function gaussianError(cellsPerUnit: number): number {
  const L = 16;
  const w = L * cellsPerUnit;
  const dx = 1 / cellsPerUnit;
  const s = new CpuHeatSolver(w, w);
  s.setParams(uniformParams(w * w, 1, 0, 0));
  s.reset(gaussian(w, dx, 10, 1.2, 1, 0));
  const u: HeatUniforms = { ambient: 0, lambda: 0, dx };
  for (let i = 0; i < 20; i++) s.step(0.05, u);
  return fieldError(s.readField(), gaussian(w, dx, 10, 1.2, 1, 1)).rms;
}

describe('heat model', () => {
  it('uses the harmonic mean for face conductivity', () => {
    expect(faceK(1, 1)).toBeCloseTo(1);
    expect(faceK(2, 0)).toBe(0);
    expect(faceK(1, 0.01)).toBeLessThan(0.02); // a wall dominates the face
    expect(faceK(0, 0)).toBe(0);
  });

  it('optimised kernels are identical to the reference kernels', () => {
    const rng = new Rng(7);
    const w = 23, h = 17, n = w * h;
    const params = new Float32Array(n * 4);
    const T = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      params[i * 4] = rng.range(0.02, 2);
      params[i * 4 + 1] = rng.next() < 0.1 ? rng.range(0, 30) : 0;
      params[i * 4 + 2] = rng.range(0.1, 1.4);
      T[i] = rng.range(-40, 40);
    }
    const u: HeatUniforms = { ambient: -20, lambda: 0.05, dx: 0.5 };
    const faces = computeFaces(params, w, h);
    const src = new Float32Array(n).map((_, i) => params[i * 4 + 1]);
    const loss = new Float32Array(n).map((_, i) => params[i * 4 + 2]);
    const a = new Float32Array(n), b = new Float32Array(n);
    explicitStep(T, a, params, w, h, 0.02, u);
    explicitStepFast(T, b, faces, src, loss, w, h, 0.02, u);
    expect(fieldError(a, b).max).toBeLessThan(1e-4);
    jacobiIteration(T, T, a, params, w, h, 0.5, u);
    jacobiIterationFast(T, T, b, faces, src, loss, w, h, 0.5, u);
    expect(fieldError(a, b).max).toBeLessThan(1e-4);
  });

  it('matches the analytical Gaussian solution and converges with resolution', () => {
    const coarse = gaussianError(2);
    const fine = gaussianError(4);
    expect(coarse).toBeLessThan(0.05);
    expect(fine).toBeLessThan(coarse);
    // Second-order in space: halving dx should cut the error by roughly 4x (allow 2.5x).
    expect(coarse / fine).toBeGreaterThan(2.5);
  });

  it('matches exponential cooling (loss term only) with first-order convergence in time', () => {
    const run = (dt: number) => {
      const s = new CpuHeatSolver(8, 8);
      s.setParams(uniformParams(64, 1, 0, 0.5));
      s.reset(30);
      const u: HeatUniforms = { ambient: -10, lambda: 0.2, dx: 1 };
      for (let i = 0; i < Math.round(10 / dt); i++) s.step(dt, u);
      return s.sample(4, 4);
    };
    const exact = -10 + 40 * Math.exp(-0.2 * 0.5 * 10);
    const e1 = Math.abs(run(0.1) - exact);
    const e2 = Math.abs(run(0.01) - exact);
    expect(e1).toBeLessThan(0.1);
    expect(e1 / e2).toBeGreaterThan(8); // forward Euler: error ~ dt
  });

  it('conserves heat with zero-flux boundaries and no loss', () => {
    const w = 32;
    const rng = new Rng(3);
    const s = new CpuHeatSolver(w, w);
    const params = uniformParams(w * w, 1, 0, 0);
    for (let i = 0; i < w * w; i++) params[i * 4] = rng.range(0.05, 2);
    s.setParams(params);
    const T0 = new Float32Array(w * w).map(() => rng.range(-30, 30));
    s.reset(T0);
    const sum = (f: Float32Array) => f.reduce((a, b) => a + b, 0);
    const before = sum(T0);
    for (let i = 0; i < 50; i++) s.step(0.25, { ambient: 0, lambda: 0, dx: 0.5 });
    expect(Math.abs(sum(s.readField()) - before) / (w * w)).toBeLessThan(1e-3);
  });

  it('explicit sub-stepping stays stable and obeys the maximum principle', () => {
    const w = 24;
    const params = uniformParams(w * w, 2, 0, 0);
    const u: HeatUniforms = { ambient: 0, lambda: 0, dx: 0.25 };
    const dtMax = stableDt(params, u);
    expect(substepsFor(1, dtMax)).toBeGreaterThan(1);
    const s = new CpuHeatSolver(w, w);
    s.setParams(params);
    const T0 = new Float32Array(w * w).map((_, i) => ((i % w) + Math.floor(i / w)) % 2 ? 50 : -50); // checkerboard
    s.reset(T0);
    for (let i = 0; i < 20; i++) s.step(1, u);
    const f = s.readField();
    expect(Math.max(...f)).toBeLessThanOrEqual(50 + 1e-3);
    expect(Math.min(...f)).toBeGreaterThanOrEqual(-50 - 1e-3);
  });

  it('implicit Jacobi converges to the explicit result as iterations increase', () => {
    const w = 32;
    const params = uniformParams(w * w, 1, 0, 1);
    params[(16 * w + 16) * 4 + 1] = 40;
    const u: HeatUniforms = { ambient: -15, lambda: 0.03, dx: 0.5 };
    const run = (scheme: 'explicit' | 'implicit', iters: number) => {
      const s = new CpuHeatSolver(w, w);
      s.scheme = scheme;
      s.jacobiIterations = iters;
      s.setParams(params);
      s.reset(-15);
      for (let i = 0; i < 40; i++) s.step(0.25, u);
      return s.readField();
    };
    const ref = run('explicit', 0);
    const e5 = fieldError(run('implicit', 5), ref).rms;
    const e40 = fieldError(run('implicit', 40), ref).rms;
    expect(e40).toBeLessThan(e5);
    expect(e40).toBeLessThan(0.05);
  });

  it('walls insulate: heat crosses a low-conductivity wall far more slowly', () => {
    const w = 40, h = 3;
    const make = (wallK: number) => {
      const p = uniformParams(w * h, 1.2, 0, 0);
      for (let y = 0; y < h; y++) { p[(y * w + 5) * 4 + 1] = 30; p[(y * w + 20) * 4] = wallK; }
      const s = new CpuHeatSolver(w, h);
      s.setParams(p);
      s.reset(0);
      for (let i = 0; i < 100; i++) s.step(0.25, { ambient: 0, lambda: 0, dx: 1 });
      return s.sample(25.5, 1.5);
    };
    expect(make(0.03)).toBeLessThan(make(1.2) * 0.5);
  });

  it('round-trips probe packing within 0.005 degC and clamps out-of-range values', () => {
    for (const t of [-100, -37.25, 0, 0.001, 12.5, 99.9]) {
      const [hi, lo] = packProbe(t);
      expect(Math.abs(unpackProbe(hi, lo) - t)).toBeLessThan(0.005);
    }
    const [hi, lo] = packProbe(500);
    expect(unpackProbe(hi, lo)).toBeCloseTo(128, 1);
  });

  it('bilinear sampling and resampling preserve smooth fields', () => {
    const w = 16;
    const f = new Float32Array(w * w).map((_, i) => (i % w) * 2 + Math.floor(i / w));
    expect(sampleBilinear(f, w, w, 4, 4)).toBeCloseTo(3.5 * 2 + 3.5, 5);
    const back = resampleField(resampleField(f, w, w, 32, 32), 32, 32, w, w);
    // Interior is exact for a linear ramp; edges clamp.
    expect(Math.abs(back[5 * w + 5] - f[5 * w + 5])).toBeLessThan(1e-4);
  });

  it('CPU solver probes return immediately and resize keeps the mean temperature', () => {
    const s = new CpuHeatSolver(32, 32);
    s.setParams(uniformParams(32 * 32, 1));
    s.reset(new Float32Array(32 * 32).map((_, i) => (i % 32) - 16));
    const id = s.probe(new Float32Array([16, 16, 0.5, 0.5]), 2);
    const res = s.poll();
    expect(res[0].id).toBe(id);
    expect(res[0].latencyFrames).toBe(0);
    expect(res[0].values[1]).toBeCloseTo(-16, 3); // centre of cell 0
    const mean = (f: Float32Array) => f.reduce((a, b) => a + b, 0) / f.length;
    const m0 = mean(s.readField());
    s.resize(64, 64, uniformParams(64 * 64, 1));
    expect(mean(s.readField())).toBeCloseTo(m0, 1);
  });
});

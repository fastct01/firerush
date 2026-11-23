import type { GLCaps } from '../engine/gl';
import { HEAT_DT_PER_TICK } from '../game/config';
import type { Game } from '../game/game';
import { CpuHeatSolver } from '../sim/cpuSolver';
import { GpuHeatSolver } from '../sim/gpuSolver';
import { PARAM_STRIDE, fieldError, resampleField, type HeatUniforms } from '../sim/heatModel';
import type { HeatSolver } from '../sim/solver';

export interface VerifyRow {
  test: string;
  rms: number;
  max: number;
  ms: number;
  note: string;
}

function run(s: HeatSolver, ticks: number, u: HeatUniforms, dt = HEAT_DT_PER_TICK): number {
  const t0 = performance.now();
  for (let i = 0; i < ticks; i++) s.step(dt, u);
  s.readField(); // forces GPU completion so the timing is honest
  return performance.now() - t0;
}

/** Analytical 2D heat kernel for a Gaussian of variance s0^2 after time t with diffusivity k. */
function gaussian(w: number, h: number, dx: number, amp: number, s0: number, k: number, t: number): Float32Array {
  const out = new Float32Array(w * h);
  const s2 = s0 * s0 + 2 * k * t;
  const a = (amp * s0 * s0) / s2;
  const cx = (w * dx) / 2;
  const cy = (h * dx) / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const r2 = ((x + 0.5) * dx - cx) ** 2 + ((y + 0.5) * dx - cy) ** 2;
      out[y * w + x] = a * Math.exp(-r2 / (2 * s2));
    }
  return out;
}

/**
 * Solver verification suite, run in the browser on the current device:
 *  - GPU (f32 / f16) against the CPU reference on the live game map
 *  - implicit (large step) and coarse grids against a fine explicit reference (RQ2)
 *  - GPU against the analytical Gaussian solution
 */
export function runVerification(gl: WebGL2RenderingContext, caps: GLCaps, game: Game, initial: Float32Array, q: number, ticks = 240): VerifyRow[] {
  const rows: VerifyRow[] = [];
  const W = game.world.w * q;
  const H = game.world.h * q;
  const params = game.buildHeatParams(q);
  const u = game.heatUniforms(q);
  const mk = (s: HeatSolver) => { s.setParams(params); s.reset(initial); return s; };

  const cpu = mk(new CpuHeatSolver(W, H, null));
  const cpuMs = run(cpu, ticks, u);
  const ref = cpu.readField();
  rows.push({ test: `CPU explicit ${W}x${H}`, rms: 0, max: 0, ms: cpuMs, note: 'reference' });

  const gpuVariants: [string, boolean][] = [];
  if (caps.floatRT) gpuVariants.push(['GPU explicit f32', true]);
  if (caps.halfFloatRT) gpuVariants.push(['GPU explicit f16', false]);
  for (const [name, f32] of gpuVariants) {
    const g = mk(new GpuHeatSolver(gl, W, H, f32));
    const ms = run(g, ticks, u);
    const e = fieldError(g.readField(), ref);
    rows.push({ test: name, ...e, ms, note: 'vs CPU' });
    g.dispose();
  }
  if (!gpuVariants.length) rows.push({ test: 'GPU', rms: NaN, max: NaN, ms: 0, note: 'no float render targets: CPU fallback' });

  // Time-step reduction: implicit backward Euler with one big step per tick.
  for (const iters of [10, 40]) {
    const imp = mk(new CpuHeatSolver(W, H, null));
    imp.scheme = 'implicit';
    imp.jacobiIterations = iters;
    const ms = run(imp, ticks, u);
    rows.push({ test: `CPU implicit Jacobi x${iters}`, ...fieldError(imp.readField(), ref), ms, note: 'vs explicit' });
  }

  // Resolution reduction: run at half resolution and upsample.
  if (q >= 2) {
    const q2 = q / 2;
    const lo = new CpuHeatSolver(W / 2, H / 2, null);
    lo.setParams(game.buildHeatParams(q2));
    lo.reset(resampleField(initial, W, H, W / 2, H / 2));
    const ms = run(lo, ticks, game.heatUniforms(q2));
    const up = resampleField(lo.readField(), W / 2, H / 2, W, H);
    rows.push({ test: `CPU explicit ${W / 2}x${H / 2} (half res)`, ...fieldError(up, ref), ms, note: 'upsampled vs full' });
  }

  // Analytical: Gaussian bump, uniform k, no loss, no sources.
  if (gpuVariants.length) {
    const N = 128;
    const dx = 0.25;
    const k = 1;
    const flat = new Float32Array(N * N * PARAM_STRIDE);
    for (let i = 0; i < N * N; i++) { flat[i * PARAM_STRIDE] = k; flat[i * PARAM_STRIDE + 2] = 0; }
    const ua: HeatUniforms = { ambient: 0, lambda: 0, dx };
    const s0 = 1.5;
    const t = 2;
    const steps = 40;
    for (const [name, f32] of gpuVariants) {
      const g = new GpuHeatSolver(gl, N, N, f32);
      g.setParams(flat);
      g.reset(gaussian(N, N, dx, 50, s0, k, 0));
      const ms = run(g, steps, ua, t / steps);
      const e = fieldError(g.readField(), gaussian(N, N, dx, 50, s0, k, t));
      rows.push({ test: `${name.replace(' explicit', '')} Gaussian`, ...e, ms, note: 'vs analytical (peak 50)' });
      g.dispose();
    }
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return rows;
}

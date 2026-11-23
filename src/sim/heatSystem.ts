import type { GLCaps } from '../engine/gl';
import { HEAT_DT_PER_TICK } from '../game/config';
import type { Game, ProbeTarget } from '../game/game';
import { CpuHeatSolver } from './cpuSolver';
import { GpuHeatSolver } from './gpuSolver';
import type { SolverScheme } from './heatModel';
import type { HeatSolver, ReadbackMode, SolverKind } from './solver';

/**
 * Owns the active heat solver and couples it to the game: rebuilds parameters
 * when the map or weather changes, steps once per game tick, and routes probe
 * readbacks (sync or async) back to the survivors and buildings that asked.
 */
export class HeatSystem {
  solver: HeatSolver;
  q: number;
  /** True if the GPU solver was requested but is unavailable on this device. */
  fallback = false;
  private requests = new Map<number, ProbeTarget[]>();
  /** Per-frame accumulators for telemetry. */
  frameHeatMs = 0;
  frameSubsteps = 0;
  frameTicks = 0;

  constructor(private gl: WebGL2RenderingContext, readonly caps: GLCaps, private game: Game, q: number, kind: SolverKind) {
    this.q = q;
    this.solver = this.create(kind, q);
    this.solver.setParams(game.buildHeatParams(q));
    this.solver.reset(game.weather.ambient);
    // Warm up so the settlement does not start frozen.
    for (let i = 0; i < 120; i++) this.solver.step(HEAT_DT_PER_TICK * 2, game.heatUniforms(q));
  }

  get gpuAvailable(): boolean { return GpuHeatSolver.supported(this.caps); }
  get size(): number { return this.solver.width; }

  private create(kind: SolverKind, q: number): HeatSolver {
    const w = this.game.world.w * q;
    const h = this.game.world.h * q;
    this.fallback = false;
    if (kind === 'gpu') {
      if (this.gpuAvailable) {
        try {
          return new GpuHeatSolver(this.gl, w, h, this.caps.floatRT);
        } catch (e) {
          console.warn('GPU solver failed, falling back to CPU', e);
        }
      }
      this.fallback = true;
    }
    const cpu = new CpuHeatSolver(w, h, this.gl);
    cpu.readbackMode = 'sync';
    return cpu;
  }

  setKind(kind: SolverKind): void {
    if (kind === this.solver.kind && !this.fallback) return;
    const field = this.solver.readField();
    const { scheme, jacobiIterations, readbackMode } = this.solver;
    this.solver.dispose();
    this.requests.clear();
    this.solver = this.create(kind, this.q);
    this.solver.scheme = scheme;
    this.solver.jacobiIterations = jacobiIterations;
    if (this.solver.kind === 'gpu') this.solver.readbackMode = readbackMode;
    this.solver.setParams(this.game.buildHeatParams(this.q));
    this.solver.reset(field);
  }

  setQ(q: number): void {
    if (q === this.q) return;
    this.q = q;
    this.requests.clear();
    this.solver.resize(this.game.world.w * q, this.game.world.h * q, this.game.buildHeatParams(q));
  }

  setScheme(s: SolverScheme): void { this.solver.scheme = s; }
  setReadback(m: ReadbackMode): void { if (this.solver.kind === 'gpu') this.solver.readbackMode = m; }

  /** One game tick of heat. */
  tick(): void {
    if (this.game.paramsDirty) this.solver.setParams(this.game.buildHeatParams(this.q));
    const subs = this.solver.step(HEAT_DT_PER_TICK, this.game.heatUniforms(this.q));
    this.frameHeatMs += this.solver.stats.stepMs;
    this.frameSubsteps += subs;
    this.frameTicks++;
  }

  /** Once per frame: request temperatures for all entities, deliver any results that are ready. */
  frameProbe(): void {
    const { points, targets } = this.game.probeRequest(this.q);
    const id = this.solver.probe(points, targets.length);
    if (id >= 0) this.requests.set(id, targets);
    for (const r of this.solver.poll()) {
      const t = this.requests.get(r.id);
      this.requests.delete(r.id);
      if (t) this.game.applyProbes(t, r.values);
    }
  }

  resetFrameStats(): void {
    this.frameHeatMs = 0;
    this.frameSubsteps = 0;
    this.frameTicks = 0;
  }

  texture(): WebGLTexture | null { return this.solver.texture(); }

  dispose(): void { this.solver.dispose(); }
}

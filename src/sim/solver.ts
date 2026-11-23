import type { HeatUniforms, SolverScheme } from './heatModel';

export type ReadbackMode = 'sync' | 'async';
export type SolverKind = 'cpu' | 'gpu';

export interface ProbeResult {
  /** Id returned by `probe()`; the caller maps it back to the entities it asked about. */
  id: number;
  values: Float32Array;
  count: number;
  /** Frames between request and availability (0 = same frame). */
  latencyFrames: number;
  /** Milliseconds between request and availability. */
  latencyMs: number;
}

export interface SolverStats {
  /** CPU-side time spent in the last step() call (ms). */
  stepMs: number;
  /** GPU time for the last measured step, if EXT_disjoint_timer_query_webgl2 is available (ms). */
  gpuMs: number;
  substeps: number;
  /** Time the CPU was blocked in the last readback (ms). */
  readbackBlockMs: number;
  /** Latency of the most recent completed probe readback. */
  readbackLatencyFrames: number;
  readbackLatencyMs: number;
  /** Requests skipped because all async buffers were in flight. */
  readbackSkipped: number;
}

export interface HeatSolver {
  readonly kind: SolverKind;
  /** Storage precision label for the UI: f32 / f16. */
  readonly precision: string;
  readonly width: number;
  readonly height: number;
  scheme: SolverScheme;
  /** Jacobi iterations per implicit step. */
  jacobiIterations: number;
  readbackMode: ReadbackMode;
  readonly stats: SolverStats;

  /** Per-cell [k, S, e, tag] parameters (length = 4*w*h). */
  setParams(params: Float32Array): void;
  /** Fill the field with a constant or copy a full field. */
  reset(value: number | Float32Array): void;
  /** Advance the field by `heatDt` heat-seconds. Returns sub-steps used. */
  step(heatDt: number, u: HeatUniforms): number;
  /** Request temperatures at `count` points given as (x,y) cell coordinates. Returns a request id, or -1 if skipped. */
  probe(points: Float32Array, count: number): number;
  /** Called once per frame: completes pending async readbacks. Returns results that became available. */
  poll(): ProbeResult[];
  /** Texture holding the current field (single-channel float) for rendering. */
  texture(): WebGLTexture | null;
  /** Full-field readback (synchronous; for verification and resampling, not per-frame use). */
  readField(): Float32Array;
  /** Change resolution, resampling the current field bilinearly. */
  resize(w: number, h: number, params: Float32Array): void;
  dispose(): void;
}

export function emptyStats(): SolverStats {
  return { stepMs: 0, gpuMs: 0, substeps: 0, readbackBlockMs: 0, readbackLatencyFrames: 0, readbackLatencyMs: 0, readbackSkipped: 0 };
}

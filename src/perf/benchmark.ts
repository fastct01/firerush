import type { Command, RecordedCommand } from '../game/commands';
import type { BuildingType } from '../game/config';
import type { World } from '../game/world';
import type { SolverKind, ReadbackMode } from '../sim/solver';
import type { SolverScheme } from '../sim/heatModel';
import { summarize, type FrameSample } from './telemetry';

export interface BenchConfig {
  seed: number;
  frames: number;
  ticksPerFrame: number;
  solver: SolverKind;
  readback: ReadbackMode;
  scheme: SolverScheme;
  /** Fixed quality level, or -1 for the adaptive controller. */
  quality: number;
  /** Replay to use; defaults to the built-in script. */
  replay?: RecordedCommand[];
}

export const DEFAULT_BENCH: BenchConfig = {
  seed: 1234, frames: 1800, ticksPerFrame: 1, solver: 'gpu', readback: 'async', scheme: 'explicit', quality: 2,
};

export function parseBenchParams(p: URLSearchParams): BenchConfig | null {
  if (!p.has('bench')) return null;
  const num = (k: string, d: number) => (p.has(k) ? Number(p.get(k)) : d);
  return {
    seed: num('seed', DEFAULT_BENCH.seed),
    frames: num('frames', DEFAULT_BENCH.frames),
    ticksPerFrame: num('tpf', DEFAULT_BENCH.ticksPerFrame),
    solver: (p.get('solver') as SolverKind) ?? DEFAULT_BENCH.solver,
    readback: (p.get('readback') as ReadbackMode) ?? DEFAULT_BENCH.readback,
    scheme: (p.get('scheme') as SolverScheme) ?? DEFAULT_BENCH.scheme,
    quality: num('quality', DEFAULT_BENCH.quality),
  };
}

/** Find the nearest valid spot to (px, py) by a deterministic spiral search. */
export function resolvePlacement(world: World, type: BuildingType, px: number, py: number): [number, number] | null {
  for (let r = 0; r <= 14; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (world.canPlace(type, px + dx, py + dy).ok) return [px + dx, py + dy];
      }
  return null;
}

type Intent = { tick: number; place?: [BuildingType, number, number]; cmd?: Command };

/** Built-in scripted session: expands the settlement while the camera tours it. */
const INTENTS: Intent[] = [
  { tick: 5, place: ['mine', 43, 15] },
  { tick: 15, place: ['sawmill', 20, 24] },
  { tick: 25, place: ['cabin', 30, 25] },
  { tick: 35, place: ['cabin', 37, 36] },
  { tick: 45, place: ['heater', 40, 19] },
  { tick: 55, place: ['heater', 24, 31] },
  { tick: 60, cmd: { t: 'furnace', level: 4 } },
  { tick: 70, place: ['wall', 24, 23] }, { tick: 72, place: ['wall', 25, 23] }, { tick: 74, place: ['wall', 26, 23] },
  { tick: 76, place: ['wall', 27, 23] }, { tick: 78, place: ['wall', 28, 23] }, { tick: 80, place: ['wall', 29, 23] },
  { tick: 120, place: ['tent', 40, 31] },
  { tick: 200, cmd: { t: 'furnace', level: 5 } },
  { tick: 400, place: ['cabin', 22, 36] },
  { tick: 600, cmd: { t: 'furnace', level: 3 } },
  { tick: 900, place: ['heater', 36, 22] },
  { tick: 1200, cmd: { t: 'furnace', level: 5 } },
];

/** Resolve intents into concrete commands against the world (placements are applied as they are resolved). */
export class BenchScript {
  private i = 0;
  constructor(private replay?: RecordedCommand[]) {}
  commandsFor(tick: number, world: World): Command[] {
    const out: Command[] = [];
    if (this.replay) {
      while (this.i < this.replay.length && this.replay[this.i].tick <= tick) out.push(this.replay[this.i++].cmd);
      return out;
    }
    while (this.i < INTENTS.length && INTENTS[this.i].tick <= tick) {
      const it = INTENTS[this.i++];
      if (it.cmd) out.push(it.cmd);
      if (it.place) {
        const p = resolvePlacement(world, it.place[0], it.place[1], it.place[2]);
        if (p) out.push({ t: 'place', b: it.place[0], x: p[0], y: p[1] });
      }
    }
    return out;
  }
}

/** Fixed camera tour: (tile x, tile y, zoom) keyframes, interpolated by frame. */
const CAMERA_KEYS: [number, number, number][] = [
  [32.5, 32.5, 1.0], [40, 20, 1.4], [22, 26, 1.2], [34, 40, 0.8], [32.5, 32.5, 0.6], [32.5, 32.5, 1.6], [32.5, 32.5, 1.0],
];
export function cameraAt(frame: number, total: number): [number, number, number] {
  const t = (frame / Math.max(1, total)) * (CAMERA_KEYS.length - 1);
  const i = Math.min(CAMERA_KEYS.length - 2, Math.floor(t));
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  const a = CAMERA_KEYS[i];
  const b = CAMERA_KEYS[i + 1];
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
}

export interface BenchResult {
  config: BenchConfig;
  device: { userAgent: string; renderer: string; dpr: number; viewport: [number, number]; floatRT: boolean; halfFloatRT: boolean };
  solverActual: string;
  summary: Record<string, ReturnType<typeof summarize>>;
  qualityChanges: { t: number; level: number; reason: string }[];
  finalState: { day: number; alive: number; tick: number };
  samples: FrameSample[];
}

export function summarizeSamples(samples: FrameSample[]): BenchResult['summary'] {
  // Skip the first 60 frames (shader compilation, warm-up).
  const s = samples.slice(Math.min(60, Math.floor(samples.length / 4)));
  const pick = (k: keyof FrameSample) => s.map((x) => x[k] as number);
  return {
    frameMs: summarize(pick('frameMs')),
    workMs: summarize(pick('workMs')),
    heatMs: summarize(pick('heatMs')),
    gpuMs: summarize(pick('gpuMs').filter((v) => v > 0)),
    readbackBlockMs: summarize(pick('readbackBlockMs')),
    readbackLatencyFrames: summarize(pick('readbackLatencyFrames')),
    readbackLatencyMs: summarize(pick('readbackLatencyMs')),
  };
}

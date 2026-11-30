import type { Command, RecordedCommand } from '../game/commands';
import type { BuildingType } from '../game/config';
import type { Game } from '../game/game';
import { BAL, mobCount, waveKind } from '../game/balance';
import { DIRECTOR } from '../game/waves';
import { maxHp, type World } from '../game/world';
import type { SolverKind, ReadbackMode } from '../sim/solver';
import type { SolverScheme } from '../sim/heatModel';
import { summarize, type FrameSample } from './telemetry';

/**
 * Which benchmark. 'settlement' is the research benchmark: the furnace town with its scripted build order
 * (it never changes, so its results stay comparable). 'siege' is the campaign's worst case for the frame
 * budget: every kind of defence built and levelled round the furnace, and the director's biggest waves
 * (BAL.N_MAX bodies each, the performance budget) coming one straight after another (the user asked, 2026-11-29).
 */
export type BenchScene = 'settlement' | 'siege';

export interface BenchConfig {
  scene: BenchScene;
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
  scene: 'settlement', seed: 1234, frames: 1800, ticksPerFrame: 1, solver: 'gpu', readback: 'async', scheme: 'explicit', quality: 2,
};

export function parseBenchParams(p: URLSearchParams): BenchConfig | null {
  if (!p.has('bench')) return null;
  const num = (k: string, d: number) => (p.has(k) ? Number(p.get(k)) : d);
  return {
    // ?bench=siege or ?bench&scene=siege; anything else is the settlement benchmark.
    scene: p.get('bench') === 'siege' || p.get('scene') === 'siege' ? 'siege' : 'settlement',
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

/**
 * Resolve intents into concrete commands against the world (placements are applied as they are resolved).
 * In the siege it drives the waves instead (see siegeCommands).
 */
export class BenchScript {
  private i = 0;
  private siege: SiegeState = { since: -1, post: null };
  constructor(private replay?: RecordedCommand[], private scene: BenchScene = 'settlement') {}
  commandsFor(tick: number, world: World, game?: Game): Command[] {
    if (this.scene === 'siege') return game ? siegeCommands(game, this.siege) : [];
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

// ---- the siege -------------------------------------------------------------------------------

/** The first wave the director sends at full size, BAL.N_MAX bodies (wave 81 today): the siege's waves are it and those after it. */
export function firstMaxWave(): number {
  let w = 1;
  while (mobCount(w) < BAL.N_MAX) w++;
  return w;
}

/** The wave the siege starts at: the first boss wave at full size (wave 90 today: 300 bodies, a boss and its escort). */
export function siegeWave(): number {
  let w = firstMaxWave();
  while (waveKind(w) !== 'boss') w++;
  return w;
}

/**
 * The fortified camp of the siege, round the furnace's middle tile: a square palisade with a gate in the
 * middle of each side, Watchtowers in a ring inside it, Fire Barrels right behind the wall either side of each
 * gate. These are every defence the campaign has (config.ts DEFENCE_TYPES and the Fire Barrel; the pack's other
 * defences have no sprites). The towers, palisades and gates are levelled so that the walls hold the biggest
 * waves for minutes while the towers fight them: the load stays near its peak for the whole run.
 */
export const SIEGE = {
  /** Half the side of the palisade square, in tiles from the furnace's middle. */
  ring: 9,
  /** Watchtowers: corners and mid-sides of a square this far from the middle. */
  towerRing: 6,
  /** Levels (the defences' law: +10% a level; palisades and gates are stone from level 6). See tests/siege.test.ts for what they hold. */
  towerLevel: 55,
  wallLevel: 80,
  /**
   * The run measures the load, not who wins, so the fight has to last to its last frame: the hearth cannot fall,
   * the hero (alone in the campaign) is armoured past any bite (each level divides a bite by 1.1) and stands at
   * his post by the furnace, warm and fed (siegeCommands: a bear's club would otherwise knock him out of the camp
   * and half the swarm after him, and the crusted mutants freeze the ground round the furnace), the stores stay full, and the seventh dawn does not end it (Game.endless).
   * Walls, gates, towers and barrels can still be broken.
   */
  furnaceHp: 1e12,
  armour: 200,
  coal: 5000,
  furnaceLevel: 3,
  /**
   * Once all of a wave has appeared, this many or fewer still about when the rest are dead (a brute gnawing at
   * something out of every tower's reach) are sent off, so they do not hold the next wave back for DIRECTOR.timeout.
   */
  stragglers: 15,
} as const;

export interface SiegeLayout { wave: number; towers: number; walls: number; gates: number; barrels: number; gaps: number }

/** Build the siege's camp in a fresh campaign game and set its first wave on its way. Deterministic: placements only. */
export function stageSiege(g: Game): SiegeLayout {
  const w = g.world;
  const f = w.furnace();
  if (!f) throw new Error('the siege needs the campaign furnace');
  const cx = f.x + Math.floor(f.w / 2);
  const cy = f.y + Math.floor(f.h / 2);
  const R = SIEGE.ring;
  const out: SiegeLayout = { wave: siegeWave(), towers: 0, walls: 0, gates: 0, barrels: 0, gaps: 0 };
  const put = (type: BuildingType, x: number, y: number, level: number): boolean => {
    if (!w.canPlace(type, x, y).ok) return false;
    const b = w.place(type, x, y);
    b.level = level;
    b.hp = maxHp(b);
    return true;
  };
  // A gate in the middle of each side (2 tiles: cx..cx+1, or cy..cy+1), then the palisade on every other tile of the square.
  for (const [type, x, y] of [['gate', cx, cy - R], ['gate', cx, cy + R], ['gatev', cx - R, cy], ['gatev', cx + R, cy]] as [BuildingType, number, number][]) {
    if (put(type, x, y, SIEGE.wallLevel)) out.gates++;
  }
  for (let y = cy - R; y <= cy + R; y++)
    for (let x = cx - R; x <= cx + R; x++) {
      if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== R || w.occAt(x, y)) continue;
      while (w.treeAt(x, y)) w.chopTree(x, y, 1); // a tree on the line is felled first (it never grows back under a wall)
      if (put('wall', x, y, SIEGE.wallLevel)) out.walls++;
      else out.gaps++; // rock or ice in the way: left open, as a player would have to
    }
  // The towers (2x2, so set by their top corner), each on the nearest free ground to its spot.
  const T = SIEGE.towerRing;
  for (const [dx, dy] of [[-T, -T], [0, -T], [T, -T], [T, 0], [T, T], [0, T], [-T, T], [-T, 0]]) {
    const p = resolvePlacement(w, 'watchtower', cx + dx - 1, cy + dy - 1);
    if (p && put('watchtower', p[0], p[1], SIEGE.towerLevel)) out.towers++;
  }
  // The Fire Barrels one tile inside the palisade, either side of each gate: in reach (RAID.brazier.range) of the
  // mutants gnawing at the wall and of whatever comes through the gate.
  const B = R - 1;
  for (const [x, y] of [[cx - 2, cy - B], [cx + 3, cy - B], [cx - 2, cy + B], [cx + 3, cy + B], [cx - B, cy - 2], [cx - B, cy + 3], [cx + B, cy - 2], [cx + B, cy + 3]]) {
    const p = resolvePlacement(w, 'heater', x, y);
    if (p && put('heater', p[0], p[1], 1)) out.barrels++;
  }
  g.resources.coal = SIEGE.coal;
  g.resources.wood = g.capacity('wood');
  g.resources.food = g.capacity('food');
  g.furnaceLevel = SIEGE.furnaceLevel;
  f.hp = SIEGE.furnaceHp; // above its maxHp, so no health bar is drawn over it
  g.armour = SIEGE.armour;
  g.endless = true;
  g.raid.next = out.wave - 1;
  g.raid.at = g.time;
  return out;
}

/** Seconds from a wave's start by which every body of it has appeared (planWave's spread is at most spreadMax). */
const SPAWNED_BY = DIRECTOR.spreadMax + 2;

/** What the siege script keeps between ticks: when the current wave began (game seconds), and the hero's post. */
export interface SiegeState { since: number; post: [number, number] | null }

/**
 * What the siege script does each tick, so that nothing waits for a player and nothing ends the run early: the
 * next wave comes as soon as the last is over (no quiet spell), a wave's last few stragglers are sent off once all
 * of it has appeared (SIEGE.stragglers), a boss's relic offer is taken at once (its first choice), the stores are
 * kept full, and the hero stands at his post by the furnace. Deterministic: game state only.
 */
export function siegeCommands(g: Game, state: SiegeState): Command[] {
  if (g.status !== 'playing') return [];
  if (!g.raid.active) {
    state.since = -1;
    if (isFinite(g.raid.at) && g.raid.at > g.time) g.raid.at = g.time;
  } else {
    if (state.since < 0) state.since = g.secs;
    if (g.secs - state.since > SPAWNED_BY && g.raiders <= SIEGE.stragglers) g.animals = g.animals.filter((a) => !a.raid);
  }
  g.resources.food = g.capacity('food');
  g.resources.wood = g.capacity('wood');
  g.resources.coal = SIEGE.coal;
  const h = g.hero;
  if (h) {
    state.post ??= [h.x, h.y];
    h.x = state.post[0];
    h.y = state.post[1];
    h.wx = NaN;
    h.wy = NaN;
    // And kept well: hundreds of crusted mutants round the furnace chill the heat field far below freezing
    // (Game.updateChill), which would freeze him at his post after a few minutes (measured with the heat solver).
    h.health = 100;
    h.cold = 0;
    h.sick = false;
    h.hunger = 0;
  }
  if (g.relicOffer?.length) return [{ t: 'relic', id: g.relicOffer[0].id }];
  return [];
}

/** Fixed camera tour: (tile x, tile y, zoom) keyframes, interpolated by frame. */
const CAMERA_KEYS: [number, number, number][] = [
  [32.5, 32.5, 1.0], [40, 20, 1.4], [22, 26, 1.2], [34, 40, 0.8], [32.5, 32.5, 0.6], [32.5, 32.5, 1.6], [32.5, 32.5, 1.0],
];
/** The siege's tour: the whole ring, then along each wall in turn, then the whole ring again from further out. */
const SIEGE_CAMERA: [number, number, number][] = [
  [32.5, 32.5, 0.75], [42, 32.5, 1.2], [32.5, 42, 1.2], [23, 32.5, 1.2], [32.5, 23, 1.2], [32.5, 32.5, 0.6], [32.5, 32.5, 0.9],
];
export function cameraAt(frame: number, total: number, scene: BenchScene = 'settlement'): [number, number, number] {
  const keys = scene === 'siege' ? SIEGE_CAMERA : CAMERA_KEYS;
  const t = (frame / Math.max(1, total)) * (keys.length - 1);
  const i = Math.min(keys.length - 2, Math.floor(t));
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  const a = keys[i];
  const b = keys[i + 1];
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
}

export interface BenchResult {
  config: BenchConfig;
  device: { userAgent: string; renderer: string; dpr: number; viewport: [number, number]; floatRT: boolean; halfFloatRT: boolean };
  solverActual: string;
  summary: Record<string, ReturnType<typeof summarize>>;
  qualityChanges: { t: number; level: number; reason: string }[];
  /** The siege adds its waves: the last one sent, how many were beaten, and the camp it was fought from. */
  finalState: { day: number; alive: number; tick: number; wave?: number; wavesBeaten?: number; layout?: SiegeLayout };
  samples: FrameSample[];
}

export function summarizeSamples(samples: FrameSample[], scene: BenchScene = 'settlement'): BenchResult['summary'] {
  // Skip the first 60 frames (shader compilation, warm-up).
  const s = samples.slice(Math.min(60, Math.floor(samples.length / 4)));
  const pick = (k: keyof FrameSample) => s.map((x) => x[k] as number);
  // The siege's load as well (the settlement's summary keeps its own rows, as before).
  const load: BenchResult['summary'] = scene === 'siege' ? { mobs: summarize(pick('mobs')), sprites: summarize(pick('sprites')) } : {};
  return {
    frameMs: summarize(pick('frameMs')),
    workMs: summarize(pick('workMs')),
    heatMs: summarize(pick('heatMs')),
    gpuMs: summarize(pick('gpuMs').filter((v) => v > 0)),
    readbackBlockMs: summarize(pick('readbackBlockMs')),
    readbackLatencyFrames: summarize(pick('readbackLatencyFrames')),
    readbackLatencyMs: summarize(pick('readbackLatencyMs')),
    ...load,
  };
}

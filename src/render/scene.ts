import { Camera, isoX, isoY } from '../engine/camera';
import { hash2 } from '../engine/rng';
import { SpriteBatch, rgba, WHITE, type SpriteFrame } from '../engine/spriteBatch';
import { ANIMALS, BUILDINGS, CAMPAIGN, FURNACE_LEVELS, HERO, TICK_DT, Terrain, type BuildingType, type ResourceKey } from '../game/config';
import type { Animal, Game, GameFx, Survivor } from '../game/game';
import { MOBS, TRAIT } from '../game/mobs';
import { DIRECTOR } from '../game/waves';
import { CAMP_DECOR, CHUNK, FURNACE_X, FURNACE_Y, maxHp, propId, tileKey, type Building, type Chunk, type World } from '../game/world';
import { bodyBox, bodyOf, ruinBox } from '../game/bodies';
import { doorTiles, footprint, local, mirrorDir, mirrorPx } from '../game/orient';
import type { Atlas, AtlasLight } from './atlas';

interface Item {
  depth: number;
  /** 0 = sprite, 1 = rotated / scaled sprite, 2 = x-cropped sprite, 3 = thick line. */
  kind: 0 | 1 | 2 | 3;
  frame: SpriteFrame;
  x: number;
  y: number;
  scale: number;
  color: number;
  emissive: number;
  flip: boolean;
  angle: number;
  sx: number;
  sy: number;
  t0: number;
  t1: number;
  x2: number;
  y2: number;
  th: number;
  /** Part of a building that can hide the hero (see heroThroughWalls). */
  occ: boolean;
}

interface Smoke { x: number; y: number; z: number; age: number; life: number; size: number; a: number }

type PartKind = 'chip' | 'bark' | 'snow' | 'spark' | 'coal' | 'dust' | 'ember' | 'drop';
/** spriteBatch's toxic-fire mode, fully lit: the furnace's flames are green (the user, 2026-11-30). */
const GREEN_FIRE = 5;
/** The colour that marks the furnace's embers as green ones (drawn lime, cooling to deep green). */
const GREEN_EMBER: [number, number, number] = [0.6, 1, 0.4];
const rgbaGreenGlow = (a: number): number => rgba(0.45, 1, 0.2, a);
const rgbaWarmGlow = (a: number): number => rgba(1, 0.55, 0.18, a);
interface Particle {
  kind: PartKind;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rot: number; vr: number;
  size: number;
  age: number; life: number;
  color: [number, number, number];
  resting: boolean;
}

/** A static sprite of the world (tree, rock, stump, decoration) or a flat ground decal. */
/** `clutter`: low lumps lying on open ground (a coal seam's coal) that people walk over: never drawn over a walker's legs. */
interface StaticEntry { depth: number; frame: string; tx: number; ty: number; tile: number; tree: boolean; decal: boolean; flip: boolean; clutter: boolean }

interface FallingTree { variant: number; x: number; y: number; dir: number; t0: number; landed: boolean }
/** A felled trunk left lying in the snow for a while. */
interface Log { x: number; y: number; frame: string; t0: number }
/**
 * A killed animal pops (the user, 2026-11-29): a white flash at the blow, then it swells, wobbling and glowing
 * green from inside, and bursts (`landed`) into a splash of green drops that leave their marks on the snow.
 */
interface Dying { x: number; y: number; dir: number; flip: boolean; t0: number; landed: boolean; frame: string; scale: number }
/** A mark on the snow: where a drop of the splash landed (wider the faster it came), or the puddle where the body burst. */
interface Stain { x: number; y: number; t0: number; size: number; stretch: number; color: [number, number, number]; puddle: boolean; lobes?: Lobe[] }
/**
 * One piece of a puddle (fx_sludge, the glossy pool): its offset from the puddle's middle in screen pixels at
 * scale 1, its scale, stretch, mirror, and how long after the burst it spreads. Rolled afresh for every puddle
 * (the user, 2026-11-29: "make that this splash is different every time").
 */
interface Lobe { ox: number; oy: number; k: number; sx: number; sy: number; flip: boolean; delay: number }
/** The waves' own effects: a brute's drum in flight (seconds), the pool it leaves, the ice cracking before a worm, the glow on the horizon before an attack. */
const DRUM_FLIGHT = 0.7;
const SLUDGE_LIFE = TRAIT.lob.poolSeconds;
const CRACK_LIFE = TRAIT.burrow.warn;
const GLOW_LIFE = DIRECTOR.glow;
/**
 * A puddle's shape, never the same twice: 2-4 smaller lobes round the edge of the main pool (drawn first, so the
 * pool's gloss sits on top), the pool itself stretched and mirrored at random, then 3-7 droplets thrown out past its
 * rim, landing a moment later. Offsets are in screen pixels at scale 1 (the pool is 130 px wide there), half as
 * deep as wide, as everything lying on the snow.
 */
function puddleLobes(r: () => number): Lobe[] {
  const out: Lobe[] = [];
  for (let i = 0, n = 2 + Math.floor(r() * 3); i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = 30 + r() * 24;
    out.push({ ox: Math.cos(a) * d, oy: Math.sin(a) * d * 0.5, k: 0.35 + r() * 0.3, sx: 0.8 + r() * 0.5, sy: 0.75 + r() * 0.35, flip: r() < 0.5, delay: 0.03 + r() * 0.08 });
  }
  out.push({ ox: (r() - 0.5) * 10, oy: (r() - 0.5) * 5, k: 1, sx: 0.8 + r() * 0.45, sy: 0.75 + r() * 0.35, flip: r() < 0.5, delay: 0 });
  for (let i = 0, n = 3 + Math.floor(r() * 5); i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = 60 + r() * 45;
    out.push({ ox: Math.cos(a) * d, oy: Math.sin(a) * d * 0.5, k: 0.08 + r() * 0.12, sx: 0.8 + r() * 0.5, sy: 0.8 + r() * 0.3, flip: r() < 0.5, delay: 0.08 + r() * 0.25 });
  }
  // And the whole puddle a little bigger or smaller each time.
  const f = 0.85 + r() * 0.35;
  for (const l of out) { l.ox *= f; l.oy *= f; l.k *= f; }
  return out;
}
/** One drop of the spill's green, a little different every time (bright beads, darker gobs). */
const sludgeGreen = (r: () => number): [number, number, number] => {
  const k = r();
  return [0.22 + 0.2 * k, 0.62 + 0.3 * k, 0.08 + 0.1 * k];
};
/** The pop: seconds of white flash at the blow, and from the blow to the burst. */
const POP_FLASH = 0.05;
const POP_AT = 0.17;
/** Seconds the marks stay on the snow (the last STAIN_FADE of them melting away), and how many at most. */
const STAIN_LIFE = 4;
const PUDDLE_LIFE = 4.6;
const STAIN_FADE = 1.6;
const MAX_STAINS = 700;
/** The puff sprite's visible disc is about this many pixels across (tools/pack_assets.py: 96 px, soft edge). */
const PUFF_DISC = 64;
const LOG_LIFE = 24;
/** Torch beside the coal mine's tunnel mouth (tiles from the footprint's back corner). */
const MINE_TORCH: [number, number] = [1.62, 1.14];

export interface Ghost {
  type: BuildingType;
  x: number;
  y: number;
  ok: boolean;
  /** Mirrored across the x=y diagonal (game/orient.ts): footprint h x w, door on the other face. */
  flip?: boolean;
}

/** Pine variants in world order (see world.ts TREE_VARIANTS). */
const TREES = ['', 'tree_pine_large', 'tree_pine_medium', 'tree_pine_heavy_snow', 'tree_pine_light_snow', 'tree_pine_small', 'tree_pine_sapling'];

/** The hero's silhouette, seen through a building that hides him: a dark rim round a clear blue, so it reads on snow and on wood. */
const GHOST = rgba(0.36, 0.64, 1, 0.62);
const GHOST_RIM = rgba(0.06, 0.09, 0.18, 0.7);

/** One-sprite buildings. */
const BUILDING_SPRITE: Partial<Record<BuildingType, string>> = {
  tent: 'building_tent', yurt: 'building_yurt', cabin: 'building_log_cabin', cookhouse: 'building_cookhouse',
  sawmill: 'building_sawmill', storage: 'building_storage', watchtower: 'building_watchtower', meatrack: 'building_meat_rack',
  greenhouse: 'building_greenhouse',
};

/**
 * The redesigned buildings (the user's firerush_buildings_redesign, 2026-12-01; tools/pack_buildings.py): steel and snow,
 * re-lit mirrors `<name>_m` for the ones that turn (game/orient.ts), lights and chimney mouths in atlas extra. Used when
 * the atlas has them, else the pack's old sprite.
 */
const BLD_SPRITE: Partial<Record<BuildingType, string>> = {
  tent: 'bld_tent', yurt: 'bld_yurt', cabin: 'bld_cabin', cookhouse: 'bld_cookhouse', sawmill: 'bld_sawmill', storage: 'bld_storage',
  watchtower: 'bld_watchtower', greenhouse: 'bld_greenhouse',
};

/** Chimney mouths not given in the pack (game pixels from the sprite origin). */
const CABIN_SMOKE: [number, number] = [-1, -46];

type Outfit = 'hero' | 'survivor' | 'lumberjack' | 'hunter' | 'villager';

/** Items carried over the head, bottom to top. */
const CARRY: Record<ResourceKey, string[]> = {
  wood: ['item_wood_bundle', 'item_wood_bundle'],
  food: ['item_meat_slab', 'item_meat_slab', 'item_meat_slab'],
  coal: ['item_coal', 'item_coal'],
  iron: ['item_coal', 'item_iron_ingot'],
  cash: ['item_cash_bundle', 'item_cash_bundle'],
};

/** Decorations around the first camp: world.ts CAMP_DECOR (hidden once something is built on the spot, or smashed). */
/** Ruins scattered through the wilderness (world.ts RUIN_RADIUS lists their collision sizes in this order). */
const RUINS = ['ruin_shack', 'ruin_crates', 'ruin_cart', 'ruin_crates', 'ruin_fence', 'ruin_fence'];

// ---- easing --------------------------------------------------------------------------------
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Snow left on the ground at temperature T: matches the thaw in the ground shader. */
const snowCover = (T: number) => 1 - smoothstep(-2, 16, T);
/**
 * Axe / pick / hammer swing (the `work` sheets): phase 0..1 of one blow, impact at 1.
 * Sheet frames: 0 raised, 1 up, 2 overhead, 3 coming down, 4 hit, 5 recoil.
 */
function workFrame(p: number): number {
  if (p < 0.1) return 4;
  if (p < 0.22) return 5;
  if (p < 0.4) return 0;
  if (p < 0.62) return 1;
  if (p < 0.82) return 2;
  if (p < 0.93) return 3;
  return 4;
}

/** Spear (the `thrust` sheet): stalk with the spear level, draw back, lunge (frame 4), recover. */
function thrustFrame(p: number, time: number): number {
  if (p < 0.04) return 5;
  if (p < 0.2) return Math.floor(time * 3) % 2;
  if (p < 0.55) return 2;
  if (p < 0.75) return 3;
  return 4;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * The spin (every blow with the axe: a tree, coal, a deer, a wolf): one blow is a full circle of the axe, held out level,
 * with the whole body turning under it. Phase 0..1 with the impact at 1, when the blade comes
 * round to the target. `turn` is how far the axe has swung past the target, in radians,
 * clockwise on screen: it carries on a little after the blow, is drawn back while you gather
 * yourself, then whips all the way round, faster and faster. `crouch` (0..1) is the gather,
 * `lift` (0..1) the rise onto the toes in the middle of the spin.
 */
const SPIN_FOLLOW = 0.6;
const SPIN_BACK = 0.18;
function spinPose(p: number): { turn: number; crouch: number; lift: number } {
  if (p < 0.14) { const t = p / 0.14; return { turn: SPIN_FOLLOW * (1 - (1 - t) ** 2), crouch: 0.5 * Math.sin(t * Math.PI), lift: 0 }; }
  if (p < 0.4) { const t = easeInOut((p - 0.14) / 0.26); return { turn: lerp(SPIN_FOLLOW, SPIN_BACK, t), crouch: t, lift: 0 }; }
  const t = (p - 0.4) / 0.6;
  return { turn: lerp(SPIN_BACK, Math.PI * 2, t ** 1.6), crouch: 1 - clamp01(t / 0.22), lift: Math.sin(t * Math.PI) ** 0.7 };
}
/** The fastest the axe turns, in radians per unit of phase (as it lands), to scale the trail by. */
const SPIN_PEAK = ((Math.PI * 2 - SPIN_BACK) * 1.6) / 0.6;
/** The glint of the trail by axe tier (plain, Steel Axe, Battle Axe). */
const SPIN_GLINT: [number, number, number][] = [[1, 0.96, 0.8], [0.8, 0.93, 1], [1, 0.86, 0.42]];
/**
 * The spin's body (char_hero_spin, drawn by tools/pack_hero.py from the pack's own rig): both
 * arms out in front, both fists on the handle. It comes in sixteen headings, 22.5 degrees apart
 * (frame j faces screen angle j * 22.5 degrees, 0 = right, clockwise). The grip, in game px: how
 * far out from the middle of the body the nearer fist is, along the way the body faces on the
 * flattened circle, and how high above the feet (GRIP and GRIP_Z in pack_hero.py, in tiles).
 */
const SPIN_HEADINGS = 16;
const SPIN_GRIP_R = 11.3;
const SPIN_GRIP_Z = 15;

/** Axe drawing scale and blade distance from the grip (game px). */
const AXE_SCALE = 0.8;
const AXE_HEAD = 35;
/** The axe in your hands by tier (plain, Steel Axe, Battle Axe): a tint over the pack's axe sprite, and how much bigger it is. */
const AXE_LOOK: [number, number][] = [[WHITE, 1], [rgba(0.7, 0.86, 1), 1.12], [rgba(1, 0.8, 0.36), 1.26]];
/**
 * How much of a stored resource sits on this stockpile: the store is shared out between all
 * built stockpiles of that kind (in id order), so two pallets do not both show everything.
 */
function stockShare(game: Game, b: Building, res: 'wood' | 'food' | 'cash'): number {
  const piles = [...game.world.buildings.values()].filter((o) => o.type === b.type && o.built).sort((p, q) => p.id - q.id);
  const total = Math.max(0, Math.floor(game.resources[res] + 1e-6));
  const i = piles.findIndex((o) => o.id === b.id);
  if (i < 0) return 0;
  const each = Math.floor(total / piles.length);
  return each + (i < total - each * piles.length ? 1 : 0);
}

/** Seconds a watchtower's arrow takes to reach its target. */
const ARROW_FLIGHT = 0.2;

/**
 * Where the logs (or coal) lie in the furnace's firebox, one layout per furnace level 1..5:
 * [x from the door's middle, y above its sill (game px), mirrored]. Bottom row first.
 */
const FIREBOX_SLOTS: [number, number, boolean][][] = [
  [[0, -3.5, false]],
  [[-4, -3.5, false], [4, -3.5, true]],
  [[-7, -3.5, false], [0, -3, true], [7, -3.5, false]],
  [[-7, -3.5, false], [0, -3, true], [7, -3.5, false], [-1.5, -7, false]],
  [[-7, -3.5, false], [0, -3, true], [7, -3.5, false], [-3.5, -7, true], [3.5, -7, false]],
];

/** Dirs 1..3 face left on screen (SW, W, NW): used to mirror single stills. */
const facesLeft = (dir: number) => dir >= 1 && dir <= 3;

/** Collects every visible sprite, depth-sorts them (painter's algorithm on x + y) and batches them. */
export class SceneRenderer {
  private items: Item[] = [];
  private pool: Item[] = [];
  private staticCache = new WeakMap<Chunk, { version: number; list: StaticEntry[] }>();
  private smoke: Smoke[] = [];
  private smokeTimer = 0;
  private parts: Particle[] = [];
  private wobble = new Map<number, { t0: number; dir: number }>();
  private falling: FallingTree[] = [];
  private logs: Log[] = [];
  private dying: Dying[] = [];
  private stains: Stain[] = [];
  /** Watchtower arrows in flight: from the tower top (x0, y0) to the animal (x1, y1). Crossbow bolts start lower (h0: your shoulder). */
  private arrows: { x0: number; y0: number; x1: number; y1: number; t0: number; h0?: number }[] = [];
  /** The waves' effects: the green glow on the horizon (a centre and the way out from the furnace), drums in flight, the pools they leave, and cracking ice. */
  private glows: { x: number; y: number; ux: number; uy: number; t0: number }[] = [];
  private drums: { x0: number; y0: number; x1: number; y1: number; t0: number }[] = [];
  private sludge: { x: number; y: number; t0: number }[] = [];
  private cracks: { x: number; y: number; t0: number }[] = [];
  /** Last spear strike on a predator (red flash). */
  private strike = { x: 0, y: 0, t: -1 };
  /** Fuel the furnace has burnt while on screen (wood or coal), the game day it was last added at, and per firebox slot the log's number and when it was tossed in. */
  private fuelBurnt = 0;
  private fuelDay = -1;
  private fuelGen: number[] = [];
  private fuelDrop: number[] = [];
  private shake = 0;
  private hitstopUntil = 0;
  private impactAt = -1;
  private lastTime = 0;
  /** Called when a felled tree or a killed animal hits the ground (for the thud sound). */
  /** A dying animal's body hits the snow: its sprite and draw scale, so the sound can be as heavy as the body. */
  onLand: (frame: string, scale: number) => void = () => {};
  /** A felled tree hits the ground. */
  onTreeLand: () => void = () => {};
  /** Called on every footstep: `cover` = snow on the ground 0..1, `deep` = loose snow, `packed` = trodden path. */
  onStep: (s: Survivor, cover: number, deep: number, packed: number) => void = () => {};
  drawn = 0;

  constructor(private gl: WebGL2RenderingContext, private batch: SpriteBatch, private atlas: Atlas) {}

  private f(name: string, i?: number): SpriteFrame { return this.atlas.frame(name, i); }

  /** The hero's items this frame, for his silhouette where a building hides him (heroThroughWalls). */
  private heroGhost: Item[] | null = null;

  /**
   * Sort the hero against the buildings round him by their solid bodies (bodies.ts) rather than
   * their footprints: in front of a wall he is drawn over it, behind it under it. His items are
   * kept for the silhouette drawn after the world, where buildings cover him.
   */
  private placeHero(game: Game, x: number, y: number, from: number): void {
    const items = this.items.slice(from);
    if (!items.length) return;
    let lo = -Infinity;
    let hi = Infinity;
    // Only what can overlap him on screen counts: across the screen (x - y) his sprite and what he carries
    // reach about a tile either side. Without this a wreck off to one side that sorts at the same depth as
    // the one he stands behind (the camp fence and the lab ruin, both 9 tiles from the furnace) put him in
    // front of the lab's back walls (the user, 2026-11-30: "fix the colliders on this building").
    const across = x - y;
    const apart = (x0: number, y0: number, x1: number, y1: number) => across + 1 < x0 - y1 || across - 1 > x1 - y0;
    for (const b of game.world.buildings.values()) {
      const body = bodyOf(b);
      if (!body || x < b.x - 2 || y < b.y - 2 || x > b.x + b.w + 2 || y > b.y + b.h + 2) continue;
      const [x0, y0, x1, y1] = bodyBox(b.type, b.x, b.y, !!b.flip)!;
      if (apart(x0, y0, x1, y1)) continue;
      const depth = b.x + b.y + (b.w + b.h) / 2; // as pushBuilding sorts it
      if (x >= x1 || y >= y1) { lo = Math.max(lo, depth + 0.02); continue; } // past a front wall
      const behind = x <= x0 || y <= y0;
      if (behind) hi = Math.min(hi, depth - 0.02);
    }
    // The ruins of the old camp the same way, by their measured bodies (bodies.ts RUIN_BODIES). Each is
    // drawn at the depth of the spot it stands on, its back corner (camp: dx + dy; wilderness: x + y + 1).
    for (const [kind, ax, ay] of game.ruinsNear(x, y)) {
      const box = ruinBox(kind, ax, ay);
      if (!box) continue;
      const [x0, y0, x1, y1] = box;
      if (apart(x0, y0, x1, y1)) continue;
      if (x >= x1 || y >= y1) { lo = Math.max(lo, ax + ay + 0.02); continue; } // past a front wall
      if (x <= x0 || y <= y0) hi = Math.min(hi, ax + ay - 0.02);
    }
    // When both hold (round a corner), being in front of one wall wins.
    const shift = Math.max(lo, Math.min(hi, x + y)) - (x + y);
    if (shift) for (const it of items) it.depth += shift;
    this.heroGhost = items;
  }

  /** An item's rectangle on screen (iso px): exact for plain and cropped sprites, a safe square round a turned one. */
  private bounds(it: Item): [number, number, number, number] {
    const f = it.frame;
    if (it.kind === 3) return [Math.min(it.x, it.x2) - it.th, Math.min(it.y, it.y2) - it.th, Math.max(it.x, it.x2) + it.th, Math.max(it.y, it.y2) + it.th];
    if (it.kind === 1) {
      const r = Math.hypot(f.w, f.h) * Math.max(Math.abs(it.sx), Math.abs(it.sy));
      return [it.x - r, it.y - r, it.x + r, it.y + r];
    }
    const s = it.kind === 2 ? 1 : it.scale;
    const x0 = it.x - f.ax * s;
    const y0 = it.y - f.ay * s;
    return [x0, y0, x0 + f.w * s, y0 + f.h * s];
  }

  /** As bounds, but exact for a turned sprite too (its four corners, as SpriteBatch.drawRotated places them). */
  private tightBounds(it: Item): [number, number, number, number] {
    if (it.kind !== 1) return this.bounds(it);
    const f = it.frame;
    const c = Math.cos(it.angle);
    const s = Math.sin(it.angle);
    const mx = it.flip ? -it.sx : it.sx;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [lx, ly] of [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]]) {
      const rx = (lx - f.ax) * mx;
      const ry = (ly - f.ay) * it.sy;
      const px = it.x + rx * c - ry * s;
      const py = it.y + rx * s + ry * c;
      x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
    }
    return [x0, y0, x1, y1];
  }

  /**
   * The coal lumps on a seam are walked over (the user, 2026-11-30: "make sure the character also walks normally on
   * coal"): a lump that sorts in front of a walker (the hero, a villager, an animal or mob, the trader, a body popping)
   * and whose sprite overlaps theirs goes just behind them, so it is never drawn over their legs. `walkers` holds
   * each one's items as (from, to) in this.items; their real rectangles and depths are used, after placeHero's
   * shift, so it fits a hare and a mammoth alike and leaves lumps that touch nobody where they were.
   */
  private walkOverCoal(clutter: Item[], walkers: number[]): void {
    if (!clutter.length || !walkers.length) return;
    const boxes: number[] = [];
    for (let k = 0; k < walkers.length; k += 2) {
      let d = Infinity, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = walkers[k]; i < walkers[k + 1]; i++) {
        const it = this.items[i];
        if (it.kind === 3) continue; // a bar or a line over them, not their body
        const [a, b, c, e] = this.tightBounds(it);
        d = Math.min(d, it.depth);
        x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, e);
      }
      if (d < Infinity) boxes.push(d, x0, y0, x1, y1);
    }
    for (const it of clutter) {
      const [a, b, c, e] = this.bounds(it);
      for (let k = 0; k < boxes.length; k += 5) {
        if (it.depth > boxes[k] && a < boxes[k + 3] && c > boxes[k + 1] && b < boxes[k + 4] && e > boxes[k + 2]) it.depth = boxes[k] - 0.002;
      }
    }
  }

  private drawItem(it: Item, dx: number, dy: number, color: number, emissive: number): void {
    if (it.kind === 0) this.batch.draw(it.frame, it.x + dx, it.y + dy, it.scale, color, emissive, it.flip);
    else if (it.kind === 1) this.batch.drawRotated(it.frame, it.x + dx, it.y + dy, it.angle, it.sx, it.sy, color, emissive, it.flip);
    else if (it.kind === 2) this.batch.drawCropped(it.frame, it.x + dx, it.y + dy, it.t0, it.t1, 1, color, emissive);
  }

  private stencil: boolean | null = null;

  /**
   * The hero seen through what hides him. The building sprites drawn in front of him are drawn
   * again into the stencil buffer only (their solid pixels), and his silhouette is drawn where
   * they marked. So it shows exactly where a wall or a roof covers him, and not at all when
   * nothing does: beside the furnace's tower, in the empty air above its base, he is himself.
   * Until 2026-11-27 a box as wide as the base and as tall as the tower stood in for the
   * building, and he turned into a silhouette all over wherever that box was.
   */
  private heroThroughWalls(hero: Item[]): void {
    const gl = this.gl;
    this.stencil ??= !!gl.getContextAttributes()?.stencil;
    if (!this.stencil) return;
    let depth = -Infinity;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const it of hero) {
      depth = Math.max(depth, it.depth);
      const [a, b, c, d] = this.bounds(it);
      x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);
    }
    const front = this.items.filter((it) => {
      if (!it.occ || it.depth <= depth) return false;
      const [a, b, c, d] = this.bounds(it);
      return a < x1 && c > x0 && b < y1 && d > y0;
    });
    if (!front.length) return;
    this.batch.flush();
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    // Mark the solid pixels of what is in front of him.
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    for (const it of front) this.drawItem(it, 0, 0, it.color, 3);
    this.batch.flush();
    gl.colorMask(true, true, true, true);
    // His silhouette, only there: a dark rim (nudged a pixel and a half each way) round a clear blue.
    gl.stencilFunc(gl.EQUAL, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    for (const [dx, dy, c] of [[-1.5, 0, GHOST_RIM], [1.5, 0, GHOST_RIM], [0, -1.5, GHOST_RIM], [0, 1.5, GHOST_RIM], [0, 0, GHOST]] as const) {
      for (const it of hero) this.drawItem(it, dx, dy, c, 2);
    }
    this.batch.flush();
    gl.disable(gl.STENCIL_TEST);
  }

  private item(depth: number, frame: SpriteFrame, x: number, y: number): Item {
    const it = this.pool.pop() ?? ({} as Item);
    it.depth = depth; it.kind = 0; it.frame = frame; it.x = x; it.y = y; it.scale = 1; it.color = WHITE; it.emissive = 0; it.flip = false; it.occ = false;
    it.angle = 0; it.sx = 1; it.sy = 1; it.t0 = 0; it.t1 = 1;
    this.items.push(it);
    return it;
  }

  private push(depth: number, frame: SpriteFrame, x: number, y: number, scale = 1, color = WHITE, emissive = 0, flip = false): void {
    const it = this.item(depth, frame, x, y);
    it.scale = scale; it.color = color; it.emissive = emissive; it.flip = flip;
  }

  private pushRot(depth: number, frame: SpriteFrame, x: number, y: number, angle: number, sx: number, sy: number, color = WHITE, flip = false, emissive = 0): void {
    const it = this.item(depth, frame, x, y);
    it.kind = 1; it.angle = angle; it.sx = sx; it.sy = sy; it.color = color; it.flip = flip; it.emissive = emissive;
  }

  private pushLine(depth: number, x0: number, y0: number, x1: number, y1: number, th: number, color: number): void {
    const it = this.item(depth, this.atlas.frames.px, x0, y0);
    it.kind = 3; it.x2 = x1; it.y2 = y1; it.th = th; it.color = color; it.emissive = 1;
  }

  private pushCrop(depth: number, frame: SpriteFrame, x: number, y: number, t0: number, t1: number, color = WHITE): void {
    const it = this.item(depth, frame, x, y);
    it.kind = 2; it.t0 = t0; it.t1 = t1; it.color = color;
  }

  /** Sprite placed on a world point (tiles), depth = x + y + bias. */
  private at(name: string | SpriteFrame, x: number, y: number, bias = 0, color = WHITE, emissive = 0, scale = 1, flip = false): void {
    const fr = typeof name === 'string' ? this.f(name) : name;
    this.push(x + y + bias, fr, isoX(x, y), isoY(x, y), scale, color, emissive, flip);
  }

  /** Solid-colour quad from the middle of the white pixel sprite (no bleeding at any mip level). */
  private solidQuad(cx: number, cy: number, w: number, h: number, angle: number, color: number, emissive = 0): void {
    const px = this.atlas.frames.px;
    const u = (px.u0 + px.u1) / 2;
    const v = (px.v0 + px.v1) / 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const hx = w / 2;
    const hy = h / 2;
    const pt = (x: number, y: number): [number, number] => [cx + x * c - y * s, cy + x * s + y * c];
    const a = pt(-hx, -hy), b = pt(hx, -hy), d = pt(hx, hy), e = pt(-hx, hy);
    this.batch.quad4(a[0], a[1], b[0], b[1], d[0], d[1], e[0], e[1], u, v, u, v, color, emissive, px.layer);
  }

  /**
   * Draw a diamond-shaped ground sprite (build plot, drop zone) stretched onto the
   * footprint (x, y, w, h): the image's diamond corners land on the footprint corners.
   */
  private decalRect(name: string, x: number, y: number, w: number, h: number, color = WHITE, emissive = 0): void {
    const f = this.f(name);
    const back: [number, number] = [isoX(x, y), isoY(x, y)];
    const right: [number, number] = [isoX(x + w, y), isoY(x + w, y)];
    const left: [number, number] = [isoX(x, y + h), isoY(x, y + h)];
    const ax = (right[0] - left[0]) / f.w;
    const ay = (right[1] - left[1]) / f.w;
    const bx = (right[0] + left[0] - 2 * back[0]) / f.h;
    const by = (right[1] + left[1] - 2 * back[1]) / f.h;
    const p = (u: number, v: number): [number, number] => [back[0] + (u - f.w / 2) * ax + v * bx, back[1] + (u - f.w / 2) * ay + v * by];
    const a = p(0, 0), b = p(f.w, 0), c = p(f.w, f.h), d = p(0, f.h);
    this.batch.quad4(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1], f.u0, f.v0, f.u1, f.v1, color, emissive, f.layer);
  }

  /** A ground tile sprite (128x64 at 1x, anchored at its top corner) on tile (x, y). */
  private tile(name: string, x: number, y: number, color = WHITE): void {
    this.batch.draw(this.f(name), isoX(x, y), isoY(x, y), 1, color);
  }

  /** A round ground ring centred on (x, y) with radius r tiles. */
  private ring(name: string, x: number, y: number, r: number, color = WHITE, emissive = 0): void {
    const f = this.f(name);
    // A world circle of radius r is an ellipse r·32√2 px wide on each side of its centre.
    this.batch.draw(f, isoX(x, y), isoY(x, y), (r * 2 * 45.25) / f.w, color, emissive);
  }

  // ---- static world (trees, rocks, decoration) ---------------------------------------------------

  /** Trees, rocks, stumps, coal, decorations and ground decals of one chunk; rebuilt only when that chunk changes. */
  private chunkStatics(w: World, c: Chunk): StaticEntry[] {
    const cached = this.staticCache.get(c);
    if (cached && cached.version === c.version) return cached.list;
    const list: StaticEntry[] = [];
    const x0 = c.cx * CHUNK;
    const y0 = c.cy * CHUNK;
    const add = (frame: string, tx: number, ty: number, depth: number, tile: number, tree = false, decal = false, flip = false, clutter = false) =>
      list.push({ frame, tx, ty, depth, tile, tree, decal, flip, clutter });
    const near = (x: number, y: number, t: number) => {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (w.terrainAt(x + dx, y + dy) === t) return true;
      return false;
    };
    for (let ly = 0; ly < CHUNK; ly++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = x0 + lx;
        const y = y0 + ly;
        const i = ly * CHUNK + lx;
        const t = c.terrain[i];
        const key = w.tileKey(x, y);
        const h = hash2(x, y, 7);
        const jx = (hash2(x, y, 8) - 0.5) * 0.3;
        const jy = (hash2(x, y, 9) - 0.5) * 0.3;
        const free = !c.occ[i];
        const r = Math.hypot(x + 0.5 - FURNACE_X - 1.5, y + 0.5 - FURNACE_Y - 1.5);
        if (t === Terrain.Rock) {
          // Boulders: the big ones deep in the mountains, bare stone on the flanks.
          let n = 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (w.terrainAt(x + dx, y + dy) === Terrain.Rock) n++;
          const v = n >= 4 ? (hash2(x, y, 3) > 0.35 ? 'rock_large' : 'rock_bare') : n >= 3 ? 'rock_bare' : 'rock_small';
          add(v, x + 0.5 + jx, y + 0.5 + jy, x + y + 1, key, false, false, h > 0.5);
          if (n >= 4 && h > 0.8) add('snow_pile', x + 0.2, y + 0.8, x + y + 1.05, key);
        } else if (t === Terrain.Coal && free) {
          if (h > 0.72) add('prop_coal_pile', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.6, key, false, false, h > 0.86, true);
          else if (h > 0.3) add('item_coal', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.5, key, false, false, h > 0.5, true);
        }
        if (c.trees[i]) {
          add(TREES[c.trees[i]] ?? TREES[1], x + 0.5, y + 0.5, x + y + 1, key, true, false, hash2(x, y, 4) > 0.5);
          continue;
        }
        if (c.stumps[i]) { add('tree_stump', x + 0.5, y + 0.5, x + y + 1, key, false, false, h > 0.5); continue; }
        if (t !== Terrain.Snow || !free) continue;
        // Wilderness decoration: purely visual, never blocks anyone.
        const forest = c.trees[Math.max(0, i - 1)] || w.treeAt(x, y + 1) || w.treeAt(x + 1, y);
        // Small stones everywhere, and now and then the ruin of an older camp.
        const stones = hash2(x, y, 11);
        const wreck = hash2(x, y, 12);
        if (r > 4 && stones > 0.972) add(stones > 0.987 ? 'rock_pebbles_a' : 'rock_pebbles_b', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.6, key, false, false, h > 0.5);
        if (r > 11 && wreck > 0.9972) { if (w.broken.size && w.broken.has(propId(x + 0.5, y + 0.5))) continue; add(RUINS[Math.floor(hash2(x, y, 13) * RUINS.length)], x + 0.5, y + 0.5, x + y + 1, key, false, false, h > 0.5); continue; }
        if (near(x, y, Terrain.Ice) && h > 0.9) add('ice_crystal', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.8, key, false, false, h > 0.95);
        else if (r > 8 && h > 0.982) add('bush_snowy', x + 0.5 + jx, y + 0.5 + jy, x + y + 1, key, false, false, h > 0.991);
        else if (r > 6 && h > 0.97) add('snow_pile', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.7, key);
        else if (forest && h > 0.955) add(h > 0.962 ? 'log_single_x' : 'log_single_y', x + 0.5, y + 0.5, x + y + 0.8, key);
      }
    for (const [name, dx, dy] of CAMP_DECOR) {
      const tx = Math.floor(dx);
      const ty = Math.floor(dy);
      if (tx < x0 || ty < y0 || tx >= x0 + CHUNK || ty >= y0 + CHUNK) continue;
      if (c.occ[(ty - y0) * CHUNK + (tx - x0)] || w.treeAt(tx, ty) || w.broken.has(propId(dx, dy))) continue;
      add(name, dx, dy, dx + dy, w.tileKey(tx, ty));
    }
    this.staticCache.set(c, { version: c.version, list });
    return list;
  }

  // ---- effects -------------------------------------------------------------------------------

  /** Screen-shake offset in iso pixels for this frame. */
  shakeOffset(time: number): [number, number] {
    return [this.shake * Math.sin(time * 71), this.shake * Math.cos(time * 57) * 0.7];
  }

  private spawn(kind: PartKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, color: [number, number, number]): void {
    if (this.parts.length > 600) return;
    this.parts.push({ kind, x, y, z, vx, vy, vz, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 30, size, age: 0, life, color, resting: false });
  }

  private blood(x: number, y: number, dx: number, dy: number, n: number, sludge = false): void {
    const r = Math.random;
    for (let i = 0; i < n; i++) {
      const sp = 0.8 + r() * 1.6;
      const side = (r() - 0.5) * 1.4;
      // A mutant bleeds the green of the spill.
      this.spawn('chip', x, y, 0.45 + r() * 0.1, (-dx + -dy * side) * sp, (-dy + dx * side) * sp, 1.5 + r() * 2,
        1.6 + r() * 1.8, 2.6 + r() * 0.6, sludge ? [0.35 + r() * 0.15, 0.7 + r() * 0.2, 0.12] : [0.55 + r() * 0.15, 0.05, 0.06]);
    }
  }

  /**
   * The body bursts (the user, 2026-11-29: "they pop, a splash of green drops, a trace of the drops on the snow for
   * a moment"): drops flung out every way from the middle of the body, a puff of green spray, and a puddle where it
   * stood. The bigger the body, the more drops and the further they fly.
   */
  private splash(d: Dying, time: number): void {
    const r = Math.random;
    const fr = this.f(d.frame);
    const size = Math.min(2.6, Math.max(0.5, (fr.w * d.scale) / 100));
    const z = Math.min(3, Math.max(0.25, (fr.ay * d.scale * 0.55) / 32)); // the middle of the body (a raven's is up in the air)
    for (let i = 0, n = Math.round(10 + 14 * size); i < n; i++) {
      const a = r() * Math.PI * 2;
      const sp = (0.9 + r() * 2.4) * (0.75 + 0.3 * size);
      this.spawn('drop', d.x + Math.cos(a) * 0.1 * size, d.y + Math.sin(a) * 0.1 * size, z * (0.7 + r() * 0.5),
        Math.cos(a) * sp, Math.sin(a) * sp, 1.5 + r() * 3.5, (3.2 + r() * 4.6) * (0.8 + 0.3 * size), 3, sludgeGreen(r));
    }
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + r() * 0.6;
      this.spawn('dust', d.x, d.y, z, Math.cos(a) * 1.3 * size, Math.sin(a) * 1.3 * size, 0.2, (0.3 + r() * 0.15) * size, 0.4 + r() * 0.15, [0.55, 0.95, 0.35]);
    }
    this.stain({ x: d.x, y: d.y, t0: time, size, stretch: 1, color: [0.7 + r() * 0.15, 0.9 + r() * 0.1, 0.55 + r() * 0.2], puddle: true, lobes: puddleLobes(r) });
    this.shake = Math.max(this.shake, 1.2 + size);
  }

  private stain(s: Stain): void {
    this.stains.push(s);
    if (this.stains.length > MAX_STAINS) this.stains.shift();
  }

  /** React to a simulation cue (chips flying, trees shaking, falling…). */
  onFx(fx: GameFx, time: number): void {
    const r = Math.random;
    // Direction from the target back towards the worker, in tiles.
    let dx = fx.hx - fx.x;
    let dy = fx.hy - fx.y;
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    const screenDir = Math.sign(isoX(fx.x, fx.y) - isoX(fx.hx, fx.hy)) || 1;
    switch (fx.kind) {
      case 'chop': {
        const tile = tileKey(Math.floor(fx.x), Math.floor(fx.y));
        this.wobble.set(tile, { t0: time, dir: screenDir });
        const cx = fx.x + dx * 0.22;
        const cy = fx.y + dy * 0.22;
        for (let i = 0; i < 16; i++) {
          const sp = 1.4 + r() * 2.2;
          const side = (r() - 0.5) * 1.6;
          const wood = r() < 0.75;
          this.spawn(wood ? 'chip' : 'bark', cx, cy, 0.55 + r() * 0.1,
            (dx + -dy * side) * sp, (dy + dx * side) * sp, 2.4 + r() * 2.4,
            3 + r() * 3.5, 0.9 + r() * 0.7, wood ? [0.93, 0.78 + r() * 0.08, 0.55] : [0.42, 0.27, 0.15]);
        }
        // Snow shaken off the branches.
        for (let i = 0; i < 8; i++) {
          this.spawn('snow', fx.x + (r() - 0.5) * 0.8, fx.y + (r() - 0.5) * 0.8, 1.3 + r() * 1.1,
            (r() - 0.5) * 0.4, (r() - 0.5) * 0.4, -0.2 - r() * 0.5, 0.16 + r() * 0.14, 1.1 + r() * 0.8, [1, 1, 1]);
        }
        this.shake = Math.max(this.shake, 3.4);
        this.hitstopUntil = time + 0.09;
        this.impactAt = time;
        break;
      }
      case 'smash':
      case 'shatter': {
        // A blow on a sign, crate or waste drum (World.BREAKABLE), and the blow that breaks it: chips of its stuff
        // flung back at the hero's side (wood splinters; steel flakes and sparks; the drum's rusty paint and green
        // sludge), more of them when it goes, with a puff of dust and the drum's sludge spilt on the snow.
        const big = fx.kind === 'shatter';
        const mat = fx.variant ?? 0;
        const z = fx.sprite === 'prop_signpost' ? 1.2 : 0.6;
        const cx = fx.x + dx * 0.25;
        const cy = fx.y + dy * 0.25;
        const n = big ? 26 : 10;
        for (let i = 0; i < n; i++) {
          const sp = (big ? 1.6 : 1.2) + r() * (big ? 3 : 2);
          const a = big ? r() * Math.PI * 2 : 0;
          const side = (r() - 0.5) * 1.6;
          const vx = big ? Math.cos(a) * sp : (dx - dy * side) * sp;
          const vy = big ? Math.sin(a) * sp : (dy + dx * side) * sp;
          const color: [number, number, number] = mat === 0 ? (r() < 0.7 ? [0.93, 0.78 + r() * 0.08, 0.55] : [0.42, 0.27, 0.15])
            : mat === 1 ? (r() < 0.6 ? [0.62 + r() * 0.15, 0.66 + r() * 0.15, 0.74 + r() * 0.12] : [0.3, 0.32, 0.38])
            : (r() < 0.55 ? [0.95, 0.76, 0.12] : sludgeGreen(r));
          this.spawn(mat === 0 ? 'chip' : 'coal', cx, cy, z * (0.7 + r() * 0.6), vx, vy, 2 + r() * 2.8, (big ? 3.5 : 2.6) + r() * 3, 0.9 + r() * 0.8, color);
        }
        if (mat > 0) for (let i = 0, m = big ? 10 : 5; i < m; i++) {
          const a = r() * Math.PI * 2;
          const sp = 2 + r() * 3;
          this.spawn('spark', cx, cy, z, Math.cos(a) * sp, Math.sin(a) * sp, 2 + r() * 3, 1.5 + r(), 0.2 + r() * 0.2, [1, 0.8 + r() * 0.15, 0.4]);
        }
        for (let i = 0; i < (big ? 9 : 3); i++) {
          const a = r() * Math.PI * 2;
          this.spawn('dust', fx.x, fx.y, 0.3, Math.cos(a) * (big ? 1.2 : 0.5), Math.sin(a) * (big ? 1.2 : 0.5), 0.3, big ? 0.4 : 0.25, 0.8, mat === 2 ? [0.55, 0.95, 0.35] : [0.82, 0.85, 0.9]);
        }
        if (big && mat === 2) {
          for (let i = 0; i < 14; i++) {
            const a = r() * Math.PI * 2;
            const sp = 0.8 + r() * 2;
            this.spawn('drop', fx.x, fx.y, 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 1.5 + r() * 2.5, 3 + r() * 4, 3, sludgeGreen(r));
          }
          this.stain({ x: fx.x, y: fx.y, t0: time, size: 0.9, stretch: 1, color: [0.7 + r() * 0.15, 0.9 + r() * 0.1, 0.55 + r() * 0.2], puddle: true, lobes: puddleLobes(r) });
        }
        this.shake = Math.max(this.shake, big ? 4.2 : 2.6);
        this.hitstopUntil = time + (big ? 0.11 : 0.07);
        this.impactAt = time;
        break;
      }
      case 'fell': {
        this.wobble.delete(tileKey(Math.floor(fx.x), Math.floor(fx.y)));
        this.falling.push({ variant: fx.variant ?? 1, x: fx.x, y: fx.y, dir: screenDir, t0: time, landed: false });
        for (let i = 0; i < 14; i++) {
          this.spawn('snow', fx.x + (r() - 0.5), fx.y + (r() - 0.5), 1.2 + r() * 1.4,
            (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, -0.1 - r() * 0.4, 0.2 + r() * 0.2, 1.4 + r(), [1, 1, 1]);
        }
        break;
      }
      case 'mine': {
        const cx = fx.x + dx * 0.3;
        const cy = fx.y + dy * 0.3;
        for (let i = 0; i < 9; i++) {
          const a = r() * Math.PI * 2;
          const sp = 2 + r() * 3;
          this.spawn('spark', cx, cy, 0.15, Math.cos(a) * sp, Math.sin(a) * sp, 2 + r() * 3, 1.5 + r(), 0.22 + r() * 0.2, [1, 0.75 + r() * 0.2, 0.3]);
        }
        for (let i = 0; i < 6; i++) {
          this.spawn('coal', cx, cy, 0.15, (dx + (r() - 0.5)) * (1 + r()), (dy + (r() - 0.5)) * (1 + r()), 2 + r() * 2, 3 + r() * 2.5, 1 + r() * 0.6, [0.16, 0.17, 0.2]);
        }
        for (let i = 0; i < 3; i++) this.spawn('dust', cx, cy, 0.2, (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, 0.4, 0.25, 0.9, [0.6, 0.62, 0.68]);
        this.shake = Math.max(this.shake, 1.6);
        this.hitstopUntil = time + 0.05;
        this.impactAt = time;
        break;
      }
      case 'build': {
        for (let i = 0; i < 4; i++) this.spawn('dust', fx.x, fx.y, 0.3, (r() - 0.5) * 0.8, (r() - 0.5) * 0.8, 0.5 + r() * 0.5, 0.18 + r() * 0.1, 0.7, [0.85, 0.8, 0.72]);
        for (let i = 0; i < 3; i++) this.spawn('chip', fx.x, fx.y, 0.4, (dx + (r() - 0.5)) * 1.2, (dy + (r() - 0.5)) * 1.2, 2 + r() * 2, 2 + r() * 1.5, 0.7, [0.88, 0.72, 0.5]);
        this.shake = Math.max(this.shake, 0.9);
        this.impactAt = time;
        break;
      }
      case 'built': {
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          this.spawn('snow', fx.x + Math.cos(a) * 1.1, fx.y + Math.sin(a) * 1.1, 0.2, Math.cos(a) * 1.4, Math.sin(a) * 1.4, 1 + r(), 0.3 + r() * 0.15, 1 + r() * 0.5, [1, 1, 1]);
        }
        this.shake = Math.max(this.shake, 3);
        break;
      }
      case 'hunt': {
        const kind = fx.animal ?? 'deer';
        const scale = fx.scale ?? 1;
        this.dying.push({ x: fx.x, y: fx.y, dir: screenDir, flip: facesLeft(fx.dir ?? 7), t0: time, landed: false, frame: fx.sprite ?? `mutant_${kind}`, scale });
        // The blow lands: a first spurt of drops away from the hunter, before the body bursts (updateEffects). Every
        // animal out there is infected, the deer and hares too, so it is green sludge, not blood.
        for (let i = 0; i < (kind === 'hare' ? 3 : 5); i++) {
          const sp = 1.2 + r() * 1.8;
          const side = (r() - 0.5) * 1.2;
          this.spawn('drop', fx.x, fx.y, 0.5 + r() * 0.15, (-dx + -dy * side) * sp, (-dy + dx * side) * sp, 1.8 + r() * 1.8, 3 + r() * 3, 3, sludgeGreen(r));
        }
        for (let i = 0; i < 6; i++) this.spawn('snow', fx.x, fx.y, 0.3, (r() - 0.5) * 1.5, (r() - 0.5) * 1.5, 1 + r(), 0.2, 0.9, [1, 1, 1]);
        this.shake = Math.max(this.shake, kind === 'hare' ? 1.4 : 2.6 * scale);
        this.hitstopUntil = time + 0.05;
        this.impactAt = time;
        break;
      }
      case 'strike': {
        this.strike = { x: fx.x, y: fx.y, t: time };
        this.blood(fx.x, fx.y, dx, dy, 6, true);
        this.shake = Math.max(this.shake, 2);
        this.hitstopUntil = time + 0.07;
        this.impactAt = time;
        break;
      }
      case 'bite': {
        // fx.x, fx.y is the victim; (hx, hy) the predator.
        this.blood(fx.x, fx.y, dx, dy, 5);
        this.shake = Math.max(this.shake, 2.4 + Math.min(3, ((fx.scale ?? 1) - 0.6) * 2.5));
        break;
      }
      case 'arrow': {
        // A watchtower looses an arrow: it flies, then a small hit on the animal.
        this.arrows.push({ x0: fx.hx, y0: fx.hy, x1: fx.x, y1: fx.y, t0: time });
        this.strike = { x: fx.x, y: fx.y, t: time + ARROW_FLIGHT };
        break;
      }
      case 'bolt': {
        // Your own crossbow: the same flight, flat and from shoulder height.
        this.arrows.push({ x0: fx.hx, y0: fx.hy, x1: fx.x, y1: fx.y, t0: time, h0: 0.9 });
        this.strike = { x: fx.x, y: fx.y, t: time + ARROW_FLIGHT };
        break;
      }
      case 'damage': {
        // Teeth and claws on timber: splinters and dust off the wall.
        for (let i = 0; i < 6; i++) {
          const sp = 1 + r() * 1.6;
          this.spawn(r() < 0.6 ? 'chip' : 'bark', fx.x, fx.y, 0.4 + r() * 0.3, (dx + (r() - 0.5)) * sp, (dy + (r() - 0.5)) * sp, 1.6 + r() * 2,
            2.2 + r() * 2.4, 0.8 + r() * 0.5, r() < 0.6 ? [0.9, 0.75, 0.52] : [0.42, 0.27, 0.15]);
        }
        this.spawn('dust', fx.x, fx.y, 0.4, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5, 0.4, 0.22, 0.7, [0.8, 0.76, 0.7]);
        this.shake = Math.max(this.shake, 1.4 + Math.min(3, ((fx.scale ?? 1) - 0.6) * 2.5));
        break;
      }
      case 'glow': {
        // The horizon glows green on the side the attack will come from (fx.x, fx.y is out on that side of the furnace at hx, hy).
        const l = Math.hypot(fx.x - fx.hx, fx.y - fx.hy) || 1;
        this.glows.push({ x: fx.hx, y: fx.hy, ux: (fx.x - fx.hx) / l, uy: (fx.y - fx.hy) / l, t0: time });
        break;
      }
      case 'howl': this.shake = Math.max(this.shake, 1.2); break;
      case 'drum': {
        // A brute's leaking drum: it tumbles through the air from the brute (hx, hy) to where it lands (x, y), and leaves a cold pool there.
        this.drums.push({ x0: fx.hx, y0: fx.hy, x1: fx.x, y1: fx.y, t0: time });
        this.sludge.push({ x: fx.x, y: fx.y, t0: time + DRUM_FLIGHT });
        break;
      }
      case 'crack': this.cracks.push({ x: fx.x, y: fx.y, t0: time }); break;
      case 'surface': {
        // The worm bursts up through the ice.
        for (let i = 0; i < 16; i++) {
          const a = r() * Math.PI * 2;
          this.spawn('snow', fx.x + Math.cos(a) * 0.4, fx.y + Math.sin(a) * 0.4, 0.1, Math.cos(a) * (1 + r()), Math.sin(a) * (1 + r()), 1.5 + r() * 2, 0.25 + r() * 0.2, 0.9 + r() * 0.5, [0.85, 0.95, 1]);
          this.spawn('chip', fx.x, fx.y, 0.3, Math.cos(a) * (1 + r() * 2), Math.sin(a) * (1 + r() * 2), 2 + r() * 2.5, 2 + r() * 2, 1 + r(), [0.55, 0.8, 0.95]);
        }
        this.shake = Math.max(this.shake, 4);
        break;
      }
      case 'collapse': {
        // A building comes down in a cloud of dust and flying timber.
        for (let i = 0; i < 16; i++) {
          const a = r() * Math.PI * 2;
          this.spawn('dust', fx.x + Math.cos(a) * r() * 0.8, fx.y + Math.sin(a) * r() * 0.8, 0.2 + r() * 0.5, Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0.5 + r() * 0.6, 0.35 + r() * 0.2, 1.2 + r() * 0.6, [0.82, 0.78, 0.72]);
          this.spawn('chip', fx.x, fx.y, 0.5 + r() * 0.5, Math.cos(a) * (1.5 + r() * 2), Math.sin(a) * (1.5 + r() * 2), 2.5 + r() * 2.5, 3 + r() * 3, 1.2 + r() * 0.6, [0.62, 0.42, 0.25]);
        }
        this.shake = Math.max(this.shake, 6);
        break;
      }
      case 'raid': this.shake = Math.max(this.shake, 3); break;
    }
  }

  private updateEffects(dt: number, time: number): void {
    this.shake *= Math.exp(-dt * 13);
    if (this.shake < 0.05) this.shake = 0;
    for (const p of this.parts) {
      p.age += dt;
      if (p.resting) continue;
      if (p.kind === 'ember') {
        // A rising ember: carried up by the heat (slower as it cools), drifting with the wind, wandering.
        p.vz = Math.max(0.15, p.vz - 0.5 * dt);
        p.vx += (this.wind[0] * 0.9 - p.vx) * dt + Math.sin(p.age * 7 + p.rot) * 0.9 * dt;
        p.vy += (this.wind[1] * 0.9 - p.vy) * dt + Math.cos(p.age * 6 + p.rot) * 0.9 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        continue;
      }
      const g = p.kind === 'snow' ? 0.35 : p.kind === 'dust' ? -0.6 : p.kind === 'spark' ? 9 : 13;
      p.vz -= g * dt;
      if (p.kind === 'snow' || p.kind === 'dust') { p.vx *= 1 - dt * 1.5; p.vy *= 1 - dt * 1.5; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.vr * dt;
      if (p.z <= 0) {
        if (p.kind === 'spark' || p.kind === 'snow') { p.age = p.life; continue; }
        if (p.kind === 'drop') {
          // A drop hits the snow and stays there as a mark, wider the faster it came.
          const sp = Math.hypot(p.vx, p.vy);
          this.stain({ x: p.x, y: p.y, t0: time, size: p.size * (1.4 + Math.random() * 0.5), stretch: 1 + Math.min(0.35, sp * 0.1), color: p.color, puddle: false });
          p.age = p.life;
          continue;
        }
        p.z = 0;
        p.vz = -p.vz * 0.32;
        p.vx *= 0.55; p.vy *= 0.55; p.vr *= 0.5;
        if (Math.abs(p.vz) < 0.5) { p.resting = true; p.vz = 0; p.vr = 0; }
      }
    }
    this.parts = this.parts.filter((p) => p.age < p.life);
    for (const t of this.falling) {
      if (!t.landed && time - t.t0 >= 0.8) {
        t.landed = true;
        this.shake = Math.max(this.shake, 6.5);
        // A burst of snow along where the trunk hit the ground.
        const ax = t.dir * Math.SQRT1_2;
        const ay = -t.dir * Math.SQRT1_2;
        for (let i = 0; i < 22; i++) {
          const d = 0.3 + Math.random() * 1.9;
          this.spawn('snow', t.x + ax * d, t.y + ay * d, 0.1, (Math.random() - 0.5) * 1.8, (Math.random() - 0.5) * 1.8, 1 + Math.random() * 1.6, 0.25 + Math.random() * 0.25, 0.9 + Math.random() * 0.8, [1, 1, 1]);
        }
        // What's left: a log lying where the trunk fell.
        this.logs.push({ x: t.x + ax * 0.9, y: t.y + ay * 0.9, frame: t.dir > 0 ? 'log_single_x' : 'log_single_y', t0: time });
        if (this.logs.length > 24) this.logs.shift();
        this.onTreeLand();
      }
    }
    this.falling = this.falling.filter((t) => time - t.t0 < 2.2);
    this.logs = this.logs.filter((l) => time - l.t0 < LOG_LIFE);
    for (const d of this.dying) {
      if (!d.landed && time - d.t0 >= POP_AT) {
        d.landed = true;
        this.splash(d, time);
        this.onLand(d.frame, d.scale);
      }
    }
    this.dying = this.dying.filter((d) => !d.landed);
    this.stains = this.stains.filter((s) => time - s.t0 < (s.puddle ? PUDDLE_LIFE : STAIN_LIFE));
    this.arrows = this.arrows.filter((a) => time - a.t0 < ARROW_FLIGHT);
    this.drums = this.drums.filter((d) => time - d.t0 < DRUM_FLIGHT);
    this.sludge = this.sludge.filter((p) => time - p.t0 < SLUDGE_LIFE);
    this.cracks = this.cracks.filter((c) => time - c.t0 < CRACK_LIFE);
    this.glows = this.glows.filter((g) => time - g.t0 < GLOW_LIFE);
    // The glow on the horizon: a green haze rising out of the forest on the side the attack will come from.
    for (const g of this.glows) {
      const k = Math.min(1, (time - g.t0) / 2) * (1 - Math.max(0, (time - g.t0 - GLOW_LIFE + 2) / 2));
      if (Math.random() > dt * 26 * k) continue;
      const out = 9 + Math.random() * 7;
      const side = (Math.random() - 0.5) * 14;
      this.spawn('dust', g.x + g.ux * out - g.uy * side, g.y + g.uy * out + g.ux * side, 0.2, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, 0.35 + Math.random() * 0.3,
        0.9 + Math.random() * 0.8, 2.2 + Math.random() * 1.5, [0.55, 1, 0.45]);
    }
    for (const [k, v] of this.wobble) if (time - v.t0 > 1) this.wobble.delete(k);
  }

  // ---- villagers -------------------------------------------------------------------------------

  private lastStep = new Map<number, number>();

  /**
   * How deep a villager stands in loose snow (0..1): none on thawed ground (the heat
   * field is above freezing) or on a trodden path.
   */
  /** How much of the ground at (x, y) is coal seam, 0..1: blended between the four nearest tile centres. */
  private coalUnder(w: World, x: number, y: number): number {
    const fx = x - 0.5;
    const fy = y - 0.5;
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const c = (tx: number, ty: number) => (w.terrainAt(tx, ty) === Terrain.Coal ? 1 : 0);
    return (c(i, j) * (1 - u) + c(i + 1, j) * u) * (1 - v) + (c(i, j + 1) * (1 - u) + c(i + 1, j + 1) * u) * v;
  }

  private snowDepth(s: Survivor, trail: number): number {
    return clamp01(1 - trail * 1.4) * snowCover(s.temp);
  }

  /** Who a villager looks like: by what they are doing (the controlled one) or by their job. */
  private outfit(s: Survivor, game: Game, isHero: boolean): Outfit {
    if (isHero) return 'hero'; // always the blue parka, whatever the task
    if (s.task.startsWith('Build')) return 'survivor';
    const job = s.jobId ? game.world.buildings.get(s.jobId)?.type : undefined;
    if (job === 'sawmill') return 'lumberjack';
    if (job === 'cookhouse' || job === 'meatrack') return 'hunter';
    if (job === 'mine') return 'survivor';
    return 'villager';
  }

  private pushSurvivor(game: Game, s: Survivor, x: number, y: number, time: number, isHero: boolean, alpha: number, trail: number): void {
    const A = this.atlas;
    const ix = isoX(x, y);
    // Boots sink into fresh snow, but not into a coal seam: there they tread on the coal (and kick up no snow).
    // Eased across the seam's edge (as the ground blends it), so he doesn't jump 2.5 px stepping onto it.
    const coal = this.coalUnder(game.world, x, y);
    const onCoal = coal > 0.5;
    const deep = (1 - coal) * this.snowDepth(s, trail);
    const iy = isoY(x, y) + deep * 2.5;
    const depth = x + y;
    // Each step: report it (footstep crunch) with how much loose snow is under the boot.
    if (s.state === 'walking') {
      const step = Math.floor(s.walkPhase / 2);
      if (this.lastStep.get(s.id) !== step) {
        this.lastStep.set(s.id, step);
        this.onStep(s, snowCover(s.temp), deep, trail);
        // Running kicks up a little snow behind each stride.
        if (s.running && !onCoal && snowCover(s.temp) > 0.3) {
          for (let i = 0; i < 3; i++) this.spawn('snow', x + (Math.random() - 0.5) * 0.2, y + (Math.random() - 0.5) * 0.2, 0.05,
            (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, 0.8 + Math.random() * 0.8, 0.18 + Math.random() * 0.12, 0.5 + Math.random() * 0.3, [1, 1, 1]);
        }
      }
    }
    const c = Math.min(1, s.cold / 100);
    const tint = s.sick ? rgba(0.72, 0.85, 1.05) : rgba(1 - c * 0.35, 1 - c * 0.15, 1);
    const who = this.outfit(s, game, isHero);
    const working = s.state === 'working' && !s.sick && (isHero || s.task.startsWith('Build'));
    const hold = isHero && time < this.hitstopUntil;
    // Every blow with the axe (a tree, a deer, a wolf) is the spin, a full circle a blow (pushSpin, which
    // also draws the pack, on the turning body). Building and mining coal have their own swings below: a
    // builder's hammer and a pickaxe (the user, 2026-11-28; tools/pack_hero.py tool_sprites).
    const spin = working && isHero && !s.task.startsWith('Build') && s.task !== 'Mining coal';
    // The stack stays on their back while they work, so each new log lands there straight away.
    if (working && !spin && s.woodStack + s.meatStack > 0) this.pushBackpack(s, ix, iy, depth, false);
    if (spin) {
      // One tool for everything: trees, coal, deer, and whatever comes out of the forest for you.
      const cycle = s.task === 'Chopping' || s.task === 'Swinging' || s.task === 'Smashing' ? game.chopSeconds : s.task === 'Mining coal' ? HERO.mineSeconds
        : s.task === 'Fighting' ? game.fightSeconds : s.task === 'Hunting' && game.heroTarget?.kind === 'hare' ? ANIMALS.hare.huntSeconds : HERO.huntSeconds;
      const p = Math.min(0.999, (s.workT + alpha * TICK_DT) / cycle);
      // The circle ends on the target: aim at it exactly, not just along one of the eight facings.
      const t = game.heroTarget;
      const dx = t ? t.x - x : 0;
      const dy = t ? t.y - y : 0;
      const aim = t && Math.hypot(dx, dy) > 0.05 ? Math.atan2((dx + dy) * 0.5, dx - dy) : Math.PI / 2 + (s.dir * Math.PI) / 4;
      this.pushSpin(s, x, y, ix, iy, depth, p, hold, time, tint, game.armed.axe, aim, onCoal);
      return;
    }
    if (working) {
      let p: number;
      if (s.task.startsWith('Build')) p = isHero ? ((s.workT + alpha * TICK_DT) % HERO.buildSwing) / HERO.buildSwing : (time * 1.7 + s.id * 0.37) % 1;
      else {
        const cycle = s.task === 'Chopping' ? game.chopSeconds : s.task === 'Mining coal' ? HERO.mineSeconds
          : s.task === 'Fighting' ? game.fightSeconds : s.task === 'Hunting' && game.heroTarget?.kind === 'hare' ? ANIMALS.hare.huntSeconds : HERO.huntSeconds;
        p = Math.min(0.999, (s.workT + alpha * TICK_DT) / cycle);
      }
      const spear = who === 'hunter' || (who === 'hero' && (s.task === 'Hunting' || s.task === 'Fighting'));
      const tool = who === 'hero' && s.task.startsWith('Build') ? 'char_hero_hammer' : who === 'hero' && s.task === 'Mining coal' ? 'char_hero_pick' : '';
      const sheet = spear ? `char_${who === 'hero' ? 'hero' : 'hunter'}_thrust` : tool || `char_${who === 'villager' ? 'survivor' : who}_work`;
      const fr = hold ? 4 : spear ? thrustFrame(p, time) : workFrame(p);
      // Squash on impact.
      const since = (time - this.impactAt) / 0.14;
      const squash = isHero && since >= 0 && since < 1 ? 1 - since : 0;
      this.pushRot(depth, A.dirFrame(sheet, s.dir, fr), ix, iy, 0, 1 + squash * 0.07, 1 - squash * 0.08, tint);
      return;
    }
    // Small finds (coal, iron) are held up over the head; wood and meat ride in a stack on the back.
    const carrying = !!s.carry && !s.sick && s.woodStack + s.meatStack === 0;
    const backpack = s.woodStack + s.meatStack > 0;
    const walking = s.state === 'walking';
    const base = `char_${who}`;
    let frame: SpriteFrame;
    if (carrying) frame = A.dirFrame(`${base}_carry`, s.dir, walking ? Math.floor(s.walkPhase * 2) : 0);
    else if (walking) frame = A.dirFrame(`${base}_walk`, s.dir, Math.floor(s.walkPhase * 2));
    else frame = A.dirFrame(`${base}_idle`, s.dir, Math.floor(time * (s.sick ? 2 : 5) + s.id * 0.7));
    if (s.running && walking) {
      // Leaning into the run, with a springier bob.
      const lean = s.dir === 0 || s.dir === 4 ? 0 : (facesLeft(s.dir) ? -1 : 1) * 0.12;
      this.pushRot(depth, frame, ix, iy - Math.abs(Math.sin(s.walkPhase * Math.PI)) * 2, lean, 1, 1, tint);
    } else this.push(depth, frame, ix, iy, 1, tint);
    if (carrying) {
      // Hands over the head: stack the load from ~33 px above the feet.
      const bob = walking ? -Math.abs(Math.sin(s.walkPhase * Math.PI)) * 1.2 : 0;
      CARRY[s.carry as ResourceKey].forEach((name, k) => this.push(depth + 0.001 * (k + 1), this.f(name), ix, iy - 33 - k * 4 + bob, 0.85));
    }
    if (backpack) this.pushBackpack(s, ix, iy, depth, walking);
    // Hurt villagers show a small health bar.
    if (s.health < 70 && !isHero) this.hpBar(depth + 0.01, ix, iy - 42, s.health / 100);
  }

  /**
   * The spin: the controlled villager working with the axe (a tree, coal, a deer, a wolf), held out level and
   * swung in a full circle, the way a whirling axe-fighter does it. Everything follows the one
   * angle `psi`, the direction the axe points on screen (0 = right, clockwise), which ends each
   * blow on the target (`aim`):
   *  - the body faces the axe with both arms out and both fists on the handle (char_hero_spin),
   *    and turns with it through sixteen headings, its feet shuffling round, crouching as it
   *    gathers and rising onto its toes in the spin. The axe starts in the nearer fist: on the
   *    half of the turn towards the camera it is drawn over the body and the two mittens again
   *    over the handle, so the hands close round it; on the far half it is behind the body, whose
   *    own mittens cover it;
   *  - the axe lies along a level circle seen from the iso camera: an ellipse twice as wide as
   *    it is tall, so the axe is long out to the sides, short towards and away from the camera,
   *    and passes behind the body on the far half of the turn;
   *  - a ribbon follows the blade (dark edge, bright core, a thinner one inside it), longer the
   *    faster it turns, with fading copies of the axe in it, a shadow of the sweep on the snow,
   *    and loose snow thrown off the ground along the way;
   *  - at the blow everything holds for the hit-stop with the whole ribbon out, then the axe
   *    carries on past the target while the ribbon dies away.
   */
  private pushSpin(s: Survivor, wx: number, wy: number, ix: number, iy: number, depth: number, p: number, hold: boolean, time: number, tint: number, axeTier: number, aim: number, onCoal = false): void {
    const A = this.atlas;
    const tier = Math.min(axeTier, AXE_LOOK.length - 1);
    const [axeTint, axeBig] = AXE_LOOK[tier];
    const pose = hold ? { turn: 0, crouch: 0, lift: 0 } : spinPose(p);
    const psi = aim + pose.turn;
    // How fast it is turning (0..1 of the fastest), from the pose a moment ago.
    const speed = hold || p < 0.4 ? 0 : clamp01((pose.turn - spinPose(p - 0.02).turn) / 0.02 / SPIN_PEAK);

    // ---- the body ----
    const since = (time - this.impactAt) / 0.16;
    const squash = since >= 0 && since < 1 ? 1 - since : 0;
    const sx = 1 + squash * 0.09 + pose.crouch * 0.06 - pose.lift * 0.03;
    const sy = 1 - squash * 0.1 - pose.crouch * 0.09 + pose.lift * 0.04;
    const by = iy - pose.lift * 2.5;
    // Facing the axe with both fists on its handle: the heading nearest to where the axe points.
    const step = (Math.PI * 2) / SPIN_HEADINGS;
    const j = ((Math.round(psi / step) % SPIN_HEADINGS) + SPIN_HEADINGS) % SPIN_HEADINGS;
    const faced = j * step;
    const body = A.dirFrame('char_hero_spin', j, 0);
    // The pack turns with the body (its eight facings start facing the camera, a quarter turn on).
    if (s.woodStack + s.meatStack > 0) this.pushBackpack({ ...s, dir: (Math.round(j / 2) + 6) % 8 }, ix, by, depth, false);
    // Leaning out against the weight of the axe (the pose itself already leans back a little).
    const lean = -Math.cos(psi) * (0.02 + 0.07 * pose.lift);
    this.pushRot(depth, body, ix, by, lean, sx, sy, tint);

    // ---- the circle ----
    const hand = by - SPIN_GRIP_Z * sy; // the middle of the circle, at the height of the fists
    const r0 = SPIN_GRIP_R; // the nearer fist, out from the middle of the body
    // The axe sprite's pivot is a little up its handle. Moved out by nearly all of that, the butt
    // end stops inside the nearer fist and does not show against the sleeve behind it.
    const out = 4.8 * axeBig - 2;
    const r1 = r0 + out + AXE_HEAD * axeBig; // the blade
    const on = (a: number, r: number, y0 = hand): [number, number] => [ix + Math.cos(a) * r, y0 + Math.sin(a) * 0.5 * r];
    const layer = (a: number) => depth + (Math.sin(a) < -0.12 ? -0.0025 : 0.0025); // behind the body on the far half
    const axe = A.frames.tool_axe;
    // The grip is the nearer fist of the body frame, leaning and squashing with it.
    const hx = Math.cos(faced) * SPIN_GRIP_R * sx;
    const hy = (Math.sin(faced) * 0.5 * SPIN_GRIP_R - SPIN_GRIP_Z) * sy;
    const gx = ix + hx * Math.cos(lean) - hy * Math.sin(lean);
    const gy = by + hx * Math.sin(lean) + hy * Math.cos(lean);
    // Held out towards the camera (or straight to the side) the axe is in front of the body, else behind it.
    const front = j <= SPIN_HEADINGS / 2;
    const axeLayer = depth + (front ? 0.0025 : -0.0025);
    const drawAxe = (a: number, color: number, bias: number): void => {
      const ex = Math.cos(a);
      const ey = Math.sin(a) * 0.5;
      // The sprite stands upright with its blade to the right: laid along (ex, ey) the blade leads the turn.
      this.pushRot(axeLayer + bias, axe, gx + ex * out, gy + ey * out, Math.atan2(ey, ex) + Math.PI / 2, AXE_SCALE * axeBig, AXE_SCALE * axeBig * Math.hypot(ex, ey), color);
    };

    // The ribbon: as long as the turn is fast; all of it at the blow, dying away after it.
    const after = !hold && p < 0.14 ? 1 - p / 0.14 : 0;
    const fade = hold ? 1 : p < 0.14 ? after : 1;
    const span = hold ? 2.5 : p < 0.14 ? 2.5 * after : Math.min(2.7 * speed, Math.max(0, pose.turn - SPIN_BACK));
    if (span > 0.06) {
      const [gr, gg, gb] = SPIN_GLINT[tier];
      // Many short pieces: a wide line is a straight quad, and coarse ones leave a saw edge on the curve.
      const n = Math.max(10, Math.round(span * 30));
      let prev = on(psi - span, r1);
      let prevIn = on(psi - span * 0.8, r1 * 0.72);
      let prevShade = on(psi - span, r1, iy);
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const a = psi - span * (1 - t);
        const d = layer(a);
        const cur = on(a, r1);
        // A dark edge so it reads against white snow, then the bright core.
        this.pushLine(d, prev[0], prev[1], cur[0], cur[1], 2 + t * 7, rgba(0.14, 0.22, 0.42, 0.3 * t * t * fade));
        this.pushLine(d + 0.0001, prev[0], prev[1], cur[0], cur[1], 0.8 + t * 4, rgba(gr, gg, gb, 0.92 * t * fade));
        // A thinner ribbon inside it: the inner corner of the blade.
        const curIn = on(psi - span * 0.8 * (1 - t), r1 * 0.72);
        this.pushLine(d + 0.0002, prevIn[0], prevIn[1], curIn[0], curIn[1], 0.6 + t * 1.8, rgba(1, 1, 1, 0.45 * t * fade));
        // The shadow of the sweep on the snow, under everything.
        const curShade = on(a, r1, iy);
        this.pushLine(depth - 0.02, prevShade[0], prevShade[1], curShade[0], curShade[1], 1.5 + t * 4, rgba(0.2, 0.32, 0.56, 0.16 * t * fade));
        prev = cur;
        prevIn = curIn;
        prevShade = curShade;
      }
    }
    // Fading copies of the axe trailing it, while it whips round: behind the body, so none of them
    // crosses the arms that hold it.
    if (speed > 0.25) {
      for (const [lag, al] of [[0.22, 0.4], [0.46, 0.24], [0.74, 0.12]] as const) drawAxe(psi - lag * speed, rgba(1, 1, 1, al * speed), (front ? -0.005 : 0) - 0.0006);
    }
    drawAxe(psi, axeTint, 0.0005);
    // The hands close round the handle: the two mittens drawn again, over it.
    if (front) this.pushRot(axeLayer + 0.001, A.dirFrame('char_hero_spin_hands', j, 0), ix, by, lean, sx, sy, tint);

    // Loose snow thrown up along the circle (tiles: half a tile is HX px across, HY px down); none off a coal seam.
    if (speed > 0.45 && !onCoal && snowCover(s.temp) > 0.3 && Math.random() < 0.55) {
      const HX = isoX(1, 0);
      const HY = isoY(1, 0);
      const world = (qx: number, qy: number): [number, number] => [(qx / HX + qy / HY) / 2, (qy / HY - qx / HX) / 2];
      const [ox, oy] = world(Math.cos(psi) * r1, Math.sin(psi) * 0.5 * r1);
      const [vx, vy] = world(-Math.sin(psi) * 44, Math.cos(psi) * 22); // the way the blade is travelling
      this.spawn('snow', wx + ox, wy + oy, 0.05, vx + (Math.random() - 0.5) * 0.5, vy + (Math.random() - 0.5) * 0.5,
        0.7 + Math.random() * 0.9, 0.14 + Math.random() * 0.1, 0.35 + Math.random() * 0.3, [1, 1, 1]);
    }
  }

  /**
   * Wood and meat carried on the back: a stack of logs, one for every log carried, laid two to
   * a row and criss-crossed like a woodpile, with meat slabs (one per four food) on top. The
   * pack sits on the side of the body facing away
   * from where they look: behind the body when they face the camera or sideways, in front of
   * it when they walk away from the camera. It bobs and sways with the stride.
   */
  private pushBackpack(s: Survivor, ix: number, iy: number, depth: number, walking: boolean): void {
    const a = Math.PI / 2 + (s.dir * Math.PI) / 4; // screen direction they face (S = down)
    const fx = Math.cos(a);
    const fy = Math.sin(a);
    const behind = fy > -0.3;
    const bob = walking ? -Math.abs(Math.sin(s.walkPhase * Math.PI)) * 1.2 : 0;
    const sway = walking ? Math.sin(s.walkPhase * Math.PI) : 0;
    this.pushPile(s.woodStack, s.meatStack, ix - fx * 7, iy - fy * 3.5 - 13 + bob, depth + (behind ? -0.002 : 0.002), 0.72, sway, fx < 0);
  }

  /** A stack of logs (two to a row, each row laid across the one below) with meat slabs on top, from (x, y) upwards. */
  private pushPile(wood: number, meat: number, x: number, y: number, depth: number, scale: number, sway: number, flip: boolean): void {
    const logs = Math.min(HERO.woodStackMax, Math.floor(wood));
    const slabs = Math.min(5, Math.ceil(meat / 4));
    let k = 0;
    let top = y;
    const ls = scale * 0.62;
    for (let i = 0; i < logs; i++, k++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      // Odd rows run the other way, as in a stacked woodpile. Bare logs: no snow on what is carried.
      const f = this.f(row % 2 === 0 ? 'log_bare_x' : 'log_bare_y');
      const lean = sway * 0.012 * row;
      this.pushRot(depth + 0.0001 * k, f, x + side * 2.6 * scale + sway * row * 0.3, top - row * 4.2 * scale + (side > 0 ? 1.2 : 0) * scale, lean, ls, ls, WHITE, flip);
    }
    if (logs) top -= (Math.ceil(logs / 2) * 4.2 + 2) * scale;
    if (logs && slabs) top -= 1;
    for (let i = 0; i < slabs; i++, k++) {
      const drum = i === slabs - 1 && meat >= 10;
      const k2 = drum ? scale * 0.6 : scale;
      this.pushRot(depth + 0.0001 * k, this.f(drum ? 'item_drumstick_raw' : 'item_meat_slab'), x + sway * k * 0.35, top + (drum ? 3 : 0), sway * 0.015 * k, k2, k2, WHITE, flip);
      top -= 5 * scale;
    }
  }

  private hpBar(depth: number, x: number, y: number, t: number): void {
    const fill = t > 0.6 ? 'hp_fill_green' : t > 0.3 ? 'hp_fill_yellow' : 'hp_fill_red';
    this.push(depth, this.f('hp_bg'), x - 14, y, 1, WHITE, 1);
    const it = this.item(depth + 0.0001, this.f(fill), x - 13, y + 1);
    it.kind = 2; it.t0 = 0; it.t1 = t; it.emissive = 1;
  }

  // ---- animals ---------------------------------------------------------------------------------

  /**
   * A hare, or a mutant of the attack: its sheets from the mutant pack (idle, walk, attack in eight
   * facings), a boss or leader drawn larger, a raven in the air over its own shadow, and a health
   * bar once it is hurt. A worm under the ice is not drawn at all.
   */
  private pushAnimal(a: Animal, time: number): void {
    const ix = isoX(a.x, a.y);
    const depth = a.x + a.y;
    const anim = (sheet: string, every: number) => (a.state === 'attack'
      ? this.atlas.dirFrame(`${sheet}_attack`, a.dir, Math.min(5, Math.floor((a.attackT / every) * 6)))
      : a.state === 'walk' || a.state === 'flee' ? this.atlas.dirFrame(`${sheet}_walk`, a.dir, Math.floor(time * (a.state === 'flee' ? 14 : 10) + a.id))
        : this.atlas.dirFrame(`${sheet}_idle`, a.dir, Math.floor(time * 5 + a.id)));
    if (a.kind === 'hare') { this.push(depth, anim('mutant_hare', 1), ix, isoY(a.x, a.y)); return; }
    const m = a.mob;
    const d = MOBS[a.kind];
    if (m?.under) return;
    const sprite = m?.sprite ?? d.sprite;
    const scale = m?.scale ?? d.scale;
    const max = m?.maxHp ?? d.hp;
    const flying = (m?.traits ?? d.traits).includes('flying');
    const lift = flying ? TRAIT.flying.height + Math.sin(time * 3 + a.id) * 0.1 : 0;
    const iy = isoY(a.x, a.y, lift);
    const st = this.strike;
    const red = time - st.t < 0.25 && Math.hypot(st.x - a.x, st.y - a.y) < 1 ? rgba(1.3, 0.7, 0.7) : WHITE;
    if (flying) this.push(depth - 0.01, this.f('fx_shadow'), ix, isoY(a.x, a.y), scale, rgba(1, 1, 1, 0.75));
    this.push(depth, anim(sprite, m?.biteEvery ?? d.biteEvery), ix, iy, scale, red);
    if (a.hp < max || a.state === 'attack') this.hpBar(depth + 0.01, ix, iy - d.barY * scale, a.hp / max);
  }

  // ---- buildings --------------------------------------------------------------------------------

  /**
   * Push the sprites of a building (or a placement ghost when `ghost` is set).
   * Ground decals (floors, zones, plots) go straight to the batch: call this in the decal pass with
   * `decals = true` first, then again with `decals = false` for the standing sprites.
   */
  /**
   * Cooked meat waiting on the furnace to be collected: the pieces sit on two logs laid along the
   * furnace's front-left side, one browned sprite per piece, with a wisp of steam now and then.
   * The piece cooking now is inside the furnace (pushFirebox); the raw meat is in the larder.
   */
  private pushGrill(game: Game, x: number, y: number, _time: number, tint: number): void {
    const n = Math.min(game.grill, 14);
    if (n <= 0) return;
    // Two logs as a rack, just in front of the furnace's front-left wall.
    const ry = y + 3.3;
    const x0 = x + 0.35;
    const x1 = x + 2.65;
    for (const dy of [-0.08, 0.14]) this.at('log_single_x', (x0 + x1) / 2, ry + dy, 0.3, tint, 0, 0.62);
    for (let k = 0; k < n; k++) {
      // Two to a row, filling the rack from the end nearest the camp's front.
      const row = Math.floor(k / 2);
      const tx = x1 - 0.12 - row * 0.32;
      const ty = ry + (k % 2 === 0 ? -0.05 : 0.1);
      this.push(tx + ty + 0.5 + k * 0.001, this.f('item_meat_cooked'), isoX(tx, ty), isoY(tx, ty) - 5, 0.5, tint);
    }
    // Steam off the hot meat.
    if (Math.random() < 0.03) {
      this.spawn('snow', x1 - 0.12, ry, 0.35, (Math.random() - 0.5) * 0.15, (Math.random() - 0.5) * 0.15, 0.5 + Math.random() * 0.3, 0.16, 0.9, [0.95, 0.95, 0.95]);
    }
  }

  /**
   * The firebox behind the furnace's grate (the lit sprites have it cut out, see tools/pack_furnace.py),
   * drawn just behind the furnace sprite so the arch and the bars frame it: one log per furnace level
   * (lumps of coal in the settlement scenario) on a bed of embers. Each log chars, glows and crumbles
   * as the furnace really burns its fuel, and a fresh one drops in, with a puff of sparks, every time
   * a unit is used up. The piece of meat on the grill slides onto a spit above the flames and browns.
   */
  /** The wind on screen for drifting embers (set each frame from the weather in updateSmoke). */
  private wind: [number, number] = [0, 0];

  /** Fire's own unsteadiness, -1..1: three waves at unrelated rates, so it never settles into a beat. */
  private fireN(t: number, seed: number): number {
    return 0.5 * Math.sin(t * 7.3 + seed) + 0.3 * Math.sin(t * 13.1 + seed * 1.7) + 0.2 * Math.sin(t * 23.7 + seed * 0.6);
  }

  /** A flame sheet's frame on an uneven rhythm (8.5 to 15.5 frames a second, always forward), not a steady loop. */
  private flameFrame(sheet: string, t: number, seed: number): SpriteFrame {
    return this.f(sheet, Math.floor(t * 12 + 1.5 * Math.sin(t * 2.3 + seed) + seed * 5) % 12);
  }

  /**
   * A living flame (the user, 2026-11-28: the fire more realistic): it stretches up and squats back, sways
   * from its base and leans with the wind, with a smaller, brighter core flickering on its own beat inside.
   */
  private pushFlame(depth: number, sheet: string, x: number, y: number, scale: number, seed: number, time: number): void {
    const n = this.fireN(time, seed);
    const m = this.fireN(time * 0.6, seed + 3);
    const lean = Math.max(-0.12, Math.min(0.12, (this.wind[0] - this.wind[1]) * 0.05)) + 0.05 * m;
    // The furnace burns green (the user, 2026-11-30): emissive 5 is spriteBatch's toxic-fire mode, recoloured and lit.
    this.pushRot(depth, this.flameFrame(sheet, time, seed), x, y, lean, scale * (1 - 0.06 * n), scale * (1 + 0.14 * n), WHITE, false, GREEN_FIRE);
    const c = this.fireN(time * 1.4, seed + 7);
    this.pushRot(depth + 0.0001, this.flameFrame(sheet, time * 1.15, seed + 6), x, y, lean * 0.6, scale * 0.58 * (1 - 0.05 * c), scale * 0.66 * (1 + 0.16 * c), rgba(0.92, 1, 0.85, 0.75), false, GREEN_FIRE);
  }

  private pushFirebox(game: Game, b: Building, ix: number, iy: number, depth: number, level: number, time: number): void {
    const fd = this.atlas.extra.building_furnace_lit_nofire?.door;
    const [x0, y0, x1, y1] = Array.isArray(fd) ? fd : [-14, 37.5, 14, 57.3];
    const cx = ix + (x0 + x1) / 2;
    const top = iy + y0;
    const sill = iy + y1;
    const hw = (x1 - x0) / 2;
    let d = depth - 0.005;
    const next = () => (d += 0.0001);
    const flick = (k: number) => 0.8 + 0.2 * Math.sin(time * (8 + k * 1.7) + k * 2.1) * Math.sin(time * (5.3 + k * 0.9) + k);
    const coal = !game.campaign;
    const r = Math.random;
    // The door in world tiles, for sparks and steam coming out of it.
    const wx = b.x + 1.87;
    const wy = b.y + 1.87;

    // Fuel burnt so far, at the furnace's real rate (wood or coal per game hour) for its setting.
    const lv = FURNACE_LEVELS[level];
    if (this.fuelDay >= 0) this.fuelBurnt += (coal ? lv.coal : lv.wood) * clamp01((game.time - this.fuelDay) * 24);
    this.fuelDay = game.time;

    // Soot-black back wall, lit warm from below.
    this.pushLine(next(), cx - hw, (top + sill) / 2, cx + hw, (top + sill) / 2, sill - top + 2, rgba(0.12, 0.05, 0.04));
    this.push(next(), this.f('glow'), cx, sill - 3, 0.2 + level * 0.03, rgba(0.4, 1, 0.1, 0.8 * flick(0)), 1);

    const slots = FIREBOX_SLOTS[Math.min(level, FIREBOX_SLOTS.length) - 1];
    const n = slots.length;
    const logs: { x: number; y: number; flip: boolean; p: number; falling: boolean }[] = [];
    for (let i = 0; i < n; i++) {
      // The logs burn side by side, so they are used up in turn, one per unit of fuel.
      const t = (this.fuelBurnt - i) / n;
      const gen = Math.floor(t);
      if (this.fuelGen[i] !== gen) {
        if (this.fuelGen[i] !== undefined) {
          this.fuelDrop[i] = time;
          for (let k = 0; k < 3; k++) this.spawn('spark', wx, wy, 0.12, 0.3 + r() * 0.8, 0.3 + r() * 0.8, 1.5 + r() * 2.5, 0.7 + r() * 0.5, 0.3 + r() * 0.3, [1, 0.7 + r() * 0.2, 0.3]);
        }
        this.fuelGen[i] = gen;
      }
      const since = time - (this.fuelDrop[i] ?? -1);
      const drop = since >= 0 && since < 0.3 ? (1 - since / 0.3) ** 2 * 10 : 0;
      const [sx, sy, flip] = slots[i];
      logs.push({ x: cx + sx, y: sill + sy - drop, flip, p: t - gen, falling: drop > 0 });
    }

    // Flames behind the logs: each catches, roars and dies down as its log burns.
    if (level >= 3) this.push(next(), this.flameFrame('fx_flame_large_sheet', time, 5), cx, sill - 2, (0.05 + level * 0.012) * (1 + 0.12 * this.fireN(time, 5)), WHITE, GREEN_FIRE);
    logs.forEach((g, i) => {
      if (g.falling) return;
      const fl = Math.sin(Math.PI * Math.min(0.97, g.p * 0.9 + 0.12));
      const s = (coal ? 0.09 : 0.12) + level * 0.02;
      this.push(next(), this.flameFrame('fx_flame_small_sheet', time, i * 5), g.x + (g.flip ? 1 : -1), g.y - 1.5, s * (0.45 + 0.55 * fl) * (1 + 0.15 * this.fireN(time, i * 2.3)), WHITE, GREEN_FIRE, g.flip);
    });
    // The ember bed along the sill: a glowing band with sparkling coals.
    const glow = this.f('glow');
    this.pushLine(next(), cx - hw, sill - 0.6, cx + hw, sill - 0.6, 1.6, rgba(0.22, 0.68, 0.05));
    this.pushRot(next(), glow, cx, sill - 1.4, 0, (hw * 2 + 6) / glow.w, 7 / glow.h, rgba(0.48, 1, 0.1, 0.95 * flick(3)), false, 1);
    for (let k = 0; k < 6; k++) {
      const ex = cx - hw + 3 + ((k * 4.7 + 1.3) % (hw * 2 - 6));
      this.push(next(), glow, ex, sill - 1.2, 0.035, rgba(0.8, 1, 0.45, Math.max(0, Math.sin(time * (3 + k) + k * 1.9))), 1);
    }
    // The logs: lit warm when fresh, then charring, glowing and crumbling onto the embers.
    const name = coal ? 'item_coal' : 'furnace_log';
    logs.forEach((g, i) => {
      const char = clamp01(g.p / 0.7);
      const crumble = clamp01((g.p - 0.7) / 0.3);
      const s = (coal ? 0.4 : 0.5) * (1 - 0.45 * crumble);
      const y = g.y + 1.4 * crumble;
      const fade = 1 - 0.6 * crumble;
      this.push(next(), this.f(name), g.x, y, s, rgba(lerp(1, 0.3, char), lerp(0.85, 0.18, char), lerp(0.72, 0.15, char), fade), 0.8, g.flip);
      this.push(next(), this.f(name), g.x, y, s, rgba(0.38, 1, 0.08, (0.12 + 0.6 * char) * fade * flick(i + 4)), 1, g.flip);
    });
    if (r() < 0.003 * level) this.spawn('spark', wx, wy, 0.12, r() * 0.6, r() * 0.6, 2 + r() * 2, 0.6 + r() * 0.5, 0.3 + r() * 0.3, [1, 0.75, 0.3]);

    // The meat on the grill: one piece at a time (raw, from the larder) slides onto the spit and browns over the fire.
    if (game.cooking) {
      const spit = top + (sill - top) * 0.45;
      this.pushLine(next(), cx - hw - 2, spit, cx + hw + 2, spit, 0.9, rgba(0.32, 0.32, 0.36));
      const cook = clamp01(game.grillT / CAMPAIGN.grill.seconds);
      const slide = 1 - clamp01(cook / 0.15);
      const mx = cx - slide * slide * (hw + 8);
      const my = spit + 1.5 - Math.max(0, Math.sin(time * 26)) * 0.4;
      const turn = Math.sin(time * 2.3) * 0.12;
      this.pushRot(next(), this.f('item_meat_raw'), mx, my, turn, 0.42, 0.42, WHITE, false, 0.7);
      if (cook > 0.15) this.pushRot(next(), this.f('item_meat_cooked'), mx, my, turn, 0.42, 0.42, rgba(1, 1, 1, clamp01((cook - 0.15) / 0.7)), false, 0.7);
      if (r() < 0.06) this.spawn('snow', wx, wy, 0.75, r() * 0.2, r() * 0.2, 0.5 + r() * 0.3, 0.16, 0.9, [0.95, 0.95, 0.95]);
    }
  }

  /** The frame a one-sprite building is drawn with, and whether it must be mirrored at draw time (turned, with no _m frame). */
  private spriteFor(b: Building): { name: string; mirror: boolean } {
    const nu = BLD_SPRITE[b.type];
    const name = nu && this.atlas.frames[nu] ? nu : BUILDING_SPRITE[b.type]!;
    if (!b.flip) return { name, mirror: false };
    return this.atlas.frames[`${name}_m`] ? { name: `${name}_m`, mirror: false } : { name, mirror: true };
  }

  /** The lights of the frame a building is drawn with (redesigned buildings and gates), and whether that frame is mirrored. */
  private lightsOf(b: Building): { lights: AtlasLight[]; mirror: boolean } | null {
    let name: string | undefined;
    let mirror = false;
    if (BUILDING_SPRITE[b.type]) ({ name, mirror } = this.spriteFor(b));
    else if (b.type === 'gate' || b.type === 'gatev') name = `bld_gate_${b.type === 'gate' ? 'x' : 'y'}_closed`;
    const lights = name ? this.atlas.extra[name]?.lights : undefined;
    return lights?.length ? { lights, mirror } : null;
  }

  private pushBuilding(game: Game, b: Building, time: number, tint: number, decals: boolean, ghost = false): void {
    const { x, y, w, h } = b;
    const built = b.built || ghost;
    const depth = x + y + (w + h) / 2;
    const anim = (sheet: string, fps: number, off = 0) => this.f(sheet, Math.floor(time * fps + off) % 12);
    if (decals) {
      if (!b.built && !ghost) this.decalRect(w * h <= 1 ? 'zone_build_plot_1x1' : w * h <= 4 ? 'zone_build_plot_2x2' : 'zone_build_plot_3x3', x, y, w, h, rgba(1, 1, 1, 0.9));
      switch (b.type) {
        case 'mine': for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.tile('tile_gravel', x + i, y + j, tint); break;
        // No tiles under a watchtower: the ground shader shows snow there, or grass once it has thawed.
        case 'meatrack': for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.tile('tile_wood_planks', x + i, y + j, tint); break;
        case 'lamp': this.tile('tile_cobblestone_snowy', x, y, tint); break;
        case 'woodpile': this.decalRect('zone_wood_drop_plain', x, y, w, h, tint); break;
        case 'larder': this.decalRect('zone_meat_drop_plain', x, y, w, h, tint); break;
        case 'tradepost': this.decalRect('zone_cash_collect_plain', x, y, w, h, tint); break;
      }
      return;
    }
    const ix = isoX(x, y);
    const iy = isoY(x, y);
    if (BUILDING_SPRITE[b.type]) {
      // A turned building draws its own mirrored frame (re-lit from the left); without one, the frame mirrored about
      // its anchor, the footprint's back corner, which a turn keeps in place.
      const { name, mirror } = this.spriteFor(b);
      if (mirror) this.pushRot(depth, this.f(name), ix, iy, 0, 1, 1, tint, true);
      else this.push(depth, this.f(name), ix, iy, 1, tint);
      return;
    }
    switch (b.type) {
      case 'furnace': {
        const level = built && !ghost && game.furnaceFuelled ? game.furnaceLevel : 0;
        if (ghost) this.push(depth, this.f('building_furnace_lit'), ix, iy, 1, tint);
        else if (!level) this.push(depth, this.f('building_furnace_cold'), ix, iy, 1, tint);
        else {
          // The bare furnace with its flame on top, drawn live and green (the lit sheet had an orange flame baked in):
          // small at levels 1-2, roaring from 3.
          this.push(depth, this.f('building_furnace_lit_nofire'), ix, iy, 1, tint, level <= 2 ? 0.35 : 0.25);
          const at = this.atlas.extra.building_furnace_lit_nofire?.fire_at ?? [0, -14];
          this.pushFlame(depth + 0.01, 'fx_flame_large_sheet', ix + at[0], iy + at[1], level <= 2 ? 0.5 + level * 0.1 : 0.85 + (level - 3) * 0.14, b.id, time);
        }
        if (level) this.pushFirebox(game, b, ix, iy, depth, level, time);
        else this.fuelDay = -1;
        if (built && !ghost && game.grill > 0) this.pushGrill(game, x, y, time, tint);
        break;
      }
      case 'campfire': {
        const lit = built && !ghost && game.woodAvailable;
        if (this.atlas.frames.bld_campfire_lit) {
          // The redesigned burner pad (lamps and embers lit, or dark), and the game's own flame on its coals: orange.
          this.push(x + y + 1, this.f(lit ? 'bld_campfire_lit' : 'bld_campfire_cold'), ix, iy, 1, tint);
          if (lit) {
            const at = this.atlas.extra.bld_campfire_lit?.fire_at ?? [0, 0];
            const n = this.fireN(time, b.id);
            this.pushRot(x + y + 1.01, this.flameFrame('fx_flame_large_sheet', time, b.id), ix + at[0], iy + at[1], 0.04 * n, 0.18 * (1 - 0.06 * n), 0.18 * (1 + 0.14 * n), WHITE, false, 1);
          }
          break;
        }
        this.at(lit ? this.flameFrame('fx_campfire_sheet', time, b.id) : this.f('fx_campfire_cold'), x + 0.5, y + 0.5, 0, tint, lit ? 0.6 : 0);
        break;
      }
      case 'lamp': this.at(anim('fx_torch_sheet', 12, b.id * 3), x + 0.5, y + 0.5, 0, tint, built ? 0.6 : 0); break;
      case 'heater': {
        this.at('prop_coal_pile', x + 0.25, y + 0.7, 0, tint);
        this.at('prop_barrel', x + 0.55, y + 0.45, 0, tint);
        if (built && !ghost && b.on && game.coalAvailable) {
          const bx = isoX(x + 0.55, y + 0.45);
          const by = isoY(x + 0.55, y + 0.45) - 21;
          this.push(x + y + 1.01, anim('fx_flame_small_sheet', 12, b.id * 5), bx, by, 0.42, WHITE, 1);
        }
        break;
      }
      case 'mine': {
        // A tunnel into a snowy rock hill, rails and a coal cart running out of it.
        this.push(depth, this.f('building_mine'), ix, iy, 1, tint);
        this.at('prop_coal_pile', x + 0.4, y + 1.7, 0, tint);
        this.at(anim('fx_torch_sheet', 12, b.id), x + MINE_TORCH[0], y + MINE_TORCH[1], 0, tint, built ? 0.6 : 0);
        break;
      }
      case 'wall': this.pushFence(game.world, b, tint); break;
      case 'gate': case 'gatev': {
        const open = !ghost && game.survivors.some((s) => s.alive && !s.inside && Math.hypot(s.x - x - w / 2, s.y - y - h / 2) < 1.6);
        const name = `gate_${b.type === 'gate' ? 'x' : 'y'}_${open ? 'open' : 'closed'}`;
        // The redesigned gate (brick pillars, a beacon, a spiked shutter that slides up out of the way), anchored at the
        // footprint's back corner like the buildings; else the pack's swinging gate.
        if (this.atlas.frames[`bld_${name}`]) this.push(depth, this.f(`bld_${name}`), ix, iy, 1, tint);
        else if (b.type === 'gate') this.at(name, x, y + 0.5, 1, tint);
        else this.at(name, x + 0.5, y, 1, tint);
        break;
      }
      case 'woodpile': if (built) this.pushLogs(x, y, ghost ? 12 : stockShare(game, b, 'wood'), tint); break;
      // The larder shows the cooked food in store, and in the campaign the raw meat waiting for the furnace as well.
      case 'larder': if (built) this.pushStock(x, y, ghost ? 30 : stockShare(game, b, 'food') + (game.campaign ? game.raw : 0), 'food', tint, game); break;
      case 'tradepost': if (built) this.pushStock(x, y, ghost ? 30 : stockShare(game, b, 'cash'), 'cash', tint, game); break;
    }
  }

  /**
   * The wood really stored, log by log: one tight pyramid stack on the pallet (10 logs side by
   * side at the bottom, one fewer per layer, 55 in all), filled a layer at a time. Wood beyond
   * that goes on top as bundles of ten, and a big log pile behind once it overflows.
   */
  private pushLogs(x: number, y: number, amount: number, tint: number): void {
    const logs = Math.max(0, Math.floor(amount + 1e-6));
    const f = this.f('log_single_x');
    const slots: [number, number, number][] = []; // tile x, tile y, layer
    for (let layer = 0; layer < 10; layer++)
      for (let i = 0; i < 10 - layer; i++) slots.push([1.02, 0.42 + (layer + 2 * i) * 0.0625, layer]);
    const shown = Math.min(logs, slots.length);
    for (let k = 0; k < shown; k++) {
      const [px, py, layer] = slots[k];
      this.push(x + px + y + py + layer * 0.01, f, isoX(x + px, y + py), isoY(x + px, y + py) - layer * 6, 0.74, tint);
    }
    const extra = logs - slots.length;
    if (extra > 0) {
      for (let k = 0; k < Math.min(6, Math.ceil(extra / 10)); k++)
        this.push(x + y + 2.2 + k * 0.01, this.f('item_wood_bundle'), isoX(x + 0.7 + (k % 3) * 0.3, y + 0.9 + (k % 3) * 0.1), isoY(x + 0.7 + (k % 3) * 0.3, y + 0.9 + (k % 3) * 0.1) - 62 - Math.floor(k / 3) * 6, 0.7, tint);
      if (extra > 60) this.at('log_pile', x + 0.3, y + 0.3, -0.5, tint);
    }
  }

  /** Goods stacked on a drop zone, more of them the more you have. */
  private pushStock(x: number, y: number, amount: number, res: 'wood' | 'food' | 'cash', tint: number, game: Game): void {
    const cooked = [...game.world.buildings.values()].some((b) => b.type === 'cookhouse' && b.built);
    const spots: [number, number][] = [[0.6, 0.6], [1.4, 0.6], [0.6, 1.4], [1.4, 1.4], [1.0, 0.45], [0.45, 1.0], [1.55, 1.0], [1.0, 1.55]];
    const per = res === 'wood' ? 12 : res === 'food' ? 8 : 10;
    const n = Math.min(spots.length, Math.ceil(Math.max(0, amount) / per));
    const big = amount > per * spots.length;
    if (big) {
      const name = res === 'wood' ? 'log_pile' : res === 'food' ? (cooked ? 'item_meat_stack_cooked' : 'item_meat_pile') : 'item_cash_pile';
      this.at(name, x + 1, y + 1, 0.05, tint);
    }
    const meat = cooked ? ['item_meat_stack_cooked', 'item_meat_cooked', 'item_drumstick_cooked'] : ['item_meat_stack', 'item_meat_raw', 'item_drumstick_raw', 'item_meat_slab'];
    for (let k = big ? 4 : 0; k < n; k++) {
      const [dx, dy] = spots[k];
      const name = res === 'wood' ? 'item_wood_bundle' : res === 'cash' ? 'item_cash_bundle' : meat[k % meat.length];
      this.at(name, x + dx, y + dy, 0, tint, 0, 0.9);
    }
  }

  /** Palisade autotiling: half segments towards connected neighbours, a post at bends. */
  private pushFence(w: World, b: Building, tint: number): void {
    const { x, y } = b;
    const fenceAt = (tx: number, ty: number) => {
      const o = w.buildingAt(tx, ty);
      return !!o && (o.type === 'wall' || o.type === 'gate' || o.type === 'gatev');
    };
    const W = fenceAt(x - 1, y);
    const E = fenceAt(x + 1, y);
    const N = fenceAt(x, y - 1);
    const S = fenceAt(x, y + 1);
    if (this.atlas.frames.bld_wall_x) { this.pushWall(x, y, W, E, N, S, tint); return; }
    const fx = this.f('fence_x');
    const fy = this.f('fence_y');
    // fence_x is anchored at its west end and runs one tile towards +x; fence_y at its north end towards +y.
    const cx = (fx.ax + 16) / fx.w;
    const cy = (fy.ax - 16) / fy.w;
    const xs = isoX(x, y + 0.5);
    const ys = isoY(x, y + 0.5);
    const xn = isoX(x + 0.5, y);
    const yn = isoY(x + 0.5, y);
    const d = x + y + 1;
    if (!W && !E && !N && !S) { this.pushCrop(d, fx, xs, ys, 0, 1, tint); return; }
    if (W) this.pushCrop(d - 0.25, fx, xs, ys, 0, cx, tint);
    if (E) this.pushCrop(d + 0.25, fx, xs, ys, cx, 1, tint);
    if (N) this.pushCrop(d - 0.25, fy, xn, yn, cy, 1, tint);
    if (S) this.pushCrop(d + 0.25, fy, xn, yn, 0, cy, tint);
    // Posts at bends, junctions and loose ends.
    const n = (W ? 1 : 0) + (E ? 1 : 0) + (N ? 1 : 0) + (S ? 1 : 0);
    if (n === 1 || ((W || E) && (N || S))) this.at('fence_post', x + 0.5, y + 0.5, 0.3, tint);
  }

  /**
   * The redesigned palisade (steel panels on a battered concrete slab, a post every tile): the segment along x or y is
   * cut at the tile's centre into the halves towards its neighbours (as the pack fence was), a post stands on every
   * tile, and a visible loose end (+x, +y) gets the slab's end face. A lone tile is one whole segment.
   */
  private pushWall(x: number, y: number, W: boolean, E: boolean, N: boolean, S: boolean, tint: number): void {
    const fx = this.f('bld_wall_x');
    const fy = this.f('bld_wall_y');
    const cx = (fx.ax + 16) / fx.w;   // the tile centre's column: 16 game px east of the segment's west end
    const cy = (fy.ax - 16) / fy.w;   // ... and west of the y segment's north end
    const xs = isoX(x, y + 0.5);
    const ys = isoY(x, y + 0.5);
    const xn = isoX(x + 0.5, y);
    const yn = isoY(x + 0.5, y);
    const d = x + y + 1;
    const alongY = (N || S) && !(W || E);
    if (!W && !E && !N && !S) {
      this.pushCrop(d, fx, xs, ys, 0, 1, tint);
      this.at('bld_wall_x_end', x + 1, y + 0.5, 0.31, tint);
    }
    if (W) this.pushCrop(d - 0.25, fx, xs, ys, 0, cx, tint);
    if (E) this.pushCrop(d + 0.25, fx, xs, ys, cx, 1, tint);
    if (N) this.pushCrop(d - 0.25, fy, xn, yn, cy, 1, tint);
    if (S) this.pushCrop(d + 0.25, fy, xn, yn, 0, cy, tint);
    if (W && !E && !N && !S) this.at('bld_wall_x_end', x + 0.5, y + 0.5, 0.31, tint);
    if (N && !S && !W && !E) this.at('bld_wall_y_end', x + 0.5, y + 0.5, 0.31, tint);
    this.at(alongY ? 'bld_wall_post_m' : 'bld_wall_post', x + 0.5, y + 0.5, 0.3, tint);
  }

  // ---- ground decals ------------------------------------------------------------------------------

  // ---- frame ------------------------------------------------------------------------------------

  draw(game: Game, cam: Camera, time: number, dt: number, night: number, ghost: Ghost | null, selected: number, alpha = 1): void {
    const A = this.atlas;
    const w = game.world;
    this.updateEffects(time - this.lastTime > 0.5 || this.lastTime === 0 ? dt : time - this.lastTime, time);
    this.lastTime = time;
    for (const it of this.items) this.pool.push(it);
    this.items.length = 0;

    // View rectangle in iso pixels, with margin for tall sprites.
    const hw = cam.viewW / 2 / cam.zoom + 160;
    const hh = cam.viewH / 2 / cam.zoom + 280;
    const vis = (ix: number, iy: number) => Math.abs(ix - cam.cx) < hw && iy - cam.cy > -hh && iy - cam.cy < hh + 120;
    const lx = (s: Survivor) => s.px + (s.x - s.px) * alpha;
    const ly = (s: Survivor) => s.py + (s.y - s.py) * alpha;

    // Trees standing in front of the controlled villager fade so you can see them.
    const me = game.hero && !game.hero.inside ? game.hero : null;
    const mx = me ? isoX(lx(me), ly(me)) : 0;
    const my = me ? isoY(lx(me), ly(me)) : 0;
    const mDepth = me ? lx(me) + ly(me) : 0;
    const fade = rgba(1, 1, 1, 0.38);

    // ---- 1. flat ground decals (no sorting) ----
    const corners = [cam.screenToTile(0, 0), cam.screenToTile(cam.viewW, 0), cam.screenToTile(0, cam.viewH), cam.screenToTile(cam.viewW, cam.viewH)];
    const minX = Math.min(...corners.map((c) => c[0])) - 2;
    const maxX = Math.max(...corners.map((c) => c[0])) + 8;
    const minY = Math.min(...corners.map((c) => c[1])) - 2;
    const maxY = Math.max(...corners.map((c) => c[1])) + 8;
    const visibleStatics: StaticEntry[] = [];
    for (let cy = Math.floor(minY / CHUNK); cy <= Math.floor(maxY / CHUNK); cy++)
      for (let cx = Math.floor(minX / CHUNK); cx <= Math.floor(maxX / CHUNK); cx++) {
        for (const e of this.chunkStatics(w, w.chunk(cx, cy))) visibleStatics.push(e);
      }
    for (const s of visibleStatics) if (s.decal && vis(isoX(s.tx, s.ty), isoY(s.tx, s.ty))) this.tile(s.frame, s.tx, s.ty);
    const sel = selected;
    for (const b of w.buildings.values()) {
      if (!vis(isoX(b.x, b.y), isoY(b.x, b.y) + (b.w + b.h) * 16)) continue;
      this.pushBuilding(game, b, time, !b.built ? rgba(0.75, 0.88, 1, 0.55) : WHITE, true);
    }
    // Heat sources show their reach when selected or being placed.
    const heatRing = (type: BuildingType, x: number, y: number, a: number) => {
      const r = type === 'furnace' ? 3 + game.furnaceLevel * 1.4 : type === 'campfire' ? SAFE_RING.campfire : type === 'heater' ? SAFE_RING.heater : 0;
      if (r) this.ring('zone_heat_ring', x, y, r, rgba(1, 1, 1, a), 0.4);
    };
    const selB = sel ? w.buildings.get(sel) : undefined;
    if (selB) {
      heatRing(selB.type, selB.x + selB.w / 2, selB.y + selB.h / 2, 0.8);
      // A watchtower shows how far its arrows reach.
      if (selB.type === 'watchtower') this.ring('zone_attack_ring', selB.x + 1, selB.y + 1, game.towerStats(selB).range, rgba(1, 1, 1, 0.5));
    }
    if (ghost) {
      const [gw, gh] = footprint(ghost.type, !!ghost.flip);
      heatRing(ghost.type, ghost.x + gw / 2, ghost.y + gh / 2, 0.7);
      this.decalRect(gw * gh <= 1 ? 'zone_build_plot_1x1' : gw * gh <= 4 ? 'zone_build_plot_2x2' : 'zone_build_plot_3x3', ghost.x, ghost.y, gw, gh,
        ghost.ok ? rgba(0.75, 1, 0.75, 0.9) : rgba(1, 0.55, 0.55, 0.9));
      // Where the door opens: its tile, green when you can get to it, red when something blocks it (turn it with R).
      const door = doorTiles(ghost.type, ghost.x, ghost.y, !!ghost.flip)[0];
      if (door) this.decalRect('zone_build_plot_1x1', door[0], door[1], 1, 1, w.passable(door[0], door[1]) ? rgba(0.55, 1, 0.45, 0.95) : rgba(1, 0.4, 0.4, 0.95));
    }
    // The villager you control stands on a pulsing ring.
    if (me) this.ring('zone_select_ring', lx(me), ly(me), 0.55, rgba(1, 1, 1, 0.65 + 0.3 * Math.sin(time * 4)), 0.6);
    for (const a of game.animals) if (a.state === 'attack' && !a.mob?.under && vis(isoX(a.x, a.y), isoY(a.x, a.y))) this.ring('zone_attack_ring', a.x, a.y, 1.1 * (a.mob?.scale ?? 1), rgba(1, 0.5, 0.5, 0.8), 0.5);
    // What the mutants leave on the ground: the cold pools of the brutes' drums, and the ice cracking where a worm is about to come up.
    // The marks of the kills: a puddle where each body burst, and the drops of its splash, melting into the snow.
    const puffFr = A.frames.puff;
    const sludgeFr = this.f('fx_sludge');
    for (const s of this.stains) {
      const age = time - s.t0;
      const ix = isoX(s.x, s.y);
      const iy = isoY(s.x, s.y);
      if (age < 0 || !vis(ix, iy)) continue;
      const life = s.puddle ? PUDDLE_LIFE : STAIN_LIFE;
      const k = Math.min(1, age * 14) * clamp01((life - age) / STAIN_FADE);
      if (s.puddle) {
        // Its own shape every time (puddleLobes): the smaller lobes under the main pool, the droplets on top. Each
        // piece spreads out fast after its own short delay, then they all sink in together, shrinking a little.
        const base = (0.3 + 0.32 * s.size) * (0.85 + 0.15 * k);
        const [tr, tg, tb] = s.color;
        for (const l of s.lobes ?? []) {
          const t = age - l.delay;
          if (t <= 0) continue;
          const grow = 0.45 + 0.55 * Math.min(1, t * 5);
          const sc = base * l.k * grow;
          this.batch.drawRotated(sludgeFr, ix + l.ox * base, iy + l.oy * base, 0, sc * l.sx, sc * l.sy, rgba(tr, tg, tb, 0.85 * k), 0.1, l.flip);
        }
        continue;
      }
      // A flat splat, smeared the way the drop was flying, darkening as it soaks in.
      const sc = (s.size / PUFF_DISC) * (0.8 + 0.2 * k);
      const [r, g, b] = s.color;
      const soak = 1 - 0.3 * clamp01(age / life);
      // A round splat lying flat on the snow (half as deep as wide on screen: never turned, or it stands up like a
      // blade): a darker rim, then the wet middle. The faster the drop came, the wider it spread.
      this.batch.drawRotated(puffFr, ix, iy, 0, sc * 1.2 * s.stretch, sc * 0.62, rgba(r * 0.5 * soak, g * 0.55 * soak, b * 0.5 * soak, 0.75 * k), 0.08);
      this.batch.drawRotated(puffFr, ix, iy, 0, sc * s.stretch, sc * 0.5, rgba(r * soak, g * soak, b * soak, 0.9 * k), 0.12);
    }
    for (const p of this.sludge) {
      const age = time - p.t0;
      if (age < 0 || !vis(isoX(p.x, p.y), isoY(p.x, p.y))) continue;
      const k = Math.min(1, age * 3) * clamp01((SLUDGE_LIFE - age) / 1.5);
      this.batch.draw(this.f('fx_sludge'), isoX(p.x, p.y), isoY(p.x, p.y), 0.6 + 0.4 * Math.min(1, age * 2), rgba(1, 1, 1, 0.9 * k), 0.15);
    }
    for (const c of this.cracks) {
      const age = time - c.t0;
      if (!vis(isoX(c.x, c.y), isoY(c.x, c.y))) continue;
      const k = 0.55 + 0.45 * Math.abs(Math.sin(age * 9));
      this.batch.draw(this.f('fx_crack'), isoX(c.x, c.y), isoY(c.x, c.y), 0.7 + 0.5 * Math.min(1, age / CRACK_LIFE), rgba(1, 1, 1, k), 0.2);
    }

    // ---- 2. depth-sorted sprites ----
    // The coal lumps on a seam are walked over: their items are kept here, and each walker's items (from, to) below,
    // so that just before the sort a lump is put behind anyone whose sprite it overlaps (walkOverCoal).
    const clutter: Item[] = [];
    const walkers: number[] = [];
    for (const s of visibleStatics) {
      if (s.decal) continue;
      const ix = isoX(s.tx, s.ty);
      const iy = isoY(s.tx, s.ty);
      if (!vis(ix, iy)) continue;
      const fr = A.frame(s.frame);
      const occludes = me && s.depth > mDepth && s.tree && Math.abs(ix - mx) < 40 && iy - my > -4 && iy - my < 100;
      const wob = s.tree ? this.wobble.get(s.tile) : undefined;
      if (wob) {
        // A hit tree shudders around its base: a quick, decaying wobble.
        const t = time - wob.t0;
        const a = wob.dir * 0.12 * Math.exp(-t * 5.5) * Math.sin(t * 34);
        this.pushRot(s.depth, fr, ix, iy, a, 1, 1, occludes ? fade : WHITE, s.flip);
      } else {
        this.push(s.depth, fr, ix, iy, 1, occludes ? fade : WHITE, 0, s.flip);
      }
      if (s.clutter) clutter.push(this.items[this.items.length - 1]);
      // A ruin hides the hero as a building does: he shows through it as a silhouette (heroThroughWalls).
      if (s.frame.startsWith('ruin_')) this.items[this.items.length - 1].occ = true;
    }
    // Felled trees topple over, bounce once, then fade; the trunk stays behind as a log.
    for (const t of this.falling) {
      const age = time - t.t0;
      const fall = age < 0.8 ? 1.42 * (age / 0.8) ** 2.6 : 1.42 - 0.07 * Math.sin((age - 0.8) * 22) * Math.exp(-(age - 0.8) * 7);
      const a = age > 1.6 ? 1 - (age - 1.6) / 0.6 : 1;
      this.pushRot(t.x + t.y + 0.4, A.frame(TREES[t.variant] ?? TREES[1]), isoX(t.x, t.y), isoY(t.x, t.y), t.dir * fall, 1, 1, rgba(1, 1, 1, clamp01(a)));
    }
    for (const l of this.logs) {
      const age = time - l.t0;
      const a = clamp01(Math.min(age / 0.4, (LOG_LIFE - age) / 3));
      this.at(l.frame, l.x, l.y, 0, rgba(1, 1, 1, a));
    }

    for (const b of w.buildings.values()) {
      if (!vis(isoX(b.x, b.y), isoY(b.x, b.y) + (b.w + b.h) * 16)) continue;
      // Construction sites are drawn as a translucent blueprint.
      const tint = !b.built ? rgba(0.7, 0.85, 1, 0.45 + 0.4 * (b.progress / BUILDINGS[b.type].buildHours)) : b.id === sel ? rgba(1.15, 1.1, 0.9) : WHITE;
      const from = this.items.length;
      this.pushBuilding(game, b, time, tint, false);
      // Its sprites can hide the hero, unless you can see through it (a watchtower's legs).
      if (!bodyOf(b)?.open) for (let k = from; k < this.items.length; k++) this.items[k].occ = this.items[k].kind !== 3 && (this.items[k].emissive < 1.5 || this.items[k].emissive > 3.5);
      if (!b.built) continue;
      // People at work in the open-air workplaces.
      const inside = b.workers.filter((id) => game.survivors.some((s) => s.id === id && s.inside === b.id)).length;
      if (!inside) continue;
      // Spots are given as drawn (u, v from the back corner); a turned building mirrors them, and the facings.
      const spot = (sheet: string, dir: number, u: number, v: number, fps: number, n: number, k: number) => {
        const [tx, ty] = local(b, u, v);
        this.push(tx + ty, A.dirFrame(sheet, b.flip ? mirrorDir(dir) : dir, Math.floor(time * fps + k * 2.5) % n), isoX(tx, ty), isoY(tx, ty));
      };
      if (b.type === 'sawmill') {
        // At the redesign's saw (the log under the blade at about (1.78, 0.80)), and carrying from the log stock at -x.
        if (this.atlas.frames.bld_sawmill) {
          spot('char_lumberjack_work', 5, 1.75, 1.35, 9, 6, 0);
          if (inside > 1) spot('char_lumberjack_carry', 7, 0.6, 1.6, 10, 8, 1);
        } else {
          spot('char_lumberjack_work', 6, 2.55, 1.45, 9, 6, 0);
          if (inside > 1) spot('char_lumberjack_carry', 7, 0.5, 1.75, 10, 8, 1);
        }
      } else if (b.type === 'mine') {
        spot('char_survivor_work', 5, 0.45, 1.4, 8, 6, 0);
        if (inside > 2) spot('char_villager_carry', 0, 1.6, 1.6, 10, 8, 1);
      } else if (b.type === 'meatrack') spot('char_hunter_idle', 7, 1.7, 0.8, 5, 4, 0);
      else if (b.type === 'storage') {
        // On the redesign's loading ramp, in front of its vault door; else beside the old barn.
        if (this.atlas.frames.bld_storage) spot('char_villager_carry', 0, 0.9, 2.3, 10, 8, 0);
        else spot('char_villager_carry', 0, 2.6, 3.25, 10, 8, 0);
      }
    }

    // Survivors outdoors (positions interpolated between simulation ticks).
    this.heroGhost = null;
    for (const s of game.survivors) {
      if (!s.alive || s.inside) continue;
      const x = lx(s);
      const y = ly(s);
      if (!vis(isoX(x, y), isoY(x, y))) continue;
      const from = this.items.length;
      this.pushSurvivor(game, s, x, y, time, s === game.hero, alpha, game.trails.sample(x, y));
      if (s === game.hero) this.placeHero(game, x, y, from);
      walkers.push(from, this.items.length);
    }
    for (const d of game.deer) {
      const ix = isoX(d.x, d.y);
      const iy = isoY(d.x, d.y);
      if (!vis(ix, iy)) continue;
      const moving = Math.hypot(d.tx - d.x, d.ty - d.y) > 0.05 && d.wait <= 0;
      const sheet = d.moose ? 'mutant_moose' : 'mutant_deer'; // infected, like everything else out there (tools/infect_prey.py)
      this.push(d.x + d.y, A.dirFrame(`${sheet}_${moving ? 'walk' : 'idle'}`, d.dir, Math.floor(time * (moving ? 10 : 5) + d.x * 3)), ix, iy);
      walkers.push(this.items.length - 1, this.items.length);
    }
    for (const a of game.animals) {
      if (!vis(isoX(a.x, a.y), isoY(a.x, a.y))) continue;
      const from = this.items.length;
      this.pushAnimal(a, time);
      walkers.push(from, this.items.length);
    }
    // The travelling trader at the stall, with his cart and a crate of goods.
    const trader = game.trader;
    if (trader && vis(isoX(trader.x, trader.y), isoY(trader.x, trader.y))) {
      this.at('prop_log_cart', trader.x - 0.75, trader.y + 0.35, 0);
      this.at('prop_crate', trader.x + 0.55, trader.y - 0.45, 0);
      this.push(trader.x + trader.y, A.dirFrame('char_villager_idle', 0, Math.floor(time * 5)), isoX(trader.x, trader.y), isoY(trader.x, trader.y));
      walkers.push(this.items.length - 1, this.items.length);
    }
    for (const d of this.dying) {
      const ix = isoX(d.x, d.y);
      const iy = isoY(d.x, d.y);
      if (!vis(ix, iy)) continue;
      // The pop: a white flash and a jolt away from the blow, then it swells, wobbling and glowing green from
      // inside, until it bursts (updateEffects: splash). Nothing of the body is left after that.
      const age = time - d.t0;
      const t = clamp01(age / POP_AT);
      const wob = Math.sin(age * 62) * t;
      const swell = 1 + 0.3 * t * t;
      const ang = -d.dir * 0.12 * Math.sin(Math.min(1, age / POP_FLASH) * Math.PI);
      const fr = A.frame(d.frame);
      const sx = d.scale * swell * (1 + 0.07 * wob);
      const sy = d.scale * swell * (1 - 0.06 * wob);
      if (age < POP_FLASH) {
        this.pushRot(d.x + d.y, fr, ix, iy, ang, sx, sy, WHITE, d.flip, 2); // a flat white silhouette
        walkers.push(this.items.length - 1, this.items.length);
        continue;
      }
      this.pushRot(d.x + d.y, fr, ix, iy, ang, sx, sy, rgba(1 - 0.35 * t, 1, 1 - 0.45 * t, 1), d.flip, 0.3 * t);
      this.pushRot(d.x + d.y + 0.001, fr, ix, iy, ang, sx, sy, rgba(0.55, 1, 0.3, 0.55 * t * t), d.flip, 2); // the green glow
      walkers.push(this.items.length - 2, this.items.length);
    }

    if (ghost) {
      const c = ghost.ok ? rgba(0.75, 1, 0.75, 0.75) : rgba(1, 0.55, 0.55, 0.6);
      const [gw, gh] = footprint(ghost.type, !!ghost.flip);
      const fake: Building = { id: -1, type: ghost.type, x: ghost.x, y: ghost.y, w: gw, h: gh, flip: !!ghost.flip, workers: [], residents: [], on: true, temp: 0, built: true, progress: 0, hp: 0, level: 1, out: 0, cooldown: 0 };
      this.pushBuilding(game, fake, time, c, false, true);
    }

    this.walkOverCoal(clutter, walkers);
    this.items.sort((a, b) => a.depth - b.depth);
    for (const it of this.items) {
      if (it.kind === 0) this.batch.draw(it.frame, it.x, it.y, it.scale, it.color, it.emissive, it.flip);
      else if (it.kind === 1) this.batch.drawRotated(it.frame, it.x, it.y, it.angle, it.sx, it.sy, it.color, it.emissive, it.flip);
      else if (it.kind === 2) this.batch.drawCropped(it.frame, it.x, it.y, it.t0, it.t1, 1, it.color, it.emissive);
      else {
        const len = Math.hypot(it.x2 - it.x, it.y2 - it.y);
        this.solidQuad((it.x + it.x2) / 2, (it.y + it.y2) / 2, len + it.th * 0.5, it.th, Math.atan2(it.y2 - it.y, it.x2 - it.x), it.color, 1);
      }
    }
    this.drawn = this.items.length;
    // The hero where a building hides him: his silhouette over it, so you can always see where you are.
    const hero = this.heroGhost as Item[] | null; // set by placeHero during the pass above
    if (hero) this.heroThroughWalls(hero);

    // Watchtower arrows: a dark shaft with a pale tip, on a shallow arc from the platform to the animal.
    for (const ar of this.arrows) {
      const t = clamp01((time - ar.t0) / ARROW_FLIGHT);
      const at = (k: number): [number, number] => {
        const x = ar.x0 + (ar.x1 - ar.x0) * k;
        const y = ar.y0 + (ar.y1 - ar.y0) * k;
        return [isoX(x, y), isoY(x, y, (ar.h0 ?? 2.6) * (1 - k) + 0.4 * k + Math.sin(k * Math.PI) * (ar.h0 ? 0.15 : 0.5))];
      };
      const [ax, ay] = at(Math.max(0, t - 0.16));
      const [bx, by] = at(t);
      const ang = Math.atan2(by - ay, bx - ax);
      const len = Math.hypot(bx - ax, by - ay);
      this.solidQuad((ax + bx) / 2, (ay + by) / 2, len, 1.6, ang, rgba(0.2, 0.14, 0.1, 1));
      this.solidQuad(bx, by, 3, 1.8, ang, rgba(0.92, 0.95, 1, 1), 1);
    }
    // A brute's drum: it tumbles through the air on a high arc and lands on what it was thrown at.
    for (const d of this.drums) {
      const t = clamp01((time - d.t0) / DRUM_FLIGHT);
      const x = d.x0 + (d.x1 - d.x0) * t;
      const y = d.y0 + (d.y1 - d.y0) * t;
      const z = 1.6 * (1 - t) + Math.sin(t * Math.PI) * 2.2;
      this.solidQuad(isoX(x, y), isoY(x, y), 14, 6, 0, rgba(0.2, 0.25, 0.4, 0.2 * (1 - z / 4)));
      this.batch.drawRotated(this.f('fx_drum'), isoX(x, y), isoY(x, y, z), t * 9, 1, 1, WHITE, 0);
    }

    // ---- 3. particles: wood chips, bark, coal, sparks, snow and dust ----
    const puff = A.frames.puff;
    for (const p of this.parts) {
      const t = p.age / p.life;
      const fadeA = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      const px = isoX(p.x, p.y);
      const py = isoY(p.x, p.y, p.z);
      const [r, g, b] = p.color;
      if (p.kind === 'snow' || p.kind === 'dust') {
        const grow = p.kind === 'dust' ? 1 + t * 1.5 : 1;
        this.batch.draw(puff, px, py, p.size * grow, rgba(r, g, b, (p.kind === 'dust' ? 0.5 : 0.9) * fadeA * Math.min(1, t * 8)), 0);
      } else if (p.kind === 'ember') {
        // Yellow-white while hot, cooling to red, shrinking and flickering out.
        const tw = 0.65 + 0.35 * Math.sin(time * 19 + p.rot * 7);
        const sz = p.size * (1 - t * 0.5);
        if (p.color === GREEN_EMBER) this.solidQuad(px, py, sz, sz, p.rot, rgba(0.78 - 0.5 * t, 1 - 0.35 * t, 0.42 - 0.32 * t, fadeA * tw), 1); // the furnace's: lime, cooling to deep green
        else this.solidQuad(px, py, sz, sz, p.rot, rgba(1, 0.85 - 0.55 * t, 0.45 - 0.4 * t, fadeA * tw), 1);
      } else if (p.kind === 'drop') {
        // A drop of sludge in flight: a round bead stretched along its path, a wet glint, its shadow on the snow.
        const vx = (p.vx - p.vy) * 32;
        const vy = (p.vx + p.vy) * 16 - p.vz * 32;
        const sc = p.size / PUFF_DISC;
        this.batch.drawRotated(puff, isoX(p.x, p.y), isoY(p.x, p.y), 0, sc, sc * 0.45, rgba(0.12, 0.25, 0.15, 0.22), 0);
        const ang = Math.atan2(vy, vx);
        const st = 1 + Math.min(0.9, Math.hypot(vx, vy) / 320);
        this.batch.drawRotated(puff, px, py, ang, sc * 1.25 * st, sc * 1.25, rgba(r * 0.55, g * 0.6, b * 0.5, 1), 0.3);
        this.batch.drawRotated(puff, px, py, ang, sc * st, sc, rgba(r, g, b, 1), 0.45);
        this.batch.draw(puff, px - p.size * 0.16, py - p.size * 0.2, sc * 0.35, rgba(0.92, 1, 0.85, 0.9), 0.7);
      } else if (p.kind === 'spark') {
        const len = Math.max(2, Math.hypot(p.vx, p.vy - p.vz) * 2.5);
        this.solidQuad(px, py, len, p.size, Math.atan2((p.vx + p.vy) * 16 - p.vz * 32, (p.vx - p.vy) * 32), rgba(r, g, b, fadeA), 1);
      } else {
        // Ground shadow, then the spinning chip.
        if (p.z > 0.02) this.solidQuad(isoX(p.x, p.y), isoY(p.x, p.y), p.size, p.size * 0.4, 0, rgba(0.2, 0.25, 0.4, 0.18 * fadeA));
        this.solidQuad(px, py, p.size, p.size * 0.55, p.rot, rgba(r, g, b, fadeA));
      }
    }

    // ---- 4. smoke: chimney sheets on homes and the cookhouse, puffs from fires ----
    for (const b of w.buildings.values()) {
      if (!b.built || !(b.type === 'cookhouse' || b.type === 'yurt' || b.type === 'cabin')) continue;
      if (b.residents.length + b.workers.length === 0) continue;
      const ix = isoX(b.x, b.y);
      const iy = isoY(b.x, b.y);
      if (!vis(ix, iy)) continue;
      // The chimney mouth of the frame drawn (a turned building's own mirrored frame carries its own; a runtime mirror flips it).
      const { name, mirror } = this.spriteFor(b);
      const at0 = A.extra[name]?.smoke_at ?? (b.type === 'cabin' ? CABIN_SMOKE : [0, -40]);
      const at = mirror ? mirrorPx(at0, true) : at0;
      const sh = A.sheets.fx_smoke_sheet;
      this.batch.draw(A.frame('fx_smoke_sheet', Math.floor(time * (sh?.fps ?? 10) + b.id * 3) % 12), ix + at[0], iy + at[1], 1, rgba(1, 1, 1, 0.85));
    }
    this.updateSmoke(game, dt);
    for (const p of this.smoke) {
      const t = p.age / p.life;
      const a = Math.sin(Math.PI * t) * p.a;
      this.batch.draw(puff, isoX(p.x, p.y), isoY(p.x, p.y, p.z), p.size * (0.6 + t * 1.4), rgba(0.95, 0.96, 1, a), 0);
    }

    // ---- 5. world markers and progress bars ----
    const bar = (x: number, y: number, t: number, fill: string) => {
      this.batch.draw(A.frames.hp_bg, x - 14, y, 1, WHITE, 1);
      this.batch.drawCropped(A.frame(fill), x - 13, y + 1, 0, t, 1, WHITE, 1);
    };
    // Where the hero is on screen: a marker he stands over goes faint, so it reads as behind him.
    const you = game.hero && !game.hero.inside ? game.hero : null;
    const meX = you ? isoX(lx(you), ly(you)) : NaN;
    const meY = you ? isoY(lx(you), ly(you)) : NaN;
    const pin = (x: number, y: number, z: number, icon: string | null, meat = false) => {
      const bob = Math.sin(time * 3 + x) * 2;
      const px = isoX(x, y) - 12;
      const py = isoY(x, y, z) - 30 + bob;
      const over = px < meX + 14 && px + 24 > meX - 14 && py < meY && py + 30 > meY - 37;
      const c = over ? rgba(1, 1, 1, 0.25) : WHITE;
      this.batch.draw(A.frame('hud_marker_pin'), px, py, 0.5, c, 1);
      // Meat: the same stack of steaks as the food in the stock bar (the user, 2026-11-28), centred in the
      // pin's head (it used to be the pin with a drumstick drawn in, hud_marker_pin_meat).
      if (meat) this.batch.draw(A.frame('item_meat_stack'), px + 12, py + 15, 0.42, c, 1);
      if (icon) this.batch.draw(A.frame(icon), px + 12 - 7, py + 12 - 7, 0.22, c, 1);
    };
    for (const b of w.buildings.values()) {
      if (b.built) continue;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (!vis(isoX(cx, cy), isoY(cx, cy))) continue;
      const z = b.type === 'watchtower' && this.atlas.frames.bld_watchtower ? 5 : b.type === 'campfire' ? 1 : 1.1 + (b.w + b.h) * 0.35;
      pin(cx, cy, z, 'icon_hammer');
      bar(isoX(cx, cy), isoY(cx, cy, z) + 4, b.progress / BUILDINGS[b.type].buildHours, 'hp_fill_green');
    }
    // Damaged buildings show how much of them is left.
    for (const b of w.buildings.values()) {
      const max = maxHp(b);
      if (!b.built || !max || b.hp >= max) continue;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (vis(isoX(cx, cy), isoY(cx, cy))) bar(isoX(cx, cy), isoY(cx, cy, b.type === 'wall' || b.type.startsWith('gate') ? (this.atlas.frames.bld_wall_x ? 1.9 : 1.5) : b.type === 'watchtower' && this.atlas.frames.bld_watchtower ? 4.9 : 2.2), b.hp / max, b.hp / max > 0.5 ? 'hp_fill_yellow' : 'hp_fill_red');
    }
    // The trader: a dollar pin over his head, so you can find him.
    if (trader && vis(isoX(trader.x, trader.y), isoY(trader.x, trader.y))) pin(trader.x, trader.y, 1.75, 'icon_cash');
    // Every animal you can hunt for meat carries the meat pin (a stack of steaks, as in the stock bar), so you can tell food
    // from the mutants at a glance: each deer and moose, and each hare. (The user asked, 2026-11-28; it
    // used to be only the nearest deer, and only when food ran low.) Heights follow the sprites.
    for (const d of game.deer) if (vis(isoX(d.x, d.y), isoY(d.x, d.y))) pin(d.x, d.y, d.moose ? 1.95 : 1.7, null, true);
    for (const a of game.animals) if (a.kind === 'hare' && vis(isoX(a.x, a.y), isoY(a.x, a.y))) pin(a.x, a.y, 0.7, null, true);
    for (const s of game.survivors) {
      // Hunting only: no bar over a fight (the user, 2026-11-30).
      if (!s.alive || s.inside || s.task !== 'Hunting' || s.workProgress <= 0) continue;
      bar(isoX(lx(s), ly(s)), isoY(lx(s), ly(s)) - 50, s.workProgress, 'hp_fill_yellow');
    }
    // A bouncing arrow over whatever E would work on; none over things to smash (the user, 2026-11-30: "don't put
    // arrows when breaking").
    const h0 = game.hero;
    const tgt = game.heroTarget;
    if (h0 && tgt && !h0.task && tgt.kind !== 'smash') {
      const z = tgt.kind === 'chop' ? 2.9 : tgt.kind === 'build' ? 2.2 : tgt.kind === 'mine' ? 0.9 : 1.6;
      const f = A.frame('hud_arrow_down');
      this.batch.draw(f, isoX(tgt.x, tgt.y) - f.w * 0.2, isoY(tgt.x, tgt.y, z) - f.h * 0.4 + Math.abs(Math.sin(time * 5)) * -5, 0.4, WHITE, 1);
    }
    this.batch.flush();

    // ---- 6. additive firelight glows (stronger at night) ----
    const gl = this.gl;
    gl.blendFunc(gl.ONE, gl.ONE);
    const glow = A.frames.glow;
    const k = 0.18 + 0.82 * night;
    const flick = 0.88 + 0.12 * this.fireN(time, 0); // firelight wavers with the flames, not on a steady beat
    const furnace = w.furnace();
    const level = furnace && furnace.built && game.furnaceFuelled ? game.furnaceLevel : 0;
    if (furnace && level > 0) {
      const fx = isoX(furnace.x + 1.5, furnace.y + 1.5);
      const fy = isoY(furnace.x + 1.5, furnace.y + 1.5);
      this.batch.draw(glow, fx, fy - 70, 1.4 + level * 0.3, rgba(0.45, 1, 0.22, (0.12 + 0.4 * k) * flick), 1);
      this.batch.draw(glow, fx, fy - 12, 1.3 + level * 0.25, rgba(0.42, 1, 0.18, 0.45 * k * flick), 1);
      this.batch.draw(glow, fx, fy, 4 + level * 0.8, rgba(0.38, 1, 0.15, 0.22 * k * flick), 1);
    }
    for (const b of w.buildings.values()) {
      const cx = isoX(b.x + b.w / 2, b.y + b.h / 2);
      const cy = isoY(b.x + b.w / 2, b.y + b.h / 2);
      if (!vis(cx, cy) || !b.built) continue;
      if (b.type === 'campfire') { if (game.woodAvailable) this.batch.draw(glow, cx, cy - 10, 1.9, rgba(1, 0.5, 0.15, (0.3 + 0.45 * k) * flick), 1); }
      else if (b.type === 'lamp') this.batch.draw(glow, cx, cy - 34, 1.0, rgba(1, 0.7, 0.3, 0.8 * k * flick), 1);
      else if (b.type === 'mine') {
        const tx = b.x + MINE_TORCH[0];
        const ty = b.y + MINE_TORCH[1];
        this.batch.draw(glow, isoX(tx, ty), isoY(tx, ty) - 34, 0.8, rgba(1, 0.7, 0.3, 0.7 * k * flick), 1);
        // The lantern inside the tunnel mouth.
        this.batch.draw(glow, isoX(b.x + 1.07, b.y + 1.13), isoY(b.x + 1.07, b.y + 1.13) - 25, 0.55, rgba(1, 0.72, 0.32, 0.6 * k * flick), 1);
      }
      else if (b.type === 'heater' && b.on && game.coalAvailable) this.batch.draw(glow, cx, cy - 28, 1.3, rgba(1, 0.5, 0.15, 0.6 * k * flick), 1);
      else if (this.lightsOf(b)) {
        // The redesign's own windows, lamps and beacons (atlas extra lights): homes when someone lives there,
        // workplaces when staffed, the watchtower, gates and storage every night.
        const L = this.lightsOf(b)!;
        const on = { occupied: b.residents.length + b.workers.length > 0, working: b.workers.length > 0, night: true };
        const ix = isoX(b.x, b.y);
        const iy = isoY(b.x, b.y);
        for (const l of L.lights) {
          if (!on[l.when]) continue;
          const c = parseInt(l.color.slice(1), 16);
          this.batch.draw(glow, ix + (L.mirror ? -l.at[0] : l.at[0]), iy + l.at[1], l.r / 64, rgba(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255, Math.min(1, l.a * 1.6) * k * flick), 1);
        }
      }
      else if (BUILDING_SPRITE[b.type] && b.type !== 'watchtower' && b.type !== 'meatrack' && b.type !== 'sawmill') {
        const occupied = b.residents.length + b.workers.length > 0;
        if (occupied) this.batch.draw(glow, cx, cy - 22, 1.5, rgba(1, 0.65, 0.25, 0.4 * k), 1);
      }
    }
    for (const p of this.parts) if (p.kind === 'spark' || p.kind === 'ember') this.batch.draw(glow, isoX(p.x, p.y), isoY(p.x, p.y, p.z), p.kind === 'ember' ? 0.09 : 0.12, (p.color === GREEN_EMBER ? rgbaGreenGlow : rgbaWarmGlow)((p.kind === 'ember' ? 0.45 : 0.6) * (1 - p.age / p.life)), 1);
    this.batch.flush();
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private updateSmoke(game: Game, dt: number): void {
    const wind = game.weather.windDir;
    const ws = 0.4 + game.weather.storm * 1.6;
    for (const p of this.smoke) {
      p.age += dt;
      p.z += dt * 0.9;
      p.x += wind[0] * ws * dt;
      p.y += wind[1] * ws * dt;
    }
    this.smoke = this.smoke.filter((p) => p.age < p.life);
    // Embers rising off the fires: more the hotter the furnace burns.
    this.wind = [game.weather.windDir[0] * ws, game.weather.windDir[1] * ws];
    for (const b of game.world.buildings.values()) {
      if (!b.built) continue;
      const fire = b.type === 'furnace' && game.furnaceLit ? { x: b.x + 1.5, y: b.y + 1.5, z: game.furnaceLevel >= 3 ? 2.7 : 2.4, rate: 1.5 + game.furnaceLevel * 1.2 }
        : b.type === 'campfire' && game.woodAvailable ? { x: b.x + 0.5, y: b.y + 0.5, z: 0.45, rate: 1.8 } : null;
      if (!fire || Math.random() > fire.rate * dt) continue;
      const r = Math.random;
      this.spawn('ember', fire.x + (r() - 0.5) * 0.4, fire.y + (r() - 0.5) * 0.4, fire.z, (r() - 0.5) * 0.4, (r() - 0.5) * 0.4, 0.8 + r() * 0.9, 1.2 + r() * 1.3, 1.4 + r() * 1.6, b.type === 'furnace' ? GREEN_EMBER : [1, 0.8, 0.4]);
    }
    this.smokeTimer += dt;
    if (this.smokeTimer < 0.12 || this.smoke.length > 220) return;
    this.smokeTimer = 0;
    for (const b of game.world.buildings.values()) {
      if (Math.random() > 0.35) continue;
      if (!b.built) continue;
      if (b.type === 'campfire' && game.woodAvailable) {
        this.smoke.push({ x: b.x + 0.5, y: b.y + 0.5, z: 0.9, age: 0, life: 2.2, size: 0.3, a: 0.5 });
      } else if (b.type === 'furnace' && game.furnaceLit) {
        this.smoke.push({ x: b.x + 1.2 + Math.random() * 0.4, y: b.y + 1.2, z: 2.9, age: 0, life: 4, size: 0.7 + game.furnaceLevel * 0.12, a: 0.28 });
      } else if (b.type === 'heater' && b.on && game.coalAvailable) {
        this.smoke.push({ x: b.x + 0.55, y: b.y + 0.45, z: 1.4, age: 0, life: 2, size: 0.35, a: 0.45 });
      }
    }
  }
}

/** Heat-ring radius (tiles) shown around small heat sources. */
const SAFE_RING = { campfire: 3, heater: 2.5 };

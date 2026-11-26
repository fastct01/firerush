import { Camera, isoX, isoY } from '../engine/camera';
import { hash2 } from '../engine/rng';
import { SpriteBatch, rgba, WHITE, type SpriteFrame } from '../engine/spriteBatch';
import { ANIMALS, BUILDINGS, CAMPAIGN, FURNACE_LEVELS, HERO, TICK_DT, Terrain, type BuildingType, type ResourceKey } from '../game/config';
import type { Animal, Game, GameFx, Survivor } from '../game/game';
import { MOBS, TRAIT } from '../game/mobs';
import { DIRECTOR } from '../game/waves';
import { CHUNK, FURNACE_X, FURNACE_Y, maxHp, tileKey, type Building, type Chunk, type World } from '../game/world';
import type { Atlas } from './atlas';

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
}

interface Smoke { x: number; y: number; z: number; age: number; life: number; size: number; a: number }

type PartKind = 'chip' | 'bark' | 'snow' | 'spark' | 'coal' | 'dust';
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
interface StaticEntry { depth: number; frame: string; tx: number; ty: number; tile: number; tree: boolean; decal: boolean; flip: boolean }

interface FallingTree { variant: number; x: number; y: number; dir: number; t0: number; landed: boolean }
/** A felled trunk left lying in the snow for a while. */
interface Log { x: number; y: number; frame: string; t0: number }
/** A killed animal: flinches, topples onto its side away from the hunter, lies still, fades. */
interface Dying { x: number; y: number; dir: number; flip: boolean; t0: number; landed: boolean; frame: string; scale: number }
/** The waves' own effects: a brute's drum in flight (seconds), the pool it leaves, the ice cracking before a worm, the glow on the horizon before an attack. */
const DRUM_FLIGHT = 0.7;
const SLUDGE_LIFE = TRAIT.lob.poolSeconds;
const CRACK_LIFE = TRAIT.burrow.warn;
const GLOW_LIFE = DIRECTOR.glow;
const DIE_FLINCH = 0.07;
const DIE_FALL = 0.2;
const DIE_GONE = 1.8;
const DIE_FADE = 0.45;
const LOG_LIFE = 24;
/** Torch beside the coal mine's tunnel mouth (tiles from the footprint's back corner). */
const MINE_TORCH: [number, number] = [1.62, 1.14];

export interface Ghost {
  type: BuildingType;
  x: number;
  y: number;
  ok: boolean;
}

/** Pine variants in world order (see world.ts TREE_VARIANTS). */
const TREES = ['', 'tree_pine_large', 'tree_pine_medium', 'tree_pine_heavy_snow', 'tree_pine_light_snow', 'tree_pine_small', 'tree_pine_sapling'];

/** One-sprite buildings. */
const BUILDING_SPRITE: Partial<Record<BuildingType, string>> = {
  tent: 'building_tent', yurt: 'building_yurt', cabin: 'building_log_cabin', cookhouse: 'building_cookhouse',
  sawmill: 'building_sawmill', storage: 'building_storage', watchtower: 'building_watchtower', meatrack: 'building_meat_rack',
  greenhouse: 'building_greenhouse',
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

/** Decorations around the first camp (render only; hidden once something is built on the spot). */
const CAMP_DECOR: [string, number, number][] = [
  ['prop_signpost', FURNACE_X - 0.6, FURNACE_Y + 6.4],
  ['prop_chopping_block', FURNACE_X + 6.8, FURNACE_Y + 3.0], // beside the wood pallet, where the logs are dealt with
  ['prop_crate', FURNACE_X - 2.4, FURNACE_Y + 3.6],
  ['prop_crate_stack', FURNACE_X - 3.3, FURNACE_Y + 4.7],
  ['prop_barrel', FURNACE_X - 1.6, FURNACE_Y + 5.4],
  ['prop_plank_stack', FURNACE_X + 5.4, FURNACE_Y + 3.4],
  // What is left of whoever camped here before.
  ['ruin_shack', FURNACE_X - 6.4, FURNACE_Y - 2.6],
  ['ruin_fence', FURNACE_X - 4.4, FURNACE_Y - 4.6],
  ['ruin_cart', FURNACE_X + 9.4, FURNACE_Y + 7.6],
  ['ruin_crates', FURNACE_X + 8.6, FURNACE_Y - 1.4],
];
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
  onLand: () => void = () => {};
  /** A felled tree hits the ground. */
  onTreeLand: () => void = () => {};
  /** Called on every footstep: `cover` = snow on the ground 0..1, `deep` = loose snow, `packed` = trodden path. */
  onStep: (s: Survivor, cover: number, deep: number, packed: number) => void = () => {};
  drawn = 0;

  constructor(private gl: WebGL2RenderingContext, private batch: SpriteBatch, private atlas: Atlas) {}

  private f(name: string, i?: number): SpriteFrame { return this.atlas.frame(name, i); }

  private item(depth: number, frame: SpriteFrame, x: number, y: number): Item {
    const it = this.pool.pop() ?? ({} as Item);
    it.depth = depth; it.kind = 0; it.frame = frame; it.x = x; it.y = y; it.scale = 1; it.color = WHITE; it.emissive = 0; it.flip = false;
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
    const add = (frame: string, tx: number, ty: number, depth: number, tile: number, tree = false, decal = false, flip = false) =>
      list.push({ frame, tx, ty, depth, tile, tree, decal, flip });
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
          if (h > 0.72) add('prop_coal_pile', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.6, key, false, false, h > 0.86);
          else if (h > 0.3) add('item_coal', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.5, key, false, false, h > 0.5);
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
        if (r > 11 && wreck > 0.9972) { add(RUINS[Math.floor(hash2(x, y, 13) * RUINS.length)], x + 0.5, y + 0.5, x + y + 1, key, false, false, h > 0.5); continue; }
        if (near(x, y, Terrain.Ice) && h > 0.9) add('ice_crystal', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.8, key, false, false, h > 0.95);
        else if (r > 8 && h > 0.982) add('bush_snowy', x + 0.5 + jx, y + 0.5 + jy, x + y + 1, key, false, false, h > 0.991);
        else if (r > 6 && h > 0.97) add('snow_pile', x + 0.5 + jx, y + 0.5 + jy, x + y + 0.7, key);
        else if (forest && h > 0.955) add(h > 0.962 ? 'log_single_x' : 'log_single_y', x + 0.5, y + 0.5, x + y + 0.8, key);
      }
    for (const [name, dx, dy] of CAMP_DECOR) {
      const tx = Math.floor(dx);
      const ty = Math.floor(dy);
      if (tx < x0 || ty < y0 || tx >= x0 + CHUNK || ty >= y0 + CHUNK) continue;
      if (c.occ[(ty - y0) * CHUNK + (tx - x0)] || w.treeAt(tx, ty)) continue;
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
        this.dying.push({ x: fx.x, y: fx.y, dir: screenDir, flip: facesLeft(fx.dir ?? 7), t0: time, landed: false, frame: fx.sprite ?? `animal_${kind}`, scale });
        // The blow lands: a spray of blood away from the hunter that settles on the snow (green sludge from a mutant).
        this.blood(fx.x, fx.y, dx, dy, kind === 'hare' ? 5 : Math.round(10 * scale), kind !== 'hare' && kind !== 'deer');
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
      const g = p.kind === 'snow' ? 0.35 : p.kind === 'dust' ? -0.6 : p.kind === 'spark' ? 9 : 13;
      p.vz -= g * dt;
      if (p.kind === 'snow' || p.kind === 'dust') { p.vx *= 1 - dt * 1.5; p.vy *= 1 - dt * 1.5; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.vr * dt;
      if (p.z <= 0) {
        if (p.kind === 'spark' || p.kind === 'snow') { p.age = p.life; continue; }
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
      if (!d.landed && time - d.t0 >= DIE_FLINCH + DIE_FALL) {
        d.landed = true;
        this.shake = Math.max(this.shake, 3.2);
        for (let i = 0; i < 12; i++) {
          this.spawn('snow', d.x + (Math.random() - 0.5) * 0.9, d.y + (Math.random() - 0.5) * 0.9, 0.1, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4,
            0.8 + Math.random() * 1.2, 0.2 + Math.random() * 0.2, 0.8 + Math.random() * 0.6, [1, 1, 1]);
        }
        this.onLand();
      }
    }
    this.dying = this.dying.filter((d) => time - d.t0 < DIE_GONE);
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
    const deep = this.snowDepth(s, trail);
    // Boots sink into fresh snow.
    const iy = isoY(x, y) + deep * 2.5;
    const depth = x + y;
    // Each step: report it (footstep crunch) with how much loose snow is under the boot.
    if (s.state === 'walking') {
      const step = Math.floor(s.walkPhase / 2);
      if (this.lastStep.get(s.id) !== step) {
        this.lastStep.set(s.id, step);
        this.onStep(s, snowCover(s.temp), deep, trail);
        // Running kicks up a little snow behind each stride.
        if (s.running && snowCover(s.temp) > 0.3) {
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
    // Every blow with the axe (a tree, coal, a deer, a wolf) is the spin, a full circle a blow (pushSpin,
    // which also draws the pack, on the turning body). Building keeps the hammer sheet below.
    const spin = working && isHero && !s.task.startsWith('Build');
    // The stack stays on their back while they work, so each new log lands there straight away.
    if (working && !spin && s.woodStack + s.meatStack > 0) this.pushBackpack(s, ix, iy, depth, false);
    if (spin) {
      // One tool for everything: trees, coal, deer, and whatever comes out of the forest for you.
      const cycle = s.task === 'Chopping' || s.task === 'Swinging' ? game.chopSeconds : s.task === 'Mining coal' ? HERO.mineSeconds
        : s.task === 'Fighting' ? game.fightSeconds : s.task === 'Hunting' && game.heroTarget?.kind === 'hare' ? ANIMALS.hare.huntSeconds : HERO.huntSeconds;
      const p = Math.min(0.999, (s.workT + alpha * TICK_DT) / cycle);
      // The circle ends on the target: aim at it exactly, not just along one of the eight facings.
      const t = game.heroTarget;
      const dx = t ? t.x - x : 0;
      const dy = t ? t.y - y : 0;
      const aim = t && Math.hypot(dx, dy) > 0.05 ? Math.atan2((dx + dy) * 0.5, dx - dy) : Math.PI / 2 + (s.dir * Math.PI) / 4;
      this.pushSpin(s, x, y, ix, iy, depth, p, hold, time, tint, game.armed.axe, aim);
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
      const sheet = spear ? `char_${who === 'hero' ? 'hero' : 'hunter'}_thrust` : `char_${who === 'villager' ? 'survivor' : who}_work`;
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
  private pushSpin(s: Survivor, wx: number, wy: number, ix: number, iy: number, depth: number, p: number, hold: boolean, time: number, tint: number, axeTier: number, aim: number): void {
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

    // Loose snow thrown up along the circle (tiles: half a tile is HX px across, HY px down).
    if (speed > 0.45 && snowCover(s.temp) > 0.3 && Math.random() < 0.55) {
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
      // Odd rows run the other way, as in a stacked woodpile.
      const f = this.f(row % 2 === 0 ? 'log_single_x' : 'log_single_y');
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
    if (a.kind === 'hare') { this.push(depth, anim('animal_hare', 1), ix, isoY(a.x, a.y)); return; }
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
  private pushFirebox(game: Game, b: Building, ix: number, iy: number, depth: number, level: number, time: number): void {
    const [x0, y0, x1, y1] = this.atlas.extra.building_furnace_lit_nofire?.door ?? [-14, 37.5, 14, 57.3];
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
    this.push(next(), this.f('glow'), cx, sill - 3, 0.2 + level * 0.03, rgba(1, 0.4, 0.08, 0.8 * flick(0)), 1);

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
    if (level >= 3) this.push(next(), this.f('fx_flame_large_sheet', Math.floor(time * 12 + 5) % 12), cx, sill - 2, 0.05 + level * 0.012, WHITE, 1);
    logs.forEach((g, i) => {
      if (g.falling) return;
      const fl = Math.sin(Math.PI * Math.min(0.97, g.p * 0.9 + 0.12));
      const s = (coal ? 0.09 : 0.12) + level * 0.02;
      this.push(next(), this.f('fx_flame_small_sheet', Math.floor(time * 12 + i * 5) % 12), g.x + (g.flip ? 1 : -1), g.y - 1.5, s * (0.45 + 0.55 * fl), WHITE, 1, g.flip);
    });
    // The ember bed along the sill: a glowing band with sparkling coals.
    const glow = this.f('glow');
    this.pushLine(next(), cx - hw, sill - 0.6, cx + hw, sill - 0.6, 1.6, rgba(0.75, 0.2, 0.04));
    this.pushRot(next(), glow, cx, sill - 1.4, 0, (hw * 2 + 6) / glow.w, 7 / glow.h, rgba(1, 0.45, 0.08, 0.95 * flick(3)), false, 1);
    for (let k = 0; k < 6; k++) {
      const ex = cx - hw + 3 + ((k * 4.7 + 1.3) % (hw * 2 - 6));
      this.push(next(), glow, ex, sill - 1.2, 0.035, rgba(1, 0.85, 0.45, Math.max(0, Math.sin(time * (3 + k) + k * 1.9))), 1);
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
      this.push(next(), this.f(name), g.x, y, s, rgba(1, 0.36, 0.06, (0.12 + 0.6 * char) * fade * flick(i + 4)), 1, g.flip);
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
    const sprite = BUILDING_SPRITE[b.type];
    if (sprite) {
      this.push(depth, this.f(sprite), ix, iy, 1, tint);
      return;
    }
    switch (b.type) {
      case 'furnace': {
        const level = built && !ghost && game.furnaceFuelled ? game.furnaceLevel : 0;
        if (ghost) this.push(depth, this.f('building_furnace_lit'), ix, iy, 1, tint);
        else if (!level) this.push(depth, this.f('building_furnace_cold'), ix, iy, 1, tint);
        else if (level <= 2) this.push(depth, anim('building_furnace_lit_sheet', 12), ix, iy, 1, tint, 0.35);
        else {
          // Roaring: the bare furnace with a separate, bigger flame on top.
          this.push(depth, this.f('building_furnace_lit_nofire'), ix, iy, 1, tint, 0.25);
          const at = this.atlas.extra.building_furnace_lit_nofire?.fire_at ?? [0, -14];
          this.push(depth + 0.01, anim('fx_flame_large_sheet', 12), ix + at[0], iy + at[1], 0.85 + (level - 3) * 0.14, WHITE, 1);
        }
        if (level) this.pushFirebox(game, b, ix, iy, depth, level, time);
        else this.fuelDay = -1;
        if (built && !ghost && game.grill > 0) this.pushGrill(game, x, y, time, tint);
        break;
      }
      case 'campfire': {
        const lit = built && !ghost && game.woodAvailable;
        this.at(lit ? anim('fx_campfire_sheet', 12, b.id) : this.f('fx_campfire_cold'), x + 0.5, y + 0.5, 0, tint, lit ? 0.6 : 0);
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
        if (b.type === 'gate') this.at(name, x, y + 0.5, 1, tint);
        else this.at(name, x + 0.5, y, 1, tint);
        break;
      }
      case 'watchtower': break;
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
      const def = BUILDINGS[ghost.type];
      heatRing(ghost.type, ghost.x + def.w / 2, ghost.y + def.h / 2, 0.7);
      this.decalRect(def.w * def.h <= 1 ? 'zone_build_plot_1x1' : def.w * def.h <= 4 ? 'zone_build_plot_2x2' : 'zone_build_plot_3x3', ghost.x, ghost.y, def.w, def.h,
        ghost.ok ? rgba(0.75, 1, 0.75, 0.9) : rgba(1, 0.55, 0.55, 0.9));
    }
    // The villager you control stands on a pulsing ring.
    if (me) this.ring('zone_select_ring', lx(me), ly(me), 0.55, rgba(1, 1, 1, 0.65 + 0.3 * Math.sin(time * 4)), 0.6);
    for (const a of game.animals) if (a.state === 'attack' && !a.mob?.under && vis(isoX(a.x, a.y), isoY(a.x, a.y))) this.ring('zone_attack_ring', a.x, a.y, 1.1 * (a.mob?.scale ?? 1), rgba(1, 0.5, 0.5, 0.8), 0.5);
    // What the mutants leave on the ground: the cold pools of the brutes' drums, and the ice cracking where a worm is about to come up.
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
      this.pushBuilding(game, b, time, tint, false);
      if (!b.built) continue;
      // People at work in the open-air workplaces.
      const inside = b.workers.filter((id) => game.survivors.some((s) => s.id === id && s.inside === b.id)).length;
      if (!inside) continue;
      const spot = (sheet: string, dir: number, tx: number, ty: number, fps: number, n: number, k: number) =>
        this.push(tx + ty, A.dirFrame(sheet, dir, Math.floor(time * fps + k * 2.5) % n), isoX(tx, ty), isoY(tx, ty));
      if (b.type === 'sawmill') {
        spot('char_lumberjack_work', 6, b.x + 2.55, b.y + 1.45, 9, 6, 0);
        if (inside > 1) spot('char_lumberjack_carry', 7, b.x + 0.5, b.y + 1.75, 10, 8, 1);
      } else if (b.type === 'mine') {
        spot('char_survivor_work', 5, b.x + 0.45, b.y + 1.4, 8, 6, 0);
        if (inside > 2) spot('char_villager_carry', 0, b.x + 1.6, b.y + 1.6, 10, 8, 1);
      } else if (b.type === 'meatrack') spot('char_hunter_idle', 7, b.x + 1.7, b.y + 0.8, 5, 4, 0);
      else if (b.type === 'storage') spot('char_villager_carry', 0, b.x + 2.6, b.y + 3.25, 10, 8, 0);
    }

    // Survivors outdoors (positions interpolated between simulation ticks).
    for (const s of game.survivors) {
      if (!s.alive || s.inside) continue;
      const x = lx(s);
      const y = ly(s);
      if (!vis(isoX(x, y), isoY(x, y))) continue;
      this.pushSurvivor(game, s, x, y, time, s === game.hero, alpha, game.trails.sample(x, y));
    }
    for (const d of game.deer) {
      const ix = isoX(d.x, d.y);
      const iy = isoY(d.x, d.y);
      if (!vis(ix, iy)) continue;
      const moving = Math.hypot(d.tx - d.x, d.ty - d.y) > 0.05 && d.wait <= 0;
      this.push(d.x + d.y, A.dirFrame(moving ? 'animal_deer_walk' : 'animal_deer_idle', d.dir, Math.floor(time * (moving ? 10 : 5) + d.x * 3)), ix, iy);
    }
    for (const a of game.animals) if (vis(isoX(a.x, a.y), isoY(a.x, a.y))) this.pushAnimal(a, time);
    // The travelling trader at the stall, with his cart and a crate of goods.
    const trader = game.trader;
    if (trader && vis(isoX(trader.x, trader.y), isoY(trader.x, trader.y))) {
      this.at('prop_log_cart', trader.x - 0.75, trader.y + 0.35, 0);
      this.at('prop_crate', trader.x + 0.55, trader.y - 0.45, 0);
      this.push(trader.x + trader.y, A.dirFrame('char_villager_idle', 0, Math.floor(time * 5)), isoX(trader.x, trader.y), isoY(trader.x, trader.y));
    }
    for (const d of this.dying) {
      const ix = isoX(d.x, d.y);
      const iy = isoY(d.x, d.y);
      if (!vis(ix, iy)) continue;
      const age = time - d.t0;
      let ang: number;
      let lift = 0;
      if (age < DIE_FLINCH) {
        // Hit: rears up away from the spear.
        const t = age / DIE_FLINCH;
        ang = -d.dir * 0.22 * Math.sin(t * Math.PI);
        lift = -3 * Math.sin(t * Math.PI);
      } else if (age < DIE_FLINCH + DIE_FALL) {
        // Legs buckle and it keels over onto its side.
        ang = d.dir * 1.45 * ((age - DIE_FLINCH) / DIE_FALL) ** 2.2;
      } else {
        // A small bounce on the snow, then a last twitch.
        const t = age - DIE_FLINCH - DIE_FALL;
        ang = d.dir * (1.45 - 0.08 * Math.sin(t * 40) * Math.exp(-t * 14) + (t > 0.3 && t < 0.4 ? 0.03 * Math.sin((t - 0.3) * 62) : 0));
      }
      const a = clamp01(age > DIE_GONE - DIE_FADE ? (DIE_GONE - age) / DIE_FADE : 1);
      this.pushRot(d.x + d.y, A.frame(d.frame), ix, iy + lift, ang, d.scale, d.scale, rgba(1, 1, 1, a), d.flip);
    }

    if (ghost) {
      const c = ghost.ok ? rgba(0.75, 1, 0.75, 0.75) : rgba(1, 0.55, 0.55, 0.6);
      const def = BUILDINGS[ghost.type];
      const fake: Building = { id: -1, type: ghost.type, x: ghost.x, y: ghost.y, w: def.w, h: def.h, workers: [], residents: [], on: true, temp: 0, built: true, progress: 0, hp: 0, level: 1, out: 0, cooldown: 0 };
      this.pushBuilding(game, fake, time, c, false, true);
    }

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
      const at = b.type === 'cabin' ? CABIN_SMOKE : A.extra[BUILDING_SPRITE[b.type]!]?.smoke_at ?? [0, -40];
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
    const pin = (x: number, y: number, z: number, icon: string | null, meat = false) => {
      const bob = Math.sin(time * 3 + x) * 2;
      const px = isoX(x, y) - 12;
      const py = isoY(x, y, z) - 30 + bob;
      this.batch.draw(A.frame(meat ? 'hud_marker_pin_meat' : 'hud_marker_pin'), px, py, 0.5, WHITE, 1);
      if (icon) this.batch.draw(A.frame(icon), px + 12 - 7, py + 12 - 7, 0.22, WHITE, 1);
    };
    for (const b of w.buildings.values()) {
      if (b.built) continue;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (!vis(isoX(cx, cy), isoY(cx, cy))) continue;
      const z = 1.1 + (b.w + b.h) * 0.35;
      pin(cx, cy, z, 'icon_hammer');
      bar(isoX(cx, cy), isoY(cx, cy, z) + 4, b.progress / BUILDINGS[b.type].buildHours, 'hp_fill_green');
    }
    // Damaged buildings show how much of them is left.
    for (const b of w.buildings.values()) {
      const max = maxHp(b);
      if (!b.built || !max || b.hp >= max) continue;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (vis(isoX(cx, cy), isoY(cx, cy))) bar(isoX(cx, cy), isoY(cx, cy, b.type === 'wall' || b.type.startsWith('gate') ? 1.5 : 2.2), b.hp / max, b.hp / max > 0.5 ? 'hp_fill_yellow' : 'hp_fill_red');
    }
    // The trader: a dollar pin over his head, so you can find him.
    if (trader && vis(isoX(trader.x, trader.y), isoY(trader.x, trader.y))) pin(trader.x, trader.y, 1.75, 'icon_cash');
    // Hungry? A meat pin over the nearest deer.
    const h0 = game.hero;
    if (h0 && game.resources.food < Math.max(4, game.alive.length * 2)) {
      let best = Infinity;
      let deer: { x: number; y: number } | null = null;
      for (const d of game.deer) { const dd = Math.hypot(d.x - h0.x, d.y - h0.y); if (dd < best && dd > 2) { best = dd; deer = d; } }
      if (deer && best < 30) pin(deer.x, deer.y, 1.7, null, true);
    }
    for (const s of game.survivors) {
      if (!s.alive || s.inside || (s.task !== 'Hunting' && s.task !== 'Fighting') || s.workProgress <= 0) continue;
      bar(isoX(lx(s), ly(s)), isoY(lx(s), ly(s)) - 50, s.workProgress, 'hp_fill_yellow');
    }
    // A bouncing arrow over whatever E would work on.
    const tgt = game.heroTarget;
    if (h0 && tgt && !h0.task) {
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
    const flick = 0.92 + 0.08 * Math.sin(time * 13) * Math.sin(time * 7.3);
    const furnace = w.furnace();
    const level = furnace && furnace.built && game.furnaceFuelled ? game.furnaceLevel : 0;
    if (furnace && level > 0) {
      const fx = isoX(furnace.x + 1.5, furnace.y + 1.5);
      const fy = isoY(furnace.x + 1.5, furnace.y + 1.5);
      this.batch.draw(glow, fx, fy - 70, 1.4 + level * 0.3, rgba(1, 0.55, 0.2, (0.12 + 0.4 * k) * flick), 1);
      this.batch.draw(glow, fx, fy - 12, 1.3 + level * 0.25, rgba(1, 0.5, 0.15, 0.45 * k * flick), 1);
      this.batch.draw(glow, fx, fy, 4 + level * 0.8, rgba(1, 0.45, 0.12, 0.22 * k * flick), 1);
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
      else if (BUILDING_SPRITE[b.type] && b.type !== 'watchtower' && b.type !== 'meatrack' && b.type !== 'sawmill') {
        const occupied = b.residents.length + b.workers.length > 0;
        if (occupied) this.batch.draw(glow, cx, cy - 22, 1.5, rgba(1, 0.65, 0.25, 0.4 * k), 1);
      }
    }
    for (const p of this.parts) if (p.kind === 'spark') this.batch.draw(glow, isoX(p.x, p.y), isoY(p.x, p.y, p.z), 0.12, rgba(1, 0.6, 0.2, 0.6 * (1 - p.age / p.life)), 1);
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

import { hash2, valueNoise } from '../engine/rng';
import { DEFENCE_TYPES, BUILDINGS, FOREST, MAP_H, MAP_W, TICK_HZ, Terrain, levelFactor, type BuildingType } from './config';
import { hpAt } from './defences';
import { doorOpen, flipOf, footprint } from './orient';

export interface Building {
  id: number;
  type: BuildingType;
  /** Top-left tile of the footprint. */
  x: number;
  y: number;
  /** Footprint as placed: h x w of the type's when flipped. */
  w: number;
  h: number;
  /**
   * Turned while placing (types with BuildingDef.turns only): mirrored across the x = y diagonal through its back
   * corner, so w and h are the type's swapped and its door is on the other front face (orient.ts). Absent: as drawn.
   */
  flip?: boolean;
  /** Survivor ids working here / living here. */
  workers: number[];
  residents: number[];
  /** Heaters can be switched on and off. */
  on: boolean;
  /** Last probed interior temperature. */
  temp: number;
  /** False while it is a construction site. */
  built: boolean;
  /** Construction labour done so far (worker-hours). */
  progress: number;
  /** Health left (see maxHp); wolves and bears wear it down, repairs restore it. */
  hp: number;
  /** Upgrade level, 1..MAX_LEVEL. */
  level: number;
  /** Output since the last "+5" pop-up (workplaces), and seconds until a tower's next shot. */
  out: number;
  cooldown: number;
}

/** Full health of a building at its level (0 for flat things that cannot be attacked). */
export function maxHp(b: Building): number {
  // Palisades and gates gain health by the defences' law (10% a level, without end); towers keep theirs.
  const d = DEFENCE_TYPES[b.type];
  if (d) return Math.round(hpAt(d, b.level));
  return Math.round((BUILDINGS[b.type].hp ?? 0) * levelFactor(b.level));
}

export type Scenario = 'solo' | 'settlement';

export const FURNACE_X = 31;
export const FURNACE_Y = 31;
/** Centre of the starting clearing. */
export const SPAWN_X = FURNACE_X + 1.5;
export const SPAWN_Y = FURNACE_Y + 1.5;

/** Chunk edge in tiles (a power of two so negative coordinates work with >> and &). */
export const CHUNK = 16;
const SHIFT = 4;
const MASK = CHUNK - 1;
const OFF = 32768;
/** Pine variants: large, medium, heavy snow, light snow, small, sapling. */
export const TREE_VARIANTS = 6;

/** Collision radius (tiles) of each wilderness ruin, in the renderer's order: shack, crates, cart, crates, fence, fence. */
const RUIN_RADIUS = [0.8, 0.45, 0.55, 0.45, 0.4, 0.4];
/** The wilderness ruins' sprites, in the renderer's order (scene.ts RUINS), picked the same way as RUIN_RADIUS. */
export const RUIN_KINDS = ['ruin_shack', 'ruin_crates', 'ruin_cart', 'ruin_crates', 'ruin_fence', 'ruin_fence'] as const;
/**
 * The wrecks of the older camp around the furnace (same spots as the renderer's CAMP_DECOR):
 * [x, y, radius, sprite]. The hero bumps into their measured bodies (bodies.ts RUIN_BODIES) at (x, y).
 */
export const CAMP_RUINS: readonly (readonly [number, number, number, string])[] = [
  [FURNACE_X - 6.4, FURNACE_Y - 2.6, 0.8, 'ruin_shack'],
  [FURNACE_X - 4.4, FURNACE_Y - 4.6, 0.4, 'ruin_fence'],
  [FURNACE_X + 9.4, FURNACE_Y + 7.6, 0.55, 'ruin_cart'],
  [FURNACE_X + 8.6, FURNACE_Y - 1.4, 0.45, 'ruin_crates'],
];

/**
 * Decorations around the first camp, drawn by the renderer (hidden once something is built on the spot or a tree
 * grows there): [sprite, x, y]. The wrecks among them are CAMP_RUINS too (solid); the rest you walk past.
 */
export const CAMP_DECOR: readonly (readonly [string, number, number])[] = [
  ['prop_signpost', FURNACE_X - 0.6, FURNACE_Y + 6.4],
  ['prop_chopping_block', FURNACE_X + 6.8, FURNACE_Y + 3.0], // beside the Wood Storage, where the logs are dealt with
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

/**
 * What the hero can smash with the axe (campaign; the user, 2026-11-30: "make that I can destroy the wooden signs and
 * barrels, also metal boxes"): how many blows it takes, how far its body reaches from where it stands (tiles), and
 * what it is made of (0 wood, 1 steel, 2 the waste drum), for the chips and the sound. The camp's crates, sign and drum,
 * and every crate pile among the ruins.
 */
export const BREAKABLE: Readonly<Record<string, { hits: number; size: number; mat: 0 | 1 | 2; name: string }>> = {
  prop_signpost: { hits: 2, size: 0.3, mat: 0, name: 'sign' },
  prop_barrel: { hits: 3, size: 0.35, mat: 2, name: 'waste drum' },
  prop_crate: { hits: 3, size: 0.45, mat: 1, name: 'crate' },
  prop_crate_stack: { hits: 4, size: 0.7, mat: 1, name: 'crates' },
  ruin_crates: { hits: 4, size: 0.75, mat: 1, name: 'crates' },
};
/** The name a smashable thing standing at (x, y) goes by in World.broken / World.dents. */
export function propId(x: number, y: number): string { return `${Math.round(x * 100)},${Math.round(y * 100)}`; }

/** A unique number for a tile of the endless world. */
export function tileKey(x: number, y: number): number { return (x + OFF) * 65536 + (y + OFF); }

/** A 16x16-tile piece of the endless world, generated the first time anything looks at it. */
export class Chunk {
  readonly terrain = new Uint8Array(CHUNK * CHUNK);
  /** 0 = no tree, otherwise tree variant 1..TREE_VARIANTS. */
  readonly trees = new Uint8Array(CHUNK * CHUNK);
  /** Logs already cut from each tree. */
  readonly chops = new Uint8Array(CHUNK * CHUNK);
  /** Felled trees leave stumps (decoration only). */
  readonly stumps = new Uint8Array(CHUNK * CHUNK);
  /** Building id occupying the tile, or 0. */
  readonly occ = new Int32Array(CHUNK * CHUNK);
  /** Bumped on every change, so renderers can cache per chunk. */
  version = 0;
  constructor(readonly cx: number, readonly cy: number) {}
}

/** Landmark coal seams near the start, so every world has reachable coal (and benchmarks stay comparable). */
const SEAMS: [number, number, number][] = [
  [43, 15, 2.6],
  [16, 47, 2.2],
  [13, 19, 2.0],
];

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
function fbm(x: number, y: number, seed: number): number {
  return valueNoise(x, y, seed) * 0.55 + valueNoise(x * 2.03, y * 2.03, seed + 1) * 0.3 + valueNoise(x * 4.1, y * 4.1, seed + 2) * 0.15;
}

/**
 * Endless, procedurally generated world (Minecraft-style): terrain is a pure function
 * of the seed and tile position, so chunks are generated lazily, in any order, as
 * the player explores. Only the settlement zone (the original 64x64 area around
 * the camp) is simulated for heat and can be built on.
 */
export class World {
  /** Settlement zone: heat is simulated here and buildings may be placed. */
  readonly zoneX0 = 0;
  readonly zoneY0 = 0;
  readonly w = MAP_W;
  readonly h = MAP_H;
  seed = 1;
  private chunks = new Map<number, Chunk>();
  private lastKey = NaN;
  private lastChunk: Chunk | null = null;
  buildings = new Map<number, Building>();
  private nextId = 1;
  /** Incremented whenever passability / occupancy changes (invalidates flow fields). */
  version = 0;
  /** Incremented when trees or stumps change. */
  decorVersion = 0;
  /** The campaign's forest is thicker than the benchmark's, and grows back where it was felled. */
  private lush = false;
  /**
   * Doors count (the campaign): a building people go into needs a walkable tile outside its door to be placed, and
   * villagers go in and come out there (orient.ts). Off in the settlement benchmark, which must not change.
   */
  doors = false;
  /** Tiles waiting to grow: [x, y, tick the current stage began (-1 = not stamped yet)]. */
  private regrowing: Array<[number, number, number]> = [];
  /** Props and ruins the hero has smashed (propId of where each stood), and the blows the others have taken so far. */
  readonly broken = new Set<string>();
  readonly dents = new Map<string, number>();

  /** One more blow on the smashable thing at (x, y); true when that one broke it (it is gone, and walkable). */
  hitProp(kind: string, x: number, y: number): boolean {
    const id = propId(x, y);
    const n = (this.dents.get(id) ?? 0) + 1;
    if (n < (BREAKABLE[kind]?.hits ?? 1)) { this.dents.set(id, n); return false; }
    this.dents.delete(id);
    this.broken.add(id);
    this.chunkAt(Math.floor(x), Math.floor(y)).version++; // the renderer's static list of that piece of the world
    this.version++; // flow fields: a wilderness pile was a wall
    return true;
  }

  get chunkCount(): number { return this.chunks.size; }

  /** The chunk containing tile (x, y), generated on first access. */
  chunkAt(x: number, y: number): Chunk {
    const cx = x >> SHIFT;
    const cy = y >> SHIFT;
    return this.chunk(cx, cy);
  }

  chunk(cx: number, cy: number): Chunk {
    const key = (cx + OFF) * 65536 + (cy + OFF);
    if (key === this.lastKey) return this.lastChunk!;
    let c = this.chunks.get(key);
    if (!c) {
      c = new Chunk(cx, cy);
      this.generateChunk(c);
      this.chunks.set(key, c);
    }
    this.lastKey = key;
    this.lastChunk = c;
    return c;
  }

  /** A unique number for a tile (used to refer to trees, coal tiles…). */
  tileKey(x: number, y: number): number { return tileKey(x, y); }
  keyX(k: number): number { return Math.floor(k / 65536) - OFF; }
  keyY(k: number): number { return (k % 65536) - OFF; }

  private li(x: number, y: number): number { return ((y & MASK) << SHIFT) | (x & MASK); }

  terrainAt(x: number, y: number): number { return this.chunkAt(x, y).terrain[this.li(x, y)]; }
  treeAt(x: number, y: number): number { return this.chunkAt(x, y).trees[this.li(x, y)]; }
  stumpAt(x: number, y: number): number { return this.chunkAt(x, y).stumps[this.li(x, y)]; }
  occAt(x: number, y: number): number { return this.chunkAt(x, y).occ[this.li(x, y)]; }

  private setOcc(x: number, y: number, id: number): void {
    const c = this.chunkAt(x, y);
    c.occ[this.li(x, y)] = id;
    c.version++;
  }

  /** The endless world has no edges. */
  inBounds(_x: number, _y: number): boolean { return true; }

  inZone(x: number, y: number): boolean {
    return x >= this.zoneX0 && y >= this.zoneY0 && x < this.zoneX0 + this.w && y < this.zoneY0 + this.h;
  }

  passable(x: number, y: number): boolean {
    const c = this.chunkAt(x, y);
    const i = this.li(x, y);
    const t = c.terrain[i];
    if (t === Terrain.Ice || t === Terrain.Rock) return false;
    // Trees block building but survivors can walk through the forest.
    const b = c.occ[i];
    if (b) return !!BUILDINGS[this.buildings.get(b)!.type].passable;
    // The campaign's ruins are solid: you walk round them.
    if (this.lush && this.ruinRadius(x, y)) return false;
    return true;
  }

  /**
   * How wide the ruin on this tile is (its collision radius in tiles), or 0 when there is none.
   * Mirrors the wilderness ruins the renderer scatters (scene.ts chunkStatics: hash 12 picks the
   * tile, hash 13 the kind), so what you see is what you bump into.
   */
  ruinRadius(x: number, y: number): number {
    const c = this.chunkAt(x, y);
    const i = this.li(x, y);
    if (c.terrain[i] !== Terrain.Snow || c.occ[i] || c.trees[i] || c.stumps[i]) return 0;
    if (Math.hypot(x + 0.5 - SPAWN_X, y + 0.5 - SPAWN_Y) <= 11 || hash2(x, y, 12) <= 0.9972) return 0;
    if (this.broken.size && this.broken.has(propId(x + 0.5, y + 0.5))) return 0; // smashed
    return RUIN_RADIUS[Math.floor(hash2(x, y, 13) * RUIN_RADIUS.length)];
  }

  /** The sprite of the wilderness ruin standing on this tile (campaign only; its body is bodies.ts RUIN_BODIES), or null. */
  ruinKind(x: number, y: number): string | null {
    if (!this.lush || !this.ruinRadius(x, y)) return null;
    return RUIN_KINDS[Math.floor(hash2(x, y, 13) * RUIN_KINDS.length)];
  }

  buildingAt(x: number, y: number): Building | undefined {
    const id = this.occAt(x, y);
    return id ? this.buildings.get(id) : undefined;
  }

  furnace(): Building | undefined {
    for (const b of this.buildings.values()) if (b.type === 'furnace') return b;
    return undefined;
  }

  /** The heart of the settlement survivors gather around: the furnace once built, else the oldest campfire. */
  hearth(): Building | undefined {
    const f = this.furnace();
    if (f && f.built) return f;
    for (const b of this.buildings.values()) if (b.type === 'campfire' && b.built) return b;
    return undefined;
  }

  treesNear(cx: number, cy: number, r: number): number {
    let n = 0;
    for (let y = Math.floor(cy - r); y <= cy + r; y++)
      for (let x = Math.floor(cx - r); x <= cx + r; x++)
        if (this.treeAt(x, y) && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) n++;
    return n;
  }

  /** Can a `type` go at (x, y), as drawn or `flip`ped (orient.ts; ignored for types that do not turn)? */
  canPlace(type: BuildingType, x: number, y: number, flip = false): { ok: boolean; reason?: string } {
    const def = BUILDINGS[type];
    if (def.unique && [...this.buildings.values()].some((b) => b.type === type)) return { ok: false, reason: `Only one ${def.name}` };
    const [W, H] = footprint(type, flip);
    let coal = 0;
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const tx = x + i;
        const ty = y + j;
        if (!this.inZone(tx, ty)) return { ok: false, reason: 'Too far from the camp: build inside the settlement zone' };
        const t = this.terrainAt(tx, ty);
        if (t === Terrain.Ice) return { ok: false, reason: 'Cannot build on ice' };
        if (t === Terrain.Rock) return { ok: false, reason: 'Cannot build on rock' };
        if (this.occAt(tx, ty)) return { ok: false, reason: 'Occupied' };
        if (this.treeAt(tx, ty)) return { ok: false, reason: 'Trees in the way' };
        if (t === Terrain.Coal) coal++;
      }
    if (def.onCoal && coal < Math.ceil((W * H) / 2)) return { ok: false, reason: 'Must be on a coal seam' };
    const fence = type === 'wall' || def.passable;
    if (!def.onCoal && coal > 0 && !fence) return { ok: false, reason: 'Keep coal seams for mines' };
    // At least one walkable tile must touch the footprint so workers can get in.
    if (!fence) {
      let door = false;
      for (let i = -1; i <= W && !door; i++)
        for (let j = -1; j <= H && !door; j++) {
          const edge = (i === -1 || i === W) !== (j === -1 || j === H);
          if (edge && this.passable(x + i, y + j)) door = true;
        }
      if (!door) return { ok: false, reason: 'No access path' };
    }
    // In the campaign a building people go into needs it at its door (turning it puts the door on the other face).
    if (this.doors && def.door?.enter && !doorOpen(this, type, x, y, flip)) return { ok: false, reason: 'Door blocked: turn it (R)' };
    if (def.needsTrees && this.treesNear(x + W / 2, y + H / 2, 7) < def.needsTrees) return { ok: false, reason: 'Needs forest nearby' };
    return { ok: true };
  }

  /** Put a `type` at (x, y), as drawn or `flip`ped (orient.ts; ignored for types that do not turn). */
  place(type: BuildingType, x: number, y: number, built = true, flip = false): Building {
    const def = BUILDINGS[type];
    const [W, H] = footprint(type, flip);
    const b: Building = {
      id: this.nextId++, type, x, y, w: W, h: H, flip: flipOf(type, flip), workers: [], residents: [], on: true, temp: 0,
      built, progress: built ? def.buildHours : 0, hp: def.hp ?? 0, level: 1, out: 0, cooldown: 0,
    };
    this.buildings.set(b.id, b);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) this.setOcc(x + i, y + j, b.id);
    this.version++;
    return b;
  }

  remove(id: number): Building | undefined {
    const b = this.buildings.get(id);
    if (!b) return undefined;
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) this.setOcc(b.x + i, b.y + j, 0);
    this.buildings.delete(id);
    this.version++;
    return b;
  }

  /** Cut one log from a tree; returns true when the tree falls. */
  chopTree(x: number, y: number, wood: number): boolean {
    const c = this.chunkAt(x, y);
    const i = this.li(x, y);
    if (!c.trees[i]) return false;
    c.chops[i]++;
    if (c.chops[i] >= wood) {
      c.trees[i] = 0;
      c.chops[i] = 0;
      c.stumps[i] = 1;
      c.version++;
      this.decorVersion++;
      if (this.lush) this.regrowing.push([x, y, -1]);
      return true;
    }
    return false;
  }

  /**
   * The forest grows back (campaign only): a stump sprouts a sapling, the sapling becomes a small
   * pine and then a full one. `now` is the game tick.
   */
  regrow(now: number): void {
    if (!this.regrowing.length) return;
    const stage = FOREST.regrowSeconds * TICK_HZ;
    let changed = false;
    this.regrowing = this.regrowing.filter((e) => {
      const [x, y] = e;
      if (e[2] < 0) { e[2] = now; return true; }
      if (now - e[2] < stage) return true;
      const c = this.chunkAt(x, y);
      const i = this.li(x, y);
      if (c.occ[i]) return false; // something was built here
      const t = c.trees[i];
      if (t && c.chops[i]) { e[2] = now; return true; } // being cut right now
      if (t && t !== 6 && t !== 5) return false;
      c.trees[i] = t === 0 ? 6 : t === 6 ? 5 : 2;
      c.stumps[i] = 0;
      c.version++;
      changed = true;
      e[2] = now;
      return c.trees[i] !== 2;
    });
    if (changed) this.decorVersion++;
  }

  // ---- generation --------------------------------------------------------------------------

  /** Terrain and trees of one chunk: a pure function of (seed, tile), so any order gives the same world. */
  private generateChunk(c: Chunk): void {
    const s = this.seed % 1000;
    const x0 = c.cx * CHUNK;
    const y0 = c.cy * CHUNK;
    for (let ly = 0; ly < CHUNK; ly++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = x0 + lx;
        const y = y0 + ly;
        const i = (ly << SHIFT) | lx;
        const r = Math.hypot(x + 0.5 - SPAWN_X, y + 0.5 - SPAWN_Y);
        // Elevation: mountains (rock) where high, frozen lakes where low, flattened around the camp.
        let e = fbm(x * 0.03, y * 0.03, s + 31);
        e = 0.5 + (e - 0.5) * clamp01((r - 10) / 14) * 1.35;
        let t = Terrain.Snow;
        if (e > 0.69) t = Terrain.Rock;
        else if (e < 0.3) t = Terrain.Ice;
        // Coal outcrops on the flanks of the mountains.
        else if (e > 0.57 && valueNoise(x * 0.22 + 50, y * 0.22 + 50, s + 5) > 0.7) t = Terrain.Coal;
        // Landmark seams near the camp always exist and are reachable.
        let seamClear = false;
        for (const [sx, sy, sr] of SEAMS) {
          const d = Math.hypot(x - sx, y - sy);
          const dn = d + (valueNoise(x * 0.7, y * 0.7, s + 3) - 0.5) * 1.2;
          if (dn < sr) t = Terrain.Coal;
          else if (d < sr + 3 && (t === Terrain.Rock || t === Terrain.Ice)) t = Terrain.Snow;
          if (d < sr + 2.5) seamClear = true;
        }
        c.terrain[i] = t;
        // Forests: patchy, denser further from the camp; none in the starting clearing.
        if (t === Terrain.Snow && r > 11 && !seamClear) {
          const dens = fbm(x * 0.075 + 200, y * 0.075 + 200, s + 11);
          const p = (dens - 0.5) * 2.4 + clamp01((r - 11) / 30) * 0.18 + (this.lush ? FOREST.lushBonus : 0);
          if (hash2(x, y, s + 21) < p) {
            // Big pines in the deep forest, saplings and small ones on its fringes.
            const v = hash2(x, y, s + 22);
            const fringe = p < 0.35;
            c.trees[i] = fringe ? (v < 0.4 ? 5 : v < 0.6 ? 6 : 2 + Math.floor(v * 3) % 2) : 1 + Math.floor(v * 4);
          }
        }
      }
  }

  /** Start a world: set the seed and place the starting buildings. */
  generate(seed: number, scenario: Scenario = 'settlement'): void {
    this.seed = seed;
    this.chunks.clear();
    this.lastKey = NaN;
    this.lastChunk = null;
    this.lush = scenario === 'solo';
    this.doors = scenario === 'solo';
    this.regrowing = [];
    if (scenario === 'solo') {
      // The abandoned camp of the campaign: a cold furnace, a pallet for the logs you chop, a
      // larder for meat and potatoes, and a stall where the travelling trader will stop.
      this.place('furnace', FURNACE_X, FURNACE_Y);
      this.place('woodpile', FURNACE_X + 4, FURNACE_Y + 2);
      this.place('larder', FURNACE_X - 3, FURNACE_Y + 2);
      this.place('tradepost', FURNACE_X + 4, FURNACE_Y + 6);
      return;
    }
    this.place('furnace', FURNACE_X, FURNACE_Y);
    this.place('tent', 26, 27);
    this.place('tent', 36, 27);
    this.place('cookhouse', 26, 36);
    for (const [lx, ly] of [[29, 29], [35, 29], [29, 35], [35, 35]] as const) this.place('lamp', lx, ly);
  }
}

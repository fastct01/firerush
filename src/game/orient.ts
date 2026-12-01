/**
 * Which way a building faces (the user, 2026-12-01: "consider and do correctly how they should rotate, which side
 * on placing to make sense for the gameplay").
 *
 * A building stands either as drawn or flipped: mirrored across the x = y diagonal through its back corner (the
 * footprint's top tile corner, where its sprite is anchored). On screen that is a left-right mirror about the back
 * corner (isoX -> -isoX, isoY unchanged), so its anchor and its depth stay put; on the ground its footprint turns
 * w x h -> h x w and its door moves to the other front face ('y' <-> 'x'). A point (u, v) of the building as drawn
 * (tiles from its back corner) stands at (v, u) when it is flipped. Only types with BuildingDef.turns honour a flip;
 * the gate pair (gate 2x1 / gatev 1x2) turns by its `rotated` type instead.
 *
 * Doors (BuildingDef.door, as drawn): the face and where along it. In the campaign (World.doors) a building people
 * go into must be placed with a walkable tile outside its door, and villagers go in and come out there.
 *
 * Everything here is pure. The simulation never picks an orientation: the placing UI does (autoFlip, autoGate) and
 * records it in the 'place' command (flip: true, left out when as drawn, so old replays mean "as drawn").
 */
import { BUILDINGS, type BuildingType, type DoorSide } from './config';
import type { Building, World } from './world';

export type { DoorSide };
export type Tile = [number, number];

/** Does this type turn while placing (R, the rotate button)? Only these honour a flip. */
export function turns(type: BuildingType): boolean {
  return !!BUILDINGS[type].turns;
}

/** The flip a building of this type really gets: none unless the type turns. */
export function flipOf(type: BuildingType, flip: boolean | undefined): boolean {
  return !!flip && turns(type);
}

/** Its footprint [w, h] placed as drawn or flipped (h x w when a turning type is flipped). */
export function footprint(type: BuildingType, flip = false): [number, number] {
  const d = BUILDINGS[type];
  return flipOf(type, flip) ? [d.h, d.w] : [d.w, d.h];
}

/** Its door as placed (the face after the flip, and where along it), or null when it has none. */
export function doorOf(type: BuildingType, flip = false): { side: DoorSide; at: number; enter: boolean } | null {
  const d = BUILDINGS[type].door;
  if (!d) return null;
  return flipOf(type, flip) ? { ...d, side: d.side === 'x' ? 'y' : 'x' } : d;
}

/**
 * The tiles just outside its door face, placed at (x, y): the door's own tile first (index min(len - 1,
 * floor(at * len)) along the face), then the rest of the face, nearest the door first. Empty without a door.
 */
export function doorTiles(type: BuildingType, x: number, y: number, flip = false): Tile[] {
  const d = doorOf(type, flip);
  if (!d) return [];
  const [w, h] = footprint(type, flip);
  const len = d.side === 'y' ? w : h;
  const k = Math.min(len - 1, Math.floor(d.at * len));
  const idx = Array.from({ length: len }, (_, i) => i).sort((a, b) => Math.abs(a - k) - Math.abs(b - k) || a - b);
  return idx.map((i): Tile => (d.side === 'y' ? [x + i, y + h] : [x + w, y + i]));
}

/** The door tiles of a building that stands (see doorTiles). */
export function doorTilesOf(b: Building): Tile[] {
  return doorTiles(b.type, b.x, b.y, !!b.flip);
}

/** Can anyone reach its door: is a tile outside it walkable? True for a type without a door. */
export function doorOpen(world: World, type: BuildingType, x: number, y: number, flip = false): boolean {
  const t = doorTiles(type, x, y, flip);
  return !t.length || t.some(([tx, ty]) => world.passable(tx, ty));
}

/** Where a point (u, v) of a building as drawn (tiles from its back corner) stands in the world. */
export function local(b: { x: number; y: number; flip?: boolean }, u: number, v: number): [number, number] {
  return b.flip ? [b.x + v, b.y + u] : [b.x + u, b.y + v];
}

/** A facing (game.ts dirOf: 0 S, 1 SW, ... 4 N, ... 7 SE) mirrored with a flipped building. */
export function mirrorDir(d: number): number {
  return (8 - d) % 8;
}

/** A screen offset (game px from the anchor: smoke, lights) of a building as drawn, where it is once flipped. */
export function mirrorPx(off: readonly [number, number], flip: boolean | undefined): [number, number] {
  return flip ? [-off[0], off[1]] : [off[0], off[1]];
}

// ---- placing (the UI only) ------------------------------------------------------------------------------------

/**
 * How the placing ghost of a type takes its orientation:
 * - 'gate': the gate pair, from the palisade it continues (autoGate);
 * - 'auto': square with a door, the door toward the hearth (autoFlip), the footprint never jumps;
 * - 'manual': turns, but its footprint would jump under the cursor (3x2 <-> 2x3): as drawn until R, remembered;
 * - 'none': does not turn.
 * R (or the rotate button) switches 'gate' and 'auto' to manual until build mode ends.
 */
export function orientMode(type: BuildingType): 'gate' | 'auto' | 'manual' | 'none' {
  const d = BUILDINGS[type];
  if (d.rotated) return 'gate';
  if (!d.turns) return 'none';
  return d.w === d.h && d.door ? 'auto' : 'manual';
}

/** The anchor (top tile) that centres a footprint on a point of the ground, as the ghost follows the cursor. */
export function anchorAt(type: BuildingType, flip: boolean, tx: number, ty: number): Tile {
  const [w, h] = footprint(type, flip);
  return [Math.round(tx - w / 2), Math.round(ty - h / 2)];
}

/** Tiles of slack round the diagonal through the hearth inside which autoFlip keeps its last choice (no flicker). */
export const AUTO_BAND = 1;

/**
 * The orientation a square building with a door takes by itself at (x, y): its door on whichever front face looks
 * more toward the hearth (the furnace, else the first campfire), but never onto a side with no walkable tile when
 * the other has one. Inside AUTO_BAND of the diagonal it keeps `prev` (null: as drawn). Types that do not turn,
 * or whose footprint would change, keep `prev` (or as drawn).
 */
export function autoFlip(world: World, type: BuildingType, x: number, y: number, prev: boolean | null): boolean {
  const def = BUILDINGS[type];
  if (orientMode(type) !== 'auto' || !def.door) return flipOf(type, prev ?? false);
  const hb = world.hearth() ?? world.furnace();
  let want: DoorSide | null = null;
  if (hb) {
    const vx = hb.x + hb.w / 2 - (x + def.w / 2);
    const vy = hb.y + hb.h / 2 - (y + def.h / 2);
    if (vx > vy + AUTO_BAND) want = 'x';
    else if (vy > vx + AUTO_BAND) want = 'y';
  }
  let flip = want ? want !== def.door.side : prev ?? false;
  if (!doorOpen(world, type, x, y, flip) && doorOpen(world, type, x, y, !flip)) flip = !flip;
  return flip;
}

function fenceAt(world: World, x: number, y: number): boolean {
  const b = world.buildingAt(x, y);
  return !!b && (b.type === 'wall' || b.type === 'gate' || b.type === 'gatev');
}

/**
 * The gate that continues the palisade round a point of the ground (tx, ty, the cursor): each of 'gate' (2x1, along
 * x) and 'gatev' (1x2, along y) at its own anchor (anchorAt) scores the palisades or gates at its two ends in line;
 * the higher wins. On a tie, the palisades in the row against the column through the cursor's tile (1 and 2 tiles
 * either side); then `prev`.
 */
export function autoGate(world: World, tx: number, ty: number, prev: 'gate' | 'gatev'): 'gate' | 'gatev' {
  const [gx, gy] = anchorAt('gate', false, tx, ty);
  const [vx, vy] = anchorAt('gatev', false, tx, ty);
  const endsX = +fenceAt(world, gx - 1, gy) + +fenceAt(world, gx + 2, gy);
  const endsY = +fenceAt(world, vx, vy - 1) + +fenceAt(world, vx, vy + 2);
  if (endsX !== endsY) return endsX > endsY ? 'gate' : 'gatev';
  const cx = Math.floor(tx);
  const cy = Math.floor(ty);
  let row = 0;
  let col = 0;
  for (const k of [-2, -1, 1, 2]) {
    row += +fenceAt(world, cx + k, cy);
    col += +fenceAt(world, cx, cy + k);
  }
  if (row !== col) return row > col ? 'gate' : 'gatev';
  return prev;
}

import { PARAM_STRIDE } from '../sim/heatModel';
import { BUILDINGS, FURNACE_LEVELS, HEAT, Terrain } from './config';
import { sectorDir } from './weather';
import type { World } from './world';

/**
 * Wind shelter per tile, 0 (exposed) .. 1 (fully sheltered): a tile is sheltered
 * if a wall, building, cliff or tree stands upwind within `shelterReach` tiles.
 */
export function computeShelter(world: World, windSector: number): Float32Array {
  const out = new Float32Array(world.w * world.h);
  const [dx, dy] = sectorDir(windSector);
  const reach = HEAT.shelterReach;
  for (let y = 0; y < world.h; y++)
    for (let x = 0; x < world.w; x++) {
      const wx = world.zoneX0 + x;
      const wy = world.zoneY0 + y;
      let s = 0;
      for (let d = 1; d <= reach; d++) {
        const ux = Math.round(wx - dx * d);
        const uy = Math.round(wy - dy * d);
        let block = 0;
        const b = world.occAt(ux, uy);
        if (b) { const bb = world.buildings.get(b)!; block = BUILDINGS[bb.type].flat || bb.type === 'campfire' || !bb.built ? 0 : 1; }
        else if (world.terrainAt(ux, uy) === Terrain.Rock) block = 1;
        else if (world.treeAt(ux, uy)) block = 0.35;
        if (block) s = Math.max(s, block * (1 - (d - 1) / reach));
      }
      out[y * world.w + x] = s;
    }
  return out;
}

export interface FuelState {
  furnaceLevel: number;
  coalAvailable: boolean;
  /** Whether the furnace has fuel (it may burn wood rather than coal); defaults to coalAvailable. */
  furnaceOn?: boolean;
  woodAvailable: boolean;
}

/**
 * What the campaign's mutants do to the field: added sources per zone tile (tile index, degC per
 * heat-second; the sludge crust and drum pools are negative, already capped), and the fires a fume
 * has put out (building ids), which give no heat for a while.
 */
export interface HeatExtras {
  sources: Map<number, number>;
  snuffed: Set<number>;
}

export function buildCellParams(world: World, q: number, shelter: Float32Array, fuel: FuelState, extras?: HeatExtras): Float32Array {
  const { furnaceLevel, coalAvailable, woodAvailable } = fuel;
  const furnaceOn = fuel.furnaceOn ?? coalAvailable;
  const gw = world.w * q;
  const gh = world.h * q;
  const out = new Float32Array(gw * gh * PARAM_STRIDE);
  const tileK = new Float32Array(world.w * world.h);
  const tileS = new Float32Array(world.w * world.h);
  const tileE = new Float32Array(world.w * world.h);
  for (let ty = 0; ty < world.h; ty++)
    for (let tx = 0; tx < world.w; tx++) {
      const i = ty * world.w + tx;
      const wx = world.zoneX0 + tx;
      const wy = world.zoneY0 + ty;
      const exposure = 1 - HEAT.shelterShare * shelter[i];
      let k = HEAT.kAir;
      let e = exposure;
      let s = 0;
      const t = world.terrainAt(wx, wy);
      if (t === Terrain.Ice) e = HEAT.eIce * exposure;
      else if (t === Terrain.Rock) { k = HEAT.kRock; e = 0.8; }
      const bid = world.occAt(wx, wy);
      const site = bid ? !world.buildings.get(bid)!.built : false;
      if (bid && !site) {
        const b = world.buildings.get(bid)!;
        const def = BUILDINGS[b.type];
        k = def.k;
        e = def.e * (b.type === 'wall' || b.type === 'gate' || b.type === 'gatev' || (def.flat && b.type !== 'lamp') ? exposure : 1);
        if (b.type === 'furnace' && furnaceOn) s = FURNACE_LEVELS[furnaceLevel].source;
        if (b.type === 'heater' && b.on && coalAvailable) s = def.source ?? 0;
        if (b.type === 'campfire' && woodAvailable) s = def.source ?? 0;
        if (def.housing && def.source) s = (def.source * b.residents.length) / def.housing;
        if (extras?.snuffed.has(bid)) s = 0;
      }
      if (extras) s += extras.sources.get(i) ?? 0;
      tileK[i] = k;
      tileS[i] = s;
      tileE[i] = e;
    }
  for (let cy = 0; cy < gh; cy++) {
    const ty = Math.floor(cy / q);
    for (let cx = 0; cx < gw; cx++) {
      const ti = ty * world.w + Math.floor(cx / q);
      const o = (cy * gw + cx) * PARAM_STRIDE;
      out[o] = tileK[ti];
      out[o + 1] = tileS[ti];
      out[o + 2] = tileE[ti];
      out[o + 3] = tileK[ti] !== HEAT.kAir ? 1 : 0;
    }
  }
  return out;
}

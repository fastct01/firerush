/**
 * Defence buildings, the Firerush and the hero's three lines: the level-1 numbers, and what a
 * level raises. Every one of them levels by the same law (effect and upgradeCost in balance.ts).
 *
 * A level raises damage for towers, health for walls, and the dogs' damage and health for the
 * Kennel. Range goes up by one tile at each new material, three times in all. Nothing else moves,
 * so a level-80 tower is the same tower with a bigger number.
 */
import { effect, sectorCost, tierOf, upgradeCost } from './balance';

export type DefenceId = 'watchtower' | 'palisade' | 'gate' | 'spikepit' | 'brazier' | 'boltthrower' | 'ballista' | 'kennel' | 'mortar' | 'horntower';

export interface Cost { wood?: number; coal?: number; iron?: number; food?: number; cash?: number }

export interface DefenceDef {
  name: string;
  job: string;
  /** What building one takes. Wood, coal, iron and food are bounded by the land you hold; only cash scales. */
  build: Cost;
  /** Dollars for level 1 to 2; every later level costs 1.17 times the one before. null: fixed levels. */
  upgrade: number | null;
  /** The first wave it is on the Build sheet. Before that it is simply not there. */
  from: number;
  hp: number;
  /** Damage per second at level 1, to one target unless `area` or `pierce` says otherwise. */
  dps?: number;
  /** Seconds between shots (damage per shot is dps times this). */
  every?: number;
  range?: number;
  /** Cannot shoot at anything closer than this. */
  minRange?: number;
  /** Radius every shot hurts, in tiles. */
  area?: number;
  /** Bodies one shot goes through, in a line. */
  pierce?: number;
  /** What it can hit. Default: ground only. */
  hits?: 'ground' | 'air' | 'both';
  /** Heat source in its own cell (degC per heat-second, as BUILDINGS.source) and coal burnt per game hour. */
  source?: number;
  coalPerHour?: number;
}

export const DEFENCES: Record<DefenceId, DefenceDef> = {
  watchtower: { name: 'Watchtower', job: 'Single target, ground and air. A guard on duty adds 50%.', build: { wood: 20, cash: 40 }, upgrade: 18, from: 1, hp: 120, dps: 2.2, every: 1.2, range: 10, hits: 'both' },
  palisade: { name: 'Palisade', job: 'Blocks. Stone from level 6, which needs 2 iron once.', build: { wood: 3 }, upgrade: 4, from: 1, hp: 60 },
  gate: { name: 'Gate', job: 'Lets your people through.', build: { wood: 6, cash: 4 }, upgrade: 5, from: 1, hp: 50 },
  spikepit: { name: 'Spike pit', job: 'Trap: hurts and slows every mob that crosses, and ends a boar\'s charge.', build: { wood: 8, cash: 15 }, upgrade: 8, from: 4, hp: 40 },
  brazier: { name: 'Brazier tower', job: 'Burns everything in reach, and is a real heat source: it melts the sludge crust.', build: { wood: 10, coal: 10, iron: 2, cash: 30 }, upgrade: 16, from: 8, hp: 60, dps: 1.2, every: 0.5, range: 2.5, area: 2.5, source: 140, coalPerHour: 0.4 },
  kennel: { name: 'Kennel', job: 'Three sled dogs hold a point: foxes, worms, whatever gets inside.', build: { wood: 25, food: 10, cash: 60 }, upgrade: 24, from: 7, hp: 80, dps: 1.5, every: 1.0, range: 8 },
  boltthrower: { name: 'Bolt thrower', job: 'Anti-air: flyers first.', build: { wood: 25, iron: 3, cash: 70 }, upgrade: 26, from: 12, hp: 100, dps: 3, every: 0.6, range: 11, hits: 'both' },
  ballista: { name: 'Ballista', job: 'One bolt through up to four in a line.', build: { wood: 30, iron: 4, cash: 80 }, upgrade: 30, from: 15, hp: 100, dps: 2.5, every: 2.4, range: 13, pierce: 4 },
  horntower: { name: 'Horn tower', job: 'Towers in reach shoot faster, and it sounds when mutants come near: the only warning on the HUD.', build: { wood: 30, cash: 100 }, upgrade: null, from: 20, hp: 100, range: 6 },
  mortar: { name: 'Mortar', job: 'Area, slow, and blind up close.', build: { wood: 40, iron: 8, cash: 150 }, upgrade: 45, from: 25, hp: 100, dps: 8 / 3.5, every: 3.5, range: 14, minRange: 4, area: 1.8 },
};

export const DEFENCE_IDS = Object.keys(DEFENCES) as DefenceId[];

/** The numbers that are not a plain damage per second. */
export const RULES = {
  /** Watchtower: a guard on duty multiplies its rate of fire (RAID.guardBonus today). */
  guard: 1.5,
  /** Spike pit: damage to each mob crossing (it levels like tower damage), then the slow. */
  pit: { damage: 4, slow: 0.3, seconds: 2 },
  /** Kennel: dogs per Kennel, and seconds before a dead dog is back. */
  kennel: { dogs: 3, respawn: 20 },
  /** Horn tower: rate-of-fire bonus for towers within its range at levels 1 to 3, the dollars for levels 2 and 3, and how near a mutant must come for it to sound. */
  horn: { bonus: [0.2, 0.3, 0.4], cost: [400, 1600], hears: 20 },
  /** Stone: a Palisade of this level or more is stone. It holds a mammoth and Old White. */
  stoneFromLevel: 6,
  stoneIron: 2,
  /** A Beacon claims a sector: sectorCost() dollars and this much to build. Its fire is a furnace two settings down. */
  beacon: { wood: 60, coal: 30, hp: 300 },
  /** Repairs cost this share of the build price for a building at zero health, in proportion to damage (repairCost today). */
  repair: 0.5,
} as const;

/** The Firerush: the panic button. Its cooldown is in seconds because the player never sees waves. */
export const FIRERUSH = { seconds: 20, heatMul: 2.5, fuelMul: 5, towerRate: 1.5, cooldown: 240 } as const;

/** The hero's lines, bought with dollars on the same law. Armour divides bite damage by 1.10 per level. */
export const HERO = { axe: { damage: 3, every: 0.55, upgrade: 18 }, crossbow: { damage: 2, every: 0.9, upgrade: 18 }, armour: { upgrade: 18 } } as const;

/** Damage per second of a defence at this level. */
export const dpsAt = (id: DefenceId, level: number): number => effect(DEFENCES[id].dps ?? 0, level);
/** Damage of one shot at this level. */
export const shotAt = (id: DefenceId, level: number): number => dpsAt(id, level) * (DEFENCES[id].every ?? 1);
/** Health at this level (walls gain health; towers keep theirs, so a tower is always worth protecting). */
export const hpAt = (id: DefenceId, level: number): number => (id === 'palisade' || id === 'gate' ? effect(DEFENCES[id].hp, level) : DEFENCES[id].hp);
/** Range at this level: one tile more at stone, iron and frost-steel. */
export const rangeAt = (id: DefenceId, level: number): number => (DEFENCES[id].range ?? 0) + (id === 'horntower' ? 0 : Math.min(3, tierOf(level)));
/** Dollars for the next level, or null when there is none to buy. */
export function upgradePrice(id: DefenceId, level: number): number | null {
  const d = DEFENCES[id];
  if (d.upgrade !== null) return upgradeCost(d.upgrade, level);
  return RULES.horn.cost[level - 1] ?? null;
}
/** What claiming the next sector costs when you hold `held`. */
export const beaconCost = (held: number): Cost => ({ wood: RULES.beacon.wood, coal: RULES.beacon.coal, cash: sectorCost(held) });
/** Defences on the Build sheet in wave w. */
export const available = (w: number): DefenceId[] => DEFENCE_IDS.filter((id) => DEFENCES[id].from <= w);

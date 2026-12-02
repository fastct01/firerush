/** Game tuning and building definitions. */
import { DEFENCES, HERO as HERO_LINES, type DefenceId } from './defences';
import type { Size } from './mobs';
import { DIRECTOR } from './waves';

export const MAP_W = 64;
export const MAP_H = 64;
export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;
/** Real seconds per in-game day at 1x speed. */
export const DAY_SECONDS = 90;
export const HOURS_PER_TICK = 24 / (DAY_SECONDS * TICK_HZ);
/** Heat-seconds simulated per game tick (controls how fast the field responds). */
export const HEAT_DT_PER_TICK = 0.25;
export const DAYS_TO_SURVIVE = 30;

/**
 * The campaign (the 'solo' scenario): one survivor at an abandoned camp, seven days that get
 * colder and colder, a wood-burning furnace, a travelling trader, and predators that keep
 * coming, more of them the more you kill. The 'settlement' scenario keeps the constants above,
 * so benchmarks stay comparable.
 */
export const CAMPAIGN = {
  days: 7,
  /** Real seconds per in-game day (longer than the benchmark's, so there is time to build before dark). */
  daySeconds: 180,
  /** You start alone. Travellers join later, one a morning, while there is a free bed. */
  survivors: 1,
  maxSurvivors: 6,
  /** You start with nothing at all: every log, every bite and every dollar has to be earned. */
  start: { food: 0, wood: 0, coal: 0, iron: 0, cash: 0, furnaceLevel: 0 },
  /**
   * A kill by hand (hare, wolf, bear, deer or any mutant) gives one piece of meat at these odds, and
   * nothing otherwise, whatever the size of the animal. Always one since 2026-11-30 (the user: "make
   * sure it's always +1 meat"); it was a coin flip (0.5). The settlement scenario keeps the full amounts.
   */
  meatChance: 1,
  /** Logs a tree gives before it falls: more than the settlement scenario's (HERO.treeWood), since wood is the campaign's fuel, building stock and trade good at once. */
  treeWood: 10,
  /** Every day is this much colder than the one before (degrees). */
  coldPerDay: 2.4,
  /** You get cold this many times faster than in the settlement scenario (20% faster since 2026-11-26; warming up is unchanged). */
  coldFaster: 1.2,
  /** Health regained per game hour while fed and warm (wounds have to close between attacks). */
  healRate: 4,
  /**
   * The wild is colder than the camp: past `farFrom` tiles from the furnace every further tile
   * takes `farChill` degrees off what you feel, down to `farChillMax` degrees colder.
   */
  farFrom: 16,
  farChill: 0.6,
  farChillMax: 24,
  /**
   * Cold hurts before frostbite does: from this much cold (0..100) health drains, faster the
   * colder you are and the colder the air around you (see Game.updateNeeds).
   */
  chillHurtsAt: 50,
  /**
   * Cooking (1 food a piece): raw meat is dropped at the Meat Larder, and while the furnace burns
   * it cooks by itself, one piece every `seconds` real seconds. Cooked pieces wait on the furnace
   * until you tap it to collect them: `batch` of them fit there, `perLarderLevel` more for each
   * Meat Larder level above the first, and cooking pauses while the furnace is full.
   */
  grill: { batch: 6, perLarderLevel: 4, seconds: 1.2 },
  /**
   * Eating cooked meat by hand (the Inventory tab of the Character panel): a piece from the food
   * store gives back `heal` health and ends the hunger of a missed meal; `every` real seconds
   * pass before the next bite, so a full store is not a full heal in the middle of a fight.
   */
  eat: { heal: 10, every: 2 },
  /** Food each Meat Larder level above the first adds to what the camp can store. */
  larderBonus: 30,
  /** Dollars the trader pays per log. */
  woodPrice: 2,
  /** The trader is at the Trade Stall from this day on, between these hours. */
  traderFromDay: 2,
  traderHours: [9, 17] as [number, number],
  /** What the camp can store without a Storage building, and what each Storage adds. */
  capacity: { wood: 120, food: 60 },
  storageBonus: { wood: 150, food: 60 },
  /** A new workplace takes at most this many idle survivors by itself; the rest is up to you. */
  autoStaff: 2,
  /** From this day on a traveller turns up every morning (at 08:00) if there is a free bed. */
  recruitDay: 2,
  /** Hungry workers produce this fraction of their normal output. */
  hungryWork: 0.5,
};

/**
 * An attack on the camp, as the HUD sees it: when it begins (day and hour), what to call it, what it
 * is made of, and how many bodies. The waves themselves are planned in waves.ts.
 */
export interface Wave {
  day: number;
  hour: number;
  /** Its number (1, 2, 3...), its kind, and the boss it brings, if one. */
  wave: number;
  kind: 'pack' | 'leader' | 'boss';
  boss?: string;
  name: string;
  /** "9 wolves, 2 bears and 3 boars". */
  detail: string;
  bodies: number;
  wolves: number;
  bears: number;
}

/**
 * The hunt. The mutants come for the camp from the very start, in waves that never stop and grow by
 * themselves (waves.ts and balance.ts). Every kill counts towards your level (a higher level means a
 * sharper axe and a thicker skin), but only the big ones pay a bounty: see HUNT.paid.
 */
export const HUNT = {
  /**
   * Which kills pay their bounty (balance.ts): bosses, pack leaders, and mutants of these sizes
   * (mobs.ts: XL is the mammoth and the brute). Wolves, bears and the rest pay nothing; the trader
   * is the everyday money.
   */
  paid: { bosses: true, leaders: true, sizes: ['XL'] as Size[] },
  /** Real seconds before the first wave, and of quiet after an attack has been beaten off. */
  firstAfter: 35,
  gap: DIRECTOR.lull,
  /**
   * The first waves are further apart, so the camp can be built before the packs grow: the quiet
   * after wave w is gap + rampExtra * (rampUntil - w) / (rampUntil - 1) seconds until wave rampUntil
   * (135 s after the first, 45 s from the eighth on). See lullAfter().
   */
  rampUntil: 8,
  rampExtra: 90,
  /** Kills needed to go from level L to L + 1: base + step * (L - 1). */
  killsBase: 3,
  killsStep: 5,
  /** Health you get back when you reach a new level (all of it). */
  healOnLevel: 100,
  /** Each level toughens you: bites hurt 1 / (1 + this * (level - 1)) as much. */
  toughness: 0.15,
};
/** The campaign's forest: thicker than the benchmark's, and it grows back where you felled it. */
export const FOREST = {
  /** Added to the chance of a tree on every forest tile. */
  lushBonus: 0.2,
  /** Real seconds for each step: stump to sapling, sapling to small pine, small pine to full tree. */
  regrowSeconds: 40,
};
/** Kills needed to leave this level. */
export const killsForLevel = (level: number): number => HUNT.killsBase + HUNT.killsStep * (level - 1);
/** Real seconds of quiet after wave w has been beaten off. */
export const lullAfter = (w: number): number => HUNT.gap + (HUNT.rampExtra * Math.max(0, HUNT.rampUntil - w)) / (HUNT.rampUntil - 1);
/** Damage of one axe blow at this level. */
export const axeDamage = (level: number): number => 3 + Math.floor((level - 1) / 2);
/** How much of a bite gets through to you at this level, and with this many levels of armour (each divides it by ARMOUR.per). */
export const biteFactor = (level: number, armour = 0): number => 1 / (1 + HUNT.toughness * (level - 1)) / Math.pow(ARMOUR.per, armour);
/** The hero's armour line (defences.ts): dollars for the first level, every later one 1.17 times the one before, and what each level divides a bite by. */
export const ARMOUR = { upgrade: HERO_LINES.armour.upgrade, per: 1.1 };
/**
 * The hero's other two upgrades, beside the armour (campaign, the Character panel's Upgrades tab; the user, 2026-12-02):
 * more logs in one stack, and faster feet (walking and running alike). Dollars alone, by the same law as the armour
 * (`upgrade` for the first level, 1.17 times the one before for each after it), up to `max` levels each.
 */
export const CARRY = { upgrade: 12, per: 4, max: 5 };
export const SPEED = { upgrade: 20, per: 0.06, max: 5 };
/** The mutants on the attack. Times in real seconds, distances in tiles; their own numbers are in mobs.ts. */
export const RAID = {
  /** Distance from the furnace at which a wave appears (tiles). */
  spawnRadius: DIRECTOR.spawnRadius,
  /** A raider goes for a survivor who is outdoors within this many tiles. */
  scent: 4.5,
  /** A lit Fire Barrel burns every mutant within this reach, this much health a second (the pack's Brazier). */
  brazier: { range: 2.5, dps: 1.2 },
};

/**
 * Upgrades of homes, workplaces and stores: every level adds half the base value again (x1, x1.5,
 * x2), twice. Watchtowers, palisades and gates follow the defences' own law instead (defences.ts
 * and balance.ts): a level for dollars alone, without end, each worth 10% more than the last.
 */
export const MAX_LEVEL = 3;
export const levelFactor = (level: number): number => 1 + 0.5 * (level - 1);
/** The building types that level by the defences' law. */
export const DEFENCE_TYPES: Partial<Record<BuildingType, DefenceId>> = { watchtower: 'watchtower', wall: 'palisade', gate: 'gate', gatev: 'gate' };

export const enum Terrain {
  Snow = 0,
  Ice = 1,
  Rock = 2,
  Coal = 3,
  Path = 4,
}

/** Heat material constants (tiles^2/s, multipliers of the global loss). */
export const HEAT = {
  kAir: 2.0,
  kWall: 0.03,
  kRock: 0.6,
  /** Base loss rate per heat-second in calm weather. */
  lambda0: 0.022,
  eIce: 1.35,
  /** Fraction of the loss that wind shelter can remove. */
  shelterShare: 0.65,
  /** Wind shelter reach in tiles behind a blocker. */
  shelterReach: 4,
};

export type ResourceKey = 'food' | 'wood' | 'coal' | 'iron' | 'cash';
export const RESOURCE_KEYS: ResourceKey[] = ['food', 'wood', 'coal', 'iron', 'cash'];
export type Cost = Partial<Record<ResourceKey, number>>;

export type BuildingType =
  | 'furnace' | 'campfire' | 'tent' | 'yurt' | 'cabin' | 'sawmill' | 'greenhouse' | 'mine' | 'cookhouse' | 'meatrack' | 'storage'
  | 'heater' | 'wall' | 'gate' | 'gatev' | 'lamp' | 'watchtower' | 'woodpile' | 'larder' | 'tradepost';

/** A front face of a footprint: 'x' the +x face (lower right on screen), 'y' the +y face (lower left). */
export type DoorSide = 'x' | 'y';

export interface BuildingDef {
  type: BuildingType;
  name: string;
  desc: string;
  w: number;
  h: number;
  cost: Cost;
  /** Survivors housed. */
  housing?: number;
  /** Max workers. */
  workers?: number;
  /** Resource produced per worker per working hour. */
  produces?: { res: ResourceKey; rate: number };
  /** A second, smaller output (iron from the coal mine). */
  byproduct?: { res: ResourceKey; rate: number };
  /** Survivors can walk through it (torch posts, gates, flat stockpiles). */
  passable?: boolean;
  /** Flat on the ground: does not block wind and needs no door. */
  flat?: boolean;
  /** Stockpiles: workplaces of these types within STOCKPILE_RANGE tiles work faster. */
  boosts?: BuildingType[];
  /** Rotated variant (R key while placing). */
  rotated?: BuildingType;
  /**
   * Can be turned while placing (R, or the rotate button): placed "flipped", mirrored across the x = y diagonal
   * through its back corner, its footprint h x w and its door on the other front face (orient.ts). The gate pair
   * turns by `rotated` instead.
   */
  turns?: boolean;
  /**
   * Its door as drawn (orient.ts): on the +x face ('x', lower right on screen) or the +y face ('y', lower left),
   * `at` 0..1 along that face from its back end. `enter`: people go in and out through it (the campaign, World.doors).
   */
  door?: { side: DoorSide; at: number; enter: boolean };
  /** Interior conductivity / loss multiplier (insulation). */
  k: number;
  e: number;
  /** Heat source per cell (degC per heat-second) when running; for homes, scaled by occupancy (a stove). */
  source?: number;
  /** Coal burnt per in-game hour when running. */
  coalPerHour?: number;
  /** Wood burnt per in-game hour when running (campfire). */
  woodPerHour?: number;
  /** Labour (worker-hours) needed to construct it. */
  buildHours: number;
  /** Only one may exist. */
  unique?: boolean;
  buildable: boolean;
  /** Must be placed on coal tiles. */
  onCoal?: boolean;
  /** Needs this many trees within 7 tiles. */
  needsTrees?: number;
  /** Health: what wolves and bears must chew through. Flat things on the ground have none and are ignored. */
  hp?: number;
  /** Can be upgraded (levels 2 and 3 strengthen its main purpose). */
  upgradable?: boolean;
  /** Wood the upgrade price is reckoned from, when it differs from the build cost (cheap stockpiles). */
  upgradeBase?: number;
  /** Only produces at full rate when its own temperature is above freezing (a heated greenhouse). */
  needsWarmth?: boolean;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  furnace: {
    type: 'furnace', name: 'Furnace', desc: 'Heart of the settlement. Burns fuel to heat the valley. If it is destroyed, the camp is lost.',
    w: 3, h: 3, cost: { wood: 40, coal: 25 }, k: 1.6, e: 0.3, buildable: true, unique: true, buildHours: 6, hp: 800,
  },
  campfire: {
    type: 'campfire', name: 'Campfire', desc: 'A steel burner pad with a fire on its coals. Burns wood to keep you alive.',
    w: 1, h: 1, cost: { wood: 5 }, k: 1.6, e: 0.8, source: 160, woodPerHour: 0.5, buildable: true, buildHours: 0.5, hp: 30,
  },
  tent: {
    type: 'tent', name: 'Cabin', desc: 'Cheap shelter for 4: a steel barrel hut with thin walls, so poor insulation. Its door turns to face the fire; R turns it.',
    w: 2, h: 2, cost: { wood: 15 }, housing: 4, k: 0.8, e: 0.3, source: 3, buildable: true, buildHours: 1.5, hp: 80, upgradable: true,
    // The barrel tent's door is in its round +y end, with the pallet step in front of it.
    turns: true, door: { side: 'y', at: 0.5, enter: true },
  },
  yurt: {
    type: 'yurt', name: 'Tech Yurt', desc: 'A round steel pod on legs for 6, with a stove inside. Bought with cash from traders. R turns its hatch.',
    w: 2, h: 2, cost: { wood: 20, cash: 15 }, housing: 6, k: 0.45, e: 0.12, source: 3, buildable: true, buildHours: 2.5, hp: 120, upgradable: true,
    // The pod's hatch and the foot of its ladder are on the +y side.
    turns: true, door: { side: 'y', at: 0.55, enter: true },
  },
  cabin: {
    type: 'cabin', name: 'Workshop', desc: 'Warm home for 5. Thick walls hold heat. Its door turns to face the fire; R turns it.',
    w: 2, h: 2, cost: { wood: 45 }, housing: 5, k: 0.5, e: 0.08, source: 3, buildable: true, buildHours: 4, hp: 160, upgradable: true,
    // The hut's door is in the middle of its arched +x end wall.
    turns: true, door: { side: 'x', at: 0.5, enter: true },
  },
  sawmill: {
    type: 'sawmill', name: 'Lumber Camp', desc: 'Lumberjacks cut wood by themselves, all day. Needs forest nearby. R turns it to feed the saw from the forest side.',
    w: 3, h: 2, cost: { wood: 20 }, workers: 4, produces: { res: 'wood', rate: 2.2 }, k: 0.8, e: 0.4, buildable: true, buildHours: 3, needsTrees: 5, hp: 120, upgradable: true,
    // An open platform: no door, the logs go in at the -x end (the -y end turned).
    turns: true,
  },
  greenhouse: {
    type: 'greenhouse', name: 'Greenhouse', desc: 'Survivors grow potatoes under a glass dome. It only grows when it is warm inside, so build it close to the furnace. R turns its door.',
    w: 2, h: 2, cost: { wood: 25 }, workers: 2, produces: { res: 'food', rate: 0.9 }, k: 0.6, e: 0.25, buildable: true, buildHours: 2.5, hp: 80, upgradable: true, needsWarmth: true,
    // The door is in the entry box on the dome's +x side.
    turns: true, door: { side: 'x', at: 0.5, enter: true },
  },
  mine: {
    type: 'mine', name: 'Coal Mine', desc: 'Miners dig coal, and now and then iron ore. Must be built on a coal seam.',
    w: 2, h: 2, cost: { wood: 30 }, workers: 5, produces: { res: 'coal', rate: 2.6 }, byproduct: { res: 'iron', rate: 0.3 }, k: 0.8, e: 0.35, buildable: true, buildHours: 3, onCoal: true, hp: 150,
  },
  cookhouse: {
    type: 'cookhouse', name: 'Cookhouse', desc: 'Hunters and cooks make hot meals (food) in a kitchen trailer. R turns it, and its serving hatch.',
    w: 3, h: 2, cost: { wood: 25 }, workers: 3, produces: { res: 'food', rate: 1.3 }, k: 0.8, e: 0.3, buildable: true, buildHours: 3, hp: 120,
    // The crew door is in the trailer's short +x end; its serving hatch faces +y (both turn with it).
    turns: true, door: { side: 'x', at: 0.5, enter: true },
  },
  meatrack: {
    type: 'meatrack', name: 'Meat Rack', desc: 'Hunters cure meat in the cold air (food). Cheap, but out in the open.',
    w: 2, h: 1, cost: { wood: 12 }, workers: 2, produces: { res: 'food', rate: 0.9 }, k: HEAT.kAir, e: 1, buildable: true, buildHours: 1.5, hp: 60,
  },
  storage: {
    type: 'storage', name: 'Storage', desc: 'A storage bunker for your stock: the camp can hold 150 more wood and 60 more food. R turns its vault door.',
    w: 3, h: 3, cost: { wood: 40 }, k: 0.6, e: 0.2, buildable: true, buildHours: 4, hp: 150, upgradable: true,
    // The vault door and its ramp are on the +y face; nobody goes in (it only faces the camp).
    turns: true, door: { side: 'y', at: 0.34, enter: false },
  },
  heater: {
    type: 'heater', name: 'Fire Barrel', desc: 'Burns coal to warm its surroundings, and burns any mutant that comes within 2.5 tiles. Warm ground melts the sludge crust. Needs iron for the barrel. Tap to switch on/off.',
    w: 1, h: 1, cost: { wood: 10, coal: 10, iron: 2 }, k: 1.6, e: 0.6, source: 140, coalPerHour: 0.4, buildable: true, buildHours: 1.5, hp: 60,
  },
  wall: {
    type: 'wall', name: 'Palisade', desc: 'Steel wall on a concrete footing: stops the mutants until they chew through it, blocks wind and traps heat. Survivors cannot pass either: leave a gate. Reinforced from level 6, which holds a mammoth.',
    w: 1, h: 1, cost: { wood: 3 }, k: HEAT.kWall, e: 0.5, buildable: true, buildHours: 0.3, hp: 60, upgradable: true,
  },
  gate: {
    type: 'gate', name: 'Gate', desc: 'A palisade gate: your people walk through, the mutants have to break it down (a two-tail fox slips through). It lines up with the wall you are closing; R turns it.',
    w: 2, h: 1, cost: { wood: 6, cash: 4 }, k: HEAT.kWall * 3, e: 0.5, buildable: true, buildHours: 0.6, passable: true, rotated: 'gatev', hp: 50, upgradable: true,
  },
  gatev: {
    type: 'gatev', name: 'Gate', desc: 'A palisade gate: your people walk through, the mutants have to break it down (a two-tail fox slips through). It lines up with the wall you are closing; R turns it.',
    w: 1, h: 2, cost: { wood: 6, cash: 4 }, k: HEAT.kWall * 3, e: 0.5, buildable: true, buildHours: 0.6, passable: true, rotated: 'gate', hp: 50, upgradable: true,
  },
  lamp: {
    type: 'lamp', name: 'Torch', desc: 'A torch on a post. Light in the dark, purely for morale.',
    w: 1, h: 1, cost: { wood: 2 }, k: HEAT.kAir, e: 1, buildable: true, buildHours: 0.3, passable: true, flat: true,
  },
  watchtower: {
    type: 'watchtower', name: 'Watchtower', desc: `Shoots any mutant that comes within ${DEFENCES.watchtower.range} tiles, on the ground or in the air, by itself. A guard on duty makes it shoot faster; every level makes it hit harder.`,
    w: 2, h: 2, cost: { wood: 20, cash: DEFENCES.watchtower.build.cash }, workers: 1, k: HEAT.kAir, e: 1, buildable: true, buildHours: 3, hp: 120, upgradable: true,
  },
  woodpile: {
    type: 'woodpile', name: 'Wood Storage', desc: 'Where the logs are kept. Lumber camps nearby work 25% faster.',
    w: 2, h: 2, cost: { wood: 4 }, k: HEAT.kAir, e: 1, buildable: true, buildHours: 0.5, passable: true, flat: true, boosts: ['sawmill'],
  },
  larder: {
    type: 'larder', name: 'Meat Storage', desc: 'Where the cooked meat is kept. Upgrade it to store more food and to cook more meat on the furnace at once.',
    w: 2, h: 2, cost: { wood: 4 }, k: HEAT.kAir, e: 1, buildable: true, buildHours: 0.5, passable: true, flat: true, boosts: ['cookhouse', 'meatrack'],
    upgradable: true, upgradeBase: 30,
  },
  tradepost: {
    type: 'tradepost', name: 'Trade Stall', desc: 'The travelling trader sets up here every day from 09:00 to 17:00 (from day 2). Tap him to sell as much wood as you choose.',
    w: 2, h: 2, cost: { wood: 4 }, k: HEAT.kAir, e: 1, buildable: true, buildHours: 0.5, passable: true, flat: true,
  },
};

/** Stockpile boost reach (tiles, centre to centre) and multiplier. */
export const STOCKPILE_RANGE = 10;
export const STOCKPILE_BOOST = 1.25;

/** Predators keep away from lit fires and watchtowers (tiles). */
export const SAFE = { hearth: 6, campfire: 4, tower: 12, towerStaffed: 18 };

/** Wild animals of the solo game (the mutants are in mobs.ts). Times are real seconds, speeds tiles per second. */
export const ANIMALS = {
  hare: { hp: 1, speed: 2.6, food: 3, cash: 0, huntSeconds: 0.3 },
  /** Seconds per axe blow at a mutant. */
  fightSeconds: 0.55,
  /** How far a prowling predator (one not on the attack) notices someone outdoors. */
  sight: 7,
  /** Predators only come after this game time (days), so the first day is safe. */
  graceDays: 1.75,
};

export const BUILD_MENU: BuildingType[] = [
  'tent', 'greenhouse', 'sawmill', 'wall', 'gate', 'watchtower', 'storage',
  'cabin', 'yurt', 'cookhouse', 'meatrack', 'woodpile', 'larder', 'tradepost', 'campfire', 'furnace', 'mine', 'heater', 'lamp',
];

/**
 * Furnace power levels: heat source per cell, and fuel per hour. Level 0 = out. The campaign's
 * furnace burns wood, the settlement scenario's burns coal.
 */
export const FURNACE_LEVELS = [
  { source: 0, coal: 0, wood: 0 },
  { source: 14, coal: 1.5, wood: 0.5 },
  { source: 22, coal: 2.5, wood: 0.9 },
  { source: 32, coal: 3.5, wood: 1.4 },
  { source: 44, coal: 5, wood: 2.1 },
  { source: 58, coal: 7, wood: 3 },
];

export const SURVIVOR = {
  speed: 1.6, // tiles per real second at 1x
  /** Below this local temperature survivors accumulate cold. */
  coldThreshold: -8,
  coldRate: 0.9, // cold points per degree-below per game hour
  warmRecover: 8, // cold points recovered per game hour when warm
  frostbiteAt: 100,
  sickRecoverBelow: 35,
  frostDamage: 4, // health per hour while frostbitten
  hungerDamage: 3, // health per hour while starving
  healRate: 1.5,
  mealsPerDay: 2,
  workStart: 7,
  workEnd: 18,
  sleepAt: 20,
  wakeAt: 6,
};

export const START = { food: 70, wood: 140, coal: 200, iron: 12, cash: 0, survivors: 12, furnaceLevel: 2 };

/** Solo start: one villager, a small campfire, almost nothing else. */
export const START_SOLO = { food: 8, wood: 6, coal: 0, iron: 0, cash: 0, survivors: 1, furnaceLevel: 2 };

/** The player-controlled villager. Times are real seconds at 1x speed. */
export const HERO = {
  speed: 1.84, // tiles per second (1.6 + 15%)
  /** Running (Shift): speed multiplier, stamina spent and regained per second (0..100). */
  runMul: 1.65,
  staminaDrain: 22,
  staminaRegen: 14,
  /** After running out of breath, stamina must climb back to this before running again. */
  staminaRecover: 30,
  reach: 1.35, // tiles
  chopSeconds: 1.05, // per wood: one full axe swing
  treeWood: 6, // wood per tree before it falls
  /** Logs you can carry in one stack before you have to take them to a wood stockpile. */
  woodStackMax: 12,
  /** How close (tiles) to a stockpile's footprint you must come to drop the stack there. */
  dropReach: 0.6,
  mineSeconds: 1.3, // per coal
  /**
   * Toxic green (the user, 2026-11-30: "when I'm in green cloud or step on green ... takes very little hp but still
   * some"): standing in a killed animal's green puddle (from `puddleAfter` to `puddleSeconds` after the kill, as the
   * renderer shows it), a brute's drum pool or a Fume's cloud costs `perSecond` health and stops healing; it never
   * takes you below `floor`. Radii in tiles. Campaign only.
   */
  // 0.25 health a second (was 0.6): "just a tiny bit of damage" in the green cloud (the user, 2026-11-30).
  toxic: { perSecond: 0.25, floor: 1, puddleAfter: 0.17, puddleSeconds: 4.6, puddleR: 0.6, poolR: 0.9, cloudR: 0.85 },
  /** Every n-th lump of coal comes with a piece of iron ore. */
  ironEvery: 5,
  /** One quick spear thrust kills a deer. */
  huntSeconds: 0.35,
  deerFood: 10,
  /** Construction labour (worker-hours) added per real second of work, hero and villagers alike. */
  buildPerSecond: 0.55,
  /** Seconds per hammer blow while building (animation and sound only). */
  buildSwing: 0.55,
};

/**
 * Personal weapons of the campaign, bought in the Character panel with wood and pelt dollars.
 * Two lines, each bought in order: a better axe (harder blows, faster through wood), and a
 * crossbow, which shoots the nearest wolf or bear by itself while you walk, chop or build.
 * The settlement scenario has none of this, so benchmarks stay comparable.
 */
export type WeaponId = 'steelAxe' | 'battleAxe' | 'crossbow' | 'arbalest';
export type WeaponLine = 'axe' | 'bow';
export interface WeaponDef {
  id: WeaponId;
  name: string;
  desc: string;
  /** UI icon (drawn by tools/pack_extras.py). */
  icon: string;
  line: WeaponLine;
  /** Place in its line, from 1: each is bought after the one before it. */
  tier: number;
  cost: Cost;
  /** Axes: damage added to every blow, and what is left of the time per log and per blow in a fight (1 = unchanged). */
  damage: number;
  chop: number;
  swing: number;
  /** Crossbows: reach in tiles, real seconds between bolts, damage per bolt. */
  range: number;
  every: number;
  bolt: number;
}
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  steelAxe: {
    id: 'steelAxe', name: 'Steel Axe', icon: 'icon_steel_axe', line: 'axe', tier: 1, cost: { wood: 15, cash: 25 },
    desc: 'A bearded blade of blue steel on a leather-bound grip. It bites deeper into bears and trees alike.',
    damage: 2, chop: 0.8, swing: 1, range: 0, every: 0, bolt: 0,
  },
  battleAxe: {
    id: 'battleAxe', name: 'Battle Axe', icon: 'icon_battle_axe', line: 'axe', tier: 2, cost: { wood: 30, cash: 70 },
    desc: 'Two bits, a spike and a gold rivet. Made for the fight: heavier blows, and more of them.',
    damage: 4, chop: 0.65, swing: 0.8, range: 0, every: 0, bolt: 0,
  },
  crossbow: {
    id: 'crossbow', name: 'Crossbow', icon: 'icon_crossbow', line: 'bow', tier: 1, cost: { wood: 25, cash: 40 },
    desc: 'Slung on your back and always loaded. It shoots the nearest mutant by itself, ravens included, whatever your hands are doing.',
    damage: 0, chop: 1, swing: 1, range: 6, every: 1.5, bolt: 2,
  },
  arbalest: {
    id: 'arbalest', name: 'Arbalest', icon: 'icon_arbalest', line: 'bow', tier: 2, cost: { wood: 40, cash: 90 },
    desc: 'A steel prod wound back with a windlass. It reaches further, shoots faster and hits harder.',
    damage: 0, chop: 1, swing: 1, range: 8, every: 1, bolt: 3,
  },
};
/** The weapons in shop order, and what each line is called (with what you carry before buying anything). */
export const WEAPON_IDS: WeaponId[] = ['steelAxe', 'battleAxe', 'crossbow', 'arbalest'];
export const WEAPON_LINES: Record<WeaponLine, { name: string; base: string; icon: string }> = {
  axe: { name: 'Axes', base: "Woodcutter's Axe", icon: 'icon_hero_axe' },
  bow: { name: 'Crossbows', base: 'No crossbow yet', icon: 'icon_crossbow' },
};

export const RES_COLORS: Record<ResourceKey, string> = { food: '#e8686a', wood: '#c58b4f', coal: '#3a3f4a', iron: '#9aa6b8', cash: '#4cc35a' };

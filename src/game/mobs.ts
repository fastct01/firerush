/**
 * The mutants: every attacker of the mob-rush game. What each one is, what it does, and which
 * sheets of the mutant pack draw it.
 *
 * Numbers here are a mob at wave 1. Health and bite grow with the wave through mobHp() and
 * mobBite() in balance.ts; speed, range and timing never grow, so a tower's reach means the same
 * thing at wave 5 and at wave 500.
 *
 * Drawing: a sprite key names three sheets in the atlas, `${sprite}_idle` (4 frames),
 * `${sprite}_walk` (8) and `${sprite}_attack` (6), each with 8 facing rows in dirOf() order, so
 *     atlas.dirFrame(`${def.sprite}_walk`, mob.dir, Math.floor(time * 10 + mob.id))
 * works exactly as it does for the wolf today. Pass `scale` to SceneRenderer.push() (bosses are
 * their animal drawn larger). A flyer has no shadow in its frames: draw `fx_shadow` at its tile.
 */
import { bounty, mobBite, mobHp } from './balance';

export type Size = 'S' | 'M' | 'L' | 'XL';

export type MobId =
  | 'wolf' | 'bear' | 'boar' | 'fox' | 'twinjaw' | 'raven'
  | 'muskox' | 'crustbear' | 'mammoth' | 'brute' | 'fume' | 'worm';

export type BossId = 'denMother' | 'oldWhite' | 'matriarch' | 'drummer' | 'plume';

export type TraitId =
  | 'club' | 'charge' | 'slip' | 'twoHeads' | 'crust' | 'flying' | 'frontPlate' | 'gum'
  | 'trample' | 'lob' | 'snuff' | 'coldBound' | 'burrow'
  | 'howl' | 'ignoreTimber' | 'stampede' | 'drumGum' | 'stripHeat';

/** The rules behind each trait, as numbers. Times in real seconds, distances in tiles. */
export const TRAIT = {
  /** Bear: the clubbed foreleg. Its bites on buildings are already in wallBite; a blow knocks a person back this far. */
  club: { knockback: 1 },
  /** Boar: runs at this speed once it has a straight run-up, and its first hit on a wall does wallMul times the damage. A spike pit ends the charge. */
  charge: { speed: 3.4, runUp: 4, wallMul: 3 },
  /** Fox: never bites walls. It goes through any open gate, then for crew outdoors, then for stores: food taken per bite at a store. */
  slip: { steal: 2 },
  /** Twinjaw: two heads bite in turn, so it bites twice per biteEvery. */
  twoHeads: { bites: 2 },
  /**
   * The sludge crust (twinjaw, crusted bear, Old White). It ignores frostArmour(celsius) of all damage
   * where it stands, and it is a negative heat source in its own cell (degC per heat-second, the unit
   * of BUILDINGS.source: a campfire is +160). Cap the sum per cell so a big pack cannot blow up the solver.
   */
  crust: { source: -20, cellFloor: -160 },
  /** Raven: ignores walls and the flow field, flies straight at the nearest person or tower. Ballista, Mortar, pits and dogs cannot touch it. */
  flying: { height: 0.98 },
  /** Musk ox: damage arriving within this angle of its facing is multiplied by frontMul. */
  frontPlate: { halfAngle: 60, frontMul: 0.5 },
  /** Crusted bear: a tower it bites does not shoot for this long. */
  gum: { seconds: 3 },
  /** Mammoth: a wall below the stone tier (Palisade level 6) takes this multiple of its wallBite, which is one step. Stone takes the plain bite. */
  trample: { timberMul: 20, stoneFromLevel: 6 },
  /** Brute: stops at this range and throws a drum every `every` seconds: damage to the building it lands on, and a pool that chills like `pool` crusted mobs for `poolSeconds`. */
  lob: { range: 11, every: 4, damage: 12, pool: 3, poolSeconds: 8 },
  /** Fume: any fire it touches (Brazier, campfire, torch, never the furnace) is out for this long. It has no bite. */
  snuff: { seconds: 10, reach: 1 },
  /** Fume: cannot enter a cell warmer than this. A warm ring is a wall to it. */
  coldBound: { celsius: 0 },
  /** Sludge worm: travels under the ice at its speed, unseen and untouchable. The ice cracks for `warn` seconds at a spot inside the walls, then it is up and bites whatever is in `reach`. It goes under again if nothing is in reach for `leave` seconds. */
  burrow: { warn: 3, reach: 1.6, leave: 12 },

  /** Den Mother: every `every` seconds she howls up `wolves` wolves at the edge of the map, at the wave's level. */
  howl: { every: 10, wolves: 6 },
  /** Old White: timber walls do not stop him at all; he walks through and they break. Stone holds as it holds a mammoth. */
  ignoreTimber: { stoneFromLevel: 6 },
  /** The Matriarch: walks a straight line to the furnace and never re-paths; everything in the line takes her wallBite every step. */
  stampede: { width: 2 },
  /** The Drummer: his drums land on towers first, and a hit tower is gummed for this long. */
  drumGum: { seconds: 5, every: 3 },
  /** The Plume: while it lives the heat field loses heat this many times as fast (the cold-front multiplier the game already has). */
  stripHeat: { lossMul: 3 },
} as const;

export interface MobDef {
  name: string;
  /** Atlas key of its sheets and still. */
  sprite: string;
  /** Draw scale: 1 for every ordinary mob. */
  scale: number;
  size: Size;
  /** Base health. Also what it costs the wave director, and what its bounty is paid on. */
  hp: number;
  /** Tiles per second. */
  speed: number;
  /** Health one bite takes from a person or a dog, and seconds between bites. */
  bite: number;
  biteEvery: number;
  /** Health one bite takes from a building (0: it never attacks buildings). */
  wallBite: number;
  /** The first wave it can come in. */
  from: number;
  /** How often the director picks it among mobs of its weight class. */
  weight: number;
  /** Health bar height above its feet in game iso pixels, and half its length in tiles (ring, spacing, hit test). */
  barY: number;
  radius: number;
  /** Food its carcass gives to whoever kills it by hand (the settlement scenario; the campaign rolls CAMPAIGN.meatChance for one piece). */
  meat: number;
  traits: readonly TraitId[];
  /** What the player needs to know (shown in the log when one first appears). */
  note: string;
  /** What stops it. */
  answer: string;
}

export const MOBS: Record<MobId, MobDef> = {
  wolf: {
    name: 'Wolf', sprite: 'mutant_wolf', scale: 1, size: 'S', hp: 3, speed: 2.1, bite: 7, biteEvery: 1.3, wallBite: 6, from: 1, weight: 10,
    barY: 38, radius: 0.5, meat: 4, traits: [], note: 'Comes in numbers.', answer: 'Any tower, any wall.',
  },
  bear: {
    name: 'Bear', sprite: 'mutant_bear', scale: 1, size: 'L', hp: 10, speed: 1.5, bite: 14, biteEvery: 1.9, wallBite: 16, from: 1, weight: 10,
    barY: 47, radius: 0.74, meat: 14, traits: ['club'], note: 'One foreleg has grown into a club. It tears walls down nearly three times as fast as a wolf.', answer: 'Ballista, the hero.',
  },
  boar: {
    name: 'Boar', sprite: 'mutant_boar', scale: 1, size: 'M', hp: 6, speed: 1.8, bite: 9, biteEvery: 1.5, wallBite: 8, from: 4, weight: 8,
    barY: 40, radius: 0.52, meat: 8, traits: ['charge'], note: 'Charges the first wall it meets for triple damage.', answer: 'A spike pit stops the charge.',
  },
  fox: {
    name: 'Two-tail fox', sprite: 'mutant_fox', scale: 1, size: 'S', hp: 2, speed: 2.8, bite: 4, biteEvery: 0.9, wallBite: 0, from: 7, weight: 5,
    barY: 38, radius: 0.42, meat: 2, traits: ['slip'], note: 'Slips through open gates and goes for crew and stores.', answer: 'Kennel dogs.',
  },
  twinjaw: {
    name: 'Twinjaw', sprite: 'mutant_twinjaw', scale: 1, size: 'S', hp: 4, speed: 2.3, bite: 5, biteEvery: 1.3, wallBite: 7, from: 11, weight: 7,
    barY: 38, radius: 0.5, meat: 4, traits: ['twoHeads', 'crust'], note: 'Two heads and a sludge crust. It chills the ground it stands on.', answer: 'Warm ground, a Brazier.',
  },
  raven: {
    name: 'Bone-wing raven', sprite: 'mutant_raven', scale: 1, size: 'S', hp: 2, speed: 2.6, bite: 3, biteEvery: 1.0, wallBite: 0, from: 12, weight: 5,
    barY: 68, radius: 0.34, meat: 1, traits: ['flying'], note: 'Flies over walls. Ballista, Mortar and pits cannot touch it.', answer: 'Watchtower, Bolt thrower.',
  },
  muskox: {
    name: 'Musk ox', sprite: 'mutant_muskox', scale: 1, size: 'L', hp: 14, speed: 1.3, bite: 16, biteEvery: 2.2, wallBite: 20, from: 16, weight: 6,
    barY: 54, radius: 0.78, meat: 18, traits: ['frontPlate'], note: 'Takes half damage from the front.', answer: 'A Ballista pierces it; flank it.',
  },
  crustbear: {
    name: 'Crusted bear', sprite: 'mutant_crustbear', scale: 1, size: 'L', hp: 14, speed: 1.5, bite: 16, biteEvery: 1.9, wallBite: 18, from: 21, weight: 6,
    barY: 47, radius: 0.74, meat: 14, traits: ['club', 'crust', 'gum'], note: 'Plated in frozen sludge. A tower it hits is gummed up for 3 seconds.', answer: 'A Brazier, focus fire.',
  },
  mammoth: {
    name: 'Mammoth', sprite: 'mutant_mammoth', scale: 1, size: 'XL', hp: 60, speed: 0.9, bite: 40, biteEvery: 2.8, wallBite: 60, from: 25, weight: 3,
    barY: 94, radius: 1.3, meat: 40, traits: ['trample'], note: 'Four tusks. It walks through timber walls; only stone holds it.', answer: 'Mortar, Ballista.',
  },
  brute: {
    name: 'Brute', sprite: 'mutant_brute', scale: 1, size: 'XL', hp: 30, speed: 1.2, bite: 20, biteEvery: 2.0, wallBite: 24, from: 31, weight: 3,
    barY: 124, radius: 0.74, meat: 20, traits: ['lob'], note: 'Throws leaking drums 11 tiles, one more than a new Watchtower reaches.', answer: 'A Ballista, or go out and get it.',
  },
  fume: {
    name: 'Fume', sprite: 'mutant_fume', scale: 1, size: 'M', hp: 5, speed: 2.4, bite: 0, biteEvery: 1, wallBite: 0, from: 41, weight: 4,
    barY: 52, radius: 0.32, meat: 0, traits: ['snuff', 'coldBound'], note: 'A cloud off the spill. It puts out any fire it touches and cannot cross warm ground.', answer: 'Keep the ring warm.',
  },
  worm: {
    name: 'Sludge worm', sprite: 'mutant_worm', scale: 1, size: 'L', hp: 20, speed: 1.0, bite: 14, biteEvery: 1.6, wallBite: 14, from: 51, weight: 3,
    barY: 62, radius: 0.62, meat: 10, traits: ['burrow'], note: 'Comes up through the ice inside the walls, three seconds after it cracks.', answer: 'Pits inside, a Kennel.',
  },
};

export const MOB_IDS = Object.keys(MOBS) as MobId[];

export interface BossDef {
  name: string;
  sprite: string;
  scale: number;
  /** The mob whose speed, bites, bar height and traits it starts from. */
  base: MobId;
  /** Its own traits, on top of the base mob's. */
  traits: readonly TraitId[];
  note: string;
}

/** Bosses take the tenth waves in this order, then come round again. */
export const BOSS_ORDER: readonly BossId[] = ['denMother', 'oldWhite', 'matriarch', 'drummer', 'plume'];

export const BOSSES: Record<BossId, BossDef> = {
  denMother: { name: 'Den Mother', sprite: 'boss_den_mother', scale: 1.9, base: 'wolf', traits: ['howl'], note: 'Three heads. Howls up six more wolves every 10 seconds.' },
  oldWhite: { name: 'Old White', sprite: 'boss_old_white', scale: 1.7, base: 'crustbear', traits: ['ignoreTimber'], note: 'Crusted from nose to tail. Ignores timber walls altogether.' },
  matriarch: { name: 'The Matriarch', sprite: 'boss_matriarch', scale: 1.22, base: 'mammoth', traits: ['stampede'], note: 'Tramples whatever is in her line and never turns aside.' },
  drummer: { name: 'The Drummer', sprite: 'boss_drummer', scale: 1.28, base: 'brute', traits: ['drumGum'], note: 'Every drum it throws gums up the tower it lands on.' },
  plume: { name: 'The Plume', sprite: 'boss_plume', scale: 2.0, base: 'fume', traits: ['stripHeat'], note: 'The spill on the wind: heat is stripped three times as fast while it lives.' },
};

/**
 * What a boss gains each time the five have all been met (lap 1 from wave 60, lap 2 from 110, ...).
 * They add up: on lap 3 a boss has all three.
 */
export const LAP_GIFTS = [
  { id: 'escort', note: 'Comes with two pack leaders.', leaders: 2 },
  { id: 'enrage', note: 'Below half health it moves and bites 40% faster.', below: 0.5, mul: 1.4 },
  { id: 'regrow', note: 'Out of reach of every tower it regrows 1% of its health a second.', perSecond: 0.01 },
] as const;

/** A pack leader (every fifth wave): the heaviest ground mob of its pack, drawn this much larger. */
export const LEADER_SCALE = 1.35;

/** Yours: the Kennel's sled dogs. Health and bite at Kennel level 1; both follow the Kennel's level. */
export const DOG = { name: 'Sled dog', sprite: 'unit_dog', scale: 1, hp: 12, speed: 3.0, bite: 1.5, biteEvery: 1.0, leash: 8, barY: 40, radius: 0.44 } as const;

/** The boss of wave w (a multiple of 10) and how many times the five have come round before it. */
export function bossOf(w: number): { id: BossId; lap: number } {
  const n = Math.max(0, Math.floor(w / 10) - 1);
  return { id: BOSS_ORDER[n % BOSS_ORDER.length], lap: Math.floor(n / BOSS_ORDER.length) };
}

/** Mobs the director may use in wave w. */
export const unlocked = (w: number): MobId[] => MOB_IDS.filter((id) => MOBS[id].from <= w);

/** A mob's numbers in wave w, ready to spawn. */
export function mobAt(id: MobId, w: number): { id: MobId; hp: number; bite: number; wallBite: number; bounty: number } {
  const d = MOBS[id];
  return { id, hp: mobHp(d.hp, w), bite: mobBite(d.bite, w), wallBite: mobBite(d.wallBite, w), bounty: bounty(d.hp, w) };
}

import { Rng } from '../engine/rng';
import { CommandRecorder, type Command } from './commands';
import {
  ANIMALS, ARMOUR, BUILDINGS, CAMPAIGN, CARRY, DAYS_TO_SURVIVE, DEFENCE_TYPES, FURNACE_LEVELS, HEAT, HERO, HOURS_PER_TICK, HUNT, MAX_LEVEL, RAID, SAFE, START,
  SPEED, STOCKPILE_BOOST, STOCKPILE_RANGE, SURVIVOR, TICK_DT, TICK_HZ, Terrain, WEAPONS, axeDamage, biteFactor, killsForLevel, levelFactor, lullAfter,
  type BuildingType, type Cost, type ResourceKey, type Wave, type WeaponDef, type WeaponId, type WeaponLine,
} from './config';
import { frostArmour, upgradeCost } from './balance';
import { DEFENCES, RULES, rangeAt, shotAt, upgradePrice } from './defences';
import { FlowField, FlowFieldCache, footprintGoals, integrationField, nearestPassable, nextTile, type Grid, type Tile, type Window } from './flowField';
import { buildCellParams, computeShelter, type HeatExtras } from './heatCoupling';
import { BOSSES, LAP_GIFTS, MOBS, TRAIT, mobAt, type BossId, type MobId, type TraitId } from './mobs';
import { mobBite } from './balance';
import { DIRECTOR, RELICS, planWave, schedule, strike, waveDetail, waveName, type Relic, type Spawn, type WaveBig, type WaveGroup, type WavePlan } from './waves';
import { SnowTrails } from './snowTrails';
import { preparePlans, type PrepPlan } from './prepare';
import { weatherAt, type Weather } from './weather';
import { BREAKABLE, CAMP_DECOR, CAMP_RUINS, FURNACE_X, FURNACE_Y, SPAWN_X, SPAWN_Y, World, maxHp, propId, tileKey, type Building, type Scenario } from './world';
import { RUIN_BODIES, bodyOf, pushOut } from './bodies';
import { doorOf, doorTilesOf, flipOf } from './orient';

/** The relics a dead boss can leave here: those of waves.ts whose effect the campaign has (no Firerush, Kennel or haulers yet). */
export const RELIC_POOL: readonly Relic[] = RELICS.filter((r) => ['whetstone', 'spyglass', 'ledger', 'furs', 'saltlick'].includes(r.id));

const NAMES = [
  'Anya', 'Boris', 'Clara', 'Dmitri', 'Elsa', 'Fyodor', 'Greta', 'Hugo', 'Inga', 'Jonas', 'Katya', 'Lev',
  'Mira', 'Nils', 'Olga', 'Pavel', 'Rosa', 'Sven', 'Tanya', 'Ulf', 'Vera', 'Yuri', 'Zoya', 'Arvid',
  'Bea', 'Casimir', 'Dagny', 'Emil', 'Freya', 'Gustav', 'Hilde', 'Ivo', 'Juno', 'Kai', 'Lotte', 'Magnus',
];

export type SurvivorState = 'idle' | 'walking' | 'working' | 'resting' | 'sick';

export type WorkKind = 'chop' | 'mine' | 'hunt' | 'hare' | 'fight' | 'build' | 'smash';

/**
 * Facing as one of 8 screen directions, in the asset sheets' row order:
 * 0 S (towards the camera), 1 SW, 2 W, 3 NW, 4 N, 5 NE, 6 E, 7 SE.
 */
export function dirOf(dx: number, dy: number): number {
  const a = Math.atan2((dx + dy) * 0.5, dx - dy);
  return ((Math.round((a - Math.PI / 2) / (Math.PI / 4)) % 8) + 8) % 8;
}

/** Something the controlled villager can work on right now. */
export interface WorkTarget {
  kind: WorkKind;
  label: string;
  /** Tile (chop / mine), deer index (hunt), animal index (hare / fight) or building id (build). */
  ref: number;
  /** 'smash': the sprite of the prop or ruin being smashed (World.BREAKABLE); x, y is where it stands. */
  prop?: string;
  x: number;
  y: number;
}

export interface Survivor {
  id: number;
  name: string;
  x: number;
  y: number;
  alive: boolean;
  health: number;
  cold: number;
  /** Meals missed in a row. */
  hunger: number;
  sick: boolean;
  jobId: number;
  homeId: number;
  /** Building the survivor is currently inside (0 = outdoors). */
  inside: number;
  state: SurvivorState;
  /** Last temperature read back from the heat field at the survivor's location. */
  temp: number;
  /** Idle offset around the hearth. */
  idleX: number;
  idleY: number;
  facing: number;
  walkPhase: number;
  /** Position at the start of the current tick, for smooth interpolated rendering. */
  px: number;
  py: number;
  /** Current waypoint (tile centre), NaN when none. */
  wx: number;
  wy: number;
  /** What they are doing, for the UI ("Chopping", "Building Cabin", …). */
  task: string;
  /** Progress of the current work cycle 0..1 (for progress bars). */
  workProgress: number;
  /** Seconds accumulated in the current work cycle. */
  workT: number;
  /** Facing, 0..7 (see dirOf). */
  dir: number;
  /** What they carry over their head (visual only), and for how much longer (seconds). */
  carry: ResourceKey | '';
  carryT: number;
  /** Breath for running, 0..100 (only the controlled villager runs). */
  stamina: number;
  /** Logs chopped and carried in a stack, not yet stored: they count once dropped at the Wood Storage. */
  woodStack: number;
  /** Meat (food) from hunting, carried the same way; in the campaign it is raw until cooked at the lit furnace. */
  meatStack: number;
  /** Running this tick, and out of breath until stamina recovers. */
  running: boolean;
  winded: boolean;
}

/** A deer, or (one in four, `moose`) a moose: drawn bigger, hunted the same way for the same meat. Both are infected, like everything else out there. */
export interface Deer { x: number; y: number; tx: number; ty: number; wait: number; facing: number; dir: number; moose?: boolean }

export type AnimalKind = 'hare' | MobId;

/**
 * A mutant on the attack: its numbers in its wave, its traits, how it is drawn (mobs.ts), and the
 * state its traits keep. A boss or a pack leader is its base animal with more health, drawn larger.
 */
export interface Mob {
  id: MobId;
  name: string;
  sprite: string;
  scale: number;
  maxHp: number;
  bite: number;
  biteEvery: number;
  wallBite: number;
  speed: number;
  bounty: number;
  /** Food its carcass gives to whoever kills it by hand (the settlement scenario; the campaign rolls CAMPAIGN.meatChance for one piece). */
  meat: number;
  traits: readonly string[];
  boss?: BossId;
  leader?: boolean;
  /** What a boss has gained from earlier laps (LAP_GIFTS ids). */
  gifts: readonly string[];
  /** The wave it belongs to. */
  wave: number;
  /** Trait state: a timer (howl, the worm's crack), the boar's straight run so far, the worm still under the ice, the sludge crust's armour and the heat where it stands. */
  t: number;
  run: number;
  under: boolean;
  armour: number;
  temp: number;
}

/** Hares (small game) and the mutants of the solo game. */
export interface Animal {
  id: number;
  kind: AnimalKind;
  x: number;
  y: number;
  tx: number;
  ty: number;
  wait: number;
  dir: number;
  hp: number;
  state: 'idle' | 'walk' | 'attack' | 'flee';
  /** Survivor being stalked (0 = none). */
  target: number;
  /** Seconds into the current bite. */
  attackT: number;
  /** Has bitten someone (for the warning). */
  bitten: boolean;
  /** Part of an attack: heads for the furnace and breaks whatever is in its way. */
  raid?: boolean;
  /** The mutant it is (every predator; filled in on the spot for one put there by hand). */
  mob?: Mob;
}

/** One day of the campaign: what the player should get done, and whether it is. */
export interface DayPlan { day: number; title: string; goals: { text: string; done: boolean }[] }

/**
 * Visual / audio effect cues emitted by the simulation (an axe blow landing, a tree
 * falling…). They never affect game state; the renderer drains them each frame.
 */
export interface GameFx {
  kind: 'chop' | 'fell' | 'mine' | 'hunt' | 'build' | 'built' | 'strike' | 'bite' | 'deposit'
    /** Campaign: a tower's arrow, a building bitten or brought down, a sale, a workplace's output, spending, a wave arriving. */
    | 'arrow' | 'damage' | 'collapse' | 'sale' | 'yield' | 'spend' | 'raid' | 'repair' | 'levelup'
    /** Campaign: a bolt from your own crossbow (from you at hx, hy to the animal), a weapon bought, and a piece of cooked meat eaten by hand. */
    | 'bolt' | 'gear' | 'eat'
    /** The axe swung at nothing (the work key with nothing in reach): a whoosh, as the blade goes round. */
    | 'swing'
    /** The waves: the horizon glows where they will come from, the howling, a brute's drum landing, the ice cracking and a worm coming up. */
    | 'glow' | 'howl' | 'drum' | 'crack' | 'surface'
    /** A blow on a sign, crate or waste drum, and the blow that breaks it (variant: its material, World.BREAKABLE mat). */
    | 'smash' | 'shatter';
  /** Where it happened (tiles). */
  x: number;
  y: number;
  /** Who did it (tiles), to aim chips and falling trees away from them. */
  hx: number;
  hy: number;
  /** Tree variant for 'fell', deer facing (±1) for 'hunt'; resource gained for floating text. */
  variant?: number;
  gain?: string;
  /** Which animal was killed or struck ('hunt', 'strike', 'bite'). */
  animal?: AnimalKind | 'deer';
  /** Facing of that animal (0..7), the sprite it is drawn with and its scale (a mutant that died or surfaced). */
  dir?: number;
  sprite?: string;
  scale?: number;
  /** Show it but make no sound (a piece of meat coming off the fire). */
  quiet?: boolean;
}

export interface GameEvent { seq: number; tick: number; day: number; text: string; kind: 'info' | 'warn' | 'bad' | 'good' }

export type GameStatus = 'playing' | 'won' | 'lost';
/** The stores the campaign camp always keeps one of (Game.lastStore). */
export const KEEP_ONE: readonly BuildingType[] = ['woodpile', 'larder', 'tradepost'];

/** A probe target: which entity a probed temperature belongs to. */
export type ProbeTarget = { kind: 's'; id: number } | { kind: 'b'; id: number } | { kind: 'a'; id: number };

export interface GameOptions {
  /** 'solo': the seven-day campaign (the game). 'settlement': the full furnace town (benchmarks, tests). */
  scenario?: Scenario;
}

export class Game {
  world = new World();
  rng: Rng;
  /** The meat rolls have their own stream, so a kill that drops nothing does not change the rest of the seeded world. */
  private meatRng: Rng;
  /** Odds that a kill by hand gives its one piece of meat in the campaign (CAMPAIGN.meatChance; tests set it to 0 or 1). */
  meatOdds = CAMPAIGN.meatChance;
  readonly scenario: Scenario;
  tick = 0;
  /** Game time in days (0-based). Starts at 06:00 on day 1. */
  time = 0.25;
  resources: Record<ResourceKey, number>;
  furnaceLevel: number;
  coalAvailable = true;
  woodAvailable = true;
  survivors: Survivor[] = [];
  deer: Deer[] = [];
  private deerRespawns: number[] = [];
  /** Deer spawned so far: every fourth is a moose (a count, not a roll, so the game's random sequence is untouched). */
  private deerBorn = 0;
  /** Hares, wolves and bears (solo game only, so benchmarks are unaffected). */
  animals: Animal[] = [];
  private nextAnimalId = 1;
  events: GameEvent[] = [];
  status: GameStatus = 'playing';
  weather: Weather;
  shelter: Float32Array;
  private shelterSector = -1;
  private shelterVersion = -1;
  /** Set when the heat parameters must be rebuilt. */
  paramsDirty = true;
  flow: FlowFieldCache;
  recorder = new CommandRecorder();
  private pending: Command[] = [];
  private nextSurvivorId = 1;
  /** Timed refugee waves (settlement scenario only; the solo game uses village levels). */
  private arrivals = [
    { time: 2.5, count: 4 },
    { time: 7.5, count: 5 },
    { time: 13.5, count: 6 },
    { time: 20.5, count: 5 },
  ];
  /** Totals for statistics. */
  produced: Record<ResourceKey, number> = { food: 0, wood: 0, coal: 0, iron: 0, cash: 0 };
  deaths = 0;

  /** The villager the player controls (0 = none, pure management). */
  controlledId = 0;
  private input = { mx: 0, my: 0, act: false, run: false };
  /** Click-to-move destination, and whether to work on arrival. */
  private gotoTarget: { x: number; y: number } | null = null;
  /** Path field towards the click target (tiles next to it if it is blocked). */
  private gotoField: FlowField | null = null;
  private autoAct = false;
  /** The work key was pressed: swing the axe once even if there is nothing in reach (see updateHero). */
  private swingQueued = false;
  /** What the controlled villager could work on right now (for the prompt). */
  heroTarget: WorkTarget | null = null;
  /** Game hours per tick and real seconds per day: the campaign's day is longer than the benchmark scenario's. */
  readonly hpt: number;
  readonly daySeconds: number;
  /** Campaign: the wave that comes next (index into WAVES), whether one is under way, and how many were beaten off. */
  /** The hunt: attacks begun and beaten off so far, whether one is under way, and when the next begins (game days). */
  raid = { next: 0, active: false, survived: 0, at: Infinity };
  /** The attack (raid.next) a plan has already been chosen for, so the offer is made once per quiet spell. */
  preparedFor = -1;
  /** Predators killed (by you or your towers), and the level those kills have earned. */
  kills = 0;
  level = 1;
  /** Personal weapons (campaign): the tier owned in each line (0 = the plain axe, no crossbow), and seconds until the crossbow is loaded again. */
  armed: Record<WeaponLine, number> = { axe: 0, bow: 0 };
  /** Levels of armour bought (campaign): each one makes bites hurt 10% less, for dollars alone. */
  armour = 0;
  /** Levels of carry and speed bought (campaign, up to CARRY.max and SPEED.max): more logs to a stack, faster feet. */
  carryLevel = 0;
  speedLevel = 0;
  private boltIn = 0;
  /** Cooked meat eaten by hand (campaign): pieces so far, and seconds until you can take the next bite. */
  eaten = 0;
  eatIn = 0;
  private raidField: FlowField | null = null;
  /** A fox's way in: the path to the furnace through gates, never through walls. */
  private slipField: FlowField | null = null;
  /** The attack under way: its plan, the bodies still to appear (seconds into the wave), when the last appeared, and the side they come from. */
  private wave: { plan: WavePlan; queue: Spawn[]; t: number; lastAt: number; from: number } | null = null;
  private planCache: WavePlan | null = null;
  /** The side the next wave comes from (an angle round the furnace), and the attacks already warned of. */
  private raidFrom: number;
  private waveRng: Rng;
  private warned = { glow: -1, howl: -1 };
  /** Kinds (and bosses) that have shown themselves, each announced once. */
  private seenMobs = new Set<string>();
  /** Watchtowers gummed up with sludge and fires a fume has put out (building id -> game seconds it ends), and the cold pools drums leave. */
  gummed = new Map<number, number>();
  snuffed = new Map<number, number>();
  pools: { x: number; y: number; until: number }[] = [];
  /** The green puddles killed animals leave (game seconds they are there from / until), and whether the hero stands in
   *  the green right now (HERO.toxic; the HUD turns his health ring green). Campaign only. */
  spills: { x: number; y: number; r: number; from: number; until: number }[] = [];
  heroToxic = false;
  private wasChilled = false;
  /** Relics taken from dead bosses (ids, with repeats), and the three on offer right now (the countdown waits). */
  relics: string[] = [];
  relicOffer: Relic[] | null = null;
  /** The campaign went on past the seventh dawn. */
  endless = false;
  /** Campaign milestones: wood sold to the trader, food grown, and things that happened at least once. */
  sold = 0;
  /** Wood carried to the Wood Storage by hand (the starter story watches for the first stack). */
  hauled = 0;
  /**
   * Campaign cooking, in pieces of 1 food: raw meat lying in the Meat Larder (`raw`), cooked pieces
   * waiting on the furnace to be collected (`grill`), seconds the piece now cooking has had, and
   * all cooked so far.
   */
  raw = 0;
  grill = 0;
  grillT = 0;
  cooked = 0;
  farmed = 0;
  everLit = false;
  recruited = false;
  upgraded = false;
  /** Why the game was lost (for the end screen). */
  lostReason = '';
  /** How the last survivor to die died, as a sentence ("Anya was killed by a wolf."): the end screen says it. */
  lastDeath = '';
  private traderHere = false;
  private fullWarnedDay = { wood: 0, food: 0 };
  /** Footprints and trails in the snow (packed snow is quicker to walk on). */
  trails: SnowTrails;
  /** Effect cues for the renderer (drained every frame; capped so headless runs don't grow). */
  fx: GameFx[] = [];

  private emit(e: GameFx): void {
    this.fx.push(e);
    if (this.fx.length > 64) this.fx.shift();
    // A kill bursts into a green puddle where the body was (scene.ts splash); the hero is hurt standing in it.
    if (e.kind === 'hunt' && this.campaign) {
      const T = HERO.toxic;
      const r = Math.max(T.puddleR, ((MOBS as Record<string, { radius: number }>)[e.animal ?? '']?.radius ?? 0) * (e.scale ?? 1) * 1.3);
      this.spills = this.spills.filter((p) => p.until > this.secs);
      this.spills.push({ x: e.x, y: e.y, r, from: this.secs + T.puddleAfter, until: this.secs + T.puddleSeconds });
    }
  }

  constructor(readonly seed: number, opts: GameOptions = {}) {
    this.scenario = opts.scenario ?? 'solo';
    this.rng = new Rng(seed);
    this.waveRng = new Rng((seed ^ 0x5bd1e995) >>> 0);
    this.meatRng = new Rng((seed ^ 0x2c1b3c6d) >>> 0);
    this.raidFrom = this.waveRng.next() * Math.PI * 2;
    const start = this.scenario === 'solo' ? CAMPAIGN.start : START;
    this.daySeconds = this.scenario === 'solo' ? CAMPAIGN.daySeconds : 24 / (HOURS_PER_TICK * TICK_HZ);
    this.hpt = 24 / (this.daySeconds * TICK_HZ);
    this.resources = { food: start.food, wood: start.wood, coal: start.coal, iron: start.iron, cash: start.cash };
    this.furnaceLevel = start.furnaceLevel;
    this.world.generate(seed, this.scenario);
    this.flow = new FlowFieldCache(this.world);
    this.trails = new SnowTrails();
    this.weather = weatherAt(this.time, seed, this.coldPerDay);
    this.shelter = new Float32Array(this.world.w * this.world.h);
    if (this.scenario === 'solo') {
      // You start alone; travellers join later, when there is a bed for them.
      const hero = this.spawnSurvivor(FURNACE_X + 2.5, FURNACE_Y + 5.6);
      this.controlledId = hero.id;
      for (let i = 1; i < CAMPAIGN.survivors; i++) this.spawnSurvivor(FURNACE_X + 1.5 + this.rng.range(-3, 3), FURNACE_Y + 5.2 + this.rng.range(0, 2.5));
      this.raid.at = this.time + HUNT.firstAfter / this.daySeconds;
    } else {
      for (let i = 0; i < START.survivors; i++) this.spawnSurvivor(FURNACE_X + 1.5 + this.rng.range(-4, 4), FURNACE_Y + 4.5 + this.rng.range(0, 3));
    }
    for (let i = 0; i < 5; i++) this.spawnDeer(SPAWN_X, SPAWN_Y);
    for (const b of this.world.buildings.values()) this.autoFill(b);
    this.assignHomes();
    if (this.scenario === 'solo') {
      this.log('Day 1. You are alone at an abandoned camp. Chop wood, light the furnace, and keep your axe close: something is coming.', 'info');
    } else {
      this.log('Day 1. The furnace is lit. Keep the fire burning for 30 days.', 'info');
    }
  }

  // ---- helpers ---------------------------------------------------------------------------

  get day(): number { return Math.floor(this.time) + 1; }
  get hour(): number { return (this.time % 1) * 24; }
  get alive(): Survivor[] { return this.survivors.filter((s) => s.alive); }
  get hero(): Survivor | undefined { return this.controlledId ? this.survivors.find((s) => s.id === this.controlledId && s.alive) : undefined; }
  /** Beds in a building at its level. */
  housingOf(b: Building): number { return Math.floor((BUILDINGS[b.type].housing ?? 0) * levelFactor(b.level)); }
  get housing(): number {
    let n = 0;
    for (const b of this.world.buildings.values()) if (b.built) n += this.housingOf(b);
    return n;
  }

  // ---- campaign rules ----------------------------------------------------------------------

  /** The seven-day game (as opposed to the benchmark settlement). */
  get campaign(): boolean { return this.scenario === 'solo'; }
  get daysToSurvive(): number { return this.campaign ? CAMPAIGN.days : DAYS_TO_SURVIVE; }
  /** The campaign is won at dawn after the last night. */
  get endTime(): number { return this.campaign ? CAMPAIGN.days + SURVIVOR.wakeAt / 24 : DAYS_TO_SURVIVE; }
  /** The furnace has something to burn: wood in the campaign, coal in the settlement scenario. */
  get furnaceFuelled(): boolean { return this.campaign ? this.woodAvailable : this.coalAvailable; }
  /** The furnace is actually giving heat. */
  get furnaceLit(): boolean {
    const f = this.world.furnace();
    return !!f && f.built && this.furnaceLevel > 0 && this.furnaceFuelled;
  }

  private count(type: Building['type']): number {
    let n = 0;
    for (const b of this.world.buildings.values()) if (b.built && b.type === type) n++;
    return n;
  }

  /** How much wood or food the camp can hold (the campaign only; everything else is unlimited). */
  capacity(res: ResourceKey): number {
    if (!this.campaign || (res !== 'wood' && res !== 'food')) return Infinity;
    let cap = CAMPAIGN.capacity[res];
    for (const b of this.world.buildings.values()) {
      if (!b.built) continue;
      if (b.type === 'storage') cap += CAMPAIGN.storageBonus[res] * levelFactor(b.level);
      if (b.type === 'larder' && res === 'food') cap += CAMPAIGN.larderBonus * (b.level - 1);
    }
    return Math.round(cap);
  }

  /** How many cooked pieces the furnace holds until they are collected: more with every Meat Larder level. */
  get grillCap(): number {
    let best = 1;
    for (const b of this.world.buildings.values()) if (b.built && b.type === 'larder') best = Math.max(best, b.level);
    return CAMPAIGN.grill.batch + CAMPAIGN.grill.perLarderLevel * (best - 1);
  }
  /** Logs a tree gives before it falls (the campaign's forest is richer). */
  get treeWood(): number { return this.campaign ? CAMPAIGN.treeWood : HERO.treeWood; }
  /** Is a piece of raw meat from the larder over the fire right now? */
  get cooking(): boolean { return this.campaign && this.raw > 0 && this.furnaceLit && this.grill < this.grillCap; }

  /**
   * Raw meat in the Meat Larder cooks by itself, one piece at a time, while the furnace burns.
   * A cooked piece waits on the furnace until you collect it (cooking pauses while the furnace is
   * full); if you missed a meal, you eat it straight off the fire instead.
   */
  private updateGrill(): void {
    if (!this.cooking) return;
    this.grillT += TICK_DT;
    if (this.grillT < CAMPAIGN.grill.seconds) return;
    this.grillT = 0;
    this.raw--;
    this.cooked++;
    const h = this.hero;
    if (h && h.hunger > 0) {
      h.hunger = 0;
      this.log('You ate a piece of meat straight off the fire.', 'good');
      return;
    }
    this.grill++;
    if (!this.firstMealLogged) {
      this.firstMealLogged = true;
      this.log('The first piece of meat is cooked. Tap the furnace to collect cooked meat into the food store.', 'good');
    }
  }
  private firstMealLogged = false;

  /** Where the travelling trader stands, or null while he is away (he needs a Trade Stall to stop at). */
  get trader(): { x: number; y: number } | null {
    if (!this.campaign || this.day < CAMPAIGN.traderFromDay) return null;
    const h = this.hour;
    if (h < CAMPAIGN.traderHours[0] || h >= CAMPAIGN.traderHours[1]) return null;
    for (const b of this.world.buildings.values()) if (b.built && b.type === 'tradepost') return { x: b.x + b.w / 2 + 0.35, y: b.y + b.h / 2 - 0.25 };
    return null;
  }

  /** Degrees the weather cools per day: the campaign's winter closes in much faster. */
  private get coldPerDay(): number | undefined { return this.scenario === 'solo' ? CAMPAIGN.coldPerDay : undefined; }
  /** The attack that is coming (or under way): what the wave director has planned for it. Null outside the campaign. */
  get nextWave(): Wave | null {
    if (!this.campaign || !isFinite(this.raid.at)) return null;
    const plan = this.planFor(this.waveNo);
    const count = (id: MobId) => plan.groups.find((g) => g.mob === id)?.count ?? 0;
    return {
      day: Math.floor(this.raid.at) + 1, hour: (this.raid.at % 1) * 24,
      wave: plan.wave, kind: plan.kind, boss: plan.bigs.find((b) => b.kind === 'boss')?.name,
      name: waveName(plan), detail: waveDetail(plan), bodies: plan.bodies, wolves: count('wolf'), bears: count('bear'),
    };
  }
  /** Real seconds until the next attack begins: 0 while one is under way, -1 when there is none. */
  get attackIn(): number {
    if (!this.nextWave) return -1;
    if (this.raid.active) return 0;
    return Math.max(0, (this.raid.at - this.time) * this.daySeconds);
  }
  /** Is a plan for the coming attack still to be chosen? (Quiet spell, campaign, still playing.) */
  get prepareDue(): boolean {
    return this.campaign && this.status === 'playing' && !this.raid.active && isFinite(this.raid.at) && this.preparedFor !== this.raid.next;
  }
  /** The plans on offer for the coming attack (see prepare.ts). */
  get prepPlans(): PrepPlan[] { return preparePlans(this); }
  /** Kills made at this level, and how many it takes to reach the next. */
  get levelProgress(): [number, number] {
    let before = 0;
    for (let l = 1; l < this.level; l++) before += killsForLevel(l);
    return [this.kills - before, killsForLevel(this.level)];
  }
  /** A predator is dead: it counts towards the next level, and a new level brings more of them. */
  private onKill(): void {
    this.kills++;
    const [have, need] = this.levelProgress;
    if (have < need) return;
    this.level++;
    const h = this.hero;
    if (h) h.health = Math.min(100, h.health + HUNT.healOnLevel);
    this.log(`Level ${this.level}! Your axe hits harder and bites hurt less. You are healed.`, 'good');
    if (h) this.emit({ kind: 'levelup', x: h.x, y: h.y, hx: h.x, hy: h.y, gain: `Level ${this.level}` });
  }
  /** Attackers still at large. */
  get raiders(): number { return this.animals.reduce((n, a) => n + (a.raid ? 1 : 0), 0); }

  // ---- personal weapons (campaign) -------------------------------------------------------------

  /** The weapon carried in a line, or null for the plain woodcutter's axe / no crossbow. */
  weapon(line: WeaponLine): WeaponDef | null {
    const tier = this.armed[line];
    return tier ? Object.values(WEAPONS).find((w) => w.line === line && w.tier === tier) ?? null : null;
  }
  /**
   * The campaign camp always keeps at least one Wood Stockpile, one Meat Stack and one Trade Stall (the user, 2026-11-30):
   * true for the only built one of its kind, which can then be neither demolished nor destroyed. A site still being
   * built can always be cancelled, and extra ones demolished. The settlement is unchanged.
   */
  lastStore(b: Building): boolean {
    if (!this.campaign || !b.built || !KEEP_ONE.includes(b.type)) return false;
    let n = 0;
    for (const o of this.world.buildings.values()) if (o.built && o.type === b.type) n++;
    return n <= 1;
  }

  /** Dollars for the next level of armour. */
  get armourCost(): number { return upgradeCost(ARMOUR.upgrade, this.armour + 1); }
  /** How much of a bite gets through to you: your level and your armour together. */
  get biteMul(): number { return biteFactor(this.level, this.armour); }
  /** Dollars for the next level of carry or speed, or null once the last is bought. */
  get carryCost(): number | null { return this.carryLevel < CARRY.max ? upgradeCost(CARRY.upgrade, this.carryLevel + 1) : null; }
  get speedCost(): number | null { return this.speedLevel < SPEED.max ? upgradeCost(SPEED.upgrade, this.speedLevel + 1) : null; }
  /** Logs you can carry in one stack, with the carry levels bought. */
  get woodMax(): number { return HERO.woodStackMax + CARRY.per * this.carryLevel; }
  /** Your walking speed (tiles a second, before running), with the speed levels bought. */
  get heroSpeed(): number { return HERO.speed * (1 + SPEED.per * this.speedLevel); }
  /** Damage of one axe blow: what your level gives, plus the axe's own. */
  get axeBlow(): number { return axeDamage(this.level) + (this.weapon('axe')?.damage ?? 0); }
  /** Real seconds per log, and per blow in a fight, with the axe you carry. */
  get chopSeconds(): number { return HERO.chopSeconds * (this.weapon('axe')?.chop ?? 1); }
  get fightSeconds(): number { return ANIMALS.fightSeconds * (this.weapon('axe')?.swing ?? 1); }
  /**
   * Whether a weapon can be bought now: 'ok', or why not ('owned'; 'order': the one before it in
   * its line comes first; 'cost': not enough wood or dollars; 'none': not in this scenario).
   */
  weaponState(id: WeaponId): 'ok' | 'owned' | 'order' | 'cost' | 'none' {
    const def = WEAPONS[id];
    if (!this.campaign || !def) return 'none';
    const have = this.armed[def.line];
    if (have >= def.tier) return 'owned';
    if (have < def.tier - 1) return 'order';
    return (Object.keys(def.cost) as ResourceKey[]).every((k) => this.resources[k] >= (def.cost[k] ?? 0)) ? 'ok' : 'cost';
  }

  /**
   * Whether you can eat a piece of cooked meat from the food store right now: 'ok', or why not
   * ('empty': nothing cooked in store; 'full': in full health and not hungry; 'wait': still
   * chewing the last piece; 'none': not in this scenario, or nobody to feed).
   */
  eatState(): 'ok' | 'empty' | 'full' | 'wait' | 'none' {
    const h = this.hero;
    if (!this.campaign || !h || !h.alive) return 'none';
    if (this.resources.food < 1) return 'empty';
    if (h.hunger === 0 && h.health >= 100) return 'full';
    return this.eatIn > 0 ? 'wait' : 'ok';
  }

  /** What the next level of a building costs, or null if it cannot be upgraded (further). A defence levels for dollars alone, without end. */
  upgradeCost(b: Building): Cost | null {
    const def = BUILDINGS[b.type];
    if (!def.upgradable || !b.built) return null;
    const d = DEFENCE_TYPES[b.type];
    if (d) { const cash = upgradePrice(d, b.level); return cash === null ? null : { cash }; }
    if (b.level >= MAX_LEVEL) return null;
    const wood = def.upgradeBase ?? def.cost.wood ?? 10;
    return { wood: Math.ceil(wood * 0.8 * b.level), cash: Math.max(2, Math.round(wood * 0.4)) * b.level };
  }

  /** Wood needed to make a damaged building whole again (0 if it is undamaged). */
  repairCost(b: Building): number {
    const max = maxHp(b);
    if (!b.built || !max || b.hp >= max) return 0;
    return Math.max(1, Math.ceil((1 - b.hp / max) * (BUILDINGS[b.type].cost.wood ?? 10) * 0.5));
  }

  private pay(cost: Cost): boolean {
    const keys = Object.keys(cost) as ResourceKey[];
    if (!keys.every((k) => this.resources[k] >= (cost[k] ?? 0))) return false;
    for (const k of keys) this.resources[k] -= cost[k] ?? 0;
    return true;
  }

  /** How warm a greenhouse is, 0 (frozen solid, nothing grows) .. 1 (above freezing, full harvest). */
  warmthOf(b: Building): number {
    if (!BUILDINGS[b.type].needsWarmth) return 1;
    return Math.max(0, Math.min(1, (b.temp + 12) / 12));
  }

  /** The campaign day by day: what to get done, and what is done. */
  plan(): DayPlan[] {
    const damaged = [...this.world.buildings.values()].some((b) => b.built && maxHp(b) > 0 && b.hp < maxHp(b));
    const g = (text: string, done: boolean) => ({ text, done });
    return [
      { day: 1, title: 'Alone in the cold', goals: [
        g('Light the furnace: tap it and raise the heat', this.everLit),
        g('Kill your first bear with the axe', this.kills >= 1),
        g('Build a Cabin to sleep in', this.housing > 0),
      ] },
      { day: 2, title: 'Dollars and defences', goals: [
        g('Sell some wood to the trader at the stall', this.sold > 0),
        g('Build a Watchtower (it costs dollars)', this.count('watchtower') > 0),
        g('Have a free bed, so a traveller joins you', this.recruited),
      ] },
      { day: 3, title: 'Dig in', goals: [
        g('Put up at least 8 palisade walls', this.count('wall') >= 8),
        g('Build a Greenhouse close to the furnace', this.count('greenhouse') > 0),
        g('Reach level 3', this.level >= 3),
      ] },
      { day: 4, title: 'Grow the camp', goals: [
        g('Build a Lumber Camp by the forest', this.count('sawmill') > 0),
        g('Upgrade a building', this.upgraded),
        g('Repair everything the animals damaged', !damaged),
      ] },
      { day: 5, title: 'The deep cold', goals: [
        g('Turn the furnace up to 3 or more', this.furnaceLevel >= 3),
        g('Have two Watchtowers', this.count('watchtower') >= 2),
        g('Reach level 5', this.level >= 5),
      ] },
      { day: 6, title: 'Fortress', goals: [
        g('Have three Watchtowers', this.count('watchtower') >= 3),
        g('Have 60 wood in store for the furnace', this.resources.wood >= 60),
      ] },
      { day: 7, title: 'The last night', goals: [
        g('Keep the furnace burning through the coldest night', this.furnaceLit && this.day >= 7),
        g('Keep the furnace standing until dawn', this.status === 'won' || this.endless),
      ] },
    ];
  }
  get sites(): Building[] { return [...this.world.buildings.values()].filter((b) => !b.built); }

  private eventSeq = 0;
  log(text: string, kind: GameEvent['kind'] = 'info'): void {
    this.events.push({ seq: ++this.eventSeq, tick: this.tick, day: this.day, text, kind });
    if (this.events.length > 60) this.events.shift();
  }

  /** A walkable tile in a ring around (cx, cy), away from the camp. */
  private randomWildTile(cx: number, cy: number, rMin = 12, rMax = 28): [number, number] {
    for (let i = 0; i < 60; i++) {
      const a = this.rng.next() * Math.PI * 2;
      const r = this.rng.range(rMin, rMax);
      const x = Math.floor(cx + Math.cos(a) * r);
      const y = Math.floor(cy + Math.sin(a) * r);
      if (this.world.passable(x, y) && Math.hypot(x - SPAWN_X, y - SPAWN_Y) > 10) return [x + 0.5, y + 0.5];
    }
    return [cx + rMax, cy];
  }

  private spawnDeer(cx: number, cy: number): void {
    const [x, y] = this.randomWildTile(cx, cy);
    this.deer.push({ x, y, tx: x, ty: y, wait: this.rng.range(0, 5), facing: 1, dir: 0, moose: this.deerBorn++ % 4 === 3 });
  }

  /** Pathfinding window for villagers: the settlement zone plus a margin (arrivals walk in from outside). */
  private aiWindow(): Window {
    const m = 16;
    return { x0: this.world.zoneX0 - m, y0: this.world.zoneY0 - m, w: this.world.w + m * 2, h: this.world.h + m * 2 };
  }

  private spawnSurvivor(x: number, y: number): Survivor {
    const id = this.nextSurvivorId++;
    const s: Survivor = {
      id, name: NAMES[(id - 1) % NAMES.length], x, y, alive: true, health: 100, cold: 0, hunger: 0, sick: false,
      jobId: 0, homeId: 0, inside: 0, state: 'idle', temp: 0, idleX: this.rng.range(-3.2, 3.2), idleY: this.rng.range(-3.2, 3.2),
      facing: 1, walkPhase: this.rng.next() * 6, px: x, py: y, wx: NaN, wy: NaN, task: '', workProgress: 0, workT: 0,
      dir: 0, carry: '', carryT: 0, stamina: 100, woodStack: 0, meatStack: 0, running: false, winded: false,
    };
    this.survivors.push(s);
    return s;
  }

  canAfford(type: keyof typeof BUILDINGS): boolean {
    const cost = BUILDINGS[type].cost;
    return (Object.keys(cost) as ResourceKey[]).every((k) => this.resources[k] >= (cost[k] ?? 0));
  }

  // ---- commands --------------------------------------------------------------------------

  issue(cmd: Command): void {
    this.pending.push(cmd);
  }

  private apply(cmd: Command): void {
    const w = this.world;
    switch (cmd.t) {
      case 'place': {
        const def = BUILDINGS[cmd.b];
        // Turned while placing (orient.ts): only types that turn; a missing flip is as drawn (old replays).
        const flip = flipOf(cmd.b, cmd.flip);
        if (!def.buildable || !w.canPlace(cmd.b, cmd.x, cmd.y, flip).ok || !this.canAfford(cmd.b)) return;
        for (const [k, v] of Object.entries(def.cost) as [ResourceKey, number][]) this.resources[k] -= v;
        // A placed building stands at once, in the campaign as in the settlement: nobody has to walk over and build it
        // (the user, 2026-12-02). Where it goes and which way it faces is still chosen in build mode (ghost, R / Rotate).
        const b = w.place(cmd.b, cmd.x, cmd.y, true, flip);
        if (this.campaign) {
          const spent = (Object.entries(def.cost) as [ResourceKey, number][]).map(([k, v]) => (k === 'cash' ? `−$${v}` : `−${v} ${k}`)).join(' ');
          if (spent) this.emit({ kind: 'spend', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: b.x, hy: b.y, gain: spent });
        }
        this.rescueTrapped();
        this.onBuilt(b, false);
        // The campaign shows it going up (sfx.built and the snow ring); the settlement stays silent as it always was.
        if (this.campaign) this.emit({ kind: 'built', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: b.x, hy: b.y, gain: def.name });
        this.paramsDirty = true;
        break;
      }
      case 'demolish': {
        const b = w.buildings.get(cmd.id);
        if (!b || (b.type === 'furnace' && b.built)) return;
        if (this.lastStore(b)) return; // the camp keeps one of each store (lastStore)
        // Cancelling a site refunds everything; demolishing refunds half.
        for (const [k, v] of Object.entries(BUILDINGS[b.type].cost) as [ResourceKey, number][]) this.resources[k] += b.built ? Math.floor(v / 2) : v;
        for (const s of this.survivors) {
          if (s.jobId === b.id) s.jobId = 0;
          if (s.homeId === b.id) s.homeId = 0;
          if (s.inside === b.id) s.inside = 0;
        }
        w.remove(b.id);
        this.assignHomes();
        this.paramsDirty = true;
        break;
      }
      case 'furnace':
        this.furnaceLevel = Math.max(0, Math.min(FURNACE_LEVELS.length - 1, cmd.level));
        this.paramsDirty = true;
        break;
      case 'sell': {
        // The player chooses the amount; it can never be more than what is in store.
        const at = this.trader;
        const n = Math.max(0, Math.min(Math.floor(cmd.wood), Math.floor(this.resources.wood)));
        if (!at || n <= 0) return;
        const dollars = n * CAMPAIGN.woodPrice;
        this.resources.wood -= n;
        this.gain('cash', dollars);
        this.sold += n;
        this.emit({ kind: 'sale', x: at.x, y: at.y, hx: at.x, hy: at.y, gain: `+$${dollars}` });
        this.log(`Sold ${n} wood to the trader for $${dollars}.`, 'good');
        break;
      }
      case 'prepare': {
        // One plan per quiet spell, and only one the card says is possible right now.
        if (!this.prepareDue) return;
        const p = preparePlans(this).find((q) => q.id === cmd.plan);
        if (!p || !p.ok) return;
        if (p.id === 'tower' && p.site) {
          if (p.sell) this.apply({ t: 'sell', wood: p.sell });
          this.apply({ t: 'place', b: 'watchtower', x: p.site[0], y: p.site[1] });
        } else if (p.id === 'walls' && p.tiles) {
          // Placed quietly (one line for the whole ring, not one per palisade).
          let placed = 0;
          for (const [x, y] of p.tiles) {
            if (!w.canPlace('wall', x, y).ok || !this.canAfford('wall')) continue;
            this.resources.wood -= BUILDINGS.wall.cost.wood ?? 0;
            this.onBuilt(w.place('wall', x, y), false); // standing at once, like anything placed (no fx per piece)
            placed++;
          }
          this.rescueTrapped();
          this.paramsDirty = true;
          this.log(`${placed} palisades put up round the furnace before the animals come.`, 'info');
        } else if (p.id === 'fire' && p.level !== undefined) {
          this.apply({ t: 'furnace', level: p.level });
          this.log('You keep the wood for the fire and stoke the furnace for the attack.', 'info');
        } else return;
        this.preparedFor = this.raid.next;
        break;
      }
      case 'upgrade': {
        const b = w.buildings.get(cmd.id);
        const cost = b ? this.upgradeCost(b) : null;
        if (!b || !cost || !this.pay(cost)) return;
        b.level++;
        b.hp = maxHp(b);
        this.upgraded = true;
        this.assignHomes();
        this.paramsDirty = true;
        this.emit({ kind: 'built', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: b.x, hy: b.y, gain: `${BUILDINGS[b.type].name} level ${b.level}` });
        this.log(`${BUILDINGS[b.type].name} upgraded to level ${b.level}.`, 'good');
        break;
      }
      case 'weapon': {
        // Bought on the spot, in order within its line; it is yours whoever you play as.
        const def = WEAPONS[cmd.id];
        if (this.weaponState(cmd.id) !== 'ok' || !this.pay(def.cost)) return;
        this.armed[def.line] = def.tier;
        if (def.line === 'bow') this.boltIn = 0;
        const h = this.hero;
        if (h) this.emit({ kind: 'gear', x: h.x, y: h.y, hx: h.x, hy: h.y, gain: def.name });
        this.log(def.line === 'axe'
          ? `The ${def.name} is yours: ${this.axeBlow} damage a blow, and trees come down faster.`
          : `The ${def.name} is yours. It shoots any mutant within ${def.range} tiles by itself.`, 'good');
        break;
      }
      case 'eat': {
        // A piece of cooked meat from the store, eaten there and then: health back, and no more hunger.
        const h = this.hero;
        if (!h || this.eatState() !== 'ok') return;
        const hungry = h.hunger > 0;
        const before = h.health;
        this.resources.food -= 1;
        h.hunger = 0;
        h.health = Math.min(100, h.health + CAMPAIGN.eat.heal);
        this.eatIn = CAMPAIGN.eat.every;
        this.eaten++;
        this.emit({ kind: 'eat', x: h.x, y: h.y, hx: h.x, hy: h.y, gain: `+${Math.round(h.health - before)} health` });
        if (hungry) this.log('You ate a piece of cooked meat, and the hunger is gone.', 'good');
        break;
      }
      case 'relic': {
        // One of the three a dead boss left; the countdown to the next attack runs again.
        const r = this.relicOffer?.find((q) => q.id === cmd.id);
        if (!r) return;
        this.relics.push(r.id);
        this.relicOffer = null;
        this.log(`${r.name} taken: ${r.note}`, 'good');
        break;
      }
      case 'armour': {
        if (!this.campaign || !this.hero || !this.pay({ cash: this.armourCost })) return;
        this.armour++;
        const h = this.hero;
        this.emit({ kind: 'gear', x: h.x, y: h.y, hx: h.x, hy: h.y, gain: `Armour ${this.armour}` });
        break;
      }
      case 'carry':
      case 'speed': {
        const cost = cmd.t === 'carry' ? this.carryCost : this.speedCost;
        if (!this.campaign || !this.hero || cost === null || !this.pay({ cash: cost })) return;
        if (cmd.t === 'carry') this.carryLevel++;
        else this.speedLevel++;
        const h = this.hero;
        this.emit({ kind: 'gear', x: h.x, y: h.y, hx: h.x, hy: h.y, gain: cmd.t === 'carry' ? `Carry ${this.woodMax} logs` : `Speed ${this.speedLevel}` });
        break;
      }
      case 'continue':
        // The seventh dawn is behind you; the camp fights on for as long as the furnace stands.
        if (this.status !== 'won' || !this.campaign) return;
        this.status = 'playing';
        this.endless = true;
        this.log('The week is survived, and still they come. Hold the camp for as long as you can: the waves only grow.', 'info');
        break;
      case 'collect': {
        // Tapping the furnace: the cooked meat waiting there goes into the food store, as far as there is room.
        const f = this.world.furnace();
        if (!this.campaign || !f || this.grill <= 0) return;
        // Whole pieces only, so a nearly full store never takes a fraction of one.
        const n = Math.min(this.grill, Math.floor(Math.max(0, this.capacity('food') - this.resources.food)));
        if (n <= 0) {
          if (this.fullWarnedDay.food !== this.day) { this.fullWarnedDay.food = this.day; this.log('The food store is full, so the cooked meat stays on the furnace. Build a Storage or upgrade the Meat Storage to keep more.', 'warn'); }
          return;
        }
        this.gain('food', n);
        this.grill -= n;
        this.emit({ kind: 'yield', x: f.x + f.w / 2, y: f.y + f.h / 2, hx: f.x, hy: f.y, gain: `+${n} cooked meat` });
        break;
      }
      case 'repair': {
        const b = w.buildings.get(cmd.id);
        const wood = b ? this.repairCost(b) : 0;
        if (!b || !wood || !this.pay({ wood })) return;
        b.hp = maxHp(b);
        this.emit({ kind: 'repair', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: b.x, hy: b.y, gain: `−${wood} wood` });
        break;
      }
      case 'toggle': {
        const b = w.buildings.get(cmd.id);
        if (b && b.type === 'heater') { b.on = !b.on; this.paramsDirty = true; }
        break;
      }
      case 'assign': {
        const b = w.buildings.get(cmd.id);
        if (!b || !b.built) return;
        const max = BUILDINGS[b.type].workers ?? 0;
        if (cmd.delta > 0) {
          for (let n = 0; n < cmd.delta && b.workers.length < max; n++) {
            const s = this.survivors.find((v) => v.alive && !v.jobId && v.id !== this.controlledId);
            if (!s) break;
            s.jobId = b.id;
            b.workers.push(s.id);
          }
        } else {
          for (let n = 0; n < -cmd.delta && b.workers.length; n++) {
            const sid = b.workers.pop()!;
            const s = this.survivors.find((v) => v.id === sid);
            if (s) { s.jobId = 0; if (s.inside === b.id) s.inside = 0; }
          }
        }
        break;
      }
      case 'input':
        // One press of the work key (E, or the touch Work button) starts the work, and it carries on by
        // itself, swing after swing, like tapping the tree does: until there is nothing left in reach,
        // your arms are full, or you walk off. Holding the key still works too.
        if (cmd.act && !this.input.act) {
          // The key always answers: you stop where you are going and swing, at whatever is in reach or at the air.
          this.swingQueued = true;
          this.gotoTarget = null;
          this.gotoField = null;
          if (!cmd.mx && !cmd.my) this.autoAct = true;
        }
        this.input = { mx: cmd.mx, my: cmd.my, act: cmd.act, run: !!cmd.run };
        if (cmd.mx || cmd.my) { this.gotoTarget = null; this.gotoField = null; this.autoAct = false; }
        break;
      case 'goto': {
        const tx = Math.floor(cmd.x);
        const ty = Math.floor(cmd.y);
        const h = this.hero;
        const b = w.buildingAt(tx, ty);
        let goals: Tile[];
        if (b && !w.passable(tx, ty)) goals = footprintGoals(w, b.x, b.y, b.w, b.h);
        else if (w.passable(tx, ty)) goals = [[tx, ty]];
        else goals = footprintGoals(w, tx, ty, 1, 1);
        if (!goals.length) return;
        // Path window around the villager and the target (the world is endless).
        const hx = h ? Math.floor(h.x) : tx;
        const hy = h ? Math.floor(h.y) : ty;
        const m = 20;
        const win = {
          x0: Math.min(hx, tx) - m, y0: Math.min(hy, ty) - m,
          w: Math.min(220, Math.abs(hx - tx) + m * 2 + 1), h: Math.min(220, Math.abs(hy - ty) + m * 2 + 1),
        };
        this.gotoTarget = { x: cmd.x, y: cmd.y };
        this.gotoField = integrationField(this.heroGrid(win), goals, win);
        this.autoAct = true;
        if (h) h.wx = h.wy = NaN;
        break;
      }
      case 'control': {
        const s = this.survivors.find((v) => v.id === cmd.id && v.alive);
        if (!s) return;
        const prev = this.hero;
        if (prev) { prev.task = ''; prev.workProgress = 0; prev.wx = prev.wy = NaN; this.storeStack(prev); }
        this.controlledId = s.id;
        this.gotoTarget = null;
        this.gotoField = null;
        this.autoAct = false;
        // The villager you play stops their job while you control them.
        if (s.jobId) {
          const job = w.buildings.get(s.jobId);
          if (job) job.workers = job.workers.filter((id) => id !== s.id);
          s.jobId = 0;
        }
        if (s.inside) this.leaveBuilding(s);
        s.wx = s.wy = NaN;
        break;
      }
    }
  }

  /**
   * Staff a workplace from the idle survivors: fully in the settlement scenario; in the campaign
   * only the first couple of places, so who chops and who farms stays the player's decision.
   */
  private autoFill(b: Building): void {
    let max = BUILDINGS[b.type].workers ?? 0;
    if (this.campaign) max = Math.min(max, CAMPAIGN.autoStaff);
    if (max > b.workers.length && b.built) this.apply({ t: 'assign', id: b.id, delta: max - b.workers.length });
  }

  /** Give every homeless survivor a free bed (deterministic order). */
  private assignHomes(): void {
    for (const b of this.world.buildings.values()) {
      b.residents = this.survivors.filter((s) => s.alive && s.homeId === b.id).map((s) => s.id);
      b.workers = this.survivors.filter((s) => s.alive && s.jobId === b.id).map((s) => s.id);
    }
    for (const s of this.survivors) {
      if (!s.alive || s.homeId) continue;
      for (const b of this.world.buildings.values()) {
        const cap = b.built ? this.housingOf(b) : 0;
        if (b.residents.length < cap) {
          b.residents.push(s.id);
          s.homeId = b.id;
          this.paramsDirty = true;
          break;
        }
      }
    }
  }

  /** Survivors standing where a building was just placed are moved out. */
  private rescueTrapped(): void {
    for (const s of this.survivors) {
      if (!s.alive || s.inside) continue;
      const tx = Math.floor(s.x);
      const ty = Math.floor(s.y);
      if (!this.world.passable(tx, ty)) {
        const p = nearestPassable(this.world, tx, ty);
        if (p) { s.x = p[0] + 0.5; s.y = p[1] + 0.5; s.wx = s.wy = NaN; }
      }
    }
  }

  private onBuilt(b: Building, announce = true): void {
    b.built = true;
    b.progress = BUILDINGS[b.type].buildHours;
    this.paramsDirty = true;
    this.world.version++; // shelter / flow fields change
    this.assignHomes();
    this.autoFill(b);
    if (announce) {
      const def = BUILDINGS[b.type];
      this.log(`${def.name} built!${b.type === 'furnace' ? ' Its light can be seen across the valley.' : ''}`, 'good');
    }
  }

  // ---- simulation ------------------------------------------------------------------------

  /** Heat parameters for the solver at `q` cells per tile (call when paramsDirty). */
  buildHeatParams(q: number): Float32Array {
    this.updateShelter();
    this.paramsDirty = false;
    return buildCellParams(this.world, q, this.shelter, {
      furnaceLevel: this.furnaceLevel, coalAvailable: this.coalAvailable, woodAvailable: this.woodAvailable, furnaceOn: this.furnaceFuelled,
    }, this.campaign ? this.heatExtras() : undefined);
  }

  private updateShelter(): void {
    if (this.weather.windSector !== this.shelterSector || this.world.version !== this.shelterVersion) {
      this.shelter = computeShelter(this.world, this.weather.windSector);
      this.shelterSector = this.weather.windSector;
      this.shelterVersion = this.world.version;
    }
  }

  heatUniforms(q: number): { ambient: number; lambda: number; dx: number } {
    // The Plume on the wind: heat is stripped three times as fast while it lives.
    const plume = this.campaign && this.animals.some((a) => !!a.mob && a.mob.traits.includes('stripHeat'));
    return { ambient: this.weather.ambient, lambda: HEAT.lambda0 * this.weather.windMul * (plume ? TRAIT.stripHeat.lossMul : 1), dx: 1 / q };
  }

  /** Advance one fixed tick (1 / TICK_HZ real seconds at 1x). */
  step(): void {
    if (this.status !== 'playing') return;
    for (const cmd of this.pending) {
      this.recorder.record(this.tick, cmd);
      this.apply(cmd);
    }
    this.pending = [];
    for (const s of this.survivors) { s.px = s.x; s.py = s.y; }
    this.tick++;
    const prevHour = this.hour;
    const prevFront = this.weather.front;
    this.time += this.hpt / 24;
    const hour = this.hour;
    this.weather = weatherAt(this.time, this.seed, this.coldPerDay);
    if (this.weather.windSector !== this.shelterSector) this.paramsDirty = true;
    if (this.weather.front && this.weather.front !== prevFront) this.log(`Cold front "${this.weather.front.name}" has arrived! Blizzard winds strip heat.`, 'bad');

    this.burnFuel();
    // Falling snow fills footprints back in: about a minute in calm weather, seconds in a blizzard.
    this.trails.refill(TICK_DT, (1 / 55) * (1 + this.weather.storm * 6));

    // Meals at 07:00 and 19:00.
    for (const meal of [7, 19]) {
      if (prevHour < meal && hour >= meal) {
        let missed = 0;
        for (const s of this.survivors) {
          if (!s.alive) continue;
          if (this.resources.food >= 1) { this.resources.food -= 1; s.hunger = 0; }
          else { s.hunger++; missed++; }
        }
        if (missed) this.log(missed === 1 && this.alive.length === 1 ? 'You went hungry. Hunt deer (hold E next to one) for food.' : `${missed} survivors went hungry. Hunt deer or grow food in a Greenhouse.`, 'warn');
      }
    }

    if (this.scenario === 'settlement') {
      for (const a of this.arrivals) {
        if (this.time >= a.time && a.count > 0) {
          this.arrive(a.count, `${a.count} refugees arrived from the south. Find them beds!`);
          a.count = 0;
        }
      }
    } else {
      this.updateCampaign(prevHour, hour);
    }

    for (const s of this.survivors) {
      if (!s.alive) continue;
      if (!s.inside && !this.world.inZone(Math.floor(s.x), Math.floor(s.y))) s.temp = this.weather.ambient;
      if (s.id === this.controlledId) {
        const before: [number, number] | null = s.inside ? null : [s.x, s.y];
        this.updateHero(s);
        this.heroCollide(s, before);
      }
      else this.updateSurvivor(s, hour);
      this.updateNeeds(s);
    }
    this.updateDeer();
    if (this.scenario === 'solo') this.updateAnimals(hour);

    if (this.time >= this.endTime && this.status === 'playing' && this.alive.length > 0 && !this.endless) {
      this.status = 'won';
      this.log(`You survived ${this.daysToSurvive} days with ${this.alive.length} survivors!`, 'good');
    }
    if (this.alive.length === 0 && this.status === 'playing') {
      this.status = 'lost';
      // Say how it ended (the user, 2026-11-30: the cause of death, "not just the fire").
      this.lostReason = `${this.lastDeath ? `${this.lastDeath} ` : ''}Nobody survived.`;
      this.log('The last fire has gone out. Nobody survived.', 'bad');
    }
  }

  private burnFuel(): void {
    let heaters = 0;
    let campfires = 0;
    let furnace = false;
    for (const b of this.world.buildings.values()) {
      if (!b.built) continue;
      if (b.type === 'heater' && b.on) heaters++;
      if (b.type === 'campfire') campfires++;
      if (b.type === 'furnace') furnace = true;
    }
    // The campaign's furnace burns wood; the settlement scenario's burns coal.
    const lv = FURNACE_LEVELS[this.furnaceLevel];
    const woodFurnace = this.campaign && furnace;
    const coalBurn = ((furnace && !woodFurnace ? lv.coal : 0) + heaters * (BUILDINGS.heater.coalPerHour ?? 0)) * this.hpt;
    const hadCoal = this.coalAvailable;
    if (this.resources.coal >= coalBurn) {
      this.resources.coal -= coalBurn;
      this.coalAvailable = true;
    } else {
      this.resources.coal = 0;
      this.coalAvailable = false;
    }
    if (hadCoal !== this.coalAvailable) {
      this.paramsDirty = true;
      if ((furnace && !woodFurnace) || heaters) this.log(this.coalAvailable ? 'The furnace roars back to life.' : 'Out of coal! The furnace has gone cold.', this.coalAvailable ? 'good' : 'bad');
    }
    const woodBurn = (campfires * (BUILDINGS.campfire.woodPerHour ?? 0) + (woodFurnace ? lv.wood : 0)) * this.hpt;
    const hadWood = this.woodAvailable;
    if (this.resources.wood >= woodBurn && (this.resources.wood > 0 || woodBurn === 0)) {
      this.resources.wood -= woodBurn;
      this.woodAvailable = true;
    } else {
      this.resources.wood = 0;
      this.woodAvailable = false;
    }
    if (hadWood !== this.woodAvailable) {
      this.paramsDirty = true;
      if (woodFurnace && this.furnaceLevel > 0) this.log(this.woodAvailable ? 'The furnace roars back to life.' : 'Out of wood! The furnace has gone cold. Bring more logs to the Wood Storage.', this.woodAvailable ? 'good' : 'bad');
      else if (campfires) this.log(this.woodAvailable ? 'The campfire crackles back to life.' : 'Out of wood! The campfire has died. Chop a tree.', this.woodAvailable ? 'good' : 'bad');
    }
    if (woodFurnace && this.furnaceLit && !this.everLit) {
      this.everLit = true;
      this.log('The furnace is lit. Its warmth spreads through the camp.', 'good');
    }
  }

  private arrive(count: number, text: string): void {
    // They come over the hill from the south, just outside the settlement zone.
    const entry = nearestPassable(this.world, Math.floor(SPAWN_X), this.world.zoneY0 + this.world.h + 6) ?? [Math.floor(SPAWN_X), this.world.zoneY0 + this.world.h - 3];
    for (let i = 0; i < count; i++) this.spawnSurvivor(entry[0] + 0.5 + this.rng.range(-1, 1), entry[1] + 0.5 + this.rng.range(-0.4, 0.4));
    this.log(text, 'good');
    this.assignHomes();
    // In the campaign, newcomers wait for the player to give them a job.
    if (!this.campaign) for (const b of this.world.buildings.values()) this.autoFill(b);
  }

  // ---- the controlled villager ---------------------------------------------------------------

  /** Best thing to work on within reach of (x, y): predator > construction > deer > hare > tree > coal. */
  findWork(s: Survivor): WorkTarget | null {
    const w = this.world;
    const reach = HERO.reach;
    for (let i = 0; i < this.animals.length; i++) {
      const a = this.animals[i];
      // A raven is out of the axe's reach, and so is a worm under the ice.
      if (a.kind === 'hare' || a.mob?.under || a.mob?.traits.includes('flying')) continue;
      const r = MOBS[a.kind].radius * (a.mob?.scale ?? 1) * 0.6;
      if (Math.hypot(a.x - s.x, a.y - s.y) <= reach + 0.2 + r) return { kind: 'fight', label: `Fight the ${(a.mob?.name ?? MOBS[a.kind].name).toLowerCase()}`, ref: i, x: a.x, y: a.y };
    }
    for (const b of w.buildings.values()) {
      if (b.built) continue;
      const dx = Math.max(b.x - s.x, 0, s.x - (b.x + b.w));
      const dy = Math.max(b.y - s.y, 0, s.y - (b.y + b.h));
      if (Math.hypot(dx, dy) <= reach) return { kind: 'build', label: `Build ${BUILDINGS[b.type].name}`, ref: b.id, x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    for (let i = 0; i < this.deer.length; i++) {
      const d = this.deer[i];
      if (Math.hypot(d.x - s.x, d.y - s.y) <= reach + 0.4) return { kind: 'hunt', label: 'Hunt' /* just "Hunt", whatever the animal (the user, 2026-11-30) */, ref: i, x: d.x, y: d.y };
    }
    for (let i = 0; i < this.animals.length; i++) {
      const a = this.animals[i];
      if (a.kind === 'hare' && Math.hypot(a.x - s.x, a.y - s.y) <= reach + 0.3) return { kind: 'hare', label: 'Hunt', ref: i, x: a.x, y: a.y };
    }
    let best: WorkTarget | null = null;
    let bestD = Infinity;
    const tx0 = Math.floor(s.x);
    const ty0 = Math.floor(s.y);
    for (let ty = ty0 - 2; ty <= ty0 + 2; ty++)
      for (let tx = tx0 - 2; tx <= tx0 + 2; tx++) {
        const d = Math.hypot(tx + 0.5 - s.x, ty + 0.5 - s.y);
        if (d > reach || d >= bestD) continue;
        const i = w.tileKey(tx, ty);
        if (w.treeAt(tx, ty)) {
          // Arms full: no more chopping until the stack is dropped at the stockpile.
          if (s.woodStack < this.woodMax) { best = { kind: 'chop', label: 'Chop tree', ref: i, x: tx + 0.5, y: ty + 0.5 }; bestD = d; }
        }
        else if (w.terrainAt(tx, ty) === Terrain.Coal && !w.occAt(tx, ty) && (!best || best.kind !== 'chop')) { best = { kind: 'mine', label: 'Mine coal', ref: i, x: tx + 0.5, y: ty + 0.5 }; bestD = d; }
      }
    // A sign, crate or waste drum within the axe's reach of its body (the nearest of these and the trees wins).
    for (const [kind, ax, ay] of this.breakablesNear(s.x, s.y)) {
      const d = Math.max(0, Math.hypot(ax - s.x, ay - s.y) - BREAKABLE[kind].size);
      if (d <= reach && d < bestD) { best = { kind: 'smash', label: `Smash the ${BREAKABLE[kind].name}`, ref: 0, x: ax, y: ay, prop: kind }; bestD = d; }
    }
    return best;
  }

  private updateHero(s: Survivor): void {
    if (s.inside) this.leaveBuilding(s);
    this.tickCarry(s);
    const { mx, my } = this.input;
    const moving = !!(mx || my) || !!(this.gotoTarget && this.gotoField);
    // Running costs breath; once out of breath you can only walk until it comes back.
    if (s.winded && s.stamina >= HERO.staminaRecover) s.winded = false;
    s.running = this.input.run && moving && !s.sick && !s.winded && s.stamina > 0;
    const step = this.heroSpeed * (s.running ? HERO.runMul : 1) * TICK_DT;
    if (mx || my) {
      const len = Math.hypot(mx, my);
      this.moveTowards(s, s.x + (mx / len) * step, s.y + (my / len) * step, step);
    } else if (this.gotoTarget && this.gotoField) {
      this.followGoto(s, step);
    } else if (s.state === 'walking') {
      s.state = 'idle';
    }
    if (s.running && s.state === 'walking') {
      s.stamina = Math.max(0, s.stamina - HERO.staminaDrain * TICK_DT);
      if (s.stamina === 0) s.winded = true;
    } else {
      s.running = false;
      s.stamina = Math.min(100, s.stamina + HERO.staminaRegen * (s.state === 'walking' ? 0.6 : 1) * TICK_DT);
    }

    if (s.woodStack > 0) this.dropStack(s, 'wood');
    if (s.meatStack > 0) this.dropStack(s, 'food');
    const target = this.findWork(s);
    this.heroTarget = target;
    const acting = (this.input.act || (this.autoAct && !this.gotoTarget)) && !!target && !s.sick;
    // Nothing in reach, but the work key was pressed (or is held): a swing at the air. It does nothing, but a
    // swing once begun is finished, and holding the key keeps you swinging.
    if (!acting && !s.sick && (this.swingQueued || this.input.act || (s.task === 'Swinging' && s.workT > 0))) {
      if (s.task !== 'Swinging') { s.task = 'Swinging'; s.workT = 0; }
      s.state = 'working';
      s.workProgress = 0;
      const prev = s.workT;
      s.workT += TICK_DT;
      const whoosh = this.chopSeconds * 0.75; // as the blade whips round
      if (prev < whoosh && s.workT >= whoosh) this.emit({ kind: 'swing', x: s.x, y: s.y, hx: s.x, hy: s.y });
      if (s.workT >= this.chopSeconds) { s.workT = 0; this.swingQueued = false; }
      if (this.autoAct && !this.gotoTarget && !target) this.autoAct = false;
      return;
    }
    this.swingQueued = false;
    if (!acting) {
      s.workT = 0;
      s.workProgress = 0;
      s.task = s.sick ? 'Frostbitten' : '';
      // Nothing left to work on (the tree fell, the stack is full): stand easy instead of freezing mid-swing.
      if (s.state === 'working') s.state = 'idle';
      if (this.autoAct && !this.gotoTarget && !target) this.autoAct = false;
      return;
    }
    // Something came into reach mid-swing at the air: the work starts afresh.
    if (s.task === 'Swinging') s.workT = 0;
    s.state = 'working';
    if (Math.abs(target.x - target.y - (s.x - s.y)) > 0.05) s.facing = target.x - target.y > s.x - s.y ? 1 : -1;
    if (Math.hypot(target.x - s.x, target.y - s.y) > 0.05) s.dir = dirOf(target.x - s.x, target.y - s.y);
    const prevT = s.workT;
    s.workT += TICK_DT;
    const cue = (kind: GameFx['kind'], extra: Partial<GameFx> = {}) => this.emit({ kind, x: target.x, y: target.y, hx: s.x, hy: s.y, ...extra });
    switch (target.kind) {
      case 'build': {
        const b = this.world.buildings.get(target.ref)!;
        if (Math.floor(s.workT / HERO.buildSwing) > Math.floor(prevT / HERO.buildSwing)) {
          // The hammer lands on the nearest edge of the footprint.
          cue('build', { x: Math.min(Math.max(s.x, b.x), b.x + b.w), y: Math.min(Math.max(s.y, b.y), b.y + b.h) });
        }
        this.addLabour(b, s);
        s.task = target.label;
        s.workProgress = b.progress / BUILDINGS[b.type].buildHours;
        break;
      }
      case 'chop': {
        s.task = 'Chopping';
        s.workProgress = s.workT / this.chopSeconds;
        if (s.workT >= this.chopSeconds) {
          s.workT = 0;
          // The log goes onto the stack in your arms; it is stored once you drop it at the stockpile.
          s.woodStack++;
          this.produced.wood += 1;
          const tx = this.world.keyX(target.ref);
          const ty = this.world.keyY(target.ref);
          const variant = this.world.treeAt(tx, ty);
          cue('chop', { gain: '+1 wood' });
          if (s.woodStack >= this.woodMax) this.log('Your arms are full. Take the wood to the Wood Storage.', 'info');
          if (this.world.chopTree(tx, ty, this.treeWood)) {
            this.paramsDirty = true;
            cue('fell', { variant });
          }
        }
        break;
      }
      case 'smash': {
        s.task = 'Smashing';
        s.workProgress = s.workT / this.chopSeconds;
        if (s.workT >= this.chopSeconds) {
          s.workT = 0;
          const kind = target.prop!;
          const mat = BREAKABLE[kind].mat;
          if (this.world.hitProp(kind, target.x, target.y)) {
            cue('shatter', { variant: mat, sprite: kind });
            this.paramsDirty = true;
          } else cue('smash', { variant: mat, sprite: kind });
        }
        break;
      }
      case 'mine': {
        s.task = 'Mining coal';
        s.workProgress = s.workT / HERO.mineSeconds;
        if (s.workT >= HERO.mineSeconds) {
          s.workT = 0;
          this.gain('coal', 1);
          // Now and then the pick turns up a lump of iron ore with the coal.
          const iron = Math.round(this.produced.coal) % HERO.ironEvery === 0;
          if (iron) this.gain('iron', 1);
          cue('mine', { gain: iron ? '+1 coal +1 iron' : '+1 coal' });
          this.carry(s, iron ? 'iron' : 'coal', 3);
        }
        break;
      }
      case 'hare': {
        s.task = 'Hunting';
        s.workProgress = s.workT / ANIMALS.hare.huntSeconds;
        const a = this.animals[target.ref];
        a.wait = Math.max(a.wait, 0.4);
        a.state = 'idle';
        if (s.workT >= ANIMALS.hare.huntSeconds) {
          s.workT = 0;
          const meat = this.meatFrom(ANIMALS.hare.food);
          this.bag(s, meat);
          cue('hunt', { gain: meat ? `+${meat} meat` : undefined, animal: 'hare', dir: a.dir });
          this.animals.splice(target.ref, 1);
        }
        break;
      }
      case 'fight': {
        s.task = 'Fighting';
        s.workProgress = s.workT / this.fightSeconds;
        const a = this.animals[target.ref];
        a.target = s.id;
        if (s.workT >= this.fightSeconds) {
          s.workT = 0;
          // The spin: the blade goes right round, so every mutant within its reach is hit, not just the one you went for
          // (a raven is above it, a worm under the ice). Highest index first, so a kill does not move the others.
          const reach = HERO.reach + 0.5;
          const hit: number[] = [];
          for (let i = 0; i < this.animals.length; i++) {
            const b = this.animals[i];
            if (i === target.ref) { hit.push(i); continue; }
            if (!this.targetable(b) || b.mob?.traits.includes('flying')) continue;
            if (Math.hypot(b.x - s.x, b.y - s.y) <= reach + MOBS[b.kind as MobId].radius * (b.mob?.scale ?? 1) * 0.6) hit.push(i);
          }
          for (const i of hit.sort((p, q) => q - p)) {
            const b = this.animals[i];
            this.hurt(b, this.campaign ? this.axeBlow : 1, s.x, s.y);
            if (b.hp > 0) cue('strike', { x: b.x, y: b.y, animal: b.kind, dir: b.dir });
            else this.slay(i, s, s.x, s.y);
          }
        }
        break;
      }
      case 'hunt': {
        s.task = 'Hunting';
        s.workProgress = s.workT / HERO.huntSeconds;
        const d = this.deer[target.ref];
        d.wait = Math.max(d.wait, 0.5); // the deer freezes while you stalk it
        if (s.workT >= HERO.huntSeconds) {
          s.workT = 0;
          const meat = this.meatFrom(HERO.deerFood);
          this.bag(s, meat);
          cue('hunt', { gain: meat ? `+${meat} meat` : undefined, variant: d.facing, dir: d.dir, sprite: d.moose ? 'mutant_moose' : 'mutant_deer' });
          this.deer.splice(target.ref, 1);
          this.deerRespawns.push(this.time + 0.6 * this.relicMul('saltlick', 0.5));
          const what = d.moose ? 'a moose' : 'a deer';
          if (meat) this.log(`${s.name} killed ${what}. Carry the meat to the Meat Storage; the lit furnace cooks it from there.`, 'good');
          else this.log(`${s.name} killed ${what}, but there was no meat worth taking.`, 'info');
        }
        break;
      }
    }
  }

  /** Walk the click-to-move path tile by tile, then step onto the exact spot. */
  private followGoto(s: Survivor, step: number): void {
    const w = this.world;
    const g = this.gotoTarget!;
    const field = this.gotoField!;
    const done = () => { this.gotoTarget = null; this.gotoField = null; s.wx = s.wy = NaN; };
    // Stop early once the clicked thing is within reach.
    const t = this.findWork(s);
    if (t && Math.hypot(t.x - g.x, t.y - g.y) < 1.2) { done(); return; }
    if (!isNaN(s.wx)) {
      this.moveTowards(s, s.wx, s.wy, step);
      if (Math.hypot(s.wx - s.x, s.wy - s.y) < 1e-3) s.wx = s.wy = NaN;
      return;
    }
    const tx = Math.floor(s.x);
    const ty = Math.floor(s.y);
    const here = field.get(tx, ty);
    // Standing inside a building's footprint, beside its body (bodies.ts), where no path goes:
    // first step out to the neighbouring tile nearest the goal.
    if (!isFinite(here) && !w.passable(tx, ty)) {
      let to: [number, number] | null = null;
      let best = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const v = field.get(tx + i, ty + j);
        if (v < best) { best = v; to = [tx + i, ty + j]; }
      }
      if (to) { s.wx = to[0] + 0.5; s.wy = to[1] + 0.5; return; }
    }
    if (here === 0 || !isFinite(here)) {
      // Arrived at the goal tile (or there is no path): final approach to the exact spot.
      if (w.passable(Math.floor(g.x), Math.floor(g.y)) && Math.hypot(g.x - s.x, g.y - s.y) > 0.05 && isFinite(here)) {
        const before = s.x + s.y;
        this.moveTowards(s, g.x, g.y, step);
        if (Math.abs(s.x + s.y - before) > 1e-4) return;
      }
      done();
      return;
    }
    if (Math.hypot(s.x - (tx + 0.5), s.y - (ty + 0.5)) > 0.05) { s.wx = tx + 0.5; s.wy = ty + 0.5; return; }
    const n = nextTile(w, field, tx, ty);
    if (n) { s.wx = n[0] + 0.5; s.wy = n[1] + 0.5; }
    else done();
  }

  /** Add to the store (never beyond what the camp can hold); returns how much actually went in. */
  private gain(res: ResourceKey, n: number): number {
    const room = Math.max(0, this.capacity(res) - this.resources[res]);
    const add = Math.min(n, room);
    this.resources[res] += add;
    this.produced[res] += add;
    if (add < n && this.campaign && (res === 'wood' || res === 'food') && this.fullWarnedDay[res] !== this.day) {
      this.fullWarnedDay[res] = this.day;
      this.log(res === 'wood' ? 'The wood store is full. Sell some to the trader, burn it, or build a Storage.' : 'The food store is full. Build a Storage to keep more.', 'warn');
    }
    return add;
  }

  /**
   * Where a carried stack can be dropped: the nearest built wood stockpile for logs, the nearest
   * Meat Larder for meat (raw, in the campaign: the furnace cooks it from there), or the hearth if
   * there is none.
   */
  woodDrop(s: Survivor, res: 'wood' | 'food' = 'wood'): Building | undefined {
    const type = res === 'wood' ? 'woodpile' : 'larder';
    let best: Building | undefined;
    let bestD = Infinity;
    for (const b of this.world.buildings.values()) {
      if (b.type !== type || !b.built) continue;
      const d = Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best ?? this.world.hearth();
  }

  /** Meat from a kill goes into the stack on your back; it counts as food once cooked at the furnace (campaign) or dropped at the larder. */
  private bag(s: Survivor, food: number): void {
    s.meatStack += food;
    this.produced.food += food;
  }

  /** Pieces of meat a kill gives: in the campaign one piece at the odds meatOdds (CAMPAIGN.meatChance: always, since 2026-11-30), whatever the animal; the settlement scenario keeps the full amount. */
  meatFrom(food: number): number {
    if (!this.campaign) return food;
    return this.meatRng.next() < this.meatOdds ? 1 : 0;
  }

  private cookedOnce = false;
  /** Drop a carried stack when standing at (on or right next to) its place: logs at the Wood Storage, meat at the Meat Storage. */
  private dropStack(s: Survivor, res: 'wood' | 'food'): void {
    const b = this.woodDrop(s, res);
    if (!b) return;
    const reach = b.type === 'woodpile' || b.type === 'larder' ? HERO.dropReach : 1.2;
    const dx = Math.max(b.x - s.x, 0, s.x - (b.x + b.w));
    const dy = Math.max(b.y - s.y, 0, s.y - (b.y + b.h));
    if (Math.hypot(dx, dy) > reach) return;
    if (res === 'food' && this.campaign) {
      // Campaign: the meat goes into the larder raw. The furnace cooks it from there by itself while it burns.
      const n = s.meatStack;
      s.meatStack = 0;
      this.raw += n;
      this.emit({ kind: 'deposit', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: s.x, hy: s.y, gain: `+${n} meat`, variant: 1 });
      if (!this.cookedOnce || !this.furnaceLit) {
        this.log(this.furnaceLit
          ? `The meat is at the Meat Storage. The furnace cooks it by itself, ${CAMPAIGN.grill.seconds} seconds a piece; tap the furnace to collect what is done.`
          : 'The meat is at the Meat Storage, raw. It cooks by itself once the furnace is lit.', this.furnaceLit ? 'info' : 'warn');
      }
      this.cookedOnce = true;
      return;
    }
    const before = res === 'wood' ? s.woodStack : s.meatStack;
    this.storeStack(s, res);
    const n = before - (res === 'wood' ? s.woodStack : s.meatStack);
    if (n > 0 && res === 'wood') this.hauled += n;
    if (n > 0) this.emit({ kind: 'deposit', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: s.x, hy: s.y, gain: `+${n} ${res}`, variant: res === 'wood' ? 0 : 1 });
    else if (this.fullWarnedDay[res] !== this.day) {
      this.fullWarnedDay[res] = this.day;
      this.log(res === 'wood' ? 'The wood store is full. Sell some to the trader, burn it, or build a Storage.' : 'The food store is full. Build a Storage to keep more.', 'warn');
    }
  }

  /** Put carried stacks into the store (also when you switch to another villager: they take them home). */
  private storeStack(s: Survivor, only?: 'wood' | 'food'): void {
    // Only what the store has room for; the rest stays on their back.
    const put = (res: 'wood' | 'food', n: number) => {
      const add = Math.min(n, Math.floor(Math.max(0, this.capacity(res) - this.resources[res])));
      this.resources[res] += add;
      return n - add;
    };
    if (only !== 'food' && s.woodStack > 0) s.woodStack = put('wood', s.woodStack);
    if (only !== 'wood' && s.meatStack > 0) {
      // Campaign meat is raw until the furnace has cooked it: it goes into the larder's raw pile.
      if (this.campaign) { this.raw += s.meatStack; s.meatStack = 0; }
      else s.meatStack = put('food', s.meatStack);
    }
  }

  /** Show `res` carried over the head for `seconds` (visual only). */
  private carry(s: Survivor, res: ResourceKey, seconds: number): void {
    s.carry = res;
    s.carryT = seconds;
  }

  private tickCarry(s: Survivor): void {
    if (s.carryT > 0) {
      s.carryT -= TICK_DT;
      if (s.carryT <= 0) { s.carryT = 0; s.carry = ''; }
    }
  }

  /** Output multiplier of a workplace: a matching stockpile within range speeds it up. */
  boostOf(b: Building): number {
    for (const o of this.world.buildings.values()) {
      const bs = BUILDINGS[o.type].boosts;
      if (!o.built || !bs || !bs.includes(b.type)) continue;
      if (Math.hypot(o.x + o.w / 2 - b.x - b.w / 2, o.y + o.h / 2 - b.y - b.h / 2) <= STOCKPILE_RANGE) return STOCKPILE_BOOST;
    }
    return 1;
  }

  /** Add one tick of construction labour from `s`. */
  private addLabour(b: Building, _s: Survivor): void {
    b.progress += HERO.buildPerSecond * TICK_DT;
    if (b.progress >= BUILDINGS[b.type].buildHours) {
      this.onBuilt(b);
      this.emit({ kind: 'built', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: _s.x, hy: _s.y, gain: BUILDINGS[b.type].name });
    }
  }

  private leaveBuilding(s: Survivor): void {
    const w = this.world;
    const b = w.buildings.get(s.inside);
    s.inside = 0;
    if (b) {
      // In the campaign they come out of the door (orient.ts), when a tile outside it is walkable; otherwise, and in
      // the settlement, on the first walkable tile round the footprint.
      const door = w.doors && doorOf(b.type, b.flip)?.enter ? doorTilesOf(b).find(([x, y]) => w.passable(x, y)) : undefined;
      const goals = door ? [door] : footprintGoals(w, b.x, b.y, b.w, b.h);
      if (goals.length) { s.x = goals[0][0] + 0.5; s.y = goals[0][1] + 0.5; }
    }
    s.wx = s.wy = NaN;
  }

  // ---- AI villagers ----------------------------------------------------------------------------

  /** Where a villager wants to be right now: a building id, or 0 for the hearth. */
  private destination(s: Survivor, hour: number): number {
    const work = hour >= SURVIVOR.workStart && hour < SURVIVOR.workEnd;
    const night = hour >= SURVIVOR.sleepAt || hour < SURVIVOR.wakeAt;
    if (s.sick) return s.homeId;
    // During an attack everyone with a bed stays indoors.
    if (this.raid.active && s.homeId) return s.homeId;
    if (work && s.jobId) return s.jobId;
    if (night) return s.homeId;
    if (!s.jobId) {
      // Idle villagers help with construction: nearest site first.
      let best = 0;
      let bestD = Infinity;
      for (const b of this.world.buildings.values()) {
        if (b.built) continue;
        const d = Math.hypot(b.x - s.x, b.y - s.y);
        if (d < bestD) { bestD = d; best = b.id; }
      }
      if (best) return best;
    }
    return 0;
  }

  private updateSurvivor(s: Survivor, hour: number): void {
    const w = this.world;
    const dest = this.destination(s, hour);
    const destB = dest ? w.buildings.get(dest) : undefined;
    s.task = '';
    s.workProgress = 0;

    this.tickCarry(s);
    if (s.inside && s.inside !== dest) {
      const from = s.inside;
      this.leaveBuilding(s);
      // Off work: carry some of the day's output back to the hearth.
      const out = from === s.jobId ? BUILDINGS[w.buildings.get(from)?.type ?? 'tent'].produces : undefined;
      if (out) this.carry(s, out.res, 40);
    }

    if (!s.inside && !w.passable(Math.floor(s.x), Math.floor(s.y))) {
      const p = nearestPassable(w, Math.floor(s.x), Math.floor(s.y));
      if (p) { s.x = p[0] + 0.5; s.y = p[1] + 0.5; }
      s.wx = s.wy = NaN;
    }

    let building: Building | undefined;
    if (!s.inside) {
      const hearth = w.hearth();
      let field: FlowField | null = null;
      let goalX = s.x;
      let goalY = s.y;
      if (destB) {
        // In the campaign a built home or workplace with a door is gone into there (orient.ts); from where the door
        // cannot be reached (walled in since), or in the settlement, from any side.
        if (w.doors && destB.built && doorOf(destB.type, destB.flip)?.enter) {
          field = this.flow.get(`d${destB.id}`, () => doorTilesOf(destB).filter(([x, y]) => w.passable(x, y)), this.aiWindow());
          if (!isFinite(field.get(Math.floor(s.x), Math.floor(s.y)))) field = null;
        }
        field ??= this.flow.get(`b${destB.id}`, () => footprintGoals(w, destB.x, destB.y, destB.w, destB.h), this.aiWindow());
        goalX = destB.x + destB.w / 2;
        goalY = destB.y + destB.h / 2;
      } else if (hearth) {
        const r = hearth.type === 'furnace' ? 2 : 1;
        field = this.flow.get(`plaza${hearth.id}`, () => footprintGoals(w, hearth.x - r, hearth.y - r, hearth.w + r * 2, hearth.h + r * 2).concat(footprintGoals(w, hearth.x, hearth.y, hearth.w, hearth.h)), this.aiWindow());
        const spread = hearth.type === 'furnace' ? 1 : 0.55;
        goalX = hearth.x + hearth.w / 2 + s.idleX * spread;
        goalY = hearth.y + hearth.h / 2 + s.idleY * spread;
      }
      const tx = Math.floor(s.x);
      const ty = Math.floor(s.y);
      const here = field ? field.get(tx, ty) : Infinity;
      const step = SURVIVOR.speed * TICK_DT;
      const nearPlaza = !destB && hearth && Math.hypot(s.x - (hearth.x + hearth.w / 2), s.y - (hearth.y + hearth.h / 2)) < (hearth.type === 'furnace' ? 5.5 : 3.5);
      if (nearPlaza && s.carry) { s.carry = ''; s.carryT = 0; }
      // Drop a waypoint whose tile has become blocked (e.g. a building was placed on it).
      if (!isNaN(s.wx) && !w.passable(Math.floor(s.wx), Math.floor(s.wy))) s.wx = s.wy = NaN;
      if (!field) {
        if (s.state === 'walking') s.state = 'idle';
      } else if (!isNaN(s.wx)) {
        // Walk tile centre to tile centre; corner cutting is excluded by the field, so
        // the straight segment between adjacent centres never crosses a blocked tile.
        this.moveTowards(s, s.wx, s.wy, step);
        if (Math.hypot(s.wx - s.x, s.wy - s.y) < 1e-3) s.wx = s.wy = NaN;
      } else if (nearPlaza || (!destB && here === 0) || !isFinite(here)) {
        // At the hearth (or the destination is unreachable): drift to an idle spot.
        if (w.passable(Math.floor(goalX), Math.floor(goalY))) this.moveTowards(s, goalX, goalY, step * 0.5);
        else s.state = 'idle';
      } else if (Math.hypot(s.x - (tx + 0.5), s.y - (ty + 0.5)) > 0.05) {
        s.wx = tx + 0.5; // first re-centre on the current tile
        s.wy = ty + 0.5;
      } else {
        const n = nextTile(w, field, tx, ty);
        if (n) { s.wx = n[0] + 0.5; s.wy = n[1] + 0.5; }
        else if (destB && destB.built) { s.inside = destB.id; s.carry = ''; s.carryT = 0; } // at a door tile: go indoors
        else if (destB) building = destB; // at a construction site: build
      }
    }

    const inB = s.inside ? w.buildings.get(s.inside) : undefined;
    const working = !!inB && inB.id === s.jobId;
    if (building && !s.sick) {
      this.addLabour(building, s);
      s.state = 'working';
      s.task = `Building ${BUILDINGS[building.type].name}`;
      s.workProgress = building.progress / BUILDINGS[building.type].buildHours;
      s.walkPhase += TICK_DT * 8;
      const cx = building.x + building.w / 2;
      const cy = building.y + building.h / 2;
      if (Math.abs(cx - cy - (s.x - s.y)) > 0.05) s.facing = cx - cy > s.x - s.y ? 1 : -1;
      s.dir = dirOf(cx - s.x, cy - s.y);
    } else {
      s.state = s.sick ? 'sick' : working ? 'working' : inB ? 'resting' : s.state === 'walking' ? 'walking' : 'idle';
    }

    // Production.
    if (working && inB && !s.sick) {
      const def = BUILDINGS[inB.type];
      // Output: a stockpile nearby helps, an upgrade helps, a cold greenhouse grows little, and the hungry work slowly.
      let k = def.produces || def.byproduct ? this.boostOf(inB) * levelFactor(inB.level) * this.warmthOf(inB) * this.hpt : 0;
      if (this.campaign && s.hunger > 0) k *= CAMPAIGN.hungryWork;
      if (def.produces && k > 0) {
        const got = this.gain(def.produces.res, def.produces.rate * k);
        if (def.needsWarmth) this.farmed += got;
        // A visible "+5" over the workplace every time another five are ready.
        inB.out += got;
        if (this.campaign && inB.out >= 5) {
          inB.out -= 5;
          this.emit({ kind: 'yield', x: inB.x + inB.w / 2, y: inB.y + inB.h / 2, hx: inB.x, hy: inB.y, gain: `+5 ${def.produces.res}` });
        }
      }
      if (def.byproduct) this.gain(def.byproduct.res, def.byproduct.rate * k);
    }
  }

  /** Is (x, y) in the green: a killed animal's puddle, a brute's drum pool or a Fume's cloud (HERO.toxic)? */
  inToxic(x: number, y: number): boolean {
    const T = HERO.toxic;
    const now = this.secs;
    for (const p of this.spills) if (now >= p.from && now < p.until && Math.hypot(p.x - x, p.y - y) < p.r) return true;
    for (const p of this.pools) if (now < p.until && Math.hypot(p.x - x, p.y - y) < T.poolR) return true;
    for (const a of this.animals) if (a.mob?.traits.includes('snuff') && !a.mob.under && Math.hypot(a.x - x, a.y - y) < T.cloudR) return true;
    return false;
  }

  /** Cold, hunger and health for everyone, controlled or not. */
  private chillWarned = false;
  /** Degrees the wild takes off what this survivor feels: nothing near the furnace, more with every tile further out. */
  farChill(s: Survivor): number {
    if (!this.campaign || s.inside) return 0;
    const f = this.world.furnace();
    const d = Math.hypot(s.x - (f ? f.x + f.w / 2 : SPAWN_X), s.y - (f ? f.y + f.h / 2 : SPAWN_Y));
    return Math.min(CAMPAIGN.farChillMax, Math.max(0, d - CAMPAIGN.farFrom) * CAMPAIGN.farChill);
  }

  private updateNeeds(s: Survivor): void {
    const h = this.hpt;
    // Campaign: the further from the furnace, the colder it feels.
    const felt = s.temp - this.farChill(s);
    if (felt < SURVIVOR.coldThreshold) s.cold = Math.min(SURVIVOR.frostbiteAt, s.cold + (SURVIVOR.coldThreshold - felt) * SURVIVOR.coldRate * (this.campaign ? CAMPAIGN.coldFaster : 1) * this.relicMul('furs', 0.8) * h);
    else s.cold = Math.max(0, s.cold - SURVIVOR.warmRecover * h);
    if (s.cold >= SURVIVOR.frostbiteAt && !s.sick) {
      s.sick = true;
      this.log(`${s.name} has frostbite${s.id === this.controlledId ? '! Get to a fire.' : ' and cannot work.'}`, 'warn');
    }
    if (s.sick && s.cold < SURVIVOR.sickRecoverBelow) {
      s.sick = false;
      this.log(`${s.name} has recovered.`, 'good');
    }
    if (this.campaign) {
      // The colder you are, the faster health goes; biting air makes it worse still.
      const deep = (s.cold - CAMPAIGN.chillHurtsAt) / (SURVIVOR.frostbiteAt - CAMPAIGN.chillHurtsAt);
      if (deep > 0) {
        s.health -= SURVIVOR.frostDamage * deep * (1 + Math.max(0, SURVIVOR.coldThreshold - felt) / 12) * h;
        if (s.id === this.controlledId && !this.chillWarned) {
          this.chillWarned = true;
          this.log(this.farChill(s) > 2 ? 'You are freezing, and it gets colder the further you go. Head back to the fire.' : 'You are freezing and losing health. Get to the fire.', 'warn');
        }
      } else if (s.id === this.controlledId && s.cold < CAMPAIGN.chillHurtsAt * 0.5) this.chillWarned = false;
    } else if (s.cold >= SURVIVOR.frostbiteAt) s.health -= SURVIVOR.frostDamage * h;
    if (s.hunger > 0) s.health -= SURVIVOR.hungerDamage * h * s.hunger;
    // The hero in the green (a kill's puddle, a drum pool, a Fume's cloud) loses a little health and does not heal.
    const toxic = this.campaign && s.id === this.controlledId && !s.inside && this.inToxic(s.x, s.y);
    if (s.id === this.controlledId) this.heroToxic = toxic;
    if (toxic && s.health > HERO.toxic.floor) s.health = Math.max(HERO.toxic.floor, s.health - HERO.toxic.perSecond * TICK_DT);
    if (!toxic && !s.sick && s.hunger === 0 && s.cold < 50) s.health = Math.min(100, s.health + (this.campaign ? CAMPAIGN.healRate : SURVIVOR.healRate) * h);
    if (s.health <= 0) this.kill(s);
  }

  /**
   * The hero has a body: it cannot overlap buildings, rock, ruins or large animals (trees, stumps,
   * hares and small decorations do not block). Runs after the hero has moved and pushes them back out.
   */
  private bodyAt: [number, number] = [0, 0];
  private bodyStuck = 0;
  private bodyGhost = 0;
  private heroCollide(s: Survivor, before: [number, number] | null = null): void {
    if (!this.campaign || s.inside) return;
    const w = this.world;
    const R = 0.28; // the hero's own radius, in tiles
    let x = s.x;
    let y = s.y;
    const ok = (px: number, py: number) => this.heroOpen(Math.floor(px), Math.floor(py));
    // Round things: push straight out along the line between the centres.
    const round = (cx: number, cy: number, r: number) => {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d >= r + R) return;
      const nx = d > 1e-4 ? dx / d : 1;
      const ny = d > 1e-4 ? dy / d : 0;
      const px = cx + nx * (r + R);
      const py = cy + ny * (r + R);
      if (ok(px, py)) { x = px; y = py; }
    };
    // Walking to a tapped spot must never hang on something the path cannot see: after half a
    // second without progress the hero squeezes past the round things for a moment.
    if (this.gotoTarget && Math.hypot(x - this.bodyAt[0], y - this.bodyAt[1]) < 0.12) this.bodyStuck++;
    else { this.bodyStuck = 0; this.bodyAt = [x, y]; }
    if (this.bodyStuck > 10) {
      this.bodyStuck = 0;
      // Still stuck while already squeezing past: the spot itself cannot be reached, so stop there.
      if (this.bodyGhost > 0) { this.gotoTarget = null; this.gotoField = null; s.wx = s.wy = NaN; if (s.state === 'walking') s.state = 'idle'; }
      this.bodyGhost = 30;
    }
    if (this.bodyGhost > 0) this.bodyGhost--;
    else {
      for (const d of this.deer) round(d.x, d.y, d.moose ? 0.42 : 0.32);
      for (const a of this.animals) if (a.kind !== 'hare' && !a.mob?.under && !a.mob?.traits.includes('flying')) round(a.x, a.y, MOBS[a.kind].radius * 0.6 * (a.mob?.scale ?? 1));
    }
    // Square things (walls, ruins, rock, ice): keep the body off every blocked tile around.
    const bx = Math.floor(x);
    const by = Math.floor(y);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      if ((!i && !j) || this.heroOpen(bx + i, by + j)) continue;
      const qx = Math.min(Math.max(x, bx + i), bx + i + 1);
      const qy = Math.min(Math.max(y, by + j), by + j + 1);
      const d = Math.hypot(x - qx, y - qy);
      if (d >= R || d < 1e-5) continue;
      const px = qx + ((x - qx) / d) * R;
      const py = qy + ((y - qy) / d) * R;
      if (ok(px, py)) { x = px; y = py; }
    }
    // Buildings: off their shaped bodies (bodies.ts), not their whole footprint, so you can go right
    // up to a wall, into the corners round the furnace or in under a watchtower. Several times over, so
    // a corner between two parts settles.
    // The ruins of the old camp too (bodies.ts RUIN_BODIES), by their measured bodies where their sprites stand.
    const ruins = this.ruinsNear(x, y);
    for (let pass = 0, moved = true; pass < 4 && moved; pass++) {
      moved = false;
      for (const [kind, ax, ay] of ruins) for (const part of RUIN_BODIES[kind] ?? []) {
        const p = pushOut(x, y, R, part, ax, ay);
        if (p && ok(p[0], p[1])) { x = p[0]; y = p[1]; moved = true; }
      }
      for (const b of w.buildings.values()) {
        const body = bodyOf(b);
        if (!body || x < b.x - 1 || y < b.y - 1 || x > b.x + b.w + 1 || y > b.y + b.h + 1) continue;
        for (const part of body.parts) {
          const p = pushOut(x, y, R, part, b.x, b.y);
          if (p && ok(p[0], p[1])) { x = p[0]; y = p[1]; moved = true; }
        }
      }
    }
    // Whatever the pushes could not clear must not leave him inside: a gap between two buildings narrower
    // than he is, or a push that would land him on a wall, rock or ice. Then he slides along one axis from
    // where he stood before this step, or stays there (the user asked for the colliders to be fixed,
    // 2026-11-28: running into a meat rack sank him 0.17 tiles deep, a gap between two buildings 0.1).
    if (before && this.heroOverlap(x, y, R) > 0.02) {
      const [bx0, by0] = before;
      const fit = ([[x, by0], [bx0, y], [bx0, by0]] as [number, number][]).find(([tx, ty]) => this.heroOverlap(tx, ty, R) <= 0.02);
      if (fit) { x = fit[0]; y = fit[1]; }
    }
    s.x = x;
    s.y = y;
  }

  /** How deep a round body (radius r at x, y) sinks into a building's body or a tile the hero cannot stand on: 0 when clear. */
  private heroOverlap(x: number, y: number, r: number): number {
    let worst = 0;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      if (this.heroOpen(tx + i, ty + j)) continue;
      const qx = Math.min(Math.max(x, tx + i), tx + i + 1);
      const qy = Math.min(Math.max(y, ty + j), ty + j + 1);
      worst = Math.max(worst, r - Math.hypot(x - qx, y - qy));
    }
    for (const b of this.world.buildings.values()) {
      const body = bodyOf(b);
      if (!body || x < b.x - 1 || y < b.y - 1 || x > b.x + b.w + 1 || y > b.y + b.h + 1) continue;
      for (const part of body.parts) {
        const p = pushOut(x, y, r, part, b.x, b.y);
        if (p) worst = Math.max(worst, Math.hypot(p[0] - x, p[1] - y));
      }
    }
    for (const [kind, ax, ay] of this.ruinsNear(x, y)) for (const part of RUIN_BODIES[kind] ?? []) {
      const p = pushOut(x, y, r, part, ax, ay);
      if (p) worst = Math.max(worst, Math.hypot(p[0] - x, p[1] - y));
    }
    return worst;
  }

  /**
   * The ruins whose bodies could touch something at (x, y), as [sprite, anchor x, anchor y]: the camp's
   * wrecks (unless something was built on the spot or a tree grows there, as the renderer hides them
   * then) and the wilderness ones, which stand at their tile's middle with their walls out in front.
   * Campaign only. The renderer sorts the hero against them with this too.
   */
  ruinsNear(x: number, y: number): [string, number, number][] {
    const out: [string, number, number][] = [];
    if (!this.campaign) return out;
    const w = this.world;
    for (const [ax, ay, , kind] of CAMP_RUINS) {
      if (Math.abs(ax - x) > 4 || Math.abs(ay - y) > 4) continue;
      if (w.buildingAt(Math.floor(ax), Math.floor(ay)) || w.treeAt(Math.floor(ax), Math.floor(ay))) continue;
      if (w.broken.has(propId(ax, ay))) continue;
      out.push([kind, ax, ay]);
    }
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    for (let j = -3; j <= 1; j++) for (let i = -3; i <= 1; i++) {
      const kind = w.ruinKind(tx + i, ty + j);
      if (kind) out.push([kind, tx + i + 0.5, ty + j + 0.5]);
    }
    return out;
  }

  /**
   * The smashable things near (x, y), as [sprite, x, y] (campaign only): the camp's sign, crates, waste drum and crate
   * pile while they stand (not smashed, nothing built on the spot, no tree grown there: as the renderer shows them), and
   * the crate piles among the wilderness ruins (World.ruinKind leaves out the smashed ones).
   */
  breakablesNear(x: number, y: number): [string, number, number][] {
    const out: [string, number, number][] = [];
    if (!this.campaign) return out;
    const w = this.world;
    for (const [kind, ax, ay] of CAMP_DECOR) {
      if (!BREAKABLE[kind] || Math.abs(ax - x) > 3 || Math.abs(ay - y) > 3) continue;
      if (w.occAt(Math.floor(ax), Math.floor(ay)) || w.treeAt(Math.floor(ax), Math.floor(ay)) || w.broken.has(propId(ax, ay))) continue;
      out.push([kind, ax, ay]);
    }
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
      const kind = w.ruinKind(tx + i, ty + j);
      if (kind && BREAKABLE[kind]) out.push([kind, tx + i + 0.5, ty + j + 0.5]);
    }
    return out;
  }

  /**
   * The ground the hero's tapped walk is planned on: the world's, with every tile where he would touch a
   * ruin blocked too (his radius, 0.28, as in heroCollide), so the walk goes round the ruins instead of
   * into them. Read once for the whole window when the walk is planned.
   */
  private heroGrid(win: Window): Grid {
    const w = this.world;
    const blocked = new Set<number>();
    const mark = (kind: string, ax: number, ay: number) => {
      const parts = RUIN_BODIES[kind];
      if (!parts) return;
      for (let ty = Math.floor(ay) - 2; ty <= Math.floor(ay) + 3; ty++) for (let tx = Math.floor(ax) - 2; tx <= Math.floor(ax) + 3; tx++) {
        if (parts.some((p) => pushOut(tx + 0.5, ty + 0.5, 0.28, p, ax, ay))) blocked.add(tileKey(tx, ty));
      }
    };
    if (this.campaign) {
      for (const [ax, ay, , kind] of CAMP_RUINS) {
        if (!w.buildingAt(Math.floor(ax), Math.floor(ay)) && !w.treeAt(Math.floor(ax), Math.floor(ay)) && !w.broken.has(propId(ax, ay))) mark(kind, ax, ay);
      }
      for (let ty = win.y0 - 3; ty < win.y0 + win.h; ty++) for (let tx = win.x0 - 3; tx < win.x0 + win.w; tx++) {
        const kind = w.ruinKind(tx, ty);
        if (kind) mark(kind, tx + 0.5, ty + 0.5);
      }
    }
    return { passable: (x: number, y: number) => w.passable(x, y) && !blocked.has(tileKey(x, y)) };
  }

  /**
   * Can the hero stand on this tile? As World.passable, except that a building with a shaped
   * body (bodies.ts) does not block its whole footprint: heroCollide keeps the hero off its parts.
   */
  private heroOpen(x: number, y: number): boolean {
    if (this.world.passable(x, y)) return true;
    const b = this.world.buildingAt(x, y);
    if (b) return !!bodyOf(b);
    // A wilderness ruin blocks its tile for everyone else; the hero is kept off its measured body instead.
    return !!this.world.ruinKind(x, y);
  }

  private moveTowards(s: Survivor, x: number, y: number, step: number): void {
    const dx = x - s.x;
    const dy = y - s.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-3) { if (s.state === 'walking') s.state = 'idle'; return; }
    // Fresh snow is heavy going; a trodden path is quicker.
    const m = Math.min(step * (0.82 + 0.23 * this.trails.sample(s.x, s.y)), d);
    const nx = s.x + (dx / d) * m;
    const ny = s.y + (dy / d) * m;
    // The hero is kept off buildings by their shaped bodies (heroCollide), everyone else by whole tiles.
    const open = this.campaign && s.id === this.controlledId;
    const ok = (x: number, y: number) => (open ? this.heroOpen(Math.floor(x), Math.floor(y)) : this.world.passable(Math.floor(x), Math.floor(y)));
    // Collide with blocked tiles, sliding along them.
    if (ok(nx, ny)) { s.x = nx; s.y = ny; }
    else if (ok(nx, s.y)) s.x = nx;
    else if (ok(s.x, ny)) s.y = ny;
    else { if (s.state === 'walking') s.state = 'idle'; return; }
    s.state = 'walking';
    const before = Math.floor(s.walkPhase / 2);
    s.walkPhase += m * 4.5;
    this.leaveTracks(s.x, s.y, dx / d, dy / d, before !== Math.floor(s.walkPhase / 2) ? Math.floor(s.walkPhase / 2) : -1);
    // Screen-space facing: iso x grows with (x - y).
    if (Math.abs(dx - dy) > 1e-3) s.facing = dx - dy > 0 ? 1 : -1;
    s.dir = dirOf(dx, dy);
  }

  /** Press footprints (one per step, alternating feet) and a light trench that deepens with traffic. */
  private leaveTracks(x: number, y: number, ux: number, uy: number, step: number, deer = false): void {
    const ang = Math.atan2(uy, ux);
    if (step >= 0) {
      const side = step % 2 ? 1 : -1;
      const off = deer ? 0.06 : 0.1;
      this.trails.stamp(x - uy * off * side, y + ux * off * side, deer ? 0.07 : 0.12, deer ? 0.05 : 0.075, deer ? 0.8 : 1, ang);
    }
    if (!deer) this.trails.stamp(x, y, 0.2, 0.16, 0.06, ang, true);
  }

  private kill(s: Survivor, why?: string): void {
    s.alive = false;
    s.health = 0;
    this.deaths++;
    // The cause, for the log and the end screen. Cold hurts from chillHurtsAt in the campaign, from frostbite elsewhere.
    const cold = s.cold >= (this.campaign ? CAMPAIGN.chillHurtsAt : SURVIVOR.frostbiteAt);
    const hungry = s.hunger > 0;
    this.lastDeath = why ? `${s.name} was killed by ${why}.`
      : cold && hungry ? `${s.name} died of cold and hunger.`
        : hungry ? `${s.name} starved to death.`
          : `${s.name} froze to death.`;
    this.log(this.lastDeath, 'bad');
    s.jobId = 0;
    s.homeId = 0;
    s.inside = 0;
    if (s.id === this.controlledId) {
      const next = this.survivors.find((v) => v.alive);
      this.controlledId = next ? next.id : 0;
      if (next) {
        this.apply({ t: 'control', id: next.id });
        this.log(`You now lead as ${next.name}.`, 'info');
      }
    }
    this.assignHomes();
  }

  private updateDeer(): void {
    // Wildlife lives wherever the explorer is: deer far behind wander off, new ones turn up ahead.
    const h = this.hero;
    const cx = h ? h.x : SPAWN_X;
    const cy = h ? h.y : SPAWN_Y;
    this.deer = this.deer.filter((d) => Math.hypot(d.x - cx, d.y - cy) < 48);
    while (this.deerRespawns.length && this.deerRespawns[0] <= this.time) this.deerRespawns.shift();
    if (this.tick % 20 === 0 && this.deer.length + this.deerRespawns.length < 6) this.spawnDeer(cx, cy);
    for (const d of this.deer) {
      if (d.wait > 0) { d.wait -= TICK_DT; continue; }
      const dx = d.tx - d.x;
      const dy = d.ty - d.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.05) {
        d.wait = this.rng.range(2, 8);
        for (let i = 0; i < 10; i++) {
          const nx = d.x + this.rng.range(-4, 4);
          const ny = d.y + this.rng.range(-4, 4);
          if (this.world.passable(Math.floor(nx), Math.floor(ny)) && Math.hypot(nx - SPAWN_X, ny - SPAWN_Y) > 9 && (!this.campaign || this.clearSpot(nx, ny, d.moose ? 0.38 : 0.3))) { d.tx = nx; d.ty = ny; break; }
        }
      } else {
        const m = Math.min(dist, 1.2 * TICK_DT);
        let nx = d.x + (dx / dist) * m;
        let ny = d.y + (dy / dist) * m;
        // In the campaign a deer walks round buildings and ruins by their solid bodies; held back, it stops and picks another way.
        if (this.campaign) {
          const p = this.animalStep(d.x, d.y, nx, ny, d.moose ? 0.38 : 0.3);
          if (!p) { d.tx = d.x; d.ty = d.y; continue; }
          [nx, ny] = p;
        }
        const before = Math.floor((d.x + d.y) * 3);
        d.x = nx;
        d.y = ny;
        const after = Math.floor((d.x + d.y) * 3);
        if (before !== after) this.leaveTracks(d.x, d.y, dx / dist, dy / dist, after & 3, true);
        if (Math.abs(dx - dy) > 1e-3) d.facing = dx - dy > 0 ? 1 : -1;
        d.dir = dirOf(dx, dy);
      }
    }
  }

  // ---- hares and predators (solo game) ----------------------------------------------------------

  /** Is (x, y) under the protection of a fire or a watchtower? Predators will not go there. */
  isSafe(x: number, y: number): boolean {
    for (const b of this.world.buildings.values()) {
      if (!b.built) continue;
      let r = 0;
      if (b.type === 'furnace' && this.furnaceLit) r = SAFE.hearth;
      else if (b.type === 'campfire' && this.woodAvailable) r = SAFE.campfire;
      else if (b.type === 'watchtower') r = b.workers.length ? SAFE.towerStaffed : SAFE.tower;
      if (r && Math.hypot(x - b.x - b.w / 2, y - b.y - b.h / 2) < r) return true;
    }
    return false;
  }

  private spawnAnimal(kind: AnimalKind, cx: number, cy: number, rMin: number, rMax: number): void {
    const [x, y] = this.randomWildTile(cx, cy, rMin, rMax);
    if (kind !== 'hare' && this.isSafe(x, y)) return;
    this.animals.push({
      id: this.nextAnimalId++, kind, x, y, tx: x, ty: y, wait: this.rng.range(0, 3), dir: 0,
      hp: kind === 'hare' ? ANIMALS.hare.hp : mobAt(kind, 1).hp, state: 'idle', target: 0, attackT: 0, bitten: false,
    });
  }

  /** Step an animal towards (tx, ty); predators stop at the edge of protected ground. Returns true when moving. */
  private stepAnimal(a: Animal, tx: number, ty: number, speed: number): boolean {
    const dx = tx - a.x;
    const dy = ty - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.05) return false;
    const m = Math.min(dist, speed * TICK_DT);
    let nx = a.x + (dx / dist) * m;
    let ny = a.y + (dy / dist) * m;
    // In the campaign, round buildings and ruins by their solid bodies (animalStep), as the hero walks.
    if (this.campaign) {
      const p = this.animalStep(a.x, a.y, nx, ny, this.animalRadius(a));
      if (!p) return false;
      [nx, ny] = p;
    } else if (!this.world.passable(Math.floor(nx), Math.floor(ny))) return false;
    if (a.kind !== 'hare' && this.isSafe(nx, ny) && !this.isSafe(a.x, a.y)) return false;
    const before = Math.floor((a.x + a.y) * 3);
    a.x = nx;
    a.y = ny;
    const after = Math.floor((a.x + a.y) * 3);
    if (before !== after) this.leaveTracks(a.x, a.y, dx / dist, dy / dist, after & 3, true);
    a.dir = dirOf(dx, dy);
    return true;
  }

  private wander(a: Animal, speed: number): void {
    if (a.wait > 0) { a.wait -= TICK_DT; a.state = 'idle'; return; }
    if (this.stepAnimal(a, a.tx, a.ty, speed)) { a.state = 'walk'; return; }
    a.state = 'idle';
    a.wait = this.rng.range(1.5, 6);
    for (let i = 0; i < 10; i++) {
      const nx = a.x + this.rng.range(-5, 5);
      const ny = a.y + this.rng.range(-5, 5);
      if (this.world.passable(Math.floor(nx), Math.floor(ny)) && (a.kind === 'hare' || !this.isSafe(nx, ny)) && (!this.campaign || this.clearSpot(nx, ny, this.animalRadius(a)))) { a.tx = nx; a.ty = ny; break; }
    }
  }

  private updateAnimals(hour: number): void {
    const h = this.hero;
    const cx = h ? h.x : SPAWN_X;
    const cy = h ? h.y : SPAWN_Y;
    const night = hour >= SURVIVOR.sleepAt || hour < SURVIVOR.wakeAt;
    // Predators slink off at dawn and vanish once well away; everything far behind is dropped.
    this.animals = this.animals.filter((a) => a.raid || Math.hypot(a.x - cx, a.y - cy) < (a.kind !== 'hare' && !night ? 30 : 48));
    let hares = 0;
    for (const a of this.animals) if (a.kind === 'hare') hares++;
    if (this.tick % Math.max(5, Math.round(20 * this.relicMul('saltlick', 0.5))) === 0 && hares < 4) this.spawnAnimal('hare', cx, cy, 9, 24);
    // (Predators only come as attacks on the camp now; see updateRaid.)
    for (const a of this.animals) {
      if (a.kind === 'hare') {
        // Skittish: bolts away from anyone who comes close.
        let fx = 0;
        let fy = 0;
        for (const s of this.survivors) {
          if (!s.alive || s.inside) continue;
          const d = Math.hypot(a.x - s.x, a.y - s.y);
          if (d < 2.6 && !(s.id === this.controlledId && s.state === 'working')) { fx += (a.x - s.x) / (d + 0.1); fy += (a.y - s.y) / (d + 0.1); }
        }
        if (fx || fy) {
          const l = Math.hypot(fx, fy);
          a.state = this.stepAnimal(a, a.x + (fx / l) * 2, a.y + (fy / l) * 2, ANIMALS.hare.speed) ? 'flee' : 'idle';
          a.tx = a.x; a.ty = a.y; a.wait = 0.5;
        } else this.wander(a, ANIMALS.hare.speed * 0.45);
        continue;
      }
      if (a.raid) { this.updateRaider(a); continue; }
      const def = this.mobOf(a);
      const sight = ANIMALS.sight;
      if (!night) {
        // Daylight: head back into the wilds, away from people.
        a.target = 0;
        a.state = this.stepAnimal(a, a.x + (a.x - cx) * 2, a.y + (a.y - cy) * 2, def.speed * 0.8) ? 'flee' : 'idle';
        continue;
      }
      // Pick the nearest unprotected person outdoors.
      let prey: Survivor | undefined = a.target ? this.survivors.find((s) => s.id === a.target && s.alive && !s.inside) : undefined;
      if (prey && (this.isSafe(prey.x, prey.y) || Math.hypot(prey.x - a.x, prey.y - a.y) > sight * 1.6)) prey = undefined;
      if (!prey) {
        let best = sight;
        for (const s of this.survivors) {
          if (!s.alive || s.inside || this.isSafe(s.x, s.y)) continue;
          const d = Math.hypot(s.x - a.x, s.y - a.y);
          if (d < best) { best = d; prey = s; }
        }
      }
      a.target = prey ? prey.id : 0;
      if (!prey) { a.attackT = 0; this.wander(a, def.speed * 0.4); continue; }
      const d = Math.hypot(prey.x - a.x, prey.y - a.y);
      if (d > 0.85) {
        a.attackT = 0;
        a.state = this.stepAnimal(a, prey.x, prey.y, def.speed) ? 'walk' : 'idle';
        continue;
      }
      a.state = 'attack';
      a.dir = dirOf(prey.x - a.x, prey.y - a.y);
      a.attackT += TICK_DT;
      if (a.attackT >= def.biteEvery) {
        a.attackT = 0;
        this.bite(a, def, prey);
      }
    }
  }

  // ---- the campaign: daily events, the waves of mutants, the defences --------------------------------

  /** Terrain only: what an attacking animal can cross (buildings in its way get attacked instead). */
  private terrainGrid: Grid = {
    passable: (x, y) => {
      const t = this.world.terrainAt(x, y);
      return t !== Terrain.Ice && t !== Terrain.Rock && !this.ruinTile(x, y);
    },
  };
  /** ruinTile's answers, cleared whenever the attackers' paths are rebuilt (a ruin built over stops counting). */
  private ruinTiles = new Map<number, boolean>();
  /**
   * Is this tile taken by a ruin's measured body (bodies.ts RUIN_BODIES): would something of the hero's size at its
   * middle touch it? The attackers' paths go round such tiles, as the hero's tapped walks do (heroGrid), instead of
   * through the walls of the lab ruin (the user, 2026-12-01: "make sure animals understand colliders physics of
   * buildings"). Campaign only, like the ruins.
   */
  private ruinTile(x: number, y: number): boolean {
    if (!this.campaign) return false;
    const k = tileKey(x, y);
    let v = this.ruinTiles.get(k);
    if (v === undefined) {
      v = this.ruinsNear(x + 0.5, y + 0.5).some(([kind, ax, ay]) => (RUIN_BODIES[kind] ?? []).some((p) => pushOut(x + 0.5, y + 0.5, 0.28, p, ax, ay)));
      this.ruinTiles.set(k, v);
    }
    return v;
  }

  /**
   * Push a round body (an animal, radius r) off the solid bodies round it, as the hero is kept off them (heroCollide):
   * the ruins' measured bodies and, with `buildings`, the buildings' shaped ones (bodies.ts), several passes so a
   * corner settles. Only buildings on the tiles round it are looked at.
   */
  private solidPush(x: number, y: number, r: number, buildings = true): [number, number] {
    const ruins = this.ruinsNear(x, y);
    const near = new Set<Building>();
    if (buildings) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const b = this.world.buildingAt(Math.floor(x) + i, Math.floor(y) + j);
        if (b && bodyOf(b)) near.add(b);
      }
    }
    for (let pass = 0, moved = true; pass < 3 && moved; pass++) {
      moved = false;
      for (const [kind, ax, ay] of ruins) for (const part of RUIN_BODIES[kind] ?? []) {
        const p = pushOut(x, y, r, part, ax, ay);
        if (p) { x = p[0]; y = p[1]; moved = true; }
      }
      for (const b of near) for (const part of bodyOf(b)!.parts) {
        const p = pushOut(x, y, r, part, b.x, b.y);
        if (p) { x = p[0]; y = p[1]; moved = true; }
      }
    }
    return [x, y];
  }

  /**
   * An animal's step from (x, y) to (nx, ny) in the campaign, the way the hero walks: over open ground (heroOpen: a
   * building with a shaped body or a ruin does not block its whole square), then off the solid bodies (solidPush). It
   * slides along a wall it meets at a slant; null when a wall holds it back (under a third of the step), so the caller
   * picks another way.
   */
  private animalStep(x: number, y: number, nx: number, ny: number, r: number): [number, number] | null {
    if (!this.heroOpen(Math.floor(nx), Math.floor(ny))) return null;
    const [px, py] = this.solidPush(nx, ny, r);
    if (!this.heroOpen(Math.floor(px), Math.floor(py))) return null;
    const want = Math.hypot(nx - x, ny - y) || 1;
    if (((px - x) * (nx - x) + (py - y) * (ny - y)) / want < want * 0.3) return null;
    return [px, py];
  }

  /** Can an animal of radius r stand at (x, y) in the campaign: open ground, clear of every solid body? */
  private clearSpot(x: number, y: number, r: number): boolean {
    if (!this.heroOpen(Math.floor(x), Math.floor(y))) return false;
    const [px, py] = this.solidPush(x, y, r);
    return Math.hypot(px - x, py - y) < 0.01;
  }

  /** How wide an animal is against walls: a hare small, a mutant as big as it is drawn. */
  private animalRadius(a: Animal): number {
    return a.kind === 'hare' ? 0.15 : Math.min(0.45, 0.26 * (a.mob?.scale ?? 1));
  }
  /** What a two-tail fox can cross: terrain and any gate, never a wall (it has no bite for timber). */
  private slipGrid: Grid = {
    passable: (x, y) => {
      if (!this.terrainGrid.passable(x, y)) return false;
      const b = this.blocker(x, y);
      return !b || b.type === 'gate' || b.type === 'gatev';
    },
  };

  private updateCampaign(prevHour: number, hour: number): void {
    if (this.tick % 20 === 0) this.world.regrow(this.tick); // felled forest grows back
    this.updateGrill();
    const crossed = (h: number) => prevHour < h && hour >= h;
    if (crossed(SURVIVOR.wakeAt) && this.day > 1 && this.day <= CAMPAIGN.days) {
      const today = this.plan()[this.day - 1];
      this.log(`Day ${this.day}: ${today.title.toLowerCase()}. ${today.goals[0].text}.`, 'info');
    }
    // The trader comes and goes.
    const here = !!this.trader;
    if (here !== this.traderHere) {
      this.traderHere = here;
      this.log(here
        ? `The trader has set up at the stall. Tap him to sell wood: $${CAMPAIGN.woodPrice} a log, as much or as little as you like.`
        : 'The trader has packed up. He will be back tomorrow at 09:00.', here ? 'good' : 'info');
    }
    // A traveller looking for a bed: one a morning, for as long as there is room.
    if (crossed(8) && this.day >= CAMPAIGN.recruitDay && this.alive.length < CAMPAIGN.maxSurvivors) {
      if (this.housing > this.alive.length) {
        this.recruited = true;
        this.arrive(1, 'A lost traveller saw your furnace smoke and has joined the camp. Give them a job in Character, on the Base tab.');
      } else {
        this.log('A traveller came by, but there was no free bed. Build another shelter and one will try again tomorrow.', 'warn');
      }
    }
    // Every morning is colder than the last.
    if (crossed(SURVIVOR.wakeAt) && this.day > 1) this.log(`It is colder today: ${Math.round(this.weather.ambient)}° outside. The furnace will need more wood.`, 'warn');
    this.updateRaid();
    this.updateDefences();
    this.updateCrossbow();
    this.updateChill();
    if (this.eatIn > 0) this.eatIn = Math.max(0, this.eatIn - TICK_DT);
  }

  /** Game time in real seconds at 1x (for the timers of the attack). */
  get secs(): number { return this.time * this.daySeconds; }

  /** The number of the attack that is coming or under way: 1, 2, 3... (a boss on every tenth). */
  get waveNo(): number { return this.raid.next + 1; }

  /** The plan of wave w (planWave is deterministic; the last one asked for is kept). */
  private planFor(w: number): WavePlan {
    if (!this.planCache || this.planCache.wave !== w) this.planCache = planWave(w, 1, this.seed);
    return this.planCache;
  }

  /**
   * The waves: a countdown, then the bodies of the plan come out of the forest one after another
   * over a few seconds, a leader with the middle of the pack and a boss last. The attack is over when
   * the last of them is dead, or when a lost straggler has kept it going for too long; then a quiet
   * spell before the next, which stops while a relic is being chosen.
   */
  private updateRaid(): void {
    if (!this.campaign || !isFinite(this.raid.at)) return;
    if (!this.raid.active) {
      if (this.relicOffer) { this.raid.at += this.hpt / 24; return; }
      // The only warnings the pack itself gives: the horizon glows on the side they come from, then the howling.
      const left = this.attackIn;
      const f = this.world.furnace();
      const cx = f ? f.x + f.w / 2 : SPAWN_X;
      const cy = f ? f.y + f.h / 2 : SPAWN_Y;
      if (left <= DIRECTOR.glow && this.warned.glow !== this.raid.next) {
        this.warned.glow = this.raid.next;
        this.emit({ kind: 'glow', x: cx + Math.cos(this.raidFrom) * RAID.spawnRadius, y: cy + Math.sin(this.raidFrom) * RAID.spawnRadius, hx: cx, hy: cy });
      }
      if (left <= DIRECTOR.howl && this.warned.howl !== this.raid.next) {
        this.warned.howl = this.raid.next;
        this.emit({ kind: 'howl', x: cx + Math.cos(this.raidFrom) * RAID.spawnRadius, y: cy + Math.sin(this.raidFrom) * RAID.spawnRadius, hx: cx, hy: cy });
      }
      if (this.time >= this.raid.at) this.startWave();
      return;
    }
    const wv = this.wave!;
    wv.t += TICK_DT;
    while (wv.queue.length && wv.queue[0].t <= wv.t) {
      const sp = wv.queue.shift()!;
      const m = sp.group >= 0 ? this.mobFrom(wv.plan.groups[sp.group]) : this.mobFrom(wv.plan.bigs[-1 - sp.group]);
      // Every body of the wave comes (the user, 2026-11-28): one that finds no room at the edge
      // of the camp waits half a second and tries again, and after a few tries takes any open ground.
      if (this.spawnMob(m, wv.from, (sp.tries ?? 0) >= 4)) { wv.lastAt = wv.t; continue; }
      sp.tries = (sp.tries ?? 0) + 1;
      sp.t = wv.t + 0.5;
      const at = wv.queue.findIndex((q) => q.t > sp.t);
      wv.queue.splice(at < 0 ? wv.queue.length : at, 0, sp);
    }
    if (wv.queue.length) return;
    // Over when the last attacker is dead, or when a straggler has been at large for too long.
    if (this.raiders > 0 && wv.t - wv.lastAt < DIRECTOR.timeout) return;
    const left = this.raiders;
    this.raid.active = false;
    this.raid.next++;
    this.raid.survived++;
    this.raid.at = this.time + lullAfter(this.raid.next) / this.daySeconds;
    this.raidField = null;
    this.slipField = null;
    this.wave = null;
    this.raidFrom = this.rng.next() * Math.PI * 2;
    this.log(left
      ? `The attack has petered out, with ${left} ${left === 1 ? 'straggler' : 'stragglers'} still about. More are on the way.`
      : 'The attack is beaten off. More are on the way: repair what you can.', 'good');
  }

  /** The attackers' path to the furnace over the terrain (buildings in the way are bitten through): built when a wave starts, or when a straggler needs it. */
  private get pathToFurnace(): FlowField {
    if (this.raidField) return this.raidField;
    this.ruinTiles.clear();
    const f = this.world.furnace();
    const cx = f ? f.x + f.w / 2 : SPAWN_X;
    const cy = f ? f.y + f.h / 2 : SPAWN_Y;
    const goals = f ? footprintGoals(this.terrainGrid, f.x, f.y, f.w, f.h) : [[Math.floor(cx), Math.floor(cy)] as Tile];
    this.raidField = integrationField(this.terrainGrid, goals, { x0: Math.floor(cx) - 44, y0: Math.floor(cy) - 44, w: 88, h: 88 });
    return this.raidField;
  }

  private startWave(): void {
    const plan = this.planFor(this.waveNo);
    const f = this.world.furnace();
    const cx = f ? f.x + f.w / 2 : SPAWN_X;
    const cy = f ? f.y + f.h / 2 : SPAWN_Y;
    this.raidField = null;
    void this.pathToFurnace;
    this.wave = { plan, queue: schedule(plan, this.seed), t: 0, lastAt: 0, from: this.raidFrom };
    this.raid.active = true;
    const boss = plan.bigs.find((b) => b.kind === 'boss');
    // The notice names no animal (the user, 2026-11-28): just mutated animals.
    this.log(boss
      ? 'Mutated animals are attacking the camp, and something huge leads them! Get your people behind the walls.'
      : plan.bodies <= 3
        ? 'Mutated animals are attacking the camp! Keep your people close to the furnace.'
        : 'Mutated animals are attacking the camp! Get your people behind the walls.', 'bad');
    this.emit({ kind: 'raid', x: cx + Math.cos(this.raidFrom) * 8, y: cy + Math.sin(this.raidFrom) * 8, hx: cx, hy: cy });
  }

  /** A body of the wave, ready to spawn: the group's numbers, or a leader's or boss's own. */
  mobFrom(src: WaveGroup | WaveBig): Mob {
    const big = 'kind' in src ? src : null;
    const id = src.mob;
    const d = MOBS[id];
    const traits = big ? big.traits : d.traits;
    return {
      id, name: big ? big.name : d.name, sprite: big ? big.sprite : d.sprite, scale: big ? big.scale : d.scale,
      maxHp: src.hp, bite: src.bite, biteEvery: traits.includes('lob') ? TRAIT.lob.every : d.biteEvery, wallBite: src.wallBite, speed: d.speed,
      bounty: src.bounty, meat: d.meat, traits, boss: big?.boss, leader: big?.kind === 'leader', gifts: big ? big.gifts : [],
      wave: this.waveNo, t: 0, run: 0, under: traits.includes('burrow'), armour: 0, temp: NaN,
    };
  }

  /** The mutant behind an attacker: its record from the wave, or, for one put there by hand, a wave-1 mob of its kind. */
  mobOf(a: Animal): Mob {
    if (a.kind === 'hare') throw new Error('a hare is not a mutant');
    if (!a.mob) {
      const n = mobAt(a.kind, 1);
      a.mob = this.mobFrom({ mob: a.kind, count: 1, hp: n.hp, bite: n.bite, wallBite: n.wallBite, bounty: n.bounty });
      a.mob.under = false;
    }
    return a.mob;
  }

  /**
   * Put a mutant down at the edge of the camp, on the side the wave comes from (a flyer needs no path).
   * `anywhere`: any open ground round the camp will do, path or not (a body that kept finding no room). Null if there was no room.
   */
  private spawnMob(m: Mob, from: number, anywhere = false): Animal | null {
    const f = this.world.furnace();
    const cx = f ? f.x + f.w / 2 : SPAWN_X;
    const cy = f ? f.y + f.h / 2 : SPAWN_Y;
    const flies = m.traits.includes('flying');
    for (let i = 0; i < 40; i++) {
      const ang = anywhere ? this.rng.range(0, Math.PI * 2) : from + this.rng.range(-0.45, 0.45);
      const r = RAID.spawnRadius + this.rng.range(-2, 3);
      const x = Math.floor(cx + Math.cos(ang) * r);
      const y = Math.floor(cy + Math.sin(ang) * r);
      if (!flies && (!this.terrainGrid.passable(x, y) || (!anywhere && !isFinite(this.pathToFurnace.get(x, y))))) continue;
      const a: Animal = {
        id: this.nextAnimalId++, kind: m.id, x: x + 0.5, y: y + 0.5, tx: x + 0.5, ty: y + 0.5, wait: 0, dir: 0,
        hp: m.maxHp, state: 'walk', target: 0, attackT: 0, bitten: false, raid: true, mob: m,
      };
      this.animals.push(a);
      // The first of its kind: a line in the log on what it is and what stops it.
      const key = m.boss ?? (m.leader ? 'leader' : m.id);
      if (!this.seenMobs.has(key)) {
        this.seenMobs.add(key);
        const d = MOBS[m.id];
        this.log(m.boss ? `${m.name}! ${BOSSES[m.boss].note}` : m.leader ? `A pack leader: the biggest of its pack, with a quarter of its health.` : `A new kind of mutated animal: ${d.note} ${d.answer}`, 'warn');
      }
      return a;
    }
    return null;
  }

  /** A building an attacker cannot simply walk over: anything with health (gates included), once built. */
  private blocker(x: number, y: number): Building | undefined {
    const b = this.world.buildingAt(x, y);
    return b && b.built && maxHp(b) > 0 ? b : undefined;
  }

  /** A world unit vector for a sheet facing (0 S .. 7 SE), the inverse of dirOf. */
  private static facing(dir: number): [number, number] {
    const a = Math.PI / 2 + (dir * Math.PI) / 4;
    const sx = Math.cos(a);
    const sy = Math.sin(a);
    const dx = sx / 2 + sy;
    const dy = sy - sx / 2;
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }

  /** Is (x, y) within reach of a finished Watchtower? (A boss out of reach regrows.) */
  private towerCovers(x: number, y: number): boolean {
    for (const b of this.world.buildings.values()) {
      if (b.type !== 'watchtower' || !b.built) continue;
      if (Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y) <= this.towerStats(b).range) return true;
    }
    return false;
  }

  /** How many of a relic you hold, and a multiplier compounded once per copy. */
  relicCount(id: string): number { return this.relics.reduce((n, r) => n + (r === id ? 1 : 0), 0); }
  relicMul(id: string, k: number): number { return Math.pow(k, this.relicCount(id)); }

  /**
   * Damage to a mutant from a blow or a shot that came from (fx, fy): the musk ox's front plate
   * and the sludge crust take their share first. Returns what got through.
   */
  private hurt(a: Animal, dmg: number, fx: number, fy: number): number {
    const m = this.mobOf(a);
    if (m.traits.includes('frontPlate')) {
      const [ux, uy] = Game.facing(a.dir);
      const dx = fx - a.x;
      const dy = fy - a.y;
      const l = Math.hypot(dx, dy) || 1;
      if ((ux * dx + uy * dy) / l >= Math.cos((TRAIT.frontPlate.halfAngle * Math.PI) / 180)) dmg *= TRAIT.frontPlate.frontMul;
    }
    if (m.traits.includes('crust')) dmg *= 1 - m.armour;
    a.hp -= dmg;
    return dmg;
  }

  /** Does this mutant's death pay its bounty? Only the big ones do (HUNT.paid). */
  private paysBounty(m: Mob): boolean {
    return m.boss ? HUNT.paid.bosses : m.leader ? HUNT.paid.leaders : HUNT.paid.sizes.includes(MOBS[m.id].size);
  }

  /**
   * A mutant is dead: a big one's bounty is paid at once, its meat goes to whoever killed it by
   * hand, the kill counts towards your level, and a boss leaves the choice of a relic.
   */
  private slay(i: number, by: Survivor | null, fx: number, fy: number): void {
    const a = this.animals[i];
    const m = this.mobOf(a);
    const bounty = this.paysBounty(m) ? Math.max(1, Math.round(m.bounty * this.relicMul('ledger', 1.05))) : 0;
    if (bounty) this.gain('cash', bounty);
    let gain = bounty ? `+$${bounty}` : '';
    const meat = by && m.meat > 0 ? this.meatFrom(m.meat) : 0;
    if (by && meat > 0) {
      this.bag(by, meat);
      gain = `+${meat} meat${gain ? ` ${gain}` : ''}`;
    }
    this.animals.splice(i, 1);
    this.emit({ kind: 'hunt', x: a.x, y: a.y, hx: fx, hy: fy, gain: gain || undefined, animal: a.kind, dir: a.dir, sprite: m.sprite, scale: m.scale });
    if (m.boss) {
      this.log(`${m.name} is dead!${bounty ? ` The bounty is $${bounty}, and it` : ' It'} leaves a relic: choose one of three.`, 'good');
      this.relicOffer = strike(RELIC_POOL, 3, m.wave, this.seed ^ 0x51ed270b);
    } else if (m.leader) this.log(`${by ? by.name : 'A tower'} brought down the pack leader${bounty ? `: $${bounty} bounty` : ''}.`, 'good');
    else if (bounty) this.log(`${by ? by.name : 'A tower'} brought down a ${m.name.toLowerCase()}: $${bounty} bounty.`, 'good');
    this.onKill();
  }

  /** One tick of an attacking mutant: its own ways first, then the common ones: bite whoever is close, else head for the furnace, breaking what is in the way. */
  private updateRaider(a: Animal): void {
    const m = this.mobOf(a);
    const has = (t: TraitId) => m.traits.includes(t);
    const inZone = this.world.inZone(Math.floor(a.x), Math.floor(a.y));
    if (!inZone) { m.temp = this.weather.ambient; m.armour = has('crust') ? frostArmour(m.temp) : 0; }
    // What the bosses gain each time the five have come round: rage below half health, and regrowth out of the towers' reach.
    const enraged = m.gifts.includes('enrage') && a.hp < m.maxHp * LAP_GIFTS[1].below;
    const rate = enraged ? LAP_GIFTS[1].mul : 1;
    if (m.gifts.includes('regrow') && a.hp < m.maxHp && !this.towerCovers(a.x, a.y)) a.hp = Math.min(m.maxHp, a.hp + m.maxHp * LAP_GIFTS[2].perSecond * TICK_DT);
    const f = this.world.furnace();
    const cx = f ? f.x + f.w / 2 : SPAWN_X;
    const cy = f ? f.y + f.h / 2 : SPAWN_Y;
    if (m.under) { this.updateWorm(a, m, cx, cy); return; }
    if (has('howl') && this.raid.active) {
      m.t += TICK_DT;
      if (m.t >= TRAIT.howl.every) {
        m.t = 0;
        const n = mobAt('wolf', m.wave);
        for (let i = 0; i < TRAIT.howl.wolves; i++) this.spawnMob(this.mobFrom({ mob: 'wolf', count: 1, hp: n.hp, bite: n.bite, wallBite: n.wallBite, bounty: n.bounty }), this.wave?.from ?? this.raidFrom);
        this.emit({ kind: 'howl', x: a.x, y: a.y, hx: a.x, hy: a.y });
      }
    }
    if (has('flying')) { this.updateFlyer(a, m, rate, cx, cy); return; }
    if (has('snuff')) this.snuff(a);
    if (has('lob') && this.lob(a, m)) return;
    // 1. Someone outdoors close by (a fume has no bite; a fox smells further).
    let prey: Survivor | undefined;
    let best = has('slip') ? RAID.scent * 2 : RAID.scent;
    if (m.bite > 0) {
      for (const s of this.survivors) {
        if (!s.alive || s.inside) continue;
        const d = Math.hypot(s.x - a.x, s.y - a.y);
        if (d < best) { best = d; prey = s; }
      }
    }
    if (prey && best <= 0.85) {
      a.state = 'attack';
      a.target = prey.id;
      a.dir = dirOf(prey.x - a.x, prey.y - a.y);
      a.attackT += TICK_DT * rate;
      if (a.attackT >= m.biteEvery) {
        a.attackT = 0;
        this.bite(a, m, prey);
      }
      return;
    }
    // 2. Where next: towards that survivor, straight at the furnace (the Matriarch), or along the path to it.
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    let gx: number;
    let gy: number;
    let wall: Building | undefined;
    if (prey) {
      gx = prey.x;
      gy = prey.y;
    } else if (has('stampede')) {
      gx = cx;
      gy = cy;
      if (f && f.built && Math.hypot(cx - a.x, cy - a.y) < f.w / 2 + 0.9) { this.gnaw(a, m, f); return; }
    } else {
      // A fox never bites timber: it finds a gate, or waits at the wall. Everything else goes straight through.
      const slip = has('slip');
      if (slip && !this.slipField && f) {
        this.ruinTiles.clear();
        const goals = footprintGoals(this.slipGrid, f.x, f.y, f.w, f.h);
        this.slipField = integrationField(this.slipGrid, goals, { x0: Math.floor(cx) - 44, y0: Math.floor(cy) - 44, w: 88, h: 88 });
      }
      const field = slip ? this.slipField : this.pathToFurnace;
      const grid = slip ? this.slipGrid : this.terrainGrid;
      const n = field ? nextTile(grid, field, tx, ty) : null;
      if (!n) {
        if (slip) { this.steal(a, m); return; }
        // Next to the furnace (or nowhere to go): tear at whatever is adjacent, the furnace first.
        if (f && f.built) this.gnaw(a, m, f);
        else a.state = 'idle';
        return;
      }
      gx = n[0] + 0.5;
      gy = n[1] + 0.5;
      // Squeezing diagonally between two wall pieces is not allowed either.
      if (n[0] !== tx && n[1] !== ty) wall = this.blocker(n[0], ty) ?? this.blocker(tx, n[1]);
      wall ??= this.blocker(n[0], n[1]);
      if (slip && wall && (wall.type === 'gate' || wall.type === 'gatev')) wall = undefined;
    }
    if (!wall) {
      const dx = gx - a.x;
      const dy = gy - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      // The boar: a straight run-up and it charges.
      const charging = has('charge') && m.run >= TRAIT.charge.runUp;
      const speed = (charging ? TRAIT.charge.speed : m.speed) * rate;
      const mv = Math.min(dist, speed * TICK_DT);
      let nx = a.x + (dx / dist) * mv;
      let ny = a.y + (dy / dist) * mv;
      wall = this.blocker(Math.floor(nx), Math.floor(ny));
      if (has('slip') && wall && (wall.type === 'gate' || wall.type === 'gatev')) wall = undefined;
      // A fume cannot enter warm ground: where it stands reads above freezing, it backs off and waits.
      if (!wall && has('coldBound') && inZone && m.temp > TRAIT.coldBound.celsius) {
        a.x -= (dx / dist) * mv * 2;
        a.y -= (dy / dist) * mv * 2;
        a.state = 'idle';
        return;
      }
      if (!wall && this.terrainGrid.passable(Math.floor(nx), Math.floor(ny))) {
        // Kept off the ruins' walls too (their paths already go round them; this is for a chase straight at someone).
        if (this.campaign) {
          const [px, py] = this.solidPush(nx, ny, this.animalRadius(a), false);
          if (this.terrainGrid.passable(Math.floor(px), Math.floor(py))) { nx = px; ny = py; }
        }
        const dir = dirOf(dx, dy);
        m.run = dir === a.dir ? m.run + mv : 0;
        const before = Math.floor((a.x + a.y) * 3);
        a.x = nx;
        a.y = ny;
        const after = Math.floor((a.x + a.y) * 3);
        if (before !== after) this.leaveTracks(a.x, a.y, dx / dist, dy / dist, after & 3, true);
        a.dir = dir;
        a.state = 'walk';
        a.attackT = 0;
        return;
      }
    }
    if (wall) this.gnaw(a, m, wall);
    else a.state = 'idle';
  }

  /** A bite on a person: your levels toughen you (the travellers stay as soft as ever); the bear's club knocks you back, a twinjaw bites twice. */
  private bite(a: Animal, m: Mob, prey: Survivor): void {
    const bites = m.traits.includes('twoHeads') ? TRAIT.twoHeads.bites : 1;
    for (let i = 0; i < bites; i++) {
      prey.health -= m.bite * (prey.id === this.controlledId ? this.biteMul : 1);
      this.emit({ kind: 'bite', x: prey.x, y: prey.y, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir, scale: m.scale });
    }
    if (m.traits.includes('club') && prey.alive) {
      const dx = prey.x - a.x;
      const dy = prey.y - a.y;
      const l = Math.hypot(dx, dy) || 1;
      const nx = prey.x + (dx / l) * TRAIT.club.knockback;
      const ny = prey.y + (dy / l) * TRAIT.club.knockback;
      if (this.world.passable(Math.floor(nx), Math.floor(ny))) { prey.x = nx; prey.y = ny; }
    }
    if (!a.bitten) {
      a.bitten = true;
      this.log(`A mutated animal is attacking ${prey.name}! ${prey.id === this.controlledId ? 'Fight back (press E) or run to the fire.' : 'Build a watchtower.'}`, 'bad');
    }
    if (prey.health <= 0) this.kill(prey, m.boss ? m.name : `a ${m.name.toLowerCase()}`);
  }

  /** The bone-wing raven: over the walls, straight at the nearest person outdoors; with nobody out, it circles the furnace. */
  private updateFlyer(a: Animal, m: Mob, rate: number, cx: number, cy: number): void {
    let prey: Survivor | undefined;
    let best = Infinity;
    for (const s of this.survivors) {
      if (!s.alive || s.inside) continue;
      const d = Math.hypot(s.x - a.x, s.y - a.y);
      if (d < best) { best = d; prey = s; }
    }
    if (prey && best <= 0.85) {
      a.state = 'attack';
      a.target = prey.id;
      a.dir = dirOf(prey.x - a.x, prey.y - a.y);
      a.attackT += TICK_DT * rate;
      if (a.attackT >= m.biteEvery) { a.attackT = 0; this.bite(a, m, prey); }
      return;
    }
    let gx = cx;
    let gy = cy;
    if (prey) { gx = prey.x; gy = prey.y; }
    else {
      // Circling: a point on a ring round the furnace that moves with time.
      const ang = this.secs * 0.6 + a.id;
      gx = cx + Math.cos(ang) * 4;
      gy = cy + Math.sin(ang) * 4;
    }
    const dx = gx - a.x;
    const dy = gy - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const mv = Math.min(dist, m.speed * rate * TICK_DT);
    a.x += (dx / dist) * mv;
    a.y += (dy / dist) * mv;
    a.dir = dirOf(dx, dy);
    a.state = 'walk';
    a.attackT = 0;
  }

  /** The sludge worm under the ice: unseen and untouchable until, close to the furnace, the ice cracks and three seconds later it is up. */
  private updateWorm(a: Animal, m: Mob, cx: number, cy: number): void {
    if (m.t > 0) {
      m.t -= TICK_DT;
      a.state = 'idle';
      if (m.t <= 0) { m.under = false; this.emit({ kind: 'surface', x: a.x, y: a.y, hx: a.x, hy: a.y, sprite: m.sprite, scale: m.scale }); }
      return;
    }
    const near = Math.hypot(cx - a.x, cy - a.y) <= TRAIT.lob.range * 0.5;
    const tx = Math.floor(a.x);
    const ty = Math.floor(a.y);
    const n = nextTile(this.terrainGrid, this.pathToFurnace, tx, ty);
    if (near || !n) {
      // Up through the ice here: never inside a building, so a step back if the tile is taken.
      if (this.world.buildingAt(tx, ty)) { a.x -= 0.5; a.y -= 0.5; }
      m.t = TRAIT.burrow.warn;
      this.emit({ kind: 'crack', x: a.x, y: a.y, hx: a.x, hy: a.y });
      return;
    }
    const dx = n[0] + 0.5 - a.x;
    const dy = n[1] + 0.5 - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const mv = Math.min(dist, m.speed * TICK_DT);
    a.x += (dx / dist) * mv;
    a.y += (dy / dist) * mv;
    a.dir = dirOf(dx, dy);
    a.state = 'walk';
  }

  /** The fume: any fire it touches is out for a while (never the furnace). */
  private snuff(a: Animal): void {
    for (const b of this.world.buildings.values()) {
      if (!b.built || !(b.type === 'campfire' || b.type === 'heater' || b.type === 'lamp')) continue;
      if (Math.hypot(b.x + b.w / 2 - a.x, b.y + b.h / 2 - a.y) > TRAIT.snuff.reach + 0.5) continue;
      if (!this.snuffed.has(b.id)) { this.emit({ kind: 'damage', x: b.x + 0.5, y: b.y + 0.5, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir }); this.paramsDirty = true; }
      this.snuffed.set(b.id, this.secs + TRAIT.snuff.seconds);
    }
  }

  /** The brute: within throwing range of a building it stops and lobs a leaking drum every few seconds (the Drummer at towers first, and faster). True while it is throwing. */
  private lob(a: Animal, m: Mob): boolean {
    const drummer = m.traits.includes('drumGum');
    const every = drummer ? TRAIT.drumGum.every : TRAIT.lob.every;
    let target: Building | undefined;
    let best: number = TRAIT.lob.range;
    let towerFirst = false;
    for (const b of this.world.buildings.values()) {
      if (!b.built || maxHp(b) <= 0) continue;
      const d = Math.hypot(b.x + b.w / 2 - a.x, b.y + b.h / 2 - a.y);
      const tower = b.type === 'watchtower';
      if (d > best) continue;
      if (drummer && towerFirst && !tower) continue;
      if (drummer && tower && !towerFirst) { towerFirst = true; best = d; target = b; continue; }
      best = d;
      target = b;
    }
    if (!target) return false;
    a.state = 'attack';
    a.dir = dirOf(target.x + target.w / 2 - a.x, target.y + target.h / 2 - a.y);
    a.attackT += TICK_DT;
    if (a.attackT < every) return true;
    a.attackT = 0;
    const bx = Math.min(Math.max(a.x, target.x), target.x + target.w);
    const by = Math.min(Math.max(a.y, target.y), target.y + target.h);
    target.hp -= mobBite(TRAIT.lob.damage, m.wave);
    this.emit({ kind: 'drum', x: bx, y: by, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir });
    this.pools.push({ x: bx, y: by, until: this.secs + TRAIT.lob.poolSeconds });
    this.paramsDirty = true;
    if (drummer && target.type === 'watchtower') this.gummed.set(target.id, this.secs + TRAIT.drumGum.seconds);
    if (target.hp <= 0) this.destroy(target, m.boss ? m.name : `a ${m.name.toLowerCase()}`);
    return true;
  }

  /** The two-tail fox at the end of its path: it takes food, two at a bite, off the furnace first and then from the store. */
  private steal(a: Animal, m: Mob): void {
    a.state = 'attack';
    a.attackT += TICK_DT;
    if (a.attackT < m.biteEvery) return;
    a.attackT = 0;
    if (this.grill > 0) { this.grill--; this.emit({ kind: 'damage', x: a.x, y: a.y, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir, gain: '−1 cooked meat' }); }
    else if (this.resources.food >= 1) {
      const took = Math.min(TRAIT.slip.steal, Math.floor(this.resources.food));
      this.resources.food -= took;
      this.emit({ kind: 'damage', x: a.x, y: a.y, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir, gain: `−${took} cooked meat` });
    }
    if (!a.bitten) { a.bitten = true; this.log('A two-tail fox is inside the camp, at the food. Dogs would see it off; so will your axe.', 'bad'); }
  }

  /** An attacker biting a building; walls and everything else come down when their health is gone. */
  private gnaw(a: Animal, m: Mob, b: Building): void {
    const cx = Math.min(Math.max(a.x, b.x), b.x + b.w);
    const cy = Math.min(Math.max(a.y, b.y), b.y + b.h);
    a.state = 'attack';
    if (Math.hypot(cx - a.x, cy - a.y) > 0.01) a.dir = dirOf(cx - a.x, cy - a.y);
    if (m.wallBite <= 0) { a.attackT = 0; return; }
    a.attackT += TICK_DT;
    if (a.attackT < m.biteEvery) return;
    a.attackT = 0;
    // The furnace is a stone hearth: it takes a mutant's base bite, not its wave-grown one, so a pack that
    // reaches it has to stand there and chew while the towers work (walls and gates take the grown bite).
    let dmg = b.type === 'furnace' ? MOBS[m.id].wallBite * (m.boss ? 2 : m.leader ? 1.5 : 1) : m.wallBite;
    const timber = (b.type === 'wall' || b.type === 'gate' || b.type === 'gatev') && b.level < RULES.stoneFromLevel;
    // A mammoth, and Old White, walk through timber; stone holds them. A charging boar hits three times as hard, once.
    if (timber && (m.traits.includes('trample') || m.traits.includes('ignoreTimber'))) dmg *= TRAIT.trample.timberMul;
    if (m.traits.includes('charge') && m.run >= TRAIT.charge.runUp) { dmg *= TRAIT.charge.wallMul; m.run = 0; }
    b.hp -= dmg;
    // A crusted bear gums up the tower it bites.
    if (m.traits.includes('gum') && b.type === 'watchtower') this.gummed.set(b.id, this.secs + TRAIT.gum.seconds);
    this.emit({ kind: 'damage', x: cx, y: cy, hx: a.x, hy: a.y, animal: a.kind, dir: a.dir, scale: m.scale });
    if (b.hp <= 0) this.destroy(b, m.boss ? m.name : `a ${m.name.toLowerCase()}`);
  }

  /** A building brought down by the animals: no refund, and losing the furnace loses the game. */
  private destroy(b: Building, by?: string): void {
    // The camp's last store of a kind stays standing (lastStore; stores have no health today, so this is a guard).
    if (this.lastStore(b)) { b.hp = 1; return; }
    const name = BUILDINGS[b.type].name;
    for (const s of this.survivors) {
      if (s.inside === b.id) this.leaveBuilding(s);
      if (s.jobId === b.id) s.jobId = 0;
      if (s.homeId === b.id) s.homeId = 0;
    }
    this.world.remove(b.id);
    this.gummed.delete(b.id);
    this.snuffed.delete(b.id);
    this.slipField = null; // a gap in the wall is a way in for a fox
    this.assignHomes();
    this.paramsDirty = true;
    this.emit({ kind: 'collapse', x: b.x + b.w / 2, y: b.y + b.h / 2, hx: b.x, hy: b.y, gain: name });
    this.log(b.type === 'wall' || b.type === 'gate' || b.type === 'gatev' ? `The mutants broke through a ${name.toLowerCase()}!` : `The ${name.toLowerCase()} was destroyed!`, 'bad');
    if (b.type === 'furnace' && this.status === 'playing') {
      this.status = 'lost';
      this.lostReason = by ? `The furnace was destroyed by ${by}.` : 'The furnace was destroyed.';
      this.log('The furnace has fallen. Without it the camp cannot survive.', 'bad');
    }
  }

  /** A Watchtower's shot, time between shots and reach at its level, with a guard on duty and the relics you hold (defences.ts). */
  towerStats(b: Building): { shot: number; every: number; range: number } {
    const guard = b.workers.length ? RULES.guard : 1;
    return {
      shot: shotAt('watchtower', b.level) * this.relicMul('whetstone', 1.1),
      every: (DEFENCES.watchtower.every ?? 1.2) / guard,
      range: rangeAt('watchtower', b.level) + this.relicCount('spyglass'),
    };
  }

  /** Can this attacker be shot or struck right now? (A worm under the ice cannot.) */
  private targetable(a: Animal): boolean {
    return a.kind !== 'hare' && !a.mob?.under;
  }

  /** The nearest attacker to (x, y) within `range`, by index, or -1. */
  private nearestMob(x: number, y: number, range: number): number {
    let best = range;
    let target = -1;
    for (let i = 0; i < this.animals.length; i++) {
      const a = this.animals[i];
      if (!this.targetable(a)) continue;
      const d = Math.hypot(a.x - x, a.y - y);
      if (d < best) { best = d; target = i; }
    }
    return target;
  }

  /**
   * The defences that work by themselves: Watchtowers shoot the nearest mutant in range (on the
   * ground or in the air; not while gummed up with sludge), and a lit Fire Barrel burns everything
   * that comes close to it.
   */
  private updateDefences(): void {
    const now = this.secs;
    for (const b of this.world.buildings.values()) {
      if (!b.built) continue;
      if (b.type === 'heater') {
        if (!b.on || !this.coalAvailable || this.snuffed.has(b.id)) continue;
        const hx = b.x + 0.5;
        const hy = b.y + 0.5;
        for (let i = this.animals.length - 1; i >= 0; i--) {
          const a = this.animals[i];
          if (!this.targetable(a) || Math.hypot(a.x - hx, a.y - hy) > RAID.brazier.range) continue;
          this.hurt(a, RAID.brazier.dps * TICK_DT, hx, hy);
          if (a.hp <= 0) this.slay(i, null, hx, hy);
        }
        continue;
      }
      if (b.type !== 'watchtower') continue;
      if (b.cooldown > 0) { b.cooldown -= TICK_DT; continue; }
      if ((this.gummed.get(b.id) ?? 0) > now) continue;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const st = this.towerStats(b);
      const target = this.nearestMob(cx, cy, st.range);
      if (target < 0) continue;
      const a = this.animals[target];
      b.cooldown = st.every;
      this.hurt(a, st.shot, cx, cy);
      this.emit({ kind: 'arrow', x: a.x, y: a.y, hx: cx, hy: cy, animal: a.kind, dir: a.dir });
      if (a.hp <= 0) this.slay(target, null, cx, cy);
    }
  }

  /**
   * The crossbow on your back shoots the nearest mutant in reach by itself, like a small tower
   * that walks with you (and the one thing in your hands that reaches a raven). Not while you are
   * swinging the axe at one (your hands are full), nor when you are frostbitten or indoors. The
   * kill is yours: meat on your back, and the bounty.
   */
  private updateCrossbow(): void {
    const bow = this.weapon('bow');
    const s = this.hero;
    if (!bow || !s || !s.alive) return;
    if (this.boltIn > 0) { this.boltIn -= TICK_DT; return; }
    if (s.sick || s.inside || (s.state === 'working' && this.heroTarget?.kind === 'fight')) return;
    const target = this.nearestMob(s.x, s.y, bow.range);
    if (target < 0) return;
    const a = this.animals[target];
    this.boltIn = bow.every;
    this.hurt(a, bow.bolt, s.x, s.y);
    this.emit({ kind: 'bolt', x: a.x, y: a.y, hx: s.x, hy: s.y, animal: a.kind, dir: a.dir });
    if (a.hp <= 0) this.slay(target, s, s.x, s.y);
  }

  /**
   * The cold the mutants bring: the sludge crust and the drum pools chill the heat field, and a fume
   * puts fires out. While any of that is about, the solver's parameters are rebuilt now and then.
   */
  private updateChill(): void {
    const now = this.secs;
    const had = this.pools.length + this.snuffed.size + this.gummed.size;
    this.pools = this.pools.filter((p) => p.until > now);
    for (const [id, until] of this.snuffed) if (until <= now) this.snuffed.delete(id);
    for (const [id, until] of this.gummed) if (until <= now) this.gummed.delete(id);
    if (had !== this.pools.length + this.snuffed.size + this.gummed.size) this.paramsDirty = true;
    const chilled = this.pools.length > 0 || this.animals.some((a) => !!a.mob && a.mob.traits.includes('crust') && !a.mob.under);
    if ((chilled || this.wasChilled) && this.tick % 10 === 0) this.paramsDirty = true;
    this.wasChilled = chilled;
  }

  /** Extra heat sources for the solver: the chill of crusted mutants and drum pools (capped per cell), and the fires a fume has put out. */
  heatExtras(): HeatExtras {
    const w = this.world;
    const sources = new Map<number, number>();
    const chill = (x: number, y: number, s: number) => {
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      if (!w.inZone(tx, ty)) return;
      const i = (ty - w.zoneY0) * w.w + (tx - w.zoneX0);
      sources.set(i, Math.max(TRAIT.crust.cellFloor, (sources.get(i) ?? 0) + s));
    };
    for (const a of this.animals) if (a.mob && a.mob.traits.includes('crust') && !a.mob.under) chill(a.x, a.y, TRAIT.crust.source);
    for (const p of this.pools) chill(p.x, p.y, TRAIT.crust.source * TRAIT.lob.pool);
    return { sources, snuffed: new Set(this.snuffed.keys()) };
  }

  /** The campaign goes on after the seventh dawn: the waves keep coming, for as long as the furnace stands. */
  keepPlaying(): void {
    if (this.status !== 'won' || !this.campaign) return;
    this.recorder.record(this.tick, { t: 'continue' });
    this.apply({ t: 'continue' });
  }

  // ---- heat probes -------------------------------------------------------------------------

  /** Points (cell coords at q cells/tile) whose temperature the game needs, and who they belong to. */
  probeRequest(q: number): { points: Float32Array; targets: ProbeTarget[] } {
    const targets: ProbeTarget[] = [];
    const pts: number[] = [];
    const w = this.world;
    for (const s of this.survivors) {
      if (!s.alive) continue;
      const b = s.inside ? w.buildings.get(s.inside) : undefined;
      const x = b ? b.x + b.w / 2 : s.x;
      const y = b ? b.y + b.h / 2 : s.y;
      // Out in the wilderness (outside the simulated zone) it is simply the outside air.
      if (!w.inZone(Math.floor(x), Math.floor(y))) continue;
      pts.push((x - w.zoneX0) * q, (y - w.zoneY0) * q);
      targets.push({ kind: 's', id: s.id });
    }
    for (const b of w.buildings.values()) {
      if (b.type === 'wall' || b.type === 'lamp') continue;
      pts.push((b.x + b.w / 2 - w.zoneX0) * q, (b.y + b.h / 2 - w.zoneY0) * q);
      targets.push({ kind: 'b', id: b.id });
    }
    // Mutants that answer to the cold (the sludge crust, the fume): where they stand.
    for (const a of this.animals) {
      const m = a.mob;
      if (!m || m.under || !(m.traits.includes('crust') || m.traits.includes('coldBound'))) continue;
      if (!w.inZone(Math.floor(a.x), Math.floor(a.y)) || targets.length >= 500) continue;
      pts.push((a.x - w.zoneX0) * q, (a.y - w.zoneY0) * q);
      targets.push({ kind: 'a', id: a.id });
    }
    return { points: new Float32Array(pts), targets };
  }

  applyProbes(targets: ProbeTarget[], values: Float32Array): void {
    const byId = new Map(this.survivors.map((s) => [s.id, s]));
    const mobs = new Map(this.animals.map((a) => [a.id, a]));
    for (let i = 0; i < targets.length && i < values.length; i++) {
      const t = targets[i];
      if (t.kind === 's') { const s = byId.get(t.id); if (s) s.temp = values[i]; }
      else if (t.kind === 'a') {
        const m = mobs.get(t.id)?.mob;
        if (m) { m.temp = values[i]; m.armour = m.traits.includes('crust') ? frostArmour(values[i]) : 0; }
      }
      else { const b = this.world.buildings.get(t.id); if (b) b.temp = values[i]; }
    }
  }
}

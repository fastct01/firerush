/**
 * Firerush endless-mode balance: every scaling rule of the mob-rush game as pure functions.
 *
 * Drop into src/game/balance.ts. Nothing here reads game state, so it is trivially testable
 * (see the simulation in tests/balance.test.ts) and replays stay deterministic. The mutants
 * themselves are in mobs.ts, what each wave is made of in waves.ts, the buildings in defences.ts.
 *
 * One law drives every upgrade in the game:
 *     effect(L) = base * G^(L-1)        cost(L -> L+1) = base * R^(L-1)
 * so power bought with cumulative spend s grows as s^K, K = ln G / ln R (about 0.61).
 * A mob's health grows with its level multiplier m(w); its bounty grows with m(w)^(1/K), which is
 * exactly what it takes for a player who spends everything to keep pace with it. Two things are
 * deliberately NOT paid for: the growing head-count of the early waves, and the era hardening
 * (1 + era)^(1 - K). Both are answered by breadth (more towers, more sectors), because n towers
 * sharing a budget are n^(1 - K) times as strong as one. So a camp that keeps expanding holds a
 * level pressure for ever, and a camp that stops expanding is slowly overrun.
 */

export const BAL = {
  /** Effect multiplier per upgrade level, and cost multiplier per level. */
  G: 1.10,
  R: 1.17,

  /** Mob level multiplier m(w) = w^B * GAMMA^(w-1): applied to every mob's health and bite. */
  B: 0.35,
  GAMMA: 1.035,
  /** Mobs in wave w: min(N_MAX, round(N0 * w^N_POW)). N_MAX is the performance budget. */
  N0: 3,
  N_POW: 1.05,
  N_MAX: 300,
  /** Mean base health of a pack: the wave director spends MEAN_BASE points per mob (see waves.ts). */
  MEAN_BASE: 5,
  /** A pack-leader wave (every 5th) and a boss wave (every 10th) add one big mob with this share of the pack's total health. */
  LEADER: 0.25,
  BOSS: 0.6,

  /** Seconds a wave should take to kill when defence and threat are evenly matched. */
  TAU: 30,
  /**
   * Dollars a level-1 mob pays per point of base health. The one knob that sets how hard the whole game is.
   * With the waves unseen, little of the defence can move to where an attack lands, and 1.2 pays for
   * that: the bot in tests/balance.test.ts then meets boss waves at about 0.86 of what it can kill.
   * 0.85 puts them near 1.07, a hard mode; 1.7 near 0.68, an easy one. The curve stays flat at any setting.
   */
  BOUNTY: 1.2,

  /** Sectors: dollars for the second one, and the multiplier for each one after. */
  SECTOR0: 600,
  SECTOR_Q: 1.75,
  /** Defence buildings a sector can hold. */
  SLOTS_PER_SECTOR: 6,

  /** Hero: kills to leave level L are HERO_KILLS * L^2; each level adds HERO_STEP to all hero damage. */
  HERO_KILLS: 4,
  HERO_STEP: 0.03,

  /** The cold: ambient falls from T0 towards T_FLOOR, closing COLD_RATE of the gap every era. */
  T0: -10,
  T_FLOOR: -40,
  COLD_RATE: 0.12,
  /** The sludge crust: share of damage a crusted mutant ignores per degree below zero where it stands, and the most it can ignore. */
  FROST_PER_DEG: 0.025,
  FROST_MAX: 0.5,
} as const;

/** Power bought per unit of spend: the one exponent the whole economy turns on. */
export const K = Math.log(BAL.G) / Math.log(BAL.R);

// ---- upgrades (towers, walls, hero weapons, furnace plating: all the same law) ----------------

/** What a building or weapon does at level L (L = 1 is as built). */
export const effect = (base: number, level: number): number => base * Math.pow(BAL.G, level - 1);
/** Dollars to go from level L to L + 1. */
export const upgradeCost = (base: number, level: number): number => Math.ceil(base * Math.pow(BAL.R, level - 1));
/** Dollars spent to bring one thing from level 1 to level L. */
export const spentTo = (base: number, level: number): number => base * (Math.pow(BAL.R, level - 1) - 1) / (BAL.R - 1);
/** The look of a building: a new material every 5 levels (0 timber, 1 stone, 2 iron, 3 frost-steel, then star trims). */
export const tierOf = (level: number): number => Math.floor((level - 1) / 5);

// ---- waves -------------------------------------------------------------------------------------

export type WaveKind = 'pack' | 'leader' | 'boss';
export const waveKind = (w: number): WaveKind => (w % 10 === 0 ? 'boss' : w % 5 === 0 ? 'leader' : 'pack');
/** The era a wave belongs to: ten waves, ending in a boss. Era 0 is waves 1 to 10. */
export const eraOf = (w: number): number => Math.floor((w - 1) / 10);
/** Health and bite multiplier of every mob in wave w. */
export const mobLevel = (w: number): number => Math.pow(w, BAL.B) * Math.pow(BAL.GAMMA, w - 1);
/** How many mobs wave w sends. */
export const mobCount = (w: number): number => Math.min(BAL.N_MAX, Math.round(BAL.N0 * Math.pow(w, BAL.N_POW)));
/** Unpaid toughness of era e: cancelled by breadth if you hold about one sector per era. */
export const hardening = (era: number): number => Math.pow(1 + era, 1 - K);
/** Health (and bite) of a mob with this base health in wave w. */
export const mobHp = (base: number, w: number): number => base * mobLevel(w) * hardening(eraOf(w));
/** Dollars a mob with this base health pays when it dies in wave w. */
export const bounty = (base: number, w: number): number => BAL.BOUNTY * base * Math.pow(mobLevel(w), 1 / K);
/** The big one's share: a leader or boss has this fraction of the rest of the pack's total health (and pays like it). */
export const bigShare = (w: number): number => ({ pack: 0, leader: BAL.LEADER, boss: BAL.BOSS })[waveKind(w)];

/** Total health of wave w for a pack whose mobs average `meanHp` base health. */
export const threat = (w: number, meanHp: number): number => mobCount(w) * mobHp(meanHp, w) * (1 + bigShare(w));
/** Dollars wave w pays in all. */
export const purse = (w: number, meanHp: number): number => mobCount(w) * bounty(meanHp, w) * (1 + bigShare(w));
/** Defence (damage per second on target) at which wave w dies in TAU seconds. */
export const dpsNeeded = (w: number, meanHp: number): number => threat(w, meanHp) / BAL.TAU;
/** Bite of a mob in wave w: bites grow exactly as health does. */
export const mobBite = mobHp;

// ---- sectors -----------------------------------------------------------------------------------

/** Dollars to claim the next sector when you hold s of them. */
export const sectorCost = (s: number): number => Math.ceil(BAL.SECTOR0 * Math.pow(BAL.SECTOR_Q, s - 1));
/** Sectors with an open edge when s sectors are packed as tightly as they can be. */
export const frontier = (s: number): number => (s <= 4 ? s : Math.min(s, Math.round(4 * Math.sqrt(s) - 4)));
/** Sectors a wave strikes: half the frontier, rounded up. Nothing tells the player which. */
export const fronts = (s: number): number => Math.ceil(frontier(s) / 2);

// ---- hero --------------------------------------------------------------------------------------

export const heroKillsForLevel = (level: number): number => BAL.HERO_KILLS * level * level;
export const heroDamageMul = (level: number): number => 1 + BAL.HERO_STEP * (level - 1);

// ---- cold --------------------------------------------------------------------------------------

/** Outside temperature at midday in a given era: it never falls below T_FLOOR, so the heat model stays physical. */
export const ambient = (era: number): number => BAL.T_FLOOR + (BAL.T0 - BAL.T_FLOOR) * Math.pow(1 - BAL.COLD_RATE, era);
/** Share of damage a crusted mutant ignores where the heat field reads `celsius`. Warm ground strips it. */
export const frostArmour = (celsius: number): number => Math.max(0, Math.min(BAL.FROST_MAX, -celsius * BAL.FROST_PER_DEG));

/** 1234 -> "1.23K", 5.6e9 -> "5.60B", then aa, ab, ... for the very long game. */
export function short(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const units = ['K', 'M', 'B', 'T'];
  const e = Math.floor(Math.log10(n) / 3);
  const v = n / Math.pow(10, e * 3);
  const u = e - 1 < units.length ? units[e - 1] : String.fromCharCode(97 + Math.floor((e - 5) / 26)) + String.fromCharCode(97 + ((e - 5) % 26));
  return v.toPrecision(3) + u;
}

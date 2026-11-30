/**
 * The wave director: what each wave is made of, how it arrives, and what a dead boss leaves.
 *
 * The player never sees any of it. There is no wave number, no countdown and no head-count on the
 * HUD: a wave is felt as a glow on the horizon, then howling, then mutants at the wall.
 *
 * Every wave has a budget of BAL.MEAN_BASE (5) points of base health per mob of mobCount(w), and the
 * director spends it on whatever is unlocked: a mammoth costs 60 points, so it stands in for twelve
 * average mobs. The split between light and heavy mobs is solved so that the pack still has
 * mobCount(w) bodies. That keeps the wave's total health at threat(w, 5) and its purse at
 * purse(w, 5), which is what the economy in balance.ts (and its test) assumes.
 *
 * Everything is a pure function of (wave, seed): replays and the benchmark stay deterministic.
 */
import { Rng } from '../engine/rng';
import { BAL, bigShare, bounty, eraOf, fronts, mobBite, mobCount, mobHp, waveKind, type WaveKind } from './balance';
import { BOSSES, LAP_GIFTS, LEADER_SCALE, MOBS, bossOf, unlocked, type BossId, type MobId } from './mobs';

export const DIRECTOR = {
  /** Seconds of quiet after a wave is beaten (HUNT.gap today). The clock stops while a relic is being chosen. */
  lull: 45,
  /** A wave is over this long after its last mob appeared, whatever is still alive: a lost straggler never stalls the game. */
  timeout: 120,
  /** The only warnings, in seconds before the first mob appears: the horizon glows green on the struck side, then the howling starts. */
  glow: 12,
  howl: 6,
  /** Tiles from a struck sector's fire at which its mobs appear (RAID.spawnRadius today). */
  spawnRadius: 24,
  /** Mobs of one group appear this many seconds apart. */
  stagger: 0.15,
  /** The groups of a wave are spread over `spread` seconds plus `perMob` for each body, at most `spreadMax`. */
  spread: 6,
  perMob: 0.06,
  spreadMax: 20,
  /** A themed wave multiplies the weights of its own mobs by this. */
  themeBoost: 4,
  /** Chance that a wave has no theme. */
  mixed: 0.35,
} as const;

/** What a wave leans towards. Only themes with something unlocked are drawn. */
export const THEMES: readonly { id: string; mobs: readonly MobId[] }[] = [
  { id: 'pack', mobs: ['wolf', 'twinjaw', 'fox'] },
  { id: 'herd', mobs: ['boar', 'muskox', 'mammoth'] },
  { id: 'claws', mobs: ['bear', 'crustbear', 'brute'] },
  { id: 'flock', mobs: ['raven', 'fox'] },
  { id: 'spill', mobs: ['twinjaw', 'crustbear', 'fume', 'worm'] },
];

export interface WaveGroup {
  mob: MobId;
  count: number;
  /** Each body's numbers in this wave. */
  hp: number;
  bite: number;
  wallBite: number;
  bounty: number;
}

/** A pack leader or a boss: one big body on top of the pack. */
export interface WaveBig {
  kind: 'leader' | 'boss';
  boss?: BossId;
  /** The mob it moves, bites and is hit like. */
  mob: MobId;
  name: string;
  sprite: string;
  scale: number;
  hp: number;
  bite: number;
  wallBite: number;
  bounty: number;
  traits: readonly string[];
  /** Ids of the LAP_GIFTS it carries. */
  gifts: readonly string[];
}

export interface WavePlan {
  wave: number;
  kind: WaveKind;
  era: number;
  theme: string;
  groups: WaveGroup[];
  bigs: WaveBig[];
  /** Bodies in all, the big ones included. */
  bodies: number;
  /** Total health and total bounty of the wave. */
  hp: number;
  purse: number;
  /** How many frontier sectors are struck, and over how many seconds the groups arrive. */
  fronts: number;
  spread: number;
}

const rngFor = (seed: number, w: number, salt = 0): Rng => new Rng((seed ^ Math.imul(w + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);

/** Points of base health the director may spend on wave w. */
export const budget = (w: number): number => BAL.MEAN_BASE * mobCount(w);

/**
 * How many of each mob wave w sends. Light mobs (base health under MEAN_BASE) and heavy ones are
 * weighted separately, then the share of the budget given to each side is solved so that the mean
 * base health of a body is MEAN_BASE: the pack has mobCount(w) bodies whatever it is made of.
 */
export function mix(w: number, seed: number): { theme: string; counts: Partial<Record<MobId, number>> } {
  const rng = rngFor(seed, w);
  const pool = unlocked(w);
  const themes = THEMES.filter((t) => t.mobs.some((m) => pool.includes(m)));
  const theme = rng.next() < DIRECTOR.mixed || !themes.length ? null : rng.pick(themes);
  const weight = (id: MobId): number => MOBS[id].weight * (theme?.mobs.includes(id) ? DIRECTOR.themeBoost : 1) * rng.range(0.6, 1.4);
  const light = pool.filter((id) => MOBS[id].hp < BAL.MEAN_BASE).map((id) => ({ id, w: weight(id) }));
  const heavy = pool.filter((id) => MOBS[id].hp >= BAL.MEAN_BASE).map((id) => ({ id, w: weight(id) }));
  const norm = (g: { id: MobId; w: number }[]) => { const s = g.reduce((a, b) => a + b.w, 0); return g.map((e) => ({ id: e.id, p: e.w / s })); };
  const L = norm(light), H = norm(heavy);
  // bodies per point on each side; x is the share of the budget that goes to the light side
  const perPoint = (g: { id: MobId; p: number }[]) => g.reduce((a, e) => a + e.p / MOBS[e.id].hp, 0);
  const bl = perPoint(L), bh = perPoint(H);
  const x = Math.min(1, Math.max(0, (1 / BAL.MEAN_BASE - bh) / (bl - bh)));
  const points = budget(w);
  const counts: Partial<Record<MobId, number>> = {};
  let spent = 0;
  for (const [g, share] of [[L, x], [H, 1 - x]] as const) {
    for (const e of g) {
      const n = Math.round((points * share * e.p) / MOBS[e.id].hp);
      if (n > 0) { counts[e.id] = n; spent += n * MOBS[e.id].hp; }
    }
  }
  // Settle the rounding with the two mobs every wave has, a light one and a heavy one, so that both
  // the points spent and the number of bodies land where they should.
  const count = () => Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const dP = points - spent, dB = mobCount(w) - count();
  const hl = MOBS.wolf.hp, hh = MOBS.bear.hp;
  const bears = Math.max(-(counts.bear ?? 0), Math.round((dP - hl * dB) / (hh - hl)));
  const wolves = Math.max(-(counts.wolf ?? 0), Math.round((dP - hh * bears) / hl));
  counts.bear = (counts.bear ?? 0) + bears;
  counts.wolf = (counts.wolf ?? 0) + wolves;
  for (const id of ['wolf', 'bear'] as const) if (!counts[id]) delete counts[id];
  // never more bodies than the performance budget: the rounding can leave one or two over, and the lightest go
  let bodies = count();
  for (const id of (Object.keys(counts) as MobId[]).sort((p, q) => MOBS[p].hp - MOBS[q].hp)) {
    while (bodies > BAL.N_MAX && (counts[id] ?? 0) > 1) { counts[id]!--; bodies--; }
  }
  return { theme: theme?.id ?? 'mixed', counts };
}

/** Everything about wave w for a camp holding `sectors` sectors. */
export function planWave(w: number, sectors: number, seed: number): WavePlan {
  const kind = waveKind(w);
  const { theme, counts } = mix(w, seed);
  const groups: WaveGroup[] = (Object.keys(counts) as MobId[])
    .sort((a, b) => MOBS[a].from - MOBS[b].from)
    .map((id) => ({ mob: id, count: counts[id]!, hp: mobHp(MOBS[id].hp, w), bite: mobBite(MOBS[id].bite, w), wallBite: mobBite(MOBS[id].wallBite, w), bounty: bounty(MOBS[id].hp, w) }));
  const packHp = groups.reduce((a, g) => a + g.count * g.hp, 0);
  const packPurse = groups.reduce((a, g) => a + g.count * g.bounty, 0);
  const bigs: WaveBig[] = [];
  const leaderOf = (share: number): WaveBig => {
    // the heaviest thing in the pack that walks on the ground
    const walkers = groups.filter((g) => !MOBS[g.mob].traits.includes('flying') && !MOBS[g.mob].traits.includes('burrow') && g.mob !== 'fume');
    const d = MOBS[(walkers.length ? walkers : groups).reduce((a, b) => (MOBS[b.mob].hp > MOBS[a.mob].hp ? b : a)).mob];
    const id = (Object.keys(MOBS) as MobId[]).find((k) => MOBS[k] === d)!;
    return { kind: 'leader', mob: id, name: `${d.name} pack leader`, sprite: d.sprite, scale: LEADER_SCALE, hp: packHp * share, bite: mobBite(d.bite, w) * 1.5, wallBite: mobBite(d.wallBite, w) * 1.5,
      bounty: packPurse * share, traits: d.traits, gifts: [] };
  };
  if (kind === 'leader') bigs.push(leaderOf(BAL.LEADER));
  if (kind === 'boss') {
    const { id, lap } = bossOf(w);
    const b = BOSSES[id], d = MOBS[b.base];
    const gifts = LAP_GIFTS.slice(0, lap).map((g) => g.id);
    // an escort is carved out of the boss's own share, so the wave's total never changes
    const escort = gifts.includes('escort') ? LAP_GIFTS[0].leaders : 0;
    const each = escort ? BAL.BOSS / 6 : 0;
    const share = BAL.BOSS - escort * each;
    bigs.push({ kind: 'boss', boss: id, mob: b.base, name: b.name, sprite: b.sprite, scale: b.scale, hp: packHp * share, bite: mobBite(d.bite, w) * 2, wallBite: mobBite(d.wallBite, w) * 2,
      bounty: packPurse * share, traits: [...d.traits, ...b.traits], gifts });
    for (let i = 0; i < escort; i++) bigs.push(leaderOf(each));
  }
  const bodies = groups.reduce((a, g) => a + g.count, 0) + bigs.length;
  return {
    wave: w, kind, era: eraOf(w), theme, groups, bigs, bodies,
    hp: packHp * (1 + bigShare(w)), purse: packPurse * (1 + bigShare(w)),
    fronts: fronts(sectors),
    spread: Math.min(DIRECTOR.spreadMax, DIRECTOR.spread + DIRECTOR.perMob * bodies),
  };
}

export interface Spawn {
  /** Seconds after the wave begins. */
  t: number;
  /** Failed tries to find it room at the edge of the camp (it waits and tries again; see Game.updateWave). */
  tries?: number;
  /** Index into plan.groups, or -1 - i for plan.bigs[i]. */
  group: number;
  /** Which of the struck sectors it comes at, 0 .. plan.fronts - 1. */
  front: number;
}

/**
 * When and where every body of a wave appears. Groups arrive one after another, each split evenly
 * over the struck fronts; a leader comes with the middle of the pack and a boss comes last.
 */
export function schedule(plan: WavePlan, seed: number): Spawn[] {
  const rng = rngFor(seed, plan.wave, 1);
  const out: Spawn[] = [];
  const n = plan.groups.length;
  plan.groups.forEach((g, gi) => {
    const start = n > 1 ? (plan.spread * 0.8 * gi) / (n - 1) : 0;
    const first = rng.int(0, plan.fronts - 1);
    for (let i = 0; i < g.count; i++) out.push({ t: start + Math.floor(i / plan.fronts) * DIRECTOR.stagger, group: gi, front: (first + i) % plan.fronts });
  });
  plan.bigs.forEach((b, i) => out.push({ t: plan.spread * (b.kind === 'boss' ? 1 : 0.5), group: -1 - i, front: rng.int(0, plan.fronts - 1) }));
  return out.sort((a, b) => a.t - b.t);
}

/** Which frontier sectors a wave strikes: `n` of them, chosen afresh every wave. */
export function strike<T>(frontier: readonly T[], n: number, w: number, seed: number): T[] {
  const rng = rngFor(seed, w, 2);
  const pool = [...frontier];
  for (let i = pool.length - 1; i > 0; i--) { const j = rng.int(0, i); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, Math.min(n, pool.length));
}

/** "2 wolves and a bear", "9 wolves, 2 bears and 3 boars", with the big one first: "The Den Mother, with 8 wolves, ...". */
export function waveDetail(plan: WavePlan): string {
  const part = (n: number, name: string) => {
    const low = name.toLowerCase();
    if (n === 1) return `${/^[aeiou]/.test(low) ? 'an' : 'a'} ${low}`;
    const many = low === 'wolf' ? 'wolves' : low.endsWith('x') ? `${low}es` : `${low}s`;
    return `${n} ${many}`;
  };
  const parts = plan.groups.map((g) => part(g.count, MOBS[g.mob].name));
  const list = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  const bigs = plan.bigs.map((b) => (b.kind === 'boss' ? b.name : `a ${b.name.toLowerCase()}`));
  return bigs.length ? `${bigs.join(' and ')}, with ${list}` : list;
}

/** What the HUD calls a wave before it comes: a boss by name, a leader's pack, or just its size. */
export function waveName(plan: WavePlan): string {
  const boss = plan.bigs.find((b) => b.kind === 'boss');
  if (boss) return boss.name;
  if (plan.kind === 'leader') return `A pack of ${plan.bodies} with a leader`;
  if (plan.bodies <= 3) { const d = waveDetail(plan); return d.charAt(0).toUpperCase() + d.slice(1); }
  return `A pack of ${plan.bodies}`;
}

// ---- what a dead boss leaves --------------------------------------------------------------------

export interface Relic { id: string; name: string; note: string }

/** One of three, after every boss. A relic can be taken again and again: each copy adds its effect once more. */
export const RELICS: readonly Relic[] = [
  { id: 'bellows', name: 'Bellows', note: 'The Firerush burns 5 seconds longer.' },
  { id: 'whetstone', name: 'Whetstone', note: 'Towers in the furnace sector do 10% more damage.' },
  { id: 'sled', name: 'Sled', note: 'Haulers carry twice as much.' },
  { id: 'tallow', name: 'Tallow', note: 'Walls and gates have 15% more health.' },
  { id: 'spyglass', name: 'Spyglass', note: 'Watchtowers reach one tile further.' },
  { id: 'whistle', name: 'Whistle', note: 'Every Kennel keeps one more dog.' },
  { id: 'flint', name: 'Flint', note: 'The Firerush is ready 30 seconds sooner.' },
  { id: 'furs', name: 'Thick furs', note: 'Your people lose warmth 20% slower.' },
  { id: 'ledger', name: 'Bounty ledger', note: 'Every bounty pays 5% more.' },
  { id: 'saltlick', name: 'Salt lick', note: 'Deer and hare come back twice as fast.' },
];

/** The three relics offered after the boss of wave w. */
export function relicChoices(w: number, seed: number): Relic[] {
  return strike(RELICS, 3, w, seed ^ 0x51ed270b);
}

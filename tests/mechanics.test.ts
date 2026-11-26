/**
 * The roster, the wave director and the defence table: checks that they agree with each other and
 * with the economy in balance.ts.
 */
import { describe, expect, it } from 'vitest';
import { BAL, bigShare, mobCount, purse, threat, waveKind } from '../src/game/balance';
import { DEFENCES, FIRERUSH, available, dpsAt, rangeAt, shotAt, upgradePrice } from '../src/game/defences';
import { BOSSES, BOSS_ORDER, MOBS, MOB_IDS, bossOf, mobAt, unlocked } from '../src/game/mobs';
import { RELICS, budget, mix, planWave, relicChoices, schedule, strike } from '../src/game/waves';

const SEED = 20261124;

describe('mobs', () => {
  it('starts as the game does today: wolves and bears from the first wave', () => {
    expect(unlocked(1)).toEqual(['wolf', 'bear']);
    expect(MOBS.wolf).toMatchObject({ hp: 3, speed: 2.1, bite: 7, biteEvery: 1.3, wallBite: 6 });
    expect(MOBS.bear).toMatchObject({ hp: 10, speed: 1.5, bite: 14, biteEvery: 1.9, wallBite: 16 });
    expect(unlocked(51)).toHaveLength(12);
  });

  it('gives every mob a sprite, a bar height and a footprint', () => {
    for (const id of MOB_IDS) {
      const d = MOBS[id];
      expect(d.sprite, id).toMatch(/^mutant_/);
      expect(d.barY, id).toBeGreaterThan(30);
      expect(d.radius, id).toBeGreaterThan(0.2);
      expect(d.hp, id).toBeGreaterThan(0);
    }
  });

  it('scales health, bite and bounty with the wave, never speed', () => {
    const a = mobAt('wolf', 1), b = mobAt('wolf', 50);
    expect(a.hp).toBe(3);
    expect(b.hp / a.hp).toBeCloseTo(b.bite / a.bite, 9);
    expect(b.bounty / a.bounty).toBeGreaterThan(b.hp / a.hp); // bounties outrun health: that is what pays for upgrades
  });

  it('sends the five bosses in turn and round again', () => {
    expect(BOSS_ORDER.map((id) => BOSSES[id].name)).toEqual(['Den Mother', 'Old White', 'The Matriarch', 'The Drummer', 'The Plume']);
    expect(bossOf(10)).toEqual({ id: 'denMother', lap: 0 });
    expect(bossOf(50)).toEqual({ id: 'plume', lap: 0 });
    expect(bossOf(60)).toEqual({ id: 'denMother', lap: 1 });
    expect(bossOf(200)).toEqual({ id: 'plume', lap: 3 });
  });
});

describe('the wave director', () => {
  it('opens with three bodies worth about fifteen points', () => {
    const p = planWave(1, 1, SEED);
    expect(p.bodies).toBe(3);
    expect(p.groups.map((g) => `${g.count} ${g.mob}`)).toEqual(['2 wolf', '1 bear']);
    expect(p.hp).toBe(16);
    expect(p.kind).toBe('pack');
  });

  it('never uses a mob before its wave', () => {
    for (let w = 1; w <= 60; w++) for (const g of planWave(w, 1, SEED).groups) expect(MOBS[g.mob].from, `wave ${w} ${g.mob}`).toBeLessThanOrEqual(w);
  });

  it('keeps every wave at the health and the purse the economy assumes', () => {
    for (const seed of [SEED, 7, 99]) {
      for (let w = 1; w <= 600; w += w < 60 ? 1 : 7) {
        const p = planWave(w, 4, seed);
        const tol = w < 5 ? 0.12 : w < 20 ? 0.05 : 0.015;
        expect(Math.abs(p.hp / threat(w, BAL.MEAN_BASE) - 1), `health of wave ${w}`).toBeLessThan(tol);
        expect(Math.abs(p.purse / purse(w, BAL.MEAN_BASE) - 1), `purse of wave ${w}`).toBeLessThan(tol);
      }
    }
  });

  it('keeps the head-count at mobCount, and never over the performance budget', () => {
    for (let w = 1; w <= 600; w += w < 100 ? 1 : 13) {
      const p = planWave(w, 4, SEED);
      const pack = p.bodies - p.bigs.length;
      expect(pack, `wave ${w}`).toBeLessThanOrEqual(BAL.N_MAX);
      expect(Math.abs(pack - mobCount(w)), `wave ${w}`).toBeLessThanOrEqual(Math.max(2, mobCount(w) * 0.03));
    }
  });

  it('spends the budget on what is unlocked', () => {
    expect(budget(30)).toBe(5 * mobCount(30));
    const all = new Set<string>();
    for (let w = 51; w <= 120; w++) for (const id of Object.keys(mix(w, SEED).counts)) all.add(id);
    expect(all.size).toBe(12); // over seventy waves everything turns up
  });

  it('adds a leader on every fifth wave and a boss on every tenth', () => {
    const lead = planWave(15, 2, SEED), boss = planWave(20, 2, SEED), plain = planWave(17, 2, SEED);
    expect(plain.bigs).toHaveLength(0);
    expect(lead.bigs.map((b) => b.kind)).toEqual(['leader']);
    expect(boss.bigs.map((b) => b.name)).toEqual(['Old White']);
    const pack = (p: typeof boss) => p.groups.reduce((a, g) => a + g.count * g.hp, 0);
    expect(lead.bigs[0].hp / pack(lead)).toBeCloseTo(BAL.LEADER, 9);
    expect(boss.bigs[0].hp / pack(boss)).toBeCloseTo(BAL.BOSS, 9);
    expect(boss.bigs[0].traits).toContain('ignoreTimber');
    expect(boss.bigs[0].traits).toContain('crust');
  });

  it('gives a returning boss its gifts without changing the size of the wave', () => {
    const second = planWave(60, 6, SEED);
    expect(second.bigs.map((b) => b.kind)).toEqual(['boss', 'leader', 'leader']);
    expect(second.bigs[0].gifts).toEqual(['escort']);
    const pack = second.groups.reduce((a, g) => a + g.count * g.hp, 0);
    expect(second.bigs.reduce((a, b) => a + b.hp, 0) / pack).toBeCloseTo(bigShare(60), 9);
    expect(planWave(160, 6, SEED).bigs[0].gifts).toEqual(['escort', 'enrage', 'regrow']);
  });

  it('is the same wave for the same seed, and a different one for another', () => {
    expect(planWave(37, 3, SEED)).toEqual(planWave(37, 3, SEED));
    const a = JSON.stringify(mix(37, SEED).counts), b = JSON.stringify(mix(37, SEED + 1).counts);
    expect(a).not.toBe(b);
  });

  it('schedules every body once, in order, over the struck fronts', () => {
    const p = planWave(40, 9, SEED);
    const s = schedule(p, SEED);
    expect(s).toHaveLength(p.bodies);
    expect(p.fronts).toBe(4);
    for (let i = 1; i < s.length; i++) expect(s[i].t).toBeGreaterThanOrEqual(s[i - 1].t);
    expect(new Set(s.map((e) => e.front)).size).toBe(p.fronts);
    expect(s[s.length - 1].group).toBe(-1); // the boss comes last
    expect(waveKind(40)).toBe('boss');
  });

  it('strikes different sectors and offers three relics', () => {
    const frontier = [0, 1, 2, 3, 4, 5, 6, 7];
    const a = strike(frontier, 4, 11, SEED), b = strike(frontier, 4, 12, SEED);
    expect(a).toHaveLength(4);
    expect(new Set(a).size).toBe(4);
    expect(a).not.toEqual(b);
    const r = relicChoices(10, SEED);
    expect(new Set(r.map((x) => x.id)).size).toBe(3);
    expect(RELICS.length).toBeGreaterThanOrEqual(8);
  });
});

describe('defences', () => {
  it('matches the numbers in the design document', () => {
    expect(dpsAt('watchtower', 1)).toBeCloseTo(2.2, 9);
    expect(dpsAt('watchtower', 10)).toBeCloseTo(5.19, 2);
    expect(upgradePrice('watchtower', 12)).toBe(102);
    expect(shotAt('ballista', 1)).toBeCloseTo(6, 9);
    expect(shotAt('mortar', 1)).toBeCloseTo(8, 9);
    expect(rangeAt('watchtower', 1)).toBe(10);
    expect(rangeAt('watchtower', 12)).toBe(12);
    expect(rangeAt('watchtower', 90)).toBe(13);
    expect(upgradePrice('horntower', 1)).toBe(400);
    expect(upgradePrice('horntower', 3)).toBeNull();
  });

  it('puts each answer on the Build sheet no later than its problem', () => {
    expect(available(1)).toEqual(['watchtower', 'palisade', 'gate']);
    expect(DEFENCES.spikepit.from).toBeLessThanOrEqual(MOBS.boar.from);
    expect(DEFENCES.kennel.from).toBeLessThanOrEqual(MOBS.fox.from);
    expect(DEFENCES.brazier.from).toBeLessThanOrEqual(MOBS.twinjaw.from);
    expect(DEFENCES.boltthrower.from).toBeLessThanOrEqual(MOBS.raven.from);
    expect(DEFENCES.ballista.from).toBeLessThanOrEqual(MOBS.muskox.from);
    expect(DEFENCES.mortar.from).toBeLessThanOrEqual(MOBS.mammoth.from);
    expect(FIRERUSH.cooldown).toBe(240);
  });
});

import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { CARRY, HERO, SPEED } from '../src/game/config';
import { upgradeCost } from '../src/game/balance';

/**
 * The hero's own upgrades in the campaign (the Character panel's Upgrades tab; the user, 2026-12-02): more logs to a
 * stack and faster feet, for dollars, up to their last level; the armour beside them is tested in mutants.test.ts.
 */
describe('character upgrades', () => {
  it('carry is bought for dollars, a level at a time, up to its last, and each level adds logs to a stack', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    expect(g.woodMax).toBe(HERO.woodStackMax);
    expect(g.carryCost).toBe(CARRY.upgrade);
    g.issue({ t: 'carry' });
    g.step();
    expect(g.carryLevel).toBe(0); // no money
    g.resources.cash = 1000;
    let paid = 0;
    for (let i = 0; i < CARRY.max + 2; i++) {
      if (g.carryCost !== null) paid += g.carryCost;
      g.issue({ t: 'carry' });
      g.step();
    }
    expect(g.carryLevel).toBe(CARRY.max);
    expect(g.carryCost).toBeNull();
    expect(paid).toBe(Array.from({ length: CARRY.max }, (_, i) => upgradeCost(CARRY.upgrade, i + 1)).reduce((a, b) => a + b));
    expect(g.resources.cash).toBe(1000 - paid);
    expect(g.woodMax).toBe(HERO.woodStackMax + CARRY.per * CARRY.max);
  });

  it('speed makes the hero cover more ground in the same time, walking and running', () => {
    const walk = (levels: number, run = false): number => {
      const g = new Game(1234);
      g.raid.at = Infinity;
      g.resources.cash = 1000;
      for (let i = 0; i < levels; i++) g.issue({ t: 'speed' });
      g.step();
      expect(g.speedLevel).toBe(levels);
      const h = g.hero!;
      const x0 = h.x;
      const y0 = h.y;
      g.issue({ t: 'input', mx: 1, my: 0, act: false, run });
      for (let i = 0; i < 5; i++) g.step();
      return Math.hypot(h.x - x0, h.y - y0);
    };
    const base = walk(0);
    expect(base).toBeGreaterThan(0);
    // The snow underfoot (fresh or trodden) still slows each step a little, so the ground covered is not exactly 12% more.
    expect(walk(2) / base).toBeGreaterThan(1 + 1.5 * SPEED.per);
    expect(walk(2, true) / walk(0, true)).toBeGreaterThan(1 + 1.5 * SPEED.per);
    const g = new Game(1234);
    expect(g.heroSpeed).toBe(HERO.speed);
    g.resources.cash = 1000;
    for (let i = 0; i < SPEED.max + 2; i++) g.issue({ t: 'speed' });
    g.step();
    expect(g.speedLevel).toBe(SPEED.max);
    expect(g.speedCost).toBeNull();
    expect(g.heroSpeed).toBeCloseTo(HERO.speed * (1 + SPEED.per * SPEED.max), 9);
  });

  it('the settlement scenario cannot buy them', () => {
    const g = new Game(1234, { scenario: 'settlement' });
    g.resources.cash = 1000;
    g.issue({ t: 'carry' });
    g.issue({ t: 'speed' });
    g.step();
    expect(g.carryLevel).toBe(0);
    expect(g.speedLevel).toBe(0);
    expect(g.resources.cash).toBe(1000);
  });
});

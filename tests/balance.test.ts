/**
 * The economy bot: it plays the scaling rules of balance.ts with no map and no fighting, to check
 * that a camp which spends everything and keeps expanding meets a level difficulty for ever, and
 * that a camp which stops expanding does not.
 *
 * Pressure = damage per second needed to clear a wave in BAL.TAU seconds / damage per second the
 * camp can bring to the fronts under attack. Below 1 the wave dies at the wall.
 */
import { describe, expect, it } from 'vitest';
import { BAL, K, bounty, dpsNeeded, effect, fronts, frontier, mobCount, mobHp, purse, sectorCost, short, upgradeCost, waveKind } from '../src/game/balance';

const MEAN_HP = 5;      // mean base health of a mixed pack (the director's budget per mob)
const TOWER_DPS = 2.2;  // a level-1 Watchtower
const TOWER_BUILD = 40; // dollars
const TOWER_UP = 18;    // dollars, level 1 -> 2
const HERO_DPS = 5.5;   // 3 damage every 0.55 s
const HERO_UP = 18;
const MOBILE = 0.15;    // share of the defence that can reach whichever front is hit: small, because nothing says where a wave will land

/** Pressure on every wave up to `waves` for a bot that never holds more than `maxSectors`. */
function play(waves: number, maxSectors = Infinity): number[] {
  let cash = 0, sectors = 1, hero = 1;
  const towers: number[] = [];
  const pressure: number[] = [0];
  for (let w = 1; w <= waves; w++) {
    for (;;) {
      // land first, but never with more than half the bank
      if (sectors < maxSectors && sectorCost(sectors) <= cash * 0.5) { cash -= sectorCost(sectors); sectors++; continue; }
      if (towers.length < sectors * BAL.SLOTS_PER_SECTOR && cash >= TOWER_BUILD) { cash -= TOWER_BUILD; towers.push(1); continue; }
      // then the cheapest upgrade among the towers and the hero
      let best = -1, cost = upgradeCost(HERO_UP, hero);
      towers.forEach((level, i) => { const c = upgradeCost(TOWER_UP, level); if (c < cost) { cost = c; best = i; } });
      if (cost > cash) break;
      cash -= cost;
      if (best < 0) hero++; else towers[best]++;
    }
    const defence = towers.reduce((sum, level) => sum + effect(TOWER_DPS, level), 0) + effect(HERO_DPS, hero);
    const engaged = defence * ((1 - MOBILE) * fronts(sectors) / frontier(sectors) + MOBILE);
    pressure.push(dpsNeeded(w, MEAN_HP) / engaged);
    cash += purse(w, MEAN_HP);
  }
  return pressure;
}

describe('balance', () => {
  it('turns on one exponent', () => {
    expect(K).toBeCloseTo(0.607, 3);
    // doubling a defence costs about 3.1 times the money
    expect(Math.pow(2, 1 / K)).toBeCloseTo(3.13, 2);
  });

  it('starts where the game is today', () => {
    expect(mobCount(1)).toBe(3);
    expect(mobHp(3, 1)).toBe(3);    // a wolf
    expect(mobHp(10, 1)).toBe(10);  // a bear
    expect(bounty(3, 1)).toBeCloseTo(3 * BAL.BOUNTY, 9);
    expect(waveKind(5)).toBe('leader');
    expect(waveKind(10)).toBe('boss');
  });

  it('caps the head-count at the performance budget', () => {
    expect(mobCount(80)).toBe(299);
    expect(mobCount(81)).toBe(BAL.N_MAX);
    expect(mobCount(5000)).toBe(BAL.N_MAX);
  });

  it('prices upgrades and sectors as the document says', () => {
    expect(upgradeCost(18, 1)).toBe(18);
    expect(upgradeCost(18, 10)).toBe(74);
    expect(upgradeCost(18, 12)).toBe(102);
    expect(sectorCost(1)).toBe(600);
    expect(short(sectorCost(9))).toBe('52.8K');
    expect(short(purse(100, MEAN_HP) / BAL.BOUNTY)).toBe('9.33M');
  });

  it('holds a level pressure for a camp that keeps expanding', () => {
    const p = play(500);
    for (let w = 10; w <= 500; w += 10) {
      expect(p[w], `boss wave ${w}`).toBeGreaterThan(0.5);
      expect(p[w], `boss wave ${w}`).toBeLessThan(1.0);
    }
    // ordinary waves are easier than the boss that ends their era
    expect(p[295]).toBeLessThan(p[300]);
    expect(p[291]).toBeLessThan(p[295]);
  });

  it('overruns a camp that stays in one sector', () => {
    const p = play(300, 1);
    expect(p[30]).toBeLessThan(1);      // it holds for a while: the early game does not force expansion
    expect(p[70]).toBeGreaterThan(1);
    expect(p[200]).toBeGreaterThan(1.4);
    expect(p[300]).toBeGreaterThan(p[200]);
  });

  it('does not reward stopping at four sectors either', () => {
    const p = play(200, 4);
    expect(p[50]).toBeGreaterThan(1);
    expect(p[200]).toBeGreaterThan(1.6);
  });
});

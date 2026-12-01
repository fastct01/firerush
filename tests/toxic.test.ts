import { describe, expect, it } from 'vitest';
import { Game, type Animal } from '../src/game/game';
import { HERO, TICK_HZ } from '../src/game/config';
import { mobAt } from '../src/game/mobs';

/**
 * The toxic green (the user, 2026-11-30): standing in a killed animal's green puddle, a brute's drum pool or a Fume's
 * cloud costs the hero a very little health and turns his health ring green (Game.heroToxic). Campaign only.
 */

/** A quiet campaign with the hero warm and fed, so only the green can hurt him; `secs` seconds of play. */
function run(g: Game, secs: number): void {
  const h = g.hero!;
  for (let i = 0; i < secs * TICK_HZ; i++) {
    h.cold = 0; h.hunger = 0;
    g.step();
  }
}

function quiet(): Game {
  const g = new Game(1234);
  g.raid.at = Infinity;
  return g;
}

describe('the toxic green', () => {
  it('a kill leaves a puddle where the body was, for as long as the renderer shows it', () => {
    const g = quiet();
    const h = g.hero!;
    (g as unknown as { emit(e: object): void }).emit({ kind: 'hunt', x: h.x + 3, y: h.y, hx: h.x, hy: h.y, animal: 'wolf' });
    expect(g.spills).toHaveLength(1);
    const p = g.spills[0];
    expect(p.until - p.from).toBeCloseTo(HERO.toxic.puddleSeconds - HERO.toxic.puddleAfter, 5);
    expect(g.inToxic(h.x + 3, h.y)).toBe(false); // the body has not burst yet
    run(g, 0.5);
    expect(g.inToxic(h.x + 3, h.y)).toBe(true);
    expect(g.inToxic(h.x + 3 + p.r + 0.1, h.y)).toBe(false);
    run(g, HERO.toxic.puddleSeconds);
    expect(g.inToxic(h.x + 3, h.y)).toBe(false); // dried up
  });

  it('standing in a puddle costs a very little health, and the ring turns green; outside it nothing happens', () => {
    const g = quiet();
    const h = g.hero!;
    h.health = 60;
    run(g, 1);
    expect(g.heroToxic).toBe(false);
    const out = h.health;
    expect(out).toBeGreaterThanOrEqual(60); // healing, if anything
    g.spills.push({ x: h.x, y: h.y, r: 0.6, from: g.secs, until: g.secs + 10 });
    run(g, 2);
    expect(g.heroToxic).toBe(true);
    const lost = out - h.health;
    expect(lost).toBeGreaterThan(0);
    expect(lost).toBeCloseTo(HERO.toxic.perSecond * 2, 1); // "very little, but still some"
    h.x += 2; h.px = h.x; // step out of it
    run(g, 0.5);
    expect(g.heroToxic).toBe(false);
  });

  it("a brute's drum pool and a Fume's cloud are green too", () => {
    const g = quiet();
    const h = g.hero!;
    g.pools.push({ x: h.x + 5, y: h.y, until: g.secs + 8 });
    expect(g.inToxic(h.x + 5.5, h.y)).toBe(true);
    expect(g.inToxic(h.x + 5 + HERO.toxic.poolR + 0.1, h.y)).toBe(false);
    const n = mobAt('fume', 1);
    const a: Animal = {
      id: 950, kind: 'fume', x: h.x - 6, y: h.y, tx: h.x - 6, ty: h.y, wait: 99, dir: 0, hp: n.hp, state: 'idle', target: 0, attackT: 0,
      bitten: false, raid: true, mob: g.mobFrom({ mob: 'fume', count: 1, hp: n.hp, bite: n.bite, wallBite: n.wallBite, bounty: n.bounty }),
    };
    g.animals.push(a);
    expect(g.inToxic(a.x + 0.5, a.y)).toBe(true);
    expect(g.inToxic(a.x + HERO.toxic.cloudR + 0.1, a.y)).toBe(false);
  });

  it('never takes the hero below the floor on its own', () => {
    const g = quiet();
    const h = g.hero!;
    h.health = HERO.toxic.floor + 0.2;
    g.spills.push({ x: h.x, y: h.y, r: 0.6, from: g.secs, until: g.secs + 60 });
    run(g, 5);
    expect(h.alive).toBe(true);
    expect(h.health).toBeCloseTo(HERO.toxic.floor, 5);
  });

  it('is campaign only: the settlement scenario keeps no puddles', () => {
    const g = new Game(1, { scenario: 'settlement' });
    (g as unknown as { emit(e: object): void }).emit({ kind: 'hunt', x: 10, y: 10, hx: 10, hy: 10, animal: 'wolf' });
    expect(g.spills).toHaveLength(0);
    expect(g.heroToxic).toBe(false);
  });
});

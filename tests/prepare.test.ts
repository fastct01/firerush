import { describe, expect, it } from 'vitest';
import { BUILDINGS, CAMPAIGN } from '../src/game/config';
import { Game } from '../src/game/game';

const sites = (g: Game, type: string) => [...g.world.buildings.values()].filter((b) => b.type === type);
const plan = (g: Game, id: string) => g.prepPlans.find((p) => p.id === id)!;

describe('prepare for the next attack', () => {
  it('is offered in the quiet before the first attack, once', () => {
    const g = new Game(1234);
    expect(g.prepareDue).toBe(true);
    g.resources.wood = 100;
    g.issue({ t: 'prepare', plan: 'walls' });
    g.step();
    expect(g.preparedFor).toBe(g.raid.next);
    expect(g.prepareDue).toBe(false);
    // A second choice for the same attack is ignored.
    const wood = g.resources.wood;
    g.issue({ t: 'prepare', plan: 'fire' });
    g.step();
    expect(g.resources.wood).toBeCloseTo(wood, 0);
  });

  it('walls: puts up palisades right round the furnace and charges what the card said', () => {
    const g = new Game(1234);
    g.resources.wood = 100;
    const p = plan(g, 'walls');
    expect(p.ok).toBe(true);
    const n = p.tiles!.length;
    expect(n).toBeGreaterThan(0);
    g.issue({ t: 'prepare', plan: 'walls' });
    g.step();
    const walls = sites(g, 'wall');
    expect(walls.length).toBe(n);
    expect(walls.every((b) => b.built)).toBe(true); // standing at once, like anything placed (2026-12-02)
    const f = g.world.furnace()!;
    for (const b of walls) expect(Math.max(f.x - 1 - b.x, b.x - (f.x + f.w), f.y - 1 - b.y, b.y - (f.y + f.h))).toBe(0);
    expect(Math.round(g.resources.wood)).toBe(Math.round(p.after.wood));
  });

  it('walls: cannot be chosen without the wood, and says how much is missing', () => {
    const g = new Game(1234);
    g.resources.wood = 5;
    const p = plan(g, 'walls');
    expect(p.ok).toBe(false);
    expect(p.reason).toMatch(/more\)/);
    g.issue({ t: 'prepare', plan: 'walls' });
    g.step();
    expect(sites(g, 'wall').length).toBe(0);
    expect(g.prepareDue).toBe(true); // still on offer
  });

  it('tower: needs the trader to sell wood; with him there it sells just enough and marks the site', () => {
    const g = new Game(1234);
    g.resources.wood = 100;
    g.resources.cash = 0;
    expect(plan(g, 'tower').ok).toBe(false); // day 1: no trader yet
    expect(plan(g, 'tower').reason).toMatch(/trader/);
    g.time = CAMPAIGN.traderFromDay - 1 + 10 / 24; // day 2, 10:00
    g.raid.at = g.time + 0.2; // and the next attack still ahead
    g.step();
    const p = plan(g, 'tower');
    expect(p.ok).toBe(true);
    const cost = BUILDINGS.watchtower.cost;
    expect(p.sell).toBe(Math.ceil((cost.cash ?? 0) / CAMPAIGN.woodPrice));
    const wood0 = g.resources.wood;
    g.issue({ t: 'prepare', plan: 'tower' });
    g.step();
    expect(sites(g, 'watchtower').length).toBe(1);
    expect(g.sold).toBe(p.sell);
    expect(g.resources.cash).toBe(0);
    expect(g.resources.wood).toBeCloseTo(wood0 - p.sell! - (cost.wood ?? 0), 0);
  });

  it('tower: with enough coins already, nothing is sold and no trader is needed', () => {
    const g = new Game(1234);
    g.resources.wood = 40;
    g.resources.cash = 50;
    const p = plan(g, 'tower');
    expect(p.sell).toBe(0);
    expect(p.ok).toBe(true);
    g.issue({ t: 'prepare', plan: 'tower' });
    g.step();
    expect(sites(g, 'watchtower').length).toBe(1);
    expect(g.resources.cash).toBe(50 - (BUILDINGS.watchtower.cost.cash ?? 0));
  });

  it('fire: keeps the wood and stokes the furnace one level', () => {
    const g = new Game(1234);
    g.resources.wood = 60;
    const level = g.furnaceLevel;
    g.issue({ t: 'prepare', plan: 'fire' });
    g.step();
    expect(g.furnaceLevel).toBe(level + 1);
    expect(g.resources.wood).toBeGreaterThan(59); // nothing spent up front
  });

  it('is offered again in the quiet after an attack is beaten off', () => {
    const g = new Game(1234);
    g.resources.wood = 60;
    g.issue({ t: 'prepare', plan: 'fire' });
    g.step();
    expect(g.prepareDue).toBe(false);
    g.raid.next++; // what updateRaid does when the last attacker dies
    expect(g.prepareDue).toBe(true);
    g.raid.active = true;
    expect(g.prepareDue).toBe(false); // never during an attack
  });
});

import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { BUILDINGS, CAMPAIGN, HERO, type BuildingType } from '../src/game/config';

/**
 * Automated play-test of the seven-day campaign. The simulation is deterministic and driven only
 * by commands, so a small bot can play a whole game in a fraction of a second:
 *
 *  - when animals reach the camp it taps the nearest one and fights it with the axe (if `fight`);
 *  - otherwise it carries meat to the Meat Larder (the lit furnace cooks it from there, and the bot
 *    collects what is cooked), builds whatever site is marked, chops the nearest tree and carries
 *    each stack to the pallet, and stands by the furnace at night;
 *  - the furnace is turned up as the days get colder;
 *  - buildings are placed in the given order as soon as they can be paid for (a pelt is only a
 *    couple of dollars, so the towers come slowly), spare wood is sold, towers are upgraded,
 *    travellers are given jobs, and damage is repaired between attacks.
 *
 * It builds no walls and fights without tactics, so a human can do better. The tests pin down the
 * difficulty the campaign is tuned for.
 *
 * Measured over seeds 1, 7, 3, 11, 42, 5, 9 and 21: while a bear's pelt paid $15 and a wolf's $6
 * this bot won 6 games of 8. At $3 and $2 (since 2026-11-23) it wins 2 of 8: money is tight now,
 * and the towers it could once afford on the first day come on the second or third. Which two
 * seeds it wins moves with every rule change (the game is chaotic): 1 and 11 at first, 1 and 42
 * since meat went to the larder to be cooked and collected, kills gave 20% of their meat and a
 * tree gave 10 logs. Judge tuning by the win rate over all eight, not by one seed.
 */
function play(seed: number, order: BuildingType[], fight: boolean) {
  const g = new Game(seed);
  const peek = g as unknown as { gotoTarget: unknown; heroTarget: { kind: string } | null };
  const w = g.world;
  const f = w.furnace()!;
  const fx = f.x + f.w / 2;
  const fy = f.y + f.h / 2;
  const pallet = [...w.buildings.values()].find((b) => b.type === 'woodpile')!;
  /** The free spot for a building nearest to the furnace, no closer than rmin. */
  const spot = (type: BuildingType, rmin: number, rmax: number): [number, number] | null => {
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (let y = Math.floor(fy - rmax); y <= fy + rmax; y++)
      for (let x = Math.floor(fx - rmax); x <= fx + rmax; x++) {
        const d = Math.hypot(x - fx, y - fy);
        if (d >= rmin && d < bd && w.canPlace(type, x, y).ok) { best = [x, y]; bd = d; }
      }
    return best;
  };
  let next = 0;
  let chase: [number, number] = [0, 0];
  const ticks = Math.ceil((CAMPAIGN.days + 0.5) * CAMPAIGN.daySeconds * 20);
  for (let t = 0; t < ticks && g.status === 'playing'; t++) {
    const h = g.hero;
    if (!h && g.alive.length) g.issue({ t: 'control', id: g.alive[0].id });
    if (h && t % 6 === 0) {
      const near = g.animals.filter((a) => a.raid && Math.hypot(a.x - fx, a.y - fy) < 9)
        .sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0];
      if (fight && near) {
        // Tap the animal; tap again only when it has moved on.
        if (peek.heroTarget?.kind !== 'fight' && (!peek.gotoTarget || Math.hypot(near.x - chase[0], near.y - chase[1]) > 1.2)) {
          chase = [near.x, near.y];
          g.issue({ t: 'goto', x: near.x, y: near.y });
        }
      } else if (!peek.gotoTarget) {
        const night = g.hour >= 19.5 || g.hour < 6;
        const room = g.capacity('wood') - g.resources.wood;
        const site = g.sites[0];
        // Raw meat goes to the Meat Larder (the furnace cooks it from there by itself); then back to work.
        const larder = [...w.buildings.values()].find((b) => b.type === 'larder' && b.built);
        if (h.meatStack > 0 && larder) g.issue({ t: 'goto', x: larder.x + 1, y: larder.y + 1 });
        else if (site) { if (peek.heroTarget?.kind !== 'build') g.issue({ t: 'goto', x: site.x + site.w / 2, y: site.y + site.h / 2 }); }
        else if (night && g.resources.wood > 40) { if (Math.hypot(h.x - fx, h.y - (f.y + f.h + 1)) > 2.5) g.issue({ t: 'goto', x: fx, y: f.y + f.h + 1.5 }); }
        else if (h.woodStack >= HERO.woodStackMax || (h.woodStack > 0 && room < 1)) g.issue({ t: 'goto', x: pallet.x + 1, y: pallet.y + 1 });
        else if (peek.heroTarget?.kind !== 'chop' && room > 2) {
          let best: [number, number] | null = null;
          let bd = Infinity;
          for (let y = Math.floor(h.y) - 30; y <= h.y + 30; y++)
            for (let x = Math.floor(h.x) - 30; x <= h.x + 30; x++) {
              if (!w.treeAt(x, y)) continue;
              const d = Math.hypot(x - h.x, y - h.y) + Math.hypot(x - fx, y - fy) * 0.5;
              if (d < bd) { bd = d; best = [x, y]; }
            }
          if (best) g.issue({ t: 'goto', x: best[0] + 0.5, y: best[1] + 0.5 });
        }
      }
    }
    if (t % 20 === 0) {
      // Colder outside, more heat.
      const want = Math.min(5, Math.max(1, Math.round((-g.weather.ambient - 6) / 6)));
      if (want !== g.furnaceLevel && g.resources.wood >= 4) g.issue({ t: 'furnace', level: want });
      // Cooked meat waits on the furnace until it is collected (a tap on the furnace).
      if (g.grill > 0) g.issue({ t: 'collect' });
      const type = order[Math.min(next, order.length - 1)];
      const cost = BUILDINGS[type].cost;
      if (!g.sites.length && g.resources.wood >= (cost.wood ?? 0) + 6 && g.resources.cash >= (cost.cash ?? 0)) {
        const at = type === 'sawmill' ? spot(type, 5, 20) : type === 'watchtower' ? spot(type, 3.5, 9) : spot(type, 3, 12);
        if (at) { g.issue({ t: 'place', b: type, x: at[0], y: at[1] }); next++; }
      }
      const short = (cost.cash ?? 0) - g.resources.cash;
      if (g.trader && short > 0 && g.resources.wood > 30) g.issue({ t: 'sell', wood: Math.min(10, Math.ceil(short / CAMPAIGN.woodPrice)) });
      if (g.trader && g.resources.wood > g.capacity('wood') - 15) g.issue({ t: 'sell', wood: 30 });
      for (const b of w.buildings.values()) {
        const jobs = BUILDINGS[b.type].workers ?? 0;
        if (b.built && b.workers.length < jobs && g.alive.some((s) => !s.jobId && s !== g.hero)) g.issue({ t: 'assign', id: b.id, delta: 1 });
        const repair = g.raid.active ? 0 : g.repairCost(b);
        if (repair > 0 && g.resources.wood > repair + 15) g.issue({ t: 'repair', id: b.id });
        if (b.type === 'watchtower' && b.built) {
          const up = g.upgradeCost(b);
          if (up && g.resources.wood > (up.wood ?? 0) + 40 && g.resources.cash >= (up.cash ?? 0) + 20) g.issue({ t: 'upgrade', id: b.id });
        }
      }
    }
    g.step();
  }
  return g;
}

describe('playing the whole campaign', () => {
  const DEFENDED: BuildingType[] = ['tent', 'watchtower', 'watchtower', 'sawmill', 'watchtower', 'greenhouse', 'watchtower', 'tent', 'watchtower', 'storage', 'watchtower'];
  const HOMEBODY: BuildingType[] = ['tent', 'greenhouse', 'sawmill', 'tent', 'storage'];

  it('a survivor who fights with the axe and puts every dollar into watchtowers can still last all seven days', () => {
    // Seeds this bot wins with pelts at a couple of dollars (it no longer wins seed 7; see the note above).
    for (const seed of [1, 42]) {
      const g = play(seed, DEFENDED, true);
      expect(g.status, `seed ${seed}: ${g.lostReason}`).toBe('won');
      expect(g.level).toBeGreaterThanOrEqual(5); // the kills added up...
      expect(g.kills).toBeGreaterThan(60);
      expect(g.raid.survived).toBeGreaterThan(10); // ...and so did the attacks
      expect(g.hero!.alive).toBe(true);
    }
  });

  it('a camp that never fights back is overrun on the first day', () => {
    const g = play(1, HOMEBODY, false);
    expect(g.status).toBe('lost');
    expect(g.day).toBeLessThanOrEqual(2);
    expect(g.kills).toBeLessThan(5); // a blow or two when a bear walks right into the axe, no more
  });

  it('fighting alone, without towers, does not last the week', () => {
    const g = play(1, HOMEBODY, true);
    expect(g.kills).toBeGreaterThan(3); // the axe does its work for a while
    expect(g.status).toBe('lost');
  });

  it('is deterministic: the same seed and the same decisions give the same game', () => {
    const a = play(7, DEFENDED, true);
    const b = play(7, DEFENDED, true);
    expect([a.tick, a.status, a.kills, a.level, a.resources.wood]).toEqual([b.tick, b.status, b.kills, b.level, b.resources.wood]);
  });
});

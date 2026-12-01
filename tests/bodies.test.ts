import { describe, expect, it } from 'vitest';
import { BODIES, RUIN_BODIES, pushOut } from '../src/game/bodies';
import { CAMP_RUINS } from '../src/game/world';
import { Game, type Animal } from '../src/game/game';
import { mobAt } from '../src/game/mobs';

/** A campaign game with no attack coming, the hero placed at (x, y) and nothing in the way. */
function at(x: number, y: number): Game {
  const g = new Game(1234);
  g.raid.at = Infinity;
  const h = g.hero!;
  h.x = h.px = x; h.y = h.py = y;
  g.deer.length = 0;
  g.animals.length = 0;
  return g;
}

/** Hold a direction for a while; returns the hero. */
function walk(g: Game, mx: number, my: number, ticks: number) {
  g.issue({ t: 'input', mx, my, act: false });
  for (let i = 0; i < ticks; i++) g.step();
  g.issue({ t: 'input', mx: 0, my: 0, act: false });
  return g.hero!;
}

describe('building bodies', () => {
  it('push a round body out of a box, a circle and an outline, and leave it be when clear', () => {
    const box = { box: [0, 0, 2, 1] as [number, number, number, number] };
    expect(pushOut(3, 0.5, 0.3, box, 0, 0)).toBeNull();
    expect(pushOut(2.1, 0.5, 0.3, box, 0, 0)).toEqual([2.3, 0.5]); // touching the right side: out to the right
    const fromInside = pushOut(1.9, 0.5, 0.3, box, 0, 0)!; // just inside the right side: out the same way
    expect(fromInside[0]).toBeCloseTo(2.3);
    expect(fromInside[1]).toBeCloseTo(0.5);
    const out = pushOut(1, 1, 0.2, { round: [1, 1.5, 0.4] }, 0, 0)!;
    expect(Math.hypot(out[0] - 1, out[1] - 1.5)).toBeCloseTo(0.6);
    // The furnace's octagon: its cut corner is open ground.
    const octagon = BODIES.furnace!.parts[0];
    expect(pushOut(0.3, 0.3, 0.28, octagon, 0, 0)).toBeNull();
    expect(pushOut(1.5, 1.5, 0.28, octagon, 0, 0)).not.toBeNull();
  });

  it('let the hero stand in a corner of the furnace plot, and stop him at its octagonal base, not at the plot edge', () => {
    const g = at(0, 0);
    const f = g.world.furnace()!;
    const h = g.hero!;
    // In the back corner of the 3x3, inside the footprint but clear of the stone base.
    h.x = h.px = f.x + 0.3; h.y = h.py = f.y + 0.3;
    g.step();
    expect(h.x).toBeCloseTo(f.x + 0.3, 1);
    expect(h.y).toBeCloseTo(f.y + 0.3, 1);
    // Walking at the middle of its back wall from outside: he stops with his body against the stone
    // (its back edge is 0.14 in from the plot's), not a body's width short of the plot edge as before.
    h.x = h.px = f.x + 1.5; h.y = h.py = f.y - 1.5;
    walk(g, 0, 1, 120);
    expect(h.y).toBeCloseTo(f.y + 0.14 - 0.28, 2);
    // Along the cut corner he gets well inside the plot.
    h.x = h.px = f.x - 1; h.y = h.py = f.y - 1;
    walk(g, 1, 1, 120);
    expect(h.x - f.x + (h.y - f.y)).toBeGreaterThan(0.6);
  });

  it('stop the hero at the watchtower\'s solid tower, while its low plinth can be walked over', () => {
    // The redesigned tower (2026-12-01) is solid: a round body of radius 0.7 in the middle of its 2x2 (no more walking
    // in under it between legs). The plinth round it is low, so a hero just clear of the tower walks past over it.
    const g = at(0, 0);
    const t = g.world.place('watchtower', 44, 44, true);
    const h = g.hero!;
    h.x = h.px = t.x + 1; h.y = h.py = t.y - 1.2;
    walk(g, 0, 1, 90);
    expect(h.y).toBeCloseTo(t.y + 1 - 0.7 - 0.28, 2); // straight at the tower: up against it
    h.x = h.px = t.x - 0.05; h.y = h.py = t.y - 1.2;
    walk(g, 0, 1, 90);
    expect(h.y).toBeGreaterThan(t.y + 2.5); // just clear of the tower: on over the plinth and past
    expect(h.x).toBeCloseTo(t.x - 0.05, 2);
  });

  it('get the hero out of a plot corner and onto the path when he is sent somewhere', () => {
    const g = at(0, 0);
    const f = g.world.furnace()!;
    const h = g.hero!;
    h.x = h.px = f.x + 0.3; h.y = h.py = f.y + 0.3;
    g.issue({ t: 'goto', x: f.x - 4.5, y: f.y - 3.5 });
    for (let i = 0; i < 400; i++) g.step();
    expect(Math.hypot(h.x - (f.x - 4.5), h.y - (f.y - 3.5))).toBeLessThan(0.3);
  });

  it('leave everyone else on whole tiles: the footprint is still blocked for paths and villagers', () => {
    const g = at(0, 0);
    const f = g.world.furnace()!;
    expect(g.world.passable(f.x, f.y)).toBe(false);
  });

  it('never leave the hero inside a body: not running into a meat rack, nor squeezing between two buildings', () => {
    // Before the fix a push that would land on a tile he cannot stand on was dropped, and a gap between
    // two buildings narrower than he is could not be settled: he ended up 0.17 tiles inside a meat rack.
    const R = 0.28;
    const depth = (g: Game, x: number, y: number) => {
      let worst = 0;
      for (const b of g.world.buildings.values()) for (const part of BODIES[b.type]?.parts ?? []) {
        const p = pushOut(x, y, R, part, b.x, b.y);
        if (p) worst = Math.max(worst, Math.hypot(p[0] - x, p[1] - y));
      }
      return worst;
    };
    for (const setup of ['meatrack', 'pair'] as const) {
      for (let k = 0; k < 12; k++) {
        const g = at(0, 0);
        const b = g.world.place(setup === 'meatrack' ? 'meatrack' : 'storage', 44, 44, true);
        if (setup === 'pair') g.world.place('cabin', 44 + b.w, 44, true);
        const a = (k / 12) * Math.PI * 2;
        const h = g.hero!;
        h.x = h.px = b.x + b.w / 2 + Math.cos(a) * (b.w / 2 + 2.2);
        h.y = h.py = b.y + b.h / 2 + Math.sin(a) * (b.h / 2 + 2.2);
        if (!g.world.passable(Math.floor(h.x), Math.floor(h.y))) continue;
        g.issue({ t: 'input', mx: -Math.cos(a), my: -Math.sin(a), act: false, run: true });
        for (let t = 0; t < 70; t++) {
          g.step();
          h.health = 100; h.stamina = 100;
          expect(depth(g, h.x, h.y)).toBeLessThan(0.021);
        }
      }
    }
  });

  it('stop the hero at the camp lab ruin, at its door and window walls where the sprite stands', () => {
    // Until 2026-11-28 the shack was a circle round its anchor, which is its back corner: the hero
    // bumped into the empty ground behind it and walked through its walls.
    const g = at(0, 0);
    const [ax, ay] = CAMP_RUINS.find((r) => r[3] === 'ruin_shack')!;
    const h = g.hero!;
    // (2026-11-30: the lab ruin's slab reaches 0.07 past its walls; the rubble and the swung-out door stand in front of
    // the door wall's left part, so walk up to it right of the door.)
    h.x = h.px = ax + 1.8; h.y = h.py = ay + 3.5;
    walk(g, 0, -1, 90);
    expect(h.y).toBeCloseTo(ay + 1.91 + 0.28, 2); // up against the door wall
    h.x = h.px = ax + 0.76; h.y = h.py = ay + 3.5;
    walk(g, 0, -1, 90);
    expect(h.y).toBeCloseTo(ay + 2.22 + 0.28, 2); // up against the rubble spilled out of the breach
    h.x = h.px = ax + 4; h.y = h.py = ay + 1;
    walk(g, -1, 0, 90);
    expect(h.x).toBeCloseTo(ax + 2.15 + 0.28, 2); // up against the window wall
    h.x = h.px = ax - 0.6; h.y = h.py = ay - 0.6;
    g.step();
    expect(Math.hypot(h.x - (ax - 0.6), h.y - (ay - 0.6))).toBeLessThan(0.01); // behind it, where the old circle stood
  });

  it('plan a tapped walk round a ruin and never walk into one, in the camp or out in the wilderness', () => {
    const into = (x: number, y: number, ax: number, ay: number) => Math.max(0, ...RUIN_BODIES.ruin_shack.map((part) => {
      const p = pushOut(x, y, 0.28, part, ax, ay);
      return p ? Math.hypot(p[0] - x, p[1] - y) : 0;
    }));
    // The camp shack: from in front of its door to straight behind it.
    const g = at(0, 0);
    const [ax, ay] = CAMP_RUINS.find((r) => r[3] === 'ruin_shack')!;
    const h = g.hero!;
    h.x = h.px = ax + 1; h.y = h.py = ay + 3.2;
    g.issue({ t: 'goto', x: ax + 1, y: ay - 1.5 });
    let worst = 0;
    for (let i = 0; i < 400; i++) { g.step(); worst = Math.max(worst, into(h.x, h.y, ax, ay)); }
    expect(Math.hypot(h.x - (ax + 1), h.y - (ay - 1.5))).toBeLessThan(0.4);
    expect(worst).toBeLessThan(0.021);
    // A shack out in the wilderness stands at its tile's middle, its walls out in front.
    const w = at(0, 0);
    expect(w.world.ruinKind(74, 66)).toBe('ruin_shack');
    const v = w.hero!;
    v.x = v.px = 74.5 + 1.8; v.y = v.py = 66.5 + 3.5;
    walk(w, 0, -1, 90);
    expect(v.y).toBeCloseTo(66.5 + 1.91 + 0.28, 2); // up against its door wall
  });

  it('keep animals out of the lab ruin: a deer, a hare and an attacking wolf go round its walls (the user, 2026-12-01)', () => {
    const [ax, ay] = CAMP_RUINS.find((r) => r[3] === 'ruin_shack')!;
    const into = (x: number, y: number, r: number) => Math.max(0, ...RUIN_BODIES.ruin_shack.map((part) => {
      const p = pushOut(x, y, r, part, ax, ay);
      return p ? Math.hypot(p[0] - x, p[1] - y) : 0;
    }));
    // A deer behind it, heading for the far side straight through it.
    const g = at(ax + 30, ay + 30);
    g.deer.push({ x: ax - 1.2, y: ay + 1, tx: ax + 3.6, ty: ay + 1, wait: 0, facing: 1, dir: 0 });
    const d = g.deer[g.deer.length - 1];
    let worst = 0;
    for (let i = 0; i < 600; i++) { g.step(); worst = Math.max(worst, into(d.x, d.y, 0.3)); }
    expect(worst).toBeLessThan(0.021);
    // A hare the same way.
    const k = at(ax + 30, ay + 30);
    const hare: Animal = { id: 900, kind: 'hare', x: ax - 1, y: ay + 1, tx: ax + 3.6, ty: ay + 1, wait: 0, dir: 0, hp: 1, state: 'idle', target: 0, attackT: 0, bitten: false };
    k.animals.push(hare);
    worst = 0;
    for (let i = 0; i < 600; i++) { k.step(); worst = Math.max(worst, into(hare.x, hare.y, 0.15)); }
    expect(worst).toBeLessThan(0.021);
    // A wolf of an attack, behind it on its way to the furnace: its path goes round the walls.
    const w = at(ax + 30, ay + 30);
    const n = mobAt('wolf', 1);
    const wolf: Animal = {
      id: 901, kind: 'wolf', x: ax - 1.2, y: ay + 1, tx: 0, ty: 0, wait: 0, dir: 0, hp: n.hp, state: 'walk', target: 0, attackT: 0, bitten: false, raid: true,
      mob: w.mobFrom({ mob: 'wolf', count: 1, hp: n.hp, bite: n.bite, wallBite: n.wallBite, bounty: n.bounty }),
    };
    w.animals.push(wolf);
    worst = 0;
    for (let i = 0; i < 300; i++) { w.step(); worst = Math.max(worst, into(wolf.x, wolf.y, 0.2)); }
    expect(worst).toBeLessThan(0.021);
    expect(wolf.x + wolf.y).toBeGreaterThan(ax + ay + 4); // past the ruin, on towards the furnace
  });
});

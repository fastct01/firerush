import { describe, expect, it } from 'vitest';
import { BODIES, bodyBox, bodyOf, pushOut, type Part } from '../src/game/bodies';
import type { Command } from '../src/game/commands';
import { BUILDINGS, type BuildingType } from '../src/game/config';
import { Game, type Survivor } from '../src/game/game';
import { anchorAt, autoFlip, autoGate, doorOf, doorTiles, doorTilesOf, footprint, local, mirrorDir, mirrorPx, orientMode } from '../src/game/orient';
import type { Building, World } from '../src/game/world';
import { BenchScript } from '../src/perf/benchmark';
import { CpuHeatSolver } from '../src/sim/cpuSolver';

/**
 * Which way buildings face (orient.ts): turning while placing (Building.flip, the 'place' command's flip), doors,
 * and the campaign's door rules. The settlement benchmark must not change.
 */

const TURNING: BuildingType[] = ['tent', 'yurt', 'cabin', 'greenhouse', 'storage', 'cookhouse', 'sawmill'];
const ALL = Object.keys(BUILDINGS) as BuildingType[];

/** The settlement benchmark's state after 1800 ticks of its own script, as the benchmark runs it with the CPU solver. */
async function settlementSha(): Promise<{ sha: string; cmds: Command[]; doors: boolean }> {
  const g = new Game(1234, { scenario: 'settlement' });
  const q = 1;
  const s = new CpuHeatSolver(g.world.w * q, g.world.h * q);
  s.setParams(g.buildHeatParams(q));
  s.reset(g.weather.ambient);
  const script = new BenchScript(undefined, 'settlement');
  const cmds: Command[] = [];
  for (let i = 0; i < 1800; i++) {
    for (const c of script.commandsFor(g.tick, g.world)) { cmds.push(c); g.issue(c); }
    if (g.paramsDirty) s.setParams(g.buildHeatParams(q));
    s.step(0.25, g.heatUniforms(q));
    const req = g.probeRequest(q);
    s.probe(req.points, req.targets.length);
    for (const r of s.poll()) g.applyProbes(req.targets, r.values);
    g.step();
  }
  const snap = JSON.stringify({
    t: g.time.toFixed(6), r: Object.values(g.resources).map((v) => v.toFixed(4)),
    s: g.survivors.map((v) => [v.x.toFixed(4), v.y.toFixed(4), v.cold.toFixed(3), v.health.toFixed(3), v.state, v.inside]),
    b: [...g.world.buildings.values()].map((b) => [b.type, b.x, b.y, b.w, b.h, b.workers.length, b.residents.length, b.temp.toFixed(3)]),
  });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(snap)));
  return { sha: [...digest].map((v) => v.toString(16).padStart(2, '0')).join(''), cmds, doors: g.world.doors };
}

/** Every tile of a footprint. */
function tiles(x: number, y: number, w: number, h: number): [number, number][] {
  const out: [number, number][] = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out.push([x + i, y + j]);
  return out;
}

/** The first spot (x, y) in the zone where both orientations of `type` can be placed. */
function freeSpot(w: World, type: BuildingType, x0 = 0, y0 = 0): [number, number] {
  for (let y = y0; y < w.h; y++) for (let x = x0; x < w.w; x++) if (w.canPlace(type, x, y, false).ok && w.canPlace(type, x, y, true).ok) return [x, y];
  throw new Error(`no spot for ${type}`);
}

describe('turning buildings (orient.ts)', () => {
  it('only the turning types swap their footprint; the gate pair turns by its own type', () => {
    expect(ALL.filter((t) => BUILDINGS[t].turns).sort()).toEqual([...TURNING].sort());
    for (const t of ALL) {
      const d = BUILDINGS[t];
      expect(footprint(t, false)).toEqual([d.w, d.h]);
      expect(footprint(t, true)).toEqual(TURNING.includes(t) ? [d.h, d.w] : [d.w, d.h]);
    }
    expect(orientMode('gate')).toBe('gate');
    expect(orientMode('gatev')).toBe('gate');
    for (const t of ['tent', 'yurt', 'cabin', 'greenhouse', 'storage'] as BuildingType[]) expect(orientMode(t)).toBe('auto');
    for (const t of ['cookhouse', 'sawmill'] as BuildingType[]) expect(orientMode(t)).toBe('manual');
    for (const t of ['watchtower', 'campfire', 'wall', 'heater', 'lamp', 'mine', 'furnace', 'woodpile', 'larder', 'tradepost', 'meatrack'] as BuildingType[]) expect(orientMode(t)).toBe('none');
  });

  it('doors: as drawn, swapped to the other front face when flipped, the door tile first', () => {
    expect(doorOf('tent')).toEqual({ side: 'y', at: 0.5, enter: true });
    expect(doorOf('tent', true)?.side).toBe('x');
    expect(doorOf('cabin', true)?.side).toBe('y');
    expect(doorOf('sawmill')).toBeNull(); // an open platform
    expect(doorOf('watchtower')).toBeNull();
    expect(doorOf('storage')?.enter).toBe(false); // nobody goes in
    // A 2x2 door at the middle of its face: the front tile, then the back one.
    expect(doorTiles('tent', 10, 10)).toEqual([[11, 12], [10, 12]]);
    expect(doorTiles('tent', 10, 10, true)).toEqual([[12, 11], [12, 10]]);
    expect(doorTiles('cabin', 10, 10)).toEqual([[12, 11], [12, 10]]);
    expect(doorTiles('cabin', 10, 10, true)).toEqual([[11, 12], [10, 12]]);
    // The 3x2 cookhouse: its end door on +x; turned 2x3, on +y.
    expect(doorTiles('cookhouse', 10, 10)).toEqual([[13, 11], [13, 10]]);
    expect(doorTiles('cookhouse', 10, 10, true)).toEqual([[11, 13], [10, 13]]);
    // The storage's vault a third of the way along its +y face, then outward.
    expect(doorTiles('storage', 10, 10)).toEqual([[11, 13], [10, 13], [12, 13]]);
    expect(doorTiles('storage', 10, 10, true)).toEqual([[13, 11], [13, 10], [13, 12]]);
    // Flip is ignored for what does not turn.
    expect(doorTiles('watchtower', 10, 10, true)).toEqual([]);
    // A point of the building as drawn, and facings and screen offsets, mirrored with it.
    expect(local({ x: 10, y: 20 }, 1, 2)).toEqual([11, 22]);
    expect(local({ x: 10, y: 20, flip: true }, 1, 2)).toEqual([12, 21]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(mirrorDir)).toEqual([0, 7, 6, 5, 4, 3, 2, 1]);
    expect(mirrorPx([-16, -70], true)).toEqual([16, -70]);
    expect(mirrorPx([-16, -70], false)).toEqual([-16, -70]);
  });

  it('places and removes a flipped 2x3 lumber camp, and canPlace checks the flipped shape', () => {
    const g = new Game(1234, { scenario: 'settlement' });
    const w = g.world;
    const [x, y] = freeSpot(w, 'sawmill', 4, 4);
    const b = w.place('sawmill', x, y, true, true);
    expect([b.w, b.h, b.flip]).toEqual([2, 3, true]);
    for (const [tx, ty] of tiles(x, y, 2, 3)) expect(w.occAt(tx, ty)).toBe(b.id);
    expect(w.occAt(x + 2, y)).toBe(0); // the drawn shape's third column stays free
    w.remove(b.id);
    for (const [tx, ty] of tiles(x, y, 2, 3)) expect(w.occAt(tx, ty)).toBe(0);
    // Something on (x + 2, y) is in the drawn 3x2's way, not the turned 2x3's; on (x, y + 2) the other way round.
    const post = w.place('lamp', x + 2, y);
    expect(w.canPlace('sawmill', x, y, false)).toEqual({ ok: false, reason: 'Occupied' });
    expect(w.canPlace('sawmill', x, y, true).ok).toBe(true);
    w.remove(post.id);
    w.place('lamp', x, y + 2);
    expect(w.canPlace('sawmill', x, y, false).ok).toBe(true);
    expect(w.canPlace('sawmill', x, y, true)).toEqual({ ok: false, reason: 'Occupied' });
    // A type that does not turn ignores the flip.
    const t = w.place('watchtower', ...freeSpot(w, 'watchtower', 40, 40), true, true);
    expect([t.w, t.h, t.flip]).toEqual([2, 2, false]);
  });

  it('counts the forest round the flipped footprint\'s own middle', () => {
    // A spot where the half-tile shift of the middle decides: the lumber camp fits one way and not the other.
    const g = new Game(1234, { scenario: 'solo' });
    const w = g.world;
    let found = 0;
    for (let y = 0; y < w.h && !found; y++) for (let x = 0; x < w.w && !found; x++) {
      const a = w.canPlace('sawmill', x, y, false);
      const b = w.canPlace('sawmill', x, y, true);
      if (a.ok === b.ok || ![a.reason, b.reason].includes('Needs forest nearby')) continue;
      const [wa, ha] = footprint('sawmill', false);
      const [wb, hb] = footprint('sawmill', true);
      expect(w.treesNear(x + wa / 2, y + ha / 2, 7) >= 5).toBe(a.ok || a.reason !== 'Needs forest nearby');
      expect(w.treesNear(x + wb / 2, y + hb / 2, 7) >= 5).toBe(b.ok || b.reason !== 'Needs forest nearby');
      found++;
    }
    expect(found).toBe(1);
  });

  it("the 'place' command: flip turns what turns and is ignored on the rest", () => {
    const g = new Game(1234, { scenario: 'settlement' });
    const w = g.world;
    g.resources.wood = g.resources.cash = 1000;
    const saw = freeSpot(w, 'sawmill', 4, 4);
    g.issue({ t: 'place', b: 'sawmill', x: saw[0], y: saw[1], flip: true });
    g.step();
    const tower = freeSpot(w, 'watchtower', 40, 40);
    const wall = freeSpot(w, 'wall', 10, 44);
    g.issue({ t: 'place', b: 'watchtower', x: tower[0], y: tower[1], flip: true });
    g.issue({ t: 'place', b: 'wall', x: wall[0], y: wall[1], flip: true });
    g.step();
    const heater = freeSpot(w, 'heater', 46, 46);
    g.issue({ t: 'place', b: 'heater', x: heater[0], y: heater[1], flip: true });
    g.step();
    const at = (x: number, y: number) => w.buildingAt(x, y)!;
    expect([at(...saw).w, at(...saw).h, at(...saw).flip]).toEqual([2, 3, true]);
    for (const [p, t] of [[tower, 'watchtower'], [wall, 'wall'], [heater, 'heater']] as [[number, number], BuildingType][]) {
      const b = at(...p);
      expect([b.type, b.w, b.h, b.flip]).toEqual([t, BUILDINGS[t].w, BUILDINGS[t].h, false]);
    }
  });

  it('replays turned buildings exactly, and a place without flip is as drawn', () => {
    const run = (cmds: Command[]) => {
      const g = new Game(4321, { scenario: 'solo' });
      g.resources.wood = 500;
      g.resources.cash = 100;
      for (const c of cmds) g.issue(c);
      for (let i = 0; i < 600; i++) g.step();
      return {
        log: JSON.stringify(g.recorder.log),
        snap: JSON.stringify({
          t: g.time.toFixed(6), r: Object.values(g.resources).map((v) => v.toFixed(4)),
          s: g.survivors.map((s) => [s.x.toFixed(4), s.y.toFixed(4), s.health.toFixed(3), s.state, s.inside]),
          b: [...g.world.buildings.values()].map((b) => [b.type, b.x, b.y, b.w, b.h, !!b.flip, b.built, b.progress.toFixed(4)]),
        }),
      };
    };
    const turned: Command[] = [{ t: 'place', b: 'cookhouse', x: 24, y: 36, flip: true }, { t: 'place', b: 'tent', x: 36, y: 24, flip: true }];
    const a = run(turned);
    const b = run(turned);
    expect(a.snap).toBe(b.snap);
    expect(a.snap).toContain('["cookhouse",24,36,2,3,true');
    expect(a.log).toContain('"flip":true');
    // flip: false and no flip at all are the same game; the recorder keeps the command as it was given.
    const drawn = run([{ t: 'place', b: 'tent', x: 36, y: 24 }]);
    const explicit = run([{ t: 'place', b: 'tent', x: 36, y: 24, flip: false }]);
    expect(drawn.snap).toBe(explicit.snap);
    expect(drawn.snap).toContain('["tent",36,24,2,2,false');
    expect(drawn.log).not.toContain('flip');
  });

  it('leaves the settlement benchmark exactly as it was', async () => {
    const { sha, cmds, doors } = await settlementSha();
    expect(doors).toBe(false); // no door rules there
    expect(cmds.length).toBeGreaterThan(0);
    expect(cmds.every((c) => !('flip' in c))).toBe(true); // its script never turns anything
    // Measured before orientation existed (2026-12-01, the same snapshot as the rotation study's probe).
    expect(sha).toBe('9fc8f89553ec112428236ac1f0735d0b516f00b7e4dbb515d38008992c0b3bdc');
  });
});

describe('doors in the campaign', () => {
  it('a home needs a walkable tile outside its door: refused facing a wall, fine turned; the settlement does not mind', () => {
    for (const scenario of ['solo', 'settlement'] as const) {
      const g = new Game(1234, { scenario });
      const w = g.world;
      expect(w.doors).toBe(scenario === 'solo');
      const [x, y] = [36, 22];
      expect(w.canPlace('tent', x, y, false).ok).toBe(true);
      // A palisade right along the tent's +y face, where its door is as drawn.
      w.place('wall', x, y + 2);
      w.place('wall', x + 1, y + 2);
      const drawn = w.canPlace('tent', x, y, false);
      const turned = w.canPlace('tent', x, y, true);
      if (scenario === 'solo') expect(drawn).toEqual({ ok: false, reason: 'Door blocked: turn it (R)' });
      else expect(drawn.ok).toBe(true);
      expect(turned.ok).toBe(true);
      // The storage's door is for looks: nobody goes in, so it may face a wall.
      const [sx, sy] = freeSpot(w, 'storage', 24, 12);
      for (const [tx, ty] of doorTiles('storage', sx, sy)) w.place('wall', tx, ty);
      expect(w.canPlace('storage', sx, sy, false).ok).toBe(true);
    }
  });

  /** A villager living in a tent at (36, 22), standing behind it (the tent's back, away from its door). */
  function home(scenario: 'solo' | 'settlement', flip = false) {
    const g = new Game(1234, { scenario });
    const w = g.world;
    const peek = g as unknown as { spawnSurvivor(x: number, y: number): Survivor; updateSurvivor(s: Survivor, hour: number): void; leaveBuilding(s: Survivor): void };
    const tent = w.place('tent', 36, 22, true, flip);
    const s = peek.spawnSurvivor(36.5, 20.5);
    s.homeId = tent.id;
    /** Night: walk home and go in; returns the tile they went in from. */
    const goHome = (): [number, number] | null => {
      for (let i = 0; i < 2000; i++) {
        const at: [number, number] = [Math.floor(s.x), Math.floor(s.y)];
        peek.updateSurvivor(s, 23);
        if (s.inside === tent.id) return at;
      }
      return null;
    };
    return { g, w, s, tent, goHome, leave: () => peek.leaveBuilding(s) };
  }
  const has = (list: [number, number][], t: [number, number] | null) => !!t && list.some(([x, y]) => x === t[0] && y === t[1]);

  it('villagers go in at the door and come out on the door tile', () => {
    for (const flip of [false, true]) {
      const { s, tent, goHome, leave } = home('solo', flip);
      const doors = doorTilesOf(tent);
      expect(doors.length).toBe(2);
      const from = goHome();
      expect(has(doors, from), `went in from ${from} (doors ${JSON.stringify(doors)})`).toBe(true);
      leave();
      expect([s.x, s.y]).toEqual([doors[0][0] + 0.5, doors[0][1] + 0.5]);
    }
  });

  it('a door walled in after building: in and out by any side instead', () => {
    const { w, s, tent, goHome, leave } = home('solo');
    for (const [x, y] of doorTilesOf(tent)) w.place('wall', x, y);
    const from = goHome();
    expect(from).not.toBeNull(); // still gets in
    expect(has(doorTilesOf(tent), from)).toBe(false);
    leave();
    expect([s.x, s.y]).toEqual([36.5, 21.5]); // the first walkable tile round it, behind
  });

  it('the settlement keeps any side: in by the nearest, out behind', () => {
    const { s, tent, goHome, leave } = home('settlement');
    const from = goHome();
    expect(from).not.toBeNull();
    expect(has(doorTilesOf(tent), from)).toBe(false); // it stood behind the tent, and went in there
    leave();
    expect([s.x, s.y]).toEqual([36.5, 21.5]);
  });
});

describe('placing: the orientation the ghost takes by itself (UI)', () => {
  it('a square home turns its door toward the furnace, never onto a blocked side, and keeps its choice on the diagonal', () => {
    const g = new Game(1234, { scenario: 'solo' });
    const w = g.world;
    const f = w.furnace()!;
    expect([f.x, f.y]).toEqual([31, 31]);
    // Left of the furnace on screen (x - y smaller): the +x face looks at it, so the tent (door +y as drawn) turns.
    expect(autoFlip(w, 'tent', 24, 32, null)).toBe(true);
    expect(doorOf('tent', true)!.side).toBe('x');
    // Right of it on screen: the +y face looks at it, as drawn.
    expect(autoFlip(w, 'tent', 32, 24, null)).toBe(false);
    // The cabin's door is on +x as drawn, so it is the other way round.
    expect(autoFlip(w, 'cabin', 24, 32, null)).toBe(false);
    expect(autoFlip(w, 'cabin', 32, 24, null)).toBe(true);
    // On the diagonal (inside the band) it keeps what it had.
    expect(autoFlip(w, 'tent', 24, 24, true)).toBe(true);
    expect(autoFlip(w, 'tent', 24, 24, false)).toBe(false);
    expect(autoFlip(w, 'tent', 24, 24, null)).toBe(false);
    // A palisade along the face it would take: the other face instead.
    w.place('wall', 32, 26);
    w.place('wall', 33, 26);
    expect(autoFlip(w, 'tent', 32, 24, null)).toBe(true);
    // Both faces blocked: its choice stands (and canPlace says why it cannot go there).
    w.place('wall', 34, 24);
    w.place('wall', 34, 25);
    expect(autoFlip(w, 'tent', 32, 24, null)).toBe(false);
    expect(w.canPlace('tent', 32, 24, false).reason).toBe('Door blocked: turn it (R)');
    // What does not turn automatically keeps what it was given (the 3x2s are turned by hand).
    expect(autoFlip(w, 'cookhouse', 24, 32, true)).toBe(true);
    expect(autoFlip(w, 'cookhouse', 24, 32, null)).toBe(false);
    expect(autoFlip(w, 'watchtower', 24, 32, true)).toBe(false);
  });

  it('a gate takes the way of the palisade it closes', () => {
    const g = new Game(1234, { scenario: 'solo' });
    const w = g.world;
    // A two-tile gap in a palisade along x (y = 20), the cursor in the middle of the gap.
    for (const x of [20, 21, 22, 25, 26]) w.place('wall', x, 20);
    expect(autoGate(w, 24.0, 20.5, 'gatev')).toBe('gate');
    expect(anchorAt('gate', false, 24.0, 20.5)).toEqual([23, 20]); // the gate fills the gap
    // The same in a palisade along y (x = 20).
    for (const y of [40, 41, 44, 45]) w.place('wall', 20, y);
    expect(autoGate(w, 20.5, 43.0, 'gate')).toBe('gatev');
    expect(anchorAt('gatev', false, 20.5, 43.0)).toEqual([20, 42]);
    // Nothing round it: as it was.
    expect(autoGate(w, 50.5, 50.5, 'gate')).toBe('gate');
    expect(autoGate(w, 50.5, 50.5, 'gatev')).toBe('gatev');
  });

  it('the anchor centres the footprint, as drawn or turned, on the cursor', () => {
    expect(anchorAt('cookhouse', false, 10.2, 10.2)).toEqual([9, 9]);
    expect(anchorAt('cookhouse', true, 10.2, 10.2)).toEqual([9, 9]);
    expect(anchorAt('cookhouse', false, 10.7, 10.2)).toEqual([9, 9]);
    expect(anchorAt('cookhouse', true, 10.7, 10.2)).toEqual([10, 9]);
    expect(anchorAt('sawmill', false, 7.5, 7.5)).toEqual([6, 7]);
    expect(anchorAt('sawmill', true, 7.5, 7.5)).toEqual([7, 6]);
    // Its middle is never more than half a tile off the cursor, either way round: R recomputes the ghost from the
    // cursor (main.ts), so turning back and forth never creeps.
    for (const t of ['cookhouse', 'sawmill', 'tent', 'storage', 'gate', 'gatev'] as BuildingType[])
      for (const flip of [false, true])
        for (let k = 0; k < 40; k++) {
          const tx = 5 + k * 0.37, ty = 9 - k * 0.23;
          const [x, y] = anchorAt(t, flip, tx, ty);
          const [w, h] = footprint(t, flip);
          expect(Math.abs(x + w / 2 - tx)).toBeLessThanOrEqual(0.5);
          expect(Math.abs(y + h / 2 - ty)).toBeLessThanOrEqual(0.5);
        }
  });
});

describe('bodies of turned buildings', () => {
  const T = (p: Part): Part => ('round' in p ? { round: [p.round[1], p.round[0], p.round[2]] } : 'box' in p ? { box: [p.box[1], p.box[0], p.box[3], p.box[2]] } : { poly: p.poly.map(([x, y]) => [y, x] as [number, number]) });

  it('bodyOf transposes a flipped building\'s body, once, and leaves the rest alone', () => {
    for (const t of ALL) {
      const body = BODIES[t];
      if (!body) { expect(bodyOf({ type: t, flip: true })).toBeUndefined(); continue; }
      expect(bodyOf({ type: t })).toBe(body);
      expect(bodyOf({ type: t, flip: false })).toBe(body);
      const f = bodyOf({ type: t, flip: true })!;
      if (!TURNING.includes(t)) { expect(f).toBe(body); continue; }
      expect(f.parts).toEqual(body.parts.map(T));
      expect(f.height).toBe(body.height);
      expect(bodyOf({ type: t, flip: true })).toBe(f); // made once
      const [x0, y0, x1, y1] = bodyBox(t, 10, 20)!;
      const [fx0, fy0, fx1, fy1] = bodyBox(t, 10, 20, true)!;
      expect([fx0 - 10, fy0 - 20, fx1 - 10, fy1 - 20].map((v) => +v.toFixed(9))).toEqual([y0 - 20, x0 - 10, y1 - 20, x1 - 10].map((v) => +v.toFixed(9)));
    }
  });

  it('the hero bumps into a turned cookhouse where it stands turned', () => {
    const g = new Game(1234, { scenario: 'solo' });
    const b: Building = g.world.place('cookhouse', 24, 36, true, true);
    const peek = g as unknown as { heroOverlap(x: number, y: number, r: number): number };
    const drawn = BODIES.cookhouse!.parts;
    const turned = bodyOf(b)!.parts;
    const r = 0.28;
    const into = (parts: Part[], u: number, v: number) => Math.max(0, ...parts.map((p) => { const q = pushOut(b.x + u, b.y + v, r, p, b.x, b.y); return q ? Math.hypot(q[0] - b.x - u, q[1] - b.y - v) : 0; }));
    // Points round it inside one shape (turned, or as it would stand drawn) and well clear of the other.
    let onlyTurned: [number, number] | null = null;
    let onlyDrawn: [number, number] | null = null;
    for (let v = 0.05; v < 3 && !(onlyTurned && onlyDrawn); v += 0.1) for (let u = 0.05; u < 3; u += 0.1) {
      if (!onlyTurned && into(turned, u, v) > 0.15 && into(drawn, u, v) === 0) onlyTurned = [u, v];
      if (!onlyDrawn && into(drawn, u, v) > 0.15 && into(turned, u, v) === 0) onlyDrawn = [u, v];
    }
    expect(onlyTurned).not.toBeNull();
    expect(onlyDrawn).not.toBeNull();
    expect(peek.heroOverlap(b.x + onlyTurned![0], b.y + onlyTurned![1], r)).toBeGreaterThan(0.15);
    expect(peek.heroOverlap(b.x + onlyDrawn![0], b.y + onlyDrawn![1], r)).toBe(0);
  });
});

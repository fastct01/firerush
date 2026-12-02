import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { ANIMALS, BUILDINGS, CAMPAIGN, HERO, HUNT, STOCKPILE_BOOST, Terrain, WEAPONS, axeDamage, killsForLevel, lullAfter, type WeaponId } from '../src/game/config';
import { MOBS, mobAt } from '../src/game/mobs';
import { planWave } from '../src/game/waves';
import { maxHp } from '../src/game/world';
import { Game, dirOf } from '../src/game/game';
import { weatherAt, COLD_FRONTS } from '../src/game/weather';
import { CpuHeatSolver } from '../src/sim/cpuSolver';
import { resolvePlacement } from '../src/perf/benchmark';

/** Headless game loop with the CPU solver (what the benchmark does, minus rendering). */
function simulate(seed: number, ticks: number, script: (g: Game) => void, scenario: 'solo' | 'settlement' = 'settlement'): Game {
  const g = new Game(seed, { scenario });
  const q = 1;
  const s = new CpuHeatSolver(g.world.w * q, g.world.h * q);
  s.setParams(g.buildHeatParams(q));
  s.reset(g.weather.ambient);
  for (let i = 0; i < ticks; i++) {
    if (i === 3) script(g);
    if (g.paramsDirty) s.setParams(g.buildHeatParams(q));
    s.step(0.25, g.heatUniforms(q));
    const req = g.probeRequest(q);
    s.probe(req.points, req.targets.length);
    for (const r of s.poll()) g.applyProbes(req.targets, r.values);
    g.step();
  }
  return g;
}

function snapshot(g: Game): string {
  return JSON.stringify({
    t: g.time.toFixed(6), r: Object.values(g.resources).map((v) => v.toFixed(4)),
    s: g.survivors.map((s) => [s.x.toFixed(4), s.y.toFixed(4), s.cold.toFixed(3), s.health.toFixed(3), s.state]),
    b: [...g.world.buildings.values()].map((b) => [b.type, b.x, b.y, b.workers.length]),
  });
}

describe('game', () => {
  it('rng is deterministic per seed', () => {
    const a = new Rng(42), b = new Rng(42), c = new Rng(43);
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(xs);
  });

  it('a seed plus a command list replays to an identical state', () => {
    const script = (g: Game) => {
      const p = resolvePlacement(g.world, 'mine', 43, 15)!;
      g.issue({ t: 'place', b: 'mine', x: p[0], y: p[1] });
      g.issue({ t: 'furnace', level: 4 });
    };
    const a = simulate(99, 900, script);
    const b = simulate(99, 900, script);
    expect(snapshot(a)).toBe(snapshot(b));
    expect(a.recorder.log.length).toBe(2);
  });

  it('enforces placement rules', () => {
    const g = new Game(1234, { scenario: 'settlement' });
    const w = g.world;
    let coal: [number, number] | null = null;
    let snow: [number, number] | null = null;
    for (let y = 0; y < w.h && !(coal && snow); y++)
      for (let x = 0; x < w.w; x++) {
        if (!coal && w.terrainAt(x, y) === Terrain.Coal) coal = [x, y];
        if (!snow && w.canPlace('tent', x, y).ok) snow = [x, y];
      }
    expect(w.canPlace('mine', 31, 31).ok).toBe(false); // furnace
    expect(coal).not.toBeNull();
    expect(resolvePlacement(w, 'mine', coal![0], coal![1])).not.toBeNull();
    expect(snow).not.toBeNull();
    expect(w.canPlace('mine', snow![0], snow![1]).reason).toBe('Must be on a coal seam');
    expect(w.canPlace('tent', -40, 10).ok).toBe(false); // the wilderness is for exploring, not building
  });

  it('the furnace burns coal and goes out without it', () => {
    const g = simulate(5, 200, (g) => { g.resources.coal = 1; g.issue({ t: 'furnace', level: 5 }); });
    expect(g.resources.coal).toBe(0);
    expect(g.coalAvailable).toBe(false);
  });

  it('workers produce resources and survivors eat', () => {
    const g = simulate(5, 1800, () => {});
    expect(g.produced.food).toBeGreaterThan(0); // cookhouse is staffed at start
    expect(g.events.some((e) => e.text.includes('furnace is lit'))).toBe(true);
  });

  it('survivors in a cold field get frostbite during a cold front', () => {
    const g = simulate(11, 1200, (g) => { g.time = COLD_FRONTS[0].start + 0.2; g.issue({ t: 'furnace', level: 0 }); });
    expect(g.alive.some((s) => s.cold > 50 || s.sick)).toBe(true);
  });

  it('weather gets colder over time and cold fronts strengthen the wind', () => {
    const f = COLD_FRONTS[1];
    const mid = (f.start + f.end) / 2;
    const during = weatherAt(mid);
    const before = weatherAt(f.start - 1);
    expect(during.ambient).toBeLessThan(before.ambient - 10);
    expect(during.windMul).toBeGreaterThan(before.windMul * 1.5);
    expect(during.front?.name).toBe(f.name);
    expect(weatherAt(25.5).ambient).toBeLessThan(weatherAt(1.5).ambient);
  });

  describe('solo start', () => {
    it('starts with five survivors at an abandoned camp with a cold furnace', () => {
      const g = new Game(1234);
      expect(g.alive.length).toBe(CAMPAIGN.survivors);
      expect(g.hero?.id).toBe(g.controlledId);
      expect([...g.world.buildings.values()].map((b) => b.type)).toEqual(['furnace', 'woodpile', 'larder', 'tradepost']);
      expect(g.furnaceLit).toBe(false);
      expect(g.daysToSurvive).toBe(7);
    });

    it('starts with no resources at all', () => {
      const g = new Game(1234);
      expect(Object.values(g.resources)).toEqual([0, 0, 0, 0, 0]);
    });

    it('every kill in the campaign gives exactly one piece of meat, but the settlement scenario keeps the full amounts', () => {
      // Always +1 meat since 2026-11-30 (the user); it was a coin flip. meatOdds still sets the odds.
      const solo = new Game(1234);
      expect(CAMPAIGN.meatChance).toBe(1);
      for (let i = 0; i < 400; i++) {
        const full = [ANIMALS.hare.food, MOBS.wolf.meat, MOBS.bear.meat, HERO.deerFood][i % 4];
        expect(solo.meatFrom(full)).toBe(1); // one piece, whatever the animal
      }
      solo.meatOdds = 1;
      expect(solo.meatFrom(MOBS.bear.meat)).toBe(1);
      solo.meatOdds = 0;
      expect(solo.meatFrom(MOBS.bear.meat)).toBe(0);
      const bench = new Game(1234, { scenario: 'settlement' });
      expect(bench.meatFrom(HERO.deerFood)).toBe(HERO.deerFood);
      expect(bench.meatFrom(MOBS.bear.meat)).toBe(MOBS.bear.meat);
    });

    it('the villager walks with input and chops a tree for wood', () => {
      const g = new Game(1234);
      const hero = g.hero!;
      const w = g.world;
      // Find the nearest tree and stand next to it.
      let best: [number, number] = [0, 0], bestD = Infinity;
      for (let y = -10; y < 80; y++) for (let x = -10; x < 80; x++) if (w.treeAt(x, y)) {
        const d = Math.hypot(x + 0.5 - hero.x, y + 0.5 - hero.y);
        if (d < bestD) { bestD = d; best = [x, y]; }
      }
      g.issue({ t: 'goto', x: best[0] + 0.5, y: best[1] + 0.5 });
      const wood0 = g.resources.wood;
      expect(g.treeWood).toBe(CAMPAIGN.treeWood); // a campaign tree gives more than the settlement's
      expect(CAMPAIGN.treeWood).toBeGreaterThan(HERO.treeWood);
      for (let i = 0; i < 1200 && g.produced.wood < g.treeWood; i++) g.step();
      expect(g.produced.wood).toBeGreaterThanOrEqual(g.treeWood);
      expect(g.resources.wood).toBeGreaterThan(wood0 - 3); // campfire burnt a little
      expect(w.treeAt(best[0], best[1])).toBe(0); // the tree fell…
      expect(w.stumpAt(best[0], best[1])).toBe(1); // …leaving a stump
    });

    it('one press of E next to a tree starts the chopping, which carries on after the key is let go, until you walk off', () => {
      const g = new Game(1234);
      g.raid.at = Infinity; // no attack during the test
      const hero = g.hero!;
      const w = g.world;
      // Stand on an open tile right beside the nearest tree.
      let spot: [number, number] | null = null, bestD = Infinity;
      for (let y = -10; y < 80; y++) for (let x = -10; x < 80; x++) if (w.treeAt(x, y) && w.passable(x + 1, y) && !w.treeAt(x + 1, y)) {
        const d = Math.hypot(x + 0.5 - hero.x, y + 0.5 - hero.y);
        if (d < bestD) { bestD = d; spot = [x + 1, y]; }
      }
      hero.x = spot![0] + 0.5; hero.y = spot![1] + 0.5;
      // A tap: pressed for one tick, then let go.
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      g.step();
      g.issue({ t: 'input', mx: 0, my: 0, act: false });
      for (let i = 0; i < 200 && hero.woodStack < 2; i++) g.step();
      expect(hero.woodStack).toBe(2);
      expect(hero.state).toBe('working');
      // Walking off stops it, and standing still again does not start it by itself.
      g.issue({ t: 'input', mx: 1, my: 0, act: false });
      g.step();
      g.issue({ t: 'input', mx: 0, my: 0, act: false });
      const stack = hero.woodStack;
      for (let i = 0; i < 200; i++) g.step();
      expect(hero.state).not.toBe('working');
      expect(hero.woodStack).toBe(stack);
    });

    it('E with nothing in reach still swings the axe: once for a tap, on and on while held', () => {
      const g = new Game(1234);
      g.raid.at = Infinity; // no attack during the test
      const hero = g.hero!;
      // Out in the open: nothing to work on.
      expect(g.findWork(hero)).toBeNull();
      const swing = Math.round(g.chopSeconds * 20);
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      g.step();
      g.issue({ t: 'input', mx: 0, my: 0, act: false });
      expect(hero.state).toBe('working');
      expect(hero.task).toBe('Swinging');
      g.fx.length = 0;
      for (let i = 0; i < swing + 2; i++) g.step();
      expect(g.fx.filter((f) => f.kind === 'swing').length).toBe(1); // one whoosh
      expect(hero.state).not.toBe('working'); // the swing finished, and that was all
      expect(hero.task).toBe('');
      // Held, it keeps going: three swings' worth of time, three whooshes.
      g.fx.length = 0;
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      for (let i = 0; i < swing * 3; i++) g.step();
      expect(hero.task).toBe('Swinging');
      expect(g.fx.filter((f) => f.kind === 'swing').length).toBe(3);
    });

    it('a placed building stands at once in the campaign: nobody walks over to build it', () => {
      const g = new Game(1234);
      g.resources.wood = 100;
      const hero = g.hero!;
      const x = Math.floor(hero.x) + 1, y = Math.floor(hero.y) + 1;
      const p = resolvePlacement(g.world, 'tent', x, y)!;
      g.issue({ t: 'place', b: 'tent', x: p[0], y: p[1] });
      g.step();
      const tent = [...g.world.buildings.values()].find((b) => b.type === 'tent')!;
      expect(tent.built).toBe(true);
      expect(g.sites.length).toBe(0);
      expect(g.resources.wood).toBe(100 - (BUILDINGS.tent.cost.wood ?? 0));
      expect(g.fx.some((f) => f.kind === 'built')).toBe(true); // the sound and the snow ring of it going up
      expect(g.housing).toBe(4);
      expect(g.hero!.homeId).toBe(tent.id);
    });

    it('control can be switched and the controlled villager is never auto-assigned a job', () => {
      const g = simulate(3, 5, () => {}, 'settlement');
      const target = g.alive[4];
      g.issue({ t: 'control', id: target.id });
      g.step();
      expect(g.controlledId).toBe(target.id);
      expect(g.hero!.jobId).toBe(0);
    });
  });

  describe('endless world', () => {
    it('is generated lazily, the same for any visiting order, and differs per seed', () => {
      const a = new Game(77).world;
      const b = new Game(77).world;
      const c = new Game(78).world;
      // Visit chunks in different orders.
      const sample = (w: typeof a, pts: [number, number][]) => pts.map(([x, y]) => `${w.terrainAt(x, y)}${w.treeAt(x, y)}`).join('');
      const pts: [number, number][] = [[500, -300], [-1200, 40], [3, 3], [-64, -64], [999, 999]];
      const fwd = sample(a, pts);
      const rev = sample(b, [...pts].reverse()).split('').reduce((acc, _, i, arr) => (i % 2 ? acc : [arr[i] + arr[i + 1], ...acc]), [] as string[]).join('');
      expect(rev).toBe(fwd);
      let diff = 0;
      for (let i = 0; i < 400; i++) if (a.treeAt(200 + i, -100) !== c.treeAt(200 + i, -100)) diff++;
      expect(diff).toBeGreaterThan(0);
    });

    it('has forests, frozen lakes, mountains and coal out in the wild', () => {
      const w = new Game(1234).world;
      const seen = new Set<number>();
      let trees = 0;
      for (let y = -200; y < 200; y += 2) for (let x = -200; x < 200; x += 2) { seen.add(w.terrainAt(x, y)); if (w.treeAt(x, y)) trees++; }
      expect(seen.has(Terrain.Ice)).toBe(true);
      expect(seen.has(Terrain.Rock)).toBe(true);
      expect(seen.has(Terrain.Coal)).toBe(true);
      expect(trees).toBeGreaterThan(1000);
      expect(w.chunkCount).toBeGreaterThan(600);
    });

    it('keeps the starting clearing open and walkable', () => {
      const w = new Game(1234).world;
      for (let y = 26; y < 40; y++) for (let x = 26; x < 40; x++) {
        expect(w.treeAt(x, y)).toBe(0);
        if (!w.occAt(x, y)) expect(w.passable(x, y)).toBe(true);
      }
    });

    it('the villager can walk far out into the wilderness and keeps leaving tracks', () => {
      const g = new Game(1234);
      const h = g.hero!;
      // Pick a walkable spot well outside the settlement zone and path there (mountains are in the way).
      let target: [number, number] | null = null;
      for (let d = 0; d < 30 && !target; d++) for (const [x, y] of [[-14 - d, 36], [80 + d, 36], [33, 80 + d], [33, -14 - d]] as [number, number][]) {
        if (!target && g.world.passable(x, y)) target = [x, y];
      }
      g.issue({ t: 'goto', x: target![0] + 0.5, y: target![1] + 0.5 });
      for (let i = 0; i < 20 * 70; i++) g.step(); // 70 s
      expect(Math.hypot(h.x - 33, h.y - 36)).toBeGreaterThan(25);
      expect(g.world.inZone(Math.floor(h.x), Math.floor(h.y))).toBe(false);
      expect(h.temp).toBe(g.weather.ambient); // outside the simulated zone: outside air
      expect(g.trails.sample(h.x, h.y) + g.trails.activeChunks).toBeGreaterThan(0);
    });
  });

  describe('asset-pack features', () => {
    it('maps world directions onto the 8 sheet rows (S, SW, W, NW, N, NE, E, SE)', () => {
      expect(dirOf(1, 1)).toBe(0); // straight down the screen
      expect(dirOf(0, 1)).toBe(1); // +y runs down-left
      expect(dirOf(-1, 1)).toBe(2);
      expect(dirOf(-1, 0)).toBe(3);
      expect(dirOf(-1, -1)).toBe(4);
      expect(dirOf(0, -1)).toBe(5);
      expect(dirOf(1, -1)).toBe(6);
      expect(dirOf(1, 0)).toBe(7); // +x runs down-right
    });

    it('running is faster, uses stamina, and leaves you winded until it recovers', () => {
      const walk = new Game(1234);
      const run = new Game(1234);
      walk.issue({ t: 'input', mx: 1, my: 0, act: false });
      run.issue({ t: 'input', mx: 1, my: 0, act: false, run: true });
      const x0 = walk.hero!.x;
      for (let i = 0; i < 40; i++) { walk.step(); run.step(); }
      expect(run.hero!.x - x0).toBeGreaterThan((walk.hero!.x - x0) * 1.4);
      expect(run.hero!.stamina).toBeLessThan(100);
      expect(walk.hero!.stamina).toBe(100);
      for (let i = 0; i < 400 && !run.hero!.winded; i++) run.step();
      expect(run.hero!.winded).toBe(true);
      run.step();
      expect(run.hero!.running).toBe(false); // out of breath: walking only
      run.issue({ t: 'input', mx: 0, my: 0, act: false });
      for (let i = 0; i < 100; i++) run.step();
      expect(run.hero!.winded).toBe(false);
    });

    it('chopped wood is carried as a stack and only stored once dropped at the wood pallet', () => {
      const g = new Game(1234);
      const hero = g.hero!;
      const w = g.world;
      const pallet = [...w.buildings.values()].find((b) => b.type === 'woodpile')!;
      let best: [number, number] = [0, 0], bestD = Infinity;
      for (let y = -10; y < 80; y++) for (let x = -10; x < 80; x++) if (w.treeAt(x, y)) {
        const d = Math.hypot(x + 0.5 - hero.x, y + 0.5 - hero.y);
        if (d < bestD) { bestD = d; best = [x, y]; }
      }
      g.issue({ t: 'goto', x: best[0] + 0.5, y: best[1] + 0.5 });
      for (let i = 0; i < 1200 && hero.woodStack < 3; i++) g.step();
      expect(hero.woodStack).toBe(3);
      const stored = g.resources.wood;
      for (let i = 0; i < 20; i++) g.step();
      expect(g.resources.wood).toBeLessThanOrEqual(stored); // carrying it does not store it
      g.fx.length = 0;
      g.issue({ t: 'input', mx: 0, my: 0, act: false });
      g.issue({ t: 'goto', x: pallet.x + 1, y: pallet.y + 1 });
      for (let i = 0; i < 1500 && hero.woodStack > 0; i++) g.step();
      expect(hero.woodStack).toBe(0);
      expect(g.fx.some((f) => f.kind === 'deposit' && f.gain === '+3 wood')).toBe(true);
    });

    it('meat from a hunt is dropped raw at the Meat Larder, cooked by the lit furnace by itself, and collected by tapping the furnace', () => {
      const g = new Game(1234);
      g.raid.at = Infinity; // no attack during the test
      g.resources.wood = 30; // the campaign starts with nothing, and the furnace needs fuel to light
      g.meatOdds = 1; // this deer drops its piece
      const deerMeat = 1;
      const hero = g.hero!;
      const larder = [...g.world.buildings.values()].find((b) => b.type === 'larder')!;
      const deer = g.deer[0];
      deer.x = deer.tx = hero.x + 0.8; deer.y = deer.ty = hero.y; deer.wait = 99;
      const food0 = g.resources.food;
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      for (let i = 0; i < 200 && hero.meatStack === 0; i++) g.step();
      expect(hero.meatStack).toBe(deerMeat);
      expect(g.resources.food).toBe(food0);
      g.fx.length = 0;
      g.issue({ t: 'input', mx: 0, my: 0, act: false });
      // Dropped at the larder it is raw meat, fire or no fire; a cold furnace cooks nothing.
      g.issue({ t: 'goto', x: larder.x + 1, y: larder.y + 1 });
      for (let i = 0; i < 1500 && hero.meatStack > 0; i++) g.step();
      expect(hero.meatStack).toBe(0);
      expect(g.raw).toBe(deerMeat);
      expect(g.fx.some((f) => f.kind === 'deposit' && f.gain === `+${deerMeat} meat`)).toBe(true);
      for (let i = 0; i < 200; i++) g.step();
      expect(g.furnaceLit).toBe(false);
      expect([g.raw, g.grill, g.cooked]).toEqual([deerMeat, 0, 0]);
      expect(g.resources.food).toBe(food0);

      // Lit, the furnace cooks it by itself, a piece at a time. Cooked pieces wait on the furnace,
      // never more than it holds, and they are not food until they are collected.
      g.raw = 10; // a few more kills: more than the furnace holds
      hero.hunger = 0; // (a hungry hero would eat the first piece: see below)
      g.issue({ t: 'furnace', level: 1 });
      let most = 0;
      for (let i = 0; i < 20 * 20; i++) { g.step(); most = Math.max(most, g.grill); }
      expect(g.grillCap).toBe(CAMPAIGN.grill.batch);
      expect(most).toBe(g.grillCap);
      expect([g.raw, g.grill, g.cooked]).toEqual([10 - g.grillCap, g.grillCap, g.grillCap]);
      expect(g.cooking).toBe(false); // the furnace is full: it waits for you
      expect(g.resources.food).toBe(food0);

      // Tapping the furnace takes the cooked meat into the food store, and the cooking goes on.
      g.issue({ t: 'collect' });
      g.step();
      expect(g.resources.food).toBe(food0 + g.grillCap);
      expect(g.grill).toBe(0);
      expect(g.fx.some((f) => f.kind === 'yield' && f.gain === `+${CAMPAIGN.grill.batch} cooked meat`)).toBe(true);
      for (let i = 0; i < 20 * 20 && g.raw > 0; i++) g.step();
      expect([g.raw, g.grill, g.cooked]).toEqual([0, 10 - CAMPAIGN.grill.batch, 10]);
      g.issue({ t: 'collect' });
      g.step();
      expect(g.resources.food).toBe(food0 + 10);

      // With nothing on the furnace, collecting does nothing; and whoever missed a meal eats the next piece off the fire.
      g.issue({ t: 'collect' });
      g.step();
      expect(g.resources.food).toBe(food0 + 10);
      g.raw = 1;
      hero.hunger = 1;
      for (let i = 0; i < 20 * 5 && g.raw > 0; i++) g.step();
      expect([hero.hunger, g.grill, g.raw]).toEqual([0, 0, 0]);

      // A full food store leaves the cooked meat on the furnace.
      g.raw = 2;
      for (let i = 0; i < 20 * 5 && g.raw > 0; i++) g.step();
      g.resources.food = g.capacity('food');
      g.issue({ t: 'collect' });
      g.step();
      expect(g.grill).toBe(2);
      expect(g.resources.food).toBe(g.capacity('food'));
    });

    it('the Meat Larder can be upgraded: it stores more food and the fire cooks more at once', () => {
      const g = new Game(1234);
      const larder = [...g.world.buildings.values()].find((b) => b.type === 'larder')!;
      const food = g.capacity('food');
      expect(g.grillCap).toBe(CAMPAIGN.grill.batch);
      const cost = g.upgradeCost(larder)!;
      expect(cost.wood).toBeGreaterThanOrEqual(20); // priced as a real upgrade, not off its 4-wood build cost
      g.resources.wood = 100;
      g.resources.cash = 100;
      g.issue({ t: 'upgrade', id: larder.id });
      g.step();
      expect(larder.level).toBe(2);
      expect(g.capacity('food')).toBe(food + CAMPAIGN.larderBonus);
      expect(g.grillCap).toBe(CAMPAIGN.grill.batch + CAMPAIGN.grill.perLarderLevel);
    });

    it('a stockpile speeds up matching workplaces nearby', () => {
      const g = new Game(1234, { scenario: 'settlement' });
      const w = g.world;
      const cook = [...w.buildings.values()].find((b) => b.type === 'cookhouse')!;
      expect(g.boostOf(cook)).toBe(1);
      const p = resolvePlacement(w, 'woodpile', cook.x, cook.y - 3)!;
      w.place('woodpile', p[0], p[1]);
      expect(g.boostOf(cook)).toBe(1); // wood is no use to the cooks
      const q = resolvePlacement(w, 'larder', cook.x + 4, cook.y)!;
      w.place('larder', q[0], q[1]);
      expect(g.boostOf(cook)).toBe(STOCKPILE_BOOST);
    });

    it('gates and stockpiles can be walked through, palisades cannot', () => {
      const w = new Game(1234, { scenario: 'settlement' }).world;
      const gate = w.place('gate', 28, 22);
      const wall = w.place('wall', 30, 22);
      const pile = w.place('tradepost', 40, 40);
      expect(w.passable(gate.x, gate.y)).toBe(true);
      expect(w.passable(gate.x + 1, gate.y)).toBe(true);
      expect(w.passable(wall.x, wall.y)).toBe(false);
      expect(w.passable(pile.x + 1, pile.y + 1)).toBe(true);
    });

    it('fires and watchtowers keep predators away; the settlement scenario has no wildlife but deer', () => {
      const g = new Game(1234);
      const fire = g.world.furnace()!;
      expect(g.isSafe(fire.x + 1.5, fire.y + 4)).toBe(false); // the furnace is not lit yet
      g.resources.wood = 50;
      g.issue({ t: 'furnace', level: 2 });
      g.step();
      expect(g.furnaceLit).toBe(true);
      expect(g.isSafe(fire.x + 1.5, fire.y + 4)).toBe(true);
      expect(g.isSafe(fire.x + 20, fire.y)).toBe(false);
      g.resources.wood = 0;
      g.step();
      expect(g.woodAvailable).toBe(false);
      expect(g.isSafe(fire.x + 1.5, fire.y + 4)).toBe(false); // a dead fire protects nobody
      const tower = g.world.place('watchtower', 10, 40);
      expect(g.isSafe(tower.x + 1, tower.y + 9)).toBe(true);

      const s = simulate(4, 400, () => {}, 'settlement');
      expect(s.animals.length).toBe(0);
    });

    it('a bear at the camp can be killed with the axe, for meat and a kill towards the next level, but no bounty: only the big ones pay', () => {
      const g = new Game(1234);
      for (let i = 0; i < 100; i++) g.step();
      expect(g.animals.some((a) => a.kind === 'hare')).toBe(true);
      expect(g.animals.some((a) => a.kind !== 'hare')).toBe(false); // the first seconds are quiet
      g.raid.at = g.time; // the hunt begins
      // The bodies of a wave come out of the forest one group after another: the bear a few seconds after the wolves.
      for (let i = 0; i < 20 * 10 && !g.animals.some((a) => a.kind === 'bear'); i++) g.step();
      const h = g.hero!;
      const bear = g.animals.find((a) => a.kind === 'bear')!;
      expect(bear).toBeTruthy();
      expect(bear.mob!.sprite).toBe('mutant_bear'); // drawn from the mutant pack
      // Put the bear next to the hero and hold E until it is dead.
      bear.x = h.x + 0.6; bear.y = h.y;
      g.meatOdds = 1; // this bear drops its piece
      const cash0 = g.resources.cash;
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      let blows = 0;
      let hp = bear.hp;
      for (let i = 0; i < 20 * 8 && g.animals.includes(bear); i++) { g.step(); if (bear.hp < hp) { blows++; hp = bear.hp; } }
      expect(g.animals.includes(bear)).toBe(false);
      expect(blows).toBe(Math.ceil(MOBS.bear.hp / axeDamage(1)));
      expect(g.resources.cash).toBe(cash0); // a bear is not big enough to pay a bounty
      expect(h.meatStack).toBeGreaterThan(0); // the meat is on your back until you cook it at the furnace
      expect(g.kills).toBe(1);
    });
  });

  describe('the seven-day campaign', () => {
    const light = (g: Game) => { g.resources.wood = 100; g.issue({ t: 'furnace', level: 2 }); g.step(); };

    it('the furnace burns wood, and goes cold without it', () => {
      const g = new Game(1234);
      light(g);
      const before = g.resources.wood;
      for (let i = 0; i < 200; i++) g.step();
      expect(g.resources.wood).toBeLessThan(before);
      expect(g.resources.coal).toBe(0);
      expect(g.everLit).toBe(true);
      g.resources.wood = 0;
      g.step();
      expect(g.furnaceLit).toBe(false);
    });

    it('the trader buys exactly the amount of wood you choose, never more than you have, and only while he is there', () => {
      const g = new Game(1234);
      g.resources.wood = 100;
      g.issue({ t: 'sell', wood: 40 });
      g.step();
      expect(g.resources.wood).toBe(100); // day 1: no trader yet
      g.time = 1 + 10 / 24; // day 2, 10:00
      g.resources.wood = 100;
      expect(g.trader).not.toBeNull();
      g.issue({ t: 'sell', wood: 40 });
      g.step();
      expect(Math.round(g.resources.wood)).toBe(60);
      expect(g.resources.cash).toBe(40 * CAMPAIGN.woodPrice);
      g.issue({ t: 'sell', wood: 500 }); // more than there is: only what is in store is sold
      g.step();
      expect(g.resources.wood).toBeLessThan(1);
      expect(g.resources.cash).toBe(100 * CAMPAIGN.woodPrice);
      g.time = 1 + 20 / 24; // 20:00: he has gone
      expect(g.trader).toBeNull();
    });

    it('stores are limited, and a Storage raises the limit', () => {
      const g = new Game(1234);
      const cap = g.capacity('wood');
      expect(cap).toBe(CAMPAIGN.capacity.wood);
      g.resources.wood = cap - 2;
      const h = g.hero!;
      const pallet = [...g.world.buildings.values()].find((b) => b.type === 'woodpile')!;
      h.woodStack = 8;
      h.x = h.px = pallet.x + 1; h.y = h.py = pallet.y + 1;
      g.step();
      expect(g.resources.wood).toBe(cap); // only what fits
      expect(h.woodStack).toBe(6); // the rest stays on your back
      g.world.place('storage', 20, 40);
      expect(g.capacity('wood')).toBe(cap + CAMPAIGN.storageBonus.wood);
      expect(new Game(1, { scenario: 'settlement' }).capacity('wood')).toBe(Infinity);
    });

    it('a greenhouse grows food only when it is warm', () => {
      const g = new Game(1234);
      const b = g.world.place('greenhouse', 28, 36);
      b.temp = 5;
      expect(g.warmthOf(b)).toBe(1);
      b.temp = -20;
      expect(g.warmthOf(b)).toBe(0);
      b.temp = -6;
      expect(g.warmthOf(b)).toBeCloseTo(0.5, 5);
    });

    it('upgrades cost wood and dollars and strengthen a building; repairs restore it', () => {
      const g = new Game(1234);
      const tent = g.world.place('tent', 27, 37);
      g.resources.wood = 100;
      g.resources.cash = 50;
      expect(g.housingOf(tent)).toBe(4);
      const cost = g.upgradeCost(tent)!;
      g.issue({ t: 'upgrade', id: tent.id });
      g.step();
      expect(tent.level).toBe(2);
      expect(g.housingOf(tent)).toBe(6);
      expect(g.resources.cash).toBe(50 - cost.cash!);
      tent.hp = maxHp(tent) / 2;
      const wood = g.resources.wood;
      const fix = g.repairCost(tent);
      expect(fix).toBeGreaterThan(0);
      g.issue({ t: 'repair', id: tent.id });
      g.step();
      expect(tent.hp).toBe(maxHp(tent));
      expect(g.resources.wood).toBeCloseTo(wood - fix, 5);
    });

    it('you start alone, and a traveller joins each morning while there is a free bed', () => {
      const g = new Game(1234);
      expect(g.survivors.length).toBe(1);
      expect(g.hero).toBe(g.survivors[0]);
      g.raid.at = Infinity; // no attacks in this test
      g.resources.food = 50;
      g.time = 1 + 7.9 / 24; // day 2, just before 08:00
      for (let i = 0; i < 40; i++) g.step();
      expect(g.survivors.length).toBe(1); // no bed, nobody stays
      expect(g.recruited).toBe(false);
      g.world.place('tent', 27, 37);
      g.time = 2 + 7.9 / 24; // the next morning
      for (let i = 0; i < 40; i++) g.step();
      expect(g.survivors.length).toBe(2);
      expect(g.recruited).toBe(true);
    });

    it('the bears come within the first minute, with a countdown, and break through a wall to reach the furnace', () => {
      const g = new Game(1234);
      const plan = planWave(1, 1, g.seed);
      expect(plan.groups.some((p) => p.mob === 'bear')).toBe(true); // a bear from the very first attack
      expect(g.nextWave).toMatchObject({ wave: 1, bodies: plan.bodies, bears: plan.groups.find((p) => p.mob === 'bear')!.count });
      expect(g.attackIn).toBeCloseTo(HUNT.firstAfter, 0);
      expect(HUNT.firstAfter).toBeLessThan(60);
      // Wall the furnace in completely, then let the first attack come.
      const f = g.world.furnace()!;
      for (let x = f.x - 1; x <= f.x + f.w; x++) for (let y = f.y - 1; y <= f.y + f.h; y++) {
        if (x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h) continue;
        g.world.place('wall', x, y);
      }
      const walls = () => [...g.world.buildings.values()].filter((b) => b.type === 'wall').length;
      const before = walls();
      // You are away in the woods, out of their scent, so they go for the furnace.
      const away = () => { for (const s of g.survivors) { s.x = s.px = f.x - 28; s.y = s.py = f.y - 26; s.cold = 0; } };
      for (let i = 0; i < 20 * (HUNT.firstAfter + 1) && !g.raid.active; i++) { away(); g.step(); }
      expect(g.raid.active).toBe(true);
      expect(g.attackIn).toBe(0);
      for (let i = 0; i < 20 * 25 && g.raiders < plan.bodies; i++) { away(); g.step(); }
      expect(g.raiders).toBe(plan.bodies); // all of them out of the forest, in their own time
      for (let i = 0; i < 20 * 60 && walls() === before; i++) { away(); g.step(); }
      expect(walls()).toBeLessThan(before); // a wall came down
    });

    it('a watchtower shoots attackers by itself; when they are all dead the next attack is already on its way', () => {
      const g = new Game(1234);
      const f = g.world.furnace()!;
      for (const [x, y] of [[f.x - 4, f.y - 4], [f.x + 5, f.y - 4], [f.x - 4, f.y + 5], [f.x + 5, f.y + 5]]) g.world.place('watchtower', x, y);
      for (const s of g.survivors) s.inside = f.id;
      g.raid.at = g.time;
      g.step();
      expect(g.raid.active).toBe(true);
      const plan = planWave(1, 1, g.seed);
      for (let i = 0; i < 20 * 90 && g.raid.active; i++) { for (const s of g.survivors) s.inside = f.id; g.step(); }
      expect(g.raid.active).toBe(false);
      expect(g.raid.survived).toBe(1);
      expect(g.kills).toBe(plan.bodies); // tower kills count too
      expect(g.resources.cash).toBe(0); // wolves and bears pay nothing
      expect(g.attackIn).toBeCloseTo(lullAfter(1), 0); // a long quiet after the first wave, 45 s from the eighth on
      expect(lullAfter(1)).toBeGreaterThan(HUNT.gap);
      expect(lullAfter(HUNT.rampUntil)).toBe(HUNT.gap);
      expect(g.status).toBe('playing');
    });

    it('the more you kill, the higher your level and the sharper your axe; the waves grow by themselves', () => {
      const g = new Game(1234);
      expect(g.level).toBe(1);
      expect(g.levelProgress).toEqual([0, killsForLevel(1)]);
      // Kill animals one by one with the axe until the level goes up.
      const h = g.hero!;
      h.health = 40;
      g.issue({ t: 'input', mx: 0, my: 0, act: true });
      for (let k = 0; k < killsForLevel(1); k++) {
        g.animals.push({ id: 900 + k, kind: 'wolf', x: h.x + 0.6, y: h.y, tx: h.x, ty: h.y, wait: 0, dir: 0, hp: 1, state: 'idle', target: 0, attackT: 0, bitten: false, raid: true });
        for (let i = 0; i < 20 * 3 && g.kills <= k; i++) g.step();
      }
      expect(g.kills).toBe(killsForLevel(1));
      expect(g.level).toBe(2);
      expect(g.levelProgress[0]).toBe(0);
      expect(h.health).toBeGreaterThan(40); // a new level patches you up
      expect(g.nextWave!.wave).toBe(1); // the level changes nothing about the waves...
      expect(planWave(5, 1, g.seed).bodies).toBeGreaterThan(planWave(1, 1, g.seed).bodies); // ...which grow by their number
      expect(axeDamage(5)).toBeGreaterThan(axeDamage(1));
      expect(g.events.some((e) => /Level 2/.test(e.text))).toBe(true);
    });

    describe('personal weapons', () => {
      /** A campaign with money to spend and no attack of the forest's own, so only the test's animals are about. */
      const rich = (): Game => {
        const g = new Game(1234);
        g.raid.at = Infinity;
        g.resources.wood = 200;
        g.resources.cash = 300;
        return g;
      };
      const buy = (g: Game, id: WeaponId): void => { g.issue({ t: 'weapon', id }); g.step(); };
      /** An attacker dx tiles from you (a raider: a prowler would slink off into the wilds in daylight). */
      const beast = (g: Game, kind: 'wolf' | 'bear', dx: number): void => {
        const h = g.hero!;
        g.animals.push({ id: 900 + g.animals.length, kind, x: h.x + dx, y: h.y, tx: h.x + dx, ty: h.y, wait: 0, dir: 0, hp: mobAt(kind, 1).hp, state: 'idle', target: 0, attackT: 0, bitten: false, raid: true });
      };

      it('are bought in order within a line, for wood and dollars, and only in the campaign', () => {
        const poor = new Game(1234);
        expect(poor.weaponState('steelAxe')).toBe('cost'); // you start with nothing
        expect(poor.weaponState('battleAxe')).toBe('order');
        buy(poor, 'steelAxe');
        expect(poor.armed).toEqual({ axe: 0, bow: 0 });

        const g = rich();
        buy(g, 'battleAxe');
        expect(g.armed.axe).toBe(0); // the Steel Axe comes first
        expect(g.resources.cash).toBe(300);
        buy(g, 'steelAxe');
        expect(g.armed.axe).toBe(1);
        expect(g.weapon('axe')).toBe(WEAPONS.steelAxe);
        expect(g.weaponState('steelAxe')).toBe('owned');
        expect(g.resources.cash).toBe(300 - WEAPONS.steelAxe.cost.cash!);
        expect(g.resources.wood).toBe(200 - WEAPONS.steelAxe.cost.wood!);
        expect(g.fx.some((f) => f.kind === 'gear' && f.gain === 'Steel Axe')).toBe(true);
        buy(g, 'steelAxe'); // not twice
        expect(g.resources.cash).toBe(300 - WEAPONS.steelAxe.cost.cash!);
        buy(g, 'battleAxe');
        buy(g, 'crossbow');
        expect(g.armed).toEqual({ axe: 2, bow: 1 });

        // The settlement scenario (the benchmark) has no weapons, whatever a replay asks for.
        const bench = new Game(1234, { scenario: 'settlement' });
        expect(bench.weaponState('steelAxe')).toBe('none');
        const stock = { ...bench.resources };
        bench.issue({ t: 'weapon', id: 'steelAxe' });
        bench.issue({ t: 'weapon', id: 'crossbow' });
        bench.step();
        expect(bench.armed).toEqual({ axe: 0, bow: 0 });
        expect(bench.resources.cash).toBe(stock.cash);
        expect(bench.chopSeconds).toBe(HERO.chopSeconds);
        expect(bench.fightSeconds).toBe(ANIMALS.fightSeconds);
      });

      it('a better axe hits harder and is quicker through wood: a bear takes two blows instead of four', () => {
        /** Blows it takes to kill a bear standing next to you. */
        const blows = (g: Game): number => {
          beast(g, 'bear', 0.6);
          g.issue({ t: 'input', mx: 0, my: 0, act: true });
          for (let i = 0; i < 20 * 6 && g.kills === 0; i++) g.step();
          expect(g.kills).toBe(1);
          return g.fx.filter((f) => f.kind === 'strike').length + 1;
        };
        const plain = rich();
        expect(plain.axeBlow).toBe(axeDamage(1));
        expect(blows(plain)).toBe(Math.ceil(MOBS.bear.hp / axeDamage(1)));

        const g = rich();
        buy(g, 'steelAxe');
        expect(g.axeBlow).toBe(axeDamage(1) + WEAPONS.steelAxe.damage);
        expect(g.chopSeconds).toBeCloseTo(HERO.chopSeconds * WEAPONS.steelAxe.chop, 6);
        expect(g.fightSeconds).toBe(ANIMALS.fightSeconds); // only the Battle Axe swings faster
        expect(blows(g)).toBe(2);
        buy(g, 'battleAxe');
        expect(g.axeBlow).toBe(axeDamage(g.level) + WEAPONS.battleAxe.damage);
        expect(g.chopSeconds).toBeLessThan(HERO.chopSeconds * WEAPONS.steelAxe.chop);
        expect(g.fightSeconds).toBeCloseTo(ANIMALS.fightSeconds * WEAPONS.battleAxe.swing, 6);
      });

      it('the crossbow shoots the nearest wolf or bear in reach by itself, and the kill is yours', () => {
        const g = rich();
        const h = g.hero!;
        // No crossbow: a wolf a few tiles off is safe from you.
        beast(g, 'wolf', 4);
        for (let i = 0; i < 20 * 2; i++) g.step();
        expect(g.kills).toBe(0);
        expect(g.fx.some((f) => f.kind === 'bolt')).toBe(false);

        buy(g, 'crossbow');
        g.meatOdds = 1; // this wolf drops its piece
        const cash = g.resources.cash;
        const meat = h.meatStack;
        for (let i = 0; i < 20 * 6 && g.kills === 0; i++) g.step();
        expect(g.kills).toBe(1);
        // Two bolts for a wolf: the first is in the air as soon as the crossbow is bought.
        expect(g.fx.filter((f) => f.kind === 'bolt').length).toBe(Math.ceil(MOBS.wolf.hp / WEAPONS.crossbow.bolt));
        expect(g.resources.cash).toBe(cash); // a wolf pays no bounty
        expect(h.meatStack).toBe(meat + 1);
        expect(g.fx.some((f) => f.kind === 'hunt' && f.gain === '+1 meat')).toBe(true); // "+1 meat" pops up where it fell

        // Out of reach it does nothing, and it never wastes a bolt on a hare.
        const bolts = g.fx.filter((f) => f.kind === 'bolt').length;
        g.animals.length = 0;
        beast(g, 'bear', WEAPONS.crossbow.range + 5);
        g.animals.push({ id: 990, kind: 'hare', x: h.x + 2, y: h.y, tx: h.x + 2, ty: h.y, wait: 99, dir: 0, hp: 1, state: 'idle', target: 0, attackT: 0, bitten: false, raid: false });
        for (let i = 0; i < 20; i++) g.step();
        expect(g.fx.filter((f) => f.kind === 'bolt').length).toBe(bolts);
      });
    });

    it('cooked meat in the store can be eaten by hand: health back, hunger gone, one bite at a time', () => {
      const g = new Game(1234);
      g.raid.at = Infinity;
      const h = g.hero!;
      const eat = (): void => { g.issue({ t: 'eat' }); g.step(); };
      // Nothing cooked in store: nothing to eat.
      h.health = 50;
      expect(g.eatState()).toBe('empty');
      eat();
      expect(h.health).toBeCloseTo(50, 0);
      expect(g.eaten).toBe(0);

      // A piece from the store: it is gone, the hunger with it, and health comes back.
      g.resources.food = 3;
      h.hunger = 1;
      expect(g.eatState()).toBe('ok');
      eat();
      expect(g.resources.food).toBe(2);
      expect(h.hunger).toBe(0);
      expect(h.health).toBeCloseTo(50 + CAMPAIGN.eat.heal, 0);
      expect(g.eaten).toBe(1);
      expect(g.fx.some((f) => f.kind === 'eat' && f.gain === `+${CAMPAIGN.eat.heal} health`)).toBe(true);
      expect(g.events.some((e) => /hunger is gone/.test(e.text))).toBe(true);

      // Not the next piece straight away: you are still chewing.
      expect(g.eatState()).toBe('wait');
      eat();
      expect(g.resources.food).toBe(2);
      for (let i = 0; i < 20 * CAMPAIGN.eat.every; i++) g.step();
      expect(g.eatState()).toBe('ok');

      // Health never goes past full, and in full health with no hunger the meat keeps for later.
      h.health = 97;
      eat();
      expect(g.resources.food).toBe(1);
      expect(h.health).toBe(100);
      for (let i = 0; i < 20 * CAMPAIGN.eat.every; i++) g.step();
      h.health = 100;
      expect(g.eatState()).toBe('full');
      eat();
      expect(g.resources.food).toBe(1);
      expect(g.eaten).toBe(2);

      // The settlement scenario (the benchmark) has no eating by hand, whatever a replay asks for.
      const bench = new Game(1234, { scenario: 'settlement' });
      expect(bench.eatState()).toBe('none');
      bench.issue({ t: 'eat' });
      bench.step();
      expect(bench.eaten).toBe(0);
      expect(bench.fx.some((f) => f.kind === 'eat')).toBe(false);
    });

    it('every day is colder than the one before', () => {
      const g = new Game(1234);
      const noon = (day: number) => { g.time = day - 1 + 0.5; g.raid.at = Infinity; g.step(); return g.weather.ambient; };
      const d1 = noon(1);
      const d3 = noon(3);
      const d4 = noon(4);
      expect(d3).toBeLessThan(d1 - 2 * CAMPAIGN.coldPerDay + 0.5);
      expect(d4).toBeLessThan(d3);
      // The 30-day settlement game keeps its own, gentler trend (the benchmark must not change).
      const s = new Game(1234, { scenario: 'settlement' });
      const s0 = s.weather.ambient;
      s.time += 2; s.step();
      expect(s0 - s.weather.ambient).toBeLessThan(2 * CAMPAIGN.coldPerDay - 1);
    });

    it('is lost when the furnace is destroyed, and won at dawn after the seventh night', () => {
      const lost = new Game(1234);
      const f = lost.world.furnace()!;
      // You are away in the woods, so the bears go straight for the (already battered) furnace.
      for (const s of lost.survivors) { s.x = s.px = f.x - 28; s.y = s.py = f.y - 26; }
      f.hp = 5;
      lost.raid.at = lost.time;
      for (let i = 0; i < 20 * 60 && lost.status === 'playing'; i++) lost.step();
      expect(lost.status).toBe('lost');
      expect(lost.lostReason).toMatch(/furnace/i);

      const won = new Game(1234);
      won.raid.at = Infinity;
      won.resources.food = 50;
      won.time = won.endTime - 0.001;
      for (let i = 0; i < 60 && won.status === 'playing'; i++) won.step();
      expect(won.status).toBe('won');
    });

    it('always keeps one Wood Storage, Meat Storage and Trade Stall: the last of each cannot be demolished', () => {
      const g = new Game(1234);
      const store = (type: string) => [...g.world.buildings.values()].filter((b) => b.type === type && b.built);
      for (const type of ['woodpile', 'larder', 'tradepost']) {
        const [only] = store(type);
        expect(store(type).length).toBe(1);
        expect(g.lastStore(only)).toBe(true);
        g.issue({ t: 'demolish', id: only.id });
        g.step();
        expect(g.world.buildings.has(only.id)).toBe(true); // refused: the camp's only one
      }
      // With a second one built, either can go, but not both.
      const extra = g.world.place('larder', 40, 40);
      const [first] = store('larder');
      expect(g.lastStore(first)).toBe(false);
      g.issue({ t: 'demolish', id: first.id });
      g.step();
      expect(g.world.buildings.has(first.id)).toBe(false);
      expect(g.lastStore(extra)).toBe(true);
      g.issue({ t: 'demolish', id: extra.id });
      g.step();
      expect(g.world.buildings.has(extra.id)).toBe(true);
      // A site still being built can always be cancelled.
      const site = g.world.place('woodpile', 44, 40, false);
      g.issue({ t: 'demolish', id: site.id });
      g.step();
      expect(g.world.buildings.has(site.id)).toBe(false);
    });

    it('says how it ended: what destroyed the furnace, or how the last survivor died', () => {
      const lost = new Game(1234);
      const f = lost.world.furnace()!;
      for (const s of lost.survivors) { s.x = s.px = f.x - 28; s.y = s.py = f.y - 26; }
      f.hp = 5;
      lost.raid.at = lost.time;
      for (let i = 0; i < 20 * 60 && lost.status === 'playing'; i++) lost.step();
      expect(lost.lostReason).toMatch(/^The furnace was destroyed by \S/);

      const cold = new Game(1234);
      cold.raid.at = Infinity;
      for (const s of cold.survivors) { s.health = 0.001; s.cold = 100; s.hunger = 0; }
      for (let i = 0; i < 20 && cold.status === 'playing'; i++) cold.step();
      expect(cold.lastDeath).toMatch(/froze to death\.$/);
      expect(cold.status).toBe('lost');
      expect(cold.lostReason).toMatch(/froze to death\. Nobody survived\.$/);
    });

    it('runs all seven days without the player doing anything, and ends in a result', () => {
      const g = simulate(77, Math.ceil(7.4 * CAMPAIGN.daySeconds * 20), () => {}, 'solo');
      expect(g.status).not.toBe('playing'); // nobody lit the furnace or built defences, so the camp is lost
      expect(g.raid.next + (g.raid.active ? 0 : 0)).toBeGreaterThanOrEqual(0);
      expect(g.lostReason.length + (g.status === 'won' ? 1 : 0)).toBeGreaterThan(0);
    });

    it('the plan lists goals for each of the seven days', () => {
      const g = new Game(1234);
      const plan = g.plan();
      expect(plan.length).toBe(7);
      expect(plan[0].goals.every((o) => !o.done)).toBe(true);
      light(g);
      expect(g.plan()[0].goals[0].done).toBe(true); // the furnace is lit
    });
  });
});

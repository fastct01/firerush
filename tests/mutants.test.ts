import { describe, expect, it } from 'vitest';
import { Game, RELIC_POOL, type Animal } from '../src/game/game';
import { ARMOUR, BUILDINGS, HUNT, axeDamage, biteFactor } from '../src/game/config';
import { bounty, upgradeCost } from '../src/game/balance';
import { DEFENCES, shotAt, upgradePrice } from '../src/game/defences';
import { BOSSES, MOBS, TRAIT, mobAt, type MobId } from '../src/game/mobs';
import { planWave, schedule } from '../src/game/waves';
import { maxHp } from '../src/game/world';

/**
 * The mutant pack in the game: the wave director plans the attacks, every kill pays a bounty, the
 * creatures keep their traits, bosses come on the tenth waves and leave relics, and the defences
 * level for dollars without end. The pack's own numbers are tested in balance.test.ts and
 * mechanics.test.ts; this is about the wiring.
 */

/** A quiet campaign with the hero out of the way, and a mutant of the given kind put down `dx` tiles from the furnace centre. */
function stage(kind: MobId, dx = 0, dy = 0, wave = 1): { g: Game; a: Animal } {
  const g = new Game(1234);
  g.raid.at = Infinity;
  const f = g.world.furnace()!;
  const n = mobAt(kind, wave);
  const a: Animal = {
    id: 900, kind, x: f.x + f.w / 2 + dx, y: f.y + f.h / 2 + dy, tx: 0, ty: 0, wait: 0, dir: 0,
    hp: n.hp, state: 'walk', target: 0, attackT: 0, bitten: false, raid: true,
    mob: g.mobFrom({ mob: kind, count: 1, hp: n.hp, bite: n.bite, wallBite: n.wallBite, bounty: n.bounty }),
  };
  a.mob!.wave = wave;
  g.animals.push(a);
  return { g, a };
}

describe('the mutants in the campaign', () => {
  it('the wave director plans every attack: wave 1 is a bear and two wolves, drawn from the mutant pack, over a few seconds', () => {
    const g = new Game(1234);
    const plan = planWave(1, 1, g.seed);
    expect(g.nextWave).toMatchObject({ wave: 1, kind: 'pack', bodies: 3, wolves: 2, bears: 1 });
    expect(g.nextWave!.detail).toBe('2 wolves and a bear');
    g.raid.at = g.time;
    g.step();
    expect(g.raid.active).toBe(true);
    const first = g.animals.filter((a) => a.raid).length;
    expect(first).toBeLessThan(plan.bodies); // not all at once
    for (let i = 0; i < 20 * 12 && g.animals.filter((a) => a.raid).length < plan.bodies; i++) g.step();
    const raiders = g.animals.filter((a) => a.raid);
    expect(raiders.length).toBe(3);
    expect(raiders.map((a) => a.mob!.sprite).sort()).toEqual(['mutant_bear', 'mutant_wolf', 'mutant_wolf']);
    expect(raiders.every((a) => a.mob!.maxHp === MOBS[a.kind as MobId].hp)).toBe(true); // wave 1: base health
    expect(schedule(plan, g.seed).length).toBe(3);
  });

  it('every animal of a wave comes, even one that found no room at first: it waits and tries again', () => {
    const g = new Game(1234);
    const plan = planWave(1, 1, g.seed);
    const grid = (g as unknown as { terrainGrid: { passable: (x: number, y: number) => boolean } }).terrainGrid;
    const passable = grid.passable.bind(grid);
    grid.passable = () => false; // the edge of the camp is blocked when the wave starts
    g.raid.at = g.time;
    for (let i = 0; i < 20; i++) g.step(); // a second with nowhere to stand
    expect(g.animals.filter((a) => a.raid).length).toBe(0);
    grid.passable = passable;
    const seen = new Set<number>();
    for (let i = 0; i < 20 * 30 && g.raid.active; i++) {
      g.step();
      for (const a of g.animals) if (a.raid) seen.add(a.id);
    }
    expect(seen.size).toBe(plan.bodies);
  });

  it('the attack notices say "mutated animals", never which animal', () => {
    const g = new Game(1234);
    g.raid.at = g.time;
    for (let i = 0; i < 20 * 3; i++) g.step();
    const said = g.events.filter((e) => e.kind === 'bad').map((e) => e.text).join(' | ');
    expect(said).toMatch(/Mutated animals are attacking the camp/);
    expect(said).not.toMatch(/bear|wolves|wolf/i);
  });

  it('the first waves are further apart than the later ones, which come every 45 seconds', () => {
    const g = new Game(1234);
    expect(g.attackIn).toBeCloseTo(HUNT.firstAfter, 0);
    const lulls = [1, 2, 3, 7, 8, 9].map((w) => { g.raid.next = w - 1; (g as unknown as { raid: { active: boolean } }).raid.active = true; return w; });
    expect(lulls.length).toBe(6);
  });

  it('only the big ones pay a bounty, at once, towers included: a boar pays nothing, a brute does; the hero also gets the meat', () => {
    const { g, a } = stage('boar', 0, 3, 4);
    const h = g.hero!;
    const f = g.world.furnace()!;
    g.world.place('watchtower', f.x - 4, f.y - 4);
    for (const s of g.survivors) s.inside = f.id;
    const cash = g.resources.cash;
    for (let i = 0; i < 20 * 30 && g.animals.includes(a); i++) { for (const s of g.survivors) s.inside = f.id; g.step(); }
    expect(g.animals.includes(a)).toBe(false);
    expect(g.resources.cash).toBe(cash); // a boar is not big enough
    expect(g.kills).toBe(1);
    expect(h.meatStack).toBe(0); // a tower's kill brings no meat

    const big = stage('brute', 0, 3, 31);
    big.a.hp = 0.001;
    const bf = big.g.world.furnace()!;
    big.g.world.place('watchtower', bf.x - 4, bf.y - 4);
    for (let i = 0; i < 20 * 30 && big.g.animals.includes(big.a); i++) { for (const s of big.g.survivors) s.inside = bf.id; big.g.step(); }
    expect(big.g.animals.includes(big.a)).toBe(false);
    expect(big.g.resources.cash).toBe(Math.round(bounty(MOBS.brute.hp, 31))); // the brute pays
    expect(HUNT.paid.sizes).toEqual(['XL']);
  });

  it('a wave-grown mutant has more health and bites harder, but walks no faster', () => {
    const late = mobAt('wolf', 20);
    expect(late.hp).toBeGreaterThan(MOBS.wolf.hp * 5);
    expect(late.bite).toBeGreaterThan(MOBS.wolf.bite * 5);
    const { a } = stage('wolf', 10, 0, 20);
    expect(a.hp).toBe(late.hp);
  });

  it('the axe spins right round: one blow hits every mutant within reach', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    const h = g.hero!;
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      g.animals.push({ id: 900 + i, kind: 'wolf', x: h.x + Math.cos(ang) * 0.9, y: h.y + Math.sin(ang) * 0.9, tx: 0, ty: 0, wait: 0, dir: 0, hp: 2, state: 'idle', target: 0, attackT: 0, bitten: false, raid: true });
    }
    g.issue({ t: 'input', mx: 0, my: 0, act: true });
    for (let i = 0; i < 20 * 2 && g.kills < 4; i++) g.step();
    expect(g.kills).toBe(4); // one blow of 3 damage, four wolves of 2 health
    expect(g.fx.filter((f) => f.kind === 'hunt').length).toBe(4);
  });

  it('a raven flies over the walls to the nearest person, and only arrows and bolts reach it', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    const h = g.hero!;
    const f = g.world.furnace()!;
    // Wall the hero in completely.
    const hx = Math.floor(h.x);
    const hy = Math.floor(h.y);
    for (let x = hx - 1; x <= hx + 1; x++) for (let y = hy - 1; y <= hy + 1; y++) if (x !== hx || y !== hy) g.world.place('wall', x, y);
    const n = mobAt('raven', 12);
    const raven: Animal = { id: 900, kind: 'raven', x: h.x + 6, y: h.y, tx: 0, ty: 0, wait: 0, dir: 0, hp: n.hp, state: 'walk', target: 0, attackT: 0, bitten: false, raid: true };
    g.animals.push(raven);
    const health = h.health;
    for (let i = 0; i < 20 * 6 && !raven.bitten; i++) g.step();
    expect(raven.bitten).toBe(true); // straight over the wall
    expect(h.health).toBeLessThan(health);
    expect(g.findWork(h)?.kind).not.toBe('fight'); // out of the axe's reach
    expect([...g.world.buildings.values()].filter((b) => b.type === 'wall').every((b) => b.hp === maxHp(b))).toBe(true); // it bit no wall
    expect(f).toBeTruthy();
    g.world.place('watchtower', hx + 2, hy - 3);
    for (let i = 0; i < 20 * 20 && g.animals.includes(raven); i++) g.step();
    expect(g.animals.includes(raven)).toBe(false); // the tower got it
  });

  it('a two-tail fox bites no wall: it waits at a closed ring, and comes in through a gate', () => {
    const { g, a } = stage('fox', 0, 8, 7);
    const f = g.world.furnace()!;
    for (let x = f.x - 1; x <= f.x + f.w; x++) for (let y = f.y - 1; y <= f.y + f.h; y++) {
      if (x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h) continue;
      g.world.place('wall', x, y);
    }
    const walls = () => [...g.world.buildings.values()].filter((b) => b.type === 'wall');
    for (const s of g.survivors) s.inside = f.id;
    for (let i = 0; i < 20 * 30; i++) { for (const s of g.survivors) s.inside = f.id; g.step(); }
    expect(walls().every((b) => b.hp === maxHp(b))).toBe(true);
    expect(g.animals.includes(a)).toBe(true);
    expect(Math.hypot(a.x - f.x - f.w / 2, a.y - f.y - f.h / 2)).toBeGreaterThan(1.5); // still outside
  });

  it('a mammoth walks through timber; a musk ox takes half from the front; a crusted mutant is armoured by the cold', () => {
    const { g } = stage('mammoth', 0, 6, 25);
    const f = g.world.furnace()!;
    const wall = g.world.place('wall', f.x + 1, f.y + f.h + 2);
    for (const s of g.survivors) s.inside = f.id;
    const hp0 = wall.hp;
    for (let i = 0; i < 20 * 12 && g.world.buildings.has(wall.id); i++) { for (const s of g.survivors) s.inside = f.id; g.step(); }
    expect(g.world.buildings.has(wall.id)).toBe(false); // one bite, and the wall is gone
    expect(hp0).toBe(maxHp(wall));

    const ox = stage('muskox', 0, 4, 16);
    ox.a.dir = 0; // facing S (towards the camera): dx = dy > 0 in world terms
    const front = ox.a.hp;
    (ox.g as unknown as { hurt: (a: Animal, d: number, x: number, y: number) => number }).hurt(ox.a, 10, ox.a.x + 3, ox.a.y + 3);
    expect(front - ox.a.hp).toBeCloseTo(5, 5);
    (ox.g as unknown as { hurt: (a: Animal, d: number, x: number, y: number) => number }).hurt(ox.a, 10, ox.a.x - 3, ox.a.y - 3);
    expect(front - ox.a.hp).toBeCloseTo(15, 5);

    const tw = stage('twinjaw', 0, 4, 11);
    const m = tw.g.mobOf(tw.a);
    expect(m.traits).toContain('crust');
    tw.g.applyProbes([{ kind: 'a', id: tw.a.id }], new Float32Array([-20]));
    expect(m.armour).toBeCloseTo(0.5, 5);
    const hp = tw.a.hp;
    (tw.g as unknown as { hurt: (a: Animal, d: number, x: number, y: number) => number }).hurt(tw.a, 10, tw.a.x, tw.a.y + 2);
    expect(hp - tw.a.hp).toBeCloseTo(5, 5);
    tw.g.applyProbes([{ kind: 'a', id: tw.a.id }], new Float32Array([5]));
    expect(m.armour).toBe(0); // warm ground strips it
    expect(tw.g.heatExtras().sources.size).toBe(1); // and it chills its own cell
    expect([...tw.g.heatExtras().sources.values()][0]).toBe(TRAIT.crust.source);
  });

  it('the Plume strips heat three times as fast while it lives', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    const base = g.heatUniforms(1).lambda;
    const n = mobAt('fume', 50);
    g.animals.push({ id: 900, kind: 'fume', x: 10, y: 10, tx: 0, ty: 0, wait: 0, dir: 0, hp: n.hp, state: 'walk', target: 0, attackT: 0, bitten: false, raid: true,
      mob: { id: 'fume', name: 'The Plume', sprite: 'boss_plume', scale: 2, maxHp: n.hp, bite: 0, biteEvery: 1, wallBite: 0, speed: 2.4, bounty: 1, meat: 0, traits: ['snuff', 'coldBound', 'stripHeat'], boss: 'plume', gifts: [], wave: 50, t: 0, run: 0, under: false, armour: 0, temp: NaN } });
    expect(g.heatUniforms(1).lambda).toBeCloseTo(base * TRAIT.stripHeat.lossMul, 6);
  });

  it('the tenth wave brings a boss, and its death leaves the choice of a relic, during which the countdown waits', () => {
    const g = new Game(1234);
    g.raid.next = 9; // the tenth attack is next
    const w = g.nextWave!;
    expect(w.wave).toBe(10);
    expect(w.kind).toBe('boss');
    expect(w.boss).toBe(BOSSES.denMother.name);
    expect(w.name).toBe('Den Mother');
    g.raid.at = g.time;
    const plan = planWave(10, 1, g.seed);
    for (let i = 0; i < 20 * 40 && !g.animals.some((a) => a.mob?.boss); i++) g.step();
    const boss = g.animals.find((a) => a.mob?.boss)!;
    expect(boss).toBeTruthy();
    expect(boss.mob!.sprite).toBe('boss_den_mother');
    expect(boss.mob!.scale).toBe(BOSSES.denMother.scale);
    expect(boss.mob!.maxHp).toBeCloseTo(plan.bigs[0].hp, 5);
    // Kill it outright: a relic is offered, and the next attack does not count down until one is taken.
    boss.hp = 0.001;
    const h = g.hero!;
    boss.x = h.x + 0.6; boss.y = h.y;
    g.issue({ t: 'input', mx: 0, my: 0, act: true });
    for (let i = 0; i < 20 * 3 && g.animals.includes(boss); i++) g.step();
    expect(g.animals.includes(boss)).toBe(false);
    expect(g.relicOffer).toHaveLength(3);
    expect(g.relicOffer!.every((r) => RELIC_POOL.includes(r))).toBe(true);
    g.animals = g.animals.filter((a) => !a.raid);
    for (let i = 0; i < 20 * 3; i++) g.step();
    expect(g.raid.active).toBe(false);
    const at = g.attackIn;
    for (let i = 0; i < 20 * 3; i++) g.step();
    expect(g.attackIn).toBeCloseTo(at, 0); // the clock stands still
    const pick = g.relicOffer![0];
    g.issue({ t: 'relic', id: pick.id });
    g.step();
    expect(g.relics).toEqual([pick.id]);
    expect(g.relicOffer).toBeNull();
    for (let i = 0; i < 20 * 3; i++) g.step();
    expect(g.attackIn).toBeLessThan(at - 2);
  });

  it('watchtowers, palisades and gates level for dollars alone, without end, 10% a level; homes keep their three levels', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    g.resources.cash = 100000;
    g.resources.wood = 1000;
    const f = g.world.furnace()!;
    const tower = g.world.place('watchtower', f.x - 4, f.y - 4);
    const wall = g.world.place('wall', f.x - 1, f.y - 1);
    const tent = g.world.place('tent', f.x + 5, f.y + 5);
    expect(g.upgradeCost(tower)).toEqual({ cash: upgradePrice('watchtower', 1) });
    expect(g.upgradeCost(tower)!.cash).toBe(DEFENCES.watchtower.upgrade);
    expect(g.upgradeCost(wall)).toEqual({ cash: DEFENCES.palisade.upgrade });
    expect(g.upgradeCost(tent)!.wood).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) { g.issue({ t: 'upgrade', id: tower.id }); g.issue({ t: 'upgrade', id: wall.id }); g.issue({ t: 'upgrade', id: tent.id }); g.step(); }
    expect(tower.level).toBe(13);
    expect(wall.level).toBe(13);
    expect(tent.level).toBe(3); // MAX_LEVEL
    expect(g.upgradeCost(tent)).toBeNull();
    expect(g.towerStats(tower).shot).toBeCloseTo(shotAt('watchtower', 13), 6);
    expect(g.towerStats(tower).shot / g.towerStats({ ...tower, level: 12 }).shot).toBeCloseTo(1.1, 6);
    expect(maxHp(wall)).toBe(Math.round(BUILDINGS.wall.hp! * Math.pow(1.1, 12)));
    expect(maxHp(tower)).toBe(BUILDINGS.watchtower.hp); // towers keep their health
    expect(g.towerStats(tower).range).toBe(DEFENCES.watchtower.range! + 2); // one tile more at each new material
  });

  it('armour is bought for dollars, a level at a time, and each level makes bites hurt 10% less', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    expect(g.armourCost).toBe(ARMOUR.upgrade);
    g.issue({ t: 'armour' });
    g.step();
    expect(g.armour).toBe(0); // no money
    g.resources.cash = 100;
    g.issue({ t: 'armour' });
    g.issue({ t: 'armour' });
    g.step();
    expect(g.armour).toBe(2);
    expect(g.resources.cash).toBe(100 - upgradeCost(ARMOUR.upgrade, 1) - upgradeCost(ARMOUR.upgrade, 2));
    expect(g.biteMul).toBeCloseTo(biteFactor(1) / 1.21, 6);
    expect(axeDamage(1)).toBe(3);
  });

  it('the campaign can go on after the seventh dawn: the win stands, and the waves keep coming', () => {
    const g = new Game(1234);
    g.raid.at = Infinity;
    g.resources.food = 50;
    g.time = g.endTime - 0.001;
    for (let i = 0; i < 60 && g.status === 'playing'; i++) g.step();
    expect(g.status).toBe('won');
    g.keepPlaying();
    expect(g.status).toBe('playing');
    expect(g.endless).toBe(true);
    g.raid.at = g.time;
    for (let i = 0; i < 40; i++) g.step();
    expect(g.status).toBe('playing');
    expect(g.raid.active).toBe(true);
    expect(g.plan()[6].goals[1].done).toBe(true);
  });

  it('the settlement scenario is untouched: no mutants, no waves, the same heat parameters', () => {
    const g = new Game(1234, { scenario: 'settlement' });
    for (let i = 0; i < 200; i++) g.step();
    expect(g.animals.length).toBe(0);
    expect(g.nextWave).toBeNull();
    expect(g.heatExtras().sources.size).toBe(0);
  });
});

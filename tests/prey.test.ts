import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import atlasJson from '../public/assets/atlas.json?raw';
import sceneSource from '../src/render/scene.ts?raw';

describe('the infected prey', () => {
  it('every fourth deer is a moose, hunted the same way, and it dies as a moose', () => {
    const g = new Game(1234);
    g.raid.at = Infinity; // no attack during the test
    g.meatOdds = 1; // the kill drops its piece
    expect(g.deer.map((d) => !!d.moose)).toEqual([false, false, false, true, false]);
    const hero = g.hero!;
    const moose = g.deer[3];
    for (const d of g.deer) {
      const [x, y] = d === moose ? [hero.x + 0.8, hero.y] : [hero.x + 20, hero.y + 20];
      d.x = d.tx = x; d.y = d.ty = y; d.wait = 99;
    }
    g.issue({ t: 'input', mx: 0, my: 0, act: true });
    for (let i = 0; i < 200 && hero.meatStack === 0; i++) g.step();
    expect(hero.meatStack).toBe(1);
    expect(g.deer.includes(moose)).toBe(false);
    expect(g.fx.find((f) => f.kind === 'hunt')?.sprite).toBe('mutant_moose');
  });

  it('the deer, the moose and the hare are drawn from infected sheets, eight facings each', () => {
    const atlas = JSON.parse(atlasJson);
    for (const key of ['mutant_deer', 'mutant_moose', 'mutant_hare']) {
      expect(atlas.frames[key][0]).toBeLessThan(atlas.pages);
      for (const anim of ['idle', 'walk']) {
        expect(atlas.sheets[`${key}_${anim}`]).toMatchObject({ rows: 8, dirs: true });
        const sheet = atlas.sheets[`${key}_${anim}`];
        expect(atlas.frames[`${key}_${anim}:${sheet.rows * sheet.cols - 1}`][0]).toBeLessThan(atlas.pages);
      }
    }
    // Nothing in the world is drawn from the old, healthy animal sheets any more.
    expect(sceneSource).not.toMatch(/animal_(deer|hare|wolf|polar_bear)/);
  });
});

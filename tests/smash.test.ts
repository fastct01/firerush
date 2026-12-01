import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { BREAKABLE, CAMP_DECOR, CAMP_RUINS, propId } from '../src/game/world';

/** A campaign game with no attack coming, the hero placed at (x, y) and no animals about. */
function at(x: number, y: number): Game {
  const g = new Game(1234);
  g.raid.at = Infinity;
  const h = g.hero!;
  h.x = h.px = x; h.y = h.py = y;
  g.deer.length = 0;
  g.animals.length = 0;
  return g;
}

const decor = (kind: string) => CAMP_DECOR.find((d) => d[0] === kind)!;

describe('smashing the camp props (the user, 2026-11-30)', () => {
  it('the hero breaks the waste drum with the axe, a blow at a time, and it is gone', () => {
    const [, x, y] = decor('prop_barrel');
    const g = at(x + 0.9, y);
    g.step();
    expect(g.heroTarget?.kind).toBe('smash');
    expect(g.heroTarget?.prop).toBe('prop_barrel');
    g.issue({ t: 'input', mx: 0, my: 0, act: true });
    g.issue({ t: 'input', mx: 0, my: 0, act: false }); // one press: it keeps swinging by itself
    let blows = 0;
    for (let i = 0; i < 20 * 30 && !g.world.broken.has(propId(x, y)); i++) {
      g.step();
      blows += g.fx.filter((f) => f.kind === 'smash' || f.kind === 'shatter').length;
      g.fx.length = 0;
    }
    expect(g.world.broken.has(propId(x, y))).toBe(true);
    expect(blows).toBe(BREAKABLE.prop_barrel.hits);
    expect(g.breakablesNear(x, y).some(([k]) => k === 'prop_barrel')).toBe(false);
  });

  it('a smashed crate pile among the camp ruins no longer blocks the way', () => {
    const [ax, ay] = CAMP_RUINS.find((r) => r[3] === 'ruin_crates')!;
    const g = at(ax + 1.2, ay + 1.2);
    expect(g.ruinsNear(ax, ay).some(([k]) => k === 'ruin_crates')).toBe(true);
    for (let i = 0; i < BREAKABLE.ruin_crates.hits; i++) g.world.hitProp('ruin_crates', ax, ay);
    expect(g.ruinsNear(ax, ay).some(([k]) => k === 'ruin_crates')).toBe(false);
  });

  it('nothing to smash outside the campaign', () => {
    const [, x, y] = decor('prop_barrel');
    const g = new Game(1234, { scenario: 'settlement' });
    expect(g.breakablesNear(x, y)).toEqual([]);
  });
});

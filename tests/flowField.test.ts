import { describe, expect, it } from 'vitest';
import { FlowFieldCache, footprintGoals, integrationField, nearestPassable, nextTile, type Grid, type Window } from '../src/game/flowField';

function grid(rows: string[]): Grid & { version: number; win: Window } {
  return {
    version: 0,
    win: { x0: 0, y0: 0, w: rows[0].length, h: rows.length },
    passable: (x, y) => x >= 0 && y >= 0 && y < rows.length && x < rows[0].length && rows[y][x] !== '#',
  };
}

describe('flow fields', () => {
  const g = grid([
    '..........',
    '.#######..',
    '.#.....#..',
    '.#.###.#..',
    '...#G#....',
    '..........',
  ]);

  it('integrates 8-way costs and leaves walled cells unreachable', () => {
    const f = integrationField(g, [[9, 4]], g.win);
    expect(f.get(9, 4)).toBe(0);
    expect(f.get(8, 4)).toBe(1);
    expect(f.get(8, 3)).toBeCloseTo(Math.SQRT2);
    expect(f.get(1, 1)).toBe(Infinity); // wall
    expect(f.get(4, 4)).toBeLessThan(Infinity); // 'G' is boxed in on three sides but reachable from below
    expect(f.get(-5, 2)).toBe(Infinity); // outside the window
  });

  it('reaches every connected tile on an open grid (float32 keys regression)', () => {
    const open = grid(Array.from({ length: 40 }, () => '.'.repeat(40)));
    const f = integrationField(open, [[0, 0]], open.win);
    expect(f.dist.every((v) => isFinite(v))).toBe(true);
    expect(f.get(39, 39)).toBeCloseTo(39 * Math.SQRT2, 3);
  });

  it('works on a window anywhere in an endless world, including negative coordinates', () => {
    const endless: Grid = { passable: (x, y) => !(x === -3 && y > -10 && y < 10) }; // a wall at x = -3
    const f = integrationField(endless, [[-10, 0]], { x0: -30, y0: -30, w: 60, h: 60 });
    expect(f.get(5, 0)).toBeGreaterThan(15); // must walk around the wall
    expect(isFinite(f.get(5, 0))).toBe(true);
  });

  it('never cuts corners past blocked tiles', () => {
    const c = grid(['..', '#.']);
    const f = integrationField(c, [[1, 1]], c.win);
    // (0,0) -> (1,1) diagonal would clip the wall at (0,1): must go via (1,0).
    expect(f.get(0, 0)).toBe(2);
  });

  it('following the field reaches the goal', () => {
    const f = integrationField(g, [[0, 5]], g.win);
    let x = 2, y = 2; // inside the U-shaped enclosure
    for (let steps = 0; steps < 50; steps++) {
      const n = nextTile(g, f, x, y);
      if (!n) break;
      [x, y] = n;
    }
    expect([x, y]).toEqual([0, 5]);
  });

  it('finds door tiles around a footprint and rescues trapped agents', () => {
    const goals = footprintGoals(g, 2, 2, 3, 1);
    expect(goals.length).toBeGreaterThan(0);
    for (const [x, y] of goals) expect(g.passable(x, y)).toBe(true);
    expect(nearestPassable(g, 1, 1)).not.toBeNull();
  });

  it('caches fields until the map version changes', () => {
    const c = new FlowFieldCache(g);
    c.get('a', () => [[0, 0]], g.win);
    c.get('a', () => [[0, 0]], g.win);
    expect(c.builds).toBe(1);
    g.version++;
    c.get('a', () => [[0, 0]], g.win);
    expect(c.builds).toBe(2);
  });
});

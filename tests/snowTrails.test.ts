import { describe, expect, it } from 'vitest';
import { SnowTrails } from '../src/game/snowTrails';
import { Game } from '../src/game/game';

describe('snow trails', () => {
  it('stamps a print, then falling snow fills it back in and the chunk goes idle', () => {
    const t = new SnowTrails();
    t.stamp(2, 2, 0.12, 0.08, 1); // inside one trail chunk (4 x 4 tiles)
    expect(t.sample(2, 2)).toBeGreaterThan(0.8);
    expect(t.activeChunks).toBe(1);
    expect(t.dirty.size).toBe(1);
    for (let i = 0; i < 40; i++) t.refill(0.05, 1); // 2 s at "full depth per second"
    expect(t.sample(2, 2)).toBe(0);
    expect(t.activeChunks).toBe(0);
  });

  it('trampling packs a path deeper with every pass, footprints keep the deepest press', () => {
    const t = new SnowTrails();
    t.stamp(2, 2, 0.2, 0.2, 0.1, 0, true);
    const once = t.sample(2, 2);
    t.stamp(2, 2, 0.2, 0.2, 0.1, 0, true);
    expect(t.sample(2, 2)).toBeGreaterThan(once * 1.8);
    t.stamp(3, 3, 0.1, 0.1, 0.8);
    t.stamp(3, 3, 0.1, 0.1, 0.3);
    expect(t.sample(3, 3)).toBeGreaterThan(0.5); // the 0.8 press, not the 0.3 one
  });

  it('a walking villager leaves footprints and walks faster on packed snow', () => {
    const g = new Game(1234);
    const h = g.hero!;
    const x0 = h.x;
    g.issue({ t: 'input', mx: -1, my: 0, act: false });
    for (let i = 0; i < 40; i++) g.step();
    const fresh = x0 - h.x;
    expect(g.trails.activeChunks).toBeGreaterThan(0);
    // Walk back over the same, now trodden, line.
    g.issue({ t: 'input', mx: 1, my: 0, act: false });
    const x1 = h.x;
    for (let i = 0; i < 40; i++) g.step();
    expect(h.x - x1).toBeGreaterThan(fresh);
  });
});

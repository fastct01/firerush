import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { BAL, mobCount, waveKind } from '../src/game/balance';
import { BenchScript, DEFAULT_BENCH, SIEGE, cameraAt, firstMaxWave, parseBenchParams, siegeWave, stageSiege, summarizeSamples } from '../src/perf/benchmark';
import type { FrameSample } from '../src/perf/telemetry';

/**
 * The siege benchmark (perf/benchmark.ts): every defence the campaign has, built and levelled round the
 * furnace, against the director's biggest waves one after another, run as the benchmark runs it (one tick
 * a frame, the script driving the waves). The settlement benchmark, the research one, must not change.
 */

/** Stage the siege and run it for `ticks`, as App does in a benchmark; returns the game and the load it carried. */
function siege(seed: number, ticks: number) {
  const g = new Game(seed, { scenario: 'solo' });
  const layout = stageSiege(g);
  const script = new BenchScript(undefined, 'siege');
  const post = [g.hero!.x, g.hero!.y];
  let peak = 0;
  let sum = 0;
  let drift = 0;
  let hungry = 0;
  const trace: number[] = [];
  for (let t = 0; t < ticks; t++) {
    for (const c of script.commandsFor(g.tick, g.world, g)) g.issue(c);
    // Before the tick, as the script left him: at his post (a club's knock-back within a tick is undone at the next).
    drift = Math.max(drift, Math.hypot(g.hero!.x - post[0], g.hero!.y - post[1]));
    g.step();
    const n = g.raiders;
    peak = Math.max(peak, n);
    sum += n;
    hungry = Math.max(hungry, g.hero?.hunger ?? 99);
    if (t % 100 === 0) trace.push(n, g.kills);
  }
  return { g, layout, peak, mean: sum / ticks, trace, drift, hungry };
}

describe('the siege benchmark', () => {
  it('leaves the settlement benchmark as it was: the default, ?bench, and its script and camera', () => {
    expect(DEFAULT_BENCH.scene).toBe('settlement');
    expect(parseBenchParams(new URLSearchParams('bench'))!.scene).toBe('settlement');
    expect(parseBenchParams(new URLSearchParams('bench=siege'))!.scene).toBe('siege');
    expect(parseBenchParams(new URLSearchParams('bench&scene=siege'))!.scene).toBe('siege');
    expect(parseBenchParams(new URLSearchParams('seed=3'))).toBeNull();
    // The settlement script gives the same commands with or without the scene named, and the tour is the old one.
    const a = new BenchScript();
    const b = new BenchScript(undefined, 'settlement');
    const ga = new Game(1234, { scenario: 'settlement' });
    const gb = new Game(1234, { scenario: 'settlement' });
    for (let t = 0; t < 1300; t++) {
      const ca = a.commandsFor(t, ga.world);
      expect(b.commandsFor(t, gb.world, gb)).toEqual(ca);
      for (const c of ca) { ga.issue(c); gb.issue(c); }
      ga.step();
      gb.step();
    }
    expect(cameraAt(0, 1800)).toEqual([32.5, 32.5, 1.0]);
    expect(cameraAt(1800, 1800)).toEqual([32.5, 32.5, 1.0]);
    // Its summary has the same rows as before; the siege's adds the load.
    const sample: FrameSample = { frame: 1, frameMs: 16, workMs: 4, heatMs: 1, gpuMs: 0, readbackBlockMs: 0, readbackLatencyFrames: 1, readbackLatencyMs: 16, substeps: 1, ticks: 1, quality: 2, gridSize: 128, particles: 0, mobs: 0, sprites: 900 };
    expect(Object.keys(summarizeSamples([sample]))).toEqual(['frameMs', 'workMs', 'heatMs', 'gpuMs', 'readbackBlockMs', 'readbackLatencyFrames', 'readbackLatencyMs']);
    expect(Object.keys(summarizeSamples([sample], 'siege'))).toContain('mobs');
  });

  it('starts at the first boss wave the director sends at full size', () => {
    const w = firstMaxWave();
    expect(mobCount(w)).toBe(BAL.N_MAX);
    expect(mobCount(w - 1)).toBeLessThan(BAL.N_MAX);
    const s = siegeWave();
    expect(s).toBeGreaterThanOrEqual(w);
    expect(mobCount(s)).toBe(BAL.N_MAX);
    expect(waveKind(s)).toBe('boss');
    for (let v = w; v < s; v++) expect(waveKind(v)).not.toBe('boss');
  });

  it('builds every defence the campaign has round the furnace, levelled, with a closed palisade', () => {
    const g = new Game(1234, { scenario: 'solo' });
    const layout = stageSiege(g);
    const all = [...g.world.buildings.values()];
    const of = (t: string) => all.filter((b) => b.type === t);
    expect(of('watchtower')).toHaveLength(8);
    expect(of('heater')).toHaveLength(8);
    expect(of('gate').length + of('gatev').length).toBe(4);
    expect(layout.gaps).toBe(0);
    expect(of('wall').length).toBe(layout.walls);
    for (const b of of('watchtower')) expect(b.level).toBe(SIEGE.towerLevel);
    for (const b of [...of('wall'), ...of('gate'), ...of('gatev')]) expect(b.level).toBe(SIEGE.wallLevel);
    // The barrels stand right behind the palisade, in reach of what gnaws at it (RAID.brazier.range 2.5).
    const f = g.world.furnace()!;
    const cx = f.x + 1, cy = f.y + 1;
    for (const b of of('heater')) expect(SIEGE.ring - Math.max(Math.abs(b.x - cx), Math.abs(b.y - cy))).toBeLessThanOrEqual(2);
    expect(g.raid.next + 1).toBe(siegeWave());
    expect(g.raid.at).toBeLessThanOrEqual(g.time);
    expect(g.endless).toBe(true); // the seventh dawn will not end a long run
  });

  it('holds a full swarm on the field for the whole run, the towers fighting it, and the camp still standing', () => {
    // Level 55 towers on seeds 1234, 7 and 9 over 1800 ticks: about 190-205 on the field on average, 250-275 kills in 3600.
    const r = siege(1234, DEFAULT_BENCH.frames);
    expect(r.g.status).toBe('playing');
    expect(r.peak).toBeGreaterThanOrEqual(250);
    expect(r.mean).toBeGreaterThanOrEqual(150);
    expect(r.g.kills).toBeGreaterThan(100);
    // The palisade is being broken, not untouched.
    expect([...r.g.world.buildings.values()].filter((b) => b.type === 'wall').length).toBeLessThan(r.layout.walls);
    // The hero never leaves his post, and never goes hungry: the stores are kept full.
    expect(r.drift).toBeLessThan(0.01);
    expect(r.hungry).toBe(0);
    expect(r.g.resources.food).toBe(r.g.capacity('food'));
  }, 60_000);

  it('sends the next full wave as soon as the last is over', () => {
    const a = siege(7, 3600);
    expect(a.g.status).toBe('playing');
    expect(a.g.raid.survived).toBeGreaterThanOrEqual(1);
    expect(a.g.waveNo).toBeGreaterThan(siegeWave());
  }, 60_000);

  it('is deterministic for a seed', () => {
    expect(siege(9, 1200).trace).toEqual(siege(9, 1200).trace);
  }, 60_000);
});

import { describe, expect, it } from 'vitest';
import { biteTake, fizzleTake, hearthHitTake, hitTake } from '../src/engine/synth';

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Share of the energy of `x` below `cut` Hz, from a plain DFT on a grid of frequencies up to 3 kHz. */
function lowShare(x: Float32Array, sr: number, cut: number): number {
  let low = 0, all = 0;
  for (let f = 40; f < 3000; f += 40) {
    let re = 0, im = 0;
    for (let i = 0; i < x.length; i++) { re += x[i] * Math.cos((2 * Math.PI * f * i) / sr); im += x[i] * Math.sin((2 * Math.PI * f * i) / sr); }
    const p = re * re + im * im;
    all += p;
    if (f < cut) low += p;
  }
  return low / all;
}

describe('animal attacks', () => {
  const sr = 24000;
  for (const [kind, size] of [['growl', 0.12], ['growl', 0.32], ['growl', 0.75], ['caw', 0], ['hiss', 0]] as const) {
    it(`${kind} (${size}): renders clean, peaks at 0.9 and fades to silence`, () => {
      const x = biteTake(sr, seeded(5), kind, size);
      let peak = 0;
      for (const v of x) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
      expect(peak).toBeCloseTo(0.9, 5);
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3);
    });
  }

  it('the bite lands early, so it falls on the attack frame: the loudest moment of a growl is in its first 0.1 s', () => {
    const x = biteTake(sr, seeded(9), 'growl', 0.32);
    let at = 0;
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[at])) at = i;
    expect(at / sr).toBeLessThan(0.1);
  });

  it('a bear growls deeper than a fox: far more of its growl (after the snap) lies below 300 Hz', () => {
    const growl = (size: number, seed: number) => biteTake(sr, seeded(seed), 'growl', size).slice(Math.round(0.12 * sr));
    for (const seed of [3, 4, 5]) expect(lowShare(growl(0.75, seed), sr, 300)).toBeGreaterThan(2 * lowShare(growl(0.12, seed), sr, 300));
  });
});

describe('the axe hitting an animal', () => {
  const sr = 24000;
  for (const [cry, size] of [['yelp', 0.13], ['yelp', 0.3], ['grunt', 0.75], ['grunt', 1], ['bleat', 0.3], ['bleat', 0.8], ['squeal', 0], ['caw', 0], ['gas', 0]] as const) {
    it(`${cry} (${size}): renders clean, the blow first, and not mostly below 150 Hz (lost on laptop speakers)`, () => {
      const x = hitTake(sr, seeded(7), cry, size);
      let at = 0;
      for (let i = 0; i < x.length; i++) {
        expect(Number.isFinite(x[i])).toBe(true);
        if (Math.abs(x[i]) > Math.abs(x[at])) at = i;
      }
      expect(Math.abs(x[at])).toBeCloseTo(0.9, 5);
      expect(at / sr).toBeLessThan(0.06); // the blow lands with the swing; the cry comes after
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3);
      expect(lowShare(x, sr, 150)).toBeLessThan(0.4);
    });
  }

  it("a bear's grunt is deeper than a wolf's yelp", () => {
    const cry = (c: 'yelp' | 'grunt', size: number, seed: number) => hitTake(sr, seeded(seed), c, size).slice(Math.round(0.05 * sr));
    for (const seed of [3, 4]) expect(lowShare(cry('grunt', 0.75, seed), sr, 400)).toBeGreaterThan(1.5 * lowShare(cry('yelp', 0.3, seed), sr, 400));
  });
});

describe('fire sounds', () => {
  const sr = 24000;
  for (const [name, take] of [['the furnace being broken', hearthHitTake], ['a small fire put out', fizzleTake]] as const) {
    it(`${name}: renders clean, peaks at 0.9, fades to silence, and is not mostly below 150 Hz`, () => {
      for (const seed of [1, 2]) {
        const x = take(sr, seeded(seed));
        let peak = 0;
        for (const v of x) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
        expect(peak).toBeCloseTo(0.9, 5);
        expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3);
        expect(lowShare(x, sr, 150)).toBeLessThan(0.4);
      }
    });
  }

  it('the blow on the furnace lands first: its loudest moment is in the first 0.05 s', () => {
    const x = hearthHitTake(sr, seeded(4));
    let at = 0;
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[at])) at = i;
    expect(at / sr).toBeLessThan(0.05);
  });
});

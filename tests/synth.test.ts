import { describe, expect, it } from 'vitest';
import { bodyFallTake, builtTake, chopTake, crateBreakTake, crateHitTake, metalHitTake, strikeTake, tickTake, wreckTake } from '../src/engine/synth';

/** A small seeded random source, so a take can be rendered twice. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Strength of one frequency in a stretch of the signal (a Hann-windowed DFT bin). */
function bin(x: Float32Array, sr: number, freq: number, from: number, to: number): number {
  const a = Math.round(from * sr), n = Math.round(to * sr) - a;
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const v = x[a + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    re += v * Math.cos((2 * Math.PI * freq * i) / sr);
    im += v * Math.sin((2 * Math.PI * freq * i) / sr);
  }
  return Math.hypot(re, im);
}

/** Strength of a note, allowing for the few cents each take is detuned by. */
function power(x: Float32Array, sr: number, freq: number, from: number, to: number): number {
  let m = 0;
  for (let k = -6; k <= 6; k++) m = Math.max(m, bin(x, sr, freq * (1 + k * 0.001), from, to));
  return m;
}

/** Share of a take's energy below `hz` (an exact DFT of those bins, and Parseval for the whole). */
function lowShare(x: Float32Array, sr: number, hz: number): number {
  const n = x.length;
  let all = 0;
  for (const v of x) all += v * v;
  let low = 0;
  for (let k = 0; k * sr / n < hz; k++) {
    let re = 0, im = 0;
    const w = (2 * Math.PI * k) / n;
    for (let i = 0; i < n; i++) { re += x[i] * Math.cos(w * i); im -= x[i] * Math.sin(w * i); }
    low += (k === 0 ? 1 : 2) * (re * re + im * im) / n;
  }
  return low / all;
}

const fall = (w: number) => (sr: number, rand?: () => number) => bodyFallTake(sr, rand, w);

describe('modelled sounds', () => {
  for (const [name, take, seconds] of [
    ['chop', chopTake, 0.5], ['tick', tickTake, 1.3], ['strike', strikeTake, 0.4], ['building done', builtTake, 1.3],
    ['hare falling', fall(0), 0.6], ['wolf falling', fall(0.5), 0.775], ['bear falling', fall(1), 0.95],
    ['crate hit', crateHitTake, 0.4], ['crate breaking', crateBreakTake, 1.1],
  ] as const) {
    it(`${name}: finite, peaks at 0.9 and fades out to silence`, () => {
      const x = take(48000, seeded(7));
      expect(x.length).toBe(Math.round(48000 * seconds));
      let peak = 0;
      for (const v of x) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
      expect(peak).toBeCloseTo(0.9, 5);
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-4);
    });

    it(`${name}: the same seed renders the same take, another seed a different one`, () => {
      const a = take(48000, seeded(1));
      expect(take(48000, seeded(1))).toEqual(a);
      expect(take(48000, seeded(2))).not.toEqual(a);
    });
  }

  // The old flump and strike sat almost all below 150 Hz, which laptop and phone speakers barely play.
  it('falls: audible on small speakers, and the bigger the body, the lower', () => {
    const sr = 48000;
    const share = [0, 0.5, 1].map((w) => [1, 2, 3].reduce((m, s) => m + lowShare(bodyFallTake(sr, seeded(s), w), sr, 150), 0) / 3);
    for (const v of share) expect(v).toBeLessThan(0.65);
    expect(share[2]).toBeGreaterThan(share[0] + 0.1);
  });

  it('strike: a thwack, not a boom', () => {
    const sr = 48000;
    for (const s of [1, 2, 3]) expect(lowShare(strikeTake(sr, seeded(s)), sr, 150)).toBeLessThan(0.4);
  });

  it('tick: rises E6, G6, then lands on C7', () => {
    const sr = 48000;
    const x = tickTake(sr, seeded(3));
    const strongest = (from: number, to: number) =>
      [['E6', 1318.5], ['G6', 1568], ['C7', 2093]].sort((p, q) => power(x, sr, +q[1], from, to) - power(x, sr, +p[1], from, to))[0][0];
    expect(strongest(0.01, 0.09)).toBe('E6');
    expect(strongest(0.11, 0.26)).toBe('G6');
    expect(strongest(0.3, 0.6)).toBe('C7');
  });
});

// A mutant's blow on a steel building and a building coming down (2026-12-02: the user wanted the breaking "more
// metallic"). Each take is a little longer or shorter than the last, so they have checks of their own.
describe('steel building sounds', () => {
  for (const [name, take, shortest, longest, low] of [
    ['a blow on steel', metalHitTake, 0.4, 0.48, 0.4], ['a building coming down', wreckTake, 1.75, 1.95, 0.5],
  ] as const) {
    it(`${name}: finite, ${shortest}-${longest} s, peaks at 0.9 and fades out to silence`, () => {
      for (const s of [1, 2, 3]) {
        const x = take(48000, seeded(s));
        expect(x.length).toBeGreaterThanOrEqual(Math.round(48000 * shortest));
        expect(x.length).toBeLessThanOrEqual(Math.round(48000 * longest));
        let peak = 0;
        for (const v of x) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); }
        expect(peak).toBeCloseTo(0.9, 5);
        expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-4);
      }
    });

    it(`${name}: the same seed renders the same take, another seed a different one`, () => {
      const a = take(48000, seeded(1));
      expect(take(48000, seeded(1))).toEqual(a);
      expect(take(48000, seeded(2))).not.toEqual(a);
    });

    it(`${name}: heard on small speakers, not a boom (under ${low} of it below 150 Hz)`, () => {
      for (const s of [1, 2, 3]) expect(lowShare(take(24000, seeded(s)), 24000, 150)).toBeLessThan(low);
    });
  }
});

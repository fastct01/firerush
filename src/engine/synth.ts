/**
 * Sounds rendered sample by sample from small physical models, in place of WebAudio pitch sweeps
 * and AI-generated clips. A struck object rings as damped modes, each with its own pitch and
 * decay, driven by the force of the blow: a short blow (steel on frozen wood) reaches the high
 * modes, a long soft one (a blade into fur, a body into snow) only the low ones. Noise adds the
 * crack, the wet and the crunch, and the result is played into a space. Keep an eye on the
 * balance: energy below 150 Hz is lost on laptop and phone speakers (tests/synth.test.ts checks).
 * These are pure functions of the sample rate and a random source, so every call renders a
 * slightly different take, the way no two real strokes are alike.
 */

type Rand = () => number;

/** Add a damped sine (one vibration mode) into `out`, starting at `at` seconds. `decay` is the time constant (s). */
function mode(out: Float32Array, sr: number, at: number, freq: number, amp: number, decay: number, attack = 0): void {
  if (freq >= sr * 0.45 || amp <= 0) return;
  const start = Math.round(at * sr);
  const n = Math.min(out.length - start, Math.ceil(decay * 7 * sr)); // to -60 dB
  const w = (2 * Math.PI * freq) / sr;
  const k = Math.exp(-1 / (decay * sr));
  const atk = Math.max(1, attack * sr);
  let env = amp;
  for (let i = 0; i < n; i++) {
    out[start + i] += env * (i < atk ? i / atk : 1) * Math.sin(w * i);
    env *= k;
  }
}

/** RBJ biquad, in place. */
function filter(x: Float32Array, sr: number, type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number): Float32Array {
  const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
  const c = Math.cos(w);
  const a = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lowpass') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  else { b0 = a; b1 = 0; b2 = -a; }
  const a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

/** Add a burst of filtered noise that dies away with time constant `decay` (s), swelling in over `rise` (s) if given. */
function noise(
  out: Float32Array, sr: number, rand: Rand, at: number, decay: number, amp: number,
  type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number, rise = 0,
): void {
  const start = Math.round(at * sr);
  const n = Math.min(out.length - start, Math.ceil(decay * 7 * sr));
  if (n <= 0) return;
  const buf = new Float32Array(n);
  const k = Math.exp(-1 / (decay * sr));
  const r = rise > 0 ? Math.exp(-1 / (rise * sr)) : 0;
  let env = amp, grow = 1;
  for (let i = 0; i < n; i++) { grow *= r; buf[i] = (rand() * 2 - 1) * env * (1 - grow); env *= k; }
  filter(buf, sr, type, freq, q);
  for (let i = 0; i < n; i++) out[start + i] += buf[i];
}

/** One vibration mode of a struck body: frequency (Hz), strength, decay time constant (s). */
type Mode = [freq: number, amp: number, decay: number];

/**
 * The force of a blow that lasts `dur` seconds: a half-sine pulse of unit area, roughened by
 * `grit` (0..1) of noise. A short pulse (steel on frozen wood) reaches the high modes; a long
 * one (a blade through fur, a body into snow) only the low ones, which is what makes it dull.
 */
function contact(sr: number, rand: Rand, dur: number, grit: number): Float32Array {
  const n = Math.max(2, Math.round(dur * sr));
  const x = new Float32Array(n);
  const peak = Math.PI / (2 * n);
  for (let i = 0; i < n; i++) x[i] = peak * Math.sin((Math.PI * (i + 0.5)) / n) * (1 + grit * (rand() * 2 - 1));
  return x;
}

/**
 * Ring a body's modes with the force `x`, into `out` from `at` seconds: each mode is a damped
 * resonator driven by the blow, so it takes whatever the contact gives it, and no two strokes
 * excite a body alike. An impulse of 1 rings a mode at its `amp`.
 */
function ring(out: Float32Array, sr: number, at: number, x: Float32Array, modes: Mode[]): void {
  const start = Math.round(at * sr);
  for (const [freq, amp, decay] of modes) {
    if (freq >= sr * 0.45 || amp <= 0) continue;
    const w = (2 * Math.PI * freq) / sr;
    const r = Math.exp(-1 / (decay * sr));
    const c1 = 2 * r * Math.cos(w), c2 = -r * r, g = amp * Math.sin(w);
    const n = Math.min(out.length - start, x.length + Math.ceil(decay * 7 * sr));
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const y = (i < x.length ? g * x[i] : 0) + c1 * y1 + c2 * y2;
      out[start + i] += y;
      y2 = y1; y1 = y;
    }
  }
}

/**
 * `n` modes scattered evenly in pitch (at random within each step) from `lo` to `hi` Hz, the
 * way a log or a carcass has many close, unrelated modes rather than a few tuned ones: strength
 * falling as f^-tilt, each one's decay set by the material's loss factor `eta`
 * (tau = 1 / (pi f eta): the higher, the sooner gone), at most `cap` s.
 */
function modesOf(rand: Rand, n: number, lo: number, hi: number, tilt: number, eta: number, cap: number, gain = 1): Mode[] {
  const out: Mode[] = [];
  for (let i = 0; i < n; i++) {
    const f = lo * Math.pow(hi / lo, (i + rand()) / n);
    out.push([f, (gain / Math.sqrt(n)) * Math.pow(lo / f, tilt) * (0.35 + 0.65 * rand()), Math.min(cap, 1 / (Math.PI * f * eta))]);
  }
  return out;
}

/**
 * Snow grains giving way: tiny clicks, crowded at first and thinning out over `dur` s, starting
 * near `rate` a second. This is what makes snow sound like snow and not like earth.
 */
function crunch(out: Float32Array, sr: number, rand: Rand, at: number, dur: number, rate: number, amp: number): void {
  for (let t = 0; t < dur;) {
    const k = 1 - t / dur;
    noise(out, sr, rand, at + t, 0.0003 + rand() * 0.0007, amp * k * (0.35 + 0.65 * rand()), 'bandpass', 1300 + rand() * 3700, 1.4);
    t += -Math.log(1 - rand() * 0.999) / (rate * (0.15 + k));
  }
}

/**
 * Flesh giving under a blow: mid-band noise whose loudness lurches irregularly (a slow random
 * wobble), which is what reads as wet rather than as hiss.
 */
function squelch(out: Float32Array, sr: number, rand: Rand, at: number, decay: number, amp: number, freq: number): void {
  const start = Math.round(at * sr);
  const n = Math.min(out.length - start, Math.ceil(decay * 6 * sr));
  if (n <= 0) return;
  const wob = new Float32Array(n);
  for (let i = 0; i < n; i++) wob[i] = rand() * 2 - 1;
  filter(filter(wob, sr, 'lowpass', 60, 0.7), sr, 'lowpass', 60, 0.7);
  let rms = 0;
  for (let i = 0; i < n; i++) rms += wob[i] * wob[i];
  rms = Math.sqrt(rms / n) || 1;
  const buf = new Float32Array(n);
  const k = Math.exp(-1 / (decay * sr));
  let env = amp;
  for (let i = 0; i < n; i++) {
    buf[i] = (rand() * 2 - 1) * env * Math.min(1.6, Math.abs(wob[i]) / rms);
    env *= k;
  }
  filter(filter(buf, sr, 'bandpass', freq, 0.8), sr, 'lowpass', 2600, 0.7);
  for (let i = 0; i < n; i++) out[start + i] += buf[i];
}

/**
 * A Schroeder reverb: four damped combs into two allpasses. `size` scales the room, `time` is
 * its T60 (s), `damp` 0..1 how fast the highs die, `wet` how much of it is mixed in.
 */
function space(x: Float32Array, sr: number, size: number, time: number, damp: number, wet: number): void {
  const tail = new Float32Array(x.length);
  const combs = [25.3, 26.9, 29.0, 30.7, 32.2, 33.8, 35.3, 36.7]; // Freeverb's spacing, so the echoes never line up
  for (const ms of combs) {
    const d = Math.max(1, Math.round((ms * size * sr) / 1000));
    const g = Math.pow(10, (-3 * d) / (sr * time));
    const line = new Float32Array(d);
    let p = 0, lp = 0;
    for (let i = 0; i < x.length; i++) {
      const y = line[p];
      lp = y * (1 - damp) + lp * damp;
      line[p] = x[i] + lp * g;
      if (++p === d) p = 0;
      tail[i] += y / combs.length;
    }
  }
  for (const ms of [12.6, 10.0, 7.7, 5.1]) {
    const d = Math.max(1, Math.round((ms * sr) / 1000));
    const line = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < x.length; i++) {
      const v = line[p];
      line[p] = tail[i] + v * 0.5;
      tail[i] = v - tail[i];
      if (++p === d) p = 0;
    }
  }
  for (let i = 0; i < x.length; i++) x[i] += tail[i] * wet;
}

/** Scale to a peak of `peak` and fade the last `fade` seconds to silence. */
function finish(x: Float32Array, sr: number, peak: number, fade: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  const s = m > 0 ? peak / m : 0;
  const f = Math.round(fade * sr);
  for (let i = 0; i < x.length; i++) {
    const r = x.length - i;
    x[i] *= s * (r < f ? 0.5 - 0.5 * Math.cos((Math.PI * r) / f) : 1);
  }
  return x;
}

/** Echoes off the trunks round about: each a delayed, duller copy of what came before. */
function trees(out: Float32Array, sr: number, echoes: [delay: number, gain: number][], dull: number): void {
  const dry = out.slice();
  for (const [delay, gain] of echoes) {
    const echo = filter(dry.slice(), sr, 'lowpass', dull, 0.7);
    const d = Math.round(delay * sr);
    for (let i = d; i < out.length; i++) out[i] += echo[i - d] * gain;
  }
}

/**
 * An axe biting into a frozen trunk, out in the snow. Steel on hard wood is a very short blow,
 * so it reaches high up the trunk's modes: a crisp, unpitched "tchok". The wood rings as many
 * close, unrelated modes (not a few tuned ones, which is what made the old chop a woodblock),
 * damped hard because the blade is stuck in it and the wood is frozen, the high ones first. The
 * trunk's bulk thumps under it, the handle gives a short springy buzz in the hands, fibres
 * crackle as the cut opens, and the trees around send back two dull slaps. About 0.5 s.
 */
export function chopTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 0.5));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s; // jitter
  const t0 = 0.003;
  const blow = contact(sr, rand, 0.00035 * j(0.3), 0.5);
  // The edge going in: a hard little crack before the wood answers.
  noise(out, sr, rand, t0, 0.0011, 1.6, 'highpass', 2400 * j(0.1), 0.7);
  noise(out, sr, rand, t0, 0.002, 0.5, 'bandpass', 3800 * j(0.15), 1.2); // the fibres it cuts
  // The trunk: dense, unpitched modes, the high ones gone in a few milliseconds.
  ring(out, sr, t0, blow, modesOf(rand, 48, 170, 5200, -0.65, 0.025 * j(0.2), 0.03, 2.0));
  // Its bulk: a low thump with no pitch glide.
  ring(out, sr, t0, contact(sr, rand, 0.0025, 0.2), [[80 * j(0.15), 0.22, 0.025], [128 * j(0.12), 0.14, 0.018]]);
  // The handle flexing in the hands.
  ring(out, sr, t0 + 0.0008, blow, [[215 * j(0.1), 0.07, 0.03], [610 * j(0.1), 0.04, 0.015]]);
  // Fibres parting: a crackle through the first 70 ms, fading.
  const ticks = 6 + Math.floor(rand() * 7);
  for (let i = 0; i < ticks; i++) {
    const at = t0 + 0.003 + Math.pow(rand(), 1.8) * 0.07;
    noise(out, sr, rand, at, 0.0004 + rand() * 0.0008, 0.35 * (1 - (at - t0) / 0.08) * j(0.4), 'bandpass', 1800 + rand() * 3400, 1.6);
  }
  // The forest answers, then a short, damped space.
  trees(out, sr, [[0.06 + rand() * 0.04, 0.14], [0.13 + rand() * 0.06, 0.08]], 1800);
  space(out, sr, 1.2, 0.45, 0.6, 0.08);
  filter(out, sr, 'highpass', 45, 0.7); // nothing below what a trunk can make
  return finish(out, sr, 0.9, 0.05);
}

/**
 * Your axe striking an animal: no wood and no ring. The blade goes through fur into flesh, a
 * long, soft blow that only reaches the low modes, so the body answers with a dull, heavy
 * "thwack" from the chest. Over it: the edge's short bite through hide, the flesh giving
 * (wet, lurching noise), a few fibres of sinew tearing, and fur brushed aside a moment
 * before. Outdoors, nearly dry. About 0.4 s.
 */
export function strikeTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 0.4));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const t0 = 0.014;
  // Fur parting just ahead of the blade.
  noise(out, sr, rand, t0 - 0.012, 0.006, 0.08, 'highpass', 4200 * j(0.1), 0.7, 0.006);
  // The blow: soft and long, so the carcass knocks low and dull.
  const blow = contact(sr, rand, 0.0016 * j(0.25), 0.6);
  ring(out, sr, t0, blow, [[105 * j(0.2), 0.12, 0.028], [175 * j(0.15), 0.1, 0.02]]); // the chest
  ring(out, sr, t0, blow, modesOf(rand, 18, 180, 2400, -0.6, 0.07, 0.02, 1.2)); // flesh and bone
  // The edge biting through hide: a short, bright "chk".
  noise(out, sr, rand, t0, 0.003, 1.6, 'lowpass', 2800 * j(0.15), 0.7); // the hide taking the blow
  noise(out, sr, rand, t0, 0.0018, 0.8, 'bandpass', 3000 * j(0.15), 1.1);
  // The flesh giving, wet.
  squelch(out, sr, rand, t0 + 0.002, 0.05 * j(0.2), 2.6, 1000 * j(0.2));
  // Sinew and hide tearing.
  const tears = 3 + Math.floor(rand() * 5);
  for (let i = 0; i < tears; i++) {
    const at = t0 + 0.004 + Math.pow(rand(), 1.4) * 0.06;
    noise(out, sr, rand, at, 0.0006 + rand() * 0.001, 0.3 * j(0.5), 'bandpass', 1300 + rand() * 2200, 1.8);
  }
  space(out, sr, 1.0, 0.3, 0.65, 0.05);
  filter(out, sr, 'highpass', 45, 0.7);
  return finish(out, sr, 0.9, 0.05);
}

/**
 * An animal's body dropping onto snow. `weight` 0..1: a hare (0) is a light pat, a wolf or deer
 * (0.5) a muffled thump, a bear or moose (1) a heavy slump, lower, longer and with more after it.
 * Snow gives under it, so the blow is slow and dull: the body booms low, the snow packs with a
 * "whumpf" and crunches as its grains give way, a little powder hisses up, then the legs and
 * head come down a beat later. Snow swallows the echo. 0.6 to 0.95 s.
 */
export function bodyFallTake(sr: number, rand: Rand = Math.random, weight = 0.5): Float32Array {
  const w = Math.max(0, Math.min(1, weight));
  const out = new Float32Array(Math.round(sr * (0.6 + 0.35 * w)));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const t0 = 0.004;
  const f0 = (200 - 130 * w) * j(0.1); // the body's lowest thump: the bigger, the lower
  // The body landing: a slow blow, the snow giving under it.
  const hit = contact(sr, rand, (0.003 + 0.004 * w) * j(0.2), 0.4);
  ring(out, sr, t0, hit, [[f0, 0.12 + 0.16 * w, 0.035 + 0.025 * w], [f0 * 1.68, 0.22, 0.025], [f0 * 2.55, 0.2, 0.018], [f0 * 3.6, 0.12, 0.014]]);
  ring(out, sr, t0, hit, modesOf(rand, 12, f0 * 1.4, 1400, -0.1, 0.1, 0.02, 1.4)); // flesh and fur
  // The snow packing down under it, and its grains giving way.
  noise(out, sr, rand, t0, 0.05 + 0.07 * w, 1.4 + 0.6 * w, 'bandpass', 420 - 100 * w, 0.6, 0.006 + 0.01 * w);
  crunch(out, sr, rand, t0 + 0.002, 0.1 + 0.14 * w, 420 + 260 * w, 0.55);
  // Powder thrown up.
  noise(out, sr, rand, t0 + 0.008, 0.06 + 0.06 * w, 0.06 + 0.03 * w, 'highpass', 3200, 0.7, 0.015);
  // The legs and the head coming down after it: smaller, higher, a beat later.
  const flops = 1 + Math.floor(rand() * (1.5 + 2 * w));
  for (let i = 0; i < flops; i++) {
    const at = t0 + 0.07 + rand() * (0.13 + 0.12 * w);
    const k = (0.25 + 0.25 * rand()) * (1 - i * 0.2);
    ring(out, sr, at, contact(sr, rand, 0.005 + 0.004 * w, 0.4), [[f0 * (1.4 + rand() * 0.6), k * 0.6, 0.025], [f0 * 2.6 * j(0.1), k * 0.3, 0.015]]);
    crunch(out, sr, rand, at, 0.04 + 0.04 * w, 300, 0.6 * k);
  }
  space(out, sr, 0.8, 0.25, 0.7, 0.03); // snow swallows the echo
  filter(out, sr, 'highpass', 30, 0.7);
  return finish(out, sr, 0.9, 0.06);
}

const NOTE = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** A marimba bar: rosewood tuned so its first overtones sit near 4x and 10x, with a soft yarn mallet. */
function marimba(out: Float32Array, sr: number, rand: Rand, at: number, freq: number, vel: number): void {
  const ring = 0.11 * Math.pow(1047 / freq, 0.6); // low bars ring longer
  mode(out, sr, at, freq, vel, ring, 0.0018);
  mode(out, sr, at, freq * 1.0015, vel * 0.22, ring * 1.7, 0.004); // the tube resonator blooming under it
  mode(out, sr, at, freq * 3.93, vel * 0.22, ring * 0.28, 0.0012);
  mode(out, sr, at, freq * 9.4, vel * 0.05, ring * 0.1, 0.0008);
  noise(out, sr, rand, at, 0.003, vel * 0.18, 'lowpass', 900, 0.7); // the mallet's soft thump
}

/** A glockenspiel bar: steel, with the free bar's stretched overtones and a hard little mallet click. */
function glock(out: Float32Array, sr: number, rand: Rand, at: number, freq: number, vel: number): void {
  const ratios = [1, 2.76, 5.4, 8.93];
  const amps = [1, 0.3, 0.1, 0.04];
  const rings = [0.42, 0.16, 0.06, 0.03];
  ratios.forEach((r, i) => mode(out, sr, at, freq * r, vel * amps[i], rings[i], 0.0003));
  noise(out, sr, rand, at, 0.0007, vel * 0.25, 'highpass', 5000, 0.7);
}

/**
 * A story step ticked off: the same little rising C-major run as before (E, G, then a lift up
 * to C), played as a person would on a marimba with a glockenspiel doubling it an octave up,
 * the last stroke landing with both mallets and ringing out in a small room. Timing, touch and
 * tuning wander a little from take to take. About 1.3 s.
 */
export function tickTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 1.3));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const cents = () => Math.pow(2, ((rand() * 2 - 1) * 3) / 1200);
  const hum = () => (rand() * 2 - 1) * 0.006;
  // The run is led by the marimba with light glockenspiel strokes; the landing is the accent.
  const notes: [number, number, number, number][] = [ // [time s, glockenspiel midi (E6, G6, C7), marimba, glockenspiel velocity]
    [0.005, 88, 0.78, 0.3],
    [0.098, 91, 0.84, 0.36],
    [0.275, 96, 1.0, 0.75],
  ];
  for (const [t, m, mv, gv] of notes) {
    const at = t + (t > 0.01 ? hum() : 0);
    marimba(out, sr, rand, at, NOTE(m - 12) * cents(), 0.45 * mv * j(0.08));
    glock(out, sr, rand, at + 0.002 + rand() * 0.004, NOTE(m) * cents(), gv * j(0.1));
  }
  // The landing: the other mallet adds the fifth below, a hair late and softer.
  marimba(out, sr, rand, 0.275 + 0.008 + rand() * 0.008, NOTE(79) * cents(), 0.25 * j(0.1));
  space(out, sr, 0.9, 0.7, 0.45, 0.15);
  filter(out, sr, 'highpass', 90, 0.7);
  return finish(out, sr, 0.9, 0.25);
}

/** A formant of a mouth or a throat: centre (Hz), sharpness, strength. */
type Formant = [freq: number, q: number, gain: number];

/** Scale `x` so its loudest sample is `peak`. */
function toPeak(x: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}

/**
 * An animal's voice, `dur` s long: a pulse train at `f0` Hz (gliding by `glide` of itself over the
 * length) for the vocal folds, its period wandering and every other pulse weaker by `rough` (the
 * rattle that makes a growl a growl rather than a hum), tilted down like a real glottis, through
 * the formants of the mouth, with `breath` of noise on top. Swells in over `rise` s and dies away.
 * Returned on its own, loudest sample 1.
 */
function voice(sr: number, rand: Rand, dur: number, f0: number, glide: number, formants: Formant[], rough: number, breath: number, rise: number): Float32Array {
  const n = Math.round(dur * sr);
  const src = new Float32Array(n);
  for (let t = 0, k = 0; t < dur; k++) {
    const i = Math.round(t * sr);
    if (i >= n) break;
    src[i] += (k % 2 ? 1 - rough * 0.7 : 1) * (1 + (rand() * 2 - 1) * 0.35 * rough);
    t += 1 / (f0 * (1 + (glide * t) / dur) * (1 + (rand() * 2 - 1) * 0.07 * rough));
  }
  filter(filter(src, sr, 'lowpass', Math.max(250, f0 * 2.5), 0.6), sr, 'lowpass', Math.max(500, f0 * 5), 0.6);
  // A growl flutters: its loudness shakes at an uneven 15 to 30 times a second.
  const flutter = new Float32Array(n);
  for (let i = 0, ph = rand() * 6.28, rate = 22; i < n; i++) {
    if (i % 256 === 0) rate = 15 + 15 * rand();
    ph += (2 * Math.PI * rate) / sr;
    flutter[i] = 1 - 0.4 * rough * (0.5 + 0.5 * Math.sin(ph));
  }
  const env = (i: number) => {
    const t = i / sr;
    return flutter[i] * Math.min(1, t / rise) * Math.exp(-Math.max(0, t - rise) / (dur * 0.45)) * Math.min(1, (n - i) / (0.02 * sr));
  };
  const out = new Float32Array(n);
  for (const [f, q, g] of formants) {
    const b = src.slice();
    filter(b, sr, 'bandpass', f, q);
    for (let i = 0; i < n; i++) out[i] += b[i] * g;
  }
  // Breath, as loud on average as `breath` of the voiced sound (by RMS: a deep voice's pulses are
  // sparse, and matched by peak the breath would drown it into a hiss).
  const rms = (x: Float32Array) => { let a = 0; for (let i = 0; i < x.length; i++) a += x[i] * x[i]; return Math.sqrt(a / x.length) || 1; };
  const air = new Float32Array(n);
  for (let i = 0; i < n; i++) air[i] = rand() * 2 - 1;
  filter(filter(air, sr, 'bandpass', formants[1][0] * 1.4, 0.7), sr, 'highpass', 700, 0.7);
  const k = (breath * rms(out)) / rms(air);
  for (let i = 0; i < n; i++) air[i] *= k;
  for (let i = 0; i < n; i++) out[i] = (out[i] + air[i]) * env(i);
  return toPeak(out, 1);
}

/** Mix `x` into `out` at `at` s, its loudest sample scaled to `peak`. */
function mixIn(out: Float32Array, sr: number, at: number, x: Float32Array, peak: number): void {
  toPeak(x, peak);
  const start = Math.round(at * sr);
  for (let i = 0; i < x.length && start + i < out.length; i++) out[start + i] += x[i];
}

/** Something hit by a bite or a peck: soft flesh and fur under the blow, `size` 0..1 for the beast doing it. */
function bitten(out: Float32Array, sr: number, rand: Rand, at: number, size: number): void {
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const hit = new Float32Array(Math.round(sr * 0.2));
  ring(hit, sr, 0, contact(sr, rand, (0.002 + 0.002 * size) * j(0.2), 0.5), [[150 * j(0.15), 0.12, 0.03], [240 * j(0.15), 0.1, 0.022]]);
  ring(hit, sr, 0, contact(sr, rand, 0.0015, 0.5), modesOf(rand, 12, 250, 2200, -0.5, 0.08, 0.018, 1));
  squelch(hit, sr, rand, 0.003, 0.03 + 0.02 * size, 1, 900 * j(0.2)); // teeth into it, wet
  noise(hit, sr, rand, 0, 0.012, 0.25, 'highpass', 3600, 0.7); // fur and cloth
  mixIn(out, sr, at, hit, 0.55 + 0.25 * size);
}

/**
 * An animal going for someone. Not played: the user had animal attacks silenced on 2026-11-28 (main.ts
 * 'bite'); kept, with its tests, should they want one back. `kind` picks the voice:
 *  - 'growl' (a fox, a wolf, a boar, a bear, the big ones): a snarl rising as it lunges, the
 *    teeth snapping shut (a hard clack and the jaw's small rebound), the bite landing (a dull
 *    hit on the body, a wet tear), then the growl it worries its prey with. `size` 0..1 takes
 *    it from a fox's yappy snarl to a bear's deep, rattling one: a bigger throat sounds lower and
 *    darker, and a bigger jaw clacks lower and heavier.
 *  - 'caw' (the raven): a harsh, rattling caw and a beak's sharp peck.
 *  - 'hiss' (the fume): gas hissing up and a soft, muffled puff as it closes over you.
 * The bite itself is near the start (about 40 ms in), so it lands with the attack frame. 0.5 to 0.7 s.
 */
export function biteTake(sr: number, rand: Rand = Math.random, kind: 'growl' | 'caw' | 'hiss' = 'growl', size = 0.4): Float32Array {
  const s = Math.max(0, Math.min(1, size));
  const out = new Float32Array(Math.round(sr * (0.5 + 0.2 * s)));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  const snap = 0.04 * j(0.15);
  if (kind === 'hiss') {
    noise(out, sr, rand, 0, 0.12, 0.6, 'bandpass', 3800 * j(0.1), 0.8, 0.1); // the gas, swelling
    noise(out, sr, rand, 0.005, 0.2, 0.25, 'highpass', 6000, 0.7, 0.12);
    noise(out, sr, rand, snap + 0.06, 0.08, 1.2, 'lowpass', 380 * j(0.15), 0.7, 0.01); // the puff
    bitten(out, sr, rand, snap + 0.06, 0.2);
  } else if (kind === 'caw') {
    const caw = voice(sr, rand, 0.2 * j(0.15), 520 * j(0.1), -0.18, [[1150 * j(0.08), 4, 1], [2100 * j(0.08), 5, 0.8], [3300, 6, 0.35]], 0.85, 0.35, 0.015);
    mixIn(out, sr, 0, caw, 0.6);
    // The beak: a hard, bright peck.
    const peck = new Float32Array(Math.round(sr * 0.05));
    ring(peck, sr, 0, contact(sr, rand, 0.00025, 0.3), modesOf(rand, 10, 1800, 6500, 0.2, 0.05, 0.006, 1));
    mixIn(out, sr, snap + 0.12, peck, 0.75);
    bitten(out, sr, rand, snap + 0.125, 0);
  } else {
    // The throat: the bigger the beast, the lower its voice and the darker its mouth.
    const f0 = 230 * Math.pow(0.3, s) * j(0.08);
    const k = (1.15 - 0.45 * s) * j(0.06);
    const mouth: Formant[] = [[620 * k, 3, 1], [1250 * k, 4, 0.7], [2550 * k, 5, 0.3]];
    // A snarl as it lunges, cut off by the snap...
    const lunge = voice(sr, rand, snap + 0.03, f0 * 1.15, 0.25, mouth, 0.6 + 0.3 * s, 0.4, snap * 0.8);
    mixIn(out, sr, 0, lunge, 0.35);
    // ...the teeth meeting, and the jaw's small rebound...
    for (const [at, peak] of [[snap, 0.85], [snap + (0.018 + 0.012 * rand()) * (1 + s), 0.3]]) {
      const clack = new Float32Array(Math.round(sr * 0.06));
      ring(clack, sr, 0, contact(sr, rand, (0.0002 + 0.0005 * s) * j(0.2), 0.3), modesOf(rand, 12, 1500 - 700 * s, 5200 - 2200 * s, 0, 0.06, 0.008, 1));
      mixIn(out, sr, at, clack, peak);
    }
    // ...the bite landing...
    bitten(out, sr, rand, snap + 0.004, s);
    // ...and the growl it worries its prey with, rattling and falling away.
    const worry = voice(sr, rand, (0.28 + 0.2 * s) * j(0.1), f0, -0.12, mouth, 0.55 + 0.35 * s, 0.45, 0.03);
    mixIn(out, sr, snap + 0.03, worry, 0.5 + 0.1 * s);
  }
  space(out, sr, 1.0, 0.35, 0.6, 0.05);
  filter(out, sr, 'highpass', 60, 0.7);
  return finish(out, sr, 0.9, 0.05);
}

/** What an animal sounds like when your axe hits it (hitTake). */
export type HitCry = 'yelp' | 'grunt' | 'bleat' | 'squeal' | 'caw' | 'gas';

/**
 * Your axe hitting an animal: the meat taking the blow and the animal crying out. `cry` is its
 * voice and `size` 0..1 how big it is:
 *  - the blow: the edge's short bright "shk", a punchy thwack from the body (a sharp contact
 *    ringing the chest low and the flesh across the mids: lower and heavier the bigger it is),
 *    the hide slapping and a short wet give;
 *  - the cry, starting just after: a yelp (a fox, a wolf, a boar: high, falling fast), a pained,
 *    rattling grunt (a bear and anything bigger), a bleat (a deer, lower for a moose), a hare's
 *    thin squeal or the raven's squawk. The fume has no body and no voice: the blade goes through
 *    gas with a soft rush and a hiss.
 * The blow is at the very start, so it lands with the swing. About 0.35 to 0.5 s.
 */
export function hitTake(sr: number, rand: Rand = Math.random, cry: HitCry = 'yelp', size = 0.3): Float32Array {
  const s = Math.max(0, Math.min(1, size));
  const out = new Float32Array(Math.round(sr * (0.4 + 0.12 * s)));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  const t0 = 0.004;
  if (cry === 'gas') {
    noise(out, sr, rand, t0, 0.06, 1, 'bandpass', 900 * j(0.15), 0.7, 0.01); // the blade through it
    noise(out, sr, rand, t0 + 0.01, 0.12, 0.35, 'bandpass', 4200 * j(0.1), 0.8, 0.03); // gas hissing out of the cut
    noise(out, sr, rand, t0 + 0.02, 0.06, 0.5, 'lowpass', 300, 0.7, 0.01);
  } else {
    const blow = new Float32Array(out.length);
    // The edge going in.
    noise(blow, sr, rand, t0, 0.004, 0.5, 'highpass', 3000 * j(0.1), 0.7);
    ring(blow, sr, t0, contact(sr, rand, 0.0003, 0.3), [[2900 * j(0.05), 0.05, 0.02], [4300 * j(0.05), 0.03, 0.012]]); // a faint ring of the steel
    // The thwack: a fairly sharp contact, so it punches, ringing the chest low and the flesh across the mids.
    const f1 = (185 - 45 * s) * j(0.1); // not much lower than 140 Hz: laptop and phone speakers lose what is
    const hit = contact(sr, rand, (0.0011 + 0.0012 * s) * j(0.2), 0.5);
    ring(blow, sr, t0, hit, [[f1, 0.5, 0.04 + 0.02 * s], [f1 * 1.7, 0.3, 0.03], [f1 * 2.6, 0.18, 0.02]]);
    ring(blow, sr, t0, hit, modesOf(rand, 14, 220, 2000, -0.35, 0.08, 0.02, 1.4));
    noise(blow, sr, rand, t0, 0.012, 0.9, 'bandpass', 1300 * j(0.15), 0.9); // the hide slapping
    squelch(blow, sr, rand, t0 + 0.003, 0.03 + 0.02 * s, 0.7, 850 * j(0.2)); // a short, wet give
    mixIn(out, sr, 0, blow, 0.9);
    // The animal crying out.
    const v: [number, number, Formant[], number, number, number, number] = // f0, glide, mouth, rough, breath, dur, peak
      cry === 'grunt' ? [(150 - 45 * Math.max(0, s - 0.7) / 0.3) * j(0.08), -0.25, [[520, 3, 1], [1100, 4, 0.6], [2300, 5, 0.25]], 0.8, 0.4, 0.24, 0.6]
      : cry === 'bleat' ? [(330 - 190 * s) * j(0.06), -0.15, [[750 * (1.1 - 0.3 * s), 4, 1], [1650 * (1.1 - 0.3 * s), 5, 0.7], [2700, 6, 0.3]], 0.35, 0.2, 0.22, 0.5]
      : cry === 'squeal' ? [1100 * j(0.08), -0.1, [[1400, 4, 1], [2800, 5, 0.6], [4200, 6, 0.3]], 0.2, 0.25, 0.12, 0.4]
      : cry === 'caw' ? [600 * j(0.1), -0.25, [[1150, 4, 1], [2100, 5, 0.8], [3300, 6, 0.35]], 0.8, 0.35, 0.14, 0.5]
      : [900 * Math.pow(0.55, s / 0.5) * j(0.08), -0.35, [[900 * (1.3 - 0.5 * s), 4, 1], [1900 * (1.3 - 0.5 * s), 5, 0.65], [3000, 6, 0.3]], 0.25, 0.25, 0.17, 0.55];
    const [f0, glide, mouth, rough, breath, dur, peak] = v;
    mixIn(out, sr, t0 + 0.022, voice(sr, rand, dur * j(0.1), f0, glide, mouth, rough, breath, 0.008), peak);
  }
  space(out, sr, 1.0, 0.3, 0.6, 0.05);
  filter(out, sr, 'highpass', 80, 0.7);
  return finish(out, sr, 0.9, 0.04);
}

/**
 * The furnace being broken, remodelled to sound real (the user, 2026-11-29; the first model rang like a
 * struck stone bell, with grit clicks that read as synthetic). What you hear when an animal throws itself
 * at a stone stove with a fire in it:
 * - the slam: a padded body (shoulder, paws, fur) into stone, a long, soft contact, so only the low and
 *   middle modes speak; flesh giving under it; the hearth's mass a short, dead "tock", nothing ringing;
 * - the iron door: struck through the stone, then clattering two or three times in its hinges, each
 *   clank lighter (a plate's inharmonic modes, ringing longer than the stone);
 * - the fire: pushed by the blow, a gust through the flames (a low "whoomph" with a soft roar on it),
 *   then sharp crackle pops (each a click through a small resonance, a few loud and most faint) and a
 *   hiss of sparks, thinning out. About 0.9 s.
 */
export function hearthHitTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 0.9));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  const t0 = 0.006;
  // The slam: a padded body into stone.
  const f0 = 175 * j(0.1);
  const slam = contact(sr, rand, 0.0035 * j(0.25), 0.5);
  ring(out, sr, t0, slam, [[f0, 0.2, 0.04], [f0 * 1.72, 0.26, 0.032], [f0 * 2.6, 0.17, 0.024], [f0 * 3.9, 0.1, 0.016]]);
  ring(out, sr, t0, slam, modesOf(rand, 14, 260, 1700, 0.15, 0.12, 0.022, 1.5)); // flesh and fur
  squelch(out, sr, rand, t0, 0.028, 0.35, 750 * j(0.15));
  // The hearth's stone: dead, short, no ring.
  ring(out, sr, t0, contact(sr, rand, 0.0012, 0.4), modesOf(rand, 16, 380, 2600, 0.2, 0.07, 0.025, 0.55));
  // The iron door: hit through the stone, then clattering in its hinges.
  const door = 380 * j(0.08);
  const plate = (k: number): Mode[] => [1, 1.59, 2.14, 2.65, 3.6, 4.15, 5.4].map((r, i) => [door * r * j(0.02), k * 0.07 / (1 + i * 0.35), 0.11 / (1 + i * 0.25)] as Mode);
  ring(out, sr, t0 + 0.002, contact(sr, rand, 0.0015, 0.3), plate(0.35));
  let at = t0 + 0.04 + rand() * 0.015;
  for (let k = 0.75, n = 2 + Math.floor(rand() * 2); n > 0; n--, k *= 0.55 + 0.15 * rand()) {
    ring(out, sr, at, contact(sr, rand, 0.0005, 0.3), plate(k));
    noise(out, sr, rand, at, 0.003, 0.18 * k, 'highpass', 3000, 0.7); // the latch
    at += 0.03 + rand() * 0.035;
  }
  // The fire pushed by the blow: a gust through the flames, a low whoomph with a soft roar on it.
  noise(out, sr, rand, t0 + 0.012, 0.15, 0.32, 'lowpass', 420 * j(0.1), 0.8, 0.035);
  noise(out, sr, rand, t0 + 0.015, 0.2, 0.26, 'bandpass', 950 * j(0.15), 0.5, 0.05);
  // Sparks hissing up, and crackle pops: a click through a small resonance each, a few loud, most faint.
  noise(out, sr, rand, t0 + 0.02, 0.14, 0.05, 'highpass', 6000, 0.7, 0.03);
  for (let t = 0.03; t < 0.75;) {
    const left = 1 - t / 0.8;
    const k = Math.pow(rand(), 2.5) * left;
    const pop = contact(sr, rand, 0.00015 + rand() * 0.0003, 0.6);
    ring(out, sr, t0 + t, pop, [[1400 + rand() * 3600, 0.55 * k, 0.0015 + rand() * 0.003], [500 + rand() * 900, 0.25 * k, 0.003]]);
    t += -Math.log(1 - rand() * 0.999) / (45 * left + 4);
  }
  space(out, sr, 0.9, 0.3, 0.6, 0.04); // out in the open: a little air, no hall
  filter(out, sr, 'highpass', 90, 0.7);
  return finish(out, sr, 0.9, 0.06);
}

/**
 * A small fire put out (the fume rolling over a campfire, a heater or a lamp): steam hissing up
 * off the embers and falling away, a soft puff as the flame goes, a few last crackles. About 0.8 s.
 */
export function fizzleTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 0.8));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  noise(out, sr, rand, 0, 0.22, 1, 'bandpass', 4200 * j(0.1), 0.7, 0.04); // the steam
  noise(out, sr, rand, 0.01, 0.16, 0.35, 'highpass', 7000, 0.7, 0.05);
  noise(out, sr, rand, 0.005, 0.05, 0.6, 'lowpass', 320 * j(0.1), 0.7, 0.008); // the flame going
  for (let t = 0.02; t < 0.3; t += -Math.log(1 - rand() * 0.999) / 25) {
    noise(out, sr, rand, t, 0.0003 + rand() * 0.0004, 0.35 * (1 - t / 0.35) * (0.3 + 0.7 * rand()), 'highpass', 1800, 0.7);
  }
  space(out, sr, 0.9, 0.3, 0.6, 0.05);
  filter(out, sr, 'highpass', 90, 0.7);
  return finish(out, sr, 0.9, 0.08);
}

/**
 * A building is finished (2026-11-28: the user wanted a sound of its own in place of the hand bell): the
 * last three hammer blows on timber, each harder than the one before, the frame settling into the snow
 * with a low wooden thump, and a short lift on a wooden marimba (C, G, then C an octave up) to say it is
 * done. About 1.3 s.
 */
export function builtTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 1.3));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  // The last nails: a hard little blow into planks, the hammer's steel giving the faintest ring.
  [[0.005, 0.55], [0.13, 0.72], [0.255, 1.0]].forEach(([at, k]) => {
    const t = at + (rand() * 2 - 1) * 0.006;
    const blow = contact(sr, rand, 0.0004 * j(0.3), 0.5);
    ring(out, sr, t, blow, modesOf(rand, 30, 260, 4200, -0.4, 0.035, 0.025, 1.6 * k));
    ring(out, sr, t, contact(sr, rand, 0.002, 0.2), [[150 * j(0.1), 0.25 * k, 0.025]]);
    mode(out, sr, t, 2900 * j(0.05), 0.04 * k, 0.025);
    noise(out, sr, rand, t, 0.0008, 0.5 * k, 'highpass', 2600, 0.7);
  });
  // The frame settles: a low wooden thump, and the snow under it crunching.
  const settle = 0.38;
  ring(out, sr, settle, contact(sr, rand, 0.006, 0.4), [[92 * j(0.08), 0.5, 0.07], [151 * j(0.08), 0.32, 0.045], [236 * j(0.08), 0.18, 0.03]]);
  noise(out, sr, rand, settle, 0.06, 0.5, 'bandpass', 380, 0.6, 0.006);
  crunch(out, sr, rand, settle + 0.004, 0.12, 380, 0.25);
  // Done: a warm wooden lift.
  const cents = () => Math.pow(2, ((rand() * 2 - 1) * 3) / 1200);
  [[0.5, 72, 0.5], [0.6, 79, 0.55], [0.72, 84, 0.75]].forEach(([at, m, v]) => marimba(out, sr, rand, at + (rand() * 2 - 1) * 0.005, NOTE(m) * cents(), v * j(0.06)));
  space(out, sr, 1.0, 0.6, 0.5, 0.12);
  filter(out, sr, 'highpass', 45, 0.7);
  return finish(out, sr, 0.9, 0.25);
}

/**
 * The hero's axe on a wooden crate (2026-12-01, the user: "something more realistic" than the old knock): thin, dry pine
 * boards nailed into a box, so the blow is a sharp crack and the board rings brighter and longer than a trunk does; the
 * hollow box answers with a short "bonk" from its cavity, a loose board or the lid rattles once or twice after it, and a
 * few splinters tick. Outdoors, a short damped space. About 0.4 s.
 */
export function crateHitTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 0.4));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const t0 = 0.003;
  const blow = contact(sr, rand, 0.0005 * j(0.3), 0.5);
  // The edge meeting the board: a dry crack.
  noise(out, sr, rand, t0, 0.0014, 1.7, 'highpass', 2100 * j(0.1), 0.7);
  noise(out, sr, rand, t0, 0.003, 0.55, 'bandpass', 3400 * j(0.15), 1.1);
  // The board: thin and dry, so fewer, lighter modes that ring a little longer than a frozen trunk's.
  ring(out, sr, t0, blow, modesOf(rand, 32, 240, 5200, -0.58, 0.016 * j(0.2), 0.07, 1.7));
  // The box: the hollow body and the panel's first modes, a short "bonk".
  ring(out, sr, t0, contact(sr, rand, 0.0018, 0.2), [[172 * j(0.1), 0.27, 0.05], [286 * j(0.1), 0.18, 0.04], [428 * j(0.1), 0.1, 0.028]]);
  // A loose board or the lid rattling after it: two or three small knocks.
  const rattles = 2 + Math.floor(rand() * 2);
  for (let i = 0; i < rattles; i++) {
    const at = t0 + 0.028 + i * 0.026 + rand() * 0.02;
    ring(out, sr, at, contact(sr, rand, 0.0006, 0.4), modesOf(rand, 10, 480, 3200, -0.3, 0.03, 0.03, 0.26 * (1 - i * 0.28)));
  }
  // Splinters: a few fibres ticking as the board cracks.
  const ticks = 4 + Math.floor(rand() * 5);
  for (let i = 0; i < ticks; i++) {
    const at = t0 + 0.002 + Math.pow(rand(), 1.6) * 0.06;
    noise(out, sr, rand, at, 0.0004 + rand() * 0.0007, 0.42 * j(0.4), 'bandpass', 1600 + rand() * 4200, 1.5);
  }
  space(out, sr, 1.0, 0.35, 0.6, 0.07);
  filter(out, sr, 'highpass', 70, 0.7);
  return finish(out, sr, 0.9, 0.04);
}

/**
 * The blow that breaks a crate (2026-12-01, the user: "the sound of the crates breaking"): a harder crack, the box giving
 * way in one hollow crunch, a dense crackle of fibres tearing with two or three board snaps in it, then the boards
 * coming apart and clattering down onto each other and the snow (each a short plank ring, some bouncing once, the last
 * ones landing soft), and a few splinters pattering after. About 1.1 s.
 */
export function crateBreakTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * 1.1));
  const j = (s: number) => 1 + (rand() * 2 - 1) * s;
  const t0 = 0.003;
  // The blow: harder than a hit.
  const blow = contact(sr, rand, 0.0005 * j(0.3), 0.6);
  noise(out, sr, rand, t0, 0.0018, 1.8, 'highpass', 2000 * j(0.1), 0.7);
  ring(out, sr, t0, blow, modesOf(rand, 36, 220, 5000, -0.5, 0.02 * j(0.2), 0.05, 2.0));
  // The box giving way: one hollow crunch, lower and broader than a hit's bonk.
  ring(out, sr, t0, contact(sr, rand, 0.003, 0.3), [[150 * j(0.1), 0.34, 0.06], [238 * j(0.1), 0.26, 0.045], [366 * j(0.1), 0.16, 0.03]]);
  noise(out, sr, rand, t0 + 0.004, 0.03, 0.22, 'bandpass', 900 * j(0.15), 0.8);
  // Fibres tearing: a dense crackle over the first 150 ms, with two or three louder board snaps in it.
  const ticks = 26 + Math.floor(rand() * 16);
  for (let i = 0; i < ticks; i++) {
    const at = t0 + 0.003 + Math.pow(rand(), 1.5) * 0.15;
    noise(out, sr, rand, at, 0.0003 + rand() * 0.0009, 0.34 * (1 - (at - t0) / 0.17) * j(0.4), 'bandpass', 1300 + rand() * 4800, 1.5);
  }
  const snaps = 2 + Math.floor(rand() * 2);
  for (let i = 0; i < snaps; i++) {
    const at = t0 + 0.012 + rand() * 0.08;
    noise(out, sr, rand, at, 0.0012, 0.7 * j(0.3), 'highpass', 1700 * j(0.15), 0.7);
    ring(out, sr, at, contact(sr, rand, 0.0005, 0.5), modesOf(rand, 14, 300, 3800, -0.4, 0.022, 0.04, 0.6));
  }
  // The boards coming down: five to eight of them, onto each other and the snow, each a short plank ring, some
  // bouncing once; later ones softer (onto snow).
  const boards = 5 + Math.floor(rand() * 4);
  let at = t0 + 0.11 + rand() * 0.04;
  for (let i = 0; i < boards && at < 0.95; i++) {
    const k = 1 - i / boards;
    const soft = rand() < 0.35 + 0.4 * (1 - k);
    const amp = (0.5 + 0.6 * k) * j(0.25) * (soft ? 0.6 : 1);
    ring(out, sr, at, contact(sr, rand, soft ? 0.0016 : 0.0007, 0.4), modesOf(rand, 12, 260 + rand() * 120, 2800 + rand() * 900, -0.35, 0.03, 0.05, amp));
    if (soft) crunch(out, sr, rand, at, 0.05, 260, 0.1 * k + 0.04);
    if (rand() < 0.5) {
      const b = at + 0.03 + rand() * 0.035;
      ring(out, sr, b, contact(sr, rand, 0.0008, 0.4), modesOf(rand, 8, 320, 2600, -0.35, 0.035, 0.04, amp * 0.4));
    }
    at += 0.045 + rand() * 0.09 + i * 0.012;
  }
  // Splinters pattering down after.
  const bits = 6 + Math.floor(rand() * 6);
  for (let i = 0; i < bits; i++) {
    const b = t0 + 0.15 + rand() * 0.55;
    noise(out, sr, rand, b, 0.0005 + rand() * 0.0008, 0.2 * j(0.4), 'bandpass', 1800 + rand() * 3600, 1.4);
  }
  space(out, sr, 1.1, 0.5, 0.6, 0.08);
  filter(out, sr, 'highpass', 60, 0.7);
  return finish(out, sr, 0.9, 0.08);
}

/** Add a blow of strength `amp` lasting `dur` s (see contact) into the force `f`, at `at` s. */
function blowAt(f: Float32Array, sr: number, rand: Rand, at: number, amp: number, dur: number, grit: number): void {
  const c = contact(sr, rand, dur, grit), i0 = Math.round(at * sr);
  for (let i = 0; i < c.length && i0 + i < f.length; i++) f[i0 + i] += amp * c[i];
}

/**
 * A steel plate's modes above its first few: they crowd evenly in frequency (not in pitch, as a log's
 * do, see modesOf), so the higher it goes the denser and more unrelated they are and the top of a big
 * sheet is a wash rather than lines. `n` from `lo` to `hi` Hz, strength falling as f^-tilt, each one's
 * decay set by the loss factor `eta` (tau = 1 / (pi f eta)), at most `cap` s.
 */
function panel(rand: Rand, n: number, lo: number, hi: number, tilt: number, eta: number, cap: number, gain = 1): Mode[] {
  const out: Mode[] = [];
  for (let i = 0; i < n; i++) {
    const f = lo + ((hi - lo) * (i + rand())) / n;
    out.push([f, (gain / Math.sqrt(n)) * Math.pow(lo / f, tilt) * (0.35 + 0.65 * rand()), Math.min(cap, 1 / (Math.PI * f * eta))]);
  }
  return out;
}

/** `f` without its silent end, so ringing a body with it costs no more than it must. */
function used(f: Float32Array): Float32Array {
  let n = f.length;
  while (n > 1 && f[n - 1] === 0) n--;
  return f.subarray(0, n);
}

/**
 * A thin sheet's broad mode swung hard: steel stiffens as it bends, so the pitch starts `bend` of
 * itself above `freq` and sinks back as the swing dies away (time constant `decay` s): the wobble
 * that tells a sheet from a block.
 */
function sag(out: Float32Array, sr: number, at: number, freq: number, amp: number, decay: number, bend: number): void {
  const start = Math.round(at * sr), n = Math.min(out.length - start, Math.ceil(decay * 7 * sr));
  const k = Math.exp(-1 / (decay * sr));
  for (let i = 0, env = 1, ph = 0; i < n; i++, env *= k) {
    ph += (2 * Math.PI * freq * (1 + bend * env)) / sr;
    out[start + i] += amp * env * Math.sin(ph);
  }
}

/**
 * A loose piece striking its seat `n` times from `at` s: the first gap `gap` s, each gap `shrink`
 * of the one before and each stroke `fade` of the last, so it settles the way a dropped lid does.
 */
function rattle(f: Float32Array, sr: number, rand: Rand, at: number, n: number, gap: number, shrink: number, amp: number, fade: number, dur: number): void {
  for (let i = 0, t = at, k = amp; i < n; i++, k *= fade) {
    blowAt(f, sr, rand, t, k * (0.6 + 0.8 * rand()), dur * (0.7 + 0.6 * rand()), 0.3);
    t += gap * Math.pow(shrink, i) * (0.85 + 0.3 * rand());
  }
}

/**
 * A mutant's blow on a steel building (2026-12-02, the user: "change the sound of breaking the building
 * to something more metallic", in place of the knock on timber): teeth, claws or a shoulder on sheet-steel
 * cladding bolted to a frame. Steel hardly damps itself, so the thin sheet answers with a crowd of close,
 * unrelated modes (a plate's, not a bell's few tuned ones) that shimmer as they beat, the high ones gone
 * first and the bolts soaking up the rest within a few tenths of a second, so blows in quick succession
 * stay apart. Every blow is part bite and part ram: teeth and claws are a hard, short contact that reaches
 * up the sheet (a clank, then a short scrape as the claws slide), a shoulder a long, padded one that
 * swings the panel's broad modes, their pitch sinking a hair as the swing dies. The loose edge chatters
 * against the frame for a moment, and now and then the dent pops faintly back out. Not as bright as the
 * sheet could be (a phone speaker is loudest at 2-4 kHz) and not much below 300 Hz (a phone loses it).
 * About 0.45 s.
 */
export function metalHitTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * (0.4 + 0.08 * rand())));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  const t0 = 0.004, ram = rand(); // 0: all teeth and claws, 1: all shoulder
  const f = new Float32Array(Math.round(sr * 0.2)); // the force on the sheet
  blowAt(f, sr, rand, 0, 1.2 - 0.6 * ram, 0.00025 * j(0.3), 0.4); // teeth or claws
  blowAt(f, sr, rand, 0.001, 0.4 + 0.9 * ram, (0.002 + 0.002 * ram) * j(0.2), 0.5); // the body behind them
  // Claws sliding on the sheet: a run of tiny contacts.
  for (let t = 0.003, end = 0.012 + 0.03 * (1 - ram) * rand(); t < end; t += 0.0004 + rand() * 0.0012)
    blowAt(f, sr, rand, t, 0.08 * (1 - t / end) * rand(), 0.00015, 0.5);
  // The dent popping back out: faint, so it never reads as a second blow.
  if (rand() < 0.4) blowAt(f, sr, rand, 0.07 + rand() * 0.07, 0.12 + 0.08 * rand(), 0.0002, 0.3);
  // The sheet: dense plate modes, none ringing long, a few broad panel modes swinging under them.
  const sheet = modesOf(rand, 72, 190 * j(0.1), 5600, -0.2, 0.0028 * j(0.2), 0.07, 1.4);
  const body = new Float32Array(out.length), b = 215 * j(0.1);
  ring(body, sr, t0, used(f), sheet);
  [1, 1.37, 1.83, 2.41].forEach((r, i) => sag(body, sr, t0 + 0.0015, b * r * j(0.04), (0.2 + 0.12 * ram) / (1 + i * 0.4), 0.06 / (1 + i * 0.3), 0.015 + 0.02 * ram));
  noise(body, sr, rand, t0, 0.0008, 0.3 * (1 - 0.5 * ram), 'highpass', 3000, 0.7); // the tooth's tick
  mixIn(out, sr, 0, body, 1);
  // The loose edge slapping the frame, each swing of the panel, until it falls short.
  const edge = new Float32Array(Math.round(sr * 0.2)), rate = 85 + 40 * rand(), buzz = new Float32Array(out.length);
  for (let t = 0.006, k = 1; k > 0.1; t += (1 / rate) * j(0.15), k *= 0.82) if (rand() < 0.85) blowAt(edge, sr, rand, t, k, 0.0003, 0.4);
  ring(buzz, sr, t0, used(edge), modesOf(rand, 18, 500, 3000, 0, 0.008, 0.025, 1));
  mixIn(out, sr, 0, buzz, 0.3 * j(0.3));
  space(out, sr, 0.9, 0.3, 0.55, 0.05);
  filter(out, sr, 'highpass', 80, 0.7);
  return finish(out, sr, 0.9, 0.05);
}

/**
 * A steel building giving way (2026-12-02, with metalHitTake, in place of the low thud), in about 1.85 s:
 * - the last blow: a heavy ram into the cladding (a shoulder, not teeth), the rest of the wall
 *   slamming home a beat behind it (its far edge, then the corners), the frame's girder clanging
 *   under it (a free bar's few strong, stretched modes, heavily damped by the bolts) and the sheet
 *   crashing (its modes crowding evenly in frequency above the first few, so the top is a wash);
 * - the sheets buckling: a run of oil-can snaps, the first in the blow itself and quicker as it
 *   goes, over a crumple (small buckles crackling through a sheet) and the frame's groan (stick-slip
 *   at the bolts, a pulse train quickening as the frame gives way, through the steel's modes);
 * - the panels slapping down flat (a broad blow and the air pushed out from under them);
 * - a bracket and a smaller piece bouncing, each flight and each blow shrinking by the same
 *   factor, the way a dropped part comes to rest;
 * - a last loose sheet rocking on the heap, rattling faster and faster until it lies still, and
 *   a few bits of debris ticking as they settle.
 * The blow is the loudest moment, in time with the screen's shake, and all after it is quieter and
 * thinning out. Big but not an explosion: no blast of noise, only steel. Out in the open, a short space.
 */
export function wreckTake(sr: number, rand: Rand = Math.random): Float32Array {
  const out = new Float32Array(Math.round(sr * (1.75 + 0.2 * rand())));
  const j = (v: number) => 1 + (rand() * 2 - 1) * v;
  const lay = () => new Float32Array(out.length);
  const t0 = 0.006;
  // The last blow (a shoulder: the teeth are a small part of it) and the frame clanging.
  const hit = new Float32Array(Math.round(sr * 0.1)), crash = lay();
  blowAt(hit, sr, rand, 0, 0.3, 0.0003 * j(0.3), 0.4);
  blowAt(hit, sr, rand, 0.001, 1.4, 0.004 * j(0.2), 0.5);
  // ...and the rest of the wall slamming home a beat behind it: its far edge, then the corners.
  for (let c = 0, at = 0.01 + rand() * 0.01; c < 3; c++, at += 0.012 + rand() * 0.02) blowAt(hit, sr, rand, at, (0.75 - 0.15 * c) * j(0.2), 0.0008 * j(0.3), 0.4);
  const eta = 0.0022 * j(0.2);
  ring(crash, sr, t0, hit, modesOf(rand, 33, 160 * j(0.08), 600, -0.2, eta, 0.2, 1.08).concat(panel(rand, 57, 600, 6000, 0.3, eta, 0.2, 3.7)));
  const g = 150 * j(0.1);
  ring(crash, sr, t0, hit, [1, 2.76, 5.4, 8.93].map((r, i) => [g * r * j(0.03), 0.3 / (1 + i * 0.6), 0.15 / (1 + i * 0.8)] as Mode));
  const b = 140 * j(0.1); // the wall's broad modes, swung hard
  [1, 1.41, 1.9, 2.6].forEach((r, i) => sag(crash, sr, t0 + 0.002, b * r * j(0.04), 0.28 / (1 + i * 0.5), 0.12 / (1 + i * 0.3), 0.05));
  noise(crash, sr, rand, t0, 0.04, 0.7, 'lowpass', 300, 0.7); // the mass of it
  mixIn(out, sr, 0, crash, 1);
  // The sheets buckling, the first snap in the blow itself, quicker as it goes (now and then a double snap), over a crumple.
  const buck = new Float32Array(Math.round(sr * 0.9));
  const pops = new Float32Array(out.length);
  let at = 0.03 + rand() * 0.03;
  for (let i = 0, n = 5 + Math.floor(rand() * 3); i < n && at < 0.6; i++) {
    const k = 0.6 + 0.4 * rand(), p = 260 + 380 * rand();
    blowAt(buck, sr, rand, at, k, 0.00015, 0.3); // the snap
    blowAt(buck, sr, rand, at + 0.0005, k, 0.0008, 0.4); // the sheet thrown through
    sag(pops, sr, at, p, k, 0.05, 0.08); // and swinging
    sag(pops, sr, at, p * 1.53 * j(0.05), 0.6 * k, 0.035, 0.08);
    if (rand() < 0.3) blowAt(buck, sr, rand, at + 0.015 + rand() * 0.02, 0.5 * k, 0.0002, 0.3);
    at += (0.11 - 0.06 * i / n) * (0.5 + rand());
  }
  const end = Math.min(at, 0.62);
  for (let t = 0.04; t < end; t += -Math.log(1 - rand() * 0.999) / 180) blowAt(buck, sr, rand, t, 0.35 * Math.pow(rand(), 2.5) * (1 - t / (end + 0.05)), 0.0002, 0.5);
  const bucked = lay();
  ring(bucked, sr, 0, used(buck), modesOf(rand, 64, 260 * j(0.1), 5000, -0.2, 0.0025 * j(0.2), 0.1, 1.2));
  mixIn(out, sr, 0, bucked, 0.42);
  mixIn(out, sr, 0, pops, 0.24);
  // The frame groaning as it bends: stick-slip at the bolts, quickening as the frame gives way.
  const groan = new Float32Array(Math.round(sr * 0.5)), gr = lay();
  for (let t = 0, r = 70 + 30 * rand(); t < 0.4; t += (1 / r) * j(0.08), r *= 1.008)
    blowAt(groan, sr, rand, t, Math.sin((Math.PI * t) / 0.4), 0.0004, 0.5);
  ring(gr, sr, 0, used(groan), modesOf(rand, 24, 300, 2400, 0, 0.008, 0.06, 1));
  mixIn(out, sr, 0.08, gr, 0.16);
  // The walls slapping down flat: a broad blow and the air pushed out under it, then a lighter one.
  const s0 = end + 0.02 + rand() * 0.05, s1 = 0.12 + rand() * 0.08;
  const slap = new Float32Array(Math.round(sr * 0.3)), sl = lay();
  blowAt(slap, sr, rand, 0, 0.8, 0.0006, 0.5);
  blowAt(slap, sr, rand, 0, 1, 0.005, 0.5);
  blowAt(slap, sr, rand, s1, 0.45, 0.0006, 0.5);
  blowAt(slap, sr, rand, s1, 0.4, 0.004, 0.5);
  ring(sl, sr, 0, used(slap), modesOf(rand, 64, 160 * j(0.1), 4500, -0.2, 0.003 * j(0.2), 0.16, 1.5));
  noise(sl, sr, rand, 0, 0.025, 0.4, 'lowpass', 450, 0.7);
  noise(sl, sr, rand, s1, 0.02, 0.2, 'lowpass', 500, 0.7);
  mixIn(out, sr, s0, sl, 0.8);
  // A bracket and a smaller piece bouncing, each bounce sooner and lighter by the same factor.
  for (const [p0, lo, gap, peak] of [[s0 + 0.05 + rand() * 0.05, 480, 0.16, 0.32], [s0 + 0.2 + rand() * 0.08, 800, 0.1, 0.2]]) {
    const hits = new Float32Array(Math.round(sr * 0.7)), piece = lay();
    rattle(hits, sr, rand, 0, 5 + Math.floor(rand() * 2), gap * j(0.2), 0.68, 1, 0.68, 0.0004);
    ring(piece, sr, 0, used(hits), modesOf(rand, 30, lo * j(0.1), 4200, 0, 0.004, 0.07, 1));
    mixIn(out, sr, p0, piece, peak);
  }
  // The last loose sheet rocking on the heap, quicker and quicker until it lies still, quietly.
  const rock = new Float32Array(Math.round(sr * 0.5)), rk = lay();
  rattle(rock, sr, rand, 0, 11, 0.07 * j(0.15), 0.84, 1, 0.82, 0.0004);
  ring(rk, sr, 0, used(rock), modesOf(rand, 40, 240, 4200, -0.1, 0.004, 0.09, 1));
  mixIn(out, sr, s0 + 0.45 + rand() * 0.08, rk, 0.2);
  // Bits of debris settling: a few small, dull ticks, further and further apart.
  const bits = new Float32Array(Math.round(sr * 0.6)), bt = lay();
  for (let t = rand() * 0.05; t < 0.55; t += 0.04 + rand() * 0.1 * (1 + 3 * t)) blowAt(bits, sr, rand, t, (0.3 + 0.7 * rand()) * (1 - t / 0.6), 0.0003, 0.4);
  ring(bt, sr, 0, used(bits), modesOf(rand, 20, 900, 4500, 0, 0.006, 0.03, 1));
  mixIn(out, sr, s0 + 0.7, bt, 0.07);
  space(out, sr, 1.1, 0.5, 0.55, 0.06);
  filter(out, sr, 'highpass', 70, 0.7);
  return finish(out, sr, 0.9, 0.15);
}

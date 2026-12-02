/**
 * Sound effects with WebAudio: recorded clips (ElevenLabs) for footsteps, falling trees and the
 * bell and goal chimes; the axe chop, the axe striking an animal, an animal falling in the snow
 * and the story's "done" tick are modelled sample by sample (synth.ts); everything else is synthesised (filtered noise bursts + pitch-dropping
 * oscillators). Browsers only allow audio after a user gesture, so the context is resumed on
 * the first input.
 */
import { bodyFallTake, builtTake, chopTake, crateBreakTake, crateHitTake, fizzleTake, hearthHitTake, hitTake, metalHitTake, tickTake, wreckTake } from './synth';

/** Loudness of the snow footsteps (0.5 = half of what they were). */
const FOOTSTEP_VOLUME = 0.5;
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;

  constructor() {
    const unlock = () => this.ensure();
    window.addEventListener('pointerdown', unlock, { once: false });
    window.addEventListener('keydown', unlock, { once: false });
  }

  private ensure(): AudioContext | null {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.4; // everything, about 3 dB quieter than the 0.55 it was until 2026-11-27
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      void this.loadSteps(this.ctx);
      void this.loadClips(this.ctx);
      this.warm(this.ctx);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  /** Recorded snow-crunch footsteps (ElevenLabs sound effects, cut into short grains). */
  private steps: AudioBuffer[] = [];
  private lastStep = -1;
  private lastOtherStep = 0;

  private async loadSteps(ctx: AudioContext): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const files = Array.from({ length: 8 }, (_, i) => `${base}sfx/step${i + 1}.mp3`);
    const loaded = await Promise.all(files.map(async (f) => {
      try {
        const res = await fetch(f);
        return await ctx.decodeAudioData(await res.arrayBuffer());
      } catch {
        return null;
      }
    }));
    this.steps = loaded.filter((b): b is AudioBuffer => !!b);
  }

  /**
   * Recorded one-shots (ElevenLabs sound effects, made by tools/gen_sfx.py): the trunk cracking as
   * a tree goes over and it crashing into the snow, and the bell and goal chimes. Each entry: file,
   * gain (evens out loudness), start offset (s).
   */
  private static readonly CLIPS = {
    treeFall: [['treefall1.mp3', 1.7, 0], ['treefall2.mp3', 1.0, 0], ['treefall3.mp3', 1.7, 0]],
    // The crash was the loudest thing in the game (and clipped): about 6 dB down since 2026-11-27, to sit with the rest.
    treeLand: [['treeland2.mp3', 0.8, 0.03], ['treeland3.mp3', 0.6, 0]],
    goalDone: [['goaldone3.mp3', 1.4, 0]],
    built: [['built1.mp3', 0.75, 0]],
    // The axe biting into a tree: the user's own recording (tools/sfx-source/chop-original.mp3, its
    // half second of lead-in silence trimmed so the hit lands with the swing), level-matched to the
    // modelled chop it replaces.
    chop: [['chop1.mp3', 1.56, 0]], // twice as loud since 2026-11-28 (0.6, then 0.78)
    // A step of the story ticked off: icicles (taskDone). Until tools/gen_sfx.py has made them
    // (stepdone), the modelled marimba tick plays.
    stepDone: [['stepdone1.mp3', 0.6, 0], ['stepdone2.mp3', 0.6, 0], ['stepdone3.mp3', 0.6, 0], ['stepdone4.mp3', 0.6, 0]],
    // An animal's body hitting the snow, in three weights (animalFall picks one by size). Until
    // tools/gen_sfx.py has made them (bodylight, bodymid, bodyheavy), the synthesised flump plays.
    // The heavy ones (a bear and anything bigger) are cut from the ElevenLabs tree-crash takes for
    // now: the whump without the branches, pitched down (tools/derive_bodyfall.py).
    bodyLight: [['bodylight1.mp3', 0.55, 0], ['bodylight2.mp3', 0.55, 0], ['bodylight3.mp3', 0.55, 0], ['bodylight4.mp3', 0.55, 0]],
    bodyMid: [['bodymid1.mp3', 0.8, 0], ['bodymid2.mp3', 0.8, 0], ['bodymid3.mp3', 0.8, 0], ['bodymid4.mp3', 0.8, 0]],
    bodyHeavy: [['bodyheavy1.mp3', 1.1, 0], ['bodyheavy2.mp3', 1.1, 0], ['bodyheavy3.mp3', 1.1, 0], ['bodyheavy4.mp3', 1.1, 0]],
    // An animal killed: the wet splash as its body bursts (killSplash). The user's own clip (2026-12-01, "create a splash
    // sound #4": tools/sfx-source/kill-splash-original.mp3), its 0.87 s of lead-in cut and raised 17 dB to sit with the rest.
    killSplash: [['killsplash1.mp3', 0.35, 0]], // 0.9 at first, then 0.6; quieter again (the user, 2026-12-01)
  } as const;
  private clips: Partial<Record<keyof typeof Sfx.CLIPS, { buf: AudioBuffer; gain: number; offset: number }[]>> = {};

  private async loadClips(ctx: AudioContext): Promise<void> {
    const base = import.meta.env.BASE_URL;
    for (const [name, list] of Object.entries(Sfx.CLIPS) as [keyof typeof Sfx.CLIPS, readonly (readonly [string, number, number])[]][]) {
      const loaded = await Promise.all(list.map(async ([file, gain, offset]) => {
        try {
          const res = await fetch(`${base}sfx/${file}`);
          return { buf: await ctx.decodeAudioData(await res.arrayBuffer()), gain, offset };
        } catch {
          return null;
        }
      }));
      this.clips[name] = loaded.filter((c): c is { buf: AudioBuffer; gain: number; offset: number } => !!c);
    }
  }

  /**
   * Play a random take of a recorded clip, a little higher or lower each time unless `tuned`
   * (the chimes keep their pitch), at `rate` and `gain` on top. False if it has not loaded yet.
   */
  private clip(name: keyof typeof Sfx.CLIPS, tuned = false, rate = 1, gain = 1): boolean {
    const ctx = this.ready(); if (!ctx) return true;
    const takes = this.clips[name];
    if (!takes?.length) return false;
    const c = takes[Math.floor(Math.random() * takes.length)];
    const src = ctx.createBufferSource();
    src.buffer = c.buf;
    src.playbackRate.value = rate * (tuned ? 1 : 0.94 + Math.random() * 0.12);
    const g = ctx.createGain();
    g.gain.value = c.gain * gain;
    src.connect(g).connect(this.master!);
    src.start(ctx.currentTime, c.offset);
    return true;
  }

  /** A felled tree starts to go over: the trunk snaps and groans. */
  treeFall(): void { this.clip('treeFall'); }

  /** The tree crashes into the snow. */
  treeLand(): void { this.clip('treeLand'); }

  /**
   * A boot crunching into snow. `cover` = how much snow is on the ground (0 on thawed
   * earth), `deep` = loose fresh snow 0..1, `packed` = trodden path 0..1, `volume` for
   * villagers further away.
   */
  crunch(cover: number, deep: number, packed: number, volume = 1): void {
    const ctx = this.ready(); if (!ctx || !this.steps.length || cover < 0.1) return;
    if (volume < 1) {
      // Other villagers' steps: soft, and never more than a few per second.
      if (ctx.currentTime - this.lastOtherStep < 0.14) return;
      this.lastOtherStep = ctx.currentTime;
    }
    let i = Math.floor(Math.random() * this.steps.length);
    if (i === this.lastStep) i = (i + 1) % this.steps.length;
    this.lastStep = i;
    const src = ctx.createBufferSource();
    src.buffer = this.steps[i];
    // Deep powder: fuller, lower crunch. Packed path: tighter, squeakier, quieter.
    src.playbackRate.value = (0.9 + Math.random() * 0.14) * (1 + packed * 0.12) * (1 - deep * 0.05);
    const g = ctx.createGain();
    // FOOTSTEP_VOLUME halves the footsteps relative to everything else.
    g.gain.value = FOOTSTEP_VOLUME * volume * cover * (0.32 + 0.3 * deep + 0.1 * (1 - packed)) * (0.85 + Math.random() * 0.3);
    src.connect(g).connect(this.master!);
    src.start();
  }

  /** Filtered noise burst. */
  private burst(t: number, dur: number, type: BiquadFilterType, freq: number, q: number, gain: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  }

  /** Oscillator sweeping f0 -> f1. */
  private tone(t: number, dur: number, type: OscillatorType, f0: number, f1: number, gain: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Takes of the modelled sounds (synth.ts), each rendered once and replayed. */
  private chops: AudioBuffer[] = [];
  private ticks: AudioBuffer[] = [];
  private builts: AudioBuffer[] = [];
  /**
   * Your axe hitting an animal (hitTake), by what it is: its cry, its size, and how loud it plays.
   * main.ts picks one from the hit's cue.
   */
  static readonly HIT = {
    yelpSmall: { cry: 'yelp', size: 0.13, gain: 1.0 }, yelp: { cry: 'yelp', size: 0.3, gain: 1.0 },
    grunt: { cry: 'grunt', size: 0.75, gain: 1.0 }, bleat: { cry: 'bleat', size: 0.3, gain: 1.0 },
    moose: { cry: 'bleat', size: 0.8, gain: 1.0 }, squeal: { cry: 'squeal', size: 0, gain: 1.2 },
    caw: { cry: 'caw', size: 0, gain: 1.2 }, gas: { cry: 'gas', size: 0, gain: 1.0 },
  } as const;
  private hits: Record<HitKind, AudioBuffer[]> = { yelpSmall: [], yelp: [], grunt: [], bleat: [], moose: [], squeal: [], caw: [], gas: [] };
  /** Animal falls by weight: a hare, a wolf or deer, a bear or moose (bodyFallTake's weight). */
  private static readonly FALL_WEIGHT = { light: 0.15, mid: 0.5, heavy: 0.9 } as const;
  private falls: Record<keyof typeof Sfx.FALL_WEIGHT, AudioBuffer[]> = { light: [], mid: [], heavy: [] };
  /** The furnace being broken (hearthHitTake) and a small fire put out (fizzleTake). */
  private hearths: AudioBuffer[] = [];
  private fizzles: AudioBuffer[] = [];
  /** A wooden crate struck and broken by the hero (crateHitTake, crateBreakTake). */
  private crateHits: AudioBuffer[] = [];
  private crateBreaks: AudioBuffer[] = [];
  /** A mutant's blow on a steel building and a building coming down (metalHitTake, wreckTake). */
  private metalHits: AudioBuffer[] = [];
  private wrecks: AudioBuffer[] = [];
  private lastHearth = 0;
  private lastMetal = 0;
  private lastTake = new Map<AudioBuffer[], number>();

  /** Render the modelled takes one at a time, a frame or two apart, so the first click never stalls. */
  private warm(ctx: AudioContext): void {
    const jobs: (() => void)[] = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(() => this.chops.push(this.render(ctx, chopTake)));
      if (i % 2 === 0) jobs.push(() => this.ticks.push(this.render(ctx, tickTake)));
      if (i % 2 === 1) jobs.push(() => this.builts.push(this.render(ctx, builtTake)));
      if (i < 2) for (const k of Object.keys(Sfx.HIT) as HitKind[]) jobs.push(() => this.hits[k].push(this.render(ctx, this.hitOf(k))));
      if (i < 3) for (const k of ['light', 'mid', 'heavy'] as const) jobs.push(() => this.falls[k].push(this.render(ctx, this.fallOf(k))));
      if (i < 3) jobs.push(() => this.hearths.push(this.render(ctx, hearthHitTake)));
      if (i < 2) jobs.push(() => this.fizzles.push(this.render(ctx, fizzleTake)));
      if (i < 3) jobs.push(() => this.crateHits.push(this.render(ctx, crateHitTake)));
      if (i < 2) jobs.push(() => this.crateBreaks.push(this.render(ctx, crateBreakTake)));
      if (i < 4) jobs.push(() => this.metalHits.push(this.render(ctx, metalHitTake)));
      if (i === 1 || i === 4) jobs.push(() => this.wrecks.push(this.render(ctx, wreckTake)));
    }
    const next = () => { jobs.shift()?.(); if (jobs.length) setTimeout(next, 30); };
    setTimeout(next, 0);
  }

  private render(ctx: AudioContext, take: (sr: number) => Float32Array): AudioBuffer {
    const data = take(ctx.sampleRate);
    const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buf.getChannelData(0).set(data);
    return buf;
  }

  private fallOf(k: keyof typeof Sfx.FALL_WEIGHT): (sr: number) => Float32Array {
    return (sr) => bodyFallTake(sr, Math.random, Sfx.FALL_WEIGHT[k]);
  }

  /**
   * The furnace being broken by a mutant at it (synth.ts hearthHitTake, remodelled 2026-11-29 to sound real):
   * a padded body slamming into stone, the iron door clattering in its hinges, and the fire inside pushed
   * into a whoomph, crackle pops and sparks. A pack chewing at it all at once would be one long clatter,
   * so no more than one starts every 120 ms. Before 2026-11-28 this was the hammer knock.
   */
  hearthHit(): void {
    const ctx = this.ready(); if (!ctx) return;
    if (ctx.currentTime - this.lastHearth < 0.12) return;
    this.lastHearth = ctx.currentTime;
    this.take(ctx, this.hearths, hearthHitTake, 0.55, 0.94 + Math.random() * 0.12); // 1.3, then 1.0; quieter still (the user, 2026-12-01: "the breaking sound of animals breaking the furnace quieter too")
  }

  /** A small fire put out (the fume rolling over a campfire, a heater or a lamp): steam hissing off it (synth.ts fizzleTake). */
  fizzle(): void {
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.fizzles, fizzleTake, 0.6, 0.95 + Math.random() * 0.1);
  }

  /**
   * The hero's axe on a wooden crate (synth.ts crateHitTake, 2026-12-01; it was the generic knock): a dry crack, the
   * hollow box's bonk, a loose board rattling. Gain 0.5 sits it with the chop (its RMS is about twice the chop's).
   */
  crateHit(): void {
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.crateHits, crateHitTake, 0.5, 0.94 + Math.random() * 0.12);
  }

  /** The blow that breaks a crate (synth.ts crateBreakTake): the box caving in, splintering, the boards clattering down. */
  crateBreak(): void {
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.crateBreaks, crateBreakTake, 0.7, 0.95 + Math.random() * 0.1);
  }

  /**
   * A mutant biting, clawing or ramming a building (synth.ts metalHitTake, 2026-12-02; it was the knock, a hammer on
   * timber, and the user wanted "something more metallic"): teeth on sheet steel, the panel's crowd of plate modes,
   * the loose edge chattering against the frame. A pack at a wall all at once would be one long clatter, so no more
   * than one starts every 100 ms. Gain 0.8 sits it between the furnace's hit and the old knock on a phone speaker.
   */
  metalHit(): void {
    const ctx = this.ready(); if (!ctx) return;
    if (ctx.currentTime - this.lastMetal < 0.1) return;
    this.lastMetal = ctx.currentTime;
    this.take(ctx, this.metalHits, metalHitTake, 0.8, 0.94 + Math.random() * 0.12);
  }

  /**
   * A building brought down (synth.ts wreckTake, 2026-12-02; it was thud()'s low whump, mostly too deep for a phone):
   * the last ram, the sheets buckling and the frame groaning, the panels slapping down, pieces bouncing to rest.
   * Gain 0.5 makes it plainly bigger than a blow (about +5 dB on a phone) without a blast.
   */
  wreck(): void {
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.wrecks, wreckTake, 0.5, 0.96 + Math.random() * 0.08);
  }

  /** Play a take from `pool` (rendering one now if none is ready), never the same one twice running. */
  private take(ctx: AudioContext, pool: AudioBuffer[], make: (sr: number) => Float32Array, gain: number, rate: number): void {
    if (!pool.length) pool.push(this.render(ctx, make));
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === this.lastTake.get(pool)) i = (i + 1) % pool.length;
    this.lastTake.set(pool, i);
    const src = ctx.createBufferSource();
    src.buffer = pool[i];
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master!);
    src.start();
  }

  /**
   * Axe biting into wood: a crisp crack, the frozen trunk's dense, quickly damped modes (no tuned
   * "woodblock" knock), its thump, the handle's buzz, fibres crackling and two slaps back off the
   * trees (modelled in synth.ts; redone 2026-11-27, the user wanted it more natural). Since the
   * same day the user's own recording plays instead (CLIPS.chop), a little higher or lower each
   * time; the modelled take stands in until it has loaded.
   */
  chop(): void {
    if (this.clip('chop')) return;
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.chops, chopTake, 2.2, 0.94 + Math.random() * 0.12); // twice as loud since 2026-11-28 (0.85, then 1.1)
  }

  private hitOf(k: HitKind): (sr: number) => Float32Array {
    return (sr) => hitTake(sr, Math.random, Sfx.HIT[k].cry, Sfx.HIT[k].size);
  }

  /**
   * Your axe hitting an animal (a blow or the killing one): a punchy, meaty thwack and the animal
   * crying out, a yelp, a grunt, a bleat, a squeal or a squawk by what it is (synth.ts hitTake).
   * `body` is its radius in tiles times its scale: anything bigger than a bear plays slower and
   * lower. Since 2026-11-28; before, every animal got the same quiet, wet thwack (strikeTake).
   */
  strike(what: HitKind = 'yelp', body = 0.5): void {
    const ctx = this.ready(); if (!ctx) return;
    const big = Math.max(1, body / 0.8);
    this.take(ctx, this.hits[what], this.hitOf(what), Sfx.HIT[what].gain, (0.95 + Math.random() * 0.1) / Math.sqrt(big));
  }

  /** The axe cutting the air (a swing at nothing): a breath of noise that rises and falls with the blade. */
  swish(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.9 + Math.random() * 0.2;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.6;
    f.frequency.setValueAtTime(450 * p, t);
    f.frequency.exponentialRampToValueAtTime(2300 * p, t + 0.11);
    f.frequency.exponentialRampToValueAtTime(650 * p, t + 0.27);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5, 0.32);
  }

  /**
   * Something heavy comes down (a building collapsing, a crate or drum smashed, a worm surfacing): a low whump.
   * No hiss on top any more (the user, 2026-11-30: "remove the pish sound when destroying an object"): its 0.7 s band
   * of noise round 2.4 kHz was the "pish".
   */
  thud(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(t, 0.45, 'sine', 95, 32, 1.0);
    this.burst(t, 0.5, 'lowpass', 500, 0.7, 0.9);
  }

  /** Hammer on timber. */
  knock(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.9 + Math.random() * 0.2;
    this.tone(t, 0.09, 'sine', 380 * p, 190, 0.6);
    this.burst(t, 0.06, 'bandpass', 1200 * p, 3, 0.5);
  }

  /** Something is finished (a building, a sale, a furnace level): a brass hand bell rings out. */
  done(): void { this.clip('built', true); }

  /**
   * A building is finished: the last hammer blows, the frame settling, a short wooden lift (synth.ts
   * builtTake). Since 2026-11-28, when the user asked for a sound of its own in place of the hand bell,
   * which now rings only for a sale or new gear.
   */
  built(): void {
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.builts, builtTake, 0.8, 0.97 + Math.random() * 0.06);
  }

  /**
   * A step of the story is ticked off: two rising taps on icicles and a shimmer of ice (recorded
   * takes, tools/gen_sfx.py stepdone). Until those are generated, the quick rising marimba-and-
   * glockenspiel run (E, G, up to C) modelled in synth.ts plays instead.
   */
  taskDone(): void {
    if (this.clip('stepDone', true)) return;
    const ctx = this.ready(); if (!ctx) return;
    this.take(ctx, this.ticks, tickTake, 0.55, 1);
  }

  /** A goal from the day's plan is met: a short warm flourish of horns and glockenspiel. */
  goalDone(): void { this.clip('goalDone', true); }

  /**
   * The spill stirring before an attack (and the Den Mother calling up more): not a siren but the
   * sound of contamination. A Geiger counter's clicks crowd together and thin out again, sludge
   * bubbles up, and a low toxic drone breathes in and out under a hiss of gas. About 2.4 s.
   */
  spill(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.94 + Math.random() * 0.12;
    const end = t + 2.45;
    // The drone: three detuned saws beating, under a resonant lowpass that opens, wobbles and closes.
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 5;
    lp.frequency.setValueAtTime(140, t);
    lp.frequency.exponentialRampToValueAtTime(480, t + 1.0);
    lp.frequency.exponentialRampToValueAtTime(150, t + 2.3);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const wobble = ctx.createGain();
    wobble.gain.value = 70;
    lfo.connect(wobble).connect(lp.frequency);
    const drone = ctx.createGain();
    drone.gain.setValueAtTime(0.0001, t);
    drone.gain.exponentialRampToValueAtTime(0.15, t + 0.7);
    drone.gain.setValueAtTime(0.15, t + 1.5);
    drone.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    lp.connect(drone).connect(this.master!);
    for (const f of [55, 58.3, 82.6]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f * p;
      o.connect(lp);
      o.start(t);
      o.stop(end);
    }
    lfo.start(t);
    lfo.stop(end);
    // Gas hissing out of the ground.
    const gas = ctx.createBufferSource();
    gas.buffer = this.noise;
    gas.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3400;
    bp.Q.value = 0.8;
    const hiss = ctx.createGain();
    hiss.gain.setValueAtTime(0.0001, t);
    hiss.gain.exponentialRampToValueAtTime(0.09, t + 0.9);
    hiss.gain.exponentialRampToValueAtTime(0.0001, t + 2.3);
    gas.connect(bp).connect(hiss).connect(this.master!);
    gas.start(t);
    gas.stop(end);
    // A Geiger counter: random clicks, sparse, then crowding, then sparse again.
    for (let c = t + 0.04; c < t + 2.1;) {
      const k = (c - t) / 2.1;
      this.burst(c, 0.004, 'highpass', 3000, 0.7, 0.3 + Math.random() * 0.25);
      c += -Math.log(1 - Math.random()) / (5 + 55 * Math.sin(Math.PI * k) ** 2);
    }
    // Sludge bubbling up: short blips that rise as they pop.
    for (let i = 0; i < 9; i++) {
      const f = (180 + Math.random() * 160) * p;
      this.tone(t + 0.3 + Math.random() * 1.6, 0.05 + Math.random() * 0.04, 'sine', f, f * 2.6, 0.26);
    }
  }

  /**
   * An animal is killed: the splash as its body bursts into sludge (the user's clip, see CLIPS.killSplash). A bigger body
   * (`scale`, 1 = an ordinary one) sounds a little lower and louder. Nothing plays on the blows before the kill.
   */
  killSplash(scale = 1): void {
    const big = Math.min(2.2, Math.max(0.7, scale));
    this.clip('killSplash', false, 1 / Math.pow(big, 0.35), Math.min(1.4, Math.pow(big, 0.4)));
  }

  /**
   * An animal's body hits the snow. `body` is its radius in tiles: a hare, fox or raven is a light
   * pat, a wolf, boar or deer a muffled thump, a bear, musk ox or moose a heavy slump, and anything
   * bigger (a mammoth, a boss) the heavy take slowed down and louder. Recorded takes when
   * tools/gen_sfx.py has made them; until then the modelled fall (synth.ts bodyFallTake: the body's
   * thump, the snow's whumpf and crunch, the legs landing after), which since 2026-11-27 replaces a
   * sine-and-noise flump that sat almost all below 150 Hz, out of reach of laptop and phone speakers.
   */
  animalFall(body = 0.55): void {
    const big = Math.max(1, body / 0.8);
    const take = body < 0.45 ? 'bodyLight' : body < 0.65 ? 'bodyMid' : 'bodyHeavy';
    if (this.clip(take, false, 1 / Math.sqrt(big), Math.min(1.6, Math.sqrt(big)))) return;
    const ctx = this.ready(); if (!ctx) return;
    const k = body < 0.45 ? 'light' : body < 0.65 ? 'mid' : 'heavy';
    const gain = { light: 0.5, mid: 0.7, heavy: 0.9 }[k] * Math.min(1.6, Math.sqrt(big));
    this.take(ctx, this.falls[k], this.fallOf(k), gain, (0.95 + Math.random() * 0.1) / Math.sqrt(big));
  }

  /** Spear into a deer: a dull, wet thunk. */
  stab(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.92 + Math.random() * 0.16;
    this.tone(t, 0.14, 'sine', 210 * p, 70, 0.55);
    this.burst(t, 0.09, 'lowpass', 900 * p, 1.2, 0.6);
  }

  /** Food gathered. */
  pop(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(t, 0.12, 'sine', 420, 760, 0.3);
  }
}

/** What your axe hit, for Sfx.strike: a key of Sfx.HIT. */
export type HitKind = keyof typeof Sfx.HIT;

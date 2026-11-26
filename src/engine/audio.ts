/**
 * Sound effects with WebAudio: recorded clips (ElevenLabs) for footsteps, falling trees and the
 * "done" chimes; everything else is synthesised (filtered noise bursts + pitch-dropping
 * oscillators). Browsers only allow audio after a user gesture, so the context is resumed on
 * the first input.
 */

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
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      void this.loadSteps(this.ctx);
      void this.loadClips(this.ctx);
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
   * a tree goes over and it crashing into the snow, and the three "done" chimes. Each entry: file,
   * gain (evens out loudness), start offset (s).
   */
  private static readonly CLIPS = {
    treeFall: [['treefall1.mp3', 1.7, 0], ['treefall2.mp3', 1.0, 0], ['treefall3.mp3', 1.7, 0]],
    treeLand: [['treeland2.mp3', 1.5, 0.03], ['treeland3.mp3', 1.2, 0]],
    taskDone: [['taskdone3.mp3', 0.5, 0]],
    goalDone: [['goaldone3.mp3', 1.4, 0]],
    built: [['built1.mp3', 0.75, 0]],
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
   * (the chimes keep their pitch). False if it has not loaded yet.
   */
  private clip(name: keyof typeof Sfx.CLIPS, tuned = false): boolean {
    const ctx = this.ready(); if (!ctx) return true;
    const takes = this.clips[name];
    if (!takes?.length) return false;
    const c = takes[Math.floor(Math.random() * takes.length)];
    const src = ctx.createBufferSource();
    src.buffer = c.buf;
    src.playbackRate.value = tuned ? 1 : 0.94 + Math.random() * 0.12;
    const g = ctx.createGain();
    g.gain.value = c.gain;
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

  /** Axe biting into wood: a sharp crack, a woody knock and a low thump. */
  chop(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.92 + Math.random() * 0.16;
    this.burst(t, 0.035, 'highpass', 2500, 0.7, 0.5);
    this.burst(t, 0.13, 'bandpass', 900 * p, 2.2, 0.9);
    this.tone(t, 0.16, 'sine', 210 * p, 70, 0.75);
    this.tone(t, 0.06, 'triangle', 520 * p, 300, 0.25);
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

  /** Something heavy lands in the snow (a wolf's bite, a collapse): a low whump. */
  thud(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(t, 0.45, 'sine', 95, 32, 1.0);
    this.burst(t, 0.5, 'lowpass', 500, 0.7, 0.9);
    this.burst(t + 0.02, 0.7, 'bandpass', 2400, 0.6, 0.18); // snow hiss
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

  /** A step of the story is ticked off: a quick rising marimba-and-glockenspiel run that lands and rings. */
  taskDone(): void { this.clip('taskDone', true); }

  /** A goal from the day's plan is met: a short warm flourish of horns and glockenspiel. */
  goalDone(): void { this.clip('goalDone', true); }

  /** The howling before an attack: two voices rising, holding and falling away, a little apart. */
  howl(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    for (const [at, f, g] of [[0, 1, 0.28], [0.35, 1.19, 0.2]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const p = 0.95 + Math.random() * 0.1;
      o.frequency.setValueAtTime(220 * f * p, t + at);
      o.frequency.exponentialRampToValueAtTime(440 * f * p, t + at + 0.5);
      o.frequency.setValueAtTime(440 * f * p, t + at + 1.1);
      o.frequency.exponentialRampToValueAtTime(300 * f * p, t + at + 1.8);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(g, t + at + 0.35);
      gain.gain.setValueAtTime(g, t + at + 1.1);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 1.9);
      o.connect(lp).connect(gain).connect(this.master!);
      o.start(t + at);
      o.stop(t + at + 2);
    }
  }

  /** An animal drops in the snow: a soft double flump and a puff of powder, far lighter than a tree. */
  animalFall(): void {
    const ctx = this.ready(); if (!ctx) return;
    const t = ctx.currentTime;
    const p = 0.9 + Math.random() * 0.2;
    this.tone(t, 0.16, 'sine', 150 * p, 62, 0.42);
    this.burst(t, 0.2, 'lowpass', 340 * p, 0.8, 0.55);
    this.burst(t + 0.03, 0.32, 'bandpass', 3200, 0.5, 0.1); // powder
    this.tone(t + 0.13, 0.1, 'sine', 110 * p, 55, 0.2); // settles
    this.burst(t + 0.13, 0.12, 'lowpass', 260, 0.8, 0.22);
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

// One condensed typeface for the HUD (bundled, no font CDN); it has fixed-width digits.
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import './ui/style.css';
import './ui/fonts.css';
import { Camera } from './engine/camera';
import { applyCapOverrides, createGL, type GLCaps } from './engine/gl';
import { Input } from './engine/input';
import { SpriteBatch } from './engine/spriteBatch';
import type { Command } from './game/commands';
import { BUILDINGS, SURVIVOR, TICK_DT, type BuildingType } from './game/config';
import { Game } from './game/game';
import { BenchScript, DEFAULT_BENCH, cameraAt, parseBenchParams, summarizeSamples, type BenchConfig, type BenchResult } from './perf/benchmark';
import { AdaptiveQuality, QUALITY_LEVELS } from './perf/quality';
import { Telemetry, download, toCSV, type FrameSample } from './perf/telemetry';
import { runVerification, type VerifyRow } from './perf/verify';
import { loadAtlas, type Atlas } from './render/atlas';
import { loadGroundTextures, type GroundTextures } from './render/groundTextures';
import { GroundRenderer } from './render/ground';
import { SnowParticles } from './render/particles';
import { SceneRenderer, type Ghost } from './render/scene';
import { HeatSystem } from './sim/heatSystem';
import type { SolverKind } from './sim/solver';
import { Hud } from './ui/hud';
import { Sfx } from './engine/audio';

const MAX_TICKS_PER_FRAME = 8;

/** The application: owns the game, the renderers and the main loop. */
export class App {
  gl: WebGL2RenderingContext;
  caps: GLCaps;
  canvas: HTMLCanvasElement;
  camera = new Camera();
  atlas: Atlas;
  batch: SpriteBatch;
  snow: SnowParticles;
  telemetry = new Telemetry();
  sfx = new Sfx();
  quality: AdaptiveQuality;
  game!: Game;
  heat!: HeatSystem;
  scene!: SceneRenderer;
  ground!: GroundRenderer;
  hud!: Hud;
  input: Input;

  overlay = false;
  speed = 1;
  buildType: BuildingType | null = null;
  ghost: Ghost | null = null;
  /** On touch devices the ghost is positioned by tapping and confirmed with a button. */
  touchGhost = false;
  selected = 0;
  endShown = false;
  lastHeatMs = 0;
  bench: { config: BenchConfig; frame: number; script: BenchScript } | null = null;
  benchFrames = DEFAULT_BENCH.frames;
  private lastBench: BenchResult | null = null;
  private acc = 0;
  private last = 0;
  private frameNo = 0;
  private seed: number;
  private solverPref: SolverKind;
  /** 'solo' = the game (start alone); 'settlement' = the full town used by the benchmark. */
  scenario: 'solo' | 'settlement';
  /** Camera follows the controlled villager until the player drags the map. */
  follow = true;
  private lastInput = { mx: 0, my: 0, act: false, run: false };

  groundTex: GroundTextures;
  /** Touch joystick direction (screen space, -1..1). */
  joy: [number, number] = [0, 0];

  constructor(params: URLSearchParams, gl: WebGL2RenderingContext, caps: GLCaps, atlas: Atlas, groundTex: GroundTextures) {
    this.canvas = document.getElementById('game') as HTMLCanvasElement;
    this.gl = gl;
    this.caps = applyCapOverrides(caps, params);
    this.atlas = atlas;
    this.groundTex = groundTex;
    this.batch = new SpriteBatch(gl);
    this.snow = new SnowParticles(gl, 30000);
    const defaultQuality = params.has('quality') ? Number(params.get('quality')) : this.caps.isMobile ? 1 : 2;
    this.quality = new AdaptiveQuality(Math.max(0, Math.min(QUALITY_LEVELS.length - 1, defaultQuality)));
    if (params.get('adaptive') === '0') this.quality.enabled = false;
    this.seed = params.has('seed') ? Number(params.get('seed')) : 1234;
    this.solverPref = (params.get('solver') as SolverKind) ?? 'gpu';
    this.scenario = params.get('scenario') === 'settlement' ? 'settlement' : 'solo';
    this.newGame(this.seed);
    this.input = new Input(this.canvas, this.camera, {
      onTap: (x, y, b, touch) => this.onTap(x, y, b, touch),
      onHover: (x, y) => this.onHover(x, y),
      onKey: (c) => this.onKey(c),
    });
    this.hud = new Hud(this);
    if (params.has('perf')) this.hud.showPerf = true;
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  // ---- lifecycle --------------------------------------------------------------------------------

  private newGame(seed: number, solver: SolverKind = this.solverPref): void {
    this.heat?.dispose();
    this.game = new Game(seed, { scenario: this.scenario });
    const q = QUALITY_LEVELS[this.quality.level].q;
    this.heat = new HeatSystem(this.gl, this.caps, this.game, q, solver);
    this.scene = new SceneRenderer(this.gl, this.batch, this.atlas);
    this.scene.onLand = () => this.sfx.animalFall();
    this.scene.onTreeLand = () => this.sfx.treeLand();
    this.scene.onStep = (s, cover, deep, packed) => {
      const hero = this.game.hero;
      if (this.bench) return;
      if (s === hero) { this.sfx.crunch(cover, deep, packed); return; }
      // Villagers nearby crunch softly; far away you don't hear them.
      const d = hero ? Math.hypot(s.x - hero.x, s.y - hero.y) : 0;
      if (d < 6) this.sfx.crunch(cover, deep, packed, 0.35 * (1 - d / 6));
    };
    this.ground = new GroundRenderer(this.gl, this.game.world, this.groundTex);
    this.snow.count = QUALITY_LEVELS[this.quality.level].particles;
    this.camera.zoom = this.game.hero ? (this.caps.isMobile ? 1.1 : 1.5) : this.caps.isMobile ? 0.8 : 1.1;
    const h = this.game.hero;
    if (h) this.camera.lookAtTile(h.x, h.y); else this.camera.lookAtTile(32.5, 33.5);
    this.follow = true;
    this.lastInput = { mx: 0, my: 0, act: false, run: false };
    this.selected = 0;
    this.buildType = null;
    this.ghost = null;
    this.endShown = false;
    this.acc = 0;
  }

  /** The campaign is won, and goes on: the end screen closes and the waves keep coming. */
  keepPlaying(): void {
    this.game.keepPlaying();
    this.endShown = false;
    this.speed = this.speed || 1;
  }

  restart(): void {
    if (this.bench || this.scenario === 'settlement') this.scenario = new URLSearchParams(location.search).get('scenario') === 'settlement' ? 'settlement' : 'solo';
    this.bench = null;
    this.telemetry.recording = null;
    this.newGame(this.seed, this.heat.solver.kind === 'gpu' || this.heat.fallback ? 'gpu' : 'cpu');
    this.speed = 1;
  }

  /** Pause or resume the simulation (Space, and the pause button in the top bar). */
  togglePause(): void {
    this.speed = this.speed ? 0 : 1;
  }

  start(): void {
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.camera.setViewport(w, h, dpr);
  }

  // ---- actions (used by the HUD) ----------------------------------------------------------------

  issue(cmd: Command): void {
    if (this.bench) return;
    this.game.issue(cmd);
  }

  select(id: number): void {
    this.selected = id;
  }

  setBuildType(t: BuildingType | null): void {
    this.buildType = t;
    this.ghost = null;
    this.touchGhost = false;
    this.canvas.classList.toggle('building', !!t);
    if (t) {
      this.selected = 0;
      if (this.input?.hoverX >= 0) this.onHover(this.input.hoverX, this.input.hoverY);
    }
  }

  confirmPlacement(): void {
    const g = this.ghost;
    if (!g || !this.buildType) return;
    if (g.ok) {
      this.issue({ t: 'place', b: g.type, x: g.x, y: g.y });
      if (!['wall', 'lamp', 'heater', 'gate', 'gatev'].includes(g.type)) this.setBuildType(null);
    }
  }

  setQuality(level: number): void {
    if (level < 0) { this.quality.enabled = true; return; }
    this.quality.enabled = false;
    this.applyQuality(this.quality.set(level, performance.now()));
  }

  private applyQuality(level: number): void {
    const ql = QUALITY_LEVELS[level];
    this.heat.setQ(ql.q);
    this.snow.count = ql.particles;
  }

  focusTile(x: number, y: number): void {
    this.camera.lookAtTile(x, y);
  }

  verify(): VerifyRow[] {
    const field = this.heat.solver.readField();
    const rows = runVerification(this.gl, this.caps, this.game, field, this.heat.q);
    console.table(rows);
    return rows;
  }

  exportReplay(): void {
    const data = { seed: this.game.seed, commands: this.game.recorder.log };
    localStorage.setItem('firerush.replay', JSON.stringify(data));
    download(`firerush-replay-${Date.now()}.json`, JSON.stringify(data, null, 1), 'application/json');
  }

  exportBench(fmt: 'csv' | 'json'): void {
    const r = this.lastBench;
    if (!r) return;
    const tag = `${r.solverActual.replace(/\s+/g, '_')}-${r.config.readback}-q${r.config.quality}`;
    if (fmt === 'csv') download(`firerush-bench-${tag}.csv`, toCSV(r.samples), 'text/csv');
    else download(`firerush-bench-${tag}.json`, JSON.stringify(r, null, 1), 'application/json');
  }

  startBenchmark(cfg?: Partial<BenchConfig>): void {
    const config: BenchConfig = {
      ...DEFAULT_BENCH,
      solver: this.heat.solver.kind === 'cpu' && !this.heat.fallback ? 'cpu' : 'gpu',
      readback: this.heat.solver.readbackMode,
      scheme: this.heat.solver.scheme,
      quality: this.quality.enabled ? -1 : this.quality.level,
      ...cfg,
    };
    if (config.quality >= 0) { this.quality.enabled = false; this.quality.level = config.quality; }
    else this.quality.enabled = true;
    this.seed = config.seed;
    this.scenario = 'settlement';
    this.newGame(config.seed, config.solver);
    this.heat.setReadback(config.readback);
    this.heat.setScheme(config.scheme);
    this.applyQuality(this.quality.level);
    this.overlay = false;
    this.hud.toggleSheet(null);
    this.hud.hideModal();
    this.quality.changes = [];
    this.telemetry.recording = [];
    this.bench = { config, frame: 0, script: new BenchScript(config.replay) };
  }

  private finishBenchmark(): void {
    const b = this.bench!;
    const samples = this.telemetry.recording ?? [];
    this.telemetry.recording = null;
    const s = this.heat.solver;
    const result: BenchResult = {
      config: b.config,
      device: {
        userAgent: navigator.userAgent, renderer: this.caps.renderer, dpr: this.camera.dpr,
        viewport: [this.camera.viewW, this.camera.viewH], floatRT: this.caps.floatRT, halfFloatRT: this.caps.halfFloatRT,
      },
      solverActual: `${s.kind.toUpperCase()} ${s.precision}${this.heat.fallback ? ' (fallback)' : ''}`,
      summary: summarizeSamples(samples),
      qualityChanges: this.quality.changes,
      finalState: { day: this.game.day, alive: this.game.alive.length, tick: this.game.tick },
      samples,
    };
    this.lastBench = result;
    (window as any).__benchResult = result;
    this.bench = null;
    this.speed = 0;
    this.hud.benchDone(result);
  }

  // ---- input -------------------------------------------------------------------------------------

  private placementAt(px: number, py: number): Ghost | null {
    if (!this.buildType) return null;
    const def = BUILDINGS[this.buildType];
    const [tx, ty] = this.camera.screenToTile(px, py);
    const x = Math.round(tx - def.w / 2);
    const y = Math.round(ty - def.h / 2);
    const ok = this.game.world.canPlace(this.buildType, x, y).ok && this.game.canAfford(this.buildType);
    return { type: this.buildType, x, y, ok };
  }

  private onHover(px: number, py: number): void {
    if (this.buildType && !this.touchGhost) this.ghost = this.placementAt(px, py);
  }

  /** Pick the front-most building under the cursor, accounting for sprite height. */
  private pick(px: number, py: number): number {
    let best = 0;
    let bestDepth = -Infinity;
    for (let z = 0; z <= 5; z += 0.25) {
      const [tx, ty] = this.camera.screenToTile(px, py + z * 32 * this.camera.zoom);
      const b = this.game.world.buildingAt(Math.floor(tx), Math.floor(ty));
      if (!b) continue;
      const def = BUILDINGS[b.type];
      const tall = b.type === 'furnace' || b.type === 'watchtower' ? 5 : b.type === 'wall' || b.type.startsWith('gate') ? 1.3
        : b.type === 'lamp' ? 2 : b.type === 'heater' ? 1.2
          // Stockpiles are flat, but the logs and meat piled on them stand up: tapping the pile picks the stockpile.
          : b.type === 'woodpile' || b.type === 'larder' ? 1.8 : def.flat ? 0.4 : b.type === 'meatrack' ? 1.8 : 2.6;
      if (z > tall) continue;
      const depth = b.x + b.y + (b.w + b.h) / 2;
      if (depth > bestDepth) { bestDepth = depth; best = b.id; }
    }
    return best;
  }

  private onTap(px: number, py: number, button: number, touch: boolean): void {
    if (this.bench) return;
    if (button === 2) { this.setBuildType(null); this.select(0); return; }
    if (this.buildType) {
      if (touch) {
        this.ghost = this.placementAt(px, py);
        this.touchGhost = true;
      } else {
        this.ghost = this.placementAt(px, py);
        this.confirmPlacement();
      }
      return;
    }
    // 0. Tap the travelling trader to open his sheet.
    const trader = this.game.trader;
    if (trader) {
      const [sx, sy] = this.camera.tileToScreen(trader.x, trader.y);
      const z = this.camera.zoom;
      if (Math.abs(px - sx) < 16 * z && py < sy + 6 * z && py > sy - 44 * z) { this.hud.openTrade(); return; }
    }
    // 1. Tap a villager to take control of them.
    const sv = this.pickSurvivor(px, py);
    if (sv && sv !== this.game.controlledId) {
      this.game.issue({ t: 'control', id: sv });
      this.follow = true;
      this.select(0);
      return;
    }
    const [tx, ty] = this.camera.screenToTile(px, py);
    const id = this.pick(px, py);
    const b = id ? this.game.world.buildings.get(id) : undefined;
    // 2. A finished building: inspect it. Tapping the furnace also collects the cooked meat waiting on it.
    if (b && (b.built || !this.game.hero)) {
      if (b.type === 'furnace' && b.built && this.game.campaign && this.game.grill > 0) this.issue({ t: 'collect' });
      this.hud.toggleSheet(null);
      this.select(id);
      return;
    }
    // 3. Otherwise walk there (and work on whatever is there: tree, coal, deer, site).
    this.select(0);
    if (this.game.hero) {
      const gx = b ? b.x + b.w / 2 : tx;
      const gy = b ? b.y + b.h / 2 : ty;
      this.game.issue({ t: 'goto', x: gx, y: gy });
      this.follow = true;
    }
  }

  /** Survivor whose sprite is under the cursor (feet to head), front-most first. */
  private pickSurvivor(px: number, py: number): number {
    let best = 0;
    let bestDepth = -Infinity;
    for (const s of this.game.survivors) {
      if (!s.alive || s.inside) continue;
      const [sx, sy] = this.camera.tileToScreen(s.x, s.y);
      const z = this.camera.zoom;
      if (Math.abs(px - sx) < 12 * z && py < sy + 4 * z && py > sy - 38 * z && s.x + s.y > bestDepth) {
        best = s.id;
        bestDepth = s.x + s.y;
      }
    }
    return best;
  }

  /** Turn the building being placed (gates). */
  rotateBuild(): void {
    const r = this.buildType ? BUILDINGS[this.buildType].rotated : undefined;
    if (!r) return;
    this.buildType = r;
    if (this.input.hoverX >= 0 && !this.touchGhost) this.onHover(this.input.hoverX, this.input.hoverY);
    else if (this.ghost) this.ghost = { ...this.ghost, type: r, ok: this.game.world.canPlace(r, this.ghost.x, this.ghost.y).ok && this.game.canAfford(r) };
  }

  /** Cycle control to the next living villager (Tab). */
  switchVillager(dir = 1): void {
    const alive = this.game.alive;
    if (!alive.length) return;
    const i = alive.findIndex((s) => s.id === this.game.controlledId);
    const next = alive[(i + dir + alive.length) % alive.length];
    this.game.issue({ t: 'control', id: next.id });
    this.follow = true;
  }

  private onKey(code: string): void {
    const g = this.game;
    switch (code) {
      case 'KeyH': this.overlay = !this.overlay; break;
      case 'KeyB': this.hud.toggleSheet('build'); break;
      case 'KeyP': this.hud.toggleSheet('people'); break;
      case 'KeyT': this.hud.toggleSheet('tasks'); break;
      case 'KeyL': this.hud.toggleSheet('bag'); break;
      case 'F3': case 'Backquote': this.hud.showPerf = !this.hud.showPerf; break;
      case 'Escape':
        if (this.bench) { this.bench = null; this.telemetry.recording = null; this.restart(); break; }
        this.setBuildType(null); this.select(0); this.hud.toggleSheet(null); break;
      case 'Space': this.togglePause(); break;
      // Work (E or F): sent on the key going down, so even a tap shorter than a frame starts the swinging.
      case 'KeyE': case 'KeyF': this.setAct(true); break;
      case 'BracketLeft': this.issue({ t: 'furnace', level: g.furnaceLevel - 1 }); break;
      case 'BracketRight': this.issue({ t: 'furnace', level: g.furnaceLevel + 1 }); break;
      case 'Enter': this.confirmPlacement(); break;
      case 'KeyR': this.rotateBuild(); break;
      case 'Tab': this.switchVillager(this.input.keys.has('ShiftLeft') || this.input.keys.has('ShiftRight') ? -1 : 1); break;
      case 'KeyC': this.follow = true; break;
      case 'KeyM': this.sfx.muted = !this.sfx.muted; g.log(this.sfx.muted ? 'Sound off (M).' : 'Sound on (M).', 'info'); break;
    }
    this.hud.update(true);
  }

  // ---- frame ---------------------------------------------------------------------------------------

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const frameMs = now - this.last;
    this.last = now;
    const dt = Math.min(frameMs / 1000, 0.25);
    const t0 = performance.now();
    this.frameNo++;
    const g = this.game;
    this.heat.resetFrameStats();

    let ticks = 0;
    if (this.bench) {
      const b = this.bench;
      const [cx, cy, z] = cameraAt(b.frame, b.config.frames);
      this.camera.lookAtTile(cx, cy);
      this.camera.zoom = z;
      for (let i = 0; i < b.config.ticksPerFrame; i++) {
        for (const c of b.script.commandsFor(g.tick, g.world)) g.issue(c);
        this.heat.tick();
        g.step();
        ticks++;
      }
      b.frame++;
    } else {
      this.input.update(dt, !g.hero);
      this.sendHeroInput();
      if (this.input.dragging) this.follow = false;
      this.acc += dt * this.speed;
      while (this.acc >= TICK_DT && ticks < MAX_TICKS_PER_FRAME) {
        this.heat.tick();
        g.step();
        this.acc -= TICK_DT;
        ticks++;
      }
      if (ticks >= MAX_TICKS_PER_FRAME) this.acc = 0;
      // Camera glides after the (interpolated) villager.
      const hero = g.hero;
      if (hero && this.follow) {
        const a = this.alpha();
        const hx = hero.px + (hero.x - hero.px) * a;
        const hy = hero.py + (hero.y - hero.py) * a;
        const k = Math.min(1, dt * 5);
        this.camera.cx += ((hx - hy) * 32 - this.camera.cx) * k;
        this.camera.cy += ((hx + hy) * 16 - 20 - this.camera.cy) * k;
      }
    }
    this.heat.frameProbe();
    this.playFx(now / 1000);
    this.lastHeatMs = this.heat.frameHeatMs;
    if (this.buildType && this.ghost && !this.touchGhost && this.input.hoverX >= 0) this.onHover(this.input.hoverX, this.input.hoverY);

    this.render(now / 1000, dt);
    const workMs = performance.now() - t0;

    const st = this.heat.solver.stats;
    const sample: FrameSample = {
      frame: this.frameNo, frameMs, workMs, heatMs: this.heat.frameHeatMs, gpuMs: st.gpuMs,
      readbackBlockMs: st.readbackBlockMs, readbackLatencyFrames: st.readbackLatencyFrames, readbackLatencyMs: st.readbackLatencyMs,
      substeps: this.heat.frameSubsteps, ticks, quality: this.quality.level, gridSize: this.heat.size, particles: this.snow.count,
    };
    this.telemetry.push(sample);
    const changed = this.quality.update(now, frameMs, workMs);
    if (changed >= 0) this.applyQuality(changed);

    if (this.bench && this.bench.frame >= this.bench.config.frames) this.finishBenchmark();
    this.hud.update();
  };

  /** Turn WASD (screen directions) into a world-space move command for the controlled villager. */
  private sendHeroInput(): void {
    if (!this.game.hero || this.bench) return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes((document.activeElement as HTMLElement)?.tagName);
    const keys = typing ? [0, 0] : this.input.moveKeys();
    const sx = keys[0] || this.joy[0];
    const sy = keys[1] || this.joy[1];
    // Screen right = world (+1, -1), screen down = world (+1, +1).
    let mx = sx + sy;
    let my = sy - sx;
    const len = Math.hypot(mx, my);
    if (len) { mx /= len; my /= len; }
    // Quantise the joystick so tiny thumb wobbles do not flood the command log.
    mx = Math.round(mx * 8) / 8;
    my = Math.round(my * 8) / 8;
    const act = !typing && (this.input.keys.has('KeyE') || this.input.keys.has('KeyF'));
    // Run: hold Shift, or push the touch joystick all the way out.
    const run = !typing && (this.input.keys.has('ShiftLeft') || this.input.keys.has('ShiftRight') || Math.hypot(this.joy[0], this.joy[1]) > 0.92);
    const li = this.lastInput;
    if (mx !== li.mx || my !== li.my || act !== li.act || run !== li.run) {
      this.lastInput = { mx, my, act, run };
      this.game.issue({ t: 'input', mx, my, act, run });
      if (mx || my) this.follow = true;
    }
  }

  /** Touch: the work button (a press starts the work, which then carries on by itself). */
  setAct(on: boolean): void {
    const li = this.lastInput;
    if (li.act === on) return;
    this.lastInput = { ...li, act: on };
    this.game.issue({ t: 'input', mx: li.mx, my: li.my, act: on, run: li.run });
  }

  /** How far we are between the last simulation tick and the next (for interpolation). */
  private alpha(): number {
    return this.bench ? 1 : Math.min(1, Math.max(0, this.acc / TICK_DT));
  }

  /** Turn simulation cues into particles, sounds and floating "+1 wood" text. */
  private playFx(time: number): void {
    const g = this.game;
    for (const fx of g.fx) {
      if (this.bench) continue;
      this.scene.onFx(fx, time);
      if (fx.kind === 'chop') this.sfx.chop();
      else if (fx.kind === 'fell') this.sfx.treeFall();
      else if (fx.kind === 'build') this.sfx.knock();
      else if (fx.kind === 'built') this.sfx.done();
      else if (fx.kind === 'hunt') { this.sfx.stab(); this.sfx.pop(); }
      else if (fx.kind === 'strike') { this.sfx.chop(); this.sfx.stab(); } // the axe bites
      else if (fx.kind === 'bite') this.sfx.thud();
      else if (fx.kind === 'deposit') this.sfx.knock();
      else if (fx.kind === 'arrow') this.sfx.stab();
      else if (fx.kind === 'damage') this.sfx.knock();
      else if (fx.kind === 'collapse') this.sfx.thud();
      else if (fx.kind === 'sale') this.sfx.done();
      else if (fx.kind === 'yield' && !fx.quiet) this.sfx.pop();
      else if (fx.kind === 'repair') this.sfx.knock();
      else if (fx.kind === 'levelup') this.sfx.done();
      else if (fx.kind === 'bolt') this.sfx.stab(); // your crossbow, like a tower's arrow
      else if (fx.kind === 'gear') this.sfx.done(); // a weapon bought
      else if (fx.kind === 'eat') this.sfx.pop(); // a piece of cooked meat, eaten by hand
      else if (fx.kind === 'swing') this.sfx.swish(); // the axe swung at the air
      else if (fx.kind === 'howl') this.sfx.howl(); // the pack, before it comes (and the Den Mother calling more)
      else if (fx.kind === 'drum') this.sfx.knock(); // a brute's drum landing
      else if (fx.kind === 'crack') this.sfx.chop(); // the ice cracking before a worm
      else if (fx.kind === 'surface') this.sfx.thud();
      if (fx.gain && fx.kind !== 'built' && fx.kind !== 'collapse') this.hud.floater(fx.x, fx.y, fx.gain, fx.kind);
    }
    g.fx.length = 0;
  }

  private render(time: number, dt: number): void {
    const gl = this.gl;
    const g = this.game;
    const cam = this.camera;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0.11, 0.15, 0.24, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const hour = g.hour;
    const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const day = smooth(4.5, 7, hour) * (1 - smooth(18, 21, hour));
    const night = 1 - day;
    const storm = g.weather.storm;
    const dim = 1 - storm * 0.14;
    // Bright, clean daylight; nights are a lighter, clearer blue than grey-purple.
    const ambient: [number, number, number] = [
      (0.46 + 0.56 * day) * dim,
      (0.56 + 0.47 * day) * dim,
      (0.86 + 0.16 * day) * (dim + storm * 0.06),
    ];
    // Screen shake from heavy blows and falling trees.
    const [shx, shy] = this.scene.shakeOffset(time);
    cam.cx += shx;
    cam.cy += shy;
    const xform = cam.clipTransform();
    cam.cx -= shx;
    cam.cy -= shy;

    const heatTex = this.heat.texture();
    if (heatTex) {
      let rect: [number, number, number, number] = [0, 0, 0, 0];
      let rectColor: [number, number, number, number] = [0, 0, 0, 0];
      if (this.ghost) {
        const d = BUILDINGS[this.ghost.type];
        rect = [this.ghost.x, this.ghost.y, this.ghost.x + d.w, this.ghost.y + d.h];
        rectColor = this.ghost.ok ? [0.35, 1, 0.45, 0.45] : [1, 0.3, 0.3, 0.45];
      } else if (this.selected) {
        const b = g.world.buildings.get(this.selected);
        if (b) { rect = [b.x, b.y, b.x + b.w, b.y + b.h]; rectColor = [1, 0.8, 0.3, 0.35]; }
      }
      const [ccx, ccy] = cam.screenToTile(cam.viewW / 2, cam.viewH / 2);
      this.ground.syncTrails(g.trails, ccx, ccy);
      this.ground.draw({
        xform, heatTex, q: this.heat.q, overlay: this.overlay ? 1 : 0, grid: this.buildType ? 1 : 0, time, night,
        ambient, coldLine: SURVIVOR.coldThreshold, rect, rectColor, center: [ccx, ccy], airT: g.weather.ambient,
      });
    }

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.batch.drawCalls = 0;
    this.batch.quads = 0;
    this.batch.begin(this.atlas.texture, xform, ambient);
    this.scene.draw(g, cam, time, dt, night, this.ghost, this.selected, this.alpha());

    // Snow: spawn over the visible area, drift with the simulated wind.
    const corners = [cam.screenToTile(0, 0), cam.screenToTile(cam.viewW, 0), cam.screenToTile(0, cam.viewH), cam.screenToTile(cam.viewW, cam.viewH)];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const region: [number, number, number, number] = [Math.min(...xs) - 6, Math.min(...ys) - 6, Math.max(...xs) + 2, Math.max(...ys) + 2];
    const windSpeed = 0.5 + g.weather.storm * 6 + (g.weather.windMul - 1) * 0.8;
    const wind: [number, number] = [g.weather.windDir[0] * windSpeed, g.weather.windDir[1] * windSpeed];
    const base = QUALITY_LEVELS[this.quality.level].particles;
    this.snow.count = Math.round(base * (0.3 + 0.7 * storm));
    this.snow.step(dt * Math.max(this.speed, this.bench ? 1 : 0.0001), time, wind, storm, region);
    this.snow.draw(xform, cam.zoom * (1 + storm * 0.5), cam.dpr, [0.55 + 0.45 * ambient[0], 0.6 + 0.4 * ambient[1], 0.7 + 0.3 * ambient[2]]);
  }
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const bootEl = document.getElementById('boot')!;
  try {
    const canvas = document.getElementById('game') as HTMLCanvasElement;
    const { gl, caps } = createGL(canvas);
    const [atlas, groundTex] = await Promise.all([loadAtlas(gl), loadGroundTextures(gl)]);
    const app = new App(params, gl, caps, atlas, groundTex);
    (window as any).firerush = app;
    bootEl.style.opacity = '0';
    setTimeout(() => bootEl.remove(), 500);
    const bench = parseBenchParams(params);
    if (bench) {
      const replay = params.get('replay') === 'local' ? JSON.parse(localStorage.getItem('firerush.replay') ?? 'null') : null;
      if (replay) { bench.seed = replay.seed; bench.replay = replay.commands; }
      app.startBenchmark(bench);
    }
    app.start();
  } catch (e) {
    console.error(e);
    bootEl.innerHTML = `<div class="boot-error"><h2>Firerush could not start</h2><p>${(e as Error).message.split('\n')[0]}</p><p>Firerush needs a browser with WebGL 2.0 (recent Chrome, Edge, Firefox or Safari 15+).</p></div>`;
  }
}

void boot();

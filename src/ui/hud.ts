import type { App } from '../main';
import { ARMOUR, BUILDINGS, BUILD_MENU, CAMPAIGN, HERO, FURNACE_LEVELS, MAX_LEVEL, RAID, RESOURCE_KEYS, STOCKPILE_BOOST, SURVIVOR, WEAPONS, WEAPON_IDS, WEAPON_LINES, type BuildingType, type ResourceKey, type WeaponDef, type WeaponId } from '../game/config';
import { RULES } from '../game/defences';
import { RELIC_POOL } from '../game/game';
import { maxHp } from '../game/world';
import { spriteImage } from '../render/atlas';
import { CARD_PARTS, COST_ICON, RES_ICON, composeImage, ic, installSkin, ui } from './kit';
import { ReminderDeck } from './reminders';
import { CHAPTERS, Story } from './story';
import { CONTROLS } from './controls';
import { COLD_FRONTS, upcomingFronts } from '../game/weather';
import { QUALITY_LEVELS } from '../perf/quality';
import type { BenchResult } from '../perf/benchmark';
import type { VerifyRow } from '../perf/verify';

type Sheet = 'build' | 'people' | 'tasks' | 'bag' | 'trade' | null;

const fmt = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(1)}K` : `${Math.floor(n)}`);
const temp = (t: number): string => `${t >= 0 ? '+' : ''}${t.toFixed(0)}°C`;
const costText = (c: Partial<Record<ResourceKey, number>>): string =>
  (Object.entries(c) as [ResourceKey, number][]).map(([k, v]) => `<span>${ic(COST_ICON[k])}${v}</span>`).join('') || 'free';
const RES_NAME: Record<ResourceKey, string> = { food: 'Food', wood: 'Wood', coal: 'Coal', iron: 'Iron', cash: 'Coins' };
/** mm:ss for a countdown in real seconds. */
const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** What a floating "+1 wood" shows as its icon. */
/** Notices about the mutants get the paw icon. */
const BEAST = /wolf|wolves|bear|boar|fox|twinjaw|raven|musk ox|mammoth|brute|fume|worm|mutant|pack|attack|straggler|Den Mother|Old White|Matriarch|Drummer|Plume/i;
const FLOAT_ICON: Record<string, string> = { chop: 'icon_wood', mine: 'icon_coal', hunt: 'icon_meat_stack', deposit: 'icon_wood', gear: 'icon_upgrade', eat: 'icon_heart' };
/** What a weapon does, as short facts for its row in the Character panel: a <span> per fact, the numbers in bold (the row wraps between facts, never inside one). */
const weaponBrief = (d: WeaponDef): string => (d.line === 'axe'
  ? [`<b>+${d.damage}</b> damage a blow`, `<b>${Math.round((1 - d.chop) * 100)}%</b> quicker chopping`, ...(d.swing < 1 ? [`<b>${Math.round((1 - d.swing) * 100)}%</b> quicker blows`] : [])]
  : [`<b>${d.bolt}</b> damage a bolt`, `every <b>${d.every}</b> s`, `reach <b>${d.range}</b> tiles`]
).map((f) => `<span>${f}</span>`).join('');
/** One stat line of the Character panel's hero card: a small icon (a name from ui/, or an <img> already built) and the text. */
const stat = (icon: string, body: string, cls = ''): string => `<div class="stat ${cls}">${icon.startsWith('<') ? icon : ic(icon)}<span class="v">${body}</span></div>`;
/**
 * An asset URL made absolute, for a url() carried in a CSS custom property (the level badge's --lv). Safari resolves a
 * relative url() in a custom property against the stylesheet that uses it, which in the built game is assets/index-*.css,
 * so ./assets/ui/... became assets/assets/ui/... and the badge never showed on iPhone (2026-12-01); Chrome resolves it
 * against the page, so it showed there.
 */
const absUrl = (u: string): string => new URL(u, document.baseURI).href;
/** How many level badges there are (public/assets/ui/lv_badge_1..N.png, tools/pack_extras.py LEVEL_BADGES). */
const LEVEL_BADGES = 10;
/** The player's name, asked at the start of each game (Hud.askName): kept for next time under this key, this long at most. */
const NAME_KEY = 'firerush.name';
const NAME_MAX = 14;
/** A typed name made safe to show: no markup characters, single spaces, trimmed, at most NAME_MAX long. */
const cleanName = (s: string): string => s.replace(/[<>&"`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
const TOAST_ICON: Record<string, string> = { good: 'icon_check', warn: 'icon_cold', bad: 'icon_close', info: 'icon_star' };
/** The Build button's picture: the modelled builder's hammer (tools/pack_assets.py, build_hammer_icon). */
const BUILD_GLYPH = ic('icon_build_hammer', 'glyph');
/** Character: the dock's gold button, a rucksack (tools/pack_extras.py, backpack_icon). */
const BAG_GLYPH = ic('icon_dock_bag', 'glyph');
/** The red number badges (on the dock's Character button and its Base tab): off for now, as the user asked on 2026-11-27. */
const NUMBER_BADGES = false;

/** The pause button's two faces (the asset pack has no pause or play icon): bars while running, a triangle while paused. */
const PAUSE_GLYPH = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" fill="#fff"/><rect x="14" y="4" width="5" height="16" rx="1.5" fill="#fff"/></svg>`;
const PLAY_GLYPH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4A1 1 0 0 0 7 4.6z" fill="#fff"/></svg>`;

function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** DOM heads-up display. All buttons use event delegation via data-a attributes. */
/** Characters with a sharp portrait in public/assets/ui (tools/pack_hero.py portraits). */
const PORTRAITS = new Set(['hero', 'survivor', 'lumberjack', 'hunter', 'villager']);

export class Hud {
  private root: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  sheet: Sheet = null;
  /** The pause button paused the game and opened the settings: closing them lets the game go on. */
  private menuPaused = false;
  private sheetSig = '';
  /** What the level row last showed, so it is only rebuilt when it changes (and its bar can glide). */
  private lvlSig = '';
  /** The next level's badge, fetched ahead (and held) so it is there the moment you level up. */
  private lvNext = 0;
  private lvAhead: HTMLImageElement | null = null;
  /** Stores (and beds) that have had enough at some point in this game; see runningLow. */
  private stocked = new Set<string>();
  private stockedGame: object | null = null;
  /** Wood the player has set on the trader's slider. */
  private tradeAmount = 0;
  private inspectSig = '';
  private lastPointer = 0;
  private lastSeq = 0;
  private lastText = 0;
  /** Reminders: the deck that paces them, a clock that only runs while the game does, and what is on show. */
  private deck = new ReminderDeck();
  private deckGame: unknown = null;
  private nudgeClock = 0;
  private lastFrame = 0;
  private nudgeKey = '';
  /** The player card's last markup (meCard): rebuilt only when it changes. */
  private meSig = '';
  /** What the fire's row last showed (heroCard). */
  private heroSig = '';
  /** Phones: the level chip written beside the gauges (where the fire is on a computer). */
  private touchLvlSig = '';
  /**
   * One pop-up at a time (the user asked, 2026-11-27): an alert chip in the top row, a reminder or a
   * notice. What is up now: an urgent reminder (it outranks everything), a danger chip (an attack, a
   * predator, a blizzard: they outrank notices and reminders), or any alert chip at all.
   */
  private urgentUp = false;
  private dangerUp = false;
  private chipUp = false;
  /** The pop-ups on the left (reminder nudges and game-log toasts). Off: the log still goes to the Journal. */
  showReminders = false;
  /** The starter story: which step the card shows, and the "done" flourish between two steps. */
  private story = new Story();
  private storyGame: unknown = null;
  private storyKey = '';
  private storyFlashUntil = 0;
  /** Today's plan goals: whether each was done when last looked at, and which have already chimed (some, like "60 wood in store", can flicker). */
  private goalState = new Map<string, boolean>();
  private goalChimed = new Set<string>();
  private goalGame: unknown = null;
  private storyGist = '';
  private storyOpenUntil = 0;
  private storyPinned = false;
  private journalTab: 'story' | 'plan' | 'log' = 'story';
  /** The Character panel: the tab that is open, and the weapon picked in the shop (to read about before buying). */
  // It opens on the Inventory every time (the user asked, 2026-11-29), except from the beds chip, which opens the Crew.
  private charTab: 'gear' | 'inv' | 'crew' = 'inv';
  private gearSel: WeaponId | null = null;
  private lastPanel = 0;
  private cardImgs: Partial<Record<BuildingType, string>> = {};
  private portraits: Record<string, string> = {};
  /** Phones and tablets: the touch layout (two touch zones in place of a joystick and a work button, compact panels in touch.css). */
  private touch = false;
  /** Let go of whatever a touch zone is holding (a steer, the work), for when the zones are hidden mid-touch. */
  private releaseTouch = (): void => {};
  showPerf = false;
  verifyRows: VerifyRow[] | null = null;
  benchResult: BenchResult | null = null;

  constructor(private app: App) {
    this.root = document.getElementById('hud')!;
    this.root.innerHTML = '';
    installSkin();
    this.touch = app.caps.isMobile || matchMedia('(pointer: coarse)').matches;
    CONTROLS.touch = this.touch;
    this.root.classList.toggle('touch', this.touch);
    this.buildSkeleton();
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('pointerdown', () => { this.lastPointer = performance.now(); });
  }

  private buildSkeleton(): void {
    const r = this.root;
    // Three bands that never overlap: top (who / weather / stock), middle (messages, panels,
    // touch controls), bottom (placement buttons and navigation). See the layout in style.css.
    // Under them all, the two invisible touch zones (see setupTouchZones and touch.css).
    r.append(h(`<div class="tz tz-move hidden" id="tzMove"></div>`));
    r.append(h(`<div class="tz tz-act hidden" id="tzAct"></div>`));
    r.append(h(`<div class="hud-top">
      <div class="tl"><div class="cluster surface"><div class="me" id="me" data-a="people"></div><span class="cl-sep"></span><div class="cl-body" id="heroCard"></div><div class="cl-lvl hidden" id="lvlRow"></div></div><div class="tl-stack"><div class="reminder surface hidden" id="reminder"></div><div class="toasts" id="toasts"></div></div></div>
      ${this.touch ? `<button class="sq pausebtn surface" data-a="pause" id="b-pause" data-label="Pause and settings" aria-label="Pause and settings" aria-pressed="false">${PAUSE_GLYPH}</button>` : ''}
      <div class="status" id="status"></div>
      ${this.touch ? '<div class="t-fire" id="tFire"></div>' : ''}
      <div class="resbar surface">
        ${RESOURCE_KEYS.map((k) => `<div class="res" id="p-${k}" title="${RES_NAME[k]}"><span class="ic">${ic(RES_ICON[k])}</span><b class="v">0</b></div>`).join('')}
        <div class="res pop" id="p-pop" data-a="crew" title="Villagers / beds"><span class="ic">${ic('icon_bed')}</span><b class="v">0</b></div>
      </div>
    </div>`));
    r.append(h(`<div class="hud-mid">
      <div class="m-msgs"><div class="bench-badge surface hidden" id="benchBadge" data-a="benchStop"></div><div class="story hidden" id="story" data-a="story" role="status"></div></div>
      <div class="sheet surface hidden" id="sheet"></div>
      <button class="close sheet-x hidden" id="sheetX" data-a="close" aria-label="Close">${ic('icon_close')}</button>
      <div class="inspect surface hidden" id="inspect"></div>
      <div class="perf surface hidden" id="perf"><div id="perfText"></div><canvas id="spark" width="400" height="72"></canvas></div>
    </div>`));
    // Bottom centre: the dock, two round buttons: Character (the gold rucksack) and Build (the blue hammer).
    // The settings are the pause menu: Esc on a computer, the pause button at the top on a touch screen.
    r.append(h(`<div class="hud-bot">
      <div class="confirm hidden" id="confirm"><button class="primary" data-a="confirmPlace">${ic('icon_check')}Place</button><button data-a="rotate" id="rotBtn">R Rotate</button><button class="danger" data-a="cancelBuild">${ic('icon_close')}</button></div>
      <div class="dock surface">
        <button class="roundbtn bagbtn" data-a="sheet" data-v="people" id="b-people" aria-label="Character" title="Character (P)">${BAG_GLYPH}<span class="badge hidden" id="peopleDot"></span></button>
        <button class="roundbtn buildbtn" data-a="sheet" data-v="build" id="b-build" aria-label="Build" title="Build (B)">${BUILD_GLYPH}</button>
      </div>
    </div>`));
    // World-anchored overlays and the modal float above the bands.
    r.append(h(`<div class="prompt hidden" id="prompt"></div>`));
    r.append(h(`<div class="floaters" id="floaters"></div>`));
    r.append(h(`<div class="modal hidden" id="modal"><div class="box surface" id="modalBox"></div></div>`));
    for (const id of ['status', 'sheet', 'inspect', 'confirm', 'perf', 'perfText', 'toasts', 'modal', 'modalBox', 'benchBadge', 'peopleDot', 'b-pause', 'heroCard', 'tFire', 'lvlRow', 'me', 'reminder', 'story', 'prompt', 'floaters', 'tzMove', 'tzAct', 'rotBtn', 'sheetX']) this.els[id] = r.querySelector(`#${id}`)!;
    this.setupTouchZones();
    for (const k of [...RESOURCE_KEYS, 'pop']) this.els[k] = r.querySelector(`#p-${k}`)!;
  }

  /**
   * Touch: no joystick and no work button, but two invisible zones over the lower screen (touch.css).
   *  - The lower left steers. The stick is centred wherever the thumb lands, so a drag in any direction
   *    walks that way and a drag far out runs. A short tap there is a tap on the map.
   *  - The right half works and fights, as E does: a press starts the work (it carries on by itself,
   *    and a press with nothing in reach swings at the air), and lifting the finger lets go.
   * The panels, the dock and the other controls sit above the zones and take their own touches.
   */
  private setupTouchZones(): void {
    const move = this.els.tzMove;
    const act = this.els.tzAct;
    const SLOP = 10; // px a thumb may wander before a tap becomes a drag
    const RUN = 70; // px out from where the thumb landed: further than this runs
    let mid = -1;
    let ox = 0;
    let oy = 0;
    let t0 = 0;
    let dragged = false;
    let aid = -1;
    // Keep the finger's events coming here even if it slides off the zone. A finger already lifted by the
    // time this runs (a slow frame) cannot be captured, and that must not stop the touch from counting.
    const capture = (el: HTMLElement, e: PointerEvent) => { try { el.setPointerCapture(e.pointerId); } catch { /* already lifted */ } };
    move.addEventListener('pointerdown', (e) => {
      if (mid >= 0) return;
      e.preventDefault();
      mid = e.pointerId; ox = e.clientX; oy = e.clientY; t0 = performance.now(); dragged = false;
      capture(move, e);
    });
    move.addEventListener('pointermove', (e) => {
      if (e.pointerId !== mid) return;
      const dx = e.clientX - ox;
      const dy = e.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > SLOP) dragged = true;
      if (!dragged) return;
      // Well past the run distance the centre follows the thumb, so turning back answers at once.
      const far = RUN * 1.4;
      if (d > far) { ox = e.clientX - (dx / d) * far; oy = e.clientY - (dy / d) * far; }
      const m = d < SLOP ? 0 : d > RUN ? 1 : 0.8;
      this.app.joy = m ? [(dx / d) * m, (dy / d) * m] : [0, 0];
    });
    const endMove = (e: PointerEvent) => {
      if (e.pointerId !== mid) return;
      mid = -1;
      this.app.joy = [0, 0];
      // Lifted before a long-press would be (half a second) without wandering: a tap. A thumb resting there and lifted is not.
      if (e.type === 'pointerup' && !dragged && performance.now() - t0 < 500) this.app.tapAt(e.clientX, e.clientY);
    };
    move.addEventListener('pointerup', endMove);
    move.addEventListener('pointercancel', endMove);
    act.addEventListener('pointerdown', (e) => {
      if (aid >= 0) return;
      e.preventDefault();
      aid = e.pointerId;
      capture(act, e);
      this.app.setAct(true);
    });
    const endAct = (e: PointerEvent) => {
      if (e.pointerId !== aid) return;
      aid = -1;
      this.app.setAct(false);
    };
    act.addEventListener('pointerup', endAct);
    act.addEventListener('pointercancel', endAct);
    this.releaseTouch = () => {
      if (mid >= 0) { mid = -1; this.app.joy = [0, 0]; }
      if (aid >= 0) { aid = -1; this.app.setAct(false); }
    };
  }

  private cardImage(type: BuildingType): string {
    return (this.cardImgs[type] ??= composeImage(this.app.atlas, CARD_PARTS[type], 192, 152));
  }

  /**
   * A character's still, as an image URL: the sharp portrait drawn for the panels (public/assets/ui/portrait_<kind>.png,
   * tools/pack_hero.py portraits; the user, 2026-11-29: "improve the quality of the avatar"), else the atlas frame.
   */
  private portrait(name: string): string {
    const kind = name.replace(/^char_/, '');
    return (this.portraits[name] ??= PORTRAITS.has(kind) ? ui(`portrait_${kind}`) : spriteImage(this.app.atlas, name, 96, 96, 2));
  }

  // ---- events ---------------------------------------------------------------------------------

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
    if (!el) return;
    const a = el.dataset.a!;
    const v = el.dataset.v ?? '';
    const app = this.app;
    const g = app.game;
    switch (a) {
      case 'sheet': this.toggleSheet(v as Sheet); break;
      case 'close': this.toggleSheet(null); app.select(0); break;
      case 'overlay': app.overlay = !app.overlay; break;
      case 'heatmap': app.overlay = v === '1'; break; // the Lab's Off / On setting
      // Let go of focus so the Space key pauses once, not once here and again as a "click" on the button.
      case 'pause': this.pauseMenu(); el.blur(); break;
      case 'benchStop': if (app.bench) app.restart(); break;
      case 'build': app.setBuildType(v as BuildingType); this.toggleSheet(null); break;
      case 'cancelBuild': app.setBuildType(null); break;
      case 'rotate': app.rotateBuild(); break;
      case 'confirmPlace': app.confirmPlacement(); break;
      case 'furnace': {
        const f = g.world.furnace();
        if (f) { app.select(f.id); this.toggleSheet(null); }
        else { this.toggleSheet('build'); app.setBuildType('furnace'); }
        break;
      }
      case 'control': if (!g.campaign) { app.issue({ t: 'control', id: Number(v) }); app.follow = true; } break; // no switching in the campaign for now
      case 'tasks': this.toggleSheet('tasks'); break;
      case 'jtab': this.journalTab = v as 'story' | 'plan' | 'log'; break;
      case 'story': this.storyTap(); break;
      case 'nameGo': this.takeName(); break;
      case 'people': this.toggleSheet('people'); break;
      // The Character panel: its two tabs (the beds chip opens straight on the crew), and the weapon shop.
      case 'crew': if (this.sheet !== 'people') this.toggleSheet('people'); this.charTab = 'crew'; this.story.note('people'); break;
      case 'ctab': this.charTab = v as 'gear' | 'inv' | 'crew'; if (this.charTab === 'crew') this.story.note('people'); break;
      case 'eat': app.issue({ t: 'eat' }); break;
      case 'collect': app.issue({ t: 'collect' }); break;
      case 'gearPick': this.gearSel = v as WeaponId; break;
      case 'gearBuy': app.issue({ t: 'weapon', id: v as WeaponId }); break;
      case 'armour': app.issue({ t: 'armour' }); break;
      case 'level': app.issue({ t: 'furnace', level: g.furnaceLevel + Number(v) }); break;
      case 'assign': app.issue({ t: 'assign', id: Number(el.dataset.id), delta: Number(v) }); break;
      case 'toggle': app.issue({ t: 'toggle', id: Number(v) }); break;
      case 'demolish': app.issue({ t: 'demolish', id: Number(v) }); app.select(0); break;
      case 'upgrade': app.issue({ t: 'upgrade', id: Number(v) }); break;
      case 'repair': app.issue({ t: 'repair', id: Number(v) }); break;
      case 'trade': this.openTrade(); break;
      case 'tradeStep': this.tradeAmount = Math.max(0, Math.min(Math.floor(g.resources.wood), this.tradeAmount + Number(v))); break;
      case 'sell': app.issue({ t: 'sell', wood: this.tradeAmount }); this.tradeAmount = 0; break;
      case 'deselect': app.select(0); break;
      case 'solver': app.heat.setKind(v as 'cpu' | 'gpu'); break;
      case 'readback': app.heat.setReadback(v as 'sync' | 'async'); break;
      case 'scheme': app.heat.setScheme(v as 'explicit' | 'implicit'); break;
      case 'quality': app.setQuality(Number(v)); break;
      case 'perf': this.showPerf = !this.showPerf; break;
      case 'reminders': this.showReminders = !this.showReminders; if (!this.showReminders) this.els.toasts.replaceChildren(); break;
      case 'verify': this.verifyRows = app.verify(); this.sheetSig = ''; break;
      case 'bench': app.startBenchmark(v === 'siege' ? { scene: 'siege' } : undefined); this.toggleSheet(null); break;
      case 'benchCsv': app.exportBench('csv'); break;
      case 'benchJson': app.exportBench('json'); break;
      case 'replay': app.exportReplay(); break;
      case 'restart': this.hideModal(); app.restart(); break;
      case 'continue': this.hideModal(); app.keepPlaying(); break;
      case 'relic': app.issue({ t: 'relic', id: v! }); this.hideModal(); break;
      case 'closeModal': this.hideModal(); app.speed = app.speed || 1; break;
      case 'focus': app.focusTile(Number(el.dataset.x), Number(el.dataset.y)); break;
    }
    this.sheetSig = '';
    this.inspectSig = '';
    this.update(true);
  }

  /** The trader's sheet: opened by tapping him, his stall, or the "Trader" chip. */
  openTrade(): void {
    if (this.sheet === 'trade') return;
    this.tradeAmount = 0;
    this.toggleSheet('trade');
    this.update(true);
  }

  toggleSheet(s: Sheet): void {
    const was = this.sheet;
    this.sheet = this.sheet === s ? null : s;
    // Leaving the settings the pause button opened lets the game go on.
    if (was === 'bag' && this.sheet !== 'bag' && this.menuPaused) {
      this.menuPaused = false;
      if (this.app.speed === 0) this.app.togglePause();
    }
    // The backpack (and P) open the Character panel on its Inventory, whatever tab it was left on.
    if (this.sheet === 'people' && was !== 'people') this.charTab = 'inv';
    // The story has steps that are simply "open this panel".
    if (this.sheet === 'tasks') this.story.note('journal');
    if (this.sheet === 'people' && (this.charTab === 'crew' || !this.app.game.campaign)) this.story.note('people');
    if (this.sheet) this.app.select(0);
    if (this.sheet !== 'build' && s !== null && this.app.buildType) this.app.setBuildType(null);
    this.sheetSig = '';
  }

  // ---- per-frame update ----------------------------------------------------------------------

  /** The settings are open as the pause menu (Esc pressed with nothing else open). */
  get pauseMenuOpen(): boolean {
    return this.sheet === 'bag' && this.menuPaused;
  }

  /**
   * Esc (and L, and the pause button on touch screens, which have no Esc): pause the game and open
   * the settings. Pressed again, or with the settings closed (the cross), the game goes on.
   * Paused with Space, it resumes. On a computer there is no pause button (the user asked, 2026-11-27).
   */
  pauseMenu(): void {
    const app = this.app;
    if (this.naming) return; // the name prompt is up: the game waits for it, not for the menu
    if (this.sheet === 'bag' && this.menuPaused) { this.toggleSheet(null); return; }
    if (app.speed === 0) { app.togglePause(); return; }
    app.togglePause();
    if (this.sheet !== 'bag') this.toggleSheet('bag');
    this.menuPaused = true;
  }

  /**
   * Whether a store's icon in the top bar pulses red: it is `short` now, and it has had enough
   * before in this game. So at the start, with no meat, wood or bed yet, nothing glows (the user
   * asked, 2026-11-27); running out later still does.
   */
  private runningLow(key: string, short: boolean): boolean {
    const g = this.app.game;
    if (this.stockedGame !== g) { this.stockedGame = g; this.stocked.clear(); }
    if (!short) this.stocked.add(key);
    return short && this.stocked.has(key);
  }

  /** Keep the pause button in step with the game: a play triangle while paused (same dark face, no amber); hidden during the benchmark, which ignores pausing. */
  private pauseButton(): void {
    const btn = this.els['b-pause'];
    if (!btn) return;
    const paused = this.app.speed === 0;
    const sig = this.app.bench ? 'bench' : paused ? 'paused' : 'running';
    if (btn.dataset.sig === sig) return;
    btn.dataset.sig = sig;
    btn.classList.toggle('hidden', sig === 'bench');
    btn.classList.toggle('on', paused);
    btn.setAttribute('aria-pressed', String(paused));
    const label = paused ? 'Resume' : 'Pause and settings';
    btn.dataset.label = paused ? 'Resume (Space)' : label;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = paused ? PLAY_GLYPH : PAUSE_GLYPH;
  }

  update(force = false): void {
    const now = performance.now();
    const app = this.app;
    const g = app.game;
    this.pauseButton();
    this.toasts();
    this.heroPrompt();
    this.updateFloaters();
    this.stockTags();
    this.avoidPanels();
    // The reminder clock stands still while the game is paused or a dialog is open.
    const frameDt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (app.speed > 0 && !app.bench && this.els.modal.classList.contains('hidden')) this.nudgeClock += frameDt;
    if (!force && now - this.lastText < 200) return;
    this.heroCard();
    this.storyCard();
    this.goalChime();
    this.reminder();
    this.lastText = now;

    for (const k of RESOURCE_KEYS) {
      const el = this.els[k];
      // Wood and food show how much the camp can hold; a full store turns amber.
      const cap = g.capacity(k);
      const v = el.querySelector('.v')!;
      const text = isFinite(cap) ? `${fmt(g.resources[k])}<i class="cap">/${cap}</i>` : k === 'cash' ? `$${fmt(g.resources[k])}` : fmt(g.resources[k]);
      if (v.innerHTML !== text) v.innerHTML = text;
      el.classList.toggle('full', isFinite(cap) && g.resources[k] >= cap - 0.5);
      el.title = isFinite(cap) ? `${RES_NAME[k]}: ${fmt(g.resources[k])} of ${cap} the camp can store` : RES_NAME[k];
      // The campaign runs on wood, food and dollars; coal and iron only appear once you have found some.
      el.classList.toggle('hidden', g.campaign && (k === 'coal' || k === 'iron') && g.resources[k] < 1 && g.produced[k] < 1);
      const burnsCoal = [...g.world.buildings.values()].some((b) => b.built && ((b.type === 'furnace' && !g.campaign) || b.type === 'heater'));
      const short = (k === 'coal' && burnsCoal && g.resources.coal < 30) || (k === 'food' && g.resources.food < g.alive.length)
        || (k === 'wood' && g.resources.wood < (g.campaign && g.furnaceLevel > 0 ? 10 : 3));
      el.classList.toggle('low', this.runningLow(k, short));
    }
    const alive = g.alive.length;
    // With no beds yet, "1 / 0" reads like a broken fraction; just say 0 (the tooltip carries the rest).
    this.els.pop.querySelector('.v')!.textContent = g.housing > 0 ? `${alive} / ${g.housing}` : '0';
    this.els.pop.title = `${alive} ${alive === 1 ? 'villager' : 'villagers'}, ${g.housing} ${g.housing === 1 ? 'bed' : 'beds'}`;
    this.els.pop.classList.toggle('low', this.runningLow('pop', alive > g.housing));

    // Only conditions that need attention get a pill; time, weather and the furnace live in the cluster.
    const w = g.weather;
    const next = upcomingFronts(g.time).find((f) => f.start > g.time);
    let status = '';
    // Alert chips, most pressing first; only one is shown (see urgentUp).
    const alerts: { rank: number; danger: boolean; html: string }[] = [];
    if (w.front && w.storm > 0.2) alerts.push({ rank: 2, danger: true, html: `<span class="chip surface danger">${ic('icon_cold')}<span>Blizzard: ${w.front.name}</span></span>` });
    else if (next && next.start - g.time < 1.5) alerts.push({ rank: 4, danger: false, html: `<span class="chip surface">${ic('icon_cold')}<span>Cold front in ${Math.max(1, Math.round((next.start - g.time) * 24))} h</span></span>` });
    // Your level: every kill fills the bar, and a new level brings more animals. On a computer it is
    // the bottom row of the top-left card, its bar running the card's width; on touch, the bottom of the top panel.
    const lvlRow = this.els.lvlRow;
    lvlRow.classList.toggle('hidden', !g.campaign || this.touch);
    if (g.campaign) {
      const [have, need] = g.levelProgress;
      // The level's badge, its own art and colour for every level (public/assets/ui/lv_badge_N.png, drawn by
      // tools/pack_extras.py level_badge; past the last, the last stays), with the number over it; then the bar.
      const tier = Math.min(g.level, LEVEL_BADGES);
      const emb = `<span class="lv-emb t${tier}" style="--lv:url(${absUrl(ui(`lv_badge_${tier}`))})"><small>Lv</small>${g.level}</span>`;
      if (tier < LEVEL_BADGES && this.lvNext !== tier + 1) { this.lvNext = tier + 1; this.lvAhead = new Image(); this.lvAhead.src = ui(`lv_badge_${tier + 1}`); }
      const lvl = this.touch
        ? `${emb}<i class="lvbar"><u style="width:${Math.round((have / need) * 100)}%"></u></i><span class="dim">${have}/${need}</span>`
        : `${emb}<i class="lvbar" style="--n:${need}"><u style="width:${Math.round((have / need) * 100)}%"></u></i><span class="dim">${have}/${need} kills</span>`;
      const tip = 'Kills count towards your next level. A new level heals you, sharpens your axe and thickens your skin.';
      // Phones: the level sits beside the gauges, where the fire was (the user, 2026-11-30: "switch the fire and the level
      // places"); the fire has its own slot on the stock's line (#tFire, written by heroCard). Rebuilt only when it changed.
      if (this.touch) {
        const chip = `<span class="chip surface lvl" title="${tip}">${lvl}</span>`;
        if (chip !== this.touchLvlSig) { this.touchLvlSig = chip; this.els.heroCard.innerHTML = chip; }
      }
      else if (this.lvlSig !== lvl) { this.lvlSig = lvl; lvlRow.innerHTML = lvl; lvlRow.title = `${have} of ${need} kills to level ${g.level + 1}. ${tip}`; }
      // No attack chips (the user asked, 2026-11-27/28): neither the countdown to the next wave ("A pack
      // of 5 in 1:55", which the Journal still has) nor "Under attack: 3 mutants left" during one. No "Trader at the
      // stall until 17:00" chip either (the user, 2026-11-30: "remove this"): you find him at his stall.
    }
    if (this.touch && !g.campaign && this.touchLvlSig) { this.touchLvlSig = ''; this.els.heroCard.innerHTML = ''; } // no level outside the campaign
    const prowl = g.animals.filter((a) => a.kind !== 'hare' && !a.raid).length;
    if (prowl && !g.raid.active) alerts.push({ rank: 1, danger: true, html: `<span class="chip surface danger">${ic('icon_paw')}<span>${prowl === 1 ? 'A predator is' : `${prowl} predators are`} prowling. Stay by the fire</span></span>` });
    if (app.heat.fallback) alerts.push({ rank: 5, danger: false, html: `<span class="chip surface">CPU fallback (no float RT)</span>` });
    // The one pop-up: an urgent reminder outranks every chip; a danger chip outranks a notice or a
    // reminder (and sends the reminder away); any other chip waits for a notice or reminder to go.
    alerts.sort((a, b) => a.rank - b.rank);
    const reminderUp = !this.els.reminder.classList.contains('hidden');
    const top = this.urgentUp ? undefined
      : alerts[0]?.danger ? alerts[0]
        : reminderUp || this.els.toasts.childElementCount > 0 ? undefined : alerts[0];
    if (top?.danger && reminderUp) { this.els.reminder.classList.add('hidden'); this.nudgeKey = ''; }
    if (top?.danger) this.els.toasts.replaceChildren();
    this.dangerUp = !!top?.danger;
    this.chipUp = !!top;
    if (top) status += top.html;
    this.els.status.innerHTML = status;

    // Number badges, only when something needs doing.
    const idle = g.alive.filter((s) => !s.jobId && !s.sick && s.id !== g.controlledId).length;
    let open = 0;
    for (const b of g.world.buildings.values()) if (b.built) open += (BUILDINGS[b.type].workers ?? 0) - b.workers.length;
    const peopleTodo = Math.max(0, alive - g.housing) + Math.min(idle, open);
    const badge = (el: HTMLElement, n: number) => { el.classList.toggle('hidden', n <= 0); el.textContent = n > 9 ? '9+' : String(n); };
    badge(this.els.peopleDot, NUMBER_BADGES ? peopleTodo : 0);
    this.els.confirm.classList.toggle('hidden', !(app.buildType && app.touchGhost));
    this.root.classList.toggle('panel-open', !!this.sheet || !!app.selected);
    // While the mutants attack, the biohazard badge on the top-left card lights red (inc/vitals.css).
    this.root.classList.toggle('raid', g.raid.active);
    // The rotate button for whatever turns while placing: the gate pair, and the buildings with BuildingDef.turns (orient.ts).
    this.els.rotBtn.classList.toggle('hidden', !(app.buildType && (BUILDINGS[app.buildType].rotated || BUILDINGS[app.buildType].turns)));

    // Benchmark badge.
    const bb = this.els.benchBadge;
    if (app.bench) { bb.classList.remove('hidden'); bb.textContent = `BENCHMARK ${app.bench.frame}/${app.bench.config.frames} — tap here or press Esc to stop`; }
    else bb.classList.add('hidden');

    this.perf();
    this.placeSheetX();
    if (force || now - this.lastPanel > 500) {
      this.lastPanel = now;
      if (now - this.lastPointer > 350 || force) {
        this.renderSheet();
        this.renderInspect();
      }
    }
    // A new game asks for the player's name first, and stays paused while the prompt is open (Space would resume it).
    if (this.namedGame !== g) this.askName();
    if (this.naming && app.speed) app.speed = 0;
    if (g.status !== 'playing' && this.els.modal.classList.contains('hidden') && !app.bench && !app.endShown) {
      app.endShown = true;
      this.endModal();
    }
    // (Not in a benchmark: the siege takes its relics itself.)
    if (!app.bench && g.relicOffer && g.relicOffer !== this.relicShown && this.els.modal.classList.contains('hidden')) this.relicModal();
  }

  private floaters: { el: HTMLElement; x: number; y: number; t0: number }[] = [];

  /** "+1 wood" text that pops out of the tree and drifts up. */
  floater(x: number, y: number, text: string, kind: string): void {
    // What it is decides the icon before the kind of cue does: meat dropped at the Meat Stack ("+1 meat") is a
    // 'deposit' like logs at the woodpile, and showed the log icon until the user caught it (2026-11-29). Every meat
    // icon is the stock bar's and the inventory's (the user, 2026-11-30: "all the icons are the same"): the meat stack,
    // or the same stack cooked for cooked meat (checked first); no drumstick.
    const icon = text.includes('iron') ? ic('icon_iron') : text.includes('$') || text.includes('cash') ? ic('icon_cash')
      : text.includes('cooked') ? ic('icon_meat_stack_cooked') : text.includes('meat') || text.includes('food') ? ic('icon_meat_stack')
        : text.includes('wood') ? ic('icon_wood') : text.includes('coal') ? ic('icon_coal')
          : FLOAT_ICON[kind] ? ic(FLOAT_ICON[kind]) : '';
    // A kill that pays a bounty too ("+1 meat +$12"): each part with its own icon, so the meat shows as meat.
    const both = /^(\+\d+ meat) (\+\$\d+)$/.exec(text);
    const el = h(`<div class="floater ${kind}">${both ? `${ic('icon_meat_stack')}${both[1]} ${ic('icon_cash')}${both[2]}` : `${icon}${text}`}</div>`);
    this.els.floaters.append(el);
    this.floaters.push({ el, x: x + (Math.random() - 0.5) * 0.3, y, t0: performance.now() });
  }

  /**
   * A goal from today's plan has just been met: a short fanfare, once per goal. Goals that are
   * already done when first seen (a new day, a loaded game) stay quiet, and so do goals that
   * finish while the starter story runs, because each of its steps has its own sound.
   */
  private goalChime(): void {
    const app = this.app;
    const g = app.game;
    if (!g.campaign || app.bench || this.story.running) return;
    if (this.goalGame !== g) { this.goalGame = g; this.goalState.clear(); this.goalChimed.clear(); }
    const today = g.plan()[Math.min(g.day, CAMPAIGN.days) - 1];
    let met = false;
    today.goals.forEach((o, i) => {
      const key = `${today.day}-${i}`;
      const was = this.goalState.get(key);
      this.goalState.set(key, o.done);
      if (o.done && was === false && !this.goalChimed.has(key)) { this.goalChimed.add(key); met = true; }
    });
    if (met) app.sfx.goalDone();
  }

  /**
   * The story card under the status chips: the one thing to do next, as a title only (its sentence on
   * why and how is in the Journal; see story.ts). Finishing a step shows a short silent "done" card that fades away by itself before the next one slides
   * in. After the starter story it carries on with today's goal from the plan.
   */
  private storyCard(): void {
    const app = this.app;
    const g = app.game;
    const el = this.els.story;
    if (this.storyGame !== g) { this.story = new Story(); this.storyGame = g; this.storyKey = ''; this.storyFlashUntil = 0; this.storyPinned = false; this.journalTab = 'story'; }
    const now = performance.now();
    const idle = !!app.bench || !this.els.modal.classList.contains('hidden');
    const v = idle ? null : this.story.view(g);
    const fin = this.story.takeCompleted();
    if (fin && !idle) {
      this.storyFlashUntil = now + 1700;
      this.storyKey = '';
      el.className = 'story done open';
      el.innerHTML = `<div class="st-body"><div class="st-kicker">Done</div><div class="st-title"></div></div>`;
      el.querySelector('.st-title')!.textContent = fin.title(g);
      // No sound for a finished step (the user had it removed, 2026-11-30); the card fades itself out (style.css).
      return;
    }
    if (now < this.storyFlashUntil) return;
    // No fighting status on top during an attack (the user, 2026-11-29): neither the tutorial's "Fight the mutated
    // animals!" nor the "Mutated animals are attacking!" card; the banner comes back when the attack is over.
    if (!v || g.raid.active) { el.classList.add('hidden'); this.storyKey = ''; return; }
    // What the text says apart from its running numbers (a countdown must not count as news).
    const gist = v.text.replace(/\d+/g, '');
    if (v.id !== this.storyKey) {
      // A new step: build the card, play it in, and hold it open long enough to read. Just the title: the
      // user had the medal's icon, its circle and then the step count removed (2026-11-28).
      this.storyKey = v.id;
      this.storyGist = gist;
      this.storyPinned = false;
      this.storyOpenUntil = now + 10000;
      el.innerHTML = `<div class="st-body"><div class="st-kicker"></div><div class="st-title"></div><div class="st-bar"><i><u></u></i><em></em></div></div>`;
      el.className = `story ${v.kind}`;
      void el.offsetWidth; // restart the entrance animation
      el.classList.add('enter');
    } else if (gist !== this.storyGist) {
      // Same step, new advice (the trader arrived, night fell): open up again for a moment.
      this.storyGist = gist;
      this.storyOpenUntil = now + 8000;
    }
    el.classList.toggle('urgent', v.urgent);
    el.classList.toggle('bare', !!v.noMedal);
    // On small screens the card is a one-line strip unless it has just changed or was tapped open.
    el.classList.toggle('open', this.storyPinned || now < this.storyOpenUntil);
    el.classList.toggle('pinned', this.storyPinned);
    const set = (sel: string, text: string) => { const e = el.querySelector(sel)!; if (e.textContent !== text) e.textContent = text; };
    set('.st-kicker', v.kicker);
    set('.st-title', v.title);
    // No body text under the title (the user had it removed, 2026-11-28); the Journal still has the full advice.
    // A step that counts something (logs chopped, walls placed) shows it as a bar.
    const bar = el.querySelector('.st-bar') as HTMLElement;
    const counted = v.kind === 'story' && v.progress;
    bar.classList.toggle('hidden', !counted);
    if (counted) {
      (bar.querySelector('u') as HTMLElement).style.width = `${Math.round((v.progress![0] / v.progress![1]) * 100)}%`;
      set('.st-bar em', `${v.progress![0]} / ${v.progress![1]}`);
    }
    // On a wide screen the card sits at the left edge, where a tall sheet can reach it: step aside then.
    const sheet = this.els.sheet;
    let hit = false;
    if (!sheet.classList.contains('hidden')) {
      const a = el.getBoundingClientRect();
      const b = sheet.getBoundingClientRect();
      hit = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }
    el.classList.toggle('tucked', hit);
    // The notices under the player panel hang over the middle band on a wide screen. When a panel on
    // the right pushes the strip leftwards, slide it right until it clears them.
    el.style.left = '';
    const stack = this.root.querySelector('.tl-stack');
    if (stack && stack.children.length && getComputedStyle(stack).position === 'absolute') {
      const items = [...stack.querySelectorAll<HTMLElement>('.reminder:not(.hidden), .toast')];
      const right = Math.max(0, ...items.map((e) => e.getBoundingClientRect().right));
      const a = el.getBoundingClientRect();
      const below = Math.max(0, ...items.map((e) => e.getBoundingClientRect().bottom));
      if (right > 0 && a.left < right + 8 && a.top < below) el.style.left = `${Math.ceil(right + 8 - a.left)}px`;
    }
  }

  /** Tapping the story strip folds it open and shut. */
  private storyTap(): void {
    if (this.els.story.classList.contains('done')) return;
    const open = this.storyPinned || performance.now() < this.storyOpenUntil;
    this.storyPinned = !open;
    this.storyOpenUntil = 0;
  }

  /**
   * The reminder under the health panel (top left), sliding in from the left: one nudge at a time, chosen and paced by the deck
   * (see reminders.ts). Hidden while placing a building or with a sheet open, so it never
   * talks over what you are doing.
   */
  private reminder(): void {
    const app = this.app;
    const el = this.els.reminder;
    if (this.deckGame !== app.game) { this.deck = new ReminderDeck(); this.deckGame = app.game; }
    const quiet = !this.showReminders || !!app.bench || !!app.buildType || !!this.sheet;
    // What the story card is already saying is not repeated as a reminder.
    const next = quiet ? null : this.deck.next(app.game, this.nudgeClock, app.game.campaign ? (id) => this.story.mutes(id) : undefined);
    // One pop-up at a time: a reminder waits while a chip or a notice is up, unless it is urgent.
    const busy = this.chipUp || this.els.toasts.childElementCount > 0;
    const n = next && (next.urgent || !busy) ? next : null;
    this.urgentUp = !!n?.urgent;
    if (this.urgentUp) this.els.toasts.replaceChildren();
    const key = n ? `${n.id}|${n.text}` : '';
    if (key === this.nudgeKey) return;
    this.nudgeKey = key;
    if (!n) { el.classList.add('hidden'); return; }
    el.className = `reminder surface${n.urgent ? ' urgent' : ''}`;
    // Slide in afresh for every new reminder, not just the first.
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    el.innerHTML = `${ic(n.icon)}<span></span>`;
    el.querySelector('span')!.textContent = n.text;
  }

  private tags = new Map<number, HTMLElement>();

  /** A small tag over every stockpile with what is really stored on it (the store shared between piles). */
  private stockTags(): void {
    const app = this.app;
    const g = app.game;
    const seen = new Set<number>();
    const kinds: Partial<Record<BuildingType, ['wood' | 'food' | 'cash', string]>> = { woodpile: ['wood', 'icon_wood'], larder: ['food', 'icon_meat_stack'], tradepost: ['cash', 'icon_cash'] };
    const count: Record<string, number> = {};
    const piles = [...g.world.buildings.values()].filter((b) => b.built && kinds[b.type]).sort((a, b) => a.id - b.id);
    for (const b of piles) count[b.type] = (count[b.type] ?? 0) + 1;
    // The hero on screen, feet to head: a tag he stands over goes faint, so it reads as behind him.
    const you = g.hero && !g.hero.inside ? g.hero : null;
    const [youX, youFeet] = you ? app.camera.tileToScreen(you.x, you.y, 0) : [NaN, NaN];
    const youHead = you ? app.camera.tileToScreen(you.x, you.y, 1.15)[1] : NaN;
    const youHalf = (youFeet - youHead) * 0.4;
    const behindHero = (el: HTMLElement, sx: number, sy: number) => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const x0 = sx - w / 2;
      const y0 = sy - h * 0.2; // as the transform below places it
      el.classList.toggle('behind-hero', x0 < youX + youHalf && x0 + w > youX - youHalf && y0 < youFeet && y0 + h > youHead);
    };
    const index: Record<string, number> = {};
    for (const b of piles) {
      const [res, icon] = kinds[b.type]!;
      const i = (index[b.type] = (index[b.type] ?? -1) + 1);
      const total = Math.max(0, Math.floor(g.resources[res] + 1e-6));
      const each = Math.floor(total / count[b.type]);
      const n = each + (i < total - each * count[b.type] ? 1 : 0);
      // At the pallet's front corner, clear of the goods piled on it.
      const [sx, sy] = app.camera.tileToScreen(b.x + b.w, b.y + b.h, 0);
      if (sx < -60 || sy < -60 || sx > app.camera.viewW + 60 || sy > app.camera.viewH + 60 || app.bench) continue;
      seen.add(b.id);
      let el = this.tags.get(b.id);
      if (!el) {
        el = h(`<div class="stocktag surface">${ic(icon)}<b></b></div>`);
        this.els.floaters.append(el);
        this.tags.set(b.id, el);
      }
      const v = el.querySelector('b')!;
      if (v.textContent !== String(n)) v.textContent = String(n);
      el.classList.toggle('empty', n === 0);
      el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -20%)`;
      behindHero(el, sx, sy);
    }
    // The furnace's rack: cooked pieces waiting to be collected (tap the furnace) and how many it holds.
    const f = g.world.furnace();
    if (f && f.built && g.campaign && g.grill > 0 && !app.bench) {
      const [sx, sy] = app.camera.tileToScreen(f.x + f.w * 0.45, f.y + f.h + 0.75, 0);
      if (sx > -60 && sy > -60 && sx < app.camera.viewW + 60 && sy < app.camera.viewH + 60) {
        seen.add(f.id);
        let el = this.tags.get(f.id);
        if (!el) {
          el = h(`<div class="stocktag surface grilltag" title="Cooked meat: tap the furnace to collect it">${ic('icon_meat_stack_cooked')}<b></b></div>`);
          this.els.floaters.append(el);
          this.tags.set(f.id, el);
        }
        const text = `${g.grill}/${g.grillCap}`;
        const v = el.querySelector('b')!;
        if (v.textContent !== text) v.textContent = text;
        el.classList.toggle('full', g.grill >= g.grillCap);
        el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -20%)`;
        behindHero(el, sx, sy);
      }
    }
    for (const [id, el] of this.tags) if (!seen.has(id)) { el.remove(); this.tags.delete(id); }
  }

  /**
   * World-anchored labels (the work prompt, stockpile tags, "+1 wood" pop-ups) follow the
   * camera, so they can drift under a HUD panel. Any label that would touch a panel is hidden
   * until it moves clear, and a stockpile tag also gives way to the work prompt.
   */
  private avoidPanels(): void {
    const panels = [...this.root.querySelectorAll<HTMLElement>(
      '.hud-top .surface, .hud-top .chip, .dock, .reminder, .story, .confirm, .sheet, .inspect, .toast, .perf, .bench-badge, .modal .box',
    )]
      .filter((e) => !e.closest('.hidden'))
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    const hits = (r: DOMRect, list: DOMRect[], pad = 4) =>
      list.some((p) => r.left < p.right + pad && r.right > p.left - pad && r.top < p.bottom + pad && r.bottom > p.top - pad);
    const prompt = this.els.prompt;
    let promptRect: DOMRect | null = null;
    if (!prompt.classList.contains('hidden')) {
      const r = prompt.getBoundingClientRect();
      const blocked = hits(r, panels);
      prompt.classList.toggle('occluded', blocked);
      if (!blocked) promptRect = r;
    }
    for (const el of this.tags.values()) {
      const r = el.getBoundingClientRect();
      el.classList.toggle('occluded', hits(r, panels) || (!!promptRect && hits(r, [promptRect], 2)));
    }
    for (const f of this.floaters) f.el.classList.toggle('occluded', hits(f.el.getBoundingClientRect(), panels, 0));
  }

  private updateFloaters(): void {
    const now = performance.now();
    const cam = this.app.camera;
    this.floaters = this.floaters.filter((f) => {
      const t = (now - f.t0) / 1100;
      if (t >= 1) { f.el.remove(); return false; }
      const [sx, sy] = cam.tileToScreen(f.x, f.y, 1.7 + t * 1.3);
      f.el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -50%)`;
      f.el.style.opacity = String(t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3);
      return true;
    });
  }

  /** The furnace's fire, top left with the gauges (meCard): how long the fuel in store will keep it burning. */
  private heroCard(): void {
    // Under the level, the fire's bar (the user, 2026-11-28: the earlier design, as long as the level's bar,
    // in yellow): the flame, a bar for how long the fuel in store keeps it burning (full = a whole day), and
    // the hours left. Tapping it selects the furnace, to change the heat ([ and ] too). (The clock and the
    // outside temperature were taken off the card the same day.)
    const g = this.app.game;
    const f = g.world.furnace();
    let html = '';
    if (f && f.built) {
      const fuel = g.campaign ? 'wood' : 'coal';
      const lv = FURNACE_LEVELS[g.furnaceLevel];
      const burn = g.campaign ? lv.wood : lv.coal;
      const hoursLeft = g.furnaceLevel > 0 && burn > 0 ? g.resources[fuel] / burn : 0;
      const lit = g.furnaceLevel > 0 && g.furnaceFuelled && hoursLeft >= 0.5;
      const hours = lit ? hoursLeft : 0;
      const low = lit && hours < 6;
      const text = g.furnaceLevel === 0 ? 'off' : !lit ? 'out' : hours >= 24 ? '24h+' : `${Math.max(1, Math.round(hours))}h`;
      const tip = g.furnaceLevel === 0 ? 'The furnace is not lit. Tap to light it.'
        : !lit ? `The furnace is out of ${fuel}.`
          : `The fire has ${fuel} for about ${Math.round(hours)} more hours at heat ${g.furnaceLevel}. Tap to change the heat ([ and ]).`;
      html = `<div class="cl-row click cl-fire" data-a="furnace" title="${tip}">${ic('icon_heat_green')}<span class="firebar${low ? ' low' : ''}${lit ? '' : ' out'}"><u style="width:${Math.round(Math.min(1, hours / 24) * 100)}%"></u></span><span class="sub">${text}</span></div>`;
    }
    // Rebuilt only when it changed (as meCard does), so its icon and pulse are never caught mid-rebuild.
    // On phones it goes to its own slot on the stock's line, and the level takes its place here (see the level code).
    if (html !== this.heroSig) { this.heroSig = html; (this.touch ? this.els.tFire : this.els.heroCard).innerHTML = html; }
    this.meCard();
  }

  /** The player, top left: gauges for health, cold (it fills as you freeze), food and stamina (the name is on the Character panel). */
  private meCard(): void {
    const g = this.app.game;
    const s = g.hero;
    const el = this.els.me;
    if (!s) {
      el.innerHTML = `<div class="me-name">Settlement</div><div class="me-sub">${g.alive.length} survivors. Press Tab to play as one</div>`;
      this.meSig = '';
      return;
    }
    // Cold: the ring fills as you freeze (empty = warm), and turns red once the cold starts to hurt.
    const felt = s.temp - (g.campaign ? g.farChill(s) : 0);
    const freezing = s.cold >= (g.campaign ? CAMPAIGN.chillHurtsAt : 75);
    // Food: full after a meal, draining towards the next one (meals at 07:00 and 19:00).
    const sinceMeal = ((g.hour - 7 + 24) % 12) / 12;
    const food = s.hunger ? Math.max(5, 30 - s.hunger * 12) : 100 - sinceMeal * 35;
    // Every gauge is the same continuous ring (the user, 2026-11-28: the line continuous, like the bars; it
    // was ten cells for a while), in one colour (2026-11-27): white where it is filled, red and pulsing when it
    // needs you. Same sockets, same size (skin/vitals.css). Health turns green while you stand in the toxic green
    // (Game.heroToxic: a kill's puddle, a drum pool, a Fume's cloud; the user, 2026-11-30).
    const gauge = (icon: string, v: number, label: string, extra = '', bad?: boolean) => {
      // Whole percents, so the card is only rebuilt when a reading really moves (see meSig).
      const t = Math.round(Math.max(0, Math.min(100, v))) / 100;
      const low = bad ?? t < 0.25;
      const c = 2 * Math.PI * 15;
      return `<span class="gauge${low ? ' low' : ''}${extra}" title="${label} ${Math.round(v)}"><svg class="rings" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="track"/>`
        + `<circle cx="18" cy="18" r="15" class="arc" stroke="${extra.includes('toxic') ? '#a6f52a' : low ? '#e04848' : '#ffffff'}" stroke-dasharray="${(c * t).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 18 18)"/></svg>${ic(icon)}</span>`;
    };
    const html = `<div class="gauges">
        ${gauge('icon_heart', s.health, g.heroToxic ? 'Health (you are in the toxic green: get out of it)' : 'Health', g.heroToxic ? ' toxic' : '')}
        ${gauge('icon_cold', s.cold, `How cold you are (${temp(felt)} here; at 100 you get frostbite):`, '', freezing)}
        ${gauge('icon_hunger', food, 'Food')}
        ${gauge('icon_stamina', s.stamina, s.winded ? 'Stamina (out of breath)' : 'Stamina (hold Shift to run)', s.running ? ' run' : s.winded ? ' winded' : '')}
        ${s.sick ? '<span class="tag">frostbite</span>' : ''}${g.alive.length > 1 && !g.campaign ? '<span class="tab" title="Press Tab to play as the next survivor">Tab</span>' : ''}
      </div>`;
    // Rebuilt only when something changed, so the pulses and the bowl's wave run on instead of restarting.
    if (html !== this.meSig) { this.meSig = html; el.innerHTML = html; }
  }

  /**
   * Who you are, the top of the Character panel's hero card: your portrait with the level's badge pinned on it,
   * your name (and frostbite), the level's bar, and the Tab key when there is someone to switch to.
   */
  private whoRow(): string {
    const g = this.app.game;
    const s = g.hero;
    if (!s) return '';
    let badge = '';
    let bar = '';
    if (g.campaign) {
      const [have, need] = g.levelProgress;
      const tier = Math.min(g.level, LEVEL_BADGES);
      badge = `<span class="lv-emb t${tier}" style="--lv:url(${absUrl(ui(`lv_badge_${tier}`))})"><small>Lv</small>${g.level}</span>`;
      // No "1/3 kills" beside the bar (the user, 2026-11-29); the figure is its tooltip.
      bar = `<span class="lvl" title="${have} of ${need} kills to level ${g.level + 1}"><i class="lvbar"><u style="width:${Math.round((have / need) * 100)}%"></u></i></span>`;
    }
    // No switching who you play in the campaign for now (the user, 2026-11-30), so no Tab hint there.
    const hint = g.alive.length > 1 && !g.campaign ? '<span class="hint" title="Press Tab to play as the next survivor"><span class="tab">Tab</span> switches who you play</span>' : '';
    return `<div class="who"><span class="pic"><img class="mini" src="${this.portrait('char_hero')}" alt="">${badge}</span><span class="me-name">${s.name}${s.sick ? '<span class="tag">frostbite</span>' : ''}</span>${bar}${hint}</div>`;
  }

  private heroPrompt(): void {
    const app = this.app;
    const g = app.game;
    const s = g.hero;
    const el = this.els.prompt;
    // Touch: the steering and work zones, while there is a hero to steer and nothing else wants the touches.
    const zones = this.touch && !!s && !app.bench && !app.buildType && !this.sheet && this.els.modal.classList.contains('hidden');
    if (!zones && !this.els.tzMove.classList.contains('hidden')) this.releaseTouch();
    this.els.tzMove.classList.toggle('hidden', !zones);
    this.els.tzAct.classList.toggle('hidden', !zones);
    if (!s || s.inside || app.bench) { el.classList.add('hidden'); return; }
    let text = '';
    const max = HERO.woodStackMax;
    const load = `${s.woodStack ? `${ic('icon_wood')}${s.woodStack} / ${max} ` : ''}${s.meatStack ? `${ic('icon_meat_stack')}${s.meatStack} ` : ''}`;
    // Meat goes to the Meat Storage (raw, in the campaign: the furnace cooks it from there by itself).
    // Short (the user, 2026-11-28): where it goes, no more.
    const where = s.woodStack && s.meatStack ? 'Take to the stores' : s.woodStack ? 'Take to Wood Storage' : 'Take to Meat Storage';
    if (s.task === 'Chopping' || s.task === 'Mining coal') text = load;
    // No "Fighting…" over his head in a fight (the user, 2026-11-30: "remove the fighting element above when fighting"),
    // nor "Smashing…" while he breaks a crate, sign or drum (the user, 2026-11-30: "remove the smashing notification").
    else if (s.task === 'Fighting' || s.task === 'Smashing') text = '';
    else if (s.task && s.task !== 'Frostbitten' && s.task !== 'Swinging') text = `${s.task}…`;
    // Arms full says the same, plainly (the user, 2026-12-01: "just say take to wood storage").
    else if (s.woodStack >= max) text = `${load}Take to Wood Storage`;
    else if (load && !g.heroTarget) text = `${load}${where}`;
    // The key and the words only: no icon beside the text (the user, 2026-12-01: "remove any icon next to the text").
    else if (g.heroTarget) text = `<kbd>E</kbd>${g.heroTarget.label}`;
    if (!text) { el.classList.add('hidden'); return; }
    const [x, y] = app.camera.tileToScreen(s.x, s.y, 1.9);
    el.classList.remove('hidden');
    if (el.innerHTML !== text) el.innerHTML = text;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }

  private toasts(): void {
    const ev = this.app.game.events;
    const box = this.els.toasts;
    const fresh = ev.filter((e) => e.seq > this.lastSeq);
    if (!fresh.length) return;
    this.lastSeq = fresh[fresh.length - 1].seq;
    // One notice at a time: the newest replaces the one before (all of them are kept in the Journal),
    // and none while an urgent reminder or a danger chip is the pop-up on screen.
    if (!this.showReminders || this.urgentUp || this.dangerUp) return;
    const e = fresh[fresh.length - 1];
    const t = h(`<div class="toast surface ${e.kind}">${ic(BEAST.test(e.text) ? 'icon_paw' : TOAST_ICON[e.kind] ?? 'icon_star')}<span></span></div>`);
    t.querySelector('span')!.textContent = e.text;
    box.replaceChildren(t);
    setTimeout(() => t.remove(), 5000);
  }

  private perf(): void {
    const p = this.els.perf;
    p.classList.toggle('hidden', !this.showPerf);
    if (!this.showPerf) return;
    const app = this.app;
    const s = app.telemetry.stats();
    const st = app.heat.solver.stats;
    const ql = QUALITY_LEVELS[app.quality.level];
    this.els.perfText.innerHTML = [
      `<b>${s.fps.toFixed(0)} fps</b>  frame ${s.median.toFixed(1)} / p99 ${s.p99.toFixed(1)} ms`,
      `work ${s.work.toFixed(1)} ms  heat ${app.lastHeatMs.toFixed(2)} ms`,
      `solver ${app.heat.solver.kind.toUpperCase()} ${app.heat.solver.precision} ${app.heat.solver.scheme}${app.heat.fallback ? ' (fallback)' : ''}`,
      `grid ${app.heat.size}² · ${st.substeps} substeps/tick`,
      st.gpuMs ? `gpu ${st.gpuMs.toFixed(2)} ms (timer query)` : 'gpu timer n/a',
      `readback ${app.heat.solver.kind === 'gpu' ? app.heat.solver.readbackMode : 'cpu'} block ${st.readbackBlockMs.toFixed(2)} ms`,
      `latency ${st.readbackLatencyFrames} fr / ${st.readbackLatencyMs.toFixed(1)} ms`,
      `quality ${ql.name}${app.quality.enabled ? ' (auto)' : ''} · snow ${app.snow.count}`,
      `sprites ${app.scene.drawn} · draws ${app.batch.drawCalls}`,
    ].join('<br>');
    const c = p.querySelector('canvas') as HTMLCanvasElement;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    const data = app.telemetry.recent();
    const max = 40;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, c.height - (16.7 / max) * c.height, c.width, 1);
    ctx.strokeStyle = '#7fe0a0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    data.forEach((v, i) => {
      const x = (i / Math.max(1, data.length - 1)) * c.width;
      const y = c.height - (Math.min(v, max) / max) * c.height;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
  }

  // ---- sheets ---------------------------------------------------------------------------------

  /** Objectives of the settlement scenario (the campaign has its day-by-day plan instead). */
  objectives(): { text: string; done: boolean }[] {
    const g = this.app.game;
    const next = upcomingFronts(g.time)[0];
    const has = (t: BuildingType) => [...g.world.buildings.values()].some((b) => b.type === t);
    return [
      { text: 'Build a Coal Mine on a coal seam (dark ground)', done: has('mine') },
      { text: 'Build a Lumber Camp next to the forest', done: has('sawmill') },
      { text: `House everyone (${g.housing}/${g.alive.length} beds)`, done: g.housing >= g.alive.length },
      { text: 'Build a Fire Barrel near a cold workplace (needs iron from the mine)', done: has('heater') },
      { text: 'Shield homes from the wind with palisades or Log Cabins', done: has('wall') || has('cabin') },
      ...(next ? [{ text: `Survive "${next.name}" (day ${Math.floor(next.start) + 1}–${Math.ceil(next.end)})`, done: false }] : []),
      { text: `Survive ${g.daysToSurvive} days (day ${Math.min(g.day, g.daysToSurvive)})`, done: g.status === 'won' },
    ];
  }

  /**
   * The panels' close key sits on the frame's edge, over its top-right corner (the user, 2026-11-30: "put this cross
   * on the edge"). Inside the panel the scrolling box would clip it at the frame's inner edge, so it is a sibling
   * (#sheetX) placed here every frame from where the panel really is. The Character panel keeps its own key.
   */
  private placeSheetX(): void {
    const x = this.els.sheetX;
    const sheet = this.els.sheet;
    const show = !!this.sheet && this.sheet !== 'people' && !sheet.classList.contains('hidden');
    x.classList.toggle('hidden', !show);
    if (!show || !x.offsetParent) return;
    const s = sheet.getBoundingClientRect();
    const o = x.offsetParent.getBoundingClientRect();
    const small = x.offsetWidth < 48; // phones and narrow windows: the 42 x 40 key
    const left = `${Math.round(s.right - o.left - (small ? 17 : 22) - x.offsetWidth / 2)}px`;
    const top = `${Math.round(s.top - o.top + (small ? 15 : 19) - x.offsetHeight / 2)}px`;
    if (x.style.left !== left) x.style.left = left;
    if (x.style.top !== top) x.style.top = top;
  }

  private renderSheet(): void {
    const el = this.els.sheet;
    if (!this.sheet) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    // Which panel this is, for its own look (src/ui/skin/*.css): build, people, tasks, bag (settings) or trade.
    el.dataset.sheet = this.sheet;
    if (this.sheet === 'trade') { this.renderTrade(el); return; }
    if (el.dataset.kind === 'trade') { el.dataset.kind = ''; this.sheetSig = ''; }
    const html = this.sheet === 'build' ? this.buildSheet() : this.sheet === 'people' ? this.charSheet() : this.sheet === 'tasks' ? this.tasksSheet() : this.bagSheet();
    if (html !== this.sheetSig) { el.innerHTML = html; this.sheetSig = html; }
  }

  /**
   * The trader: the player decides exactly how much wood to sell, from none to all of it,
   * and sees what it earns and what is left before confirming. Built once and then updated
   * in place, so dragging the slider is never interrupted by a re-render.
   */
  private renderTrade(el: HTMLElement): void {
    const g = this.app.game;
    const wood = Math.floor(g.resources.wood);
    const here = !!g.trader;
    if (el.dataset.kind !== 'trade') {
      el.dataset.kind = 'trade';
      this.sheetSig = 'trade';
      el.innerHTML = `${this.head('Trader')}
        <div class="trade">
          <div class="desc" id="tr-note"></div>
          <div class="kv"><b>Wood in store</b><span id="tr-have"></span><b>Price</b><span>${ic('icon_cash')} $${CAMPAIGN.woodPrice} for each log</span></div>
          <input type="range" id="tr-slider" min="0" max="0" step="1" value="0" aria-label="How much wood to sell">
          <div class="trade-steps"><button data-a="tradeStep" data-v="-10">−10</button><button data-a="tradeStep" data-v="-1">−1</button><b id="tr-amt"></b><button data-a="tradeStep" data-v="1">+1</button><button data-a="tradeStep" data-v="10">+10</button></div>
          <div class="trade-sum">
            <div><span>You sell</span><b id="tr-sell"></b></div>
            <div><span>You earn</span><b id="tr-earn"></b></div>
            <div><span>Wood left</span><b id="tr-left"></b></div>
          </div>
          <div class="btns"><button class="primary" data-a="sell" id="tr-go">Sell Wood</button><button data-a="close">Close</button></div>
        </div>`;
      const slider = el.querySelector('#tr-slider') as HTMLInputElement;
      slider.addEventListener('input', () => { this.tradeAmount = Number(slider.value); this.renderTrade(el); });
    }
    const q = (id: string) => el.querySelector(`#${id}`) as HTMLElement;
    this.tradeAmount = Math.max(0, Math.min(wood, this.tradeAmount));
    const n = this.tradeAmount;
    const slider = q('tr-slider') as HTMLInputElement;
    slider.max = String(wood);
    slider.disabled = !here || wood === 0;
    if (Number(slider.value) !== n) slider.value = String(n);
    const set = (id: string, html: string) => { const e = q(id); if (e.innerHTML !== html) e.innerHTML = html; };
    set('tr-note', this.touch ? (here ? '' : `Away. Here ${CAMPAIGN.traderHours[0]}:00–${CAMPAIGN.traderHours[1]}:00 from day ${CAMPAIGN.traderFromDay}.`) : here
      ? 'Choose how much wood to sell. Whatever you keep stays in the camp for building and for the furnace.'
      : `The trader is away. He is at the stall every day from ${CAMPAIGN.traderHours[0]}:00 to ${CAMPAIGN.traderHours[1]}:00, starting on day ${CAMPAIGN.traderFromDay}.`);
    set('tr-have', `${ic('icon_wood')} ${wood}`);
    set('tr-amt', `${n} wood`);
    set('tr-sell', `${ic('icon_wood')} ${n}`);
    set('tr-earn', `${ic('icon_cash')} $${n * CAMPAIGN.woodPrice}`);
    set('tr-left', `${ic('icon_wood')} ${wood - n}`);
    (q('tr-go') as HTMLButtonElement).disabled = !here || n <= 0;
  }

  private head(title: string): string {
    // The close key is not in here: it is #sheetX beside the panel, so it can sit on the frame's edge (placeSheetX).
    return `<h2><span class="ribbon">${title}</span></h2>`;
  }

  private buildSheet(): string {
    const app = this.app;
    const exists = (t: BuildingType) => [...app.game.world.buildings.values()].some((b) => b.type === t);
    // One-of-a-kind buildings you already have (the furnace) are left off the menu, and so, in the campaign, are the
    // Meat Rack and the Campfire (the user, 2026-11-30: "remove meat rack and campfire"; the settlement keeps them).
    const gone = new Set<BuildingType>(app.game.campaign ? ['meatrack', 'campfire'] : []);
    const cards = BUILD_MENU.filter((t) => !gone.has(t) && !(BUILDINGS[t].unique && exists(t))).map((t) => {
      const d = BUILDINGS[t];
      const can = app.game.canAfford(t);
      const sel = app.buildType === t || (app.buildType && BUILDINGS[app.buildType].rotated === t);
      return `<div class="card ${sel ? 'sel' : ''} ${can ? '' : 'cant'}" data-a="build" data-v="${t}">
        ${can ? '' : ic('icon_lock', 'uic lock')}<img src="${this.cardImage(t)}" alt=""><div class="nm">${d.name}</div><div class="cost">${costText(d.cost)}</div></div>`;
    }).join('');
    const sel = app.buildType ? BUILDINGS[app.buildType] : null;
    return `${this.head('Build')}<div class="cards">${cards}</div>
      ${sel ? `<div class="desc"><b>${sel.name}:</b> ${sel.desc}</div>` : ''}`; // no help line when nothing is picked (the user, 2026-11-28)
  }

  /**
   * The Character panel (the dock's People button in the campaign): a dossier of two columns under the
   * folder tabs. Left, the hero card (who you are, then the tab's stat lines); right, the tab's list of
   * rows. Each tab page returns [stat lines, list]. The settlement scenario keeps the plain survivors list.
   */
  private charSheet(): string {
    const g = this.app.game;
    if (!g.campaign) return this.head('Survivors') + this.dossier(...this.peopleSheet());
    // The same count as the dock badge, shown on the tab it is about.
    const idle = g.alive.filter((s) => !s.jobId && !s.sick && s.id !== g.controlledId).length;
    let open = 0;
    for (const b of g.world.buildings.values()) if (b.built) open += (BUILDINGS[b.type].workers ?? 0) - b.workers.length;
    const todo = Math.max(0, g.alive.length - g.housing) + Math.min(idle, open);
    // Each tab has its glyph (.gl-*: drawn in src/ui/skin/inc/character.css, the cold.inc skin, 2026-11-29).
    const seg = (k: string, glyph: string, label: string) => `<button data-a="ctab" data-v="${k}" class="${this.charTab === k ? 'on' : ''}"><i class="gl gl-${glyph}"></i><span>${label}</span></button>`;
    // The Upgrades are the shop alone, as wide as the panel: no hero card telling you about yourself again
    // (the user asked, 2026-11-29). The Base tab (the camp; "Crew" until the user renamed it, 2026-11-29) is its
    // lists alone too: its card of the camp's numbers went (the user, 2026-11-30: "remove this from base").
    const body = this.charTab === 'gear' ? `<div class="dossier solo"><section class="dpage">${this.gearPage()}</section></div>`
      : this.charTab === 'inv' ? this.dossier(...this.inventoryPage())
        : `<div class="dossier solo"><section class="dpage">${this.peopleSheet()[1]}</section></div>`;
    // The cold.inc skin's hooks: hazard stripes in the header, the open tab on the page (data-ctab), and a
    // footer bar of lights and stripes under it all. Styled by src/ui/skin/inc/character.css.
    // No "Character" title (the user, 2026-11-29: "remove this character sign"): the header keeps its stripes and the close button.
    const head = `<h2 class="ch-head notitle"><i class="ch-stripes"></i><button class="close" data-a="close" aria-label="Close">${ic('icon_close')}</button></h2>`;
    return `${head}<div class="jtabs">${seg('inv', 'bag', 'Inventory')}${seg('gear', 'tools', 'Upgrades')}${seg('crew', 'antenna', `Base${NUMBER_BADGES && todo ? ` <i>${todo}</i>` : ''}`)}</div>`
      + `<div class="ch-page" data-ctab="${this.charTab}">${body}</div><div class="ch-foot"><i class="l"></i><i class="m"></i><i class="r"></i></div>`;
  }

  /**
   * The two columns: the card (your portrait and name unless `who` is false, then the tab's stat lines) beside the
   * tab's list. One column on a phone.
   */
  private dossier(stats: string, page: string, who = true): string {
    return `<div class="dossier"><aside class="hero${who ? '' : ' nowho'}">${who ? this.whoRow() : ''}<div class="stats">${stats}</div></aside><section class="dpage">${page}</section></div>`;
  }

  /**
   * Your inventory: the cooked meat in the food store, to eat a piece of whenever you choose
   * (health back, hunger gone), and what you are carrying that is not in store yet.
   * Returns [stat lines, list].
   */
  private inventoryPage(): [string, string] {
    const g = this.app.game;
    const h = g.hero;
    const food = Math.floor(g.resources.food);
    const st = g.eatState();
    const hp = h ? Math.max(0, Math.round(h.health)) : 0;
    const meal = g.hour < 7 || g.hour >= 19 ? '07:00' : '19:00';
    const raw = h?.meatStack ?? 0;
    const logs = h?.woodStack ?? 0;
    const stats = [
      stat('icon_heart', `<span class="bar"><i style="width:${hp}%"></i></span><b>${hp}</b> / 100`, 'health'),
      ...(h && h.hunger > 0 ? [stat('icon_hunger', '<span class="bad">hungry: you missed a meal</span>')] : []),
      stat('icon_clock', `<b>${meal}</b> next meal<small>one piece of cooked meat each (${g.alive.length} needed)</small>`, 'meal'),
    ].join('');
    const slot = (icon: string, name: string, sub: string, count: string, act: string, cls: string): string =>
      `<div class="row item ${cls}"><span class="tile">${ic(icon, 'gear')}</span><span class="grow"><span class="nm">${name}</span><span class="sub">${sub}</span></span><span class="act"><span class="count">${count}</span>${act}</span></div>`;
    const eat = `<button class="primary buy" data-a="eat" title="Eat a piece (+${CAMPAIGN.eat.heal} health)" ${st === 'ok' ? '' : 'disabled'}>Eat</button>`;
    // No "Inventory" heading over the list: the tab above already says it (the user, 2026-11-30).
    let page = `<div class="rows">
      ${slot('icon_meat_stack_cooked', 'Cooked meat', `<span>In the food store</span><span><b>+${CAMPAIGN.eat.heal}</b> health a piece</span><span class="more">ends the hunger of a missed meal</span>`, `<b>${food}</b><i>/ ${g.capacity('food')}</i>`, eat, `sel ${food < 1 ? 'cant' : ''}`)}
      ${slot('icon_meat_stack', 'Raw meat', `on your back · <b>${g.raw}</b> at the Meat Storage`, `<b>${raw}</b>`, '', raw + g.raw < 1 ? 'cant' : '')}
      ${slot('icon_wood', 'Logs', 'on your back', `<b>${logs}</b>`, '', logs < 1 ? 'cant' : '')}</div>`;
    // Cooked pieces still on the furnace are not in the store yet: say where they are.
    const ready = g.grill > 0 ? ` ${g.grill} cooked ${g.grill === 1 ? 'piece is' : 'pieces are'} waiting on the furnace: tap it to collect ${g.grill === 1 ? 'it' : 'them'}.` : '';
    const note = st === 'empty' ? (g.grill > 0 ? '' : raw > 0 ? 'There is none in store yet: the meat on your back is raw. Drop it at the Meat Storage and the lit furnace cooks it.' : g.raw > 0 ? (g.furnaceLit ? 'There is none in store yet: the furnace is cooking what is at the Meat Storage.' : 'There is none in store: light the furnace to cook the raw meat at the Meat Storage.') : 'There is none in store. Hunt, then drop the meat at the Meat Storage.')
      : st === 'full' ? 'You are in full health and not hungry, so it keeps for later.'
        : st === 'wait' ? 'You are still chewing.' : '';
    // Only what needs saying now: the row above already says what a piece is for.
    const say = `${ready} ${note}`.trim();
    if (say) page += `<div class="desc"><i class="gl gl-info"></i><span>${say}</span></div>`;
    return [stats, page];
  }

  /**
   * The shop: a row per weapon with its facts and, at the right, Owned, or its cost with Buy, or the weapon
   * it waits for; then the armour, one level at a time. (The weapon row picked, by default the next worth
   * saving for, is framed; the old description and "short by" note are the row's tooltip.)
   */
  private gearPage(): string {
    const g = this.app.game;
    // Nothing picked yet: frame the next thing worth saving for.
    const sel = this.gearSel ?? WEAPON_IDS.find((id) => g.weaponState(id) === 'ok') ?? WEAPON_IDS.find((id) => g.weaponState(id) !== 'owned') ?? null;
    const row = (id: WeaponId): string => {
      const d = WEAPONS[id];
      const st = g.weaponState(id);
      const before = WEAPON_IDS.map((w) => WEAPONS[w]).find((w) => w.line === d.line && w.tier === d.tier - 1);
      const short = (Object.entries(d.cost) as [ResourceKey, number][]).filter(([k, v]) => g.resources[k] < v)
        .map(([k, v]) => (k === 'cash' ? `$${Math.ceil(v - g.resources[k])}` : `${Math.ceil(v - g.resources[k])} ${k}`)).join(' and ');
      // What you are short of shows red, once the weapon before it is yours (until then the lock says what it waits for).
      const chips = (Object.entries(d.cost) as [ResourceKey, number][]).map(([k, v]) => `<span${st === 'cost' && g.resources[k] < v ? ' class="lack"' : ''}>${ic(COST_ICON[k])}${v}</span>`).join('');
      const tip = st === 'cost' ? `You are ${short} short. The trader pays in dollars, and so do the big mutants, leaders and bosses.` : d.desc;
      const act = st === 'owned' ? `<span class="state">${ic('icon_check')}Owned</span>`
        : st === 'order' ? `<span class="cost">${chips}</span><span class="need">${ic('icon_lock')}${before?.name ?? 'The one before'} first</span>`
          : `<span class="cost">${chips}</span><button class="primary buy" data-a="gearBuy" data-v="${id}" title="Buy the ${d.name}" ${st === 'ok' ? '' : 'disabled'}>Buy</button>`;
      return `<div class="row item weapon ${sel === id ? 'sel' : ''} ${st === 'order' ? 'cant locked' : st === 'cost' ? 'cant' : st}" data-a="gearPick" data-v="${id}" title="${tip}">
        <span class="tile">${ic(d.icon, 'gear')}</span><span class="grow"><span class="nm">${d.name}</span><span class="sub">${weaponBrief(d)}</span></span><span class="act">${act}</span></div>`;
    };
    const line = (l: 'axe' | 'bow') => `<h3 class="grp">${WEAPON_LINES[l].name}</h3><div class="rows">${WEAPON_IDS.filter((id) => WEAPONS[id].line === l).map(row).join('')}</div>`;
    // The armour, once the hero card's button: the next level, what a level does, its price and Buy.
    const next = g.armour + 1;
    const can = g.resources.cash >= g.armourCost;
    const armour = `<h3 class="grp">Armour</h3><div class="rows"><div class="row item armour ${can ? '' : 'cant'}" title="${g.armour ? `You wear armour level ${g.armour}.` : 'You wear no armour yet.'} The trader pays in dollars, and so do the big mutants, leaders and bosses.">
      <span class="tile">${ic('icon_armour', 'gear')}</span><span class="grow"><span class="nm">Armour ${next}</span><span class="sub"><span><b>${Math.round((1 - 1 / ARMOUR.per) * 100)}%</b> less from every bite</span></span></span>
      <span class="act"><span class="cost"><span${can ? '' : ' class="lack"'}>${ic(COST_ICON.cash)}${g.armourCost}</span></span><button class="primary buy" data-a="armour" title="Buy armour level ${next}" ${can ? '' : 'disabled'}>Buy</button></span></div></div>`;
    return line('axe') + line('bow') + armour;
  }

  /**
   * The crew: who is alive, where they work, and who you play as (the Base tab, once Crew; the whole sheet in the settlement scenario).
   * Returns [stat lines, list].
   */
  private peopleSheet(): [string, string] {
    const g = this.app.game;
    const alive = g.alive;
    const work = [...g.world.buildings.values()].filter((b) => BUILDINGS[b.type].workers);
    const unemployed = alive.filter((s) => !s.jobId).length;
    const stats = [
      stat('icon_people', `<b>${alive.length}</b> alive<small>${g.deaths} lost</small>`),
      stat('icon_bed', `<b>${g.housing}</b> beds`),
      stat('icon_worker', `<b>${unemployed}</b> idle`),
      stat('icon_cold', `<b>${alive.filter((s) => s.sick).length}</b> sick`),
    ].join('');
    let page = `<h3>Jobs</h3><div class="rows">`;
    for (const b of work) {
      const d = BUILDINGS[b.type];
      page += `<div class="row job"><span class="grow"><span class="nm">${d.name}</span><span class="sub">${temp(b.temp)}</span></span>
        <span class="act step"><button data-a="assign" data-id="${b.id}" data-v="-1">−</button><b>${ic('icon_worker')} ${b.workers.length}/${d.workers}</b>
        <button class="blue" data-a="assign" data-id="${b.id}" data-v="1" ${unemployed ? '' : 'disabled'}>${ic('icon_plus')}</button></span></div>`;
    }
    if (!work.length) page += `<div class="row empty">No workplaces yet.</div>`;
    page += `</div><h3>People</h3><div class="rows">`;
    for (const s of alive) {
      const job = s.id === g.controlledId ? 'you' : s.jobId ? BUILDINGS[g.world.buildings.get(s.jobId)?.type ?? 'tent'].name : s.task || 'idle';
      const coldC = s.cold > 70 ? 'var(--bad)' : s.cold > 35 ? 'var(--warn)' : '#7fc8ff';
      const me = s.id === g.controlledId;
      const jobT = s.jobId ? g.world.buildings.get(s.jobId)?.type : undefined;
      const look = me ? 'char_hero' : jobT === 'sawmill' ? 'char_lumberjack' : jobT === 'cookhouse' || jobT === 'meatrack' ? 'char_hunter' : jobT === 'mine' ? 'char_survivor' : 'char_villager';
      page += `<div class="row person"><span class="tile"><img class="mini" src="${this.portrait(look)}" alt=""></span>
        <span class="grow"><span class="nm">${s.name} <span class="pill">${job}</span>${s.sick ? '<span class="pill bad">frostbite</span>' : ''}${s.homeId ? '' : '<span class="pill warn">homeless</span>'}${s.hunger ? '<span class="pill bad">hungry</span>' : ''}</span>
          <span class="sub meters"><span class="t">${temp(s.temp)}</span>
            <span class="m" title="cold">${ic('icon_cold')}<span class="bar cold ${s.cold > 70 ? 'bad' : ''}" data-c="${coldC}"><i style="width:${s.cold}%"></i></span></span>
            <span class="m" title="health">${ic('icon_heart')}<span class="bar"><i style="width:${s.health}%"></i></span></span></span></span>
        ${g.campaign ? '' : `<span class="act"><button data-a="control" data-v="${s.id}" class="${me ? 'on' : ''}" title="Play as ${s.name}">${me ? 'You' : 'Play'}</button></span>`}</div>`;
    }
    return [stats, `${page}</div>`];
  }

  private tasksSheet(): string {
    const g = this.app.game;
    const obj = this.objectives().map((o) => `<div class="row">${o.done ? ic('icon_check', 'uic state') : ic('icon_star', 'uic state todo')}<span class="grow">${o.text}</span></div>`).join('');
    const fronts = COLD_FRONTS.map((f) => {
      const state = g.time > f.end ? 'good' : g.time >= f.start ? 'bad' : '';
      return `<div class="row ${state}"><span class="grow">${f.name}</span><span>day ${Math.floor(f.start) + 1}–${Math.ceil(f.end)}</span><span style="width:70px;text-align:right">−${f.drop}°C</span><span style="width:60px;text-align:right">wind ×${f.wind}</span></div>`;
    }).join('');
    const log = [...g.events].reverse().map((e) => `<div class="${e.kind}"><b>Day ${e.day}</b> ${e.text}</div>`).join('');
    if (g.campaign) {
      // The Journal: the story so far, the plan for the seven days, and every message.
      const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const tab = this.journalTab;
      const news = g.events.filter((e) => e.kind === 'bad' || e.kind === 'warn').length;
      const seg = (k: string, label: string) => `<button data-a="jtab" data-v="${k}" class="${tab === k ? 'on' : ''}">${label}</button>`;
      const tabs = `<div class="jtabs">${seg('story', 'Story')}${seg('plan', 'Plan')}${seg('log', `Notifications${news ? ` <i>${news}</i>` : ''}`)}</div>`;
      let page = '';
      if (tab === 'story') {
        const lines = this.story.lines(g);
        const left = lines.filter((l) => l.state !== 'done').length;
        page = `<div class="desc" style="margin:0 0 4px">${left ? 'Your first days, one step at a time. The card at the top of the screen always shows the step you are on.' : 'You have finished the starter story. The Plan tab lists what each of the remaining days asks of you.'}</div>`;
        CHAPTERS.forEach((name, c) => {
          const mine = lines.filter((l) => l.step.chapter === c);
          const done = mine.filter((l) => l.state === 'done').length;
          page += `<h3 class="jchap"><span>Chapter ${c + 1} · ${name}</span><b>${done} / ${mine.length}</b></h3>` + mine.map((l) =>
            `<div class="jstep ${l.state}"><span class="jdot">${ic(l.state === 'done' ? 'icon_check' : l.state === 'now' ? l.step.icon : 'icon_lock')}</span><div><b>${esc(l.title)}</b>${l.state === 'ahead' ? '' : `<p>${esc(l.text)}</p>`}</div></div>`).join('');
        });
      } else if (tab === 'plan') {
        // Seven days, each with its own short list; today's is open, the others are folded to a line.
        const today = Math.min(g.day, CAMPAIGN.days);
        const row = (o: { text: string; done: boolean }) => `<div class="row">${o.done ? ic('icon_check', 'uic state') : ic('icon_star', 'uic state todo')}<span class="grow">${o.text}</span></div>`;
        const days = g.plan().map((d) => {
          const done = d.goals.filter((o) => o.done).length;
          if (d.day === Math.min(today, CAMPAIGN.days)) return `<h3>${today > CAMPAIGN.days ? `Day ${today}, the long winter` : `Today, day ${d.day} of ${CAMPAIGN.days}: ${d.title}`}</h3>${d.goals.map(row).join('')}`;
          const open = d.day < today ? d.goals.filter((o) => !o.done).map(row).join('') : '';
          return `<div class="row dayline ${d.day < today ? 'past' : 'ahead'}"><span class="grow"><b>Day ${d.day}</b> ${d.title}</span><span>${d.day < today ? `${done}/${d.goals.length} done` : ''}</span></div>${open}`;
        }).join('');
        const wave = g.nextWave;
        const attack = g.raid.active ? `The camp is under attack: ${g.raiders} left.` : wave ? `Mutated animals attack again in ${mmss(g.attackIn)}.${wave.wave % 10 === 0 ? ' A boss leaves a relic when it dies.' : ''}` : 'No more attacks are coming.';
        const relics = g.relics.length ? `<div class="desc" style="margin:0 0 6px">Relics: ${[...new Set(g.relics)].map((id) => { const n = g.relicCount(id); return `${RELIC_POOL.find((r) => r.id === id)?.name ?? id}${n > 1 ? ` ×${n}` : ''}`; }).join(', ')}.</div>` : '';
        page = `<div class="desc" style="margin:0 0 6px">${attack}</div>${relics}${days}
          <div class="desc">You win by keeping at least one survivor alive and the furnace standing until dawn after night ${CAMPAIGN.days}; after that the waves go on for as long as you hold out.</div>`;
      } else {
        const icon = (e: { text: string; kind: string }) => (BEAST.test(e.text) ? 'icon_paw' : /trader|\$/i.test(e.text) ? 'icon_cash' : TOAST_ICON[e.kind] ?? 'icon_star');
        page = [...g.events].reverse().map((e) => `<div class="note ${e.kind}">${ic(icon(e))}<div><i>Day ${e.day}</i>${esc(e.text)}</div></div>`).join('')
          || '<div class="desc">Nothing has happened yet. Messages about the camp are kept here.</div>';
      }
      return `${this.head('Journal')}${tabs}<div class="jpage">${page}</div>`;
    }
    return `${this.head('Objectives')}${obj}<h3>Cold front forecast</h3>${fronts}
      <h3>Log</h3><div class="log">${log}</div>
      <div class="desc">Survivors get frostbite where the simulated temperature is below ${SURVIVOR.coldThreshold}°C (white contour on the heat map). Indoors they feel the temperature of the building.</div>`;
  }

  private bagSheet(): string {
    const app = this.app;
    const s = app.heat.solver;
    const caps = app.caps;
    const segBtn = (a: string, v: string, label: string, on: boolean, dis = false) => `<button data-a="${a}" data-v="${v}" class="${on ? 'on' : ''}" ${dis ? 'disabled' : ''}>${label}</button>`;
    // Opened by Esc (the pause button on touch screens): the game waits, and closing the panel (its cross, Esc again) lets it
    // go on. No Resume button (the user, 2026-11-30: "remove this").
    const paused = this.menuPaused && app.speed === 0;
    const title = paused ? 'Paused' : 'Settings';
    // On a phone the settings keep what a player uses: the heat map, the journal and a restart. The solver and benchmark controls stay on the desktop.
    if (this.touch) {
      return `${this.head(title)}<div class="kv">
        <b>Heat map</b><span class="seg-ctl">${segBtn('heatmap', '0', 'Off', !app.overlay)}${segBtn('heatmap', '1', 'On', app.overlay)}</span>
        <b>Journal</b><span class="seg-ctl">${segBtn('sheet', 'tasks', 'Open', false)}</span>
        <b>Game</b><span class="seg-ctl"><button data-a="restart" class="danger">Restart</button></span></div>`;
    }
    let html = `${this.head(title)}
      <h3>Lab: heat simulation &amp; performance</h3>
      <div class="kv">
        <b>Heat map</b><span class="seg-ctl">${segBtn('heatmap', '0', 'Off', !app.overlay)}${segBtn('heatmap', '1', 'On (H)', app.overlay)}</span>
        <b>Journal</b><span class="seg-ctl">${segBtn('sheet', 'tasks', 'Open Journal (T)', false)}</span>
        <b>Solver</b><span class="seg-ctl">${segBtn('solver', 'cpu', 'CPU', s.kind === 'cpu')}${segBtn('solver', 'gpu', 'GPU', s.kind === 'gpu', !app.heat.gpuAvailable)}</span>
        <b>Readback</b><span class="seg-ctl">${segBtn('readback', 'sync', 'Sync', s.kind === 'gpu' && s.readbackMode === 'sync', s.kind !== 'gpu')}${segBtn('readback', 'async', 'Async (PBO+fence)', s.kind === 'gpu' && s.readbackMode === 'async', s.kind !== 'gpu')}</span>
        <b>Scheme</b><span class="seg-ctl">${segBtn('scheme', 'explicit', 'Explicit FTCS', s.scheme === 'explicit')}${segBtn('scheme', 'implicit', `Implicit Jacobi ×${s.jacobiIterations}`, s.scheme === 'implicit')}</span>
        <b>Quality</b><span class="seg-ctl">${segBtn('quality', '-1', 'Auto', app.quality.enabled)}${QUALITY_LEVELS.map((q, i) => segBtn('quality', String(i), `${q.name} (${64 * q.q}²)`, !app.quality.enabled && app.quality.level === i)).join('')}</span>
        <b>Overlay</b><span class="seg-ctl">${segBtn('perf', '', 'Perf overlay (F3)', this.showPerf)}${segBtn('reminders', '', 'Reminders', this.showReminders)}</span>
      </div>
      <h3>Device</h3><div class="kv">
        <b>GPU</b><span>${caps.renderer}</span>
        <b>Float RT</b><span>R32F ${caps.floatRT ? 'yes' : 'no'}, R16F ${caps.halfFloatRT ? 'yes' : 'no'}, precision ${s.precision}${app.heat.fallback ? ' · <span class="warn">CPU fallback</span>' : ''}</span>
        <b>Grid</b><span>${app.heat.size}×${app.heat.size} cells (${app.heat.q}/tile)</span>
      </div>
      <h3>Experiments</h3>
      <div class="seg-ctl">
        <button data-a="verify">Verify solvers</button>
        <button data-a="bench" class="primary">Run benchmark (${Math.round(app.benchFrames / 60)}s)</button>
        <button data-a="bench" data-v="siege" class="primary" title="Every defence built and levelled round the furnace, against full-size waves (300 mutants each) from boss wave 90, one after another">Siege benchmark (${Math.round(app.benchFrames / 60)}s)</button>
        <button data-a="replay">Export input replay</button>
        <button data-a="restart" class="danger">Restart</button>
      </div>`;
    if (this.verifyRows) {
      html += `<table class="vt"><tr><th>Test</th><th>RMS °C</th><th>Max °C</th><th>ms</th><th>Note</th></tr>${this.verifyRows
        .map((r) => `<tr><td>${r.test}</td><td>${isNaN(r.rms) ? '–' : r.rms.toExponential(2)}</td><td>${isNaN(r.max) ? '–' : r.max.toExponential(2)}</td><td>${r.ms.toFixed(1)}</td><td>${r.note}</td></tr>`).join('')}</table>`;
    }
    if (this.benchResult) html += this.benchTable(this.benchResult);
    return html;
  }

  private benchTable(r: BenchResult): string {
    const rows = Object.entries(r.summary).map(([k, v]) => `<tr><td>${k}</td><td>${v.median.toFixed(2)}</td><td>${v.p95.toFixed(2)}</td><td>${v.p99.toFixed(2)}</td><td>${v.max.toFixed(2)}</td></tr>`).join('');
    return `<h3>Last ${r.config.scene === 'siege' ? 'siege ' : ''}benchmark (${r.solverActual}, ${r.config.readback}, q=${r.config.quality})</h3>
      <table class="vt"><tr><th>Metric</th><th>median</th><th>p95</th><th>p99</th><th>max</th></tr>${rows}</table>
      <div class="seg-ctl" style="margin-top:6px"><button data-a="benchCsv">Download CSV</button><button data-a="benchJson">Download JSON</button></div>`;
  }

  // ---- inspector ------------------------------------------------------------------------------

  private renderInspect(): void {
    const el = this.els.inspect;
    const app = this.app;
    const b = app.selected ? app.game.world.buildings.get(app.selected) : undefined;
    if (!b) { el.classList.add('hidden'); this.inspectSig = ''; return; }
    el.classList.remove('hidden');
    const d = BUILDINGS[b.type];
    const g = app.game;
    const max = maxHp(b);
    const hpPct = max ? Math.max(0, Math.round((b.hp / max) * 100)) : 100;
    const repair = g.repairCost(b);
    const up = g.upgradeCost(b);
    // A spec sheet (2026-11-29): a nameplate with the level and the close key at its right; a table of short
    // values (label left, value right, tabular digits); one coloured status line when something needs doing;
    // a dock of rectangular keys, the main action first and full width, demolish small and last. The
    // description and every longer wording live in tooltips. Styled in skin/inspect.css (.sp-*).
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const frac = (a: number | string, z: number | string) => `${a}<small>/${z}</small>`;
    const unit = (v: number | string, u: string) => (u.startsWith(' ') ? `${v}<small class="u">${u.trim()}</small>` : `${v}<small>${u}</small>`);
    const rows: string[] = [];
    const row = (label: string, value: string, o: { cls?: string; tip?: string } = {}) => {
      rows.push(`<div class="sp-row${o.cls ? ` ${o.cls}` : ''}"${o.tip ? ` title="${esc(o.tip)}"` : ''}><span class="sp-k">${label}</span><span class="sp-v">${value}</span></div>`);
    };
    // At most two status lines; the branches below call it in order of urgency.
    const flags: string[] = [];
    const flag = (cls: 'warn' | 'bad' | 'info', text: string, tip?: string) => {
      if (flags.length < 2) flags.push(`<div class="sp-status ${cls}"${tip ? ` title="${esc(tip)}"` : ''}><i></i><span>${text}</span></div>`);
    };
    const cost = (c: { wood?: number; cash?: number }) =>
      `<span class="sp-cost">${c.wood ? `<span${g.resources.wood < c.wood ? ' class="short"' : ''}>${ic('icon_wood')}${c.wood}</span>` : ''}${c.cash ? `<span${g.resources.cash < c.cash ? ' class="short"' : ''}>${ic('icon_cash')}$${c.cash}</span>` : ''}</span>`;
    const key = (attrs: string, icon: string, word: string, o: { cls?: string; cost?: string; off?: boolean; tip?: string } = {}) =>
      `<button class="sp-key${o.cls ? ` ${o.cls}` : ''}" ${attrs}${o.off ? ' disabled' : ''} title="${esc(o.tip ?? word)}" aria-label="${esc(o.tip ?? word)}">${icon}<span class="sp-w">${word}</span>${o.cost ?? ''}</button>`;
    // A pair of small keys inside a table row, left of its value (heat, workers): the value keeps the right edge.
    const adj = (down: string, upAttrs: string, o: { downIcon: string; upIcon: string; downTip: string; upTip: string; downOff?: boolean; upOff?: boolean }) =>
      `<span class="sp-adj"><button class="sp-key sp-sk" ${down}${o.downOff ? ' disabled' : ''} title="${o.downTip}" aria-label="${o.downTip}">${o.downIcon}</button><button class="sp-key sp-sk" ${upAttrs}${o.upOff ? ' disabled' : ''} title="${o.upTip}" aria-label="${o.upTip}">${o.upIcon}</button></span>`;
    const minus = '<b class="sp-g">−</b>';
    const plus = '<b class="sp-g">+</b>';
    // The dock: `lead` is the one amber key across the top; `cells` fill a two-column grid (a cell with a
    // two-part price takes a whole line); `foot` holds the destructive key.
    let lead = '';
    const cells: { html: string; wide?: boolean }[] = [];
    let foot = '';
    const fixKey = repair ? key(`data-a="repair" data-v="${b.id}"`, ic('icon_hammer'), 'Repair', { cost: cost({ wood: repair }), off: g.resources.wood < repair, tip: `Repair for ${repair} wood` }) : '';
    const upOff = up ? !(g.resources.wood >= (up.wood ?? 0) && g.resources.cash >= (up.cash ?? 0)) : true;
    let upTip = `Upgrade to level ${b.level + 1}`;
    // The camp's last Wood Stockpile, Meat Stack or Trade Stall stays (Game.lastStore): its key is off, saying why.
    // Demolish shows a cross, as Cancel does (the user, 2026-11-30), not the axe.
    const demolishKey = g.lastStore(b)
      ? key('data-a="none"', ic('icon_close'), 'Demolish', { cls: 'danger', off: true, tip: `The camp needs at least one ${d.name}` })
      : key(`data-a="demolish" data-v="${b.id}"`, ic('icon_close'), 'Demolish', { cls: 'danger' });
    const maxed = b.built && !up && !!d.upgradable;
    let tip = d.desc;
    if (d.boosts) tip += ` Speeds up ${d.boosts.map((t) => BUILDINGS[t].name).join(', ')} within 10 tiles.`;

    if (!b.built) {
      const pct = Math.floor((b.progress / d.buildHours) * 100);
      row('Built', unit(pct, '%'));
      rows.push(`<div class="sp-bar"><i style="width:${pct}%"></i></div>`);
      flag('info', g.hero ? (this.touch ? 'Walk up to it to build' : 'Hold E beside it to build') : 'Idle villagers build it by day', `${g.hero ? 'Walk your villager next to it and hold E (or tap it). ' : ''}Idle villagers help build during the day.`);
      foot = key(`data-a="demolish" data-v="${b.id}"`, ic('icon_close'), 'Cancel', { cls: 'danger', tip: 'Cancel (full refund)' });
    } else if (b.type === 'furnace') {
      const heat = g.furnaceLevel;
      const top = FURNACE_LEVELS.length - 1;
      const fuel = g.campaign ? 'wood' : 'coal';
      const burn = g.campaign ? FURNACE_LEVELS[heat].wood : FURNACE_LEVELS[heat].coal;
      const have = g.resources[fuel];
      // Out of fuel: the game's flag, or nothing left to burn (the flag only catches up on the next tick).
      const dry = !g.furnaceFuelled || have <= 0;
      const heatAdj = heat > 0 ? adj('data-a="level" data-v="-1"', 'data-a="level" data-v="1"', { downIcon: ic('icon_upgrade', 'uic flip'), upIcon: ic('icon_upgrade'), downTip: 'Lower the heat', upTip: 'Raise the heat', upOff: heat >= top }) : '';
      row('Heat', heat === 0 ? 'Off' : `${heatAdj}${frac(heat, top)}`, { cls: heat === 0 ? 'warn' : '' });
      if (heat > 0) {
        const hours = have > 0 && burn > 0 ? (have / burn).toFixed(0) : '0';
        row('Fuel', `${ic(RES_ICON[fuel])}${unit(hours, 'h')}`, { cls: dry ? 'bad' : '', tip: `About ${hours} hours left: it burns ${burn} ${fuel} an hour` });
      }
      if (g.campaign) {
        row('Raw meat', `${ic('icon_meat_stack')}${g.raw}`, { cls: g.cooking ? 'good' : '', tip: g.cooking ? `Cooking, ${CAMPAIGN.grill.seconds} s a piece` : 'Raw meat waiting at the Meat Storage' });
        row('Cooked', `${ic('icon_meat_stack_cooked')}${frac(g.grill, g.grillCap)}`, { cls: g.grill >= g.grillCap ? 'warn' : '', tip: `Cooked pieces wait on the furnace, ${g.grillCap} at most, until you collect them` });
      }
      if (heat > 0 && dry) flag('bad', `Out of ${fuel}`, `The furnace has no ${fuel} to burn`);
      // No "Not lit" line under the table (the user, 2026-11-30): Heat already says Off and the key says Light it.
      if (g.campaign && g.raw > 0 && g.grill >= g.grillCap) flag('warn', 'Full · collect to cook more', 'The furnace holds no more cooked meat until you collect it');
      if (g.campaign && g.grill > 0) lead = key('data-a="collect"', ic('icon_meat_stack_cooked'), `Collect ${g.grill}`, { cls: 'primary', tip: `Collect ${g.grill} cooked meat` });
      const light = key('data-a="level" data-v="1"', '', 'Light it', { cls: 'heat', tip: `Light the furnace: it burns ${fuel} from the Wood Storage${g.campaign ? ' and cooks the meat from the Meat Storage' : ''}` }); // no fire icon (the user, 2026-11-30)
      // Cold: lighting it is the thing to do (there is nothing to lower); lit, the heat keys sit in its row.
      if (heat === 0) { if (!lead) lead = light; else cells.push({ html: light }); }
      if (fixKey) { if (!lead) lead = fixKey.replace('class="sp-key"', 'class="sp-key primary"'); else cells.push({ html: fixKey }); }
    } else {
      const lf = 1 + 0.5 * (b.level - 1);
      const boost = d.produces ? g.boostOf(b) : 1;
      const warm = g.warmthOf(b);
      if (d.workers) {
        const wAdj = adj(`data-a="assign" data-id="${b.id}" data-v="-1"`, `data-a="assign" data-id="${b.id}" data-v="1"`, { downIcon: minus, upIcon: plus, downTip: 'One worker fewer', upTip: 'One more worker', downOff: b.workers.length === 0, upOff: b.workers.length >= d.workers });
        row(b.type === 'watchtower' ? 'Guard' : 'Workers', `${wAdj}${frac(b.workers.length, d.workers)}`, { cls: d.produces && b.workers.length === 0 ? 'warn' : '' });
      }
      if (d.produces) {
        const out = `${ic(RES_ICON[d.produces.res])}${unit((d.produces.rate * b.workers.length * boost * lf * warm).toFixed(1), '/h')}`;
        const by = d.byproduct ? `<span class="sp-sep"></span>${ic(RES_ICON[d.byproduct.res])}${unit((d.byproduct.rate * b.workers.length * boost * lf).toFixed(1), '/h')}` : '';
        row('Output', out + by, { tip: `${d.produces.res}${d.byproduct ? ` and ${d.byproduct.res}` : ''} an hour while working` });
        if (b.workers.length === 0) flag('warn', 'No workers · nothing is made', 'Add a worker below');
      }
      if (d.needsWarmth) {
        row('Warmth', unit(Math.round(warm * 100), '%'), { cls: warm < 0.5 ? 'bad' : warm < 1 ? 'warn' : 'good', tip: warm < 1 ? 'Too cold: build it nearer the furnace, or raise the heat' : 'Warm enough to grow' });
        if (warm < 1) flag(warm < 0.5 ? 'bad' : 'warn', 'Too cold · move it nearer the furnace', 'Too cold to grow well: build it nearer the furnace, or raise the heat');
      }
      if (d.produces && !d.needsWarmth) row('Storage', boost > 1 ? unit(`+${Math.round((STOCKPILE_BOOST - 1) * 100)}`, '%') : 'None', { cls: boost > 1 ? 'good' : 'dim', tip: boost > 1 ? 'A storage nearby speeds it up' : `A storage nearby would speed it up by ${Math.round((STOCKPILE_BOOST - 1) * 100)}%` });
      if (b.type === 'watchtower') {
        const ts = g.towerStats(b);
        row('Damage', unit((ts.shot / ts.every).toFixed(1), '/s'), { tip: `${ts.shot.toFixed(1)} damage every ${ts.every.toFixed(1)} s to any mutant in range` });
        row('Range', unit(ts.range, ' tiles'));
        if ((g.gummed.get(b.id) ?? 0) > g.secs) flag('bad', 'Gummed up with sludge');
      }
      if (b.type === 'heater' && g.campaign) {
        row('Range', unit(RAID.brazier.range, ' tiles'), { tip: `Burns any mutant within ${RAID.brazier.range} tiles while it is lit` });
        if (g.snuffed.has(b.id)) flag('bad', 'Put out by a fume');
      }
      if ((b.type === 'wall' || b.type === 'gate' || b.type === 'gatev') && b.level >= RULES.stoneFromLevel) row('Stone', 'Holds a mammoth');
      if (b.type === 'storage') row('Holds', `${ic('icon_wood')}+${Math.round(CAMPAIGN.storageBonus.wood * lf)}<span class="sp-sep"></span>${ic('icon_meat_stack')}+${Math.round(CAMPAIGN.storageBonus.food * lf)}`, { tip: 'Extra room for wood and food' });
      if (b.type === 'larder' && g.campaign) {
        row('Food store', `${ic('icon_meat_stack')}${frac(Math.floor(g.resources.food), g.capacity('food'))}`, { tip: b.level > 1 ? `+${CAMPAIGN.larderBonus * (b.level - 1)} from this Meat Storage` : 'The camp\'s cooked meat' });
        row('Raw meat', `${ic('icon_meat_stack')}${g.raw}`, { tip: 'Raw meat waiting for the furnace' });
        row('Grill', unit(g.grillCap, ' pieces'), { tip: 'Cooked pieces the furnace holds until you collect them' });
        if (g.raw > 0 && !g.furnaceLit) flag('warn', 'Furnace not lit · meat is waiting');
        if (b.level < MAX_LEVEL) upTip += `: +${CAMPAIGN.larderBonus * b.level} food, ${CAMPAIGN.grill.batch + CAMPAIGN.grill.perLarderLevel * b.level} on the furnace`;
      }
      if (b.type === 'tradepost') {
        const [h0, h1] = CAMPAIGN.traderHours;
        const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
        row('Trader', g.trader ? 'Here now' : g.day < CAMPAIGN.traderFromDay ? `From day ${CAMPAIGN.traderFromDay}` : 'Away', { cls: g.trader ? 'good' : 'dim' });
        row('Hours', `${hh(h0)}–${hh(h1)}`, { tip: `The trader is here from ${h0}:00 to ${h1}:00, from day ${CAMPAIGN.traderFromDay}` });
      }
      if (d.housing) row('Residents', frac(b.residents.length, g.housingOf(b)));
      if (d.coalPerHour) row('Burns', `${ic('icon_coal')}${unit(d.coalPerHour, '/h')}`, { tip: `${d.coalPerHour} coal an hour when on` });
      // Keys: the main action leads; the rest fill the grid.
      const upKey = up ? key(`data-a="upgrade" data-v="${b.id}"`, ic('icon_upgrade'), 'Upgrade', { cost: cost(up), off: upOff, tip: upTip }) : '';
      const two = !!(up && up.wood && up.cash);
      if (b.type === 'tradepost') lead = key('data-a="trade"', ic('icon_cash'), 'Trade', { cls: 'primary' });
      if (b.type === 'heater') {
        const sw = key(`data-a="toggle" data-v="${b.id}"`, ic('icon_heat'), b.on ? 'Switch off' : 'Switch on', { cls: b.on ? '' : 'heat' });
        if (!lead) lead = sw; else cells.push({ html: sw });
      }
      if (fixKey) { if (!lead) lead = fixKey.replace('class="sp-key"', 'class="sp-key primary"'); else cells.push({ html: fixKey }); }
      if (upKey) { if (!lead) lead = upKey.replace('class="sp-key"', 'class="sp-key primary"'); else cells.push({ html: upKey, wide: two }); }
      foot = demolishKey;
    }
    if (b.built && max && hpPct < 100) row('Condition', unit(hpPct, '%'), { cls: hpPct < 50 ? 'bad' : 'warn', tip: `${hpPct}% (damaged)` });

    // An odd single cell at the end takes the whole line, so the grid never leaves a hole.
    const singles = cells.filter((c) => !c.wide).length;
    if (singles % 2 === 1) { const last = [...cells].reverse().find((c) => !c.wide); if (last) last.wide = true; }
    const grid = cells.map((c) => (c.wide ? c.html.replace(/^<(button|div) class="/, '<$1 class="wide ') : c.html)).join('');
    const lv = b.built && (d.upgradable || b.level > 1) ? `<span class="sp-lv${maxed ? ' max' : ''}" title="${maxed ? 'Fully upgraded' : `Level ${b.level} of ${MAX_LEVEL}`}"><small>Lv</small>${b.level}${maxed ? '<small class="mx">max</small>' : ''}</span>` : '';
    let html = `<div class="sp-plate"><h2 title="${esc(tip)}">${d.name}</h2>${lv}<button class="sp-key sp-x" data-a="deselect" title="Close" aria-label="Close">${ic('icon_close')}</button></div>`;
    if (rows.length) html += `<div class="sp-table">${rows.join('')}</div>`;
    html += flags.join('');
    if (lead || grid) html += `<div class="sp-dock">${lead ? lead.replace('class="sp-key', 'class="sp-key lead') : ''}${grid}</div>`;
    if (foot) html += `<div class="sp-foot">${foot}</div>`;
    if (html !== this.inspectSig) { el.innerHTML = html; this.inspectSig = html; }
  }

  // ---- modals ---------------------------------------------------------------------------------

  showModal(html: string): void {
    this.els.modalBox.innerHTML = html;
    this.els.modal.classList.remove('hidden');
  }
  hideModal(): void { this.els.modal.classList.add('hidden'); }

  /**
   * Every campaign game starts by asking the player's name (the user, 2026-11-30), with the game paused until it is
   * given. The box comes filled with the last name used (kept in localStorage), selected, so Enter takes it again. The
   * name becomes the hero's: the character card, the crew list, the story. Not in a benchmark; `?name=...` in the URL
   * names the hero without asking (headless checks).
   */
  private askName(): void {
    const app = this.app;
    const g = app.game;
    this.namedGame = g;
    const hero = g.hero;
    if (!g.campaign || app.bench || !hero) return;
    const preset = new URLSearchParams(location.search).get('name');
    if (preset !== null) { hero.name = cleanName(preset) || hero.name; return; }
    let last = '';
    try { last = cleanName(localStorage.getItem(NAME_KEY) ?? ''); } catch { /* storage off: no default */ }
    const value = (last || hero.name).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    this.naming = true;
    app.speed = 0;
    this.showModal(`<h1 class="plain">Enter name</h1>
      <input class="name-in" id="nameIn" type="text" maxlength="${NAME_MAX}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="go" aria-label="Enter name" value="${value}">
      <div class="btns"><button class="primary" data-a="nameGo">Start</button></div>`);
    const input = this.els.modalBox.querySelector<HTMLInputElement>('#nameIn')!;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.takeName(); } });
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }

  /** The name is in (Start or Enter): the hero takes it (an empty box keeps the hero's own), and the game begins. */
  private takeName(): void {
    if (!this.naming) return;
    const input = this.els.modalBox.querySelector<HTMLInputElement>('#nameIn');
    const name = cleanName(input?.value ?? '');
    const hero = this.app.game.hero;
    if (hero && name) {
      hero.name = name;
      try { localStorage.setItem(NAME_KEY, name); } catch { /* storage off: asked afresh next time */ }
    }
    input?.blur();
    this.naming = false;
    this.hideModal();
    this.app.speed = 1;
  }
  /** The game whose start has asked for a name, and whether the prompt is open now. */
  private namedGame: unknown = null;
  private naming = false;

  // No stars and no "Export replay" on the end card (the user, 2026-11-30): just the buttons to go on.
  private endModal(): void {
    const g = this.app.game;
    const won = g.status === 'won';
    this.showModal(`<h1>${won ? 'The fire endures' : 'The fire is out'}</h1>
      <p>${won ? `You kept the camp alive for ${g.daysToSurvive} days. ${g.alive.length} ${g.alive.length === 1 ? 'survivor greets' : 'survivors greet'} the dawn.` : `${g.lostReason || 'Everyone was lost.'} The camp fell on day ${Math.min(g.day, g.daysToSurvive)}.`}</p>
      ${g.campaign ? `<p>Waves beaten off: ${g.raid.survived}. Wood sold: ${g.sold}.</p>` : ''}
      <p>Lost: ${g.deaths}</p><p>Produced: ${ic('icon_coal')} ${fmt(g.produced.coal)} ${ic('icon_wood')} ${fmt(g.produced.wood)} ${ic('icon_meat_stack')} ${fmt(g.produced.food)} ${ic('icon_iron')} ${fmt(g.produced.iron)} ${ic('icon_coin')} ${fmt(g.produced.cash)}</p>
      <div class="btns">${won && g.campaign ? `<button class="primary" data-a="continue">Keep playing</button><button data-a="restart">Play again</button>` : `<button class="primary" data-a="restart">Play again</button>`}</div>`);
  }

  /** A boss is dead: one relic of three, and the countdown to the next attack waits for the choice. */
  private relicModal(): void {
    const g = this.app.game;
    const offer = g.relicOffer;
    if (!offer) return;
    this.relicShown = offer;
    this.showModal(`<h1>A relic</h1>
      <p>The boss is dead and has left something behind. Take one; it is yours for the rest of the game, and a relic taken twice counts twice.</p>
      <div class="cards">${offer.map((r) => `<div class="card" data-a="relic" data-v="${r.id}">${ic('icon_star', 'gear')}<div class="nm">${r.name}</div><div class="cost">${r.note}</div></div>`).join('')}</div>`);
  }
  private relicShown: unknown = null;

  benchDone(r: BenchResult): void {
    this.benchResult = r;
    const f = r.summary.frameMs;
    // The siege's load: mutants on the field and sprites drawn, and the waves it got through.
    const m = r.summary.mobs;
    const siege = m ? `<p>Siege: waves ${r.finalState.layout?.wave ?? '?'}–${r.finalState.wave ?? '?'} · mutants on the field median ${Math.round(m.median)}, peak ${Math.round(m.max)} · sprites median ${Math.round(r.summary.sprites?.median ?? 0)}</p>` : '';
    this.showModal(`<h1>${m ? 'Siege benchmark' : 'Benchmark'} done</h1>
      <p>${r.solverActual} · readback ${r.config.readback} · ${r.config.frames} frames · ${r.device.renderer}</p>${siege}
      <table class="vt"><tr><th>Metric</th><th>median</th><th>p99</th></tr>
      <tr><td>frame ms</td><td>${f.median.toFixed(2)}</td><td>${f.p99.toFixed(2)}</td></tr>
      <tr><td>work ms</td><td>${r.summary.workMs.median.toFixed(2)}</td><td>${r.summary.workMs.p99.toFixed(2)}</td></tr>
      <tr><td>heat ms</td><td>${r.summary.heatMs.median.toFixed(2)}</td><td>${r.summary.heatMs.p99.toFixed(2)}</td></tr>
      <tr><td>readback block ms</td><td>${r.summary.readbackBlockMs.median.toFixed(3)}</td><td>${r.summary.readbackBlockMs.p99.toFixed(3)}</td></tr>
      <tr><td>readback latency (frames)</td><td>${r.summary.readbackLatencyFrames.median.toFixed(1)}</td><td>${r.summary.readbackLatencyFrames.p99.toFixed(1)}</td></tr></table>
      <div class="btns"><button data-a="benchCsv">CSV</button><button data-a="benchJson">JSON</button><button class="primary" data-a="restart">Back to game</button></div>`);
  }
}

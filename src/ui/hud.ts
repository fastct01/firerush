import type { App } from '../main';
import { BUILDINGS, BUILD_MENU, CAMPAIGN, HERO, FURNACE_LEVELS, MAX_LEVEL, RAID, RESOURCE_KEYS, STOCKPILE_BOOST, SURVIVOR, WEAPONS, WEAPON_IDS, WEAPON_LINES, type BuildingType, type ResourceKey, type WeaponDef, type WeaponId } from '../game/config';
import { RULES } from '../game/defences';
import { RELIC_POOL } from '../game/game';
import { maxHp } from '../game/world';
import { spriteImage } from '../render/atlas';
import { CARD_PARTS, COST_ICON, RES_ICON, composeImage, ic, installSkin } from './kit';
import { ReminderDeck } from './reminders';
import { CHAPTERS, Story } from './story';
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
/** What a weapon does, in a line for its card in the Character panel. */
const weaponStats = (d: WeaponDef): string => (d.line === 'axe'
  ? `+${d.damage} damage a blow · ${Math.round((1 - d.chop) * 100)}% quicker through wood${d.swing < 1 ? ` · ${Math.round((1 - d.swing) * 100)}% quicker blows in a fight` : ''}`
  : `${d.bolt} damage a bolt · one every ${d.every} s · reaches ${d.range} tiles`);
/** The axe as the HUD shows it: the hero's own axe sprite (tools/pack_extras.py, hero_axe_icon), in the colours of each axe tier. */
const HERO_AXE_ICONS = ['icon_hero_axe', 'icon_hero_axe_steel', 'icon_hero_axe_battle'];
const TOAST_ICON: Record<string, string> = { good: 'icon_check', warn: 'icon_cold', bad: 'icon_close', info: 'icon_star' };
/** The Build button's picture: the modelled builder's hammer (tools/pack_assets.py, build_hammer_icon). */
const BUILD_GLYPH = ic('icon_build_hammer', 'glyph');
/** The pause button's two faces (the asset pack has no pause or play icon): bars while running, a triangle while paused. */
const PAUSE_GLYPH = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" fill="#fff"/><rect x="14" y="4" width="5" height="16" rx="1.5" fill="#fff"/></svg>`;
const PLAY_GLYPH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4A1 1 0 0 0 7 4.6z" fill="#fff"/></svg>`;

function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** DOM heads-up display. All buttons use event delegation via data-a attributes. */
export class Hud {
  private root: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  sheet: Sheet = null;
  private sheetSig = '';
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
  private charTab: 'gear' | 'inv' | 'crew' = 'gear';
  private gearSel: WeaponId | null = null;
  private lastPanel = 0;
  private cardImgs: Partial<Record<BuildingType, string>> = {};
  private portraits: Record<string, string> = {};
  private joyId = -1;
  showPerf = false;
  verifyRows: VerifyRow[] | null = null;
  benchResult: BenchResult | null = null;

  constructor(private app: App) {
    this.root = document.getElementById('hud')!;
    this.root.innerHTML = '';
    installSkin();
    this.buildSkeleton();
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('pointerdown', () => { this.lastPointer = performance.now(); });
  }

  private buildSkeleton(): void {
    const r = this.root;
    // Three bands that never overlap: top (who / weather / stock), middle (messages, panels,
    // touch controls), bottom (placement buttons and navigation). See the layout in style.css.
    r.append(h(`<div class="hud-top">
      <div class="tl"><div class="cluster surface"><div class="me" id="me" data-a="people"></div><span class="cl-sep"></span><div class="cl-body" id="heroCard"></div></div><div class="tl-stack"><div class="reminder surface hidden" id="reminder"></div><div class="toasts" id="toasts"></div></div></div>
      <button class="sq pausebtn surface" data-a="pause" id="b-pause" data-label="Pause (Space)" aria-label="Pause" aria-pressed="false">${PAUSE_GLYPH}</button>
      <div class="status" id="status"></div>
      <div class="resbar surface">
        ${RESOURCE_KEYS.map((k) => `<div class="res" id="p-${k}" title="${RES_NAME[k]}"><span class="ic">${ic(RES_ICON[k])}</span><b class="v">0</b></div>`).join('')}
        <div class="res pop" id="p-pop" data-a="crew" title="Villagers / beds"><span class="ic">${ic('icon_bed')}</span><b class="v">0</b></div>
      </div>
    </div>`));
    r.append(h(`<div class="hud-mid">
      <div class="m-msgs"><div class="bench-badge surface hidden" id="benchBadge"></div><div class="story hidden" id="story" data-a="story" role="status"></div></div>
      <div class="sheet surface hidden" id="sheet"></div>
      <div class="inspect surface hidden" id="inspect"></div>
      <div class="perf surface hidden" id="perf"><div id="perfText"></div><canvas id="spark" width="400" height="72"></canvas></div>
      <div class="joy hidden" id="joy"><div class="knob"></div></div>
    </div>`));
    // Bottom: square action buttons (labels on hover), placement buttons, and Build as a big round button.
    const sq = (a: string, v: string, id: string, icon: string, label: string, key: string, badge = '') =>
      `<button class="sq surface" data-a="${a}" data-v="${v}" id="${id}" data-label="${label}" aria-label="${label}" title="${label} (${key})">${ic(icon)}${badge ? `<span class="badge hidden" id="${badge}"></span>` : ''}</button>`;
    // Bottom centre: one dock with every control (who you are sits top left, in the cluster).
    r.append(h(`<div class="hud-bot">
      <div class="confirm hidden" id="confirm"><button class="primary" data-a="confirmPlace">${ic('icon_check')}Place</button><button data-a="rotate" id="rotBtn">R Rotate</button><button class="danger" data-a="cancelBuild">${ic('icon_close')}</button></div>
      <div class="dock surface">
        <div class="actions">
          ${sq('sheet', 'people', 'b-people', 'icon_dock_hero', 'Character', 'P', 'peopleDot')}
        </div>
        <button class="buildbtn" data-a="sheet" data-v="build" id="b-build" aria-label="Build" title="Build (B)">${BUILD_GLYPH}</button>
        <div class="actions">
          ${sq('sheet', 'bag', 'b-bag', 'icon_dock_lab', 'Lab', 'L')}
        </div>
        <button class="actbtn hidden" id="actBtn" aria-label="Work">${ic('icon_hero_axe')}</button>
      </div>
    </div>`));
    // World-anchored overlays and the modal float above the bands.
    r.append(h(`<div class="prompt hidden" id="prompt"></div>`));
    r.append(h(`<div class="floaters" id="floaters"></div>`));
    r.append(h(`<div class="modal hidden" id="modal"><div class="box surface" id="modalBox"></div></div>`));
    for (const id of ['status', 'sheet', 'inspect', 'confirm', 'perf', 'perfText', 'toasts', 'modal', 'modalBox', 'benchBadge', 'peopleDot', 'b-pause', 'heroCard', 'me', 'reminder', 'story', 'prompt', 'actBtn', 'floaters', 'joy', 'rotBtn']) this.els[id] = r.querySelector(`#${id}`)!;
    this.setupJoystick();
    // Touch: the work button (one press starts the work, as E does; it carries on by itself).
    const act = this.els.actBtn;
    const on = (e: Event) => { e.preventDefault(); this.app.setAct(true); act.classList.add('on'); };
    const off = () => { this.app.setAct(false); act.classList.remove('on'); };
    act.addEventListener('pointerdown', on);
    act.addEventListener('pointerup', off);
    act.addEventListener('pointercancel', off);
    act.addEventListener('pointerleave', off);
    for (const k of [...RESOURCE_KEYS, 'pop']) this.els[k] = r.querySelector(`#p-${k}`)!;
  }

  /** Touch: a virtual joystick (kit base + knob) that walks the controlled villager. */
  private setupJoystick(): void {
    const joy = this.els.joy;
    const knob = joy.querySelector('.knob') as HTMLElement;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== this.joyId) return;
      const r = joy.getBoundingClientRect();
      let dx = (e.clientX - r.left - r.width / 2) / (r.width * 0.36);
      let dy = (e.clientY - r.top - r.height / 2) / (r.height * 0.36);
      const l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      knob.style.transform = `translate(${dx * r.width * 0.3}px, ${dy * r.height * 0.3}px)`;
      this.app.joy = l < 0.2 ? [0, 0] : [dx, dy];
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.joyId) return;
      this.joyId = -1;
      knob.style.transform = '';
      this.app.joy = [0, 0];
    };
    joy.addEventListener('pointerdown', (e) => { e.preventDefault(); this.joyId = e.pointerId; joy.setPointerCapture(e.pointerId); move(e); });
    joy.addEventListener('pointermove', move);
    joy.addEventListener('pointerup', end);
    joy.addEventListener('pointercancel', end);
  }

  private cardImage(type: BuildingType): string {
    return (this.cardImgs[type] ??= composeImage(this.app.atlas, CARD_PARTS[type], 192, 152));
  }

  /** A character still from the atlas, as an image URL. */
  private portrait(name: string): string {
    return (this.portraits[name] ??= spriteImage(this.app.atlas, name, 96, 96, 2));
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
      case 'pause': app.togglePause(); el.blur(); break;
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
      case 'control': app.issue({ t: 'control', id: Number(v) }); app.follow = true; break;
      case 'tasks': this.toggleSheet('tasks'); break;
      case 'jtab': this.journalTab = v as 'story' | 'plan' | 'log'; break;
      case 'story': this.storyTap(); break;
      case 'people': this.toggleSheet('people'); break;
      // The Character panel: its two tabs (the beds chip opens straight on the crew), and the weapon shop.
      case 'crew': this.charTab = 'crew'; if (this.sheet !== 'people') this.toggleSheet('people'); else this.story.note('people'); break;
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
      case 'bench': app.startBenchmark(); this.toggleSheet(null); break;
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
    this.sheet = this.sheet === s ? null : s;
    // The story has steps that are simply "open this panel".
    if (this.sheet === 'tasks') this.story.note('journal');
    if (this.sheet === 'people' && (this.charTab === 'crew' || !this.app.game.campaign)) this.story.note('people');
    if (this.sheet) this.app.select(0);
    if (this.sheet !== 'build' && s !== null && this.app.buildType) this.app.setBuildType(null);
    this.sheetSig = '';
  }

  // ---- per-frame update ----------------------------------------------------------------------

  /** Keep the pause button in step with the game: a play triangle on amber while paused; hidden during the benchmark, which ignores pausing. */
  private pauseButton(): void {
    const btn = this.els['b-pause'];
    const paused = this.app.speed === 0;
    const sig = this.app.bench ? 'bench' : paused ? 'paused' : 'running';
    if (btn.dataset.sig === sig) return;
    btn.dataset.sig = sig;
    btn.classList.toggle('hidden', sig === 'bench');
    btn.classList.toggle('on', paused);
    btn.setAttribute('aria-pressed', String(paused));
    const label = paused ? 'Resume' : 'Pause';
    btn.dataset.label = `${label} (Space)`;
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
      el.classList.toggle('low', (k === 'coal' && burnsCoal && g.resources.coal < 30) || (k === 'food' && g.resources.food < g.alive.length)
        || (k === 'wood' && g.resources.wood < (g.campaign && g.furnaceLevel > 0 ? 10 : 3)));
    }
    const alive = g.alive.length;
    // With no beds yet, "1 / 0" reads like a broken fraction; just say 0 (the tooltip and the pulsing bed icon carry the rest).
    this.els.pop.querySelector('.v')!.textContent = g.housing > 0 ? `${alive} / ${g.housing}` : '0';
    this.els.pop.title = `${alive} ${alive === 1 ? 'villager' : 'villagers'}, ${g.housing} ${g.housing === 1 ? 'bed' : 'beds'}`;
    this.els.pop.classList.toggle('low', alive > g.housing);

    // Only conditions that need attention get a pill; time, weather and the furnace live in the cluster.
    const w = g.weather;
    const next = upcomingFronts(g.time).find((f) => f.start > g.time);
    let status = '';
    if (w.front && w.storm > 0.2) status += `<span class="chip surface danger">${ic('icon_cold')}<span>Blizzard: ${w.front.name}</span></span>`;
    else if (next && next.start - g.time < 1.5) status += `<span class="chip surface">${ic('icon_cold')}<span>Cold front in ${Math.max(1, Math.round((next.start - g.time) * 24))} h</span></span>`;
    if (g.campaign) {
      // Your level: every kill fills the bar, and a new level brings more animals.
      const [have, need] = g.levelProgress;
      status += `<span class="chip surface lvl" title="Kills count towards your next level. A new level heals you, sharpens your axe and thickens your skin."><span>Level ${g.level}</span><i class="lvbar"><u style="width:${Math.round((have / need) * 100)}%"></u></i><span class="dim">${have}/${need}</span></span>`;
      // The next attack: a countdown you can plan around, then how many attackers are left.
      const wave = g.nextWave;
      if (g.raid.active) status += `<span class="chip surface danger">${ic('icon_paw')}<span>Under attack: ${g.raiders} ${g.raiders === 1 ? 'mutant' : 'mutants'} left</span></span>`;
      else if (wave) status += `<span class="chip surface ${g.attackIn < 10 ? 'danger' : ''}" title="Wave ${wave.wave}: ${wave.detail}">${ic('icon_paw')}<span>${wave.name} in ${mmss(g.attackIn)}</span></span>`;
      if (g.trader) status += `<span class="chip surface click" data-a="trade">${ic('icon_cash')}<span>Trader at the stall until ${CAMPAIGN.traderHours[1]}:00</span></span>`;
    }
    const prowl = g.animals.filter((a) => a.kind !== 'hare' && !a.raid).length;
    if (prowl && !g.raid.active) status += `<span class="chip surface danger">${ic('icon_paw')}<span>${prowl === 1 ? 'A predator is' : `${prowl} predators are`} prowling. Stay by the fire</span></span>`;
    if (app.heat.fallback) status += `<span class="chip surface">CPU fallback (no float RT)</span>`;
    this.els.status.innerHTML = status;

    // Number badges, only when something needs doing.
    const idle = g.alive.filter((s) => !s.jobId && !s.sick && s.id !== g.controlledId).length;
    let open = 0;
    for (const b of g.world.buildings.values()) if (b.built) open += (BUILDINGS[b.type].workers ?? 0) - b.workers.length;
    const peopleTodo = Math.max(0, alive - g.housing) + Math.min(idle, open);
    const badge = (el: HTMLElement, n: number) => { el.classList.toggle('hidden', n <= 0); el.textContent = n > 9 ? '9+' : String(n); };
    badge(this.els.peopleDot, peopleTodo);
    this.els.confirm.classList.toggle('hidden', !(app.buildType && app.touchGhost));
    this.root.classList.toggle('panel-open', !!this.sheet || !!app.selected);
    this.els.rotBtn.classList.toggle('hidden', !(app.buildType && BUILDINGS[app.buildType].rotated));

    // Benchmark badge.
    const bb = this.els.benchBadge;
    if (app.bench) { bb.classList.remove('hidden'); bb.textContent = `BENCHMARK ${app.bench.frame}/${app.bench.config.frames} — tap Lab to abort`; }
    else bb.classList.add('hidden');

    this.perf();
    if (force || now - this.lastPanel > 500) {
      this.lastPanel = now;
      if (now - this.lastPointer > 350 || force) {
        this.renderSheet();
        this.renderInspect();
      }
    }
    if (g.status !== 'playing' && this.els.modal.classList.contains('hidden') && !app.bench && !app.endShown) {
      app.endShown = true;
      this.endModal();
    }
    if (g.relicOffer && g.relicOffer !== this.relicShown && this.els.modal.classList.contains('hidden')) this.relicModal();
  }

  private floaters: { el: HTMLElement; x: number; y: number; t0: number }[] = [];

  /** "+1 wood" text that pops out of the tree and drifts up. */
  floater(x: number, y: number, text: string, kind: string): void {
    const icon = text.includes('iron') ? ic('icon_iron') : text.includes('$') || text.includes('cash') ? ic('icon_cash') : text.includes('food') ? ic('icon_meat_stack') : FLOAT_ICON[kind] ? ic(FLOAT_ICON[kind]) : '';
    const el = h(`<div class="floater ${kind}">${icon}${text}</div>`);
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
   * The story card under the status chips: the one thing to do next, with a sentence on why and
   * how (see story.ts). Finishing a step shows a short "done" flourish before the next one slides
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
      el.innerHTML = `<div class="st-side"><div class="st-medal">${ic('icon_check')}</div></div><div class="st-body"><div class="st-kicker">Done</div><div class="st-title"></div></div>`;
      el.querySelector('.st-title')!.textContent = fin.title(g);
      app.sfx.taskDone();
      return;
    }
    if (now < this.storyFlashUntil) return;
    if (!v) { el.classList.add('hidden'); this.storyKey = ''; return; }
    // What the text says apart from its running numbers (a countdown must not count as news).
    const gist = v.text.replace(/\d+/g, '');
    if (v.id !== this.storyKey) {
      // A new step: build the card, play it in, and hold it open long enough to read.
      this.storyKey = v.id;
      this.storyGist = gist;
      this.storyPinned = false;
      this.storyOpenUntil = now + 10000;
      el.innerHTML = `<div class="st-side"><div class="st-medal"><svg class="st-ring" viewBox="0 0 48 48"><circle class="track" cx="24" cy="24" r="21"/><circle class="arc" cx="24" cy="24" r="21" transform="rotate(-90 24 24)"/></svg>${ic(v.icon)}</div><b class="st-count"></b></div>
        <div class="st-body"><div class="st-kicker"></div><div class="st-title"></div><div class="st-text"></div><div class="st-bar"><i><u></u></i><em></em></div></div>`;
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
    const set = (sel: string, text: string) => { const e = el.querySelector(sel)!; if (e.textContent !== text) e.textContent = text; };
    set('.st-kicker', v.kicker);
    set('.st-count', v.kind === 'story' ? `${v.step} / ${v.steps}` : v.kind === 'goal' && v.progress ? `${v.progress[0]} / ${v.progress[1]}` : '');
    set('.st-title', v.title);
    set('.st-text', v.text);
    // The ring round the icon: how far through the story (or through today's goals) you are.
    const frac = v.kind === 'story' ? (v.step - 1) / v.steps : v.kind === 'goal' && v.progress ? v.progress[0] / v.progress[1] : 1;
    const C = 2 * Math.PI * 21;
    (el.querySelector('.arc') as SVGCircleElement).style.strokeDasharray = `${(frac * C).toFixed(1)} ${C.toFixed(1)}`;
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
    const n = quiet ? null : this.deck.next(app.game, this.nudgeClock, app.game.campaign ? (id) => this.story.mutes(id) : undefined);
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
    }
    // The furnace's rack: cooked pieces waiting to be collected (tap the furnace) and how many it holds.
    const f = g.world.furnace();
    if (f && f.built && g.campaign && g.grill > 0 && !app.bench) {
      const [sx, sy] = app.camera.tileToScreen(f.x + f.w * 0.45, f.y + f.h + 0.75, 0);
      if (sx > -60 && sy > -60 && sx < app.camera.viewW + 60 && sy < app.camera.viewH + 60) {
        seen.add(f.id);
        let el = this.tags.get(f.id);
        if (!el) {
          el = h(`<div class="stocktag surface grilltag" title="Cooked meat: tap the furnace to collect it">${ic('icon_meat')}<b></b></div>`);
          this.els.floaters.append(el);
          this.tags.set(f.id, el);
        }
        const text = `${g.grill}/${g.grillCap}`;
        const v = el.querySelector('b')!;
        if (v.textContent !== text) v.textContent = text;
        el.classList.toggle('full', g.grill >= g.grillCap);
        el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -20%)`;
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
      '.hud-top .surface, .hud-top .chip, .dock, .reminder, .story, .confirm, .sheet, .inspect, .toast, .perf, .joy, .bench-badge, .modal .box',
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

  /**
   * World status, top left beside the player's name and gauges (meCard): a clock dial with
   * the time and day, a thermometer for the outside air, and the furnace's power.
   */
  private heroCard(): void {
    const g = this.app.game;
    const el = this.els.heroCard;
    const w = g.weather;
    const hh = Math.floor(g.hour);
    const mm = Math.floor(((g.hour % 1) * 60) / 10) * 10;
    const night = g.hour >= 19 || g.hour < 6;
    // Clock: a 12-hour face, darker at night.
    const ha = ((g.hour % 12) / 12) * 360;
    const ma = (g.hour % 1) * 360;
    const clock = `<svg class="dial" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${night ? '#3a4f7a' : '#ffffff'}" stroke="#1f2a3d" stroke-width="2.5"/>
      ${[0, 90, 180, 270].map((a) => `<line x1="16" y1="4.5" x2="16" y2="7" stroke="${night ? '#c9d8f2' : '#8a9bbb'}" stroke-width="2" stroke-linecap="round" transform="rotate(${a} 16 16)"/>`).join('')}
      <line x1="16" y1="16" x2="16" y2="9" stroke="${night ? '#fff' : '#1f2a3d'}" stroke-width="2.6" stroke-linecap="round" transform="rotate(${ha} 16 16)"/>
      <line x1="16" y1="16" x2="16" y2="6.5" stroke="${night ? '#c9d8f2' : '#52648a'}" stroke-width="1.6" stroke-linecap="round" transform="rotate(${ma} 16 16)"/>
      <circle cx="16" cy="16" r="2" fill="#1f2a3d"/></svg>`;
    // Thermometer: the column falls and turns from amber to icy blue as the air gets colder.
    // Icy blue below freezing, warming to amber only above it; the column height spans −40..+10 °C.
    const k = Math.max(0, Math.min(1, (w.ambient + 2) / 14));
    const mix = (a: number[], b: number[]) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    const [r, gg, bb] = mix([62, 146, 240], [255, 166, 61]);
    const fill = `rgb(${r},${gg},${bb})`;
    const th = 4 + Math.max(0, Math.min(1, (w.ambient + 40) / 50)) * 13;
    const thermo = `<svg class="thermo" viewBox="0 0 20 32"><rect x="6.5" y="2" width="7" height="21" rx="3.5" fill="#fff" stroke="#1f2a3d" stroke-width="2.2"/>
      <rect x="8.6" y="${21 - th}" width="2.8" height="${th + 2}" rx="1.4" fill="${fill}"/>
      <circle cx="10" cy="25" r="5.2" fill="${fill}" stroke="#1f2a3d" stroke-width="2.2"/></svg>`;
    const furnace = g.world.furnace();
    // The fire: a bar for how long it will keep burning on the fuel in store (full = a whole day).
    let pips = '';
    if (furnace && furnace.built) {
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
      pips = `<div class="cl-row click" data-a="furnace" title="${tip}">${ic('icon_heat')}<span class="firebar${low ? ' low' : ''}${lit ? '' : ' out'}"><u style="width:${Math.round(Math.min(1, hours / 24) * 100)}%"></u></span><span class="sub">${text}</span></div>`;
    }
    el.innerHTML = `<div class="cl-row" title="Day ${Math.min(g.day, g.daysToSurvive)} of ${g.daysToSurvive}">${clock}<b class="num">${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}</b></div>
        <div class="cl-row" title="Outside air">${thermo}<b class="num">${w.ambient < 0 ? '−' : ''}${Math.abs(Math.round(w.ambient))}°</b></div>
        ${pips}`;
    this.meCard();
  }

  /** The player, top left: just the name, and gauges for health, cold (it fills as you freeze), food and stamina. */
  private meCard(): void {
    const g = this.app.game;
    const s = g.hero;
    const el = this.els.me;
    if (!s) {
      el.innerHTML = `<div class="me-name">Settlement</div><div class="me-sub">${g.alive.length} survivors. Press Tab to play as one</div>`;
      return;
    }
    // Cold: the ring fills as you freeze (empty = warm), and turns red once the cold starts to hurt.
    const felt = s.temp - (g.campaign ? g.farChill(s) : 0);
    const freezing = s.cold >= (g.campaign ? CAMPAIGN.chillHurtsAt : 75);
    // Food: full after a meal, draining towards the next one (meals at 07:00 and 19:00).
    const sinceMeal = ((g.hour - 7 + 24) % 12) / 12;
    const food = s.hunger ? Math.max(5, 30 - s.hunger * 12) : 100 - sinceMeal * 35;
    const gauge = (icon: string, v: number, color: string, label: string, extra = '', bad?: boolean) => {
      const c = 2 * Math.PI * 15;
      const t = Math.max(0, Math.min(100, v)) / 100;
      const low = bad ?? t < 0.25;
      return `<span class="gauge${low ? ' low' : ''}${extra}" title="${label} ${Math.round(v)}"><svg class="rings" viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="track"/>
        <circle cx="18" cy="18" r="15" class="arc" stroke="${low ? '#e04848' : color}" stroke-dasharray="${(c * t).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 18 18)"/></svg>${ic(icon)}</span>`;
    };
    el.innerHTML = `<div class="me-name">${s.name}${s.sick ? '<span class="tag">frostbite</span>' : ''}${g.alive.length > 1 ? '<span class="tab">Tab</span>' : ''}</div>
      <div class="gauges">
        ${gauge('icon_heart', s.health, '#27b3d6', 'Health')}
        ${gauge('icon_cold', s.cold, '#6fc3ff', `How cold you are (${temp(felt)} here; at 100 you get frostbite):`, '', freezing)}
        ${gauge('icon_meat', food, '#b9824f', 'Food')}
        ${gauge('icon_stamina', s.stamina, '#9ccc2e', s.winded ? 'Stamina (out of breath)' : 'Stamina (hold Shift to run)', s.running ? ' run' : s.winded ? ' winded' : '')}
      </div>`;
  }

  private heroPrompt(): void {
    const app = this.app;
    const g = app.game;
    const s = g.hero;
    const el = this.els.prompt;
    const touch = app.caps.isMobile || navigator.maxTouchPoints > 0;
    this.els.actBtn.classList.toggle('hidden', !s || !touch || !!app.buildType || !g.heroTarget);
    this.els.joy.classList.toggle('hidden', !s || !touch || !!app.bench);
    const kind = g.heroTarget?.kind;
    // The axe shown is the one in your hands: the hero's sprite, tinted like the Steel or Battle Axe once you carry one.
    const axeIcon = HERO_AXE_ICONS[Math.min(g.armed.axe, HERO_AXE_ICONS.length - 1)];
    const actIcon = kind === 'build' ? 'icon_hammer' : kind === 'mine' ? 'icon_coal' : kind === 'hunt' || kind === 'hare' || kind === 'fight' ? 'icon_paw' : axeIcon;
    const img = this.els.actBtn.querySelector('img');
    if (img && !img.src.endsWith(`${actIcon}.png`)) img.outerHTML = ic(actIcon);
    if (!s || s.inside || app.bench) { el.classList.add('hidden'); return; }
    let text = '';
    const max = HERO.woodStackMax;
    const load = `${s.woodStack ? `${ic('icon_wood')}${s.woodStack} / ${max} ` : ''}${s.meatStack ? `${ic('icon_meat_stack')}${s.meatStack} ` : ''}`;
    // Meat goes to the Meat Larder (raw, in the campaign: the furnace cooks it from there by itself).
    const where = s.woodStack && s.meatStack ? 'to the wood pallet and the Meat Larder' : s.woodStack ? 'to the wood pallet' : 'to the Meat Larder';
    if (s.task === 'Chopping' || s.task === 'Mining coal') text = load;
    else if (s.task && s.task !== 'Frostbitten' && s.task !== 'Swinging') text = `${s.task}…`;
    else if (s.woodStack >= max) text = `${load}Arms full: take the wood ${where.replace(' and the Meat Larder', '')}`;
    else if (load && !g.heroTarget) text = `${load}Take it ${where}`;
    else if (g.heroTarget) {
      const k = g.heroTarget.kind;
      const icon = k === 'build' ? 'icon_hammer' : k === 'chop' ? axeIcon : k === 'mine' ? 'icon_coal' : 'icon_paw';
      text = `<kbd>E</kbd>${ic(icon)}${g.heroTarget.label}`;
    }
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
    if (!this.showReminders) return;
    for (const e of fresh.slice(-3)) {
      const t = h(`<div class="toast surface ${e.kind}">${ic(BEAST.test(e.text) ? 'icon_paw' : TOAST_ICON[e.kind] ?? 'icon_star')}<span></span></div>`);
      t.querySelector('span')!.textContent = e.text;
      box.prepend(t);
      setTimeout(() => t.remove(), 5000);
    }
    while (box.children.length > 4) box.lastElementChild!.remove();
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

  private renderSheet(): void {
    const el = this.els.sheet;
    if (!this.sheet) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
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
    set('tr-note', here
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
    return `<h2><span class="ribbon">${title}</span><button class="close" data-a="close">${ic('icon_close')}</button></h2>`;
  }

  private buildSheet(): string {
    const app = this.app;
    const exists = (t: BuildingType) => [...app.game.world.buildings.values()].some((b) => b.type === t);
    // One-of-a-kind buildings you already have (the furnace) are left off the menu.
    const cards = BUILD_MENU.filter((t) => !(BUILDINGS[t].unique && exists(t))).map((t) => {
      const d = BUILDINGS[t];
      const can = app.game.canAfford(t);
      const sel = app.buildType === t || (app.buildType && BUILDINGS[app.buildType].rotated === t);
      return `<div class="card ${sel ? 'sel' : ''} ${can ? '' : 'cant'}" data-a="build" data-v="${t}">
        ${can ? '' : ic('icon_lock', 'uic lock')}<img src="${this.cardImage(t)}" alt=""><div class="nm">${d.name}</div><div class="cost">${costText(d.cost)}</div></div>`;
    }).join('');
    const sel = app.buildType ? BUILDINGS[app.buildType] : null;
    return `${this.head('Build')}<div class="cards">${cards}</div>
      <div class="desc">${sel ? `<b>${sel.name}:</b> ${sel.desc}` : 'Pick a building, then click the map to place it (R rotates gates). Right-click / Esc to cancel. Heat flows from the furnace; walls and insulated homes hold it in, wind strips it away.'}</div>`;
  }

  /**
   * The Character panel (the dock's People button in the campaign): your own upgrades first, and
   * the crew with their jobs on a second tab. The settlement scenario keeps the plain survivors list.
   */
  private charSheet(): string {
    const g = this.app.game;
    if (!g.campaign) return this.head('Survivors') + this.peopleSheet();
    // The same count as the dock badge, shown on the tab it is about.
    const idle = g.alive.filter((s) => !s.jobId && !s.sick && s.id !== g.controlledId).length;
    let open = 0;
    for (const b of g.world.buildings.values()) if (b.built) open += (BUILDINGS[b.type].workers ?? 0) - b.workers.length;
    const todo = Math.max(0, g.alive.length - g.housing) + Math.min(idle, open);
    const seg = (k: string, label: string) => `<button data-a="ctab" data-v="${k}" class="${this.charTab === k ? 'on' : ''}">${label}</button>`;
    return `${this.head('Character')}<div class="jtabs">${seg('gear', 'Upgrades')}${seg('inv', 'Inventory')}${seg('crew', `Crew${todo ? ` <i>${todo}</i>` : ''}`)}</div>${this.charTab === 'gear' ? this.gearPage() : this.charTab === 'inv' ? this.inventoryPage() : this.peopleSheet()}`;
  }

  /**
   * Your inventory: the cooked meat in the food store, to eat a piece of whenever you choose
   * (health back, hunger gone), and what you are carrying that is not in store yet.
   */
  private inventoryPage(): string {
    const g = this.app.game;
    const h = g.hero;
    const food = Math.floor(g.resources.food);
    const st = g.eatState();
    const hp = h ? Math.max(0, Math.round(h.health)) : 0;
    const meal = g.hour < 7 || g.hour >= 19 ? '07:00' : '19:00';
    const raw = h?.meatStack ?? 0;
    const logs = h?.woodStack ?? 0;
    let html = `<div class="kv">
      <b>Health</b><span><span class="bar" style="display:inline-block;vertical-align:middle;margin-right:8px"><i style="width:${hp}%"></i></span>${hp} / 100${h && h.hunger > 0 ? ' · <span class="bad">hungry: you missed a meal</span>' : ''}</span>
      <b>Next meal</b><span>${meal} · one piece of cooked meat each (${g.alive.length} needed)</span></div>`;
    const slot = (icon: string, name: string, tag: string, on: boolean, dim: boolean) =>
      `<div class="card ${on ? 'sel' : ''} ${dim ? 'cant' : ''}">${ic(icon, 'gear')}<div class="nm">${name}</div><div class="cost">${tag}</div></div>`;
    html += `<h3>Inventory</h3><div class="cards">
      ${slot('icon_meat', 'Cooked meat', `${food} / ${g.capacity('food')}`, true, food < 1)}
      ${slot('icon_steak', 'Raw meat', `${raw} on your back · ${g.raw} in the larder`, false, raw + g.raw < 1)}
      ${slot('icon_wood', 'Logs', `${logs} on your back`, false, logs < 1)}</div>`;
    // Cooked pieces still on the furnace are not in the store yet: say where they are.
    const ready = g.grill > 0 ? ` ${g.grill} cooked ${g.grill === 1 ? 'piece is' : 'pieces are'} waiting on the furnace: tap it to collect ${g.grill === 1 ? 'it' : 'them'}.` : '';
    const note = st === 'empty' ? (g.grill > 0 ? '' : raw > 0 ? 'There is none in store yet: the meat on your back is raw. Drop it at the Meat Larder and the lit furnace cooks it.' : g.raw > 0 ? (g.furnaceLit ? 'There is none in store yet: the furnace is cooking what is in the larder.' : 'There is none in store: light the furnace to cook the raw meat in the larder.') : 'There is none in store. Hunt, then drop the meat at the Meat Larder.')
      : st === 'full' ? 'You are in full health and not hungry, so it keeps for later.'
        : st === 'wait' ? 'You are still chewing.' : '';
    html += `<div class="desc"><b>Cooked meat</b> is kept in the food store. Eating a piece gives back ${CAMPAIGN.eat.heal} health and ends the hunger of a missed meal.${ready}${note ? ` ${note}` : ''}</div>`;
    html += `<div class="btns" style="display:flex;justify-content:center;margin-top:10px"><button class="primary" data-a="eat" ${st === 'ok' ? '' : 'disabled'}>Eat a piece (+${CAMPAIGN.eat.heal} health)</button></div>`;
    return html;
  }

  /** Your weapons: what you carry now, and the shop. Pick a card to read about it, then buy it. */
  private gearPage(): string {
    const g = this.app.game;
    const axe = g.weapon('axe');
    const bow = g.weapon('bow');
    // Nothing picked yet: show the next thing worth saving for.
    const sel = this.gearSel ?? WEAPON_IDS.find((id) => g.weaponState(id) === 'ok') ?? WEAPON_IDS.find((id) => g.weaponState(id) !== 'owned') ?? null;
    let html = `<div class="kv">
      <b>Level</b><span>${g.level} · with ${g.armour ? `armour ${g.armour}, ` : ''}bites hurt ${Math.round((1 - g.biteMul) * 100)}% less <button class="blue" data-a="armour" style="margin-left:8px" ${g.resources.cash >= g.armourCost ? '' : 'disabled'}>${ic('icon_upgrade')}Armour ${g.armour + 1} ${ic('icon_cash')}$${g.armourCost}</button></span>
      <b>Axe</b><span>${axe ? axe.name : WEAPON_LINES.axe.base} · ${g.axeBlow} damage a blow</span>
      <b>Crossbow</b><span>${bow ? `${bow.name} · ${bow.bolt} damage, every ${bow.every} s, ${bow.range} tiles` : WEAPON_LINES.bow.base}</span></div>`;
    // One row of cards, axes then crossbows, so the text and the Buy button below stay in view.
    html += `<h3>Weapons</h3><div class="cards">`;
    for (const id of WEAPON_IDS) {
      const d = WEAPONS[id];
      const st = g.weaponState(id);
      const mark = st === 'owned' ? ic('icon_check', 'uic lock') : st === 'ok' ? '' : ic('icon_lock', 'uic lock');
      html += `<div class="card ${sel === id ? 'sel' : ''} ${st === 'ok' || st === 'owned' ? '' : 'cant'}" data-a="gearPick" data-v="${id}">
        ${mark}${ic(d.icon, 'gear')}<div class="nm">${d.name}</div><div class="cost">${st === 'owned' ? 'Yours' : costText(d.cost)}</div></div>`;
    }
    html += `</div>`;
    if (!sel) return `${html}<div class="desc">You carry the best axe and the best crossbow there is.</div>`;
    const d = WEAPONS[sel];
    const st = g.weaponState(sel);
    const before = WEAPON_IDS.map((id) => WEAPONS[id]).find((w) => w.line === d.line && w.tier === d.tier - 1);
    const short = (Object.entries(d.cost) as [ResourceKey, number][]).filter(([k, v]) => g.resources[k] < v)
      .map(([k, v]) => (k === 'cash' ? `$${Math.ceil(v - g.resources[k])}` : `${Math.ceil(v - g.resources[k])} ${k}`)).join(' and ');
    const note = st === 'owned' ? 'You carry this.' : st === 'order' ? `The ${before?.name ?? 'one before it'} comes first.`
      : st === 'cost' ? `You are ${short} short. Pelts and the trader pay in dollars.` : '';
    html += `<div class="desc"><b>${d.name}:</b> ${d.desc} <b>${weaponStats(d)}.</b>${note ? ` ${note}` : ''}</div>`;
    if (st !== 'owned') html += `<div class="btns" style="display:flex;justify-content:center;margin-top:10px"><button class="primary" data-a="gearBuy" data-v="${sel}" ${st === 'ok' ? '' : 'disabled'}>Buy the ${d.name}</button></div>`;
    return html;
  }

  /** The crew: who is alive, where they work, and who you play as (the Crew tab; the whole sheet in the settlement scenario). */
  private peopleSheet(): string {
    const g = this.app.game;
    const alive = g.alive;
    const work = [...g.world.buildings.values()].filter((b) => BUILDINGS[b.type].workers);
    const unemployed = alive.filter((s) => !s.jobId).length;
    let html = `<div class="kv">
      <b>Alive</b><span>${alive.length} (${g.deaths} lost)</span>
      <b>Beds</b><span>${g.housing}</span>
      <b>Idle</b><span>${unemployed}</span>
      <b>Sick</b><span>${alive.filter((s) => s.sick).length}</span></div><h3>Jobs</h3>`;
    for (const b of work) {
      const d = BUILDINGS[b.type];
      html += `<div class="row"><span class="grow">${d.name} <span style="color:var(--ink-dim)">${temp(b.temp)}</span></span>
        <button data-a="assign" data-id="${b.id}" data-v="-1">−</button><b>${ic('icon_worker')} ${b.workers.length}/${d.workers}</b>
        <button class="blue" data-a="assign" data-id="${b.id}" data-v="1" ${unemployed ? '' : 'disabled'}>${ic('icon_plus')}</button></div>`;
    }
    if (!work.length) html += `<div class="desc">No workplaces yet.</div>`;
    html += `<h3>People</h3>`;
    for (const s of alive) {
      const job = s.id === g.controlledId ? 'you' : s.jobId ? BUILDINGS[g.world.buildings.get(s.jobId)?.type ?? 'tent'].name : s.task || 'idle';
      const coldC = s.cold > 70 ? 'var(--bad)' : s.cold > 35 ? 'var(--warn)' : '#7fc8ff';
      const me = s.id === g.controlledId;
      const jobT = s.jobId ? g.world.buildings.get(s.jobId)?.type : undefined;
      const look = me ? 'char_hero' : jobT === 'sawmill' ? 'char_lumberjack' : jobT === 'cookhouse' || jobT === 'meatrack' ? 'char_hunter' : jobT === 'mine' ? 'char_survivor' : 'char_villager';
      html += `<div class="row"><img class="mini" src="${this.portrait(look)}" alt=""><button data-a="control" data-v="${s.id}" class="${me ? 'on' : ''}" title="Play as ${s.name}">${me ? 'You' : 'Play'}</button><span class="grow"><b>${s.name}</b> <span class="pill">${job}</span>${s.sick ? '<span class="pill bad">frostbite</span>' : ''}${s.homeId ? '' : '<span class="pill warn">homeless</span>'}${s.hunger ? '<span class="pill bad">hungry</span>' : ''}</span>
        <span style="width:46px;text-align:right">${temp(s.temp)}</span>
        <span class="bar cold ${s.cold > 70 ? 'bad' : ''}" title="cold" data-c="${coldC}"><i style="width:${s.cold}%"></i></span>
        <span class="bar" title="health"><i style="width:${s.health}%"></i></span></div>`;
    }
    return html;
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
        const attack = g.raid.active ? `The camp is under attack: ${g.raiders} left.` : wave ? `Next attack in ${mmss(g.attackIn)}: ${wave.detail}.${wave.wave % 10 === 0 ? ' A boss leaves a relic when it dies.' : ''}` : 'No more attacks are coming.';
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
    let html = `${this.head('Lab: heat simulation &amp; performance')}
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
    return `<h3>Last benchmark (${r.solverActual}, ${r.config.readback}, q=${r.config.quality})</h3>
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
    let html = `<h2>${d.name}${b.level > 1 ? `<span class="lv">Level ${b.level}</span>` : ''}</h2><div class="desc" style="margin:0 0 8px">${d.desc}</div><div class="kv"><b>Temperature</b><span>${temp(b.temp)}</span>`;
    // What the animals have done to it, and what it takes to put right or improve.
    const repair = g.repairCost(b);
    const up = g.upgradeCost(b);
    const condition = b.built && max ? `<b>Condition</b><span class="${hpPct < 50 ? 'bad' : hpPct < 100 ? 'warn' : ''}">${hpPct}%${hpPct < 100 ? ' (damaged)' : ''}</span>` : '';
    const fixBtn = repair ? `<button data-a="repair" data-v="${b.id}" class="primary" ${g.resources.wood >= repair ? '' : 'disabled'}>${ic('icon_hammer')}Repair ${ic('icon_wood')}${repair}</button>` : '';
    const upBtn = up ? `<button data-a="upgrade" data-v="${b.id}" class="blue" ${g.resources.wood >= (up.wood ?? 0) && g.resources.cash >= (up.cash ?? 0) ? '' : 'disabled'}>${ic('icon_upgrade')}Level ${b.level + 1} ${up.wood ? `${ic('icon_wood')}${up.wood} ` : ''}${ic('icon_cash')}$${up.cash}</button>` : '';
    if (!b.built) {
      html += `<b>Construction</b><span>${Math.floor((b.progress / d.buildHours) * 100)}%</span></div>
        <div class="hbar prog" style="margin-top:6px"><i style="width:${Math.floor((b.progress / d.buildHours) * 100)}%"></i></div>
        <div class="desc">${g.hero ? 'Walk your villager next to it and hold <b>E</b> (or tap it).' : ''} Idle villagers help build during the day.</div>
        <div class="btns"><button data-a="demolish" data-v="${b.id}" class="danger">Cancel (full refund)</button><button data-a="deselect">Close</button></div>`;
    } else if (b.type === 'furnace') {
      const lv = FURNACE_LEVELS[g.furnaceLevel];
      const fuel = g.campaign ? 'wood' : 'coal';
      const burn = g.campaign ? lv.wood : lv.coal;
      const have = g.resources[fuel];
      html += `<b>Heat</b><span>${g.furnaceLevel === 0 ? 'not lit' : `${g.furnaceLevel}/${FURNACE_LEVELS.length - 1}`} ${g.furnaceLevel > 0 && !g.furnaceFuelled ? `<span class="bad">(no ${fuel}!)</span>` : ''}</span><b>Burns</b><span>${ic(RES_ICON[fuel])} ${burn} ${fuel} an hour</span>`;
      html += `<b>Fuel left</b><span>${have > 0 && burn > 0 ? `about ${(have / burn).toFixed(0)} hours` : '–'}</span>`;
      if (g.campaign) {
        // Cooking: raw meat waiting in the larder, and cooked pieces waiting here to be collected.
        html += `<b>Raw meat</b><span>${ic('icon_steak')} ${g.raw} in the Meat Larder${g.cooking ? ` <span class="good">(cooking, ${CAMPAIGN.grill.seconds} s a piece)</span>` : g.raw > 0 && g.grill >= g.grillCap ? ' <span class="warn">(the furnace is full)</span>' : g.raw > 0 ? ' <span class="warn">(light the furnace to cook it)</span>' : ''}</span>`;
        html += `<b>Cooked</b><span>${ic('icon_meat')} ${g.grill} / ${g.grillCap} pieces ready to collect</span>`;
      }
      html += `${condition}</div>`;
      if (g.campaign) html += `<div class="desc">Raw meat dropped at the Meat Larder cooks here by itself while the furnace burns. Cooked pieces wait on the furnace, ${g.grillCap} at most: tap the furnace to collect them into the food store.</div>`;
      if (g.campaign && g.grill > 0) html += `<div class="btns"><button class="primary" data-a="collect">${ic('icon_meat')}Collect ${g.grill} cooked meat</button></div>`;
      if (g.campaign && g.furnaceLevel === 0) html += `<div class="desc">The furnace is cold. Raise the heat to light it; it burns wood from the pallet.</div>`;
      html += `<div class="btns"><button data-a="level" data-v="-1">− Lower</button><button data-a="level" data-v="1" class="heat">${ic('icon_upgrade')}${g.furnaceLevel === 0 ? 'Light it' : 'Raise'}</button>${fixBtn}<button data-a="deselect">Close</button></div>`;
    } else {
      const lf = 1 + 0.5 * (b.level - 1);
      if (d.workers) html += `<b>Workers</b><span>${b.workers.length}/${d.workers}</span>`;
      const boost = d.produces ? g.boostOf(b) : 1;
      const warm = g.warmthOf(b);
      if (d.produces) html += `<b>Output</b><span>${ic(RES_ICON[d.produces.res])} ${(d.produces.rate * b.workers.length * boost * lf * warm).toFixed(1)} ${d.produces.res}/h${d.byproduct ? ` + ${ic(RES_ICON[d.byproduct.res])} ${(d.byproduct.rate * b.workers.length * boost * lf).toFixed(1)} ${d.byproduct.res}/h` : ''} while working</span>`;
      if (d.needsWarmth) html += `<b>Warmth</b><span class="${warm < 0.5 ? 'bad' : warm < 1 ? 'warn' : 'good'}">${Math.round(warm * 100)}%${warm < 1 ? ' (too cold: build it nearer the furnace, or raise the heat)' : ' (warm enough to grow)'}</span>`;
      if (d.produces && !d.needsWarmth) html += `<b>Stockpile</b><span>${boost > 1 ? `<span class="good">+${Math.round((STOCKPILE_BOOST - 1) * 100)}% (stockpile nearby)</span>` : 'none nearby'}</span>`;
      if (d.boosts) html += `<b>Speeds up</b><span>${d.boosts.map((t) => BUILDINGS[t].name).join(', ')} within 10 tiles</span>`;
      if (b.type === 'watchtower') { const ts = g.towerStats(b); html += `<b>Shoots</b><span>${ic('icon_paw')} any mutant within ${ts.range} tiles: ${ts.shot.toFixed(1)} damage every ${ts.every.toFixed(1)} s${(g.gummed.get(b.id) ?? 0) > g.secs ? ' <span class="bad">(gummed up with sludge)</span>' : ''}</span>`; }
      if (b.type === 'heater' && g.campaign) html += `<b>Burns</b><span>${ic('icon_paw')} any mutant within ${RAID.brazier.range} tiles while it is lit${g.snuffed.has(b.id) ? ' <span class="bad">(put out by a fume)</span>' : ''}</span>`;
      if ((b.type === 'wall' || b.type === 'gate' || b.type === 'gatev') && b.level >= RULES.stoneFromLevel) html += `<b>Stone</b><span>holds a mammoth</span>`;
      if (b.type === 'storage') html += `<b>Holds</b><span>${ic('icon_wood')} +${Math.round(CAMPAIGN.storageBonus.wood * lf)} ${ic('icon_meat_stack')} +${Math.round(CAMPAIGN.storageBonus.food * lf)}</span>`;
      if (b.type === 'larder' && g.campaign) {
        // What this level gives, and what the next one would.
        const next = b.level < MAX_LEVEL ? ` (level ${b.level + 1}: +${CAMPAIGN.larderBonus * b.level} food, ${CAMPAIGN.grill.batch + CAMPAIGN.grill.perLarderLevel * b.level} on the furnace)` : '';
        html += `<b>Food store</b><span>${ic('icon_meat_stack')} ${Math.floor(g.resources.food)} / ${g.capacity('food')}${b.level > 1 ? ` (+${CAMPAIGN.larderBonus * (b.level - 1)} from this larder)` : ''}</span>`;
        html += `<b>Raw meat</b><span>${ic('icon_steak')} ${g.raw} waiting for the furnace${g.raw > 0 && !g.furnaceLit ? ' <span class="warn">(it is not lit)</span>' : ''}</span>`;
        html += `<b>Furnace holds</b><span>${g.grillCap} cooked pieces until you collect them${next}</span>`;
      }
      if (b.type === 'tradepost') html += `<b>Trader</b><span>${g.trader ? '<span class="good">here now</span>' : `away (here ${CAMPAIGN.traderHours[0]}:00 to ${CAMPAIGN.traderHours[1]}:00, from day ${CAMPAIGN.traderFromDay})`}</span>`;
      if (d.housing) html += `<b>Residents</b><span>${b.residents.length}/${g.housingOf(b)}</span>`;
      if (d.coalPerHour) html += `<b>Burns</b><span>${d.coalPerHour} coal / hour when on</span>`;
      html += `${condition}<b>Insulation</b><span>${Math.round((1 - d.e) * 100)}%</span></div><div class="btns">`;
      if (b.type === 'tradepost') html += `<button data-a="trade" class="primary">${ic('icon_cash')}Trade</button>`;
      if (d.workers) html += `<button data-a="assign" data-id="${b.id}" data-v="-1">− Worker</button><button class="blue" data-a="assign" data-id="${b.id}" data-v="1">${ic('icon_plus')}Worker</button>`;
      if (b.type === 'heater') html += `<button data-a="toggle" data-v="${b.id}" class="${b.on ? 'heat' : ''}">${b.on ? 'Switch off' : 'Switch on'}</button>`;
      html += `${fixBtn}${upBtn}<button data-a="demolish" data-v="${b.id}" class="danger">Demolish</button><button data-a="deselect">Close</button></div>`;
      if (!up && d.upgradable) html += `<div class="desc">Fully upgraded.</div>`;
    }
    if (html !== this.inspectSig) { el.innerHTML = html; this.inspectSig = html; }
  }

  // ---- modals ---------------------------------------------------------------------------------

  showModal(html: string): void {
    this.els.modalBox.innerHTML = html;
    this.els.modal.classList.remove('hidden');
  }
  hideModal(): void { this.els.modal.classList.add('hidden'); }

  private endModal(): void {
    const g = this.app.game;
    const won = g.status === 'won';
    this.showModal(`<h1>${won ? 'The fire endures' : 'The fire is out'}</h1>
      <p>${won ? `You kept the camp alive for ${g.daysToSurvive} days. ${g.alive.length} ${g.alive.length === 1 ? 'survivor greets' : 'survivors greet'} the dawn.` : `${g.lostReason || 'Everyone was lost.'} The camp fell on day ${Math.min(g.day, g.daysToSurvive)}.`}</p>
      ${g.campaign ? `<p>Waves beaten off: ${g.raid.survived}. Wood sold: ${g.sold}.</p>` : ''}
      <p>Lost: ${g.deaths}</p><p>Produced: ${ic('icon_coal')} ${fmt(g.produced.coal)} ${ic('icon_wood')} ${fmt(g.produced.wood)} ${ic('icon_meat_stack')} ${fmt(g.produced.food)} ${ic('icon_iron')} ${fmt(g.produced.iron)} ${ic('icon_coin')} ${fmt(g.produced.cash)}</p>
      <p style="text-align:center">${[0, 1, 2].map((i) => ic('icon_star', `uic ${i < (won ? 1 + (g.deaths === 0 ? 1 : 0) + (g.alive.length >= (g.campaign ? 6 : 18) ? 1 : 0) : 0) ? '' : 'todo'}`)).join(' ')}</p>
      <div class="btns">${won && g.campaign ? `<button class="primary" data-a="continue">Keep playing</button><button data-a="restart">Play again</button>` : `<button class="primary" data-a="restart">Play again</button>`}<button data-a="replay">Export replay</button></div>`);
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
    this.showModal(`<h1>Benchmark done</h1>
      <p>${r.solverActual} · readback ${r.config.readback} · ${r.config.frames} frames · ${r.device.renderer}</p>
      <table class="vt"><tr><th>Metric</th><th>median</th><th>p99</th></tr>
      <tr><td>frame ms</td><td>${f.median.toFixed(2)}</td><td>${f.p99.toFixed(2)}</td></tr>
      <tr><td>work ms</td><td>${r.summary.workMs.median.toFixed(2)}</td><td>${r.summary.workMs.p99.toFixed(2)}</td></tr>
      <tr><td>heat ms</td><td>${r.summary.heatMs.median.toFixed(2)}</td><td>${r.summary.heatMs.p99.toFixed(2)}</td></tr>
      <tr><td>readback block ms</td><td>${r.summary.readbackBlockMs.median.toFixed(3)}</td><td>${r.summary.readbackBlockMs.p99.toFixed(3)}</td></tr>
      <tr><td>readback latency (frames)</td><td>${r.summary.readbackLatencyFrames.median.toFixed(1)}</td><td>${r.summary.readbackLatencyFrames.p99.toFixed(1)}</td></tr></table>
      <div class="btns"><button data-a="benchCsv">CSV</button><button data-a="benchJson">JSON</button><button class="primary" data-a="restart">Back to game</button></div>`);
  }
}

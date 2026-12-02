/**
 * The asset pack's UI kit for the DOM HUD: icons, 9-slice buttons and panels, bars,
 * currency pills, slots, price tags and badges (the touch layout is in touch.css). The CSS is injected
 * from here because the image URLs depend on the deploy base path.
 */
import type { BuildingType, ResourceKey } from '../game/config';
import { ASSET_BASE, type Atlas } from '../render/atlas';

export const ui = (name: string): string => `${ASSET_BASE}ui/${name}.png`;
export const tex = (name: string): string => `${ASSET_BASE}tex/tex_${name}.jpg`;

/** An icon from the kit as an <img>. */
export const ic = (name: string, cls = 'uic'): string => `<img class="${cls}" src="${ui(name)}" alt="" draggable="false">`;

export const RES_ICON: Record<ResourceKey, string> = { food: 'icon_meat_stack', wood: 'icon_wood', coal: 'icon_coal', iron: 'icon_iron', cash: 'icon_cash' };
/** Price tags show the same icons as the stock bar. */
export const COST_ICON: Record<ResourceKey, string> = { ...RES_ICON };

/** 9-slice: `name` with slice insets (pack px) drawn at half size. */
function slice(name: string, t: number, r: number, b: number, l: number): string {
  return `border: 0 solid transparent; border-image: url(${ui(name)}) ${t} ${r} ${b} ${l} fill / ${t / 2}px ${r / 2}px ${b / 2}px ${l / 2}px; background: none;`;
}

const BTN = (c: string) => slice(`btn_${c}`, 28, 28, 34, 28);

export function installSkin(): void {
  if (document.getElementById('kit-skin')) return;
  const css = `
.uic { width: 20px; height: 20px; object-fit: contain; vertical-align: middle; flex: none; filter: drop-shadow(0 2px 1px rgba(0, 0, 0, 0.35)); }
#hud button, .modal button, .modal h1 {
  text-shadow: -1px -1px 0 #1b2236, 1px -1px 0 #1b2236, -1px 1px 0 #1b2236, 1px 1px 0 #1b2236, 0 2px 0 #1b2236; }

/* kit buttons */
#hud button, .modal button { font: inherit; font-weight: 700; font-size: 15px; letter-spacing: 0.3px; ${BTN('grey')} color: #fff; box-shadow: none; padding: 6px 14px 9px; min-height: 34px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }
#hud button:active, .modal button:active { ${BTN('grey_pressed')} transform: translateY(1px); }
#hud button.primary, .modal button.primary { ${BTN('blue')} }
#hud button.primary:active, .modal button.primary:active { ${BTN('blue_pressed')} }
#hud button.danger, .modal button.danger { ${BTN('red')} }
#hud button.danger:active, .modal button.danger:active { ${BTN('red_pressed')} }
/* Modal buttons (Begin, the end screens): flat pills that match the Build button, not glossy kit art. */
#hud .modal button, .modal button, #hud .modal button:active, .modal button:active { border: 0; border-image: none; border-radius: 14px; background: var(--tile-hover); box-shadow: inset 0 0 0 1px var(--line);
  min-height: 44px; padding: 0 24px; font-size: 18px; letter-spacing: 0.8px; text-shadow: none; transition: background 0.12s, transform 0.12s, box-shadow 0.12s; }
#hud .modal button:hover, .modal button:hover { background: rgba(255, 255, 255, 0.16); }
#hud .modal button.primary, .modal button.primary, #hud .modal button.primary:active, .modal button.primary:active { min-width: 168px; background: var(--accent); box-shadow: 0 4px 14px rgba(47, 127, 200, 0.35), inset 0 0 0 1px rgba(255, 255, 255, 0.16); }
#hud .modal button.primary:hover, .modal button.primary:hover { background: #3a8ee0; box-shadow: 0 6px 18px rgba(58, 142, 224, 0.45), inset 0 0 0 1px rgba(255, 255, 255, 0.22); }
#hud .modal button.danger, .modal button.danger, #hud .modal button.danger:active, .modal button.danger:active { background: var(--bad); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.16); }
#hud .modal button:active, .modal button:active { transform: scale(0.97); filter: brightness(0.92); }
#hud .modal button:focus-visible, .modal button:focus-visible { outline: 2px solid var(--accent-hi); outline-offset: 3px; }
#hud button.on { ${BTN('blue')} }
#hud button.on:active { ${BTN('blue_pressed')} }
#hud button.heat { ${BTN('orange')} }
#hud button.heat:active { ${BTN('orange_pressed')} }
#hud button.blue { ${BTN('blue')} }
#hud button.blue:active { ${BTN('blue_pressed')} }
#hud button:disabled { filter: grayscale(0.8) opacity(0.6); cursor: not-allowed; }
#hud button .uic { width: 18px; height: 18px; margin-top: -2px; }
#hud button.close { width: 32px; height: 32px; min-height: 0; padding: 0; border: 0; border-image: none; flex: none;
  background: url(${ui('btn_round_red')}) center/contain no-repeat; }
#hud button.close .uic { width: 16px; height: 16px; margin-top: -3px; }

/* section titles on the kit ribbon */
.ribbon, .modal h1 { position: relative; isolation: isolate; color: #fff;
  text-shadow: -1px -1px 0 #1d4a7a, 1px -1px 0 #1d4a7a, -1px 1px 0 #1d4a7a, 1px 1px 0 #1d4a7a, 0 2px 0 #1d4a7a; }
/* The kit's title ribbon, turned from amber to ice blue (amber is kept for heat and fire). */
.ribbon::before, .modal h1::before { content: ''; position: absolute; inset: 0; z-index: -1;
  background: url(${ui('panel_title_ribbon')}) center/100% 100% no-repeat; filter: hue-rotate(178deg) saturate(0.85) brightness(1.08); }
.ribbon { display: inline-block; padding: 3px 30px 8px; font-size: 18px; letter-spacing: 0.6px; }
.modal h1 { display: block; width: min(320px, 90%); height: 50px; line-height: 42px; margin: 0 auto 10px; font-size: 28px; letter-spacing: 1px; }
.modal .uic { width: 22px; height: 22px; }
.modal .uic.todo { filter: grayscale(1) opacity(0.45); }

/* inspector title over the building's material */
#hud .inspect h2 { color: #fff; margin: -2px -2px 10px; padding: 7px 12px; border-radius: 12px; justify-content: flex-start;
  background: linear-gradient(#2c3a57, #222d45); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.1); }

/* resources */
#hud .res .ic .uic { width: 26px; height: 26px; }

/* bars: kit fills on a frosted track */
#hud .hbar { flex: 1; min-width: 70px; height: 12px; padding: 2px; border-radius: 8px; background: rgba(28, 43, 71, 0.14); box-shadow: inset 0 1px 2px rgba(28,43,71,0.2); }
#hud .hbar > i { display: block; height: 8px; min-width: 8px; ${slice('bar_fill_green', 0, 12, 0, 12)} transition: width 0.3s; }
#hud .hbar.warm > i { border-image-source: url(${ui('bar_fill_orange')}); }
#hud .hbar.food > i { border-image-source: url(${ui('bar_fill_red')}); }
#hud .hbar.prog > i { border-image-source: url(${ui('bar_fill_blue')}); }
#hud .hi .uic { width: 17px; height: 17px; }
#hud .bar { flex: none; width: 64px; height: 10px; background: url(${ui('hp_bg')}) center/100% 100%; padding: 2px; }
#hud .bar > i { display: block; height: 6px; background: url(${ui('hp_fill_green')}) center/100% 100%; }
#hud .bar.cold > i { background-image: url(${ui('hp_fill_yellow')}); }
#hud .bar.cold.bad > i { background-image: url(${ui('hp_fill_red')}); }

/* Square action buttons are flat tiles on the dark dock, not kit buttons */
#hud button.sq, #hud button.sq:active { border: 1px solid var(--line); border-image: none; background: var(--tile); padding: 0; min-height: 0; text-shadow: none; box-shadow: none; }
#hud button.sq:hover { background: var(--tile-hover); }
#hud button.sq.on { background: rgba(240, 138, 28, 0.22); border-color: rgba(240, 138, 28, 0.7); }
#hud button.sq .uic { width: 30px; height: 30px; margin: 0; }
#hud button.sq .badge { text-shadow: none; }

/* (The story card's navy plate and ice rim are drawn in style.css, shared with the notices. It used to
   take the kit's panel_frost image, which has snow drifted on its top corners.) */
/* Tabs: flat, the open one in ice blue */
#hud .jtabs button, #hud .jtabs button:active { flex: 1; min-height: 0; padding: 7px 10px; border: 0; border-image: none; border-radius: 10px; background: none; color: var(--ink-dim); font-size: 15px; text-shadow: none; box-shadow: none; }
#hud .jtabs button:hover { background: var(--tile-hover); }
#hud .jtabs button.on { background: linear-gradient(#3f8fdc, #2a6fb8); color: #fff; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3); }

/* The dock's two round buttons: a white rim round a coloured face, gold for Character, blue for Build */
#hud .roundbtn { position: relative; width: 58px; height: 58px; margin: 0; min-height: 0; padding: 0; border: 3px solid #fff; border-image: none; border-radius: 50%;
  display: grid; place-items: center; box-shadow: 0 3px 10px rgba(0, 0, 0, 0.35); text-shadow: none; transition: background 0.12s, transform 0.12s; }
#hud .roundbtn .glyph { width: 42px; height: 42px; display: block; object-fit: contain; filter: drop-shadow(0 2px 2px rgba(10, 20, 40, 0.35)); transition: transform 0.16s cubic-bezier(0.3, 1.6, 0.5, 1); }
#hud .roundbtn:active { border-image: none; transform: scale(0.96); }
#hud .roundbtn:active .glyph { transition-duration: 0.05s; }
#hud .roundbtn .badge { top: -5px; right: -5px; }
#hud .bagbtn { background: #f2b52a; }
#hud .bagbtn:hover { background: #f7c443; }
#hud .bagbtn:active { background: #d99c16; }
#hud .bagbtn .glyph { transform-origin: 50% 20%; }
#hud .bagbtn:hover .glyph { transform: rotate(-7deg) scale(1.06); }
#hud .bagbtn:active .glyph { transform: rotate(5deg) scale(0.98); }
#hud .buildbtn { background: var(--accent); }
#hud .buildbtn:hover { background: #3a8ee0; }
#hud .buildbtn:active { background: #276db0; }
#hud .buildbtn .glyph { width: 46px; height: 46px; transform-origin: 30% 78%; }
#hud .buildbtn:hover .glyph { transform: rotate(-14deg) scale(1.06); }
#hud .buildbtn:active .glyph { transform: rotate(16deg) scale(0.98); }

/* cards */
#hud .card .lock { position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; }
#hud .card .cost { ${slice('hud_price_tag', 0, 22, 0, 22)} color: #2a3550; font-weight: 700; font-size: 14px; display: inline-flex; gap: 6px; align-items: center; padding: 2px 10px; margin-top: 4px; flex-wrap: wrap; justify-content: center; }
#hud .card .cost .uic { width: 15px; height: 15px; margin-right: 1px; }
#hud .card.cant .cost { color: #8a96ad; }

/* rows, toasts, chips, prompt */
#hud .row .uic.state { width: 22px; height: 22px; }
#hud .row .uic.state.todo { filter: grayscale(1) opacity(0.45); }
#hud .row .mini { width: 28px; height: 28px; object-fit: contain; flex: none; }
#hud .toast .uic { width: 22px; height: 22px; }
#hud .chip .uic { width: 18px; height: 18px; }
#hud .prompt { ${slice('hud_price_tag', 0, 22, 0, 22)} color: #2a3550; }
#hud .prompt .uic { width: 18px; height: 18px; }
.floater .uic { width: 22px; height: 22px; margin-right: 3px; }

@media (max-width: 640px) {
  #hud .roundbtn { width: 52px; height: 52px; }
  #hud .roundbtn .glyph { width: 37px; height: 37px; }
  #hud .buildbtn .glyph { width: 41px; height: 41px; }
  #hud .hbar { min-width: 50px; height: 10px; }
  #hud .hbar > i { height: 6px; }
}
`;
  const el = document.createElement('style');
  el.id = 'kit-skin';
  el.textContent = css;
  document.head.append(el);
}

/** Sprite parts (atlas name, tile x, tile y, extra pixel lift) that make up a building's picture. */
// The redesigned buildings (tools/pack_buildings.py, 2026-12-01) as the build menu shows them.
export const CARD_PARTS: Record<BuildingType, [string, number, number, number?][]> = {
  furnace: [['building_furnace_cold', 0, 0], ['fx_flame_large_sheet:4', 0, 0, 22]],
  campfire: [['bld_campfire_lit', 0, 0]],
  tent: [['bld_tent', 0, 0]],
  yurt: [['bld_yurt', 0, 0]],
  cabin: [['bld_cabin', 0, 0]],
  sawmill: [['bld_sawmill', 0, 0]],
  mine: [['building_mine', 0, 0]],
  greenhouse: [['bld_greenhouse', 0, 0]],
  cookhouse: [['bld_cookhouse', 0, 0]],
  meatrack: [['building_meat_rack', 0, 0]],
  storage: [['bld_storage', 0, 0]],
  heater: [['prop_coal_pile', 0.25, 0.7], ['prop_barrel', 0.55, 0.45], ['fx_flame_small_sheet:2', 0.55, 0.45, 42]],
  wall: [['bld_wall_x', 0, 0.5]], // no pillar (the user, 2026-12-01)
  gate: [['bld_gate_x_closed', 0, 0]],
  gatev: [['bld_gate_y_closed', 0, 0]],
  lamp: [['fx_torch_sheet:0', 0.5, 0.5]],
  watchtower: [['bld_watchtower', 0, 0]],
  woodpile: [['zone_wood_drop', 0, 0], ['log_pile', 1, 1]],
  larder: [['zone_meat_drop', 0, 0], ['item_meat_stack', 1, 1]], // no drumstick beside it (the user, 2026-12-01); centred like the other stores
  tradepost: [['zone_cash_collect', 0, 0], ['item_cash_pile', 1, 1]],
};

/** Compose a building picture from atlas sprites (iso placement at pack scale), fitted into w x h. */
export function composeImage(atlas: Atlas, parts: [string, number, number, number?][], w: number, h: number): string {
  const placed = parts.map(([name, tx, ty, lift]) => {
    const r = atlas.rects[name] ?? atlas.rects.px;
    const sx = (tx - ty) * 64 - r[5];
    const sy = (tx + ty) * 32 - (lift ?? 0) - r[6];
    return { r, sx, sy, d: name.startsWith('zone_') ? -1 : tx + ty };
  }).sort((a, b) => a.d - b.d);
  const x0 = Math.min(...placed.map((p) => p.sx));
  const y0 = Math.min(...placed.map((p) => p.sy));
  const x1 = Math.max(...placed.map((p) => p.sx + p.r[3]));
  const y1 = Math.max(...placed.map((p) => p.sy + p.r[4]));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const k = Math.min((w - 6) / (x1 - x0), (h - 6) / (y1 - y0));
  const ox = (w - (x1 - x0) * k) / 2;
  const oy = (h - (y1 - y0) * k) / 2;
  for (const p of placed) {
    const [page, x, y, sw, sh] = p.r;
    ctx.drawImage(atlas.pages[page], x, y, sw, sh, ox + (p.sx - x0) * k, oy + (p.sy - y0) * k, sw * k, sh * k);
  }
  return c.toDataURL();
}

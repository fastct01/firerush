/**
 * Sprite atlas built from the Firerush asset pack (see tools/pack_assets.py): every
 * sprite and every frame of every sheet, trimmed and packed onto 2048² pages that are
 * uploaded as one mipmapped texture array, so the whole scene still draws in one call.
 *
 * Pack images are drawn at 1x = a 128x64 tile, twice the game's iso pixels, so frame
 * sizes and anchors are halved here: a frame drawn at scale 1 sits exactly on its tile.
 */
import type { SpriteFrame } from '../engine/spriteBatch';

/** Pack pixels per game iso pixel. */
export const PACK_SCALE = 2;

export interface SheetInfo { cols: number; rows: number; fps: number; loop: boolean; dirs: boolean }

export interface AtlasExtra {
  /** Flame base / chimney mouth, relative to the sprite origin, in game pixels. */
  fire_at?: [number, number];
  smoke_at?: [number, number];
  footprint?: [number, number];
  /**
   * The furnace's firebox opening [x0, y0, x1, y1], relative to the sprite origin, in game pixels; or, on the
   * redesigned buildings (bld_*), which face their door is on as drawn ({side, at}, tools/pack_buildings.py).
   */
  door?: [number, number, number, number] | { side: 'x' | 'y'; at: number };
  /** The redesigned buildings' lamps and windows: where they glow (game pixels from the sprite origin), how big, and when. */
  lights?: AtlasLight[];
}

/** A light on a building: a soft glow drawn at night (atlas extra `lights`). */
export interface AtlasLight { at: [number, number]; r: number; color: string; a: number; when: 'occupied' | 'night' | 'working' }

export interface Atlas {
  texture: WebGLTexture;
  frames: Record<string, SpriteFrame>;
  sheets: Record<string, SheetInfo>;
  extra: Record<string, AtlasExtra>;
  /** Page images, for drawing sprites into the DOM HUD (build cards, portraits). */
  pages: HTMLImageElement[];
  /** Raw page rectangles in pack pixels: [page, x, y, w, h, originX, originY]. */
  rects: Record<string, number[]>;
  /** Frame `i` of sheet `name` (or the still `name` itself). */
  frame(name: string, i?: number): SpriteFrame;
  /** Frame of a directional sheet: row = facing (0..7), column = animation frame. */
  dirFrame(name: string, dir: number, i: number): SpriteFrame;
}

interface AtlasJson {
  page: number;
  pages: number;
  frames: Record<string, number[]>;
  sheets: Record<string, SheetInfo>;
  extra: Record<string, AtlasExtra>;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(`Could not load ${url}`));
    im.src = url;
  });
}

export const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

/** `onProgress` hears of each page as it arrives (the loading screen's bar, main.ts). */
export async function loadAtlas(gl: WebGL2RenderingContext, onProgress?: (done: number, total: number) => void): Promise<Atlas> {
  const res = await fetch(`${ASSET_BASE}atlas.json`);
  if (!res.ok) throw new Error('Could not load the sprite atlas (run tools/pack_assets.py)');
  const json = (await res.json()) as AtlasJson;
  let done = 0;
  const pages = await Promise.all(Array.from({ length: json.pages }, (_, i) => loadImage(`${ASSET_BASE}atlas${i}.png`).then((im) => { onProgress?.(++done, json.pages); return im; })));

  const size = json.page;
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  const levels = Math.floor(Math.log2(size)) + 1;
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, size, size, pages.length);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  pages.forEach((im, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, im));
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const k = 1 / PACK_SCALE;
  const frames: Record<string, SpriteFrame> = {};
  for (const [name, [page, x, y, w, h, ox, oy, s = 1]] of Object.entries(json.frames)) {
    const q = k * s; // an eighth number is the scale of a sprite stored below the pack's 1x size (the mutant pack)
    frames[name] = { layer: page, u0: x / size, v0: y / size, u1: (x + w) / size, v1: (y + h) / size, w: w * q, h: h * q, ax: ox * q, ay: oy * q };
  }
  const extra: Record<string, AtlasExtra> = {};
  for (const [name, e] of Object.entries(json.extra)) {
    extra[name] = {
      ...e,
      fire_at: e.fire_at ? [e.fire_at[0] * k, e.fire_at[1] * k] : undefined,
      smoke_at: e.smoke_at ? [e.smoke_at[0] * k, e.smoke_at[1] * k] : undefined,
      door: Array.isArray(e.door) ? [e.door[0] * k, e.door[1] * k, e.door[2] * k, e.door[3] * k] : e.door,
      lights: e.lights?.map((l) => ({ ...l, at: [l.at[0] * k, l.at[1] * k] as [number, number], r: l.r * k })),
    };
  }
  const missing = frames.px;
  const frame = (name: string, i?: number): SpriteFrame => frames[i === undefined ? name : `${name}:${i}`] ?? frames[name] ?? missing;
  const dirFrame = (name: string, dir: number, i: number): SpriteFrame => {
    const sh = json.sheets[name];
    if (!sh) return frame(name);
    return frames[`${name}:${(dir % sh.rows) * sh.cols + (i % sh.cols)}`] ?? missing;
  };
  return { texture, frames, sheets: json.sheets, extra, pages, rects: json.frames, frame, dirFrame };
}

/** Draw an atlas sprite into a canvas (for HUD images), fitted into w x h. */
export function spriteImage(atlas: Atlas, name: string, w: number, h: number, pad = 4): string {
  const r = atlas.rects[name];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  if (!r) return c.toDataURL();
  const [page, x, y, sw, sh] = r;
  const k = Math.min((w - pad * 2) / sw, (h - pad * 2) / sh);
  c.getContext('2d')!.drawImage(atlas.pages[page], x, y, sw, sh, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k);
  return c.toDataURL();
}

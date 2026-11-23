/**
 * Footprints and trails in the snow layer of the endless world.
 *
 * A byte per cell (0 = fresh, untouched snow, 255 = trodden down to the ground) at
 * `TRAIL_RES` cells per tile, stored sparsely in chunks of `TRAIL_CHUNK` x
 * `TRAIL_CHUNK` cells that exist only where someone has walked. Falling snow fills
 * prints back in; chunks that are fully refilled are dropped again, so memory and
 * cost follow where people actually walk, not how far the world extends.
 */
export const TRAIL_RES = 12;
/** Chunk edge in cells (4 tiles). */
export const TRAIL_CHUNK = 48;
const OFF = 32768;

export class SnowTrails {
  private chunks = new Map<number, Uint8Array>();
  /** Chunks changed since the renderer last uploaded them. */
  readonly dirty = new Set<number>();
  /** Fractional refill carried between ticks. */
  private carry = 0;

  static key(cx: number, cy: number): number { return (cx + OFF) * 65536 + (cy + OFF); }
  static keyX(k: number): number { return Math.floor(k / 65536) - OFF; }
  static keyY(k: number): number { return (k % 65536) - OFF; }

  /** Cell data of a chunk, or undefined if nobody has walked there. */
  chunkData(key: number): Uint8Array | undefined { return this.chunks.get(key); }

  private cell(i: number, j: number, create: boolean): [Uint8Array, number, number] | null {
    const cx = Math.floor(i / TRAIL_CHUNK);
    const cy = Math.floor(j / TRAIL_CHUNK);
    const key = SnowTrails.key(cx, cy);
    let c = this.chunks.get(key);
    if (!c) {
      if (!create) return null;
      c = new Uint8Array(TRAIL_CHUNK * TRAIL_CHUNK);
      this.chunks.set(key, c);
    }
    return [c, (j - cy * TRAIL_CHUNK) * TRAIL_CHUNK + (i - cx * TRAIL_CHUNK), key];
  }

  /** Press an elliptical print centred at tile coords (x, y). `rx/ry` in tiles, `depth` 0..1. */
  stamp(x: number, y: number, rx: number, ry: number, depth: number, angle = 0, add = false): void {
    const cx = x * TRAIL_RES;
    const cy = y * TRAIL_RES;
    const ax = rx * TRAIL_RES;
    const ay = ry * TRAIL_RES;
    const r = Math.ceil(Math.max(ax, ay)) + 1;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const v = Math.round(depth * 255);
    for (let j = Math.floor(cy - r); j <= cy + r; j++) {
      for (let i = Math.floor(cx - r); i <= cx + r; i++) {
        const dx = i + 0.5 - cx;
        const dy = j + 0.5 - cy;
        const u = (dx * c + dy * s) / ax;
        const q = (-dx * s + dy * c) / ay;
        const d2 = u * u + q * q;
        if (d2 > 1) continue;
        const val = Math.round(v * (1 - d2 * d2)); // soft-edged bowl
        const [data, k, key] = this.cell(i, j, true)!;
        // Footprints keep the deepest press; trampling ('add') packs a path down over time.
        const next = add ? Math.min(255, data[k] + val) : Math.max(data[k], val);
        if (next !== data[k]) {
          data[k] = next;
          this.dirty.add(key);
        }
      }
    }
  }

  /** Falling snow refills prints: `perSecond` is the fraction of full depth filled per second. */
  refill(dt: number, perSecond: number): void {
    this.carry += dt * perSecond * 255;
    const step = Math.floor(this.carry);
    if (step < 1) return;
    this.carry -= step;
    for (const [key, data] of this.chunks) {
      let any = false;
      for (let k = 0; k < data.length; k++) {
        const v = data[k];
        if (!v) continue;
        const n = v > step ? v - step : 0;
        data[k] = n;
        if (n) any = true;
      }
      this.dirty.add(key);
      if (!any) this.chunks.delete(key);
    }
  }

  /** Packed-ness 0..1 at tile coords. */
  sample(x: number, y: number): number {
    const c = this.cell(Math.floor(x * TRAIL_RES), Math.floor(y * TRAIL_RES), false);
    return c ? c[0][c[1]] / 255 : 0;
  }

  get activeChunks(): number { return this.chunks.size; }
}

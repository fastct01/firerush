/**
 * Isometric (2:1 dimetric) camera. World units are tiles (x, y on the ground, z up).
 * Screen pixels at zoom 1:  sx = (x - y) * TW/2,  sy = (x + y) * TH/2 - z * TH.
 */
export const TILE_W = 64;
export const TILE_H = 32;

export function isoX(x: number, y: number): number { return (x - y) * (TILE_W / 2); }
export function isoY(x: number, y: number, z = 0): number { return (x + y) * (TILE_H / 2) - z * TILE_H; }

export class Camera {
  /** Centre of the view in iso pixel space. */
  cx = 0;
  cy = 0;
  zoom = 1;
  minZoom = 0.35;
  maxZoom = 3;
  viewW = 1;
  viewH = 1;
  /** Device pixel ratio applied to the drawing buffer. */
  dpr = 1;

  setViewport(cssW: number, cssH: number, dpr: number): void {
    this.viewW = cssW;
    this.viewH = cssH;
    this.dpr = dpr;
  }

  lookAtTile(x: number, y: number): void {
    this.cx = isoX(x, y);
    this.cy = isoY(x, y);
  }

  /** Uniform (scaleX, scaleY, offsetX, offsetY) mapping iso pixels to clip space. */
  clipTransform(): [number, number, number, number] {
    const sx = (2 * this.zoom) / this.viewW;
    const sy = (-2 * this.zoom) / this.viewH;
    return [sx, sy, -this.cx * sx, -this.cy * sy];
  }

  /** CSS pixel -> iso pixel. */
  screenToIso(px: number, py: number): [number, number] {
    return [(px - this.viewW / 2) / this.zoom + this.cx, (py - this.viewH / 2) / this.zoom + this.cy];
  }

  /** CSS pixel -> ground tile coordinate (continuous, z = 0). */
  screenToTile(px: number, py: number): [number, number] {
    const [ix, iy] = this.screenToIso(px, py);
    const a = ix / (TILE_W / 2);
    const b = iy / (TILE_H / 2);
    return [(a + b) / 2, (b - a) / 2];
  }

  tileToScreen(x: number, y: number, z = 0): [number, number] {
    return [(isoX(x, y) - this.cx) * this.zoom + this.viewW / 2, (isoY(x, y, z) - this.cy) * this.zoom + this.viewH / 2];
  }

  zoomAt(px: number, py: number, factor: number): void {
    const [bx, by] = this.screenToIso(px, py);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom * factor));
    const [ax, ay] = this.screenToIso(px, py);
    this.cx += bx - ax;
    this.cy += by - ay;
  }

  pan(dxCss: number, dyCss: number): void {
    this.cx -= dxCss / this.zoom;
    this.cy -= dyCss / this.zoom;
  }

  /** Keep the view centre within the map diamond. */
  clampToMap(w: number, h: number): void {
    const [tx, ty] = [(this.cx / (TILE_W / 2) + this.cy / (TILE_H / 2)) / 2, (this.cy / (TILE_H / 2) - this.cx / (TILE_W / 2)) / 2];
    const cx = Math.min(Math.max(tx, 4), w - 4);
    const cy = Math.min(Math.max(ty, 4), h - 4);
    if (cx !== tx || cy !== ty) this.lookAtTile(cx, cy);
  }
}

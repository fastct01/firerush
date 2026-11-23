import type { Camera } from './camera';

/**
 * Unified mouse, keyboard and touch input.
 *  - one pointer drag pans, a short press is a tap / click
 *  - two-finger pinch zooms and pans, the mouse wheel zooms
 *  - keyboard state is polled each frame; key presses are also delivered as events
 */
export interface InputHandlers {
  onTap(px: number, py: number, button: number, touch: boolean): void;
  onHover(px: number, py: number): void;
  onKey(code: string): void;
}

const TAP_SLOP = 8;

export class Input {
  readonly keys = new Set<string>();
  hoverX = -1;
  hoverY = -1;
  private pointers = new Map<number, { x: number; y: number; sx: number; sy: number; moved: boolean; button: number }>();
  private pinchDist = 0;
  private pinchMid: [number, number] = [0, 0];
  /** Set while the user is dragging the map (UI can ignore hover then). */
  dragging = false;

  constructor(private el: HTMLElement, private camera: Camera, private h: InputHandlers) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    el.addEventListener('pointerleave', () => { this.hoverX = -1; });
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private local(e: PointerEvent | WheelEvent): [number, number] {
    const r = this.el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private down = (e: PointerEvent): void => {
    this.el.setPointerCapture(e.pointerId);
    const [x, y] = this.local(e);
    this.pointers.set(e.pointerId, { x, y, sx: x, sy: y, moved: false, button: e.button });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchMid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      a.moved = b.moved = true; // a pinch is never a tap
    }
  };

  private move = (e: PointerEvent): void => {
    const [x, y] = this.local(e);
    if (e.pointerType === 'mouse') {
      this.hoverX = x;
      this.hoverY = y;
      this.h.onHover(x, y);
    }
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;
    if (!p.moved && Math.hypot(x - p.sx, y - p.sy) > TAP_SLOP) p.moved = true;
    if (this.pointers.size === 1 && p.moved) {
      this.dragging = true;
      this.camera.pan(dx, dy);
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      if (this.pinchDist > 0) this.camera.zoomAt(mid[0], mid[1], dist / this.pinchDist);
      this.camera.pan(mid[0] - this.pinchMid[0], mid[1] - this.pinchMid[1]);
      this.pinchDist = dist;
      this.pinchMid = mid;
    }
  };

  private up = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (p && !p.moved && this.pointers.size === 0) {
      if (e.pointerType !== 'mouse') {
        // Touch: treat the tap position as the hover position (placement preview).
        this.hoverX = p.x;
        this.hoverY = p.y;
        this.h.onHover(p.x, p.y);
      }
      this.h.onTap(p.x, p.y, p.button, e.pointerType !== 'mouse');
    }
    if (this.pointers.size === 0) this.dragging = false;
    if (this.pointers.size < 2) this.pinchDist = 0;
  };

  private cancel = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.dragging = false;
  };

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const [x, y] = this.local(e);
    this.camera.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015));
  };

  private keydown = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    if (!this.keys.has(e.code)) this.h.onKey(e.code);
    this.keys.add(e.code);
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  };

  /** Movement keys as a screen-space vector (x right, y down), each in -1..1. */
  moveKeys(): [number, number] {
    const k = this.keys;
    const x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const y = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    return [x, y];
  }

  /** Keyboard zooming, plus WASD panning when `pan` is set (no villager to control). */
  update(dt: number, pan = true): void {
    const speed = pan ? 700 * dt : 0;
    let dx = 0;
    let dy = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy += speed;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy -= speed;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx += speed;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx -= speed;
    if (dx || dy) this.camera.pan(dx, dy);
    if (this.keys.has('Equal') || this.keys.has('NumpadAdd')) this.camera.zoomAt(this.camera.viewW / 2, this.camera.viewH / 2, 1 + dt * 1.5);
    if (this.keys.has('Minus') || this.keys.has('NumpadSubtract')) this.camera.zoomAt(this.camera.viewW / 2, this.camera.viewH / 2, 1 / (1 + dt * 1.5));
  }
}

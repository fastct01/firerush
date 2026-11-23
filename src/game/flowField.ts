/**
 * Flow-field pathfinding (Emerson, 2013): one Dijkstra integration field per
 * destination, shared by every survivor heading there. Survivors then just
 * step to the neighbouring tile with the lowest integrated cost.
 *
 * The world is endless, so every field covers a bounded window of tiles.
 */

export interface Grid {
  passable(x: number, y: number): boolean;
}

export interface Window { x0: number; y0: number; w: number; h: number }

export type Tile = [number, number];

/** Cost-to-goal for every tile of a window (Infinity outside it or if unreachable). */
export class FlowField {
  constructor(readonly win: Window, readonly dist: Float32Array) {}
  get(x: number, y: number): number {
    const lx = x - this.win.x0;
    const ly = y - this.win.y0;
    if (lx < 0 || ly < 0 || lx >= this.win.w || ly >= this.win.h) return Infinity;
    return this.dist[ly * this.win.w + lx];
  }
}

const DIRS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

/** Binary min-heap of indices keyed by cost. */
class Heap {
  private idx: number[] = [];
  private key: number[] = [];
  get size(): number { return this.idx.length; }
  push(i: number, k: number): void {
    this.idx.push(i);
    this.key.push(k);
    let c = this.idx.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (this.key[p] <= this.key[c]) break;
      this.swap(c, p);
      c = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.idx[0], this.key[0]];
    const li = this.idx.pop()!;
    const lk = this.key.pop()!;
    if (this.idx.length) {
      this.idx[0] = li;
      this.key[0] = lk;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < this.key.length && this.key[l] < this.key[m]) m = l;
        if (r < this.key.length && this.key[r] < this.key[m]) m = r;
        if (m === c) break;
        this.swap(c, m);
        c = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number): void {
    [this.idx[a], this.idx[b]] = [this.idx[b], this.idx[a]];
    [this.key[a], this.key[b]] = [this.key[b], this.key[a]];
  }
}

/** Integration field over `win` towards the goal tiles. */
export function integrationField(grid: Grid, goals: Tile[], win: Window): FlowField {
  const { x0, y0, w, h } = win;
  const dist = new Float32Array(w * h).fill(Infinity);
  // Passability of the window, read once.
  const open = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) open[y * w + x] = grid.passable(x0 + x, y0 + y) ? 1 : 0;
  const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && open[y * w + x] === 1;
  const heap = new Heap();
  for (const [gx, gy] of goals) {
    const lx = gx - x0;
    const ly = gy - y0;
    if (lx < 0 || ly < 0 || lx >= w || ly >= h) continue;
    dist[ly * w + lx] = 0;
    heap.push(ly * w + lx, 0);
  }
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]) continue;
    const x = i % w;
    const y = (i / w) | 0;
    for (const [dx, dy, c] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!ok(nx, ny)) continue;
      // No corner cutting through blocked tiles.
      if (dx && dy && (!ok(x + dx, y) || !ok(x, y + dy))) continue;
      const ni = ny * w + nx;
      // Keys must be rounded exactly like the Float32Array storage, otherwise the
      // "stale entry" check above (d > dist[i]) would skip valid entries.
      const nd = Math.fround(d + c);
      if (nd < dist[ni]) {
        dist[ni] = nd;
        heap.push(ni, nd);
      }
    }
  }
  return new FlowField(win, dist);
}

/** Passable tiles 4-adjacent to a rectangular footprint (the "doors" of a building). */
export function footprintGoals(grid: Grid, x: number, y: number, w: number, h: number): Tile[] {
  const out: Tile[] = [];
  const add = (tx: number, ty: number) => { if (grid.passable(tx, ty)) out.push([tx, ty]); };
  for (let i = 0; i < w; i++) { add(x + i, y - 1); add(x + i, y + h); }
  for (let j = 0; j < h; j++) { add(x - 1, y + j); add(x + w, y + j); }
  return out;
}

/** Next tile to move to from (x, y) following the field, or null if at a goal / stuck. */
export function nextTile(grid: Grid, field: FlowField, x: number, y: number): Tile | null {
  const here = field.get(x, y);
  if (here === 0) return null;
  let best: Tile | null = null;
  let bestD = here;
  for (const [dx, dy] of DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (!grid.passable(nx, ny)) continue;
    if (dx && dy && (!grid.passable(x + dx, y) || !grid.passable(x, y + dy))) continue;
    const d = field.get(nx, ny);
    if (d < bestD) {
      bestD = d;
      best = [nx, ny];
    }
  }
  return best;
}

/** Nearest passable tile by BFS (used to rescue survivors walled in by a new building). */
export function nearestPassable(grid: Grid, x: number, y: number, maxR = 40): Tile | null {
  if (grid.passable(x, y)) return [x, y];
  const seen = new Set<number>([x * 100003 + y]);
  const q: Tile[] = [[x, y]];
  for (let head = 0; head < q.length; head++) {
    const [cx, cy] = q[head];
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (Math.abs(nx - x) > maxR || Math.abs(ny - y) > maxR) continue;
      const k = nx * 100003 + ny;
      if (seen.has(k)) continue;
      seen.add(k);
      if (grid.passable(nx, ny)) return [nx, ny];
      q.push([nx, ny]);
    }
  }
  return null;
}

/** Cache of fields keyed by destination; cleared when the map changes. */
export class FlowFieldCache {
  private fields = new Map<string, FlowField>();
  private version = -1;
  builds = 0;
  constructor(private grid: Grid & { version: number }) {}
  get(key: string, goals: () => Tile[], win: Window): FlowField {
    if (this.grid.version !== this.version) {
      this.fields.clear();
      this.version = this.grid.version;
    }
    let f = this.fields.get(key);
    if (!f) {
      f = integrationField(this.grid, goals(), win);
      this.fields.set(key, f);
      this.builds++;
    }
    return f;
  }
}

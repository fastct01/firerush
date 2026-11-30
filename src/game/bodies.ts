/**
 * The solid part of each building, as the hero bumps into it: the walls, posts and props you
 * can see standing on the ground, not the whole square of tiles the building was placed on.
 * So you can step into the corners round the furnace's octagonal base, walk under a
 * watchtower between its legs, cross the open front of a cookhouse, and go right up behind a
 * cabin, where it hides you.
 *
 * Shapes are in tiles from the footprint's top corner (x right-down, y left-down on screen),
 * measured from the sprites where they meet the ground (the lowest solid pixel of each
 * column), so what you see is what you bump into. `height` (tiles) is how tall the building
 * stands, for telling when it hides someone behind it.
 *
 * Only the hero uses these. Villagers, animals and every path search still treat the whole
 * footprint as blocked, so the settlement benchmark and the AI are unchanged.
 */
import type { BuildingType } from './config';

export type Part =
  | { box: [number, number, number, number] } // x0, y0, x1, y1
  | { round: [number, number, number] } // x, y, radius
  | { poly: [number, number][] }; // a convex outline

/** `open`: you can see through it (legs, posts), so it never hides anyone. */
export interface Body { parts: Part[]; height: number; open?: boolean }

export const BODIES: Partial<Record<BuildingType, Body>> = {
  // The stone base is an octagon inside the 3x3, its corners cut 0.86 back; the tower stands on it.
  furnace: { parts: [{ poly: [[1, 0.14], [2, 0.14], [2.86, 1], [2.86, 2], [2, 2.86], [1, 2.86], [0.14, 2], [0.14, 1]] }], height: 2.5 },
  tent: { parts: [{ box: [0.1, 0.1, 1.75, 1.45] }], height: 1.4 },
  yurt: { parts: [{ round: [1, 1, 0.88] }], height: 1.3 },
  cabin: { parts: [{ box: [0, 0.05, 2.05, 1.86] }], height: 2.5 },
  // The house fills the back of the plot; the front corner is open ground with a chopping stump.
  cookhouse: { parts: [{ box: [0, 0, 2.25, 2.05] }, { round: [2.62, 1.64, 0.2] }], height: 2.6 },
  sawmill: { parts: [{ box: [0.05, 0.05, 2.55, 2.05] }], height: 2.3 },
  // The barn, the crates stacked at its front corner and a barrel by the door.
  storage: { parts: [{ box: [0.35, 0.1, 2.54, 2.26] }, { box: [2.5, 1.5, 3.18, 2.32] }, { round: [0.42, 2.62, 0.17] }], height: 2.4 },
  greenhouse: { parts: [{ box: [0.12, 0.15, 1.91, 1.92] }], height: 1.6 },
  // Four legs and the foot of the ladder: you can walk in under the platform.
  watchtower: {
    parts: [{ round: [0.17, 0.17, 0.09] }, { round: [1.2, 0.17, 0.09] }, { round: [0.17, 1.2, 0.09] }, { round: [1.2, 1.2, 0.09] }, { box: [0.42, 1.22, 0.8, 1.42] }],
    height: 3.3,
    open: true,
  },
  // The two posts and the bar of hanging meat between them, and the block in front.
  meatrack: { parts: [{ box: [0.08, 0.12, 1.56, 0.42] }, { round: [1.33, 0.98, 0.17] }], height: 1.4, open: true },
  // The rock hill at the back and the coal cart on the rails; the rails themselves are flat.
  mine: { parts: [{ poly: [[0, 0], [1.82, 0], [2.1, 1], [1.95, 1.38], [1.35, 1.28], [0, 1]] }, { box: [0.75, 1.3, 1.3, 2.02] }], height: 1.6 },
  heater: { parts: [{ round: [0.55, 0.45, 0.2] }, { round: [0.25, 0.7, 0.22] }], height: 0.8 },
  campfire: { parts: [{ round: [0.5, 0.5, 0.3] }], height: 0.5 },
};

/** The outline of a part placed at (ox, oy): a convex polygon (clockwise on screen), or a circle. */
function shape(p: Part, ox: number, oy: number): { pts: [number, number][] } | { c: [number, number, number] } {
  if ('round' in p) return { c: [ox + p.round[0], oy + p.round[1], p.round[2]] };
  if ('box' in p) {
    const [x0, y0, x1, y1] = p.box;
    return { pts: [[ox + x0, oy + y0], [ox + x1, oy + y0], [ox + x1, oy + y1], [ox + x0, oy + y1]] };
  }
  return { pts: p.poly.map(([x, y]) => [ox + x, oy + y] as [number, number]) };
}

/**
 * Push a round body (centre x, y, radius r) out of one part of a building at (ox, oy): the
 * nearest spot just clear of it, or null when they do not touch. From inside a part it leaves
 * by the nearest edge, so nothing can end up stuck in a wall.
 */
export function pushOut(x: number, y: number, r: number, part: Part, ox: number, oy: number): [number, number] | null {
  const s = shape(part, ox, oy);
  if ('c' in s) {
    const [cx, cy, cr] = s.c;
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d >= cr + r) return null;
    const nx = d > 1e-6 ? dx / d : 1;
    const ny = d > 1e-6 ? dy / d : 0;
    return [cx + nx * (cr + r), cy + ny * (cr + r)];
  }
  const P = s.pts;
  let inside = true;
  let best = Infinity;
  let qx = 0;
  let qy = 0;
  let ex = 0;
  let ey = 0;
  // The outline's winding, so that "inside" is the same side of every edge.
  let area = 0;
  for (let i = 0; i < P.length; i++) {
    const [ax, ay] = P[i];
    const [bx, by] = P[(i + 1) % P.length];
    area += ax * by - bx * ay;
  }
  const turn = area > 0 ? 1 : -1;
  for (let i = 0; i < P.length; i++) {
    const [ax, ay] = P[i];
    const [bx, by] = P[(i + 1) % P.length];
    const vx = bx - ax;
    const vy = by - ay;
    if ((vx * (y - ay) - vy * (x - ax)) * turn < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
    const px = ax + vx * t;
    const py = ay + vy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < best) {
      best = d; qx = px; qy = py;
      // Outward normal of this edge, for when the centre sits right on it.
      const l = Math.hypot(vx, vy) || 1;
      ex = (vy / l) * turn; ey = (-vx / l) * turn;
    }
  }
  if (!inside && best >= r) return null;
  let nx: number;
  let ny: number;
  if (best > 1e-6) {
    nx = (x - qx) / best;
    ny = (y - qy) / best;
    if (inside) { nx = -nx; ny = -ny; } // from inside, leave through the nearest edge
  } else {
    nx = ex; ny = ey;
  }
  return [qx + nx * r, qy + ny * r];
}

/** The box round all of a building's solid parts, in world tiles. */
export function bodyBox(type: BuildingType, ox: number, oy: number): [number, number, number, number] | null {
  const body = BODIES[type];
  return body ? partsBox(body.parts, ox, oy) : null;
}

/**
 * The wrecks of an older camp (the ruin_* sprites: in the camp round the furnace and out in the
 * wilderness), measured the same way: where each sprite meets the ground, in tiles from the spot it
 * stands on (its anchor, which is its back corner: the walls stand in front of it). Until 2026-11-28
 * each was a circle round its anchor, which put the shack's collider in the empty ground behind it and
 * let the hero walk through its door and window walls (the user asked for the shack to be fixed).
 */
export const RUIN_BODIES: Record<string, Part[]> = {
  // The wrecked lab (a log shack until 2026-11-30; pack_extras.lab_ruin draws it on the same footprint): its door wall
  // runs along y 1.84, its window wall along x 2.08.
  ruin_shack: [{ box: [-0.15, 0.06, 2.08, 1.84] }],
  ruin_crates: [{ box: [0, 0.05, 0.93, 0.5] }],
  // The cart's bed and wheels; the thin shaft sticking out to the left does not stop anyone.
  ruin_cart: [{ box: [-0.1, -0.3, 1.12, 0.5] }],
  // A run of broken fence along x.
  ruin_fence: [{ box: [0.05, -0.05, 1.05, 0.23] }],
};

/** The box round a ruin's body standing at (ax, ay), in world tiles. */
export function ruinBox(kind: string, ax: number, ay: number): [number, number, number, number] | null {
  const parts = RUIN_BODIES[kind];
  return parts ? partsBox(parts, ax, ay) : null;
}

function partsBox(parts: Part[], ox: number, oy: number): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) {
    const s = shape(p, ox, oy);
    const pts: [number, number][] = 'c' in s ? [[s.c[0] - s.c[2], s.c[1] - s.c[2]], [s.c[0] + s.c[2], s.c[1] + s.c[2]]] : s.pts;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return [x0, y0, x1, y1];
}

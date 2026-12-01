/**
 * The solid part of each building, as the hero bumps into it: the walls, posts and props you
 * can see standing on the ground, not the whole square of tiles the building was placed on.
 * So you can step into the corners round the furnace's octagonal base and round the domed
 * greenhouse, walk over the low steps, porches, kerbs and platforms, and go right up to doors
 * and behind a building, where it hides you.
 *
 * Shapes are in tiles from the footprint's top corner (x right-down, y left-down on screen),
 * measured from the sprites where they meet the ground (the lowest solid pixel of each
 * column), so what you see is what you bump into. `height` (tiles) is roughly how tall the building
 * stands (not read anywhere at present: who is hidden is decided per pixel).
 *
 * Only the hero uses these. Villagers, animals and every path search still treat the whole
 * footprint as blocked, so the settlement benchmark and the AI are unchanged.
 */
import { BUILDINGS, type BuildingType } from './config';

export type Part =
  | { box: [number, number, number, number] } // x0, y0, x1, y1
  | { round: [number, number, number] } // x, y, radius
  | { poly: [number, number][] }; // a convex outline

/** `open`: you can see through it (legs, posts), so it never hides anyone. */
export interface Body { parts: Part[]; height: number; open?: boolean }

export const BODIES: Partial<Record<BuildingType, Body>> = {
  // The stone base is an octagon inside the 3x3, its corners cut 0.86 back; the tower stands on it.
  furnace: { parts: [{ poly: [[1, 0.14], [2, 0.14], [2.86, 1], [2.86, 2], [2, 2.86], [1, 2.86], [0.14, 2], [0.14, 1]] }], height: 2.5 },
  // ---- The redesigned buildings (2026-12-01, e7's tools/pack_buildings.py), measured from their new sprites and the
  // source SVGs, as drawn (a flipped building's body is transposed by bodyOf). Body.height is not read anywhere at
  // present (who is hidden is decided per pixel, scene.ts heroThroughWalls), so it is only a rough guide.
  // The barrel tent lies along y on two cross skids. Its round +y end holds the door. The barrel is solid over its
  // full width (x 0.35..1.65, about 0.65 tile either side of x = 1), because you bump into its waist and not the
  // skids just under it, which reach x 0.40..1.60. It is solid from the back edge to the end cap (y 1.645). The
  // pallet step in front of the door (y 1.645..2) is only 0.18 tile high, so you can walk on it right up to the
  // door.
  tent: { parts: [{ box: [0.35, 0, 1.65, 1.645] }], height: 1.4 },
  // The pod is a sphere 0.93 across its middle (radius), standing on four legs set on that same circle and joined by
  // a ring rail at knee height (0.46). Its underside is only 0.2 above the ground, so you cannot walk under it: the
  // whole circle is solid, with r 0.95 so the legs and the rail are inside it. The ladder down from the +y hatch
  // reaches the ground at the front edge (x 0.93..1.18, y 2.0), so it gets a small box and you stop in front of its
  // foot, on the door tile. The round foot pads outside the circle are only 0.06 tall, so you walk over them.
  yurt: { parts: [{ round: [1, 0.93, 0.95] }, { box: [0.91, 1.7, 1.2, 2] }], height: 2.1 },
  // The cabin is now a snowed-in Quonset hut: a half-round shell standing on a low stone slab, with its door and a
  // step at the middle of the +x end wall. Only the shell is solid. It stands 0.06 in from the slab on every side,
  // so the slab (a 0.1-tile kerb, x 0..1.9, y 0.22..1.78) and the step in front of the door (x 1.84..2.0, y
  // 0.77..1.23) can be walked on. Measured from the drawing (log_cabin.svg), the shell's base runs from x 0.06 to
  // 1.84 and from y 0.28 to 1.72. The hero can walk right up to the door face at x 1.84, and he fits all round the
  // back of the hut.
  cabin: { parts: [{ box: [0.06, 0.28, 1.84, 1.72] }], height: 0.85 },
  // The food trailer: its box stands on two wheels and a jack stand, but its floor is at the hero's thigh (0.46
  // tiles), so the whole box is solid down to the ground, out to the wheels' outer faces on +y. The serving counter
  // under the +y hatch sticks 0.24 tiles out of the wall at chest height, so you bump into it too. The low step at
  // the +x door is walkable: you walk over it right up to the door. The striped awning is above your head. The jack
  // stand is under the box.
  cookhouse: { parts: [{ box: [0, 0.3, 2.73, 1.7] }, { box: [0.51, 1.67, 2.22, 1.91] }], height: 1.9 },
  // An open platform 0.17 tall that covers the whole 3x2. You can walk up onto it, so the platform itself is not
  // solid; only the things standing on it are. These are: the saw pillar at the back; the line of two logs on their
  // stands with the blade between them (one box along x at waist height, so you cannot get under it); the blade's
  // lower front edge and the log pile at the left front (one poly); and the stack of cut rounds at the front right.
  // That leaves walkable gaps in two places. The first is the strip in front of the right-hand log. The second is
  // two pockets behind the log line, one each side of the pillar, where the logs hide you. Numbers come from the
  // drawing's geometry (lumber_camp.svg). The front contact line only shows the platform edge.
  sawmill: { parts: [{ box: [1.09, 0.08, 1.74, 0.44] }, { box: [0.15, 0.85, 2.7, 1.32] }, { poly: [[0.17, 1.32], [1.47, 1.32], [1.47, 1.66], [1.14, 1.88], [0.17, 1.88]] }, { round: [2.43, 1.69, 0.28] }], height: 1.9 },
  // The bunker fills the back of the plot. Its sloped walls meet the ground on the box (the roof sits inset above
  // them). The vault door and its striped ramp are on the +y face: the ramp is low and walkable, so you can walk up
  // it to the door. Two crates stand on the ground at the +x corner and count as one box: the third crate is stacked
  // on top of them, and the gaps between them and the wall are too narrow to walk through. A fuel drum stands near
  // the front corner.
  storage: { parts: [{ box: [0, 0.36, 2.35, 2.09] }, { box: [2.51, 0.81, 3, 1.79] }, { round: [2.1, 2.44, 0.2] }], height: 1.2 },
  // The glass dome stands on a round stone plinth, the circle (0.867, 1) r 0.867 of the drawing (greenhouse.svg, its
  // contact-shadow body in pack_buildings) plus its drawn outline (0.89, where the sprite meets the ground all round
  // the front). The airlock is a box built onto its +x side, flush with the footprint's +x edge (y 0.8..1.2 in the
  // drawing, outline added), with the door in its +x face: you walk right up to the door. Nothing here is walkable
  // (no step or porch); only the four corners of the 2x2 round the dome are open ground.
  greenhouse: { parts: [{ round: [0.867, 1, 0.89] }, { box: [1.7, 0.77, 2.02, 1.23] }], height: 1.4 },
  // A solid round stone tower on a low round plinth. Only the tower is solid (r 0.70 from the centre: its base is r
  // 0.65, plus the ink line, and that also takes in the foot of the ladder, which lies flat against it). The plinth
  // (r 0.95, about a quarter of a tile high) is a step you walk onto, the way you walk onto porches and steps, so
  // you can go right up to the door at the foot of the tower. If the plinth were solid you could not reach the door.
  // Nothing on the tower is open, so it hides you when you stand behind it.
  watchtower: { parts: [{ round: [1, 1, 0.7] }], height: 4.9 },
  // The burner stands in the middle of a round steel pad that fills the tile. The pad is only a hand's breadth high,
  // so you walk on it, and so is the green pipe lying on it. What you bump into is the burner drum, whose hip-high
  // rim (r 0.21) overhangs its 0.15 column, and the valve box on the +x side with its wheel standing over it along
  // y.
  campfire: { parts: [{ round: [0.5, 0.5, 0.21] }, { box: [0.73, 0.32, 0.83, 0.52] }], height: 0.5 },
  // The two posts and the bar of hanging meat between them, and the block in front.
  meatrack: { parts: [{ box: [0.08, 0.12, 1.56, 0.42] }, { round: [1.33, 0.98, 0.17] }], height: 1.4, open: true },
  // The rock hill at the back and the coal cart on the rails; the rails themselves are flat.
  mine: { parts: [{ poly: [[0, 0], [1.82, 0], [2.1, 1], [1.95, 1.38], [1.35, 1.28], [0, 1]] }, { box: [0.75, 1.3, 1.3, 2.02] }], height: 1.6 },
  heater: { parts: [{ round: [0.55, 0.45, 0.2] }, { round: [0.25, 0.7, 0.22] }], height: 0.8 },
};

/** A part mirrored across the x = y diagonal through the footprint's back corner (a flipped building, orient.ts). */
function transpose(p: Part): Part {
  if ('round' in p) return { round: [p.round[1], p.round[0], p.round[2]] };
  if ('box' in p) return { box: [p.box[1], p.box[0], p.box[3], p.box[2]] };
  return { poly: p.poly.map(([x, y]) => [y, x] as [number, number]) }; // the winding reverses: pushOut finds it itself
}

const flipped = new WeakMap<Body, Body>();
/** A body as it stands flipped (every part transposed), made once per body. */
export function flipBody(body: Body): Body {
  let f = flipped.get(body);
  if (!f) {
    f = { ...body, parts: body.parts.map(transpose) };
    flipped.set(body, f);
  }
  return f;
}

/**
 * The body of a building as it stands: BODIES[type], transposed when it was placed flipped (Building.flip,
 * orient.ts: its footprint is h x w and its art the mirror). Every lookup of a standing building's body goes
 * through this.
 */
export function bodyOf(b: { type: BuildingType; flip?: boolean }): Body | undefined {
  const body = BODIES[b.type];
  return body && b.flip && BUILDINGS[b.type].turns ? flipBody(body) : body;
}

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

/** The box round all of a building's solid parts, in world tiles (`flip`: placed flipped, see bodyOf). */
export function bodyBox(type: BuildingType, ox: number, oy: number, flip = false): [number, number, number, number] | null {
  const body = bodyOf({ type, flip });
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
  // The wrecked lab (a log shack until 2026-11-30), measured from pack_extras.lab_ruin's own geometry and checked on the
  // atlas frame (the user, 2026-11-30: colliders to match the new texture): the concrete foundation slab (walls along
  // x 0..2.08 and y 0..1.84, the slab 0.07 beyond them), the rubble spilled out of the breach in the door wall, and the
  // steel door swung out of its doorway. The ooze puddle in front is flat: you walk through it.
  ruin_shack: [
    { box: [-0.07, -0.07, 2.15, 1.91] },
    { poly: [[0.56, 1.84], [1.2, 1.84], [1.2, 2.06], [0.84, 2.22], [0.68, 2.22], [0.56, 2.06]] },
    { box: [1.36, 1.84, 1.44, 2.16] },
  ],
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

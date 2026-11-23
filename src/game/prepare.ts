/**
 * "Prepare for the next attack": in each quiet spell before the predators come, the player is
 * offered three ways to spend (or keep) the camp's wood. Each plan is built only from the game's
 * existing rules (the trader's price, building costs, the furnace's burn rate), so what the card
 * promises is what one tap does. Choosing goes through the `prepare` command, so replays hold.
 *
 * This file only reads game state; Game.apply carries out the chosen plan.
 */
import { BUILDINGS, CAMPAIGN, FURNACE_LEVELS } from './config';
import type { Game } from './game';

export type PlanId = 'tower' | 'walls' | 'fire';

export interface PrepPlan {
  id: PlanId;
  /** UI icon name (kit.ts). */
  icon: string;
  title: string;
  /** What one tap does, in a line. */
  action: string;
  /** The trade-off: what you gain and what it costs you. */
  outcome: string;
  /** Wood and coins after the plan (what the card previews). */
  after: { wood: number; cash: number };
  ok: boolean;
  /** Why it cannot be chosen right now. */
  reason?: string;
  /** Tower: wood to sell first, and where the site goes. */
  sell?: number;
  site?: [number, number];
  /** Walls: the ring tiles that will become palisade sites. */
  tiles?: [number, number][];
  /** Fire: the furnace level to set. */
  level?: number;
}

const WALL = BUILDINGS.wall.cost.wood ?? 0;
const TOWER = BUILDINGS.watchtower.cost;

/** The empty tiles right round the furnace: a ring there makes every attacker chew through a wall. */
export function ringTiles(g: Game): { tiles: [number, number][]; gaps: number } {
  const f = g.world.furnace();
  if (!f || !f.built) return { tiles: [], gaps: 0 };
  const tiles: [number, number][] = [];
  let gaps = 0;
  for (let y = f.y - 1; y <= f.y + f.h; y++)
    for (let x = f.x - 1; x <= f.x + f.w; x++) {
      const edge = x === f.x - 1 || x === f.x + f.w || y === f.y - 1 || y === f.y + f.h;
      if (!edge) continue;
      const here = g.world.buildingAt(x, y);
      if (here && here.type === 'wall') continue; // already walled
      if (g.world.canPlace('wall', x, y).ok) tiles.push([x, y]);
      else if (!here) gaps++; // a tree or rock leaves a hole the animals can use
    }
  return { tiles, gaps };
}

/** The nearest free spot for a watchtower, clear of the furnace ring (deterministic order). */
export function towerSite(g: Game): [number, number] | null {
  const f = g.world.furnace();
  if (!f || !f.built) return null;
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  const { w, h } = BUILDINGS.watchtower;
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (let y = f.y - 10; y <= f.y + f.h + 10; y++)
    for (let x = f.x - 10; x <= f.x + f.w + 10; x++) {
      // Keep at least one tile between the tower and the ring round the furnace.
      const gapX = Math.max(f.x - (x + w), x - (f.x + f.w));
      const gapY = Math.max(f.y - (y + h), y - (f.y + f.h));
      if (Math.max(gapX, gapY) < 2) continue;
      const d = Math.hypot(x + w / 2 - cx, y + h / 2 - cy);
      if (d >= bestD) continue;
      if (!g.world.canPlace('watchtower', x, y).ok) continue;
      best = [x, y];
      bestD = d;
    }
  return best;
}

/** Wood burned per real minute at a furnace level. */
const burnPerMinute = (g: Game, level: number): number => FURNACE_LEVELS[level].wood * (24 / g.daySeconds) * 60;

/** The three plans for the coming attack, with what each would leave you. */
export function preparePlans(g: Game): PrepPlan[] {
  const wood = Math.floor(g.resources.wood);
  const cash = Math.floor(g.resources.cash);
  const furnace = g.world.furnace();
  const built = !!furnace && furnace.built;

  // 1. Sell wood for the coins a watchtower needs, and mark its site.
  const short = Math.max(0, (TOWER.cash ?? 0) - cash);
  const sell = Math.ceil(short / CAMPAIGN.woodPrice);
  const needWood = (TOWER.wood ?? 0) + sell;
  const site = built ? towerSite(g) : null;
  const tower: PrepPlan = {
    id: 'tower', icon: 'icon_cash', title: 'Sell wood, buy a Watchtower',
    action: sell ? `Sell ${sell} wood for $${sell * CAMPAIGN.woodPrice}, then mark a Watchtower by the furnace` : 'Mark a Watchtower by the furnace',
    outcome: `It shoots anything within 10 tiles by itself once it is built. Leaves the least wood for the fire.`,
    after: { wood: wood - needWood, cash: cash + sell * CAMPAIGN.woodPrice - (TOWER.cash ?? 0) },
    ok: false, sell, site: site ?? undefined,
  };
  if (!built) tower.reason = 'Build the furnace first';
  else if (!site) tower.reason = 'No room for a tower near the furnace';
  else if (wood < needWood) tower.reason = `Needs ${needWood} wood (${needWood - wood} more)`;
  else if (sell > 0 && !g.trader) tower.reason = `The trader is away (stall open ${CAMPAIGN.traderHours[0]}:00 to ${CAMPAIGN.traderHours[1]}:00, from day ${CAMPAIGN.traderFromDay})`;
  else tower.ok = true;

  // 2. Keep the wood at home: a palisade ring round the furnace.
  const ring = ringTiles(g);
  const ringCost = ring.tiles.length * WALL;
  const walls: PrepPlan = {
    id: 'walls', icon: 'icon_wood', title: 'Wall in the furnace',
    action: `Mark ${ring.tiles.length} palisades round the furnace (${ringCost} wood)`,
    outcome: `Every attacker has to chew through a wall to reach the fire, which buys time to fight.${ring.gaps ? ` ${ring.gaps} gap${ring.gaps === 1 ? '' : 's'} where trees or rock stand.` : ''} Walls bottle the heat up at the furnace: a few steps out, the camp is 2 to 3 degrees colder.`,
    after: { wood: wood - ringCost, cash },
    ok: false, tiles: ring.tiles,
  };
  if (!built) walls.reason = 'Build the furnace first';
  else if (!ring.tiles.length) walls.reason = 'The furnace is already walled in';
  else if (wood < ringCost) walls.reason = `Needs ${ringCost} wood (${ringCost - wood} more)`;
  else walls.ok = true;

  // 3. Keep the wood for fuel: stoke the furnace one level for the attack.
  const level = Math.min(FURNACE_LEVELS.length - 1, g.furnaceLevel + 1);
  const was = burnPerMinute(g, g.furnaceLevel);
  const now = burnPerMinute(g, level);
  const fire: PrepPlan = {
    id: 'fire', icon: 'icon_heat', title: 'Keep the wood, stoke the fire',
    action: g.furnaceLevel === 0 ? 'Light the furnace' : `Furnace to power ${level} of ${FURNACE_LEVELS.length - 1}`,
    outcome: `A warmer camp: wounds heal while people are warm and fed. Burns about ${Math.round(now)} wood a minute${was ? ` (now ${Math.round(was)})` : ''}. Nothing new stands in the predators' way.`,
    after: { wood, cash },
    ok: false, level,
  };
  if (!built) fire.reason = 'Build the furnace first';
  else if (level === g.furnaceLevel) fire.reason = 'The furnace is already at full power';
  else if (wood < now) fire.reason = `Needs at least ${Math.ceil(now)} wood in store`;
  else fire.ok = true;

  return [tower, walls, fire];
}

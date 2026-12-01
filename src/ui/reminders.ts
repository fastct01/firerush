/**
 * Reminders: gentle prompts for things the player may have missed (a furnace running low,
 * meat still being carried, an attack coming tonight). They are not events (the log and
 * toasts report what happened); a reminder repeats, with long pauses, for as long as its
 * condition holds, and stops as soon as the thing is dealt with.
 *
 * Voice: clear, friendly and complete. Each line says what is going on and what would
 * help, without blame. Every reminder has a couple of phrasings and cycles through them
 * so the same sentence does not come round twice in a row.
 *
 * This file only reads game state, so it never affects the simulation or replays.
 */
import { ANIMALS, BUILDINGS, CAMPAIGN, FURNACE_LEVELS, HERO, SURVIVOR } from '../game/config';
import type { Game } from '../game/game';
import { upcomingFronts } from '../game/weather';
import { maxHp } from '../game/world';
import { ACT_TOUCH, CONTROLS } from './controls';

export interface Reminder {
  id: string;
  /** UI icon name (kit.ts turns it into an image). */
  icon: string;
  /** Phrasings to cycle through. */
  lines: string[];
  /** Real seconds before the same reminder may come back. */
  every: number;
  /** The condition must have held this many seconds before the first prompt. */
  after?: number;
  /** Life-or-death: shown in the danger colour and allowed to cut the queue. */
  urgent?: boolean;
}

/** A reminder chosen for display. */
export interface Nudge { id: string; icon: string; text: string; urgent: boolean }

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Every reminder whose condition holds right now, most pressing first. */
export function remindersFor(g: Game): Reminder[] {
  const out: Reminder[] = [];
  const add = (r: Reminder) => out.push(r);
  if (g.status !== 'playing') return out;
  const h = g.hero;
  const w = g.world;
  const hour = g.hour;
  const built = [...w.buildings.values()].filter((b) => b.built);
  const count = (t: string) => built.filter((b) => b.type === t).length;
  const furnace = count('furnace') > 0;
  const night = hour >= SURVIVOR.sleepAt || hour < SURVIVOR.wakeAt;
  const dusk = hour >= 17.5 && hour < SURVIVOR.sleepAt;
  const alive = g.alive.length;
  const fuel = g.campaign ? 'wood' : 'coal';

  // ---- you ----------------------------------------------------------------------------------
  if (h && !h.inside) {
    const biter = g.animals.find((a) => a.kind !== 'hare' && a.target === h.id && a.state === 'attack');
    if (biter) {
      const beast = (biter.mob?.name ?? biter.kind).toLowerCase();
      const flyer = !!biter.mob?.traits.includes('flying');
      add({ id: 'bitten', icon: 'icon_paw', urgent: true, every: 9, lines: flyer ? [
        'A raven is at you, out of reach of the axe. Get under a watchtower, or indoors.',
        'The ravens fly over walls, and only towers and crossbows reach them. Stay near a tower.',
      ] : [
        CONTROLS.touch ? `A ${beast} is attacking you. Stand by it and ${ACT_TOUCH} to hit back.` : `A ${beast} is attacking you. Tap it, or press E, to hit back with your axe.`,
        CONTROLS.touch ? `You are being bitten: ${ACT_TOUCH} to swing your axe.` : `You are being bitten. Tapping the mutant (or pressing E) swings your axe at it.`,
      ] });
    }
    if (h.sick) {
      add({ id: 'frostbite', icon: 'icon_cold', urgent: true, every: 14, lines: [
        'You have frostbite and cannot work until you warm up. Standing next to the furnace will help.',
        'It is dangerously cold where you are. Please head back to the furnace to recover.',
      ] });
    } else if (h.cold > 60) {
      add({ id: 'cold', icon: 'icon_cold', urgent: h.cold > 82, every: 20, lines: [
        'You are getting very cold. A minute beside the furnace will bring your warmth back up.',
        'Your warmth is running low. It would be a good idea to return to the fire soon.',
      ] });
    }
    if (h.hunger > 0) {
      add({ id: 'starving', icon: 'icon_hunger', urgent: h.health < 50, every: 25, lines: g.campaign && g.resources.food >= 1 ? [
        'You missed a meal, but there is cooked meat in store now. You can eat a piece on the Inventory tab of the Character panel (P).',
        'You are hungry and losing health. Eating a piece of cooked meat from your Inventory will stop it.',
      ] : h.meatStack > 0 ? [
        'You missed a meal, and you are carrying raw meat. Drop it at the Meat Storage: the lit furnace cooks it, and you eat the first piece straight off the fire.',
        'The meat on your back is raw. It only becomes food once the lit furnace has cooked it, so drop it at the Meat Storage.',
      ] : [
        'You missed a meal and are losing health. Hunting a deer or staffing a greenhouse will bring in food.',
        `The camp is out of food. A deer gives ${g.meatFrom(HERO.deerFood)} food, and a greenhouse grows it steadily.`,
      ] });
    }
  }

  // ---- the furnace ----------------------------------------------------------------------------
  if (furnace) {
    const lv = FURNACE_LEVELS[g.furnaceLevel];
    const burn = g.campaign ? lv.wood : lv.coal;
    const have = g.resources[fuel];
    if (g.campaign && g.furnaceLevel === 0) {
      add({ id: 'furnace-unlit', icon: 'icon_heat', every: 35, after: 12, lines: have >= 5 ? [
        'The furnace is not lit yet. Tap it and choose "Light it" to start warming the camp.',
        'You have wood in the Wood Storage, so the furnace can be lit now. Tap the furnace to turn it on.',
      ] : [
        'The furnace needs wood before it can be lit. Chop a tree and carry the logs to the Wood Storage.',
        'A few logs in the Wood Storage are all the furnace needs to get started.',
      ] });
    } else if (!g.furnaceFuelled) {
      add({ id: 'furnace-out', icon: 'icon_heat', urgent: true, every: 18, lines: h && h.woodStack > 0 && g.campaign ? [
        'The furnace has gone out, and you are carrying wood. Dropping it at the Wood Storage will relight it.',
        'The furnace is cold. The logs on your back will get it going again once they are in the Wood Storage.',
      ] : [
        `The furnace has run out of ${fuel} and gone cold. Everyone will start to freeze until it is refuelled.`,
        `There is no ${fuel} left for the furnace. Bringing in more is the most important thing right now.`,
      ] });
    } else if (burn > 0 && have / burn < 6) {
      const hrs = Math.max(1, Math.round(have / burn));
      add({ id: 'fuel-low', icon: fuel === 'wood' ? 'icon_wood' : 'icon_coal', every: 40, lines: [
        `The furnace has about ${hrs} ${plural(hrs, 'hour', 'hours')} of ${fuel} left. It is worth stocking up before it runs out.`,
        `Fuel is getting low: roughly ${hrs} ${plural(hrs, 'hour', 'hours')} remain. You could also lower the heat to make it last.`,
      ] });
    }
  } else if (count('campfire') > 0 && !g.woodAvailable) {
    add({ id: 'fire-out', icon: 'icon_heat', urgent: true, every: 16, lines: [
      'The campfire has gone out. Adding wood to the Wood Storage will relight it.',
      'There is no fire at the moment. A few logs in the Wood Storage will bring it back.',
    ] });
  }

  // ---- what you are carrying ----------------------------------------------------------------
  if (h && !h.task) {
    const woodFull = g.resources.wood >= g.capacity('wood') - 0.5;
    if (h.woodStack > 0 && woodFull) {
      add({ id: 'store-full', icon: 'icon_wood', every: 40, after: 5, lines: [
        'The wood store is full, so your logs cannot be dropped off. Selling some to the trader or building a Storage will make room.',
        'There is no room for more wood. You could sell some, turn the furnace up, or build a Storage.',
      ] });
    } else if (h.woodStack >= HERO.woodStackMax) {
      add({ id: 'arms-full', icon: 'icon_wood', every: 22, after: 3, lines: [
        'You are carrying as much wood as you can. The Wood Storage next to the furnace is the place to drop it.',
        'Your arms are full. Once the logs are in the Wood Storage you can chop again.',
      ] });
    } else if (h.woodStack > 0) {
      add({ id: 'haul-wood', icon: 'icon_wood', every: 50, after: 25, lines: [
        'You are still carrying wood. It only counts once it is in the Wood Storage.',
        'A quick trip to the Wood Storage will add the logs you are carrying to the store.',
      ] });
    }
    if (h.meatStack > 0) {
      add({ id: 'haul-meat', icon: 'icon_meat_stack', every: 45, after: 20, lines: [
        'You are carrying raw meat. Drop it at the Meat Storage; the furnace cooks it from there while it burns.',
        'The meat on your back is not food yet. Take it to the Meat Storage, and keep the furnace lit to cook it.',
      ] });
    }
    if (g.campaign && g.grill > 0) {
      // Cooked meat waits on the furnace until it is collected; a full furnace stops the cooking.
      const full = g.grill >= g.grillCap;
      add({ id: 'collect-meat', icon: 'icon_meat_stack_cooked', every: full ? 30 : 60, after: full ? 4 : 15, lines: [
        `${g.grill} ${plural(g.grill, 'piece of cooked meat is', 'pieces of cooked meat are')} waiting on the furnace. Tap the furnace to collect ${g.grill === 1 ? 'it' : 'them'} into the food store.`,
        full ? 'The furnace is full of cooked meat, so nothing more cooks until you collect it. Tap the furnace.'
          : 'Cooked meat only counts as food once you have collected it. Tapping the furnace takes it into the store.',
      ] });
    } else if (g.campaign && g.raw > 0 && !g.furnaceLit) {
      add({ id: 'raw-waiting', icon: 'icon_meat_stack', every: 60, after: 10, lines: [
        `There is raw meat at the Meat Storage (${g.raw}) and the furnace is not lit. Light it and the meat cooks by itself.`,
        'Raw meat is no use to anyone. Lighting the furnace will cook what is at the Meat Storage.',
      ] });
    }
  }

  // ---- the campaign: attacks, defences, trade, farming ----------------------------------------
  if (g.campaign) {
    const wave = g.nextWave;
    const towers = count('watchtower');
    const walls = count('wall');
    if (wave && !g.raid.active) {
      // The attacks never stop, so these are about being ready for the next one, not about its timing.
      const tower = BUILDINGS.watchtower.cost;
      if (g.kills >= 2 && towers === 0) {
        add({ id: 'wave-tower', icon: 'icon_paw', every: 70, after: 6, lines: [
          `The waves keep growing, and the camp has no watchtower yet. A tower shoots mutants by itself; it costs ${tower.wood} wood and $${tower.cash}.`,
          'More mutated animals are coming. A watchtower would take some of them for you; selling wood to the trader pays for it.',
        ] });
      } else if (g.level >= 3 && towers > 0 && walls < 6) {
        add({ id: 'wave-walls', icon: 'icon_paw', every: 80, after: 6, lines: [
          'Every wave is bigger than the last. A line of palisade walls would hold them back while your towers shoot.',
          'Walls cost only 3 wood each. A few between the forest and the furnace give your defences more time.',
        ] });
      } else if (g.level >= 4 && towers < 3) {
        add({ id: 'wave-more-towers', icon: 'icon_paw', every: 90, after: 10, lines: [
          `The packs are big now. Another watchtower, or a few levels on one you have (dollars only, without end), would help you keep up.`,
          'Your towers have a lot to shoot at now. One more, or a guard on duty in each, makes a real difference.',
        ] });
      }
    }
    if (h && h.health < 45 && !g.raid.active) {
      add({ id: 'hurt', icon: 'icon_heart', every: 45, after: 4, lines: [
        'You are badly hurt. Wounds close while you are fed and warm, so stay by the furnace until the next attack.',
        'Your health is low. A moment by the fire will mend you, and a new level heals you completely.',
      ] });
    }
    const damaged = built.filter((b) => maxHp(b) > 0 && b.hp < maxHp(b)).length;
    if (damaged > 0 && !g.raid.active) {
      add({ id: 'repair', icon: 'icon_hammer', every: 60, after: 8, lines: [
        `${damaged} ${plural(damaged, 'building was', 'buildings were')} damaged in the attack. Tapping one and choosing Repair costs only a little wood.`,
        'Some of your defences are damaged. Repairing them before the next attack will make them hold much longer.',
      ] });
    }
    if (g.trader && g.resources.wood >= 40 && g.resources.cash < 20) {
      add({ id: 'trader', icon: 'icon_cash', every: 90, after: 10, lines: [
        `The trader is at the stall until ${CAMPAIGN.traderHours[1]}:00. Selling a little spare wood would give you dollars for a watchtower or upgrades.`,
        'You have wood to spare and few dollars. The trader will buy as much or as little wood as you choose.',
      ] });
    }
    const coldHouse = built.find((b) => b.type === 'greenhouse' && b.workers.length > 0 && g.warmthOf(b) < 0.5);
    if (coldHouse) {
      add({ id: 'greenhouse-cold', icon: 'icon_cold', every: 80, after: 20, lines: [
        'Your greenhouse is too cold to grow much. It does best close to the furnace, or with the furnace turned up.',
        'The greenhouse is producing very little because it is freezing inside. More heat nearby would fix that.',
      ] });
    }
    const emptyHouse = built.find((b) => b.type === 'greenhouse' && b.workers.length === 0);
    if (emptyHouse) {
      add({ id: 'greenhouse-empty', icon: 'icon_people', every: 70, after: 15, lines: [
        'The greenhouse has nobody working in it. You can assign survivors on the Base tab of the Character panel (P).',
        'A greenhouse only grows food while someone works there. One or two survivors is enough.',
      ] });
    }
    if (g.day >= 2 && count('greenhouse') === 0 && g.resources.food < alive * 3) {
      add({ id: 'no-farm', icon: 'icon_meat_stack', every: 90, after: 20, lines: [
        'Food is getting low. A Greenhouse near the furnace grows a steady supply for 25 wood.',
        'Meat from the hunt may not feed everyone. Building a Greenhouse would give you a reliable source of food.',
      ] });
    }
    if (g.resources.wood >= g.capacity('wood') - 0.5 && !(h && h.woodStack > 0)) {
      add({ id: 'wood-cap', icon: 'icon_wood', every: 100, after: 20, lines: [
        'Your wood store is full, so new wood is being wasted. You could sell some, build with it, or add a Storage.',
        'The camp cannot hold any more wood right now. This is a good moment to trade or to build.',
      ] });
    }
  }

  // ---- night ----------------------------------------------------------------------------------
  if (h && !h.inside && g.campaign && !g.isSafe(h.x, h.y) && !g.raid.active) {
    const wolves = g.time > ANIMALS.graceDays;
    if (night) {
      add({ id: 'night-out', icon: wolves ? 'icon_paw' : 'icon_cold', every: 30, after: 4, lines: wolves ? [
        'It is night and you are far from the furnace. It is far colder out here, so it would be safer to head back.',
        'You are outside the firelight after dark. Returning to the camp will keep you out of danger.',
      ] : [
        'It gets much colder at night. Heading back towards the furnace will keep you warm.',
        'It is dark and cold out here. The camp is the safest place to be until morning.',
      ] });
    } else if (dusk) {
      add({ id: 'dusk', icon: 'icon_clock', every: 60, after: 4, lines: [
        'It will be dark soon. This is a good time to start heading back to the camp.',
        'Evening is coming. You may want to finish up and return to the furnace.',
      ] });
    }
  }

  // ---- the camp -------------------------------------------------------------------------------
  if (g.campaign && h && g.housing === 0 && hour >= 13) {
    add({ id: 'no-roof', icon: 'icon_bed', every: 70, lines: [
      'Nobody has a bed yet. A Tent costs 15 wood and gives four survivors somewhere warm to sleep.',
      'It would help to build a shelter before night. Press B and choose the Tent.',
    ] });
  }
  const homeless = alive - g.housing;
  if (g.housing > 0 && homeless > 0) {
    add({ id: 'homeless', icon: 'icon_bed', every: 60, after: 10, lines: [
      `${homeless} ${plural(homeless, 'survivor has', 'survivors have')} no bed. Another shelter, or an upgrade to one you have, would fix that.`,
      'There are more people than beds. Survivors without shelter get cold much faster at night.',
    ] });
  }
  const idle = g.alive.filter((s) => !s.jobId && !s.sick && s.id !== g.controlledId).length;
  let open = 0;
  for (const b of built) open += (BUILDINGS[b.type].workers ?? 0) - b.workers.length;
  if (idle > 0 && open > 0) {
    const n = Math.min(idle, open);
    add({ id: 'idle', icon: 'icon_people', every: 75, after: 15, lines: [
      `${n} ${plural(n, 'survivor is', 'survivors are')} free and there is work available. You can assign jobs on the Base tab of the Character panel (P).`,
      'Some survivors have nothing to do. Giving them a job will bring in more wood or food.',
    ] });
  }
  if (h && !h.task && g.sites.length > 0) {
    const site = g.sites[0];
    add({ id: 'site', icon: 'icon_hammer', every: 70, after: 40, lines: [
      `The ${BUILDINGS[site.type].name} is still waiting to be built. ${CONTROLS.touch ? `Stand next to it and ${ACT_TOUCH}.` : 'Stand next to it and press E, or tap it.'}`,
      'You have an unfinished building site. Idle survivors will help once you start on it.',
    ] });
  }
  if (g.resources.food < alive && (!h || h.hunger === 0) && ((hour >= 16 && hour < 19) || (hour >= 4 && hour < 7))) {
    add({ id: 'meal', icon: 'icon_meat_stack', every: 60, lines: [
      'The next meal is soon and there is not enough food for everyone. Hunting now would help.',
      'Food is short for the next meal. Each survivor needs 1 food, twice a day.',
    ] });
  }

  // ---- weather ----------------------------------------------------------------------------------
  const front = upcomingFronts(g.time).find((f) => f.start > g.time);
  if (front && front.start - g.time < 0.3 && front.start < g.endTime) {
    const hrs = Math.max(1, Math.round((front.start - g.time) * 24));
    add({ id: `front-${front.name}`, icon: 'icon_cold', every: 80, lines: [
      `A cold front called "${front.name}" arrives in about ${hrs} ${plural(hrs, 'hour', 'hours')}. Extra ${fuel} and a higher furnace setting will help.`,
      `Much colder weather is on the way. It is a good idea to stock up on ${fuel} before it arrives.`,
    ] });
  }

  // ---- gentle guidance (rare) ---------------------------------------------------------------------
  if (g.campaign && !g.raid.active) {
    const today = g.plan()[Math.min(g.day, CAMPAIGN.days) - 1];
    const todo = today.goals.find((o) => !o.done);
    if (todo && !todo.text.startsWith('Survive') && !todo.text.startsWith('Keep')) {
      add({ id: `goal-${today.day}-${today.goals.indexOf(todo)}`, icon: 'icon_star', every: 110, after: 30, lines: [
        `Today's goal: ${todo.text.charAt(0).toLowerCase()}${todo.text.slice(1)}.`,
        `When you have a moment: ${todo.text.charAt(0).toLowerCase()}${todo.text.slice(1)}. The full plan is in the Journal.`,
      ] });
    }
  }
  if (h && h.winded) {
    add({ id: 'winded', icon: 'icon_stamina', every: 40, lines: [
      'You are out of breath and can only walk for now. Stamina comes back quickest when you stand still.',
      'Your stamina is used up. You will be able to run again once it has recovered a little.',
    ] });
  }
  return out;
}

/** Seconds a nudge stays up, and the quiet gap before the next one. */
const SHOW = 7;
const GAP = 9;

/**
 * Picks which reminder to show and when: one at a time, with a quiet gap between nudges,
 * each reminder waiting its own cool-down before it repeats, and urgent ones jumping the
 * queue. `now` is a clock in seconds that only runs while the game does.
 */
export class ReminderDeck {
  private since = new Map<string, number>();
  private last = new Map<string, number>();
  private turn = new Map<string, number>();
  private current: { nudge: Nudge; until: number } | null = null;
  private lastAny = -Infinity;

  /** `mute` silences reminders something else on screen already covers (the story card). */
  next(g: Game, now: number, mute?: (id: string) => boolean): Nudge | null {
    const due = mute ? remindersFor(g).filter((r) => !mute(r.id)) : remindersFor(g);
    const ids = new Set(due.map((r) => r.id));
    for (const id of [...this.since.keys()]) if (!ids.has(id)) this.since.delete(id);
    for (const r of due) if (!this.since.has(r.id)) this.since.set(r.id, now);

    if (this.current) {
      const urgentWaiting = due.find((r) => r.urgent && !this.current!.nudge.urgent && this.ready(r, now));
      // Stays up for its time, unless the problem was fixed or something worse came along.
      if (now < this.current.until && ids.has(this.current.nudge.id) && !urgentWaiting) return this.current.nudge;
      this.current = null;
    }
    for (const r of due) {
      if (!this.ready(r, now)) continue;
      if (!r.urgent && now - this.lastAny < SHOW + GAP) continue;
      const k = this.turn.get(r.id) ?? 0;
      this.turn.set(r.id, k + 1);
      const nudge: Nudge = { id: r.id, icon: r.icon, text: r.lines[k % r.lines.length], urgent: !!r.urgent };
      this.current = { nudge, until: now + SHOW };
      this.last.set(r.id, now);
      this.lastAny = now;
      return nudge;
    }
    return null;
  }

  private ready(r: Reminder, now: number): boolean {
    if (now - (this.since.get(r.id) ?? now) < (r.after ?? 0)) return false;
    return now - (this.last.get(r.id) ?? -Infinity) >= r.every;
  }
}

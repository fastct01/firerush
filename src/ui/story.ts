/**
 * The starter story: the campaign's first days told one small step at a time, so a new player
 * learns how the game works by doing it. Each step is one thing to do, with a sentence or two on
 * why and how. Finishing a step brings up the next one. You start alone, the first bear comes
 * within the first minute, and the story goes on to defences, company and the deepening cold;
 * after it the card hands over to the day-by-day plan.
 *
 * Like the reminders, this file only reads game state, so it never affects the simulation or
 * replays. The few things the game cannot know (that a panel was opened, how far you have
 * walked) are noted by the HUD through `note()` and tracked here.
 */
import { BUILDINGS, CAMPAIGN } from '../game/config';
import type { Game } from '../game/game';
import { BOSSES } from '../game/mobs';
import { ACT_TOUCH, CONTROLS } from './controls';

/** What the story has seen the player do that the game state does not record. */
export interface StorySeen {
  /** Tiles walked by whoever the player controls. */
  walked: number;
  /** A panel was opened while this step was on show ('people', 'journal'). */
  did(what: string): boolean;
}

export interface StoryStep {
  id: string;
  /** Index into CHAPTERS. */
  chapter: number;
  /** UI icon name (kit.ts turns it into an image). */
  icon: string;
  /** Show the card as plain text, without the icon ring and the step counter (the Journal still uses `icon`). */
  noMedal?: boolean;
  /** What to do, in a few words. */
  title: (g: Game) => string;
  /** Why and how, in a sentence or two. */
  text: (g: Game) => string;
  done: (g: Game, seen: StorySeen) => boolean;
  /** Optional counter shown as a bar: [so far, needed]. */
  progress?: (g: Game) => [number, number];
  /** Shown in the danger colour (an attack). */
  urgent?: (g: Game) => boolean;
  /** Reminders (id prefixes) this step already covers, so they stay quiet while it is on show. */
  covers?: string[];
  /** Finish without the "Done" card: the next step simply comes in (the user, 2026-11-30, for "Chop down a tree"). */
  quietDone?: boolean;
}

export const CHAPTERS = ['Alone in the cold', 'Hold the camp', 'Company', 'The long winter'];

const clock = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;
const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const built = (g: Game, type: string): number => {
  let n = 0;
  for (const b of g.world.buildings.values()) if (b.built && b.type === type) n++;
  return n;
};
const site = (g: Game, type: string): boolean => g.sites.some((b) => b.type === type);
const cost = (type: 'tent' | 'greenhouse' | 'watchtower' | 'wall'): string => {
  const c = BUILDINGS[type].cost;
  return [c.wood ? `${c.wood} wood` : '', c.cash ? `$${c.cash}` : ''].filter(Boolean).join(' and ');
};
const WALLS = 4;

export const STORY: StoryStep[] = [
  // ---- Chapter 1: Alone in the cold ----------------------------------------------------------
  {
    id: 'walk', chapter: 0, icon: 'icon_worker', noMedal: true,
    title: () => 'Find your feet',
    text: () => (CONTROLS.touch
      ? 'Drag your thumb in the lower left of the screen to walk; drag it further out to run for a short while.'
      : 'Tap the snow to walk there, or steer with WASD. Hold Shift to run for a short while.'),
    done: (_g, seen) => seen.walked >= 3,
  },
  {
    id: 'chop', chapter: 0, icon: 'icon_hero_axe', quietDone: true,
    title: () => 'Chop down a tree',
    text: (g) => `${CONTROLS.touch ? `Walk up to a tree and ${ACT_TOUCH} to swing.` : `Tap a tree and ${g.hero?.name ?? 'your survivor'} walks over and starts swinging.`} Every swing is one log on your back, and a tree gives ${g.treeWood}.`,
    progress: (g) => [Math.min(g.treeWood, Math.floor(g.produced.wood)), g.treeWood],
    done: (g) => g.produced.wood >= g.treeWood,
  },
  {
    id: 'bear', chapter: 0, icon: 'icon_paw',
    title: (g) => (g.raid.active ? 'Fight the mutated animals!' : 'Mutated animals are coming'),
    text: (g) => g.raid.active
      ? (CONTROLS.touch ? `Walk up to one and ${ACT_TOUCH} to swing your axe. Keep at it until they all drop.` : 'Tap one and you go for it with your axe (or stand beside it and press E). You keep swinging until it drops.')
      : `The animals of the valley have mutated. They reach the camp in ${mmss(g.attackIn)}. ${CONTROLS.touch ? 'Stay near the furnace and fight them with your axe.' : 'Stay near the furnace, and tap them to fight with your axe.'}`,
    urgent: (g) => g.raid.active || (g.attackIn >= 0 && g.attackIn < 10),
    done: (g) => g.kills >= 1,
  },
  {
    id: 'haul', chapter: 0, icon: 'icon_wood',
    title: () => 'Stack the logs on the pallet',
    text: () => 'Wood only counts once it is in store. Walk onto the wood pallet beside the furnace and the logs you carry are dropped there.',
    done: (g) => g.hauled > 0,
    covers: ['haul-wood', 'arms-full'],
  },
  {
    id: 'light', chapter: 0, icon: 'icon_heat',
    title: () => 'Light the furnace',
    text: () => 'Tap the furnace and choose Light it. It burns wood from the pallet every hour, so keep the pile topped up.',
    done: (g) => g.everLit,
    covers: ['furnace-unlit'],
  },
  {
    id: 'tent', chapter: 0, icon: 'icon_bed',
    title: () => 'Build a Tent',
    text: (g) => site(g, 'tent')
      ? (CONTROLS.touch ? `The site is marked. Stand beside it and ${ACT_TOUCH} to hammer it together.` : 'The site is marked. Tap it, or stand beside it and press E, and you hammer it together.')
      : `Press the hammer, pick the Tent (${cost('tent')}) and place it near the furnace, so you do not sleep in the snow.`,
    done: (g) => g.housing > 0,
    covers: ['no-roof', 'site'],
  },
  // ---- Chapter 2: Hold the camp --------------------------------------------------------------
  {
    id: 'level', chapter: 1, icon: 'icon_upgrade',
    title: () => 'Reach level 2',
    text: () => 'Every mutant you kill counts towards your next level. A new level heals you, sharpens your axe and thickens your skin. Every wave is bigger than the last, with new creatures in it.',
    progress: (g) => (g.level >= 2 ? [1, 1] : g.levelProgress),
    done: (g) => g.level >= 2,
  },
  {
    id: 'night', chapter: 1, icon: 'icon_cold',
    title: () => 'Stay warm until morning',
    text: (g) => g.hour >= 20 || g.hour < 6
      ? 'It is night. Keep close to the furnace until 06:00; the wood on the pallet keeps it burning.'
      : 'Nights are deadly cold away from the fire. Stock the pallet while it is light, and be back at the furnace by dark.',
    done: (g) => g.time >= 1 + 6 / 24,
    covers: ['dusk'],
  },
  {
    id: 'trade', chapter: 1, icon: 'icon_cash',
    title: () => 'Sell wood to the trader',
    text: (g) => g.trader
      ? `The trader is at the stall until ${clock(CAMPAIGN.traderHours[1])}. Tap him and choose how much wood to sell; you keep the rest. Dollars buy watchtowers and upgrades.`
      : g.day < CAMPAIGN.traderFromDay || g.hour < CAMPAIGN.traderHours[0]
        ? `A trader stops at the stall from ${clock(CAMPAIGN.traderHours[0])}. Keep chopping until then: ten logs to spare is a good start.`
        : `The trader has left for today and is back at ${clock(CAMPAIGN.traderHours[0])}. Keep the wood coming in the meantime.`,
    done: (g) => g.sold > 0,
    covers: ['trader'],
  },
  {
    id: 'tower', chapter: 1, icon: 'icon_tools',
    title: () => 'Build a Watchtower',
    text: (g) => site(g, 'watchtower')
      ? 'The Watchtower is going up. Once it stands it shoots at any mutant in range, by itself.'
      : `You cannot fight them all by hand for long. A Watchtower (${cost('watchtower')}) shoots every mutant in range by itself; the trader pays for it, and its levels cost dollars alone, without end.`,
    done: (g) => built(g, 'watchtower') > 0,
    covers: ['wave-tower', 'site'],
  },
  {
    id: 'walls', chapter: 1, icon: 'icon_hammer',
    title: () => 'Put up palisades',
    text: () => `Walls hold the mutants back while the tower shoots. Place ${WALLS} or more between the forest and the furnace (${cost('wall')} each). A Gate lets people through.`,
    progress: (g) => [Math.min(WALLS, built(g, 'wall')), WALLS],
    done: (g) => built(g, 'wall') >= WALLS,
    covers: ['wave-walls', 'site'],
  },
  // ---- Chapter 3: Company ----------------------------------------------------------------------
  {
    id: 'traveller', chapter: 2, icon: 'icon_bed',
    title: () => 'Make room for a traveller',
    text: () => 'You do not have to stay alone. A traveller comes by every morning at 08:00 and stays if there is a free bed. A Tent sleeps four.',
    done: (g) => g.recruited,
    covers: ['homeless'],
  },
  {
    id: 'greenhouse', chapter: 2, icon: 'icon_meat_stack',
    title: () => 'Build a Greenhouse',
    text: (g) => site(g, 'greenhouse')
      ? 'The Greenhouse is going up. It will only grow while it is warm inside, so keep the furnace lit.'
      : `More mouths need more than bear meat. A Greenhouse (${cost('greenhouse')}) grows food, but only where it is warm: put it close to the furnace.`,
    done: (g) => built(g, 'greenhouse') > 0,
    covers: ['no-farm', 'site'],
  },
  {
    id: 'jobs', chapter: 2, icon: 'icon_people',
    title: () => 'Give your people jobs',
    text: () => 'Open Character (P) and its Base tab. That is where you put each survivor to work: in the greenhouse, at a lumber camp, or on guard in a tower.',
    done: (_g, seen) => seen.did('people'),
    covers: ['idle', 'greenhouse-empty'],
  },
  // ---- Chapter 4: The long winter --------------------------------------------------------------
  {
    id: 'heat', chapter: 3, icon: 'icon_thermometer',
    title: () => 'Turn the furnace up',
    text: (g) => `Every day is colder than the last (${Math.round(g.weather.ambient)}° outside now). Tap the furnace and raise the heat when the camp starts to freeze. It burns more wood, so keep the pallet full.`,
    done: (g) => g.furnaceLevel >= 2,
  },
  {
    id: 'upgrade', chapter: 3, icon: 'icon_upgrade',
    title: () => 'Upgrade a building',
    text: () => 'Tap a building and press its Level button. Each level adds half again to its health and to what it does; towers shoot faster and further.',
    done: (g) => g.upgraded,
  },
  {
    id: 'journal', chapter: 3, icon: 'icon_star',
    title: () => 'Open your Journal',
    text: () => `You know the basics now. The Journal (in the gear menu, or T) keeps this story, the plan for all ${CAMPAIGN.days} days and every message. Hold out until dawn after night ${CAMPAIGN.days}.`,
    done: (_g, seen) => seen.did('journal'),
  },
];

/** What the story card shows. */
export interface StoryView {
  id: string;
  kind: 'story' | 'goal' | 'raid';
  /** Small line above the title: the chapter, or the day. */
  kicker: string;
  icon: string;
  /** The card shows no icon ring or counter (see StoryStep.noMedal). */
  noMedal?: boolean;
  title: string;
  text: string;
  /** Position in the starter story (1-based), and its length; 0 once the story is over. */
  step: number;
  steps: number;
  progress: [number, number] | null;
  urgent: boolean;
}

/** One line of the Journal's story page. */
export interface StoryLine { step: StoryStep; state: 'done' | 'now' | 'ahead'; title: string; text: string }

/**
 * Follows one game through the story. Steps are finished strictly in order; one the player has
 * already dealt with by the time it comes up is passed over quietly. The first bear takes the
 * card over while it is at the camp, wherever the player has got to.
 */
export class Story {
  private finished = new Set<string>();
  private noted = new Set<string>();
  private walked = 0;
  private lastPos: [number, number] | null = null;
  /** The story step on the card at the last look (so its completion can be celebrated). */
  private shown = '';
  private celebrated: StoryStep | null = null;

  /** The HUD reports something the game state does not record, e.g. note('people'). */
  note(what: string): void {
    if (this.shown) this.noted.add(`${this.shown}:${what}`);
  }

  /** The step finished since the last call, once (for the "done" flourish). */
  takeCompleted(): StoryStep | null {
    const s = this.celebrated;
    this.celebrated = null;
    return s;
  }

  /** True while the starter story still has steps to go. */
  get running(): boolean { return this.finished.size < STORY.length; }

  /** Whether a reminder is already covered by what the card is showing. */
  mutes(reminderId: string): boolean {
    if (reminderId.startsWith('goal-')) return true; // the card shows today's goal itself
    const step = STORY.find((s) => s.id === this.shown);
    return !!step?.covers?.some((p) => reminderId.startsWith(p));
  }

  private seen(step: StoryStep): StorySeen {
    return { walked: this.walked, did: (what) => this.noted.has(`${step.id}:${what}`) };
  }

  private track(g: Game): void {
    const h = g.hero;
    if (!h) { this.lastPos = null; return; }
    if (this.lastPos) {
      const d = Math.hypot(h.x - this.lastPos[0], h.y - this.lastPos[1]);
      if (d < 2) this.walked += d; // a bigger jump is a switch to another survivor, not a walk
    }
    this.lastPos = [h.x, h.y];
  }

  /** The first unfinished step, marking everything before it as finished. */
  private advance(g: Game): StoryStep | null {
    for (const step of STORY) {
      if (this.finished.has(step.id)) continue;
      if (!step.done(g, this.seen(step))) return step;
      this.finished.add(step.id);
      if (step.id === this.shown && !step.quietDone) this.celebrated = step;
    }
    return null;
  }

  view(g: Game): StoryView | null {
    if (!g.campaign || g.status !== 'playing') { this.shown = ''; return null; }
    this.track(g);
    let step = this.advance(g);
    // The first bear does not wait for the player to catch up with the story.
    const bear = STORY.find((s) => s.id === 'bear')!;
    if (g.raid.active && g.kills === 0 && !this.finished.has('bear')) step = bear;
    if (step) {
      this.shown = step.id;
      return {
        id: step.id, kind: 'story', icon: step.icon, noMedal: step.noMedal,
        kicker: `Chapter ${step.chapter + 1} · ${CHAPTERS[step.chapter]}`,
        title: step.title(g), text: step.text(g),
        step: STORY.indexOf(step) + 1, steps: STORY.length,
        progress: step.progress ? step.progress(g) : null,
        urgent: !!step.urgent?.(g),
      };
    }
    this.shown = '';
    // After the story: an attack in progress, or today's first open goal from the plan.
    const day = Math.min(g.day, CAMPAIGN.days);
    if (g.raid.active) {
      const left = g.raiders;
      // A boss on the field: its name, and its health as the ring.
      const boss = g.animals.find((a) => a.mob?.boss);
      const bm = boss?.mob;
      return {
        id: `raid-${g.raid.next}`, kind: 'raid', icon: 'icon_paw', kicker: `Day ${day} · wave ${g.waveNo} · level ${g.level}`,
        title: 'Mutated animals are attacking!',
        text: bm
          ? `${BOSSES[bm.boss!].note} ${left - 1 > 0 ? `${left - 1} more ${left - 1 === 1 ? 'mutant is' : 'mutants are'} with it. ` : ''}When it dies it leaves a relic.`
          : `${left} ${left === 1 ? 'mutant is' : 'mutants are'} left. Fight beside your towers and walls, and repair what you can afterwards.`,
        step: 0, steps: 0, progress: bm && boss ? [Math.max(0, Math.round(boss.hp)), Math.round(bm.maxHp)] : null, urgent: true,
      };
    }
    const today = g.plan()[day - 1];
    const todo = today.goals.find((o) => !o.done);
    if (!todo) return null;
    const got = today.goals.filter((o) => o.done).length;
    const wave = g.nextWave;
    return {
      id: `goal-${today.day}-${today.goals.indexOf(todo)}`, kind: 'goal', icon: 'icon_star',
      kicker: `Day ${today.day} of ${CAMPAIGN.days} · ${today.title}`,
      title: todo.text,
      text: wave ? `Mutated animals attack again in ${mmss(g.attackIn)}.` : 'Hold on until dawn.',
      step: 0, steps: 0, progress: [got, today.goals.length], urgent: false,
    };
  }

  /** The whole story for the Journal: what is done, what is on now, and what is still ahead. */
  lines(g: Game): StoryLine[] {
    const now = this.shown;
    return STORY.map((step) => ({
      step,
      state: this.finished.has(step.id) ? 'done' : step.id === now ? 'now' : 'ahead',
      title: step.title(g),
      text: step.text(g),
    }));
  }
}

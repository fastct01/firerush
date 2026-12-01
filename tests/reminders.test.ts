import { describe, expect, it } from 'vitest';
import { HERO } from '../src/game/config';
import { Game } from '../src/game/game';
import { ReminderDeck, remindersFor } from '../src/ui/reminders';

const ids = (g: Game): string[] => remindersFor(g).map((r) => r.id);
/** A campaign with the furnace already burning, so its "light me" prompt is out of the way. */
function lit(): Game {
  const g = new Game(1234);
  g.resources.wood = 100;
  g.resources.food = 100; // the campaign starts with an empty larder, which would bring up the "meal" nudge
  g.issue({ t: 'furnace', level: 2 });
  g.step();
  return g;
}

describe('reminders', () => {
  it('at the very start only prompt about lighting the furnace, and about the meal there is no food for', () => {
    expect(ids(new Game(1234))).toEqual(['furnace-unlit', 'meal', 'goal-1-0']);
  });

  it('nag about full arms, and about wood or meat left on your back', () => {
    const g = new Game(1234);
    const h = g.hero!;
    h.woodStack = HERO.woodStackMax;
    expect(ids(g)).toContain('arms-full');
    h.woodStack = 4;
    expect(ids(g)).toContain('haul-wood');
    expect(ids(g)).not.toContain('arms-full');
    h.meatStack = 10;
    expect(ids(g)).toContain('haul-meat');
  });

  it('a furnace that has run out is urgent, comes first, and knows when the wood is on your back', () => {
    const g = new Game(1234);
    g.resources.wood = 30;
    g.issue({ t: 'furnace', level: 2 });
    g.step();
    expect(ids(g)).not.toContain('furnace-unlit');
    g.resources.wood = 0;
    g.step();
    const first = remindersFor(g)[0];
    expect(first.id).toBe('furnace-out');
    expect(first.urgent).toBe(true);
    g.hero!.woodStack = 5;
    expect(remindersFor(g)[0].lines.join(' ')).toMatch(/Wood Storage/i);
  });

  it('a missed meal says what would help: eat from the Inventory if there is cooked meat, cook what you carry, or hunt', () => {
    const g = new Game(1234);
    const h = g.hero!;
    const starving = (): string => remindersFor(g).find((r) => r.id === 'starving')?.lines.join(' ') ?? '';
    expect(starving()).toBe(''); // not hungry yet
    h.hunger = 1;
    expect(starving()).toMatch(/out of food/i);
    h.meatStack = 3;
    expect(starving()).toMatch(/raw/i);
    g.resources.food = 2;
    expect(starving()).toMatch(/Inventory/);
  });

  it('cooked meat waiting on the furnace asks to be collected, and raw meat in the larder asks for a lit furnace', () => {
    const g = new Game(1234);
    const line = (id: string): string => remindersFor(g).find((r) => r.id === id)?.lines.join(' ') ?? '';
    expect(ids(g)).not.toContain('collect-meat');
    expect(ids(g)).not.toContain('raw-waiting');
    g.raw = 4; // dropped at the larder, and the furnace is cold
    expect(line('raw-waiting')).toMatch(/not lit/);
    g.grill = 1;
    expect(line('collect-meat')).toMatch(/1 piece of cooked meat is waiting on the furnace\. Tap the furnace/);
    expect(ids(g)).not.toContain('raw-waiting');
    g.grill = g.grillCap;
    expect(line('collect-meat')).toMatch(/full of cooked meat/);
    g.grill = 0;
    g.raw = 0;
    expect(ids(g)).not.toContain('collect-meat');
  });

  it('once the hunt is on, suggest a watchtower, then walls and more towers as the level rises, and repairs after damage', () => {
    const g = new Game(1234);
    expect(ids(g)).not.toContain('wave-tower'); // nothing killed yet: the first fight is the story's business
    g.kills = 2;
    expect(ids(g)).toContain('wave-tower');
    expect(remindersFor(g).find((r) => r.id === 'wave-tower')!.lines.join(' ')).toMatch(/\$\d+/); // priced in dollars
    g.world.place('watchtower', 20, 40);
    expect(ids(g)).not.toContain('wave-tower');
    g.level = 3;
    expect(ids(g)).toContain('wave-walls');
    for (let i = 0; i < 6; i++) g.world.place('wall', 20 + i, 46);
    g.level = 4;
    expect(ids(g)).toContain('wave-more-towers');
    const tent = g.world.place('tent', 27, 37);
    tent.hp = 10;
    expect(ids(g)).toContain('repair');
    g.hero!.health = 30;
    expect(ids(g)).toContain('hurt');
  });

  it('never mention a spear or coins', () => {
    const g = lit();
    const h = g.hero!;
    g.kills = 2; g.level = 4; h.health = 30; h.woodStack = 12; h.meatStack = 6; g.time = 1 + 10 / 24; g.resources.wood = 100;
    g.animals.push({ id: 900, kind: 'bear', x: h.x + 0.5, y: h.y, tx: h.x, ty: h.y, wait: 0, dir: 0, hp: 5, state: 'attack', target: h.id, attackT: 0, bitten: false, raid: true });
    const all = remindersFor(g).flatMap((r) => r.lines).join(' ');
    expect(all).toMatch(/axe/);
    expect(all).not.toMatch(/spear|coins/i);
  });

  it('warn about night away from the fire, but not beside it', () => {
    const g = new Game(1234);
    g.resources.wood = 60;
    g.issue({ t: 'furnace', level: 2 });
    g.step();
    g.time = 0.95; // 22:48 on day 1
    g.hero!.x = g.world.furnace()!.x + 1.5;
    g.hero!.y = g.world.furnace()!.y + 4;
    expect(ids(g)).not.toContain('night-out'); // standing by the lit furnace
    g.hero!.x += 20;
    expect(ids(g)).toContain('night-out');
  });

  it('the deck shows one nudge at a time, rests before repeating, varies the line, and stops once it is dealt with', () => {
    const g = lit();
    const deck = new ReminderDeck();
    g.hero!.meatStack = 10;
    expect(deck.next(g, 0)).toBeNull(); // give them a chance to walk it home first
    const a = deck.next(g, 21)!;
    expect(a.id).toBe('haul-meat');
    expect(deck.next(g, 24)).toEqual(a); // still up
    expect(deck.next(g, 30)).toBeNull(); // gone, and a quiet gap before anything else
    expect(deck.next(g, 50)?.id).not.toBe('haul-meat'); // it rests; something else may take a turn
    const b = deck.next(g, 70)!;
    expect(b.id).toBe('haul-meat');
    expect(b.text).not.toBe(a.text);
    g.hero!.meatStack = 0;
    expect(deck.next(g, 71)).toBeNull(); // delivered: it goes quiet at once
  });

  it('urgent trouble cuts in over an ordinary nudge', () => {
    const g = lit();
    const deck = new ReminderDeck();
    g.hero!.meatStack = 10;
    deck.next(g, 0);
    expect(deck.next(g, 21)!.id).toBe('haul-meat');
    g.hero!.sick = true;
    const n = deck.next(g, 22)!;
    expect(n.id).toBe('frostbite');
    expect(n.urgent).toBe(true);
  });
});

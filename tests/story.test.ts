import { describe, expect, it } from 'vitest';
import { Game } from '../src/game/game';
import { HUNT, killsForLevel } from '../src/game/config';
import { planWave } from '../src/game/waves';
import { CHAPTERS, STORY, Story } from '../src/ui/story';
import { ReminderDeck, remindersFor } from '../src/ui/reminders';

/** Walk the controlled survivor a few tiles, a little at a time, as a player would. */
function walk(g: Game, story: Story, tiles = 4): void {
  const h = g.hero!;
  for (let i = 0; i < tiles * 4; i++) { h.x += 0.25; story.view(g); }
}

/** A game with the hunt switched off, for tests about the peaceful steps. */
function quiet(seed = 1234): Game {
  const g = new Game(seed);
  g.raid.at = Infinity;
  return g;
}

describe('the starter story', () => {
  it('is told in order, one step at a time, in four chapters', () => {
    expect(CHAPTERS.length).toBe(4);
    expect(STORY.map((s) => s.id)).toEqual([
      'walk', 'chop', 'bear', 'haul', 'light', 'tent',
      'level', 'night', 'trade', 'tower', 'walls',
      'traveller', 'greenhouse', 'jobs',
      'heat', 'upgrade', 'journal',
    ]);
    // Chapters only ever go forwards.
    for (let i = 1; i < STORY.length; i++) expect(STORY[i].chapter).toBeGreaterThanOrEqual(STORY[i - 1].chapter);
    for (const s of STORY) {
      const g = new Game(1);
      expect(s.title(g).length).toBeLessThanOrEqual(32);
      expect(s.text(g).length).toBeLessThanOrEqual(200);
      expect(s.text(g)).not.toMatch(/spear|coins/i); // it is an axe, and dollars
    }
  });

  it('starts with walking and moves on when the step is done, celebrating it once', () => {
    const g = quiet();
    const story = new Story();
    const first = story.view(g)!;
    expect(first).toMatchObject({ id: 'walk', kind: 'story', step: 1, steps: STORY.length });
    expect(first.kicker).toBe('Chapter 1 · Alone in the cold');
    expect(story.takeCompleted()).toBeNull();
    walk(g, story);
    expect(story.view(g)!.id).toBe('chop');
    expect(story.takeCompleted()!.id).toBe('walk');
    expect(story.takeCompleted()).toBeNull(); // only once
  });

  it('finishing "Chop down a tree" shows no Done card, the next step just comes in', () => {
    const g = quiet();
    const story = new Story();
    walk(g, story);
    expect(story.view(g)!.id).toBe('chop');
    story.takeCompleted();
    g.produced.wood = g.treeWood;
    expect(story.view(g)!.id).toBe('bear');
    expect(story.takeCompleted()).toBeNull();
    for (let i = 0; i < 5; i++) { story.view(g); expect(story.takeCompleted()).toBeNull(); } // nor later on
  });

  it('the first bear comes within the first minute and takes the card over, wherever the player has got to', () => {
    const g = new Game(1234);
    const story = new Story();
    expect(story.view(g)!.id).toBe('walk');
    expect(planWave(1, 1, g.seed).groups.some((p) => p.mob === 'bear')).toBe(true);
    // Wait for the attack (the player has done nothing yet).
    for (let i = 0; i < 20 * (HUNT.firstAfter + 1) && !g.raid.active; i++) g.step();
    expect(g.raid.active).toBe(true);
    expect(g.animals.filter((a) => a.raid).every((a) => a.kind === 'bear' || a.kind === 'wolf')).toBe(true);
    const v = story.view(g)!;
    expect(v).toMatchObject({ id: 'bear', urgent: true, title: 'Fight the mutated animals!' });
    expect(v.text).toMatch(/axe/);
  });

  it('the bear can be beaten with the axe alone, as the card says', () => {
    const g = new Game(1234);
    const story = new Story();
    walk(g, story);
    g.produced.wood = g.treeWood;
    expect(story.view(g)!.id).toBe('bear');
    expect(story.view(g)!.title).toBe('Mutated animals are coming');
    g.raid.at = g.time;
    g.step();
    const h = g.hero!;
    g.issue({ t: 'input', mx: 0, my: 0, act: true }); // hold E
    // Fight each animal as it reaches you.
    for (let i = 0; i < 20 * 40 && g.raid.active; i++) {
      const a = g.animals.find((x) => x.raid);
      if (a && Math.hypot(a.x - h.x, a.y - h.y) > 1) { a.x = h.x + 0.7; a.y = h.y; }
      g.step();
    }
    expect(g.raid.active).toBe(false);
    expect(g.raid.survived).toBe(1);
    expect(h.alive).toBe(true);
    expect(g.kills).toBe(planWave(1, 1, g.seed).bodies);
    expect(g.resources.cash).toBe(0); // wolves and bears pay no bounty
    expect(story.view(g)!.id).toBe('haul'); // and the story moves on
  });

  it('follows what the player actually does, through to the end, and then shows the plan', () => {
    const g = quiet();
    const story = new Story();
    const w = g.world;
    const f = w.furnace()!;
    const now = () => story.view(g)!.id;
    walk(g, story);
    expect(now()).toBe('chop');
    g.produced.wood = 3;
    expect(story.view(g)!.progress).toEqual([3, g.treeWood]);
    g.produced.wood = g.treeWood;
    expect(now()).toBe('bear');
    g.kills = 1;
    expect(now()).toBe('haul');
    g.hauled = 6;
    expect(now()).toBe('light');
    g.resources.wood = 100;
    g.issue({ t: 'furnace', level: 1 });
    g.step();
    expect(now()).toBe('tent');
    w.place('tent', f.x - 3, f.y - 3);
    w.version++;
    expect(now()).toBe('level');
    expect(story.view(g)!.progress).toEqual([1, killsForLevel(1)]);
    g.level = 2;
    expect(now()).toBe('night');
    g.time = 1 + 7 / 24; // day 2, 07:00
    expect(now()).toBe('trade');
    expect(story.view(g)!.text).toMatch(/09:00/); // the trader is not here yet, and the card says when
    g.time = 1 + 10 / 24;
    expect(story.view(g)!.text).toMatch(/choose how much wood to sell/);
    g.issue({ t: 'sell', wood: 10 });
    g.step();
    expect(now()).toBe('tower');
    w.place('watchtower', f.x - 4, f.y + 5);
    expect(now()).toBe('walls');
    for (let i = 0; i < 4; i++) w.place('wall', f.x - 6 + i, f.y + 9);
    expect(now()).toBe('traveller');
    g.recruited = true;
    expect(now()).toBe('greenhouse');
    w.place('greenhouse', f.x + 4, f.y - 2);
    expect(now()).toBe('jobs');
    story.note('people'); // the People panel was opened while this step was showing
    expect(now()).toBe('heat');
    expect(story.view(g)!.text).toMatch(/colder/);
    g.issue({ t: 'furnace', level: 2 });
    g.step();
    expect(now()).toBe('upgrade');
    g.upgraded = true;
    expect(now()).toBe('journal');
    expect(story.running).toBe(true);
    story.note('journal');
    story.view(g);
    expect(story.running).toBe(false);
    g.time = 2 + 10 / 24; // the next day has goals of its own
    const after = story.view(g)!;
    expect(after.kind).toBe('goal');
    expect(after.kicker).toMatch(/^Day 3 of 7/);
    expect(after.text).toMatch(/Next attack|Hold on/);
  });

  it('a panel opened before its step came up does not count', () => {
    const g = quiet();
    const story = new Story();
    story.view(g);
    story.note('people'); // too early: the card is still on "walk"
    walk(g, story);
    g.produced.wood = g.treeWood; g.kills = 1; g.hauled = 6; g.everLit = true; g.level = 2; g.sold = 5; g.recruited = true;
    const f = g.world.furnace()!;
    g.world.place('tent', f.x - 3, f.y - 3);
    g.world.place('watchtower', f.x - 4, f.y + 5);
    for (let i = 0; i < 4; i++) g.world.place('wall', f.x - 6 + i, f.y + 9);
    g.world.place('greenhouse', f.x + 4, f.y - 2);
    g.time = 1.3;
    expect(story.view(g)!.id).toBe('jobs');
  });

  it('keeps reminders quiet about what the card is already saying', () => {
    const g = quiet();
    const story = new Story();
    walk(g, story);
    g.produced.wood = g.treeWood; g.kills = 1; g.hauled = 6;
    expect(story.view(g)!.id).toBe('light');
    expect(remindersFor(g).map((r) => r.id)).toContain('furnace-unlit');
    expect(story.mutes('furnace-unlit')).toBe(true);
    expect(story.mutes('goal-1-0')).toBe(true); // the card shows the goal itself
    expect(story.mutes('frostbite')).toBe(false); // danger is never silenced
    const deck = new ReminderDeck();
    for (let t = 0; t < 60; t++) expect(deck.next(g, t, (id) => story.mutes(id))?.id).not.toBe('furnace-unlit');
  });

  it('shows nothing in the settlement scenario or once the game is over', () => {
    expect(new Story().view(new Game(1, { scenario: 'settlement' }))).toBeNull();
    const g = new Game(1234);
    g.status = 'lost';
    expect(new Story().view(g)).toBeNull();
  });
});

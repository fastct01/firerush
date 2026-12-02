import type { BuildingType, WeaponId } from './config';

/**
 * Every player action is a command applied at the start of a game tick, so a
 * recorded command list + seed reproduces a game (benchmark input replay).
 * Movement input is recorded only when it changes, which keeps logs small.
 */
export type Command =
  /** `flip`: turned while placing (orient.ts; types with BuildingDef.turns). Left out when as drawn, so old logs replay as they were. */
  | { t: 'place'; b: BuildingType; x: number; y: number; flip?: boolean }
  | { t: 'demolish'; id: number }
  | { t: 'furnace'; level: number }
  | { t: 'toggle'; id: number }
  | { t: 'assign'; id: number; delta: number }
  /** Movement direction of the controlled villager in world units, plus "work" and "run" held. */
  | { t: 'input'; mx: number; my: number; act: boolean; run?: boolean }
  /** Click / tap to walk somewhere; work on whatever is there on arrival. */
  | { t: 'goto'; x: number; y: number }
  /** Take control of another villager. */
  | { t: 'control'; id: number }
  /** Sell exactly this much wood to the trader (never more than is in store). */
  | { t: 'sell'; wood: number }
  /** Upgrade a building one level, or repair what the animals broke. */
  | { t: 'upgrade'; id: number }
  | { t: 'repair'; id: number }
  /** Carry out one of the plans offered before the next attack (see prepare.ts). */
  | { t: 'prepare'; plan: 'tower' | 'walls' | 'fire' }
  /** Buy a personal weapon in the Character panel (campaign only). */
  | { t: 'weapon'; id: WeaponId }
  /** Eat one piece of cooked meat from the food store (the Inventory tab; campaign only). */
  | { t: 'eat' }
  /** Take the cooked meat waiting on the furnace into the food store (tapping the furnace; campaign only). */
  | { t: 'collect' }
  /** Campaign: the relic chosen from the three a dead boss left, and playing on after the seventh dawn. */
  | { t: 'relic'; id: string }
  | { t: 'continue' }
  /** Campaign: a level of armour for the hero (dollars alone, without end). */
  | { t: 'armour' }
  /** Campaign: a level of the hero's carry (more logs in a stack) or speed, up to CARRY.max / SPEED.max. */
  | { t: 'carry' }
  | { t: 'speed' };

export interface RecordedCommand {
  tick: number;
  cmd: Command;
}

export class CommandRecorder {
  log: RecordedCommand[] = [];
  record(tick: number, cmd: Command): void {
    this.log.push({ tick, cmd });
  }
  toJSON(): string {
    return JSON.stringify(this.log);
  }
}

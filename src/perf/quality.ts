/**
 * Adaptive quality controller: a feedback loop that trades heat-grid resolution
 * (which also sets the number of solver sub-steps) and particle count against
 * the 16.7 ms frame budget.
 *
 * rAF intervals saturate at the display refresh rate, so headroom is judged from
 * the CPU work time of each frame, while missed frames (interval > budget) drive
 * downgrades. Hysteresis: two bad windows to step down, five good windows to step
 * up, and a cool-down after every change so the controller does not oscillate.
 */

export interface QualityLevel {
  name: string;
  /** Heat cells per tile. */
  q: number;
  particles: number;
}

export const QUALITY_LEVELS: QualityLevel[] = [
  { name: 'Low', q: 1, particles: 1500 },
  { name: 'Medium', q: 2, particles: 5000 },
  { name: 'High', q: 2, particles: 12000 },
  { name: 'Ultra', q: 4, particles: 24000 },
];

export class AdaptiveQuality {
  enabled = true;
  level: number;
  budgetMs = 1000 / 60;
  private windowStart = 0;
  private frames = 0;
  private missed = 0;
  private work: number[] = [];
  private badWindows = 0;
  private goodWindows = 0;
  private cooldownUntil = 0;
  /** History of (time, level) changes for telemetry. */
  changes: { t: number; level: number; reason: string }[] = [];

  constructor(initial: number) {
    this.level = initial;
  }

  /** Feed one frame. Returns the new level if it changed, otherwise -1. */
  update(now: number, frameMs: number, workMs: number): number {
    if (!this.enabled) return -1;
    if (!this.windowStart) this.windowStart = now;
    this.frames++;
    if (frameMs > this.budgetMs * 1.25) this.missed++;
    this.work.push(workMs);
    if (now - this.windowStart < 1000) return -1;

    const missRate = this.missed / this.frames;
    const sorted = this.work.sort((a, b) => a - b);
    const workP90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
    this.windowStart = now;
    this.frames = 0;
    this.missed = 0;
    this.work = [];
    if (now < this.cooldownUntil) return -1;

    const bad = missRate > 0.1 || workP90 > this.budgetMs * 0.85;
    const good = missRate < 0.02 && workP90 < this.budgetMs * 0.4;
    this.badWindows = bad ? this.badWindows + 1 : 0;
    this.goodWindows = good ? this.goodWindows + 1 : 0;
    if (this.badWindows >= 2 && this.level > 0) {
      return this.set(this.level - 1, now, `miss ${(missRate * 100).toFixed(0)}% work p90 ${workP90.toFixed(1)}ms`);
    }
    if (this.goodWindows >= 5 && this.level < QUALITY_LEVELS.length - 1) {
      return this.set(this.level + 1, now, `headroom: work p90 ${workP90.toFixed(1)}ms`);
    }
    return -1;
  }

  set(level: number, now: number, reason = 'manual'): number {
    this.level = Math.max(0, Math.min(QUALITY_LEVELS.length - 1, level));
    this.badWindows = 0;
    this.goodWindows = 0;
    this.cooldownUntil = now + 4000;
    this.changes.push({ t: now, level: this.level, reason });
    return this.level;
  }
}

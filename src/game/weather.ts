/** Deterministic 30-day weather: a cooling trend, day/night swing and scheduled cold fronts. */

export interface ColdFront {
  name: string;
  start: number; // in days (0-based game time)
  end: number;
  drop: number; // extra degrees of cold at peak
  wind: number; // loss multiplier at peak
}

export const COLD_FRONTS: ColdFront[] = [
  { name: 'First Frost', start: 4.6, end: 6.4, drop: 12, wind: 1.9 },
  { name: 'Whiteout', start: 10.5, end: 12.8, drop: 16, wind: 2.2 },
  { name: 'Iron Wind', start: 16.4, end: 19.0, drop: 19, wind: 2.5 },
  { name: 'The Long Night', start: 22.5, end: 25.2, drop: 22, wind: 2.7 },
  { name: 'Final Storm', start: 27.2, end: 30.0, drop: 26, wind: 3.0 },
];

export interface Weather {
  ambient: number;
  /** Multiplier on the base loss rate. */
  windMul: number;
  /** Unit wind direction (blowing towards). */
  windDir: [number, number];
  /** Wind direction quantised to 8 sectors (changes trigger an exposure rebuild). */
  windSector: number;
  /** 0..1 storm intensity. */
  storm: number;
  front: ColdFront | null;
}

function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export function frontIntensity(f: ColdFront, t: number): number {
  const ramp = 0.35;
  return smooth((t - f.start) / ramp) * smooth((f.end - t) / ramp);
}

/**
 * Weather at game time t (days, 0-based, so t = 0.5 is noon on day 1). `coldPerDay` is the
 * cooling trend in degrees a day (the campaign's is steeper than the 30-day game's).
 */
export function weatherAt(t: number, seed = 1, coldPerDay = 0.85): Weather {
  const hour = (t % 1) * 24;
  // The cooling trend has a floor (the campaign can go on past its week); the fronts still bite below it.
  let ambient = -12 - Math.min(28, coldPerDay * t) + 4.5 * Math.cos((2 * Math.PI * (hour - 14)) / 24);
  let windMul = 1 + 0.15 * Math.sin(t * 5.3 + seed);
  let storm = 0;
  let front: ColdFront | null = null;
  for (const f of COLD_FRONTS) {
    const k = frontIntensity(f, t);
    if (k > storm) { storm = k; front = k > 0.05 ? f : front; }
    ambient -= f.drop * k;
    windMul += (f.wind - 1) * k;
  }
  // Prevailing wind from the north-west, swinging slowly; storms come straight from the cliffs.
  const angle = 0.9 + 0.7 * Math.sin(t * 0.9 + seed * 1.7) * (1 - storm) + storm * 0.2;
  const windDir: [number, number] = [Math.cos(angle), Math.sin(angle)];
  const sector = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return { ambient, windMul, windDir, windSector: sector, storm, front };
}

export function sectorDir(sector: number): [number, number] {
  const a = sector * (Math.PI / 4);
  return [Math.cos(a), Math.sin(a)];
}

export function upcomingFronts(t: number): ColdFront[] {
  return COLD_FRONTS.filter((f) => f.end > t);
}

/**
 * A bot that plays the economy only: every wave it banks the purse, claims a sector when it can
 * afford one (never spending more than half its money on land), fills free slots with towers and
 * puts the rest into the cheapest upgrade. Prints the pressure (threat / engaged defence) per wave.
 *
 *   node --experimental-strip-types tools/sim.ts [waves=500] [maxSectors] [json]
 *
 * maxSectors makes the bot a turtle that stops expanding; a third argument also prints the
 * boss-wave pressures for waves 10 to 200 as JSON (the chart in the design document).
 */
import { BAL, K, mobLevel, mobCount, threat, purse, dpsNeeded, sectorCost, frontier, fronts, effect, upgradeCost, waveKind, short, ambient, eraOf } from '../src/game/balance.ts';

const MEAN_HP = 5;          // mean base health of a mixed pack (wolf 3, bear 10, boar 6, ...)
const TOWER_DPS = 2.2;      // a level-1 watchtower
const TOWER_BUILD = 40;     // dollars (plus wood, which is a physical resource and not modelled)
const TOWER_UP = 18;        // dollars for level 1 -> 2
const HERO_DPS = 5.5;       // 3 damage every 0.55 s
const HERO_UP = 18;
const MOBILE = 0.15;        // share of the defence that can move to whichever front is hit (waves are unseen)

const WAVES = Number(process.argv[2] ?? 500);
const MAX_SECTORS = Number(process.argv[3] ?? 1e9);  // a turtle stops expanding here
let cash = 0, sectors = 1;
const towers: number[] = [];
let hero = 1;
const rows: string[] = [];
let minP = 9, maxP = 0, sumP = 0, over = 0;
const show = new Set([1, 2, 3, 5, 8, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 400, 500, 1000, 2000]);
const trace: number[] = [0];

function defence(): number {
  return towers.reduce((s, l) => s + effect(TOWER_DPS, l), 0) + effect(HERO_DPS, hero);
}
function spend(): void {
  for (;;) {
    // land first, but never with more than half the bank
    if (sectors < MAX_SECTORS && sectorCost(sectors) <= cash * 0.5) { cash -= sectorCost(sectors); sectors++; continue; }
    if (towers.length < sectors * BAL.SLOTS_PER_SECTOR && cash >= TOWER_BUILD) { cash -= TOWER_BUILD; towers.push(1); continue; }
    // cheapest upgrade among towers and the hero
    let best = -1, bestCost = upgradeCost(HERO_UP, hero);
    for (let i = 0; i < towers.length; i++) { const c = upgradeCost(TOWER_UP, towers[i]); if (c < bestCost) { bestCost = c; best = i; } }
    if (bestCost > cash) return;
    cash -= bestCost;
    if (best < 0) hero++; else towers[best]++;
  }
}

for (let w = 1; w <= WAVES; w++) {
  spend();
  const f = fronts(sectors), p = frontier(sectors);
  const engaged = defence() * ((1 - MOBILE) * f / p + MOBILE);
  const pressure = dpsNeeded(w, MEAN_HP) / engaged;
  if (w > 3) { minP = Math.min(minP, pressure); maxP = Math.max(maxP, pressure); sumP += pressure; if (pressure > 1.25) over++; }
  if (show.has(w)) {
    const avgL = towers.length ? towers.reduce((a, b) => a + b, 0) / towers.length : 0;
    rows.push([w, waveKind(w), mobCount(w), mobLevel(w).toPrecision(3), short(threat(w, MEAN_HP)), short(purse(w, MEAN_HP)), sectors, towers.length, avgL.toFixed(1), hero, short(defence()), pressure.toFixed(2), ambient(eraOf(w)).toFixed(1)].join('\t'));
  }
  trace.push(pressure);
  cash += purse(w, MEAN_HP);
}
console.log(`K = ${K.toFixed(4)}   1/K = ${(1 / K).toFixed(4)}`);
console.log(['wave', 'kind', 'mobs', 'm(w)', 'threat', 'purse', 'sect', 'towers', 'avgL', 'hero', 'dps', 'press', 'T_amb'].join('\t'));
console.log(rows.join('\n'));
console.log(`pressure over waves 4..${WAVES}: min ${minP.toFixed(2)}  mean ${(sumP / (WAVES - 3)).toFixed(2)}  max ${maxP.toFixed(2)}  waves above 1.25: ${over}`);

const band = (a: number, b: number) => trace.slice(a, b + 1).map(p => p.toFixed(2)).join(' ');
console.log('waves 41-60: ' + band(41, 60));
if (WAVES >= 320) console.log('waves 301-320: ' + band(301, 320));

if (process.argv[4]) { const out = []; for (let w = 10; w <= 200; w += 10) out.push(Number(trace[w].toFixed(2))); console.log('JSON ' + JSON.stringify(out)); }

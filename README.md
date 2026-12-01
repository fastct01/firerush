# Firerush

A 2.5D (isometric) browser survival strategy game whose core mechanic is a **physically based heat simulation computed on the GPU**.

**The campaign:** you are alone at an abandoned camp in a frozen forest, with an axe. Two things are trying to kill you, and both get worse:

1. **The mutants.** A chemical spill has mutated every animal in the valley and made them angry. A bear and its wolves come for the camp within the first minute, and the waves never stop: each is bigger than the last and brings new creatures (boars, two-tail foxes, twinjaws, bone-wing ravens, musk oxen, crusted bears, mammoths, brutes, fumes and sludge worms), with a pack leader on every fifth wave and a boss on every tenth. You fight with the axe: tap a mutant (or press E beside it: one press and you keep swinging, and every spin hits everything within reach). Every kill counts towards your **level** (a new level heals you, toughens you and sharpens the axe), and the big ones, the mammoths, brutes, pack leaders and bosses, pay a **bounty** at once.
2. **The cold.** Every day is colder than the one before. Chop wood, keep the **furnace** burning and turn it up as the cold deepens.

Bounties are dollars, dollars and wood buy **watchtowers and palisades** (and dollars alone buy their levels, without end), and a free bed brings a traveller every morning to work for you. You win at dawn after the seventh night if you are still alive and the furnace is still standing; after that you can keep playing, and the waves go on for as long as you hold out.

Heat really flows: it spreads from the furnace, fires and heaters, is held in by walls and insulated homes, and is stripped away by blizzard winds. Survivors standing in cold cells get frostbite, and a greenhouse out in the cold grows nothing, so the layout of the camp matters.

The game is TypeScript + WebGL 2.0 + GLSL ES 3.00 with **no third-party engine**. Vite builds it, Vitest tests it, and GitHub Actions deploys it to GitHub Pages. All art comes from the **Firerush snow-survival asset pack** (204 original isometric assets; see [Art](#art)). Most sound effects are synthesised with WebAudio. The snow footsteps, the falling trees, the bell and goal chimes, the icicle taps when a story step is done and the animals' bodies dropping into the snow are ElevenLabs sound effects made by `tools/gen_sfx.py` into `public/sfx/` (the raw takes are in `tools/sfx-source/`). The footsteps are short grains cut from longer takes. The axe chopping a tree is a recording you supplied (`public/sfx/chop1.mp3`, its lead-in silence trimmed; the original is `tools/sfx-source/chop-original.mp3`). An animal's fall plays a light, middling or heavy take by the animal's size. Until the icicle and animal-fall takes are generated, the modelled marimba tick and a synthesised flump stand in.

## Running

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN with --host, for testing on a phone)
npm test           # Vitest: solver, pathfinding, game rules, story, reminders, and a bot that plays the campaign
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build

# only when the asset pack changes (needs Python 3 + Pillow):
python3 tools/pack_assets.py ~/Downloads/firerush_asset_pack
```

Requires a WebGL 2.0 browser: Chrome, Edge, Firefox, or Safari 15+.

## How to play

| | Mouse / keyboard | Touch |
|---|---|---|
| Move your villager | **WASD** / arrow keys | drag a thumb in the lower left of the screen, or tap the ground |
| Run (uses stamina, which refills when you walk or stop) | hold **Shift** | drag the thumb further out |
| Work: chop, mine, hunt, fight, build (one axe for all of it) | hold **E** (or F) next to a tree, coal seam, deer, hare, bear, wolf or building site | touch the right half of the screen |
| Walk to something and work on it | click it | tap it |
| Switch villager | **Tab** (Shift+Tab back), click a villager, or ▶ on the Crew tab of Character | tap a villager |
| Mark a building site | **B** → pick → click the map (**R** rotates gates) | tap to position, then ✓ Place |
| Look around / zoom | drag the map, mouse wheel, `+`/`-`; **C** recentres | drag · pinch (above the touch areas) |
| Inspect a building | click a finished building | tap |
| Heat map · character · journal · settings | **H** · **P** · **T** · **L** | the backpack in the dock; heat map and journal under the pause button |
| Furnace power | click the fire level (top left, under the level) or the furnace, or `[` `]` | tap the fire level or the furnace |
| Pause / resume | **Space**; **Esc** (with nothing open) pauses and opens the settings | the pause button, which opens the settings |
| Sound on / off | **M** | — |
| Performance overlay | F3 or `` ` `` | Settings → Perf overlay |

**The starter story** teaches the game one step at a time. A strip in the middle of the screen, under the alerts, shows the one thing to do next; it unfolds with a sentence on why and how whenever it changes or is tapped, and a ring shows how far through you are. Finishing a step stamps it done and brings up the next:

| Chapter | Steps |
|---|---|
| 1 · Alone in the cold | walk, chop a tree, **fight the first bear**, take the logs to the Wood Storage, light the furnace, build a Tent |
| 2 · Hold the camp | reach level 2, get through the night, sell wood to the trader, build a Watchtower, put up palisades |
| 3 · Company | make room for a traveller, build a Greenhouse, give your people jobs |
| 4 · The long winter | turn the furnace up, upgrade a building, open the Journal |

The first bear takes the strip over while it is at the camp, wherever you have got to. After the last step the strip carries on with today's goal from the plan. The steps and their rules are in `src/ui/story.ts`; like the reminders, the story only reads game state.

**The Journal** (the bell, or **T**) has three tabs: **Story** (every step, with what is done, what is on now and what is still ahead), **Plan** (goals for each of the seven days) and **Notifications** (every message the camp has had, newest first). The badge on the bell counts new warnings.

**The hunt** (`HUNT`, `killsForLevel` and `axeDamage` in `src/game/config.ts`; the waves, the mutants and the economy come from the **Firerush mutant pack**: `src/game/balance.ts`, `mobs.ts`, `waves.ts`, `defences.ts`, with the rules in plain words in the pack's `mechanics/MECHANICS.md`):

- The first attack comes 35 seconds in. When the last mutant of an attack is dead there is a quiet spell, with a countdown at the top, before the next: 135 seconds after the first wave, shrinking to 45 seconds from the eighth on (`lullAfter`). A straggler never stalls the game: two minutes after the last body appeared, the wave is over whatever is still alive. Twelve seconds before a wave the forest glows green on the side it will come from; six seconds before, the howling starts.
- Wave w has about `3 w^1.05` bodies (3, 6, 10, 13, 16...; 300 at most), which the director spends on whatever is unlocked by then, about two waves in three leaning to a theme (pack, herd, claws, flock, spill). Every mutant's health and bite grow with `w^0.35 × 1.035^(w-1)`; speed never does. The bodies come out of the forest one group after another over 6 to 20 seconds; a pack leader (every fifth wave) comes with the middle of the pack and a boss (every tenth) last. Everything is a function of the wave number and the seed, so replays are exact.
- Only the big ones pay (`HUNT.paid`): a mammoth or a brute, a pack leader (a quarter of its pack's purse) and a boss (60% of it), `1.2 × base health × level^1.65` dollars on the spot. Wolves, bears and the rest pay nothing; the trader is the everyday money. The bosses come in turn: the **Den Mother** (wave 10, howls up six wolves every ten seconds), **Old White** (20, walks through timber), **the Matriarch** (30, a straight line to the furnace), **the Drummer** (40, gums up towers), **the Plume** (50, strips heat three times as fast); each leaves the choice of a **relic** (a whetstone, spyglass, bounty ledger, thick furs or salt lick) that lasts the game.
- The creatures keep their own ways: a bear's club knocks you back; a boar charges after a straight run-up and hits a wall for triple; a two-tail fox bites no wall but slips through gates to steal food; a twinjaw bites twice and, like the crusted bear and Old White, carries a sludge crust that ignores 2.5% of damage for every degree below zero where it stands (half at −20°) and chills its own cell of the heat field; a bone-wing raven flies over walls at the nearest person and only arrows and crossbow bolts reach it; a musk ox takes half damage from the front; a mammoth walks through timber (a palisade of level 6 or more is stone and holds it); a brute stops 11 tiles out and throws leaking drums that leave cold pools; a fume puts fires out (never the furnace) and cannot enter ground above freezing; a sludge worm travels under the ice, unseen and untouchable, and comes up near the furnace three seconds after the ice cracks. The furnace is a stone hearth: it takes a mutant's base bite, not its wave-grown one.
- Level L takes `3 + 5 (L - 1)` kills to leave. Kills by your watchtowers count as well.
- The axe does `3 + (L - 1) / 2` damage a blow (a bear has 10 health, a wolf 3), and bites hurt you less as you level and with every level of **armour** you buy ($18 for the first, 17% more for each after, each one 10% less bite). Reaching a level heals you completely.
- The mutants head for the furnace, biting through whatever is in the way, and turn on anyone outdoors who comes close. If the furnace is destroyed, or nobody is left alive, the camp is lost.

**The cold:** the outside temperature drops 2.4 degrees a day on top of the day and night swing, and a cold front blows in near the end. The furnace has five settings; each burns more wood per hour, and it goes out when the store is empty.

**Wood** is what everything is built from and what the furnace burns. You carry what you chop as a load of logs on your back (12 at most) and it only counts once it is in the Wood Storage. The camp can hold 120 wood and 60 food; a **Storage** barn adds 150 and 60. In the campaign the forest is dense, a tree gives 10 logs before it falls (`CAMPAIGN.treeWood`; 6 in the settlement scenario), and it grows back where you felled it.

**Dollars** come from the **trader**, who stands at the Trade Stall from 09:00 to 17:00 from day 2, and from the bounties on the big mutants, leaders and bosses. Tap him (or the chip at the top) to open the trading sheet: it shows the wood in store and the price (2 dollars a log), a slider from zero to everything you have, and what you would sell, earn and keep. Nothing is sold until you press **Sell Wood**, and the game never sells wood by itself. Dollars pay for Watchtowers, gates and upgrades.

**Food:** you eat twice a day, and you start the campaign with no food, wood or dollars at all. Bears and wolves are meat, and deer and hares can be hunted with the axe as well, but meat is scarce: a kill by hand gives one piece of meat half the time and nothing the other half, whatever the animal (`CAMPAIGN.meatChance`). A tower's kill gives none. Meat is raw until it is cooked. Carry it to the **Meat Storage** and it is dropped there raw; while the furnace burns it cooks by itself, one piece every 1.2 seconds (1 food each). Cooked pieces wait on the furnace, 6 at most, and cooking pauses while it is full; a small tag by the furnace shows how many are ready. **Tap the furnace** (or press Collect in its panel) to take them into the food store. If you missed a meal, you eat the next piece straight off the fire. You can also eat cooked meat by hand, on the Inventory tab of the Character panel: a piece from the store gives back 10 health and ends the hunger of a missed meal, one bite every 2 seconds (`CAMPAIGN.eat`), and not when you are in full health and fed. The Meat Storage keeps the cooked food: tap it to upgrade it (twice), and each level stores 30 more food and lets the furnace hold 4 more cooked pieces. Once travellers join you, a Greenhouse with two workers grows enough for the whole camp, but only while the furnace keeps it warm. When the food runs out people lose health and work at half speed, and eventually die.

**Company:** you start alone. From day 2 a traveller comes by every morning at 08:00 and stays if there is a free bed (six people at most). Give them jobs on the **Crew** tab of the Character panel: lumber camp, greenhouse, or guard on a tower.

**Character** (the gold backpack in the dock, your gauges top left, or **P**) is your own page. It opens with your portrait and name; its **Upgrades** tab shows your level, what you carry, and a shop of personal weapons paid for with wood and dollars; the **Inventory** tab shows your health, the next meal, the cooked meat in store with an **Eat a piece** button, and the raw meat and logs still on your back; the **Crew** tab is the survivors list with their jobs. The weapons (`WEAPONS` in `src/game/config.ts`) come in two lines, each bought in order:

| Weapon | Cost | What it does |
|---|---|---|
| Steel Axe | 15 wood, $25 | +2 damage a blow, 20% quicker through wood |
| Battle Axe | 30 wood, $70 | +4 damage a blow, 35% quicker through wood, 20% quicker blows in a fight |
| Crossbow | 25 wood, $40 | shoots the nearest wolf or bear within 6 tiles by itself: 2 damage, a bolt every 1.5 s |
| Arbalest | 40 wood, $90 | the same within 8 tiles: 3 damage, a bolt every second |

The crossbow fires while you walk, chop or build, but not while you are swinging the axe at an animal, frostbitten or indoors; its kills are yours (meat on your back, the pelt's dollars, and they count towards your level). The axe in your hands is tinted and sized by its tier. The weapon icons and the dock icon are drawn by `tools/pack_extras.py` in the style of the pack's UI icons. Weapons belong to the campaign only.

**Watchtowers and walls:** a Watchtower (20 wood, $40) shoots anything within 10 tiles by itself, ravens included: 2.6 damage every 1.2 seconds (faster with a guard on duty), 10% more for every level, and a tile further at levels 6, 11 and 16. Palisades and gates hold the mutants back while the towers shoot; a bear tears one down in a few seconds, and a crusted bear gums up a tower it bites for three seconds. A lit Fire Barrel burns every mutant within 2.5 tiles and its warmth melts the sludge crust.

**Upgrades and repairs:** tap a building to see its condition. Repair costs wood in proportion to the damage. Homes, workplaces and the Storage can be upgraded twice for wood and dollars: each level adds half again to its health and to what it does (beds, output, capacity). Watchtowers, palisades and gates follow the defences' own law instead: a level costs dollars alone ($18 for a tower's second level, $4 for a palisade's, 17% more for each level after) and there is no last one; each level is worth 10% more damage (towers) or health (walls and gates).

**The seven days** (the Journal's Plan tab lists a few goals for each day and ticks them off): light the furnace, kill your first bear and put up a Tent on day 1; trade, a Watchtower and a traveller on day 2; palisades, a Greenhouse and level 3 on day 3; a Lumber Camp, an upgrade and repairs on day 4; the furnace at 3 or more, a second tower and level 5 on day 5; a third tower and 60 wood in store on day 6; and on day 7, hold on until dawn. A day lasts three minutes.

The world is **endless and procedurally generated**, Minecraft-style: it is split into 16×16-tile chunks that are generated from the seed the first time anything looks at them, so you can walk in any direction for ever. Layered noise makes forests, frozen lakes, rocky mountains and coal outcrops on their flanks; the starting clearing and three coal seams near it are guaranteed. Deer roam around wherever you are. The heat simulation and building are limited to the **settlement zone** (the 64×64 tiles around the camp, shown with a dashed border in build mode); out in the wilderness the temperature is simply the outside air, so do not stay out too long.

The ground is covered in a layer of snow: everyone who walks through it leaves footprints and, with traffic, trodden paths (which are quicker to walk). Falling snow fills them back in, within seconds during a blizzard. Snow melts away wherever the heat field is above freezing.

Every axe, pickaxe and hammer blow is animated (wind-up, swing, hit-stop, flying chips, screen shake) with synthesised WebAudio sounds, and a tree falls over after its last log (the tenth in the campaign). Every blow with the axe (felling a tree, hacking at coal, hunting, fighting) is a **spin**: you gather yourself, then whirl a full circle with the axe held out level in both hands (arms stretched out in front, the two mittens closed round the handle), the body facing it and turning with it through sixteen headings, feet shuffling round, the blade passing behind you and round to the target, trailed by a ribbon in the colour of your axe, fading copies of the blade, a shadow of the sweep on the snow and loose snow thrown off the ground (`spinPose` and `pushSpin` in `src/render/scene.ts`). Footsteps crunch in the snow: deeper, fuller crunches in fresh powder, tighter ones on trodden paths, none on thawed ground.

**Resources:** food, wood and dollars, shown at the top as stock / capacity. Coal and iron are still in the world (coal seams on the mountain flanks; every fifth lump comes with iron ore) and appear in the bar once you find some. They are optional in the campaign: iron buys Fire Barrels, coal fuels them.

**Buildings:** Furnace, Tent, Greenhouse, Lumber Camp, Palisade, Gate, Watchtower and Storage come first in the build menu. Log Cabin, Yurt, Cookhouse, Meat Rack, Coal Mine, Fire Barrel, Campfire, Torch and the three flat stores (Wood Storage, Meat Storage, Trade Stall) are there as well. The stores show what is really in them: one log in the Wood Storage for every log you have.

**Scenery:** the camp stands among the ruins of an older one (a roofless shack, a wrecked cart, snowed-in crates, a broken palisade), more ruins lie scattered through the wilderness, and small stones are strewn everywhere. They are made from the asset pack's own sprites by `tools/pack_extras.py` and are scenery only: they never block anyone. The settlement scenario (and so the benchmark) has no predators or hares.

**Reminders:** when something needs your attention (the furnace has gone out, the store is full, you are badly hurt, the attacks are growing and there is no tower, the greenhouse is cold) a short line appears at the top left, under the player panel. Each one says what the matter is and what to do about it. They come one at a time with pauses in between, stop as soon as the thing is dealt with, stay quiet about whatever the story strip is already asking for, and can be switched off under Settings → Reminders. The lines and their rules live in `src/ui/reminders.ts`. Messages about things that happened (a kill, a sale, an attack beaten off) appear as short notices in the same place and are kept in the Journal. Only one pop-up is on screen at a time: an urgent reminder (you are being bitten, the fire is out) comes first, then a danger chip in the top row (a predator, a blizzard; attacks get no chip), then the newest notice, then a calmer chip (the trader, a cold front) or an ordinary reminder, whichever came first. The story card and the level bar are not pop-ups and stay where they are. Story strip, notices and reminders share one look, taken from the asset pack's frost panel: a navy plate with an ice-blue rim, the rim coloured by the kind of news.

Placed buildings start as **construction sites**: build them yourself (hold E), and idle villagers help during the day. The furnace burns wood in the campaign (coal in the settlement scenario); when the fuel runs out, the heat goes with it. Survivors get frostbite below −8 °C (the white contour on the heat map). Villagers you are not controlling follow their jobs and sleep at home.

`?scenario=settlement` starts directly in the full furnace town (12 survivors, no controlled villager, a coal furnace, no attacks, no storage limits, 30 days). The benchmark always uses that scenario, and none of the campaign rules apply to it, so its results stay reproducible and comparable with earlier runs. The separate siege benchmark (below) is the one run that uses the campaign.

## Architecture

```
src/
  engine/   gl.ts (context + capability detection) · shader.ts · camera.ts (iso) · input.ts (mouse/keys/touch)
            spriteBatch.ts (batched quads from a texture array, 1 draw call per layer) · rng.ts (seeded)
  sim/      heatModel.ts   the PDE, FTCS + Jacobi kernels, probe packing (shared by CPU, GPU and tests)
            cpuSolver.ts   CPU reference solver; also the fallback without float render targets
            gpuSolver.ts   GLSL ES 3.00 ping-pong solver, probe pass, sync + async (PBO + fence) readback
            heatSystem.ts  couples a solver to the game, swaps CPU/GPU at runtime, changes resolution
  game/     config.ts · world.ts (endless chunked world, noise generator, placement, construction)
            flowField.ts (windowed flow fields) · snowTrails.ts · weather.ts · heatCoupling.ts
            game.ts (fixed-tick simulation driven by commands: controlled villager, AI villagers,
            construction, the seven-day campaign: trader, the waves of mutants and their traits, towers, upgrades) · commands.ts (recorder for replays, incl. movement input)
            balance.ts (the scaling law: upgrades, mob level, bounties, the cold) · mobs.ts (the mutants, bosses and traits) ·
            waves.ts (the wave director: what each wave is made of, how it arrives, relics) · defences.ts (towers, walls, the hero's lines)
  render/   atlas.ts (asset-pack sprite atlas) · groundTextures.ts (pack textures for the ground)
            ground.ts (heat-shaded terrain + overlay) · scene.ts (depth-sorted sprites, decals, glows, smoke)
            particles.ts (transform-feedback blizzard)
  perf/     telemetry.ts · quality.ts (adaptive controller) · benchmark.ts · verify.ts
  ui/       hud.ts · kit.ts (the pack's UI kit: icons, 9-slice buttons/panels, bars) · icons.ts · style.css · touch.css (the phone layout)
tests/      heatModel / flowField / game / mutants / balance / mechanics tests, and a bot that plays the campaign
tools/      analyze_bench.py (pandas + matplotlib) · pack_assets.py (asset pack → public/assets) · pack_mutants.py (mutant pack → more atlas pages) · sim.ts (the pack's economy, wave by wave)
public/assets/  atlas0–8.png + atlas.json (packed sprites), ui/ (UI kit), tex/ (seamless textures)
```

### Heat model

`∂T/∂t = ∇·(k∇T) + S − λ·e·(T − T_amb)` on a grid of `64·q × 64·q` cells, where `q` is 1, 2 or 4 cells per tile.

- **Per-cell parameters** `[k, S, e]`: conductivity (low for walls), source (furnace, heaters, home stoves), and exposure. Exposure combines insulation inside buildings with wind shelter from walls, buildings, cliffs and trees upwind.
- **Global uniforms:** ambient temperature and `λ`, which a cold front scales by up to 3×.
- **Faces:** conductivity uses the harmonic mean, and boundaries are zero-flux.
- **Explicit scheme (FTCS):** sub-stepped automatically below the stability limit `dt ≤ 0.9 / (4k_max/dx² + λ e_max)`.
- **Implicit scheme (backward Euler):** Jacobi iterations; this was the stretch goal.
- **GPU solver:** renders between float textures (R32F with `EXT_color_buffer_float`, otherwise R16F with `EXT_color_buffer_half_float`). Devices with neither use the CPU solver.
- **Gameplay coupling:** a probe pass samples the field at every survivor (or the building they are in) and every building. It writes 16-bit packed temperatures into a 64×8 RGBA8 target, which is read back either **synchronously** (`readPixels`) or **asynchronously** (a fresh PBO per request, `fenceSync`, polled with `clientWaitSync(…, 0)`).
- **Ground shading:** the terrain is shaded from the same field, so snow visibly thaws around heat sources.

### Mapping to the project objectives

| Objective | Where |
|---|---|
| O2 WebGL 2 engine, no third-party engine | `src/engine/*`, `src/render/*` |
| O3 furnace and fuel economy, buildings, resources, cold fronts, needs | `src/game/*` |
| O4 CPU reference solver, GPU solver, insulation, wind loss, sync/async readback, fallback | `src/sim/*`, `heatCoupling.ts` |
| O5 flow-field pathfinding, GPU blizzard particles, adaptive quality | `flowField.ts`, `particles.ts`, `perf/quality.ts` |
| O6 deterministic benchmark (seeded map, input replay, telemetry) | `perf/benchmark.ts`, `perf/telemetry.ts`, `game/commands.ts` |
| O7 accuracy evaluation | `tests/heatModel.test.ts`, `perf/verify.ts`, `tools/analyze_bench.py` |

## Art

Every sprite, texture and HUD element comes from the Firerush asset pack. `tools/pack_assets.py` turns the pack into what the game loads:

- **Sprites** (buildings, nature, props, fx sheets, items, zones, ground tiles, all 8-direction character and animal sheets, plus the in-world HP bars, map pins and arrow) are trimmed and packed onto four 2048² pages at the pack's 1x size, which is twice the game's iso pixel size, so they stay sharp when zoomed in. They are uploaded as **one texture array**, so the scene is still one draw call. `atlas.json` keeps each frame's anchor (the pack's `origin`) and attach points (`fire_at`, `smoke_at`).
- **The mutants** come from the separate **Firerush mutant pack** (`~/Downloads/firerush-mutant-pack`): 12 mutants, 5 bosses and a sled dog as idle, walk and attack sheets in 8 facings, plus the ground shadow for the raven, the brute's drum, its pool and the cracking ice. `tools/pack_mutants.py` appends them to the atlas on their own pages (`atlas4.png` onwards) without moving anything already there, stored at 0.6 of the pack's 1x size to save texture memory (an eighth number in `atlas.json` is the scale to draw such a frame at); bosses are their animal drawn larger. `pack_assets.py` calls it itself when the mutant pack sits beside the asset pack. Run `pack_hero.py` before `pack_mutants.py`, never after it.
- **The spin pose** is not in the pack: `tools/pack_hero.py` draws the hero with both arms out and both fists on a handle from the pack's own character rig (`source/characters.py`), in sixteen headings, plus the two mittens on their own so the game can draw them over the axe handle. The packer includes it; run on its own (`python3 tools/pack_hero.py`), it adds just those frames to free space on the last page of the atlas already in `public/assets`, without moving anything.
- **Textures** are sampled in world space by the ground shader: snow, trodden snow in footprints, dirt and frosty dirt where the heat field thaws the snow, ember bed near strong heat, gravel on mountains and coal seams, ice and open water on lakes, frozen grass on wind-swept patches, snowy cobbles under buildings. Brick, roof shingles, metal plate, canvas, fur and planks are the material swatches behind building names in the inspector.
- **UI kit**: resource pills, panels (frost for sheets, parchment for the inspector, dark for modals with the title ribbon), 9-slice buttons with pressed states, round nav buttons, bars, slots, price tags, badges and icons.

How the pack maps onto the game:

| In the game | From the pack |
|---|---|
| Furnace | cold when out of coal; the 12-frame lit sheet at power 1–2; the bare furnace with the large flame sheet (scaled up) at power 3–5 |
| Villagers | survivor (you), lumberjack (sawmill, or you while chopping), hunter (cookhouse / meat rack, or you while hunting and fighting), villager (everyone else); idle, walk, carry (goods over the head on the way back from work) and work / thrust sheets in 8 directions |
| Wildlife | deer, hare, wolf, polar bear (idle, walk, attack); the stills topple over when killed |
| Palisades and gates | fence segments autotiled towards neighbouring walls and gates, posts at bends; gates open when someone is close |
| Coal mine, fire barrel | built from props: boulders, log cart, coal piles, signpost and a torch; a barrel with the small flame sheet |
| Construction sites | dashed build plot over a dirt yard with snow edges (the yard tiles), the building as a blueprint, a map pin with a hammer and a progress bar |
| Stockpiles | wood / meat / cash drop zones with wood bundles, a log pile, raw or (with a cookhouse) cooked meat and drumsticks, cash bundles or a cash pile |
| Decoration | camp props round the first campfire, bushes, snow piles, logs and ice crystals in the wild, boulders on mountains, coal lumps on seams, felled trunks left where a tree falls |

## Research tooling

**Settings and Lab** (the pause button, or **L**: both pause the game, and Resume or closing the panel lets it go on): switch the solver (CPU or GPU), readback (sync or async), scheme (explicit or implicit) and quality (Auto or fixed) while the game runs.

- **Verify solvers** runs on the current device:
  - GPU f32 and f16 against the CPU reference on the live map
  - implicit large steps and a half-resolution grid against the explicit full-resolution reference (RQ2)
  - the GPU solver against the analytical Gaussian heat kernel

  Each test reports RMS and max error plus the time taken.
- **Run benchmark** replays a seeded map with a scripted build order and a fixed camera tour, one game tick per frame. It records per-frame telemetry: frame interval, CPU work, heat step time, GPU time (via `EXT_disjoint_timer_query_webgl2` where available), readback blocking time, and readback latency in frames and ms. Results can be downloaded as CSV or JSON.
- **Siege benchmark** measures the campaign's worst case for the frame budget, the same way. Round the furnace stand all the campaign's defences, built and levelled: a closed stone palisade (level 80) with a gate on each side, eight Watchtowers and eight Fire Barrels (one either side of each gate). The run starts at wave 90, the first boss wave at the director's full size: 300 mutants (`BAL.N_MAX`, the performance budget) plus the boss and its escort. Flyers, burrowers, gate-slipping foxes and wall-breakers are all in it, and each wave starts as soon as the last is over. The benchmark draws the whole fight (arrows, kills, collapses, particles) but plays no sound. The run measures load, not who wins, so nothing may end it early. The furnace cannot fall, the hero is armoured past any bite and kept warm and well at his post by the furnace (hundreds of crusted mutants freeze the ground round it), the stores stay full, and the seventh dawn doesn't end the game. Walls, gates, towers and barrels can still be broken. A wave's last few stragglers (15 or fewer) are sent off once all of it has appeared, so they don't hold the next wave back. Every sample also records the mutants on the field and the sprites drawn, and the summary adds both. In the default 1800 frames the field holds about 200 mutants on average and the boss is still being fought. Longer runs (`&frames=3600` or more) bring the next waves. The towers kill fewer than the waves bring, so the count keeps climbing while the defences wear down. It reaches about 350–400 by 3600 frames and about 900 by 12,000. By 24,000 it is over 2,000, and every wall and tower has fallen (measured with the heat solver on seeds 7, 9 and 1234). The default run is the standard measurement; a long run is a soak test. The setup is `stageSiege` in `perf/benchmark.ts`, and `tests/siege.test.ts` pins it.
- **Export input replay** saves the seed and recorded commands of your own game. Open `?bench&replay=local` to benchmark that replay instead of the built-in script.

**URL parameters** (useful for scripted runs on several devices):

| Parameter | Effect |
|---|---|
| `?bench` | start the benchmark; the result is put on `window.__benchResult` |
| `?bench=siege` (or `?bench&scene=siege`) | start the siege benchmark instead (all defences against full-size waves from boss wave 90; `replay=local` is ignored) |
| `&solver=cpu\|gpu` `&readback=sync\|async` `&scheme=explicit\|implicit` | solver configuration |
| `&quality=0..3` | 0 = 64², 1–2 = 128², 3 = 256²; use `-1` for adaptive |
| `&frames=1800` `&tpf=1` `&seed=1234` | run length, ticks per frame, map seed |
| `?nofloat` / `?half` | emulate a device without float render targets (CPU fallback) / with half floats only |
| `?adaptive=0` `?perf` | disable the controller, show the perf overlay |

Analyse exported runs with:

```bash
python tools/analyze_bench.py results/*.json --out plots/
```

## Deployment

`.github/workflows/deploy.yml` runs on every push to `main`: tests, build, then publish `dist/` to GitHub Pages. Enable it under **Settings → Pages → Source: GitHub Actions**. The Vite `base` is relative, so the build works under `/<repo>/`.

## Known limitations

- **Determinism:** the simulation itself is deterministic for a given seed and command list, as tested in `tests/game.test.ts`. With **async** readback, however, temperatures reach survivors a few frames late, and the delay depends on the device. Exact cross-device state equality therefore holds only with the CPU solver or sync readback. Frame-time measurements are unaffected.
- **Half-float precision:** the f16 GPU path visibly loses accuracy over many small explicit sub-steps (increments below the f16 ulp vanish). This is a real finding for RQ2, so it is reported rather than hidden.
- **Adaptive quality signal:** browsers cap `requestAnimationFrame` at the display rate, so the controller judges headroom from CPU work time plus missed frames. GPU-bound slowdowns appear only as missed frames.

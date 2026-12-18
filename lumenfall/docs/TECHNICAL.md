# LUMENFALL — Technical Documentation

How the game is built, how the pieces talk to each other, and how to extend it.

---

## 1. Overview & constraints

- **Stack:** vanilla ES modules + HTML5 Canvas 2D. **No dependencies, no build step.**
- **Virtual resolution:** 640×360 (16:9), scaled to the window with crisp half-step
  integer scaling and a device-pixel-ratio cap of 2.
- **Tile size:** 20 px. Levels are authored in a 20-px tile grid.
- **Original assets by construction:** all visuals are vector-drawn at runtime
  (`render/art.js`, `render/parallax.js`); all audio is synthesised with Web Audio
  (`core/audio.js`). Nothing is loaded from disk at runtime.

All numbers that matter to *feel* live in small data tables next to the system that
owns them (`PLAYER`, `ENEMY_KINDS`, `BOSSES`, `PRESETS`, `BIOMES`, `THEMES`, level
`ops`) rather than being scattered through logic.

---

## 2. Module architecture

```
main.js ── owns canvas, loop, scene manager, boot, and the `game` service object
   │
   ├── core/      engine-agnostic services (no game knowledge)
   │     util.js  math, easing, RNG, colour, timing
   │     input.js keyboard+gamepad, edges, buffering, rebinding
   │     camera.js follow/bounds/zoom/trauma-shake/transitions
   │     particles.js one pooled particle system
   │     audio.js procedural synth + music scheduler
   │     save.js  versioned profile + achievements + settings
   │
   ├── render/    presentation
   │     art.js       vector sprite/fx drawing
   │     parallax.js  biome data + layered backdrops + weather
   │
   ├── world/     data & simulation primitives
   │     levels.js  stage data + ASCII compiler
   │     tilemap.js grid + collision + hazards + crumble + render
   │
   ├── entities/  actors
   │     player.js · enemies.js · bosses.js · projectiles.js
   │
   ├── ui/        shared interface toolkit (ui.js)
   │
   └── scenes/    screens composed from the above
         play.js   the gameplay scene (also the "world" context for entities)
         menu.js   every non-gameplay screen
```

**Separation of concerns:** gameplay logic (entities/world) never draws; presentation
(render/ui) never mutates simulation; data (levels, tables) is declarative. Entities
receive a single `world` context object (provided by `PlayScene`) and call well-defined
hooks on it (`damageEnemy`, `hurtPlayer`, `isInDark`, `particles`, `audio`, `cam`, …)
instead of reaching into one another.

The `game` service object (`main.js`) is the only bridge the scenes need:
`ctx · canvas · input · audio · save · settings · levels · abilityInfo(id) ·
achievementInfo(id) · go(scene, params)`.

---

## 3. The game loop & scene model

`main.js` runs a single `requestAnimationFrame` loop with a clamped step
(`MAX_DT = 1/20`) so tab-switches and long frames cannot tunnel physics:

```
frame(now):
  dt = min((now - last)/1000, MAX_DT)
  try:
    input.beginFrame()        // one snapshot per frame
    current.update(dt)
    wipe.update(dt); save.update(dt) // transition + coalesced autosave
  catch: report a deduplicated runtime diagnostic
  try: render()
  catch: show a safe fallback frame + diagnostic
  finally: requestAnimationFrame(frame) while running
```

`render()` sets a single uniform transform (`setTransform(view.k, …)`) so all drawing
happens in the 640×360 virtual space.

**Runtime recovery:** update and render failures are isolated so a recoverable exception
does not silently stop the animation loop. Repeated identical failures are rate-limited
in the console and surfaced in an on-screen diagnostic panel with a stack trace. A
fallback frame is drawn if the scene renderer fails.

**Scenes** implement `enter(params)`, `update(dt)`, `draw(ctx)` and optionally `exit()`
and `prewarm()`. Scene changes go through `go(name, params)`, which plays a full-screen
wipe, tears down the outgoing scene *while the screen is covered*, then enters the new
scene — guaranteeing no half-updated frame is ever visible.

`PlayScene` doubles as the **world context** for entities; `MenuScene` is a small router
over every menu screen (`main`, `map`, `settings`, `audio`, `controls`, `achievements`,
`credits`, `intro`, `victory`).

---

## 4. Input: the frame contract

`core/input.js` merges keyboard and gamepad into **13 logical actions**
(`LEFT, RIGHT, UP, DOWN, JUMP, ATTACK, DASH, SPECIAL, INTERACT, PAUSE, CONFIRM, CANCEL,
MAP`) and never hard-codes a physical key outside `DEFAULT_BINDINGS`.

- **One snapshot per frame.** `beginFrame()` swaps `cur`/`prev` and recomputes `cur`
  from raw device state. Edge queries (`justPressed` / `justReleased`) are valid until
  the next `beginFrame()`.
- **Buffering.** Presses are timestamped (`BUFFER_MS = 150`); `consume(action)` returns
  `true` exactly once for a recent press, so the same jump can never fire twice.
- **Discrete navigation.** `nav()` returns `{x,y}` steps with a short
  delay-then-repeat curve for analogue sticks, so menus feel native on a controller.
- **Rebinding.** `beginCapture(action, cb)` suspends the page key handler and captures
  the next key; bindings serialise with `serialise()` / apply with `applyBindings()`.

In the headless tests, input is driven by mutating its `keysDown` set, which exercises
the exact same `beginFrame()` path the browser uses.

---

## 5. Save system (schema v3)

`core/save.js` persists one profile to `localStorage` under `lumenfall.profile`.

```
{ version, createdAt,
  settings: { master, music, sfx, ambient, shake, flashes, damageNumbers,
              fullscreen, scanlines, bloomQuality, showFps, assistMode, bindings },
  progress: { clearedStages[], unlockedStages, abilities[], motes, bestTime{},
              bestScore{}, deaths, playTimeMs, secretsFound{}, checkpoint, lastStageIndex },
  achievements: { id: msEarned },
  stats: { dashKills, boltKills, enemiesSlain, damageTaken, totalJumps, bossKills{} },
  seen: { intro, credits, tutorial{} } }
```

Design guarantees:
- **Versioned + defensive.** `mergeDefaults(base, patch)` keeps the base shape as the
  contract, applies the saved patch, and **preserves unknown keys** for forward
  compatibility. A corrupted or partial profile can never brick the game (the tests
  assert this with a deliberately malformed blob).
- **Integrity pass on load.** The ability list is sanitised to known ids and always
  includes `bolt`.
- **Coalesced writes.** `queueSave()` marks dirty; `update(dt)` flushes at most a couple
  of times per second. `save(immediate=true)` writes synchronously for milestones.
- **Testability.** `new SaveManager({ storage: 'memory' })` swaps the storage backend,
  so the whole profile/progression logic is unit-tested without a DOM.

---

## 6. Level data format

A level is a declarative record. `ops` is an ordered list of drawing commands; later ops
overwrite earlier ones. `buildLevel` renders them into an ASCII grid plus a structured
object layer.

```js
{
  id, index, name, subtitle, biome, width, height, floorTop,
  parMs, targetMotes, ability, bossId?, secrets, hint,
  ops: [ /* see table */ ],
  objects: { platforms[], saws[], updrafts[], windZones[], darkZones[], gates[] },
}
```

### Op vocabulary (`applyOp`)

| op | fields | effect |
|----|--------|--------|
| `floor` | `x,w,top,ch` | fill ground from `top` down to the floor row |
| `ceil` | `x,w,y,depth,ch` | ceiling slab |
| `box` | `x,y,w,h,ch` | solid rectangle |
| `plat` | `x,y,w` | one-way `=` platform |
| `crumble` | `x,y,w,h` | crumbling `:` blocks |
| `spikes` | `x,y,w,dir` | floor `^` / ceiling `v` spikes |
| `water` | `x,y,w,h` | water `~` |
| `clear` / `clearCol` | region | carve empty space |
| `spawn` | `x,y,ch` | player/enemy/prop spawn glyph |
| `motes` | `x,y,w,step,count,arc` | row or sine-arc of Motes |
| `bloom`,`checkpoint`,`cache`,`orb`,`portal`,`boss`,`heal`,`updraft` | `x,y` | place a single entity glyph |
| `line` | `x1,y1,x2,y2,ch` | Bresenham terrain |
| `stair` | `x,y,steps,dir,ch` | staircase |
| `enemy` | `x,y,ch` | place an enemy |
| `darkzones` | `x,y,w,h` | metadata region (no grid draw) |

Convenience shorthands (`F`, `BOX`, `PLAT`, `CLEAR`, `SPK`, `E`) keep op lists readable.
The compiler throws on an unknown op, so typos fail loudly in tests rather than silently
producing a hole in the world.

### Grid glyphs (`world/tilemap.js`)

`SPAWN_LETTERS = @ * o C P c A B ! R`
`@ `player · `*` glowbloom · `o` mote · `C` checkpoint · `P` portal · `c` cache ·
`A` ability orb · `B` boss trigger · `!` heal · `R` updraft.
`ENEMY_LETTERS = { 1: cinderling, 2: hound, 3: moth, 4: stalker, 5: eel, 6: wraith }`.

`TileMap` exposes `isSolid / isPlatform / isHazard / isWater / isCrumble`,
`charAt / info`, `solidAtPx`, `surfaceY`, and a swept `moveAndCollide(ent, dx, dy)`
that resolves X then Y (the standard, most predictable order for platformers). Crumbling
blocks are armed by contact (`touchCrumble`) and break after a delay during `update`.
Spawn/glyph characters are stripped from the collision grid the moment the map is built.

---

## 7. Game feel systems (where to find them)

| System | Location |
|--------|----------|
| Input buffering / coyote time | `input.js` (`consume`), `player.js` (jump logic) |
| Variable jump height | `player.js` (jump-cut when the button releases early) |
| Hit-stop | `PlayScene.hitStop` (slows the gameplay clock, not raw dt) |
| Screen shake / kicks / flashes | `camera.js` (trauma² sampling at two frequencies) |
| Camera follow + dead-zone look-ahead | `camera.js` (`follow`, `_clamp`, zoom) |
| Squash & stretch / anticipation | `player.js` animation state machine + `art.js` |
| Particles | `particles.js` (pooled, preset-authored, zero per-frame allocation) |

---

## 8. Audio architecture

`core/audio.js` builds a graph `source → {sfx|music|amb} bus → masterGain → compressor
→ destination`. Music is a **16th-note look-ahead scheduler**: themes are data (root,
scale, chord progression, tempo, swing, layer mix, filter), and layers are gated by an
`intensity` value (0 = calm → 1 = combat) that gameplay drives, giving adaptive music
from a single data table. Everything degrades gracefully: if the context is missing or
unavailable, all calls no-op; the context auto-suspends when the tab is hidden and
resumes on interaction.

---

## 9. Testing & QA

`tests/run-tests.mjs` runs the **real** game code headlessly in Node by stubbing the
canvas 2D context with a `Proxy` (any un-stubbed drawing call is a no-op), so no browser
or test framework is needed.

```bash
npm test        # node tests/run-tests.mjs — exits non-zero on any failure
```

The suite (311 assertions) covers, and currently passes, every one of these areas:

- **util** — clamp/lerp/approach/damp/wrap, `formatTime`/`padNum`, easing endpoints,
  seeded RNG determinism + range.
- **save** — defaults, ability unlocking, stage gating, `mergeDefaults` contracts,
  achievement grants (first_light/flawless/swift/seeker), best-time recording,
  checkpoints/Continue, and **corrupted-profile recovery**.
- **input** — rebinding semantics, edge detection, one-shot buffering, `nav()` steps,
  serialise/apply round-trip, human-readable key labels.
- **levels** — every stage parses, dimensions match, player spawn exists, ≥1 checkpoint,
  enemies carry patrol data, boss stages have triggers and other stages have portals.
- **tilemap** — solid/empty/hazard semantics, spawn-letter stripping, crumble arm →
  break → reset.
- **camera** — snap centering, follow + bounds clamping, trauma clamp and decay,
  world↔screen mapping.
- **particles** — emit → live → expiry → clear lifecycle and safe drawing.
- **ui/NavList** — move, disabled-row skipping, wrap, confirm/cancel, focus reset.
- **entities** — boss table/mapping, boss spawn with hp+name, projectile spawn/update/
  clear.
- **render** — every biome constructs a backdrop and updates without throwing.
- **PlayScene** — intro→play, movement, jump, attack, pause/resume, death/respawn,
  victory→next stage, **all five stages simulated 240 frames each**, and every boss
  encounter triggered.
- **MenuScene** — every screen renders; map focus changes the biome; New Game runs the
  cinematic and launches stage 0; audio sliders persist.
- **polish** — knockback direction, story-damage softening, wall slide/jump,
  umbra bolt economy, difficulty HP scaling, Arabic i18n + RTL labels,
  damage numbers respecting their setting.
- **main** — the real entry point boots under a DOM stub: the whole module graph wires
  up, `window.LUMENFALL` is published, both scenes construct, and `boot()` completes
  without a fatal error.

Performance targets verified by construction/observation: fixed virtual resolution
(constant fill cost), pooled particles and projectiles (no steady-state GC), repeating
procedural parallax strips (constant draw cost regardless of level length), and a capped
per-frame step.

---

## 10. Extending the game

### Add a stage
1. Append a definition to `LEVELS` in `src/world/levels.js` (copy an existing one).
2. Author its `ops` using the vocabulary above; set `biome`, `parMs`, `ability`,
   `secrets`, `hint`, and optionally `bossId`.
3. That's it — the map screen, progression gating and `STAGE_COUNT` derive from
   `LEVELS`. Run `npm test`: the level-parsing and 240-frame simulation tests will pick
   it up automatically.

### Add an enemy
Add an entry to `ENEMY_KINDS` in `src/entities/enemies.js` (behaviour flags:
`aerial`, `water`, `hop`, `ranged`, speeds, ranges) and a glyph in `ENEMY_LETTERS`
(`tilemap.js`). Reuse the shared AI skeleton; override in `Enemy._behave` only if needed.

### Add a boss
Add an entry to `BOSSES` (`bosses.js`) and map a biome to it in `BOSS_FOR_STAGE`. Phase
logic lives in the boss update; the HUD bar, intro sequence and results accounting are
already wired.

### Add an achievement
Append to `ACHIEVEMENTS` (`save.js`) and grant it from `SaveManager.completeStage` /
`recordCombat` (or a new predicate). The achievements screen and the hidden meta
achievement (`ascendant`) consume the list automatically.

---

## 11. Documented design decisions

- **No dependencies / no build step.** Prioritises portability and auditability over
  tooling convenience; the whole game is readable source that runs from a static server.
- **Fully procedural art & audio.** Eliminates asset licensing risk and keeps the repo
  tiny; the trade-off is CPU cost, mitigated by pre-generating parallax strips and
  pooling runtime objects.
- **ASCII grid compiled from op lists.** Combines the editability of text maps with the
  expressiveness of parameterised builders; unknown ops throw so authoring mistakes fail
  fast.
- **Single virtual resolution.** Guarantees identical gameplay tuning across displays;
  integer-friendly scaling keeps pixels crisp.
- **`PlayScene` as the world context.** Keeps a single owned simulation state and avoids
  a global singleton; entities depend on an explicit, mockable interface — which is also
  what makes the headless tests possible.
- **Versioned, defensive saves.** Treats on-disk data as untrusted input; a schema bump
  never wipes a player's settings or progress.


---

## Expansion integration (53 stages · 432 species · 65 abilities · 15 bosses)

How the expansion systems connect in real gameplay (all owned by
`scenes/play.js`, the single world context):

- **Species spawning** — region stages (`def.regionId`, indices 5..52) replace
  every authored spawn point 1:1 with a bestiary species of that region
  (`spawnSpeciesForRegion`, class matched to the authored kind; elites on
  slot 4, a miniboss guard on slot 3). Authored stages keep their cast with
  every third non-armoured/non-water foe swapped for a biome species.
  Rendering goes through `drawBestiaryEnemy`; aggro/first-hit calls
  `recordSeen`, kills call `recordKill`, both persisted in the unified
  `progress.bestiaryProgress {seen,kills}` shape the menu reads. Kill rewards
  (motes/xp) scale by dynamic difficulty, `moteMul`/`xpMul` and equipment.
- **Abilities** — `save.progress.abilityLevels` is passed to `Player`;
  `player.pendingEffects` is consumed every frame (clone strikes, chain
  lightning arcs beyond the player's first target, telegraphed meteors,
  status application, reflect damage, parry/shield/revive/ultimate/blink/
  grapple visuals, slow-time). Area abilities already damage in `player.js`,
  so their events are visual-only here — no double damage. `pendingAttack`
  fields (crit/scale/explosiveRadius/pierce/split/homingRate/element/status)
  are honoured by `entities/projectiles.js`; explosions call back into
  `world.onProjectileExplode`. `player.onEnemyHit/onEnemyKilled` fire exactly
  once per hit (scene fires them for projectile/clone/meteor/chain/reflect
  sources; the player fires them for dash/nova/area sources).
  `player.timeScale` scales enemies, boss and projectiles. `abilityStats`
  drives mote magnet, darkness light radius, secret-sense beacons/minimap
  cache markers, aggro range, fast-travel attune radius and reward multipliers.
- **Status effects** — scene-owned (`_applyStatus/_tickStatus`): burn/poison
  tick damage, freeze/shock slow enemy and boss update dt. Elemental weakness
  match adds +1 damage (species weakness-source doubling stays in enemies.js).
- **Dynamic difficulty** — `computeDynamicDifficulty` snapshot per stage build
  scales enemy HP (spawn `hpScale`), speed (cloned `K`), heavy-hit contact
  damage, boss HP/damage and all rewards, clamped to `DIFFICULTY_LIMITS`.
  Difficulties: 0 story, 1 normal, 2 hard, 3 nightmare (menu + pause).
  `awardProgressSkillPoints()` runs on load (`main.js`) and stage build;
  it is delta-based, so points are granted exactly once.
- **Region bosses** — `REGION_BOSSES` in `entities/bosses.js`: 12 guardians,
  6 patterns (charger/spinner/leaper/caster/summoner/sniper), 3 HP phases,
  legendary-species bodies drawn enlarged. They guard the exit portal of each
  region's fourth stage (indices 8,12,…,52); the portal stays sealed until
  the guardian falls. First kill grants the region ability + relic + skill
  point; every kill grants scaled motes/xp. Summoners spawn real bestiary
  minions through `world.spawnRegionMinion`.
- **Unlock paths** — stage abilities on first clear, boss abilities from the
  three original bosses, secret abilities at cache milestones (1/3/6/9/12/15),
  skill abilities from the 3×10 skill tree. Menu skill purchases go through
  `save.buySkillNode` (canonical `progress.skills {points,spent,unlocked}`);
  legacy `skillState`/array/`equipped`/`grantedAbilities` shapes are migrated
  in `sanitizeProfile`. Equipment (`progress.equipment {weapon,armor,trinket}`)
  has real effects in play (void-cloak ward, bolt/nova charm accumulation,
  lantern light, sigil motes, crown-shard boss damage).
- **World systems** — biome weather (rain/snow/petals/ashfall/sparks) resolves
  in `render/parallax.js` from region biome data; fast travel attunes on stage
  entry/checkpoint lighting and launches from the world map or pause menu;
  quests (`main/bestiary/region-bosses/kills/secrets`) and region lore are
  written by play and read by the menu; first-clear region rewards
  (`completionReward`) grant motes or relic shards.
- **No music, ever** — `MUSIC_ENABLED = false` in `core/audio.js`; only SFX
  and ambience play.

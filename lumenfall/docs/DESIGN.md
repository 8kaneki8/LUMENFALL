# LUMENFALL — Design Document

This document records the creative direction and design intent behind *LUMENFALL —
Echoes of Aurelia*, organised by production phase. It is written to be readable by
designers and engineers alike and to justify the decisions present in the code.

---

## Phase 1 — Creative Direction

### Concept & identity
A **light-management action platformer**. Literally every mechanic orbits a single
idea: *light is a resource, a weapon and a lifeline at the same time.* The player's
Ember meter powers ranged attacks, illuminates the dark, and drains in shadow. Spending
light to fight makes the world darker and more dangerous — the game's central tension.

### Unique hook
**Fight with the same resource that keeps you alive.** In most action platformers ammo
is separate from survival. In LUMENFALL they are one meter. Skilled play means winning
fights *while* topping the meter back up from Motes and Glowblooms. Falling to near-zero
Ember flips the player into **umbra** (+offence, −defence), turning a mistake into a
high-risk, high-reward state rather than a death sentence.

### Target audience
Players who love tight movement platformers (*Celeste*, *Hollow Knight*, *Ori*) and
respond to atmosphere and audio. Rated for all ages; difficulty is expressive and
softened, not gated, by **Assist Mode**.

### Core gameplay loop
1. **Traverse** a hand-authored stage (run, jump, wall-hop, dash, glide).
2. **Manage Ember** — find Motes and Glowblooms, avoid draining shadow.
3. **Engage** enemies and hazards with bolts, dash-pierces and the Nova.
4. **Discover** hidden caches and secrets off the critical path.
5. **Reach** the exit portal or defeat the stage boss.
6. **Report** — time vs. par, motes, secrets, damage; earn achievements; unlock a new
   ability and the next stage.

### Progression
Abilities are gated by stage completion, each opening a new verb and re-reading earlier
spaces:
`Ember Bolt (start) → Void Dash → Sylph Wings (double jump) → Lumen Nova → Ember Glide.`
Stages unlock in order; a per-stage checkpoint powers **Continue**.

### Difficulty curve
The five stages escalate in length, hazard density and enemy tier. New mechanics are
introduced in isolation, then combined:
Ashen (movement + combat) → Glowwood (boss, verticality) → Cistern (armoured foes,
water) → Tower (glide, moving platforms, boss) → Spire (a synthesis finale, boss).

### Player motivation & replayability
- **Mastery:** par times and no-damage runs.
- **Completionism:** 3 hidden caches per stage, 10 achievements.
- **Expression:** a fast, fluid controller with dash-cancels and glide routing.

---

## Phase 2 — Professional Art Direction

### Visual language
A **silhouette-first** look: strong value separation so gameplay reads instantly, with
warm ember accents against cool shadowed biomes. Every biome has a signature sky
gradient, fog colour, tint and ambient-particle identity, so a screenshot alone
identifies where you are.

### Environment design (multi-layered parallax)
Each biome defines an ordered stack of parallax layers (`parallax.js`), each with its own
depth factor, procedural generator (`mountains`, `ruins`, `pillars`, `rubble`, `trees`,
`canopy`, `arches`, `coral`, `caustics`, `clouds`, `bells`, `stars`, …), fill colour and
optional glow. Layers are generated once from a seeded RNG into a repeating strip, so
draw cost is constant regardless of level length. On top sit:

- **Atmospheric lighting** — per-biome sun disc, horizon glow and a full-screen colour
  grade/tint.
- **Dynamic weather** — rain and lightning in the Cistern, drifting sparks in the Tower.
- **Ambient particles** — ash, petals, bubbles, sparks, motes.
- **Vignette** — tuned per biome to frame focus.

### Character design
**Cindra, the Sparkbearer** is built from clean, consistent proportions and drawn
entirely from vector paths (`art.js`). She carries a lantern-ember whose glow intensity
tracks the Ember meter and shifts hue in **umbra**. Sprite alignment and hitboxes are
authored together (body box + attack/dash overlays) so art never lies about collision.

Enemies and bosses are likewise original silhouettes with readable tells (glowing eyes,
charge telegraphs, phase changes).

### Animation system
The player runs a small **animation state machine** (idle, walk, run, jump, double-jump,
fall, land, attack, dash, nova, glide, hurt, death, victory) with:
- **Blending** between locomotion states (walk↔run is speed-driven, not binary).
- **Anticipation & follow-through** — crouch before jump, settle after landing.
- **Squash & stretch** on jump/land and on hits.
- **Transition smoothing** so states never pop.

Procedural limb/ember motion (no baked frames) means animations stay smooth at any
framerate and add no asset weight.

---

## Phase 3 — Gameplay Engineering

### Player controller
An advanced platformer controller: high-acceleration ground movement, air control,
variable jump height (cut the jump when the button is released), wall-slide/wall-hop,
and ability verbs layered on top. Values are tuned in one data table (`PLAYER` in
`player.js`) so the feel can be iterated safely.

### Combat
- **Ember Bolt** — cheap ranged projectile, scales up in umbra.
- **Void Dash** — mobility + armour-piercing damage; the answer to armoured foes.
- **Lumen Nova** — radial burst gated on a fuller meter.
- Standardised damage entry points (`damageEnemy`, `damageBoss`, `hurtPlayer`) keep
  feedback, knockback and scoring consistent.

### Game feel (priority systems)
- **Input buffering** — jump/attack presses stay valid for a short window.
- **Coyote time** — jump is forgiven briefly after leaving a ledge.
- **Hit-stop** — micro-freeze on impacts.
- **Hit feedback** — flash, knockback, damage flashes, particles.
- **Camera** — critically-damped follow, dead-zone look-ahead, trauma-based screen
  shake, kicks, flashes, and cinematic zoom transitions.

### Supporting systems
Interactive objects, environmental hazards (spikes, water, crumbling blocks, dark
zones), collectibles (Motes, Glowblooms), hidden caches, health and Ember meters,
checkpoints, **save/load**, and an **achievement** system.

---

## Phase 4 — Level Design

Each of the five stages has a clear objective, a distinct environmental identity and an
intentional difficulty ramp:

| Stage | Identity | Teaches / tests | Secret design |
|-------|----------|-----------------|---------------|
| Ashen Rampart | Burnt ramparts, drifting ash | Movement, jumping, first combat | Caches reward back-tracking behind rubble |
| Glowwood | Bioluminescent forest | Verticality, first boss (Hollow Warden) | Caches tucked in canopy detours |
| Sunken Cistern | Drowned halls, rising water | Armoured foes (Void Dash pierce), routing | Caches in flooded side-chambers |
| Bell Tower | Swinging ropes, moving platforms | Ember Glide, momentum, boss (Bellwright) | Caches off the critical climb |
| Crown Spire | The throne of the unlit crown | Every ability, finale (Aurel) | Caches that demand full mastery |

Levels are **data-driven**: an ordered list of build "ops" compiles to an ASCII tile
grid (`levels.js`). Designers edit text, not tiles. New mechanics are taught by
placement and one-line contextual hints, never by modal tutorials. Reward placement and
exploration affordances are hand-authored in the op lists.

---

## Phase 5 — Enemy & AI System

Six archetypes, each a distinct behaviour tier, all sharing one AI skeleton
(patrol → detect → pursue → attack → defend → react → die):

| Enemy | Tier | Behaviour |
|-------|------|-----------|
| Cinderling | 1 | Ground patrol, contact damage |
| Hound | 2 | Fast pursuer, hops obstacles |
| Moth | 3 | Erratic aerial patroller |
| Stalker | 4 | Armoured ground hunter — *only* pierceable by the Dash |
| Eel | 5 | Water-bound aerial lurker |
| Wraith | 6 | Aerial **ranged** attacker (casts orbs) |

Enemies have detection and de-aggro ranges, patrol bounds, damage reactions (hurt
flash, knockback) and tier-based difficulty — and they behave consistently so they can
be read and learned.

### Bosses
Three **multi-phase** bosses with unique mechanics and readable patterns:
- **Hollow Warden** — *Keeper of the Buried Sun* (Glowwood).
- **The Bellwright** — *Voice of the Silent Choir* (Bell Tower).
- **Aurel, the Unlit Crown** — *Thief of the First Light* (finale).

Each boss announces itself with a dedicated boss-intro sequence, telegraphs attacks,
changes pattern at health thresholds, and has a HUD bar with phase feedback. Health,
contact damage and phase data are authorable in one place (`bosses.js`).

---

## Phase 6 — Cinematic Presentation

- **Cinematic intro** — a three-card cold open plus a title reveal, skippable at any
  time with any input, auto-advancing into stage 1.
- **Scene transitions** — a full-screen wipe covers every scene change, and the outgoing
  scene is torn down while the screen is hidden, so no half-updated frame is ever shown.
- **Animated menus** — rows ease their highlight; values slide when changed; panels
  breathe on entry. Nothing pops.
- **Victory / game-over** — dedicated presentation states with results accounting.
- **Camera transitions** — cinematic zoom, fade-to / fade-from, flash frames.
- **Environmental storytelling** — biome skies, ruins and lore woven through the intro
  and credits rather than exposition dumps.

---

## Phase 7 — Premium UI / UX

An original interface built from a single toolkit (`ui.js`) so typography, spacing and
motion are consistent everywhere. Required screens, all implemented:

Main Menu · New Game · Continue · Level Select (with stage detail cards) · Settings ·
Audio · Controls (rebinding) · Achievements · Credits · Pause · Game Over · Victory.

Principles:
- A consistent type scale and letter-spacing system; one colour vocabulary.
- Clear visual hierarchy (title → selection → hint bar).
- Animated, non-generic buttons (highlight easing, focus motion).
- Responsive, integer-friendly layout in a fixed 640×360 virtual space.
- Full **keyboard and gamepad navigation** with confirm/cancel semantics.
- Accessibility: Assist Mode, screen-shake and flash toggles, remappable keys.

---

## Phase 8 — Audio Design

All audio is **synthesised live** (no files), which makes it original by construction and
keeps the build tiny:

- **Adaptive music** — themes are data (scale, chord progression, tempo, layer mix) and
  are sequenced on a 16th-note look-ahead scheduler. An `intensity` value driven by
  gameplay crossfades layers: calm exploration → combat.
- **Ambience beds** per biome (wind, forest, water, bells…).
- **SFX** for movement (jump, double-jump, land, dash), combat (bolt, hit, defeat,
  nova), interactions, and a full UI set (move, click, back, error).
- **Stingers** for victory, defeat and boss intros.

Independent volume controls for **Music, SFX, Ambience and Master** live in Audio
settings, with a test tone. Audio gracefully no-ops and auto-suspends when the tab is
hidden or the context is unavailable.

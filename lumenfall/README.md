# LUMENFALL — Echoes of Aurelia

A cinematic 2D **light-management action platformer**. The sky was a lantern; someone
put it out. You are **Cindra, the Sparkbearer** — carry the last Ember through the
ruined kingdom of Aurelia, spend your own light as a weapon, and mend the sky.

Everything in this build is **original and self-contained**: all artwork is vector-drawn
at runtime (no bitmap atlases), ambience and sound effects are synthesised live with the
Web Audio API (no audio files), and there are **zero runtime dependencies**. The
procedural music scheduler remains in the code but is intentionally disabled in this
build; ambience and sound effects remain active.

---

## Quick start

The game is a static ES-module site. It must be served over HTTP (browsers block ES
module imports from `file://`).

```bash
# from the project root (the folder containing index.html)
npm run serve        # python -m http.server 8177 --directory .
```

Then open **http://localhost:8177/** in a Chromium, Firefox or Safari browser.
Click **Ignite** (or press Enter/Space) to enter. Sound is recommended.

### No Python? Any static server works

```bash
npx serve .                    # Node
php -S localhost:8177          # PHP
python -m http.server 8177     # Python 3
```

### Requirements

- A modern browser with **ES modules**, **Canvas 2D** and **Web Audio** (any current
  Chrome / Edge / Firefox / Safari).
- No build step, no bundler, no installation.

---

## Controls (defaults — fully remappable in Settings ▸ Controls)

| Action            | Keyboard                          | Gamepad        |
|-------------------|-----------------------------------|----------------|
| Move              | `A` / `D` or `←` / `→`            | Left stick     |
| Look up / down    | `W` / `S` or `↑` / `↓`            | Left stick     |
| Jump / Double jump| `Space` / `Z`                     | A              |
| Ember Bolt        | `J` / `X`                         | X / Y          |
| Void Dash         | `K` / `C` / `Left Shift`          | B / RB         |
| Lumen Nova        | `L` / `V`                         | Y              |
| Interact          | `E` / `F`                         | LB             |
| Pause             | `Esc` / `P`                       | Start          |
| Confirm / Cancel  | `Enter`/`Space` · `Esc`/`Backspace`| A · B         |
| Map               | `M` / `Tab`                       | Select         |

Menus are fully keyboard- and gamepad-navigable (↑/↓ to move, ←/→ to adjust sliders
and toggles, Enter to confirm, Esc to go back).

---

## Playing the game

- **Carry the Ember.** Your Ember meter is both your ammunition and a light source.
  Standing in darkness drains it; Ember Motes and Glowblooms refill it. At almost no
  Ember you enter **umbra** — dimmer, but your bolts bite harder.
- **Five stages**, each with a distinct biome, a new ability reward, three hidden
  caches, and a par time:

  | # | Stage          | Biome    | Reward        | Encounter        |
  |---|----------------|----------|---------------|------------------|
  | 1 | Ashen Rampart  | ashen    | Void Dash     | —                |
  | 2 | Glowwood       | glow     | Sylph Wings   | Hollow Warden    |
  | 3 | Sunken Cistern | cistern  | Lumen Nova    | —                |
  | 4 | Bell Tower     | tower    | Ember Glide   | The Bellwright   |
  | 5 | Crown Spire    | spire    | —             | Aurel, the Unlit Crown |

- **Checkpoints, secrets and score.** Motes, secrets, damage taken and time feed an
  achievement system (10 achievements, including a hidden meta achievement).
- **Assist Mode** (Settings) grants extra invulnerability frames and slows Ember drain.

Progress, settings, achievements and best times are **saved automatically** to
`localStorage` under the `lumenfall.profile` key.

---

## Project layout

```
lumenfall/
├─ index.html              # shell: boot screen, canvas, fatal-error surface
├─ package.json            # type:module · "serve" and "test" scripts
├─ src/
│  ├─ main.js              # application shell: loop, scene manager, boot
│  ├─ core/                # engine-agnostic services
│  │  ├─ util.js           # math, easing, RNG, colour, timing helpers
│  │  ├─ input.js          # keyboard + gamepad, buffering, rebinding
│  │  ├─ camera.js         # follow, bounds, trauma shake, zoom, transitions
│  │  ├─ particles.js      # one pooled particle system (all presets authored here)
│  │  ├─ audio.js          # procedural synth + 16th-note music scheduler
│  │  └─ save.js           # versioned profile, achievements, settings
│  ├─ render/
│  │  ├─ art.js            # every sprite/character drawn as vector paths
│  │  └─ parallax.js       # biome data, multi-layer parallax, weather, lighting
│  ├─ world/
│  │  ├─ levels.js         # 5 data-driven levels + the ASCII level compiler
│  │  └─ tilemap.js        # grid, collision, hazards, crumble, rendering
│  ├─ entities/
│  │  ├─ player.js         # advanced controller: animation FSM, abilities, feel
│  │  ├─ enemies.js        # 6 enemy archetypes + AI (patrol/detect/pursue/attack)
│  │  ├─ bosses.js         # 3 multi-phase bosses
│  │  └─ projectiles.js    # pooled projectiles + collision
│  ├─ ui/
│  │  └─ ui.js             # shared UI toolkit (type, panels, NavList, Wipe)
│  └─ scenes/
│     ├─ play.js           # the gameplay scene (world context + HUD + overlays)
│     └─ menu.js           # every non-gameplay screen
├─ tests/
│  └─ run-tests.mjs        # headless QA suite (no browser required)
└─ docs/
   ├─ DESIGN.md            # creative direction, art, gameplay, levels, audio
   └─ TECHNICAL.md         # architecture, systems, data formats, testing
```

---

## Testing

The project ships a headless test harness that runs the **real** gameplay, scene and
entity code in plain Node by stubbing the canvas 2D context — no browser or test
framework required.

```bash
npm test        # node tests/run-tests.mjs
```

The suite covers: math/easing/RNG, the save schema (including corrupted-profile
recovery), input edges/buffering/rebinding/navigation, level parsing for all five
stages, tile collision and crumbling, camera follow/bounds/shake, the particle pool,
`NavList` navigation, bosses and projectiles, biome backdrops, a full headless
`PlayScene` simulation (intro → play → jump/attack → pause → death/respawn → victory →
all five stages × 240 frames → boss triggers), every `MenuScene` screen, and a
DOM-stubbed boot of the real `main.js` entry point.

---

## Documentation

- **[docs/DESIGN.md](docs/DESIGN.md)** — creative direction, art direction, gameplay
  design, level design, enemies, presentation and audio.
- **[docs/TECHNICAL.md](docs/TECHNICAL.md)** — architecture, the game loop, input
  frame contract, save schema, level data format and how to extend the game.

---

## Credits

Design, code, art and audio for *LUMENFALL — Echoes of Aurelia* are original and were
produced for this project. No third-party assets are bundled.

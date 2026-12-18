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
| Wall slide / jump | Hold toward a wall, then `Space`  | Stick + A      |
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

The interface is **Arabic-first with full RTL menus** (Settings ▸ Language switches
between العربية and English; the choice is saved). Touch controls include Nova,
pause and map buttons, and menu navigation works by touch in every overlay.

Progress, settings, achievements and best times are **saved automatically** to
`localStorage` under the `lumenfall.profile` key.

### التوسعة الكبرى (Expansion — integrated into gameplay)

- **53 مرحلة**: 5 مراحل أصلية + 48 مرحلة في 12 منطقة (الغابة المنسية، وادي الرماد،
  المناجم الجوفاء، الأرض القرمزية، المملكة الغارقة، الكاتدرائية المتجمدة، المكتبة
  الملعونة، عالم الظل، القلعة القديمة، الأعماق السحيقة، الحدائق الضائعة،
  الإمبراطورية المكسورة)، لكل منطقة 4 مراحل وطقسها الخاص (مطر/ثلج/بتلات/شرر/رماد).
- **432 نوع وحش** في الموسوعة: مراحل المناطق مأهولة بأنواع منطقتها فعلًا (رسم إجرائي،
  سلوكيات ودفاعات وهجمات مختلفة، نقطة ضعف عنصرية). الرؤية عند التنبّه والقتل يُسجَّلان
  في الموسوعة، والمكافآت (جمرات/خبرة) تُمنح فورًا وتتدرج مع الصعوبة.
- **65 قدرة** تُفتح من المراحل والزعماء والأسرار وشجرة المهارات، وكلها منفذة في اللعب:
  برق متسلسل، مستنسخ، مطر شهب، إبطاء زمن، صدّ، درع، بعث، انتقال وميضي، خطاف،
  طلقات خارقة/منقسمة/موجهة/مسمومة/مشحونة متفجرة، حالات حرق/تجميد/سم/صعق، مغناطيس
  جمرات، حسّ أسرار، نور أوسع… تركيبات المفاتيح موصوفة في وصف كل قدرة بالقائمة
  (مثال: الأعلى+الخاص للعناصر، الأسفل+الخاص لإبطاء الزمن، التفاعل+الخاص للنهائيات).
- **شجرة مهارات**: 3 مسارات (المحارب/الظل/الناجي) × 10 عقد = 30 عقدة. نقاط المهارة
  تأتي من إكمال المراحل والزعماء والأسرار والمستوى؛ الشراء من القائمة يفعّل القدرة
  فورًا في اللعب، وإعادة التعيين تسترد النقاط وتسحب قدرات العقد.
- **15 زعيمًا**: 3 أصليون + 12 حارس منطقة يحرسون بوابة المرحلة الرابعة من كل منطقة،
  بستة أنماط قتال (مندفع/دوّار/وثّاب/ساحر/مستدعٍ/قنّاص) وثلاث مراحل قتال لكل زعيم.
  أول هزيمة تمنح قدرة + أثر منطقة + نقطة مهارة.
- **صعوبة ديناميكية** بأربع درجات (قصة/عادية/صعبة/كابوس) تُعدّل صحة الأعداء وضررهم
  وسرعتهم وصحة الزعماء والمكافآت ضمن حدود ثابتة، مع رحمة محدودة عند تكرار الموت.
- **أنظمة حية**: خريطة عالم، سفر سريع بين نقاط مكتشفة (من الخريطة أو قائمة الإيقاف)،
  حقيبة/معدات بتأثير فعلي (درع ظل، تميمة طلقة، فانوس نور… تختارها من القائمة)،
  مهام ولور يتقدمان مع القتل والاكتشاف وإكمال المناطق، مخبآت سرية تفتح قدرات سرية،
  مستوى وخبرة، وحفظ v4 قابل للتصدير/الاستيراد.
- **لا موسيقى أبدًا**: مؤثرات صوتية وأجواء فقط (`MUSIC_ENABLED = false`).

---

## Project layout

```
lumenfall/
├─ index.html              # shell: boot screen, canvas, fatal-error surface
├─ package.json            # type:module · "serve" and "test" scripts
├─ src/
│  ├─ main.js              # application shell: loop, scene manager, boot
│  ├─ core/                # engine-agnostic services
│  │  ├─ abilities.js      # 65 abilities, 3×10 skill trees, dynamic difficulty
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
│  │  ├─ levels.js         # 53 stages (5 authored + 48 region) + ASCII compiler
│  │  ├─ regions.js        # 12 regions × 4 generated stages, biomes, palettes
│  │  └─ tilemap.js        # grid, collision, hazards, crumble, rendering
│  ├─ entities/
│  │  ├─ player.js         # advanced controller: animation FSM, abilities, feel
│  │  ├─ enemies.js        # 6 authored archetypes + 432 bestiary species AI/render
│  │  ├─ bestiary-data.js  # deterministic 432-species generator + progress helpers
│  │  ├─ bosses.js         # 3 original + 12 region-guardian multi-phase bosses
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

The suite (1000+ checks) covers: math/easing/RNG, the save schema (including
corrupted-profile recovery and legacy-shape migration), input
edges/buffering/rebinding/navigation, level parsing for all 53 stages, tile
collision and crumbling, camera follow/bounds/shake, the particle pool, `NavList`
navigation, bosses and projectiles, biome backdrops and weather, a full headless
`PlayScene` simulation (intro → play → jump/attack → pause → death/respawn → victory →
all 53 stages × 240 frames → boss triggers), every `MenuScene` screen, a DOM-stubbed
boot of the real `main.js` entry point, and integration tests proving the expansion
counts (53 stages / 432 species / 65 abilities / 3 trees / 12 region bosses) and that
species spawning, ability effects, dynamic difficulty, bestiary recording, skill
purchases and equipment all execute in real gameplay.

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

/**
 * LUMENFALL :: world/regions.js
 * Twelve expansion regions x four stages = 48 generated stages that sit after
 * the five hand-authored stages in levels.js (which are untouched).
 *
 * How it works
 *   - REGIONS declares each region: Arabic name, a full parallax biome
 *     (sky/fog/layers/weather/ambience, in the exact shape render/parallax.js
 *     consumes), a tile palette (render/art.js shape), a hazard profile, an
 *     enemy pool (existing spawn letters '1'..'6' only) and four stage names.
 *   - Eight layout templates (canopy / cavern / bridge / arena / tower /
 *     maze / shafts / causeway) build stages as the same data-driven op
 *     lists levels.js already compiles. A seeded RNG (core/util.js) jitters
 *     geometry per stage, so generation is deterministic: same seed, same
 *     stage, every load. Templates rotate per region, so every region gets
 *     four different layouts and every template is re-skinned by the region's
 *     hazards/enemies/palette rather than copied.
 *   - Every stage has: entry + exit portal, >=2 checkpoints, >=1 hidden
 *     cache (secret), motes/blooms/heal rewards, region-appropriate enemies,
 *     an Arabic name + objective, and a par time. Jump geometry stays inside
 *     the base jump envelope (rise <= 2 tiles on the main path, gaps <= 4),
 *     so stages are completable without any ability; requiredAbilities is
 *     progression metadata for the world map, not a hard layout gate.
 *   - registerRegionContent() (run once on import, idempotent) registers the
 *     region biomes into parallax BIOMES, palettes into art TILE_PALETTE and
 *     Arabic stage names/hints into i18n STAGE_AR — only where a key is
 *     absent, so hand-authored entries always win. The coordinator may move
 *     that data into those modules later and delete the registration; the
 *     exported REGION_BIOMES / REGION_TILE_PALETTES / STAGE_AR_ENTRIES are
 *     the same objects.
 *
 * No music anywhere: biome.music points at an existing theme id only because
 * the biome shape requires the field; MUSIC_ENABLED stays off in audio.js.
 */

import { RNG, clamp } from '../core/util.js';
import { TILE } from './tilemap.js';
import { BIOMES } from '../render/parallax.js';
import { TILE_PALETTE } from '../render/art.js';
import { STAGE_AR } from '../core/i18n.js';

/* ============================================================ region data */

/** Parallax layer shorthand (shape consumed by render/parallax.js). */
const L = (depth, kind, color, base, scale = 1, glow, alpha = 1) =>
  ({ depth, kind, color, alpha, base, scale, ...(glow ? { glow } : {}) });

/**
 * Hazard profile flags read by the templates:
 *   water  pits/shafts fill with water (+ eels) instead of spikes
 *   dark   ember-draining dark zones with glowbloom islands
 *   saws   extra saw blades on bridges/causeways (0..2)
 *   wind   a wind zone over one crossing
 *   spikes spike-strip density multiplier
 */
export const REGIONS = [
  {
    id: 'forgotten-forest', nameAr: 'الغابة المنسية', name: 'Forgotten Forest',
    flavorAr: 'جذورٌ نسيت الشمس وهمسٌ لا ينقطع',
    stagesAr: ['جذور الصمت', 'مظلة الهمس', 'بئر الأوراق', 'قلب الغابة'],
    enemies: ['1', '1', '3', '2'], hazards: { water: false, dark: false, saws: 0, wind: false, spikes: 1 },
    palette: { top: '#2e5d3a', top2: '#47855a', body: '#16281c', body2: '#0c1810', edge: '#7fd69a', vein: '#b8ffc9', moss: '#4caf72', water: '#173d33' },
    biome: {
      name: 'Forgotten Forest', sky: ['#04120c', '#0a2418', '#123a28', '#1d5a3c'], skyStops: [0, 0.44, 0.76, 1],
      horizon: 0.68, fog: '#57d68f', fogAlpha: 0.15,
      sun: { x: 0.3, y: 0.22, r: 110, color: '#c9ffd9', alpha: 0.26 }, tint: 'rgba(70,220,140,0.05)',
      layers: [
        L(0.08, 'stars', '#eafff0', 0.2, 1, undefined, 0.45),
        L(0.16, 'trees', '#0a2015', 0.82, 1.4, '#57d68f'),
        L(0.34, 'trees', '#0f2f1e', 0.9, 1.05, '#7fe8a8'),
        L(0.56, 'canopy', '#0b2617', 0.06, 1, '#9fffc0'),
        L(0.74, 'ferns', '#061a0f', 1.04, 1, '#57d68f'),
      ],
      ambientParticle: 'petal', ambientRate: 2.6, ambient: 'forest', music: 'glow', weather: null, vignette: 0.4,
    },
  },
  {
    id: 'ash-valley', nameAr: 'وادي الرماد', name: 'Ash Valley',
    flavorAr: 'رمادٌ يهبط كالثلج فوق جمرٍ لم ينطفئ',
    stagesAr: ['رماد البداية', 'جسر الجمر', 'رياح الرماد', 'فوهة الوادي'],
    enemies: ['1', '2', '1', '3'], hazards: { water: false, dark: false, saws: 0, wind: true, spikes: 1 },
    palette: { top: '#6e5a4a', top2: '#8f7660', body: '#33281f', body2: '#1e1712', edge: '#c4a582', vein: '#ff9a4d', moss: '#7a6248', water: '#3a2c22' },
    biome: {
      name: 'Ash Valley', sky: ['#1c1214', '#38201c', '#63352a', '#9c5a36'], skyStops: [0, 0.42, 0.74, 1],
      horizon: 0.74, fog: '#d99a63', fogAlpha: 0.22,
      sun: { x: 0.72, y: 0.3, r: 150, color: '#ffb37a', alpha: 0.4 }, tint: 'rgba(255,150,80,0.05)',
      layers: [
        L(0.1, 'mountains', '#221614', 0.8, 1.6),
        L(0.24, 'ruins', '#2c1e18', 0.86, 1.1),
        L(0.42, 'pillars', '#3a2a20', 0.94, 1),
        L(0.62, 'rubble', '#1a120e', 1.02, 1),
      ],
      ambientParticle: 'ash', ambientRate: 3.6, ambient: 'wind', music: 'ashen', weather: 'sparks', vignette: 0.44,
    },
  },
  {
    id: 'hollow-mines', nameAr: 'المناجم الجوفاء', name: 'Hollow Mines',
    flavorAr: 'أنفاقٌ تحفظ صدى المعاول منذ قرون',
    stagesAr: ['نفق الفوانيس', 'عروق الظلام', 'مصعد الأعماق', 'كنز المنجم'],
    enemies: ['1', '2', '3', '1'], hazards: { water: false, dark: true, saws: 1, wind: false, spikes: 1 },
    palette: { top: '#5d4a33', top2: '#7d6547', body: '#2b2117', body2: '#181008', edge: '#b08d5a', vein: '#ffc46b', moss: '#6b5636', water: '#24303a' },
    biome: {
      name: 'Hollow Mines', sky: ['#0a0705', '#17100a', '#241a10', '#38281a'], skyStops: [0, 0.4, 0.72, 1],
      horizon: 0.6, fog: '#c99a5a', fogAlpha: 0.13,
      sun: { x: 0.5, y: 0.12, r: 130, color: '#ffd9a0', alpha: 0.18 }, tint: 'rgba(255,190,110,0.045)',
      layers: [
        L(0.14, 'arches', '#140d08', 0.78, 1.3),
        L(0.32, 'pillars', '#1e150d', 0.9, 1.15, '#ffc46b'),
        L(0.52, 'crystals', '#241a10', 0.98, 0.9, '#ffd9a0'),
        L(0.72, 'rubble', '#100a06', 1.05, 1),
      ],
      ambientParticle: 'dust', ambientRate: 2.2, ambient: 'void', music: 'ashen', weather: null, vignette: 0.52,
    },
  },
  {
    id: 'crimson-land', nameAr: 'الأرض القرمزية', name: 'Crimson Land',
    flavorAr: 'تربةٌ حمراء تشرب ضوء الغروب ولا ترتوي',
    stagesAr: ['سهول الدم', 'أبراج القرمز', 'نهر الشوك', 'عرش القرمزي'],
    enemies: ['2', '1', '3', '2'], hazards: { water: false, dark: false, saws: 1, wind: true, spikes: 1.3 },
    palette: { top: '#7a3535', top2: '#9c4a42', body: '#38181c', body2: '#200d10', edge: '#e08a7a', vein: '#ff6b4d', moss: '#8a4440', water: '#4a1f24' },
    biome: {
      name: 'Crimson Land', sky: ['#1a0508', '#380d14', '#641c24', '#9c3434'], skyStops: [0, 0.42, 0.74, 1],
      horizon: 0.76, fog: '#e06a5a', fogAlpha: 0.18,
      sun: { x: 0.66, y: 0.34, r: 170, color: '#ff8a5a', alpha: 0.44 }, tint: 'rgba(255,80,60,0.055)',
      layers: [
        L(0.1, 'mountains', '#260a0e', 0.8, 1.5),
        L(0.26, 'towers', '#300f14', 0.88, 1.05, '#ffb37a'),
        L(0.46, 'crystals', '#3c1418', 0.97, 1, '#ff8a6b'),
        L(0.66, 'rubble', '#1c080c', 1.04, 1),
      ],
      ambientParticle: 'ember', ambientRate: 3.4, ambient: 'wind', music: 'ashen', weather: 'sparks', vignette: 0.46,
    },
  },
  {
    id: 'drowned-kingdom', nameAr: 'المملكة الغارقة', name: 'Drowned Kingdom',
    flavorAr: 'قصورٌ تنام تحت الماء وتحلم بالهواء',
    stagesAr: ['بوابة الغرق', 'قاعات المرجان', 'تيار الملكة', 'تاج الأعماق'],
    enemies: ['5', '3', '1', '5'], hazards: { water: true, dark: false, saws: 0, wind: false, spikes: 0.7 },
    palette: { top: '#2a5d6e', top2: '#3f8296', body: '#14303c', body2: '#0a1e26', edge: '#7fd0e0', vein: '#a8f0ff', moss: '#3f8a96', water: '#14455c' },
    biome: {
      name: 'Drowned Kingdom', sky: ['#03101c', '#072238', '#0e3a56', '#17597a'], skyStops: [0, 0.4, 0.7, 1],
      horizon: 0.56, fog: '#5fc8e8', fogAlpha: 0.24,
      sun: { x: 0.5, y: 0.1, r: 200, color: '#a8f0ff', alpha: 0.24 }, tint: 'rgba(80,200,240,0.06)',
      layers: [
        L(0.06, 'caustics', '#6fd8ff', 0.1, 1, undefined, 0.25),
        L(0.18, 'arches', '#0a2438', 0.74, 1.25),
        L(0.38, 'pillars', '#0f3048', 0.88, 1, '#7fe0ff'),
        L(0.6, 'towers', '#0b283c', 0.98, 0.95, '#a8f0ff'),
        L(0.78, 'rubble', '#061826', 1.06, 1),
      ],
      ambientParticle: 'bubble', ambientRate: 4.4, ambient: 'water', music: 'cistern', weather: 'rain', vignette: 0.48,
    },
  },
  {
    id: 'frozen-cathedral', nameAr: 'الكاتدرائية المتجمدة', name: 'Frozen Cathedral',
    flavorAr: 'ترانيمُ تجمّدت في الهواء قبل أن تكتمل',
    stagesAr: ['صحن الجليد', 'أجراس الصقيع', 'مذبح الشتاء', 'قبة الثلج'],
    enemies: ['3', '1', '4', '3'], hazards: { water: false, dark: false, saws: 1, wind: true, spikes: 1.1 },
    palette: { top: '#a8c8dc', top2: '#cfe6f2', body: '#3c5468', body2: '#24384a', edge: '#eaf7ff', vein: '#9fe8ff', moss: '#7fa8c0', water: '#2a5a78' },
    biome: {
      name: 'Frozen Cathedral', sky: ['#0a1626', '#16283e', '#2a4a66', '#4a7a9c'], skyStops: [0, 0.44, 0.76, 1],
      horizon: 0.7, fog: '#bfe4f7', fogAlpha: 0.2,
      sun: { x: 0.24, y: 0.2, r: 120, color: '#eaf7ff', alpha: 0.34 }, tint: 'rgba(170,220,255,0.05)',
      layers: [
        L(0.07, 'stars', '#ffffff', 0.18, 1, undefined, 0.6),
        L(0.16, 'arches', '#14263a', 0.8, 1.35),
        L(0.36, 'pillars', '#1c344c', 0.92, 1.1, '#cfeeff'),
        L(0.56, 'bells', '#101f30', 0.12, 1, '#eaf7ff'),
        L(0.74, 'rubble', '#0c1a28', 1.05, 1),
      ],
      ambientParticle: 'ash', ambientRate: 3, ambient: 'highWind', music: 'tower', weather: null, vignette: 0.42,
    },
  },
  {
    id: 'cursed-library', nameAr: 'المكتبة الملعونة', name: 'Cursed Library',
    flavorAr: 'كتبٌ تقرأ قارئها قبل أن يفتحها',
    stagesAr: ['رفوف الهمس', 'فهرس اللعنة', 'قاعة المخطوطات', 'الكتاب الأخير'],
    enemies: ['6', '1', '4', '3'], hazards: { water: false, dark: true, saws: 0, wind: false, spikes: 0.9 },
    palette: { top: '#6e5636', top2: '#8f734a', body: '#33261a', body2: '#1e150e', edge: '#d9b87a', vein: '#c9a6ff', moss: '#7a6242', water: '#2c2438' },
    biome: {
      name: 'Cursed Library', sky: ['#100a14', '#201426', '#342040', '#4c3060'], skyStops: [0, 0.42, 0.74, 1],
      horizon: 0.64, fog: '#c9a6ff', fogAlpha: 0.15,
      sun: { x: 0.4, y: 0.18, r: 140, color: '#ffd9a0', alpha: 0.24 }, tint: 'rgba(200,160,255,0.05)',
      layers: [
        L(0.14, 'arches', '#1a1022', 0.8, 1.3),
        L(0.34, 'pillars', '#241632', 0.92, 1.15, '#ffd9a0'),
        L(0.54, 'towers', '#1c1228', 0.98, 0.9, '#c9a6ff'),
        L(0.72, 'rubble', '#120a18', 1.05, 1),
      ],
      ambientParticle: 'note', ambientRate: 2, ambient: 'void', music: 'tower', weather: null, vignette: 0.5,
    },
  },
  {
    id: 'shadow-world', nameAr: 'عالم الظل', name: 'Shadow World',
    flavorAr: 'حيث تسبق الظلالُ أصحابَها بخطوة',
    stagesAr: ['عتبة الظل', 'مرايا العدم', 'نهر الظلال', 'قلب العتمة'],
    enemies: ['6', '2', '4', '6'], hazards: { water: false, dark: true, saws: 1, wind: false, spikes: 1.2 },
    palette: { top: '#3c3450', top2: '#554a6e', body: '#1a1626', body2: '#0e0b16', edge: '#9a8ac4', vein: '#b08cff', moss: '#4a4066', water: '#16122a' },
    biome: {
      name: 'Shadow World', sky: ['#030308', '#0a0818', '#16102c', '#261a44'], skyStops: [0, 0.42, 0.72, 1],
      horizon: 0.78, fog: '#8a6aff', fogAlpha: 0.17,
      sun: { x: 0.5, y: 0.3, r: 210, color: '#b08cff', alpha: 0.24 }, tint: 'rgba(140,100,255,0.055)',
      layers: [
        L(0.05, 'stars', '#e8e0ff', 0.16, 1, undefined, 0.8),
        L(0.13, 'rift', '#341a5e', 0.36, 1.4, undefined, 0.5),
        L(0.3, 'crystals', '#160f2c', 0.9, 1.2, '#b08cff'),
        L(0.52, 'pillars', '#100a20', 0.98, 1.1, '#8a6aff'),
        L(0.74, 'rubble', '#080614', 1.06, 1),
      ],
      ambientParticle: 'shadow', ambientRate: 2.4, ambient: 'void', music: 'spire', weather: null, vignette: 0.58,
    },
  },
  {
    id: 'old-castle', nameAr: 'القلعة القديمة', name: 'Old Castle',
    flavorAr: 'حجارةٌ تتذكّر كل حصارٍ وكل وليمة',
    stagesAr: ['أسوار الذاكرة', 'برج الحراسة', 'قاعة العرش', 'سراديب القلعة'],
    enemies: ['4', '2', '1', '4'], hazards: { water: false, dark: false, saws: 2, wind: false, spikes: 1 },
    palette: { top: '#5a606e', top2: '#7a8292', body: '#2c3038', body2: '#1a1d24', edge: '#c4ccd9', vein: '#ffd17d', moss: '#5f6a5a', water: '#26384a' },
    biome: {
      name: 'Old Castle', sky: ['#0e1220', '#1c2438', '#30405c', '#4c6284'], skyStops: [0, 0.44, 0.76, 1],
      horizon: 0.8, fog: '#a8bcd9', fogAlpha: 0.15,
      sun: { x: 0.78, y: 0.24, r: 115, color: '#ffe9b8', alpha: 0.3 }, tint: 'rgba(180,200,240,0.045)',
      layers: [
        L(0.07, 'stars', '#e8f0ff', 0.18, 1, undefined, 0.55),
        L(0.18, 'towers', '#182034', 0.86, 1.2, '#ffd17d'),
        L(0.4, 'arches', '#1e2a42', 0.94, 1.05),
        L(0.6, 'bells', '#121a2c', 0.12, 1, '#ffd17d'),
        L(0.76, 'rubble', '#0c1220', 1.05, 1),
      ],
      ambientParticle: 'ember', ambientRate: 2.4, ambient: 'highWind', music: 'tower', weather: null, vignette: 0.44,
    },
  },
  {
    id: 'deep-abyss', nameAr: 'الأعماق السحيقة', name: 'Deep Abyss',
    flavorAr: 'ضغطٌ يسحق الصوت ونورٌ يولد من العتمة',
    stagesAr: ['هاوية الصمت', 'مرجان الظلام', 'ضغط الأعماق', 'نور الهاوية'],
    enemies: ['5', '6', '4', '5'], hazards: { water: true, dark: true, saws: 0, wind: false, spikes: 0.9 },
    palette: { top: '#24455c', top2: '#35637e', body: '#10242f', body2: '#08161e', edge: '#6fb8d9', vein: '#7fe8ff', moss: '#2f6a7a', water: '#0c3249' },
    biome: {
      name: 'Deep Abyss', sky: ['#01060c', '#04121e', '#082236', '#0e3a56'], skyStops: [0, 0.4, 0.7, 1],
      horizon: 0.52, fog: '#3fa8d9', fogAlpha: 0.2,
      sun: { x: 0.5, y: 0.08, r: 180, color: '#7fe8ff', alpha: 0.2 }, tint: 'rgba(60,170,230,0.055)',
      layers: [
        L(0.06, 'caustics', '#5fc8ff', 0.1, 1, undefined, 0.22),
        L(0.18, 'crystals', '#0a2030', 0.9, 1.25, '#7fe8ff'),
        L(0.4, 'pillars', '#0c283c', 0.96, 1.1, '#5fc8ff'),
        L(0.62, 'arches', '#071a28', 1.0, 1),
        L(0.8, 'rubble', '#04101a', 1.07, 1),
      ],
      ambientParticle: 'bubble', ambientRate: 3.8, ambient: 'water', music: 'cistern', weather: 'rain', vignette: 0.56,
    },
  },
  {
    id: 'lost-gardens', nameAr: 'الحدائق الضائعة', name: 'Lost Gardens',
    flavorAr: 'وردٌ يزهر في غير فصله وينسى اسمه',
    stagesAr: ['بوابة الورد', 'متاهة الياسمين', 'نافورة النسيان', 'شجرة الفصول'],
    enemies: ['3', '1', '2', '3'], hazards: { water: true, dark: false, saws: 0, wind: false, spikes: 1 },
    palette: { top: '#4a7a4a', top2: '#6a9c62', body: '#24381f', body2: '#16240f', edge: '#b8e6a0', vein: '#ffb8d9', moss: '#6ab86a', water: '#1f4d4a' },
    biome: {
      name: 'Lost Gardens', sky: ['#0c1a14', '#18302a', '#2a5044', '#447a62'], skyStops: [0, 0.44, 0.76, 1],
      horizon: 0.68, fog: '#ffb8d9', fogAlpha: 0.14,
      sun: { x: 0.34, y: 0.24, r: 125, color: '#ffe0ee', alpha: 0.3 }, tint: 'rgba(255,170,210,0.045)',
      layers: [
        L(0.1, 'clouds', '#1c3a30', 0.62, 1.5, undefined, 0.65),
        L(0.2, 'trees', '#122a1e', 0.84, 1.3, '#ffb8d9'),
        L(0.38, 'trees', '#183626', 0.9, 1, '#b8ffc9'),
        L(0.58, 'canopy', '#122c1e', 0.06, 1, '#ffd9ec'),
        L(0.76, 'ferns', '#0c2014', 1.04, 1, '#ffb8d9'),
      ],
      ambientParticle: 'petal', ambientRate: 3.2, ambient: 'forest', music: 'glow', weather: null, vignette: 0.38,
    },
  },
  {
    id: 'broken-empire', nameAr: 'الإمبراطورية المكسورة', name: 'Broken Empire',
    flavorAr: 'عرشٌ منقسم ونورٌ ينتظر من يجمعه',
    stagesAr: ['أطلال العرش', 'طريق الأباطرة', 'قاعة الانكسار', 'التاج المكسور'],
    enemies: ['4', '6', '2', '3'], hazards: { water: false, dark: true, saws: 2, wind: true, spikes: 1.3 },
    palette: { top: '#6e5c3a', top2: '#8f7a4e', body: '#33291a', body2: '#1e180e', edge: '#e6cc8a', vein: '#ffcf6b', moss: '#7a6a42', water: '#2c2a3c' },
    biome: {
      name: 'Broken Empire', sky: ['#0c0810', '#1e1424', '#38243c', '#5c3a4c'], skyStops: [0, 0.42, 0.74, 1],
      horizon: 0.78, fog: '#e6b87a', fogAlpha: 0.17,
      sun: { x: 0.5, y: 0.3, r: 220, color: '#ffcf6b', alpha: 0.3 }, tint: 'rgba(255,200,110,0.05)',
      layers: [
        L(0.05, 'stars', '#fff3d9', 0.16, 1, undefined, 0.7),
        L(0.13, 'rift', '#4c2a3c', 0.36, 1.4, undefined, 0.45),
        L(0.28, 'ruins', '#241a20', 0.88, 1.25),
        L(0.48, 'pillars', '#2e2118', 0.97, 1.1, '#ffcf6b'),
        L(0.7, 'rubble', '#140e10', 1.05, 1),
      ],
      ambientParticle: 'ember', ambientRate: 3, ambient: 'void', music: 'spire', weather: 'sparks', vignette: 0.52,
    },
  },
];

/** Biome params keyed by region id (same objects registered into BIOMES). */
export const REGION_BIOMES = Object.fromEntries(REGIONS.map((r) => [r.id, r.biome]));
/** Tile palettes keyed by region id (same objects registered into TILE_PALETTE). */
export const REGION_TILE_PALETTES = Object.fromEntries(REGIONS.map((r) => [r.id, r.palette]));

/* ======================================================== layout templates */

/**
 * Build context handed to templates. Ops are collected in three layers and
 * concatenated terrain -> decor -> spawns, so a spawn marker can never be
 * overwritten by later terrain and terrain is never punched by a mote.
 * Coordinates are tiles. `stand` is the row a player stands in on the main
 * floor (floorTop - 1); templates must return the path to that row at x1.
 */
function makeCtx(region, tier, slot, rng, spec) {
  const W = rng.int(spec.wMin, spec.wMax);
  const H = spec.H, floorTop = spec.floorTop, stand = floorTop - 1;
  const ctx = {
    region, tier, slot, rng, W, H, floorTop, stand,
    x0: 14, x1: W - 14,
    terrain: [], decor: [], spawns: [],
    objects: { platforms: [], saws: [], windZones: [] },
    safeSpots: [], groundSpots: [], flySpots: [], waterSpots: [],
    darkDrain: region.hazards.dark ? 4.2 + tier * 0.12 : undefined,
    updraftForce: undefined,
  };
  const T = ctx.terrain, D = ctx.decor, S = ctx.spawns;
  ctx.box = (x, y, w, h, ch) => T.push({ o: 'box', x, y, w, h, ch });
  ctx.plat = (x, y, w) => T.push({ o: 'plat', x, y, w });
  ctx.crumble = (x, y, w) => T.push({ o: 'crumble', x, y, w });
  ctx.spikes = (x, y, w, dir) => T.push({ o: 'spikes', x, y, w, dir });
  ctx.clear = (x, y, w, h) => T.push({ o: 'clear', x, y, w, h });
  ctx.water = (x, y, w, h) => T.push({ o: 'water', x, y, w, h });
  ctx.dark = (x, y, w, h) => T.push({ o: 'darkzones', x, y, w, h });
  ctx.motes = (x, y, count, step = 2, arc = 0) => D.push({ o: 'motes', x, y, count, step, arc });
  ctx.bloom = (x, y) => D.push({ o: 'bloom', x, y });
  ctx.cache = (x, y) => S.push({ o: 'cache', x, y });
  ctx.heal = (x, y) => S.push({ o: 'heal', x, y });
  ctx.spawnAt = (x, y, ch) => S.push({ o: 'spawn', x, y, ch });
  ctx.updraftCol = (x, yTop, yBot) => { for (let y = yTop; y <= yBot; y++) S.push({ o: 'updraft', x, y }); };
  ctx.safe = (x, y = stand) => ctx.safeSpots.push({ x, y });
  ctx.ground = (x, y = stand) => ctx.groundSpots.push({ x, y });
  ctx.fly = (x, y) => ctx.flySpots.push({ x, y });
  ctx.saw = (x, y, axis, rangeTiles, speed = 0.7) => ctx.objects.saws.push({
    x: x * TILE, y: y * TILE, r: 22, spin: rng.sign() * rng.range(2.2, 3.2),
    path: { axis, range: rangeTiles * TILE, speed, phase: rng.range(0, 3) },
  });
  ctx.movingPlat = (x, y, axis, rangeTiles, speed = 0.5) => ctx.objects.platforms.push({
    x: x * TILE, y: y * TILE, w: 3 * TILE, h: 10, axis,
    range: rangeTiles * TILE, speed, phase: rng.range(0, 3), biome: region.id,
  });
  ctx.wind = (x, y, w, h, force) => ctx.objects.windZones.push({
    x: x * TILE, y: y * TILE, w: w * TILE, h: h * TILE,
    force: force ?? rng.sign() * 70, gust: 130, period: 5,
  });
  /** Secret branch: a ledge one jump (rise 2) above a stand row, cache on top. */
  ctx.secretLedge = (x, standY) => {
    ctx.plat(x, standY - 1, 4);
    ctx.cache(x + 1, standY - 2);
    ctx.motes(x, standY - 2, 2, 3);
  };
  return ctx;
}

const TEMPLATES = {
  /* Switchback one-way platforms over thorn strips; ground is not safe. */
  canopy: {
    labelAr: 'مظلات متدرجة', H: 24, floorTop: 18, wMin: 118, wMax: 134,
    objectiveAr: 'اعبر المظلات المتدرجة وبلّغ البوابة دون السقوط على الشوك',
    hintAr: 'المنصات أحادية الاتجاه — اقفز عبرها واهبط بالضغط لأسفل مع القفز',
    build(ctx) {
      const { rng, stand, x0, x1 } = ctx;
      let x = x0, y = stand - 1, highest = { x, y };
      let sinceSafe = 0;
      while (x < x1 - 8) {
        const w = rng.int(3, 5);
        ctx.plat(x, y, w);
        ctx.motes(x, y - 1, Math.min(3, w), 1);
        if (y < highest.y) highest = { x, y };
        // Thorn strip under most platforms forces the canopy route.
        if (rng.chance(0.72 * ctx.region.hazards.spikes)) ctx.spikes(x - 1, stand, w + 3);
        else { ctx.ground(x + 1); ctx.ground(x + w - 1); if (sinceSafe > 26) { ctx.safe(x + 1); sinceSafe = 0; } }
        if (rng.chance(0.65)) ctx.fly(x + w + 2, y - 4);
        if (rng.chance(0.3)) ctx.bloom(x + w - 1, y - 1);
        const dy = rng.pick([-2, -1, -1, 0, 1, 1, 2]);
        const ny = clamp(y + dy, stand - 8, stand - 1);
        const gap = ny < y ? rng.int(2, 3) : rng.int(2, 4);
        sinceSafe += w + gap;
        x += w + gap; y = ny;
      }
      // Descend back to the exit ground.
      while (y < stand - 1) { ctx.plat(x, y, 3); x += 5; y += 2; }
      ctx.secretLedge(highest.x, highest.y - 1);
      ctx.safe(x0 + 2, stand - 2);
    },
  },

  /* Roofed cave: plateaus, pit bridges, hanging spikes, dark stretches. */
  cavern: {
    labelAr: 'كهف مسقوف', H: 24, floorTop: 18, wMin: 122, wMax: 138,
    objectiveAr: 'اشقّ طريقك عبر الكهف واجمع النور في العتمة حتى البوابة',
    hintAr: 'أزهار النور ملاذك في مناطق الظلام — لا تبتعد عنها طويلًا',
    build(ctx) {
      const { rng, stand, floorTop, H, x0, x1, W } = ctx;
      ctx.box(0, 0, W, 4); // cave roof over the whole stage
      // Hanging rock teeth.
      for (let x = x0 + 4; x < x1; x += rng.int(11, 17)) {
        const h = rng.int(2, 4);
        ctx.box(x, 4, rng.int(2, 4), h);
        ctx.spikes(x, 4 + h, 2, 'down');
      }
      if (ctx.region.hazards.dark) ctx.dark(x0 + 16, 4, x1 - x0 - 28, floorTop - 4);
      let x = x0, seg = 0, secretDone = false;
      while (x < x1 - 12) {
        const w = Math.min(rng.int(12, 17), x1 - x);
        const kind = seg % 4;
        if (kind === 0) { // raised plateau, step up 2
          ctx.box(x + 2, floorTop - 2, w - 3, 2);
          ctx.ground(x + 5, stand - 2); ctx.ground(x + w - 4, stand - 2);
          ctx.motes(x + 3, stand - 3, 4, 2);
          ctx.safe(x + 3, stand - 2);
          if (!secretDone) { ctx.plat(x + 4, stand - 3, 3); ctx.plat(x + 8, stand - 5, 4); ctx.cache(x + 9, stand - 6); secretDone = true; }
        } else if (kind === 1) { // pit with a platform bridge
          ctx.clear(x + 2, floorTop, w - 4, H - floorTop);
          if (ctx.region.hazards.water) {
            ctx.box(x + 2, H - 2, w - 4, 2);
            ctx.water(x + 2, stand + 1, w - 4, H - stand - 3);
            ctx.waterSpots.push({ x: x + Math.floor(w / 2), y: stand + 3 });
          } else ctx.spikes(x + 2, H - 2, w - 4);
          ctx.plat(x + 2, stand - 1, w - 4);
          ctx.motes(x + 3, stand - 2, 4, 2, 1);
          ctx.ground(x + 1); ctx.ground(x + w - 2);
          ctx.fly(x + Math.floor(w / 2), stand - 6);
        } else if (kind === 2) { // spike floor, hop the platforms
          ctx.spikes(x + 2, stand, w - 4);
          ctx.plat(x + 2, stand - 1, 5); ctx.plat(x + w - 7, stand - 1, 5);
          ctx.bloom(x + Math.floor(w / 2), stand - 2);
          ctx.motes(x + 3, stand - 2, 4, 2);
          ctx.ground(x + 4, stand - 2);
        } else { // open gallery: enemies + bloom island
          ctx.ground(x + 3); ctx.ground(x + w - 4);
          ctx.bloom(x + Math.floor(w / 2), stand);
          ctx.motes(x + 2, stand - 2, 5, 2, 2);
          ctx.safe(x + 2);
        }
        x += w; seg++;
      }
      ctx.safe(x0 + 2);
    },
  },

  /* Crumbling / moving bridges over pits, landings with checkpoints. */
  bridge: {
    labelAr: 'جسور فوق الهاوية', H: 24, floorTop: 18, wMin: 124, wMax: 140,
    objectiveAr: 'اعبر الجسور المتداعية فوق الهاوية ولا تتوقف في المنتصف',
    hintAr: 'الكتل المتشققة تنهار بعد وقوفك عليها — واصل الحركة',
    build(ctx) {
      const { rng, stand, floorTop, H, x0, x1 } = ctx;
      let x = x0, pit = 0, secretDone = false, windDone = false;
      while (x < x1 - 20) {
        const land = rng.int(8, 11);
        ctx.safe(x + 2); ctx.ground(x + 4); ctx.ground(x + land - 3);
        if (rng.chance(0.6)) ctx.bloom(x + land - 2, stand);
        if (!secretDone && x > x0 + 30) { ctx.secretLedge(x + 2, stand); secretDone = true; }
        const px = x + land, pw = rng.int(10, 14);
        ctx.clear(px, floorTop, pw, H - floorTop);
        if (ctx.region.hazards.water) {
          ctx.box(px, H - 2, pw, 2);
          ctx.water(px, stand + 1, pw, H - stand - 3);
          ctx.waterSpots.push({ x: px + Math.floor(pw / 2), y: stand + 3 });
          ctx.plat(px, stand - 1, 3); ctx.plat(px + Math.floor(pw / 2) - 2, stand - 1, 4); ctx.plat(px + pw - 3, stand - 1, 3);
        } else {
          ctx.spikes(px, H - 2, pw);
          if (pit % 2 === 0) ctx.crumble(px, stand, pw);
          else { ctx.plat(px, stand - 1, 4); ctx.plat(px + pw - 4, stand - 1, 4); ctx.crumble(px + 4, stand - 1, pw - 8); }
        }
        ctx.movingPlat(px + pw / 2, stand - 5, 'x', Math.max(2, pw / 2 - 2), 0.45);
        ctx.motes(px + 1, stand - 2, 5, 2, 2);
        if (ctx.region.hazards.saws > 0 && pit % 2 === 1) ctx.saw(px + pw / 2, stand - 3, 'x', 3, 0.65);
        if (ctx.region.hazards.wind && !windDone) { ctx.wind(px, stand - 8, pw, 8); windDone = true; }
        if (rng.chance(0.5)) ctx.fly(px + pw / 2, stand - 7);
        x = px + pw; pit++;
      }
      ctx.safe(x + 2); ctx.ground(x + 5);
    },
  },

  /* Three enclosed combat rooms; secret on the roof of the middle room. */
  arena: {
    labelAr: 'غرف قتال', H: 24, floorTop: 18, wMin: 120, wMax: 132,
    objectiveAr: 'طهّر غرف القتال الثلاث وافتح طريقك إلى البوابة',
    hintAr: 'استخدم الانفجار النوري حين يحاصرك الأعداء في الغرف الضيقة',
    build(ctx) {
      const { rng, stand, x0, x1 } = ctx;
      const roomW = Math.floor((x1 - x0) / 3);
      ctx.box(x0, 4, x1 - x0, 2); // shared roof
      if (ctx.region.hazards.dark) ctx.dark(x0 + roomW, 6, roomW, stand - 6);
      for (let r = 0; r < 3; r++) {
        const rx = x0 + r * roomW;
        // Divider wall with a 3-high doorway at floor level.
        if (r > 0) ctx.box(rx, 6, 2, stand - 8);
        ctx.safe(rx + 3);
        ctx.bloom(rx + 4, stand);
        // Central plateau + side platforms.
        const pw = rng.int(8, 11), px = rx + Math.floor((roomW - pw) / 2);
        ctx.box(px, ctx.floorTop - 2, pw, 2);
        ctx.plat(rx + 4, stand - 2, 4);
        ctx.plat(rx + roomW - 8, stand - 2, 4);
        ctx.motes(px + 1, stand - 3, 4, 2);
        ctx.motes(rx + 4, stand - 3, 3, 1);
        ctx.ground(rx + 6); ctx.ground(px + 3, stand - 2); ctx.ground(rx + roomW - 6);
        ctx.spikes(px + pw - 2, stand - 2, 2);
        ctx.spikes(rx + roomW - 5, stand, 3);
        ctx.fly(px + Math.floor(pw / 2), stand - 7);
        if (ctx.region.hazards.saws > 0 && r === 2) ctx.saw(px + pw / 2, stand - 5, 'x', 4, 0.7);
        if (r === 1) {
          // Roof secret: rise-2 steps to a ledge tucked under a roof gap.
          ctx.clear(rx + 10, 4, 8, 2);
          ctx.plat(rx + 8, stand - 4, 3);
          ctx.plat(rx + 12, stand - 6, 3);
          ctx.plat(rx + 12, stand - 8, 4);
          ctx.cache(rx + 13, stand - 9);
          ctx.motes(rx + 12, stand - 9, 2, 3);
        }
      }
      ctx.safe(x1 - 4);
    },
  },

  /* Tall zigzag climb to a crumbling top bridge, then the descent. */
  tower: {
    labelAr: 'برج متعرج', H: 30, floorTop: 24, wMin: 110, wMax: 118,
    objectiveAr: 'تسلّق البرج إلى قمته ثم انزل إلى البوابة في الجهة الأخرى',
    hintAr: 'تيارات الهواء الصاعدة تختصر الصعود — اركبها بحذر',
    build(ctx) {
      const { rng, stand, x0, x1 } = ctx;
      ctx.updraftForce = 350;
      // Spike moat under the climb (entry/exit plazas stay safe).
      ctx.spikes(x0 + 2, stand, x1 - x0 - 20);
      const topY = 6;
      const steps = Math.floor((stand - 1 - topY) / 2);
      const dxStep = 3;
      let x = x0 + 2, y = stand - 1;
      const landings = [];
      for (let i = 0; i < steps; i++) { // ascent
        const w = i % 3 === 2 ? 6 : 4;
        if (i % 3 === 2) { ctx.box(x, y, w, 1); landings.push({ x: x + 2, y: y - 1 }); ctx.ground(x + 4, y - 1); }
        else ctx.plat(x, y, w);
        ctx.motes(x, y - 1, 3, 1);
        if (i % 3 === 1) ctx.fly(x + 6, y - 4);
        x += dxStep + (w - 4); y -= 2;
      }
      // Top bridge (crumbling) + secret alcove above its start.
      const bridgeW = rng.int(9, 12);
      ctx.crumble(x, topY, bridgeW);
      ctx.motes(x + 1, topY - 1, 5, 2, 1);
      ctx.plat(x, topY - 2, 4); ctx.cache(x + 1, topY - 3);
      ctx.safe(x + bridgeW - 2, topY - 1);
      x += bridgeW + 2; y = topY + 2;
      for (let i = 0; i < steps && x < x1 - 6; i++) { // descent
        const w = i % 3 === 1 ? 6 : 4;
        if (i % 3 === 1) { ctx.box(x, y, w, 1); landings.push({ x: x + 2, y: y - 1 }); ctx.ground(x + 4, y - 1); }
        else ctx.plat(x, y, w);
        ctx.motes(x, y - 1, 3, 1);
        if (i % 3 === 0) ctx.fly(x + 5, y - 4);
        x += dxStep + (w - 4); y += 2;
      }
      // Updraft shortcut up the middle + a moving platform near the top.
      const midX = Math.floor((x0 + x1) / 2);
      ctx.updraftCol(midX, topY + 2, stand - 2);
      ctx.movingPlat(midX + 6, topY + 4, 'y', 3, 0.5);
      if (ctx.region.hazards.saws > 0) ctx.saw(midX - 8, topY + 6, 'y', 3, 0.6);
      for (const l of landings) ctx.safe(l.x, l.y);
      ctx.bloom(x0 + 4, stand - 3);
    },
  },

  /* Serpentine three-tier maze: ground -> mid slab -> top slab -> drop. */
  maze: {
    labelAr: 'متاهة الطبقات', H: 26, floorTop: 20, wMin: 126, wMax: 140,
    objectiveAr: 'اصعد طبقات المتاهة بالترتيب حتى تسقط عند البوابة',
    hintAr: 'كل جدار يغلق طبقة — ابحث عن السلالم قبل الجدار لا بعده',
    build(ctx) {
      const { rng, stand, x0, x1 } = ctx;
      const midY = 12, topY = 6; // slab rows; stand rows are 11 and 5
      const wallA = x0 + rng.int(32, 36);       // blocks the ground
      const wallB = x1 - rng.int(30, 34);       // blocks the mid tier
      ctx.box(wallA, midY + 1, 2, stand - midY);
      ctx.box(wallB, topY, 2, midY - topY);
      // Slabs (one-way, so drops back down stay possible).
      ctx.plat(x0 + 16, midY, wallB + 8 - (x0 + 16));
      ctx.plat(wallA - 4, topY, x1 - 4 - (wallA - 4));
      // Stairs ground -> mid (before wall A) and mid -> top (before wall B).
      const stairs = (sx, fromStand, toSlabY) => {
        // Platform rows step up 2 at a time until the slab row itself.
        for (let row = fromStand - 1, i = 0; row > toSlabY; row -= 2, i++) ctx.plat(sx + i * 4, row, 3);
      };
      stairs(wallA - 14, stand, midY);
      stairs(wallB - 14, midY - 1, topY);
      // Secret: far end of the top slab, a backtrack branch.
      ctx.cache(wallA - 2, topY - 1);
      ctx.motes(wallA - 3, topY - 1, 3, 2);
      // Ground tier dressing after wall A (reached by dropping from mid/top).
      ctx.spikes(wallA + 10, stand, 4);
      ctx.box(wallA + 20, stand - 1, 6, 2);
      ctx.ground(wallA + 22, stand - 2);
      ctx.ground(wallA + 6); ctx.ground(x1 - 8);
      ctx.bloom(wallA + 16, stand);
      // Mid + top tier dressing.
      ctx.ground(x0 + 22, midY - 1); ctx.ground(wallB - 8, midY - 1);
      ctx.ground(wallA + 14, topY - 1); ctx.ground(x1 - 16, topY - 1);
      ctx.fly(wallA + 24, midY - 4); ctx.fly(x1 - 24, topY - 4 + 6);
      ctx.motes(x0 + 18, midY - 1, 6, 3);
      ctx.motes(wallA + 6, topY - 1, 6, 3);
      ctx.motes(wallA + 4, stand - 1, 5, 3, 1);
      if (ctx.region.hazards.dark) ctx.dark(wallA + 2, midY + 1, wallB - wallA, stand - midY);
      if (ctx.region.hazards.saws > 0) ctx.saw(wallA + 30, stand - 3, 'x', 4, 0.65);
      ctx.safe(wallA - 6, midY - 1);
      ctx.safe(wallB - 6, topY - 1);
      ctx.safe(x1 - 6);
    },
  },

  /* Vertical shafts: drop in, ride the updraft (or swim) out the far side. */
  shafts: {
    labelAr: 'آبار عمودية', H: 26, floorTop: 20, wMin: 118, wMax: 132,
    objectiveAr: 'انزل الآبار واصعد بتيارات الهواء إلى الضفة الأخرى',
    hintAr: 'قاع البئر آمن — التيار الصاعد يعيدك دائمًا إلى الأعلى',
    build(ctx) {
      const { rng, stand, floorTop, H, x0, x1 } = ctx;
      ctx.updraftForce = 360;
      let x = x0, shaft = 0, secretDone = false;
      while (x < x1 - 22) {
        const land = rng.int(9, 12);
        ctx.safe(x + 2); ctx.ground(x + 5); ctx.ground(x + land - 3);
        ctx.motes(x + 2, stand - 2, 4, 2, 1);
        if (rng.chance(0.6)) ctx.bloom(x + land - 2, stand);
        const sx = x + land, sw = rng.int(9, 12);
        ctx.clear(sx, floorTop, sw, H - floorTop);
        ctx.box(sx, H - 2, sw, 2); // safe shaft floor
        if (ctx.region.hazards.water) {
          ctx.water(sx, stand + 1, sw, H - stand - 3);
          ctx.waterSpots.push({ x: sx + Math.floor(sw / 2), y: stand + 3 });
          ctx.plat(sx + sw - 3, stand, 3); // exit step at water level
          ctx.plat(sx, stand, 3);
          ctx.motes(sx + 2, stand - 1, 4, 2, 1);
        } else {
          ctx.spikes(sx + 2, H - 3, sw - 5);
          ctx.bloom(sx + 1, H - 3);
          ctx.updraftCol(sx + Math.floor(sw / 2), stand - 5, H - 4);
          ctx.plat(sx + sw - 4, stand - 1, 4); // exit ledge
          ctx.plat(sx, stand + 2, 3);          // entry ledge
          ctx.motes(sx + Math.floor(sw / 2), stand - 3, 3, 1, 0);
        }
        if (!secretDone && shaft === 1) { ctx.cache(sx + sw - 2, H - 3); secretDone = true; }
        if (rng.chance(0.5)) ctx.fly(sx + sw / 2, stand - 6);
        x = sx + sw; shaft++;
      }
      ctx.safe(x + 2); ctx.ground(x + 5);
      if (!secretDone) ctx.secretLedge(x + 2, stand);
    },
  },

  /* Long hazard causeway: gaps, crumble, saws, wind, enemy waves. */
  causeway: {
    labelAr: 'طريق المخاطر', H: 24, floorTop: 18, wMin: 132, wMax: 148,
    objectiveAr: 'اعبر الطريق الطويل بين المناشير والفجوات حتى البوابة',
    hintAr: 'راقب إيقاع المناشير واعبر خلفها مباشرة',
    build(ctx) {
      const { rng, stand, floorTop, H, x0, x1 } = ctx;
      let x = x0, beat = 0, secretDone = false, windDone = false;
      const saws = 1 + ctx.region.hazards.saws;
      while (x < x1 - 14) {
        const w = Math.min(rng.int(13, 17), x1 - x);
        const kind = beat % 4;
        if (kind === 0) { // gap jump
          const gw = 4, gx = x + Math.floor((w - gw) / 2);
          ctx.clear(gx, floorTop, gw, H - floorTop);
          ctx.spikes(gx, H - 2, gw);
          ctx.motes(gx, stand - 2, gw, 1, 2);
          ctx.ground(x + 3); ctx.ground(x + w - 3);
        } else if (kind === 1) { // crumble stretch over spikes
          ctx.clear(x + 3, floorTop, w - 6, H - floorTop);
          ctx.spikes(x + 3, H - 2, w - 6);
          ctx.crumble(x + 3, stand, w - 6);
          ctx.motes(x + 4, stand - 2, 4, 2);
          ctx.safe(x + 1);
        } else if (kind === 2) { // saw patrol + platforms above
          ctx.plat(x + 2, stand - 1, 5); ctx.plat(x + w - 7, stand - 1, 5);
          ctx.motes(x + 2, stand - 2, 4, 1);
          for (let s = 0; s < saws; s++) ctx.saw(x + 4 + s * 6, stand - 2, 'x', 3, 0.6 + beat * 0.05);
          ctx.ground(x + w - 3);
          if (!secretDone) { ctx.secretLedge(x + 4, stand - 2); secretDone = true; }
        } else { // enemy wave on open ground
          ctx.ground(x + 3); ctx.ground(x + Math.floor(w / 2)); ctx.ground(x + w - 3);
          ctx.bloom(x + Math.floor(w / 2), stand);
          ctx.motes(x + 2, stand - 2, 5, 2, 2);
          ctx.safe(x + 2);
          if (ctx.region.hazards.wind && !windDone) { ctx.wind(x, stand - 8, w, 8); windDone = true; }
        }
        if (rng.chance(0.45)) ctx.fly(x + Math.floor(w / 2), stand - 6);
        x += w; beat++;
      }
      ctx.safe(x1 - 4);
    },
  },
};

export const TEMPLATE_IDS = Object.keys(TEMPLATES);

/* ============================================================ generation */

/** Pick n spots spread across the stage (sorted by x, strided, rng offset). */
function pickSpread(spots, n, rng) {
  if (n <= 0 || spots.length === 0) return [];
  const sorted = [...spots].sort((a, b) => a.x - b.x || a.y - b.y);
  if (n >= sorted.length) return sorted;
  const out = [], stride = sorted.length / n, off = rng.next() * stride;
  for (let i = 0; i < n; i++) out.push(sorted[Math.min(sorted.length - 1, Math.floor(off + i * stride))]);
  return [...new Map(out.map((s) => [`${s.x},${s.y}`, s])).values()];
}

const dedupeSpots = (spots) => [...new Map(spots.map((s) => [`${s.x},${s.y}`, s])).values()];

/** Two mid-stage checkpoints from the template's safe spots (near thirds). */
function chooseCheckpoints(ctx) {
  const cand = dedupeSpots(ctx.safeSpots).filter((s) => s.x > 15 && s.x < ctx.W - 15);
  const chosen = [];
  for (const target of [ctx.W / 3, (2 * ctx.W) / 3]) {
    const ranked = [...cand].sort((a, b) => Math.abs(a.x - target) - Math.abs(b.x - target));
    const pick = ranked.find((s) => chosen.every((c) => Math.abs(c.x - s.x) > 12));
    if (pick) chosen.push(pick);
  }
  return chosen;
}

/** Fill enemy spawns from template spots, honouring the region pool. */
function fillEnemies(ctx, checkpoints, desired) {
  const { rng, region } = ctx;
  const groundKinds = region.enemies.filter((k) => '124'.includes(k));
  const flyKinds = region.enemies.filter((k) => '36'.includes(k));
  const waterKinds = region.enemies.filter((k) => k === '5');
  const clearOf = (s) => s.x > 15 && s.x < ctx.W - 15 &&
    checkpoints.every((c) => Math.abs(c.x - s.x) > 3 || c.y !== s.y);
  const ground = dedupeSpots(ctx.groundSpots).filter(clearOf);
  const fly = dedupeSpots(ctx.flySpots).filter((s) => s.x > 15 && s.x < ctx.W - 15);
  const water = dedupeSpots(ctx.waterSpots);
  const plan = [];
  const take = (spots, kinds, cap) => {
    if (!kinds.length) return;
    for (const s of pickSpread(spots, Math.min(cap, desired - plan.length), rng)) {
      plan.push({ ...s, ch: rng.pick(kinds) });
    }
  };
  take(water, waterKinds, 3);
  take(ground, groundKinds, desired);
  take(fly, flyKinds, 6);
  take(ground.filter((s) => !plan.some((p) => p.x === s.x && p.y === s.y)), groundKinds, desired);
  for (const e of plan) ctx.spawnAt(e.x, e.y, e.ch);
  return plan.length;
}

function generateStage(region, tier, slot, startIndex) {
  const templateId = TEMPLATE_IDS[(tier * 2 + slot * 3) % TEMPLATE_IDS.length];
  const spec = TEMPLATES[templateId];
  const seed = 7919 + tier * 104729 + slot * 1299709;
  const rng = new RNG(seed);
  const ctx = makeCtx(region, tier, slot, rng, spec);
  spec.build(ctx);

  const checkpoints = chooseCheckpoints(ctx);
  const desiredEnemies = clamp(6 + Math.floor(tier / 1.5) + slot, 7, 14);
  const enemyCount = fillEnemies(ctx, checkpoints, desiredEnemies);

  const { W, H, floorTop, stand } = ctx;
  const ops = [
    { o: 'floor', x: 0, w: W, top: floorTop },
    ...ctx.terrain,
    ...ctx.decor,
    { o: 'motes', x: 7, y: stand - 1, count: 3, step: 2, arc: 1 },
    { o: 'bloom', x: 10, y: stand },
    { o: 'bloom', x: W - 10, y: stand },
    { o: 'motes', x: W - 13, y: stand - 1, count: 3, step: 2, arc: 1 },
    ...ctx.spawns,
    { o: 'checkpoint', x: 3, y: stand },
    ...checkpoints.map((c) => ({ o: 'checkpoint', x: c.x, y: c.y })),
    { o: 'spawn', x: 5, y: stand, ch: '@' },
    { o: 'heal', x: W - 6, y: stand },
    { o: 'portal', x: W - 3, y: stand },
    // غرفة سرية تحت الأرضية قرب النهاية: مدخلها أرضية وهمية مشققة.
    { o: 'secretRoom', x: W - 14, floorTop, w: 8 },
  ];

  const cacheCount = ops.filter((o) => o.o === 'cache').length + 1; // + مخبأ الغرفة السرية
  const moteCount = ops.filter((o) => o.o === 'motes').reduce((n, o) => n + (o.count || 0), 0);
  const globalSlot = tier * 4 + slot;
  const reward = slot === 3
    ? { type: 'relic-shard', amount: 1, labelAr: 'شظية أثر المنطقة' }
    : { type: 'motes', amount: 40 + tier * 10 + slot * 15, labelAr: `+${40 + tier * 10 + slot * 15} جمرة` };

  return {
    id: `${region.id}-${slot + 1}`,
    index: startIndex + globalSlot,
    name: region.stagesAr[slot],
    nameAr: region.stagesAr[slot],
    subtitle: `${region.nameAr} · ${spec.labelAr}`,
    hint: spec.hintAr,
    objectiveAr: spec.objectiveAr,
    biome: region.id,
    regionId: region.id,
    regionNameAr: region.nameAr,
    template: templateId,
    seed,
    width: W,
    height: H,
    floorTop,
    parMs: Math.round(W * 0.58 + enemyCount * 1.2 + tier * 1.5 +
      (templateId === 'tower' || templateId === 'maze' ? 18 : 0)) * 1000,
    targetMotes: Math.max(10, Math.floor(moteCount * 0.7)),
    ability: null,
    secrets: cacheCount,
    difficulty: 1 + Math.round((globalSlot / 47) * 9),
    requiredAbilities: tier < 2 ? [] : tier < 5 ? ['dash'] : tier < 8 ? ['dash', 'wings'] : ['dash', 'wings', 'glide'],
    completionReward: reward,
    ...(ctx.darkDrain ? { darkDrain: ctx.darkDrain } : {}),
    ...(ctx.updraftForce ? { updraftForce: ctx.updraftForce } : {}),
    ops,
    objects: ctx.objects,
  };
}

/**
 * All 48 region stages. `startIndex` is the LEVELS index of the first one
 * (5, right after the hand-authored stages). Deterministic per seed.
 */
export function generateRegionLevels(startIndex = 5) {
  const out = [];
  REGIONS.forEach((region, tier) => {
    for (let slot = 0; slot < 4; slot++) out.push(generateStage(region, tier, slot, startIndex));
  });
  return out;
}

/** The 48 stages as integrated into LEVELS by levels.js (indices 5..52). */
export const REGION_LEVELS = generateRegionLevels(5);

/**
 * Attach explicit stage descriptors to each region (id/levelId/stageIndex/
 * map position) so world-map consumers don't have to synthesise them from
 * stagesAr or guess the index base. Positions form a loose eastward chain.
 */
REGIONS.forEach((r, ri) => {
  r.x = 150 + ri * 190;
  r.y = Math.round(235 + Math.sin(ri * 1.65) * 105);
  r.stages = r.stagesAr.map((nameAr, si) => ({
    id: `${r.id}-${si + 1}`,
    levelId: `${r.id}-${si + 1}`,
    stageIndex: 5 + ri * 4 + si,
    nameAr, name: nameAr, biome: r.id,
    x: r.x + (si % 2 ? 52 : -52),
    y: r.y + (si < 2 ? -46 : 46),
  }));
});

/** World-map / menu / save metadata for every region stage. */
export const REGION_STAGE_META = REGION_LEVELS.map((l) => ({
  id: l.id, index: l.index, nameAr: l.nameAr, regionId: l.regionId,
  regionNameAr: l.regionNameAr, template: l.template,
  difficulty: l.difficulty, requiredAbilities: l.requiredAbilities,
  completionReward: l.completionReward, objectiveAr: l.objectiveAr,
  parMs: l.parMs, secrets: l.secrets, targetMotes: l.targetMotes,
}));

/** Regions with their stage ids, for the world map. */
export const REGIONS_WITH_STAGES = REGIONS.map((r) => ({
  id: r.id, nameAr: r.nameAr, name: r.name, flavorAr: r.flavorAr,
  stageIds: [1, 2, 3, 4].map((n) => `${r.id}-${n}`),
}));

export function getRegion(id) { return REGIONS.find((r) => r.id === id) || null; }

/** Arabic name/hint entries in i18n STAGE_AR shape. */
export const STAGE_AR_ENTRIES = Object.fromEntries(
  REGION_LEVELS.map((l) => [l.id, { name: l.nameAr, hint: l.hint }]),
);

/**
 * Register region biomes/palettes/Arabic names into the render+i18n tables,
 * only where absent (hand-authored data wins). Idempotent; runs on import so
 * any entry point that touches levels/regions sees complete tables. The
 * coordinator may instead move REGION_BIOMES / REGION_TILE_PALETTES /
 * STAGE_AR_ENTRIES into parallax.js / art.js / i18n.js and drop this call.
 */
export function registerRegionContent() {
  let biomes = 0, palettes = 0, names = 0;
  for (const r of REGIONS) {
    if (!BIOMES[r.id]) { BIOMES[r.id] = r.biome; biomes++; }
    if (!TILE_PALETTE[r.id]) { TILE_PALETTE[r.id] = r.palette; palettes++; }
  }
  for (const [id, entry] of Object.entries(STAGE_AR_ENTRIES)) {
    if (!STAGE_AR[id]) { STAGE_AR[id] = entry; names++; }
  }
  return { biomes, palettes, names };
}

registerRegionContent();

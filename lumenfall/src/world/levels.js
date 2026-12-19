/**
 * LUMENFALL :: world/levels.js
 * Five hand-authored stages described as compact, data-driven operation lists.
 * Each carries two secrets: an authored cache plus a fake-floor secretRoom
 * vault under the main floor, like every generated region stage.
 * Twelve generated regions (world/regions.js) append 48 more stages after them.
 * A builder turns the ops into an ASCII tile grid (consumed by TileMap) plus a
 * structured object layer (enemies, props, platforms, hazards, triggers).
 *
 * Authoring model
 *   width/height  grid size in tiles (TILE = 20px)
 *   floorTop      the y row where the main ground surface begins
 *   ops           ordered drawing commands; later ops overwrite earlier ones
 *
 * Design intent per stage (see docs/DESIGN.md for the full rationale):
 *   1 Ashen Rampart  – teaches move/jump/bolt, ends by granting Void Dash
 *   2 Glowwood       – verticality + light management, boss: Hollow Warden
 *   3 Sunken Cistern – water/currents, darkness drain, armoured foes
 *   4 Bell Tower     – ascent, moving hazards, wind, boss: The Bellwright
 *   5 Crown Spire    – gauntlet of everything, boss: Aurel, the Unlit Crown
 */

import { TILE, ENEMY_LETTERS } from './tilemap.js';
import { REGION_LEVELS } from './regions.js';
import { RNG, clamp } from '../core/util.js';

/* =============================================================== builder */

function makeBuilder(W, H) {
  const grid = Array.from({ length: H }, () => new Array(W).fill(' '));
  const put = (x, y, ch) => {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi >= 0 && xi < W && yi >= 0 && yi < H) grid[yi][xi] = ch;
  };
  const rect = (x, y, w, h, ch) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, ch);
  };
  const line = (x1, y1, x2, y2, ch) => {
    let x = Math.round(x1), y = Math.round(y1);
    const ex = Math.round(x2), ey = Math.round(y2);
    const dx = Math.abs(ex - x), dy = -Math.abs(ey - y);
    const sx = x < ex ? 1 : -1, sy = y < ey ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 4096; guard++) {
      put(x, y, ch);
      if (x === ex && y === ey) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  };
  return { grid, put, rect, line, secretRooms: [] };
}

function applyOp(op, b, W, H, level) {
  switch (op.o) {
    case 'floor':
      b.rect(op.x, op.top, op.w, H - op.top, op.ch || '#');
      break;
    case 'ceil':
      b.rect(op.x, op.y ?? 0, op.w, op.depth ?? 2, op.ch || '#');
      break;
    case 'box':
      b.rect(op.x, op.y, op.w, op.h, op.ch || '#');
      break;
    case 'plat':
      b.rect(op.x, op.y, op.w, 1, '=');
      break;
    case 'crumble':
      b.rect(op.x, op.y, op.w, op.h || 1, ':');
      break;
    case 'spikes':
      b.rect(op.x, op.y, op.w, op.h || 1, op.dir === 'down' ? 'v' : '^');
      break;
    case 'water':
      b.rect(op.x, op.y, op.w, op.h, '~');
      break;
    case 'clear': {
      b.rect(op.x, op.y, op.w, op.h, ' ');
      break;
    }
    case 'secretRoom': {
      // غرفة سرية هندسية تحت الأرضية: مدخلها أرضية وهمية (F) تُرسم كحجر
      // ولا تصدّ الحركة، وداخلها مخبأ وجمرات ومنصات خروج تعيدك للأعلى.
      const ft = op.floorTop, x = op.x, w = op.w || 8;
      // جدران جانبية وقاع صلب وسقف، ثم نحت الداخل.
      b.rect(x, ft, 1, H - ft, '#');
      b.rect(x + w - 1, ft, 1, H - ft, '#');
      b.rect(x, H - 1, w, 1, '#');
      b.rect(x, ft, w, 1, '#');
      b.rect(x + 1, ft + 1, w - 2, H - ft - 2, ' ');
      // المدخل الوهمي في السقف (بلاطتان) فوق منصات الخروج.
      b.put(x + 3, ft, 'F');
      b.put(x + 4, ft, 'F');
      // منصتا خروج متدرجتان (قفزة واحدة لكل درجة). في المراحل الضحلة
      // (عمق 4: البرج والقمة) المنصة السفلية تقع في قاع الخريطة، فتُحذف
      // ويبقى القاع صلبًا — وإلا أسقطك النزول عبرها خارج العالم، والمنصة
      // العلوية وحدها تكفي قفزة من القاع.
      if (ft + 3 < H - 1) b.rect(x + 4, ft + 3, 2, 1, '=');
      b.rect(x + 2, ft + 1, 2, 1, '=');
      // المكافأة: مخبأ سري + جمرات.
      b.put(x + w - 2, H - 2, 'c');
      b.put(x + 1, H - 2, 'o');
      b.put(x + 2, H - 2, 'o');
      b.secretRooms.push({ x, y: ft, w, h: H - ft, entranceX: x + 3, cacheX: x + w - 2, cacheY: H - 2 });
      break;
    }
    case 'darkzones':
      // Pure metadata region — collected by parseLevel, nothing to draw in the grid.
      break;
    case 'clearCol': {
      for (let i = 0; i < op.w; i++) for (let y = op.y; y < H; y++) b.put(op.x + i, y, ' ');
      break;
    }
    case 'spawn':
      b.put(op.x, op.y, op.ch);
      break;
    case 'motes': {
      const step = op.step || 2;
      const n = op.count || Math.floor(op.w / step);
      for (let i = 0; i < n; i++) {
        const y = op.arc ? op.y - Math.round(Math.sin((i / Math.max(1, n - 1)) * Math.PI) * (op.arc || 0)) : op.y;
        b.put(op.x + i * step, y, 'o');
      }
      break;
    }
    case 'bloom': b.put(op.x, op.y, '*'); break;
    case 'checkpoint': b.put(op.x, op.y, 'C'); break;
    case 'cache': b.put(op.x, op.y, 'c'); break;
    case 'orb': b.put(op.x, op.y, 'A'); break;
    case 'portal': b.put(op.x, op.y, 'P'); break;
    case 'boss': b.put(op.x, op.y, 'B'); break;
    case 'heal': b.put(op.x, op.y, '!'); break;
    case 'updraft': b.put(op.x, op.y, 'R'); break;
    case 'line': b.line(op.x1, op.y1, op.x2, op.y2, op.ch || '#'); break;
    case 'enemy':
      b.put(op.x, op.y, op.ch);
      break;
    case 'stair': {
      // Ascending/descending staircase of blocks.
      for (let i = 0; i < op.steps; i++) {
        const x = op.x + i * (op.dir || 1);
        const y = op.y - i;
        b.rect(x, y, 1, H - y, op.ch || '#');
      }
      break;
    }
    default:
      throw new Error(`Unknown level op "${op.o}" in "${level.id}"`);
  }
}

/** Build a level definition into { rows, spawns, ... } ready for runtime. */
export function buildLevel(def) {
  const W = def.width, H = def.height;
  const b = makeBuilder(W, H);
  for (const op of def.ops) applyOp(op, b, W, H, def);
  const rows = b.grid.map((r) => r.join(''));

  // Structured objects that need parameters beyond a single character.
  const objects = {
    secretRooms: b.secretRooms,
    platforms: [],
    saws: [],
    updrafts: [],
    windZones: [],
    darkZones: [],
    gates: [],
    ...(def.objects || {}),
  };
  // Updraft markers become real zones (columns of rising air).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Only the top tile of a vertical run creates a zone; otherwise
      // every tile in the column creates a progressively overlapping zone.
      if (rows[y][x] === 'R' && (y === 0 || rows[y - 1][x] !== 'R')) {
        let h = 1;
        while (y + h < H && rows[y + h][x] === 'R') h++;
        objects.updrafts.push({
          x: x * TILE + TILE / 2, y: y * TILE, w: TILE, h: h * TILE,
          force: def.updraftForce || 300,
        });
      }
    }
  }
  // De-duplicate overlapping updraft runs (a run taller than 1 yields repeats).
  objects.updrafts = dedupeUpdrafts(objects.updrafts);
  return { rows, objects };
}

function dedupeUpdrafts(list) {
  const out = [];
  const seen = new Set();
  for (const u of list) {
    const k = `${u.x},${u.y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(u);
  }
  return out;
}

/* =========================================================== stage data */

/** Shorthand helpers keep the op lists readable. */
const F = (x, w, top, ch) => ({ o: 'floor', x, w, top, ch });
const BOX = (x, y, w, h, ch) => ({ o: 'box', x, y, w, h, ch });
const PLAT = (x, y, w) => ({ o: 'plat', x, y, w });
const CLEAR = (x, y, w, h) => ({ o: 'clear', x, y, w, h });
const SPK = (x, y, w, dir) => ({ o: 'spikes', x, y, w, dir });
const E = (x, y, ch) => ({ o: 'spawn', x, y, ch });

export const LEVELS = [
  /* ------------------------------------------------------------------ 1 */
  {
    id: 'ashen',
    index: 0,
    name: 'Ashen Rampart',
    subtitle: 'The last wall of a burnt sky',
    biome: 'ashen',
    width: 128,
    height: 22,
    floorTop: 16,
    parMs: 82000,
    targetMotes: 46,
    ability: null,
    secrets: 2, // مخبأ ظاهر + مخبأ الغرفة السرية تحت الأرضية
    hint: 'Move with A / D · Jump with SPACE · Attack with LEFT CLICK',
    ops: [
      F(0, 128, 16),

      // --- opening plaza: a safe place to learn the controls
      E(2, 15, 'C'),
      E(5, 15, '@'),
      { o: 'motes', x: 8, y: 15, step: 2, count: 4 },
      { o: 'bloom', x: 16, y: 15 },
      BOX(13, 12, 2, 1), // small step to test the jump arc

      // --- first gap: 4 tiles wide, teach the jump
      CLEAR(20, 16, 4, 6),
      SPK(20, 20, 4),

      E(27, 15, '1'),
      { o: 'motes', x: 29, y: 13, step: 2, count: 3, arc: 2 },
      PLAT(33, 12, 3),
      { o: 'motes', x: 33, y: 11, step: 1, count: 3 },

      // --- crumbling bridge over spikes
      CLEAR(38, 14, 9, 8),
      { o: 'crumble', x: 38, y: 14, w: 9 },
      SPK(38, 20, 9),
      { o: 'motes', x: 39, y: 13, step: 2, count: 4 },

      E(50, 15, '1'),
      E(56, 15, '1'),
      { o: 'bloom', x: 59, y: 15 },

      // --- stepped plateau with ceiling spikes
      BOX(62, 13, 12, 9),
      BOX(62, 6, 12, 2),
      SPK(64, 8, 3, 'down'),
      E(67, 12, '1'),
      { o: 'motes', x: 64, y: 12, step: 2, count: 4 },
      { o: 'checkpoint', x: 71, y: 12 },

      // --- gap crossing on one-way platforms
      CLEAR(74, 16, 7, 6),
      PLAT(75, 13, 3),
      PLAT(80, 11, 3),
      { o: 'motes', x: 75, y: 12, step: 1, count: 3 },

      // --- pursuit: first Shade Hound
      E(88, 15, '2'),
      { o: 'motes', x: 90, y: 15, step: 2, count: 3 },
      { o: 'bloom', x: 94, y: 15 },

      // --- vertical climb with a flyer
      PLAT(97, 13, 3),
      PLAT(101, 10, 3),
      PLAT(105, 13, 3),
      E(101, 7, '3'),
      { o: 'motes', x: 101, y: 9, step: 1, count: 3 },

      // --- secret 1: alcove behind spikes
      CLEAR(108, 12, 6, 5),
      BOX(107, 11, 8, 1),
      SPK(110, 15, 2),
      { o: 'cache', x: 115, y: 15 },

      // --- finale
      E(118, 15, '2'),
      E(122, 15, '1'),
      { o: 'bloom', x: 119, y: 15 },
      { o: 'portal', x: 126, y: 15 },
      { o: 'motes', x: 120, y: 13, step: 1, count: 3 },

      // --- secret room: fake-floor vault under the flyer climb
      { o: 'secretRoom', x: 95, floorTop: 16, w: 8 },
    ],
  },

  /* ------------------------------------------------------------------ 2 */
  {
    id: 'glow',
    index: 1,
    name: 'Glowwood',
    subtitle: 'Where the light grew roots',
    biome: 'glow',
    width: 132,
    height: 24,
    floorTop: 18,
    parMs: 96000,
    targetMotes: 52,
    ability: 'nova',
    bossId: 'warden',
    secrets: 2, // مخبأ ظاهر + مخبأ الغرفة السرية تحت الأرضية
    hint: 'Glowblooms restore your Ember — stand in their light',
    ops: [
      F(0, 132, 18),

      E(3, 17, 'C'),
      E(6, 17, '@'),
      { o: 'bloom', x: 10, y: 17 },
      { o: 'motes', x: 7, y: 17, step: 2, count: 4 },
      E(14, 17, '1'),

      // --- canopy ascent: alternating one-way platforms
      PLAT(18, 15, 4),
      PLAT(25, 12, 4),
      PLAT(32, 15, 4),
      PLAT(39, 12, 4),
      E(27, 10, '3'),
      E(41, 9, '3'),
      { o: 'motes', x: 18, y: 14, step: 2, count: 2 },
      { o: 'motes', x: 25, y: 11, step: 2, count: 2 },
      { o: 'bloom', x: 35, y: 15 },

      // --- thorn ravine
      CLEAR(46, 17, 8, 7),
      SPK(46, 22, 8),
      { o: 'crumble', x: 46, y: 15, w: 8 },
      { o: 'motes', x: 47, y: 14, step: 2, count: 4 },

      E(58, 17, '2'),
      BOX(56, 8, 10, 2),
      SPK(58, 10, 4, 'down'),
      { o: 'checkpoint', x: 62, y: 17 },

      // --- bloom chamber: heavy ember management under a dark canopy
      BOX(68, 6, 20, 3),
      { o: 'bloom', x: 71, y: 17 },
      { o: 'bloom', x: 78, y: 17 },
      { o: 'bloom', x: 85, y: 17 },
      E(74, 17, '1'),
      E(80, 17, '1'),
      E(86, 17, '2'),
      { o: 'darkzones', x: 68, y: 9, w: 20, h: 9 },
      { o: 'motes', x: 70, y: 15, step: 3, count: 6 },

      // --- secret 2: high bough
      // درجات بفارق 3 بلاطات (أقصى قفزة ~3.1) حتى يكون المخبأ قابلًا
      // للوصول في مرحلته نفسها دون قفزة مزدوجة لاحقة.
      PLAT(92, 15, 3),
      PLAT(96, 12, 3),
      PLAT(100, 9, 3),
      { o: 'cache', x: 100, y: 8 },
      { o: 'motes', x: 96, y: 11, step: 1, count: 3 },

      // --- descent into the Warden's clearing
      CLEAR(104, 15, 4, 10),
      PLAT(105, 12, 2),
      E(110, 17, '2'),
      { o: 'bloom', x: 108, y: 17 },
      { o: 'checkpoint', x: 112, y: 17 },
      { o: 'motes', x: 114, y: 15, step: 2, count: 3 },
      { o: 'heal', x: 115, y: 17 },

      // --- boss clearing (walls so the fight is contained)
      CLEAR(118, 8, 14, 16),
      F(118, 14, 18),
      BOX(118, 4, 14, 2),
      { o: 'boss', x: 128, y: 17 },
      { o: 'orb', x: 120, y: 15 },

      // --- secret room: fake-floor vault under the canopy ascent
      { o: 'secretRoom', x: 30, floorTop: 18, w: 8 },
    ],
  },

  /* ------------------------------------------------------------------ 3 */
  {
    id: 'cistern',
    index: 2,
    name: 'Sunken Cistern',
    subtitle: 'Drowned halls, patient water',
    biome: 'cistern',
    width: 138,
    height: 24,
    floorTop: 18,
    parMs: 108000,
    targetMotes: 56,
    ability: 'dash',
    secrets: 2, // مخبأ ظاهر + مخبأ الغرفة السرية تحت الأرضية
    hint: 'Gloom Stalkers shrug off bolts — pierce them with the Void Dash',
    ops: [
      F(0, 138, 18),

      E(3, 17, 'C'),
      E(6, 17, '@'),
      { o: 'motes', x: 8, y: 17, step: 2, count: 4 },
      E(13, 17, '1'),
      { o: 'bloom', x: 16, y: 17 },

      // --- first flooded basin
      CLEAR(20, 15, 12, 9),
      { o: 'water', x: 20, y: 17, w: 12, h: 7 },
      E(26, 19, '5'),
      { o: 'motes', x: 21, y: 16, step: 2, count: 5 },
      BOX(18, 14, 2, 4),
      BOX(32, 14, 2, 4),

      // --- armoured introduction: a Stalker in a corridor
      BOX(36, 10, 16, 2),
      BOX(36, 17, 16, 2), // low ceiling forces close quarters
      E(43, 15, '4'),
      { o: 'motes', x: 38, y: 15, step: 2, count: 4 },
      { o: 'checkpoint', x: 50, y: 15 },

      // --- current channel: updrafts + water
      CLEAR(54, 12, 14, 12),
      { o: 'water', x: 54, y: 18, w: 14, h: 6 },
      { o: 'updraft', x: 58, y: 12 },
      { o: 'updraft', x: 58, y: 13 },
      { o: 'updraft', x: 58, y: 14 },
      { o: 'updraft', x: 58, y: 15 },
      { o: 'updraft', x: 58, y: 16 },
      { o: 'updraft', x: 58, y: 17 },
      E(64, 19, '5'),
      PLAT(52, 11, 3),
      PLAT(62, 9, 4),
      { o: 'motes', x: 62, y: 8, step: 2, count: 3 },

      // --- dark gallery (ember drains; blooms are islands of safety)
      BOX(70, 6, 22, 2),
      { o: 'darkzones', x: 70, y: 8, w: 22, h: 10 },
      { o: 'bloom', x: 73, y: 17 },
      { o: 'bloom', x: 82, y: 17 },
      { o: 'bloom', x: 89, y: 17 },
      E(76, 17, '4'),
      E(85, 17, '1'),
      E(88, 17, '2'),
      { o: 'motes', x: 71, y: 15, step: 3, count: 7 },

      // --- secret 3: submerged vault
      CLEAR(96, 14, 8, 10),
      { o: 'water', x: 96, y: 16, w: 8, h: 8 },
      { o: 'cache', x: 100, y: 22 },
      E(99, 20, '5'),
      { o: 'motes', x: 97, y: 18, step: 2, count: 3 },

      // --- bridge of crumbling stone over a deep shaft
      CLEAR(108, 16, 12, 8),
      { o: 'crumble', x: 108, y: 16, w: 12 },
      SPK(108, 23, 12),
      { o: 'motes', x: 109, y: 15, step: 2, count: 5 },
      E(116, 15, '3'),
      { o: 'checkpoint', x: 105, y: 15 },

      // --- exit gallery
      E(124, 17, '4'),
      E(128, 17, '1'),
      { o: 'bloom', x: 122, y: 17 },
      { o: 'heal', x: 132, y: 17 },
      { o: 'orb', x: 34, y: 15 },
      { o: 'portal', x: 134, y: 17 },

      // --- secret room: fake-floor vault under the dark gallery
      { o: 'secretRoom', x: 77, floorTop: 18, w: 8 },
    ],
  },

  /* ------------------------------------------------------------------ 4 */
  {
    id: 'tower',
    index: 3,
    name: 'Bell Tower',
    subtitle: 'Climb where the ropes still swing',
    biome: 'tower',
    width: 144,
    height: 26,
    floorTop: 22,
    parMs: 124000,
    targetMotes: 60,
    ability: 'wings',
    bossId: 'bellwright',
    secrets: 2, // مخبأ ظاهر + مخبأ الغرفة السرية تحت الأرضية
    hint: 'Find the Double Jump relic to reach higher paths',
    ops: [
      F(0, 144, 22),

      E(3, 21, 'C'),
      E(6, 21, '@'),
      { o: 'motes', x: 8, y: 21, step: 2, count: 4 },
      E(14, 21, '1'),
      { o: 'bloom', x: 17, y: 21 },

      // --- the ascent begins: switchback platforms
      PLAT(21, 19, 4),
      PLAT(28, 16, 4),
      PLAT(35, 13, 4),
      PLAT(42, 16, 4),
      PLAT(49, 13, 4),
      { o: 'motes', x: 21, y: 18, step: 2, count: 2 },
      { o: 'motes', x: 35, y: 12, step: 2, count: 2 },
      E(30, 14, '3'),
      E(51, 11, '3'),
      { o: 'checkpoint', x: 47, y: 12 },

      // --- bell gallery with a wraith and a wind gap
      BOX(56, 8, 18, 2),
      E(62, 20, '6'),
      E(70, 20, '1'),
      { o: 'bloom', x: 60, y: 21 },
      CLEAR(58, 21, 4, 5),
      PLAT(57, 19, 4),
      PLAT(66, 19, 4),
      { o: 'motes', x: 60, y: 18, step: 2, count: 4 },

      // --- updraft shaft
      CLEAR(76, 6, 8, 20),
      { o: 'updraft', x: 79, y: 10 },
      { o: 'updraft', x: 79, y: 11 },
      { o: 'updraft', x: 79, y: 12 },
      { o: 'updraft', x: 79, y: 13 },
      { o: 'updraft', x: 79, y: 14 },
      { o: 'updraft', x: 79, y: 15 },
      { o: 'updraft', x: 79, y: 16 },
      { o: 'updraft', x: 79, y: 17 },
      { o: 'updraft', x: 79, y: 18 },
      { o: 'motes', x: 79, y: 12, step: 2, count: 4 },
      BOX(84, 6, 16, 2),
      PLAT(84, 10, 4),
      PLAT(90, 13, 4),
      PLAT(96, 10, 4),

      // --- secret 4: behind the wrecked belfry
      BOX(104, 8, 12, 2),
      SPK(107, 17, 4, 'down'),
      BOX(104, 18, 12, 2),
      { o: 'cache', x: 111, y: 21 },
      E(108, 21, '6'),
      { o: 'motes', x: 105, y: 20, step: 2, count: 3 },

      // --- descent into the ringing hall
      CLEAR(118, 18, 4, 8),
      PLAT(119, 16, 2),
      { o: 'checkpoint', x: 122, y: 21 },
      { o: 'bloom', x: 124, y: 21 },
      { o: 'heal', x: 126, y: 21 },
      E(130, 21, '2'),

      // --- boss hall
      CLEAR(132, 10, 12, 16),
      F(132, 12, 22),
      BOX(132, 5, 12, 2),
      { o: 'boss', x: 140, y: 21 },
      { o: 'orb', x: 52, y: 12 },

      // --- secret room: fake-floor vault under the switchback ascent
      { o: 'secretRoom', x: 30, floorTop: 22, w: 8 },
    ],
    objects: {
      saws: [
        { x: 26 * TILE, y: 12 * TILE, r: 22, spin: 2.2, path: { axis: 'x', range: 70, speed: 0.9, phase: 0 } },
        { x: 46 * TILE, y: 10 * TILE, r: 22, spin: -2.6, path: { axis: 'y', range: 80, speed: 0.7, phase: 1.6 } },
        { x: 92 * TILE, y: 8 * TILE, r: 26, spin: 2.9, path: { axis: 'x', range: 130, speed: 0.6, phase: 0.8 } },
        { x: 120 * TILE, y: 14 * TILE, r: 22, spin: -3.4, path: { axis: 'x', range: 60, speed: 1.1, phase: 0.4 } },
      ],
      platforms: [
        { x: 24 * TILE, y: 17 * TILE, w: 3 * TILE, h: 10, axis: 'y', range: 3 * TILE, speed: 0.55, phase: 0, biome: 'tower' },
        { x: 38 * TILE, y: 15 * TILE, w: 3 * TILE, h: 10, axis: 'x', range: 4 * TILE, speed: 0.45, phase: 1.2, biome: 'tower' },
        { x: 86 * TILE, y: 16 * TILE, w: 3 * TILE, h: 10, axis: 'y', range: 4 * TILE, speed: 0.5, phase: 2.1, biome: 'tower' },
        { x: 113 * TILE, y: 15 * TILE, w: 3 * TILE, h: 10, axis: 'x', range: 5 * TILE, speed: 0.4, phase: 0.7, biome: 'tower' },
      ],
      windZones: [
        { x: 56 * TILE, y: 12 * TILE, w: 18 * TILE, h: 10 * TILE, force: -60, gust: 140, period: 5.0 },
      ],
    },
  },

  /* ------------------------------------------------------------------ 5 */
  {
    id: 'spire',
    index: 4,
    name: 'Crown Spire',
    subtitle: 'The throne of the unlit crown',
    biome: 'spire',
    width: 150,
    height: 26,
    floorTop: 22,
    parMs: 140000,
    targetMotes: 64,
    ability: 'glide',
    bossId: 'aurel',
    secrets: 2, // مخبأ ظاهر + مخبأ الغرفة السرية تحت الأرضية
    hint: 'Master every power before facing the Unlit Crown',
    ops: [
      F(0, 150, 22),

      E(3, 21, 'C'),
      E(6, 21, '@'),
      { o: 'motes', x: 8, y: 21, step: 2, count: 4 },
      E(13, 21, '1'),
      E(16, 21, '2'),

      // --- gauntlet 1: crumbling run over nothing
      CLEAR(20, 20, 14, 6),
      { o: 'crumble', x: 20, y: 20, w: 14 },
      SPK(20, 25, 14),
      E(28, 19, '3'),
      { o: 'motes', x: 21, y: 19, step: 2, count: 6 },

      // --- gauntlet 2: armoured pair in a dark hall
      BOX(36, 4, 24, 2),
      { o: 'darkzones', x: 36, y: 6, w: 24, h: 14 },
      E(42, 21, '4'),
      E(52, 21, '4'),
      { o: 'bloom', x: 38, y: 21 },
      { o: 'bloom', x: 47, y: 21 },
      { o: 'bloom', x: 56, y: 21 },
      { o: 'checkpoint', x: 58, y: 21 },
      { o: 'motes', x: 38, y: 19, step: 3, count: 7 },

      // --- gauntlet 3: flooded switchbacks
      CLEAR(62, 14, 16, 12),
      { o: 'water', x: 62, y: 20, w: 16, h: 6 },
      E(66, 23, '5'),
      E(74, 23, '5'),
      PLAT(63, 17, 3),
      PLAT(70, 14, 3),
      PLAT(76, 17, 3),
      { o: 'motes', x: 70, y: 13, step: 1, count: 3 },

      // --- gauntlet 4: bell ascent with wraiths
      CLEAR(82, 6, 10, 20),
      { o: 'updraft', x: 86, y: 10 },
      { o: 'updraft', x: 86, y: 11 },
      { o: 'updraft', x: 86, y: 12 },
      { o: 'updraft', x: 86, y: 13 },
      { o: 'updraft', x: 86, y: 14 },
      { o: 'updraft', x: 86, y: 15 },
      { o: 'updraft', x: 86, y: 16 },
      { o: 'updraft', x: 86, y: 17 },
      { o: 'updraft', x: 86, y: 18 },
      E(84, 12, '6'),
      E(90, 16, '3'),
      PLAT(83, 9, 3),
      PLAT(89, 7, 3),
      { o: 'motes', x: 83, y: 8, step: 2, count: 3 },

      // --- gauntlet 5: the long crumbling causeway
      CLEAR(94, 20, 18, 6),
      { o: 'crumble', x: 94, y: 20, w: 18 },
      SPK(94, 25, 18),
      E(100, 19, '2'),
      E(108, 19, '2'),
      PLAT(97, 17, 2),
      PLAT(104, 17, 2),
      { o: 'motes', x: 95, y: 19, step: 2, count: 8 },
      { o: 'checkpoint', x: 92, y: 21 },
      { o: 'heal', x: 93, y: 21 },

      // --- secret 5: the hollow reliquary
      CLEAR(114, 16, 8, 10),
      { o: 'water', x: 114, y: 20, w: 8, h: 6 },
      { o: 'cache', x: 118, y: 24 },
      E(117, 22, '5'),
      PLAT(115, 17, 3),
      { o: 'motes', x: 115, y: 16, step: 1, count: 3 },

      // --- approach to the crown
      E(126, 21, '6'),
      E(130, 21, '4'),
      { o: 'bloom', x: 123, y: 21 },
      { o: 'bloom', x: 128, y: 21 },
      { o: 'checkpoint', x: 132, y: 21 },
      { o: 'motes', x: 133, y: 19, step: 2, count: 4 },
      { o: 'orb', x: 137, y: 19 },
      { o: 'boss', x: 145, y: 21 },
      { o: 'heal', x: 135, y: 21 },

      // --- secret room: fake-floor vault under the dark hall
      { o: 'secretRoom', x: 45, floorTop: 22, w: 8 },
    ],
    objects: {
      saws: [
        { x: 40 * TILE, y: 12 * TILE, r: 24, spin: 2.6, path: { axis: 'x', range: 120, speed: 0.7, phase: 0 } },
        { x: 72 * TILE, y: 11 * TILE, r: 24, spin: -2.9, path: { axis: 'y', range: 90, speed: 0.75, phase: 1.0 } },
        { x: 122 * TILE, y: 16 * TILE, r: 26, spin: 3.2, path: { axis: 'x', range: 90, speed: 0.85, phase: 2.2 } },
        { x: 138 * TILE, y: 14 * TILE, r: 22, spin: -2.2, path: { axis: 'y', range: 70, speed: 0.9, phase: 0.5 } },
      ],
      platforms: [
        { x: 30 * TILE, y: 18 * TILE, w: 3 * TILE, h: 10, axis: 'x', range: 5 * TILE, speed: 0.5, phase: 0, biome: 'spire' },
        { x: 66 * TILE, y: 16 * TILE, w: 3 * TILE, h: 10, axis: 'y', range: 4 * TILE, speed: 0.6, phase: 1.4, biome: 'spire' },
        { x: 110 * TILE, y: 18 * TILE, w: 3 * TILE, h: 10, axis: 'x', range: 5 * TILE, speed: 0.45, phase: 2.0, biome: 'spire' },
      ],
    },
  },
];

/* ==================================================== region expansion */
/*
 * The five hand-authored stages above stay first. The twelve
 * expansion regions (world/regions.js) append 48 generated stages after
 * them (indices 5..52), so LEVELS remains the single list menu/play/save
 * read. Region biomes, tile palettes and Arabic stage names are registered
 * by regions.js on import.
 */
LEVELS.push(...REGION_LEVELS);

/* ======================================================== runtime parsing */

/**
 * Convert a built level into runtime objects. Enemy patrol ranges and prop
 * grounding are derived from the grid so the authored ops stay terse.
 *
 * @param {object} def entry of LEVELS
 * @returns {{def, rows, map data...}}  consumed by PlayScene
 */
export function parseLevel(def) {
  const built = buildLevel(def);
  const map = built.rows;
  const W = def.width, H = def.height;

  /** Lookup tile char at grid coords in the raw rows. */
  const at = (x, y) => (x < 0 || x >= W || y < 0 || y >= H) ? '#' : map[y][x];
  const isStandable = (x, y) => at(x, y + 1) === '#' || at(x, y + 1) === 'X' || at(x, y + 1) === '=' || at(x, y + 1) === ':';

  const entities = [];
  const props = [];
  const triggers = [];
  let playerSpawn = { x: 3 * TILE, y: 10 * TILE };
  let portal = null;
  let abilityOrb = null;
  let checkpointSpawns = [];
  let caches = [];
  let bossTrigger = null;
  let moteCount = 0;

  const rng = new RNG(def.index * 977 + 13);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = at(x, y);
      const px = x * TILE + TILE / 2;
      const py = y * TILE + TILE / 2;
      if (ch === '@') {
        // Player coordinates are the body centre. When the marker sits one
        // tile above solid ground, align the 24px body exactly on the surface
        // instead of spawning it four pixels inside the floor.
        playerSpawn = { x: px, y: isStandable(x, y) ? (y + 1) * TILE - 12 : py };
      } else if (ch === 'o') {
        props.push({ kind: 'mote', x: px, y: py, seed: rng.next(), taken: false });
        moteCount++;
      } else if (ch === '*') {
        props.push({ kind: 'bloom', x: px, y: py, seed: rng.next(), open01: 1 });
      } else if (ch === 'C') {
        checkpointSpawns.push({ x: px, y: py, index: checkpointSpawns.length, lit: false });
      } else if (ch === 'c') {
        caches.push({ kind: 'cache', x: px, y: py, seed: rng.next(), opened: false });
      } else if (ch === 'A') {
        abilityOrb = { x: px, y: py, icon: def.ability || 'nova', taken: false, seed: rng.next() };
      } else if (ch === 'P') {
        portal = { x: px, y: py - 6, active: false };
      } else if (ch === 'B') {
        bossTrigger = { x: px, y: py, fired: false };
      } else if (ch === '!') {
        props.push({ kind: 'heal', x: px, y: py, seed: rng.next(), used: false });
      } else if (ch >= '1' && ch <= '6') {
        const kind = ENEMY_LETTERS[ch];
        const patrol = derivePatrol(at, x, y, W, H, kind);
        entities.push({
          kind,
          x: px,
          y: py - 2,
          spawn: { x: px, y: py - 2 },
          patrol,
          seed: rng.next(),
          waterBound: kind === 'eel',
        });
      }
    }
  }

  // Dark zones and other parameterised regions come from ops that need floats.
  const darkZones = [];
  for (const op of def.ops) {
    if (op.o === 'darkzones') {
      darkZones.push({
        x: op.x * TILE, y: op.y * TILE, w: op.w * TILE, h: op.h * TILE,
        drain: def.darkDrain ?? 4.2,
      });
    }
  }

  // Attach validation: a level must be completable in principle.
  const warnings = [];
  if (!portal) warnings.push(`${def.id}: no portal placed`);
  if (checkpointSpawns.length === 0) warnings.push(`${def.id}: no checkpoint placed`);

  return {
    def,
    rows: map,
    width: W,
    height: H,
    pixelWidth: W * TILE,
    pixelHeight: H * TILE,
    spawns: { player: playerSpawn },
    enemies: entities,
    props,
    caches,
    checkpointSpawns,
    abilityOrb,
    portal,
    bossTrigger,
    darkZones,
    objects: built.objects,
    moteCount,
    warnings,
  };
}

/** Walk left/right from a spawn to find the ledge-limited patrol span. */
function derivePatrol(at, cx, cy, W, H, kind) {
  const standable = (x) => {
    const below = (x < 0 || x >= W || cy + 1 >= H) ? '#' : at(x, cy + 1);
    const blocked = (x < 0 || x >= W) ? true : (at(x, cy) === '#' || at(x, cy) === 'X');
    return (below === '#' || below === 'X' || below === '=' || below === ':') && !blocked;
  };
  if (kind === 'moth' || kind === 'wraith') {
    return { left: Math.max(0, (cx - 6) * TILE), right: Math.min(W * TILE, (cx + 6) * TILE), aerial: true };
  }
  if (kind === 'eel') {
    let left = cx, right = cx;
    while (left > 1 && at(left - 1, cy) === '~') left--;
    while (right < W - 2 && at(right + 1, cy) === '~') right++;
    return { left: left * TILE, right: (right + 1) * TILE, aerial: true };
  }
  let left = cx, right = cx;
  let guard = 0;
  while (right + 1 < W && standable(right + 1) && guard++ < 60) right++;
  guard = 0;
  while (left - 1 >= 0 && standable(left - 1) && guard++ < 60) left--;
  return { left: left * TILE, right: (right + 1) * TILE, aerial: false };
}

export function getLevel(index) {
  return LEVELS[clamp(index, 0, LEVELS.length - 1)];
}

export function getLevelById(id) {
  return LEVELS.find((l) => l.id === id) || null;
}

export const STAGE_COUNT = LEVELS.length;

/** Renders a level to a plain-text block useful for debugging/QA. */
export function levelToAscii(def) {
  const { rows } = buildLevel(def);
  const ruler = '    ' + Array.from({ length: def.width }, (_, i) => (i % 10 === 0 ? String(Math.floor(i / 10) % 10) : ' ')).join('');
  const lines = [ruler];
  rows.forEach((r, i) => lines.push(String(i).padStart(3, ' ') + ' ' + r));
  return lines.join('\n');
}

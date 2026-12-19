/**
 * LUMENFALL :: render/art.js
 * All character, creature, prop and tile art is drawn procedurally with Canvas
 * 2D vector calls. No bitmap atlases are shipped, which means:
 *   • the art scales to any resolution without pixelation,
 *   • animation can be driven by continuous parameters (lean, squash, sway)
 *     which produces far smoother motion than frame swapping,
 *   • there are no missing-asset / placeholder-texture failure modes.
 *
 * Conventions
 *   • Every "actor" draw function renders in LOCAL SPACE with (0,0) at the
 *     actor's centre of mass; the caller applies translate/scale.
 *   • `t` is absolute time in seconds, `ph` is a normalised animation phase.
 */

import { TAU, clamp, lerp, rgba, mixHex, easeOutBack, easeInOutSine } from '../core/util.js';
import { getSkin } from '../core/skins.js';

/* ============================================================== primitives */

/** Rounded-rectangle path (no fill). */
export function rrPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x, y + rr);
  ctx.closePath();
}

export function fillRR(ctx, x, y, w, h, r, color) {
  rrPath(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

export function strokeRR(ctx, x, y, w, h, r, color, lw = 1) {
  rrPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
}

/** Filled ellipse path. */
export function fillEllipse(ctx, x, y, rx, ry, color, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rot, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

/** A tapered limb / cloak strand drawn as a stroked line with round caps. */
export function limb(ctx, x1, y1, x2, y2, w, color, taper = null) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  if (taper) {
    const mx = (x1 + x2) / 2 + taper.x, my = (y1 + y2) / 2 + taper.y;
    ctx.quadraticCurveTo(mx, my, x2, y2);
  } else {
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
}

/** Quadratic cloak / cloth shape between two edges with a bulge. */
export function cloth(ctx, ax, ay, bx, by, bulgeX, bulgeY, color) {
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.quadraticCurveTo((ax + bx) / 2 + bulgeX, (ay + by) / 2 + bulgeY, bx, by);
  ctx.quadraticCurveTo((ax + bx) / 2 + bulgeX * 0.4, (ay + by) / 2 + bulgeY * 0.4, ax, ay);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/* ----------------------------------------------------------------- glows */
const _glowCache = new Map();
function glowSprite(color) {
  let cv = _glowCache.get(color);
  if (cv) return cv;
  if (typeof document === 'undefined') return null;
  const S = 128;
  cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, withAlpha(color, 1));
  grad.addColorStop(0.28, withAlpha(color, 0.55));
  grad.addColorStop(0.62, withAlpha(color, 0.16));
  grad.addColorStop(1, withAlpha(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  _glowCache.set(color, cv);
  return cv;
}

/** Additive radial light. Cheap: one drawImage of a cached sprite. */
export function glow(ctx, x, y, r, color, alpha = 1, additive = true) {
  const cv = glowSprite(color);
  if (!cv) return;
  const prev = ctx.globalCompositeOperation;
  if (additive) ctx.globalCompositeOperation = 'lighter';
  const prevA = ctx.globalAlpha;
  ctx.globalAlpha = clamp(prevA * alpha, 0, 1);
  ctx.drawImage(cv, x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = prevA;
  ctx.globalCompositeOperation = prev;
}

const _alphaCache = new Map();
export function withAlpha(color, a) {
  const key = color + '|' + a;
  const hit = _alphaCache.get(key);
  if (hit) return hit;
  let out = color;
  if (typeof color === 'string' && color[0] === '#') {
    const h = color.slice(1);
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(full, 16);
    out = rgba((n >> 16) & 255, (n >> 8) & 255, n & 255, a);
  } else if (typeof color === 'string' && color.startsWith('rgb')) {
    const nums = color.replace(/[^0-9.,]/g, '').split(',').map(Number);
    out = rgba(nums[0] || 0, nums[1] || 0, nums[2] || 0, a);
  } else if (typeof color === 'string' && color.startsWith('hsl')) {
    out = color.replace(/\)\s*$/, `,${a})`).replace('hsl(', 'hsla(');
  }
  _alphaCache.set(key, out);
  return out;
}

/* ============================================================== palettes */

export const TILE_PALETTE = {
  ashen:   { top: '#7a6650', top2: '#9c8264', body: '#3a3128', body2: '#241e18', edge: '#b89a72', vein: '#ff8b3d', moss: '#6f5a34', water: '#2a4a5e' },
  glow:    { top: '#356b4e', top2: '#4d9169', body: '#1b3529', body2: '#0f2018', edge: '#79e3ae', vein: '#a9ffe0', moss: '#6ee7a8', water: '#1d5a56' },
  cistern: { top: '#2f5570', top2: '#417a9e', body: '#16283a', body2: '#0b1420', edge: '#78bcdd', vein: '#9ff3ff', moss: '#4a7d96', water: '#17405c' },
  tower:   { top: '#5f4e6b', top2: '#816691', body: '#2c2233', body2: '#181220', edge: '#c9a9e0', vein: '#ffd79a', moss: '#8a6f9e', water: '#26304a' },
  spire:   { top: '#41415a', top2: '#5d5d7c', body: '#1c1c28', body2: '#0e0e16', edge: '#9a9ac4', vein: '#c9a6ff', moss: '#4a4a66', water: '#1a1a2e' },
};

/** Actor palettes — kept together so the cast reads as one art direction. */
export const ACTOR_PALETTE = {
  cindra: { cloak: '#2b2b4d', cloakDark: '#1b1b33', cloakLight: '#3d3d6b', trim: '#e0a552', skin: '#e8c9a0', hood: '#242442', eye: '#ffe9a8', lantern: '#c78a3c', flame: '#ffc061', metal: '#9aa4c4' },
  cinderling: { body: '#3a2a26', core: '#ff7a29', glow: '#ffb347', eye: '#ffe9a8' },
  hound:  { body: '#1d1430', edge: '#3a2260', glow: '#b07aff', eye: '#ff5a8a' },
  moth:   { body: '#2e3350', wing: '#9ff3ff', glow: '#cff6ff', eye: '#ffffff' },
  stalker:{ body: '#241a33', plate: '#4a3a63', edge: '#8f7ab8', crack: '#9ff3ff', eye: '#c9a6ff' },
  eel:    { body: '#14303f', fin: '#3fa9d8', glow: '#9ff3ff', eye: '#ffe9a8' },
  wraith: { robe: '#241a3a', robe2: '#3b2c5c', glow: '#c9a6ff', bell: '#c78a3c', eye: '#ffffff' },
  warden: { stone: '#4a4438', stone2: '#2c2820', crack: '#ff8b3d', core: '#ffd79a', eye: '#ff5a1f' },
  bellwright: { robe: '#2a1f42', trim: '#c78a3c', glow: '#ffd79a', metal: '#a8a0c0' },
  aurel:  { body: '#141024', body2: '#08060f', crown: '#3a2f5c', star: '#ffffff', eye: '#c9a6ff', aura: '#9ff3ff' },
};

/* ================================================================ tiles */

/**
 * Draw a single tile.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} ch tile character
 * @param {number} px pixel x
 * @param {number} py pixel y
 * @param {number} S tile size
 * @param {string} biome biome key for palette
 * @param {number} variant deterministic 0..1 for surface jitter
 * @param {number} t absolute time
 */
export function drawTile(ctx, ch, px, py, S, biome, variant, t) {
  const P = TILE_PALETTE[biome] || TILE_PALETTE.ashen;
  switch (ch) {
    case '#': {
      ctx.fillStyle = P.body;
      ctx.fillRect(px, py, S, S);
      ctx.fillStyle = P.body2;
      ctx.fillRect(px + S * 0.12, py + S * 0.45, S * 0.76, S * 0.5);
      // Surface cap only where the tile above is empty — handled via variant flag.
      ctx.fillStyle = P.top;
      ctx.fillRect(px, py, S, S * 0.22);
      ctx.fillStyle = P.top2;
      ctx.fillRect(px, py, S, S * 0.09);
      // Deterministic grain.
      const gx = px + S * (0.2 + variant * 0.5);
      const gy = py + S * (0.5 + variant * 0.3);
      ctx.fillStyle = withAlpha(P.edge, 0.16);
      ctx.fillRect(gx, gy, S * 0.16, S * 0.08);
      if (variant > 0.86) {
        ctx.fillStyle = withAlpha(P.vein, 0.22);
        ctx.fillRect(px + S * 0.3, py + S * 0.3, S * 0.16, S * 0.4);
      }
      break;
    }
    case 'F': {
      // جدار وهمي: حجر كالعادة مع شقّ خفيف يلمّح للسر.
      ctx.fillStyle = P.body;
      ctx.fillRect(px, py, S, S);
      ctx.fillStyle = P.body2;
      ctx.fillRect(px + S * 0.12, py + S * 0.45, S * 0.76, S * 0.5);
      ctx.fillStyle = P.top;
      ctx.fillRect(px, py, S, S * 0.22);
      ctx.fillStyle = P.top2;
      ctx.fillRect(px, py, S, S * 0.09);
      ctx.strokeStyle = withAlpha(P.edge, 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + S * 0.3, py + S * 0.25);
      ctx.lineTo(px + S * 0.5, py + S * 0.55);
      ctx.lineTo(px + S * 0.42, py + S * 0.85);
      ctx.stroke();
      break;
    }
    case 'X': {
      // Reinforced / block wall variant: darker with metal banding.
      ctx.fillStyle = P.body2;
      ctx.fillRect(px, py, S, S);
      ctx.fillStyle = withAlpha(P.edge, 0.22);
      ctx.fillRect(px + 1, py + 1, S - 2, S - 2);
      ctx.fillStyle = P.body;
      ctx.fillRect(px + S * 0.16, py + S * 0.16, S * 0.68, S * 0.68);
      ctx.fillStyle = withAlpha(P.edge, 0.5);
      ctx.fillRect(px + S * 0.42, py + S * 0.3, S * 0.16, S * 0.4);
      break;
    }
    case '=': {
      // One-way platform: thin slab with a lit lip.
      ctx.fillStyle = P.body2;
      ctx.fillRect(px, py + S * 0.1, S, S * 0.3);
      ctx.fillStyle = P.top2;
      ctx.fillRect(px, py + S * 0.1, S, S * 0.1);
      ctx.fillStyle = withAlpha(P.edge, 0.55);
      ctx.fillRect(px, py + S * 0.38, S, S * 0.05);
      break;
    }
    case ':': {
      // Crumbling block — visibly fractured so the mechanic is readable.
      ctx.fillStyle = P.body;
      ctx.fillRect(px, py, S, S);
      ctx.fillStyle = P.body2;
      ctx.fillRect(px + S * 0.1, py + S * 0.5, S * 0.8, S * 0.45);
      ctx.strokeStyle = withAlpha('#000000', 0.45);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + S * 0.2, py);
      ctx.lineTo(px + S * 0.45, py + S * 0.5);
      ctx.lineTo(px + S * 0.3, py + S);
      ctx.moveTo(px + S * 0.7, py + S * 0.1);
      ctx.lineTo(px + S * 0.55, py + S * 0.6);
      ctx.lineTo(px + S * 0.8, py + S);
      ctx.stroke();
      ctx.fillStyle = withAlpha(P.top, 0.75);
      ctx.fillRect(px, py, S, S * 0.12);
      break;
    }
    case '^': {
      // Spikes.
      const n = 3;
      for (let i = 0; i < n; i++) {
        const w = S / n;
        const x = px + i * w;
        ctx.beginPath();
        ctx.moveTo(x, py + S);
        ctx.lineTo(x + w / 2, py + S * 0.12);
        ctx.lineTo(x + w, py + S);
        ctx.closePath();
        ctx.fillStyle = P.edge;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x + w * 0.55, py + S);
        ctx.lineTo(x + w * 0.8, py + S * 0.3);
        ctx.lineTo(x + w, py + S);
        ctx.closePath();
        ctx.fillStyle = withAlpha('#000', 0.28);
        ctx.fill();
      }
      ctx.fillStyle = withAlpha(P.vein, 0.3);
      ctx.fillRect(px, py + S * 0.9, S, S * 0.1);
      break;
    }
    case 'v': {
      // Ceiling spikes (pointing down).
      const n = 3;
      for (let i = 0; i < n; i++) {
        const w = S / n;
        const x = px + i * w;
        ctx.beginPath();
        ctx.moveTo(x, py);
        ctx.lineTo(x + w / 2, py + S * 0.88);
        ctx.lineTo(x + w, py);
        ctx.closePath();
        ctx.fillStyle = P.edge;
        ctx.fill();
      }
      break;
    }
    case '~': {
      // Water body with a moving surface highlight drawn by the caller layer.
      ctx.fillStyle = withAlpha(P.water, 0.5);
      ctx.fillRect(px, py, S, S);
      const wob = Math.sin(t * 1.6 + px * 0.05) * S * 0.04;
      ctx.fillStyle = withAlpha(P.vein, 0.10);
      ctx.fillRect(px, py + S * 0.1 + wob, S, S * 0.08);
      break;
    }
    default:
      break;
  }
}

/* =============================================================== actors */

/**
 * Cindra, the Sparkbearer — إعادة تصميم بصرية كاملة.
 *
 * سيلويت مقروء من بعيد: قبعة مدببة + شعر هارب + وشاح + عباءة ممزقة الحواف
 * + فانوس متأرجح، وكلها تتحرك بفيزياء خفيفة (Verlet strands) تستجيب
 * للسرعة والقفز والسقوط والاندفاع، فلا تتجمد الشخصية في أي حالة.
 *
 * الأداء: حالة المحاكاة تُحفظ مرة واحدة لكل ممثل في WeakMap بمصفوفات
 * Float32Array مسبقة التخصيص؛ لا تخصيصات (arrays/objects) داخل إطار الرسم.
 * التوهجات من sprites مخزنة (glow)، والألوان الشفافة من ذاكرة withAlpha.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} p player-like object (see entities/player.js)
 * @param {number} t absolute time (seconds)
 * @param {object|string} [skin] تعريف سكن من core/skins.js أو معرفه؛
 *   غيابه = p.skin إن وُجد، وإلا السكن الافتراضي. الاستدعاءات القديمة
 *   drawCindra(ctx, p, t) تعمل كما هي دون أي تغيير.
 */

/* ---- محاكاة خيوط العباءة/الشعر/الوشاح (Verlet، بلا تخصيص لكل إطار) ---- */
const _cindraSims = new WeakMap();
const _CAPE_STRANDS = 4, _CAPE_PTS = 6;   // عباءة: 4 خيوط × 6 نقاط
const _HAIR_STRANDS = 2, _HAIR_PTS = 5;   // شعر: خيطان
const _SCARF_PTS = 5;                     // ذيل الوشاح: خيط واحد

function _makeCindraSim() {
  const mk = (n) => new Float32Array(n * 2);
  return {
    cape: mk(_CAPE_STRANDS * _CAPE_PTS), capePrev: mk(_CAPE_STRANDS * _CAPE_PTS),
    hair: mk(_HAIR_STRANDS * _HAIR_PTS), hairPrev: mk(_HAIR_STRANDS * _HAIR_PTS),
    scarf: mk(_SCARF_PTS), scarfPrev: mk(_SCARF_PTS),
    lastT: -1, facing: 1, px: 0, py: 0, ready: false,
  };
}

/** وضع خيط في وضع الراحة المتدلي من مرساته (أول إطار/انتقال مفاجئ). */
function _restStrand(pos, prev, base, pts, ax, ay, seg) {
  for (let i = 0; i < pts; i++) {
    const o = (base + i) * 2;
    pos[o] = ax - i * seg * 0.32; pos[o + 1] = ay + i * seg * 0.95;
    prev[o] = pos[o]; prev[o + 1] = pos[o + 1];
  }
}

/**
 * خطوة Verlet لخيط واحد: جاذبية + رياح (من سرعة اللاعب/الحالة) +
 * اضطراب جيبي صغير، ثم قيد طول القطع من المرساة للخارج مرتين.
 */
function _stepStrand(pos, prev, base, pts, ax, ay, seg, dtF, grav, windX, windY, t, seed) {
  const damp = Math.pow(0.86, dtF);
  const acc = dtF * dtF;
  for (let i = 1; i < pts; i++) {
    const o = (base + i) * 2;
    const x = pos[o], y = pos[o + 1];
    const flutter = Math.sin(t * 7.3 + seed * 1.71 + i * 1.13) * 0.028 * i;
    pos[o] = x + (x - prev[o]) * damp + (windX + flutter) * acc;
    pos[o + 1] = y + (y - prev[o + 1]) * damp + (grav + windY) * acc;
    prev[o] = x; prev[o + 1] = y;
  }
  const a0 = base * 2;
  pos[a0] = ax; pos[a0 + 1] = ay; prev[a0] = ax; prev[a0 + 1] = ay;
  for (let iter = 0; iter < 2; iter++) {
    for (let i = 1; i < pts; i++) {
      const o = (base + i) * 2, q = o - 2;
      let dx = pos[o] - pos[q], dy = pos[o + 1] - pos[q + 1];
      const d = Math.sqrt(dx * dx + dy * dy) || 0.0001;
      const k = seg / d;
      pos[o] = pos[q] + dx * k; pos[o + 1] = pos[q + 1] + dy * k;
    }
  }
}

/** رسم خيط كخط متدرج السمك (شعر/وشاح) دون تخصيص. */
function _strokeStrand(ctx, pos, base, pts, w0, w1, color) {
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  for (let i = 1; i < pts; i++) {
    const o = (base + i) * 2, q = o - 2;
    ctx.lineWidth = lerp(w0, w1, (i - 1) / (pts - 1));
    ctx.beginPath();
    ctx.moveTo(pos[q], pos[q + 1]);
    ctx.lineTo(pos[o], pos[o + 1]);
    ctx.stroke();
  }
}

export function drawCindra(ctx, p, t, skin) {
  const skinDef = (skin && typeof skin === 'object' && skin.palette) ? skin
    : (typeof skin === 'string' ? getSkin(skin)
      : (p.skin && typeof p.skin === 'object' && p.skin.palette) ? p.skin
        : (typeof p.skin === 'string' ? getSkin(p.skin) : getSkin(null)));
  const C = skinDef.palette;
  const st = p.state || 'idle';
  const stT = p.stateTime || 0;
  const f = (p.facing ?? 1) >= 0 ? 1 : -1;
  const vx = p.vx || 0, vy = p.vy || 0;
  const fwdSpeed = vx * f;                       // سرعة للأمام في الفضاء المحلي
  const air = st === 'jump' || st === 'fall' || st === 'glide' || st === 'djump';
  // انزلاق الجدار يُشتق من الفيزياء (لا حالة منفصلة في player.js):
  const wallSide = (p.wallDir || 0) * f;         // +1 الجدار أمامها محليًا
  const sliding = st === 'slide' || (wallSide !== 0 && vy > 24 && !p.onGround
    && st !== 'dash' && st !== 'dead' && st !== 'hurt');
  const groundSlide = st === 'slide';
  const runPh = (p.animPhase || 0) * TAU;
  const ember = clamp(p.ember01 ?? 0.6, 0, 1);
  const umbra = (p.mode === 'umbra');
  const flame = umbra ? '#a98aff' : C.flame;
  const flameCore = umbra ? '#efe6ff' : C.flameCore;
  const eyeCol = umbra ? '#c9a6ff' : C.eye;
  const flick = 0.86 + 0.14 * Math.sin(t * 13.1) + 0.06 * Math.sin(t * 27.7);

  /* ---- وضعية الجسم: انضغاط/تمدد/ميل لكل حالة ---- */
  let sx = 1, sy = 1, ox = 0, oy = 0, rot = 0, alpha = 1;
  let bob = 0, lean = 0;
  if (st === 'idle') { bob = Math.sin(t * 2.1) * 0.55; lean = Math.sin(t * 1.05) * 0.02; }
  else if (st === 'run') { bob = -Math.abs(Math.sin(runPh)) * 1.15; lean = 0.15; }
  else if (st === 'land') {
    const e = easeOutBack(clamp(stT / 0.16, 0, 1), 2.2);
    sx = lerp(1.26, 1, e); sy = lerp(0.72, 1, e); oy = lerp(2.6, 0, e); lean = 0.1;
  } else if (st === 'jump' || st === 'djump') {
    const k = clamp(stT / 0.24, 0, 1);
    sx = 1 - 0.13 * Math.sin(k * Math.PI); sy = 1 + 0.15 * Math.sin(k * Math.PI);
    lean = -0.07;
  } else if (st === 'fall') { sx = 0.93; sy = 1.07; lean = 0.09; }
  else if (st === 'swim') { bob = Math.sin(runPh) * 0.9; lean = clamp(vy / 320, -0.42, 0.42) + clamp(fwdSpeed / 700, 0, 0.18); sx = 1.03; sy = 0.97; }
  else if (st === 'glide') { sx = 1.04; sy = 0.96; lean = 0.22; bob = Math.sin(t * 3.2) * 0.5; }
  else if (st === 'dash') { sx = 1.34; sy = 0.8; lean = 0.3; }
  else if (st === 'attack') {
    const k = clamp(stT / 0.2, 0, 1);
    lean = 0.24 * Math.sin(k * Math.PI); ox = 1.6 * Math.sin(k * Math.PI);
  } else if (st === 'nova') {
    const k = clamp(stT / 0.5, 0, 1);
    lean = -0.2 * Math.sin(k * Math.PI); sy = 1 + 0.09 * Math.sin(k * Math.PI);
  } else if (st === 'hurt') {
    const k = clamp(stT / 0.32, 0, 1);
    rot = -0.3 * Math.sin(k * Math.PI); ox = -2.2 * Math.sin(k * Math.PI);
    sx = 0.92; sy = 1.05;
  } else if (st === 'dead') {
    const k = clamp(stT / 0.85, 0, 1);
    const e = 1 - (1 - k) * (1 - k);
    rot = -1.32 * e; oy = 5.2 * e; alpha = 1 - 0.3 * k;
  }
  if (sliding && !groundSlide) { lean = wallSide * 0.16; sx = 0.95; }
  if (groundSlide) { sy = 0.78; sx = 1.18; oy = 3; lean = -0.34; rot = -0.16; }

  /* ---- مراسي الخيوط + خطوة المحاكاة ---- */
  const capeLen = skinDef.capeLen || 1;
  const capeSeg = 3.9 * capeLen;
  const hairSeg = skinDef.hairStyle === 'bob' ? 1.7
    : skinDef.hairStyle === 'mane' ? 2.7 : 2.35;
  let sim = _cindraSims.get(p);
  if (!sim) { sim = _makeCindraSim(); _cindraSims.set(p, sim); }
  const dtRaw = sim.lastT < 0 ? 0 : t - sim.lastT;
  const teleported = Math.abs((p.x || 0) - sim.px) > 90 || Math.abs((p.y || 0) - sim.py) > 90;
  if (sim.facing !== f && sim.ready) {
    // انعكاس الاتجاه: مرآة الخيوط حتى تستمر العباءة في العالم لا تنقلب فجأة
    for (const arr of [sim.cape, sim.capePrev, sim.hair, sim.hairPrev, sim.scarf, sim.scarfPrev]) {
      for (let i = 0; i < arr.length; i += 2) arr[i] = -arr[i];
    }
  }
  sim.facing = f; sim.px = p.x || 0; sim.py = p.y || 0;
  // رياح نسبية: الجري/الاندفاع يدفعان القماش للخلف، السقوط يرفعه، القفز يضغطه
  let windX = clamp(-fwdSpeed * 0.011, -2.6, 2.6);
  let windY = vy > 0 ? -clamp(vy * 0.0038, 0, 2.1) : clamp(-vy * 0.0022, 0, 1.1);
  if (st === 'dash') { windX = -4.2; windY = -0.4; }
  else if (st === 'glide') { windX -= 1.1; windY = -1.7; }
  else if (st === 'run') windX -= 0.55;
  else if (sliding) { windY = -1.5; windX = -wallSide * 0.7; }
  else if (st === 'dead') { windX = 0; windY = 0; }
  const grav = st === 'dead' ? 0.85 : 0.52;
  if (!sim.ready || teleported || dtRaw > 0.3 || dtRaw < 0) {
    for (let sIdx = 0; sIdx < _CAPE_STRANDS; sIdx++) {
      _restStrand(sim.cape, sim.capePrev, sIdx * _CAPE_PTS, _CAPE_PTS,
        -7.6 + sIdx * 1.9, -6.6 + sIdx * 1.15 + bob, capeSeg);
    }
    for (let sIdx = 0; sIdx < _HAIR_STRANDS; sIdx++) {
      _restStrand(sim.hair, sim.hairPrev, sIdx * _HAIR_PTS, _HAIR_PTS,
        -5.4 - sIdx * 1.7, -13.8 + sIdx * 1.6 + bob, hairSeg);
    }
    _restStrand(sim.scarf, sim.scarfPrev, 0, _SCARF_PTS, -4.2, -4.4 + bob, 2.1);
    sim.ready = true;
  } else if (dtRaw > 0) {
    const dtF = clamp(dtRaw * 60, 0.35, 2);
    for (let sIdx = 0; sIdx < _CAPE_STRANDS; sIdx++) {
      const seg = capeSeg * (sIdx === 1 ? 1.1 : sIdx === 3 ? 0.86 : 1); // حافة ممزقة
      _stepStrand(sim.cape, sim.capePrev, sIdx * _CAPE_PTS, _CAPE_PTS,
        -7.6 + sIdx * 1.9, -6.6 + sIdx * 1.15 + bob, seg,
        dtF, grav, windX * (1.25 - sIdx * 0.22) - 0.3, windY, t, sIdx);
    }
    for (let sIdx = 0; sIdx < _HAIR_STRANDS; sIdx++) {
      _stepStrand(sim.hair, sim.hairPrev, sIdx * _HAIR_PTS, _HAIR_PTS,
        -5.4 - sIdx * 1.7, -13.8 + sIdx * 1.6 + bob, hairSeg,
        dtF, grav * 0.62, windX * 1.25, windY * 1.2, t, 7 + sIdx);
    }
    _stepStrand(sim.scarf, sim.scarfPrev, 0, _SCARF_PTS, -4.2, -4.4 + bob, 2.1,
      dtF, grav * 0.78, windX * 0.82, windY * 1.05 - 0.05, t, 13);
  }
  sim.lastT = t;

  ctx.save();
  ctx.translate((p.x || 0) + ox * f, (p.y || 0) + oy);
  ctx.rotate(rot * f);
  ctx.scale(f * sx, sy);
  if (alpha < 1) ctx.globalAlpha *= alpha;

  /* ---- إضاءة الجمرة: هالة خلفية + نواة دافئة (تخبو في الأومبرا/الموت) ---- */
  const lit = (umbra ? 0.4 : 1) * (st === 'dead' ? 0.35 : 1);
  const glowR = lerp(15, 47, ember) * flick * lit;
  glow(ctx, 4, 0, glowR, flame, 0.5 * (0.35 + ember * 0.65) * lit + 0.06);
  glow(ctx, 4, 0, glowR * 0.4, flameCore, 0.75 * lit);

  /* ---- صور الاندفاع الشبحية + خطوط سرعة ---- */
  if (st === 'dash') {
    glow(ctx, -5, 0, 27, flame, 0.4);
    for (let i = 1; i <= 3; i++) {
      ctx.save();
      ctx.globalAlpha *= 0.2 / i;
      ctx.translate(-i * 6.5, i * 0.4);
      fillRR(ctx, -5, -17, 10, 30, 4.5, flame);
      ctx.restore();
    }
    ctx.strokeStyle = withAlpha(flame, 0.55);
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const ly = -12 + i * 7 + Math.sin(t * 31 + i * 2.4) * 1.6;
      ctx.lineWidth = 1.1 - i * 0.16;
      ctx.beginPath();
      ctx.moveTo(-9 - i * 2.5, ly);
      ctx.lineTo(-19 - i * 3.5, ly + 0.6);
      ctx.stroke();
    }
  }

  /* ---- العباءة: شرائط بين الخيوط الفيزيائية + بطانة + حافة مضيئة ---- */
  for (let sIdx = 0; sIdx < _CAPE_STRANDS - 1; sIdx++) {
    ctx.beginPath();
    for (let i = 0; i < _CAPE_PTS; i++) {
      const o = (sIdx * _CAPE_PTS + i) * 2;
      if (i === 0) ctx.moveTo(sim.cape[o], sim.cape[o + 1]);
      else ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
    }
    for (let i = _CAPE_PTS - 1; i >= 0; i--) {
      const o = ((sIdx + 1) * _CAPE_PTS + i) * 2;
      ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
    }
    ctx.closePath();
    ctx.fillStyle = sIdx === 1 ? C.cloak : C.cloakDark;
    ctx.fill();
  }
  // بطانة داخلية بلون الوشاح تلمع عند الحافة الأمامية للعباءة
  ctx.beginPath();
  for (let i = 0; i < _CAPE_PTS; i++) {
    const o = (2 * _CAPE_PTS + i) * 2;
    if (i === 0) ctx.moveTo(sim.cape[o], sim.cape[o + 1]);
    else ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
  }
  for (let i = _CAPE_PTS - 1; i >= 0; i--) {
    const o = (3 * _CAPE_PTS + i) * 2;
    ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
  }
  ctx.closePath();
  ctx.fillStyle = withAlpha(C.scarf, 0.34);
  ctx.fill();
  // حافة سفلية مذهبة + إضاءة حافة خلفية بلون الجمرة
  ctx.strokeStyle = withAlpha(C.trim, 0.8);
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let sIdx = 0; sIdx < _CAPE_STRANDS; sIdx++) {
    const o = (sIdx * _CAPE_PTS + _CAPE_PTS - 1) * 2;
    if (sIdx === 0) ctx.moveTo(sim.cape[o], sim.cape[o + 1]);
    else ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
  }
  ctx.stroke();
  ctx.strokeStyle = withAlpha(flame, 0.4 * lit + 0.12);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let i = 0; i < _CAPE_PTS; i++) {
    const o = i * 2;
    if (i === 0) ctx.moveTo(sim.cape[o], sim.cape[o + 1]);
    else ctx.lineTo(sim.cape[o], sim.cape[o + 1]);
  }
  ctx.stroke();

  /* ---- الشعر الهارب خلف القبعة (ضفيرة = حبات على الخيط) ---- */
  _strokeStrand(ctx, sim.hair, 0, _HAIR_PTS, 3.1, 1.1, C.hair);
  _strokeStrand(ctx, sim.hair, _HAIR_PTS, _HAIR_PTS, 2.5, 0.9, C.hair);
  if (skinDef.hairStyle === 'braid') {
    ctx.fillStyle = C.hair;
    for (let i = 1; i < _HAIR_PTS; i++) {
      const o = i * 2;
      ctx.beginPath();
      ctx.arc(sim.hair[o], sim.hair[o + 1], 1.65 - i * 0.22, 0, TAU);
      ctx.fill();
    }
    const tip = (_HAIR_PTS - 1) * 2;
    fillEllipse(ctx, sim.hair[tip], sim.hair[tip + 1] + 1.2, 1.15, 1.5, C.trim);
  } else if (skinDef.hairStyle === 'mane') {
    _strokeStrand(ctx, sim.hair, 0, _HAIR_PTS, 4.4, 1.6, withAlpha(C.hair, 0.55));
  }

  /* ---- أجنحة السيلف أثناء الانزلاق الهوائي ---- */
  if (st === 'glide') {
    const wa = Math.sin(t * 6.5) * 0.16;
    for (let side = -1; side <= 1; side += 2) {
      ctx.save();
      ctx.translate(-2 + side * 1.6, -5 + bob);
      ctx.rotate(side * 0.42 + wa * side);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-15 * side, -10, -20 * side, 2);
      ctx.quadraticCurveTo(-12 * side, 0.5, 0, 4);
      ctx.closePath();
      ctx.fillStyle = withAlpha(flame, 0.34);
      ctx.fill();
      ctx.strokeStyle = withAlpha(flameCore, 0.5);
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.restore();
    }
  }

  /* ---- الساقان والحذاءان: وضعية مميزة لكل حالة ---- */
  const hipY = 4.6 + bob;
  let fx1 = -2.1, fy1 = 13.6, fx2 = 2.6, fy2 = 13.6;   // قدم خلفية/أمامية
  let bend1 = 1.6, bend2 = 1.6;                        // انحناء الركبة للأمام
  if (st === 'run') {
    const s1 = Math.sin(runPh), s2 = Math.sin(runPh + Math.PI);
    fx1 = s1 * 6.4; fy1 = 13.7 - Math.max(0, -Math.cos(runPh)) * 3.4;
    fx2 = s2 * 6.4; fy2 = 13.7 - Math.max(0, Math.cos(runPh)) * 3.4;
    bend1 = 2.6; bend2 = 2.6;
  } else if (st === 'jump' || st === 'djump') {
    fx1 = -3.8; fy1 = 12.6; bend1 = 0.8;               // ساق متدلية بأصابع لأسفل
    fx2 = 4.4; fy2 = 9.6; bend2 = 3.4;                 // ركبة أمامية مرفوعة
    if (st === 'djump') { fx1 = -4.6; fy1 = 11.4; fx2 = 3.4; fy2 = 11.8; }
  } else if (st === 'fall') {
    const kick = Math.sin(t * 9) * 1.1;
    fx1 = -2.6 + kick; fy1 = 13.4; fx2 = 3.1 - kick; fy2 = 12.4;
    bend1 = 1.2; bend2 = 2.2;
  } else if (st === 'glide') {
    fx1 = -4.8; fy1 = 12.2; fx2 = -2.9; fy2 = 13.1; bend1 = 0.7; bend2 = 0.9;
  } else if (st === 'dash') {
    fx1 = -6.2; fy1 = 11.6; fx2 = 5.4; fy2 = 12.8; bend1 = 0.9; bend2 = 2.4;
  } else if (st === 'land') {
    fx1 = -4.4; fy1 = 13.4; fx2 = 4.8; fy2 = 13.4; bend1 = 3.2; bend2 = 3.2;
  } else if (st === 'hurt') {
    fx1 = -4.2; fy1 = 13.2; fx2 = 3.4; fy2 = 13.7; bend1 = 2.4; bend2 = 1.4;
  } else if (st === 'dead') {
    fx1 = -3.4; fy1 = 13; fx2 = 4.6; fy2 = 12.2; bend1 = 1; bend2 = 1.8;
  } else if (groundSlide) {
    fx1 = -1.5; fy1 = 13.2; bend1 = 3.6;               // مطوية تحتها
    fx2 = 8.6; fy2 = 12.6; bend2 = 0.5;                // ممتدة للأمام
  } else if (sliding) {
    fx1 = wallSide * 5.6; fy1 = 8.6; bend1 = wallSide * 1.4;
    fx2 = wallSide * 5.2; fy2 = 12.8; bend2 = wallSide * 1.8;
  } else if (st === 'attack') {
    fx1 = -4; fy1 = 13.6; fx2 = 4.6; fy2 = 13.6; bend1 = 2; bend2 = 2.6;
  }
  // ساق خلفية أغمق ثم أمامية (عمق بسيط)
  const drawLeg = (hipX, fx, fy, bend, col) => {
    const kx = (hipX + fx) / 2 + bend, ky = (hipY + fy) / 2 - 0.6;
    limb(ctx, hipX, hipY, kx, ky, 3.5, col);
    limb(ctx, kx, ky, fx, fy - 1.1, 2.7, col);
    // حذاء بأصابع للأمام وشريط ذهبي
    ctx.beginPath();
    ctx.moveTo(fx - 1.7, fy - 1.6);
    ctx.lineTo(fx + 2.9, fy - 0.7);
    ctx.quadraticCurveTo(fx + 3.6, fy + 0.5, fx + 2.2, fy + 0.7);
    ctx.lineTo(fx - 1.9, fy + 0.7);
    ctx.closePath();
    ctx.fillStyle = C.boot;
    ctx.fill();
    ctx.fillStyle = C.trim;
    ctx.fillRect(fx - 1.7, fy - 1.9, 3.4, 0.95);
  };
  drawLeg(-1.7, fx1, fy1, bend1, '#14101f');
  drawLeg(1.8, fx2, fy2, bend2, '#1b1626');

  /* ---- الجذع: عباءة خارجية + صدرية + حزام + ختم جمرة ---- */
  ctx.save();
  ctx.translate(0, bob);
  ctx.rotate(lean);
  // تنورة العباءة فوق الوركين
  ctx.beginPath();
  ctx.moveTo(-6.3, -1);
  ctx.quadraticCurveTo(-7.6, 4.8, -5.4, 7.8);
  ctx.lineTo(-1.4, 5.6); ctx.lineTo(0.6, 7.8); ctx.lineTo(3.2, 5.4);
  ctx.quadraticCurveTo(6.7, 5, 6.3, -1);
  ctx.closePath();
  ctx.fillStyle = C.cloakDark;
  ctx.fill();
  // جذع مدبب (أكتاف أعرض من الخصر = سيلويت واضح)
  ctx.beginPath();
  ctx.moveTo(-5.9, -8.4);
  ctx.quadraticCurveTo(0, -10.1, 5.9, -8.4);
  ctx.quadraticCurveTo(5.3, -2, 4.4, 3.4);
  ctx.lineTo(-4.4, 3.4);
  ctx.quadraticCurveTo(-5.3, -2, -5.9, -8.4);
  ctx.closePath();
  ctx.fillStyle = '#1b1626';
  ctx.fill();
  // إضاءة كتف من جهة الفانوس
  ctx.beginPath();
  ctx.moveTo(5.9, -8.4);
  ctx.quadraticCurveTo(4.4, -2, 3.7, 3.4);
  ctx.lineTo(2.2, 3.4);
  ctx.quadraticCurveTo(3, -2, 3.4, -8.9);
  ctx.closePath();
  ctx.fillStyle = withAlpha(flame, 0.16 * lit + 0.04);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-5.9, -8.4);
  ctx.quadraticCurveTo(0, -10.1, 5.9, -8.4);
  ctx.quadraticCurveTo(0, -7.2, -5.9, -8.4);
  ctx.closePath();
  ctx.fillStyle = C.cloakLight;
  ctx.fill();
  // صدرية على شكل V
  ctx.beginPath();
  ctx.moveTo(-3.1, -8.2); ctx.lineTo(3.1, -8.2); ctx.lineTo(0.4, -1.6);
  ctx.closePath();
  ctx.fillStyle = C.cloakDark;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.trim, 0.85);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(-3.1, -8.2); ctx.lineTo(0.4, -1.6); ctx.lineTo(3.1, -8.2);
  ctx.stroke();
  // ختم الجمرة على الصدر — ينبض مع مقياس الجمرة
  const sigil = 0.55 + ember * 0.45;
  glow(ctx, 0.4, -4.6, (4.5 + ember * 4.5) * flick, flame, 0.55 * sigil * lit);
  ctx.fillStyle = withAlpha(flame, sigil);
  ctx.beginPath();
  ctx.moveTo(0.4, -7.3); ctx.lineTo(2.3, -4.6); ctx.lineTo(0.4, -1.9); ctx.lineTo(-1.5, -4.6);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = withAlpha(flameCore, sigil);
  ctx.beginPath();
  ctx.moveTo(0.4, -5.9); ctx.lineTo(1.25, -4.6); ctx.lineTo(0.4, -3.3); ctx.lineTo(-0.45, -4.6);
  ctx.closePath();
  ctx.fill();
  // حزام + إبزيم + جراب جانبي
  ctx.fillStyle = C.boot;
  ctx.fillRect(-4.6, 2.2, 9.2, 2);
  ctx.fillStyle = C.trim;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 - Math.PI / 2;
    const rr = i % 2 ? 0.85 : 1.75;
    const px = 0.4 + Math.cos(a) * rr, py = 3.2 + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill();
  fillEllipse(ctx, 0.4, 3.2, 0.62, 0.62, flame);
  fillRR(ctx, -5.6, 2.6, 2.9, 3.6, 0.9, C.scarf);
  ctx.fillStyle = C.trim;
  ctx.fillRect(-5.6, 2.6, 2.9, 0.9);
  // درع كتف أمامي
  ctx.beginPath();
  ctx.ellipse(4.3, -8.2, 2.7, 2.1, -0.35, 0, TAU);
  ctx.fillStyle = C.metal;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(4.3, -8.2, 2.7, 2.1, -0.35, Math.PI * 1.05, Math.PI * 1.95);
  ctx.strokeStyle = withAlpha(flame, 0.65 * lit);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  /* ---- الذراعان + الفانوس المتأرجح ---- */
  const shY = -6.8 + bob;
  let hxF = 10.6, hyF = 0.6 + bob;                       // يد أمامية تحمل الشعلة
  let hxB = -9.2, hyB = -0.4 + bob;                       // يد خلفية تحمل الفانوس
  if (st === 'run') {
    const sw = Math.sin(runPh + Math.PI) * 3.6;
    hxF = 8.2 + sw * 0.55; hyF = 0.2 + bob + Math.abs(sw) * 0.3;
    hxB = -6.8 - sw; hyB = 1.2 + bob + Math.abs(sw) * 0.35;
  } else if (st === 'jump' || st === 'djump') {
    hxF = 7.6; hyF = -8.6 + bob; hxB = -7.8; hyB = -3.4 + bob;
  } else if (st === 'fall') {
    const flap = Math.sin(t * 11) * 1.3;
    hxF = 9.4; hyF = -7.6 + flap; hxB = -8.6; hyB = -6.6 - flap;
  } else if (st === 'glide') {
    hxF = 10.4; hyF = -4.6 + bob; hxB = -10.2; hyB = -4.2 + bob;
  } else if (st === 'dash') {
    hxF = -3.4; hyF = 2.2; hxB = -8.8; hyB = -1.4;
  } else if (st === 'attack') {
    const k = clamp(stT / 0.2, 0, 1);
    const ext = easeOutBack(k, 1.6);
    hxF = lerp(8.6, 16.2, ext); hyF = lerp(0.4, -3.2, ext) + bob;
    hxB = lerp(-7.4, -9.4, ext); hyB = 2.6 + bob;
  } else if (st === 'nova') {
    const k = Math.sin(clamp(stT / 0.5, 0, 1) * Math.PI);
    hxF = lerp(8.6, 5.4, k); hyF = lerp(0.4, -15.5, k);
    hxB = lerp(-7.4, -5.6, k); hyB = lerp(1.6, -13.5, k);
  } else if (st === 'hurt') {
    hxF = 8.8; hyF = -9.4 + bob; hxB = -8.6; hyB = -8.2 + bob;
  } else if (st === 'dead') {
    hxF = 6.4; hyF = 4.6; hxB = -6.8; hyB = 4.2;
  } else if (groundSlide) {
    hxF = 5.4; hyF = 5.8; hxB = -7.6; hyB = 6.4;         // يد تسند الأرض
  } else if (sliding) {
    hxF = wallSide * 8.8; hyF = -6.2 + bob;              // يد تحك الجدار
    hxB = -wallSide * 7.8; hyB = 0.6 + bob;
  } else if (st === 'idle') {
    hxF = 10.6 + Math.sin(t * 2.1) * 0.35; hyF = 0.6 + bob;
    hxB = -9.2; hyB = -0.2 + bob;
  }
  const drawArm = (shX, hx, hy, col, cuff) => {
    const ex = (shX + hx) / 2 + 1.1, ey = (shY + hy) / 2 + 1.7;
    limb(ctx, shX, shY, ex, ey, 3.6, col);
    limb(ctx, ex, ey, hx, hy, 2.9, col);
    fillEllipse(ctx, hx, hy, 1.85, 1.85, cuff);          // كم واسع
    fillEllipse(ctx, hx, hy, 1.15, 1.15, C.skin);        // يد
  };
  drawArm(-3.4, hxB, hyB, '#171226', C.cloak);
  drawArm(3.6, hxF, hyF, '#1b1626', C.cloak);

  /* ---- قوس الهجوم + شرارات ---- */
  if (st === 'attack') {
    const k = clamp(stT / 0.2, 0, 1);
    const a = Math.sin(k * Math.PI);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = withAlpha(flame, 0.75 * a);
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(6, -3 + bob, 13.5, -0.95 + k * 0.5, 0.75 + k * 0.5);
    ctx.stroke();
    ctx.strokeStyle = withAlpha(flameCore, 0.6 * a);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(6, -3 + bob, 11.6, -0.8 + k * 0.5, 0.6 + k * 0.5);
    ctx.stroke();
    ctx.fillStyle = withAlpha(flameCore, 0.9 * a);
    for (let i = 0; i < 5; i++) {
      const ang = -0.8 + i * 0.36 + k * 0.5;
      const rr = 13.5 + Math.sin(i * 2.7 + t * 20) * 1.6;
      ctx.beginPath();
      ctx.arc(6 + Math.cos(ang) * rr, -3 + bob + Math.sin(ang) * rr, 0.85, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }
  /* ---- حلقة النوفا ---- */
  if (st === 'nova') {
    const k = clamp(stT / 0.5, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = withAlpha(flame, 0.8 * (1 - k));
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, -4 + bob, 8 + k * 26, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = withAlpha(flameCore, 0.55 * (1 - k));
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 8; i++) {
      const ang = i * TAU / 8 + k * 0.7;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * (7 + k * 18), -4 + bob + Math.sin(ang) * (7 + k * 18));
      ctx.lineTo(Math.cos(ang) * (12 + k * 26), -4 + bob + Math.sin(ang) * (12 + k * 26));
      ctx.stroke();
    }
    ctx.restore();
  }
  /* ---- شرارات احتكاك الجدار ---- */
  if (sliding && !groundSlide) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = withAlpha(flameCore, 0.9);
    for (let i = 0; i < 4; i++) {
      const ph = (t * 2.6 + i * 0.27) % 1;
      ctx.beginPath();
      ctx.arc(hxF + wallSide * 1.2 - wallSide * ph * 3.4,
        hyF + ph * 7 - 1, 0.8 * (1 - ph) + 0.25, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---- الوشاح: لفّة رقبة + ذيل فيزيائي ---- */
  if (skinDef.scarf) {
    _strokeStrand(ctx, sim.scarf, 0, _SCARF_PTS, 2.7, 1.2, C.scarf);
    const tip = (_SCARF_PTS - 1) * 2;
    ctx.strokeStyle = C.trim;
    ctx.lineWidth = 0.8;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(sim.scarf[tip], sim.scarf[tip + 1]);
      ctx.lineTo(sim.scarf[tip] + i * 1.1 - 0.6, sim.scarf[tip + 1] + 2.1);
      ctx.stroke();
    }
  }

  /* ---- الرأس التشيبي المعتمد: قبعة ساحرة عريضة + وجه ظل + عينان متوهجتان ---- */
  const headX = 0.8 + lean * 3.2, headY = -13.6 + bob * 1.25;
  const headTilt = st === 'run' ? 0.08 : st === 'fall' ? -0.12
    : st === 'hurt' ? -0.3 : st === 'dead' ? 0.38 : Math.sin(t * 1.4) * 0.025;
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(headTilt);
  const tipSway = clamp(-fwdSpeed * 0.02, -3, 3) + Math.sin(t * 3.1) * 0.8
    + (st === 'dash' ? -4.5 : 0) + (st === 'glide' ? -2 : 0);
  // كتلة شعر داكنة كبيرة خلف الوجه وحول الخدين
  ctx.beginPath();
  ctx.ellipse(-0.4, 2.8, 8.3, 7.4, 0, 0, TAU);
  ctx.fillStyle = C.hair;
  ctx.fill();
  limb(ctx, -6.8, 0.8, -8.2, 8.6, 4.2, C.hair);
  limb(ctx, 6.4, 0.4, 7.4, 7.2, 3.4, C.hair);
  // وجه ظل كامل بلا ملامح (التصميم المعتمد)
  ctx.beginPath();
  ctx.ellipse(1, 3.9, 6.15, 5.55, 0, 0, TAU);
  ctx.fillStyle = C.skin;
  ctx.fill();
  glow(ctx, 2.4, 3.8, 7.5, flame, 0.2 * lit);
  ctx.beginPath();
  ctx.ellipse(1, 3.9, 6.15, 5.55, 0, Math.PI * 0.08, Math.PI * 0.92);
  ctx.strokeStyle = withAlpha(flame, 0.28 * lit);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // عينان كبيرتان متوهجتان بلون السكن
  const blink = ((t % 3.7) < 0.12 && st === 'idle') || ((t % 4.9) < 0.1 && st === 'run');
  const eyesShut = blink || st === 'hurt' || st === 'dead';
  const lookX = st === 'run' || st === 'dash' ? 0.42 : 0.24;
  const lookY = st === 'jump' ? -0.35 : st === 'fall' ? 0.3 : 0;
  if (eyesShut) {
    ctx.strokeStyle = eyeCol;
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(1.7, 3.9); ctx.quadraticCurveTo(3.55, 5, 5.4, 3.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-3.55, 3.9); ctx.quadraticCurveTo(-1.95, 4.9, -0.35, 3.9); ctx.stroke();
  } else {
    for (const [ex, er] of [[3.55, 1], [-1.95, 0.88]]) {
      glow(ctx, ex + lookX * er, 3.9 + lookY, 5.4 * er, eyeCol, (0.55 + ember * 0.4) * lit);
      ctx.beginPath();
      ctx.ellipse(ex, 3.9 + lookY, 1.42 * er, 2.35 * er, 0, 0, TAU);
      ctx.fillStyle = eyeCol;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(ex + lookX * er, 3.75 + lookY, 0.34 * er, 1.35 * er, 0, 0, TAU);
      ctx.fillStyle = flameCore;
      ctx.fill();
    }
  }
  // غرة داكنة مسننة فوق العينين
  ctx.beginPath();
  ctx.moveTo(-5.6, 0.2);
  ctx.quadraticCurveTo(-3.5, -3.2, 0.8, -3.3);
  ctx.quadraticCurveTo(5.2, -3.2, 7, -0.1);
  ctx.lineTo(5.3, -1.1); ctx.lineTo(4.2, 0.7); ctx.lineTo(2.7, -1.3);
  ctx.lineTo(1.3, 0.5); ctx.lineTo(-0.2, -1.4); ctx.lineTo(-1.7, 0.4);
  ctx.lineTo(-3.2, -1.3); ctx.lineTo(-4.5, 0.3);
  ctx.closePath();
  ctx.fillStyle = C.hair;
  ctx.fill();
  // تاج القبعة الطويل المنحني للخلف
  ctx.beginPath();
  ctx.moveTo(-8.6, -4.2);
  ctx.quadraticCurveTo(-9.8, -11.5, -14.8 + tipSway, -16.8);
  ctx.quadraticCurveTo(-10.5 + tipSway * 0.5, -17.8, -5.8, -15.6);
  ctx.quadraticCurveTo(1.5, -16.8, 5.8, -12.4);
  ctx.quadraticCurveTo(8.6, -8.6, 8.2, -4.6);
  ctx.quadraticCurveTo(0, -6.8, -8.6, -4.2);
  ctx.closePath();
  ctx.fillStyle = C.hood;
  ctx.fill();
  // طيات وإضاءة على التاج
  ctx.beginPath();
  ctx.moveTo(-6.4, -6.2);
  ctx.quadraticCurveTo(-7.4, -12, -11.6 + tipSway, -15.4);
  ctx.quadraticCurveTo(-6.8, -14.6, -3.4, -13.4);
  ctx.quadraticCurveTo(-3.8, -9, -4.4, -6.4);
  ctx.closePath();
  ctx.fillStyle = withAlpha(C.cloakLight, 0.55);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(2.8, -14.8);
  ctx.quadraticCurveTo(6.6, -11.4, 7.2, -6.4);
  ctx.quadraticCurveTo(4.8, -7.6, 3.4, -10.8);
  ctx.closePath();
  ctx.fillStyle = withAlpha(flame, 0.22 * lit);
  ctx.fill();
  // شريط القبعة
  ctx.beginPath();
  ctx.moveTo(-8.7, -5.4);
  ctx.quadraticCurveTo(0, -7.6, 8.3, -5.6);
  ctx.lineTo(8.1, -3.9);
  ctx.quadraticCurveTo(0, -5.9, -8.5, -3.7);
  ctx.closePath();
  ctx.fillStyle = C.cloakDark;
  ctx.fill();
  // حافة عريضة مائلة بأطراف مدببة (أهم عنصر في السيلويت)
  ctx.beginPath();
  ctx.moveTo(-18.4, -0.8);
  ctx.quadraticCurveTo(-13, -6.4, -2, -6.7);
  ctx.quadraticCurveTo(10, -7, 18.6, -9.2);
  ctx.quadraticCurveTo(16.8, -3.4, 9, -0.7);
  ctx.quadraticCurveTo(-2, 1.7, -12.5, 1.2);
  ctx.quadraticCurveTo(-17.6, 0.8, -18.4, -0.8);
  ctx.closePath();
  ctx.fillStyle = C.hood;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-16.5, -1.7);
  ctx.quadraticCurveTo(-8, -5.7, 4, -6);
  ctx.quadraticCurveTo(12, -6.2, 16.8, -8.2);
  ctx.quadraticCurveTo(13.5, -3.8, 6, -2.2);
  ctx.quadraticCurveTo(-7, -0.6, -16.5, -1.7);
  ctx.closePath();
  ctx.fillStyle = withAlpha(C.cloakLight, 0.62);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-18.4, -0.8);
  ctx.quadraticCurveTo(-2, 1.7, 9, -0.7);
  ctx.quadraticCurveTo(16.8, -3.4, 18.6, -9.2);
  ctx.strokeStyle = withAlpha(C.trim, 0.9);
  ctx.lineWidth = 1.05;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-18.4, -0.8);
  ctx.quadraticCurveTo(-13, -6.4, -2, -6.7);
  ctx.strokeStyle = withAlpha(flame, 0.45 * lit);
  ctx.lineWidth = 0.9;
  ctx.stroke();

  /* إكسسوار القبعة حسب السكن المعتمد */
  const star = (x, y, r, col, rot = 0) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = rot + i * Math.PI / 5 - Math.PI / 2;
      const rr = i % 2 ? r * 0.46 : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
  };
  const crescent = (x, y, r, col) => {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.fillStyle = C.hood;
    ctx.beginPath(); ctx.arc(x + r * 0.48, y - r * 0.28, r * 0.82, 0, TAU); ctx.fill();
  };
  const flower = (x, y, r, petal, center) => {
    for (let i = 0; i < 5; i++) {
      const a = i * TAU / 5 - Math.PI / 2;
      fillEllipse(ctx, x + Math.cos(a) * r * 0.72, y + Math.sin(a) * r * 0.72,
        r * 0.58, r * 0.42, petal, a);
    }
    fillEllipse(ctx, x, y, r * 0.34, r * 0.34, center);
  };
  const leaf = (x, y, len, ang, col) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.45, -len * 0.34, len, 0);
    ctx.quadraticCurveTo(len * 0.45, len * 0.3, 0, 0);
    ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    ctx.restore();
  };
  const acc = skinDef.accessory;
  if (acc === 'star_moon') {
    star(-5.2, -8.6, 2.5, C.trim, 0.25);
    crescent(-1.2, -10.8, 2.15, C.trim);
    star(3.8, -7.8, 1.25, C.trim, -0.2);
  } else if (acc === 'forest_flower') {
    leaf(-7.6, -8.8, 5.2, -0.65, C.cloakLight);
    leaf(-6.8, -6.8, 4.6, 0.25, C.cloak);
    flower(-3.4, -9.4, 2.7, '#fffaf0', '#f59e0b');
    flower(1.8, -6.9, 1.45, '#fffaf0', '#f59e0b');
  } else if (acc === 'ember_star') {
    star(-3.6, -9.2, 2.7, C.trim, 0.2);
    star(0.8, -7.5, 1.7, flame, -0.25);
    fillEllipse(ctx, -3.6, -9.2, 0.75, 0.75, flameCore);
  } else if (acc === 'snowflake') {
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 1.05;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const x2 = -3.2 + Math.cos(a) * 3.4, y2 = -9.6 + Math.sin(a) * 3.4;
      ctx.beginPath(); ctx.moveTo(-3.2, -9.6); ctx.lineTo(x2, y2); ctx.stroke();
      const bx = -3.2 + Math.cos(a) * 2.25, by = -9.6 + Math.sin(a) * 2.25;
      for (const da of [-0.7, 0.7]) {
        ctx.beginPath(); ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(a + da) * 1.25, by + Math.sin(a + da) * 1.25);
        ctx.stroke();
      }
    }
    fillEllipse(ctx, -3.2, -9.6, 0.65, 0.65, '#ffffff');
  } else if (acc === 'gold_stars') {
    star(-6, -8.2, 2.15, C.trim, 0.15);
    star(-2.7, -10.4, 2.75, '#fbbf24', -0.15);
    star(1.6, -8.1, 1.9, C.trim, 0.3);
    star(5, -6.7, 1.25, '#fbbf24', 0);
  } else if (acc === 'autumn_leaf') {
    leaf(-8.2, -8.4, 7.2, -0.72, '#f97316');
    leaf(-7.4, -6.7, 6.4, -0.18, '#dc2626');
    leaf(-6.2, -10.2, 5.4, -1.12, '#ef4444');
    star(-3.2, -8.8, 2.35, C.trim, 0.2);
  } else if (acc === 'crescent_star') {
    crescent(-2.2, -11.2, 2.45, '#e9d5ff');
    star(-5.8, -8.2, 2.35, C.trim, 0.2);
    star(2.4, -7.9, 1.35, C.trim, -0.2);
  } else if (acc === 'blossoms') {
    flower(-6.2, -7.7, 2.05, '#f9a8d4', '#fdf4ff');
    flower(-3.2, -9.8, 2.55, '#f0abfc', '#fff7ed');
    flower(0.4, -8.5, 2.2, '#f9a8d4', '#fdf4ff');
    flower(3.8, -7.2, 1.55, '#fbcfe8', '#fff7ed');
    ctx.strokeStyle = C.trim; ctx.lineWidth = 0.75;
    ctx.beginPath(); ctx.moveTo(-8.8, -3.4); ctx.lineTo(-8.8, 0.8); ctx.stroke();
    ctx.fillStyle = C.trim;
    ctx.beginPath();
    ctx.moveTo(-8.8, 0.8); ctx.lineTo(-7.9, 2.3); ctx.lineTo(-8.8, 3.7); ctx.lineTo(-9.7, 2.3);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();

  /* لفّة الوشاح حول الرقبة فوق الصدر */
  if (skinDef.scarf) {
    ctx.beginPath();
    ctx.moveTo(-5.4, -4.7 + bob);
    ctx.lineTo(6.4, -4.9 + bob);
    ctx.quadraticCurveTo(5.2, -0.8 + bob, 3.4, 2.8 + bob);
    ctx.lineTo(0.8, 0.9 + bob);
    ctx.lineTo(-1.8, 3.4 + bob);
    ctx.quadraticCurveTo(-4.6, 0.2 + bob, -5.4, -4.7 + bob);
    ctx.closePath();
    ctx.fillStyle = C.scarf;
    ctx.fill();

  }

  /* ---- الفانوس: قفص نحاسي متأرجح كبندول من اليد ---- */
  const pend = clamp(-fwdSpeed * 0.0035, -0.55, 0.55)
    + Math.sin(t * (st === 'run' ? 7.5 : 2.6)) * (st === 'run' ? 0.3 : 0.1)
    + (st === 'dash' ? -0.7 : 0) + (air ? clamp(vy * 0.0006, -0.3, 0.35) : 0);
  const lgx = hxB + Math.sin(pend) * 4.4;
  const lgy = hyB + Math.cos(pend) * 4.4 + 2.4;
  ctx.save();
  ctx.translate(lgx, lgy);
  ctx.rotate(pend * 0.65);
  ctx.scale(1.12, 1.12);
  limb(ctx, -Math.sin(pend) * 4.4, -Math.cos(pend) * 4.4 - 1.6, 0, -2.2, 1.1, C.metal);
  glow(ctx, 0, 1.4, (8.5 + ember * 7) * flick * lit, flame, 0.85 * lit);
  // قفص
  ctx.fillStyle = C.lantern;
  rrPath(ctx, -3.3, -2.4, 6.6, 7.6, 1.7); ctx.fill();
  ctx.fillStyle = 'rgba(8,6,14,0.72)';
  ctx.fillRect(-2.7, -1.5, 5.4, 5.9);
  // لهب متعرج
  const fh = (3.6 + ember * 2.2) * flick * (st === 'dead' ? 0.45 : 1);
  ctx.fillStyle = flame;
  ctx.beginPath();
  ctx.moveTo(0, 3.9 - fh);
  ctx.quadraticCurveTo(2.1, 1.8, 0.9, 4.1);
  ctx.quadraticCurveTo(0, 4.7, -0.9, 4.1);
  ctx.quadraticCurveTo(-2.1, 1.8, 0, 3.9 - fh);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = flameCore;
  ctx.beginPath();
  ctx.moveTo(0, 3.9 - fh * 0.58);
  ctx.quadraticCurveTo(1.15, 2.6, 0.45, 4.2);
  ctx.quadraticCurveTo(0, 4.6, -0.45, 4.2);
  ctx.quadraticCurveTo(-1.15, 2.6, 0, 3.9 - fh * 0.58);
  ctx.closePath();
  ctx.fill();
  // قضبان القفص + مقبض + قاعدة
  ctx.strokeStyle = withAlpha(C.metal, 0.9);
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-1.65, -1.6); ctx.lineTo(-1.65, 4.5);
  ctx.moveTo(1.65, -1.6); ctx.lineTo(1.65, 4.5);
  ctx.moveTo(-3.3, 1.4); ctx.lineTo(3.3, 1.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-3.7, -2.2); ctx.quadraticCurveTo(0, -5.4, 3.7, -2.2);
  ctx.strokeStyle = C.lantern;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = C.lantern;
  ctx.fillRect(-3.7, 5, 7.4, 1.3);
  fillEllipse(ctx, 0, 7.1, 0.95, 1.1, C.trim);        // خرزة متدلية
  ctx.restore();

  /* ---- شعلة صغيرة فوق اليد الأمامية (كما في التصميم المعتمد) ---- */
  if (st !== 'dead') {
    const hf = (st === 'attack' ? 1.45 : st === 'nova' ? 1.7 : 1)
      * (0.75 + ember * 0.45) * flick;
    glow(ctx, hxF + 0.4, hyF - 4.6 * hf, 9.5 * hf, flame, 0.8 * lit);
    ctx.fillStyle = flame;
    ctx.beginPath();
    ctx.moveTo(hxF + 0.4, hyF - 8.6 * hf);
    ctx.quadraticCurveTo(hxF + 3.1 * hf, hyF - 4.4 * hf, hxF + 1.7 * hf, hyF - 1.5 * hf);
    ctx.quadraticCurveTo(hxF + 0.4, hyF - 0.7 * hf, hxF - 1.1 * hf, hyF - 1.5 * hf);
    ctx.quadraticCurveTo(hxF - 2.5 * hf, hyF - 4.8 * hf, hxF + 0.4, hyF - 8.6 * hf);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = flameCore;
    ctx.beginPath();
    ctx.moveTo(hxF + 0.4, hyF - 5.6 * hf);
    ctx.quadraticCurveTo(hxF + 1.7 * hf, hyF - 3.2 * hf, hxF + 0.9 * hf, hyF - 1.6 * hf);
    ctx.quadraticCurveTo(hxF + 0.4, hyF - 1.1 * hf, hxF - 0.3 * hf, hyF - 1.6 * hf);
    ctx.quadraticCurveTo(hxF - 1.1 * hf, hyF - 3.4 * hf, hxF + 0.4, hyF - 5.6 * hf);
    ctx.closePath(); ctx.fill();
  }

  /* ---- جمرات مدارية حولها بقدر مقياس الجمرة ---- */
  if (st !== 'dead' && ember > 0.12) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const ang = t * (1.15 + i * 0.33) + i * 2.15;
      const rr = 10.5 + i * 2.6 + Math.sin(t * 2.3 + i * 1.8) * 1.7;
      const mx = Math.cos(ang) * rr * 0.92;
      const my = -4 + bob + Math.sin(ang) * rr * 0.62;
      const a = ember * (0.35 + 0.4 * (0.5 + 0.5 * Math.sin(t * 3.7 + i * 2.4))) * lit;
      glow(ctx, mx, my, 4.2, flame, a);
      ctx.fillStyle = withAlpha(flameCore, Math.min(1, a + 0.25));
      ctx.beginPath();
      ctx.arc(mx, my, 0.8, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---- وميض الإصابة ---- */
  if ((p.hurtFlash || 0) > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(p.hurtFlash, 0, 1) * 0.75;
    fillRR(ctx, -6.5, -21, 13, 36, 5, '#ff4d6d');
    ctx.restore();
  }

  ctx.restore();
}

/** Enemy actor renderer. `kind` selects the creature. */
export function drawEnemy(ctx, e, t) {
  switch (e.kind) {
    case 'cinderling': return drawCinderling(ctx, e, t);
    case 'hound': return drawHound(ctx, e, t);
    case 'moth': return drawMoth(ctx, e, t);
    case 'stalker': return drawStalker(ctx, e, t);
    case 'eel': return drawEel(ctx, e, t);
    case 'wraith': return drawWraith(ctx, e, t);
    default: return drawCinderling(ctx, e, t);
  }
}

function hurtTint(ctx, e, w, h) {
  if (e.hurtFlash > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(e.hurtFlash, 0, 1) * 0.85;
    fillRR(ctx, -w / 2, -h / 2, w, h, 4, '#ffffff');
    ctx.restore();
  }
}

function drawCinderling(ctx, e, t) {
  const C = ACTOR_PALETTE.cinderling;
  const f = e.facing >= 0 ? 1 : -1;
  const bob = Math.sin(t * 5 + e.seed * 7) * 1.1;
  const breathe = 1 + Math.sin(t * 6 + e.seed * 3) * 0.05;
  ctx.save();
  ctx.translate(e.x, e.y + bob);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 22, C.glow, 0.42 * (0.5 + e.aggro * 0.5));
  // stubby legs
  const legPh = Math.sin(t * 9 + e.seed) * 2;
  limb(ctx, -3, 4, -4 + legPh, 8, 2.4, C.body);
  limb(ctx, 3, 4, 4 - legPh, 8, 2.4, C.body);
  // body
  ctx.save();
  ctx.scale(breathe, 1 / breathe);
  fillEllipse(ctx, 0, 0, 7.6, 7, C.body);
  ctx.restore();
  // lava cracks
  ctx.strokeStyle = withAlpha(C.core, 0.75);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-4, 2); ctx.lineTo(-1.5, -1.5); ctx.lineTo(1, 2.5); ctx.lineTo(3.5, -1);
  ctx.stroke();
  ctx.fillStyle = withAlpha(C.core, 0.9);
  ctx.beginPath(); ctx.ellipse(0, 1.5, 3.2, 2.4, 0, 0, TAU); ctx.fill();
  // eyes
  glow(ctx, -2.4, -2.4, 4.5, C.eye, 0.7);
  glow(ctx, 2.4, -2.4, 4.5, C.eye, 0.7);
  ctx.fillStyle = '#1a0e08';
  ctx.beginPath(); ctx.ellipse(-2.4, -2.4, 1.5, 1.8, 0.2, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(2.4, -2.4, 1.5, 1.8, -0.2, 0, TAU); ctx.fill();
  ctx.fillStyle = C.eye;
  ctx.fillRect(-2.9, -2.9, 1, 1.1);
  ctx.fillRect(1.9, -2.9, 1, 1.1);
  // crest
  ctx.beginPath();
  ctx.moveTo(-1.5, -6.4);
  ctx.lineTo(0.4, -10.5 + bob);
  ctx.lineTo(2.2, -6.2);
  ctx.closePath();
  ctx.fillStyle = C.core;
  ctx.fill();
  glow(ctx, 0.4, -8.5, 9, C.glow, 0.5);
  hurtTint(ctx, e, 16, 18);
  ctx.restore();
}

function drawHound(ctx, e, t) {
  const C = ACTOR_PALETTE.hound;
  const f = e.facing >= 0 ? 1 : -1;
  const run = clamp(Math.abs(e.vx) / 90, 0, 1);
  const ph = t * (8 + run * 8) + e.seed;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 30, C.glow, 0.28);
  // legs
  for (const [lx, off] of [[-8, 0], [-4, Math.PI], [5, Math.PI], [9, 0]]) {
    const sw = Math.sin(ph + off) * (2 + run * 3.4);
    limb(ctx, lx, 3, lx + sw, 9, 2.4, C.body);
  }
  // body
  ctx.beginPath();
  ctx.moveTo(-11, 0);
  ctx.quadraticCurveTo(-4, -6.5, 6, -4.2);
  ctx.quadraticCurveTo(12, -2.6, 12.5, 2);
  ctx.quadraticCurveTo(6, 5.4, -5, 4.4);
  ctx.quadraticCurveTo(-11.5, 3.4, -11, 0);
  ctx.closePath();
  ctx.fillStyle = C.body;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.edge, 0.75);
  ctx.lineWidth = 1;
  ctx.stroke();
  // spine wisps
  for (let i = 0; i < 4; i++) {
    const sx = -8 + i * 5;
    const h = 4 + Math.sin(t * 7 + i * 1.3) * 1.6 + e.aggro * 3;
    ctx.beginPath();
    ctx.moveTo(sx - 1.6, -4);
    ctx.quadraticCurveTo(sx, -4 - h, sx + 2.4, -3);
    ctx.closePath();
    ctx.fillStyle = withAlpha(C.glow, 0.45);
    ctx.fill();
  }
  // head
  const hx = 13, hy = -1;
  ctx.beginPath();
  ctx.moveTo(hx - 3, hy - 3.4);
  ctx.quadraticCurveTo(hx + 5, hy - 2, hx + 4.4, hy + 1.6);
  ctx.lineTo(hx + 7.5, hy + 2.6);
  ctx.lineTo(hx + 3.6, hy + 4.2);
  ctx.quadraticCurveTo(hx - 2, hy + 5, hx - 4.4, hy + 2);
  ctx.closePath();
  ctx.fillStyle = C.body;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.edge, 0.7);
  ctx.stroke();
  // jaw glow
  ctx.strokeStyle = withAlpha(C.glow, 0.6 + e.aggro * 0.4);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(hx - 1, hy + 3.2); ctx.lineTo(hx + 5.6, hy + 3.4);
  ctx.stroke();
  glow(ctx, hx + 1.6, hy - 0.6, 7 + e.aggro * 5, C.eye, 0.75);
  ctx.fillStyle = C.eye;
  ctx.beginPath(); ctx.ellipse(hx + 1.4, hy - 0.6, 1.5, 1, 0, 0, TAU); ctx.fill();
  // tail
  const tw = Math.sin(t * 5 + e.seed) * 4;
  limb(ctx, -11, 0, -18, -2 + tw, 2.6, C.body);
  hurtTint(ctx, e, 32, 22);
  ctx.restore();
}

function drawMoth(ctx, e, t) {
  const C = ACTOR_PALETTE.moth;
  const f = e.facing >= 0 ? 1 : -1;
  const flap = Math.sin(t * 12 + e.seed * 4);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 28, C.glow, 0.32);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    const a = flap * 0.5;
    ctx.rotate(-0.3 + a);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(12, -8, 17, 0.5);
    ctx.quadraticCurveTo(11, 5.5, 0, 2.6);
    ctx.closePath();
    ctx.fillStyle = withAlpha(C.wing, 0.5);
    ctx.fill();
    ctx.strokeStyle = withAlpha('#fff', 0.36);
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }
  fillEllipse(ctx, 0, 0, 3.4, 6.4, C.body);
  ctx.fillStyle = withAlpha(C.wing, 0.6);
  ctx.beginPath(); ctx.ellipse(0, -1.5, 2, 3, 0, 0, TAU); ctx.fill();
  glow(ctx, 0, -4.4, 7, '#fff', 0.7);
  ctx.fillStyle = C.eye;
  ctx.beginPath(); ctx.ellipse(-1.2, -4.2, 0.9, 0.9, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(1.2, -4.2, 0.9, 0.9, 0, 0, TAU); ctx.fill();
  // antennae
  limb(ctx, -1, -6.4, -4 + flap * 1.2, -11, 0.9, withAlpha(C.wing, 0.7));
  limb(ctx, 1, -6.4, 4 + flap * 1.2, -11, 0.9, withAlpha(C.wing, 0.7));
  hurtTint(ctx, e, 24, 16);
  ctx.restore();
}

function drawStalker(ctx, e, t) {
  const C = ACTOR_PALETTE.stalker;
  const f = e.facing >= 0 ? 1 : -1;
  const ph = t * 6 + e.seed;
  const walk = clamp(Math.abs(e.vx) / 50, 0, 1);
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(f, 1);
  glow(ctx, 0, 2, 26, C.crack, 0.24);
  // legs
  limb(ctx, -3, 8, -4 + Math.sin(ph) * 3 * walk, 16, 4, C.body);
  limb(ctx, 3, 8, 4 + Math.sin(ph + Math.PI) * 3 * walk, 16, 4, C.body);
  // torso — heavy, hunched
  ctx.beginPath();
  ctx.moveTo(-7, 8);
  ctx.quadraticCurveTo(-9, -3, -4, -8);
  ctx.lineTo(4, -8);
  ctx.quadraticCurveTo(9, -3, 7, 8);
  ctx.closePath();
  ctx.fillStyle = C.body;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.edge, 0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  // pauldrons
  fillEllipse(ctx, -8, -6, 4.4, 3.4, C.plate, -0.35);
  fillEllipse(ctx, 8, -6, 4.4, 3.4, C.plate, 0.35);
  ctx.strokeStyle = withAlpha(C.edge, 0.85);
  ctx.lineWidth = 0.9;
  ctx.beginPath(); ctx.ellipse(-8, -6, 4.4, 3.4, -0.35, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(8, -6, 4.4, 3.4, 0.35, 0, TAU); ctx.stroke();
  // core crack — the only place it can be hurt glows
  const pulse = 0.6 + 0.4 * Math.sin(t * 4 + e.seed);
  glow(ctx, 0, 0, 12 * pulse, C.crack, 0.8);
  ctx.strokeStyle = withAlpha(C.crack, 0.9);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -6); ctx.lineTo(-1.4, 0); ctx.lineTo(2, 3.4); ctx.lineTo(0.4, 7.6);
  ctx.stroke();
  // head / mask
  ctx.save();
  ctx.translate(1, -13);
  ctx.beginPath();
  ctx.moveTo(-4.6, 3);
  ctx.quadraticCurveTo(-5.6, -4.4, 0, -5.6);
  ctx.quadraticCurveTo(5.6, -4.4, 4.6, 3);
  ctx.quadraticCurveTo(0, 5.4, -4.6, 3);
  ctx.closePath();
  ctx.fillStyle = C.plate;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.edge, 0.9);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  glow(ctx, -1.6, -0.6, 5, C.eye, 0.85);
  glow(ctx, 1.8, -0.6, 5, C.eye, 0.85);
  ctx.fillStyle = C.eye;
  ctx.beginPath(); ctx.ellipse(-1.6, -0.6, 1.1, 0.8, 0.15, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(1.8, -0.6, 1.1, 0.8, -0.15, 0, TAU); ctx.fill();
  ctx.restore();
  // shield arm
  const guard = e.state === 'guard' ? 1 : 0;
  ctx.save();
  ctx.translate(8 + guard * 3, 0);
  ctx.rotate(-0.15 - guard * 0.3);
  fillRR(ctx, -2, -8, 5, 16, 2, C.plate);
  ctx.strokeStyle = withAlpha(C.crack, 0.5 + guard * 0.4);
  ctx.lineWidth = 1;
  strokeRR(ctx, -2, -8, 5, 16, 2, withAlpha(C.crack, 0.5 + guard * 0.4));
  ctx.restore();
  hurtTint(ctx, e, 26, 34);
  ctx.restore();
}

function drawEel(ctx, e, t) {
  const C = ACTOR_PALETTE.eel;
  const f = e.facing >= 0 ? 1 : -1;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 22, C.glow, 0.3);
  const seg = 7;
  let px = 12, py = 0;
  for (let i = 0; i < seg; i++) {
    const k = i / (seg - 1);
    const nx = 12 - i * 5.4;
    const ny = Math.sin(t * 4 - i * 0.7 + e.seed) * (2 + k * 5);
    const r = lerp(4.4, 1.4, k);
    if (i > 0) limb(ctx, px, py, nx, ny, r * 1.7, i < 3 ? C.body : withAlpha(C.body, 0.9));
    px = nx; py = ny;
  }
  // head
  ctx.beginPath();
  ctx.moveTo(8, -4);
  ctx.quadraticCurveTo(17, -3, 16, 2);
  ctx.quadraticCurveTo(11, 5, 7, 3);
  ctx.closePath();
  ctx.fillStyle = C.body;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.fin, 0.7);
  ctx.lineWidth = 1;
  ctx.stroke();
  // dorsal fin
  ctx.beginPath();
  ctx.moveTo(10, -3.4);
  ctx.quadraticCurveTo(6, -12, 2, -3.6);
  ctx.closePath();
  ctx.fillStyle = withAlpha(C.fin, 0.55);
  ctx.fill();
  glow(ctx, 13.5, -0.6, 6, C.eye, 0.8);
  ctx.fillStyle = C.eye;
  ctx.beginPath(); ctx.ellipse(13.5, -0.6, 1.3, 1.3, 0, 0, TAU); ctx.fill();
  // lure
  glow(ctx, 15, -6, 8, C.glow, 0.7);
  hurtTint(ctx, e, 34, 16);
  ctx.restore();
}

function drawWraith(ctx, e, t) {
  const C = ACTOR_PALETTE.wraith;
  const f = e.facing >= 0 ? 1 : -1;
  const float = Math.sin(t * 2.4 + e.seed) * 2.4;
  ctx.save();
  ctx.translate(e.x, e.y + float);
  ctx.scale(f, 1);
  glow(ctx, 0, -2, 24, C.glow, 0.3);
  // robe
  ctx.beginPath();
  ctx.moveTo(-7, -6);
  ctx.quadraticCurveTo(-10, 6, -6, 13 + Math.sin(t * 3) * 1.4);
  ctx.quadraticCurveTo(-3, 10, 0, 13.5);
  ctx.quadraticCurveTo(3, 10, 6, 13 + Math.sin(t * 3 + 1) * 1.4);
  ctx.quadraticCurveTo(10, 6, 7, -6);
  ctx.quadraticCurveTo(0, -10, -7, -6);
  ctx.closePath();
  ctx.fillStyle = C.robe;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.glow, 0.35);
  ctx.lineWidth = 1;
  ctx.stroke();
  // hood void
  ctx.beginPath();
  ctx.ellipse(0.4, -5, 4.2, 5, 0, 0, TAU);
  ctx.fillStyle = '#08060f';
  ctx.fill();
  const blink = (Math.sin(t * 1.7 + e.seed) > 0.9) ? 0.15 : 1;
  glow(ctx, -1.4, -5, 4.4, C.glow, 0.9 * blink);
  glow(ctx, 2, -5, 4.4, C.glow, 0.9 * blink);
  ctx.fillStyle = C.eye;
  ctx.globalAlpha = blink;
  ctx.beginPath(); ctx.ellipse(-1.4, -5, 0.9, 1.3, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(2, -5, 0.9, 1.3, 0, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
  // bell it carries
  const swing = Math.sin(t * 2.2 + e.seed) * 0.3;
  ctx.save();
  ctx.translate(8, 4);
  ctx.rotate(swing);
  ctx.fillStyle = C.bell;
  ctx.beginPath();
  ctx.moveTo(-3.4, 0);
  ctx.quadraticCurveTo(-3.4, -6, 0, -6.6);
  ctx.quadraticCurveTo(3.4, -6, 3.4, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = withAlpha('#000', 0.3);
  ctx.fillRect(-3.6, 0, 7.2, 1.4);
  glow(ctx, 0, -3, 6, C.glow, 0.5);
  ctx.restore();
  hurtTint(ctx, e, 22, 30);
  ctx.restore();
}

/** Boss renderer. */
export function drawBoss(ctx, b, t) {
  switch (b.id) {
    case 'warden': return drawWarden(ctx, b, t);
    case 'bellwright': return drawBellwright(ctx, b, t);
    case 'aurel': return drawAurel(ctx, b, t);
    default: return drawWarden(ctx, b, t);
  }
}

function drawWarden(ctx, b, t) {
  const C = ACTOR_PALETTE.warden;
  const f = b.facing >= 0 ? 1 : -1;
  const enraged = b.phase >= 2;
  const ph = b.animPhase * TAU;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 58, enraged ? '#ff5a1f' : C.crack, 0.34 + b.phase * 0.06);
  // legs — massive pillars
  const walk = clamp(Math.abs(b.vx) / 60, 0, 1);
  for (const [lx, off] of [[-8, 0], [8, Math.PI]]) {
    const sw = Math.sin(ph + off) * 3 * walk;
    limb(ctx, lx, 6, lx + sw, 22, 7, C.stone2);
    limb(ctx, lx + sw, 22, lx + sw * 1.3, 26, 5.4, C.stone);
  }
  // torso
  ctx.beginPath();
  ctx.moveTo(-13, 8);
  ctx.quadraticCurveTo(-17, -8, -9, -15);
  ctx.lineTo(9, -15);
  ctx.quadraticCurveTo(17, -8, 13, 8);
  ctx.closePath();
  ctx.fillStyle = C.stone2;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.stone, 0.9);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // rib cracks
  const pulse = 0.55 + 0.45 * Math.sin(t * 3.4);
  glow(ctx, 0, -3, 26 * pulse, C.crack, 0.7);
  ctx.strokeStyle = withAlpha(C.crack, 0.9);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-6, -11); ctx.lineTo(2, -4); ctx.lineTo(-3, 1); ctx.lineTo(4, 7);
  ctx.moveTo(7, -10); ctx.lineTo(3, -3);
  ctx.stroke();
  ctx.fillStyle = withAlpha(C.core, 0.9);
  ctx.beginPath(); ctx.ellipse(0, -3, 4.6, 5.4, 0, 0, TAU); ctx.fill();
  glow(ctx, 0, -3, 16, C.core, 0.9);
  // arms
  const armPh = b.animPhase * TAU;
  const swingA = b.state === 'slam' ? -1.2 + b.stateTime * 3 : Math.sin(armPh) * 0.22;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 15, -9);
    ctx.rotate(side * (0.4 + swingA * (side > 0 ? 1 : 0.4)));
    limb(ctx, 0, 0, 0, 12, 6.4, C.stone2);
    ctx.fillStyle = C.stone;
    ctx.beginPath(); ctx.ellipse(0, 15, side === 0 ? 4 : 5, 5.4, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // head
  ctx.save();
  ctx.translate(0, -21);
  fillRR(ctx, -7, -7, 14, 14, 4, C.stone);
  ctx.fillStyle = withAlpha('#000', 0.4);
  ctx.fillRect(-7, -2, 14, 4);
  glow(ctx, -3, -1, 5.4, C.eye, 0.85 + (enraged ? 0.15 : 0));
  glow(ctx, 3, -1, 5.4, C.eye, 0.85 + (enraged ? 0.15 : 0));
  ctx.fillStyle = C.eye;
  ctx.fillRect(-4.4, -2.4, 2.8, 3);
  ctx.fillRect(1.6, -2.4, 2.8, 3);
  // crown of rubble
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 3 - 1.4, -7);
    ctx.lineTo(i * 3, -11 - Math.abs(i) * 1.2);
    ctx.lineTo(i * 3 + 1.4, -7);
    ctx.closePath();
    ctx.fillStyle = C.stone;
    ctx.fill();
  }
  ctx.restore();
  hurtTint(ctx, b, 40, 52);
  ctx.restore();
}

function drawBellwright(ctx, b, t) {
  const C = ACTOR_PALETTE.bellwright;
  const f = b.facing >= 0 ? 1 : -1;
  const float = Math.sin(t * 1.7) * 3;
  ctx.save();
  ctx.translate(b.x, b.y + float);
  ctx.scale(f, 1);
  glow(ctx, 0, 0, 52, C.glow, 0.3);
  // orbiting bells
  const n = 4 + (b.phase >= 2 ? 2 : 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + t * (0.5 + b.phase * 0.15);
    const rx = 34, ry = 12;
    const bx = Math.cos(a) * rx;
    const by = Math.sin(a) * ry - 4;
    const s = 0.7 + (Math.sin(a) + 1) * 0.16;
    glow(ctx, bx, by, 14 * s, C.glow, 0.5);
    ctx.save();
    ctx.translate(bx, by);
    ctx.scale(s, s);
    ctx.fillStyle = C.metal;
    ctx.beginPath();
    ctx.moveTo(-4.4, 0);
    ctx.quadraticCurveTo(-4.4, -8, 0, -8.8);
    ctx.quadraticCurveTo(4.4, -8, 4.4, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = withAlpha('#000', 0.35);
    ctx.fillRect(-4.6, 0, 9.2, 1.8);
    ctx.restore();
  }
  // robe
  ctx.beginPath();
  ctx.moveTo(-9, -10);
  ctx.quadraticCurveTo(-13, 8, -8, 20);
  ctx.quadraticCurveTo(-3, 16, 0, 20.5);
  ctx.quadraticCurveTo(3, 16, 8, 20);
  ctx.quadraticCurveTo(13, 8, 9, -10);
  ctx.quadraticCurveTo(0, -15, -9, -10);
  ctx.closePath();
  ctx.fillStyle = C.robe;
  ctx.fill();
  ctx.strokeStyle = withAlpha(C.trim, 0.5);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  // trim
  ctx.strokeStyle = withAlpha(C.trim, 0.75);
  ctx.beginPath();
  ctx.moveTo(-9, -6); ctx.quadraticCurveTo(0, -2, 9, -6);
  ctx.stroke();
  // hood + mask
  ctx.beginPath();
  ctx.ellipse(0.4, -13, 5.4, 6.2, 0, 0, TAU);
  ctx.fillStyle = '#0b0814';
  ctx.fill();
  const hb = b.state === 'ring' ? 1 : 0;
  glow(ctx, -1.8, -13, 6 + hb * 6, C.glow, 0.85);
  glow(ctx, 2.4, -13, 6 + hb * 6, C.glow, 0.85);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.ellipse(-1.8, -13, 1, 1.6, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(2.4, -13, 1, 1.6, 0, 0, TAU); ctx.fill();
  // grand bell above
  ctx.save();
  ctx.translate(0, -26);
  const tilt = Math.sin(t * 2.6) * (b.state === 'ring' ? 0.5 : 0.14);
  ctx.rotate(tilt);
  glow(ctx, 0, 0, 20, C.glow, 0.4);
  ctx.fillStyle = C.metal;
  ctx.beginPath();
  ctx.moveTo(-7, 2);
  ctx.quadraticCurveTo(-7.6, -12, 0, -14);
  ctx.quadraticCurveTo(7.6, -12, 7, 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = withAlpha('#000', 0.35);
  ctx.fillRect(-7.4, 2, 14.8, 2.4);
  ctx.strokeStyle = withAlpha(C.trim, 0.6);
  ctx.lineWidth = 0.9;
  ctx.beginPath(); ctx.moveTo(-6, -6); ctx.quadraticCurveTo(0, -3.6, 6, -6); ctx.stroke();
  ctx.restore();
  hurtTint(ctx, b, 34, 46);
  ctx.restore();
}

function drawAurel(ctx, b, t) {
  const C = ACTOR_PALETTE.aurel;
  const f = b.facing >= 0 ? 1 : -1;
  const float = Math.sin(t * 1.2) * 4;
  const phase = b.phase;
  ctx.save();
  ctx.translate(b.x, b.y + float);
  ctx.scale(f, 1);
  glow(ctx, 0, -6, 90, phase >= 2 ? '#ff5a8a' : C.aura, 0.26);
  // halo of stars
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + t * 0.22;
    const r = 46 + Math.sin(t * 1.6 + i) * 5;
    const sx = Math.cos(a) * r, sy = Math.sin(a) * r * 0.42 - 6;
    const s = 0.7 + (Math.sin(t * 3 + i * 2) + 1) * 0.5;
    ctx.globalAlpha = 0.35 + s * 0.3;
    ctx.fillStyle = C.star;
    ctx.beginPath(); ctx.arc(sx, sy, 1.1 * s, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }
  // lower body — dissolving robe
  ctx.beginPath();
  ctx.moveTo(-14, -6);
  ctx.quadraticCurveTo(-20, 14, -12, 30);
  ctx.quadraticCurveTo(-6, 24, 0, 32);
  ctx.quadraticCurveTo(6, 24, 12, 30);
  ctx.quadraticCurveTo(20, 14, 14, -6);
  ctx.quadraticCurveTo(0, -14, -14, -6);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, -6, 0, 32);
  g.addColorStop(0, C.body);
  g.addColorStop(1, 'rgba(10,6,20,0)');
  ctx.fillStyle = g;
  ctx.fill();
  // torso
  fillRR(ctx, -13, -26, 26, 26, 9, C.body2);
  ctx.strokeStyle = withAlpha(phase >= 2 ? '#ff5a8a' : C.aura, 0.45);
  ctx.lineWidth = 1.3;
  strokeRR(ctx, -13, -26, 26, 26, 9, withAlpha(phase >= 2 ? '#ff5a8a' : C.aura, 0.45));
  // chest void — the stolen light
  const pulse = 0.55 + 0.45 * Math.sin(t * 2.6);
  glow(ctx, 0, -14, 26 * pulse, phase >= 2 ? '#ff5a8a' : '#fff', 0.75);
  ctx.fillStyle = withAlpha('#000', 0.85);
  ctx.beginPath(); ctx.ellipse(0, -14, 6, 8, 0, 0, TAU); ctx.fill();
  // arms
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 14, -22);
    const sw = Math.sin(b.animPhase * TAU + (side > 0 ? 0 : Math.PI)) * 0.35;
    ctx.rotate(side * (0.5 + sw));
    limb(ctx, 0, 0, 0, 16, 5.4, C.body2);
    glow(ctx, 0, 18, 7, phase >= 2 ? '#ff5a8a' : C.aura, 0.7);
    ctx.restore();
  }
  // head + crown
  ctx.save();
  ctx.translate(0, -36);
  fillRR(ctx, -8, -8, 16, 16, 6, C.body2);
  // crown: broken ring of shards
  for (let i = -3; i <= 3; i++) {
    const h = 10 + Math.abs(i) * -1.4 + (i === 0 ? 3 : 0);
    ctx.beginPath();
    ctx.moveTo(i * 3 - 1.6, -8);
    ctx.lineTo(i * 3, -8 - Math.max(3, h));
    ctx.lineTo(i * 3 + 1.6, -8);
    ctx.closePath();
    ctx.fillStyle = C.crown;
    ctx.fill();
    ctx.strokeStyle = withAlpha(C.aura, 0.4);
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
  // many eyes
  const eyes = phase >= 2 ? 5 : 3;
  for (let i = 0; i < eyes; i++) {
    const ex = -5 + i * (10 / Math.max(1, eyes - 1));
    const ey = -1 + (i % 2 === 0 ? 0 : 1.4);
    glow(ctx, ex, ey, 5, C.eye, 0.9);
    ctx.fillStyle = C.eye;
    ctx.beginPath(); ctx.ellipse(ex, ey, 1.1, 1.5, 0, 0, TAU); ctx.fill();
  }
  // unmoving central eye
  glow(ctx, 0, 3.6, 7, '#fff', 0.8);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.ellipse(0, 3.6, 1.6, 2.2, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#150a20';
  ctx.beginPath(); ctx.ellipse(0, 3.6, 0.7, 1.4, 0, 0, TAU); ctx.fill();
  ctx.restore();
  hurtTint(ctx, b, 48, 70);
  ctx.restore();
}

/* ================================================================ props */

export function drawMote(ctx, m, t) {
  const bob = Math.sin(t * 3 + m.seed * 6) * 2.4;
  const p = 0.7 + 0.3 * Math.sin(t * 6 + m.seed * 2);
  glow(ctx, m.x, m.y + bob, 15 * p, '#ffd79a', 0.75);
  ctx.save();
  ctx.translate(m.x, m.y + bob);
  ctx.rotate(t * 1.4 + m.seed);
  ctx.fillStyle = '#fff6dc';
  ctx.beginPath();
  ctx.moveTo(0, -3.4); ctx.lineTo(2.6, 0); ctx.lineTo(0, 3.4); ctx.lineTo(-2.6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = withAlpha('#ffb347', 0.75);
  ctx.beginPath();
  ctx.moveTo(0, -1.8); ctx.lineTo(1.4, 0); ctx.lineTo(0, 1.8); ctx.lineTo(-1.4, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawBloom(ctx, b, t) {
  const open = b.open01 ?? 1;
  const pulse = 0.8 + 0.2 * Math.sin(t * 2 + b.seed * 3);
  glow(ctx, b.x, b.y - 6, (26 + open * 18) * pulse, b.starved ? '#5a7f9a' : '#9ff3ff', 0.45 * (0.3 + open * 0.7));
  ctx.save();
  ctx.translate(b.x, b.y);
  // stem
  limb(ctx, 0, 0, Math.sin(t * 1.6 + b.seed) * 2, -14, 2, '#2f5a45');
  // petals
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + t * 0.12;
    const len = 5 + open * 7;
    ctx.save();
    ctx.translate(0, -14);
    ctx.rotate(a - Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(0, -len * 0.6, 2.4 + open, len * 0.7, 0, 0, TAU);
    ctx.fillStyle = b.starved ? withAlpha('#4d6d7f', 0.7) : withAlpha('#8fe3d8', 0.66 * (0.4 + open * 0.6));
    ctx.fill();
    ctx.restore();
  }
  // core
  ctx.fillStyle = b.starved ? '#6f8fa3' : '#fff6dc';
  ctx.beginPath(); ctx.ellipse(0, -14, 2.6 + open * 1.6, 2.2 + open * 1.4, 0, 0, TAU); ctx.fill();
  glow(ctx, 0, -14, 12 * (0.4 + open), b.starved ? '#7fbfe0' : '#ffe9a8', 0.7);
  ctx.restore();
}

export function drawPortal(ctx, p, t, active = true) {
  ctx.save();
  ctx.translate(p.x, p.y);
  const col = active ? '#9ff3ff' : '#5a6a8a';
  glow(ctx, 0, 0, 40, col, active ? 0.55 : 0.2);
  for (let i = 0; i < 3; i++) {
    const r = 16 - i * 4 + Math.sin(t * 2 + i) * 1.8;
    ctx.strokeStyle = withAlpha(col, 0.5 - i * 0.12);
    ctx.lineWidth = 2 - i * 0.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * 1.35, t * 0.3 + i, 0, TAU);
    ctx.stroke();
  }
  const swirl = 8;
  for (let i = 0; i < swirl; i++) {
    const a = (i / swirl) * TAU + t * 1.4;
    const rr = 12 + Math.sin(t * 3 + i) * 3;
    ctx.fillStyle = withAlpha(active ? '#fff6dc' : col, 0.7);
    ctx.beginPath();
    ctx.arc(Math.cos(a) * rr, Math.sin(a) * rr * 1.3, 1.5, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

export function drawAbilityOrb(ctx, o, t) {
  const bob = Math.sin(t * 1.8 + o.seed * 4) * 3.4;
  const p = 0.72 + 0.28 * Math.sin(t * 3.4);
  ctx.save();
  ctx.translate(o.x, o.y + bob);
  glow(ctx, 0, 0, 44 * p, '#ffd79a', 0.6);
  glow(ctx, 0, 0, 20 * p, '#fff6dc', 0.8);
  ctx.strokeStyle = withAlpha('#ffe9a8', 0.8);
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 16.5, t * 0.8, t * 0.8 + 1.6); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 16.5, t * 0.8 + Math.PI, t * 0.8 + Math.PI + 1.6); ctx.stroke();
  // glyph
  ctx.save();
  ctx.rotate(Math.sin(t * 0.9) * 0.12);
  ctx.fillStyle = '#2a1f10';
  const g = o.icon || 'bolt';
  ctx.beginPath();
  if (g === 'dash') {
    ctx.moveTo(-4, -6); ctx.lineTo(3, -6); ctx.lineTo(-2, 0); ctx.lineTo(4, 0); ctx.lineTo(-3, 7); ctx.lineTo(0, 1); ctx.lineTo(-4, 1);
  } else if (g === 'wings') {
    ctx.moveTo(0, 4); ctx.quadraticCurveTo(-9, -2, -7, -7); ctx.quadraticCurveTo(-2, -4, 0, -1);
    ctx.quadraticCurveTo(2, -4, 7, -7); ctx.quadraticCurveTo(9, -2, 0, 4);
  } else if (g === 'nova') {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      ctx.moveTo(Math.cos(a) * 2, Math.sin(a) * 2);
      ctx.lineTo(Math.cos(a) * 7, Math.sin(a) * 7);
    }
    ctx.lineWidth = 1.8; ctx.strokeStyle = '#2a1f10';
  } else if (g === 'glide') {
    ctx.moveTo(-7, -3); ctx.quadraticCurveTo(0, 5, 7, -3); ctx.quadraticCurveTo(0, 1, -7, -3);
  } else {
    ctx.moveTo(1, -7); ctx.lineTo(-3, 0); ctx.lineTo(1, 0); ctx.lineTo(-1, 7); ctx.lineTo(3, -1); ctx.lineTo(-1, -1);
  }
  if (g === 'nova') { ctx.stroke(); } else { ctx.closePath(); ctx.fill(); }
  ctx.restore();
  ctx.restore();
}

export function drawCheckpoint(ctx, c, t, lit) {
  ctx.save();
  ctx.translate(c.x, c.y);
  const col = lit ? '#ffb347' : '#5a6a8a';
  // post
  limb(ctx, 0, 0, 0, -22, 2.6, '#3a3128');
  ctx.fillStyle = '#4a4136';
  ctx.beginPath(); ctx.ellipse(0, 0, 6, 2.6, 0, 0, TAU); ctx.fill();
  // cage
  ctx.translate(0, -26);
  if (lit) {
    const flick = 0.85 + 0.15 * Math.sin(t * 11) + 0.06 * Math.sin(t * 23);
    glow(ctx, 0, 0, 26 * flick, col, 0.8);
  }
  ctx.fillStyle = '#7a6a54';
  rrPath(ctx, -4.4, -5, 8.8, 10, 2.4); ctx.fill();
  ctx.fillStyle = withAlpha('#000', 0.4);
  ctx.fillRect(-3.6, -4, 7.2, 8);
  if (lit) {
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.quadraticCurveTo(3, 0, 0, 4.4);
    ctx.quadraticCurveTo(-3, 0, 0, -4);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = withAlpha('#7f8bab', 0.4);
    ctx.fillRect(-2.4, -2, 4.8, 4);
  }
  ctx.restore();
}

export function drawCache(ctx, c, t, opened) {
  ctx.save();
  ctx.translate(c.x, c.y);
  if (!opened) {
    glow(ctx, 0, -4, 22, '#ffd79a', 0.4 + 0.15 * Math.sin(t * 2.4));
  }
  // reliquary box
  fillRR(ctx, -8, -10, 16, 11, 2, opened ? '#3a3128' : '#6a5636');
  ctx.strokeStyle = withAlpha('#e0a552', 0.7);
  ctx.lineWidth = 1;
  strokeRR(ctx, -8, -10, 16, 11, 2, withAlpha('#e0a552', 0.7));
  // lid
  ctx.save();
  ctx.translate(0, -10);
  ctx.rotate(opened ? -1.1 : 0);
  fillRR(ctx, -8, -4, 16, 5, 2, '#7a6440');
  ctx.restore();
  if (!opened) {
    ctx.fillStyle = withAlpha('#ffe9a8', 0.5 + 0.5 * Math.sin(t * 3));
    ctx.beginPath(); ctx.arc(0, -4, 2.2, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

export function drawMovingPlatform(ctx, mp, t) {
  const P = TILE_PALETTE[mp.biome] || TILE_PALETTE.ashen;
  ctx.save();
  ctx.translate(mp.x, mp.y);
  ctx.fillStyle = P.body;
  ctx.fillRect(-mp.w / 2, -mp.h / 2, mp.w, mp.h);
  ctx.fillStyle = P.top2;
  ctx.fillRect(-mp.w / 2, -mp.h / 2, mp.w, mp.h * 0.3);
  ctx.fillStyle = withAlpha(P.edge, 0.6);
  ctx.fillRect(-mp.w / 2, mp.h / 2 - 1.6, mp.w, 1.6);
  // chain / rune glow
  glow(ctx, 0, mp.h / 2 + 2, 10, P.vein, 0.25 + 0.12 * Math.sin(t * 3));
  ctx.restore();
}

export function drawBreakableShards(ctx, br, t) {
  // Fully shattered block: scatter shards that fade out.
  const k = clamp(br.deathTime / 0.6, 0, 1);
  ctx.save();
  ctx.globalAlpha = 1 - k;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + br.seed;
    const d = k * 26;
    ctx.fillStyle = withAlpha(TILE_PALETTE[br.biome]?.body || '#3a3128', 1);
    ctx.save();
    ctx.translate(br.x + Math.cos(a) * d, br.y + Math.sin(a) * d + k * k * 30);
    ctx.rotate(k * 3 * (i % 2 ? 1 : -1));
    ctx.fillRect(-4, -4, 8, 8);
    ctx.restore();
  }
  ctx.restore();
  void t;
}

export function drawProjectile(ctx, pr, t) {
  ctx.save();
  ctx.translate(pr.x, pr.y);
  const f = pr.vx >= 0 ? 1 : -1;
  if (pr.kind === 'bolt') {
    glow(ctx, 0, 0, 20 * pr.scale, pr.umbra ? '#8a6cff' : '#ffe9a8', 0.9);
    ctx.scale(f, 1);
    ctx.fillStyle = pr.umbra ? '#d9c6ff' : '#fff6dc';
    ctx.beginPath();
    ctx.ellipse(0, 0, 7 * pr.scale, 3 * pr.scale, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = withAlpha(pr.umbra ? '#7a5aff' : '#ffb347', 0.6);
    ctx.beginPath();
    ctx.moveTo(-6 * pr.scale, 0);
    ctx.lineTo(-18 * pr.scale, -3.4 * pr.scale);
    ctx.lineTo(-18 * pr.scale, 3.4 * pr.scale);
    ctx.closePath();
    ctx.fill();
  } else if (pr.kind === 'orb') {
    glow(ctx, 0, 0, 16 * pr.scale, pr.color || '#c9a6ff', 0.85);
    ctx.fillStyle = pr.color || '#e6d8ff';
    ctx.beginPath(); ctx.arc(0, 0, 4 * pr.scale, 0, TAU); ctx.fill();
  } else if (pr.kind === 'note') {
    glow(ctx, 0, 0, 14 * pr.scale, '#ffd79a', 0.7);
    ctx.fillStyle = '#fff3cf';
    ctx.beginPath(); ctx.ellipse(0, 0, 3.4, 4.4, Math.sin(t * 8) * 0.4, 0, TAU); ctx.fill();
  } else if (pr.kind === 'wave') {
    ctx.strokeStyle = withAlpha(pr.color || '#ffd79a', 0.8);
    ctx.lineWidth = 3 * pr.scale;
    ctx.beginPath();
    ctx.arc(0, 0, 10 * pr.scale, -0.9, 0.9);
    ctx.stroke();
    glow(ctx, 0, 0, 20 * pr.scale, pr.color || '#ffd79a', 0.5);
  } else {
    glow(ctx, 0, 0, 12, '#ff6b6b', 0.7);
    ctx.fillStyle = '#ffb3b3';
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

export function drawStaticHazard(ctx, h, t) {
  // Rotating blade / saw used in Bell Tower.
  ctx.save();
  ctx.translate(h.x, h.y);
  ctx.rotate(t * h.spin);
  const R = h.r;
  ctx.fillStyle = '#8c93ad';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55);
    ctx.lineTo(Math.cos(a + 0.22) * R, Math.sin(a + 0.22) * R);
    ctx.lineTo(Math.cos(a + 0.44) * R * 0.6, Math.sin(a + 0.44) * R * 0.6);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#5b6079';
  ctx.beginPath(); ctx.arc(0, 0, R * 0.42, 0, TAU); ctx.fill();
  ctx.fillStyle = '#2f3346';
  ctx.beginPath(); ctx.arc(0, 0, R * 0.16, 0, TAU); ctx.fill();
  glow(ctx, 0, 0, R * 1.6, '#9ff3ff', 0.16);
  ctx.restore();
}

export function drawWaterSurface(ctx, y, x1, x2, t, color = '#9ff3ff') {
  ctx.save();
  ctx.strokeStyle = withAlpha(color, 0.5);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  const segs = 24;
  for (let i = 0; i <= segs; i++) {
    const x = lerp(x1, x2, i / segs);
    const yy = y + Math.sin(t * 2.2 + i * 0.7) * 1.6 + Math.sin(t * 3.7 + i * 1.7) * 0.8;
    if (i === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
  }
  ctx.stroke();
  ctx.restore();
}

/** Small UI glyphs reused by the HUD and menus. */
export function drawAbilityIcon(ctx, id, x, y, size, active = true) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 16;
  ctx.scale(s, s);
  const col = active ? '#ffe9a8' : '#5a6480';
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = 1.8;
  glow(ctx, 0, 0, 14, active ? '#ffb347' : '#3a425c', active ? 0.42 : 0.12);
  ctx.beginPath();
  if (id === 'bolt') {
    ctx.moveTo(2, -7); ctx.lineTo(-3, 0); ctx.lineTo(1, 0); ctx.lineTo(-1, 7); ctx.lineTo(3, -1); ctx.lineTo(-1, -1);
    ctx.closePath(); ctx.fill();
  } else if (id === 'dash') {
    ctx.moveTo(-5, -6); ctx.lineTo(1, -6); ctx.lineTo(-3, 0); ctx.lineTo(3, 0); ctx.lineTo(-4, 7); ctx.lineTo(0, 1); ctx.lineTo(-5, 1);
    ctx.closePath(); ctx.fill();
  } else if (id === 'wings') {
    ctx.moveTo(0, 5); ctx.quadraticCurveTo(-10, -2, -8, -8); ctx.quadraticCurveTo(-2, -5, 0, -1);
    ctx.quadraticCurveTo(2, -5, 8, -8); ctx.quadraticCurveTo(10, -2, 0, 5);
    ctx.closePath(); ctx.fill();
  } else if (id === 'nova') {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      ctx.moveTo(Math.cos(a) * 2.6, Math.sin(a) * 2.6);
      ctx.lineTo(Math.cos(a) * 7.4, Math.sin(a) * 7.4);
    }
    ctx.lineWidth = 2; ctx.stroke();
  } else if (id === 'glide') {
    ctx.moveTo(-8, -4); ctx.quadraticCurveTo(0, 5, 8, -4); ctx.quadraticCurveTo(0, 1, -8, -4);
    ctx.closePath(); ctx.fill();
  } else if (id === 'heart') {
    ctx.moveTo(0, 6); ctx.quadraticCurveTo(-8, -1, -4, -6); ctx.quadraticCurveTo(0, -8, 0, -3);
    ctx.quadraticCurveTo(0, -8, 4, -6); ctx.quadraticCurveTo(8, -1, 0, 6);
    ctx.closePath(); ctx.fill();
  } else if (id === 'ember') {
    ctx.moveTo(0, -8); ctx.quadraticCurveTo(6, 0, 0, 7); ctx.quadraticCurveTo(-6, 0, 0, -8);
    ctx.closePath(); ctx.fill();
  } else if (id === 'mote') {
    ctx.moveTo(0, -7); ctx.lineTo(4, 0); ctx.lineTo(0, 7); ctx.lineTo(-4, 0);
    ctx.closePath(); ctx.fill();
  } else {
    ctx.arc(0, 0, 5, 0, TAU); ctx.stroke();
  }
  ctx.restore();
}

/** Boss health pip / phase marker. */
export function drawPhasePip(ctx, x, y, r, filled) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = filled ? '#ff5a1f' : withAlpha('#ff5a1f', 0.25);
  ctx.fill();
  ctx.strokeStyle = withAlpha('#ffd79a', filled ? 0.9 : 0.4);
  ctx.lineWidth = 1;
  ctx.stroke();
}

export { easeInOutSine, mixHex };


/** Ability reward chest — replaces the floating orb presentation while keeping
 * the existing, save-backed ability pickup contract intact. */
export function drawAbilityChest(ctx, orb, t) {
  const bob = Math.sin(t * 2.2 + (orb.seed || 0) * 5) * 2.5;
  const hue = orb.icon === 'dash' ? '#9ff3ff' : orb.icon === 'wings' ? '#c9a6ff' : '#ffcf78';
  ctx.save();
  ctx.translate(orb.x, orb.y + bob);
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(0, -3, 2, 0, -3, 28);
  halo.addColorStop(0, hue + '88');
  halo.addColorStop(1, hue + '00');
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(0, -3, 28, 0, TAU); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';

  // Reinforced chest body.
  const body = ctx.createLinearGradient(0, -2, 0, 15);
  body.addColorStop(0, '#6b536f');
  body.addColorStop(1, '#211d35');
  ctx.fillStyle = body;
  rrPath(ctx, -12, -2, 24, 17, 3); ctx.fill();
  ctx.strokeStyle = withAlpha(hue, 0.9);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Hinged lid swings open after the ability is claimed.
  const open01 = clamp((orb.openT || 0) / 0.58, 0, 1) * (orb.opened ? 1 : 0);
  ctx.save();
  ctx.translate(0, -2);
  ctx.rotate(-open01 * 0.92);
  ctx.fillStyle = '#9a7954';
  rrPath(ctx, -13, -7, 26, 8, 3); ctx.fill();
  ctx.strokeStyle = withAlpha('#fff0c4', 0.75);
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(10, -5); ctx.stroke();
  ctx.restore();

  // Central lock and ability rune.
  ctx.fillStyle = '#e7c98e';
  rrPath(ctx, -3, 2, 6, 8, 1.5); ctx.fill();
  ctx.fillStyle = '#211d35';
  ctx.beginPath(); ctx.arc(0, 5, 1.2, 0, TAU); ctx.fill();
  glow(ctx, 0, -13, 7, hue, 0.8);
  ctx.fillStyle = '#fff8df';
  ctx.beginPath(); ctx.arc(0, -13, 2.2, 0, TAU); ctx.fill();

  // Small orbiting sparks make ability chests distinct from ordinary caches.
  for (let i = 0; i < 3; i++) {
    const a = t * 1.3 + i * TAU / 3;
    const x = Math.cos(a) * 18, y = -5 + Math.sin(a) * 10;
    ctx.globalAlpha = 0.55 + 0.35 * Math.sin(t * 4 + i);
    glow(ctx, x, y, 3.5, hue, 0.8);
  }
  ctx.restore();
}

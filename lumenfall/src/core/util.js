/**
 * LUMENFALL :: core/util.js
 * Pure math / timing / colour helpers. No engine dependencies so this module is
 * unit-testable in plain Node.
 */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const clamp01 = (v) => clamp(v, 0, 1);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b - a === 0 ? 0 : (v - a) / (b - a));
export const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
export const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
export const dist2 = (x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1;
  return dx * dx + dy * dy;
};

/** Move `cur` toward `target` by at most `delta`. Frame-rate independent smoothing. */
export const approach = (cur, target, delta) => {
  if (cur < target) return Math.min(cur + delta, target);
  if (cur > target) return Math.max(cur - delta, target);
  return target;
};

/** Exponential smoothing that is stable across variable frame times. */
export const damp = (cur, target, lambda, dt) =>
  lerp(cur, target, 1 - Math.exp(-lambda * dt));

export const wrap = (v, min, max) => {
  const r = max - min;
  return r <= 0 ? min : min + (((v - min) % r) + r) % r;
};

export const angleLerp = (a, b, t) => {
  let d = wrap(b - a, -Math.PI, Math.PI);
  return a + d * t;
};

/* ------------------------------------------------------------------ easing */
export const easeInQuad = (t) => t * t;
export const easeOutQuad = (t) => t * (2 - t);
export const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t);
export const easeInCubic = (t) => t * t * t;
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);
export const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
export const easeOutBack = (t, s = 1.70158) =>
  1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
export const easeOutElastic = (t) => {
  if (t === 0 || t === 1) return t;
  const p = 0.35;
  return Math.pow(2, -10 * t) * Math.sin(((t - p / 4) * TAU) / p) + 1;
};
export const easeOutBounce = (t) => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

/* ------------------------------------------------------------------- noise */
/** Deterministic, fast value-noise-ish 1D. Good enough for ambience wobble. */
export const noise1 = (x) => {
  const i = Math.floor(x), f = x - i;
  const h = (n) => {
    let s = Math.sin(n * 127.1) * 43758.5453123;
    return s - Math.floor(s);
  };
  const a = h(i), b = h(i + 1);
  const u = f * f * (3 - 2 * f);
  return lerp(a, b, u) * 2 - 1;
};
export const noise2 = (x, y) => {
  const h = (a, b) => {
    let s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  };
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return lerp(
    lerp(h(ix, iy), h(ix + 1, iy), ux),
    lerp(h(ix, iy + 1), h(ix + 1, iy + 1), ux),
    uy
  ) * 2 - 1;
};

/* -------------------------------------------------------------------- rng */
/** Mulberry32 — small, fast, deterministic PRNG for reproducible level dressing. */
export class RNG {
  constructor(seed = 1) {
    this.s = (seed >>> 0) || 1;
  }
  next() {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + this.next() * (b - a); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  chance(p) { return this.next() < p; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
}

const _globalRng = new RNG(Date.now() & 0x7fffffff);
export const rand = (a = 0, b = 1) => _globalRng.range(a, b);
export const randInt = (a, b) => _globalRng.int(a, b);
export const randPick = (arr) => _globalRng.pick(arr);
export const randChance = (p) => _globalRng.chance(p);
export const randSign = () => _globalRng.sign();
export { _globalRng as rng };

/* ------------------------------------------------------------------ colour */
export const rgba = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
export const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
export const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
export const mixHex = (a, b, t) => {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  return rgba(lerp(ca.r, cb.r, t), lerp(ca.g, cb.g, t), lerp(ca.b, cb.b, t));
};

/* ---------------------------------------------------------------- geometry */
export const aabb = (x, y, w, h) => ({ x, y, w, h });
export const rectsOverlap = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const pointInRect = (px, py, r) =>
  px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
export const rectCenter = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Circle vs axis-aligned rect. Used for radial abilities and boss hitboxes. */
export const circleRect = (cx, cy, cr, r) => {
  const nx = clamp(cx, r.x, r.x + r.w);
  const ny = clamp(cy, r.y, r.y + r.h);
  return dist2(cx, cy, nx, ny) <= cr * cr;
};

/** Shortest distance from a point to a rect (0 when inside). */
export const rectDistance = (px, py, r) => {
  const dx = Math.max(r.x - px, 0, px - (r.x + r.w));
  const dy = Math.max(r.y - py, 0, py - (r.y + r.h));
  return Math.hypot(dx, dy);
};

/* ------------------------------------------------------------------- misc */
export const formatTime = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
export const padNum = (n, len = 4) => String(n).padStart(len, '0');

export const now = () =>
  typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

/** Trailing-edge debounce helper. */
export const debounce = (fn, ms) => {
  let id = 0;
  return (...args) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...args), ms);
  };
};

/** Stable shuffle (Fisher-Yates) used for daily-challenge style modifiers. */
export const shuffle = (arr, rnd = _globalRng) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd.next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

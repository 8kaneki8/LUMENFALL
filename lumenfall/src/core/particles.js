/**
 * LUMENFALL :: core/particles.js
 * One pooled, additive-friendly particle system for the whole game. Every
 * preset is authored here so the visual language stays consistent — dust is
 * always the same dust, embers are always the same embers.
 *
 * The pool never allocates during play: dead slots are recycled in place.
 */

import { rand, randSign, clamp, TAU, rgba } from './util.js';

const MAX_PARTICLES = 1400;

/** Visual presets. `count` is per-burst, `spread` in radians around `dir`. */
export const PRESETS = {
  dust:       { count: 6,  life: [0.28, 0.5], speed: [14, 44],  dir: -Math.PI / 2, spread: Math.PI * 0.9, size: [1.6, 3.4], colors: ['#6b5a48', '#8a7660', '#4d4136'], gravity: 120, drag: 3.5, fade: 'out' },
  land:       { count: 12, life: [0.22, 0.46], speed: [40, 110], dir: 0,  spread: Math.PI, size: [2, 4.2], colors: ['#8a7660', '#5c4e3f', '#b9a184'], gravity: 200, drag: 4.6, fade: 'out' },
  spark:      { count: 8,  life: [0.16, 0.36], speed: [70, 190], dir: 0, spread: Math.PI, size: [1.2, 2.6], colors: ['#ffe9a8', '#ffb347', '#ff7a29'], gravity: 90, drag: 2.2, additive: true, fade: 'out' },
  ember:      { count: 3,  life: [0.7, 1.7],   speed: [8, 30],  dir: -Math.PI / 2, spread: Math.PI * 0.6, size: [1, 2.4], colors: ['#ffcf7a', '#ff8b3d'], gravity: -14, drag: 0.7, additive: true, flicker: true, fade: 'out' },
  hit:        { count: 10, life: [0.14, 0.3],  speed: [90, 240], dir: 0, spread: TAU, size: [1.4, 3], colors: ['#ffffff', '#9ff3ff', '#6fd8ff'], gravity: 40, drag: 3, additive: true, fade: 'out' },
  hurt:       { count: 14, life: [0.2, 0.5],   speed: [60, 180], dir: 0, spread: TAU, size: [1.6, 3.6], colors: ['#ff6b6b', '#ff2e63', '#ffd1d1'], gravity: 160, drag: 3.4, additive: true, fade: 'out' },
  blood:      { count: 8,  life: [0.3, 0.7],   speed: [40, 130], dir: -Math.PI / 2, spread: Math.PI, size: [1.4, 3], colors: ['#7de2ff', '#3fa9ff', '#dff8ff'], gravity: 190, drag: 3, fade: 'out' },
  smoke:      { count: 6,  life: [0.5, 1.1],   speed: [10, 36],  dir: -Math.PI / 2, spread: Math.PI * 0.7, size: [3, 8], colors: ['rgba(90,96,120,.6)', 'rgba(60,66,90,.5)'], gravity: -20, drag: 1.4, grow: 2.4, fade: 'out' },
  splash:     { count: 14, life: [0.3, 0.7],   speed: [50, 150], dir: -Math.PI / 2, spread: Math.PI * 0.8, size: [1.4, 3.2], colors: ['#9ff3ff', '#5fc8e8', '#e7fbff'], gravity: 320, drag: 2.4, fade: 'out' },
  motes:      { count: 12, life: [0.4, 0.9],   speed: [30, 100], dir: 0, spread: TAU, size: [1.2, 2.6], colors: ['#ffe9a8', '#ffc061', '#9ff3ff'], gravity: -30, drag: 1.8, additive: true, fade: 'out' },
  nova:       { count: 40, life: [0.3, 0.8],   speed: [120, 400], dir: 0, spread: TAU, size: [1.6, 4.4], colors: ['#ffffff', '#cff6ff', '#9ff3ff', '#ffd79a'], gravity: 0, drag: 2.6, additive: true, fade: 'out' },
  explode:    { count: 26, life: [0.24, 0.7],  speed: [80, 300], dir: 0, spread: TAU, size: [2, 6], colors: ['#fff3cf', '#ffb347', '#ff5a1f', '#8a2b0c'], gravity: 60, drag: 2, additive: true, fade: 'out' },
  shards:     { count: 12, life: [0.5, 1.1],   speed: [80, 220], dir: 0, spread: TAU, size: [2, 4.6], colors: ['#7f8bab', '#4d5876', '#c3cbe4'], gravity: 420, drag: 0.9, rot: true, fade: 'out' },
  heal:       { count: 10, life: [0.5, 1.1],   speed: [16, 54],  dir: -Math.PI / 2, spread: Math.PI * 0.5, size: [1.4, 3], colors: ['#b6ffcf', '#6fe89a', '#e8fff1'], gravity: -40, drag: 1.2, additive: true, fade: 'out' },
  petal:      { count: 4,  life: [2, 4.5],     speed: [6, 20],   dir: Math.PI / 2, spread: Math.PI * 0.4, size: [1.6, 3], colors: ['#c9a6ff', '#8f6fd8', '#ffd1f0'], gravity: 6, drag: 0.35, sway: 22, fade: 'out' },
  bubble:     { count: 4,  life: [1.2, 3],     speed: [10, 30],  dir: -Math.PI / 2, spread: Math.PI * 0.35, size: [1.4, 3.4], colors: ['rgba(180,240,255,.65)', 'rgba(120,200,235,.5)'], gravity: -22, drag: 0.8, sway: 14, fade: 'out' },
  ash:        { count: 4,  life: [2, 5],       speed: [6, 22],   dir: Math.PI / 2, spread: Math.PI * 0.5, size: [1, 2.2], colors: ['rgba(200,190,175,.5)', 'rgba(140,130,118,.4)'], gravity: 10, drag: 0.4, sway: 30, fade: 'out' },
  note:       { count: 6,  life: [0.7, 1.4],   speed: [20, 60],  dir: -Math.PI / 2, spread: Math.PI * 0.5, size: [1.6, 3], colors: ['#ffd79a', '#fff3cf', '#9ff3ff'], gravity: -18, drag: 1.1, additive: true, fade: 'out' },
  shadow:     { count: 8,  life: [0.3, 0.75],  speed: [30, 110], dir: 0, spread: TAU, size: [2.4, 6], colors: ['rgba(24,10,36,.75)', 'rgba(58,20,80,.55)'], gravity: -30, drag: 1.6, grow: 1.6, fade: 'out' },
};

export class Particles {
  constructor(max = MAX_PARTICLES) {
    this.max = max;
    this.pool = new Array(max);
    for (let i = 0; i < max; i++) this.pool[i] = this._blank();
    this.cursor = 0;
    this.live = 0;
    this.timeScale = 1;
    this.density = 1; // جودة الجسيمات: 0.5 خفيف · 1 كامل (من الإعدادات)
  }

  _blank() {
    return {
      active: false, x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0,
      life: 0, maxLife: 1, size: 2, size0: 2, grow: 0,
      r: 255, g: 255, b: 255, a: 1, a0: 1, colorStr: null,
      gravity: 0, drag: 1, additive: false, flicker: false,
      rot: 0, vr: 0, hasRot: false, sway: 0, swayPhase: 0, shape: 0, t: 0,
    };
  }

  clear() {
    for (const p of this.pool) p.active = false;
    this.live = 0;
  }

  _next() {
    // Ring allocation: oldest particles are recycled when the pool saturates.
    for (let i = 0; i < this.max; i++) {
      const idx = (this.cursor + i) % this.max;
      if (!this.pool[idx].active) { this.cursor = (idx + 1) % this.max; return this.pool[idx]; }
    }
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    return p;
  }

  /**
   * Emit a named preset at a point.
   * @param {string} name key of PRESETS
   * @param {number} x
   * @param {number} y
   * @param {object} [opts] { count, scale, dir, speedScale, color, lifeScale, spread, vx, vy }
   */
  emit(name, x, y, opts = {}) {
    const P = PRESETS[name];
    if (!P) return;
    const count = Math.max(1, Math.round((opts.count ?? P.count) * (opts.countScale ?? 1) * clamp(this.density ?? 1, 0.25, 1)));
    const dir = opts.dir ?? P.dir ?? 0;
    const spread = opts.spread ?? P.spread ?? 0;
    for (let i = 0; i < count; i++) this.spawn(name, P, x, y, dir, spread, opts);
  }

  /** Emit along a horizontal line — good for dust trails and impact smears. */
  emitLine(name, x1, y1, x2, y2, opts = {}) {
    const P = PRESETS[name];
    if (!P) return;
    const count = Math.max(1, Math.round(opts.count ?? P.count));
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      this.spawn(name, P, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, opts.dir ?? P.dir ?? 0, opts.spread ?? P.spread ?? 0, opts);
    }
  }

  spawn(name, P, x, y, dir, spread, opts = {}) {
    void name;
    const p = this._next();
    const lifeScale = opts.lifeScale ?? 1;
    const speedScale = opts.speedScale ?? 1;
    const sizeScale = opts.sizeScale ?? 1;

    p.active = true;
    p.x = x + (opts.ox ?? 0);
    p.y = y + (opts.oy ?? 0);
    p.px = p.x; p.py = p.y;
    p.maxLife = rand(P.life[0], P.life[1]) * lifeScale;
    p.life = p.maxLife;
    const ang = dir + rand(-spread / 2, spread / 2);
    const sp = rand(P.speed[0], P.speed[1]) * speedScale;
    p.vx = Math.cos(ang) * sp + (opts.vx ?? 0);
    p.vy = Math.sin(ang) * sp + (opts.vy ?? 0);
    p.size0 = rand(P.size[0], P.size[1]) * sizeScale;
    p.size = p.size0;
    p.grow = P.grow || 0;
    p.gravity = P.gravity || 0;
    p.drag = P.drag ?? 1;
    p.additive = !!P.additive;
    p.flicker = !!P.flicker;
    p.hasRot = !!P.rot;
    p.rot = p.hasRot ? rand(0, TAU) : 0;
    p.vr = p.hasRot ? rand(-8, 8) : 0;
    p.sway = P.sway || 0;
    p.swayPhase = rand(0, TAU);
    p.shape = opts.shape ?? (p.hasRot ? 1 : 0);
    p.t = 0;

    const col = opts.color || (P.colors && P.colors.length ? P.colors[Math.floor(rand(0, P.colors.length)) % P.colors.length] : '#fff');
    p.colorStr = col;
    const rgb = parseColor(col);
    p.r = rgb.r; p.g = rgb.g; p.b = rgb.b;
    p.a0 = opts.alpha ?? rgb.a;
    p.a = p.a0;
    return p;
  }

  /** Ad-hoc spawn with explicit fields (used for bespoke one-off effects). */
  spawnCustom(cfg) {
    const p = this._next();
    p.active = true;
    p.x = cfg.x; p.y = cfg.y; p.px = p.x; p.py = p.y;
    p.vx = cfg.vx || 0; p.vy = cfg.vy || 0;
    p.maxLife = cfg.life || 0.6;
    p.life = p.maxLife;
    p.size0 = cfg.size || 2; p.size = p.size0;
    p.grow = cfg.grow || 0;
    p.gravity = cfg.gravity || 0;
    p.drag = cfg.drag ?? 1;
    p.additive = !!cfg.additive;
    p.flicker = !!cfg.flicker;
    p.hasRot = !!cfg.rot; p.rot = rand(0, TAU); p.vr = p.hasRot ? rand(-6, 6) : 0;
    p.sway = cfg.sway || 0; p.swayPhase = rand(0, TAU);
    p.shape = cfg.shape || 0;
    p.t = 0;
    p.colorStr = cfg.color || '#fff';
    const rgb = parseColor(p.colorStr);
    p.r = rgb.r; p.g = rgb.g; p.b = rgb.b;
    p.a0 = cfg.alpha ?? rgb.a; p.a = p.a0;
    return p;
  }

  update(dt) {
    dt *= this.timeScale;
    let live = 0;
    for (const p of this.pool) {
      if (!p.active) continue;
      p.t += dt;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      live++;
      p.px = p.x; p.py = p.y;
      p.vy += p.gravity * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy *= d;
      if (p.sway) p.vx += Math.sin(p.t * 2.4 + p.swayPhase) * p.sway * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.grow) p.size += p.grow * dt;
      if (p.hasRot) p.rot += p.vr * dt;
      const k = p.life / p.maxLife;
      p.a = p.a0 * (k > 0.75 ? 1 : k / 0.75);
      if (p.flicker) p.a *= 0.72 + 0.28 * Math.sin(p.t * 42 + p.swayPhase);
    }
    this.live = live;
  }

  draw(ctx, cam = null) {
    let additive = null;
    let lastColor = null;
    let lastAlpha = -1;
    ctx.save();
    for (const p of this.pool) {
      if (!p.active) continue;
      if (cam && !cam.isVisible(p.x - p.size, p.y - p.size, p.size * 2, p.size * 2, 24)) continue;
      if (additive !== p.additive) {
        ctx.globalCompositeOperation = p.additive ? 'lighter' : 'source-over';
        additive = p.additive;
      }
      // تقليل تغييرات حالة الكانفس في الحلقة الساخنة: ألفا مكمّاة ولون مخزّن.
      const alpha = Math.round(clamp(p.a, 0, 1) * 32) / 32;
      if (alpha !== lastAlpha) { ctx.globalAlpha = alpha; lastAlpha = alpha; }
      if (p.colorStr !== lastColor) { ctx.fillStyle = p.colorStr; lastColor = p.colorStr; }
      if (p.hasRot) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 6, p.size, p.size / 3);
        ctx.restore();
      } else {
        const s = p.size;
        ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /** Cheap circular draws for glowy FX when the art direction calls for it. */
  drawSoft(ctx, cam = null) {
    ctx.save();
    for (const p of this.pool) {
      if (!p.active) continue;
      if (cam && !cam.isVisible(p.x - p.size * 2, p.y - p.size * 2, p.size * 4, p.size * 4, 24)) continue;
      ctx.globalCompositeOperation = p.additive ? 'lighter' : 'source-over';
      ctx.globalAlpha = clamp(p.a * 0.75, 0, 1);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2);
      g.addColorStop(0, p.colorStr);
      g.addColorStop(1, rgba(p.r, p.g, p.b, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 2, 0, TAU);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /** Ambient drift emitters (weather / biome mood). */
  ambientTick(dt, biome, cam) {
    this._amb = (this._amb || 0) + dt;
    const rate = biome && biome.ambientRate ? biome.ambientRate : 0;
    if (!rate) return;
    const interval = 1 / rate;
    while (this._amb > interval) {
      this._amb -= interval;
      const r = cam.visibleRect(40);
      const x = r.x + rand(0, r.w);
      const y = r.y + rand(0, r.h * 0.9);
      if (biome.ambientParticle) this.emit(biome.ambientParticle, x, y, { count: 1 });
    }
    void randSign;
  }
}

const _cache = new Map();
function parseColor(c) {
  if (_cache.has(c)) return _cache.get(c);
  let out = { r: 255, g: 255, b: 255, a: 1 };
  if (typeof c === 'string') {
    if (c[0] === '#') {
      const h = c.slice(1);
      const full = h.length === 3 ? h.split('').map((ch) => ch + ch).join('') : h;
      const n = parseInt(full, 16);
      out = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    } else if (c.startsWith('rgba') || c.startsWith('rgb')) {
      const nums = c.replace(/[^0-9.,]/g, '').split(',').map(Number);
      out = { r: nums[0] || 0, g: nums[1] || 0, b: nums[2] || 0, a: nums.length > 3 ? nums[3] : 1 };
    }
  }
  _cache.set(c, out);
  return out;
}

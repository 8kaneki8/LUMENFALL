/**
 * LUMENFALL :: render/parallax.js
 * Multi-layer parallax backdrops, atmospheric lighting and per-biome weather.
 *
 * Each layer is generated once from a seeded RNG into a repeating pattern strip,
 * then tiled to infinity with a depth-dependent scroll factor. That keeps the
 * draw cost constant regardless of level length while still looking hand-made.
 */

import { TAU, RNG, clamp, lerp, damp, rand } from '../core/util.js';
import { withAlpha as withAlphaSafe } from './art.js';

/* ============================================================ biome data */

export const BIOMES = {
  ashen: {
    name: 'Ashen Rampart',
    sky: ['#241a20', '#4a2c22', '#8a4a28', '#c07a3e'],
    skyStops: [0, 0.42, 0.74, 1],
    horizon: 0.72,
    fog: '#c98a4a', fogAlpha: 0.20,
    sun: { x: 0.74, y: 0.3, r: 150, color: '#ffb347', alpha: 0.42 },
    tint: 'rgba(255,140,60,0.055)',
    layers: [
      { depth: 0.10, kind: 'mountains', color: '#241a18', alpha: 0.95, base: 0.78, scale: 1.5 },
      { depth: 0.24, kind: 'ruins', color: '#2e2119', alpha: 1, base: 0.84, scale: 1.1 },
      { depth: 0.42, kind: 'pillars', color: '#3d2c1f', alpha: 1, base: 0.92, scale: 1 },
      { depth: 0.62, kind: 'rubble', color: '#1d1510', alpha: 1, base: 1.02, scale: 1 },
    ],
    ambientParticle: 'ash', ambientRate: 3.2, weather: 'ashfall',
    ambient: 'wind', music: 'ashen',
    vignette: 0.42,
  },

  glow: {
    name: 'Glowwood',
    sky: ['#071a18', '#0d2c2a', '#164542', '#2a6b58'],
    skyStops: [0, 0.44, 0.76, 1],
    horizon: 0.68,
    fog: '#3fd6b0', fogAlpha: 0.16,
    sun: { x: 0.28, y: 0.24, r: 120, color: '#9ff3ff', alpha: 0.30 },
    tint: 'rgba(60,220,190,0.05)',
    layers: [
      { depth: 0.08, kind: 'stars', color: '#dffcff', alpha: 0.5, base: 0.2, scale: 1 },
      { depth: 0.16, kind: 'trees', color: '#0b2622', alpha: 1, base: 0.80, scale: 1.3, glow: '#4ff0c0' },
      { depth: 0.34, kind: 'trees', color: '#123a32', alpha: 1, base: 0.88, scale: 1, glow: '#6fffd0' },
      { depth: 0.56, kind: 'canopy', color: '#0e2f28', alpha: 1, base: 0.06, scale: 1, glow: '#8fffe0' },
      { depth: 0.74, kind: 'ferns', color: '#081f1b', alpha: 1, base: 1.04, scale: 1, glow: '#4ff0c0' },
    ],
    ambientParticle: 'petal', ambientRate: 2.4, weather: 'petals',
    ambient: 'forest', music: 'glow',
    vignette: 0.38,
  },

  cistern: {
    name: 'Sunken Cistern',
    sky: ['#050d18', '#0a1c30', '#123350', '#1d4c6e'],
    skyStops: [0, 0.4, 0.7, 1],
    horizon: 0.55,
    fog: '#5fc8e8', fogAlpha: 0.22,
    sun: { x: 0.5, y: 0.1, r: 190, color: '#9ff3ff', alpha: 0.22 },
    tint: 'rgba(80,180,230,0.06)',
    layers: [
      { depth: 0.06, kind: 'caustics', color: '#6fd8ff', alpha: 0.25, base: 0.1, scale: 1 },
      { depth: 0.18, kind: 'arches', color: '#0a1c2e', alpha: 1, base: 0.72, scale: 1.2 },
      { depth: 0.38, kind: 'pillars', color: '#102a40', alpha: 1, base: 0.86, scale: 1 },
      { depth: 0.60, kind: 'coral', color: '#0b2030', alpha: 1, base: 1.0, scale: 1, glow: '#7fe0ff' },
      { depth: 0.78, kind: 'rubble', color: '#06121e', alpha: 1, base: 1.06, scale: 1 },
    ],
    ambientParticle: 'bubble', ambientRate: 4.2, weather: 'rain',
    ambient: 'water', music: 'cistern',
    vignette: 0.46,
  },

  tower: {
    name: 'Bell Tower',
    sky: ['#140d22', '#2a1a3d', '#4a2a55', '#7a4a63'],
    skyStops: [0, 0.44, 0.74, 1],
    horizon: 0.82,
    fog: '#c9a6ff', fogAlpha: 0.14,
    sun: { x: 0.2, y: 0.22, r: 110, color: '#ffd79a', alpha: 0.28 },
    tint: 'rgba(190,140,255,0.05)',
    layers: [
      { depth: 0.07, kind: 'stars', color: '#e0d0ff', alpha: 0.6, base: 0.18, scale: 1 },
      { depth: 0.14, kind: 'clouds', color: '#2a1c3c', alpha: 0.7, base: 0.62, scale: 1.6 },
      { depth: 0.30, kind: 'towers', color: '#221636', alpha: 1, base: 0.86, scale: 1.1, glow: '#ffd79a' },
      { depth: 0.52, kind: 'arches', color: '#1a1128', alpha: 1, base: 0.94, scale: 1 },
      { depth: 0.72, kind: 'bells', color: '#120c1e', alpha: 1, base: 0.12, scale: 1, glow: '#ffd79a' },
    ],
    ambientParticle: 'ember', ambientRate: 3.6, weather: 'sparks',
    ambient: 'highWind', music: 'tower',
    vignette: 0.44,
  },

  spire: {
    name: 'Crown Spire',
    sky: ['#05040a', '#0d0a1c', '#1c1436', '#332052'],
    skyStops: [0, 0.42, 0.72, 1],
    horizon: 0.78,
    fog: '#9a7aff', fogAlpha: 0.18,
    sun: { x: 0.5, y: 0.34, r: 230, color: '#c9a6ff', alpha: 0.26 },
    tint: 'rgba(150,110,255,0.06)',
    layers: [
      { depth: 0.05, kind: 'stars', color: '#ffffff', alpha: 0.8, base: 0.16, scale: 1 },
      { depth: 0.13, kind: 'rift', color: '#3a1f6a', alpha: 0.5, base: 0.36, scale: 1.4 },
      { depth: 0.28, kind: 'crystals', color: '#1a1130', alpha: 1, base: 0.88, scale: 1.2, glow: '#c9a6ff' },
      { depth: 0.50, kind: 'pillars', color: '#150e26', alpha: 1, base: 0.98, scale: 1.1, glow: '#9a7aff' },
      { depth: 0.74, kind: 'rubble', color: '#0a0714', alpha: 1, base: 1.06, scale: 1 },
    ],
    ambientParticle: 'shadow', ambientRate: 2.2, weather: 'sparks',
    ambient: 'void', music: 'spire',
    vignette: 0.56,
  },
};

export function getBiome(id) { return BIOMES[id] || BIOMES.ashen; }

/* ======================================================= shape generators */

const gen = {
  mountains(rng, w, h, scale) {
    const out = [];
    let x = -40;
    while (x < w + 40) {
      const width = rng.range(160, 300) * scale;
      const height = rng.range(60, 150) * scale;
      out.push({ x, width, height, jag: rng.range(-14, 14) });
      x += width * rng.range(0.45, 0.7);
    }
    void h;
    return out;
  },
  ruins(rng, w, h, scale) {
    const out = [];
    let x = -30;
    while (x < w + 30) {
      const width = rng.range(40, 110) * scale;
      const height = rng.range(50, 150) * scale;
      const broken = rng.next() < 0.6;
      out.push({ x, width, height, broken, notches: rng.int(0, 3), seed: rng.next() });
      x += width + rng.range(6, 60) * scale;
    }
    void h;
    return out;
  },
  pillars(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 40) {
      const width = rng.range(14, 30) * scale;
      const height = rng.range(90, 230) * scale;
      out.push({ x, width, height, cap: rng.next() < 0.7, seed: rng.next() });
      x += width + rng.range(30, 110) * scale;
    }
    void h;
    return out;
  },
  rubble(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      const width = rng.range(40, 120) * scale;
      const height = rng.range(8, 34) * scale;
      out.push({ x, width, height, points: 4 + rng.int(0, 3) });
      x += width * rng.range(0.4, 0.8);
    }
    void h;
    return out;
  },
  trees(rng, w, h, scale) {
    const out = [];
    let x = -30;
    while (x < w + 30) {
      const trunkH = rng.range(70, 160) * scale;
      const lean = rng.range(-8, 8);
      const r = rng.range(24, 52) * scale;
      const canopy = [];
      const blobs = 3 + rng.int(0, 3);
      for (let i = 0; i < blobs; i++) {
        canopy.push({ dx: rng.range(-r * 0.7, r * 0.7), dy: rng.range(-r * 0.5, r * 0.2), r: rng.range(r * 0.4, r * 0.8) });
      }
      out.push({ x, trunkH, lean, r, canopy });
      x += rng.range(70, 170) * scale;
    }
    void h;
    return out;
  },
  canopy(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      out.push({ x, len: rng.range(40, 140) * scale, sway: rng.range(4, 14), glowR: rng.range(3, 7) });
      x += rng.range(46, 130) * scale;
    }
    void h;
    return out;
  },
  ferns(rng, w, h, scale) {
    const out = [];
    let x = -10;
    while (x < w + 20) {
      const blades = 5 + rng.int(0, 4);
      const hh = rng.range(18, 44) * scale;
      out.push({ x, blades, h: hh, span: rng.range(0.5, 1.1) });
      x += rng.range(14, 40) * scale;
    }
    void h;
    return out;
  },
  stalactites(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      out.push({ x, width: rng.range(14, 44) * scale, height: rng.range(40, 170) * scale });
      x += rng.range(30, 90) * scale;
    }
    void h;
    return out;
  },
  coral(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      const branches = [];
      const n = 3 + rng.int(0, 3);
      for (let i = 0; i < n; i++) {
        branches.push({ a: rng.range(-1.3, 1.3) - Math.PI / 2, len: rng.range(24, 80) * scale, w: rng.range(2, 5) });
      }
      out.push({ x, branches });
      x += rng.range(40, 130) * scale;
    }
    void h;
    return out;
  },
  arches(rng, w, h, scale) {
    const out = [];
    let x = -40;
    while (x < w + 40) {
      const width = rng.range(90, 180) * scale;
      const height = rng.range(110, 230) * scale;
      out.push({ x, width, height, seed: rng.next() });
      x += width + rng.range(60, 200) * scale;
    }
    void h;
    return out;
  },
  towers(rng, w, h, scale) {
    const out = [];
    let x = -30;
    while (x < w + 30) {
      const width = rng.range(50, 110) * scale;
      const height = rng.range(140, 340) * scale;
      const wins = [];
      const rows = Math.floor(height / 34);
      for (let r = 0; r < rows; r++) {
        if (rng.next() < 0.42) wins.push({ dy: -18 - r * 30, dx: rng.range(-width * 0.25, width * 0.25) });
      }
      out.push({ x, width, height, wins, spire: rng.next() < 0.5 });
      x += width + rng.range(30, 130) * scale;
    }
    void h;
    return out;
  },
  bells(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      out.push({ x, chain: rng.range(20, 90), r: rng.range(10, 26) * scale, phase: rng.range(0, TAU) });
      x += rng.range(90, 230) * scale;
    }
    void h;
    return out;
  },
  crystals(rng, w, h, scale) {
    const out = [];
    let x = -20;
    while (x < w + 20) {
      const shards = [];
      const n = 2 + rng.int(0, 3);
      for (let i = 0; i < n; i++) {
        shards.push({ dx: rng.range(-20, 20), hh: rng.range(30, 130) * scale, ww: rng.range(8, 22) * scale, tilt: rng.range(-0.3, 0.3) });
      }
      out.push({ x, shards });
      x += rng.range(70, 190) * scale;
    }
    void h;
    return out;
  },
  clouds(rng, w, h, scale) {
    const out = [];
    let x = -60;
    while (x < w + 60) {
      const puffs = [];
      const n = 3 + rng.int(0, 3);
      const r = rng.range(30, 70) * scale;
      for (let i = 0; i < n; i++) puffs.push({ dx: rng.range(-r * 1.2, r * 1.2), dy: rng.range(-r * 0.3, r * 0.3), r: rng.range(r * 0.5, r) });
      out.push({ x, y: rng.range(0.12, 0.42), puffs });
      x += rng.range(120, 340);
    }
    void h;
    return out;
  },
  stars(rng, w, h, scale) {
    const out = [];
    const n = Math.floor(w / 14);
    for (let i = 0; i < n; i++) {
      out.push({ x: rng.range(0, w), y: rng.range(0, 0.72), r: rng.range(0.6, 1.9), tw: rng.range(0.4, 2.2), ph: rng.range(0, TAU) });
    }
    void h; void scale;
    return out;
  },
  caustics(rng, w, h, scale) {
    const out = [];
    const n = Math.floor(w / 60);
    for (let i = 0; i < n; i++) {
      out.push({ x: rng.range(0, w), y: rng.range(0, 1), r: rng.range(20, 70) * scale, ph: rng.range(0, TAU) });
    }
    void h;
    return out;
  },
  rift(rng, w, h, scale) {
    const out = [];
    const n = Math.floor(w / 260);
    for (let i = 0; i < n; i++) {
      out.push({ x: rng.range(0, w), y: rng.range(0.12, 0.6), r: rng.range(60, 160) * scale, ph: rng.range(0, TAU) });
    }
    void h;
    return out;
  },
};

/* ================================================================== layer */

class Layer {
  constructor(cfg, seed, patternW) {
    this.cfg = cfg;
    this.patternW = patternW;
    const rng = new RNG(seed);
    const fn = gen[cfg.kind] || gen.rubble;
    this.shapes = fn(rng, patternW, 360, cfg.scale || 1);
    this.kind = cfg.kind;
  }

  draw(ctx, cam, viewW, viewH, t) {
    const d = this.cfg.depth;
    const px = cam.x * d;
    const py = cam.y * d * 0.34;
    const baseY = viewH * (this.cfg.base ?? 0.85) - py;
    const startI = Math.floor((px - this.patternW) / this.patternW);
    const endI = Math.ceil((px + viewW) / this.patternW) + 1;
    ctx.save();
    ctx.globalAlpha = this.cfg.alpha ?? 1;
    for (let i = startI; i <= endI; i++) {
      const originX = i * this.patternW - px;
      if (originX > viewW + this.patternW || originX < -this.patternW * 2) continue;
      this._drawShapes(ctx, originX, baseY, viewH, t, d);
    }
    ctx.restore();
  }

  _drawShapes(ctx, ox, baseY, viewH, t, depth) {
    const col = this.cfg.color;
    const gl = this.cfg.glow;
    const k = this.kind;
    const sway = (amp) => Math.sin(t * 0.7 + ox * 0.01) * amp * (1 - depth);

    switch (k) {
      case 'mountains':
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(ox - 60, baseY);
        for (const s of this.shapes) {
          ctx.lineTo(ox + s.x, baseY - s.height);
          ctx.lineTo(ox + s.x + s.width * 0.5, baseY - s.height * 0.55 + s.jag);
          ctx.lineTo(ox + s.x + s.width, baseY - s.height * 0.8);
        }
        ctx.lineTo(ox + this.patternW + 60, baseY);
        ctx.closePath();
        ctx.fill();
        // Rim light on the ridge so peaks separate from the sky.
        ctx.strokeStyle = withAlphaSafe(gl || '#ffd79a', 0.22);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (const s of this.shapes) {
          ctx.moveTo(ox + s.x - s.width * 0.18, baseY - s.height * 0.82);
          ctx.lineTo(ox + s.x, baseY - s.height);
          ctx.lineTo(ox + s.x + s.width * 0.22, baseY - s.height * 0.86);
        }
        ctx.stroke();
        break;

      case 'ruins':
        for (const s of this.shapes) {
          ctx.fillStyle = col;
          ctx.fillRect(ox + s.x, baseY - s.height, s.width, s.height);
          if (s.broken) {
            ctx.fillStyle = withAlphaSafe(col, 0.9);
            ctx.beginPath();
            ctx.moveTo(ox + s.x, baseY - s.height);
            ctx.lineTo(ox + s.x + s.width * 0.5, baseY - s.height + 16);
            ctx.lineTo(ox + s.x + s.width, baseY - s.height + 6);
            ctx.lineTo(ox + s.x + s.width, baseY - s.height - 10);
            ctx.closePath();
            ctx.fill();
          }
          // window slits, a few still lit
          for (let n = 0; n < s.notches; n++) {
            const lit = ((s.seed * 7 + n * 3) % 1) > 0.55;
            ctx.fillStyle = lit
              ? withAlphaSafe(gl || '#ffd79a', 0.34 + 0.14 * Math.sin(t * 1.7 + s.seed * 9 + n))
              : withAlphaSafe('#000', 0.35);
            ctx.fillRect(ox + s.x + s.width * 0.35, baseY - s.height + 20 + n * 26, s.width * 0.3, 10);
          }
          ctx.fillStyle = withAlphaSafe(gl || '#ffd79a', 0.16);
          ctx.fillRect(ox + s.x, baseY - s.height, s.width, 2);
        }
        break;

      case 'pillars':
        for (const s of this.shapes) {
          const w = s.width;
          const h = s.height + sway(1.5);
          ctx.fillStyle = col;
          ctx.fillRect(ox + s.x, baseY - h, w, h);
          ctx.fillStyle = withAlphaSafe('#000', 0.25);
          ctx.fillRect(ox + s.x + w * 0.7, baseY - h, w * 0.3, h);
          if (s.cap) {
            ctx.fillStyle = col;
            ctx.fillRect(ox + s.x - w * 0.3, baseY - h - 8, w * 1.6, 9);
            ctx.fillRect(ox + s.x - w * 0.15, baseY - 6, w * 1.3, 7);
          }
          if (gl) {
            ctx.fillStyle = withAlphaSafe(gl, 0.16 + 0.08 * Math.sin(t * 1.4 + s.seed * 6));
            ctx.fillRect(ox + s.x + w * 0.4, baseY - h + 12, 2, h * 0.6);
          }
        }
        break;

      case 'rubble':
        ctx.fillStyle = col;
        for (const s of this.shapes) {
          ctx.beginPath();
          ctx.moveTo(ox + s.x, baseY + 30);
          const step = s.width / s.points;
          for (let i = 0; i <= s.points; i++) {
            const hh = (i === 0 || i === s.points) ? 2 : s.height * (0.4 + Math.abs(Math.sin(i * 2.3 + s.x)) * 0.6);
            ctx.lineTo(ox + s.x + i * step, baseY - hh);
          }
          ctx.lineTo(ox + s.x + s.width, baseY + 30);
          ctx.closePath();
          ctx.fill();
        }
        break;

      case 'trees':
        for (const s of this.shapes) {
          const sw = sway(2);
          ctx.strokeStyle = col;
          ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(3, s.r * 0.16);
          ctx.beginPath();
          ctx.moveTo(ox + s.x, baseY + 20);
          ctx.quadraticCurveTo(ox + s.x + s.lean * 0.5 + sw, baseY - s.trunkH * 0.5, ox + s.x + s.lean + sw, baseY - s.trunkH);
          ctx.stroke();
          for (const b of s.canopy) {
            ctx.fillStyle = withAlphaSafe(col, 0.95);
            ctx.beginPath();
            ctx.arc(ox + s.x + s.lean + b.dx + sw, baseY - s.trunkH + b.dy, b.r, 0, TAU);
            ctx.fill();
          }
          if (gl) {
            // Moonlit rim on the canopy's upper edge.
            ctx.strokeStyle = withAlphaSafe(gl, 0.28);
            ctx.lineWidth = 1.3;
            for (const b of s.canopy) {
              ctx.beginPath();
              ctx.arc(ox + s.x + s.lean + b.dx + sw, baseY - s.trunkH + b.dy, b.r * 0.96, Math.PI * 1.08, Math.PI * 1.72);
              ctx.stroke();
            }
            for (const b of s.canopy) {
              const a = 0.12 + 0.08 * Math.sin(t * 1.6 + b.dx * 0.1);
              ctx.fillStyle = withAlphaSafe(gl, a);
              ctx.beginPath();
              ctx.arc(ox + s.x + s.lean + b.dx + sw, baseY - s.trunkH + b.dy - b.r * 0.3, b.r * 0.42, 0, TAU);
              ctx.fill();
            }
          }
        }
        break;

      case 'canopy':
        for (const s of this.shapes) {
          const sw = Math.sin(t * 1.1 + s.x * 0.02) * s.sway;
          ctx.strokeStyle = withAlphaSafe(col, 0.9);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ox + s.x, -10);
          ctx.quadraticCurveTo(ox + s.x + sw, s.len * 0.5, ox + s.x + sw * 2, s.len);
          ctx.stroke();
          if (gl) {
            ctx.fillStyle = withAlphaSafe(gl, 0.5 + 0.3 * Math.sin(t * 2.4 + s.x * 0.05));
            ctx.beginPath();
            ctx.arc(ox + s.x + sw * 2, s.len, s.glowR, 0, TAU);
            ctx.fill();
          }
        }
        break;

      case 'ferns':
        for (const s of this.shapes) {
          const sw = Math.sin(t * 1.3 + s.x * 0.03) * 3;
          ctx.strokeStyle = withAlphaSafe(col, 0.95);
          ctx.lineWidth = 1.6;
          for (let i = 0; i < s.blades; i++) {
            const a = -Math.PI / 2 + (i / (s.blades - 1) - 0.5) * s.span * 1.6;
            ctx.beginPath();
            ctx.moveTo(ox + s.x, baseY + 20);
            ctx.quadraticCurveTo(
              ox + s.x + Math.cos(a) * s.h * 0.6 + sw,
              baseY + 20 - s.h * 0.7,
              ox + s.x + Math.cos(a) * s.h * 1.05 + sw * 1.4,
              baseY + 20 - s.h
            );
            ctx.stroke();
          }
          if (gl) {
            ctx.fillStyle = withAlphaSafe(gl, 0.14);
            ctx.beginPath();
            ctx.arc(ox + s.x, baseY + 4, s.h * 0.45, 0, TAU);
            ctx.fill();
          }
        }
        break;

      case 'arches':
        for (const s of this.shapes) {
          ctx.fillStyle = col;
          const w = s.width, h = s.height;
          ctx.fillRect(ox + s.x, baseY - h, w * 0.26, h);
          ctx.fillRect(ox + s.x + w * 0.74, baseY - h, w * 0.26, h);
          ctx.beginPath();
          ctx.moveTo(ox + s.x, baseY - h * 0.62);
          ctx.quadraticCurveTo(ox + s.x + w * 0.5, baseY - h * 1.16, ox + s.x + w, baseY - h * 0.62);
          ctx.lineTo(ox + s.x + w, baseY - h * 0.52);
          ctx.quadraticCurveTo(ox + s.x + w * 0.5, baseY - h * 1.02, ox + s.x, baseY - h * 0.52);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = withAlphaSafe(gl || '#9ff3ff', 0.18);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(ox + s.x, baseY - h * 0.62);
          ctx.quadraticCurveTo(ox + s.x + w * 0.5, baseY - h * 1.16, ox + s.x + w, baseY - h * 0.62);
          ctx.stroke();
        }
        break;

      case 'towers':
        for (const s of this.shapes) {
          ctx.fillStyle = col;
          const w = s.width, h = s.height;
          ctx.fillRect(ox + s.x, baseY - h, w, h);
          if (s.spire) {
            ctx.beginPath();
            ctx.moveTo(ox + s.x - 4, baseY - h);
            ctx.lineTo(ox + s.x + w / 2, baseY - h - 46);
            ctx.lineTo(ox + s.x + w + 4, baseY - h);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.fillRect(ox + s.x - 5, baseY - h - 8, w + 10, 9);
          }
          if (gl) {
            for (const win of s.wins) {
              const flick = 0.5 + 0.5 * Math.sin(t * 1.8 + win.dy * 0.2 + s.x);
              ctx.fillStyle = withAlphaSafe(gl, 0.35 * flick);
              ctx.fillRect(ox + s.x + w / 2 + win.dx - 3, baseY + win.dy, 6, 9);
            }
          }
        }
        break;

      case 'bells':
        for (const s of this.shapes) {
          const swing = Math.sin(t * 1.5 + s.phase) * 0.28;
          ctx.save();
          ctx.translate(ox + s.x, 0);
          ctx.rotate(swing);
          ctx.strokeStyle = withAlphaSafe(col, 0.9);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(0, 0); ctx.lineTo(0, s.chain);
          ctx.stroke();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(-s.r, s.chain + s.r * 1.6);
          ctx.quadraticCurveTo(-s.r * 1.1, s.chain - s.r * 0.6, 0, s.chain - s.r * 0.9);
          ctx.quadraticCurveTo(s.r * 1.1, s.chain - s.r * 0.6, s.r, s.chain + s.r * 1.6);
          ctx.closePath();
          ctx.fill();
          if (gl) {
            ctx.fillStyle = withAlphaSafe(gl, 0.12);
            ctx.beginPath();
            ctx.arc(0, s.chain + s.r * 0.4, s.r * 1.5, 0, TAU);
            ctx.fill();
          }
          ctx.restore();
        }
        break;

      case 'crystals':
        for (const s of this.shapes) {
          for (const c of s.shards) {
            ctx.save();
            ctx.translate(ox + s.x + c.dx, baseY);
            ctx.rotate(c.tilt);
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(-c.ww / 2, 0);
            ctx.lineTo(0, -c.hh);
            ctx.lineTo(c.ww / 2, 0);
            ctx.closePath();
            ctx.fill();
            if (gl) {
              ctx.fillStyle = withAlphaSafe(gl, 0.14 + 0.1 * Math.sin(t * 1.2 + c.dx));
              ctx.beginPath();
              ctx.moveTo(-c.ww * 0.2, 0);
              ctx.lineTo(0, -c.hh * 0.8);
              ctx.lineTo(c.ww * 0.2, 0);
              ctx.closePath();
              ctx.fill();
            }
            ctx.restore();
          }
        }
        break;

      case 'clouds':
        for (const s of this.shapes) {
          const y = viewH * s.y + sway(3);
          for (const p of s.puffs) {
            ctx.fillStyle = withAlphaSafe(col, 0.85);
            ctx.beginPath();
            ctx.arc(ox + s.x + p.dx, y + p.dy, p.r, 0, TAU);
            ctx.fill();
          }
        }
        break;

      case 'stars':
        for (const s of this.shapes) {
          const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * s.tw + s.ph));
          ctx.globalAlpha = (this.cfg.alpha ?? 1) * tw;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(ox + s.x, viewH * s.y, s.r, 0, TAU);
          ctx.fill();
          if (s.r > 1.45) { // four-point sparkle on bright stars only
            const L = s.r * 3.4 * tw;
            ctx.globalAlpha = (this.cfg.alpha ?? 1) * tw * 0.55;
            ctx.strokeStyle = col;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(ox + s.x - L, viewH * s.y); ctx.lineTo(ox + s.x + L, viewH * s.y);
            ctx.moveTo(ox + s.x, viewH * s.y - L); ctx.lineTo(ox + s.x, viewH * s.y + L);
            ctx.stroke();
          }
          ctx.globalAlpha = this.cfg.alpha ?? 1;
        }
        break;

      case 'caustics':
        for (const s of this.shapes) {
          ctx.fillStyle = withAlphaSafe(col, 0.06 + 0.05 * Math.sin(t * 0.9 + s.ph));
          ctx.beginPath();
          ctx.ellipse(ox + s.x + Math.sin(t * 0.4 + s.ph) * 20, viewH * s.y, s.r, s.r * 0.35, 0, 0, TAU);
          ctx.fill();
        }
        break;

      case 'rift':
        for (const s of this.shapes) {
          const g = ctx.createRadialGradient(ox + s.x, viewH * s.y, 0, ox + s.x, viewH * s.y, s.r);
          g.addColorStop(0, withAlphaSafe(col, 0.55));
          g.addColorStop(1, withAlphaSafe(col, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(ox + s.x, viewH * s.y, s.r * (0.9 + 0.1 * Math.sin(t * 0.6 + s.ph)), 0, TAU);
          ctx.fill();
        }
        break;

      default:
        break;
    }
  }
}

/* ============================================================== backdrop */

export class Backdrop {
  /**
   * @param {string} biomeId
   * @param {{seed?:number, worldWidth?:number, weather?:string|null}} [opts]
   */
  constructor(biomeId, opts = {}) {
    this.biomeId = biomeId;
    this.biome = getBiome(biomeId);
    this.seed = opts.seed ?? 1337;
    this.patternW = Math.max(640, Math.ceil((opts.worldWidth || 3200) / 3));
    this.layers = this.biome.layers.map((cfg, i) => new Layer(cfg, this.seed + i * 7919, this.patternW));
    this.t = 0;
    // Weather resolution: explicit opt > biome data (region biomes declare
    // weather in regions.js) > thematic default per biome id.
    const WEATHER_BY_BIOME = {
      cistern: 'rain', tower: 'sparks', ashen: 'ashfall', glow: 'petals', spire: 'sparks',
      'frozen-cathedral': 'snow', 'forgotten-forest': 'petals', 'lost-gardens': 'petals',
      'hollow-mines': 'ashfall', 'cursed-library': 'ashfall', 'shadow-world': 'sparks',
      'old-castle': 'rain',
    };
    this.weather = opts.weather ?? this.biome.weather ?? WEATHER_BY_BIOME[biomeId] ?? null;
    this._weatherSeed = new RNG(this.seed + 99);
    this._drops = null;
    this.skyOffset = 0;
    this.lightFlash = 0;
    this._flashTimer = rand(6, 16);
    this.embers = [];
    for (let i = 0; i < 26; i++) {
      this.embers.push({
        x: rand(0, 1), y: rand(0, 1), s: rand(0.5, 1.8),
        vy: rand(0.01, 0.05), vx: rand(-0.01, 0.01), ph: rand(0, TAU),
      });
    }
  }

  update(dt, cam) {
    this.t += dt;
    this.skyOffset = cam ? cam.x * 0.02 : 0;

    if (this.weather) {
      this._flashTimer -= dt;
      if (this._flashTimer <= 0) {
        this._flashTimer = rand(7, 20);
        if (this.weather === 'rain') this.lightFlash = 0.55;
      }
      this.lightFlash = Math.max(0, this.lightFlash - dt * 1.6);
      if (!this._drops) this._initDrops(cam);
      const w = 1;
      for (const d of this._drops) {
        d.y += d.vy * dt * w;
        d.x += d.vx * dt;
        if (this.weather === 'snow' || this.weather === 'petals') {
          d.x += Math.sin(this.t * 1.7 + (d.ph || 0)) * 0.03 * dt;
        }
        if (d.y > 1.15) { d.y = -0.1; d.x = this._weatherSeed.next(); }
        if (d.x > 1.1) d.x -= 1.2;
        if (d.x < -0.1) d.x += 1.2;
      }
    }
    for (const e of this.embers) {
      e.y -= e.vy * dt;
      e.x += e.vx * dt;
      if (e.y < -0.05) { e.y = 1.05; e.x = rand(0, 1); }
      if (e.x < -0.05) e.x = 1.05;
      if (e.x > 1.05) e.x = -0.05;
    }
  }

  _initDrops(cam) {
    const n = this.weather === 'rain' ? 130
      : this.weather === 'snow' ? 110
      : this.weather === 'petals' || this.weather === 'ashfall' ? 60 : 70;
    this._drops = [];
    for (let i = 0; i < n; i++) {
      const w = this.weather;
      this._drops.push({
        x: this._weatherSeed.next(),
        y: this._weatherSeed.next(),
        vy: w === 'rain' ? this._weatherSeed.range(0.9, 1.5)
          : w === 'snow' ? this._weatherSeed.range(0.10, 0.24)
          : w === 'petals' ? this._weatherSeed.range(0.06, 0.16)
          : w === 'ashfall' ? this._weatherSeed.range(0.08, 0.2)
          : this._weatherSeed.range(0.15, 0.4),
        vx: w === 'rain' ? this._weatherSeed.range(-0.16, -0.08)
          : w === 'snow' || w === 'petals' ? this._weatherSeed.range(-0.05, 0.05)
          : this._weatherSeed.range(-0.03, 0.03),
        len: w === 'rain' ? this._weatherSeed.range(8, 20) : 2,
        ph: this._weatherSeed.range(0, TAU),
        s: this._weatherSeed.range(0.8, 2.2),
      });
    }
    void cam;
  }

  /** Paints sky gradient, celestial body and the parallax layers behind gameplay. */
  draw(ctx, cam, viewW, viewH) {
    const b = this.biome;
    const g = ctx.createLinearGradient(0, 0, 0, viewH);
    b.sky.forEach((c, i) => g.addColorStop(b.skyStops[i] ?? i / (b.sky.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, viewW, viewH);

    // stars layer gets drawn inside the layer stack; here only the celestial body
    if (b.sun) {
      const sx = viewW * b.sun.x - this.skyOffset;
      const sy = viewH * b.sun.y;
      const rg = ctx.createRadialGradient(sx, sy, 0, sx, sy, b.sun.r * 2.4);
      rg.addColorStop(0, this._rgba(b.sun.color, b.sun.alpha));
      rg.addColorStop(0.3, this._rgba(b.sun.color, b.sun.alpha * 0.4));
      rg.addColorStop(1, this._rgba(b.sun.color, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.fillStyle = this._rgba(b.sun.color, b.sun.alpha * 1.5);
      ctx.beginPath();
      ctx.arc(sx, sy, b.sun.r * 0.28, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = this._rgba(b.sun.color, b.sun.alpha * 0.55);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, b.sun.r * (0.42 + 0.02 * Math.sin(this.t * 0.8)), 0, TAU);
      ctx.stroke();
    }

    // drifting embers/spores drawn behind layers
    for (const e of this.embers) {
      const a = 0.10 + 0.16 * Math.abs(Math.sin(this.t * 1.2 + e.ph));
      ctx.fillStyle = this._rgba(b.sun ? b.sun.color : '#ffffff', a);
      ctx.beginPath();
      ctx.arc(e.x * viewW, e.y * viewH, e.s, 0, TAU);
      ctx.fill();
    }
  }

  /** Mid/background layers. Call after draw(), before gameplay. */
  drawBack(ctx, cam, viewW, viewH) {
    for (const l of this.layers) l.draw(ctx, cam, viewW, viewH, this.t);
    this._drawFog(ctx, cam, viewW, viewH, 0.55);
  }

  /** Foreground layers with depth > 1 (they move faster than the camera). */
  drawFront(ctx, cam, viewW, viewH) {
    this._drawFog(ctx, cam, viewW, viewH, 1);
    void ctx; void cam; void viewW; void viewH;
  }

  _drawFog(ctx, cam, viewW, viewH, strength) {
    const b = this.biome;
    if (!b.fog || b.fogAlpha <= 0) return;
    const y = viewH * clamp(b.horizon, 0, 1) - cam.y * 0.06;
    const g = ctx.createLinearGradient(0, y - viewH * 0.34, 0, y + viewH * 0.18);
    g.addColorStop(0, this._rgba(b.fog, 0));
    g.addColorStop(0.55, this._rgba(b.fog, b.fogAlpha * strength));
    g.addColorStop(1, this._rgba(b.fog, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, viewW, viewH);
    // A thinner, faster-drifting fog band near the horizon for depth.
    const drift = ((cam.x * 0.12 + this.t * 9) % (viewW + 360)) - 180;
    const bg = ctx.createRadialGradient(drift, y, 0, drift, y, 260);
    bg.addColorStop(0, this._rgba(b.fog, b.fogAlpha * strength * 0.8));
    bg.addColorStop(1, this._rgba(b.fog, 0));
    ctx.fillStyle = bg;
    ctx.fillRect(drift - 260, y - 70, 520, 140);
  }

  /** Weather pass drawn above gameplay (rain streaks, sparks). */
  drawWeather(ctx, cam, viewW, viewH) {
    if (!this.weather || !this._drops) return;
    const b = this.biome;
    if (this.weather === 'rain') {
      ctx.save();
      ctx.strokeStyle = this._rgba(b.fog, 0.22);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const d of this._drops) {
        const x = d.x * viewW, y = d.y * viewH;
        ctx.moveTo(x, y);
        ctx.lineTo(x + d.vx * 30, y + d.len);
      }
      ctx.stroke();
      ctx.restore();
      if (this.lightFlash > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = this.lightFlash * 0.3;
        ctx.fillStyle = '#cfefff';
        ctx.fillRect(0, 0, viewW, viewH);
        ctx.restore();
      }
    } else if (this.weather === 'snow' || this.weather === 'petals' || this.weather === 'ashfall') {
      ctx.save();
      for (const d of this._drops) {
        const x = d.x * viewW + Math.sin(this.t * 1.7 + (d.ph || 0)) * 6;
        const y = d.y * viewH;
        if (this.weather === 'snow') {
          ctx.fillStyle = `rgba(235,248,255,${0.35 + 0.4 * Math.abs(Math.sin(this.t + (d.ph || 0)))})`;
          ctx.beginPath(); ctx.arc(x, y, d.s || 1.4, 0, TAU); ctx.fill();
        } else if (this.weather === 'petals') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(this.t * 1.4 + (d.ph || 0));
          ctx.fillStyle = 'rgba(255,190,220,0.55)';
          ctx.beginPath(); ctx.ellipse(0, 0, 3.2, 1.6, 0, 0, TAU); ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(210,190,170,0.4)';
          ctx.fillRect(x, y, 1.8, 1.8);
        }
      }
      ctx.restore();
    } else if (this.weather === 'sparks') {
      ctx.save();
      for (const d of this._drops) {
        const a = 0.3 + 0.5 * Math.abs(Math.sin(this.t * 3 + d.x * 20));
        ctx.fillStyle = this._rgba('#ffd79a', a);
        ctx.fillRect(d.x * viewW, d.y * viewH, 1.6, 1.6);
      }
      ctx.restore();
    }
    void cam;
  }

  /** Biome colour grade + vignette. Drawn last, in screen space. */
  drawGrade(ctx, viewW, viewH, darkness01 = 0) {
    const b = this.biome;
    if (b.tint) {
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.fillStyle = b.tint;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.restore();
    }
    const v = clamp((b.vignette ?? 0.4) + darkness01 * 0.45, 0, 0.92);
    if (v > 0.01) {
      const g = ctx.createRadialGradient(
        viewW * 0.5, viewH * 0.5, viewH * (0.34 - darkness01 * 0.2),
        viewW * 0.5, viewH * 0.5, viewH * (0.92 - darkness01 * 0.28)
      );
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.62, `rgba(0,0,0,${v * 0.4})`);
      g.addColorStop(1, `rgba(0,0,0,${v})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, viewW, viewH);
    }
  }

  _rgba(hexOrRgb, a) {
    return withAlphaSafe(hexOrRgb, clamp(a, 0, 1));
  }

  /** Smoothed biome transition: cross-fade two backdrops over `dur` seconds. */
  static transition(job, dt) {
    // Implemented inline by PlayScene — helper kept for clarity.
    void job; void dt;
    return 0;
  }
}

export { damp, lerp };

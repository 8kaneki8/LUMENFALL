/**
 * LUMENFALL :: ui/ui.js
 * The shared UI toolkit. Every menu, the pause overlay and the HUD draw
 * through these helpers so typography, spacing and motion stay consistent —
 * one place to change the "feel" of the entire interface.
 *
 * Motion language: rows ease their highlight, values slide when changed and
 * panels breathe on entry. Nothing pops; everything settles.
 */

import { clamp, clamp01, lerp, easeOutCubic, easeOutBack, TAU } from '../core/util.js';
import { hasArabic } from '../core/i18n.js';

export const UI = {
  ink: '#05060c',
  inkSoft: '#0b0f1c',
  text: '#d7deef',
  dim: '#93a5c4',
  faint: '#68779e',
  ember: '#ffb347',
  emberDeep: '#c05a1d',
  lumen: '#9ff3ff',
  lumenDeep: '#2f7d9e',
  danger: '#ff5a6e',
  good: '#7ef0b0',
  violet: '#c9a6ff',
  font: '"Segoe UI", Inter, system-ui, -apple-system, sans-serif',
  mono: 'ui-monospace, Consolas, "SF Mono", monospace',
  // إمكانية وصول (تُضبط من الإعدادات كل إطار): حجم نص وتباين عالٍ.
  textScale: 1,
  highContrast: false,
};

/** Letter-spaced text with optional glow. */
export function text(ctx, str, x, y, opts = {}) {
  let {
    size = 12, align = 'left', color = UI.text, weight = 600, font = UI.font,
    alpha = 1, letter = 0, shadow = 0, shadowColor = '#000', baseline = 'middle',
    glow = 0, glowColor = null,
  } = opts;
  // Arabic must be drawn as one shaped run: per-character letter-spacing
  // would sever letter joining and reverse the reading order.
  if (hasArabic(str)) { letter = 0; font = '"Segoe UI", Tahoma, system-ui, sans-serif'; if (!shadow && !glow) shadow = 2.5; }
  size *= clamp(UI.textScale || 1, 0.85, 1.4);
  if (UI.highContrast) {
    if (color === UI.dim) color = '#c3cbe4';
    else if (color === UI.faint) color = '#9fb0d0';
    shadow = Math.max(shadow, 3);
  }
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  try { ctx.direction = hasArabic(str) ? 'rtl' : 'ltr'; } catch { /* stub ctx */ }
  let drawX = x;
  if (letter) {
    const widths = [];
    let total = 0;
    for (const ch of str) { const w = ctx.measureText(ch).width + letter; widths.push(w); total += w; }
    total -= letter;
    if (align === 'center') drawX = x - total / 2;
    else if (align === 'right') drawX = x - total;
  }
  if (shadow) { ctx.shadowColor = shadowColor; ctx.shadowBlur = shadow; }
  if (glow) { ctx.shadowColor = glowColor || color; ctx.shadowBlur = glow; }
  if (!letter) {
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  } else {
    ctx.fillStyle = color;
    let cx = drawX;
    for (let i = 0; i < str.length; i++) { ctx.fillText(str[i], cx, y); cx += ctx.measureText(str[i]).width + letter; }
  }
  ctx.restore();
}

/** Rounded, bordered panel with an optional soft inner wash. */
export function panel(ctx, x, y, w, h, opts = {}) {
  const {
    r = 8, fill = 'rgba(9,12,22,0.82)', border = 'rgba(159,243,255,0.14)',
    borderW = 1, alpha = 1, wash = null,
  } = opts;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  roundRect(ctx, x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (wash) {
    ctx.save();
    ctx.clip();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, wash);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = borderW; ctx.stroke(); }
  // Inner top highlight: a lit edge so panels read as raised glass.
  ctx.save();
  ctx.beginPath(); roundRect(ctx, x, y, w, h, r); ctx.clip();
  const hg = ctx.createLinearGradient(x, y, x, y + Math.min(18, h));
  hg.addColorStop(0, 'rgba(255,246,221,0.10)');
  hg.addColorStop(1, 'rgba(255,246,221,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(x, y, w, Math.min(18, h));
  ctx.restore();
  ctx.restore();
}

/** Horizontal progress / slider bar. */
export function bar(ctx, x, y, w, h, pct, opts = {}) {
  const {
    track = 'rgba(255,255,255,0.10)', fill = UI.ember, glow = 0, r = h / 2,
    marker = false, markerColor = '#fff', alpha = 1,
  } = opts;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath(); roundRect(ctx, x, y, w, h, r); ctx.fillStyle = track; ctx.fill();
  const fw = Math.max(0, w * clamp01(pct));
  if (fw > 0.5) {
    ctx.save();
    ctx.beginPath(); roundRect(ctx, x, y, Math.max(h, fw), h, r); ctx.clip();
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, fw, h);
    ctx.restore();
    if (glow) { ctx.shadowColor = fill; ctx.shadowBlur = glow; ctx.fillStyle = fill; ctx.fillRect(x, y, fw, h); }
  }
  if (fw > 0.5) { // gloss line along the fill's top edge
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(x + 1, y + 1, Math.max(0, fw - 2), 1);
  }
  // Quarter ticks (boss phase thresholds read at a glance).
  ctx.fillStyle = 'rgba(5,6,12,0.55)';
  for (const q of [0.25, 0.5, 0.75]) ctx.fillRect(x + w * q - 0.5, y + 1, 1, h - 2);
  if (marker) {
    ctx.fillStyle = markerColor;
    ctx.fillRect(x + w * clamp01(pct) - 1, y - 2, 2, h + 4);
  }
  ctx.restore();
}

/** A small key-cap widget used by hints and the Controls screen. */
export function keycap(ctx, label, x, y, opts = {}) {
  const { size = 10, pad = 5, minW = 16, color = UI.text } = opts;
  ctx.save();
  ctx.font = `700 ${size}px ${UI.mono}`;
  const tw = ctx.measureText(label).width;
  const w = Math.max(minW, tw + pad * 2), h = size + 8;
  panel(ctx, x - w, y - h / 2, w, h, {
    r: 4, fill: 'rgba(20,26,44,0.9)', border: 'rgba(159,243,255,0.28)', borderW: 1,
  });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(label, x - w / 2, y + 0.5);
  ctx.restore();
  return w;
}

/** CRT scanline + vignette overlay for the whole frame. */
export function screenGrade(ctx, w, h, opts = {}) {
  const { scanlines = 0.05, vignette = 0.35 } = opts;
  if (vignette > 0) {
    const g = ctx.createRadialGradient(w / 2, h / 2, h * 0.34, w / 2, h / 2, h * 0.92);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${vignette})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  if (scanlines > 0) {
    ctx.save();
    ctx.globalAlpha = scanlines;
    ctx.fillStyle = '#000';
    for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    ctx.restore();
  }
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* ==================================================================== nav */

/**
 * A keyboard/controller navigable list of rows. The owner supplies the rows and
 * reacts to the returned intent; NavList owns focus memory, easing, sound and
 * the "hold to repeat" feel.
 *
 * Row shape:
 *   { label, value?, hint?, disabled?,
 *     onLeft?, onRight?, onConfirm?, adjustOnly?, }
 */
export class NavList {
  constructor(opts = {}) {
    this.x = opts.x ?? 0;
    this.y = opts.y ?? 0;
    this.w = opts.w ?? 240;
    this.rowH = opts.rowH ?? 26;
    this.gap = opts.gap ?? 3;
    this.wrap = opts.wrap !== false;
    this.rows = [];
    this.index = opts.index ?? 0;
    this._smooth = this.index;
    this._valueAnim = new Map();
    this.align = opts.align || 'left';
    this.rtl = !!opts.rtl;
    this.padX = opts.padX ?? 10;
    this.onMove = opts.onMove || null;
  }

  setRows(rows, keepIndex = true) {
    this.rows = rows;
    if (!keepIndex) this.index = 0;
    this.index = clamp(this.index, 0, Math.max(0, rows.length - 1));
  }

  get current() { return this.rows[this.index] || null; }

  move(delta) {
    const n = this.rows.length;
    if (!n) return false;
    let i = this.index + delta;
    if (this.wrap) i = (i % n + n) % n;
    else i = clamp(i, 0, n - 1);
    if (i === this.index) return false;
    this.index = i;
    if (this.onMove) this.onMove(this.current, this.index);
    return true;
  }

  /** Skip disabled rows in the given direction. */
  moveEnabled(delta) {
    const n = this.rows.length;
    if (!n) return false;
    let i = this.index, guard = 0;
    do {
      i += delta;
      if (this.wrap) i = (i % n + n) % n; else i = clamp(i, 0, n - 1);
      guard++;
      if (!this.wrap && (i === 0 || i === n - 1) && this.rows[i] && this.rows[i].disabled) break;
    } while (this.rows[i] && this.rows[i].disabled && guard < n + 2);
    if (i === this.index) return false;
    this.index = i;
    if (this.onMove) this.onMove(this.current, this.index);
    return true;
  }

  /**
   * @returns {{moved:boolean,confirm:object|null,cancel:boolean,adjust:number}}
   */
  update(input) {
    const out = { moved: false, confirm: null, cancel: false, adjust: 0 };
    const nav = input.nav();
    if (nav.y < 0 && this.moveEnabled(-1)) out.moved = true;
    else if (nav.y > 0 && this.moveEnabled(1)) out.moved = true;

    const cur = this.current;
    if (nav.x !== 0) {
      if (cur && typeof cur.onRight === 'function' && nav.x > 0) { cur.onRight(); out.adjust = 1; }
      else if (cur && typeof cur.onLeft === 'function' && nav.x < 0) { cur.onLeft(); out.adjust = -1; }
      else if (nav.x !== 0) out.moved = true;
    }

    if (input.justPressed('CONFIRM') || input.justPressed('ATTACK') || input.justPressed('JUMP')) {
      if (cur && !cur.disabled) out.confirm = cur;
    }
    if (input.justPressed('CANCEL')) out.cancel = true;
    return out;
  }

  draw(ctx, t, opts = {}) {
    const { valueFor = null, iconFor = null, dim = 1 } = opts;
    // Ease the selection highlight.
    this._smooth = lerp(this._smooth, this.index, clamp01(0.32));
    for (let i = 0; i < this.rows.length; i++) {
      const row = this.rows[i];
      const y = this.y + i * (this.rowH + this.gap);
      const sel = i === this.index;
      const near = clamp01(1 - Math.abs(i - this._smooth) * 0.8);
      const rowAlpha = row.disabled ? 0.34 : (0.5 + 0.5 * near);

      // Animated value slide: remember the previous value to flash changes.
      let val = row.value;
      if (valueFor) val = valueFor(row, i) ?? val;
      const prev = this._valueAnim.get(row) ?? val;
      let flash = 0;
      if (prev !== val && typeof val === 'string' && typeof prev === 'string') flash = 1;
      row._flash = Math.max(0, (row._flash || 0) - 0.04);
      if (flash) row._flash = 1;
      this._valueAnim.set(row, val);

      if (sel) {
        const glow = 0.5 + 0.5 * Math.sin(t * 3);
        ctx.save();
        ctx.globalAlpha = 0.9 * dim;
        ctx.beginPath();
        roundRect(ctx, this.x - 4, y - 2, this.w, this.rowH + 4, 6);
        // Highlight fades away from the reading edge (mirrored in RTL).
        const g = this.rtl
          ? ctx.createLinearGradient(this.x + this.w, 0, this.x - 4, 0)
          : ctx.createLinearGradient(this.x - 4, 0, this.x + this.w, 0);
        g.addColorStop(0, `rgba(255,179,71,${0.20 + glow * 0.07})`);
        g.addColorStop(1, 'rgba(255,179,71,0)');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = `rgba(255,179,71,${0.28 + glow * 0.14})`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        // Selection caret (mirrored in RTL).
        const cx = this.rtl ? this.x + this.w + 12 : this.x - 12;
        const bob = Math.sin(t * 6) * 1.2;
        ctx.save();
        ctx.translate(cx + (this.rtl ? -bob : bob), y + this.rowH / 2);
        if (this.rtl) ctx.scale(-1, 1);
        ctx.fillStyle = UI.ember;
        ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(5, 0); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
        ctx.restore();
      }

      const ty = y + this.rowH / 2;
      const labelX = this.rtl
        ? this.x + this.w - this.padX - (iconFor ? 22 : 0)
        : this.x + this.padX + (iconFor ? 22 : 0);
      text(ctx, row.label, labelX, ty, {
        size: row.big ? 15 : 12.5, color: row.disabled ? UI.faint : (sel ? '#fff6dd' : UI.text),
        alpha: rowAlpha * dim, weight: sel ? 700 : 600, letter: 0.4,
        align: this.rtl ? 'right' : 'left',
      });
      if (iconFor) {
        ctx.save();
        ctx.globalAlpha = rowAlpha * dim * (sel ? 1 : 0.7);
        iconFor(ctx, row, this.x + this.padX + 6, ty, sel);
        ctx.restore();
      }
      if (val != null) {
        text(ctx, String(val), this.rtl ? this.x + this.padX : this.x + this.w - this.padX, ty, {
          size: 11.5, align: this.rtl ? 'left' : 'right', color: sel ? UI.ember : UI.dim,
          alpha: rowAlpha * dim, weight: 700, font: UI.mono,
          glow: (row._flash || 0) > 0 ? 8 * (row._flash || 0) : 0,
        });
      }
      if (row.hint) {
        text(ctx, row.hint, this.rtl ? this.x + this.padX : this.x + this.w - this.padX, y + this.rowH - 3, {
          size: 9, align: this.rtl ? 'left' : 'right', color: UI.faint, alpha: rowAlpha * dim * 0.9,
        });
      }
    }
  }
}

/** A big title with an underline flourish, used at the top of every screen. */
export function title(ctx, str, x, y, opts = {}) {
  const { size = 26, color = null, sub = null, align = 'center', glow = 14 } = opts;
  const col = color || UI.ember;
  text(ctx, str, x, y, {
    size, align, color: '#fff6dd', weight: 300, letter: size * 0.16, glow, glowColor: col,
  });
  if (sub) text(ctx, sub, x, y + size * 0.78, { size: 9.5, align, color: UI.dim, letter: 2.4, weight: 600 });
  // Underline.
  const uw = Math.min(200, str.length * size * 0.7 + 40);
  const ux = align === 'center' ? x - uw / 2 : x;
  ctx.save();
  ctx.globalAlpha = 0.5;
  const lg = ctx.createLinearGradient(ux, 0, ux + uw, 0);
  lg.addColorStop(0, 'rgba(255,179,71,0)');
  lg.addColorStop(0.5, 'rgba(255,179,71,0.85)');
  lg.addColorStop(1, 'rgba(255,179,71,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(ux, y + size * 0.52, uw, 1.4);
  ctx.restore();
}

/** Animated transition wipe between scenes; returns 0..1 coverage. */
export class Wipe {
  constructor() { this.t = 0; this.dur = 0.4; this.dir = 0; this.done = true; this._then = null; }
  out(dur = 0.4, then = null) { this.dir = 1; this.t = 0; this.dur = dur; this.done = false; this._then = then; }
  in(dur = 0.45) { this.dir = -1; this.t = 0; this.dur = dur; this.done = false; this._then = null; }
  get active() { return !this.done; }
  get covered() { return this.dir > 0 ? clamp01(this.t / this.dur) : clamp01(1 - this.t / this.dur); }
  update(dt) {
    if (this.done) return;
    this.t += dt;
    if (this.t >= this.dur) {
      this.done = true;
      const cb = this._then; this._then = null;
      if (cb) cb();
    }
  }
  draw(ctx, w, h) {
    // Skip when idle/initial (dir 0) or after a reveal (dir < 0). Only a
    // completed "out" (dir > 0) stays drawn, keeping the swap hidden.
    if (this.done && this.dir <= 0) return;
    const k = easeOutCubic(clamp01(this.covered));
    if (k <= 0) return;
    ctx.save();
    ctx.fillStyle = UI.ink;
    const edge = h * easeOutBack(clamp01(this.t / this.dur));
    if (this.dir > 0) {
      ctx.fillRect(0, 0, w, h * k);
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = UI.ember;
      ctx.fillRect(0, h * k - 1.5, w, 1.5);
    } else {
      ctx.fillRect(0, h * (1 - k), w, h);
    }
    void edge;
    ctx.restore();
  }
}

/** Draw a small animated ember mot used as decoration. */
export function emberMote(ctx, x, y, t, seed = 0) {
  const p = 0.6 + 0.4 * Math.sin(t * 3 + seed * 5);
  const r = 1.2 + p * 1.4;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 6);
  g.addColorStop(0, `rgba(255,220,150,${0.5 * p})`);
  g.addColorStop(1, 'rgba(255,150,60,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r * 6, 0, TAU); ctx.fill();
  ctx.restore();
}

/* ============================================================ glyphs */

/**
 * Small vector glyphs for menu rows, map nodes and inventory slots.
 * Drawn (never emoji) so they inherit the UI palette and stay crisp.
 * kind: play|new|map|sword|shadow|leaf|book|bag|gear|star|scroll|lock|
 *       check|flame|skull|key|heart|shield|checkpoint|boss|ability|objective
 */
export function drawGlyph(ctx, kind, x, y, size = 14, color = UI.ember, alpha = 1) {
  const s = size / 16;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const P = (pts, fill = false) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    if (fill) { ctx.closePath(); ctx.fill(); } else ctx.stroke();
  };
  switch (kind) {
    case 'play': P([[-3, -6], [6, 0], [-3, 6]], true); break;
    case 'new': case 'flame': case 'objective':
      ctx.beginPath();
      ctx.moveTo(0, -8); ctx.quadraticCurveTo(6, -1, 3.4, 4);
      ctx.quadraticCurveTo(1.6, 7.4, 0, 7.4); ctx.quadraticCurveTo(-4.6, 6, -4, 0.6);
      ctx.quadraticCurveTo(-3.4, -3, 0, -8); ctx.closePath(); ctx.fill();
      break;
    case 'map':
      P([[-7, -5], [-2.4, -7], [2.4, -5], [7, -7], [7, 5], [2.4, 7], [-2.4, 5], [-7, 7], [-7, -5]]);
      P([[-2.4, -7], [-2.4, 5]]); P([[2.4, -5], [2.4, 7]]);
      break;
    case 'sword': case 'boss':
      P([[5, -7], [7, -5], [-2, 4], [-4, 2], [5, -7]], true);
      P([[-5, 1], [-1, 5]]); P([[-4, 4], [-6.4, 6.4]]);
      break;
    case 'shadow':
      ctx.beginPath(); ctx.arc(1.6, 0, 6.4, Math.PI * 0.42, Math.PI * 1.58); ctx.stroke();
      ctx.beginPath(); ctx.arc(4.4, 0, 5.2, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
      break;
    case 'leaf': case 'heart':
      ctx.beginPath();
      ctx.moveTo(0, 7); ctx.quadraticCurveTo(-8, 0, -4.4, -5.4);
      ctx.quadraticCurveTo(-1, -8, 0, -3.4); ctx.quadraticCurveTo(1, -8, 4.4, -5.4);
      ctx.quadraticCurveTo(8, 0, 0, 7); ctx.closePath(); ctx.fill();
      break;
    case 'book':
      P([[-6, -6], [0, -4.4], [6, -6], [6, 6], [0, 4.4], [-6, 6], [-6, -6]]);
      P([[0, -4.4], [0, 4.4]]);
      break;
    case 'bag':
      P([[-5.4, -2], [5.4, -2], [6.4, 7], [-6.4, 7], [-5.4, -2]]);
      ctx.beginPath(); ctx.arc(0, -2, 3.4, Math.PI, TAU); ctx.stroke();
      break;
    case 'gear':
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        P([[Math.cos(a) * 4.4, Math.sin(a) * 4.4], [Math.cos(a) * 7.2, Math.sin(a) * 7.2]]);
      }
      ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 1.4, 0, TAU); ctx.fill();
      break;
    case 'star': case 'ability': {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * TAU;
        const r = i % 2 ? 3 : 7.4;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      break;
    }
    case 'scroll':
      P([[-5, -7], [5, -7], [5, 7], [-5, 7], [-5, -7]]);
      P([[-2.6, -3.4], [2.6, -3.4]]); P([[-2.6, 0], [2.6, 0]]); P([[-2.6, 3.4], [0.6, 3.4]]);
      break;
    case 'lock':
      P([[-5, -1], [5, -1], [5, 7], [-5, 7], [-5, -1]], true);
      ctx.beginPath(); ctx.arc(0, -1, 3.6, Math.PI, TAU); ctx.stroke();
      break;
    case 'check': P([[-6, 0.4], [-1.6, 5], [6.4, -5.4]]); break;
    case 'skull':
      ctx.beginPath(); ctx.arc(0, -1.4, 6, 0, TAU); ctx.fill();
      ctx.save(); ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(-2.4, -1.4, 1.5, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(2.4, -1.4, 1.5, 0, TAU); ctx.fill();
      ctx.restore();
      P([[-3, 6.4], [3, 6.4]]);
      break;
    case 'key':
      ctx.beginPath(); ctx.arc(-3.4, 0, 3.8, 0, TAU); ctx.stroke();
      P([[0.4, 0], [7, 0]]); P([[4.6, 0], [4.6, 3.4]]); P([[7, 0], [7, 4.4]]);
      break;
    case 'shield':
      ctx.beginPath();
      ctx.moveTo(0, -7.4); ctx.lineTo(6, -4.6); ctx.lineTo(6, 1);
      ctx.quadraticCurveTo(6, 5.6, 0, 7.6); ctx.quadraticCurveTo(-6, 5.6, -6, 1);
      ctx.lineTo(-6, -4.6); ctx.closePath(); ctx.stroke();
      break;
    case 'checkpoint':
      P([[0, 7.4], [0, -3]]);
      P([[0, -3], [6.4, -5.6], [0, -8]], true);
      break;
    default:
      ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, TAU); ctx.stroke();
      break;
  }
  ctx.restore();
}

/** Split `str` into lines that fit `maxW` at the given size (Arabic-safe). */
export function wrapTextLines(ctx, str, maxW, size = 10, weight = 600) {
  const words = String(str ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  ctx.save();
  ctx.font = `${weight} ${size}px ${UI.font}`;
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  ctx.restore();
  return lines;
}

/* ====================================================== loading screen */

/**
 * Professional region-transition loading screen.
 *
 * Coordinator interface (usable from main.js, play.js or the menu):
 *   const loading = new LoadingScreen();
 *   loading.show({ title, subtitle, tip, progress: 0 });   // progress 0..1
 *   loading.setProgress(0.55, 'جارٍ تحميل المنطقة…');       // optional label
 *   loading.update(dt); loading.draw(ctx, 640, 360, t);     // every frame
 *   loading.hide();                                          // fades out
 * Pass progress: null (or omit) for an indeterminate shimmer bar.
 * `loading.active` / `loading.done` report state; onDone fires once the
 * bar reaches 100% and the fade-out has finished.
 */
export class LoadingScreen {
  constructor() {
    this.active = false;
    this.alpha = 0;
    this.progress = 0;        // displayed (eased) value
    this.target = null;       // null = indeterminate
    this.title = '';
    this.subtitle = '';
    this.tip = '';
    this.label = '';
    this.t = 0;
    this._hiding = false;
    this.onDone = null;
  }

  show(opts = {}) {
    this.active = true;
    this._hiding = false;
    this.title = opts.title ?? this.title;
    this.subtitle = opts.subtitle ?? '';
    this.tip = opts.tip ?? '';
    this.label = opts.label ?? '';
    this.target = opts.progress == null ? null : clamp01(opts.progress);
    if (opts.progress != null && opts.reset !== false) this.progress = Math.min(this.progress, this.target);
    if (opts.onDone) this.onDone = opts.onDone;
    return this;
  }

  setProgress(p, label) {
    this.target = p == null ? null : clamp01(p);
    if (label != null) this.label = label;
    return this;
  }

  hide() { if (this.active) this._hiding = true; return this; }
  get done() { return !this.active; }
  get complete() { return this.target != null && this.progress >= 0.999; }

  update(dt) {
    if (!this.active) return;
    this.t += dt;
    this.alpha = clamp01(this.alpha + (this._hiding ? -dt * 2.6 : dt * 3.2));
    if (this.target != null && this.target > this.progress) {
      // Ease toward the target (never backwards) with a floor speed so the
      // bar visibly tracks fast-loading regions and always lands on 100%.
      const step = Math.max((this.target - this.progress) * clamp01(dt * 8), dt * 0.85);
      this.progress = Math.min(this.target, this.progress + step);
      if (this.target - this.progress < 0.01) this.progress = this.target;
    }
    if (this._hiding && this.alpha <= 0) {
      this.active = false;
      this._hiding = false;
      const cb = this.onDone; this.onDone = null;
      if (cb) cb();
    }
  }

  draw(ctx, w = 640, h = 360, t = this.t) {
    if (!this.active && this.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= this.alpha;
    ctx.fillStyle = 'rgba(4,5,11,0.94)';
    ctx.fillRect(0, 0, w, h);

    // Slow ember halo behind the title.
    const pulse = 0.6 + 0.4 * Math.sin(t * 2.2);
    const g = ctx.createRadialGradient(w / 2, h * 0.38, 0, w / 2, h * 0.38, 190);
    g.addColorStop(0, `rgba(255,179,71,${0.16 * pulse})`);
    g.addColorStop(1, 'rgba(255,179,71,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) {
      emberMote(ctx, w / 2 + Math.sin(t * 0.7 + i * 2.4) * (90 + i * 14),
        h * 0.62 - ((t * 14 + i * 37) % 130), t, i * 3);
    }

    // Rotating ember ring.
    ctx.save();
    ctx.translate(w / 2, h * 0.34);
    ctx.rotate(t * 0.9);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 26 - i * 6, i * 2.1, i * 2.1 + 3.6);
      ctx.strokeStyle = i === 1 ? 'rgba(159,243,255,0.75)' : 'rgba(255,179,71,0.85)';
      ctx.lineWidth = 2.4 - i * 0.5;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
    drawGlyph(ctx, 'flame', w / 2, h * 0.34, 22, UI.ember, 0.95);

    if (this.title) {
      text(ctx, this.title, w / 2, h * 0.52, {
        size: 21, align: 'center', color: '#fff6dd', weight: 700, glow: 14, glowColor: UI.ember,
      });
    }
    if (this.subtitle) {
      text(ctx, this.subtitle, w / 2, h * 0.52 + 24, {
        size: 10.5, align: 'center', color: UI.dim, weight: 600,
      });
    }

    // Progress bar (determinate fill or indeterminate travelling shimmer).
    const bw = Math.min(380, w * 0.62), bx = w / 2 - bw / 2, by = h * 0.68;
    if (this.target == null) {
      bar(ctx, bx, by, bw, 6, 1, { fill: 'rgba(255,255,255,0.07)', track: 'rgba(255,255,255,0.07)' });
      const seg = bw * 0.32;
      const sx = bx + ((t * 0.45) % 1.35 - 0.18) * bw;
      ctx.save();
      ctx.beginPath(); roundRect(ctx, bx, by, bw, 6, 3); ctx.clip();
      const sg = ctx.createLinearGradient(sx, 0, sx + seg, 0);
      sg.addColorStop(0, 'rgba(255,179,71,0)');
      sg.addColorStop(0.5, 'rgba(255,179,71,0.95)');
      sg.addColorStop(1, 'rgba(255,179,71,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(sx, by, seg, 6);
      ctx.restore();
    } else {
      bar(ctx, bx, by, bw, 6, this.progress, { fill: UI.ember, glow: 8, track: 'rgba(255,255,255,0.10)' });
      text(ctx, `${Math.round(this.progress * 100)}%`, w / 2, by + 20, {
        size: 10, align: 'center', color: UI.dim, weight: 700, font: UI.mono,
      });
    }
    if (this.label) {
      text(ctx, this.label, w / 2, by - 16, { size: 10, align: 'center', color: UI.lumen, weight: 600 });
    }
    if (this.tip) {
      const lines = wrapTextLines(ctx, this.tip, bw + 60, 10.5);
      lines.slice(0, 2).forEach((ln, i) => {
        text(ctx, ln, w / 2, h * 0.84 + i * 15, { size: 10.5, align: 'center', color: UI.faint, weight: 600 });
      });
    }
    ctx.restore();
  }
}

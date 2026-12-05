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

export const UI = {
  ink: '#05060c',
  inkSoft: '#0b0f1c',
  text: '#d7deef',
  dim: '#7f8bab',
  faint: '#4a5470',
  ember: '#ffb347',
  emberDeep: '#c05a1d',
  lumen: '#9ff3ff',
  lumenDeep: '#2f7d9e',
  danger: '#ff5a6e',
  good: '#7ef0b0',
  violet: '#c9a6ff',
  font: '"Segoe UI", Inter, system-ui, -apple-system, sans-serif',
  mono: 'ui-monospace, Consolas, "SF Mono", monospace',
};

/** Letter-spaced text with optional glow. */
export function text(ctx, str, x, y, opts = {}) {
  const {
    size = 12, align = 'left', color = UI.text, weight = 600, font = UI.font,
    alpha = 1, letter = 0, shadow = 0, shadowColor = '#000', baseline = 'middle',
    glow = 0, glowColor = null,
  } = opts;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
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
        const g = ctx.createLinearGradient(this.x - 4, 0, this.x + this.w, 0);
        g.addColorStop(0, `rgba(255,179,71,${0.16 + glow * 0.06})`);
        g.addColorStop(1, 'rgba(255,179,71,0)');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = `rgba(255,179,71,${0.28 + glow * 0.14})`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        // Selection caret.
        const cx = this.x - 12;
        const bob = Math.sin(t * 6) * 1.2;
        ctx.save();
        ctx.translate(cx + bob, y + this.rowH / 2);
        ctx.fillStyle = UI.ember;
        ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(5, 0); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
        ctx.restore();
      }

      const ty = y + this.rowH / 2;
      const labelX = this.x + this.padX + (iconFor ? 22 : 0);
      text(ctx, row.label, labelX, ty, {
        size: row.big ? 15 : 12.5, color: row.disabled ? UI.faint : (sel ? '#fff6dd' : UI.text),
        alpha: rowAlpha * dim, weight: sel ? 700 : 600, letter: 0.4,
      });
      if (iconFor) {
        ctx.save();
        ctx.globalAlpha = rowAlpha * dim * (sel ? 1 : 0.7);
        iconFor(ctx, row, this.x + this.padX + 6, ty, sel);
        ctx.restore();
      }
      if (val != null) {
        text(ctx, String(val), this.x + this.w - this.padX, ty, {
          size: 11.5, align: 'right', color: sel ? UI.ember : UI.dim,
          alpha: rowAlpha * dim, weight: 700, font: UI.mono,
          glow: (row._flash || 0) > 0 ? 8 * (row._flash || 0) : 0,
        });
      }
      if (row.hint) {
        text(ctx, row.hint, this.x + this.w - this.padX, y + this.rowH - 3, {
          size: 9, align: 'right', color: UI.faint, alpha: rowAlpha * dim * 0.9,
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

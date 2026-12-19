/**
 * LUMENFALL :: core/camera.js
 * Cinematic 2D camera: exponential-damped follow with velocity look-ahead,
 * world bounds clamping, trauma-based screen shake, offset kick, and a zoom
 * channel used for boss intros / death pushes.
 */

import { clamp, lerp, damp, rand, TAU, easeOutCubic } from './util.js';

export class Camera {
  constructor(viewW = 640, viewH = 360) {
    this.viewW = viewW;
    this.viewH = viewH;
    this.x = 0;              // top-left of the view in world space
    this.y = 0;
    this.w = viewW;
    this.h = viewH;
    this.zoom = 1;
    this.targetZoom = 1;
    this.bounds = null;      // { x, y, w, h } world region the camera may show
    this.lookAhead = { x: 0, y: 0 };
    this.lookAheadAmount = 28;
    this.deadzone = { x: 8, y: 14 };
    this.trauma = 0;         // 0..1, decays; shake magnitude = trauma^2
    this.shakeMax = 14;      // base magnitude at shakeScale 1 (unscaled)
    // Accessibility multiplier 0..1, injected via setShakeScale/applySettings
    // (plain values only — camera never imports the save, so no cycle).
    // Default 1 preserves legacy behaviour until play wires the setting.
    this.shakeScale = 1;
    this.kickX = 0;
    this.kickY = 0;
    this.rot = 0;
    this.rotTarget = 0;
    this.locked = false;
    this.followLerp = 8.5;
    this._t = 0;
    this.flash = null;       // { r,g,b,a, decay }
    this.fade = null;        // { color, a, target, speed }
    this._shakeOff = { x: 0, y: 0 };
  }

  setViewport(w, h) { this.viewW = w; this.viewH = h; }
  setBounds(rect) { this.bounds = rect; }

  /** Snap instantly to a point (used on level start / respawn). */
  snapTo(cx, cy) {
    this.x = cx - this.viewW / 2;
    this.y = cy - this.viewH / 2;
    this._clamp();
  }

  setZoom(z, instant = false) {
    this.targetZoom = z;
    if (instant) this.zoom = z;
  }

  /**
   * Accessibility: set the screen-shake multiplier (settings.shake, 0..1).
   * 0 disables shake AND kick immediately, mid-trauma included; invalid
   * values keep the current scale. Returns the applied scale.
   * Integration: keep shakeMax at its base (14) and call this instead of
   * pre-multiplying shakeMax, or the setting would be applied twice.
   */
  setShakeScale(scale) {
    if (typeof scale === 'boolean' || scale == null || scale === '') return this.shakeScale;
    const n = Number(scale);
    if (!Number.isFinite(n)) return this.shakeScale;
    this.shakeScale = clamp(n, 0, 1);
    if (this.shakeScale === 0) {
      this.trauma = 0;
      this._shakeOff.x = 0; this._shakeOff.y = 0;
      this.kickX = 0; this.kickY = 0;
    }
    return this.shakeScale;
  }

  /** Apply a plain settings object ({ shake } or { screenShake }). */
  applySettings(settings) {
    if (settings && typeof settings === 'object') {
      this.setShakeScale(settings.shake ?? settings.screenShake);
    }
    return this.shakeScale;
  }

  /** Add trauma for shake. Values are clamped so stacking cannot explode. */
  addTrauma(amount) {
    if (this.shakeScale === 0) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }
  shake(amount) { this.addTrauma(amount); }

  /** Directional impulse (e.g. recoil from firing, or a boss slam). */
  kick(dx, dy) {
    if (this.shakeScale === 0) return;
    this.kickX += dx; this.kickY += dy;
  }

  flashScreen(color, strength = 0.5, decay = 3) {
    this.flash = { color, a: strength, decay };
  }

  /**
   * @param {{x:number,y:number,vx?:number,vy?:number,lookX?:number}} target
   * @param {number} dt
   * @param {{instant?:boolean, follow?:boolean}} [opts]
   */
  follow(target, dt, opts = {}) {
    if (this.locked && !opts.force) return;
    const t = target;
    const cx = t.x;
    // Keep the camera centred on the player's own level rather than biased
    // above them, so the character always sits at the vertical middle.
    const cy = t.y;

    const laX = clamp((t.vx || 0) * 0.16, -this.lookAheadAmount, this.lookAheadAmount);
    const laY = clamp((t.vy || 0) * 0.05, -14, 16);
    if (opts.instant) {
      this.lookAhead.x = laX; this.lookAhead.y = laY;
    } else {
      this.lookAhead.x = damp(this.lookAhead.x, laX, 3.4, dt);
      this.lookAhead.y = damp(this.lookAhead.y, laY, 2.6, dt);
    }

    const wantX = cx + this.lookAhead.x - this.viewW / (2 * this.zoom);
    const wantY = cy + this.lookAhead.y - this.viewH / (2 * this.zoom);

    if (opts.instant) {
      this.x = wantX; this.y = wantY;
    } else {
      const l = opts.follow === false ? 0 : this.followLerp;
      this.x = damp(this.x, wantX, l, dt);
      // Vertical tracking matches the horizontal rate so the camera stays in
      // lockstep with the character instead of trailing behind on jumps.
      this.y = damp(this.y, wantY, l, dt);
    }
    this._clamp();
  }

  _clamp() {
    const b = this.bounds;
    if (!b) return;
    const hw = this.viewW / (2 * this.zoom);
    const hh = this.viewH / (2 * this.zoom);
    const cx = clamp(this.x + hw, b.x + hw, b.x + b.w - hw);
    const cy = clamp(this.y + hh, b.y + hh, b.y + b.h - hh);
    this.x = b.w <= hw * 2 ? b.x + b.w / 2 - hw : cx - hw;
    this.y = b.h <= hh * 2 ? b.y + b.h / 2 - hh : cy - hh;
  }

  update(dt) {
    this._t += dt;
    this.zoom = damp(this.zoom, this.targetZoom, 5, dt);
    this.rot = damp(this.rot, this.rotTarget, 6, dt);

    // Shake from trauma, sampled at two frequencies for an organic wobble.
    // shakeScale multiplies displacement linearly: 0.5 = half the pixels.
    if (this.trauma > 0.001 && this.shakeScale > 0) {
      const s = this.trauma * this.trauma;
      const mag = this.shakeMax * this.shakeScale * s;
      const a = this._t * 46.3;
      this._shakeOff.x = (Math.sin(a * 1.13) * 0.6 + Math.sin(a * 2.71) * 0.4) * mag;
      this._shakeOff.y = (Math.sin(a * 1.71 + 1.3) * 0.6 + Math.sin(a * 3.31 + 0.7) * 0.4) * mag;
      this.trauma = Math.max(0, this.trauma - dt * 1.85);
    } else {
      this._shakeOff.x = damp(this._shakeOff.x, 0, 12, dt);
      this._shakeOff.y = damp(this._shakeOff.y, 0, 12, dt);
      this.trauma = 0;
    }

    this.kickX = damp(this.kickX, 0, 9, dt);
    this.kickY = damp(this.kickY, 0, 9, dt);

    if (this.flash) {
      this.flash.a -= this.flash.decay * dt;
      if (this.flash.a <= 0) this.flash = null;
    }
    if (this.fade) {
      const f = this.fade;
      if (f.a < f.target) f.a = Math.min(f.target, f.a + f.speed * dt);
      else if (f.a > f.target) f.a = Math.max(f.target, f.a - f.speed * dt);
      if (f.a === f.target && f.then) { const cb = f.then; this.fade.then = null; cb(); }
    }
    this._clamp();
  }

  get shakeX() { return this._shakeOff.x; }
  get shakeY() { return this._shakeOff.y; }

  /** Final translation including shake + accessibility-scaled kick. */
  get renderX() { return this.x + this._shakeOff.x + this.kickX * this.shakeScale; }
  get renderY() { return this.y + this._shakeOff.y + this.kickY * this.shakeScale; }

  /** Apply the camera transform; caller must ctx.save()/restore(). */
  apply(ctx) {
    // Keep the viewport centre fixed, then move world space by the negative
    // camera offset. Adding renderX/renderY here shifts the world away from
    // the camera and can push a correctly-spawned player below the viewport.
    ctx.translate(this.viewW / 2, this.viewH / 2);
    if (this.rot) ctx.rotate(this.rot);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.viewW / 2 - this.renderX, -this.viewH / 2 - this.renderY);
  }

  worldToScreen(wx, wy) {
    return { x: wx - this.renderX, y: wy - this.renderY };
  }
  screenToWorld(sx, sy) {
    return { x: sx + this.renderX, y: sy + this.renderY };
  }

  /** Visible world rect, padded — used for culling. */
  visibleRect(pad = 64) {
    return {
      x: this.x - pad, y: this.y - pad,
      w: this.viewW / this.zoom + pad * 2, h: this.viewH / this.zoom + pad * 2,
    };
  }

  /** Simple "is this on screen" test for entities and particles. */
  isVisible(x, y, w = 0, h = 0, pad = 48) {
    const r = this.visibleRect(pad);
    return x + w > r.x && x < r.x + r.w && y + h > r.y && y < r.y + r.h;
  }

  /* ------------------------------------------------------------ transitions */
  /** Fade the whole screen to `color`. Returns a promise-like immediate flag. */
  fadeTo(color, duration = 0.4, hold = 0, then = null) {
    this.fade = {
      color, a: this.fade ? this.fade.a : 0, target: 1,
      speed: 1 / Math.max(0.05, duration), hold, then,
    };
    return this.fade;
  }
  fadeFrom(duration = 0.4) {
    if (!this.fade) this.fade = { color: '#000', a: 1, target: 0, speed: 1 / duration, then: null };
    else { this.fade.target = 0; this.fade.speed = 1 / Math.max(0.05, duration); }
  }

  /** Draw the fade / flash overlays in *screen* space. */
  drawOverlays(ctx) {
    if (this.flash) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(this.flash.a, 0, 1);
      ctx.fillStyle = this.flash.color;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.restore();
    }
    if (this.fade && this.fade.a > 0.002) {
      ctx.save();
      ctx.globalAlpha = clamp(this.fade.a, 0, 1);
      ctx.fillStyle = this.fade.color;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.restore();
    }
  }

  /** Cinematic zoom push used by boss intros and death cameras. */
  cinematicZoom(target, dur = 1.2) {
    this.targetZoom = target;
    this._cinZoomDur = dur;
    void easeOutCubic;
    void lerp;
    void rand;
    void TAU;
  }
}

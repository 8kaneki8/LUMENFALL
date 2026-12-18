/**
 * LUMENFALL :: entities/projectiles.js
 * A single pooled projectile system for both the player (Ember Bolt) and every
 * enemy/boss attack. Keeping one system means one collision path, one render
 * path, and one place to balance damage numbers.
 *
 * Projectile fields (also read by render/art.js drawProjectile):
 *   kind    'bolt' | 'orb' | 'note' | 'wave' | 'shard'
 *   x, y, vx, vy          world position & velocity
 *   r                     collision radius
 *   scale                 visual size multiplier
 *   life                  remaining seconds
 *   friendly              true = hurts enemies, false = hurts the player
 *   umbra                 tint the bolt violet (Umbra mode)
 *   color                 override tint for orbs/waves
 *   damage                amount applied on hit
 *   pierce                if true, survives a hit (dash shockwaves)
 *   gravity               px/s^2 applied when set
 *   homing                { target, rate } gentle steering
 *   armourPierce          ignores armoured enemies (Bolt vs Stalker)
 *   crit                  critical hit (damage already scaled by the player)
 *   element/status        elemental tag + status effect applied on hit
 *   statusDuration/slow   status lifetime / slow factor for freeze-like hits
 *   explosiveRadius       on hit/tile impact, world.onProjectileExplode(p)
 *                         applies area damage (charged bolt)
 *   homingRate            friendly steering toward the nearest foe (px/s^2)
 *   source                damage source tag routed to world.damageEnemy
 */

const MAX_SHOTS = 260;

import { drawProjectile } from '../render/art.js';

export class ProjectileSystem {
  constructor(max = MAX_SHOTS) {
    this.max = max;
    this.pool = [];
    for (let i = 0; i < max; i++) this.pool.push(this._blank());
    this.cursor = 0;
    this.live = 0;
  }

  _blank() {
    return {
      active: false, kind: 'bolt', x: 0, y: 0, vx: 0, vy: 0, r: 4, scale: 1,
      life: 1, t: 0, friendly: true, umbra: false, color: null, damage: 1,
      pierce: false, gravity: 0, homing: null, armourPierce: false, spin: 0,
      warned: false, onExpire: null, hitSet: null,
      crit: false, element: null, status: null, statusDuration: 0, slow: null,
      explosiveRadius: 0, homingRate: 0, source: 'bolt',
    };
  }

  clear() { for (const p of this.pool) p.active = false; this.live = 0; }

  _next() {
    for (let i = 0; i < this.max; i++) {
      const idx = (this.cursor + i) % this.max;
      if (!this.pool[idx].active) { this.cursor = (idx + 1) % this.max; return this.pool[idx]; }
    }
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.max;
    return p;
  }

  /**
   * @param {object} cfg projectile fields, defaults applied
   * @returns {object} the live projectile
   */
  spawn(cfg) {
    const p = this._next();
    p.active = true;
    p.kind = cfg.kind || 'bolt';
    p.x = cfg.x; p.y = cfg.y;
    p.vx = cfg.vx || 0; p.vy = cfg.vy || 0;
    p.r = cfg.r ?? 5;
    p.scale = cfg.scale ?? 1;
    p.life = cfg.life ?? 2;
    p.t = 0;
    p.friendly = cfg.friendly !== false;
    p.umbra = !!cfg.umbra;
    p.color = cfg.color || null;
    p.damage = cfg.damage ?? 1;
    p.pierce = !!cfg.pierce;
    p.gravity = cfg.gravity || 0;
    p.homing = cfg.homing || null;
    p.armourPierce = !!cfg.armourPierce;
    p.spin = cfg.spin || 0;
    p.onExpire = cfg.onExpire || null;
    p.crit = !!cfg.crit;
    p.element = cfg.element || null;
    p.status = cfg.status || null;
    p.statusDuration = cfg.statusDuration || 0;
    p.slow = cfg.slow ?? null;
    p.explosiveRadius = cfg.explosiveRadius || 0;
    p.homingRate = cfg.homingRate || 0;
    p.source = cfg.source || 'bolt';
    // Piercing shots (incl. armour-piercing bolts) hit each foe once.
    if (p.armourPierce && cfg.pierce) p.pierce = true;
    p.hitSet = p.pierce ? new Set() : null;
    return p;
  }

  /**
   * Advance every projectile, resolve tile and entity collisions.
   * @param {number} dt
   * @param {object} world context from PlayScene
   */
  update(dt, world) {
    let live = 0;
    for (const p of this.pool) {
      if (!p.active) continue;
      p.t += dt;
      p.life -= dt;
      if (p.life <= 0) { this._retire(p, world); continue; }

      // Friendly homing (homing_bolt): steer toward the nearest live foe.
      if (p.friendly && p.homingRate > 0) {
        let target = null, bestD = 280 * 280;
        const consider = (e) => {
          if (!e || e.dead) return;
          const dx = e.x - p.x, dy = e.y - p.y;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; target = e; }
        };
        for (const e of world.enemies || []) consider(e);
        consider(world.boss);
        if (target) {
          const dx = target.x - p.x, dy = target.y - p.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = Math.hypot(p.vx, p.vy) || 1;
          p.vx += (dx / d) * p.homingRate * dt;
          p.vy += (dy / d) * p.homingRate * dt;
          const ns = Math.hypot(p.vx, p.vy) || 1;
          p.vx = (p.vx / ns) * sp; p.vy = (p.vy / ns) * sp;
        }
      }
      if (p.homing && p.homing.target) {
        const tg = p.homing.target;
        const dx = tg.x - p.x, dy = tg.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = Math.hypot(p.vx, p.vy) || 1;
        p.vx += (dx / d) * p.homing.rate * dt;
        p.vy += (dy / d) * p.homing.rate * dt;
        const ns = Math.hypot(p.vx, p.vy) || 1;
        p.vx = (p.vx / ns) * sp; p.vy = (p.vy / ns) * sp;
      }
      if (p.gravity) p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // --- tile collision: solid terrain stops shots, water lets them pass
      const box = { x: p.x - p.r, y: p.y - p.r, w: p.r * 2, h: p.r * 2 };
      if (world.map.rectHitsSolid(box)) {
        if (p.explosiveRadius > 0 && world.onProjectileExplode) world.onProjectileExplode(p);
        this._burst(p, world);
        continue;
      }

      // --- entity collision
      let consumed = false;
      if (p.friendly) {
        for (const e of world.enemies) {
          if (e.dead) continue;
          if (p.hitSet && p.hitSet.has(e)) continue;
          if (circleHits(e, p)) {
            world.damageEnemy(e, p.damage, {
              pierce: p.armourPierce || p.pierce, umbra: p.umbra,
              kb: Math.sign(p.vx) * 120, source: p.source,
              crit: p.crit, element: p.element, status: p.status,
              statusDuration: p.statusDuration, slow: p.slow,
            });
            if (p.explosiveRadius > 0 && world.onProjectileExplode) world.onProjectileExplode(p, e);
            if (p.hitSet) { p.hitSet.add(e); }
            else consumed = true;
            break;
          }
        }
        if (!consumed && world.boss && !world.boss.dead && circleHits(world.boss, p)
            && !(p.hitSet && p.hitSet.has(world.boss))) {
          world.damageBoss(p.damage, {
            pierce: p.armourPierce || p.pierce, umbra: p.umbra, source: p.source,
            crit: p.crit, element: p.element, status: p.status,
            statusDuration: p.statusDuration, slow: p.slow,
          });
          if (p.explosiveRadius > 0 && world.onProjectileExplode) world.onProjectileExplode(p, world.boss);
          if (p.hitSet) p.hitSet.add(world.boss);
          else consumed = true;
        }
      } else if (!world.player.dead && !world.player.invuln) {
        if (circleHits(world.player, p)) {
          world.hurtPlayer(p.damage, Math.sign(p.vx) || 0);
          this._burst(p, world);
          continue;
        }
      }

      if (consumed) { this._burst(p, world); continue; }
      if (p.x < -80 || p.y < -160 || p.y > world.map.pxH + 200 || p.x > world.map.pxW + 160) {
        this._retire(p, world);
        continue;
      }
      live++;
    }
    this.live = live;
  }

  _retire(p, world) {
    p.active = false;
    if (p.onExpire) { try { p.onExpire(p, world); } catch { /* ignore */ } }
  }

  _burst(p, world) {
    p.active = false;
    const kind = p.friendly ? 'spark' : 'hit';
    if (world.particles) world.particles.emit(kind, p.x, p.y, { count: 6, speedScale: 0.6, color: p.color || undefined });
  }

  draw(ctx, cam, t) {
    for (const p of this.pool) {
      if (!p.active) continue;
      if (cam && !cam.isVisible(p.x - 24, p.y - 24, 48, 48, 32)) continue;
      drawProjectile(ctx, p, t);
    }
  }
}

function circleHits(e, p) {
  const hw = (e.w || 12) / 2, hh = (e.h || 12) / 2;
  const nx = Math.max(e.x - hw, Math.min(p.x, e.x + hw));
  const ny = Math.max(e.y - hh, Math.min(p.y, e.y + hh));
  const dx = p.x - nx, dy = p.y - ny;
  return dx * dx + dy * dy <= p.r * p.r;
}

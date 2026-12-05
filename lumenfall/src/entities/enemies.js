/**
 * LUMENFALL :: entities/enemies.js
 * Six creatures with distinct silhouettes, movement and counter-play.
 *
 * Design intent per creature (Phase 5 of the brief):
 *   cinderling  – the readable "goomba": hops and lunges. Teaches contact damage.
 *   hound       – fast chaser; punishes standing still or back-tracking.
 *   moth        – drifting flyer that dives; teaches vertical awareness.
 *   stalker     – armoured sentinel. Bolts ricochet off its plate — the player
 *                 must Dash (pierce) or Nova it. Teaches ability usage.
 *   eel         – confined to water; forces the player to time swims.
 *   wraith      – ranged flyer that keeps a stand-off distance and lobs shadow
 *                 orbs. Teaches spacing and dodging.
 *
 * Every creature exposes a predictable state machine and reads/writes only the
 * documented `world` context, so PlayScene stays the single owner of lifetime.
 * Fields read by render/art.js drawEnemy are intentionally part of the public
 * shape: kind, x, y, vx, facing, seed, aggro, hurtFlash, state.
 */

import { clamp, sign, approach } from '../core/util.js';

const GRAVITY = 1350;
const MAX_FALL = 560;

/**
 * Stat table. `armour` requires a piercing source (dash / nova / armourPierce
 * bolt). `water` creatures ignore gravity while submerged. `aerial` creatures
 * hover instead of walking.
 */
export const ENEMY_KINDS = {
  cinderling: {
    w: 16, h: 18, hp: 2, dmg: 1,
    patrolSpeed: 34, chaseSpeed: 82, detect: 104, deAggro: 168,
    accel: 1200, touchInterval: 0.8, restState: 'patrol',
    deathColor: '#ffb347', alertSound: 'ui_move',
  },
  hound: {
    w: 32, h: 22, hp: 3, dmg: 1,
    patrolSpeed: 48, chaseSpeed: 116, detect: 160, deAggro: 232,
    accel: 1500, touchInterval: 0.7, restState: 'patrol', hop: true,
    deathColor: '#ff7a4a', alertSound: 'ui_move',
  },
  moth: {
    w: 24, h: 16, hp: 1, dmg: 1,
    patrolSpeed: 30, chaseSpeed: 74, detect: 128, deAggro: 220,
    accel: 700, aerial: true, touchInterval: 0.9, restState: 'patrol',
    deathColor: '#9ff3ff', alertSound: 'wings',
  },
  stalker: {
    w: 26, h: 34, hp: 6, dmg: 2,
    patrolSpeed: 22, chaseSpeed: 48, detect: 138, deAggro: 208,
    accel: 900, armour: true, touchInterval: 1.0, restState: 'guard',
    deathColor: '#c9a6ff', alertSound: 'gate',
  },
  eel: {
    w: 34, h: 16, hp: 2, dmg: 1,
    patrolSpeed: 40, chaseSpeed: 104, detect: 148, deAggro: 240,
    accel: 700, water: true, aerial: true, touchInterval: 0.8, restState: 'patrol',
    deathColor: '#5fd6ff', alertSound: 'splash',
  },
  wraith: {
    w: 22, h: 30, hp: 3, dmg: 1,
    patrolSpeed: 28, chaseSpeed: 60, detect: 200, deAggro: 300,
    accel: 700, aerial: true, ranged: true, touchInterval: 1.0, restState: 'patrol',
    deathColor: '#b08cff', alertSound: 'boss_roar',
  },
};

let _uid = 0;

export class Enemy {
  /** @param {object} def entry from world/levels.js parseLevel().enemies */
  constructor(def) {
    const K = ENEMY_KINDS[def.kind] || ENEMY_KINDS.cinderling;
    this.uid = ++_uid;
    this.kind = def.kind in ENEMY_KINDS ? def.kind : 'cinderling';
    this.K = K;

    this.w = K.w;
    this.h = K.h;
    this.maxHp = K.hp;
    this.hp = K.hp;
    this.dmg = K.dmg;

    this.spawn = { x: def.x, y: def.y };
    this.x = def.x;
    this.y = def.y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;

    this.patrol = def.patrol || { left: def.x - 60, right: def.x + 60, aerial: !!K.aerial };
    this.baseY = def.y;
    this.seed = def.seed ?? Math.random();
    this.animPhase = this.seed;

    this.aggro = 0;
    this.state = K.restState;
    this.stateTime = 0;
    this.hurtFlash = 0;
    this.hurtTimer = 0;
    this.touchCd = 0;

    this.onGround = false;
    this.dead = false;
    this.deadTime = 0;

    this.shootCd = 0.6 + this.seed;
    this.atkCd = 0;
    this.hopCd = 0;
    this._alerted = false;
  }

  get box() {
    return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h };
  }

  /* ------------------------------------------------------------- damage API */

  /**
   * Apply damage. Mirrors world.damageEnemy(e, dmg, opts).
   * @returns {boolean} true if this hit killed the creature
   */
  hurt(dmg, opts, world) {
    opts = opts || {};
    if (this.dead) return false;

    if (this.K.armour && !opts.pierce) {
      // Deflection: readable "clang" + a spark at the shield plate.
      this.hurtFlash = 0.45;
      this.aggro = 1;
      world.audio.playSfx('ui_error', { vol: 0.32, pitch: 1.5, throttle: 70 });
      world.particles.emit('spark', this.x + this.facing * 9, this.y - 2, {
        count: 7, dir: this.facing > 0 ? 0 : Math.PI, spread: 1.0, speedScale: 0.9,
      });
      return false;
    }

    this.hp -= dmg;
    this.hurtFlash = 1;
    this.aggro = 1;
    this.state = 'hurt';
    this.stateTime = 0;
    this.hurtTimer = 0.22;
    this.vx = opts.kb != null ? opts.kb : -this.facing * 90;
    this.vy = Math.min(this.vy, -80);

    world.particles.emit('hit', this.x, this.y, { count: 9 });
    world.audio.playSfx('hit', { vol: 0.6, pitch: 0.88 + this.seed * 0.24, throttle: 40 });
    if (dmg >= 2) world.particles.emit('spark', this.x, this.y, { count: 8, speedScale: 1.2 });

    if (this.hp <= 0) { this._die(world, opts); return true; }
    return false;
  }

  _die(world, opts) {
    this.dead = true;
    this.deadTime = 0;
    this.state = 'dead';
    this.vx = opts && opts.kb ? opts.kb * 0.5 : -this.facing * 60;
    this.vy = -170;
    world.particles.emit('explode', this.x, this.y, { count: 14, color: this.K.deathColor });
    world.particles.emit('ember', this.x, this.y, { count: 10 });
    world.audio.playSfx('explode', { vol: 0.45, pitch: 1.05 + this.seed * 0.2, throttle: 50 });
    if (world.onEnemyKilled) world.onEnemyKilled(this);
  }

  /** Return to spawn — used when the player respawns at a checkpoint. */
  reset() {
    this.x = this.spawn.x;
    this.y = this.spawn.y;
    this.vx = 0;
    this.vy = 0;
    this.hp = this.maxHp;
    this.aggro = 0;
    this.state = this.K.restState;
    this.stateTime = 0;
    this.hurtFlash = 0;
    this.hurtTimer = 0;
    this.touchCd = 0;
    this.shootCd = 0.6 + this.seed;
    this.atkCd = 0;
    this.hopCd = 0;
    this.dead = false;
    this.deadTime = 0;
    this._alerted = false;
  }

  /* ---------------------------------------------------------------- update */

  update(dt, world) {
    this.animPhase += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 4);
    if (this.touchCd > 0) this.touchCd -= dt;
    if (this.shootCd > 0) this.shootCd -= dt;
    if (this.atkCd > 0) this.atkCd -= dt;
    if (this.hopCd > 0) this.hopCd -= dt;

    if (this.dead) {
      this.deadTime += dt;
      this.vy = Math.min(this.vy + GRAVITY * dt, MAX_FALL);
      this.vx *= 0.9;
      world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: false });
      return;
    }

    const p = world.player;

    // Recovering from a hit: physics only, no steering.
    if (this.hurtTimer > 0) {
      this.hurtTimer -= dt;
      this._passive(dt, world);
      if (this.hurtTimer <= 0) { this.state = this.K.restState; this.stateTime = 0; }
      this._contact(world);
      return;
    }

    this.stateTime += dt;

    const dist = p && !p.dead ? Math.hypot(p.x - this.x, p.y - this.y) : Infinity;
    const wants = p && !p.dead && dist < (this.aggro > 0.5 ? this.K.deAggro : this.K.detect) ? 1 : 0;
    const before = this.aggro;
    this.aggro = approach(this.aggro, wants, dt * (wants ? 3.4 : 1.4));
    if (before < 0.55 && this.aggro >= 0.55) this._onAlert(world);

    // Face the player while engaged.
    if (this.aggro > 0.5 && p && Math.abs(p.x - this.x) > 4) this.facing = p.x > this.x ? 1 : -1;

    this._think(dt, world, p, dist);
    this._contact(world);
  }

  _onAlert(world) {
    if (this._alerted) return;
    this._alerted = true;
    world.audio.playSfx(this.K.alertSound, { vol: 0.3, pitch: 0.95 + this.seed * 0.2, throttle: 120 });
    world.particles.emit('spark', this.x, this.y - this.h * 0.5, { count: 5, speedScale: 0.6, lifeScale: 0.6 });
  }

  /* ------------------------------------------------------------ behaviours */

  _think(dt, world, p, dist) {
    switch (this.kind) {
      case 'hound':   return this._hounds(dt, world, p);
      case 'moth':    return this._moth(dt, world, p);
      case 'stalker': return this._stalker(dt, world, p);
      case 'eel':     return this._eel(dt, world, p);
      case 'wraith':  return this._wraith(dt, world, p);
      default:        return this._cinderling(dt, world, p);
    }
  }

  _cinderling(dt, world, p) {
    if (this.aggro > 0.5 && p) {
      this.state = 'chase';
      const dir = sign(p.x - this.x) || this.facing;
      this._walk(dt, world, dir * this.K.chaseSpeed);
      const g = world.map.groundBelow(this, 5);
      if (this.onGround && (!g || Math.random() < 1.4 * dt)) {
        this.vy = -235;                       // energetic hops make it feel alive
      }
    } else {
      this.state = 'patrol';
      this._patrolGround(dt, world, this.K.patrolSpeed);
    }
  }

  _hounds(dt, world, p) {
    if (this.aggro > 0.55 && p) {
      this.state = 'chase';
      const dir = sign(p.x - this.x) || this.facing;
      this._walk(dt, world, dir * this.K.chaseSpeed);
      const g = world.map.groundBelow(this, 6);
      if (this.onGround && !g && this.hopCd <= 0) { this.vy = -300; this.hopCd = 0.45; }
    } else {
      this.state = 'patrol';
      this._patrolGround(dt, world, this.K.patrolSpeed);
    }
  }

  _moth(dt, world, p) {
    if (this.aggro > 0.4 && p) {
      this.state = 'chase';
      const dx = p.x - this.x, dy = (p.y - 6) - this.y;
      const dl = Math.hypot(dx, dy) || 1;
      const wob = Math.sin(world.time * 5 + this.seed * 6) * 22;
      this._fly(dt, world, (dx / dl) * this.K.chaseSpeed, (dy / dl) * this.K.chaseSpeed + wob);
    } else {
      this.state = 'patrol';
      this._patrolAir(dt, world, this.K.patrolSpeed, 9);
    }
  }

  _stalker(dt, world, p) {
    if (this.aggro <= 0.4 || !p) {
      this.state = 'guard';
      this._patrolGround(dt, world, this.K.patrolSpeed);
      return;
    }
    const dir = sign(p.x - this.x) || this.facing;
    const dist = Math.abs(p.x - this.x);

    if (this.state === 'guard') {
      this._walk(dt, world, dir * this.K.chaseSpeed);
      if (dist < 36 && this.atkCd <= 0) { this.state = 'windup'; this.stateTime = 0; }
    } else if (this.state === 'windup') {
      this._walk(dt, world, 0);
      if (this.stateTime > 0.42) {
        this.state = 'attack'; this.stateTime = 0;
        this.vx = dir * 190;
        world.audio.playSfx('gate', { vol: 0.35, pitch: 0.8, throttle: 200 });
      }
    } else if (this.state === 'attack') {
      this._walk(dt, world, dir * 180);
      if (this.stateTime > 0.3) { this.state = 'guard'; this.stateTime = 0; this.atkCd = 1.1; }
    } else {
      this.state = 'guard';
    }
  }

  _eel(dt, world, p) {
    const inWater = world.map.waterAtPx(this.x, this.y);
    if (!inWater) { this._walk(dt, world, this.vx); return; }
    if (this.aggro > 0.5 && p) {
      this.state = 'chase';
      const dir = sign(p.x - this.x) || this.facing;
      const ty = clamp((p.y - 4 - this.y) * 2.4, -80, 80);
      this._fly(dt, world, dir * this.K.chaseSpeed, ty);
    } else {
      this.state = 'patrol';
      this._patrolAir(dt, world, this.K.patrolSpeed, 6);
    }
  }

  _wraith(dt, world, p) {
    if (this.aggro > 0.4 && p) {
      this.state = 'chase';
      const dx = p.x - this.x, dy = (p.y - 8) - this.y;
      const dl = Math.hypot(dx, dy) || 1;
      const standoff = dl > 96 ? 1 : (dl < 58 ? -1 : 0);
      const wob = Math.sin(world.time * 2 + this.seed * 6) * 14;
      this._fly(dt, world,
        (dx / dl) * this.K.patrolSpeed * standoff,
        (dy / dl) * this.K.patrolSpeed * standoff + wob);
      if (this.shootCd <= 0 && dl < 230) {
        this.shootCd = 2.1;
        const sp = 168;
        world.shots.spawn({
          kind: 'orb', x: this.x + this.facing * 8, y: this.y - 2,
          vx: (dx / dl) * sp, vy: (dy / dl) * sp,
          r: 6, damage: 1, friendly: false, color: '#b08cff', life: 3, scale: 1,
        });
        world.audio.playSfx('bolt', { vol: 0.4, pitch: 0.7, throttle: 90 });
        world.particles.emit('shadow', this.x + this.facing * 8, this.y - 2, { count: 6 });
      }
    } else {
      this.state = 'patrol';
      this._patrolAir(dt, world, this.K.patrolSpeed, 12);
    }
  }

  /* ------------------------------------------------------- movement helpers */

  _walk(dt, world, targetVx) {
    this.vx = approach(this.vx, targetVx, this.K.accel * dt);
    this.vy = Math.min(this.vy + GRAVITY * dt, MAX_FALL);
    const res = world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: true });
    if (res.hitX) {
      this.vx = 0;
      if (this.aggro < 0.4) this.facing *= -1;   // turn at walls while patrolling
    }
    if (res.hitY) this.vy = 0;
    this.onGround = !!res.onGround;
    return res;
  }

  _fly(dt, world, targetVx, targetVy) {
    this.vx = approach(this.vx, targetVx, this.K.accel * dt);
    this.vy = approach(this.vy, targetVy, this.K.accel * dt);
    const res = world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: false });
    if (res.hitX) this.vx = 0;
    if (res.hitY) this.vy = 0;
    this.onGround = !!res.onGround;
    return res;
  }

  /** Loose falling/knock-back with no steering input. */
  _passive(dt, world) {
    if (!this.K.aerial) {
      this.vx = approach(this.vx, 0, 900 * dt);
      this.vy = Math.min(this.vy + GRAVITY * dt, MAX_FALL);
      const res = world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: true });
      if (res.hitX) this.vx = 0;
      if (res.hitY) this.vy = 0;
      this.onGround = !!res.onGround;
    } else {
      this.vx *= 0.96;
      this.vy *= 0.96;
      world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: false });
    }
  }

  _patrolGround(dt, world, speed) {
    if (this.x <= this.patrol.left + 2) this.facing = 1;
    else if (this.x >= this.patrol.right - 2) this.facing = -1;
    if (this.onGround && !world.map.groundBelow(this, 5)) this.facing *= -1;  // ledge guard
    this._walk(dt, world, this.facing * speed);
  }

  _patrolAir(dt, world, speed, bobAmp) {
    if (this.x <= this.patrol.left + 4) this.facing = 1;
    else if (this.x >= this.patrol.right - 4) this.facing = -1;
    const bob = Math.sin(world.time * 2.2 + this.seed * 6) * bobAmp;
    const targetY = this.baseY + bob;
    this._fly(dt, world, this.facing * speed, clamp((targetY - this.y) * 4, -70, 70));
  }

  /* ---------------------------------------------------------- interactions */

  _contact(world) {
    if (this.touchCd > 0 || this.dead) return;
    const p = world.player;
    if (!p || p.dead || p.invuln || p.iframes > 0) return;
    if (!overlap(this, p)) return;
    const dir = sign(p.x - this.x) || 1;
    const applied = world.hurtPlayer(this.dmg, dir);
    this.touchCd = applied ? this.K.touchInterval : 0.3;
    if (applied) {
      this.vx = -dir * 70;
      this.vy = Math.min(this.vy, -90);
    }
  }
}

/** Build the live enemy list for a parsed level. */
export function spawnEnemies(defs) {
  return (defs || []).map((d) => new Enemy(d));
}

/** Centre-anchored AABB overlap. */
function overlap(a, b) {
  return Math.abs(a.x - b.x) * 2 < (a.w + b.w) && Math.abs(a.y - b.y) * 2 < (a.h + b.h);
}

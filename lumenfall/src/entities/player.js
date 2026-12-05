/**
 * LUMENFALL :: entities/player.js
 * Cindra, the Sparkbearer — the player controller.
 *
 * Design pillars baked into this file:
 *   • Forgiving movement: coyote time, jump buffering, variable jump height and
 *     a low jump apex so the character stays in the air where the player
 *     expects to be.
 *   • Light management: every ability spends Ember. Below an Ember threshold
 *     Cindra falls into Umbra — dimmer, weaker — which is both a fail-state
 *     warning and a visual story beat.
 *   • Readable states: the state string drives render/art.js drawCindra, so the
 *     visuals can never desync from the physics.
 *
 * The object produced here is intentionally plain (no class-level game deps) so
 * PlayScene can own lifetime and respawning.
 */

import { clamp, sign, approach } from '../core/util.js';

/* --------------------------------------------------------------- tuning */
export const PLAYER = {
  W: 11, H: 24,
  MAX_HP: 5,

  GRAVITY: 1450,
  MAX_FALL: 540,
  SWIM_GRAVITY: 380,
  SWIM_MAX_FALL: 130,

  RUN_SPEED: 132,
  ACCEL: 1500,
  AIR_ACCEL: 900,
  FRICTION: 2000,
  AIR_FRICTION: 520,

  JUMP_VEL: -424,
  DJUMP_VEL: -372,
  JUMP_CUT: 0.42,          // vy multiplier when the jump key is released early

  COYOTE: 0.12,            // seconds of grace after leaving the ground
  JUMP_BUFFER: 0.15,       // seconds a jump press stays queued

  DASH_SPEED: 470,
  DASH_TIME: 0.17,
  DASH_CD: 0.36,
  DASH_EMBER: 0.05,

  BOLT_SPEED: 350,
  BOLT_CD: 0.23,
  BOLT_EMBER: 0.09,
  BOLT_DMG: 1,

  NOVA_TIME: 0.5,
  NOVA_EMBER: 0.5,
  NOVA_DMG: 3,
  NOVA_RADIUS: 96,

  GLIDE_FALL: 62,
  GLIDE_EMBER: 0.17,

  IFRAME: 1.15,
  IFRAME_ASSIST: 1.75,
  HURT_TIME: 0.32,
  DEATH_TIME: 1.35,

  EMBER_REGEN: 0.045,
  EMBER_REGEN_ASSIST: 0.075,
  EMBER_BLOOM: 0.30,
  EMBER_DARK_DRAIN: 0.30,
  UMBRA_AT: 0.08,
};

let _uid = 0;

export class Player {
  constructor(spawn, opts = {}) {
    this.id = ++_uid;
    this.w = PLAYER.W;
    this.h = PLAYER.H;
    this.x = spawn.x;
    this.y = spawn.y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;

    this.maxHp = PLAYER.MAX_HP;
    this.hp = this.maxHp;

    this.state = 'idle';
    this.stateTime = 0;
    this.animPhase = 0;

    this.ember01 = 1;
    this.mode = 'lumen';
    this.hurtFlash = 0;

    this.onGround = false;
    this.coyote = 0;
    this.jumpsLeft = 0;
    this.wasGrounded = false;

    this.dashCd = 0;
    this.dashTime = 0;
    this.dashDir = 1;
    this.boltCd = 0;
    this.iframes = 0;
    this.invuln = false;
    this.dead = false;
    this.deadTime = 0;
    this.deathReported = false;

    this.abilities = new Set(opts.abilities || ['bolt']);
    this.env = { submerged: 0, inDark: false, lit: false, wind: 0, updraft: 0 };
    this._dashHits = new Set();
    this.pendingAttack = null;   // { x, y, vx, vy, umbra } consumed by PlayScene

    this.stats = { jumps: 0, bolts: 0, dashes: 0, damageTaken: 0 };
  }

  /* ------------------------------------------------------------ helpers */
  get box() { return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h }; }
  get centerY() { return this.y; }
  has(id) { return this.abilities.has(id); }
  unlock(id) { this.abilities.add(id); }

  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.stateTime = 0;
    if (s === 'land') this.animPhase = 0;
  }

  addEmber(v) { this.ember01 = clamp(this.ember01 + v, 0, 1); }
  heal(n = 1) { this.hp = Math.min(this.maxHp, this.hp + n); }

  /** Place the player at a checkpoint without replaying damage. */
  respawn(x, y) {
    this.x = x; this.y = y;
    this.vx = 0; this.vy = 0;
    this.hp = this.maxHp;
    this.dead = false;
    this.deadTime = 0;
    this.deathReported = false;
    this.iframes = PLAYER.IFRAME;
    this.ember01 = Math.max(this.ember01, 0.6);
    this.state = 'idle';
    this.stateTime = 0;
    this.onGround = false;
  }

  /* -------------------------------------------------------------- damage */
  hurt(dmg, dir = 0, world = null) {
    if (this.dead || this.invuln || this.iframes > 0) return false;
    this.hp -= dmg;
    this.stats.damageTaken += dmg;
    this.hurtFlash = 1;
    const settings = world && world.settings || {};
    const assist = !!settings.assistMode;
    const difficulty = Number(settings.difficulty ?? 1);
    const difficultyFactor = difficulty <= 0 ? 1.35 : difficulty >= 2 ? 0.82 : 1;
    const dodgeWindow = clamp(Number(settings.dodgeWindow ?? 1), 0.5, 1.5);
    this.iframes = (assist ? PLAYER.IFRAME_ASSIST : PLAYER.IFRAME) * difficultyFactor * dodgeWindow;
    if (world) {
      world.particles.emit('hurt', this.x, this.y - 4, { count: 14 });
      world.cam.addTrauma(0.35);
      world.audio.playSfx('hurt', { vol: 0.9 });
      world.onEvent && world.onEvent('damage', { dmg });
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.deadTime = 0;
      this.setState('dead');
      this.vx = dir * 120;
      this.vy = -220;
      if (world) {
        world.particles.emit('shadow', this.x, this.y, { count: 16 });
        world.audio.playSfx('death');
      }
      return true;
    }
    this.setState('hurt');
    this.vx = dir * -150;
    this.vy = -150;
    return false;
  }

  /* -------------------------------------------------------------- update */
  update(dt, world) {
    const input = world.input;
    const map = world.map;
    this.stateTime += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3);
    this.iframes = Math.max(0, this.iframes - dt);
    this.dashCd = Math.max(0, this.dashCd - dt);
    this.boltCd = Math.max(0, this.boltCd - dt);

    if (this.dead) {
      this.deadTime += dt;
      this.vy = Math.min(this.vy + PLAYER.GRAVITY * dt, PLAYER.MAX_FALL);
      this.x += this.vx * dt;
      this.vy *= 0.94;
      this.y += this.vy * dt;
      this.invuln = true;
      if (this.deadTime >= PLAYER.DEATH_TIME && !this.deathReported) {
        this.deathReported = true;
        world.onPlayerDeath && world.onPlayerDeath();
      }
      return;
    }

    /* ---------------------------------------------------- environment probes */
    const subm = map.submersion(this.box);
    this.env.submerged = subm;
    const swimming = subm > 0.35;

    this.env.inDark = world.isInDark ? world.isInDark(this.x, this.y) : false;
    let lit = false;
    if (world.lights) {
      for (const L of world.lights) {
        const dx = this.x - L.x, dy = this.y - (L.y - 6);
        if (dx * dx + dy * dy < L.r * L.r) { lit = true; break; }
      }
    }
    this.env.lit = lit;

    let updraft = 0;
    if (world.updrafts) {
      for (const u of world.updrafts) {
        if (this.x > u.x - u.w / 2 && this.x < u.x + u.w / 2 &&
            this.y > u.y - 20 && this.y < u.y + u.h + 20) {
          // Overlapping zones are a single environmental influence, not
          // additive lift; stacking their force makes adjacent columns unstable.
          updraft = Math.max(updraft, u.force);
        }
      }
    }
    this.env.updraft = updraft;

    let wind = 0;
    if (world.windZones) {
      for (const z of world.windZones) {
        if (this.x > z.x && this.x < z.x + z.w && this.y > z.y && this.y < z.y + z.h) {
          const gust = z.gust ? Math.max(0, Math.sin(world.time * (Math.PI * 2) / (z.period || 5)) * z.gust) : 0;
          wind += (z.force || 0) - gust;
        }
      }
    }
    this.env.wind = wind;

    /* --------------------------------------------------------- horizontal */
    const ax = input.axisX();
    const accel = this.onGround ? PLAYER.ACCEL : PLAYER.AIR_ACCEL;
    const fric = this.onGround ? PLAYER.FRICTION : PLAYER.AIR_FRICTION;
    const target = ax * PLAYER.RUN_SPEED;

    if (Math.abs(ax) > 0.12) {
      this.vx = approach(this.vx, target, accel * dt);
      this.facing = ax > 0 ? 1 : -1;
    } else {
      this.vx = approach(this.vx, 0, fric * dt);
    }

    /* ---------------------------------------------------------- abilities */
    const canAct = this.state !== 'dash' && this.state !== 'nova' && this.state !== 'hurt';

    if (canAct) {
      // --- jump (grounded / coyote)
      const jumpQueued = input.justPressed('JUMP') || input.peekBuffer('JUMP', PLAYER.JUMP_BUFFER * 1000);
      if (jumpQueued && (this.onGround || this.coyote > 0)) {
        this.vy = PLAYER.JUMP_VEL;
        this.onGround = false;
        this.coyote = 0;
        this.jumpsLeft = this.has('wings') ? 1 : 0;
        input.clearBuffer('JUMP');
        this.setState('jump');
        this.stats.jumps++;
        world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 6, speedScale: 0.8 });
        world.audio.playSfx('jump', { vol: 0.7, throttle: 60 });
      } else if (jumpQueued && !this.onGround && this.jumpsLeft > 0 && this.has('wings')) {
        this.vy = PLAYER.DJUMP_VEL;
        this.jumpsLeft--;
        input.clearBuffer('JUMP');
        this.setState('djump');
        this.stats.jumps++;
        world.particles.emit('spark', this.x, this.y + 6, { count: 12, dir: Math.PI / 2, spread: Math.PI });
        world.audio.playSfx('djump', { vol: 0.75 });
        world.cam.addTrauma(0.08);
      }

      // --- variable jump height
      if (!input.isDown('JUMP') && this.vy < 0 && (this.state === 'jump' || this.state === 'djump')) {
        this.vy += PLAYER.GRAVITY * (1 - PLAYER.JUMP_CUT) * dt * 3.2;
      }

      // --- dash
      const dashPressed = input.justPressed('DASH') || input.peekBuffer('DASH', 120);
      if (dashPressed && this.dashCd <= 0 && this.has('dash')) {
        input.clearBuffer('DASH');
        this.dashCd = PLAYER.DASH_CD;
        this.dashTime = PLAYER.DASH_TIME;
        this.dashDir = Math.abs(ax) > 0.2 ? sign(ax) : this.facing;
        this.facing = this.dashDir;
        this.vx = this.dashDir * PLAYER.DASH_SPEED;
        this.vy = 0;
        this._dashHits.clear();
        this.setState('dash');
        this.stats.dashes++;
        this.addEmber(-PLAYER.DASH_EMBER);
        world.audio.playSfx('dash', { vol: 0.8 });
        world.cam.addTrauma(0.16);
        world.particles.emit('spark', this.x, this.y, { count: 14, dir: this.dashDir > 0 ? Math.PI : 0, spread: 1.1 });
      }

      // --- ember bolt
      const attackPressed = input.justPressed('ATTACK') || input.consume('ATTACK', 150);
      if (attackPressed && this.boltCd <= 0 && this.has('bolt') && this.ember01 >= PLAYER.BOLT_EMBER) {
        this.boltCd = PLAYER.BOLT_CD;
        this.addEmber(-PLAYER.BOLT_EMBER);
        this.stats.bolts++;
        const umbra = this.mode === 'umbra';
        this.pendingAttack = {
          x: this.x + this.facing * 10, y: this.y - 1,
          vx: this.facing * PLAYER.BOLT_SPEED, vy: 0, umbra,
        };
        this.setState('attack');
        world.audio.playSfx('bolt', { vol: 0.7, pitch: umbra ? 0.8 : 1 });
        world.cam.kick(-this.facing * 2.2, 0);
        world.particles.emit('spark', this.x + this.facing * 10, this.y - 1, { count: 6, dir: this.facing > 0 ? 0 : Math.PI, spread: 0.8 });
      }

      // --- lumen nova
      const novaPressed = input.justPressed('SPECIAL') || input.peekBuffer('SPECIAL', 120);
      if (novaPressed && this.has('nova') && this.ember01 >= PLAYER.NOVA_EMBER) {
        input.clearBuffer('SPECIAL');
        this._triggerNova(world);
      }
    }

    /* ----------------------------------------------------- dash / nova timers */
    if (this.state === 'dash') {
      this.dashTime -= dt;
      this.invuln = true;
      this.vy = 0;
      this.vx = this.dashDir * PLAYER.DASH_SPEED * (0.55 + 0.45 * clamp(this.dashTime / PLAYER.DASH_TIME, 0, 1));
      world.particles.emit('spark', this.x - this.dashDir * 6, this.y, { count: 2, dir: this.dashDir > 0 ? Math.PI : 0, spread: 0.4, speedScale: 0.5 });
      if (this.dashTime <= 0) { this.invuln = false; this.setState('fall'); }
    } else if (this.state === 'nova') {
      this.invuln = true;
      this.vx = approach(this.vx, 0, 900 * dt);
      if (this.stateTime >= PLAYER.NOVA_TIME) { this.invuln = false; this.setState('fall'); }
    } else {
      this.invuln = false;
    }

    /* ------------------------------------------------------------ glide */
    if (this.has('glide') && !this.onGround && this.vy > 20 &&
        input.isDown('JUMP') && (this.state === 'fall' || this.state === 'djump') && this.ember01 > 0.02) {
      this.setState('glide');
      this.addEmber(-PLAYER.GLIDE_EMBER * dt);
      this.vy = Math.min(this.vy, PLAYER.GLIDE_FALL);
      if (Math.random() < 0.25) world.particles.emit('ember', this.x, this.y + 6, { count: 1 });
    } else if (this.state === 'glide' && (!input.isDown('JUMP') || this.onGround || this.vy <= 0)) {
      this.setState('fall');
    }

    /* ----------------------------------------------------------- gravity */
    const grav = swimming ? PLAYER.SWIM_GRAVITY : PLAYER.GRAVITY;
    const maxFall = swimming ? PLAYER.SWIM_MAX_FALL : (this.state === 'glide' ? PLAYER.GLIDE_FALL : PLAYER.MAX_FALL);
    if (this.state !== 'dash') {
      this.vy += grav * dt;
      if (swimming && input.isDown('JUMP')) this.vy -= PLAYER.SWIM_GRAVITY * 1.6 * dt;
      this.vy -= (updraft + wind) * dt;
      this.vy = clamp(this.vy, -900, maxFall);
    }

    /* -------------------------------------------------------- move & collide */
    const res = map.moveAndCollide(this, this.vx * dt, this.vy * dt, {
      platforms: true,
      dropThrough: input.isDown('DOWN') && !swimming,
    });
    if (res.hitX) this.vx = 0;
    if (res.hitY) this.vy = 0;
    if (res.crumbleTouched) map.touchCrumble(res.crumbleTouched.cx, res.crumbleTouched.cy);

    const groundedNow = res.onGround;
    if (groundedNow) {
      this.coyote = PLAYER.COYOTE;
      if (!this.wasGrounded && this.vy === 0) {
        // Landing impact.
        if (this.state === 'fall' || this.state === 'djump' || this.state === 'glide') {
          this.setState('land');
          world.audio.playSfx('land', { vol: 0.5, throttle: 80 });
          world.particles.emit('land', this.x, this.y + this.h / 2, { count: 10 });
          if (world.landKick) world.cam.addTrauma(0.06);
        }
      }
    } else {
      this.coyote = Math.max(0, this.coyote - dt);
    }
    this.wasGrounded = groundedNow;
    this.onGround = groundedNow;

    /* ------------------------------------------------------- hazards */
    const hz = map.rectHitsHazard(this.box, 3);
    if (hz) {
      const dir = this.x < hz.hitbox.x + hz.hitbox.w / 2 ? -1 : 1;
      this.hurt(1, dir, world);
    }
    if (world.saws) {
      for (const s of world.saws) {
        const dx = this.x - s.x, dy = this.y - s.y;
        if (dx * dx + dy * dy < (s.r + 8) * (s.r + 8)) {
          this.hurt(1, this.x < s.x ? -1 : 1, world);
          break;
        }
      }
    }

    /* --------------------------------------------- dash damage to enemies */
    if (this.state === 'dash' && world.enemies) {
      for (const e of world.enemies) {
        if (e.dead || this._dashHits.has(e)) continue;
        if (rectOverlap(this.box, e)) {
          this._dashHits.add(e);
          world.damageEnemy(e, 2, { pierce: true, source: 'dash', kb: this.dashDir * 220 });
          world.hitStop && world.hitStop(0.05);
          world.cam.addTrauma(0.18);
        }
      }
      if (world.boss && !world.boss.dead && !this._dashHits.has(world.boss) && rectOverlap(this.box, world.boss)) {
        this._dashHits.add(world.boss);
        world.damageBoss(2, { pierce: true, source: 'dash' });
        world.hitStop && world.hitStop(0.05);
        world.cam.addTrauma(0.18);
      }
    }

    /* ------------------------------------------------- ember economy */
    let regen = world.settings && world.settings.assistMode ? PLAYER.EMBER_REGEN_ASSIST : PLAYER.EMBER_REGEN;
    if (lit) regen = PLAYER.EMBER_BLOOM;
    if (this.env.inDark) regen = -PLAYER.EMBER_DARK_DRAIN * (world.settings && world.settings.assistMode ? 0.6 : 1);
    this.ember01 = clamp(this.ember01 + regen * dt, 0, 1);
    this.mode = this.ember01 <= PLAYER.UMBRA_AT ? 'umbra' : 'lumen';

    /* --------------------------------------------------- animation phase */
    if (this.onGround && Math.abs(this.vx) > 8) {
      this.animPhase += dt * (Math.abs(this.vx) / 44);
      if (this.state !== 'land' && this.state !== 'hurt' && this.state !== 'attack' && this.state !== 'dash' && this.state !== 'nova') {
        this.setState('run');
      }
    } else if (this.onGround && this.state === 'run') {
      this.setState('idle');
    }
    if (this.state === 'idle') this.animPhase += dt * 0.5;
    if (!this.onGround && this.state !== 'dash' && this.state !== 'nova' && this.state !== 'glide' && this.state !== 'hurt') {
      this.setState(this.vy < 0 ? (this.jumpsLeft < (this.has('wings') ? 1 : 0) ? 'djump' : 'jump') : 'fall');
    }
    if (this.state === 'land' && this.stateTime > 0.16) this.setState('idle');
    if (this.state === 'attack' && this.stateTime > 0.18) this.setState(this.onGround ? 'idle' : 'fall');
    if (this.state === 'hurt' && this.stateTime > PLAYER.HURT_TIME) this.setState(this.onGround ? 'idle' : 'fall');
  }

  _triggerNova(world) {
    this.ember01 = clamp(this.ember01 - PLAYER.NOVA_EMBER, 0, 1);
    this.setState('nova');
    this.vx *= 0.2;
    world.audio.playSfx('nova', { vol: 1 });
    world.cam.addTrauma(0.6);
    world.cam.flashScreen('#fff3cf', 0.5, 2.6);
    world.hitStop && world.hitStop(0.08);
    world.particles.emit('nova', this.x, this.y, { count: 44, speedScale: 1.2 });
    world.particles.emit('spark', this.x, this.y, { count: 24, speedScale: 1.4 });
    // Damage everything in radius immediately.
    if (world.enemies) {
      for (const e of world.enemies) {
        if (e.dead) continue;
        const dx = e.x - this.x, dy = e.y - this.y;
        if (dx * dx + dy * dy < PLAYER.NOVA_RADIUS * PLAYER.NOVA_RADIUS) {
          world.damageEnemy(e, PLAYER.NOVA_DMG, { pierce: true, source: 'nova', kb: sign(dx) * 260 });
        }
      }
    }
    if (world.boss && !world.boss.dead) {
      const dx = world.boss.x - this.x, dy = world.boss.y - this.y;
      if (dx * dx + dy * dy < (PLAYER.NOVA_RADIUS + 60) * (PLAYER.NOVA_RADIUS + 60)) {
        world.damageBoss(PLAYER.NOVA_DMG, { pierce: true, source: 'nova' });
      }
    }
    // Outward shockwave shards (also visually communicate the radius).
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      world.shots.spawn({
        kind: 'wave', x: this.x, y: this.y,
        vx: Math.cos(a) * 360, vy: Math.sin(a) * 360,
        r: 11, scale: 1, life: 0.34, damage: 1, pierce: true,
        friendly: true, armourPierce: true, color: '#ffd79a', spin: 0,
      });
    }
    world.onEvent && world.onEvent('nova');
  }
}

function rectOverlap(a, b) {
  const bx = b.x - (b.w || 12) / 2, by = b.y - (b.h || 12) / 2;
  const bw = b.w || 12, bh = b.h || 12;
  return a.x < bx + bw && a.x + a.w > bx && a.y < by + bh && a.y + a.h > by;
}

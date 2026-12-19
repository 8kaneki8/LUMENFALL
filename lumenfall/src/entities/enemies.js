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
 *
 * Bestiary species (entities/bestiary-data.js, 432 generated kinds) reuse
 * this same class: pass def.speciesId / def.species / def.kind="bst-..." or
 * call spawnBestiaryEnemy(id, x, y, opts). Species enemies carry .species,
 * .speciesId, .speciesName, .level, .reward, .weakness and draw(ctx, t)
 * (procedural body renderer below; drawBestiaryEnemy). Their .kind stays a
 * base authored kind so art.js drawEnemy remains a safe fallback.
 */

import { clamp, sign, approach } from '../core/util.js';
import {
  getSpecies, pickSpecies, scaleSpeciesStats, isSpeciesId, ENEMY_BEHAVIOR_AR,
} from './bestiary-data.js';
import {
  drawEnemy as drawBaseEnemy, glow, fillEllipse, fillRR, strokeRR, limb, withAlpha,
} from '../render/art.js';

export {
  getSpecies, listSpecies, pickSpecies, SPECIES_COUNT, REGIONS, CLASSES,
  ENEMY_BEHAVIOR_AR, ENEMY_SIGNATURE_IDS,
} from './bestiary-data.js';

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

/**
 * Build the K stat block for a bestiary species, in the same shape as an
 * ENEMY_KINDS entry so every existing system (physics, contact damage,
 * art fallback) keeps working unchanged.
 */
function speciesKind(sp, level) {
  const st = level != null ? scaleSpeciesStats(sp, level) : sp.stats;
  return {
    w: st.w, h: st.h, hp: st.hp, dmg: st.dmg,
    patrolSpeed: st.patrolSpeed, chaseSpeed: st.chaseSpeed,
    detect: st.detect, deAggro: st.deAggro,
    accel: st.accel, touchInterval: st.touchInterval,
    restState: sp.behavior === 'turret' || sp.behavior === 'bulwark' ? 'guard' : 'patrol',
    aerial: sp.aerial, water: sp.water,
    armour: sp.defense === 'armor',
    ranged: st.range > 60,
    deathColor: sp.palette.glow, alertSound: sp.alertSound,
  };
}

export class Enemy {
  /** @param {object} def entry from world/levels.js parseLevel().enemies */
  constructor(def) {
    // Bestiary species arrive as def.speciesId, def.species, or a
    // def.kind of the form "bst-<region>-<class>-<slot>" (level files).
    const speciesRef = def.speciesId ?? def.species
      ?? (isSpeciesId(def.kind) ? def.kind : null);
    this.species = speciesRef != null ? getSpecies(speciesRef) : null;
    this._defLevel = def.level ?? null;
    this._defSplitDepth = def.splitDepth || 0;
    const K = this.species
      ? speciesKind(this.species, this._defLevel)
      : (ENEMY_KINDS[def.kind] || ENEMY_KINDS.cinderling);
    this.uid = ++_uid;
    this.kind = this.species
      ? this.species.baseKind
      : (def.kind in ENEMY_KINDS ? def.kind : 'cinderling');
    this.K = K;

    this.w = K.w;
    this.h = K.h;
    const hpScale = Number(def.hpScale) > 0 ? Number(def.hpScale) : 1;
    this.maxHp = Math.max(1, Math.round(K.hp * hpScale));
    this.hp = this.maxHp;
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
    if (this.species) this._initSpeciesState();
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
    if (this.species) {
      const pre = this._speciesHurtPre(dmg, opts, world);
      if (pre.blocked) return false;
      const killed = this._hurtCore(pre.dmg, pre.opts, world);
      this._speciesHurtPost(world);
      return killed;
    }
    return this._hurtCore(dmg, opts, world);
  }

  _hurtCore(dmg, opts, world) {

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
    if (this.species) {
      this.signatureHazards = [];
      this._sigEnd(999);
      this._speciesOnDeath(world);
    }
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
    if (this.species) {
      this.dmg = this.tunedDmg ?? this.K.dmg;
      this._initSpeciesState();
    }
  }

  /* ---------------------------------------------------------------- update */

  update(dt, world) {
    this.animPhase += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 4);
    if (this.touchCd > 0) this.touchCd -= dt;
    if (this.shootCd > 0) this.shootCd -= dt;
    if (this.atkCd > 0) this.atkCd -= dt;
    if (this.hopCd > 0) this.hopCd -= dt;
    if (this.species && !this.dead) this._tickDefense(dt, world);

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
    if (this.species) return this._thinkSpecies(dt, world, p, dist);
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
    if (this.species && (this.phased || this.burrowState === 'buried')) return;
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

  /* ==================================================== bestiary species ==
   * Everything below only runs for enemies built from a bestiary species
   * (def.speciesId / def.species / def.kind = "bst-..."). The six authored
   * kinds keep their original code paths untouched.
   */

  _initSpeciesState() {
    const sp = this.species;
    this.speciesId = sp.id;
    this.speciesName = sp.nameAr;
    this.level = this._defLevel ?? sp.level;
    const scaled = scaleSpeciesStats(sp, this.level);
    this.reward = { motes: scaled.rewardMotes, score: scaled.rewardScore };
    this.weakness = sp.weakness;
    this.shieldHp = sp.params.shieldHits;
    this.phased = false;
    this.wardUp = false;
    this.mirrorCd = 0;
    this.enraged = false;
    this.revived = false;
    this.splitDepth = this._defSplitDepth || 0;
    this.windup = null;          // { kind, t, dur, dir }
    this.beamT = 0;              // beam flash timer for the renderer
    this.beamDir = 1;
    this.fuseT = null;           // explode-attack fuse
    this.selfDestructed = false;
    this.noReward = false;
    this.hidden = false;         // stalk template, renderer fades the body
    this.chargeState = 'stalk';
    this.chargeT = 0;
    this.chargeCd = 0;
    this.burrowState = sp.behavior === 'burrow' ? 'buried' : 'emerged';
    this.burrowT = 0;
    this.diveState = 'hover';
    this.diveT = 0;
    this.diveVx = 0;
    this.diveVy = 0;
    this.climbState = 'climb';
    this.climbDir = 1;
    this.dropCd = 0;
    this.teleportCd = 1.2 + sp.params.phase;
    this.orbitAngle = sp.params.phase * Math.PI * 2;
    this._regenAcc = 0;
    this._summons = [];
    // ---- class signature (ENEMY_BEHAVIOR_AR): one learnable behaviour
    // per class, layered over the species movement/attack/defence.
    // Public fields for renderer/UI/tests: signatureId, signatureAr,
    // telegraphAr (set while telegraphing), classSig {phase,t,dur,...},
    // signatureHazards (mage rune mines), exposed (punish window).
    this.signatureId = sp.signatureId;
    this.signatureAr = sp.signatureAr;
    this.classBehavior = sp.classBehavior;
    this.telegraphAr = null;
    this.exposed = false;
    this.signatureHazards = [];
    this._sigPhaseBreaks = 0;      // miniboss: thresholds already roared
    this.classSig = {
      id: sp.signatureId, phase: 'idle', t: 0, dur: 0,
      cd: 1.4 + sp.params.phase * 1.1, dir: 1, x: 0, y: 0, vx: 0, vy: 0,
      parried: false, fired: false,
    };
  }

  /** Draw via the procedural bestiary renderer (falls back to art.js). */
  draw(ctx, t) {
    drawBestiaryEnemy(ctx, this, t);
  }

  /* ---------------------------------------------------------- defence layer */

  _tickDefense(dt, world) {
    const sp = this.species;
    const cycle = this.animPhase + sp.params.phase * sp.params.phasePeriod;
    this.phased = sp.defense === 'phase'
      && (cycle % sp.params.phasePeriod) > sp.params.phasePeriod - 1.15;
    this.wardUp = sp.defense === 'ward' && (cycle % 4.2) < 1.3;
    if (this.mirrorCd > 0) this.mirrorCd -= dt;
    if (this.beamT > 0) this.beamT -= dt;
    if (sp.defense === 'regen' && this.hp > 0 && this.hp < this.maxHp) {
      this._regenAcc += sp.params.regenPerSec * dt;
      if (this._regenAcc >= 1) {
        this._regenAcc -= 1;
        this.hp = Math.min(this.maxHp, this.hp + 1);
        world.particles.emit('heal', this.x, this.y - this.h * 0.3, { count: 3, speedScale: 0.5 });
      }
    }
    if (this.enraged && Math.random() < dt * 6) {
      world.particles.emit('ember', this.x, this.y - this.h * 0.4, { count: 1, color: '#ff5a3c' });
    }
  }

  /**
   * Species defence gate in front of the core hurt() logic.
   * @returns {{blocked:boolean, dmg?:number, opts?:object}}
   */
  _speciesHurtPre(dmg, opts, world) {
    const sp = this.species;
    const clang = (sound = 'ui_error') => {
      this.hurtFlash = 0.45;
      this.aggro = 1;
      world.audio.playSfx(sound, { vol: 0.32, pitch: 1.5, throttle: 70 });
      world.particles.emit('spark', this.x + this.facing * 9, this.y - 2, {
        count: 7, dir: this.facing > 0 ? 0 : Math.PI, spread: 1.0, speedScale: 0.9,
      });
      return { blocked: true };
    };

    if (this.burrowState === 'buried' && opts.source !== 'nova') return clang('gate');
    if (this.phased) {
      this.aggro = 1;
      world.particles.emit('shadow', this.x, this.y, { count: 6 });
      return { blocked: true };
    }
    if (this.wardUp) return clang();
    // Elite signature: duelist parry. A frontal bolt during the raised-
    // guard telegraph is negated and answered with a riposte lunge;
    // pierce/dash/nova and shots from behind pass straight through.
    if (sp.classId === 'elite' && this.classSig.phase === 'telegraph'
        && !opts.pierce && (opts.source === 'bolt' || opts.source == null)
        && opts.kb != null && sign(opts.kb) === -this.facing) {
      this.classSig.parried = true;
      this.classSig.t = Math.min(this.classSig.t, 0.12);
      this.hurtFlash = 0.6;
      this.aggro = 1;
      world.audio.playSfx('gate', { vol: 0.45, pitch: 1.7, throttle: 90 });
      world.particles.emit('spark', this.x + this.facing * 12, this.y - 4, {
        count: 12, dir: this.facing > 0 ? 0 : Math.PI, spread: 0.7, speedScale: 1.1,
      });
      this._sigFloat(world, 'صُدّت! الردّ قادم');
      return { blocked: true };
    }
    // Bulwark template: frontal shield, same counter-play as armour.
    if (sp.behavior === 'bulwark' && !opts.pierce && opts.kb != null
        && sign(opts.kb) === -this.facing) return clang('gate');
    // Mirror defence reflects bolt fire back at the player.
    if (sp.defense === 'mirror' && this.mirrorCd <= 0 && opts.source === 'bolt') {
      this.mirrorCd = 5;
      this.hurtFlash = 0.6;
      this.aggro = 1;
      const p = world.player;
      if (p && world.shots) {
        const dx = p.x - this.x, dy = (p.y - 4) - this.y;
        const dl = Math.hypot(dx, dy) || 1;
        world.shots.spawn({
          kind: 'orb', x: this.x + this.facing * 10, y: this.y - 2,
          vx: (dx / dl) * 185, vy: (dy / dl) * 185, r: 5, damage: 1,
          friendly: false, color: sp.palette.glow, life: 2.6, scale: 0.9,
        });
      }
      world.audio.playSfx('bolt', { vol: 0.4, pitch: 1.6, throttle: 90 });
      world.particles.emit('spark', this.x, this.y, { count: 10, color: sp.palette.glow });
      return { blocked: true };
    }
    // Elemental shield absorbs hits; piercing sources and the species'
    // weakness source punch straight through it.
    if (sp.defense === 'shield' && this.shieldHp > 0 && !opts.pierce
        && opts.source !== sp.weakness.source) {
      this.shieldHp -= 1;
      world.particles.emit('nova', this.x, this.y, { count: 8, speedScale: 0.35, color: sp.palette.glow });
      return clang('gate');
    }
    // Weakness source deals double.
    if (opts.source && opts.source === sp.weakness.source) {
      dmg *= 2;
      world.audio.playSfx('crit', { vol: 0.5, throttle: 60 });
      world.particles.emit('spark', this.x, this.y, { count: 10, color: '#ffe9a8' });
    }
    // Anchored: halved damage (min 1), barely knocked back.
    if (sp.defense === 'anchored') {
      dmg = Math.max(1, Math.ceil(dmg / 2));
      opts = { ...opts, kb: (opts.kb ?? -this.facing * 90) * 0.12 };
    }
    // Heavy signature: while braced for the stomp it barely budges
    // (damage still lands in full — the counter is jumping the wave).
    if (sp.classId === 'heavy' && this.classSig.phase === 'telegraph') {
      opts = { ...opts, kb: (opts.kb ?? -this.facing * 90) * 0.08 };
    }
    // Undying: survive the killing blow once, at 30% hp.
    if (sp.defense === 'undying' && !this.revived && this.hp - dmg <= 0) {
      this.revived = true;
      const target = Math.max(1, Math.ceil(this.maxHp * 0.3));
      this.aggro = 1;
      this.hurtFlash = 1;
      world.particles.emit('heal', this.x, this.y, { count: 16, color: sp.palette.glow });
      world.audio.playSfx('heal', { vol: 0.5, pitch: 0.7, throttle: 120 });
      if (this.hp <= target) { this.hp = target; return { blocked: true }; }
      dmg = this.hp - target;
    }
    return { blocked: false, dmg, opts };
  }

  _speciesHurtPost(world) {
    const sp = this.species;
    // Miniboss signature: crossing 66% / 33% queues the phase-break
    // roar for the next think tick (never mid-hurt, so it telegraphs).
    if (!this.dead && sp.classId === 'miniboss') {
      const want = this.hp <= this.maxHp * 0.33 ? 2 : this.hp <= this.maxHp * 0.66 ? 1 : 0;
      if (want > this._sigPhaseBreaks) this.classSig.cd = 0;
    }
    if (!this.dead && sp.defense === 'enrage' && !this.enraged
        && this.hp <= this.maxHp * sp.params.enrageAt) {
      this.enraged = true;
      if (this.dmg < 2) this.dmg += 1;
      world.particles.emit('explode', this.x, this.y, { count: 10, color: '#ff5a3c' });
      world.audio.playSfx('boss_roar', { vol: 0.35, pitch: 1.3, throttle: 200 });
    }
  }

  /** Death hooks: split into children, explode-attack final blast. */
  _speciesOnDeath(world) {
    const sp = this.species;
    if (sp.defense === 'split' && this.splitDepth < 1 && Array.isArray(world.enemies)) {
      for (let i = 0; i < sp.params.splitCount; i++) {
        const child = spawnBestiaryEnemy(sp.id, this.x + (i === 0 ? -14 : 14), this.y - 4, {
          level: this.level, hpScale: 0.38, splitDepth: this.splitDepth + 1,
          patrol: this.patrol, seed: (this.seed + 0.37 * (i + 1)) % 1,
        });
        if (!child) continue;
        child.w = Math.max(10, Math.round(child.w * 0.72));
        child.h = Math.max(10, Math.round(child.h * 0.72));
        child.aggro = 1;
        if (typeof world._tuneEnemy === 'function') world._tuneEnemy(child);
        child.vx = (i === 0 ? -1 : 1) * 130;
        child.vy = -190;
        world.enemies.push(child);
      }
      world.particles.emit('shadow', this.x, this.y, { count: 12, color: sp.palette.glow });
    }
    if (sp.attack === 'explode' && !this.selfDestructed) this._explodeBlast(world);
  }

  _explodeBlast(world) {
    const sp = this.species;
    world.particles.emit('explode', this.x, this.y, { count: 26, color: sp.palette.glow });
    world.particles.emit('ember', this.x, this.y, { count: 12 });
    world.audio.playSfx('explode', { vol: 0.55, pitch: 0.9, throttle: 60 });
    const p = world.player;
    if (p && !p.dead && Math.hypot(p.x - this.x, p.y - this.y) < 68) {
      world.hurtPlayer(this.dmg, sign(p.x - this.x) || 1);
    }
  }

  /* ------------------------------------------------------------- think core */

  _thinkSpecies(dt, world, p, dist) {
    const sp = this.species;
    const engaged = this.aggro > 0.45 && p && !p.dead;
    const speedMul = (this.enraged ? 1.45 : 1) * sp.params.aggression;

    // Explode fuse runs regardless of other states.
    if (this.fuseT != null) {
      this.fuseT -= dt;
      this.hurtFlash = Math.max(this.hurtFlash, (Math.sin(world.time * 26) > 0 ? 0.9 : 0.15));
      if (engaged) this._speciesMove(dt, world, p, dist, engaged, speedMul * 0.55);
      if (this.fuseT <= 0) {
        this.fuseT = null;
        this.selfDestructed = true;
        this.noReward = true;
        this.hp = 0;
        this._explodeBlast(world);
        this._die(world, {});
      }
      return;
    }

    // Windup (telegraph) holds position, then the strike lands.
    // Class-signature windups (kind "sig:*") are driven below instead.
    if (this.windup && !String(this.windup.kind).startsWith('sig:')) {
      this.state = 'windup';
      this._hold(dt, world);
      this.windup.t -= dt;
      if (this.windup.t <= 0) {
        const w = this.windup;
        this.windup = null;
        this._speciesStrike(w.kind, w.dir, world, p);
      }
      return;
    }

    // Class signature layer: hazards tick even while it is idle; an
    // active signature owns the body (move + attack) until it recovers.
    this._tickSignatureHazards(dt, world, p);
    if (this._thinkClassSignature(dt, world, p, dist, engaged, speedMul)) return;

    this._speciesMove(dt, world, p, dist, engaged, speedMul);
    if (engaged && !this.dead) this._speciesAttack(dt, world, p, dist);
  }

  /* ------------------------------------------------- class signatures ==
   * One signature per class (ENEMY_BEHAVIOR_AR). Shared contract:
   * telegraph (fixed duration, Arabic label + particles + windup field
   * for the renderer) -> strike -> exposed recover. Signature damage is
   * capped (projectiles/hazards 1, lunges use the tuned this.dmg), and
   * cooldowns are long enough that the species' own attack stays primary.
   * Returns true while the signature owns the body this tick.
   */

  _sigFloat(world, text) {
    if (Array.isArray(world.floatTexts)) {
      world.floatTexts.push({ x: this.x, y: this.y - this.h / 2 - 16, text, t: 0, color: '#ffe9a8' });
    }
  }

  _sigStart(phase, dur, world, p) {
    const sig = this.classSig;
    sig.phase = phase;
    sig.t = dur;
    sig.dur = dur;
    // Aim is locked at telegraph start: the strike never re-aims, so
    // moving after the tell always works.
    if (phase === 'telegraph') {
      sig.dir = p ? (sign(p.x - this.x) || this.facing) : this.facing;
      sig.x = p ? p.x : this.x;
      sig.y = p ? p.y : this.y;
      sig.parried = false;
    }
    sig.fired = false;
    this.exposed = false;
    if (phase === 'telegraph') {
      this.state = 'windup';
      this.telegraphAr = this.classBehavior.telegraphAr;
      // Reuse the renderer's windup field (lean-back + beam-style line
      // for the ranged lane) without hijacking the species attack.
      this.windup = { kind: `sig:${this.signatureId}`, t: dur, dur, dir: sig.dir, labelAr: this.signatureAr };
      this._sigFloat(world, this.signatureAr);
      world.audio.playSfx('warn', { vol: 0.3, pitch: 1.1, throttle: 220 });
      world.particles.emit('spark', this.x, this.y - this.h * 0.4, {
        count: 8, color: this.species.palette.glow, speedScale: 0.6,
      });
    }
  }

  _sigEnd(cd) {
    const sig = this.classSig;
    sig.phase = 'idle';
    sig.t = 0;
    sig.cd = cd;
    this.telegraphAr = null;
    this.exposed = false;
    this.hidden = false;
    if (this.windup && String(this.windup.kind).startsWith('sig:')) this.windup = null;
    // Never chain straight into the species attack after a signature.
    this.atkCd = Math.max(this.atkCd, 0.35);
  }

  _sigRecover(dur, cd) {
    const sig = this.classSig;
    sig.phase = 'recover';
    sig.t = dur;
    sig.dur = dur;
    sig.cd = cd;
    this.telegraphAr = null;
    this.exposed = true;
    this.state = 'recover';
    if (this.windup && String(this.windup.kind).startsWith('sig:')) this.windup = null;
  }

  _tickSignatureHazards(dt, world, p) {
    if (!this.signatureHazards.length) return;
    for (let i = this.signatureHazards.length - 1; i >= 0; i--) {
      const hz = this.signatureHazards[i];
      hz.t -= dt;
      if (Math.random() < dt * 14) {
        world.particles.emit(this.species.particle, hz.x, hz.y, { count: 1, speedScale: 0.4, color: this.species.palette.glow });
      }
      if (hz.t > 0) continue;
      this.signatureHazards.splice(i, 1);
      world.particles.emit('explode', hz.x, hz.y, { count: 18, color: this.species.palette.glow });
      world.audio.playSfx('explode', { vol: 0.4, pitch: 1.2, throttle: 90 });
      if (p && !p.dead && Math.hypot(p.x - hz.x, p.y - hz.y) < hz.r) {
        world.hurtPlayer(1, sign(p.x - hz.x) || 1);
      }
    }
  }

  _thinkClassSignature(dt, world, p, dist, engaged, speedMul) {
    const sp = this.species;
    const sig = this.classSig;
    if (sig.phase === 'idle' && sig.cd > 0) sig.cd -= dt;
    if (sig.phase === 'idle') {
      if (!engaged || this.burrowState === 'buried' || this.phased || sig.cd > 0) return false;
      return this._sigMaybeStart(dt, world, p, dist);
    }

    // Active signature: count down, keep the windup mirror in sync.
    sig.t -= dt;
    if (this.windup && String(this.windup.kind).startsWith('sig:')) this.windup.t = Math.max(0, sig.t);
    const chase = this.K.chaseSpeed * speedMul;
    const done = sig.t <= 0;

    switch (sp.classId) {
      case 'normal': { // pack lunge: telegraph -> straight lunge -> pant
        if (sig.phase === 'telegraph') {
          this.state = 'windup'; this.facing = sig.dir;
          this._hold(dt, world);
          if (Math.random() < dt * 12) world.particles.emit('dust', this.x - sig.dir * 8, this.y + this.h * 0.4, { count: 2 });
          if (done) { this._sigStart('active', 0.42, world, p); this.vx = sig.dir * Math.max(215, chase * 2.1); if (!sp.aerial && this.onGround) this.vy = -150; }
        } else if (sig.phase === 'active') {
          this.state = 'attack';
          if (sp.aerial) this._fly(dt, world, sig.dir * Math.max(215, chase * 2.1), clamp((sig.y - this.y) * 2.4, -90, 90));
          else this._walk(dt, world, sig.dir * Math.max(215, chase * 2.1));
          if (done) this._sigRecover(0.65, 3.1);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'elite': { // duelist parry -> riposte (only if parried) / exposed
        if (sig.phase === 'telegraph') {
          this.state = 'guard';
          if (sp.aerial) this._fly(dt, world, 0, Math.sin(world.time * 3 + this.seed * 6) * 10);
          else this._walk(dt, world, 0);
          if (Math.random() < dt * 8) world.particles.emit('spark', this.x + this.facing * 12, this.y - 4, { count: 1, color: sp.palette.glow });
          if (done) {
            if (sig.parried) {
              this._sigStart('active', 0.34, world, p);
              sig.dir = this.facing;
              this.vx = sig.dir * 300;
              world.audio.playSfx('dash', { vol: 0.4, pitch: 1.25, throttle: 120 });
            } else this._sigRecover(0.55, 3.6);
          }
        } else if (sig.phase === 'active') {
          this.state = 'attack';
          if (sp.aerial) this._fly(dt, world, sig.dir * 300, clamp(((p ? p.y : this.y) - this.y) * 3, -140, 140));
          else this._walk(dt, world, sig.dir * 300);
          if (!sig.fired && p && dist < 44) { sig.fired = true; world.hurtPlayer(Math.min(2, this.dmg), sig.dir); }
          if (done) this._sigRecover(0.5, 3.6);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'flyer': { // barrel roll sideways, then swoop at the old spot
        if (sig.phase === 'telegraph') {
          this.state = 'windup';
          this._fly(dt, world, 0, -26);
          if (done) {
            this._sigStart('active', 0.38, world, p);
            sig.vx = -sig.dir * Math.max(190, chase * 1.9);
            sig.vy = -120;
            this.vx = sig.vx;
            this.vy = sig.vy;
            world.audio.playSfx('wings', { vol: 0.4, pitch: 1.35, throttle: 120 });
          }
        } else if (sig.phase === 'active') {
          this.state = 'attack';
          const k = clamp(1 - sig.t / sig.dur, 0, 1);
          // Roll out, then curve back toward where the player stood.
          const tx = sig.x, ty = sig.y - 6;
          const vx = sig.vx * (1 - k) + clamp((tx - this.x) * 3.4, -280, 280) * k;
          const vy = sig.vy * (1 - k) + clamp((ty - this.y) * 3.4, -220, 220) * k;
          this._fly(dt, world, vx, vy);
          if (Math.random() < dt * 16) world.particles.emit(sp.particle, this.x, this.y, { count: 1, speedScale: 0.5 });
          if (done) this._sigRecover(0.6, 3.4);
        } else { // slow climb back up: the punish window
          this._fly(dt, world, sig.dir * chase * 0.35, -46);
          if (done) this._sigEnd(sig.cd);
        }
        return true;
      }
      case 'ranged': { // marked lane (attack-triggered) / retreat hop
        if (sig.phase === 'telegraph') {
          this.state = 'windup'; this.facing = sig.dir;
          this._hold(dt, world);
          if (done) {
            // Fire the species' own projectile attack down the marked
            // lane: aim locked to where the player stood at the tell.
            if (p && !p.dead) this._fireProjectileAttack(world, { x: sig.x, y: sig.y }, sig.dir);
            this.atkCd = sp.stats.cooldown * (this.enraged ? 0.7 : 1);
            this._sigRecover(0.4, 0.8);
          }
        } else if (sig.phase === 'active') { // retreat hop away from player
          this.state = 'chase';
          if (sp.aerial) this._fly(dt, world, -sig.dir * Math.max(170, chase * 1.8), -70);
          else this._walk(dt, world, -sig.dir * Math.max(150, chase * 1.7));
          if (done) this._sigRecover(0.35, 2.6);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'heavy': { // brace -> ground stomp waves -> exposed
        if (sig.phase === 'telegraph') {
          this.state = 'windup';
          this._walk(dt, world, 0);
          if (Math.random() < dt * 10) world.particles.emit('dust', this.x + (Math.random() - 0.5) * 44, this.y + this.h * 0.45, { count: 2, speedScale: 0.6 });
          if (done) {
            this.state = 'attack';
            world.cam?.addTrauma?.(0.45);
            world.audio.playSfx('gate', { vol: 0.55, pitch: 0.6, throttle: 150 });
            world.particles.emit('dust', this.x, this.y + this.h * 0.45, { count: 22, speedScale: 1.25 });
            if (world.shots) {
              for (const s of [-1, 1]) {
                world.shots.spawn({
                  kind: 'wave', x: this.x + s * 16, y: this.y + this.h * 0.34,
                  vx: s * 235, vy: 0, r: 9, damage: 1, friendly: false,
                  color: sp.palette.glow, life: 1.05, scale: 1.2,
                });
              }
            }
            if (p && dist < 54 && p.onGround) world.hurtPlayer(1, sign(p.x - this.x) || sig.dir);
            this._sigRecover(0.8, 4.4);
          }
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'stealth': { // vanish -> reappear behind -> backstab -> exposed
        if (sig.phase === 'telegraph') {
          // First half: fade out here. Second half: eyes glint behind you.
          this.state = 'windup';
          this.hidden = true;
          if (!sig.fired && sig.t <= sig.dur * 0.45 && p) {
            sig.fired = true;
            world.particles.emit('shadow', this.x, this.y, { count: 14, color: sp.palette.glow });
            const behind = -(p.facing || 1);
            this.x = clamp(p.x + behind * 34, this.patrol.left - 260, this.patrol.right + 260);
            if (sp.aerial) this.y = p.y - 8;
            this.facing = sign(p.x - this.x) || 1;
            sig.dir = this.facing;
            this.vx = 0; this.vy = 0;
            world.particles.emit('spark', this.x, this.y - 6, { count: 6, color: '#ff5a8a' });
            world.audio.playSfx('dash', { vol: 0.28, pitch: 1.6, throttle: 150 });
          }
          this._hold(dt, world);
          if (done) {
            this.hidden = false;
            this._sigStart('active', 0.3, world, p);
            sig.dir = this.facing;
            this.vx = sig.dir * 285;
            world.audio.playSfx('dash', { vol: 0.38, pitch: 1.4, throttle: 120 });
          }
        } else if (sig.phase === 'active') {
          this.state = 'attack';
          if (sp.aerial) this._fly(dt, world, sig.dir * 285, clamp(((p ? p.y : this.y) - this.y) * 3, -130, 130));
          else this._walk(dt, world, sig.dir * 285);
          if (!sig.fired && p && dist < 42) { sig.fired = true; world.hurtPlayer(Math.min(2, this.dmg), sig.dir); }
          if (done) this._sigRecover(0.7, 4.0);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'mage': { // channel -> two rune mines -> recover
        if (sig.phase === 'telegraph') {
          this.state = 'windup';
          this._hold(dt, world);
          if (Math.random() < dt * 14) world.particles.emit(sp.particle, this.x, this.y - this.h * 0.3, { count: 2, color: sp.palette.glow });
          if (done && p) {
            const ahead = clamp((p.vx || 0) * 0.55, -72, 72);
            const gy = p.y + (p.h ? p.h * 0.32 : 10);
            this.signatureHazards.push(
              { kind: 'rune_mine', x: p.x, y: gy, r: 46, t: 1.05, dur: 1.05 },
              { kind: 'rune_mine', x: p.x + ahead + (ahead === 0 ? sig.dir * 58 : 0), y: gy, r: 46, t: 1.25, dur: 1.25 },
            );
            world.audio.playSfx('bolt', { vol: 0.4, pitch: 0.8, throttle: 150 });
            this._sigRecover(0.55, 4.8);
          } else if (done) this._sigRecover(0.4, 3.0);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'miniboss': { // phase-break roar: wave + summons
        if (sig.phase === 'telegraph') {
          this.state = 'windup';
          this._hold(dt, world);
          if (Math.random() < dt * 12) world.particles.emit(sp.particle, this.x, this.y - this.h * 0.35, { count: 2, color: sp.palette.glow });
          if (done) {
            this._sigPhaseBreaks += 1;
            this.state = 'attack';
            world.cam?.addTrauma?.(0.6);
            world.audio.playSfx('boss_roar', { vol: 0.6, pitch: 1.15, throttle: 200 });
            world.particles.emit('nova', this.x, this.y, { count: 26, color: sp.palette.glow });
            if (world.shots) {
              for (const s of [-1, 1]) {
                world.shots.spawn({
                  kind: 'wave', x: this.x + s * 18, y: this.y + this.h * 0.34,
                  vx: s * 255, vy: 0, r: 10, damage: 1, friendly: false,
                  color: sp.palette.glow, life: 1.1, scale: 1.25,
                });
              }
            }
            if (Array.isArray(world.enemies)) {
              this._summons = this._summons.filter((m) => m && !m.dead);
              const count = Math.min(2, Math.max(0, 3 - this._summons.length));
              for (let i = 0; i < count; i++) {
                const minionSpecies = pickSpecies({
                  region: sp.region, classId: 'normal',
                  level: Math.max(1, this.level - 2),
                  seed: (this.uid * 104729 + this._sigPhaseBreaks * 131 + i * 17) >>> 0,
                });
                if (!minionSpecies) continue;
                const m = spawnBestiaryEnemy(minionSpecies.id,
                  this.x + (i === 0 ? -42 : 42), this.y - 6, {
                    level: Math.max(1, this.level - 2), patrol: this.patrol,
                    seed: (this.seed + 0.23 * (i + 1)) % 1,
                  });
                if (!m) continue;
                m.aggro = 1;
                m.summonedBy = this.uid;
                this._summons.push(m);
                world.enemies.push(m);
                world.particles.emit('shadow', m.x, m.y, { count: 10, color: sp.palette.glow });
              }
            }
            this._sigRecover(0.7, 2.2);
          }
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      case 'legendary': { // void rifts -> orbs + swap to a rift -> exposed
        if (sig.phase === 'telegraph') {
          this.state = 'windup';
          this._hold(dt, world);
          if (Math.random() < dt * 16) {
            for (const s of [-1, 1]) {
              world.particles.emit('shadow', sig.x + s * 86, sig.y - 18, { count: 1, color: sp.palette.glow });
            }
          }
          if (done && p) {
            const rifts = [sig.x - 86, sig.x + 86];
            if (world.shots) {
              for (const rx of rifts) {
                const dx = p.x - rx, dy = (p.y - 4) - (sig.y - 18);
                const dl = Math.hypot(dx, dy) || 1;
                world.shots.spawn({
                  kind: 'orb', x: rx, y: sig.y - 18,
                  vx: (dx / dl) * 175, vy: (dy / dl) * 175, r: 6, damage: 1,
                  friendly: false, color: sp.palette.glow, life: 2.8, scale: 1.05,
                });
                world.particles.emit('shadow', rx, sig.y - 18, { count: 10, color: sp.palette.glow });
              }
            }
            // Swap to the rift farther from the player, then stand exposed.
            const dest = Math.abs(rifts[0] - p.x) > Math.abs(rifts[1] - p.x) ? rifts[0] : rifts[1];
            world.particles.emit('shadow', this.x, this.y, { count: 14, color: sp.palette.glow });
            this.x = clamp(dest, this.patrol.left - 280, this.patrol.right + 280);
            if (sp.aerial) this.y = sig.y - 26;
            this.vx = 0; this.vy = 0;
            this.facing = sign(p.x - this.x) || this.facing;
            world.audio.playSfx('dash', { vol: 0.42, pitch: 0.9, throttle: 150 });
            this._sigRecover(0.75, 5.2);
          } else if (done) this._sigRecover(0.5, 3.4);
        } else { this._hold(dt, world); if (done) this._sigEnd(sig.cd); }
        return true;
      }
      default:
        return false;
    }
  }

  /** Start conditions per class; returns true if the signature began. */
  _sigMaybeStart(dt, world, p, dist) {
    void dt;
    const sp = this.species;
    const sig = this.classSig;
    const retry = () => { sig.cd = 0.25; return false; };
    switch (sp.classId) {
      case 'normal':
        if (dist < 46 || dist > 190) return retry();
        this._sigStart('telegraph', 0.38, world, p);
        return true;
      case 'elite':
        if (dist > 230) return retry();
        this._sigStart('telegraph', 0.55, world, p);
        return true;
      case 'flyer':
        if (dist > 210) return retry();
        this._sigStart('telegraph', 0.34, world, p);
        return true;
      case 'ranged':
        // Lane telegraph is attack-triggered (see _speciesAttack); the
        // idle signature is the retreat hop when the player closes in.
        if (dist > 82) return retry();
        this._sigStart('telegraph', 0.3, world, p);
        sig.phase = 'active'; // hop is its own tell; no extra windup
        sig.t = 0.36; sig.dur = 0.36;
        this.telegraphAr = this.classBehavior.telegraphAr;
        if (!sp.aerial && this.onGround) this.vy = -235;
        world.particles.emit('dust', this.x, this.y + this.h * 0.4, { count: 8 });
        return true;
      case 'heavy':
        if (dist > 150) return retry();
        this._sigStart('telegraph', 0.6, world, p);
        return true;
      case 'stealth':
        if (dist < 54 || dist > 250) return retry();
        this._sigStart('telegraph', 0.85, world, p);
        return true;
      case 'mage':
        if (dist > 265 || this.signatureHazards.length) return retry();
        this._sigStart('telegraph', 0.65, world, p);
        return true;
      case 'miniboss': {
        const want = this.hp <= this.maxHp * 0.33 ? 2 : this.hp <= this.maxHp * 0.66 ? 1 : 0;
        if (want <= this._sigPhaseBreaks) { sig.cd = 0.4; return false; }
        this._sigStart('telegraph', 0.8, world, p);
        return true;
      }
      case 'legendary':
        if (dist > 280) return retry();
        this._sigStart('telegraph', 0.75, world, p);
        return true;
      default:
        return false;
    }
  }

  _hold(dt, world) {
    if (this.species.aerial || this.species.water) this._fly(dt, world, 0, Math.sin(world.time * 3 + this.seed * 6) * 8);
    else this._walk(dt, world, 0);
  }

  _speciesMove(dt, world, p, dist, engaged, speedMul) {
    const sp = this.species;
    const K = this.K;
    const chase = K.chaseSpeed * speedMul;
    const dir = p ? (sign(p.x - this.x) || this.facing) : this.facing;
    this.hidden = false;

    switch (sp.behavior) {
      case 'turret':
        this.state = 'guard';
        this._hold(dt, world);
        return;

      case 'burrow': return this._moveBurrow(dt, world, p, dist, engaged, chase);
      case 'charge': return this._moveCharge(dt, world, p, dist, engaged, chase, dir);
      case 'blink': {
        if (engaged) {
          this.teleportCd -= dt;
          if (this.teleportCd <= 0 && dist > 52) {
            world.particles.emit('shadow', this.x, this.y, { count: 12, color: sp.palette.glow });
            const behind = (p.facing || 1) * -1;
            this.x = clamp(p.x + behind * sp.params.teleportRange * 0.62,
              this.patrol.left - 240, this.patrol.right + 240);
            if (sp.aerial) this.y = p.y - 34;
            this.vx = 0; this.vy = 0;
            this.teleportCd = sp.params.phasePeriod * 0.85;
            world.particles.emit('shadow', this.x, this.y, { count: 12, color: sp.palette.glow });
            world.audio.playSfx('dash', { vol: 0.3, pitch: 1.4, throttle: 120 });
          }
        }
        break; // fall through to generic approach below
      }
      case 'climb': return this._moveClimb(dt, world, p, engaged, chase);
      case 'dive': return this._moveDive(dt, world, p, engaged, chase);
      case 'orbit': {
        if (!engaged) { this.state = 'patrol'; this._patrolAir(dt, world, K.patrolSpeed, 10); return; }
        this.state = 'chase';
        this.orbitAngle += dt * 1.7 * (this.seed > 0.5 ? 1 : -1) * speedMul;
        const tx = p.x + Math.cos(this.orbitAngle) * 80;
        const ty = (p.y - 26) + Math.sin(this.orbitAngle) * 42;
        this._fly(dt, world,
          clamp((tx - this.x) * 3.2, -chase * 1.5, chase * 1.5),
          clamp((ty - this.y) * 3.2, -chase * 1.5, chase * 1.5));
        return;
      }
      case 'sine': {
        if (!engaged) { this.state = 'patrol'; this._patrolAir(dt, world, K.patrolSpeed, 12); return; }
        this.state = 'chase';
        const wob = Math.sin(world.time * 4.6 + this.seed * 6) * 46;
        const tx = p.x, ty = p.y - 42;
        const dl = Math.hypot(tx - this.x, ty - this.y) || 1;
        this._fly(dt, world,
          ((tx - this.x) / dl) * chase,
          ((ty - this.y) / dl) * chase + wob);
        return;
      }
      case 'swim': {
        const inWater = world.map.waterAtPx ? world.map.waterAtPx(this.x, this.y) : true;
        if (!inWater) { this.state = 'patrol'; this._walk(dt, world, this.vx * 0.6); return; }
        if (engaged) {
          this.state = 'chase';
          this._fly(dt, world, dir * chase, clamp(((p.y - 4) - this.y) * 2.4, -85, 85));
        } else {
          this.state = 'patrol';
          this._patrolAir(dt, world, K.patrolSpeed, 6);
        }
        return;
      }
      case 'kite': {
        if (!engaged) {
          this.state = 'patrol';
          if (sp.aerial) this._patrolAir(dt, world, K.patrolSpeed, 10);
          else this._patrolGround(dt, world, K.patrolSpeed);
          return;
        }
        this.state = 'chase';
        const standoff = Math.max(84, sp.stats.range * 0.72);
        const move = dist > standoff + 16 ? 1 : dist < standoff - 22 ? -1 : 0;
        if (sp.aerial) {
          const ty = p.y - 40;
          this._fly(dt, world, dir * move * chase, clamp((ty - this.y) * 2.6, -75, 75));
        } else {
          this._walk(dt, world, dir * move * chase);
          if (move < 0 && this.onGround && !world.map.groundBelow(this, 5)) this.vy = -250;
        }
        return;
      }
      case 'hop': {
        if (!engaged) { this.state = 'patrol'; this._patrolGround(dt, world, K.patrolSpeed); return; }
        this.state = 'chase';
        if (this.onGround && this.hopCd <= 0) {
          this.vy = -(255 + sp.params.phase * 70);
          this.vx = dir * chase * 1.25;
          this.hopCd = 0.55 + sp.params.phase * 0.3;
        }
        this._walk(dt, world, this.onGround ? 0 : dir * chase);
        return;
      }
      case 'stalk': {
        if (!engaged) { this.state = 'patrol'; this._patrolGround(dt, world, K.patrolSpeed); return; }
        this.state = 'chase';
        this.hidden = dist > 72;
        const sp2 = dist > 72 ? chase * 0.55 : chase * 1.35;
        if (sp.aerial) this._fly(dt, world, dir * sp2, clamp(((p.y - 10) - this.y) * 2.6, -80, 80));
        else this._walk(dt, world, dir * sp2);
        return;
      }
      case 'bulwark': {
        if (!engaged) { this.state = 'guard'; this._patrolGround(dt, world, K.patrolSpeed); return; }
        this.state = 'guard';
        this._walk(dt, world, dir * chase);
        return;
      }
      default: break; // patrol / chase / blink fall through
    }

    // Generic approach: patrol, chase, blink.
    if (engaged) {
      this.state = 'chase';
      if (sp.aerial) {
        const ty = p.y - 30;
        const dl = Math.hypot(p.x - this.x, ty - this.y) || 1;
        const wob = Math.sin(world.time * 3.4 + this.seed * 6) * 16;
        this._fly(dt, world, ((p.x - this.x) / dl) * chase, ((ty - this.y) / dl) * chase + wob);
      } else {
        this._walk(dt, world, dir * chase);
        if (sp.behavior === 'chase' && this.onGround && !world.map.groundBelow(this, 6)
            && this.hopCd <= 0) {
          this.vy = -300;
          this.hopCd = 0.45;
        }
      }
    } else {
      this.state = 'patrol';
      if (sp.aerial) this._patrolAir(dt, world, K.patrolSpeed, 10);
      else this._patrolGround(dt, world, K.patrolSpeed);
    }
  }

  _moveBurrow(dt, world, p, dist, engaged, chase) {
    const sp = this.species;
    this.burrowT += dt;
    if (this.burrowState === 'buried') {
      this.state = 'buried';
      this.vx = 0; this.vy = 0;
      if (engaged && p) {
        // Tunnel toward the player, ignoring tiles (we are under them).
        const dir = sign(p.x - this.x) || this.facing;
        this.facing = dir;
        this.x += dir * chase * 0.85 * dt;
        if (Math.random() < dt * 8) {
          world.particles.emit('dust', this.x, this.y + this.h * 0.4, { count: 2, speedScale: 0.5 });
        }
        if (Math.abs(p.x - this.x) < 38 || this.burrowT > 4.5) {
          this.burrowState = 'emerged';
          this.burrowT = 0;
          this.vy = -285;
          this.state = 'attack';
          world.particles.emit('dust', this.x, this.y + this.h * 0.4, { count: 16, speedScale: 1.1 });
          world.audio.playSfx('gate', { vol: 0.35, pitch: 0.8, throttle: 150 });
          if (dist < 48) world.hurtPlayer(this.dmg, sign(p.x - this.x) || 1);
        }
      } else if (p && dist < this.K.detect * 0.85) {
        this.aggro = Math.max(this.aggro, 0.6);
      }
      return;
    }
    // Emerged: fight on the surface for a while, then dig back down.
    this.state = engaged ? 'chase' : 'patrol';
    if (engaged && p) this._walk(dt, world, (sign(p.x - this.x) || this.facing) * chase);
    else this._patrolGround(dt, world, this.K.patrolSpeed);
    if (this.burrowT > 2.6 && this.onGround) {
      this.burrowState = 'buried';
      this.burrowT = 0;
      this.baseY = this.y;
      world.particles.emit('dust', this.x, this.y + this.h * 0.4, { count: 12 });
    }
    void sp;
  }

  _moveCharge(dt, world, p, dist, engaged, chase, dir) {
    if (this.chargeCd > 0) this.chargeCd -= dt;
    this.chargeT += dt;
    if (!engaged) {
      this.chargeState = 'stalk';
      this.state = 'patrol';
      this._patrolGround(dt, world, this.K.patrolSpeed);
      return;
    }
    switch (this.chargeState) {
      case 'windup':
        this.state = 'windup';
        this._walk(dt, world, 0);
        if (Math.random() < dt * 10) {
          world.particles.emit('dust', this.x - this.facing * 10, this.y + this.h * 0.4, { count: 2 });
        }
        if (this.chargeT > 0.45) {
          this.chargeState = 'dash';
          this.chargeT = 0;
          this.vx = this.facing * 335;
          world.audio.playSfx('dash', { vol: 0.35, pitch: 0.8, throttle: 150 });
        }
        return;
      case 'dash':
        this.state = 'attack';
        this._walk(dt, world, this.facing * 335);
        if (this.chargeT > 0.4) {
          this.chargeState = 'recover';
          this.chargeT = 0;
          this.chargeCd = 1.6;
        }
        return;
      case 'recover':
        this.state = 'chase';
        this._walk(dt, world, dir * chase * 0.4);
        if (this.chargeT > 0.7) { this.chargeState = 'stalk'; this.chargeT = 0; }
        return;
      default: {
        this.state = 'chase';
        this._walk(dt, world, dir * chase);
        if (dist < 185 && dist > 44 && this.chargeCd <= 0
            && Math.abs(p.y - this.y) < 46) {
          this.chargeState = 'windup';
          this.chargeT = 0;
          this.facing = dir;
        }
      }
    }
  }

  _moveClimb(dt, world, p, engaged, chase) {
    if (this.dropCd > 0) this.dropCd -= dt;
    if (this.climbState === 'drop') {
      this.state = 'attack';
      this._walk(dt, world, this.vx);
      if (this.onGround) { this.climbState = 'return'; this.dropCd = 2.2; }
      return;
    }
    if (this.climbState === 'return') {
      this.state = 'patrol';
      this._fly(dt, world,
        clamp((this.spawn.x - this.x) * 3, -chase, chase),
        clamp((this.baseY - this.y) * 3, -chase, chase));
      if (Math.abs(this.y - this.baseY) < 6 && Math.abs(this.x - this.spawn.x) < 8) {
        this.climbState = 'climb';
      }
      return;
    }
    // Climbing a vertical column around the spawn point.
    this.state = engaged ? 'chase' : 'patrol';
    const top = this.baseY - 115;
    if (this.y <= top + 2) this.climbDir = 1;
    else if (this.y >= this.baseY - 2) this.climbDir = -1;
    this._fly(dt, world,
      clamp((this.spawn.x - this.x) * 3, -chase, chase),
      this.climbDir * chase * 0.8);
    if (engaged && p && this.dropCd <= 0
        && Math.abs(p.x - this.x) < 42 && p.y > this.y + 34) {
      this.climbState = 'drop';
      this.vy = 60;
      world.audio.playSfx('wings', { vol: 0.3, pitch: 0.8, throttle: 150 });
    }
  }

  _moveDive(dt, world, p, engaged, chase) {
    const sp = this.species;
    this.diveT += dt;
    if (!engaged) {
      this.diveState = 'hover';
      this.state = 'patrol';
      this._patrolAir(dt, world, this.K.patrolSpeed, 10);
      return;
    }
    switch (this.diveState) {
      case 'dive':
        this.state = 'attack';
        this._fly(dt, world, this.diveVx, this.diveVy);
        if (this.diveT > 0.48) { this.diveState = 'recover'; this.diveT = 0; }
        return;
      case 'recover': {
        this.state = 'chase';
        const ty = Math.min(this.baseY, p.y - 95);
        this._fly(dt, world,
          clamp((p.x - this.x) * 1.6, -chase, chase),
          clamp((ty - this.y) * 3, -chase * 1.3, chase));
        if (this.diveT > 0.9) { this.diveState = 'hover'; this.diveT = 0; }
        return;
      }
      default: {
        this.state = 'chase';
        const tx = p.x + Math.sin(world.time * 1.8 + this.seed * 6) * 54;
        const ty = p.y - 92;
        this._fly(dt, world,
          clamp((tx - this.x) * 2.6, -chase * 1.2, chase * 1.2),
          clamp((ty - this.y) * 2.6, -chase, chase));
        if (this.diveT > 1.15 + sp.params.phase * 0.7) {
          const dx = p.x - this.x, dy = (p.y - 4) - this.y;
          const dl = Math.hypot(dx, dy) || 1;
          this.diveVx = (dx / dl) * sp.params.diveSpeed;
          this.diveVy = (dy / dl) * sp.params.diveSpeed;
          this.diveState = 'dive';
          this.diveT = 0;
          world.audio.playSfx('wings', { vol: 0.35, pitch: 1.2, throttle: 150 });
        }
      }
    }
  }

  /* ------------------------------------------------------------ attack layer */

  _speciesAttack(dt, world, p, dist) {
    void dt;
    const sp = this.species;
    if (this.atkCd > 0 || this.burrowState === 'buried' || this.phased) return;
    const range = sp.stats.range;
    const dir = sign(p.x - this.x) || this.facing;

    switch (sp.attack) {
      case 'explode':
        if (dist <= range + 12) {
          this.fuseT = 0.7;
          world.audio.playSfx('warn', { vol: 0.4, pitch: 1.4, throttle: 200 });
        }
        return;
      case 'melee':
        if (dist <= range + 16) this._startWindup('melee', 0.28, dir, world);
        return;
      case 'aoe':
        if (dist <= range) this._startWindup('aoe', 0.42, dir, world);
        return;
      case 'beam':
        if (dist <= range && Math.abs(p.y - this.y) < 64) {
          this._startWindup('beam', 0.65, dir, world);
          world.audio.playSfx('warn', { vol: 0.32, pitch: 0.9, throttle: 200 });
        }
        return;
      case 'spikes':
        if (dist <= range) this._startWindup('spikes', 0.36, dir, world);
        return;
      case 'summon':
        if (dist <= range) this._startWindup('summon', 0.55, dir, world);
        return;
      case 'projectile':
      case 'spread':
      case 'homing':
      case 'trap':
        if (dist <= range && dist > 26) {
          // Ranged signature: every shot is preceded by a marked lane.
          if (sp.classId === 'ranged' && this.classSig.phase === 'idle') {
            this._sigStart('telegraph', 0.42, world, p);
            this.atkCd = sp.stats.cooldown * (this.enraged ? 0.7 : 1);
            return;
          }
          this._fireProjectileAttack(world, p, dir);
          this.atkCd = sp.stats.cooldown * (this.enraged ? 0.7 : 1);
        }
        return;
      default:
        return;
    }
  }

  _startWindup(kind, dur, dir, world) {
    this.windup = { kind, t: dur, dur, dir };
    this.facing = dir;
    this.atkCd = this.species.stats.cooldown * (this.enraged ? 0.7 : 1);
    world.particles.emit('spark', this.x + dir * 10, this.y - 4, {
      count: 5, color: this.species.palette.glow, speedScale: 0.5,
    });
  }

  _fireProjectileAttack(world, p, dir) {
    const sp = this.species;
    if (!world.shots) return;
    const dx = p.x - this.x, dy = (p.y - 4) - this.y;
    const dl = Math.hypot(dx, dy) || 1;
    const baseAng = Math.atan2(dy, dx);
    const speed = sp.stats.projectileSpeed || 165;
    const kind = sp.stats.projectileKind || 'orb';
    const spawn = (ang, extra = {}) => world.shots.spawn({
      kind, x: this.x + dir * 10, y: this.y - 2,
      vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
      r: 5, damage: this.dmg, friendly: false,
      color: sp.palette.glow, life: 3, scale: 1, ...extra,
    });
    if (sp.attack === 'spread') {
      const n = sp.params.projectileCount;
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : (i / (n - 1) - 0.5);
        spawn(baseAng + t * 0.84);
      }
    } else if (sp.attack === 'homing') {
      spawn(baseAng, { homing: { target: p, rate: 300 }, life: 3.6, r: 6 });
    } else if (sp.attack === 'trap') {
      const self = this;
      world.shots.spawn({
        kind: 'shard', x: this.x + dir * 8, y: this.y - 8,
        vx: dir * speed * 0.72, vy: -205, gravity: 640,
        r: 6, damage: this.dmg, friendly: false,
        color: sp.palette.glow, life: 0.95, scale: 1.1,
        onExpire: (proj, w) => {
          w.particles.emit('explode', proj.x, proj.y, { count: 16, color: sp.palette.glow });
          w.audio.playSfx('explode', { vol: 0.4, pitch: 1.15, throttle: 80 });
          const pl = w.player;
          if (pl && !pl.dead && Math.hypot(pl.x - proj.x, pl.y - proj.y) < 54) {
            w.hurtPlayer(self.dmg, sign(pl.x - proj.x) || 1);
          }
        },
      });
    } else {
      spawn(baseAng);
    }
    world.audio.playSfx('bolt', { vol: 0.38, pitch: 0.72 + this.seed * 0.2, throttle: 90 });
    world.particles.emit(sp.particle, this.x + dir * 10, this.y - 2, { count: 5 });
  }

  _speciesStrike(kind, dir, world, p) {
    const sp = this.species;
    const dist = p && !p.dead ? Math.hypot(p.x - this.x, p.y - this.y) : Infinity;
    switch (kind) {
      case 'melee': {
        this.state = 'attack';
        if (sp.aerial) { this.vx = dir * 250; this.vy = clamp(((p ? p.y : this.y) - this.y) * 3, -160, 160); }
        else this.vx = dir * 245;
        world.audio.playSfx('dash', { vol: 0.3, pitch: 1.1, throttle: 120 });
        if (p && dist <= sp.stats.range + 26) world.hurtPlayer(this.dmg, dir);
        return;
      }
      case 'aoe': {
        this.state = 'attack';
        world.particles.emit('dust', this.x, this.y + this.h * 0.45, { count: 18, speedScale: 1.2 });
        world.audio.playSfx('gate', { vol: 0.45, pitch: 0.65, throttle: 150 });
        if (world.shots) {
          for (const s of [-1, 1]) {
            world.shots.spawn({
              kind: 'wave', x: this.x + s * 14, y: this.y + this.h * 0.32,
              vx: s * (sp.stats.projectileSpeed || 150), vy: 0,
              r: 8, damage: this.dmg, friendly: false,
              color: sp.palette.glow, life: 1.15, scale: 1.15,
            });
          }
        }
        if (p && dist < 58) world.hurtPlayer(this.dmg, sign(p.x - this.x) || dir);
        return;
      }
      case 'beam': {
        this.state = 'attack';
        this.beamT = 0.24;
        this.beamDir = dir;
        world.audio.playSfx('bolt', { vol: 0.5, pitch: 0.5, throttle: 120 });
        for (let i = 1; i <= 7; i++) {
          world.particles.emit('spark', this.x + dir * i * 34, this.y - 2, {
            count: 3, color: sp.palette.glow, speedScale: 0.6,
          });
        }
        if (p && Math.abs(p.y - this.y) < 27
            && sign(p.x - this.x) === dir && Math.abs(p.x - this.x) <= sp.stats.range) {
          world.hurtPlayer(this.dmg, dir);
        }
        return;
      }
      case 'spikes': {
        this.state = 'attack';
        world.audio.playSfx('explode', { vol: 0.35, pitch: 1.35, throttle: 120 });
        if (world.shots) {
          const n = sp.params.projectileCount;
          const off = sp.params.phase * Math.PI;
          for (let i = 0; i < n; i++) {
            const ang = off + (i / n) * Math.PI * 2;
            world.shots.spawn({
              kind: 'shard', x: this.x, y: this.y - 2,
              vx: Math.cos(ang) * (sp.stats.projectileSpeed || 165),
              vy: Math.sin(ang) * (sp.stats.projectileSpeed || 165),
              r: 4, damage: this.dmg, friendly: false,
              color: sp.palette.glow, life: 1.7, scale: 0.9,
            });
          }
        }
        return;
      }
      case 'summon': {
        this.state = 'attack';
        world.audio.playSfx('boss_roar', { vol: 0.32, pitch: 1.25, throttle: 200 });
        world.particles.emit('shadow', this.x, this.y, { count: 16, color: sp.palette.glow });
        if (!Array.isArray(world.enemies)) {
          if (p) this._fireProjectileAttack(world, p, dir);
          return;
        }
        this._summons = this._summons.filter((m) => m && !m.dead);
        const room = Math.max(0, 4 - this._summons.length);
        const count = Math.min(sp.params.summonCount, room);
        for (let i = 0; i < count; i++) {
          const minionSpecies = pickSpecies({
            region: sp.region, classId: 'normal',
            level: Math.max(1, this.level - 2),
            seed: (this.uid * 7919 + world.enemies.length * 131 + i * 17) >>> 0,
          });
          if (!minionSpecies) continue;
          const m = spawnBestiaryEnemy(minionSpecies.id,
            this.x + (i - (count - 1) / 2) * 34, this.y - 6, {
              level: Math.max(1, this.level - 2), patrol: this.patrol,
              seed: (this.seed + 0.19 * (i + 1)) % 1,
            });
          if (!m) continue;
          m.aggro = 1;
          m.summonedBy = this.uid;
          this._summons.push(m);
          world.enemies.push(m);
          world.particles.emit('shadow', m.x, m.y, { count: 10, color: sp.palette.glow });
        }
        return;
      }
      default:
        return;
    }
  }

}

/** Build the live enemy list for a parsed level. */
export function spawnEnemies(defs, hpScale = 1) {
  return (defs || []).map((d) => new Enemy({ ...d, hpScale }));
}

/** Centre-anchored AABB overlap. */
function overlap(a, b) {
  return Math.abs(a.x - b.x) * 2 < (a.w + b.w) && Math.abs(a.y - b.y) * 2 < (a.h + b.h);
}


/* ==================================================== bestiary spawning == */

/**
 * Spawn a live bestiary enemy by species id ("bst-ash-elite-2") or index.
 * The returned Enemy uses the exact same interface as the authored kinds
 * (update/hurt/reset/hp/box) plus: species, speciesId, speciesName, level,
 * reward {motes, score}, weakness, draw(ctx, t).
 * @param {string|number} speciesIdOrIndex
 * @param {number} x @param {number} y centre position in px
 * @param {object} [opts] { level, hpScale, patrol:{left,right}, seed }
 * @returns {Enemy|null} null for an unknown species
 */
export function spawnBestiaryEnemy(speciesIdOrIndex, x, y, opts = {}) {
  const sp = getSpecies(speciesIdOrIndex);
  if (!sp) return null;
  return new Enemy({
    speciesId: sp.id, x, y,
    level: opts.level, hpScale: opts.hpScale,
    patrol: opts.patrol, seed: opts.seed, splitDepth: opts.splitDepth,
  });
}

/** Alias matching the create/spawn naming used elsewhere. */
export const createBestiaryEnemy = spawnBestiaryEnemy;

/**
 * Spawn a species suited to a region (and optionally class/level).
 * @param {string} regionId e.g. 'ash' — see REGIONS in bestiary-data.js
 * @param {object} [opts] { classId, level, seed, hpScale, patrol }
 */
export function spawnSpeciesForRegion(regionId, x, y, opts = {}) {
  const sp = pickSpecies({
    region: regionId, classId: opts.classId, level: opts.level, seed: opts.seed,
  });
  return sp ? spawnBestiaryEnemy(sp.id, x, y, opts) : null;
}

/* ==================================================== bestiary rendering ==
 * Procedural bodies: 10 body shapes × region palette × class ornaments
 * (horns / crown / halo) × state overlays (shield ring, ward bubble,
 * phase fade, burrow mound, beam telegraph/flash, fuse strobe).
 * Authored kinds delegate to render/art.js drawEnemy.
 */

export function drawBestiaryEnemy(ctx, e, t) {
  if (!e.species) { drawBaseEnemy(ctx, e, t); return; }
  const sp = e.species;
  const P = sp.palette;
  const f = e.facing >= 0 ? 1 : -1;
  const s = sp.stats.scale;
  const buried = e.burrowState === 'buried';

  ctx.save();
  ctx.translate(e.x, e.y);
  if (e.phased || e.hidden) ctx.globalAlpha = e.phased ? 0.34 : 0.45;

  // Beam telegraph / flash is drawn in world orientation (not flipped).
  if (e.windup && e.windup.kind === 'beam') {
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.3 * Math.sin(t * 22);
    ctx.strokeStyle = withAlpha(P.glow, 0.8);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(e.windup.dir * sp.stats.range, -2);
    ctx.stroke();
    ctx.restore();
  }
  if (e.beamT > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(e.beamT / 0.24, 0, 1);
    ctx.strokeStyle = P.glow;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(e.beamDir * sp.stats.range, -2); ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(e.beamDir * sp.stats.range, -2); ctx.stroke();
    ctx.restore();
  }

  // Class-signature telegraphs: Arabic label + closing ring while the
  // tell runs, a dashed lane for ranged, rune circles for mage mines,
  // and a pale broken ring while the foe stands exposed afterwards.
  if (e.classSig && e.classSig.phase === 'telegraph') {
    const k = clamp(1 - e.classSig.t / Math.max(0.01, e.classSig.dur), 0, 1);
    ctx.save();
    ctx.strokeStyle = withAlpha(P.glow, 0.45 + 0.45 * k);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, e.h * 0.42, (e.w * 0.9) * (1.25 - 0.45 * k), 7 * (1.25 - 0.45 * k), 0, 0, Math.PI * 2);
    ctx.stroke();
    if (e.signatureId === 'marked_lane_reposition') {
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = withAlpha('#ff5a6e', 0.75);
      ctx.beginPath();
      ctx.moveTo(0, -2);
      ctx.lineTo(e.classSig.x - e.x, e.classSig.y - 4 - e.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (e.signatureId === 'void_rifts') {
      for (const side of [-1, 1]) {
        ctx.strokeStyle = withAlpha(P.glow, 0.8);
        ctx.beginPath();
        ctx.ellipse(e.classSig.x + side * 86 - e.x, e.classSig.y - 18 - e.y, 7, 15, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.fillStyle = withAlpha('#ffe9a8', 0.95);
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(e.signatureAr || '', 0, -e.h * 0.72 - 8);
    ctx.restore();
  }
  if (e.exposed) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,233,168,0.65)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, e.w * 0.72, e.h * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (Array.isArray(e.signatureHazards)) {
    for (const hz of e.signatureHazards) {
      const k = clamp(1 - hz.t / Math.max(0.01, hz.dur || 1), 0, 1);
      ctx.save();
      ctx.strokeStyle = withAlpha(P.glow, 0.55 + 0.4 * k);
      ctx.fillStyle = withAlpha(P.glow, 0.08 + 0.14 * k);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(hz.x - e.x, hz.y - e.y, hz.r * 0.82, hz.r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(hz.x - e.x, hz.y - e.y, hz.r * 0.82 * k, hz.r * 0.3 * k, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  glow(ctx, 0, 0, 26 * s, e.enraged ? '#ff5a3c' : P.glow, 0.3 + e.aggro * 0.22);

  // Ground shadow under aerial species: anchors them in the world and
  // telegraphs dives (it sharpens as they drop).
  if (sp.aerial && !buried) {
    ctx.save();
    ctx.globalAlpha = 0.26;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(0, e.h * 0.85, e.w * 0.55, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (buried) {
    // Dirt mound with two eyes peeking out.
    ctx.beginPath();
    ctx.ellipse(0, e.h * 0.32, e.w * 0.62, e.h * 0.34, 0, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = P.dark;
    ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.7);
    ctx.lineWidth = 1;
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const mx = -e.w * 0.4 + i * e.w * 0.2;
      ctx.beginPath();
      ctx.moveTo(mx, e.h * 0.32);
      ctx.lineTo(mx + 3, e.h * 0.32 - 4 - ((i * 7) % 3));
      ctx.stroke();
    }
    ctx.fillStyle = P.eye;
    ctx.beginPath(); ctx.ellipse(-4 * s, e.h * 0.16, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(4 * s, e.h * 0.16, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }

  ctx.scale(f * s, s);
  const bob = sp.aerial ? Math.sin(t * 2.6 + e.seed * 6) * 1.8 : Math.sin(t * 5 + e.seed * 7) * 0.7;
  ctx.translate(0, bob);
  if (e.windup) ctx.translate(-1.6, 0); // lean back while telegraphing

  const drawBody = BODY_DRAW[sp.body] || BODY_DRAW.blob;
  drawBody(ctx, e, t, P);
  // Rim light along the upper silhouette, tinted by the region glow.
  ctx.save();
  ctx.strokeStyle = withAlpha(P.glow, 0.4);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(0, -1, e.w * 0.42 / s, e.h * 0.46 / s, 0, Math.PI * 1.12, Math.PI * 1.68);
  ctx.stroke();
  ctx.restore();

  // Class ornaments.
  if (sp.classId === 'elite' || sp.classId === 'miniboss' || sp.classId === 'legendary') {
    ctx.fillStyle = P.accent;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 5, -11);
      ctx.quadraticCurveTo(side * 10, -17, side * 7, -21);
      ctx.quadraticCurveTo(side * 4, -16, side * 2.4, -11.5);
      ctx.closePath();
      ctx.fill();
    }
  }
  if (sp.classId === 'legendary') {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = withAlpha(P.glow, 0.75 + 0.25 * Math.sin(t * 3));
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, -19, 9, 3.2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (sp.classId === 'heavy') {
    fillEllipse(ctx, -9, -6, 5, 3.8, P.accent, -0.35);
    fillEllipse(ctx, 9, -6, 5, 3.8, P.accent, 0.35);
  }
  // Orbiting element shards, count grows with tier.
  const shards = 1 + sp.tier;
  for (let i = 0; i < shards; i++) {
    const ang = t * 1.9 + (i / shards) * Math.PI * 2 + e.seed * 6;
    const sx = Math.cos(ang) * (e.w * 0.62 / s);
    const sy = Math.sin(ang) * (e.h * 0.5 / s) - 2;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(ang + Math.PI / 4);
    ctx.fillStyle = withAlpha(P.glow, 0.85);
    ctx.fillRect(-1.6, -1.6, 3.2, 3.2);
    ctx.restore();
  }

  ctx.restore();

  // State overlays in unscaled space.
  ctx.save();
  ctx.translate(e.x, e.y);
  if (sp.defense === 'shield' && e.shieldHp > 0) {
    ctx.strokeStyle = withAlpha(P.glow, 0.55 + 0.3 * Math.sin(t * 4));
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, e.w * 0.72, e.h * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (e.wardUp) {
    ctx.fillStyle = withAlpha(P.glow, 0.16);
    ctx.strokeStyle = withAlpha(P.glow, 0.85);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, e.w * 0.78, e.h * 0.74, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  if (sp.behavior === 'bulwark') {
    ctx.save();
    ctx.translate(f * (e.w * 0.58), 0);
    ctx.rotate(-0.08 * f);
    fillRR(ctx, -3, -e.h * 0.52, 6, e.h * 1.04, 2.5, P.accent);
    strokeRR(ctx, -3, -e.h * 0.52, 6, e.h * 1.04, 2.5, withAlpha(P.glow, 0.8), 1.2);
    ctx.fillStyle = P.glow;
    ctx.beginPath(); ctx.ellipse(0, 0, 2, 3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  if (e.hurtFlash > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(e.hurtFlash, 0, 1) * 0.8;
    fillRR(ctx, -e.w / 2, -e.h / 2, e.w, e.h, 5, e.fuseT != null ? '#ff4d4d' : '#ffffff');
    ctx.restore();
  }
  ctx.restore();
}

function eyes(ctx, P, x, y, gap, r = 1.5) {
  glow(ctx, x - gap, y, 5, P.eye, 0.8);
  glow(ctx, x + gap, y, 5, P.eye, 0.8);
  ctx.fillStyle = P.eye;
  ctx.beginPath(); ctx.ellipse(x - gap, y, r, r * 1.25, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(x + gap, y, r, r * 1.25, 0, 0, Math.PI * 2); ctx.fill();
}

const BODY_DRAW = {
  quadruped(ctx, e, t, P) {
    const run = clamp(Math.abs(e.vx) / 90, 0, 1);
    const ph = t * (8 + run * 8) + e.seed;
    for (const [lx, off] of [[-8, 0], [-4, Math.PI], [5, Math.PI], [9, 0]]) {
      limb(ctx, lx, 3, lx + Math.sin(ph + off) * (2 + run * 3.4), 10, 2.6, P.dark);
    }
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.quadraticCurveTo(-5, -7.5, 6, -5);
    ctx.quadraticCurveTo(13, -3, 13.5, 2);
    ctx.quadraticCurveTo(6, 6, -6, 5);
    ctx.quadraticCurveTo(-12.5, 3.6, -12, 0);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.8); ctx.lineWidth = 1; ctx.stroke();
    for (let i = 0; i < 4; i++) { // spine spikes
      const sx = -8 + i * 5;
      ctx.beginPath();
      ctx.moveTo(sx - 1.8, -4.6);
      ctx.lineTo(sx, -9.5 - e.aggro * 2.5);
      ctx.lineTo(sx + 2.4, -3.8);
      ctx.closePath();
      ctx.fillStyle = withAlpha(P.accent, 0.85); ctx.fill();
    }
    ctx.beginPath(); // head + snout
    ctx.moveTo(9, -4.5);
    ctx.quadraticCurveTo(16, -4, 17.5, 0);
    ctx.lineTo(20, 2.4); ctx.lineTo(15, 4.6);
    ctx.quadraticCurveTo(10, 5.4, 8.6, 1.5);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.7); ctx.stroke();
    ctx.strokeStyle = withAlpha(P.glow, 0.9); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(13, 3.4); ctx.lineTo(19, 3); ctx.stroke(); // jaw glow
    eyes(ctx, P, 13.5, -1.2, 0, 1.5);
    const tw = Math.sin(t * 5 + e.seed) * 4;
    limb(ctx, -12, 0, -19, -3 + tw, 2.8, P.dark);
    glow(ctx, -19, -3 + tw, 6, P.glow, 0.6);
  },
  serpent(ctx, e, t, P) {
    let px = 13, py = 0;
    for (let i = 0; i < 7; i++) {
      const k = i / 6;
      const nx = 13 - i * 5.2;
      const ny = Math.sin(t * 4.4 - i * 0.75 + e.seed) * (2 + k * 5);
      const r = 4.6 - k * 3.1;
      if (i > 0) limb(ctx, px, py, nx, ny, r * 1.8, i % 2 ? P.dark : P.body);
      px = nx; py = ny;
    }
    ctx.beginPath();
    ctx.moveTo(8, -4.6);
    ctx.quadraticCurveTo(18, -3.4, 17.5, 2);
    ctx.quadraticCurveTo(12, 5.6, 7.5, 3.4);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.8); ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); // crest fin
    ctx.moveTo(11, -4);
    ctx.quadraticCurveTo(7, -13, 2, -4.4);
    ctx.closePath();
    ctx.fillStyle = withAlpha(P.accent, 0.6); ctx.fill();
    ctx.strokeStyle = withAlpha('#ff5a6e', 0.9); ctx.lineWidth = 1; // tongue
    const flick = Math.sin(t * 7 + e.seed) > 0.4 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(17, 1.6); ctx.lineTo(17 + flick, 1.2);
    ctx.moveTo(17 + flick, 1.2); ctx.lineTo(19 + flick, 0.2);
    ctx.moveTo(17 + flick, 1.2); ctx.lineTo(19 + flick, 2.4);
    ctx.stroke();
    eyes(ctx, P, 13.5, -1, 0, 1.4);
  },
  winged(ctx, e, t, P) {
    const flap = Math.sin(t * 11 + e.seed * 4);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.rotate(-0.32 + flap * 0.5);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(13, -9, 19, 1);
      ctx.quadraticCurveTo(12, 6, 0, 3);
      ctx.closePath();
      ctx.fillStyle = withAlpha(P.accent, 0.55); ctx.fill();
      ctx.strokeStyle = withAlpha(P.glow, 0.5); ctx.lineWidth = 0.8; ctx.stroke();
      ctx.beginPath(); // feather lines
      ctx.moveTo(2, 0.6); ctx.quadraticCurveTo(10, -3, 16.5, 0.6);
      ctx.moveTo(2, 1.8); ctx.quadraticCurveTo(9, 0.4, 14, 2.6);
      ctx.stroke();
      ctx.restore();
    }
    fillEllipse(ctx, 0, 0, 4.2, 7, P.body);
    ctx.fillStyle = withAlpha(P.glow, 0.65);
    ctx.beginPath(); ctx.ellipse(0, -1, 2.4, 3.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); // beak
    ctx.moveTo(3, -5.4); ctx.lineTo(8.5, -3.8); ctx.lineTo(3, -2.4);
    ctx.closePath();
    ctx.fillStyle = P.accent; ctx.fill();
    for (let i = -1; i <= 1; i++) { // tail feathers
      limb(ctx, 0, 6, i * 4, 12 + Math.abs(i) * -1.5, 2, P.dark);
    }
    eyes(ctx, P, 1.2, -4.6, 1.7, 1.1);
    limb(ctx, -1, -7, -4 + flap, -11.5, 0.9, withAlpha(P.accent, 0.8));
    limb(ctx, 1, -7, 4 + flap, -11.5, 0.9, withAlpha(P.accent, 0.8));
  },
  humanoid(ctx, e, t, P) {
    const sway = Math.sin(t * 2.6 + e.seed) * 1.6;
    ctx.beginPath(); // robe
    ctx.moveTo(-7.5, -7);
    ctx.quadraticCurveTo(-10.5, 6, -6.5, 14 + sway * 0.4);
    ctx.quadraticCurveTo(-3, 11, 0, 15);
    ctx.quadraticCurveTo(3, 11, 6.5, 14 - sway * 0.4);
    ctx.quadraticCurveTo(10.5, 6, 7.5, -7);
    ctx.quadraticCurveTo(0, -11, -7.5, -7);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.55); ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = withAlpha(P.accent, 0.8); // belt + trim
    ctx.beginPath(); ctx.moveTo(-6.4, 3); ctx.quadraticCurveTo(0, 5, 6.4, 3); ctx.stroke();
    glow(ctx, 0, 4, 7, P.glow, 0.8);
    ctx.fillStyle = P.glow;
    ctx.beginPath(); ctx.ellipse(0, 4, 1.8, 2.4, 0, 0, Math.PI * 2); ctx.fill();
    // arms, raised while telegraphing
    const raise = e.windup ? -7 : Math.sin(t * 2.2 + e.seed) * 2;
    limb(ctx, -7, -4, -11.5, 3 + raise, 3, P.dark);
    limb(ctx, 7, -4, 11.5, 3 + raise, 3, P.dark);
    glow(ctx, -11.5, 3 + raise, 6, P.glow, e.windup ? 0.95 : 0.45);
    glow(ctx, 11.5, 3 + raise, 6, P.glow, e.windup ? 0.95 : 0.45);
    ctx.beginPath(); // hood void
    ctx.ellipse(0.6, -6.4, 4.6, 5.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#07050d'; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.9); ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.ellipse(0.6, -6.4, 4.6, 5.4, 0, Math.PI * 0.9, Math.PI * 2.05); ctx.stroke();
    eyes(ctx, P, 0.6, -6.6, 1.9, 1.05);
  },
  blob(ctx, e, t, P) {
    const squash = 1 + Math.sin(t * 6 + e.seed * 3) * 0.07;
    ctx.save();
    ctx.scale(squash, 1 / squash);
    ctx.beginPath();
    ctx.moveTo(-9, 8);
    ctx.quadraticCurveTo(-10.5, -4, -4, -8.5);
    ctx.quadraticCurveTo(0, -11, 4.5, -8.5);
    ctx.quadraticCurveTo(10.5, -4, 9, 8);
    ctx.quadraticCurveTo(4, 10.5, 0, 9);
    ctx.quadraticCurveTo(-4, 10.5, -9, 8);
    ctx.closePath();
    ctx.fillStyle = withAlpha(P.body, 0.92); ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.8); ctx.lineWidth = 1.1; ctx.stroke();
    ctx.restore();
    glow(ctx, 0, 1.5, 11, P.glow, 0.75); // core
    ctx.fillStyle = withAlpha(P.glow, 0.9);
    ctx.beginPath(); ctx.ellipse(0, 1.5, 3.4, 2.8, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) { // drips
      const dx = -6 + i * 6;
      const dl = 2.5 + Math.sin(t * 3 + i * 2.1 + e.seed) * 1.6;
      limb(ctx, dx, 8.5, dx, 8.5 + dl, 2.2, withAlpha(P.body, 0.9));
    }
    eyes(ctx, P, 0, -3.6, 3, 1.7);
    ctx.strokeStyle = withAlpha(P.dark, 0.9); ctx.lineWidth = 1.2; // mouth
    ctx.beginPath(); ctx.arc(0, 4.6, 3.4, 0.25, Math.PI - 0.25); ctx.stroke();
  },
  arachnid(ctx, e, t, P) {
    const ph = t * 9 + e.seed;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const lx = side * (2 + i * 2.6);
        const lift = Math.sin(ph + i * 1.7 + (side > 0 ? Math.PI : 0)) * 2;
        limb(ctx, lx * 0.5, 1, lx + side * 5, -3 - i * 0.8, 1.9, P.dark);
        limb(ctx, lx + side * 5, -3 - i * 0.8, lx + side * 8.5, 8 + lift, 1.6, P.dark);
      }
    }
    fillEllipse(ctx, -5.5, 0, 8, 6.4, P.body); // abdomen
    ctx.strokeStyle = withAlpha(P.accent, 0.75); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(-5.5, 0, 8, 6.4, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); // abdomen marking
    ctx.moveTo(-11, -2.5); ctx.lineTo(-5.5, 1.5); ctx.lineTo(-1, -2.5);
    ctx.strokeStyle = withAlpha(P.glow, 0.8); ctx.stroke();
    fillEllipse(ctx, 5.5, 0.5, 5.4, 4.8, P.dark); // head
    for (const side of [-1, 1]) { // fangs
      ctx.beginPath();
      ctx.moveTo(9.5, 2.6 + side * 0.8);
      ctx.quadraticCurveTo(13.5, 4 + side * 1.6, 12.6, 7.4);
      ctx.quadraticCurveTo(10.4, 5.4, 8.8, 4.2);
      ctx.closePath();
      ctx.fillStyle = P.accent; ctx.fill();
    }
    eyes(ctx, P, 7.6, -1.4, 1.8, 1.05);
    ctx.fillStyle = P.eye;
    ctx.beginPath(); ctx.ellipse(6, -3.6, 0.8, 0.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(9.2, -3.6, 0.8, 0.8, 0, 0, Math.PI * 2); ctx.fill();
  },
  floater(ctx, e, t, P) {
    const pulse = 1 + Math.sin(t * 3.4 + e.seed * 5) * 0.06;
    ctx.save();
    ctx.scale(pulse, pulse);
    ctx.beginPath();
    ctx.ellipse(0, 0, 9.5, 11, 0, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(P.body, 0.88); ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.85); ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
    ctx.save(); // tilted ring
    ctx.rotate(-0.42 + Math.sin(t * 1.7 + e.seed) * 0.12);
    ctx.strokeStyle = withAlpha(P.glow, 0.8); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(0, 1, 14.5, 4.4, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    glow(ctx, 0, -1, 13, P.glow, 0.85); // great eye
    ctx.fillStyle = '#0a0714';
    ctx.beginPath(); ctx.ellipse(0, -1, 4.6, 5.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = P.eye;
    ctx.beginPath();
    ctx.ellipse(clamp(e.vx * 0.012, -1.6, 1.6), -1, 2, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 3; i++) { // tendrils
      const tx = -5 + i * 5;
      const sway = Math.sin(t * 3 + i * 2 + e.seed) * 2.4;
      limb(ctx, tx, 9.5, tx + sway, 15, 1.8, withAlpha(P.accent, 0.75));
    }
  },
  construct(ctx, e, t, P) {
    const walk = clamp(Math.abs(e.vx) / 50, 0, 1);
    const ph = t * 6 + e.seed;
    limb(ctx, -4, 9, -5 + Math.sin(ph) * 3 * walk, 17, 4.6, P.dark);
    limb(ctx, 4, 9, 5 + Math.sin(ph + Math.PI) * 3 * walk, 17, 4.6, P.dark);
    ctx.beginPath(); // torso slab
    ctx.moveTo(-8.5, 9);
    ctx.lineTo(-10, -6);
    ctx.quadraticCurveTo(0, -10, 10, -6);
    ctx.lineTo(8.5, 9);
    ctx.quadraticCurveTo(0, 12, -8.5, 9);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.85); ctx.lineWidth = 1.1; ctx.stroke();
    ctx.strokeStyle = withAlpha(P.dark, 0.8); // plate seams
    ctx.beginPath(); ctx.moveTo(-9.4, -1); ctx.lineTo(9.4, -1); ctx.stroke();
    const pulse = 0.65 + 0.35 * Math.sin(t * 4 + e.seed);
    glow(ctx, 0, 3.5, 12 * pulse, P.glow, 0.85); // core
    ctx.fillStyle = P.glow;
    ctx.beginPath(); ctx.ellipse(0, 3.5, 2.8, 3.6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = withAlpha(P.glow, 0.75); ctx.lineWidth = 1.1; // cracks
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(-2, -1); ctx.lineTo(1.6, 2); ctx.lineTo(0, 8.5);
    ctx.stroke();
    limb(ctx, -9.5, -4, -13.5, 6 + Math.sin(ph) * 2 * walk, 4.2, P.dark); // arms
    limb(ctx, 9.5, -4, 13.5, 6 - Math.sin(ph) * 2 * walk, 4.2, P.dark);
    fillRR(ctx, -6, -17, 12, 9, 2.5, P.dark); // head block
    strokeRR(ctx, -6, -17, 12, 9, 2.5, withAlpha(P.accent, 0.9), 1);
    ctx.fillStyle = P.eye; // visor slit
    ctx.fillRect(-4, -13.6, 8, 1.9);
    glow(ctx, 0, -12.6, 8, P.eye, 0.7);
  },
  plant(ctx, e, t, P) {
    const sway = Math.sin(t * 2 + e.seed * 4) * 2;
    for (let i = -2; i <= 2; i++) { // roots
      limb(ctx, 0, 10, i * 5.5, 15.5, 2.2, P.dark);
    }
    limb(ctx, 0, 11, sway * 0.4, -4, 4.4, P.body); // stem
    for (const side of [-1, 1]) { // leaves
      ctx.save();
      ctx.translate(0, 4);
      ctx.scale(side, 1);
      ctx.rotate(0.5 + Math.sin(t * 2.4 + e.seed) * 0.12);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(9, -5, 15, 1.5);
      ctx.quadraticCurveTo(8, 4.5, 0, 2.4);
      ctx.closePath();
      ctx.fillStyle = withAlpha(P.accent, 0.75); ctx.fill();
      ctx.restore();
    }
    ctx.save(); // bulb head with teeth
    ctx.translate(sway, -8);
    ctx.rotate(clamp(e.vx * 0.002, -0.2, 0.2));
    ctx.beginPath();
    ctx.ellipse(0, 0, 8.6, 7.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.9); ctx.lineWidth = 1.1; ctx.stroke();
    const open = e.aggro > 0.5 ? 2.6 + Math.sin(t * 6) * 0.9 : 0.8;
    ctx.beginPath(); // maw
    ctx.ellipse(3.4, 1.6, 5.2, open, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#14060c'; ctx.fill();
    ctx.fillStyle = '#f4ead2';
    for (let i = 0; i < 4; i++) {
      const tx = 0.4 + i * 2.1;
      ctx.beginPath();
      ctx.moveTo(tx, 1.6 - open + 0.4); ctx.lineTo(tx + 0.9, 1.6 - open + 2.2); ctx.lineTo(tx + 1.8, 1.6 - open + 0.4);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tx, 1.6 + open - 0.4); ctx.lineTo(tx + 0.9, 1.6 + open - 2.2); ctx.lineTo(tx + 1.8, 1.6 + open - 0.4);
      ctx.closePath(); ctx.fill();
    }
    eyes(ctx, P, -2.6, -3.4, 2.2, 1.15);
    for (let i = 0; i < 5; i++) { // petals
      const ang = -Math.PI * 0.85 + i * (Math.PI * 0.42);
      ctx.save();
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.ellipse(0, -10.5, 2.6, 4.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(P.glow, 0.65); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  },
  crustacean(ctx, e, t, P) {
    const ph = t * 8 + e.seed;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const lx = side * (3 + i * 4);
        limb(ctx, lx, 4, lx + side * 4, 10 + Math.sin(ph + i * 2 + side) * 1.6, 2, P.dark);
      }
    }
    ctx.beginPath(); // shell dome
    ctx.ellipse(0, 1, 13, 8.6, 0, Math.PI, 0);
    ctx.quadraticCurveTo(10, 7.5, 0, 7.5);
    ctx.quadraticCurveTo(-10, 7.5, -13, 1);
    ctx.closePath();
    ctx.fillStyle = P.body; ctx.fill();
    ctx.strokeStyle = withAlpha(P.accent, 0.9); ctx.lineWidth = 1.1; ctx.stroke();
    ctx.strokeStyle = withAlpha(P.dark, 0.85); // shell segments
    for (const sx of [-7, -2.5, 2.5, 7]) {
      ctx.beginPath();
      ctx.moveTo(sx, -6.8 + Math.abs(sx) * 0.32);
      ctx.quadraticCurveTo(sx * 1.15, 0, sx, 6.8);
      ctx.stroke();
    }
    for (let i = 0; i < 4; i++) { // back spikes
      const sx = -8 + i * 5.4;
      ctx.beginPath();
      ctx.moveTo(sx - 1.7, -5.6);
      ctx.lineTo(sx, -11);
      ctx.lineTo(sx + 2.2, -5.2);
      ctx.closePath();
      ctx.fillStyle = withAlpha(P.accent, 0.9); ctx.fill();
    }
    const snap = e.windup ? 0.5 : 0.16 + Math.sin(t * 3 + e.seed) * 0.08;
    for (const side of [-1, 1]) { // claws
      ctx.save();
      ctx.translate(11, 2 + side * 3.4);
      ctx.rotate(side * snap);
      ctx.beginPath();
      ctx.ellipse(4.4, 0, 5.6, 3.6, 0, 0, Math.PI * 2);
      ctx.fillStyle = P.accent; ctx.fill();
      ctx.beginPath();
      ctx.moveTo(6, -1.6); ctx.lineTo(12.5, -3.4); ctx.lineTo(7.6, 0.6);
      ctx.closePath();
      ctx.fillStyle = P.accent; ctx.fill();
      ctx.restore();
    }
    for (const side of [-1, 1]) { // eye stalks
      limb(ctx, 7, -4.6, 9.5, -9.5 + side * 1.4, 1.5, P.dark);
      glow(ctx, 9.5, -9.5 + side * 1.4, 5, P.eye, 0.8);
      ctx.fillStyle = P.eye;
      ctx.beginPath(); ctx.ellipse(9.5, -9.5 + side * 1.4, 1.5, 1.5, 0, 0, Math.PI * 2); ctx.fill();
    }
  },
};

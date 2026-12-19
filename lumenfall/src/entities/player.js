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
import {
  ABILITY_MAP, normalizeUnlocked, applyAbilities, createAbilityRuntime,
  modifyOutgoingDamage, modifyIncomingDamage, onAbilityHit, onAbilityKill,
  onAbilityHurt, boltModifiers, abilityReady, startCooldown,
} from '../core/abilities.js';

/* --------------------------------------------------------------- tuning */
export const PLAYER = {
  W: 11, H: 24,
  MAX_HP: 5,

  GRAVITY: 1450,
  MAX_FALL: 540,
  SWIM_GRAVITY: 380,
  SWIM_MAX_FALL: 130,
  SWIM_UP: 122,          // سرعة الصعود القصوى في الماء
  SWIM_DOWN: 138,        // سرعة الغوص القصوى
  SWIM_SINK: 14,         // غرق لطيف بلا إدخال (لا سقوط للقاع)
  SWIM_ACCEL: 640,       // استجابة عمودية في الماء
  SWIM_EXIT_VY: -368,    // قفزة خروج من الماء لحافة أعلى من السطح

  RUN_SPEED: 132,
  ACCEL: 1500,
  AIR_ACCEL: 900,
  FRICTION: 2000,
  AIR_FRICTION: 520,

  JUMP_VEL: -424,
  DJUMP_VEL: -372,
  JUMP_CUT: 0.42,          // vy multiplier when the jump key is released early
  APEX_GRAVITY: 0.55,      // gravity scale near the jump apex (hang time)
  APEX_WINDOW: 46,         // |vy| below this counts as the apex
  WALL_SLIDE_MAX: 92,      // max fall speed while sliding down a wall
  WALL_JUMP_VX: 168,       // horizontal push away from the wall
  WALL_JUMP_VY: -392,
  WALL_COYOTE: 0.12,       // grace to wall-jump just after leaving the wall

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
  BOLT_DMG_UMBRA: 2,       // umbra bolts bite harder (documented design)
  BOLT_EMBER_UMBRA: 0.04,  // cheaper in umbra so the state is usable at all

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
    this.wallDir = 0;        // -1 wall on left · 0 none · 1 wall on right
    this.wallCoyote = 0;
    this.wallJumpLock = 0;   // brief steering lock after a wall jump
    this._deniedCd = 0;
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

    const unlocked = normalizeUnlocked(opts.abilityLevels || opts.abilities || ['bolt']);
    if (!unlocked.has('bolt')) unlocked.set('bolt', 1);
    this.abilities = new Set(unlocked.keys());
    this.abilityLevels = Object.fromEntries(unlocked);
    this.abilityRuntime = createAbilityRuntime();
    this.pendingEffects = []; // أحداث للمنسق في play.js (انظر عقد abilities.js)
    this.shield = 0;
    this.tonicShield = 0;   // دروع مؤقتة من منشّط الحارس (عنصر استهلاكي)
    this.swiftT = 0;        // ثوانٍ متبقية من إكسير السرعة
    this.swiftMul = 1;
    this.timeScale = 1;
    this.eclipseActive = false;
    this._prevSubm = 0;
    this.env = { submerged: 0, inDark: false, lit: false, wind: 0, updraft: 0 };
    this._dashHits = new Set();
    this.pendingAttack = null;   // { x, y, vx, vy, umbra } consumed by PlayScene

    this.stats = { jumps: 0, bolts: 0, dashes: 0, damageTaken: 0 };
    applyAbilities(this, this.abilityLevels, 0);
    this.abilityRuntime.shield = this.abilityStats.shieldPoints;
    this.shield = this.abilityRuntime.shield;
  }

  /* ------------------------------------------------------------ helpers */
  get box() { return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h }; }
  get centerY() { return this.y; }
  has(id) { return this.abilities.has(id); }
  unlock(id, level = 1) {
    if (!ABILITY_MAP[id]) return false;
    this.abilities.add(id);
    this.abilityLevels[id] = Math.max(this.abilityLevels[id] || 0,
      Math.min(ABILITY_MAP[id].maxLevel, Math.max(1, Math.floor(level) || 1)));
    applyAbilities(this, this.abilityLevels, 0);
    if (this.abilityStats.shieldPoints > this.abilityRuntime.shield) {
      this.abilityRuntime.shield = this.abilityStats.shieldPoints;
      this.shield = this.abilityRuntime.shield;
    }
    return true;
  }
  _effect(event) { this.pendingEffects.push(event); return event; }
  /** يستدعيها المنسق عند إصابة عدو (طلقات/مقذوفات) لتفعيل الكومبو وسرقة الحياة. */
  onEnemyHit(event = {}) {
    for (const e of onAbilityHit(this, event)) this._effect(e);
  }
  /** يستدعيها المنسق عند قتل عدو؛ تعيد أحداث المكافأة/الحالة. */
  onEnemyKilled(event = {}) {
    const events = onAbilityKill(this, event);
    for (const e of events) this._effect(e);
    return events;
  }
  _emberCost(base) { return base * (this.abilityStats?.emberCostMul ?? 1); }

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
    this.wallDir = 0;
    this.wallCoyote = 0;
    this.wallJumpLock = 0;
    this.abilityRuntime.combo = 0;
    this.abilityRuntime.parryTimer = 0;
    this.abilityRuntime.groundPoundArmed = false;
    this.abilityRuntime.shield = this.abilityStats?.shieldPoints || 0;
    this.shield = this.abilityRuntime.shield;
    this.swiftT = 0;
  }

  /* -------------------------------------------------------------- damage */
  hurt(dmg, dir = 0, world = null) {
    if (this.dead || this.invuln || this.iframes > 0) return false;
    const rt = this.abilityRuntime;
    // صدّ النور: نافذة قصيرة تلغي الضربة وتمنح جمرة وهجومًا مضادًا.
    if (this.has('parry') && rt.parryTimer > 0) {
      rt.parryTimer = 0;
      if (this.has('counter_strike')) {
        rt.counterTimer = ABILITY_MAP.counter_strike.effect.window;
      }
      this.addEmber(ABILITY_MAP.parry.effect.emberGain);
      this.iframes = Math.max(this.iframes, 0.35);
      this._effect({ type: 'parry', x: this.x, y: this.y, dir });
      if (world?.particles) world.particles.emit('spark', this.x + this.facing * 10, this.y, { count: 16 });
      if (world?.audio) world.audio.playSfx('parry', { vol: 0.8 });
      if (world?.onEvent) world.onEvent('parry', { dir });
      return false;
    }
    // Story difficulty softens heavy hits; Hard keeps full damage.
    const _diff = Number((world && world.settings && world.settings.difficulty) ?? 1);
    if (_diff <= 0 && dmg > 1) dmg = 1;
    dmg = modifyIncomingDamage(this, dmg);
    // درع الجمرة يمتص نقطة ضرر واحدة لكل شحنة.
    if (rt.shield > 0 && dmg > 0) {
      rt.shield -= 1;
      this.shield = rt.shield;
      rt.shieldTimer = 0;
      dmg -= 1;
      this._effect({ type: 'shieldBreak', x: this.x, y: this.y, remaining: rt.shield });
      if (dmg <= 0) {
        this.iframes = Math.max(this.iframes, 0.5);
        if (world?.particles) world.particles.emit('spark', this.x, this.y, { count: 12 });
        if (world?.audio) world.audio.playSfx('shield', { vol: 0.7 });
        return false;
      }
    }
    // دروع منشّط الحارس (عنصر استهلاكي) تمتص ما تبقى، نقطة لكل درع.
    while (this.tonicShield > 0 && dmg > 0) {
      this.tonicShield -= 1;
      dmg -= 1;
      this._effect({ type: 'shieldBreak', x: this.x, y: this.y, remaining: this.tonicShield });
      if (world?.particles) world.particles.emit('spark', this.x, this.y, { count: 12 });
      if (world?.audio) world.audio.playSfx('shield', { vol: 0.7 });
    }
    if (dmg <= 0) {
      this.iframes = Math.max(this.iframes, 0.5);
      return false;
    }
    this.hp -= dmg;
    this.stats.damageTaken += dmg;
    this.hurtFlash = 1;
    const settings = world && world.settings || {};
    const assist = !!settings.assistMode;
    const difficulty = Number(settings.difficulty ?? 1);
    const difficultyFactor = difficulty <= 0 ? 1.35 : difficulty >= 2 ? 0.82 : 1;
    const dodgeWindow = clamp(Number(settings.dodgeWindow ?? 1), 0.5, 1.5);
    this.iframes = (assist ? PLAYER.IFRAME_ASSIST : PLAYER.IFRAME) * difficultyFactor * dodgeWindow *
      (this.abilityStats?.iframeMul ?? 1);
    for (const e of onAbilityHurt(this, { dir, damage: dmg })) this._effect(e);
    if (world) {
      world.particles.emit('hurt', this.x, this.y - 4, { count: 14 });
      world.cam.addTrauma(0.35);
      world.audio.playSfx('hurt', { vol: 0.9 });
      world.onEvent && world.onEvent('damage', { dmg });
    }
    if (this.hp <= 0) {
      // نَفَس ثانٍ / بعث العنقاء: نجاة واحدة ثم تبريد طويل.
      const reviveId = this.has('phoenix_rebirth') ? 'phoenix_rebirth'
        : this.has('second_wind') ? 'second_wind' : null;
      if (reviveId && rt.reviveCooldown <= 0) {
        const e = ABILITY_MAP[reviveId].effect;
        rt.reviveCooldown = e.cooldown;
        this.hp = reviveId === 'phoenix_rebirth'
          ? Math.max(1, Math.ceil(this.maxHp * e.healRatio)) : e.heal;
        this.iframes = 2;
        this.ember01 = Math.max(this.ember01, 0.6);
        this.vy = -260;
        this._effect({ type: 'revive', ability: reviveId, x: this.x, y: this.y });
        if (reviveId === 'phoenix_rebirth') {
          this._effect({ type: 'areaDamage', ability: reviveId, x: this.x, y: this.y,
            radius: e.radius, damage: e.damage, element: 'fire', status: 'burn', source: reviveId });
          if (world) this._areaDamage(world, { damage: e.damage, radius: e.radius,
            element: 'fire', status: 'burn', source: reviveId, silent: true });
        }
        if (world?.particles) world.particles.emit('nova', this.x, this.y, { count: 36 });
        if (world?.audio) world.audio.playSfx('heal', { vol: 0.9 });
        if (world?.onEvent) world.onEvent('revive', { ability: reviveId });
        return false;
      }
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
    // `dir` is the direction AWAY from the source (see enemies/bosses/
    // projectiles/hazards), so knockback must follow it, not oppose it.
    const kb = this.abilityStats?.knockbackMul ?? 1;
    this.vx = dir * 150 * kb;
    this.vy = -150 * Math.max(0.6, kb);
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
    this.wallCoyote = Math.max(0, this.wallCoyote - dt);
    this.wallJumpLock = Math.max(0, this.wallJumpLock - dt);
    this._deniedCd = Math.max(0, this._deniedCd - dt);
    this.boltCd = Math.max(0, this.boltCd - dt);
    applyAbilities(this, this.abilityLevels, dt);
    const ab = this.abilityStats;
    const rt = this.abilityRuntime;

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
    const wasSwimming = this._prevSubm > 0.35;
    if (swimming && !wasSwimming && this.vy > 60) {
      // دخول الماء يمتص سرعة السقوط: لا غوص صاروخي للقاع.
      this.vy *= 0.32; this.vx *= 0.72;
      world.particles.emit('splash', this.x, this.y - 6, { count: 14 });
      world.audio.playSfx('splash', { vol: 0.55, throttle: 120 });
    }
    if (!swimming && wasSwimming && this.vy < -40 && input.isDown('JUMP')) {
      // قفزة خروج: دفعة ثابتة تصل لحافة بلاطتين فوق السطح.
      this.vy = Math.min(this.vy, PLAYER.SWIM_EXIT_VY);
      world.particles.emit('splash', this.x, this.y + 8, { count: 10 });
    }
    this._prevSubm = subm;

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
    const accel = swimming ? 1050 : (this.onGround ? PLAYER.ACCEL : PLAYER.AIR_ACCEL * ab.airControlMul);
    const fric = swimming ? 880 : (this.onGround ? PLAYER.FRICTION : PLAYER.AIR_FRICTION);
    if (this.swiftT > 0) this.swiftT = Math.max(0, this.swiftT - dt);
    const speedMul = ab.runSpeedMul * (this.eclipseActive ? ABILITY_MAP.eclipse_form.effect.speedMul : 1) *
      (swimming ? ab.swimSpeedMul : 1) * (this.swiftT > 0 ? (this.swiftMul || 1) : 1);
    const target = ax * PLAYER.RUN_SPEED * speedMul;

    if (this.wallJumpLock > 0 && !this.onGround) {
      // Keep the wall-jump arc readable; steering returns almost immediately.
      this.vx = approach(this.vx, target, accel * 0.25 * dt);
    } else if (Math.abs(ax) > 0.12) {
      this.vx = approach(this.vx, target, accel * dt);
      this.facing = ax > 0 ? 1 : -1;
    } else {
      this.vx = approach(this.vx, 0, fric * dt);
    }

    /* ------------------------------------------------------- wall contact */
    // Probe just outside the body box; a wall only counts while airborne and
    // pressing toward it, which is what makes the slide feel intentional.
    this.wallDir = 0;
    if (!this.onGround && !swimming && this.state !== 'dash') {
      const probeY = [this.y - this.h / 2 + 4, this.y, this.y + this.h / 2 - 4];
      const hitWall = (px) => probeY.some((py) => map.solidAtPx(px, py));
      if (ax > 0.12 && hitWall(this.x + this.w / 2 + 2)) this.wallDir = 1;
      else if (ax < -0.12 && hitWall(this.x - this.w / 2 - 2)) this.wallDir = -1;
      if (this.wallDir !== 0) {
        this.wallCoyote = PLAYER.WALL_COYOTE;
        this._wallCoyoteDir = this.wallDir;
      }
    }
    const climbing = this.has('wall_climb') && this.wallDir !== 0 &&
      input.isDown('UP') && this.ember01 > 0.02;
    const wallSliding = this.wallDir !== 0 && this.vy > 0 && !climbing;

    /* ---------------------------------------------------------- abilities */
    const canAct = this.state !== 'dash' && this.state !== 'nova' && this.state !== 'hurt';

    if (canAct) {
      // --- jump (grounded / coyote)
      const jumpQueued = input.justPressed('JUMP') || input.peekBuffer('JUMP', PLAYER.JUMP_BUFFER * 1000);
      if (jumpQueued && !swimming && (this.onGround || this.coyote > 0)) {
        this.vy = PLAYER.JUMP_VEL;
        this.onGround = false;
        this.coyote = 0;
        this.jumpsLeft = ab.extraJumps;
        input.clearBuffer('JUMP');
        this.setState('jump');
        this.stats.jumps++;
        world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 6, speedScale: 0.8 });
        world.audio.playSfx('jump', { vol: 0.7, throttle: 60 });
      } else if (jumpQueued && !swimming && !this.onGround && (this.wallDir !== 0 || this.wallCoyote > 0)) {
        const wd = this.wallDir || this._wallCoyoteDir || -this.facing;
        this.vy = PLAYER.WALL_JUMP_VY;
        this.vx = -wd * PLAYER.WALL_JUMP_VX;
        this.facing = -wd;
        this.wallJumpLock = 0.14;
        this.wallCoyote = 0;
        this.wallDir = 0;
        input.clearBuffer('JUMP');
        this.setState('jump');
        this.stats.jumps++;
        world.particles.emit('dust', this.x + wd * this.w / 2, this.y + 4, { count: 7, speedScale: 0.8 });
        world.audio.playSfx('jump', { vol: 0.65, pitch: 1.12, throttle: 60 });
      } else if (jumpQueued && !swimming && !this.onGround && this.jumpsLeft > 0 && ab.extraJumps > 0) {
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
      if (!swimming && !input.isDown('JUMP') && this.vy < 0 && (this.state === 'jump' || this.state === 'djump')) {
        this.vy += PLAYER.GRAVITY * (1 - PLAYER.JUMP_CUT) * dt * 3.2;
      }

      // --- قدرات مركبة (لا تغيّر شيئًا إن لم تُفتح القدرة)
      const upHeld = input.isDown('UP');
      const downHeld = input.isDown('DOWN');
      const interactHeld = input.isDown('INTERACT');
      const specialPressedEarly = input.justPressed('SPECIAL') || input.peekBuffer('SPECIAL', 120);
      let comboConsumedSpecial = false;
      let comboConsumedAttack = false;
      if (input.justPressed('INTERACT') && this.has('parry') && abilityReady(this, 'parry') &&
          !specialPressedEarly) {
        rt.parryTimer = ABILITY_MAP.parry.effect.window;
        startCooldown(this, 'parry');
        this._effect({ type: 'parryStart', x: this.x, y: this.y });
      }
      if (specialPressedEarly && interactHeld &&
          ['solar_cataclysm', 'eclipse_form', 'meteor_rain'].some((id) => this.has(id))) {
        comboConsumedSpecial = this._tryUltimate(world);
        if (comboConsumedSpecial) input.clearBuffer('SPECIAL');
      } else if (specialPressedEarly && downHeld && this.has('time_slow')) {
        comboConsumedSpecial = this._tryTimeSlow(world);
        if (comboConsumedSpecial) input.clearBuffer('SPECIAL');
      } else if (specialPressedEarly && upHeld &&
          ['fire_burst', 'ice_nova', 'chain_lightning'].some((id) => this.has(id))) {
        comboConsumedSpecial = this._tryElemental(world);
        if (comboConsumedSpecial) input.clearBuffer('SPECIAL');
      }
      const attackPressedEarly = input.justPressed('ATTACK') || input.peekBuffer('ATTACK', 150);
      if (attackPressedEarly && downHeld && !this.onGround && this.has('ground_pound')) {
        comboConsumedAttack = this._tryGroundPound(world);
        if (comboConsumedAttack) input.clearBuffer('ATTACK');
      } else if (attackPressedEarly && downHeld && this.onGround && this.has('whirlwind')) {
        comboConsumedAttack = this._tryWhirlwind(world);
        if (comboConsumedAttack) input.clearBuffer('ATTACK');
      } else if (attackPressedEarly && upHeld && !this.onGround && this.has('aerial_strike')) {
        comboConsumedAttack = this._tryAerialStrike(world);
        if (comboConsumedAttack) input.clearBuffer('ATTACK');
      }

      // --- dash (الأعلى+اندفاع خطاف، الأسفل+اندفاع ضربة وميض)
      const dashPressedRaw = input.justPressed('DASH') || input.peekBuffer('DASH', 120);
      let dashPressed = dashPressedRaw;
      if (dashPressedRaw && upHeld && this.has('grapple_hook')) {
        if (this._tryGrapple(world)) { input.clearBuffer('DASH'); dashPressed = false; }
      } else if (dashPressedRaw && downHeld && this.has('blink_strike')) {
        if (this._tryBlink(world)) { input.clearBuffer('DASH'); dashPressed = false; }
      }
      if (dashPressed && this.dashCd <= 0 && this.has('dash')) {
        input.clearBuffer('DASH');
        this.dashCd = PLAYER.DASH_CD * ab.dashCooldownMul;
        this.dashTime = PLAYER.DASH_TIME;
        this.dashDir = Math.abs(ax) > 0.2 ? sign(ax) : this.facing;
        this.facing = this.dashDir;
        this.vx = this.dashDir * PLAYER.DASH_SPEED;
        this.vy = 0;
        this._dashHits.clear();
        this.setState('dash');
        this.stats.dashes++;
        this.addEmber(-this._emberCost(PLAYER.DASH_EMBER *
          (swimming && this.has('swim_dash') ? ABILITY_MAP.swim_dash.effect.dashCostMul : 1)));
        if (this.has('shadow_step')) this._shadowStep(map);
        if (this.has('clone_strike')) {
          const e = ABILITY_MAP.clone_strike.effect;
          this._effect({ type: 'spawnClone', x: this.x, y: this.y, facing: this.facing,
            delay: e.delay, damage: e.damage, radius: e.radius });
        }
        if (this.has('storm_dash')) {
          this._effect({ type: 'status', element: 'lightning', status: 'shock',
            duration: 1.2, x: this.x, y: this.y, source: 'storm_dash' });
        }
        world.audio.playSfx('dash', { vol: 0.8 });
        world.cam.addTrauma(0.16);
        world.particles.emit('spark', this.x, this.y, { count: 14, dir: this.dashDir > 0 ? Math.PI : 0, spread: 1.1 });
      }

      // --- ember bolt
      const attackPressed = !comboConsumedAttack &&
        (input.justPressed('ATTACK') || input.consume('ATTACK', 150));
      const umbraNow = this.mode === 'umbra';
      const boltCost = this._emberCost(umbraNow ? PLAYER.BOLT_EMBER_UMBRA : PLAYER.BOLT_EMBER);
      if (attackPressed && this.boltCd <= 0 && this.has('bolt') && this.ember01 < boltCost) {
        this._denied(world, 'bolt');
      }
      if (attackPressed && this.boltCd <= 0 && this.has('bolt') && this.ember01 >= boltCost) {
        this.boltCd = PLAYER.BOLT_CD * ab.boltCooldownMul;
        this.addEmber(-boltCost);
        this.stats.bolts++;
        const umbra = umbraNow;
        let baseDmg = (umbra ? PLAYER.BOLT_DMG_UMBRA : PLAYER.BOLT_DMG) + ab.boltDamageBonus;
        if (umbra && this.has('void_bolt')) baseDmg += ABILITY_MAP.void_bolt.effect.umbraDamageBonus;
        const mod = modifyOutgoingDamage(this, baseDmg, { source: 'bolt', umbra });
        if (rt.counterTimer > 0) rt.counterTimer = 0;
        this.pendingAttack = {
          x: this.x + this.facing * 10, y: this.y - 1,
          vx: this.facing * PLAYER.BOLT_SPEED * ab.boltSpeedMul, vy: 0, umbra,
          damage: mod.damage, crit: mod.crit, source: 'bolt',
          ...boltModifiers(this, umbra),
        };
        this.setState('attack');
        world.audio.playSfx('bolt', { vol: 0.7, pitch: umbra ? 0.8 : 1 });
        world.cam.kick(-this.facing * 2.2, 0);
        world.particles.emit('spark', this.x + this.facing * 10, this.y - 1, { count: 6, dir: this.facing > 0 ? 0 : Math.PI, spread: 0.8 });
      }

      // --- طلقة مشحونة: الاستمرار بالضغط بعد الطلقة العادية يشحن التالية
      if (this.has('charged_bolt') && input.isDown('ATTACK') && !comboConsumedAttack) {
        rt.chargeTime += dt;
        const e = ABILITY_MAP.charged_bolt.effect;
        if (rt.chargeTime >= e.chargeTime && this.boltCd <= 0 &&
            this.ember01 >= this._emberCost(e.emberCost)) {
          rt.chargeTime = 0;
          this.boltCd = PLAYER.BOLT_CD * ab.boltCooldownMul * 2;
          this.addEmber(-this._emberCost(e.emberCost));
          const umbra = umbraNow;
          const mod = modifyOutgoingDamage(this,
            (umbra ? PLAYER.BOLT_DMG_UMBRA : PLAYER.BOLT_DMG) + ab.boltDamageBonus + e.damageBonus,
            { source: 'charged_bolt', umbra });
          this.pendingAttack = {
            x: this.x + this.facing * 12, y: this.y - 1,
            vx: this.facing * PLAYER.BOLT_SPEED * 1.15 * ab.boltSpeedMul, vy: 0, umbra,
            damage: mod.damage, crit: mod.crit, charged: true, scale: 1.9,
            explosiveRadius: 46, source: 'charged_bolt', ...boltModifiers(this, umbra),
          };
          world.audio.playSfx('bolt', { vol: 0.9, pitch: 0.7 });
          world.cam.kick(-this.facing * 3.4, 0);
        }
      } else rt.chargeTime = 0;

      // --- lumen nova
      const novaPressed = !comboConsumedSpecial &&
        (input.justPressed('SPECIAL') || input.peekBuffer('SPECIAL', 120));
      if (novaPressed && this.has('nova') && this.ember01 < this._emberCost(PLAYER.NOVA_EMBER)) {
        this._denied(world, 'nova');
      }
      if (novaPressed && this.has('nova') && this.ember01 >= this._emberCost(PLAYER.NOVA_EMBER)) {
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

    /* ------------------------------------------------------- hover / climb */
    if (climbing) {
      this.vy = approach(this.vy, -ABILITY_MAP.wall_climb.effect.climbSpeed, 900 * dt);
      this.addEmber(-ABILITY_MAP.wall_climb.effect.emberPerSec * dt);
      if (Math.random() < 0.3) {
        world.particles.emit('dust', this.x + this.wallDir * this.w / 2, this.y + 6, { count: 1, speedScale: 0.4 });
      }
    }
    if (this.has('hover') && !this.onGround && !swimming && input.isDown('UP') &&
        this.state !== 'dash' && this.state !== 'nova' && this.ember01 > 0.02) {
      this.vy = Math.min(this.vy, ABILITY_MAP.hover.effect.fallSpeed);
      this.addEmber(-ABILITY_MAP.hover.effect.emberPerSec * dt);
      if (Math.random() < 0.3) world.particles.emit('ember', this.x, this.y + 8, { count: 1 });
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
    const grav = swimming ? 0 : PLAYER.GRAVITY;
    const maxFall = swimming ? PLAYER.SWIM_MAX_FALL : (this.state === 'glide' ? PLAYER.GLIDE_FALL : PLAYER.MAX_FALL * ab.maxFallMul);
    if (this.state !== 'dash') {
      // Apex hang: lighter gravity near the top of a jump makes air control
      // feel deliberate instead of floaty-then-slamming.
      const apex = !swimming && !this.onGround && Math.abs(this.vy) < PLAYER.APEX_WINDOW &&
        (this.state === 'jump' || this.state === 'djump' || this.state === 'fall');
      this.vy += grav * (apex ? PLAYER.APEX_GRAVITY : 1) * dt;
      if (wallSliding) {
        this.vy = Math.min(this.vy, PLAYER.WALL_SLIDE_MAX);
        if (Math.random() < 0.35) {
          world.particles.emit('dust', this.x + this.wallDir * this.w / 2, this.y + 6, { count: 1, speedScale: 0.4 });
        }
      }
      if (swimming) {
        // تحكم سباحة كامل: فوق/قفز/عصا لمس للصعود، تحت للغوص،
        // وبلا إدخال طفو شبه محايد بدل الغرق للقاع.
        const ay = input.axisY();
        const mul = ab.swimSpeedMul;
        let targetVy = PLAYER.SWIM_SINK;
        if (ay < -0.12 || input.isDown('JUMP')) targetVy = -PLAYER.SWIM_UP * mul * Math.max(0.55, Math.abs(ay) || 1);
        else if (ay > 0.12) targetVy = PLAYER.SWIM_DOWN * mul * Math.max(0.55, ay);
        else if (subm < 0.92) targetVy = 0; // طفو عند السطح
        this.vy = approach(this.vy, targetVy, PLAYER.SWIM_ACCEL * dt);
        this.vy -= (updraft + wind) * dt; // التيارات ما تزال تؤثر
        this.vy = clamp(this.vy, -PLAYER.SWIM_UP * 1.9, PLAYER.SWIM_DOWN * 1.9);
      } else {
        this.vy -= (updraft + wind) * dt;
        this.vy = clamp(this.vy, -900, maxFall);
      }
    }

    /* -------------------------------------------------------- move & collide */
    const res = map.moveAndCollide(this, this.vx * dt, this.vy * dt, {
      platforms: true,
      dropThrough: input.isDown('DOWN') && !swimming,
    });
    if (res.hitX) {
      this.vx = 0;
      if (this.has('ledge_mantle') && !res.onGround && this.vy < 40 &&
          Math.abs(ax) > 0.12 && abilityReady(this, 'ledge_mantle')) {
        this.vy = -ABILITY_MAP.ledge_mantle.effect.boost;
        startCooldown(this, 'ledge_mantle');
        this._effect({ type: 'ledgeMantle', x: this.x, y: this.y });
      }
    }
    if (res.hitY) this.vy = 0;
    if (res.crumbleTouched) map.touchCrumble(res.crumbleTouched.cx, res.crumbleTouched.cy);

    const groundedNow = res.onGround;
    if (groundedNow && !this.wasGrounded && rt.groundPoundArmed) {
      rt.groundPoundArmed = false;
      const e = ABILITY_MAP.ground_pound.effect;
      this._areaDamage(world, { damage: e.damage, radius: e.radius, source: 'ground_pound' });
      this.iframes = Math.max(this.iframes, 0.35);
      world.cam.addTrauma(0.35);
      world.particles.emit('land', this.x, this.y + this.h / 2, { count: 22 });
      world.audio.playSfx('nova', { vol: 0.55, pitch: 0.7 });
    }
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
    if (world.saws && !(world._playerInSafeZone && world._playerInSafeZone())) {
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
          const dashDmg = modifyOutgoingDamage(this, 2 + ab.dashDamageBonus,
            { source: 'dash', targetHp01: e.maxHp ? e.hp / e.maxHp : null }).damage;
          const killedDash = world.damageEnemy(e, dashDmg, { pierce: true, source: 'dash',
            kb: this.dashDir * 220, element: this.has('storm_dash') ? 'lightning' : null,
            status: this.has('storm_dash') ? 'shock' : null });
          this.onEnemyHit({ damage: dashDmg, x: e.x, y: e.y, source: 'dash' });
          if (killedDash) this.onEnemyKilled({ x: e.x, y: e.y, source: 'dash' });
          if (this.has('dash_slash')) {
            this.iframes = Math.max(this.iframes, ABILITY_MAP.dash_slash.effect.iframeBonus);
          }
          world.hitStop && world.hitStop(0.05);
          world.cam.addTrauma(0.18);
        }
      }
      if (world.boss && !world.boss.dead && !this._dashHits.has(world.boss) && rectOverlap(this.box, world.boss)) {
        this._dashHits.add(world.boss);
        const bossDashDmg = modifyOutgoingDamage(this, 2 + ab.dashDamageBonus, { source: 'dash' }).damage;
        world.damageBoss(bossDashDmg, { pierce: true, source: 'dash' });
        this.onEnemyHit({ damage: bossDashDmg, x: world.boss.x, y: world.boss.y, source: 'dash' });
        world.hitStop && world.hitStop(0.05);
        world.cam.addTrauma(0.18);
      }
    }

    /* ------------------------------------------------- ember economy */
    let regen = (world.settings && world.settings.assistMode ? PLAYER.EMBER_REGEN_ASSIST : PLAYER.EMBER_REGEN) * ab.emberRegenMul;
    if (lit) regen = PLAYER.EMBER_BLOOM * ab.emberRegenMul;
    if (this.env.inDark) regen = -PLAYER.EMBER_DARK_DRAIN * ab.darkDrainMul * (world.settings && world.settings.assistMode ? 0.6 : 1);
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
    if (swimming && this.state !== 'dash' && this.state !== 'nova' && this.state !== 'hurt' && this.state !== 'attack') {
      this.setState('swim');
      this.animPhase += dt * (1.6 + Math.hypot(this.vx, this.vy) / 60);
    } else if (!this.onGround && this.state !== 'dash' && this.state !== 'nova' && this.state !== 'glide' && this.state !== 'hurt') {
      this.setState(this.vy < 0 ? (this.jumpsLeft < ab.extraJumps ? 'djump' : 'jump') : 'fall');
    }
    if (this.state === 'land' && this.stateTime > 0.16) this.setState('idle');
    if (this.state === 'attack' && this.stateTime > 0.18) this.setState(this.onGround ? 'idle' : 'fall');
    if (this.state === 'hurt' && this.stateTime > PLAYER.HURT_TIME) this.setState(this.onGround ? 'idle' : 'fall');
  }


  /* ------------------------------------------- قدرات مركبة (تنفيذ فعلي) */
  _spendAbility(world, id) {
    const def = ABILITY_MAP[id];
    if (!def || !this.has(id) || !abilityReady(this, id)) return false;
    const cost = this._emberCost(def.emberCost);
    if (this.ember01 < cost) { this._denied(world, id); return false; }
    this.addEmber(-cost);
    startCooldown(this, id);
    return true;
  }

  /** ضرر منطقة فوري على أعداء/زعيم العالم + حدث حالة للمنسق. */
  _areaDamage(world, { damage, radius, element = null, status = null,
    statusDuration = 0, slow = null, source = 'ability', silent = false }) {
    const dmg = modifyOutgoingDamage(this, damage, { source }).damage;
    if (!silent) {
      this._effect({ type: 'areaDamage', ability: source, x: this.x, y: this.y,
        radius, damage: dmg, element, status, statusDuration, slow, source });
    }
    if (world?.enemies) {
      for (const e of world.enemies) {
        if (e.dead) continue;
        const dx = e.x - this.x, dy = e.y - this.y;
        if (dx * dx + dy * dy > radius * radius) continue;
        const killed = world.damageEnemy(e, dmg, { pierce: true, source,
          kb: sign(dx) * 240, element, status, statusDuration, slow });
        this.onEnemyHit({ damage: dmg, x: e.x, y: e.y, source, element, status, statusDuration });
        if (killed) this.onEnemyKilled({ x: e.x, y: e.y, source });
      }
    }
    if (world?.boss && !world.boss.dead) {
      const dx = world.boss.x - this.x, dy = world.boss.y - this.y;
      if (dx * dx + dy * dy <= (radius + 50) * (radius + 50)) {
        world.damageBoss(dmg, { pierce: true, source, element, status, statusDuration, slow });
        this.onEnemyHit({ damage: dmg, x: world.boss.x, y: world.boss.y, source });
      }
    }
    return dmg;
  }

  _tryGroundPound(world) {
    if (!this._spendAbility(world, 'ground_pound')) return false;
    this.abilityRuntime.groundPoundArmed = true;
    this.vx *= 0.2;
    this.vy = ABILITY_MAP.ground_pound.effect.fallSpeed;
    this.setState('fall');
    world.audio.playSfx('dash', { vol: 0.7, pitch: 0.6 });
    return true;
  }

  _tryWhirlwind(world) {
    if (!this._spendAbility(world, 'whirlwind')) return false;
    const e = ABILITY_MAP.whirlwind.effect;
    this._areaDamage(world, { damage: e.damage, radius: e.radius, element: 'fire', source: 'whirlwind' });
    this.setState('attack');
    world.particles.emit('nova', this.x, this.y, { count: 26, speedScale: 0.8 });
    world.audio.playSfx('nova', { vol: 0.65, pitch: 1.25 });
    world.cam.addTrauma(0.22);
    return true;
  }

  _tryAerialStrike(world) {
    if (!this._spendAbility(world, 'aerial_strike')) return false;
    const e = ABILITY_MAP.aerial_strike.effect;
    this.vx = this.facing * e.vx;
    this.vy = e.vy;
    const umbra = this.mode === 'umbra';
    const mod = modifyOutgoingDamage(this,
      (umbra ? PLAYER.BOLT_DMG_UMBRA : PLAYER.BOLT_DMG) +
      this.abilityStats.boltDamageBonus + e.damageBonus, { source: 'aerial_strike', umbra });
    this.pendingAttack = {
      x: this.x + this.facing * 12, y: this.y + 4,
      vx: this.facing * PLAYER.BOLT_SPEED * 1.1, vy: 180, umbra,
      damage: mod.damage, crit: mod.crit, source: 'aerial_strike',
      ...boltModifiers(this, umbra),
    };
    this.setState('attack');
    world.audio.playSfx('dash', { vol: 0.8, pitch: 1.3 });
    return true;
  }

  _tryElemental(world) {
    const ids = ['fire_burst', 'ice_nova', 'chain_lightning'].filter((id) => this.has(id));
    if (!ids.length) return false;
    const rt = this.abilityRuntime;
    // دوّر بين العناصر المفتوحة، وتخطَّ ما هو في التبريد.
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(rt.elementalIndex + i) % ids.length];
      if (!abilityReady(this, id)) continue;
      if (!this._spendAbility(world, id)) return true; // جمرة ناقصة: لا تسقط للنوفا
      rt.elementalIndex = (rt.elementalIndex + i + 1) % ids.length;
      const e = ABILITY_MAP[id].effect;
      if (id === 'chain_lightning') {
        // التنفيذ الكامل يحتاج اختيار أهداف متسلسلة في play؛ نضرر الأقرب الآن
        // ونرسل حدث السلسلة كاملًا للمنسق.
        this._effect({ type: 'chainLightning', ability: id, x: this.x, y: this.y,
          damage: e.damage, chains: e.chains, range: e.range, element: 'lightning', source: id });
        let nearest = null, best = e.range * e.range;
        for (const foe of world?.enemies || []) {
          if (foe.dead) continue;
          const d = (foe.x - this.x) ** 2 + (foe.y - this.y) ** 2;
          if (d < best) { best = d; nearest = foe; }
        }
        if (nearest) {
          const killed = world.damageEnemy(nearest, e.damage,
            { pierce: true, source: id, element: 'lightning', status: 'shock' });
          this.onEnemyHit({ damage: e.damage, x: nearest.x, y: nearest.y, source: id });
          if (killed) this.onEnemyKilled({ x: nearest.x, y: nearest.y, source: id });
        }
      } else {
        this._areaDamage(world, { damage: e.damage, radius: e.radius, element: e.element,
          status: e.status, statusDuration: e.statusDuration, slow: e.slow || null, source: id });
      }
      world.particles.emit('nova', this.x, this.y, { count: 34, speedScale: 1 });
      world.audio.playSfx('nova', { vol: 0.85, pitch: id === 'ice_nova' ? 1.4 : 0.9 });
      world.cam.addTrauma(0.32);
      return true;
    }
    return true; // الكل في تبريد: لا تفعيل نوفا بالخطأ
  }

  _tryTimeSlow(world) {
    if (!this._spendAbility(world, 'time_slow')) return false;
    const e = ABILITY_MAP.time_slow.effect;
    this.abilityRuntime.timeSlowTimer = e.duration;
    this.timeScale = e.scale;
    this._effect({ type: 'slowTime', ability: 'time_slow', scale: e.scale, duration: e.duration });
    world.audio.playSfx('nova', { vol: 0.6, pitch: 0.55 });
    if (world.onEvent) world.onEvent('time_slow', { scale: e.scale, duration: e.duration });
    return true;
  }

  _tryUltimate(world) {
    const ids = ['solar_cataclysm', 'eclipse_form', 'meteor_rain'].filter((id) => this.has(id));
    if (!ids.length) return false;
    const rt = this.abilityRuntime;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(rt.ultimateIndex + i) % ids.length];
      if (!abilityReady(this, id)) continue;
      if (!this._spendAbility(world, id)) return true;
      rt.ultimateIndex = (rt.ultimateIndex + i + 1) % ids.length;
      const e = ABILITY_MAP[id].effect;
      this._effect({ type: 'ultimate', ability: id, x: this.x, y: this.y });
      if (id === 'solar_cataclysm') {
        this._areaDamage(world, { damage: e.damage, radius: e.radius, element: 'fire',
          status: 'burn', statusDuration: 3, source: id });
        world.cam.flashScreen?.('#fff3cf', 0.7, 3);
        world.hitStop?.(0.12);
      } else if (id === 'eclipse_form') {
        rt.eclipseTimer = e.duration;
        this.eclipseActive = true;
        this.mode = 'umbra';
      } else {
        this._effect({ type: 'meteorRain', ability: id, x: this.x, y: this.y,
          count: e.count, damage: e.damage, radius: e.radius, element: 'fire', source: id });
      }
      world.particles.emit('nova', this.x, this.y, { count: 52, speedScale: 1.35 });
      world.audio.playSfx('nova', { vol: 1, pitch: 0.75 });
      world.cam.addTrauma(0.55);
      if (world.onEvent) world.onEvent('ultimate', { ability: id });
      return true;
    }
    return true;
  }

  _tryBlink(world) {
    const e = ABILITY_MAP.blink_strike.effect;
    let target = null, best = e.range * e.range;
    for (const foe of [...(world?.enemies || []), ...(world?.boss ? [world.boss] : [])]) {
      if (!foe || foe.dead) continue;
      const d = (foe.x - this.x) ** 2 + (foe.y - this.y) ** 2;
      if (d < best) { best = d; target = foe; }
    }
    if (!target) return false; // لا هدف: يبقى الاندفاع العادي متاحًا
    if (!this._spendAbility(world, 'blink_strike')) return true;
    const dir = sign(target.x - this.x) || this.facing;
    this._effect({ type: 'blink', ability: 'blink_strike', fromX: this.x, fromY: this.y,
      x: target.x - dir * 20, y: target.y });
    this.x = target.x - dir * 20;
    this.y = target.y;
    this.facing = dir;
    this.vx = dir * 180;
    this.vy = Math.min(this.vy, 0);
    this.iframes = Math.max(this.iframes, 0.4);
    const dmg = modifyOutgoingDamage(this, e.damage, { source: 'blink_strike' }).damage;
    if (target === world.boss) world.damageBoss(dmg, { pierce: true, source: 'blink_strike' });
    else {
      const killed = world.damageEnemy(target, dmg, { pierce: true, source: 'blink_strike', kb: dir * 260 });
      if (killed) this.onEnemyKilled({ x: target.x, y: target.y, source: 'blink_strike' });
    }
    this.onEnemyHit({ damage: dmg, x: target.x, y: target.y, source: 'blink_strike' });
    world.particles.emit('shadow', this.x, this.y, { count: 22 });
    world.audio.playSfx('dash', { vol: 0.9, pitch: 1.5 });
    return true;
  }

  _tryGrapple(world) {
    const e = ABILITY_MAP.grapple_hook.effect;
    if (!abilityReady(this, 'grapple_hook')) return true;
    const dx = this.facing * 0.82, dy = -0.57;
    let anchor = null;
    for (let d = 24; d <= e.range; d += 8) {
      const px = this.x + dx * d, py = this.y - 8 + dy * d;
      if (world.map.solidAtPx(px, py)) { anchor = { x: px, y: py }; break; }
    }
    if (!anchor) return false; // لا سطح: اندفاع عادي
    if (!this._spendAbility(world, 'grapple_hook')) return true;
    const vx = anchor.x - this.x, vy = anchor.y - this.y;
    const len = Math.hypot(vx, vy) || 1;
    this.vx = (vx / len) * e.pullSpeed;
    this.vy = (vy / len) * e.pullSpeed;
    this.onGround = false;
    this._effect({ type: 'grapple', ability: 'grapple_hook', x: this.x, y: this.y,
      anchorX: anchor.x, anchorY: anchor.y });
    world.audio.playSfx('dash', { vol: 0.75, pitch: 1.2 });
    return true;
  }

  _shadowStep(map) {
    const dist = ABILITY_MAP.shadow_step.effect.teleport;
    const step = 4;
    let moved = 0;
    while (moved < dist) {
      const nx = this.x + this.dashDir * step;
      if (map.solidAtPx(nx + this.dashDir * this.w / 2, this.y)) break;
      this.x = nx;
      moved += step;
    }
    this.iframes = Math.max(this.iframes, ABILITY_MAP.shadow_step.effect.iframeBonus);
    this._effect({ type: 'shadowStep', x: this.x, y: this.y, moved });
  }

  /** Readable "not enough Ember" feedback instead of a silent no-op. */
  _denied(world, what) {
    if (this._deniedCd > 0) return;
    this._deniedCd = 0.35;
    world.audio.playSfx('ui_error', { vol: 0.4, pitch: 0.8, throttle: 120 });
    world.particles.emit('shadow', this.x + this.facing * 10, this.y - 2, { count: 4, speedScale: 0.5 });
    world.onEvent && world.onEvent('ember_denied', { what });
  }

  _triggerNova(world) {
    this.ember01 = clamp(this.ember01 - this._emberCost(PLAYER.NOVA_EMBER), 0, 1);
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
          const novaDmg = modifyOutgoingDamage(this, PLAYER.NOVA_DMG, { source: 'nova' }).damage;
          const killedNova = world.damageEnemy(e, novaDmg, { pierce: true, source: 'nova', kb: sign(dx) * 260 });
          this.onEnemyHit({ damage: novaDmg, x: e.x, y: e.y, source: 'nova' });
          if (killedNova) this.onEnemyKilled({ x: e.x, y: e.y, source: 'nova' });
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

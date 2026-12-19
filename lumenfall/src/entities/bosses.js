/**
 * LUMENFALL :: entities/bosses.js
 * Three multi-phase encounters. Each boss is a readable state machine: it
 * always telegraphs, strikes, then recovers, and its move set widens as its
 * health crosses phase thresholds (100% / 66% / 33%).
 *
 * Public shape matches render/art.js drawBoss:
 *   id, x, y, vx, facing, phase, animPhase, state, stateTime, hurtFlash,
 *   dead, w, h  (+ contactDmg / hp / maxHp for the HUD).
 *
 * Attack states the renderer keys off:
 *   warden     -> state 'slam'  (overhead arm swing), phase>=2 enraged glow
 *   bellwright -> state 'ring'  (bell tilt),           phase>=2 two extra bells
 *   aurel      -> phase>=2 pink aura + extra eyes
 */

import { clamp, sign, approach } from '../core/util.js';
import { getSpecies } from './bestiary-data.js';
import { scaleContactDamage } from '../core/abilities.js';

const GRAVITY = 1350;
const MAX_FALL = 620;

export const BOSSES = {
  warden: {
    name: 'Hollow Warden', title: 'Keeper of the Buried Sun',
    w: 40, h: 52, hp: 34, grounded: true, contactDmg: 1, chargeDmg: 2,
    arenaPad: 190, music: 'boss', deathColor: '#ffb347',
  },
  bellwright: {
    name: 'The Bellwright', title: 'Voice of the Silent Choir',
    w: 34, h: 46, hp: 36, grounded: false, contactDmg: 1, chargeDmg: 1,
    arenaPad: 210, music: 'boss', deathColor: '#c9a6ff',
  },
  aurel: {
    name: 'Aurel, the Unlit Crown', title: 'Thief of the First Light',
    w: 48, h: 70, hp: 44, grounded: false, contactDmg: 1, chargeDmg: 2,
    arenaPad: 230, music: 'bossFinal', deathColor: '#ff5a8a',
  },
};


/* ======================================================== region bosses ==
 * Twelve region guardians, one per expansion region, guarding the exit
 * portal of each region's fourth stage. Six fight patterns (charger,
 * spinner, leaper, caster, summoner, sniper), each widening across the
 * three HP phases (100% / 66% / 33%):
 *   phase 1  pattern basics (telegraph -> strike -> recover)
 *   phase 2  + secondary move (rocks / homing orbs / minions / double strike)
 *   phase 3  + faster cadence and a desperation move (waves / spiral / rain)
 * Bodies are the region's legendary bestiary species, drawn enlarged by
 * PlayScene through drawBestiaryEnemy; rewards are granted by PlayScene
 * (ability + relic + skill point on first kill, motes/xp every kill).
 */
const RB = (regionId, bestiaryRegion, nameAr, titleAr, pattern, grounded, hp, rewardAbility, color) => ({
  id: `region-${regionId}`, regionId, bestiaryRegion, name: nameAr, nameAr, title: titleAr, titleAr,
  pattern, grounded, hp, rewardAbility, deathColor: color,
  w: grounded ? 46 : 42, h: grounded ? 58 : 54,
  contactDmg: 1, chargeDmg: 2, arenaPad: 230, music: 'boss',
  speciesId: `bst-${bestiaryRegion}-legendary-1`,
});
export const REGION_BOSSES = {
  'forgotten-forest': RB('forgotten-forest', 'forest', 'حارس الجذور العتيق', 'قلب الغابة المنسية', 'charger', true, 32, 'secret_sense', '#79e3ae'),
  'ash-valley': RB('ash-valley', 'ash', 'فوهة الرماد الحيّة', 'جمر وادي الرماد', 'spinner', true, 36, 'ground_pound', '#ffb347'),
  'hollow-mines': RB('hollow-mines', 'mines', 'حفّار الأعماق', 'كنز المناجم الجوفاء', 'leaper', true, 40, 'treasure_sense', '#ffd79a'),
  'crimson-land': RB('crimson-land', 'crimson', 'عرش القرمزي', 'ملك الأرض القرمزية', 'caster', false, 44, 'charged_bolt', '#ff5a6e'),
  'drowned-kingdom': RB('drowned-kingdom', 'sunken', 'ملكة الغرق', 'تاج الأعماق', 'summoner', false, 48, 'aerial_strike', '#9ff3ff'),
  'frozen-cathedral': RB('frozen-cathedral', 'frozen', 'قارع أجراس الصقيع', 'قبة الثلج', 'sniper', false, 50, 'ice_nova', '#cff2ff'),
  'cursed-library': RB('cursed-library', 'library', 'الكتاب الأخير', 'فهرس اللعنة', 'caster', false, 54, 'homing_bolt', '#c9a6ff'),
  'shadow-world': RB('shadow-world', 'shadow', 'قلب العتمة', 'مرآة عالم الظل', 'charger', true, 58, 'frost_armor', '#b07aff'),
  'old-castle': RB('old-castle', 'castle', 'حارس العرش الخالي', 'سراديب القلعة القديمة', 'summoner', true, 60, 'thorns', '#c3cbe4'),
  'deep-abyss': RB('deep-abyss', 'abyss', 'نور الهاوية الأسود', 'ضغط الأعماق السحيقة', 'leaper', true, 64, 'rapid_bolt', '#9ff3ff'),
  'lost-gardens': RB('lost-gardens', 'gardens', 'شجرة الفصول', 'ورد الحدائق الضائعة', 'summoner', true, 68, 'light_bearer', '#ffd1f0'),
  'broken-empire': RB('broken-empire', 'empire', 'التاج المكسور', 'عرش الإمبراطورية المكسورة', 'sniper', false, 76, 'void_bolt', '#ffd79a'),
};
export const REGION_BOSS_PATTERNS = [...new Set(Object.values(REGION_BOSSES).map((b) => b.pattern))];

/** Region guardian for a region id, or null. */
export function regionBossFor(regionId) { return REGION_BOSSES[regionId] || null; }

/** Spawn the region guardian (fourth stage of a region). */
export function spawnRegionBoss(regionId, info) {
  const def = REGION_BOSSES[regionId];
  if (!def) return null;
  return new Boss(def.id, info);
}

/** Which stage (by biome id) hosts which boss. */
export const BOSS_FOR_STAGE = { glow: 'warden', tower: 'bellwright', spire: 'aurel' };

let _uid = 0;

export class Boss {
  /**
   * @param {string} id 'warden' | 'bellwright' | 'aurel'
   * @param {{x:number,y:number,arena?:{left:number,right:number,groundY?:number}}} def
   */
  constructor(id, def) {
    const regionDef = Object.values(REGION_BOSSES).find((b) => b.id === id) || null;
    const K = BOSSES[id] || regionDef || BOSSES.warden;
    this.uid = ++_uid;
    this.id = (id in BOSSES || regionDef) ? id : 'warden';
    this.K = K;
    this.name = K.name;
    this.title = K.title;
    // Region guardians: pattern AI + legendary-species body for the renderer.
    this.regionBoss = !!regionDef;
    this.regionId = regionDef ? regionDef.regionId : null;
    this.pattern = regionDef ? regionDef.pattern : null;
    this.rewardAbility = regionDef ? regionDef.rewardAbility : null;
    this.species = regionDef ? getSpecies(regionDef.speciesId) : null;
    this.speciesId = regionDef ? regionDef.speciesId : null;
    this.seed = 0.37;
    this.aggro = 1;
    this.phased = false;
    this.hidden = false;
    this.enraged = false;
    this.windup = null;
    this.beamT = 0;
    this.beamDir = -1;
    this.burrowState = 'emerged';
    this._summonCd = 2.2;
    this._spinDir = -1;
    this._leapsLeft = 0;
    this._snipeAim = null;

    this.w = K.w;
    this.h = K.h;
    // Difficulty scaling is applied once at spawn (Story gentler, Hard longer).
    const hpScale = Number(def.hpScale) > 0 ? Number(def.hpScale) : 1;
    this.maxHp = Math.max(1, Math.round(K.hp * hpScale));
    this.hp = this.maxHp;
    // Dynamic-difficulty damage scaling: same capped curve as ordinary
    // contact damage (story softer, nightmare heavier, never lethal spikes).
    const dmgScale = Number(def.dmgScale) > 0 ? Number(def.dmgScale) : 1;
    this.contactDmg = scaleContactDamage(K.contactDmg, dmgScale);
    this.chargeDmg = scaleContactDamage(K.chargeDmg || 1, dmgScale);

    this.x = def.x;
    this.y = def.y;
    this.spawnX = def.x;
    this.spawnY = def.y;
    this.vx = 0;
    this.vy = 0;
    this.facing = -1;

    const pad = K.arenaPad;
    this.arena = def.arena || { left: def.x - pad, right: def.x + pad, groundY: null };
    if (this.arena.left == null) this.arena.left = def.x - pad;
    if (this.arena.right == null) this.arena.right = def.x + pad;

    this.grounded = !!K.grounded;
    this.baseY = def.y;
    this.onGround = false;

    this.phase = 1;
    this.state = 'intro';
    this.stateTime = 0;
    this.animPhase = 0;
    this.hurtFlash = 0;
    this.invuln = 1.2;
    this.dead = false;
    this.deadTime = 0;

    this.atkTimer = 0;
    this.attackGap = 1.6;
    this.nextAttack = 0;
    this.touchCd = 0;
    this.rockCd = 2.5;
    this.slammed = false;
    this.hoverX = def.x;
    this.hoverY = def.y;
    this._blinked = false;
    this._casted = false;
    this._sweepI = null;
    this.ringCount = 0;
  }

  get box() { return { x: this.x - this.w / 2, y: this.y - this.h / 2, w: this.w, h: this.h }; }
  get hp01() { return clamp(this.hp / this.maxHp, 0, 1); }

  /* ------------------------------------------------------------- damage API */

  hurt(dmg, opts, world) {
    opts = opts || {};
    if (this.dead) return false;
    if (this.invuln > 0) {
      world.particles.emit('spark', this.x, this.y, { count: 4, speedScale: 0.7 });
      return false;
    }

    this.hp -= dmg;
    this.hurtFlash = 1;
    world.particles.emit('hit', this.x, this.y - this.h * 0.15, { count: 7, countScale: dmg });
    world.audio.playSfx('boss_hit', { vol: 0.55, throttle: 45, pitch: 0.9 + this.phase * 0.05 });
    if (opts.pierce) world.particles.emit('spark', this.x, this.y, { count: 10, speedScale: 1.2 });

    this._checkPhase(world);
    if (this.hp <= 0) { this._die(world); return true; }
    return false;
  }

  _checkPhase(world) {
    const h = this.hp01;
    const want = h > 0.66 ? 1 : (h > 0.33 ? 2 : 3);
    if (want > this.phase) {
      this.phase = want;
      this.state = 'roar';
      this.stateTime = 0;
      this.invuln = 1.0;
      this.attackGap = Math.max(0.8, this.attackGap - 0.35);
      world.audio.playSfx('boss_phase', { vol: 0.9 });
      world.audio.playSfx('boss_roar', { vol: 0.9, pitch: 0.9 + want * 0.06 });
      world.audio.setIntensity(1);
      world.cam.addTrauma(0.85);
      world.cam.flashScreen(want >= 3 ? '#ff5a8a' : '#ffb347', 0.4, 2.4);
      world.particles.emit('nova', this.x, this.y, { count: 40, speedScale: 1.3 });
      world.particles.emit('explode', this.x, this.y, { count: 16 });
      world.onEvent && world.onEvent('boss_phase', { phase: want, id: this.id });
    }
  }

  _die(world) {
    this.dead = true;
    this.deadTime = 0;
    this.state = 'dead';
    this.invuln = 999;
    world.audio.playSfx('explode', { vol: 1, pitch: 0.8 });
    world.audio.playSfx('boss_roar', { vol: 1, pitch: 0.7 });
    world.audio.setIntensity(0.35);
    world.cam.addTrauma(1);
    world.cam.flashScreen('#ffffff', 0.7, 1.8);
    world.particles.emit('nova', this.x, this.y, { count: 60, speedScale: 1.6 });
    world.particles.emit('shadow', this.x, this.y, { count: 30 });
    world.particles.emit('ember', this.x, this.y, { count: 24 });
    world.onEvent && world.onEvent('boss_death', { id: this.id });
    if (world.onBossDefeated) world.onBossDefeated(this);
  }

  reset() {
    this.hp = this.maxHp;
    this.phase = 1;
    this.state = 'intro';
    this.stateTime = 0;
    this.x = this.spawnX;
    this.y = this.spawnY;
    this.vx = 0; this.vy = 0;
    this.invuln = 1.2;
    this.dead = false;
    this.deadTime = 0;
    this.attackGap = 1.6;
    this.atkTimer = 0;
    this.touchCd = 0;
    this.rockCd = 2.5;
    this._summonCd = 2.2;
    this._leapsLeft = 0;
    this._snipeAim = null;
    this.windup = null;
    this.beamT = 0;
  }

  /* ---------------------------------------------------------------- update */

  update(dt, world) {
    const speed = Math.abs(this.vx);
    this.animPhase += dt * (0.55 + clamp(speed / 60, 0, 1) * 1.7);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 4);
    if (this.invuln > 0 && !this.dead) this.invuln -= dt;
    if (this.touchCd > 0) this.touchCd -= dt;
    if (this.rockCd > 0) this.rockCd -= dt;

    if (this.dead) {
      this.deadTime += dt;
      if (this.grounded) {
        this.vy = Math.min(this.vy + GRAVITY * dt, MAX_FALL);
        world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: false });
        if (this.y > (this.arena.groundY ?? this.y)) this.vy = 0;
      } else {
        this.y += 24 * dt;
      }
      this.vx *= 0.92;
      return;
    }

    this.stateTime += dt;
    const p = world.player;
    this._think(dt, world, p);
    this._contact(world, p);
  }

  _think(dt, world, p) {
    if (this.state === 'intro') {
      if (this.grounded) this._ground(dt, world);
      if (this.stateTime > 1.2) { this.state = 'idle'; this.stateTime = 0; }
      return;
    }
    if (this.state === 'roar') {
      if (this.grounded) this._ground(dt, world);
      else this._hover(dt, world, this.x, this.hoverY, 60);
      if (this.stateTime > 0.9) { this.state = 'idle'; this.stateTime = 0; this.atkTimer = 0; }
      return;
    }
    if (this.regionBoss) return this._thinkRegion(dt, world, p);
    switch (this.id) {
      case 'bellwright': return this._thinkBellwright(dt, world, p);
      case 'aurel':      return this._thinkAurel(dt, world, p);
      default:           return this._thinkWarden(dt, world, p);
    }
  }

  /* ------------------------------------------------------------- warden AI */

  _thinkWarden(dt, world, p) {
    const dist = p ? Math.abs(p.x - this.x) : 999;
    switch (this.state) {
      case 'walk': {
        const dir = p ? (sign(p.x - this.x) || this.facing) : this.facing;
        this.facing = dir;
        this.vx = approach(this.vx, dir * 42, 240 * dt);
        this._ground(dt, world);
        this.atkTimer += dt;
        if (this.phase >= 2 && this.rockCd <= 0 && dist > 70) this._throwRock(world, p);
        if (this.atkTimer > this.attackGap && dist < 280) {
          this.state = 'telegraph'; this.stateTime = 0;
          this.nextAttack = Math.random();
          world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 6 });
        }
        break;
      }
      case 'telegraph': {
        this.vx = approach(this.vx, 0, 500 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.42) {
          if (this.nextAttack < 0.55) { this.state = 'slam'; this.stateTime = 0; this.slammed = false; this.vy = -210; }
          else { this.state = 'charge'; this.stateTime = 0; this.vx = this.facing * 250; world.audio.playSfx('boss_roar', { vol: 0.5, pitch: 1.2 }); }
        }
        break;
      }
      case 'slam': {
        this._ground(dt, world);
        if (!this.slammed && this.onGround && this.stateTime > 0.06) {
          this.slammed = true;
          world.cam.addTrauma(0.8);
          world.cam.flashScreen('#ffb347', 0.28, 3);
          world.audio.playSfx('boss_roar', { vol: 0.8, pitch: 1.15 });
          world.particles.emit('explode', this.x, this.y + this.h / 2, { count: 18 });
          for (const s of [-1, 1]) {
            this._shot(world, { kind: 'wave', x: this.x + s * 20, y: this.y + this.h / 2 - 6, vx: s * 300, vy: 0, r: 12, damage: 1, color: '#ff8a3d', life: 1.1, scale: 1.35 });
          }
          if (this.phase >= 3) {
            for (const s of [-1, 1]) this._shot(world, { kind: 'wave', x: this.x + s * 20, y: this.y + this.h / 2 - 30, vx: s * 210, vy: -70, r: 10, damage: 1, color: '#ff8a3d', life: 1.2, scale: 1.2, gravity: 220 });
          }
          this.state = 'recover'; this.stateTime = 0;
        }
        break;
      }
      case 'charge': {
        this.vx = approach(this.vx, this.facing * (this.phase >= 2 ? 300 : 250), 900 * dt);
        const res = this._ground(dt, world);
        world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 2, speedScale: 0.6 });
        if (res.hitX || this.stateTime > 1.15) { this.state = 'recover'; this.stateTime = 0; this.vx = 0; world.cam.addTrauma(0.35); }
        break;
      }
      case 'recover':
      default: {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.6) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
        break;
      }
    }
  }

  _throwRock(world, p) {
    if (!p) return;
    this.rockCd = this.phase >= 3 ? 1.6 : 2.4;
    const dx = p.x - this.x, dy = p.y - this.y - this.h * 0.4;
    const d = Math.hypot(dx, dy) || 1;
    const sp = 210;
    this._shot(world, {
      kind: 'orb', x: this.x + this.facing * 12, y: this.y - this.h * 0.3,
      vx: (dx / d) * sp, vy: (dy / d) * sp - 90, r: 7, damage: 1,
      color: '#ffb347', life: 4, gravity: 320, scale: 1.1,
    });
    world.audio.playSfx('ui_move', { vol: 0.4, pitch: 0.6, throttle: 200 });
  }

  /* -------------------------------------------------------- bellwright AI */

  _thinkBellwright(dt, world, p) {
    switch (this.state) {
      case 'idle': {
        const tx = p ? clamp(p.x - this.facing * 70, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        this.facing = p ? (sign(p.x - this.x) || this.facing) : this.facing;
        this._hover(dt, world, this.hoverX, this.hoverY, 70);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.atkTimer = 0;
          this.state = (this.phase >= 2 && Math.random() < 0.35) ? 'blink' : 'ring';
          this.stateTime = 0;
          this.ringCount = 0;
        }
        break;
      }
      case 'ring': {
        this._hover(dt, world, this.hoverX, this.hoverY, 40);
        const pulses = this.phase >= 2 ? 2 : 1;
        if (this.ringCount < pulses && this.stateTime > this.ringCount * 0.4) {
          this._ringBurst(world, p);
          this.ringCount++;
        }
        if (this.stateTime > pulses * 0.4 + 0.35) { this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'blink': {
        if (this.stateTime < 0.28) {
          world.particles.emit('shadow', this.x, this.y, { count: 3 });
        } else if (!this._blinked) {
          this._blinked = true;
          world.particles.emit('shadow', this.x, this.y, { count: 16 });
          const side = p && p.x > this.x ? this.arena.left : this.arena.right;
          this.x = clamp(side + (side === this.arena.left ? 90 : -90), this.arena.left, this.arena.right);
          this.y = this.hoverY;
          this.facing = p ? (sign(p.x - this.x) || this.facing) : this.facing;
          world.particles.emit('nova', this.x, this.y, { count: 14 });
          world.audio.playSfx('dash', { vol: 0.5, pitch: 1.3 });
        }
        if (this.stateTime > 0.55) { this._blinked = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        this._hover(dt, world, this.x, this.hoverY, 50);
        if (this.stateTime > 0.5) { this.state = 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  _ringBurst(world, p) {
    const n = 6 + this.phase * 2;
    const sp = 150 + this.phase * 18;
    const base = p ? Math.atan2(p.y - this.y, p.x - this.x) : 0;
    for (let i = 0; i < n; i++) {
      const a = base + (i / n) * Math.PI * 2;
      this._shot(world, {
        kind: 'note', x: this.x, y: this.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: 6, damage: 1, life: 3.2, scale: 1.05, color: '#c9a6ff',
      });
    }
    world.audio.playSfx('boss_roar', { vol: 0.6, pitch: 1.4 });
    world.cam.addTrauma(0.3);
    world.particles.emit('note', this.x, this.y - this.h * 0.4, { count: 14 });
  }

  /* -------------------------------------------------------------- aurel AI */

  _thinkAurel(dt, world, p) {
    switch (this.state) {
      case 'idle': {
        const tx = p ? clamp(p.x - this.facing * 40, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        if (p) this.facing = sign(p.x - this.x) || this.facing;
        this._hover(dt, world, this.hoverX, this.hoverY, 62);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.atkTimer = 0;
          this.stateTime = 0;
          const r = Math.random();
          if (this.phase >= 3 && r < 0.3) this.state = 'sweep';
          else if (this.phase >= 2 && r < 0.6) this.state = 'summon';
          else this.state = 'cast';
        }
        break;
      }
      case 'cast': {
        this._hover(dt, world, this.hoverX, this.hoverY, 40);
        if (this.stateTime > 0.4 && !this._casted) {
          this._casted = true;
          this._radialBurst(world, p, 10 + this.phase * 3, 168 + this.phase * 12);
          world.cam.flashScreen(this.phase >= 2 ? '#ff5a8a' : '#c9a6ff', 0.3, 3);
        }
        if (this.stateTime > 0.95) { this._casted = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'summon': {
        this._hover(dt, world, this.hoverX, this.hoverY, 40);
        if (this.stateTime > 0.5 && !this._casted) {
          this._casted = true;
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI + Math.random() * Math.PI * 2;
            this._shot(world, {
              kind: 'orb', x: this.x, y: this.y,
              vx: Math.cos(a) * 90, vy: Math.sin(a) * 90,
              r: 7, damage: 1, life: 5, color: '#ff5a8a', scale: 1.15,
              homing: p ? { target: p, rate: 120 } : null,
            });
          }
          world.audio.playSfx('boss_roar', { vol: 0.5, pitch: 1.2 });
        }
        if (this.stateTime > 1.2) { this._casted = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'sweep': {
        this._hover(dt, world, this.hoverX, this.hoverY, 50);
        if (p) this.facing = sign(p.x - this.x) || this.facing;
        const shots = 7;
        if (this._sweepI == null) this._sweepI = 0;
        if (this._sweepI < shots && this.stateTime > 0.25 + this._sweepI * 0.09) {
          const t = this._sweepI / (shots - 1);
          const a = -0.5 + t * (Math.PI + 1.0);
          const dir = this.facing >= 0 ? 1 : -1;
          const ang = this.facing >= 0 ? (Math.PI - a) : a;
          this._shot(world, {
            kind: 'orb', x: this.x, y: this.y - 4,
            vx: Math.cos(ang) * dir * 240, vy: Math.sin(ang) * 220,
            r: 6, damage: 1, life: 3, color: '#ff5a8a', scale: 1.05,
          });
          world.audio.playSfx('bolt', { vol: 0.28, pitch: 1.5, throttle: 40 });
          this._sweepI++;
        }
        if (this.stateTime > 1.15) { this._sweepI = null; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        this._hover(dt, world, this.x, this.hoverY, 46);
        if (this.stateTime > 0.5) { this.state = 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  _radialBurst(world, p, n, sp) {
    const base = p ? Math.atan2(p.y - this.y, p.x - this.x) : 0;
    for (let i = 0; i < n; i++) {
      const a = base + (i / n) * Math.PI * 2;
      this._shot(world, {
        kind: 'orb', x: this.x, y: this.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: 6, damage: 1, life: 3.2, color: this.phase >= 2 ? '#ff5a8a' : '#c9a6ff', scale: 1.05,
      });
    }
    world.audio.playSfx('nova', { vol: 0.4, pitch: 1.3 });
    world.particles.emit('shadow', this.x, this.y, { count: 16 });
  }


  /* ------------------------------------------------------ region boss AI */
  _thinkRegion(dt, world, p) {
    this.enraged = this.phase >= 3;
    if (this._summonCd > 0) this._summonCd -= dt;
    switch (this.pattern) {
      case 'spinner': return this._thinkSpinner(dt, world, p);
      case 'leaper': return this._thinkLeaper(dt, world, p);
      case 'caster': return this._thinkCaster(dt, world, p);
      case 'summoner': return this._thinkSummoner(dt, world, p);
      case 'sniper': return this._thinkSniper(dt, world, p);
      case 'charger':
      default: return this._thinkCharger(dt, world, p);
    }
  }

  _facePlayer(p) {
    if (p && Math.abs(p.x - this.x) > 4) this.facing = sign(p.x - this.x) || this.facing;
  }

  _waves(world, speed = 300, yOff = -6) {
    for (const s of [-1, 1]) {
      this._shot(world, {
        kind: 'wave', x: this.x + s * 22, y: this.y + this.h / 2 + yOff,
        vx: s * speed, vy: 0, r: 12, damage: 1, color: this.K.deathColor,
        life: 1.1, scale: 1.35,
      });
    }
  }

  _thinkCharger(dt, world, p) {
    const dist = p ? Math.abs(p.x - this.x) : 999;
    switch (this.state) {
      case 'walk': {
        this._facePlayer(p);
        this.vx = approach(this.vx, this.facing * (46 + this.phase * 8), 260 * dt);
        this._ground(dt, world);
        this.atkTimer += dt;
        if (this.phase >= 2 && this.rockCd <= 0 && dist > 90) this._throwRock(world, p);
        if (this.atkTimer > this.attackGap && dist < 300) {
          this.state = 'telegraph'; this.stateTime = 0;
          world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 8 });
          world.audio.playSfx('boss_roar', { vol: 0.45, pitch: 1.1 });
        }
        break;
      }
      case 'telegraph': {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.45) {
          this.state = 'charge'; this.stateTime = 0;
          this.vx = this.facing * (270 + this.phase * 35);
        }
        break;
      }
      case 'charge': {
        this.vx = approach(this.vx, this.facing * (270 + this.phase * 35), 1000 * dt);
        const res = this._ground(dt, world);
        world.particles.emit('dust', this.x, this.y + this.h / 2, { count: 2, speedScale: 0.6 });
        if (res.hitX || this.stateTime > 1.05) {
          world.cam.addTrauma(0.45);
          if (this.phase >= 3 && this.stateTime <= 1.05) this._waves(world, 280);
          this.state = 'recover'; this.stateTime = 0; this.vx = 0;
        }
        break;
      }
      case 'recover':
      default: {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.65) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
        break;
      }
    }
  }

  _thinkSpinner(dt, world, p) {
    switch (this.state) {
      case 'walk': {
        this._facePlayer(p);
        this.vx = approach(this.vx, this.facing * 40, 240 * dt);
        this._ground(dt, world);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.state = 'telegraph'; this.stateTime = 0;
          this._spinDir = this.facing;
          world.audio.playSfx('boss_roar', { vol: 0.45, pitch: 1.25 });
        }
        break;
      }
      case 'telegraph': {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.4) { this.state = 'spin'; this.stateTime = 0; }
        break;
      }
      case 'spin': {
        // Ricochet across the arena; phase 3 adds a second pass + waves.
        this.vx = this._spinDir * (300 + this.phase * 40);
        this.facing = this._spinDir;
        const res = this._ground(dt, world);
        world.particles.emit('spark', this.x, this.y, { count: 2, color: this.K.deathColor });
        const passes = this.phase >= 3 ? 2 : 1;
        if (res.hitX || this.x <= this.arena.left + 4 || this.x >= this.arena.right - 4) {
          this._spinDir *= -1;
          this.ringCount = (this.ringCount || 0) + 1;
          world.cam.addTrauma(0.35);
          if (this.phase >= 2) this._waves(world, 260);
          if (this.ringCount >= passes + 1) {
            this.ringCount = 0;
            this.state = 'recover'; this.stateTime = 0; this.vx = 0;
          }
        } else if (this.stateTime > 2.6) {
          this.ringCount = 0;
          this.state = 'recover'; this.stateTime = 0; this.vx = 0;
        }
        break;
      }
      case 'recover':
      default: {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.7) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
        break;
      }
    }
  }

  _thinkLeaper(dt, world, p) {
    switch (this.state) {
      case 'walk': {
        this._facePlayer(p);
        this.vx = approach(this.vx, this.facing * 44, 240 * dt);
        this._ground(dt, world);
        this.atkTimer += dt;
        if (this.phase >= 3 && this.rockCd <= 0) this._throwRock(world, p);
        if (this.atkTimer > this.attackGap && p) {
          this.state = 'telegraph'; this.stateTime = 0;
          this._leapsLeft = this.phase >= 2 ? 2 : 1;
        }
        break;
      }
      case 'telegraph': {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.42 && p) {
          const dx = clamp(p.x - this.x, -230, 230);
          this.vx = dx * 1.55;
          this.vy = -470;
          this.facing = sign(dx) || this.facing;
          this.state = 'leap'; this.stateTime = 0;
          world.audio.playSfx('dash', { vol: 0.6, pitch: 0.7 });
        }
        break;
      }
      case 'leap': {
        const res = this._ground(dt, world);
        if ((res.onGround && this.stateTime > 0.25) || this.stateTime > 1.6) {
          world.cam.addTrauma(0.7);
          world.audio.playSfx('boss_roar', { vol: 0.7, pitch: 1.05 });
          world.particles.emit('explode', this.x, this.y + this.h / 2, { count: 16, color: this.K.deathColor });
          this._waves(world, 300);
          if (this.phase >= 3) this._waves(world, 210, -34);
          this._leapsLeft -= 1;
          if (this._leapsLeft > 0 && p) { this.state = 'telegraph'; this.stateTime = 0; }
          else { this.state = 'recover'; this.stateTime = 0; this.vx = 0; }
        }
        break;
      }
      case 'recover':
      default: {
        this.vx = approach(this.vx, 0, 600 * dt);
        this._ground(dt, world);
        if (this.stateTime > 0.65) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
        break;
      }
    }
  }

  _thinkCaster(dt, world, p) {
    switch (this.state) {
      case 'idle': {
        const tx = p ? clamp(p.x - this.facing * 120, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        this._facePlayer(p);
        this._hover(dt, world, this.hoverX, this.hoverY, 76);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.atkTimer = 0;
          this.stateTime = 0;
          const r = Math.random();
          if (this.phase >= 2 && r < 0.35) this.state = 'blink';
          else if (this.phase >= 3 && r < 0.6) this.state = 'spiral';
          else this.state = 'cast';
          this._casted = false;
          this.ringCount = 0;
        }
        break;
      }
      case 'cast': {
        this._hover(dt, world, this.hoverX, this.hoverY, 44);
        if (this.stateTime > 0.42 && !this._casted) {
          this._casted = true;
          this._radialBurst(world, p, 8 + this.phase * 3, 160 + this.phase * 14);
          if (this.phase >= 2 && p) {
            for (let i = 0; i < 3; i++) {
              const a = Math.atan2(p.y - this.y, p.x - this.x) + (i - 1) * 0.5;
              this._shot(world, {
                kind: 'orb', x: this.x, y: this.y, vx: Math.cos(a) * 105, vy: Math.sin(a) * 105,
                r: 7, damage: 1, life: 5, color: this.K.deathColor, scale: 1.1,
                homing: { target: p, rate: 115 },
              });
            }
          }
        }
        if (this.stateTime > 0.95) { this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'spiral': {
        this._hover(dt, world, this.hoverX, this.hoverY, 40);
        const shots = 14;
        if (this.ringCount < shots && this.stateTime > this.ringCount * 0.07) {
          const a = this.ringCount * 0.55;
          this._shot(world, {
            kind: 'orb', x: this.x, y: this.y, vx: Math.cos(a) * 175, vy: Math.sin(a) * 175,
            r: 6, damage: 1, life: 3.4, color: this.K.deathColor, scale: 1.05,
          });
          this.ringCount++;
        }
        if (this.stateTime > shots * 0.07 + 0.3) { this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'blink': {
        if (this.stateTime < 0.28) {
          world.particles.emit('shadow', this.x, this.y, { count: 3 });
        } else if (!this._blinked) {
          this._blinked = true;
          world.particles.emit('shadow', this.x, this.y, { count: 16 });
          const side = p && p.x > this.x ? this.arena.left : this.arena.right;
          this.x = clamp(side + (side === this.arena.left ? 90 : -90), this.arena.left, this.arena.right);
          this.y = this.hoverY;
          this._facePlayer(p);
          world.particles.emit('nova', this.x, this.y, { count: 14, color: this.K.deathColor });
          world.audio.playSfx('dash', { vol: 0.5, pitch: 1.3 });
        }
        if (this.stateTime > 0.55) { this._blinked = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        this._hover(dt, world, this.x, this.hoverY, 50);
        if (this.stateTime > 0.5) { this.state = 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  _thinkSummoner(dt, world, p) {
    const move = (d) => {
      if (this.grounded) {
        this._facePlayer(p);
        this.vx = approach(this.vx, this.facing * 36, 220 * d);
        this._ground(d, world);
      } else {
        const tx = p ? clamp(p.x - this.facing * 130, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        this._facePlayer(p);
        this._hover(d, world, this.hoverX, this.hoverY, 70);
      }
    };
    switch (this.state) {
      case 'idle':
      case 'walk': {
        move(dt);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.atkTimer = 0;
          this.stateTime = 0;
          this._casted = false;
          const alive = (world.enemies || []).filter((e) => !e.dead && e.summonedBy === this.uid).length;
          this.state = (this._summonCd <= 0 && alive < 2 + this.phase) ? 'summon' : 'cast';
        }
        break;
      }
      case 'summon': {
        if (this.grounded) { this.vx = approach(this.vx, 0, 500 * dt); this._ground(dt, world); }
        else this._hover(dt, world, this.x, this.hoverY, 40);
        if (this.stateTime > 0.5 && !this._casted) {
          this._casted = true;
          this._summonCd = this.phase >= 3 ? 5.5 : 7.5;
          const n = this.phase >= 3 ? 3 : 2;
          for (let i = 0; i < n; i++) {
            if (typeof world.spawnRegionMinion === 'function') world.spawnRegionMinion(this, i);
          }
          world.particles.emit('nova', this.x, this.y, { count: 26, color: this.K.deathColor });
          world.audio.playSfx('boss_roar', { vol: 0.7, pitch: 0.9 });
          world.cam.addTrauma(0.3);
        }
        if (this.stateTime > 1.0) { this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'cast': {
        move(dt);
        if (this.stateTime > 0.42 && !this._casted) {
          this._casted = true;
          if (this.grounded) this._waves(world, 290);
          else this._radialBurst(world, p, 7 + this.phase * 2, 155 + this.phase * 12);
        }
        if (this.stateTime > 0.9) { this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        move(dt);
        if (this.stateTime > 0.55) { this.state = this.grounded ? 'walk' : 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  _thinkSniper(dt, world, p) {
    switch (this.state) {
      case 'idle': {
        const tx = p ? clamp(p.x - this.facing * 170, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        this._facePlayer(p);
        this._hover(dt, world, this.hoverX, this.hoverY - 26, 82);
        this.atkTimer += dt;
        if (this.atkTimer > this.attackGap) {
          this.atkTimer = 0;
          this.state = 'snipe'; this.stateTime = 0;
          this.ringCount = 0;
          this._snipeAim = p ? { x: p.x, y: p.y - 4 } : null;
          world.audio.playSfx('ui_move', { vol: 0.4, pitch: 1.6 });
        }
        break;
      }
      case 'snipe': {
        this._hover(dt, world, this.hoverX, this.hoverY - 26, 36);
        // Telegraph: track the player briefly, then fire a fast burst.
        if (this.stateTime < 0.55 && p) this._snipeAim = { x: p.x, y: p.y - 4 };
        const shots = this.phase >= 3 ? 5 : this.phase >= 2 ? 4 : 3;
        if (this.stateTime >= 0.7 && this.ringCount < shots
            && this.stateTime > 0.7 + this.ringCount * 0.16 && this._snipeAim) {
          const dx = this._snipeAim.x - this.x, dy = this._snipeAim.y - this.y;
          const d = Math.hypot(dx, dy) || 1;
          const sp = 330;
          this._shot(world, {
            kind: 'shard', x: this.x + this.facing * 14, y: this.y - 4,
            vx: (dx / d) * sp, vy: (dy / d) * sp, r: 5, damage: 1,
            color: this.K.deathColor, life: 2.2, scale: 1.1,
          });
          world.audio.playSfx('bolt', { vol: 0.4, pitch: 1.5, throttle: 60 });
          this.ringCount++;
        }
        if (this.stateTime > 0.7 + shots * 0.16 + 0.35) {
          this._snipeAim = null;
          this.state = this.phase >= 2 && Math.random() < 0.4 ? 'blink' : 'recover';
          this.stateTime = 0;
        }
        break;
      }
      case 'blink': {
        if (this.stateTime < 0.25) {
          world.particles.emit('shadow', this.x, this.y, { count: 3 });
        } else if (!this._blinked) {
          this._blinked = true;
          const side = p && p.x > this.x ? this.arena.left : this.arena.right;
          this.x = clamp(side + (side === this.arena.left ? 80 : -80), this.arena.left, this.arena.right);
          this.y = this.hoverY - 26;
          this._facePlayer(p);
          world.particles.emit('nova', this.x, this.y, { count: 12, color: this.K.deathColor });
        }
        if (this.stateTime > 0.5) { this._blinked = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        this._hover(dt, world, this.x, this.hoverY - 26, 52);
        if (this.stateTime > 0.5) { this.state = 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  /* ------------------------------------------------------- movement helpers */

  _ground(dt, world) {
    this.vy = Math.min(this.vy + GRAVITY * dt, MAX_FALL);
    const res = world.map.moveAndCollide(this, this.vx * dt, this.vy * dt, { platforms: true });
    if (res.hitX) this.vx = 0;
    if (res.hitY) this.vy = 0;
    this.onGround = !!res.onGround;
    this.x = clamp(this.x, this.arena.left, this.arena.right);
    return res;
  }

  _hover(dt, world, tx, ty, speed) {
    this.vx = approach(this.vx, clamp((tx - this.x) * 2.2, -speed, speed), 500 * dt);
    this.x += this.vx * dt;
    const bob = Math.sin(world.time * 1.6 + this.uid) * 6;
    const wantY = ty + bob;
    this.vy = approach(this.vy, clamp((wantY - this.y) * 2.4, -speed, speed), 500 * dt);
    this.y += this.vy * dt;
    this.x = clamp(this.x, this.arena.left, this.arena.right);
  }

  _contact(world, p) {
    if (!p || p.dead || this.dead || this.touchCd > 0) return;
    if (p.invuln || p.iframes > 0) return;
    if (!overlap(this, p)) return;
    const dir = sign(p.x - this.x) || 1;
    const dmg = (this.state === 'charge' || this.state === 'spin' || this.state === 'leap') ? this.chargeDmg : this.contactDmg;
    const applied = world.hurtPlayer(dmg, dir);
    this.touchCd = applied ? 0.9 : 0.3;
  }

  _shot(world, cfg) {
    return world.shots.spawn(Object.assign(
      { friendly: false, damage: 1, life: 2.6, scale: 1, spin: 0 }, cfg,
    ));
  }
}

/** Create the boss for a stage, if that stage has one. */
export function spawnBossForStage(biomeId, info) {
  const id = BOSS_FOR_STAGE[biomeId];
  if (!id) return null;
  return new Boss(id, info);
}

function overlap(a, b) {
  return Math.abs(a.x - b.x) * 2 < (a.w + b.w) && Math.abs(a.y - b.y) * 2 < (a.h + b.h);
}

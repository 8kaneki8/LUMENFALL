/**
 * LUMENFALL :: scenes/play.js
 * The gameplay scene. PlayScene owns the lifetime of one stage: it builds the
 * tile grid, the parallax backdrop, the camera, every entity, and the object
 * layer (props, caches, checkpoints, moving platforms, hazards, dark zones,
 * the ability orb and the exit portal).
 *
 * PlayScene *is* the `world` context object that every entity reads. Keeping it
 * in one place means there is exactly one authority for damage routing, event
 * dispatch, hit-stop and level progression.
 *
 * Flow:  intro → play → (bossIntro → play) → victory
 *                         ↘ dead → (respawn) ↗
 */

import {
  clamp, clamp01, lerp, damp, approach, sign, TAU, formatTime, easeInOutSine, easeOutCubic,
} from '../core/util.js';
import { TileMap, TILE } from '../world/tilemap.js';
import { parseLevel } from '../world/levels.js';
import { Backdrop, getBiome } from '../render/parallax.js';
import { Camera } from '../core/camera.js';
import { Particles } from '../core/particles.js';
import { ProjectileSystem } from '../entities/projectiles.js';
import { Player, PLAYER } from '../entities/player.js';
import { spawnEnemies } from '../entities/enemies.js';
import { spawnBossForStage, BOSSES } from '../entities/bosses.js';
import * as Art from '../render/art.js';
import { UI, text, panel, bar, roundRect, keycap, title } from '../ui/ui.js';

const VW = 640;
const VH = 360;

/** Ability order used by the HUD strip. */
const ABILITY_ORDER = ['bolt', 'dash', 'wings', 'nova', 'glide'];

export class PlayScene {
  /**
   * @param {object} game shared shell { ctx, input, audio, save, go, ... }
   */
  constructor(game) {
    this.game = game;
    this.ctx = game.ctx;
    this.input = game.input;
    this.audio = game.audio;
    this.save = game.save;

    this.map = null;
    this.backdrop = null;
    this.cam = new Camera(VW, VH);
    this.particles = new Particles();
    this.shots = new ProjectileSystem();
    this.player = null;
    this.enemies = [];
    this.boss = null;
    this.lights = [];
    this.updrafts = [];
    this.windZones = [];
    this.saws = [];

    this.t = 0;            // visual clock (unscaled)
    this.time = 0;         // world gameplay clock (read by entities)
    this.state = 'intro';
    this.stateT = 0;
    this.hitStopT = 0;
    this.landKick = true;

    this.level = null;
    this.index = 0;
    this.props = [];
    this.caches = [];
    this.checkpoints = [];
    this.orb = null;
    this.portal = null;
    this.darkZones = [];
    this.bossTrigger = null;

    this.darkness = 0;
    this.checkpointIndex = -1;
    this.bossDefeated = false;
    this.bossSpawned = false;
    this.camBoundsOverride = null;

    this.stageTime = 0;
    this.stageDamage = 0;
    this.stageMotes = 0;
    this.stageSecrets = 0;
    this.deaths = 0;
    this.kills = { dash: 0, bolt: 0, nova: 0, total: 0 };
    this.banner = null;
    this.hintT = 0;

    this.pause = null;
    this.results = null;
    this.mapOpen = false;

    this._fade = 0;
  }

  // Always read the current profile object; SaveManager.load() replaces it.
  get settings() { return this.save.settings; }

  /* ================================================================== enter */
  enter(params = {}) {
    this.index = clamp(params.index ?? 0, 0, this.save.data ? 4 : 4);
    this.mapOpen = false;
    this.checkpointIndex = params.checkpoint ?? -1;
    this._build();

    this.cam.setBounds(this.map.bounds);
    this.cam.snapTo(this.player.x, this.player.y);
    this.cam.zoom = 1;
    this.cam.targetZoom = 1;
    this.cam.shakeMax = 14 * (this.settings.shake ?? 0.8);
    this.cam.flashScreen = (color, strength, decay) => {
      if (this.settings.flashes === false || this.settings.reducedFlashes) return;
      Camera.prototype.flashScreen.call(this.cam, color, strength, decay);
    };

    this.audio.playTheme(this.biome.music, { fade: 0.6 });
    this.audio.playAmbience(this.biome.ambient);
    this.audio.setIntensity(0);

    this.state = 'intro';
    this.stateT = 0;
    this.hintT = 8.5;
    this._fade = 0;
  }

  exit() {
    this.audio.stopAmbience();
    this.audio.setIntensity(0);
  }

  /* ================================================================== build */
  _build() {
    // Stage-scoped values must not leak when a stage is entered or rebuilt.
    this.t = 0;
    this.time = 0;
    this.stageTime = 0;
    this.stageDamage = 0;
    this.stageMotes = 0;
    this.stageSecrets = 0;
    this.deaths = 0;
    this.kills = { dash: 0, bolt: 0, nova: 0, total: 0 };
    this.results = null;
    this.banner = null;
    this.hitStopT = 0;

    const def = this.game.levels[this.index];
    const parsed = parseLevel(def);
    this.level = parsed;
    this.def = def;
    this.biome = getBiome(def.biome);

    this.map = new TileMap(parsed.rows, { biome: def.biome });
    this.map.biome = def.biome;
    this.backdrop = new Backdrop(def.biome, {
      seed: def.index * 613 + 7,
      worldWidth: parsed.pixelWidth,
    });

    this.particles.clear();
    this.shots.clear();
    this.cam.trauma = 0;

    // --- player
    const spawn = (this.checkpointIndex >= 0 && parsed.checkpointSpawns[this.checkpointIndex])
      ? parsed.checkpointSpawns[this.checkpointIndex]
      : parsed.spawns.player;
    this.spawnPoint = { x: spawn.x, y: spawn.y };
    this.player = new Player({ x: spawn.x, y: spawn.y }, {
      abilities: this.save.progress.abilities.slice(),
    });

    // --- enemies
    this.enemies = spawnEnemies(parsed.enemies);

    // --- object layer
    this.props = parsed.props;
    this.caches = parsed.caches;
    this.checkpoints = parsed.checkpointSpawns.map((c, i) => ({ ...c, index: i, lit: false }));
    if (this.checkpointIndex >= 0 && this.checkpoints[this.checkpointIndex]) {
      this.checkpoints[this.checkpointIndex].lit = true;
    }
    this.orb = parsed.abilityOrb;
    if (this.orb && this.save.hasAbility(this.orb.icon)) this.orb.taken = true;
    this.portal = parsed.portal ? { ...parsed.portal } : null;
    this.darkZones = parsed.darkZones;
    this.bossTrigger = parsed.bossTrigger;
    this.boss = null;
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.camBoundsOverride = null;

    this.updrafts = parsed.objects.updrafts || [];
    this.windZones = parsed.objects.windZones || [];
    this.saws = (parsed.objects.saws || []).map((s) => ({
      ...s, baseX: s.x, baseY: s.y, x: s.x, y: s.y, dx: 0, dy: 0,
    }));
    this.platforms = (parsed.objects.platforms || []).map((p) => ({
      ...p, baseX: p.x, baseY: p.y, dx: 0, dy: 0, cx: p.x, cy: p.y,
    }));

    // Opening flourish.
    this.particles.emit('motes', this.player.x, this.player.y - 4, { count: 16 });

    // The exit portal stays inert until its condition is met.
    if (this.portal) this.portal.active = !def.bossId;
  }

  /* ================================================================ objects */

  /** Advance moving platforms and saws; store their per-frame delta for carry. */
  _moveObjects(dt) {
    for (const p of this.platforms) {
      const off = Math.sin(this.time * Math.PI * 2 * p.speed + (p.phase || 0)) * p.range;
      const nx = p.axis === 'x' ? p.baseX + off : p.baseX;
      const ny = p.axis === 'y' ? p.baseY + off : p.baseY;
      p.dx = nx - p.cx; p.dy = ny - p.cy;
      p.cx = nx; p.cy = ny;
      p.x = nx - 0; p.y = ny - 0;
    }
    for (const s of this.saws) {
      const path = s.path || {};
      const off = path.range ? Math.sin(this.time * Math.PI * 2 * (path.speed || 0.5) + (path.phase || 0)) * path.range : 0;
      s.x = path.axis === 'y' ? s.baseX : s.baseX + off;
      s.y = path.axis === 'y' ? s.baseY + off : s.baseY;
    }
  }

  /** Ride moving platforms: carry the player, then land them on any they touch. */
  _resolvePlatforms() {
    const pl = this.player;
    // Carry: if the player's feet are resting on a platform, inherit its motion.
    if (pl.riding) {
      const p = pl.riding;
      pl.x += p.dx;
      pl.y += p.dy;
    }
    pl.riding = null;
    const pb = pl.box;
    for (const p of this.platforms) {
      const left = p.cx - p.w / 2, right = p.cx + p.w / 2;
      const top = p.cy - p.h / 2, bottom = p.cy + p.h / 2;
      if (pb.x + pb.w <= left || pb.x >= right) continue;
      const feet = pb.y + pb.h;
      if (feet >= top - 2 && feet <= top + p.h * 0.6 && pl.vy >= -1) {
        pl.y = top - pl.h / 2 - 0.01;
        if (pl.vy > 0) pl.vy = 0;
        pl.onGround = true;
        pl.coyote = PLAYER.COYOTE;
        pl.riding = p;
      } else if (pb.y < bottom && pb.y + pb.h > top && pb.x < right && pb.x + pb.w > left) {
        // Side/bottom contact: push out horizontally.
        if (pl.x < p.cx) pl.x = left - pl.w / 2 - 0.01;
        else pl.x = right + pl.w / 2 + 0.01;
      }
    }
  }

  /* ============================================================== progression */

  /** True when the exit condition for this stage is satisfied. */
  _objectiveMet() {
    if (this.def.bossId) return this.bossDefeated;
    return true;
  }

  _complete() {
    if (this.state === 'victory') return;
    this.state = 'victory';
    this.stateT = 0;
    const def = this.def;
    const timeMs = Math.round(this.stageTime * 1000);
    const r = {
      stageId: def.id, index: def.index, timeMs,
      motes: this.stageMotes, secrets: this.stageSecrets,
      secretsTotal: def.secrets || 0, damageTaken: this.stageDamage,
      dashKills: this.kills.dash, boltKills: this.kills.bolt,
      enemiesSlain: this.kills.total, bossDefeated: this.bossDefeated,
      bossId: def.bossId || null, parMs: def.parMs, assist: !!this.settings.assistMode,
    };
    const earnedA = this.save.completeStage(r);
    const earnedB = this.save.recordCombat({
      dashKills: this.kills.dash, boltKills: this.kills.bolt, enemiesSlain: this.kills.total,
      damageTaken: this.stageDamage, jumps: this.player.stats.jumps, motes: this.stageMotes,
      deaths: this.deaths, playTimeMs: timeMs, bossId: this.bossDefeated ? def.bossId : null,
    });
    const earned = [...new Set([...earnedA, ...earnedB])];
    this.results = { r, earned, nextIndex: def.index + 1, hasNext: def.index + 1 < this.game.levels.length };
    this.save.clearCheckpoint();
    this.audio.playTheme('victory', { fade: 0.4 });
    this.audio.playSfx('victory', { vol: 0.9 });
    this.audio.setIntensity(0.2);
    this.cam.flashScreen('#fff6dc', 0.5, 1.6);
    this.cam.addTrauma(0.5);
    this.particles.emit('nova', this.player.x, this.player.y, { count: 50, speedScale: 1.3 });
  }

  _respawn() {
    const p = this.spawnPoint;
    this.player.respawn(p.x, p.y);
    for (const e of this.enemies) e.reset();
    if (this.boss && !this.bossDefeated) {
      // A boss fight is all-or-nothing: rewind the encounter.
      this.boss.reset();
    }
    this.shots.clear();
    this.particles.clear();
    this.map.resetCrumble();
    this.cam.snapTo(this.player.x, this.player.y);
    this.cam.setBounds(this.camBoundsOverride || this.map.bounds);
    this.state = 'play';
    this.stateT = 0;
    this.audio.playTheme(this.biome.music, { fade: 0.6 });
    this.audio.setIntensity(this.boss ? 1 : 0);
    this.stageDamage = Math.max(this.stageDamage, this.stageDamage);
  }

  /* ============================================================= world hooks */

  isInDark(x, y) {
    for (const z of this.darkZones) {
      if (x > z.x && x < z.x + z.w && y > z.y && y < z.y + z.h) return true;
    }
    return false;
  }

  hitStop(sec) { this.hitStopT = Math.max(this.hitStopT, sec); }

  onEvent(name, data) {
    if (name === 'damage') {
      this.stageDamage += data && data.dmg ? data.dmg : 1;
      this.statsDamage = (this.statsDamage || 0) + 1;
    }
  }

  hurtPlayer(dmg, dir) {
    return this.player.hurt(dmg, dir, this);
  }

  damageEnemy(e, dmg, opts = {}) {
    const src = opts.source || 'bolt';
    const killed = e.hurt(dmg, opts, this);
    if (killed) {
      this.kills.total++;
      if (src === 'dash') this.kills.dash++;
      else if (src === 'bolt') this.kills.bolt++;
      else if (src === 'nova') this.kills.nova++;
    }
    return killed;
  }

  damageBoss(dmg, opts = {}) {
    if (!this.boss) return false;
    return this.boss.hurt(dmg, opts, this);
  }

  onEnemyKilled() { /* telemetry already folded in damageEnemy */ }

  onPlayerDeath() {
    this.state = 'dead';
    this.stateT = 0;
    this.deaths++;
    this.audio.playSfx('defeat', { vol: 0.8 });
    this.audio.setIntensity(0);
  }

  onBossDefeated(boss) {
    this.bossDefeated = true;
    this.camBoundsOverride = null;
    this.cam.setBounds(this.map.bounds);
    this.cam.setZoom(1);
    // Boss stages have no authored portal: open one where the boss fell.
    if (!this.portal) {
      this.portal = { x: boss.x, y: boss.y - 10, active: true };
    } else {
      this.portal.active = true;
    }
    this.save.setCheckpoint(this.def.id, Math.max(0, this.checkpoints.length - 1));
    this.banner = { text: 'The way opens', t: 0, dur: 2.6 };
  }

  /* ================================================================ update */
  update(rawDt) {
    this.t += rawDt;
    this.stateT += rawDt;
    this.cam.shakeMax = 14 * (this.settings.shake ?? 0.8);

    if (this.state === 'paused') { this._updatePause(rawDt); return; }
    if (this.state === 'intro') { this._updateIntro(rawDt); return; }
    if (this.state === 'bossIntro') { this._updateBossIntro(rawDt); return; }
    if (this.state === 'victory') { this._updateVictory(rawDt); return; }
    if (this.state === 'dead') { this._updateDead(rawDt); return; }

    // ---- gameplay clock (respects hit-stop)
    if (this.hitStopT > 0) this.hitStopT -= rawDt;
    const dt = this.hitStopT > 0 ? rawDt * 0.14 : rawDt;
    this.time += dt;
    this.stageTime += dt;
    if (this.hintT > 0) this.hintT -= dt;
    if (this.banner) { this.banner.t += rawDt; if (this.banner.t > this.banner.dur) this.banner = null; }

    if (this.input.justPressed('PAUSE')) { this._openPause(); return; }
    if (this.input.justPressed('MAP')) this.mapOpen = !this.mapOpen;

    // ---- objects
    this._moveObjects(dt);
    this.backdrop.update(dt, this.cam);
    this.particles.ambientTick(dt, this.biome, this.cam);

    // ---- player
    this._resolvePlatforms();
    this.player.update(dt, this);
    // A missed jump or a broken bridge must never leave the player stranded
    // below the camera/world. Route a fall out of the level through the normal
    // death + checkpoint respawn flow instead of allowing an endless fall.
    if (!this.player.dead && this.player.y > this.map.pxH + this.player.h * 2) {
      this.player.dead = true;
      this.player.deadTime = 0;
      this.player.setState('dead');
      this.onPlayerDeath();
      return;
    }
    this._consumeAttack();

    // ---- enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead && e.deadTime > 2.4) { this.enemies.splice(i, 1); continue; }
      e.update(dt, this);
    }

    // ---- boss
    if (this.boss) {
      this.boss.update(dt, this);
      if (this.boss.dead && this.boss.deadTime > 3.4) this.boss = null;
    }

    // ---- projectiles + crumble
    this.shots.update(dt, this);
    this.map.update(dt, (cx, cy) => {
      this.particles.emit('shards', cx * TILE + TILE / 2, cy * TILE + TILE / 2, { count: 5 });
      this.audio.playSfx('land', { vol: 0.25, pitch: 1.4, throttle: 90 });
    });

    // ---- interactive objects
    this._updateProps(dt);
    this._updateBossTrigger();

    // ---- darkness & lighting
    const inDark = this.isInDark(this.player.x, this.player.y);
    this.darkness = damp(this.darkness, inDark ? 1 : 0, 3.4, rawDt);

    // ---- camera
    this._updateCamera(rawDt);

    // ---- fx + audio ducking
    this.particles.update(rawDt);
    const combat = this._combatLevel();
    this.audio.setIntensity(Math.max(this.boss ? 0.9 : 0, combat));

    // ---- particles trail from the player when sprinting
    if (this.player.onGround && Math.abs(this.player.vx) > 96 && Math.random() < 0.3) {
      this.particles.emit('dust', this.player.x, this.player.y + this.player.h / 2, { count: 1, speedScale: 0.6 });
    }
  }

  _consumeAttack() {
    const a = this.player.pendingAttack;
    if (!a) return;
    this.player.pendingAttack = null;
    this.shots.spawn({
      kind: 'bolt', x: a.x, y: a.y, vx: a.vx, vy: a.vy,
      r: 5, damage: PLAYER.BOLT_DMG, friendly: true, umbra: a.umbra,
      life: 1.7, scale: 1.1, spin: 0,
    });
  }

  _combatLevel() {
    let near = 0;
    for (const e of this.enemies) {
      if (e.dead || e.aggro < 0.5) continue;
      const d = Math.hypot(e.x - this.player.x, e.y - this.player.y);
      if (d < 260) near = Math.max(near, 1 - d / 260);
    }
    return clamp01(near * 0.85);
  }

  _updateProps(dt) {
    const p = this.player;
    this.lights.length = 0;

    // Motes
    for (const m of this.props) {
      if (m.kind !== 'mote' || m.taken) continue;
      const dx = m.x - p.x, dy = (m.y + Math.sin(this.t * 3 + m.seed * 6) * 2.4) - p.y;
      if (dx * dx + dy * dy < 17 * 17) {
        m.taken = true;
        this.stageMotes++;
        this.player.addEmber(0.02);
        this.audio.playSfx('mote', { vol: 0.4, pitch: 1 + (this.stageMotes % 5) * 0.05, throttle: 18 });
        this.particles.emit('motes', m.x, m.y, { count: 6 });
      }
    }

    // Bloom lights (restore Ember)
    let litByBloom = false;
    for (const b of this.props) {
      if (b.kind !== 'bloom') continue;
      const d = Math.hypot(b.x - p.x, (b.y - 8) - p.y);
      const near = d < 70;
      b.open01 = damp(b.open01 ?? 1, near ? 1 : 0.7, 3, dt);
      this.lights.push({ x: b.x, y: b.y - 8, r: 50 + b.open01 * 16 });
      if (near) litByBloom = true;
    }
    void litByBloom;

    // Heal fonts
    for (const h of this.props) {
      if (h.kind !== 'heal' || h.used) continue;
      if (Math.hypot(h.x - p.x, h.y - p.y) < 18) {
        h.used = true;
        this.player.heal(1);
        this.audio.playSfx('heal', { vol: 0.7 });
        this.particles.emit('heal', h.x, h.y, { count: 16 });
        this.banner = { text: 'Ember restored', t: 0, dur: 1.6 };
      }
    }

    // Caches (hidden secrets)
    for (const c of this.caches) {
      if (c.opened) continue;
      if (Math.hypot(c.x - p.x, c.y - p.y) < 20) {
        c.opened = true;
        this.stageSecrets++;
        this.player.addEmber(0.5);
        this.audio.playSfx('secret', { vol: 0.85 });
        this.cam.flashScreen('#ffd79a', 0.22, 2.4);
        this.particles.emit('motes', c.x, c.y - 6, { count: 22 });
        this.banner = { text: 'Hidden cache found', t: 0, dur: 2.2 };
        this.save.addMotes(5);
      }
    }

    // Checkpoints
    for (const c of this.checkpoints) {
      this.lights.push({ x: c.x, y: c.y - 26, r: c.lit ? 56 : 20 });
      if (!c.lit && Math.abs(c.x - p.x) < 16 && Math.abs(c.y - p.y) < 26) {
        c.lit = true;
        this.checkpointIndex = c.index;
        this.spawnPoint = { x: c.x, y: c.y };
        this.save.setCheckpoint(this.def.id, c.index);
        this.audio.playSfx('checkpoint', { vol: 0.8 });
        this.particles.emit('ember', c.x, c.y - 26, { count: 20 });
        this.cam.addTrauma(0.12);
        this.banner = { text: 'Ember lit', t: 0, dur: 1.8 };
      }
    }

    // Ability chests unlock once, then remain visible through their opening animation.
    if (this.orb && !this.orb.taken) {
      if (this.orb.opened) {
        this.orb.openT = (this.orb.openT || 0) + dt;
        if (this.orb.openT >= 0.78) this.orb.taken = true;
      } else {
        const bob = Math.sin(this.t * 1.8 + this.orb.seed * 4) * 3.4;
        if (Math.hypot(this.orb.x - p.x, (this.orb.y + bob) - p.y) < 24) {
          this.orb.opened = true;
          this.orb.openT = 0;
          const id = this.orb.icon;
          p.unlock(id);
          this.save.unlockAbility(id);
          this.audio.playSfx('unlock', { vol: 0.9 });
          this.audio.playSfx('achievement', { vol: 0.6, delay: 0.18 });
          this.cam.flashScreen('#ffe9a8', 0.4, 1.8);
          this.cam.addTrauma(0.3);
          this.particles.emit('nova', this.orb.x, this.orb.y, { count: 40, speedScale: 1.2 });
          const info = this.game.abilityInfo(id);
          this.banner = { text: info ? `${info.name} unlocked` : 'Power unlocked', t: 0, dur: 3.0, big: true };
        }
      }
    }

    // Portal
    if (this.portal) {
      this.portal.active = this._objectiveMet();
      this.lights.push({ x: this.portal.x, y: this.portal.y, r: this.portal.active ? 60 : 24 });
      if (this.portal.active && Math.hypot(this.portal.x - p.x, this.portal.y - p.y) < 26) {
        this._complete();
      }
    }
  }

  _updateBossTrigger() {
    if (!this.def.bossId || this.bossSpawned || !this.bossTrigger) return;
    if (this.player.x < this.bossTrigger.x - 170) return;
    this.bossSpawned = true;
    const K = BOSSES[this.def.bossId];
    const tx = this.bossTrigger.x;
    const col = Math.floor(tx / TILE);
    const groundY = this.map.surfaceY(col, Math.floor(this.bossTrigger.y / TILE) - 3);
    const pad = K.arenaPad;
    const arena = {
      left: clamp(tx - pad, 40, this.map.pxW - 40),
      right: clamp(tx + pad, 40, this.map.pxW - 40),
      groundY,
    };
    const by = K.grounded ? groundY - 42 : groundY - 92;
    this.boss = spawnBossForStage(this.def.biome, { x: tx, y: by, arena });
    if (!this.boss) { this.bossSpawned = false; return; }

    this.camBoundsOverride = {
      x: arena.left - 40, y: Math.max(-60, groundY - 250),
      w: (arena.right - arena.left) + 80, h: 320,
    };
    this.cam.setBounds(this.camBoundsOverride);
    this.state = 'bossIntro';
    this.stateT = 0;
    this.audio.playTheme('boss', { fade: 0.3 });
    this.audio.setIntensity(1);
    this.cam.setZoom(1.28);
    this.cam.addTrauma(0.3);
    this.cam.flashScreen('#ffb347', 0.3, 2.2);
  }

  _updateCamera(dt) {
    const cam = this.cam;
    if (this.state === 'bossIntro' || this.boss) {
      // Frame the arena, biased toward the player during the fight.
      const b = this.boss;
      const midX = b ? (b.x * 0.45 + this.player.x * 0.55) : this.player.x;
      const midY = b ? (b.y - 8) : this.player.y;
      cam.follow({ x: midX, y: midY, vx: 0, vy: 0 }, dt);
    } else {
      cam.follow(this.player, dt);
    }
    cam.update(dt);
  }

  /* ================================================================= states */

  _updateIntro(dt) {
    this.backdrop.update(dt, this.cam);
    this.particles.update(dt);
    this.cam.snapTo(this.player.x, this.player.y);
    this.cam.update(dt);
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP') ||
        this.input.justPressed('CANCEL') || this.input.justPressed('ATTACK')) {
      this.state = 'play'; this.stateT = 0;
    } else if (this.stateT > 2.6) {
      this.state = 'play'; this.stateT = 0;
    }
  }

  _updateBossIntro(dt) {
    this.backdrop.update(dt, this.cam);
    this.particles.update(dt);
    if (this.boss) this.boss.update(dt, this);
    this._updateCamera(dt);
    if (this.stateT > 2.3 || this.input.justPressed('CONFIRM')) {
      this.state = 'play'; this.stateT = 0;
      this.cam.setZoom(1);
    }
  }

  _updateDead(dt) {
    this.backdrop.update(dt, this.cam);
    this.particles.update(dt);
    this.player.update(dt, this);
    if (this.boss) this.boss.update(dt, this);
    this.cam.update(dt);
    this._fade = damp(this._fade, 1, 2.2, dt);
    if (this.stateT > 1.9) {
      this._fade = 0;
      this._respawn();
    }
  }

  _updateVictory(dt) {
    this.backdrop.update(dt, this.cam);
    this.particles.update(dt);
    this.cam.update(dt);
    this._fade = damp(this._fade, 0.35, 1.5, dt);
    if (this.stateT < 1.0) return;
    const nav = this.input.nav();
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP') || nav.y) {
      if (this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP')) {
        const r = this.results;
        if (r && r.hasNext) this.game.go('play', { index: r.nextIndex });
        else this.game.go('menu', { screen: 'victory' });
      }
    }
  }

  /* =================================================================== pause */
  _openPause() {
    this.state = 'paused';
    this.stateT = 0;
    this.pauseIndex = 0;
    this.pauseMode = 'root';
    this.audio.playSfx('ui_click', { vol: 0.5 });
  }

  _updatePause(dt) {
    const rows = this._pauseRows();
    const nav = this.input.nav();
    if (nav.y) {
      this.pauseIndex = (this.pauseIndex + nav.y + rows.length) % rows.length;
      this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });
    }
    const row = rows[this.pauseIndex];
    if (nav.x && row && row.kind === 'slider') this._adjustVolume(row.key, nav.x * 0.05);
    if (nav.x && row && row.kind === 'setting') row.adjust(nav.x);
    if (this.input.justPressed('PAUSE') || this.input.justPressed('CANCEL')) {
      this.audio.playSfx('ui_back', { vol: 0.5 });
      if (this.pauseMode === 'audio' || this.pauseMode === 'settings') { this.pauseMode = 'root'; this.pauseIndex = 0; return; }
      this.state = 'play';
      return;
    }
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP')) {
      if (row && typeof row.action === 'function') {
        this.audio.playSfx('ui_click', { vol: 0.6 });
        row.action();
      }
    }
    void dt;
  }

  _adjustVolume(key, d) {
    const v = clamp(Math.round((this.save.settings[key] + d) * 100) / 100, 0, 1);
    this.save.setSetting(key, v);
    this.audio.setVolume(key, v);
    this.audio.playSfx('ui_move', { vol: 0.3, throttle: 45 });
  }

  _pauseRows() {
    if (this.pauseMode === 'audio') return this._pauseAudioRows();
    if (this.pauseMode === 'settings') return this._pauseSettingsRows();
    return [
      { label: 'Resume', action: () => { this.state = 'play'; } },
      { label: 'Restart from Checkpoint', action: () => { this._respawn(); } },
      {
        label: 'Restart Stage', action: () => {
          this.checkpointIndex = -1; this._build();
          this.cam.setBounds(this.map.bounds);
          this.cam.snapTo(this.player.x, this.player.y);
          this.state = 'play'; this.stateT = 0;
          this.audio.playTheme(this.biome.music, { fade: 0.3 });
        },
      },
      { label: 'Settings', action: () => { this.pauseMode = 'audio'; this.pauseIndex = 0; } },
      { label: 'Gameplay Settings', action: () => { this.pauseMode = 'settings'; this.pauseIndex = 0; } },
      { label: 'Return to Map', action: () => { this.game.go('menu', { screen: 'map' }); } },
    ];
  }

  _pauseSettingsRows() {
    const toggle = (label, key) => ({ label, kind: 'setting', value: this.settings[key] ? 'On' : 'Off', adjust: () => this.save.setSetting(key, !this.settings[key]), action: () => this.save.setSetting(key, !this.settings[key]) });
    const difficulty = { label: 'Difficulty', kind: 'setting', value: ['Story', 'Normal', 'Hard'][clamp(this.settings.difficulty ?? 1, 0, 2)], adjust: (d) => this.save.setSetting('difficulty', clamp((this.settings.difficulty ?? 1) + d, 0, 2)), action: () => this.save.setSetting('difficulty', ((this.settings.difficulty ?? 1) + 1) % 3) };
    return [difficulty, toggle('Assist Mode', 'assistMode'), toggle('Reduced Flashes', 'reducedFlashes'), { label: 'Back', action: () => { this.pauseMode = 'root'; this.pauseIndex = 0; } }];
  }

  _pauseAudioRows() {
    const slider = (label, key) => ({ kind: 'slider', label, key, action: null });
    return [
      slider('Master Volume', 'master'),
      slider('Sound Effects', 'sfx'),
      slider('Music', 'music'),
      slider('Ambience', 'ambient'),
      { label: 'Back', action: () => { this.pauseMode = 'root'; this.pauseIndex = 0; } },
    ];
  }

  /* =================================================================== draw */
  draw(ctx) {
    const cam = this.cam;
    ctx.save();
    ctx.clearRect(0, 0, VW, VH);

    // --- background (screen space)
    this.backdrop.draw(ctx, cam, VW, VH);
    this.backdrop.drawBack(ctx, cam, VW, VH);

    // --- world (camera space)
    ctx.save();
    cam.apply(ctx);
    this.map.draw(ctx, cam, this.t);
    this._drawWater(ctx);
    this._drawObjects(ctx);
    this._drawEnemies(ctx);
    if (this.boss) Art.drawBoss(ctx, this.boss, this.t);
    this.shots.draw(ctx, cam, this.t);
    Art.drawCindra(ctx, this.player, this.t);
    this.particles.draw(ctx, cam);
    ctx.restore();

    // --- foreground weather + grade (screen space)
    this.backdrop.drawWeather(ctx, cam, VW, VH);
    this.backdrop.drawGrade(ctx, VW, VH, this.darkness);
    this._drawDarkness(ctx);

    cam.drawOverlays(ctx);

    // --- HUD / overlays
    this._drawHUD(ctx);
    if (this.state === 'intro') this._drawIntro(ctx);
    if (this.state === 'bossIntro') this._drawBossIntro(ctx);
    if (this.state === 'paused') this._drawPause(ctx);
    if (this.state === 'dead') this._drawDead(ctx);
    if (this.state === 'victory') this._drawVictory(ctx);

    if (this.settings.scanlines) {
      ctx.save();
      ctx.globalAlpha = 0.06;
      ctx.fillStyle = '#000';
      for (let y = 0; y < VH; y += 3) ctx.fillRect(0, y, VW, 1);
      ctx.restore();
    }
    if (this._fade > 0.002) {
      ctx.save();
      ctx.globalAlpha = clamp01(this._fade);
      ctx.fillStyle = '#05060c';
      ctx.fillRect(0, 0, VW, VH);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawWater(ctx) {
    const r = this.cam.visibleRect(TILE * 2);
    const x0 = clamp(Math.floor(r.x / TILE), 0, this.map.w - 1);
    const x1 = clamp(Math.ceil((r.x + r.w) / TILE), 0, this.map.w - 1);
    const y0 = clamp(Math.floor(r.y / TILE), 0, this.map.h - 1);
    const y1 = clamp(Math.ceil((r.y + r.h) / TILE), 0, this.map.h - 1);
    const col = this.biome.fog || '#9ff3ff';
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        if (this.map.isWater(cx, cy) && !this.map.isWater(cx, cy - 1)) {
          Art.drawWaterSurface(ctx, cy * TILE, cx * TILE, (cx + 1) * TILE, this.t, col);
        }
      }
    }
  }

  _drawObjects(ctx) {
    // Moving platforms
    for (const p of this.platforms) {
      Art.drawMovingPlatform(ctx, { x: p.cx, y: p.cy, w: p.w, h: p.h, biome: this.biome.id || this.def.biome }, this.t);
    }
    // Saws
    for (const s of this.saws) Art.drawStaticHazard(ctx, s, this.t);
    // Checkpoints
    for (const c of this.checkpoints) {
      if (!this.cam.isVisible(c.x - 20, c.y - 40, 40, 50, 40)) continue;
      Art.drawCheckpoint(ctx, c, this.t, c.lit);
    }
    // Props
    for (const m of this.props) {
      if (m.taken || m.used) continue;
      if (!this.cam.isVisible(m.x - 24, m.y - 24, 48, 48, 24)) continue;
      if (m.kind === 'mote') Art.drawMote(ctx, m, this.t);
      else if (m.kind === 'bloom') Art.drawBloom(ctx, m, this.t);
      else if (m.kind === 'heal') this._drawHeal(ctx, m);
    }
    // Caches
    for (const c of this.caches) {
      if (!this.cam.isVisible(c.x - 20, c.y - 20, 40, 40, 24)) continue;
      Art.drawCache(ctx, c, this.t, c.opened);
    }
    // Ability orb
    if (this.orb && !this.orb.taken) Art.drawAbilityChest(ctx, this.orb, this.t);
    // Portal
    if (this.portal) Art.drawPortal(ctx, this.portal, this.t, this.portal.active);
  }

  _drawHeal(ctx, h) {
    const bob = Math.sin(this.t * 2 + h.seed * 4) * 2;
    ctx.save();
    ctx.translate(h.x, h.y + bob);
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 18);
    g.addColorStop(0, 'rgba(150,255,190,0.5)');
    g.addColorStop(1, 'rgba(90,240,150,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 18, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    Art.drawAbilityIcon(ctx, 'heart', 0, 0, 14, true);
    ctx.restore();
  }

  _drawEnemies(ctx) {
    for (const e of this.enemies) {
      const pad = e.h;
      if (!this.cam.isVisible(e.x - pad, e.y - pad, pad * 2, pad * 2, 40)) continue;
      Art.drawEnemy(ctx, e, this.t);
    }
  }

  _drawDarkness(ctx) {
    const d = this.darkness;
    if (d <= 0.003) return;
    const p = this.cam.worldToScreen(this.player.x, this.player.y);
    const R = 165;
    const g = ctx.createRadialGradient(p.x, p.y, R * 0.22, p.x, p.y, R);
    g.addColorStop(0, 'rgba(4,3,10,0)');
    g.addColorStop(0.62, `rgba(4,3,10,${0.42 * d})`);
    g.addColorStop(1, `rgba(4,3,10,${0.74 * d})`);
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.props) {
      if (b.kind !== 'bloom') continue;
      const s = this.cam.worldToScreen(b.x, b.y - 8);
      const rg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 60);
      rg.addColorStop(0, `rgba(150,230,220,${0.16 * d})`);
      rg.addColorStop(1, 'rgba(90,200,190,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(s.x, s.y, 60, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  /* ===================================================================== HUD */

  _drawHUD(ctx) {
    const p = this.player;
    ctx.save();

    // --- compact live minimap (top-left, below health)
    this._drawMiniMap(ctx, false);

    // --- hearts
    for (let i = 0; i < p.maxHp; i++) {
      const x = 18 + i * 17, y = 20;
      const filled = i < p.hp;
      ctx.save();
      ctx.globalAlpha = filled ? 1 : 0.28;
      Art.drawAbilityIcon(ctx, 'heart', x, y, 15, filled);
      ctx.restore();
    }

    // --- ember bar
    text(ctx, 'EMBER', 18, 40, { size: 7.5, color: UI.dim, letter: 1.6, weight: 700 });
    bar(ctx, 52, 37, 96, 5, p.ember01, {
      fill: p.mode === 'umbra' ? '#8a6cff' : '#ffb347',
      glow: 6, track: 'rgba(255,255,255,0.10)',
    });
    if (p.mode === 'umbra') {
      text(ctx, 'UMBRA', 156, 39, { size: 8, color: UI.violet, weight: 800, letter: 1.2, glow: 6, glowColor: UI.violet });
    }

    // --- motes
    const target = this.def.targetMotes || 0;
    text(ctx, `${this.stageMotes}/${target}`, VW - 20, 20, { size: 13, align: 'right', color: UI.ember, weight: 700, font: UI.mono, baseline: 'middle' });
    Art.drawAbilityIcon(ctx, 'mote', VW - 20 - ctx.measureText(`${this.stageMotes}/${target}`).width - 30, 20, 12, true);

    // --- stage label
    text(ctx, `STAGE ${this.def.index + 1}`, VW / 2, 16, { size: 8, align: 'center', color: UI.faint, letter: 2.4, weight: 700 });
    text(ctx, this.def.name.toUpperCase(), VW / 2, 27, { size: 10, align: 'center', color: UI.dim, letter: 1.4, weight: 600 });

    // --- ability strip
    const abil = ABILITY_ORDER;
    for (let i = 0; i < abil.length; i++) {
      const id = abil[i];
      const owned = p.has(id);
      Art.drawAbilityIcon(ctx, id, 22 + i * 22, VH - 22, 15, owned);
    }

    // --- secrets found
    if (this.def.secrets) {
      text(ctx, `SECRETS ${this.stageSecrets}/${this.def.secrets}`, VW - 20, VH - 22, {
        size: 9, align: 'right', color: this.stageSecrets >= this.def.secrets ? UI.good : UI.dim,
        letter: 1.2, weight: 700, font: UI.mono,
      });
    }

    // --- boss health
    if (this.boss && (this.state === 'play' || this.state === 'bossIntro')) {
      const b = this.boss;
      const w = 300, x = (VW - w) / 2, y = VH - 42;
      panel(ctx, x - 8, y - 16, w + 16, 30, { r: 6, fill: 'rgba(5,6,12,0.5)', border: 'rgba(255,90,110,0.25)' });
      text(ctx, b.name.toUpperCase(), VW / 2, y - 6, { size: 10, align: 'center', color: '#fff6dd', letter: 1.6, weight: 700 });
      bar(ctx, x, y + 4, w, 7, b.hp01, { fill: b.phase >= 3 ? '#ff5a8a' : b.phase >= 2 ? '#ff8a3d' : '#ffb347', glow: 8, track: 'rgba(255,255,255,0.08)' });
      for (let i = 0; i < 3; i++) Art.drawPhasePip(ctx, x + w + 10 + i * 9, y + 8, 3, i < b.phase);
    }

    // --- hint
    if (this.hintT > 0 && this.def.hint && this.state === 'play') {
      const a = clamp01(this.hintT > 1.5 ? 1 : this.hintT / 1.5);
      panel(ctx, VW / 2 - 190, VH - 74, 380, 26, { r: 13, fill: 'rgba(5,6,12,0.55)', border: 'rgba(159,243,255,0.14)', alpha: a });
      text(ctx, this.def.hint, VW / 2, VH - 61, { size: 10, align: 'center', color: UI.text, alpha: a });
    }

    // --- expanded map overlay
    if (this.mapOpen && this.state === 'play') this._drawMiniMap(ctx, true);

    // --- interaction prompt
    this._drawPrompt(ctx);

    // --- banner
    if (this.banner) {
      const b = this.banner;
      const k = clamp01(b.t / b.dur);
      const a = k < 0.15 ? k / 0.15 : (k > 0.85 ? (1 - k) / 0.15 : 1);
      const size = b.big ? 22 : 15;
      text(ctx, b.text, VW / 2, 96, {
        size, align: 'center', color: '#fff6dd', weight: 700, letter: 1.6,
        alpha: a, glow: 12, glowColor: b.big ? UI.ember : UI.lumen,
      });
    }

    ctx.restore();
  }


  _drawMiniMap(ctx, expanded = false) {
    if (!this.map || !this.player) return;
    const w = expanded ? 520 : 148;
    const h = expanded ? 250 : 48;
    const x = expanded ? (VW - w) / 2 : 16;
    const y = expanded ? (VH - h) / 2 : 54;
    const pad = expanded ? 18 : 5;
    const cellW = (w - pad * 2) / this.map.w;
    const cellH = (h - pad * 2 - 10) / this.map.h;
    ctx.save();
    panel(ctx, x, y, w, h, { r: 8, fill: expanded ? 'rgba(5,7,15,0.96)' : 'rgba(5,7,15,0.76)', border: 'rgba(159,243,255,0.24)' });
    text(ctx, expanded ? 'AREA MAP' : 'MAP', x + 9, y + 11, { size: expanded ? 9 : 7, color: UI.faint, letter: 1.4, weight: 700 });
    const ox = x + pad, oy = y + pad + (expanded ? 8 : 7);
    const mapW = w - pad * 2, mapH = h - pad * 2 - 10;
    for (let cy = 0; cy < this.map.h; cy++) {
      for (let cx = 0; cx < this.map.w; cx++) {
        const ch = this.map.grid[cy][cx];
        if (ch === ' ' || ch === '.') continue;
        ctx.fillStyle = ch === '^' || ch === 'v' ? 'rgba(255,105,120,0.85)' :
          ch === '=' ? 'rgba(159,243,255,0.72)' :
          ch === '~' ? 'rgba(70,150,210,0.65)' :
          ch === ':' ? 'rgba(190,150,100,0.72)' : 'rgba(165,177,205,0.7)';
        ctx.fillRect(ox + cx * cellW, oy + cy * cellH, Math.max(1, cellW * 0.86), Math.max(1, cellH * 0.78));
      }
    }
    const px = ox + (this.player.x / (this.map.w * TILE)) * mapW;
    const py = oy + (this.player.y / (this.map.h * TILE)) * mapH;
    const mark = (wx, wy, color, radius = 1.7) => {
      const mx = ox + (wx / (this.map.w * TILE)) * mapW;
      const my = oy + (wy / (this.map.h * TILE)) * mapH;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(mx, my, radius, 0, TAU); ctx.fill();
    };
    for (const cp of this.checkpoints || []) mark(cp.x, cp.y, cp.lit ? '#8ff0c8' : '#e7d18c', expanded ? 3 : 1.5);
    for (const cache of this.caches || []) if (!cache.opened) mark(cache.x, cache.y, '#c39cff', expanded ? 2.8 : 1.3);
    for (const enemy of this.enemies || []) if (!enemy.dead) mark(enemy.x, enemy.y, '#ff7185', expanded ? 2.6 : 1.2);
    if (this.orb && !this.orb.taken) mark(this.orb.x, this.orb.y, '#9ff3ff', expanded ? 3.2 : 1.6);
    if (this.portal) mark(this.portal.x, this.portal.y, '#ffd17d', expanded ? 3 : 1.5);
    if (this.boss && !this.boss.dead) mark(this.boss.x, this.boss.y, '#ff4e75', expanded ? 4 : 2);
    ctx.fillStyle = '#fff4c8';
    ctx.shadowColor = UI.ember;
    ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(px, py, expanded ? 4 : 2.5, 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;
    const vx = ox + (this.cam.x / (this.map.w * TILE)) * mapW;
    const vy = oy + (this.cam.y / (this.map.h * TILE)) * mapH;
    const vw = (VW / (this.map.w * TILE)) * mapW;
    const vh = (VH / (this.map.h * TILE)) * mapH;
    ctx.strokeStyle = 'rgba(255,244,200,0.75)';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, Math.max(2, vw), Math.max(2, vh));
    if (!expanded) text(ctx, 'M', x + w - 10, y + 11, { size: 7, color: UI.dim, align: 'center' });
    else text(ctx, 'M / TAB  CLOSE', x + w - 12, y + 11, { size: 7, color: UI.dim, align: 'right' });
    ctx.restore();
  }

  _drawPrompt(ctx) {
    if (this.state !== 'play') return;
    const p = this.player;
    let msg = null;
    if (this.portal && this.portal.active && Math.hypot(this.portal.x - p.x, this.portal.y - p.y) < 46) {
      msg = 'Enter the portal';
    } else if (this.orb && !this.orb.taken && Math.hypot(this.orb.x - p.x, this.orb.y - p.y) < 40) {
      msg = 'Claim the Ember boon';
    }
    if (!msg) return;
    const w = ctx.measureText(msg).width;
    panel(ctx, VW / 2 - 74, 118, 148, 22, { r: 11, fill: 'rgba(5,6,12,0.6)', border: 'rgba(255,179,71,0.3)' });
    let kx = VW / 2 - 74 + 12;
    kx += keycap(ctx, 'E', kx, 122, { size: 9, minW: 16 }) + 8;
    text(ctx, msg, kx, 129, { size: 11, color: UI.text });
    void w;
  }

  /* ============================================================== overlays */

  _drawIntro(ctx) {
    const k = clamp01(this.stateT / 0.6);
    const barH = 46 * easeOutCubic(k);
    ctx.save();
    ctx.fillStyle = 'rgba(3,4,9,0.86)';
    ctx.fillRect(0, 0, VW, barH);
    ctx.fillRect(0, VH - barH, VW, barH);
    ctx.restore();
    const a = clamp01((this.stateT - 0.35) / 0.7) * clamp01((2.6 - this.stateT) / 0.6);
    if (a > 0.01) {
      text(ctx, `STAGE ${this.def.index + 1} OF ${this.game.levels.length}`, VW / 2, VH / 2 - 22, {
        size: 10, align: 'center', color: UI.ember, letter: 4, weight: 700, alpha: a,
      });
      title(ctx, this.def.name, VW / 2, VH / 2 + 2, { size: 30, sub: this.def.subtitle, glow: 16 });
      ctx.globalAlpha = a;
      ctx.globalAlpha = 1;
    }
    text(ctx, 'press any key to begin', VW / 2, VH - 22, { size: 8.5, align: 'center', color: UI.faint, letter: 1.6, alpha: 0.6 + 0.4 * Math.sin(this.t * 3) });
  }

  _drawBossIntro(ctx) {
    const b = this.boss;
    if (!b) return;
    const k = clamp01(this.stateT / 0.5);
    const barH = 40 * k;
    ctx.save();
    ctx.fillStyle = 'rgba(3,4,9,0.8)';
    ctx.fillRect(0, 0, VW, barH);
    ctx.fillRect(0, VH - barH, VW, barH);
    ctx.restore();
    const a = clamp01(this.stateT / 0.6) * clamp01((2.3 - this.stateT) / 0.5);
    text(ctx, b.title.toUpperCase(), VW / 2, VH / 2 - 26, { size: 9, align: 'center', color: UI.faint, letter: 4, weight: 700, alpha: a });
    text(ctx, b.name, VW / 2, VH / 2, {
      size: 28, align: 'center', color: '#fff6dd', weight: 300, letter: 5, alpha: a,
      glow: 18, glowColor: b.id === 'aurel' ? '#ff5a8a' : UI.ember,
    });
  }

  _drawPause(ctx) {
    const audioMode = this.pauseMode === 'audio';
    ctx.save();
    ctx.fillStyle = 'rgba(3,4,9,0.66)';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
    panel(ctx, VW / 2 - 130, 82, 260, 218, { r: 12, fill: 'rgba(9,12,22,0.92)', border: 'rgba(159,243,255,0.18)' });
    title(ctx, audioMode ? 'SETTINGS' : 'PAUSED', VW / 2, 114, { size: 20 });
    const rows = this._pauseRows();
    const y0 = 150;
    const gap = 28;
    const hx = VW / 2 - 100;
    const hw = 200;
    for (let i = 0; i < rows.length; i++) {
      const y = y0 + i * gap;
      const sel = i === this.pauseIndex;
      if (sel) {
        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.beginPath(); roundRect(ctx, hx, y - 12, hw, 24, 6);
        const g = ctx.createLinearGradient(hx, 0, hx + hw, 0);
        g.addColorStop(0, 'rgba(255,179,71,0.20)');
        g.addColorStop(1, 'rgba(255,179,71,0)');
        ctx.fillStyle = g; ctx.fill();
        ctx.strokeStyle = 'rgba(255,179,71,0.35)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.restore();
      }
      const row = rows[i];
      if (row.kind === 'slider') {
        const v = this.save.settings[row.key];
        text(ctx, row.label, hx + 8, y, { size: 11.5, align: 'left', color: sel ? '#fff6dd' : UI.text, weight: sel ? 700 : 600 });
        bar(ctx, hx + 120, y - 3, 44, 6, v, { fill: UI.ember, glow: sel ? 6 : 2, track: 'rgba(255,255,255,0.10)' });
        text(ctx, String(Math.round(v * 100)), hx + hw - 8, y, { size: 11, align: 'right', color: sel ? UI.ember : UI.dim, weight: 700, font: UI.mono });
      } else {
        text(ctx, row.label, VW / 2, y, { size: 12.5, align: 'center', color: sel ? '#fff6dd' : UI.text, weight: sel ? 700 : 600, letter: 0.6 });
      }
    }
    text(ctx, audioMode ? '← →  adjust  ·  ESC  back' : 'ENTER  select  ·  ESC  resume', VW / 2, 286, { size: 8.5, align: 'center', color: UI.faint, letter: 1.4 });
  }

  _drawDead(ctx) {
    const a = clamp01(this.stateT / 0.8);
    ctx.save();
    ctx.globalAlpha = a * 0.7;
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
    text(ctx, 'THE EMBER FADES', VW / 2, VH / 2 - 6, {
      size: 22, align: 'center', color: UI.violet, weight: 300, letter: 4, alpha: a,
      glow: 14, glowColor: UI.violet,
    });
    text(ctx, 'returning to the last lit flame…', VW / 2, VH / 2 + 22, {
      size: 9.5, align: 'center', color: UI.dim, letter: 1.4, alpha: a,
    });
  }

  _drawVictory(ctx) {
    if (!this.results) return;
    const r = this.results.r;
    const k = clamp01((this.stateT - 0.2) / 0.6);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(k) * 0.9;
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
    const a = easeOutCubic(clamp01((this.stateT - 0.5) / 0.7));
    if (a <= 0.01) return;
    title(ctx, 'STAGE CLEARED', VW / 2, 62, { size: 24, sub: this.def.name, glow: 16 });
    const rows = [
      ['Time', formatTime(r.timeMs), r.timeMs <= r.parMs ? `PAR ${formatTime(r.parMs)}` : `PAR ${formatTime(r.parMs)}`],
      ['Ember Motes', `${r.motes} / ${this.def.targetMotes}`, ''],
      ['Secrets', `${r.secrets} / ${r.secretsTotal}`, ''],
      ['Foes Slain', `${r.enemiesSlain}`, ''],
      ['Damage Taken', `${r.damageTaken}`, ''],
    ];
    const px = VW / 2 - 150;
    for (let i = 0; i < rows.length; i++) {
      const y = 118 + i * 26;
      text(ctx, rows[i][0], px, y, { size: 11.5, color: UI.dim, weight: 600, alpha: a });
      text(ctx, rows[i][1], px + 300, y, { size: 12, align: 'right', color: UI.text, weight: 700, font: UI.mono, alpha: a });
      if (rows[i][2]) text(ctx, rows[i][2], px + 300, y + 11, { size: 7.5, align: 'right', color: UI.faint, font: UI.mono, alpha: a });
    }
    const earned = this.results.earned || [];
    if (earned.length) {
      const y = 262;
      text(ctx, 'ACHIEVEMENT UNLOCKED', VW / 2, y, { size: 8, align: 'center', color: UI.faint, letter: 2.6, alpha: a });
      let x = VW / 2 - (earned.length * 150) / 2 + 75;
      for (const id of earned) {
        const info = this.game.achievementInfo(id);
        text(ctx, info ? info.name : id, x, y + 16, { size: 11, align: 'center', color: UI.ember, weight: 700, alpha: a, glow: 6 });
        x += 150;
      }
    }
    const blink = 0.55 + 0.45 * Math.sin(this.t * 4);
    const label = this.results.hasNext ? 'CONFIRM — next stage' : 'CONFIRM — return';
    text(ctx, label, VW / 2, VH - 26, { size: 10, align: 'center', color: UI.lumen, alpha: a * blink, letter: 1.6, weight: 700 });
  }
}

export { VW as PLAY_VW, VH as PLAY_VH };

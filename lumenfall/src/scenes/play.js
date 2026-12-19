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
import {
  spawnEnemies, spawnSpeciesForRegion, spawnBestiaryEnemy, drawBestiaryEnemy,
} from '../entities/enemies.js';
import { recordSeen, recordKill } from '../entities/bestiary-data.js';
import {
  spawnBossForStage, BOSSES, REGION_BOSSES, spawnRegionBoss, drawBossMechanic,
} from '../entities/bosses.js';
import { computeDynamicDifficulty, scaleContactDamage, ABILITY_DEFS } from '../core/abilities.js';
import { CONSUMABLES, CONSUMABLE_BY_SLOT, applyConsumable } from '../core/items.js';
import * as Art from '../render/art.js';
import { UI, text, panel, bar, roundRect, keycap, title } from '../ui/ui.js';
import { t, isArabic, STAGE_AR, ABILITY_AR } from '../core/i18n.js';
import {
  npcsForStage, normalizeNpcState, startDialogue, advanceDialogue,
  recordQuestProgress, questPhase, NPC_STRINGS_AR,
} from '../core/npcs.js';
import {
  normalizeEventState, rollDynamicEvent, tickDynamicEvents,
  completeDynamicEvent, EVENT_CHECK_INTERVAL_SEC,
} from '../core/events.js';
import { encountersForStage, encounterReward, canAccessEncounter, encounterAccess } from '../world/encounters.js';
import { adaptiveDifficulty, pickHint, markHintSeen, recordPerformance, classifyRiskReward } from '../core/guidance.js';
import { computeSynergies, applySynergiesToStats } from '../core/loadouts.js';
import { getSkin } from '../core/skins.js';

const VW = 640;
/** منطقة أمان حول البداية وكل نقطة حفظ: لا وحوش ولا كمائن داخلها. */
export const SAFE_RADIUS = 240;
export const BOSS_SAFE_DISTANCE = 420;
const VH = 360;

/** Region stage id (levels/regions) -> bestiary region id (bestiary-data). */
const BESTIARY_REGION = {
  'forgotten-forest': 'forest', 'ash-valley': 'ash', 'hollow-mines': 'mines',
  'crimson-land': 'crimson', 'drowned-kingdom': 'sunken',
  'frozen-cathedral': 'frozen', 'cursed-library': 'library',
  'shadow-world': 'shadow', 'old-castle': 'castle', 'deep-abyss': 'abyss',
  'lost-gardens': 'gardens', 'broken-empire': 'empire',
  // authored biomes (light variety in the original five stages)
  ashen: 'ash', glow: 'forest', cistern: 'sunken', tower: 'library', spire: 'shadow',
};

/** Authored enemy kind -> bestiary class used when replacing it in a region. */
const CLASS_FOR_KIND = {
  cinderling: 'normal', hound: 'stealth', moth: 'flyer',
  stalker: 'heavy', eel: 'flyer', wraith: 'ranged',
};

/**
 * Damage sources whose onEnemyHit/onEnemyKilled hooks the Player already
 * fires itself (dash/nova/area abilities). PlayScene fires the hooks for
 * every other source (projectiles, clone, meteors, chain extras, reflect)
 * so combo/lifesteal/reward events happen exactly once per hit.
 */
const PLAYER_HOOK_SOURCES = new Set([
  'dash', 'nova', 'whirlwind', 'fire_burst', 'ice_nova', 'blink_strike',
  'solar_cataclysm', 'phoenix_rebirth', 'chain_lightning', 'ground_pound',
]);

/** Original boss -> abilities granted on defeat (unlock.type 'boss'). */
const BOSS_ABILITY_REWARDS = {
  warden: ['piercing_bolt', 'fire_burst'],
  bellwright: ['chain_lightning', 'hover', 'fast_travel_attune'],
  aurel: ['umbra_mastery', 'meteor_rain'],
};

/** Secret-cache milestones -> secret abilities (unlock.type 'secret'). */
const SECRET_ABILITY_MILESTONES = [
  [1, 'secret_sense'], [3, 'grapple_hook'], [6, 'split_bolt'],
  [9, 'lifesteal'], [12, 'lucky_mote'], [15, 'void_bolt'],
];

const STATUS_COLORS = {
  burn: '#ff8a3d', poison: '#7ee787', freeze: '#9ff3ff', shock: '#ffe9a8',
};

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
    this.damageNumbers = [];  // floating combat text (Settings toggle)
    this.emberFlashT = 0;     // HUD pulse when an ability is denied

    this.pause = null;
    this.results = null;
    this.mapOpen = false;

    // --- integration state (abilities / bestiary / region bosses)
    this.difficulty = null;       // computeDynamicDifficulty snapshot
    this.regionBossId = null;     // region guardian guarding this stage, if any
    this.pendingStrikes = [];     // delayed clone/meteor strikes {t,x,y,...}
    this.fxLines = [];            // transient lightning/grapple lines
    this.fxRings = [];            // transient ability rings {x,y,r,t,dur,color}
    this.floatTexts = [];         // reward popups {x,y,text,t,color}
    this.slowFxT = 0;             // time-slow vignette timer
    this._wardCd = 0;             // void-cloak equipment ward cooldown
    this._equipAcc = 0;          // fractional equipment damage accumulator
    this._fastTravelSel = 0;      // pause-menu fast-travel cursor

    this._fade = 0;
    this.npcs = [];            // شخصيات حوارية في المرحلة الحالية
    this.dialogue = null;      // {session,node,sel} أثناء الحوار
    this.npcState = null;
    this.eventState = null;
    this.eventClock = 0;       // عدّاد جلسة رتيب للأحداث الديناميكية
    this._eventCheckT = 0;
    this.eventFx = null;       // آثار الحدث النشط في العالم
    this.encounters = [];      // مواقف مصممة يدويًا في المرحلة
    this._hintClock = 0;
  }

  // Always read the current profile object; SaveManager.load() replaces it.
  get settings() { return this.save.settings; }
  get lang() { return this.settings.language || 'ar'; }
  tr(key, vars) { return t(this.lang, key, vars); }
  stageName() {
    return isArabic(this.lang) && STAGE_AR[this.def.id] ? STAGE_AR[this.def.id].name : this.def.name;
  }

  /* ================================================================== enter */
  enter(params = {}) {
    this.index = clamp(params.index ?? 0, 0, Math.max(0, this.game.levels.length - 1));
    this.mapOpen = false;
    this.checkpointIndex = params.checkpoint ?? -1;
    this._build();

    this.cam.setBounds(this.map.bounds);
    this.cam.snapTo(this.player.x, this.player.y);
    this.cam.zoom = 1;
    this.cam.targetZoom = 1;
    this.cam.shakeMax = 14 * (this.settings.shake ?? 0.8);
    UI.textScale = this.settings.textScale ?? 1;
    UI.highContrast = !!this.settings.highContrast;
    this.particles.density = (this.settings.bloomQuality ?? 2) === 0 ? 0.5 : 1;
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
    this.damageNumbers.length = 0;
    this.emberFlashT = 0;

    const def = this.game.levels[this.index];
    const parsed = parseLevel(def);
    this.level = parsed;
    this.def = def;
    this.biome = getBiome(def.biome);

    // Skill points owed by lifetime progress are granted exactly once
    // (delta-based in the save), so this is safe on every stage build.
    if (typeof this.save.awardProgressSkillPoints === 'function') {
      this.save.awardProgressSkillPoints();
    }
    // Dynamic difficulty snapshot for this stage: settings difficulty
    // (0 story .. 3 nightmare) scaled by stage/power, mercy on deaths.
    const prog = this.save.progress;
    this.difficulty = adaptiveDifficulty({
      difficulty: Number(this.settings.difficulty ?? 1),
      stageIndex: def.index,
      abilityCount: (prog.abilities || []).length,
      bossesDefeated: Object.keys(this.save.data?.stats?.bossKills || {}).length,
      level: prog.level || 1,
      deaths: prog.deaths || 0,
      secretsFound: Object.values(prog.secretsFound || {}).reduce((a, n) => a + (Number(n) || 0), 0),
      ngPlus: prog.ngPlus || 0,
    }, prog.guidance);

    this.map = new TileMap(parsed.rows, { biome: def.biome });
    this.map.biome = def.biome;
    this.backdrop = new Backdrop(def.biome, {
      seed: def.index * 613 + 7,
      worldWidth: parsed.pixelWidth,
      weather: this.biome.weather, // region biome weather (rain/sparks/…)
    });

    this.particles.clear();
    this.shots.clear();
    this.cam.trauma = 0;
    this._miniCache = null;

    // --- player
    const spawn = (this.checkpointIndex >= 0 && parsed.checkpointSpawns[this.checkpointIndex])
      ? parsed.checkpointSpawns[this.checkpointIndex]
      : parsed.spawns.player;
    this.spawnPoint = { x: spawn.x, y: spawn.y };
    this.player = new Player({ x: spawn.x, y: spawn.y }, {
      abilities: this.save.progress.abilities.slice(),
      abilityLevels: { ...(this.save.progress.abilityLevels || {}) },
    });
    // مظهر سيندرا المُجهَّز من القائمة — يُقرأ مرة عند بناء المرحلة
    if (typeof this.save.syncSkinUnlocks === 'function') this.save.syncSkinUnlocks();
    this._skinDef = (typeof this.save.selectedSkin === 'function')
      ? this.save.selectedSkin()
      : getSkin(this.save.progress.skins?.selected);
    this.player.skin = this._skinDef;

    // تركيبات القدرات (synergies) تصل لحساب القتال فعليًا
    this.synergies = computeSynergies(this.save.progress.abilities || []);
    if (this.player.abilityStats) applySynergiesToStats(this.player.abilityStats, this.synergies);

    this.safePoints = [{ x: parsed.spawns.player.x, y: parsed.spawns.player.y },
      ...parsed.checkpointSpawns.map((c) => ({ x: c.x, y: c.y }))];
    // --- enemies: region stages are populated by bestiary species of the
    // region; authored stages keep their cast with light species variety.
    this.enemies = this._spawnStageEnemies(parsed.enemies, def);
    this.pendingStrikes.length = 0;
    this.fxLines.length = 0;
    this.fxRings.length = 0;
    this.floatTexts.length = 0;
    this.slowFxT = 0;
    this._wardCd = 0;
    this._equipAcc = 0;

    // --- object layer
    this.props = parsed.props;
    this.caches = parsed.caches;
    this.secretRooms = (parsed.objects.secretRooms || []).map((r) => ({ ...r, announced: false }));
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

    // Region guardian: the fourth stage of every region (indices 8,12,…,52)
    // is guarded by that region's boss in front of the exit portal.
    this.regionBossId = null;
    this.regionBossTrigger = null;
    if (def.regionId && REGION_BOSSES[def.regionId]
        && (def.index - 5) % 4 === 3 && this.portal) {
      this.regionBossId = def.regionId;
      this.regionBossTrigger = { x: Math.max(200, this.portal.x - 300), y: this.portal.y };
    }

    // The exit portal stays inert until its condition is met.
    if (this.portal) this.portal.active = !def.bossId && !this.regionBossId;

    // Entering a stage discovers it and attunes its fast-travel point.
    if (typeof this.save.discoverArea === 'function') this.save.discoverArea(def.id);
    if (typeof this.save.unlockFastTravel === 'function') this.save.unlockFastTravel(def.id);
    this._buildNpcsAndEvents(def, parsed);
  }

  /**
   * Build the stage's enemy list.
   * Region stages (def.regionId): every authored spawn point becomes a
   * bestiary species from that region (class matched to the authored kind,
   * elites/miniboss sprinkled on later slots), same count and positions.
   * Authored stages: original cast, with every third non-armoured,
   * non-water foe swapped for a low-tier species of the biome's region so
   * the bestiary starts filling from stage one without breaking lessons.
   */
  _spawnStageEnemies(defs, def) {
    const diff = this.difficulty;
    const hpScale = diff ? diff.enemyHp : 1;
    const region = BESTIARY_REGION[def.regionId || def.biome] || null;
    const slot = def.regionId ? (def.index - 5) % 4 : -1;
    const out = [];
    (defs || []).forEach((d, i) => {
      if (this._inSafeZone(d.x, d.y)) return; // لا وحوش عند الريسبون
      let enemy = null;
      const patrol = d.patrol ? {
        ...d.patrol,
        left: Math.max(d.patrol.left, d.x - 170),
        right: Math.min(d.patrol.right, d.x + 170),
      } : undefined;
      if (region && def.regionId) {
        let classId = CLASS_FOR_KIND[d.kind] || 'normal';
        // Later slots field tougher classes; the last foe of slot 3 (index 2)
        // is a miniboss guard, slot 4 fields elites beside the region boss.
        if (slot === 2 && i === defs.length - 1) classId = 'miniboss';
        else if (slot === 3 && i % 3 === 2) classId = 'elite';
        else if (slot >= 1 && i % 4 === 3 && classId === 'normal') classId = 'mage';
        enemy = spawnSpeciesForRegion(region, d.x, d.y, {
          classId, hpScale, patrol,
          seed: Math.floor((d.seed ?? 0.5) * 100000) + def.index * 131 + i * 17,
        });
      } else if (region && i % 3 === 2 && d.kind !== 'stalker' && d.kind !== 'eel') {
        enemy = spawnSpeciesForRegion(region, d.x, d.y, {
          classId: d.kind === 'moth' ? 'flyer' : d.kind === 'wraith' ? 'ranged' : 'normal',
          hpScale, patrol,
          seed: Math.floor((d.seed ?? 0.5) * 100000) + def.index * 131 + i * 17,
        });
      }
      if (!enemy) enemy = spawnEnemies([{ ...d }], hpScale)[0];
      this._tuneEnemy(enemy);
      out.push(enemy);
    });
    return out;
  }

  /** Apply dynamic-difficulty speed/damage and ability stealth to one foe. */
  _tuneEnemy(e) {
    if (!e) return e;
    const diff = this.difficulty;
    // Clone the stat block: authored kinds share ENEMY_KINDS entries.
    e.K = { ...e.K };
    if (diff) {
      e.K.patrolSpeed = Math.round(e.K.patrolSpeed * diff.enemySpeed);
      e.K.chaseSpeed = Math.round(e.K.chaseSpeed * diff.enemySpeed);
      // ضرر التلامس العادي يتدرج مع الصعوبة بسقوف عادلة (scaleContactDamage).
      if (e.baseDmg == null) e.baseDmg = e.dmg;
      e.dmg = scaleContactDamage(e.baseDmg, diff.enemyDamage);
      e.tunedDmg = e.dmg; // يبقى بعد reset() عند نقطة الحفظ
    }
    const aggroMul = this.player?.abilityStats?.aggroMul ?? 1;
    if (aggroMul !== 1) {
      e.K.detect = Math.round(e.K.detect * aggroMul);
      e.K.deAggro = Math.round(e.K.deAggro * aggroMul);
    }
    if (!e.reward) e.reward = { motes: 1, score: 10 };
    e._status = null;
    e._seenRecorded = false;
    return e;
  }

  _inSafeZone(x, y, r = SAFE_RADIUS) {
    return (this.safePoints || []).some((pt) => Math.hypot(x - pt.x, y - pt.y) < r);
  }
  _playerInSafeZone() {
    return this.player && this._inSafeZone(this.player.x, this.player.y);
  }

  /** Summoner region bosses call this; minions are real bestiary species. */
  spawnRegionMinion(boss, i = 0) {
    const region = BESTIARY_REGION[boss.regionId] || 'forest';
    const x = clamp(boss.x + (i - 1) * 46, boss.arena.left + 20, boss.arena.right - 20);
    const y = boss.grounded ? boss.y - 10 : boss.y + 30;
    const m = spawnSpeciesForRegion(region, x, y, {
      classId: i === 1 ? 'flyer' : 'normal',
      hpScale: this.difficulty ? this.difficulty.enemyHp : 1,
      seed: Math.floor(this.time * 1000) + i * 7919 + boss.uid,
      patrol: { left: boss.arena.left, right: boss.arena.right, aerial: i === 1 },
    });
    if (!m) return null;
    this._tuneEnemy(m);
    m.aggro = 1;
    m.summonedBy = boss.uid;
    this.enemies.push(m);
    this.particles.emit('shadow', m.x, m.y, { count: 12 });
    return m;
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
    if (this.def.bossId || this.regionBossId) return this.bossDefeated;
    return true;
  }

  /** Equipped item ids by save slot (weapon/armor/trinket), legacy-safe. */
  _equipped() {
    const prog = this.save.progress;
    const eq = prog.equipment || {};
    const legacy = prog.equipped || {};
    return {
      weapon: eq.weapon || legacy.weapon || null,
      armor: eq.armor || legacy.cloak || legacy.armor || null,
      trinket: eq.trinket || legacy.relic || legacy.charm || legacy.trinket || null,
    };
  }

  /** Push quest progress into the save (menu quests screen reads these). */
  _syncQuests() {
    if (typeof this.save.setQuest !== 'function') return;
    const prog = this.save.progress;
    const seen = Object.keys(prog.bestiaryProgress?.seen || {}).length;
    const relics = (prog.relics || []).filter((r) => r.startsWith('relic-')).length;
    const secrets = Object.values(prog.secretsFound || {}).reduce((a, n) => a + (Number(n) || 0), 0);
    const kills = (this.save.data?.stats?.enemiesSlain || 0) + this.kills.total;
    const put = (id, progress, goal) => this.save.setQuest(
      id, progress >= goal ? 'completed' : 'active', progress);
    put('main', prog.clearedStages.length, this.game.levels.length);
    put('bestiary', seen, 432);
    put('region-bosses', relics, Object.keys(REGION_BOSSES).length);
    put('kills', kills, 250);
    put('secrets', secrets, 20);
  }

  /** Grant an ability with banner + player sync; returns true if new. */
  _grantAbility(id, bannerText = null) {
    if (!id || this.save.hasAbility(id)) return false;
    this.save.unlockAbility(id);
    if (this.player) this.player.unlock(id);
    const info = this.game.abilityInfo ? this.game.abilityInfo(id) : null;
    const name = isArabic(this.lang)
      ? (ABILITY_AR[id] || info?.nameAr || info?.name || id)
      : (info?.name || id);
    this.banner = {
      text: bannerText || this.tr('powerUnlocked', { name }),
      t: 0, dur: 3.0, big: true,
    };
    this.audio.playSfx('unlock', { vol: 0.9 });
    return true;
  }

  _complete() {
    if (this.state === 'victory') return;
    this._recordPerformance(true);
    this._questProgress({ type: 'clearStage', amount: 1 });
    this._wasCleared = this.save.progress.clearedStages.includes(this.def.id);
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
    // First-clear region reward (motes / relic shard) + stage abilities.
    if (!this._wasCleared) {
      const reward = def.completionReward;
      if (reward && reward.type === 'motes') {
        const amount = Math.round((reward.amount || 0) * (this.difficulty?.reward || 1));
        this.save.addMotes(amount);
        this.floatTexts.push({ x: this.player.x, y: this.player.y - 30, text: `+${amount}`, t: 0, color: UI.ember });
      } else if (reward && reward.type === 'relic-shard') {
        if (typeof this.save.addItem === 'function') this.save.addItem('relic-shard', reward.amount || 1);
      }
      for (const a of ABILITY_DEFS) {
        if (a.unlock?.type === 'stage' && a.unlock.stage === def.index + 1) {
          this._grantAbility(a.id);
        }
      }
    }
    if (!this._wasCleared && typeof this.save.addItem === 'function') {
      this.save.addItem('lumen_vial', 1); // مكافأة أول إكمال: قارورة نور
    }
    if (def.index + 1 >= this.game.levels.length && typeof this.save.markGameCompleted === 'function') {
      this.save.markGameCompleted(); // يفتح New Game Plus
    }
    this._syncQuests();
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
      this.bossSpawned = true;
    }
    if (this.bossDefeated && this.portal) this.portal.active = true;
    this.shots.clear();
    this.particles.clear();
    this.pendingStrikes.length = 0;
    this.fxLines.length = 0;
    this.map.resetCrumble();
    this.cam.snapTo(this.player.x, this.player.y);
    this.cam.setBounds(this.camBoundsOverride || this.map.bounds);
    this.state = 'play';
    this.stateT = 0;
    this.audio.playTheme(this.biome.music, { fade: 0.6 });
    this.audio.setIntensity(this.boss ? 1 : 0);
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
    if (name === 'ember_denied') this.emberFlashT = 0.45;
    if (name === 'damage') {
      this.stageDamage += data && data.dmg ? data.dmg : 1;
      this.statsDamage = (this.statsDamage || 0) + 1;
    }
  }

  /**
   * استخدام عنصر استهلاكي من الشريط السريع (خانة 1..4).
   * لا يُخصم العنصر إن لم يكن له أثر الآن (صحة/جمرة كاملة...).
   */
  useConsumable(slot) {
    const def = CONSUMABLE_BY_SLOT[slot];
    if (!def || !this.player || this.player.dead || this.state !== 'play') return false;
    const have = typeof this.save.itemCount === 'function' ? this.save.itemCount(def.id) : 0;
    if (have <= 0) {
      this.audio.playSfx('ui_error', { vol: 0.4 });
      this.banner = { text: this.tr('itemEmpty', { name: isArabic(this.lang) ? def.nameAr : def.name }), t: 0, dur: 1.4 };
      return false;
    }
    const res = applyConsumable(this.player, def.id);
    if (!res.ok) {
      this.audio.playSfx('ui_error', { vol: 0.4 });
      this.banner = { text: this.tr('itemNoEffect'), t: 0, dur: 1.4 };
      return false;
    }
    this.save.removeItem(def.id, 1);
    this.audio.playSfx(def.heal ? 'heal' : 'checkpoint', { vol: 0.75 });
    this.particles.emit(def.heal ? 'heal' : 'ember', this.player.x, this.player.y - 8, { count: 18 });
    this.fxRings.push({ x: this.player.x, y: this.player.y, r: 24, t: 0, dur: 0.4, color: def.color });
    this.banner = {
      text: this.tr('itemUsed', { name: isArabic(this.lang) ? def.nameAr : def.name }),
      t: 0, dur: 1.6,
    };
    return true;
  }

  hurtPlayer(dmg, dir) {
    // Void-cloak equipment: a ward that negates one hit every 6 seconds.
    if (dmg > 0 && this._equipped().armor === 'void_cloak_item' && this._wardCd <= 0
        && !this.player.dead && this.player.iframes <= 0 && !this.player.invuln) {
      this._wardCd = 6;
      this.player.iframes = Math.max(this.player.iframes, 0.6);
      this.fxRings.push({ x: this.player.x, y: this.player.y, r: 26, t: 0, dur: 0.4, color: '#b08cff' });
      this.particles.emit('spark', this.player.x, this.player.y, { count: 14, color: '#b08cff' });
      this.audio.playSfx('shield', { vol: 0.7 });
      return false;
    }
    const hurt = this.player.hurt(dmg, dir, this);
    if (hurt && this.eventFx?.kind === 'challenge' && this.eventFx.challengeType === 'noDamage') {
      this._finishEvent('failed');
    }
    return hurt;
  }

  damageEnemy(e, dmg, opts = {}) {
    const src = opts.source || 'bolt';
    // Elemental weakness: matching element adds +1 (the species' own
    // weakness-source doubling lives in enemies.js hurt()).
    let amount = dmg;
    if (opts.element && e.weakness && opts.element === e.weakness.element
        && src !== e.weakness.source) {
      amount += 1;
      opts = { ...opts, crit: true };
    }
    // Equipment: bolt charm / nova core accumulate fractional bonus damage.
    const eq = this._equipped();
    if ((src === 'bolt' && eq.weapon === 'bolt_charm')
        || (src === 'nova' && eq.weapon === 'nova_core')) {
      this._equipAcc += 0.34;
      if (this._equipAcc >= 1) { amount += 1; this._equipAcc -= 1; }
    }
    const hpBefore = e.hp;
    const killed = e.hurt(amount, opts, this);
    const dealt = hpBefore - e.hp;
    this._spawnDamageNumber(e.x, e.y - e.h / 2 - 4, dealt, opts);
    if (dealt > 0) {
      this._recordSeen(e);
      if (opts.status) this._applyStatus(e, opts.status, opts.statusDuration, opts);
      if (!PLAYER_HOOK_SOURCES.has(src) && src !== 'status') {
        this.player.onEnemyHit({
          damage: dealt, x: e.x, y: e.y, source: src,
          element: opts.element || null, status: opts.status || null,
          statusDuration: opts.statusDuration || 0,
        });
      }
    }
    if (killed) {
      this.kills.total++;
      if (src === 'dash') this.kills.dash++;
      else if (src === 'bolt' || src === 'charged_bolt' || src === 'aerial_strike') this.kills.bolt++;
      else if (src === 'nova') this.kills.nova++;
      this._onEnemyKilledRewards(e, src);
      if (!PLAYER_HOOK_SOURCES.has(src) && src !== 'status') {
        this.player.onEnemyKilled({ x: e.x, y: e.y, source: src });
      }
    }
    return killed;
  }

  damageBoss(dmg, opts = {}) {
    if (!this.boss) return false;
    const src = opts.source || 'bolt';
    let amount = dmg;
    // Crown-shard trinket: +1 boss damage every other hit.
    if (this._equipped().trinket === 'crown_shard') {
      this._equipAcc += 0.5;
      if (this._equipAcc >= 1) { amount += 1; this._equipAcc -= 1; }
    }
    const hpBefore = this.boss.hp;
    const killed = this.boss.hurt(amount, opts, this);
    const dealt = hpBefore - this.boss.hp;
    this._spawnDamageNumber(this.boss.x, this.boss.y - this.boss.h / 2 - 6, dealt, opts);
    if (dealt > 0) {
      if (opts.status) this._applyStatus(this.boss, opts.status, opts.statusDuration, opts);
      if (!PLAYER_HOOK_SOURCES.has(src) && src !== 'status') {
        this.player.onEnemyHit({ damage: dealt, x: this.boss.x, y: this.boss.y, source: src });
        if (killed) this.player.onEnemyKilled({ x: this.boss.x, y: this.boss.y, source: src });
      }
    }
    return killed;
  }

  /** Bestiary discovery on first damaging contact / aggro (see update). */
  _recordSeen(e) {
    if (!e || !e.speciesId || e._seenRecorded) return;
    e._seenRecorded = true;
    const prog = this.save.progress;
    const before = prog.bestiaryProgress || { seen: {}, kills: {} };
    const { progress, isNew } = recordSeen(before, e.speciesId);
    prog.bestiaryProgress = progress;
    if (typeof this.save.recordBestiarySeen === 'function') {
      // Keep discoveredEnemies in sync without double-writing seen.
      if (isNew) this.save.discoverEnemy(e.speciesId);
    }
    if (typeof this.save.queueSave === 'function') this.save.queueSave();
    if (isNew) {
      this.floatTexts.push({
        x: e.x, y: e.y - e.h / 2 - 14,
        text: isArabic(this.lang) ? `اكتشاف: ${e.speciesName || ''}` : 'New discovery',
        t: 0, color: UI.lumen,
      });
      this._syncQuests();
    }
  }

  /** Kill rewards: bestiary record, motes, xp — scaled by difficulty/abilities. */
  _onEnemyKilledRewards(e, src) {
    this._questProgress({ type: 'slay', amount: 1 });
    this._eventProgress('slay', 1);
    if (this.eventFx?.kind === 'ambush' && e._eventId === this.eventFx.id) {
      this.eventFx.remaining--;
      if (this.eventFx.remaining <= 0) this._finishEvent('success');
    }
    const stats = this.player.abilityStats || {};
    const diffReward = this.difficulty?.reward || 1;
    const sigilMul = this._equipped().trinket === 'ashen_sigil' ? 1.2 : 1;
    const baseMotes = e.reward?.motes ?? 1;
    const motes = Math.max(1, Math.round(
      baseMotes * diffReward * (stats.moteMul || 1) * sigilMul));
    this.stageMotes += motes;
    this.save.addMotes(motes);
    const xp = Math.round((e.species ? 4 + (e.level || 1) : 5)
      * diffReward * (stats.xpMul || 1));
    if (typeof this.save.addXp === 'function') {
      const res = this.save.addXp(xp);
      if (res && res.levelsGained > 0) {
        this.banner = {
          text: isArabic(this.lang) ? `مستوى ${res.level}!` : `Level ${res.level}!`,
          t: 0, dur: 2.2, big: true,
        };
        this.audio.playSfx('achievement', { vol: 0.7 });
      }
    }
    this.floatTexts.push({ x: e.x, y: e.y - e.h / 2 - 8, text: `+${motes}`, t: 0, color: UI.ember });
    this.particles.emit('motes', e.x, e.y, { count: Math.min(16, 4 + motes) });
    if (e.speciesId) {
      const prog = this.save.progress;
      const before = prog.bestiaryProgress || { seen: {}, kills: {} };
      const { progress } = recordKill(before, e.speciesId);
      prog.bestiaryProgress = progress;
      if (typeof this.save.queueSave === 'function') this.save.queueSave();
    }
    void src;
  }

  /**
   * Status effects owned by the scene (enemies/bosses have no status
   * system of their own): burn/poison tick damage, freeze/shock slow.
   */
  _applyStatus(target, status, duration = 2, opts = {}) {
    if (!target || target.dead || !status) return;
    if (!target._status) target._status = {};
    const dur = Math.max(0.4, duration || 2);
    target._status[status] = {
      t: dur,
      dps: status === 'burn' ? 1 : status === 'poison' ? 0.7 : 0,
      acc: target._status[status]?.acc || 0,
      slow: opts.slow ?? (status === 'freeze' ? 0.45 : status === 'shock' ? 0.65 : 1),
    };
    this.particles.emit('spark', target.x, target.y - 4, {
      count: 6, color: STATUS_COLORS[status] || '#ffffff', speedScale: 0.7,
    });
  }

  /** Slow factor from active statuses (1 = unaffected). */
  _statusSlow(target) {
    if (!target?._status) return 1;
    let slow = 1;
    for (const st of Object.values(target._status)) slow = Math.min(slow, st.slow ?? 1);
    return slow;
  }

  /** Tick burn/poison damage; called once per frame per foe. */
  _tickStatus(target, dt, isBoss = false) {
    if (!target?._status || target.dead) return;
    for (const [name, st] of Object.entries(target._status)) {
      st.t -= dt;
      if (st.t <= 0) { delete target._status[name]; continue; }
      if (st.dps > 0) {
        st.acc += st.dps * dt;
        if (Math.random() < dt * 5) {
          this.particles.emit('ember', target.x, target.y - target.h * 0.3, {
            count: 1, color: STATUS_COLORS[name],
          });
        }
        while (st.acc >= 1 && !target.dead) {
          st.acc -= 1;
          if (isBoss) this.damageBoss(1, { source: 'status', pierce: true, element: name === 'burn' ? 'fire' : 'venom' });
          else this.damageEnemy(target, 1, { source: 'status', pierce: true, element: name === 'burn' ? 'fire' : 'venom' });
        }
      }
    }
  }

  /** Charged-bolt explosion (projectile callback). */
  onProjectileExplode(p, directTarget = null) {
    const radius = p.explosiveRadius || 46;
    this.fxRings.push({ x: p.x, y: p.y, r: radius, t: 0, dur: 0.35, color: '#ffb347' });
    this.particles.emit('explode', p.x, p.y, { count: 18, speedScale: 0.9 });
    this.audio.playSfx('explode', { vol: 0.5, pitch: 1.2, throttle: 80 });
    this.cam.addTrauma(0.18);
    for (const e of [...this.enemies]) {
      if (e.dead || e === directTarget) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) <= radius) {
        this.damageEnemy(e, Math.max(1, p.damage - 1), {
          source: p.source || 'charged_bolt', pierce: true,
          kb: Math.sign(e.x - p.x) * 200, element: p.element, status: p.status,
          statusDuration: p.statusDuration,
        });
      }
    }
    if (this.boss && !this.boss.dead && this.boss !== directTarget
        && Math.hypot(this.boss.x - p.x, this.boss.y - p.y) <= radius + 30) {
      this.damageBoss(Math.max(1, p.damage - 1), { source: p.source || 'charged_bolt', pierce: true });
    }
  }

  _spawnDamageNumber(x, y, amount, opts = {}) {
    if (this.settings.damageNumbers === false || !(amount > 0)) return;
    if (this.damageNumbers.length > 24) this.damageNumbers.shift();
    this.damageNumbers.push({
      x: x + (Math.random() * 10 - 5), y, amount,
      t: 0, dur: 0.75, pierce: !!opts.pierce, umbra: !!opts.umbra, crit: !!opts.crit,
    });
  }

  onEnemyKilled() { /* rewards/bestiary folded in damageEnemy */ }

  onPlayerDeath() {
    this.state = 'dead';
    this.stateT = 0;
    this.deaths++;
    this._recordPerformance(false);
    this.audio.playSfx('defeat', { vol: 0.8 });
    this.audio.setIntensity(0);
  }

  onBossDefeated(boss) {
    this.bossDefeated = true;
    this._grantBossRewards(boss);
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
    if (!this.banner || this.banner.dur < 2) {
      this.banner = { text: this.tr('wayOpens'), t: 0, dur: 2.6 };
    }
    this._syncQuests();
  }

  /**
   * Boss rewards: motes + xp scaled by difficulty; first kill of a region
   * guardian also grants its ability, a relic and a skill point. Original
   * bosses grant their boss-unlock abilities.
   */
  _grantBossRewards(boss) {
    const diffReward = this.difficulty?.reward || 1;
    const motes = Math.round((boss.regionBoss ? 60 : 80) * diffReward);
    this.stageMotes += motes;
    this.save.addMotes(motes);
    if (typeof this.save.addXp === 'function') this.save.addXp(Math.round(120 * diffReward));
    this.floatTexts.push({ x: boss.x, y: boss.y - 50, text: `+${motes}`, t: 0, color: UI.ember });
    if (typeof this.save.addItem === 'function') this.save.addItem('ember_flask', 1);
    if (boss.regionBoss) {
      const relicId = `relic-${boss.regionId}`;
      const firstKill = !(this.save.progress.relics || []).includes(relicId);
      if (firstKill) {
        if (typeof this.save.addRelic === 'function') this.save.addRelic(relicId);
        if (typeof this.save.grantSkillPoints === 'function') this.save.grantSkillPoints(1);
        if (!this._grantAbility(boss.rewardAbility)) {
          // Ability already owned: an extra skill point instead.
          if (typeof this.save.grantSkillPoints === 'function') this.save.grantSkillPoints(1);
        }
      }
      if (boss.speciesId) {
        const prog = this.save.progress;
        const { progress } = recordKill(prog.bestiaryProgress || { seen: {}, kills: {} }, boss.speciesId);
        prog.bestiaryProgress = progress;
      }
    } else {
      for (const id of BOSS_ABILITY_REWARDS[boss.id] || []) this._grantAbility(id);
    }
    if (typeof this.save.queueSave === 'function') this.save.queueSave();
  }

  /* ================================================================ update */
  update(rawDt) {
    this.t += rawDt;
    this.stateT += rawDt;
    this.cam.shakeMax = 14 * (this.settings.shake ?? 0.8);

    if (this.state === 'paused') { this._updatePause(rawDt); return; }
    if (this.dialogue) { this._updateDialogue(rawDt); return; }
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
    if (this.emberFlashT > 0) this.emberFlashT -= rawDt;
    for (let i = this.damageNumbers.length - 1; i >= 0; i--) {
      const d = this.damageNumbers[i];
      d.t += rawDt; d.y -= 34 * rawDt;
      if (d.t >= d.dur) this.damageNumbers.splice(i, 1);
    }
    if (this.banner) { this.banner.t += rawDt; if (this.banner.t > this.banner.dur) this.banner = null; }
    if (this._wardCd > 0) this._wardCd -= rawDt;
    this._updateDynamicEvents(rawDt);
    this._updateEncounters(rawDt);
    this._updateGuidance(rawDt);
    if (this.slowFxT > 0) this.slowFxT -= rawDt;
    for (let i = this.fxLines.length - 1; i >= 0; i--) {
      this.fxLines[i].t += rawDt;
      if (this.fxLines[i].t >= this.fxLines[i].dur) this.fxLines.splice(i, 1);
    }
    for (let i = this.fxRings.length - 1; i >= 0; i--) {
      this.fxRings[i].t += rawDt;
      if (this.fxRings[i].t >= this.fxRings[i].dur) this.fxRings.splice(i, 1);
    }
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const f = this.floatTexts[i];
      f.t += rawDt; f.y -= 26 * rawDt;
      if (f.t > 1.4) this.floatTexts.splice(i, 1);
    }

    if (this.input.justPressed('PAUSE')) { this._openPause(); return; }
    if (this.input.justPressed('MAP')) this.mapOpen = !this.mapOpen;
    for (let slot = 1; slot <= 4; slot++) {
      if (this.input.justPressed(`ITEM${slot}`)) this.useConsumable(slot);
    }
    if (this.input.justPressed('INTERACT') && this._tryTalk()) return;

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
    this._consumeEffects();
    this._updatePendingStrikes(dt);

    // Time-slow (time_slow ability) scales foes and projectiles, not Cindra.
    const timeScale = this.player.timeScale ?? 1;
    if (timeScale < 1) this.slowFxT = Math.max(this.slowFxT, 0.2);

    // ---- enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead && e.deadTime > 2.4) { this.enemies.splice(i, 1); continue; }
      this._tickStatus(e, dt);
      if (e.dead) continue;
      const _ex = e.x, _ey = e.y;
      e.update(dt * timeScale * this._statusSlow(e), this);
      if (!e.dead && this._playerInSafeZone() && this._inSafeZone(e.x, e.y)) {
        // الوحش لا يدخل منطقة الأمان واللاعب داخلها: يتراجع ويفقد الاهتمام.
        e.x = _ex; e.y = _ey; e.aggro = 0;
        const pt = this.safePoints.reduce((a, b) =>
          Math.hypot(e.x - a.x, e.y - a.y) < Math.hypot(e.x - b.x, e.y - b.y) ? a : b);
        e.vx = (e.x < pt.x ? -1 : 1) * 60;
      }
      // Discovery on aggro, even without landing a hit.
      if (!e.dead && e.aggro >= 0.55) this._recordSeen(e);
    }

    // ---- boss
    if (this.boss) {
      this._tickStatus(this.boss, dt, true);
      if (this.boss) {
        this.boss.update(dt * timeScale * this._statusSlow(this.boss), this);
        if (this.boss.dead && this.boss.deadTime > 3.4) this.boss = null;
      }
    }

    // ---- projectiles + crumble
    this.shots.update(dt * timeScale, this);
    this._consumeEffects();
    this.map.update(dt, (cx, cy) => {
      this._miniCache = null; // terrain changed: rebuild the minimap layer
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
    let vy = a.vy;
    // Aim Assist (Settings): bend the bolt toward the nearest foe in front of
    // the player. It only adjusts the launch angle; it never homing-tracks.
    if (this.settings.aimAssist) {
      const dir = Math.sign(a.vx) || this.player.facing;
      let best = null, bestD = 230 * 230;
      const consider = (e) => {
        if (!e || e.dead) return;
        const dx = e.x - a.x, dy = e.y - a.y;
        if (Math.sign(dx) !== dir || Math.abs(dy) > 90) return;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = { dx, dy }; }
      };
      for (const e of this.enemies) consider(e);
      consider(this.boss);
      if (best) vy = clamp((best.dy / Math.max(24, Math.abs(best.dx))) * Math.abs(a.vx), -150, 150);
    }
    const base = {
      kind: 'bolt', x: a.x, y: a.y, vx: a.vx, vy,
      r: 5 * (a.scale ? Math.sqrt(a.scale) : 1),
      damage: a.damage ?? PLAYER.BOLT_DMG, friendly: true, umbra: a.umbra,
      life: 1.7, scale: a.scale ?? 1.1, spin: 0,
      crit: !!a.crit, element: a.element || null,
      status: a.status || null, statusDuration: a.statusDuration || 0,
      explosiveRadius: a.explosiveRadius || 0,
      pierce: !!a.pierce, armourPierce: !!a.pierce,
      homingRate: a.homingRate || 0, source: a.source || 'bolt',
    };
    this.shots.spawn(base);
    // split_bolt: two angled companions at reduced damage.
    if (a.split > 0) {
      const speed = Math.hypot(a.vx, vy) || 1;
      const ang = Math.atan2(vy, a.vx);
      for (const da of [-0.16, 0.16]) {
        this.shots.spawn({
          ...base,
          vx: Math.cos(ang + da) * speed, vy: Math.sin(ang + da) * speed,
          damage: Math.max(1, base.damage - 1), scale: base.scale * 0.8,
          explosiveRadius: 0,
        });
      }
    }
  }

  /**
   * Consume player.pendingEffects every frame. The Player already applies
   * direct damage for area abilities (nova/whirlwind/elemental/ultimate);
   * those events are visual/status here. Clone, chain extras, meteors,
   * reflect and status are fully executed by the scene.
   */
  _consumeEffects() {
    const effects = this.player?.pendingEffects;
    if (!effects || !effects.length) return;
    const queue = effects.splice(0, effects.length);
    for (const ev of queue) {
      switch (ev.type) {
        case 'areaDamage': {
          this.fxRings.push({
            x: ev.x ?? this.player.x, y: ev.y ?? this.player.y,
            r: ev.radius || 70, t: 0, dur: 0.4,
            color: STATUS_COLORS[ev.status] || (ev.element === 'ice' ? '#9ff3ff' : '#ffb347'),
          });
          break;
        }
        case 'chainLightning': this._chainLightning(ev); break;
        case 'spawnClone': {
          this.pendingStrikes.push({
            kind: 'clone', t: ev.delay ?? 0.35, x: ev.x, y: ev.y,
            facing: ev.facing || 1, damage: ev.damage || 2, radius: ev.radius || 46,
          });
          this.particles.emit('shadow', ev.x, ev.y, { count: 12 });
          break;
        }
        case 'meteorRain': {
          const count = ev.count || 9;
          for (let i = 0; i < count; i++) {
            const target = this.enemies.filter((e) => !e.dead)[i % Math.max(1, this.enemies.filter((e) => !e.dead).length)];
            const tx = target ? target.x + (Math.random() * 40 - 20)
              : ev.x + (Math.random() * 2 - 1) * (ev.radius || 150);
            const ty = target ? target.y : ev.y;
            this.pendingStrikes.push({
              kind: 'meteor', t: 0.25 + i * 0.14, x: tx, y: ty,
              damage: ev.damage || 3, radius: 44,
            });
          }
          this.banner = { text: isArabic(this.lang) ? 'مطر الشهب!' : 'Meteor Rain!', t: 0, dur: 1.6, big: true };
          break;
        }
        case 'slowTime': {
          this.slowFxT = ev.duration || 3;
          this.fxRings.push({ x: this.player.x, y: this.player.y, r: 120, t: 0, dur: 0.6, color: '#9ff3ff' });
          this.audio.playSfx('nova', { vol: 0.5, pitch: 0.5 });
          break;
        }
        case 'status': {
          // Targeted (onAbilityHit) or radial (storm dash trail).
          if (ev.target && !ev.target.dead) {
            this._applyStatus(ev.target, ev.status, ev.duration, ev);
          } else {
            for (const e of this.enemies) {
              if (e.dead) continue;
              if (Math.hypot(e.x - (ev.x ?? this.player.x), e.y - (ev.y ?? this.player.y)) <= 76) {
                this._applyStatus(e, ev.status, ev.duration, ev);
              }
            }
            if (this.boss && !this.boss.dead
                && Math.hypot(this.boss.x - this.player.x, this.boss.y - this.player.y) <= 110) {
              this._applyStatus(this.boss, ev.status, ev.duration, ev);
            }
          }
          break;
        }
        case 'reflectDamage': {
          // Thorns/magma/frost: strike the nearest foe, apply its status.
          let nearest = null, bestD = 110 * 110;
          for (const e of this.enemies) {
            if (e.dead) continue;
            const d = (e.x - this.player.x) ** 2 + (e.y - this.player.y) ** 2;
            if (d < bestD) { bestD = d; nearest = e; }
          }
          const bossNear = this.boss && !this.boss.dead
            && Math.hypot(this.boss.x - this.player.x, this.boss.y - this.player.y) <= 130;
          if (ev.damage > 0 && nearest) {
            this.damageEnemy(nearest, ev.damage, {
              source: 'reflect', pierce: true, element: ev.element,
              status: ev.status, statusDuration: 2, slow: ev.slow,
              kb: Math.sign(nearest.x - this.player.x) * 180,
            });
          } else if (ev.damage > 0 && bossNear) {
            this.damageBoss(ev.damage, { source: 'reflect', pierce: true, element: ev.element, status: ev.status, statusDuration: 2 });
          } else if (ev.status && nearest) {
            this._applyStatus(nearest, ev.status, 2, ev);
          } else if (ev.status && bossNear) {
            this._applyStatus(this.boss, ev.status, 2, ev);
          }
          this.fxRings.push({ x: this.player.x, y: this.player.y, r: 34, t: 0, dur: 0.3, color: '#ffd79a' });
          break;
        }
        case 'parry': {
          this.fxRings.push({ x: ev.x, y: ev.y, r: 40, t: 0, dur: 0.35, color: '#fff6dd' });
          this.hitStop(0.05);
          this.floatTexts.push({ x: ev.x, y: ev.y - 26, text: isArabic(this.lang) ? 'صدّ!' : 'Parry!', t: 0, color: '#fff6dd' });
          break;
        }
        case 'parryStart': {
          this.fxRings.push({ x: ev.x, y: ev.y, r: 24, t: 0, dur: 0.24, color: '#9ff3ff' });
          break;
        }
        case 'shieldBreak': {
          this.fxRings.push({ x: ev.x, y: ev.y, r: 32, t: 0, dur: 0.35, color: '#ffb347' });
          break;
        }
        case 'revive': {
          this.fxRings.push({ x: ev.x, y: ev.y, r: 90, t: 0, dur: 0.6, color: '#ff8a3d' });
          this.cam.flashScreen('#ffd79a', 0.45, 2);
          this.banner = {
            text: ev.ability === 'phoenix_rebirth'
              ? (isArabic(this.lang) ? 'بعث العنقاء!' : 'Phoenix Rebirth!')
              : (isArabic(this.lang) ? 'نَفَس ثانٍ!' : 'Second Wind!'),
            t: 0, dur: 2.0, big: true,
          };
          break;
        }
        case 'ultimate': {
          this.fxRings.push({ x: ev.x, y: ev.y, r: 150, t: 0, dur: 0.6, color: '#fff3cf' });
          this.cam.addTrauma(0.3);
          break;
        }
        case 'blink': {
          this.fxLines.push({ x1: ev.fromX, y1: ev.fromY, x2: ev.x, y2: ev.y, t: 0, dur: 0.3, color: '#b08cff' });
          this.particles.emit('shadow', ev.fromX, ev.fromY, { count: 14 });
          this.particles.emit('shadow', ev.x, ev.y, { count: 14 });
          break;
        }
        case 'grapple': {
          this.fxLines.push({ x1: ev.x, y1: ev.y, x2: ev.anchorX, y2: ev.anchorY, t: 0, dur: 0.35, color: '#ffd79a' });
          this.audio.playSfx('dash', { vol: 0.5, pitch: 1.4 });
          break;
        }
        case 'shadowStep': {
          this.particles.emit('shadow', this.player.x, this.player.y, { count: 10 });
          break;
        }
        case 'spawnProjectiles': {
          for (const shot of ev.shots || []) {
            this.shots.spawn({ kind: 'bolt', friendly: true, life: 1.7, ...shot });
          }
          break;
        }
        case 'heal': {
          // Lifesteal/regen already applied by the player/abilities layer.
          this.particles.emit('heal', ev.x ?? this.player.x, ev.y ?? this.player.y, { count: 12 });
          this.floatTexts.push({ x: this.player.x, y: this.player.y - 28, text: `+${ev.amount || 1} ♥`, t: 0, color: '#7ee787' });
          break;
        }
        case 'reward': {
          // Motes/xp already granted centrally in damageEnemy; visual only.
          this.particles.emit('motes', ev.x ?? this.player.x, ev.y ?? this.player.y, { count: 5 });
          break;
        }
        default: break; // ledgeMantle etc.: player-side movement, no scene work
      }
    }
  }

  /** Chain lightning: the player already struck the nearest foe; arc onward. */
  _chainLightning(ev) {
    const chains = Math.max(1, ev.chains || 4);
    const range = ev.range || 170;
    const hit = new Set();
    let from = { x: ev.x, y: ev.y };
    // First arc: player -> nearest (already damaged by the player).
    let nearest = null, bestD = range * range;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = (e.x - from.x) ** 2 + (e.y - from.y) ** 2;
      if (d < bestD) { bestD = d; nearest = e; }
    }
    if (nearest) {
      hit.add(nearest);
      this.fxLines.push({ x1: from.x, y1: from.y, x2: nearest.x, y2: nearest.y, t: 0, dur: 0.28, color: '#ffe9a8', jagged: true });
      from = nearest;
    } else if (this.boss && !this.boss.dead) {
      this.fxLines.push({ x1: from.x, y1: from.y, x2: this.boss.x, y2: this.boss.y, t: 0, dur: 0.28, color: '#ffe9a8', jagged: true });
      this.damageBoss(ev.damage || 2, { source: 'chain', pierce: true, element: 'lightning', status: 'shock', statusDuration: 1.2 });
      return;
    } else {
      this.fxRings.push({ x: ev.x, y: ev.y, r: 60, t: 0, dur: 0.3, color: '#ffe9a8' });
      return;
    }
    for (let i = 1; i < chains; i++) {
      let next = null, nd = range * range;
      for (const e of this.enemies) {
        if (e.dead || hit.has(e)) continue;
        const d = (e.x - from.x) ** 2 + (e.y - from.y) ** 2;
        if (d < nd) { nd = d; next = e; }
      }
      if (!next) break;
      hit.add(next);
      this.fxLines.push({ x1: from.x, y1: from.y, x2: next.x, y2: next.y, t: 0, dur: 0.28, color: '#ffe9a8', jagged: true });
      this.damageEnemy(next, ev.damage || 2, {
        source: 'chain', pierce: true, element: 'lightning',
        status: 'shock', statusDuration: 1.2,
      });
      from = next;
    }
    this.audio.playSfx('nova', { vol: 0.6, pitch: 1.6 });
  }

  /** Delayed clone strikes and telegraphed meteors. */
  _updatePendingStrikes(dt) {
    for (let i = this.pendingStrikes.length - 1; i >= 0; i--) {
      const st = this.pendingStrikes[i];
      st.t -= dt;
      if (st.t > 0) continue;
      this.pendingStrikes.splice(i, 1);
      if (st.kind === 'meteor') {
        this.particles.emit('explode', st.x, st.y, { count: 22, speedScale: 1.1 });
        this.fxRings.push({ x: st.x, y: st.y, r: st.radius, t: 0, dur: 0.35, color: '#ff8a3d' });
        this.audio.playSfx('explode', { vol: 0.55, pitch: 0.9, throttle: 70 });
        this.cam.addTrauma(0.22);
      } else {
        this.particles.emit('shadow', st.x, st.y, { count: 16 });
        this.fxRings.push({ x: st.x, y: st.y, r: st.radius, t: 0, dur: 0.35, color: '#b08cff' });
        this.audio.playSfx('dash', { vol: 0.6, pitch: 1.3 });
      }
      for (const e of [...this.enemies]) {
        if (e.dead) continue;
        if (Math.hypot(e.x - st.x, e.y - st.y) <= st.radius) {
          this.damageEnemy(e, st.damage, {
            source: st.kind === 'meteor' ? 'meteor_rain' : 'clone_strike',
            pierce: true, kb: Math.sign(e.x - st.x) * 220,
            element: st.kind === 'meteor' ? 'fire' : 'shadow',
            status: st.kind === 'meteor' ? 'burn' : null, statusDuration: 2,
          });
        }
      }
      if (this.boss && !this.boss.dead
          && Math.hypot(this.boss.x - st.x, this.boss.y - st.y) <= st.radius + 34) {
        this.damageBoss(st.damage, {
          source: st.kind === 'meteor' ? 'meteor_rain' : 'clone_strike', pierce: true,
        });
      }
    }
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
    if (this.player.dead) return;
    const p = this.player;
    this.lights.length = 0;

    // Motes (magnet_core pulls nearby motes toward Cindra)
    const magnetR = p.abilityStats?.magnetRadius || 0;
    for (const m of this.props) {
      if (m.kind !== 'mote' || m.taken) continue;
      if (magnetR > 0) {
        const mdx = p.x - m.x, mdy = p.y - m.y;
        const md = Math.hypot(mdx, mdy);
        if (md > 4 && md < magnetR) {
          const pull = Math.min(md, 260 * dt);
          m.x += (mdx / md) * pull;
          m.y += (mdy / md) * pull;
        }
      }
      const dx = m.x - p.x, dy = (m.y + Math.sin(this.t * 3 + m.seed * 6) * 2.4) - p.y;
      if (dx * dx + dy * dy < 17 * 17) {
        m.taken = true;
        this.stageMotes++;
        this._questProgress({ type: 'collect', target: 'mote', amount: 1 });
        this._eventProgress('collect', 1);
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
        this.banner = { text: this.tr('emberRestored'), t: 0, dur: 1.6 };
      }
    }

    // Secret rooms: announce once when Cindra drops through the fake floor.
    for (const room of this.secretRooms || []) {
      if (room.announced) continue;
      const inside = p.x > room.x * TILE && p.x < (room.x + room.w) * TILE
        && p.y > (room.y + 0.5) * TILE;
      if (inside) {
        room.announced = true;
        this._miniCache = null; // أعد رسم الخريطة المصغرة بعد كشف الغرفة
        this.audio.playSfx('secret', { vol: 0.7 });
        this.banner = { text: this.tr('secretRoomFound'), t: 0, dur: 2.2 };
        this.particles.emit('motes', p.x, p.y - 10, { count: 18 });
      }
    }

    // Caches (hidden secrets)
    for (const c of this.caches) {
      if (c.opened) continue;
      if (Math.hypot(c.x - p.x, c.y - p.y) < 20) {
        c.opened = true;
        this.stageSecrets++;
        this._questProgress({ type: 'secrets', amount: 1 });
        this.player.addEmber(0.5);
        this.audio.playSfx('secret', { vol: 0.85 });
        this.cam.flashScreen('#ffd79a', 0.22, 2.4);
        this.particles.emit('motes', c.x, c.y - 6, { count: 22 });
        this.banner = { text: this.tr('cacheFound'), t: 0, dur: 2.2 };
        this.save.addMotes(Math.round(5 * (this.difficulty?.reward || 1)));
        // كل مخبأ سري يمنح عنصرًا استهلاكيًا (تناوب حتمي حسب المرحلة).
        if (typeof this.save.addItem === 'function') {
          const gift = CONSUMABLES[(this.def.index + this.stageSecrets) % CONSUMABLES.length];
          this.save.addItem(gift.id, 1);
          this.floatTexts.push({ x: c.x, y: c.y - 34, text: `+1 ${isArabic(this.lang) ? gift.nameAr : gift.name}`, t: 0, color: gift.color });
        }
        // Secret caches attune secret abilities at lifetime milestones.
        const totalSecrets = Object.values(this.save.progress.secretsFound || {})
          .reduce((a, n) => a + (Number(n) || 0), 0) + this.stageSecrets;
        for (const [need, abilityId] of SECRET_ABILITY_MILESTONES) {
          if (totalSecrets >= need) this._grantAbility(abilityId);
        }
        this._syncQuests();
      }
    }

    // Checkpoints (fast_travel_attune widens the attune radius)
    const attuneMul = p.abilityStats?.fastTravelRadiusMul || 1;
    for (const c of this.checkpoints) {
      this.lights.push({ x: c.x, y: c.y - 26, r: c.lit ? 56 : 20 });
      if (!c.lit && Math.abs(c.x - p.x) < 16 * attuneMul && Math.abs(c.y - p.y) < 26 * attuneMul) {
        c.lit = true;
        this.player.heal(1);
        this.player.addEmber(0.35);
        this.checkpointIndex = c.index;
        this.spawnPoint = { x: c.x, y: c.y };
        this.save.setCheckpoint(this.def.id, c.index);
        if (typeof this.save.unlockFastTravel === 'function') this.save.unlockFastTravel(this.def.id);
        if (typeof this.save.setFastTravel === 'function') this.save.setFastTravel(this.def.id);
        this.audio.playSfx('checkpoint', { vol: 0.8 });
        this.particles.emit('ember', c.x, c.y - 26, { count: 20 });
        this.cam.addTrauma(0.12);
        this.banner = { text: this.tr('emberLit'), t: 0, dur: 1.8 };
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
          this.banner = { text: this.tr('powerUnlocked', { name: isArabic(this.lang) ? (ABILITY_AR[id] || id) : (info ? info.name : 'Power') }), t: 0, dur: 3.0, big: true };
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

  /* ================================================= NPCs + أحداث ديناميكية */
  _buildNpcsAndEvents(def, parsed) {
    this.npcState = normalizeNpcState(this.save.progress.npcState);
    this.eventState = normalizeEventState(this.save.progress.eventState);
    this.dialogue = null;
    this.eventFx = null;
    this._eventCheckT = 0;
    this._hintClock = 0;
    const doneEnc = this.save.progress.encountersDone || {};
    this.encounters = encountersForStage(def.id).map((e) => ({
      ...e, state: doneEnc[e.id] ? 'done' : 'idle', waveIdx: 0, waveT: 0, alive: [], hinted: false,
    }));
    // شخصيات المرحلة قرب نقطة البداية/حفظ، على الأرض عند مستوى الظهور.
    const spawn = parsed.spawns.player;
    this.npcs = npcsForStage(def.id).map((npcDef) => {
      const anchor = npcDef.spawnHint?.anchor === 'checkpoint' && parsed.checkpointSpawns[0]
        ? parsed.checkpointSpawns[0] : spawn;
      return {
        def: npcDef,
        x: anchor.x + (npcDef.spawnHint?.offsetTiles || 4) * TILE,
        y: anchor.y,
      };
    });
  }

  _persistNpcEvent() {
    this.save.progress.npcState = this.npcState;
    this.save.progress.eventState = this.eventState;
    if (typeof this.save.save === 'function') this.save.save();
  }

  _grantReward(reward) {
    if (!reward) return;
    if (reward.motes) { this.save.addMotes(reward.motes); this.stageMotes += reward.motes; }
    if (reward.xp && typeof this.save.addXp === 'function') this.save.addXp(reward.xp);
    for (const [id, n] of Object.entries(reward.items || {})) {
      if (typeof this.save.addItem === 'function') this.save.addItem(id, n);
    }
  }

  _applyNpcEffects(effects, notificationAr) {
    for (const fx of effects || []) {
      if (fx.type === 'grantReward') this._grantReward(fx.reward);
    }
    if (notificationAr) this.banner = { text: notificationAr, t: 0, dur: 2.6 };
  }

  _questProgress(event) {
    if (!this.npcState) return;
    const r = recordQuestProgress(this.npcState, {
      ...event, stageId: this.def?.id, regionId: this.def?.regionId || this.def?.biome,
    });
    this.npcState = r.state;
    if (r.updated.length) this._persistNpcEvent();
    for (const fx of r.effects) {
      if (fx.type === 'questReady') {
        this.banner = { text: `${NPC_STRINGS_AR.questReady}: ${fx.titleAr}`, t: 0, dur: 2.6 };
        this.audio.playSfx('achievement', { vol: 0.6 });
      }
    }
  }

  _nearNpc() {
    if (!this.player) return null;
    return (this.npcs || []).find((n) => Math.hypot(n.x - this.player.x, n.y - this.player.y) < 42) || null;
  }

  _updateDialogue(rawDt) {
    void rawDt;
    const d = this.dialogue;
    const choices = d.node?.choices || [];
    if (this.input.justPressed('UP')) d.sel = (d.sel - 1 + choices.length) % Math.max(1, choices.length);
    if (this.input.justPressed('DOWN')) d.sel = (d.sel + 1) % Math.max(1, choices.length);
    if (this.input.justPressed('PAUSE') || this.input.justPressed('CANCEL')) { this.dialogue = null; return; }
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('INTERACT') || this.input.justPressed('ATTACK')) {
      const choice = choices[d.sel];
      if (!choice) { this.dialogue = null; return; }
      const r = advanceDialogue(this.npcState, d.session, choice.id);
      this.npcState = r.state;
      this._applyNpcEffects(r.effects, r.notificationAr);
      this._persistNpcEvent();
      this.audio.playSfx('ui_click', { vol: 0.4 });
      if (!r.node || r.session?.done) this.dialogue = null;
      else this.dialogue = { session: r.session, node: r.node, sel: 0 };
    }
  }

  _tryTalk() {
    const npc = this._nearNpc();
    if (!npc || this.dialogue) return false;
    const r = startDialogue(this.npcState, npc.def.id);
    if (!r.ok) return false;
    this.npcState = r.state;
    this.dialogue = { session: r.session, node: r.node, sel: 0 };
    this._persistNpcEvent();
    this.audio.playSfx('ui_click', { vol: 0.5 });
    return true;
  }

  _drawNpcs(ctx) {
    for (const n of this.npcs || []) {
      if (!this.cam.isVisible(n.x - 24, n.y - 56, 48, 64, 40)) continue;
      const bob = Math.sin(this.t * 2 + n.x) * 1.5;
      ctx.save();
      // هيئة بسيطة مضيئة بلون الشخصية + فانوس، دون أصول خارجية.
      ctx.fillStyle = 'rgba(5,6,12,0.55)';
      ctx.beginPath(); ctx.ellipse(n.x, n.y + 14, 11, 3.5, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = n.def.color;
      ctx.beginPath(); ctx.arc(n.x, n.y - 18 + bob, 7, 0, TAU); ctx.fill();
      ctx.fillRect(n.x - 6, n.y - 12 + bob, 12, 24);
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath(); ctx.arc(n.x + 11, n.y - 6 + bob, 3.2, 0, TAU); ctx.fill();
      ctx.restore();
      const phase = questPhase(this.npcState, n.def.questId);
      if (phase === 'available' || phase === 'ready') {
        text(ctx, phase === 'ready' ? '؟' : '!', n.x, n.y - 36 + bob, {
          size: 14, align: 'center', color: '#ffe9a8', weight: 800, glow: 8,
        });
      }
      text(ctx, n.def.nameAr, n.x, n.y + 24, { size: 8.5, align: 'center', color: UI.text, weight: 700, shadow: 3 });
    }
    // كنز الحدث المؤقت
    if (this.eventFx?.kind === 'treasure' && !this.eventFx.taken) {
      const tr = this.eventFx;
      const pulse = 1 + Math.sin(this.t * 6) * 0.15;
      ctx.save();
      ctx.fillStyle = '#ffd79a';
      ctx.beginPath(); ctx.arc(tr.x, tr.y - 8, 8 * pulse, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff6dd';
      ctx.beginPath(); ctx.arc(tr.x, tr.y - 8, 4 * pulse, 0, TAU); ctx.fill();
      ctx.restore();
      text(ctx, 'كنز!', tr.x, tr.y - 26, { size: 10, align: 'center', color: '#ffe9a8', weight: 800, glow: 8 });
    }
  }

  _drawDialogue(ctx) {
    const d = this.dialogue;
    if (!d?.node) return;
    ctx.save();
    ctx.fillStyle = 'rgba(3,4,9,0.45)';
    ctx.fillRect(0, 0, VW, VH);
    const w = 520, h = 118, x = (VW - w) / 2, y = VH - h - 18;
    panel(ctx, x, y, w, h, { r: 10, fill: 'rgba(8,10,20,0.94)', border: 'rgba(255,179,71,0.4)' });
    // RTL: الاسم والنص محاذاة لليمين، الخيارات أسفل.
    text(ctx, `${d.node.nameAr} — ${d.node.titleAr}`, x + w - 16, y + 16, {
      size: 12, align: 'right', color: UI.ember, weight: 800,
    });
    text(ctx, d.node.textAr, x + w - 16, y + 40, { size: 12.5, align: 'right', color: UI.text, weight: 600 });
    const choices = d.node.choices || [];
    choices.forEach((c, i) => {
      const cy = y + 64 + i * 17;
      const sel = i === d.sel;
      if (sel) panel(ctx, x + 14, cy - 8, w - 28, 16, { r: 5, fill: 'rgba(255,179,71,0.16)', border: 'rgba(255,179,71,0.45)' });
      text(ctx, `${sel ? '◀ ' : ''}${c.textAr}`, x + w - 24, cy, {
        size: 11.5, align: 'right', color: sel ? '#fff6dd' : UI.dim, weight: sel ? 800 : 600,
      });
    });
    text(ctx, '↑↓ اختيار · E تأكيد', x + 16, y + h - 10, { size: 8, align: 'left', color: UI.faint });
    ctx.restore();
  }


  _recordPerformance(cleared) {
    try {
      const g = recordPerformance(this.save.progress.guidance, {
        cleared, deaths: this.deaths, damageTaken: this.stageDamage,
        timeSec: this.stageTime, kills: this.kills.total,
      });
      if (typeof this.save.setGuidance === 'function') this.save.setGuidance(g);
      else this.save.progress.guidance = g;
    } catch { /* الإرشاد لا يكسر اللعب أبدًا */ }
  }

  _updateGuidance(dt) {
    if (this.state !== 'play' || !this.player || this.player.dead || this.dialogue || this.banner) return;
    this._hintClock += dt;
    if (this._hintClock < 25) return;
    this._hintClock = 0;
    const hint = pickHint({
      stageIndex: this.def.index, hpFrac: this.player.maxHp ? this.player.hp / this.player.maxHp : 1,
      emberFrac: this.player.maxEmber ? this.player.ember / this.player.maxEmber : 1,
      bossActive: !!this.boss, deaths: this.deaths,
      abilities: this.save.progress.abilities || [],
    }, this.save.progress.guidance);
    if (hint?.textAr) {
      this.banner = { text: hint.textAr, t: 0, dur: 3.2 };
      const g = markHintSeen(this.save.progress.guidance, hint.id);
      if (typeof this.save.setGuidance === 'function') this.save.setGuidance(g);
    }
  }

  _finishEncounter(enc) {
    enc.state = 'done';
    const prog = this.save.progress;
    prog.encountersDone = { ...(prog.encountersDone || {}), [enc.id]: true };
    const r = encounterReward(enc, { firstClear: true, ngPlus: prog.ngPlus || 0 });
    this._grantReward({ motes: r.motes, xp: r.xp, items: r.itemId ? { [r.itemId]: r.itemCount || 1 } : {} });
    if (r.heal && this.player) this.player.hp = Math.min(this.player.maxHp, this.player.hp + r.heal);
    this.banner = { text: `أنجزت: ${enc.nameAr} · ${r.labelAr || ''}`, t: 0, dur: 3 };
    this.audio.playSfx('achievement', { vol: 0.7 });
    if (typeof this.save.save === 'function') this.save.save();
  }

  _updateEncounters(dt) {
    if (this.state !== 'play' || !this.player || this.player.dead) return;
    const p = this.player;
    for (const enc of this.encounters || []) {
      if (enc.state === 'done') continue;
      const near = Math.hypot(p.x - enc.anchorPx.x, p.y - enc.anchorPx.y) < (enc.trigger?.radiusTiles || 4) * TILE;
      if (enc.state === 'idle') {
        if (!near) continue;
        if (enc.type === 'secret' && !canAccessEncounter(enc, this.save.progress)) {
          if (!enc.hinted) {
            enc.hinted = true;
            const acc = encounterAccess(enc, this.save.progress);
            this.banner = { text: `${enc.nameAr}: يتطلب ${(acc.missingAr || []).join('، ')}`, t: 0, dur: 3 };
          }
          continue;
        }
        enc.state = 'active'; enc.waveIdx = 0; enc.waveT = 0; enc.alive = [];
        this.banner = { text: enc.announceAr || enc.nameAr, t: 0, dur: 3, big: enc.type === 'combat' };
        this.audio.playSfx(enc.type === 'combat' ? 'boss_roar' : 'secret', { vol: 0.6 });
      }
      if (enc.state !== 'active') continue;
      if (enc.type === 'combat') {
        enc.waveT += dt;
        while (enc.waveIdx < (enc.waves || []).length && enc.waveT >= (enc.waves[enc.waveIdx].delaySec || 0)) {
          for (const sp of enc.waves[enc.waveIdx].spawns || []) {
            if (this._inSafeZone(sp.px.x, sp.px.y)) continue;
            const foe = spawnEnemies([{ kind: sp.kind, x: sp.px.x, y: sp.px.y }], this.difficulty?.enemyHp || 1)[0];
            if (foe) { this._tuneEnemy(foe); if (sp.elite) { foe.hp = Math.round(foe.hp * 1.6); foe.maxHp = foe.hp; } this.enemies.push(foe); enc.alive.push(foe); }
          }
          enc.waveIdx++;
        }
        if (enc.waveIdx >= (enc.waves || []).length && enc.alive.every((e) => e.dead || e.hp <= 0)) this._finishEncounter(enc);
      } else if (enc.type === 'secret') {
        const c = enc.secret?.cachePx;
        if (c && Math.hypot(p.x - c.x, p.y - c.y) < 30) this._finishEncounter(enc);
      } else if (enc.type === 'platform') {
        for (const hz of enc.hazards || []) {
          if (Math.abs(p.x - hz.px.x) < (hz.w || TILE) / 2 && Math.abs(p.y - hz.px.y) < (hz.h || TILE) / 2
              && p.iframes <= 0 && !p.invuln && typeof p.hurt === 'function') p.hurt(1, hz.px.x, this);
        }
        const sw = (enc.switches || [])[0];
        const target = sw ? sw.px : enc.anchorPx;
        if (Math.hypot(p.x - target.x, p.y - target.y) < 34 && this.input.justPressed('INTERACT')) this._finishEncounter(enc);
        else if (!sw && p.x > enc.anchorPx.x + 6 * TILE) this._finishEncounter(enc);
      }
    }
  }

  _drawEncounters(ctx) {
    for (const enc of this.encounters || []) {
      if (enc.state === 'done') continue;
      if (!this.cam.isVisible(enc.anchorPx.x - 80, enc.anchorPx.y - 80, 160, 160, 60)) continue;
      ctx.save();
      for (const pl of enc.platforms || []) {
        ctx.fillStyle = 'rgba(255,217,154,0.75)';
        ctx.fillRect(pl.px.x - (pl.px.w || TILE) / 2, pl.px.y - 3, pl.px.w || TILE, 6);
      }
      for (const hz of enc.hazards || []) {
        ctx.fillStyle = 'rgba(255,90,110,0.5)';
        ctx.fillRect(hz.px.x - (hz.w || TILE) / 2, hz.px.y - (hz.h || TILE) / 2, hz.w || TILE, hz.h || TILE);
      }
      for (const g of enc.gates || []) {
        if (enc.state === 'active' && enc.type === 'combat') {
          ctx.fillStyle = 'rgba(160,120,255,0.45)';
          ctx.fillRect(g.px.x - 4, g.px.y - TILE * 1.5, 8, TILE * 3);
        }
      }
      const pulse = 1 + Math.sin(this.t * 4) * 0.15;
      ctx.fillStyle = enc.type === 'secret' ? '#b8a7ff' : enc.type === 'combat' ? '#ff8a7a' : '#ffd79a';
      ctx.beginPath(); ctx.arc(enc.anchorPx.x, enc.anchorPx.y - 26, 5 * pulse, 0, TAU); ctx.fill();
      ctx.restore();
      text(ctx, enc.nameAr, enc.anchorPx.x, enc.anchorPx.y - 40, {
        size: 9, align: 'center', color: UI.text, weight: 700, shadow: 3,
      });
    }
  }

  _updateDynamicEvents(dt) {
    if (this.state !== 'play' || !this.player || this.player.dead) return;
    this.eventClock += dt;
    // كنز مؤقت: الالتقاط بالقرب
    if (this.eventFx?.kind === 'treasure' && !this.eventFx.taken
        && Math.hypot(this.eventFx.x - this.player.x, this.eventFx.y - this.player.y) < 26) {
      this.eventFx.taken = true;
      this.particles.emit('motes', this.eventFx.x, this.eventFx.y - 8, { count: 26 });
      this.audio.playSfx('secret', { vol: 0.85 });
      this._finishEvent('success');
      return;
    }
    // طقس: رياح تدفع اللاعب بلطف
    if (this.eventFx?.kind === 'weather' && this.eventFx.modifiers.windForce) {
      this.player.vx += this.eventFx.modifiers.windForce * dt * 0.6;
    }
    // تحدي الصمود: بلوغ نهاية المهلة دون إصابة = نجاح
    if (this.eventFx?.kind === 'challenge' && this.eventFx.challengeType === 'noDamage'
        && this.eventClock >= (this.eventFx.surviveUntil || Infinity) - 0.05) {
      this._finishEvent('success');
      return;
    }
    // انتهاء المهلة
    const tick = tickDynamicEvents(this.eventState, this.eventClock);
    if (tick.expired.length) {
      this.eventState = tick.state;
      this.eventFx = null;
      if (tick.notificationAr) this.banner = { text: tick.notificationAr, t: 0, dur: 2.2 };
      this._persistNpcEvent();
      return;
    }
    if (this.eventState.active || this.boss || this._playerInSafeZone()) return;
    this._eventCheckT += dt;
    if (this._eventCheckT < EVENT_CHECK_INTERVAL_SEC) return;
    this._eventCheckT = 0;
    const r = rollDynamicEvent(this.eventState, {
      stageId: this.def.id, regionId: this.def.regionId || this.def.biome,
      stageIndex: this.def.index, stageElapsedSec: this.stageTime,
      playerHpFrac: this.player.maxHp ? this.player.hp / this.player.maxHp : 1,
      difficulty: this.settings.difficulty ?? 1,
      ngPlus: this.save.progress.ngPlus || 0,
    }, Math.random, this.eventClock);
    this.eventState = r.state;
    if (r.event) this._startEventFx(r.event);
  }

  _startEventFx(event) {
    this.banner = { text: event.notificationAr, t: 0, dur: 3, big: event.kind === 'ambush' };
    this.audio.playSfx(event.kind === 'ambush' ? 'boss_roar' : 'secret', { vol: 0.7 });
    this._persistNpcEvent();
    if (event.kind === 'ambush') {
      const region = BESTIARY_REGION[this.def.regionId || this.def.biome] || 'forest';
      let spawned = 0;
      for (let i = 0; i < event.params.enemyCount; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        let x = clamp(this.player.x + side * (260 + i * 34), 60, this.map.pxW - 60);
        if (this._inSafeZone(x, this.player.y)) x = clamp(x + side * SAFE_RADIUS, 60, this.map.pxW - 60);
        if (this._inSafeZone(x, this.player.y)) continue;
        const e = spawnSpeciesForRegion(region, x, this.player.y - 6, {
          classId: 'normal', hpScale: this.difficulty?.enemyHp || 1,
          seed: Math.floor(this.eventClock * 1000) + i * 131,
          patrol: { left: Math.max(40, x - 160), right: Math.min(this.map.pxW - 40, x + 160) },
        });
        if (!e) continue;
        this._tuneEnemy(e);
        e._eventId = event.id;
        e.aggro = 1;
        this.enemies.push(e);
        this.particles.emit('shadow', e.x, e.y, { count: 10 });
        spawned++;
      }
      this.eventFx = { kind: 'ambush', id: event.id, remaining: spawned };
      if (!spawned) this._finishEvent('failed');
    } else if (event.kind === 'treasure') {
      const dir = this.player.facing || 1;
      this.eventFx = {
        kind: 'treasure', id: event.id, taken: false,
        x: clamp(this.player.x + dir * (event.params.offsetTiles || 12) * TILE, 60, this.map.pxW - 60),
        y: this.player.y,
      };
    } else if (event.kind === 'weather') {
      this.eventFx = { kind: 'weather', id: event.id, modifiers: event.params.modifiers || {} };
      this.particles.emit('ash', this.player.x, this.player.y - 40, { count: 30 });
    } else if (event.kind === 'challenge') {
      this.eventFx = {
        kind: 'challenge', id: event.id,
        challengeType: event.params.challengeType, goal: event.params.goal, progress: 0,
      };
      if (event.params.challengeType === 'noDamage') {
        // الصمود حتى انتهاء المهلة = نجاح (يُحسم في tick عبر _finishEvent قبل الانتهاء)
        this.eventFx.surviveUntil = event.expiresAtSec;
      }
    }
  }

  _eventProgress(type, amount) {
    const fx = this.eventFx;
    if (!fx || fx.kind !== 'challenge') return;
    if (fx.challengeType === type) {
      fx.progress += amount;
      if (fx.progress >= fx.goal) this._finishEvent('success');
    }
  }

  _finishEvent(outcome) {
    const active = this.eventState?.active;
    if (!active) { this.eventFx = null; return; }
    const r = completeDynamicEvent(this.eventState, outcome, this.eventClock, active.id);
    this.eventState = r.state;
    this.eventFx = null;
    for (const fx of r.effects) if (fx.type === 'grantReward') this._grantReward(fx.reward);
    if (r.notificationAr) this.banner = { text: r.notificationAr, t: 0, dur: 2.6 };
    if (outcome === 'success') this.audio.playSfx('achievement', { vol: 0.65 });
    this._persistNpcEvent();
  }

  _updateBossTrigger() {
    if (this.bossSpawned || this.bossDefeated) return;
    const trigger = this.def.bossId ? this.bossTrigger : this.regionBossTrigger;
    if (!trigger) return;
    if (this._playerInSafeZone()) return; // الزعيم لا يهاجم فور الريسبون
    if (this.player.x < trigger.x - 170) return;
    this.bossSpawned = true;
    const K = this.def.bossId ? BOSSES[this.def.bossId] : REGION_BOSSES[this.regionBossId];
    if (!K) { this.bossSpawned = false; return; }
    const tx = trigger.x + 120;
    const pad = K.arenaPad;
    const arena = {
      left: clamp(tx - pad, 40, this.map.pxW - 40),
      right: clamp(tx + pad, 40, this.map.pxW - 40),
      groundY: null,
    };
    // Arena floor = the dominant surface across the arena, not the one
    // column under the spawn point: a platform there used to leave a
    // flying boss hovering far above the floor the player fights on.
    const fromCy = Math.max(0, Math.floor(trigger.y / TILE) - 3);
    const floorVotes = new Map();
    for (let x = arena.left; x <= arena.right; x += TILE) {
      const gy = this.map.surfaceY(Math.floor(x / TILE), fromCy);
      floorVotes.set(gy, (floorVotes.get(gy) || 0) + 1);
    }
    let groundY = this.map.surfaceY(Math.floor(tx / TILE), fromCy);
    let bestVotes = 0;
    for (const [gy, votes] of floorVotes) {
      if (votes > bestVotes) { bestVotes = votes; groundY = gy; }
    }
    arena.groundY = groundY;
    const by = K.grounded ? groundY - K.h / 2 : groundY - 92;
    const bossInfo = {
      x: tx, y: by, arena,
      hpScale: this.difficulty ? this.difficulty.bossHp : 1,
      dmgScale: this.difficulty ? this.difficulty.enemyDamage : 1,
    };
    this.boss = this.def.bossId
      ? spawnBossForStage(this.def.biome, bossInfo)
      : spawnRegionBoss(this.regionBossId, bossInfo);
    if (!this.boss) { this.bossSpawned = false; return; }
    if (this.boss.speciesId) this._recordSeen(this.boss);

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
      { label: this.tr('resume'), action: () => { this.state = 'play'; } },
      { label: this.tr('restartCheckpoint'), action: () => { this._respawn(); } },
      {
        label: this.tr('restartStage'), action: () => {
          this.checkpointIndex = -1; this._build();
          this.cam.setBounds(this.map.bounds);
          this.cam.snapTo(this.player.x, this.player.y);
          this.state = 'play'; this.stateT = 0;
          this.audio.playTheme(this.biome.music, { fade: 0.3 });
        },
      },
      { label: this.tr('audioSettings'), action: () => { this.pauseMode = 'audio'; this.pauseIndex = 0; } },
      { label: this.tr('gameplaySettings'), action: () => { this.pauseMode = 'settings'; this.pauseIndex = 0; } },
      this._fastTravelRow(),
      { label: this.tr('returnToMap'), action: () => { this.game.go('menu', { screen: 'map' }); } },
    ];
  }

  /** Fast travel between discovered stage points (pause menu). */
  _fastTravelRow() {
    const points = (this.save.progress.fastTravel?.unlocked || [])
      .map((id) => this.game.levels.findIndex((l) => l.id === id))
      .filter((i) => i >= 0);
    const ar = isArabic(this.lang);
    if (!points.length) {
      return { label: ar ? 'السفر السريع (لا نقاط بعد)' : 'Fast travel (none yet)', action: () => {} };
    }
    this._fastTravelSel = clamp(this._fastTravelSel || 0, 0, points.length - 1);
    const target = points[this._fastTravelSel];
    const def = this.game.levels[target];
    const name = ar && STAGE_AR[def.id] ? STAGE_AR[def.id].name : def.name;
    return {
      label: ar ? 'السفر السريع' : 'Fast travel',
      kind: 'setting',
      value: `${target + 1}. ${name}`,
      adjust: (d) => {
        this._fastTravelSel = (this._fastTravelSel + d + points.length) % points.length;
      },
      action: () => {
        if (typeof this.save.setFastTravel === 'function') this.save.setFastTravel(def.id);
        this.game.go('play', { index: target, checkpoint: -1 });
      },
    };
  }

  _pauseSettingsRows() {
    const toggle = (label, key) => ({ label, kind: 'setting', value: this.settings[key] ? this.tr('on') : this.tr('off'), adjust: () => this.save.setSetting(key, !this.settings[key]), action: () => this.save.setSetting(key, !this.settings[key]) });
    const diffNames = [this.tr('diffStory'), this.tr('diffNormal'), this.tr('diffHard'),
      isArabic(this.lang) ? 'كابوس' : 'Nightmare'];
    const difficulty = { label: this.tr('difficulty'), kind: 'setting', value: diffNames[clamp(this.settings.difficulty ?? 1, 0, 3)], adjust: (d) => this.save.setSetting('difficulty', clamp((this.settings.difficulty ?? 1) + d, 0, 3)), action: () => this.save.setSetting('difficulty', ((this.settings.difficulty ?? 1) + 1) % 4) };
    return [difficulty, toggle(this.tr('assistMode'), 'assistMode'), toggle(this.tr('reducedFlashes'), 'reducedFlashes'), { label: this.tr('back'), action: () => { this.pauseMode = 'root'; this.pauseIndex = 0; } }];
  }

  _pauseAudioRows() {
    const slider = (label, key) => ({ kind: 'slider', label, key, action: null });
    return [
      slider(this.tr('masterVolume'), 'master'),
      slider(this.tr('soundEffects'), 'sfx'),
      slider(this.tr('music'), 'music'),
      slider(this.tr('ambience'), 'ambient'),
      { label: this.tr('back'), action: () => { this.pauseMode = 'root'; this.pauseIndex = 0; } },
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
    if (this.boss) this._drawBoss(ctx);
    this.shots.draw(ctx, cam, this.t);
    this._drawFx(ctx);
    this._drawEncounters(ctx);
    this._drawNpcs(ctx);
    Art.drawCindra(ctx, this.player, this.t, this._skinDef);
    this.particles.draw(ctx, cam);
    for (const d of this.damageNumbers) {
      const a = clamp01(1 - d.t / d.dur);
      text(ctx, d.crit ? `${d.amount}!` : String(d.amount), d.x, d.y, {
        size: d.crit ? 17 : d.amount >= 3 ? 15 : 12, align: 'center', alpha: a,
        color: d.crit ? '#ffe9a8' : d.umbra ? UI.violet : d.pierce ? '#fff6dd' : UI.ember,
        weight: 800, font: UI.mono, glow: d.crit ? 10 : 6,
      });
    }
    for (const f of this.floatTexts) {
      text(ctx, f.text, f.x, f.y, {
        size: 11, align: 'center', alpha: clamp01(1 - f.t / 1.4),
        color: f.color || UI.ember, weight: 700, glow: 6,
      });
    }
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
    if (this.dialogue) this._drawDialogue(ctx);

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
      const pad = Math.max(e.w, e.h);
      if (!this.cam.isVisible(e.x - pad, e.y - pad, pad * 2, pad * 2, 40)) continue;
      // Bestiary species render through their procedural body renderer;
      // authored kinds fall back to art.js inside drawBestiaryEnemy.
      drawBestiaryEnemy(ctx, e, this.t);
      // Status tint pips above the foe.
      if (e._status && !e.dead) {
        let i = 0;
        for (const name of Object.keys(e._status)) {
          ctx.save();
          ctx.fillStyle = STATUS_COLORS[name] || '#fff';
          ctx.beginPath();
          ctx.arc(e.x - 8 + i * 8, e.y - e.h / 2 - 7, 2.6, 0, TAU);
          ctx.fill();
          ctx.restore();
          i++;
        }
      }
    }
  }

  _drawBoss(ctx) {
    const b = this.boss;
    if (!b.regionBoss) { Art.drawBoss(ctx, b, this.t); drawBossMechanic(ctx, b, this.t); return; }
    // Region guardian: legendary species body, enlarged, with an aura ring.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 3);
    ctx.strokeStyle = b.K.deathColor;
    ctx.globalAlpha = 0.25 + pulse * 0.2;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y + b.h / 2 - 2, b.w * 0.85, 9, 0, 0, TAU);
    ctx.stroke();
    ctx.restore();
    // Sniper telegraph line.
    if (b.state === 'snipe' && b._snipeAim) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,110,0.55)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y - 4);
      ctx.lineTo(b._snipeAim.x, b._snipeAim.y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.scale(1.75, 1.75);
    ctx.translate(-b.x, -b.y);
    drawBestiaryEnemy(ctx, b, this.t);
    ctx.restore();
    drawBossMechanic(ctx, b, this.t);
  }

  /** Ability fx: rings, lightning/grapple lines, strike telegraphs. */
  _drawFx(ctx) {
    for (const r of this.fxRings) {
      const k = clamp01(r.t / r.dur);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (1 - k) * 0.8;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2.5 * (1 - k) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, Math.max(2, r.r * (0.35 + 0.65 * k)), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    for (const l of this.fxLines) {
      const k = clamp01(l.t / l.dur);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (1 - k) * 0.95;
      ctx.strokeStyle = l.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(l.x1, l.y1);
      if (l.jagged) {
        const segs = 5;
        for (let i = 1; i < segs; i++) {
          const t = i / segs;
          const jx = (Math.sin(i * 37.7 + l.x1) * 9);
          const jy = (Math.cos(i * 53.3 + l.y1) * 9);
          ctx.lineTo(l.x1 + (l.x2 - l.x1) * t + jx, l.y1 + (l.y2 - l.y1) * t + jy);
        }
      }
      ctx.lineTo(l.x2, l.y2);
      ctx.stroke();
      ctx.restore();
    }
    // Pending strike telegraphs (clone ghost / meteor target).
    for (const st of this.pendingStrikes) {
      ctx.save();
      if (st.kind === 'meteor') {
        ctx.strokeStyle = 'rgba(255,138,61,0.8)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.ellipse(st.x, st.y + 8, st.radius * 0.8, 10, 0, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,200,120,0.9)';
        ctx.beginPath();
        ctx.arc(st.x + 30 * st.t, st.y - 90 * st.t - 20, 5, 0, TAU);
        ctx.fill();
      } else {
        ctx.globalAlpha = 0.45 + 0.3 * Math.sin(this.t * 14);
        ctx.strokeStyle = '#b08cff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(st.x, st.y + 14, 16, 5, 0, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = 'rgba(138,108,255,0.5)';
        ctx.beginPath();
        ctx.ellipse(st.x, st.y - 4, 8, 15, 0, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
    // Secret-sense beacon on nearby caches.
    const secretR = Math.max(
      this.player?.abilityStats?.secretRadius || 0,
      this.player?.abilityStats?.treasureRadius || 0);
    if (secretR > 0) {
      for (const c of this.caches) {
        if (c.opened) continue;
        const d = Math.hypot(c.x - this.player.x, c.y - this.player.y);
        if (d > secretR) continue;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.35 + 0.35 * Math.sin(this.t * 5);
        ctx.strokeStyle = '#c39cff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 18 + 4 * Math.sin(this.t * 5), 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  _drawDarkness(ctx) {
    const d = this.darkness;
    if (d <= 0.003) return;
    const p = this.cam.worldToScreen(this.player.x, this.player.y);
    const lightMul = (this.player.abilityStats?.lightRadiusMul || 1)
      * (this._equipped().trinket === 'lantern' ? 1.3 : 1);
    const R = 165 * lightMul;
    const g = ctx.createRadialGradient(p.x, p.y, R * 0.22, p.x, p.y, R);
    g.addColorStop(0, 'rgba(4,3,10,0)');
    g.addColorStop(0.62, `rgba(4,3,10,${0.42 * d})`);
    g.addColorStop(1, `rgba(4,3,10,${0.74 * d})`);
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    if ((this.settings.bloomQuality ?? 2) === 0) { ctx.restore(); return; }
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.props) {
      if (b.kind !== 'bloom') continue;
      const s = this.cam.worldToScreen(b.x, b.y - 8);
      if (s.x < -70 || s.x > VW + 70 || s.y < -70 || s.y > VH + 70) continue;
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
    text(ctx, this.tr('ember'), 18, 40, { size: 7.5, color: UI.dim, letter: 1.6, weight: 700 });
    const denied = this.emberFlashT > 0 && Math.sin(this.t * 40) > 0;
    bar(ctx, 52, 37, 96, 5, p.ember01, {
      fill: denied ? '#ff5a6e' : p.mode === 'umbra' ? '#8a6cff' : '#ffb347',
      glow: denied ? 10 : 6, track: 'rgba(255,255,255,0.10)',
    });
    if (p.mode === 'umbra') {
      text(ctx, 'UMBRA', 156, 39, { size: 8, color: UI.violet, weight: 800, letter: 1.2, glow: 6, glowColor: UI.violet });
    }

    // --- motes
    const target = this.def.targetMotes || 0;
    text(ctx, `${this.stageMotes}/${target}`, VW - 20, 20, { size: 13, align: 'right', color: UI.ember, weight: 700, font: UI.mono, baseline: 'middle' });
    Art.drawAbilityIcon(ctx, 'mote', VW - 20 - ctx.measureText(`${this.stageMotes}/${target}`).width - 30, 20, 12, true);

    // --- stage label
    text(ctx, `${this.tr('stage')} ${this.def.index + 1}`, VW / 2, 16, { size: 8, align: 'center', color: UI.faint, letter: 2.4, weight: 700 });
    text(ctx, isArabic(this.lang) ? this.stageName() : this.def.name.toUpperCase(), VW / 2, 27, { size: 10, align: 'center', color: UI.dim, letter: 1.4, weight: 600 });

    // --- ability strip (core five) + total owned count
    const abil = ABILITY_ORDER;
    for (let i = 0; i < abil.length; i++) {
      const id = abil[i];
      const owned = p.has(id);
      Art.drawAbilityIcon(ctx, id, 22 + i * 22, VH - 22, 15, owned);
    }
    text(ctx, `✦ ${p.abilities.size}/${ABILITY_DEFS.length}`, 22 + abil.length * 22 + 6, VH - 22, {
      size: 9, color: UI.dim, weight: 700, font: UI.mono, baseline: 'middle',
    });
    // Shield charges (ability + ward tonic) + time-slow indicator.
    const shieldTotal = (p.shield || 0) + (p.tonicShield || 0);
    if (shieldTotal > 0) {
      for (let i = 0; i < shieldTotal; i++) {
        Art.drawAbilityIcon(ctx, 'shield', 18 + p.maxHp * 17 + 8 + i * 15, 20, 13, true);
      }
    }
    if ((this.save.progress.ngPlus || 0) > 0) {
      text(ctx, `NG+${this.save.progress.ngPlus}`, VW - 20, 36, {
        size: 9, align: 'right', color: UI.violet, weight: 800, letter: 1.2,
      });
    }
    // --- consumable hotbar (keys 1-4 / touch buttons)
    for (let i = 0; i < CONSUMABLES.length; i++) {
      const def = CONSUMABLES[i];
      const count = typeof this.save.itemCount === 'function' ? this.save.itemCount(def.id) : 0;
      const x = 22 + i * 34, y = VH - 52;
      panel(ctx, x - 13, y - 13, 30, 26, {
        r: 5, fill: 'rgba(5,6,12,0.55)',
        border: count > 0 ? def.color : 'rgba(255,255,255,0.14)',
      });
      ctx.save();
      ctx.globalAlpha = count > 0 ? 1 : 0.3;
      Art.drawAbilityIcon(ctx, def.icon, x, y - 2, 13, count > 0);
      ctx.restore();
      text(ctx, `${def.slot}`, x - 9, y - 8, { size: 7, color: UI.dim, weight: 800, font: UI.mono });
      text(ctx, `×${count}`, x + 8, y + 8, {
        size: 8, align: 'right', color: count > 0 ? '#fff6dd' : UI.faint, weight: 800, font: UI.mono,
      });
    }
    if (p.swiftT > 0) {
      text(ctx, isArabic(this.lang) ? `سرعة ${Math.ceil(p.swiftT)}ث` : `SWIFT ${Math.ceil(p.swiftT)}s`,
        22 + CONSUMABLES.length * 34 + 4, VH - 52, { size: 8, color: '#7ee787', weight: 800 });
    }
    if ((p.timeScale ?? 1) < 1 || this.slowFxT > 0) {
      text(ctx, isArabic(this.lang) ? 'زمن بطيء' : 'SLOW TIME', VW / 2, 44, {
        size: 9, align: 'center', color: UI.lumen, weight: 800, letter: 1.6, glow: 8,
      });
    }

    // --- secrets found
    if (this.def.secrets) {
      text(ctx, `${this.tr('secrets')} ${this.stageSecrets}/${this.def.secrets}`, VW - 20, VH - 22, {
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

    // --- حدث ديناميكي نشط + مهمة جانبية نشطة
    if (this.eventState?.active) {
      const ev = this.eventState.active;
      const remain = Math.max(0, Math.ceil(ev.expiresAtSec - this.eventClock));
      const label = ev.kind === 'challenge' && this.eventFx
        ? `${ev.notificationAr} · ${this.eventFx.progress}/${this.eventFx.goal} · ${remain}ث`
        : `${ev.notificationAr} · ${remain}ث`;
      panel(ctx, VW / 2 - 170, 52, 340, 20, { r: 10, fill: 'rgba(5,6,12,0.6)', border: 'rgba(255,179,71,0.35)' });
      text(ctx, label, VW / 2, 62, { size: 10, align: 'center', color: '#ffe9a8', weight: 700 });
    }
    const activeQuest = Object.entries(this.npcState?.quests || {})
      .find(([, q]) => q.status === 'active');
    if (activeQuest) {
      const [qid, q] = activeQuest;
      text(ctx, `مهمة جانبية: ${q.progress} تقدم`, VW - 20, 52, {
        size: 9, align: 'right', color: UI.dim, weight: 700,
      });
      void qid;
    }

    // --- hint
    if (this.hintT > 0 && this.def.hint && this.state === 'play') {
      const a = clamp01(this.hintT > 1.5 ? 1 : this.hintT / 1.5);
      panel(ctx, VW / 2 - 190, VH - 74, 380, 26, { r: 13, fill: 'rgba(5,6,12,0.55)', border: 'rgba(159,243,255,0.14)', alpha: a });
      text(ctx, isArabic(this.lang) && STAGE_AR[this.def.id] ? STAGE_AR[this.def.id].hint : this.def.hint, VW / 2, VH - 61, { size: 10, align: 'center', color: UI.text, alpha: a });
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
    text(ctx, expanded ? this.tr('areaMap') : this.tr('map'), x + 9, y + 11, { size: expanded ? 9 : 7, color: UI.faint, letter: 1.4, weight: 700 });
    const ox = x + pad, oy = y + pad + (expanded ? 8 : 7);
    const mapW = w - pad * 2, mapH = h - pad * 2 - 10;
    // Static terrain is pre-rendered once per size (thousands of cells would
    // otherwise be repainted every frame); only markers move per frame.
    const cacheKey = expanded ? 'big' : 'small';
    if (!this._miniCache) this._miniCache = {};
    let layer = this._miniCache[cacheKey];
    if (!layer) {
      layer = this._renderMiniLayer(mapW, mapH, cellW, cellH);
      this._miniCache[cacheKey] = layer;
    }
    if (layer) ctx.drawImage(layer, ox, oy);
    else this._paintMiniCells(ctx, ox, oy, cellW, cellH);
    const px = ox + (this.player.x / (this.map.w * TILE)) * mapW;
    const py = oy + (this.player.y / (this.map.h * TILE)) * mapH;
    const mark = (wx, wy, color, radius = 1.7) => {
      const mx = ox + (wx / (this.map.w * TILE)) * mapW;
      const my = oy + (wy / (this.map.h * TILE)) * mapH;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(mx, my, radius, 0, TAU); ctx.fill();
    };
    for (const cp of this.checkpoints || []) mark(cp.x, cp.y, cp.lit ? '#8ff0c8' : '#e7d18c', expanded ? 3 : 1.5);
    const showCaches = expanded || this.player?.abilityStats?.mapReveal
      || (this.player?.abilityStats?.secretRadius || 0) > 0
      || (this.player?.abilityStats?.treasureRadius || 0) > 0;
    if (showCaches) {
      const revealAll = (this.player?.abilityStats?.mapReveal || 0) > 0
        || (this.player?.abilityStats?.secretRadius || 0) > 0
        || (this.player?.abilityStats?.treasureRadius || 0) > 0;
      for (const cache of this.caches || []) {
        if (cache.opened) continue;
        // مخبأ الغرفة السرية لا يظهر على الخريطة قبل اكتشاف الغرفة.
        const hiddenRoom = (this.secretRooms || []).some((r) => !r.announced
          && Math.floor(cache.x / TILE) === r.cacheX && Math.floor(cache.y / TILE) === r.cacheY);
        if (hiddenRoom && !revealAll) continue;
        mark(cache.x, cache.y, '#c39cff', expanded ? 2.8 : 1.3);
      }
    }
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
    else text(ctx, this.tr('mapClose'), x + w - 12, y + 11, { size: 7, color: UI.dim, align: 'right' });
    ctx.restore();
  }

  _paintMiniCells(ctx, ox, oy, cellW, cellH) {
    for (let cy = 0; cy < this.map.h; cy++) {
      for (let cx = 0; cx < this.map.w; cx++) {
        let ch = this.map.grid[cy][cx];
        // الغرفة السرية غير المكتشفة تُرسم كمصمت حتى لا تفضحها الخريطة.
        const concealed = (this.secretRooms || []).some((r) => !r.announced
          && cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h);
        if (concealed) ch = '#';
        if (ch === ' ' || ch === '.') continue;
        ctx.fillStyle = ch === '^' || ch === 'v' ? 'rgba(255,105,120,0.85)' :
          ch === '=' ? 'rgba(159,243,255,0.72)' :
          ch === '~' ? 'rgba(70,150,210,0.65)' :
          ch === ':' ? 'rgba(190,150,100,0.72)' : 'rgba(165,177,205,0.7)';
        ctx.fillRect(ox + cx * cellW, oy + cy * cellH, Math.max(1, cellW * 0.86), Math.max(1, cellH * 0.78));
      }
    }
  }

  _renderMiniLayer(mapW, mapH, cellW, cellH) {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.ceil(mapW));
      c.height = Math.max(1, Math.ceil(mapH));
      const g = c.getContext && c.getContext('2d');
      if (!g) return null;
      this._paintMiniCells(g, 0, 0, cellW, cellH);
      return c;
    } catch { return null; }
  }

  _drawPrompt(ctx) {
    if (this.state !== 'play') return;
    const p = this.player;
    let msg = null;
    if (this.portal && this.portal.active && Math.hypot(this.portal.x - p.x, this.portal.y - p.y) < 46) {
      msg = this.tr('enterPortal');
    } else if (this.orb && !this.orb.taken && Math.hypot(this.orb.x - p.x, this.orb.y - p.y) < 40) {
      msg = this.tr('claimBoon');
    } else {
      const npc = this._nearNpc();
      if (npc) msg = `${NPC_STRINGS_AR.talk}: ${npc.def.nameAr} (E)`;
    }
    if (!msg) return;
    // Portal and boon trigger on proximity, so the prompt is a label, not a
    // key instruction.
    panel(ctx, VW / 2 - 74, 118, 148, 22, { r: 11, fill: 'rgba(5,6,12,0.6)', border: 'rgba(255,179,71,0.3)' });
    text(ctx, msg, VW / 2, 129, { size: 11, align: 'center', color: UI.text });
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
      text(ctx, this.tr('stageOf', { n: this.def.index + 1, total: this.game.levels.length }), VW / 2, VH / 2 - 22, {
        size: 10, align: 'center', color: UI.ember, letter: 4, weight: 700, alpha: a,
      });
      title(ctx, this.stageName(), VW / 2, VH / 2 + 2, { size: 30, sub: isArabic(this.lang) ? null : this.def.subtitle, glow: 16 });
      ctx.globalAlpha = a;
      ctx.globalAlpha = 1;
    }
    text(ctx, this.tr('pressBegin'), VW / 2, VH - 22, { size: 8.5, align: 'center', color: UI.faint, letter: 1.6, alpha: 0.6 + 0.4 * Math.sin(this.t * 3) });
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
    const rows = this._pauseRows();
    const gap = rows.length > 6 ? 24 : 28;
    const panelH = 96 + rows.length * gap;
    const panelY = Math.max(28, (VH - panelH) / 2);
    panel(ctx, VW / 2 - 140, panelY, 280, panelH, { r: 12, fill: 'rgba(9,12,22,0.92)', border: 'rgba(159,243,255,0.18)' });
    title(ctx, audioMode ? this.tr('settingsTitle') : this.tr('paused'), VW / 2, panelY + 32, { size: 20 });
    const y0 = panelY + 68;
    const hx = VW / 2 - 118;
    const hw = 236;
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
      } else if (row.kind === 'setting') {
        text(ctx, row.label, hx + 8, y, { size: 11.5, align: 'left', color: sel ? '#fff6dd' : UI.text, weight: sel ? 700 : 600 });
        text(ctx, String(row.value ?? ''), hx + hw - 8, y, { size: 11.5, align: 'right', color: sel ? UI.ember : UI.dim, weight: 700 });
      } else {
        text(ctx, row.label, VW / 2, y, { size: 12.5, align: 'center', color: sel ? '#fff6dd' : UI.text, weight: sel ? 700 : 600, letter: 0.6 });
      }
    }
    text(ctx, audioMode || this.pauseMode === 'settings' ? this.tr('hintPauseAdjust') : this.tr('hintPause'), VW / 2, panelY + panelH - 14, { size: 8.5, align: 'center', color: UI.faint, letter: 1.4 });
  }

  _drawDead(ctx) {
    const a = clamp01(this.stateT / 0.8);
    ctx.save();
    ctx.globalAlpha = a * 0.7;
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();
    text(ctx, this.tr('emberFades'), VW / 2, VH / 2 - 6, {
      size: 22, align: 'center', color: UI.violet, weight: 300, letter: 4, alpha: a,
      glow: 14, glowColor: UI.violet,
    });
    text(ctx, this.tr('returningFlame'), VW / 2, VH / 2 + 22, {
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
    title(ctx, this.tr('stageCleared'), VW / 2, 62, { size: 24, sub: this.stageName(), glow: 16 });
    const rows = [
      ['time', formatTime(r.timeMs), r.timeMs <= r.parMs ? `PAR ${formatTime(r.parMs)}` : `PAR ${formatTime(r.parMs)}`],
      ['emberMotes', `${r.motes} / ${this.def.targetMotes}`, ''],
      ['secrets', `${r.secrets} / ${r.secretsTotal}`, ''],
      ['foesSlain', `${r.enemiesSlain}`, ''],
      ['damageTaken', `${r.damageTaken}`, ''],
    ];
    const px = VW / 2 - 150;
    for (let i = 0; i < rows.length; i++) {
      const y = 118 + i * 26;
      text(ctx, this.tr(rows[i][0]), px, y, { size: 11.5, color: UI.dim, weight: 600, alpha: a });
      text(ctx, rows[i][1], px + 300, y, { size: 12, align: 'right', color: UI.text, weight: 700, font: UI.mono, alpha: a });
      if (rows[i][2]) text(ctx, rows[i][2], px + 300, y + 11, { size: 7.5, align: 'right', color: UI.faint, font: UI.mono, alpha: a });
    }
    const earned = this.results.earned || [];
    if (earned.length) {
      const y = 262;
      text(ctx, this.tr('achievementUnlocked'), VW / 2, y, { size: 8, align: 'center', color: UI.faint, letter: 2.6, alpha: a });
      let x = VW / 2 - (earned.length * 150) / 2 + 75;
      for (const id of earned) {
        const info = this.game.achievementInfo(id);
        text(ctx, info ? info.name : id, x, y + 16, { size: 11, align: 'center', color: UI.ember, weight: 700, alpha: a, glow: 6 });
        x += 150;
      }
    }
    const blink = 0.55 + 0.45 * Math.sin(this.t * 4);
    const label = this.results.hasNext ? this.tr('confirmNext') : this.tr('confirmReturn');
    text(ctx, label, VW / 2, VH - 26, { size: 10, align: 'center', color: UI.lumen, alpha: a * blink, letter: 1.6, weight: 700 });
  }
}

export { VW as PLAY_VW, VH as PLAY_VH };

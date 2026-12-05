/**
 * LUMENFALL :: core/save.js
 * Persistent profile: settings, stage progress, unlocked abilities,
 * achievements, records. Backed by localStorage with a versioned schema and
 * defensive parsing so a corrupted profile can never brick the game.
 */

export const SAVE_KEY = 'lumenfall.profile';
export const SAVE_VERSION = 3;

/** Ability ids are used by the player controller and by level gating. */
export const ABILITIES = [
  { id: 'bolt',  name: 'Ember Bolt',  desc: 'Cast a mote of living fire.',        icon: 'bolt',  stage: 0 },
  { id: 'dash',  name: 'Void Dash',   desc: 'Phase through danger. Pierces armour.', icon: 'dash', stage: 3 },
  { id: 'wings', name: 'Double Jump', desc: 'Jump once more while airborne.', icon: 'wings', stage: 4 },
  { id: 'nova',  name: 'Lumen Nova',  desc: 'Release the Ember in a shockwave.',  icon: 'nova',  stage: 2 },
  { id: 'glide', name: 'Ember Glide', desc: 'Ride the thermals downward.',        icon: 'glide', stage: 5 },
];
export const ABILITY_BY_ID = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

export const ACHIEVEMENTS = [
  { id: 'first_light',  name: 'First Light',        desc: 'Complete the Ashen Rampart.',            hidden: false },
  { id: 'voidwalker',   name: 'Voidwalker',         desc: 'Destroy 25 foes with the Void Dash.',    hidden: false },
  { id: 'mote_hoarder', name: 'Mote Hoarder',       desc: 'Gather 300 Ember Motes in total.',       hidden: false },
  { id: 'flawless',     name: 'Untouched',          desc: 'Clear any stage without taking damage.', hidden: false },
  { id: 'swift',        name: 'Swiftfoot',          desc: 'Clear a stage under its target time.',   hidden: false },
  { id: 'seeker',       name: 'Relic Seeker',       desc: 'Find every hidden cache in a stage.',    hidden: false },
  { id: 'warden',       name: 'Warden Broken',      desc: 'Defeat the Hollow Warden.',              hidden: false },
  { id: 'bellwright',   name: 'Silenced Bells',     desc: 'Defeat the Bellwright.',                 hidden: false },
  { id: 'unlit',        name: 'The Unlit Crown',    desc: 'Defeat Aurel and mend the sky.',         hidden: true  },
  { id: 'ascendant',    name: 'Ascendant',          desc: 'Earn every other achievement.',          hidden: true  },
];
export const ACHIEVEMENT_BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));

export const DEFAULT_SETTINGS = {
  music: 0.7,
  sfx: 0.85,
  ambient: 0.6,
  master: 0.9,
  shake: 0.8,
  flashes: true,
  damageNumbers: true,
  fullscreen: false,
  scanlines: false,
  bloomQuality: 2,      // 0 off · 1 low · 2 full
  showFps: false,
  assistMode: false,    // extra i-frames + slower ember drain
  difficulty: 1,        // 0 story · 1 normal · 2 hard
  aimAssist: false,
  dodgeWindow: 1,       // 0.5..1.5 multiplier
  reducedFlashes: false,
  bindings: null,       // BaseInput bindings snapshot, null = defaults
  mobileControls: true,
  mobileButtonSize: 1,
  mobileOpacity: 0.76,
  joystickSensitivity: 1,
  mobileLeftHanded: false,
  mobileCustomize: false,
  hideTouchWithGamepad: true,
  mobileLayout: {},
};

export function makeDefaultProfile() {
  return {
    version: SAVE_VERSION,
    createdAt: Date.now(),
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    progress: {
      clearedStages: [],        // stage ids
      unlockedStages: 1,        // count of stages the player may enter
      abilities: ['bolt'],
      motes: 0,
      bestTime: {},             // stageId -> ms
      bestScore: {},
      deaths: 0,
      playTimeMs: 0,
      secretsFound: {},         // stageId -> count
      checkpoint: null,         // { stageId, index } for "Continue"
      lastStageIndex: 0,
    },
    achievements: {},
    stats: {
      dashKills: 0,
      boltKills: 0,
      enemiesSlain: 0,
      damageTaken: 0,
      totalJumps: 0,
      bossKills: {},
    },
    seen: { intro: false, credits: false, tutorial: {} },
  };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Deep-merge `patch` into `base`, keeping base's shape as the contract. */
export function mergeDefaults(base, patch) {
  if (!isObj(patch)) return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(base)) {
    if (Array.isArray(base[k])) {
      out[k] = Array.isArray(patch[k]) ? patch[k].slice() : base[k].slice();
    } else if (isObj(base[k]) && !isObj(patch[k]) === false) {
      out[k] = isObj(patch[k]) ? mergeDefaults(base[k], patch[k]) : base[k];
    } else if (patch[k] !== undefined) {
      out[k] = patch[k];
    }
  }
  // Preserve unknown keys so forward-compatible data is not silently dropped.
  for (const k of Object.keys(patch)) if (!(k in base)) out[k] = patch[k];
  return out;
}

export class SaveManager {
  /**
   * @param {object} [opts]
   * @param {string} [opts.storage] 'local' | 'memory' — memory is used by tests.
   */
  constructor(opts = {}) {
    this.mode = opts.storage || 'local';
    this.available = this._probe();
    this.data = makeDefaultProfile();
    this._writeTimer = 0;
    this._dirty = false;
    this.listeners = new Set();
  }

  _probe() {
    if (this.mode === 'memory') return true;
    try {
      const k = '__lf_probe__';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return true;
    } catch {
      return false;
    }
  }

  _store() {
    if (this.mode === 'memory') {
      const map = this._mem || (this._mem = new Map());
      return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: (k) => { map.delete(k); },
      };
    }
    return {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => localStorage.setItem(k, v),
      removeItem: (k) => localStorage.removeItem(k),
    };
  }

  /* ------------------------------------------------------------------- io */
  load() {
    const raw = this._store().getItem(SAVE_KEY);
    if (!raw) { this.data = makeDefaultProfile(); return this.data; }
    try {
      const parsed = JSON.parse(raw);
      const version = parsed && parsed.version;
      this.data = mergeDefaults(makeDefaultProfile(), parsed);
      this.data.version = SAVE_VERSION;
      this.migrated = version !== SAVE_VERSION;
      // Integrity: never trust a malformed ability list.
      if (!Array.isArray(this.data.progress.abilities) || !this.data.progress.abilities.includes('bolt')) {
        this.data.progress.abilities = ['bolt'];
      }
      this.data.progress.abilities = this.data.progress.abilities.filter((a) => !!ABILITY_BY_ID[a]);
    } catch {
      this.data = makeDefaultProfile();
      this.corrupted = true;
    }
    return this.data;
  }

  save(immediate = true) {
    this._dirty = true;
    if (immediate) this.flush();
    return true;
  }

  /** Coalesced write used by the game loop (max ~2 writes/second). */
  queueSave() { this._dirty = true; }

  flush() {
    if (!this._dirty) return false;
    if (!this.available) { this._dirty = false; return false; }
    try {
      this._store().setItem(SAVE_KEY, JSON.stringify(this.data));
      this._dirty = false;
      return true;
    } catch {
      return false;
    }
  }

  reset() {
    this.data = makeDefaultProfile();
    try { this._store().removeItem(SAVE_KEY); } catch { /* ignore */ }
    this.save();
    this._emit();
  }

  wipeProgress() {
    const settings = this.data.settings;
    const fresh = makeDefaultProfile();
    fresh.settings = settings;
    this.data = fresh;
    this.save();
    this._emit();
  }

  /* -------------------------------------------------------------- settings */
  get settings() { return this.data.settings; }
  get progress() { return this.data.progress; }

  setSetting(key, value) {
    if (key in this.data.settings) {
      this.data.settings[key] = value;
      this.queueSave();
      this._emit();
    }
    return this.data.settings[key];
  }
  getSetting(key, fallback = undefined) {
    return key in this.data.settings ? this.data.settings[key] : fallback;
  }

  /* ------------------------------------------------------------- abilities */
  hasAbility(id) { return this.data.progress.abilities.includes(id); }

  unlockAbility(id) {
    if (!ABILITY_BY_ID[id]) return false;
    if (this.hasAbility(id)) return false;
    this.data.progress.abilities.push(id);
    this.save();
    this._emit();
    return true;
  }

  /* --------------------------------------------------------------- stages */
  isStageUnlocked(index) { return index < this.data.progress.unlockedStages; }

  unlockStage(index) {
    const next = Math.max(this.data.progress.unlockedStages, index + 1);
    if (next !== this.data.progress.unlockedStages) {
      this.data.progress.unlockedStages = next;
      this.save();
      this._emit();
      return true;
    }
    return false;
  }

  addMotes(n) {
    this.data.progress.motes += n;
    this.queueSave();
  }

  /**
   * @param {object} r result record
   * @param {string} r.stageId
   * @param {number} r.index
   * @param {number} r.timeMs
   * @param {number} r.motes
   * @param {number} r.secrets
   * @param {number} r.secretsTotal
   * @param {number} r.damageTaken
   * @param {number} r.dashKills
   * @param {number} r.boltKills
   * @param {number} r.enemiesSlain
   * @param {boolean} r.bossDefeated
   * @param {boolean} [r.assist]
   * @returns {string[]} newly earned achievement ids
   */
  completeStage(r) {
    const p = this.data.progress;
    if (!p.clearedStages.includes(r.stageId)) p.clearedStages.push(r.stageId);
    p.unlockedStages = Math.max(p.unlockedStages, r.index + 2);
    p.lastStageIndex = r.index;
    p.checkpoint = null;
    if (!p.bestTime[r.stageId] || r.timeMs < p.bestTime[r.stageId]) p.bestTime[r.stageId] = r.timeMs;
    const score = r.motes * 10 + r.secrets * 250 - r.damageTaken * 5;
    if (p.bestScore[r.stageId] == null || score > p.bestScore[r.stageId]) p.bestScore[r.stageId] = score;
    if (r.secrets > (p.secretsFound[r.stageId] || 0)) p.secretsFound[r.stageId] = r.secrets;
    void r.assist;

    const earned = [];
    const grant = (id) => {
      if (!this.data.achievements[id]) {
        this.data.achievements[id] = Date.now();
        earned.push(id);
      }
    };
    if (r.index === 0) grant('first_light');
    if (r.damageTaken === 0) grant('flawless');
    if (r.parMs && r.timeMs <= r.parMs) grant('swift');
    if (r.secretsTotal > 0 && r.secrets >= r.secretsTotal) grant('seeker');
    if (r.bossId === 'warden') grant('warden');
    if (r.bossId === 'bellwright') grant('bellwright');
    if (r.bossId === 'aurel') grant('unlit');
    this._checkMeta(earned);
    this.save();
    this._emit();
    return earned;
  }

  /** Fold a level's combat telemetry into lifetime stats, then test achievements. */
  recordCombat(t) {
    const s = this.data.stats;
    s.dashKills += t.dashKills || 0;
    s.boltKills += t.boltKills || 0;
    s.enemiesSlain += t.enemiesSlain || 0;
    s.damageTaken += t.damageTaken || 0;
    s.totalJumps += t.jumps || 0;
    if (t.bossId) s.bossKills[t.bossId] = (s.bossKills[t.bossId] || 0) + 1;
    this.data.progress.motes += t.motes || 0;
    this.data.progress.deaths += t.deaths || 0;
    this.data.progress.playTimeMs += t.playTimeMs || 0;
    const earned = [];
    const grant = (id) => {
      if (!this.data.achievements[id]) { this.data.achievements[id] = Date.now(); earned.push(id); }
    };
    if (s.dashKills >= 25) grant('voidwalker');
    if (this.data.progress.motes >= 300) grant('mote_hoarder');
    this._checkMeta(earned);
    this.save();
    return earned;
  }

  _checkMeta(earned) {
    const others = ACHIEVEMENTS.filter((a) => a.id !== 'ascendant');
    if (others.every((a) => this.data.achievements[a.id]) && !this.data.achievements.ascendant) {
      this.data.achievements.ascendant = Date.now();
      earned.push('ascendant');
    }
  }

  isEarned(id) { return !!this.data.achievements[id]; }
  earnedCount() { return Object.keys(this.data.achievements).length; }

  /* ------------------------------------------------------------- checkpoint */
  setCheckpoint(stageId, index) {
    this.data.progress.checkpoint = { stageId, index };
    this.queueSave();
  }
  clearCheckpoint() {
    this.data.progress.checkpoint = null;
    this.queueSave();
  }
  hasContinue() { return !!this.data.progress.checkpoint; }

  /* --------------------------------------------------------------- events */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit() { for (const fn of this.listeners) { try { fn(this.data); } catch { /* ignore */ } } }

  /** Tick used by the game loop to coalesce writes. */
  update(dt) {
    this._writeTimer += dt;
    if (this._writeTimer > 0.5) {
      this._writeTimer = 0;
      if (this._dirty) this.flush();
    }
  }
}

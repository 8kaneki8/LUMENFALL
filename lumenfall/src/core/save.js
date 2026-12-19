/**
 * LUMENFALL :: core/save.js
 * Persistent profile: settings, stage progress, unlocked abilities,
 * achievements, records. Backed by localStorage with a versioned schema and
 * defensive parsing so a corrupted profile can never brick the game.
 */

import {
  ABILITY_DEFS, ABILITY_MAP, SKILL_MAP, normalizeSkillState,
  buySkill as buySkillPure, respecSkills as respecSkillsPure,
  skillPointsForProgress,
} from './abilities.js';
import { createNpcState, normalizeNpcState } from './npcs.js';
import { createLoadoutState, normalizeLoadouts } from './loadouts.js';
import { createGuidanceState, normalizeGuidanceState } from './guidance.js';
import {
  createSkinState, normalizeSkinState, claimUnlockedSkins,
  buySkin as buySkinPure, selectSkin as selectSkinPure,
  grantSkin as grantSkinPure, listSkins, selectedSkin as selectedSkinDef,
} from './skins.js';

export const SAVE_KEY = 'lumenfall.profile';
export const SAVE_VERSION = 5; // v5: عناصر استهلاكية + New Game Plus (ترحيل آمن من v4 بالدمج)
export const PROFILE_FORMAT = 'lumenfall-profile';

/** Legacy English names for the original five; Arabic is canonical for all. */
const LEGACY_ABILITY_EN = {
  bolt: ['Ember Bolt', 'Cast a mote of living fire.'],
  dash: ['Void Dash', 'Phase through danger. Pierces armour.'],
  wings: ['Double Jump', 'Jump once more while airborne.'],
  nova: ['Lumen Nova', 'Release the Ember in a shockwave.'],
  glide: ['Ember Glide', 'Ride the thermals downward.'],
};

/** Ability ids are used by the player controller and by level gating. */
export const ABILITIES = ABILITY_DEFS.map((a) => ({
  id: a.id,
  name: LEGACY_ABILITY_EN[a.id]?.[0] || a.nameAr,
  nameAr: a.nameAr,
  desc: LEGACY_ABILITY_EN[a.id]?.[1] || a.descAr,
  descAr: a.descAr,
  icon: a.icon,
  stage: a.unlock.type === 'stage' ? a.unlock.stage : (a.id === 'bolt' ? 0 : null),
  category: a.category,
  unlock: a.unlock,
  emberCost: a.emberCost,
  cooldown: a.cooldown,
  maxLevel: a.maxLevel,
}));
export const ABILITY_BY_ID = Object.fromEntries(ABILITIES.map((a) => [a.id, a]));

export const EQUIPMENT_SLOTS = ['weapon', 'armor', 'trinket'];
export const QUEST_STATUSES = ['available', 'active', 'completed', 'failed'];
/** خبرة المستوى التالي (تراكمية داخل المستوى الحالي). */
export const xpForLevel = (level) => 80 + Math.max(1, Math.floor(level) || 1) * 40;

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

/**
 * حدود إعدادات إمكانية الوصول — مصدر واحد للحقيقة للقوائم واللعب:
 * - shake: مضاعف اهتزاز الشاشة 0 (إيقاف كامل) .. 1، خطوة مقترحة 0.1.
 * - textScale: مضاعف حجم النص 0.85 .. 1.4 (يوائم clamp في ui.js)، خطوة 0.1.
 * - highContrast: boolean فقط.
 * المفاتيح الجديدة تُضاف عبر mergeDefaults، فالحفظ القديم يرحَّل دون كسر:
 * أي مفتاح غائب يأخذ الافتراضي، وأي قيمة تالفة تُنقّى في sanitizeProfile.
 */
export const ACCESSIBILITY_LIMITS = Object.freeze({
  shake: Object.freeze({ min: 0, max: 1, step: 0.1, fallback: 0.8 }),
  textScale: Object.freeze({ min: 0.85, max: 1.4, step: 0.1, fallback: 1 }),
});

export const DEFAULT_SETTINGS = {
  music: 0.7,
  sfx: 0.85,
  ambient: 0.6,
  master: 0.9,
  shake: 0.8,           // اهتزاز الشاشة 0..1 (0 = إيقاف)
  textScale: 1,         // حجم النص 0.85..1.4
  highContrast: false,  // تباين عالٍ للنصوص والواجهة
  flashes: true,
  damageNumbers: true,
  fullscreen: false,
  scanlines: false,
  bloomQuality: 2,      // 0 off · 1 low · 2 full
  showFps: false,
  assistMode: false,    // extra i-frames + slower ember drain
  difficulty: 1,        // 0 story · 1 normal · 2 hard · 3 nightmare (كابوس)
  aimAssist: false,
  dodgeWindow: 1,       // 0.5..1.5 multiplier
  reducedFlashes: false,
  language: 'ar',       // 'ar' | 'en' — Arabic first for this build's owner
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
      // --- توسعة v4: قدرات/مهارات/مستوى/حقيبة/مهام/اكتشاف/سفر سريع
      abilityLevels: { bolt: 1 },   // id -> level (abilities[] تبقى مصدر التوافق)
      skills: { points: 0, spent: 0, unlocked: [] },
      skillPointsEarned: 0,         // مجموع ما مُنح تاريخيًا (يمنع التكرار)
      level: 1,
      xp: 0,
      inventory: { items: { ember_flask: 2, lumen_vial: 1, ward_tonic: 1, swift_elixir: 1 }, capacity: 99 },
      equipment: { weapon: null, armor: null, trinket: null },
      relics: [],                   // relic ids
      quests: {},                   // questId -> {status, progress, updatedAt}
      discoveredEnemies: [],        // enemy kind ids (موسوعة الوحوش)
      // موسوعة الأنواع (bestiary-data): { seen:{speciesId:ts}, kills:{speciesId:n} }
      // هذا هو الاسم الموحّد الذي تقرأه القائمة ويكتبه اللعب.
      bestiaryProgress: { seen: {}, kills: {} },
      discoveredAreas: [],          // area/stage ids
      fastTravel: { unlocked: [], last: null },
      // --- v5: New Game Plus + حزمة عناصر بداية تُمنح مرة واحدة
      ngPlus: 0,              // عدد دورات NG+ المبدوءة
      gameCompleted: false,   // أُنهيت آخر مرحلة مرة على الأقل
      starterItemsGranted: true, // الحزمة موجودة في المخزون الافتراضي أعلاه
      // --- أنظمة نقية مدمجة (حقول إضافية، ترحيل آمن بالدمج دون رفع الإصدار):
      npcState: createNpcState(),       // قرارات/علاقات/سمعة/مهام جانبية (npcs.js)
      loadouts: createLoadoutState(),   // 3 مجموعات تجهيز + تآزر (loadouts.js)
      guidance: createGuidanceState(),  // تعريف قدرات/تلميحات/أداء (guidance.js)
      encountersDone: {},               // مواقف مصممة منجزة (encounters.js)
      skins: createSkinState(),         // مظاهر سيندرا {owned, selected} (skins.js)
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


const clampNum = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** أسماء بديلة محتملة من حفظ/استيراد قديم -> المفتاح القانوني. */
const ACCESSIBILITY_ALIASES = {
  screenShake: 'shake',
  textSize: 'textScale',
  uiTextScale: 'textScale',
  highContrastMode: 'highContrast',
  contrast: 'highContrast',
};

/**
 * تنقية قيمة إعداد وصول واحدة. ترجع undefined لقيمة غير قابلة للفهم
 * (فيحتفظ المستدعي بالقيمة الحالية/الافتراضية بدل تصفير تفضيل اللاعب).
 * الأرقام تُحصر في حدودها وتُقرَّب لخطوات 0.05 حتى لا تتراكم كسور عائمة.
 */
export function normalizeAccessibilitySetting(key, value) {
  if (key === 'highContrast') {
    if (value === true || value === 1 || value === 'true') return true;
    if (value === false || value === 0 || value === 'false') return false;
    return undefined;
  }
  const lim = ACCESSIBILITY_LIMITS[key];
  if (!lim) return undefined;
  if (typeof value === 'boolean' || value == null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  const snapped = Math.round(Math.min(lim.max, Math.max(lim.min, n)) * 20) / 20;
  return Math.min(lim.max, Math.max(lim.min, snapped));
}

/**
 * ترحيل + تنقية إعدادات الوصول داخل كائن settings (يُعدَّل في مكانه):
 * - مفتاح غائب/تالف -> الافتراضي (حفظ قديم لا يعرف textScale/highContrast).
 * - اسم بديل قديم يُنقل للقانوني فقط إن كان القانوني غائبًا أو تالفًا،
 *   ثم يُحذف البديل حتى لا يبقى مصدرا حقيقة متنازعين.
 * - قيمة صالحة خارج المدى تُحصر لا تُرفض (shake=2 -> 1، textScale=9 -> 1.4).
 */
export function sanitizeAccessibilitySettings(settings) {
  if (!isObj(settings)) return settings;
  for (const [alias, key] of Object.entries(ACCESSIBILITY_ALIASES)) {
    if (!(alias in settings)) continue;
    if (normalizeAccessibilitySetting(key, settings[key]) === undefined) {
      const migrated = normalizeAccessibilitySetting(key, settings[alias]);
      if (migrated !== undefined) settings[key] = migrated;
    }
    delete settings[alias];
  }
  settings.shake = normalizeAccessibilitySetting('shake', settings.shake)
    ?? ACCESSIBILITY_LIMITS.shake.fallback;
  settings.textScale = normalizeAccessibilitySetting('textScale', settings.textScale)
    ?? ACCESSIBILITY_LIMITS.textScale.fallback;
  settings.highContrast = normalizeAccessibilitySetting('highContrast', settings.highContrast) ?? false;
  return settings;
}

const cleanIdList = (v, valid = null) => {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const id of v) {
    if (typeof id === 'string' && id && !out.includes(id) && (!valid || valid(id))) out.push(id);
  }
  return out;
};

/**
 * تنقية ملف بعد الدمج/الاستيراد: قيم افتراضية آمنة لأي حقل تالف،
 * دون حذف تقدم صالح. تُستدعى في load/importProfile فقط.
 */
export function sanitizeProfile(data) {
  if (!isObj(data)) return makeDefaultProfile();
  data.version = SAVE_VERSION;
  const p = data.progress;
  p.abilities = cleanIdList(p.abilities, (id) => !!ABILITY_MAP[id]);
  if (!p.abilities.includes('bolt')) p.abilities.unshift('bolt');
  p.abilityLevels = isObj(p.abilityLevels) ? p.abilityLevels : {};
  for (const id of Object.keys(p.abilityLevels)) {
    if (!ABILITY_MAP[id]) { delete p.abilityLevels[id]; continue; }
    p.abilityLevels[id] = Math.round(clampNum(p.abilityLevels[id], 1, ABILITY_MAP[id].maxLevel, 1));
    if (!p.abilities.includes(id)) p.abilities.push(id);
  }
  for (const id of p.abilities) if (!p.abilityLevels[id]) p.abilityLevels[id] = 1;

  // ترحيل أشكال قديمة كتبتها القائمة قبل التوحيد:
  //  - progress.skillState {points,spent,unlocked} -> progress.skills
  //  - progress.skills كمصفوفة عقد -> كائن حالة
  //  - progress.grantedAbilities -> abilities/abilityLevels
  //  - progress.equipped {weapon,cloak,relic,charm} -> equipment {weapon,armor,trinket}
  if (isObj(p.skillState) && Array.isArray(p.skillState.unlocked)) {
    const cur = isObj(p.skills) && Array.isArray(p.skills.unlocked) ? p.skills : null;
    if (!cur || (p.skillState.unlocked.length > cur.unlocked.length)) p.skills = p.skillState;
  }
  delete p.skillState;
  if (Array.isArray(p.skills)) p.skills = { points: 0, spent: 0, unlocked: p.skills.slice() };
  if (Array.isArray(p.grantedAbilities)) {
    for (const id of p.grantedAbilities) {
      if (ABILITY_MAP[id] && !p.abilities.includes(id)) {
        p.abilities.push(id);
        if (!p.abilityLevels[id]) p.abilityLevels[id] = 1;
      }
    }
    delete p.grantedAbilities;
  }
  if (isObj(p.equipped)) {
    p.equipment = isObj(p.equipment) ? p.equipment : {};
    const slotMap = { weapon: 'weapon', cloak: 'armor', armor: 'armor', relic: 'trinket', charm: 'trinket', trinket: 'trinket' };
    for (const [slot, itemId] of Object.entries(p.equipped)) {
      const target = slotMap[slot];
      if (target && typeof itemId === 'string' && itemId && !p.equipment[target]) {
        p.equipment[target] = itemId;
      }
    }
    delete p.equipped;
  }

  // مهارات: إسقاط عقد بلا متطلباتها حتى تستقر القائمة.
  p.skills = normalizeSkillState(p.skills);
  let pruned = true;
  while (pruned) {
    pruned = false;
    p.skills.unlocked = p.skills.unlocked.filter((id) => {
      const ok = SKILL_MAP[id].requires.every((r) => p.skills.unlocked.includes(r));
      if (!ok) pruned = true;
      return ok;
    });
  }
  p.skills = normalizeSkillState(p.skills);
  p.skills.points = Math.round(clampNum(p.skills.points, 0, 999, 0));
  p.skillPointsEarned = Math.round(clampNum(p.skillPointsEarned, 0, 999,
    p.skills.points + p.skills.spent));
  p.level = Math.round(clampNum(p.level, 1, 99, 1));
  p.xp = Math.round(clampNum(p.xp, 0, 1000000, 0));

  p.inventory = isObj(p.inventory) ? p.inventory : { items: {}, capacity: 40 };
  p.inventory.capacity = Math.max(99, Math.round(clampNum(p.inventory.capacity, 1, 999, 99)));
  p.inventory.items = isObj(p.inventory.items) ? p.inventory.items : {};
  for (const [id, n] of Object.entries(p.inventory.items)) {
    const count = Math.floor(Number(n));
    if (!id || !Number.isFinite(count) || count <= 0) delete p.inventory.items[id];
    else p.inventory.items[id] = Math.min(count, 9999);
  }
  p.equipment = isObj(p.equipment) ? p.equipment : {};
  for (const slot of EQUIPMENT_SLOTS) {
    if (typeof p.equipment[slot] !== 'string' || !p.equipment[slot]) p.equipment[slot] = null;
  }
  p.relics = cleanIdList(p.relics);
  p.quests = isObj(p.quests) ? p.quests : {};
  for (const [id, q] of Object.entries(p.quests)) {
    if (!isObj(q) || !QUEST_STATUSES.includes(q.status)) { delete p.quests[id]; continue; }
    q.progress = clampNum(q.progress, 0, 1000000, 0);
    q.updatedAt = clampNum(q.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0);
  }
  p.discoveredEnemies = cleanIdList(p.discoveredEnemies);
  // موسوعة الأنواع: الاحتفاظ بمعرفات bst- فقط وبقيم رقمية سليمة.
  {
    const raw = isObj(p.bestiaryProgress) ? p.bestiaryProgress : {};
    const clean = { seen: {}, kills: {} };
    if (isObj(raw.seen)) {
      for (const [id, v] of Object.entries(raw.seen)) {
        if (/^bst-[a-z]+-[a-z]+-\d+$/.test(id)) clean.seen[id] = clampNum(v, 0, Number.MAX_SAFE_INTEGER, 0);
      }
    }
    if (isObj(raw.kills)) {
      for (const [id, v] of Object.entries(raw.kills)) {
        const n = Math.floor(Number(v));
        if (/^bst-[a-z]+-[a-z]+-\d+$/.test(id) && n > 0) clean.kills[id] = Math.min(n, 999999);
      }
    }
    p.bestiaryProgress = clean;
  }
  p.discoveredAreas = cleanIdList(p.discoveredAreas);
  p.fastTravel = isObj(p.fastTravel) ? p.fastTravel : { unlocked: [], last: null };
  p.fastTravel.unlocked = cleanIdList(p.fastTravel.unlocked);
  if (typeof p.fastTravel.last !== 'string' ||
      !p.fastTravel.unlocked.includes(p.fastTravel.last)) p.fastTravel.last = null;
  // أنظمة نقية مدمجة: تنقية آمنة لحفظ قديم يفتقد الحقول (mergeDefaults
  // يملؤها افتراضيًا) أو يحمل قيمًا تالفة/معرفات غير مفتوحة.
  p.npcState = normalizeNpcState(p.npcState);
  p.loadouts = normalizeLoadouts(p.loadouts, {
    abilities: p.abilities, clearedStages: p.clearedStages,
  });
  p.guidance = normalizeGuidanceState(p.guidance);
  p.encountersDone = isObj(p.encountersDone)
    ? Object.fromEntries(Object.entries(p.encountersDone).filter(([k, v]) => k && v).slice(0, 200)) : {};
  p.ngPlus = Math.round(clampNum(p.ngPlus, 0, 99, 0));
  p.gameCompleted = p.gameCompleted === true ||
    (Array.isArray(p.clearedStages) && p.clearedStages.includes('broken-empire-4'));
  // سكنات سيندرا: تنقية + مطالبة بما استوفى شرطه من التقدم الحالي، فيبقى
  // مملوكًا حتى بعد تصفير NG+. حفظ قديم بلا الحقل يأخذ الافتراضي من الدمج،
  // وأي شكل بديل/تالف يُنقّى في skins.js دون مساس بباقي التقدم.
  p.skins = normalizeSkinState(p.skins, p);
  // حزمة بداية العناصر الاستهلاكية: تُمنح مرة واحدة فقط (حفظ قديم أو جديد).
  if (p.starterItemsGranted !== true) {
    p.starterItemsGranted = true;
    const starter = { ember_flask: 2, lumen_vial: 1, ward_tonic: 1, swift_elixir: 1 };
    for (const [id, n] of Object.entries(starter)) {
      p.inventory.items[id] = Math.min(9999, (p.inventory.items[id] || 0) + n);
    }
  }
  // إعدادات الوصول: ترحيل آمن لحفظ قديم (مفاتيح غائبة/أسماء بديلة/قيم تالفة)
  // دون المساس بأي تقدم أو إعداد آخر.
  data.settings = sanitizeAccessibilitySettings(
    isObj(data.settings) ? data.settings : { ...DEFAULT_SETTINGS });
  data.settings.difficulty = Math.round(clampNum(data.settings.difficulty, 0, 3, 1));
  return data;
}

/** تحقق بنيوي لملف مستورد قبل قبوله. يعيد {ok, errors, profile?}. */
export function validateProfile(input) {
  const errors = [];
  let parsed = input;
  if (typeof input === 'string') {
    try { parsed = JSON.parse(input); } catch { return { ok: false, errors: ['invalid-json'] }; }
  }
  if (!isObj(parsed)) return { ok: false, errors: ['not-an-object'] };
  // صيغة التصدير المغلفة أو ملف خام.
  const raw = parsed.format === PROFILE_FORMAT ? parsed.profile : parsed;
  if (parsed.format === PROFILE_FORMAT && !isObj(raw)) errors.push('missing-profile');
  if (!isObj(raw)) return { ok: false, errors: [...errors, 'not-an-object'] };
  if (raw.version != null && (!Number.isFinite(Number(raw.version)) || Number(raw.version) > SAVE_VERSION)) {
    errors.push('unsupported-version');
  }
  if (raw.progress != null && !isObj(raw.progress)) errors.push('bad-progress');
  if (raw.settings != null && !isObj(raw.settings)) errors.push('bad-settings');
  if (errors.length) return { ok: false, errors };
  // قبل الدمج: نقل أسماء الوصول البديلة للقانونية، وإلا ملأ الدمج الافتراضي
  // فوقها وضاعت قيمة اللاعب القديمة.
  if (isObj(raw.settings)) sanitizeAccessibilitySettings(raw.settings);
  const profile = sanitizeProfile(mergeDefaults(makeDefaultProfile(), raw));
  return { ok: true, errors: [], profile, fromVersion: raw.version ?? null };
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
      if (parsed && isObj(parsed.settings)) sanitizeAccessibilitySettings(parsed.settings);
      this.data = sanitizeProfile(mergeDefaults(makeDefaultProfile(), parsed));
      this.migrated = version !== SAVE_VERSION;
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
    // أسماء الوصول البديلة تُكتب في مفتاحها القانوني الواحد.
    const canonical = ACCESSIBILITY_ALIASES[key] || key;
    if (canonical in this.data.settings) {
      let next = value;
      if (canonical === 'shake' || canonical === 'textScale' || canonical === 'highContrast') {
        next = normalizeAccessibilitySetting(canonical, value);
        // قيمة غير مفهومة لا تمسح تفضيل اللاعب الحالي ولا تُحفظ.
        if (next === undefined) return this.data.settings[canonical];
      }
      this.data.settings[canonical] = next;
      this.queueSave();
      this._emit();
    }
    return this.data.settings[canonical];
  }
  getSetting(key, fallback = undefined) {
    const canonical = ACCESSIBILITY_ALIASES[key] || key;
    return canonical in this.data.settings ? this.data.settings[canonical] : fallback;
  }

  /* ------------------------------------------------------------- abilities */
  hasAbility(id) { return this.data.progress.abilities.includes(id); }

  unlockAbility(id, level = 1) {
    if (!ABILITY_BY_ID[id]) return false;
    const p = this.data.progress;
    const lv = Math.min(ABILITY_BY_ID[id].maxLevel, Math.max(1, Math.floor(level) || 1));
    const had = this.hasAbility(id);
    if (!had) p.abilities.push(id);
    p.abilityLevels[id] = Math.max(p.abilityLevels[id] || 0, lv);
    if (had && p.abilityLevels[id] === lv) return false;
    this.save();
    this._emit();
    return true;
  }

  abilityLevel(id) { return this.data.progress.abilityLevels?.[id] || 0; }

  setAbilityLevel(id, level) {
    if (!ABILITY_BY_ID[id] || !this.hasAbility(id)) return false;
    this.data.progress.abilityLevels[id] =
      Math.min(ABILITY_BY_ID[id].maxLevel, Math.max(1, Math.floor(level) || 1));
    this.queueSave();
    return true;
  }

  /* ------------------------------------------------- مهارات ومستوى وخبرة */
  get skills() { return this.data.progress.skills; }

  /** منح نقاط المهارة المستحقة من التقدم مرة واحدة فقط (ترحيل آمن للقديم). */
  awardProgressSkillPoints() {
    const p = this.data.progress;
    const secrets = Object.values(p.secretsFound || {})
      .reduce((sum, n) => sum + (Number(n) || 0), 0);
    const bosses = Object.keys(this.data.stats.bossKills || {}).length;
    const entitled = skillPointsForProgress({
      clearedStages: p.clearedStages.length, bossesDefeated: bosses,
      secretsFound: secrets, level: p.level,
    });
    const delta = Math.max(0, entitled - (p.skillPointsEarned || 0));
    if (delta > 0) {
      p.skills.points += delta;
      p.skillPointsEarned = entitled;
      this.queueSave();
    }
    return delta;
  }

  grantSkillPoints(n) {
    const amount = Math.max(0, Math.floor(n) || 0);
    this.data.progress.skills.points += amount;
    this.data.progress.skillPointsEarned += amount;
    if (amount) this.queueSave();
    return this.data.progress.skills.points;
  }

  /** شراء عقدة مهارة؛ يفتح قدرتها تلقائيًا. يعيد نتيجة الدالة النقية. */
  buySkillNode(nodeId) {
    const result = buySkillPure(this.data.progress.skills, nodeId);
    if (!result.ok) return result;
    this.data.progress.skills = result.state;
    if (result.grantedAbility) this.unlockAbility(result.grantedAbility);
    this.save();
    this._emit();
    return result;
  }

  respecSkills() {
    const p = this.data.progress;
    // إعادة التعيين تسحب القدرات التي منحتها العقد وحدها (unlock.type==='skill')
    // حتى لا تبقى القدرات مجانية بعد استرداد النقاط.
    for (const nodeId of p.skills.unlocked || []) {
      const granted = SKILL_MAP[nodeId]?.grantsAbility;
      if (granted && ABILITY_MAP[granted]?.unlock?.type === 'skill') {
        p.abilities = p.abilities.filter((id) => id !== granted);
        delete p.abilityLevels[granted];
      }
    }
    p.skills = respecSkillsPure(p.skills);
    this.save();
    this._emit();
    return p.skills;
  }

  /** إضافة خبرة؛ يعيد {level, xp, levelsGained}. كل مستوى = نقطة مهارة. */
  addXp(amount) {
    const p = this.data.progress;
    p.xp += Math.max(0, Math.floor(amount) || 0);
    let levelsGained = 0;
    while (p.level < 99 && p.xp >= xpForLevel(p.level)) {
      p.xp -= xpForLevel(p.level);
      p.level += 1;
      levelsGained += 1;
    }
    if (levelsGained) this.awardProgressSkillPoints();
    this.queueSave();
    return { level: p.level, xp: p.xp, levelsGained };
  }

  /* ------------------------------------------- حقيبة ومعدات وآثار ومهام */
  addItem(itemId, count = 1) {
    if (!itemId || typeof itemId !== 'string') return 0;
    const inv = this.data.progress.inventory;
    const used = Object.values(inv.items).reduce((a, b) => a + b, 0);
    const add = Math.max(0, Math.min(Math.floor(count) || 0, inv.capacity - used));
    if (add > 0) { inv.items[itemId] = (inv.items[itemId] || 0) + add; this.queueSave(); }
    return inv.items[itemId] || 0;
  }
  removeItem(itemId, count = 1) {
    const inv = this.data.progress.inventory;
    const have = inv.items[itemId] || 0;
    const take = Math.min(have, Math.max(0, Math.floor(count) || 0));
    if (take > 0) {
      inv.items[itemId] = have - take;
      if (inv.items[itemId] <= 0) delete inv.items[itemId];
      this.queueSave();
    }
    return take;
  }
  itemCount(itemId) { return this.data.progress.inventory.items[itemId] || 0; }

  equip(slot, itemId) {
    if (!EQUIPMENT_SLOTS.includes(slot)) return false;
    this.data.progress.equipment[slot] =
      (typeof itemId === 'string' && itemId) ? itemId : null;
    this.queueSave();
    return true;
  }

  /* ------------------------------------------------ New Game Plus */
  markGameCompleted() {
    if (!this.data.progress.gameCompleted) {
      this.data.progress.gameCompleted = true;
      this.syncSkinUnlocks(); // يفتح سكن «جمرة التاج»
      this.queueSave();
    }
    return true;
  }

  /**
   * بدء دورة NG+: تصفير تقدم المراحل فقط، مع الاحتفاظ بالقدرات والمهارات
   * والمستوى والحقيبة والمعدات والآثار والموسوعة والإنجازات. الصعوبة الأعلى
   * تأتي من ngPlus داخل computeDynamicDifficulty. يرجع رقم الدورة أو 0
   * إن لم تُنهَ اللعبة بعد.
   */
  startNewGamePlus() {
    const p = this.data.progress;
    if (!p.gameCompleted) return 0;
    this.syncSkinUnlocks(); // المطالبة قبل تصفير المراحل/الأسرار حتى لا تضيع السكنات
    p.ngPlus = Math.min(99, (p.ngPlus || 0) + 1);
    p.clearedStages = [];
    p.unlockedStages = 1;
    p.checkpoint = null;
    p.lastStageIndex = 0;
    p.secretsFound = {};
    p.quests = {};
    p.fastTravel = { unlocked: [], last: null };
    // الشخصيات تتذكر قراراتك وعلاقاتك عبر الدورات، لكن مهامها الجانبية
    // ونهايات أحداثها تُعاد لتلعبها من جديد في الدورة التالية.
    p.npcState = normalizeNpcState(p.npcState);
    p.npcState.quests = {};
    for (const flag of Object.keys(p.npcState.flags)) {
      if (flag.startsWith('ending-claimed:')) delete p.npcState.flags[flag];
    }
    // مكافأة بداية الدورة: قارورتا شفاء وقارورة نور.
    this.addItem('ember_flask', 2);
    this.addItem('lumen_vial', 1);
    this.queueSave();
    return p.ngPlus;
  }

  addRelic(relicId) {
    if (!relicId || this.data.progress.relics.includes(relicId)) return false;
    this.data.progress.relics.push(relicId);
    this.queueSave();
    return true;
  }

  setQuest(questId, status, progress = 0) {
    if (!questId || !QUEST_STATUSES.includes(status)) return false;
    this.data.progress.quests[questId] = {
      status, progress: Math.max(0, Number(progress) || 0), updatedAt: Date.now(),
    };
    this.queueSave();
    return true;
  }
  questStatus(questId) { return this.data.progress.quests[questId]?.status || null; }

  /* --------------------------------- أنظمة نقية: شخصيات/مجموعات/إرشاد */
  /** حفظ حالة الشخصيات بعد تنقيتها (قرارات/علاقات/مهام جانبية). */
  setNpcState(state) {
    this.data.progress.npcState = normalizeNpcState(state);
    this.queueSave();
    return this.data.progress.npcState;
  }
  get npcState() { return this.data.progress.npcState; }

  /** حفظ مجموعات التجهيز منقّاة ضد قدرات اللاعب وتقدمه الحاليين. */
  setLoadouts(state) {
    const p = this.data.progress;
    p.loadouts = normalizeLoadouts(state, {
      abilities: p.abilities, clearedStages: p.clearedStages,
    });
    this.queueSave();
    return p.loadouts;
  }
  get loadouts() { return this.data.progress.loadouts; }

  /** حفظ حالة الإرشاد (تعريف قدرات/تلميحات/عينات أداء) بعد تنقيتها. */
  setGuidance(state) {
    this.data.progress.guidance = normalizeGuidanceState(state);
    this.queueSave();
    return this.data.progress.guidance;
  }
  get guidance() { return this.data.progress.guidance; }

  /* ------------------------------------------------- سكنات سيندرا */
  get skins() { return this.data.progress.skins; }

  /** تعريف السكن المُجهَّز حاليًا (للرسم في القائمة واللعب). */
  selectedSkin() {
    return selectedSkinDef(this.data.progress.skins, this.data.progress);
  }

  /** قائمة السكنات بحالاتها للقائمة العربية (مجهز/مفتوح/قابل للشراء/مقفل). */
  skinList() {
    return listSkins(this.data.progress.skins, this.data.progress);
  }

  /**
   * مطالبة بسكنات التقدم المستوفاة (مراحل/أسرار/إنهاء لعبة) حتى تبقى
   * مملوكة بعد NG+. ترجع معرفات ما فُتح حديثًا.
   */
  syncSkinUnlocks() {
    const p = this.data.progress;
    const { state, claimed } = claimUnlockedSkins(p.skins, p);
    p.skins = state;
    if (claimed.length) this.queueSave();
    return claimed;
  }

  /** شراء سكن بالجمرات وتجهيزه فورًا عند النجاح. يرجع نتيجة skins.buySkin. */
  buySkin(skinId) {
    const p = this.data.progress;
    const result = buySkinPure(p.skins, skinId, p.motes, p);
    if (!result.ok) return result;
    p.motes = result.motes;
    p.skins = selectSkinPure(result.state, skinId, p).state;
    this.save();
    this._emit();
    return result;
  }

  /** تجهيز سكن مفتوح. يرجع نتيجة skins.selectSkin. */
  selectSkin(skinId) {
    const p = this.data.progress;
    const result = selectSkinPure(p.skins, skinId, p);
    if (result.ok) {
      p.skins = result.state;
      this.save();
      this._emit();
    }
    return result;
  }

  /** منح سكن كمكافأة حدث/قصة. يرجع نتيجة skins.grantSkin. */
  grantSkin(skinId) {
    const result = grantSkinPure(this.data.progress.skins, skinId);
    if (result.ok) {
      this.data.progress.skins = result.state;
      this.queueSave();
    }
    return result;
  }

  discoverEnemy(kindId) {
    if (!kindId || this.data.progress.discoveredEnemies.includes(kindId)) return false;
    this.data.progress.discoveredEnemies.push(kindId);
    this.queueSave();
    return true;
  }

  /** موسوعة الأنواع: تسجيل رؤية نوع. يعيد true إن كان اكتشافًا جديدًا. */
  recordBestiarySeen(speciesId) {
    if (!speciesId || typeof speciesId !== 'string') return false;
    const p = this.data.progress;
    if (!isObj(p.bestiaryProgress)) p.bestiaryProgress = { seen: {}, kills: {} };
    if (speciesId in p.bestiaryProgress.seen) return false;
    p.bestiaryProgress.seen[speciesId] = Date.now();
    this.discoverEnemy(speciesId);
    this.queueSave();
    return true;
  }

  /** موسوعة الأنواع: تسجيل قتل (يُحتسب اكتشافًا أيضًا). يعيد عدد القتلات. */
  recordBestiaryKill(speciesId) {
    if (!speciesId || typeof speciesId !== 'string') return 0;
    const p = this.data.progress;
    if (!isObj(p.bestiaryProgress)) p.bestiaryProgress = { seen: {}, kills: {} };
    if (!(speciesId in p.bestiaryProgress.seen)) {
      p.bestiaryProgress.seen[speciesId] = Date.now();
      this.discoverEnemy(speciesId);
    }
    p.bestiaryProgress.kills[speciesId] = (p.bestiaryProgress.kills[speciesId] || 0) + 1;
    this.queueSave();
    return p.bestiaryProgress.kills[speciesId];
  }
  discoverArea(areaId) {
    if (!areaId || this.data.progress.discoveredAreas.includes(areaId)) return false;
    this.data.progress.discoveredAreas.push(areaId);
    this.queueSave();
    return true;
  }
  unlockFastTravel(pointId) {
    if (!pointId || this.data.progress.fastTravel.unlocked.includes(pointId)) return false;
    this.data.progress.fastTravel.unlocked.push(pointId);
    this.queueSave();
    return true;
  }
  setFastTravel(pointId) {
    if (!this.data.progress.fastTravel.unlocked.includes(pointId)) return false;
    this.data.progress.fastTravel.last = pointId;
    this.queueSave();
    return true;
  }

  /* ------------------------------------------------------ تصدير واستيراد */
  exportProfile() {
    return JSON.stringify({
      format: PROFILE_FORMAT, version: SAVE_VERSION,
      exportedAt: new Date().toISOString(), profile: this.data,
    }, null, 2);
  }

  /** استيراد متحقق منه؛ عند الفشل لا يتغير الحفظ الحالي إطلاقًا. */
  importProfile(input, opts = {}) {
    const check = validateProfile(input);
    if (!check.ok) return { ok: false, errors: check.errors };
    if (opts.keepSettings) check.profile.settings = this.data.settings;
    this.data = check.profile;
    this.save();
    this._emit();
    return { ok: true, errors: [], fromVersion: check.fromVersion };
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
    this.discoverArea(r.stageId);
    this.unlockFastTravel(r.stageId);
    this.addXp(50 + (r.secrets || 0) * 10 + (r.bossDefeated ? 60 : 0));
    this.awardProgressSkillPoints();
    this.syncSkinUnlocks(); // سكنات المراحل/الأسرار تُطالَب فور استيفائها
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
    this.addXp((t.enemiesSlain || 0) * 5 + (t.bossId ? 100 : 0));
    this.awardProgressSkillPoints();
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

/**
 * LUMENFALL :: core/guidance.js
 * إرشاد اللاعب: تقديم تدريجي للقدرات، تلميحات سياقية عربية، مؤشرات
 * خطر/مكافأة، وضبط صعوبة تكيفي مبني على الأداء.
 *
 * وحدة نقية قابلة للاختبار: لا DOM ولا localStorage. الحالة تُحفظ في
 * profile.progress.guidance وينقّيها save.js بـ normalizeGuidanceState
 * (غياب الحقل في حفظ قديم = افتراضي آمن).
 *
 * الصعوبة التكيفية لا تغيّر درجة الصعوبة المختارة أبدًا ولا تتجاوز
 * DIFFICULTY_LIMITS في abilities.js: هي تعديل لطيف (±) فوق
 * computeDynamicDifficulty بحسب أداء حديث، وطور القصة يُخفَّف فقط.
 * لا موسيقى؛ كل النصوص عربية RTL.
 */

import {
  ABILITY_DEFS, ABILITY_MAP, ABILITY_CATEGORIES, DIFFICULTIES,
  DIFFICULTY_LIMITS, computeDynamicDifficulty, normalizeUnlocked,
} from './abilities.js';

export const GUIDANCE_STATE_VERSION = 1;
export const GUIDANCE_STRINGS_AR = Object.freeze({
  newAbility: 'قدرة جديدة', nextAbility: 'القدرة التالية في طريقك',
  hint: 'تلميح', risk: 'الخطر', reward: 'المكافأة',
  adaptiveEasier: 'خفّفنا التحدي قليلًا بناءً على أدائك الأخير',
  adaptiveHarder: 'رفعنا التحدي قليلًا لأنك تتقن اللعب',
  adaptiveNeutral: 'التحدي متوازن مع أدائك الحالي',
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/* ------------------------------------------------ تقديم تدريجي للقدرات */
/**
 * ترتيب تعريف القدرات للاعب: البداية، ثم قدرات المراحل بترتيب فتحها،
 * ثم الزعماء، ثم الأسرار، ثم مهارات الشجرة بنقاطها. مشتق من بيانات
 * unlock الفعلية في abilities.js فلا يتعارض مع بوابات اللعبة.
 */
function introRank(def) {
  const u = def.unlock || {};
  switch (u.type) {
    case 'start': return 0;
    case 'stage': return 100 + (u.stage || 0);
    case 'boss': return 300 + ({ warden: 1, bellwright: 2, aurel: 3 }[u.boss] || 9);
    case 'secret': return 400;
    case 'skill': return 500 + (u.points || 1);
    default: return 900;
  }
}
const CATEGORY_ORDER = ['movement', 'combat', 'defense', 'elemental', 'passive', 'exploration', 'ultimate'];

export const ABILITY_INTRO_ORDER = Object.freeze(
  [...ABILITY_DEFS]
    .sort((a, b) => introRank(a) - introRank(b)
      || CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
      || a.id.localeCompare(b.id))
    .map((a) => a.id),
);

/** تلميح فتح عربي لقدرة بحسب نوع بوابتها الفعلي. */
export function unlockHintAr(abilityId) {
  const def = ABILITY_MAP[abilityId];
  if (!def) return '';
  const u = def.unlock || {};
  switch (u.type) {
    case 'start': return 'متاحة منذ بداية الرحلة';
    case 'stage': return `تُفتح عند بلوغ المرحلة ${u.stage + 1}`;
    case 'boss': return {
      warden: 'تُفتح بهزيمة الحارس الأجوف',
      bellwright: 'تُفتح بهزيمة صانع الأجراس',
      aurel: 'تُفتح بهزيمة أوريل',
    }[u.boss] || 'تُفتح بهزيمة زعيم';
    case 'secret': return 'تُفتح بالعثور على مخبأ سري';
    case 'skill': return `تُفتح من شجرة المهارات (${u.points} نقطة)`;
    default: return 'تُفتح مع تقدم الرحلة';
  }
}

/**
 * خطة تقديم كل القدرات بحسب تقدم اللاعب:
 * progress: {abilities|unlockedAbilities, introduced:{id:true}|[ids]}
 * يعيد [{order, abilityId, nameAr, descAr, category, categoryAr,
 *         unlockHintAr, status:'introduced'|'new'|'locked'}]
 * 'new' = مفتوحة ولم تُعرَّف بعد (اعرض بطاقتها الآن).
 */
export function abilityIntroPlan(progress = {}) {
  const unlocked = new Set(
    normalizeUnlocked(progress.abilities ?? progress.unlockedAbilities).keys(),
  );
  const introducedRaw = progress.introduced;
  const introduced = new Set(Array.isArray(introducedRaw)
    ? introducedRaw
    : Object.keys(isObj(introducedRaw) ? introducedRaw : {}));
  return ABILITY_INTRO_ORDER.map((id, i) => {
    const def = ABILITY_MAP[id];
    const status = !unlocked.has(id) ? 'locked'
      : introduced.has(id) ? 'introduced' : 'new';
    return {
      order: i + 1, abilityId: id, nameAr: def.nameAr, descAr: def.descAr,
      category: def.category, categoryAr: ABILITY_CATEGORIES[def.category] || def.category,
      unlockHintAr: unlockHintAr(id), status,
    };
  });
}

/** أول قدرة مفتوحة لم تُعرَّف بعد (بطاقة التعريف التالية)، أو null. */
export function nextAbilityToIntroduce(progress = {}) {
  return abilityIntroPlan(progress).find((p) => p.status === 'new') || null;
}

/** أقرب قدرة مقفلة في ترتيب التقديم (هدف قريب يراه اللاعب)، أو null. */
export function nextLockedAbility(progress = {}) {
  return abilityIntroPlan(progress).find((p) => p.status === 'locked') || null;
}

/* ------------------------------------------------------------ الحالة */
export const MAX_PERFORMANCE_SAMPLES = 12;

export function createGuidanceState() {
  return {
    version: GUIDANCE_STATE_VERSION,
    introduced: {},   // abilityId -> timestamp التعريف
    hintsSeen: {},    // hintId -> عدد مرات العرض
    performance: { samples: [] }, // عينات أداء حديثة (انظر recordPerformance)
  };
}

/** تنقية دفاعية: معرفات قدرات صالحة فقط، عينات محصورة العدد والقيم. */
export function normalizeGuidanceState(raw) {
  const state = createGuidanceState();
  if (!isObj(raw)) return state;
  if (isObj(raw.introduced)) {
    for (const [id, ts] of Object.entries(raw.introduced)) {
      if (ABILITY_MAP[id]) state.introduced[id] = Math.max(0, Number(ts) || 0);
    }
  }
  if (isObj(raw.hintsSeen)) {
    for (const [id, n] of Object.entries(raw.hintsSeen)) {
      const count = Math.floor(Number(n));
      if (id.length <= 64 && count > 0) state.hintsSeen[id] = Math.min(count, 9999);
    }
  }
  const samples = Array.isArray(raw.performance?.samples) ? raw.performance.samples : [];
  state.performance.samples = samples
    .filter(isObj)
    .slice(-MAX_PERFORMANCE_SAMPLES)
    .map(sanitizePerformanceSample);
  return state;
}

function sanitizePerformanceSample(s = {}) {
  return {
    cleared: s.cleared === true,
    deaths: clamp(Math.floor(Number(s.deaths) || 0), 0, 99),
    damageTaken: clamp(Math.floor(Number(s.damageTaken) || 0), 0, 999),
    timeMs: clamp(Math.floor(Number(s.timeMs) || 0), 0, 3600000),
    parMs: clamp(Math.floor(Number(s.parMs) || 0), 0, 3600000),
    kills: clamp(Math.floor(Number(s.kills) || 0), 0, 9999),
    hpRemaining01: clamp(Number(s.hpRemaining01) || 0, 0, 1),
    at: Math.max(0, Number(s.at) || 0),
  };
}

const nowMs = (opts) => (Number.isFinite(opts?.now) ? opts.now : Date.now());

/** تعليم قدرة كمُعرَّفة (بعد عرض بطاقتها). نقي: يعيد حالة جديدة. */
export function markAbilityIntroduced(state, abilityId, opts = {}) {
  const clean = normalizeGuidanceState(state);
  if (!ABILITY_MAP[abilityId]) return { ok: false, state: clean };
  clean.introduced[abilityId] = nowMs(opts);
  return { ok: true, state: clean };
}

/** تعليم تلميح كمعروض (لعدم تكراره بإلحاح). */
export function markHintSeen(state, hintId) {
  const clean = normalizeGuidanceState(state);
  if (typeof hintId !== 'string' || !hintId) return { ok: false, state: clean };
  clean.hintsSeen[hintId] = (clean.hintsSeen[hintId] || 0) + 1;
  return { ok: true, state: clean };
}

/* ------------------------------------------------------ تلميحات سياقية */
/**
 * قواعد تلميحات مرتبة بالأولوية (الأعلى أولًا). ctx:
 * { stageIndex, hp, maxHp | hp01, ember01, boss (bool/اسم), enemyCount,
 *   eventType ('ambush'|'treasure'|'weather'|'challenge'), deathsInStage,
 *   secretNearby, dark, underwater, abilities, difficulty, hasConsumable }
 * يعيد [{id, priority, kind, textAr}] — كل ما ينطبق، مرتبًا.
 */
export function contextualHints(ctx = {}) {
  const hints = [];
  const add = (id, priority, kind, textAr) => hints.push({ id, priority, kind, textAr });
  const hp01 = ctx.hp01 != null ? clamp(Number(ctx.hp01) || 0, 0, 1)
    : (ctx.maxHp > 0 ? clamp((Number(ctx.hp) || 0) / ctx.maxHp, 0, 1) : 1);
  const ember01 = ctx.ember01 != null ? clamp(Number(ctx.ember01) || 0, 0, 1) : 1;
  const abilities = new Set(normalizeUnlocked(ctx.abilities).keys());
  const stage = Math.max(0, Math.floor(Number(ctx.stageIndex) || 0));

  if (hp01 <= 0.25) {
    add('hint-low-hp', 100, 'survival',
      ctx.hasConsumable === false
        ? 'صحتك منخفضة جدًا! ابحث عن زهرة نور أو نقطة حفظ قريبة.'
        : 'صحتك منخفضة! استخدم قارورة الجمرة بزر 1 قبل أن تسقط.');
  } else if (hp01 <= 0.5) {
    add('hint-mid-hp', 60, 'survival', 'صحتك في النصف. قارورة الجمرة (زر 1) تشفي قلبين.');
  }
  if (ember01 <= 0.15) {
    add('hint-low-ember', 90, 'resource',
      'جمرتك شبه فارغة! قارورة النور (زر 2) تملأ 60٪ منها فورًا.');
  }
  if (ctx.boss) {
    add('hint-boss', 85, 'combat',
      abilities.has('parry')
        ? 'زعيم! راقب هجماته وصدّ بالتفاعل في اللحظة المناسبة لاستعادة الجمرة.'
        : 'زعيم! لا تندفع: اهرب من الهجمات الثقيلة واضرب في فترات الهدوء.');
  }
  if ((Number(ctx.deathsInStage) || 0) >= 3) {
    add('hint-repeated-deaths', 80, 'assist',
      'سقطت مرات هنا. جرّب مجموعة تجهيز دفاعية، أو فعّل وضع المساعدة من الإعدادات.');
  }
  if (ctx.eventType === 'ambush') {
    add('hint-ambush', 75, 'event', 'كمين! ابقَ متحركًا ولا تدع الوحوش تحاصرك في زاوية.');
  }
  if (ctx.eventType === 'treasure') {
    add('hint-treasure', 55, 'event', 'كنز مؤقت قريب! أسرع قبل أن يختفي، لكن احذر الحراس حوله.');
  }
  if (ctx.eventType === 'weather') {
    add('hint-weather', 50, 'event', 'طقس متقلب: الريح تؤثر في قفزاتك، فاحسب مسافاتك جيدًا.');
  }
  if (ctx.eventType === 'challenge') {
    add('hint-challenge', 55, 'event', 'تحدٍّ مؤقت: أنهِ الهدف قبل انتهاء الوقت لمكافأة أكبر.');
  }
  if (ctx.secretNearby) {
    add('hint-secret-nearby', 65, 'exploration',
      abilities.has('secret_sense')
        ? 'حس الأسرار يلمع: مخبأ سري قريب، ابحث فوقك وخلف الجدران.'
        : 'يبدو أن شيئًا مخفيًا قريبًا... جرّب القفز نحو الجدران المشبوهة.');
  }
  if (ctx.dark) {
    add('hint-dark', 70, 'survival',
      abilities.has('light_bearer')
        ? 'ظلام دامس: نورك أوسع بفضل حاملة النور، لكن الجمرة تنزف ببطء.'
        : 'الظلام ينزف جمرتك. ابقَ قرب مصادر النور ولا تتوقف طويلًا.');
  }
  if (ctx.underwater) {
    add('hint-underwater', 65, 'movement',
      abilities.has('water_breathing')
        ? 'تحت الماء: نَفَس الماء يحمي جمرتك، اسبح بثقة.'
        : 'تحت الماء تنزف الجمرة بسرعة. اصعد للهواء بين الحين والآخر.');
  }
  if ((Number(ctx.enemyCount) || 0) >= 6 && abilities.has('nova')) {
    add('hint-crowd-nova', 58, 'combat', 'حشد وحوش! انفجار النور (الخاص) يبعثرهم حولك.');
  }
  if (stage === 0) {
    add('hint-first-stage', 40, 'tutorial',
      'تحرك بالأسهم أو العصا، اقفز، واطلق طلقة الجمرة نحو الوحوش. اجمع الجمرات في طريقك.');
  }
  if (stage === 2 && abilities.has('nova')) {
    add('hint-nova-intro', 45, 'tutorial', 'انفجار النور جاهز: اضغط الخاص حين تحاصرك الوحوش.');
  }
  if (stage === 3 && abilities.has('dash')) {
    add('hint-dash-intro', 45, 'tutorial', 'اندفاع الفراغ يخترق الخطر والوحوش: جرّبه عبر الفجوات.');
  }
  if (stage === 4 && abilities.has('wings')) {
    add('hint-wings-intro', 45, 'tutorial', 'القفزة المزدوجة: اقفز مجددًا في الهواء لبلوغ الحواف العالية.');
  }
  return hints.sort((a, b) => b.priority - a.priority);
}

/**
 * أفضل تلميح الآن مع احترام ما رآه اللاعب: التلميحات الحرجة (أولوية
 * >= 85) تظهر دائمًا، وغيرها يُتخطى إن عُرض 3 مرات فأكثر.
 */
export function pickHint(ctx = {}, guidanceState = null) {
  const seen = normalizeGuidanceState(guidanceState).hintsSeen;
  const hints = contextualHints(ctx);
  return hints.find((h) => h.priority >= 85 || (seen[h.id] || 0) < 3)
    || hints[0] || null;
}

/* ----------------------------------------------------- خطر / مكافأة */
export const RISK_TIERS = Object.freeze([
  { min: 75, tier: 'deadly', labelAr: 'قاتل', color: '#ff5a5a' },
  { min: 55, tier: 'dangerous', labelAr: 'خطير', color: '#ff9a4d' },
  { min: 35, tier: 'balanced', labelAr: 'متوازن', color: '#ffd17d' },
  { min: 0, tier: 'safe', labelAr: 'آمن', color: '#7ee787' },
]);
const riskTierFor = (risk) => RISK_TIERS.find((t) => risk >= t.min) || RISK_TIERS.at(-1);

/**
 * تصنيف خطر/مكافأة لموقف أو مرحلة. ctx:
 * { stageIndex, difficulty 0..3, ngPlus, boss, enemyCount, hp01,
 *   rewardMotes, secrets, deathsInStage, eventType }
 * يعيد {risk 0..100, reward 0..100, tier, labelAr, color, ratio,
 *        adviceAr, indicators:[{id,labelAr,level:'low'|'mid'|'high'}]}
 */
export function classifyRiskReward(ctx = {}) {
  const stage = clamp(Number(ctx.stageIndex) || 0, 0, 60);
  const diff = clamp(Math.round(Number(ctx.difficulty ?? 1) || 0), 0, 3);
  const ngPlus = clamp(Math.round(Number(ctx.ngPlus) || 0), 0, 99);
  const hp01 = ctx.hp01 != null ? clamp(Number(ctx.hp01) || 0, 0, 1) : 1;
  const enemies = clamp(Number(ctx.enemyCount) || 0, 0, 60);
  const deaths = clamp(Number(ctx.deathsInStage) || 0, 0, 99);

  let risk = 8 + stage * 0.9 + diff * 13 + Math.min(ngPlus, 5) * 5
    + Math.min(enemies, 20) * 1.6 + Math.min(deaths, 6) * 4
    + (1 - hp01) * 22;
  if (ctx.boss) risk += 24;
  if (ctx.eventType === 'ambush') risk += 14;
  if (ctx.eventType === 'challenge') risk += 8;
  risk = Math.round(clamp(risk, 0, 100));

  const rewardMotes = clamp(Number(ctx.rewardMotes) || 0, 0, 5000);
  const secrets = clamp(Number(ctx.secrets) || 0, 0, 20);
  let reward = 10 + stage * 0.7 + diff * 9 + Math.min(ngPlus, 5) * 6
    + Math.min(rewardMotes / 12, 30) + secrets * 6;
  if (ctx.boss) reward += 20;
  if (ctx.eventType === 'treasure') reward += 18;
  if (ctx.eventType === 'challenge') reward += 12;
  reward = Math.round(clamp(reward, 0, 100));

  const t = riskTierFor(risk);
  const ratio = Math.round((reward / Math.max(1, risk)) * 100) / 100;
  const adviceAr = risk >= 75
    ? (hp01 <= 0.4 ? 'خطر قاتل وصحتك منخفضة: انسحب واشفِ نفسك أولًا.'
      : 'خطر قاتل: جهّز أفضل مجموعة وعناصرك قبل التقدم.')
    : risk >= 55 ? 'خطر مرتفع لكن المكافأة تستحق إن كنت مستعدًا.'
      : risk >= 35 ? 'تحدٍّ متوازن: تقدم بحذر وراقب جمرتك.'
        : 'منطقة آمنة نسبيًا: استكشف واجمع كل ما تجده.';
  const level = (v, mid, high) => (v >= high ? 'high' : v >= mid ? 'mid' : 'low');
  return {
    risk, reward, tier: t.tier, labelAr: t.labelAr, color: t.color,
    ratio, adviceAr,
    difficultyNameAr: DIFFICULTIES[diff].nameAr,
    indicators: [
      { id: 'enemies', labelAr: 'كثافة الوحوش', level: level(enemies, 4, 10) },
      { id: 'stage', labelAr: 'عمق المرحلة', level: level(stage, 15, 35) },
      { id: 'health', labelAr: 'صحتك الحالية', level: level(1 - hp01, 0.4, 0.75) },
      { id: 'loot', labelAr: 'قيمة الغنائم', level: level(reward, 40, 70) },
    ],
  };
}

/* ------------------------------------------- أداء + صعوبة تكيفية */
/** تسجيل عينة أداء مرحلة (إنهاء/سقوط). يحتفظ بآخر 12 عينة. */
export function recordPerformance(state, sample = {}, opts = {}) {
  const clean = normalizeGuidanceState(state);
  const entry = sanitizePerformanceSample({ ...sample, at: nowMs(opts) });
  clean.performance.samples = [...clean.performance.samples, entry]
    .slice(-MAX_PERFORMANCE_SAMPLES);
  return { ok: true, state: clean, sample: entry, score: performanceScore(clean) };
}

/**
 * درجة أداء 0..1 من العينات الحديثة (الأحدث أثقل وزنًا):
 * إنهاء بلا موت وبصحة عالية ووقت سريع يقترب من 1؛ سقوط متكرر يقترب من 0.
 * بلا عينات = 0.5 (محايد، لا تعديل).
 */
export function performanceScore(state) {
  const samples = normalizeGuidanceState(state).performance.samples;
  if (!samples.length) return 0.5;
  let weighted = 0, weights = 0;
  samples.forEach((s, i) => {
    const w = 1 + i * 0.35; // الأحدث أثقل
    let score = s.cleared ? 0.62 : 0.18;
    score += s.hpRemaining01 * 0.18;
    score -= Math.min(s.deaths, 5) * 0.09;
    score -= Math.min(s.damageTaken, 12) * 0.012;
    if (s.parMs > 0 && s.timeMs > 0) {
      score += clamp((s.parMs - s.timeMs) / s.parMs, -0.5, 0.5) * 0.16;
    }
    weighted += clamp(score, 0, 1) * w;
    weights += w;
  });
  return Math.round(clamp(weighted / weights, 0, 1) * 1000) / 1000;
}

/**
 * صعوبة تكيفية: computeDynamicDifficulty كما هي + عامل أداء لطيف.
 * - أداء ضعيف (<0.35): تخفيف حتى ‎-18٪‎ لصحة/ضرر الأعداء.
 * - أداء مهيمن (>0.75): رفع حتى ‎+12٪‎ (طور القصة لا يُرفع أبدًا).
 * - كل النواتج محصورة في DIFFICULTY_LIMITS، ودرجة الصعوبة لا تتغير.
 * baseInput: نفس مدخلات computeDynamicDifficulty.
 * يعيد { ...multipliers, adaptation:{score, factor, direction, labelAr} }
 */
export function adaptiveDifficulty(baseInput = {}, guidanceState = null) {
  const base = computeDynamicDifficulty(baseInput);
  const score = performanceScore(guidanceState);
  const samples = normalizeGuidanceState(guidanceState).performance.samples.length;
  let factor = 1;
  if (samples > 0) {
    if (score < 0.35) factor = 1 - (0.35 - score) / 0.35 * 0.18;
    else if (score > 0.75 && base.difficulty > 0) {
      factor = 1 + (score - 0.75) / 0.25 * 0.12;
    }
  }
  factor = Math.round(clamp(factor, 0.82, 1.12) * 1000) / 1000;
  const lim = (v, key) => clamp(v, DIFFICULTY_LIMITS[key][0], DIFFICULTY_LIMITS[key][1]);
  const direction = factor < 0.995 ? 'easier' : factor > 1.005 ? 'harder' : 'neutral';
  return Object.freeze({
    ...base,
    enemyHp: lim(base.enemyHp * factor, 'enemyHp'),
    enemyDamage: lim(base.enemyDamage * (1 + (factor - 1) * 0.8), 'enemyDamage'),
    enemySpeed: lim(base.enemySpeed * (1 + (factor - 1) * 0.35), 'enemySpeed'),
    bossHp: lim(base.bossHp * (1 + (factor - 1) * 0.7), 'bossHp'),
    // المكافأة تعوّض عكسيًا جزئيًا: تخفيف الخطر يقللها قليلًا والعكس.
    reward: lim(base.reward * (1 + (factor - 1) * 0.5), 'reward'),
    adaptation: Object.freeze({
      score, samples, factor, direction,
      labelAr: direction === 'easier' ? GUIDANCE_STRINGS_AR.adaptiveEasier
        : direction === 'harder' ? GUIDANCE_STRINGS_AR.adaptiveHarder
          : GUIDANCE_STRINGS_AR.adaptiveNeutral,
    }),
  });
}

/** فحص بنيوي (للاختبارات): ترتيب التقديم يغطي كل القدرات مرة واحدة. */
export function validateGuidanceData() {
  const errors = [];
  if (ABILITY_INTRO_ORDER.length !== ABILITY_DEFS.length) {
    errors.push('intro order length mismatch');
  }
  if (new Set(ABILITY_INTRO_ORDER).size !== ABILITY_INTRO_ORDER.length) {
    errors.push('intro order has duplicates');
  }
  for (const id of ABILITY_INTRO_ORDER) {
    if (!ABILITY_MAP[id]) errors.push(`unknown ability in intro order: ${id}`);
    if (!unlockHintAr(id)) errors.push(`missing unlock hint: ${id}`);
  }
  if (ABILITY_INTRO_ORDER[0] !== 'bolt') errors.push('bolt must be introduced first');
  for (const [key, [lo, hi]] of Object.entries(DIFFICULTY_LIMITS)) {
    if (!(lo < hi)) errors.push(`bad difficulty limits: ${key}`);
  }
  return errors;
}

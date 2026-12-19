/**
 * LUMENFALL :: core/events.js
 * أحداث ديناميكية عشوائية أثناء اللعب: كمين، كنز مؤقت، طقس مفاجئ، تحدٍّ.
 *
 * وحدة نقية: لا DOM ولا Canvas ولا استيرادات، قابلة للاختبار في Node.
 * RNG قابل للحقن: دالة () => [0,1) أو كائن util.js RNG (له next()).
 * الوقت يُمرَّر من الخارج بالثواني (nowSec) — يُفضَّل عدّاد جلسة رتيب
 * (مجموع زمن اللعب) حتى تبقى فترات التهدئة صحيحة عبر المراحل؛ وإن رجع
 * العدّاد للخلف (بداية مرحلة جديدة بعدّاد مرحلة) تُعامل التهدئة كمنتهية
 * بدل أن تعلق الأحداث للأبد.
 *
 * التوازن: فحص كل ~45 ثانية (EVENT_CHECK_INTERVAL_SEC) باحتمال أساسي
 * 22%، تهدئة عامة 90 ثانية وتهدئة لكل نوع، لا حدث في أول 30 ثانية من
 * المرحلة، ولا كمين/تحدٍّ وصحة اللاعب منخفضة. حدث نشط واحد كحد أقصى.
 *
 * الحالة قابلة للتسلسل JSON (تُحفظ اختياريًا في profile.progress.eventState؛
 * mergeDefaults في save.js يحفظ المفاتيح المجهولة فلا كسر للحفظ القديم).
 * كل الدوال نقية: حالة داخلة -> حالة جديدة + حدث/إشعارات/آثار إعلانية
 * يطبّقها play.js (استدعاء أعداء، بنر عربي، مكافآت addMotes/addXp/addItem).
 * لا موسيقى؛ الطقس مؤثرات بصرية/فيزيائية فقط.
 */

export const EVENT_STATE_VERSION = 1;
export const EVENT_CHECK_INTERVAL_SEC = 45;
export const EVENT_BASE_CHANCE = 0.22;
export const EVENT_GLOBAL_COOLDOWN_SEC = 90;
export const EVENT_STAGE_GRACE_SEC = 30;
export const EVENT_LOW_HP_FRACTION = 0.3;

export const EVENT_STRINGS_AR = {
  ambush: 'كمين!', treasure: 'كنز مؤقت ظهر قريبًا!', weather: 'طقس مفاجئ!',
  challenge: 'تحدٍّ جديد!', eventSuccess: 'نجح الحدث', eventFailed: 'انتهى الحدث دون مكافأة',
  eventExpired: 'اختفى الكنز... فات الأوان',
};

/** متغيرات الطقس: معدِّلات إعلانية يقرأها play.js (رياح/رؤية/استنزاف جمرة). */
export const WEATHER_VARIANTS = [
  { id: 'rain', nameAr: 'مطر مفاجئ', modifiers: { windForce: 0, visibility: 0.85, emberDrainMul: 1, enemySpeedMul: 0.95, playerSpeedMul: 1 } },
  { id: 'gusts', nameAr: 'رياح عاتية', modifiers: { windForce: 90, visibility: 1, emberDrainMul: 1, enemySpeedMul: 1, playerSpeedMul: 1 } },
  { id: 'emberStorm', nameAr: 'عاصفة جمر', modifiers: { windForce: 40, visibility: 0.8, emberDrainMul: 1.25, enemySpeedMul: 1.05, playerSpeedMul: 1 } },
  { id: 'fog', nameAr: 'ضباب كثيف', modifiers: { windForce: 0, visibility: 0.6, emberDrainMul: 1, enemySpeedMul: 0.9, playerSpeedMul: 1 } },
  { id: 'lumenRain', nameAr: 'مطر النور', modifiers: { windForce: 0, visibility: 1.1, emberDrainMul: 0.7, enemySpeedMul: 1, playerSpeedMul: 1.05 } },
];

/** أنواع التحدي: هدف كمي خلال مهلة. */
export const CHALLENGE_TYPES = [
  { id: 'slay', nameAr: 'اهزم الأعداء قبل انتهاء الوقت', goalBase: 5, goalPerTier: 1 },
  { id: 'collect', nameAr: 'اجمع الجمرات قبل انتهاء الوقت', goalBase: 15, goalPerTier: 5 },
  { id: 'noDamage', nameAr: 'اصمد دون أن تُصاب', goalBase: 1, goalPerTier: 0 },
];

/**
 * تعريفات الأحداث. weight نسبي داخل الاختيار؛ cooldownSec تهدئة النوع
 * بعد انتهائه؛ durationSec عمر الحدث النشط؛ minStageIndex أول مرحلة.
 */
export const EVENT_DEFS = [
  {
    kind: 'ambush', nameAr: 'كمين', weight: 32, cooldownSec: 180, durationSec: 60,
    minStageIndex: 1, hostile: true,
    descAr: 'وحوش تحاصرك من الجهتين — اهزمها كلها للمكافأة',
    notificationAr: 'كمين! الوحوش تحاصرك',
  },
  {
    kind: 'treasure', nameAr: 'كنز مؤقت', weight: 26, cooldownSec: 150, durationSec: 45,
    minStageIndex: 0, hostile: false,
    descAr: 'مخبأ كنز ظهر قريبًا وسيختفي سريعًا — أسرع إليه',
    notificationAr: 'كنز مؤقت ظهر قريبًا — أسرع قبل أن يختفي!',
  },
  {
    kind: 'weather', nameAr: 'طقس مفاجئ', weight: 24, cooldownSec: 120, durationSec: 40,
    minStageIndex: 2, hostile: false,
    descAr: 'تغيّر الطقس فجأة — تكيّف مع الرياح والرؤية',
    notificationAr: 'طقس مفاجئ يغيّر أجواء المرحلة!',
  },
  {
    kind: 'challenge', nameAr: 'تحدٍّ', weight: 18, cooldownSec: 240, durationSec: 60,
    minStageIndex: 3, hostile: true,
    descAr: 'تحدٍّ قصير بمكافأة سخية إن أنجزته في الوقت',
    notificationAr: 'تحدٍّ جديد! أنجزه قبل انتهاء الوقت',
  },
];
export const EVENT_DEF_BY_KIND = Object.fromEntries(EVENT_DEFS.map((d) => [d.kind, d]));
export const EVENT_KINDS = EVENT_DEFS.map((d) => d.kind);

/* -------------------------------------------------------------- أدوات */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** يحوّل RNG محقونًا (دالة أو كائن next()) إلى دالة () => [0,1). */
export function asRngFn(rng) {
  if (typeof rng === 'function') return () => clamp(Number(rng()) || 0, 0, 0.999999);
  if (rng && typeof rng.next === 'function') return () => clamp(Number(rng.next()) || 0, 0, 0.999999);
  return Math.random;
}

/** درجة تقدم تقريبية 0..12 من مؤشر المرحلة (لقياس المكافآت/الأعداد). */
export const eventTier = (stageIndex) =>
  clamp(Math.floor((Number(stageIndex) || 0) / 4), 0, 12);

/* -------------------------------------------------------------- الحالة */
export function createEventState() {
  return {
    version: EVENT_STATE_VERSION,
    counter: 0,               // عدّاد معرفات الأحداث (event-1, event-2, ...)
    lastEventAtSec: null,     // آخر بدء حدث (لتهدئة عامة)
    cooldownUntilSec: {},     // kind -> ثانية انتهاء تهدئة النوع
    active: null,             // حدث نشط واحد أو null
    stats: { triggered: {}, completed: {}, failed: {} },
  };
}

function normalizeActive(raw) {
  if (!isObj(raw) || !EVENT_DEF_BY_KIND[raw.kind]) return null;
  const started = Number(raw.startedAtSec), expires = Number(raw.expiresAtSec);
  if (!Number.isFinite(started) || !Number.isFinite(expires) || expires <= started) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : 'event-0',
    kind: raw.kind,
    stageId: typeof raw.stageId === 'string' ? raw.stageId : null,
    regionId: typeof raw.regionId === 'string' ? raw.regionId : null,
    stageIndex: Math.max(0, Math.floor(Number(raw.stageIndex) || 0)),
    startedAtSec: started, expiresAtSec: expires,
    params: isObj(raw.params) ? clone(raw.params) : {},
    reward: isObj(raw.reward) ? clone(raw.reward) : { motes: 0, xp: 0, items: {} },
    notificationAr: typeof raw.notificationAr === 'string' ? raw.notificationAr : '',
  };
}

/** تنقية دفاعية لحالة محفوظة. */
export function normalizeEventState(raw) {
  const state = createEventState();
  if (!isObj(raw)) return state;
  state.counter = Math.max(0, Math.floor(Number(raw.counter) || 0));
  state.lastEventAtSec = Number.isFinite(Number(raw.lastEventAtSec)) && raw.lastEventAtSec != null
    ? Number(raw.lastEventAtSec) : null;
  if (isObj(raw.cooldownUntilSec)) {
    for (const kind of EVENT_KINDS) {
      const v = Number(raw.cooldownUntilSec[kind]);
      if (Number.isFinite(v)) state.cooldownUntilSec[kind] = v;
    }
  }
  state.active = normalizeActive(raw.active);
  if (isObj(raw.stats)) {
    for (const bucket of ['triggered', 'completed', 'failed']) {
      if (!isObj(raw.stats[bucket])) continue;
      for (const kind of EVENT_KINDS) {
        const n = Math.floor(Number(raw.stats[bucket][kind]) || 0);
        if (n > 0) state.stats[bucket][kind] = n;
      }
    }
  }
  return state;
}

/* ------------------------------------------------------------ المكافآت */
/**
 * مكافأة حدث عند النجاح (متوافقة مع save.js: motes/xp/items).
 * تتناسب مع tier المرحلة والصعوبة (0..3) ودورة NG+ باعتدال.
 */
export function eventRewardFor(kind, ctx = {}) {
  const tier = eventTier(ctx.stageIndex);
  const difficulty = clamp(Math.floor(Number(ctx.difficulty) || 0), 0, 3);
  const ngPlus = clamp(Math.floor(Number(ctx.ngPlus) || 0), 0, 10);
  const mul = 1 + difficulty * 0.15 + ngPlus * 0.1;
  const scale = (base, perTier) => Math.round((base + perTier * tier) * mul);
  switch (kind) {
    case 'ambush':
      return { motes: scale(35, 8), xp: scale(45, 10), items: tier >= 4 ? { ember_flask: 1 } : {} };
    case 'treasure':
      return { motes: scale(50, 12), xp: scale(30, 6), items: tier >= 2 ? { lumen_vial: 1 } : {} };
    case 'challenge':
      return { motes: scale(60, 14), xp: scale(70, 14), items: tier >= 3 ? { swift_elixir: 1 } : {} };
    case 'weather': // الطقس لا مكافأة مباشرة؛ أثره في المعدِّلات
      return { motes: 0, xp: scale(10, 2), items: {} };
    default:
      return { motes: 0, xp: 0, items: {} };
  }
}

/* ----------------------------------------------------------- بناء حدث */
function buildEvent(state, def, ctx, nowSec, rnd) {
  const tier = eventTier(ctx.stageIndex);
  const difficulty = clamp(Math.floor(Number(ctx.difficulty) || 0), 0, 3);
  const params = {};
  let notificationAr = def.notificationAr;
  if (def.kind === 'ambush') {
    params.enemyCount = clamp(3 + Math.floor(tier / 2) + difficulty, 3, 9);
    // حروف استدعاء موجودة أصلًا في regions/enemies ('1'..'6')، برية غالبًا.
    params.spawnLetters = ['1', '2', '1', '3'];
    params.spawnSides = ['left', 'right'];
  } else if (def.kind === 'treasure') {
    params.placement = 'nearby'; // play.js يضعه قرب نقطة آمنة أمام اللاعب
    params.offsetTiles = 10 + Math.floor(rnd() * 8);
  } else if (def.kind === 'weather') {
    const variant = WEATHER_VARIANTS[Math.floor(rnd() * WEATHER_VARIANTS.length)];
    params.weatherId = variant.id;
    params.weatherNameAr = variant.nameAr;
    params.modifiers = { ...variant.modifiers };
    if (variant.modifiers.windForce) params.modifiers.windForce *= rnd() < 0.5 ? -1 : 1;
    notificationAr = `${EVENT_STRINGS_AR.weather} ${variant.nameAr}`;
  } else if (def.kind === 'challenge') {
    const type = CHALLENGE_TYPES[Math.floor(rnd() * CHALLENGE_TYPES.length)];
    params.challengeType = type.id;
    params.goal = type.goalBase + type.goalPerTier * tier;
    params.goalTextAr = type.nameAr;
    notificationAr = `${EVENT_STRINGS_AR.challenge} ${type.nameAr} (${params.goal})`;
  }
  state.counter += 1;
  return {
    id: `event-${state.counter}`,
    kind: def.kind,
    stageId: ctx.stageId || null,
    regionId: ctx.regionId || null,
    stageIndex: Math.max(0, Math.floor(Number(ctx.stageIndex) || 0)),
    startedAtSec: nowSec,
    expiresAtSec: nowSec + def.durationSec,
    params,
    reward: eventRewardFor(def.kind, ctx),
    notificationAr,
  };
}

/* ------------------------------------------------------------- الاختيار */
/**
 * الأنواع المؤهلة الآن مع أوزانها المعدّلة (للاختبار/العرض).
 * ctx: { stageIndex, stageElapsedSec, playerHpFrac, difficulty }
 */
export function eligibleEventKinds(state, ctx = {}, nowSec = 0) {
  const clean = normalizeEventState(state);
  if (clean.active) return [];
  if ((Number(ctx.stageElapsedSec) || 0) < EVENT_STAGE_GRACE_SEC) return [];
  const stageIndex = Math.max(0, Math.floor(Number(ctx.stageIndex) || 0));
  const hpFrac = ctx.playerHpFrac == null ? 1 : clamp(Number(ctx.playerHpFrac) || 0, 0, 1);
  return EVENT_DEFS
    .filter((def) => stageIndex >= def.minStageIndex)
    .filter((def) => !(def.hostile && hpFrac < EVENT_LOW_HP_FRACTION))
    .filter((def) => {
      const until = clean.cooldownUntilSec[def.kind];
      return until == null || nowSec >= until || nowSec < until - def.cooldownSec;
    })
    .map((def) => ({ kind: def.kind, weight: def.weight }));
}

/**
 * محاولة إطلاق حدث (استدعها كل EVENT_CHECK_INTERVAL_SEC من play.js).
 * ctx: { stageId, regionId, stageIndex, stageElapsedSec, playerHpFrac,
 *        difficulty, ngPlus, chanceMul? }
 * يعيد { state, event|null, notificationAr|null, effects }.
 * effect عند الإطلاق: {type:'dynamicEventStarted', event} — play.js
 * يعرض البنر وينفّذ params (استدعاء/كنز/طقس/تحدٍّ) بنفسه.
 */
export function rollDynamicEvent(state, ctx = {}, rng, nowSec = 0) {
  const clean = normalizeEventState(state);
  const none = { state: clean, event: null, notificationAr: null, effects: [] };
  const now = Number(nowSec) || 0;
  // تهدئة عامة (تُتجاهل إن رجع العدّاد للخلف = عدّاد مرحلة جديد).
  if (clean.lastEventAtSec != null) {
    const since = now - clean.lastEventAtSec;
    if (since >= 0 && since < EVENT_GLOBAL_COOLDOWN_SEC) return none;
  }
  const eligible = eligibleEventKinds(clean, ctx, now);
  if (!eligible.length) return none;
  const rnd = asRngFn(rng);
  const chance = clamp(EVENT_BASE_CHANCE * (Number(ctx.chanceMul) || 1), 0, 1);
  if (rnd() >= chance) return none;
  const totalWeight = eligible.reduce((s, e) => s + e.weight, 0);
  let roll = rnd() * totalWeight, picked = eligible[eligible.length - 1];
  for (const e of eligible) { roll -= e.weight; if (roll < 0) { picked = e; break; } }
  const def = EVENT_DEF_BY_KIND[picked.kind];
  const event = buildEvent(clean, def, ctx, now, rnd);
  clean.active = event;
  clean.lastEventAtSec = now;
  clean.stats.triggered[def.kind] = (clean.stats.triggered[def.kind] || 0) + 1;
  return {
    state: clean, event, notificationAr: event.notificationAr,
    effects: [{ type: 'dynamicEventStarted', event: clone(event) }],
  };
}

/* --------------------------------------------------------- انتهاء/إكمال */
function finishActive(state, outcome, nowSec) {
  const event = state.active;
  const def = EVENT_DEF_BY_KIND[event.kind];
  state.active = null;
  state.cooldownUntilSec[event.kind] = nowSec + def.cooldownSec;
  const bucket = outcome === 'success' ? 'completed' : 'failed';
  state.stats[bucket][event.kind] = (state.stats[bucket][event.kind] || 0) + 1;
  return event;
}

/**
 * تقدّم زمني: إن انتهت مهلة الحدث النشط يُغلق كفشل (الكنز يختفي،
 * الطقس يزول، الكمين/التحدي بلا مكافأة) وتبدأ تهدئة نوعه.
 * يعيد { state, expired:[event], effects, notificationAr|null }.
 */
export function tickDynamicEvents(state, nowSec = 0) {
  const clean = normalizeEventState(state);
  const now = Number(nowSec) || 0;
  if (!clean.active || now < clean.active.expiresAtSec) {
    return { state: clean, expired: [], effects: [], notificationAr: null };
  }
  const event = finishActive(clean, 'failed', now);
  const notificationAr = event.kind === 'treasure'
    ? EVENT_STRINGS_AR.eventExpired
    : `${EVENT_STRINGS_AR.eventFailed}: ${EVENT_DEF_BY_KIND[event.kind].nameAr}`;
  return {
    state: clean, expired: [event], notificationAr,
    effects: [{ type: 'dynamicEventExpired', event: clone(event) }],
  };
}

/**
 * إغلاق الحدث النشط بنتيجة من play.js ('success'|'failed').
 * عند النجاح تُعاد المكافأة كـ effect grantReward واحد يطبّقه play.js.
 * eventId اختياري للتحقق من تطابق الحدث النشط.
 */
export function completeDynamicEvent(state, outcome = 'success', nowSec = 0, eventId = null) {
  const clean = normalizeEventState(state);
  if (!clean.active || (eventId && clean.active.id !== eventId)) {
    return { ok: false, state: clean, event: null, reward: null, effects: [], notificationAr: null };
  }
  const now = Number(nowSec) || 0;
  const success = outcome === 'success';
  const event = finishActive(clean, success ? 'success' : 'failed', now);
  const reward = success ? clone(event.reward) : null;
  const effects = [{ type: 'dynamicEventCompleted', event: clone(event), outcome: success ? 'success' : 'failed' }];
  if (success && (reward.motes || reward.xp || Object.keys(reward.items || {}).length)) {
    effects.push({ type: 'grantReward', eventId: event.id, reward: clone(reward) });
  }
  return {
    ok: true, state: clean, event, reward, effects,
    notificationAr: success
      ? `${EVENT_STRINGS_AR.eventSuccess}: ${EVENT_DEF_BY_KIND[event.kind].nameAr}`
      : `${EVENT_STRINGS_AR.eventFailed}: ${EVENT_DEF_BY_KIND[event.kind].nameAr}`,
  };
}

/** الوقت المتبقي للحدث النشط بالثواني (0 إن لا حدث). */
export function activeEventRemainingSec(state, nowSec = 0) {
  const clean = normalizeEventState(state);
  if (!clean.active) return 0;
  return Math.max(0, clean.active.expiresAtSec - (Number(nowSec) || 0));
}

/** فحص بنيوي للتعريفات (للاختبارات): قائمة أخطاء، فارغة = سليم. */
export function validateEventData() {
  const errors = [];
  const kinds = new Set();
  let totalWeight = 0;
  for (const def of EVENT_DEFS) {
    if (kinds.has(def.kind)) errors.push(`duplicate kind ${def.kind}`);
    kinds.add(def.kind);
    totalWeight += def.weight;
    if (!(def.weight > 0)) errors.push(`${def.kind}: bad weight`);
    if (!(def.cooldownSec > 0) || !(def.durationSec > 0)) errors.push(`${def.kind}: bad timing`);
    if (!def.nameAr || !def.notificationAr || !def.descAr) errors.push(`${def.kind}: missing Arabic text`);
  }
  if (totalWeight !== 100) errors.push(`weights must sum to 100, got ${totalWeight}`);
  for (const w of WEATHER_VARIANTS) if (!w.nameAr || !isObj(w.modifiers)) errors.push(`weather ${w.id}: incomplete`);
  for (const c of CHALLENGE_TYPES) if (!c.nameAr || !(c.goalBase > 0)) errors.push(`challenge ${c.id}: incomplete`);
  return errors;
}

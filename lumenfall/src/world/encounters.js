/**
 * LUMENFALL :: world/encounters.js
 * مواقف مصممة يدويًا داخل المراحل (Hand-authored encounters).
 *
 * 36 موقفًا فريدًا: موقفان في كل منطقة من المناطق الـ12 (على مرحلتين
 * مختلفتين) + 12 موقفًا في المراحل اليدوية الخمس، موزعة بالتساوي على
 * ثلاثة أنواع (12 لكل نوع):
 *   combat   مواجهة بيئية: تشكيلة أعداء بموجات متتابعة داخل منطقة محددة.
 *   platform جزء منصات فريد: منصات/مخاطر/مفاتيح وبوابات بهدف وصول/تفعيل.
 *   secret   طريق سري اختياري يتطلب قدرة حركة معينة ويقود لمخبأ/مكافأة.
 *
 * نموذج التأليف
 *   كل موقف مؤلَّف يدويًا (اسم/وصف عربي، تشكيلة أو تخطيط، مكافأة، شرط
 *   قدرة) ومربوط بمرحلة حقيقية (stageId من levels.js) وبموضع نسبي
 *   anchor.relX (0..1 من عرض المرحلة) + إزاحات بلاطات (dx,dy) نسبة
 *   للمرساة. لأن مراحل المناطق مولّدة بقوالب، تُثبَّت المرساة وكل عنصر
 *   عند الحلّ (resolveEncounter) على أقرب بلاطة صالحة في الشبكة المبنية
 *   فعليًا (أرض صلبة/منصة تحتها، بلا شوك/ماء، بعيدًا عن البداية والبوابة
 *   والزعيم) — حتمي تمامًا: نفس المرحلة تعطي نفس المواضع كل مرة.
 *
 * عقد الدمج في play.js (المنسق يفعّل/يرسم، هذا الملف بيانات نقية):
 *   const list = encountersForStage(def.id);        // محلولة جاهزة بالبكسل
 *   // كل عنصر: { ...def, anchorTile, anchorPx, zoneTiles, zonePx,
 *   //   waves:[{delaySec, spawns:[{kind,letter,tile,px,elite}]}],
 *   //   platforms:[{kind,tile,w,px,axis,rangeTiles,speed,phase}],
 *   //   hazards:[{kind,tile,w,h,px,...}], switches:[{id,tile,px,mode,opensGateId}],
 *   //   gates:[{id,tile,w,h,px,opensOn}], secret:{entranceTile,cacheTile,
 *   //   exitTile,path:[...],fakeWallTiles:[...]}, trigger, completion,
 *   //   requiredAbility, requiredAbilities, optional, blocksCompletion,
 *   //   reward, announceAr, hintAr }
 *   // px = مركز البلاطة بالبكسل؛ feetY = سطح الوقوف. tile = {tx,ty}.
 *   canAccessEncounter(enc, profile)  // profile: save.data أو progress
 *   encounterReward(enc, {mul, firstClear, ngPlus})
 *   validateEncounters()              // [] = سليم
 *
 * ضمانات: كل المواقف اختيارية (optional:true, blocksCompletion:false) —
 * الطرق السرية والبوابات لا تحجب إنهاء المرحلة أبدًا؛ بوابات القتال
 * تُفتح عند الإكمال (gates[].opensOn === 'complete') وهدف المنصات إما
 * الوصول أو تفعيل مفتاح يفتح بوابته، ولا شيء منها شرط للبوابة النهائية.
 * لا موسيقى هنا ولا في أي مكان.
 */

import { LEVELS, buildLevel, getLevelById } from './levels.js';
import { REGIONS } from './regions.js';
import { TILE, ENEMY_LETTERS } from './tilemap.js';
import { ABILITY_MAP, normalizeUnlocked } from '../core/abilities.js';
import { CONSUMABLE_BY_ID } from '../core/items.js';

export const ENCOUNTER_TYPES = Object.freeze({
  combat: 'مواجهة بيئية',
  platform: 'جزء منصات',
  secret: 'طريق سري',
});

/** kind -> حرف الاستدعاء في شبكة المرحلة ('1'..'6'). */
const LETTER_BY_KIND = Object.freeze(
  Object.fromEntries(Object.entries(ENEMY_LETTERS).map(([ch, kind]) => [kind, ch])),
);
const FLYING = new Set(['moth', 'wraith']);
const SWIMMING = new Set(['eel']);

/* ============================================================ تأليف مختصر */
/*
 * مكافأة مختصرة: [motes, xp, itemId?, itemCount?, heal?]
 * موجة مختصرة:   [delaySec, [[kind, dx, dy, elite?], ...]]
 * منصة مختصرة:   [dx, dy, w, kind?, axis?, rangeTiles?, speed?]
 *                 kind: 'oneway'|'crumble'|'moving'|'solid'
 * خطر مختصر:     [kind, dx, dy, w, h?]  kind: 'spikes'|'saw'|'wind'|'dark'|'water'
 * مفتاح مختصر:   [id, dx, dy, mode, opensGateId]  mode:'press'|'shoot'|'dash-through'
 * بوابة مختصرة:  [id, dx, dy, w, h]
 */
const R = (motes, xp, itemId = null, itemCount = 0, heal = 0) => ({
  motes, xp, itemId, itemCount: itemId ? Math.max(1, itemCount || 1) : 0,
  heal, cache: false,
  labelAr: `+${motes} جمرة` + (itemId ? ` + ${CONSUMABLE_BY_ID[itemId]?.nameAr || itemId}` : ''),
});

function combat(id, stageId, relX, nameAr, descAr, waves, reward, extra = {}) {
  return {
    id, stageId, type: 'combat', relX, nameAr, descAr,
    hintAr: extra.hintAr || 'طهّر الموجات كلها لتفتح البوابات وتأخذ المكافأة',
    difficulty: extra.difficulty ?? 3,
    requiredAbility: extra.requiredAbility ?? null,
    trigger: { kind: 'enter-zone', radiusTiles: extra.radiusTiles ?? 7 },
    completion: { kind: 'defeat-all' },
    waves: waves.map(([delaySec, spawns]) => ({
      delaySec,
      spawns: spawns.map(([kind, dx, dy, elite]) => ({
        kind, letter: LETTER_BY_KIND[kind] || null, dx, dy, elite: !!elite,
      })),
    })),
    platforms: [], hazards: extra.hazards || [], switches: [],
    gates: extra.lockIn
      ? [
          { id: `${id}-gate-l`, dx: -9, dy: -2, w: 1, h: 3, opensOn: 'complete' },
          { id: `${id}-gate-r`, dx: 9, dy: -2, w: 1, h: 3, opensOn: 'complete' },
        ]
      : [],
    secret: null,
    reward,
    announceAr: extra.announceAr || `مواجهة: ${nameAr}`,
  };
}

function platform(id, stageId, relX, nameAr, descAr, layout, reward, extra = {}) {
  return {
    id, stageId, type: 'platform', relX, nameAr, descAr,
    hintAr: extra.hintAr || layout.goalAr || 'اعبر المنصات وبلّغ الهدف',
    difficulty: extra.difficulty ?? 3,
    requiredAbility: extra.requiredAbility ?? null,
    trigger: { kind: 'enter-zone', radiusTiles: extra.radiusTiles ?? 8 },
    completion: layout.switches?.length
      ? { kind: 'activate-switch', switchIds: layout.switches.map((s) => s[0]) }
      : { kind: 'reach-exit' },
    waves: [],
    platforms: (layout.platforms || []).map(([dx, dy, w, kind = 'oneway', axis = null, rangeTiles = 0, speed = 0.5]) => ({
      dx, dy, w, kind, axis, rangeTiles, speed, phase: (Math.abs(dx) % 5) * 0.6,
    })),
    hazards: (layout.hazards || []).map(([kind, dx, dy, w, h = 1]) => ({ kind, dx, dy, w, h })),
    switches: (layout.switches || []).map(([sid, dx, dy, mode, opensGateId]) => ({
      id: sid, dx, dy, mode, opensGateId,
    })),
    gates: (layout.gates || []).map(([gid, dx, dy, w, h]) => ({
      id: gid, dx, dy, w, h, opensOn: 'switch',
    })),
    secret: null,
    goalAr: layout.goalAr || null,
    reward,
    announceAr: extra.announceAr || `تحدي منصات: ${nameAr}`,
  };
}

function secret(id, stageId, relX, ability, nameAr, descAr, reward, extra = {}) {
  // مسار صاعد مؤلَّف: ثلاث درجات تقود لمخبأ، والخروج سقوط حر للمرساة.
  const dir = extra.dir ?? 1;
  const path = (extra.path || [
    [2, -2, 3, 'oneway'], [5, -4, 3, 'oneway'], [8, -6, 4, 'oneway'],
  ]).map(([dx, dy, w, kind = 'oneway']) => ({ dx: dx * dir, dy, w, kind }));
  return {
    id, stageId, type: 'secret', relX, nameAr, descAr,
    hintAr: extra.hintAr || `يتطلب: ${ABILITY_MAP[ability]?.nameAr || ability}`,
    difficulty: extra.difficulty ?? 4,
    requiredAbility: ability,
    trigger: { kind: 'proximity', radiusTiles: 4 },
    completion: { kind: 'open-cache' },
    waves: [], platforms: [], hazards: extra.hazards || [], switches: [], gates: [],
    secret: {
      entrance: { dx: 0, dy: 0 },
      path,
      cache: { dx: (extra.cacheDx ?? 9) * dir, dy: extra.cacheDy ?? -7 },
      exit: { dx: 0, dy: 0 },
      fakeWallTiles: (extra.fakeWallTiles || [[1, -1], [1, -2]])
        .map(([dx, dy]) => ({ dx: dx * dir, dy })),
    },
    reward: { ...reward, cache: true },
    announceAr: extra.announceAr || `طريق سري: ${nameAr}`,
  };
}

/* ================================================================ البيانات */
/*
 * التوزيع: منطقتان لكل منطقة (مرحلتان مختلفتان، نوعان مختلفان بالتناوب)
 * + المراحل اليدوية الخمس. الأعداء من حوض كل منطقة (regions.js) حصرًا.
 */
const RAW = [
  /* ------------------------------------------------ المراحل اليدوية (12) */
  combat('enc-ashen-rampart-ambush', 'ashen', 0.40, 'كمين السور الرمادي',
    'جمرتان حيتان تسدّان الممر ثم يندفع كلب ظل من الخلف؛ أول مواجهة مقصودة على السور.',
    [[0, [['cinderling', -4, 0], ['cinderling', 4, 0]]],
     [4, [['hound', 7, 0], ['cinderling', -6, 0]]]],
    R(30, 20), { difficulty: 1, lockIn: true }),
  secret('enc-ashen-ash-balcony', 'ashen', 0.80, 'dash', 'شرفة الرماد الخفية',
    'اندفع عبر الفجوة فوق منصات التسلق لتصل شرفة لم تُبنَ للزوار؛ مخبأها ينتظر العائدين بالاندفاع.',
    R(45, 30, 'lumen_vial'), { difficulty: 2 }),
  platform('enc-glow-canopy-steps', 'glow', 0.30, 'درجات المظلة المتوهجة',
    'منصات متعاكسة فوق أرض الغابة وعثّ يحرس القمة؛ مفتاح يُطلق بوابة الجمرات في الأعلى.',
    { platforms: [[-5, -2, 3], [-1, -4, 3, 'crumble'], [3, -6, 3], [7, -4, 3, 'moving', 'y', 2, 0.5]],
      hazards: [['spikes', -2, 0, 5]],
      switches: [['glow-canopy-switch', 8, -5, 'press', 'glow-canopy-gate']],
      gates: [['glow-canopy-gate', 10, -6, 1, 3]],
      goalAr: 'اصعد الدرجات وفعّل المفتاح في القمة' },
    R(40, 25), { difficulty: 2 }),
  combat('enc-glow-bloom-chamber', 'glow', 0.58, 'حراس حجرة الأزهار',
    'في ظلام المظلة لا تنجو إلا قرب أزهار النور، وهناك بالضبط ينتظرك الحراس بموجتين.',
    [[0, [['cinderling', -5, 0], ['cinderling', 5, 0], ['moth', 0, -5]]],
     [5, [['hound', 7, 0], ['moth', -4, -6]]]],
    R(50, 35, 'ember_flask'), { difficulty: 3, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -8, w: 17, h: 9 }] }),
  platform('enc-cistern-current-channel', 'cistern', 0.45, 'قناة التيار الصاعد',
    'اركب التيار الصاعد بين منصتين متحركتين وفعّل مفتاح القناة قبل أن يجرفك الماء.',
    { platforms: [[-6, -2, 3], [-2, -5, 3, 'moving', 'x', 3, 0.45], [3, -7, 4], [8, -5, 3, 'crumble']],
      hazards: [['water', -4, 1, 9, 3], ['wind', -1, -9, 3, 8]],
      switches: [['cistern-channel-switch', 4, -8, 'shoot', 'cistern-channel-gate']],
      gates: [['cistern-channel-gate', 9, -7, 1, 3]],
      goalAr: 'اصعد مع التيار وأطلق النار على المفتاح العلوي' },
    R(55, 40), { difficulty: 3 }),
  secret('enc-cistern-sunken-vault', 'cistern', 0.26, 'swim_dash', 'قبو التيار السفلي',
    'تحت ممر المطارد المدرع قبو غارق لا يبلغه إلا اندفاع الأعماق؛ كنزه من زمن الصهريج الأول.',
    R(70, 50, 'ward_tonic'), { difficulty: 4, dir: -1 }),
  platform('enc-tower-swinging-bells', 'tower', 0.35, 'الأجراس المتأرجحة',
    'منصات متداعية ومنشار يدور بينها على إيقاع البرج؛ اعبر خلف المنشار لا أمامه.',
    { platforms: [[-6, -2, 3, 'crumble'], [-2, -4, 3, 'moving', 'x', 3, 0.5], [3, -6, 3, 'crumble'], [7, -4, 3]],
      hazards: [['saw', 0, -3, 1, 1], ['spikes', -3, 0, 7]],
      goalAr: 'اعبر الأجراس وبلّغ المنصة الأخيرة' },
    R(60, 45), { difficulty: 4 }),
  secret('enc-tower-belfry-nest', 'tower', 0.62, 'wings', 'عش الجرس الأعلى',
    'فوق عمود التيار عشّ قديم لا تبلغه قفزة واحدة؛ القفزة المزدوجة وحدها تفتح بابه.',
    R(75, 55, 'swift_elixir'), { difficulty: 4 }),
  combat('enc-tower-wraith-peal', 'tower', 0.85, 'رنين الشبح',
    'قبل قاعة الرنين يختبرك شبح وكلب ظل معًا؛ من يصمد هنا يسمع الجرس الأخير.',
    [[0, [['wraith', 0, -5], ['hound', 6, 0]]],
     [5, [['cinderling', -6, 0], ['wraith', 5, -6, true]]]],
    R(70, 55, 'ember_flask'), { difficulty: 5, lockIn: true }),
  combat('enc-spire-shadow-court', 'spire', 0.33, 'محكمة الظلال',
    'مطاردان مدرعان في القاعة المظلمة يحاكمان كل خطوة؛ الاندفاع وحده يخترق درعيهما.',
    [[0, [['stalker', -5, 0], ['stalker', 5, 0]]],
     [6, [['hound', 7, 0], ['moth', 0, -6], ['stalker', -7, 0, true]]]],
    R(90, 70, 'ward_tonic'), { difficulty: 6, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -9, w: 17, h: 10 }] }),
  platform('enc-spire-crown-causeway', 'spire', 0.68, 'جسر التاج المتداعي',
    'طريق متشقق فوق الشوك ومنشار يحرس مفتاحه؛ فعّل المفتاح بالاندفاع عبره دون توقف.',
    { platforms: [[-7, -1, 4, 'crumble'], [-2, -3, 3, 'moving', 'y', 2, 0.55], [3, -5, 3, 'crumble'], [7, -3, 3]],
      hazards: [['saw', 1, -2, 1, 1], ['spikes', -6, 1, 13]],
      switches: [['spire-causeway-switch', 8, -4, 'dash-through', 'spire-causeway-gate']],
      gates: [['spire-causeway-gate', 10, -5, 1, 3]],
      goalAr: 'اعبر الجسر واندفع عبر مفتاحه الأخير' },
    R(85, 65), { difficulty: 6 }),
  secret('enc-spire-hollow-reliquary', 'spire', 0.48, 'glide', 'محراب التاج الخفي',
    'فوق الدرجات الغارقة محراب لا يُبلغ إلا بانزلاق طويل على هواء القمة؛ فيه آخر كنوز التاج.',
    R(110, 85, 'ember_flask', 2), { difficulty: 6 }),

  /* ------------------------------------------------ الغابة المنسية */
  combat('enc-forest-root-ambush', 'forgotten-forest-1', 0.45, 'كمين الجذور',
    'جذور الصمت تخفي جمرات حية، وعثّ يهبط من المظلة حين تنشغل بالأرض.',
    [[0, [['cinderling', -4, 0], ['cinderling', 4, 0]]],
     [4, [['moth', -3, -5], ['hound', 6, 0]]]],
    R(45, 35), { difficulty: 2, lockIn: true }),
  platform('enc-forest-leaf-well', 'forgotten-forest-3', 0.50, 'بئر الأوراق المتدرج',
    'درجات متداعية تنزل بك في البئر ومفتاح في قاعه يفتح بوابة الصعود.',
    { platforms: [[-6, -2, 3, 'crumble'], [-2, -4, 3], [2, -6, 3, 'moving', 'y', 2, 0.5], [6, -4, 3, 'crumble']],
      hazards: [['spikes', -1, 0, 6]],
      switches: [['forest-well-switch', 7, -5, 'press', 'forest-well-gate']],
      gates: [['forest-well-gate', 9, -6, 1, 3]],
      goalAr: 'انزل درجات البئر وفعّل مفتاح القاع' },
    R(50, 40, 'lumen_vial'), { difficulty: 3 }),

  /* ------------------------------------------------ وادي الرماد */
  platform('enc-ash-maze-roof', 'ash-valley-2', 0.40, 'سطح متاهة الرماد',
    'فوق طبقات المتاهة طريق رمادي تحرسه رياح الوادي؛ منصتان متحركتان ومفتاح يُصاب بالنار.',
    { platforms: [[-6, -2, 3], [-2, -4, 3, 'moving', 'x', 3, 0.5], [3, -6, 3], [7, -4, 3, 'moving', 'y', 2, 0.45]],
      hazards: [['wind', -3, -8, 8, 6], ['spikes', 3, 0, 4]],
      switches: [['ash-roof-switch', 4, -7, 'shoot', 'ash-roof-gate']],
      gates: [['ash-roof-gate', 9, -6, 1, 3]],
      goalAr: 'اعبر السطح وأطلق النار على المفتاح' },
    R(55, 40), { difficulty: 3 }),
  secret('enc-ash-ember-cache', 'ash-valley-4', 0.55, 'ground_pound', 'أرضية الجمر الهشة',
    'في قاعة القتال أرضية متشققة لا تنكسر إلا بضربة الأرض؛ تحتها جمر لم ينطفئ منذ الحريق.',
    R(75, 55, 'ember_flask'), { difficulty: 4 }),

  /* ------------------------------------------------ المناجم الجوفاء */
  secret('enc-mines-gold-vein', 'hollow-mines-3', 0.45, 'wall_climb', 'عِرق الذهب الخفي',
    'جدار المنجم الأملس يخفي عِرقًا ذهبيًا؛ تسلّقه وحده يكشف مخبأ عمال المناجم الأوائل.',
    R(80, 60, 'swift_elixir'),
    { difficulty: 4, path: [[1, -2, 2], [1, -4, 2], [2, -6, 3]], cacheDx: 3 }),
  combat('enc-mines-lift-patrol', 'hollow-mines-1', 0.50, 'دورية المصعد',
    'عند مصعد الأعماق دورية لا تنام: جمرات على الأرض وعثّ في العتمة وكلب يطارد الهاربين.',
    [[0, [['cinderling', -5, 0], ['hound', 5, 0]]],
     [5, [['moth', 0, -6], ['cinderling', -6, 0], ['hound', 7, 0, true]]]],
    R(70, 55, 'lumen_vial'), { difficulty: 4, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -8, w: 17, h: 9 }] }),

  /* ------------------------------------------------ الأرض القرمزية */
  combat('enc-crimson-plain-wave', 'crimson-land-4', 0.45, 'موجة السهول الحمراء',
    'كلاب الظل تندفع عبر السهل القرمزي في موجتين، والعثّ يغطي انسحابها.',
    [[0, [['hound', -6, 0], ['hound', 6, 0]]],
     [4, [['cinderling', -4, 0], ['moth', 3, -5], ['hound', 7, 0, true]]]],
    R(75, 60), { difficulty: 4, lockIn: true }),
  platform('enc-crimson-thorn-river', 'crimson-land-2', 0.50, 'نهر الشوك الحجري',
    'منصات حجرية فوق نهر من الشوك ومنشار يعبره ذهابًا وإيابًا؛ التوقيت هو الجسر الحقيقي.',
    { platforms: [[-7, -2, 3], [-3, -3, 3, 'crumble'], [1, -5, 3, 'moving', 'x', 3, 0.55], [6, -3, 3]],
      hazards: [['spikes', -6, 0, 13], ['saw', 0, -2, 1, 1]],
      goalAr: 'اعبر نهر الشوك دون أن تلمسه' },
    R(70, 55, 'ember_flask'), { difficulty: 5 }),

  /* ------------------------------------------------ المملكة الغارقة */
  platform('enc-drowned-coral-canopy', 'drowned-kingdom-1', 0.45, 'مظلة المرجان',
    'منصات مرجانية فوق ماء المملكة وثعبان يسبح تحتها؛ مفتاح الغرق يفتح بوابة المرجان.',
    { platforms: [[-6, -2, 3], [-2, -4, 3, 'moving', 'y', 2, 0.5], [2, -6, 3], [6, -4, 3, 'crumble']],
      hazards: [['water', -5, 1, 11, 3]],
      switches: [['drowned-coral-switch', 3, -7, 'press', 'drowned-coral-gate']],
      gates: [['drowned-coral-gate', 8, -6, 1, 3]],
      goalAr: 'اصعد منصات المرجان وفعّل مفتاحها' },
    R(75, 60), { difficulty: 5 }),
  secret('enc-drowned-queen-vault', 'drowned-kingdom-3', 0.50, 'swim_dash', 'خزنة الملكة الغارقة',
    'في قاع البئر خزنة الملكة الأخيرة؛ اندفاع الأعماق وحده يبلغها قبل نفاد الجمرة.',
    R(100, 75, 'ward_tonic', 2), { difficulty: 5, dir: -1 }),

  /* ------------------------------------------------ الكاتدرائية المتجمدة */
  secret('enc-frozen-frost-dome', 'frozen-cathedral-2', 0.45, 'glide', 'قبة الصقيع السرية',
    'فوق طبقات الكاتدرائية قبة جليدية لا تُبلغ إلا بانزلاق طويل فوق صحن الثلج.',
    R(95, 70, 'lumen_vial', 2), { difficulty: 5 }),
  combat('enc-frozen-ice-choir', 'frozen-cathedral-4', 0.55, 'جوقة الجليد',
    'مطارد مدرع يقود الجوقة وعثّ صقيعي يرافق نشيده؛ اكسر الإيقاع موجة بعد موجة.',
    [[0, [['stalker', 5, 0], ['moth', -3, -5]]],
     [5, [['cinderling', -6, 0], ['moth', 4, -6], ['stalker', -5, 0, true]]]],
    R(90, 70, 'ember_flask'), { difficulty: 5, lockIn: true }),

  /* ------------------------------------------------ المكتبة الملعونة */
  combat('enc-library-index-guards', 'cursed-library-3', 0.45, 'حراس الفهرس',
    'أشباح الفهرس ومطارد مدرع يحرسون الكتاب الأخير؛ كل موجة أثقل من سابقتها.',
    [[0, [['wraith', -3, -5], ['cinderling', 5, 0]]],
     [5, [['stalker', 6, 0], ['moth', 0, -6]]],
     [10, [['wraith', 4, -6, true], ['stalker', -6, 0]]]],
    R(100, 80, 'ward_tonic'), { difficulty: 6, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -8, w: 17, h: 9 }] }),
  platform('enc-library-cursed-shelves', 'cursed-library-2', 0.55, 'رفوف الصعود الملعونة',
    'رفوف متداعية تصعد بك فوق ممر المخطوطات ومنشار يقطع الصفحات؛ مفتاح في القمة يُفتح بالاندفاع.',
    { platforms: [[-6, -2, 3, 'crumble'], [-2, -4, 3], [2, -6, 3, 'moving', 'y', 2, 0.5], [6, -8, 3, 'crumble']],
      hazards: [['saw', 0, -3, 1, 1], ['dark', -7, -9, 15, 10]],
      switches: [['library-shelf-switch', 7, -9, 'dash-through', 'library-shelf-gate']],
      gates: [['library-shelf-gate', 9, -10, 1, 3]],
      goalAr: 'اصعد الرفوف واندفع عبر مفتاح القمة' },
    R(95, 75), { difficulty: 6 }),

  /* ------------------------------------------------ عالم الظل */
  platform('enc-shadow-mirror-road', 'shadow-world-4', 0.45, 'طريق المرايا',
    'منصات تنعكس في مرايا العدم ومنشاران متقابلان؛ امشِ على انعكاسك لا على ظلك.',
    { platforms: [[-7, -2, 3], [-3, -4, 3, 'moving', 'x', 3, 0.55], [2, -6, 3], [6, -4, 3, 'moving', 'y', 2, 0.5]],
      hazards: [['saw', -1, -2, 1, 1], ['saw', 4, -3, 1, 1], ['dark', -8, -8, 17, 9]],
      goalAr: 'اعبر طريق المرايا بين المنشارين' },
    R(105, 80, 'swift_elixir'), { difficulty: 6 }),
  secret('enc-shadow-parallel-pass', 'shadow-world-2', 0.55, 'shadow_step', 'ممر الظل الموازي',
    'ممر يوازي الكهف ولا يظهر إلا لخطوة الظل؛ من يدخله يخرج أغنى مما دخل.',
    R(120, 90, 'ward_tonic', 2), { difficulty: 6, dir: -1 }),

  /* ------------------------------------------------ القلعة القديمة */
  secret('enc-castle-forgotten-tower', 'old-castle-1', 0.45, 'grapple_hook', 'برج الحراسة المنسي',
    'برج حراسة انقطع سلّمه منذ الحصار الأخير؛ خطاف الجمرة وحده يعيد وصله بالأسوار.',
    R(115, 85, 'ember_flask', 2), { difficulty: 6 }),
  combat('enc-castle-crypt-garrison', 'old-castle-3', 0.50, 'حامية السراديب',
    'حامية السراديب لا تزال في مواقعها: مطاردان مدرعان وكلاب ظل تحرس البئر.',
    [[0, [['stalker', -5, 0], ['hound', 6, 0]]],
     [5, [['cinderling', -6, 0], ['stalker', 5, 0, true], ['hound', -7, 0]]]],
    R(110, 85, 'lumen_vial', 2), { difficulty: 7, lockIn: true }),

  /* ------------------------------------------------ الأعماق السحيقة */
  combat('enc-abyss-pressure', 'deep-abyss-2', 0.45, 'ضغط الأعماق',
    'في طبقات الهاوية يضغط الظلام نفسه عليك، وأشباحه ومطاردوه يضغطون أكثر.',
    [[0, [['wraith', 0, -5], ['stalker', 6, 0]]],
     [6, [['wraith', -5, -6], ['stalker', -6, 0, true], ['cinderling', 6, 0]]]],
    R(125, 95, 'ward_tonic'), { difficulty: 7, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -9, w: 17, h: 10 }] }),
  platform('enc-abyss-dark-coral', 'deep-abyss-4', 0.55, 'مرجان الظلام المتحرك',
    'مرجان حي يتحرك في عتمة الهاوية؛ مفتاحه يُصاب بالنار من منصة لا تثبت.',
    { platforms: [[-6, -2, 3, 'moving', 'y', 2, 0.5], [-2, -5, 3], [2, -7, 3, 'moving', 'x', 3, 0.55], [7, -5, 3, 'crumble']],
      hazards: [['dark', -8, -9, 17, 10], ['spikes', -3, 0, 7]],
      switches: [['abyss-coral-switch', 8, -7, 'shoot', 'abyss-coral-gate']],
      gates: [['abyss-coral-gate', 10, -8, 1, 3]],
      goalAr: 'اعبر المرجان المتحرك وأطلق النار على مفتاحه' },
    R(120, 90), { difficulty: 7 }),

  /* ------------------------------------------------ الحدائق الضائعة */
  platform('enc-gardens-jasmine-bridge', 'lost-gardens-3', 0.45, 'جسر الياسمين',
    'جسر ياسمين فوق ماء النافورة ومنصات وردية متداعية؛ مفتاح الورد يفتح بوابة الفصول.',
    { platforms: [[-7, -2, 3, 'crumble'], [-3, -4, 3], [1, -6, 3, 'moving', 'x', 3, 0.5], [6, -4, 3, 'crumble']],
      hazards: [['water', -6, 1, 13, 3]],
      switches: [['gardens-jasmine-switch', 7, -5, 'press', 'gardens-jasmine-gate']],
      gates: [['gardens-jasmine-gate', 9, -6, 1, 3]],
      goalAr: 'اعبر جسر الياسمين وفعّل مفتاح الورد' },
    R(115, 85, 'lumen_vial'), { difficulty: 7 }),
  secret('enc-gardens-seasons-balcony', 'lost-gardens-1', 0.50, 'hover', 'شرفة الفصول',
    'شرفة تطل على شجرة الفصول ولا سلّم لها؛ التحليق لحظات فوق الفراغ هو بابها الوحيد.',
    R(135, 100, 'swift_elixir', 2), { difficulty: 7 }),

  /* ------------------------------------------------ الإمبراطورية المكسورة */
  secret('enc-empire-broken-throne', 'broken-empire-4', 0.45, 'triple_jump', 'عرش الانكسار الخفي',
    'فوق طريق الأباطرة عرش خفي لا تبلغه إلا ثلاث قفزات متصلة؛ كنزه آخر ما تبقى من التاج.',
    R(150, 110, 'ember_flask', 2), { difficulty: 8 }),
  combat('enc-empire-crown-guard', 'broken-empire-2', 0.55, 'حرس التاج المكسور',
    'آخر حرس الإمبراطورية: مطارد وشبح وكلب وعثّ في ثلاث موجات لا ترحم.',
    [[0, [['stalker', 6, 0], ['hound', -6, 0]]],
     [5, [['wraith', 0, -6], ['moth', -4, -5], ['stalker', -6, 0]]],
     [11, [['stalker', 5, 0, true], ['wraith', -4, -6, true]]]],
    R(160, 120, 'ward_tonic', 2), { difficulty: 8, lockIn: true, hazards: [{ kind: 'dark', dx: -8, dy: -8, w: 17, h: 9 }] }),
];

/** إثراء كل موقف ببيانات مرحلته الحقيقية (منطقة/فهرس) وضمانات الاختيارية. */
function enrich(raw) {
  const def = getLevelById(raw.stageId);
  return Object.freeze({
    ...raw,
    regionId: def?.regionId ?? null,
    regionNameAr: def?.regionNameAr ?? null,
    stageIndex: def?.index ?? -1,
    stageNameAr: def?.nameAr ?? def?.name ?? raw.stageId,
    slot: def?.regionId ? Number(raw.stageId.split('-').pop()) - 1 : (def?.index ?? -1),
    anchor: Object.freeze({
      relX: raw.relX,
      targetTx: def ? Math.round(raw.relX * (def.width - 1)) : 0,
    }),
    requiredAbilities: Object.freeze(raw.requiredAbility ? [raw.requiredAbility] : []),
    optional: true,
    blocksCompletion: false,
  });
}

export const ENCOUNTERS = Object.freeze(RAW.map(enrich));
const BY_ID = new Map(ENCOUNTERS.map((e) => [e.id, e]));
export const encounterById = (id) => BY_ID.get(id) || null;

/** كل المواقف (أو مصفاة بـ {type, regionId, stageId}). نسخة من القائمة، العناصر مجمّدة. */
export function listEncounters(filter = {}) {
  return ENCOUNTERS.filter((e) =>
    (!filter.type || e.type === filter.type) &&
    (!filter.regionId || e.regionId === filter.regionId) &&
    (!filter.stageId || e.stageId === filter.stageId));
}

/* ============================================================ حلّ المواضع */

const gridCache = new Map();
function gridFor(def) {
  if (!gridCache.has(def.id)) gridCache.set(def.id, buildLevel(def).rows);
  return gridCache.get(def.id);
}
const charAt = (rows, tx, ty) =>
  (ty < 0 || ty >= rows.length || tx < 0 || tx >= rows[0].length) ? '#' : rows[ty][tx];
const isSolidCh = (ch) => ch === '#' || ch === 'X' || ch === ':';
const isStandBelowCh = (ch) => isSolidCh(ch) || ch === '=';
const isFreeCh = (ch) => !isSolidCh(ch) && ch !== '=' && ch !== '^' && ch !== 'v' && ch !== '~' && ch !== 'F';

/** بلاطة وقوف صالحة: فراغ آمن، أرض/منصة تحتها، ومساحة رأس فوقها. */
function isStandable(rows, tx, ty) {
  return isFreeCh(charAt(rows, tx, ty)) &&
    isStandBelowCh(charAt(rows, tx, ty + 1)) &&
    !isSolidCh(charAt(rows, tx, ty - 1));
}

function markersOf(rows) {
  const out = [];
  rows.forEach((row, ty) => {
    for (let tx = 0; tx < row.length; tx++) {
      if (row[tx] === '@' || row[tx] === 'P' || row[tx] === 'B') out.push({ tx, ty, ch: row[tx] });
    }
  });
  return out;
}

/** تثبيت المرساة: أقرب بلاطة وقوف للهدف النسبي، بعيدًا عن البداية/البوابة/الزعيم. */
function resolveAnchor(enc, def, rows) {
  const standRow = def.floorTop - 1;
  const target = enc.anchor.targetTx;
  const marks = markersOf(rows);
  let best = null;
  for (let tx = Math.max(4, target - 16); tx <= Math.min(def.width - 5, target + 16); tx++) {
    for (let ty = 2; ty < def.height - 1; ty++) {
      if (!isStandable(rows, tx, ty)) continue;
      if (marks.some((m) => Math.abs(m.tx - tx) <= 5 && Math.abs(m.ty - ty) <= 3)) continue;
      const below = charAt(rows, tx, ty + 1);
      const score = Math.abs(tx - target) * 4 + Math.abs(ty - standRow) * 1.5 +
        (below === ':' ? 3 : below === '=' ? 1 : 0);
      if (!best || score < best.score) best = { tx, ty, score };
    }
  }
  return best ? { tx: best.tx, ty: best.ty } : null;
}

function snapGround(rows, tx, ty, def) {
  let best = null;
  for (let dx = -5; dx <= 5; dx++) {
    for (let dy = -4; dy <= 4; dy++) {
      const x = tx + dx, y = ty + dy;
      if (x < 1 || x >= def.width - 1 || y < 1 || y >= def.height - 1) continue;
      if (!isStandable(rows, x, y)) continue;
      const score = Math.abs(dx) * 2 + Math.abs(dy) * 3;
      if (!best || score < best.score) best = { tx: x, ty: y, score };
    }
  }
  return best ? { tx: best.tx, ty: best.ty } : null;
}

function snapFree(rows, tx, ty, def) {
  for (let dy = 0; dy >= -6; dy--) {
    const y = ty + dy;
    if (y >= 1 && isFreeCh(charAt(rows, tx, y))) return { tx, ty: y };
  }
  for (let dx = -4; dx <= 4; dx++) {
    const x = tx + dx;
    if (x >= 1 && x < def.width - 1 && isFreeCh(charAt(rows, x, ty))) return { tx: x, ty };
  }
  return null;
}

function snapWater(rows, tx, ty, def) {
  let best = null;
  for (let dx = -8; dx <= 8; dx++) {
    for (let dy = -6; dy <= 6; dy++) {
      const x = tx + dx, y = ty + dy;
      if (charAt(rows, x, y) !== '~') continue;
      const score = Math.abs(dx) + Math.abs(dy);
      if (!best || score < best.score) best = { tx: x, ty: y, score };
    }
  }
  return best ? { tx: best.tx, ty: best.ty } : null;
}

/** إزاحة صف منصة/شوك رأسيًا حتى لا تتداخل مع صلب أو خطر. */
function snapRow(rows, tx, ty, w, def) {
  for (const dyOff of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
    for (const dxOff of [0, -1, 1, -2, 2]) {
      const x = tx + dxOff, y = ty + dyOff;
      if (y < 1 || y >= def.height - 1 || x < 1 || x + w > def.width - 1) continue;
      let ok = true;
      for (let i = 0; i < w; i++) {
        const ch = charAt(rows, x + i, y);
        if (isSolidCh(ch) || ch === '^' || ch === 'v') { ok = false; break; }
      }
      if (ok) return { tx: x, ty: y, snappedDy: dyOff, snappedDx: dxOff };
    }
  }
  return null;
}

const tilePx = (t) => t && ({
  x: t.tx * TILE + TILE / 2, y: t.ty * TILE + TILE / 2, feetY: (t.ty + 1) * TILE,
});

/**
 * حلّ موقف واحد إلى مواضع بلاطات/بكسل حقيقية في مرحلته.
 * يرجع نسخة جديدة فيها anchorTile/anchorPx/zoneTiles/zonePx وعناصر محلولة
 * (waves[].spawns[].tile/px، platforms[].tile/px، ...). tile=null يعني
 * تعذّر التثبيت (يلتقطه validateEncounters كخطأ).
 */
export function resolveEncounter(encOrId) {
  const enc = typeof encOrId === 'string' ? encounterById(encOrId) : encOrId;
  if (!enc) return null;
  const def = getLevelById(enc.stageId);
  if (!def) return { ...enc, anchorTile: null, anchorPx: null };
  const rows = gridFor(def);
  const anchor = resolveAnchor(enc, def, rows);
  if (!anchor) return { ...enc, anchorTile: null, anchorPx: null };
  const at = (dx, dy) => ({ tx: anchor.tx + dx, ty: anchor.ty + dy });

  const halfW = enc.type === 'secret' ? 8 : 10;
  const zoneTiles = {
    tx: Math.max(0, Math.min(def.width - (halfW * 2 + 1), anchor.tx - halfW)),
    ty: Math.max(0, anchor.ty - 9),
    w: halfW * 2 + 1,
    h: Math.min(def.height - Math.max(0, anchor.ty - 9), 11),
  };

  const waves = (enc.waves || []).map((wave) => ({
    delaySec: wave.delaySec,
    spawns: wave.spawns.map((s) => {
      const want = at(s.dx, s.dy);
      const tile = SWIMMING.has(s.kind) ? snapWater(rows, want.tx, want.ty, def)
        : FLYING.has(s.kind) ? snapFree(rows, want.tx, want.ty, def)
        : snapGround(rows, want.tx, want.ty, def);
      return { ...s, tile, px: tilePx(tile) };
    }),
  }));

  const resolvePlat = (p) => {
    const want = at(p.dx, p.dy);
    const snapped = snapRow(rows, want.tx, want.ty, p.w, def);
    const tile = snapped ? { tx: snapped.tx, ty: snapped.ty } : null;
    return { ...p, tile, px: tile && { x: tile.tx * TILE, y: tile.ty * TILE, w: p.w * TILE, h: TILE } };
  };
  const platforms = (enc.platforms || []).map(resolvePlat);

  const hazards = (enc.hazards || []).map((hz) => {
    const want = at(hz.dx, hz.dy);
    // الشوك بلاطات حقيقية تُثبَّت كالمنصات؛ الباقي مناطق (منشار/رياح/ظلام/ماء).
    let tile = null, w = hz.w, h = hz.h;
    if (hz.kind === 'spikes') {
      const s = snapRow(rows, want.tx, want.ty, hz.w, def);
      tile = s ? { tx: s.tx, ty: s.ty } : null;
    } else {
      // مناطق (منشار/رياح/ظلام/ماء) تُقصّ على حدود المرحلة بدل أن تسقط.
      const tx = Math.max(0, Math.min(def.width - 1, want.tx));
      const ty = Math.max(0, Math.min(def.height - 1, want.ty));
      w = Math.min(hz.w, def.width - tx);
      h = Math.min(hz.h, def.height - ty);
      if (w > 0 && h > 0) tile = { tx, ty };
    }
    return { ...hz, w, h, tile, px: tile && { x: tile.tx * TILE, y: tile.ty * TILE, w: w * TILE, h: h * TILE } };
  });

  const switches = (enc.switches || []).map((sw) => {
    const want = at(sw.dx, sw.dy);
    const tile = snapGround(rows, want.tx, want.ty, def) || snapFree(rows, want.tx, want.ty, def);
    return { ...sw, tile, px: tilePx(tile) };
  });

  const gates = (enc.gates || []).map((g) => {
    const want = at(g.dx, g.dy);
    // بوابة حاجز: نفضّل عمودًا خاليًا تمامًا، ونقبل تداخلًا جزئيًا مع
    // التضاريس (بوابة في فجوة جدار/جسر) ما دام جزء منها ظاهرًا ويصدّ.
    let tile = null, bestOverlap = Infinity;
    for (const dyOff of [0, -1, 1]) {
      for (const dxOff of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
        const x = want.tx + dxOff, y = want.ty + dyOff;
        if (x < 1 || x >= def.width - 1 || y < 0 || y + g.h > def.height) continue;
        let overlap = 0;
        for (let j = 0; j < g.h; j++) if (isSolidCh(charAt(rows, x, y + j))) overlap++;
        const score = overlap * 10 + Math.abs(dxOff) + Math.abs(dyOff);
        if (overlap < g.h && score < bestOverlap) { bestOverlap = score; tile = { tx: x, ty: y }; }
      }
    }
    return { ...g, tile, px: tile && { x: tile.tx * TILE, y: tile.ty * TILE, w: g.w * TILE, h: g.h * TILE } };
  });

  let secretResolved = null;
  if (enc.secret) {
    const path = enc.secret.path.map(resolvePlat);
    const last = path[path.length - 1];
    const cacheWant = at(enc.secret.cache.dx, enc.secret.cache.dy);
    let cacheTile = null;
    if (last?.tile) {
      const cx = Math.min(last.tile.tx + last.w - 1, Math.max(last.tile.tx, cacheWant.tx));
      outer: for (let dy = 1; dy <= 4; dy++) {
        for (const dx of [0, -1, 1, -2, 2]) {
          const t = { tx: cx + dx, ty: last.tile.ty - dy };
          if (isFreeCh(charAt(rows, t.tx, t.ty))) { cacheTile = t; break outer; }
        }
      }
    }
    if (!cacheTile) cacheTile = snapFree(rows, cacheWant.tx, cacheWant.ty, def);
    secretResolved = {
      entranceTile: anchor,
      entrancePx: tilePx(anchor),
      path,
      cacheTile,
      cachePx: tilePx(cacheTile),
      exitTile: anchor,
      exitPx: tilePx(anchor),
      fakeWallTiles: enc.secret.fakeWallTiles.map((t) => at(t.dx, t.dy)),
    };
  }

  return {
    ...enc,
    anchorTile: anchor,
    anchorPx: tilePx(anchor),
    zoneTiles,
    zonePx: { x: zoneTiles.tx * TILE, y: zoneTiles.ty * TILE, w: zoneTiles.w * TILE, h: zoneTiles.h * TILE },
    waves, platforms, hazards, switches, gates,
    secret: secretResolved,
  };
}

/**
 * مواقف مرحلة واحدة (بالـ id أو الفهرس العام في LEVELS).
 * محلولة بالبكسل افتراضيًا؛ {resolve:false} يرجع التعريفات الخام.
 */
export function encountersForStage(stageIdOrIndex, opts = {}) {
  const def = typeof stageIdOrIndex === 'number'
    ? LEVELS[stageIdOrIndex]
    : getLevelById(stageIdOrIndex);
  if (!def) return [];
  const list = ENCOUNTERS.filter((e) => e.stageId === def.id);
  return opts.resolve === false ? list : list.map((e) => resolveEncounter(e));
}

/* ============================================================ وصول ومكافأة */

/** استخراج قدرات مفتوحة من أي شكل ملف/بروفايل معروف في اللعبة. */
function unlockedFrom(profileOrAbilities) {
  const p = profileOrAbilities;
  if (!p) return normalizeUnlocked([]);
  if (Array.isArray(p) || p instanceof Set || p instanceof Map) return normalizeUnlocked(p);
  const src = p.progress && typeof p.progress === 'object' ? p.progress : p;
  const merged = {};
  if (Array.isArray(src.abilities)) for (const id of src.abilities) merged[id] = 1;
  if (src.abilityLevels && typeof src.abilityLevels === 'object') {
    for (const [id, lv] of Object.entries(src.abilityLevels)) if (lv) merged[id] = lv;
  }
  if (!Object.keys(merged).length && typeof src === 'object') return normalizeUnlocked(src);
  return normalizeUnlocked(merged);
}

/** تفاصيل الوصول: {ok, missing:[abilityId], missingAr:[اسم عربي]}. */
export function encounterAccess(encOrId, profileOrAbilities) {
  const enc = typeof encOrId === 'string' ? encounterById(encOrId) : encOrId;
  if (!enc) return { ok: false, missing: [], missingAr: [], reason: 'unknown-encounter' };
  const unlocked = unlockedFrom(profileOrAbilities);
  const missing = (enc.requiredAbilities || []).filter((id) => !unlocked.has(id));
  return {
    ok: missing.length === 0,
    missing,
    missingAr: missing.map((id) => ABILITY_MAP[id]?.nameAr || id),
  };
}

/** هل يستطيع هذا البروفايل/هذه القدرات دخول الموقف؟ (بوليان فقط) */
export function canAccessEncounter(encOrId, profileOrAbilities) {
  return encounterAccess(encOrId, profileOrAbilities).ok;
}

/**
 * مكافأة ملموسة بعد التحجيم. opts: {mul=1 (مضاعف صعوبة/مكافأة),
 * firstClear=true (العنصر والمخبأ لأول مرة فقط), ngPlus=0}.
 * نقية: لا تعدّل التعريف ولا تمنح شيئًا بنفسها — المنسق يطبّقها.
 */
export function encounterReward(encOrId, opts = {}) {
  const enc = typeof encOrId === 'string' ? encounterById(encOrId) : encOrId;
  if (!enc) return null;
  const mul = Math.max(0, Number(opts.mul ?? 1) || 0);
  const ngMul = 1 + Math.log1p(Math.max(0, Math.round(opts.ngPlus || 0))) / Math.LN2 * 0.25;
  const firstClear = opts.firstClear !== false;
  const r = enc.reward;
  const motes = Math.round(r.motes * mul * ngMul);
  const xp = Math.round(r.xp * mul * ngMul);
  const itemId = firstClear ? r.itemId : null;
  return {
    encounterId: enc.id,
    motes, xp,
    itemId,
    itemCount: itemId ? r.itemCount : 0,
    itemNameAr: itemId ? (CONSUMABLE_BY_ID[itemId]?.nameAr || itemId) : null,
    heal: r.heal || 0,
    cache: firstClear && !!r.cache,
    firstClear,
    labelAr: `+${motes} جمرة` + (itemId ? ` + ${CONSUMABLE_BY_ID[itemId]?.nameAr || itemId}` : ''),
  };
}

/* ================================================================ التحقق */

/**
 * تحقق برمجي شامل. يرجع مصفوفة أخطاء [{id, code, message}] — فارغة = سليم.
 * يفحص: ids فريدة، مراحل/مناطق/قدرات/أعداء/عناصر حقيقية، نص عربي،
 * مرساة داخل الحدود وعلى أرض/منصة وبعيدة عن البداية والبوابة والزعيم،
 * كل عنصر محلول داخل الحدود وغير مدفون في صلب (أرضي على أرض، طائر في
 * فراغ، ثعبان في ماء)، مفاتيح مرتبطة ببواباتها، مكافآت سليمة، وكل
 * المواقف اختيارية لا تحجب الإنهاء. تغطية التوزيع (>=24، كل منطقة، كل
 * مرحلة يدوية، كل نوع) تُفحص افتراضيًا للقائمة الكاملة فقط؛ مرّر
 * {coverage:true|false} للتحكم الصريح عند فحص قائمة جزئية.
 */
export function validateEncounters(list = ENCOUNTERS, opts = {}) {
  const errors = [];
  const err = (id, code, message) => errors.push({ id: id || null, code, message });
  const coverage = opts.coverage ?? (list === ENCOUNTERS);
  const seen = new Set();
  const resolvedByStage = new Map();

  for (const enc of list) {
    const id = enc.id;
    if (!id || seen.has(id)) err(id, 'duplicate-id', `id مكرر أو مفقود: ${id}`);
    seen.add(id);
    if (!ENCOUNTER_TYPES[enc.type]) err(id, 'bad-type', `نوع غير معروف: ${enc.type}`);
    if (!enc.nameAr || !enc.descAr) err(id, 'missing-arabic', 'اسم/وصف عربي مفقود');
    if (!(enc.relX > 0.05 && enc.relX < 0.95)) err(id, 'bad-relx', `relX خارج النطاق: ${enc.relX}`);
    if (enc.optional !== true || enc.blocksCompletion !== false) {
      err(id, 'blocks-completion', 'الموقف يجب أن يكون اختياريًا ولا يحجب الإنهاء');
    }
    if (enc.requiredAbility && !ABILITY_MAP[enc.requiredAbility]) {
      err(id, 'bad-ability', `قدرة غير موجودة: ${enc.requiredAbility}`);
    }
    if (enc.type === 'secret' && !enc.requiredAbility) {
      err(id, 'secret-without-ability', 'طريق سري بلا شرط قدرة');
    }
    const r = enc.reward || {};
    if (!(r.motes >= 0) || !(r.xp >= 0)) err(id, 'bad-reward', 'مكافأة سالبة/مفقودة');
    if (r.itemId && !CONSUMABLE_BY_ID[r.itemId]) err(id, 'bad-item', `عنصر غير موجود: ${r.itemId}`);

    const def = getLevelById(enc.stageId);
    if (!def) { err(id, 'bad-stage', `مرحلة غير موجودة: ${enc.stageId}`); continue; }
    if ((def.regionId ?? null) !== (enc.regionId ?? null)) {
      err(id, 'region-mismatch', `regionId لا يطابق المرحلة: ${enc.regionId} != ${def.regionId}`);
    }
    if (enc.stageIndex !== def.index) err(id, 'index-mismatch', 'stageIndex لا يطابق LEVELS');

    const rows = gridFor(def);
    const res = resolveEncounter(enc);
    if (!res.anchorTile) { err(id, 'no-anchor', 'تعذّر تثبيت المرساة على أرض صلبة/منصة'); continue; }
    const a = res.anchorTile;
    if (a.tx < 0 || a.ty < 0 || a.tx >= def.width || a.ty >= def.height) {
      err(id, 'anchor-out-of-bounds', 'المرساة خارج حدود المرحلة');
    }
    if (!isStandable(rows, a.tx, a.ty)) err(id, 'anchor-not-grounded', 'المرساة ليست على أرض صلبة/منصة');
    const z = res.zoneTiles;
    if (z.tx < 0 || z.ty < 0 || z.tx + z.w > def.width || z.ty + z.h > def.height) {
      err(id, 'zone-out-of-bounds', 'منطقة الموقف خارج حدود المرحلة');
    }
    if (!resolvedByStage.has(def.id)) resolvedByStage.set(def.id, []);
    for (const other of resolvedByStage.get(def.id)) {
      if (Math.abs(other.anchorTile.tx - a.tx) < 8) {
        err(id, 'anchor-overlap', `مرساة قريبة جدًا من ${other.id} في نفس المرحلة`);
      }
    }
    resolvedByStage.get(def.id).push(res);

    if (enc.type === 'combat') {
      const total = res.waves.reduce((n, w) => n + w.spawns.length, 0);
      if (!res.waves.length || total < 2 || total > 12) err(id, 'bad-waves', `عدد أعداء غير سليم: ${total}`);
      for (const wave of res.waves) for (const s of wave.spawns) {
        if (!LETTER_BY_KIND[s.kind] || s.letter !== LETTER_BY_KIND[s.kind]) {
          err(id, 'bad-enemy', `عدو/حرف غير حقيقي: ${s.kind}/${s.letter}`);
        }
        if (!s.tile) { err(id, 'spawn-unplaced', `تعذّر وضع ${s.kind}`); continue; }
        if (SWIMMING.has(s.kind) && charAt(rows, s.tile.tx, s.tile.ty) !== '~') {
          err(id, 'eel-not-in-water', 'ثعبان خارج الماء');
        } else if (FLYING.has(s.kind) && !isFreeCh(charAt(rows, s.tile.tx, s.tile.ty))) {
          err(id, 'flyer-in-solid', 'عدو طائر داخل صلب');
        } else if (!FLYING.has(s.kind) && !SWIMMING.has(s.kind) && !isStandable(rows, s.tile.tx, s.tile.ty)) {
          err(id, 'spawn-not-grounded', `عدو أرضي ${s.kind} ليس على أرض/منصة`);
        }
      }
    }
    if (enc.type === 'platform' && res.platforms.length < 2) {
      err(id, 'too-few-platforms', 'جزء منصات بأقل من منصتين');
    }
    for (const p of res.platforms) {
      if (!p.tile) err(id, 'platform-unplaced', 'تعذّر وضع منصة دون تداخل مع صلب');
    }
    for (const hz of res.hazards) {
      if (!hz.tile) err(id, 'hazard-unplaced', `تعذّر وضع خطر ${hz.kind} داخل الحدود`);
    }
    const gateIds = new Set(res.gates.map((g) => g.id));
    for (const sw of res.switches) {
      if (!sw.tile) err(id, 'switch-unplaced', `تعذّر وضع مفتاح ${sw.id}`);
      if (!gateIds.has(sw.opensGateId)) err(id, 'switch-without-gate', `مفتاح ${sw.id} بلا بوابة`);
    }
    for (const g of res.gates) {
      if (!g.tile) err(id, 'gate-unplaced', `تعذّر وضع بوابة ${g.id}`);
      if (g.opensOn !== 'complete' && g.opensOn !== 'switch') {
        err(id, 'gate-never-opens', `بوابة ${g.id} بلا شرط فتح`);
      }
    }
    if (enc.type === 'secret') {
      const s = res.secret;
      if (!s || s.path.length < 2) err(id, 'secret-path-short', 'مسار سري قصير/مفقود');
      else {
        for (const p of s.path) if (!p.tile) err(id, 'secret-path-unplaced', 'درجة سرية متداخلة مع صلب');
        if (!s.cacheTile || !isFreeCh(charAt(rows, s.cacheTile.tx, s.cacheTile.ty))) {
          err(id, 'secret-cache-buried', 'مخبأ الطريق السري داخل صلب/خطر');
        }
        if (Math.abs(s.entranceTile.tx - a.tx) > 8) err(id, 'secret-entrance-far', 'مدخل السري بعيد عن المرساة');
        // الخروج عند المرساة نفسها: السقوط يعيدك للطريق الرئيسي دائمًا.
        if (s.exitTile.tx !== a.tx || s.exitTile.ty !== a.ty) {
          err(id, 'secret-no-return', 'الطريق السري بلا عودة للمرساة');
        }
      }
    }
  }

  if (coverage) {
    if (list.length < 24) err(null, 'too-few', `مواقف أقل من 24: ${list.length}`);
    for (const region of REGIONS) {
      if (!list.some((e) => e.regionId === region.id)) err(null, 'region-uncovered', `منطقة بلا موقف: ${region.id}`);
    }
    for (const def of LEVELS.slice(0, 5)) {
      if (!list.some((e) => e.stageId === def.id)) err(null, 'hand-stage-uncovered', `مرحلة يدوية بلا موقف: ${def.id}`);
    }
    for (const type of Object.keys(ENCOUNTER_TYPES)) {
      const n = list.filter((e) => e.type === type).length;
      if (n < 6) err(null, 'type-uncovered', `نوع ${type} ممثل بأقل من 6: ${n}`);
    }
  }
  return errors;
}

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
    nameAr: 'الحارس الأجوف', titleAr: 'حارس الشمس المدفونة',
    w: 40, h: 52, hp: 34, grounded: true, contactDmg: 1, chargeDmg: 2,
    arenaPad: 190, music: 'boss', deathColor: '#ffb347', accentColor: '#ffe9a8',
  },
  bellwright: {
    name: 'The Bellwright', title: 'Voice of the Silent Choir',
    nameAr: 'صانع الأجراس', titleAr: 'صوت الجوقة الصامتة',
    w: 34, h: 46, hp: 36, grounded: false, contactDmg: 1, chargeDmg: 1,
    arenaPad: 210, music: 'boss', deathColor: '#c9a6ff', accentColor: '#ffd79a',
  },
  aurel: {
    name: 'Aurel, the Unlit Crown', title: 'Thief of the First Light',
    nameAr: 'أوريل، التاج المطفأ', titleAr: 'سارق النور الأول',
    w: 48, h: 70, hp: 44, grounded: false, contactDmg: 1, chargeDmg: 2,
    arenaPad: 230, music: 'bossFinal', deathColor: '#ff5a8a', accentColor: '#ffd1f0',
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
/* ===================================================== guardian mechanics
 * One unique, region-linked mechanic per guardian, layered over its
 * fight pattern in _thinkMechanic(). This table is the single source of
 * truth for the mechanic id and every Arabic string the UI / hints /
 * telegraphs need. Shared fairness contract: the telegraph duration
 * never shrinks with phase/difficulty/NG+, mechanic damage is capped
 * at 1, healing is capped per phase, and shields always have a stated
 * break condition with frequent windows — no soft-locks.
 *   nameAr / descAr     what the mechanic is and does in update()
 *   telegraphAr         the readable warning before it fires
 *   weaknessAr          the mechanic's weak point / break condition
 *   counterAr           the intended counter-play
 */
const _mech = (regionId, mechanicId, nameAr, descAr, telegraphAr, weaknessAr, counterAr) => Object.freeze({
  regionId, bossId: `region-${regionId}`, mechanicId, nameAr, descAr, telegraphAr, weaknessAr, counterAr,
});
export const BOSS_MECHANICS_AR = Object.freeze({
  'forgotten-forest': _mech('forgotten-forest', 'root_snares', 'كمائن الجذور',
    'يزرع الحارس دائرتين من الجذور عند قدميك وأمام خطوتك؛ بعد مهلة تنفجر الجذور من الأرض مؤذية من يقف عليها.',
    'دوائر خضراء نابضة على الأرض تعلن مكان انفجار الجذور ومهلته.',
    'الجذور لا تصيب من في الهواء، ومكانها ثابت منذ زرعها.',
    'غادر الدائرتين أو اقفز لحظة اكتمال النبض.'),
  'ash-valley': _mech('ash-valley', 'ember_vents', 'منافس الجمر',
    'تتشقق الأرض في ثلاثة منافس متتابعة تنفث أعمدة جمر عمودية واحدًا بعد آخر، تاركة فجوات آمنة بينها.',
    'شقوق متوهجة على الأرض تومض قبل نفث كل عمود بالترتيب.',
    'الأعمدة ضيقة ومتتابعة لا متزامنة؛ الفجوات بينها آمنة تمامًا.',
    'قف في الفجوة أو اعبر خلف العمود الذي نفث للتو.'),
  'hollow-mines': _mech('hollow-mines', 'ore_shell', 'قشرة الخام',
    'قشرة معدنية تصدّ الطلقات العادية؛ لا تنكسر إلا بضرب قلبه المكشوف أثناء تعافيه بعد القفزة، أو بتشقيقها باندفاع الفراغ وانفجار النور، فتنهار مؤقتًا ثم تتجدد، وتعيد ترميم تشققاتها إن تركتها.',
    'لمعة معدنية على القشرة تعني أنها مغلقة؛ توهّج القلب أثناء تعافيه يعني أن الضرب ينفع الآن.',
    'بعد كل قفزة يقف مكشوف القلب، وثلاث تشقيقات بالاندفاع أو النور تكسر القشرة أيضًا.',
    'اصبر حتى يتعافى بعد قفزته واضرب القلب، أو شقّق القشرة بالاندفاع والنور.'),
  'crimson-land': _mech('crimson-land', 'blood_pools', 'برك الدم',
    'يفتح بركتين قرمزيتين؛ إن وقفت في إحداهما عند نبضها امتصّ الحارس منك واستعاد صحة، بحدّ أقصى لكل طور.',
    'برك حمراء نابضة على الأرض تعلن لحظة الامتصاص القادمة.',
    'لا يستفيد إلا إن وقفت داخل البركة لحظة النبض، وشفاؤه محدود لكل طور.',
    'اخرج من البركتين قبل اكتمال النبض ولا تقاتل من داخلهما.'),
  'drowned-kingdom': _mech('drowned-kingdom', 'tide_current', 'تيار المدّ',
    'تستدعي الملكة تيار مدّ يدفعك أفقيًا عبر الساحة لبضع لحظات، ويتبدّل اتجاهه في كل مرة.',
    'رذاذ وأسهم مائية عند طرف الساحة تعلن اتجاه التيار قبل وصوله.',
    'التيار يدفع ولا يؤذي بنفسه؛ الاندفاع عكسه أو القفز يلغيان أثره تقريبًا.',
    'اندفع عكس التيار أو اقفز واصبر حتى يمرّ، ولا تدعه يدفعك نحو هجماتها.'),
  'frozen-cathedral': _mech('frozen-cathedral', 'frost_ring', 'حلقة الصقيع',
    'يقرع الحارس جرسه فتنطلق حلقة صقيع متسعة على الأرض؛ تصيب من يقف على الأرض حين تعبره الحلقة.',
    'قرعة الجرس وحلقة زرقاء صغيرة حوله تعلنان الحلقة المتسعة القادمة.',
    'الحلقة أرضية فقط ولها لحظة عبور واحدة واضحة عند قدميك.',
    'اقفز فوق الحلقة لحظة وصولها إليك.'),
  'cursed-library': _mech('cursed-library', 'ink_gravity_wells', 'آبار حبر الجاذبية',
    'يرسم الكتاب بئرَي حبر تجذبانك نحوهما ثم تنفجران؛ الجذب يشتد كلما اقتربت من المركز.',
    'دوائر حبر دوّارة على الأرض تعلن مركزَي الجذب ومهلة الانفجار.',
    'الجذب محدود القوة وينتهي بالانفجار؛ الاندفاع يخرجك منه دائمًا.',
    'ابتعد عن المركزين واندفع عكس الجذب إن سحبك إليهما.'),
  'shadow-world': _mech('shadow-world', 'shadow_decoys', 'نسخ الظل',
    'يطفئ قلب العتمة نوره ويترك نسختين ظلّيتين، ثم يظهر خلف ظهرك وتلمع عيناه قبل اندفاعة مباشرة.',
    'اختفاؤه مع نسختين ثابتتين، ثم وميض عينين خلفك يسبق الاندفاعة.',
    'النسختان لا تتحركان ولا تؤذيان؛ الحقيقي دائمًا خلفك ووميضه يفضحه.',
    'تجاهل النسختين واستدر أو اندفع فور وميض العينين خلفك.'),
  'old-castle': _mech('old-castle', 'throne_guard', 'حرس العرش',
    'يستدعي الحارس حارسَين ويحتمي خلفهما: لا يصله ضرر ما دام أحدهما حيًا، فإذا سقطا انكشف حتى الاستدعاء التالي.',
    'رايات مرفوعة ونداء الحارس يعلنان قدوم الحرس وقيام الحماية.',
    'الحماية تسقط بسقوط الحرس، وعددهم محدود ولا يتجدد فورًا.',
    'اقضِ على الحرس أولًا ثم اضرب الحارس في فترة انكشافه.'),
  'deep-abyss': _mech('deep-abyss', 'abyss_pressure', 'ضغط الهاوية',
    'يضغط نور الهاوية على الساحة فتثقل جاذبيتك لحظات: قفزاتك أقصر وسقوطك أسرع، بينما يقفز هو كالمعتاد.',
    'حلقة ضغط تنكمش حول الساحة وتوهّج أزرق يعلنان موجة الضغط.',
    'الضغط لا يؤذي بنفسه ولا يدوم؛ الأرض والاندفاع الأفقي لا يتأثران به.',
    'قاتل على الأرض واندفع أفقيًا حتى تنقضي موجة الضغط.'),
  'lost-gardens': _mech('lost-gardens', 'bloom_trample', 'أزهار الشفاء',
    'تنبت زهرتان تتفتحان ببطء؛ إن دهست إحداهما قبل تفتحها ماتت، وإن تفتحت شفت الشجرة وأطلقت شوكات، بشفاء محدود لكل طور.',
    'برعمان نابضان على الأرض يعلنان مكان الزهرتين ومهلة تفتحهما.',
    'دهس البرعم بلمسه يلغيه تمامًا قبل أن يشفى الحارس أو يطلق شوكاته.',
    'المس البرعمين قبل اكتمال نبضهما، ولو عرّضك ذلك للاقتراب.'),
  'broken-empire': _mech('broken-empire', 'ricochet_decree', 'مرسوم الارتداد',
    'يصوّب التاج شعاعًا ينعكس عن جدار الساحة مرة واحدة؛ خطّا الشعاع مرسومان قبل إطلاقه ولا يتغيران.',
    'خطّان متقطعان من التاج إلى الجدار ثم عبر الساحة يعلنان مسار الشعاع المنعكس.',
    'المسار ثابت منذ رسمه، ونقطة الانعكاس على الجدار معلومة دائمًا.',
    'اخرج من الخطّين معًا؛ الوقوف خلف نقطة الانعكاس لا يحميك من الشطر الثاني.'),
});
/** Mechanic ids in region order (forest … empire). */
export const BOSS_MECHANIC_IDS = Object.values(BOSS_MECHANICS_AR).map((m) => m.mechanicId);

const RB = (regionId, bestiaryRegion, nameAr, titleAr, pattern, grounded, hp, rewardAbility, color) => ({
  id: `region-${regionId}`, regionId, bestiaryRegion, name: nameAr, nameAr, title: titleAr, titleAr,
  pattern, grounded, hp, rewardAbility, deathColor: color, accentColor: color,
  w: grounded ? 46 : 42, h: grounded ? 58 : 54,
  contactDmg: 1, chargeDmg: 2, arenaPad: 230, music: 'boss',
  speciesId: `bst-${bestiaryRegion}-legendary-1`,
  mechanicId: BOSS_MECHANICS_AR[regionId].mechanicId,
  mechanicAr: BOSS_MECHANICS_AR[regionId],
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

/* ================================================= boss reachability ==
 * Fairness contract (the flying-boss fix): a boss may keep its aerial
 * identity, but in EVERY phase it must periodically come inside the
 * player's basic kit — the horizontal ember bolt fired from the arena
 * floor (standing, no jump/dash/ability needed), at a horizontal gap a
 * player can comfortably shoot across.
 *
 * Numbers are grounded in the live tuning:
 *   player 11x24 standing on the floor -> centre 12px above it, bolt
 *   spawns at centre-1 => 13px above the floor, radius 5, speed 350,
 *   life 1.7s (range ~595px). Jump apex adds ~62px (vy -424, g 1450),
 *   so a jump-bolt flies ~68-75px above the floor; we credit only 68.
 * Flying bosses spawn/hover ~92px above the floor (snipers ~118px),
 * i.e. their underside sits at/above jump-bolt height while they also
 * keep 70-170px of horizontal distance — effectively unhittable. So
 * every flying boss now runs a telegraphed descent cycle (see
 * _thinkVulnerability): Arabic tell -> swoop to window height ~96px
 * from the player -> hold exposed -> rise. Grounded bosses already
 * fight on the floor and walk/charge toward the player; their window
 * is their ordinary ground presence (recover = exposed core where a
 * mechanic shield exists).
 */
export const BOSS_REACHABILITY = Object.freeze({
  standingBoltAboveGround: 13,   // bolt centre height, feet on floor
  jumpBoltAboveGround: 68,       // conservative jump-apex bolt height
  boltRadius: 5,
  boltRange: 350 * 1.7,          // speed x life
  maxWindowGapX: 160,            // window must be this close or closer
  windowGapX: 96,                // descent target gap from the player
  telegraphSec: 0.7,             // Arabic tell before descending
  descendSec: 0.55,
  holdSec: 1.7,                  // exposed at window height
  riseSec: 0.6,
  firstWindowSec: 1.4,           // after intro, first descent begins
  phaseWindowSec: 1.0,           // after a phase roar, next descent
  gapBetweenWindowsSec: Object.freeze({ 1: 3.8, 2: 3.5, 3: 3.2 }),
  telegraphAr: 'ينزل إلى مداك… استعد!',
  exposedAr: 'اضرب الآن!',
});

/** Centre height above the arena floor during the vulnerability window. */
export function bossWindowCenterAboveGround(def) {
  if (!def) return 0;
  // Grounded: standing on the floor. Flying: underside ~14px above the
  // floor (capped so tall bosses do not clip through it), which puts
  // the body squarely across the standing bolt's 8..18px band.
  return def.grounded ? def.h / 2 : Math.min(44, def.h / 2 + 14);
}

/**
 * Pure check: would a horizontal ember bolt fired from the arena floor
 * (standing, or at jump apex) overlap a boss body whose centre is
 * `centerAboveGround` px above that floor, `gapX` px away?
 */
export function bossInBoltRange(def, centerAboveGround, gapX) {
  const R = BOSS_REACHABILITY;
  if (!def || !(gapX >= 0) || gapX > R.boltRange) return false;
  const bottom = centerAboveGround - def.h / 2;
  const top = centerAboveGround + def.h / 2;
  const hits = (boltY) => bottom <= boltY + R.boltRadius && top >= boltY - R.boltRadius;
  return hits(R.standingBoltAboveGround) || hits(R.jumpBoltAboveGround);
}

/**
 * Testable report: one entry per boss (3 originals + 12 guardians),
 * each with a per-phase vulnerability window proving the boss comes
 * within basic-bolt range of a player standing on the arena floor.
 * `reachable` is computed, not asserted — if tuning drifts, it flips.
 */
export function bossReachabilityReport() {
  const R = BOSS_REACHABILITY;
  const defs = [
    ...Object.entries(BOSSES).map(([id, d]) => ({ ...d, id })),
    ...Object.values(REGION_BOSSES),
  ];
  return defs.map((def) => {
    const center = bossWindowCenterAboveGround(def);
    const phases = [1, 2, 3].map((phase) => ({
      phase,
      windowKind: def.grounded ? 'ground' : 'descend',
      centerAboveGround: center,
      bottomAboveGround: center - def.h / 2,
      gapX: def.grounded ? 0 : R.windowGapX,
      maxGapX: R.maxWindowGapX,
      telegraphSec: def.grounded ? 0 : R.telegraphSec,
      windowSec: def.grounded ? null : R.holdSec, // null = continuous ground presence
      everySec: def.grounded ? 0 : R.gapBetweenWindowsSec[phase],
      standingBoltHits: bossInBoltRange(def, center, def.grounded ? 0 : R.windowGapX)
        && (center - def.h / 2) <= R.standingBoltAboveGround + R.boltRadius,
      reachable: bossInBoltRange(def, center, def.grounded ? 0 : R.windowGapX)
        && (def.grounded || R.windowGapX <= R.maxWindowGapX),
    }));
    return {
      id: def.id, nameAr: def.nameAr || def.name, grounded: !!def.grounded,
      pattern: def.pattern || def.id, phases,
      noteAr: def.grounded
        ? 'يقاتل على أرضية الساحة ويقترب من اللاعب؛ طلقة الجمرة الأفقية تصيبه دائمًا'
        : 'طائر، لكنه ينزل دوريًا بتليغراف عربي إلى مدى طلقة الجمرة من الأرض',
      reachableEveryPhase: phases.every((w) => w.reachable && w.standingBoltHits),
    };
  });
}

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
    this.nameAr = K.nameAr || K.name;
    this.titleAr = K.titleAr || K.title;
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
    // ---- region mechanic (BOSS_MECHANICS_AR): public fields for the
    // renderer/UI/tests. mechanicHazards holds live zones (roots, vents,
    // pools, wells, blooms, frost ring); mechanicAim the ricochet path;
    // mechanicDecoys the shadow copies; telegraphAr the Arabic tell.
    this.mechanicId = regionDef ? regionDef.mechanicId : null;
    this.mechanicAr = regionDef ? regionDef.mechanicAr : null;
    this.telegraphAr = null;
    this.mechanicHazards = [];
    this.mechanicAim = null;
    this.mechanicDecoys = [];
    this.mechanicShield = false;   // ore shell / throne guard up
    this._mech = {
      phase: 'idle', t: 0, dur: 0, cd: 3.2, dir: -1, x: 0, y: 0,
      fired: false, shellHp: 3, shellBrokenT: 0, healUsed: 0, healPhase: 1,
      tideDir: 1, hintCd: 0,
    };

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
    // Vulnerability descent cycle (flying bosses; see BOSS_REACHABILITY).
    // exposed/vulnPhase are public for the renderer, HUD and tests.
    this.exposed = false;
    this.vulnPhase = 'none'; // none | telegraph | descend | hold | rise
    this.vulnT = 0;
    this.vulnTimer = BOSS_REACHABILITY.firstWindowSec;
    this.vulnSide = -1;
    this.vulnTelegraphAr = null;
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

    // Region-mechanic shields (break conditions in BOSS_MECHANICS_AR).
    if (this.mechanicId === 'ore_shell' && this._mech.shellBrokenT <= 0) {
      const exposedCore = this.state === 'recover';
      const cracking = opts.pierce || opts.source === 'nova' || opts.source === 'dash';
      if (!exposedCore && !cracking) {
        this.hurtFlash = 0.45;
        world.audio.playSfx('ui_error', { vol: 0.35, pitch: 1.5, throttle: 90 });
        world.particles.emit('spark', this.x, this.y - 6, { count: 8, color: this.K.deathColor });
        this._mechHint(world, 'القشرة مغلقة: اضرب القلب أثناء تعافيه');
        return false;
      }
      // Exposed-core hits damage the boss (below) and crack the shell;
      // pierce/nova/dash against the closed shell only crack it.
      this._mech.shellHp -= 1;
      world.particles.emit('shards', this.x, this.y - 6, { count: 8, color: this.K.deathColor });
      if (this._mech.shellHp <= 0) {
        this._mech.shellBrokenT = 7;
        this._mech.shellHp = 3;
        this.mechanicShield = false;
        this._mechFloat(world, 'انكسرت قشرة الخام!');
        world.audio.playSfx('gate', { vol: 0.6, pitch: 0.7, throttle: 150 });
        world.particles.emit('explode', this.x, this.y, { count: 20, color: this.K.deathColor });
      }
      if (!exposedCore) return false;
    }
    if (this.mechanicId === 'throne_guard' && Array.isArray(world.enemies)
        && world.enemies.some((e) => e && !e.dead && e.summonedBy === this.uid)) {
      this.hurtFlash = 0.45;
      world.audio.playSfx('ui_error', { vol: 0.35, pitch: 1.4, throttle: 90 });
      world.particles.emit('spark', this.x, this.y - 6, { count: 8, color: this.K.deathColor });
      this._mechHint(world, 'محميّ بحرسه: اقضِ على الحرس أولًا');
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
      this._mech.healUsed = 0;       // per-phase mechanic healing cap
      this._mech.healPhase = want;
      this.state = 'roar';
      this.stateTime = 0;
      this.invuln = 1.0;
      // Every phase gets its own descent window shortly after the roar.
      this.vulnPhase = 'none';
      this.exposed = false;
      this.vulnTelegraphAr = null;
      this.vulnTimer = Math.min(this.vulnTimer, BOSS_REACHABILITY.phaseWindowSec);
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
    this.mechanicHazards = [];
    this.mechanicDecoys = [];
    this.mechanicAim = null;
    this.telegraphAr = null;
    this.windup = null;
    this.hidden = false;
    this.phased = false;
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
    this.exposed = false;
    this.vulnPhase = 'none';
    this.vulnT = 0;
    this.vulnTimer = BOSS_REACHABILITY.firstWindowSec;
    this.vulnTelegraphAr = null;
    this.telegraphAr = null;
    this.mechanicHazards = [];
    this.mechanicAim = null;
    this.mechanicDecoys = [];
    this.mechanicShield = false;
    this.hidden = false;
    this.phased = false;
    this._mech = {
      phase: 'idle', t: 0, dur: 0, cd: 3.2, dir: -1, x: 0, y: 0,
      fired: false, shellHp: 3, shellBrokenT: 0, healUsed: 0, healPhase: 1,
      tideDir: 1, hintCd: 0,
    };
  }

  /* ---------------------------------------------------------------- update */

  update(dt, world) {
    const speed = Math.abs(this.vx);
    this.animPhase += dt * (0.55 + clamp(speed / 60, 0, 1) * 1.7);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 4);
    if (this.invuln > 0 && !this.dead) this.invuln -= dt;
    if (this.touchCd > 0) this.touchCd -= dt;
    if (this.rockCd > 0) this.rockCd -= dt;
    if (this.beamT > 0) this.beamT -= dt;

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
    // Grounded bosses are exposed while recovering (the punish window,
    // and the ore-shell's open core); flyers set exposed in the descent.
    if (this.grounded) this.exposed = this.state === 'recover';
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
    if (!this.grounded && this._thinkVulnerability(dt, world, p)) return;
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
    // Region mechanic layer: live zones tick alongside the pattern; an
    // active mechanic telegraph/strike owns the body until it resolves.
    this._tickMechanicHazards(dt, world, p);
    // An active mechanic owns the body; otherwise a due descent window
    // outranks starting a new mechanic, so flyers always come down.
    if (this._mech.phase !== 'idle') {
      if (!this.grounded && this.vulnPhase === 'none' && this.vulnTimer > 0) this.vulnTimer -= dt;
      if (this._thinkMechanic(dt, world, p)) return;
    }
    if (!this.grounded && this._thinkVulnerability(dt, world, p)) return;
    if (this._thinkMechanic(dt, world, p)) return;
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

  /* ------------------------------------------------ region mechanics ==
   * One unique mechanic per guardian (BOSS_MECHANICS_AR), layered over
   * the pattern. Contract: fixed telegraph (Arabic label + windup field
   * + particles + float text) -> resolve -> pattern resumes while any
   * zones (mechanicHazards) keep ticking. Mechanic damage is capped
   * at 1 and healing at 2 per phase, whatever the difficulty/NG+ scale
   * on hp/contact damage. Returns true while the mechanic owns the body.
   */

  _mechFloat(world, text) {
    if (Array.isArray(world.floatTexts)) {
      world.floatTexts.push({ x: this.x, y: this.y - this.h / 2 - 18, text, t: 0, color: '#ffe9a8' });
    }
  }

  _mechHint(world, text) {
    if (this._mech.hintCd > 0) return;
    this._mech.hintCd = 2.4;
    this._mechFloat(world, text);
  }

  _mechHeal(world) {
    if (this._mech.healUsed >= 2 || this.hp >= this.maxHp * 0.92) return false;
    this._mech.healUsed += 1;
    this.hp = Math.min(this.maxHp, this.hp + 1);
    world.particles.emit('heal', this.x, this.y - this.h * 0.3, { count: 14, color: this.K.deathColor });
    world.audio.playSfx('heal', { vol: 0.45, pitch: 0.8, throttle: 200 });
    this._mechFloat(world, 'استعاد الحارس صحته!');
    return true;
  }

  _mechStart(dur, world, p) {
    const m = this._mech;
    m.phase = 'telegraph';
    m.t = dur;
    m.dur = dur;
    m.fired = false;
    m.dir = p ? (sign(p.x - this.x) || this.facing) : this.facing;
    m.x = p ? p.x : this.x;
    m.y = p ? p.y : this.y;
    this.state = 'telegraph';
    this.stateTime = 0;
    this.telegraphAr = this.mechanicAr.telegraphAr;
    this.windup = {
      kind: `mech:${this.mechanicId}`, t: dur, dur, dir: m.dir,
      labelAr: this.mechanicAr.nameAr,
    };
    this._mechFloat(world, this.mechanicAr.nameAr);
    world.audio.playSfx('warn', { vol: 0.42, pitch: 0.85, throttle: 220 });
    world.particles.emit('nova', this.x, this.y, { count: 14, color: this.K.deathColor, speedScale: 0.7 });
  }

  _mechEnd(cdBase) {
    const m = this._mech;
    m.phase = 'idle';
    m.t = 0;
    // Later phases cycle the mechanic a little faster; the telegraph
    // itself never shortens.
    m.cd = Math.max(3.4, cdBase - (this.phase - 1) * 0.6);
    this.telegraphAr = null;
    this.mechanicAim = null;
    this.mechanicDecoys = [];
    this.hidden = false;
    this.phased = false;
    if (this.windup && String(this.windup.kind).startsWith('mech:')) this.windup = null;
    this.state = this.grounded ? 'walk' : 'idle';
    this.stateTime = 0;
    this.atkTimer = 0;
  }

  _mechHold(dt, world) {
    if (this.grounded) {
      this.vx = approach(this.vx, 0, 600 * dt);
      this._ground(dt, world);
    } else {
      this._hover(dt, world, this.x, this.hoverY, 46);
    }
  }

  _thinkMechanic(dt, world, p) {
    const m = this._mech;
    if (m.hintCd > 0) m.hintCd -= dt;
    if (m.shellBrokenT > 0) {
      m.shellBrokenT -= dt;
      if (m.shellBrokenT <= 0 && this.mechanicId === 'ore_shell') {
        this._mechFloat(world, 'تجدّدت قشرة الخام');
        world.particles.emit('shards', this.x, this.y, { count: 14, color: this.K.deathColor });
      }
    }
    // Shield state for renderer/UI.
    if (this.mechanicId === 'ore_shell') this.mechanicShield = m.shellBrokenT <= 0;
    else if (this.mechanicId === 'throne_guard') {
      this.mechanicShield = Array.isArray(world.enemies)
        && world.enemies.some((e) => e && !e.dead && e.summonedBy === this.uid);
    }

    if (m.phase === 'idle') {
      if (m.cd > 0) m.cd -= dt;
      if (m.cd > 0 || !p || p.dead) return false;
      // Only interrupt from a neutral pattern state, never mid-charge.
      if (!['walk', 'idle', 'recover'].includes(this.state)) return false;
      return this._mechMaybeStart(world, p);
    }

    m.t -= dt;
    if (this.windup && String(this.windup.kind).startsWith('mech:')) {
      this.windup.t = Math.max(0, m.t);
    }
    const done = m.t <= 0;

    if (m.phase === 'active') {
      // Sustained mechanics: tide current, abyss pressure, shadow charge.
      if (this.mechanicId === 'tide_current') {
        this._mechHold(dt, world);
        if (p && !p.dead && p.state !== 'dash') {
          p.vx = approach(p.vx || 0, m.dir * 185, 520 * dt);
        }
        if (Math.random() < dt * 18) {
          world.particles.emit('bubble', this.x + (Math.random() - 0.5) * 260, this.y + 24, { count: 1, speedScale: 0.7 });
        }
        if (done) { m.tideDir *= -1; this._mechEnd(7); }
        return true;
      }
      if (this.mechanicId === 'abyss_pressure') {
        this._mechHold(dt, world);
        if (p && !p.dead && !p.onGround && p.state !== 'dash') {
          p.vy = Math.min((p.vy || 0) + 780 * dt, 540);
        }
        if (Math.random() < dt * 14) {
          world.particles.emit('shadow', this.x + (Math.random() - 0.5) * 280, this.y - 40, { count: 1, speedScale: 0.5 });
        }
        if (done) this._mechEnd(7);
        return true;
      }
      if (this.mechanicId === 'shadow_decoys') {
        this.state = 'charge'; // contact uses chargeDmg, as telegraphed
        this.vx = approach(this.vx, m.dir * 325, 1100 * dt);
        const res = this._ground(dt, world);
        world.particles.emit('shadow', this.x, this.y, { count: 2, color: this.K.deathColor });
        if (done || res.hitX) { this.vx = 0; this._mechEnd(7); }
        return true;
      }
      this._mechHold(dt, world);
      if (done) this._mechEnd(6);
      return true;
    }

    // Telegraph phase: hold position (shadow boss is already hidden
    // behind the player; only its eyes spark), then resolve.
    if (this.mechanicId === 'shadow_decoys') {
      this.vx = approach(this.vx, 0, 600 * dt);
      this._ground(dt, world);
      if (Math.random() < dt * 10) {
        world.particles.emit('spark', this.x, this.y - 8, { count: 1, color: '#ff5a8a' });
      }
    } else {
      this._facePlayer(p);
      this._mechHold(dt, world);
      if (Math.random() < dt * 12) {
        world.particles.emit('spark', this.x, this.y - this.h * 0.35, { count: 1, color: this.K.deathColor });
      }
    }
    if (!done) return true;
    this._mechResolve(world, p);
    return true;
  }

  _mechMaybeStart(world, p) {
    const m = this._mech;
    const retry = (cd = 0.8) => { m.cd = cd; return false; };
    switch (this.mechanicId) {
      case 'ore_shell':
        // Passive shield; the active beat is re-knitting a cracked
        // shell. Never start from recover: that is the exposed-core
        // window the player is meant to punish.
        if (m.shellBrokenT > 0 || m.shellHp >= 3 || this.state === 'recover') return retry(1.6);
        this._mechStart(0.7, world, p);
        return true;
      case 'throne_guard': {
        const guards = Array.isArray(world.enemies)
          ? world.enemies.filter((e) => e && !e.dead && e.summonedBy === this.uid).length : 0;
        if (guards > 0 || typeof world.spawnRegionMinion !== 'function') return retry(1.2);
        this._mechStart(0.8, world, p);
        return true;
      }
      case 'shadow_decoys': {
        this._mechStart(0.75, world, p);
        // Vanish, leave two static decoys, reappear hidden behind player.
        this.mechanicDecoys = [
          { x: clamp(this.x - 72, this.arena.left, this.arena.right), y: this.y },
          { x: clamp(this.x + 72, this.arena.left, this.arena.right), y: this.y },
        ];
        world.particles.emit('shadow', this.x, this.y, { count: 20, color: this.K.deathColor });
        const behind = -(p.facing || 1);
        this.x = clamp(p.x + behind * 58, this.arena.left, this.arena.right);
        this.facing = sign(p.x - this.x) || 1;
        m.dir = this.facing;
        this.vx = 0;
        this.hidden = true;
        this.phased = true;
        return true;
      }
      case 'ricochet_decree': {
        this._mechStart(0.85, world, p);
        // Locked two-segment path: boss -> arena wall -> reflected,
        // solved so the reflected segment passes through where the
        // player stood at the tell (moving after the tell dodges it).
        const wallX = p.x >= this.x ? this.arena.right : this.arena.left;
        const by = this.y - 4, py = p.y - 4;
        const denom = (p.x - wallX) - (wallX - this.x);
        const solvedWy = denom !== 0
          ? (by * (p.x - wallX) - py * (wallX - this.x)) / denom
          : py;
        const wy = clamp(solvedWy, this.y - 150, (this.arena.groundY ?? this.y + 150) - 8);
        const dx = wallX - this.x, dy = wy - (this.y - 4);
        const dl = Math.hypot(dx, dy) || 1;
        const rx = -dx / dl, ry = dy / dl;
        this.mechanicAim = [
          { x1: this.x, y1: this.y - 4, x2: wallX, y2: wy },
          { x1: wallX, y1: wy, x2: wallX + rx * 360, y2: wy + ry * 360 },
        ];
        this.beamDir = sign(dx) || 1;
        return true;
      }
      case 'root_snares': this._mechStart(0.7, world, p); return true;
      case 'ember_vents': this._mechStart(0.65, world, p); return true;
      case 'blood_pools': this._mechStart(0.7, world, p); return true;
      case 'tide_current':
        this._mechStart(0.8, world, p);
        m.dir = m.tideDir;
        this._mechFloat(world, m.dir > 0 ? 'التيار قادم نحو اليمين' : 'التيار قادم نحو اليسار');
        return true;
      case 'frost_ring': this._mechStart(0.7, world, p); return true;
      case 'ink_gravity_wells': this._mechStart(0.75, world, p); return true;
      case 'abyss_pressure': this._mechStart(0.8, world, p); return true;
      case 'bloom_trample': this._mechStart(0.7, world, p); return true;
      default: return retry(2);
    }
  }

  _mechResolve(world, p) {
    const m = this._mech;
    const ahead = p ? clamp((p.vx || 0) * 0.55, -72, 72) : 0;
    const feetY = p ? p.y + (p.h ? p.h / 2 : 14) : this.y + this.h / 2;
    const groundY = this.arena.groundY ?? (this.grounded ? this.y + this.h / 2 : feetY);
    switch (this.mechanicId) {
      case 'root_snares':
        this.mechanicHazards.push(
          { kind: 'root', x: m.x, y: feetY, r: 46, t: 0.95, dur: 0.95 },
          { kind: 'root', x: clamp(m.x + ahead + (ahead === 0 ? m.dir * 62 : 0), this.arena.left, this.arena.right), y: feetY, r: 46, t: 1.15, dur: 1.15 },
        );
        world.audio.playSfx('gate', { vol: 0.4, pitch: 0.9, throttle: 150 });
        this._mechEnd(6.5);
        return;
      case 'ember_vents':
        [-92, 0, 92].forEach((off, i) => {
          this.mechanicHazards.push({
            kind: 'vent', x: clamp(m.x + off, this.arena.left + 16, this.arena.right - 16),
            y: groundY, r: 22, t: 0.35 + i * 0.45, dur: 0.35 + i * 0.45,
          });
        });
        world.audio.playSfx('explode', { vol: 0.35, pitch: 0.8, throttle: 150 });
        this._mechEnd(7);
        return;
      case 'ore_shell':
        m.shellHp = Math.min(3, m.shellHp + 1);
        this._mechFloat(world, 'ترمّمت قشرة الخام');
        world.particles.emit('shards', this.x, this.y - 6, { count: 10, color: this.K.deathColor });
        world.audio.playSfx('gate', { vol: 0.45, pitch: 1.1, throttle: 150 });
        this._mechEnd(5);
        return;
      case 'blood_pools':
        this.mechanicHazards.push(
          { kind: 'pool', x: m.x, y: feetY, r: 54, t: 1.1, dur: 1.1 },
          { kind: 'pool', x: clamp(m.x + ahead + (ahead === 0 ? -m.dir * 76 : 0), this.arena.left, this.arena.right), y: feetY, r: 54, t: 1.1, dur: 1.1 },
        );
        world.audio.playSfx('splash', { vol: 0.4, pitch: 0.7, throttle: 150 });
        this._mechEnd(7.5);
        return;
      case 'tide_current':
        m.phase = 'active'; m.t = 1.3; m.dur = 1.3;
        this.telegraphAr = null;
        if (this.windup) this.windup = null;
        world.audio.playSfx('splash', { vol: 0.55, pitch: 0.9, throttle: 200 });
        return;
      case 'frost_ring':
        this.mechanicHazards.push({
          kind: 'frost_ring', x: this.x, y: groundY, r: 14, t: 2.2, dur: 2.2, hit: false,
        });
        world.audio.playSfx('gate', { vol: 0.6, pitch: 1.6, throttle: 200 });
        world.particles.emit('nova', this.x, this.y, { count: 18, color: this.K.deathColor });
        this._mechEnd(6.5);
        return;
      case 'ink_gravity_wells':
        // Asymmetric offsets: equidistant wells would cancel each
        // other's pull on a stationary player.
        for (const off of [-64, 108]) {
          this.mechanicHazards.push({
            kind: 'well', x: clamp(m.x + m.dir * off, this.arena.left + 20, this.arena.right - 20),
            y: m.y, r: 52, t: 1.5, dur: 1.5,
          });
        }
        world.audio.playSfx('bolt', { vol: 0.45, pitch: 0.6, throttle: 180 });
        this._mechEnd(7.5);
        return;
      case 'shadow_decoys':
        this.hidden = false;
        this.phased = false;
        this.mechanicDecoys = [];
        m.phase = 'active'; m.t = 0.48; m.dur = 0.48;
        m.dir = this.facing;
        this.telegraphAr = null;
        if (this.windup) this.windup = null;
        world.audio.playSfx('boss_roar', { vol: 0.55, pitch: 1.2, throttle: 180 });
        return;
      case 'throne_guard': {
        let spawned = 0;
        for (let i = 0; i < 2; i++) {
          if (typeof world.spawnRegionMinion === 'function'
              && world.spawnRegionMinion(this, i)) spawned++;
        }
        this.mechanicShield = spawned > 0;
        world.audio.playSfx('boss_roar', { vol: 0.6, pitch: 0.95, throttle: 180 });
        world.particles.emit('nova', this.x, this.y, { count: 22, color: this.K.deathColor });
        this._mechEnd(6);
        return;
      }
      case 'abyss_pressure':
        m.phase = 'active'; m.t = 1.4; m.dur = 1.4;
        this.telegraphAr = null;
        if (this.windup) this.windup = null;
        world.audio.playSfx('boss_roar', { vol: 0.5, pitch: 0.65, throttle: 200 });
        world.cam?.addTrauma?.(0.35);
        return;
      case 'bloom_trample':
        for (const s of [-1, 1]) {
          this.mechanicHazards.push({
            kind: 'bloom', x: clamp(m.x + s * 112, this.arena.left + 24, this.arena.right - 24),
            y: feetY, r: 34, t: 1.9, dur: 1.9,
          });
        }
        world.audio.playSfx('heal', { vol: 0.35, pitch: 1.3, throttle: 180 });
        this._mechEnd(8);
        return;
      case 'ricochet_decree': {
        this.beamT = 0.26;
        world.audio.playSfx('bolt', { vol: 0.6, pitch: 0.5, throttle: 180 });
        if (this.mechanicAim) {
          for (const seg of this.mechanicAim) {
            for (let i = 1; i <= 8; i++) {
              const k = i / 8;
              world.particles.emit('spark',
                seg.x1 + (seg.x2 - seg.x1) * k, seg.y1 + (seg.y2 - seg.y1) * k,
                { count: 2, color: this.K.deathColor, speedScale: 0.6 });
            }
          }
          if (p && !p.dead && this.mechanicAim.some((seg) => distToSegment(p.x, p.y - 4, seg) < 19)) {
            world.hurtPlayer(1, sign(p.x - this.x) || m.dir);
          }
        }
        this._mechEnd(7);
        return;
      }
      default:
        this._mechEnd(6);
    }
  }

  _tickMechanicHazards(dt, world, p) {
    if (!this.mechanicHazards.length) return;
    for (let i = this.mechanicHazards.length - 1; i >= 0; i--) {
      const hz = this.mechanicHazards[i];
      hz.t -= dt;
      // Live zone visuals: pulsing particles at the zone (the renderer
      // can also read mechanicHazards directly).
      if (Math.random() < dt * 12) {
        if (hz.kind === 'frost_ring') {
          for (const s of [-1, 1]) {
            world.particles.emit('spark', hz.x + s * hz.r, hz.y - 4, { count: 1, color: this.K.deathColor, speedScale: 0.5 });
          }
        } else {
          world.particles.emit(
            hz.kind === 'pool' || hz.kind === 'well' ? 'shadow' : 'spark',
            hz.x + (Math.random() - 0.5) * hz.r, hz.y - 4,
            { count: 1, color: this.K.deathColor, speedScale: 0.45 });
        }
      }
      let remove = hz.t <= 0;
      if (p && !p.dead) {
        if (hz.kind === 'well') {
          const dx = hz.x - p.x, dy = hz.y - p.y;
          const d = Math.hypot(dx, dy) || 1;
          if (d < 118 && d > 10 && p.state !== 'dash') {
            const pull = 350 * (1 - d / 150);
            p.vx = (p.vx || 0) + (dx / d) * pull * dt;
            if (!p.onGround) p.vy = (p.vy || 0) + (dy / d) * pull * 0.35 * dt;
          }
        } else if (hz.kind === 'bloom') {
          if (Math.abs(p.x - hz.x) < 30 && Math.abs(p.y - (hz.y - 12)) < 42) {
            world.particles.emit('petal', hz.x, hz.y - 8, { count: 12, color: this.K.deathColor });
            world.audio.playSfx('ui_move', { vol: 0.35, pitch: 1.4, throttle: 120 });
            this._mechFloat(world, 'دُهس البرعم');
            remove = true;
            hz.t = 0;
            hz.crushed = true;
          }
        } else if (hz.kind === 'frost_ring') {
          hz.r += 195 * dt;
          const feetNearGround = Math.abs(p.y + (p.h ? p.h / 2 : 14) - hz.y) < 38;
          if (!hz.hit && p.onGround && feetNearGround && Math.abs(Math.abs(p.x - hz.x) - hz.r) < 19) {
            hz.hit = true;
            world.hurtPlayer(1, sign(p.x - hz.x) || 1);
          }
          if (hz.r > 360) remove = true;
        }
      }
      if (!remove) continue;
      this.mechanicHazards.splice(i, 1);
      if (hz.crushed) continue;
      // Zone resolution (damage capped at 1; see contract above).
      if (hz.kind === 'root') {
        world.particles.emit('explode', hz.x, hz.y - 6, { count: 16, color: this.K.deathColor });
        world.audio.playSfx('gate', { vol: 0.4, pitch: 0.8, throttle: 110 });
        if (p && !p.dead && Math.abs(p.x - hz.x) < 40 && p.y > hz.y - 32) {
          world.hurtPlayer(1, sign(p.x - hz.x) || 1);
        }
      } else if (hz.kind === 'vent') {
        world.particles.emit('ember', hz.x, hz.y - 30, { count: 20, color: this.K.deathColor, speedScale: 1.3 });
        world.audio.playSfx('explode', { vol: 0.42, pitch: 1.0, throttle: 110 });
        if (p && !p.dead && Math.abs(p.x - hz.x) < 21
            && p.y + (p.h ? p.h / 2 : 14) > hz.y - 150 && p.y < hz.y + 12) {
          world.hurtPlayer(1, sign(p.x - hz.x) || 1);
        }
      } else if (hz.kind === 'pool') {
        world.particles.emit('shadow', hz.x, hz.y - 6, { count: 14, color: this.K.deathColor });
        if (p && !p.dead && Math.abs(p.x - hz.x) < hz.r && Math.abs(p.y - hz.y) < 40) {
          this._mechHeal(world);
        }
      } else if (hz.kind === 'well') {
        world.particles.emit('explode', hz.x, hz.y, { count: 18, color: this.K.deathColor });
        world.audio.playSfx('explode', { vol: 0.42, pitch: 0.85, throttle: 110 });
        if (p && !p.dead && Math.hypot(p.x - hz.x, p.y - hz.y) < hz.r) {
          world.hurtPlayer(1, sign(p.x - hz.x) || 1);
        }
      } else if (hz.kind === 'bloom') {
        world.particles.emit('petal', hz.x, hz.y - 10, { count: 18, color: this.K.deathColor });
        world.audio.playSfx('heal', { vol: 0.4, pitch: 1.1, throttle: 140 });
        this._mechHeal(world);
        if (world.shots) {
          for (const a of [-0.7, -Math.PI / 2, -Math.PI + 0.7]) {
            this._shot(world, {
              kind: 'shard', x: hz.x, y: hz.y - 12,
              vx: Math.cos(a) * 150, vy: Math.sin(a) * 150, r: 5, damage: 1,
              color: this.K.deathColor, life: 2.2, scale: 0.95, gravity: 260,
            });
          }
        }
      }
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
        // Stranded at the far wall after a charge: get back into the
        // fight (and into bolt range) sooner.
        if (this.stateTime > (dist > 190 ? 0.35 : 0.65)) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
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
        const far = p && Math.abs(p.x - this.x) > 190;
        if (this.stateTime > (far ? 0.35 : 0.7)) { this.state = 'walk'; this.stateTime = 0; this.atkTimer = 0; }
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
        const tx = p ? clamp(p.x - this.facing * 104, this.arena.left, this.arena.right) : this.hoverX;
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
        const tx = p ? clamp(p.x - this.facing * 112, this.arena.left, this.arena.right) : this.hoverX;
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
        const tx = p ? clamp(p.x - this.facing * 148, this.arena.left, this.arena.right) : this.hoverX;
        this.hoverX = tx;
        this._facePlayer(p);
        this._hover(dt, world, this.hoverX, this.hoverY - 18, 82);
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
        this._hover(dt, world, this.hoverX, this.hoverY - 18, 36);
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
          this.y = this.hoverY - 18;
          this._facePlayer(p);
          world.particles.emit('nova', this.x, this.y, { count: 12, color: this.K.deathColor });
        }
        if (this.stateTime > 0.5) { this._blinked = false; this.state = 'recover'; this.stateTime = 0; }
        break;
      }
      case 'recover':
      default: {
        this._hover(dt, world, this.x, this.hoverY - 18, 52);
        if (this.stateTime > 0.5) { this.state = 'idle'; this.stateTime = 0; }
        break;
      }
    }
  }

  /* ------------------------------------------- vulnerability descent ==
   * Flying bosses periodically swoop into basic-bolt range (contract
   * in BOSS_REACHABILITY): Arabic telegraph while hovering, a fast
   * descent to ~96px from the player with the underside ~14px above
   * the arena floor, an exposed hold, then a rise back to hover.
   * Returns true while the cycle owns the body. It interrupts pattern
   * attacks (never an active region mechanic, intro or roar, which
   * are handled before this runs), so the window is guaranteed in
   * every phase regardless of attack cadence.
   */
  _arenaGroundY() {
    if (this.arena && this.arena.groundY != null) return this.arena.groundY;
    // Spawn convention (PlayScene): flyers spawn 92px above the floor.
    return this.grounded ? this.spawnY + this.h / 2 : this.hoverY + 92;
  }

  _vulnTargetX(p) {
    const R = BOSS_REACHABILITY;
    if (!p) return this.x;
    const cand = [p.x + this.vulnSide * R.windowGapX, p.x - this.vulnSide * R.windowGapX]
      .map((x) => clamp(x, this.arena.left, this.arena.right));
    // Prefer the locked side; fall back if the arena wall squeezes it
    // into contact range.
    return Math.abs(cand[0] - p.x) >= 56 ? cand[0] : cand[1];
  }

  _thinkVulnerability(dt, world, p) {
    const R = BOSS_REACHABILITY;
    if (this.vulnPhase === 'none') {
      if (!p || p.dead) return false;
      this.vulnTimer -= dt;
      if (this.vulnTimer > 0) return false;
      // Begin the tell: cancel whatever attack was winding up.
      this.vulnPhase = 'telegraph';
      this.vulnT = R.telegraphSec;
      this.vulnSide = sign(this.x - p.x) || this.facing || -1;
      this.state = 'vuln-telegraph';
      this.stateTime = 0;
      this._blinked = false;
      this._casted = false;
      this._snipeAim = null;
      if (!this.windup || !String(this.windup.kind).startsWith('mech:')) {
        this.windup = { kind: 'vuln:descend', t: R.telegraphSec, dur: R.telegraphSec, dir: this.vulnSide, labelAr: 'نافذة ضعف' };
      }
      this.vulnTelegraphAr = R.telegraphAr;
      this._mechFloat(world, R.telegraphAr);
      world.audio.playSfx('warn', { vol: 0.45, pitch: 1.05, throttle: 220 });
      world.particles.emit('nova', this.x, this.y, { count: 12, color: this.K.accentColor || this.K.deathColor, speedScale: 0.6 });
    }

    this.vulnT -= dt;
    if (this.windup && this.windup.kind === 'vuln:descend') {
      this.windup.t = Math.max(0, this.vulnT);
    }
    const groundY = this._arenaGroundY();
    const windowY = groundY - bossWindowCenterAboveGround(this.K);
    this._facePlayer(p);

    if (this.vulnPhase === 'telegraph') {
      this._hover(dt, world, this.x, this.y, 30); // hold height, readable tell
      if (Math.random() < dt * 14) {
        world.particles.emit('spark', this.x, this.y + this.h * 0.4, { count: 1, color: this.K.accentColor || this.K.deathColor, speedScale: 0.4 });
      }
      if (this.vulnT <= 0) {
        this.vulnPhase = 'descend';
        this.vulnT = R.descendSec;
        this.state = 'descend';
        this.stateTime = 0;
        this.vulnTelegraphAr = null;
        if (this.windup && this.windup.kind === 'vuln:descend') this.windup = null;
        world.audio.playSfx('dash', { vol: 0.5, pitch: 0.75, throttle: 200 });
      }
      return true;
    }

    if (this.vulnPhase === 'descend' || this.vulnPhase === 'hold') {
      const tx = this._vulnTargetX(p);
      const speed = this.vulnPhase === 'descend' ? 260 : 175; // hold outruns a fleeing player (132)
      // Direct approach (no hover bob): the underside must stay inside
      // the standing bolt's band for the whole hold.
      this.vx = approach(this.vx, clamp((tx - this.x) * 3.2, -speed, speed), 900 * dt);
      this.vy = approach(this.vy, clamp((windowY - this.y) * 3.6, -speed, speed), 900 * dt);
      this.x = clamp(this.x + this.vx * dt, this.arena.left, this.arena.right);
      this.y += this.vy * dt;
      const wasExposed = this.exposed;
      this.exposed = (groundY - (this.y + this.h / 2)) <= BOSS_REACHABILITY.standingBoltAboveGround + BOSS_REACHABILITY.boltRadius;
      if (this.exposed && !wasExposed) {
        this._mechFloat(world, R.exposedAr);
        world.particles.emit('nova', this.x, this.y, { count: 16, color: this.K.accentColor || this.K.deathColor, speedScale: 0.8 });
        world.audio.playSfx('ui_move', { vol: 0.45, pitch: 1.5, throttle: 200 });
      }
      if (this.vulnT <= 0) {
        if (this.vulnPhase === 'descend') {
          this.vulnPhase = 'hold';
          this.vulnT = R.holdSec;
          this.state = 'exposed';
          this.stateTime = 0;
          // Snap the last few px so the hold is unambiguously in range
          // even if the descent started from a blink landing far away.
          this.y = windowY;
          this.exposed = true;
        } else {
          this.vulnPhase = 'rise';
          this.vulnT = R.riseSec;
          this.state = 'rise';
          this.stateTime = 0;
          this.exposed = false;
        }
      }
      return true;
    }

    // rise: climb back to hover, then hand the body back to the pattern.
    this._hover(dt, world, this.x, this.hoverY, 150);
    if (this.vulnT <= 0) {
      this.vulnPhase = 'none';
      this.vulnTimer = R.gapBetweenWindowsSec[this.phase] || R.gapBetweenWindowsSec[1];
      this.state = 'idle';
      this.stateTime = 0;
      this.atkTimer = 0;
      return false;
    }
    return true;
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

/**
 * Draw the region mechanic's telegraphs/zones in world coordinates:
 * Arabic mechanic label + closing ring while telegraphing, hazard
 * circles (roots/vents/pools/wells/blooms), the frost ring, shadow
 * decoys, the ricochet aim path, and a shield ring while a mechanic
 * shield is up. PlayScene may call this after drawing the boss body;
 * particles/float-text telegraphs work even without it.
 */
export function drawBossMechanic(ctx, b, t) {
  if (!b) return;
  const color = b.K.deathColor;
  const accent = b.K.accentColor || color;
  ctx.save();
  // Ground shadow for flyers: sells height and marks where the boss
  // will land its descent, so the player can pre-position.
  if (!b.grounded && b.arena && b.arena.groundY != null) {
    const hgt = clamp((b.arena.groundY - b.y) / 130, 0, 1);
    ctx.globalAlpha = 0.34 - hgt * 0.2;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(b.x, b.arena.groundY - 3, b.w * (0.72 - hgt * 0.3), 6 - hgt * 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // Vulnerability descent: closing ring + Arabic tell, then a bright
  // exposed ring with «اضرب الآن!» for the whole hold.
  if (b.vulnPhase === 'telegraph' || b.exposed) {
    const tell = b.vulnPhase === 'telegraph';
    const pulse = 0.5 + 0.5 * Math.sin(t * (tell ? 7 : 10));
    ctx.globalAlpha = tell ? 0.55 + 0.4 * pulse : 0.75 + 0.25 * pulse;
    ctx.strokeStyle = accent;
    ctx.lineWidth = tell ? 2 : 2.6;
    ctx.setLineDash(tell ? [6, 5] : []);
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, b.w * (tell ? 0.95 - pulse * 0.18 : 0.82), b.h * (tell ? 0.8 - pulse * 0.14 : 0.72), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.97;
    ctx.fillStyle = tell ? '#ffe9a8' : '#ffffff';
    ctx.font = 'bold 13px "Segoe UI", Tahoma, sans-serif';
    ctx.textAlign = 'center';
    try { ctx.direction = 'rtl'; } catch { /* stub ctx */ }
    ctx.fillText(tell ? BOSS_REACHABILITY.telegraphAr : BOSS_REACHABILITY.exposedAr,
      b.x, b.y - b.h * 0.72 - 12);
    ctx.globalAlpha = 1;
  }
  if (!b.mechanicId) { ctx.restore(); return; }
  if (b._mech && b._mech.phase === 'telegraph') {
    const k = clamp(1 - b._mech.t / Math.max(0.01, b._mech.dur), 0, 1);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.45 + 0.45 * k;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y + b.h * 0.46, b.w * (1.15 - 0.4 * k), 9 * (1.15 - 0.4 * k), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#ffe9a8';
    ctx.font = 'bold 13px "Segoe UI", Tahoma, sans-serif';
    ctx.textAlign = 'center';
    try { ctx.direction = 'rtl'; } catch { /* stub ctx */ }
    ctx.fillText(b.mechanicAr.nameAr, b.x, b.y - b.h * 0.72 - 10);
  }
  if (b.mechanicShield) {
    ctx.globalAlpha = 0.55 + 0.25 * Math.sin(t * 4);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(b.x, b.y, b.w * 0.78, b.h * 0.72, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (Array.isArray(b.mechanicAim)) {
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = '#ff5a6e';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    for (const seg of b.mechanicAim) {
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (Array.isArray(b.mechanicDecoys)) {
    for (const d of b.mechanicDecoys) {
      ctx.globalAlpha = 0.4 + 0.15 * Math.sin(t * 6);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(d.x, d.y, b.w * 0.42, b.h * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (Array.isArray(b.mechanicHazards)) {
    for (const hz of b.mechanicHazards) {
      const k = clamp(1 - hz.t / Math.max(0.01, hz.dur || 1), 0, 1);
      ctx.globalAlpha = 0.5 + 0.45 * k;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      if (hz.kind === 'frost_ring') {
        ctx.ellipse(hz.x, hz.y - 4, hz.r, Math.max(6, hz.r * 0.16), 0, 0, Math.PI * 2);
      } else if (hz.kind === 'vent') {
        ctx.moveTo(hz.x - hz.r, hz.y);
        ctx.lineTo(hz.x - hz.r * 0.5, hz.y - 120 * k);
        ctx.lineTo(hz.x + hz.r * 0.5, hz.y - 120 * k);
        ctx.lineTo(hz.x + hz.r, hz.y);
      } else {
        ctx.ellipse(hz.x, hz.y - 4, hz.r * 0.85, hz.r * 0.32, 0, 0, Math.PI * 2);
      }
      ctx.stroke();
      if (hz.kind !== 'frost_ring' && hz.kind !== 'vent') {
        ctx.beginPath();
        ctx.ellipse(hz.x, hz.y - 4, hz.r * 0.85 * k, hz.r * 0.32 * k, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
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

/** Distance from point (px,py) to segment {x1,y1,x2,y2}. */
function distToSegment(px, py, seg) {
  const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
  const len2 = dx * dx + dy * dy || 1;
  const k = clamp(((px - seg.x1) * dx + (py - seg.y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (seg.x1 + dx * k), py - (seg.y1 + dy * k));
}

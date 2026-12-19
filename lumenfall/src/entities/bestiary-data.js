/**
 * LUMENFALL :: entities/bestiary-data.js
 * Deterministic generator for 432 distinct monster species + Bestiary data.
 *
 * Design
 * ------
 * The roster is a full cross-product grid: 12 regions × 9 classes × 4 slots
 * = 432 species. A species is a unique tuple of
 *   (region/element, class, movement template, attack pattern,
 *    defence trait, body shape)
 * plus seeded per-species parameters (size, speed, cooldowns, projectile
 * counts, aggression, palette jitter), an Arabic name assembled from parts,
 * a weakness and a short Arabic description. Stats are derived from the
 * tuple and the species level, never hand-typed per species.
 *
 * Uniqueness is constructive, not luck-based: inside one (region, class)
 * cell the 4 slots walk the class behaviour pool and attack pool with a
 * stride coprime to the pool size, so no two slots in a cell share a
 * behaviour or an attack; across cells the region or class differs. Names
 * are de-duplicated by a deterministic registry built lazily from index 0.
 *
 * Laziness / performance
 * ----------------------
 * Nothing is generated at import time. `getSpecies(idOrIndex)` builds one
 * species on demand and caches it (frozen). `listSpecies(filter)` only
 * materialises species matching the filter's region/class when given.
 * Importing this module costs a few static tables only.
 *
 * This module is pure data: it never touches the DOM, canvas or save file.
 * Bestiary progress helpers take and return plain progress objects so the
 * coordinator can store them wherever the profile schema wants them
 * (e.g. `profile.progress.bestiary`).
 */

import { RNG, clamp } from '../core/util.js';

export const BESTIARY_SEED = 0x1f3a5c7;

/** Slots per (region, class) cell. 12 regions × 9 classes × 4 = 432. */
export const SLOTS_PER_CELL = 4;

/* ================================================================== regions
 * 12 regions, each with an element, a palette used by the procedural
 * renderer, a level band, name epithets and ambient particle / alert sfx
 * names that already exist in core/particles.js and core/audio.js.
 */
export const REGIONS = [
  { id: 'forest',  nameAr: 'الغابة المنسية',      element: 'nature', elementAr: 'الطبيعة',  levelBand: [1, 6],
    palette: { body: '#274434', dark: '#12241b', accent: '#5cab7d', glow: '#79e3ae', eye: '#ffe9a8' },
    epithets: ['الغابة المنسية', 'الجذور الصامتة', 'الضباب الأخضر', 'الأشجار العتيقة', 'الطحلب العميق', 'الأغصان الميتة'],
    particle: 'petal', alertSound: 'wings' },
  { id: 'ash',     nameAr: 'وادي الرماد',         element: 'fire',   elementAr: 'النار',    levelBand: [3, 9],
    palette: { body: '#3a2a26', dark: '#241a16', accent: '#ff7a29', glow: '#ffb347', eye: '#ffe9a8' },
    epithets: ['الرماد', 'الوادي المحترق', 'الجمر الخامد', 'الدخان الأسود', 'الحمم الباردة', 'اللهب الخافت'],
    particle: 'ember', alertSound: 'ui_move' },
  { id: 'mines',   nameAr: 'المناجم الجوفاء',     element: 'earth',  elementAr: 'المعدن',   levelBand: [6, 12],
    palette: { body: '#33302c', dark: '#1c1a17', accent: '#b0894a', glow: '#ffd79a', eye: '#9ff3ff' },
    epithets: ['المناجم الجوفاء', 'الأعماق المعدنية', 'الصدأ', 'الأنفاق الضيقة', 'الخام الأسود', 'الأقبية'],
    particle: 'dust', alertSound: 'gate' },
  { id: 'crimson', nameAr: 'الأرض القرمزية',      element: 'blood',  elementAr: 'الدم',     levelBand: [9, 15],
    palette: { body: '#4d1d2a', dark: '#2b0f18', accent: '#e03a52', glow: '#ff5a6e', eye: '#ffd1d1' },
    epithets: ['الأرض القرمزية', 'الدم الجاف', 'الشفق الأحمر', 'الجروح القديمة', 'العقيق', 'الرمال الحمراء'],
    particle: 'ash', alertSound: 'boss_roar' },
  { id: 'sunken',  nameAr: 'المملكة الغارقة',     element: 'water',  elementAr: 'الماء',    levelBand: [12, 18], watery: true,
    palette: { body: '#1b3f52', dark: '#0e2836', accent: '#4fbce8', glow: '#9ff3ff', eye: '#ffe9a8' },
    epithets: ['المملكة الغارقة', 'الأعماق الزرقاء', 'المرجان الميت', 'المدّ الأسود', 'اللؤلؤ المكسور', 'التيارات الباردة'],
    particle: 'bubble', alertSound: 'splash' },
  { id: 'frozen',  nameAr: 'الكاتدرائية المتجمدة', element: 'ice',   elementAr: 'الجليد',   levelBand: [15, 21],
    palette: { body: '#26384a', dark: '#141f2b', accent: '#7fc4e8', glow: '#cff2ff', eye: '#ffffff' },
    epithets: ['الكاتدرائية المتجمدة', 'الصقيع', 'الزجاج الأزرق', 'الأجراس الباردة', 'الثلج الأبدي', 'العاصفة الصامتة'],
    particle: 'ash', alertSound: 'gate' },
  { id: 'library', nameAr: 'المكتبة الملعونة',    element: 'arcane', elementAr: 'الحبر والسحر', levelBand: [18, 24],
    palette: { body: '#3a2e52', dark: '#201a33', accent: '#a37fe8', glow: '#c9a6ff', eye: '#ffd79a' },
    epithets: ['المكتبة الملعونة', 'الحبر الأسود', 'الصفحات المحترقة', 'الهوامش', 'المخطوطات', 'الصمت المكتوب'],
    particle: 'note', alertSound: 'ui_move' },
  { id: 'shadow',  nameAr: 'عالم الظل',           element: 'shadow', elementAr: 'الظل',     levelBand: [21, 27],
    palette: { body: '#2a1e45', dark: '#140d26', accent: '#7a52b8', glow: '#b07aff', eye: '#ff5a8a' },
    epithets: ['عالم الظل', 'العتمة', 'المرايا السوداء', 'الليل الطويل', 'الفراغ البارد', 'الظلال المزدوجة'],
    particle: 'shadow', alertSound: 'boss_roar' },
  { id: 'castle',  nameAr: 'القلعة القديمة',      element: 'steel',  elementAr: 'الفولاذ',  levelBand: [24, 30],
    palette: { body: '#383d4d', dark: '#1e222c', accent: '#a3aecf', glow: '#c3cbe4', eye: '#ffd79a' },
    epithets: ['القلعة القديمة', 'الأسوار المنهارة', 'العرش الخالي', 'السيوف الصدئة', 'الأبراج الصامتة', 'الخندق الجاف'],
    particle: 'dust', alertSound: 'gate' },
  { id: 'abyss',   nameAr: 'الأعماق السحيقة',     element: 'void',   elementAr: 'الفراغ',   levelBand: [27, 33], watery: true,
    palette: { body: '#201838', dark: '#0d0a1c', accent: '#54448f', glow: '#9ff3ff', eye: '#c9a6ff' },
    epithets: ['الأعماق السحيقة', 'الهاوية', 'النجوم الغارقة', 'الصمت السحيق', 'التيه', 'الظلام الأول'],
    particle: 'shadow', alertSound: 'boss_roar' },
  { id: 'gardens', nameAr: 'الحدائق الضائعة',     element: 'bloom',  elementAr: 'الزهر',    levelBand: [30, 36],
    palette: { body: '#2c2a1e', dark: '#191712', accent: '#c95a8f', glow: '#ffd1f0', eye: '#b6ffcf' },
    epithets: ['الحدائق الضائعة', 'البتلات السوداء', 'العطور الميتة', 'الأسيجة الشائكة', 'الينابيع الجافة', 'الورد المسموم'],
    particle: 'petal', alertSound: 'wings' },
  { id: 'empire',  nameAr: 'الإمبراطورية المكسورة', element: 'ruin', elementAr: 'الأطلال',  levelBand: [33, 42],
    palette: { body: '#33291c', dark: '#1e1810', accent: '#c78a3c', glow: '#ffd79a', eye: '#ff8b3d' },
    epithets: ['الإمبراطورية المكسورة', 'التيجان المحطمة', 'الذهب المطفأ', 'الأعمدة الساقطة', 'العروش الخالية', 'الرايات الممزقة'],
    particle: 'ash', alertSound: 'boss_roar' },
];
export const REGION_BY_ID = Object.fromEntries(REGIONS.map((r) => [r.id, r]));

/** Element weakness cycle: element -> element it fears. */
export const ELEMENT_WEAKNESS = {
  nature: 'fire', fire: 'water', earth: 'nature', blood: 'ice',
  water: 'arcane', ice: 'fire', arcane: 'steel', shadow: 'bloom',
  steel: 'earth', void: 'shadow', bloom: 'blood', ruin: 'void',
};
const ELEMENT_AR = Object.fromEntries(REGIONS.map((r) => [r.element, r.elementAr]));

/* =============================================================== behaviours
 * Movement templates. `aerial` templates hover/fly; `speedMul`/`hpMul`/
 * `detectMul` fold into the derived stats. The live steering for each id
 * lives in entities/enemies.js (_thinkSpecies).
 */
export const BEHAVIORS = [
  { id: 'patrol',  nameAr: 'دورية أرضية',   aerial: false, speedMul: 0.9,  hpMul: 1.0,  detectMul: 1.0,
    qualifiers: ['المتربّص', 'الجوّال', 'حارس الدرب'], descAr: 'يجوب منطقته ذهابًا وإيابًا ويندفع نحو من يقترب.' },
  { id: 'chase',   nameAr: 'مطاردة',        aerial: false, speedMul: 1.35, hpMul: 0.9,  detectMul: 1.25,
    qualifiers: ['المطارد', 'لا يكلّ', 'سريع العدو'], descAr: 'يطارد فريسته بلا هوادة ويقفز فوق الحواف خلفها.' },
  { id: 'hop',     nameAr: 'قفز متقطع',     aerial: false, speedMul: 1.0,  hpMul: 0.95, detectMul: 1.0,
    qualifiers: ['الوثّاب', 'المتنطّط', 'خفيف الخطو'], descAr: 'يتحرك بقفزات قصيرة غير منتظمة تصعّب إصابته.' },
  { id: 'charge',  nameAr: 'اندفاع',        aerial: false, speedMul: 1.05, hpMul: 1.15, detectMul: 1.1,
    qualifiers: ['المندفع', 'كاسر الصفوف', 'عنيف الاندفاع'], descAr: 'يتراجع لحظة ثم يندفع كالسهم في خط مستقيم.' },
  { id: 'burrow',  nameAr: 'حفر وكمين',     aerial: false, speedMul: 0.95, hpMul: 1.05, detectMul: 0.9,
    qualifiers: ['الكامن', 'ابن التراب', 'المختبئ'], descAr: 'يختفي تحت الأرض ويباغت من يقترب من مخبئه.' },
  { id: 'blink',   nameAr: 'انتقال آني',    aerial: false, speedMul: 0.85, hpMul: 0.9,  detectMul: 1.2,
    qualifiers: ['المتنقّل', 'الوميض', 'الذي لا يُمسك'], descAr: 'يختفي ويظهر فجأة قرب فريسته دون أن يعبر المسافة بينهما.' },
  { id: 'climb',   nameAr: 'تسلّق',         aerial: false, speedMul: 0.8,  hpMul: 1.0,  detectMul: 1.05,
    qualifiers: ['المتسلّق', 'ساكن الجدران', 'المعلّق'], descAr: 'يتسلّق الجدران وينقضّ على من يمرّ أسفله.' },
  { id: 'turret',  nameAr: 'ثبات مدفعي',    aerial: false, speedMul: 0.0,  hpMul: 1.2, detectMul: 1.3,
    qualifiers: ['الثابت', 'المدفع الحي', 'لا يتزحزح'], descAr: 'لا يتحرك من مكانه، لكنه يغطي المنطقة كلها بنيرانه.' },
  { id: 'kite',    nameAr: 'قنّاص هارب',    aerial: false, speedMul: 1.15, hpMul: 0.85, detectMul: 1.45,
    qualifiers: ['القنّاص', 'الهارب', 'بعيد المنال'], descAr: 'يحافظ على مسافته دائمًا ويهرب كلما اقتربت منه.' },
  { id: 'bulwark', nameAr: 'درع متحرك',     aerial: false, speedMul: 0.55, hpMul: 1.25,  detectMul: 1.0,
    qualifiers: ['حامل الدرع', 'الجدار الحي', 'المحصّن'], descAr: 'يتقدم ببطء خلف درع لا تخترقه الطلقات من الأمام.' },
  { id: 'stalk',   nameAr: 'تسلّل',         aerial: false, speedMul: 1.1,  hpMul: 0.9,  detectMul: 1.15,
    qualifiers: ['المتسلّل', 'الصامت', 'ظلّ الخطوات'], descAr: 'يقترب بصمت شبه مختفٍ ثم ينقضّ من مسافة قصيرة.' },
  { id: 'sine',    nameAr: 'طيران متموّج',  aerial: true,  speedMul: 1.05, hpMul: 0.85, detectMul: 1.15,
    qualifiers: ['المتموّج', 'راقص الهواء', 'المنساب'], descAr: 'يحلّق في موجات صاعدة هابطة فوق رؤوس فرائسه.' },
  { id: 'dive',    nameAr: 'انقضاض',        aerial: true,  speedMul: 1.2,  hpMul: 0.9,  detectMul: 1.2,
    qualifiers: ['المنقضّ', 'صقر الظلام', 'سريع الهبوط'], descAr: 'يحوم عاليًا ثم ينقضّ بسرعة خاطفة ويعود للارتفاع.' },
  { id: 'orbit',   nameAr: 'دوران حول الفريسة', aerial: true, speedMul: 1.1, hpMul: 0.95, detectMul: 1.25,
    qualifiers: ['الدوّار', 'حارس المدار', 'المحاصِر'], descAr: 'يدور حول فريسته في حلقة ضيقة باحثًا عن ثغرة.' },
  { id: 'swim',    nameAr: 'سباحة',         aerial: true,  water: true, speedMul: 1.25, hpMul: 0.95, detectMul: 1.1,
    qualifiers: ['السبّاح', 'ابن التيار', 'ساكن الأعماق'], descAr: 'لا يغادر الماء أبدًا، ويجعل العبور سباقًا مع أنفاسك.' },
];
export const BEHAVIOR_BY_ID = Object.fromEntries(BEHAVIORS.map((b) => [b.id, b]));

/* ================================================================== attacks */
export const ATTACKS = [
  { id: 'melee',      nameAr: 'هجوم قريب',   range: 40,  cooldown: 1.15, projSpeed: 0,   projKind: null,
    descAr: 'يضرب بمخالبه من مسافة قريبة بعد تمهيد قصير.' },
  { id: 'projectile', nameAr: 'مقذوف',       range: 230, cooldown: 1.9,  projSpeed: 175, projKind: 'orb',
    descAr: 'يقذف كرة طاقة واحدة مصوّبة نحو هدفه.' },
  { id: 'spread',     nameAr: 'انتشار',      range: 215, cooldown: 2.5,  projSpeed: 160, projKind: 'orb',
    descAr: 'يطلق مروحة من المقذوفات تغطي زاوية واسعة.' },
  { id: 'homing',     nameAr: 'مقذوف موجّه', range: 250, cooldown: 2.8,  projSpeed: 130, projKind: 'orb',
    descAr: 'مقذوفاته تنحني في الهواء متعقّبةً حركتك.' },
  { id: 'aoe',        nameAr: 'موجة منطقة',  range: 120, cooldown: 2.6,  projSpeed: 150, projKind: 'wave',
    descAr: 'يضرب الأرض فتنطلق موجة صدمة على الجانبين.' },
  { id: 'beam',       nameAr: 'شعاع',        range: 270, cooldown: 3.1,  projSpeed: 0,   projKind: null,
    descAr: 'يُمهّد لحظة ثم يطلق شعاعًا مستقيمًا لا يرحم من يقف في خطه.' },
  { id: 'summon',     nameAr: 'استدعاء',     range: 260, cooldown: 5.5,  projSpeed: 0,   projKind: null,
    descAr: 'يستدعي أتباعًا من منطقته ليقاتلوا عنه.' },
  { id: 'trap',       nameAr: 'فخ متفجر',    range: 200, cooldown: 2.7,  projSpeed: 150, projKind: 'shard',
    descAr: 'يرمي فخًا مقوّس المسار ينفجر عند سقوطه.' },
  { id: 'explode',    nameAr: 'انفجار انتحاري', range: 46, cooldown: 0.8, projSpeed: 0, projKind: null,
    descAr: 'إذا اقتربت منه اشتعل وانفجر في وجهك.' },
  { id: 'spikes',     nameAr: 'وابل شظايا',  range: 190, cooldown: 2.9,  projSpeed: 165, projKind: 'shard',
    descAr: 'ينفجر حوله وابل من الشظايا في كل الاتجاهات.' },
];
export const ATTACK_BY_ID = Object.fromEntries(ATTACKS.map((a) => [a.id, a]));

/* ================================================================= defences */
export const DEFENSES = [
  { id: 'armor',    nameAr: 'درع صلب',      hpMul: 1.1,  descAr: 'درعه يصدّ الطلقات؛ لا يخترقه إلا اندفاع الفراغ أو انفجار النور.' },
  { id: 'regen',    nameAr: 'تجدد',         hpMul: 1.0,  descAr: 'جراحه تلتئم مع الوقت إن تركته وشأنه.' },
  { id: 'split',    nameAr: 'انقسام',       hpMul: 1.05, descAr: 'عند موته ينقسم إلى نسختين أصغر وأسرع.' },
  { id: 'phase',    nameAr: 'طور شبحي',     hpMul: 0.95, descAr: 'يتحول دوريًا إلى شبح لا تمسّه الضربات ولا يمسّك.' },
  { id: 'shield',   nameAr: 'درع عنصري',    hpMul: 1.0,  descAr: 'حاجز عنصري يمتص أولى الضربات قبل أن يصل الضرر إلى جسده.' },
  { id: 'enrage',   nameAr: 'غضب',          hpMul: 1.05, descAr: 'كلما نقصت صحته ازداد سرعة وشراسة.' },
  { id: 'anchored', nameAr: 'ثبات راسخ',    hpMul: 1.1,  descAr: 'لا يتزحزح من مكانه مهما قويت الضربة، وضررها عليه أقل.' },
  { id: 'ward',     nameAr: 'حاجز دوري',    hpMul: 1.0,  descAr: 'يرفع حاجزًا منيعًا لثوانٍ ثم يخفضه؛ اضربه في لحظة خفضه.' },
  { id: 'undying',  nameAr: 'بعث واحد',     hpMul: 1.0,  descAr: 'ينهض مرة واحدة بعد سقوطه بجزء من صحته.' },
  { id: 'mirror',   nameAr: 'مرآة عاكسة',   hpMul: 0.95, descAr: 'يعكس أول ضربة يتلقاها كل بضع ثوانٍ نحو مهاجمه.' },
];
export const DEFENSE_BY_ID = Object.fromEntries(DEFENSES.map((d) => [d.id, d]));

/* ==================================================================== bodies */
export const BODIES = [
  { id: 'quadruped',  nameAr: 'وحش رباعي',  w: 30, h: 22, nouns: ['ذئب', 'ضبع', 'ثعلب', 'نمر', 'سبع', 'وحش'] },
  { id: 'serpent',    nameAr: 'أفعوان',     w: 34, h: 16, nouns: ['أفعى', 'ثعبان', 'حيّة', 'تنّين', 'أفعوان', 'صلّ'] },
  { id: 'winged',     nameAr: 'طائر',       w: 26, h: 18, nouns: ['غراب', 'خفّاش', 'صقر', 'بومة', 'عثّة', 'طائر'] },
  { id: 'humanoid',   nameAr: 'شبه بشري',   w: 22, h: 32, nouns: ['حارس', 'فارس', 'كاهن', 'جلّاد', 'صيّاد', 'ناسك'] },
  { id: 'blob',       nameAr: 'كتلة لزجة',  w: 22, h: 20, nouns: ['كتلة', 'هلام', 'فقّاعة', 'وحل', 'لزج', 'مخاط'] },
  { id: 'arachnid',   nameAr: 'عنكبي',      w: 30, h: 20, nouns: ['عنكبوت', 'عقرب', 'أرملة', 'سرعوف', 'خنفساء', 'دودة'] },
  { id: 'floater',    nameAr: 'روح عائمة',  w: 22, h: 26, nouns: ['عين', 'روح', 'شبح', 'وميض', 'قلب', 'طيف'] },
  { id: 'construct',  nameAr: 'بناء حي',    w: 28, h: 34, nouns: ['تمثال', 'غولم', 'برج', 'قفل', 'جرس', 'حجرٌ حي'] },
  { id: 'plant',      nameAr: 'نبات مفترس', w: 24, h: 30, nouns: ['جذر', 'زهرة', 'كرمة', 'فطر', 'بذرة', 'شجيرة'] },
  { id: 'crustacean', nameAr: 'قشري مدرّع', w: 32, h: 20, nouns: ['سرطان', 'سلطعون', 'محار', 'قوقعة', 'درع', 'جراد'] },
];
export const BODY_BY_ID = Object.fromEntries(BODIES.map((b) => [b.id, b]));

/* =================================================================== classes
 * Class = role + power tier. Pools constrain which behaviours / attacks /
 * defences / bodies a class may combine, so a "flyer" always flies and a
 * "heavy" always reads heavy. Base stats are for level 1 before the
 * behaviour/defence multipliers and level scaling.
 */
export const CLASSES = [
  { id: 'normal',    nameAr: 'عادي',      tier: 0, hp: 2.6, dmg: 1, speed: 54, size: 1.0,  reward: 2,
    detectMul: 1.0, cooldownMul: 1.0,
    behaviors: ['patrol', 'chase', 'hop', 'burrow', 'charge', 'stalk'],
    attacks: ['melee', 'projectile', 'explode', 'spikes', 'trap'],
    defenses: ['shield', 'regen', 'enrage', 'split', 'anchored', 'phase'],
    bodies: ['quadruped', 'blob', 'arachnid', 'serpent', 'plant'] },
  { id: 'elite',     nameAr: 'نخبة',      tier: 2, hp: 6.0, dmg: 1, speed: 64, size: 1.15, reward: 7,
    detectMul: 1.15, cooldownMul: 0.9,
    behaviors: ['charge', 'blink', 'bulwark', 'chase', 'dive', 'orbit'],
    attacks: ['melee', 'spread', 'beam', 'aoe', 'homing'],
    defenses: ['armor', 'regen', 'split', 'phase', 'shield', 'enrage', 'anchored', 'ward', 'undying', 'mirror'],
    bodies: ['humanoid', 'quadruped', 'construct', 'arachnid'] },
  { id: 'flyer',     nameAr: 'طائر',      tier: 1, hp: 1.9, dmg: 1, speed: 72, size: 0.95, reward: 3,
    detectMul: 1.1, cooldownMul: 1.0,
    behaviors: ['sine', 'dive', 'orbit', 'kite', 'blink'],
    attacks: ['projectile', 'melee', 'spread', 'explode', 'spikes'],
    defenses: ['phase', 'enrage', 'split', 'shield', 'regen', 'mirror'],
    bodies: ['winged', 'floater', 'serpent', 'blob'] },
  { id: 'ranged',    nameAr: 'بعيد المدى', tier: 1, hp: 2.6, dmg: 1, speed: 52, size: 1.0, reward: 4,
    detectMul: 1.3, cooldownMul: 1.05,
    behaviors: ['kite', 'turret', 'patrol', 'blink', 'climb'],
    attacks: ['projectile', 'spread', 'beam', 'trap', 'homing'],
    defenses: ['shield', 'phase', 'mirror', 'regen', 'ward', 'anchored'],
    bodies: ['humanoid', 'construct', 'plant', 'floater'] },
  { id: 'heavy',     nameAr: 'ثقيل',      tier: 2, hp: 8.0, dmg: 2, speed: 38, size: 1.35, reward: 8,
    detectMul: 1.0, cooldownMul: 1.15,
    behaviors: ['bulwark', 'charge', 'patrol', 'turret', 'burrow'],
    attacks: ['melee', 'aoe', 'spikes', 'trap', 'projectile'],
    defenses: ['armor', 'anchored', 'regen', 'shield', 'enrage', 'undying', 'ward'],
    bodies: ['construct', 'quadruped', 'crustacean', 'humanoid'] },
  { id: 'stealth',   nameAr: 'خفي',       tier: 1, hp: 3.4, dmg: 1, speed: 80, size: 0.95, reward: 5,
    detectMul: 1.2, cooldownMul: 0.95,
    behaviors: ['stalk', 'blink', 'burrow', 'climb', 'dive', 'hop', 'chase'],
    attacks: ['melee', 'trap', 'projectile', 'explode', 'homing'],
    defenses: ['phase', 'mirror', 'split', 'enrage', 'shield', 'regen'],
    bodies: ['serpent', 'arachnid', 'humanoid', 'quadruped'] },
  { id: 'mage',      nameAr: 'سحري',      tier: 2, hp: 4.2, dmg: 1, speed: 50, size: 1.05, reward: 7,
    detectMul: 1.25, cooldownMul: 1.0,
    behaviors: ['kite', 'blink', 'orbit', 'turret', 'sine'],
    attacks: ['homing', 'spread', 'beam', 'summon', 'aoe'],
    defenses: ['shield', 'ward', 'mirror', 'phase', 'regen', 'undying'],
    bodies: ['humanoid', 'floater', 'plant', 'construct', 'blob'] },
  { id: 'miniboss',  nameAr: 'زعيم مصغّر', tier: 3, hp: 12, dmg: 2, speed: 56, size: 1.7,  reward: 26,
    detectMul: 1.35, cooldownMul: 0.85,
    behaviors: ['charge', 'bulwark', 'blink', 'dive', 'orbit', 'burrow'],
    attacks: ['aoe', 'summon', 'beam', 'spread', 'melee'],
    defenses: ['armor', 'enrage', 'ward', 'undying', 'regen', 'shield', 'split'],
    bodies: ['construct', 'quadruped', 'humanoid', 'crustacean'] },
  { id: 'legendary', nameAr: 'أسطوري',    tier: 4, hp: 15,  dmg: 2, speed: 62, size: 2.0,  reward: 65,
    detectMul: 1.5, cooldownMul: 0.8,
    behaviors: ['blink', 'orbit', 'charge', 'dive', 'bulwark', 'kite'],
    attacks: ['beam', 'summon', 'homing', 'aoe', 'spread'],
    defenses: ['undying', 'ward', 'mirror', 'armor', 'enrage', 'phase', 'regen'],
    bodies: ['humanoid', 'serpent', 'construct', 'winged'] },
];
export const CLASS_BY_ID = Object.fromEntries(CLASSES.map((c) => [c.id, c]));

/* ======================================================== class signatures
 * One learnable signature per class, layered over the species' own
 * movement/attack/defence in entities/enemies.js (_thinkClassSignature).
 * This table is the single source of truth for the signature id and for
 * every Arabic string the bestiary / hints / telegraphs need:
 *   nameAr       signature name
 *   behaviorAr   what the class actually does in update()
 *   telegraphAr  the readable warning shown before it strikes
 *   weaknessAr   the behavioural weak point (not the elemental one)
 *   counterAr    the intended counter-play
 * Telegraph durations never shrink with difficulty/NG+; only the tuned
 * damage/speed already on the enemy apply, so the tell stays fair.
 */
const _sig = (classId, signatureId, nameAr, behaviorAr, telegraphAr, weaknessAr, counterAr) => Object.freeze({
  classId, signatureId, nameAr, behaviorAr, telegraphAr, weaknessAr, counterAr,
});
export const ENEMY_BEHAVIOR_AR = Object.freeze({
  normal: _sig('normal', 'pack_lunge', 'وثبة القطيع',
    'يتردد لحظة وهو يخدش الأرض، ثم يثب في خط مستقيم نحو مكانك، وبعدها يلهث مكشوفًا قبل أن يستعيد توازنه.',
    'يخفض رأسه ويخدش الأرض ويثبت اتجاهه: الوثبة قادمة في هذا الخط.',
    'خط الوثبة ثابت لا ينحني، وفترة اللهاث بعدها لا يستطيع فيها الهجوم.',
    'تحرّك جانبًا أو اقفز فوق خط الوثبة، ثم اضربه أثناء لهاثه.'),
  elite: _sig('elite', 'duelist_parry', 'صدّ المبارز',
    'يرفع سلاحه في وضع صدّ قصير؛ إن ضربته بطلقة من الأمام صدّها وردّ عليك باندفاعة مضادة، وإن انتظرت انكشف بعد خفضه.',
    'لمعة على سلاحه المرفوع تعني أن الصدّ جاهز والردّ المضاد ينتظر طلقتك.',
    'الصدّ أمامي فقط ولحظي؛ ظهره مكشوف، وبعد خفضه يقف مكشوفًا لحظة.',
    'لا تطلق من الأمام أثناء اللمعة: اندفع عبره أو اصبر حتى يخفض سلاحه ثم اضرب.'),
  flyer: _sig('flyer', 'barrel_roll_swoop', 'لفّة وانقضاض',
    'يفرش جناحيه ثم يتدحرج جانبيًا في الهواء مبتعدًا عن خط نيرانك، وينقضّ بعدها نحو المكان الذي كنت فيه.',
    'فرش الجناحين وتوقّف الرفرفة لحظة يسبقان اللفّة الجانبية.',
    'انقضاضه يستهدف مكانك القديم، وبعد مروره يحتاج وقتًا ليصعد مجددًا.',
    'غيّر مكانك بعد اللفّة ولا تقف حيث كنت؛ اضربه وهو يصعد ببطء.'),
  ranged: _sig('ranged', 'marked_lane_reposition', 'خط مصوّب وانسحاب',
    'يرسم خط تصويب واضح قبل كل طلقة قبل أن يطلقها، وإن اقتربت منه قفز متراجعًا ليستعيد مسافته بدل إطلاق النار.',
    'الخط المتقطع من سلاحه إليك يعني أن الطلقة ستسلك هذا المسار بالضبط.',
    'لا يستطيع تغيير اتجاه الطلقة بعد رسم الخط، وقفزة انسحابه متوقعة الاتجاه.',
    'اخرج من الخط قبل الإطلاق، واقترب لتجبره على الانسحاب بدل إطلاق النار.'),
  heavy: _sig('heavy', 'brace_stomp', 'تثبيت ودكّ الأرض',
    'يثبّت قدميه ويصبح شبه ثابت لا يهتز من الضربات، ثم يدكّ الأرض بموجتين على الجانبين ويقف بعدهما مكشوفًا.',
    'حلقة متسعة حول قدميه ورفع ذراعيه يعلنان دكّة الأرض القادمة.',
    'الموجتان تسريان على الأرض فقط، وبعد الدكّة يبقى مكشوفًا ولا يهاجم.',
    'اقفز فوق الموجة أو ابتعد عن الأرض، ثم عاقبه في فترة انكشافه.'),
  stealth: _sig('stealth', 'vanish_backstab', 'اختفاء وطعنة ظهر',
    'يذوب في الظل ويظهر خلف ظهرك، تلمع عيناه لحظة قبل أن يطعن، ثم ينكشف تمامًا بعد الطعنة.',
    'وميض عينين خلفك وصوت خافت يعنيان أن الطعنة بعد لحظة قصيرة.',
    'مكان ظهوره خلفك دائمًا، وبعد الطعنة لا يستطيع الاختفاء فورًا.',
    'استدر أو اندفع فور رؤية الوميض، واضربه وهو مكشوف بعد الطعنة.'),
  mage: _sig('mage', 'rune_mines', 'ألغام رونية',
    'يرسم دائرتين رونيّتين عند قدميك وأمام خطوتك القادمة، تنفجران بعد مهلة قصيرة، فيجبرك على تغيير مسارك.',
    'الدائرة الرونية النابضة على الأرض ستنفجر حين يكتمل نبضها.',
    'الألغام ثابتة ومحدودة العدد، ومهلة انفجارها ثابتة لا تتسارع.',
    'غادر الدائرتين قبل اكتمال النبض؛ لا تقف في المكان الذي تتجه إليه عادة.'),
  miniboss: _sig('miniboss', 'phase_break_roar', 'زئير كسر الطور',
    'عند ثلثي صحته وثلثها يزأر مطلقًا موجة صدمة ويستدعي تابعين، ثم يقاتل بإيقاع أسرع قليلًا دون أن تقصر تحذيراته.',
    'يقف ويرفع رأسه ويجمع أنفاسه: الزئير والموجة والاستدعاء قادمون معًا.',
    'أثناء جمع أنفاسه لا يتحرك، وتابعاه محدودان؛ كسر الطور يحدث مرتين فقط.',
    'ابتعد عن موجة الزئير أو اقفزها، ونظّف التابعين قبل العودة إليه.'),
  legendary: _sig('legendary', 'void_rifts', 'شقوق الفراغ',
    'يفتح شقّين على جانبيك يطلقان مقذوفين بعد مهلة، ثم ينتقل هو نفسه إلى أحد الشقّين ويقف مكشوفًا لحظة.',
    'شقّان متوهجان على الجانبين يعلنان المقذوفين ومكان انتقاله المحتمل.',
    'الشقّان ثابتان، ومكان انتقاله أحدهما، وبعده يقف مكشوفًا قبل أن يتحرك.',
    'لا تقف بين الشقّين في خط واحد؛ راقب أيّهما يشتد توهجه واضربه بعد انتقاله.'),
});
/** Signature ids in class order (normal … legendary). */
export const ENEMY_SIGNATURE_IDS = CLASSES.map((c) => ENEMY_BEHAVIOR_AR[c.id].signatureId);

export const SPECIES_COUNT = REGIONS.length * CLASSES.length * SLOTS_PER_CELL; // 432


/* ============================================================ seeded helpers */

/** FNV-1a string hash -> uint32 seed. Stable across runs and platforms. */
function hashSeed(str) {
  let h = 0x811c9dc5 ^ BESTIARY_SEED;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
const rngFor = (key) => new RNG(hashSeed(key));

/** Strides coprime to n (units mod n), for collision-free slot walks. */
function coprimeStrides(n) {
  const out = [];
  for (let s = 1; s < n; s++) {
    let a = s, b = n;
    while (b) { const t = a % b; a = b; b = t; }
    if (a === 1) out.push(s);
  }
  return out.length ? out : [1];
}

/**
 * Pick pool[(base + slot*stride) % pool.length]. With stride coprime to the
 * pool size and slot < pool size, distinct slots always get distinct picks.
 */
function slotPick(pool, cellKey, slot) {
  const rng = rngFor(cellKey);
  const base = rng.int(0, pool.length - 1);
  const strides = coprimeStrides(pool.length);
  const stride = strides[rng.int(0, strides.length - 1)];
  return pool[(base + slot * stride) % pool.length];
}

/** Behaviour pool for a cell; watery regions gain the swim template. */
function behaviorPool(region, cls) {
  const pool = cls.behaviors.slice();
  if (region.watery && (cls.id === 'normal' || cls.id === 'flyer' || cls.id === 'stealth' || cls.id === 'elite')) {
    pool.push('swim');
  }
  return pool;
}

/* ================================================================= identity */

/** Index layout: region-major, then class, then slot. 0..431. */
export function speciesIndex(regionIdx, classIdx, slot) {
  return (regionIdx * CLASSES.length + classIdx) * SLOTS_PER_CELL + slot;
}

/** Stable human-readable id, e.g. "bst-ash-elite-2". */
export function speciesIdForIndex(index) {
  const i = clamp(Math.floor(index) || 0, 0, SPECIES_COUNT - 1);
  const slot = i % SLOTS_PER_CELL;
  const cell = Math.floor(i / SLOTS_PER_CELL);
  const cls = CLASSES[cell % CLASSES.length];
  const region = REGIONS[Math.floor(cell / CLASSES.length)];
  return `bst-${region.id}-${cls.id}-${slot + 1}`;
}

/** Parse an id back to its index, or -1 when malformed / unknown. */
export function indexForSpeciesId(id) {
  if (typeof id !== 'string') return -1;
  const m = /^bst-([a-z]+)-([a-z]+)-([1-9]\d*)$/.exec(id);
  if (!m) return -1;
  const regionIdx = REGIONS.findIndex((r) => r.id === m[1]);
  const classIdx = CLASSES.findIndex((c) => c.id === m[2]);
  const slot = Number(m[3]) - 1;
  if (regionIdx < 0 || classIdx < 0 || slot < 0 || slot >= SLOTS_PER_CELL) return -1;
  return speciesIndex(regionIdx, classIdx, slot);
}

export const isSpeciesId = (id) => indexForSpeciesId(id) >= 0;

/* ==================================================================== names
 * Names are assembled noun + region epithet + behaviour qualifier, drawn
 * from the species' own seeded RNG. A lazy registry guarantees global
 * uniqueness: names are materialised in index order on first need, so
 * getSpecies(300) yields the same name whether or not 0..299 were asked
 * for before. Building all 432 names is a few thousand RNG draws.
 */
const _names = [];
const _usedNames = new Set();
const NAME_SUFFIXES = ['ذو الندبة', 'الأعور', 'الأكبر', 'الأصغر', 'العتيق', 'المنسي', 'ذو القرنين', 'الصامت'];

function _nameCandidate(index, attempt) {
  const slot = index % SLOTS_PER_CELL;
  const cell = Math.floor(index / SLOTS_PER_CELL);
  const cls = CLASSES[cell % CLASSES.length];
  const region = REGIONS[Math.floor(cell / CLASSES.length)];
  const behavior = BEHAVIOR_BY_ID[slotPick(behaviorPool(region, cls), `beh:${region.id}:${cls.id}`, slot)];
  const body = BODY_BY_ID[_bodyFor(region, cls, slot)];
  const rng = rngFor(`name:${index}:${attempt}`);
  const noun = body.nouns[rng.int(0, body.nouns.length - 1)];
  const epithet = region.epithets[rng.int(0, region.epithets.length - 1)];
  const qualifier = behavior.qualifiers[rng.int(0, behavior.qualifiers.length - 1)];
  return `${noun} ${epithet} ${qualifier}`;
}

function _ensureNames(upTo) {
  while (_names.length <= upTo && _names.length < SPECIES_COUNT) {
    const index = _names.length;
    let name = null;
    for (let attempt = 0; attempt < 24 && !name; attempt++) {
      const cand = _nameCandidate(index, attempt);
      if (!_usedNames.has(cand)) name = cand;
    }
    if (!name) {
      const base = _nameCandidate(index, 0);
      for (const suf of NAME_SUFFIXES) {
        if (!_usedNames.has(`${base} ${suf}`)) { name = `${base} ${suf}`; break; }
      }
      if (!name) name = `${base} ${index + 1}`;
    }
    _usedNames.add(name);
    _names.push(name);
  }
}

function _bodyFor(region, cls, slot) {
  const rng = rngFor(`body:${region.id}:${cls.id}:${slot}`);
  return cls.bodies[rng.int(0, cls.bodies.length - 1)];
}

/* ================================================================= generator */

const _cache = new Map();

export function speciesCacheSize() { return _cache.size; }
export function clearSpeciesCache() { _cache.clear(); }

/** Level growth factor shared by generation and scaleSpeciesStats(). */
const levelFactor = (level) => 1 + (Math.max(1, level) - 1) * 0.05;

const WEAKNESS_SOURCE_AR = { bolt: 'طلقة الجمرة', dash: 'اندفاع الفراغ', nova: 'انفجار النور' };

function _weaknessFor(region, defenseId, rng) {
  const weakElement = ELEMENT_WEAKNESS[region.element];
  // The counter-play source is tied to the defence so the hint is honest:
  // armour/anchored want the piercing dash, phase/ward/shield want the
  // nova burst, everything else fears sustained bolt fire.
  let source = 'bolt';
  if (defenseId === 'armor' || defenseId === 'anchored' || defenseId === 'bulwark') source = 'dash';
  else if (defenseId === 'phase' || defenseId === 'ward' || defenseId === 'shield') source = 'nova';
  else if (rng.chance(0.35)) source = rng.pick(['dash', 'nova']);
  return {
    element: weakElement,
    elementAr: ELEMENT_AR[weakElement] || weakElement,
    source,
    sourceAr: WEAKNESS_SOURCE_AR[source],
    textAr: `يخشى ${ELEMENT_AR[weakElement] || weakElement}، وضربات ${WEAKNESS_SOURCE_AR[source]} تؤلمه مضاعفة.`,
  };
}

function _baseKindFor(cls, behavior, defenseId, bodyId, aerial) {
  if (behavior.id === 'swim') return 'eel';
  if (aerial) return (cls.id === 'mage' || cls.id === 'ranged') ? 'wraith' : 'moth';
  if (behavior.id === 'bulwark' || defenseId === 'armor' || cls.id === 'heavy') return 'stalker';
  if (bodyId === 'quadruped') return 'hound';
  return 'cinderling';
}

function _buildSpecies(index) {
  const slot = index % SLOTS_PER_CELL;
  const cell = Math.floor(index / SLOTS_PER_CELL);
  const cls = CLASSES[cell % CLASSES.length];
  const region = REGIONS[Math.floor(cell / CLASSES.length)];

  const behavior = BEHAVIOR_BY_ID[slotPick(behaviorPool(region, cls), `beh:${region.id}:${cls.id}`, slot)];
  const attack = ATTACK_BY_ID[slotPick(cls.attacks, `atk:${region.id}:${cls.id}`, slot)];
  const defRng = rngFor(`def:${region.id}:${cls.id}:${slot}`);
  const defense = DEFENSE_BY_ID[cls.defenses[defRng.int(0, cls.defenses.length - 1)]];
  const body = BODY_BY_ID[_bodyFor(region, cls, slot)];

  const rng = rngFor(`species:${index}`);
  const aerial = !!behavior.aerial || cls.id === 'flyer';
  const water = behavior.id === 'swim';

  // Level inside the region band: class tier and slot push it upward.
  const [bandMin, bandMax] = region.levelBand;
  const levelT = clamp(cls.tier / 4 * 0.72 + (slot / (SLOTS_PER_CELL - 1)) * 0.28, 0, 1);
  const level = Math.round(bandMin + (bandMax - bandMin) * levelT);

  const jitter = () => rng.range(0.9, 1.1);
  const lf = levelFactor(level);
  const hp = Math.max(1, Math.round(cls.hp * behavior.hpMul * defense.hpMul * lf * jitter()));
  const dmg = clamp(cls.dmg + (level >= 34 && (cls.id === 'elite' || cls.id === 'mage') ? 1 : 0), 1, 2);
  const chaseSpeed = Math.round(clamp(cls.speed * behavior.speedMul * (1 + level * 0.004) * jitter(), 0, 155));
  const patrolSpeed = Math.round(chaseSpeed * rng.range(0.42, 0.58));
  const detect = Math.round(120 * cls.detectMul * behavior.detectMul * jitter());
  const scale = cls.size * rng.range(0.92, 1.08);
  const range = Math.round(attack.range * rng.range(0.92, 1.12));
  const cooldown = +(attack.cooldown * cls.cooldownMul * rng.range(0.9, 1.1)).toFixed(2);

  const params = {
    phase: rng.next(),                       // animation / timer offset 0..1
    aggression: +rng.range(0.85, 1.2).toFixed(2),
    projectileCount: attack.id === 'spread' ? 3 + (cls.tier >= 2 ? 2 : 0)
      : attack.id === 'spikes' ? 8 + cls.tier * 2 : 1,
    summonCount: attack.id === 'summon' ? (cls.tier >= 4 ? 3 : cls.tier >= 3 ? 2 : 1) : 0,
    splitCount: defense.id === 'split' ? 2 : 0,
    shieldHits: defense.id === 'shield' ? 1 + Math.floor(cls.tier / 2) + (rng.chance(0.4) ? 1 : 0) : 0,
    regenPerSec: defense.id === 'regen' ? +(0.25 + cls.tier * 0.12).toFixed(2) : 0,
    phasePeriod: +(rng.range(3.4, 4.6)).toFixed(2),
    enrageAt: 0.35,
    teleportRange: Math.round(rng.range(90, 140)),
    diveSpeed: Math.round(rng.range(240, 320)),
  };

  const weakness = _weaknessFor(region, defense.id, rng);
  _ensureNames(index);
  const nameAr = _names[index];

  const classBehavior = ENEMY_BEHAVIOR_AR[cls.id];
  const descAr = `${nameAr} وحشٌ من فئة ${cls.nameAr} يسكن ${region.nameAr} ويحمل عنصر ${region.elementAr}. `
    + `${behavior.descAr} ${attack.descAr} ${defense.descAr} `
    + `توقيعه «${classBehavior.nameAr}»: ${classBehavior.behaviorAr} `
    + `نقطة ضعفه: ${weakness.textAr} ${classBehavior.weaknessAr}`;

  return Object.freeze({
    id: speciesIdForIndex(index),
    index,
    slot,
    nameAr,
    descAr,
    region: region.id,
    regionAr: region.nameAr,
    element: region.element,
    elementAr: region.elementAr,
    classId: cls.id,
    classAr: cls.nameAr,
    // Class signature (see ENEMY_BEHAVIOR_AR): id + Arabic strings for
    // the bestiary / hints, mirrored on the live Enemy for telegraphs.
    signatureId: classBehavior.signatureId,
    signatureAr: classBehavior.nameAr,
    classBehavior,
    counterAr: classBehavior.counterAr,
    tier: cls.tier,
    behavior: behavior.id,
    behaviorAr: behavior.nameAr,
    attack: attack.id,
    attackAr: attack.nameAr,
    defense: defense.id,
    defenseAr: defense.nameAr,
    body: body.id,
    bodyAr: body.nameAr,
    level,
    aerial,
    water,
    baseKind: _baseKindFor(cls, behavior, defense.id, body.id, aerial),
    palette: region.palette,
    particle: region.particle,
    alertSound: region.alertSound,
    weakness: Object.freeze(weakness),
    params: Object.freeze(params),
    stats: Object.freeze({
      hp,
      dmg,
      speed: chaseSpeed,
      patrolSpeed,
      chaseSpeed,
      detect,
      deAggro: Math.round(detect * 1.55),
      range,
      cooldown,
      projectileSpeed: attack.projSpeed ? Math.round(attack.projSpeed * rng.range(0.92, 1.1)) : 0,
      projectileKind: attack.projKind,
      rewardMotes: Math.max(1, Math.round(cls.reward * (1 + level * 0.12) * jitter())),
      rewardScore: Math.round(cls.reward * 10 * (1 + level * 0.15)),
      w: Math.round(body.w * scale),
      h: Math.round(body.h * scale),
      scale: +scale.toFixed(2),
      touchInterval: +(0.95 - cls.tier * 0.06).toFixed(2),
      accel: aerial ? 720 : 1250,
    }),
  });
}

/**
 * Get one species by id ("bst-ash-elite-2") or index (0..431).
 * Generated lazily and cached; the returned object is frozen.
 * @returns {object|null} null for unknown id / out-of-range index
 */
export function getSpecies(idOrIndex) {
  const index = typeof idOrIndex === 'number' ? Math.floor(idOrIndex) : indexForSpeciesId(idOrIndex);
  if (index < 0 || index >= SPECIES_COUNT) return null;
  let sp = _cache.get(index);
  if (!sp) {
    sp = _buildSpecies(index);
    _cache.set(index, sp);
  }
  return sp;
}

/**
 * List species matching a filter. Region/class filters only materialise
 * that slice of the grid; other filters scan (and cache) the rest.
 * @param {object} [filter] { region, classId, behavior, attack, defense,
 *   body, element, levelMin, levelMax, limit }
 */
export function listSpecies(filter = {}) {
  const out = [];
  const regionIdxs = filter.region
    ? [REGIONS.findIndex((r) => r.id === filter.region)].filter((i) => i >= 0)
    : REGIONS.map((_, i) => i);
  const classIdxs = filter.classId
    ? [CLASSES.findIndex((c) => c.id === filter.classId)].filter((i) => i >= 0)
    : CLASSES.map((_, i) => i);
  for (const ri of regionIdxs) {
    for (const ci of classIdxs) {
      for (let slot = 0; slot < SLOTS_PER_CELL; slot++) {
        const sp = getSpecies(speciesIndex(ri, ci, slot));
        if (filter.behavior && sp.behavior !== filter.behavior) continue;
        if (filter.attack && sp.attack !== filter.attack) continue;
        if (filter.defense && sp.defense !== filter.defense) continue;
        if (filter.body && sp.body !== filter.body) continue;
        if (filter.element && sp.element !== filter.element) continue;
        if (filter.levelMin != null && sp.level < filter.levelMin) continue;
        if (filter.levelMax != null && sp.level > filter.levelMax) continue;
        out.push(sp);
        if (filter.limit && out.length >= filter.limit) return out;
      }
    }
  }
  return out;
}

/**
 * Deterministically pick one species for a spawn point.
 * @param {object} opts { region (required-ish), classId, level, seed }
 *   level biases the pick toward species whose level is closest.
 * @returns {object|null} species
 */
export function pickSpecies(opts = {}) {
  const pool = listSpecies({ region: opts.region, classId: opts.classId });
  if (!pool.length) return null;
  const rng = new RNG((opts.seed ?? hashSeed(`pick:${opts.region}:${opts.classId}:${opts.level}`)) >>> 0 || 1);
  if (opts.level == null) return pool[rng.int(0, pool.length - 1)];
  const sorted = pool.slice().sort((a, b) =>
    Math.abs(a.level - opts.level) - Math.abs(b.level - opts.level) || a.index - b.index);
  const near = sorted.slice(0, Math.min(6, sorted.length));
  return near[rng.int(0, near.length - 1)];
}

/**
 * Stats for a species scaled to a different level (level-sync / NG+).
 * Returns a fresh stats object; the species itself is untouched.
 */
export function scaleSpeciesStats(species, level) {
  const sp = typeof species === 'object' && species ? species : getSpecies(species);
  if (!sp) return null;
  const lvl = clamp(Math.round(level) || sp.level, 1, 60);
  const ratio = levelFactor(lvl) / levelFactor(sp.level);
  const s = sp.stats;
  return {
    ...s,
    hp: Math.max(1, Math.round(s.hp * ratio)),
    dmg: clamp(s.dmg + (lvl >= 34 && sp.level < 34 && (sp.classId === 'elite' || sp.classId === 'mage') ? 1 : 0), 1, 2),
    speed: Math.round(clamp(s.speed * (1 + (lvl - sp.level) * 0.004), 0, 160)),
    chaseSpeed: Math.round(clamp(s.chaseSpeed * (1 + (lvl - sp.level) * 0.004), 0, 160)),
    rewardMotes: Math.max(1, Math.round(s.rewardMotes * (1 + (lvl - sp.level) * 0.1))),
    rewardScore: Math.round(s.rewardScore * (1 + (lvl - sp.level) * 0.12)),
    level: lvl,
  };
}

/**
 * Size of the theoretical combination space the 432 species are drawn
 * from: sum over cells of |behaviours|×|attacks|×|defences|×|bodies|.
 */
export function comboSpaceSize() {
  let total = 0;
  for (const region of REGIONS) {
    for (const cls of CLASSES) {
      total += behaviorPool(region, cls).length * cls.attacks.length
        * cls.defenses.length * cls.bodies.length;
    }
  }
  return total;
}

/* ========================================================== bestiary progress
 * Pure helpers over a plain progress object the coordinator owns, e.g.
 *   profile.progress.bestiary = createBestiaryProgress()
 * Shape: { seen: { [speciesId]: timestamp }, kills: { [speciesId]: n } }
 * record* functions never mutate their input; they return
 * { progress, isNew, ... } with a fresh object to store back.
 */

export function createBestiaryProgress() {
  return { seen: {}, kills: {} };
}

/** Defensive cleanup for data coming back from a save file. */
export function sanitizeBestiaryProgress(raw) {
  const out = createBestiaryProgress();
  if (!raw || typeof raw !== 'object') return out;
  if (raw.seen && typeof raw.seen === 'object') {
    for (const [id, v] of Object.entries(raw.seen)) {
      if (isSpeciesId(id)) out.seen[id] = Number(v) || 0;
    }
  }
  if (raw.kills && typeof raw.kills === 'object') {
    for (const [id, v] of Object.entries(raw.kills)) {
      const n = Math.floor(Number(v));
      if (isSpeciesId(id) && n > 0) out.kills[id] = n;
    }
  }
  return out;
}

const _cloneProgress = (p) => {
  const clean = sanitizeBestiaryProgress(p);
  return { seen: { ...clean.seen }, kills: { ...clean.kills } };
};

/**
 * Mark a species as discovered (first sighting / aggro).
 * @returns {{progress:object, isNew:boolean, species:object|null}}
 */
export function recordSeen(progress, speciesId, now = Date.now()) {
  const species = getSpecies(speciesId);
  const next = _cloneProgress(progress);
  if (!species) return { progress: next, isNew: false, species: null };
  const isNew = !(species.id in next.seen);
  if (isNew) next.seen[species.id] = now;
  return { progress: next, isNew, species };
}

/**
 * Record a kill. Implies discovery.
 * @returns {{progress:object, isNew:boolean, kills:number, species:object|null}}
 *   isNew = first time this species was ever killed.
 */
export function recordKill(progress, speciesId, now = Date.now()) {
  const species = getSpecies(speciesId);
  const next = _cloneProgress(progress);
  if (!species) return { progress: next, isNew: false, kills: 0, species: null };
  if (!(species.id in next.seen)) next.seen[species.id] = now;
  const isNew = !next.kills[species.id];
  next.kills[species.id] = (next.kills[species.id] || 0) + 1;
  return { progress: next, isNew, kills: next.kills[species.id], species };
}

/** Merge two progress objects (e.g. cloud + local), keeping the best of both. */
export function mergeBestiaryProgress(a, b) {
  const out = _cloneProgress(a);
  const other = sanitizeBestiaryProgress(b);
  for (const [id, v] of Object.entries(other.seen)) {
    if (!(id in out.seen) || (v && v < out.seen[id])) out.seen[id] = v;
  }
  for (const [id, n] of Object.entries(other.kills)) {
    out.kills[id] = Math.max(out.kills[id] || 0, n);
  }
  return out;
}

/**
 * One bestiary entry for UI display. Undiscovered species are masked
 * unless opts.reveal is set.
 * @returns {{species:object, discovered:boolean, kills:number,
 *   firstSeenAt:number|null, displayNameAr:string, displayDescAr:string}|null}
 */
export function bestiaryEntry(progress, speciesId, opts = {}) {
  const species = getSpecies(speciesId);
  if (!species) return null;
  const clean = sanitizeBestiaryProgress(progress);
  const discovered = species.id in clean.seen;
  const reveal = discovered || !!opts.reveal;
  return {
    species,
    discovered,
    kills: clean.kills[species.id] || 0,
    firstSeenAt: discovered ? clean.seen[species.id] : null,
    displayNameAr: reveal ? species.nameAr : '؟؟؟',
    displayDescAr: reveal ? species.descAr : 'لم يُكتشف هذا الوحش بعد. قابله في موطنه لتسجيله هنا.',
    // Class-signature strings for bestiary/hint panels (masked until seen).
    behavior: reveal ? species.classBehavior : null,
    displayBehaviorAr: reveal
      ? `«${species.classBehavior.nameAr}»: ${species.classBehavior.behaviorAr} ${species.classBehavior.telegraphAr}`
      : 'سلوكه لم يُرصد بعد.',
    displayWeaknessAr: reveal
      ? `${species.weakness.textAr} ${species.classBehavior.weaknessAr} ${species.classBehavior.counterAr}`
      : 'نقطة ضعفه لم تُرصد بعد.',
  };
}

/**
 * Filtered entry list for the bestiary screen. Accepts the same filter as
 * listSpecies plus { onlyDiscovered, onlyUndiscovered, reveal }.
 */
export function listBestiary(progress, filter = {}) {
  const clean = sanitizeBestiaryProgress(progress);
  return listSpecies(filter)
    .map((sp) => bestiaryEntry(clean, sp.id, filter))
    .filter((e) => (!filter.onlyDiscovered || e.discovered)
      && (!filter.onlyUndiscovered || !e.discovered));
}

/** Completion summary, overall and per region / class. */
export function bestiaryStats(progress) {
  const clean = sanitizeBestiaryProgress(progress);
  const discoveredIds = Object.keys(clean.seen);
  const killedIds = Object.keys(clean.kills);
  const totalKills = killedIds.reduce((sum, id) => sum + clean.kills[id], 0);
  const byRegion = {};
  for (const r of REGIONS) byRegion[r.id] = { total: CLASSES.length * SLOTS_PER_CELL, discovered: 0, killed: 0 };
  const byClass = {};
  for (const c of CLASSES) byClass[c.id] = { total: REGIONS.length * SLOTS_PER_CELL, discovered: 0, killed: 0 };
  for (const id of discoveredIds) {
    const sp = getSpecies(id);
    if (sp) { byRegion[sp.region].discovered++; byClass[sp.classId].discovered++; }
  }
  for (const id of killedIds) {
    const sp = getSpecies(id);
    if (sp) { byRegion[sp.region].killed++; byClass[sp.classId].killed++; }
  }
  return {
    total: SPECIES_COUNT,
    discovered: discoveredIds.length,
    killed: killedIds.length,
    totalKills,
    completionPct: Math.round((discoveredIds.length / SPECIES_COUNT) * 1000) / 10,
    byRegion,
    byClass,
  };
}

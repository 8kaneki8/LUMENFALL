/**
 * LUMENFALL :: scenes/menu.js
 * Every non-gameplay screen lives here: the main menu, the level-select map,
 * settings, audio, controls (with live rebinding), achievements, credits, the
 * cinematic intro and the finale victory screen.
 *
 * The scene is a small screen router. Each screen contributes a list of rows to
 * a single shared NavList, so navigation feel — easing, sound, caret motion —
 * is identical everywhere. The backdrop is a live parallax biome that shifts to
 * match the highlighted stage, so the menus are never a static image.
 */

import {
  clamp, clamp01, formatTime, padNum, TAU, easeOutCubic, damp,
} from '../core/util.js';
import {
  UI, text, panel, bar, title, NavList, Wipe, emberMote,
  LoadingScreen, drawGlyph, wrapTextLines,
} from '../ui/ui.js';
import { WorldMapView, nodesFromLevels, normalizeRegions } from './worldmap.js';
import { drawCindra, drawEnemy, drawBoss, drawAbilityIcon, glow } from '../render/art.js';
import { Backdrop, getBiome } from '../render/parallax.js';
import { LEVELS, getLevelById } from '../world/levels.js';
import { ACHIEVEMENTS, ABILITIES } from '../core/save.js';

export { LoadingScreen };
import { ACTIONS, HUMAN_KEY } from '../core/input.js';
import { Particles } from '../core/particles.js';
import { t, isArabic, STAGE_AR } from '../core/i18n.js';
import { CONSUMABLES } from '../core/items.js';
import { listLoadoutViews, saveLoadout, applyLoadout, captureLoadout } from '../core/loadouts.js';
import { listSkins, SKIN_STRINGS_AR } from '../core/skins.js';

const VW = 640;
const VH = 360;

/** Cinematic intro cards, in order. */
const INTRO_CARDS = [
  { at: 0.0,  dur: 2.8, kicker: 'AURELIA',        a: 'The sky was a lantern.',      b: 'Then someone put it out.' },
  { at: 3.0,  dur: 2.8, kicker: 'THE LAST EMBER', a: 'One spark still breathes',    b: 'in the ruins of the light.' },
  { at: 6.0,  dur: 2.6, kicker: '',               a: 'Carry it.',                   b: '' },
];
const INTRO_TITLE_AT = 8.8;
const INTRO_END = 11.4;


/* ============================================================ local i18n */
/* Strings for the expanded screens live here (i18n.js is owned elsewhere);
   they follow the same ar/en toggle as the rest of the menu. */
const L = {
  ar: {
    worldMap: 'خريطة العالم', worldMapSub: 'رحلة الجمرة عبر أوريليا',
    skills: 'المهارات', skillsSub: 'ثلاثة مسارات · مسار واحد للجمرة',
    bestiary: 'الموسوعة', bestiarySub: 'ما رأته الجمرة لا يُنسى',
    inventory: 'الحقيبة', inventorySub: 'المعدات والآثار',
    quests: 'المهام واللور', questsSub: 'أهداف الرحلة وأصداء أوريليا',
    warrior: 'محارب', shadow: 'ظل', survivor: 'ناجٍ',
    owned: 'مفتوحة', buyable: 'قابلة للشراء', needMotes: 'جمرات غير كافية',
    needPrev: 'افتح العقدة السابقة أولًا', bought: 'تم فتح المهارة',
    cost: 'التكلفة', motesUnit: 'جمرة', balance: 'رصيدك',
    discovered: 'مكتشف', undiscovered: 'غير مكتشف بعد',
    unknownFoe: 'كائن مجهول', unknownDesc: 'لم تواجهه بعد. واصل الرحلة لتكشف سره.',
    hp: 'الصحة', dmg: 'الضرر', weakness: 'نقطة الضعف', habitat: 'الموطن',
    equip: 'تجهيز', unequip: 'إزالة', equipped: 'مُجهّز', notOwned: 'غير مملوك',
    slotWeapon: 'سلاح', slotCloak: 'عباءة', slotRelic: 'أثر', slotCharm: 'تميمة',
    objective: 'الهدف الحالي', checkpoint: 'نقطة حفظ', boss: 'زعيم', ability: 'قدرة',
    stageNode: 'مرحلة', regionNode: 'منطقة',
    mapHint: 'الأسهم تنقّل · ENTER دخول · SHIFT/L تكبير · M ملء/تركيز · اسحب للتحريك · ESC رجوع',
    gridHint: 'الأسهم تنقّل · ENTER اختيار · ESC رجوع',
    skillsHint: 'الأسهم تنقّل بين المسارات والعقد · ENTER شراء · ESC رجوع',
    loading: 'جارٍ عبور العتبة…', tipLabel: 'نصيحة',
    enterStage: 'ENTER للدخول إلى المرحلة',
    questMain: 'أعد إشعال السماء', questMainDesc: 'أنهِ المراحل واهزم التاج المطفأ.',
    questMotes: 'جامع الجمرات', questSecrets: 'باحث الآثار', questAch: 'صائد الإنجازات',
    loreLocked: 'صدى صامت — أنهِ المرحلة لتسمعه.',
    progress: 'التقدم', reward: 'المكافأة',
    heroName: 'سيندرا · حاملة الجمرة', skins: 'مظهر سيندرا', skillPoints: 'نقطة مهارة', comingSoon: 'هذه المنطقة لم تُفتح بعد في هذه النسخة', page: 'صفحة',
  },
  en: {
    worldMap: 'World Map', worldMapSub: 'The Ember\'s journey across Aurelia',
    skills: 'Skills', skillsSub: 'Three paths · one Ember',
    bestiary: 'Bestiary', bestiarySub: 'What the Ember has seen is not forgotten',
    inventory: 'Inventory', inventorySub: 'Equipment & relics',
    quests: 'Quests & Lore', questsSub: 'Journey goals and echoes of Aurelia',
    warrior: 'Warrior', shadow: 'Shadow', survivor: 'Survivor',
    owned: 'Unlocked', buyable: 'Available', needMotes: 'Not enough motes',
    needPrev: 'Unlock the previous node first', bought: 'Skill unlocked',
    cost: 'Cost', motesUnit: 'motes', balance: 'Balance',
    discovered: 'Discovered', undiscovered: 'Not yet discovered',
    unknownFoe: 'Unknown creature', unknownDesc: 'You have not faced it yet. Journey on to reveal it.',
    hp: 'Health', dmg: 'Damage', weakness: 'Weakness', habitat: 'Habitat',
    equip: 'Equip', unequip: 'Unequip', equipped: 'Equipped', notOwned: 'Not owned',
    slotWeapon: 'Weapon', slotCloak: 'Cloak', slotRelic: 'Relic', slotCharm: 'Charm',
    objective: 'Current objective', checkpoint: 'Checkpoint', boss: 'Boss', ability: 'Ability',
    stageNode: 'Stage', regionNode: 'Region',
    mapHint: 'Arrows move · ENTER enter · SHIFT/L zoom · M fit/focus · drag to pan · ESC back',
    gridHint: 'Arrows move · ENTER select · ESC back',
    skillsHint: 'Arrows move between paths & nodes · ENTER buy · ESC back',
    loading: 'Crossing the threshold…', tipLabel: 'Tip',
    enterStage: 'ENTER to enter the stage',
    questMain: 'Relight the sky', questMainDesc: 'Clear the stages and defeat the Unlit Crown.',
    questMotes: 'Mote gatherer', questSecrets: 'Relic seeker', questAch: 'Achievement hunter',
    loreLocked: 'A silent echo — clear the stage to hear it.',
    progress: 'Progress', reward: 'Reward',
    heroName: 'Cindra · Sparkbearer', skins: 'Cindra\'s Look', skillPoints: 'skill pts', comingSoon: 'This region is not yet open in this build', page: 'Page',
  },
};

const LOADING_TIPS = {
  ar: [
    'الاندفاع الفراغي يخترق دروع المطاردين المدرعين.',
    'قف في ضوء أزهار النور لتستعيد جمرتك.',
    'نقاط الحفظ المضيئة هي ملاذك عند خبو الجمرة.',
    'القفزة المزدوجة تفتح طرقًا مختصرة فوق الأسطح.',
    'انفجار النور يطهر الظلال من حولك دفعة واحدة.',
    'ابحث عن المخبآت السرية خلف الجدران المتشققة.',
  ],
  en: [
    'Void Dash pierces armoured stalkers.',
    'Stand in bloom-light to restore your Ember.',
    'Lit checkpoints are your refuge when the Ember fades.',
    'Double Jump opens shortcuts across the rooftops.',
    'Lumen Nova purges every shadow around you at once.',
    'Look for hidden caches behind cracked walls.',
  ],
};

/* Fallback skill trees — used until src/core/abilities.js provides its own
   (see _normaliseSkillTrees for the accepted external shape). Nodes tied to
   a core ability (abilityId) are owned when save.hasAbility() says so;
   purchasable nodes cost Ember motes and persist in progress.skills. */
const SKILL_TREES_FALLBACK = [
  { id: 'warrior', icon: 'sword', color: '#ffb347', nodes: [
    { id: 'warrior_bolt', abilityId: 'bolt', icon: 'flame', cost: 0,
      nameAr: 'طلقة الجمرة', name: 'Ember Bolt',
      descAr: 'أطلق جمرة حية نحو الظلال.', desc: 'Cast a mote of living fire.' },
    { id: 'warrior_nova', abilityId: 'nova', icon: 'star', cost: 0, requires: ['warrior_bolt'],
      nameAr: 'انفجار النور', name: 'Lumen Nova',
      descAr: 'حرّر الجمرة في موجة صاعقة حولك.', desc: 'Release the Ember in a shockwave.' },
    { id: 'warrior_edge', icon: 'sword', cost: 60, requires: ['warrior_nova'],
      nameAr: 'نصل الجمر', name: 'Ember Edge',
      descAr: 'طلقاتك تشتعل أكثر وتخترق الصفوف.', desc: 'Your bolts burn hotter and pierce ranks.' },
    { id: 'warrior_crown', icon: 'boss', cost: 140, requires: ['warrior_edge'],
      nameAr: 'كاسر التيجان', name: 'Crownbreaker',
      descAr: 'ضرباتك على الزعماء تزلزل عروشهم.', desc: 'Your strikes shake boss thrones.' },
  ] },
  { id: 'shadow', icon: 'shadow', color: '#c9a6ff', nodes: [
    { id: 'shadow_dash', abilityId: 'dash', icon: 'shadow', cost: 0,
      nameAr: 'اندفاع الفراغ', name: 'Void Dash',
      descAr: 'اعبر الخطر واخترق الدروع.', desc: 'Phase through danger. Pierces armour.' },
    { id: 'shadow_step', icon: 'shadow', cost: 50, requires: ['shadow_dash'],
      nameAr: 'خطوة الأومبرا', name: 'Umbra Step',
      descAr: 'اندفاعك يترك ظلًا يشتت الأعداء.', desc: 'Your dash leaves a decoy shadow.' },
    { id: 'shadow_cloak', icon: 'shield', cost: 90, requires: ['shadow_step'],
      nameAr: 'عباءة الفراغ', name: 'Void Cloak',
      descAr: 'تخفٍّ أطول بعد كل اندفاع.', desc: 'Longer concealment after each dash.' },
    { id: 'shadow_eclipse', icon: 'star', cost: 160, requires: ['shadow_cloak'],
      nameAr: 'كسوف كامل', name: 'Total Eclipse',
      descAr: 'تصبح الظل الذي تخشاه الظلال.', desc: 'Become the shadow shadows fear.' },
  ] },
  { id: 'survivor', icon: 'leaf', color: '#7ef0b0', nodes: [
    { id: 'survivor_wings', abilityId: 'wings', icon: 'leaf', cost: 0,
      nameAr: 'القفزة المزدوجة', name: 'Double Jump',
      descAr: 'اقفز مرة أخرى في الهواء.', desc: 'Jump once more while airborne.' },
    { id: 'survivor_heart', icon: 'heart', cost: 40, requires: ['survivor_wings'],
      nameAr: 'قلب متقد', name: 'Kindled Heart',
      descAr: 'جمرتك تخبو ببطء أكبر في الظلام.', desc: 'Your Ember drains slower in darkness.' },
    { id: 'survivor_flame', icon: 'flame', cost: 100, requires: ['survivor_heart'],
      nameAr: 'الشعلة الثانية', name: 'Second Flame',
      descAr: 'تنجو مرة من خبو الجمرة الكامل.', desc: 'Survive one full Ember fade.' },
    { id: 'survivor_phoenix', icon: 'star', cost: 180, requires: ['survivor_flame'],
      nameAr: 'نهوض العنقاء', name: 'Phoenix Rising',
      descAr: 'عد من الرماد أقوى مما كنت.', desc: 'Rise from ash stronger than before.' },
  ] },
];

/* Fallback bestiary — used until src/entities/bestiary-data.js lands
   (accepted external shape documented in _normaliseBestiary). `stage` is the
   first stage index where the creature appears; discovery is derived from
   save progress unless the save/external data says otherwise. */
const BESTIARY_FALLBACK = [
  { id: 'cinderling', kind: 'cinderling', stage: 0, hp: 2, dmg: 1,
    nameAr: 'جمراوي صغير', name: 'Cinderling',
    descAr: 'بقايا نار قديمة تتشبث بالحياة. يقترب ببطء ثم يندفع.', desc: 'A remnant of old fire clinging to life.',
    weaknessAr: 'طلقة الجمرة', weakness: 'Ember Bolt', habitatAr: 'حصن الرماد', habitat: 'Ashen Rampart' },
  { id: 'hound', kind: 'hound', stage: 0, hp: 3, dmg: 1,
    nameAr: 'كلب الظل', name: 'Umbra Hound',
    descAr: 'يقفز فوق الفجوات ويلاحق رائحة النور.', desc: 'Leaps gaps, hunting the scent of light.',
    weaknessAr: 'القفز فوقه ثم الهجوم', weakness: 'Leap over, then strike', habitatAr: 'حصن الرماد', habitat: 'Ashen Rampart' },
  { id: 'moth', kind: 'moth', stage: 1, hp: 1, dmg: 1,
    nameAr: 'فراشة التوهج', name: 'Glow Moth',
    descAr: 'تنجذب إلى فانوسك وترفرف حوله بلا كلل.', desc: 'Drawn to your lantern, it flutters without rest.',
    weaknessAr: 'طلقة واحدة تكفي', weakness: 'One bolt suffices', habitatAr: 'غابة التوهج', habitat: 'Glowwood' },
  { id: 'stalker', kind: 'stalker', stage: 2, hp: 6, dmg: 2,
    nameAr: 'المطارد المدرع', name: 'Armoured Stalker',
    descAr: 'درعه يصد الطلقات؛ قلبه المتشقق نقطة ضعفه.', desc: 'Its plate turns bolts; its cracked core does not.',
    weaknessAr: 'اندفاع الفراغ', weakness: 'Void Dash', habitatAr: 'الصهريج الغارق', habitat: 'Sunken Cistern' },
  { id: 'eel', kind: 'eel', stage: 2, hp: 2, dmg: 1,
    nameAr: 'أنقليس النور', name: 'Lumen Eel',
    descAr: 'يسبح في مياه الصهريج وينقض على الضوء.', desc: 'Swims the cistern waters, lunging at light.',
    weaknessAr: 'الهجوم من فوق الماء', weakness: 'Strike from above water', habitatAr: 'الصهريج الغارق', habitat: 'Sunken Cistern' },
  { id: 'wraith', kind: 'wraith', stage: 3, hp: 3, dmg: 1,
    nameAr: 'شبح الجرس', name: 'Bell Wraith',
    descAr: 'يحمل جرسًا صامتًا ويطلق نغمات قاتلة.', desc: 'Carries a silent bell and looses deadly notes.',
    weaknessAr: 'اندفاع عبر نغماته', weakness: 'Dash through its notes', habitatAr: 'برج الجرس', habitat: 'Bell Tower' },
  { id: 'warden', kind: 'boss', bossId: 'warden', stage: 1, hp: 40, dmg: 2,
    nameAr: 'الحارس الأجوف', name: 'Hollow Warden',
    descAr: 'حارس الشمس المدفونة، قلبه فرن لا ينطفئ.', desc: 'Keeper of the Buried Sun, its heart an unquenchable furnace.',
    weaknessAr: 'قلبه المتوهج', weakness: 'Its glowing core', habitatAr: 'غابة التوهج', habitat: 'Glowwood' },
  { id: 'bellwright', kind: 'boss', bossId: 'bellwright', stage: 3, hp: 55, dmg: 2,
    nameAr: 'صانع الأجراس', name: 'The Bellwright',
    descAr: 'قائد الجوقة الصامتة، أجراسه تدور كالكواكب.', desc: 'Voice of the Silent Choir; its bells orbit like planets.',
    weaknessAr: 'تفادَ الرنين وهاجم بين النغمات', weakness: 'Dodge the ring, strike between notes', habitatAr: 'برج الجرس', habitat: 'Bell Tower' },
  { id: 'aurel', kind: 'boss', bossId: 'aurel', stage: 4, hp: 80, dmg: 3,
    nameAr: 'أوريل، التاج المطفأ', name: 'Aurel, the Unlit Crown',
    descAr: 'سارق النور الأول. عينه الوسطى لا ترمش أبدًا.', desc: 'Thief of the First Light. Its central eye never blinks.',
    weaknessAr: 'كل قواك مجتمعة', weakness: 'Every power you carry', habitatAr: 'برج التاج', habitat: 'Crown Spire' },
];

/* Fallback inventory. Ownership derives from abilities / cleared stages
   until save progress carries real items (progress.inventory). Equipped
   choices persist in progress.equipped = { slot: itemId }. */
const ITEMS_FALLBACK = [
  { id: 'lantern', slot: 'relic', icon: 'flame', owned: () => true,
    nameAr: 'فانوس الجمرة', name: 'Ember Lantern',
    descAr: 'نور أوسع في الظلام عند تجهيزه (+30٪ نصف قطر النور).', desc: 'Wider light in darkness when equipped (+30% light radius).' },
  { id: 'bolt_charm', slot: 'weapon', icon: 'star', owned: (s) => s.hasAbility('bolt'),
    nameAr: 'تميمة الطلقة', name: 'Bolt Charm',
    descAr: 'طلقاتك تتراكم قوتها: +1 ضرر كل ثلاث إصابات.', desc: 'Bolts gather strength: +1 damage every third hit.' },
  { id: 'nova_core', slot: 'weapon', icon: 'star', owned: (s) => s.hasAbility('nova'),
    nameAr: 'نواة الانفجار', name: 'Nova Core',
    descAr: 'انفجار النور يتراكم: +1 ضرر كل ثلاث ضربات.', desc: 'Nova gathers strength: +1 damage every third strike.' },
  { id: 'void_cloak_item', slot: 'cloak', icon: 'shadow', owned: (s) => s.hasAbility('dash'),
    nameAr: 'عباءة الفراغ', name: 'Void Cloak',
    descAr: 'درع ظل يلغي ضربة واحدة كل 6 ثوانٍ.', desc: 'A shadow ward negates one hit every 6 seconds.' },
  { id: 'sylph_wings', slot: 'cloak', icon: 'leaf', owned: (s) => s.hasAbility('wings'),
    nameAr: 'أجنحة السيلف', name: 'Sylph Wings',
    descAr: 'ريش شفاف يمنح قفزة ثانية في الهواء.', desc: 'Translucent feathers granting a second jump.' },
  { id: 'glide_mantle', slot: 'cloak', icon: 'leaf', owned: (s) => s.hasAbility('glide'),
    nameAr: 'رداء الانزلاق', name: 'Glide Mantle',
    descAr: 'يركب التيارات الحرارية هابطًا بسلام.', desc: 'Rides the thermals safely downward.' },
  { id: 'ashen_sigil', slot: 'charm', icon: 'shield', owned: (s) => s.progress.clearedStages.length >= 1,
    nameAr: 'ختم الرماد', name: 'Ashen Sigil',
    descAr: 'جمرات أكثر من الوحوش (+20٪ مكافآت).', desc: 'More motes from foes (+20% rewards).' },
  { id: 'crown_shard', slot: 'charm', icon: 'key', owned: (s) => s.progress.clearedStages.length >= 4,
    nameAr: 'شظية التاج', name: 'Crown Shard',
    descAr: 'ضرباتك على الزعماء أثقل: +1 ضرر كل ضربتين.', desc: 'Heavier boss strikes: +1 damage every second hit.' },
];

const LORE_FALLBACK = [
  { stage: 0, titleAr: 'السماء الفانوس', title: 'The Lantern Sky',
    bodyAr: 'كانت سماء أوريليا فانوسًا واحدًا عظيمًا، حتى مدّ أحدهم يده وأطفأه.',
    body: 'Aurelia\'s sky was one great lantern, until someone reached up and put it out.' },
  { stage: 1, titleAr: 'جذور النور', title: 'Roots of Light',
    bodyAr: 'في غابة التوهج تعلّم النور أن ينمو كالشجر، فصارت الأزهار مصابيح.',
    body: 'In the Glowwood, light learned to grow like trees, and blossoms became lamps.' },
  { stage: 2, titleAr: 'الماء الذي يتذكر', title: 'Water That Remembers',
    bodyAr: 'صهريج المدينة يحتفظ بانعكاس السماء القديمة في أعماقه.',
    body: 'The city cistern still holds the old sky\'s reflection in its depths.' },
  { stage: 3, titleAr: 'الجوقة الصامتة', title: 'The Silent Choir',
    bodyAr: 'أجراس البرج لم تصمت حزنًا؛ بل تنتظر من يقرعها بالنور.',
    body: 'The tower bells are not silent with grief; they wait to be rung with light.' },
  { stage: 4, titleAr: 'التاج المطفأ', title: 'The Unlit Crown',
    bodyAr: 'من سرق النور الأول لم يطفئه؛ بل حبسه في صدره خوفًا من الفجر.',
    body: 'Whoever stole the First Light did not quench it — he caged it in his chest, fearing dawn.' },
  // Region lore unlocks by clearing each region's fourth stage (guardian).
  { stage: 8, titleAr: 'جذور الصمت', title: 'Roots of Silence',
    bodyAr: 'الغابة المنسية لا تنسى؛ هي فقط تنتظر من يصغي. حارس الجذور كان أول من سمع الجمرة.',
    body: 'The Forgotten Forest does not forget; it waits for a listener. The Root Guardian heard the Ember first.' },
  { stage: 16, titleAr: 'نهر الشوك', title: 'River of Thorns',
    bodyAr: 'الأرض القرمزية شربت ضوء الغروب قرنًا كاملًا، فصار عرشها يطلب المزيد.',
    body: 'The Crimson Land drank sunset light for a century, until its throne demanded more.' },
  { stage: 24, titleAr: 'الكتاب الأخير', title: 'The Last Book',
    bodyAr: 'في المكتبة الملعونة كتابٌ واحد لم يُكتب بعد؛ صفحاته تُكتب بخطوات من يقرأه.',
    body: 'In the Cursed Library one book is still unwritten; its pages are written by the reader’s steps.' },
  { stage: 32, titleAr: 'سراديب القلعة', title: 'Castle Vaults',
    bodyAr: 'القلعة القديمة حبست ولائمها وحصاراتها في الحجارة، وحارس العرش ما زال ينتظر الملك.',
    body: 'The Old Castle sealed its feasts and sieges in stone; the Throne Guardian still waits for a king.' },
  { stage: 40, titleAr: 'نور الهاوية', title: 'Light of the Abyss',
    bodyAr: 'في الأعماق السحيقة وُلد نورٌ من العتمة نفسها، فخافه الظل وسمّاه أسود.',
    body: 'In the Deep Abyss a light was born from darkness itself; shadow feared it and called it black.' },
  { stage: 52, titleAr: 'التاج المكسور', title: 'The Broken Crown',
    bodyAr: 'الإمبراطورية انقسمت لأن تاجها لم يحتمل نورًا واحدًا؛ فحملته الجمرة قطعةً قطعة.',
    body: 'The Empire broke because its crown could not bear one light; the Ember carried it piece by piece.' },
];

const CREDIT_LINES = [
  { t: 'LUMENFALL', s: 'Echoes of Aurelia' },
  { t: '', s: '' },
  { t: 'A complete, procedurally-authored 2D', s: 'light-management action platformer.' },
  { t: '', s: '' },
  { t: 'Design · Code · Art · Sound', s: 'Built from scratch with zero third-party assets:' },
  { t: 'every sprite is vector-drawn at runtime', s: 'and every note is synthesised in the browser.' },
  { t: '', s: '' },
  { t: 'Lead Game Design', s: 'The Lumenfall Studio' },
  { t: 'Gameplay & Systems', s: 'Vanilla ES modules · HTML5 Canvas' },
  { t: 'Art Direction', s: 'Procedural vector renderer' },
  { t: 'Audio Direction', s: 'Adaptive WebAudio synthesis' },
  { t: 'QA & Optimisation', s: 'Node test harness + runtime smoke tests' },
  { t: '', s: '' },
  { t: 'Thank you for carrying the Ember.', s: '' },
];

export class MenuScene {
  constructor(game) {
    this.game = game;
    this.ctx = game.ctx;
    this.input = game.input;
    this.audio = game.audio;
    this.save = game.save;

    this.t = 0;
    this.screen = 'main';

    this.biomeId = 'spire';
    this.backdrop = new Backdrop(this.biomeId, { seed: 90210, worldWidth: 5200 });
    this.bgCam = { x: 0, y: 0, zoom: 1, viewW: VW, viewH: VH };
    this.bgFade = 1;
    this.particles = new Particles();
    this.screenCam = { visibleRect: (pad = 0) => ({ x: -pad, y: -pad, w: VW + pad * 2, h: VH + pad * 2 }) };

    this.nav = new NavList({
      x: 196, y: 150, w: 248, rowH: 22, gap: 3,
      onMove: (row) => this._onRowFocus(row),
    });

    this.wipe = new Wipe();       // in-scene transitions
    this.capture = null;          // { action } while awaiting a new key
    this.toast = null;
    this.intro = null;            // cinematic state
    this.creditsScroll = 0;
    this.lastScreen = 'main';
    this.screenT = 0;             // seconds since screen entry (transitions)

    /* ---- expanded screens state ---- */
    this.loading = new LoadingScreen();
    this._loadingLaunch = null;   // { index, checkpoint, t, dur }
    this.worldMap = new WorldMapView({
      onSelect: (node) => this._onMapSelect(node),
      onLaunch: (node) => this._onMapLaunch(node),
      onLocked: () => { this.audio.playSfx('ui_error', { vol: 0.45 }); this._toast(this.tr('lockedPrior')); },
    });
    this.skillSel = { tree: 0, node: 0 };
    this.skinSel = 0;
    // هياكل رسم ثابتة حتى تستمر فيزياء العباءة/الشعر بين الإطارات
    const heroStub = () => ({
      x: 0, y: 0, vx: 0, vy: 0, facing: 1, state: 'idle', stateTime: 0,
      animPhase: 0, ember01: 0.85, hurtFlash: 0, mode: 'lumen',
      wallDir: 0, onGround: true,
    });
    this._heroStub = heroStub();
    this._skinPreviewStub = heroStub();
    this._skinCardStubs = Array.from({ length: 12 }, heroStub);
    this.bestiarySel = 0;
    this.inventorySel = 0;
    this.questSel = 0;
    this._pointerQueue = [];
    // Optional data from sibling modules (bestiary-data / regions / abilities).
    // Null = use built-in fallbacks; see setExternalData().
    this.external = { bestiary: null, regions: null, abilities: null, inventory: null, quests: null };
    if (game.externalData) this.setExternalData(game.externalData);
    this._attachPointer();
    this._loadExternalModules();
  }

  /**
   * Coordinator data injection. Any subset may be supplied; unrecognised
   * shapes are ignored and the built-in fallback keeps the screen working.
   *   setExternalData({ bestiary, regions, abilities, inventory, quests })
   * Shapes are documented on the _normalise* methods below. Optional
   * callbacks may also be set as properties: onLaunchStage(index, checkpoint),
   * onSkillPurchase(node) -> bool, onEquipItem(item, equipped) -> bool.
   */
  setExternalData(data = {}) {
    for (const k of ['bestiary', 'regions', 'abilities', 'inventory', 'quests']) {
      if (data[k] != null) this.external[k] = data[k];
    }
    if (this.screen === 'map') this._refreshWorldMap();
    return this;
  }

  /** Lazily import sibling data modules; absence is a normal state. */
  _loadExternalModules() {
    const load = async (path, key) => {
      try {
        // HEAD-probe first so a not-yet-built module stays silent in the
        // console instead of logging a failed dynamic import.
        if (typeof fetch === 'function' && typeof location !== 'undefined'
            && /^https?:$/.test(location.protocol)) {
          const res = await fetch(new URL(path, import.meta.url), { method: 'HEAD' });
          if (!res.ok) return;
        }
        const mod = await import(path);
        if (mod && !this.external[key]) this.setExternalData({ [key]: mod });
      } catch { /* module not built yet — fallback stays */ }
    };
    load('../entities/bestiary-data.js', 'bestiary');
    load('../world/regions.js', 'regions');
    load('../core/abilities.js', 'abilities');
  }

  /* Pointer (mouse + touch) for menus. Guarded: headless stubs have no DOM. */
  _attachPointer() {
    const canvas = this.game.canvas;
    if (!canvas || typeof canvas.addEventListener !== 'function') return;
    const toVirtual = (e) => {
      const r = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: VW, height: VH };
      return {
        x: ((e.clientX - r.left) / Math.max(1, r.width)) * VW,
        y: ((e.clientY - r.top) / Math.max(1, r.height)) * VH,
        id: e.pointerId ?? 1,
      };
    };
    canvas.addEventListener('pointerdown', (e) => this._pointerQueue.push({ type: 'down', ...toVirtual(e) }));
    canvas.addEventListener('pointermove', (e) => this._pointerQueue.push({ type: 'move', ...toVirtual(e), buttons: e.buttons }));
    canvas.addEventListener('pointerup', (e) => this._pointerQueue.push({ type: 'up', ...toVirtual(e) }));
    canvas.addEventListener('pointercancel', (e) => this._pointerQueue.push({ type: 'up', ...toVirtual(e) }));
    canvas.addEventListener('wheel', (e) => {
      if (this.screen === 'map') e.preventDefault();
      this._pointerQueue.push({ type: 'wheel', ...toVirtual(e), deltaY: e.deltaY });
    }, { passive: false });
  }

  /** Called once by the boot sequence to avoid a first-frame hitch. */
  prewarm() {
    this.backdrop.update(1 / 60, this.bgCam);
  }

  /* ================================================================== enter */
  enter(params = {}) {
    const screen = params.screen || 'main';
    if (params.loading) this.showLoading(params.loading);
    this.audio.playTheme('menu', { fade: 0.7 });
    this.audio.setIntensity(0.35);
    this.audio.stopAmbience();
    this._setScreen(screen);
    this.t = 0;
    this.bgFade = 1;
  }

  exit() { /* menu music is swapped by the incoming scene */ }

  /* ================================================================ screen */
  _setScreen(name) {
    this.lastScreen = this.screen;
    this.screen = name;
    this.creditsScroll = 0;
    this.screenT = 0;

    if (name === 'map') { this._refreshWorldMap(); const sel = this.worldMap.selected; this._setBiome(sel?.biome || LEVELS[0].biome); }
    else if (name === 'achievements' || name === 'bestiary') this._setBiome('glow');
    else if (name === 'credits' || name === 'quests') this._setBiome('tower');
    else if (name === 'skills') this._setBiome('cistern');
    else if (name === 'inventory') this._setBiome('ashen');
    else if (name === 'skins') {
      this._setBiome('tower');
      if (typeof this.save.syncSkinUnlocks === 'function') this.save.syncSkinUnlocks();
      const eq = this._skinEntries().findIndex((e) => e.equipped);
      if (eq >= 0) this.skinSel = eq;
    }
    else if (name === 'victory') this._setBiome('spire');
    else this._setBiome('spire');

    this._layout();
    this._buildRows();
  }

  _goto(name) {
    if (name === this.screen) return;
    this.audio.playSfx('ui_click', { vol: 0.55 });
    this._setScreen(name);
  }

  _layout() {
    const n = this.nav;
    switch (this.screen) {
      case 'main': {
        // Menu column sits opposite the hero (right in RTL, left in LTR).
        const rtl = isArabic(this.lang);
        n.x = rtl ? 352 : 40; n.w = 248; n.y = 108; n.rowH = 19; n.gap = 1.5; break;
      }
      case 'map': n.x = 96; n.w = 288; n.y = 104; n.rowH = 24; n.gap = 4; break;
      case 'settings': n.x = 150; n.w = 340; n.y = 68; n.rowH = 15; n.gap = 1; break;
      case 'audio': n.x = 150; n.w = 340; n.y = 140; n.rowH = 24; n.gap = 4; break;
      case 'mobile': n.x = 116; n.w = 408; n.y = 64; n.rowH = 21; n.gap = 2; break;
      case 'controls': n.x = 130; n.w = 380; n.y = 56; n.rowH = 18; n.gap = 1; break;
      case 'achievements': n.x = 96; n.w = 300; n.y = 96; n.rowH = 20; n.gap = 2; break;
      case 'victory': n.x = 200; n.w = 240; n.y = 226; n.rowH = 24; n.gap = 3; break;
      default: n.x = 196; n.w = 248; n.y = 150; n.rowH = 24; n.gap = 3; break;
    }
  }

  get lang() { return this.save.settings.language || 'ar'; }
  tr(key, vars) { return t(this.lang, key, vars); }
  /** Local string for the expanded screens (see L table above). */
  L(key) { return (L[this.lang] || L.en)[key] ?? L.en[key] ?? key; }
  _pick(obj, arKey, enKey) { return isArabic(this.lang) ? (obj[arKey] ?? obj[enKey] ?? '') : (obj[enKey] ?? obj[arKey] ?? ''); }

  _buildRows() {
    this.nav.rtl = isArabic(this.lang);
    let rows;
    switch (this.screen) {
      case 'main': rows = this._mainRows(); break;
      case 'map': rows = []; break; // world map view owns navigation
      case 'settings': rows = this._settingsRows(); break;
      case 'audio': rows = this._audioRows(); break;
      case 'mobile': rows = this._mobileRows(); break;
      case 'controls': rows = this._controlsRows(); break;
      case 'achievements': rows = this._achievementRows(); break;
      case 'loadouts': rows = this._loadoutRows(); break;
      case 'victory': rows = this._victoryRows(); break;
      // Custom-drawn screens own their navigation (see update()).
      case 'skills': case 'bestiary': case 'inventory': case 'quests': case 'skins': rows = []; break;
      default: rows = [{ label: 'Back', onConfirm: () => this._goto('main') }];
    }
    this.nav.setRows(rows, false);
    this._onRowFocus(this.nav.current);
  }

  /* ----------------------------------------------------------------- rows */
  _backRow(to = 'main', label = null) {
    label = label ?? this.tr('back');
    return { label, onConfirm: () => this._goto(to) };
  }

  _mainRows() {
    const p = this.save.progress;
    const ck = p.checkpoint;
    const rows = [];

    const contValue = ck ? (getLevelById(ck.stageId) ? `${this.tr('stage')} ${getLevelById(ck.stageId).index + 1}` : this.tr('resume')) : this.tr('none');
    rows.push({
      label: this.tr('continue'), icon: 'play', big: true,
      disabled: !this.save.hasContinue(),
      value: contValue,
      onConfirm: () => this._continue(),
    });
    rows.push({ label: this.tr('newGame'), icon: 'new', onConfirm: () => this._newGame() });
    if (p.gameCompleted) {
      rows.push({
        label: `${this.tr('ngPlus')}${p.ngPlus ? ` ${p.ngPlus + 1}` : ''}`, icon: 'star',
        value: this.tr('ngPlusSub'), onConfirm: () => this._startNgPlus(),
      });
    }
    rows.push({
      label: this.L('worldMap'), icon: 'map',
      value: `${p.clearedStages.length}/${LEVELS.length}`,
      onConfirm: () => this._goto('map'),
    });
    rows.push({ label: this.L('skills'), icon: 'sword', onConfirm: () => this._goto('skills') });
    rows.push({ label: this.L('bestiary'), icon: 'book', value: `${this._bestiaryEntries().filter((e) => e.discovered).length}/${this._bestiaryEntries().length}`, onConfirm: () => this._goto('bestiary') });
    rows.push({ label: this.L('inventory'), icon: 'bag', onConfirm: () => this._goto('inventory') });
    rows.push({ label: this.L('quests'), icon: 'scroll', onConfirm: () => this._goto('quests') });
    rows.push({
      label: this.L('skins'), icon: 'star',
      value: typeof this.save.selectedSkin === 'function' ? this.save.selectedSkin().nameAr : '',
      onConfirm: () => this._goto('skins'),
    });
    rows.push({ label: 'مجموعات التجهيز', icon: 'bag', value: '٣ خانات · تركيبات قدرات', onConfirm: () => this._goto('loadouts') });
    rows.push({ label: this.tr('achievements'), icon: 'star', value: `${this.save.earnedCount()}/${ACHIEVEMENTS.length}`, onConfirm: () => this._goto('achievements') });
    rows.push({ label: this.tr('settings'), icon: 'gear', onConfirm: () => this._goto('settings') });
    rows.push({ label: this.tr('credits'), icon: 'scroll', onConfirm: () => this._goto('credits') });
    return rows;
  }

  _loadoutRows() {
    const prog = this.save.progress;
    const ctx = { abilities: prog.abilities || [], clearedStages: prog.clearedStages || [], inventory: prog.inventory?.items || {} };
    const rows = [];
    for (const view of listLoadoutViews(prog.loadouts, ctx)) {
      const syn = (view.synergySummaryAr || []).join(' · ');
      rows.push({
        label: `${view.isActive ? '● ' : ''}${view.nameAr}`,
        value: syn || `${(view.abilities || []).length} قدرة`,
        onConfirm: () => {
          const r = applyLoadout(prog.loadouts, view.id, ctx);
          if (typeof this.save.setLoadouts === 'function') this.save.setLoadouts(r.state);
          for (const [slot, item] of Object.entries(r.plan?.equipment || {})) {
            if (item && typeof this.save.equip === 'function') this.save.equip(slot, item);
          }
          this._goto('loadouts');
        },
      });
      rows.push({
        label: `حفظ الحالي في: ${view.nameAr}`,
        onConfirm: () => {
          const r = saveLoadout(prog.loadouts, view.id, captureLoadout(prog), ctx);
          if (typeof this.save.setLoadouts === 'function') this.save.setLoadouts(r.state);
          this._goto('loadouts');
        },
      });
    }
    rows.push(this._backRow());
    return rows;
  }

  _mapRows() {
    const rows = LEVELS.map((l, i) => {
      const unlocked = this.save.isStageUnlocked(i);
      const cleared = this.save.progress.clearedStages.includes(l.id);
      const best = this.save.progress.bestTime[l.id];
      const value = !unlocked ? this.tr('locked') : cleared ? (best ? formatTime(best) : this.tr('cleared')) : '—';
      return {
        label: `${padNum(i + 1, 2)}   ${isArabic(this.lang) && STAGE_AR[l.id] ? STAGE_AR[l.id].name : l.name}`,
        value,
        hint: unlocked ? l.subtitle : null,
        disabled: !unlocked,
        _stage: i,
        onConfirm: () => { if (unlocked) this._launch(i, -1); },
      };
    });
    rows.push(this._backRow('main'));
    return rows;
  }

  _settingsRows() {
    const self = this;
    return [
      { label: this.tr('language'), get value() { return self.lang === 'ar' ? 'العربية' : 'English'; },
        onLeft: () => this._toggleLanguage(), onRight: () => this._toggleLanguage(),
        onConfirm: () => this._toggleLanguage() },
      this._numRow(this.tr('screenShake'), 'shake', 0.1),
      this._toggleRow(this.tr('flashes'), 'flashes'),
      this._toggleRow(this.tr('damageNumbers'), 'damageNumbers'),
      this._toggleRow(this.tr('scanlines'), 'scanlines'),
      this._enumRow(this.tr('bloomQuality'), 'bloomQuality', [this.tr('bloomOff'), this.tr('bloomLow'), this.tr('bloomFull')]),
      this._toggleRow(this.tr('assistMode'), 'assistMode'),
      this._enumRow(this.tr('difficulty'), 'difficulty', [this.tr('diffStory'), this.tr('diffNormal'), this.tr('diffHard'), this.lang === 'ar' ? 'كابوس' : 'Nightmare']),
      this._toggleRow(this.tr('aimAssist'), 'aimAssist'),
      { label: this.tr('dodgeWindow'), get value() { return `${Math.round(self.save.settings.dodgeWindow * 100)}%`; }, onLeft: () => this._adjustDodgeWindow(-0.1), onRight: () => this._adjustDodgeWindow(0.1) },
      this._toggleRow(this.tr('reducedFlashes'), 'reducedFlashes'),
      this._numRow(this.tr('textScale'), 'textScale', 0.1),
      this._toggleRow(this.tr('highContrast'), 'highContrast'),
      this._toggleRow(this.tr('showFps'), 'showFps'),
      { label: this.tr('mobileControls'), onConfirm: () => this._goto('mobile') },
      { label: this.tr('fullscreen'), value: '⤢', onConfirm: () => this._toggleFullscreen() },
      { label: this.tr('audioSettings'), onConfirm: () => this._goto('audio') },
      { label: this.tr('controls'), onConfirm: () => this._goto('controls') },
      this._backRow('main'),
    ];
  }

  _mobileRows() {
    return [
      this._toggleRow(this.tr('enableTouch'), 'mobileControls'),
      this._enumRow(this.tr('buttonSize'), 'mobileButtonSize', [this.tr('sizeSmall'), this.tr('sizeMedium'), this.tr('sizeLarge')]),
      this._numRow(this.tr('buttonOpacity'), 'mobileOpacity', 0.05),
      this._numRow(this.tr('joystickSensitivity'), 'joystickSensitivity', 0.1),
      this._toggleRow(this.tr('leftHanded'), 'mobileLeftHanded'),
      this._toggleRow(this.tr('customizePositions'), 'mobileCustomize'),
      this._toggleRow(this.tr('hideWithGamepad'), 'hideTouchWithGamepad'),
      this._backRow('settings'),
    ];
  }

  _audioRows() {
    return [
      this._numRow(this.tr('masterVolume'), 'master', 0.1),
      this._numRow(this.tr('music'), 'music', 0.1),
      this._numRow(this.tr('soundEffects'), 'sfx', 0.1),
      this._numRow(this.tr('ambience'), 'ambient', 0.1),
      { label: this.tr('testTone'), onConfirm: () => { this.audio.playSfx('unlock', { vol: 0.9 }); } },
      this._backRow('settings'),
    ];
  }

  _controlsRows() {
    const rows = ACTIONS.map((a) => ({
      label: a === 'DASH' ? 'DASH (unlock in later stages)' : a === 'ATTACK' ? 'ATTACK (mouse / keyboard)' : a.startsWith('ITEM') ? `${isArabic(this.lang) ? 'عنصر' : 'ITEM'} ${a.slice(4)}` : a,
      value: HUMAN_KEY(this.input.bindings[a][0]),
      hint: this.input.bindings[a].map(HUMAN_KEY).join('  /  '),
      onConfirm: () => this._beginCapture(a),
    }));
    rows.push({
      label: this.tr('resetDefaults'),
      onConfirm: () => {
        this.input.resetBindings();
        this._persistBindings();
        this.audio.playSfx('ui_click', { vol: 0.7 });
        this._toast(this.tr('bindingsReset'));
        this._buildRows();
      },
    });
    rows.push({ label: this.tr('back'), onConfirm: () => { this._persistBindings(); this._goto('settings'); } });
    return rows;
  }

  _achievementRows() {
    const rows = ACHIEVEMENTS.map((ach) => {
      const earned = this.save.isEarned(ach.id);
      const hidden = ach.hidden && !earned;
      return {
        label: hidden ? '???' : ach.name,
        value: earned ? '✓' : '—',
        hint: hidden ? this.tr('hiddenAchievement') : ach.desc,
        _ach: ach,
        onConfirm: () => { if (earned) this.audio.playSfx('achievement', { vol: 0.5 }); else this.audio.playSfx('ui_error', { vol: 0.4 }); },
      };
    });
    rows.push(this._backRow('main'));
    return rows;
  }

  _victoryRows() {
    return [
      { label: this.tr('ngPlus'), value: this.tr('ngPlusSub'), onConfirm: () => this._startNgPlus() },
      { label: this.tr('freePlay'), onConfirm: () => this._goto('map') },
      { label: this.tr('achievements'), onConfirm: () => this._goto('achievements') },
      { label: this.tr('credits'), onConfirm: () => this._goto('credits') },
      { label: this.tr('returnToMenu'), onConfirm: () => this._goto('main') },
    ];
  }

  /* ------------------------------------------------------------- row kinds */
  _numRow(label, key, step = 0.1) {
    const self = this;
    return {
      label,
      get value() { return String(Math.round(self.save.settings[key] * 100)); },
      onLeft() { self._nudge(key, -step); },
      onRight() { self._nudge(key, step); },
    };
  }

  _toggleRow(label, key) {
    const self = this;
    return {
      label,
      get value() { return self.save.settings[key] ? self.tr('on') : self.tr('off'); },
      onLeft() { self._toggleVal(key); },
      onRight() { self._toggleVal(key); },
      onConfirm() { self._toggleVal(key); },
    };
  }

  _enumRow(label, key, options) {
    const self = this;
    return {
      label,
      get value() { return options[clamp(Math.round(self.save.settings[key]), 0, options.length - 1)]; },
      onLeft() { self._cycle(key, -1, options.length); },
      onRight() { self._cycle(key, 1, options.length); },
    };
  }

  _toggleLanguage() {
    this.save.setSetting('language', this.lang === 'ar' ? 'en' : 'ar');
    this.audio.playSfx('ui_move', { vol: 0.5 });
    this._layout();
    this._buildRows();
  }

  _adjustDodgeWindow(d) {
    const v = clamp(Math.round((this.save.settings.dodgeWindow + d) * 10) / 10, 0.5, 1.5);
    this.save.setSetting('dodgeWindow', v);
    this.audio.playSfx('ui_move', { vol: 0.35, throttle: 45 });
  }

  _nudge(key, d) {
    const [lo, hi] = key === 'textScale' ? [0.85, 1.4] : [0, 1];
    const v = clamp(Math.round((this.save.settings[key] + d) * 100) / 100, lo, hi);
    this.save.setSetting(key, v);
    if (key === 'music' || key === 'sfx' || key === 'ambient' || key === 'master') this.audio.setVolume(key, v);
    if (key === 'shake') this.audio.playSfx('hit', { vol: 0.4 });
    else this.audio.playSfx('ui_move', { vol: 0.35, throttle: 45 });
  }

  _toggleVal(key) {
    this.save.setSetting(key, !this.save.settings[key]);
    this.audio.playSfx('ui_move', { vol: 0.5 });
    if (key === 'assistMode') this._toast(this.save.settings.assistMode ? this.tr('assistOn') : this.tr('assistOff'));
  }

  _cycle(key, d, n) {
    const v = ((Math.round(this.save.settings[key]) + d) % n + n) % n;
    this.save.setSetting(key, v);
    this.audio.playSfx('ui_move', { vol: 0.5 });
  }

  _toggleFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        const req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) req.call(el);
        this.save.setSetting('fullscreen', true);
      } else {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document);
        this.save.setSetting('fullscreen', false);
      }
      this.audio.playSfx('ui_click', { vol: 0.6 });
    } catch {
      this._toast(this.tr('fullscreenUnavailable'));
    }
  }

  /* ------------------------------------------------------------- bindings */
  _beginCapture(action) {
    this.capture = { action };
    this.audio.playSfx('ui_click', { vol: 0.6 });
    this.input.beginCapture(action, (code, act, cancelled) => {
      if (!cancelled && code) {
        this.input.bindings[act] = [code];
        this._persistBindings();
        this.audio.playSfx('ui_click', { vol: 0.7 });
        this._toast(`${act} → ${HUMAN_KEY(code)}`);
      }
      this.capture = null;
      this._buildRows();
    });
  }

  _persistBindings() {
    this.save.setSetting('bindings', this.input.serialise());
  }

  /* ==================================================== external data */
  /**
   * Accepted shapes from sibling modules (all optional, defensive):
   *  bestiary-data.js: export BESTIARY | BESTIARY_ENTRIES | ENEMIES | default =
   *    [{ id, kind?, bossId?, name, nameAr, desc, descAr, hp, dmg,
   *       weakness, weaknessAr, habitat, habitatAr, stage?, discovered? }]
   *  regions.js: see normalizeRegions() in worldmap.js.
   *  abilities.js: export SKILL_TREES | SKILLS | ABILITY_TREES | default =
   *    [{ id, name?, nameAr?, icon?, color?, nodes: [{ id, name, nameAr,
   *       desc, descAr, cost?, icon?, requires?: [nodeId], abilityId? }] }]
   *    or a flat node list with a `tree`/`path` field per node.
   * Save-side optional fields read when present:
   *  progress.skills [ids], progress.skillPoints, progress.bestiary /
   *  progress.discoveredEnemies [ids|{id:true}], progress.killsByKind {id:n},
   *  progress.inventory [{id,slot,...}] , progress.equipped {slot:itemId},
   *  progress.quests [{id,title,titleAr,desc,descAr,progress,goal,done}]
   */

  _stageLabel(level) {
    return isArabic(this.lang) && STAGE_AR[level.id] ? STAGE_AR[level.id].name : level.name;
  }

  _mapContext() {
    const ck = this.save.progress.checkpoint;
    return {
      lang: this.lang,
      label: (l) => this._stageLabel(l),
      sub: (l) => l.subtitle || '',
      isUnlocked: (i) => this.save.isStageUnlocked(i),
      isCleared: (l) => this.save.progress.clearedStages.includes(l.id),
      hasAbility: (id) => this.save.hasAbility(id),
      abilityLabel: (id) => {
        const a = ABILITIES.find((x) => x.id === id);
        return isArabic(this.lang) ? (this._abilityAr(id) || a?.name || id) : (a?.name || id);
      },
      bossLabel: (l) => this._bossName(l?.bossId),
      checkpointLabel: this.L('checkpoint'),
      lockedLabel: this.tr('lockedPrior'),
      checkpointStageId: ck?.stageId || null,
      checkpointIndex: ck?.index ?? -1,
      levelById: (id) => getLevelById(id),
    };
  }

  _abilityAr(id) {
    return { bolt: 'طلقة الجمرة', dash: 'اندفاع الفراغ', wings: 'القفزة المزدوجة', nova: 'انفجار النور', glide: 'انزلاق الجمرة' }[id] || null;
  }

  _bossName(bossId) {
    const names = {
      warden: ['الحارس الأجوف', 'Hollow Warden'],
      bellwright: ['صانع الأجراس', 'The Bellwright'],
      aurel: ['أوريل، التاج المطفأ', 'Aurel, the Unlit Crown'],
    };
    const n = names[bossId];
    return n ? (isArabic(this.lang) ? n[0] : n[1]) : this.L('boss');
  }

  _refreshWorldMap() {
    const ctx = this._mapContext();
    const base = nodesFromLevels(LEVELS, ctx);
    const fromRegions = this.external.regions
      ? normalizeRegions(this.external.regions, { ...ctx, regionStageBase: 5 })
      : null;
    if (!fromRegions) { this.worldMap.setData(base); return; }
    // Expansion regions continue the journey east of the hand-authored chain.
    const offsetX = 980;
    for (const n of fromRegions.nodes) n.x += offsetX;
    const lastStage = base.nodes.filter((n) => n.kind === 'stage').pop();
    const firstRegion = fromRegions.nodes[0];
    const links = [...base.links, ...fromRegions.links];
    if (lastStage && firstRegion) links.push({ from: lastStage.id, to: firstRegion.id, state: firstRegion.state });
    this.worldMap.setData({
      nodes: [...base.nodes, ...fromRegions.nodes],
      links,
      objectiveId: base.objectiveId,
    });
  }

  _onMapSelect(node) {
    if (node.biome) this._setBiome(node.biome);
    this.audio.playSfx('ui_move', { vol: 0.35, throttle: 40 });
  }

  _onMapLaunch(node) {
    if (node.stageIndex == null) return;
    if (node.stageIndex >= LEVELS.length) {
      // Region stage not yet wired into LEVELS by the coordinator.
      this.audio.playSfx('ui_error', { vol: 0.45 });
      this._toast(this.L('comingSoon'));
      return;
    }
    this.audio.playSfx('ui_click', { vol: 0.6 });
    this.launchWithLoading(node.stageIndex, node.checkpoint ?? -1, {
      title: node.label || this._stageLabel(LEVELS[node.stageIndex]),
    });
  }

  /* ------------------------------------------------------------ skills */
  _skillState() {
    const p = this.save.progress;
    // Canonical shape (save.js v4): progress.skills = {points, spent, unlocked}.
    // Grant any progress-owed points first so the balance is always real.
    if (typeof this.save.awardProgressSkillPoints === 'function') {
      this.save.awardProgressSkillPoints();
    }
    if (p.skills && !Array.isArray(p.skills) && Array.isArray(p.skills.unlocked)) {
      return p.skills;
    }
    // Legacy shapes from before unification (migrated on next save load).
    if (p.skillState && Array.isArray(p.skillState.unlocked)) return p.skillState;
    return { points: 0, spent: 0, unlocked: Array.isArray(p.skills) ? p.skills.slice() : [] };
  }

  _skillTrees() {
    const ext = this._normaliseSkillTrees(this.external.abilities);
    const trees = ext || SKILL_TREES_FALLBACK;
    const usePoints = !!ext && Array.isArray(this.external.abilities?.SKILL_NODES);
    const state = this._skillState();
    const balance = usePoints ? state.points : this.save.progress.motes;
    this._skillCurrency = {
      amount: balance, usePoints,
      unit: usePoints ? this.L('skillPoints') : this.L('motesUnit'),
    };
    const ownedIds = new Set([...state.unlocked]);
    return trees.map((tree) => ({
      ...tree,
      label: tree.id === 'warrior' ? this.L('warrior')
        : tree.id === 'shadow' ? this.L('shadow')
        : tree.id === 'survivor' ? this.L('survivor')
        : this._pick(tree, 'nameAr', 'name') || tree.id,
      nodes: (tree.nodes || []).map((node) => {
        const owned = ownedIds.has(node.id)
          || (node.abilityId ? this.save.hasAbility(node.abilityId) : false)
          || node.owned === true;
        const reqMet = (node.requires || []).every((r) =>
          ownedIds.has(r) || trees.some((t2) => (t2.nodes || []).some((n2) =>
            n2.id === r && n2.abilityId && this.save.hasAbility(n2.abilityId))));
        const cost = node.cost ?? 0;
        const state = owned ? 'owned' : !reqMet ? 'locked'
          : balance >= cost ? 'buyable' : 'unaffordable';
        return { ...node, cost, owned, reqMet, state, label: this._pick(node, 'nameAr', 'name') || node.id, descText: this._pick(node, 'descAr', 'desc') };
      }),
    }));
  }

  _normaliseSkillTrees(raw) {
    if (!raw) return null;
    const list = Array.isArray(raw) ? raw
      : raw.SKILL_TREES || raw.SKILLS || raw.ABILITY_TREES || raw.TREES || raw.default || null;
    // abilities.js shape: SKILL_NODES flat list with `path`, SKILL_PATHS labels.
    const flat = raw.SKILL_NODES || (Array.isArray(list) && list[0]?.path ? list : null);
    if (Array.isArray(flat) && flat.length && flat.every((n) => n && n.id && n.path)) {
      const paths = raw.SKILL_PATHS || {};
      const meta = {
        warrior: { icon: 'sword', color: '#ffb347' },
        shadow: { icon: 'shadow', color: '#c9a6ff' },
        survivor: { icon: 'leaf', color: '#7ef0b0' },
      };
      const byPath = new Map();
      for (const n of flat) {
        if (!byPath.has(n.path)) {
          byPath.set(n.path, {
            id: n.path, nameAr: paths[n.path]?.nameAr, name: paths[n.path]?.name,
            icon: meta[n.path]?.icon || 'star', color: meta[n.path]?.color || UI.ember, nodes: [],
          });
        }
        byPath.get(n.path).nodes.push({
          ...n, abilityId: null, grantsAbility: n.grantsAbility || null,
          icon: meta[n.path]?.icon || 'star',
        });
      }
      return [...byPath.values()];
    }
    if (!Array.isArray(list) || !list.length) return null;
    if (list.every((t) => t && Array.isArray(t.nodes))) {
      return list.map((t) => ({
        id: t.id || 'tree', icon: t.icon || 'star', color: t.color || UI.ember,
        name: t.name, nameAr: t.nameAr,
        nodes: t.nodes.filter((n) => n && n.id).map((n) => ({ ...n })),
      })).filter((t) => t.nodes.length);
    }
    if (list.every((n) => n && n.id && (n.tree || n.path))) {
      const byTree = new Map();
      for (const n of list) {
        const id = n.tree || n.path;
        if (!byTree.has(id)) byTree.set(id, { id, icon: 'star', color: UI.ember, nodes: [] });
        byTree.get(id).nodes.push({ ...n });
      }
      return [...byTree.values()];
    }
    return null; // e.g. a gameplay abilities list — not a skill tree
  }

  _buySkill(node) {
    if (!node || node.state === 'owned') { this.audio.playSfx('ui_click', { vol: 0.4 }); return; }
    if (node.state === 'locked') { this.audio.playSfx('ui_error', { vol: 0.45 }); this._toast(this.L('needPrev')); return; }
    if (node.state === 'unaffordable') { this.audio.playSfx('ui_error', { vol: 0.45 }); this._toast(this.L('needMotes')); return; }
    const hook = this.onSkillPurchase || this.game.onSkillPurchase;
    const ext = this.external.abilities;
    if (typeof hook !== 'function' && typeof this.save.buySkillNode === 'function'
        && ext && Array.isArray(ext.SKILL_NODES)) {
      // Canonical path: save owns points/unlocked and grants the ability,
      // so the purchase is immediately real in gameplay (abilityLevels).
      const result = this.save.buySkillNode(node.id);
      if (!result.ok) { this.audio.playSfx('ui_error', { vol: 0.45 }); return; }
    } else if (typeof hook === 'function') {
      if (hook(node) === false) { this.audio.playSfx('ui_error', { vol: 0.45 }); return; }
    } else {
      const p = this.save.progress;
      p.motes = Math.max(0, p.motes - node.cost);
      if (!p.skills || Array.isArray(p.skills)) {
        p.skills = { points: 0, spent: 0, unlocked: Array.isArray(p.skills) ? p.skills : [] };
      }
      if (!p.skills.unlocked.includes(node.id)) p.skills.unlocked.push(node.id);
      if (node.abilityId && typeof this.save.unlockAbility === 'function') this.save.unlockAbility(node.abilityId);
      if (typeof this.save.queueSave === 'function') this.save.queueSave();
    }
    this.audio.playSfx('unlock', { vol: 0.8 });
    this._toast(`${this.L('bought')}: ${node.label}`);
  }

  /* ---------------------------------------------------------- bestiary */
  _bestiaryEntries() {
    // bestiary-data.js shape: listBestiary(progress) over 432 species,
    // progress = { seen:{id:ts}, kills:{id:n} } (progress.bestiaryProgress).
    const ext = this.external.bestiary;
    if (ext && typeof ext.listBestiary === 'function') {
      const prog = this.save.progress.bestiaryProgress || { seen: {}, kills: {} };
      const seenCount = Object.keys(prog.seen || {}).length;
      const killCount = Object.values(prog.kills || {}).reduce((a, n) => a + (Number(n) || 0), 0);
      const cacheKey = `${seenCount}|${killCount}|${this.lang}`;
      if (this._bestiaryCache?.key === cacheKey && this._bestiaryCache.src === ext) {
        return this._bestiaryCache.entries;
      }
      let entries = [];
      try {
        entries = ext.listBestiary(prog, {}).map((e) => {
          const sp = e.species || {};
          return {
            id: sp.id, kind: sp.baseKind || 'cinderling', discovered: !!e.discovered,
            label: e.discovered ? (sp.nameAr || sp.id) : this.L('unknownFoe'),
            descText: e.discovered ? (sp.descAr || '') : this.L('unknownDesc'),
            hp: sp.stats?.hp, dmg: sp.stats?.dmg, kills: e.kills ?? null,
            weaknessText: sp.weakness?.textAr || '',
            habitatText: sp.regionAr || '',
            level: sp.level, classAr: sp.classAr, elementAr: sp.elementAr,
          };
        });
      } catch { entries = []; }
      if (entries.length) {
        this._bestiaryCache = { key: cacheKey, src: ext, entries };
        return entries;
      }
    }
    const raw = this._normaliseBestiary(this.external.bestiary) || BESTIARY_FALLBACK;
    const p = this.save.progress;
    const seenRaw = p.bestiary || p.discoveredEnemies || null;
    const seen = Array.isArray(seenRaw) ? new Set(seenRaw)
      : seenRaw && typeof seenRaw === 'object' ? new Set(Object.keys(seenRaw).filter((k) => seenRaw[k]))
      : null;
    const kills = p.killsByKind || this.save.data?.stats?.killsByKind || {};
    return raw.map((e) => {
      const discovered = e.discovered === true
        || (seen ? seen.has(e.id) || seen.has(e.kind) : false)
        || (kills[e.id] > 0 || kills[e.kind] > 0)
        || (e.bossId ? (this.save.data?.stats?.bossKills?.[e.bossId] > 0
            || p.clearedStages.includes(LEVELS[e.stage ?? 0]?.id))
          : this.save.isStageUnlocked(e.stage ?? 0)
            && (this.save.data?.stats?.enemiesSlain > 0 || p.clearedStages.length > (e.stage ?? 0)));
      return {
        ...e, discovered,
        label: discovered ? (this._pick(e, 'nameAr', 'name') || e.id) : this.L('unknownFoe'),
        descText: discovered ? this._pick(e, 'descAr', 'desc') : this.L('unknownDesc'),
        weaknessText: this._pick(e, 'weaknessAr', 'weakness'),
        habitatText: this._pick(e, 'habitatAr', 'habitat'),
        kills: kills[e.id] ?? kills[e.kind] ?? null,
      };
    });
  }

  _normaliseBestiary(raw) {
    if (!raw) return null;
    const list = Array.isArray(raw) ? raw
      : raw.BESTIARY || raw.BESTIARY_ENTRIES || raw.ENEMIES || raw.CREATURES || raw.default;
    if (!Array.isArray(list) || !list.length) return null;
    const out = list.filter((e) => e && (e.id || e.kind)).map((e) => ({
      ...e, id: e.id || e.kind, kind: e.kind || e.id,
    }));
    return out.length ? out : null;
  }

  /* --------------------------------------------------------- inventory */
  _inventoryItems() {
    const p = this.save.progress;
    const ext = Array.isArray(this.external.inventory) ? this.external.inventory
      : Array.isArray(p.inventory) ? p.inventory : null;
    // Canonical equipment (save.js): {weapon, armor, trinket}; menu item
    // slots cloak/relic/charm map onto armor/trinket.
    const SLOT_MAP = { weapon: 'weapon', cloak: 'armor', armor: 'armor', relic: 'trinket', charm: 'trinket', trinket: 'trinket' };
    const eq = (p.equipment && typeof p.equipment === 'object') ? p.equipment : {};
    const legacy = (p.equipped && typeof p.equipped === 'object') ? p.equipped : {};
    const equipped = {
      weapon: eq.weapon || legacy.weapon,
      armor: eq.armor || legacy.cloak || legacy.armor,
      trinket: eq.trinket || legacy.relic || legacy.charm || legacy.trinket,
    };
    const source = ext && ext.length ? ext : ITEMS_FALLBACK;
    const equipmentItems = source.filter((i) => i && i.id).map((item) => {
      const owned = typeof item.owned === 'function' ? !!item.owned(this.save)
        : item.owned !== false;
      const slot = item.slot || 'relic';
      return {
        ...item, slot, owned,
        equipped: equipped[SLOT_MAP[slot] || slot] === item.id,
        label: this._pick(item, 'nameAr', 'name') || item.id,
        descText: this._pick(item, 'descAr', 'desc'),
        slotLabel: this.L({ weapon: 'slotWeapon', cloak: 'slotCloak', relic: 'slotRelic', charm: 'slotCharm' }[slot] || 'slotRelic'),
      };
    });
    // العناصر الاستهلاكية (أزرار 1-4 أثناء اللعب) + شظايا الآثار، بأعدادها الحقيقية.
    const counts = (p.inventory && p.inventory.items) || {};
    const consumables = CONSUMABLES.map((c) => ({
      ...c, slot: 'consumable', owned: (counts[c.id] || 0) > 0, equipped: false,
      count: counts[c.id] || 0,
      label: `${isArabic(this.lang) ? c.nameAr : c.name} ×${counts[c.id] || 0}`,
      descText: isArabic(this.lang) ? c.descAr : c.desc,
      slotLabel: this.tr('consumables'),
    }));
    const shardCount = counts['relic-shard'] || 0;
    const shards = shardCount > 0 ? [{
      id: 'relic-shard', slot: 'consumable', icon: 'key', owned: true, equipped: false,
      count: shardCount,
      label: `${isArabic(this.lang) ? 'شظية أثر' : 'Relic Shard'} ×${shardCount}`,
      descText: isArabic(this.lang) ? 'شظايا آثار المناطق التي حررتها.' : 'Shards of the region relics you freed.',
      slotLabel: this.tr('consumables'),
    }] : [];
    return [...equipmentItems, ...consumables, ...shards];
  }

  _toggleEquip(item) {
    if (!item) return;
    if (item.slot === 'consumable') {
      this.audio.playSfx('ui_click', { vol: 0.5 });
      this._toast(item.descText || item.label);
      return;
    }
    if (!item.owned) { this.audio.playSfx('ui_error', { vol: 0.45 }); this._toast(this.L('notOwned')); return; }
    const p = this.save.progress;
    const SLOT_MAP = { weapon: 'weapon', cloak: 'armor', armor: 'armor', relic: 'trinket', charm: 'trinket', trinket: 'trinket' };
    const saveSlot = SLOT_MAP[item.slot] || 'trinket';
    if (!p.equipment || typeof p.equipment !== 'object') {
      p.equipment = { weapon: null, armor: null, trinket: null };
    }
    const nowEquipped = p.equipment[saveSlot] !== item.id;
    const hook = this.onEquipItem || this.game.onEquipItem;
    if (typeof hook === 'function' && hook(item, nowEquipped) === false) {
      this.audio.playSfx('ui_error', { vol: 0.45 }); return;
    }
    // Write through the save so PlayScene equipment effects see it at once.
    if (typeof this.save.equip === 'function') this.save.equip(saveSlot, nowEquipped ? item.id : null);
    else p.equipment[saveSlot] = nowEquipped ? item.id : null;
    if (typeof this.save.queueSave === 'function') this.save.queueSave();
    this.audio.playSfx('ui_click', { vol: 0.6 });
    this._toast(`${item.label} · ${nowEquipped ? this.L('equipped') : this.L('unequip')}`);
  }

  /* ------------------------------------------------------------- quests */
  _questEntries() {
    const p = this.save.progress;
    const ext = Array.isArray(this.external.quests) ? this.external.quests
      : Array.isArray(p.quests) ? p.quests : null;
    if (ext && ext.length) {
      return ext.filter((q) => q && q.id).map((q) => ({
        id: q.id, label: this._pick(q, 'titleAr', 'title') || q.id,
        descText: this._pick(q, 'descAr', 'desc'),
        progress: q.progress ?? (q.done ? (q.goal ?? 1) : 0), goal: q.goal ?? 1,
        done: !!q.done, lore: false,
      }));
    }
    const secretsTotal = LEVELS.reduce((a, l) => a + (l.secrets || 0), 0);
    const secretsFound = Object.values(p.secretsFound || {}).reduce((a, n) => a + n, 0);
    const nextStage = LEVELS.find((l, i) => this.save.isStageUnlocked(i) && !p.clearedStages.includes(l.id));
    const stored = (p.quests && typeof p.quests === 'object' && !Array.isArray(p.quests))
      ? p.quests : {};
    const storedProgress = (id) => Number(stored[id]?.progress) || 0;
    const seenCount = Object.keys(p.bestiaryProgress?.seen || {}).length;
    const regionRelics = (p.relics || []).filter((r) => String(r).startsWith('relic-')).length;
    const quests = [
      { id: 'main', label: this.L('questMain'),
        descText: nextStage ? `${this.L('objective')}: ${this._stageLabel(nextStage)}` : this.L('questMainDesc'),
        progress: p.clearedStages.length, goal: LEVELS.length,
        done: p.clearedStages.length >= LEVELS.length, lore: false },
      { id: 'motes', label: this.L('questMotes'), descText: '',
        progress: Math.min(p.motes, 300), goal: 300, done: p.motes >= 300, lore: false },
      { id: 'secrets', label: this.L('questSecrets'), descText: '',
        progress: secretsFound, goal: Math.max(1, secretsTotal),
        done: secretsTotal > 0 && secretsFound >= secretsTotal, lore: false },
      { id: 'ach', label: this.L('questAch'), descText: '',
        progress: this.save.earnedCount(), goal: ACHIEVEMENTS.length,
        done: this.save.earnedCount() >= ACHIEVEMENTS.length, lore: false },
      { id: 'bestiary', label: this.lang === 'ar' ? 'موسوعة الوحوش' : 'Bestiary',
        descText: this.lang === 'ar' ? 'اكتشف وحوش المناطق الاثنتي عشرة' : 'Discover the twelve regions’ creatures',
        progress: Math.max(seenCount, storedProgress('bestiary')), goal: 432,
        done: seenCount >= 432, lore: false },
      { id: 'region-bosses', label: this.lang === 'ar' ? 'حرّاس المناطق' : 'Region Guardians',
        descText: this.lang === 'ar' ? 'اهزم حارس كل منطقة في مرحلتها الرابعة' : 'Defeat each region guardian in its fourth stage',
        progress: Math.max(regionRelics, storedProgress('region-bosses')), goal: 12,
        done: regionRelics >= 12, lore: false },
      { id: 'kills', label: this.lang === 'ar' ? 'صيّادة الظلال' : 'Shadow Hunter',
        descText: '', progress: Math.max(this.save.data?.stats?.enemiesSlain || 0, storedProgress('kills')),
        goal: 250, done: (this.save.data?.stats?.enemiesSlain || 0) >= 250, lore: false },
    ];
    for (const lore of LORE_FALLBACK) {
      const unlocked = p.clearedStages.includes(LEVELS[lore.stage]?.id);
      quests.push({
        id: `lore:${lore.stage}`, lore: true, done: unlocked,
        label: unlocked ? this._pick(lore, 'titleAr', 'title') : '؟؟؟',
        descText: unlocked ? this._pick(lore, 'bodyAr', 'body') : this.L('loreLocked'),
        progress: unlocked ? 1 : 0, goal: 1,
      });
    }
    return quests;
  }

  /* ---------------------------------------------------- loading screen */
  /**
   * Coordinator interface for region transitions:
   *   menu.showLoading({ title, subtitle, tip, progress })  // progress 0..1|null
   *   menu.setLoadingProgress(0.6, '…'); menu.hideLoading();
   * Or instantiate LoadingScreen from ui.js directly in main/play.
   */
  showLoading(opts = {}) {
    const tips = LOADING_TIPS[this.lang] || LOADING_TIPS.en;
    this.loading.show({
      title: opts.title ?? this.L('loading'),
      subtitle: opts.subtitle ?? '',
      tip: opts.tip ?? `${this.L('tipLabel')}: ${tips[Math.floor(Math.random() * tips.length)]}`,
      label: opts.label ?? '',
      progress: opts.progress === undefined ? 0 : opts.progress,
      onDone: opts.onDone,
    });
    return this.loading;
  }

  setLoadingProgress(p, label) { this.loading.setProgress(p, label); }
  hideLoading() { this.loading.hide(); }

  /** Launch a stage behind the loading screen (world-map entry point). */
  launchWithLoading(index, checkpoint = -1, opts = {}) {
    const level = LEVELS[index];
    this.showLoading({
      title: opts.title || (level ? this._stageLabel(level) : this.L('loading')),
      subtitle: level ? level.subtitle : '',
      progress: 0,
    });
    this._loadingLaunch = { index, checkpoint, t: 0, dur: opts.minMs ? opts.minMs / 1000 : 0.95 };
  }

  /* ---------------------------------------------------------------- launch */
  _newGame() {
    this.save.clearCheckpoint();
    this._startIntro();
  }

  _startNgPlus() {
    const cycle = typeof this.save.startNewGamePlus === 'function'
      ? this.save.startNewGamePlus() : 0;
    if (!cycle) { this.audio.playSfx('ui_error', { vol: 0.5 }); return; }
    this.audio.playSfx('unlock', { vol: 0.9 });
    this._toast(`NG+${cycle}`);
    this._startIntro();
  }

  _continue() {
    const ck = this.save.progress.checkpoint;
    if (!ck) { this.audio.playSfx('ui_error', { vol: 0.5 }); this._toast(this.tr('noCheckpoint')); return; }
    const lvl = getLevelById(ck.stageId);
    this._launch(lvl ? lvl.index : 0, ck.index);
  }

  _launch(index, checkpoint) {
    const hook = this.onLaunchStage || this.game.onLaunchStage;
    if (typeof hook === 'function' && hook(index, checkpoint) === true) return;
    this.game.go('play', { index, checkpoint });
  }

  _startIntro() {
    this.intro = { t: 0 };
    this._setScreen('intro');
    this.audio.playTheme('intro', { fade: 0.8 });
  }

  /* ---------------------------------------------------------------- toast */
  _toast(txt) { this.toast = { text: txt, t: 0, dur: 2.2 }; }

  /* ================================================================= update */
  update(dt) {
    this.t += dt;
    this.screenT += dt;
    this.loading.update(dt);
    if (this._loadingLaunch) {
      const job = this._loadingLaunch;
      job.t += dt;
      this.loading.setProgress(Math.min(1, job.t / job.dur));
      if (job.t >= job.dur) {
        this._loadingLaunch = null;
        this.loading.hide();
        this._launch(job.index, job.checkpoint);
      }
      return; // input is locked behind the loading screen
    }

    // Backdrop drift + ambient weather.
    this.bgCam.x = this.t * 11;
    this.bgCam.y = Math.sin(this.t * 0.12) * 10;
    this.backdrop.update(dt, this.bgCam);
    this.particles.ambientTick(dt, getBiome(this.biomeId), this.screenCam);
    this.particles.update(dt);
    this.bgFade = damp(this.bgFade, 0, 3.2, dt);
    if (this.toast) { this.toast.t += dt; if (this.toast.t > this.toast.dur) this.toast = null; }
    this.wipe.update(dt);

    if (this.screen === 'intro') { this._updateIntro(dt); return; }
    if (this.screen === 'credits') { this._updateCredits(dt); return; }

    this._processPointer();
    if (this.screen === 'map') { this._updateWorldMap(dt); return; }
    if (this.screen === 'skills') { this._updateSkills(); return; }
    if (this.screen === 'bestiary') { this._updateGrid('bestiary'); return; }
    if (this.screen === 'inventory') { this._updateGrid('inventory'); return; }
    if (this.screen === 'quests') { this._updateQuests(); return; }
    if (this.screen === 'skins') { this._updateSkins(); return; }

    // While awaiting a rebind the list is frozen; the DOM key handler owns input.
    if (this.capture) return;

    const before = this.nav.index;
    const out = this.nav.update(this.input);
    if (this.nav.index !== before) this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });

    if (out.confirm && typeof out.confirm.onConfirm === 'function') {
      this.audio.playSfx('ui_click', { vol: 0.6 });
      out.confirm.onConfirm();
    }

    if (out.cancel) {
      this.audio.playSfx('ui_back', { vol: 0.55 });
      if (this.screen === 'main') { /* no-op root */ }
      else if (this.screen === 'settings' || this.screen === 'audio') this._goto('main');
      else if (this.screen === 'mobile') this._goto('settings');
      else if (this.screen === 'controls' || this.screen === 'mobile') { this._persistBindings(); this._goto('settings'); }
      else this._goto('main');
    }
  }

  /* ------------------------------------------- custom screen updates */
  _cancelToMain() {
    if (this.input.justPressed('CANCEL')) {
      this.audio.playSfx('ui_back', { vol: 0.55 });
      this._goto('main');
      return true;
    }
    return false;
  }

  _updateWorldMap(dt) {
    if (this._cancelToMain()) return;
    this.worldMap.update(dt, this.input);
  }

  _clampSkillSel(trees) {
    this.skillSel.tree = clamp(this.skillSel.tree, 0, Math.max(0, trees.length - 1));
    this.skillSel.node = clamp(this.skillSel.node, 0,
      Math.max(0, (trees[this.skillSel.tree]?.nodes.length || 1) - 1));
  }

  _updateSkills() {
    if (this._cancelToMain()) return;
    const trees = this._skillTrees();
    this._clampSkillSel(trees);
    const nav = this.input.nav();
    const rtl = isArabic(this.lang);
    // Physical arrows: in RTL the first tree is drawn rightmost.
    const treeStep = rtl ? -nav.x : nav.x;
    if (treeStep) {
      this.skillSel.tree = clamp(this.skillSel.tree + treeStep, 0, trees.length - 1);
      this.skillSel.node = clamp(this.skillSel.node, 0, trees[this.skillSel.tree].nodes.length - 1);
      this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });
    }
    if (nav.y) {
      const n = trees[this.skillSel.tree].nodes.length;
      this.skillSel.node = clamp(this.skillSel.node + nav.y, 0, n - 1);
      this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });
    }
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('INTERACT')) {
      this._buySkill(trees[this.skillSel.tree].nodes[this.skillSel.node]);
    }
  }

  _gridCols(kind) { return kind === 'bestiary' ? 5 : 4; }
  _gridCount(kind) { return kind === 'bestiary' ? this._bestiaryEntries().length : this._inventoryItems().length; }

  _updateGrid(kind) {
    if (this._cancelToMain()) return;
    const key = kind === 'bestiary' ? 'bestiarySel' : 'inventorySel';
    const cols = this._gridCols(kind);
    const count = this._gridCount(kind);
    const nav = this.input.nav();
    const rtl = isArabic(this.lang);
    let idx = this[key];
    if (nav.x) idx += (rtl ? -nav.x : nav.x);
    if (nav.y) idx += nav.y * cols;
    idx = clamp(idx, 0, Math.max(0, count - 1));
    if (idx !== this[key]) { this[key] = idx; this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 }); }
    if (kind === 'inventory'
        && (this.input.justPressed('CONFIRM') || this.input.justPressed('INTERACT'))) {
      this._toggleEquip(this._inventoryItems()[this.inventorySel]);
    }
  }

  _updateQuests() {
    if (this._cancelToMain()) return;
    const count = this._questEntries().length;
    const nav = this.input.nav();
    if (nav.y) {
      this.questSel = clamp(this.questSel + nav.y, 0, Math.max(0, count - 1));
      this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });
    }
  }

  /* --------------------------------------------------------- pointer */
  _processPointer() {
    if (!this._pointerQueue.length) return;
    const events = this._pointerQueue.splice(0);
    for (const e of events) {
      if (this.screen === 'map') {
        if (e.type === 'down') this.worldMap.pointerDown(e.x, e.y, e.id);
        else if (e.type === 'move') this.worldMap.pointerMove(e.x, e.y, e.id);
        else if (e.type === 'up') this.worldMap.pointerUp(e.x, e.y, e.id);
        else if (e.type === 'wheel') this.worldMap.wheel(e.x, e.y, e.deltaY);
        continue;
      }
      if (e.type === 'wheel') continue;
      if (this.screen === 'main') this._pointerMain(e);
      else if (this.screen === 'skills') this._pointerSkills(e);
      else if (this.screen === 'bestiary' || this.screen === 'inventory') this._pointerGrid(e, this.screen);
      else if (this.screen === 'quests') this._pointerQuests(e);
      else if (this.screen === 'skins') this._pointerSkins(e);
      else if (e.type === 'down') this._pointerNavList(e);
    }
  }

  _rowAt(x, y) {
    const n = this.nav;
    if (x < n.x - 8 || x > n.x + n.w + 8) return -1;
    const i = Math.floor((y - n.y) / (n.rowH + n.gap));
    if (i < 0 || i >= n.rows.length) return -1;
    const rowY = n.y + i * (n.rowH + n.gap);
    return y <= rowY + n.rowH + 2 ? i : -1;
  }

  _pointerNavList(e) {
    const i = this._rowAt(e.x, e.y);
    if (i < 0) return;
    if (e.type === 'move' && e.buttons === 0) {
      if (i !== this.nav.index) { this.nav.index = i; this._onRowFocus(this.nav.current); }
    } else if (e.type === 'down') {
      this.nav.index = i;
      const row = this.nav.current;
      if (row && !row.disabled && typeof row.onConfirm === 'function') {
        this.audio.playSfx('ui_click', { vol: 0.6 });
        row.onConfirm();
      }
    }
  }

  _pointerMain(e) { this._pointerNavList(e); }

  /** Node centre: tier rows, branch columns within each tree column. */
  _skillCellRect(treeIdx, nodeIdx, trees) {
    const rtl = isArabic(this.lang);
    const treeCount = trees.length;
    const colW = 196, x0 = VW / 2 - (colW * treeCount) / 2;
    const visual = rtl ? (treeCount - 1 - treeIdx) : treeIdx;
    const cx = x0 + visual * colW + colW / 2;
    const nodes = trees[treeIdx].nodes;
    const node = nodes[nodeIdx];
    const dense = nodes.length > 6;
    const tier = node.tier ?? nodeIdx;
    const sameTier = nodes.filter((n, i) => (n.tier ?? i) === tier);
    const posInTier = sameTier.indexOf(node);
    const spread = dense ? 46 : 0;
    return {
      x: cx + (posInTier - (sameTier.length - 1) / 2) * spread,
      y: dense ? 116 + tier * 31 : 118 + nodeIdx * 44,
      r: dense ? 15 : 21,
      cx,
    };
  }

  _pointerSkills(e) {
    if (e.type !== 'down') return;
    const trees = this._skillTrees();
    for (let ti = 0; ti < trees.length; ti++) {
      for (let ni = 0; ni < trees[ti].nodes.length; ni++) {
        const c = this._skillCellRect(ti, ni, trees);
        if (Math.hypot(e.x - c.x, e.y - c.y) <= c.r + 6) {
          const again = this.skillSel.tree === ti && this.skillSel.node === ni;
          this.skillSel = { tree: ti, node: ni };
          this.audio.playSfx('ui_move', { vol: 0.4 });
          if (again) this._buySkill(trees[ti].nodes[ni]);
          return;
        }
      }
    }
  }

  _gridPageSize(kind) { return kind === 'bestiary' ? 15 : 12; }

  _gridCellRect(kind, i) {
    const cols = this._gridCols(kind);
    const rtl = isArabic(this.lang);
    const cell = kind === 'bestiary' ? 64 : 66;
    const gap = 7;
    const gridW = cols * cell + (cols - 1) * gap;
    const x0 = kind === 'bestiary' ? (VW - gridW) / 2 : (rtl ? 28 : VW - 28 - gridW);
    const y0 = 78;
    const local = i % this._gridPageSize(kind);
    const col = local % cols, row = Math.floor(local / cols);
    const visualCol = rtl ? (cols - 1 - col) : col;
    void gridW;
    return { x: x0 + visualCol * (cell + gap), y: y0 + row * (cell + gap), w: cell, h: cell };
  }

  _pointerGrid(e, kind) {
    if (e.type !== 'down') return;
    const count = this._gridCount(kind);
    const key = kind === 'bestiary' ? 'bestiarySel' : 'inventorySel';
    const pageSize = this._gridPageSize(kind);
    const pageStart = Math.floor(this[key] / pageSize) * pageSize;
    for (let i = pageStart; i < Math.min(count, pageStart + pageSize); i++) {
      const r = this._gridCellRect(kind, i);
      if (e.x >= r.x && e.x <= r.x + r.w && e.y >= r.y && e.y <= r.y + r.h) {
        const again = this[key] === i;
        this[key] = i;
        this.audio.playSfx('ui_move', { vol: 0.4 });
        if (again && kind === 'inventory') this._toggleEquip(this._inventoryItems()[i]);
        return;
      }
    }
  }

  _pointerQuests(e) {
    if (e.type !== 'down') return;
    const count = this._questEntries().length;
    for (let i = 0; i < count; i++) {
      const y = 84 + i * 24;
      if (e.x >= 60 && e.x <= VW - 60 && e.y >= y - 11 && e.y <= y + 11) {
        this.questSel = i;
        this.audio.playSfx('ui_move', { vol: 0.4 });
        return;
      }
    }
  }

  _updateIntro(dt) {
    this.intro.t += dt;
    const it = this.intro.t;

    const skip = it > 0.9 && (
      this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP') ||
      this.input.justPressed('CANCEL') || this.input.justPressed('ATTACK') ||
      this.input.justPressed('PAUSE')
    );
    if (skip || it >= INTRO_END) this._launch(0, -1);
  }

  _updateCredits(dt) {
    this.creditsScroll += dt * 18;
    if (this.input.justPressed('CANCEL') || this.input.justPressed('CONFIRM') ||
        this.input.justPressed('JUMP') || this.input.justPressed('PAUSE')) {
      this.audio.playSfx('ui_back', { vol: 0.5 });
      this._goto(this.lastScreen === 'victory' ? 'victory' : 'main');
    }
  }

  /* ------------------------------------------------------------ focus hook */
  _onRowFocus(row) {
    if (!row) return;
    if (this.screen === 'map' && row._stage != null) this._setBiome(LEVELS[row._stage].biome);
  }

  _setBiome(id) {
    if (typeof id !== 'string' || !id) id = 'spire';
    if (id === this.biomeId) return;
    this.biomeId = id;
    this.backdrop = new Backdrop(id, { seed: 90210 + id.length * 1317, worldWidth: 5200 });
    this.bgFade = 1;
  }

  /* =================================================================== draw */
  draw(ctx) {
    ctx.save();
    ctx.clearRect(0, 0, VW, VH);

    this.backdrop.draw(ctx, this.bgCam, VW, VH);
    this.backdrop.drawBack(ctx, this.bgCam, VW, VH);
    this.backdrop.drawWeather(ctx, this.bgCam, VW, VH);

    // Depth grade so text always reads.
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, 'rgba(4,5,11,0.72)');
    g.addColorStop(0.42, 'rgba(4,5,11,0.30)');
    g.addColorStop(1, 'rgba(4,5,11,0.86)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);

    this.particles.draw(ctx, null);
    this.backdrop.drawGrade(ctx, VW, VH, 0.12);

    if (this.bgFade > 0.003) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.bgFade) * 0.9;
      ctx.fillStyle = '#05060c';
      ctx.fillRect(0, 0, VW, VH);
      ctx.restore();
    }

    switch (this.screen) {
      case 'main': this._drawMain(ctx); break;
      case 'map': this._drawMap(ctx); break;
      case 'skills': this._drawSkills(ctx); break;
      case 'bestiary': this._drawBestiary(ctx); break;
      case 'inventory': this._drawInventory(ctx); break;
      case 'quests': this._drawQuests(ctx); break;
      case 'skins': this._drawSkins(ctx); break;
      case 'settings': this._drawStandard(ctx, this.tr('settingsTitle'), this.tr('settingsSub')); break;
      case 'audio': this._drawStandard(ctx, this.tr('audioTitle'), this.tr('audioSub')); this._drawAudioGuides(ctx); break;
      case 'mobile': this._drawStandard(ctx, this.tr('mobileTitle'), this.tr('mobileSub')); break;
      case 'controls': this._drawControls(ctx); break;
      case 'achievements': this._drawAchievements(ctx); break;
      case 'loadouts': this._drawStandard(ctx, 'مجموعات التجهيز', 'احفظ تجهيزك الحالي أو طبّق مجموعة — التركيبات النشطة تظهر بجانب كل خانة'); break;
      case 'credits': this._drawCredits(ctx); break;
      case 'victory': this._drawVictory(ctx); break;
      case 'intro': this._drawIntro(ctx); break;
      default: break;
    }

    this._drawToast(ctx);
    this._drawFooter(ctx);
    this.wipe.draw(ctx, VW, VH);
    this.loading.draw(ctx, VW, VH, this.t);
    ctx.restore();
  }

  /* ---------------------------------------------------------------- main */
  _heroX() { return isArabic(this.lang) ? 168 : VW - 168; }

  /** Cindra standing in the scene, lantern lit, cloak breathing. */
  _drawHero(ctx, x, groundY, scale = 3.1) {
    // Rocky perch + pooled lantern light.
    ctx.save();
    const lg = ctx.createRadialGradient(x, groundY, 0, x, groundY, 130);
    lg.addColorStop(0, 'rgba(255,179,71,0.20)');
    lg.addColorStop(1, 'rgba(255,179,71,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(x - 140, groundY - 150, 280, 170);
    ctx.fillStyle = 'rgba(10,12,24,0.92)';
    ctx.beginPath();
    ctx.moveTo(x - 118, VH);
    ctx.lineTo(x - 72, groundY + 6);
    ctx.lineTo(x - 26, groundY - 2);
    ctx.lineTo(x + 34, groundY + 2);
    ctx.lineTo(x + 86, groundY + 14);
    ctx.lineTo(x + 124, VH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,179,71,0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - 72, groundY + 6); ctx.lineTo(x - 26, groundY - 2);
    ctx.lineTo(x + 34, groundY + 2); ctx.lineTo(x + 86, groundY + 14);
    ctx.stroke();
    ctx.restore();

    const facing = isArabic(this.lang) ? 1 : -1; // gaze toward the menu
    const stub = this._heroStub;
    stub.facing = facing;
    stub.ember01 = 0.82 + Math.sin(this.t * 1.8) * 0.1;
    ctx.save();
    ctx.translate(x, groundY - 14 * scale + Math.sin(this.t * 1.4) * 1.6);
    ctx.scale(scale, scale);
    drawCindra(ctx, stub, this.t,
      typeof this.save.selectedSkin === 'function' ? this.save.selectedSkin() : undefined);
    ctx.restore();
    text(ctx, this.L('heroName'), x, groundY + 26, {
      size: 9, align: 'center', color: UI.dim, weight: 700,
    });
  }

  _drawMain(ctx) {
    const rtl = isArabic(this.lang);
    const enter = easeOutCubic(clamp01(this.screenT / 0.55));
    const bob = Math.sin(this.t * 1.1) * 2;

    // Light shaft from the broken sky.
    ctx.save();
    ctx.globalAlpha = 0.10 + 0.03 * Math.sin(this.t * 0.8);
    const shaft = ctx.createLinearGradient(this._heroX(), 0, this._heroX() + 60, VH);
    shaft.addColorStop(0, 'rgba(255,214,140,0.9)');
    shaft.addColorStop(1, 'rgba(255,214,140,0)');
    ctx.fillStyle = shaft;
    ctx.beginPath();
    ctx.moveTo(this._heroX() - 26, 0); ctx.lineTo(this._heroX() + 44, 0);
    ctx.lineTo(this._heroX() + 118, VH); ctx.lineTo(this._heroX() - 96, VH);
    ctx.closePath(); ctx.fill();
    ctx.restore();

    this._drawHero(ctx, this._heroX(), 270);

    // Title lockup above the menu column.
    const titleX = this.nav.x + this.nav.w / 2;
    text(ctx, 'LUMENFALL', titleX, 46 + bob - (1 - enter) * 14, {
      size: 34, align: 'center', color: '#fff6dd', weight: 300, letter: 9,
      glow: 22, glowColor: UI.ember, alpha: enter,
    });
    text(ctx, 'ECHOES OF AURELIA', titleX, 72 + bob, {
      size: 8.5, align: 'center', color: UI.dim, weight: 600, letter: 4.6, alpha: enter,
    });
    ctx.save();
    ctx.globalAlpha = 0.7 * enter;
    const lg = ctx.createLinearGradient(titleX - 110, 0, titleX + 110, 0);
    lg.addColorStop(0, 'rgba(255,179,71,0)');
    lg.addColorStop(0.5, 'rgba(255,179,71,0.9)');
    lg.addColorStop(1, 'rgba(255,179,71,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(titleX - 110, 84, 220, 1.4);
    ctx.restore();

    // Menu panel + rows with glyphs, easing in.
    ctx.save();
    ctx.translate((rtl ? 1 : -1) * (1 - enter) * 26, 0);
    panel(ctx, this.nav.x - 14, this.nav.y - 12, this.nav.w + 28,
      this.nav.rows.length * (this.nav.rowH + this.nav.gap) + 18, {
        r: 12, fill: 'rgba(7,10,19,0.62)', border: 'rgba(255,179,71,0.16)',
        wash: 'rgba(255,179,71,0.05)', alpha: enter,
      });
    this.nav.draw(ctx, this.t, {
      dim: enter,
      iconFor: (c, row, ix, iy, sel) => {
        const gx = rtl ? this.nav.x + this.nav.w - 14 : this.nav.x + 14;
        drawGlyph(c, row.icon || 'flame', gx, iy, 15,
          row.disabled ? UI.faint : sel ? UI.ember : UI.dim);
        void ix;
      },
    });
    ctx.restore();

    // Flanking ember motes for atmosphere.
    for (let i = 0; i < 7; i++) {
      emberMote(ctx, 34 + Math.sin(this.t * 0.6 + i) * 8, 120 + i * 28 + Math.sin(this.t + i * 2) * 6, this.t, i);
      emberMote(ctx, VW - 34 + Math.cos(this.t * 0.5 + i) * 8, 120 + i * 28 + Math.cos(this.t + i * 2) * 6, this.t, i + 9);
    }

    // Progress strip under the hero.
    const p = this.save.progress;
    const frac = p.clearedStages.length / LEVELS.length;
    const px = this._heroX() - 70;
    text(ctx, `${this.tr('motes')}  ${p.motes}   ·   ${this.tr('deaths')}  ${p.deaths}   ·   ${this.tr('journey')}  ${Math.round(frac * 100)}%`,
      this._heroX(), VH - 42, { size: 8.5, align: 'center', color: UI.dim, weight: 700, font: UI.mono });
    bar(ctx, px, VH - 32, 140, 4, frac, { fill: UI.ember, glow: 5, track: 'rgba(255,255,255,0.10)' });
  }

  /* ----------------------------------------------------------------- map */
  _drawMap(ctx) {
    title(ctx, this.L('worldMap'), VW / 2, 32, { size: 21, sub: this.L('worldMapSub') });
    this.worldMap.draw(ctx, this.t, {
      legend: [
        ['checkpoint', this.L('checkpoint'), UI.lumen],
        ['boss', this.L('boss'), UI.danger],
        ['ability', this.L('ability'), UI.violet],
        ['objective', this.L('objective'), UI.ember],
      ],
    });
    const node = this.worldMap.selected;
    // Detail strip under the map.
    const y = 300, h = 40;
    panel(ctx, 16, y, VW - 32, h, {
      r: 10, fill: 'rgba(7,10,19,0.78)', border: 'rgba(255,179,71,0.18)',
    });
    if (!node) return;
    const rtl = isArabic(this.lang);
    const kindLabel = this.L({ stage: 'stageNode', region: 'regionNode', checkpoint: 'checkpoint', boss: 'boss', ability: 'ability' }[node.kind] || 'stageNode');
    const name = node.state === 'mystery' ? '؟؟؟' : (node.label || kindLabel);
    const nameX = rtl ? VW - 36 : 36;
    drawGlyph(ctx, node.kind === 'boss' ? 'boss' : node.kind === 'checkpoint' ? 'checkpoint'
      : node.kind === 'ability' ? 'ability' : 'flame',
      rtl ? VW - 44 : 44, y + h / 2, 22, UI.ember);
    text(ctx, `${kindLabel} · ${name}`, rtl ? VW - 64 : 64, y + 14, {
      size: 13, align: rtl ? 'right' : 'left', color: '#fff6dd', weight: 700,
    });
    void nameX;
    const detail = node.state === 'mystery' ? this.L('unknownDesc')
      : node.state === 'locked' ? this.tr('lockedPrior')
      : (node.sub || this.L('enterStage'));
    text(ctx, detail, rtl ? VW - 64 : 64, y + 29, {
      size: 9.5, align: rtl ? 'right' : 'left', color: UI.dim, weight: 600,
    });
    if (node.level && (node.state === 'unlocked' || node.state === 'cleared')) {
      const best = this.save.progress.bestTime[node.level.id];
      const info = `${this.tr('parTime')} ${formatTime(node.level.parMs)}`
        + (best ? `  ·  ${this.tr('best')} ${formatTime(best)}` : '')
        + `  ·  ${this.L('enterStage')}`;
      text(ctx, info, rtl ? 36 : VW - 36, y + h / 2, {
        size: 9, align: rtl ? 'left' : 'right', color: UI.faint, weight: 700, font: UI.mono,
      });
    }
  }

  /* -------------------------------------------------------------- skills */
  _drawSkills(ctx) {
    title(ctx, this.L('skills'), VW / 2, 32, { size: 21, sub: this.L('skillsSub') });
    const trees = this._skillTrees();
    this._clampSkillSel(trees);
    text(ctx, `${this.L('balance')}: ${this._skillCurrency?.amount ?? this.save.progress.motes} ${this._skillCurrency?.unit ?? this.L('motesUnit')}`,
      isArabic(this.lang) ? 24 : VW - 24, 32, {
        size: 10.5, align: isArabic(this.lang) ? 'left' : 'right',
        color: UI.ember, weight: 700, font: UI.mono,
      });
    trees.forEach((tree, ti) => {
      const head = this._skillCellRect(ti, 0, trees);
      const active = ti === this.skillSel.tree;
      drawGlyph(ctx, tree.icon || 'star', head.x, 74, 20, active ? tree.color : UI.dim);
      text(ctx, tree.label, head.x, 92, {
        size: 13, align: 'center', color: active ? '#fff6dd' : UI.dim, weight: 700,
        glow: active ? 8 : 0, glowColor: tree.color,
      });
      // Connector spine.
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      const last = this._skillCellRect(ti, tree.nodes.length - 1, trees);
      ctx.beginPath();
      ctx.moveTo(head.cx, 104);
      ctx.lineTo(head.cx, last.y);
      ctx.stroke();
      ctx.restore();
      tree.nodes.forEach((node, ni) => {
        const c = this._skillCellRect(ti, ni, trees);
        const sel = ti === this.skillSel.tree && ni === this.skillSel.node;
        const col = node.state === 'owned' ? UI.good
          : node.state === 'buyable' ? UI.ember
          : node.state === 'unaffordable' ? '#c98a4a' : UI.faint;
        ctx.save();
        if (sel) {
          const pulse = 0.5 + 0.5 * Math.sin(this.t * 4.4);
          ctx.globalAlpha = 0.6 + pulse * 0.35;
          ctx.strokeStyle = '#fff6dd'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(c.x, c.y, c.r + 5, 0, TAU); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        const g = ctx.createRadialGradient(c.x, c.y - 6, 2, c.x, c.y, c.r);
        g.addColorStop(0, node.state === 'locked' ? 'rgba(24,28,44,0.95)' : 'rgba(30,36,60,0.95)');
        g.addColorStop(1, 'rgba(7,10,19,0.95)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, TAU); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = sel ? 2.2 : 1.5; ctx.stroke();
        ctx.restore();
        if (node.abilityId) {
          drawAbilityIcon(ctx, node.abilityId, c.x, c.y, c.r * 1.15, node.state !== 'locked');
        } else {
          drawGlyph(ctx, node.state === 'locked' ? 'lock' : (node.icon || 'star'),
            c.x, c.y, c.r * 1.05, col, node.state === 'locked' ? 0.65 : 1);
        }
        if (node.state === 'owned') drawGlyph(ctx, 'check', c.x + c.r * 0.8, c.y - c.r * 0.8, 11, UI.good);
        if (tree.nodes.length <= 6 || sel) {
          text(ctx, node.label, c.x, c.y + c.r + 9, {
            size: 9, align: 'center', color: sel ? '#fff6dd' : UI.dim, weight: 700,
          });
        } else if (node.cost > 0 && node.state !== 'owned') {
          text(ctx, String(node.cost), c.x, c.y + c.r + 7, {
            size: 8, align: 'center', color: col, weight: 700, font: UI.mono,
          });
        }
      });
    });
    // Detail strip.
    const tree = trees[this.skillSel.tree];
    const node = tree?.nodes[this.skillSel.node];
    if (node) this._detailStrip(ctx, node.label, node.descText,
      node.state === 'owned' ? this.L('owned')
        : node.state === 'locked' ? this.L('needPrev')
        : `${this.L('cost')}: ${node.cost} ${this._skillCurrency?.unit ?? this.L('motesUnit')}${node.state === 'unaffordable' ? ` · ${this.L('needMotes')}` : ` · ${this.L('buyable')}`}`);
  }

  _detailStrip(ctx, name, desc, side) {
    const y = 300, h = 40, rtl = isArabic(this.lang);
    panel(ctx, 16, y, VW - 32, h, { r: 10, fill: 'rgba(7,10,19,0.78)', border: 'rgba(255,179,71,0.18)' });
    text(ctx, name, rtl ? VW - 36 : 36, y + 13, {
      size: 12.5, align: rtl ? 'right' : 'left', color: '#fff6dd', weight: 700,
    });
    const lines = wrapTextLines(ctx, desc || '', 400, 9.5).slice(0, 1);
    if (lines[0]) text(ctx, lines[0], rtl ? VW - 36 : 36, y + 28, {
      size: 9.5, align: rtl ? 'right' : 'left', color: UI.dim, weight: 600,
    });
    if (side) text(ctx, side, rtl ? 36 : VW - 36, y + h / 2, {
      size: 10, align: rtl ? 'left' : 'right', color: UI.ember, weight: 700,
    });
  }

  /* ------------------------------------------------------------ bestiary */
  _drawBestiary(ctx) {
    title(ctx, this.L('bestiary'), VW / 2, 32, { size: 21, sub: this.L('bestiarySub') });
    const entries = this._bestiaryEntries();
    const found = entries.filter((e) => e.discovered).length;
    text(ctx, `${found}/${entries.length}`, isArabic(this.lang) ? 24 : VW - 24, 32, {
      size: 11, align: isArabic(this.lang) ? 'left' : 'right', color: UI.ember, weight: 700, font: UI.mono,
    });
    const pageSize = this._gridPageSize('bestiary');
    const page = Math.floor(this.bestiarySel / pageSize);
    const pages = Math.max(1, Math.ceil(entries.length / pageSize));
    if (pages > 1) text(ctx, `${this.L('page')} ${page + 1}/${pages}`, VW / 2, 66, {
      size: 9, align: 'center', color: UI.faint, weight: 700, font: UI.mono,
    });
    entries.forEach((e, i) => {
      if (Math.floor(i / pageSize) !== page) return;
      const r = this._gridCellRect('bestiary', i);
      const sel = i === this.bestiarySel;
      panel(ctx, r.x, r.y, r.w, r.h, {
        r: 9, fill: sel ? 'rgba(28,34,58,0.92)' : 'rgba(7,10,19,0.72)',
        border: sel ? 'rgba(255,214,140,0.85)' : 'rgba(159,243,255,0.14)',
        borderW: sel ? 1.8 : 1,
      });
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x + 2, r.y + 2, r.w - 4, r.h - 16); ctx.clip();
      if (!e.discovered) ctx.globalAlpha = 0.16;
      const scale = e.kind === 'boss' ? 0.62 : 0.95;
      ctx.translate(r.x + r.w / 2, r.y + r.h / 2 - 4);
      ctx.scale(scale, scale);
      const stub = {
        x: 0, y: 0, vx: 0, facing: 1, seed: i * 1.7 + 1, aggro: 0.4,
        hurtFlash: 0, state: 'idle', stateTime: 0, animPhase: (this.t * 0.2 + i) % 1,
        phase: 1, id: e.bossId || e.id, kind: e.kind,
      };
      if (e.kind === 'boss') drawBoss(ctx, stub, this.t);
      else drawEnemy(ctx, stub, this.t);
      ctx.restore();
      text(ctx, e.discovered ? e.label : '؟؟؟', r.x + r.w / 2, r.y + r.h - 8, {
        size: 8, align: 'center', color: sel ? '#fff6dd' : UI.dim, weight: 700,
      });
    });
    const e = entries[this.bestiarySel];
    if (e) {
      const side = e.discovered
        ? `${this.L('hp')} ${e.hp ?? '—'} · ${this.L('dmg')} ${e.dmg ?? '—'}`
          + (e.kills != null ? ` · ✕${e.kills}` : '')
          + (e.weaknessText ? `\n${this.L('weakness')}: ${e.weaknessText}` : '')
        : this.L('undiscovered');
      this._detailStrip(ctx,
        e.discovered && e.habitatText ? `${e.label} · ${this.L('habitat')}: ${e.habitatText}` : e.label,
        e.descText, side.split('\n')[0]);
    }
  }

  /* ----------------------------------------------------------- inventory */
  _drawInventory(ctx) {
    title(ctx, this.L('inventory'), VW / 2, 32, { size: 21, sub: this.L('inventorySub') });
    // Hero + equipped slots on the start side.
    const rtl = isArabic(this.lang);
    const heroX = rtl ? VW - 118 : 118;
    this._drawHero(ctx, heroX, 252, 2.5);
    const items = this._inventoryItems();
    const slots = ['weapon', 'cloak', 'relic', 'charm'];
    slots.forEach((slot, i) => {
      const eq = items.find((it) => it.slot === slot && it.equipped);
      const y = 84 + i * 34;
      const x = rtl ? VW - 218 : 170;
      panel(ctx, x, y, 42, 30, {
        r: 7, fill: 'rgba(7,10,19,0.72)',
        border: eq ? 'rgba(255,179,71,0.55)' : 'rgba(159,243,255,0.14)',
      });
      if (eq) drawGlyph(ctx, eq.icon || 'star', x + 21, y + 15, 18, UI.ember);
      text(ctx, this.L({ weapon: 'slotWeapon', cloak: 'slotCloak', relic: 'slotRelic', charm: 'slotCharm' }[slot]),
        rtl ? x - 6 : x + 48, y + 15, {
          size: 9, align: rtl ? 'right' : 'left', color: UI.dim, weight: 700,
        });
    });
    const page = Math.floor(this.inventorySel / this._gridPageSize('inventory'));
    items.forEach((item, i) => {
      if (Math.floor(i / this._gridPageSize('inventory')) !== page) return;
      const r = this._gridCellRect('inventory', i);
      if (r.y > 292) return;
      const sel = i === this.inventorySel;
      panel(ctx, r.x, r.y, r.w, r.h, {
        r: 9, fill: sel ? 'rgba(28,34,58,0.92)' : 'rgba(7,10,19,0.72)',
        border: item.equipped ? 'rgba(255,179,71,0.8)' : sel ? 'rgba(255,214,140,0.7)' : 'rgba(159,243,255,0.14)',
        borderW: sel || item.equipped ? 1.8 : 1,
      });
      drawGlyph(ctx, item.owned ? (item.icon || 'star') : 'lock',
        r.x + r.w / 2, r.y + r.h / 2 - 6, 26,
        item.owned ? (item.equipped ? UI.ember : UI.lumen) : UI.faint,
        item.owned ? 1 : 0.6);
      if (item.equipped) drawGlyph(ctx, 'check', r.x + r.w - 11, r.y + 11, 12, UI.good);
      text(ctx, item.label, r.x + r.w / 2, r.y + r.h - 9, {
        size: 8, align: 'center', color: sel ? '#fff6dd' : UI.dim, weight: 700,
      });
    });
    const item = items[this.inventorySel];
    if (item) this._detailStrip(ctx, `${item.label} · ${item.slotLabel}`, item.descText,
      item.slot === 'consumable' ? this.tr('consumables')
        : !item.owned ? this.L('notOwned') : item.equipped ? `${this.L('equipped')} · ENTER ${this.L('unequip')}` : `ENTER ${this.L('equip')}`);
  }

  /* ------------------------------------------------------------- skins */
  /** سكنات سيندرا بحالاتها من الحفظ (مجهز/مفتوح/قابل للشراء/مقفل). */
  _skinEntries() {
    if (typeof this.save.skinList === 'function') return this.save.skinList();
    return listSkins(this.save.progress?.skins, this.save.progress || {});
  }

  _skinCardRect(i) {
    const rtl = isArabic(this.lang);
    const cols = 4, w = 88, h = 100, gap = 8;
    const gridW = cols * w + (cols - 1) * gap;
    const x0 = rtl ? VW - 24 - gridW : 24;
    const col = i % cols, row = Math.floor(i / cols);
    const visualCol = rtl ? (cols - 1 - col) : col; // RTL: الأول أقصى اليمين
    return { x: x0 + visualCol * (w + gap), y: 76 + row * (h + 10), w, h };
  }

  _updateSkins() {
    if (this._cancelToMain()) return;
    const count = this._skinEntries().length;
    const nav = this.input.nav();
    const rtl = isArabic(this.lang);
    let idx = this.skinSel;
    if (nav.x) idx += (rtl ? -nav.x : nav.x);
    if (nav.y) idx += nav.y * 4;
    idx = clamp(idx, 0, Math.max(0, count - 1));
    if (idx !== this.skinSel) {
      this.skinSel = idx;
      this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });
    }
    if (this.input.justPressed('CONFIRM') || this.input.justPressed('INTERACT')) {
      this._confirmSkin(this._skinEntries()[this.skinSel]);
    }
  }

  _pointerSkins(e) {
    if (e.type !== 'down') return;
    const entries = this._skinEntries();
    for (let i = 0; i < entries.length; i++) {
      const r = this._skinCardRect(i);
      if (e.x >= r.x && e.x <= r.x + r.w && e.y >= r.y && e.y <= r.y + r.h) {
        const again = this.skinSel === i;
        this.skinSel = i;
        this.audio.playSfx('ui_move', { vol: 0.4 });
        if (again) this._confirmSkin(entries[i]); // نقرة ثانية = تجهيز/شراء
        return;
      }
    }
  }

  /** تجهيز المفتوح، شراء القابل للشراء (ويُجهَّز فورًا)، ورفض المقفل بسبب واضح. */
  _confirmSkin(entry) {
    if (!entry) return;
    if (entry.status === 'equipped') {
      this._toast(SKIN_STRINGS_AR.equipped);
      return;
    }
    if (entry.status === 'owned' && typeof this.save.selectSkin === 'function') {
      const r = this.save.selectSkin(entry.id);
      if (r.ok) {
        this.audio.playSfx('unlock', { vol: 0.7 });
        this._toast(SKIN_STRINGS_AR.equippedToast);
      }
      return;
    }
    if (entry.status === 'buyable' && typeof this.save.buySkin === 'function') {
      const r = this.save.buySkin(entry.id);
      if (r.ok) {
        this.audio.playSfx('achievement', { vol: 0.7 });
        this._toast(SKIN_STRINGS_AR.bought);
      } else {
        this.audio.playSfx('ui_error', { vol: 0.45 });
        this._toast(SKIN_STRINGS_AR.needMotes);
      }
      return;
    }
    this.audio.playSfx('ui_error', { vol: 0.45 });
    this._toast(entry.status === 'unaffordable'
      ? `${SKIN_STRINGS_AR.needMotes} (${entry.cost} ${SKIN_STRINGS_AR.motesUnit})`
      : entry.requirementAr);
  }

  _drawSkins(ctx) {
    const rtl = isArabic(this.lang);
    title(ctx, SKIN_STRINGS_AR.title, VW / 2, 30, { size: 21, sub: SKIN_STRINGS_AR.sub });
    const entries = this._skinEntries();
    this.skinSel = clamp(this.skinSel, 0, Math.max(0, entries.length - 1));
    const sel = entries[this.skinSel];
    // رصيد الجمرات في جهة البداية
    text(ctx, `${SKIN_STRINGS_AR.balance}: ${this.save.progress?.motes ?? 0} ${SKIN_STRINGS_AR.motesUnit}`,
      rtl ? VW - 24 : 24, 30, {
        size: 11, align: rtl ? 'right' : 'left', color: UI.ember, weight: 700,
      });

    /* معاينة حية كبيرة للسكن المحدد قبل الاختيار (وقوف ثم جري بالتناوب) */
    const pw = 196, px = rtl ? 24 : VW - 24 - pw, py = 76, ph = 210;
    panel(ctx, px, py, pw, ph, {
      r: 12, fill: 'rgba(7,10,19,0.78)',
      border: sel?.equipped ? 'rgba(255,179,71,0.75)' : 'rgba(159,243,255,0.2)',
      borderW: sel?.equipped ? 1.8 : 1,
    });
    if (sel) {
      const stub = this._skinPreviewStub;
      const cycle = this.t % 6;
      if (cycle < 2.6) {
        stub.state = 'idle'; stub.vx = 0; stub.vy = 0; stub.animPhase = 0;
      } else if (cycle < 5) {
        stub.state = 'run'; stub.vx = 132; stub.vy = 0;
        stub.animPhase = (this.t * 1.7) % 1;
      } else {
        stub.state = 'jump'; stub.vx = 40; stub.vy = -260;
        stub.stateTime = (cycle - 5) * 0.24;
      }
      stub.facing = rtl ? 1 : -1; // تنظر نحو شبكة السكنات
      stub.ember01 = 0.85 + Math.sin(this.t * 1.8) * 0.1;
      // أرضية المعاينة
      ctx.save();
      ctx.strokeStyle = 'rgba(255,179,71,0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px + 18, py + ph - 34);
      ctx.lineTo(px + pw - 18, py + ph - 34);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.translate(px + pw / 2, py + ph - 34 - 14 * 3.4);
      ctx.scale(3.4, 3.4);
      if (!sel.owned && sel.status !== 'buyable') ctx.globalAlpha *= 0.82;
      drawCindra(ctx, stub, this.t, sel);
      ctx.restore();
      text(ctx, sel.nameAr, px + pw / 2, py + ph - 18, {
        size: 12.5, align: 'center', color: '#fff6dd', weight: 700,
      });
    }

    /* بطاقات السكنات: معاينة مصغرة مرسومة + الاسم + الحالة/الشرط */
    entries.forEach((entry, i) => {
      const r = this._skinCardRect(i);
      const isSel = i === this.skinSel;
      panel(ctx, r.x, r.y, r.w, r.h, {
        r: 10,
        fill: isSel ? 'rgba(28,34,58,0.94)' : 'rgba(7,10,19,0.72)',
        border: entry.equipped ? 'rgba(255,179,71,0.9)'
          : isSel ? 'rgba(255,214,140,0.8)' : 'rgba(159,243,255,0.14)',
        borderW: isSel || entry.equipped ? 1.8 : 1,
      });
      const stub = this._skinCardStubs[i % this._skinCardStubs.length];
      stub.state = isSel ? 'run' : 'idle';
      stub.vx = isSel ? 90 : 0;
      stub.animPhase = (this.t * 1.7 + i * 0.13) % 1;
      stub.facing = rtl ? -1 : 1;
      stub.ember01 = 0.8;
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x + 2, r.y + 2, r.w - 4, r.h - 34); ctx.clip();
      if (entry.status === 'locked' || entry.status === 'unaffordable') ctx.globalAlpha *= 0.5;
      ctx.translate(r.x + r.w / 2, r.y + 44);
      ctx.scale(1.6, 1.6);
      drawCindra(ctx, stub, this.t + i * 0.7, entry);
      ctx.restore();
      if (entry.equipped) drawGlyph(ctx, 'check', r.x + r.w - 12, r.y + 12, 13, UI.good);
      else if (entry.status === 'locked') drawGlyph(ctx, 'lock', r.x + 12, r.y + 12, 12, UI.faint, 0.85);
      text(ctx, entry.nameAr, r.x + r.w / 2, r.y + r.h - 24, {
        size: 9.5, align: 'center', color: isSel ? '#fff6dd' : UI.dim, weight: 700,
      });
      const statusText = entry.equipped ? SKIN_STRINGS_AR.equipped
        : entry.status === 'owned' ? SKIN_STRINGS_AR.owned.split(' — ')[0]
          : entry.requirementAr;
      text(ctx, statusText, r.x + r.w / 2, r.y + r.h - 10, {
        size: 8, align: 'center',
        color: entry.equipped ? UI.good
          : entry.status === 'buyable' ? UI.ember : UI.faint,
        weight: 700,
      });
    });

    if (sel) {
      const side = sel.equipped ? SKIN_STRINGS_AR.equipped
        : sel.status === 'owned' ? SKIN_STRINGS_AR.owned
          : sel.status === 'buyable' ? `${sel.cost} ${SKIN_STRINGS_AR.motesUnit} · ${SKIN_STRINGS_AR.buyable}`
            : sel.requirementAr;
      this._detailStrip(ctx, sel.nameAr, sel.descAr, side);
    }
  }

  /* -------------------------------------------------------------- quests */
  _drawQuests(ctx) {
    title(ctx, this.L('quests'), VW / 2, 32, { size: 21, sub: this.L('questsSub') });
    const entries = this._questEntries();
    const rtl = isArabic(this.lang);
    entries.forEach((q, i) => {
      const y = 84 + i * 24;
      if (y > 288) return;
      const sel = i === this.questSel;
      if (sel) panel(ctx, 52, y - 11, VW - 104, 22, {
        r: 7, fill: 'rgba(255,179,71,0.10)', border: 'rgba(255,179,71,0.4)',
      });
      drawGlyph(ctx, q.lore ? 'book' : q.done ? 'check' : 'scroll',
        rtl ? VW - 72 : 72, y, 15, q.done ? UI.good : sel ? UI.ember : UI.dim);
      text(ctx, q.label, rtl ? VW - 88 : 88, y, {
        size: 11.5, align: rtl ? 'right' : 'left',
        color: sel ? '#fff6dd' : UI.text, weight: sel ? 700 : 600,
      });
      const frac = q.goal ? clamp01(q.progress / q.goal) : 0;
      const bx = rtl ? 84 : VW - 224;
      bar(ctx, bx, y - 3, 92, 6, frac, {
        fill: q.done ? UI.good : UI.ember, glow: sel ? 5 : 0,
        track: 'rgba(255,255,255,0.10)',
      });
      text(ctx, `${q.progress}/${q.goal}`, rtl ? 72 : VW - 72, y, {
        size: 9, align: rtl ? 'right' : 'left', color: UI.dim, weight: 700, font: UI.mono,
      });
      void bx;
    });
    const q = entries[this.questSel];
    if (q) this._detailStrip(ctx, q.label, q.descText,
      q.done ? this.L('owned') : `${this.L('progress')} ${q.progress}/${q.goal}`);
  }

  /* ------------------------------------------------------------ standard */
  _drawStandard(ctx, titleStr, sub) {
    title(ctx, titleStr, VW / 2, 46, { size: 22, sub });
    this.nav.draw(ctx, this.t);
  }

  _drawAudioGuides(ctx) {
    // Level meters behind the audio rows give instant feedback while sliding.
    const s = this.save.settings;
    const keys = ['master', 'sfx', 'ambient'];
    for (let i = 0; i < keys.length; i++) {
      const y = this.nav.y + i * (this.nav.rowH + this.nav.gap) + this.nav.rowH / 2;
      const x = this.nav.x + 150;
      bar(ctx, x, y - 2, 160, 4, s[keys[i]], {
        fill: i === 0 ? UI.ember : i === 1 ? UI.violet : i === 2 ? UI.lumen : UI.good, glow: 5,
        track: 'rgba(255,255,255,0.08)',
      });
      ctx.save();
      ctx.globalAlpha = 0.3;
      for (let m = 0; m <= 5; m++) {
        const mx = x + (m / 5) * 160;
        ctx.fillStyle = UI.faint;
        ctx.fillRect(mx, y - 5, 1, 10);
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------- controls */
  _drawControls(ctx) {
    title(ctx, this.tr('controls'), VW / 2, 34, { size: 20, sub: this.tr('controlsSub') });
    this.nav.draw(ctx, this.t);

    if (this.capture) {
      ctx.save();
      ctx.fillStyle = 'rgba(3,4,9,0.78)';
      ctx.fillRect(0, 0, VW, VH);
      ctx.restore();
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
      panel(ctx, VW / 2 - 150, VH / 2 - 42, 300, 84, { r: 12, fill: 'rgba(9,12,22,0.95)', border: `rgba(255,179,71,${0.4 + pulse * 0.4})` });
      text(ctx, this.tr('rebinding'), VW / 2, VH / 2 - 20, { size: 9, align: 'center', color: UI.faint, letter: 3, weight: 700 });
      text(ctx, this.capture.action, VW / 2, VH / 2 + 2, { size: 20, align: 'center', color: '#fff6dd', weight: 700, glow: 12, glowColor: UI.ember });
      text(ctx, this.tr('pressKeyCancel'), VW / 2, VH / 2 + 26, { size: 9.5, align: 'center', color: UI.dim });
    }
  }

  /* --------------------------------------------------------- achievements */
  _drawAchievements(ctx) {
    title(ctx, this.tr('achievements'), VW / 2 - 62, 44, { size: 20, align: 'center', sub: this.tr('earnedOf', { n: this.save.earnedCount(), total: ACHIEVEMENTS.length }) });
    this.nav.draw(ctx, this.t);

    // Detail card for the focused achievement.
    const cur = this.nav.current;
    const x = 410, y = 96, w = 196, h = 200;
    panel(ctx, x, y, w, h, { r: 10, fill: 'rgba(7,10,19,0.72)', border: 'rgba(255,179,71,0.18)' });
    if (cur && cur._ach) {
      const ach = cur._ach;
      const earned = this.save.isEarned(ach.id);
      const hidden = ach.hidden && !earned;
      const iconY = y + 40;
      ctx.save();
      ctx.globalAlpha = earned ? 1 : 0.32;
      ctx.beginPath();
      ctx.arc(x + w / 2, iconY, 20, 0, TAU);
      const gg = ctx.createRadialGradient(x + w / 2, iconY, 0, x + w / 2, iconY, 20);
      gg.addColorStop(0, earned ? 'rgba(255,214,140,0.9)' : 'rgba(120,130,160,0.5)');
      gg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gg;
      ctx.fill();
      ctx.restore();
      text(ctx, earned ? '✓' : '·', x + w / 2, iconY + 1, {
        size: 22, align: 'center', color: earned ? '#fff6dd' : UI.faint, weight: 700,
      });
      text(ctx, hidden ? '???' : ach.name, x + w / 2, y + 82, {
        size: 13, align: 'center', color: earned ? '#fff6dd' : UI.dim, weight: 700, glow: earned ? 8 : 0, glowColor: UI.ember,
      });
      this._wrapText(ctx, hidden ? 'Hidden achievement' : ach.desc, x + w / 2, y + 106, w - 32, 9.5, UI.dim);
      text(ctx, earned ? this.tr('unlocked') : this.tr('locked'), x + w / 2, y + h - 20, {
        size: 8.5, align: 'center', color: earned ? UI.good : UI.faint, letter: 2.4, weight: 700,
      });
    }
  }

  /* -------------------------------------------------------------- credits */
  _drawCredits(ctx) {
    const cx = VW / 2;
    const top = 60;
    let y = top - this.creditsScroll;
    for (const line of CREDIT_LINES) {
      if (y > 20 && y < VH - 10) {
        if (line.t) text(ctx, line.t, cx, y, { size: line.t === 'LUMENFALL' ? 30 : 14, align: 'center', color: line.t === 'LUMENFALL' ? '#fff6dd' : UI.text, weight: line.t === 'LUMENFALL' ? 300 : 600, letter: line.t === 'LUMENFALL' ? 9 : 0.4, glow: line.t === 'LUMENFALL' ? 18 : 0, glowColor: UI.ember });
        if (line.s) text(ctx, line.s, cx, y + (line.t ? 22 : 0), { size: 10, align: 'center', color: UI.dim, weight: 500 });
      }
      y += line.t ? (line.s ? 44 : 34) : 18;
    }
    // Fade edges.
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, 'rgba(4,5,11,0.9)');
    g.addColorStop(0.18, 'rgba(4,5,11,0)');
    g.addColorStop(0.85, 'rgba(4,5,11,0)');
    g.addColorStop(1, 'rgba(4,5,11,0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    title(ctx, this.tr('credits'), cx, 34, { size: 18 });
  }

  /* -------------------------------------------------------------- victory */
  _drawVictory(ctx) {
    const p = this.save.progress;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 1.6);
    title(ctx, this.tr('skyMended'), VW / 2, 60, { size: 26, sub: this.tr('skyMendedSub'), glow: 20 });
    for (let i = 0; i < 18; i++) {
      emberMote(ctx, (i * 61) % VW, 120 + Math.sin(this.t * 0.7 + i) * 40 + (i % 5) * 30, this.t, i);
    }
    const ar = isArabic(this.lang);
    const stats = [
      [ar ? 'الجمرات المجموعة' : 'Ember Motes gathered', String(p.motes)],
      [ar ? 'المراحل المنجزة' : 'Stages cleared', `${p.clearedStages.length} / ${LEVELS.length}`],
      [ar ? 'الإنجازات' : 'Achievements', `${this.save.earnedCount()} / ${ACHIEVEMENTS.length}`],
      [ar ? 'مرات السقوط' : 'Total deaths', String(p.deaths)],
      [ar ? 'زمن الرحلة' : 'Journey time', formatTime(p.playTimeMs)],
    ];
    panel(ctx, VW / 2 - 190, 108, 380, 112, { r: 12, fill: 'rgba(7,10,19,0.7)', border: `rgba(255,179,71,${0.2 + pulse * 0.2})` });
    let y = 130;
    for (const [k, v] of stats) {
      text(ctx, k, ar ? VW / 2 + 170 : VW / 2 - 170, y, { size: 11, align: ar ? 'right' : 'left', color: UI.dim, weight: 600 });
      text(ctx, v, ar ? VW / 2 - 170 : VW / 2 + 170, y, { size: 11.5, align: ar ? 'left' : 'right', color: UI.text, weight: 700, font: UI.mono });
      y += 18;
    }
    this.nav.draw(ctx, this.t);
  }

  /* ----------------------------------------------------------------- intro */
  _drawIntro(ctx) {
    const it = this.intro ? this.intro.t : 0;
    ctx.save();
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();

    // Starfield shimmer.
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 40; i++) {
      const sx = ((i * 137) % VW);
      const sy = ((i * 79) % (VH * 0.6));
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(it * 1.6 + i));
      ctx.fillStyle = `rgba(200,220,255,${tw * 0.5})`;
      ctx.fillRect(sx, sy, 1.4, 1.4);
    }
    ctx.restore();

    if (it < INTRO_TITLE_AT) {
      for (const card of INTRO_CARDS) {
        if (it < card.at || it > card.at + card.dur) continue;
        const k = (it - card.at) / card.dur;
        const a = k < 0.2 ? k / 0.2 : k > 0.82 ? (1 - k) / 0.18 : 1;
        const rise = (1 - clamp01(k / 0.5)) * 14;
        if (card.kicker) {
          text(ctx, card.kicker, VW / 2, VH / 2 - 34 + rise, {
            size: 9, align: 'center', color: UI.ember, letter: 4.5, weight: 700, alpha: clamp01(a),
          });
        }
        text(ctx, card.a, VW / 2, VH / 2 - 4 + rise, {
          size: 19, align: 'center', color: '#e9eefb', weight: 400, letter: 1.2, alpha: clamp01(a),
        });
        if (card.b) text(ctx, card.b, VW / 2, VH / 2 + 20 + rise, {
          size: 19, align: 'center', color: '#e9eefb', weight: 400, letter: 1.2, alpha: clamp01(a),
        });
      }
    } else {
      const k = clamp01((it - INTRO_TITLE_AT) / 1.4);
      const a = easeOutCubic(k) * clamp01((INTRO_END - it) / 0.8);
      text(ctx, 'LUMENFALL', VW / 2, VH / 2 - 6, {
        size: 46, align: 'center', color: '#fff6dd', weight: 300, letter: 16, glow: 24, glowColor: UI.ember, alpha: a,
      });
      text(ctx, 'ECHOES OF AURELIA', VW / 2, VH / 2 + 30, {
        size: 10, align: 'center', color: UI.dim, letter: 6, weight: 600, alpha: a,
      });
    }

    text(ctx, this.tr('pressSkip'), VW / 2, VH - 20, {
      size: 8.5, align: 'center', color: UI.faint, letter: 1.8,
      alpha: (it > 1.2 ? 0.5 : 0) * (0.6 + 0.4 * Math.sin(this.t * 3)),
    });
  }

  /* ---------------------------------------------------------------- pieces */
  _wrapText(ctx, str, cx, y, maxW, size, color) {
    const words = String(str).split(' ');
    let line = '';
    const lines = [];
    ctx.save();
    ctx.font = `600 ${size}px ${UI.font}`;
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
    ctx.restore();
    for (let i = 0; i < lines.length; i++) {
      text(ctx, lines[i], cx, y + i * (size + 4), { size, align: 'center', color, weight: 600 });
    }
  }

  _drawToast(ctx) {
    if (!this.toast) return;
    const k = clamp01(this.toast.t / 0.2) * clamp01((this.toast.dur - this.toast.t) / 0.4);
    panel(ctx, VW / 2 - 130, VH - 66, 260, 26, { r: 13, fill: 'rgba(9,12,22,0.9)', border: 'rgba(159,243,255,0.25)', alpha: k });
    text(ctx, this.toast.text, VW / 2, VH - 53, { size: 10.5, align: 'center', color: UI.text, alpha: k });
  }

  _drawFooter(ctx) {
    if (this.screen === 'intro') return;
    let hint = this.tr('hintNavigate');
    if (this.screen === 'settings' || this.screen === 'audio') hint = this.tr('hintAdjust');
    else if (this.screen === 'controls') hint = this.tr('hintControls');
    else if (this.screen === 'credits') hint = this.tr('hintCredits');
    else if (this.screen === 'map') hint = this.L('mapHint');
    else if (this.screen === 'skills') hint = this.L('skillsHint');
    else if (this.screen === 'bestiary' || this.screen === 'inventory' || this.screen === 'quests') hint = this.L('gridHint');
    else if (this.screen === 'skins') hint = SKIN_STRINGS_AR.hint;
    text(ctx, hint, VW / 2, VH - 12, { size: 8.5, align: 'center', color: UI.faint, letter: 1.2, weight: 600 });
  }
}

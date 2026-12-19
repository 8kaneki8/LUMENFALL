/**
 * LUMENFALL :: core/npcs.js
 * شخصيات غير قابلة للعب (NPCs): حوار عربي متفرّع بسيط + مهام جانبية صغيرة.
 *
 * وحدة نقية تمامًا: لا DOM ولا Canvas ولا localStorage ولا استيرادات، حتى
 * تُختبر في Node مباشرة ولا تسحب وحدات الرسم (regions.js تستورد parallax/art).
 * معرفات المناطق/المراحل هنا نسخ ثابتة مطابقة لـ world/regions.js و
 * world/levels.js (المراحل الخمس اليدوية + 12 منطقة × 4 مراحل).
 *
 * نموذج الحالة (قابل للتسلسل JSON كما هو، يُحفظ في
 * profile.progress.npcState — save.js يدمجه وينقّيه بـ normalizeNpcState،
 * فحفظ v1 بلا حقول v2 يرحَّل آمنًا بقيم افتراضية):
 *   { version:2, met:{npcId:عدد مرات اللقاء}, flags:{اسم:true},
 *     quests:{ questId:{status, progress, updatedAt} },
 *     relations:{npcId:-100..100}, reputation:-100..100,
 *     decisions:{decisionId:{optionId, at}},
 *     memories:{npcId:{helped, refused, lastHelpAt}} }
 * القرارات المؤثرة (NPC_DECISIONS، قرار لكل شخصية) تظهر خيارًا إضافيًا
 * في جذر الحوار، وعواقبها محفوظة وتغيّر التحية وهدف المهمة ومكافأتها
 * ونهاية حدثها الجانبي (sideEventEnding/claimSideEventEnding).
 * شكل quests مطابق تمامًا لـ save.js (QUEST_STATUSES + setQuest)، فيستطيع
 * play.js مزامنتها إلى الحفظ بـ save.setQuest(id, status, progress) دون
 * تعارض مع مهام القائمة الحالية (main/bestiary/...) لأن معرفاتنا تبدأ بـ side-.
 *
 * كل الدوال نقية: تأخذ الحالة وتعيد حالة جديدة (لا تعديل في المكان)،
 * والمكافآت/الآثار تُعاد كقائمة effects إعلانية يطبّقها play.js مرة واحدة
 * (addMotes/addXp/addItem/banner) — الوحدة نفسها لا تلمس الحفظ.
 * لا موسيقى في أي مكان؛ النصوص عربية RTL فقط.
 */

export const NPC_STATE_VERSION = 2; // v2: قرارات مؤثرة + علاقات + سمعة + ذاكرة مساعدات

/** نصوص واجهة الحوار/المهام (يمكن نقلها لاحقًا إلى i18n.js بنفس المفاتيح). */
export const NPC_STRINGS_AR = {
  talk: 'تحدث', questAvailable: 'مهمة جانبية جديدة', questAccepted: 'قُبلت المهمة',
  questReady: 'اكتمل هدف المهمة — عد إلى صاحبها', questCompleted: 'اكتملت المهمة الجانبية',
  questProgress: 'تقدم المهمة', reward: 'المكافأة', motes: 'جمرة', xp: 'خبرة',
  leave: 'إلى اللقاء', accept: 'أقبل المهمة', decline: 'ليس الآن',
  decision: 'قرار مصيري', decisionMade: 'سُجّل قرارك وسيتذكره أهل هذا المكان',
  relation: 'العلاقة', reputation: 'السمعة', endingReady: 'نهاية حدث جانبي بانتظارك',
};

/* ------------------------------------------------------------ بناء الحوار */
/**
 * يبني شجرة حوار موحّدة لكل شخصية من سطورها الخاصة:
 *   root ─┬─ lore (حكاية المكان) ── root/bye
 *         ├─ quest-offer / quest-active / quest-ready / quest-done
 *         │    (تظهر بحسب حالة المهمة عبر when)
 *         └─ bye (نهاية)
 * عقدة: { id, speaker:'npc', textAr, choices:[{id, textAr, next, when?, effect?}] }
 * next=null يعني إنهاء الحوار. effect إعلاني يفسّره play.js + هذه الوحدة
 * (acceptQuest/turnInQuest يغيّران حالة المهمة هنا أيضًا).
 */
function makeDialogue(lines) {
  const back = { id: 'back', textAr: 'حدثني عن شيء آخر', next: 'root' };
  const byeChoice = { id: 'bye', textAr: NPC_STRINGS_AR.leave, next: 'bye' };
  return {
    start: 'root',
    nodes: {
      root: {
        id: 'root', speaker: 'npc', textAr: lines.greeting,
        choices: [
          { id: 'ask-place', textAr: lines.askPlace || 'ما حكاية هذا المكان؟', next: 'lore' },
          { id: 'ask-quest', textAr: lines.askQuest || 'هل تحتاج مساعدة؟', next: 'quest-offer', when: { questStatus: 'available' } },
          { id: 'ask-progress', textAr: 'كيف تسير مهمتي؟', next: 'quest-active', when: { questStatus: 'active' } },
          { id: 'turn-in', textAr: 'أنجزت ما طلبته', next: 'quest-ready', when: { questStatus: 'ready' } },
          { id: 'ask-after', textAr: 'كيف حالك بعد مهمتنا؟', next: 'quest-done', when: { questStatus: 'completed' } },
          byeChoice,
        ],
      },
      lore: {
        id: 'lore', speaker: 'npc', textAr: lines.lore,
        choices: [back, byeChoice],
      },
      'quest-offer': {
        id: 'quest-offer', speaker: 'npc', textAr: lines.questOffer,
        choices: [
          { id: 'accept', textAr: NPC_STRINGS_AR.accept, next: 'quest-accepted', effect: { type: 'acceptQuest' } },
          { id: 'decline', textAr: NPC_STRINGS_AR.decline, next: 'root' },
        ],
      },
      'quest-accepted': {
        id: 'quest-accepted', speaker: 'npc', textAr: lines.questAccepted,
        choices: [back, byeChoice],
      },
      'quest-active': {
        id: 'quest-active', speaker: 'npc', textAr: lines.questActive,
        choices: [back, byeChoice],
      },
      'quest-ready': {
        id: 'quest-ready', speaker: 'npc', textAr: lines.questReady,
        choices: [
          { id: 'claim', textAr: 'خذ ما طلبته', next: 'quest-done', effect: { type: 'turnInQuest' } },
        ],
      },
      'quest-done': {
        id: 'quest-done', speaker: 'npc', textAr: lines.questDone,
        choices: [back, byeChoice],
      },
      bye: {
        id: 'bye', speaker: 'npc', textAr: lines.farewell,
        choices: [{ id: 'end', textAr: 'وداعًا', next: null }],
      },
    },
  };
}

/* ------------------------------------------------------------- المهام */
/**
 * مهمة جانبية: objective.type ∈ slay|collect|secrets|clearStage
 *   slay:       اهزم count عدوًا (في regionId إن حُددت)
 *   collect:    اجمع count من target ('mote' = جمرات)
 *   secrets:    اعثر على count مخبأ سري (في stageId إن حُددت)
 *   clearStage: أنهِ مرحلة stageId (count=1)
 * reward متوافقة مع save.js: motes→addMotes، xp→addXp،
 * items→addItem (معرفات items.js: ember_flask/lumen_vial/ward_tonic/swift_elixir).
 */
const Q = (id, npcId, titleAr, descAr, objective, reward) =>
  ({ id, npcId, titleAr, descAr, objective, reward });

export const SIDE_QUESTS = [
  Q('side-ashen-embers', 'npc-warden-ashen', 'جمرات الحصن الأخيرة',
    'اجمع 25 جمرة نور في حصن الرماد قبل أن تخبو.',
    { type: 'collect', target: 'mote', count: 25, stageId: 'ashen' },
    { motes: 30, xp: 40, items: { ember_flask: 1 } }),
  Q('side-glow-blooms', 'npc-herbalist-glow', 'أزهار لا تنام',
    'اهزم 8 من وحوش غابة التوهج حتى تعود الأزهار للتنفس.',
    { type: 'slay', count: 8, stageId: 'glow' },
    { motes: 40, xp: 50, items: { lumen_vial: 1 } }),
  Q('side-forest-roots', 'npc-keeper-forest', 'جذور الصمت',
    'اعثر على مخبأين سريين في الغابة المنسية.',
    { type: 'secrets', count: 2, regionId: 'forgotten-forest' },
    { motes: 60, xp: 70, items: { ward_tonic: 1 } }),
  Q('side-ash-valley-wind', 'npc-smith-ash', 'رماد على الريح',
    'اهزم 12 عدوًا في وادي الرماد.',
    { type: 'slay', count: 12, regionId: 'ash-valley' },
    { motes: 70, xp: 80, items: { ember_flask: 1 } }),
  Q('side-mines-lanterns', 'npc-miner-hollow', 'فوانيس الأعماق',
    'اجمع 60 جمرة في المناجم الجوفاء لإضاءة النفق الأخير.',
    { type: 'collect', target: 'mote', count: 60, regionId: 'hollow-mines' },
    { motes: 90, xp: 90, items: { lumen_vial: 1 } }),
  Q('side-crimson-thorns', 'npc-exile-crimson', 'شوك القرمز',
    'اهزم 15 عدوًا في الأرض القرمزية.',
    { type: 'slay', count: 15, regionId: 'crimson-land' },
    { motes: 100, xp: 110, items: { swift_elixir: 1 } }),
  Q('side-drowned-crown', 'npc-diver-drowned', 'تاج لا يغرق',
    'أنهِ مرحلة «بوابة الغرق» في المملكة الغارقة.',
    { type: 'clearStage', count: 1, stageId: 'drowned-kingdom-1' },
    { motes: 110, xp: 120, items: { lumen_vial: 1, ward_tonic: 1 } }),
  Q('side-frozen-bells', 'npc-bellkeeper-frozen', 'أجراس الصقيع',
    'اعثر على 3 مخابئ سرية في الكاتدرائية المتجمدة.',
    { type: 'secrets', count: 3, regionId: 'frozen-cathedral' },
    { motes: 130, xp: 140, items: { ward_tonic: 1 } }),
  Q('side-library-index', 'npc-librarian-cursed', 'فهرس اللعنة',
    'اجمع 90 جمرة في المكتبة الملعونة ثمنًا لصفحة واحدة.',
    { type: 'collect', target: 'mote', count: 90, regionId: 'cursed-library' },
    { motes: 150, xp: 160, items: { lumen_vial: 2 } }),
  Q('side-shadow-mirrors', 'npc-shade-shadow', 'مرايا العدم',
    'اهزم 18 عدوًا في عالم الظل دون أن يسبقك ظلك.',
    { type: 'slay', count: 18, regionId: 'shadow-world' },
    { motes: 170, xp: 180, items: { swift_elixir: 1, ember_flask: 1 } }),
  Q('side-castle-walls', 'npc-captain-castle', 'أسوار الذاكرة',
    'أنهِ مرحلة «أسوار الذاكرة» في القلعة القديمة.',
    { type: 'clearStage', count: 1, stageId: 'old-castle-1' },
    { motes: 180, xp: 190, items: { ward_tonic: 2 } }),
  Q('side-abyss-light', 'npc-lantern-abyss', 'نور الهاوية',
    'اعثر على 3 مخابئ سرية في الأعماق السحيقة.',
    { type: 'secrets', count: 3, regionId: 'deep-abyss' },
    { motes: 200, xp: 210, items: { lumen_vial: 2 } }),
  Q('side-gardens-seasons', 'npc-gardener-gardens', 'شجرة الفصول',
    'اجمع 120 جمرة في الحدائق الضائعة.',
    { type: 'collect', target: 'mote', count: 120, regionId: 'lost-gardens' },
    { motes: 220, xp: 230, items: { ember_flask: 2 } }),
  Q('side-empire-shards', 'npc-heir-empire', 'شظايا العرش',
    'اهزم 22 عدوًا في الإمبراطورية المكسورة.',
    { type: 'slay', count: 22, regionId: 'broken-empire' },
    { motes: 300, xp: 320, items: { lumen_vial: 2, ward_tonic: 1, swift_elixir: 1 } }),
];
export const SIDE_QUEST_BY_ID = Object.fromEntries(SIDE_QUESTS.map((q) => [q.id, q]));

/* ----------------------------------------------------------- الشخصيات */
/**
 * شخصية: موزعة على مرحلة بعينها (stageId + stageIndex لمطابقة LEVELS:
 * اليدوية 0..4 ثم مناطق 5..52). spawnHint إرشادي لـ play.js: ضع الشخصية
 * قرب نقطة آمنة (entry/checkpoint/portal) بإزاحة بلاطات، لأن تخطيط
 * المراحل المولّدة يختلف — لا إحداثيات ثابتة هنا.
 */
const N = (id, nameAr, titleAr, regionId, stageId, stageIndex, color, questId, lines, anchor = 'entry') => ({
  id, nameAr, titleAr, regionId, stageId, stageIndex, color, questId,
  spawnHint: { anchor, offsetTiles: 4 },
  dialogue: makeDialogue(lines),
});

export const NPC_DEFS = [
  N('npc-warden-ashen', 'حارس الحصن', 'آخر حراس حصن الرماد', 'ashen', 'ashen', 0, '#ffb37a', 'side-ashen-embers', {
    greeting: 'قف يا حامل الجمرة... لم أرَ نورًا يمشي على قدمين منذ سقط الحصن.',
    lore: 'كان هذا الحصن أول ما أُطفئ. الرماد هنا لا يبرد، بل ينتظر من ينفخ فيه.',
    questOffer: 'جمرات النور مبعثرة في الحصن. اجمع خمسًا وعشرين منها وسأعطيك من مؤونتي.',
    questAccepted: 'على مهلك. الجمرة التي تُجمع بعجلة تخبو بسرعة.',
    questActive: 'ما زالت الجمرات تناديك من بين الحجارة. أكمل الجمع.',
    questReady: 'أشمّ رائحة النور عليك. أحسنت يا حامل الجمرة.',
    questDone: 'الحصن يتنفس من جديد بفضلك. واصل الطريق.',
    farewell: 'ليحفظ النور خطاك.',
  }),
  N('npc-herbalist-glow', 'عشّابة التوهج', 'جامعة أزهار النور', 'glow', 'glow', 1, '#9fffc0', 'side-glow-blooms', {
    greeting: 'أهلًا بك في غابتي. لا تدس على الأزهار، إنها تستمع.',
    lore: 'أزهار النور تستعيد جمرتك إن وقفت في ضوئها. الغابة تعطي من يحترمها.',
    questOffer: 'الوحوش تخنق الأزهار. اهزم ثمانية منها وستزهر الغابة لك.',
    questAccepted: 'شكرًا. الأزهار ستشكرك بطريقتها.',
    questActive: 'الأزهار ما زالت منكمشة. بقي القليل.',
    questReady: 'انظر! بدأت تتفتح. هذا عملك أنت.',
    questDone: 'الغابة تذكر اسمك الآن. عد متى شئت.',
    farewell: 'امشِ بخفة، فالأرض هنا نائمة.',
  }),
  N('npc-keeper-forest', 'حارسة الجذور', 'ابنة الغابة المنسية', 'forgotten-forest', 'forgotten-forest-1', 5, '#57d68f', 'side-forest-roots', {
    greeting: 'من يوقظ الجذور؟ آه... حامل جمرة. الغابة لم تنسَ أمثالك.',
    lore: 'جذورٌ نسيت الشمس وهمسٌ لا ينقطع. كل مخبأ هنا قلبٌ صغير يخفق.',
    questOffer: 'اعثر على مخبأين سريين في غابتي، وسأريك أن النسيان ليس موتًا.',
    questAccepted: 'ابحث حيث لا يبحث أحد: فوق، وتحت، وخلف الهمس.',
    questActive: 'الجذور تشعر بخطاك. لم تجد القلبين بعد.',
    questReady: 'وجدتهما. الغابة تفتح لك ذراعيها.',
    questDone: 'صارت الغابة تعرفك. لن تضيع فيها بعد اليوم.',
    farewell: 'الهمس يرافقك.',
  }),
  N('npc-smith-ash', 'حدّاد الوادي', 'صانع من جمر لا ينطفئ', 'ash-valley', 'ash-valley-1', 9, '#ff9a4d', 'side-ash-valley-wind', {
    greeting: 'إن كنت تبحث عن سيف، فالرماد أكل كل حديدي. بقيت يداي فقط.',
    lore: 'رمادٌ يهبط كالثلج فوق جمرٍ لم ينطفئ. الريح هنا تحمل ما تريد وتترك ما تريد.',
    questOffer: 'الوحوش تقطع طريق قوافلي. اهزم اثني عشر منها وأصلح لك ما ينكسر.',
    questAccepted: 'اضرب بقوة، فالرماد لا يرحم المترددين.',
    questActive: 'أسمع صليل قتالك من بعيد. أكمل.',
    questReady: 'طريق القوافل آمن أخيرًا. خذ أجرك.',
    questDone: 'إن انكسر شيء في طريقك، عد إليّ.',
    farewell: 'انتبه لريح الرماد.',
  }),
  N('npc-miner-hollow', 'عامل المنجم الأخير', 'حارس فوانيس الأعماق', 'hollow-mines', 'hollow-mines-1', 13, '#ffc46b', 'side-mines-lanterns', {
    greeting: 'لا تطفئ فانوسك هنا يا فتى. الظلام في المناجم له أسنان.',
    lore: 'أنفاقٌ تحفظ صدى المعاول منذ قرون. أزهار النور ملاذك، فلا تبتعد عنها طويلًا.',
    questOffer: 'النفق الأخير مظلم. اجمع ستين جمرة لأشعل فوانيسه من جديد.',
    questAccepted: 'ستون جمرة... عدّها جيدًا، فالمنجم يحب الدقة.',
    questActive: 'الفوانيس تنتظر. كم جمعت حتى الآن؟',
    questReady: 'هذا يكفي لإضاءة النفق كله. بارك الله فيك.',
    questDone: 'النفق مضيء، والصدى صار ألطف.',
    farewell: 'ابقَ قرب النور.',
  }, 'checkpoint'),
  N('npc-exile-crimson', 'منفيّ القرمز', 'شاعر الأرض الحمراء', 'crimson-land', 'crimson-land-1', 17, '#ff8a6b', 'side-crimson-thorns', {
    greeting: 'أرضٌ حمراء وضيفٌ يحمل نورًا... قصيدة لم أكتبها بعد.',
    lore: 'تربةٌ حمراء تشرب ضوء الغروب ولا ترتوي. نُفيت هنا لأن شعري أزعج الملوك.',
    questOffer: 'اهزم خمسة عشر وحشًا من شوك هذه الأرض، وأهديك أسرع ما عندي.',
    questAccepted: 'قاتل كأنك تكتب بيتًا أخيرًا.',
    questActive: 'الشوك ما زال يجرح الطريق. أكمل يا بطل القصيدة.',
    questReady: 'اكتملت القصيدة، وكنت أنت قافيتها.',
    questDone: 'سأروي حكايتك لكل منفيّ يمر من هنا.',
    farewell: 'لا تدع الغروب يشرب نورك.',
  }),
  N('npc-diver-drowned', 'غوّاصة المملكة', 'حارسة تاج الأعماق', 'drowned-kingdom', 'drowned-kingdom-1', 21, '#7fe0ff', 'side-drowned-crown', {
    greeting: 'تنفس ببطء. الماء هنا يسمع الأفكار.',
    lore: 'قصورٌ تنام تحت الماء وتحلم بالهواء. كنت أخدم الملكة، والآن أخدم ذكراها.',
    questOffer: 'اعبر بوابة الغرق وأنهِ المرحلة، وسأمنحك ما أنقذته من خزائن الملكة.',
    questAccepted: 'التيار قوي، لكن جمرتك أقوى.',
    questActive: 'البوابة تنتظرك في نهاية القاعات الغارقة.',
    questReady: 'عبرتَ حيث غرق الفرسان. خذ مكافأتك.',
    questDone: 'الملكة كانت ستحبك. أنا متأكدة.',
    farewell: 'اصعد نحو الهواء دائمًا.',
  }),
  N('npc-bellkeeper-frozen', 'قارعة الأجراس', 'آخر أصوات الكاتدرائية', 'frozen-cathedral', 'frozen-cathedral-1', 25, '#cfeeff', 'side-frozen-bells', {
    greeting: 'اسمع... الجرس يقرع وحده حين يقترب حامل نور.',
    lore: 'ترانيمُ تجمّدت في الهواء قبل أن تكتمل. كل مخبأ هنا نغمة ضائعة.',
    questOffer: 'اعثر على ثلاثة مخابئ سرية، وستكتمل الترنيمة أخيرًا.',
    questAccepted: 'ابحث حيث يصمت الجليد.',
    questActive: 'نغمتان ناقصتان بعد... أم واحدة؟ أكمل البحث.',
    questReady: 'أسمعها! الترنيمة اكتملت بفضلك.',
    questDone: 'الكاتدرائية تغني الآن. شكرًا لك.',
    farewell: 'ليكن صوتك دافئًا في البرد.',
  }, 'checkpoint'),
  N('npc-librarian-cursed', 'أمينة المكتبة', 'قارئة الكتاب الأخير', 'cursed-library', 'cursed-library-1', 29, '#c9a6ff', 'side-library-index', {
    greeting: 'اصمت. الكتب تقرأ قارئها قبل أن يفتحها، وأنت صفحة صاخبة.',
    lore: 'كل كتاب هنا لعنة مؤجلة. الفهرس وحده يعرف أين تنتهي كل لعنة.',
    questOffer: 'اجمع تسعين جمرة، ثمن قراءة صفحة واحدة من الفهرس.',
    questAccepted: 'تسعون جمرة. لا تقرأ شيئًا في الطريق.',
    questActive: 'الفهرس ينتظر ثمنه. الجمرات أولًا.',
    questReady: 'الثمن كامل. الصفحة تقول: ستنجو. هذا كل شيء.',
    questDone: 'عدتَ؟ الكتب بدأت تكتب عنك.',
    farewell: 'أغلق الباب خلفك بهدوء.',
  }),
  N('npc-shade-shadow', 'الظل المنفصل', 'ظلٌ بلا صاحب', 'shadow-world', 'shadow-world-1', 33, '#b08cff', 'side-shadow-mirrors', {
    greeting: 'أخيرًا... شخصٌ ظلّه يمشي خلفه لا أمامه. غريب.',
    lore: 'هنا تسبق الظلالُ أصحابَها بخطوة. أنا ظلٌ فقد صاحبه منذ قرون.',
    questOffer: 'اهزم ثمانية عشر وحشًا، وربما أجد بينهم من يشبه صاحبي.',
    questAccepted: 'سأمشي خلفك. لا تلتفت كثيرًا.',
    questActive: 'المرايا تراقبك. أكمل، فأنا أعدّ معك.',
    questReady: 'لم أجده، لكنني وجدت صديقًا. خذ هذا.',
    questDone: 'ظلك الآن يعرف اسمي. هذا يكفيني.',
    farewell: 'امشِ نحو النور، وسأتبعك من بعيد.',
  }),
  N('npc-captain-castle', 'قائد الحرس', 'حارس أسوار الذاكرة', 'old-castle', 'old-castle-1', 37, '#ffd17d', 'side-castle-walls', {
    greeting: 'قف عندك! ... جمرة؟ إذن أنت من كنا ننتظره على الأسوار.',
    lore: 'حجارةٌ تتذكّر كل حصارٍ وكل وليمة. القلعة لا تنسى، وأنا لا أنام.',
    questOffer: 'طهّر أسوار الذاكرة وأنهِ المرحلة، وسأفتح لك مخزن الحرس.',
    questAccepted: 'بشجاعة الفرسان، يا حامل الجمرة.',
    questActive: 'الأسوار ما زالت تناديك. أكمل المهمة.',
    questReady: 'القلعة آمنة الليلة. تستحق مكافأتك.',
    questDone: 'اسمك سيُحفر على حجر الأسوار.',
    farewell: 'القلعة تحرس ظهرك.',
  }),
  N('npc-lantern-abyss', 'حامل فانوس الهاوية', 'نورٌ يولد من العتمة', 'deep-abyss', 'deep-abyss-1', 41, '#7fe8ff', 'side-abyss-light', {
    greeting: 'لا تخف من الضغط. الخوف وحده يسحق الصوت هنا.',
    lore: 'ضغطٌ يسحق الصوت ونورٌ يولد من العتمة. فانوسي آخر ما بقي من مدينة غارقة.',
    questOffer: 'اعثر على ثلاثة مخابئ في الأعماق، وسأقسم معك نور فانوسي.',
    questAccepted: 'انزل ببطء، فالهاوية تكره العجلة.',
    questActive: 'فانوسي يراك من بعيد. أكمل البحث.',
    questReady: 'نورك صار كنوري. خذ نصيبك.',
    questDone: 'الأعماق أقل وحشة الآن.',
    farewell: 'اصعد، فالسطح يشتاق إليك.',
  }, 'checkpoint'),
  N('npc-gardener-gardens', 'بستاني الفصول', 'زارع الورد في غير فصله', 'lost-gardens', 'lost-gardens-1', 45, '#ffb8d9', 'side-gardens-seasons', {
    greeting: 'وردة في الشتاء وضيف في غير موسمه... أهلًا بك في حدائقي الضائعة.',
    lore: 'وردٌ يزهر في غير فصله وينسى اسمه. نافورة النسيان تشرب الذكريات، فاحذرها.',
    questOffer: 'اجمع مئة وعشرين جمرة لأسقي شجرة الفصول قبل أن تنسى الربيع.',
    questAccepted: 'اجمعها كما تجمع الندى: بصبر.',
    questActive: 'الشجرة عطشى بعد. أكمل الجمع.',
    questReady: 'انظر! أزهرت الفصول الأربعة معًا.',
    questDone: 'حدائقي تذكرك الآن، وهذا نادر هنا.',
    farewell: 'لا تشرب من نافورة النسيان.',
  }),
  N('npc-heir-empire', 'وريث العرش المكسور', 'آخر أبناء الإمبراطورية', 'broken-empire', 'broken-empire-1', 49, '#ffcf6b', 'side-empire-shards', {
    greeting: 'أنا وريث عرشٍ منقسم... وأنت تحمل النور الذي ينتظره الجميع.',
    lore: 'عرشٌ منقسم ونورٌ ينتظر من يجمعه. أطلالنا تحكي ما لا تجرؤ الكتب على قوله.',
    questOffer: 'اهزم اثنين وعشرين عدوًا في الإمبراطورية، وسأمنحك كنز العائلة الأخير.',
    questAccepted: 'قاتل من أجل تاجٍ لم يُصنع بعد.',
    questActive: 'الإمبراطورية تراقبك. أكمل يا حامل النور.',
    questReady: 'أثبتَّ أن النور ما زال يستحق العرش.',
    questDone: 'حين يُجمع النور، سيكون لك مكان في القاعة.',
    farewell: 'التاج المكسور ينتظرك في النهاية.',
  }, 'portal'),
];
export const NPC_BY_ID = Object.fromEntries(NPC_DEFS.map((n) => [n.id, n]));

/* ------------------------------------------------- قرارات مؤثرة (v2) */
/**
 * قرار واحد لكل شخصية (14 قرارًا)، يظهر كخيار حوار إضافي في جذر الحوار
 * ما دام طور المهمة ضمن gate ولم يُتخذ بعد. كل خيار عواقب محفوظة:
 *   relation/reputation: دلتا محفوظة (علاقة الشخصية / سمعة عامة)
 *   flags: أعلام قصصية دائمة يقرأها play/menu/الأحداث
 *   reward: مكافأة فورية تخرج effect grantReward (يطبّقها play مرة واحدة)
 *   questCountDelta: يغيّر هدف المهمة فعليًا (effectiveObjectiveCount)
 *   questRewardMul: يضرب مكافأة المهمة (effectiveQuestReward)
 *   laterGreetingAr: تحية الشخصية بعد القرار — تتذكر ما فعلته
 * endingAr: نص نهاية الحدث الجانبي بحسب انحياز الخيار (kind/selfish).
 */
const O = (id, textAr, replyAr, laterGreetingAr, fx = {}) => ({
  id, textAr, replyAr, laterGreetingAr,
  alignment: fx.alignment || 'neutral',
  relation: fx.relation || 0, reputation: fx.reputation || 0,
  flags: fx.flags || [], reward: fx.reward || null,
  questCountDelta: fx.questCountDelta || 0,
  questRewardMul: fx.questRewardMul || 1,
});
const D = (id, npcId, titleAr, promptAr, gate, options, endingAr) =>
  ({ id, npcId, titleAr, promptAr, gate, options, endingAr });

export const NPC_DECISIONS = [
  D('dec-warden-pledge', 'npc-warden-ashen', 'عهد الحصن',
    'قبل أن تذهب... هل تعدني أن تعيد جمرات الحصن لأهله، أم أنك تجمعها لنفسك؟',
    ['available', 'active'], [
      O('pledge', 'أعدك: الجمرات للحصن وأهله',
        'إذن سأرشدك لأقرب الجمرات. الحصن يثق بك الآن.',
        'حامل الجمرة الذي وفى بعهده... الحصن يفتح لك أبوابه.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -5, flags: ['warden-pledged'] }),
      O('demand', 'ادفع لي أولًا، ثم نتكلم',
        'خذ. لكن الحصن لا ينسى من ساومه على نوره.',
        'جئت تطلب المزيد؟ الحصن ما زال يذكر مساومتك.',
        { alignment: 'selfish', relation: -15, reputation: -5, questCountDelta: 5, reward: { motes: 40, xp: 0, items: {} } }),
    ], {
      kind: 'أُعيدت جمرات الحصن إلى أهلها، وصار اسمك يُنقش على بوابته.',
      selfish: 'بقيت جمرات الحصن ناقصة، ويُروى أن حامل نورٍ ساوم الحارس على نوره.',
    }),
  D('dec-herbalist-blooms', 'npc-herbalist-glow', 'أزهار لا تُقطف',
    'أزهار النور نادرة وثمينة. هل تحميها معي، أم تقطفها وتبيعها؟',
    ['available', 'active'], [
      O('protect', 'سأحميها، لا تُقطف أبدًا',
        'الغابة سمعتك. ستخف الوحوش عن أزهارنا بفضلك.',
        'حامية الأزهار عادت. الأزهار تتفتح لاستقبالك.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -2, flags: ['blooms-protected'] }),
      O('harvest', 'أقطفها الآن، فالثمن مغرٍ',
        'لا... خذ قارورتك وارحل. الغابة ستذكر هذا.',
        'الأزهار تنكمش حين تقترب. ما زالت تذكر يديك.',
        { alignment: 'selfish', relation: -20, reputation: -5, questRewardMul: 0.9, flags: ['blooms-harvested'], reward: { motes: 30, xp: 0, items: { lumen_vial: 1 } } }),
    ], {
      kind: 'ازدهرت غابة التوهج من جديد، وصارت أزهارها تضيء طريق كل عابر.',
      selfish: 'ذبلت أزهار النور في مواضع القطف، وصارت الغابة أظلم مما كانت.',
    }),
  D('dec-keeper-roots', 'npc-keeper-forest', 'عهد الجذور',
    'المخابئ قلوب الغابة. إن وعدتني ألا تؤذيها، دللتك على أقربها.',
    ['available', 'active'], [
      O('promise', 'أعدك أن أحفظ قلوب الغابة',
        'إذن اسمع الهمس: قلبٌ واحد يكفي لتعرفك الغابة.',
        'الغابة تعرف خطاك ولا تخفي عنك شيئًا.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -1, flags: ['roots-promised'] }),
      O('take-root', 'آخذ جذرًا نادرًا لنفسي',
        'خذ منشّطك... لكن الجذور أغلقت قلبها عنك.',
        'الجذور صامتة معك اليوم. الصمت عقابها.',
        { alignment: 'selfish', relation: -15, reputation: -5, flags: ['root-taken'], reward: { motes: 0, xp: 0, items: { ward_tonic: 1 } } }),
    ], {
      kind: 'صارت الغابة المنسية تفتح دروبها لك ولكل من يحفظ عهد الجذور.',
      selfish: 'أغلقت الغابة قلوبها، ويضلّ فيها الآن حتى من يعرفها.',
    }),
  D('dec-smith-forge', 'npc-smith-ash', 'نار المسبك',
    'مسبكي يحتاج من ينفخ ناره. تساعدني، أم تبيعني خردة الطريق؟',
    ['available', 'active'], [
      O('help-forge', 'أساعدك في إشعال المسبك',
        'يدان قويتان! أجرك عندي سيكون أثقل مما تتوقع.',
        'شريك المسبك عاد. النار ترحب بك.',
        { alignment: 'kind', relation: 20, reputation: 5, questRewardMul: 1.3, flags: ['forge-helped'] }),
      O('sell-scrap', 'أبيعك الخردة بسعرها',
        'خذ جمراتك. لكن لا تنتظر كرم الحدادين بعد اليوم.',
        'تاجر الخردة... المسبك يعرفك ولا يحبك.',
        { alignment: 'selfish', relation: -10, questRewardMul: 0.9, reward: { motes: 60, xp: 0, items: {} } }),
    ], {
      kind: 'عاد مسبك الوادي يضيء الليل، وصارت قوافله تحمل اسمك مع الحديد.',
      selfish: 'خبت نار المسبك، وبقي وادي الرماد بلا حداد يصلح ما ينكسر.',
    }),
  D('dec-miner-lanterns', 'npc-miner-hollow', 'زيت الفوانيس',
    'زيت فوانيسي يكفي نصف النفق. تقاسمني زيتك، أم تبيعني إياه؟',
    ['available', 'active'], [
      O('share-oil', 'نتقاسم الزيت، النفق للجميع',
        'بارك الله فيك. بهذا الزيت نحتاج جمرات أقل بكثير.',
        'رفيق النفق المضيء... الفوانيس تبتسم لك.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -15, flags: ['oil-shared'] }),
      O('charge-oil', 'الزيت بثمنه يا عامل المنجم',
        'خذ ثمنك. الظلام أرحم من بعض البشر.',
        'بائع الزيت عاد. الفوانيس تخفت عند مرورك.',
        { alignment: 'selfish', relation: -15, reputation: -5, reward: { motes: 70, xp: 0, items: {} } }),
    ], {
      kind: 'أُضيء النفق الأخير كله، وصار عمال المناجم يسمونه نفق الكريم.',
      selfish: 'بقي نصف النفق مظلمًا، ويُقال إن فوانيسه تخفت غضبًا.',
    }),
  D('dec-exile-poem', 'npc-exile-crimson', 'قصيدة المنفيّ',
    'كتبت قصيدة عنك. أتسمعها كاملة، أم تسخر من شاعر منفيّ؟',
    ['completed'], [
      O('listen', 'أسمعها كاملة، بيتًا بيتًا',
        'لم يسمعني أحد هكذا منذ نُفيت. هذه القصيدة لك الآن.',
        'بطل قصيدتي عاد. الأرض الحمراء تبتسم.',
        { alignment: 'kind', relation: 25, reputation: 10, flags: ['poem-heard'], reward: { motes: 0, xp: 30, items: {} } }),
      O('mock', 'قصائد المنفيين لا تُطعم خبزًا',
        'خذ جمراتي وارحل. سأكتب عنك بيتًا آخر... أقسى.',
        'الساخر عاد. الشوك يميل نحوك اليوم.',
        { alignment: 'selfish', relation: -25, reputation: -10, flags: ['exile-mocked'], reward: { motes: 50, xp: 0, items: {} } }),
    ], {
      kind: 'انتشرت قصيدة المنفيّ في الأرض الحمراء، وصار اسمك فيها نورًا لا يُنسى.',
      selfish: 'كتب المنفيّ هجاءً فيك، ويردده كل عابر في الأرض القرمزية.',
    }),
  D('dec-diver-crown', 'npc-diver-drowned', 'شظية التاج',
    'وجدت شظية من تاج الملكة. أعيدها لقبرها، أم تحتفظ بها كنزًا؟',
    ['available', 'active'], [
      O('return-shard', 'نعيدها إلى الملكة، فهي لها',
        'الملكة ترتاح الآن. خزائنها ستفتح لك بسخاء.',
        'حارسة ذكرى الملكة ترحب بك في القاعات الغارقة.',
        { alignment: 'kind', relation: 25, reputation: 10, questRewardMul: 1.25, flags: ['crown-returned'] }),
      O('keep-shard', 'الشظية لي، فأنا من وجدها',
        'كما تشاء... لكن الماء صار أبرد حولك.',
        'سارق التاج يسبح هنا. التيار يدفعك بعيدًا.',
        { alignment: 'selfish', relation: -30, reputation: -10, questRewardMul: 0.85, flags: ['crown-kept'], reward: { motes: 120, xp: 40, items: {} } }),
    ], {
      kind: 'اكتمل تاج الملكة الغارقة، وهدأت التيارات حول قصرها إلى الأبد.',
      selfish: 'ما زالت الملكة تبحث عن شظيتها، والتيارات تعاند كل سبّاح.',
    }),
  D('dec-bellkeeper-bell', 'npc-bellkeeper-frozen', 'الجرس الأخير',
    'الجرس الأخير إن قُرع اكتملت الترنيمة، وإن أُسكت نامت الكاتدرائية. ماذا تختار؟',
    ['available', 'active'], [
      O('ring-bell', 'نقرع الجرس وتكتمل الترنيمة',
        'اسمع! النغمات الضائعة تقترب منك الآن.',
        'قارع الجرس الأخير... الكاتدرائية تغني لك.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -1, flags: ['bell-rung'] }),
      O('silence-bell', 'أسكته وآخذ ما في برجه',
        'خذ إكسيرك. الصمت الذي اخترته سيطاردك.',
        'مُسكِت الأجراس... الجليد يصمت عند خطاك.',
        { alignment: 'selfish', relation: -15, reputation: -5, flags: ['bell-silenced'], reward: { motes: 0, xp: 0, items: { swift_elixir: 1 } } }),
    ], {
      kind: 'اكتملت ترنيمة الكاتدرائية المتجمدة، ويُسمع صداها في كل وادٍ قريب.',
      selfish: 'نامت الكاتدرائية في صمت أبدي، وبقيت ترنيمتها ناقصة نغمة.',
    }),
  D('dec-librarian-page', 'npc-librarian-cursed', 'الصفحة المحرّمة',
    'صفحة الفهرس الأخيرة محرّمة. تحترم الحظر، أم تقرأها رغم اللعنة؟',
    ['available', 'active'], [
      O('respect-ban', 'أحترم الحظر، الفهرس يكفيني',
        'حكمة نادرة. سأخفف عنك ثمن الصفحة الأولى.',
        'القارئ الحكيم عاد. الكتب تفسح لك الطريق.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -20, flags: ['ban-respected'] }),
      O('read-page', 'أقرأها، المعرفة تستحق',
        'قرأتها إذن. اللعنة تعرف اسمك الآن... والخبرة أيضًا.',
        'الكتب تهمس باسمك. بعضها يضحك.',
        { alignment: 'selfish', relation: -20, reputation: -5, flags: ['forbidden-page-read'], reward: { motes: 0, xp: 120, items: {} } }),
    ], {
      kind: 'بقيت لعنة المكتبة نائمة، وصار الفهرس يدلّ القراء الحذرين على النجاة.',
      selfish: 'استيقظت لعنة الصفحة الأخيرة، وصارت الكتب تقرأ قرّاءها بصوت أعلى.',
    }),
  D('dec-shade-promise', 'npc-shade-shadow', 'وعد الظل',
    'إن وعدتني أن تبحث عن صاحبي، مشيت خلفك حارسًا. وإن طردتني، رحلت.',
    ['available', 'active'], [
      O('promise-shade', 'أعدك أن أبحث عن صاحبك',
        'إذن أنا ظلك الثاني. مكافأتك عندي ستكون أكبر.',
        'صديقي الذي وعدني... ظلك يبتسم لك.',
        { alignment: 'kind', relation: 25, reputation: 5, questRewardMul: 1.2, flags: ['shade-promised'] }),
      O('banish-shade', 'ارحل، لا أريد ظلًا غريبًا',
        'خذ جمراتي إذن... وابقَ وحيدًا مع ظلك.',
        'المرايا فارغة اليوم. حتى ظلك يبتعد عنك.',
        { alignment: 'selfish', relation: -35, reputation: -5, questRewardMul: 0.8, flags: ['shade-banished'], reward: { motes: 100, xp: 0, items: { ember_flask: 1 } } }),
    ], {
      kind: 'وجد الظل المنفصل صاحبًا جديدًا يمشي خلفه، فلم يعد وحيدًا.',
      selfish: 'تاه الظل المنفصل بين المرايا، وصارت ظلال عالم الظل أعدى من قبل.',
    }),
  D('dec-captain-oath', 'npc-captain-castle', 'قسم الأسوار',
    'أقسم على حماية القلعة، أم تطلب أجر المرتزقة؟',
    ['available', 'active'], [
      O('swear-oath', 'أقسم أن أحمي أسوارها',
        'فارسٌ إذن! مخزن الحرس سيكرمك كما يليق.',
        'فارس الأسوار عاد. الحرس يحييك.',
        { alignment: 'kind', relation: 20, reputation: 10, questRewardMul: 1.2, flags: ['walls-oath'] }),
      O('demand-wages', 'أجر المرتزقة، مقدمًا',
        'خذ أجرك. الأسوار لا تثق بالمرتزقة.',
        'المرتزق عاد يطلب المزيد. الحرس يراقبك.',
        { alignment: 'selfish', relation: -10, reputation: -5, reward: { motes: 90, xp: 0, items: {} } }),
    ], {
      kind: 'صارت أسوار الذاكرة تحمل اسم فارسٍ أقسم على حمايتها فوفى.',
      selfish: 'بقيت القلعة بلا فارس، ويُروى أن مرتزقًا قبض أجره ورحل.',
    }),
  D('dec-lantern-abyss', 'npc-lantern-abyss', 'نور الفانوس',
    'فانوسي يحتاج زيتًا من مخابئ الأعماق. تقاسمني نورك، أم تأخذ زيتي؟',
    ['available', 'active'], [
      O('share-light', 'نتقاسم النور، فالهاوية واسعة',
        'نورك يدلني على أقرب مخبأ. شكرًا يا رفيق الأعماق.',
        'رفيق النور عاد. الهاوية أقل وحشة معك.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -1, flags: ['abyss-light-shared'] }),
      O('take-oil', 'آخذ الزيت، فانوسي أولى',
        'خذ قارورتيك... واترك فانوسي يخبو.',
        'فانوسي يخفت عند مرورك. ما زال يذكر.',
        { alignment: 'selfish', relation: -20, reputation: -5, flags: ['abyss-oil-taken'], reward: { motes: 0, xp: 0, items: { lumen_vial: 2 } } }),
    ], {
      kind: 'صار فانوس الهاوية منارة تهدي كل نازل إلى الأعماق السحيقة.',
      selfish: 'خبا فانوس الهاوية، وصارت الأعماق أظلم على كل من ينزلها.',
    }),
  D('dec-gardener-fountain', 'npc-gardener-gardens', 'نافورة النسيان',
    'نافورة النسيان تشرب الذكريات. تحرسها معي، أم تشرب منها لتنسى ألمك؟',
    ['available', 'active'], [
      O('guard-fountain', 'أحرسها، الذكريات أمانة',
        'إذن شجرة الفصول ستعطيك جمراتها بسهولة أكبر.',
        'حارس الذكريات عاد. الحدائق تذكرك بالخير.',
        { alignment: 'kind', relation: 20, reputation: 5, questCountDelta: -30, flags: ['fountain-guarded'] }),
      O('drink-fountain', 'أشرب لأنسى، ولو قليلًا',
        'شربت إذن... ستكسب خبرة، وتخسر شيئًا لا تعرفه.',
        'الحدائق تنسى اسمك أحيانًا. كما طلبت.',
        { alignment: 'selfish', relation: -20, reputation: -5, flags: ['fountain-drunk'], reward: { motes: 0, xp: 80, items: {} } }),
    ], {
      kind: 'حُفظت ذكريات الحدائق الضائعة، وصارت شجرة الفصول تزهر في موعدها.',
      selfish: 'نسيت الحدائق أسماء زوارها، وصارت فصولها تختلط أكثر فأكثر.',
    }),
  D('dec-heir-throne', 'npc-heir-empire', 'العرش المكسور',
    'حين يُجمع النور، من يجلس على العرش؟ أنا وريثه... أم أنت حامل النور؟',
    ['available', 'active', 'completed'], [
      O('support-heir', 'العرش لك، وأنا سيفك ونورك',
        'إذن كنز العائلة كله تحت أمرك يا حامل النور.',
        'حليف العرش عاد. الإمبراطورية تنهض بفضلك.',
        { alignment: 'kind', relation: 25, reputation: 15, questRewardMul: 1.25, flags: ['heir-supported'] }),
      O('claim-throne', 'العرش لمن جمع النور: لي أنا',
        'خذ كنزًا وارحل... الإمبراطورية لن تنسى طمعك.',
        'المدّعي عاد. الأطلال تصمت عند خطاك.',
        { alignment: 'selfish', relation: -40, reputation: -20, questRewardMul: 0.8, flags: ['throne-claimed'], reward: { motes: 250, xp: 100, items: {} } }),
    ], {
      kind: 'جلس الوريث على عرشٍ جُمع نوره، وصار لك مكان في قاعة العرش إلى الأبد.',
      selfish: 'انقسمت الإمبراطورية من جديد حول مدّعٍ جمع النور ولم يجمع القلوب.',
    }),
];
export const DECISION_BY_ID = Object.fromEntries(NPC_DECISIONS.map((d) => [d.id, d]));
export const DECISION_BY_NPC = Object.fromEntries(NPC_DECISIONS.map((d) => [d.npcId, d]));

/** مستويات العلاقة/السمعة: قيمة -100..100 -> وصف عربي + مضاعف مكافأة. */
export const RELATION_TIERS = [
  { min: 60, tier: 'devoted', labelAr: 'مخلص', rewardMul: 1.3 },
  { min: 20, tier: 'friendly', labelAr: 'صديق', rewardMul: 1.15 },
  { min: -19, tier: 'neutral', labelAr: 'محايد', rewardMul: 1 },
  { min: -59, tier: 'cold', labelAr: 'بارد', rewardMul: 0.9 },
  { min: -100, tier: 'hostile', labelAr: 'عدائي', rewardMul: 0.8 },
];
const tierFor = (value) => RELATION_TIERS.find((t) => value >= t.min) || RELATION_TIERS.at(-1);

/* -------------------------------------------------------------- الحالة */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const QUEST_STATUSES = ['available', 'active', 'completed', 'failed'];

export function createNpcState() {
  return {
    version: NPC_STATE_VERSION, met: {}, flags: {}, quests: {},
    relations: {},      // npcId -> -100..100
    reputation: 0,      // -100..100 سمعة عامة
    decisions: {},      // decisionId -> { optionId, at }
    memories: {},       // npcId -> { helped, refused, lastHelpAt }
  };
}

const clampRelation = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(-100, Math.min(100, n)) : 0;
};

/** تنقية دفاعية لحالة محفوظة: تسقط المعرفات المجهولة والقيم التالفة فقط. */
export function normalizeNpcState(raw) {
  const state = createNpcState();
  if (!isObj(raw)) return state;
  if (isObj(raw.met)) {
    for (const [id, n] of Object.entries(raw.met)) {
      const count = Math.floor(Number(n));
      if (NPC_BY_ID[id] && count > 0) state.met[id] = Math.min(count, 9999);
    }
  }
  if (isObj(raw.flags)) {
    for (const [k, v] of Object.entries(raw.flags)) {
      if (v === true && k.length <= 64 && Object.keys(state.flags).length < 200) {
        state.flags[k] = true;
      }
    }
  }
  // v2: علاقات/سمعة/قرارات/ذاكرة — حفظ v1 يفتقدها فيأخذ الافتراضي الآمن.
  if (isObj(raw.relations)) {
    for (const [id, v] of Object.entries(raw.relations)) {
      if (NPC_BY_ID[id]) state.relations[id] = clampRelation(v);
    }
  }
  state.reputation = clampRelation(raw.reputation);
  if (isObj(raw.decisions)) {
    for (const [id, rec] of Object.entries(raw.decisions)) {
      const def = DECISION_BY_ID[id];
      if (!def || !isObj(rec)) continue;
      if (!def.options.some((o) => o.id === rec.optionId)) continue;
      state.decisions[id] = {
        optionId: rec.optionId,
        at: Math.max(0, Number(rec.at) || 0),
      };
    }
  }
  if (isObj(raw.memories)) {
    for (const [id, m] of Object.entries(raw.memories)) {
      if (!NPC_BY_ID[id] || !isObj(m)) continue;
      state.memories[id] = {
        helped: Math.max(0, Math.min(9999, Math.floor(Number(m.helped) || 0))),
        refused: Math.max(0, Math.min(9999, Math.floor(Number(m.refused) || 0))),
        lastHelpAt: Math.max(0, Number(m.lastHelpAt) || 0),
      };
    }
  }
  if (isObj(raw.quests)) {
    for (const [id, q] of Object.entries(raw.quests)) {
      if (!SIDE_QUEST_BY_ID[id] || !isObj(q) || !QUEST_STATUSES.includes(q.status)) continue;
      state.quests[id] = {
        status: q.status,
        progress: Math.max(0, Math.min(1000000, Number(q.progress) || 0)),
        updatedAt: Math.max(0, Number(q.updatedAt) || 0),
      };
    }
  }
  return state;
}

/* ------------------------------------------- قرارات/علاقات/ذاكرة (v2) */
const nowMsEarly = (opts) => (Number.isFinite(opts?.now) ? opts.now : Date.now());

/** علاقة شخصية: {value, tier, labelAr, rewardMul}. */
export function relationOf(state, npcId) {
  const clean = normalizeNpcState(state);
  const value = clean.relations[npcId] || 0;
  const t = tierFor(value);
  return { npcId, value, tier: t.tier, labelAr: t.labelAr, rewardMul: t.rewardMul };
}

/** السمعة العامة: {value, tier, labelAr}. */
export function reputationOf(state) {
  const clean = normalizeNpcState(state);
  const t = tierFor(clean.reputation);
  return { value: clean.reputation, tier: t.tier, labelAr: t.labelAr };
}

/** القرار المتخذ لشخصية/قرار بعينه، أو null. يعيد {decision, option, at}. */
export function getDecision(state, decisionId) {
  const clean = normalizeNpcState(state);
  const def = DECISION_BY_ID[decisionId];
  const rec = clean.decisions[decisionId];
  if (!def || !rec) return null;
  return { decision: def, option: def.options.find((o) => o.id === rec.optionId), at: rec.at };
}
export const decisionForNpc = (state, npcId) => {
  const def = DECISION_BY_NPC[npcId];
  return def ? getDecision(state, def.id) : null;
};

/** هل القرار متاح الآن؟ (لم يُتخذ + طور المهمة ضمن gate). */
export function isDecisionAvailable(state, decisionId) {
  const clean = normalizeNpcState(state);
  const def = DECISION_BY_ID[decisionId];
  if (!def || clean.decisions[decisionId]) return false;
  const npc = NPC_BY_ID[def.npcId];
  return def.gate.includes(questPhase(clean, npc.questId));
}

/** كل القرارات المتاحة الآن (أو لشخصية واحدة إن حُددت). */
export function availableDecisions(state, npcId = null) {
  const clean = normalizeNpcState(state);
  return NPC_DECISIONS
    .filter((d) => (!npcId || d.npcId === npcId) && isDecisionAvailable(clean, d.id))
    .map((d) => clone(d));
}

/**
 * تسجيل قرار مؤثر (مرة واحدة فقط؛ الثاني يفشل بـ already-decided).
 * يعيد {ok, state, effects, notificationAr, decision, option} — المكافأة
 * الفورية تخرج grantReward فيطبّقها play الحالي دون أي تعديل فيه.
 */
export function recordDecision(state, decisionId, optionId, opts = {}) {
  const clean = normalizeNpcState(state);
  const def = DECISION_BY_ID[decisionId];
  const option = def?.options.find((o) => o.id === optionId);
  if (!def || !option) return { ok: false, reason: 'unknown-decision', state: clean, effects: [] };
  if (clean.decisions[decisionId]) {
    return { ok: false, reason: 'already-decided', state: clean, effects: [] };
  }
  if (!opts.force && !isDecisionAvailable(clean, decisionId)) {
    return { ok: false, reason: 'not-available', state: clean, effects: [] };
  }
  clean.decisions[decisionId] = { optionId, at: nowMsEarly(opts) };
  clean.relations[def.npcId] = clampRelation((clean.relations[def.npcId] || 0) + option.relation);
  clean.reputation = clampRelation(clean.reputation + option.reputation);
  for (const flag of option.flags) clean.flags[flag] = true;
  const effects = [{
    type: 'decisionMade', decisionId, optionId, npcId: def.npcId,
    titleAr: def.titleAr, alignment: option.alignment,
    relation: clean.relations[def.npcId], reputation: clean.reputation,
  }];
  if (option.reward) effects.push({ type: 'grantReward', questId: null, reward: clone(option.reward) });
  return {
    ok: true, state: clean, effects, decision: def, option,
    notificationAr: `${NPC_STRINGS_AR.decisionMade}: ${def.titleAr}`,
  };
}

/**
 * ذاكرة المساعدة: الشخصية تتذكر من ساعدها/رفضها. kind:
 * quest (+15) | rescue (+20) | gift (+8) | accept (+2) | refused (-5).
 * completeQuest/acceptQuest يستدعيانها تلقائيًا؛ play يستطيع استدعاءها
 * لأحداث إنقاذ/هدايا خارج المهام.
 */
const HELP_DELTAS = { quest: 15, rescue: 20, gift: 8, accept: 2, refused: -5 };
export function recordHelp(state, npcId, kind = 'quest', opts = {}) {
  const clean = normalizeNpcState(state);
  if (!NPC_BY_ID[npcId] || !(kind in HELP_DELTAS)) {
    return { ok: false, state: clean, effects: [] };
  }
  const mem = clean.memories[npcId] || { helped: 0, refused: 0, lastHelpAt: 0 };
  if (kind === 'refused') mem.refused += 1;
  else { mem.helped += 1; mem.lastHelpAt = nowMsEarly(opts); }
  clean.memories[npcId] = mem;
  clean.relations[npcId] = clampRelation((clean.relations[npcId] || 0) + HELP_DELTAS[kind]);
  return {
    ok: true, state: clean,
    effects: [{ type: 'relationChanged', npcId, kind, relation: clean.relations[npcId] }],
    relation: relationOf(clean, npcId), memory: { ...mem },
  };
}

/** ذاكرة شخصية + علاقتها في عرض واحد للواجهة. */
export function npcMemoryView(state, npcId) {
  const clean = normalizeNpcState(state);
  const npc = NPC_BY_ID[npcId];
  if (!npc) return null;
  const mem = clean.memories[npcId] || { helped: 0, refused: 0, lastHelpAt: 0 };
  const rel = relationOf(clean, npcId);
  const taken = decisionForNpc(clean, npcId);
  return {
    npcId, nameAr: npc.nameAr, met: clean.met[npcId] || 0,
    helped: mem.helped, refused: mem.refused,
    relation: rel.value, relationTier: rel.tier, relationLabelAr: rel.labelAr,
    decisionId: taken?.decision.id || null,
    decisionOptionId: taken?.option.id || null,
    decisionTitleAr: taken?.decision.titleAr || null,
  };
}
export const listNpcMemoryViews = (state) => NPC_DEFS.map((n) => npcMemoryView(state, n.id));

/** تحية تتذكر: قرار متخذ > علاقة عالية/منخفضة > مساعدات سابقة > الافتراضية. */
export function greetingFor(state, npcId) {
  const clean = normalizeNpcState(state);
  const npc = NPC_BY_ID[npcId];
  if (!npc) return '';
  const taken = decisionForNpc(clean, npcId);
  if (taken?.option.laterGreetingAr) return taken.option.laterGreetingAr;
  const rel = clean.relations[npcId] || 0;
  const mem = clean.memories[npcId];
  if (rel >= 60) return `صديقي المخلص عاد! ${npc.nameAr} لا ينسى من وقف معه.`;
  if (rel >= 20) return `أهلًا بصديقي حامل الجمرة. وجودك يطمئن هذا المكان.`;
  if (rel <= -25) return `أنت مجددًا؟ تحدث بسرعة، فثقتي بك قليلة.`;
  if (mem?.helped > 0) return `أهلًا بمن ساعدني من قبل. ما زلت أذكر معروفك.`;
  if (mem?.refused > 0) return `عدت؟ آمل أنك جئت تساعد هذه المرة.`;
  return npc.dialogue.nodes.root.textAr;
}

/** هدف المهمة الفعلي بعد أثر القرار (لا يقل عن 1). */
export function effectiveObjectiveCount(state, questId) {
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def) return 0;
  const taken = decisionForNpc(state, def.npcId);
  const delta = taken?.option.questCountDelta || 0;
  return Math.max(1, def.objective.count + delta);
}

/**
 * مكافأة المهمة الفعلية: الأساس × مضاعف العلاقة × مضاعف القرار
 * (جمرات/خبرة فقط؛ العناصر ثابتة). علاقة صديق+ ترفعها فعليًا.
 */
export function effectiveQuestReward(state, questId) {
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def) return null;
  const clean = normalizeNpcState(state);
  const relMul = relationOf(clean, def.npcId).rewardMul;
  const taken = decisionForNpc(clean, def.npcId);
  const mul = relMul * (taken?.option.questRewardMul || 1);
  const reward = clone(def.reward);
  reward.motes = Math.round((reward.motes || 0) * mul);
  reward.xp = Math.round((reward.xp || 0) * mul);
  return { ...reward, multiplier: mul };
}

/**
 * نهاية الحدث الجانبي لشخصية بعد إكمال مهمتها: تتغير بحسب انحياز
 * القرار والعلاقة. claimable مرة واحدة (علم ending-claimed:<npcId>).
 * يعيد null قبل إكمال المهمة.
 */
export function sideEventEnding(state, npcId) {
  const clean = normalizeNpcState(state);
  const npc = NPC_BY_ID[npcId];
  if (!npc || questPhase(clean, npc.questId) !== 'completed') return null;
  const def = DECISION_BY_NPC[npcId];
  const taken = decisionForNpc(clean, npcId);
  const alignment = taken?.option.alignment || 'neutral';
  const rel = relationOf(clean, npcId);
  const textAr = def?.endingAr?.[alignment]
    || (alignment === 'kind'
      ? `بقي أثر مساعدتك في ${npc.titleAr} شاهدًا على نورك.`
      : `انتهت حكاية ${npc.nameAr} كما بدأت: بلا نورٍ كافٍ.`);
  const base = SIDE_QUEST_BY_ID[npc.questId].reward;
  const bonusReward = {
    motes: Math.round((base.motes || 0) * 0.5 * rel.rewardMul),
    xp: Math.round((base.xp || 0) * 0.5 * rel.rewardMul),
    items: rel.tier === 'devoted' ? { lumen_vial: 1 } : {},
  };
  return {
    npcId, endingId: `${npcId}:${alignment}:${rel.tier}`,
    titleAr: def ? `نهاية: ${def.titleAr}` : `نهاية حكاية ${npc.nameAr}`,
    textAr, alignment, relationTier: rel.tier, relationLabelAr: rel.labelAr,
    bonusReward, bonusTextAr: rewardTextAr(bonusReward),
    claimable: !clean.flags[`ending-claimed:${npcId}`],
  };
}

/** مطالبة بمكافأة نهاية الحدث الجانبي مرة واحدة فقط. */
export function claimSideEventEnding(state, npcId, opts = {}) {
  const clean = normalizeNpcState(state);
  const ending = sideEventEnding(clean, npcId);
  if (!ending || !ending.claimable) {
    return { ok: false, state: clean, effects: [], ending };
  }
  clean.flags[`ending-claimed:${npcId}`] = true;
  void opts;
  return {
    ok: true, state: clean, ending: { ...ending, claimable: false },
    effects: [
      { type: 'grantReward', questId: null, reward: clone(ending.bonusReward) },
      { type: 'sideEndingClaimed', npcId, endingId: ending.endingId, titleAr: ending.titleAr },
    ],
    notificationAr: `${ending.titleAr} — ${ending.bonusTextAr}`,
  };
}

/* ------------------------------------------------------------ الاستعلام */
export const getNpc = (npcId) => NPC_BY_ID[npcId] || null;
export const getSideQuest = (questId) => SIDE_QUEST_BY_ID[questId] || null;
export const npcsForStage = (stageId) => NPC_DEFS.filter((n) => n.stageId === stageId);
export const npcsForRegion = (regionId) => NPC_DEFS.filter((n) => n.regionId === regionId);

/** الشخصيات المتاحة عند مرحلة معينة (stageIndex الحالي أو قبله). */
export function availableNpcs(stageIndex) {
  const idx = Number.isFinite(stageIndex) ? stageIndex : 0;
  return NPC_DEFS.filter((n) => n.stageIndex <= idx);
}

/**
 * حالة مهمة مشتقة: 'available'|'active'|'ready'|'completed'|'failed'
 * (ready = الهدف اكتمل وبانتظار التسليم عند الشخصية).
 */
export function questPhase(state, questId) {
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def) return null;
  const clean = normalizeNpcState(state);
  const q = clean.quests[questId];
  if (!q) return 'available';
  if (q.status === 'active' && q.progress >= effectiveObjectiveCount(clean, questId)) return 'ready';
  return q.status;
}

/** عرض مهمة للواجهة: تعريف + تقدم + نص عربي جاهز. */
export function questView(state, questId) {
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def) return null;
  const clean = normalizeNpcState(state);
  const q = clean.quests[questId] || { status: 'available', progress: 0, updatedAt: 0 };
  const required = effectiveObjectiveCount(clean, questId);
  const progress = Math.min(q.progress, required);
  const reward = effectiveQuestReward(clean, questId);
  return {
    ...clone(def), status: q.status, phase: questPhase(clean, questId),
    progress, required, baseRequired: def.objective.count,
    remaining: Math.max(0, required - progress),
    progressTextAr: `${progress} / ${required}`,
    reward, rewardTextAr: rewardTextAr(reward),
    relation: relationOf(clean, def.npcId),
  };
}

export function rewardTextAr(reward) {
  if (!isObj(reward)) return '';
  const parts = [];
  if (reward.motes) parts.push(`+${reward.motes} ${NPC_STRINGS_AR.motes}`);
  if (reward.xp) parts.push(`+${reward.xp} ${NPC_STRINGS_AR.xp}`);
  for (const [itemId, n] of Object.entries(reward.items || {})) parts.push(`${itemId} ×${n}`);
  return parts.join(' · ');
}

/** كل المهام الجانبية مع حالتها (لشاشة مهام في القائمة). */
export const listQuestViews = (state) => SIDE_QUESTS.map((q) => questView(state, q.id));

/* ------------------------------------------------------- قبول/تقدم/إكمال */
const nowMs = (opts) => (Number.isFinite(opts?.now) ? opts.now : Date.now());

export function acceptQuest(state, questId, opts = {}) {
  const clean = normalizeNpcState(state);
  if (!SIDE_QUEST_BY_ID[questId] || questPhase(clean, questId) !== 'available') {
    return { ok: false, state: clean, effects: [] };
  }
  clean.quests[questId] = { status: 'active', progress: 0, updatedAt: nowMs(opts) };
  const def = SIDE_QUEST_BY_ID[questId];
  const helped = recordHelp(clean, def.npcId, 'accept', opts);
  return {
    ok: true, state: helped.state,
    effects: [{ type: 'questAccepted', questId, titleAr: def.titleAr }, ...helped.effects],
    notificationAr: `${NPC_STRINGS_AR.questAccepted}: ${def.titleAr}`,
  };
}

/**
 * تسجيل تقدم من أحداث اللعب. event:
 *   { type:'slay'|'collect'|'secrets'|'clearStage', amount?=1,
 *     target?, stageId?, regionId? }
 * يطابق المهام النشطة فقط؛ يعيد {state, updated:[questView...], effects}.
 * effect questReady يصلح لبنر play.js مرة واحدة عند اكتمال الهدف.
 */
export function recordQuestProgress(state, event, opts = {}) {
  const clean = normalizeNpcState(state);
  const updated = [], effects = [];
  if (!isObj(event) || !event.type) return { state: clean, updated, effects };
  const amount = Math.max(0, Math.floor(Number(event.amount) || 1));
  if (!amount) return { state: clean, updated, effects };
  for (const def of SIDE_QUESTS) {
    const q = clean.quests[def.id];
    if (!q || q.status !== 'active') continue;
    const o = def.objective;
    if (o.type !== event.type) continue;
    if (o.target && event.target && o.target !== event.target) continue;
    if (o.stageId && event.stageId && o.stageId !== event.stageId) continue;
    if (o.regionId && event.regionId && o.regionId !== event.regionId) continue;
    const required = effectiveObjectiveCount(clean, def.id);
    const wasReady = q.progress >= required;
    q.progress = Math.min(required, q.progress + amount);
    q.updatedAt = nowMs(opts);
    updated.push(questView(clean, def.id));
    if (!wasReady && q.progress >= required) {
      effects.push({ type: 'questReady', questId: def.id, titleAr: def.titleAr });
    }
  }
  return { state: clean, updated, effects };
}

/**
 * إكمال/تسليم مهمة جاهزة. المكافأة تُعاد كـ effect واحد
 * {type:'grantReward', questId, reward} يطبّقه play.js مرة واحدة؛
 * الاستدعاء الثاني يفشل (completed) فلا مكافأة مكررة.
 */
export function completeQuest(state, questId, opts = {}) {
  const clean = normalizeNpcState(state);
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def || questPhase(clean, questId) !== 'ready') {
    return { ok: false, state: clean, effects: [], reward: null };
  }
  clean.quests[questId] = {
    status: 'completed',
    progress: effectiveObjectiveCount(clean, questId),
    updatedAt: nowMs(opts),
  };
  // المكافأة الفعلية (علاقة × قرار) قبل تسجيل مساعدة الإكمال نفسها.
  const reward = effectiveQuestReward(clean, questId);
  const helped = recordHelp(clean, def.npcId, 'quest', opts);
  const ending = sideEventEnding(helped.state, def.npcId);
  return {
    ok: true, state: helped.state, reward, ending,
    effects: [
      { type: 'grantReward', questId, reward },
      { type: 'questCompleted', questId, titleAr: def.titleAr },
      ...helped.effects,
      ...(ending ? [{ type: 'sideEndingAvailable', npcId: def.npcId, endingId: ending.endingId, titleAr: ending.titleAr }] : []),
    ],
    notificationAr: `${NPC_STRINGS_AR.questCompleted}: ${def.titleAr} (${rewardTextAr(reward)})`,
  };
}

/* --------------------------------------------------------------- الحوار */
/** جلسة حوار عابرة (لا تُحفظ): { npcId, nodeId, done } */
function nodeView(state, npc, nodeId) {
  const clean = normalizeNpcState(state);
  const phase = questPhase(clean, npc.questId);
  const base = {
    npcId: npc.id, nameAr: npc.nameAr, titleAr: npc.titleAr,
    speaker: 'npc', questPhase: phase,
    relation: relationOf(clean, npc.id), reputation: reputationOf(clean),
  };
  // عقدة قرار مؤثر (اصطناعية): خياراتها تسجّل القرار عبر advanceDialogue.
  if (typeof nodeId === 'string' && nodeId.startsWith('decision:')) {
    const def = DECISION_BY_ID[nodeId.slice('decision:'.length)];
    if (!def || def.npcId !== npc.id) return null;
    const taken = getDecision(clean, def.id);
    if (taken) {
      return {
        ...base, nodeId, textAr: taken.option.replyAr,
        choices: [
          { id: 'back', textAr: 'حدثني عن شيء آخر', next: 'root' },
          { id: 'bye', textAr: NPC_STRINGS_AR.leave, next: 'bye' },
        ],
      };
    }
    return {
      ...base, nodeId, textAr: def.promptAr, decisionId: def.id,
      choices: def.options.map((o) => ({
        id: `decision-option:${o.id}`, textAr: o.textAr, next: nodeId,
      })),
    };
  }
  // عقدة نهاية حدث جانبي: نص النهاية + مطالبة بالمكافأة مرة واحدة.
  if (nodeId === 'ending') {
    const ending = sideEventEnding(clean, npc.id);
    if (!ending) return null;
    return {
      ...base, nodeId, textAr: ending.textAr, ending,
      choices: [
        ...(ending.claimable
          ? [{ id: 'claim-ending', textAr: `أقبل مكافأة النهاية (${ending.bonusTextAr})`, next: 'root' }]
          : []),
        { id: 'back', textAr: 'حدثني عن شيء آخر', next: 'root' },
        { id: 'bye', textAr: NPC_STRINGS_AR.leave, next: 'bye' },
      ],
    };
  }
  const node = npc.dialogue.nodes[nodeId];
  if (!node) return null;
  const choices = node.choices
    .filter((c) => !c.when || c.when.questStatus === phase)
    .map((c) => ({ id: c.id, textAr: c.textAr, next: c.next }));
  if (nodeId === 'root') {
    const def = DECISION_BY_NPC[npc.id];
    if (def && isDecisionAvailable(clean, def.id)) {
      choices.splice(choices.length - 1, 0, {
        id: 'decision', textAr: `${NPC_STRINGS_AR.decision}: ${def.titleAr}`,
        next: `decision:${def.id}`,
      });
    }
    const ending = sideEventEnding(clean, npc.id);
    if (ending?.claimable) {
      choices.splice(choices.length - 1, 0, {
        id: 'ask-ending', textAr: NPC_STRINGS_AR.endingReady, next: 'ending',
      });
    }
  }
  return {
    ...base, nodeId: node.id,
    // التحية تتذكر القرارات والمساعدات السابقة.
    textAr: nodeId === 'root' ? greetingFor(clean, npc.id) : node.textAr,
    choices,
  };
}

/**
 * بدء حوار: يزيد عدّاد اللقاء، يعيد {ok, state, session, node, effects}.
 * node.choices مرشّحة بحسب حالة المهمة — اعرضها كما هي (RTL).
 */
export function startDialogue(state, npcId, opts = {}) {
  const clean = normalizeNpcState(state);
  const npc = NPC_BY_ID[npcId];
  if (!npc) return { ok: false, state: clean, session: null, node: null, effects: [] };
  clean.met[npcId] = (clean.met[npcId] || 0) + 1;
  const session = { npcId, nodeId: npc.dialogue.start, done: false };
  void opts;
  return {
    ok: true, state: clean, session,
    node: nodeView(clean, npc, session.nodeId),
    effects: [{ type: 'dialogueStarted', npcId }],
  };
}

/**
 * تقدم الحوار باختيار. choiceId مطلوب إن تعددت الخيارات؛ إن كان خيار
 * واحدًا يمكن حذفه. يعيد {ok, state, session, node|null, effects,
 * notificationAr?} — node=null و session.done=true عند انتهاء الحوار.
 * آثار acceptQuest/turnInQuest تُنفّذ على الحالة هنا وتُبلَّغ في effects.
 */
export function advanceDialogue(state, session, choiceId = null, opts = {}) {
  const clean = normalizeNpcState(state);
  const npc = session && NPC_BY_ID[session.npcId];
  if (!npc || session.done) return { ok: false, state: clean, session, node: null, effects: [] };
  const view = nodeView(clean, npc, session.nodeId);
  if (!view) return { ok: false, state: clean, session, node: null, effects: [] };
  const rawNode = npc.dialogue.nodes[session.nodeId];
  let choice = view.choices.find((c) => c.id === choiceId);
  if (!choice && choiceId == null && view.choices.length === 1) choice = view.choices[0];
  if (!choice) return { ok: false, state: clean, session, node: view, effects: [] };
  const rawChoice = rawNode?.choices.find((c) => c.id === choice.id);

  let nextState = clean, effects = [], notificationAr;
  // خيار قرار مؤثر: يسجّل العواقب ويبقى في عقدة القرار لعرض الرد.
  if (choice.id.startsWith('decision-option:') && view.decisionId) {
    const r = recordDecision(nextState, view.decisionId,
      choice.id.slice('decision-option:'.length), opts);
    if (!r.ok) return { ok: false, state: clean, session, node: view, effects: [] };
    const nextSession = { npcId: npc.id, nodeId: session.nodeId, done: false };
    return {
      ok: true, state: r.state, session: nextSession,
      node: nodeView(r.state, npc, session.nodeId),
      effects: r.effects, notificationAr: r.notificationAr,
      decision: r.decision, option: r.option,
    };
  }
  if (choice.id === 'claim-ending') {
    const r = claimSideEventEnding(nextState, npc.id, opts);
    nextState = r.state; effects = r.effects; notificationAr = r.notificationAr;
  }
  if (choice.id === 'decline') {
    const r = recordHelp(nextState, npc.id, 'refused', opts);
    nextState = r.state; effects = [...effects, ...r.effects];
  }
  const effect = rawChoice?.effect;
  if (effect?.type === 'acceptQuest') {
    const r = acceptQuest(nextState, npc.questId, opts);
    nextState = r.state; effects = r.effects; notificationAr = r.notificationAr;
  } else if (effect?.type === 'turnInQuest') {
    const r = completeQuest(nextState, npc.questId, opts);
    nextState = r.state; effects = r.effects; notificationAr = r.notificationAr;
  } else if (effect) {
    effects = [{ ...effect, npcId: npc.id }];
  }

  if (choice.next == null) {
    return {
      ok: true, state: nextState,
      session: { npcId: npc.id, nodeId: session.nodeId, done: true },
      node: null, effects, notificationAr,
    };
  }
  const nextSession = { npcId: npc.id, nodeId: choice.next, done: false };
  return {
    ok: true, state: nextState, session: nextSession,
    node: nodeView(nextState, npc, choice.next), effects, notificationAr,
  };
}

/** اختصار دلالي لاختيار صريح (نفس advanceDialogue). */
export const chooseDialogue = (state, session, choiceId, opts) =>
  advanceDialogue(state, session, choiceId, opts);

/* ------------------------------------------------------------ التحقق الذاتي */
/** فحص بنيوي للبيانات (للاختبارات): يعيد قائمة أخطاء، فارغة = سليم. */
export function validateNpcData() {
  const errors = [];
  const npcIds = new Set(), questIds = new Set();
  for (const q of SIDE_QUESTS) {
    if (questIds.has(q.id)) errors.push(`duplicate quest ${q.id}`);
    questIds.add(q.id);
    if (!q.id.startsWith('side-')) errors.push(`quest id must start side-: ${q.id}`);
    if (!(q.objective.count > 0)) errors.push(`quest ${q.id}: bad count`);
    if (!q.titleAr || !q.descAr) errors.push(`quest ${q.id}: missing Arabic text`);
  }
  for (const npc of NPC_DEFS) {
    if (npcIds.has(npc.id)) errors.push(`duplicate npc ${npc.id}`);
    npcIds.add(npc.id);
    const quest = SIDE_QUEST_BY_ID[npc.questId];
    if (!quest) errors.push(`${npc.id}: unknown quest ${npc.questId}`);
    else if (quest.npcId !== npc.id) errors.push(`${npc.id}: quest ${quest.id} points to ${quest.npcId}`);
    const { start, nodes } = npc.dialogue;
    if (!nodes[start]) errors.push(`${npc.id}: missing start node`);
    for (const node of Object.values(nodes)) {
      if (!node.textAr) errors.push(`${npc.id}/${node.id}: missing textAr`);
      if (!node.choices.length) errors.push(`${npc.id}/${node.id}: no choices`);
      for (const c of node.choices) {
        if (c.next !== null && !nodes[c.next]) errors.push(`${npc.id}/${node.id}: bad next ${c.next}`);
        if (!c.textAr) errors.push(`${npc.id}/${node.id}/${c.id}: missing choice textAr`);
      }
    }
  }
  for (const q of SIDE_QUESTS) if (!NPC_BY_ID[q.npcId]) errors.push(`quest ${q.id}: unknown npc`);
  // قرارات مؤثرة: معرفات فريدة، شخصية صحيحة، خياران على الأقل، نص عربي،
  // عواقب فعلية (علاقة/سمعة/علم/مكافأة/أثر مهمة) في كل خيار.
  const decisionIds = new Set();
  const VALID_ITEMS = ['ember_flask', 'lumen_vial', 'ward_tonic', 'swift_elixir'];
  for (const d of NPC_DECISIONS) {
    if (decisionIds.has(d.id)) errors.push(`duplicate decision ${d.id}`);
    decisionIds.add(d.id);
    if (!NPC_BY_ID[d.npcId]) errors.push(`${d.id}: unknown npc ${d.npcId}`);
    if (!d.titleAr || !d.promptAr) errors.push(`${d.id}: missing Arabic text`);
    if (!Array.isArray(d.gate) || !d.gate.length) errors.push(`${d.id}: empty gate`);
    if (!d.options || d.options.length < 2) errors.push(`${d.id}: needs >=2 options`);
    const optIds = new Set();
    for (const o of d.options || []) {
      if (optIds.has(o.id)) errors.push(`${d.id}: duplicate option ${o.id}`);
      optIds.add(o.id);
      if (!o.textAr || !o.replyAr || !o.laterGreetingAr) {
        errors.push(`${d.id}/${o.id}: missing Arabic text`);
      }
      const consequential = o.relation || o.reputation || o.flags.length ||
        o.reward || o.questCountDelta || o.questRewardMul !== 1;
      if (!consequential) errors.push(`${d.id}/${o.id}: no consequence`);
      for (const itemId of Object.keys(o.reward?.items || {})) {
        if (!VALID_ITEMS.includes(itemId)) errors.push(`${d.id}/${o.id}: bad item ${itemId}`);
      }
    }
    if (!d.endingAr?.kind || !d.endingAr?.selfish) errors.push(`${d.id}: missing endings`);
  }
  if (NPC_DECISIONS.length < 8) errors.push('need at least 8 decisions');
  return errors;
}

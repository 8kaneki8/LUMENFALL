/**
 * LUMENFALL :: core/npcs.js
 * شخصيات غير قابلة للعب (NPCs): حوار عربي متفرّع بسيط + مهام جانبية صغيرة.
 *
 * وحدة نقية تمامًا: لا DOM ولا Canvas ولا localStorage ولا استيرادات، حتى
 * تُختبر في Node مباشرة ولا تسحب وحدات الرسم (regions.js تستورد parallax/art).
 * معرفات المناطق/المراحل هنا نسخ ثابتة مطابقة لـ world/regions.js و
 * world/levels.js (المراحل الخمس اليدوية + 12 منطقة × 4 مراحل).
 *
 * نموذج الحالة (قابل للتسلسل JSON كما هو، يُحفظ مثلًا في
 * profile.progress.npcState — mergeDefaults في save.js يحفظ المفاتيح
 * المجهولة، فلا يكسر الحفظ القديم ولا يحتاج ترحيلًا):
 *   { version, met:{npcId:عدد مرات اللقاء}, flags:{اسم:true},
 *     quests:{ questId:{status, progress, updatedAt} } }
 * شكل quests مطابق تمامًا لـ save.js (QUEST_STATUSES + setQuest)، فيستطيع
 * play.js مزامنتها إلى الحفظ بـ save.setQuest(id, status, progress) دون
 * تعارض مع مهام القائمة الحالية (main/bestiary/...) لأن معرفاتنا تبدأ بـ side-.
 *
 * كل الدوال نقية: تأخذ الحالة وتعيد حالة جديدة (لا تعديل في المكان)،
 * والمكافآت/الآثار تُعاد كقائمة effects إعلانية يطبّقها play.js مرة واحدة
 * (addMotes/addXp/addItem/banner) — الوحدة نفسها لا تلمس الحفظ.
 * لا موسيقى في أي مكان؛ النصوص عربية RTL فقط.
 */

export const NPC_STATE_VERSION = 1;

/** نصوص واجهة الحوار/المهام (يمكن نقلها لاحقًا إلى i18n.js بنفس المفاتيح). */
export const NPC_STRINGS_AR = {
  talk: 'تحدث', questAvailable: 'مهمة جانبية جديدة', questAccepted: 'قُبلت المهمة',
  questReady: 'اكتمل هدف المهمة — عد إلى صاحبها', questCompleted: 'اكتملت المهمة الجانبية',
  questProgress: 'تقدم المهمة', reward: 'المكافأة', motes: 'جمرة', xp: 'خبرة',
  leave: 'إلى اللقاء', accept: 'أقبل المهمة', decline: 'ليس الآن',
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

/* -------------------------------------------------------------- الحالة */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const QUEST_STATUSES = ['available', 'active', 'completed', 'failed'];

export function createNpcState() {
  return { version: NPC_STATE_VERSION, met: {}, flags: {}, quests: {} };
}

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
    for (const [k, v] of Object.entries(raw.flags)) if (v === true) state.flags[k] = true;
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
  const q = normalizeNpcState(state).quests[questId];
  if (!q) return 'available';
  if (q.status === 'active' && q.progress >= def.objective.count) return 'ready';
  return q.status;
}

/** عرض مهمة للواجهة: تعريف + تقدم + نص عربي جاهز. */
export function questView(state, questId) {
  const def = SIDE_QUEST_BY_ID[questId];
  if (!def) return null;
  const clean = normalizeNpcState(state);
  const q = clean.quests[questId] || { status: 'available', progress: 0, updatedAt: 0 };
  const required = def.objective.count;
  const progress = Math.min(q.progress, required);
  return {
    ...clone(def), status: q.status, phase: questPhase(clean, questId),
    progress, required, remaining: Math.max(0, required - progress),
    progressTextAr: `${progress} / ${required}`,
    rewardTextAr: rewardTextAr(def.reward),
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
  return {
    ok: true, state: clean,
    effects: [{ type: 'questAccepted', questId, titleAr: def.titleAr }],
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
    const wasReady = q.progress >= o.count;
    q.progress = Math.min(o.count, q.progress + amount);
    q.updatedAt = nowMs(opts);
    updated.push(questView(clean, def.id));
    if (!wasReady && q.progress >= o.count) {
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
    status: 'completed', progress: def.objective.count, updatedAt: nowMs(opts),
  };
  const reward = clone(def.reward);
  return {
    ok: true, state: clean, reward,
    effects: [
      { type: 'grantReward', questId, reward },
      { type: 'questCompleted', questId, titleAr: def.titleAr },
    ],
    notificationAr: `${NPC_STRINGS_AR.questCompleted}: ${def.titleAr} (${rewardTextAr(reward)})`,
  };
}

/* --------------------------------------------------------------- الحوار */
/** جلسة حوار عابرة (لا تُحفظ): { npcId, nodeId, done } */
function nodeView(state, npc, nodeId) {
  const node = npc.dialogue.nodes[nodeId];
  if (!node) return null;
  const phase = questPhase(state, npc.questId);
  const choices = node.choices
    .filter((c) => !c.when || c.when.questStatus === phase)
    .map((c) => ({ id: c.id, textAr: c.textAr, next: c.next }));
  return {
    npcId: npc.id, nameAr: npc.nameAr, titleAr: npc.titleAr,
    nodeId: node.id, speaker: node.speaker, textAr: node.textAr, choices,
    questPhase: phase,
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
  const rawChoice = rawNode.choices.find((c) => c.id === choice.id);

  let nextState = clean, effects = [], notificationAr;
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
  return errors;
}

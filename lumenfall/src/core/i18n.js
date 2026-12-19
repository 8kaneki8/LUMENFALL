/**
 * LUMENFALL :: core/i18n.js
 * Minimal two-language UI strings (English / Arabic). The game world, stage
 * names in credits and proper nouns stay as authored; every interactive
 * label routes through t() so the whole interface can flip to Arabic + RTL
 * text shaping without touching gameplay code.
 *
 * Arabic strings are drawn with letter-spacing disabled (see ui/text):
 * per-character drawing would break Arabic letter joining.
 */

export const LANGUAGES = ['en', 'ar'];

const STRINGS = {
  en: {
    newGame: 'New Game', continue: 'Continue', levelSelect: 'Level Select',
    achievements: 'Achievements', settings: 'Settings', credits: 'Credits',
    back: 'Back', none: 'None', resume: 'Resume', locked: 'LOCKED',
    cleared: 'CLEARED', stage: 'STAGE', stageOf: 'STAGE {n} OF {total}',
    motes: 'MOTES', deaths: 'DEATHS', journey: 'JOURNEY',
    on: 'On', off: 'Off',
    screenShake: 'Screen Shake', textScale: 'Text Size', highContrast: 'High Contrast', flashes: 'Flashes',
    damageNumbers: 'Damage Numbers', scanlines: 'Scanlines',
    bloomQuality: 'Bloom Quality', assistMode: 'Assist Mode',
    difficulty: 'Difficulty', aimAssist: 'Aim Assist',
    dodgeWindow: 'Dodge Window', reducedFlashes: 'Reduced Flashes',
    showFps: 'Show FPS', mobileControls: 'Mobile Controls  ▸',
    fullscreen: 'Fullscreen', audioSettings: 'Audio Settings  ▸',
    controls: 'Controls  ▸', language: 'Language',
    bloomOff: 'Off', bloomLow: 'Low', bloomFull: 'Full',
    diffStory: 'Story', diffNormal: 'Normal', diffHard: 'Hard',
    masterVolume: 'Master Volume', music: 'Music',
    soundEffects: 'Sound Effects', ambience: 'Ambience',
    testTone: 'Test Tone',
    enableTouch: 'Enable Touch Controls', buttonSize: 'Button Size',
    buttonOpacity: 'Button Opacity', joystickSensitivity: 'Joystick Sensitivity',
    leftHanded: 'Left-handed Layout', customizePositions: 'Customize Button Positions',
    hideWithGamepad: 'Hide When Gamepad Connected',
    sizeSmall: 'Small', sizeMedium: 'Medium', sizeLarge: 'Large',
    resetDefaults: 'Reset to Defaults',
    freePlay: 'Free Play', returnToMenu: 'Return to Menu',
    paused: 'PAUSED', restartCheckpoint: 'Restart from Checkpoint',
    restartStage: 'Restart Stage', gameplaySettings: 'Gameplay Settings',
    returnToMap: 'Return to Map',
    ember: 'EMBER', secrets: 'SECRETS', map: 'MAP', areaMap: 'AREA MAP',
    mapClose: 'M / TAB  CLOSE',
    pressBegin: 'press any key to begin', pressSkip: 'press any key to skip',
    emberFades: 'THE EMBER FADES',
    returningFlame: 'returning to the last lit flame…',
    stageCleared: 'STAGE CLEARED', time: 'Time', emberMotes: 'Ember Motes',
    foesSlain: 'Foes Slain', damageTaken: 'Damage Taken',
    achievementUnlocked: 'ACHIEVEMENT UNLOCKED',
    confirmNext: 'CONFIRM — next stage', confirmReturn: 'CONFIRM — return',
    enterPortal: 'Enter the portal', claimBoon: 'Claim the Ember boon',
    emberRestored: 'Ember restored', cacheFound: 'Hidden cache found',
    emberLit: 'Ember lit', wayOpens: 'The way opens',
    powerUnlocked: '{name} unlocked',
    hintNavigate: '↑ ↓  navigate   ·   ENTER  select   ·   ESC  back',
    hintAdjust: '← →  adjust   ·   ENTER  toggle   ·   ESC  back',
    hintControls: 'ENTER  rebind   ·   press a key or LEFT CLICK   ·   ESC  back',
    hintCredits: 'any key  ·  back',
    hintMap: '↑ ↓  choose a stage   ·   ENTER  enter   ·   ESC  back',
    hintPause: 'ENTER  select  ·  ESC  resume',
    hintPauseAdjust: '← →  adjust  ·  ESC  back',
    selectStage: 'Select a stage',
    confirmEnter: 'CONFIRM to enter',
    lockedPrior: 'LOCKED — clear the prior stage',
    chaseSky: 'Chase a faster sky',
    controlsSub: 'Keyboard + Mouse · select an action, then press a key or mouse button',
    rebinding: 'REBINDING', pressKeyCancel: 'press a key  ·  ESC to cancel',
    earnedOf: '{n} of {total} earned', unlocked: 'UNLOCKED',
    skyMended: 'THE SKY IS MENDED', skyMendedSub: 'The final guardian has fallen. The Ember endures — NG+ awaits.',
    bindingsReset: 'Bindings reset', noCheckpoint: 'No checkpoint to continue',
    assistOn: 'Assist Mode on', assistOff: 'Assist Mode off',
    fullscreenUnavailable: 'Fullscreen unavailable',
    hiddenAchievement: 'Hidden achievement',
    parTime: 'Par Time', boon: 'Boon', best: 'Best',
    settingsTitle: 'SETTINGS', settingsSub: 'Gameplay, display and accessibility',
    audioTitle: 'AUDIO', audioSub: 'Balance the mix',
    mobileTitle: 'MOBILE CONTROLS', mobileSub: 'Touch layout · responsiveness · accessibility',
    itemUsed: 'Used {name}', itemEmpty: 'No {name} left', itemNoEffect: 'No effect right now',
    consumables: 'Consumables (keys 1-4)', ngPlus: 'New Game Plus', ngPlusSub: 'Replay with your power — foes grow stronger',
    secretRoomFound: 'Secret room found',
  },
  ar: {
    newGame: 'لعبة جديدة', continue: 'متابعة', levelSelect: 'اختيار المرحلة',
    achievements: 'الإنجازات', settings: 'الإعدادات', credits: 'الاعتمادات',
    back: 'رجوع', none: 'لا يوجد', resume: 'استئناف', locked: 'مقفل',
    cleared: 'تم الإنهاء', stage: 'المرحلة', stageOf: 'المرحلة {n} من {total}',
    motes: 'الجمرات', deaths: 'الوفيات', journey: 'الرحلة',
    on: 'تشغيل', off: 'إيقاف',
    screenShake: 'اهتزاز الشاشة', textScale: 'حجم النص', highContrast: 'تباين عالٍ', flashes: 'الومضات',
    damageNumbers: 'أرقام الضرر', scanlines: 'خطوط المسح',
    bloomQuality: 'جودة التوهج', assistMode: 'وضع المساعدة',
    difficulty: 'الصعوبة', aimAssist: 'مساعدة التصويب',
    dodgeWindow: 'نافذة المراوغة', reducedFlashes: 'تقليل الومضات',
    showFps: 'إظهار الإطارات', mobileControls: 'تحكم الجوال  ◂',
    fullscreen: 'ملء الشاشة', audioSettings: 'إعدادات الصوت  ◂',
    controls: 'التحكم  ◂', language: 'اللغة',
    bloomOff: 'إيقاف', bloomLow: 'منخفضة', bloomFull: 'كاملة',
    diffStory: 'قصة', diffNormal: 'عادية', diffHard: 'صعبة',
    masterVolume: 'الصوت الرئيسي', music: 'الموسيقى',
    soundEffects: 'المؤثرات الصوتية', ambience: 'الأجواء',
    testTone: 'نغمة اختبار',
    enableTouch: 'تفعيل تحكم اللمس', buttonSize: 'حجم الأزرار',
    buttonOpacity: 'شفافية الأزرار', joystickSensitivity: 'حساسية العصا',
    leftHanded: 'تخطيط اليد اليسرى', customizePositions: 'تخصيص أماكن الأزرار',
    hideWithGamepad: 'إخفاء مع يد التحكم',
    sizeSmall: 'صغير', sizeMedium: 'متوسط', sizeLarge: 'كبير',
    resetDefaults: 'استعادة الافتراضي',
    freePlay: 'لعب حر', returnToMenu: 'العودة للقائمة',
    paused: 'إيقاف مؤقت', restartCheckpoint: 'إعادة من نقطة الحفظ',
    restartStage: 'إعادة المرحلة', gameplaySettings: 'إعدادات اللعب',
    returnToMap: 'العودة للخريطة',
    ember: 'الجمرة', secrets: 'الأسرار', map: 'الخريطة', areaMap: 'خريطة المنطقة',
    mapClose: 'M / TAB  إغلاق',
    pressBegin: 'اضغط أي زر للبدء', pressSkip: 'اضغط أي زر للتخطي',
    emberFades: 'الجمرة تخبو',
    returningFlame: 'جارٍ العودة إلى آخر شعلة مضيئة…',
    stageCleared: 'اكتملت المرحلة', time: 'الوقت', emberMotes: 'جمرات النور',
    foesSlain: 'الأعداء المهزومون', damageTaken: 'الضرر المتلقى',
    achievementUnlocked: 'تم فتح إنجاز',
    confirmNext: 'تأكيد — المرحلة التالية', confirmReturn: 'تأكيد — عودة',
    enterPortal: 'ادخل البوابة', claimBoon: 'خذ هبة الجمرة',
    emberRestored: 'استُعيدت الجمرة', cacheFound: 'وجدت مخبأً سريًا',
    emberLit: 'أُضيئت الجمرة', wayOpens: 'انفتح الطريق',
    powerUnlocked: 'تم فتح {name}',
    hintNavigate: '↑ ↓  تنقّل   ·   ENTER  اختيار   ·   ESC  رجوع',
    hintAdjust: '← →  تعديل   ·   ENTER  تبديل   ·   ESC  رجوع',
    hintControls: 'ENTER  إعادة تعيين   ·   اضغط زرًا أو نقرة يسار   ·   ESC  رجوع',
    hintCredits: 'أي زر  ·  رجوع',
    hintMap: '↑ ↓  اختر مرحلة   ·   ENTER  دخول   ·   ESC  رجوع',
    hintPause: 'ENTER  اختيار  ·  ESC  استئناف',
    hintPauseAdjust: '← →  تعديل  ·  ESC  رجوع',
    selectStage: 'اختر مرحلة',
    confirmEnter: 'تأكيد للدخول',
    lockedPrior: 'مقفل — أنهِ المرحلة السابقة',
    chaseSky: 'طارد سماءً أسرع',
    controlsSub: 'لوحة مفاتيح وفأرة · اختر إجراءً ثم اضغط زرًا',
    rebinding: 'إعادة التعيين', pressKeyCancel: 'اضغط زرًا  ·  ESC للإلغاء',
    earnedOf: 'تم فتح {n} من {total}', unlocked: 'مفتوح',
    skyMended: 'أُصلحت السماء', skyMendedSub: 'سقط الحارس الأخير. والجمرة باقية — ولعبة جديدة + بانتظارك.',
    bindingsReset: 'تمت استعادة التعيينات', noCheckpoint: 'لا توجد نقطة حفظ للمتابعة',
    assistOn: 'وضع المساعدة يعمل', assistOff: 'وضع المساعدة متوقف',
    fullscreenUnavailable: 'ملء الشاشة غير متاح',
    hiddenAchievement: 'إنجاز مخفي',
    parTime: 'الوقت المستهدف', boon: 'الهبة', best: 'الأفضل',
    settingsTitle: 'الإعدادات', settingsSub: 'اللعب والعرض وإمكانية الوصول',
    audioTitle: 'الصوت', audioSub: 'وازِن المزيج الصوتي',
    mobileTitle: 'تحكم الجوال', mobileSub: 'تخطيط اللمس · الاستجابة · الوصول',
    itemUsed: 'استخدمت {name}', itemEmpty: 'لا يوجد {name}', itemNoEffect: 'لا أثر الآن',
    consumables: 'عناصر استهلاكية (أزرار 1-4)', ngPlus: 'لعبة جديدة +', ngPlusSub: 'أعد اللعب بقوتك — والأعداء أقوى',
    secretRoomFound: 'وجدت غرفة سرية',
  },
};

/** Arabic stage names / hints, keyed by level id (English stays in levels.js). */
export const STAGE_AR = {
  ashen: { name: 'حصن الرماد', hint: 'تحرك بـ A / D · اقفز بـ SPACE · اهجم بالنقرة اليسرى' },
  glow: { name: 'غابة التوهج', hint: 'أزهار النور تستعيد جمرتك — قف في ضوئها' },
  cistern: { name: 'الصهريج الغارق', hint: 'المطاردون المدرعون يصدّون الطلقات — اخترقهم بالاندفاع' },
  tower: { name: 'برج الجرس', hint: 'ابحث عن أثر القفزة المزدوجة للوصول لطرق أعلى' },
  spire: { name: 'برج التاج', hint: 'أتقن كل القوى قبل مواجهة التاج المطفأ' },
};

export const ABILITY_AR = {
  bolt: 'طلقة الجمرة', dash: 'اندفاع الفراغ', wings: 'القفزة المزدوجة',
  nova: 'انفجار النور', glide: 'انزلاق الجمرة',
};

export function isArabic(lang) { return lang === 'ar'; }

/** Translate `key` for `lang`, interpolating {name} placeholders. */
export function t(lang, key, vars = {}) {
  const table = STRINGS[lang] || STRINGS.en;
  let str = table[key] ?? STRINGS.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) str = str.replaceAll(`{${k}}`, String(v));
  return str;
}

/** True when a string contains Arabic-script characters. */
export function hasArabic(str) {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(str));
}

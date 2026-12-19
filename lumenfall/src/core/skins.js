/**
 * LUMENFALL :: core/skins.js
 * سكنات سيندرا (مظاهر الشخصية الرئيسية): كتالوج + منطق نقي قابل للاختبار.
 *
 * وحدة نقية تمامًا: لا DOM ولا localStorage ولا رسم. الحالة تُحفظ في
 * profile.progress.skins وينقّيها save.js بـ normalizeSkinState مع سياق
 * تقدم اللاعب، فيرحَّل أي حفظ قديم (غياب الحقل/شكل بديل/قيم تالفة) بأمان
 * دون فقدان تقدم.
 *
 * شكل الحالة: { version:1, owned:[skinId...], selected:skinId }
 *   - owned: ما اشتراه اللاعب بالجمرات أو مُنح له أو «طالَب» به بعد تحقق
 *     شرط تقدمه (claim). المطالبة مهمة: سكن فُتح بالمراحل/الأسرار يبقى
 *     مملوكًا حتى لو صفّر New Game Plus تقدم المراحل والأسرار.
 *   - selected: السكن المُجهَّز حاليًا؛ التنقية تسقطه للافتراضي إن لم يكن
 *     مملوكًا ولا مستوفيًا شرطه في السياق الممرَّر.
 *
 * شروط الفتح (unlock):
 *   { type:'default' }                 متاح من البداية
 *   { type:'stages', amount:n }        إنجاز n مرحلة (clearedStages)
 *   { type:'secrets', amount:n }       العثور على n سرًّا إجمالًا
 *   { type:'motes', cost:n }           يُشترى بـ n جمرة (رصيد motes)
 *   { type:'gameCompleted' }           إنهاء اللعبة مرة
 *   { type:'ngPlus', amount:n }        بدء دورة NG+ رقم n
 *
 * كل سكن يحمل لوحة ألوان كاملة يقرأها render/art.js (drawCindra) +
 * accessory (إكسسوار رأس) + hairStyle (تسريحة/ضفيرة) + capeLen (طول
 * العباءة) فيتغير السيلويت فعلًا لا اللون فقط. لا موسيقى؛ النصوص عربية.
 */

export const SKIN_STATE_VERSION = 1;
export const DEFAULT_SKIN_ID = 'ember_bearer';

const S = (id, nameAr, descAr, unlock, palette, style) => Object.freeze({
  id, nameAr, descAr,
  unlock: Object.freeze(unlock),
  palette: Object.freeze(palette),
  accessory: style.accessory || 'feather',
  hairStyle: style.hairStyle || 'ponytail',
  capeLen: style.capeLen ?? 1,
  scarf: style.scarf !== false,
});

export const SKIN_DEFS = Object.freeze([
  // الترتيب والألوان مطابقان لتصميم سيندرا المعتمد من محمد (8 سكنات تشيبي).
  S('ember_bearer', 'نجمة البنفسج',
    'قبعة بنفسجية عريضة بنجوم وهلال ذهبي، وعينان وفانوس وشعلة بنفسجية.',
    { type: 'default' },
    { cloak: '#5b21b6', cloakDark: '#2e1065', cloakLight: '#8b5cf6', hood: '#6d28d9',
      trim: '#fbbf24', hair: '#1e1033', skin: '#17102b', eye: '#c084fc',
      flame: '#a855f7', flameCore: '#f3e8ff', lantern: '#7c3aed', metal: '#f59e0b',
      scarf: '#7c3aed', boot: '#24113f' },
    { accessory: 'star_moon', hairStyle: 'mane', capeLen: 1.08 }),

  S('ashen_wanderer', 'روح غابة التوهج',
    'قبعة خضراء كأوراق الغابة بزهرة بيضاء، ونور أخضر في العينين والفانوس والشعلة.',
    { type: 'stages', amount: 3 },
    { cloak: '#2f7a2e', cloakDark: '#17451f', cloakLight: '#65b84a', hood: '#3d8b37',
      trim: '#fef3c7', hair: '#10251c', skin: '#101d18', eye: '#86efac',
      flame: '#4ade80', flameCore: '#ecfdf5', lantern: '#65a30d', metal: '#d6a94f',
      scarf: '#3f9142', boot: '#21351f' },
    { accessory: 'forest_flower', hairStyle: 'mane', capeLen: 1.14 }),

  S('glowwood_sprite', 'جمرة البركان',
    'قبعة داكنة بحواف برتقالية مشتعلة ونجمة نارية، وشعلة برتقالية لا تخبو.',
    { type: 'secrets', amount: 5 },
    { cloak: '#9a3412', cloakDark: '#431407', cloakLight: '#ea580c', hood: '#7c2d12',
      trim: '#fbbf24', hair: '#2b1208', skin: '#1d0f0a', eye: '#fdba74',
      flame: '#f97316', flameCore: '#fff7ed', lantern: '#b45309', metal: '#f59e0b',
      scarf: '#c2410c', boot: '#2f160b' },
    { accessory: 'ember_star', hairStyle: 'mane', capeLen: 1.1 }),

  S('cistern_diver', 'ندفة الصقيع',
    'قبعة زرقاء ثلجية بندفة بلورية ووشاح جليدي، ونور أزرق بارد في كل تفصيلة.',
    { type: 'motes', cost: 150 },
    { cloak: '#2563eb', cloakDark: '#172554', cloakLight: '#7dd3fc', hood: '#3b82f6',
      trim: '#e0f2fe', hair: '#101b38', skin: '#0d1730', eye: '#7dd3fc',
      flame: '#38bdf8', flameCore: '#f0f9ff', lantern: '#2563eb', metal: '#bfdbfe',
      scarf: '#60a5fa', boot: '#172554' },
    { accessory: 'snowflake', hairStyle: 'mane', capeLen: 1.12 }),

  S('bell_choir', 'فجر الذهب',
    'قبعة بيضاء عريضة بنجوم ذهبية ووشاح عاجي، وشعلة شمسية دافئة.',
    { type: 'stages', amount: 12 },
    { cloak: '#f5e6c8', cloakDark: '#a98a5b', cloakLight: '#fffaf0', hood: '#f7ead2',
      trim: '#d97706', hair: '#241b33', skin: '#171126', eye: '#fbbf24',
      flame: '#f59e0b', flameCore: '#fffbeb', lantern: '#d97706', metal: '#fbbf24',
      scarf: '#f3e5c3', boot: '#5b4636' },
    { accessory: 'gold_stars', hairStyle: 'mane', capeLen: 1.16 }),

  S('umbra_veil', 'ورقة الخريف',
    'قبعة حمراء خريفية بورقة مشتعلة ونجمة ذهبية، وشعلة قرمزية حادة.',
    { type: 'secrets', amount: 15 },
    { cloak: '#b91c1c', cloakDark: '#450a0a', cloakLight: '#f97316', hood: '#991b1b',
      trim: '#fbbf24', hair: '#2a0d16', skin: '#1c0a12', eye: '#fca5a5',
      flame: '#ef4444', flameCore: '#fff1f2', lantern: '#b45309', metal: '#f59e0b',
      scarf: '#dc2626', boot: '#331114' },
    { accessory: 'autumn_leaf', hairStyle: 'mane', capeLen: 1.14 }),

  S('phoenix_dawn', 'هلال العتمة',
    'بنفسجي غامق بهلال ونجوم ذهبية، وجه ظل وعينان وشعلة بنفسجية عميقة.',
    { type: 'motes', cost: 450 },
    { cloak: '#4c1d95', cloakDark: '#1e0a45', cloakLight: '#7c3aed', hood: '#5b21b6',
      trim: '#fbbf24', hair: '#150a2e', skin: '#120826', eye: '#c084fc',
      flame: '#9333ea', flameCore: '#f5f3ff', lantern: '#6d28d9', metal: '#c4b5fd',
      scarf: '#6d28d9', boot: '#1d0b3d' },
    { accessory: 'crescent_star', hairStyle: 'mane', capeLen: 1.2 }),

  S('crown_ember', 'زهر اللافندر',
    'قبعة لافندر وردية بزهور ودلايات بلورية، وشعلة وردية بنفسجية ناعمة.',
    { type: 'gameCompleted' },
    { cloak: '#c084fc', cloakDark: '#7e22ce', cloakLight: '#e9d5ff', hood: '#d8b4fe',
      trim: '#f9a8d4', hair: '#2a1745', skin: '#1d1233', eye: '#f0abfc',
      flame: '#e879f9', flameCore: '#fdf4ff', lantern: '#a855f7', metal: '#f9a8d4',
      scarf: '#d8b4fe', boot: '#4a2166' },
    { accessory: 'blossoms', hairStyle: 'mane', capeLen: 1.18 }),
]);

export const SKIN_BY_ID = Object.freeze(
  Object.fromEntries(SKIN_DEFS.map((s) => [s.id, s])),
);
export const SKIN_IDS = Object.freeze(SKIN_DEFS.map((s) => s.id));

export const SKIN_STRINGS_AR = Object.freeze({
  title: 'مظهر سيندرا',
  sub: 'عباءات وجمرات من رحلة أوريليا — المعاينة حية قبل الاختيار',
  equipped: 'مُجهَّز الآن',
  owned: 'مفتوح — ENTER للتجهيز',
  buyable: 'ENTER للشراء والتجهيز',
  locked: 'مقفل بعد',
  bought: 'فُتح المظهر وجهّزته سيندرا',
  equippedToast: 'جهّزت سيندرا المظهر الجديد',
  needMotes: 'جمرات غير كافية لهذا المظهر',
  balance: 'رصيدك',
  motesUnit: 'جمرة',
  hint: 'الأسهم تنقّل · ENTER تجهيز/شراء · ESC رجوع',
  free: 'متاح من البداية',
});

/** تعريف سكن بمعرفه؛ أي معرف مجهول يرجع للافتراضي (لا انهيار أبدًا). */
export function getSkin(id) {
  return SKIN_BY_ID[id] || SKIN_BY_ID[DEFAULT_SKIN_ID];
}
export function isSkinId(id) { return typeof id === 'string' && !!SKIN_BY_ID[id]; }

/* ------------------------------------------------------------ سياق التقدم */
/**
 * توحيد سياق التقدم من أشكال الحفظ المختلفة:
 * { clearedStages: مصفوفة|عدد, secretsFound: كائن|عدد, secrets: عدد,
 *   motes: عدد, gameCompleted: bool, ngPlus: عدد }
 * يقبل أيضًا progress نفسه مباشرة (فيه الحقول نفسها).
 */
export function normalizeSkinContext(ctx = {}) {
  const c = (ctx && typeof ctx === 'object') ? ctx : {};
  const cleared = Array.isArray(c.clearedStages)
    ? c.clearedStages.length
    : Math.max(0, Math.floor(Number(c.clearedStages) || 0));
  let secrets = 0;
  if (Number.isFinite(Number(c.secrets)) && c.secrets != null) {
    secrets = Math.max(0, Math.floor(Number(c.secrets)));
  } else if (c.secretsFound && typeof c.secretsFound === 'object') {
    for (const n of Object.values(c.secretsFound)) secrets += Math.max(0, Number(n) || 0);
    secrets = Math.floor(secrets);
  } else if (Number.isFinite(Number(c.secretsFound))) {
    secrets = Math.max(0, Math.floor(Number(c.secretsFound)));
  }
  return {
    clearedStages: cleared,
    secrets,
    motes: Math.max(0, Math.floor(Number(c.motes) || 0)),
    gameCompleted: c.gameCompleted === true,
    ngPlus: Math.max(0, Math.floor(Number(c.ngPlus) || 0)),
  };
}

/** تقدم شرط سكن: { current, goal, met, purchasable, cost }. */
export function skinUnlockProgress(skinOrId, ctx = {}) {
  const skin = typeof skinOrId === 'string' ? getSkin(skinOrId) : skinOrId;
  const u = skin?.unlock || { type: 'default' };
  const c = normalizeSkinContext(ctx);
  switch (u.type) {
    case 'stages':
      return { current: Math.min(c.clearedStages, u.amount), goal: u.amount,
        met: c.clearedStages >= u.amount, purchasable: false, cost: 0 };
    case 'secrets':
      return { current: Math.min(c.secrets, u.amount), goal: u.amount,
        met: c.secrets >= u.amount, purchasable: false, cost: 0 };
    case 'ngPlus':
      return { current: Math.min(c.ngPlus, u.amount), goal: u.amount,
        met: c.ngPlus >= u.amount, purchasable: false, cost: 0 };
    case 'gameCompleted':
      return { current: c.gameCompleted ? 1 : 0, goal: 1,
        met: c.gameCompleted, purchasable: false, cost: 0 };
    case 'motes':
      return { current: Math.min(c.motes, u.cost), goal: u.cost,
        met: false, purchasable: true, cost: u.cost };
    default: // default
      return { current: 1, goal: 1, met: true, purchasable: false, cost: 0 };
  }
}

/** هل تحقق شرط التقدم (لا يشمل الشراء بالجمرات)؟ */
export function isSkinUnlockedByProgress(skinOrId, ctx = {}) {
  return skinUnlockProgress(skinOrId, ctx).met;
}

/** نص عربي لشرط الفتح، مع التقدم الحالي إن وُجد سياق. */
export function skinRequirementTextAr(skinOrId, ctx = null) {
  const skin = typeof skinOrId === 'string' ? getSkin(skinOrId) : skinOrId;
  const u = skin?.unlock || { type: 'default' };
  const p = ctx ? skinUnlockProgress(skin, ctx) : null;
  const frac = p && !p.met ? ` (${p.current}/${p.goal})` : '';
  switch (u.type) {
    case 'stages': return `أنجز ${u.amount} مراحل${frac}`;
    case 'secrets': return `اعثر على ${u.amount} أسرار${frac}`;
    case 'ngPlus': return `ابدأ دورة NG+ ${u.amount}${frac}`;
    case 'gameCompleted': return 'أنهِ اللعبة مرة واحدة';
    case 'motes': return `${u.cost} جمرة`;
    default: return SKIN_STRINGS_AR.free;
  }
}

/* ------------------------------------------------------------------ الحالة */
export function createSkinState() {
  return { version: SKIN_STATE_VERSION, owned: [DEFAULT_SKIN_ID], selected: DEFAULT_SKIN_ID };
}

const cleanOwned = (list) => {
  const out = [];
  if (Array.isArray(list)) {
    for (const id of list) if (isSkinId(id) && !out.includes(id)) out.push(id);
  }
  if (!out.includes(DEFAULT_SKIN_ID)) out.unshift(DEFAULT_SKIN_ID);
  return out;
};

/**
 * تنقية حالة سكنات من أي شكل قديم/تالف دون فقدان ملكية صالحة:
 *  - غائب/تالف -> افتراضي.
 *  - نص -> هو المختار.  مصفوفة -> هي المملوكة.
 *  - أسماء بديلة: equipped/current بدل selected، unlocked/purchased بدل owned.
 *  - بسياق تقدم: كل سكن تحقق شرطه يُطالَب به (يُضاف إلى owned) حتى يبقى
 *    بعد تصفير NG+، والمختار غير المملوك/غير المستوفي يسقط للافتراضي.
 * بلا سياق (ctx=null) تنقية بنيوية فقط: المختار يبقى إن كان مملوكًا.
 */
export function normalizeSkinState(raw, ctx = null) {
  let ownedRaw = null;
  let selectedRaw = null;
  if (typeof raw === 'string') {
    selectedRaw = raw;
  } else if (Array.isArray(raw)) {
    ownedRaw = raw;
  } else if (raw && typeof raw === 'object') {
    ownedRaw = raw.owned ?? raw.unlocked ?? raw.purchased;
    selectedRaw = raw.selected ?? raw.equipped ?? raw.current;
  }
  const owned = cleanOwned(ownedRaw);
  if (ctx) {
    for (const skin of SKIN_DEFS) {
      if (!owned.includes(skin.id) && isSkinUnlockedByProgress(skin, ctx)) {
        owned.push(skin.id);
      }
    }
  }
  const selected = (isSkinId(selectedRaw) && owned.includes(selectedRaw))
    ? selectedRaw : DEFAULT_SKIN_ID;
  return { version: SKIN_STATE_VERSION, owned, selected };
}

/** هل السكن متاح للتجهيز الآن (مملوك أو شرطه مستوفًى في السياق)؟ */
export function isSkinAvailable(state, skinId, ctx = null) {
  if (!isSkinId(skinId)) return false;
  const s = normalizeSkinState(state, ctx);
  return s.owned.includes(skinId);
}

/**
 * مطالبة صريحة بسكنات التقدم المستوفاة. ترجع { state, claimed:[ids] }.
 * نقية: لا تعدّل المدخل.
 */
export function claimUnlockedSkins(state, ctx = {}) {
  const before = normalizeSkinState(state);
  const after = normalizeSkinState(state, ctx);
  const claimed = after.owned.filter((id) => !before.owned.includes(id));
  return { state: after, claimed };
}

/** منح سكن مباشرة (مكافأة/حدث). ترجع { ok, reason, state }. */
export function grantSkin(state, skinId) {
  const s = normalizeSkinState(state);
  if (!isSkinId(skinId)) return { ok: false, reason: 'unknown-skin', state: s };
  if (s.owned.includes(skinId)) return { ok: false, reason: 'already-owned', state: s };
  s.owned.push(skinId);
  return { ok: true, reason: 'granted', state: s };
}

/**
 * شراء سكن بالجمرات. wallet: عدد الجمرات أو { motes }.
 * ترجع { ok, reason, state, cost, motes } حيث motes الرصيد بعد الشراء
 * (المستدعي يخصمه من الحفظ). لا تعدّل المدخل، ولا تبيع المملوك مرتين،
 * وسكنات التقدم لا تُشترى.
 */
export function buySkin(state, skinId, wallet = 0, ctx = null) {
  const s = normalizeSkinState(state, ctx);
  const motes = Math.max(0, Math.floor(Number(
    (wallet && typeof wallet === 'object') ? wallet.motes : wallet) || 0));
  if (!isSkinId(skinId)) {
    return { ok: false, reason: 'unknown-skin', state: s, cost: 0, motes };
  }
  if (s.owned.includes(skinId)) {
    return { ok: false, reason: 'already-owned', state: s, cost: 0, motes };
  }
  const skin = SKIN_BY_ID[skinId];
  if (skin.unlock.type !== 'motes') {
    return { ok: false, reason: 'not-purchasable', state: s, cost: 0, motes };
  }
  const cost = skin.unlock.cost;
  if (motes < cost) {
    return { ok: false, reason: 'insufficient-motes', state: s, cost, motes };
  }
  s.owned.push(skinId);
  return { ok: true, reason: 'purchased', state: s, cost, motes: motes - cost };
}

/**
 * اختيار/تجهيز سكن متاح. بسياق تقدم يُطالَب أولًا بالمستوفى.
 * ترجع { ok, reason, state }؛ غير المتاح لا يغيّر المختار.
 */
export function selectSkin(state, skinId, ctx = null) {
  const s = normalizeSkinState(state, ctx);
  if (!isSkinId(skinId)) return { ok: false, reason: 'unknown-skin', state: s };
  if (!s.owned.includes(skinId)) return { ok: false, reason: 'locked', state: s };
  s.selected = skinId;
  return { ok: true, reason: 'selected', state: s };
}

/** السكن المُجهَّز حاليًا (تعريفه الكامل للرسم). */
export function selectedSkin(state, ctx = null) {
  return getSkin(normalizeSkinState(state, ctx).selected);
}

/**
 * قائمة عرض للقائمة العربية: كل سكن مع حالته ونص شرطه وتقدمه.
 * status: 'equipped' | 'owned' | 'buyable' | 'unaffordable' | 'locked'
 */
export function listSkins(state, ctx = {}) {
  const s = normalizeSkinState(state, ctx);
  const c = normalizeSkinContext(ctx);
  return SKIN_DEFS.map((skin) => {
    const owned = s.owned.includes(skin.id);
    const prog = skinUnlockProgress(skin, c);
    let status;
    if (s.selected === skin.id) status = 'equipped';
    else if (owned) status = 'owned';
    else if (prog.purchasable) status = c.motes >= prog.cost ? 'buyable' : 'unaffordable';
    else status = 'locked';
    return {
      ...skin,
      owned,
      equipped: s.selected === skin.id,
      status,
      cost: prog.cost,
      progress: { current: prog.current, goal: prog.goal },
      requirementAr: skinRequirementTextAr(skin, c),
    };
  });
}

/** فحص سلامة الكتالوج (للاختبارات): معرفات فريدة ولوحات كاملة وشروط صالحة. */
export function validateSkinData() {
  const errors = [];
  const seen = new Set();
  const paletteKeys = ['cloak', 'cloakDark', 'cloakLight', 'hood', 'trim', 'hair',
    'skin', 'eye', 'flame', 'flameCore', 'lantern', 'metal', 'scarf', 'boot'];
  const types = ['default', 'stages', 'secrets', 'motes', 'gameCompleted', 'ngPlus'];
  for (const skin of SKIN_DEFS) {
    if (seen.has(skin.id)) errors.push(`duplicate:${skin.id}`);
    seen.add(skin.id);
    if (!skin.nameAr || !skin.descAr) errors.push(`missing-text:${skin.id}`);
    for (const k of paletteKeys) {
      if (!/^#[0-9a-f]{6}$/i.test(skin.palette[k] || '')) {
        errors.push(`bad-palette:${skin.id}:${k}`);
      }
    }
    if (!types.includes(skin.unlock.type)) errors.push(`bad-unlock:${skin.id}`);
    if ((skin.unlock.type === 'stages' || skin.unlock.type === 'secrets'
      || skin.unlock.type === 'ngPlus') && !(skin.unlock.amount > 0)) {
      errors.push(`bad-amount:${skin.id}`);
    }
    if (skin.unlock.type === 'motes' && !(skin.unlock.cost > 0)) {
      errors.push(`bad-cost:${skin.id}`);
    }
  }
  if (!SKIN_BY_ID[DEFAULT_SKIN_ID]) errors.push('missing-default');
  if (SKIN_DEFS.length < 6) errors.push('too-few-skins');
  return { ok: errors.length === 0, errors };
}

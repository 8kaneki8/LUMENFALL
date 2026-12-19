/**
 * LUMENFALL :: core/loadouts.js
 * مجموعات تجهيز قابلة للحفظ (Loadouts) + تآزر القدرات (Synergies).
 *
 * وحدة نقية: لا DOM ولا localStorage. الحالة تُحفظ في
 * profile.progress.loadouts وينقّيها save.js بـ normalizeLoadouts مع سياق
 * اللاعب (قدرات مفتوحة/مراحل منجزة) فتسقط المعرفات غير الصالحة أو غير
 * المفتوحة دون كسر حفظ قديم (غياب الحقل = افتراضي آمن).
 *
 * شكل الحالة:
 *   { version:1, activeId:'loadout-1',
 *     slots:[{ id, nameAr, abilities:[abilityId...] (حتى 10، bolt دائمًا),
 *              equipment:{weapon,armor,trinket} (معرفات معدات فعلية أو null),
 *              items:{consumableId:عدد مرغوب}, updatedAt } × 3] }
 *
 * المعدات هنا هي نفس عناصر قائمة اللعبة الفعلية (menu ITEMS_FALLBACK)
 * بخانات الحفظ القانونية weapon/armor/trinket وشرط ملكيتها نفسه
 * (قدرة مطلوبة أو مراحل منجزة) — هذا الملف هو المرجع القابل للاختبار
 * الذي تستطيع القائمة استيراده لاحقًا بدل نسختها الداخلية.
 * العناصر الاستهلاكية من items.js (أزرار 1-4).
 *
 * التآزر: تركيبات قدرات بأثر حسابي فعلي — computeSynergies يرجع معدّلات
 * بمفاتيح computeAbilityStats نفسها (+ damageMul) و applySynergiesToStats
 * يدمجها في إحصاءات اللاعب. لا موسيقى؛ كل النصوص عربية RTL.
 */

import { ABILITY_MAP, normalizeUnlocked } from './abilities.js';
import { CONSUMABLES, CONSUMABLE_BY_ID } from './items.js';

export const LOADOUT_STATE_VERSION = 1;
export const LOADOUT_SLOT_IDS = Object.freeze(['loadout-1', 'loadout-2', 'loadout-3']);
export const LOADOUT_DEFAULT_NAMES_AR = Object.freeze({
  'loadout-1': 'التوازن', 'loadout-2': 'الهجوم الخاطف', 'loadout-3': 'الاستكشاف الآمن',
});
export const MAX_LOADOUT_ABILITIES = 10;
export const LOADOUT_EQUIPMENT_SLOTS = Object.freeze(['weapon', 'armor', 'trinket']);
export const LOADOUT_STRINGS_AR = Object.freeze({
  title: 'مجموعات التجهيز', save: 'حفظ المجموعة', apply: 'تطبيق المجموعة',
  rename: 'تسمية المجموعة', clear: 'تفريغ المجموعة', active: 'المجموعة النشطة',
  synergies: 'التآزر النشط', noSynergies: 'لا تآزر نشطًا بعد — جرّب تركيبات أخرى',
  saved: 'حُفظت مجموعة التجهيز', applied: 'طُبّقت مجموعة التجهيز',
  missingItems: 'عناصر ناقصة في الحقيبة', lockedDropped: 'أُسقطت عناصر غير مفتوحة',
});

/* ------------------------------------------------------- كتالوج المعدات */
/**
 * معدات اللعبة الفعلية. requires: {ability} = تُملك بفتح القدرة،
 * {clearedStages:n} = تُملك بإنجاز n مرحلة (نفس شروط القائمة الحالية).
 */
const E = (id, slot, nameAr, descAr, requires) =>
  Object.freeze({ id, slot, nameAr, descAr, requires: Object.freeze(requires) });

export const EQUIPMENT_DEFS = Object.freeze([
  E('lantern', 'trinket', 'فانوس الجمرة',
    'نور أوسع في الظلام عند تجهيزه (+30٪ نصف قطر النور).', {}),
  E('bolt_charm', 'weapon', 'تميمة الطلقة',
    'طلقاتك تتراكم قوتها: +1 ضرر كل ثلاث إصابات.', { ability: 'bolt' }),
  E('nova_core', 'weapon', 'نواة الانفجار',
    'انفجار النور يتراكم: +1 ضرر كل ثلاث ضربات.', { ability: 'nova' }),
  E('void_cloak_item', 'armor', 'عباءة الفراغ',
    'درع ظل يلغي ضربة واحدة كل 6 ثوانٍ.', { ability: 'dash' }),
  E('sylph_wings', 'armor', 'أجنحة السيلف',
    'ريش شفاف يمنح قفزة ثانية في الهواء.', { ability: 'wings' }),
  E('glide_mantle', 'armor', 'رداء الانزلاق',
    'يركب التيارات الحرارية هابطًا بسلام.', { ability: 'glide' }),
  E('ashen_sigil', 'trinket', 'ختم الرماد',
    'جمرات أكثر من الوحوش (+20٪ مكافآت).', { clearedStages: 1 }),
  E('crown_shard', 'trinket', 'شظية التاج',
    'ضرباتك على الزعماء أثقل: +1 ضرر كل ضربتين.', { clearedStages: 4 }),
]);
export const EQUIPMENT_BY_ID = Object.freeze(
  Object.fromEntries(EQUIPMENT_DEFS.map((e) => [e.id, e])),
);

/** سياق لاعب موحّد: {abilities:Set, clearedStages:عدد, inventory:{id:عدد}|null} */
export function normalizeLoadoutContext(ctx = {}) {
  const abilities = new Set(normalizeUnlocked(ctx.abilities ?? ctx.unlockedAbilities).keys());
  // بلا سياق قدرات صريح لا نُسقط شيئًا (تنقية بنيوية فقط) — save يمرر السياق دائمًا.
  const hasAbilityCtx = ctx.abilities != null || ctx.unlockedAbilities != null;
  const cleared = Array.isArray(ctx.clearedStages)
    ? ctx.clearedStages.length
    : Math.max(0, Math.floor(Number(ctx.clearedStages) || 0));
  return {
    abilities, hasAbilityCtx, clearedStages: cleared,
    inventory: (ctx.inventory && typeof ctx.inventory === 'object') ? ctx.inventory : null,
  };
}

export function isEquipmentOwned(equipmentId, ctx = {}) {
  const def = EQUIPMENT_BY_ID[equipmentId];
  if (!def) return false;
  const c = normalizeLoadoutContext(ctx);
  if (def.requires.ability) {
    return !c.hasAbilityCtx || c.abilities.has(def.requires.ability);
  }
  if (def.requires.clearedStages) return c.clearedStages >= def.requires.clearedStages;
  return true;
}

/* ------------------------------------------------------------ التآزر */
/**
 * تركيبات تآزر (14): قدرتان أو ثلاث معًا تمنح معدّلات فعلية.
 * مفاتيح modifiers مطابقة لإحصاءات computeAbilityStats:
 *   *Mul مضاعِفة، critChance/lifesteal/shieldPoints/extraJumps جمعية.
 */
const SY = (id, nameAr, descAr, abilityIds, modifiers) => Object.freeze({
  id, nameAr, descAr, abilityIds: Object.freeze(abilityIds),
  modifiers: Object.freeze(modifiers),
});

export const SYNERGY_DEFS = Object.freeze([
  SY('syn-void-dancer', 'راقص الفراغ', 'اندفاع وخطوة ظل: سرعة وضرر اندفاع أعلى.',
    ['dash', 'shadow_step'], { runSpeedMul: 1.08, damageMul: 1.1 }),
  SY('syn-sky-walker', 'سائر السماء', 'قفزة مزدوجة وانزلاق: تحكم هوائي وسقوط أبطأ.',
    ['wings', 'glide'], { airControlMul: 1.25, maxFallMul: 0.85 }),
  SY('syn-triple-sky', 'سماء ثلاثية', 'ثلاث قفزات مع تحليق: بقاء طويل في الهواء.',
    ['wings', 'triple_jump', 'hover'], { extraJumps: 1, airControlMul: 1.15 }),
  SY('syn-counter-edge', 'حدّ الرد', 'صدّ وهجوم مضاد وتركيز حاسم: ضربات رد قاتلة.',
    ['parry', 'counter_strike', 'crit_focus'], { critChance: 0.08, damageMul: 1.12 }),
  SY('syn-storm-barrage', 'وابل العاصفة', 'طلقة منقسمة وموجهة وسريعة: سيل لا يخطئ.',
    ['split_bolt', 'homing_bolt', 'rapid_bolt'], { boltCooldownMul: 0.85, damageMul: 1.08 }),
  SY('syn-piercing-heavy', 'مطرقة خارقة', 'طلقة خارقة ثقيلة مشحونة: تخترق وتسحق.',
    ['piercing_bolt', 'heavy_bolt', 'charged_bolt'], { damageMul: 1.18, boltSpeedMul: 1.1 }),
  SY('syn-venom-executioner', 'سمّ الجلاد', 'سمّ يضعف وجلاد ينهي الجرحى بسرعة.',
    ['venom_bolt', 'executioner'], { damageMul: 1.15, critChance: 0.05 }),
  SY('syn-ember-economy', 'اقتصاد الجمرة', 'قلب جمرة ودرعها: قدرات أرخص وحماية متجددة.',
    ['ember_heart', 'ember_shield'], { emberCostMul: 0.85, emberRegenMul: 1.2, shieldPoints: 1 }),
  SY('syn-frost-magma', 'صقيع وصهارة', 'درع صقيع وجلد صهارة: مهاجمك يتجمد ويحترق.',
    ['frost_armor', 'magma_skin'], { damageTakenMul: 0.9 }),
  SY('syn-storm-clone', 'ظل العاصفة', 'اندفاع عاصفة ومستنسخ وشق اندفاع: ثلاث ضربات بحركة واحدة.',
    ['storm_dash', 'clone_strike', 'dash_slash'], { damageMul: 1.15, runSpeedMul: 1.06 }),
  SY('syn-undying', 'لا يموت', 'نَفَس ثانٍ وبعث عنقاء وتجدد: عودة بعد عودة.',
    ['second_wind', 'phoenix_rebirth', 'regen_aura'], { damageTakenMul: 0.92, lifesteal: 0.04 }),
  SY('syn-explorer', 'عين المستكشف', 'حس الأسرار والكنوز ورسم خرائط: لا يفوتك شيء.',
    ['secret_sense', 'treasure_sense', 'cartographer'], { magnetRadius: 40, moteMul: 1.15 }),
  SY('syn-scholar-luck', 'باحث محظوظ', 'عقل باحث وجمرة حظ ونواة جذب: خبرة وجمرات أكثر.',
    ['scholar', 'lucky_mote', 'magnet_core'], { xpMul: 1.15, moteMul: 1.15, magnetRadius: 30 }),
  SY('syn-eclipse-void', 'كسوف الفراغ', 'هيئة كسوف وطلقة فراغ وإتقان ظلمة: الظلام سلاحك.',
    ['eclipse_form', 'void_bolt', 'umbra_mastery'], { damageMul: 1.2, darkDrainMul: 0.7 }),
  SY('syn-time-nova', 'زمن منفجر', 'إبطاء زمن وانفجار نور وكارثة شمس: نهاية بطيئة مدمرة.',
    ['time_slow', 'nova', 'solar_cataclysm'], { damageMul: 1.15, emberCostMul: 0.9 }),
  SY('syn-silent-swift', 'صامت خاطف', 'خطوات صامتة وحذاء ريح وضربة وميض: لا يرونك إلا متأخرًا.',
    ['silent_steps', 'swift_boots', 'blink_strike'], { runSpeedMul: 1.1, aggroMul: 0.8, critChance: 0.05 }),
]);
export const SYNERGY_BY_ID = Object.freeze(
  Object.fromEntries(SYNERGY_DEFS.map((s) => [s.id, s])),
);

/** سقوف المعدّلات المجمعة حتى لا تنكسر الموازنة بتكديس التآزر. */
export const SYNERGY_CAPS = Object.freeze({
  damageMul: [0.5, 1.6], runSpeedMul: [0.6, 1.5], airControlMul: [0.6, 1.8],
  maxFallMul: [0.4, 1.2], damageTakenMul: [0.45, 1.2], emberCostMul: [0.4, 1.2],
  emberRegenMul: [0.5, 2.2], boltCooldownMul: [0.35, 1.2], boltSpeedMul: [0.6, 1.6],
  xpMul: [0.5, 2], moteMul: [0.5, 2], aggroMul: [0.3, 1.2], darkDrainMul: [0.2, 1.2],
  critChance: [0, 0.35], lifesteal: [0, 0.25], shieldPoints: [0, 3],
  extraJumps: [0, 2], magnetRadius: [0, 160],
});
const ADDITIVE = new Set(['critChance', 'lifesteal', 'shieldPoints', 'extraJumps', 'magnetRadius']);

const MOD_LABELS_AR = {
  damageMul: 'الضرر', runSpeedMul: 'سرعة الحركة', airControlMul: 'التحكم الهوائي',
  maxFallMul: 'سرعة السقوط', damageTakenMul: 'الضرر المتلقى',
  emberCostMul: 'تكلفة الجمرة', emberRegenMul: 'تجدد الجمرة',
  boltCooldownMul: 'تبريد الطلقة', boltSpeedMul: 'سرعة الطلقة',
  xpMul: 'الخبرة', moteMul: 'الجمرات', aggroMul: 'انتباه الأعداء',
  darkDrainMul: 'نزيف الظلام', critChance: 'فرصة الحرج',
  lifesteal: 'سرقة الحياة', shieldPoints: 'نقاط الدرع',
  extraJumps: 'قفزات إضافية', magnetRadius: 'نصف قطر الجذب',
};

export function synergyModifierTextAr(modifiers = {}) {
  const parts = [];
  for (const [key, v] of Object.entries(modifiers)) {
    const label = MOD_LABELS_AR[key] || key;
    if (ADDITIVE.has(key)) {
      const shown = key === 'critChance' || key === 'lifesteal'
        ? `+${Math.round(v * 100)}٪` : `+${v}`;
      parts.push(`${label} ${shown}`);
    } else {
      const pct = Math.round((v - 1) * 100);
      parts.push(`${label} ${pct >= 0 ? '+' : ''}${pct}٪`);
    }
  }
  return parts.join(' · ');
}

/**
 * حساب التآزر النشط لقائمة قدرات. يعيد:
 * { active:[{id,nameAr,descAr,abilityIds,abilityNamesAr,modifiers,modifiersTextAr}],
 *   modifiers:{...مجمعة ومحصورة بالسقوف}, summaryAr:[نص لكل تآزر] }
 */
export function computeSynergies(abilityIds = []) {
  const owned = new Set(normalizeUnlocked(abilityIds).keys());
  const active = [];
  const modifiers = {};
  for (const def of SYNERGY_DEFS) {
    if (!def.abilityIds.every((id) => owned.has(id))) continue;
    active.push({
      id: def.id, nameAr: def.nameAr, descAr: def.descAr,
      abilityIds: [...def.abilityIds],
      abilityNamesAr: def.abilityIds.map((id) => ABILITY_MAP[id]?.nameAr || id),
      modifiers: { ...def.modifiers },
      modifiersTextAr: synergyModifierTextAr(def.modifiers),
    });
    for (const [key, v] of Object.entries(def.modifiers)) {
      if (ADDITIVE.has(key)) modifiers[key] = (modifiers[key] || 0) + v;
      else modifiers[key] = (modifiers[key] ?? 1) * v;
    }
  }
  for (const [key, [lo, hi]] of Object.entries(SYNERGY_CAPS)) {
    if (key in modifiers) modifiers[key] = Math.max(lo, Math.min(hi, modifiers[key]));
  }
  return {
    active, modifiers,
    summaryAr: active.map((s) => `${s.nameAr}: ${s.modifiersTextAr}`),
    totalTextAr: active.length
      ? synergyModifierTextAr(modifiers)
      : LOADOUT_STRINGS_AR.noSynergies,
  };
}

/**
 * دمج معدّلات التآزر في إحصاءات computeAbilityStats (نسخة جديدة، لا تعديل
 * في المكان). damageMul يستهلكه modifyOutgoingDamage في abilities.js.
 */
export function applySynergiesToStats(stats = {}, synergiesOrModifiers = {}) {
  const mods = synergiesOrModifiers.modifiers || synergiesOrModifiers;
  const out = { ...stats };
  for (const [key, v] of Object.entries(mods || {})) {
    if (ADDITIVE.has(key)) out[key] = (out[key] || 0) + v;
    else out[key] = (out[key] ?? 1) * v;
  }
  if (out.critChance != null) out.critChance = Math.max(0, Math.min(0.65, out.critChance));
  if (out.damageTakenMul != null) out.damageTakenMul = Math.max(0.45, Math.min(1.5, out.damageTakenMul));
  if (out.runSpeedMul != null) out.runSpeedMul = Math.max(0.6, Math.min(1.6, out.runSpeedMul));
  return out;
}

/* ------------------------------------------------------------ الحالة */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

export function sanitizeLoadoutName(nameAr, slotId) {
  const fallback = LOADOUT_DEFAULT_NAMES_AR[slotId] || 'مجموعة تجهيز';
  if (typeof nameAr !== 'string') return fallback;
  const clean = nameAr.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 24);
  return clean || fallback;
}

function emptySlot(slotId) {
  return {
    id: slotId, nameAr: LOADOUT_DEFAULT_NAMES_AR[slotId],
    abilities: ['bolt'],
    equipment: { weapon: null, armor: null, trinket: null },
    items: {}, updatedAt: 0,
  };
}

export function createLoadoutState() {
  return {
    version: LOADOUT_STATE_VERSION, activeId: LOADOUT_SLOT_IDS[0],
    slots: LOADOUT_SLOT_IDS.map(emptySlot),
  };
}

/** تنقية قائمة قدرات: صالحة + مفتوحة (إن وُجد سياق) + بلا تكرار + سقف + bolt. */
export function sanitizeLoadoutAbilities(list, ctx = {}) {
  const c = normalizeLoadoutContext(ctx);
  const out = [];
  for (const id of Array.isArray(list) ? list : []) {
    if (!ABILITY_MAP[id] || out.includes(id)) continue;
    if (c.hasAbilityCtx && !c.abilities.has(id)) continue;
    out.push(id);
    if (out.length >= MAX_LOADOUT_ABILITIES) break;
  }
  if (!out.includes('bolt')) out.unshift('bolt');
  return out.slice(0, MAX_LOADOUT_ABILITIES);
}

/** تنقية معدات: معرف معروف + في خانته الصحيحة + مملوك (إن وُجد سياق). */
export function sanitizeLoadoutEquipment(equipment, ctx = {}) {
  const out = { weapon: null, armor: null, trinket: null };
  if (!isObj(equipment)) return out;
  // أسماء خانات القائمة القديمة تُرحَّل للخانات القانونية.
  const alias = { cloak: 'armor', charm: 'trinket', relic: 'trinket' };
  for (const [slot, id] of Object.entries(equipment)) {
    const target = LOADOUT_EQUIPMENT_SLOTS.includes(slot) ? slot : alias[slot];
    const def = EQUIPMENT_BY_ID[id];
    if (!target || !def || def.slot !== target) continue;
    if (!isEquipmentOwned(id, ctx)) continue;
    if (!out[target]) out[target] = id; // الخانة القانونية تسبق الاسم القديم
  }
  return out;
}

/** تنقية عناصر مرغوبة: استهلاكيات معروفة فقط، أعداد 1..99. */
export function sanitizeLoadoutItems(items) {
  const out = {};
  if (!isObj(items)) return out;
  for (const [id, n] of Object.entries(items)) {
    if (!CONSUMABLE_BY_ID[id]) continue;
    const count = Math.floor(Number(n));
    if (count > 0) out[id] = Math.min(count, 99);
  }
  return out;
}

/**
 * تنقية حالة مجموعات محفوظة ضد سياق اللاعب. دائمًا 3 خانات بمعرفات ثابتة
 * مهما كان المدخل تالفًا؛ أسماء عربية محفوظة؛ activeId صالح.
 */
export function normalizeLoadouts(raw, ctx = {}) {
  const state = createLoadoutState();
  if (!isObj(raw)) return state;
  const byId = {};
  for (const slot of Array.isArray(raw.slots) ? raw.slots : []) {
    if (isObj(slot) && LOADOUT_SLOT_IDS.includes(slot.id)) byId[slot.id] = slot;
  }
  state.slots = LOADOUT_SLOT_IDS.map((slotId) => {
    const slot = byId[slotId];
    if (!slot) return emptySlot(slotId);
    return {
      id: slotId,
      nameAr: sanitizeLoadoutName(slot.nameAr, slotId),
      abilities: sanitizeLoadoutAbilities(slot.abilities, ctx),
      equipment: sanitizeLoadoutEquipment(slot.equipment, ctx),
      items: sanitizeLoadoutItems(slot.items),
      updatedAt: Math.max(0, Number(slot.updatedAt) || 0),
    };
  });
  state.activeId = LOADOUT_SLOT_IDS.includes(raw.activeId)
    ? raw.activeId : LOADOUT_SLOT_IDS[0];
  return state;
}

export const getLoadout = (state, slotId, ctx = {}) =>
  normalizeLoadouts(state, ctx).slots.find((s) => s.id === slotId) || null;

/** لقطة من تقدم الملف الحالي (لزر «احفظ تجهيزي الحالي»). */
export function captureLoadout(progress = {}) {
  return {
    abilities: [...(progress.abilities || ['bolt'])],
    equipment: { ...(progress.equipment || {}) },
    items: Object.fromEntries(CONSUMABLES.map((c) => [
      c.id, Math.min(99, Math.max(0, Math.floor(progress.inventory?.items?.[c.id] || 0))),
    ]).filter(([, n]) => n > 0)),
  };
}

const nowMs = (opts) => (Number.isFinite(opts?.now) ? opts.now : Date.now());

/**
 * حفظ لقطة في خانة (اسم عربي اختياري). يعيد {ok, state, slot, dropped}
 * حيث dropped يعدّ ما أُسقط لكونه غير صالح/غير مفتوح لعرضه على اللاعب.
 */
export function saveLoadout(state, slotId, snapshot = {}, ctx = {}, opts = {}) {
  if (!LOADOUT_SLOT_IDS.includes(slotId)) {
    return { ok: false, reason: 'unknown-slot', state: normalizeLoadouts(state, ctx) };
  }
  const clean = normalizeLoadouts(state, ctx);
  const slot = clean.slots.find((s) => s.id === slotId);
  const rawAbilities = Array.isArray(snapshot.abilities) ? snapshot.abilities : slot.abilities;
  const abilities = sanitizeLoadoutAbilities(rawAbilities, ctx);
  const equipment = sanitizeLoadoutEquipment(snapshot.equipment ?? slot.equipment, ctx);
  slot.nameAr = sanitizeLoadoutName(snapshot.nameAr ?? slot.nameAr, slotId);
  slot.abilities = abilities;
  slot.equipment = equipment;
  slot.items = sanitizeLoadoutItems(snapshot.items ?? slot.items);
  slot.updatedAt = nowMs(opts);
  const dropped = {
    abilities: rawAbilities.filter((id) => !abilities.includes(id)),
    equipment: Object.values(snapshot.equipment || {})
      .filter((id) => id && !Object.values(equipment).includes(id)),
  };
  return {
    ok: true, state: clean, slot: clone(slot), dropped,
    synergies: computeSynergies(abilities),
    notificationAr: `${LOADOUT_STRINGS_AR.saved}: ${slot.nameAr}`,
  };
}

export function renameLoadout(state, slotId, nameAr, ctx = {}, opts = {}) {
  const slot = getLoadout(state, slotId, ctx);
  if (!slot) return { ok: false, reason: 'unknown-slot', state: normalizeLoadouts(state, ctx) };
  return saveLoadout(state, slotId, { ...slot, nameAr }, ctx, opts);
}

export function clearLoadout(state, slotId, ctx = {}, opts = {}) {
  if (!LOADOUT_SLOT_IDS.includes(slotId)) {
    return { ok: false, reason: 'unknown-slot', state: normalizeLoadouts(state, ctx) };
  }
  const clean = normalizeLoadouts(state, ctx);
  const idx = clean.slots.findIndex((s) => s.id === slotId);
  clean.slots[idx] = { ...emptySlot(slotId), updatedAt: nowMs(opts) };
  return { ok: true, state: clean, slot: clone(clean.slots[idx]) };
}

/** عرض خانة للواجهة: أسماء عربية + تآزر + صلاحية. */
export function loadoutView(state, slotId, ctx = {}) {
  const clean = normalizeLoadouts(state, ctx);
  const slot = clean.slots.find((s) => s.id === slotId);
  if (!slot) return null;
  const synergies = computeSynergies(slot.abilities);
  return {
    ...clone(slot),
    isActive: clean.activeId === slotId,
    abilityNamesAr: slot.abilities.map((id) => ABILITY_MAP[id]?.nameAr || id),
    equipmentNamesAr: Object.fromEntries(LOADOUT_EQUIPMENT_SLOTS.map((s) => [
      s, slot.equipment[s] ? EQUIPMENT_BY_ID[slot.equipment[s]].nameAr : null,
    ])),
    itemNamesAr: Object.fromEntries(Object.entries(slot.items).map(([id, n]) => [
      id, `${CONSUMABLE_BY_ID[id].nameAr} ×${n}`,
    ])),
    synergies, synergySummaryAr: synergies.summaryAr,
  };
}
export const listLoadoutViews = (state, ctx = {}) =>
  LOADOUT_SLOT_IDS.map((id) => loadoutView(state, id, ctx));

/**
 * تطبيق خانة: لا يعدّل الملف بنفسه، يعيد خطة نقية يطبّقها menu/play:
 * { ok, state (activeId محدث), plan:{ slotId, nameAr, abilities,
 *   equipment, items (محصورة بما في الحقيبة إن وُجد ctx.inventory),
 *   missingItems, synergies, modifiers } }
 * القدرات في الخطة هي مجموعة التركيز النشطة؛ على play اتحادها مع قدرات
 * بوابات التقدم الحرجة إن أراد عدم حجب الحركة (موثق في التقرير).
 */
export function applyLoadout(state, slotId, ctx = {}, opts = {}) {
  void opts;
  if (!LOADOUT_SLOT_IDS.includes(slotId)) {
    return { ok: false, reason: 'unknown-slot', state: normalizeLoadouts(state, ctx), plan: null };
  }
  const clean = normalizeLoadouts(state, ctx);
  clean.activeId = slotId;
  const slot = clean.slots.find((s) => s.id === slotId);
  const c = normalizeLoadoutContext(ctx);
  const items = {}, missingItems = {};
  for (const [id, want] of Object.entries(slot.items)) {
    const have = c.inventory ? Math.max(0, Math.floor(Number(c.inventory[id]) || 0)) : want;
    if (have > 0) items[id] = Math.min(want, have);
    if (have < want) missingItems[id] = want - have;
  }
  const synergies = computeSynergies(slot.abilities);
  return {
    ok: true, state: clean,
    plan: {
      slotId, nameAr: slot.nameAr, abilities: [...slot.abilities],
      equipment: { ...slot.equipment }, items, missingItems,
      synergies, modifiers: synergies.modifiers,
    },
    notificationAr: `${LOADOUT_STRINGS_AR.applied}: ${slot.nameAr}`,
  };
}

/** فحص بنيوي للبيانات (للاختبارات). */
export function validateLoadoutData() {
  const errors = [];
  if (LOADOUT_SLOT_IDS.length < 3) errors.push('need at least 3 slots');
  const eqIds = new Set();
  for (const e of EQUIPMENT_DEFS) {
    if (eqIds.has(e.id)) errors.push(`duplicate equipment ${e.id}`);
    eqIds.add(e.id);
    if (!LOADOUT_EQUIPMENT_SLOTS.includes(e.slot)) errors.push(`${e.id}: bad slot`);
    if (!e.nameAr || !e.descAr) errors.push(`${e.id}: missing Arabic text`);
    if (e.requires.ability && !ABILITY_MAP[e.requires.ability]) {
      errors.push(`${e.id}: unknown required ability`);
    }
  }
  const synIds = new Set();
  for (const s of SYNERGY_DEFS) {
    if (synIds.has(s.id)) errors.push(`duplicate synergy ${s.id}`);
    synIds.add(s.id);
    if (s.abilityIds.length < 2) errors.push(`${s.id}: needs >=2 abilities`);
    for (const id of s.abilityIds) {
      if (!ABILITY_MAP[id]) errors.push(`${s.id}: unknown ability ${id}`);
    }
    if (!s.nameAr || !s.descAr) errors.push(`${s.id}: missing Arabic text`);
    if (!Object.keys(s.modifiers).length) errors.push(`${s.id}: no modifiers`);
    for (const key of Object.keys(s.modifiers)) {
      if (!(key in SYNERGY_CAPS)) errors.push(`${s.id}: uncapped modifier ${key}`);
    }
  }
  if (SYNERGY_DEFS.length < 10) errors.push('need at least 10 synergies');
  return errors;
}

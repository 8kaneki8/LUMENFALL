/**
 * LUMENFALL :: core/items.js
 * العناصر الاستهلاكية في الحقيبة: تعريفات نقية + تطبيق التأثير على اللاعب.
 * تُخزَّن الأعداد في progress.inventory.items (save.js)؛ هذا الملف لا يعرف
 * الحفظ، فقط: ما العنصر، هل يمكن استخدامه الآن، وماذا يفعل عند الاستخدام.
 * لا يُستهلك العنصر إذا لم يكن له أثر (صحة كاملة / جمرة ممتلئة...).
 */

export const CONSUMABLES = Object.freeze([
  Object.freeze({
    id: 'ember_flask', slot: 1, icon: 'flame', color: '#ffb347',
    nameAr: 'قارورة الجمرة', name: 'Ember Flask',
    descAr: 'تشفي قلبين فورًا. (زر 1)', desc: 'Restores 2 hearts instantly. (Key 1)',
    heal: 2,
  }),
  Object.freeze({
    id: 'lumen_vial', slot: 2, icon: 'star', color: '#9ff3ff',
    nameAr: 'قارورة النور', name: 'Lumen Vial',
    descAr: 'تملأ 60٪ من طاقة الجمرة فورًا. (زر 2)', desc: 'Restores 60% Ember energy instantly. (Key 2)',
    ember: 0.6,
  }),
  Object.freeze({
    id: 'ward_tonic', slot: 3, icon: 'shield', color: '#b08cff',
    nameAr: 'منشّط الحارس', name: 'Ward Tonic',
    descAr: 'يمنح درعين مؤقتين يمتصان ضربتين. (زر 3)', desc: 'Grants 2 temporary ward shields. (Key 3)',
    ward: 2,
  }),
  Object.freeze({
    id: 'swift_elixir', slot: 4, icon: 'leaf', color: '#7ee787',
    nameAr: 'إكسير السرعة', name: 'Swift Elixir',
    descAr: 'سرعة حركة +35٪ لمدة 12 ثانية. (زر 4)', desc: '+35% move speed for 12 seconds. (Key 4)',
    swiftSec: 12, swiftMul: 1.35,
  }),
]);

export const CONSUMABLE_BY_ID = Object.freeze(
  Object.fromEntries(CONSUMABLES.map((c) => [c.id, c])),
);
export const CONSUMABLE_BY_SLOT = Object.freeze(
  Object.fromEntries(CONSUMABLES.map((c) => [c.slot, c])),
);

/** سقف دروع المنشّط حتى لا تتراكم بلا حد. */
export const WARD_TONIC_CAP = 4;

/** هل لاستخدام هذا العنصر أثر فعلي على اللاعب الآن؟ */
export function canUseConsumable(player, itemId) {
  const def = CONSUMABLE_BY_ID[itemId];
  if (!def || !player || player.dead) return false;
  if (def.heal) return player.hp < player.maxHp;
  if (def.ember) return player.ember01 < 0.99;
  if (def.ward) return (player.tonicShield || 0) < WARD_TONIC_CAP;
  if (def.swiftSec) return !(player.swiftT > 0);
  return false;
}

/**
 * طبّق تأثير العنصر على اللاعب. يرجع { ok, def, healed, emberGained }
 * أو { ok:false, reason } دون أي تغيير إن لم يكن الاستخدام مفيدًا.
 * خصم العدد من الحقيبة مسؤولية المستدعي (play.js) بعد نجاح التطبيق.
 */
export function applyConsumable(player, itemId) {
  const def = CONSUMABLE_BY_ID[itemId];
  if (!def) return { ok: false, reason: 'unknown-item' };
  if (!canUseConsumable(player, itemId)) return { ok: false, reason: 'no-effect', def };
  const out = { ok: true, def, healed: 0, emberGained: 0 };
  if (def.heal) {
    const before = player.hp;
    player.heal(def.heal);
    out.healed = player.hp - before;
  }
  if (def.ember) {
    const before = player.ember01;
    player.addEmber(def.ember);
    out.emberGained = player.ember01 - before;
  }
  if (def.ward) {
    player.tonicShield = Math.min(WARD_TONIC_CAP, (player.tonicShield || 0) + def.ward);
  }
  if (def.swiftSec) {
    player.swiftT = def.swiftSec;
    player.swiftMul = def.swiftMul;
  }
  return out;
}

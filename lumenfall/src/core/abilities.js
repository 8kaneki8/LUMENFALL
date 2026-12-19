/**
 * LUMENFALL :: core/abilities.js
 * قدرات سندرا، شجرة المهارات، والصعوبة الديناميكية.
 *
 * هذا الملف نقي قدر الإمكان (لا DOM ولا localStorage) ليُختبر في Node.
 * اللاعب (entities/player.js) يطبّق مباشرة ما يخص الحركة والقتال الأساسي،
 * وما يحتاج الأعداء/المقذوفات/المشهد يخرج كأحداث في player.pendingEffects
 * أو حقول إضافية في player.pendingAttack ليستهلكها المنسق في play.js.
 *
 * عقد الأحداث (pendingEffects) — كل حدث كائن { type, ... }:
 *   { type:'areaDamage', x,y,radius,damage,element?,status?,source }
 *   { type:'chainLightning', x,y,damage,chains,range,source }
 *   { type:'spawnClone', x,y,facing,delay,damage,radius }
 *   { type:'spawnProjectiles', shots:[{x,y,vx,vy,damage,element,pierce,homingRate,...}] }
 *   { type:'slowTime', scale,duration }        // على play ضرب dt الأعداء/المقذوفات
 *   { type:'status', element:'burn'|'freeze'|'poison'|'shock', duration, dps?, slow? }
 *   { type:'parry'|'counterReady'|'shieldBreak'|'revive'|'ultimate', id?, x,y }
 *   { type:'meteorRain', x,y,count,damage,radius }
 * عقد pendingAttack الإضافي: { damage, crit, element, pierce, split,
 *   homingRate, explosiveRadius, status, charged, source }.
 * لا موسيقى هنا أبدًا؛ المؤثرات الصوتية مسؤولية المشهد/اللاعب فقط.
 */

import { clamp } from './util.js';

export const ABILITY_CATEGORIES = Object.freeze({
  movement: 'حركة', combat: 'قتال', elemental: 'عنصرية', defense: 'دفاعية',
  passive: 'سلبية', exploration: 'استكشاف', ultimate: 'نهائية',
});

/* unlock: {type:'start'|'stage'|'boss'|'skill'|'secret', stage?, boss?, points?, secret?} */
const A = (id, nameAr, descAr, category, unlock, effect, opts = {}) => Object.freeze({
  id, nameAr, name: nameAr, descAr, desc: descAr, category, unlock,
  emberCost: opts.emberCost ?? 0,
  cooldown: opts.cooldown ?? 0,
  maxLevel: opts.maxLevel ?? 3,
  active: !!opts.active,
  implementation: opts.implementation || 'player', // player | hook | hybrid
  hooks: Object.freeze(opts.hooks || ['applyAbilities']),
  effect: Object.freeze(effect),
  icon: opts.icon || id,
});

export const ABILITY_DEFS = Object.freeze([
  /* ---------------------------------------------------------- حركة */
  A('dash', 'اندفاع الفراغ', 'اندفاع سريع يخترق الخطر ويؤذي من يمر به.', 'movement',
    { type: 'stage', stage: 3 }, { kind: 'dash', damage: 2 }, { active: true, emberCost: 0.05, cooldown: 0.36, hooks: ['onDash', 'modifyDamage'] }),
  A('wings', 'القفزة المزدوجة', 'اقفز مرة أخرى وأنت في الهواء.', 'movement',
    { type: 'stage', stage: 4 }, { kind: 'extraJumps', extraJumps: 1 }, { hooks: ['modifyJump'] }),
  A('glide', 'انزلاق الجمرة', 'انزلق ببطء على التيارات الهوائية مستهلكًا جمرة قليلة.', 'movement',
    { type: 'stage', stage: 5 }, { kind: 'glide', fallSpeed: 62 }, { active: true, emberCost: 0.17, hooks: ['modifyFall'] }),
  A('shadow_step', 'خطوة الظل', 'يتحول الاندفاع إلى انتقال قصير عبر الظلال مع حصانة أطول.', 'movement',
    { type: 'skill', points: 2 }, { kind: 'shadowStep', teleport: 34, iframeBonus: 0.12 },
    { hooks: ['onDash'] }),
  A('wall_climb', 'تسلق الجدران', 'اصعد الجدران بالضغط نحوها مع الأعلى مقابل جمرة.', 'movement',
    { type: 'stage', stage: 6 }, { kind: 'wallClimb', climbSpeed: 74, emberPerSec: 0.08 },
    { active: true, emberCost: 0.08, hooks: ['modifyWall'] }),
  A('grapple_hook', 'خطاف الجمرة', 'الأعلى + الاندفاع: خطاف يشدّك نحو أقرب سطح صلب أمامك وأعلاك.', 'movement',
    { type: 'secret', secret: 'grapple_cache' }, { kind: 'grapple', range: 150, pullSpeed: 430 },
    { active: true, emberCost: 0.14, cooldown: 1.1, hooks: ['onGrapple'] }),
  A('hover', 'تحليق الجمرة', 'اضغط الأعلى في الهواء لتحوم لحظات مقابل جمرة.', 'movement',
    { type: 'boss', boss: 'bellwright' }, { kind: 'hover', fallSpeed: 10, emberPerSec: 0.22 },
    { active: true, emberCost: 0.22, hooks: ['modifyFall'] }),
  A('triple_jump', 'القفزة الثلاثية', 'قفزة هوائية إضافية فوق القفزة المزدوجة.', 'movement',
    { type: 'skill', points: 3 }, { kind: 'extraJumps', extraJumps: 1 }, { hooks: ['modifyJump'] }),
  A('ground_pound', 'ضربة الأرض', 'الأسفل + الهجوم في الهواء: سقوط عنيف يهز الأرض ويؤذي حولك.', 'movement',
    { type: 'stage', stage: 7 }, { kind: 'groundPound', damage: 3, radius: 58, fallSpeed: 640 },
    { active: true, emberCost: 0.12, cooldown: 0.8, implementation: 'hybrid', hooks: ['onLand', 'areaDamage'] }),
  A('swim_dash', 'اندفاع الأعماق', 'اندفاع أسرع وأرخص تحت الماء وسباحة أسرع.', 'movement',
    { type: 'secret', secret: 'cistern_depths' }, { kind: 'swim', swimSpeedMul: 1.35, dashCostMul: 0.5 },
    { hooks: ['modifySpeed', 'onDash'] }),
  A('ledge_mantle', 'تسلق الحافة', 'اندفاعة صغيرة لأعلى عند الاصطدام بحافة أثناء القفز.', 'movement',
    { type: 'skill', points: 1 }, { kind: 'ledgeMantle', boost: 150 }, { hooks: ['modifyWall'] }),

  /* ---------------------------------------------------------- قتال */
  A('bolt', 'طلقة الجمرة', 'اطلق شرارة نار حية نحو اتجاه نظرك.', 'combat',
    { type: 'start' }, { kind: 'bolt', damage: 1 }, { active: true, emberCost: 0.09, cooldown: 0.23, hooks: ['modifyDamage', 'onHit'] }),
  A('parry', 'صدّ النور', 'اضغط التفاعل في اللحظة المناسبة لصد ضربة واستعادة جمرة.', 'combat',
    { type: 'stage', stage: 2 }, { kind: 'parry', window: 0.24, emberGain: 0.18 },
    { active: true, cooldown: 0.7, hooks: ['onHurt', 'modifyIncomingDamage'] }),
  A('counter_strike', 'الهجوم المضاد', 'بعد صد ناجح تضرب طلقتك التالية بقوة مضاعفة.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'counter', damageMul: 2, window: 2.5 },
    { hooks: ['onHurt', 'modifyDamage'] }),
  A('crit_focus', 'تركيز حاسم', 'فرصة لضربات حرجة بضرر أكبر.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'crit', critChance: 0.14, critMul: 2 },
    { hooks: ['modifyDamage'] }),
  A('charged_bolt', 'الطلقة المشحونة', 'واصل الضغط على الهجوم لشحن طلقة أكبر وأقوى.', 'combat',
    { type: 'stage', stage: 8 }, { kind: 'chargedBolt', chargeTime: 0.45, damageBonus: 2, emberCost: 0.16 },
    { active: true, emberCost: 0.16, cooldown: 0.5, implementation: 'hybrid', hooks: ['modifyDamage', 'spawnProjectiles'] }),
  A('clone_strike', 'ضربة المستنسخ', 'يترك الاندفاع ظلًا يضرب مكان انطلاقك بعد لحظة.', 'combat',
    { type: 'skill', points: 3 }, { kind: 'clone', damage: 2, radius: 46, delay: 0.35 },
    { implementation: 'hook', hooks: ['onDash', 'spawnClone'] }),
  A('aerial_strike', 'الهجوم الجوي', 'الأعلى + الهجوم في الهواء: انقضاض قطري بطلقة قوية.', 'combat',
    { type: 'stage', stage: 9 }, { kind: 'aerialStrike', damageBonus: 1, vx: 300, vy: 190 },
    { active: true, emberCost: 0.1, cooldown: 0.6, implementation: 'hybrid', hooks: ['modifyDamage'] }),
  A('whirlwind', 'الدوّار الناري', 'الأسفل + الهجوم على الأرض: دوّار يؤذي كل من حولك.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'whirlwind', damage: 2, radius: 64 },
    { active: true, emberCost: 0.2, cooldown: 1.6, implementation: 'hybrid', hooks: ['areaDamage'] }),
  A('combo_chain', 'سلسلة الضربات', 'كل إصابة متتالية ترفع ضررك حتى تنقطع السلسلة.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'combo', perHit: 0.06, maxBonus: 0.6, window: 2.2 },
    { hooks: ['onHit', 'modifyDamage'] }),
  A('piercing_bolt', 'الطلقة الخارقة', 'طلقاتك تخترق الأعداء والدروع.', 'combat',
    { type: 'boss', boss: 'warden' }, { kind: 'boltModifier', pierce: true },
    { implementation: 'hook', hooks: ['modifyProjectile'] }),
  A('split_bolt', 'الطلقة المنقسمة', 'تنقسم طلقتك إلى طلقتين إضافيتين بزاوية.', 'combat',
    { type: 'secret', secret: 'split_cache' }, { kind: 'boltModifier', split: 2 },
    { implementation: 'hook', hooks: ['modifyProjectile', 'spawnProjectiles'] }),
  A('homing_bolt', 'الطلقة الموجّهة', 'تنحني طلقاتك بلطف نحو أقرب عدو.', 'combat',
    { type: 'stage', stage: 10 }, { kind: 'boltModifier', homingRate: 520 },
    { implementation: 'hook', hooks: ['modifyProjectile'] }),
  A('dash_slash', 'شق الاندفاع', 'ضرر الاندفاع أكبر ويمدّ حصانتك عند إصابة عدو.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'dashSlash', damageBonus: 1, iframeBonus: 0.08 },
    { hooks: ['onDash', 'modifyDamage'] }),
  A('executioner', 'الجلاد', 'ضرر إضافي ضد الأعداء منخفضي الصحة.', 'combat',
    { type: 'skill', points: 3 }, { kind: 'execute', threshold: 0.3, damageMul: 1.6 },
    { hooks: ['modifyDamage'] }),
  A('rapid_bolt', 'وابل الجمر', 'تبريد طلقة أقصر بكثير مقابل ضرر ثابت.', 'combat',
    { type: 'stage', stage: 11 }, { kind: 'boltRate', cooldownMul: 0.62 }, { hooks: ['modifyCooldown'] }),
  A('heavy_bolt', 'طلقة المطرقة', 'طلقات أثقل بضرر إضافي وسرعة أعلى قليلًا.', 'combat',
    { type: 'skill', points: 2 }, { kind: 'boltPower', damageBonus: 1, speedMul: 1.08 },
    { hooks: ['modifyDamage'] }),

  A('lifesteal', 'سرقة الحياة', 'إصاباتك تتراكم لتعيد إليك قلبًا مع الوقت.', 'combat',
    { type: 'secret', secret: 'vampire_cache' }, { kind: 'lifesteal', lifesteal: 0.09 },
    { hooks: ['onHit'] }),

  /* ---------------------------------------------------------- عنصرية */
  A('fire_burst', 'انفجار ناري', 'الأعلى + الخاص: انفجار يحرق من حولك.', 'elemental',
    { type: 'boss', boss: 'warden' }, { kind: 'elementalBurst', element: 'fire', damage: 3, radius: 82, status: 'burn', statusDuration: 2.5 },
    { active: true, emberCost: 0.32, cooldown: 3.2, implementation: 'hybrid', hooks: ['areaDamage', 'status'] }),
  A('ice_nova', 'نوفا الجليد', 'الأعلى + الخاص: موجة جليد تبطئ الأعداء حولك.', 'elemental',
    { type: 'stage', stage: 12 }, { kind: 'elementalBurst', element: 'ice', damage: 2, radius: 96, status: 'freeze', statusDuration: 2, slow: 0.45 },
    { active: true, emberCost: 0.3, cooldown: 3.6, implementation: 'hybrid', hooks: ['areaDamage', 'status'] }),
  A('chain_lightning', 'البرق المتسلسل', 'الأعلى + الخاص: برق يقفز بين أقرب الأعداء.', 'elemental',
    { type: 'boss', boss: 'bellwright' }, { kind: 'chainLightning', element: 'lightning', damage: 2, chains: 4, range: 170 },
    { active: true, emberCost: 0.28, cooldown: 3, implementation: 'hook', hooks: ['chainLightning'] }),
  A('venom_bolt', 'طلقة السم', 'طلقاتك تسمم الأعداء لضرر مستمر.', 'elemental',
    { type: 'skill', points: 2 }, { kind: 'boltElement', element: 'venom', status: 'poison', statusDuration: 3 },
    { implementation: 'hook', hooks: ['modifyProjectile', 'status'] }),
  A('frost_armor', 'درع الصقيع', 'يقلل الضرر المتلقى ويبطئ المهاجم عند إصابتك.', 'elemental',
    { type: 'stage', stage: 13 }, { kind: 'armor', damageTakenMul: 0.88, status: 'freeze', slow: 0.6 },
    { implementation: 'hybrid', hooks: ['modifyIncomingDamage', 'onHurt', 'status'] }),
  A('storm_dash', 'اندفاع العاصفة', 'اندفاعك يصعق من يمر بهم ويترك برقًا خلفه.', 'elemental',
    { type: 'skill', points: 3 }, { kind: 'stormDash', damageBonus: 1, status: 'shock' },
    { implementation: 'hybrid', hooks: ['onDash', 'status'] }),
  A('magma_skin', 'جلد الصهارة', 'من يضربك عن قرب يحترق، وتقاوم النار.', 'elemental',
    { type: 'skill', points: 3 }, { kind: 'thorns', reflect: 1, element: 'fire', status: 'burn' },
    { implementation: 'hybrid', hooks: ['onHurt', 'status'] }),
  A('void_bolt', 'طلقة الفراغ', 'في طور الظلمة تصبح طلقاتك خارقة وأقوى.', 'elemental',
    { type: 'secret', secret: 'void_cache' }, { kind: 'voidBolt', umbraDamageBonus: 1, pierceInUmbra: true },
    { implementation: 'hook', hooks: ['modifyDamage', 'modifyProjectile'] }),

  /* ---------------------------------------------------------- دفاعية */
  A('ember_shield', 'درع الجمرة', 'درع يمتص ضربة ثم يعيد شحن نفسه مع الوقت.', 'defense',
    { type: 'skill', points: 3 }, { kind: 'shield', shieldPoints: 1, recharge: 7 },
    { hooks: ['modifyIncomingDamage', 'applyAbilities'] }),
  A('iron_skin', 'جلد الحديد', 'تتلقى ضررًا أقل من كل المصادر.', 'defense',
    { type: 'skill', points: 2 }, { kind: 'armor', damageTakenMul: 0.85 },
    { hooks: ['modifyIncomingDamage'] }),
  A('thorns', 'أشواك النور', 'تعيد جزءًا من الضرر إلى مهاجمك.', 'defense',
    { type: 'stage', stage: 14 }, { kind: 'thorns', reflect: 1 },
    { implementation: 'hybrid', hooks: ['onHurt'] }),
  A('second_wind', 'نَفَس ثانٍ', 'تنجو من ضربة قاتلة مرة واحدة وتستعيد قلبًا.', 'defense',
    { type: 'skill', points: 3 }, { kind: 'revive', heal: 1, cooldown: 90 },
    { cooldown: 90, hooks: ['onHurt', 'revive'] }),
  A('regen_aura', 'هالة التجدد', 'تستعيد صحتك ببطء ما دامت جمرتك مرتفعة.', 'defense',
    { type: 'skill', points: 2 }, { kind: 'regen', hpPerSec: 0.03, emberThreshold: 0.55 },
    { hooks: ['applyAbilities'] }),
  A('feather_fall', 'سقوط الريشة', 'أقصى سرعة سقوط أقل وتحكم هوائي أفضل.', 'defense',
    { type: 'skill', points: 1 }, { kind: 'featherFall', maxFallMul: 0.78, airControlMul: 1.2 },
    { hooks: ['modifyFall', 'modifySpeed'] }),
  A('umbra_mastery', 'إتقان الظلمة', 'في الظلمة: ضرر أعلى ونزيف جمرة أبطأ.', 'defense',
    { type: 'boss', boss: 'aurel' }, { kind: 'umbra', damageMul: 1.25, darkDrainMul: 0.55 },
    { hooks: ['modifyDamage', 'applyAbilities'] }),
  A('guardian_heart', 'قلب الحارس', 'قلب إضافي كامل.', 'defense',
    { type: 'skill', points: 3 }, { kind: 'maxHp', maxHpBonus: 1 }, { hooks: ['applyAbilities'] }),

  /* ---------------------------------------------------------- سلبية */
  A('swift_boots', 'حذاء الريح', 'سرعة ركض أعلى.', 'passive',
    { type: 'skill', points: 1 }, { kind: 'speed', runSpeedMul: 1.14 }, { hooks: ['modifySpeed'] }),
  A('ember_heart', 'قلب الجمرة', 'تجدد جمرة أسرع وتكاليف قدرات أقل.', 'passive',
    { type: 'skill', points: 2 }, { kind: 'ember', emberRegenMul: 1.45, emberCostMul: 0.85 },
    { hooks: ['applyAbilities', 'modifyCost'] }),
  A('scholar', 'عقل الباحث', 'خبرة أكثر من كل مصدر.', 'passive',
    { type: 'skill', points: 1 }, { kind: 'xp', xpMul: 1.3 }, { implementation: 'hook', hooks: ['modifyReward'] }),
  A('lucky_mote', 'جمرة الحظ', 'جمرات ومكافآت أكثر من الأعداء والصناديق.', 'passive',
    { type: 'secret', secret: 'lucky_cache' }, { kind: 'reward', moteMul: 1.35 },
    { implementation: 'hook', hooks: ['modifyReward'] }),
  A('magnet_core', 'نواة الجذب', 'تجذب الجمرات القريبة إليك.', 'passive',
    { type: 'skill', points: 1 }, { kind: 'magnet', magnetRadius: 74 },
    { implementation: 'hook', hooks: ['modifyPickup'] }),
  A('silent_steps', 'خطوات صامتة', 'الأعداء ينتبهون إليك من مسافة أقصر.', 'passive',
    { type: 'skill', points: 1 }, { kind: 'stealth', aggroMul: 0.68 },
    { implementation: 'hook', hooks: ['modifyAggro'] }),
  A('sturdy_boots', 'ثبات الجبل', 'ارتداد أقل عند تلقي الضرر.', 'passive',
    { type: 'stage', stage: 15 }, { kind: 'sturdy', knockbackMul: 0.45 }, { hooks: ['onHurt'] }),

  /* ---------------------------------------------------------- استكشاف */
  A('secret_sense', 'حس الأسرار', 'تلمع المخبآت القريبة وتظهر إشارة اتجاه.', 'exploration',
    { type: 'secret', secret: 'first_cache' }, { kind: 'sense', secretRadius: 190 },
    { implementation: 'hook', hooks: ['modifySense'] }),
  A('treasure_sense', 'حس الكنوز', 'تكشف الصناديق والجمرات الكبيرة من بعيد.', 'exploration',
    { type: 'stage', stage: 16 }, { kind: 'sense', treasureRadius: 240 },
    { implementation: 'hook', hooks: ['modifySense'] }),
  A('cartographer', 'رسم الخرائط', 'المناطق المكتشفة تظهر كاملة على الخريطة.', 'exploration',
    { type: 'skill', points: 1 }, { kind: 'map', mapReveal: true },
    { implementation: 'hook', hooks: ['modifyMap'] }),
  A('light_bearer', 'حاملة النور', 'نصف قطر نورك أكبر في الظلام.', 'exploration',
    { type: 'stage', stage: 17 }, { kind: 'light', lightRadiusMul: 1.5 },
    { implementation: 'hook', hooks: ['modifyLight'] }),
  A('dark_vision', 'رؤية الظلام', 'نزيف الجمرة في الظلام أبطأ بكثير.', 'exploration',
    { type: 'skill', points: 2 }, { kind: 'darkVision', darkDrainMul: 0.45 }, { hooks: ['applyAbilities'] }),
  A('water_breathing', 'نَفَس الماء', 'سباحة أسرع ولا عقوبة جمرة تحت الماء.', 'exploration',
    { type: 'skill', points: 2 }, { kind: 'swim', swimSpeedMul: 1.25 }, { hooks: ['modifySpeed'] }),
  A('fast_travel_attune', 'تناغم السفر', 'تفعيل نقاط السفر السريع من مسافة أبعد.', 'exploration',
    { type: 'boss', boss: 'bellwright' }, { kind: 'fastTravel', attuneRadiusMul: 1.8 },
    { implementation: 'hook', hooks: ['modifyFastTravel'] }),

  /* ---------------------------------------------------------- نهائية / خاصة */
  A('nova', 'انفجار النور', 'الخاص: موجة جمرة مدمرة حولك.', 'ultimate',
    { type: 'stage', stage: 2 }, { kind: 'nova', damage: 3, radius: 96 },
    { active: true, emberCost: 0.5, cooldown: 0.5, hooks: ['areaDamage'] }),
  A('time_slow', 'إبطاء الزمن', 'الأسفل + الخاص: يبطأ الأعداء والمقذوفات حولك.', 'ultimate',
    { type: 'boss', boss: 'bellwright' }, { kind: 'timeSlow', scale: 0.42, duration: 3 },
    { active: true, emberCost: 0.38, cooldown: 9, implementation: 'hybrid', hooks: ['slowTime'] }),
  A('blink_strike', 'ضربة الوميض', 'انتقال فوري خلف أقرب عدو مع ضربة قوية.', 'ultimate',
    { type: 'skill', points: 3 }, { kind: 'blinkStrike', range: 190, damage: 3 },
    { active: true, emberCost: 0.3, cooldown: 5, implementation: 'hybrid', hooks: ['onBlink', 'modifyDamage'] }),
  A('solar_cataclysm', 'كارثة الشمس', 'التفاعل + الخاص: انفجار شمسي هائل يطهر الشاشة.', 'ultimate',
    { type: 'skill', points: 4 }, { kind: 'ultimateArea', element: 'fire', damage: 8, radius: 240, status: 'burn' },
    { active: true, emberCost: 0.85, cooldown: 24, implementation: 'hybrid', hooks: ['areaDamage', 'ultimate'] }),
  A('eclipse_form', 'هيئة الكسوف', 'التفاعل + الخاص: طور ظلمة مؤقت بسرعة وضرر وحصانة جزئية.', 'ultimate',
    { type: 'skill', points: 4 }, { kind: 'eclipse', duration: 6, speedMul: 1.3, damageMul: 1.5, damageTakenMul: 0.6 },
    { active: true, emberCost: 0.7, cooldown: 26, hooks: ['ultimate', 'modifyDamage', 'modifySpeed'] }),
  A('phoenix_rebirth', 'بعث العنقاء', 'عند الموت تنبعث بنصف صحتك في انفجار ناري.', 'ultimate',
    { type: 'skill', points: 4 }, { kind: 'revive', healRatio: 0.5, damage: 5, radius: 120, cooldown: 120 },
    { cooldown: 120, implementation: 'hybrid', hooks: ['onHurt', 'revive', 'areaDamage'] }),
  A('meteor_rain', 'مطر الشهب', 'التفاعل + الخاص: شهب تنهمر على الأعداء حولك.', 'ultimate',
    { type: 'boss', boss: 'aurel' }, { kind: 'meteorRain', count: 9, damage: 3, radius: 150 },
    { active: true, emberCost: 0.8, cooldown: 22, implementation: 'hook', hooks: ['meteorRain', 'ultimate'] }),
]);

export const ABILITY_MAP = Object.freeze(Object.fromEntries(ABILITY_DEFS.map((a) => [a.id, a])));
export const ABILITY_IDS = Object.freeze(ABILITY_DEFS.map((a) => a.id));
export const abilityById = (id) => ABILITY_MAP[id] || null;

/** توحيد صيغ الفتح: Array | Set | {id: level} | Map -> Map(id -> level>=1). */
export function normalizeUnlocked(input) {
  const out = new Map();
  const put = (id, level = 1) => {
    const def = ABILITY_MAP[id];
    if (!def) return;
    const lv = clamp(Math.floor(Number(level) || 1), 1, def.maxLevel);
    out.set(id, Math.max(out.get(id) || 0, lv));
  };
  if (!input) return out;
  if (input instanceof Map) { for (const [id, lv] of input) put(id, lv); }
  else if (input instanceof Set || Array.isArray(input)) { for (const id of input) put(id, 1); }
  else if (typeof input === 'object') { for (const [id, lv] of Object.entries(input)) if (lv) put(id, lv); }
  return out;
}
export const abilityLevel = (unlocked, id) => normalizeUnlocked(unlocked).get(id) || 0;

/** إحصاءات مشتقة من القدرات المفتوحة ومستوياتها (نقية، بلا آثار جانبية). */
export function computeAbilityStats(unlockedInput) {
  const unlocked = normalizeUnlocked(unlockedInput);
  const s = {
    runSpeedMul: 1, airControlMul: 1, jumpVelMul: 1, extraJumps: 0,
    maxFallMul: 1, swimSpeedMul: 1, knockbackMul: 1,
    maxHpBonus: 0, damageTakenMul: 1, iframeMul: 1, shieldPoints: 0,
    emberRegenMul: 1, emberCostMul: 1, darkDrainMul: 1,
    boltDamageBonus: 0, boltSpeedMul: 1, boltCooldownMul: 1, dashCooldownMul: 1,
    damageMul: 1, // مضاعف ضرر عام (تآزر loadouts.js يدمجه عبر applySynergiesToStats)
    dashDamageBonus: 0, critChance: 0, critMul: 1.5, lifesteal: 0,
    xpMul: 1, moteMul: 1, magnetRadius: 0, aggroMul: 1,
    lightRadiusMul: 1, secretRadius: 0, treasureRadius: 0,
    mapReveal: false, fastTravelRadiusMul: 1,
  };
  for (const [id, lv] of unlocked) {
    const e = ABILITY_MAP[id].effect;
    const k = 1 + (lv - 1) * 0.35; // التطوير يعزز الأثر دون مضاعفته بجنون
    if (e.extraJumps) s.extraJumps += e.extraJumps;
    if (e.runSpeedMul) s.runSpeedMul *= 1 + (e.runSpeedMul - 1) * k;
    if (e.airControlMul) s.airControlMul *= 1 + (e.airControlMul - 1) * k;
    if (e.maxFallMul) s.maxFallMul *= 1 + (e.maxFallMul - 1) * k;
    if (e.swimSpeedMul) s.swimSpeedMul *= 1 + (e.swimSpeedMul - 1) * k;
    if (e.knockbackMul) s.knockbackMul *= 1 + (e.knockbackMul - 1) * k;
    if (e.maxHpBonus) s.maxHpBonus += e.maxHpBonus * lv;
    if (e.damageTakenMul) s.damageTakenMul *= 1 + (e.damageTakenMul - 1) * k;
    if (e.iframeBonus) s.iframeMul += e.iframeBonus * k;
    if (e.shieldPoints) s.shieldPoints += e.shieldPoints + (lv - 1);
    if (e.emberRegenMul) s.emberRegenMul *= 1 + (e.emberRegenMul - 1) * k;
    if (e.emberCostMul) s.emberCostMul *= 1 + (e.emberCostMul - 1) * k;
    if (e.darkDrainMul) s.darkDrainMul *= 1 + (e.darkDrainMul - 1) * k;
    if (e.damageBonus && id !== 'dash_slash' && id !== 'storm_dash') s.boltDamageBonus += e.damageBonus * lv;
    if (e.damageBonus && (id === 'dash_slash' || id === 'storm_dash')) s.dashDamageBonus += e.damageBonus * lv;
    if (e.speedMul) s.boltSpeedMul *= 1 + (e.speedMul - 1) * k;
    if (e.cooldownMul) s.boltCooldownMul *= 1 + (e.cooldownMul - 1) * k;
    if (e.lifesteal) s.lifesteal += e.lifesteal * k;
    if (e.critChance) { s.critChance += e.critChance * k; s.critMul = Math.max(s.critMul, e.critMul || 2); }
    if (e.xpMul) s.xpMul *= 1 + (e.xpMul - 1) * k;
    if (e.moteMul) s.moteMul *= 1 + (e.moteMul - 1) * k;
    if (e.magnetRadius) s.magnetRadius = Math.max(s.magnetRadius, e.magnetRadius * k);
    if (e.aggroMul) s.aggroMul *= 1 + (e.aggroMul - 1) * k;
    if (e.lightRadiusMul) s.lightRadiusMul *= 1 + (e.lightRadiusMul - 1) * k;
    if (e.secretRadius) s.secretRadius = Math.max(s.secretRadius, e.secretRadius * k);
    if (e.treasureRadius) s.treasureRadius = Math.max(s.treasureRadius, e.treasureRadius * k);
    if (e.mapReveal) s.mapReveal = true;
    if (e.attuneRadiusMul) s.fastTravelRadiusMul *= 1 + (e.attuneRadiusMul - 1) * k;
  }
  s.critChance = clamp(s.critChance, 0, 0.65);
  s.damageTakenMul = clamp(s.damageTakenMul, 0.45, 1.5);
  s.runSpeedMul = clamp(s.runSpeedMul, 0.6, 1.6);
  return s;
}

/** حالة تشغيل القدرات (تبريدات/درع/كومبو...) — تُحفظ على اللاعب لا في الحفظ. */
export function createAbilityRuntime() {
  return {
    cooldowns: {}, shield: 0, shieldTimer: 0, combo: 0, comboTimer: 0,
    parryTimer: 0, counterTimer: 0, chargeTime: 0, eclipseTimer: 0,
    timeSlowTimer: 0, reviveCooldown: 0, regenAcc: 0, elementalIndex: 0,
    ultimateIndex: 0, groundPoundArmed: false, lifestealAcc: 0,
  };
}

const has = (unlocked, id) => normalizeUnlocked(unlocked).has(id);

/**
 * تطبيق دوري على اللاعب: إحصاءات، تبريدات، درع، تجدد، مؤقتات.
 * آمن مع لاعب بسيط (كائن عادي) لأغراض الاختبار.
 */
export function applyAbilities(player, unlockedInput, dt = 0) {
  if (!player) return null;
  const unlocked = normalizeUnlocked(unlockedInput ?? player.abilities);
  const stats = computeAbilityStats(unlocked);
  player.abilityStats = stats;
  player.abilityLevels = Object.fromEntries(unlocked);
  if (!player.abilityRuntime) player.abilityRuntime = createAbilityRuntime();
  const rt = player.abilityRuntime;
  if (player._baseMaxHp == null) player._baseMaxHp = player.maxHp || 5;
  const newMax = player._baseMaxHp + stats.maxHpBonus;
  if (newMax !== player.maxHp) {
    player.maxHp = newMax;
    player.hp = clamp(player.hp ?? newMax, 0, newMax);
  }
  const step = Math.max(0, Number(dt) || 0);
  for (const id of Object.keys(rt.cooldowns)) rt.cooldowns[id] = Math.max(0, rt.cooldowns[id] - step);
  rt.parryTimer = Math.max(0, rt.parryTimer - step);
  rt.counterTimer = Math.max(0, rt.counterTimer - step);
  rt.eclipseTimer = Math.max(0, rt.eclipseTimer - step);
  rt.timeSlowTimer = Math.max(0, rt.timeSlowTimer - step);
  rt.reviveCooldown = Math.max(0, rt.reviveCooldown - step);
  rt.comboTimer -= step;
  if (rt.comboTimer <= 0) rt.combo = 0;
  player.timeScale = rt.timeSlowTimer > 0 ? (ABILITY_MAP.time_slow.effect.scale) : 1;
  player.eclipseActive = rt.eclipseTimer > 0;

  // الدرع يعيد الشحن بعد فترة بلا ضرر.
  if (stats.shieldPoints > 0) {
    rt.shieldTimer += step;
    const recharge = ABILITY_MAP.ember_shield.effect.recharge;
    if (rt.shield < stats.shieldPoints && rt.shieldTimer >= recharge) {
      rt.shield = stats.shieldPoints;
    }
  } else rt.shield = 0;
  player.shield = rt.shield;

  // هالة التجدد: كسر قلب يتراكم حتى يكتمل قلب.
  if (unlocked.has('regen_aura') && step > 0 && player.hp > 0 && player.hp < player.maxHp &&
      (player.ember01 ?? 1) >= ABILITY_MAP.regen_aura.effect.emberThreshold) {
    rt.regenAcc += ABILITY_MAP.regen_aura.effect.hpPerSec * step *
      (1 + ((unlocked.get('regen_aura') || 1) - 1) * 0.5);
    if (rt.regenAcc >= 1) { player.hp = Math.min(player.maxHp, player.hp + 1); rt.regenAcc -= 1; }
  }
  return stats;
}

export const abilityReady = (player, id) =>
  !player?.abilityRuntime || (player.abilityRuntime.cooldowns[id] || 0) <= 0;
export function startCooldown(player, id) {
  if (!player.abilityRuntime) player.abilityRuntime = createAbilityRuntime();
  const def = ABILITY_MAP[id];
  player.abilityRuntime.cooldowns[id] = def ? def.cooldown : 0;
}

/**
 * تعديل ضرر صادر. ctx: {source, targetHp01, random, umbra}
 * يعيد {damage, crit, comboBonus} — damage عدد صحيح >=1 إن كان الأصل >0.
 */
export function modifyOutgoingDamage(player, baseDamage, ctx = {}) {
  const unlocked = normalizeUnlocked(player?.abilityLevels ?? player?.abilities);
  const stats = player?.abilityStats || computeAbilityStats(unlocked);
  const rt = player?.abilityRuntime || createAbilityRuntime();
  let mul = stats.damageMul || 1; // يشمل أثر تآزر المجموعات إن دُمج في الإحصاءات
  let crit = false;
  if (stats.critChance > 0 && (ctx.random || Math.random)() < stats.critChance) {
    crit = true; mul *= stats.critMul;
  }
  if (unlocked.has('combo_chain')) {
    mul *= 1 + Math.min(ABILITY_MAP.combo_chain.effect.maxBonus,
      rt.combo * ABILITY_MAP.combo_chain.effect.perHit);
  }
  if (rt.counterTimer > 0 && unlocked.has('counter_strike')) mul *= ABILITY_MAP.counter_strike.effect.damageMul;
  if (unlocked.has('executioner') && ctx.targetHp01 != null &&
      ctx.targetHp01 <= ABILITY_MAP.executioner.effect.threshold) {
    mul *= ABILITY_MAP.executioner.effect.damageMul;
  }
  if (ctx.umbra && unlocked.has('umbra_mastery')) mul *= ABILITY_MAP.umbra_mastery.effect.damageMul;
  if (rt.eclipseTimer > 0) mul *= ABILITY_MAP.eclipse_form.effect.damageMul;
  const damage = baseDamage > 0 ? Math.max(1, Math.round(baseDamage * mul)) : baseDamage;
  return { damage, crit, multiplier: mul };
}

/** تعديل ضرر وارد قبل الدرع/الصد (يعالجهما اللاعب). */
export function modifyIncomingDamage(player, baseDamage) {
  const stats = player?.abilityStats || computeAbilityStats(player?.abilityLevels ?? player?.abilities);
  let mul = stats.damageTakenMul;
  if (player?.abilityRuntime?.eclipseTimer > 0) mul *= ABILITY_MAP.eclipse_form.effect.damageTakenMul;
  if (baseDamage <= 0) return baseDamage;
  // الضرر في اللعبة قلوب صحيحة؛ التخفيف يظهر عند الضربات الثقيلة أو يتراكم كاحتمال صد جزئي.
  return Math.max(1, Math.round(baseDamage * mul));
}

/** خطاف إصابة عدو — يعيده المنسق عند كل إصابة؛ يعيد أحداثًا للتنفيذ. */
export function onAbilityHit(player, event = {}) {
  const unlocked = normalizeUnlocked(player?.abilityLevels ?? player?.abilities);
  if (!player.abilityRuntime) player.abilityRuntime = createAbilityRuntime();
  const rt = player.abilityRuntime;
  const events = [];
  if (unlocked.has('combo_chain')) {
    rt.combo += 1;
    rt.comboTimer = ABILITY_MAP.combo_chain.effect.window;
  }
  if (unlocked.has('lifesteal') && event.damage > 0 && player.hp > 0 && player.hp < player.maxHp) {
    rt.lifestealAcc = (rt.lifestealAcc || 0) + event.damage *
      ABILITY_MAP.lifesteal.effect.lifesteal * (unlocked.get('lifesteal') || 1);
    if (rt.lifestealAcc >= 1) {
      player.hp = Math.min(player.maxHp, player.hp + 1);
      rt.lifestealAcc -= 1;
      events.push({ type: 'heal', amount: 1, source: 'lifesteal', x: player.x, y: player.y });
    }
  }
  if (event.element && event.status) {
    events.push({ type: 'status', element: event.element, status: event.status,
      duration: event.statusDuration || 2, x: event.x ?? player.x, y: event.y ?? player.y,
      target: event.target || null });
  }
  return events;
}

/** خطاف قتل عدو: سرقة حياة/جمرة/خبرة عبر أحداث لا ادعاء تنفيذ مباشر. */
export function onAbilityKill(player, event = {}) {
  const unlocked = normalizeUnlocked(player?.abilityLevels ?? player?.abilities);
  const stats = player?.abilityStats || computeAbilityStats(unlocked);
  const events = [];
  if (typeof player.addEmber === 'function') player.addEmber(0.03);
  events.push({ type: 'reward', xpMul: stats.xpMul, moteMul: stats.moteMul,
    x: event.x ?? player.x, y: event.y ?? player.y, source: event.source || 'bolt' });
  return events;
}

/** خطاف تلقي ضرر (بعد نجاح الضربة): أشواك/صقيع/صهارة كأحداث. */
export function onAbilityHurt(player, event = {}) {
  const unlocked = normalizeUnlocked(player?.abilityLevels ?? player?.abilities);
  const events = [];
  for (const id of ['thorns', 'magma_skin', 'frost_armor']) {
    if (!unlocked.has(id)) continue;
    const e = ABILITY_MAP[id].effect;
    events.push({ type: 'reflectDamage', ability: id, damage: e.reflect || 0,
      element: e.element || null, status: e.status || null, slow: e.slow || null,
      x: player.x, y: player.y, dir: event.dir || 0 });
  }
  return events;
}

/** حقول مقذوف الطلقة المعدّلة بالقدرات (يستهلكها play/projectiles). */
export function boltModifiers(player, umbra = false) {
  const unlocked = normalizeUnlocked(player?.abilityLevels ?? player?.abilities);
  const mods = { pierce: false, split: 0, homingRate: 0, element: null, status: null, statusDuration: 0 };
  if (unlocked.has('piercing_bolt')) mods.pierce = true;
  if (unlocked.has('split_bolt')) mods.split = ABILITY_MAP.split_bolt.effect.split;
  if (unlocked.has('homing_bolt')) mods.homingRate = ABILITY_MAP.homing_bolt.effect.homingRate;
  if (unlocked.has('venom_bolt')) {
    mods.element = 'venom'; mods.status = 'poison';
    mods.statusDuration = ABILITY_MAP.venom_bolt.effect.statusDuration;
  }
  if (umbra && unlocked.has('void_bolt')) {
    mods.element = 'void'; mods.pierce = true;
  }
  return mods;
}

/* ============================================================ شجرة مهارات */
export const SKILL_PATHS = Object.freeze({
  warrior: { id: 'warrior', nameAr: 'المحارب', descAr: 'ضرر مباشر ودفاع ثقيل.' },
  shadow: { id: 'shadow', nameAr: 'الظل', descAr: 'سرعة وحرج وانتقال خاطف.' },
  survivor: { id: 'survivor', nameAr: 'الناجي', descAr: 'بقاء واستكشاف وتجدد.' },
});

const S = (id, path, nameAr, descAr, cost, requires, grantsAbility, tier) => Object.freeze({
  id, path, nameAr, descAr, cost, requires: Object.freeze(requires),
  grantsAbility: grantsAbility || null, tier, x: tier, y: 0,
});

export const SKILL_NODES = Object.freeze([
  // المحارب (10)
  S('war_might', 'warrior', 'قبضة المطرقة', 'يفتح طلقة المطرقة.', 1, [], 'heavy_bolt', 0),
  S('war_iron', 'warrior', 'جلد الحديد', 'يفتح جلد الحديد.', 1, [], 'iron_skin', 0),
  S('war_whirl', 'warrior', 'الدوّار الناري', 'يفتح الدوّار الناري.', 2, ['war_might'], 'whirlwind', 1),
  S('war_counter', 'warrior', 'الهجوم المضاد', 'يفتح الهجوم المضاد بعد الصد.', 2, ['war_iron'], 'counter_strike', 1),
  S('war_combo', 'warrior', 'سلسلة الضربات', 'يفتح سلسلة الضربات.', 2, ['war_whirl'], 'combo_chain', 2),
  S('war_shield', 'warrior', 'درع الجمرة', 'يفتح درع الجمرة.', 3, ['war_counter'], 'ember_shield', 2),
  S('war_executioner', 'warrior', 'الجلاد', 'يفتح الجلاد ضد الجرحى.', 3, ['war_combo'], 'executioner', 3),
  S('war_magma', 'warrior', 'جلد الصهارة', 'يفتح جلد الصهارة.', 3, ['war_shield'], 'magma_skin', 3),
  S('war_guardian', 'warrior', 'قلب الحارس', 'يفتح قلب الحارس.', 3, ['war_magma'], 'guardian_heart', 4),
  S('war_solar', 'warrior', 'كارثة الشمس', 'يفتح القدرة النهائية كارثة الشمس.', 4, ['war_executioner', 'war_guardian'], 'solar_cataclysm', 5),
  // الظل (10)
  S('sh_slash', 'shadow', 'شق الاندفاع', 'يفتح شق الاندفاع.', 1, [], 'dash_slash', 0),
  S('sh_crit', 'shadow', 'تركيز حاسم', 'يفتح التركيز الحاسم.', 2, [], 'crit_focus', 0),
  S('sh_step', 'shadow', 'خطوة الظل', 'يفتح خطوة الظل.', 2, ['sh_slash'], 'shadow_step', 1),
  S('sh_venom', 'shadow', 'طلقة السم', 'يفتح طلقة السم.', 2, ['sh_crit'], 'venom_bolt', 1),
  S('sh_clone', 'shadow', 'ضربة المستنسخ', 'يفتح ضربة المستنسخ.', 3, ['sh_step'], 'clone_strike', 2),
  S('sh_silent', 'shadow', 'خطوات صامتة', 'يفتح الخطوات الصامتة.', 1, ['sh_venom'], 'silent_steps', 2),
  S('sh_storm', 'shadow', 'اندفاع العاصفة', 'يفتح اندفاع العاصفة.', 3, ['sh_clone'], 'storm_dash', 3),
  S('sh_blink', 'shadow', 'ضربة الوميض', 'يفتح ضربة الوميض.', 3, ['sh_silent', 'sh_clone'], 'blink_strike', 3),
  S('sh_triple', 'shadow', 'القفزة الثلاثية', 'يفتح القفزة الثلاثية.', 3, ['sh_storm'], 'triple_jump', 4),
  S('sh_eclipse', 'shadow', 'هيئة الكسوف', 'يفتح القدرة النهائية هيئة الكسوف.', 4, ['sh_blink', 'sh_triple'], 'eclipse_form', 5),
  // الناجي (10)
  S('su_swift', 'survivor', 'حذاء الريح', 'يفتح حذاء الريح.', 1, [], 'swift_boots', 0),
  S('su_magnet', 'survivor', 'نواة الجذب', 'يفتح نواة الجذب.', 1, [], 'magnet_core', 0),
  S('su_ember', 'survivor', 'قلب الجمرة', 'يفتح قلب الجمرة.', 2, ['su_swift'], 'ember_heart', 1),
  S('su_feather', 'survivor', 'سقوط الريشة', 'يفتح سقوط الريشة.', 1, ['su_magnet'], 'feather_fall', 1),
  S('su_regen', 'survivor', 'هالة التجدد', 'يفتح هالة التجدد.', 2, ['su_ember'], 'regen_aura', 2),
  S('su_dark', 'survivor', 'رؤية الظلام', 'يفتح رؤية الظلام.', 2, ['su_feather'], 'dark_vision', 2),
  S('su_water', 'survivor', 'نَفَس الماء', 'يفتح نَفَس الماء.', 2, ['su_dark'], 'water_breathing', 3),
  S('su_scholar', 'survivor', 'عقل الباحث', 'يفتح عقل الباحث.', 1, ['su_regen'], 'scholar', 3),
  S('su_second', 'survivor', 'نَفَس ثانٍ', 'يفتح النَفَس الثاني.', 3, ['su_regen', 'su_water'], 'second_wind', 4),
  S('su_phoenix', 'survivor', 'بعث العنقاء', 'يفتح القدرة النهائية بعث العنقاء.', 4, ['su_second', 'su_scholar'], 'phoenix_rebirth', 5),
]);
export const SKILL_MAP = Object.freeze(Object.fromEntries(SKILL_NODES.map((n) => [n.id, n])));

/** حالة مهارات نقية: { points, spent, unlocked: [nodeId] } */
export function createSkillState(points = 0) {
  return { points: Math.max(0, Math.floor(points) || 0), spent: 0, unlocked: [] };
}
export function normalizeSkillState(state) {
  const s = createSkillState(state?.points || 0);
  const seen = new Set();
  for (const id of state?.unlocked || []) {
    if (SKILL_MAP[id] && !seen.has(id)) { seen.add(id); s.unlocked.push(id); }
  }
  s.spent = s.unlocked.reduce((sum, id) => sum + SKILL_MAP[id].cost, 0);
  return s;
}
export function canBuySkill(stateInput, nodeId) {
  const state = normalizeSkillState(stateInput);
  const node = SKILL_MAP[nodeId];
  if (!node) return { ok: false, reason: 'unknown-node', state };
  if (state.unlocked.includes(nodeId)) return { ok: false, reason: 'already-unlocked', state };
  const missing = node.requires.filter((r) => !state.unlocked.includes(r));
  if (missing.length) return { ok: false, reason: 'missing-requirements', missing, state };
  if (state.points < node.cost) return { ok: false, reason: 'not-enough-points', cost: node.cost, state };
  return { ok: true, reason: 'ok', cost: node.cost, state };
}
/** شراء نقي: لا يعدّل المدخل، يعيد حالة جديدة + القدرة الممنوحة. */
export function buySkill(stateInput, nodeId) {
  const check = canBuySkill(stateInput, nodeId);
  if (!check.ok) return { ...check, grantedAbility: null };
  const node = SKILL_MAP[nodeId];
  const state = {
    points: check.state.points - node.cost,
    spent: check.state.spent + node.cost,
    unlocked: [...check.state.unlocked, nodeId],
  };
  return { ok: true, reason: 'ok', cost: node.cost, state, grantedAbility: node.grantsAbility };
}
/** إعادة تعيين نقية: تستعيد كل النقاط المنفقة. */
export function respecSkills(stateInput) {
  const state = normalizeSkillState(stateInput);
  return { points: state.points + state.spent, spent: 0, unlocked: [] };
}
/** نقاط مهارة مستحقة من التقدم (لا تُعاقب الأسرار ولا الاستكشاف أبدًا). */
export function skillPointsForProgress(progress = {}) {
  const cleared = Math.max(0, Math.floor(progress.clearedStages ?? progress.cleared ?? 0) || 0);
  const bosses = Math.max(0, Math.floor(progress.bossesDefeated ?? progress.bosses ?? 0) || 0);
  const secrets = Math.max(0, Math.floor(progress.secretsFound ?? progress.secrets ?? 0) || 0);
  const level = Math.max(1, Math.floor(progress.level ?? 1) || 1);
  return clamp(cleared + bosses * 2 + Math.floor(secrets / 3) + (level - 1), 0, 60);
}
export function validateSkillTree(nodes = SKILL_NODES) {
  const errors = [];
  const ids = new Set();
  for (const n of nodes) {
    if (ids.has(n.id)) errors.push(`duplicate:${n.id}`);
    ids.add(n.id);
    if (!SKILL_PATHS[n.path]) errors.push(`bad-path:${n.id}`);
    if (!(n.cost > 0)) errors.push(`bad-cost:${n.id}`);
    if (n.grantsAbility && !ABILITY_MAP[n.grantsAbility]) errors.push(`bad-grant:${n.id}`);
  }
  for (const n of nodes) for (const r of n.requires) {
    if (!ids.has(r)) errors.push(`missing-requirement:${n.id}->${r}`);
  }
  // كشف الدورات بزيارة DFS.
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const mark = new Map();
  const visit = (id, stack) => {
    if (mark.get(id) === 2) return;
    if (mark.get(id) === 1) { errors.push(`cycle:${[...stack, id].join('>')}`); return; }
    mark.set(id, 1);
    for (const r of byId[id]?.requires || []) if (byId[r]) visit(r, [...stack, id]);
    mark.set(id, 2);
  };
  for (const n of nodes) visit(n.id, []);
  return { ok: errors.length === 0, errors };
}

/* ============================================================ صعوبة ديناميكية */
export const DIFFICULTIES = Object.freeze([
  { id: 0, key: 'story', nameAr: 'قصة', enemyHp: 0.72, enemyDamage: 0.6, enemySpeed: 0.92, bossHp: 0.75, reward: 0.9 },
  { id: 1, key: 'normal', nameAr: 'عادية', enemyHp: 1, enemyDamage: 1, enemySpeed: 1, bossHp: 1, reward: 1 },
  { id: 2, key: 'hard', nameAr: 'صعبة', enemyHp: 1.28, enemyDamage: 1.25, enemySpeed: 1.06, bossHp: 1.22, reward: 1.25 },
  { id: 3, key: 'nightmare', nameAr: 'كابوس', enemyHp: 1.62, enemyDamage: 1.55, enemySpeed: 1.14, bossHp: 1.5, reward: 1.6 },
]);
export const DIFFICULTY_LIMITS = Object.freeze({
  enemyHp: [0.55, 2.2], enemyDamage: [0.45, 1.9], enemySpeed: [0.85, 1.28],
  bossHp: [0.6, 2.1], reward: [0.8, 2.2],
});

/**
 * مضاعفات صعوبة محدودة ونقية.
 * المدخلات: {difficulty 0..3, stageIndex, abilityCount, bossesDefeated, level, deaths}
 * الأسرار/الاستكشاف لا ترفع صعوبة الأعداء أبدًا؛ ترفع المكافأة فقط إن مُررت.
 */
export function computeDynamicDifficulty(input = {}) {
  const diffId = clamp(Math.round(Number(input.difficulty ?? 1) || 0), 0, 3);
  const base = DIFFICULTIES[diffId];
  const stage = clamp(Number(input.stageIndex ?? input.stage ?? 0) || 0, 0, 60);
  const abilities = clamp(Number(input.abilityCount ?? 0) || 0, 0, ABILITY_DEFS.length);
  const bosses = clamp(Number(input.bossesDefeated ?? input.bosses ?? 0) || 0, 0, 30);
  const level = clamp(Number(input.level ?? 1) || 1, 1, 99);
  const deaths = clamp(Number(input.deaths ?? 0) || 0, 0, 999);
  const secrets = clamp(Number(input.secretsFound ?? input.secrets ?? 0) || 0, 0, 999);
  const ngPlus = clamp(Math.round(Number(input.ngPlus ?? 0) || 0), 0, 99);
  // تدرج NG+ متناقص العائد: الدورة الأولى كاملة الأثر، ثم يتباطأ النمو
  // (NG+3 ≈ ضعف NG+1 لا ثلاثة أضعاف) حتى لا يصطدم كل شيء بالسقوف مبكرًا.
  const ngScale = Math.log1p(ngPlus) / Math.LN2;

  // تقدم اللاعب يرفع التحدي بلطف شديد وبسقف، والموت المتكرر يخفف قليلًا (رحمة محدودة).
  const power = clamp(abilities * 0.004 + bosses * 0.012 + (level - 1) * 0.006, 0, 0.22);
  const stageScale = clamp(stage * 0.008, 0, 0.24);
  const mercy = diffId === 0 ? clamp(deaths * 0.01, 0, 0.12) : clamp(deaths * 0.004, 0, 0.05);
  const lim = (v, key) => clamp(v, DIFFICULTY_LIMITS[key][0], DIFFICULTY_LIMITS[key][1]);
  return Object.freeze({
    difficulty: diffId, key: base.key, nameAr: base.nameAr,
    ngPlus,
    // NG+: كل دورة ترفع الصحة/الضرر/المكافأة بحدود السقوف نفسها.
    enemyHp: lim(base.enemyHp * (1 + stageScale + power - mercy + ngScale * 0.35), 'enemyHp'),
    enemyDamage: lim(base.enemyDamage * (1 + stageScale * 0.5 + power * 0.5 - mercy + ngScale * 0.18), 'enemyDamage'),
    enemySpeed: lim(base.enemySpeed * (1 + stageScale * 0.25 + power * 0.2 + ngScale * 0.03), 'enemySpeed'),
    bossHp: lim(base.bossHp * (1 + stageScale * 0.6 + power * 0.7 - mercy * 0.5 + ngScale * 0.4), 'bossHp'),
    reward: lim(base.reward * (1 + clamp(secrets * 0.01, 0, 0.2) + stageScale * 0.3 + ngScale * 0.25), 'reward'),
  });
}

/**
 * ضرر التلامس العادي بعد تحجيم الصعوبة، بسقوف عادلة:
 * - لا يقل عن 1 أبدًا (التلامس يوجع دائمًا) ولا يتجاوز الأساس +2.
 * - الأساس 1 يبقى 1 حتى مضاعف 1.45 (صعبة متأخرة/كابوس/NG+) فيصير 2.
 * - الأساس 2+ يخف في القصة (×0.6) ويثقل في الكابوس دون قفزات قاتلة.
 */
export function scaleContactDamage(baseDmg, enemyDamageMul) {
  const base = Math.max(1, Math.round(Number(baseDmg) || 1));
  const mul = clamp(Number(enemyDamageMul) || 1, DIFFICULTY_LIMITS.enemyDamage[0], DIFFICULTY_LIMITS.enemyDamage[1]);
  return clamp(Math.round(base * mul), 1, base + 2);
}

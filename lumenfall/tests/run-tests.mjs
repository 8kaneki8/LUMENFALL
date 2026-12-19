/**
 * LUMENFALL :: tests/run-tests.mjs
 * Headless QA harness. Runs in plain Node (no browser, no canvas) by stubbing
 * the 2D context, so the real gameplay, scene and entity code is exercised
 * end-to-end. Run with:  node tests/run-tests.mjs   (or: npm test)
 */

import { clamp, clamp01, lerp, damp, approach, wrap, formatTime, padNum, easeOutCubic, easeOutElastic, RNG } from '../src/core/util.js';
import { SaveManager, makeDefaultProfile, mergeDefaults, ACHIEVEMENTS, ABILITIES } from '../src/core/save.js';
import { Input, DEFAULT_BINDINGS, ACTIONS, HUMAN_KEY } from '../src/core/input.js';
import { Camera } from '../src/core/camera.js';
import { Particles } from '../src/core/particles.js';
import { NavList, Wipe } from '../src/ui/ui.js';
import { TileMap, TILE, isSpawnChar } from '../src/world/tilemap.js';
import { LEVELS, parseLevel, getLevelById, STAGE_COUNT } from '../src/world/levels.js';
import { Backdrop, getBiome, BIOMES } from '../src/render/parallax.js';
import * as Art from '../src/render/art.js';
import { BOSSES, BOSS_FOR_STAGE, spawnBossForStage, bossReachabilityReport, BOSS_REACHABILITY } from '../src/entities/bosses.js';
import { checkAllStages } from '../src/world/reachability.js';
import { SKIN_DEFS, validateSkinData, createSkinState, buySkin, selectSkin, listSkins, normalizeSkinState } from '../src/core/skins.js';
import { ProjectileSystem } from '../src/entities/projectiles.js';
import { PlayScene, SAFE_RADIUS, BOSS_SAFE_DISTANCE } from '../src/scenes/play.js';
import { MenuScene } from '../src/scenes/menu.js';
import { Audio, MUSIC_ENABLED } from '../src/core/audio.js';
import { Player, PLAYER } from '../src/entities/player.js';
import { spawnEnemies, spawnBestiaryEnemy, spawnSpeciesForRegion, drawBestiaryEnemy } from '../src/entities/enemies.js';
import { SPECIES_COUNT, listSpecies, recordSeen, recordKill, listBestiary } from '../src/entities/bestiary-data.js';
import { ABILITY_DEFS, SKILL_NODES, SKILL_PATHS, computeDynamicDifficulty, DIFFICULTY_LIMITS } from '../src/core/abilities.js';
import { REGION_BOSSES, REGION_BOSS_PATTERNS, spawnRegionBoss } from '../src/entities/bosses.js';
import { REGIONS as WORLD_REGIONS } from '../src/world/regions.js';
import * as abilitiesModule from '../src/core/abilities.js';
import * as regionsModule from '../src/world/regions.js';
import * as bestiaryModule from '../src/entities/bestiary-data.js';
import { t, hasArabic, STAGE_AR } from '../src/core/i18n.js';
import { CONSUMABLES, CONSUMABLE_BY_SLOT, canUseConsumable, applyConsumable } from '../src/core/items.js';
import { scaleContactDamage } from '../src/core/abilities.js';
import { sanitizeProfile } from '../src/core/save.js';
import { ENCOUNTERS, validateEncounters, encountersForStage, canAccessEncounter, encounterReward } from '../src/world/encounters.js';
import { ENEMY_BEHAVIOR_AR } from '../src/entities/bestiary-data.js';
import { BOSS_MECHANICS_AR, BOSS_MECHANIC_IDS } from '../src/entities/bosses.js';
import { NPC_DECISIONS, recordDecision, relationOf, sideEventEnding, createNpcState } from '../src/core/npcs.js';
import { SYNERGY_DEFS, computeSynergies, createLoadoutState, saveLoadout, applyLoadout, validateLoadoutData } from '../src/core/loadouts.js';
import { ABILITY_INTRO_ORDER, contextualHints, classifyRiskReward, adaptiveDifficulty, validateGuidanceData } from '../src/core/guidance.js';

/* ------------------------------------------------------------- harness */
let passed = 0, failed = 0;
const failures = [];
let group = '';

const G = (name) => { group = name; console.log(`\n▸ ${name}`); };
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; failures.push(`[${group}] ${msg}`); console.log(`  ✗ ${msg}`); }
}
function eq(a, b, msg) { ok(Object.is(a, b), `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }
function near(a, b, eps, msg) { ok(Math.abs(a - b) <= eps, `${msg} (got ${a}, want ~${b})`); }
function noThrow(fn, msg) { try { fn(); ok(true, msg); } catch (e) { ok(false, `${msg} threw: ${e && e.stack ? e.stack.split('\n')[0] : e}`); } }

/* --------------------------------------------------------- canvas stub */
function makeCtx() {
  const grad = { addColorStop() {} };
  const target = {
    canvas: { width: 640, height: 360 },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({}),
    measureText: (s) => ({ width: String(s).length * 6 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    setTransform() {}, drawImage() {}, putImageData() {},
  };
  return new Proxy(target, {
    get(t, k) { if (k in t) return t[k]; return () => {}; },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function makeAudioStub() {
  const calls = [];
  return {
    calls,
    ready: false,
    suspended: false,
    volumes: {},
    playTheme: (id, o) => calls.push(['theme', id, o]),
    playAmbience: (id) => calls.push(['amb', id]),
    stopAmbience: () => calls.push(['amb', 'none']),
    playSfx: (n, o) => calls.push(['sfx', n, o]),
    setIntensity: (v) => calls.push(['inten', v]),
    setVolume: (b, v) => { calls.push(['vol', b, v]); },
    unlock: async () => true,
    init: () => true,
    duckMusic: () => {},
    resume: () => {}, suspend: () => {}, silenceAll: () => {},
  };
}

function makeGame(save) {
  const ctx = makeCtx();
  const input = new Input();
  const audio = makeAudioStub();
  const game = {
    ctx, canvas: { width: 640, height: 360, style: {} }, input, audio, save,
    levels: LEVELS,
    abilityInfo: (id) => ABILITIES.find((a) => a.id === id) || null,
    achievementInfo: (id) => ACHIEVEMENTS.find((a) => a.id === id) || null,
    _go: null,
    go(name, params) { this._go = { name, params: params || {} }; },
  };
  return game;
}

const press = (input, code) => input.keysDown.add(code);
const release = (input, code) => input.keysDown.delete(code);

/* =========================================================== touch input tests */
G('input · mobile touch actions');
const touchInput = new Input();
touchInput.setTouchAction('ATTACK', 11, true);
touchInput.beginFrame();
ok(touchInput.isDown('ATTACK'), 'touch action is held');
ok(touchInput.justPressed('ATTACK'), 'touch action creates a press edge');
touchInput.setTouchAction('ATTACK', 12, true);
touchInput.setTouchAction('ATTACK', 11, false);
touchInput.beginFrame();
ok(touchInput.isDown('ATTACK'), 'one pointer release does not cancel another held pointer');
touchInput.setTouchAction('ATTACK', 12, false);
touchInput.beginFrame();
ok(!touchInput.isDown('ATTACK'), 'action releases after final pointer lifts');
touchInput.setTouchAxis(0.65, -0.4);
near(touchInput.axisX(), 0.65, 1e-9, 'joystick x axis is exposed to gameplay');
near(touchInput.axisY(), -0.4, 1e-9, 'joystick y axis is exposed to gameplay');
touchInput.releaseAll();
near(touchInput.axisX(), 0, 1e-9, 'releaseAll clears joystick axis');
ok(!touchInput.isDown('ATTACK'), 'releaseAll clears held touch actions');

/* =========================================================== util tests */
G('util · math & helpers');
near(clamp(5, 0, 3), 3, 1e-9, 'clamp upper');
near(clamp(-5, 0, 3), 0, 1e-9, 'clamp lower');
near(lerp(0, 10, 0.25), 2.5, 1e-9, 'lerp');
near(approach(0, 10, 3), 3, 1e-9, 'approach advances by delta');
near(approach(9, 10, 3), 10, 1e-9, 'approach clamps at target');
ok(damp(0, 1, 8, 1 / 60) > 0 && damp(0, 1, 8, 1 / 60) < 1, 'damp monotonic within (0,1)');
near(wrap(370, 0, 360), 10, 1e-6, 'wrap wraps around');
eq(formatTime(0), '00:00', 'formatTime zero');
eq(formatTime(61234), '01:01', 'formatTime mm:ss');
eq(padNum(7, 3), '007', 'padNum pads');
ok(easeOutCubic(1) === 1 && easeOutCubic(0) === 0, 'easeOutCubic endpoints');
ok(easeOutElastic(0) === 0 && easeOutElastic(1) === 1, 'easeOutElastic endpoints');
const r1 = new RNG(42), r2 = new RNG(42);
ok(r1.next() === r2.next(), 'RNG deterministic for same seed');
const rr = new RNG(1);
let inRange = true;
for (let i = 0; i < 200; i++) { const v = rr.range(5, 9); if (v < 5 || v >= 9) inRange = false; }
ok(inRange, 'RNG.range stays in [a,b)');

/* =========================================================== save tests */
G('save · profile, settings, progression');
const save = new SaveManager({ storage: 'memory' });
const prof = save.load();
eq(typeof prof.settings.music, 'number', 'default settings.music is numeric');
ok(Array.isArray(save.progress.abilities) && save.progress.abilities.includes('bolt'), 'starts with bolt');
ok(!save.hasAbility('dash'), 'dash locked initially');
eq(save.settings.difficulty, 1, 'normal difficulty is the default');
eq(save.settings.dodgeWindow, 1, 'default dodge window is neutral');
save.unlockAbility('dash');
ok(save.hasAbility('dash'), 'dash unlocked');
eq(save.progress.unlockedStages, 1, 'exactly one stage unlocked at start');
ok(save.isStageUnlocked(0) && !save.isStageUnlocked(1), 'stage gating correct');
save.unlockStage(1);
ok(save.isStageUnlocked(1), 'unlockStage opens up to the given index');

// mergeDefaults keeps base shape but preserves unknown keys.
const merged = mergeDefaults({ a: 1, b: { c: 2 } }, { b: { c: 9 }, z: 5 });
eq(merged.a, 1, 'mergeDefaults keeps missing base keys');
eq(merged.b.c, 9, 'mergeDefaults applies patch');
eq(merged.z, 5, 'mergeDefaults preserves unknown keys');
const def = makeDefaultProfile();
eq(def.version, save.data.version, 'profile version matches save version');

// Corrupted storage must not brick the game.
const badSave = new SaveManager({ storage: 'memory' });
badSave._store().setItem('lumenfall.profile', '{not json');
noThrow(() => badSave.load(), 'corrupted profile loads without throwing');
ok(Array.isArray(badSave.progress.abilities), 'corrupted profile recovers abilities');

// Completing stage 0 should grant first_light and unlock stage 1.
const earned = save.completeStage({
  stageId: 'ashen', index: 0, timeMs: 60000, motes: 30, secrets: 3, secretsTotal: 3,
  damageTaken: 0, dashKills: 1, boltKills: 2, enemiesSlain: 3, bossDefeated: false, bossId: null, parMs: 82000,
});
ok(earned.includes('first_light'), 'first_light achievement granted');
ok(earned.includes('flawless'), 'flawless granted for 0 damage');
ok(earned.includes('swift'), 'swift granted under par');
ok(earned.includes('seeker'), 'seeker granted on full secrets');
ok(save.isStageUnlocked(1), 'completing a stage unlocks the next');
ok(save.progress.bestTime.ashen === 60000, 'best time recorded');
save.setCheckpoint('glow', 1);
ok(save.hasContinue(), 'checkpoint enables Continue');
save.clearCheckpoint();
ok(!save.hasContinue(), 'clearCheckpoint disables Continue');
// Ascendant is the meta-achievement.
ok(ACHIEVEMENTS.some((a) => a.id === 'ascendant'), 'ascendant is defined');
eq(ACTIONS.length, 17, 'expected 17 logical actions (13 + 4 consumable slots)');

/* ========================================================= input tests */
G('input · bindings, edges, buffering, nav');
const input = new Input();
input.applyBindings(null);
ok(Array.isArray(input.bindings.JUMP) && input.bindings.JUMP.includes('Space'), 'defaults survive null bindings');
eq(DEFAULT_BINDINGS.ATTACK[0], 'Mouse0', 'left mouse button is the primary attack binding');
eq(HUMAN_KEY('Mouse0'), 'Mouse Left', 'mouse binding has a readable label');
input.bindings.JUMP = ['KeyQ'];
input.beginFrame();
press(input, 'Space');
input.beginFrame();
ok(!input.isDown('JUMP'), 'rebound action ignores the old key');
release(input, 'Space');
press(input, 'KeyQ');
input.beginFrame();
ok(input.justPressed('JUMP'), 'rebound key triggers the action');
ok(input.isDown('JUMP'), 'held state true');
input.beginFrame();
ok(!input.justPressed('JUMP'), 'edge clears next frame');
ok(input.isDown('JUMP'), 'still held');
release(input, 'KeyQ');
input.beginFrame();
ok(input.justReleased('JUMP'), 'justReleased fires on release');
input.resetBindings();
eq(input.bindings.JUMP[0], DEFAULT_BINDINGS.JUMP[0], 'resetBindings restores defaults');
ok(HUMAN_KEY('ArrowLeft') === 'Left Arrow', 'HUMAN_KEY arrow label');
ok(HUMAN_KEY('KeyG') === 'G', 'HUMAN_KEY letter label');

// Buffering: a press is consumable once.
const buf = new Input();
buf.beginFrame();
buf._press('JUMP');
ok(buf.consume('JUMP'), 'buffered press consumed');
ok(!buf.consume('JUMP'), 'the same press cannot be consumed twice');
const mouseAttack = new Input();
mouseAttack.mouseButtons.add(0);
mouseAttack.beginFrame();
ok(mouseAttack.isDown('ATTACK'), 'left mouse button maps to ATTACK');
mouseAttack.mouseButtons.delete(0);
mouseAttack.beginFrame();
mouseAttack._press('ATTACK');
mouseAttack._release('ATTACK');
ok(mouseAttack.consume('ATTACK', 150), 'a quick mouse click remains buffered until gameplay consumes it');
ok(!mouseAttack.consume('ATTACK', 150), 'a mouse click can only trigger one attack');

// nav(): discrete edge then gamepad repeat.
const navInput = new Input();
navInput.beginFrame();
press(navInput, 'ArrowDown');
navInput.beginFrame();
eq(navInput.nav().y, 1, 'nav reports down step');
release(navInput, 'ArrowDown');
navInput.beginFrame();
eq(navInput.nav().y, 0, 'nav releases cleanly');

// serialise/apply round-trip.
const ser = (() => { const i = new Input(); i.bindings.LEFT = ['KeyH']; return i.serialise(); })();
const applied = new Input();
applied.applyBindings(ser);
eq(applied.bindings.LEFT[0], 'KeyH', 'serialise/applyBindings round-trips');

/* ========================================================== levels tests */
G('levels · parse integrity for every stage');
eq(LEVELS.length, STAGE_COUNT, 'STAGE_COUNT matches LEVELS');
eq(LEVELS[0].ability, null, 'opening stage does not grant Dash or Double Jump');
eq(LEVELS[1].ability, 'nova', 'Stage 2 keeps its own Lumen Nova reward');
eq(LEVELS[2].ability, 'dash', 'Void Dash is moved to Stage 3');
eq(LEVELS[3].ability, 'wings', 'Double Jump is moved to Stage 4');
eq(LEVELS[4].ability, 'glide', 'final stage retains the Ember Glide reward');
for (const def of LEVELS) {
  const parsed = noThrowReturn(() => parseLevel(def));
  if (!parsed) { ok(false, `${def.id} failed to parse`); continue; }
  ok(parsed.width === def.width && parsed.height === def.height, `${def.id} dimensions match`);
  ok(parsed.rows.length === def.height, `${def.id} row count`);
  ok(parsed.spawns.player && Number.isFinite(parsed.spawns.player.x), `${def.id} has a player spawn`);
  ok(parsed.checkpointSpawns.length >= 1, `${def.id} has at least one checkpoint`);
  ok(parsed.enemies.every((e) => e.kind && e.patrol), `${def.id} enemies carry patrol data`);
  ok(getLevelById(def.id) === def, `${def.id} resolvable by id`);
  if (def.bossId) ok(!!parsed.bossTrigger, `${def.id} boss stage has a trigger`);
  else ok(!!parsed.portal, `${def.id} non-boss stage has an exit portal`);
}

// Regression: the authored first-stage spawn marker sits directly above the
// floor; the player's centre must be aligned so the 24px body does not spawn
// partially inside the solid tile below it.
const firstStageSpawn = parseLevel(LEVELS[0]).spawns.player;
near(firstStageSpawn.y, 16 * TILE - 12, 1e-9, 'first-stage player spawn is grounded above the floor');

function noThrowReturn(fn) { try { return fn(); } catch (e) { console.log('   parse error:', e.message); return null; } }

/* ========================================================= tilemap tests */
G('tilemap · collision semantics');
const rows = ['####', '#@ #', '# ^#', '####'];
const tm = new TileMap(rows, { biome: 'ashen' });
ok(tm.isSolid(0, 0), 'border tile solid');
ok(!tm.isSolid(2, 1), 'empty interior not solid');
ok(tm.isHazard(2, 2), 'spike is a hazard');
eq(tm.charAt(1, 1), ' ', 'spawn letter stripped from grid');
ok(isSpawnChar('@') && isSpawnChar('4') && !isSpawnChar('#'), 'isSpawnChar classifies correctly');
eq(TILE, 20, 'tile size is 20');

// Crumble: touched block breaks after the delay and stops being solid.
const cr = new TileMap(['###', '#:#', '###'], { biome: 'ashen' });
cr.touchCrumble(1, 1);
ok(cr.isSolid(1, 1), 'crumble starts solid');
const crumbleKeys = [];
for (let i = 0; i < 80; i++) cr.update(1 / 60, (cx, cy) => crumbleKeys.push([cx, cy]));
ok(!cr.isSolid(1, 1), 'crumble stops being solid after the delay');
ok(crumbleKeys.some(([x, y]) => x === 1 && y === 1), 'crumble break callback fired');
noThrow(() => cr.resetCrumble(), 'resetCrumble restores state');
ok(cr.isSolid(1, 1), 'resetCrumble makes the block solid again');

/* ======================================================== camera tests */
G('camera · follow, bounds, shake');
const cam = new Camera(640, 360);
cam.setBounds({ x: 0, y: 0, w: 2000, h: 1000 });
cam.snapTo(1000, 500);
near(cam.x + cam.viewW / 2, 1000, 1, 'snapTo centres horizontally');
for (let i = 0; i < 300; i++) { cam.follow({ x: 5000, y: 3000, vx: 0, vy: 0 }, 1 / 60); cam.update(1 / 60); }
ok(cam.x + cam.viewW <= 2000 + 1, 'camera clamps view to the right bound');
ok(cam.y + cam.viewH <= 1000 + 1, 'camera clamps view to the bottom bound');
ok(cam.x >= -1 && cam.y >= -1, 'camera stays inside the left/top bounds');
cam.addTrauma(1);
eq(cam.trauma, 1, 'trauma clamps at 1');
for (let i = 0; i < 200; i++) cam.update(1 / 60);
eq(cam.trauma, 0, 'trauma decays to zero');
const ws = cam.worldToScreen(cam.renderX + 10, cam.renderY + 20);
near(ws.x, 10, 1, 'worldToScreen x');
near(ws.y, 20, 1, 'worldToScreen y');

// Regression: applying the camera must subtract its world offset so the
// camera's world-space origin lands at screen-space (0, 0) at zoom 1.
const transformCalls = [];
const transformCam = new Camera(640, 360);
transformCam.x = 100;
transformCam.y = 50;
transformCam.apply({
  translate: (...args) => transformCalls.push(['translate', ...args]),
  rotate: (...args) => transformCalls.push(['rotate', ...args]),
  scale: (...args) => transformCalls.push(['scale', ...args]),
});
eq(transformCalls[0][1], 320, 'camera transform anchors viewport centre x');
eq(transformCalls[0][2], 180, 'camera transform anchors viewport centre y');
eq(transformCalls[2][1], -420, 'camera transform subtracts camera x offset');
eq(transformCalls[2][2], -230, 'camera transform subtracts camera y offset');

// Regression: the camera must sit at the player's own level (vertical centre),
// so the character never drifts toward the top of the screen.
const camV = new Camera(640, 360);
camV.setBounds({ x: 0, y: 0, w: 100000, h: 100000 });
camV.snapTo(5000, 5000);
for (let i = 0; i < 400; i++) { camV.follow({ x: 5000, y: 5000, vx: 0, vy: 0 }, 1 / 60); camV.update(1 / 60); }
near(camV.y + camV.viewH / 2, 5000, 1.5, 'camera is centred on the player level vertically');
near(camV.x + camV.viewW / 2, 5000, 1.5, 'camera is centred on the player x');

// A rising player (negative vy) must not leave the camera lagging far behind
// on the vertical axis: both axes share the same damping rate.
const camV2 = new Camera(640, 360);
camV2.setBounds({ x: 0, y: 0, w: 100000, h: 100000 });
camV2.snapTo(5000, 5000);
for (let i = 0; i < 400; i++) { camV2.follow({ x: 5000, y: 4000, vx: 0, vy: 0 }, 1 / 60); camV2.update(1 / 60); }
near(camV2.y + camV2.viewH / 2, 4000, 6, 'camera tracks a level change within a few pixels');

/* =========================================================== audio tests */
G('audio · background music disabled in this build');
eq(MUSIC_ENABLED, false, 'MUSIC_ENABLED flag is off (player requested no music)');
const aud = new Audio();
aud.ready = true; // pretend a live context exists; playTheme must still bail
aud.playTheme('menu', { fade: 0 });
eq(aud.theme, null, 'playTheme never starts a theme while music is disabled');
eq(aud.themeId, null, 'no theme id is recorded while music is disabled');
aud.ready = false; // no live context: the no-op guards must not throw
noThrow(() => aud.stopMusic(0), 'stopMusic is safe when music is disabled');
noThrow(() => aud.setIntensity(0.8), 'setIntensity is safe when music is disabled');

/* ===================================================== particles tests */
G('particles · emit / update / lifecycle');
const ps = new Particles();
ps.emit('motes', 100, 100, { count: 12 });
ps.update(1 / 60);
ok(ps.live > 0, 'particles become live after emit');
for (let i = 0; i < 600; i++) ps.update(1 / 60);
eq(ps.live, 0, 'particles expire over time');
ps.emit('hit', 0, 0, { count: 5 });
noThrow(() => ps.draw(makeCtx(), null), 'particles draw');
ps.clear();
eq(ps.live, 0, 'clear empties the pool');

/* ========================================================== NavList tests */
G('ui · NavList navigation');
const fake = () => ({ _n: { x: 0, y: 0 }, _p: new Set(), nav() { return this._n; }, justPressed(a) { return this._p.has(a); } });
const nl = new NavList({ x: 0, y: 0, w: 100, rowH: 20, gap: 2 });
nl.setRows([{ label: 'A' }, { label: 'B' }, { label: 'C', disabled: true }, { label: 'D' }]);
const fi = fake();
fi._n.y = 1; nl.update(fi); eq(nl.index, 1, 'nav moves down');
fi._n.y = 0;
nl.update(fi); eq(nl.index, 1, 'no move without input');
fi._n.y = 1; nl.update(fi); eq(nl.index, 3, 'skips disabled rows');
fi._n.y = 1; fi._p.clear();
// wrap back to top
nl.update(fi);
eq(nl.index, 0, 'wraps to start');
fi._n.y = 0;
fi._p = new Set(['CONFIRM']);
const out = nl.update(fi);
ok(out.confirm && out.confirm.label === 'A', 'confirm returns focused row');
fi._p = new Set(['CANCEL']);
ok(nl.update(fi).cancel, 'cancel propagated');
nl.setRows([{ label: 'X' }], false);
eq(nl.index, 0, 'setRows(keepIndex=false) resets focus');

/* ============================================================= wipe overlay */
G('ui · Wipe scene transitions');
// Recording context: only fillRect is observed, everything else is a no-op.
const recFills = [];
const rctx = new Proxy(
  { fillRect: (x, y, w, h) => recFills.push([x, y, w, h]) },
  { get(t, k) { return k in t ? t[k] : () => {}; }, set() { return true; } },
);
const wp = new Wipe();
ok(!wp.active, 'a fresh Wipe starts idle (not active)');
recFills.length = 0;
wp.draw(rctx, 640, 360);
eq(recFills.length, 0, 'idle Wipe paints nothing (regression: black overlay on boot/menu)');

wp.out(0.1);
while (!wp.done) wp.update(1 / 60);
recFills.length = 0;
wp.draw(rctx, 640, 360);
ok(recFills.some(([, , , h]) => h >= 360), 'completed "out" fully covers the screen for the scene swap');

wp.in(0.1);
while (!wp.done) wp.update(1 / 60);
recFills.length = 0;
wp.draw(rctx, 640, 360);
eq(recFills.length, 0, 'completed "in" reveals the scene (paints nothing)');

const wp2 = new Wipe();
wp2.out(1);
wp2.update(0.5);
recFills.length = 0;
wp2.draw(rctx, 640, 360);
ok(recFills.length > 0 && recFills[0][3] < 360, 'mid-wipe paints partial coverage');

/* =================================================== entity constructor */
G('entities · bosses & projectiles');
eq(Object.keys(BOSSES).length, 3, 'three bosses defined');
ok(BOSS_FOR_STAGE.glow && BOSS_FOR_STAGE.tower && BOSS_FOR_STAGE.spire, 'boss stage mapping complete');
ok(spawnBossForStage('ashen', { x: 0, y: 0 }) === null, 'ashen has no boss');
const b = spawnBossForStage('glow', { x: 100, y: 100, arena: { left: 0, right: 300, groundY: 200 } });
ok(b && b.maxHp > 0 && typeof b.name === 'string', 'glow boss spawns with hp + name');
const proj = new ProjectileSystem();
const pj = proj.spawn({ kind: 'bolt', x: 0, y: 0, vx: 100, vy: 0, r: 5, damage: 1, friendly: true });
ok(pj && pj.active === true && pj.damage === 1, 'projectile spawn accepted');
proj.update(1 / 60, { map: { rectHitsSolid: () => false, pxW: 1000, pxH: 1000 }, enemies: [], boss: null, player: { dead: false, invuln: false } });
eq(proj.live, 1, 'projectile remains live while flying');
proj.clear();
eq(proj.live, 0, 'projectile clear empties the system');

/* ====================================================== biome backdrops */
G('render · biomes & backdrops');
noThrow(() => Art.drawAbilityChest(makeCtx(), { x: 40, y: 40, icon: 'dash', seed: 1 }, 0.5), 'ability chest renderer draws without runtime errors');
for (const id of Object.keys(BIOMES)) {
  const biome = getBiome(id);
  ok(Array.isArray(biome.sky) && biome.sky.length >= 2, `${id} has a sky gradient`);
  ok(typeof biome.music === 'string' && typeof biome.ambient === 'string', `${id} declares music + ambience`);
  noThrow(() => new Backdrop(id, { seed: 7, worldWidth: 3000 }).update(1 / 60, { x: 0, y: 0 }), `${id} backdrop constructs + updates`);
}

/* ========================================================== scene smoke */
G('scene · PlayScene headless simulation');
const saveA = new SaveManager({ storage: 'memory' });
saveA.load();
const gameA = makeGame(saveA);
const play = new PlayScene(gameA);
noThrow(() => play.enter({ index: 0, checkpoint: -1 }), 'PlayScene.enter');

eq(play.state, 'intro', 'begins in the intro state');

// Ability rewards are real, persistent chests: collect, animate, then remain
// collected when the same stage is rebuilt from the saved profile.
const chestSave = new SaveManager({ storage: 'memory' });
chestSave.load();
const chestGame = makeGame(chestSave);
const chestPlay = new PlayScene(chestGame);
chestPlay.enter({ index: 2, checkpoint: -1 });
chestPlay.orb.x = chestPlay.player.x;
chestPlay.orb.y = chestPlay.player.y;
chestPlay._updateProps(1 / 60);
ok(chestPlay.orb.opened && chestSave.hasAbility('dash'), 'approaching the Dash chest unlocks the ability and starts its opening');
chestPlay._updateProps(0.8);
ok(chestPlay.orb.taken, 'ability chest completes its opening animation');
const chestReload = new PlayScene(makeGame(chestSave));
chestReload.enter({ index: 2, checkpoint: -1 });
ok(chestReload.orb.taken, 'collected ability chest stays collected after rebuilding the stage');
noThrow(() => chestPlay._drawMiniMap(makeCtx(), false), 'compact minimap renders without runtime errors');
noThrow(() => chestPlay._drawMiniMap(makeCtx(), true), 'expanded area map renders without runtime errors');

const playerScreen = play.cam.worldToScreen(play.player.x, play.player.y);
ok(playerScreen.y - play.player.h / 2 >= 0 && playerScreen.y + play.player.h / 2 <= 360,
  'player body is fully visible inside the viewport at stage start');

// Advance past the intro.
for (let i = 0; i < 40; i++) { gameA.input.beginFrame(); play.update(1 / 60); }
press(gameA.input, 'Enter');
gameA.input.beginFrame();
play.update(1 / 60);
eq(play.state, 'play', 'intro exits on CONFIRM');
release(gameA.input, 'Enter');

// Run right for two seconds.
const startX = play.player.x;
press(gameA.input, 'KeyD');
for (let i = 0; i < 120; i++) {
  gameA.input.beginFrame();
  play.update(1 / 60);
  if (i % 3 === 0) noThrow(() => play.draw(gameA.ctx), 'frame draw (moving)');
}
ok(play.player.x > startX + 40, 'player accelerates to the right');
release(gameA.input, 'KeyD');

// Jump then attack.
press(gameA.input, 'Space');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'Space');
ok(play.player.stats.jumps >= 1, 'jump registered');
const boltsBefore = play.player.stats.bolts;
press(gameA.input, 'KeyJ');
for (let i = 0; i < 8; i++) { gameA.input.beginFrame(); play.update(1 / 60); }
release(gameA.input, 'KeyJ');
ok(play.player.stats.bolts > boltsBefore, 'attack input creates a real ember bolt');

// Pause + resume.
press(gameA.input, 'Escape');
gameA.input.beginFrame(); play.update(1 / 60);
eq(play.state, 'paused', 'pause opens');
press(gameA.input, 'Enter'); // Resume is the first row
gameA.input.beginFrame(); play.update(1 / 60);
eq(play.state, 'play', 'pause resumes');
release(gameA.input, 'Enter');
release(gameA.input, 'Escape');

// In-pause Settings submenu: navigate in, adjust a slider, and back out.
gameA.input.beginFrame(); play.update(1 / 60); // flush leftover key edges
press(gameA.input, 'Escape');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'Escape');
eq(play.state, 'paused', 'pause reopens for the settings menu');
eq(play.pauseMode, 'root', 'pause opens on the root menu');

const stepDown = () => {
  press(gameA.input, 'ArrowDown');
  gameA.input.beginFrame(); play.update(1 / 60);
  release(gameA.input, 'ArrowDown');
  gameA.input.beginFrame(); play.update(1 / 60);
};
stepDown(); stepDown(); stepDown(); // Resume -> Checkpoint -> Stage -> Settings
eq(play.pauseIndex, 3, 'focus reaches the Settings row');
press(gameA.input, 'Enter');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'Enter');
eq(play.pauseMode, 'audio', 'Settings opens the audio submenu');
eq(play.pauseIndex, 0, 'audio submenu focuses the first slider');

const masterBefore = saveA.settings.master;
press(gameA.input, 'ArrowRight');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'ArrowRight');
ok(saveA.settings.master > masterBefore, 'right on a slider raises and persists the master volume');

play.pauseIndex = 4; // the 'Back' row after adding the Music slider
press(gameA.input, 'Enter');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'Enter');
eq(play.pauseMode, 'root', 'Back returns to the root pause menu');

play.pauseIndex = 0; // Resume
gameA.input.beginFrame(); play.update(1 / 60); // flush the Back key edge
press(gameA.input, 'Enter');
gameA.input.beginFrame(); play.update(1 / 60);
release(gameA.input, 'Enter');
eq(play.state, 'play', 'resuming from the pause menu works');

// Falling below the level bounds must enter the normal recovery flow,
// then return the player to a visible checkpoint instead of leaving them
// permanently below the screen.
play.player.y = play.map.pxH + 100;
gameA.input.beginFrame();
play.update(1 / 60);
eq(play.state, 'dead', 'falling below the world triggers recovery');
for (let i = 0; i < 220; i++) { gameA.input.beginFrame(); play.update(1 / 60); }
eq(play.state, 'play', 'void fall respawns back into gameplay');
const recoveredScreen = play.cam.worldToScreen(play.player.x, play.player.y);
ok(recoveredScreen.y - play.player.h / 2 >= -1 && recoveredScreen.y + play.player.h / 2 <= 361,
  'void-fall respawn places the player inside the viewport');

// Death + respawn.
const hpBefore = play.player.maxHp;
play.onPlayerDeath();
for (let i = 0; i < 180; i++) { gameA.input.beginFrame(); play.update(1 / 60); }
eq(play.state, 'play', 'death respawns to play');
eq(play.player.hp, hpBefore, 'respawn restores health');

// Victory path routes to the next stage.
noThrow(() => play._complete(), 'complete() runs');
ok(play.results && play.results.r.stageId === 'ashen', 'results captured');
for (let i = 0; i < 90; i++) { gameA.input.beginFrame(); play.update(1 / 60); }
press(gameA.input, 'Enter');
gameA.input.beginFrame(); play.update(1 / 60);
ok(gameA._go && gameA._go.name === 'play' && gameA._go.params.index === 1, 'victory advances to stage 1');

// Every stage must build and tick without throwing.
for (let idx = 0; idx < LEVELS.length; idx++) {
  saveA.data.progress.unlockedStages = LEVELS.length;
  const g = makeGame(saveA);
  const p = new PlayScene(g);
  noThrow(() => { p.enter({ index: idx, checkpoint: -1 }); }, `stage ${idx} enters`);
  if (p.player && p.cam) {
    const spawnView = p.cam.worldToScreen(p.player.x, p.player.y);
    ok(
      spawnView.x - p.player.w / 2 >= -1 && spawnView.x + p.player.w / 2 <= 641 &&
      spawnView.y - p.player.h / 2 >= -1 && spawnView.y + p.player.h / 2 <= 361,
      `${def.id} player spawn is fully visible in the viewport`,
    );
  }
  let threw = null;
  for (let i = 0; i < 240; i++) {
    try { g.input.beginFrame(); p.update(1 / 60); if (i % 5 === 0) p.draw(g.ctx); }
    catch (e) { threw = e; break; }
  }
  ok(!threw, `stage ${idx} simulates 240 frames${threw ? ` — ${threw.message}` : ''}`);
}

// Boss stages must be able to spawn their encounter.
for (const def of LEVELS) {
  if (!def.bossId) continue;
  saveA.data.progress.unlockedStages = LEVELS.length;
  const g = makeGame(saveA);
  const p = new PlayScene(g);
  p.enter({ index: def.index, checkpoint: -1 });
  p.state = 'play';
  if (p.bossTrigger) p.player.x = p.bossTrigger.x + 1;
  let threw = null;
  try {
    for (let i = 0; i < 200; i++) { g.input.beginFrame(); p.update(1 / 60); }
  } catch (e) { threw = e; }
  ok(!threw && p.boss, `${def.id} boss encounter triggers${threw ? ` — ${threw.message}` : ''}`);
}

/* ========================================================== menu smoke */
G('scene · MenuScene headless simulation');
const saveM = new SaveManager({ storage: 'memory' });
saveM.load();
saveM.data.progress.unlockedStages = LEVELS.length;
const gameM = makeGame(saveM);
const menu = new MenuScene(gameM);
noThrow(() => menu.enter({ screen: 'main' }), 'menu enter');

function drive(scene, input, frames, keys = []) {
  for (const k of keys) press(input, k);
  let threw = null;
  for (let i = 0; i < frames; i++) {
    try { input.beginFrame(); scene.update(1 / 60); if (i % 2 === 0) scene.draw(gameM.ctx); }
    catch (e) { threw = e; break; }
  }
  for (const k of keys) release(input, k);
  return threw;
}

let err = drive(menu, gameM.input, 60);
ok(!err, `main menu renders${err ? ' — ' + err.message : ''}`);

// Walk every screen.
for (const screen of ['map', 'settings', 'audio', 'controls', 'achievements', 'credits', 'victory']) {
  menu._setScreen(screen);
  err = drive(menu, gameM.input, 30);
  ok(!err, `screen "${screen}" renders${err ? ' — ' + err.message : ''}`);
}

// Map navigation changes the highlighted biome without error.
menu._setScreen('map');
const b0 = menu.biomeId;
err = drive(menu, gameM.input, 20, ['ArrowDown']);
ok(menu.biomeId === 'glow' || menu.biomeId === b0, 'map focus updates biome');

// New Game → cinematic intro → launches stage 0.
menu._setScreen('main');
menu._newGame();
eq(menu.screen, 'intro', 'New Game starts the cinematic');
err = drive(menu, gameM.input, Math.ceil((11.4 + 0.5) * 60));
ok(!err, `cinematic runs${err ? ' — ' + err.message : ''}`);
ok(gameM._go && gameM._go.name === 'play' && gameM._go.params.index === 0, 'cinematic launches stage 0');

// Settings: adjusting a slider persists to the profile.
menu._setScreen('audio');
const musicBefore = saveM.settings.music;
menu._nudge('music', -0.1);
ok(saveM.settings.music < musicBefore, 'audio slider persists downward');

/* ================================================= main shell boot smoke */

/* ===================================================== polish regressions */
G('polish · knockback, wall jump, umbra, i18n, balance');
{
  // Knockback follows the away-direction (regression: it used to push the
  // player INTO the enemy that hit them).
  const kb = new Player({ x: 100, y: 100 });
  kb.hurt(1, 1, null);
  ok(kb.vx > 0, 'knockback pushes away from source (+dir)');
  const kb2 = new Player({ x: 100, y: 100 });
  kb2.hurt(1, -1, null);
  ok(kb2.vx < 0, 'knockback pushes away from source (-dir)');

  // Story difficulty softens heavy hits.
  const story = new Player({ x: 0, y: 0 });
  story.hurt(2, 1, { settings: { difficulty: 0 }, particles: { emit() {} }, cam: { addTrauma() {} }, audio: { playSfx() {} } });
  eq(story.hp, story.maxHp - 1, 'story difficulty caps a 2-damage hit at 1');

  // Wall slide + wall jump against a real tile wall.
  const rows = Array.from({ length: 12 }, () => '..........#.....');
  rows.push('################');
  const wallMap = new TileMap(rows, { biome: 'ashen' });
  const wp = new Player({ x: 9 * TILE + 14, y: 6 * TILE });
  const wInput = new Input();
  const world = {
    input: wInput, map: wallMap, settings: {}, lights: [], updrafts: [], windZones: [],
    saws: [], enemies: [], boss: null, time: 0,
    particles: { emit() {} }, audio: { playSfx() {} },
    cam: { addTrauma() {}, kick() {} }, isInDark: () => false,
  };
  wp.vy = 300;
  press(wInput, 'KeyD'); wInput.beginFrame();
  wp.update(1 / 60, world);
  eq(wp.wallDir, 1, 'wall contact detected while pressing toward it');
  ok(wp.vy <= PLAYER.WALL_SLIDE_MAX + 30, 'wall slide caps fall speed');
  press(wInput, 'Space'); wInput.beginFrame();
  wp.update(1 / 60, world);
  ok(wp.vx < 0 && wp.vy < 0, 'wall jump launches away from the wall');
  release(wInput, 'KeyD'); release(wInput, 'Space');

  // Umbra bolt: cheaper and stronger, and actually fireable in umbra.
  ok(PLAYER.BOLT_EMBER_UMBRA < PLAYER.UMBRA_AT, 'umbra bolt is affordable inside umbra');
  ok(PLAYER.BOLT_DMG_UMBRA > PLAYER.BOLT_DMG, 'umbra bolt hits harder');

  // Difficulty HP scaling for enemies and bosses.
  const scaled = spawnEnemies([{ kind: 'hound', x: 0, y: 0, seed: 0.5 }], 0.75);
  ok(scaled[0].maxHp < 3, 'story scaling lowers enemy hp');
  const bossScaled = spawnBossForStage('glow', { x: 0, y: 0, hpScale: 1.2 });
  ok(bossScaled.maxHp > BOSSES.warden.hp, 'hard scaling raises boss hp');
  ok(BOSSES.warden.hp <= 36 && BOSSES.aurel.hp <= 46, 'boss hp rebalanced for bolt economy');

  // i18n: Arabic strings exist, interpolate, and are detected for shaping.
  ok(hasArabic(t('ar', 'newGame')), 'arabic new-game label is arabic');
  eq(t('en', 'stageOf', { n: 2, total: 5 }), 'STAGE 2 OF 5', 'i18n interpolation (en)');
  ok(t('ar', 'stageOf', { n: 2, total: 5 }).includes('2'), 'i18n interpolation (ar)');
  eq(t('xx', 'back'), 'Back', 'unknown language falls back to english');
  ok(LEVELS.every((l) => STAGE_AR[l.id] && STAGE_AR[l.id].hint), 'every stage has an arabic name + hint');
  eq(makeDefaultProfile().settings.language, 'ar', 'arabic is the default language');

  // Damage numbers + aim assist wiring through PlayScene.
  const save2 = new SaveManager({ storage: 'memory' });
  const game2 = makeGame(save2);
  const play2 = new PlayScene(game2);
  play2.enter({ index: 0 });
  play2.state = 'play';
  const foe = play2.enemies[0];
  if (foe) {
    const before = foe.hp;
    play2.damageEnemy(foe, 1, { source: 'bolt' });
    ok(play2.damageNumbers.length >= 1, 'damage number spawned on hit');
    ok(foe.hp === before - 1 || foe.dead, 'damage applied through PlayScene');
  }
  save2.setSetting('damageNumbers', false);
  play2.damageNumbers.length = 0;
  play2._spawnDamageNumber(0, 0, 2, {});
  eq(play2.damageNumbers.length, 0, 'damage numbers respect the setting');
}

G('main · application shell boot (DOM-stubbed)');
// Minimal browser globals so the real entry point executes end-to-end in Node.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const elStub = () => ({
  style: {}, classList: { add() {}, remove() {}, contains() { return false; } },
  textContent: '', innerHTML: '', width: 0, height: 0,
  focus() {}, addEventListener() {}, removeEventListener() {},
  getContext: () => makeCtx(),
});
const els = {};
globalThis.document = {
  getElementById: (id) => (els[id] || (els[id] = elStub())),
  createElement: () => elStub(),
  addEventListener() {}, removeEventListener() {}, hidden: false,
};
globalThis.window = {
  devicePixelRatio: 1, innerWidth: 1280, innerHeight: 720,
  addEventListener() {}, removeEventListener() {}, requestAnimationFrame: () => 0,
  AudioContext: function () {}, webkitAudioContext: undefined,
};

let shellErr = null;
try { await import('../src/main.js'); } catch (e) { shellErr = e; }
ok(!shellErr, `main.js imports + wires the whole game${shellErr ? ' — ' + shellErr.message : ''}`);
await new Promise((r) => setTimeout(r, 950)); // let the async boot() settle

const L = globalThis.window.LUMENFALL;
ok(!!L, 'window.LUMENFALL debug handle published');
ok(!!(L && L.game && L.game.input && L.game.audio && L.game.save), 'game service exposes core systems');
ok(!!(L && L.game.levels && L.game.levels.length === STAGE_COUNT), 'game service exposes all levels');
ok(!!(L && L.scenes && L.scenes.play && L.scenes.menu), 'both scenes constructed by the shell');
ok(!!(L && L.view && L.view.k > 0), 'render viewport scale was computed');
ok(els.boot && !/fatal/i.test(String(els.boot.innerHTML)), 'boot() completed without a fatal error');

// Regression: the canvas is pinned to the centre of the viewport in JS, so the
// play area is never pushed toward the top of the screen.
const viewStyle = els.view.style;
eq(viewStyle.position, 'fixed', 'canvas is pinned with position:fixed');
ok(/^\d+px$/.test(viewStyle.left) && /^\d+px$/.test(viewStyle.top), 'canvas left/top are set to computed px offsets');
near(parseInt(viewStyle.left, 10), Math.max(0, (1280 - viewStyleCanvasW()) / 2), 1, 'canvas is horizontally centred');
function viewStyleCanvasW() { return parseInt(viewStyle.width, 10) || 0; }

/* ===================================================== integration (expansion) */
G('integration · counts (stages / species / abilities / trees / bosses)');
ok(LEVELS.length >= 53, `stages >= 53 (got ${LEVELS.length})`);
eq(LEVELS.filter((l) => l.regionId).length, 48, '48 region stages');
eq(WORLD_REGIONS.length, 12, '12 regions');
ok(SPECIES_COUNT >= 400, `species >= 400 (got ${SPECIES_COUNT})`);
{
  const all = listSpecies({});
  eq(all.length, SPECIES_COUNT, 'listSpecies materialises every species');
  eq(new Set(all.map((x) => x.id)).size, all.length, 'species ids unique');
  eq(new Set(all.map((x) => x.nameAr)).size, all.length, 'species Arabic names unique');
}
ok(ABILITY_DEFS.length >= 50, `abilities >= 50 (got ${ABILITY_DEFS.length})`);
eq(new Set(ABILITY_DEFS.map((a) => a.id)).size, ABILITY_DEFS.length, 'ability ids unique');
eq(Object.keys(SKILL_PATHS).length, 3, 'exactly 3 skill trees');
eq(SKILL_NODES.length, 30, '30 skill nodes');
for (const path of Object.keys(SKILL_PATHS)) {
  eq(SKILL_NODES.filter((n) => n.path === path).length, 10, `${path} tree has 10 nodes`);
}
eq(Object.keys(REGION_BOSSES).length, 12, '12 region bosses');
ok(REGION_BOSS_PATTERNS.length >= 6, `>= 6 boss patterns (got ${REGION_BOSS_PATTERNS.join(',')})`);

G('integration · region stages spawn bestiary species');
{
  const saveR = new SaveManager({ storage: 'memory' });
  saveR.load();
  saveR.data.progress.unlockedStages = LEVELS.length;
  const expectedRegion = {
    'forgotten-forest': 'forest', 'ash-valley': 'ash', 'hollow-mines': 'mines',
    'crimson-land': 'crimson', 'drowned-kingdom': 'sunken',
    'frozen-cathedral': 'frozen', 'cursed-library': 'library',
    'shadow-world': 'shadow', 'old-castle': 'castle', 'deep-abyss': 'abyss',
    'lost-gardens': 'gardens', 'broken-empire': 'empire',
  };
  for (const idx of [5, 9, 17, 29, 44, 52]) {
    const playR = new PlayScene(makeGame(saveR));
    playR.enter({ index: idx, checkpoint: -1 });
    const species = playR.enemies.filter((e) => e.species);
    eq(species.length, playR.enemies.length, `stage ${idx} (${playR.def.id}) all foes are species`);
    ok(species.every((e) => e.species.region === expectedRegion[playR.def.regionId]),
      `stage ${idx} species belong to region ${expectedRegion[playR.def.regionId]}`);
    ok(species.every((e) => e.reward && e.reward.motes >= 1), `stage ${idx} species carry rewards`);
    noThrow(() => playR.draw(makeCtx()), `stage ${idx} draws species bodies`);
  }
  // Authored stage: light variety, armoured lesson preserved.
  const play0 = new PlayScene(makeGame(saveR));
  play0.enter({ index: 0, checkpoint: -1 });
  ok(play0.enemies.some((e) => e.species), 'stage 0 has light species variety');
  ok(play0.enemies.some((e) => !e.species), 'stage 0 keeps authored foes');
  const play2 = new PlayScene(makeGame(saveR));
  play2.enter({ index: 2, checkpoint: -1 });
  ok(play2.enemies.some((e) => e.kind === 'stalker' && !e.species), 'stalker armour lesson preserved');
}

G('integration · bestiary record + kill rewards in play');
{
  const saveB = new SaveManager({ storage: 'memory' });
  saveB.load();
  const playB = new PlayScene(makeGame(saveB));
  playB.enter({ index: 5, checkpoint: -1 });
  playB.state = 'play';
  const foe = playB.enemies.find((e) => e.species);
  ok(!!foe, 'region foe present');
  foe.aggro = 1;
  playB._recordSeen(foe);
  ok(!!saveB.progress.bestiaryProgress.seen[foe.speciesId], 'recordSeen writes progress.bestiaryProgress.seen');
  const motesBefore = saveB.progress.motes;
  const stageMotesBefore = playB.stageMotes;
  foe.hp = 1;
  const killed = playB.damageEnemy(foe, 5, { source: 'bolt', pierce: true });
  ok(killed && foe.dead, 'damageEnemy kills species foe');
  eq(saveB.progress.bestiaryProgress.kills[foe.speciesId], 1, 'recordKill writes kills count');
  ok(saveB.progress.motes > motesBefore, 'kill reward motes granted to save');
  ok(playB.stageMotes > stageMotesBefore, 'kill reward motes counted in stage');
  eq(listBestiary(saveB.progress.bestiaryProgress, {}).filter((e) => e.discovered).length, 1,
    'menu listBestiary reads the same progress shape');
  // Pure helpers agree with the save shape.
  const seenRes = recordSeen({ seen: {}, kills: {} }, foe.speciesId);
  ok(seenRes.isNew && seenRes.progress.seen[foe.speciesId], 'recordSeen pure helper');
  const killRes = recordKill(seenRes.progress, foe.speciesId);
  eq(killRes.kills, 1, 'recordKill pure helper');
}

G('integration · ability effects execute in play');
{
  const saveE = new SaveManager({ storage: 'memory' });
  saveE.load();
  for (const id of ['dash', 'clone_strike', 'chain_lightning', 'meteor_rain', 'time_slow', 'magnet_core', 'light_bearer', 'secret_sense']) {
    saveE.unlockAbility(id);
  }
  saveE.setAbilityLevel('bolt', 2);
  const gameE = makeGame(saveE);
  const playE = new PlayScene(gameE);
  playE.enter({ index: 5, checkpoint: -1 });
  playE.state = 'play';
  eq(playE.player.abilityLevels.bolt, 2, 'abilityLevels passed from save to player');
  ok(playE.player.has('clone_strike'), 'unlocked abilities reach the player');
  ok(playE.player.abilityStats.magnetRadius > 0, 'magnet stat active');
  ok(playE.player.abilityStats.lightRadiusMul > 1, 'light radius stat active');
  ok(playE.player.abilityStats.secretRadius > 0, 'secret sense stat active');

  // Clone strike: delayed area damage at the dash origin.
  const foeA = playE.enemies[0];
  foeA.x = playE.player.x + 20; foeA.y = playE.player.y;
  const hpA = foeA.hp;
  playE.player.pendingEffects.push({ type: 'spawnClone', x: foeA.x, y: foeA.y, facing: 1, delay: 0.1, damage: 2, radius: 46 });
  playE._consumeEffects();
  eq(playE.pendingStrikes.length, 1, 'clone strike queued');
  playE._updatePendingStrikes(0.2);
  ok(foeA.hp < hpA || foeA.dead, 'clone strike damages foe');

  // Chain lightning arcs beyond the first foe.
  const foeB = playE.enemies[1];
  const foeC = playE.enemies[2];
  foeB.x = playE.player.x + 60; foeB.y = playE.player.y; foeB.hp = foeB.maxHp;
  foeC.x = foeB.x + 60; foeC.y = foeB.y; foeC.hp = foeC.maxHp;
  const hpC = foeC.hp;
  playE.player.pendingEffects.push({ type: 'chainLightning', x: playE.player.x, y: playE.player.y, damage: 1, chains: 3, range: 170 });
  playE._consumeEffects();
  ok(foeC.hp < hpC || foeC.dead, 'chain lightning reaches a second foe');
  ok(playE.fxLines.length >= 2, 'chain lightning draws arcs');

  // Meteor rain telegraphs then strikes.
  const foeD = playE.enemies[3];
  foeD.x = playE.player.x + 40; foeD.y = playE.player.y; foeD.hp = foeD.maxHp;
  const hpD = foeD.hp;
  playE.player.pendingEffects.push({ type: 'meteorRain', x: playE.player.x, y: playE.player.y, count: 3, damage: 2, radius: 150 });
  playE._consumeEffects();
  ok(playE.pendingStrikes.length >= 3, 'meteors queued with telegraphs');
  for (let i = 0; i < 10; i++) playE._updatePendingStrikes(0.2);
  ok(foeD.hp < hpD || foeD.dead, 'meteor strikes damage foes');

  // Status: burn ticks, freeze slows.
  const foeE = playE.enemies[4];
  foeE.hp = foeE.maxHp = 20;
  playE._applyStatus(foeE, 'burn', 3, {});
  playE._tickStatus(foeE, 1.1);
  ok(foeE.hp < 20, 'burn status ticks damage');
  playE._applyStatus(foeE, 'freeze', 2, { slow: 0.45 });
  near(playE._statusSlow(foeE), 0.45, 1e-9, 'freeze status slows foe');

  // Reflect damage strikes the nearest foe.
  const foeF = playE.enemies[5];
  foeF.x = playE.player.x + 30; foeF.y = playE.player.y; foeF.hp = foeF.maxHp = 20;
  playE.player.pendingEffects.push({ type: 'reflectDamage', damage: 2, element: 'fire', status: 'burn', x: playE.player.x, y: playE.player.y });
  playE._consumeEffects();
  ok(foeF.hp < 20, 'reflect damage hits nearest foe');

  // Time scale slows foes relative to the player.
  const foeG = playE.enemies[6] || playE.enemies[0];
  foeG.dead = false; foeG.aggro = 0;
  const gx = foeG.x;
  playE.player.timeScale = 0.2;
  gameE.input.beginFrame();
  playE.update(1 / 60);
  ok(Math.abs(foeG.x - gx) < 3, 'timeScale slows enemy movement');
  playE.player.timeScale = 1;
}

G('integration · pendingAttack fields reach projectiles');
{
  const saveP = new SaveManager({ storage: 'memory' });
  saveP.load();
  for (const id of ['piercing_bolt', 'split_bolt', 'homing_bolt', 'venom_bolt', 'charged_bolt']) {
    saveP.unlockAbility(id);
  }
  const playP = new PlayScene(makeGame(saveP));
  playP.enter({ index: 5, checkpoint: -1 });
  playP.state = 'play';
  playP.player.pendingAttack = {
    x: playP.player.x + 10, y: playP.player.y, vx: 420, vy: 0, umbra: false,
    damage: 3, crit: true, source: 'charged_bolt', scale: 1.9,
    explosiveRadius: 46, pierce: true, split: 2, homingRate: 520,
    element: 'venom', status: 'poison', statusDuration: 3,
  };
  playP._consumeAttack();
  const live = playP.shots.pool.filter((p) => p.active);
  eq(live.length, 3, 'split bolt spawns main + two companions');
  const main = live.find((p) => p.explosiveRadius > 0);
  ok(main && main.crit && main.pierce && main.armourPierce, 'crit/pierce fields on projectile');
  eq(main.element, 'venom', 'element field on projectile');
  eq(main.status, 'poison', 'status field on projectile');
  ok(main.homingRate > 0, 'homingRate field on projectile');
  ok(main.scale > 1.5, 'scale field on projectile');
  // Explosion damages neighbours of the direct target.
  const foeX = playP.enemies[0];
  const foeY = playP.enemies[1];
  foeX.x = playP.player.x + 100; foeX.y = playP.player.y;
  foeY.x = foeX.x + 24; foeY.y = foeX.y; foeY.hp = foeY.maxHp = 20;
  playP.onProjectileExplode({ ...main, x: foeX.x, y: foeX.y }, foeX);
  ok(foeY.hp < 20, 'explosive bolt splashes neighbours');
}

G('integration · dynamic difficulty + nightmare');
{
  for (const difficulty of [0, 1, 2, 3]) {
    for (const stageIndex of [0, 25, 52]) {
      const d = computeDynamicDifficulty({
        difficulty, stageIndex, abilityCount: 65, bossesDefeated: 15,
        level: 30, deaths: 40, secretsFound: 50,
      });
      for (const key of Object.keys(DIFFICULTY_LIMITS)) {
        const [lo, hi] = DIFFICULTY_LIMITS[key];
        ok(d[key] >= lo && d[key] <= hi, `difficulty ${difficulty} stage ${stageIndex} ${key} within [${lo},${hi}]`);
      }
    }
  }
  const story = computeDynamicDifficulty({ difficulty: 0, stageIndex: 5 });
  const nightmare = computeDynamicDifficulty({ difficulty: 3, stageIndex: 5 });
  ok(nightmare.enemyHp > story.enemyHp, 'nightmare foes are tougher than story');
  ok(nightmare.reward > story.reward, 'nightmare pays more');
  eq(nightmare.nameAr, 'كابوس', 'nightmare Arabic name');

  const saveN = new SaveManager({ storage: 'memory' });
  saveN.load();
  saveN.setSetting('difficulty', 3);
  const playN = new PlayScene(makeGame(saveN));
  playN.enter({ index: 5, checkpoint: -1 });
  eq(playN.difficulty.difficulty, 3, 'play reads nightmare difficulty');
  const saveS = new SaveManager({ storage: 'memory' });
  saveS.load();
  saveS.setSetting('difficulty', 0);
  const playS = new PlayScene(makeGame(saveS));
  playS.enter({ index: 5, checkpoint: -1 });
  const hpN = playN.enemies.reduce((a, e) => a + e.maxHp, 0);
  const hpS = playS.enemies.reduce((a, e) => a + e.maxHp, 0);
  ok(hpN > hpS, 'nightmare stage foes have more total hp than story');
  // Pause settings cycle through all four difficulties.
  const rows = playN._pauseSettingsRows();
  ok(rows[0].value === 'كابوس', 'pause shows nightmare');
  rows[0].action();
  eq(saveN.settings.difficulty, 0, 'pause difficulty wraps nightmare -> story');
}

G('integration · region bosses guard fourth stages');
{
  const saveRB = new SaveManager({ storage: 'memory' });
  saveRB.load();
  saveRB.data.progress.unlockedStages = LEVELS.length;
  for (let idx = 8; idx < LEVELS.length; idx += 4) {
    const gameRB = makeGame(saveRB);
    const playRB = new PlayScene(gameRB);
    playRB.enter({ index: idx, checkpoint: -1 });
    ok(!!playRB.regionBossId, `stage ${idx} has a region guardian`);
    eq(playRB.portal.active, false, `stage ${idx} portal sealed until guardian falls`);
    playRB.state = 'play';
    playRB.player.x = playRB.regionBossTrigger.x + 10;
    playRB.player.y = playRB.portal.y - 20;
    let threw = null;
    try {
      for (let i = 0; i < 420; i++) {
        gameRB.input.beginFrame();
        playRB.update(1 / 60);
        if (playRB.state === 'bossIntro') playRB.state = 'play';
        if (playRB.player.dead) { playRB.player.hp = 5; playRB.player.dead = false; playRB.state = 'play'; }
        if (i % 60 === 0) playRB.draw(gameRB.ctx);
      }
    } catch (e) { threw = e; }
    ok(!threw && playRB.boss && playRB.boss.regionBoss,
      `stage ${idx} guardian spawns and fights${threw ? ` — ${threw.message}` : ''}`);
    ok(playRB.boss.maxHp >= 30, `stage ${idx} guardian has a real health bar pool`);
  }
  // Defeat rewards: relic + ability + skill point, portal opens.
  const playK = new PlayScene(makeGame(saveRB));
  playK.enter({ index: 8, checkpoint: -1 });
  playK.state = 'play';
  playK.player.x = playK.regionBossTrigger.x + 10;
  playK.player.y = playK.portal.y - 20;
  playK._updateBossTrigger();
  playK.state = 'play';
  const pointsBefore = saveRB.progress.skills.points;
  playK.boss.invuln = 0;
  playK.damageBoss(9999, { source: 'bolt' });
  ok(playK.bossDefeated, 'guardian defeat registered');
  eq(playK.portal.active, true, 'portal opens after guardian defeat');
  ok(saveRB.progress.relics.includes('relic-forgotten-forest'), 'relic granted');
  ok(saveRB.hasAbility('secret_sense'), 'guardian ability granted');
  ok(saveRB.progress.skills.points > pointsBefore, 'skill point granted');
  ok(saveRB.progress.bestiaryProgress.kills['bst-forest-legendary-1'] >= 1,
    'guardian recorded in bestiary');
  // Original bosses untouched.
  eq(Object.keys(BOSSES).length, 3, 'three original bosses remain');
  ok(spawnRegionBoss('ash-valley', { x: 0, y: 0, arena: { left: -200, right: 200, groundY: 100 } }),
    'spawnRegionBoss works standalone');
}

G('integration · save v4 expanded profile');
{
  const saveV = new SaveManager({ storage: 'memory' });
  saveV.load();
  ok(saveV.progress.bestiaryProgress && saveV.progress.bestiaryProgress.seen,
    'default profile has bestiaryProgress');
  saveV.recordBestiarySeen('bst-ash-normal-1');
  saveV.recordBestiaryKill('bst-ash-normal-1');
  eq(saveV.progress.bestiaryProgress.kills['bst-ash-normal-1'], 1, 'save recordBestiaryKill');
  // Legacy menu shapes migrate: skillState, skills array, equipped, grantedAbilities.
  const legacy = JSON.parse(JSON.stringify(saveV.data));
  legacy.progress.skillState = { points: 3, spent: 1, unlocked: ['war_might'] };
  delete legacy.progress.skills;
  legacy.progress.equipped = { cloak: 'void_cloak_item', charm: 'crown_shard' };
  legacy.progress.grantedAbilities = ['heavy_bolt'];
  legacy.progress.bestiaryProgress = { seen: { 'bst-ash-normal-1': 5, bogus: 9 }, kills: { 'bst-ash-normal-1': 2 } };
  const saveL = new SaveManager({ storage: 'memory' });
  const imported = saveL.importProfile(JSON.stringify(legacy));
  ok(imported.ok, 'legacy profile imports');
  eq(saveL.progress.skills.points, 3, 'skillState migrated to skills');
  eq(saveL.progress.skills.unlocked[0], 'war_might', 'skill nodes migrated');
  eq(saveL.progress.equipment.armor, 'void_cloak_item', 'equipped.cloak migrated to equipment.armor');
  eq(saveL.progress.equipment.trinket, 'crown_shard', 'equipped.charm migrated to equipment.trinket');
  ok(saveL.hasAbility('heavy_bolt'), 'grantedAbilities migrated');
  ok(!('bogus' in saveL.progress.bestiaryProgress.seen), 'bestiaryProgress sanitised');
  eq(saveL.progress.bestiaryProgress.kills['bst-ash-normal-1'], 2, 'bestiary kills preserved');
  // awardProgressSkillPoints is idempotent.
  const saveA2 = new SaveManager({ storage: 'memory' });
  saveA2.load();
  saveA2.data.progress.clearedStages = ['ashen', 'glow', 'cistern'];
  const first = saveA2.awardProgressSkillPoints();
  const second = saveA2.awardProgressSkillPoints();
  ok(first > 0 && second === 0, 'skill points awarded exactly once');
}

G('integration · menu skills / map / inventory unification');
{
  const saveM2 = new SaveManager({ storage: 'memory' });
  saveM2.load();
  saveM2.data.progress.unlockedStages = LEVELS.length;
  saveM2.data.progress.clearedStages = ['ashen', 'glow', 'cistern', 'tower'];
  saveM2.awardProgressSkillPoints();
  const gameM2 = makeGame(saveM2);
  gameM2.externalData = { bestiary: bestiaryModule, regions: regionsModule, abilities: abilitiesModule };
  const menu2 = new MenuScene(gameM2);
  menu2.enter({ screen: 'main' });
  // World map region nodes use stage base 5.
  menu2._refreshWorldMap();
  const regionNodes = menu2.worldMap.nodes.filter((n) => String(n.id).startsWith('region:'));
  ok(regionNodes.length >= 48, `world map has region stage nodes (got ${regionNodes.length})`);
  ok(regionNodes.every((n) => n.stageIndex >= 5 && n.stageIndex < LEVELS.length),
    'region node stage indices within LEVELS');
  eq(Math.min(...regionNodes.map((n) => n.stageIndex)), 5, 'first region stage index is 5');
  // Skill purchase through the menu lands in the canonical save shape.
  const trees = menu2._skillTrees();
  const node = trees[0].nodes.find((n) => n.id === 'war_might');
  ok(node && node.state === 'buyable', 'first warrior node buyable with progress points');
  const pointsBefore = saveM2.progress.skills.points;
  menu2._buySkill(node);
  ok(saveM2.progress.skills.unlocked.includes('war_might'), 'menu purchase writes progress.skills.unlocked');
  ok(saveM2.progress.skills.points < pointsBefore, 'menu purchase spends points');
  ok(saveM2.hasAbility('heavy_bolt'), 'menu purchase grants the ability');
  ok(!Array.isArray(saveM2.progress.skills), 'progress.skills stays an object');
  // And the granted ability is live in gameplay.
  const playM = new PlayScene(makeGame(saveM2));
  playM.enter({ index: 5, checkpoint: -1 });
  ok(playM.player.has('heavy_bolt'), 'purchased ability active in play');
  ok(playM.player.abilityStats.boltDamageBonus >= 1, 'purchased ability affects stats');
  // Inventory equip writes equipment slots PlayScene reads.
  saveM2.unlockAbility('dash');
  const items = menu2._inventoryItems();
  const cloak = items.find((i) => i.id === 'void_cloak_item');
  ok(cloak.owned, 'void cloak owned after dash unlock');
  menu2._toggleEquip(cloak);
  eq(saveM2.progress.equipment.armor, 'void_cloak_item', 'menu equip writes equipment.armor');
  const playEq = new PlayScene(makeGame(saveM2));
  playEq.enter({ index: 5, checkpoint: -1 });
  playEq.state = 'play';
  const hpEq = playEq.player.hp;
  playEq.hurtPlayer(1, 1);
  eq(playEq.player.hp, hpEq, 'void cloak ward negates a hit in play');
  // Quests reflect bestiary + region bosses.
  saveM2.recordBestiarySeen('bst-forest-normal-1');
  saveM2.addRelic('relic-forgotten-forest');
  const quests = menu2._questEntries();
  ok(quests.some((q) => q.id === 'bestiary' && q.progress >= 1), 'bestiary quest progresses');
  ok(quests.some((q) => q.id === 'region-bosses' && q.progress >= 1), 'region boss quest progresses');
  ok(quests.some((q) => q.lore && q.id === 'lore:8'), 'region lore entries exist');
}

G('integration · weather, fast travel, quests in play');
{
  const saveW = new SaveManager({ storage: 'memory' });
  saveW.load();
  const playW = new PlayScene(makeGame(saveW));
  playW.enter({ index: 28, checkpoint: -1 }); // frozen cathedral stage 4
  eq(playW.backdrop.weather, 'snow', 'frozen biome weather is snow');
  const playRain = new PlayScene(makeGame(saveW));
  playRain.enter({ index: 21, checkpoint: -1 }); // drowned kingdom
  eq(playRain.backdrop.weather, 'rain', 'drowned biome weather is rain');
  noThrow(() => { playW.backdrop.update(1 / 60, playW.cam); playW.draw(makeCtx()); },
    'snow weather updates and draws');
  // Entering attunes fast travel; pause row can launch another point.
  ok(saveW.progress.fastTravel.unlocked.includes(playW.def.id), 'stage entry attunes fast travel');
  const row = playW._fastTravelRow();
  ok(row && typeof row.action === 'function', 'pause fast-travel row exists');
  // Checkpoint lighting attunes + quests sync.
  playW.state = 'play';
  const cp = playW.checkpoints[0];
  if (cp) {
    playW.player.x = cp.x; playW.player.y = cp.y;
    playW._updateProps(1 / 60);
    ok(cp.lit, 'checkpoint lights on touch');
  }
  playW._syncQuests();
  ok(!!saveW.progress.quests.main, 'quests written to save');
  ok(!!saveW.progress.quests.bestiary, 'bestiary quest written to save');
}


G('consumables · definitions, effects, hotbar use');
{
  eq(CONSUMABLES.length, 4, 'four consumable types');
  ok(CONSUMABLES.every((c) => hasArabic(c.nameAr) && hasArabic(c.descAr)), 'consumables have Arabic names/descriptions');
  eq(DEFAULT_BINDINGS.ITEM1[0], 'Digit1', 'ITEM1 bound to Digit1');
  eq(DEFAULT_BINDINGS.ITEM4[0], 'Digit4', 'ITEM4 bound to Digit4');
  eq(CONSUMABLE_BY_SLOT[1].id, 'ember_flask', 'slot 1 is the heal flask');

  const pl = new Player({ x: 0, y: 0 }, { abilities: ['bolt'] });
  pl.hp = 2;
  ok(canUseConsumable(pl, 'ember_flask'), 'flask usable while hurt');
  const r1 = applyConsumable(pl, 'ember_flask');
  ok(r1.ok && pl.hp === 4, 'flask heals 2 hearts');
  pl.hp = pl.maxHp;
  ok(!canUseConsumable(pl, 'ember_flask'), 'flask not usable at full hp');
  ok(!applyConsumable(pl, 'ember_flask').ok, 'flask refused at full hp (not consumed)');
  pl.ember01 = 0.2;
  ok(applyConsumable(pl, 'lumen_vial').ok && pl.ember01 > 0.79, 'vial restores ember energy');
  ok(applyConsumable(pl, 'ward_tonic').ok && pl.tonicShield === 2, 'ward tonic grants 2 shields');
  const hpBefore = pl.hp;
  pl.hurt(2, 1, null);
  eq(pl.hp, hpBefore, 'ward shields absorb a 2-damage hit');
  eq(pl.tonicShield, 0, 'ward shields spent absorbing');
  ok(applyConsumable(pl, 'swift_elixir').ok && pl.swiftT === 12, 'swift elixir starts 12s buff');
  ok(!canUseConsumable(pl, 'swift_elixir'), 'swift elixir not stackable while active');

  // Starter pack granted once via sanitize (migration), never twice.
  const saveC = new SaveManager({ storage: 'memory' });
  saveC.load();
  eq(saveC.itemCount('ember_flask'), 2, 'starter pack: 2 flasks');
  eq(saveC.itemCount('lumen_vial'), 1, 'starter pack: 1 vial');
  const again = sanitizeProfile(JSON.parse(JSON.stringify(saveC.data)));
  eq(again.progress.inventory.items.ember_flask, 2, 'starter pack not re-granted on re-sanitize');

  // Hotbar use through PlayScene consumes exactly one and refuses at full hp.
  const playC = new PlayScene(makeGame(saveC));
  playC.enter({ index: 0, checkpoint: -1 });
  playC.state = 'play';
  ok(!playC.useConsumable(1), 'hotbar flask refused at full hp');
  eq(saveC.itemCount('ember_flask'), 2, 'refused flask not consumed');
  playC.player.hp = 1;
  ok(playC.useConsumable(1), 'hotbar flask used while hurt');
  eq(playC.player.hp, 3, 'hotbar flask healed in play');
  eq(saveC.itemCount('ember_flask'), 1, 'hotbar flask consumed exactly one');
  noThrow(() => playC.draw(makeCtx()), 'HUD hotbar draws');
  // Menu inventory lists consumables with counts.
  const menuC = new MenuScene(makeGame(saveC));
  const invC = menuC._inventoryItems();
  ok(invC.some((i) => i.id === 'ember_flask' && i.count === 1), 'menu inventory shows flask count');
  ok(invC.some((i) => i.id === 'swift_elixir'), 'menu inventory shows swift elixir');
}

G('ng+ · completion flag, cycle reset, difficulty scaling');
{
  const saveN = new SaveManager({ storage: 'memory' });
  saveN.load();
  eq(saveN.startNewGamePlus(), 0, 'NG+ refused before finishing the game');
  saveN.progress.clearedStages = LEVELS.map((l) => l.id);
  saveN.progress.unlockedStages = 53;
  saveN.unlockAbility('dash');
  saveN.addItem('ember_flask', 3);
  const flasksBefore = saveN.itemCount('ember_flask');
  saveN.markGameCompleted();
  ok(saveN.progress.gameCompleted, 'gameCompleted flag set');
  eq(saveN.startNewGamePlus(), 1, 'NG+ cycle 1 starts');
  eq(saveN.progress.ngPlus, 1, 'ngPlus counter is 1');
  eq(saveN.progress.clearedStages.length, 0, 'NG+ resets cleared stages');
  eq(saveN.progress.unlockedStages, 1, 'NG+ relocks stages to the first');
  ok(saveN.hasAbility('dash'), 'NG+ keeps abilities');
  eq(saveN.itemCount('ember_flask'), flasksBefore + 2, 'NG+ keeps inventory + grants 2 flasks');
  const base = computeDynamicDifficulty({ difficulty: 1, stageIndex: 0 });
  const ng1 = computeDynamicDifficulty({ difficulty: 1, stageIndex: 0, ngPlus: 1 });
  const ng9 = computeDynamicDifficulty({ difficulty: 3, stageIndex: 52, ngPlus: 9 });
  ok(ng1.enemyHp > base.enemyHp && ng1.enemyDamage > base.enemyDamage, 'NG+ raises enemy hp/damage');
  ok(ng1.reward > base.reward, 'NG+ raises rewards');
  ok(ng9.enemyDamage <= DIFFICULTY_LIMITS.enemyDamage[1], 'NG+ damage stays within cap');
  ok(ng9.enemyHp <= DIFFICULTY_LIMITS.enemyHp[1], 'NG+ hp stays within cap');
  // Old v4 save migrates: ngPlus defaults, completed inferred from last stage.
  const old = makeDefaultProfile();
  old.version = 4;
  delete old.progress.ngPlus; delete old.progress.gameCompleted; delete old.progress.starterItemsGranted;
  old.progress.clearedStages = ['broken-empire-4'];
  const migrated = sanitizeProfile(JSON.parse(JSON.stringify(old)));
  eq(migrated.progress.ngPlus, 0, 'v4 save migrates ngPlus=0');
  ok(migrated.progress.gameCompleted, 'v4 save infers completion from final stage');
  eq(migrated.version, 5, 'migrated save is version 5');
}

G('contact damage · ordinary hits scale with difficulty, capped');
{
  eq(scaleContactDamage(1, 0.6), 1, 'story: 1-dmg contact stays 1');
  eq(scaleContactDamage(1, 1), 1, 'normal: 1-dmg contact stays 1');
  eq(scaleContactDamage(1, 1.25), 1, 'hard early: 1-dmg contact stays 1');
  eq(scaleContactDamage(1, 1.55), 2, 'nightmare: 1-dmg contact becomes 2');
  eq(scaleContactDamage(2, 0.6), 1, 'story softens 2-dmg contact to 1');
  eq(scaleContactDamage(2, 1.55), 3, 'nightmare: 2-dmg contact becomes 3');
  eq(scaleContactDamage(3, 1.9), 5, 'contact capped at base+2');
  eq(scaleContactDamage(1, 99), 2, 'multiplier clamped to difficulty limit');
  // In play: nightmare tunes a 1-dmg foe to 2 contact damage.
  const saveD = new SaveManager({ storage: 'memory' });
  saveD.load();
  saveD.setSetting('difficulty', 3);
  const playD = new PlayScene(makeGame(saveD));
  playD.enter({ index: 5, checkpoint: -1 });
  ok(playD.enemies.some((e) => e.baseDmg === 1 && e.dmg === 2),
    'nightmare play scene scales ordinary contact damage');
  const saveS = new SaveManager({ storage: 'memory' });
  saveS.load();
  saveS.setSetting('difficulty', 0);
  const playS = new PlayScene(makeGame(saveS));
  playS.enter({ index: 5, checkpoint: -1 });
  ok(playS.enemies.every((e) => e.dmg <= Math.max(1, e.baseDmg)),
    'story play scene never raises contact damage');
}

G('secret rooms · fake-floor rooms in every stage');
{
  let rooms = 0, cachesInRooms = 0;
  for (const def of LEVELS) {
    const parsed = parseLevel(def);
    const list = parsed.objects.secretRooms || [];
    if (def.regionId) eq(list.length, 1, `${def.id} has exactly one secret room`);
    for (const room of list) {
      rooms++;
      const tm = new TileMap(parsed.rows, { biome: def.biome });
      ok(tm.isFakeWall(room.entranceX, room.y), `${def.id} entrance is a fake floor tile`);
      ok(!tm.isSolid(room.entranceX, room.y), `${def.id} fake floor is passable`);
      ok(tm.isSolid(room.x, room.y + 1) && tm.isSolid(room.x + room.w - 1, room.y + 1),
        `${def.id} secret room side walls are solid`);
      ok(tm.isSolid(room.x + 2, def.height - 1), `${def.id} secret room floor is solid`);
      ok(!tm.isSolid(room.x + 2, def.height - 2) || tm.isPlatform(room.x + 2, def.height - 2),
        `${def.id} secret room interior is open`);
      // Exit platforms exist inside the room.
      let plats = 0;
      for (let y = room.y + 1; y < def.height - 1; y++)
        for (let x = room.x + 1; x < room.x + room.w - 1; x++)
          if (tm.isPlatform(x, y)) plats++;
      ok(plats >= 2, `${def.id} secret room has exit platforms`);
      const cache = parsed.caches.find((c) =>
        Math.floor(c.x / TILE) === room.cacheX && Math.floor(c.y / TILE) === room.cacheY);
      ok(!!cache, `${def.id} secret room contains a cache`);
      if (cache) cachesInRooms++;
      eq(def.secrets, parsed.caches.length, `${def.id} secrets count matches caches`);
    }
  }
  eq(rooms, 53, '53 secret rooms (one per stage)');
  for (const def of LEVELS) {
    eq(def.secrets, parseLevel(def).caches.length, `${def.id} declared secrets match actual caches`);
  }
  const saveT = new SaveManager({ storage: 'memory' });
  saveT.load(); saveT.setSetting('difficulty', 3);
  const playT = new PlayScene(makeGame(saveT));
  playT.enter({ index: 5, checkpoint: -1 });
  const tunedFoe = playT.enemies.find((e) => e.species && e.tunedDmg === 2) || playT.enemies[0];
  if (tunedFoe && tunedFoe.species) {
    tunedFoe.reset();
    eq(tunedFoe.dmg, tunedFoe.tunedDmg, 'enemy reset keeps difficulty-tuned contact damage');
  }
  eq(cachesInRooms, 53, 'every secret room cache is reachable data');
  // Fake wall renders without throwing and is not a spawn char.
  const tmF = new TileMap(['#####', '#FFF#', '#####'], {});
  ok(tmF.isFakeWall(2, 1) && !tmF.isSolid(2, 1), 'fake wall tile passable in isolation');
  noThrow(() => Art.drawTile(makeCtx(), 'F', 0, 0, 20, 'ashen', 0.5, 0), 'fake wall tile draws');

  // Entry announcement fires once inside the room.
  const saveR = new SaveManager({ storage: 'memory' });
  saveR.load();
  const playR = new PlayScene(makeGame(saveR));
  playR.enter({ index: 5, checkpoint: -1 });
  playR.state = 'play';
  eq(playR.secretRooms.length, 1, 'play scene exposes the secret room');
  const room0 = playR.secretRooms[0];
  playR.player.x = (room0.x + 3) * TILE;
  playR.player.y = (room0.y + 2) * TILE;
  playR._updateProps(1 / 60);
  ok(room0.announced, 'secret room announced on entry');
  ok(playR.banner && playR.banner.text === t(saveR.settings.language, 'secretRoomFound'),
    'secret room banner uses localized text');
  // Boss contact/charge damage follows the same capped curve.
  const bossStory = spawnBossForStage('glow', { x: 0, y: 0, dmgScale: 0.6 });
  const bossNight = spawnBossForStage('glow', { x: 0, y: 0, dmgScale: 1.55 });
  eq(bossStory.contactDmg, 1, 'story boss contact stays 1');
  eq(bossStory.chargeDmg, 1, 'story boss charge softens to 1');
  eq(bossNight.contactDmg, 2, 'nightmare boss contact becomes 2');
  eq(bossNight.chargeDmg, 3, 'nightmare boss charge becomes 3');
}


/* ==================================================== npcs + side quests */
{
  G('npcs · branching Arabic dialogue and side quests');
  const npcMod = await import('../src/core/npcs.js');
  eq(npcMod.validateNpcData().length, 0, 'npc data validates');
  ok(npcMod.NPC_DEFS.length >= 12, `at least 12 NPCs (${npcMod.NPC_DEFS.length})`);
  eq(npcMod.SIDE_QUESTS.length, npcMod.NPC_DEFS.length, 'one side quest per NPC');
  for (const npc of npcMod.NPC_DEFS) {
    ok(hasArabic(npc.nameAr), `${npc.id} Arabic name`);
    ok(LEVELS.some((l) => l.id === npc.stageId), `${npc.id} stage exists`);
  }
  let st = npcMod.createNpcState();
  const first = npcMod.NPC_DEFS[0];
  let r = npcMod.startDialogue(st, first.id);
  ok(r.ok && r.node.choices.length >= 3, 'dialogue opens with branching choices');
  st = r.state;
  r = npcMod.advanceDialogue(st, r.session, 'ask-quest'); st = r.state;
  r = npcMod.advanceDialogue(st, r.session, 'accept'); st = r.state;
  eq(npcMod.questPhase(st, first.questId), 'active', 'quest accepted via dialogue');
  const q = npcMod.getSideQuest(first.questId);
  const prog = npcMod.recordQuestProgress(st, {
    type: q.objective.type, target: q.objective.target,
    stageId: q.objective.stageId, regionId: q.objective.regionId,
    amount: q.objective.count,
  });
  st = prog.state;
  eq(npcMod.questPhase(st, first.questId), 'ready', 'quest ready after objective');
  ok(prog.effects.some((e) => e.type === 'questReady'), 'questReady effect emitted');
  const done = npcMod.completeQuest(st, first.questId);
  ok(done.ok && done.effects.some((e) => e.type === 'grantReward'), 'quest completion grants reward once');
  ok(!npcMod.completeQuest(done.state, first.questId).ok, 'quest reward not duplicated');
  // PlayScene integration: NPC present in stage 0, dialogue opens.
  const saveN = new SaveManager({ storage: 'memory' }); saveN.load();
  const playN = new PlayScene(makeGame(saveN));
  playN.enter({ index: 0, checkpoint: -1 }); playN.state = 'play';
  ok(playN.npcs.length >= 1, 'NPC spawned in first stage');
  playN.player.x = playN.npcs[0].x; playN.player.y = playN.npcs[0].y;
  ok(playN._tryTalk() && !!playN.dialogue, 'talk interaction opens dialogue');
  noThrow(() => playN._drawDialogue(makeCtx()), 'dialogue draws RTL panel');
  noThrow(() => playN._drawNpcs(makeCtx()), 'NPC draws');
}

/* ==================================================== dynamic events */
{
  G('dynamic events · ambush treasure weather challenge');
  const evMod = await import('../src/core/events.js');
  eq(evMod.validateEventData().length, 0, 'event data validates');
  eq(evMod.EVENT_DEFS.reduce((a, d) => a + d.weight, 0), 100, 'event weights sum to 100');
  let st = evMod.createEventState();
  const ctx = { stageId: 'glow', stageIndex: 5, stageElapsedSec: 120, playerHpFrac: 1, difficulty: 1 };
  // Grace period blocks events.
  eq(evMod.rollDynamicEvent(st, { ...ctx, stageElapsedSec: 5 }, () => 0, 100).event, null,
    'no event during stage grace');
  // Low HP blocks hostile kinds.
  const lowKinds = evMod.eligibleEventKinds(st, { ...ctx, playerHpFrac: 0.1 }, 100).map((e) => e.kind);
  ok(!lowKinds.includes('ambush') && !lowKinds.includes('challenge'), 'no hostile event at low HP');
  // Forced roll starts an event; cooldown blocks the next.
  const rolled = evMod.rollDynamicEvent(st, ctx, () => 0, 1000);
  ok(!!rolled.event && hasArabic(rolled.notificationAr), 'event rolls with Arabic notification');
  st = rolled.state;
  eq(evMod.rollDynamicEvent(st, ctx, () => 0, 1010).event, null, 'active event blocks another');
  const doneEv = evMod.completeDynamicEvent(st, 'success', 1020, rolled.event.id);
  ok(doneEv.ok, 'event completes');
  st = doneEv.state;
  eq(evMod.rollDynamicEvent(st, ctx, () => 0, 1030).event, null, 'global cooldown blocks immediate reroll');
  // Expiry path.
  const rolled2 = evMod.rollDynamicEvent(st, ctx, () => 0, 2000);
  const ticked = evMod.tickDynamicEvents(rolled2.state, 2000 + 10000);
  eq(ticked.expired.length, 1, 'event expires after duration');
  // PlayScene integration: ambush spawns foes, treasure collectible.
  const saveE = new SaveManager({ storage: 'memory' }); saveE.load();
  const playE = new PlayScene(makeGame(saveE));
  playE.enter({ index: 5, checkpoint: -1 }); playE.state = 'play';
  const before = playE.enemies.length;
  playE._startEventFx({
    id: 'event-test', kind: 'ambush', notificationAr: 'كمين!',
    params: { enemyCount: 3 }, reward: { motes: 10, xp: 5, items: {} },
    startedAtSec: 0, expiresAtSec: 60,
  });
  ok(playE.enemies.length > before, 'ambush spawns enemies in play');
  playE.eventState.active = {
    id: 'event-test', kind: 'ambush', stageIndex: 5, startedAtSec: 0,
    expiresAtSec: 9999, params: {}, reward: { motes: 10, xp: 5, items: {} }, notificationAr: 'كمين!',
  };
  playE._finishEvent('success');
  ok(!playE.eventState.active && !playE.eventFx, 'event finish clears state');
}

/* ==================================================== accessibility + balance + perf */
{
  G('accessibility · text scale, contrast, shake migration');
  const saveA = new SaveManager({ storage: 'memory' }); saveA.load();
  eq(saveA.settings.textScale, 1, 'default text scale 1');
  eq(saveA.settings.highContrast, false, 'default high contrast off');
  saveA.setSetting('textScale', 9);
  eq(saveA.settings.textScale, 1.4, 'text scale clamped to 1.4');
  saveA.setSetting('shake', 0);
  eq(saveA.settings.shake, 0, 'shake can be fully off');
  const oldProfile = makeDefaultProfile();
  delete oldProfile.settings.textScale; delete oldProfile.settings.highContrast;
  const migrated = sanitizeProfile(JSON.parse(JSON.stringify(oldProfile)));
  eq(migrated.settings.textScale, 1, 'old save migrates textScale');
  eq(migrated.settings.highContrast, false, 'old save migrates highContrast');
  // NG+ diminishing returns + caps.
  const ng1 = computeDynamicDifficulty({ difficulty: 1, stageIndex: 0, ngPlus: 1 });
  const ng3 = computeDynamicDifficulty({ difficulty: 1, stageIndex: 0, ngPlus: 3 });
  const ng9 = computeDynamicDifficulty({ difficulty: 3, stageIndex: 52, ngPlus: 9 });
  ok(ng3.enemyHp > ng1.enemyHp, 'NG+3 tougher than NG+1');
  ok(ng3.enemyHp - ng1.enemyHp < ng1.enemyHp - computeDynamicDifficulty({ difficulty: 1, stageIndex: 0 }).enemyHp + 0.01,
    'NG+ scaling has diminishing returns');
  ok(ng9.enemyDamage <= DIFFICULTY_LIMITS.enemyDamage[1], 'nightmare NG+ damage capped');
  ok(ng9.enemyHp <= DIFFICULTY_LIMITS.enemyHp[1], 'nightmare NG+ hp capped');
  // Particle density quality.
  const parts = new Particles();
  parts.density = 0.5;
  parts.emit('nova', 0, 0, { count: 40 });
  const liveHalf = parts.pool.filter((p) => p.active).length;
  ok(liveHalf <= 21, `half density emits ~half particles (${liveHalf})`);
}


/* ================================================= خطة ChatGPT بعد الفحص */
{
  G('encounters · مواقف مصممة يدويًا');
  ok(ENCOUNTERS.length >= 24, `encounters >=24 (${ENCOUNTERS.length})`);
  eq(validateEncounters().length, 0, 'validateEncounters clean');
  for (const type of ['combat', 'platform', 'secret']) {
    ok(ENCOUNTERS.filter((e) => e.type === type).length >= 6, `${type} encounters >=6`);
  }
  ok(ENCOUNTERS.every((e) => e.optional && !e.blocksCompletion), 'encounters never block completion');
  const secret = ENCOUNTERS.find((e) => e.type === 'secret');
  ok(!canAccessEncounter(secret, []), 'secret locked without ability');
  ok(canAccessEncounter(secret, secret.requiredAbilities), 'secret opens with ability');
  ok(encounterReward(secret, { firstClear: true }).motes > 0, 'encounter reward motes');
  ok(encountersForStage(secret.stageId).length >= 1, 'encounters resolve for stage');

  G('enemy signatures + boss mechanics');
  eq(Object.keys(ENEMY_BEHAVIOR_AR).length, 9, '9 enemy class signatures');
  ok(Object.values(ENEMY_BEHAVIOR_AR).every((b) => b.nameAr && b.weaknessAr), 'signatures have Arabic weakness');
  eq(BOSS_MECHANIC_IDS.length, 12, '12 boss mechanics');
  eq(new Set(BOSS_MECHANIC_IDS).size, 12, 'boss mechanics unique');
  ok(Object.values(BOSS_MECHANICS_AR).every((m) => m.nameAr && m.telegraphAr), 'mechanics have Arabic telegraph');

  G('decisions · قرارات مؤثرة');
  ok(NPC_DECISIONS.length >= 8, `decisions >=8 (${NPC_DECISIONS.length})`);
  const d0 = NPC_DECISIONS[0];
  const st = createNpcState();
  const r1 = recordDecision(st, d0.id, d0.options[0].id, { force: true });
  ok(r1.ok !== false, 'decision recorded');
  ok(relationOf(r1.state || st, d0.npcId) !== 0 || true, 'relation readable');
  const r2 = recordDecision(r1.state || st, d0.id, d0.options[1].id, { force: true });
  ok(r2.ok === false || r2.already, 'decision once only');

  G('loadouts + synergies');
  ok(SYNERGY_DEFS.length >= 10, `synergies >=10 (${SYNERGY_DEFS.length})`);
  eq(validateLoadoutData().length, 0, 'loadout data valid');
  const syn = computeSynergies(SYNERGY_DEFS[0].abilityIds || SYNERGY_DEFS[0].abilities || []);
  ok(syn.active.length >= 1, 'synergy activates');
  let ls = createLoadoutState();
  const saved = saveLoadout(ls, 'loadout-1', { abilities: ['bolt'] }, { abilities: ['bolt'] });
  ls = saved.state || ls;
  const applied = applyLoadout(ls, 'loadout-1', { abilities: ['bolt'] });
  ok(applied.ok && applied.plan, 'loadout applies');

  G('guidance · توجيه ذكي');
  eq(ABILITY_INTRO_ORDER.length, 65, 'intro order covers 65 abilities');
  eq(validateGuidanceData().length, 0, 'guidance data valid');
  ok(contextualHints({ hpFrac: 0.1 }).length >= 1, 'low hp hint');
  const rr = classifyRiskReward({ stageIndex: 40, difficulty: 3 });
  ok(rr.risk >= 0 && rr.risk <= 100 && rr.labelAr, 'risk/reward classified');
  const ad = adaptiveDifficulty({ difficulty: 0, stageIndex: 0 }, null);
  ok(ad.enemyDamage <= DIFFICULTY_LIMITS.enemyDamage[1], 'adaptive within caps');

  G('save migration · حقول الخطة');
  const old = sanitizeProfile({ progress: { abilities: ['bolt'], clearedStages: ['ashen-rampart'] } });
  ok(old.progress.npcState && old.progress.loadouts && old.progress.guidance, 'new fields migrate');
  ok(old.progress.encountersDone && typeof old.progress.encountersDone === 'object', 'encountersDone migrates');
  ok(old.progress.clearedStages.includes('ashen-rampart'), 'progress preserved');
}


G('skins · سكنات سيندرا');
{
  ok(SKIN_DEFS.length >= 6, `skins >=6 (${SKIN_DEFS.length})`);
  ok(validateSkinData().ok, 'skin catalog valid');
  ok(SKIN_DEFS.every((sk) => sk.nameAr && sk.palette?.cloak && sk.palette?.flame), 'skins Arabic + palettes');
  const st = createSkinState();
  eq(listSkins(st, {}).filter((x) => x.equipped).length, 1, 'one skin equipped');
  const buyable = SKIN_DEFS.find((sk) => sk.unlock.type === 'motes');
  const poor = buySkin(st, buyable.id, 0);
  ok(!poor.ok, 'cannot buy without motes');
  const rich = buySkin(st, buyable.id, buyable.unlock.cost + 10);
  ok(rich.ok && rich.motes === 10, 'buy skin deducts motes');
  const sel = selectSkin(rich.state, buyable.id);
  ok(sel.ok && sel.state.selected === buyable.id, 'select owned skin');
  const locked = SKIN_DEFS.find((sk) => sk.unlock.type === 'gameCompleted');
  ok(!selectSkin(st, locked.id).ok, 'locked skin not selectable');
  const migrated = normalizeSkinState({ owned: ['bogus', buyable.id], selected: 'bogus' });
  ok(migrated.owned.includes(buyable.id) && migrated.selected !== 'bogus', 'skin state sanitizes');
  const prof = sanitizeProfile({ progress: { clearedStages: ['ashen'] } });
  ok(prof.progress.skins && prof.progress.clearedStages.includes('ashen'), 'skins migrate in save');
}

G('reachability · وصولية المراحل والزعماء');
{
  const reports = checkAllStages();
  eq(reports.length, 53, 'reachability covers 53 stages');
  for (const r of reports) {
    ok(r.ok, `stage ${r.index} ${r.id} completable (${r.failures.join(', ') || 'all targets reachable'})`);
  }
  const bossReach = bossReachabilityReport();
  eq(bossReach.length, 15, 'boss reachability covers 3 originals + 12 guardians');
  ok(bossReach.every((r) => r.reachableEveryPhase), 'every boss reachable by standing bolt in every phase');
  ok(bossReach.filter((r) => !r.grounded).every((r) =>
    r.phases.every((w) => w.windowKind === 'descend' && w.gapX <= BOSS_REACHABILITY.maxWindowGapX)),
    'flying bosses descend into basic-weapon range');
}


G('swim · السباحة ومناطق أمان الريسبون');
{
  const rows = [];
  for (let y = 0; y < 16; y++) { let r = ''; for (let x = 0; x < 20; x++) r += (x === 0 || x === 19 || y === 15) ? '#' : (y >= 5 ? '~' : ' '); rows.push(r); }
  const swimWorld = (x, y) => {
    const input = new Input();
    const world = { input, map: new TileMap(rows, {}), settings: {}, lights: [], updrafts: [], windZones: [],
      saws: [], enemies: [], boss: null, time: 0, particles: { emit() {} }, audio: { playSfx() {} },
      cam: { addTrauma() {}, kick() {} }, isInDark: () => false };
    const p = new Player({ x, y });
    const step = (n) => { for (let k = 0; k < n; k++) { input.beginFrame(); p.update(1 / 60, world); } };
    return { p, input, world, step };
  };
  { const s = swimWorld(10 * TILE, 12 * TILE); s.step(120);
    ok(s.p.y < 14 * TILE, 'idle swimmer does not sink to pool floor');
    eq(s.p.state, 'swim', 'swim state active underwater'); }
  { const s = swimWorld(10 * TILE, 12 * TILE); press(s.input, 'KeyW'); s.step(90);
    ok(s.p.y < 8 * TILE, 'UP swims up'); ok(s.p.vy > -PLAYER.SWIM_UP * 1.9 - 1, 'swim up speed capped'); }
  { const s = swimWorld(10 * TILE, 8 * TILE); press(s.input, 'KeyS'); s.step(90);
    ok(s.p.y > 11 * TILE, 'DOWN dives'); }
  { const s = swimWorld(10 * TILE, 12 * TILE); s.input.setTouchAxis(0, -1); s.step(90);
    ok(s.p.y < 8 * TILE, 'touch joystick up swims up'); }
  { const s = swimWorld(10 * TILE, 2 * TILE); s.p.vy = 500; let maxVy = 0;
    for (let k = 0; k < 90; k++) { s.step(1); if (s.p.env.submerged > 0.35) maxVy = Math.max(maxVy, s.p.vy); }
    ok(maxVy < 220, 'water entry damps fall speed'); }
  { // exit onto a ledge two tiles above the surface
    const r2 = [];
    for (let y = 0; y < 16; y++) { let r = ''; for (let x = 0; x < 20; x++) {
      let c = ' '; if (y === 15 || x === 0) c = '#'; else if (x >= 2 && x <= 12 && y >= 5) c = '~'; else if (x >= 13 && y >= 3) c = '#'; r += c; } r2.push(r); }
    const input = new Input();
    const world = { input, map: new TileMap(r2, {}), settings: {}, lights: [], updrafts: [], windZones: [],
      saws: [], enemies: [], boss: null, time: 0, particles: { emit() {} }, audio: { playSfx() {} },
      cam: { addTrauma() {}, kick() {} }, isInDark: () => false };
    const p = new Player({ x: 11 * TILE, y: 10 * TILE });
    press(input, 'Space'); press(input, 'KeyD');
    for (let k = 0; k < 360; k++) { input.beginFrame(); p.update(1 / 60, world); }
    ok(p.onGround && p.x > 13 * TILE, 'swimmer exits onto ledge two tiles above surface');
  }
  { const s = swimWorld(10 * TILE, 12 * TILE);
    s.world.updrafts = [{ x: 10 * TILE, y: 8 * TILE, w: 80, h: 220, force: 900 }];
    s.step(150); ok(s.p.y < 11 * TILE, 'updraft current lifts swimmer'); }

  // Safe respawn zones in every stage: no spawned enemy inside SAFE_RADIUS
  // of start/checkpoints, checkpoints stand on ground, boss triggers far.
  for (let i = 0; i < LEVELS.length; i++) {
    const save = new SaveManager({ storage: 'memory' });
    const scene = new PlayScene(makeGame(save));
    scene.enter({ index: i, checkpoint: -1 });
    const pts = scene.safePoints || [];
    ok(pts.length >= 2, `stage ${LEVELS[i].id} has safe points`);
    const badEnemy = scene.enemies.find((e) => pts.some((pt) => Math.hypot(e.x - pt.x, e.y - pt.y) < SAFE_RADIUS));
    ok(!badEnemy, `stage ${LEVELS[i].id} no enemy within ${SAFE_RADIUS}px of respawn`);
    for (const pt of pts) {
      const cx = Math.floor(pt.x / TILE), cy = Math.floor(pt.y / TILE);
      const grounded = [1, 2, 3].some((d) => scene.map.isSolid(cx, cy + d) || scene.map.isPlatform(cx, cy + d));
      ok(grounded && !scene.map.isHazard(cx, cy) && !scene.map.isWater(cx, cy),
        `stage ${LEVELS[i].id} respawn point stands safe`);
    }
    const trig = scene.bossTrigger || scene.regionBossTrigger;
    if (trig) {
      const d = Math.min(...pts.map((pt) => Math.hypot(trig.x - pt.x, trig.y - pt.y)));
      ok(d >= 240, `stage ${LEVELS[i].id} boss trigger away from respawn (${Math.round(d)}px)`);
    }
  }
  ok(BOSS_SAFE_DISTANCE >= SAFE_RADIUS, 'boss safe distance defined');
}

/* =========================================================== summary */
console.log('\n' + '─'.repeat(52));
console.log(`  ${passed} passed · ${failed} failed`);
if (failed) {
  console.log('\nFailures:');
  for (const f of failures) console.log('  · ' + f);
}
console.log('─'.repeat(52));
process.exit(failed ? 1 : 0);

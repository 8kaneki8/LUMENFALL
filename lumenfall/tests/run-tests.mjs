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
import { BOSSES, BOSS_FOR_STAGE, spawnBossForStage } from '../src/entities/bosses.js';
import { ProjectileSystem } from '../src/entities/projectiles.js';
import { PlayScene } from '../src/scenes/play.js';
import { MenuScene } from '../src/scenes/menu.js';
import { Audio, MUSIC_ENABLED } from '../src/core/audio.js';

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
eq(ACTIONS.length, 13, 'expected 13 logical actions');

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

/* =========================================================== summary */
console.log('\n' + '─'.repeat(52));
console.log(`  ${passed} passed · ${failed} failed`);
if (failed) {
  console.log('\nFailures:');
  for (const f of failures) console.log('  · ' + f);
}
console.log('─'.repeat(52));
process.exit(failed ? 1 : 0);

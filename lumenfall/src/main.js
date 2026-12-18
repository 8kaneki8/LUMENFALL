/**
 * LUMENFALL :: main.js
 * The application shell. It owns the canvas, the render scale, the fixed virtual
 * resolution (640x360), the master game loop, the scene manager and the boot
 * sequence.
 *
 * Everything else in the project is a self-contained module; this file is the
 * only place that knows how they are wired together, so the game can be embedded
 * or re-skinned without touching gameplay, art or audio code.
 *
 * It publishes the `game` service object that scenes consume:
 *   game.ctx · game.input · game.audio · game.save · game.settings
 *   game.levels · game.abilityInfo(id) · game.achievementInfo(id) · game.go(scene, params)
 */

import { Input } from './core/input.js';
import { Audio } from './core/audio.js';
import { SaveManager, ABILITY_BY_ID, ACHIEVEMENT_BY_ID } from './core/save.js';
import { LEVELS } from './world/levels.js';
import { PlayScene } from './scenes/play.js';
import { MenuScene } from './scenes/menu.js';
import * as bestiaryData from './entities/bestiary-data.js';
import * as regionsData from './world/regions.js';
import * as abilitiesData from './core/abilities.js';
import { Wipe, text, UI } from './ui/ui.js';
import { MobileControls } from './ui/mobile-controls.js';

/* -------------------------------------------------------------- constants */
const VW = 640;
const VH = 360;
/** Longest frame step we will feed the simulation (guards tab-switch spikes). */
const MAX_DT = 1 / 20;
const DPR_CAP = 2;

/* ----------------------------------------------------------- dom handles */
const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d', { alpha: false });
const bootEl = document.getElementById('boot');
const bootBar = document.getElementById('bootBar');
const bootStatus = document.getElementById('bootStatus');
const bootStart = document.getElementById('bootStart');

/* -------------------------------------------------------------- services */
const input = new Input();
const audio = new Audio();
const save = new SaveManager();

const wipe = new Wipe();

/** The shared service object handed to every scene. */
const game = {
  canvas,
  ctx,
  input,
  audio,
  save,
  levels: LEVELS,
  // Menu data modules injected statically (bestiary / regions / abilities)
  // so skills, bestiary and the world map never depend on a lazy fetch.
  externalData: { bestiary: bestiaryData, regions: regionsData, abilities: abilitiesData },
  /** Always-fresh reference (survives profile wipes that replace the object). */
  get settings() { return save.settings; },
  abilityInfo: (id) => ABILITY_BY_ID[id] || null,
  achievementInfo: (id) => ACHIEVEMENT_BY_ID[id] || null,
  go: (name, params) => go(name, params),
};

/* ------------------------------------------------------- scene management */
const mobileControls = new MobileControls(game);

const scenes = {
  play: new PlayScene(game),
  menu: new MenuScene(game),
};

let currentName = null;
let current = null;
let transitioning = false;

/**
 * Switch scenes with a full-screen wipe. The outgoing scene is torn down while
 * the screen is covered, so no half-updated state is ever visible.
 */
function go(name, params = {}) {
  if (!scenes[name]) { console.warn('[lumenfall] unknown scene:', name); return; }
  if (transitioning) return;
  transitioning = true;
  wipe.out(0.28, () => {
    if (current && typeof current.exit === 'function') current.exit();
    currentName = name;
    current = scenes[name];
    if (current && typeof current.enter === 'function') current.enter(params);
    wipe.in(0.34);
    transitioning = false;
  });
}

/* -------------------------------------------------------------- viewport */
const view = { k: 1, scale: 1, dpr: 1, cssW: VW, cssH: VH };

function resize() {
  const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
  const availW = Math.max(320, window.innerWidth);
  const availH = Math.max(180, window.innerHeight);

  // Fit the 16:9 virtual canvas, snapping to half-steps so edges stay crisp.
  let s = Math.min(availW / VW, availH / VH);
  if (s >= 1) s = Math.floor(s * 2) / 2;
  else s = Math.max(s, 0.25);

  const cssW = Math.round(VW * s);
  const cssH = Math.round(VH * s);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);

  // Pin the canvas to the centre of the *visible* viewport. Doing this in JS
  // (against innerWidth/innerHeight) instead of CSS avoids the game being
  // pushed toward the top of the screen on browsers whose layout viewport is
  // taller than what the user can actually see (mobile toolbars, old engines).
  canvas.style.position = 'fixed';
  canvas.style.left = Math.round(Math.max(0, (availW - cssW) / 2)) + 'px';
  canvas.style.top = Math.round(Math.max(0, (availH - cssH) / 2)) + 'px';

  view.k = canvas.width / VW;
  view.scale = s;
  view.dpr = dpr;
  view.cssW = cssW;
  view.cssH = cssH;
}

/* ------------------------------------------------------------- audio glue */
function applyAudioSettings() {
  const s = save.settings;
  audio.setVolume('master', s.master);
  audio.setVolume('music', s.music);
  audio.setVolume('sfx', s.sfx);
  audio.setVolume('ambient', s.ambient);
}

function applyBindings() {
  try { input.applyBindings(save.settings.bindings); } catch { /* keep defaults */ }
}

/* ----------------------------------------------------------------- loop */
let running = false;
let last = 0;
let fpsAccum = 0;
let fpsFrames = 0;
let fpsValue = 0;

const runtimeErrors = new Map();
let runtimeErrorPanel = null;

function reportRuntimeError(error, phase) {
  const err = error instanceof Error ? error : new Error(String(error));
  const key = `${phase}:${err.message}`;
  const entry = runtimeErrors.get(key) || { count: 0, first: Date.now(), stack: err.stack || String(err) };
  entry.count++;
  runtimeErrors.set(key, entry);
  // Log only the first occurrence and sparse repeats; never flood the console.
  if (entry.count === 1 || entry.count === 10 || entry.count === 50) {
    console.error(`[lumenfall] ${phase} failed (occurrence ${entry.count})`, err);
  }
  if (!runtimeErrorPanel) {
    runtimeErrorPanel = document.createElement('pre');
    runtimeErrorPanel.setAttribute('role', 'alert');
    runtimeErrorPanel.style.cssText = 'position:fixed;z-index:100;left:12px;right:12px;bottom:12px;max-height:38vh;overflow:auto;margin:0;padding:12px 14px;border:1px solid #8a4650;border-radius:8px;background:rgba(24,8,16,.94);color:#ffd7dc;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;pointer-events:auto';
    document.body.appendChild(runtimeErrorPanel);
  }
  runtimeErrorPanel.textContent = `LUMENFALL runtime warning · ${phase}\n${err.message}\nOccurrences: ${entry.count}\n\n${entry.stack}`;
}

function drawRuntimeFallback() {
  try {
    ctx.setTransform(view.k, 0, 0, view.k, 0, 0);
    ctx.fillStyle = '#090812';
    ctx.fillRect(0, 0, VW, VH);
    ctx.fillStyle = '#ffb3b3';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('A runtime error occurred', VW / 2, VH / 2 - 8);
    ctx.font = '11px monospace';
    ctx.fillText('See the diagnostic panel for details', VW / 2, VH / 2 + 16);
  } catch (fallbackError) {
    console.error('[lumenfall] fallback renderer failed', fallbackError);
  }
}

function frame(now) {
  if (!running) return;
  let dt = (now - last) / 1000;
  last = now;
  if (!(dt > 0)) dt = 0;
  if (dt > MAX_DT) dt = MAX_DT;

  try {
    // One input snapshot per frame: edge queries stay valid for this whole tick.
    input.beginFrame();
    if (current && typeof current.update === 'function') current.update(dt);
    mobileControls.update(currentName, current);
    wipe.update(dt);
    save.update(dt);
    tickFps(dt);
  } catch (error) {
    reportRuntimeError(error, 'update');
  }

  try {
    render();
  } catch (error) {
    reportRuntimeError(error, 'render');
    drawRuntimeFallback();
  } finally {
    // A recoverable frame error must never silently kill the animation loop.
    if (running) requestAnimationFrame(frame);
  }
}

function render() {
  ctx.setTransform(view.k, 0, 0, view.k, 0, 0);
  ctx.imageSmoothingEnabled = true;
  if (current && typeof current.draw === 'function') {
    current.draw(ctx);
  } else {
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
  }
  wipe.draw(ctx, VW, VH);

  if (save.settings.showFps) {
    text(ctx, `${fpsValue.toFixed(0)} FPS`, VW - 6, 8, {
      size: 8, align: 'right', color: UI.faint, font: UI.mono, weight: 700, alpha: 0.85,
    });
  }
}

function tickFps(dt) {
  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.4) { fpsValue = fpsFrames / fpsAccum; fpsAccum = 0; fpsFrames = 0; }
}

/* ----------------------------------------------------------------- boot */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot() {
  const steps = [
    { pct: 12, label: 'جارٍ إشعال السماء…' },
    { pct: 38, label: 'جارٍ قراءة الأصداء…' },
    { pct: 62, label: 'جارٍ إيقاظ الجمرة…' },
    { pct: 84, label: 'جارٍ ضبط الأجراس…' },
    { pct: 100, label: 'جاهز.' },
  ];

  resize();
  input.init(window);

  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (bootStatus) bootStatus.textContent = st.label;
    if (bootBar) bootBar.style.width = st.pct + '%';

    if (i === 1) {
      // Real work is folded into the progress rather than faked.
      save.load();
      // Grant skill points owed by lifetime progress exactly once.
      save.awardProgressSkillPoints();
      applyBindings();
      game.settings.bindings; // touch to keep the reference warm
    }
    if (i === 3) {
      // Pre-warm the menu backdrop so the first frame is never a hitch.
      if (scenes.menu && typeof scenes.menu.prewarm === 'function') scenes.menu.prewarm();
    }
    await sleep(150);
  }

  if (bootStart) {
    bootStart.classList.add('show');
    bootStart.focus({ preventScroll: true });
  }
  if (bootStatus) bootStatus.textContent = 'اضغط «أشعل الجمرة» للبدء';
}

let started = false;

async function ignite() {
  if (started) return;
  started = true;

  await audio.unlock();
  applyAudioSettings();

  if (bootEl) bootEl.classList.add('gone');

  running = true;
  last = performance.now();
  requestAnimationFrame(frame);

  // If a run is in progress, land on the menu with Continue highlighted.
  go('menu', { screen: 'main' });
}

/* ------------------------------------------------------------- listeners */
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));

window.addEventListener('keydown', (e) => {
  if (!started && (e.code === 'Enter' || e.code === 'Space')) { e.preventDefault(); ignite(); }
});
if (bootStart) bootStart.addEventListener('click', ignite);
canvas.addEventListener('pointerdown', () => {
  canvas.focus({ preventScroll: true });
  // A stray browser-suspended context is nudged back to life on any interaction.
  if (started && audio.suspended) audio.resume();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.suspend();
  } else {
    if (started) { last = performance.now(); audio.resume(); }
  }
});

/* ------------------------------------------------------------------ start */
resize();
boot().catch((err) => {
  console.error('[lumenfall] boot failed', err);
  if (bootEl && !bootEl.classList.contains('gone')) {
    bootEl.innerHTML = '<div class="fatal">LUMENFALL could not start.\n\n' +
      String(err && err.message ? err.message : err) + '</div>';
  }
});

// Expose a tiny debug handle (harmless in production, useful in QA).
window.LUMENFALL = { game, scenes, mobileControls, get scene() { return currentName; }, view };

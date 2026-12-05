/**
 * LUMENFALL :: scenes/menu.js
 * Every non-gameplay screen lives here: the main menu, the level-select map,
 * settings, audio, controls (with live rebinding), achievements, credits, the
 * cinematic intro and the finale victory screen.
 *
 * The scene is a small screen router. Each screen contributes a list of rows to
 * a single shared NavList, so navigation feel — easing, sound, caret motion —
 * is identical everywhere. The backdrop is a live parallax biome that shifts to
 * match the highlighted stage, so the menus are never a static image.
 */

import {
  clamp, clamp01, formatTime, padNum, TAU, easeOutCubic, damp,
} from '../core/util.js';
import {
  UI, text, panel, bar, title, NavList, Wipe, emberMote,
} from '../ui/ui.js';
import { Backdrop, getBiome } from '../render/parallax.js';
import { LEVELS, getLevelById } from '../world/levels.js';
import { ACHIEVEMENTS } from '../core/save.js';
import { ACTIONS, HUMAN_KEY } from '../core/input.js';
import { Particles } from '../core/particles.js';

const VW = 640;
const VH = 360;

/** Cinematic intro cards, in order. */
const INTRO_CARDS = [
  { at: 0.0,  dur: 2.8, kicker: 'AURELIA',        a: 'The sky was a lantern.',      b: 'Then someone put it out.' },
  { at: 3.0,  dur: 2.8, kicker: 'THE LAST EMBER', a: 'One spark still breathes',    b: 'in the ruins of the light.' },
  { at: 6.0,  dur: 2.6, kicker: '',               a: 'Carry it.',                   b: '' },
];
const INTRO_TITLE_AT = 8.8;
const INTRO_END = 11.4;

const CREDIT_LINES = [
  { t: 'LUMENFALL', s: 'Echoes of Aurelia' },
  { t: '', s: '' },
  { t: 'A complete, procedurally-authored 2D', s: 'light-management action platformer.' },
  { t: '', s: '' },
  { t: 'Design · Code · Art · Sound', s: 'Built from scratch with zero third-party assets:' },
  { t: 'every sprite is vector-drawn at runtime', s: 'and every note is synthesised in the browser.' },
  { t: '', s: '' },
  { t: 'Lead Game Design', s: 'The Lumenfall Studio' },
  { t: 'Gameplay & Systems', s: 'Vanilla ES modules · HTML5 Canvas' },
  { t: 'Art Direction', s: 'Procedural vector renderer' },
  { t: 'Audio Direction', s: 'Adaptive WebAudio synthesis' },
  { t: 'QA & Optimisation', s: 'Node test harness + runtime smoke tests' },
  { t: '', s: '' },
  { t: 'Thank you for carrying the Ember.', s: '' },
];

export class MenuScene {
  constructor(game) {
    this.game = game;
    this.ctx = game.ctx;
    this.input = game.input;
    this.audio = game.audio;
    this.save = game.save;

    this.t = 0;
    this.screen = 'main';

    this.biomeId = 'spire';
    this.backdrop = new Backdrop(this.biomeId, { seed: 90210, worldWidth: 5200 });
    this.bgCam = { x: 0, y: 0, zoom: 1, viewW: VW, viewH: VH };
    this.bgFade = 1;
    this.particles = new Particles();
    this.screenCam = { visibleRect: (pad = 0) => ({ x: -pad, y: -pad, w: VW + pad * 2, h: VH + pad * 2 }) };

    this.nav = new NavList({
      x: 196, y: 150, w: 248, rowH: 22, gap: 3,
      onMove: (row) => this._onRowFocus(row),
    });

    this.wipe = new Wipe();       // in-scene transitions
    this.capture = null;          // { action } while awaiting a new key
    this.toast = null;
    this.intro = null;            // cinematic state
    this.creditsScroll = 0;
    this.lastScreen = 'main';
  }

  /** Called once by the boot sequence to avoid a first-frame hitch. */
  prewarm() {
    this.backdrop.update(1 / 60, this.bgCam);
  }

  /* ================================================================== enter */
  enter(params = {}) {
    const screen = params.screen || 'main';
    this.audio.playTheme('menu', { fade: 0.7 });
    this.audio.setIntensity(0.35);
    this.audio.stopAmbience();
    this._setScreen(screen);
    this.t = 0;
    this.bgFade = 1;
  }

  exit() { /* menu music is swapped by the incoming scene */ }

  /* ================================================================ screen */
  _setScreen(name) {
    this.lastScreen = this.screen;
    this.screen = name;
    this.creditsScroll = 0;

    if (name === 'map') this._setBiome(LEVELS[0].biome);
    else if (name === 'achievements') this._setBiome('glow');
    else if (name === 'credits') this._setBiome('tower');
    else if (name === 'victory') this._setBiome('spire');
    else this._setBiome('spire');

    this._layout();
    this._buildRows();
  }

  _goto(name) {
    if (name === this.screen) return;
    this.audio.playSfx('ui_click', { vol: 0.55 });
    this._setScreen(name);
  }

  _layout() {
    const n = this.nav;
    switch (this.screen) {
      case 'main': n.x = 176; n.w = 288; n.y = 132; n.rowH = 24; n.gap = 4; break;
      case 'map': n.x = 96; n.w = 288; n.y = 104; n.rowH = 24; n.gap = 4; break;
      case 'settings': n.x = 150; n.w = 340; n.y = 86; n.rowH = 20; n.gap = 2; break;
      case 'audio': n.x = 150; n.w = 340; n.y = 140; n.rowH = 24; n.gap = 4; break;
      case 'mobile': n.x = 116; n.w = 408; n.y = 64; n.rowH = 21; n.gap = 2; break;
      case 'controls': n.x = 130; n.w = 380; n.y = 56; n.rowH = 18; n.gap = 1; break;
      case 'achievements': n.x = 96; n.w = 300; n.y = 96; n.rowH = 20; n.gap = 2; break;
      case 'victory': n.x = 200; n.w = 240; n.y = 226; n.rowH = 24; n.gap = 3; break;
      default: n.x = 196; n.w = 248; n.y = 150; n.rowH = 24; n.gap = 3; break;
    }
  }

  _buildRows() {
    let rows;
    switch (this.screen) {
      case 'main': rows = this._mainRows(); break;
      case 'map': rows = this._mapRows(); break;
      case 'settings': rows = this._settingsRows(); break;
      case 'audio': rows = this._audioRows(); break;
      case 'mobile': rows = this._mobileRows(); break;
      case 'controls': rows = this._controlsRows(); break;
      case 'achievements': rows = this._achievementRows(); break;
      case 'victory': rows = this._victoryRows(); break;
      default: rows = [{ label: 'Back', onConfirm: () => this._goto('main') }];
    }
    this.nav.setRows(rows, false);
    this._onRowFocus(this.nav.current);
  }

  /* ----------------------------------------------------------------- rows */
  _backRow(to = 'main', label = 'Back') {
    return { label, onConfirm: () => this._goto(to) };
  }

  _mainRows() {
    const p = this.save.progress;
    const ck = p.checkpoint;
    const rows = [];

    rows.push({ label: 'New Game', big: true, onConfirm: () => this._newGame() });

    const contValue = ck ? (getLevelById(ck.stageId) ? `Stage ${getLevelById(ck.stageId).index + 1}` : 'Resume') : 'None';
    rows.push({
      label: 'Continue',
      disabled: !this.save.hasContinue(),
      value: contValue,
      onConfirm: () => this._continue(),
    });

    rows.push({ label: 'Level Select', value: `${p.clearedStages.length}/${LEVELS.length}`, onConfirm: () => this._goto('map') });
    rows.push({ label: 'Achievements', value: `${this.save.earnedCount()}/${ACHIEVEMENTS.length}`, onConfirm: () => this._goto('achievements') });
    rows.push({ label: 'Settings', onConfirm: () => this._goto('settings') });
    rows.push({ label: 'Credits', onConfirm: () => this._goto('credits') });
    return rows;
  }

  _mapRows() {
    const rows = LEVELS.map((l, i) => {
      const unlocked = this.save.isStageUnlocked(i);
      const cleared = this.save.progress.clearedStages.includes(l.id);
      const best = this.save.progress.bestTime[l.id];
      const value = !unlocked ? 'LOCKED' : cleared ? (best ? formatTime(best) : 'CLEARED') : '—';
      return {
        label: `${padNum(i + 1, 2)}   ${l.name}`,
        value,
        hint: unlocked ? l.subtitle : null,
        disabled: !unlocked,
        _stage: i,
        onConfirm: () => { if (unlocked) this._launch(i, -1); },
      };
    });
    rows.push(this._backRow('main'));
    return rows;
  }

  _settingsRows() {
    const self = this;
    return [
      this._numRow('Screen Shake', 'shake', 0.1),
      this._toggleRow('Flashes', 'flashes'),
      this._toggleRow('Damage Numbers', 'damageNumbers'),
      this._toggleRow('Scanlines', 'scanlines'),
      this._enumRow('Bloom Quality', 'bloomQuality', ['Off', 'Low', 'Full']),
      this._toggleRow('Assist Mode', 'assistMode'),
      this._enumRow('Difficulty', 'difficulty', ['Story', 'Normal', 'Hard']),
      this._toggleRow('Aim Assist', 'aimAssist'),
      { label: 'Dodge Window', get value() { return `${Math.round(self.save.settings.dodgeWindow * 100)}%`; }, onLeft: () => this._adjustDodgeWindow(-0.1), onRight: () => this._adjustDodgeWindow(0.1) },
      this._toggleRow('Reduced Flashes', 'reducedFlashes'),
      this._toggleRow('Show FPS', 'showFps'),
      { label: 'Mobile Controls  ▸', onConfirm: () => this._goto('mobile') },
      { label: 'Fullscreen', value: '⤢', onConfirm: () => this._toggleFullscreen() },
      { label: 'Audio Settings  ▸', onConfirm: () => this._goto('audio') },
      { label: 'Controls  ▸', onConfirm: () => this._goto('controls') },
      this._backRow('main'),
    ];
  }

  _mobileRows() {
    return [
      this._toggleRow('Enable Touch Controls', 'mobileControls'),
      this._enumRow('Button Size', 'mobileButtonSize', ['Small', 'Medium', 'Large']),
      this._numRow('Button Opacity', 'mobileOpacity', 0.05),
      this._numRow('Joystick Sensitivity', 'joystickSensitivity', 0.1),
      this._toggleRow('Left-handed Layout', 'mobileLeftHanded'),
      this._toggleRow('Customize Button Positions', 'mobileCustomize'),
      this._toggleRow('Hide When Gamepad Connected', 'hideTouchWithGamepad'),
      this._backRow('settings'),
    ];
  }

  _audioRows() {
    return [
      this._numRow('Master Volume', 'master', 0.1),
      this._numRow('Music', 'music', 0.1),
      this._numRow('Sound Effects', 'sfx', 0.1),
      this._numRow('Ambience', 'ambient', 0.1),
      { label: 'Test Tone', onConfirm: () => { this.audio.playSfx('unlock', { vol: 0.9 }); } },
      this._backRow('settings'),
    ];
  }

  _controlsRows() {
    const rows = ACTIONS.map((a) => ({
      label: a === 'DASH' ? 'DASH (unlock in later stages)' : a === 'ATTACK' ? 'ATTACK (mouse / keyboard)' : a,
      value: HUMAN_KEY(this.input.bindings[a][0]),
      hint: this.input.bindings[a].map(HUMAN_KEY).join('  /  '),
      onConfirm: () => this._beginCapture(a),
    }));
    rows.push({
      label: 'Reset to Defaults',
      onConfirm: () => {
        this.input.resetBindings();
        this._persistBindings();
        this.audio.playSfx('ui_click', { vol: 0.7 });
        this._toast('Bindings reset');
        this._buildRows();
      },
    });
    rows.push({ label: 'Back', onConfirm: () => { this._persistBindings(); this._goto('settings'); } });
    return rows;
  }

  _achievementRows() {
    const rows = ACHIEVEMENTS.map((ach) => {
      const earned = this.save.isEarned(ach.id);
      const hidden = ach.hidden && !earned;
      return {
        label: hidden ? '???' : ach.name,
        value: earned ? '✓' : '—',
        hint: hidden ? 'Hidden achievement' : ach.desc,
        _ach: ach,
        onConfirm: () => { if (earned) this.audio.playSfx('achievement', { vol: 0.5 }); else this.audio.playSfx('ui_error', { vol: 0.4 }); },
      };
    });
    rows.push(this._backRow('main'));
    return rows;
  }

  _victoryRows() {
    return [
      { label: 'Free Play', onConfirm: () => this._goto('map') },
      { label: 'Achievements', onConfirm: () => this._goto('achievements') },
      { label: 'Credits', onConfirm: () => this._goto('credits') },
      { label: 'Return to Menu', onConfirm: () => this._goto('main') },
    ];
  }

  /* ------------------------------------------------------------- row kinds */
  _numRow(label, key, step = 0.1) {
    const self = this;
    return {
      label,
      get value() { return String(Math.round(self.save.settings[key] * 100)); },
      onLeft() { self._nudge(key, -step); },
      onRight() { self._nudge(key, step); },
    };
  }

  _toggleRow(label, key) {
    const self = this;
    return {
      label,
      get value() { return self.save.settings[key] ? 'On' : 'Off'; },
      onLeft() { self._toggleVal(key); },
      onRight() { self._toggleVal(key); },
      onConfirm() { self._toggleVal(key); },
    };
  }

  _enumRow(label, key, options) {
    const self = this;
    return {
      label,
      get value() { return options[clamp(Math.round(self.save.settings[key]), 0, options.length - 1)]; },
      onLeft() { self._cycle(key, -1, options.length); },
      onRight() { self._cycle(key, 1, options.length); },
    };
  }

  _adjustDodgeWindow(d) {
    const v = clamp(Math.round((this.save.settings.dodgeWindow + d) * 10) / 10, 0.5, 1.5);
    this.save.setSetting('dodgeWindow', v);
    this.audio.playSfx('ui_move', { vol: 0.35, throttle: 45 });
  }

  _nudge(key, d) {
    const v = clamp(Math.round((this.save.settings[key] + d) * 100) / 100, 0, 1);
    this.save.setSetting(key, v);
    if (key === 'music' || key === 'sfx' || key === 'ambient' || key === 'master') this.audio.setVolume(key, v);
    if (key === 'shake') this.audio.playSfx('hit', { vol: 0.4 });
    else this.audio.playSfx('ui_move', { vol: 0.35, throttle: 45 });
  }

  _toggleVal(key) {
    this.save.setSetting(key, !this.save.settings[key]);
    this.audio.playSfx('ui_move', { vol: 0.5 });
    if (key === 'assistMode') this._toast(this.save.settings.assistMode ? 'Assist Mode on' : 'Assist Mode off');
  }

  _cycle(key, d, n) {
    const v = ((Math.round(this.save.settings[key]) + d) % n + n) % n;
    this.save.setSetting(key, v);
    this.audio.playSfx('ui_move', { vol: 0.5 });
  }

  _toggleFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        const req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) req.call(el);
        this.save.setSetting('fullscreen', true);
      } else {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) exit.call(document);
        this.save.setSetting('fullscreen', false);
      }
      this.audio.playSfx('ui_click', { vol: 0.6 });
    } catch {
      this._toast('Fullscreen unavailable');
    }
  }

  /* ------------------------------------------------------------- bindings */
  _beginCapture(action) {
    this.capture = { action };
    this.audio.playSfx('ui_click', { vol: 0.6 });
    this.input.beginCapture(action, (code, act, cancelled) => {
      if (!cancelled && code) {
        this.input.bindings[act] = [code];
        this._persistBindings();
        this.audio.playSfx('ui_click', { vol: 0.7 });
        this._toast(`${act} → ${HUMAN_KEY(code)}`);
      }
      this.capture = null;
      this._buildRows();
    });
  }

  _persistBindings() {
    this.save.setSetting('bindings', this.input.serialise());
  }

  /* ---------------------------------------------------------------- launch */
  _newGame() {
    this.save.clearCheckpoint();
    this._startIntro();
  }

  _continue() {
    const ck = this.save.progress.checkpoint;
    if (!ck) { this.audio.playSfx('ui_error', { vol: 0.5 }); this._toast('No checkpoint to continue'); return; }
    const lvl = getLevelById(ck.stageId);
    this._launch(lvl ? lvl.index : 0, ck.index);
  }

  _launch(index, checkpoint) {
    this.game.go('play', { index, checkpoint });
  }

  _startIntro() {
    this.intro = { t: 0 };
    this._setScreen('intro');
    this.audio.playTheme('intro', { fade: 0.8 });
  }

  /* ---------------------------------------------------------------- toast */
  _toast(txt) { this.toast = { text: txt, t: 0, dur: 2.2 }; }

  /* ================================================================= update */
  update(dt) {
    this.t += dt;

    // Backdrop drift + ambient weather.
    this.bgCam.x = this.t * 11;
    this.bgCam.y = Math.sin(this.t * 0.12) * 10;
    this.backdrop.update(dt, this.bgCam);
    this.particles.ambientTick(dt, getBiome(this.biomeId), this.screenCam);
    this.particles.update(dt);
    this.bgFade = damp(this.bgFade, 0, 3.2, dt);
    if (this.toast) { this.toast.t += dt; if (this.toast.t > this.toast.dur) this.toast = null; }
    this.wipe.update(dt);

    if (this.screen === 'intro') { this._updateIntro(dt); return; }
    if (this.screen === 'credits') { this._updateCredits(dt); return; }

    // While awaiting a rebind the list is frozen; the DOM key handler owns input.
    if (this.capture) return;

    const before = this.nav.index;
    const out = this.nav.update(this.input);
    if (this.nav.index !== before) this.audio.playSfx('ui_move', { vol: 0.4, throttle: 40 });

    if (out.confirm && typeof out.confirm.onConfirm === 'function') {
      this.audio.playSfx('ui_click', { vol: 0.6 });
      out.confirm.onConfirm();
    }

    if (out.cancel) {
      this.audio.playSfx('ui_back', { vol: 0.55 });
      if (this.screen === 'main') { /* no-op root */ }
      else if (this.screen === 'settings' || this.screen === 'audio') this._goto('main');
      else if (this.screen === 'mobile') this._goto('settings');
      else if (this.screen === 'controls' || this.screen === 'mobile') { this._persistBindings(); this._goto('settings'); }
      else this._goto('main');
    }
  }

  _updateIntro(dt) {
    this.intro.t += dt;
    const it = this.intro.t;

    const skip = it > 0.9 && (
      this.input.justPressed('CONFIRM') || this.input.justPressed('JUMP') ||
      this.input.justPressed('CANCEL') || this.input.justPressed('ATTACK') ||
      this.input.justPressed('PAUSE')
    );
    if (skip || it >= INTRO_END) this._launch(0, -1);
  }

  _updateCredits(dt) {
    this.creditsScroll += dt * 18;
    if (this.input.justPressed('CANCEL') || this.input.justPressed('CONFIRM') ||
        this.input.justPressed('JUMP') || this.input.justPressed('PAUSE')) {
      this.audio.playSfx('ui_back', { vol: 0.5 });
      this._goto(this.lastScreen === 'victory' ? 'victory' : 'main');
    }
  }

  /* ------------------------------------------------------------ focus hook */
  _onRowFocus(row) {
    if (!row) return;
    if (this.screen === 'map' && row._stage != null) this._setBiome(LEVELS[row._stage].biome);
  }

  _setBiome(id) {
    if (id === this.biomeId) return;
    this.biomeId = id;
    this.backdrop = new Backdrop(id, { seed: 90210 + id.length * 1317, worldWidth: 5200 });
    this.bgFade = 1;
  }

  /* =================================================================== draw */
  draw(ctx) {
    ctx.save();
    ctx.clearRect(0, 0, VW, VH);

    this.backdrop.draw(ctx, this.bgCam, VW, VH);
    this.backdrop.drawBack(ctx, this.bgCam, VW, VH);
    this.backdrop.drawWeather(ctx, this.bgCam, VW, VH);

    // Depth grade so text always reads.
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, 'rgba(4,5,11,0.72)');
    g.addColorStop(0.42, 'rgba(4,5,11,0.30)');
    g.addColorStop(1, 'rgba(4,5,11,0.86)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);

    this.particles.draw(ctx, null);
    this.backdrop.drawGrade(ctx, VW, VH, 0.12);

    if (this.bgFade > 0.003) {
      ctx.save();
      ctx.globalAlpha = clamp01(this.bgFade) * 0.9;
      ctx.fillStyle = '#05060c';
      ctx.fillRect(0, 0, VW, VH);
      ctx.restore();
    }

    switch (this.screen) {
      case 'main': this._drawMain(ctx); break;
      case 'map': this._drawMap(ctx); break;
      case 'settings': this._drawStandard(ctx, 'SETTINGS', 'Gameplay, display and accessibility'); break;
      case 'audio': this._drawStandard(ctx, 'AUDIO', 'Balance the mix'); this._drawAudioGuides(ctx); break;
      case 'mobile': this._drawStandard(ctx, 'MOBILE CONTROLS', 'Touch layout · responsiveness · accessibility'); break;
      case 'controls': this._drawControls(ctx); break;
      case 'achievements': this._drawAchievements(ctx); break;
      case 'credits': this._drawCredits(ctx); break;
      case 'victory': this._drawVictory(ctx); break;
      case 'intro': this._drawIntro(ctx); break;
      default: break;
    }

    this._drawToast(ctx);
    this._drawFooter(ctx);
    this.wipe.draw(ctx, VW, VH);
    ctx.restore();
  }

  /* ---------------------------------------------------------------- main */
  _drawMain(ctx) {
    // Title lockup.
    const bob = Math.sin(this.t * 1.1) * 2;
    text(ctx, 'LUMENFALL', VW / 2, 62 + bob, {
      size: 44, align: 'center', color: '#fff6dd', weight: 300, letter: 15,
      glow: 22, glowColor: UI.ember,
    });
    text(ctx, 'ECHOES OF AURELIA', VW / 2, 92 + bob, {
      size: 9.5, align: 'center', color: UI.dim, weight: 600, letter: 5.5,
    });

    // Ember divider.
    ctx.save();
    ctx.globalAlpha = 0.7;
    const lg = ctx.createLinearGradient(VW / 2 - 120, 0, VW / 2 + 120, 0);
    lg.addColorStop(0, 'rgba(255,179,71,0)');
    lg.addColorStop(0.5, 'rgba(255,179,71,0.9)');
    lg.addColorStop(1, 'rgba(255,179,71,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(VW / 2 - 120, 104, 240, 1.4);
    ctx.restore();

    this.nav.draw(ctx, this.t);

    // Flanking ember motes for atmosphere.
    for (let i = 0; i < 7; i++) {
      emberMote(ctx, 54 + Math.sin(this.t * 0.6 + i) * 10, 130 + i * 26 + Math.sin(this.t + i * 2) * 6, this.t, i);
      emberMote(ctx, VW - 54 + Math.cos(this.t * 0.5 + i) * 10, 130 + i * 26 + Math.cos(this.t + i * 2) * 6, this.t, i + 9);
    }

    // Progress strip along the bottom.
    const p = this.save.progress;
    text(ctx, `MOTES  ${p.motes}`, 24, VH - 34, { size: 9, color: UI.dim, letter: 1.6, weight: 700, font: UI.mono });
    text(ctx, `DEATHS  ${p.deaths}`, 24, VH - 22, { size: 9, color: UI.faint, letter: 1.6, weight: 700, font: UI.mono });
    const frac = p.clearedStages.length / LEVELS.length;
    bar(ctx, VW - 164, VH - 30, 140, 4, frac, { fill: UI.ember, glow: 5, track: 'rgba(255,255,255,0.10)' });
    text(ctx, `JOURNEY  ${Math.round(frac * 100)}%`, VW - 24, VH - 40, {
      size: 8.5, align: 'right', color: UI.dim, letter: 1.6, weight: 700, font: UI.mono,
    });
  }

  /* ----------------------------------------------------------------- map */
  _drawMap(ctx) {
    title(ctx, 'LEVEL SELECT', VW / 2, 44, { size: 22, sub: 'Chase a faster sky' });
    this.nav.draw(ctx, this.t);

    // Stage detail card on the right.
    const stage = this.nav.current && this.nav.current._stage != null
      ? LEVELS[this.nav.current._stage]
      : null;
    this._drawStageCard(ctx, stage);
  }

  _drawStageCard(ctx, stage) {
    const x = 396, y = 104, w = 210, h = 176;
    panel(ctx, x, y, w, h, { r: 10, fill: 'rgba(7,10,19,0.72)', border: 'rgba(159,243,255,0.16)', wash: 'rgba(159,243,255,0.06)' });

    if (!stage) {
      text(ctx, 'Select a stage', x + w / 2, y + h / 2, { size: 11, align: 'center', color: UI.faint });
      return;
    }
    const cleared = this.save.progress.clearedStages.includes(stage.id);
    const best = this.save.progress.bestTime[stage.id];
    const idx = stage.index;

    text(ctx, `STAGE ${idx + 1}`, x + 16, y + 20, { size: 8, color: UI.faint, letter: 2.4, weight: 700 });
    text(ctx, stage.name, x + 16, y + 38, { size: 15, color: '#fff6dd', weight: 700 });
    text(ctx, stage.subtitle, x + 16, y + 54, { size: 9, color: UI.dim, weight: 500 });

    // Mini biome emblem: layered arcs tinted by the biome palette.
    const biome = getBiome(stage.biome);
    ctx.save();
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < 3; i++) {
      const rr = 60 - i * 15;
      ctx.beginPath();
      ctx.arc(x + w - 54, y + 66, rr, Math.PI, TAU);
      ctx.fillStyle = biome.sky[Math.min(biome.sky.length - 1, i + 1)];
      ctx.globalAlpha = 0.5 - i * 0.1;
      ctx.fill();
    }
    ctx.restore();

    const boon = stage.ability ? this.game.abilityInfo(stage.ability) : null;
    const rows = [
      ['Par Time', formatTime(stage.parMs)],
      ['Motes', String(stage.targetMotes)],
      ['Secrets', String(stage.secrets || 0)],
      ['Boon', boon ? boon.name : '—'],
      ['Best', cleared ? (best ? formatTime(best) : 'Cleared') : '—'],
    ];
    let ry = y + 104;
    for (const [k, v] of rows) {
      text(ctx, k, x + 16, ry, { size: 10, color: UI.dim, weight: 600 });
      text(ctx, v, x + w - 16, ry, { size: 10.5, align: 'right', color: UI.text, weight: 700, font: UI.mono });
      ry += 15;
    }

    if (this.save.isStageUnlocked(idx)) {
      const blink = 0.5 + 0.5 * Math.sin(this.t * 3);
      text(ctx, 'CONFIRM to enter', x + w / 2, y + h - 12, {
        size: 8.5, align: 'center', color: UI.ember, letter: 1.8, weight: 700, alpha: blink,
      });
    } else {
      text(ctx, 'LOCKED — clear the prior stage', x + w / 2, y + h - 12, {
        size: 8.5, align: 'center', color: UI.danger, letter: 1.2, weight: 700,
      });
    }
  }

  /* ------------------------------------------------------------ standard */
  _drawStandard(ctx, titleStr, sub) {
    title(ctx, titleStr, VW / 2, 46, { size: 22, sub });
    this.nav.draw(ctx, this.t);
  }

  _drawAudioGuides(ctx) {
    // Level meters behind the audio rows give instant feedback while sliding.
    const s = this.save.settings;
    const keys = ['master', 'sfx', 'ambient'];
    for (let i = 0; i < keys.length; i++) {
      const y = this.nav.y + i * (this.nav.rowH + this.nav.gap) + this.nav.rowH / 2;
      const x = this.nav.x + 150;
      bar(ctx, x, y - 2, 160, 4, s[keys[i]], {
        fill: i === 0 ? UI.ember : i === 1 ? UI.violet : i === 2 ? UI.lumen : UI.good, glow: 5,
        track: 'rgba(255,255,255,0.08)',
      });
      ctx.save();
      ctx.globalAlpha = 0.3;
      for (let m = 0; m <= 5; m++) {
        const mx = x + (m / 5) * 160;
        ctx.fillStyle = UI.faint;
        ctx.fillRect(mx, y - 5, 1, 10);
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------- controls */
  _drawControls(ctx) {
    title(ctx, 'CONTROLS', VW / 2, 34, { size: 20, sub: 'Keyboard + Mouse · select an action, then press a key or mouse button' });
    this.nav.draw(ctx, this.t);

    if (this.capture) {
      ctx.save();
      ctx.fillStyle = 'rgba(3,4,9,0.78)';
      ctx.fillRect(0, 0, VW, VH);
      ctx.restore();
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
      panel(ctx, VW / 2 - 150, VH / 2 - 42, 300, 84, { r: 12, fill: 'rgba(9,12,22,0.95)', border: `rgba(255,179,71,${0.4 + pulse * 0.4})` });
      text(ctx, 'REBINDING', VW / 2, VH / 2 - 20, { size: 9, align: 'center', color: UI.faint, letter: 3, weight: 700 });
      text(ctx, this.capture.action, VW / 2, VH / 2 + 2, { size: 20, align: 'center', color: '#fff6dd', weight: 700, glow: 12, glowColor: UI.ember });
      text(ctx, 'press a key  ·  ESC to cancel', VW / 2, VH / 2 + 26, { size: 9.5, align: 'center', color: UI.dim });
    }
  }

  /* --------------------------------------------------------- achievements */
  _drawAchievements(ctx) {
    title(ctx, 'ACHIEVEMENTS', VW / 2 - 62, 44, { size: 20, align: 'center', sub: `${this.save.earnedCount()} of ${ACHIEVEMENTS.length} earned` });
    this.nav.draw(ctx, this.t);

    // Detail card for the focused achievement.
    const cur = this.nav.current;
    const x = 410, y = 96, w = 196, h = 200;
    panel(ctx, x, y, w, h, { r: 10, fill: 'rgba(7,10,19,0.72)', border: 'rgba(255,179,71,0.18)' });
    if (cur && cur._ach) {
      const ach = cur._ach;
      const earned = this.save.isEarned(ach.id);
      const hidden = ach.hidden && !earned;
      const iconY = y + 40;
      ctx.save();
      ctx.globalAlpha = earned ? 1 : 0.32;
      ctx.beginPath();
      ctx.arc(x + w / 2, iconY, 20, 0, TAU);
      const gg = ctx.createRadialGradient(x + w / 2, iconY, 0, x + w / 2, iconY, 20);
      gg.addColorStop(0, earned ? 'rgba(255,214,140,0.9)' : 'rgba(120,130,160,0.5)');
      gg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gg;
      ctx.fill();
      ctx.restore();
      text(ctx, earned ? '✓' : '·', x + w / 2, iconY + 1, {
        size: 22, align: 'center', color: earned ? '#fff6dd' : UI.faint, weight: 700,
      });
      text(ctx, hidden ? '???' : ach.name, x + w / 2, y + 82, {
        size: 13, align: 'center', color: earned ? '#fff6dd' : UI.dim, weight: 700, glow: earned ? 8 : 0, glowColor: UI.ember,
      });
      this._wrapText(ctx, hidden ? 'Hidden achievement' : ach.desc, x + w / 2, y + 106, w - 32, 9.5, UI.dim);
      text(ctx, earned ? 'UNLOCKED' : 'LOCKED', x + w / 2, y + h - 20, {
        size: 8.5, align: 'center', color: earned ? UI.good : UI.faint, letter: 2.4, weight: 700,
      });
    }
  }

  /* -------------------------------------------------------------- credits */
  _drawCredits(ctx) {
    const cx = VW / 2;
    const top = 60;
    let y = top - this.creditsScroll;
    for (const line of CREDIT_LINES) {
      if (y > 20 && y < VH - 10) {
        if (line.t) text(ctx, line.t, cx, y, { size: line.t === 'LUMENFALL' ? 30 : 14, align: 'center', color: line.t === 'LUMENFALL' ? '#fff6dd' : UI.text, weight: line.t === 'LUMENFALL' ? 300 : 600, letter: line.t === 'LUMENFALL' ? 9 : 0.4, glow: line.t === 'LUMENFALL' ? 18 : 0, glowColor: UI.ember });
        if (line.s) text(ctx, line.s, cx, y + (line.t ? 22 : 0), { size: 10, align: 'center', color: UI.dim, weight: 500 });
      }
      y += line.t ? (line.s ? 44 : 34) : 18;
    }
    // Fade edges.
    const g = ctx.createLinearGradient(0, 0, 0, VH);
    g.addColorStop(0, 'rgba(4,5,11,0.9)');
    g.addColorStop(0.18, 'rgba(4,5,11,0)');
    g.addColorStop(0.85, 'rgba(4,5,11,0)');
    g.addColorStop(1, 'rgba(4,5,11,0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VW, VH);
    title(ctx, 'CREDITS', cx, 34, { size: 18 });
  }

  /* -------------------------------------------------------------- victory */
  _drawVictory(ctx) {
    const p = this.save.progress;
    const pulse = 0.5 + 0.5 * Math.sin(this.t * 1.6);
    title(ctx, 'THE SKY IS MENDED', VW / 2, 60, { size: 26, sub: 'Aurel has fallen. The Ember endures.', glow: 20 });
    for (let i = 0; i < 18; i++) {
      emberMote(ctx, (i * 61) % VW, 120 + Math.sin(this.t * 0.7 + i) * 40 + (i % 5) * 30, this.t, i);
    }
    const stats = [
      ['Ember Motes gathered', String(p.motes)],
      ['Stages cleared', `${p.clearedStages.length} / ${LEVELS.length}`],
      ['Achievements', `${this.save.earnedCount()} / ${ACHIEVEMENTS.length}`],
      ['Total deaths', String(p.deaths)],
      ['Journey time', formatTime(p.playTimeMs)],
    ];
    panel(ctx, VW / 2 - 190, 108, 380, 112, { r: 12, fill: 'rgba(7,10,19,0.7)', border: `rgba(255,179,71,${0.2 + pulse * 0.2})` });
    let y = 130;
    for (const [k, v] of stats) {
      text(ctx, k, VW / 2 - 170, y, { size: 11, color: UI.dim, weight: 600 });
      text(ctx, v, VW / 2 + 170, y, { size: 11.5, align: 'right', color: UI.text, weight: 700, font: UI.mono });
      y += 18;
    }
    this.nav.draw(ctx, this.t);
  }

  /* ----------------------------------------------------------------- intro */
  _drawIntro(ctx) {
    const it = this.intro ? this.intro.t : 0;
    ctx.save();
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, VW, VH);
    ctx.restore();

    // Starfield shimmer.
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 40; i++) {
      const sx = ((i * 137) % VW);
      const sy = ((i * 79) % (VH * 0.6));
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(it * 1.6 + i));
      ctx.fillStyle = `rgba(200,220,255,${tw * 0.5})`;
      ctx.fillRect(sx, sy, 1.4, 1.4);
    }
    ctx.restore();

    if (it < INTRO_TITLE_AT) {
      for (const card of INTRO_CARDS) {
        if (it < card.at || it > card.at + card.dur) continue;
        const k = (it - card.at) / card.dur;
        const a = k < 0.2 ? k / 0.2 : k > 0.82 ? (1 - k) / 0.18 : 1;
        const rise = (1 - clamp01(k / 0.5)) * 14;
        if (card.kicker) {
          text(ctx, card.kicker, VW / 2, VH / 2 - 34 + rise, {
            size: 9, align: 'center', color: UI.ember, letter: 4.5, weight: 700, alpha: clamp01(a),
          });
        }
        text(ctx, card.a, VW / 2, VH / 2 - 4 + rise, {
          size: 19, align: 'center', color: '#e9eefb', weight: 400, letter: 1.2, alpha: clamp01(a),
        });
        if (card.b) text(ctx, card.b, VW / 2, VH / 2 + 20 + rise, {
          size: 19, align: 'center', color: '#e9eefb', weight: 400, letter: 1.2, alpha: clamp01(a),
        });
      }
    } else {
      const k = clamp01((it - INTRO_TITLE_AT) / 1.4);
      const a = easeOutCubic(k) * clamp01((INTRO_END - it) / 0.8);
      text(ctx, 'LUMENFALL', VW / 2, VH / 2 - 6, {
        size: 46, align: 'center', color: '#fff6dd', weight: 300, letter: 16, glow: 24, glowColor: UI.ember, alpha: a,
      });
      text(ctx, 'ECHOES OF AURELIA', VW / 2, VH / 2 + 30, {
        size: 10, align: 'center', color: UI.dim, letter: 6, weight: 600, alpha: a,
      });
    }

    text(ctx, 'press any key to skip', VW / 2, VH - 20, {
      size: 8.5, align: 'center', color: UI.faint, letter: 1.8,
      alpha: (it > 1.2 ? 0.5 : 0) * (0.6 + 0.4 * Math.sin(this.t * 3)),
    });
  }

  /* ---------------------------------------------------------------- pieces */
  _wrapText(ctx, str, cx, y, maxW, size, color) {
    const words = String(str).split(' ');
    let line = '';
    const lines = [];
    ctx.save();
    ctx.font = `600 ${size}px ${UI.font}`;
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
      else line = test;
    }
    if (line) lines.push(line);
    ctx.restore();
    for (let i = 0; i < lines.length; i++) {
      text(ctx, lines[i], cx, y + i * (size + 4), { size, align: 'center', color, weight: 600 });
    }
  }

  _drawToast(ctx) {
    if (!this.toast) return;
    const k = clamp01(this.toast.t / 0.2) * clamp01((this.toast.dur - this.toast.t) / 0.4);
    panel(ctx, VW / 2 - 130, VH - 66, 260, 26, { r: 13, fill: 'rgba(9,12,22,0.9)', border: 'rgba(159,243,255,0.25)', alpha: k });
    text(ctx, this.toast.text, VW / 2, VH - 53, { size: 10.5, align: 'center', color: UI.text, alpha: k });
  }

  _drawFooter(ctx) {
    if (this.screen === 'intro') return;
    let hint = '↑ ↓  navigate   ·   ENTER  select   ·   ESC  back';
    if (this.screen === 'settings' || this.screen === 'audio') hint = '← →  adjust   ·   ENTER  toggle   ·   ESC  back';
    else if (this.screen === 'controls') hint = 'ENTER  rebind   ·   press a key or LEFT CLICK   ·   ESC  back';
    else if (this.screen === 'credits') hint = 'any key  ·  back';
    else if (this.screen === 'map') hint = '↑ ↓  choose a stage   ·   ENTER  enter   ·   ESC  back';
    text(ctx, hint, VW / 2, VH - 12, { size: 8.5, align: 'center', color: UI.faint, letter: 1.2, weight: 600 });
  }
}

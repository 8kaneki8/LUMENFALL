/**
 * LUMENFALL :: core/input.js
 * Unified keyboard + gamepad input with edge detection, per-action buffering
 * (used for jump/dash forgiveness) and remappable bindings.
 *
 * Design note: actions are logical (JUMP, DASH, ...) and never hard-coded to a
 * physical key outside of DEFAULT_BINDINGS, so the Controls settings screen can
 * rebind anything without touching gameplay code.
 *
 * Frame contract:  game loop calls input.beginFrame() once before updating any
 * scene. Edge queries (justPressed / justReleased) are valid until the next
 * beginFrame(). Buffer queries (consume) are timestamp based and survive a
 * press+release that happened entirely between two frames.
 */

import { clamp } from './util.js';

export const ACTIONS = [
  'LEFT', 'RIGHT', 'UP', 'DOWN',
  'JUMP', 'ATTACK', 'DASH', 'SPECIAL', 'INTERACT',
  'ITEM1', 'ITEM2', 'ITEM3', 'ITEM4',
  'PAUSE', 'CONFIRM', 'CANCEL', 'MAP',
];

/** Default bindings: action -> array of KeyboardEvent.code values. */
export const DEFAULT_BINDINGS = {
  LEFT: ['ArrowLeft', 'KeyA'],
  RIGHT: ['ArrowRight', 'KeyD'],
  UP: ['ArrowUp', 'KeyW'],
  DOWN: ['ArrowDown', 'KeyS'],
  JUMP: ['Space', 'KeyZ'],
  ATTACK: ['Mouse0', 'KeyJ', 'KeyX'],
  DASH: ['KeyK', 'KeyC', 'ShiftLeft'],
  SPECIAL: ['KeyL', 'KeyV'],
  INTERACT: ['KeyE', 'KeyF'],
  ITEM1: ['Digit1'], ITEM2: ['Digit2'], ITEM3: ['Digit3'], ITEM4: ['Digit4'],
  PAUSE: ['Escape', 'KeyP'],
  CONFIRM: ['Enter', 'Space', 'KeyZ'],
  CANCEL: ['Escape', 'Backspace'],
  MAP: ['KeyM', 'Tab'],
};

export const HUMAN_KEY = (code) => {
  if (!code) return '—';
  if (code === 'Mouse0') return 'Mouse Left';
  if (code === 'Mouse1') return 'Mouse Right';
  if (code === 'Mouse2') return 'Mouse Middle';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return code.slice(5) + ' Arrow';
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  if (code.startsWith('Shift')) return 'Shift';
  if (code.startsWith('Control')) return 'Ctrl';
  if (code.startsWith('Alt')) return 'Alt';
  const map = {
    Space: 'Space', Enter: 'Enter', Escape: 'Esc', Backspace: 'Backspace',
    Tab: 'Tab', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    Backslash: '\\', Backquote: '`', CapsLock: 'Caps',
  };
  return map[code] || code;
};

/** Standard gamepad button index -> logical action. */
const PAD_BUTTONS = {
  0: 'JUMP', 1: 'ATTACK', 2: 'DASH', 3: 'SPECIAL',
  4: 'INTERACT', 5: 'DASH', 6: 'CANCEL', 7: 'ATTACK',
  8: 'MAP', 9: 'PAUSE',
  12: 'UP', 13: 'DOWN', 14: 'LEFT', 15: 'RIGHT',
};

const STICK_DEAD = 0.28;
/** How long a press stays buffered and can be consumed by gameplay. */
export const BUFFER_MS = 150;

/** Keys we always swallow so the page never scrolls or triggers browser UI. */
const BLOCKED_KEYS = new Set([
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter',
  'Backspace', 'Slash', 'Quote',
]);

export class Input {
  constructor() {
    this.bindings = { ...DEFAULT_BINDINGS };
    this.captureAction = null;
    this.onCapture = null;

    this.keysDown = new Set();
    this.mouseButtons = new Set();
    this.touchActions = new Map();
    this.touchAxis = { x: 0, y: 0 };
    this.actions = new Map();      // logical held state
    this.pressedAt = new Map();    // action -> perf time of most recent press
    this.releasedAt = new Map();
    this.cur = new Map();          // snapshot for the current frame
    this.prev = new Map();         // snapshot for the previous frame

    this.padIndex = -1;
    this.padDown = new Set();
    this.padStick = { x: 0, y: 0 };
    this.padConnected = false;
    this.rumbleEnabled = true;
    this.lastDevice = 'keyboard';

    this._navAccum = 0;
    this._navDir = 0;
    this._bound = false;
    this.gamepadsSupported = typeof navigator !== 'undefined' && !!navigator.getGamepads;
  }

  /* --------------------------------------------------------------- lifecycle */
  init(target = window) {
    if (this._bound) return;
    this._bound = true;
    this._onKeyDown = (e) => this._keyDown(e);
    this._onKeyUp = (e) => this._keyUp(e);
    this._onBlur = () => this.releaseAll();
    this._onPointerDown = (e) => {
      if (e.pointerType === 'touch') return;
      const code = `Mouse${e.button}`;
      if (this.captureAction) {
        e.preventDefault();
        this._endCapture(code);
        return;
      }
      if (!(this.bindings.ATTACK || []).includes(code)) return;
      e.preventDefault();
      this.lastDevice = 'mouse';
      this.mouseButtons.add(e.button);
      this._press('ATTACK');
    };
    this._onPointerUp = (e) => {
      if (e.pointerType === 'touch') return;
      this.mouseButtons.delete(e.button);
      const mouseAttackHeld = (this.bindings.ATTACK || []).some((code) =>
        code.startsWith('Mouse') && this.mouseButtons.has(Number(code.slice(5))));
      const keyAttackHeld = (this.bindings.ATTACK || []).some((code) => this.keysDown.has(code));
      if (!mouseAttackHeld && !keyAttackHeld) this._release('ATTACK');
    };
    this._onPad = () => this._scanPads();
    target.addEventListener('keydown', this._onKeyDown, { passive: false });
    target.addEventListener('keyup', this._onKeyUp, { passive: false });
    target.addEventListener('blur', this._onBlur);
    target.addEventListener('pointerdown', this._onPointerDown, { passive: false });
    target.addEventListener('pointerup', this._onPointerUp, { passive: true });
    target.addEventListener('pointercancel', this._onPointerUp, { passive: true });
    window.addEventListener('gamepadconnected', this._onPad);
    window.addEventListener('gamepaddisconnected', this._onPad);
    this._scanPads();
  }

  destroy(target = window) {
    if (!this._bound) return;
    target.removeEventListener('keydown', this._onKeyDown);
    target.removeEventListener('keyup', this._onKeyUp);
    target.removeEventListener('blur', this._onBlur);
    target.removeEventListener('pointerdown', this._onPointerDown);
    target.removeEventListener('pointerup', this._onPointerUp);
    target.removeEventListener('pointercancel', this._onPointerUp);
    window.removeEventListener('gamepadconnected', this._onPad);
    window.removeEventListener('gamepaddisconnected', this._onPad);
    this._bound = false;
  }

  /* -------------------------------------------------------------- keyboard */
  _keyDown(e) {
    if (this.captureAction) {
      e.preventDefault();
      if (e.code === 'Escape') { this._endCapture(null, true); return; }
      this._endCapture(e.code);
      return;
    }
    if (BLOCKED_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.lastDevice = 'keyboard';
    this.keysDown.add(e.code);
    for (const a of ACTIONS) {
      const b = this.bindings[a];
      if (b && b.includes(e.code)) this._press(a);
    }
  }

  _keyUp(e) {
    if (this.captureAction) return;
    if (BLOCKED_KEYS.has(e.code)) e.preventDefault();
    this.keysDown.delete(e.code);
    for (const a of ACTIONS) {
      const b = this.bindings[a];
      if (b && b.includes(e.code)) this._release(a);
    }
  }

  beginCapture(action, cb) { this.captureAction = action; this.onCapture = cb || null; }
  cancelCapture() { this._endCapture(null, true); }
  _endCapture(code, cancelled = false) {
    const action = this.captureAction;
    this.captureAction = null;
    const cb = this.onCapture;
    this.onCapture = null;
    if (cb) cb(code, action, cancelled);
  }

  /* --------------------------------------------------------------- gamepad */
  _scanPads() {
    if (!this.gamepadsSupported) return;
    const pads = navigator.getGamepads();
    this.padConnected = false;
    if (this.padIndex >= 0 && pads[this.padIndex] && pads[this.padIndex].connected) {
      this.padConnected = true;
      return;
    }
    this.padIndex = -1;
    for (const p of pads) {
      if (p && p.connected) { this.padIndex = p.index; this.padConnected = true; break; }
    }
  }

  _pollPad() {
    if (!this.gamepadsSupported) return;
    const pad = navigator.getGamepads()[this.padIndex];
    if (!pad) { this.padStick.x = this.padStick.y = 0; return; }
    const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
    this.padStick.x = Math.abs(ax) > STICK_DEAD ? ax : 0;
    this.padStick.y = Math.abs(ay) > STICK_DEAD ? ay : 0;

    const nowDown = new Set();
    for (let i = 0; i < pad.buttons.length; i++) {
      if (!pad.buttons[i].pressed) continue;
      nowDown.add(i);
      if (!this.padDown.has(i)) {
        const a = PAD_BUTTONS[i];
        if (a) this._press(a);
      }
    }
    for (const i of this.padDown) {
      if (!nowDown.has(i)) {
        const a = PAD_BUTTONS[i];
        if (a) this._release(a);
      }
    }
    this.padDown = nowDown;
    if (nowDown.size || this.padStick.x || this.padStick.y) this.lastDevice = 'gamepad';
  }

  /* ------------------------------------------------------------- press/release */
  _press(action) {
    if (this.actions.get(action)) return;
    this.actions.set(action, true);
    this.pressedAt.set(action, performance.now());
  }
  _release(action) {
    if (!this.actions.get(action)) return;
    this.actions.set(action, false);
    this.releasedAt.set(action, performance.now());
  }
  setTouchAction(action, pointerId, down) {
    if (!ACTIONS.includes(action)) return;
    let ids = this.touchActions.get(action);
    if (!ids) { ids = new Set(); this.touchActions.set(action, ids); }
    if (down) {
      const wasDown = ids.size > 0;
      ids.add(pointerId);
      if (!wasDown) this._press(action);
    } else {
      ids.delete(pointerId);
      if (!ids.size) { this.touchActions.delete(action); this._release(action); }
    }
  }

  setTouchAxis(x = 0, y = 0) {
    this.touchAxis.x = clamp(x, -1, 1);
    this.touchAxis.y = clamp(y, -1, 1);
  }

  releaseAll() {
    for (const a of ACTIONS) this.actions.set(a, false);
    this.touchActions.clear();
    this.touchAxis.x = this.touchAxis.y = 0;
    this.keysDown.clear();
    this.mouseButtons.clear();
    this.padDown.clear();
    this.padStick.x = this.padStick.y = 0;
  }

  /* ------------------------------------------------------------- frame tick */
  /** Snapshot current state; call once at the top of the frame. */
  beginFrame() {
    this._pollPad();
    const tmp = this.prev;
    this.prev = this.cur;
    this.cur = tmp;
    for (const a of ACTIONS) this.cur.set(a, this._rawDown(a));
  }

  _rawDown(action) {
    if (this.actions.get(action)) return true;
    if (this.touchActions.get(action)?.size) return true;
    const b = this.bindings[action];
    if (b) for (const c of b) {
      if (c.startsWith('Mouse') && this.mouseButtons.has(Number(c.slice(5)))) return true;
      if (this.keysDown.has(c)) return true;
    }
    return false;
  }

  /** True while the action is held this frame. */
  isDown(action) { return !!(this.cur.get(action) ?? this._rawDown(action)); }

  /** True only on the frame the action transitioned up -> down. */
  justPressed(action) { return !!this.cur.get(action) && !this.prev.get(action); }

  /** True only on the frame the action transitioned down -> up. */
  justReleased(action) { return !this.cur.get(action) && !!this.prev.get(action); }

  /** True if the action is held OR was pressed within `window` ms (buffer). */
  buffered(action, window = BUFFER_MS) {
    if (this.isDown(action)) return true;
    return this.peekBuffer(action, window);
  }

  /**
   * Consume a press that happened within `window` ms. Returns true once and
   * clears it, so the same press cannot trigger two jumps.
   */
  consume(action, window = BUFFER_MS) {
    const t = this.pressedAt.get(action);
    if (t == null || performance.now() - t > window) return false;
    this.pressedAt.delete(action);
    return true;
  }

  peekBuffer(action, window = BUFFER_MS) {
    const t = this.pressedAt.get(action);
    return t != null && performance.now() - t <= window;
  }

  clearBuffer(action) { this.pressedAt.delete(action); }
  clearAllBuffers() { this.pressedAt.clear(); }

  /* ------------------------------------------------------------- analogues */
  axisX() {
    let v = 0;
    if (this.isDown('LEFT')) v -= 1;
    if (this.isDown('RIGHT')) v += 1;
    if (v === 0 && this.touchAxis.x) v = this.touchAxis.x;
    if (v === 0 && this.padStick.x) v = clamp(this.padStick.x * 1.5, -1, 1);
    return clamp(v, -1, 1);
  }
  axisY() {
    let v = 0;
    if (this.isDown('UP')) v -= 1;
    if (this.isDown('DOWN')) v += 1;
    if (v === 0 && this.touchAxis.y) v = this.touchAxis.y;
    if (v === 0 && this.padStick.y) v = clamp(this.padStick.y * 1.5, -1, 1);
    return clamp(v, -1, 1);
  }

  /**
   * Discrete menu navigation. Returns {x,y} steps including a short delay then
   * repeating from the analogue stick, so menus feel native on a controller.
   */
  nav(allowRepeat = true) {
    const r = { x: 0, y: 0 };
    if (this.justPressed('LEFT')) r.x = -1;
    else if (this.justPressed('RIGHT')) r.x = 1;
    if (this.justPressed('UP')) r.y = -1;
    else if (this.justPressed('DOWN')) r.y = 1;

    if (r.x || r.y) { this._navAccum = 0; }

    if (allowRepeat && !r.x && !r.y) {
      const sx = this.padStick.x, sy = this.padStick.y;
      const dir = sy < -0.55 ? -1 : sy > 0.55 ? 1 : sx < -0.55 ? -2 : sx > 0.55 ? 2 : 0;
      if (dir !== this._navDir) { this._navDir = dir; this._navAccum = 0; }
      if (dir) {
        this._navAccum += 1;
        if (this._navAccum === 16 || (this._navAccum > 16 && this._navAccum % 5 === 0)) {
          if (dir === -1) r.y = -1; else if (dir === 1) r.y = 1;
          else if (dir === -2) r.x = -1; else r.x = 1;
        }
      }
    } else {
      this._navDir = 0;
    }
    return r;
  }

  /** Visual / force feedback. Silently no-ops when unsupported. */
  rumble(strong = 0.4, weak = 0.2, ms = 120) {
    if (!this.rumbleEnabled || !this.gamepadsSupported) return;
    const pad = navigator.getGamepads()[this.padIndex];
    if (pad && pad.vibrationActuator && pad.vibrationActuator.playEffect) {
      try {
        pad.vibrationActuator.playEffect('dual-rumble', {
          duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1),
        });
      } catch { /* not supported */ }
    }
  }

  serialise() { return JSON.parse(JSON.stringify(this.bindings)); }

  applyBindings(b) {
    if (!b) return;
    for (const a of ACTIONS) {
      if (Array.isArray(b[a]) && b[a].length && b[a].every((c) => typeof c === 'string')) {
        this.bindings[a] = b[a].slice(0, 3);
      }
    }
  }

  resetBindings() { this.bindings = JSON.parse(JSON.stringify(DEFAULT_BINDINGS)); }
}

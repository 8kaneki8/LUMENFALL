/**
 * LUMENFALL :: ui/mobile-controls.js
 * DOM-based multi-touch controls layered over the fixed-resolution canvas.
 * Touch input feeds the existing Input action model; gameplay remains shared.
 */
export class MobileControls {
  constructor(game) {
    this.game = game;
    this.input = game.input;
    this.save = game.save;
    this.visible = false;
    this.pointers = new Map();
    this.layout = { ...(this.save.settings.mobileLayout || {}) };
    this.root = null;
    this.buttons = new Map();
    this.joy = null;
    this.joyPointer = null;
    this.joyVector = { x: 0, y: 0 };
    this._settingsSig = null;   // _applySettings cache (called every frame)
    this._layoutSig = null;
    this._needsResolve = true;  // custom-layout overlap check pending
    this._dragging = false;
    this._hint = null;
    this._lockedState = {};
    this._lastMenuMode = null;
    this._coarseMq = null;
    this._mount();
  }

  _mount() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function' ||
        !document.body || typeof document.body.appendChild !== 'function') return;

    const style = document.createElement('style');
    style.textContent = `
      /* Sizes live in variables so every row derives from the same numbers:
         the item row sits exactly one gap above the action pad at any
         button-size setting, instead of a fixed bottom that overlapped
         large buttons. Small-screen queries only shrink the variables. */
      #lf-touch-controls{--lf-edge:clamp(14px,4vw,42px);--lf-bottom:clamp(14px,4vh,34px);--lf-btn:clamp(48px,10vw,68px);--lf-gap:clamp(7px,1.5vw,12px);--lf-joy:clamp(104px,21vw,150px);--lf-item:44px;--lf-text-scale:1;position:fixed;inset:0;z-index:20;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none}
      #lf-touch-controls.lf-hidden{display:none}
      #lf-touch-controls.lf-small{--lf-btn:44px;--lf-joy:96px}
      #lf-touch-controls.lf-large{--lf-btn:76px;--lf-joy:164px}
      #lf-touch-controls .lf-joy{position:absolute;left:calc(env(safe-area-inset-left,0px) + var(--lf-edge));bottom:calc(env(safe-area-inset-bottom,0px) + clamp(18px,5vh,42px));width:var(--lf-joy);height:var(--lf-joy);border:2px solid rgba(159,243,255,.42);border-radius:50%;background:radial-gradient(circle,rgba(159,243,255,.12),rgba(8,13,28,.56) 68%);box-shadow:0 0 22px rgba(86,190,220,.12),inset 0 0 18px rgba(159,243,255,.08);pointer-events:auto;touch-action:none}
      #lf-touch-controls .lf-joy:before{content:"";position:absolute;inset:13%;border:1px dashed rgba(159,243,255,.18);border-radius:50%}
      #lf-touch-controls .lf-stick{position:absolute;left:50%;top:50%;width:39%;height:39%;transform:translate(-50%,-50%);border:2px solid rgba(198,248,255,.72);border-radius:50%;background:radial-gradient(circle at 35% 28%,rgba(190,251,255,.9),rgba(69,153,185,.58) 48%,rgba(16,35,62,.9));box-shadow:0 0 18px rgba(105,224,255,.3)}
      #lf-touch-controls .lf-actions{position:absolute;right:calc(env(safe-area-inset-right,0px) + var(--lf-edge));bottom:calc(env(safe-area-inset-bottom,0px) + var(--lf-bottom));display:grid;grid-template-columns:repeat(3,var(--lf-btn));grid-template-rows:repeat(2,var(--lf-btn));gap:var(--lf-gap);align-items:center;justify-items:center;pointer-events:none}
      #lf-touch-controls .lf-btn{position:relative;width:100%;height:100%;display:grid;place-items:center;border:1px solid rgba(159,243,255,.42);border-radius:50%;color:#e9fbff;background:linear-gradient(145deg,rgba(28,42,68,.86),rgba(7,12,26,.88));box-shadow:0 5px 16px rgba(0,0,0,.34),inset 0 0 13px rgba(159,243,255,.07);font:700 calc(clamp(19px,4vw,27px) * var(--lf-text-scale))/1 system-ui;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;transition:transform .08s ease,filter .08s ease,border-color .08s ease;outline:none}
      #lf-touch-controls .lf-btn:active,#lf-touch-controls .lf-btn.is-pressed{transform:scale(.91);filter:brightness(1.45);border-color:#baf7ff;background:linear-gradient(145deg,rgba(46,93,117,.95),rgba(10,23,44,.96))}
      #lf-touch-controls .lf-btn[data-action="ATTACK"]{border-color:rgba(255,179,71,.7);color:#ffd89c;box-shadow:0 0 18px rgba(255,165,70,.12)}
      #lf-touch-controls .lf-btn[data-action="DASH"]{border-color:rgba(177,145,255,.65);color:#d8c5ff}
      #lf-touch-controls .lf-btn[data-locked="true"]{opacity:.42;filter:grayscale(.75)}
      #lf-touch-controls .lf-btn .lf-lock{position:absolute;right:2px;bottom:0;font:10px system-ui;color:#b9c6d9}
      #lf-touch-controls.lf-left-handed .lf-joy{left:auto;right:calc(env(safe-area-inset-right,0px) + var(--lf-edge))}
      #lf-touch-controls.lf-left-handed .lf-actions{right:auto;left:calc(env(safe-area-inset-left,0px) + var(--lf-edge))}
      #lf-touch-controls .lf-btn[data-id="jump"]{grid-column:3;grid-row:1}
      #lf-touch-controls .lf-btn[data-id="attack"]{grid-column:2;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="dash"]{grid-column:1;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="doubleJump"]{grid-column:3;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="interact"]{grid-column:1;grid-row:1}
      #lf-touch-controls .lf-btn[data-id="nova"]{grid-column:2;grid-row:1;border-color:rgba(255,215,154,.75);color:#ffe9a8}
      /* Item row: bottom is derived from the action pad height
         (2 buttons + gap + 8px clearance), so it can never overlap it. */
      #lf-touch-controls .lf-item-actions{position:absolute;right:calc(env(safe-area-inset-right,0px) + var(--lf-edge));bottom:calc(env(safe-area-inset-bottom,0px) + var(--lf-bottom) + var(--lf-btn) * 2 + var(--lf-gap) + 8px);display:flex;gap:8px;pointer-events:none}
      #lf-touch-controls .lf-item-actions .lf-btn{width:var(--lf-item);height:var(--lf-item);font-size:calc(17px * var(--lf-text-scale));border-color:rgba(255,179,71,.55);color:#ffd89c}
      #lf-touch-controls.lf-left-handed .lf-item-actions{right:auto;left:calc(env(safe-area-inset-left,0px) + var(--lf-edge))}
      #lf-touch-controls.lf-menu-mode .lf-item-actions{display:none}
      #lf-touch-controls .lf-top-actions{position:absolute;top:calc(env(safe-area-inset-top,0px) + 10px);left:50%;transform:translateX(-50%);display:flex;gap:10px;pointer-events:none}
      #lf-touch-controls .lf-top-actions .lf-btn{width:var(--lf-item);height:var(--lf-item);font-size:calc(17px * var(--lf-text-scale))}
      #lf-touch-controls.lf-menu-mode .lf-top-actions{display:none}
      /* Menu pad shrinks with the viewport instead of overflowing <360px. */
      #lf-touch-controls .lf-menu-actions{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 20px);transform:translateX(-50%);display:none;width:min(94vw,432px);grid-template-columns:repeat(6,minmax(0,1fr));gap:clamp(6px,2vw,12px);pointer-events:none}
      #lf-touch-controls.lf-menu-mode .lf-menu-actions{display:grid}
      #lf-touch-controls.lf-menu-mode .lf-joy,#lf-touch-controls.lf-menu-mode .lf-actions{display:none}
      #lf-touch-controls .lf-menu-actions .lf-btn{width:100%;height:clamp(48px,10vw,64px);font-size:calc(20px * var(--lf-text-scale))}
      #lf-touch-controls .lf-custom-hint{position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 60px);transform:translateX(-50%);padding:6px 10px;border:1px solid rgba(159,243,255,.28);border-radius:20px;background:rgba(5,9,20,.8);color:#bceef5;font:10px system-ui;letter-spacing:.08em;white-space:nowrap;max-width:94vw;overflow:hidden;text-overflow:ellipsis}
      /* High contrast (settings.highContrast): solid fills, bright 2px rims. */
      #lf-touch-controls.lf-high-contrast .lf-btn{border:2px solid #e9fbff;color:#fff;background:rgba(0,0,0,.92)}
      #lf-touch-controls.lf-high-contrast .lf-btn[data-action="ATTACK"],#lf-touch-controls.lf-high-contrast .lf-item-actions .lf-btn{border-color:#ffd89c;color:#ffe9a8}
      #lf-touch-controls.lf-high-contrast .lf-joy{border:3px solid #e9fbff;background:rgba(0,0,0,.82)}
      #lf-touch-controls.lf-high-contrast .lf-stick{border-color:#fff;background:#9ff3ff}
      @media (orientation:portrait){
        #lf-touch-controls{--lf-joy:min(112px,30vw);--lf-btn:min(52px,13.5vw)}
        #lf-touch-controls.lf-large{--lf-joy:min(164px,34vw);--lf-btn:min(76px,15vw)}
        #lf-touch-controls.lf-small{--lf-joy:min(96px,30vw);--lf-btn:min(44px,13.5vw)}
      }
      /* Compact landscape / small phones: cap every size variant so the
         joystick, action pad and item row fit side by side and stacked. */
      @media (max-width:560px) and (orientation:landscape),(max-height:380px){
        #lf-touch-controls{--lf-edge:10px;--lf-bottom:10px;--lf-gap:6px;--lf-joy:clamp(88px,24vw,118px);--lf-btn:clamp(42px,11vw,54px)}
        #lf-touch-controls.lf-large{--lf-joy:min(140px,28vw);--lf-btn:min(76px,14vw,17vh)}
        #lf-touch-controls.lf-small{--lf-joy:min(96px,26vw);--lf-btn:min(44px,11vw)}
      }
      @media (max-width:380px){
        #lf-touch-controls{--lf-edge:8px;--lf-gap:5px;--lf-item:40px;--lf-joy:min(96px,30vw);--lf-btn:clamp(40px,12.5vw,48px)}
        #lf-touch-controls.lf-large{--lf-joy:min(120px,32vw);--lf-btn:min(64px,15vw)}
        #lf-touch-controls.lf-small{--lf-joy:min(88px,28vw);--lf-btn:min(44px,12.5vw)}
      }
      @media (max-height:300px){
        #lf-touch-controls{--lf-bottom:8px;--lf-item:38px;--lf-joy:min(96px,34vh);--lf-btn:clamp(40px,16vh,50px)}
        #lf-touch-controls.lf-large{--lf-joy:min(110px,36vh);--lf-btn:min(56px,18vh)}
        #lf-touch-controls.lf-small{--lf-joy:min(88px,32vh);--lf-btn:min(44px,16vh)}
      }
    `;
    document.head?.appendChild(style);

    const root = document.createElement('div');
    root.id = 'lf-touch-controls';
    root.className = 'lf-hidden';
    root.innerHTML = `
      <div class="lf-joy" aria-label="Movement joystick"><div class="lf-stick"></div></div>
      <div class="lf-actions" aria-label="Game actions">
        <button class="lf-btn" data-id="interact" data-action="INTERACT" aria-label="Interact">↥</button>
        <button class="lf-btn" data-id="jump" data-action="JUMP" aria-label="Jump">↑</button>
        <button class="lf-btn" data-id="attack" data-action="ATTACK" aria-label="Attack">✦</button>
        <button class="lf-btn" data-id="dash" data-action="DASH" aria-label="Dash">➤</button>
        <button class="lf-btn" data-id="doubleJump" data-action="JUMP" aria-label="Double jump">✧</button>
        <button class="lf-btn" data-id="nova" data-action="SPECIAL" aria-label="Lumen Nova">✺</button>
      </div>
      <div class="lf-item-actions" aria-label="عناصر استهلاكية">
        <button class="lf-btn" data-id="item1" data-action="ITEM1" aria-label="قارورة الجمرة — شفاء">♥</button>
        <button class="lf-btn" data-id="item2" data-action="ITEM2" aria-label="قارورة النور — طاقة">✦</button>
        <button class="lf-btn" data-id="item3" data-action="ITEM3" aria-label="منشّط الحارس — درع">⬡</button>
        <button class="lf-btn" data-id="item4" data-action="ITEM4" aria-label="إكسير السرعة">➤</button>
      </div>
      <div class="lf-top-actions" aria-label="Pause and map">
        <button class="lf-btn" data-id="pause" data-action="PAUSE" aria-label="Pause">❚❚</button>
        <button class="lf-btn" data-id="map" data-action="MAP" aria-label="Map">▦</button>
      </div>
      <div class="lf-menu-actions" aria-label="Menu navigation">
        <button class="lf-btn" data-id="menu-left" data-action="LEFT" aria-label="Menu left">←</button>
        <button class="lf-btn" data-id="menu-up" data-action="UP" aria-label="Menu up">↑</button>
        <button class="lf-btn" data-id="menu-down" data-action="DOWN" aria-label="Menu down">↓</button>
        <button class="lf-btn" data-id="menu-right" data-action="RIGHT" aria-label="Menu right">→</button>
        <button class="lf-btn" data-id="menu-cancel" data-action="CANCEL" aria-label="Back">↶</button>
        <button class="lf-btn" data-id="menu-confirm" data-action="CONFIRM" aria-label="Select">✓</button>
      </div>`;
    document.body.appendChild(root);
    this.root = root;
    this.joy = root.querySelector('.lf-joy');
    this.stick = root.querySelector('.lf-stick');
    this.actionPad = root.querySelector('.lf-actions');
    for (const btn of root.querySelectorAll('.lf-btn')) {
      this.buttons.set(btn.dataset.id, btn);
      this._bindButton(btn);
    }
    this._bindJoystick();
    this._applySettings();
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });
  }

  _applySettings() {
    if (!this.root) return;
    const s = this.save.settings;
    // Sync a layout changed elsewhere (menu reset / import), but never
    // fight an in-progress drag, which owns this.layout until pointerup.
    const layoutJson = JSON.stringify(s.mobileLayout || {});
    if (layoutJson !== this._layoutSig && !this._dragging) {
      this.layout = { ...(s.mobileLayout || {}) };
      this._layoutSig = layoutJson;
      this._needsResolve = true;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    // update() calls this every frame; skip all DOM writes when nothing
    // relevant changed (settings, layout, or viewport size).
    const sig = [s.mobileLeftHanded, s.mobileButtonSize, s.mobileOpacity,
      s.highContrast, s.textScale, vw, vh, layoutJson].join('|');
    if (sig === this._settingsSig) return;
    this._settingsSig = sig;
    this._needsResolve = true;
    this.root.classList.toggle('lf-left-handed', !!s.mobileLeftHanded);
    this.root.classList.toggle('lf-small', Number(s.mobileButtonSize) === 0);
    this.root.classList.toggle('lf-large', Number(s.mobileButtonSize) === 2);
    this.root.classList.toggle('lf-high-contrast', s.highContrast === true);
    const textScale = Math.min(1.4, Math.max(0.85, Number(s.textScale) || 1));
    this.root.style.setProperty('--lf-text-scale', String(textScale));
    this.root.style.setProperty('--lf-touch-opacity', String(s.mobileOpacity ?? 0.76));
    this.root.style.opacity = String(s.mobileOpacity ?? 0.76);
    for (const [id, pos] of Object.entries(this.layout || {})) {
      const el = id === 'joystick' ? this.joy : this.buttons.get(id);
      if (el && pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        el.style.left = (Math.min(1, Math.max(0, pos.x)) * 100) + '%';
        el.style.top = (Math.min(1, Math.max(0, pos.y)) * 100) + '%';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
      }
    }
  }

  /** Visible control rects (hidden pads measure 0 and are skipped). */
  _controlRects(except = null) {
    const out = [];
    const els = [this.joy, ...this.buttons.values()];
    for (const el of els) {
      if (!el || el === except || typeof el.getBoundingClientRect !== 'function') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ el, r });
    }
    return out;
  }

  static _overlaps(a, b, tolerance = 2) {
    return Math.min(a.right, b.right) - Math.max(a.left, b.left) > tolerance &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > tolerance;
  }

  /**
   * Push customized controls out of any overlap (e.g. a layout saved on a
   * large screen opened on a small one) and back inside the viewport.
   * Only customized elements move; default pads are overlap-free by CSS.
   * Runs on layout/viewport/mode change, never per frame. Persists once
   * if it had to move anything.
   */
  _resolveCustomOverlaps() {
    if (!this.root || this._dragging || this.root.classList.contains('lf-hidden')) return;
    if (typeof window === 'undefined') return;
    const W = window.innerWidth, H = window.innerHeight;
    if (!(W > 0 && H > 0)) return;
    const entries = Object.entries(this.layout || {})
      .map(([id, pos]) => ({ id, pos, el: id === 'joystick' ? this.joy : this.buttons.get(id) }))
      .filter((e) => e.el && e.pos && Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y));
    if (!entries.length) { this._needsResolve = false; return; }
    let changed = false;
    for (const { id, el } of entries) {
      for (let iter = 0; iter < 24; iter++) {
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) break;
        // Out-of-viewport first, then the first overlapping neighbour.
        let dx = Math.min(Math.max(r.left, 4), Math.max(4, W - 4 - r.width)) - r.left;
        let dy = Math.min(Math.max(r.top, 4), Math.max(4, H - 4 - r.height)) - r.top;
        if (!dx && !dy) {
          const hit = this._controlRects(el).find(({ r: o }) =>
            MobileControls._overlaps(r, o));
          if (!hit) break;
          const o = hit.r;
          const overlapX = Math.min(r.right, o.right) - Math.max(r.left, o.left) + 4;
          const overlapY = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) + 4;
          const dirX = (r.left + r.right) / 2 < (o.left + o.right) / 2 ? -1 : 1;
          const dirY = (r.top + r.bottom) / 2 < (o.top + o.bottom) / 2 ? -1 : 1;
          // Push along the shallower axis; if clamped by the viewport edge
          // on that axis, fall through to the other axis next iteration.
          if (overlapX <= overlapY) dx = dirX * overlapX; else dy = dirY * overlapY;
          dx = Math.min(Math.max(r.left + dx, 4), Math.max(4, W - 4 - r.width)) - r.left;
          dy = Math.min(Math.max(r.top + dy, 4), Math.max(4, H - 4 - r.height)) - r.top;
          if (!dx && !dy) {
            if (overlapX <= overlapY) dy = dirY * overlapY; else dx = dirX * overlapX;
            dx = Math.min(Math.max(r.left + dx, 4), Math.max(4, W - 4 - r.width)) - r.left;
            dy = Math.min(Math.max(r.top + dy, 4), Math.max(4, H - 4 - r.height)) - r.top;
            if (!dx && !dy) break; // boxed in; leave it rather than loop
          }
        }
        const pos = this.layout[id];
        pos.x = Math.min(1, Math.max(0, pos.x + dx / W));
        pos.y = Math.min(1, Math.max(0, pos.y + dy / H));
        el.style.left = (pos.x * 100) + '%';
        el.style.top = (pos.y * 100) + '%';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        changed = true;
      }
    }
    this._needsResolve = false;
    if (changed) {
      this._layoutSig = JSON.stringify(this.layout);
      this.save.setSetting('mobileLayout', { ...this.layout });
    }
  }

  _bindButton(btn) {
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    const release = (e) => {
      e.preventDefault(); e.stopPropagation();
      this.input.setTouchAction(action, e.pointerId, false);
      btn.classList.remove('is-pressed');
      this.pointers.delete(e.pointerId);
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (this.save.settings.mobileCustomize) { this._startDrag(e, id, btn); return; }
      if (btn.dataset.locked === 'true') return;
      btn.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { action, btn });
      this.input.setTouchAction(action, e.pointerId, true);
      btn.classList.add('is-pressed');
    }, { passive: false });
    btn.addEventListener('pointerup', release, { passive: false });
    btn.addEventListener('pointercancel', release, { passive: false });
    btn.addEventListener('lostpointercapture', release, { passive: false });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindJoystick() {
    const start = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (this.save.settings.mobileCustomize) { this._startDrag(e, 'joystick', this.joy); return; }
      if (this.joyPointer != null) return;
      this.joyPointer = e.pointerId;
      this.joy.setPointerCapture?.(e.pointerId);
      this._moveJoystick(e);
    };
    const move = (e) => {
      if (this.joyPointer !== e.pointerId) return;
      e.preventDefault(); e.stopPropagation();
      this._moveJoystick(e);
    };
    const end = (e) => {
      if (this.joyPointer !== e.pointerId) return;
      e.preventDefault(); e.stopPropagation();
      this.joyPointer = null;
      this.joyVector = { x: 0, y: 0 };
      this.input.setTouchAxis(0, 0);
      this.stick.style.transform = 'translate(-50%,-50%)';
    };
    this.joy.addEventListener('pointerdown', start, { passive: false });
    this.joy.addEventListener('pointermove', move, { passive: false });
    this.joy.addEventListener('pointerup', end, { passive: false });
    this.joy.addEventListener('pointercancel', end, { passive: false });
    this.joy.addEventListener('lostpointercapture', end, { passive: false });
  }

  _moveJoystick(e) {
    const r = this.joy.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const radius = Math.max(1, r.width * 0.34);
    let x = (e.clientX - cx) / radius, y = (e.clientY - cy) / radius;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    const dead = 0.12;
    if (Math.hypot(x, y) < dead) x = y = 0;
    const sensitivity = Number(this.save.settings.joystickSensitivity ?? 1);
    x = Math.max(-1, Math.min(1, x * sensitivity));
    y = Math.max(-1, Math.min(1, y * sensitivity));
    this.joyVector = { x, y };
    this.input.setTouchAxis(x, y);
    this.stick.style.transform = `translate(calc(-50% + ${x * radius}px),calc(-50% + ${y * radius}px))`;
  }

  _startDrag(e, id, el) {
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture?.(e.pointerId);
    this._dragging = true;
    const startRect = el.getBoundingClientRect();
    const grabDX = e.clientX - startRect.left;
    const grabDY = e.clientY - startRect.top;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const W = window.innerWidth, H = window.innerHeight;
      // Keep the whole control inside the viewport (4px margin), not just
      // its top-left corner as before.
      const maxX = Math.max(0, (W - 4 - startRect.width) / W);
      const maxY = Math.max(0, (H - 4 - startRect.height) / H);
      const x = Math.min(maxX, Math.max(4 / W, (ev.clientX - grabDX) / W));
      const y = Math.min(maxY, Math.max(4 / H, (ev.clientY - grabDY) / H));
      const prev = {
        left: el.style.left, top: el.style.top,
        right: el.style.right, bottom: el.style.bottom,
        pos: this.layout[id] ? { ...this.layout[id] } : null,
      };
      el.style.left = (x * 100) + '%'; el.style.top = (y * 100) + '%';
      el.style.right = 'auto'; el.style.bottom = 'auto';
      this.layout[id] = { x, y };
      // Reject a drop that would overlap another visible control or leave
      // the viewport: revert to the last good position and keep dragging.
      const r = el.getBoundingClientRect();
      const outside = r.left < 2 || r.top < 2 || r.right > W - 2 || r.bottom > H - 2;
      const collides = this._controlRects(el)
        .some(({ r: o }) => MobileControls._overlaps(r, o));
      if (outside || collides) {
        el.style.left = prev.left; el.style.top = prev.top;
        el.style.right = prev.right; el.style.bottom = prev.bottom;
        if (prev.pos) this.layout[id] = prev.pos; else delete this.layout[id];
      }
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      this._dragging = false;
      this._layoutSig = JSON.stringify(this.layout);
      this.save.setSetting('mobileLayout', { ...this.layout });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  update(sceneName, scene) {
    if (!this.root) return;
    this._applySettings();
    const s = this.save.settings;
    if (!this._coarseMq && typeof window.matchMedia === 'function') {
      this._coarseMq = window.matchMedia('(pointer: coarse)');
    }
    const touchDevice = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
      !!(this._coarseMq && this._coarseMq.matches);
    const controllerHides = s.hideTouchWithGamepad !== false && this.input.padConnected;
    const inGame = sceneName === 'play' && scene?.state === 'play';
    // Pause / intro / victory overlays need touch navigation too, otherwise a
    // touch player who pauses can never resume.
    const inPlayOverlay = sceneName === 'play' && scene?.state !== 'play';
    const inMenu = (sceneName === 'menu' && scene?.screen !== 'credits') || inPlayOverlay;
    const visible = touchDevice && s.mobileControls !== false && (inGame || inMenu) && !controllerHides;
    this.root.classList.toggle('lf-hidden', !visible);
    this.visible = visible;
    this.root.classList.toggle('lf-customizing', !!s.mobileCustomize);
    this.root.classList.toggle('lf-menu-mode', inMenu);
    // A different pad is visible in menu mode, so re-check custom overlaps
    // once per mode switch / settings change, not every frame.
    if (inMenu !== this._lastMenuMode) { this._lastMenuMode = inMenu; this._needsResolve = true; }
    if (visible && this._needsResolve) this._resolveCustomOverlaps();
    if (s.mobileCustomize && visible && !this._hint) {
      this._hint = document.createElement('div');
      this._hint.className = 'lf-custom-hint';
      this._hint.textContent = 'اسحب الأزرار لتغيير أماكنها · أوقف التخصيص عند الانتهاء';
      this.root.appendChild(this._hint);
    } else if ((!s.mobileCustomize || !visible) && this._hint) {
      this._hint.remove();
      this._hint = null;
    }
    const hasDash = this.save.hasAbility('dash');
    const hasWings = this.save.hasAbility('wings');
    this._setLocked('dash', !hasDash);
    this._setLocked('doubleJump', !hasWings);
    this._setLocked('nova', !this.save.hasAbility('nova'));
  }

  _setLocked(id, locked) {
    if (this._lockedState[id] === locked) return; // called every frame
    this._lockedState[id] = locked;
    const btn = this.buttons.get(id);
    if (!btn) return;
    btn.dataset.locked = locked ? 'true' : 'false';
    btn.setAttribute('aria-disabled', locked ? 'true' : 'false');
    const old = btn.querySelector('.lf-lock');
    if (locked && !old) {
      const mark = document.createElement('span');
      mark.className = 'lf-lock'; mark.textContent = '⌑';
      btn.appendChild(mark);
    } else if (!locked && old) old.remove();
  }

  releaseAll() {
    for (const [pointerId, item] of this.pointers) {
      this.input.setTouchAction(item.action, pointerId, false);
      item.btn.classList.remove('is-pressed');
    }
    this.pointers.clear();
    this.joyPointer = null;
    this.joyVector = { x: 0, y: 0 };
    this.input.setTouchAxis(0, 0);
    if (this.stick) this.stick.style.transform = 'translate(-50%,-50%)';
  }
}

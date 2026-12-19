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
    this._mount();
  }

  _mount() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function' ||
        !document.body || typeof document.body.appendChild !== 'function') return;

    const style = document.createElement('style');
    style.textContent = `
      #lf-touch-controls{position:fixed;inset:0;z-index:20;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none}
      #lf-touch-controls.lf-hidden{display:none}
      #lf-touch-controls .lf-joy{position:absolute;left:clamp(14px,4vw,42px);bottom:calc(env(safe-area-inset-bottom,0px) + clamp(18px,5vh,42px));width:clamp(104px,21vw,150px);height:clamp(104px,21vw,150px);border:2px solid rgba(159,243,255,.42);border-radius:50%;background:radial-gradient(circle,rgba(159,243,255,.12),rgba(8,13,28,.56) 68%);box-shadow:0 0 22px rgba(86,190,220,.12),inset 0 0 18px rgba(159,243,255,.08);pointer-events:auto;touch-action:none}
      #lf-touch-controls .lf-joy:before{content:"";position:absolute;inset:13%;border:1px dashed rgba(159,243,255,.18);border-radius:50%}
      #lf-touch-controls .lf-stick{position:absolute;left:50%;top:50%;width:39%;height:39%;transform:translate(-50%,-50%);border:2px solid rgba(198,248,255,.72);border-radius:50%;background:radial-gradient(circle at 35% 28%,rgba(190,251,255,.9),rgba(69,153,185,.58) 48%,rgba(16,35,62,.9));box-shadow:0 0 18px rgba(105,224,255,.3)}
      #lf-touch-controls .lf-actions{position:absolute;right:clamp(14px,4vw,42px);bottom:calc(env(safe-area-inset-bottom,0px) + clamp(14px,4vh,34px));display:grid;grid-template-columns:repeat(3,clamp(48px,10vw,68px));grid-template-rows:repeat(2,clamp(48px,10vw,68px));gap:clamp(7px,1.5vw,12px);align-items:center;justify-items:center;pointer-events:none}
      #lf-touch-controls .lf-btn{position:relative;width:100%;height:100%;display:grid;place-items:center;border:1px solid rgba(159,243,255,.42);border-radius:50%;color:#e9fbff;background:linear-gradient(145deg,rgba(28,42,68,.86),rgba(7,12,26,.88));box-shadow:0 5px 16px rgba(0,0,0,.34),inset 0 0 13px rgba(159,243,255,.07);font:700 clamp(19px,4vw,27px)/1 system-ui;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;transition:transform .08s ease,filter .08s ease,border-color .08s ease;outline:none}
      #lf-touch-controls .lf-btn:active,#lf-touch-controls .lf-btn.is-pressed{transform:scale(.91);filter:brightness(1.45);border-color:#baf7ff;background:linear-gradient(145deg,rgba(46,93,117,.95),rgba(10,23,44,.96))}
      #lf-touch-controls .lf-btn[data-action="ATTACK"]{border-color:rgba(255,179,71,.7);color:#ffd89c;box-shadow:0 0 18px rgba(255,165,70,.12)}
      #lf-touch-controls .lf-btn[data-action="DASH"]{border-color:rgba(177,145,255,.65);color:#d8c5ff}
      #lf-touch-controls .lf-btn[data-locked="true"]{opacity:.42;filter:grayscale(.75)}
      #lf-touch-controls .lf-btn .lf-lock{position:absolute;right:2px;bottom:0;font:10px system-ui;color:#b9c6d9}
      #lf-touch-controls.lf-small .lf-actions{grid-template-columns:repeat(3,44px);grid-template-rows:repeat(2,44px)}
      #lf-touch-controls.lf-large .lf-actions{grid-template-columns:repeat(3,76px);grid-template-rows:repeat(2,76px)}
      #lf-touch-controls.lf-small .lf-joy{width:96px;height:96px}
      #lf-touch-controls.lf-large .lf-joy{width:164px;height:164px}
      #lf-touch-controls.lf-left-handed .lf-joy{left:auto;right:clamp(14px,4vw,42px)}
      #lf-touch-controls.lf-left-handed .lf-actions{right:auto;left:clamp(14px,4vw,42px)}
      #lf-touch-controls .lf-btn[data-id="jump"]{grid-column:3;grid-row:1}
      #lf-touch-controls .lf-btn[data-id="attack"]{grid-column:2;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="dash"]{grid-column:1;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="doubleJump"]{grid-column:3;grid-row:2}
      #lf-touch-controls .lf-btn[data-id="interact"]{grid-column:1;grid-row:1}
      #lf-touch-controls .lf-btn[data-id="nova"]{grid-column:2;grid-row:1;border-color:rgba(255,215,154,.75);color:#ffe9a8}
      #lf-touch-controls .lf-item-actions{position:absolute;right:clamp(14px,4vw,42px);bottom:calc(env(safe-area-inset-bottom,0px) + clamp(150px,26vh,210px));display:flex;gap:8px;pointer-events:none}
      #lf-touch-controls .lf-item-actions .lf-btn{width:44px;height:44px;font-size:17px;border-color:rgba(255,179,71,.55);color:#ffd89c}
      #lf-touch-controls.lf-left-handed .lf-item-actions{right:auto;left:clamp(14px,4vw,42px)}
      #lf-touch-controls.lf-menu-mode .lf-item-actions{display:none}
      #lf-touch-controls .lf-top-actions{position:absolute;top:calc(env(safe-area-inset-top,0px) + 10px);left:50%;transform:translateX(-50%);display:flex;gap:10px;pointer-events:none}
      #lf-touch-controls .lf-top-actions .lf-btn{width:44px;height:44px;font-size:17px}
      #lf-touch-controls.lf-menu-mode .lf-top-actions{display:none}
      #lf-touch-controls .lf-menu-actions{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 20px);transform:translateX(-50%);display:none;grid-template-columns:repeat(6,clamp(44px,9vw,60px));gap:12px;pointer-events:none}
      #lf-touch-controls.lf-menu-mode .lf-menu-actions{display:grid}
      #lf-touch-controls.lf-menu-mode .lf-joy,#lf-touch-controls.lf-menu-mode .lf-actions{display:none}
      #lf-touch-controls .lf-menu-actions .lf-btn{width:100%;height:clamp(48px,10vw,64px);font-size:20px}
      #lf-touch-controls .lf-custom-hint{position:absolute;left:50%;top:calc(env(safe-area-inset-top,0px) + 12px);transform:translateX(-50%);padding:6px 10px;border:1px solid rgba(159,243,255,.28);border-radius:20px;background:rgba(5,9,20,.8);color:#bceef5;font:10px system-ui;letter-spacing:.08em;white-space:nowrap}
      @media (orientation:portrait){#lf-touch-controls .lf-joy{width:112px;height:112px}#lf-touch-controls .lf-actions{grid-template-columns:repeat(3,52px);grid-template-rows:repeat(2,52px);gap:6px}}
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
    this.root.classList.toggle('lf-left-handed', !!s.mobileLeftHanded);
    this.root.classList.toggle('lf-small', Number(s.mobileButtonSize) === 0);
    this.root.classList.toggle('lf-large', Number(s.mobileButtonSize) === 2);
    this.root.style.setProperty('--lf-touch-opacity', String(s.mobileOpacity ?? 0.76));
    this.root.style.opacity = String(s.mobileOpacity ?? 0.76);
    for (const [id, pos] of Object.entries(this.layout || {})) {
      const el = id === 'joystick' ? this.joy : this.buttons.get(id);
      if (el && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        el.style.left = (pos.x * 100) + '%';
        el.style.top = (pos.y * 100) + '%';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
      }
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
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const x = Math.max(0.02, Math.min(0.98, ev.clientX / window.innerWidth));
      const y = Math.max(0.05, Math.min(0.95, ev.clientY / window.innerHeight));
      el.style.left = (x * 100) + '%'; el.style.top = (y * 100) + '%';
      el.style.right = 'auto'; el.style.bottom = 'auto';
      this.layout[id] = { x, y };
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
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
    const touchDevice = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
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
    let hint = this.root.querySelector('.lf-custom-hint');
    if (s.mobileCustomize && visible && !hint) {
      hint = document.createElement('div');
      hint.className = 'lf-custom-hint';
      hint.textContent = 'اسحب الأزرار لتغيير أماكنها · أوقف التخصيص عند الانتهاء';
      this.root.appendChild(hint);
    } else if ((!s.mobileCustomize || !visible) && hint) hint.remove();
    const hasDash = this.save.hasAbility('dash');
    const hasWings = this.save.hasAbility('wings');
    this._setLocked('dash', !hasDash);
    this._setLocked('doubleJump', !hasWings);
    this._setLocked('nova', !this.save.hasAbility('nova'));
  }

  _setLocked(id, locked) {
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

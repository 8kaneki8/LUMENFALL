/**
 * LUMENFALL :: core/audio.js
 * 100% procedurally synthesised audio. There are no sample files to load and no
 * third-party assets, so the soundtrack is original by construction.
 *
 * Architecture
 *   source -> sfxBus | musicBus | ambBus -> masterGain -> compressor -> out
 *
 * The music engine is a 16th-note look-ahead scheduler: themes are described as
 * data (scale, chord progression, tempo, layer mix) and layers are gated by an
 * `intensity` value the gameplay layer drives (calm exploring -> combat).
 */

const A4 = 440;
export const midiToFreq = (m) => A4 * Math.pow(2, (m - 69) / 12);

/** Scale degree tables (semitones from the root). */
export const SCALES = {
  aeolian:   [0, 2, 3, 5, 7, 8, 10],
  dorian:    [0, 2, 3, 5, 7, 9, 10],
  phrygian:  [0, 1, 3, 5, 7, 8, 10],
  lydian:    [0, 2, 4, 6, 7, 9, 11],
  mixolydian:[0, 2, 4, 5, 7, 9, 10],
  minorPent: [0, 3, 5, 7, 10],
  majorPent: [0, 2, 4, 7, 9],
  wholeTone: [0, 2, 4, 6, 8, 10],
  harmonicMin:[0, 2, 3, 5, 7, 8, 11],
};

/**
 * Themes. `prog` are semitone offsets from `root` applied per bar.
 * Layer amplitudes are the *maximum*; intensity scales them.
 */
export const THEMES = {
  menu: {
    root: 57, scale: 'aeolian', bpm: 66, prog: [0, -4, -3, -5], swing: 0.06,
    layers: { pad: 0.30, bass: 0.20, arp: 0.09, bells: 0.16, drums: 0.00 },
    filter: 1400,
  },
  intro: {
    root: 45, scale: 'aeolian', bpm: 52, prog: [0, 0, 3, -2], swing: 0,
    layers: { pad: 0.36, bass: 0.16, arp: 0.05, bells: 0.10, drums: 0.00 },
    filter: 900,
  },
  ashen: {
    root: 52, scale: 'minorPent', bpm: 94, prog: [0, 0, -4, -5], swing: 0.04,
    layers: { pad: 0.24, bass: 0.34, arp: 0.20, bells: 0.12, drums: 0.32 },
    filter: 1800,
  },
  glow: {
    root: 55, scale: 'dorian', bpm: 90, prog: [0, 3, -2, -5], swing: 0.08,
    layers: { pad: 0.30, bass: 0.26, arp: 0.26, bells: 0.26, drums: 0.22 },
    filter: 2400,
  },
  cistern: {
    root: 48, scale: 'aeolian', bpm: 72, prog: [0, -4, -7, -5], swing: 0,
    layers: { pad: 0.34, bass: 0.22, arp: 0.14, bells: 0.24, drums: 0.12 },
    filter: 1200,
  },
  tower: {
    root: 50, scale: 'phrygian', bpm: 104, prog: [0, -2, -4, -6], swing: 0.05,
    layers: { pad: 0.26, bass: 0.34, arp: 0.26, bells: 0.32, drums: 0.34 },
    filter: 2000,
  },
  spire: {
    root: 45, scale: 'wholeTone', bpm: 82, prog: [0, 6, 3, -1], swing: 0,
    layers: { pad: 0.38, bass: 0.30, arp: 0.26, bells: 0.36, drums: 0.22 },
    filter: 1500,
  },
  boss: {
    root: 43, scale: 'phrygian', bpm: 138, prog: [0, 0, 5, 3], swing: 0,
    layers: { pad: 0.26, bass: 0.44, arp: 0.38, bells: 0.14, drums: 0.52 },
    filter: 2600,
  },
  bossFinal: {
    root: 41, scale: 'harmonicMin', bpm: 150, prog: [0, 1, -1, 4], swing: 0,
    layers: { pad: 0.34, bass: 0.48, arp: 0.44, bells: 0.30, drums: 0.60 },
    filter: 3000,
  },
  victory: {
    root: 60, scale: 'lydian', bpm: 98, prog: [0, 4, 5, 7], swing: 0.06,
    layers: { pad: 0.30, bass: 0.26, arp: 0.30, bells: 0.44, drums: 0.24 },
    filter: 2600,
  },
  defeat: {
    root: 45, scale: 'aeolian', bpm: 54, prog: [0, -3, -5, -7], swing: 0,
    layers: { pad: 0.32, bass: 0.20, arp: 0.06, bells: 0.14, drums: 0.00 },
    filter: 700,
  },
};

/** Ambience beds per biome. */
export const AMBIENCE = {
  none:      { rate: 0,   tone: 0,   q: 0, lp: 400, gain: 0 },
  wind:      { lp: 520,  q: 0.6, gain: 0.16, lfo: 0.07, tone: 0.10 },   // ashen rampart
  forest:    { lp: 900,  q: 1.4, gain: 0.13, lfo: 0.11, tone: 0.18 },   // glowwood
  water:     { lp: 1250, q: 0.9, gain: 0.15, lfo: 0.05, tone: 0.08 },   // cistern
  highWind:  { lp: 1600, q: 0.7, gain: 0.20, lfo: 0.16, tone: 0.22 },   // bell tower
  void:      { lp: 240,  q: 2.2, gain: 0.19, lfo: 0.03, tone: 0.30 },   // crown spire
};

/**
 * Background music is disabled in this build at the player's request: themes
 * are never started, so the game ships with ambience and sound effects only.
 */
export const MUSIC_ENABLED = false;

export class Audio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.failed = false;
    this.master = null;
    this.comp = null;
    this.buses = {};
    this.volumes = { master: 0.9, music: 0.7, sfx: 0.85, ambient: 0.6 };
    this.muted = false;

    // music state
    this.theme = null;
    this.themeId = null;
    this.intensity = 0.5;
    this._targetIntensity = 0.5;
    this._step = 0;
    this._nextNoteTime = 0;
    this._timer = null;
    this._schedLookahead = 0.16;
    this._schedIntervalMs = 42;
    this._musicGainNode = null;
    this._arpDir = 1;
    this._arpIdx = 0;
    this._barsPlayed = 0;

    // ambience
    this._amb = null;
    this._ambId = 'none';

    this._lastSfxAt = new Map();
  }

  /* ------------------------------------------------------------------ setup */
  init() {
    if (this.ready || this.failed) return this.ready;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { this.failed = true; return false; }
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volumes.master;

      this.comp = ctx.createDynamicsCompressor();
      this.comp.threshold.value = -14;
      this.comp.knee.value = 22;
      this.comp.ratio.value = 3.2;
      this.comp.attack.value = 0.006;
      this.comp.release.value = 0.22;

      this.master.connect(this.comp);
      this.comp.connect(ctx.destination);

      for (const name of ['music', 'sfx', 'ambient']) {
        const g = ctx.createGain();
        g.gain.value = this.volumes[name];
        g.connect(this.master);
        this.buses[name] = g;
      }

      // Global plate-ish reverb built from a decaying noise impulse.
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this._makeImpulse(1.9, 2.6);
      this.reverbGain = ctx.createGain();
      this.reverbGain.gain.value = 0.30;
      this.reverb.connect(this.reverbGain);
      this.reverbGain.connect(this.master);

      this.noiseBuffer = this._makeNoise(2.0);

      this._musicGainNode = this.buses.music;
      this.ready = true;
      this.ctx.onstatechange = () => { /* browsers may suspend; resume() handles it */ };
      return true;
    } catch {
      this.failed = true;
      return false;
    }
  }

  /** Must be called from a user gesture for autoplay policies. */
  async unlock() {
    if (!this.init()) return false;
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch { /* ignore */ }
    }
    return this.ctx.state === 'running';
  }

  get suspended() { return !this.ctx || this.ctx.state !== 'running'; }

  _makeImpulse(dur, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (1 - t * 0.2);
      }
    }
    return buf;
  }

  _makeNoise(dur) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;   // slightly brown for warmth
      d[i] = white * 0.7 + last * 2.2;
    }
    return buf;
  }

  /* --------------------------------------------------------------- volumes */
  setVolume(bus, v) {
    v = Math.max(0, Math.min(1, v));
    this.volumes[bus] = v;
    if (!this.ready) return;
    const node = bus === 'master' ? this.master : this.buses[bus];
    if (!node) return;
    const now = this.ctx.currentTime;
    const target = bus === 'master' && this.muted ? 0 : v;
    node.gain.cancelScheduledValues(now);
    node.gain.setTargetAtTime(target, now, 0.05);
  }

  setMuted(m) {
    this.muted = m;
    this.setVolume('master', this.volumes.master);
  }

  /** Duck music briefly for cinematics / boss intros. */
  duckMusic(amount = 0.45, ms = 900) {
    if (!this.ready) return;
    const g = this._musicGainNode.gain;
    const now = this.ctx.currentTime;
    const base = this.volumes.music;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(base * (1 - amount), now + 0.18);
    g.linearRampToValueAtTime(base, now + ms / 1000);
  }

  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  /* ------------------------------------------------------------- primitives */
  _env(gainNode, t, atk, dec, sus, rel, peak, endT) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t);
    g.linearRampToValueAtTime(peak, t + atk);
    g.linearRampToValueAtTime(peak * sus, t + atk + dec);
    g.setValueAtTime(peak * sus, Math.max(t + atk + dec, endT - rel));
    g.linearRampToValueAtTime(0.0001, endT);
  }

  /**
   * Generic tone voice.
   * @returns {GainNode} the voice output (already connected to a destination)
   */
  _voice(o) {
    const ctx = this.ctx;
    const t = o.t ?? ctx.currentTime;
    const dur = o.dur ?? 0.3;
    const end = t + dur;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    const f0 = o.f0 ?? 440;
    const f1 = o.f1 ?? f0;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) {
      if (o.fcurve === 'lin') osc.frequency.linearRampToValueAtTime(f1, end);
      else osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), end);
    }
    if (o.detune) osc.detune.value = o.detune;

    const g = ctx.createGain();
    this._env(g, t, o.atk ?? 0.006, o.dec ?? dur * 0.35, o.sus ?? 0.35, o.rel ?? Math.min(0.25, dur * 0.4), o.vol ?? 0.3, end);

    let node = osc;
    if (o.filter) {
      const filt = ctx.createBiquadFilter();
      filt.type = o.filterType || 'lowpass';
      filt.frequency.setValueAtTime(o.filter, t);
      if (o.filterEnd) filt.frequency.exponentialRampToValueAtTime(Math.max(40, o.filterEnd), end);
      filt.Q.value = o.q ?? 1;
      node.connect(filt);
      node = filt;
    }
    node.connect(g);

    let out = g;
    if (o.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(p);
      out = p;
    }
    out.connect(o.dest || this.buses.sfx);
    if (o.reverb) {
      const rg = ctx.createGain();
      rg.gain.value = o.reverb;
      out.connect(rg);
      rg.connect(this.reverb);
    }
    osc.start(t);
    osc.stop(end + 0.03);
    if (o.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = o.vibrato.rate || 5.5;
      const lg = ctx.createGain();
      lg.gain.value = o.vibrato.depth || 8;
      lfo.connect(lg);
      lg.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(end + 0.03);
    }
    return out;
  }

  _noiseVoice(o) {
    const ctx = this.ctx;
    const t = o.t ?? ctx.currentTime;
    const dur = o.dur ?? 0.3;
    const end = t + dur;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = o.type || 'bandpass';
    filt.frequency.setValueAtTime(o.f0 ?? 900, t);
    const f1 = o.f1 ?? o.f0 ?? 900;
    if (f1 !== o.f0) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), end);
    filt.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    this._env(g, t, o.atk ?? 0.004, o.dec ?? dur * 0.5, o.sus ?? 0.2, o.rel ?? Math.min(0.4, dur * 0.5), o.vol ?? 0.3, end);
    src.connect(filt); filt.connect(g);
    let out = g;
    if (o.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(); p.pan.value = o.pan; g.connect(p); out = p;
    }
    out.connect(o.dest || this.buses.sfx);
    if (o.reverb) { const rg = ctx.createGain(); rg.gain.value = o.reverb; out.connect(rg); rg.connect(this.reverb); }
    src.start(t);
    src.stop(end + 0.03);
    return out;
  }

  /* ------------------------------------------------------------------- sfx */
  /**
   * @param {string} name
   * @param {{vol?:number,pitch?:number,pan?:number,delay?:number,throttle?:number}} [opts]
   */
  playSfx(name, opts = {}) {
    if (!this.ready || this.muted) return;
    if (opts.throttle) {
      const t = performance.now();
      const last = this._lastSfxAt.get(name) || 0;
      if (t - last < opts.throttle) return;
      this._lastSfxAt.set(name, t);
    }
    const ctx = this.ctx;
    const t = ctx.currentTime + (opts.delay || 0);
    const v = (opts.vol ?? 1) * 0.9;
    const p = opts.pitch ?? 1;
    const pan = opts.pan ?? 0;
    const R = { t, vol: v, pan };

    switch (name) {
      case 'jump':
        this._voice({ ...R, type: 'triangle', f0: 300 * p, f1: 640 * p, dur: 0.16, atk: 0.004, dec: 0.06, sus: 0.4, rel: 0.08, vol: 0.14 * v });
        this._noiseVoice({ ...R, type: 'highpass', f0: 600, f1: 1600, dur: 0.09, vol: 0.05 * v });
        break;
      case 'djump':
        this._voice({ ...R, type: 'triangle', f0: 420 * p, f1: 980 * p, dur: 0.22, atk: 0.004, dec: 0.1, sus: 0.3, rel: 0.12, vol: 0.15 * v, reverb: 0.12 });
        this._voice({ ...R, t: t + 0.05, type: 'sine', f0: 1400 * p, f1: 2200 * p, dur: 0.2, vol: 0.07 * v, reverb: 0.2 });
        break;
      case 'land':
        this._noiseVoice({ ...R, type: 'lowpass', f0: 420, f1: 120, q: 0.9, dur: 0.2, atk: 0.002, dec: 0.12, vol: 0.16 * v });
        this._voice({ ...R, type: 'sine', f0: 130 * p, f1: 60 * p, dur: 0.16, vol: 0.11 * v });
        break;
      case 'step':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 700, f1: 400, q: 1.4, dur: 0.07, vol: 0.05 * v });
        break;
      case 'dash':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 2600, f1: 320, q: 1.1, dur: 0.3, atk: 0.003, dec: 0.16, vol: 0.16 * v, reverb: 0.18 });
        this._voice({ ...R, type: 'sawtooth', f0: 520 * p, f1: 120 * p, dur: 0.26, filter: 2200, filterEnd: 300, q: 4, vol: 0.1 * v });
        break;
      case 'bolt':
        this._voice({ ...R, type: 'triangle', f0: 900 * p, f1: 340 * p, dur: 0.14, atk: 0.002, dec: 0.05, sus: 0.2, rel: 0.07, vol: 0.13 * v, reverb: 0.1 });
        this._noiseVoice({ ...R, type: 'highpass', f0: 1800, f1: 900, dur: 0.08, vol: 0.06 * v });
        break;
      case 'nova':
        this._voice({ ...R, type: 'sine', f0: 820 * p, f1: 70, dur: 0.75, atk: 0.006, dec: 0.28, sus: 0.28, rel: 0.4, vol: 0.2 * v, reverb: 0.45 });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 2200, f1: 180, q: 1.2, dur: 0.6, atk: 0.004, dec: 0.3, vol: 0.15 * v, reverb: 0.3 });
        break;
      case 'hit':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 1500, f1: 500, q: 1.1, dur: 0.11, vol: 0.13 * v });
        this._voice({ ...R, type: 'square', f0: 420 * p, f1: 200, dur: 0.09, vol: 0.07 * v });
        break;
      case 'crit':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 2400, f1: 700, q: 1.4, dur: 0.16, vol: 0.16 * v, reverb: 0.2 });
        this._voice({ ...R, type: 'sawtooth', f0: 700 * p, f1: 220, dur: 0.14, filter: 3000, filterEnd: 500, vol: 0.09 * v });
        break;
      case 'hurt':
        this._voice({ ...R, type: 'sawtooth', f0: 340 * p, f1: 110, dur: 0.34, filter: 1400, filterEnd: 300, q: 5, vol: 0.17 * v });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 900, f1: 200, dur: 0.24, vol: 0.1 * v });
        break;
      case 'death':
        [0, 0.14, 0.3, 0.5].forEach((d, i) => {
          this._voice({ t: t + d, type: 'triangle', f0: midiToFreq(52 - i * 3), dur: 0.55, atk: 0.01, dec: 0.2, sus: 0.3, rel: 0.33, vol: 0.15 * v, reverb: 0.35, pan });
        });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 700, f1: 90, dur: 1.1, atk: 0.02, dec: 0.5, vol: 0.12 * v, reverb: 0.4 });
        break;
      case 'pickup':
        this._voice({ ...R, type: 'triangle', f0: 880 * p, dur: 0.08, vol: 0.11 * v });
        this._voice({ ...R, t: t + 0.07, type: 'triangle', f0: 1320 * p, dur: 0.16, vol: 0.1 * v, reverb: 0.2 });
        break;
      case 'mote':
        this._voice({ ...R, type: 'sine', f0: 1500 * p, f1: 2100 * p, dur: 0.13, atk: 0.002, dec: 0.05, sus: 0.15, rel: 0.07, vol: 0.075 * v, reverb: 0.22 });
        break;
      case 'secret':
        [0, 0.09, 0.18, 0.27].forEach((d, i) => {
          this._voice({ t: t + d, type: 'sine', f0: midiToFreq(72 + [0, 4, 7, 12][i]), dur: 0.5, atk: 0.005, dec: 0.2, sus: 0.25, rel: 0.28, vol: 0.1 * v, reverb: 0.4, pan });
        });
        break;
      case 'checkpoint':
        [0, 0.1, 0.2].forEach((d, i) => {
          this._voice({ t: t + d, type: 'sine', f0: midiToFreq(64 + [0, 5, 9][i]), dur: 0.8, atk: 0.006, dec: 0.3, sus: 0.3, rel: 0.45, vol: 0.11 * v, reverb: 0.5 });
        });
        break;
      case 'unlock':
        [0, 0.11, 0.22, 0.36].forEach((d, i) => {
          this._voice({ t: t + d, type: 'triangle', f0: midiToFreq(56 + [0, 4, 7, 12][i]), dur: 0.7, atk: 0.005, dec: 0.25, sus: 0.3, rel: 0.4, vol: 0.13 * v, reverb: 0.45 });
          this._voice({ t: t + d, type: 'sine', f0: midiToFreq(68 + [0, 4, 7, 12][i]), dur: 0.5, atk: 0.004, dec: 0.2, vol: 0.05 * v, reverb: 0.4 });
        });
        break;
      case 'ui_move':
        this._voice({ ...R, type: 'square', f0: 660 * p, dur: 0.045, atk: 0.002, dec: 0.02, sus: 0.1, rel: 0.02, vol: 0.05 * v });
        break;
      case 'ui_click':
        this._voice({ ...R, type: 'triangle', f0: 780 * p, f1: 1040 * p, dur: 0.09, vol: 0.09 * v });
        this._voice({ ...R, t: t + 0.05, type: 'sine', f0: 1560 * p, dur: 0.12, vol: 0.06 * v, reverb: 0.16 });
        break;
      case 'ui_back':
        this._voice({ ...R, type: 'triangle', f0: 520 * p, f1: 320 * p, dur: 0.14, vol: 0.08 * v });
        break;
      case 'ui_error':
        this._voice({ ...R, type: 'square', f0: 200 * p, f1: 150 * p, dur: 0.18, filter: 900, vol: 0.08 * v });
        break;
      case 'boss_hit':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 900, f1: 220, q: 0.8, dur: 0.3, vol: 0.16 * v, reverb: 0.25 });
        this._voice({ ...R, type: 'sawtooth', f0: 180 * p, f1: 70, dur: 0.28, filter: 1200, filterEnd: 240, q: 6, vol: 0.12 * v });
        break;
      case 'boss_roar':
        this._voice({ ...R, type: 'sawtooth', f0: 96 * p, f1: 44, dur: 1.5, atk: 0.06, dec: 0.5, sus: 0.66, rel: 0.7, filter: 700, filterEnd: 180, q: 7, vol: 0.24 * v, reverb: 0.4, vibrato: { rate: 7.5, depth: 14 } });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 500, f1: 120, dur: 1.5, atk: 0.08, dec: 0.7, vol: 0.16 * v, reverb: 0.45 });
        break;
      case 'boss_phase':
        this._voice({ ...R, type: 'sine', f0: 300 * p, f1: 40, dur: 1.2, atk: 0.01, dec: 0.5, sus: 0.3, rel: 0.6, vol: 0.2 * v, reverb: 0.5 });
        this._noiseVoice({ ...R, type: 'bandpass', f0: 3000, f1: 300, q: 1.6, dur: 1.1, vol: 0.16 * v, reverb: 0.4 });
        break;
      case 'explode':
        this._noiseVoice({ ...R, type: 'lowpass', f0: 1800, f1: 100, q: 0.9, dur: 0.7, atk: 0.003, dec: 0.35, vol: 0.2 * v, reverb: 0.3 });
        this._voice({ ...R, type: 'sine', f0: 180 * p, f1: 34, dur: 0.8, vol: 0.18 * v, reverb: 0.3 });
        break;
      case 'gate':
        this._voice({ ...R, type: 'sine', f0: 120 * p, f1: 44, dur: 1.0, atk: 0.012, dec: 0.45, sus: 0.3, rel: 0.5, vol: 0.18 * v, reverb: 0.4 });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 600, f1: 140, dur: 0.9, vol: 0.12 * v, reverb: 0.35 });
        break;
      case 'splash':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 1400, f1: 500, q: 0.8, dur: 0.45, atk: 0.003, dec: 0.22, vol: 0.14 * v, reverb: 0.2 });
        break;
      case 'heal':
        this._voice({ ...R, type: 'sine', f0: 660 * p, f1: 1320 * p, dur: 0.5, atk: 0.02, dec: 0.2, sus: 0.4, rel: 0.28, vol: 0.1 * v, reverb: 0.35 });
        break;
      case 'wings':
        this._noiseVoice({ ...R, type: 'bandpass', f0: 1800, f1: 900, q: 2.2, dur: 0.22, vol: 0.08 * v, reverb: 0.14 });
        break;
      case 'victory':
        [0, 0.16, 0.32, 0.48, 0.66].forEach((d, i) => {
          this._voice({ t: t + d, type: 'triangle', f0: midiToFreq(60 + [0, 4, 7, 12, 16][i]), dur: 1.1, atk: 0.006, dec: 0.4, sus: 0.3, rel: 0.7, vol: 0.13 * v, reverb: 0.5 });
        });
        break;
      case 'defeat':
        [0, 0.22, 0.46].forEach((d, i) => {
          this._voice({ t: t + d, type: 'triangle', f0: midiToFreq(57 - [0, 5, 9][i]), dur: 1.4, atk: 0.03, dec: 0.5, sus: 0.4, rel: 0.85, vol: 0.13 * v, reverb: 0.55 });
        });
        this._noiseVoice({ ...R, type: 'lowpass', f0: 400, f1: 80, dur: 1.8, atk: 0.1, dec: 0.9, vol: 0.1 * v, reverb: 0.5 });
        break;
      case 'achievement':
        [0, 0.1, 0.2].forEach((d, i) => {
          this._voice({ t: t + d, type: 'sine', f0: midiToFreq(76 + [0, 4, 9][i]), dur: 0.7, atk: 0.004, dec: 0.26, sus: 0.3, rel: 0.42, vol: 0.1 * v, reverb: 0.45 });
        });
        break;
      case 'warn':
        this._voice({ ...R, type: 'square', f0: 880 * p, f1: 880 * p, dur: 0.1, vol: 0.07 * v });
        this._voice({ ...R, t: t + 0.13, type: 'square', f0: 880 * p, dur: 0.1, vol: 0.07 * v });
        break;
      default:
        this._voice({ ...R, type: 'triangle', f0: 440 * p, dur: 0.1, vol: 0.06 * v });
    }
  }

  /* ----------------------------------------------------------------- music */
  get currentThemeId() { return this.themeId; }

  /**
   * Start a theme, cross-fading out whatever is playing.
   * @param {string} id key of THEMES, or 'none' to stop
   * @param {{fade?:number, intensity?:number}} [opts]
   */
  playTheme(id, opts = {}) {
    // Music is disabled in this build — never start a theme.
    if (!MUSIC_ENABLED) return;
    if (!this.ready) return;
    if (id === this.themeId && this.theme) return;
    if (id === 'none' || !THEMES[id]) {
      this.stopMusic(opts.fade ?? 0.8);
      return;
    }
    const fade = opts.fade ?? 1.2;
    this._themeToken = (this._themeToken || 0) + 1;
    const token = this._themeToken;
    if (this._musicGainNode && this.theme) {
      const now = this.ctx.currentTime;
      const g = this._musicGainNode.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0.0001, now + fade * 0.5);
      setTimeout(() => {
        if (token !== this._themeToken) return;
        this._actuallyStart(id, opts.intensity);
      }, fade * 500);
    } else {
      this._actuallyStart(id, opts.intensity);
    }
  }

  _actuallyStart(id, intensity) {
    if (!this.ready) return;
    this.themeId = id;
    this.theme = THEMES[id];
    this._step = 0;
    this._bar = 0;
    this._barsPlayed = 0;
    this._arpIdx = 0;
    this._arpDir = 1;
    this.intensity = intensity ?? 0.5;
    this._targetIntensity = this.intensity;
    const now = this.ctx.currentTime;
    const g = this._musicGainNode.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.linearRampToValueAtTime(this.volumes.music, now + 1.4);
    this._nextNoteTime = now + 0.05;
    if (!this._timer) {
      this._timer = setInterval(() => this._scheduler(), this._schedIntervalMs);
    }
  }

  stopMusic(fade = 0.8) {
    if (!this.ready) return;
    this.theme = null;
    this.themeId = null;
    const g = this._musicGainNode.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0.0001, now + fade);
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }

  stopAllMusic() { this.stopMusic(0.15); }

  /** 0 = calm, 1 = full combat. Drives layer gains and drum density. */
  setIntensity(v) { this._targetIntensity = Math.max(0, Math.min(1, v)); }

  _scheduler() {
    if (!this.ready || !this.theme) return;
    const ctx = this.ctx;
    const spb = 60 / this.theme.bpm;
    const stepDur = spb / 4;
    while (this._nextNoteTime < ctx.currentTime + this._schedLookahead) {
      this._scheduleStep(this._step, this._nextNoteTime, stepDur);
      this._nextNoteTime += stepDur;
      this._step = (this._step + 1) % 16;
      if (this._step === 0) this._barsPlayed++;
    }
    // Smoothed intensity.
    this.intensity += (this._targetIntensity - this.intensity) * 0.08;
  }

  _scheduleStep(step, t, stepDur) {
    const th = this.theme;
    const inten = this.intensity;
    const bar = Math.floor(this._barsPlayed);
    const progIdx = bar % th.prog.length;
    const offset = th.prog[progIdx];
    const root = th.root + offset;
    const scale = SCALES[th.scale] || SCALES.aeolian;
    const L = th.layers;

    const degree = (d, oct = 0) => {
      const n = scale.length;
      const idx = ((d % n) + n) % n;
      const octShift = Math.floor(d / n) + oct;
      return root + scale[idx] + octShift * 12;
    };
    const swing = th.swing ? (step % 2 === 1 ? th.swing * stepDur * 0.5 : 0) : 0;
    const ts = t + swing;
    const dest = this.buses.music;
    const R = (v) => ({ t: ts, dest, vol: v, pan: 0, reverb: 0.22 });

    /* ---- pad: sustained triad on the bar, present at all intensities */
    if (step === 0) {
      const dur = stepDur * 16 * 0.98;
      const fifthUp = scale.includes(7) ? 7 : 6;
      const third = scale.includes(4) ? 4 : 3;
      [root, root + third, root + fifthUp].forEach((m, i) => {
        for (const det of [-6, 6]) {
          this._voice({
            t: ts, dest, vol: (L.pad / 2) * (0.85 + inten * 0.15) * 0.5,
            type: 'sawtooth', f0: midiToFreq(m), dur,
            atk: 0.5, dec: 0.6, sus: 0.75, rel: 1.5,
            filter: th.filter, filterEnd: th.filter * (0.7 + inten * 0.6), q: 1.1,
            detune: det, pan: (i - 1) * 0.35, reverb: 0.5,
          });
        }
      });
      // Sub reinforcement.
      this._voice({ t: ts, dest, vol: L.pad * 0.35, type: 'sine', f0: midiToFreq(root - 12), dur, atk: 0.4, dec: 0.8, sus: 0.6, rel: 1.4 });
    }

    /* ---- bass: root emphasis on beats 1 and 3 (+ pickup) */
    if (L.bass > 0) {
      const hits = inten > 0.55 ? [0, 3, 6, 8, 11, 14] : [0, 6, 8, 14];
      if (hits.includes(step)) {
        const m = root - 24 + (step === 11 ? 3 : 0);
        this._voice({
          t: ts, dest, vol: L.bass * (0.4 + 0.6 * inten) * 0.32,
          type: 'triangle', f0: midiToFreq(m), dur: stepDur * 1.8,
          atk: 0.008, dec: 0.08, sus: 0.6, rel: 0.14,
          filter: 420 + inten * 260, q: 4,
        });
        this._voice({ t: ts, dest, vol: L.bass * 0.16, type: 'square', f0: midiToFreq(m), dur: stepDur * 1.4, atk: 0.006, dec: 0.06, sus: 0.4, rel: 0.1, filter: 900, q: 3 });
      }
    }

    /* ---- arpeggio: 8ths walking the scale */
    if (L.arp > 0 && inten > 0.22 && step % 2 === 0) {
      this._arpIdx += this._arpDir;
      if (this._arpIdx >= 5) { this._arpIdx = 4; this._arpDir = -1; }
      if (this._arpIdx <= -2) { this._arpIdx = -1; this._arpDir = 1; }
      const m = degree(this._arpIdx, 2);
      this._voice({
        t: ts, dest, vol: L.arp * (inten - 0.15) * 0.24,
        type: 'triangle', f0: midiToFreq(m), dur: stepDur * 1.2,
        atk: 0.003, dec: 0.05, sus: 0.25, rel: 0.1,
        filter: 2600, q: 2, pan: this._arpDir > 0 ? -0.3 : 0.3, reverb: 0.3,
      });
    }

    /* ---- bells: sparse crystalline accents */
    if (L.bells > 0 && (step === 2 || step === 10 || (step === 6 && this._barsPlayed % 2 === 1))) {
      const notes = [7, 9, 12, 14, 16, 19];
      const m = root + notes[Math.floor((this._barsPlayed * 3 + step) % notes.length)];
      this._voice({
        t: ts, dest, vol: L.bells * 0.15, type: 'sine', f0: midiToFreq(m),
        dur: 1.4, atk: 0.004, dec: 0.5, sus: 0.06, rel: 0.85,
        pan: ((step % 4) - 1.5) * 0.3, reverb: 0.6,
      });
      this._voice({ t: ts, dest, vol: L.bells * 0.05, type: 'sine', f0: midiToFreq(m + 12), dur: 0.9, atk: 0.003, dec: 0.3, sus: 0.05, rel: 0.55, reverb: 0.5 });
    }

    /* ---- drums */
    if (L.drums > 0) {
      const d = L.drums * (0.3 + 0.7 * inten);
      if (step === 0 || step === 8 || (inten > 0.6 && step === 11)) {
        this._voice({ t: ts, dest, vol: 0.3 * d, type: 'sine', f0: 150, f1: 42, dur: 0.24, atk: 0.002, dec: 0.1, sus: 0.2, rel: 0.12 });
        this._noiseVoice({ t: ts, dest, vol: 0.07 * d, type: 'lowpass', f0: 900, f1: 120, dur: 0.1, atk: 0.001, dec: 0.05, sus: 0.1, rel: 0.05 });
      }
      if (step === 4 || step === 12) {
        this._noiseVoice({ t: ts, dest, vol: 0.11 * d, type: 'bandpass', f0: 1900, q: 0.8, dur: 0.16, atk: 0.001, dec: 0.07, sus: 0.1, rel: 0.09 });
        this._voice({ t: ts, dest, vol: 0.05 * d, type: 'triangle', f0: 240, dur: 0.1, atk: 0.001, dec: 0.04, sus: 0.1, rel: 0.05 });
      }
      if (inten > 0.35 && step % 2 === 1) {
        this._noiseVoice({ t: ts, dest, vol: 0.035 * d, type: 'highpass', f0: 7000, dur: 0.05, atk: 0.001, dec: 0.02, sus: 0.05, rel: 0.02 });
      }
      // Boss pressure: extra tom hits at high intensity.
      if (inten > 0.8 && (step === 6 || step === 14)) {
        this._voice({ t: ts, dest, vol: 0.12 * d, type: 'sine', f0: 210, f1: 110, dur: 0.2, atk: 0.002, dec: 0.08, sus: 0.2, rel: 0.1 });
      }
    }
  }

  /* -------------------------------------------------------------- ambience */
  /**
   * @param {string} id key of AMBIENCE
   */
  playAmbience(id) {
    if (!this.ready) { this._ambId = id; return; }
    if (id === this._ambId && this._amb) return;
    this._stopAmbience();
    this._ambId = id;
    const cfg = AMBIENCE[id];
    if (!cfg || cfg.gain <= 0) return;

    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = cfg.lp;
    filt.Q.value = cfg.q;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    const now = ctx.currentTime;
    g.gain.linearRampToValueAtTime(cfg.gain, now + 2.2);

    // Slow LFO on the cutoff gives the bed movement.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = cfg.lfo || 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = cfg.lp * 0.45;
    lfo.connect(lfoGain);
    lfoGain.connect(filt.frequency);

    // A quiet tonal drone adds place-specific colour.
    let drone = null, droneGain = null, dlfo = null;
    if (cfg.tone > 0) {
      drone = ctx.createOscillator();
      drone.type = 'sine';
      drone.frequency.value = id === 'void' ? 41 : id === 'water' ? 87 : 110;
      droneGain = ctx.createGain();
      droneGain.gain.value = cfg.tone * 0.09;
      dlfo = ctx.createOscillator();
      dlfo.frequency.value = 0.045;
      const dg = ctx.createGain();
      dg.gain.value = 3;
      dlfo.connect(dg); dg.connect(drone.frequency);
      dlfo.start(now);
      drone.connect(droneGain);
      droneGain.connect(this.buses.ambient);
      drone.start(now);
    }

    src.connect(filt); filt.connect(g); g.connect(this.buses.ambient);
    src.start(now); lfo.start(now);
    this._amb = { src, filt, g, lfo, drone, droneGain, dlfo };
  }

  _stopAmbience() {
    if (!this._amb) return;
    const { src, filt, g, lfo, drone, droneGain, dlfo } = this._amb;
    const now = this.ctx.currentTime;
    try {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
      g.gain.linearRampToValueAtTime(0.0001, now + 0.8);
    } catch { /* gain automation may already be disconnected */ }
    // Stop every oscillator, including the drone's pitch-modulation LFO.
    for (const node of [src, lfo, drone, dlfo]) {
      if (!node) continue;
      try { node.stop(now + 0.9); } catch { /* already stopped */ }
    }
    // Release graph references once the fade has completed.
    try {
      src.onended = () => { try { src.disconnect(); filt.disconnect(); g.disconnect(); } catch {} };
      lfo.onended = () => { try { lfo.disconnect(); } catch {} };
      if (drone) drone.onended = () => { try { drone.disconnect(); droneGain?.disconnect(); } catch {} };
      if (dlfo) dlfo.onended = () => { try { dlfo.disconnect(); } catch {} };
    } catch { /* nodes may already be closed */ }
    this._amb = null;
  }

  stopAmbience() { this._stopAmbience(); this._ambId = 'none'; }

  /** Tear everything down (used when the tab is hidden or on scene teardown). */
  silenceAll(fade = 0.2) {
    this.stopMusic(fade);
    this.stopAmbience();
  }
}

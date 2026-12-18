/**
 * LUMENFALL :: scenes/worldmap.js
 * Interactive world map view used by MenuScene's 'map' screen.
 *
 * The view is data-driven and knows nothing about levels.js / save.js:
 * MenuScene (or the coordinator) feeds it nodes + links via setData(),
 * and reacts to onSelect / onLaunch callbacks. That keeps the map usable
 * with the fallback stage chain today and with src/world/regions.js data
 * (see normalizeRegions below) once that module lands.
 *
 * Node shape:
 *   { id, x, y,                    // world coords (any scale, ~0..1000 x 0..440)
 *     kind: 'stage'|'region'|'checkpoint'|'boss'|'ability',
 *     state: 'cleared'|'unlocked'|'locked'|'mystery',
 *     label, sub,                  // already-localised strings
 *     stageIndex, checkpoint,      // launch target (optional)
 *     biome, objective, icon }
 * Link shape: { from, to, state? }  // node ids; state defaults to target state
 *
 * Controls: arrows/WASD/stick move selection to the nearest node in that
 * direction (falling back to chain order), DASH/SPECIAL or +/- zoom,
 * MAP toggles fit/focus, drag pans, wheel zooms at the cursor, pinch
 * zooms, tap selects, double-tap / CONFIRM launches an unlocked node.
 */

import { clamp, clamp01, damp, TAU } from '../core/util.js';
import { UI, text, panel, drawGlyph } from '../ui/ui.js';
import { getBiome } from '../render/parallax.js';

export const MAP_VIEW = { x: 16, y: 58, w: 608, h: 232 };

const STATE_COLOR = {
  cleared: '#7ef0b0',
  unlocked: '#ffb347',
  locked: '#5a6480',
  mystery: '#3d4560',
};

export class WorldMapView {
  /**
   * @param {object} [opts]
   * @param {(node:object)=>void} [opts.onSelect]
   * @param {(node:object)=>void} [opts.onLaunch] unlocked stage-like node confirmed
   * @param {(node:object)=>void} [opts.onLocked] locked/mystery node confirmed
   */
  constructor(opts = {}) {
    this.onSelect = opts.onSelect || null;
    this.onLaunch = opts.onLaunch || null;
    this.onLocked = opts.onLocked || null;
    this.nodes = [];
    this.links = [];
    this.byId = new Map();
    this.selectedId = null;
    this.objectiveId = null;
    // Camera in world coords; zoom = screen px per world unit.
    this.cam = { x: 500, y: 220, zoom: 0.58 };
    this.camT = { ...this.cam };
    this._pointers = new Map();
    this._drag = null;
    this._pinch = null;
    this._lastTap = { id: null, at: 0 };
    this._focusPulse = 0;
  }

  setData({ nodes = [], links = [], objectiveId = null, selectId = null } = {}) {
    this.nodes = nodes;
    this.byId = new Map(nodes.map((n) => [n.id, n]));
    this.links = links.filter((l) => this.byId.has(l.from) && this.byId.has(l.to));
    this.objectiveId = objectiveId;
    const keep = selectId || this.selectedId;
    const first = nodes.find((n) => n.id === keep)
      || nodes.find((n) => n.id === objectiveId)
      || nodes.find((n) => n.kind === 'stage')
      || nodes[0];
    this.selectedId = first ? first.id : null;
    if (first) this._focusOn(first, true);
    return this;
  }

  get selected() { return this.byId.get(this.selectedId) || null; }

  select(id, { focus = true, silent = false } = {}) {
    const node = this.byId.get(id);
    if (!node) return false;
    const changed = id !== this.selectedId;
    this.selectedId = id;
    this._focusPulse = 1;
    if (focus) this._focusOn(node);
    if (changed && !silent && this.onSelect) this.onSelect(node);
    return changed;
  }

  _focusOn(node, snap = false) {
    this.camT.x = node.x;
    this.camT.y = node.y;
    if (snap) { this.cam.x = node.x; this.cam.y = node.y; }
  }

  /** Frame every node inside the viewport. */
  fitAll() {
    if (!this.nodes.length) return;
    const xs = this.nodes.map((n) => n.x), ys = this.nodes.map((n) => n.y);
    const minX = Math.min(...xs) - 70, maxX = Math.max(...xs) + 70;
    const minY = Math.min(...ys) - 60, maxY = Math.max(...ys) + 60;
    this.camT.x = (minX + maxX) / 2;
    this.camT.y = (minY + maxY) / 2;
    this.camT.zoom = clamp(Math.min(MAP_VIEW.w / (maxX - minX), MAP_VIEW.h / (maxY - minY)), 0.3, 1.6);
  }

  zoomBy(factor, anchor = null) {
    const before = anchor ? this.screenToWorld(anchor.x, anchor.y) : null;
    this.camT.zoom = clamp(this.camT.zoom * factor, 0.3, 2.2);
    if (before && anchor) {
      // Keep the world point under the cursor pinned while zooming.
      const after = this.screenToWorld(anchor.x, anchor.y, this.camT);
      this.camT.x += before.x - after.x;
      this.camT.y += before.y - after.y;
    }
  }

  worldToScreen(wx, wy, cam = this.cam) {
    return {
      x: MAP_VIEW.x + MAP_VIEW.w / 2 + (wx - cam.x) * cam.zoom,
      y: MAP_VIEW.y + MAP_VIEW.h / 2 + (wy - cam.y) * cam.zoom,
    };
  }

  screenToWorld(sx, sy, cam = this.cam) {
    return {
      x: cam.x + (sx - MAP_VIEW.x - MAP_VIEW.w / 2) / cam.zoom,
      y: cam.y + (sy - MAP_VIEW.y - MAP_VIEW.h / 2) / cam.zoom,
    };
  }

  /* -------------------------------------------------------------- update */
  /**
   * @returns {{moved:boolean, confirmed:object|null}}
   */
  update(dt, input) {
    const out = { moved: false, confirmed: null };
    this._focusPulse = Math.max(0, this._focusPulse - dt * 2.2);
    // Smooth camera.
    this.cam.x = damp(this.cam.x, this.camT.x, 7, dt);
    this.cam.y = damp(this.cam.y, this.camT.y, 7, dt);
    this.cam.zoom = damp(this.cam.zoom, this.camT.zoom, 8, dt);

    if (!input) return out;
    const nav = typeof input.nav === 'function' ? input.nav() : { x: 0, y: 0 };
    if (nav.x || nav.y) out.moved = this._moveSelection(nav.x, nav.y);
    if (input.justPressed && input.justPressed('DASH')) this.zoomBy(1 / 1.22);
    if (input.justPressed && input.justPressed('SPECIAL')) this.zoomBy(1.22);
    if (input.justPressed && input.justPressed('MAP')) {
      if (this.camT.zoom < 0.72 && this.selected) { this.camT.zoom = 0.95; this._focusOn(this.selected); }
      else this.fitAll();
    }
    if (input.justPressed && (input.justPressed('CONFIRM') || input.justPressed('INTERACT'))) {
      out.confirmed = this._confirm();
    }
    return out;
  }

  _confirm() {
    const node = this.selected;
    if (!node) return null;
    if (node.state === 'unlocked' || node.state === 'cleared') {
      if (this.onLaunch) this.onLaunch(node);
    } else if (this.onLocked) this.onLocked(node);
    return node;
  }

  _moveSelection(dx, dy) {
    const cur = this.selected;
    if (!cur) return false;
    // Prefer the nearest node inside a directional cone.
    let best = null, bestScore = Infinity;
    for (const n of this.nodes) {
      if (n === cur) continue;
      const vx = n.x - cur.x, vy = n.y - cur.y;
      const along = vx * dx + vy * dy;
      if (along <= 4) continue;
      const perp = Math.abs(vx * dy - vy * dx);
      if (perp > along * 1.9 + 30) continue;
      const score = along + perp * 1.6 + (n.kind === 'stage' || n.kind === 'region' ? 0 : 90);
      if (score < bestScore) { bestScore = score; best = n; }
    }
    if (!best) {
      // Fall back to chain order so Down/Right always advances the journey.
      const stages = this.nodes.filter((n) => n.kind === 'stage' || n.kind === 'region');
      const i = stages.indexOf(cur);
      const step = (dx + dy) > 0 ? 1 : -1;
      best = stages[clamp(i + step, 0, stages.length - 1)] || null;
      if (best === cur) best = null;
    }
    return best ? this.select(best.id) : false;
  }

  /* ------------------------------------------------------------- pointer */
  _nodeAt(sx, sy) {
    let best = null, bestD = 30;
    for (const n of this.nodes) {
      const p = this.worldToScreen(n.x, n.y);
      const d = Math.hypot(p.x - sx, p.y - sy);
      const reach = (n.kind === 'stage' || n.kind === 'region' ? 26 : 20);
      if (d < reach && d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  pointerDown(x, y, id = 1) {
    this._pointers.set(id, { x, y });
    if (this._pointers.size === 2) {
      const [a, b] = [...this._pointers.values()];
      this._pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.camT.zoom };
      this._drag = null;
    } else {
      this._drag = { x, y, camX: this.camT.x, camY: this.camT.y, moved: 0 };
    }
  }

  pointerMove(x, y, id = 1) {
    if (!this._pointers.has(id)) return;
    this._pointers.set(id, { x, y });
    if (this._pinch && this._pointers.size === 2) {
      const [a, b] = [...this._pointers.values()];
      const d = Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
      this.camT.zoom = clamp(this._pinch.zoom * (d / this._pinch.d), 0.3, 2.2);
      return;
    }
    if (this._drag) {
      const dx = x - this._drag.x, dy = y - this._drag.y;
      this._drag.moved = Math.max(this._drag.moved, Math.hypot(dx, dy));
      if (this._drag.moved > 5) {
        this.camT.x = this._drag.camX - dx / this.camT.zoom;
        this.camT.y = this._drag.camY - dy / this.camT.zoom;
      }
    }
  }

  /** @returns {object|null} node tapped (selection already applied) */
  pointerUp(x, y, id = 1) {
    const wasDrag = this._drag && this._drag.moved > 6;
    this._pointers.delete(id);
    if (this._pointers.size < 2) this._pinch = null;
    this._drag = null;
    if (wasDrag) return null;
    const node = this._nodeAt(x, y);
    if (!node) return null;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const doubleTap = this._lastTap.id === node.id && now - this._lastTap.at < 420;
    this._lastTap = { id: node.id, at: now };
    this.select(node.id);
    if (doubleTap) this._confirm();
    return node;
  }

  wheel(x, y, deltaY) {
    this.zoomBy(deltaY < 0 ? 1.13 : 1 / 1.13, { x, y });
  }

  /* ---------------------------------------------------------------- draw */
  draw(ctx, t, opts = {}) {
    const { legend = null } = opts;
    const V = MAP_VIEW;
    panel(ctx, V.x, V.y, V.w, V.h, {
      r: 12, fill: 'rgba(6,9,17,0.78)', border: 'rgba(159,243,255,0.16)',
      wash: 'rgba(159,243,255,0.05)',
    });
    ctx.save();
    ctx.beginPath();
    ctx.rect(V.x + 2, V.y + 2, V.w - 4, V.h - 4);
    ctx.clip();

    this._drawTerrain(ctx, t);
    this._drawLinks(ctx, t);
    for (const n of this.nodes) if (n.id !== this.selectedId) this._drawNode(ctx, n, t, false);
    if (this.selected) this._drawNode(ctx, this.selected, t, true);

    // Soft inner vignette so nodes near the edge stay readable.
    const g = ctx.createRadialGradient(V.x + V.w / 2, V.y + V.h / 2, V.h * 0.32, V.x + V.w / 2, V.y + V.h / 2, V.w * 0.62);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(3,4,9,0.55)');
    ctx.fillStyle = g;
    ctx.fillRect(V.x, V.y, V.w, V.h);
    ctx.restore();

    // Zoom readout + legend.
    text(ctx, `${Math.round(this.cam.zoom * 100)}%`, V.x + V.w - 12, V.y + 14, {
      size: 9, align: 'right', color: UI.faint, weight: 700, font: UI.mono,
    });
    if (legend) {
      let lx = V.x + 14;
      for (const [kind, label, color] of legend) {
        drawGlyph(ctx, kind, lx + 6, V.y + 14, 13, color);
        text(ctx, label, lx + 16, V.y + 14, { size: 8.5, color: UI.dim, weight: 600 });
        lx += 24 + label.length * 5.4;
      }
    }
  }

  _drawTerrain(ctx, t) {
    // One soft landmass glow per stage/region, tinted by its biome.
    for (const n of this.nodes) {
      if (n.kind !== 'stage' && n.kind !== 'region') continue;
      const p = this.worldToScreen(n.x, n.y);
      const r = 128 * this.cam.zoom;
      if (p.x < MAP_VIEW.x - r || p.x > MAP_VIEW.x + MAP_VIEW.w + r) continue;
      const biome = getBiome(n.biome || 'ashen');
      const col = biome.sky[biome.sky.length - 1] || '#334';
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, hexA(col, n.state === 'mystery' ? 0.10 : 0.34));
      g.addColorStop(0.72, hexA(col, 0.10));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 8 * this.cam.zoom, r, r * 0.62, 0, 0, TAU);
      ctx.fill();
      // Drifting contour rings suggest coastlines / elevation.
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = biome.fog || '#9ff3ff';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.ellipse(p.x, p.y + 8 * this.cam.zoom, r * (0.42 + i * 0.2), r * (0.26 + i * 0.13),
          Math.sin(t * 0.12 + n.x) * 0.06, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawLinks(ctx, t) {
    for (const l of this.links) {
      const a = this.byId.get(l.from), b = this.byId.get(l.to);
      const pa = this.worldToScreen(a.x, a.y), pb = this.worldToScreen(b.x, b.y);
      const state = l.state || b.state;
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2 - Math.hypot(pb.x - pa.x, pb.y - pa.y) * 0.14;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.quadraticCurveTo(mx, my, pb.x, pb.y);
      if (state === 'cleared') {
        ctx.strokeStyle = 'rgba(126,240,176,0.75)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([]);
      } else if (state === 'unlocked') {
        ctx.strokeStyle = 'rgba(255,179,71,0.9)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = -t * 26; // marching ants toward the objective
      } else {
        ctx.strokeStyle = 'rgba(110,124,160,0.34)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 7]);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawNode(ctx, n, t, selected) {
    const p = this.worldToScreen(n.x, n.y);
    const big = n.kind === 'stage' || n.kind === 'region';
    const r = (big ? 17 : 11) * clamp(this.cam.zoom + 0.25, 0.7, 1.35);
    const col = STATE_COLOR[n.state] || UI.dim;
    const mystery = n.state === 'mystery';

    // Objective beacon.
    if (n.id === this.objectiveId || n.objective) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      ctx.save();
      ctx.globalAlpha = 0.35 + pulse * 0.4;
      ctx.strokeStyle = UI.ember;
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 7 + pulse * 5, 0, TAU); ctx.stroke();
      ctx.restore();
      drawGlyph(ctx, 'objective', p.x, p.y - r - 15 - pulse * 3, 15, UI.ember);
    }

    ctx.save();
    if (selected) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.4);
      ctx.globalAlpha = 0.55 + pulse * 0.35;
      ctx.strokeStyle = '#fff6dd';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 4.5 + this._focusPulse * 6, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // Medallion.
    const g = ctx.createRadialGradient(p.x, p.y - r * 0.4, 1, p.x, p.y, r);
    g.addColorStop(0, mystery ? 'rgba(30,36,56,0.96)' : 'rgba(24,30,52,0.96)');
    g.addColorStop(1, 'rgba(7,10,19,0.96)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = selected ? 2.2 : 1.5;
    ctx.globalAlpha = mystery ? 0.55 : 0.95;
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (mystery) {
      text(ctx, '؟', p.x, p.y + 1, { size: r * 1.05, align: 'center', color: UI.faint, weight: 700 });
    } else if (n.state === 'locked' && big) {
      drawGlyph(ctx, 'lock', p.x, p.y, r * 1.15, col);
    } else {
      const icon = n.icon || (n.kind === 'boss' ? 'boss'
        : n.kind === 'checkpoint' ? 'checkpoint'
        : n.kind === 'ability' ? 'ability' : 'flame');
      drawGlyph(ctx, icon, p.x, p.y, r * 1.25, col, n.state === 'locked' ? 0.6 : 1);
    }
    if (n.state === 'cleared' && big) {
      ctx.fillStyle = 'rgba(7,10,19,0.92)';
      ctx.beginPath(); ctx.arc(p.x + r * 0.78, p.y - r * 0.78, 7, 0, TAU); ctx.fill();
      drawGlyph(ctx, 'check', p.x + r * 0.78, p.y - r * 0.78, 10, UI.good);
    }
    ctx.restore();

    // Labels: selected always, big nodes when zoomed in enough.
    if (!mystery && n.label && (selected || (big && this.cam.zoom > 0.52))) {
      text(ctx, n.label, p.x, p.y + r + 11, {
        size: selected ? 11 : 9.5, align: 'center',
        color: selected ? '#fff6dd' : UI.dim, weight: 700,
        glow: selected ? 8 : 0, glowColor: UI.ember,
      });
    }
  }
}

function hexA(hex, a) {
  if (typeof hex !== 'string' || hex[0] !== '#') return `rgba(120,140,190,${a})`;
  const h = hex.slice(1);
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${clamp01(a)})`;
}

/* ====================================================== data adapters */

/**
 * Build map nodes from the current LEVELS chain (fallback until regions.js
 * lands). `ctx` supplies localisation + save state:
 *   { label(level)->string, sub(level)->string, isUnlocked(i), isCleared(level),
 *     checkpointStageId, checkpointIndex, hasAbility(id), abilityLabel(id),
 *     bossLabel(level), checkpointLabel, lockedLabel }
 */
export function nodesFromLevels(levels, ctx) {
  const nodes = [], links = [];
  // Serpentine journey across the world canvas.
  const pos = levels.map((l, i) => ({
    x: 110 + i * (780 / Math.max(1, levels.length - 1 || 1)),
    y: 235 + Math.sin(i * 1.65) * 105,
  }));
  let objectiveId = null;
  levels.forEach((l, i) => {
    const unlocked = ctx.isUnlocked(i);
    const cleared = ctx.isCleared(l);
    const state = cleared ? 'cleared' : unlocked ? 'unlocked'
      : (i === 0 || ctx.isUnlocked(i - 1)) ? 'locked' : 'mystery';
    if (!objectiveId && state === 'unlocked') objectiveId = `stage:${l.id}`;
    nodes.push({
      id: `stage:${l.id}`, x: pos[i].x, y: pos[i].y, kind: 'stage', state,
      label: state === 'mystery' ? '' : ctx.label(l),
      sub: state === 'locked' ? ctx.lockedLabel : ctx.sub(l),
      stageIndex: i, checkpoint: -1, biome: l.biome, level: l,
    });
    if (i > 0) links.push({ from: `stage:${levels[i - 1].id}`, to: `stage:${l.id}`, state });
    if (state === 'mystery') return;
    // Satellite points of interest around each discovered stage.
    if (l.bossId) {
      nodes.push({
        id: `boss:${l.id}`, x: pos[i].x + 58, y: pos[i].y - 62, kind: 'boss',
        state: cleared ? 'cleared' : unlocked ? 'unlocked' : 'locked',
        label: ctx.bossLabel(l), sub: ctx.label(l),
        stageIndex: i, checkpoint: -1, biome: l.biome, level: l,
      });
      links.push({ from: `stage:${l.id}`, to: `boss:${l.id}`, state: cleared ? 'cleared' : state });
    }
    if (l.ability) {
      const owned = ctx.hasAbility(l.ability);
      nodes.push({
        id: `ability:${l.id}`, x: pos[i].x - 54, y: pos[i].y + 64, kind: 'ability',
        state: owned ? 'cleared' : unlocked ? 'unlocked' : 'locked',
        label: ctx.abilityLabel(l.ability), sub: ctx.label(l),
        stageIndex: i, checkpoint: -1, biome: l.biome, level: l,
      });
      links.push({ from: `stage:${l.id}`, to: `ability:${l.id}`, state: owned ? 'cleared' : state });
    }
    if (ctx.checkpointStageId === l.id) {
      nodes.push({
        id: `checkpoint:${l.id}`, x: pos[i].x + 8, y: pos[i].y + 78, kind: 'checkpoint',
        state: 'unlocked', label: ctx.checkpointLabel, sub: ctx.label(l),
        stageIndex: i, checkpoint: ctx.checkpointIndex ?? -1, biome: l.biome, level: l,
        objective: true,
      });
      links.push({ from: `stage:${l.id}`, to: `checkpoint:${l.id}`, state: 'unlocked' });
      objectiveId = `checkpoint:${l.id}`;
    }
  });
  if (!objectiveId && nodes.length) objectiveId = nodes[nodes.length - 1].id;
  return { nodes, links, objectiveId };
}

/**
 * Normalise src/world/regions.js data (when present) into map nodes.
 * Accepted shapes (all fields optional except id):
 *   REGIONS = [{ id, name, nameAr, biome, x, y, stageIndex?, levelId?,
 *                stages?: [{ id, levelId, stageIndex, name, nameAr, x, y,
 *                            bossId, ability, checkpoint }],
 *                links?: [regionId], next?: regionId }]
 * `ctx` is the same adapter context as nodesFromLevels plus
 *   { lang, levelById(id), regionState(region)->state }
 * Returns null when the shape is unrecognisable so callers keep the fallback.
 */
export function normalizeRegions(regions, ctx) {
  const list = Array.isArray(regions) ? regions
    : Array.isArray(regions?.REGIONS) ? regions.REGIONS
    : Array.isArray(regions?.regions) ? regions.regions
    : Array.isArray(regions?.default) ? regions.default : null;
  if (!list || !list.length || !list.every((r) => r && typeof r === 'object' && r.id)) return null;

  const nodes = [], links = [];
  const ar = ctx.lang === 'ar';
  list.forEach((r, ri) => {
    // regions.js shape: stagesAr: [name x4], biome: {…} registered under r.id,
    // flavorAr subtitle. Synthesise stage descriptors from that.
    const synth = (!Array.isArray(r.stages) && Array.isArray(r.stagesAr) && r.stagesAr.length)
      ? r.stagesAr.map((nameAr, si) => ({
          id: `${r.id}:${si}`, nameAr, name: nameAr,
          stageIndex: (ctx.regionStageBase ?? 5) + ri * r.stagesAr.length + si,
          x: (r.x ?? (150 + ri * 190)) + (si % 2 ? 52 : -52),
          y: (r.y ?? (235 + Math.sin(ri * 1.65) * 105)) + (si < 2 ? -46 : 46),
        }))
      : null;
    const stages = Array.isArray(r.stages) && r.stages.length ? r.stages : (synth || [r]);
    stages.forEach((s, si) => {
      const level = (s.levelId && ctx.levelById(s.levelId))
        || (r.levelId && ctx.levelById(r.levelId)) || null;
      const stageIndex = s.stageIndex ?? level?.index ?? r.stageIndex ?? ri;
      const state = ctx.regionState ? ctx.regionState(r, s, stageIndex)
        : level && ctx.isCleared(level) ? 'cleared'
        : ctx.isUnlocked(stageIndex) ? 'unlocked'
        : stageIndex > 0 && ctx.isUnlocked(stageIndex - 1) ? 'locked' : 'mystery';
      const id = `region:${s.id || r.id}`;
      nodes.push({
        id,
        x: s.x ?? r.x ?? (110 + (ri * 2 + si) * 120),
        y: s.y ?? r.y ?? (235 + Math.sin((ri + si) * 1.65) * 105),
        kind: stages.length > 1 || s !== r ? 'stage' : 'region',
        state,
        label: state === 'mystery' ? '' : (ar ? (s.nameAr || r.nameAr || s.name || r.name) : (s.name || r.name)) || '',
        sub: state === 'locked' ? ctx.lockedLabel
          : (ar ? (s.descAr || r.flavorAr || r.descAr) : (s.desc || r.flavor || r.desc))
            || (level ? ctx.sub(level) : (ar ? r.nameAr : r.name) || ''),
        stageIndex, checkpoint: s.checkpoint ?? -1,
        // biome may be a full biome object registered under the region id.
        biome: (typeof s.biome === 'string' ? s.biome : null)
          || (typeof r.biome === 'string' ? r.biome : r.id)
          || level?.biome || 'ashen',
        level, region: r,
      });
      if (si > 0) links.push({ from: `region:${stages[si - 1].id || r.id}`, to: id, state });
      if (s.bossId || level?.bossId) {
        const n = nodes[nodes.length - 1];
        nodes.push({
          id: `boss:${s.id || r.id}`, x: n.x + 58, y: n.y - 62, kind: 'boss',
          state: state === 'cleared' ? 'cleared' : state,
          label: ctx.bossLabel(level || { bossId: s.bossId }), sub: n.label,
          stageIndex, checkpoint: -1, biome: n.biome, level, region: r,
        });
        links.push({ from: id, to: `boss:${s.id || r.id}`, state });
      }
    });
    const targets = [...(Array.isArray(r.links) ? r.links : []), ...(r.next ? [r.next] : [])];
    for (const to of targets) {
      links.push({ from: `region:${r.id}`, to: `region:${to}` });
    }
    if (!targets.length && ri > 0) {
      const prev = list[ri - 1];
      const prevStages = Array.isArray(prev.stages) && prev.stages.length ? prev.stages : [prev];
      links.push({
        from: `region:${prevStages[prevStages.length - 1].id || prev.id}`,
        to: `region:${stages[0].id || r.id}`,
      });
    }
  });
  const objective = nodes.find((n) => n.state === 'unlocked' && (n.kind === 'stage' || n.kind === 'region'))
    || nodes[nodes.length - 1];
  return { nodes, links, objectiveId: objective ? objective.id : null };
}

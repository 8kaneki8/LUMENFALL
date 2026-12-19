/**
 * LUMENFALL :: world/tilemap.js
 * Tile grid, AABB collision, hazards/water/crumbling-block logic and the tile
 * renderer. Levels are authored as ASCII rows (see world/levels.js), so this
 * module is the single source of truth for what a character means.
 */

import { clamp, rand } from '../core/util.js';
import { drawTile, drawBreakableShards, withAlpha, TILE_PALETTE } from '../render/art.js';

/** Logical tile size in world pixels. Virtual resolution is 640x360. */
export const TILE = 20;

/**
 * Tile legend.
 *  solid    blocks movement on all sides
 *  platform one-way (only collides when falling onto it)
 *  hazard   deals damage on overlap
 *  water    buoyancy + swim physics
 */
export const TILES = {
  '#': { name: 'block',     solid: true,  kind: 'block' },
  'X': { name: 'blockHard', solid: true,  kind: 'blockHard' },
  ':': { name: 'crumble',   solid: true,  kind: 'crumble', crumble: true },
  '=': { name: 'platform',  platform: true, kind: 'platform' },
  '^': { name: 'spikeUp',   hazard: true, kind: 'spike', dir: -1 },
  'v': { name: 'spikeDown', hazard: true, kind: 'spike', dir: 1 },
  '~': { name: 'water',     water: true,  kind: 'water' },
  'F': { name: 'fakeWall',  kind: 'fakeWall' }, // جدار/أرضية وهمية: تُرسم كحجر ولا تصدّ الحركة (مدخل غرفة سرية)
  ' ': { name: 'empty',     kind: 'empty' },
  '.': { name: 'empty',     kind: 'empty' },
};

/**
 * Entity spawn letters. These are stripped out of the collision grid at parse
 * time and converted into live objects by the level builder.
 *   @  player start        o  ember mote         *  glowbloom
 *   C  checkpoint          P  stage portal       c  hidden cache
 *   A  ability orb         B  boss trigger       !  heal font
 *   R  updraft            1..6 enemy spawns
 */
export const SPAWN_LETTERS = '@*oCPcAB!R'.split('');

export const ENEMY_LETTERS = { 1: 'cinderling', 2: 'hound', 3: 'moth', 4: 'stalker', 5: 'eel', 6: 'wraith' };

export const isSpawnChar = (ch) =>
  ch === '@' || ch === '*' || ch === 'o' || ch === 'C' || ch === 'P' || ch === 'c' ||
  ch === 'A' || ch === 'B' || ch === '!' || ch === 'R' ||
  (ch >= '1' && ch <= '6');

export class TileMap {
  /**
   * @param {string[]} rows  ASCII rows, equal length
   * @param {{crumbleDelay?:number}} [opts]
   */
  constructor(rows, opts = {}) {
    this.rowsIn = rows;
    this.h = rows.length;
    this.w = Math.max(...rows.map((r) => r.length));
    this.grid = [];
    this.spawns = [];        // { ch, cx, cy }
    this.crumbleState = new Map(); // "cx,cy" -> { t, broken }
    this.crumbleDelay = opts.crumbleDelay ?? 0.55;
    this._parse(rows);
    this.biome = opts.biome || 'ashen';
    this._variantCache = null;
  }

  _parse(rows) {
    for (let y = 0; y < this.h; y++) {
      const src = rows[y];
      const line = new Array(this.w);
      for (let x = 0; x < this.w; x++) {
        const ch = src[x] ?? ' ';
        if (isSpawnChar(ch)) {
          this.spawns.push({ ch, cx: x, cy: y });
          line[x] = ' ';
        } else {
          line[x] = TILES[ch] ? ch : ' ';
        }
      }
      this.grid.push(line);
    }
  }

  get pxW() { return this.w * TILE; }
  get pxH() { return this.h * TILE; }

  get bounds() { return { x: 0, y: -80, w: this.pxW, h: this.pxH + 80 }; }

  /** Tile char at grid coords; out-of-bounds reads as solid on left/right/top. */
  charAt(cx, cy) {
    if (cx < 0 || cx >= this.w || cy < 0) return '#';
    if (cy >= this.h) return ' ';
    return this.grid[cy][cx];
  }

  setChar(cx, cy, ch) {
    if (cx < 0 || cx >= this.w || cy < 0 || cy >= this.h) return;
    this.grid[cy][cx] = TILES[ch] ? ch : ' ';
  }

  info(cx, cy) { return TILES[this.charAt(cx, cy)] || TILES[' ']; }
  infoCh(ch) { return TILES[ch] || TILES[' ']; }

  isSolid(cx, cy) {
    const ch = this.charAt(cx, cy);
    if (ch === ':') {
      const st = this.crumbleState.get(`${cx},${cy}`);
      if (st && st.broken) return false;
    }
    const t = TILES[ch];
    return !!(t && t.solid);
  }

  isPlatform(cx, cy) { const t = TILES[this.charAt(cx, cy)]; return !!(t && t.platform); }
  isHazard(cx, cy) { const t = TILES[this.charAt(cx, cy)]; return !!(t && t.hazard); }
  isWater(cx, cy) { const t = TILES[this.charAt(cx, cy)]; return !!(t && t.water); }
  isFakeWall(cx, cy) { return this.charAt(cx, cy) === 'F'; }
  isCrumble(cx, cy) { const t = TILES[this.charAt(cx, cy)]; return !!(t && t.crumble); }

  solidAtPx(px, py) { return this.isSolid(Math.floor(px / TILE), Math.floor(py / TILE)); }
  waterAtPx(px, py) { return this.isWater(Math.floor(px / TILE), Math.floor(py / TILE)); }

  /** True if any tile overlapping the rect is solid. Used by projectiles. */
  rectHitsSolid(r) {
    const x0 = Math.floor(r.x / TILE), x1 = Math.floor((r.x + r.w - 0.001) / TILE);
    const y0 = Math.floor(r.y / TILE), y1 = Math.floor((r.y + r.h - 0.001) / TILE);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (this.isSolid(cx, cy)) return { cx, cy };
      }
    }
    return null;
  }

  /** Hazard hit test with an inset so spikes feel fair rather than sticky. */
  rectHitsHazard(r, inset = 4) {
    const x0 = Math.floor((r.x + inset) / TILE), x1 = Math.floor((r.x + r.w - inset) / TILE);
    const y0 = Math.floor((r.y + inset) / TILE), y1 = Math.floor((r.y + r.h - inset) / TILE);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!this.isHazard(cx, cy)) continue;
        const t = TILES[this.charAt(cx, cy)];
        const ty = cy * TILE;
        const hz = t.dir === -1
          ? { x: cx * TILE + 2, y: ty + TILE * 0.35, w: TILE - 4, h: TILE * 0.65 }
          : { x: cx * TILE + 2, y: ty, w: TILE - 4, h: TILE * 0.65 };
        if (r.x < hz.x + hz.w && r.x + r.w > hz.x && r.y < hz.y + hz.h && r.y + r.h > hz.y) {
          return { cx, cy, info: t, hitbox: hz };
        }
      }
    }
    return null;
  }

  /** Fraction of the entity's box that is submerged (0..1). */
  submersion(r) {
    const y0 = Math.floor(r.y / TILE), y1 = Math.floor((r.y + r.h - 0.001) / TILE);
    const x0 = Math.floor(r.x / TILE), x1 = Math.floor((r.x + r.w - 0.001) / TILE);
    let water = 0, total = 0;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        total++;
        if (this.isWater(cx, cy)) water++;
      }
    }
    return total ? water / total : 0;
  }

  /* --------------------------------------------------------- crumbling */
  touchCrumble(cx, cy) {
    const key = `${cx},${cy}`;
    let st = this.crumbleState.get(key);
    if (!st) { st = { t: 0 }; this.crumbleState.set(key, st); }
    if (!st.armed) { st.armed = true; st.t = 0; }
    return st;
  }

  update(dt, onBreak) {
    for (const [key, st] of this.crumbleState) {
      if (!st.armed) continue;
      // `t` keeps advancing after the break so the shard animation can fade.
      st.t += dt;
      if (!st.broken && st.t >= this.crumbleDelay) {
        st.broken = true;
        const [cx, cy] = key.split(',').map(Number);
        if (onBreak) onBreak(cx, cy);
      }
    }
  }

  resetCrumble() {
    for (const st of this.crumbleState.values()) { st.armed = false; st.broken = false; st.t = 0; }
  }

  /* ------------------------------------------------------------ physics */

  /**
   * Sweep an entity: move by (dx,dy) resolving against the grid, one axis at a
   * time (X then Y) which is the standard and most predictable order for
   * platformers.
   *
   * @param {{x:number,y:number,w:number,h:number}} ent centre-anchored
   * @param {number} dx
   * @param {number} dy
   * @param {{oneWay?:boolean, platforms?:boolean, dropThrough?:boolean}} [opts]
   * @returns {{hitX:boolean,hitY:boolean,onGround:boolean,onCeiling:boolean,groundTileY:number}}
   */
  moveAndCollide(ent, dx, dy, opts = {}) {
    const res = { hitX: false, hitY: false, onGround: false, onCeiling: false, groundTileY: Infinity, crumbleTouched: null };
    const hw = ent.w / 2, hh = ent.h / 2;

    /* ---- X axis ---- */
    if (dx !== 0) {
      ent.x += dx;
      const left = ent.x - hw, right = ent.x + hw;
      const top = ent.y - hh, bottom = ent.y + hh;
      const cy0 = Math.floor(top / TILE), cy1 = Math.floor((bottom - 0.001) / TILE);
      if (dx > 0) {
        const cx = Math.floor((right - 0.001) / TILE);
        for (let cy = cy0; cy <= cy1; cy++) {
          if (this.isSolid(cx, cy)) {
            ent.x = cx * TILE - hw - 0.001;
            res.hitX = true;
            break;
          }
        }
      } else {
        const cx = Math.floor(left / TILE);
        for (let cy = cy0; cy <= cy1; cy++) {
          if (this.isSolid(cx, cy)) {
            ent.x = (cx + 1) * TILE + hw + 0.001;
            res.hitX = true;
            break;
          }
        }
      }
    }

    /* ---- Y axis ---- */
    if (dy !== 0) {
      const prevBottom = ent.y + hh;
      ent.y += dy;
      const left = ent.x - hw + 0.5, right = ent.x + hw - 0.5;
      const top = ent.y - hh, bottom = ent.y + hh;
      const cx0 = Math.floor(left / TILE), cx1 = Math.floor((right - 0.001) / TILE);
      if (dy > 0) {
        const cy = Math.floor((bottom - 0.001) / TILE);
        for (let cx = cx0; cx <= cx1; cx++) {
          const solid = this.isSolid(cx, cy);
          const platform = !solid && opts.platforms !== false && !opts.dropThrough && this.isPlatform(cx, cy);
          const prevTop = cy * TILE;
          if (solid || (platform && prevBottom <= prevTop + 1.5)) {
            ent.y = cy * TILE - hh - 0.001;
            res.hitY = true;
            res.onGround = true;
            res.groundTileY = cy;
            if (this.isCrumble(cx, cy)) res.crumbleTouched = { cx, cy };
            break;
          }
        }
        if (!res.onGround && opts.platforms !== false && !opts.dropThrough) {
          // Platform landing can be slightly below a solid check; re-scan.
          const cy = Math.floor((bottom + 0.5) / TILE);
          for (let cx = cx0; cx <= cx1; cx++) {
            if (this.isPlatform(cx, cy) && prevBottom <= cy * TILE + 1.5) {
              ent.y = cy * TILE - hh - 0.001;
              res.hitY = true;
              res.onGround = true;
              res.groundTileY = cy;
              break;
            }
          }
        }
      } else {
        const cy = Math.floor(top / TILE);
        for (let cx = cx0; cx <= cx1; cx++) {
          if (this.isSolid(cx, cy)) {
            ent.y = (cy + 1) * TILE + hh + 0.001;
            res.hitY = true;
            res.onCeiling = true;
            break;
          }
        }
      }
    }

    return res;
  }

  /** Ground probe used for coyote time — true when a solid/platform is 1px below. */
  groundBelow(ent, range = 2) {
    const hh = ent.h / 2;
    const left = ent.x - ent.w / 2 + 1, right = ent.x + ent.w / 2 - 1;
    const probeY = ent.y + hh + range;
    const cy = Math.floor(probeY / TILE);
    const cx0 = Math.floor(left / TILE), cx1 = Math.floor((right - 0.001) / TILE);
    for (let cx = cx0; cx <= cx1; cx++) {
      if (this.isSolid(cx, cy) || this.isPlatform(cx, cy)) return { cx, cy, platform: !this.isSolid(cx, cy) };
    }
    return null;
  }

  /** Walkable span around a point on the same floor — used for enemy patrol. */
  patrolBounds(cx, cy, maxTiles = 40) {
    let left = cx, right = cx;
    const stands = (x) => this.isSolid(x, cy + 1) || this.isPlatform(x, cy + 1);
    while (right - cx < maxTiles && stands(right + 1) && !this.isSolid(right + 1, cy)) right++;
    while (cx - left < maxTiles && stands(left - 1) && !this.isSolid(left - 1, cy)) left--;
    return { left: left * TILE, right: (right + 1) * TILE };
  }

  /** Nearest walkable surface Y (in px) below a column, for spawn snapping. */
  surfaceY(cx, fromCy = 0) {
    for (let cy = fromCy; cy < this.h; cy++) {
      if (this.isSolid(cx, cy) || this.isPlatform(cx, cy)) return cy * TILE;
    }
    return this.pxH;
  }

  /* ---------------------------------------------------------- rendering */

  /**
   * Draw visible tiles. Water is drawn in a second pass so its translucency
   * composites over the terrain behind it.
   */
  draw(ctx, cam, t) {
    const P = TILE_PALETTE[this.biome] || TILE_PALETTE.ashen;
    const r = cam.visibleRect(TILE * 2);
    const x0 = clamp(Math.floor(r.x / TILE), 0, this.w - 1);
    const x1 = clamp(Math.ceil((r.x + r.w) / TILE), 0, this.w - 1);
    const y0 = clamp(Math.floor(r.y / TILE), 0, this.h - 1);
    const y1 = clamp(Math.ceil((r.y + r.h) / TILE), 0, this.h - 1);

    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const ch = this.charAt(cx, cy);
        if (ch === ' ' || ch === '~') continue;
        const st = ch === ':' ? this.crumbleState.get(`${cx},${cy}`) : null;
        const px = cx * TILE, py = cy * TILE;
        // Deterministic per-tile variant (no RNG at draw time).
        const variant = ((cx * 73856093) ^ (cy * 19349663)) % 1000 / 1000;
        if (st && st.broken) {
          // The block is gone: draw only the fading shards, then move on.
          if (st.t - this.crumbleDelay < 0.75) {
            drawBreakableShards(ctx, {
              x: px + TILE / 2, y: py + TILE / 2,
              deathTime: st.t - this.crumbleDelay, seed: variant * 6, biome: this.biome,
            }, t);
          }
          continue;
        }
        const aboveEmpty = !this.isSolid(cx, cy - 1) && !this.isPlatform(cx, cy - 1);
        drawTile(ctx, ch === ':' ? ':' : ch, px, py, TILE, this.biome, variant, t);
        if (!aboveEmpty && (ch === '#' || ch === 'X')) {
          // Interior tile: cover the grass cap so stacked blocks read as one mass.
          ctx.fillStyle = P.body;
          ctx.fillRect(px, py, TILE, TILE * 0.24);
        }
        if (st && st.armed) {
          // Wobble overlay while the fragile block is armed but not yet broken.
          const k = clamp(st.t / this.crumbleDelay, 0, 1);
          const sh = k * 2.2 * Math.sin(t * 46);
          ctx.save();
          ctx.translate(sh, 0);
          ctx.globalAlpha = 0.55;
          drawTile(ctx, ':', px, py, TILE, this.biome, variant, t);
          ctx.restore();
        }
      }
    }

    // ---- water pass
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!this.isWater(cx, cy)) continue;
        const px = cx * TILE, py = cy * TILE;
        const grad = ctx.createLinearGradient(0, py, 0, py + TILE);
        grad.addColorStop(0, withAlpha(P.water, 0.42));
        grad.addColorStop(1, withAlpha(P.water, 0.62));
        ctx.fillStyle = grad;
        ctx.fillRect(px, py, TILE, TILE);
        const above = this.isWater(cx, cy - 1);
        if (!above) {
          const wob = Math.sin(t * 2.1 + px * 0.07) * 1.6;
          ctx.fillStyle = withAlpha(P.vein, 0.22);
          ctx.fillRect(px, py + wob, TILE, 2);
        }
      }
    }

    // ---- fragile-block dust hint when armed nearby
    void rand;
  }

  /** Debug overlay: draws collision boxes. Toggled from the settings screen. */
  debugDraw(ctx) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,80,80,0.5)';
    ctx.lineWidth = 0.6;
    for (let cy = 0; cy < this.h; cy++) {
      for (let cx = 0; cx < this.w; cx++) {
        if (this.isSolid(cx, cy)) ctx.strokeRect(cx * TILE, cy * TILE, TILE, TILE);
        else if (this.isPlatform(cx, cy)) {
          ctx.strokeStyle = 'rgba(120,255,160,0.5)';
          ctx.strokeRect(cx * TILE, cy * TILE + TILE * 0.2, TILE, TILE * 0.2);
          ctx.strokeStyle = 'rgba(255,80,80,0.5)';
        }
      }
    }
    ctx.restore();
  }

  /** Lightweight serialisation for the level editor path / tests. */
  toRows() {
    return this.grid.map((row) => row.join(''));
  }
}

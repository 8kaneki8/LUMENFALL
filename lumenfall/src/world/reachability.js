/**
 * LUMENFALL :: world/reachability.js
 * فحص وصولية BFS بغلاف حركة اللاعب الحقيقي: عقد الوقوف على البلاطات،
 * وحواف تُحاكى فيزيائيًا (قفز/قفز مزدوج/اندفاع/انزلاق وقفز حائط/انزلاق
 * هوائي/سباحة/تيارات صاعدة) بثوابت PLAYER نفسها وتصادم TileMap نفسه.
 * يثبت أن البوابة ونقاط الحفظ والغرفة السرية والمواقف قابلة للوصول
 * هندسيًا؛ لا يثبت توازن قتال أو صعوبة بشرية.
 */

import { LEVELS, parseLevel } from './levels.js';
import { TileMap, TILE } from './tilemap.js';
import { PLAYER } from '../entities/player.js';
import { encountersForStage } from './encounters.js';

const DT = 1 / 75;
const MAX_ARC_TIME = 6;

/** قدرات الحركة المتاحة عند دخول مرحلة بفهرس معين (قبل كرة المرحلة). */
export function movementAtStage(index) {
  return {
    dash: index >= 3,      // تُمنح في المرحلة 3 (cistern, index 2)
    wings: index >= 4,     // تُمنح في المرحلة 4 (tower, index 3)
    glide: index >= 5,     // تُمنح في المرحلة 5 (spire, index 4)
  };
}

function buildGrid(def, parsed, encounters) {
  const grid = parsed.rows.map((r) => r.split(''));
  const put = (tx, ty, ch) => {
    if (ty < 0 || ty >= def.height || tx < 0 || tx >= def.width) return;
    const cur = grid[ty][tx];
    if (cur === ' ' || cur === '.' || 'o*cCPA B!R@123456'.includes(cur)) grid[ty][tx] = ch;
  };
  // منصات المواقف المصممة (بما فيها مسارات الطرق السرية) أرضية حقيقية في اللعب.
  for (const enc of encounters) {
    const plats = [...(enc.platforms || []), ...(enc.secret?.path || [])];
    for (const p of plats) {
      if (!p.tile) continue;
      for (let i = 0; i < p.w; i++) put(p.tile.tx + i, p.tile.ty, '=');
    }
  }
  // المنصات المتحركة: نضيف طرفي مسارها كمنصات ثابتة (اللاعب يركبها بينهما).
  for (const p of parsed.objects.platforms || []) {
    const wTiles = Math.max(1, Math.round(p.w / TILE));
    const ends = p.axis === 'y'
      ? [[p.x, p.y - p.range], [p.x, p.y + p.range]]
      : [[p.x - p.range, p.y], [p.x + p.range, p.y]];
    for (const [ex, ey] of ends) {
      const tx = Math.round(ex / TILE), ty = Math.round(ey / TILE);
      for (let i = 0; i < wTiles; i++) put(tx + i, ty, '=');
    }
  }
  return grid.map((r) => r.join(''));
}

class Reach {
  constructor(def) {
    this.def = def;
    this.parsed = parseLevel(def);
    this.encounters = encountersForStage(def.id);
    this.map = new TileMap(buildGrid(def, this.parsed, this.encounters));
    this.updrafts = this.parsed.objects.updrafts || [];
    this.windZones = this.parsed.objects.windZones || [];
    this.nodes = new Map(); // "cx,cy" -> {cx,cy,x,y,water}
    this._buildNodes();
    this.edgeCache = new Map();
  }

  charAt(cx, cy) { return this.map.charAt(cx, cy); }
  solid(cx, cy) { return this.map.isSolid(cx, cy); }

  _buildNodes() {
    const { width: W, height: H } = this.def;
    for (let cy = 0; cy < H; cy++) {
      for (let cx = 0; cx < W; cx++) {
        const ch = this.charAt(cx, cy);
        if (ch === '~') {
          this.nodes.set(`${cx},${cy}`, { cx, cy, x: cx * TILE + 10, y: cy * TILE + 10, water: true });
          continue;
        }
        if (this.solid(cx, cy) || this.map.isHazard(cx, cy) || this.map.isPlatform(cx, cy)) continue;
        const belowSolid = this.solid(cx, cy + 1) || this.map.isPlatform(cx, cy + 1);
        if (!belowSolid) continue;
        if (this.solid(cx, cy - 1)) continue; // لا مساحة للرأس (24px)
        this.nodes.set(`${cx},${cy}`, {
          cx, cy, x: cx * TILE + 10, y: (cy + 1) * TILE - PLAYER.H / 2, water: false,
        });
      }
    }
  }

  nodeAtPx(x, y) {
    const cx = Math.floor(x / TILE);
    // أقرب عقدة وقوف تحت/حول النقطة
    for (const dy of [0, 1, -1, 2]) {
      const n = this.nodes.get(`${cx},${Math.floor(y / TILE) + dy}`);
      if (n) return n;
    }
    return null;
  }

  /** محاكاة قوس حركة واحد؛ ترجع {land, points} أو null. */
  simulate(start, opts, move) {
    const ent = { x: start.x, y: start.y, w: PLAYER.W, h: PLAYER.H };
    let vx = opts.vx || 0, vy = opts.vy || 0;
    let jumpsLeft = move.wings ? 1 : 0;
    let dashLeft = move.dash ? 1 : 0;
    let dashTime = 0, dashDir = 0;
    let jumped = !!opts.jump;
    if (opts.jump) vy = PLAYER.JUMP_VEL;
    if (opts.dash) { dashLeft = 0; dashTime = PLAYER.DASH_TIME; dashDir = opts.dash; vx = dashDir * PLAYER.DASH_SPEED; vy = 0; }
    const points = [{ x: ent.x, y: ent.y }];
    let t = 0, step = 0, airborne = !!opts.jump || !!opts.dash || !!opts.fall;
    let wallBranches = [];
    let djumpAt = opts.djumpAt ?? null; // 'apex'|'early'|'late'
    let dashAt = opts.dashAt ?? null;
    let coyoteJumpAt = opts.coyoteJump ? 0.1 : null;

    while (t < MAX_ARC_TIME) {
      t += DT; step++;
      const subm = this.map.submersion({ x: ent.x - 5.5, y: ent.y - 12, w: 11, h: 24 });
      const swimming = subm > 0.35;

      if (coyoteJumpAt !== null && t >= coyoteJumpAt && !jumped) {
        vy = PLAYER.JUMP_VEL; jumped = true; coyoteJumpAt = null;
      }
      if (djumpAt && jumpsLeft > 0 && jumped) {
        const when = djumpAt === 'early' ? t > 0.18 : djumpAt === 'apex' ? vy > -30 : vy > 220;
        if (when) { vy = PLAYER.DJUMP_VEL; jumpsLeft--; djumpAt = null; }
      }
      if (dashAt && dashLeft > 0) {
        const when = dashAt === 'start' ? t > 0.02 : dashAt === 'apex' ? vy > -30 : vy > 180;
        if (when && opts.dir) {
          dashLeft--; dashTime = PLAYER.DASH_TIME; dashDir = opts.dir;
          vx = dashDir * PLAYER.DASH_SPEED; vy = 0; dashAt = null;
        }
      }

      // تحكم أفقي نحو السرعة المستهدفة
      if (dashTime > 0) {
        dashTime -= DT;
        vy = 0;
        vx = dashDir * PLAYER.DASH_SPEED * (0.55 + 0.45 * Math.max(0, dashTime / PLAYER.DASH_TIME));
      } else {
        const target = (opts.dir || 0) * PLAYER.RUN_SPEED * (opts.speedMul ?? 1);
        const accel = airborne ? PLAYER.AIR_ACCEL : PLAYER.ACCEL;
        vx += Math.max(-accel * DT, Math.min(accel * DT, target - vx));
        // جاذبية (مع تعليق القمة والانزلاق الهوائي والسباحة)
        let grav = swimming ? PLAYER.SWIM_GRAVITY : PLAYER.GRAVITY;
        const apex = !swimming && Math.abs(vy) < PLAYER.APEX_WINDOW && vy !== 0;
        if (apex) grav *= PLAYER.APEX_GRAVITY;
        vy += grav * DT;
        if (swimming && opts.swimUp) vy -= PLAYER.SWIM_GRAVITY * 1.6 * DT;
        // تيارات صاعدة ورياح (كما في player.js: تُطرح من vy)
        let lift = 0;
        for (const u of this.updrafts) {
          if (ent.x > u.x - u.w / 2 && ent.x < u.x + u.w / 2 && ent.y > u.y - 20 && ent.y < u.y + u.h + 20) {
            lift = Math.max(lift, u.force);
          }
        }
        for (const z of this.windZones) {
          if (ent.x > z.x && ent.x < z.x + z.w && ent.y > z.y && ent.y < z.y + z.h) lift += (z.force || 0);
        }
        vy -= lift * DT;
        let maxFall = swimming ? PLAYER.SWIM_MAX_FALL : PLAYER.MAX_FALL;
        if (move.glide && opts.glide && vy > 20) maxFall = PLAYER.GLIDE_FALL;
        vy = Math.max(-900, Math.min(maxFall, vy));
        // انزلاق حائط: سقوط بطيء ملاصقًا لجدار
        if (airborne && vy > PLAYER.WALL_SLIDE_MAX && opts.dir) {
          const px = ent.x + opts.dir * (PLAYER.W / 2 + 2);
          if (this.map.solidAtPx(px, ent.y)) vy = PLAYER.WALL_SLIDE_MAX;
        }
      }

      const res = this.map.moveAndCollide(ent, vx * DT, vy * DT, {
        platforms: true, dropThrough: !!opts.dropThrough && t < 0.35,
      });
      if ((step & 3) === 0) points.push({ x: ent.x, y: ent.y });
      if (ent.y > this.map.pxH + 40 || ent.x < -20 || ent.x > this.map.pxW + 20) return { land: null, points, wallBranches };

      if (res.hitX && airborne && dashTime <= 0) {
        // فرع قفز حائط من نقطة الاصطدام
        const wd = vx > 0 ? 1 : vx < 0 ? -1 : (opts.dir || 1);
        if (wallBranches.length < 3 && vy > -260) {
          wallBranches.push({ x: ent.x, y: ent.y, wd, jumpsLeft, dashLeft });
        }
        vx = 0;
      }
      if (res.onGround) {
        if (opts.walk && !airborne && t < 1.4) {
          // مشي على الأرض حتى الحافة ثم السقوط
        } else if (airborne || opts.walk) {
          const cx = Math.floor(ent.x / TILE);
          const cy = res.groundTileY - 1;
          const node = this.nodes.get(`${cx},${cy}`);
          return { land: node || null, points, wallBranches, landPx: { x: ent.x, y: ent.y } };
        }
      }
      if (!res.onGround) airborne = true;
      if (res.hitY && vy < 0) vy = 0;
      // سباحة: الوصول لعقدة ماء ينهي القوس كعقدة
      if (swimming && t > 0.2) {
        const n = this.nodes.get(`${Math.floor(ent.x / TILE)},${Math.floor(ent.y / TILE)}`);
        if (n?.water) return { land: n, points, wallBranches };
      }
    }
    return { land: null, points, wallBranches };
  }

  /** كل الحواف من عقدة بمجموعة قدرات حركة. */
  edges(node, move) {
    const key = `${node.cx},${node.cy}|${move.dash ? 1 : 0}${move.wings ? 1 : 0}${move.glide ? 1 : 0}`;
    if (this.edgeCache.has(key)) return this.edgeCache.get(key);
    const out = new Map(); // nodeKey -> points[]
    const allPoints = [];
    const add = (r) => {
      if (!r) return;
      allPoints.push(...r.points);
      if (r.land && !(r.land.cx === node.cx && r.land.cy === node.cy)) {
        const k = `${r.land.cx},${r.land.cy}`;
        if (!out.has(k)) out.set(k, r.points);
      }
      // فروع قفز الحائط
      for (const b of r.wallBranches || []) {
       for (const steer of [-b.wd, b.wd]) { // ابتعاد، أو عودة فوق الجدار نفسه
        const sub = this.simulate({ x: b.x, y: b.y }, {
          dir: steer, vx: -b.wd * PLAYER.WALL_JUMP_VX, vy: PLAYER.WALL_JUMP_VY,
          jump: false, fall: true, djumpAt: b.jumpsLeft > 0 ? 'apex' : null,
          dashAt: b.dashLeft > 0 ? 'apex' : null,
        }, move);
        if (sub) {
          allPoints.push(...sub.points);
          if (sub.land) {
            const k = `${sub.land.cx},${sub.land.cy}`;
            if (!out.has(k)) out.set(k, sub.points);
          }
        }
       }
      }
    };

    if (node.water) {
      // سباحة لأعلى/جوانب + قفز خروج
      for (const dir of [-1, 0, 1]) {
        add(this.simulate(node, { dir, swimUp: true, fall: true, vx: dir * 60 }, move));
        add(this.simulate(node, { dir, jump: true, vx: dir * PLAYER.RUN_SPEED }, move));
      }
      // عقد ماء مجاورة مباشرة
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, -1]]) {
        const n = this.nodes.get(`${node.cx + dx},${node.cy + dy}`);
        if (n) out.set(`${n.cx},${n.cy}`, [{ x: node.x, y: node.y }, { x: n.x, y: n.y }]);
      }
    } else {
      const takeoffs = [node.cx * TILE + 2, node.cx * TILE + 10, node.cx * TILE + 18]
        .map((x) => ({ x, y: node.y }));
      for (const s of takeoffs) {
        for (const dir of [-1, 1]) {
          // مشي/سقوط من الحافة (+ قفز كايوتي)
          add(this.simulate(s, { dir, walk: true, vx: dir * PLAYER.RUN_SPEED }, move));
          add(this.simulate(s, { dir, walk: true, coyoteJump: true, vx: dir * PLAYER.RUN_SPEED }, move));
          // قفز كامل
          add(this.simulate(s, { dir, jump: true, vx: dir * PLAYER.RUN_SPEED }, move));
          add(this.simulate(s, { dir, jump: true, vx: 0 }, move));
          if (move.wings) {
            add(this.simulate(s, { dir, jump: true, djumpAt: 'apex', vx: dir * PLAYER.RUN_SPEED }, move));
            add(this.simulate(s, { dir, jump: true, djumpAt: 'late', vx: dir * PLAYER.RUN_SPEED }, move));
          }
          if (move.dash) {
            add(this.simulate(s, { dir, dash: dir }, move));
            add(this.simulate(s, { dir, jump: true, dashAt: 'apex', vx: dir * PLAYER.RUN_SPEED }, move));
            add(this.simulate(s, { dir, jump: true, dashAt: 'late', vx: dir * PLAYER.RUN_SPEED }, move));
          }
          if (move.wings && move.dash) {
            add(this.simulate(s, { dir, jump: true, djumpAt: 'apex', dashAt: 'late', vx: dir * PLAYER.RUN_SPEED }, move));
          }
          if (move.glide) {
            add(this.simulate(s, { dir, jump: true, glide: true, vx: dir * PLAYER.RUN_SPEED }, move));
            if (move.wings) add(this.simulate(s, { dir, jump: true, djumpAt: 'apex', glide: true, vx: dir * PLAYER.RUN_SPEED }, move));
          }
        }
        // قفز عمودي ونزول عبر منصة
        add(this.simulate(s, { dir: 0, jump: true }, move));
        if (move.wings) add(this.simulate(s, { dir: 0, jump: true, djumpAt: 'apex' }, move));
        add(this.simulate(s, { dir: 0, fall: true, dropThrough: true }, move));
        for (const dir of [-1, 1]) add(this.simulate(s, { dir, fall: true, dropThrough: true, vx: dir * 80 }, move));
      }
      // مشي لعقد مجاورة على نفس المستوى أو درجة واحدة
      for (const dx of [-1, 1]) {
        for (const dy of [0, 1, -1]) {
          const n = this.nodes.get(`${node.cx + dx},${node.cy + dy}`);
          if (n && !n.water && dy !== -1) out.set(`${n.cx},${n.cy}`, [{ x: node.x, y: node.y }, { x: n.x, y: n.y }]);
        }
      }
    }
    const result = { targets: out, points: allPoints };
    this.edgeCache.set(key, result);
    return result;
  }

  /** BFS من عقدة البداية؛ يوسّع القدرات عند الوصول لكرة قدرة الحركة. */
  bfs(startNode, move, orb) {
    const reached = new Map(); // key -> node
    const swept = [];
    let curMove = { ...move };
    let frontier = [startNode];
    reached.set(`${startNode.cx},${startNode.cy}`, startNode);
    let orbTaken = false;
    while (frontier.length) {
      const next = [];
      for (const node of frontier) {
        const { targets, points } = this.edges(node, curMove);
        swept.push(...points);
        for (const k of targets.keys()) {
          if (!reached.has(k)) {
            const n = this.nodes.get(k);
            reached.set(k, n);
            next.push(n);
          }
        }
      }
      frontier = next;
      // كرة قدرة حركة داخل المرحلة توسّع الغلاف لبقية المرحلة
      if (orb && !orbTaken && this._nearReached(reached, swept, orb.x, orb.y, 30)) {
        orbTaken = true;
        const id = this.def.ability;
        if (id === 'dash' || id === 'wings' || id === 'glide') {
          curMove = { ...curMove, [id]: true };
          frontier = [...reached.values()]; // إعادة فحص بغلاف أوسع
        }
      }
    }
    return { reached, swept, move: curMove, orbTaken };
  }

  _nearReached(reached, swept, x, y, r) {
    for (const n of reached.values()) {
      if (Math.hypot(n.x - x, n.y - y) < r + 14) return true;
    }
    for (const p of swept) {
      if (Math.abs(p.x - x) < r && Math.abs(p.y - y) < r) return true;
    }
    return false;
  }

  near(reachResult, x, y, r = 30) {
    return this._nearReached(reachResult.reached, reachResult.swept, x, y, r);
  }
}

/** فحص مرحلة واحدة؛ يرجع تقرير أهداف. */
export function checkStage(def, opts = {}) {
  const R = new Reach(def);
  const p = R.parsed;
  const start = R.nodeAtPx(p.spawns.player.x, p.spawns.player.y)
    || [...R.nodes.values()].sort((a, b) =>
      Math.hypot(a.x - p.spawns.player.x, a.y - p.spawns.player.y)
      - Math.hypot(b.x - p.spawns.player.x, b.y - p.spawns.player.y))[0];
  const move = { ...movementAtStage(def.index), ...(opts.move || {}) };
  const res = R.bfs(start, move, p.abilityOrb);
  const failures = [];
  const check = (label, x, y, r = 30) => {
    const ok = R.near(res, x, y, r);
    if (!ok) failures.push(label);
    return ok;
  };

  const report = { id: def.id, index: def.index, nodes: R.nodes.size, reached: res.reached.size, failures, laterAbility: [] };
  // مراحل الزعماء بلا بوابة مؤلفة: تظهر البوابة مكان سقوط الزعيم،
  // فهدف الإنهاء هو الوصول لمحفّز الزعيم نفسه.
  const portalTarget = p.portal || p.bossTrigger;
  report.portal = portalTarget ? check('portal', portalTarget.x, portalTarget.y, 26) : false;
  if (!portalTarget) failures.push('portal-missing');
  report.checkpoints = p.checkpointSpawns.map((c, i) => check(`checkpoint-${i}`, c.x, c.y, 26));
  report.orb = p.abilityOrb ? check('ability-orb', p.abilityOrb.x, p.abilityOrb.y, 24) : null;
  report.boss = p.bossTrigger ? check('boss-trigger', p.bossTrigger.x, p.bossTrigger.y, 40) : null;
  // المخبآت اختيارية: إن تعذرت بقدرات المرحلة تُفحص بغلاف كامل (عودة لاحقة)
  let fullRes = null;
  const nearOptional = (label, x, y, r) => {
    if (R.near(res, x, y, r)) return true;
    if (!fullRes) fullRes = R.bfs(start, { dash: true, wings: true, glide: true }, p.abilityOrb);
    if (R.near(fullRes, x, y, r)) { report.laterAbility.push(label); return true; }
    failures.push(label);
    return false;
  };
  report.caches = p.caches.map((c, i) =>
    nearOptional(`cache-${i}@${Math.floor(c.x / TILE)},${Math.floor(c.y / TILE)}`, c.x, c.y, 26));

  // الغرفة السرية: دخول (مخبأها) وخروج (من مخبأها لعقدة خارج الغرفة)
  report.secretRooms = (p.objects.secretRooms || []).map((room, i) => {
    const cacheX = room.cacheX * TILE + 10, cacheY = room.cacheY * TILE + 10;
    const enter = nearOptional(`secret-room-${i}-cache`, cacheX, cacheY, 26);
    let exit = false;
    const inside = R.nodeAtPx(cacheX, cacheY - 10);
    if (inside) {
      const out = R.bfs(inside, { dash: true, wings: true, glide: true }, null);
      exit = [...out.reached.values()].some((n) =>
        n.cy < room.y || n.cx < room.x || n.cx >= room.x + room.w);
      if (!exit) failures.push(`secret-room-${i}-exit`);
    } else failures.push(`secret-room-${i}-inside-node`);
    return { enter, exit };
  });

  // المواقف المصممة
  report.encounters = R.encounters.map((enc) => {
    const label = `encounter-${enc.id}`;
    let ok = false, detail = '';
    if (!enc.anchorTile) { failures.push(`${label}-unresolved`); return { id: enc.id, ok }; }
    const anchorOk = R.near(res, enc.anchorPx.x, enc.anchorPx.y, 60);
    if (enc.type === 'combat') {
      ok = anchorOk; detail = 'anchor';
    } else if (enc.type === 'platform') {
      const sw = enc.switches || [];
      ok = sw.length
        ? sw.every((s) => s.px && R.near(res, s.px.x, s.px.y, 40))
        : anchorOk;
      detail = sw.length ? 'switches' : 'anchor';
      // منصات الموقف نفسها يجب أن تكون قابلة للوقوف/الوصول
      const plats = (enc.platforms || []).filter((pl) => pl.tile);
      if (plats.length && !plats.some((pl) => R.near(res, pl.px.x + pl.px.w / 2, pl.px.y - 12, 34))) {
        ok = false; detail += '+platforms-unreached';
      }
    } else if (enc.type === 'secret') {
      // الطريق السري يتطلب قدرة؛ اللاعب قد يعود لاحقًا بها، فنفحص بغلافها
      const need = enc.requiredAbility;
      const move2 = { ...res.move };
      if (need === 'dash' || need === 'wings' || need === 'glide') move2[need] = true;
      const res2 = (need && !res.move[need]) ? R.bfs(start, move2, p.abilityOrb) : res;
      ok = !!(enc.secret?.cachePx && R.near(res2, enc.secret.cachePx.x, enc.secret.cachePx.y, 30));
      detail = `cache-with-${need || 'none'}`;
    }
    if (!ok) failures.push(`${label}-${detail}`);
    return { id: enc.id, type: enc.type, ok, detail };
  });

  report.ok = failures.length === 0;
  return report;
}

/** فحص كل المراحل الـ53. */
export function checkAllStages() {
  return LEVELS.map((def) => checkStage(def));
}

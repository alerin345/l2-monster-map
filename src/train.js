// Train planner: a puller (tank, warrior, orc shaman...) runs a route and gathers
// monsters, then mages kill the whole pack with AoE (each cast hits at most `limit`
// targets).
//  - aggressive monsters within `aggro` of the route follow the puller by themselves,
//  - passive monsters within `tagRange` have to be hit first, which costs `tagTime`
//    seconds each,
//  - a monster chased for longer than `detach` seconds since it was picked up (or last
//    hit) drops aggro and walks back, so only what was gathered during the last
//    `detach` seconds of the run is still in the train at the end.
// All counts are expected values: monsters are spread evenly over their spawn area.

import { pointInPoly } from './data.js';
import { clear, flood } from './walk.js';

// With walls (geodata), monsters count for a circle only when they can be walked to from
// its centre within this many times the radius.
const DETOUR = 1.5;

// Speed buffs (flat bonus to run speed).
export const WIND_WALK = { 0: 0, 1: 20, 2: 33 };
export const SONG_OF_WIND = 20;

// Recomputes the puller run speed from base speed and buffs.
export const withSpeed = (p) => ({ ...p, speed: p.baseSpeed + WIND_WALK[p.ww] + (p.sow ? SONG_OF_WIND : 0) });

export const DEFAULT_TRAIN = withSpeed({
  limit: 16, // AoE target limit
  detach: 30, // seconds of running without hitting before a monster drops aggro
  baseSpeed: 125, // puller run speed without buffs; 158 with Wind Walk 2
  ww: 2, // Wind Walk level: 0 = none, 1 = +20, 2 = +33
  sow: false, // Song of Wind, +20
  aggro: 400, // aggro radius of aggressive monsters, game units
  passive: true, // the puller also hits passive monsters
  tagRange: 400, // how far from the route the puller goes to hit a passive monster
  tagTime: 1.5, // seconds lost per passive monster (approach + hit)
  leash: 0, // max distance from the spawn area to the gathering spot, 0 = no limit
  zTol: 700, // height tolerance, separates dungeon floors
  radius: 4100, // gathering radius: the puller takes everything inside this circle
  outrun: 18, // speed the puller needs over a monster to outrun it (158 vs 140)
  pullers: 1, // pullers gathering one circle together, each from its own part
  avoidNearby: true, // keep away from aggressive monsters the filters leave out (mages, archers, too fast)
  clearCircle: false, // no such monster anywhere in a gathering circle (else only those in their aggro reach drop out)
  walls: true, // walls and cliffs from geodata block the way
  loop: 500, // radius of the loop the puller runs with the train behind him while the mages kill it
});

const BUCKET = 500;
const MAX_SAMPLES = 80;
const bkey = (bx, by) => bx * 1048576 + by;

// Spreads every spawn area into sample points so a route can tell how much of an area
// it passes through. Positions depend only on the chronicle; weights depend on filters.
export function buildSamples(index) {
  const xs = [];
  const ys = [];
  const ts = [];
  const per = new Int32Array(index.territories.length);
  for (const t of index.territories) {
    const [x0, y0, x1, y1] = t.bbox;
    let n = 0;
    if (t.poly) {
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      const step = Math.max(150, Math.sqrt(area / MAX_SAMPLES));
      for (let x = x0 + step / 2; x < x1; x += step) {
        for (let y = y0 + step / 2; y < y1; y += step) {
          if (!pointInPoly(x, y, t.poly)) continue;
          xs.push(x);
          ys.push(y);
          ts.push(t.id);
          n++;
        }
      }
    }
    if (!n) {
      xs.push(t.cx);
      ys.push(t.cy);
      ts.push(t.id);
      n = 1;
    }
    per[t.id] = n;
  }
  const sx = Float64Array.from(xs);
  const sy = Float64Array.from(ys);
  const st = Int32Array.from(ts);
  const sz = new Float64Array(st.length);
  const buckets = new Map();
  for (let i = 0; i < st.length; i++) {
    sz[i] = index.territories[st[i]].z;
    const k = bkey(Math.floor(sx[i] / BUCKET), Math.floor(sy[i] / BUCKET));
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(i);
  }
  // Items: j < n is the aggressive part of sample j, j >= n the passive part of sample j - n.
  return { sx, sy, sz, st, per, buckets, n: st.length, stamp: new Int32Array(st.length * 2), gen: 0 };
}

// Monsters that count for trains under the current filters, split into aggressive and
// passive. Raid bosses, minions and monsters that give no EXP are left out.
// With `onlyTerr` (a Set of territory ids) only those spawn areas count. With `avoid`
// (a monster predicate, e.g. magic or ranged attackers) spawn areas holding an aggressive
// monster it matches are "bad": such a monster joins the train by itself, so the monsters
// within its aggro range do not count and pull routes keep away from it.
export function trainWeights(index, S, pass, params, onlyTerr = null, avoid = null) {
  const T = index.territories.length;
  const cntA = new Float64Array(T);
  const cntP = new Float64Array(T);
  const entA = new Array(T);
  const entP = new Array(T);
  for (const t of index.territories) {
    const a = [];
    const p = [];
    entA[t.id] = a;
    entP[t.id] = p;
    if (onlyTerr && !onlyTerr.has(t.id)) continue;
    for (const e of t.entries) {
      const m = e.m;
      if (m.k === 'r' || m.k === 'm' || !m.xp || !pass(m)) continue;
      if (m.ag) {
        a.push(e);
        cntA[t.id] += e.c;
      } else if (params.passive) {
        p.push(e);
        cntP[t.id] += e.c;
      }
    }
  }
  const badT = new Uint8Array(T);
  let anyBad = false;
  if (avoid)
    for (const t of index.territories)
      if (t.entries.some((e) => e.m.ag && e.m.k !== 'r' && avoid(e.m))) {
        badT[t.id] = 1;
        anyBad = true;
      }
  const w = new Float64Array(S.n * 2);
  const bad = anyBad ? new Uint8Array(S.n) : null; // sample points of bad spawn areas
  for (let i = 0; i < S.n; i++) {
    const t = S.st[i];
    w[i] = cntA[t] / S.per[t];
    w[i + S.n] = cntP[t] / S.per[t];
    if (bad && badT[t]) bad[i] = 1;
  }
  // monsters within aggro range of an avoided one cannot be pulled without waking it: they
  // do not count (this includes the other monsters of the avoided spawn areas)
  if (bad)
    for (let i = 0; i < S.n; i++) {
      if (!bad[i]) continue;
      forNear(S, S.sx[i], S.sy[i], params.aggro, (j) => {
        if (Math.abs(S.sz[j] - S.sz[i]) <= params.zTol) w[j] = w[j + S.n] = 0;
      });
    }
  return { w, cntA, cntP, entA, entP, bad, badT: anyBad ? badT : null };
}

function forNear(S, x, y, r, fn, buckets = S.buckets) {
  const b0x = Math.floor((x - r) / BUCKET);
  const b1x = Math.floor((x + r) / BUCKET);
  const b0y = Math.floor((y - r) / BUCKET);
  const b1y = Math.floor((y + r) / BUCKET);
  const r2 = r * r;
  for (let bx = b0x; bx <= b1x; bx++) {
    for (let by = b0y; by <= b1y; by++) {
      const b = buckets.get(bkey(bx, by));
      if (!b) continue;
      for (const i of b) {
        const dx = S.sx[i] - x;
        const dy = S.sy[i] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) fn(i, d2);
      }
    }
  }
}

// Buckets holding only the sample points that weigh something or are avoided, for the
// given weights. Points left out add nothing to any sum, so results stay the same; with a
// narrow level range most points weigh nothing and the searches get much faster.
const liveCache = new WeakMap();
function live(S, W) {
  const c = liveCache.get(W);
  if (c && c.S === S) return c.b;
  const b = new Map();
  for (const [k, list] of S.buckets) {
    const keep = list.filter((i) => W.w[i] || W.w[i + S.n] || (W.bad && W.bad[i]));
    if (keep.length) b.set(k, keep);
  }
  liveCache.set(W, { S, b });
  return b;
}

// Calls fn(j) for every item the puller picks up standing at (x, y) on floor z.
function forItems(S, W, x, y, z, P, fn) {
  const ra2 = P.aggro * P.aggro;
  const rp2 = P.passive ? P.tagRange * P.tagRange : -1;
  forNear(S, x, y, Math.max(P.aggro, P.passive ? P.tagRange : 0), (i, d2) => {
    if (z !== null && Math.abs(S.sz[i] - z) > P.zTol) return;
    if (W.w[i] && d2 <= ra2) fn(i);
    if (W.w[i + S.n] && d2 <= rp2) fn(i + S.n);
  }, live(S, W));
}

// Is a sample point of a bad spawn area (see trainWeights) within r of (x, y) on floor z?
function nearBad(S, W, x, y, z, r) {
  if (!W.bad) return false;
  let hit = false;
  forNear(S, x, y, r, (i) => {
    if (!hit && W.bad[i] && (z === null || Math.abs(S.sz[i] - z) <= 700)) hit = true;
  });
  return hit;
}

// Heights with monsters near a point, heaviest first (dungeon floors).
export function floorsNear(S, W, x, y, r = 1500) {
  const hist = new Map();
  forNear(S, x, y, r, (i) => {
    const wi = W.w[i] + W.w[i + S.n];
    if (!wi) return;
    const z = Math.round(S.sz[i] / 400) * 400;
    hist.set(z, (hist.get(z) || 0) + wi);
  });
  return [...hist.entries()].sort((a, b) => b[1] - a[1]).map(([z, n]) => ({ z, n }));
}

// Walks the route in order and works out what is in the train at the end.
export function evaluateRoute(index, S, W, path, z, P) {
  const { speed, detach, leash, limit, tagTime } = P;
  const gen = ++S.gen;
  const picks = []; // [item, time picked, distance along route]
  let tags = 0; // passive monsters hit so far (expected)
  let d = 0;
  let danger = false; // passes an aggressive monster the filters exclude
  const visit = (x, y, dist) => {
    if (!danger && nearBad(S, W, x, y, z, P.aggro)) danger = true;
    forItems(S, W, x, y, z, P, (j) => {
      if (S.stamp[j] === gen) return;
      S.stamp[j] = gen;
      picks.push([j, dist / speed + tags * tagTime, dist]);
      if (j >= S.n) tags += W.w[j];
    });
  };
  visit(path[0][0], path[0][1], 0);
  const step = Math.max(50, Math.min(P.aggro, P.passive ? P.tagRange : P.aggro) / 3);
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1];
    const [bx, by] = path[k];
    const seg = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(seg / step));
    for (let s = 1; s <= n; s++) visit(ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n, d + (seg * s) / n);
    d += seg;
  }
  const runTime = d / speed;
  const tagSec = tags * tagTime;
  const total = runTime + tagSec;
  const end = path[path.length - 1];

  // Retained: picked up during the last `detach` seconds (and within the leash).
  const got = new Map(); // territory -> [aggressive retained, passive retained]
  let collected = 0;
  let retained = 0;
  let cut = 0; // distance along the route from which monsters stay in the train
  for (const [j, t, dist] of picks) {
    const w = W.w[j];
    const i = j % S.n;
    collected += w;
    if (total - t > detach + 1e-6) {
      cut = Math.max(cut, dist);
      continue;
    }
    if (leash && Math.hypot(S.sx[i] - end[0], S.sy[i] - end[1]) > leash) continue;
    retained += w;
    const tid = S.st[i];
    let g = got.get(tid);
    if (!g) got.set(tid, (g = [0, 0]));
    g[j < S.n ? 0 : 1] += w;
  }

  return {
    length: d,
    runTime,
    tagSec,
    tags,
    time: total,
    cut,
    collected,
    retained,
    lost: collected - retained,
    casts: Math.ceil(retained / limit - 1e-9),
    danger,
    ...summarize(W, got),
  };
}

// Monsters, EXP, SP and HP of what was gathered: `got` maps territory -> [aggressive, passive].
function summarize(W, got) {
  const mons = new Map();
  let xp = 0;
  let sp = 0;
  let hp = 0;
  const add = (list, cnt, r) => {
    if (!r) return;
    for (const e of list) {
      const c = (e.c * r) / cnt;
      const a = mons.get(e.m.id) || { m: e.m, count: 0 };
      a.count += c;
      mons.set(e.m.id, a);
      xp += c * e.m.xp;
      sp += c * e.m.sp;
      hp += c * e.m.hp;
    }
  };
  for (const [tid, [ra, rp]] of got) {
    add(W.entA[tid], W.cntA[tid], ra);
    add(W.entP[tid], W.cntP[tid], rp);
  }
  const list = [...mons.values()].filter((a) => a.count >= 0.05).sort((a, b) => b.count - a.count);
  const lvls = list.map((a) => a.m.lv);
  return {
    xp,
    sp,
    hp,
    lvMin: lvls.length ? Math.min(...lvls) : 0,
    lvMax: lvls.length ? Math.max(...lvls) : 0,
    monsters: list,
  };
}

const stepLength = (P) => Math.max(100, Math.min(P.aggro, P.passive ? P.tagRange : P.aggro) * 0.75);

// Greedy route: keep stepping in the direction that picks up the most new monsters
// until the time budget (aggro timer) runs out.
function greedyRoute(S, W, x, y, z, P, G = null) {
  const stepLen = stepLength(P);
  const gen = ++S.gen;
  const take = (px, py) => {
    let tg = 0;
    forItems(S, W, px, py, z, P, (j) => {
      if (S.stamp[j] === gen) return;
      S.stamp[j] = gen;
      if (j >= S.n) tg += W.w[j];
    });
    return tg;
  };
  const gain = (px, py) => {
    let g = 0;
    forItems(S, W, px, py, z, P, (j) => {
      if (S.stamp[j] !== gen) g += W.w[j];
    });
    return g;
  };
  const path = [[x, y]];
  let time = take(x, y) * P.tagTime;
  let hx = 0;
  let hy = 0;
  let idle = 0;
  for (;;) {
    if (time + stepLen / P.speed > P.detach) break;
    let best = -1;
    let bx = 0;
    let by = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      if (nearBad(S, W, x + dx * stepLen, y + dy * stepLen, z, P.aggro) || nearBad(S, W, x + (dx * stepLen) / 2, y + (dy * stepLen) / 2, z, P.aggro)) continue;
      if (G && !clear(G, [x, y], [x + dx * stepLen, y + dy * stepLen])) continue; // a wall in the way
      let g = gain(x + dx * stepLen, y + dy * stepLen) + 0.5 * gain(x + dx * stepLen * 2, y + dy * stepLen * 2);
      if (hx * dx + hy * dy < -0.3) g *= 0.6; // avoid running back and forth
      if (g > best) {
        best = g;
        bx = dx;
        by = dy;
      }
    }
    if (best <= 0) {
      if (++idle >= 2 || (!hx && !hy)) break;
      if (nearBad(S, W, x + hx * stepLen, y + hy * stepLen, z, P.aggro)) break;
      if (G && !clear(G, [x, y], [x + hx * stepLen, y + hy * stepLen])) break;
      bx = hx;
      by = hy;
    } else idle = 0;
    x += bx * stepLen;
    y += by * stepLen;
    hx = bx;
    hy = by;
    path.push([x, y]);
    time += stepLen / P.speed + take(x, y) * P.tagTime;
  }
  return path;
}

// Beam search from one start point: keeps the `beam` best partial routes at every step
// and extends each in 24 directions, within the time budget (aggro timer), so
// everything gathered is still in the train at the end.
function beamRoute(S, W, x0, y0, z, P, beam = 8, G = null) {
  const stepLen = stepLength(P);
  const DIRS = 24;
  const around = (px, py, have, extra) => {
    const out = [];
    forItems(S, W, px, py, z, P, (j) => {
      if (!have.has(j) && !(extra && extra.has(j))) out.push(j);
    });
    return out;
  };
  const sum = (items) => {
    let a = 0;
    let p = 0;
    for (const j of items) {
      a += W.w[j];
      if (j >= S.n) p += W.w[j];
    }
    return [a, p];
  };

  const first = around(x0, y0, new Set());
  const [s0, p0] = sum(first);
  let states = [{ x: x0, y: y0, hx: 0, hy: 0, path: [[x0, y0]], got: new Set(first), score: s0, time: p0 * P.tagTime }];
  let best = states[0];

  for (let guard = 0; guard < 400; guard++) {
    const cand = [];
    for (const st of states) {
      for (let k = 0; k < DIRS; k++) {
        const a = (k / DIRS) * Math.PI * 2;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        if (st.hx * dx + st.hy * dy < -0.8) continue; // no U-turns on the spot
        const nx = st.x + dx * stepLen;
        const ny = st.y + dy * stepLen;
        if (nearBad(S, W, nx, ny, z, P.aggro) || nearBad(S, W, st.x + (dx * stepLen) / 2, st.y + (dy * stepLen) / 2, z, P.aggro)) continue;
        if (G && !clear(G, [st.x, st.y], [nx, ny])) continue; // a wall in the way
        const mid = around(st.x + (dx * stepLen) / 2, st.y + (dy * stepLen) / 2, st.got);
        const end = around(nx, ny, st.got, new Set(mid));
        const add = mid.concat(end);
        const [g, pg] = sum(add);
        const time = st.time + stepLen / P.speed + pg * P.tagTime;
        if (time > P.detach + 1e-6) continue;
        cand.push({ st, nx, ny, dx, dy, add, score: st.score + g, time });
      }
    }
    if (!cand.length) break;
    cand.sort((a, b) => b.score - a.score || a.time - b.time);
    const next = [];
    const seen = new Set();
    for (const c of cand) {
      if (next.length >= beam) break;
      const key = `${Math.round(c.nx / 150)},${Math.round(c.ny / 150)},${Math.round(c.score * 10)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const got = new Set(c.st.got);
      for (const j of c.add) got.add(j);
      next.push({ x: c.nx, y: c.ny, hx: c.dx, hy: c.dy, path: [...c.st.path, [c.nx, c.ny]], got, score: c.score, time: c.time });
    }
    states = next;
    if (states[0].score > best.score + 1e-9) best = states[0];
  }
  return best.path;
}

// Dense starting points: monster density per bucket and floor, summed over a 5x5
// neighbourhood, best first, at least `sep` apart. Optional bbox limits the search area.
function hotspots(S, W, P, { max, sep, bbox, inside = null }) {
  const key = (bx, by, zb) => ((bx + 1024) * 2048 + (by + 1024)) * 128 + (zb + 64);
  const dens = new Map();
  for (let i = 0; i < S.n; i++) {
    const wi = W.w[i] + W.w[i + S.n];
    if (!wi) continue;
    const bx = Math.floor(S.sx[i] / BUCKET);
    const by = Math.floor(S.sy[i] / BUCKET);
    const zb = Math.round(S.sz[i] / 400);
    const k = key(bx, by, zb);
    const d = dens.get(k);
    if (d) d.w += wi;
    else dens.set(k, { w: wi, x: bx, y: by, zb, z: S.sz[i] });
  }
  const R = 2;
  const scored = [];
  for (const d of dens.values()) {
    const x = (d.x + 0.5) * BUCKET;
    const y = (d.y + 0.5) * BUCKET;
    if (bbox && (x < bbox[0] || x > bbox[2] || y < bbox[1] || y > bbox[3])) continue;
    if (inside && !inside(x, y)) continue;
    if (nearBad(S, W, x, y, d.z, P.aggro)) continue;
    let s = 0;
    for (let dx = -R; dx <= R; dx++)
      for (let dy = -R; dy <= R; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const n = dens.get(key(d.x + dx, d.y + dy, d.zb + dz));
          if (n) s += n.w;
        }
    scored.push({ x, y, z: d.z, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const seeds = [];
  for (const c of scored) {
    if (seeds.length >= max) break;
    if (seeds.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < sep && Math.abs(p.z - c.z) < P.zTol)) continue;
    seeds.push(c);
  }
  return seeds;
}

function finish(index, S, W, path, z, P) {
  const cx = path.reduce((a, p) => a + p[0], 0) / path.length;
  const cy = path.reduce((a, p) => a + p[1], 0) / path.length;
  return { path, z, cx, cy, ...evaluateRoute(index, S, W, path, z, P) };
}

// Best places for a train under the current filters and parameters (fast, greedy).
export function findSpots(index, S, W, P, count = 10, G = null, inside = null) {
  const seeds = hotspots(S, W, P, { max: 60, sep: (P.speed * P.detach) / 3, inside });
  const results = seeds.map((sd) => finish(index, S, W, greedyRoute(S, W, sd.x, sd.y, sd.z, P, G), sd.z, P)).filter((r) => !r.danger);
  results.sort((a, b) => b.retained - a.retained);
  return results.slice(0, count);
}

// The biggest train the planner can find: beam search from the densest start points
// (optionally only inside `bbox`, the visible part of the map), compared with greedy
// routes so the answer is never worse than the "best spots" list.
export function optimizeTrain(index, S, W, P, bbox = null, G = null, inside = null) {
  const L = P.speed * P.detach;
  // Start points: the same ones the "best spots" list uses plus a denser set.
  const seeds = [...hotspots(S, W, P, { max: 60, sep: L / 3, bbox, inside }), ...hotspots(S, W, P, { max: 40, sep: L / 5, bbox, inside })];
  const uniq = new Map();
  for (const sd of seeds) uniq.set(`${sd.x},${sd.y},${sd.z}`, sd);
  // Greedy from every start point, then beam search from the 25 most promising ones.
  const greedy = [...uniq.values()]
    .map((sd) => ({ sd, r: finish(index, S, W, greedyRoute(S, W, sd.x, sd.y, sd.z, P, G), sd.z, P) }))
    .filter((g) => !g.r.danger);
  greedy.sort((a, b) => b.r.retained - a.r.retained);
  let best = greedy[0]?.r || null;
  for (const { sd } of greedy.slice(0, 25)) {
    const r = finish(index, S, W, beamRoute(S, W, sd.x, sd.y, sd.z, P, 8, G), sd.z, P);
    if (!r.danger && (!best || r.retained > best.retained)) best = r;
  }
  return best;
}

// Gathering in a circle: the puller collects every monster whose spawn area lies within
// `radius` of a gathering point (several neighbouring spawn areas at once), and the mages
// kill the pack there. Monsters are spread evenly over their area, so an area only partly
// inside the circle counts in proportion.
// Returns the circles holding the most monsters, best first, that do not overlap much.
// Share of spawn areas two listed circles may have in common.
const MAX_SHARED = 0.5;

export function findClusters(index, S, W, P, { count = 10, bbox = null, G = null, inside = null } = {}) {
  const R = Math.max(100, P.radius);
  const R2 = R * R;
  const inBox = (x, y) => (!bbox || (x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3])) && (!inside || inside(x, y));
  // monsters inside the circle (the ones near avoided monsters weigh nothing, see trainWeights)
  // with P.clearCircle a circle holding an avoided monster is out (-1)
  const strict = P.clearCircle && W.bad;
  const LB = live(S, W);
  const sumAt = (x, y, z) => {
    let s = 0;
    let bad = false;
    forNear(S, x, y, R, (i, d2) => {
      if (bad || d2 > R2 || Math.abs(S.sz[i] - z) > P.zTol) return;
      if (strict && W.bad[i]) bad = true;
      s += W.w[i] + W.w[i + S.n];
    }, LB);
    return bad ? -1 : s;
  };
  // Start points: weighted centre of the monsters in every cell of size R/2 and floor.
  const cell = R / 2;
  const cells = new Map();
  for (let i = 0; i < S.n; i++) {
    const wi = W.w[i] + W.w[i + S.n];
    if (!wi) continue;
    const k = `${Math.floor(S.sx[i] / cell)},${Math.floor(S.sy[i] / cell)},${Math.round(S.sz[i] / P.zTol)}`;
    const c = cells.get(k);
    if (c) {
      c.w += wi;
      c.x += S.sx[i] * wi;
      c.y += S.sy[i] * wi;
      c.z += S.sz[i] * wi;
    } else cells.set(k, { w: wi, x: S.sx[i] * wi, y: S.sy[i] * wi, z: S.sz[i] * wi });
  }
  let cand = [];
  for (const c of cells.values()) {
    const x = c.x / c.w;
    const y = c.y / c.w;
    if (!inBox(x, y)) continue;
    const z = c.z / c.w;
    const s = sumAt(x, y, z);
    if (s > 0) cand.push({ x, y, z, s });
  }
  cand.sort((a, b) => b.s - a.s);
  // Hill climbing from the most promising start points: move the circle while it gains.
  // The start points stay candidates too: many climb to the same circle, and in a small
  // search area the other places would be lost.
  const starts = cand.slice(0, 150);
  cand = starts.map((c) => {
    let { x, y, s } = c;
    for (let step = R / 4; step >= 100; step /= 2) {
      for (let moved = true, guard = 0; moved && guard < 20; guard++) {
        moved = false;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const nx = x + Math.cos(a) * step;
          const ny = y + Math.sin(a) * step;
          if (!inBox(nx, ny)) continue;
          const ns = sumAt(nx, ny, c.z);
          if (ns > s + 1e-9) {
            x = nx;
            y = ny;
            s = ns;
            moved = true;
          }
        }
      }
    }
    return { x, y, z: c.z, s };
  });
  cand = cand.concat(starts);
  cand.sort((a, b) => b.s - a.s);
  if (G) {
    // walls: count only what can be walked to, then move the best circles a little more
    const sumWalk = (x, y, z) => {
      const F = flood(G, x, y, R * DETOUR);
      let s = 0;
      let bad = false;
      forNear(S, x, y, R, (i, d2) => {
        if (bad || d2 > R2 || Math.abs(S.sz[i] - z) > P.zTol || F.dist(S.sx[i], S.sy[i]) > R * DETOUR) return;
        if (strict && W.bad[i]) bad = true;
        s += W.w[i] + W.w[i + S.n];
      }, LB);
      return bad ? -1 : s;
    };
    // different places only: many start points climb to the same circle
    const uniq = [];
    for (const c of cand) {
      if (uniq.length >= 40) break;
      if (uniq.some((u) => Math.hypot(u.x - c.x, u.y - c.y) < R / 2 && Math.abs(u.z - c.z) < P.zTol)) continue;
      uniq.push(c);
    }
    cand = uniq.map((c) => ({ ...c, s: sumWalk(c.x, c.y, c.z) }));
    cand.sort((a, b) => b.s - a.s);
    cand = cand.map((c, ci) => {
      if (ci >= 8 || c.s <= 0) return c;
      let { x, y, s } = c;
      const step = R / 8;
      for (let moved = true, guard = 0; moved && guard < 3; guard++) {
        moved = false;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const nx = x + Math.cos(a) * step;
          const ny = y + Math.sin(a) * step;
          if (!inBox(nx, ny)) continue;
          const ns = sumWalk(nx, ny, c.z);
          if (ns > s + 1e-9) {
            x = nx;
            y = ny;
            s = ns;
            moved = true;
          }
        }
      }
      return { x, y, z: c.z, s };
    });
    cand.sort((a, b) => b.s - a.s);
  }
  // Circles may overlap, as long as each is a different place: its centre is at least half a
  // radius from the others and most of the spawn areas it gathers are not those of another.
  const picked = [];
  const mainAreas = (cl) => new Set(cl.areas.filter((a) => a.frac >= 0.5).map((a) => a.id));
  for (const c of cand) {
    if (picked.length >= count || c.s < 0.5) break;
    if (picked.some((p) => Math.hypot(p.cx - c.x, p.cy - c.y) < R / 2 && Math.abs(p.z - c.z) < P.zTol)) continue;
    const cl = clusterAt(index, S, W, P, c.x, c.y, c.z, G);
    const mine = mainAreas(cl);
    const same = picked.some((p) => {
      const theirs = mainAreas(p);
      let common = 0;
      for (const id of mine) if (theirs.has(id)) common++;
      return common / Math.max(1, Math.min(mine.size, theirs.size)) > MAX_SHARED;
    });
    if (!same) picked.push(cl);
  }
  return picked;
}

// What a gathering circle at (x, y) on floor z holds. With walls (G) only what can be
// walked to from the centre counts.
export function clusterAt(index, S, W, P, x, y, z, G = null) {
  const R = Math.max(100, P.radius);
  const F = G ? flood(G, x, y, R * DETOUR) : null;
  const got = new Map(); // territory -> [aggressive, passive]
  const inside = new Map(); // territory -> sample points inside the circle
  let retained = 0;
  let passive = 0;
  let danger = false;
  forNear(S, x, y, R, (i, d2) => {
    if (d2 > R * R || Math.abs(S.sz[i] - z) > P.zTol) return;
    if (F && F.dist(S.sx[i], S.sy[i]) > R * DETOUR) return;
    if (W.bad && W.bad[i]) danger = true; // avoided monsters inside: the routes keep away from them
    const wa = W.w[i];
    const wp = W.w[i + S.n];
    if (!wa && !wp) return;
    const tid = S.st[i];
    let g = got.get(tid);
    if (!g) got.set(tid, (g = [0, 0]));
    g[0] += wa;
    g[1] += wp;
    inside.set(tid, (inside.get(tid) || 0) + 1);
    retained += wa + wp;
    passive += wp;
  });
  const areas = [...got.entries()]
    .map(([id, [a, p]]) => ({ id, n: a + p, frac: inside.get(id) / S.per[id] }))
    .sort((a, b) => b.n - a.n);
  return {
    circle: true,
    cx: x,
    cy: y,
    z,
    r: R,
    retained,
    tags: passive,
    casts: Math.ceil(retained / P.limit - 1e-9),
    danger,
    areas,
    ...summarize(W, got),
  };
}

const MOBS_PER_STOP = 1.5; // expected monsters a puller picks up at one stop of his route

// Aggressive monsters of every spawn area (any filter) spread over its sample points: a
// kiting loop must keep away from them, or the train grows by itself.
function aggroAll(index, S) {
  if (S.aggAll) return S.aggAll;
  const per = new Float64Array(index.territories.length);
  for (const t of index.territories) for (const e of t.entries) if (e.m.ag) per[t.id] += e.c;
  const w = new Float64Array(S.n);
  for (let i = 0; i < S.n; i++) w[i] = per[S.st[i]] / S.per[S.st[i]];
  S.aggAll = w;
  return w;
}

// The place to run in circles with the train on one's back while the mages kill it: a
// loop of radius P.loop with no walls on it (geodata) and no aggressive monster within
// its aggro range, as close to the gathering circle's centre as possible, reachable on
// foot from there. Null when there is none within the circle.
export function findKiteLoop(index, S, P, cx, cy, z, G = null) {
  const R = Math.max(100, P.radius);
  const L = Math.max(100, P.loop);
  const agg = aggroAll(index, S);
  const F = G ? flood(G, cx, cy, R * DETOUR) : null;
  const clean = (x, y) => {
    // no aggressive monster close enough to notice the puller on the loop
    let hit = false;
    forNear(S, x, y, L + P.aggro, (i) => {
      if (!hit && agg[i] > 0 && Math.abs(S.sz[i] - z) <= P.zTol) hit = true;
    });
    if (hit) return false;
    if (!G) return true;
    // every block of the loop's disc (plus a margin) is open on all sides
    const [gx, gy] = G.toCell(x, y);
    const rb = Math.ceil((L + 128) / 128);
    for (let dx = -rb; dx <= rb; dx++)
      for (let dy = -rb; dy <= rb; dy++) {
        if (dx * dx + dy * dy > rb * rb) continue;
        if ((G.bits(gx + dx, gy + dy) & 3) !== 3 || (G.bits(gx + dx - 1, gy + dy) & 1) === 0 || (G.bits(gx + dx, gy + dy - 1) & 2) === 0) return false;
      }
    return true;
  };
  let best = null;
  const step = 256;
  for (let ox = -R; ox <= R; ox += step)
    for (let oy = -R; oy <= R; oy += step) {
      const d = Math.hypot(ox, oy);
      if (d > R) continue;
      if (best && d >= best.dist) continue;
      const x = cx + ox;
      const y = cy + oy;
      const walk = F ? F.dist(x, y) : d;
      if (walk > R * DETOUR) continue;
      if (!clean(x, y)) continue;
      best = { x, y, r: L, dist: d, walk };
    }
  return best;
}

export const PULLER_COLORS = ['#3dff8a', '#4fd1ff', '#ffd54a', '#ff8a65', '#c9a8ff', '#ff4fd8'];

// Pull routes for a gathering circle: every puller starts at the centre (where the mages
// stand), runs to the spots where the monsters of his part of the circle are, and comes
// back. The circle is split into angular sectors holding about the same number of
// monsters, one per puller. With walls (G) the routes go around walls and cliffs and
// monsters that cannot be walked to are left out.
// `home` ([x, y]) is where the routes start and end (the kiting loop), default the centre.
export function planPulls(S, W, P, cx, cy, z, G = null, home = null) {
  const R = Math.max(100, P.radius);
  const n = Math.max(1, Math.min(PULLER_COLORS.length, P.pullers | 0));
  const F0 = G ? flood(G, cx, cy, R * DETOUR) : null;
  const pts = [];
  forNear(S, cx, cy, R, (i, d2) => {
    if (d2 > R * R || Math.abs(S.sz[i] - z) > P.zTol || (W.bad && W.bad[i])) return;
    if (F0 && F0.dist(S.sx[i], S.sy[i]) > R * DETOUR) return;
    const w = W.w[i] + W.w[i + S.n];
    if (w > 0) pts.push({ x: S.sx[i], y: S.sy[i], w, wp: W.w[i + S.n] });
  });
  // Waypoints: weighted k-means, one point per ~1.5 expected monsters, so a puller runs
  // to where the monsters are rather than sweeping every corner of the circle.
  const total0 = pts.reduce((t, p) => t + p.w, 0);
  if (!total0) return [];
  const k = Math.max(n, Math.min(60, Math.round(total0 / MOBS_PER_STOP)));
  const cen = [];
  const d2min = pts.map(() => Infinity);
  let first = pts.reduce((b, p) => (p.w > b.w ? p : b), pts[0]);
  cen.push({ x: first.x, y: first.y });
  while (cen.length < k && cen.length < pts.length) {
    const c = cen[cen.length - 1];
    let bi = -1;
    let bs = -1;
    pts.forEach((p, j) => {
      d2min[j] = Math.min(d2min[j], (p.x - c.x) ** 2 + (p.y - c.y) ** 2);
      const sc = p.w * d2min[j];
      if (sc > bs) {
        bs = sc;
        bi = j;
      }
    });
    if (bs <= 0) break;
    cen.push({ x: pts[bi].x, y: pts[bi].y });
  }
  const own = new Int32Array(pts.length);
  for (let it = 0; it < 15; it++) {
    pts.forEach((p, j) => {
      let bd = Infinity;
      cen.forEach((c, ci) => {
        const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
        if (d < bd) {
          bd = d;
          own[j] = ci;
        }
      });
    });
    const acc = cen.map(() => ({ x: 0, y: 0, w: 0 }));
    pts.forEach((p, j) => {
      const a = acc[own[j]];
      a.x += p.x * p.w;
      a.y += p.y * p.w;
      a.w += p.w;
    });
    acc.forEach((a, ci) => {
      if (a.w) cen[ci] = { x: a.x / a.w, y: a.y / a.w };
    });
  }
  // each stop goes to the member point nearest its centre, so it is where monsters are
  const near = cen.map(() => ({ d: Infinity, p: null }));
  pts.forEach((p, j) => {
    const c = cen[own[j]];
    const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2;
    if (d < near[own[j]].d) near[own[j]] = { d, p };
  });
  const wps = cen.map((c, ci) => {
    const p = near[ci].p || c;
    return { x: p.x, y: p.y, w: 0, wp: 0, a: Math.atan2(p.y - cy, p.x - cx) };
  });
  pts.forEach((p, j) => {
    wps[own[j]].w += p.w;
    wps[own[j]].wp += p.wp;
  });
  for (let j = wps.length - 1; j >= 0; j--) if (wps[j].w < 0.05) wps.splice(j, 1);
  if (!wps.length) return [];
  // Sectors: start after the widest angular gap, cut where the running total reaches k/n.
  wps.sort((a, b) => a.a - b.a);
  let gap = -1;
  let start = 0;
  for (let k = 0; k < wps.length; k++) {
    const next = wps[(k + 1) % wps.length];
    let g = next.a - wps[k].a;
    if (g <= 0) g += Math.PI * 2;
    if (g > gap) {
      gap = g;
      start = (k + 1) % wps.length;
    }
  }
  const ring = [...wps.slice(start), ...wps.slice(0, start)];
  const total = ring.reduce((s, p) => s + p.w, 0);
  const groups = Array.from({ length: n }, () => []);
  let acc = 0;
  for (const p of ring) {
    const g = Math.min(n - 1, Math.floor(((acc + p.w / 2) / total) * n));
    groups[g].push(p);
    acc += p.w;
  }
  // Route of each puller: nearest neighbour from the centre, then 2-opt, back to the centre.
  // Distances are walking distances when walls are known.
  return groups
    .filter((g) => g.length)
    .map((g, k) => {
      const [hx, hy] = home || [cx, cy];
      const nodes = [{ x: hx, y: hy }, ...g];
      const m = nodes.length;
      let reach = 0;
      for (const p of g) reach = Math.max(reach, Math.hypot(p.x - cx, p.y - cy));
      const floods = G ? nodes.map((p) => flood(G, p.x, p.y, 2 * reach * DETOUR + 512)) : null;
      const D = Array.from({ length: m }, () => new Float64Array(m));
      for (let i = 0; i < m; i++)
        for (let j = i + 1; j < m; j++) {
          const e = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
          let d = e;
          if (floods) {
            d = Math.min(floods[i].dist(nodes[j].x, nodes[j].y), floods[j].dist(nodes[i].x, nodes[i].y));
            if (d === Infinity) d = e * 3; // no walkable way within reach: heavy penalty
          }
          D[i][j] = D[j][i] = d;
        }
      // visiting order: 0 (centre), ..., 0
      const left = new Set(Array.from({ length: m - 1 }, (_, i) => i + 1));
      const order = [0];
      while (left.size) {
        const last = order[order.length - 1];
        let bi = -1;
        let bd = Infinity;
        for (const j of left)
          if (D[last][j] < bd) {
            bd = D[last][j];
            bi = j;
          }
        order.push(bi);
        left.delete(bi);
      }
      order.push(0);
      for (let improved = true, guard = 0; improved && guard < 50; guard++) {
        improved = false;
        for (let a = 1; a < order.length - 2; a++)
          for (let b = a + 1; b < order.length - 1; b++) {
            const delta = D[order[a - 1]][order[b]] + D[order[a]][order[b + 1]] - D[order[a - 1]][order[a]] - D[order[b]][order[b + 1]];
            if (delta < -1) {
              const seg = order.slice(a, b + 1).reverse();
              order.splice(a, seg.length, ...seg);
              improved = true;
            }
          }
      }
      let length = 0;
      const path = [[hx, hy]];
      for (let q = 1; q < order.length; q++) {
        const u = order[q - 1];
        const v = order[q];
        length += D[u][v];
        const walkable = floods && floods[u].dist(nodes[v].x, nodes[v].y) < Infinity;
        const leg = walkable ? floods[u].path(nodes[v].x, nodes[v].y) : [[nodes[u].x, nodes[u].y], [nodes[v].x, nodes[v].y]];
        for (let t = 1; t < leg.length; t++) path.push(leg[t]);
      }
      const stops = order.slice(1, -1).map((i) => [nodes[i].x, nodes[i].y]);
      const mobs = g.reduce((t, p) => t + p.w, 0);
      const tags = g.reduce((t, p) => t + p.wp, 0);
      return { path, stops, color: PULLER_COLORS[k], length, mobs, tags, time: length / P.speed + tags * P.tagTime };
    });
}

export function nearestLocationName(locations, x, y) {
  let best = null;
  let bd = Infinity;
  for (const l of locations) {
    const d = (l.x - x) ** 2 + (l.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = l;
    }
  }
  return best && Math.sqrt(bd) < 25000 ? best.n : null;
}

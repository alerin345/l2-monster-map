// Train planner: a tank runs a route, aggressive monsters near the route follow him,
// then mages kill the whole pack with AoE (each cast hits at most `limit` targets).
// A monster that is chased for longer than `detach` seconds without being hit drops
// aggro and walks back, so only monsters picked up during the last
// `speed * detach` units of the route are still in the train at the end.

import { pointInPoly } from './data.js';

// Speed buffs (flat bonus to run speed).
export const WIND_WALK = { 0: 0, 1: 20, 2: 33 };
export const SONG_OF_WIND = 20;

// Recomputes the tank run speed from base speed and buffs.
export const withSpeed = (p) => ({ ...p, speed: p.baseSpeed + WIND_WALK[p.ww] + (p.sow ? SONG_OF_WIND : 0) });

export const DEFAULT_TRAIN = withSpeed({
  limit: 16, // AoE target limit
  detach: 30, // seconds of running without hitting before a monster drops aggro
  baseSpeed: 125, // tank run speed without buffs; 158 with Wind Walk 2
  ww: 2, // Wind Walk level: 0 = none, 1 = +20, 2 = +33
  sow: false, // Song of Wind, +20
  aggro: 400, // aggro radius of monsters, game units
  leash: 0, // max distance from the spawn area to the gathering spot, 0 = no limit
  zTol: 700, // height tolerance, separates dungeon floors
  passive: false, // also count passive monsters (the tank has to tag each one)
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
  return { sx, sy, sz, st, per, buckets, n: st.length, stamp: new Int32Array(st.length), gen: 0 };
}

// Monsters that count for trains under the current filters.
export function trainWeights(index, samples, pass, params) {
  const terrCount = new Float64Array(index.territories.length);
  const terrEntries = new Array(index.territories.length);
  for (const t of index.territories) {
    const list = [];
    let c = 0;
    for (const e of t.entries) {
      const m = e.m;
      // raid bosses, minions and monsters that give no EXP are not train material
      if (m.k === 'r' || m.k === 'm' || !m.xp || !pass(m) || (!m.ag && !params.passive)) continue;
      list.push(e);
      c += e.c;
    }
    terrCount[t.id] = c;
    terrEntries[t.id] = list;
  }
  const w = new Float64Array(samples.n);
  for (let i = 0; i < samples.n; i++) w[i] = terrCount[samples.st[i]] / samples.per[samples.st[i]];
  return { w, terrCount, terrEntries };
}

function forNear(S, x, y, r, fn) {
  const b0x = Math.floor((x - r) / BUCKET);
  const b1x = Math.floor((x + r) / BUCKET);
  const b0y = Math.floor((y - r) / BUCKET);
  const b1y = Math.floor((y + r) / BUCKET);
  const r2 = r * r;
  for (let bx = b0x; bx <= b1x; bx++) {
    for (let by = b0y; by <= b1y; by++) {
      const b = S.buckets.get(bkey(bx, by));
      if (!b) continue;
      for (const i of b) {
        const dx = S.sx[i] - x;
        const dy = S.sy[i] - y;
        if (dx * dx + dy * dy <= r2) fn(i);
      }
    }
  }
}

// Heights with monsters near a point, heaviest first (dungeon floors).
export function floorsNear(S, W, x, y, r = 1500) {
  const hist = new Map();
  forNear(S, x, y, r, (i) => {
    if (!W.w[i]) return;
    const z = Math.round(S.sz[i] / 400) * 400;
    hist.set(z, (hist.get(z) || 0) + W.w[i]);
  });
  return [...hist.entries()].sort((a, b) => b[1] - a[1]).map(([z, n]) => ({ z, n }));
}

const pathLength = (path) => {
  let L = 0;
  for (let i = 1; i < path.length; i++) L += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  return L;
};

// Walks the route and collects monsters within aggro range (expected counts).
export function evaluateRoute(index, S, W, path, z, params) {
  const { aggro, speed, detach, leash, zTol, limit } = params;
  const L = pathLength(path);
  const keep = speed * detach; // last part of the route whose monsters stay in the train
  const gen = ++S.gen;
  const end = path[path.length - 1];
  const got = new Map(); // territory id -> [collected, retained]
  let collected = 0;
  let retained = 0;
  const visit = (x, y, d) => {
    forNear(S, x, y, aggro, (i) => {
      const wi = W.w[i];
      if (!wi || S.stamp[i] === gen) return;
      if (z !== null && Math.abs(S.sz[i] - z) > zTol) return;
      S.stamp[i] = gen;
      const ok = L - d <= keep + 1 && (!leash || Math.hypot(S.sx[i] - end[0], S.sy[i] - end[1]) <= leash);
      collected += wi;
      let g = got.get(S.st[i]);
      if (!g) got.set(S.st[i], (g = [0, 0]));
      g[0] += wi;
      if (ok) {
        retained += wi;
        g[1] += wi;
      }
    });
  };
  let d = 0;
  visit(path[0][0], path[0][1], 0);
  const step = Math.max(50, aggro / 3);
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1];
    const [bx, by] = path[k];
    const seg = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(seg / step));
    for (let j = 1; j <= n; j++) visit(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n, d + (seg * j) / n);
    d += seg;
  }

  // Per-monster breakdown of the retained train
  const mons = new Map();
  let xp = 0;
  let sp = 0;
  let hp = 0;
  for (const [tid, [, r]] of got) {
    if (!r) continue;
    const f = r / W.terrCount[tid];
    for (const e of W.terrEntries[tid]) {
      const c = e.c * f;
      const a = mons.get(e.m.id) || { m: e.m, count: 0 };
      a.count += c;
      mons.set(e.m.id, a);
      xp += c * e.m.xp;
      sp += c * e.m.sp;
      hp += c * e.m.hp;
    }
  }
  const list = [...mons.values()].filter((a) => a.count >= 0.05).sort((a, b) => b.count - a.count);
  const lvls = list.map((a) => a.m.lv);
  return {
    length: L,
    time: L / speed,
    keep,
    collected,
    retained,
    lost: collected - retained,
    casts: Math.ceil(retained / limit - 1e-9),
    xp,
    sp,
    hp,
    lvMin: lvls.length ? Math.min(...lvls) : 0,
    lvMax: lvls.length ? Math.max(...lvls) : 0,
    monsters: list,
    terr: [...got.keys()].map((id) => index.territories[id]),
  };
}

// Greedy route: from a start point keep stepping in the direction that picks up the
// most not-yet-collected monsters, until the route is as long as the aggro timer allows.
function greedyRoute(S, W, x, y, z, params) {
  const { aggro, speed, detach, zTol } = params;
  const L = speed * detach;
  const stepLen = aggro;
  const steps = Math.max(1, Math.floor(L / stepLen));
  const gen = ++S.gen;
  const take = (px, py) =>
    forNear(S, px, py, aggro, (i) => {
      if (W.w[i] && Math.abs(S.sz[i] - z) <= zTol) S.stamp[i] = gen;
    });
  const gain = (px, py) => {
    let g = 0;
    forNear(S, px, py, aggro, (i) => {
      if (W.w[i] && S.stamp[i] !== gen && Math.abs(S.sz[i] - z) <= zTol) g += W.w[i];
    });
    return g;
  };
  const path = [[x, y]];
  take(x, y);
  let hx = 0;
  let hy = 0;
  let idle = 0;
  for (let s = 0; s < steps; s++) {
    let best = -1;
    let bx = 0;
    let by = 0;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const nx = x + dx * stepLen;
      const ny = y + dy * stepLen;
      let g = gain(nx, ny) + 0.5 * gain(x + dx * stepLen * 2, y + dy * stepLen * 2);
      if (hx * dx + hy * dy < -0.3) g *= 0.6; // avoid running back and forth
      if (g > best) {
        best = g;
        bx = dx;
        by = dy;
      }
    }
    if (best <= 0) {
      if (++idle >= 2) break;
      if (!hx && !hy) break;
      bx = hx;
      by = hy;
    } else idle = 0;
    x += bx * stepLen;
    y += by * stepLen;
    hx = bx;
    hy = by;
    path.push([x, y]);
    take(x, y);
  }
  return path;
}

// Best places for a train under the current filters and parameters.
export function findSpots(index, S, W, params, count = 10) {
  // Monster density per bucket and height band (numeric keys: x, y, z band).
  const key = (bx, by, zb) => ((bx + 1024) * 2048 + (by + 1024)) * 128 + (zb + 64);
  const dens = new Map();
  for (let i = 0; i < S.n; i++) {
    const wi = W.w[i];
    if (!wi) continue;
    const bx = Math.floor(S.sx[i] / BUCKET);
    const by = Math.floor(S.sy[i] / BUCKET);
    const zb = Math.round(S.sz[i] / 400);
    const k = key(bx, by, zb);
    const d = dens.get(k);
    if (d) d.w += wi;
    else dens.set(k, { w: wi, x: bx, y: by, zb, z: S.sz[i] });
  }
  // Local hotspots (sum over a 5x5 neighbourhood on the same floor).
  const R = 2;
  const scored = [];
  for (const d of dens.values()) {
    let s = 0;
    for (let dx = -R; dx <= R; dx++)
      for (let dy = -R; dy <= R; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const n = dens.get(key(d.x + dx, d.y + dy, d.zb + dz));
          if (n) s += n.w;
        }
    scored.push({ x: (d.x + 0.5) * BUCKET, y: (d.y + 0.5) * BUCKET, z: d.z, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const sep = (params.speed * params.detach) / 3;
  const seeds = [];
  for (const c of scored) {
    if (seeds.length >= 60) break;
    if (seeds.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < sep && Math.abs(p.z - c.z) < params.zTol)) continue;
    seeds.push(c);
  }
  const results = seeds.map((sd) => {
    const path = greedyRoute(S, W, sd.x, sd.y, sd.z, params);
    const cx = path.reduce((a, p) => a + p[0], 0) / path.length;
    const cy = path.reduce((a, p) => a + p[1], 0) / path.length;
    return { path, z: sd.z, cx, cy, ...evaluateRoute(index, S, W, path, sd.z, params) };
  });
  results.sort((a, b) => b.retained - a.retained);
  return results.slice(0, count);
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

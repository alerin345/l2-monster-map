// The train planner's calculations, off the page's main thread so the page stays responsive
// while they run. The page sends its whole planner state ({ type: 'state' }) whenever it
// changes; the worker works on the newest one only, reuses what did not change and posts
// each result as soon as it is ready ({ part, value }), then { done: ver }. A search for the
// best train ({ type: 'optimize' }) runs after the current state.
//
// Monsters in results are sent as ids ({ id, count }); the page swaps them back for its own
// monster objects (see hydrate in plannerClient.js).

import { ATK_MAGIC, ATK_RANGED, loadChronicle, makeFilter, pointInPoly } from './data.js';
import { buildSamples, clusterAt, evaluateRoute, findClusters, findKiteLoop, findSpots, floorsNear, optimizeTrain, planPulls, trainWeights } from './train.js';
import { loadWalls } from './walk.js';

let latest = null; // newest state message
const opts = []; // pending best-train searches
let dirty = false; // the newest state has not been worked out yet
let running = false;

self.onmessage = (e) => {
  const d = e.data;
  if (d.type === 'state') latest = d;
  else if (d.type === 'optimize') opts.push(d);
  kick();
};

function kick() {
  dirty = true;
  if (!running) {
    running = true;
    setTimeout(loop, 0);
  }
}

async function loop() {
  let ctx = null;
  while (dirty || opts.length) {
    try {
      if (dirty) {
        dirty = false;
        if (latest) ctx = await run(latest);
        continue; // a newer state may have come in meanwhile
      }
      const o = opts.shift();
      if (ctx) optimize(ctx, o);
      else self.postMessage({ type: 'opt', id: o.id, best: null });
    } catch (err) {
      console.error(err);
      self.postMessage({ type: 'error', message: String(err && err.message) });
      ctx = null;
    }
  }
  running = false;
}

// Lets newer messages in; true when the state being worked on is no longer the newest.
const superseded = async (st) => {
  await new Promise((r) => setTimeout(r, 0));
  return latest !== st;
};

// One cached value per name, recomputed when one of its dependencies changes (===).
const memos = new Map();
function memo(name, deps, fn) {
  const m = memos.get(name);
  if (m && m.deps.length === deps.length && m.deps.every((d, i) => d === deps[i])) return [m.value, false];
  const value = fn();
  memos.set(name, { deps, value });
  return [value, true];
}

const post = (st, part, value, extra) => self.postMessage({ type: 'part', ver: st.ver, chron: st.s.chronicle, part, value, ...extra });

// Walls of a geodata set; null until loaded (the planner then works without them and runs
// again once they are in).
const walls = new Map();
function wallsOf(set) {
  if (!walls.has(set)) {
    walls.set(set, undefined);
    loadWalls(set).then((g) => {
      walls.set(set, g || null);
      kick(); // work the state out again, now with the walls
    });
  }
  return walls.get(set);
}

const dehydrate = (r) => r && { ...r, monsters: r.monsters.map((a) => ({ id: a.m.id, count: a.count })) };

async function run(st) {
  const s = st.s;
  const index = await loadChronicle(s.chronicle);
  if (latest !== st) return null;
  const P = s.params;
  const [samples] = memo('samples', [index], () => buildSamples(index));

  let G = null;
  if (P.walls) {
    G = wallsOf(s.geoSet);
    if (G !== undefined) post(st, 'walls', s.geoSet);
    G = G || null;
  }

  // filters, monsters left alone, monsters to keep away from (as in the page before)
  const fKey = JSON.stringify(s.filter);
  const [pass] = memo('pass', [fKey], () => makeFilter(s.filter));
  const exKey = s.excluded.join(',');
  const [trainPass] = memo('trainPass', [pass, exKey], () => {
    if (!s.excluded.length) return pass;
    const ex = new Set(s.excluded);
    return (m) => pass(m) && !ex.has(m.id);
  });
  const avoidMask = (s.filter.noMagic ? ATK_MAGIC : 0) | (s.filter.noRanged ? ATK_RANGED : 0);
  const maxRun = s.filter.maxRun;
  const [avoid] = memo('avoid', [P.avoidNearby, avoidMask, maxRun], () =>
    P.avoidNearby && (avoidMask || maxRun !== null) ? (m) => (m.atk & avoidMask) !== 0 || (maxRun !== null && m.run > maxRun) : null,
  );
  const aKey = s.area ? JSON.stringify(s.area) : '';
  const [inside] = memo('inside', [aKey], () => {
    if (!s.area) return null;
    const poly = Float64Array.from(s.area.flat());
    return (x, y) => pointInPoly(x, y, poly);
  });

  const [W, wFresh] = memo('weights', [samples, trainPass, avoid, P.passive, P.aggro, P.zTol], () => trainWeights(index, samples, trainPass, P, null, avoid));
  if (wFresh) {
    const cnt = new Float64Array(W.cntA.length);
    for (let i = 0; i < cnt.length; i++) cnt[i] = W.cntA[i] + W.cntP[i];
    post(st, 'weights', { cnt, badT: W.badT });
  }
  const pKey = JSON.stringify(P);
  const ctx = { index, samples, W, P, G, inside, trainPass, avoid, s };

  // the chosen circle first: its card is what one looks at
  if (s.circle) {
    const { cx, cy, z } = s.circle;
    const ck = `${cx},${cy},${z}`;
    const [ev, evFresh] = memo('evalCircle', [W, pKey, ck, G], () => clusterAt(index, samples, W, P, cx, cy, z, G));
    if (evFresh) post(st, 'evalCircle', dehydrate(ev), { for: ck });
    if (await superseded(st)) return null;
    const [kite, kFresh] = memo('kite', [samples, ck, P.radius, P.loop, P.aggro, P.zTol, G], () => findKiteLoop(index, samples, P, cx, cy, z, G));
    if (kFresh) post(st, 'kite', kite, { for: ck });
    if (await superseded(st)) return null;
    const [pulls, plFresh] = memo('pulls', [W, pKey, ck, G, kite], () => planPulls(samples, W, P, cx, cy, z, G, kite && [kite.x, kite.y]));
    if (plFresh) post(st, 'pulls', pulls, { for: ck });
    if (await superseded(st)) return null;
  }

  // the drawn route
  const path = s.route.path;
  if (path.length) {
    const sk = `${path[0][0]},${path[0][1]}`;
    const [floors, flFresh] = memo('floors', [W, sk], () => floorsNear(samples, W, path[0][0], path[0][1]));
    if (flFresh) post(st, 'floors', floors, { for: sk });
    const z = s.route.z ?? (floors.length ? floors[0].z : null);
    const rk = JSON.stringify(path) + '|' + z;
    const [er, erFresh] = memo('evalRoute', [W, rk, pKey], () => evaluateRoute(index, samples, W, path, z, P));
    if (erFresh) post(st, 'evalRoute', dehydrate(er));
    if (await superseded(st)) return null;
  }

  // gathering circles: several neighbouring spawn areas within the gathering radius
  const [clusters, cFresh] = memo('clusters', [W, P.radius, P.zTol, P.clearCircle, G, inside], () => findClusters(index, samples, W, P, { count: 15, G, inside }));
  if (cFresh) post(st, 'clusters', clusters.map(dehydrate));
  ctx.clusters = clusters;
  if (await superseded(st)) return null;

  // routes for pulling, only while their tab is open (the search takes a while)
  if (s.wantSpots) {
    const [spots, sFresh] = memo('spots', [W, P.detach, P.speed, P.aggro, P.leash, P.zTol, G, inside], () => findSpots(index, samples, W, P, 10, G, inside));
    if (sFresh) post(st, 'spots', spots.map(dehydrate));
  }

  self.postMessage({ type: 'done', ver: st.ver });
  return ctx;
}

// The biggest train: a circle (model 'circle') or a route, in the visible part of the map
// (bbox) and / or among the selected areas (onlySel: area ids).
function optimize(ctx, o) {
  const { index, samples, P, G, inside, trainPass, avoid, clusters } = ctx;
  const W = o.onlySel ? trainWeights(index, samples, trainPass, P, new Set(o.onlySel), avoid) : ctx.W;
  // the first listed place is that very circle when nothing narrows the search
  const listed = o.model === 'circle' && !o.onlySel && !o.bbox && clusters && clusters.length ? clusters[0] : null;
  let best =
    o.model === 'circle'
      ? listed || findClusters(index, samples, W, P, { count: 1, bbox: o.bbox, G, inside })[0] || null
      : optimizeTrain(index, samples, W, P, o.bbox, G, inside);
  if (best && o.model === 'circle' && o.onlySel) {
    // the areas to select: the whole circle under the filters, not only the selected areas
    best = { ...best, selAreas: clusterAt(index, samples, ctx.W, P, best.cx, best.cy, best.z, G).areas };
  }
  self.postMessage({ type: 'opt', id: o.id, best: dehydrate(best) });
}

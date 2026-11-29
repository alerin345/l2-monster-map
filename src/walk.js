// Walking on the terrain: walls and cliffs from geodata (see scripts/walls.mjs). The grid
// has one node per geodata block, 128 x 128 game units; for every block it is known
// whether one can walk to the block east of it and to the block south of it.

const CELL = 128;
const RX0 = 20;
const RY0 = 18;

const wallsP = new Map();
export function loadWalls(set = 'geo') {
  if (!wallsP.has(set)) {
    const p = fetch(`/${set}/walls.bin.gz?v=4`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then(async (buf) => {
        if (!buf) return null;
        let bytes = new Uint8Array(buf);
        // the server may already have decompressed it
        if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
          const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          bytes = new Uint8Array(await new Response(ds).arrayBuffer());
        }
        return parseWalls(bytes);
      })
      .catch(() => null);
    wallsP.set(set, p);
  }
  return wallsP.get(set);
}

// Grid from the decompressed file.
export function parseWalls(bytes) {
  const count = bytes[0] | (bytes[1] << 8);
  const regions = new Map();
  let o = 2;
  for (let k = 0; k < count; k++) {
    regions.set(bytes[o] * 256 + bytes[o + 1], bytes.subarray(o + 2, o + 2 + 16384));
    o += 2 + 16384;
  }
  return makeGrid(regions);
}

function makeGrid(regions) {
  // 2 bits of block (gx, gy): 1 = east open, 2 = south open; unknown land is open
  const bits = (gx, gy) => {
    const reg = regions.get((gx >> 8) * 256 + (gy >> 8));
    if (!reg) return 3;
    const j = (gy & 255) * 256 + (gx & 255);
    return (reg[j >> 2] >> ((j & 3) * 2)) & 3;
  };
  const e = (gx, gy) => (bits(gx, gy) & 1) !== 0;
  const s = (gx, gy) => (bits(gx, gy) & 2) !== 0;
  // can one step from block (gx, gy) by (dx, dy), each -1, 0 or 1?
  const step = (gx, gy, dx, dy) => {
    const h = (x, y, d) => (d > 0 ? e(x, y) : d < 0 ? e(x - 1, y) : true);
    const v = (x, y, d) => (d > 0 ? s(x, y) : d < 0 ? s(x, y - 1) : true);
    if (!dy) return h(gx, gy, dx);
    if (!dx) return v(gx, gy, dy);
    // diagonal: both ways around the corner must be open
    return h(gx, gy, dx) && v(gx + dx, gy, dy) && v(gx, gy, dy) && h(gx, gy + dy, dx);
  };
  return {
    toCell: (x, y) => [Math.floor(x / CELL) + RX0 * 256, Math.floor(y / CELL) + RY0 * 256],
    center: (gx, gy) => [(gx - RX0 * 256 + 0.5) * CELL, (gy - RY0 * 256 + 0.5) * CELL],
    step,
    bits,
  };
}

// 8 directions: dx, dy, cost in blocks
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DW = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

// Shortest walking distances from (x, y) up to maxDist game units (Dijkstra on the grid).
// dist(x, y) -> game units or Infinity; path(x, y) -> [[x, y], ...] from the start.
// The distances depend only on the start block and maxDist, so the last floods are kept and
// reused (the planners flood the same places many times).
const FLOOD_CACHE = 160;
const floodCache = new WeakMap();
export function flood(G, x, y, maxDist) {
  const [cx, cy] = G.toCell(x, y);
  let cache = floodCache.get(G);
  if (!cache) floodCache.set(G, (cache = new Map()));
  const key = `${cx},${cy},${maxDist}`;
  let D = cache.get(key);
  if (D) {
    cache.delete(key); // most recently used goes last
    cache.set(key, D);
  } else {
    D = dijkstra(G, cx, cy, maxDist);
    cache.set(key, D);
    if (cache.size > FLOOD_CACHE) cache.delete(cache.keys().next().value);
  }
  const { dist, prev, gx0, gy0, n } = D;
  const idx = (px, py) => {
    const [gx, gy] = G.toCell(px, py);
    const lx = gx - gx0;
    const ly = gy - gy0;
    return lx < 0 || ly < 0 || lx >= n || ly >= n ? -1 : ly * n + lx;
  };
  return {
    dist(px, py) {
      const i = idx(px, py);
      return i < 0 ? Infinity : dist[i] * CELL;
    },
    path(px, py) {
      let i = idx(px, py);
      if (i < 0 || dist[i] === Infinity) return [[x, y], [px, py]];
      const cells = [];
      for (; i >= 0; i = prev[i]) cells.push(G.center(gx0 + (i % n), gy0 + ((i / n) | 0)));
      cells.reverse();
      cells[0] = [x, y];
      cells[cells.length - 1] = [px, py];
      return smooth(G, cells);
    },
  };
}

function dijkstra(G, cx, cy, maxDist) {
  const r = Math.ceil(maxDist / CELL) + 1;
  const n = 2 * r + 1;
  const gx0 = cx - r;
  const gy0 = cy - r;
  // wall bits of the window plus a one-block border, read once
  const m = n + 2;
  const lb = new Uint8Array(m * m);
  for (let ly = 0; ly < m; ly++) for (let lx = 0; lx < m; lx++) lb[ly * m + lx] = G.bits(gx0 - 1 + lx, gy0 - 1 + ly);
  const bE = (lx, ly) => lb[(ly + 1) * m + lx + 1] & 1;
  const bS = (lx, ly) => lb[(ly + 1) * m + lx + 1] & 2;
  const h = (lx, ly, d) => (d > 0 ? bE(lx, ly) : bE(lx - 1, ly));
  const v = (lx, ly, d) => (d > 0 ? bS(lx, ly) : bS(lx, ly - 1));
  const canStep = (lx, ly, dx, dy) => {
    if (!dy) return h(lx, ly, dx);
    if (!dx) return v(lx, ly, dy);
    return h(lx, ly, dx) && v(lx + dx, ly, dy) && v(lx, ly, dy) && h(lx, ly + dy, dx);
  };
  const dist = new Float32Array(n * n).fill(Infinity);
  const prev = new Int32Array(n * n).fill(-1);
  const limit = maxDist / CELL;
  // binary heap of (cost, index)
  let cap = n * n * 2;
  let hc = new Float32Array(cap);
  let hi = new Int32Array(cap);
  let size = 0;
  const push = (c, i) => {
    if (size === cap) {
      cap *= 2;
      const nc = new Float32Array(cap);
      nc.set(hc);
      hc = nc;
      const ni = new Int32Array(cap);
      ni.set(hi);
      hi = ni;
    }
    let k = size++;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hc[p] <= c) break;
      hc[k] = hc[p];
      hi[k] = hi[p];
      k = p;
    }
    hc[k] = c;
    hi[k] = i;
  };
  const start = r * n + r;
  dist[start] = 0;
  push(0, start);
  while (size) {
    const c = hc[0];
    const i = hi[0];
    size--;
    if (size) {
      const lc = hc[size];
      const li = hi[size];
      let k = 0;
      for (;;) {
        let ch = 2 * k + 1;
        if (ch >= size) break;
        if (ch + 1 < size && hc[ch + 1] < hc[ch]) ch++;
        if (hc[ch] >= lc) break;
        hc[k] = hc[ch];
        hi[k] = hi[ch];
        k = ch;
      }
      hc[k] = lc;
      hi[k] = li;
    }
    if (c > dist[i]) continue;
    const lx = i % n;
    const ly = (i / n) | 0;
    for (let d = 0; d < 8; d++) {
      const dx = DX[d];
      const dy = DY[d];
      const nx = lx + dx;
      const ny = ly + dy;
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
      const nc = c + DW[d];
      if (nc > limit) continue;
      const j = ny * n + nx;
      if (nc >= dist[j]) continue;
      if (!canStep(lx, ly, dx, dy)) continue;
      dist[j] = nc;
      prev[j] = i;
      push(nc, j);
    }
  }
  return { dist, prev, gx0, gy0, n };
}

// Is the straight line between two points walkable on the grid?
export function clear(G, [ax, ay], [bx, by]) {
  const len = Math.hypot(bx - ax, by - ay);
  const n = Math.max(1, Math.ceil(len / (CELL / 2)));
  let [px, py] = G.toCell(ax, ay);
  for (let k = 1; k <= n; k++) {
    const [gx, gy] = G.toCell(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
    const dx = Math.sign(gx - px);
    const dy = Math.sign(gy - py);
    if (Math.abs(gx - px) > 1 || Math.abs(gy - py) > 1) return false;
    if ((dx || dy) && !G.step(px, py, dx, dy)) return false;
    px = gx;
    py = gy;
  }
  return true;
}

// Drops the grid corners a walker would cut anyway (straight lines where nothing blocks).
function smooth(G, pts) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clear(G, pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

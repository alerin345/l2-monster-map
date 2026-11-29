// Terrain built from L2J geodata (see scripts/geodata.mjs): shaded relief images and
// top-surface heights, one file of each per 32768 x 32768 region. There can be several
// geodata sets, each in its own folder under public/ (GEO_SETS).
export const REGION = 32768;
const RX0 = 20;
const RY0 = 18;
const HN = 256; // height samples per region side (128 game units apart)

export const GEO_SETS = [
  { id: 'geo', name: 'geodata' },
  { id: 'geo2', name: 'geodatav2' },
];

const indexP = new Map();
// Region list of a geodata set; the result carries the set id for the other functions.
export function loadGeoIndex(set = 'geo') {
  if (!indexP.has(set)) {
    indexP.set(
      set,
      fetch(`/${set}/index.json`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (j ? { ...j, set } : null))
        .catch(() => null),
    );
  }
  return indexP.get(set);
}

export const regionBounds = (rx, ry) => {
  const x0 = (rx - RX0) * REGION;
  const y0 = (ry - RY0) * REGION;
  return [x0, y0, x0 + REGION, y0 + REGION];
};

export const reliefUrl = (rx, ry, hi, set = 'geo') => `/${set}/${hi ? 'hi' : 'lo'}/${rx}_${ry}.jpg`;

// Regions overlapping a game-coordinate box.
export function regionsIn(index, [x0, y0, x1, y1]) {
  return index.regions.filter(([rx, ry]) => {
    const b = regionBounds(rx, ry);
    return b[2] > x0 && b[0] < x1 && b[3] > y0 && b[1] < y1;
  });
}

const heightCache = new Map();
function loadHeights(set, rx, ry) {
  const k = `${set}/${rx}_${ry}`;
  if (!heightCache.has(k)) {
    heightCache.set(
      k,
      fetch(`/${set}/h/${rx}_${ry}.bin?v=2`)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => (b ? new Int16Array(b) : null))
        .catch(() => null),
    );
  }
  return heightCache.get(k);
}

// Height sampler for a box: resolves to h(x, y) in game units, or null where unknown.
export async function heightSampler(index, box) {
  const regs = regionsIn(index, box);
  const data = new Map();
  await Promise.all(
    regs.map(async ([rx, ry]) => {
      data.set(`${rx}_${ry}`, await loadHeights(index.set || 'geo', rx, ry));
    }),
  );
  return (x, y) => {
    const rx = Math.floor(x / REGION) + RX0;
    const ry = Math.floor(y / REGION) + RY0;
    const h = data.get(`${rx}_${ry}`);
    if (!h) return null;
    const lx = Math.min(HN - 1, Math.max(0, Math.floor((x - (rx - RX0) * REGION) / 128)));
    const ly = Math.min(HN - 1, Math.max(0, Math.floor((y - (ry - RY0) * REGION) / 128)));
    const v = h[ly * HN + lx];
    return v === -32768 ? null : v;
  };
}

// Relief image of a box, composed from the region images (canvas, at most maxPx wide).
export async function reliefCanvas(index, box, maxPx = 4096) {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0;
  const h = y1 - y0;
  const k = Math.min(maxPx / Math.max(w, h), 1 / 32); // px per game unit
  const hi = k > 1 / 100;
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(w * k));
  c.height = Math.max(2, Math.round(h * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1a1712';
  ctx.fillRect(0, 0, c.width, c.height);
  await Promise.all(
    regionsIn(index, box).map(
      ([rx, ry]) =>
        new Promise((res) => {
          const img = new Image();
          img.onload = () => {
            const b = regionBounds(rx, ry);
            ctx.drawImage(img, (b[0] - x0) * k, (b[1] - y0) * k, REGION * k, REGION * k);
            res();
          };
          img.onerror = res;
          img.src = reliefUrl(rx, ry, hi, index.set);
        }),
    ),
  );
  return c;
}

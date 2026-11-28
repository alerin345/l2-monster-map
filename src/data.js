const cache = new Map();

export async function loadChronicle(id) {
  if (cache.has(id)) return cache.get(id);
  const p = fetch(`/data/${id}.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(buildIndex);
  cache.set(id, p);
  p.catch(() => cache.delete(id));
  return p;
}

function centroid(poly) {
  let x = 0;
  let y = 0;
  for (const [px, py] of poly) {
    x += px;
    y += py;
  }
  return [x / poly.length, y / poly.length];
}

const NPC_RACES = new Set(['castle_guard', 'mercenary']);

// Kinds: r = raid boss, q = quest/event monster, c = NPC (castle/fortress guards,
// mercenaries, non-combat objects), m = minion / raid fighter, n = regular monster.
function classify(m) {
  if (m.k === 'r') return 'r';
  if (m.t === 'Quest Monster' || m.t === 'Event Monster') return 'q';
  if (NPC_RACES.has(m.r) || (m.r === 'construct' && !m.t && !m.xp && !m.sp)) return 'c';
  return m.k;
}

// Groups spawns by shared territory so one area on the map lists every monster living there.
export function buildIndex(raw) {
  const monsters = raw.monsters;
  const byId = new Map();
  const terr = new Map();

  const getTerr = (key, make) => {
    let t = terr.get(key);
    if (!t) {
      t = make();
      t.id = terr.size;
      t.entries = [];
      terr.set(key, t);
    }
    return t;
  };

  for (const m of monsters) {
    m.k = classify(m);
    m.total = 0;
    m.terr = [];
    m.spots = [];
    byId.set(m.id, m);
    for (const s of m.s) {
      m.total += s.c;
      let t;
      if (s.a && s.a.length >= 3) {
        t = getTerr(s.a.join(';'), () => {
          const xs = s.a.map((p) => p[0]);
          const ys = s.a.map((p) => p[1]);
          const [cx, cy] = centroid(s.a);
          return {
            poly: s.a,
            cx,
            cy,
            bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
          };
        });
      } else {
        const [x, y] = s.p ? s.p[0] : s.a[0];
        t = getTerr(`p:${x},${y}`, () => ({ poly: null, cx: x, cy: y, bbox: [x, y, x, y] }));
      }
      t.entries.push({ m, c: s.c });
      m.terr.push(t);
      if (s.p) for (const [x, y, ch] of s.p) m.spots.push([x, y, ch]);
    }
  }

  return { chronicle: raw.chronicle, monsters, byId, territories: [...terr.values()], locations: raw.locations };
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Territories that contain the point, or whose centre lies within `radius` game units.
export function territoriesNear(territories, x, y, radius) {
  const r2 = radius * radius;
  return territories.filter((t) => {
    const dx = t.cx - x;
    const dy = t.cy - y;
    if (dx * dx + dy * dy <= r2) return true;
    if (!t.poly) return false;
    const [x0, y0, x1, y1] = t.bbox;
    return x >= x0 && x <= x1 && y >= y0 && y <= y1 && pointInPoly(x, y, t.poly);
  });
}

// Sums spawn counts per monster across the given territories.
export function aggregate(territories, pass) {
  const agg = new Map();
  for (const t of territories) {
    for (const { m, c } of t.entries) {
      if (!pass(m)) continue;
      const a = agg.get(m.id) || { m, count: 0, areas: 0 };
      a.count += c;
      a.areas += 1;
      agg.set(m.id, a);
    }
  }
  return [...agg.values()].sort((a, b) => a.m.lv - b.m.lv || a.m.n.localeCompare(b.m.n));
}

export function makeFilter({ q, minLv, maxLv, kinds, aggroOnly }) {
  const needle = q.trim().toLowerCase();
  return (m) =>
    m.lv >= minLv &&
    m.lv <= maxLv &&
    kinds[m.k] &&
    (!aggroOnly || m.ag) &&
    (!needle || m.n.toLowerCase().includes(needle) || (m.t && m.t.toLowerCase().includes(needle)));
}

export function levelColor(lv) {
  if (lv >= 80) return 'hsl(285, 70%, 60%)';
  const hue = 120 - Math.min(1, Math.max(0, (lv - 1) / 78)) * 120;
  return `hsl(${hue}, 80%, 50%)`;
}

export const KIND_LABEL = { n: 'Potwór', r: 'Raid Boss', m: 'Minion / Raid Fighter', q: 'Quest Monster', c: 'NPC' };

export const KIND_COLOR = { q: '#4fa3ff', c: '#9e9e9e' };

// Colour for a map area: by highest level of its regular monsters, otherwise by kind.
export function areaColor(entries) {
  let lv = 0;
  for (const e of entries) if (!KIND_COLOR[e.m.k] && e.m.lv > lv) lv = e.m.lv;
  if (lv) return levelColor(lv);
  return entries.some((e) => e.m.k === 'q') ? KIND_COLOR.q : KIND_COLOR.c;
}

export const fmt = (n) => n.toLocaleString('pl-PL');

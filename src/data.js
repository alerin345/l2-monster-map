const cache = new Map();

export function loadChronicle(id) {
  if (cache.has(id)) return cache.get(id);
  const raw = fetch(`/data/${id}.json?v=9`) // bump when the data format changes
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
  const p = Promise.all([raw, loadRespawn()]).then(([r, rs]) => buildIndex(r, rs));
  cache.set(id, p);
  p.catch(() => cache.delete(id));
  return p;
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

const CELL = 4096; // spatial grid cell size in game units

// Builds the in-memory index from the compact v5 file (see scripts/compact.mjs).
// `respawn`: { npcId: [min, max, typical] } respawn times in seconds (see loadRespawn).
export function buildIndex(raw, respawn = {}) {
  const territories = raw.areas.map((all, id) => {
    const z = all[0];
    const enc = all.slice(1);
    const n = enc.length / 2;
    const xy = new Float64Array(enc.length);
    let x = enc[0];
    let y = enc[1];
    let x0 = x;
    let y0 = y;
    let x1 = x;
    let y1 = y;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      if (i) {
        x += enc[i * 2];
        y += enc[i * 2 + 1];
      }
      xy[i * 2] = x;
      xy[i * 2 + 1] = y;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { id, z, poly: n >= 3 ? xy : null, cx: sx / n, cy: sy / n, bbox: [x0, y0, x1, y1], entries: [] };
  });

  const byId = new Map();
  const monsters = raw.monsters.map(([id, n, t, lv, k, r, ag, hp, xp, sp, spawns, run = 0, walk = 0, sk = [], rng = 0, atk = 0, soc = 0]) => {
    const m = { id, n, t, lv, k, r, ag, hp, xp, sp, run, walk, sk, rng, atk, soc, total: 0, s: [], terr: [], spots: [] };
    m.k = classify(m);
    m.rs = respawn[id] || null;
    for (const [ai, c, pts] of spawns) {
      const ter = territories[ai];
      const p = [];
      if (pts) for (let i = 0; i < pts.length; i += 3) p.push([pts[i], pts[i + 1], pts[i + 2]]);
      m.total += c;
      m.s.push({ c, t: ter, p });
      m.terr.push(ter);
      m.spots.push(...p);
      ter.entries.push({ m, c });
    }
    m.lname = n.toLowerCase();
    m.ltitle = t.toLowerCase();
    byId.set(id, m);
    return m;
  });

  // Spatial grid for fast hover / click lookups.
  const grid = new Map();
  for (const t of territories) {
    const [x0, y0, x1, y1] = t.bbox;
    for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
      for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
        const key = gx * 100000 + gy;
        let cell = grid.get(key);
        if (!cell) grid.set(key, (cell = []));
        cell.push(t);
      }
    }
  }

  const locations = raw.locations.map(([n, x, y, lv]) => ({ n, x, y, lv }));
  return { chronicle: raw.chronicle, monsters, byId, territories, locations, grid };
}

export function pointInPoly(x, y, xy) {
  let inside = false;
  const n = xy.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = xy[i * 2];
    const yi = xy[i * 2 + 1];
    const xj = xy[j * 2];
    const yj = xy[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Territories that contain the point, or whose centre lies within `radius` game units.
export function territoriesNear(index, x, y, radius) {
  const r2 = radius * radius;
  const out = new Set();
  const reach = Math.max(radius, 1);
  for (let gx = Math.floor((x - reach) / CELL); gx <= Math.floor((x + reach) / CELL); gx++) {
    for (let gy = Math.floor((y - reach) / CELL); gy <= Math.floor((y + reach) / CELL); gy++) {
      const cell = index.grid.get(gx * 100000 + gy);
      if (!cell) continue;
      for (const t of cell) {
        if (out.has(t)) continue;
        const dx = t.cx - x;
        const dy = t.cy - y;
        if (dx * dx + dy * dy <= r2) {
          out.add(t);
          continue;
        }
        if (!t.poly) continue;
        const [x0, y0, x1, y1] = t.bbox;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && pointInPoly(x, y, t.poly)) out.add(t);
      }
    }
  }
  return [...out];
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

// Attack flags of a monster (m.atk).
export const ATK_MAGIC = 1; // casts damage spells
export const ATK_RANGED = 2; // attacks from a distance (archers)
export const ATK_AOE = 512; // some damage spells hit an area

// Elements of a monster's damage spells (higher bits of m.atk).
const ELEMENTS = [
  [4, 'ogień'],
  [8, 'woda'],
  [16, 'wiatr'],
  [32, 'ziemia'],
  [64, 'święty'],
  [128, 'mrok'],
  [256, 'bez atrybutu'],
];
export const magicElements = (m) => ELEMENTS.filter(([b]) => m.atk & b).map(([, n]) => n);

// Marks after a monster name in map tooltips: red ! aggressive, orange ! social (others of
// its group join in when one is attacked).
export const marksHtml = (m) =>
  (m.ag ? '<b class="aggro" title="Agresywny">!</b>' : '') +
  (m.soc ? `<b class="social" title="Social: po uderzeniu pomagają mu inne potwory (zasięg ${m.soc})">!</b>` : '');

// One monster line of a map tooltip.
export const tipRowHtml = (r) =>
  `<div><b>${fmt(Math.round(r.count))}×</b> ${esc(r.m.n)}${r.m.run ? ` <span class="tl">(${r.m.run})</span>` : ''}${marksHtml(r.m)} <span class="tl">Lv ${r.m.lv}${TIP_TAG[r.m.k] || ''}${r.m.atk ? ' · ' + attackNote(r.m) : ''}${r.m.rs ? ' · respawn ' + respawnText(r.m) : ''}</span></div>`;

// Tooltip rows: monsters that pass the filters, then (greyed, at the end) the other monsters
// of the same spawn areas.
export function tipRowsHtml(rows, others = [], max = 12, maxOthers = 8) {
  let html = rows.slice(0, max).map(tipRowHtml).join('');
  if (rows.length > max) html += `<div class="tl">+${rows.length - max} więcej…</div>`;
  if (others.length) {
    html += '<div class="tip-off"><div class="tip-off-head">poza filtrami:</div>' + others.slice(0, maxOthers).map(tipRowHtml).join('');
    if (others.length > maxOthers) html += `<div>+${others.length - maxOthers} więcej…</div>`;
    html += '</div>';
  }
  return html;
}

const TIP_TAG = { q: ' · Quest', c: ' · NPC', r: ' · Raid Boss', m: ' · Minion' };
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

// Short attack description for tooltips: "magia: wiatr, ogień · dystans".
export function attackNote(m) {
  const out = [];
  if (m.atk & ATK_MAGIC) out.push('magia: ' + (magicElements(m).join(', ') || '?'));
  if (m.atk & ATK_RANGED) out.push('dystans');
  return out.join(' · ') + (m.atk & ATK_AOE ? ' <b class="aoe">AOE Magic</b>' : '');
}

// maxRun: only monsters the puller can outrun (run speed at most this), null = any.
export function makeFilter({ q, minLv, maxLv, minSpd = 0, maxSpd = 999, kinds, aggroOnly, noMagic, noRanged, maxRun = null }) {
  const needle = q.trim().toLowerCase();
  return (m) =>
    m.lv >= minLv &&
    m.lv <= maxLv &&
    m.run >= minSpd &&
    m.run <= maxSpd &&
    kinds[m.k] &&
    (!aggroOnly || m.ag) &&
    (!noMagic || !(m.atk & ATK_MAGIC)) &&
    (!noRanged || !(m.atk & ATK_RANGED)) &&
    (maxRun === null || m.run <= maxRun) &&
    (!needle || m.lname.includes(needle) || m.ltitle.includes(needle));
}

const LEVEL_COLORS = Array.from({ length: 100 }, (_, lv) => {
  if (lv >= 80) return 'hsl(285, 70%, 60%)';
  const hue = 120 - Math.min(1, Math.max(0, (lv - 1) / 78)) * 120;
  return `hsl(${hue.toFixed(0)}, 80%, 50%)`;
});

export const levelColor = (lv) => LEVEL_COLORS[Math.min(99, Math.max(0, lv | 0))];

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

// Respawn times, npcId -> [min, max, typical] in seconds (the same for every chronicle).
let respawnP = null;
export function loadRespawn() {
  if (!respawnP) {
    respawnP = fetch('/data/respawn.json?v=1')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return respawnP;
}

// "40–80 s", "5 min", "18–30 h": a duration range in one unit picked by its upper end.
export function durationRange(min, max) {
  const [div, unit] = max < 120 ? [1, 's'] : max < 7200 ? [60, 'min'] : [3600, 'h'];
  const f = (v) => fmt(Math.round((v / div) * 10) / 10);
  return min === max || f(min) === f(max) ? `${f(max)} ${unit}` : `${f(min)}–${f(max)} ${unit}`;
}
export const respawnText = (m) => (m.rs ? durationRange(m.rs[0], m.rs[1]) : null);
export const RESPAWN_HINT = 'Czas od śmierci potwora do jego ponownego pojawienia się. W starszych kronikach może się nieco różnić.';

// Names and descriptions of monster skills, "id:level" -> [name, description].
let skillsP = null;
export function loadSkills() {
  if (!skillsP) {
    skillsP = fetch('/data/skills.json?v=1')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return skillsP;
}

// Gatekeepers and their teleports, per chronicle (public/data/teleports.json, from L2J Mobius).
// chronicles[id] = { src, exact, npcs: [[npcId, name, x, y, z, normal, noblesse]] }
// normal: [name, x, y, z, adena, castleId]; noblesse: [name, x, y, z, adena, tokens, tokenItemId]
let teleportsP = null;
export function loadTeleports() {
  if (!teleportsP) {
    teleportsP = fetch('/data/teleports.json?v=2').then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    teleportsP.catch(() => (teleportsP = null));
  }
  return teleportsP;
}

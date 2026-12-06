import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { SCALE } from './chronicles.js';
import { aggregate, areaColor, marksHtml, territoriesNear, tipRowsHtml } from './data.js';
import { loadGeoIndex, regionBounds, reliefUrl } from './geo.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const RAID_R = 8; // px
const LOC_R = 4.5; // px
const POINT_R = 4; // px, single-point spawns

// Pre-rendered raid boss icon.
const raidSprite = (() => {
  const s = 2 * (RAID_R + 2);
  const dpr = 2;
  const c = document.createElement('canvas');
  c.width = c.height = s * dpr;
  const x = c.getContext('2d');
  x.scale(dpr, dpr);
  x.beginPath();
  x.arc(s / 2, s / 2, RAID_R, 0, Math.PI * 2);
  x.fillStyle = '#8b0000';
  x.fill();
  x.lineWidth = 1.5;
  x.strokeStyle = '#ffcf66';
  x.stroke();
  x.fillStyle = '#fff';
  x.font = '9px sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('☠', s / 2, s / 2 + 0.5);
  return { img: c, size: s };
})();

// One canvas that draws every spawn area, raid boss and location directly, instead of
// thousands of individual Leaflet layers. Leaflet's Canvas renderer is reused only for
// positioning, resizing and zoom animation.
// Arrowheads every `spacing` screen pixels along a polyline, pointing the way it goes.
function arrowsAlong(ctx, pts, color, spacing) {
  let next = spacing / 2;
  let run = 0;
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.lineWidth = 1;
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay] = pts[k - 1];
    const [bx, by] = pts[k];
    const len = Math.hypot(bx - ax, by - ay);
    if (!len) continue;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    while (next <= run + len) {
      const t = next - run;
      const x = ax + ux * t;
      const y = ay + uy * t;
      ctx.beginPath();
      ctx.moveTo(x + ux * 7, y + uy * 7);
      ctx.lineTo(x - ux * 5 - uy * 5, y - uy * 5 + ux * 5);
      ctx.lineTo(x - ux * 5 + uy * 5, y - uy * 5 - ux * 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      next += spacing;
    }
    run += len;
  }
}

// "START" tag next to the point where the pull routes begin and end.
function startLabel(ctx, x, y) {
  ctx.font = 'bold 11px system-ui, sans-serif';
  const w = ctx.measureText('START').width + 8;
  const lx = x + 10;
  const ly = y - 22;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.fillRect(lx, ly, w, 16);
  ctx.strokeStyle = '#ffd54a';
  ctx.lineWidth = 1;
  ctx.strokeRect(lx + 0.5, ly + 0.5, w - 1, 15);
  ctx.fillStyle = '#ffd54a';
  ctx.textBaseline = 'middle';
  ctx.fillText('START', lx + 4, ly + 8.5);
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fillStyle = '#ffd54a';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#000';
  ctx.stroke();
}

const SpawnCanvas = L.Canvas.extend({
  setScene(scene) {
    this._scene = scene;
    this._drawAll();
  },
  setSelection(list) {
    this._sel = list;
    this._drawAll();
  },
  // Areas the train planner keeps away from (aggressive monsters the filters leave out).
  setAvoided(ids) {
    this._avoided = ids;
    this._drawAll();
  },
  _drawAvoided(ctx, a, bx, by, visible) {
    const ids = this._avoided;
    const s = this._scene;
    if (!ids || !s || this._hideAreas) return;
    ctx.beginPath();
    for (const [, list] of s.groups)
      for (const t of list) {
        if (!ids[t.id] || !t.poly || !visible(t)) continue;
        const xy = t.poly;
        ctx.moveTo(xy[0] * a + bx, xy[1] * a + by);
        for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i] * a + bx, xy[i + 1] * a + by);
        ctx.closePath();
      }
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ff3b30';
    ctx.stroke();
    ctx.setLineDash([]);
  },
  // Areas selected with click / Ctrl+click.
  _drawSelection(ctx, a, bx, by) {
    const list = this._sel;
    if (!list || !list.length) return;
    ctx.beginPath();
    for (const t of list) {
      if (t.poly) {
        const xy = t.poly;
        ctx.moveTo(xy[0] * a + bx, xy[1] * a + by);
        for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i] * a + bx, xy[i + 1] * a + by);
        ctx.closePath();
      } else {
        const px = t.cx * a + bx;
        const py = t.cy * a + by;
        ctx.moveTo(px + 7, py);
        ctx.arc(px, py, 7, 0, Math.PI * 2);
      }
    }
    ctx.fillStyle = 'rgba(255, 79, 216, 0.18)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ff4fd8';
    ctx.stroke();
  },
  setRoute(route) {
    this._route = route;
    this._drawAll();
  },
  // Train route: aggro corridor, part whose monsters drop aggro (red) and part kept (green).
  _drawRoute(ctx, a, bx, by) {
    const r = this._route;
    if (!r) return;
    if (r.area?.length) {
      // search area for the best train spots: dashed cyan outline, corners as dots
      const P = r.area.map(([x, y]) => [x * a + bx, y * a + by]);
      ctx.beginPath();
      P.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (P.length > 2) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(79, 209, 255, 0.07)';
        ctx.fill();
      }
      ctx.setLineDash([8, 5]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#4fd1ff';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const [x, y] of P) {
        ctx.moveTo(x + 4, y);
        ctx.arc(x, y, 4, 0, Math.PI * 2);
      }
      ctx.fillStyle = '#4fd1ff';
      ctx.fill();
    }
    if (r.circle) {
      // gathering circle: everything inside is pulled to its centre
      const cx = r.circle.x * a + bx;
      const cy = r.circle.y * a + by;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(6, r.circle.r * a), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(61, 255, 138, 0.08)';
      ctx.fill();
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#3dff8a';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd54a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
    if (r.kite) {
      // kiting loop: the puller runs around it with the train behind him
      const kx = r.kite.x * a + bx;
      const ky = r.kite.y * a + by;
      const kr = Math.max(5, r.kite.r * a);
      ctx.beginPath();
      ctx.arc(kx, ky, kr, 0, Math.PI * 2);
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffa726';
      ctx.stroke();
      ctx.setLineDash([]);
      // arrow on the loop showing the running direction
      const ang = -Math.PI / 4;
      const ax = kx + Math.cos(ang) * kr;
      const ay = ky + Math.sin(ang) * kr;
      const tx = -Math.sin(ang);
      const ty = Math.cos(ang);
      ctx.beginPath();
      ctx.moveTo(ax + tx * 9, ay + ty * 9);
      ctx.lineTo(ax - tx * 3 + Math.cos(ang) * 6, ay - ty * 3 + Math.sin(ang) * 6);
      ctx.lineTo(ax - tx * 3 - Math.cos(ang) * 6, ay - ty * 3 - Math.sin(ang) * 6);
      ctx.closePath();
      ctx.fillStyle = '#ffa726';
      ctx.fill();
    }
    if (r.pulls) {
      // pull routes, one colour per puller
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const p of r.pulls) {
        const pts = p.path.map(([x, y]) => [x * a + bx, y * a + by]);
        ctx.beginPath();
        pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        // stops: where the monsters are picked up
        ctx.beginPath();
        for (const [x, y] of p.stops || []) {
          ctx.moveTo(x * a + bx + 3.5, y * a + by);
          ctx.arc(x * a + bx, y * a + by, 3.5, 0, Math.PI * 2);
        }
        ctx.fillStyle = p.color;
        ctx.fill();
        arrowsAlong(ctx, pts, p.color, 70);
      }
      // start (and end) of the routes
      const starts = new Set();
      for (const p of r.pulls) {
        const [x, y] = p.path[0];
        const key = Math.round(x) + ',' + Math.round(y);
        if (starts.has(key)) continue;
        starts.add(key);
        startLabel(ctx, x * a + bx, y * a + by);
      }
      if (r.circle) {
        // keep the gathering point on top of the routes
        ctx.beginPath();
        ctx.arc(r.circle.x * a + bx, r.circle.y * a + by, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd54a';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#000';
        ctx.stroke();
      }
    }
    if (!r.path.length) return;
    const P = r.path.map(([x, y]) => [x * a + bx, y * a + by]);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (P.length > 1) {
      const line = (pts) => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      };
      line(P);
      ctx.strokeStyle = 'rgba(79, 209, 255, 0.18)';
      ctx.lineWidth = Math.max(4, 2 * r.aggro * a);
      ctx.stroke();
      // split at the cut distance (game units from the start)
      const lost = [P[0]];
      const kept = [];
      let d = 0;
      for (let i = 1; i < r.path.length; i++) {
        const seg = Math.hypot(r.path[i][0] - r.path[i - 1][0], r.path[i][1] - r.path[i - 1][1]);
        if (!kept.length && d + seg >= r.cut) {
          const f = seg ? (r.cut - d) / seg : 0;
          const cx = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * f;
          const cy = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * f;
          lost.push([cx, cy]);
          kept.push([cx, cy]);
        }
        (kept.length ? kept : lost).push(P[i]);
        d += seg;
      }
      if (lost.length > 1 && r.cut > 0) {
        line(lost);
        ctx.setLineDash([8, 6]);
        ctx.strokeStyle = '#ff5252';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (kept.length > 1) {
        line(kept);
        ctx.strokeStyle = '#3dff8a';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    ctx.beginPath();
    for (const [x, y] of P) {
      ctx.moveTo(x + 3, y);
      ctx.arc(x, y, 3, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#fff';
    ctx.fill();
    const [ex, ey] = P[P.length - 1];
    ctx.beginPath();
    ctx.arc(ex, ey, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#ffd54a';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeText('AoE', ex, ey - 17);
    ctx.fillStyle = '#ffd54a';
    ctx.fillText('AoE', ex, ey - 17);
  },
  _updatePaths() {
    this._drawAll();
  },
  _draw() {},
  _redraw() {},
  setShowAreas(on) {
    this._hideAreas = !on;
    this._drawAll();
  },
  _drawAll() {
    const ctx = this._ctx;
    const b = this._bounds;
    const map = this._map;
    if (!ctx || !b || !map) return;
    ctx.clearRect(b.min.x, b.min.y, b.max.x - b.min.x, b.max.y - b.min.y);
    const s = this._scene;
    if (!s) return;

    // game coords -> layer point: p = (zero + g * SCALE) * 2^zoom - pixelOrigin
    const k = Math.pow(2, map.getZoom());
    const o = map.getPixelOrigin();
    const a = SCALE * k;
    const bx = s.cfg.zx * k - o.x;
    const by = s.cfg.zy * k - o.y;
    const vx0 = (b.min.x - bx) / a;
    const vy0 = (b.min.y - by) / a;
    const vx1 = (b.max.x - bx) / a;
    const vy1 = (b.max.y - by) / a;
    const visible = (t) => t.bbox[2] >= vx0 && t.bbox[0] <= vx1 && t.bbox[3] >= vy0 && t.bbox[1] <= vy1;

    ctx.lineWidth = 1;
    for (const [color, list] of this._hideAreas ? [] : s.groups) {
      ctx.beginPath();
      let any = false;
      for (const t of list) {
        if (!visible(t)) continue;
        any = true;
        if (t.poly) {
          const xy = t.poly;
          ctx.moveTo(xy[0] * a + bx, xy[1] * a + by);
          for (let i = 2; i < xy.length; i += 2) ctx.lineTo(xy[i] * a + bx, xy[i + 1] * a + by);
          ctx.closePath();
        } else {
          const px = t.cx * a + bx;
          const py = t.cy * a + by;
          ctx.moveTo(px + POINT_R, py);
          ctx.arc(px, py, POINT_R, 0, Math.PI * 2);
        }
      }
      if (!any) continue;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    this._drawAvoided(ctx, a, bx, by, visible);
    this._drawSelection(ctx, a, bx, by);
    this._drawRoute(ctx, a, bx, by);

    // locations
    ctx.beginPath();
    for (const l of s.locs) {
      const px = l.x * a + bx;
      const py = l.y * a + by;
      ctx.moveTo(px + LOC_R, py);
      ctx.arc(px, py, LOC_R, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#4fd1ff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();

    // raid bosses
    const h = raidSprite.size / 2;
    for (const r of s.raids) {
      const px = r.x * a + bx;
      const py = r.y * a + by;
      if (px < b.min.x - h || px > b.max.x + h || py < b.min.y - h || py > b.max.y + h) continue;
      ctx.drawImage(raidSprite.img, px - h, py - h, raidSprite.size, raidSprite.size);
    }
  },
});


// Per chronicle, the map cells of lands it does not have (public/data/absent.json).
let absentP = null;
const loadAbsent = () =>
  (absentP ||= fetch('/data/absent.json?v=2')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null));

// Fog over lands the chronicle does not have, like the in-game map: soft cloudy clouds with
// ragged edges. Drawn at FOG_PX texture pixels per absent cell; the pattern is fixed to world
// cells, so it does not jump when the chronicle changes.
const FOG_PX = 16;
const fogCache = new Map(); // chronicle + map image -> { url, bounds in cells }
const hash2 = (x, y) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function valueNoise(u, v) {
  const x = Math.floor(u);
  const y = Math.floor(v);
  let fx = u - x;
  let fy = v - y;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(x, y);
  const b = hash2(x + 1, y);
  const c = hash2(x, y + 1);
  const d = hash2(x + 1, y + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
// fractal noise in 0..1, u and v in cells
const fbm = (u, v) => (valueNoise(u / 2.2, v / 2.2) * 0.5 + valueNoise(u / 1.1 + 17, v / 1.1) * 0.27 + valueNoise(u / 0.5, v / 0.5 + 31) * 0.15 + valueNoise(u / 0.24 + 7, v / 0.24) * 0.08);

// Separable box blur of a w×h float field, in place.
function boxBlur(a, w, h, r) {
  const tmp = new Float32Array(a.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += a[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / n;
      s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      a[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

// cells: [[cx, cy]], x0/y0: cell of the canvas origin, w/h in cells
function fogCanvas(cells, x0, y0, w, h) {
  const K = FOG_PX;
  const W = w * K;
  const H = h * K;
  const mask = new Float32Array(W * H);
  for (const [x, y] of cells) {
    const px = (x - x0) * K;
    const py = (y - y0) * K;
    for (let j = 0; j < K; j++) mask.fill(1, (py + j) * W + px, (py + j) * W + px + K);
  }
  for (let i = 0; i < 3; i++) boxBlur(mask, W, H, Math.round(K * 0.35));
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let py = 0; py < H; py++) {
    const v = y0 + (py + 0.5) / K;
    for (let px = 0; px < W; px++) {
      const m = mask[py * W + px];
      if (m <= 0.02) continue;
      const u = x0 + (px + 0.5) / K;
      let n = (fbm(u, v) - 0.5) * 2.4 + 0.5; // stretched: the sum of octaves stays near 0.5
      n = n < 0 ? 0 : n > 1 ? 1 : n;
      // ragged, soft edge: the noise pushes the border in and out
      let e = (m - 0.5 + (n - 0.5) * 0.55) * 1.9 + 0.5;
      e = e <= 0 ? 0 : e >= 1 ? 1 : e * e * (3 - 2 * e);
      if (!e) continue;
      const shade = 0.62 + n * 0.5; // darker hollows, brighter puffs
      const i = (py * W + px) * 4;
      d[i] = Math.min(255, 178 * shade);
      d[i + 1] = Math.min(255, 172 * shade);
      d[i + 2] = Math.min(255, 160 * shade);
      d[i + 3] = 255 * e * (0.8 + n * 0.17);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
// The fog image of the given absent cells over one map image, or undefined when none is on it.
function makeFog(all, cfg, c) {
  // only the cells on the map image (a few lie far outside it)
  const mx0 = Math.floor(-cfg.zx / SCALE / c) - 1;
  const my0 = Math.floor(-cfg.zy / SCALE / c) - 1;
  const mx1 = Math.floor((cfg.w - cfg.zx) / SCALE / c) + 1;
  const my1 = Math.floor((cfg.h - cfg.zy) / SCALE / c) + 1;
  const cells = all.filter(([x, y]) => x >= mx0 && x <= mx1 && y >= my0 && y <= my1);
  if (!cells.length) return;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of cells) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  // a clear border, so the fog fades out instead of ending at the canvas edge
  x0 -= 2;
  y0 -= 2;
  x1 += 2;
  y1 += 2;
  return { url: fogCanvas(cells, x0, y0, x1 - x0 + 1, y1 - y0 + 1).toDataURL(), box: [x0, y0, x1, y1] };
}

export default function MapView({ chronicle, index, pass, selected, query, focus, onPick, onSelect, onLocation, drawing, onRoutePoint, route, onView, trainMode, selection, onAreas, showGeo, geoOpacity = 0.85, showAreas = true, geoSet = 'geo', avoided = null, teleport = null }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const L_ = useRef({});
  const sceneRef = useRef(null);
  const cb = useRef({});
  cb.current = { onPick, onSelect, onLocation, index, pass, drawing, onRoutePoint, onView, trainMode, onAreas, showAreas, avoided };
  const cfg = chronicle.map;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const toLL = (x, y) => [-(cfg.zy + y * SCALE), cfg.zx + x * SCALE];

  // Map instance, spawn canvas, hover + click handling
  useEffect(() => {
    const map = L.map(elRef.current, {
      crs: L.CRS.Simple,
      minZoom: -3,
      maxZoom: 3,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      attributionControl: false,
      renderer: L.canvas({ padding: 0.3 }),
    });
    map.createPane('bg').style.zIndex = 250;
    map.createPane('geo').style.zIndex = 260;
    map.createPane('absent').style.zIndex = 300; // lands that the chronicle does not have yet
    map.createPane('spawns').style.zIndex = 350;
    const spawns = new SpawnCanvas({ pane: 'spawns', padding: 0.3 }).addTo(map);
    const hl = L.layerGroup().addTo(map);
    const tp = L.layerGroup().addTo(map);
    const tip = L.tooltip({ direction: 'top', offset: [0, -10], className: 'terr-tip', opacity: 1 });
    L_.current = { spawns, hl, tip, tp };
    mapRef.current = map;

    // Finds what is under a screen point: raid boss, location or spawn areas.
    const hitTest = (latlng) => {
      const sc = sceneRef.current;
      const { index, pass } = cb.current;
      if (!sc || !index) return null;
      const c = cfgRef.current;
      const x = (latlng.lng - c.zx) / SCALE;
      const y = (-latlng.lat - c.zy) / SCALE;
      const unit = 1 / (Math.pow(2, map.getZoom()) * SCALE); // game units per screen px
      const near = (px, py, r) => (px - x) ** 2 + (py - y) ** 2 <= (r * unit) ** 2;
      for (let i = sc.raids.length - 1; i >= 0; i--) {
        const r = sc.raids[i];
        if (near(r.x, r.y, RAID_R + 1)) return { type: 'raid', m: r.m, x, y };
      }
      for (const l of sc.locs) if (near(l.x, l.y, LOC_R + 2)) return { type: 'loc', loc: l, x, y };
      if (!cb.current.showAreas) return { type: 'area', terr: [], rows: [], others: [], x, y, unit };
      const terr = territoriesNear(index, x, y, (POINT_R + 1) * unit).filter((t) => sc.vis.has(t));
      if (!terr.length) return { type: 'area', terr, rows: [], others: [], x, y, unit };
      return { type: 'area', terr, rows: aggregate(terr, pass), others: aggregate(terr, (m) => !pass(m)), x, y, unit };
    };

    let raf = 0;
    let lastEvt = null;
    let lastKey = '';
    const onMove = (e) => {
      lastEvt = e;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const h = hitTest(lastEvt.latlng);
        let html = '';
        let key = '';
        if (h?.type === 'raid') {
          key = 'r' + h.m.id;
          html = `<b>${esc(h.m.n)}</b>${h.m.run ? ` <span class="tl">(${h.m.run})</span>` : ''}${marksHtml(h.m)} <span class="tl">Raid Boss · Lv ${h.m.lv}</span>`;
        } else if (h?.type === 'loc') {
          key = 'l' + h.loc.n;
          html = `<b>${esc(h.loc.n)}</b>${h.loc.lv ? ` <span class="tl">Lv ${esc(h.loc.lv)}</span>` : ''}`;
        } else if (h?.rows.length) {
          key = 'a' + h.terr.map((t) => t.id).join(',');
          let note = '';
          const av = cb.current.avoided;
          if (av && av.avoid && h.terr.some((t) => av.ids[t.id])) {
            const names = new Set();
            for (const t of h.terr)
              if (av.ids[t.id])
                for (const e of t.entries) if (e.m.ag && e.m.k !== 'r' && av.avoid(e.m)) names.add(e.m.n);
            note = `<div class="tip-avoid">Planer omija ten obszar: są tu agresywne ${esc([...names].slice(0, 4).join(', '))} (odfiltrowane checkboxami)</div>`;
          }
          html = key === lastKey ? null : note + tipRowsHtml(h.rows, h.others);
        }
        map.getContainer().style.cursor = cb.current.drawing ? 'crosshair' : key ? 'pointer' : '';
        if (!key) {
          if (lastKey) tip.remove();
          lastKey = '';
          return;
        }
        if (html !== null && key !== lastKey) tip.setContent(html);
        tip.setLatLng(lastEvt.latlng);
        if (!map.hasLayer(tip)) tip.addTo(map);
        lastKey = key;
      });
    };
    const onOut = () => {
      tip.remove();
      lastKey = '';
    };
    const onClick = (e) => {
      if (cb.current.drawing) {
        const c = cfgRef.current;
        cb.current.onRoutePoint({ x: (e.latlng.lng - c.zx) / SCALE, y: (-e.latlng.lat - c.zy) / SCALE });
        return;
      }
      const h = hitTest(e.latlng);
      if (!h) return;
      if (h.type === 'raid') cb.current.onSelect(h.m.id);
      else if (h.type === 'loc') cb.current.onLocation(h.loc);
      else {
        // Ctrl/Cmd+click adds or removes areas; in the train planner a plain click selects.
        const multi = e.originalEvent.ctrlKey || e.originalEvent.metaKey;
        if (multi || cb.current.trainMode) cb.current.onAreas(h.terr, multi);
        else cb.current.onPick({ x: h.x, y: h.y, radius: (POINT_R + 1) * h.unit });
      }
    };
    map.on('mousemove', onMove);
    map.on('mouseout zoomstart movestart', onOut);
    map.on('click', onClick);
    // report the visible area in game coordinates
    const onMoveEnd = () => {
      const c = cfgRef.current;
      const b = map.getBounds();
      const gx = (lng) => (lng - c.zx) / SCALE;
      const gy = (lat) => (-lat - c.zy) / SCALE;
      cb.current.onView?.([gx(b.getWest()), gy(b.getNorth()), gx(b.getEast()), gy(b.getSouth())]);
    };
    map.on('moveend', onMoveEnd);
    return () => {
      cancelAnimationFrame(raf);
      map.remove();
    };
  }, []);

  // Background image (depends on map calibration)
  useEffect(() => {
    const map = mapRef.current;
    const bounds = [[-cfg.h, 0], [0, cfg.w]];
    L_.current.img?.remove();
    L_.current.img = L.imageOverlay(cfg.img, bounds, { pane: 'bg' }).addTo(map);
    map.setMaxBounds(L.latLngBounds(bounds).pad(0.25));
    map.fitBounds(bounds);
  }, [cfg]);

  // Covers the lands that the chosen chronicle does not have yet (added by later ones) with fog.
  useEffect(() => {
    const map = mapRef.current;
    let alive = true;
    loadAbsent().then((data) => {
      if (!alive || !data) return;
      L_.current.absent?.remove();
      L_.current.absent = null;
      const c = data.cell;
      const ll = (gx, gy) => [-(cfg.zy + gy * SCALE), cfg.zx + gx * SCALE];
      const key = chronicle.id + cfg.img;
      if (!fogCache.has(key)) fogCache.set(key, makeFog(data.chronicles[chronicle.id] || [], cfg, c));
      const fog = fogCache.get(key);
      if (!fog) return;
      const [x0, y0, x1, y1] = fog.box;
      L_.current.absent = L.imageOverlay(fog.url, [ll(x0 * c, (y1 + 1) * c), ll((x1 + 1) * c, y0 * c)], {
        pane: 'absent',
        interactive: false,
      }).addTo(map);
    });
    return () => {
      alive = false;
    };
  }, [cfg, chronicle.id]);

  // Terrain relief from geodata: low-res images when zoomed out, high-res for the
  // regions in view when zoomed in.
  useEffect(() => {
    if (!showGeo) return;
    const map = mapRef.current;
    let alive = true;
    const overlays = [];
    const refresh = () => {
      const hi = map.getZoom() >= 0.5;
      const view = map.getBounds().pad(0.2);
      for (const o of overlays) {
        const want = hi && view.intersects(o.getBounds());
        if (want !== o._hi) {
          o._hi = want;
          o.setUrl(reliefUrl(o._rx, o._ry, want, geoSet));
        }
      }
    };
    loadGeoIndex(geoSet).then((idx) => {
      if (!alive || !idx) return;
      const c = cfgRef.current;
      const ll = (x, y) => [-(c.zy + y * SCALE), c.zx + x * SCALE];
      for (const [rx, ry] of idx.regions) {
        const [x0, y0, x1, y1] = regionBounds(rx, ry);
        const o = L.imageOverlay(reliefUrl(rx, ry, false, geoSet), [ll(x0, y1), ll(x1, y0)], { pane: 'geo', opacity: geoOpacity, interactive: false });
        o._rx = rx;
        o._ry = ry;
        o._hi = false;
        o.addTo(map);
        overlays.push(o);
      }
      L_.current.geo = overlays;
      refresh();
    });
    map.on('moveend zoomend', refresh);
    return () => {
      alive = false;
      map.off('moveend zoomend', refresh);
      overlays.forEach((o) => o.remove());
      L_.current.geo = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGeo, cfg, geoSet]);

  useEffect(() => {
    for (const o of L_.current.geo || []) o.setOpacity(geoOpacity);
  }, [geoOpacity]);

  // Scene: which areas are visible with which colour, raid bosses, locations
  useEffect(() => {
    if (!index) {
      sceneRef.current = null;
      L_.current.spawns.setScene(null);
      return;
    }
    const groups = new Map();
    const vis = new Set();
    for (const t of index.territories) {
      const entries = t.entries.filter((e) => pass(e.m));
      if (!entries.length) continue;
      vis.add(t);
      const color = areaColor(entries);
      let g = groups.get(color);
      if (!g) groups.set(color, (g = []));
      g.push(t);
    }
    const raids = [];
    for (const m of index.monsters) {
      if (m.k !== 'r' || !pass(m)) continue;
      const [x, y] = m.spots.length ? m.spots[0] : [m.terr[0].cx, m.terr[0].cy];
      raids.push({ m, x, y });
    }
    const scene = { cfg, groups, vis, raids, locs: index.locations };
    sceneRef.current = scene;
    L_.current.spawns.setScene(scene);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, pass]);

  // Spawn areas shown or hidden
  useEffect(() => {
    L_.current.spawns.setShowAreas(showAreas);
  }, [showAreas]);

  // Areas the train planner avoids
  useEffect(() => {
    L_.current.spawns.setAvoided(avoided ? avoided.ids : null);
  }, [avoided]);

  // Selected areas
  useEffect(() => {
    L_.current.spawns.setSelection(selection);
  }, [selection]);

  // Train route overlay
  useEffect(() => {
    L_.current.spawns.setRoute(route);
  }, [route]);

  useEffect(() => {
    mapRef.current.getContainer().style.cursor = drawing ? 'crosshair' : '';
  }, [drawing]);

  // Highlights: selected monster and clicked area
  useEffect(() => {
    const g = L_.current.hl;
    g.clearLayers();
    if (!index) return;
    const polyLL = (xy) => {
      const out = [];
      for (let i = 0; i < xy.length; i += 2) out.push(toLL(xy[i], xy[i + 1]));
      return out;
    };
    const outline = (t, color) =>
      t.poly
        ? L.polygon(polyLL(t.poly), { color, weight: 3, fillOpacity: 0.08, interactive: false })
        : L.circleMarker(toLL(t.cx, t.cy), { color, weight: 3, radius: 7, fillOpacity: 0.3, interactive: false });
    if (query) {
      for (const t of query.territories) g.addLayer(outline(t, '#4fd1ff'));
      g.addLayer(
        L.circleMarker(toLL(query.x, query.y), { radius: 5, color: '#fff', weight: 2, fillColor: '#4fd1ff', fillOpacity: 1, interactive: false }),
      );
    }
    const m = selected && index.byId.get(selected);
    if (m) {
      for (const t of m.terr) g.addLayer(outline(t, '#ffd54a'));
      for (const [x, y, ch] of m.spots) {
        g.addLayer(
          L.circleMarker(toLL(x, y), { radius: 5, color: '#000', weight: 1, fillColor: '#ffd54a', fillOpacity: 1, interactive: false }),
        );
        g.addLayer(
          L.marker(toLL(x, y), { icon: L.divIcon({ className: 'spot-label', html: `${ch}%`, iconSize: [36, 14], iconAnchor: [-6, 7] }), interactive: false }),
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, selected, query]);

  // Teleport picked in the teleports list: gatekeeper, destination and a dashed line between them
  useEffect(() => {
    const g = L_.current.tp;
    g.clearLayers();
    if (!teleport) return;
    const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
    const label = (x, y, html, cls) =>
      L.marker(toLL(x, y), { icon: L.divIcon({ className: `tp-label ${cls}`, html, iconSize: null, iconAnchor: [-10, 10] }), interactive: false });
    const { from, to } = teleport;
    if (to) {
      g.addLayer(L.polyline([toLL(from.x, from.y), toLL(to.x, to.y)], { color: '#b48cff', weight: 2, dashArray: '6 6', opacity: 0.9, interactive: false }));
      g.addLayer(L.circleMarker(toLL(to.x, to.y), { radius: 8, color: '#000', weight: 2, fillColor: '#b48cff', fillOpacity: 1, interactive: false }));
      const fee = to.fee ? `${to.fee.toLocaleString('pl-PL')} a` : to.tok ? 'Noblesse' : 'za darmo';
      g.addLayer(label(to.x, to.y, `<b>${esc(to.d)}</b> <span>${fee}</span>`, 'to'));
    }
    g.addLayer(L.circleMarker(toLL(from.x, from.y), { radius: 6, color: '#000', weight: 2, fillColor: '#e3b04b', fillOpacity: 1, interactive: false }));
    g.addLayer(label(from.x, from.y, `GK ${esc(from.n)}`, 'from'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teleport, chronicle]);

  // Fly to a set of territories when asked
  useEffect(() => {
    if (!focus || !focus.terr.length) return;
    const pts = [];
    for (const t of focus.terr) pts.push(toLL(t.bbox[0], t.bbox[1]), toLL(t.bbox[2], t.bbox[3]));
    mapRef.current.flyToBounds(L.latLngBounds(pts).pad(0.4), { maxZoom: focus.maxZoom ?? 1, duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  return <div ref={elRef} className="map" />;
}

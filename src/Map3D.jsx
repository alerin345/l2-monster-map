// 3D view of the visible part of the map. The ground is the real terrain from L2J
// geodata (heights + shaded relief) or the flat drawn map; every spawn area is a slab at
// its real height (Z), so dungeon floors, towers and caves show up as layers.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SCALE } from './chronicles.js';
import { aggregate, areaColor, fmt, tipRowsHtml } from './data.js';
import { heightSampler, loadGeoIndex, reliefCanvas } from './geo.js';
import { loadWalls } from './walk.js';

const U = 100; // game units per scene unit
const SLAB = 1.2; // slab thickness in scene units
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

// Crops the region out of the world map image into a texture.
function regionTexture(cfg, b, onReady) {
  const img = new Image();
  img.onload = () => {
    const px0 = cfg.zx + b[0] * SCALE;
    const py0 = cfg.zy + b[1] * SCALE;
    const pw = (b[2] - b[0]) * SCALE;
    const ph = (b[3] - b[1]) * SCALE;
    const k = Math.min(8, 2048 / Math.max(pw, ph));
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(pw * k));
    c.height = Math.max(2, Math.round(ph * k));
    const x = c.getContext('2d');
    x.fillStyle = '#d9cfb8';
    x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, px0, py0, pw, ph, 0, 0, c.width, c.height);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    onReady(t);
  };
  img.src = cfg.img;
}

function label(text) {
  const c = document.createElement('canvas');
  const x = c.getContext('2d');
  const font = 'bold 28px sans-serif';
  x.font = font;
  const w = Math.ceil(x.measureText(text).width) + 16;
  c.width = w;
  c.height = 40;
  x.font = font;
  x.textBaseline = 'middle';
  x.lineWidth = 6;
  x.strokeStyle = 'rgba(0,0,0,0.85)';
  x.strokeText(text, 8, 20);
  x.fillStyle = '#ffe9a8';
  x.fillText(text, 8, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.userData.aspect = w / 40;
  s.renderOrder = 10;
  return s;
}

// Walls and cliffs the train planner does not cross (see walk.js), drawn as red edges on
// the terrain texture: where there is no red line, one can walk through, also under trees.
function paintWalls(canvas, G, [x0, y0, x1, y1]) {
  const ctx = canvas.getContext('2d');
  const k = canvas.width / (x1 - x0); // px per game unit
  const B = 128;
  const w = Math.max(1, B * k * 0.22);
  const [g0x, g0y] = G.toCell(x0, y0);
  const [g1x, g1y] = G.toCell(x1, y1);
  ctx.fillStyle = 'rgba(255, 59, 48, 0.85)';
  for (let gy = g0y; gy <= g1y; gy++)
    for (let gx = g0x; gx <= g1x; gx++) {
      const [cx, cy] = G.center(gx, gy);
      const px = (cx - B / 2 - x0) * k;
      const py = (cy - B / 2 - y0) * k;
      const b = G.bits(gx, gy);
      if (!(b & 1)) ctx.fillRect(px + B * k - w / 2, py, w, B * k); // east side closed
      if (!(b & 2)) ctx.fillRect(px, py + B * k - w / 2, B * k, w); // south side closed
    }
}

export default function Map3D({ cfg, index, pass, bbox, route, routeZ, selection, plan, title, onClose, geoSet = 'geo' }) {
  const hostRef = useRef(null);
  const tipRef = useRef(null);
  const apiRef = useRef({});
  const planRef = useRef(plan);
  planRef.current = plan;
  const [exag, setExag] = useState(2);
  const [opacity, setOpacity] = useState(1);
  const [groundMode, setGroundMode] = useState('geo'); // 'geo' terrain or 'map' drawn map
  const [showWalls, setShowWalls] = useState(true); // walls and cliffs of the train planner on the terrain
  const [terrainNote, setTerrainNote] = useState('');
  const [stats, setStats] = useState(null);

  useEffect(() => {
    const host = hostRef.current;
    const [bx0, by0, bx1, by1] = bbox;
    const cx = (bx0 + bx1) / 2;
    const cy = (by0 + by1) / 2;
    const sx = (gx) => (gx - cx) / U;
    const sz = (gy) => (gy - cy) / U;

    // spawn areas in the region that pass the filters
    const areas = [];
    for (const t of index.territories) {
      const [x0, y0, x1, y1] = t.bbox;
      if (x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1) continue;
      const vis = t.entries.filter((e) => pass(e.m));
      if (vis.length) areas.push({ t, vis });
    }
    const z0 = median(areas.map((a) => a.t.z));
    const sy = (gz) => (gz - z0) / U;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(host.clientWidth, host.clientHeight);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0d0b09');
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x202030, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-1, 2, -0.5);
    scene.add(sun);

    const w = (bx1 - bx0) / U;
    const h = (by1 - by0) / U;
    const span = Math.max(w, h);

    // everything with a height goes into `lift`, scaled vertically by the exaggeration
    const lift = new THREE.Group();
    lift.scale.y = exag;
    scene.add(lift);

    // ground: real terrain from geodata, or the flat drawn map
    let alive = true;
    const groundMat =
      groundMode === 'geo'
        ? new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity, side: THREE.DoubleSide })
        : new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
    const flatGround = () => {
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, h), groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.renderOrder = -1;
      scene.add(ground);
      regionTexture(cfg, bbox, (t) => {
        if (!alive) return t.dispose();
        groundMat.map = t;
        groundMat.needsUpdate = true;
      });
    };
    if (groundMode === 'geo') {
      setTerrainNote('Wczytywanie terenu…');
      (async () => {
        const gi = await loadGeoIndex(geoSet);
        if (!alive) return;
        if (!gi) {
          setTerrainNote('Brak danych terenu: płaska mapa.');
          flatGround();
          return;
        }
        const [sample, canvas, walls] = await Promise.all([heightSampler(gi, bbox), reliefCanvas(gi, bbox), showWalls ? loadWalls(geoSet) : null]);
        if (!alive) return;
        if (walls) paintWalls(canvas, walls, bbox);
        const gw = bx1 - bx0;
        const gh = by1 - by0;
        const step = Math.max(128, Math.ceil(Math.max(gw, gh) / 400 / 128) * 128);
        const nx = Math.max(2, Math.ceil(gw / step) + 1);
        const ny = Math.max(2, Math.ceil(gh / step) + 1);
        const geo = new THREE.PlaneGeometry(w, h, nx - 1, ny - 1);
        geo.rotateX(-Math.PI / 2); // rows run north to south, like game y
        const pos = geo.attributes.position;
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++) {
            const v = sample(bx0 + (gw * i) / (nx - 1), by0 + (gh * j) / (ny - 1));
            pos.setY(j * nx + i, v === null ? 0 : sy(v));
          }
        geo.computeVertexNormals();
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
        groundMat.map = tex;
        groundMat.needsUpdate = true;
        const terrain = new THREE.Mesh(geo, groundMat);
        terrain.renderOrder = -1;
        lift.add(terrain);
        for (const s of labels) {
          const v = sample(s.userData.gx, s.userData.gy);
          s.userData.h = v === null ? 0 : sy(v);
          s.position.y = s.userData.h * lift.scale.y + 1;
        }
        // the train plan lies on the terrain
        groundAt = (x, y) => {
          const v = sample(x, y);
          return v === null ? null : sy(v);
        };
        drawPlan();
        setTerrainNote('Teren z geodaty L2J: ziemia pod drzewami i dachami (olbrzymie drzewa spłaszczone); czerwone krawędzie to ściany i klify. Lochy pod ziemią widać po zmniejszeniu krycia.');
      })();
    } else {
      setTerrainNote('');
      flatGround();
    }

    // spawn slabs, merged per colour; ranges map triangles back to areas for hover
    const byColor = new Map();
    for (const a of areas) {
      const color = areaColor(a.vis);
      let g = byColor.get(color);
      if (!g) byColor.set(color, (g = []));
      g.push(a);
    }
    const pickables = [];
    for (const [color, list] of byColor) {
      const geos = [];
      const ranges = [];
      let tri = 0;
      const lines = [];
      for (const a of list) {
        const t = a.t;
        let geo;
        const top = sy(t.z);
        if (t.poly) {
          const shape = new THREE.Shape();
          for (let i = 0; i < t.poly.length; i += 2) {
            const X = sx(t.poly[i]);
            const Z = sz(t.poly[i + 1]);
            if (i === 0) shape.moveTo(X, Z);
            else shape.lineTo(X, Z);
            lines.push(X, top, Z);
            const j = (i + 2) % t.poly.length;
            lines.push(sx(t.poly[j]), top, sz(t.poly[j + 1]));
          }
          geo = new THREE.ExtrudeGeometry(shape, { depth: SLAB, bevelEnabled: false });
          geo.rotateX(Math.PI / 2); // shape (x, y) -> (x, 0, y), extrusion goes down
          geo.translate(0, top, 0);
        } else {
          geo = new THREE.CylinderGeometry(1.5, 1.5, SLAB, 10);
          geo.translate(sx(t.cx), top - SLAB / 2, sz(t.cy));
        }
        geo = geo.index ? geo.toNonIndexed() : geo;
        geo.deleteAttribute('uv');
        const n = geo.attributes.position.count / 3;
        ranges.push([tri, a]);
        tri += n;
        geos.push(geo);
      }
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(
        merged,
        new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
      );
      mesh.userData.ranges = ranges;
      lift.add(mesh);
      pickables.push(mesh);
      if (lines.length) {
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
        lift.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color })));
      }
    }

    // selected areas
    const selLines = [];
    for (const t of selection || []) {
      if (!t.poly) continue;
      const top = sy(t.z) + 0.05;
      for (let i = 0; i < t.poly.length; i += 2) {
        const j = (i + 2) % t.poly.length;
        selLines.push(sx(t.poly[i]), top, sz(t.poly[i + 1]), sx(t.poly[j]), top, sz(t.poly[j + 1]));
      }
    }
    if (selLines.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(selLines, 3));
      lift.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff4fd8 })));
    }

    // train route
    if (route?.length > 1) {
      const y = sy(routeZ ?? z0) + 0.3;
      const pts = route.map(([x, yy]) => new THREE.Vector3(sx(x), y, sz(yy)));
      lift.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x3dff8a })));
      const end = new THREE.Mesh(new THREE.SphereGeometry(1.2, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd54a }));
      end.position.copy(pts[pts.length - 1]);
      lift.add(end);
    }

    // train plan: gathering circle, kiting loop and pull routes, following the ground
    // It is redrawn in place when the plan changes, without rebuilding the scene.
    let planGroup = null;
    const planLabels = [];
    let groundAt = null; // terrain height at a game point, once the terrain is loaded
    const drawPlan = () => {
      const plan = planRef.current;
      const ground = groundAt;
      if (planGroup) {
        lift.remove(planGroup);
        planGroup.traverse((o) => {
          o.geometry?.dispose();
          o.material?.dispose();
        });
        planGroup = null;
      }
      for (const s of planLabels) {
        scene.remove(s);
        s.material.map?.dispose();
        s.material.dispose();
        labels.splice(labels.indexOf(s), 1);
      }
      planLabels.length = 0;
      if (!plan) return;
      planGroup = new THREE.Group();
      lift.add(planGroup);
      const base = sy(plan.circle.z);
      const at = (x, y) => {
        const g = ground ? ground(x, y) : null;
        return new THREE.Vector3(sx(x), (g === null ? base : g) + 0.4, sz(y));
      };
      // a polyline cut into short pieces so it follows the terrain
      const draped = (pts) => {
        const out = [];
        for (let k = 0; k < pts.length; k++) {
          if (k) {
            const [ax, ay] = pts[k - 1];
            const [bx, by] = pts[k];
            const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 64));
            for (let q = 1; q < n; q++) out.push(at(ax + ((bx - ax) * q) / n, ay + ((by - ay) * q) / n));
          }
          out.push(at(pts[k][0], pts[k][1]));
        }
        return out;
      };
      const ring = (x, y, r) => draped(Array.from({ length: 181 }, (_, k) => [x + Math.cos((k / 180) * Math.PI * 2) * r, y + Math.sin((k / 180) * Math.PI * 2) * r]));
      const dashed = (pts, color, dash) => {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: dash, gapSize: dash * 0.6 }));
        line.computeLineDistances();
        planGroup.add(line);
      };
      dashed(ring(plan.circle.x, plan.circle.y, plan.circle.r), 0x3dff8a, 3);
      if (plan.kite) dashed(ring(plan.kite.x, plan.kite.y, plan.kite.r), 0xffa726, 1.2);
      const centre = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd54a }));
      centre.position.copy(at(plan.circle.x, plan.circle.y));
      planGroup.add(centre);
      for (const p of plan.pulls || []) {
        const pts = draped(p.path);
        planGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: p.color })));
        // stops
        for (const [x, y] of p.stops || []) {
          const dot = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), new THREE.MeshBasicMaterial({ color: p.color }));
          dot.position.copy(at(x, y));
          planGroup.add(dot);
        }
        // arrows every ~1200 game units, pointing the way
        let run = 0;
        let next = 600;
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1];
          const b = pts[k];
          const len = Math.hypot(b.x - a.x, b.z - a.z) * U;
          while (len && next <= run + len) {
            const t = (next - run) / len;
            const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 10), new THREE.MeshBasicMaterial({ color: p.color }));
            cone.position.lerpVectors(a, b, t);
            cone.position.y += 0.3;
            const dir = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
            cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
            planGroup.add(cone);
            next += 1200;
          }
          run += len;
        }
      }
      // START tag where the routes begin and end
      const first = plan.pulls?.[0]?.path[0];
      if (first) {
        const p0 = at(first[0], first[1]);
        const s = label('START');
        const lh = span * 0.018;
        s.scale.set(lh * s.userData.aspect, lh, 1);
        s.userData.gx = first[0];
        s.userData.gy = first[1];
        s.userData.h = p0.y + 1.5;
        s.position.set(p0.x, s.userData.h * lift.scale.y + 1, p0.z);
        scene.add(s);
        planLabels.push(s);
        labels.push(s);
      }
    };

    // raid bosses
    for (const m of index.monsters) {
      if (m.k !== 'r' || !pass(m)) continue;
      const [x, y] = m.spots.length ? m.spots[0] : [m.terr[0].cx, m.terr[0].cy];
      if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3, 12), new THREE.MeshLambertMaterial({ color: 0xc0392b }));
      cone.rotation.x = Math.PI;
      cone.position.set(sx(x), sy(m.terr[0].z) + 2, sz(y));
      lift.add(cone);
    }

    // location names (on the ground); a zoomed-out region has its names on the map image
    const labels = [];
    const locs = index.locations.filter((l) => l.x >= bx0 && l.x <= bx1 && l.y >= by0 && l.y <= by1);
    if (locs.length <= 60) {
      const lh = span * 0.02; // label height in world units, so it scales like map text
      for (const l of locs) {
        const s = label(l.n);
        s.position.set(sx(l.x), 0.5, sz(l.y));
        s.userData.gx = l.x;
        s.userData.gy = l.y;
        s.userData.h = 0;
        s.scale.set(lh * s.userData.aspect, lh, 1);
        scene.add(s);
        labels.push(s);
      }
    }

    drawPlan();

    // camera
    const camera = new THREE.PerspectiveCamera(45, host.clientWidth / host.clientHeight, 0.1, span * 20 + 1000);
    // start looking almost straight down, like a satellite view
    const topView = () => {
      camera.position.set(0, span * 1.1, span * 0.05);
      controls.target.set(0, 0, 0);
      camera.up.set(0, 1, 0);
    };
    const controls = new MapControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.maxPolarAngle = Math.PI * 0.95; // allow looking from below at underground layers
    controls.minDistance = 3;
    controls.maxDistance = span * 4 + 50;
    controls.zoomToCursor = true;
    topView();
    controls.update();

    // hover
    const ray = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let hoverEvt = null;
    const onMove = (e) => {
      hoverEvt = e;
    };
    const onLeave = () => {
      hoverEvt = null;
      if (tipRef.current) tipRef.current.style.display = 'none';
    };
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    let lastHover = null;
    const doHover = () => {
      const e = hoverEvt;
      hoverEvt = null;
      if (!e || !tipRef.current) return;
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      const tip = tipRef.current;
      if (!hit) {
        tip.style.display = 'none';
        lastHover = null;
        return;
      }
      const ranges = hit.object.userData.ranges;
      let lo = 0;
      let hi = ranges.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ranges[mid][0] <= hit.faceIndex) lo = mid;
        else hi = mid - 1;
      }
      const a = ranges[lo][1];
      if (a !== lastHover) {
        const rows = aggregate([a.t], pass);
        const others = aggregate([a.t], (m) => !pass(m));
        tip.innerHTML = `<div class="tl">Z ${fmt(Math.round(a.t.z))}</div>` + tipRowsHtml(rows, others, 10, 6);
        lastHover = a;
      }
      tip.style.display = 'block';
      tip.style.left = e.clientX - r.left + 14 + 'px';
      tip.style.top = e.clientY - r.top + 14 + 'px';
    };

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      controls.update();
      doHover();
      renderer.render(scene, camera);
    };
    tick();

    const onResize = () => {
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(host);

    apiRef.current = { lift, groundMat, labels, topView, drawPlan };
    const zs = areas.map((a) => a.t.z);
    setStats({ areas: areas.length, zMin: zs.length ? Math.min(...zs) : 0, zMax: zs.length ? Math.max(...zs) : 0, z0 });

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      scene.traverse((o) => {
        o.geometry?.dispose();
        if (o.material) {
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
    // the scene is rebuilt only when the region or data change; sliders update it in place
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, index, pass, bbox, route, routeZ, selection, groundMode, geoSet, showWalls]);

  useEffect(() => apiRef.current.drawPlan?.(), [plan]);

  useEffect(() => {
    if (apiRef.current.lift) apiRef.current.lift.scale.y = exag;
    for (const s of apiRef.current.labels || []) s.position.y = s.userData.h * exag + 1;
  }, [exag]);
  useEffect(() => {
    if (apiRef.current.groundMat) apiRef.current.groundMat.opacity = opacity;
  }, [opacity]);

  return (
    <div className="map3d">
      <div ref={hostRef} className="map3d-canvas" />
      <div ref={tipRef} className="map3d-tip" />
      <div className="map3d-bar">
        <b>Widok 3D{title ? ` · ${title}` : ''}</b>
        <label>
          Wysokość ×{exag}
          <input type="range" min="1" max="8" step="0.5" value={exag} onChange={(e) => setExag(+e.target.value)} />
        </label>
        <label>
          Podłoże
          <select value={groundMode} onChange={(e) => setGroundMode(e.target.value)}>
            <option value="geo">teren (geodata)</option>
            <option value="map">mapa rysunkowa</option>
          </select>
        </label>
        <label>
          Krycie
          <input type="range" min="0" max="1" step="0.05" value={opacity} onChange={(e) => setOpacity(+e.target.value)} />
        </label>
        {groundMode === 'geo' && (
          <label title="Czerwone krawędzie: ściany i klify, przez które planer trainu nie przechodzi. Bez czerwonej linii można przejść, także pod drzewami.">
            <input type="checkbox" checked={showWalls} onChange={(e) => setShowWalls(e.target.checked)} />
            Ściany
          </label>
        )}
        <button className="top-btn" onClick={() => apiRef.current.topView?.()}>
          Z góry
        </button>
        <button onClick={onClose}>Zamknij 3D</button>
      </div>
      <div className="map3d-help">
        Lewy przycisk: przesuwanie · prawy: obrót i pochylenie · kółko: zoom
        {stats && (
          <>
            {' '}
            · {stats.areas} obszarów, Z od {fmt(Math.round(stats.zMin))} do {fmt(Math.round(stats.zMax))} (mapa na Z {fmt(Math.round(stats.z0))})
          </>
        )}
        <br />
        {terrainNote || 'Obszary spawnu wiszą na swojej prawdziwej wysokości nad płaską mapą.'}
      </div>
    </div>
  );
}

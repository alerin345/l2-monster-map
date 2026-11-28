import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { SCALE } from './chronicles.js';
import { areaColor } from './data.js';

const TAG = { q: ' · Quest', c: ' · NPC', r: ' · Raid Boss' };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const raidIcon = L.divIcon({ className: 'raid-icon', html: '<span>☠</span>', iconSize: [16, 16], iconAnchor: [8, 8] });
const locIcon = L.divIcon({ className: 'loc-icon', iconSize: [9, 9], iconAnchor: [4.5, 4.5] });

export default function MapView({ chronicle, index, pass, selected, query, focus, onPick, onSelect, onLocation }) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const layers = useRef({});
  const cb = useRef({});
  cb.current = { onPick, onSelect, onLocation };
  const cfg = chronicle.map;

  const toLL = (x, y) => [-(cfg.zy + y * SCALE), cfg.zx + x * SCALE];

  // Map instance
  useEffect(() => {
    const map = L.map(elRef.current, {
      crs: L.CRS.Simple,
      minZoom: -3,
      maxZoom: 3,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      preferCanvas: true,
      attributionControl: false,
    });
    layers.current.canvas = L.canvas({ padding: 0.5, tolerance: 2 });
    for (const k of ['terr', 'raids', 'locs', 'hl']) layers.current[k] = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => map.remove();
  }, []);

  // Background image + click handler (depend on map calibration)
  useEffect(() => {
    const map = mapRef.current;
    const bounds = [[-cfg.h, 0], [0, cfg.w]];
    layers.current.img?.remove();
    layers.current.img = L.imageOverlay(cfg.img, bounds).addTo(map);
    layers.current.img.bringToBack();
    map.setMaxBounds(L.latLngBounds(bounds).pad(0.25));
    map.fitBounds(bounds);
    const onClick = (e) => {
      const x = (e.latlng.lng - cfg.zx) / SCALE;
      const y = (-e.latlng.lat - cfg.zy) / SCALE;
      const radius = 4 / Math.pow(2, map.getZoom()) / SCALE; // ~4 screen px
      cb.current.onPick({ x, y, radius });
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [cfg]);

  // Spawn territories
  useEffect(() => {
    const g = layers.current.terr;
    g.clearLayers();
    if (!index) return;
    const renderer = layers.current.canvas;
    for (const t of index.territories) {
      const vis = t.entries.filter((e) => pass(e.m));
      if (!vis.length) continue;
      const color = areaColor(vis);
      const tip = () => {
        const rows = vis
          .slice()
          .sort((a, b) => a.m.lv - b.m.lv)
          .slice(0, 12)
          .map((e) => `<div><b>${e.c}×</b> ${esc(e.m.n)} <span class="tl">Lv ${e.m.lv}${TAG[e.m.k] || ''}</span></div>`)
          .join('');
        const more = vis.length > 12 ? `<div class="tl">+${vis.length - 12} więcej…</div>` : '';
        return rows + more;
      };
      const layer = t.poly
        ? L.polygon(t.poly.map(([x, y]) => toLL(x, y)), {
            renderer,
            color,
            weight: 1,
            opacity: 0.9,
            fillColor: color,
            fillOpacity: 0.22,
          })
        : L.circleMarker(toLL(t.cx, t.cy), { renderer, radius: 4, color, weight: 1, fillColor: color, fillOpacity: 0.7 });
      layer.bindTooltip(tip, { sticky: true, className: 'terr-tip', direction: 'top', offset: [0, -8] });
      g.addLayer(layer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, pass]);

  // Raid boss markers
  useEffect(() => {
    const g = layers.current.raids;
    g.clearLayers();
    if (!index) return;
    for (const m of index.monsters) {
      if (m.k !== 'r' || !pass(m)) continue;
      const pos = m.spots.length ? [m.spots[0][0], m.spots[0][1]] : [m.terr[0].cx, m.terr[0].cy];
      const mk = L.marker(toLL(...pos), { icon: raidIcon, zIndexOffset: 500 });
      mk.bindTooltip(`<b>${esc(m.n)}</b> <span class="tl">Raid Boss · Lv ${m.lv}</span>`, { direction: 'top', offset: [0, -10] });
      mk.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onSelect(m.id);
      });
      g.addLayer(mk);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, pass]);

  // Hunting-zone locations
  useEffect(() => {
    const g = layers.current.locs;
    g.clearLayers();
    if (!index) return;
    for (const loc of index.locations) {
      const mk = L.marker(toLL(loc.x, loc.y), { icon: locIcon, zIndexOffset: 200 });
      mk.bindTooltip(`<b>${esc(loc.n)}</b>${loc.lv ? ` <span class="tl">Lv ${esc(loc.lv)}</span>` : ''}`, {
        direction: 'top',
        offset: [0, -6],
      });
      mk.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onLocation(loc);
      });
      g.addLayer(mk);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Highlights: selected monster and clicked area
  useEffect(() => {
    const g = layers.current.hl;
    g.clearLayers();
    if (!index) return;
    const outline = (t, color) =>
      t.poly
        ? L.polygon(t.poly.map(([x, y]) => toLL(x, y)), { color, weight: 3, fillOpacity: 0.08, interactive: false })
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
          L.circleMarker(toLL(x, y), { radius: 5, color: '#000', weight: 1, fillColor: '#ffd54a', fillOpacity: 1 }).bindTooltip(
            `Możliwy punkt spawnu: ${ch}%`,
          ),
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, selected, query]);

  // Fly to a set of territories when asked
  useEffect(() => {
    if (!focus || !focus.terr.length) return;
    const pts = [];
    for (const t of focus.terr) {
      pts.push(toLL(t.bbox[0], t.bbox[1]), toLL(t.bbox[2], t.bbox[3]));
    }
    mapRef.current.flyToBounds(L.latLngBounds(pts).pad(0.4), { maxZoom: 1, duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  return <div ref={elRef} className="map" />;
}

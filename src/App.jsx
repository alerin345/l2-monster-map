import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import MapView from './MapView.jsx';
import Sidebar from './Sidebar.jsx';
import TrainPanel from './TrainPanel.jsx';
import { CHRONICLES, byId } from './chronicles.js';
import { ATK_MAGIC, ATK_RANGED, aggregate, loadChronicle, makeFilter, pointInPoly, territoriesNear } from './data.js';
import { DEFAULT_TRAIN, buildSamples, clusterAt, findKiteLoop, planPulls, evaluateRoute, findClusters, findSpots, floorsNear, optimizeTrain, trainWeights, withSpeed } from './train.js';
import { loadSettings, saveSettings } from './storage.js';
import { loadWalls } from './walk.js';
import { GEO_SETS } from './geo.js';
import { nearestLocationName } from './train.js';

// three.js is loaded only when the 3D view is opened
const Map3D = lazy(() => import('./Map3D.jsx'));

const saved = loadSettings();

// Chronicle: link > last used > Interlude.
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const c = byId[p.get('c')] ? p.get('c') : byId[saved.chronicle] ? saved.chronicle : 'interlude';
  const m = +p.get('m') || null;
  return { c, m, train: p.get('mode') === 'train' };
}

// By default only regular monsters are shown.
const DEFAULT_FILTERS = { q: '', minLv: 1, maxLv: 99, minSpd: 0, maxSpd: 999, kinds: { n: true, r: false, m: false, q: false, c: false }, aggroOnly: false, noMagic: true, noRanged: true, outrunOnly: true };
const initialFilters = () => ({
  ...DEFAULT_FILTERS,
  minLv: saved.minLv || DEFAULT_FILTERS.minLv,
  maxLv: saved.maxLv || DEFAULT_FILTERS.maxLv,
  minSpd: saved.minSpd ?? DEFAULT_FILTERS.minSpd,
  maxSpd: saved.maxSpd ?? DEFAULT_FILTERS.maxSpd,
  noMagic: saved.noMagic ?? DEFAULT_FILTERS.noMagic,
  noRanged: saved.noRanged ?? DEFAULT_FILTERS.noRanged,
  outrunOnly: saved.outrunOnly ?? DEFAULT_FILTERS.outrunOnly,
});
const initialTrain = () => withSpeed({ ...DEFAULT_TRAIN, ...(saved.train || {}) });
const NO_ROUTE = { path: [], z: null };

export default function App() {
  const initial = useMemo(readHash, []);
  const [chronicleId, setChronicleId] = useState(initial.c);
  const [index, setIndex] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState(initialFilters);
  const [selected, setSelected] = useState(initial.m);
  const [query, setQuery] = useState(null);
  const [focus, setFocus] = useState(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [mode, setMode] = useState(initial.train ? 'train' : 'mobs');
  const [trainParams, setTrainParams] = useState(initialTrain);
  const [optimizing, setOptimizing] = useState(false);
  const [optResult, setOptResult] = useState(null);
  const [selArea, setSelArea] = useState(() => new Set()); // selected spawn area ids
  const [view3d, setView3d] = useState(null); // region shown in 3D, game coordinates
  const [showGeo, setShowGeo] = useState(saved.geo ?? true); // terrain relief from geodata
  const [geoOpacity, setGeoOpacity] = useState(saved.geoOpacity ?? 0.85);
  const [showAreas, setShowAreas] = useState(saved.areas ?? true); // spawn area polygons
  // geodata set used by the terrain, the 3D view and every planner
  const [geoSet, setGeoSet] = useState(GEO_SETS.some((g) => g.id === saved.geoSet) ? saved.geoSet : 'geo');
  useEffect(() => saveSettings({ geoSet }), [geoSet]);
  useEffect(() => saveSettings({ areas: showAreas }), [showAreas]);
  useEffect(() => saveSettings({ geo: showGeo, geoOpacity }), [showGeo, geoOpacity]);
  const viewRef = useRef(null); // visible part of the map in game coordinates

  // Remember chronicle, level range and train settings.
  useEffect(() => saveSettings({ chronicle: chronicleId }), [chronicleId]);
  useEffect(
    () =>
      saveSettings({
        minLv: filters.minLv,
        maxLv: filters.maxLv,
        minSpd: filters.minSpd,
        maxSpd: filters.maxSpd,
        noMagic: filters.noMagic,
        noRanged: filters.noRanged,
        outrunOnly: filters.outrunOnly,
      }),
    [filters.minLv, filters.maxLv, filters.minSpd, filters.maxSpd, filters.noMagic, filters.noRanged, filters.outrunOnly],
  );
  useEffect(() => {
    const { speed, ...rest } = trainParams; // speed is derived
    saveSettings({ train: rest });
  }, [trainParams]);
  const [route, setRoute] = useState(NO_ROUTE);
  const [circle, setCircle] = useState(null); // chosen gathering circle { cx, cy, z }
  const [hiddenPulls, setHiddenPulls] = useState(() => new Set()); // pullers whose route is hidden
  useEffect(() => setHiddenPulls(new Set()), [circle]);
  const [drawing, setDrawing] = useState(false);
  // area the best train spots are searched in, drawn by clicking its corners
  const [searchArea, setSearchArea] = useState([]);
  const [areaDrawing, setAreaDrawing] = useState(false);
  // monsters the pullers leave alone: not pulled and not counted (places with them stay)
  const [excluded, setExcluded] = useState(() => new Set(saved.excluded || []));
  useEffect(() => saveSettings({ excluded: [...excluded] }), [excluded]);

  const chronicle = byId[chronicleId];
  const train = mode === 'train';

  useEffect(() => {
    let alive = true;
    setIndex(null);
    setError(null);
    setQuery(null);
    setRoute(NO_ROUTE);
    setCircle(null);
    setSelArea(new Set());
    setView3d(null);
    loadChronicle(chronicleId)
      .then((ix) => alive && setIndex(ix))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [chronicleId]);

  // Keep the view in the URL so it can be shared.
  useEffect(() => {
    const p = new URLSearchParams({ c: chronicleId });
    if (selected) p.set('m', selected);
    if (train) p.set('mode', 'train');
    history.replaceState(null, '', '#' + p.toString());
  }, [chronicleId, selected, train]);

  // Follow manual edits of the URL hash (e.g. a pasted link).
  useEffect(() => {
    const onHash = () => {
      const h = readHash();
      setChronicleId(h.c);
      setSelected(h.m);
      setMode(h.train ? 'train' : 'mobs');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Drop the selection if the monster does not exist in the newly loaded chronicle.
  useEffect(() => {
    if (index && selected && !index.byId.has(selected)) setSelected(null);
  }, [index, selected]);

  // Typing in the search box stays responsive; the map and list catch up a moment later.
  const deferredFilters = useDeferredValue(filters);
  // Fastest monster the puller can still outrun (puller speed minus the needed margin).
  const outrunMax = trainParams.speed - trainParams.outrun;
  const maxRun = filters.outrunOnly ? outrunMax : null;
  const pass = useMemo(() => makeFilter({ ...deferredFilters, maxRun }), [deferredFilters, maxRun]);

  const selectMonster = useCallback(
    (id, fly = true) => {
      setSelected(id);
      setPanelOpen(true);
      if (id) setMode('mobs');
      const m = id && index?.byId.get(id);
      if (m && fly) setFocus({ terr: m.terr });
    },
    [index],
  );

  const onPick = useCallback(
    ({ x, y, radius }) => {
      if (!index) return;
      const terr = territoriesNear(index, x, y, radius);
      setSelected(null);
      setPanelOpen(true);
      setMode('mobs');
      setQuery({ x, y, title: 'Wybrany punkt na mapie', territories: terr });
    },
    [index],
  );

  const onLocation = useCallback(
    (loc) => {
      if (!index) return;
      const terr = territoriesNear(index, loc.x, loc.y, 7000);
      setSelected(null);
      setPanelOpen(true);
      setMode('mobs');
      setQuery({ x: loc.x, y: loc.y, title: loc.n, lv: loc.lv, territories: terr });
      setFocus({ terr });
    },
    [index],
  );

  const queryRows = useMemo(() => (query ? aggregate(query.territories, pass) : null), [query, pass]);

  // ---- Train planner ----
  const tp = useDeferredValue(trainParams);
  const samples = useMemo(() => (index && train ? buildSamples(index) : null), [index, train]);
  // Monsters that must not be in the train (magic / ranged attackers, by the filters).
  const avoidMask = (filters.noMagic ? ATK_MAGIC : 0) | (filters.noRanged ? ATK_RANGED : 0);
  // (monsters the user chose not to pull are only left out of the count, see trainPass: one
  // can pull the monsters around them without waking them)
  const avoid = useMemo(
    () =>
      trainParams.avoidNearby && (avoidMask || maxRun !== null)
        ? (m) => (m.atk & avoidMask) !== 0 || (maxRun !== null && m.run > maxRun)
        : null,
    [avoidMask, maxRun, trainParams.avoidNearby],
  );
  // monsters the train planner counts: the filters minus the ones left alone
  const trainPass = useMemo(() => (excluded.size ? (m) => pass(m) && !excluded.has(m.id) : pass), [pass, excluded]);
  // the drawn search area as a point test (at least 3 corners)
  const inside = useMemo(() => {
    if (searchArea.length < 3 || areaDrawing) return null;
    const poly = Float64Array.from(searchArea.flat());
    return (x, y) => pointInPoly(x, y, poly);
  }, [searchArea, areaDrawing]);
  const weights = useMemo(
    () => (samples ? trainWeights(index, samples, trainPass, tp, null, avoid) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [samples, index, trainPass, tp.passive, avoid],
  );
  const start = route.path[0];
  const floors = useMemo(() => (weights && start ? floorsNear(samples, weights, start[0], start[1]) : []), [weights, samples, start]);
  const evalRoute = useMemo(
    () => (weights && route.path.length ? evaluateRoute(index, samples, weights, route.path, route.z, tp) : null),
    [weights, samples, index, route, tp],
  );
  // Walls and cliffs of the chosen geodata set, loaded with the train planner.
  const [wallGrid, setWallGrid] = useState(null);
  useEffect(() => {
    if (!train) return;
    let alive = true;
    setWallGrid(null);
    loadWalls(geoSet).then((g) => alive && setWallGrid(g));
    return () => {
      alive = false;
    };
  }, [train, geoSet]);
  const G = tp.walls ? wallGrid : null;

  // The AoE limit does not change where the best spots are, so it is not a dependency.
  const spots = useMemo(
    () => (weights ? findSpots(index, samples, weights, tp, 10, G, inside) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weights, samples, index, tp.detach, tp.speed, tp.aggro, tp.leash, tp.zTol, G, inside],
  );

  // Gathering circles: several neighbouring spawn areas within the gathering radius.
  const clusters = useMemo(
    () => (weights ? findClusters(index, samples, weights, tp, { count: 15, G, inside }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weights, samples, index, tp.radius, tp.zTol, tp.clearCircle, G, inside],
  );
  const evalCircle = useMemo(
    () => (weights && circle ? clusterAt(index, samples, weights, tp, circle.cx, circle.cy, circle.z, G) : null),
    [weights, samples, index, tp, circle, G],
  );
  // Where to run in circles with the train on one's back; the pullers bring it there.
  const kite = useMemo(
    () => (samples && circle ? findKiteLoop(index, samples, tp, circle.cx, circle.cy, circle.z, G) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, samples, circle, tp.radius, tp.loop, tp.aggro, tp.zTol, G],
  );
  // Pull routes inside the circle, one per puller.
  const pulls = useMemo(
    () => (weights && circle ? planPulls(samples, weights, tp, circle.cx, circle.cy, circle.z, G, kite && [kite.x, kite.y]) : null),
    [weights, samples, tp, circle, G, kite],
  );

  const addPoint = useCallback(
    ({ x, y }) => {
      setCircle(null);
      setRoute((r) => {
        if (r.path.length) return { ...r, path: [...r.path, [x, y]] };
        const f = weights ? floorsNear(samples, weights, x, y) : [];
        return { path: [[x, y]], z: f.length ? f[0].z : null };
      });
    },
    [weights, samples],
  );

  const onSpot = useCallback((s) => {
    setDrawing(false);
    setCircle(null);
    setRoute({ path: s.path, z: s.z });
    const xs = s.path.map((p) => p[0]);
    const ys = s.path.map((p) => p[1]);
    setFocus({ terr: [{ bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }], maxZoom: 2.5 });
  }, []);

  // A gathering circle: shows it, selects the spawn areas mostly inside it.
  // Areas are taken with all monsters under the filters, also when the circle was found
  // among the selected areas only, so the selection shows the whole circle.
  const onCluster = useCallback(
    (c) => {
      setDrawing(false);
      setRoute(NO_ROUTE);
      setCircle({ cx: c.cx, cy: c.cy, z: c.z });
      const full = weights ? clusterAt(index, samples, weights, tp, c.cx, c.cy, c.z, G) : c;
      setSelArea(new Set(full.areas.filter((a) => a.frac >= 0.5).map((a) => a.id)));
      setFocus({ terr: [{ bbox: [c.cx - c.r, c.cy - c.r, c.cx + c.r, c.cy + c.r] }], maxZoom: 2.5 });
    },
    [weights, samples, index, tp, G],
  );

  // Area selection: plain click in the train planner selects, Ctrl/Cmd+click toggles.
  const onAreas = useCallback((terr, multi) => {
    if (!terr.length) return;
    setSelArea((prev) => {
      if (!multi) return new Set(terr.map((t) => t.id));
      const next = new Set(prev);
      const allIn = terr.every((t) => next.has(t.id));
      for (const t of terr) allIn ? next.delete(t.id) : next.add(t.id);
      return next;
    });
  }, []);
  const selList = useMemo(() => (index ? [...selArea].map((id) => index.territories[id]).filter(Boolean) : []), [index, selArea]);
  const selRows = useMemo(() => (selList.length ? aggregate(selList, pass) : []), [selList, pass]);
  const selCount = useMemo(() => {
    if (!weights) return 0;
    let c = 0;
    for (const id of selArea) c += weights.cntA[id] + weights.cntP[id];
    return c;
  }, [weights, selArea]);

  const optimize = useCallback(
    (onlyView, onlySel, model = 'circle') => {
      if (!weights) return;
      setOptimizing(true);
      setOptResult(null);
      // let the "computing" state paint before the heavy search
      setTimeout(() => {
        const W = onlySel ? trainWeights(index, samples, trainPass, tp, selArea, avoid) : weights;
        const bbox = onlyView ? viewRef.current : null;
        const best =
          model === 'circle' ? findClusters(index, samples, W, tp, { count: 1, bbox, G, inside })[0] || null : optimizeTrain(index, samples, W, tp, bbox, G, inside);
        setOptimizing(false);
        setOptResult(best ? { retained: best.retained, cx: best.cx, cy: best.cy, top: best.monsters[0]?.m.n, onlySel, model } : { none: true });
        if (best) (model === 'circle' ? onCluster : onSpot)(best);
      }, 30);
    },
    [weights, samples, index, tp, onSpot, onCluster, trainPass, selArea, avoid, G, inside],
  );
  useEffect(() => setOptResult(null), [chronicleId]);

  // The same plan for the 3D view.
  const plan3d = useMemo(
    () =>
      train && circle
        ? {
            circle: { x: circle.cx, y: circle.cy, z: circle.z, r: tp.radius },
            kite,
            pulls: (pulls || []).filter((p, i) => !hiddenPulls.has(i)),
          }
        : null,
    [train, circle, tp.radius, kite, pulls, hiddenPulls],
  );

  const routeOverlay = useMemo(
    () =>
      train && (route.path.length || circle || searchArea.length)
        ? {
            path: route.path,
            aggro: tp.aggro,
            cut: evalRoute ? evalRoute.cut : 0,
            circle: circle && { x: circle.cx, y: circle.cy, r: tp.radius },
            pulls: circle && pulls ? pulls.filter((p, i) => !hiddenPulls.has(i)).map((p) => ({ path: p.path, stops: p.stops, color: p.color })) : null,
            kite: circle && kite,
            area: searchArea,
          }
        : null,
    [train, route, tp.aggro, tp.radius, evalRoute, circle, pulls, kite, hiddenPulls, searchArea],
  );

  return (
    <div className={`app ${panelOpen ? '' : 'panel-closed'}`}>
      <Sidebar
        chronicles={CHRONICLES}
        chronicleId={chronicleId}
        setChronicleId={setChronicleId}
        index={index}
        error={error}
        filters={filters}
        outrunMax={outrunMax}
        setFilters={setFilters}
        resetFilters={() => setFilters(DEFAULT_FILTERS)}
        pass={pass}
        selected={selected}
        selectMonster={selectMonster}
        query={query}
        queryRows={queryRows}
        clearQuery={() => setQuery(null)}
        focusTerr={(terr) => setFocus({ terr })}
        togglePanel={() => setPanelOpen((o) => !o)}
        mode={mode}
        setMode={(m) => {
          setMode(m);
          setDrawing(false);
        }}
        trainPanel={
          index && (
            <TrainPanel
              index={index}
              params={trainParams}
              setParams={setTrainParams}
              route={route}
              setRoute={(r) => {
                setCircle(null);
                setRoute(r);
              }}
              drawing={drawing}
              setDrawing={setDrawing}
              evalRoute={evalRoute}
              spots={spots}
              clusters={clusters}
              evalCircle={evalCircle}
              pulls={pulls}
              searchArea={searchArea}
              areaDrawing={areaDrawing}
              setAreaDrawing={(on) => {
                setDrawing(false);
                if (on) setSearchArea([]);
                setAreaDrawing(on);
              }}
              clearSearchArea={() => {
                setAreaDrawing(false);
                setSearchArea([]);
              }}
              excluded={[...excluded].map((id) => index.byId.get(id)).filter(Boolean)}
              exclude={(m) => setExcluded((s) => new Set(s).add(m.id))}
              include={(m) =>
                setExcluded((s) => {
                  const n = new Set(s);
                  n.delete(m.id);
                  return n;
                })
              }
              hiddenPulls={hiddenPulls}
              togglePull={(i) =>
                setHiddenPulls((h) => {
                  const n = new Set(h);
                  n.has(i) ? n.delete(i) : n.add(i);
                  return n;
                })
              }
              kite={kite}
              onCluster={onCluster}
              clearCircle={() => setCircle(null)}
              floors={floors}
              onSpot={onSpot}
              onOptimize={optimize}
              optimizing={optimizing}
              optResult={optResult}
              resetParams={() => setTrainParams(DEFAULT_TRAIN)}
              selCount={selArea.size}
              selMobs={selCount}
              clearSel={() => setSelArea(new Set())}
              selRows={selRows}
            />
          )
        }
      />
      <main className="map-wrap">
        <MapView
          chronicle={chronicle}
          index={index}
          pass={pass}
          selected={selected}
          query={query}
          focus={focus}
          onPick={onPick}
          onSelect={selectMonster}
          onLocation={onLocation}
          drawing={train && (drawing || areaDrawing)}
          onRoutePoint={areaDrawing ? ({ x, y }) => setSearchArea((a) => [...a, [x, y]]) : addPoint}
          route={routeOverlay}
          onView={(b) => (viewRef.current = b)}
          trainMode={train}
          selection={selList}
          avoided={train && weights?.badT ? { ids: weights.badT, avoid } : null}
          onAreas={onAreas}
          showGeo={showGeo}
          showAreas={showAreas}
          geoSet={geoSet}
          geoOpacity={geoOpacity}
        />
        <div className="geo-ctl" title="Prawdziwy teren z geodaty L2J (High Five)">
          <label>
            <input type="checkbox" checked={showGeo} onChange={(e) => setShowGeo(e.target.checked)} />
            Teren
          </label>
          {showGeo && <input type="range" min="0.2" max="1" step="0.05" value={geoOpacity} onChange={(e) => setGeoOpacity(+e.target.value)} />}
          <select value={geoSet} onChange={(e) => setGeoSet(e.target.value)} title="Geodata użyta przez teren, widok 3D i wszystkie algorytmy planera trainu">
            {GEO_SETS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <label title="Pokazuje lub ukrywa wielokąty obszarów spawnu">
            <input type="checkbox" checked={showAreas} onChange={(e) => setShowAreas(e.target.checked)} />
            Wielokąty
          </label>
        </div>
        {!index && !error && <div className="loading">Wczytywanie danych {chronicle.name}…</div>}
        {train && drawing && <div className="loading">Rysowanie trasy: klikaj kolejne punkty na mapie</div>}
        {index && (
          <button className="view3d-btn" onClick={() => viewRef.current && setView3d([...viewRef.current])} title="Widok 3D widocznego fragmentu mapy">
            Widok 3D
          </button>
        )}
        {view3d && index && (
          <Suspense fallback={<div className="loading">Ładowanie widoku 3D…</div>}>
            <Map3D
              cfg={chronicle.map}
              index={index}
              pass={pass}
              bbox={view3d}
              route={train && route.path.length > 1 ? route.path : null}
              routeZ={route.z}
              selection={selList}
              plan={plan3d}
              geoSet={geoSet}
              title={nearestLocationName(index.locations, (view3d[0] + view3d[2]) / 2, (view3d[1] + view3d[3]) / 2)}
              onClose={() => setView3d(null)}
            />
          </Suspense>
        )}
        {/* phones only: brings back the panel closed with its ✕ */}
        {!panelOpen && (
          <button className="panel-toggle" onClick={() => setPanelOpen(true)}>
            Pokaż panel
          </button>
        )}
        <Legend train={train} />
      </main>
    </div>
  );
}

function Legend({ train }) {
  return (
    <div className="legend">
      <div className="legend-bar" />
      <div className="legend-labels">
        <span>Lv 1</span>
        <span>40</span>
        <span>80+</span>
      </div>
      <div className="legend-row">
        <span className="raid-dot">☠</span> Raid Boss <span className="loc-dot" /> Lokacja
      </div>
      <div className="legend-row">
        <span className="absent-box" /> brak w tej kronice
      </div>
      {train && (
        <div className="legend-row">
          <span className="route-ok" /> w trainie <span className="route-lost" /> odpięte
        </div>
      )}
    </div>
  );
}

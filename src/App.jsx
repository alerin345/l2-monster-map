import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import MapView from './MapView.jsx';
import Sidebar, { MonsterCard } from './Sidebar.jsx';
import TeleportsModal from './TeleportsModal.jsx';
import TrainPanel, { Busy, CircleCard, SelCard } from './TrainPanel.jsx';
import { Icon } from './icons.jsx';
import { CHRONICLES, byId } from './chronicles.js';
import { ATK_MAGIC, ATK_RANGED, aggregate, loadChronicle, makeFilter, territoriesNear } from './data.js';
import { DEFAULT_TRAIN, withSpeed } from './train.js';
import { usePlanner } from './plannerClient.js';
import { loadSettings, saveSettings } from './storage.js';
import { GEO_SETS } from './geo.js';
import { nearestLocationName } from './train.js';

// three.js is loaded only when the 3D view is opened
const Map3D = lazy(() => import('./Map3D.jsx'));

const saved = loadSettings();

// Chronicle: link > last used > C1. Mode: link > monster list for a monster link > planner.
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const c = byId[p.get('c')] ? p.get('c') : byId[saved.chronicle] ? saved.chronicle : 'c1';
  const m = +p.get('m') || null;
  const mode = p.get('mode');
  return { c, m, train: mode ? mode === 'train' : !m };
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
// short chronicle names for the mode rail
const SHORT = { interlude: 'IL', kamael: 'KA', hellbound: 'HB', gracia1: 'G1', gracia2: 'G2', 'gracia-final': 'GF', 'gracia-epilogue': 'GE', freya: 'FR', 'hi-five': 'H5' };
const shortName = (c) => SHORT[c.id] || c.name.split(':')[0];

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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [teleportsOpen, setTeleportsOpen] = useState(false);
  const [tpTax, setTpTax] = useState(saved.tpTax ?? 0); // castle tax in % added to teleport fees
  useEffect(() => saveSettings({ tpTax }), [tpTax]);
  const [tpPin, setTpPin] = useState(null); // teleport shown on the map { from: gatekeeper, to: destination | null }
  const [showLegend, setShowLegend] = useState(saved.legend ?? true);
  useEffect(() => saveSettings({ legend: showLegend }), [showLegend]);
  const [showSel, setShowSel] = useState(false); // card with the monsters of the selected areas
  const [trainTab, setTrainTab] = useState('places'); // results tab of the train planner
  const [retry, setRetry] = useState(0);
  const [toast, setToast] = useState(null);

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
    setTpPin(null);
    loadChronicle(chronicleId)
      .then((ix) => alive && setIndex(ix))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [chronicleId, retry]);

  // Keep the view in the URL so it can be shared.
  useEffect(() => {
    const p = new URLSearchParams({ c: chronicleId });
    if (selected) p.set('m', selected);
    p.set('mode', train ? 'train' : 'mobs');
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
  // The calculations run in a worker (planner.worker.js), so the page stays responsive;
  // results come in as they are ready.
  // Monsters that must not be in the train (magic / ranged attackers, by the filters).
  const avoidMask = (filters.noMagic ? ATK_MAGIC : 0) | (filters.noRanged ? ATK_RANGED : 0);
  // (monsters the user chose not to pull are only left out of the count: one can pull the
  // monsters around them without waking them)
  const avoid = useMemo(
    () =>
      trainParams.avoidNearby && (avoidMask || maxRun !== null)
        ? (m) => (m.atk & avoidMask) !== 0 || (maxRun !== null && m.run > maxRun)
        : null,
    [avoidMask, maxRun, trainParams.avoidNearby],
  );
  // the drawn search area (at least 3 corners)
  const area = searchArea.length < 3 || areaDrawing ? null : searchArea;
  // computed only while their tab is open: the search takes a while
  const wantSpots = trainTab === 'routes';
  const plannerState = useMemo(
    () =>
      index && train
        ? {
            chronicle: chronicleId,
            geoSet,
            params: trainParams,
            filter: { ...deferredFilters, maxRun },
            excluded: [...excluded],
            area,
            route,
            circle: circle && { cx: circle.cx, cy: circle.cy, z: circle.z },
            wantSpots,
          }
        : null,
    [index, train, chronicleId, geoSet, trainParams, deferredFilters, maxRun, excluded, area, route, circle, wantSpots],
  );
  const planner = usePlanner(index, chronicleId, plannerState);
  const P_ = planner.parts;
  const weights = P_.weights?.value || null; // { cnt: monsters per area, badT: avoided areas }
  const clusters = P_.clusters?.value || null;
  const spots = wantSpots ? P_.spots?.value || null : null;
  const start = route.path[0];
  const startKey = start ? `${start[0]},${start[1]}` : null;
  const floors = startKey && P_.floors?.for === startKey ? P_.floors.value : [];
  const evalRoute = route.path.length ? P_.evalRoute?.value || null : null;
  // a new route takes the floor with the most monsters at its start
  useEffect(() => {
    if (route.path.length && route.z === null && floors.length) setRoute((r) => (r.z === null && r.path.length ? { ...r, z: floors[0].z } : r));
  }, [route, floors]);
  const circleKey = circle ? `${circle.cx},${circle.cy},${circle.z}` : null;
  const forCircle = (p) => (circleKey && p?.for === circleKey ? p : null);
  // until its numbers are in, a picked circle shows what the list said about it
  const evalCircle = forCircle(P_.evalCircle)?.value || circle?.preview || null;
  const kite = forCircle(P_.kite) ? P_.kite.value : undefined; // undefined: still computing
  const pulls = forCircle(P_.pulls)?.value || null;
  const wallsLoading = train && trainParams.walls && P_.walls?.value !== geoSet;

  const addPoint = useCallback(({ x, y }) => {
    setCircle(null);
    setRoute((r) => (r.path.length ? { ...r, path: [...r.path, [x, y]] } : { path: [[x, y]], z: null }));
  }, []);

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
  // among the selected areas only (selAreas), so the selection shows the whole circle.
  const onCluster = useCallback((c) => {
    setDrawing(false);
    setRoute(NO_ROUTE);
    setCircle({ cx: c.cx, cy: c.cy, z: c.z, preview: c.selAreas ? null : c });
    setSelArea(new Set((c.selAreas || c.areas).filter((a) => a.frac >= 0.5).map((a) => a.id)));
    setFocus({ terr: [{ bbox: [c.cx - c.r, c.cy - c.r, c.cx + c.r, c.cy + c.r] }], maxZoom: 2.5 });
  }, []);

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
    for (const id of selArea) c += weights.cnt[id] || 0;
    return c;
  }, [weights, selArea]);

  const optimize = useCallback(
    (onlyView, onlySel, model = 'circle') => {
      if (!weights) return;
      setOptimizing(true);
      setOptResult(null);
      planner
        .optimize({ model, bbox: onlyView ? viewRef.current : null, onlySel: onlySel ? [...selArea] : null })
        .then((best) => {
          setOptimizing(false);
          setOptResult(best ? { retained: best.retained, cx: best.cx, cy: best.cy, top: best.monsters[0]?.m.n, onlySel, model } : { none: true });
          if (best) (model === 'circle' ? onCluster : onSpot)(best);
        });
    },
    [weights, planner, selArea, onCluster, onSpot],
  );
  // a short note on the map after each search
  useEffect(() => {
    if (!optResult) return;
    setToast(optResult);
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [optResult]);
  // drawing a route or a search area: Esc ends it, Ctrl+Z takes back the last point
  useEffect(() => {
    if (!train || !(drawing || areaDrawing)) return;
    const onKey = (e) => {
      if (e.target.closest && e.target.closest('input, select, textarea')) return;
      if (e.key === 'Escape') {
        if (drawing) setDrawing(false);
        else {
          setAreaDrawing(false);
          setSearchArea((a) => (a.length < 3 ? [] : a));
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (drawing) setRoute((r) => ({ ...r, path: r.path.slice(0, -1) }));
        else setSearchArea((a) => a.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [train, drawing, areaDrawing]);
  // the selected-areas card closes with the selection
  useEffect(() => {
    if (!selArea.size) setShowSel(false);
  }, [selArea]);
  // results catching up with the settings and filters (deferred values)
  const stale = planner.stale || deferredFilters !== filters;
  useEffect(() => setOptResult(null), [chronicleId]);

  // The same plan for the 3D view.
  const plan3d = useMemo(
    () =>
      train && circle
        ? {
            circle: { x: circle.cx, y: circle.cy, z: circle.z, r: trainParams.radius },
            kite,
            pulls: (pulls || []).filter((p, i) => !hiddenPulls.has(i)),
          }
        : null,
    [train, circle, trainParams.radius, kite, pulls, hiddenPulls],
  );

  const routeOverlay = useMemo(
    () =>
      train && (route.path.length || circle || searchArea.length)
        ? {
            path: route.path,
            aggro: trainParams.aggro,
            cut: evalRoute ? evalRoute.cut : 0,
            circle: circle && { x: circle.cx, y: circle.cy, r: trainParams.radius },
            pulls: circle && pulls ? pulls.filter((p, i) => !hiddenPulls.has(i)).map((p) => ({ path: p.path, stops: p.stops, color: p.color })) : null,
            kite: circle && kite,
            area: searchArea,
          }
        : null,
    [train, route, trainParams.aggro, trainParams.radius, evalRoute, circle, pulls, kite, hiddenPulls, searchArea],
  );


  const m = selected && index?.byId.get(selected);
  const excludedList = index ? [...excluded].map((id) => index.byId.get(id)).filter(Boolean) : [];
  const exclude = (mm) => setExcluded((s) => new Set(s).add(mm.id));
  const include = (mm) =>
    setExcluded((s) => {
      const n = new Set(s);
      n.delete(mm.id);
      return n;
    });
  const setTrainSet = (patch) => setTrainParams((p) => withSpeed({ ...p, ...patch }));

  // the card on the right of the map: monster, gathering circle or selected areas
  let card = null;
  if (!train && m && index)
    card = (
      <MonsterCard
        key={m.id}
        m={m}
        index={index}
        focusTerr={(terr) => setFocus({ terr })}
        onClose={() => selectMonster(null)}
        excluded={excluded.has(m.id)}
        toggleExclude={(mm) => (excluded.has(mm.id) ? include(mm) : exclude(mm))}
      />
    );
  else if (train && evalCircle)
    card = (
      <CircleCard
        c={evalCircle}
        pulls={pulls}
        kite={kite}
        hidden={hiddenPulls}
        toggle={(i) =>
          setHiddenPulls((h) => {
            const n = new Set(h);
            n.has(i) ? n.delete(i) : n.add(i);
            return n;
          })
        }
        params={trainParams}
        set={setTrainSet}
        onClose={() => setCircle(null)}
        exclude={exclude}
        index={index}
        clusters={clusters}
        onCluster={onCluster}
        circle={circle}
        busy={stale}
      />
    );
  else if (train && showSel && selArea.size)
    card = <SelCard rows={selRows} params={trainParams} exclude={exclude} clear={() => setSelArea(new Set())} onClose={() => setShowSel(false)} />;

  const switchMode = (md) => {
    if (md === mode) {
      setPanelOpen((o) => !o);
      return;
    }
    setMode(md);
    setDrawing(false);
    setPanelOpen(true);
  };
  const closeTeleports = useCallback(() => setTeleportsOpen(false), []);
  const plural = (n, one, few, many) => (n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);

  return (
    <div className={`app ${panelOpen ? '' : 'panel-closed'}`}>
      <nav className="rail" aria-label="Tryb">
        <div className="logo" aria-hidden="true">
          L2
        </div>
        <button className={`rbtn ${mode === 'mobs' ? 'on' : ''}`} aria-current={mode === 'mobs' ? 'page' : undefined} onClick={() => switchMode('mobs')}>
          <Icon name="mobs" size={20} />
          Potwory
        </button>
        <button className={`rbtn ${train ? 'on' : ''}`} aria-current={train ? 'page' : undefined} onClick={() => switchMode('train')}>
          <Icon name="train" size={20} />
          Planer
        </button>
        <button
          className={`rbtn mobile-only ${filtersOpen ? 'on' : ''}`}
          onClick={() => {
            setPanelOpen(true);
            setFiltersOpen(!filtersOpen);
          }}
        >
          <Icon name="filter" size={20} />
          Filtry
        </button>
        <button className={`rbtn mobile-only ${layersOpen ? 'on' : ''}`} onClick={() => setLayersOpen(!layersOpen)}>
          <Icon name="layers" size={20} />
          Warstwy
        </button>
        <button
          className="chron"
          title={`Kronika: ${chronicle.name}. Kliknij, by zmienić.`}
          onClick={() => {
            setPanelOpen(true);
            setTimeout(() => document.getElementById('chron-select')?.focus(), 0);
          }}
        >
          {shortName(chronicle)}
        </button>
      </nav>
      <Sidebar
        chronicles={CHRONICLES}
        chronicleId={chronicleId}
        setChronicleId={setChronicleId}
        index={index}
        error={error}
        retry={() => setRetry((r) => r + 1)}
        filters={filters}
        defaults={DEFAULT_FILTERS}
        outrunMax={outrunMax}
        setFilters={setFilters}
        resetFilters={() => setFilters(DEFAULT_FILTERS)}
        pass={pass}
        selected={selected}
        selectMonster={selectMonster}
        query={query}
        queryRows={queryRows}
        clearQuery={() => setQuery(null)}
        mode={mode}
        filtersOpen={filtersOpen}
        setFiltersOpen={setFiltersOpen}
        closePanel={() => setPanelOpen(false)}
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
              circle={circle}
              stale={stale}
              tab={trainTab}
              setTab={setTrainTab}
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
              excluded={excludedList}
              exclude={exclude}
              include={include}
              onCluster={onCluster}
              floors={floors}
              onSpot={onSpot}
              onOptimize={optimize}
              optimizing={optimizing}
              optResult={optResult}
              resetParams={() => setTrainParams(withSpeed({ ...DEFAULT_TRAIN }))}
              selCount={selArea.size}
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
          teleport={tpPin}
          onAreas={onAreas}
          showGeo={showGeo}
          showAreas={showAreas}
          geoSet={geoSet}
          geoOpacity={geoOpacity}
        />

        <div className="map-tools">
          <button className={`mbtn ${layersOpen ? 'on' : ''}`} aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>
            <Icon name="layers" /> Warstwy
          </button>
          <button
            className={`mbtn ${teleportsOpen ? 'on' : ''}`}
            aria-haspopup="dialog"
            onClick={() => {
              setLayersOpen(false);
              setTeleportsOpen(true);
            }}
            title={`Teleporty gatekeeperów i ich ceny w ${chronicle.name}`}
          >
            <Icon name="portal" /> Teleporty
          </button>
          {index && (
            <button className="mbtn" onClick={() => viewRef.current && setView3d([...viewRef.current])} title="Widok 3D widocznego fragmentu mapy">
              <Icon name="cube" /> Widok 3D
            </button>
          )}
        </div>
        {layersOpen && (
          <div className="pop layers-pop" role="dialog" aria-label="Warstwy mapy">
            <div className="pop-head">
              <b className="grow">Warstwy</b>
              <button className="btn icon ghost" onClick={() => setLayersOpen(false)} aria-label="Zamknij warstwy">
                <Icon name="x" />
              </button>
            </div>
            <div className="pop-body">
              <label className="tg" title="Prawdziwy teren z geodaty L2J (High Five)">
                <input type="checkbox" checked={showGeo} onChange={(e) => setShowGeo(e.target.checked)} />
                <span>Teren z geodaty</span>
              </label>
              {showGeo && (
                <label className="fld sub">
                  <span>Krycie terenu</span>
                  <input type="range" min="0.2" max="1" step="0.05" value={geoOpacity} onChange={(e) => setGeoOpacity(+e.target.value)} />
                </label>
              )}
              <label className="fld">
                <span>Geodata (teren, widok 3D i planer)</span>
                <select className="csel" value={geoSet} onChange={(e) => setGeoSet(e.target.value)}>
                  {GEO_SETS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="tg" title="Pokazuje lub ukrywa wielokąty obszarów spawnu">
                <input type="checkbox" checked={showAreas} onChange={(e) => setShowAreas(e.target.checked)} />
                <span>Wielokąty spawnów</span>
              </label>
              <label className="tg">
                <input type="checkbox" checked={showLegend} onChange={(e) => setShowLegend(e.target.checked)} />
                <span>Legenda</span>
              </label>
            </div>
          </div>
        )}

        {tpPin && (
          <div className={`pill tp-pill ${card ? 'low' : ''}`} role="status">
            <Icon name="portal" size={14} />
            <span className="tp-pill-text">
              {tpPin.to ? (
                <>
                  {tpPin.from.place} → <b>{tpPin.to.d}</b> · {tpPin.to.fee ? `${tpPin.to.fee.toLocaleString('pl-PL')} a` : tpPin.to.tok ? 'Noblesse' : 'za darmo'}
                </>
              ) : (
                <>
                  Gatekeeper <b>{tpPin.from.n}</b> · {tpPin.from.place}
                </>
              )}
            </span>
            <button className="btn sm ghost" onClick={() => setTeleportsOpen(true)}>
              Lista
            </button>
            <button className="btn icon ghost" onClick={() => setTpPin(null)} aria-label="Ukryj teleport na mapie">
              <Icon name="x" size={14} />
            </button>
          </div>
        )}
        <div className="map-status">
          {!index && !error && (
            <div className="pill">
              <span className="spin" aria-hidden="true" /> Wczytywanie danych {chronicle.name}…
            </div>
          )}
          {optimizing && (
            <div className="pill">
              <span className="spin" aria-hidden="true" /> Szukam najlepszego miejsca…
            </div>
          )}
          {wallsLoading && (
            <div className="pill">
              <span className="spin" aria-hidden="true" /> Wczytywanie ścian z geodaty…
            </div>
          )}
          {train && stale && !optimizing && (
            <div className="pill">
              <Busy label="Przeliczam wyniki…" />
            </div>
          )}
          {train && drawing && (
            <div className="pill banner">
              <span>
                <b>Rysowanie trasy</b> · klik dodaje punkt, ostatni = miejsce zbijania
              </span>
              <kbd>Ctrl+Z</kbd> cofnij <kbd>Esc</kbd> zakończ
              <button className="btn pri sm" onClick={() => setDrawing(false)}>
                Gotowe
              </button>
            </div>
          )}
          {train && areaDrawing && (
            <div className="pill banner">
              <span>
                <b>Obszar wyszukiwania</b> · klikaj narożniki ({searchArea.length})
              </span>
              <kbd>Ctrl+Z</kbd> cofnij
              <button className="btn pri sm" disabled={searchArea.length < 3} onClick={() => setAreaDrawing(false)}>
                Zakończ
              </button>
              <button
                className="btn ghost sm"
                onClick={() => {
                  setAreaDrawing(false);
                  setSearchArea([]);
                }}
              >
                Anuluj
              </button>
            </div>
          )}
          {train && toast && !optimizing && index && (
            <div className="pill" role="status">
              {toast.none ? (
                <span>Brak mobów dla obecnych filtrów.</span>
              ) : (
                <>
                  <span className="dot ok" aria-hidden="true" />
                  <span>
                    Najlepszy {toast.model === 'circle' ? 'train w promieniu' : 'trasa'}: <b>~{Math.round(toast.retained * 10) / 10} mobów</b>
                    {toast.onlySel ? ' z zaznaczonych obszarów' : ''}, {nearestLocationName(index.locations, toast.cx, toast.cy) || toast.top}
                  </span>
                </>
              )}
              <button className="btn icon ghost" onClick={() => setToast(null)} aria-label="Zamknij komunikat">
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
        </div>

        {card && (
          <aside className="detail" aria-label="Szczegóły">
            {card}
          </aside>
        )}

        {train && selArea.size > 0 && !areaDrawing && !drawing && (
          <div className="selbar" role="region" aria-label="Zaznaczone obszary">
            <span className="grow">
              <b>
                {selArea.size} {plural(selArea.size, 'zaznaczony obszar', 'zaznaczone obszary', 'zaznaczonych obszarów')}
              </b>
              <span className="d">~{Math.round(selCount * 10) / 10} mobów do trainu · Ctrl+klik dodaje</span>
            </span>
            <button
              className={`btn sm ${showSel && !evalCircle ? 'on' : ''}`}
              onClick={() => {
                if (evalCircle) {
                  setCircle(null);
                  setShowSel(true);
                } else setShowSel(!showSel);
              }}
            >
              Lista mobów
            </button>
            <button className="btn ghost sm" onClick={() => setSelArea(new Set())}>
              Wyczyść
            </button>
          </div>
        )}

        {view3d && index && (
          <Suspense
            fallback={
              <div className="map-status">
                <div className="pill">
                  <span className="spin" aria-hidden="true" /> Ładowanie widoku 3D…
                </div>
              </div>
            }
          >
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
        {teleportsOpen && (
          <TeleportsModal
            chronicle={chronicle}
            index={index}
            center={viewRef.current ? [(viewRef.current[0] + viewRef.current[2]) / 2, (viewRef.current[1] + viewRef.current[3]) / 2] : null}
            tax={tpTax}
            setTax={setTpTax}
            onClose={closeTeleports}
            onShow={(from, to) => {
              const t = to || from;
              setTeleportsOpen(false);
              setTpPin({ from, to });
              setFocus({ terr: [{ bbox: [t.x - 3000, t.y - 3000, t.x + 3000, t.y + 3000] }], maxZoom: 1.5 });
            }}
          />
        )}
        {showLegend && <Legend train={train} onHide={() => setShowLegend(false)} />}
      </main>
    </div>
  );
}

function Legend({ train, onHide }) {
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
        <>
          <div className="legend-row">
            <span className="route-ok" /> w trainie <span className="route-lost" /> odpięte
          </div>
          <div className="legend-row">
            <span className="avoid-box" /> omijane przez planer
          </div>
        </>
      )}
      <button className="btn ghost sm legend-hide" onClick={onHide}>
        Ukryj legendę
      </button>
    </div>
  );
}

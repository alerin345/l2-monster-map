import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import MapView from './MapView.jsx';
import Sidebar from './Sidebar.jsx';
import TrainPanel from './TrainPanel.jsx';
import { CHRONICLES, byId } from './chronicles.js';
import { aggregate, loadChronicle, makeFilter, territoriesNear } from './data.js';
import { DEFAULT_TRAIN, buildSamples, evaluateRoute, findSpots, floorsNear, trainWeights } from './train.js';

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const c = byId[p.get('c')] ? p.get('c') : 'interlude';
  const m = +p.get('m') || null;
  return { c, m, train: p.get('mode') === 'train' };
}

const DEFAULT_FILTERS = { q: '', minLv: 1, maxLv: 99, kinds: { n: true, r: true, m: true, q: false, c: false }, aggroOnly: false };
const NO_ROUTE = { path: [], z: null };

export default function App() {
  const initial = useMemo(readHash, []);
  const [chronicleId, setChronicleId] = useState(initial.c);
  const [index, setIndex] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selected, setSelected] = useState(initial.m);
  const [query, setQuery] = useState(null);
  const [focus, setFocus] = useState(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [mode, setMode] = useState(initial.train ? 'train' : 'mobs');
  const [trainParams, setTrainParams] = useState(DEFAULT_TRAIN);
  const [route, setRoute] = useState(NO_ROUTE);
  const [drawing, setDrawing] = useState(false);

  const chronicle = byId[chronicleId];
  const train = mode === 'train';

  useEffect(() => {
    let alive = true;
    setIndex(null);
    setError(null);
    setQuery(null);
    setRoute(NO_ROUTE);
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
  const pass = useMemo(() => makeFilter(deferredFilters), [deferredFilters]);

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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const weights = useMemo(() => (samples ? trainWeights(index, samples, pass, tp) : null), [samples, index, pass, tp.passive]);
  const start = route.path[0];
  const floors = useMemo(() => (weights && start ? floorsNear(samples, weights, start[0], start[1]) : []), [weights, samples, start]);
  const evalRoute = useMemo(
    () => (weights && route.path.length ? evaluateRoute(index, samples, weights, route.path, route.z, tp) : null),
    [weights, samples, index, route, tp],
  );
  // The AoE limit does not change where the best spots are, so it is not a dependency.
  const spots = useMemo(
    () => (weights ? findSpots(index, samples, weights, tp) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weights, samples, index, tp.detach, tp.speed, tp.aggro, tp.leash, tp.zTol],
  );

  const addPoint = useCallback(
    ({ x, y }) =>
      setRoute((r) => {
        if (r.path.length) return { ...r, path: [...r.path, [x, y]] };
        const f = weights ? floorsNear(samples, weights, x, y) : [];
        return { path: [[x, y]], z: f.length ? f[0].z : null };
      }),
    [weights, samples],
  );

  const onSpot = useCallback((s) => {
    setDrawing(false);
    setRoute({ path: s.path, z: s.z });
    const xs = s.path.map((p) => p[0]);
    const ys = s.path.map((p) => p[1]);
    setFocus({ terr: [{ bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }], maxZoom: 2.5 });
  }, []);

  const routeOverlay = useMemo(
    () =>
      train && route.path.length
        ? { path: route.path, aggro: tp.aggro, cut: evalRoute ? Math.max(0, evalRoute.length - evalRoute.keep) : 0 }
        : null,
    [train, route, tp.aggro, evalRoute],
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
              setRoute={setRoute}
              drawing={drawing}
              setDrawing={setDrawing}
              evalRoute={evalRoute}
              spots={spots}
              floors={floors}
              onSpot={onSpot}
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
          drawing={train && drawing}
          onRoutePoint={addPoint}
          route={routeOverlay}
        />
        {!index && !error && <div className="loading">Wczytywanie danych {chronicle.name}…</div>}
        {train && drawing && <div className="loading">Rysowanie trasy: klikaj kolejne punkty na mapie</div>}
        <button className="panel-toggle" onClick={() => setPanelOpen((o) => !o)}>
          {panelOpen ? 'Ukryj panel' : 'Pokaż panel'}
        </button>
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
      {train && (
        <div className="legend-row">
          <span className="route-ok" /> w trainie <span className="route-lost" /> odpięte
        </div>
      )}
    </div>
  );
}

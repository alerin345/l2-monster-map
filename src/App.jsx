import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import MapView from './MapView.jsx';
import Sidebar from './Sidebar.jsx';
import { CHRONICLES, byId } from './chronicles.js';
import { aggregate, loadChronicle, makeFilter, territoriesNear } from './data.js';

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const c = byId[p.get('c')] ? p.get('c') : 'interlude';
  const m = +p.get('m') || null;
  return { c, m };
}

const DEFAULT_FILTERS = { q: '', minLv: 1, maxLv: 99, kinds: { n: true, r: true, m: true, q: false, c: false }, aggroOnly: false };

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

  const chronicle = byId[chronicleId];

  useEffect(() => {
    let alive = true;
    setIndex(null);
    setError(null);
    setQuery(null);
    loadChronicle(chronicleId)
      .then((ix) => alive && setIndex(ix))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [chronicleId]);

  // Keep the selection in the URL so a view can be shared.
  useEffect(() => {
    const p = new URLSearchParams({ c: chronicleId });
    if (selected) p.set('m', selected);
    history.replaceState(null, '', '#' + p.toString());
  }, [chronicleId, selected]);

  // Follow manual edits of the URL hash (e.g. a pasted link).
  useEffect(() => {
    const onHash = () => {
      const h = readHash();
      setChronicleId(h.c);
      setSelected(h.m);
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
      setQuery({ x: loc.x, y: loc.y, title: loc.n, lv: loc.lv, territories: terr });
      setFocus({ terr });
    },
    [index],
  );

  const queryRows = useMemo(() => (query ? aggregate(query.territories, pass) : null), [query, pass]);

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
        />
        {!index && !error && <div className="loading">Wczytywanie danych {chronicle.name}…</div>}
        <button className="panel-toggle" onClick={() => setPanelOpen((o) => !o)}>
          {panelOpen ? 'Ukryj panel' : 'Pokaż panel'}
        </button>
        <Legend />
      </main>
    </div>
  );
}

function Legend() {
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
    </div>
  );
}

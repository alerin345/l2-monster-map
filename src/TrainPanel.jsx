import { useState } from 'react';
import SpawnSum from './SpawnSum.jsx';
import { Spd } from './Sidebar.jsx';
import { ATK_MAGIC, ATK_RANGED, fmt, levelColor } from './data.js';
import { SONG_OF_WIND, WIND_WALK, nearestLocationName, withSpeed } from './train.js';

// Name of a train spot: nearest named location, otherwise "near <main monster>".
const spotName = (index, r) =>
  nearestLocationName(index.locations, r.cx, r.cy) || (r.top ? `okolice: ${r.top}` : 'obszar bez nazwy');

const r1 = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('pl-PL');
const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' mln' : n >= 1e4 ? Math.round(n / 1e3) + ' tys.' : fmt(Math.round(n)));

function Num({ label, value, onChange, min = 0, step = 1, hint }) {
  return (
    <label className="num" title={hint}>
      <span>{label}</span>
      <input type="number" min={min} step={step} value={value} onChange={(e) => onChange(Math.max(min, +e.target.value || 0))} />
    </label>
  );
}

function Summary({ ev, params, exclude }) {
  const over = ev.time > params.detach + 1e-6;
  const slow = ev.monsters.filter((a) => a.m.run && a.m.run < params.speed).reduce((n, a) => n + a.count, 0);
  return (
    <div className="train-summary">
      <div className="stats">
        <div>
          <span>Długość trasy</span>
          {fmt(Math.round(ev.length))}
        </div>
        <div>
          <span>Czas (bieg + zaczepianie)</span>
          {Math.round(ev.runTime)} s + {Math.round(ev.tagSec)} s
        </div>
        <div>
          <span>Zebrane po drodze</span>~{r1(ev.collected)}
        </div>
        <div className={ev.lost >= 0.5 ? 'bad' : ''}>
          <span>Odpięte (za długi bieg)</span>~{r1(ev.lost)}
        </div>
        <div className="good">
          <span>W trainie na końcu</span>~{r1(ev.retained)}
        </div>
        <div>
          <span>Casty AoE (po {params.limit})</span>
          {ev.casts}
        </div>
        <div>
          <span>Poziomy</span>
          {ev.lvMin ? `${ev.lvMin}–${ev.lvMax}` : '–'}
        </div>
        <div>
          <span>Pasywne do zaczepienia</span>~{r1(ev.tags)}
        </div>
        <div>
          <span>EXP / SP</span>
          {k(ev.xp)} / {k(ev.sp)}
        </div>
        <div>
          <span>HP do zbicia</span>
          {k(ev.hp)}
        </div>
      </div>
      {ev.danger && (
        <div className="warn">
          W pobliżu są agresywne potwory odfiltrowane checkboxami (magowie, łucznicy albo za szybkie): same dołączą do trainu.
        </div>
      )}
      {over && (
        <div className="warn">
          Pull trwa {Math.round(ev.time)} s, a moby odpinają się po {params.detach} s bez uderzenia. Moby z czerwonego odcinka
          (pierwsze {fmt(Math.round(ev.cut))} jednostek trasy) wrócą na spawn. Skróć trasę albo odśwież im aggro po drodze.
        </div>
      )}
      {slow >= 0.5 && (
        <div className="warn">
          ~{r1(slow)} mobów w trainie biega wolniej niż puller ({params.speed}): będą zostawać w tyle, trzeba na nie zwalniać
          albo czekać.
        </div>
      )}
      {ev.retained > params.limit && (
        <div className="info">
          ~{r1(ev.retained)} mobów to więcej niż limit {params.limit} celów: potrzeba {ev.casts} castów AoE (albo kilku magów).
        </div>
      )}
      <MonsterList monsters={ev.monsters} params={params} exclude={exclude} />
    </div>
  );
}

// `exclude(m)`: the "do not pull" button of a row
function MonsterList({ monsters, params, exclude }) {
  if (!monsters.length) return null;
  return (
    <ul className="list">
      {monsters.slice(0, 40).map((a) => (
        <li key={a.m.id} className="row">
          <span className="lv" style={{ background: levelColor(a.m.lv) }}>
            {a.m.lv}
          </span>
          <span className="name">
            {a.m.n}
            <Spd m={a.m} slow={a.m.run < params.speed} />
            {!a.m.ag && <span className="tag tag-c">pasywny</span>}
            {a.m.soc ? <span className="social" title="Social">!</span> : null}
            {a.m.atk & ATK_MAGIC ? <span className="tag tag-atk">mag</span> : null}
            {a.m.atk & ATK_RANGED ? <span className="tag tag-atk">dyst</span> : null}
          </span>
          <span className="count">~{r1(a.count)}</span>
          {exclude && (
            <button className="link skip" title="Nie pulluj tego moba: planer go nie liczy, a miejsca z nim zostają (pullujesz moby wokół niego)" onClick={() => exclude(a.m)}>
              ✕
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// What a gathering circle holds.
function CircleSummary({ c, pulls, kite, hidden, toggle, params, onClose, exclude }) {
  const whole = c.areas.filter((a) => a.frac >= 0.5).length;
  return (
    <div className="train-summary">
      <div className="params-head">
        <h3>Zbieranie w promieniu {fmt(c.r)}</h3>
        <button className="link" onClick={onClose}>
          ukryj
        </button>
      </div>
      <div className="stats">
        <div className="good">
          <span>Mobów w promieniu</span>~{r1(c.retained)}
        </div>
        <div>
          <span>Obszary spawnu</span>
          {whole}
          {c.areas.length > whole ? ` (+${c.areas.length - whole} częściowo)` : ''}
        </div>
        <div>
          <span>Casty AoE (po {params.limit})</span>
          {c.casts}
        </div>
        <div>
          <span>Poziomy</span>
          {c.lvMin ? `${c.lvMin}–${c.lvMax}` : '–'}
        </div>
        <div>
          <span>Pasywne do zaczepienia</span>~{r1(c.tags)}
        </div>
        <div>
          <span>Bieg przez średnicę</span>
          {Math.round((2 * c.r) / params.speed)} s
        </div>
        <div>
          <span>EXP / SP</span>
          {k(c.xp)} / {k(c.sp)}
        </div>
        <div>
          <span>HP do zbicia</span>
          {k(c.hp)}
        </div>
      </div>
      {c.danger && (
        <div className="info">
          W kole są omijane obszary (czerwone obrysy) z agresywnymi magami, łucznikami albo szybkimi mobami. Liczą się tylko moby
          poza ich zasięgiem aggro; prowadząc train, trzymaj się od nich z daleka.
        </div>
      )}
      <div className="hint">
        Puller zbiera moby ze wszystkich obszarów spawnu w kole (zaznaczone na różowo) i ściąga je na kółko (pomarańczowe), po
        którym biega z trainem na plecach, a magowie je zbijają. Obszar tylko częściowo w kole liczy się proporcjonalnie.
      </div>
      <div className={kite ? 'info' : 'warn'}>
        {kite ? (
          <>
            <b>Kółko do biegania</b> (pomarańczowe, promień {fmt(kite.r)}):{' '}
            {kite.dist < 300 ? 'w środku koła' : `${fmt(Math.round(kite.dist))} od środka`}. Bez ścian i bez agresywnych mobów w zasięgu
            aggro, więc puller biega w kółko z trainem na plecach, a magowie zbijają go ze środka kółka. Trasy pullerów kończą się
            tutaj.
          </>
        ) : (
          <>
            Brak miejsca na kółko o promieniu {fmt(params.loop)} w tym kole: wszędzie są ściany albo agresywne moby w zasięgu aggro.
            Zmniejsz promień kółka w ustawieniach.
          </>
        )}
      </div>
      {pulls?.length > 0 && (
        <ul className="pulls">
          {pulls.map((p, i) => (
            <li key={i} className={hidden?.has(i) ? 'off' : ''}>
              <input type="checkbox" checked={!hidden?.has(i)} onChange={() => toggle(i)} title="Pokaż / ukryj trasę na mapie" />
              <span className="swatch" style={{ background: p.color }} />
              <b>Puller {i + 1}</b>
              <span>
                ~{r1(p.mobs)} mobów · trasa {fmt(Math.round(p.length))} · ~{Math.round(p.time)} s
              </span>
            </li>
          ))}
        </ul>
      )}
      <MonsterList monsters={c.monsters} params={params} exclude={exclude} />
    </div>
  );
}

export default function TrainPanel(props) {
  const { index, params, setParams, route, setRoute, drawing, setDrawing, evalRoute, spots, floors, onSpot } = props;
  const { onOptimize, optimizing, optResult, resetParams, selCount, selMobs, clearSel, selRows } = props;
  const { clusters, evalCircle, onCluster, clearCircle, pulls, kite, hiddenPulls, togglePull } = props;
  const { searchArea, areaDrawing, setAreaDrawing, clearSearchArea, excluded, exclude, include } = props;
  const [onlyView, setOnlyView] = useState(false);
  const [onlySel, setOnlySel] = useState(true); // applies only once some areas are selected
  const useSel = onlySel && selCount > 0;
  const set = (patch) => setParams((p) => withSpeed({ ...p, ...patch }));
  return (
    <div className="train">
      <p className="muted">
        Puller (tank, warrior, orc shaman…) biegnie trasą: agresywne moby same idą za nim, pasywne musi uderzyć. Mob odpina się,
        jeśli biegnie za pullerem dłużej niż {params.detach} s od zebrania, więc w trainie zostaje tylko to, co zebrano w
        ostatnich {params.detach} s pulla. Poziom mobów ustawisz filtrem Lv powyżej.
      </p>

      <div className="optimize">
        <div className="search-area">
          {areaDrawing ? (
            <>
              <span className="muted">Klikaj na mapie narożniki obszaru ({searchArea.length}).</span>{' '}
              <button className="link" disabled={searchArea.length < 3} onClick={() => setAreaDrawing(false)}>
                Zakończ
              </button>{' '}
              <button className="link" onClick={clearSearchArea}>
                Anuluj
              </button>
            </>
          ) : searchArea.length >= 3 ? (
            <>
              Szukam tylko w narysowanym obszarze (niebieski).{' '}
              <button className="link" onClick={() => setAreaDrawing(true)}>
                Narysuj od nowa
              </button>{' '}
              <button className="link" onClick={clearSearchArea}>
                Usuń
              </button>
            </>
          ) : (
            <button onClick={() => setAreaDrawing(true)} title="Najlepsze miejsca na train i generowanie będą szukane tylko w tym obszarze">
              Zaznacz obszar wyszukiwania
            </button>
          )}
        </div>
        {excluded.length > 0 && (
          <div className="excluded">
            <span className="muted">Nie pullujesz:</span>
            {excluded.map((m) => (
              <button key={m.id} className="chip" title="Kliknij, by znów pullować" onClick={() => include(m)}>
                {m.n} <small>Lv {m.lv}</small> ✕
              </button>
            ))}
          </div>
        )}
        <Num
          label="Liczba pullerów"
          value={params.pullers}
          min={1}
          onChange={(v) => set({ pullers: Math.min(6, Math.max(1, Math.round(v))) })}
          hint="Ilu pullerów zbiera jedno koło: każdy dostaje swój wycinek i swoją trasę (maks. 6)"
        />
        <label className="chk" title="Trasy pullerów omijają ściany i klify z geodaty, a do koła liczą się tylko moby, do których da się dojść (droga najwyżej 1,5× promienia)">
          <input type="checkbox" checked={params.walls} onChange={(e) => set({ walls: e.target.checked })} />
          Uwzględniaj ściany i klify
        </label>
        <label className="chk" title="Agresywne moby wyłączone checkboxami (magowie, łucznicy, za szybkie) i tak dołączą do trainu, więc planer omija ich okolice (czerwone obrysy na mapie). Bez tej opcji po prostu się nie liczą.">
          <input type="checkbox" checked={params.avoidNearby} onChange={(e) => set({ avoidNearby: e.target.checked })} />
          Omijaj okolice agresywnych magów, łuczników i szybkich
        </label>
        {params.avoidNearby && (
          <label className="chk sub" title="Odrzuca każde koło, w którym jest choć jeden taki agresywny mob. Bez tej opcji koło zostaje, a nie liczą się tylko moby w zasięgu aggro od nich.">
            <input type="checkbox" checked={params.clearCircle} onChange={(e) => set({ clearCircle: e.target.checked })} />
            Całe koło bez takich mobów
          </label>
        )}
        <button className="big" disabled={optimizing} onClick={() => onOptimize(onlyView, useSel, 'circle')}>
          {optimizing ? 'Szukam najlepszego miejsca…' : 'Generuj najlepszy train'}
        </button>
        <div className="hint">
          Szuka koła o promieniu {fmt(params.radius)} z największą liczbą mobów (kilka sąsiednich obszarów spawnu naraz).{' '}
          <button className="link" disabled={optimizing} onClick={() => onOptimize(onlyView, useSel, 'route')}>
            Albo wyznacz trasę pulla z limitem {params.detach} s
          </button>
        </div>
        <label className="chk">
          <input type="checkbox" checked={onlyView} onChange={(e) => setOnlyView(e.target.checked)} />
          Szukaj tylko w widocznym fragmencie mapy
        </label>
        <label className={`chk${selCount ? '' : ' off'}`}>
          <input type="checkbox" checked={onlySel} disabled={!selCount} onChange={(e) => setOnlySel(e.target.checked)} />
          Uwzględniaj tylko zaznaczone obszary
        </label>
        <div className="sel-info">
          {selCount ? (
            <>
              Zaznaczone: <b>{selCount}</b> {selCount === 1 ? 'obszar' : selCount % 10 >= 2 && selCount % 10 <= 4 && (selCount % 100 < 12 || selCount % 100 > 14) ? 'obszary' : 'obszarów'} (~{r1(selMobs)} mobów do trainu){' '}
              <button className="link" onClick={clearSel}>
                wyczyść
              </button>
            </>
          ) : (
            'Kliknij obszar na mapie, by go zaznaczyć; Ctrl+klik dodaje kolejne.'
          )}
        </div>
        {optResult?.none && <div className="muted">Brak mobów dla obecnych filtrów{onlyView ? ' w widocznym fragmencie mapy' : ''}.</div>}
        {optResult && !optResult.none && (
          <div className="muted">
            Najlepszy {optResult.model === 'circle' ? 'train w promieniu' : 'trasa'}: ~{r1(optResult.retained)} mobów
            {optResult.onlySel ? ' z zaznaczonych obszarów' : ''}, {spotName(index, optResult)}.
          </div>
        )}
      </div>

      {evalCircle && <CircleSummary c={evalCircle} pulls={pulls} kite={kite} hidden={hiddenPulls} toggle={togglePull} params={params} onClose={clearCircle} exclude={exclude} />}

      {selRows?.length > 0 && (
        <div className="sel-areas">
          <h3>Zaznaczone obszary</h3>
          <ul className="list">
            {selRows.map((r) => (
              <li key={r.m.id} className="row">
                <span className="lv" style={{ background: levelColor(r.m.lv) }}>
                  {r.m.lv}
                </span>
                <span className="name">
                  {r.m.n}
                  <Spd m={r.m} slow={r.m.run < params.speed} />
                  {!r.m.ag && <span className="tag tag-c">pasywny</span>}
                </span>
                <span className="count">{fmt(r.count)}×</span>
                <button className="link skip" title="Nie pulluj tego moba" onClick={() => exclude(r.m)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <SpawnSum rows={selRows} />
        </div>
      )}

      <div className="params-head">
        <h3>Ustawienia pulla i AoE</h3>
        <button className="link" onClick={resetParams}>
          przywróć domyślne
        </button>
      </div>
      <div className="params">
        <Num label="Limit celów AoE" value={params.limit} min={1} onChange={(v) => set({ limit: v })} />
        <Num
          label="Promień kółka"
          value={params.loop}
          min={100}
          step={50}
          onChange={(v) => set({ loop: v })}
          hint="Promień kółka, po którym puller biega z trainem na plecach, gdy magowie go zbijają (jednostki gry)"
        />
        <Num
          label="Promień zbierania"
          value={params.radius}
          min={500}
          step={100}
          onChange={(v) => set({ radius: v })}
          hint="Z jakiej odległości od miejsca zbijania puller ściąga moby (jednostki gry). 4100 = np. 3 sąsiednie wielokąty w Forest of Mirrors"
        />
        <Num label="Odpięcie po (s)" value={params.detach} min={1} onChange={(v) => set({ detach: v })} hint="Czas bez uderzenia, po którym mob gubi aggro" />
        <Num label="Bazowa prędkość pullera" value={params.baseSpeed} min={1} step={1} onChange={(v) => set({ baseSpeed: v })} hint="Prędkość bez buffów (jednostki gry na sekundę)" />
        <Num
          label="Przewaga speeda do odbiegnięcia"
          value={params.outrun}
          min={0}
          onChange={(v) => set({ outrun: v })}
          hint="O ile puller musi być szybszy od moba, żeby go odbiec (np. 158 vs 140 = 18). Używane przez filtr „Puller je odbiegnie”"
        />
        <Num label="Zasięg aggro mobów" value={params.aggro} min={50} step={50} onChange={(v) => set({ aggro: v })} hint="Z jakiej odległości agresywny mob rusza za pullerem" />
        <div className="buffs">
          <label>
            <input type="checkbox" checked={params.ww === 2} onChange={(e) => set({ ww: e.target.checked ? 2 : 0 })} />
            Wind Walk 2 (+{WIND_WALK[2]})
          </label>
          <label>
            <input type="checkbox" checked={params.ww === 1} onChange={(e) => set({ ww: e.target.checked ? 1 : 0 })} />
            Wind Walk 1 (+{WIND_WALK[1]})
          </label>
          <label>
            <input type="checkbox" checked={params.sow} onChange={(e) => set({ sow: e.target.checked })} />
            Song of Wind (+{SONG_OF_WIND})
          </label>
          <div className="speed-total">
            Prędkość: <b>{params.speed}</b>
          </div>
        </div>
        <label className="chk">
          <input type="checkbox" checked={params.passive} onChange={(e) => set({ passive: e.target.checked })} />
          Puller zaczepia też pasywne moby
        </label>
        {params.passive && (
          <>
            <Num label="Zasięg zaczepiania" value={params.tagRange} min={50} step={50} onChange={(v) => set({ tagRange: v })} hint="Jak daleko od trasy puller schodzi, żeby uderzyć pasywnego moba (dla skilli dystansowych więcej)" />
            <Num label="Czas na 1 pasywnego (s)" value={params.tagTime} min={0} step={0.5} onChange={(v) => set({ tagTime: v })} hint="Ile sekund zajmuje podejście i uderzenie jednego pasywnego moba" />
          </>
        )}
        <Num label="Leash (0 = brak)" value={params.leash} min={0} step={500} onChange={(v) => set({ leash: v })} hint="Maks. odległość od spawnu do miejsca zbicia trainu" />
      </div>

      <h3>Twoja trasa</h3>
      <div className="btns">
        <button className={drawing ? 'primary' : ''} onClick={() => setDrawing(!drawing)}>
          {drawing ? 'Zakończ rysowanie' : route.path.length ? 'Dodawaj punkty' : 'Rysuj trasę na mapie'}
        </button>
        <button disabled={!route.path.length} onClick={() => setRoute((r) => ({ ...r, path: r.path.slice(0, -1) }))}>
          Cofnij
        </button>
        <button disabled={!route.path.length} onClick={() => setRoute({ path: [], z: null })}>
          Wyczyść
        </button>
      </div>
      {drawing && <div className="hint">Klikaj na mapie kolejne punkty biegu pullera. Ostatni punkt = miejsce, gdzie magowie zbijają train.</div>}
      {floors.length > 1 && route.path.length > 0 && (
        <label className="floor">
          Piętro / wysokość Z:{' '}
          <select value={route.z ?? ''} onChange={(e) => setRoute((r) => ({ ...r, z: +e.target.value }))}>
            {floors.map((f) => (
              <option key={f.z} value={f.z}>
                Z {f.z} (~{r1(f.n)} mobów w pobliżu)
              </option>
            ))}
          </select>
        </label>
      )}
      {evalRoute && <Summary ev={evalRoute} params={params} exclude={exclude} />}

      <h3>Najlepsze miejsca na train</h3>
      <div className="hint">Koła o promieniu {fmt(params.radius)} z największą liczbą mobów dla obecnych filtrów. Kliknij, by pokazać.</div>
      {!clusters && <div className="muted">Liczenie…</div>}
      {clusters && !clusters.length && <div className="muted">Brak mobów dla tych filtrów.</div>}
      <ul className="areas spots">
        {clusters?.map((c, i) => (
          <li key={i} onClick={() => onCluster(c)}>
            <span className="rank">{i + 1}</span>
            <span className="name">
              {spotName(index, { cx: c.cx, cy: c.cy, top: c.monsters[0]?.m.n })}
              <span className="title">
                {' '}
                · {c.monsters[0]?.m.n} · Lv {c.lvMin}–{c.lvMax} · {c.areas.filter((a) => a.frac >= 0.5).length} obsz. · EXP {k(c.xp)}
              </span>
            </span>
            <span className="count">~{r1(c.retained)}</span>
          </li>
        ))}
      </ul>

      <h3>Najlepsze trasy pulla</h3>
      <div className="hint">Szybkie trasy na {params.detach} s pulla dla obecnych filtrów. Kliknij, by wczytać.</div>
      {!spots && <div className="muted">Liczenie…</div>}
      {spots && !spots.length && <div className="muted">Brak mobów dla tych filtrów.</div>}
      <ul className="areas spots">
        {spots?.map((s, i) => (
          <li key={i} onClick={() => onSpot(s)}>
            <span className="rank">{i + 1}</span>
            <span className="name">
              {spotName(index, { cx: s.cx, cy: s.cy, top: s.monsters[0]?.m.n })}
              <span className="title">
                {' '}
                · Lv {s.lvMin}–{s.lvMax} · EXP {k(s.xp)}
              </span>
            </span>
            <span className="count">~{r1(s.retained)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { useEffect, useState } from 'react';
import SpawnSum from './SpawnSum.jsx';
import { Rsp, Spd, Toggle } from './Sidebar.jsx';
import { Icon } from './icons.jsx';
import { ATK_MAGIC, ATK_RANGED, fmt, levelColor } from './data.js';
import { SONG_OF_WIND, WIND_WALK, nearestLocationName, withSpeed } from './train.js';

// Name of a train spot: nearest named location, otherwise "near <main monster>".
export const spotName = (index, r) =>
  nearestLocationName(index.locations, r.cx, r.cy) || (r.top ? `okolice: ${r.top}` : 'obszar bez nazwy');

const r1 = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('pl-PL');
const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' mln' : n >= 1e4 ? Math.round(n / 1e3) + ' tys.' : fmt(Math.round(n)));
const plural = (n, one, few, many) =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;

// Number field. Typed text is applied after a short pause, on Enter or on leaving the field, so
// typing "5000" recalculates the planner once instead of for 5, 50, 500 and 5000; the arrows
// apply at once.
function Num({ label, value, onChange, min = 0, step = 1, hint, unit }) {
  const [draft, setDraft] = useState(null); // text being typed, null = shows the value
  const commit = (text) => {
    setDraft(null);
    const v = Math.max(min, +text || 0);
    if (v !== value) onChange(v);
  };
  useEffect(() => {
    if (draft === null) return;
    const t = setTimeout(() => commit(draft), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  return (
    <label className="fld" title={hint}>
      <span>{label}</span>
      <span className="inp">
        <input
          type="number"
          min={min}
          step={step}
          value={draft ?? value}
          onChange={(e) => {
            // the spinner arrows (and wheel) change the value by one step: apply at once
            const kind = e.nativeEvent.inputType || '';
            if (/^(insert|delete|history)/.test(kind) && kind !== 'insertReplacementText') setDraft(e.target.value);
            else commit(e.target.value);
          }}
          onBlur={() => draft !== null && commit(draft)}
          onKeyDown={(e) => e.key === 'Enter' && draft !== null && commit(draft)}
        />
        {unit && <em>{unit}</em>}
      </span>
    </label>
  );
}

function Kpi({ label, children, tone }) {
  return (
    <div className={tone || ''}>
      <span>{label}</span>
      {children}
    </div>
  );
}

function Note({ tone, children }) {
  return (
    <div className={`note ${tone}`}>
      <Icon name={tone === 'warn' ? 'warn' : 'check'} size={16} />
      <span>{children}</span>
    </div>
  );
}

// Busy indicator for results that are being recomputed.
export function Busy({ label = 'Przeliczam…' }) {
  return (
    <span className="busy" role="status">
      <span className="spin" aria-hidden="true" /> {label}
    </span>
  );
}

function Skeleton({ label = 'Liczenie…', rows = 3 }) {
  return (
    <div className="loading-skel" role="status">
      <Busy label={label} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-row">
          <span className="skel sq" />
          <span className="skel" style={{ width: `${70 - i * 8}%` }} />
        </div>
      ))}
    </div>
  );
}

// Summary of the drawn / loaded pull route.
function Summary({ ev, params, exclude }) {
  const over = ev.time > params.detach + 1e-6;
  const slow = ev.monsters.filter((a) => a.m.run && a.m.run < params.speed).reduce((n, a) => n + a.count, 0);
  const [showMobs, setShowMobs] = useState(false);
  return (
    <div className="train-summary">
      <div className="kpis">
        <Kpi label="W trainie na końcu" tone="good">
          ~{r1(ev.retained)}
        </Kpi>
        <Kpi label="Zebrane po drodze">~{r1(ev.collected)}</Kpi>
        <Kpi label="Odpięte (za długi bieg)" tone={ev.lost >= 0.5 ? 'bad' : ''}>
          ~{r1(ev.lost)}
        </Kpi>
        <Kpi label="Długość trasy">{fmt(Math.round(ev.length))}</Kpi>
        <Kpi label="Czas (bieg + zaczep.)">
          {Math.round(ev.runTime)} + {Math.round(ev.tagSec)} s
        </Kpi>
        <Kpi label={`Casty AoE (po ${params.limit})`}>{ev.casts}</Kpi>
        <Kpi label="Poziomy">{ev.lvMin ? `${ev.lvMin}–${ev.lvMax}` : '–'}</Kpi>
        <Kpi label="EXP / SP">
          {k(ev.xp)} / {k(ev.sp)}
        </Kpi>
        <Kpi label="HP do zbicia">{k(ev.hp)}</Kpi>
        <Kpi label="Pasywne do zaczepienia">~{r1(ev.tags)}</Kpi>
      </div>
      {ev.danger && (
        <Note tone="warn">W pobliżu są agresywne potwory odfiltrowane checkboxami (magowie, łucznicy albo za szybkie): same dołączą do trainu.</Note>
      )}
      {over && (
        <Note tone="warn">
          Pull trwa {Math.round(ev.time)} s, a moby odpinają się po {params.detach} s bez uderzenia. Moby z czerwonego odcinka (pierwsze{' '}
          {fmt(Math.round(ev.cut))} jednostek trasy) wrócą na spawn. Skróć trasę albo odśwież im aggro po drodze.
        </Note>
      )}
      {slow >= 0.5 && (
        <Note tone="warn">
          ~{r1(slow)} mobów w trainie biega wolniej niż puller ({params.speed}): będą zostawać w tyle, trzeba na nie zwalniać albo czekać.
        </Note>
      )}
      {ev.retained > params.limit && (
        <Note tone="info">
          ~{r1(ev.retained)} mobów to więcej niż limit {params.limit} celów: potrzeba {ev.casts} castów AoE (albo kilku magów).
        </Note>
      )}
      {ev.monsters.length > 0 && (
        <button className="btn ghost sm self-start" aria-expanded={showMobs} onClick={() => setShowMobs(!showMobs)}>
          {showMobs ? 'Ukryj moby' : `Moby na trasie (${ev.monsters.length})`} <Icon name="chevron" size={14} />
        </button>
      )}
      {showMobs && <MonsterList monsters={ev.monsters} params={params} exclude={exclude} />}
    </div>
  );
}

// `exclude(m)`: the "do not pull" button of a row
function MonsterList({ monsters, params, exclude, limit = 40 }) {
  if (!monsters.length) return null;
  return (
    <ul className="list">
      {monsters.slice(0, limit).map((a) => (
        <li key={a.m.id} className="row static">
          <span className="lv" style={{ background: levelColor(a.m.lv) }}>
            {a.m.lv}
          </span>
          <span className="name">
            {a.m.n}
            <Spd m={a.m} slow={a.m.run < params.speed} />
            <Rsp m={a.m} />
            {!a.m.ag && <span className="tag tag-c">pasywny</span>}
            {a.m.ag ? <span className="aggro" title="Agresywny">!</span> : null}
            {a.m.soc ? <span className="social" title="Social">!</span> : null}
            {a.m.atk & ATK_MAGIC ? <span className="tag tag-atk">mag</span> : null}
            {a.m.atk & ATK_RANGED ? <span className="tag tag-atk">dyst</span> : null}
          </span>
          <span className="count">~{r1(a.count)}</span>
          {exclude && (
            <button
              className="skip"
              title="Nie pulluj tego moba: planer go nie liczy, a miejsca z nim zostają (pullujesz moby wokół niego)"
              aria-label={`Nie pulluj: ${a.m.n}`}
              onClick={() => exclude(a.m)}
            >
              ✕
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// What a gathering circle holds: the card on the right of the map.
export function CircleCard({ c, pulls, kite, hidden, toggle, params, set, onClose, exclude, index, clusters, onCluster, circle, busy }) {
  const [tab, setTab] = useState('plan');
  const whole = c.areas.filter((a) => a.frac >= 0.5).length;
  const at = clusters ? clusters.findIndex((x) => x.cx === circle.cx && x.cy === circle.cy) : -1;
  const go = (d) => clusters && clusters[at + d] && onCluster(clusters[at + d]);
  return (
    <>
      <div className="card-head">
        <div className="card-bar">
          <span className="lab grow">
            {at >= 0 ? `Miejsce #${at + 1} · ` : ''}koło {fmt(c.r)}
          </span>
          {busy && <Busy />}
          {at >= 0 && (
            <>
              <button className="btn icon ghost" disabled={at === 0} onClick={() => go(-1)} aria-label="Poprzednie miejsce">
                ‹
              </button>
              <button className="btn icon ghost" disabled={at >= clusters.length - 1} onClick={() => go(1)} aria-label="Następne miejsce">
                ›
              </button>
            </>
          )}
          <button className="btn icon ghost" onClick={onClose} aria-label="Ukryj koło">
            <Icon name="x" />
          </button>
        </div>
        <h2 className="card-title">{spotName(index, { cx: c.cx, cy: c.cy, top: c.monsters[0]?.m.n })}</h2>
        <div className={`kpis ${busy ? 'stale' : ''}`}>
          <Kpi label="Mobów w promieniu" tone="good big">
            ~{r1(c.retained)}
          </Kpi>
          <Kpi label="Obszary spawnu">
            {whole}
            {c.areas.length > whole ? <small> +{c.areas.length - whole} częśc.</small> : ''}
          </Kpi>
          <Kpi label={`Casty AoE (po ${params.limit})`}>{c.casts}</Kpi>
          <Kpi label="Poziomy">{c.lvMin ? `${c.lvMin}–${c.lvMax}` : '–'}</Kpi>
          <Kpi label="EXP / SP">
            {k(c.xp)} / {k(c.sp)}
          </Kpi>
          <Kpi label="HP do zbicia">{k(c.hp)}</Kpi>
        </div>
        <div className="subtitle">
          Pasywne do zaczepienia ~{r1(c.tags)} · bieg przez średnicę {Math.round((2 * c.r) / params.speed)} s
        </div>
      </div>
      <div className="card-body">
        <div className="seg" role="tablist">
          {[
            ['plan', 'Plan'],
            ['mobs', `Moby (${c.monsters.length})`],
            ['how', 'Jak to działa'],
          ].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'plan' && (
          <>
            {kite === undefined ? (
              <Skeleton label="Szukam kółka i tras pullerów…" rows={2} />
            ) : kite ? (
              <Note tone="ok">
                <b>Kółko do biegania</b> (pomarańczowe, promień {fmt(kite.r)}): {kite.dist < 300 ? 'w środku koła' : `${fmt(Math.round(kite.dist))} od środka`}. Bez
                ścian i bez agresywnych mobów w zasięgu aggro, więc puller biega w kółko z trainem na plecach, a magowie zbijają go ze środka.
                Trasy pullerów kończą się tutaj.
              </Note>
            ) : (
              <>
                <Note tone="warn">
                  Brak miejsca na kółko o promieniu {fmt(params.loop)} w tym kole: wszędzie są ściany albo agresywne moby w zasięgu aggro.
                </Note>
                {params.loop > 100 && (
                  <button className="btn sm self-start" onClick={() => set({ loop: Math.max(100, params.loop - 100) })}>
                    Zmniejsz promień kółka do {fmt(Math.max(100, params.loop - 100))}
                  </button>
                )}
              </>
            )}
            {c.danger && (
              <Note tone="warn">
                W kole są omijane obszary (czerwone obrysy) z agresywnymi magami, łucznikami albo szybkimi mobami. Liczą się tylko moby poza ich
                zasięgiem aggro; prowadząc train, trzymaj się od nich z daleka.
              </Note>
            )}
            {pulls?.length > 0 && (
              <>
                <div className="sec-row">
                  <span className="lab grow">Pullerzy</span>
                  <span className="hint-i">pokaż na mapie</span>
                </div>
                <ul className="pulls">
                  {pulls.map((p, i) => (
                    <li key={i} className={hidden?.has(i) ? 'off' : ''}>
                      <label>
                        <input type="checkbox" checked={!hidden?.has(i)} onChange={() => toggle(i)} />
                        <span className="swatch" style={{ background: p.color }} />
                        <b>Puller {i + 1}</b>
                        <span className="grow right">
                          ~{r1(p.mobs)} mobów · {fmt(Math.round(p.length))} · ~{Math.round(p.time)} s
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="sec-row">
              <span className="lab grow">Najwięcej w kole</span>
              {c.monsters.length > 3 && (
                <button className="btn ghost sm" onClick={() => setTab('mobs')}>
                  wszystkie →
                </button>
              )}
            </div>
            <MonsterList monsters={c.monsters} params={params} exclude={exclude} limit={3} />
          </>
        )}
        {tab === 'mobs' && <MonsterList monsters={c.monsters} params={params} exclude={exclude} />}
        {tab === 'how' && (
          <div className="hint">
            Puller zbiera moby ze wszystkich obszarów spawnu w kole (zaznaczone na różowo) i ściąga je na kółko (pomarańczowe), po którym biega z
            trainem na plecach, a magowie je zbijają. Obszar tylko częściowo w kole liczy się proporcjonalnie. Agresywne moby same idą za
            pullerem, pasywne musi uderzyć. Mob odpina się, jeśli biegnie za pullerem dłużej niż {params.detach} s od zebrania.
          </div>
        )}
      </div>
    </>
  );
}

// The selected spawn areas: the card on the right of the map.
export function SelCard({ rows, params, exclude, clear, onClose }) {
  return (
    <>
      <div className="card-head">
        <div className="card-bar">
          <span className="lab grow">Zaznaczone obszary</span>
          <button className="btn ghost sm" onClick={clear}>
            wyczyść
          </button>
          <button className="btn icon ghost" onClick={onClose} aria-label="Zamknij">
            <Icon name="x" />
          </button>
        </div>
      </div>
      <div className="card-body">
        {rows.length ? (
          <ul className="list">
            {rows.map((r) => (
              <li key={r.m.id} className="row static">
                <span className="lv" style={{ background: levelColor(r.m.lv) }}>
                  {r.m.lv}
                </span>
                <span className="name">
                  {r.m.n}
                  <Spd m={r.m} slow={r.m.run < params.speed} />
                  <Rsp m={r.m} />
                  {!r.m.ag && <span className="tag tag-c">pasywny</span>}
                </span>
                <span className="count">{fmt(r.count)}×</span>
                <button className="skip" title="Nie pulluj tego moba" aria-label={`Nie pulluj: ${r.m.n}`} onClick={() => exclude(r.m)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted">Brak mobów pasujących do filtrów w zaznaczonych obszarach.</div>
        )}
        <SpawnSum rows={rows} />
      </div>
    </>
  );
}

function Settings({ params, set, resetParams, excluded, include, back, onOptimize, optimizing }) {
  const ww = (n) => set({ ww: params.ww === n ? 0 : n });
  return (
    <div className="train settings">
      <div className="sec-row top">
        <button className="btn ghost sm" onClick={back}>
          ‹ Wyniki
        </button>
        <b className="grow">Drużyna i zasady</b>
        <button className="btn ghost sm" onClick={resetParams}>
          Przywróć domyślne
        </button>
      </div>
      <details className="acc" open>
        <summary>Pullerzy</summary>
        <div className="acc-b">
          <div className="sec-row">
            <span className="grow">
              Liczba pullerów<span className="d">każdy dostaje swój wycinek koła i swoją trasę (maks. 6)</span>
            </span>
            <div className="step">
              <button aria-label="Mniej pullerów" disabled={params.pullers <= 1} onClick={() => set({ pullers: Math.max(1, params.pullers - 1) })}>
                −
              </button>
              <b>{params.pullers}</b>
              <button aria-label="Więcej pullerów" disabled={params.pullers >= 6} onClick={() => set({ pullers: Math.min(6, params.pullers + 1) })}>
                +
              </button>
            </div>
          </div>
          <div className="speed">
            <span className="grow">
              <span className="d">Prędkość pullera = bazowa + buffy</span>
              <span className="chips">
                <button className={`chip ${params.ww === 2 ? 'on' : ''}`} aria-pressed={params.ww === 2} onClick={() => ww(2)}>
                  Wind Walk 2 +{WIND_WALK[2]}
                </button>
                <button className={`chip ${params.ww === 1 ? 'on' : ''}`} aria-pressed={params.ww === 1} onClick={() => ww(1)}>
                  Wind Walk 1 +{WIND_WALK[1]}
                </button>
                <button className={`chip ${params.sow ? 'on' : ''}`} aria-pressed={!!params.sow} onClick={() => set({ sow: !params.sow })}>
                  Song of Wind +{SONG_OF_WIND}
                </button>
              </span>
            </span>
            <b>{params.speed}</b>
          </div>
          <div className="grid2">
            <Num label="Bazowa prędkość" value={params.baseSpeed} min={1} onChange={(v) => set({ baseSpeed: v })} hint="Prędkość bez buffów (jednostki gry na sekundę)" />
            <Num
              label="Przewaga do odbiegnięcia"
              value={params.outrun}
              onChange={(v) => set({ outrun: v })}
              unit="speed"
              hint="O ile puller musi być szybszy od moba, żeby go odbiec (np. 158 vs 140 = 18). Używane przez filtr „Puller je odbiegnie”"
            />
          </div>
        </div>
      </details>
      <details className="acc" open>
        <summary>Zasady szukania</summary>
        <div className="acc-b">
          <Toggle checked={params.walls} onChange={(v) => set({ walls: v })} hint="trasy omijają ściany, liczą się moby osiągalne w 1,5× promienia">
            Uwzględniaj ściany i klify
          </Toggle>
          <Toggle
            checked={params.avoidNearby}
            onChange={(v) => set({ avoidNearby: v })}
            hint="czerwone obrysy na mapie; bez tej opcji takie moby po prostu się nie liczą"
          >
            Omijaj okolice agresywnych magów, łuczników i szybkich
          </Toggle>
          {params.avoidNearby && (
            <div className="sub">
              <Toggle checked={params.clearCircle} onChange={(v) => set({ clearCircle: v })} hint="odrzuca koło z choć jednym takim mobem">
                Całe koło bez takich mobów
              </Toggle>
            </div>
          )}
          <Toggle checked={params.passive} onChange={(v) => set({ passive: v })}>
            Puller zaczepia też pasywne moby
          </Toggle>
          <div className="grp">
            <span className="d">{excluded.length ? 'Nie pullujesz (kliknij, by przywrócić)' : 'Nie pullujesz: nikogo. Moby wykluczysz przyciskiem ✕ na listach.'}</span>
            {excluded.length > 0 && (
              <div className="chips">
                {excluded.map((m) => (
                  <button key={m.id} className="chip" title="Kliknij, by znów pullować" onClick={() => include(m)}>
                    {m.n} <small>Lv {m.lv}</small> <span className="x" aria-hidden="true">✕</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </details>
      <details className="acc" open>
        <summary>Train i AoE</summary>
        <div className="acc-b grid2">
          <Num
            label="Promień zbierania"
            value={params.radius}
            min={500}
            step={100}
            unit="j."
            onChange={(v) => set({ radius: v })}
            hint="Z jakiej odległości od miejsca zbijania puller ściąga moby. 4100 = np. 3 sąsiednie wielokąty w Forest of Mirrors"
          />
          <Num
            label="Promień kółka"
            value={params.loop}
            min={100}
            step={50}
            unit="j."
            onChange={(v) => set({ loop: v })}
            hint="Promień kółka, po którym puller biega z trainem na plecach, gdy magowie go zbijają"
          />
          <Num label="Limit celów AoE" value={params.limit} min={1} onChange={(v) => set({ limit: v })} />
          <Num label="Odpięcie po" value={params.detach} min={1} unit="s" onChange={(v) => set({ detach: v })} hint="Czas bez uderzenia, po którym mob gubi aggro" />
          <Num label="Zasięg aggro mobów" value={params.aggro} min={50} step={50} unit="j." onChange={(v) => set({ aggro: v })} hint="Z jakiej odległości agresywny mob rusza za pullerem" />
          <Num label="Leash (0 = brak)" value={params.leash} min={0} step={500} unit="j." onChange={(v) => set({ leash: v })} hint="Maks. odległość od spawnu do miejsca zbicia trainu" />
        </div>
      </details>
      <details className="acc" open={params.passive}>
        <summary>
          Pasywne moby {!params.passive && <span className="d inline">· gdy puller je zaczepia</span>}
        </summary>
        <div className="acc-b grid2">
          <Num
            label="Zasięg zaczepiania"
            value={params.tagRange}
            min={50}
            step={50}
            unit="j."
            onChange={(v) => set({ tagRange: v })}
            hint="Jak daleko od trasy puller schodzi, żeby uderzyć pasywnego moba (dla skilli dystansowych więcej)"
          />
          <Num label="Czas na 1 pasywnego" value={params.tagTime} min={0} step={0.5} unit="s" onChange={(v) => set({ tagTime: v })} hint="Ile sekund zajmuje podejście i uderzenie jednego pasywnego moba" />
        </div>
      </details>
      <div className="sticky-cta">
        <button className="btn pri big" disabled={optimizing} onClick={onOptimize}>
          <Icon name="bolt" /> {optimizing ? 'Szukam najlepszego miejsca…' : 'Generuj najlepszy train'}
        </button>
      </div>
    </div>
  );
}

function ResultList({ items, onPick, isActive, sub, stale }) {
  const max = items[0]?.retained || 1;
  return (
    <ul className={`results ${stale ? 'stale' : ''}`} aria-busy={!!stale}>
      {items.map((s, i) => (
        <li key={i}>
          <button className={`item ${isActive(s) ? 'on' : ''}`} onClick={() => onPick(s)}>
            <span className="rank">{i + 1}</span>
            <span className="t">
              <span className="n">{s.name}</span>
              <span className="s">{sub(s)}</span>
            </span>
            <span className="bar">
              <b>~{r1(s.retained)}</b>
              <span className="track">
                <i style={{ width: `${Math.max(4, (s.retained / max) * 100)}%` }} />
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function TrainPanel(props) {
  const { index, params, setParams, route, setRoute, drawing, setDrawing, evalRoute, spots, floors, onSpot } = props;
  const { onOptimize, optimizing, optResult, resetParams, selCount } = props;
  const { clusters, onCluster, circle, stale } = props;
  const { searchArea, areaDrawing, setAreaDrawing, clearSearchArea, excluded, exclude, include } = props;
  const [onlyView, setOnlyView] = useState(false);
  const [onlySel, setOnlySel] = useState(true); // applies only once some areas are selected
  const [view, setView] = useState('main');
  const { tab, setTab } = props;
  const useSel = onlySel && selCount > 0;
  const set = (patch) => setParams((p) => withSpeed({ ...p, ...patch }));

  // follow what the map shows: a loaded route opens "Moja trasa", a circle opens "Miejsca"
  const hasRoute = route.path.length > 0;
  useEffect(() => {
    if (hasRoute) setTab('route');
  }, [hasRoute]);
  useEffect(() => {
    if (circle) setTab('places');
  }, [circle]);
  useEffect(() => {
    if (drawing) setTab('route');
  }, [drawing]);

  const optimizeCircle = () => onOptimize(onlyView, useSel, 'circle');

  if (view === 'settings')
    return (
      <Settings
        params={params}
        set={set}
        resetParams={resetParams}
        excluded={excluded}
        include={include}
        back={() => setView('main')}
        onOptimize={() => {
          setView('main');
          optimizeCircle();
        }}
        optimizing={optimizing}
      />
    );

  const rules = [
    `${params.pullers} ${plural(params.pullers, 'puller', 'pullerów', 'pullerów')}`,
    `speed ${params.speed}`,
    params.walls && 'ściany',
    params.avoidNearby && (params.clearCircle ? 'koło bez agresywnych' : 'omija agresywnych'),
    params.passive && 'zaczepia pasywne',
    excluded.length && `${excluded.length} ${plural(excluded.length, 'wykluczony', 'wykluczone', 'wykluczonych')}`,
  ]
    .filter(Boolean)
    .join(' · ');

  const areaDrawn = searchArea.length >= 3 && !areaDrawing;
  const places = clusters?.map((c) => ({ ...c, name: spotName(index, { cx: c.cx, cy: c.cy, top: c.monsters[0]?.m.n }) }));
  const routes = spots?.map((s) => ({ ...s, name: spotName(index, { cx: s.cx, cy: s.cy, top: s.monsters[0]?.m.n }) }));

  return (
    <div className="train">
      <section className="sec">
        <div className="sec-row">
          <span className="lab grow">Gdzie szukać</span>
          <span className="hint-i">można łączyć</span>
        </div>
        <div className="chips">
          <button
            className={`chip ${onlyView ? 'on' : ''}`}
            aria-pressed={onlyView}
            onClick={() => setOnlyView(!onlyView)}
            title="Szukaj tylko w widocznym fragmencie mapy (przy „Generuj”)"
          >
            <Icon name="view" size={14} /> Widoczny fragment
          </button>
          <button
            className={`chip ${useSel ? 'on' : ''}`}
            aria-pressed={useSel}
            disabled={!selCount}
            onClick={() => setOnlySel(!onlySel)}
            title={selCount ? 'Uwzględniaj tylko zaznaczone obszary (przy „Generuj”)' : 'Najpierw zaznacz obszary na mapie'}
          >
            <Icon name="poly" size={14} /> Zaznaczone{selCount ? ` · ${selCount}` : ''}
          </button>
          {areaDrawing ? (
            <button className="chip blue" aria-pressed="true" onClick={() => setAreaDrawing(false)} disabled={searchArea.length < 3}>
              <Icon name="pen" size={14} /> Rysuję obszar…
            </button>
          ) : areaDrawn ? (
            <button className="chip blue" aria-pressed="true" onClick={() => setAreaDrawing(true)} title="Narysuj od nowa">
              <Icon name="pen" size={14} /> Narysowany obszar
            </button>
          ) : (
            <button className="chip" onClick={() => setAreaDrawing(true)} title="Najlepsze miejsca na train i generowanie będą szukane tylko w tym obszarze">
              <Icon name="pen" size={14} /> Narysuj obszar
            </button>
          )}
        </div>
        {areaDrawing && (
          <div className="sec-row wrap">
            <span className="hint-i grow">Klikaj na mapie narożniki obszaru ({searchArea.length}).</span>
            <button className="btn pri sm" disabled={searchArea.length < 3} onClick={() => setAreaDrawing(false)}>
              Zakończ
            </button>
            <button className="btn ghost sm" onClick={clearSearchArea}>
              Anuluj
            </button>
          </div>
        )}
        {areaDrawn && (
          <div className="sec-row wrap">
            <span className="hint-i grow">Szukam tylko w narysowanym obszarze (niebieski).</span>
            <button className="btn sm" onClick={() => setAreaDrawing(true)}>
              Narysuj od nowa
            </button>
            <button className="btn ghost sm" onClick={clearSearchArea}>
              Usuń
            </button>
          </div>
        )}
        {!selCount && !areaDrawing && <div className="hint-i">Kliknij obszar na mapie, by go zaznaczyć; Ctrl+klik dodaje kolejne.</div>}
        <button className="sumbtn" onClick={() => setView('settings')}>
          <Icon name="sliders" size={18} />
          <span className="grow">
            <b>Drużyna i zasady</b>
            <span className="d">{rules}</span>
          </span>
          <span className="chev" aria-hidden="true">
            ›
          </span>
        </button>
        <div className="cta">
          <button className="btn pri big grow" disabled={optimizing} onClick={optimizeCircle}>
            {optimizing ? <span className="spin dark" aria-hidden="true" /> : <Icon name="bolt" />} {optimizing ? 'Szukam najlepszego miejsca…' : 'Generuj najlepszy train'}
          </button>
          <button
            className="btn big"
            disabled={optimizing}
            onClick={() => onOptimize(onlyView, useSel, 'route')}
            title={`Wyznacz trasę pulla z limitem ${params.detach} s`}
          >
            Trasa {params.detach} s
          </button>
        </div>
        {optResult?.none && <div className="hint-i">Brak mobów dla obecnych filtrów{onlyView ? ' w widocznym fragmencie mapy' : ''}.</div>}
      </section>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'places'} className={tab === 'places' ? 'on' : ''} onClick={() => setTab('places')}>
          Miejsca {places && <span className="cnt">{places.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'routes'} className={tab === 'routes' ? 'on' : ''} onClick={() => setTab('routes')}>
          Trasy pulla {routes && <span className="cnt">{routes.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'route'} className={tab === 'route' ? 'on' : ''} onClick={() => setTab('route')}>
          Moja trasa {hasRoute && <span className="cnt">{route.path.length} pkt</span>}
        </button>
        {stale && <Busy label="" />}
      </div>

      {tab === 'places' && (
        <section className="tab-body">
          <div className="hint">Koła o promieniu {fmt(params.radius)} z największą liczbą mobów dla obecnych filtrów. Kliknij, by pokazać.</div>
          {!places && <Skeleton label="Szukam najlepszych miejsc…" />}
          {places && !places.length && <div className="muted">Brak mobów dla tych filtrów.</div>}
          {places && (
            <ResultList
              items={places}
              stale={stale}
              onPick={onCluster}
              isActive={(c) => circle && c.cx === circle.cx && c.cy === circle.cy}
              sub={(c) => `${c.monsters[0]?.m.n} · Lv ${c.lvMin}–${c.lvMax} · ${c.areas.filter((a) => a.frac >= 0.5).length} obsz. · EXP ${k(c.xp)}`}
            />
          )}
        </section>
      )}
      {tab === 'routes' && (
        <section className="tab-body">
          <div className="hint">Szybkie trasy na {params.detach} s pulla dla obecnych filtrów. Kliknij, by wczytać do „Moja trasa”.</div>
          {!routes && <Skeleton label="Szukam najlepszych tras…" />}
          {routes && !routes.length && <div className="muted">Brak mobów dla tych filtrów.</div>}
          {routes && <ResultList items={routes} stale={stale} onPick={onSpot} isActive={() => false} sub={(s) => `Lv ${s.lvMin}–${s.lvMax} · EXP ${k(s.xp)}`} />}
        </section>
      )}
      {tab === 'route' && (
        <section className="tab-body">
          <div className="hint">
            Puller biegnie trasą: agresywne moby same idą za nim, pasywne musi uderzyć. Mob odpina się, jeśli biegnie za pullerem dłużej niż{' '}
            {params.detach} s od zebrania, więc w trainie zostaje tylko to, co zebrano w ostatnich {params.detach} s pulla. Poziom mobów ustawisz
            filtrem Lv.
          </div>
          <div className="sec-row">
            <button className={`btn grow ${drawing ? 'pri' : ''}`} onClick={() => setDrawing(!drawing)}>
              {drawing ? 'Zakończ rysowanie' : route.path.length ? 'Dodawaj punkty' : 'Rysuj trasę na mapie'}
            </button>
            <button className="btn" disabled={!route.path.length} onClick={() => setRoute((r) => ({ ...r, path: r.path.slice(0, -1) }))}>
              Cofnij
            </button>
            <button className="btn" disabled={!route.path.length} onClick={() => setRoute({ path: [], z: null })}>
              Wyczyść
            </button>
          </div>
          {drawing && <div className="hint">Klikaj na mapie kolejne punkty biegu pullera. Ostatni punkt = miejsce, gdzie magowie zbijają train.</div>}
          {floors.length > 1 && route.path.length > 0 && (
            <label className="sec-row">
              <span className="grow hint-i">Piętro / wysokość Z</span>
              <select className="csel" value={route.z ?? ''} onChange={(e) => setRoute((r) => ({ ...r, z: +e.target.value }))}>
                {floors.map((f) => (
                  <option key={f.z} value={f.z}>
                    Z {f.z} (~{r1(f.n)} mobów w pobliżu)
                  </option>
                ))}
              </select>
            </label>
          )}
          {evalRoute && <Summary ev={evalRoute} params={params} exclude={exclude} />}
        </section>
      )}
    </div>
  );
}

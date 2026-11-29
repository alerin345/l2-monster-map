import { useEffect, useMemo, useRef, useState } from 'react';
import { ATK_AOE, ATK_MAGIC, ATK_RANGED, KIND_LABEL, RESPAWN_HINT, fmt, levelColor, loadSkills, magicElements, respawnText } from './data.js';
import SpawnSum from './SpawnSum.jsx';
import { Icon } from './icons.jsx';

const PAGE = 200;
const KINDS = { n: 'Potwory', r: 'Raid Bossy', m: 'Miniony', q: 'Quest', c: 'NPC' };

function LvBadge({ lv }) {
  return (
    <span className="lv" style={{ background: levelColor(lv) }}>
      {lv}
    </span>
  );
}

function nearestLocation(locations, x, y) {
  let best = null;
  let bd = Infinity;
  for (const l of locations) {
    const d = (l.x - x) ** 2 + (l.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = l;
    }
  }
  return best && Math.sqrt(bd) < 25000 ? best.n : null;
}

// Run speed in brackets after a monster name.
export function Spd({ m, slow }) {
  if (!m.run) return null;
  return (
    <span className={`spd${slow ? ' slow' : ''}`} title="Speed (bieg)">
      {' '}
      ({m.run})
    </span>
  );
}

// Respawn time after a monster name: "⟳ 40–80 s".
export function Rsp({ m }) {
  if (!m.rs) return null;
  return (
    <span className="rsp" title={`Respawn: ${respawnText(m)}. ${RESPAWN_HINT}`}>
      {' '}
      ⟳ {respawnText(m)}
    </span>
  );
}

// How a monster attacks: melee / ranged (with range) / magic.
function attackLabel(m) {
  const out = [m.atk & ATK_RANGED ? `dystans (${m.rng})` : 'wręcz'];
  if (m.atk & ATK_MAGIC) out.push(`magia (${magicElements(m).join(', ')})`);
  return out.join(' + ');
}

function MonsterRow({ m, count, onClick, active }) {
  return (
    <li className={`row ${active ? 'active' : ''}`} onClick={onClick}>
      <LvBadge lv={m.lv} />
      <span className="name">
        {m.k === 'r' && <span className="raid-dot">☠ </span>}
        {m.n}
        <Spd m={m} />
        <Rsp m={m} />
        {m.t && <span className="title"> · {m.t}</span>}
        {m.k === 'q' && <span className="tag tag-q">Quest</span>}
        {m.k === 'c' && <span className="tag tag-c">NPC</span>}
        {m.atk & ATK_MAGIC ? <span className="tag tag-atk" title={`Bije magią: ${magicElements(m).join(', ')}`}>mag</span> : null}
        {m.atk & ATK_AOE ? <span className="tag tag-aoe" title="Ma czary obszarowe (AOE)">AOE</span> : null}
        {m.atk & ATK_RANGED ? <span className="tag tag-atk" title="Bije z dystansu">dyst</span> : null}
        {m.ag ? <span className="aggro" title="Agresywny">!</span> : null}
        {m.soc ? <span className="social" title={`Social: po uderzeniu pomagają mu inne potwory (zasięg ${m.soc})`}>!</span> : null}
      </span>
      <span className="count" title="Liczba jednocześnie respawnujących się sztuk">
        {fmt(count)}×
      </span>
    </li>
  );
}

function Skills({ m }) {
  const [dict, setDict] = useState(null);
  useEffect(() => {
    loadSkills().then(setDict);
  }, []);
  if (!m.sk?.length) return <div className="muted">Brak skilli w danych.</div>;
  const list = [];
  for (let i = 0; i < m.sk.length; i += 2) {
    const [id, lv] = [m.sk[i], m.sk[i + 1]];
    const [name, desc] = dict?.[`${id}:${lv}`] || [`Skill ${id}`, ''];
    list.push({ id, lv, name, desc });
  }
  return (
    <ul className="skills">
      {list.map((s) => (
        <li key={`${s.id}:${s.lv}`}>
          <div>
            <b>{s.name}</b> <span className="title">Lv {s.lv}</span>
          </div>
          {s.desc && <div className="desc">{s.desc}</div>}
        </li>
      ))}
    </ul>
  );
}

const skillCount = (m) => (m.sk?.length || 0) / 2;

// Monster details, shown in the card on the right of the map.
export function MonsterCard({ m, index, focusTerr, onClose, excluded, toggleExclude }) {
  const [tab, setTab] = useState('where');
  const areas = useMemo(
    () =>
      m.s.map((s, i) => ({
        s,
        t: m.terr[i],
        where: nearestLocation(index.locations, m.terr[i].cx, m.terr[i].cy),
      })),
    [m, index],
  );
  return (
    <>
      <div className="card-head">
        <div className="card-bar">
          <button className="btn ghost sm" onClick={onClose}>
            ‹ lista
          </button>
          <span className="grow" />
          {toggleExclude && (
            <button className="btn sm" onClick={() => toggleExclude(m)} title="Planer trainu nie liczy tego moba, a miejsca z nim zostają">
              {excluded ? 'Pulluj znów' : 'Nie pulluj'}
            </button>
          )}
          <button className="btn icon ghost" onClick={onClose} aria-label="Zamknij">
            <Icon name="x" />
          </button>
        </div>
        <h2 className="card-title">
          <LvBadge lv={m.lv} /> {m.k === 'r' && <span className="raid-dot">☠</span>} {m.n}
          <Spd m={m} />
        </h2>
        <div className="subtitle">
          {m.t ? `${m.t} · ` : ''}Typ: {KIND_LABEL[m.k]} · Rasa: {m.r.replace(/_/g, ' ')}
        </div>
        <div className="chips">
          <span className={`chip static ${m.ag ? 'red' : ''}`}>{m.ag ? 'Agresywny' : 'Pasywny'}</span>
          <span className={`chip static ${m.soc ? 'orange' : ''}`} title="Po uderzeniu pomagają mu inne potwory z jego grupy w tym zasięgu">
            Social: {m.soc ? `tak (zasięg ${m.soc})` : 'nie'}
          </span>
        </div>
        <div className="attack">
          <span className="muted-i">Atak:</span> {attackLabel(m)}
          {m.atk & ATK_AOE ? <b className="aoe"> w tym AOE</b> : null}
        </div>
        <div className="kpis">
          <div>
            <span>HP</span>
            {fmt(m.hp)}
          </div>
          <div>
            <span>EXP / SP</span>
            {fmt(m.xp)} / {fmt(m.sp)}
          </div>
          <div>
            <span>Bieg / chód</span>
            {m.run} / {m.walk}
          </div>
          <div title={RESPAWN_HINT}>
            <span>Czas respawnu</span>
            {respawnText(m) || 'brak danych'}
          </div>
          <div>
            <span>Respawnów łącznie</span>
            {fmt(m.total)}
          </div>
          <div>
            <span>Obszarów spawnu</span>
            {m.s.length}
          </div>
        </div>
      </div>
      <div className="card-body">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'where'} className={tab === 'where' ? 'on' : ''} onClick={() => setTab('where')}>
            Gdzie ({m.s.length})
          </button>
          <button role="tab" aria-selected={tab === 'skills'} className={tab === 'skills' ? 'on' : ''} onClick={() => setTab('skills')}>
            Skille ({skillCount(m)})
          </button>
        </div>
        {tab === 'skills' ? (
          <Skills m={m} />
        ) : (
          <ul className="areas">
            {areas.map(({ s, t, where }, i) => (
              <li key={i} onClick={() => focusTerr([t])}>
                <span className="count">{s.c}×</span>
                <span className="name">
                  {where || 'Obszar ' + (i + 1)}
                  <span className="title">
                    {' '}
                    ({Math.round(t.cx)}, {Math.round(t.cy)}){!t.poly && s.p.length ? ' · stały punkt' : ''}
                    {t.poly && s.p.length ? ` · ${s.p.length} możliwe punkty` : ''}
                  </span>
                </span>
                <span className="go">pokaż →</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// Active filters as removable chips.
function activeFilters(f, defaults, outrunMax, set) {
  const out = [];
  if (f.minLv !== defaults.minLv || f.maxLv !== defaults.maxLv)
    out.push({ k: 'lv', label: `Lv ${f.minLv}–${f.maxLv}`, off: () => set({ minLv: defaults.minLv, maxLv: defaults.maxLv }) });
  if (f.minSpd !== defaults.minSpd || f.maxSpd !== defaults.maxSpd)
    out.push({ k: 'spd', label: `Speed ${f.minSpd}–${f.maxSpd}`, off: () => set({ minSpd: defaults.minSpd, maxSpd: defaults.maxSpd }) });
  const kinds = Object.keys(KINDS).filter((k) => f.kinds[k]);
  if (Object.keys(KINDS).some((k) => !!f.kinds[k] !== !!defaults.kinds[k]))
    out.push({ k: 'kinds', label: kinds.length ? kinds.map((k) => KINDS[k]).join(', ') : 'Żaden typ', off: () => set({ kinds: defaults.kinds }) });
  if (f.aggroOnly) out.push({ k: 'ag', label: 'Tylko agresywne', off: () => set({ aggroOnly: false }) });
  if (f.noMagic) out.push({ k: 'mag', label: 'Bez magów', off: () => set({ noMagic: false }) });
  if (f.noRanged) out.push({ k: 'rng', label: 'Bez dystansu', off: () => set({ noRanged: false }) });
  if (f.outrunOnly) out.push({ k: 'out', label: `Odbiegnie (≤ ${outrunMax})`, off: () => set({ outrunOnly: false }) });
  return out;
}

function Toggle({ checked, onChange, children, hint, title, disabled }) {
  return (
    <label className={`tg${disabled ? ' off' : ''}`} title={title}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {children}
        {hint && <span className="d">{hint}</span>}
      </span>
    </label>
  );
}
export { Toggle };

function FiltersPopover({ filters, set, outrunMax, reset, close, matches }) {
  return (
    <div className="pop filters-pop" role="dialog" aria-label="Filtry potworów">
      <div className="pop-head">
        <b>Filtry potworów</b>
        <span className="grow" />
        <button className="btn ghost sm" onClick={reset}>
          Reset
        </button>
        <button className="btn icon ghost" onClick={close} aria-label="Zamknij filtry">
          <Icon name="x" />
        </button>
      </div>
      <div className="pop-body">
        <div className="grp">
          <span className="lab">Poziom i speed</span>
          <div className="rng">
            <span>Lv</span>
            <input type="number" min="1" max="99" aria-label="Lv od" value={filters.minLv} onChange={(e) => set({ minLv: +e.target.value || 1 })} />
            –
            <input type="number" min="1" max="99" aria-label="Lv do" value={filters.maxLv} onChange={(e) => set({ maxLv: +e.target.value || 99 })} />
          </div>
          <div className="rng" title="Prędkość biegu potworów">
            <span>Speed</span>
            <input type="number" min="0" max="999" aria-label="Speed od" value={filters.minSpd} onChange={(e) => set({ minSpd: Math.max(0, +e.target.value || 0) })} />
            –
            <input type="number" min="0" max="999" aria-label="Speed do" value={filters.maxSpd} onChange={(e) => set({ maxSpd: +e.target.value || 999 })} />
          </div>
        </div>
        <div className="grp">
          <span className="lab">Typ</span>
          <div className="chips">
            {Object.entries(KINDS).map(([k, label]) => (
              <button
                key={k}
                className={`chip ${filters.kinds[k] ? 'on' : ''}`}
                aria-pressed={!!filters.kinds[k]}
                onClick={() => set({ kinds: { ...filters.kinds, [k]: !filters.kinds[k] } })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="grp">
          <span className="lab">Zachowanie</span>
          <Toggle checked={filters.aggroOnly} onChange={(v) => set({ aggroOnly: v })}>
            Tylko agresywne
          </Toggle>
          <Toggle checked={filters.noMagic} onChange={(v) => set({ noMagic: v })} hint="Wind Strike, Aura Burn, HP Drain…" title="Ukrywa potwory, które rzucają ofensywne czary">
            Bez bijących magią
          </Toggle>
          <Toggle checked={filters.noRanged} onChange={(v) => set({ noRanged: v })} title="Ukrywa łuczników i inne potwory atakujące z dystansu">
            Bez bijących z dystansu
          </Toggle>
          <Toggle
            checked={filters.outrunOnly}
            onChange={(v) => set({ outrunOnly: v })}
            hint="prędkość pullera minus wymagana przewaga (ustawienia planera)"
            title="Tylko potwory, od których puller ucieknie"
          >
            Puller je odbiegnie (speed ≤ {outrunMax})
          </Toggle>
        </div>
      </div>
      <div className="pop-foot">{matches}</div>
    </div>
  );
}

export default function Sidebar(props) {
  const { chronicles, chronicleId, setChronicleId, index, error, retry, filters, defaults, outrunMax, setFilters, resetFilters, pass } = props;
  const { selected, selectMonster, query, queryRows, clearQuery, mode, trainPanel, filtersOpen, setFiltersOpen, closePanel } = props;
  const [sort, setSort] = useState('lv');
  const [limit, setLimit] = useState(PAGE);
  const filtRef = useRef(null);

  const list = useMemo(() => {
    if (!index) return [];
    const l = index.monsters.filter(pass);
    if (sort === 'name') l.sort((a, b) => a.n.localeCompare(b.n));
    else if (sort === 'count') l.sort((a, b) => b.total - a.total);
    else l.sort((a, b) => a.lv - b.lv || a.n.localeCompare(b.n));
    return l;
  }, [index, pass, sort]);

  const totals = useMemo(() => list.reduce((s, m) => s + m.total, 0), [list]);
  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setLimit(PAGE);
  };
  const chips = activeFilters(filters, defaults, outrunMax, set);

  // the filters popover closes on Escape and on a click outside it
  useEffect(() => {
    if (!filtersOpen) return;
    const onKey = (e) => e.key === 'Escape' && setFiltersOpen(false);
    const onDown = (e) => {
      if (filtRef.current && !filtRef.current.contains(e.target) && !e.target.closest('[data-filters-btn]')) setFiltersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [filtersOpen, setFiltersOpen]);

  return (
    <aside className="sidebar">
      <header>
        <div className="head-row">
          <h1>{mode === 'train' ? 'Planer trainu' : 'Potwory'}</h1>
          <select id="chron-select" className="csel" value={chronicleId} onChange={(e) => setChronicleId(e.target.value)} aria-label="Kronika">
            {chronicles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="btn icon ghost close-mobile" onClick={closePanel} aria-label="Zamknij panel i pokaż mapę">
            <Icon name="x" />
          </button>
        </div>
        <div className="head-row">
          <label className="search">
            <Icon name="search" />
            <input type="search" placeholder="Szukaj potwora…" aria-label="Szukaj potwora" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
          </label>
          <button
            className={`btn ${filtersOpen ? 'on' : ''}`}
            data-filters-btn
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <Icon name="filter" /> Filtry {chips.length > 0 && <span className="num">{chips.length}</span>}
          </button>
        </div>
        {chips.length > 0 && (
          <div className="chips">
            {chips.map((c) => (
              <button key={c.k} className="chip on" onClick={c.off} title="Kliknij, by wyłączyć ten filtr">
                {c.label} <span className="x" aria-hidden="true">✕</span>
              </button>
            ))}
            {chips.length > 1 && (
              <button className="btn ghost sm" onClick={resetFilters}>
                Wyczyść
              </button>
            )}
          </div>
        )}
        {filtersOpen && (
          <div ref={filtRef}>
            <FiltersPopover
              filters={filters}
              set={set}
              outrunMax={outrunMax}
              reset={resetFilters}
              close={() => setFiltersOpen(false)}
              matches={index ? `Pasuje ${fmt(list.length)} rodzajów, ${fmt(totals)} respawnów` : 'Wczytywanie…'}
            />
          </div>
        )}
      </header>
      <div className="content">
        {error && (
          <div className="note err">
            <span>Nie udało się wczytać danych: {error}</span>
            <button className="btn sm" onClick={retry}>
              Spróbuj ponownie
            </button>
          </div>
        )}
        {!index && !error && (
          <div className="loading-skel">
            <div className="muted">Wczytywanie…</div>
            <div className="skel" style={{ width: '80%' }} />
            <div className="skel" style={{ width: '60%' }} />
          </div>
        )}
        {mode === 'train' && trainPanel}
        {mode === 'mobs' && index && query && (
          <div className="query">
            <button className="btn ghost sm back" onClick={clearQuery}>
              ‹ lista potworów
            </button>
            <h2>{query.title}</h2>
            {query.lv && <div className="subtitle">Poziom strefy: {query.lv}</div>}
            {queryRows.length ? (
              <>
                <div className="muted">
                  Respawnuje się tu {queryRows.length} rodzajów potworów, {fmt(queryRows.reduce((s, r) => s + r.count, 0))} sztuk naraz.
                </div>
                <ul className="list">
                  {queryRows.map((r) => (
                    <MonsterRow key={r.m.id} m={r.m} count={r.count} active={r.m.id === selected} onClick={() => selectMonster(r.m.id, false)} />
                  ))}
                </ul>
                <SpawnSum rows={queryRows} />
              </>
            ) : (
              <div className="muted">Brak spawnów (pasujących do filtrów) w tym miejscu. Kliknij w kolorowy obszar.</div>
            )}
          </div>
        )}
        {mode === 'mobs' && index && !query && (
          <>
            <div className="summary">
              <span>
                <b>{fmt(list.length)}</b> rodzajów · {fmt(totals)} respawnów
              </span>
              <select className="csel" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sortowanie">
                <option value="lv">wg poziomu</option>
                <option value="name">wg nazwy</option>
                <option value="count">wg liczby</option>
              </select>
            </div>
            <div className="hint">Kliknij obszar na mapie, by zobaczyć co i ile się tam respawnuje.</div>
            <ul className="list">
              {list.slice(0, limit).map((x) => (
                <MonsterRow key={x.id} m={x} count={x.total} active={x.id === selected} onClick={() => selectMonster(x.id)} />
              ))}
            </ul>
            {list.length > limit && (
              <button className="btn more" onClick={() => setLimit((l) => l + PAGE)}>
                Pokaż więcej ({fmt(list.length - limit)})
              </button>
            )}
          </>
        )}
      </div>
      <footer>Projekt fanowski, niezwiązany z NCSoft.</footer>
    </aside>
  );
}

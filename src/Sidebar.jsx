import { useEffect, useMemo, useState } from 'react';
import { ATK_AOE, ATK_MAGIC, ATK_RANGED, KIND_LABEL, fmt, levelColor, loadSkills, magicElements } from './data.js';
import SpawnSum from './SpawnSum.jsx';

const PAGE = 200;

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

// How a monster attacks: melee / ranged (with range) / magic.
function attackLabel(m) {
  const out = [m.atk & ATK_RANGED ? `dystans (${m.rng})` : 'wręcz'];
  if (m.atk & ATK_MAGIC) out.push(`magia (${magicElements(m).join(', ')})${m.atk & ATK_AOE ? ', w tym AOE' : ''}`);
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
  if (!m.sk?.length) return null;
  const list = [];
  for (let i = 0; i < m.sk.length; i += 2) {
    const [id, lv] = [m.sk[i], m.sk[i + 1]];
    const [name, desc] = dict?.[`${id}:${lv}`] || [`Skill ${id}`, ''];
    list.push({ id, lv, name, desc });
  }
  return (
    <>
      <h3>Skille ({list.length})</h3>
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
    </>
  );
}

function MonsterDetails({ m, index, focusTerr, back }) {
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
    <div className="details">
      <button className="link" onClick={back}>
        ← lista potworów
      </button>
      <h2>
        <LvBadge lv={m.lv} /> {m.n}
        <Spd m={m} />
      </h2>
      {m.t && <div className="subtitle">{m.t}</div>}
      <div className="stats">
        <div>
          <span>Typ</span>
          {KIND_LABEL[m.k]}
        </div>
        <div>
          <span>Rasa</span>
          {m.r.replace(/_/g, ' ')}
        </div>
        <div>
          <span>Agresywny</span>
          {m.ag ? 'tak' : 'nie'}
        </div>
        <div title="Po uderzeniu pomagają mu inne potwory z jego grupy w tym zasięgu">
          <span>Social</span>
          {m.soc ? `tak (zasięg ${m.soc})` : 'nie'}
        </div>
        <div>
          <span>HP</span>
          {fmt(m.hp)}
        </div>
        <div>
          <span>EXP</span>
          {fmt(m.xp)}
        </div>
        <div>
          <span>SP</span>
          {fmt(m.sp)}
        </div>
        <div>
          <span>Atak</span>
          {attackLabel(m)}
        </div>
        <div>
          <span>Speed (bieg / chód)</span>
          {m.run} / {m.walk}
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
      <Skills m={m} />
      <h3>Gdzie i ile się respawnuje</h3>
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
    </div>
  );
}

export default function Sidebar(props) {
  const {
    chronicles,
    chronicleId,
    setChronicleId,
    index,
    error,
    filters,
    outrunMax,
    setFilters,
    resetFilters,
    pass,
    selected,
    selectMonster,
    query,
    queryRows,
    clearQuery,
    focusTerr,
    togglePanel,
    mode,
    setMode,
    trainPanel,
  } = props;
  const [sort, setSort] = useState('lv');
  const [limit, setLimit] = useState(PAGE);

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
  const m = selected && index?.byId.get(selected);

  return (
    <aside className="sidebar">
      <header>
        <div className="brand">
          <h1>L2 Monster Map</h1>
          <button className="close-mobile" onClick={togglePanel} aria-label="Ukryj panel">
            ✕
          </button>
        </div>
        <select value={chronicleId} onChange={(e) => setChronicleId(e.target.value)} aria-label="Kronika">
          {chronicles.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={mode === 'mobs'} className={mode === 'mobs' ? 'on' : ''} onClick={() => setMode('mobs')}>
            Potwory
          </button>
          <button role="tab" aria-selected={mode === 'train'} className={mode === 'train' ? 'on' : ''} onClick={() => setMode('train')}>
            Planer trainu
          </button>
        </div>
        <div className="filters">
          <input
            type="search"
            placeholder="Szukaj potwora…"
            value={filters.q}
            onChange={(e) => set({ q: e.target.value })}
          />
          <div className="lvl">
            Lv
            <input
              type="number"
              min="1"
              max="99"
              value={filters.minLv}
              onChange={(e) => set({ minLv: +e.target.value || 1 })}
            />
            –
            <input
              type="number"
              min="1"
              max="99"
              value={filters.maxLv}
              onChange={(e) => set({ maxLv: +e.target.value || 99 })}
            />
            <button className="link" onClick={resetFilters}>
              reset
            </button>
          </div>
          <div className="lvl" title="Prędkość biegu potworów">
            Speed
            <input type="number" min="0" max="999" value={filters.minSpd} onChange={(e) => set({ minSpd: Math.max(0, +e.target.value || 0) })} />
            –
            <input type="number" min="0" max="999" value={filters.maxSpd} onChange={(e) => set({ maxSpd: +e.target.value || 999 })} />
          </div>
          <div className="checks">
            {Object.entries({ n: 'Potwory', r: 'Raid Bossy', m: 'Miniony', q: 'Quest Monstery', c: 'NPC' }).map(([k, label]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={filters.kinds[k]}
                  onChange={(e) => set({ kinds: { ...filters.kinds, [k]: e.target.checked } })}
                />
                {label}
              </label>
            ))}
            <label>
              <input type="checkbox" checked={filters.aggroOnly} onChange={(e) => set({ aggroOnly: e.target.checked })} />
              Tylko agresywne
            </label>
            <label title="Ukrywa potwory, które rzucają ofensywne czary (Wind Strike, Aura Burn, HP Drain…)">
              <input type="checkbox" checked={!!filters.noMagic} onChange={(e) => set({ noMagic: e.target.checked })} />
              Bez bijących magią
            </label>
            <label title="Ukrywa łuczników i inne potwory atakujące z dystansu">
              <input type="checkbox" checked={!!filters.noRanged} onChange={(e) => set({ noRanged: e.target.checked })} />
              Bez bijących z dystansu
            </label>
            <label title={`Tylko potwory, od których puller ucieknie: speed biegu najwyżej ${outrunMax} (prędkość pullera minus wymagana przewaga, ustawienia w Planerze trainu)`}>
              <input type="checkbox" checked={!!filters.outrunOnly} onChange={(e) => set({ outrunOnly: e.target.checked })} />
              Puller je odbiegnie (speed ≤ {outrunMax})
            </label>
          </div>
        </div>
      </header>

      <div className="content">
        {error && <div className="error">Nie udało się wczytać danych: {error}</div>}
        {!index && !error && <div className="muted">Wczytywanie…</div>}

        {mode === 'train' && trainPanel}

        {mode === 'mobs' && index && m && (
          <MonsterDetails m={m} index={index} focusTerr={focusTerr} back={() => selectMonster(null)} />
        )}

        {mode === 'mobs' && index && !m && query && (
          <div className="query">
            <button className="link" onClick={clearQuery}>
              ← lista potworów
            </button>
            <h2>{query.title}</h2>
            {query.lv && <div className="subtitle">Poziom strefy: {query.lv}</div>}
            {queryRows.length ? (
              <>
                <div className="muted">
                  Respawnuje się tu {queryRows.length} rodzajów potworów,{' '}
                  {fmt(queryRows.reduce((s, r) => s + r.count, 0))} sztuk naraz.
                </div>
                <ul className="list">
                  {queryRows.map((r) => (
                    <MonsterRow key={r.m.id} m={r.m} count={r.count} onClick={() => selectMonster(r.m.id, false)} />
                  ))}
                </ul>
                <SpawnSum rows={queryRows} />
              </>
            ) : (
              <div className="muted">Brak spawnów (pasujących do filtrów) w tym miejscu. Kliknij w kolorowy obszar.</div>
            )}
          </div>
        )}

        {mode === 'mobs' && index && !m && !query && (
          <>
            <div className="summary">
              <span>
                {fmt(list.length)} rodzajów · {fmt(totals)} respawnów
              </span>
              <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sortowanie">
                <option value="lv">wg poziomu</option>
                <option value="name">wg nazwy</option>
                <option value="count">wg liczby</option>
              </select>
            </div>
            <div className="hint">Kliknij obszar na mapie, by zobaczyć co i ile się tam respawnuje.</div>
            <ul className="list">
              {list.slice(0, limit).map((x) => (
                <MonsterRow key={x.id} m={x} count={x.total} onClick={() => selectMonster(x.id)} />
              ))}
            </ul>
            {list.length > limit && (
              <button className="more" onClick={() => setLimit((l) => l + PAGE)}>
                Pokaż więcej ({fmt(list.length - limit)})
              </button>
            )}
          </>
        )}
      </div>
      <footer>
        Projekt fanowski, niezwiązany z NCSoft.
      </footer>
    </aside>
  );
}

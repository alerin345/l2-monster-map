import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import { fmt, loadTeleports } from './data.js';
import { nearestLocationName } from './train.js';

const CASTLES = { 1: 'Gludio', 2: 'Dion', 3: 'Giran', 4: 'Oren', 5: 'Aden', 6: 'Innadril', 7: 'Goddard', 8: 'Rune', 9: 'Schuttgart' };

// Fee with the castle tax (tax in %, 0 = no tax).
export const withTax = (a, tax) => Math.round(a * (1 + tax / 100));
const price = (a, tax) => (a ? `${fmt(withTax(a, tax))} a` : 'za darmo');

// Gatekeepers of the chronicle with the place they stand in.
function gatekeepers(raw, locations) {
  return raw.map(([id, n, x, y, z, tp, nb]) => ({
    id,
    n,
    x,
    y,
    z,
    place: (locations && nearestLocationName(locations, x, y)) || n,
    tp: tp.map(([d, dx, dy, dz, a, c]) => ({ d, x: dx, y: dy, z: dz, a, c, ld: d.toLowerCase() })).sort((p, q) => p.a - q.a || p.d.localeCompare(q.d)),
    nb: nb.map(([d, dx, dy, dz, a, tok, item]) => ({ d, x: dx, y: dy, z: dz, a, tok, item, ld: d.toLowerCase() })).sort((p, q) => p.d.localeCompare(q.d)),
  }));
}

function Hl({ text, needle }) {
  if (!needle) return text;
  const i = text.toLowerCase().indexOf(needle);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + needle.length)}</mark>
      {text.slice(i + needle.length)}
    </>
  );
}

// Modal with the gatekeepers of the chosen chronicle, their destinations and fees.
// center: [x, y] of the visible map, picks the nearest gatekeeper at the start.
// onShow(gatekeeper, destination): show the teleport on the map; destination.fee is the fee with tax.
// tax: castle tax in % added to adena fees.
export default function TeleportsModal({ chronicle, index, center, tax, setTax, onShow, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [nobleOn, setNoble] = useState(false);
  const [sel, setSel] = useState(null);
  const searchRef = useRef(null);

  useEffect(() => {
    let alive = true;
    loadTeleports()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const entry = data?.chronicles[chronicle.id];
  const gks = useMemo(() => {
    if (!entry) return [];
    return gatekeepers(entry.npcs, index?.locations).sort((a, b) => a.place.localeCompare(b.place) || a.n.localeCompare(b.n));
  }, [entry, index]);

  // Noblesse came with the Olympiad in C3: older chronicles have no Noblesse teleports
  const hasNoble = gks.some((g) => g.nb.length);
  const noble = nobleOn && hasNoble;
  const needle = q.trim().toLowerCase();
  // Gatekeepers that match the search: by place or name, or by one of their destinations.
  const rows = useMemo(
    () =>
      gks
        .map((g) => {
          const self = !needle || g.place.toLowerCase().includes(needle) || g.n.toLowerCase().includes(needle);
          const hits = needle ? [...g.tp, ...(noble ? g.nb : [])].filter((t) => t.ld.includes(needle)) : [];
          return { g, self, hit: hits.length ? hits.reduce((b, t) => (t.a < b.a ? t : b)) : null };
        })
        .filter((r) => r.self || r.hit),
    [gks, needle, noble],
  );

  // Selection: kept while visible, otherwise the gatekeeper nearest to the map centre.
  const current = rows.find((r) => r.g.id === sel)?.g || pickNearest(rows, center);

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop modal tp-modal" role="dialog" aria-modal="true" aria-label={`Teleporty: ${chronicle.name}`}>
        <div className="pop-head">
          <Icon name="portal" />
          <b className="grow">
            Teleporty <span className="tp-chron">· {chronicle.name}</span>
          </b>
          <button className="btn icon ghost" onClick={onClose} aria-label="Zamknij teleporty">
            <Icon name="x" />
          </button>
        </div>
        <div className="tp-tools">
          <label className="search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Szukaj miasta, gatekeepera lub celu…"
              aria-label="Szukaj teleportu"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          <label className="tp-tax" title="Podatek zamku doliczany do ceny teleportu (ustawia go lord zamku)">
            <span>Podatek</span>
            <input
              className="csel"
              type="number"
              min="0"
              max="100"
              step="1"
              value={tax}
              onChange={(e) => setTax(Math.min(100, Math.max(0, Math.round(+e.target.value) || 0)))}
              aria-label="Podatek zamku w procentach"
            />
            <span>%</span>
          </label>
          <label
            className={`tg ${hasNoble || !data ? '' : 'off'}`}
            title={hasNoble || !data ? 'Dodatkowe teleporty tylko dla postaci z Noblesse' : `W ${chronicle.name.split(':')[0]} nie ma jeszcze Noblesse (od C3, razem z Olimpiadą)`}
          >
            <input type="checkbox" checked={noble} disabled={!hasNoble} onChange={(e) => setNoble(e.target.checked)} />
            <span>Noblesse</span>
          </label>
        </div>
        {entry && !entry.exact && (
          <div className="tp-note">
            <Icon name="warn" size={14} />
            <span>
              Brak osobnych danych dla tej kroniki: lista i ceny z <b>{entry.src}</b>, bez miejsc, których jeszcze nie ma w {chronicle.name.split(':')[0]}.
            </span>
          </div>
        )}
        <div className="tp-body">
          {error ? (
            <div className="tp-empty">Nie udało się wczytać teleportów ({error}).</div>
          ) : !data ? (
            <div className="tp-empty">
              <span className="spin" aria-hidden="true" /> Wczytywanie…
            </div>
          ) : !rows.length ? (
            <div className="tp-empty">Brak wyników dla „{q}”.</div>
          ) : (
            <>
              <ul className="tp-list" aria-label="Gatekeeperzy">
                {rows.map(({ g, hit }) => (
                  <li key={g.id}>
                    <button className={`tp-gk ${current === g ? 'on' : ''}`} aria-current={current === g ? 'true' : undefined} onClick={() => setSel(g.id)}>
                      <span className="grow">
                        <Hl text={g.place} needle={needle} />
                        <span className="d">
                          <Hl text={g.n} needle={needle} /> · {g.tp.length} {g.tp.length === 1 ? 'cel' : g.tp.length < 5 ? 'cele' : 'celów'}
                        </span>
                      </span>
                      {hit && (
                        <span className="tp-hit" title={`${hit.d}: ${price(hit.a, tax)}`}>
                          {price(hit.a, tax)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {current && <Destinations g={current} noble={noble} needle={needle} items={data.items} tax={tax} onShow={(g, t) => onShow(g, t && { ...t, fee: withTax(t.a, tax) })} />}
            </>
          )}
        </div>
        <div className="pop-foot">
          Ceny w adenach z podatkiem zamku <b>{tax}%</b> ({tax ? `cena bazowa z danych L2J + ${tax}%` : 'cena bazowa z danych L2J'}). Do miasta, którego zamek jest oblegany (⚔), nie można się teleportować. Serwery często zmieniają ceny: darmowe teleporty do
          określonego poziomu, zniżki w wybrane godziny.
        </div>
      </div>
    </div>
  );
}

function pickNearest(rows, center) {
  if (!rows.length) return null;
  if (!center) return rows[0].g;
  let best = rows[0].g;
  let bd = Infinity;
  for (const { g } of rows) {
    const d = (g.x - center[0]) ** 2 + (g.y - center[1]) ** 2;
    if (d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

function Destinations({ g, noble, needle, items, tax, onShow }) {
  return (
    <section className="tp-dest" aria-label={`Teleporty: ${g.place}`}>
      <div className="tp-dest-head">
        <span className="grow">
          <b>{g.place}</b>
          <span className="d">Gatekeeper {g.n}</span>
        </span>
        <button className="btn sm ghost" onClick={() => onShow(g, null)} title="Pokaż gatekeepera na mapie">
          <Icon name="pin" size={14} /> Na mapie
        </button>
      </div>
      {g.tp.length > 0 && (
        <table className="tp-table">
          <thead>
            <tr>
              <th>Cel</th>
              <th className="right">Koszt</th>
              <th aria-label="Mapa" />
            </tr>
          </thead>
          <tbody>
            {g.tp.map((t) => (
              <tr key={t.d + t.a} className={needle && t.ld.includes(needle) ? 'hit' : ''}>
                <td>
                  <Hl text={t.d} needle={needle} />
                  {t.c > 0 && CASTLES[t.c] && (
                    <span className="tp-castle" title={`Niedostępne podczas oblężenia zamku ${CASTLES[t.c]}`}>
                      ⚔
                    </span>
                  )}
                </td>
                <td className={`right tp-price ${t.a ? '' : 'free'}`}>{price(t.a, tax)}</td>
                <td className="right">
                  <button className="btn icon ghost tp-go" onClick={() => onShow(g, t)} title={`Pokaż na mapie: ${t.d}`} aria-label={`Pokaż na mapie: ${t.d}`}>
                    <Icon name="pin" size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {noble &&
        (g.nb.length ? (
          <table className="tp-table">
            <thead>
              <tr>
                <th>Noblesse</th>
                <th className="right">Adena</th>
                <th className="right">lub</th>
                <th aria-label="Mapa" />
              </tr>
            </thead>
            <tbody>
              {g.nb.map((t) => (
                <tr key={t.d} className={needle && t.ld.includes(needle) ? 'hit' : ''}>
                  <td>
                    <Hl text={t.d} needle={needle} />
                  </td>
                  <td className="right tp-price">{t.a ? `${fmt(withTax(t.a, tax))} a` : '—'}</td>
                  <td className="right tp-tok">{t.tok ? `${t.tok}× ${items[t.item] || 'przepustka'}` : '—'}</td>
                  <td className="right">
                    <button className="btn icon ghost tp-go" onClick={() => onShow(g, t)} title={`Pokaż na mapie: ${t.d}`} aria-label={`Pokaż na mapie: ${t.d}`}>
                      <Icon name="pin" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="tp-empty sm">Ten gatekeeper nie ma teleportów dla Noblesse.</p>
        ))}
    </section>
  );
}

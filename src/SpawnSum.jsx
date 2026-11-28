import { fmt } from './data.js';

const big = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' mln' : n >= 1e4 ? Math.round(n / 1e3) + ' tys.' : fmt(Math.round(n)));

// Totals for a list of { m, count } rows: how many monsters respawn at once and what
// killing all of them is worth.
export default function SpawnSum({ rows }) {
  if (!rows?.length) return null;
  let count = 0;
  let xp = 0;
  let sp = 0;
  let hp = 0;
  let aggro = 0;
  let lvMin = Infinity;
  let lvMax = 0;
  for (const { m, count: c } of rows) {
    count += c;
    xp += c * m.xp;
    sp += c * m.sp;
    hp += c * m.hp;
    if (m.ag) aggro += c;
    lvMin = Math.min(lvMin, m.lv);
    lvMax = Math.max(lvMax, m.lv);
  }
  return (
    <div className="spawn-sum">
      <div className="sum-head">
        <span>Suma</span>
        <b>{fmt(Math.round(count))} szt.</b>
      </div>
      <div className="sum-grid">
        <div>
          <span>Rodzajów</span>
          {rows.length}
        </div>
        <div>
          <span>Poziomy</span>
          {lvMin === lvMax ? lvMin : `${lvMin}–${lvMax}`}
        </div>
        <div>
          <span>Agresywnych</span>
          {fmt(Math.round(aggro))} / {fmt(Math.round(count))}
        </div>
        <div>
          <span>EXP</span>
          {big(xp)}
        </div>
        <div>
          <span>SP</span>
          {big(sp)}
        </div>
        <div>
          <span>HP</span>
          {big(hp)}
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';

// The page's side of the train planner worker (planner.worker.js).
// `state`: everything the planner works from (null while the planner is closed or the data is
// loading). Returns the latest results ({ part: { value, for } }), whether they still lag
// behind the state, and optimize(request) -> Promise of the best train (or null).

// Puts the page's monster objects back into a result.
function hydrate(r, index) {
  if (!r || !r.monsters) return r;
  const monsters = [];
  for (const a of r.monsters) {
    const m = index.byId.get(a.id);
    if (m) monsters.push({ m, count: a.count });
  }
  return { ...r, monsters };
}

const LISTS = new Set(['clusters', 'spots']);
const ONE = new Set(['evalCircle', 'evalRoute']);

export function usePlanner(index, chronicleId, state) {
  const workerRef = useRef(null);
  const ctxRef = useRef({});
  ctxRef.current = { index, chronicleId };
  const pending = useRef(new Map()); // optimize id -> resolve
  const [parts, setParts] = useState({});
  const [sent, setSent] = useState(0);
  const [done, setDone] = useState(0);
  const [error, setError] = useState(null);

  const worker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const w = new Worker(new URL('./planner.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const d = e.data;
      const { index: ix, chronicleId: cid } = ctxRef.current;
      if (d.type === 'part') {
        if (d.chron !== cid || !ix) return;
        let value = d.value;
        if (LISTS.has(d.part)) value = value.map((r) => hydrate(r, ix));
        else if (ONE.has(d.part)) value = hydrate(value, ix);
        setParts((p) => ({ ...p, [d.part]: { value, for: d.for } }));
      } else if (d.type === 'done') {
        setDone(d.ver);
        setError(null);
      } else if (d.type === 'opt') {
        const resolve = pending.current.get(d.id);
        pending.current.delete(d.id);
        const best = d.best && ix ? hydrate(d.best, ix) : null;
        resolve?.(best);
      } else if (d.type === 'error') {
        setError(d.message);
        setDone(Infinity);
      }
    };
    w.onerror = (e) => {
      setError(e.message || 'błąd planera');
      setDone(Infinity);
    };
    workerRef.current = w;
    return w;
  }, []);

  // a different chronicle: the old results do not apply
  useEffect(() => setParts({}), [chronicleId]);

  const verRef = useRef(0);
  useEffect(() => {
    if (!state) return;
    const ver = ++verRef.current;
    setSent(ver);
    worker().postMessage({ type: 'state', ver, s: state });
  }, [state, worker]);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    },
    [],
  );

  const optimize = useCallback(
    (req) =>
      new Promise((resolve) => {
        const id = ++verRef.current;
        pending.current.set(id, resolve);
        worker().postMessage({ type: 'optimize', id, ...req });
      }),
    [worker],
  );

  const stale = !!state && done < sent;
  return { parts, stale, optimize, error };
}

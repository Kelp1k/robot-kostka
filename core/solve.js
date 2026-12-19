// Rozwiązania kostki (algorytm dwufazowy, biblioteka cubejs) + wybór najszybszego dla maszyny.
import Cube from '../vendor/cubejs.js';
import { SOLVED, FACES, rotateWhole, validate } from './cube.js';
import { plan } from './planner.js';
import { DEFAULT_TIMING } from './timing.js';

let ready = false;
/** Buduje tablice algorytmu (kilka sekund). Wywołać raz. */
export async function initSolver() { if (!ready) { Cube.initSolver(); ready = true; } }

// 24 obroty całej kostki
const ORIENTATIONS = [];
for (const pre of [['x', 0], ['x', 1], ['x', 2], ['x', 3], ['z', 1], ['z', 3]])
  for (let q = 0; q < 4; q++) ORIENTATIONS.push([pre, ['y', q]]);

/**
 * Kilka różnych rozwiązań tego samego układu: rozwiązujemy kostkę obróconą
 * na 24 sposoby i tłumaczymy ruchy z powrotem na ścianki oryginału.
 */
export function candidates(state, max = 12) {
  if (!ready) throw new Error('Najpierw initSolver()');
  const v = validate(state);
  if (!v.ok) throw new Error('Układ niemożliwy do ułożenia: ' + v.reason);
  if (state === SOLVED) return [[]];
  const out = [], seen = new Set();
  for (const [pre, post] of ORIENTATIONS) {
    if (out.length >= max) break;
    const rotated = rotateWhole(rotateWhole(state, pre[0], pre[1]), post[0], post[1]);
    // litera w środku ścianki X obróconej kostki = oryginalna ścianka, która teraz jest w miejscu X
    const here = {}, relabel = {};
    [...FACES].forEach((f, i) => { here[f] = rotated[i * 9 + 4]; relabel[rotated[i * 9 + 4]] = f; });
    const text = Cube.fromString([...rotated].map((c) => relabel[c]).join('')).solve();
    const moves = text.trim() ? text.trim().split(/\s+/).map((m) => here[m[0]] + m.slice(1)) : [];
    const k = moves.join(' ');
    if (!seen.has(k)) { seen.add(k); out.push(moves); }
  }
  return out;
}

/** Najszybsze dla maszyny rozwiązanie spośród kandydatów. */
export function best(state, timing = DEFAULT_TIMING, start = { parA: 0, parB: 0 }, max = 12) {
  let top = null;
  for (const moves of candidates(state, max)) {
    const p = plan(moves, timing, start);
    if (!top || p.timeMs < top.timeMs) top = { moves, ...p };
  }
  return top;
}

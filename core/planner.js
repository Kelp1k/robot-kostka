// Planer: lista ruchów kostki -> najszybszy program czynności maszyny (Dijkstra).
import { rotVec } from './cube.js';
import { DEFAULT_TIMING, programTime } from './timing.js';

// orientacja = 6 liter: która ścianka kostki jest w kierunku +y,+x,+z,-y,-x,-z
const DIRS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const dirIndex = (v) => DIRS.findIndex((d) => d.every((x, k) => x === v[k]));
const TURN = {};
for (const axis of 'yz') for (const q of [1, 2, 3]) TURN[axis + q] = DIRS.map((d) => dirIndex(rotVec(d, axis, q)));
export const turnOri = (o, axis, q) => { const out = []; TURN[axis + q].forEach((to, from) => { out[to] = o[from]; }); return out.join(''); };
export const START_ORI = 'URFDLB';
const DOWN = 3, BACK = 5;
const SUFFIX = { '': ['+', 1], "'": ['-', 3], '2': ['2', 2] };
const QS = [['+', 1], ['-', 3], ['2', 2]];

class Heap {
  constructor() { this.a = []; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
  get size() { return this.a.length; }
}

/**
 * @param {string[]} moves ruchy kostki (np. ["R","U'","F2"])
 * @returns {{program: string[], timeMs: number, end: {parA:number, parB:number}}}
 */
export function plan(moves, timing = DEFAULT_TIMING, start = { parA: 0, parB: 0 }) {
  const t = timing, W = (ms) => Math.round(ms * t.wholeFactor);
  const rotT = (q) => (q === 2 ? t.half : t.quarter);
  const parsed = moves.map((m) => { const s = SUFFIX[m.slice(1)]; if (!s || !'URFDLB'.includes(m[0]) || m.length > 2) throw new Error('Nieznany ruch: ' + m); return [m[0], ...s]; });
  // stan: [i, ori, pa, pb, open] ; open: 0 brak, 1 = A, 2 = B
  // i może mieć ułamek .5: ruch i+1 (na przeciwległej ściance, więc przemienny) wykonany przed ruchem i
  const key = (i, o, pa, pb, op) => `${i}|${o}|${pa}${pb}${op}`;
  const OPP = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };
  const dist = new Map(), prev = new Map();
  const heap = new Heap();
  const k0 = key(0, START_ORI, start.parA, start.parB, 0);
  dist.set(k0, 0); heap.push([0, 0, START_ORI, start.parA, start.parB, 0, k0]);
  let endKey = null, endNode = null;
  while (heap.size) {
    const [c, i, o, pa, pb, op, k] = heap.pop();
    if (c > dist.get(k)) continue;
    if (i === parsed.length && op === 0) { endKey = k; endNode = { pa, pb, c }; break; }
    const relax = (cost, ni, no, npa, npb, nop, opName) => {
      const nk = key(ni, no, npa, npb, nop), nc = c + cost;
      if (dist.has(nk) && dist.get(nk) <= nc) return;
      dist.set(nk, nc); prev.set(nk, [k, opName]); heap.push([nc, ni, no, npa, npb, nop, nk]);
    };
    if (op === 0) {
      const swapped = i % 1 !== 0, base = Math.floor(i);
      const tryMove = (idx, ni) => {
        const [f, suf, q] = parsed[idx];
        if (o[DOWN] === f && pb === 0) relax(rotT(q), ni, o, pa ^ (q & 1), pb, 0, 'a' + suf);
        if (o[BACK] === f && pa === 0) relax(rotT(q), ni, o, pa, pb ^ (q & 1), 0, 'b' + suf);
      };
      if (swapped) tryMove(base, base + 2);
      else if (base < parsed.length) {
        tryMove(base, base + 1);
        if (base + 1 < parsed.length && OPP[parsed[base][0]] === parsed[base + 1][0]) tryMove(base + 1, base + 0.5);
      }
      relax(t.open, i, o, pa, pb, 1, 'oa');
      relax(t.open, i, o, pa, pb, 2, 'ob');
    } else if (op === 1) { // A otwarty: A obraca się pusto, B obraca całą kostkę
      relax(t.close, i, o, pa, pb, 0, 'ca');
      for (const [suf, q] of QS) {
        if (pb === 0) relax(rotT(q), i, o, pa ^ (q & 1), pb, 1, 'a' + suf);
        if (pa === 0) relax(W(rotT(q)), i, turnOri(o, 'z', q), pa, pb ^ (q & 1), 1, 'b' + suf);
      }
    } else {
      relax(t.close, i, o, pa, pb, 0, 'cb');
      for (const [suf, q] of QS) {
        if (pa === 0) relax(rotT(q), i, o, pa, pb ^ (q & 1), 2, 'b' + suf);
        if (pb === 0) relax(W(rotT(q)), i, turnOri(o, 'y', q), pa ^ (q & 1), pb, 2, 'a' + suf);
      }
    }
  }
  if (!endKey) throw new Error('Planer nie znalazł programu');
  let program = [];
  for (let k = endKey; prev.has(k);) { const [pk, opName] = prev.get(k); program.push(opName); k = pk; }
  program.reverse();
  if (Number.isFinite(t.recenterEvery)) program = addRecentering(program, t.recenterEvery, start);
  return { program, timeMs: programTime(program, t), end: { parA: endNode.pa, parB: endNode.pb } };
}

// Dosuwanie kostki: co `every` czynności chwyt w drugiej osi (zamknięcie w ustawieniu złym) i powrót.
function addRecentering(program, every, start) {
  const out = [];
  let pa = start.parA, pb = start.parB, open = 0, since = 0, turn = 0;
  for (const op of program) {
    if (since >= every && open === 0 && pa === 0 && pb === 0) {
      out.push(...(turn++ % 2 ? ['ob', 'b+', 'cb', 'ob', 'b-', 'cb'] : ['oa', 'a+', 'ca', 'oa', 'a-', 'ca']));
      since = 0;
    }
    out.push(op); since++;
    if (op[0] === 'o') open = op[1] === 'a' ? 1 : 2;
    else if (op[0] === 'c') open = 0;
    else if (op[1] !== '2') { if (op[0] === 'a') pa ^= 1; else pb ^= 1; }
  }
  return out;
}

/** Losowa sekwencja ruchów bez powtórzeń ścianki, statystycznie podobna do rozwiązania. */
export function randomMoves(n, rng = Math.random) {
  const axis = { U: 0, D: 0, F: 1, B: 1, R: 2, L: 2 }, out = [];
  while (out.length < n) {
    const f = 'UDFBRL'[Math.floor(rng() * 6)], a = out.at(-1), b = out.at(-2);
    if (a && a[0] === f) continue;
    if (a && b && axis[a[0]] === axis[f] && axis[b[0]] === axis[f]) continue;
    const half = rng() < (out.length < n / 2 ? 1 / 3 : 2 / 3);
    out.push(f + (half ? '2' : rng() < 0.5 ? '' : "'"));
  }
  return out;
}

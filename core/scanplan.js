// Skan: 3 zdjęcia, na każdym kamera widzi ściankę górną (+y) i przednią (+z).
// Między zdjęciami maszyna obraca całą kostkę; na końcu wraca do pozycji wyjściowej.
import { STICKERS, FACE_DEF, stickerIndex } from './cube.js';
import { turnOri, START_ORI } from './planner.js';
import { DEFAULT_TIMING } from './timing.js';
import { Machine } from './machine.js';

const faceIdx = (f) => { const { n, r, d } = FACE_DEF[f]; const out = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out.push(stickerIndex([0, 1, 2].map((k) => n[k] + (j - 1) * r[k] + (i - 1) * d[k]), n));
  return out; };
/** indeksy naklejek (w układzie maszyny) widzianych przez kamerę */
export const UP_IDX = faceIdx('U'), FRONT_IDX = faceIdx('F');

// najkrótsze programy między orientacjami (oba chwytaki zamknięte i w ustawieniu dobrym)
function routesFrom(startOri, t) {
  const W = (ms) => Math.round(ms * t.wholeFactor), rotT = (q) => (q === 2 ? t.half : t.quarter);
  const QS = [['+', 1], ['-', 3], ['2', 2]];
  const dist = new Map(), prev = new Map(), k0 = startOri + '000';
  dist.set(k0, 0);
  const todo = [[0, startOri, 0, 0, 0]];
  while (todo.length) {
    todo.sort((a, b) => a[0] - b[0]);
    const [c, o, pa, pb, op] = todo.shift(), k = o + pa + pb + op;
    if (c > dist.get(k)) continue;
    const relax = (cost, no, npa, npb, nop, name) => {
      const nk = no + npa + npb + nop, nc = c + cost;
      if (dist.has(nk) && dist.get(nk) <= nc) return;
      dist.set(nk, nc); prev.set(nk, [k, name]); todo.push([nc, no, npa, npb, nop]);
    };
    if (op === 0) { relax(t.open, o, pa, pb, 1, 'oa'); relax(t.open, o, pa, pb, 2, 'ob'); }
    else if (op === 1) {
      relax(t.close, o, pa, pb, 0, 'ca');
      for (const [s, q] of QS) { if (pb === 0) relax(rotT(q), o, pa ^ (q & 1), pb, 1, 'a' + s); if (pa === 0) relax(W(rotT(q)), turnOri(o, 'z', q), pa, pb ^ (q & 1), 1, 'b' + s); }
    } else {
      relax(t.close, o, pa, pb, 0, 'cb');
      for (const [s, q] of QS) { if (pa === 0) relax(rotT(q), o, pa, pb ^ (q & 1), 2, 'b' + s); if (pb === 0) relax(W(rotT(q)), turnOri(o, 'y', q), pa ^ (q & 1), pb, 2, 'a' + s); }
    }
  }
  const out = new Map();
  for (const [k, c] of dist) {
    if (!k.endsWith('000')) continue;
    const program = [];
    for (let x = k; prev.has(x);) { const [p, name] = prev.get(x); program.push(name); x = p; }
    out.set(k.slice(0, 6), { cost: c, program: program.reverse() });
  }
  return out;
}

function buildScan(t = DEFAULT_TIMING) {
  const first = routesFrom(START_ORI, t);
  let best = null;
  for (const [o1, r1] of first) {
    if (new Set([START_ORI[0], START_ORI[2], o1[0], o1[2]]).size !== 4) continue;
    const second = routesFrom(o1, t);
    for (const [o2, r2] of second) {
      if (new Set([START_ORI[0], START_ORI[2], o1[0], o1[2], o2[0], o2[2]]).size !== 6) continue;
      const back = routesFrom(o2, t).get(START_ORI);
      const cost = r1.cost + r2.cost + back.cost;
      if (!best || cost < best.cost) best = { cost, between: [r1.program, r2.program, back.program] };
    }
  }
  // skąd (z której naklejki oryginału) pochodzi każda naklejka widziana na zdjęciu
  const marker = STICKERS.map((_, i) => String.fromCharCode(48 + i)).join('');
  const m = new Machine(marker), maps = [];
  for (const prog of best.between) {
    maps.push([...UP_IDX, ...FRONT_IDX].map((i) => m.state.charCodeAt(i) - 48));
    m.run(prog);
  }
  return { between: best.between, maps, timeMs: best.cost };
}
/** {between: Program[3], maps: number[3][18], timeMs} */
export const SCAN = buildScan();

/** 3 zdjęcia po 18 wartości (9 góra + 9 przód) -> 54 wartości w kolejności naklejek kostki */
export function assembleScan(shots) {
  const out = new Array(54);
  shots.forEach((shot, k) => shot.forEach((v, j) => { out[SCAN.maps[k][j]] = v; }));
  return out;
}

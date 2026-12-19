// Model czasu: ile trwa każda czynność maszyny (ms).
export const DEFAULT_TIMING = { quarter: 150, half: 220, open: 100, close: 100, wholeFactor: 1.7, recenterEvery: Infinity };

/** Czas jednej czynności w stanie `m` ({openA, openB}) PRZED jej wykonaniem. */
export function opTime(op, m, t = DEFAULT_TIMING) {
  if (op[0] === 'o') return t.open;
  if (op[0] === 'c') return t.close;
  const base = op[1] === '2' ? t.half : t.quarter;
  const selfOpen = op[0] === 'a' ? m.openA : m.openB;
  const otherOpen = op[0] === 'a' ? m.openB : m.openA;
  return !selfOpen && otherOpen ? Math.round(base * t.wholeFactor) : base;
}
/** true, jeśli czynność obraca całą kostkę (wolniejszy profil ruchu) */
export const isWhole = (op, m) => 'ab'.includes(op[0]) && '+-2'.includes(op[1]) &&
  !(op[0] === 'a' ? m.openA : m.openB) && (op[0] === 'a' ? m.openB : m.openA);

export function programTime(program, t = DEFAULT_TIMING) {
  const m = { openA: false, openB: false };
  let total = 0;
  for (const op of program) {
    total += opTime(op, m, t);
    if (op === 'oa') m.openA = true; else if (op === 'ca') m.openA = false;
    else if (op === 'ob') m.openB = true; else if (op === 'cb') m.openB = false;
  }
  return total;
}

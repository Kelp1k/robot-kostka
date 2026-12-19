// Model kostki 3x3 na naklejkach. Kolejność Kociemby: U R F D L B, po 9 naklejek.
// Układ: +x = R, +y = U, +z = F.
export const FACES = 'URFDLB';
export const FACE_DEF = {
  U: { n: [0, 1, 0], r: [1, 0, 0], d: [0, 0, 1] },
  R: { n: [1, 0, 0], r: [0, 0, -1], d: [0, -1, 0] },
  F: { n: [0, 0, 1], r: [1, 0, 0], d: [0, -1, 0] },
  D: { n: [0, -1, 0], r: [1, 0, 0], d: [0, 0, -1] },
  L: { n: [-1, 0, 0], r: [0, 0, 1], d: [0, -1, 0] },
  B: { n: [0, 0, -1], r: [-1, 0, 0], d: [0, -1, 0] },
};
export const SOLVED = [...FACES].map((f) => f.repeat(9)).join('');

const key = (p, n) => p.join(',') + '|' + n.join(',');
// STICKERS[i] = {p: pozycja kostki, n: normalna}
export const STICKERS = [];
const INDEX = new Map();
for (const f of FACES) {
  const { n, r, d } = FACE_DEF[f];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const p = [0, 1, 2].map((k) => n[k] + (j - 1) * r[k] + (i - 1) * d[k]);
    INDEX.set(key(p, n), STICKERS.length);
    STICKERS.push({ p, n });
  }
}
export const stickerIndex = (p, n) => INDEX.get(key(p, n));

// obrót wektora o +90 stopni (prawoskrętnie) wokół osi
const ROT = {
  x: ([x, y, z]) => [x, -z, y],
  y: ([x, y, z]) => [z, y, -x],
  z: ([x, y, z]) => [-y, x, z],
};
export function rotVec(v, axis, q) {
  q = ((q % 4) + 4) % 4;
  for (let i = 0; i < q; i++) v = ROT[axis](v);
  return v;
}
const AXIS_OF = { U: ['y', 1], D: ['y', -1], R: ['x', 1], L: ['x', -1], F: ['z', 1], B: ['z', -1] };

// permutacja: nowa[perm[i]] = stara[i]
function buildPerm(axis, q, layer /* null = cała kostka, inaczej wartość współrzędnej */) {
  const ai = 'xyz'.indexOf(axis);
  return STICKERS.map(({ p, n }, i) =>
    layer === null || p[ai] === layer ? stickerIndex(rotVec(p, axis, q), rotVec(n, axis, q)) : i);
}
function permute(state, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = state[i];
  return out.join('');
}
const MOVE_PERM = {};
for (const f of FACES) {
  const [axis, sign] = AXIS_OF[f];
  // ruch zgodny z ruchem wskazówek zegara patrząc z zewnątrz = -90 wokół normalnej zewnętrznej
  MOVE_PERM[f] = buildPerm(axis, -sign, sign);
  MOVE_PERM[f + '2'] = buildPerm(axis, 2, sign);
  MOVE_PERM[f + "'"] = buildPerm(axis, sign, sign);
}
const WHOLE = {};
for (const a of 'xyz') for (let q = 0; q < 4; q++) WHOLE[a + q] = buildPerm(a, q, null);

export function applyMove(state, move) {
  const perm = MOVE_PERM[move];
  if (!perm) throw new Error('Nieznany ruch: ' + move);
  return permute(state, perm);
}
export const applyMoves = (state, moves) => moves.reduce(applyMove, state);
export const parseMoves = (text) => text.trim().split(/\s+/).filter(Boolean);
export const invertMoves = (moves) =>
  [...moves].reverse().map((m) => (m.length === 1 ? m + "'" : m[1] === "'" ? m[0] : m));
/** obrót całej kostki o q ćwiartek (+ = prawoskrętnie) wokół osi */
export const rotateWhole = (state, axis, q) => permute(state, WHOLE[axis + (((q % 4) + 4) % 4)]);
/** obrót warstwy o współrzędnej `layer` (-1,0,1) na osi `axis` o q ćwiartek prawoskrętnie */
export const rotateLayer = (state, axis, layer, q) => permute(state, buildPerm(axis, q, layer));

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- elementy: narożniki i krawędzie
const faceOfNormal = (n) => FACES[[...FACES].findIndex((f) => FACE_DEF[f].n.every((v, k) => v === n[k]))];
const unit = (k, s) => [0, 1, 2].map((i) => (i === k ? s : 0));
const CORNERS = []; // {p, normals: [y, potem zgodnie z ruchem wskazówek]}
const EDGES = []; // {p, normals: [główna, druga]}
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
  const p = [x, y, z];
  const nz = p.filter((v) => v !== 0).length;
  if (nz === 3) {
    const [nx, ny, nzv] = [unit(0, x), unit(1, y), unit(2, z)];
    CORNERS.push({ p, normals: x * y * z > 0 ? [ny, nx, nzv] : [ny, nzv, nx] });
  } else if (nz === 2) {
    const ns = [1, 2, 0].filter((k) => p[k] !== 0).map((k) => unit(k, p[k])); // y, potem z, potem x
    EDGES.push({ p, normals: ns });
  }
}
const homeColors = (piece) => piece.normals.map(faceOfNormal);
const pieceId = (colors) => [...colors].sort().join('');
const CORNER_HOME = new Map(CORNERS.map((c, i) => [pieceId(homeColors(c)), i]));
const EDGE_HOME = new Map(EDGES.map((e, i) => [pieceId(homeColors(e)), i]));
const readPiece = (state, piece) => piece.normals.map((n) => state[stickerIndex(piece.p, n)]);

function permParity(perm) {
  const seen = new Array(perm.length).fill(false);
  let parity = 0;
  for (let i = 0; i < perm.length; i++) {
    if (seen[i]) continue;
    let j = i, len = 0;
    while (!seen[j]) { seen[j] = true; j = perm[j]; len++; }
    parity ^= (len - 1) & 1;
  }
  return parity;
}

/** Sprawdza, czy układ da się ułożyć. Środki muszą być w kolejności URFDLB. */
export function validate(state) {
  if (typeof state !== 'string' || state.length !== 54 || /[^URFDLB]/.test(state)) return { ok: false, reason: 'counts' };
  for (const f of FACES) if ([...state].filter((c) => c === f).length !== 9) return { ok: false, reason: 'counts' };
  for (let i = 0; i < 6; i++) if (state[i * 9 + 4] !== FACES[i]) return { ok: false, reason: 'centers' };
  const cperm = [], eperm = [];
  let twist = 0, flip = 0;
  for (const c of CORNERS) {
    const cols = readPiece(state, c);
    const id = CORNER_HOME.get(pieceId(cols));
    const t = cols.findIndex((x) => x === 'U' || x === 'D');
    if (id === undefined || t < 0 || cperm.includes(id)) return { ok: false, reason: 'pieces' };
    // sprawdź chiralność: kolory w kolejności zgodnej z elementem domowym
    const home = homeColors(CORNERS[id]);
    if (![0, 1, 2].every((k) => cols[(k + t) % 3] === home[k])) return { ok: false, reason: 'pieces' };
    cperm.push(id); twist += t;
  }
  for (const e of EDGES) {
    const cols = readPiece(state, e);
    const id = EDGE_HOME.get(pieceId(cols));
    if (id === undefined || eperm.includes(id)) return { ok: false, reason: 'pieces' };
    eperm.push(id);
    flip += cols[0] === homeColors(EDGES[id])[0] ? 0 : 1;
  }
  if (flip % 2) return { ok: false, reason: 'edge-flip' };
  if (twist % 3) return { ok: false, reason: 'corner-twist' };
  if (permParity(cperm) !== permParity(eperm)) return { ok: false, reason: 'parity' };
  return { ok: true };
}

function shuffle(n, rng) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Losowy poprawny układ (równomiernie po wszystkich układach). */
export function randomState(rng = Math.random) {
  const cperm = shuffle(8, rng), eperm = shuffle(12, rng);
  if (permParity(cperm) !== permParity(eperm)) [eperm[0], eperm[1]] = [eperm[1], eperm[0]];
  const tw = Array.from({ length: 8 }, () => Math.floor(rng() * 3));
  tw[7] = (3 - (tw.slice(0, 7).reduce((a, b) => a + b, 0) % 3)) % 3;
  const fl = Array.from({ length: 12 }, () => Math.floor(rng() * 2));
  fl[11] = fl.slice(0, 11).reduce((a, b) => a + b, 0) % 2;
  const out = [...SOLVED];
  CORNERS.forEach((c, i) => {
    const home = homeColors(CORNERS[cperm[i]]);
    for (let k = 0; k < 3; k++) out[stickerIndex(c.p, c.normals[(k + tw[i]) % 3])] = home[k];
  });
  EDGES.forEach((e, i) => {
    const home = homeColors(EDGES[eperm[i]]);
    for (let k = 0; k < 2; k++) out[stickerIndex(e.p, e.normals[(k + fl[i]) % 2])] = home[k];
  });
  return out.join('');
}
export const isSolved = (state) => state === SOLVED;

/** Obraca całą kostkę tak, żeby środki wróciły na miejsca URFDLB. */
export function canonical(state) {
  for (const pre of [['x', 0], ['x', 1], ['x', 2], ['x', 3], ['z', 1], ['z', 3]]) {
    let s = rotateWhole(state, pre[0], pre[1]);
    for (let q = 0; q < 4; q++) {
      if (s[4] === 'U' && s[22] === 'F') return s;
      s = rotateWhole(s, 'y', 1);
    }
  }
  throw new Error('Środki kostki nie tworzą poprawnego układu');
}

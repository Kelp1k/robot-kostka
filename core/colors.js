// Rozpoznawanie kolorów: środki ścianek są wzorcami, każdy kolor dostaje dokładnie 9 naklejek.
const FACES = 'URFDLB';
function toLab([r, g, b]) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
// jasność waży mniej niż barwa: oświetlenie zmienia głównie jasność
const dist = (p, q) => Math.hypot(0.5 * (p[0] - q[0]), p[1] - q[1], p[2] - q[2]);

/**
 * @param {number[][]} samples 54 próbki RGB w kolejności naklejek (U R F D L B)
 * @returns {{state: string, confidence: number[]}} pewność 0..1 dla każdej naklejki
 */
export function classify(samples) {
  const lab = samples.map(toLab);
  let refs = [4, 13, 22, 31, 40, 49].map((i) => lab[i]);
  let labels = null, confidence = null;
  for (let round = 0; round < 3; round++) {
    const d = lab.map((p) => refs.map((r) => dist(p, r)));
    confidence = d.map((row) => { const s = [...row].sort((a, b) => a - b); return (s[1] - s[0]) / (s[1] + 1e-9); });
    labels = new Array(54).fill(-1);
    const left = new Array(6).fill(8);
    [4, 13, 22, 31, 40, 49].forEach((i, c) => { labels[i] = c; confidence[i] = 1; });
    const order = [...Array(54).keys()].filter((i) => labels[i] < 0).sort((a, b) => confidence[b] - confidence[a]);
    for (const i of order) {
      const c = [0, 1, 2, 3, 4, 5].filter((k) => left[k] > 0).sort((a, b) => d[i][a] - d[i][b])[0];
      labels[i] = c; left[c]--;
    }
    // popraw wzorce: średnia z przypisanych naklejek (środek liczony podwójnie)
    refs = refs.map((_, c) => {
      const pts = lab.filter((_, i) => labels[i] === c).concat([lab[[4, 13, 22, 31, 40, 49][c]]]);
      return [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
    });
  }
  return { state: labels.map((c) => FACES[c]).join(''), confidence };
}

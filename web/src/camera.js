// Kamera telefonu: podgląd, dwa pola pomiarowe (ścianka górna i przednia), próbkowanie kolorów.
const KEY = 'kostka-pola-kamery';
// narożniki pól w ułamkach obrazu: lewy-górny, prawy-górny, prawy-dolny, lewy-dolny
export const DEFAULT_QUADS = [
  [[0.30, 0.18], [0.70, 0.18], [0.78, 0.46], [0.22, 0.46]],   // ścianka górna (dalsza krawędź u góry)
  [[0.22, 0.50], [0.78, 0.50], [0.74, 0.86], [0.26, 0.86]],   // ścianka przednia
];
export function loadQuads() { try { const q = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(q) && q.length === 2) return q; } catch {} return structuredClone(DEFAULT_QUADS); }
export function saveQuads(q) { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch {} }

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** środek i półrozmiar pola naklejki (wiersz r, kolumna c) w czworokącie */
export function cellOf(quad, r, c) {
  const at = (u, v) => lerp(lerp(quad[0], quad[1], u), lerp(quad[3], quad[2], u), v);
  const centre = at((c + 0.5) / 3, (r + 0.5) / 3), a = at((c + 0.3) / 3, (r + 0.3) / 3), b = at((c + 0.7) / 3, (r + 0.7) / 3);
  return { centre, half: [Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2] };
}
const median = (arr) => { arr.sort((x, y) => x - y); return arr[arr.length >> 1]; };

/** 18 próbek RGB (9 góra + 9 przód) z obrazu {data, width, height}. */
export function sampleQuads(img, quads) {
  const out = [];
  for (const quad of quads) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const { centre, half } = cellOf(quad, r, c);
    const x0 = Math.max(0, Math.round((centre[0] - half[0]) * img.width)), x1 = Math.min(img.width - 1, Math.round((centre[0] + half[0]) * img.width));
    const y0 = Math.max(0, Math.round((centre[1] - half[1]) * img.height)), y1 = Math.min(img.height - 1, Math.round((centre[1] + half[1]) * img.height));
    const ch = [[], [], []], step = Math.max(1, Math.floor((x1 - x0) / 12));
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) { const i = (y * img.width + x) * 4; ch[0].push(img.data[i]); ch[1].push(img.data[i + 1]); ch[2].push(img.data[i + 2]); }
    out.push(ch.map((v) => (v.length ? median(v) : 0)));
  }
  return out;
}

export class PhoneCamera {
  constructor(video) { this.video = video; this.quads = loadQuads(); this.canvas = document.createElement('canvas'); }
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera wymaga strony otwartej przez HTTPS.');
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    this.video.srcObject = this.stream;
    await this.video.play();
  }
  stop() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; }
  get running() { return !!this.stream; }
  grab() {
    const w = this.video.videoWidth, h = this.video.videoHeight;
    this.canvas.width = w; this.canvas.height = h;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }
  /** jedno "zdjęcie": czeka chwilę na uspokojenie obrazu po ruchu maszyny */
  async sample() { await new Promise((r) => setTimeout(r, 180)); return sampleQuads(this.grab(), this.quads); }
}

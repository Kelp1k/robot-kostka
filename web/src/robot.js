// Klient protokołu: wysyła ramki, dopasowuje odpowiedzi, rozgłasza zdarzenia.
import { frame, parseFrame, encodeProgram, loadFrames } from '../../core/program.js';

export class Robot {
  constructor(transport) {
    this.transport = transport;
    this.pending = null;
    this.queue = Promise.resolve();
    this.listeners = new Set();
    transport.onLine((line) => this.#onLine(line));
    transport.onClose(() => { if (this.pending) { this.pending.reject(new Error('Rozłączono')); this.pending = null; } });
  }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #emit(ev) { for (const fn of this.listeners) fn(ev); }
  #onLine(line) {
    const f = parseFrame(line);
    if (!f.ok) return;
    const t = f.cmd;
    const isReply = t === 'ok' || t.startsWith('err') || t.startsWith('st ');
    if (isReply && this.pending) { const p = this.pending; this.pending = null; clearTimeout(p.timer); p.resolve(t); return; }
    if (/^p\d+$/.test(t)) this.#emit({ type: 'progress', index: +t.slice(1) });
    else if (t.startsWith('done')) this.#emit({ type: 'done', ms: +t.slice(5) });
    else if (t === 'homed') this.#emit({ type: 'homed' });
    else if (t.startsWith('st stopped')) this.#emit({ type: 'stopped', index: +t.split(' ')[2] });
  }
  /** Wysyła komendę i czeka na odpowiedź ok / err / st. Rzuca przy err. */
  request(cmd, timeoutMs = 3000) {
    const run = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error('Brak odpowiedzi robota na ' + cmd[0])); }, timeoutMs);
      this.pending = { resolve: (t) => (t.startsWith('err') ? reject(new Error(t)) : resolve(t)), reject: (e) => { clearTimeout(timer); reject(e); }, timer };
      this.transport.send(frame(cmd)).catch((e) => { clearTimeout(timer); this.pending = null; reject(e); });
    });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }
  async status() {
    const [, name, index] = (await this.request('?')).split(' ');
    return { name, index: +index };
  }
  async load(program, timing) {
    const t = timing;
    await this.request(`V${t.quarter},${t.half},${t.open},${t.close},${Math.round(t.wholeFactor * 10)}`);
    for (const f of loadFrames(encodeProgram(program))) await this.request(f.slice(0, f.lastIndexOf('*')));
    await this.request('G');
  }
}

// Logika aplikacji (bez DOM): połączenie, zerowanie, skan, plan, układanie, kontrola.
import { validate, FACES } from '../../core/cube.js';
import { Machine } from '../../core/machine.js';
import { SCAN, assembleScan } from '../../core/scanplan.js';
import { classify } from '../../core/colors.js';
import { DEFAULT_TIMING } from '../../core/timing.js';
import { Robot } from './robot.js';

const SCANNABLE = ['ready', 'planned', 'scan-invalid', 'stopped', 'done', 'failed'];
const BUSY = ['scanning', 'running', 'verifying'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REASONS = {
  counts: 'Każdy kolor musi wystąpić dokładnie 9 razy.',
  centers: 'Środki ścianek są rozpoznane niepoprawnie.',
  pieces: 'Jakiś element ma niemożliwy zestaw kolorów.',
  'edge-flip': 'Jedna krawędź jest odwrócona — sprawdź naklejki krawędzi.',
  'corner-twist': 'Jeden narożnik jest przekręcony — sprawdź naklejki narożników.',
  parity: 'Dwa elementy są zamienione miejscami — sprawdź podejrzane naklejki.',
};

export class App {
  constructor({ solver, timing = DEFAULT_TIMING } = {}) {
    this.solver = solver; this.baseTiming = timing; this.speed = 1;
    this.state = 'disconnected'; this.listeners = new Set();
    this.mirror = new Machine('x'.repeat(54));           // śledzi tylko ustawienie i otwarcie chwytaków
    this.stickers = null; this.confidence = null; this.samples = null; this.invalid = null; this.plan = null;
    this.progress = { index: 0, total: 0 }; this.elapsedMs = 0; this.error = null; this.verified = null;
    this.run = null;                                     // trwające wykonanie programu
    this.pending = 0;                                    // ile przeliczeń planu jest w toku
    this.evalSeq = 0;
    this.stopRequested = false;
    this.aborted = false;                                // połączenie zerwane w trakcie skanu/układania
    this.needsZero = false;                              // nie wiadomo, co robot wykonał: trzeba ustawić chwytaki od nowa
    this.notice = null;
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #set(state) { this.state = state; for (const fn of this.listeners) fn(this); }
  get timing() { const t = this.baseTiming, k = 1 / this.speed;
    return { ...t, quarter: Math.round(t.quarter * k), half: Math.round(t.half * k), open: Math.round(t.open * k), close: Math.round(t.close * k) }; }
  get canStart() { return this.state === 'planned' && this.pending === 0 && !this.run; }

  async connect(transport) {
    await transport.connect();
    this.transport = transport;
    this.robot = new Robot(transport);
    this.robot.onEvent((ev) => this.#onEvent(ev));
    const before = this.state === 'offline' ? this.offlineFrom : null;
    transport.onClose(() => {
      if (this.transport !== transport) return;
      this.offlineFrom = this.state;
      if (BUSY.includes(this.state) && !this.run) this.aborted = true;   // przebiegu nie da się wznowić
      this.#set('offline');
    });
    if (!before) return this.#set('setup');
    // po przerwanej ramce pierwsza odpowiedź może być błędem sumy kontrolnej: pytamy drugi raz
    let st; try { st = await this.robot.status(); } catch { st = await this.robot.status(); }
    if (this.run) {
      this.state = before;
      if (st.name === 'run') this.#advance(st.index);
      else if (st.name === 'stopped') this.#onEvent({ type: 'stopped', index: st.index });
      else this.#onEvent({ type: 'done', ms: 0 });
      return this.#set(this.state);
    }
    if (!BUSY.includes(before) && !this.needsZero) return this.#set(before);
    // Połączenie padło między poleceniami: robot mógł jeszcze coś wykonać. Czekamy, aż skończy, i zerujemy od nowa.
    while (st.name === 'run') { await sleep(150); st = await this.robot.status(); }
    this.#requireZero('Połączenie przerwało pracę. Ustaw chwytaki od nowa i zeskanuj kostkę.');
  }
  #requireZero(text) {
    this.needsZero = false; this.run = null; this.plan = null; this.notice = text;
    this.#set('setup');
  }

  async prepare() {
    await this.robot.request('E1');
    let off, timer;
    const homed = new Promise((resolve, reject) => {
      off = this.robot.onEvent((ev) => { if (ev.type === 'homed') resolve(); });
      timer = setTimeout(() => reject(new Error('Zerowanie mimośrodów nie zakończyło się')), 6000);
    });
    homed.catch(() => {});
    try { await this.robot.request('H'); await homed; } finally { off(); clearTimeout(timer); }
    this.notice = null; this.plan = null;
    this.#set('zero');
  }
  /** Ponowne ustawienie chwytaków (np. po zgubionych krokach), bez przeładowania strony. */
  rezero() {
    if (![...SCANNABLE, 'zero', 'setup'].includes(this.state) || this.run) throw new Error('Najpierw zatrzymaj maszynę');
    return this.prepare();
  }
  jog(axis, steps) { return this.robot.request(`J${axis}${steps >= 0 ? '+' : ''}${steps}`); }
  setDirections(mask) { return this.robot.request('D' + mask); }
  async confirmZero() {
    await this.robot.request('Z');
    this.mirror = new Machine('x'.repeat(54));
    this.#set('ready');
  }
  setSpeed(factor) { this.speed = factor; if (this.state === 'planned' && !this.run) return this.#evaluate(); }

  // --- wykonywanie programu
  #advance(doneCount) {
    const r = this.run; if (!r) return;
    while (r.done < doneCount && r.done < r.program.length) this.mirror.step(r.program[r.done++]);
    if (r.track) this.progress = { index: r.done, total: r.program.length };
    if (r.onOp) r.onOp(r.done);
  }
  #onEvent(ev) {
    const r = this.run; if (!r) return;
    if (ev.type === 'progress') { this.#advance(ev.index + 1); if (r.track) this.#set(this.state); }
    else if (ev.type === 'done') { this.#advance(r.program.length); this.run = null; r.resolve({ done: true, ms: ev.ms }); }
    else if (ev.type === 'stopped') {
      this.#advance(ev.index);
      const close = this.mirror.openA ? 'ca' : this.mirror.openB ? 'cb' : null;
      if (close) this.mirror.step(close);
      if (this.onStopped) this.onStopped(ev.index, close);
      this.run = null; r.resolve({ stopped: true, index: ev.index });
    }
  }
  async #runProgram(program, { track = false } = {}) {
    if (this.aborted) throw new Error('Rozłączono');
    if (this.stopRequested) return { stopped: true, index: 0 };
    if (this.run) throw new Error('Robot jest zajęty');
    if (!program.length) return { done: true, ms: 0 };
    const result = new Promise((resolve) => { this.run = { program, done: 0, resolve, track, started: false }; });
    if (track) this.progress = { index: 0, total: program.length };
    // Nieudane wysłanie: nie wiadomo, czy robot ruszył, więc ustawienia chwytaków nie można już ufać.
    try { await this.robot.load(program, this.timing); } catch (e) { this.run = null; this.needsZero = true; throw e; }
    if (this.run) this.run.started = true;
    if (this.stopRequested && this.run) this.robot.request('X').catch(() => {});       // Stop wciśnięty w trakcie wysyłania
    if (this.onProgram) this.onProgram(program, this.timing);
    return result;
  }
  async #ensureGood() {
    if (this.mirror.parA) { const r = await this.#runProgram(['oa', 'a-', 'ca']); if (r.stopped) return false; }
    if (this.mirror.parB) { const r = await this.#runProgram(['ob', 'b-', 'cb']); if (r.stopped) return false; }
    return true;
  }
  async #shoot(camera) {
    if (!(await this.#ensureGood())) return null;
    const shots = [];
    for (let k = 0; k < 3; k++) {
      if (this.stopRequested) return null;
      shots.push(await camera.sample());
      const r = await this.#runProgram(SCAN.between[k]);
      if (r.stopped) return null;
    }
    return assembleScan(shots);
  }

  async scan(camera) {
    if (!SCANNABLE.includes(this.state)) throw new Error('Teraz nie można skanować');
    if (this.run) throw new Error('Robot jest zajęty');
    this.error = null; this.plan = null; this.invalid = null; this.stopRequested = false; this.aborted = false;
    this.#set('scanning');
    try {
      const samples = await this.#shoot(camera);
      if (!samples) return this.#set('stopped');
      const { state, confidence } = classify(samples);
      this.samples = samples; this.stickers = state; this.confidence = confidence;
      await this.#evaluate();
    } catch (e) { this.#failed(e, 'ready'); throw e; }
  }
  async setSticker(index, face) {
    if (!this.stickers || index % 9 === 4 || !FACES.includes(face)) return;
    this.stickers = this.stickers.slice(0, index) + face + this.stickers.slice(index + 1);
    this.confidence[index] = 1;
    await this.#evaluate();
  }
  #failed(e, fallback) {
    this.error = e.message;
    if (this.state === 'offline') return;                 // po ponownym połączeniu zdecyduje connect()
    if (this.needsZero) return this.#requireZero('Robot nie potwierdził polecenia. Ustaw chwytaki od nowa i zeskanuj kostkę.');
    this.#set(fallback);
  }
  async #evaluate() {
    const seq = ++this.evalSeq, from = this.state;
    const v = validate(this.stickers);
    if (!v.ok) {
      const suspects = [...Array(54).keys()].filter((i) => i % 9 !== 4).sort((a, b) => this.confidence[a] - this.confidence[b]).slice(0, 8);
      this.invalid = { reason: v.reason, message: REASONS[v.reason] ?? 'Układ jest niemożliwy.', suspects };
      this.plan = null;
      return this.#set('scan-invalid');
    }
    this.invalid = null;
    this.pending++; this.#set(this.state);
    let plan;
    try { plan = await this.solver.best(this.stickers, this.timing, { parA: this.mirror.parA, parB: this.mirror.parB }); }
    finally { this.pending--; }
    // wynik jest nieaktualny, jeśli w międzyczasie przyszło nowsze przeliczenie albo maszyna zajęła się czymś innym
    if (seq !== this.evalSeq || this.state !== from) return this.#set(this.state);
    this.plan = plan;
    this.progress = { index: 0, total: plan.program.length };
    this.#set('planned');
  }

  async start(camera) {
    if (!this.canStart) throw new Error('Najpierw poprawny skan kostki');
    this.error = null; this.verified = null; this.stopRequested = false; this.aborted = false;
    const t0 = Date.now();
    this.#set('running');
    try {
      const r = await this.#runProgram(this.plan.program, { track: true });
      this.elapsedMs = r.ms || Date.now() - t0;
      if (r.stopped) return this.#set('stopped');
      if (!camera) { this.verified = null; return this.#set('done'); }
      this.#set('verifying');
      if (this.stopRequested) return this.#set('stopped');
      const samples = await this.#shoot(camera);
      if (!samples) return this.#set('stopped');
      const { state } = classify(samples);
      this.verified = [0, 1, 2, 3, 4, 5].every((f) => new Set(state.slice(f * 9, f * 9 + 9)).size === 1);
      this.#set(this.verified ? 'done' : 'failed');
    } catch (e) { this.#failed(e, 'stopped'); throw e; }
  }
  /** Stop działa także między poleceniami (np. między zdjęciami skanu): wtedy po prostu nie wysyłamy następnego. */
  async stop() {
    if (!BUSY.includes(this.state)) return;
    this.stopRequested = true;
    if (this.run?.started) { try { await this.robot.request('X'); } catch { await this.robot.request('X'); } }
  }
}

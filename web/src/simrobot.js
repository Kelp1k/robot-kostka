// Wirtualny robot: ten sam protokół co Arduino + model maszyny z kostką. Do trybu symulatora i testów.
import { frame, parseFrame, decodeProgram } from '../../core/program.js';
import { Machine } from '../../core/machine.js';
import { UP_IDX, FRONT_IDX } from '../../core/scanplan.js';

export class SimRobot {
  constructor(state, { speedup = 1, rng = Math.random } = {}) {
    this.machine = new Machine(state);
    this.speedup = speedup; this.rng = rng;
    this.out = new Set();
    this.buf = '';
    this.enabled = false; this.homed = false; this.zeroed = false;
    this.t = { quarter: 150, half: 220, open: 100, close: 100, whole: 17 };
    this.text = ''; this.ops = []; this.index = 0; this.state = 'idle';
    this.stopAsked = false; this.skipOp = -1;
    this.onOp = null;   // (op, ms) => void — podgląd 3D w trybie symulatora
  }
  #say(cmd) { const line = frame(cmd); for (const fn of this.out) fn(line); }
  #later(ms, fn) { const d = ms / this.speedup; if (d < 0.5) Promise.resolve().then(fn); else setTimeout(fn, d); }
  feed(text) {
    this.buf += text;
    for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); this.#line(line); }
  }
  #line(line) {
    if (line.length > 96) return this.#say('err len');
    const f = parseFrame(line);
    if (!f.ok) return this.#say('err crc');
    const c = f.cmd;
    if (c === '?') return this.#say(`st ${this.state === 'stopped' ? 'stopped' : this.state === 'idle' ? 'idle' : 'run'} ${this.index}`);
    if (c === 'X') { if (this.state === 'run') { this.stopAsked = true; return this.#say('ok'); } return this.#say(`st ${this.state === 'stopped' ? 'stopped' : 'idle'} ${this.index}`); }
    if (this.state === 'run' || this.state === 'busy') return this.#say('err busy');
    switch (c[0]) {
      case 'E': this.enabled = c[1] === '1'; if (!this.enabled) this.homed = this.zeroed = false; return this.#say('ok');
      case 'H': if (!this.enabled) return this.#say('err off');
        this.state = 'busy'; this.#say('ok');
        return this.#later(900, () => { this.homed = true; this.state = 'idle'; this.#say('homed'); });
      case 'Z': if (!this.enabled) return this.#say('err off');
        // użytkownik ustawił chwytaki ręcznie na znaczniki: model przyjmuje ustawienie wyjściowe
        this.machine = new Machine(this.machine.state); this.zeroed = true; return this.#say('ok');
      case 'D': return this.#say('ok');
      case 'J': return this.#say(this.enabled ? 'ok' : 'err off');
      case 'V': { const v = c.slice(1).split(',').map(Number);
        if (v.length !== 5 || v.some((x) => !Number.isFinite(x)) || v[0] < 40) return this.#say('err syntax');
        this.t = { quarter: v[0], half: v[1], open: v[2], close: v[3], whole: v[4] }; return this.#say('ok'); }
      case 'L': { const more = c[1] === '+', body = c.slice(more ? 2 : 1);
        if (!more) this.text = '';
        try { decodeProgram(body); } catch { this.text = ''; return this.#say('err syntax'); }
        if (this.text.length + body.length > 512) { this.text = ''; return this.#say('err len'); }
        this.text += body; return this.#say('ok'); }
      case 'G':
        if (!this.enabled || !this.homed || !this.zeroed) return this.#say('err nozero');
        if (!this.text) return this.#say('err empty');
        this.tokens = this.text.match(/../g); this.ops = decodeProgram(this.text);
        this.index = 0; this.state = 'run'; this.stopAsked = false; this.t0 = 0; this.elapsed = 0;
        this.#say('ok'); return this.#begin();
      default: return this.#say('err syntax');
    }
  }
  #duration(i) {
    const tok = this.tokens[i];
    if (tok[0] === 'o') return this.t.open; if (tok[0] === 'c') return this.t.close;
    const base = tok[1] === '2' ? this.t.half : this.t.quarter;
    return tok[0] === tok[0].toUpperCase() ? Math.round(base * this.t.whole / 10) : base;
  }
  #begin() {
    const i = this.index, ms = this.#duration(i), op = this.ops[i];
    if (this.onOp) this.onOp(op, ms / this.speedup);
    this.#later(ms, () => {
      this.elapsed += ms;
      if (i === this.skipOp && 'ab'.includes(op[0]) && '+-2'.includes(op[1])) {
        // zgubione kroki: maszyna "myśli", że obróciła, kostka została
        const s = this.machine.state; this.machine.step(op); this.machine.state = s;
      } else this.machine.step(op);
      this.#say('p' + i);
      this.index = i + 1;
      if (this.stopAsked) {
        const close = this.machine.openA ? 'ca' : this.machine.openB ? 'cb' : null;
        const fin = () => { this.text = ''; this.state = 'stopped'; this.#say('st stopped ' + this.index); };
        if (close) this.#later(this.t.close, () => { this.machine.step(close); this.machine.done--; fin(); }); else fin();
      } else if (this.index >= this.ops.length) { this.text = ''; this.state = 'idle'; this.#say('done ' + this.elapsed); }
      else this.#begin();
    });
  }
}

export class SimTransport {
  constructor(robot) { this.robot = robot; this.connected = false; this.lineFns = []; this.closeFns = []; }
  async connect() {
    this.connected = true;
    this.sink = (line) => { if (this.connected) Promise.resolve().then(() => this.connected && this.lineFns.forEach((fn) => fn(line.trim()))); };
    this.robot.out.add(this.sink);
  }
  async send(text) { if (!this.connected) throw new Error('Rozłączono'); this.robot.feed(text); }
  onLine(fn) { this.lineFns.push(fn); }
  onClose(fn) { this.closeFns.push(fn); }
  /** symulacja zerwania połączenia: robot pracuje dalej */
  drop() { this.connected = false; this.robot.out.delete(this.sink); this.closeFns.forEach((fn) => fn()); }
}

export const BASE_COLORS = { U: [245, 245, 245], D: [255, 213, 0], R: [183, 18, 52], L: [255, 88, 0], F: [0, 155, 72], B: [0, 70, 173] };

/** Kamera symulatora: "widzi" górną i przednią ściankę kostki w wirtualnym robocie. */
export class SimCamera {
  constructor(robot, rng = Math.random) { this.robot = robot; this.rng = rng; this.corrupt = null; this.shots = 0; }
  async sample() {
    const s = this.robot.machine.state;
    const out = [...UP_IDX, ...FRONT_IDX].map((i) => BASE_COLORS[s[i]].map((v) => Math.max(0, Math.min(255, v * 0.9 + (this.rng() - 0.5) * 16))));
    if (this.corrupt && this.shots % 3 === 0) { const [i, j] = this.corrupt.swap; [out[i], out[j]] = [out[j], out[i]]; this.corrupt = null; }
    this.shots++;
    return out;
  }
}

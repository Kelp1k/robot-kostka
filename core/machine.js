// Fizyczny model maszyny: chwytak A pod kostką (warstwa y=-1, oś y),
// chwytak B z tyłu (warstwa z=-1, oś z). Pilnuje reguł ruchu.
import { rotateLayer, rotateWhole } from './cube.js';

export class RuleError extends Error {
  constructor(rule, message) { super(message); this.rule = rule; }
}
const QUARTERS = { '+': 1, '-': -1, '2': 2 };
export const ROT_OPS = ['a+', 'a-', 'a2', 'b+', 'b-', 'b2'];
export const GRIP_OPS = ['oa', 'ca', 'ob', 'cb'];

export class Machine {
  constructor(state, start = {}) {
    this.state = state;
    this.openA = false; this.openB = false;
    this.parA = start.parA ?? 0; this.parB = start.parB ?? 0; // 0 = dobre, 1 = złe
    this.done = 0;
  }
  run(program) { for (const op of program) this.step(op); }
  step(op) {
    if (typeof op !== 'string') throw new RuleError(0, 'Grupy równoległe nie są dozwolone');
    if (GRIP_OPS.includes(op)) this.#grip(op);
    else if (ROT_OPS.includes(op)) this.#rotate(op);
    else throw new RuleError(0, 'Nieznana czynność: ' + op);
    this.done++;
  }
  #grip(op) {
    const open = op[0] === 'o', g = op[1] === 'a' ? 'A' : 'B', other = g === 'A' ? 'B' : 'A';
    if (this['open' + g] === open) throw new RuleError(0, `Chwytak ${g} już jest ${open ? 'otwarty' : 'zamknięty'}`);
    if (open && this['open' + other]) throw new RuleError(0, 'Oba chwytaki nie mogą być otwarte');
    this['open' + g] = open;
  }
  #rotate(op) {
    const g = op[0] === 'a' ? 'A' : 'B', other = g === 'A' ? 'B' : 'A';
    const q = QUARTERS[op[1]];
    if (this['par' + other] !== 0)
      throw new RuleError(1, `Chwytak ${g} nie może się obracać, gdy ${other} jest w ustawieniu złym`);
    const axis = g === 'A' ? 'y' : 'z';
    if (!this['open' + g]) {
      this.state = this['open' + other] ? rotateWhole(this.state, axis, q) : rotateLayer(this.state, axis, -1, q);
    }
    if (q % 2) this['par' + g] ^= 1;
  }
}

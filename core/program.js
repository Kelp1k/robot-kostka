// Zapis programu maszyny jako tekst oraz ramki protokołu z sumą kontrolną.
import { isWhole } from './timing.js';

const TOKEN = /^(?:[abAB][+\-2]|[oc][ab])/;

/** Program -> tekst. Obroty całej kostki (wolniejsze) zapisane wielką literą. */
export function encodeProgram(program) {
  const m = { openA: false, openB: false };
  let out = '';
  for (const op of program) {
    out += isWhole(op, m) ? op[0].toUpperCase() + op[1] : op;
    if (op === 'oa') m.openA = true; else if (op === 'ca') m.openA = false;
    else if (op === 'ob') m.openB = true; else if (op === 'cb') m.openB = false;
  }
  return out;
}
export function decodeProgram(text) {
  const out = [];
  for (let rest = text; rest.length;) {
    const hit = TOKEN.exec(rest);
    if (!hit) throw new Error('Błędna składnia programu przy: ' + rest.slice(0, 6));
    out.push(hit[0][0].toLowerCase() + hit[0][1]);
    rest = rest.slice(2);
  }
  return out;
}

/** CRC-8, wielomian 0x07, wartość początkowa 0. */
export function crc8(text) {
  let crc = 0;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) & 0xff;
    for (let b = 0; b < 8; b++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
export const frame = (cmd) => `${cmd}*${hex2(crc8(cmd))}\n`;
export function parseFrame(line) {
  const hit = /^(.*)\*([0-9A-F]{2})\s*$/.exec(line);
  if (!hit || hex2(crc8(hit[1])) !== hit[2]) return { ok: false };
  return { ok: true, cmd: hit[1] };
}
/** Dzieli program na ramki L / L+ mieszczące się w `max` znakach treści. */
export function loadFrames(programText, max = 48) {
  const out = [];
  for (let i = 0; i < programText.length || i === 0; i += max)
    out.push(frame((i === 0 ? 'L' : 'L+') + programText.slice(i, i + max)));
  return out;
}

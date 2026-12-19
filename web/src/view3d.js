// Podgląd 3D: kostka z naklejkami, dwa chwytaki i animacja czynności maszyny.
import * as THREE from '../vendor/three.module.min.js';
import { stickerIndex, SOLVED } from '../../core/cube.js';
import { Machine } from '../../core/machine.js';
import { opTime } from '../../core/timing.js';

export const SCHEME = { U: '#f4f5f6', D: '#ffd500', R: '#b71234', L: '#ff5800', F: '#009b48', B: '#0046ad' };
const UNKNOWN = '#9aa3ab', PLASTIC = '#161b22';
const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const QUARTERS = { '+': 1, '-': -1, '2': 2 };

export function createView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(5.2, 4.6, 8.4); camera.lookAt(0, -0.35, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8792a0, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 6, 5); scene.add(sun);

  let colors = { ...SCHEME };
  const cubies = [];
  const geo = new THREE.BoxGeometry(0.94, 0.94, 0.94);
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const mats = NORMALS.map(() => new THREE.MeshStandardMaterial({ color: PLASTIC, roughness: 0.55 }));
    const mesh = new THREE.Mesh(geo, mats);
    mesh.position.set(x, y, z); mesh.userData.p = [x, y, z];
    scene.add(mesh); cubies.push(mesh);
  }
  // chwytak: piasta + dwa palce; lokalna oś +Y celuje w kostkę
  function makeGripper() {
    const g = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: '#3c4754', roughness: 0.4, metalness: 0.3 });
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.5, 24), steel); hub.position.y = -3.1; g.add(hub);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.3, 0.6), steel); bar.position.y = -2.75; g.add(bar);
    const fingers = [1, -1].map((s) => { const f = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.1, 0.75), steel); f.position.set(s * 1.66, -1.75, 0); f.userData.side = s; g.add(f); return f; });
    g.userData.fingers = fingers; scene.add(g); return g;
  }
  const gA = makeGripper();                     // od dołu, oś y
  const holderB = new THREE.Group(); holderB.rotation.x = Math.PI / 2; scene.add(holderB);
  const gB = makeGripper(); holderB.add(gB);    // z tyłu, oś z (lokalne +Y -> +Z)
  const setOpen = (g, k) => g.userData.fingers.forEach((f) => { f.position.x = f.userData.side * (1.66 + 0.5 * k); });

  let machine = new Machine(SOLVED);
  let angleA = 0, angleB = 0, token = 0;
  function paint() {
    for (const c of cubies) {
      c.position.set(...c.userData.p); c.rotation.set(0, 0, 0);
      NORMALS.forEach((n, i) => {
        const outside = c.userData.p[0] * n[0] + c.userData.p[1] * n[1] + c.userData.p[2] * n[2] === 1;
        c.material[i].color.set(outside ? colors[machine.state[stickerIndex(c.userData.p, n)]] ?? UNKNOWN : PLASTIC);
      });
    }
    gA.rotation.y = angleA; gB.rotation.y = angleB;
    setOpen(gA, machine.openA ? 1 : 0); setOpen(gB, machine.openB ? 1 : 0);
  }
  function render() { renderer.render(scene, camera); }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); render();
  }
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
  function tween(ms, fn) {
    const my = token;
    return new Promise((resolve) => {
      const t0 = performance.now();
      const frame = (now) => {
        if (my !== token) return resolve(false);
        const t = ms <= 0 ? 1 : Math.min(1, (now - t0) / ms);
        fn(ease(t)); render();
        t < 1 ? requestAnimationFrame(frame) : resolve(true);
      };
      requestAnimationFrame(frame);
    });
  }
  const turnOf = (op) => QUARTERS[op[1]] * Math.PI / 2;
  function applyInstant(op) {
    if (op[0] === 'a') angleA += turnOf(op); else if (op[0] === 'b') angleB += turnOf(op);
    machine.step(op);
  }
  async function playOp(op, ms) {
    if (op[0] === 'o' || op[0] === 'c') {
      const g = op[1] === 'a' ? gA : gB, from = op[0] === 'o' ? 0 : 1;
      const ok = await tween(ms, (t) => setOpen(g, from + (1 - 2 * from) * t));
      if (ok) { applyInstant(op); paint(); render(); }
      return ok;
    }
    const isA = op[0] === 'a', angle = turnOf(op);
    const selfOpen = isA ? machine.openA : machine.openB, otherOpen = isA ? machine.openB : machine.openA;
    const moving = selfOpen ? [] : cubies.filter((c) => otherOpen || c.userData.p[isA ? 1 : 2] === -1);
    const pivot = new THREE.Group(); scene.add(pivot); moving.forEach((c) => pivot.attach(c));
    const start = isA ? angleA : angleB;
    const ok = await tween(ms, (t) => {
      pivot.rotation[isA ? 'y' : 'z'] = angle * t;
      if (isA) gA.rotation.y = start + angle * t; else gB.rotation.y = start + angle * t;
    });
    moving.forEach((c) => scene.attach(c)); scene.remove(pivot);
    if (ok) applyInstant(op);
    paint(); render();
    return ok;
  }
  // Stan "logiczny" (L) to prawda o maszynie: zmienia się od razu, gdy program trafia do robota.
  // Obraz (machine, angleA, angleB) goni go animacją; flush() wyrównuje obraz do prawdy.
  const copy = (m) => { const c = new Machine(m.state, { parA: m.parA, parB: m.parB }); c.openA = m.openA; c.openB = m.openB; return c; };
  const L = { machine: copy(machine), angleA: 0, angleB: 0 };
  const cloneL = () => ({ machine: copy(L.machine), angleA: L.angleA, angleB: L.angleB });
  const setL = (v) => { L.machine = copy(v.machine); L.angleA = v.angleA; L.angleB = v.angleB; };
  function stepL(op) { L.machine.step(op); if (op[0] === 'a') L.angleA += turnOf(op); else if (op[0] === 'b') L.angleB += turnOf(op); }
  let queue = [], current = null, running = false, last = null;
  async function pump() {
    if (running) return; running = true;
    while (queue.length) {
      current = queue.shift();
      let ms; try { ms = opTime(current.op, machine, current.timing); } catch { flush(); break; }
      if (queue.length > 12) { flush(); break; }       // mocno w tyle: bez animacji
      if (queue.length > 3) ms *= 0.4;                 // trochę w tyle — nadrabia
      const mine = current;
      const ok = await playOp(current.op, ms).catch(() => false);
      if (!ok || current !== mine) break;              // przerwane przez flush()
      current = null;
    }
    running = false;
    if (queue.length) pump();
  }
  /** wyrównuje obraz do stanu faktycznego (bez animacji) */
  function flush() {
    token++; queue = []; current = null;
    machine = copy(L.machine); angleA = L.angleA; angleB = L.angleB;
    paint(); render();
  }
  paint();
  return {
    resize, render, flush,
    setColors(map) { colors = { ...SCHEME, ...map }; paint(); render(); },
    /** ustawia kostkę (54 litery); ustawienie chwytaków zostaje */
    setState(state) { L.machine.state = state; flush(); },
    forget() { L.machine.state = '?'.repeat(54); flush(); },
    resetGrippers() { setL({ machine: new Machine(L.machine.state), angleA: 0, angleB: 0 }); flush(); },
    snapshot: cloneL,
    restore(snap) { setL(snap); flush(); },
    /** program wysłany do robota: prawda zmienia się od razu, obraz odtwarza go animacją */
    playProgram(program, timing) {
      last = { start: cloneL(), program };
      for (const op of program) {
        try { stepL(op); } catch (e) { console.warn('podgląd 3D: niedozwolona czynność', op, e.message); break; }
        queue.push({ op, timing });
      }
      const my = token;
      return pump().then(() => my === token);
    },
    /** robot zatrzymał ostatni program po `count` czynnościach (i ewentualnie zamknął chwytak) */
    stopAt(count, closeOp) {
      if (!last) return;
      setL(last.start);
      try { for (const op of last.program.slice(0, count)) stepL(op); if (closeOp) stepL(closeOp); } catch (e) { console.warn('podgląd 3D:', e.message); }
      flush();
    },
    get machine() { return machine; },
  };
}

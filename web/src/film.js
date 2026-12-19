// Wizualizacja całego przebiegu w czasie rzeczywistym: włożenie kostki, skan, układanie, skan kontrolny.
// Ruchami steruje prawdziwa logika strony (app.js) podłączona do wirtualnego sterownika (simrobot.js).
import * as THREE from '../vendor/three.module.min.js';
import { App } from './app.js';
import { createSolver } from './solver-client.js';
import { SimRobot, SimTransport, SimCamera, BASE_COLORS } from './simrobot.js';
import { randomState, stickerIndex, mulberry32, FACES } from '../../core/cube.js';
import { Machine } from '../../core/machine.js';
import { SCAN } from '../../core/scanplan.js';
import { DEFAULT_TIMING } from '../../core/timing.js';

const W = 1280, H = 720, DIR = '../cad/out/film/';
const out = document.getElementById('out'), ctx = out.getContext('2d');
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sec = (ms) => (ms / 1000).toFixed(2).replace('.', ',');

// ---------- scena
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#cfd6dc');
const cam = new THREE.PerspectiveCamera(30, W / H, 10, 5000);
cam.position.set(330, 190, 660); cam.lookAt(5, -30, 70);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 2.3); sun.position.set(260, 520, 380); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 50, far: 1500 }); sun.shadow.bias = -0.0015;
scene.add(sun);

function parseStl(buf) {
  const dv = new DataView(buf), n = dv.getUint32(80, true), pos = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
const MAT = {
  druk: new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.75 }),
  drukB: new THREE.MeshStandardMaterial({ color: '#2f6fd6', roughness: 0.7 }),
  silnik: new THREE.MeshStandardMaterial({ color: '#2a2d31', roughness: 0.45, metalness: 0.5 }),
  podstawa: new THREE.MeshStandardMaterial({ color: '#39424d', roughness: 0.8 }),
  mdf: new THREE.MeshStandardMaterial({ color: '#c8ab82', roughness: 0.95 }),
  telefon: new THREE.MeshStandardMaterial({ color: '#15181c', roughness: 0.35, metalness: 0.3 }),
  ekran: new THREE.MeshStandardMaterial({ color: '#0b1a33', emissive: '#3d7bff', emissiveIntensity: 0.35, roughness: 0.2 }),
  pcb: new THREE.MeshStandardMaterial({ color: '#0d6b5c', roughness: 0.6 }),
  bialy: new THREE.MeshStandardMaterial({ color: '#f3f3ef', roughness: 0.6 }),
};
const geo = {}; let K = null;
function mesh(name, mat) { const m = new THREE.Mesh(geo[name], mat); m.castShadow = m.receiveShadow = true; return m; }

// ---------- chwytak z prawdziwą kinematyką (korba -> pierścień -> ogony palców)
function makeGripper(matrix) {
  const root = new THREE.Group(); root.matrixAutoUpdate = false; root.matrix.copy(matrix); scene.add(root);
  root.add(mesh('rama', MAT.druk), mesh('silniki', MAT.silnik));
  const hub = new THREE.Group(); root.add(hub); hub.add(mesh('piasta', MAT.drukB));
  const pivots = [0, Math.PI].map((turn) => {
    const wrap = new THREE.Group(); wrap.rotation.z = turn; hub.add(wrap);
    const pivot = new THREE.Group(); pivot.position.set(K.PIVOT_X, 0, K.PIVOT_Z); wrap.add(pivot);
    const f = mesh('palec', MAT.drukB); f.position.set(-K.PIVOT_X, 0, -K.PIVOT_Z); pivot.add(f);
    return pivot;
  });
  const ring = mesh('pierscien', MAT.druk); root.add(ring);
  const crankPivot = new THREE.Group(); crankPivot.position.set(K.YOKE_X, 0, K.ZC); root.add(crankPivot);
  const crank = mesh('korba', MAT.silnik); crank.position.set(-K.YOKE_X, 0, -K.ZC); crankPivot.add(crank);
  const under = (t) => K.PIVOT_Z - K.TAIL_R / Math.cos(t) + (K.PIVOT_X - K.RING_R) * Math.tan(t);
  const g = { f: 0, angle: 0, hand: 0 };
  g.apply = () => {
    const lift = K.LIFT * (1 - Math.cos(Math.PI * g.f)) / 2, target = K.RING_TOP + lift;
    let lo = 0, hi = K.THETA * Math.PI / 180;
    if (target > under(0)) { for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (under(mid) < target) lo = mid; else hi = mid; } } else lo = 0;
    const theta = Math.max(lo, g.hand * K.THETA * Math.PI / 180);       // hand: palce rozchylone ręką
    pivots.forEach((p) => { p.rotation.y = theta; });
    ring.position.z = lift; crankPivot.rotation.y = Math.PI * g.f; hub.rotation.z = g.angle;
  };
  return g;
}

// ---------- kostka
const PLASTIC = '#101215', NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const rgb = (c) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;
const cubeRoot = new THREE.Group(); scene.add(cubeRoot);
const cubies = [];
function makeCube() {
  const s = K.CUBE / 3, g = new THREE.BoxGeometry(s - 0.7, s - 0.7, s - 0.7);
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const m = new THREE.Mesh(g, NORMALS.map(() => new THREE.MeshStandardMaterial({ color: PLASTIC, roughness: 0.4 })));
    m.castShadow = true; m.userData.p = [x, y, z]; cubeRoot.add(m); cubies.push(m);
  }
}
function paintCube(state) {
  const s = K.CUBE / 3;
  for (const c of cubies) {
    c.position.set(...c.userData.p.map((v) => v * s)); c.rotation.set(0, 0, 0);
    NORMALS.forEach((n, i) => {
      const outside = c.userData.p[0] * n[0] + c.userData.p[1] * n[1] + c.userData.p[2] * n[2] === 1;
      c.material[i].color.set(outside ? rgb(BASE_COLORS[state[stickerIndex(c.userData.p, n)]]) : PLASTIC);
    });
  }
}

// ---------- animacja czynności maszyny (czas rzeczywisty)
let gA, gB, shadow = null, anim = null;
const QUARTERS = { '+': 1, '-': -1, '2': 2 };
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
function finishAnim() {
  if (!anim) return;
  const { op, pivot, moving, g, from } = anim;
  if (pivot) { moving.forEach((c) => cubeRoot.attach(c)); cubeRoot.remove(pivot); g.angle = from + QUARTERS[op[1]] * Math.PI / 2; }
  else g.f = op[0] === 'o' ? 1 : 0;
  shadow.step(op); paintCube(shadow.state); g.apply(); anim = null;
}
function startOp(op, ms) {
  finishAnim();
  const g = ((op[0] === 'o' || op[0] === 'c') ? op[1] : op[0]) === 'a' ? gA : gB;
  if (op[0] === 'o' || op[0] === 'c') { anim = { op, ms, t0: performance.now(), g }; return; }
  const isA = op[0] === 'a', selfOpen = isA ? shadow.openA : shadow.openB, otherOpen = isA ? shadow.openB : shadow.openA;
  const moving = selfOpen ? [] : cubies.filter((c) => otherOpen || c.userData.p[isA ? 1 : 2] === -1);
  const pivot = new THREE.Group(); cubeRoot.add(pivot); moving.forEach((c) => pivot.attach(c));
  anim = { op, ms, t0: performance.now(), g, pivot, moving, from: g.angle, axis: isA ? 'y' : 'z' };
}
function stepAnim(now) {
  if (!anim) return;
  const t = Math.min(1, (now - anim.t0) / anim.ms), e = ease(t);
  if (anim.pivot) { const a = QUARTERS[anim.op[1]] * Math.PI / 2 * e; anim.pivot.rotation[anim.axis] = a; anim.g.angle = anim.from + a; }
  else anim.g.f = anim.op[0] === 'o' ? e : 1 - e;
  anim.g.apply();
  if (t >= 1) finishAnim();
}

// ---------- napisy i stoper (rysowane na tym samym płótnie, więc trafiają do nagrania)
const hud = { caption: '', sub: '', clock0: null, clockEnd: null, splits: [], net: new Array(54).fill(null), moves: '', flash: 0, verdict: '' };
const NET = [['U', 0, 3], ['L', 3, 0], ['F', 3, 3], ['R', 3, 6], ['B', 3, 9], ['D', 6, 3]];
const FONT = '"Avenir Next", "Segoe UI Variable", "Noto Sans", Roboto, system-ui, sans-serif';
function panel(x, y, w, h) { ctx.fillStyle = 'rgba(246,248,249,0.92)'; ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); }
function drawHud(now) {
  ctx.textBaseline = 'alphabetic';
  // stoper
  const t = hud.clock0 === null ? 0 : (hud.clockEnd ?? now) - hud.clock0;
  const ph = 96 + hud.splits.length * 26;
  panel(W - 296, 20, 276, ph);
  ctx.fillStyle = '#142233'; ctx.textAlign = 'right';
  ctx.font = `700 60px ${FONT}`; ctx.fillText(sec(t), W - 74, 82);
  ctx.font = `600 26px ${FONT}`; ctx.fillText('s', W - 40, 82);
  ctx.font = `500 17px ${FONT}`;
  hud.splits.forEach(([label, ms], i) => {
    ctx.textAlign = 'left'; ctx.fillStyle = '#52606e'; ctx.fillText(label, W - 276, 116 + i * 26);
    ctx.textAlign = 'right'; ctx.fillStyle = '#142233'; ctx.fillText(sec(ms) + ' s', W - 40, 116 + i * 26);
  });
  // opis etapu
  if (hud.caption) {
    ctx.font = `700 26px ${FONT}`; const w1 = ctx.measureText(hud.caption).width;
    ctx.font = `500 18px ${FONT}`; const w2 = hud.sub ? ctx.measureText(hud.sub).width : 0;
    panel(20, H - (hud.sub ? 96 : 68), Math.max(w1, w2) + 40, hud.sub ? 76 : 48);
    ctx.textAlign = 'left'; ctx.fillStyle = hud.verdict === 'ok' ? '#0a7f43' : hud.verdict === 'bad' ? '#c4122f' : '#142233';
    ctx.font = `700 26px ${FONT}`; ctx.fillText(hud.caption, 40, H - (hud.sub ? 62 : 34));
    if (hud.sub) { ctx.fillStyle = '#52606e'; ctx.font = `500 18px ${FONT}`; ctx.fillText(hud.sub, 40, H - 34); }
  }
  // siatka naklejek widzianych przez kamerę + lista ruchów
  if (hud.net.some(Boolean)) {
    const c = 17, x0 = 20, y0 = 20; panel(x0, y0, 12 * c + 24, 9 * c + 24 + (hud.moves ? 58 : 0));
    for (const [f, r0, c0] of NET) for (let i = 0; i < 9; i++) {
      const col = hud.net[FACES.indexOf(f) * 9 + i];
      ctx.fillStyle = col ? rgb(col) : '#c5cdd4';
      ctx.fillRect(x0 + 12 + (c0 + (i % 3)) * c, y0 + 12 + (r0 + Math.floor(i / 3)) * c, c - 2, c - 2);
    }
    if (hud.moves) {
      ctx.fillStyle = '#142233'; ctx.textAlign = 'left'; ctx.font = `600 14px ${FONT}`;
      const words = hud.moves.split(' '), half = Math.ceil(words.length / 2);
      ctx.fillText(words.slice(0, half).join(' '), x0 + 12, y0 + 9 * c + 40); ctx.fillText(words.slice(half).join(' '), x0 + 12, y0 + 9 * c + 62);
    }
  }
  ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(20,34,51,0.65)'; ctx.font = `600 15px ${FONT}`;
  ctx.fillText('czas rzeczywisty, prędkość 100%', W - 24, H - 22);
}
function frame(now) {
  stepAnim(now);
  if (hud.flash > 0) hud.flash = Math.max(0, hud.flash - 0.06);
  MAT.ekran.emissiveIntensity = 0.35 + 2.2 * hud.flash;
  renderer.render(scene, cam);
  ctx.drawImage(renderer.domElement, 0, 0, W, H);
  drawHud(now);
  requestAnimationFrame(frame);
}

// ---------- przebieg
const solver = createSolver();
let playing = false;
async function tweenFn(ms, fn) { const t0 = performance.now(); for (;;) { const t = Math.min(1, (performance.now() - t0) / ms); fn(t); if (t >= 1) return; await new Promise(requestAnimationFrame); } }

async function play() {
  if (playing) return; playing = true; $('play').disabled = true; $('rec').disabled = true;
  const rng = mulberry32(+$('seed').value || 1);
  const sim = new SimRobot(randomState(rng), { speedup: 1e6, rng });
  const app = new App({ solver });
  Object.assign(hud, { caption: 'Maszyna włączona i wyzerowana', sub: '', clock0: null, clockEnd: null, splits: [], net: new Array(54).fill(null), moves: '', verdict: '' });
  gA.f = gB.f = gA.angle = gB.angle = 0; gA.apply(); gB.apply(); anim = null;
  shadow = new Machine(sim.machine.state); paintCube(shadow.state);
  cubeRoot.position.set(40, 210, 150); cubeRoot.rotation.set(0.5, 0.7, 0.2); cubeRoot.visible = true;
  await app.connect(new SimTransport(sim)); await app.prepare(); await app.confirmZero();
  sim.speedup = 1; sim.onOp = (op, ms) => startOp(op, ms);

  // 1. człowiek wkłada pomieszaną kostkę (palce rozchylone ręką, silniki stoją)
  await sleep(700);
  hud.caption = 'Wkładanie pomieszanej kostki'; hud.sub = 'palce rozchylone ręką, trzyma je gumka';
  const from = cubeRoot.position.clone(), rot = cubeRoot.rotation.clone();
  await tweenFn(2600, (t) => {
    const e = ease(t);
    cubeRoot.position.set(from.x * (1 - e), from.y * (1 - e), from.z * (1 - e));
    cubeRoot.rotation.set(rot.x * (1 - e), rot.y * (1 - e), rot.z * (1 - e));
    const h = t < 0.25 ? t / 0.25 : t > 0.82 ? Math.max(0, (1 - t) / 0.18) : 1;
    gA.hand = gB.hand = ease(h); gA.apply(); gB.apply();
  });
  cubeRoot.position.set(0, 0, 0); cubeRoot.rotation.set(0, 0, 0); gA.hand = gB.hand = 0; gA.apply(); gB.apply();
  await sleep(600);

  // 2. skan: trzy zdjęcia, między nimi maszyna przekłada kostkę
  let shot = 0, verifying = false;
  const base = new SimCamera(sim, rng);
  const camera = { async sample() {
    await sleep(180);                                   // obraz uspokaja się po ruchu, jak w prawdziwej kamerze
    const s = await base.sample(); hud.flash = 1;
    const k = shot % 3; shot++;
    hud.sub = `zdjęcie ${k + 1} z 3: ścianka górna i przednia`;
    if (!verifying) SCAN.maps[k].forEach((idx, i) => { hud.net[idx] = s[i]; });
    return s;
  } };
  hud.caption = 'Skan kostki'; hud.sub = 'dotknięcie „Skanuj kostkę"';
  hud.clock0 = performance.now();
  await app.scan(camera);
  const tScan = performance.now();
  hud.splits.push(['Skan i plan', tScan - hud.clock0]);
  hud.moves = app.plan.moves.join(' ');
  hud.caption = `Plan: ${app.plan.moves.length} ruchów, ${app.plan.program.length} czynności`; hud.sub = `przewidywany czas ${sec(app.plan.timeMs)} s`;
  await sleep(900);                                     // człowiek dotyka „Ułóż kostkę"

  // 3. układanie
  const tStart = performance.now();
  hud.splits.push(['Start (dotknięcie)', tStart - tScan]);
  const off = app.on(() => {
    if (app.state === 'running') { hud.caption = 'Układanie'; hud.sub = `${app.progress.index} z ${app.progress.total} czynności`; }
    if (app.state === 'verifying' && !verifying) { verifying = true; shot = 0; hud.splits.push(['Układanie', performance.now() - tStart]); hud.tVerify = performance.now(); hud.caption = 'Skan kontrolny'; hud.sub = ''; }
  });
  await app.start(camera);
  off(); finishAnim();
  hud.clockEnd = performance.now();
  hud.splits.push(['Skan kontrolny', hud.clockEnd - hud.tVerify]);
  hud.verdict = app.state === 'done' ? 'ok' : 'bad';
  hud.caption = app.state === 'done' ? 'Kostka ułożona' : 'Kostka nieułożona';
  hud.sub = `razem ${sec(hud.clockEnd - hud.clock0)} s, samo układanie ${sec(app.elapsedMs)} s`;
  playing = false; $('play').disabled = false; $('rec').disabled = false; $('play').textContent = 'Odtwórz od nowa';
}

async function record() {
  const stream = out.captureStream(60);
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 }), chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start(); await play(); await sleep(2000); rec.stop(); await done;
  const a = $('dl'); a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' })); a.download = 'robot-kostka.webm'; a.hidden = false; a.textContent = 'Pobierz nagranie (WebM)';
}

async function init() {
  K = await (await fetch(DIR + 'film.json')).json();
  await Promise.all(K.parts.map(async (n) => { geo[n] = parseStl(await (await fetch(`${DIR}${n}.stl`)).arrayBuffer()); }));
  const stat = [['podstawy', MAT.podstawa], ['stojak', MAT.podstawa], ['telefon', MAT.telefon], ['ekran', MAT.ekran], ['tacka', MAT.podstawa], ['plytki', MAT.pcb], ['stykowa', MAT.bialy], ['plyta', MAT.mdf]];
  for (const [n, m] of stat) scene.add(mesh(n, m));
  gA = makeGripper(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
  gB = makeGripper(new THREE.Matrix4());
  gA.apply(); gB.apply();
  makeCube(); cubeRoot.visible = false;
  requestAnimationFrame(frame);
  await solver.best(randomState(mulberry32(1)), DEFAULT_TIMING, { parA: 0, parB: 0 }).catch(() => {});   // rozgrzanie algorytmu
  $('play').disabled = false; $('play').textContent = 'Odtwórz'; $('rec').disabled = !window.MediaRecorder;
  $('play').onclick = play; $('rec').onclick = record;
  window.__film = { play, hud, get anim() { return anim; }, cam, scene };
}
init();

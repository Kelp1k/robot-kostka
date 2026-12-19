// Spina logikę (app.js) z ekranem: przyciski, komunikaty, podgląd 3D, kamera.
import { App } from './app.js';
import { createSolver } from './solver-client.js';
import { createView, SCHEME } from './view3d.js';
import { BleTransport, bluetoothAvailable } from './transport.js';
import { SimRobot, SimTransport, SimCamera } from './simrobot.js';
import { PhoneCamera, saveQuads, DEFAULT_QUADS, cellOf } from './camera.js';
import { FACES, randomState } from '../../core/cube.js';
import { SCAN } from '../../core/scanplan.js';
import { programTime } from '../../core/timing.js';

const $ = (id) => document.getElementById(id);
const app = new App({ solver: createSolver() });
const view = createView($('view'));
const phoneCamera = new PhoneCamera($('video'));
let sim = null, camera = null, showCam = false, runStart = 0, ticking = false;
let previewing = null;   // ustawienie chwytaków sprzed pokazu ruchów

const STEP_OF = { disconnected: 'connect', offline: 'connect', setup: 'zero', zero: 'zero', ready: 'scan', scanning: 'scan', 'scan-invalid': 'scan' };
const ORDER = ['connect', 'zero', 'scan', 'solve'];
const sec = (ms) => (ms / 1000).toFixed(1).replace('.', ',');

function say(text, kind = '') { $('message').textContent = text; $('message').dataset.kind = kind; }
function fail(e) { console.error(e); say(String(e.message || e).replace(/^err /, 'Robot odrzucił polecenie: '), 'bad'); }
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };

// --- kolory naklejek na ekranie: litera ścianki -> kolor wzorcowy najbliższy temu, co widziała kamera
function displayColors() {
  if (!app.samples) return { ...SCHEME };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const pairs = [];
  [...FACES].forEach((f, i) => { const c = app.samples[i * 9 + 4]; for (const [name, h] of Object.entries(SCHEME)) { const s = hex(h); pairs.push([Math.hypot(c[0] - s[0], c[1] - s[1], c[2] - s[2]), f, name]); } });
  pairs.sort((a, b) => a[0] - b[0]);
  const out = {}, used = new Set();
  for (const [, f, name] of pairs) if (!(f in out) && !used.has(name)) { out[f] = SCHEME[name]; used.add(name); }
  return out;
}

// --- siatka naklejek
const NET = [['U', 0, 3], ['L', 3, 0], ['F', 3, 3], ['R', 3, 6], ['B', 3, 9], ['D', 6, 3]];
function drawNet() {
  const net = $('net'); net.textContent = '';
  if (!app.stickers) return;
  const colors = displayColors(), cells = Array.from({ length: 108 }, () => null);
  for (const [f, r0, c0] of NET) for (let i = 0; i < 9; i++) cells[(r0 + Math.floor(i / 3)) * 12 + c0 + (i % 3)] = FACES.indexOf(f) * 9 + i;
  const suspects = new Set(app.invalid?.suspects ?? []);
  for (const idx of cells) {
    const b = document.createElement('button'); b.type = 'button';
    if (idx === null) { b.className = 'gap'; b.disabled = true; b.tabIndex = -1; }
    else {
      const face = app.stickers[idx];
      b.style.background = colors[face]; b.dataset.suspect = suspects.has(idx);
      b.setAttribute('aria-label', `Naklejka ${idx + 1}, ścianka ${face}`);
      if (idx % 9 === 4) b.disabled = true;
      else b.onclick = guard(async () => { endPreview(); await app.setSticker(idx, FACES[(FACES.indexOf(app.stickers[idx]) + 1) % 6]); view.setState(app.stickers); });
    }
    net.append(b);
  }
}

// --- pola pomiarowe na obrazie z kamery (elementy budowane raz; przeciąganie zmienia tylko ich położenie)
const NS = 'http://www.w3.org/2000/svg';
let overlayParts = null;
function drawOverlay() {
  const svg = $('overlay');
  if (!overlayParts) {
    const make = (tag, cls) => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); svg.append(e); return e; };
    overlayParts = [0, 1].map((qi) => ({
      poly: make('polygon', 'grid'),
      cells: Array.from({ length: 9 }, () => make('rect', 'cell')),
      handles: [0, 1, 2, 3].map((pi) => {
        const h = make('ellipse', 'handle'); h.setAttribute('rx', 3.6); h.setAttribute('ry', 4.5);
        h.onpointerdown = (e) => { h.setPointerCapture(e.pointerId); h.dataset.drag = '1'; };
        h.onpointermove = (e) => {
          if (!h.dataset.drag) return;
          const box = svg.getBoundingClientRect(), clamp = (v) => Math.min(1, Math.max(0, v));
          phoneCamera.quads[qi][pi] = [clamp((e.clientX - box.left) / box.width), clamp((e.clientY - box.top) / box.height)];
          drawOverlay();
        };
        h.onpointerup = h.onpointercancel = () => { delete h.dataset.drag; saveQuads(phoneCamera.quads); };
        return h;
      }),
    }));
  }
  phoneCamera.quads.forEach((quad, qi) => {
    const part = overlayParts[qi];
    part.poly.setAttribute('points', quad.map((p) => `${p[0] * 100},${p[1] * 100}`).join(' '));
    part.cells.forEach((rect, k) => {
      const { centre, half } = cellOf(quad, Math.floor(k / 3), k % 3);
      rect.setAttribute('x', (centre[0] - half[0]) * 100); rect.setAttribute('y', (centre[1] - half[1]) * 100);
      rect.setAttribute('width', half[0] * 200); rect.setAttribute('height', half[1] * 200);
    });
    part.handles.forEach((h, pi) => { h.setAttribute('cx', quad[pi][0] * 100); h.setAttribute('cy', quad[pi][1] * 100); });
  });
}

// --- stoper
function tick() {
  if (app.state !== 'running') { ticking = false; return; }
  $('time').innerHTML = `${sec(performance.now() - runStart)}<small>s</small>`;
  requestAnimationFrame(tick);
}

function render() {
  const s = app.state, step = STEP_OF[s] ?? 'solve', P = $('primary'), S = $('secondary');
  [...$('steps').children].forEach((li) => { li.dataset.now = li.dataset.step === step; li.dataset.done = ORDER.indexOf(li.dataset.step) < ORDER.indexOf(step); });
  $('link').dataset.on = !['disconnected', 'offline'].includes(s);
  $('link').textContent = s === 'offline' ? 'rozłączono' : s === 'disconnected' ? 'niepołączony' : sim ? 'symulator' : 'połączony';
  P.disabled = false; P.dataset.kind = ''; S.hidden = true;
  $('zeroPanel').hidden = s !== 'zero';
  $('editor').hidden = !(app.stickers && ['scan-invalid', 'planned'].includes(s));
  $('movesPanel').hidden = !(app.plan && ['planned', 'running', 'stopped', 'done', 'failed', 'verifying'].includes(s));
  const useCam = !sim && phoneCamera.running && (showCam || s === 'scanning' || s === 'verifying');
  $('camwrap').hidden = !useCam; $('toggleCam').hidden = sim || !phoneCamera.running || s === 'scanning' || s === 'verifying';
  $('toggleCam').textContent = showCam ? 'Pokaż kostkę 3D' : 'Pokaż kamerę';
  const p = app.progress; $('bar').style.width = p.total ? `${(100 * p.index) / p.total}%` : '0';
  if (app.plan) $('moves').textContent = app.plan.moves.join(' ') || 'Kostka jest już ułożona.';
  const summary = app.plan ? `${app.plan.moves.length} ruchów kostki, ${app.plan.program.length} czynności maszyny` : '';

  switch (s) {
    case 'disconnected':
      P.textContent = 'Połącz z robotem'; S.hidden = false; S.textContent = 'Wypróbuj bez robota';
      $('time').textContent = '–'; $('summary').textContent = 'Włącz zasilanie robota i połącz się przez Bluetooth.';
      if (!bluetoothAvailable()) { P.disabled = true; say('Ta przeglądarka nie ma Bluetooth dla stron. Otwórz stronę w Chrome na Androidzie albo wypróbuj symulator.'); }
      break;
    case 'offline': P.textContent = 'Połącz ponownie'; say('Połączenie przerwane. Robot dokończy rozpoczęte układanie sam.', 'bad'); break;
    case 'setup': P.textContent = 'Włącz silniki'; $('time').textContent = '–'; $('summary').textContent = 'Silniki otwierania dojadą do zderzaka i wrócą; palce zostają zamknięte.';
      say(app.notice ?? 'Wyjmij kostkę z chwytaków przed włączeniem silników.', app.notice ? 'bad' : ''); break;
    case 'zero': P.textContent = 'Chwytaki ustawione'; $('summary').textContent = ''; say(''); break;
    case 'ready': P.textContent = 'Skanuj kostkę'; $('time').textContent = '–'; $('summary').textContent = 'Włóż kostkę między palce. Skan to trzy zdjęcia, ok. 4 s.'; break;
    case 'scanning': P.textContent = 'Skanuję…'; P.disabled = true; S.hidden = false; S.textContent = 'Stop'; say(''); break;
    case 'scan-invalid': P.textContent = 'Popraw naklejki'; P.disabled = true; S.hidden = false; S.textContent = 'Skanuj ponownie';
      $('time').textContent = '–'; $('summary').textContent = ''; say(`Tego układu nie da się ułożyć. ${app.invalid.message}`, 'bad'); break;
    case 'planned': P.textContent = app.pending ? 'Przeliczam plan…' : 'Ułóż kostkę'; P.disabled = !app.canStart; S.hidden = false; S.textContent = 'Skanuj ponownie';
      $('time').innerHTML = `≈ ${sec(app.plan.timeMs)}<small>s</small>`; $('summary').textContent = summary; say('Skan poprawny.', 'good'); break;
    case 'running': P.textContent = 'Stop'; P.dataset.kind = 'stop'; $('summary').textContent = `${p.index} z ${p.total} czynności`; say('');
      if (!ticking) { ticking = true; requestAnimationFrame(tick); } break;
    case 'verifying': P.textContent = 'Stop'; P.dataset.kind = 'stop'; $('time').innerHTML = `${sec(app.elapsedMs)}<small>s</small>`; $('summary').textContent = 'Skan kontrolny'; break;
    case 'done': P.textContent = 'Skanuj następną'; $('time').innerHTML = `${sec(app.elapsedMs)}<small>s</small>`; $('summary').textContent = summary;
      say(app.verified === null ? 'Program wykonany (bez skanu kontrolnego).' : 'Kostka ułożona.', 'good'); break;
    case 'failed': P.textContent = 'Skanuj ponownie'; $('time').innerHTML = `${sec(app.elapsedMs)}<small>s</small>`;
      S.hidden = false; S.textContent = 'Ustaw chwytaki od nowa';
      say('Kostka nieułożona. Silnik zgubił kroki albo kostka przesunęła się w palcach. Jeśli palce stoją krzywo, ustaw chwytaki od nowa; zmniejsz prędkość i skanuj ponownie.', 'bad'); break;
    case 'stopped': P.textContent = 'Skanuj ponownie'; $('summary').textContent = p.total ? `Zatrzymano po ${p.index} z ${p.total} czynności` : '';
      say('Zatrzymano. Chwytaki są zamknięte.', 'bad'); break;
  }
  if (['scan-invalid', 'planned'].includes(s)) drawNet();
  // etap zakończony: obraz 3D ma pokazywać stan faktyczny, nawet gdy animacja nie nadążyła
  if (!previewing && ['planned', 'scan-invalid', 'done', 'failed', 'stopped'].includes(s)) view.flush();
}

// --- akcje
async function scan() {
  if (sim) { if (['done', 'failed'].includes(app.state)) sim.machine.state = randomState(); }
  else if (!phoneCamera.running) {
    // pierwszy raz: najpierw podgląd z polami do ustawienia, skan dopiero po drugim dotknięciu
    await phoneCamera.start(); drawOverlay(); showCam = true; render();
    say('Ustaw górne pole na górnej ściance kostki, dolne na przedniej (przeciągnij narożniki). Potem dotknij „Skanuj kostkę".');
    return;
  }
  endPreview(); view.forget();
  await app.scan(camera);
  if (app.stickers) { view.setColors(displayColors()); view.setState(app.stickers); }
}
async function connect(transport) {
  await app.connect(transport);
  const mask = +(localStorage.getItem('kostka-kierunki') || 0);
  if (mask && !sim && app.state === 'setup') await app.setDirections(mask);   // tylko gdy robot stoi
}

$('primary').onclick = guard(async () => {
  switch (app.state) {
    case 'disconnected': camera = phoneCamera; return connect(new BleTransport());
    case 'offline': return connect(sim ? new SimTransport(sim) : new BleTransport(app.transport.device));
    case 'setup': view.resetGrippers(); return app.prepare();
    case 'zero': return app.confirmZero();
    case 'running': case 'verifying': return app.stop();
    case 'planned': runStart = performance.now(); return app.start(camera);
    default: return scan();
  }
});
$('secondary').onclick = guard(async () => {
  if (app.state === 'disconnected') { sim = new SimRobot(randomState()); camera = new SimCamera(sim); return connect(new SimTransport(sim)); }
  if (app.state === 'scanning') return app.stop();
  if (app.state === 'failed') { view.resetGrippers(); return app.rezero(); }
  return scan();
});
$('toggleCam').onclick = () => { showCam = !showCam; render(); };
function endPreview() { if (!previewing) return; view.restore(previewing); previewing = null; }
$('preview').onclick = () => {
  if (app.state !== 'planned') return;
  endPreview(); view.setState(app.stickers); previewing = view.snapshot();
  view.playProgram(app.plan.program, app.timing).then((whole) => { if (whole && app.state === 'planned') setTimeout(endPreview, 1200); });
};
$('zeroPanel').addEventListener('click', guard(async (e) => { const j = e.target.dataset?.jog; if (!j) return; const [axis, n] = j.split(','); await app.jog(axis, +n); }));
$('speed').oninput = () => { $('speedOut').textContent = $('speed').value + '%'; };
$('speed').onchange = guard(async () => { await app.setSpeed($('speed').value / 100); });   // plan przeliczamy po puszczeniu suwaka
$('rezero').onclick = guard(async () => { view.resetGrippers(); await app.rezero(); });
$('resetQuads').onclick = () => { phoneCamera.quads = structuredClone(DEFAULT_QUADS); saveQuads(phoneCamera.quads); drawOverlay(); };
document.querySelectorAll('[data-dir]').forEach((box) => {
  const saved = +(localStorage.getItem('kostka-kierunki') || 0); box.checked = !!(saved & +box.dataset.dir);
  box.onchange = guard(async () => { let m = 0; document.querySelectorAll('[data-dir]').forEach((b) => { if (b.checked) m |= +b.dataset.dir; });
    localStorage.setItem('kostka-kierunki', m);
    if (!app.robot || sim || !['setup', 'zero', 'ready', 'planned', 'scan-invalid', 'done', 'failed', 'stopped'].includes(app.state)) return;
    await app.setDirections(m);
    if (app.state !== 'setup') { view.resetGrippers(); await app.prepare(); }   // po zmianie kierunku ustawiamy maszynę od nowa
  });
});

app.onProgram = (program, timing) => { endPreview(); view.playProgram(program, timing); };
app.onStopped = (count, close) => view.stopAt(count, close);
app.on(render);
addEventListener('resize', () => view.resize());
view.resize(); render();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
window.__app = app; window.__view = view; window.__sim = () => sim;   // do diagnostyki z konsoli
void SCAN; void programTime;

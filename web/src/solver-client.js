export function createSolver() {
  const worker = new Worker(new URL('./solver.worker.js', import.meta.url), { type: 'module' });
  const waiting = new Map(); let next = 1;
  worker.onmessage = (e) => { const w = waiting.get(e.data.id); waiting.delete(e.data.id); if (!w) return; e.data.error ? w.reject(new Error(e.data.error)) : w.resolve(e.data.result); };
  return { best: (state, timing, start) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ id, state, timing: { ...timing }, start }); }) };
}

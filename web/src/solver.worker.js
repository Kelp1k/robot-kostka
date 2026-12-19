// Algorytm dwufazowy liczy się w osobnym wątku, żeby strona się nie zacinała.
import { initSolver, best } from '../../core/solve.js';
const ready = initSolver();
self.onmessage = async (e) => {
  const { id, state, timing, start } = e.data;
  try { await ready; self.postMessage({ id, result: best(state, timing, start) }); }
  catch (err) { self.postMessage({ id, error: err.message }); }
};

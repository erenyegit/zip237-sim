// Runs the exact block-by-block engine off the main thread.
import { simulateFast } from '../src/zip237.js';

self.onmessage = (e) => {
  const { id, opts } = e.data;
  try {
    const t0 = performance.now();
    const result = simulateFast(opts);
    self.postMessage({ id, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};

import { createHash } from 'node:crypto';
import { Engine } from '../src/engine.ts';

// Test options for the expensive render checks: `npm test` sets
// FLOWCAST_FAST and skips them for a quick local loop; `npm run test:full`
// and CI run everything.
export const SLOW = process.env.FLOWCAST_FAST ? { skip: 'slow, runs in npm run test:full and CI' } : {};

/** Render [n0, n0 + frames) with the given block size(s). */
export function renderRange(params, n0, frames, blocks = [128]) {
  const engine = new Engine(params);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  let i = 0, b = 0;
  while (i < frames) {
    const n = Math.min(blocks[b++ % blocks.length], frames - i);
    engine.render(L.subarray(i, i + n), R.subarray(i, i + n), n0 + i, n);
    i += n;
  }
  return { L, R };
}

export function sha256(L, R) {
  return createHash('sha256')
    .update(Buffer.from(L.buffer, L.byteOffset, L.byteLength))
    .update(Buffer.from(R.buffer, R.byteOffset, R.byteLength))
    .digest('hex');
}

/** Index of the first differing sample (comparing raw bits), or -1. */
export function firstDiff(a, b) {
  const ua = new Uint32Array(a.buffer, a.byteOffset, a.length);
  const ub = new Uint32Array(b.buffer, b.byteOffset, b.length);
  for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) return i;
  return -1;
}

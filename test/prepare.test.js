import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/engine.js';
import { shuffleParams } from '../src/shuffle.js';
import { DEFAULT_PARAMS } from '../src/schema.js';

const N0 = 1_234_567_891 * 1000 + 12345;

function play(e, n0, frames) {
  const L = new Float32Array(frames), R = new Float32Array(frames);
  const bl = new Float32Array(128), br = new Float32Array(128);
  for (let i = 0; i < frames; i += 128) {
    e.render(bl, br, n0 + i, 128);
    L.set(bl, i); R.set(br, i);
  }
  return { L, R };
}

// The render worker builds a new station in slices while the old one plays,
// then switches without a jump: the result must be what a fresh listener hears.
test('a sliced rebuild (prepare) gives exactly what a jump gives', () => {
  for (const params of [DEFAULT_PARAMS, shuffleParams(7), shuffleParams(123456789)]) {
    const fresh = play(new Engine(params), N0, 128 * 188);
    const e = new Engine(params);
    let slices = 0;
    for (const _ of e.prepare(N0)) slices++; // eslint-disable-line no-unused-vars
    assert.ok(slices > 10, 'the rebuild is cut into slices');
    assert.equal(e.playhead, N0);
    const sliced = play(e, N0, 128 * 188);
    assert.deepEqual(sliced.L, fresh.L);
    assert.deepEqual(sliced.R, fresh.R);
  }
});

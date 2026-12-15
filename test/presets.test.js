import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.js';
import { PRESETS } from '../src/presets.js';
import { resolveParams } from '../src/schema.js';
import { encodeParams, decodeParams } from '../src/share.js';
import { shuffleParams } from '../src/shuffle.js';

const N0 = 555_555_555 * 1000 + 777;

function loudness(p) {
  const { L, R } = renderRange(p, N0, 4 * SR);
  let peak = 0, sum = 0;
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    sum += L[i] * L[i] + R[i] * R[i];
  }
  return { peak, rms: Math.sqrt(sum / (2 * L.length)) };
}

for (const [i, preset] of PRESETS.entries()) {
  test(`preset ${i} "${preset.name}" plays, is sane and survives late joins`, () => {
    const p = resolveParams(preset);
    const { peak, rms } = loudness(p);
    assert.ok(peak > 0.1 && peak <= 1, `peak ${peak}`);
    assert.ok(rms > 0.01 && rms < 0.5, `rms ${rms}`);
    assert.ok(encodeParams(p).length <= 8, 'a preset encodes to its index');
    const ref = renderRange(p, N0, 2 * SR);
    const late = renderRange(p, N0 + 12345, 2 * SR - 12345);
    assert.equal(firstDiff(ref.L.subarray(12345), late.L), -1);
  });
}

test('shuffle is deterministic, valid and audible', () => {
  assert.deepEqual(shuffleParams(42), shuffleParams(42));
  assert.notDeepEqual(shuffleParams(42), shuffleParams(43));
  for (let n = 0; n < 6; n++) {
    const p = shuffleParams(n * 104729);
    assert.deepEqual(resolveParams(p), p);
    assert.deepEqual(decodeParams(encodeParams(p)), p);
    const { peak, rms } = loudness(p);
    assert.ok(peak > 0.05 && peak <= 1 && rms > 0.005, `shuffle ${n}: peak ${peak} rms ${rms}`);
  }
});

test('presets differ from each other', () => {
  const hashes = PRESETS.map(p => { const r = renderRange(resolveParams(p), N0, SR / 2); return sha256(r.L, r.R); });
  assert.equal(new Set(hashes).size, PRESETS.length);
});

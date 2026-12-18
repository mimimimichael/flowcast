import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.ts';
import { DEFAULT_PARAMS } from '../src/schema.ts';

// An arbitrary song position about ten months after the epoch.
const N0 = 1_234_567_891 * 1000 + 12345;

test('late joiner hears exactly what a long-time listener hears', () => {
  const total = 8 * SR;
  const ref = renderRange(DEFAULT_PARAMS, N0, total);
  for (const joinAfter of [1, 4321, 2 * SR + 777, 5 * SR + 3]) {
    const late = renderRange(DEFAULT_PARAMS, N0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `L differs, join +${joinAfter}`);
    assert.equal(firstDiff(ref.R.subarray(joinAfter), late.R), -1, `R differs, join +${joinAfter}`);
  }
});

test('output does not depend on block size', () => {
  const frames = 3 * SR;
  const a = renderRange(DEFAULT_PARAMS, N0, frames, [128]);
  const b = renderRange(DEFAULT_PARAMS, N0, frames, [1, 7, 997, 4096, 33]);
  assert.equal(sha256(a.L, a.R), sha256(b.L, b.R));
});

test('different seeds produce different music', () => {
  const frames = 4 * SR;
  const a = renderRange(DEFAULT_PARAMS, N0, frames);
  const b = renderRange({ ...DEFAULT_PARAMS, seed: 'other' }, N0, frames);
  assert.notEqual(sha256(a.L, a.R), sha256(b.L, b.R));
});

test('output is not silent and stays in range', () => {
  const { L, R } = renderRange(DEFAULT_PARAMS, N0, 4 * SR);
  let peak = 0, sum = 0;
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    sum += L[i] * L[i];
  }
  assert.ok(peak <= 1 && peak > 0.1, `peak ${peak}`);
  assert.ok(Math.sqrt(sum / L.length) > 0.01);
});

// Golden fingerprint: guards against accidental changes to the sound.
// Regenerate intentionally with UPDATE_GOLDEN=1 npm test.
test('golden render', () => {
  const file = new URL('./golden.json', import.meta.url);
  const { L, R } = renderRange(DEFAULT_PARAMS, N0, 2 * SR);
  const hash = sha256(L, R);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    writeFileSync(file, JSON.stringify({ n0: N0, frames: 2 * SR, sha256: hash }, null, 2) + '\n');
  }
  assert.equal(hash, JSON.parse(readFileSync(file, 'utf8')).sha256);
});

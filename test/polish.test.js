import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256 } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { lufs, spectrum } from '../scripts/critic.js';

const N0 = 987_654_321 * 1000 + 4321; // not on a chunk line
const house = resolveParams(PRESETS.find(x => x.name === 'deep house'));

test('polish: a late joiner hears exactly the same bus gains', () => {
  const total = 3 * SR;
  const ref = renderRange(house, N0, total);
  for (const after of [1, 127, 128 * 50 + 3, 2 * SR + 1]) {
    const late = renderRange(house, N0 + after, total - after, [after % 2 ? 61 : 128]);
    assert.equal(sha256(ref.L.subarray(after), ref.R.subarray(after)), sha256(late.L, late.R), `join +${after}`);
  }
});

test('polish: louder, limited and wider than the plain studio mix', () => {
  const on = renderRange(house, N0, 8 * SR), off = renderRange({ ...house, polish: false }, N0, 8 * SR);
  let peak = 0;
  for (let i = 0; i < on.L.length; i++) peak = Math.max(peak, Math.abs(on.L[i]), Math.abs(on.R[i]));
  assert.ok(peak < 0.93, `peak ${peak}`);
  assert.ok(lufs(on.L, on.R) > lufs(off.L, off.R), 'louder');
  const crest = r => { let pk = 0, sq = 0; for (let i = 0; i < r.L.length; i++) { pk = Math.max(pk, Math.abs(r.L[i])); sq += r.L[i] * r.L[i]; } return 20 * Math.log10(pk / Math.sqrt(sq / r.L.length)); };
  assert.ok(crest(on) < crest(off) - 1, 'denser: lower crest factor');
  assert.ok(spectrum(on.L, on.R).corrHigh < spectrum(off.L, off.R).corrHigh - 0.05, 'wider');
});

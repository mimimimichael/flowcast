import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VARIANTS, hasVariants, variantKnobs, tuneShift, tunedKnobs, TUNED_SLOTS } from '../src/variants.ts';
import { descriptorsOf } from '../src/descriptors.ts';
import { PATCHES, PATCH_NAMES } from '../src/patches.ts';
import { CATALOGUE } from '../src/library.ts';
import { resolveParams, setPatch } from '../src/schema.ts';

const drums = PATCH_NAMES.filter(hasVariants);
const mean = xs => xs.reduce((a, x) => a + x, 0) / xs.length;

test('every drum has measured variants, and variants only change sound knobs on the grid', () => {
  assert.ok(drums.length >= 50);
  for (const n of drums) {
    for (const v of VARIANTS) {
      const k = variantKnobs(n, v);
      if (!k) continue;
      assert.ok(descriptorsOf(n, v), `${n}:${v} is not measured: run npm run ear`);
      const ch = setPatch(resolveParams({ channels: [{ role: 'kick' }] }), 0, n).channels[0];
      const snapped = resolveParams({ channels: [{ ...ch, ...k }] }).channels[0];
      for (const [key, val] of Object.entries(k)) assert.equal(snapped[key], val, `${n}:${v} ${key} is off the grid`);
      assert.ok(Object.entries(k).some(([key, val]) => (PATCHES[n][key] ?? ch[key]) !== val), `${n}:${v} changes nothing`);
    }
  }
  for (const n of PATCH_NAMES.filter(x => !hasVariants(x))) assert.equal(variantKnobs(n, 'short'), null, n);
});

test('variants do what their names say', () => {
  const d = (n, v) => descriptorsOf(n, v);
  for (const n of drums) {
    assert.ok(d(n, 'short').length <= d(n).length, `${n}: short is not shorter`);
    assert.ok(d(n, 'long').length >= d(n).length, `${n}: long is not longer`);
  }
  assert.ok(mean(drums.map(n => d(n, 'long').length / d(n, 'short').length)) > 1.5, 'long and short differ');
  const hard = drums.filter(n => d(n, 'hard'));
  assert.ok(mean(hard.map(n => d(n, 'hard').centroid / d(n).centroid)) > 1, 'hard is brighter on average');
});

test('tuning lands a pitched drum on the root or fifth', () => {
  for (const n of PATCH_NAMES.filter(x => TUNED_SLOTS.includes(CATALOGUE[x].category))) {
    const pitch = descriptorsOf(n).pitch;
    for (let key = 0; key < 12; key++) {
      const s = tuneShift(n, pitch, key);
      assert.ok(Math.abs(s) <= 6, `${n}: shift ${s}`);
      const pc = (((Math.round(pitch + s) % 12) + 12) % 12);
      assert.ok(pc === key || pc === (key + 7) % 12 || !Number.isInteger(pitch), `${n} in key ${key}: lands on ${pc}`);
      assert.equal(tunedKnobs(n, s).note, Math.min(127, Math.max(0, PATCHES[n].note + s)));
    }
  }
  assert.equal(tuneShift('hand clap', 64.5, 0), 0, 'claps are not tuned');
});

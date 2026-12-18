import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { descriptorsOf, MEASURED } from '../src/descriptors.ts';
import { TRAITS } from '../src/traits.ts';
import { CATALOGUE } from '../src/library.ts';
import { PATCH_NAMES } from '../src/patches.ts';

const mean = xs => xs.reduce((a, x) => a + x, 0) / xs.length;
const by = (pred, key) => mean(PATCH_NAMES.filter(pred).map(n => descriptorsOf(n)[key]));

test('every patch is measured, and only patches', () => {
  for (const n of PATCH_NAMES) assert.ok(descriptorsOf(n), `${n} is not measured: run npm run ear`);
  for (const n of MEASURED) assert.ok(PATCH_NAMES.includes(n.split(':')[0]), `${n} is not a patch`);
});

test('the descriptor table is up to date', () => {
  execFileSync(process.execPath, [new URL('../scripts/ear.js', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});

test('hand-written traits agree with what the Ear measures', () => {
  const has = c => n => TRAITS[n].character.includes(c);
  // brightness: within drums and within pitched sounds
  for (const drum of [true, false]) {
    const d = n => TRAITS[n].drum === drum;
    assert.ok(by(n => d(n) && has('bright')(n), 'centroid') > by(n => d(n) && has('dark')(n), 'centroid'), `bright over dark, drum ${drum}`);
  }
  // envelope tags
  const tag = t => n => CATALOGUE[n].tags.includes(t);
  assert.ok(by(tag('swelling'), 'attack') > 4 * by(tag('percussive'), 'attack'), 'swelling sounds rise slower');
  assert.ok(by(tag('sustained'), 'length') > by(tag('short'), 'length'), 'sustained sounds last longer');
  // kicks sit below snares, snares below hats
  const slot = s => n => TRAITS[n].slot === s;
  assert.ok(by(slot('kick'), 'pitch') < by(slot('snare'), 'pitch'));
  assert.ok(by(slot('snare'), 'centroid') < by(slot('hat'), 'centroid'));
  // hats are noisier than basses
  assert.ok(by(slot('hat'), 'noise') > by(slot('bass'), 'noise'));
});

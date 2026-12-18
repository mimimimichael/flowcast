import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dsin, dcos, dtan, dexp2, mtof, tsin, tsin01 } from '../src/math.ts';
import { hash, rand, seedOf } from '../src/prng.ts';

test('dsin/dcos/dtan are accurate', () => {
  for (let x = -50; x <= 50; x += 0.0137) {
    assert.ok(Math.abs(dsin(x) - Math.sin(x)) < 1e-7, `sin ${x}`);
    assert.ok(Math.abs(dcos(x) - Math.cos(x)) < 1e-7, `cos ${x}`);
  }
  for (let x = 0; x < 1.5; x += 0.01) {
    assert.ok(Math.abs(dtan(x) / Math.tan(x) - 1) < 1e-6 || x === 0, `tan ${x}`);
  }
});

test('dexp2 and mtof are accurate', () => {
  for (let x = -40; x <= 40; x += 0.0173) {
    assert.ok(Math.abs(dexp2(x) / 2 ** x - 1) < 1e-9, `exp2 ${x}`);
  }
  assert.equal(mtof(69), 440);
  assert.ok(Math.abs(mtof(60) - 261.6255653) < 1e-6);
});

test('hash matches known vectors', () => {
  // If these change, every station changes. Do not update casually.
  assert.deepEqual(
    [hash(0), hash(1, 2, 3, 4, 5), hash(seedOf('flowcast'), -1, 2 ** 40), seedOf('flowcast')],
    [0, 3206268492, 4057190403, 2307280895],
  );
});

test('rand is roughly uniform', () => {
  const bins = new Array(10).fill(0);
  for (let i = 0; i < 100000; i++) bins[Math.floor(rand(42, i) * 10)]++;
  for (const b of bins) assert.ok(Math.abs(b - 10000) < 500, `bin ${b}`);
});

// Engine-dependent Math functions must never be used in the audio path.
test('audio path uses only deterministic Math functions', () => {
  const audioPath = ['constants.js', 'math.js', 'prng.js', 'voice.js', 'score.js', 'schema.js', 'presets.js', 'engine.js', 'worklet.js'];
  const allowed = new Set(['round', 'floor', 'ceil', 'abs', 'max', 'min', 'imul', 'sqrt', 'trunc', 'sign', 'fround']);
  const dir = new URL('../src/', import.meta.url);
  for (const f of readdirSync(dir)) {
    if (!audioPath.includes(f)) continue;
    const src = readFileSync(new URL(f, dir), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const m of code.matchAll(/Math\.(\w+)/g)) {
      assert.ok(allowed.has(m[1]), `${f} uses Math.${m[1]}`);
    }
    assert.ok(!code.includes('**'), `${f} uses the ** operator`);
  }
});

test('tsin follows dsin within 1e-6, for any phase', () => {
  for (let k = 0; k < 20000; k++) {
    const c = (k * 0.7548776662466927) % 7 - 3.5;
    assert.ok(Math.abs(tsin(c) - dsin(2 * Math.PI * c)) < 1e-6, `c ${c}`);
    const u = c - Math.floor(c);
    assert.equal(tsin01(u), tsin(u));
  }
  assert.ok(Number.isFinite(tsin(-1e-17)), 'a phase that rounds up to 1');
});

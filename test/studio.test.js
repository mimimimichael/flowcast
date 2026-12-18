import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.ts';
import { SEGMENT } from '../src/reverb.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { decodeParams } from '../src/share.ts';

const P = resolveParams({ ...PRESETS.find(x => x.name === 'dub techno'), space: 1 });

test('late joiners match with the reverb, across segment restarts', () => {
  const n0 = 40_000 * SEGMENT - SR; // a second before a grid line
  const total = 3 * SR;
  const ref = renderRange(P, n0, total);
  for (const joinAfter of [1, SR - 1, SR, SR + 1, SR + SEGMENT + 77, 2 * SR + 5]) {
    const late = renderRange(P, n0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `L, join +${joinAfter}`);
    assert.equal(firstDiff(ref.R.subarray(joinAfter), late.R), -1, `R, join +${joinAfter}`);
  }
  const blocks = renderRange(P, n0, total, [1, 129, 4096, 333]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('the studio mix is wider and louder than the raw mix', () => {
  const n0 = 50_000 * SEGMENT;
  const stats = p => {
    const { L, R } = renderRange(p, n0, 4 * SR);
    let lr = 0, ll = 0, rr = 0;
    for (let i = 0; i < L.length; i++) { lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i]; }
    return { corr: lr / Math.sqrt(ll * rr), rms: Math.sqrt((ll + rr) / (2 * L.length)) };
  };
  const raw = stats({ ...P, mix: 'raw' }), studio = stats(P);
  assert.ok(studio.corr < raw.corr - 0.02, `correlation ${raw.corr} -> ${studio.corr}`);
  assert.ok(studio.rms > raw.rms * 1.5, `rms ${raw.rms} -> ${studio.rms}`);
});

test('strings from older formats play with the current engine', () => {
  const p = decodeParams('AhQACA');
  for (const k of ['mix', 'composer', 'groove', 'arrange', 'conduct']) assert.notEqual(p[k], undefined, k);
  assert.equal(p.mix, 'studio');
  assert.equal(p.composer, 'theory');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, SLOW } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { Voice } from '../src/voice.ts';
import { lufs } from '../scripts/critic.js';

const N0 = 123_456_789 * 1000 + 77;
const preset = name => resolveParams(PRESETS.find(x => x.name === name));
const solo = (p, role) => ({ ...p, channels: p.channels.map(c => ({ ...c, on: c.on && c.role === role })) });

test('expression: a late joiner hears exactly the same notes', () => {
  const p = preset('synthwave');
  const total = 2 * SR;
  const ref = renderRange(p, N0, total);
  for (const after of [1, 16 * 37 + 5, SR + 3]) {
    const late = renderRange(p, N0 + after, total - after, [after % 2 ? 61 : 128]);
    assert.equal(sha256(ref.L.subarray(after), ref.R.subarray(after)), sha256(late.L, late.R), `join +${after}`);
  }
});

test('expression: no two hats alike', () => {
  const hats = expr => {
    const p = solo({ ...preset('deep house'), expr, drift: 0, arrange: 0 }, 'hat'); // steady hats, so only expression tells them apart
    const sc = compileScore(p);
    const out = [];
    for (let s = 0; out.length < 32 && s < 4096; s++) sc.events(s, out);
    return out.slice(0, 32).map(e => {
      const v = new Voice({ ...e.spec, gainL: 1, gainR: 1, velocity: 1 }, 0, 0);
      const L = new Float64Array(2048), R = new Float64Array(2048);
      v.render(L, R, 0, 2048);
      return sha256(new Float32Array(L), new Float32Array(R));
    });
  };
  const on = hats(true);
  assert.equal(new Set(on).size, on.length, 'every hit differs');

});

test('expression: every part keeps its level in the mix (within 2 dB)', SLOW, () => {
  for (const [name, role] of [['synthwave', 'lead'], ['synthwave', 'bass'], ['deep house', 'bass'], ['deep house', 'hat'], ['lo-fi hip hop', 'pad']]) {
    const p = solo({ ...preset(name), polish: false }, role);
    const on = renderRange(p, N0, 4 * SR), off = renderRange({ ...p, expr: false }, N0, 4 * SR);
    const d = lufs(on.L, on.R) - lufs(off.L, off.R);
    assert.ok(Math.abs(d) < 2, `${name} ${role}: ${d.toFixed(2)} dB`);
  }
});

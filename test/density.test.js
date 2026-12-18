import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { resolveParams, setPatch } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { encodeParams, decodeParams } from '../src/share.ts';

// every event of the first bars of an arc, by channel role
function events(params, bars = 8) {
  const sc = compileScore(params);
  const s0 = 2 * sc.arcLen * sc.params.sectionBars * 16;
  const out = [];
  for (let s = s0; s < s0 + 16 * bars; s++) sc.events(s, out);
  return out;
}
const power = evs => evs.reduce((a, e) => a + e.spec.gainL * e.spec.gainL + e.spec.gainR * e.spec.gainR, 0);

test('density layers the bass, lead and pad, at the same power', () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'nu disco'), conduct: 0 });
  const thin = events({ ...p, dense: false }), full = events(p);
  assert.ok(full.length > thin.length, 'layers add voices');
  const rel = Math.abs(power(full) / power(thin) - 1);
  assert.ok(rel < 1e-9, `power ${rel}`);
});

test('layer off, octave and a patch name', () => {
  let p = resolveParams({ ...PRESETS.find(x => x.name === 'nu disco'), conduct: 0, dense: false });
  const lead = p.channels.findIndex(c => c.role === 'lead');
  const n = events(p, 32).length;
  const off = events({ ...p, dense: true, channels: p.channels.map(c => ({ ...c, layer: 'off' })) }, 32);
  assert.equal(off.length, n, 'off everywhere is no layer at all');
  p = setPatch(p, lead, p.channels[lead].patch, { layer: 'octave' });
  const oct = events(p, 32);
  assert.ok(oct.length > n, 'octave adds the lead an octave up');
  const withPatch = setPatch(p, lead, p.channels[lead].patch, { layer: 'trumpet' });
  assert.equal(withPatch.channels[lead].layer, 'trumpet');
  assert.ok(events(withPatch, 32).some(e => e.spec.wave === 12), 'the trumpet plays along');
});

test('the layer knob survives a shared string', () => {
  const p = resolveParams(PRESETS.find(x => x.name === 'deep house'));
  p.channels[1] = { ...p.channels[1], layer: 'grand piano' };
  p.dense = false;
  const q = decodeParams(encodeParams(p));
  assert.equal(q.channels[1].layer, 'grand piano');
  assert.equal(q.dense, false);
});

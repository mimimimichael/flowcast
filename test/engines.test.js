import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256 } from './helpers.js';
import { SR, WAVE, FILTER } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams, setPatch } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { Voice } from '../src/voice.ts';

// a voice spec with every field set, from a real score event
function template() {
  const sc = compileScore(resolveParams(PRESETS.find(x => x.name === 'nu jazz')));
  const out = [];
  for (let s = 0; out.length === 0; s++) sc.events(s, out);
  return out[0].spec;
}

function play(spec, n = SR) {
  const v = new Voice(spec, 0, 0);
  const L = new Float64Array(n), R = new Float64Array(n);
  v.render(L, R, 0, n);
  return L;
}

/** Pitch by autocorrelation with parabolic interpolation. */
function pitch(x, from) {
  const N = 8192, s = x.subarray(from, from + N), c = new Float64Array(1400);
  for (let l = 20; l < 1400; l++) { let a = 0; for (let i = 0; i < N - 1400; i++) a += s[i] * s[i + l]; c[l] = a; }
  let m = 20;
  for (let l = 21; l < 1399; l++) if (c[l] > c[m]) m = l;
  for (let l = 21; l < 1399; l++) if (c[l] > 0.9 * c[m] && c[l] >= c[l - 1] && c[l] >= c[l + 1]) { m = l; break; }
  const d = (c[m - 1] - c[m + 1]) / (2 * (c[m - 1] - 2 * c[m] + c[m + 1]));
  return SR / (m + d);
}

const base = () => ({
  ...template(), arp: null, slide: 0, slideLen: 0, vibDepth: 0, pitchAmt: 0, wander: 0, wow: 0, chorus: 0, phaser: 0,
  filter: FILTER.OFF, attack: 0.01, decay: 2, sustain: 1, release: 0.1, gate: SR, velocity: 1, gainL: 1, gainR: 1,
  eqHp: 0, eqPres: 0, eqMud: 0, haas: 0, drive: 0, warm: 0, crush: 0, hold: 1, noise: 0, sub: 0, unison: 1,
});

test('engines: tine, blown, bowed, brass, sung and piano voices are in tune and finite', () => {
  for (const [wave, models] of [[WAVE.TINE, 3], [WAVE.BLOWN, 3], [WAVE.BOWED, 4], [WAVE.BRASS, 4], [WAVE.VOICE, 4], [WAVE.PIANO, 4]]) {
    for (let model = 0; model < models; model++) {
      for (const freq of [110, 440, 1046.5]) {
        const y = play({ ...base(), wave, model, tone: 0.6, freq });
        for (const v of y) assert.ok(Number.isFinite(v) && Math.abs(v) < 4, `${wave}/${model} finite`);
        const cents = 1200 * Math.log2(pitch(y, SR / 4) / freq);
        assert.ok(Math.abs(cents) < 10, `wave ${wave} model ${model} at ${freq} Hz: ${cents.toFixed(1)} cents`);
      }
    }
  }
});

test('engines: a body changes a plucked string, and the string keeps its pitch', () => {
  const bare = play({ ...base(), wave: WAVE.PLUCK, model: 0, tone: 0.4, freq: 196 });
  const body = play({ ...base(), wave: WAVE.PLUCK, model: 1, tone: 0.4, freq: 196 });
  assert.notEqual(sha256(new Float32Array(bare), new Float32Array(bare)), sha256(new Float32Array(body), new Float32Array(body)));
  assert.ok(Math.abs(1200 * Math.log2(pitch(body, SR / 8) / 196)) < 10);
});

test('engines: a late joiner hears the same e-piano, flute and guitar', () => {
  let p = resolveParams(PRESETS.find(x => x.name === 'nu jazz'));
  const lead = p.channels.findIndex(c => c.role === 'lead'), arp = p.channels.findIndex(c => c.role === 'arp');
  p = setPatch(p, lead, 'flute');
  if (arp >= 0) p = setPatch(p, arp, 'nylon guitar');
  const pad = p.channels.findIndex(c => c.role === 'pad');
  if (pad >= 0) p = setPatch(p, pad, 'e-piano');
  const N0 = 77_000_000 * 1000 + 5, total = 2 * SR;
  const ref = renderRange(p, N0, total);
  for (const after of [1, 16 * 41 + 7, SR + 3]) {
    const late = renderRange(p, N0 + after, total - after, [after % 2 ? 61 : 128]);
    assert.equal(sha256(ref.L.subarray(after), ref.R.subarray(after)), sha256(late.L, late.R), `join +${after}`);
  }
});

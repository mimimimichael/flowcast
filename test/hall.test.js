import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/engine.ts';
import { Hall, HALL_SEGMENT } from '../src/hall.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams, SR } from '../src/flowcast.ts';
import { encodeParams, decodeParams } from '../src/share.ts';

const station = () => resolveParams(PRESETS.find(p => p.name === 'uplifting house'));

function render(params, n0, frames) {
  const e = new Engine(params), L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) e.render(L.subarray(i, i + 128), R.subarray(i, i + 128), n0 + i, Math.min(128, frames - i));
  return { L, R };
}

test('the hall rings for about two seconds and differs between the sides', () => {
  const h = new Hall(), N = 4 * SR;
  const S = new Float64Array(N), L = new Float64Array(N), R = new Float64Array(N);
  S[64] = 1;
  h.process(S, L, R, 0, 0, N, null, 1);
  const energy = (a, b) => { let e = 0; for (let i = a; i < b; i++) e += L[i] * L[i] + R[i] * R[i]; return e; };
  const first = energy(0, SR / 2), later = energy(SR, SR * 1.5), last = energy(3 * SR, 4 * SR);
  assert.ok(later > first * 1e-4, 'still sounding after a second');
  assert.ok(later < first * 0.1, 'decaying');
  assert.ok(last < first * 1e-6, 'gone after three seconds');
  let lr = 0, ll = 0, rr = 0;
  for (let i = 0; i < SR; i++) { lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i]; }
  assert.ok(Math.abs(lr) / Math.sqrt(ll * rr) < 0.2, 'left and right are decorrelated');
});

test('with the hall a listener who tunes in later hears the same samples', () => {
  const p = station();
  assert.ok(p.hall > 0);
  const n0 = 3000 * HALL_SEGMENT - SR, frames = 4 * SR;
  const ref = render(p, n0, frames);
  for (const join of [1, SR - 1, SR + 1, 3 * SR + 77]) {
    const late = render(p, n0 + join, 2048);
    for (let i = 0; i < 2048; i++) {
      assert.equal(late.L[i], ref.L[join + i], `left, joined at ${join}, sample ${i}`);
      assert.equal(late.R[i], ref.R[join + i], `right, joined at ${join}, sample ${i}`);
    }
  }
});

test('the hall is off by default, survives a share string, and old strings play without it', () => {
  assert.equal(resolveParams(PRESETS[6]).hall, 0);
  const p = { ...resolveParams(PRESETS[6]), hall: 0.4 };
  assert.equal(decodeParams(encodeParams(p)).hall, 0.4);
  assert.equal(decodeParams('EjUABg').hall, 0); // micro house, format 18
});

test('switching the hall on rebuilds, so the engine matches a fresh one', () => {
  const dry = resolveParams(PRESETS[6]), wet = { ...dry, hall: 0.5 };
  const n0 = 2000 * HALL_SEGMENT + 999;
  const e = new Engine(dry), L = new Float32Array(1024), R = new Float32Array(1024);
  e.render(L, R, n0, 1024);
  e.setParams(wet);
  e.render(L, R, n0 + 1024, 1024);
  const ref = render(wet, n0 + 1024, 1024);
  assert.deepEqual(L, ref.L);
});

test('a figure is played as written, in one register, in every section', async () => {
  const { compileScore } = await import('../src/score.ts');
  const { FIGURES } = await import('../src/figures.ts');
  const p = station();
  const sc = compileScore(p);
  const piano = p.channels.findIndex(c => c.figure === 'piano house');
  const bass = p.channels.findIndex(c => c.figure === 'piano house bass');
  assert.ok(piano >= 0 && bass >= 0);
  const bars = sc.arcLen * p.sectionBars;
  let lo = 127, hi = 0, played = 0, bassLo = 127, bassHi = 0;
  for (let bar = 2 * bars; bar < 4 * bars; bar++) {
    const want = FIGURES['piano house'][bar % 2];
    for (let i = 0; i < 16; i++) {
      const cells = sc.cells(bar * 16 + i);
      const cell = cells[piano];
      if (cell !== 'off') {
        played++;
        assert.equal(!!cell, want[i] === 'x' || want[i] === 'X', `piano, bar ${bar}, row ${i}`);
        if (cell) for (const n of cell) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); }
      }
      const b = cells[bass];
      if (b && b !== 'off') for (const n of b) { bassLo = Math.min(bassLo, n.midi); bassHi = Math.max(bassHi, n.midi); }
    }
  }
  assert.ok(played > 16 * bars, 'the piano plays most of the time');
  assert.ok(lo >= 48 && hi <= 79, `piano between C3 and G5, got ${lo}..${hi}`);
  assert.ok(bassLo >= 24 && bassHi <= 48, `bass between C1 and C3, got ${bassLo}..${bassHi}`);
});

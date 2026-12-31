import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { compileScore } from '../src/score.ts';
import { planAhead } from '../src/plan.ts';
import { BREAK, DROP } from '../src/artist/index.ts';
import { renderRange } from './helpers.js';

const PHRASE = 128;
const station = (name, extra = {}) => compileScore({ ...PRESETS.find(p => p.name === name), ...extra });
const HOUSE = ['uplifting house', 'nu disco', 'deep house'];

test('rides move one part per phrase, far enough to hear, and come home', () => {
  for (const name of HOUSE) {
    const sc = station(name);
    let rides = 0;
    for (let ph = 0; ph < 96; ph++) {
      const at = ph * PHRASE, ctx = sc.context(at);
      if (ctx.kind === BREAK) continue;
      const moved = sc.chans.filter(c => sc.artist.ridden(c, at));
      assert.ok(moved.length <= 1, `${name} phrase ${ph}: one hand`);
      if (ctx.kind === DROP && ctx.barInSection < 8) assert.equal(moved.length, 0, 'a drop lands untouched');
      if (!moved.length) continue;
      const v = Array.from({ length: PHRASE }, (_, i) => sc.artist.macrosAt(moved[0], at + i).sweep);
      assert.ok(Math.abs(v[0]) < 0.01 && Math.abs(v[PHRASE - 1]) < 0.01, 'starts and ends home');
      for (let i = 1; i < PHRASE; i++) assert.ok(Math.abs(v[i] - v[i - 1]) < 0.1, 'no jumps');
      if (Math.max(...v.map(Math.abs)) > 0.9) rides++;
    }
    assert.ok(rides > 10, `${name}: ${rides} full rides`);
  }
});

test('a breakdown opens up and is home at the drop', () => {
  const sc = station('uplifting house');
  let seen = 0;
  for (let bar = 0; bar < 512; bar++) {
    if (sc.context(bar * 16).kind !== DROP || sc.context(bar * 16 - 1).kind !== BREAK) continue;
    for (const c of sc.chans.filter(c => sc.artist.ridden(c, bar * 16 - 1))) {
      const v = [];
      for (let s = (bar - sc.params.sectionBars) * 16; s < bar * 16; s++) v.push(sc.artist.macrosAt(c, s).sweep);
      assert.ok(v[0] < -0.2 && v.at(-1) > -0.02);
      for (let i = 1; i < v.length; i++) assert.ok(v[i] >= v[i - 1] - 1e-9, 'only opens');
      seen++;
    }
  }
  assert.ok(seen > 0);
});

test('a throw repeats the last backbeat of a phrase', () => {
  const sc = station('uplifting house');
  const clap = sc.chans.find(c => c.role === 'clap');
  const ph = Array.from({ length: 64 }, (_, i) => i).find(i => sc.artist.thrown(clap, i * PHRASE + 124) && sc.cells(i * PHRASE + 124)[clap.index] !== 'off');
  const count = step => { const out = []; sc.events(step, out); return out.filter(e => e.spec.wave === clap.waveId && e.spec.bursts === clap.bursts && e.spec.cutoff < clap.cutoff).length; };
  assert.ok(count(ph * PHRASE + 127) > 0, 'a repeat three rows later');
});

test('without drift the hands stay off', () => {
  const sc = station('uplifting house', { drift: 0 });
  for (let s = 0; s < 4096; s += 4) for (const c of sc.chans) {
    assert.equal(sc.artist.macrosAt(c, s).sweep, 0);
    assert.equal(sc.artist.thrown(c, s), false);
  }
});

test('tuning in during a ride gives the same samples', () => {
  const p = PRESETS.find(x => x.name === 'uplifting house');
  const sc = compileScore(p);
  const ph = Array.from({ length: 64 }, (_, i) => i).find(i => sc.context(i * PHRASE).kind === BREAK);
  const n0 = sc.stepStart(ph * PHRASE + 30);
  const long = renderRange(p, n0 - 24000, 48000), late = renderRange(p, n0, 24000);
  assert.deepEqual(long.L.slice(24000), late.L);
});

test('the plan shows the rides', () => {
  const plan = planAhead(station('uplifting house'), 0, 128);
  const rides = plan.parts.flatMap(p => p.rides);
  assert.ok(rides.some(r => r.kind === 'rise') && rides.some(r => r.kind !== 'rise'));
  for (const r of rides) assert.ok(r.to > r.from && r.sweep.every(([b, v]) => b >= r.from && b <= r.to && Math.abs(v) <= 1));
});

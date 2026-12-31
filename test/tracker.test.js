import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff, SLOW } from './helpers.js';
import { TORTURE } from './fixtures.js';
import { SR } from '../src/constants.ts';
import { DEFAULT_PARAMS, GLOBAL_KNOBS, CHANNEL_KNOBS, resolveParams, fromRegister, registerCount, toRegister } from '../src/schema.ts';
import { encodeParams, decodeParams } from '../src/share.ts';
import { compileScore } from '../src/score.ts';
import { hash } from '../src/prng.ts';

const N0 = 987_654_321 * 1000 + 4242;

test('late joiners match with every tracker effect switched on', () => {
  const total = 6 * SR;
  const ref = renderRange(TORTURE, N0, total);
  for (const joinAfter of [1, 3333, SR + 129, 4 * SR + 17]) {
    const late = renderRange(TORTURE, N0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `L differs, join +${joinAfter}`);
    assert.equal(firstDiff(ref.R.subarray(joinAfter), late.R), -1, `R differs, join +${joinAfter}`);
  }
  const blocks = renderRange(TORTURE, N0, total, [5, 128, 999, 4096]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('resolveParams is idempotent and snaps to the knob grid', () => {
  const p = resolveParams({ ...DEFAULT_PARAMS, bpm: 117.6, swing: 0.123, channels: [{ cutoff: 333.3, attack: 0.00049 }] });
  assert.equal(p.bpm, 118);
  assert.equal(p.swing, 0.12);
  assert.equal(p.channels[0].cutoff, 333);
  assert.equal(p.channels[0].attack, 0);
  assert.deepEqual(resolveParams(p), p);
  assert.deepEqual(resolveParams(TORTURE), resolveParams(resolveParams(TORTURE)));
});

test('the default station encodes to a few characters', () => {
  const s = encodeParams(DEFAULT_PARAMS);
  assert.ok(s.length <= 8, s);
  assert.deepEqual(decodeParams(s), DEFAULT_PARAMS);
});

test('parameter strings round-trip random knob settings', () => {
  for (let t = 0; t < 200; t++) {
    const r = k => hash(t, k);
    const p = { seed: t % 3 ? `seed ${t} ✓ ü` : 'flowcast', channels: [] };
    GLOBAL_KNOBS.forEach((def, k) => { if (r(k) % 3) p[def[0]] = fromRegister(def, r(100 + k) % registerCount(def)); });
    for (let ch = 0; ch < 1 + (t % 8); ch++) {
      const c = {};
      CHANNEL_KNOBS.forEach((def, k) => { if (r(1000 * ch + k) % 4 === 0) c[def[0]] = fromRegister(def, r(77 + 1000 * ch + k) % registerCount(def)); });
      p.channels.push(c);
    }
    const s = encodeParams(p);
    assert.match(s, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeParams(s), resolveParams(p), `case ${t}: ${s}`);
  }
});

test('a decoded string renders bit-identically to its params', () => {
  const s = encodeParams(TORTURE);
  const a = renderRange(TORTURE, N0, SR);
  const b = renderRange(decodeParams(s), N0, SR);
  assert.equal(sha256(a.L, a.R), sha256(b.L, b.R));
});

test('corrupt strings are rejected', () => {
  for (const s of ['', '!!', 'AgAA', 'AQAACA' + 'zzzz', 'AQ']) assert.throws(() => decodeParams(s), s);
});

const rowsOf = (score, from, n) => Array.from({ length: n }, (_, k) => JSON.stringify(score.cells(from + k)));

test('variation 0 repeats a pattern exactly, variation 1 does not', () => {
  // form A, one pattern per section: every section of a theme plays the same pattern
  const base = { ...DEFAULT_PARAMS, drift: 0, form: 'A', patternBars: 2, sectionBars: 2, evolve: 4, progression: 4, arrange: 0, phrase: false,
    channels: DEFAULT_PARAMS.channels.map(c => ({ ...c, presence: 1, fill: 0 })) };
  // the 4-bar progression runs on across the 2-bar sections, so the material
  // repeats with the progression, 4 bars (64 rows) later
  const start = 16 * 8 * 100; // theme boundary (8 bars of 16 rows per theme)
  const loop = compileScore({ ...base, variation: 0 });
  assert.deepEqual(rowsOf(loop, start, 32), rowsOf(loop, start + 64, 32));
  const vary = compileScore({ ...base, variation: 1 });
  assert.notDeepEqual(rowsOf(vary, start, 32), rowsOf(vary, start + 64, 32));
});

test('euclidean rhythm places pulses evenly', () => {
  const p = { ...DEFAULT_PARAMS, conduct: 0, channels: [{ role: 'kick', pulses: 3, steps: 8, rotate: 1, density: 0, presence: 1 }] };
  const s = compileScore(p);
  const hits = [];
  for (let r = 0; r < 16; r++) if (s.cells(16 * 40 + r)[0]) hits.push(r);
  assert.deepEqual(hits, [1, 4, 7, 9, 12, 15]);
});

// Every knob must do something: moving it changes the sound.
test('every knob has an audible effect', SLOW, () => {
  const lead = {
    role: 'lead', pulses: 4, density: 0.6, presence: 0.9, fill: 0.8, gate: 3, mono: true, octave: 4,
    arp: 'chord', glide: 0.7, glideTime: 0.1, vibDepth: 0.5, vibRate: 6, vibDelay: 0.1, pitchAmt: 5,
    pwmDepth: 0.2, attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.3, envMod: 1,
    echo: 2, pan: 0.3, reso: 0.4, patch: 'kit',
  };
  // Knobs that only matter in combination with another setting. (mono: glide
  // already ties most notes legato, and the rest end at chord changes.)
  const needs = {
    figure: { role: 'pad' }, // figures are written for chords and bass
    note: { role: 'kick' }, rotate: { pulses: 3 }, steps: { pulses: 5 }, patchSeed: { patch: 'gen' },
    spread: { unison: 3 }, mono: { glide: 0 }, fmAmt: { wave: 'sine' }, model: { wave: 'modal' }, tone: { wave: 'pluck' }, fmRatio: { wave: 'sine', fmAmt: 2 }, wobbleSteps: { wobble: 2 },
  };
  const base = { ...DEFAULT_PARAMS, bpm: 180, sectionBars: 4, evolve: 1, variation: 0.3, swing: 0.2, drift: 0, tempoDrift: 0 };
  const sps = compileScore(base).sps;
  const n0 = (16 * 4 * 3000 + 16) * sps; // bars 2-4 of a section
  const frames = 3 * 16 * sps;
  const hashOf = p => { const r = renderRange(p, n0, frames); return sha256(r.L, r.R); };
  const moved = (def, v) => {
    const n = registerCount(def);
    return fromRegister(def, (toRegister(def, v) + Math.max(1, Math.floor(n / 3))) % n);
  };
  const ref = hashOf({ ...base, channels: [lead] });
  // The sidechain needs a kick to duck the lead.
  const kickCh = { role: 'kick', rhythm: 'four', patch: 'kit' };
  const globalNeeds = {
    duck: { channels: [kickCh, lead] }, duckTime: { duck: 0.5, channels: [kickCh, lead] },
    groove: { channels: [kickCh, { role: 'hat', patch: 'kit' }, lead] },
    // kits share some patches: compare a role that differs between them
    kit: { channels: [lead, { role: 'bass', patch: 'kit' }] },
    // arps only move the pitch of synth waves: keep the conductor from swapping the lead to a pluck
    ticks: { conduct: 0 },
    driftRate: { drift: 0.6 }, swapRate: { drift: 0.6, seed: 'swaps', channels: [lead, { role: 'pad', patch: 'kit' }, { role: 'arp', patch: 'kit' }, { role: 'bass', patch: 'kit' }, { role: 'hat', patch: 'kit' }, { role: 'perc', patch: 'kit' }, { role: 'pad', patch: 'kit', octave: 4 }] },
    // the planner groups arcs into tracks: it needs the conductor's band too
    plan: { channels: [kickCh, { role: 'hat', patch: 'kit' }, { role: 'pad', patch: 'kit' }, { role: 'arp', patch: 'kit' }, lead] },
    // the conductor layers a band: it needs channels beyond the core
    conduct: { channels: [kickCh, { role: 'hat', patch: 'kit' }, { role: 'pad', patch: 'kit' }, { role: 'arp', patch: 'kit' }, lead] },
  };
  for (const def of GLOBAL_KNOBS) {
    const p = { ...base, channels: [lead], ...globalNeeds[def[0]] };
    p[def[0]] = moved(def, resolveParams(p)[def[0]]);
    const before = globalNeeds[def[0]] ? hashOf({ ...base, channels: [lead], ...globalNeeds[def[0]] }) : ref;
    assert.notEqual(hashOf(p), before, `global ${def[0]} = ${p[def[0]]} has no effect`);
  }
  // channel knobs on the channel's own sound: no conductor swapping in another patch
  const still = { ...base, conduct: 0 };
  // keep only matters where the Artist would swap the part's untouched patch
  const plain = { ...base, drift: 0.6, swapRate: 1, seed: 'swaps' };
  const plainBand = keep => ({ ...plain, channels: [{ role: 'lead', patch: 'kit', density: 0.6, pulses: 4, keep }] });
  for (const def of CHANNEL_KNOBS) {
    if (def[0] === 'keep') {
      assert.notEqual(hashOf(plainBand(true)), hashOf(plainBand(false)), 'keep has no effect');
      continue;
    }
    const c = { ...lead, ...needs[def[0]] };
    const before = hashOf({ ...still, channels: [c] });
    c[def[0]] = moved(def, resolveParams({ channels: [c] }).channels[0][def[0]]);
    assert.notEqual(hashOf({ ...still, channels: [c] }), before, `${def[0]} = ${c[def[0]]} has no effect`);
  }
});

test('phrase grammar: material repeats on the phrase, variation only turns around', () => {
  const base = { ...DEFAULT_PARAMS, drift: 0, tempoDrift: 0, form: 'A', patternBars: 1, sectionBars: 16, evolve: 4, progression: 4, variation: 0.3,
    channels: DEFAULT_PARAMS.channels.map(c => ({ ...c, presence: 1, fill: 0 })) };
  const s = compileScore(base);
  const start = 16 * 16 * 4 * 50; // theme boundary
  // bars 0-2 of a phrase play the theme's pattern, the same as 8 bars later
  assert.deepEqual(rowsOf(s, start, 48), rowsOf(s, start + 128, 48));
  // the 4th bar turns around the same way in both halves of the section
  assert.deepEqual(rowsOf(s, start + 48, 16), rowsOf(s, start + 128 + 48, 16));
  // without the phrase grammar every pass rolls its own variation
  const free = compileScore({ ...base, phrase: false });
  assert.notDeepEqual(rowsOf(free, start, 48), rowsOf(free, start + 128, 48));
});

test('phrase grammar: the critic finds repetition and changes on the grid', async () => {
  const { stations, scoreMetrics } = await import('../scripts/critic.js');
  const list = stations(10);
  const m = list.map(p => scoreMetrics(p, 2));
  const avg = k => m.reduce((s, x) => s + x[k], 0) / m.length;
  assert.ok(avg('rep8') >= 0.7, `rep8 ${avg('rep8')}`);
  // only build-ups change off the 4-bar grid: the kick leaves for their last bar
  assert.ok(avg('offGrid4') <= 0.1, `offGrid4 ${avg('offGrid4')}`);
  const free = list.map(p => scoreMetrics({ ...p, phrase: false }, 2));
  assert.ok(free.reduce((s, x) => s + x.rep8, 0) / free.length < avg('rep8') - 0.2, 'the grammar is what repeats');
});

test('a progression longer than a section plays to its end', () => {
  // 16 bars of chords (8 units of 2 bars) in 8-bar sections: every chord is heard
  const p = { ...DEFAULT_PARAMS, drift: 0, sectionBars: 8, chordBars: 2, evolve: 4, conduct: 0, progression: -1, harmony: 'trance', scale: 'minor' };
  const sc = compileScore(p);
  for (let theme = 0; theme < 6; theme++) {
    const bar0 = theme * 4 * 8;
    const prog = sc.context(bar0 * 16).h.prog;
    const heard = new Set();
    for (let b = 0; b < 32; b++) heard.add(sc.context((bar0 + b) * 16).chord);
    assert.equal(heard.size, prog.chords.length, `theme ${theme}: ${heard.size} of ${prog.chords.length} chords`);
  }
});

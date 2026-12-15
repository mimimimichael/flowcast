import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.js';
import { PRESETS } from '../src/presets.js';
import { resolveParams } from '../src/schema.js';
import { compileScore } from '../src/score.js';
import { decodeParams } from '../src/share.js';

const TRANCE = resolveParams(PRESETS.find(p => p.name === 'trance'));
const FAR = 16 * 100_000; // a step far from the epoch

// First step at or after `from` where a build-up starts.
function buildStart(score, from) {
  for (let s = from; ; s++) if (score.context(s).q === 0) return s;
}

test('arcs have grooves, a breakdown, a build-up and a drop', () => {
  const score = compileScore(TRANCE);
  const bars = 16 * TRANCE.sectionBars;
  const kinds = new Set();
  for (let b = 0; b < bars; b++) kinds.add(score.context(FAR + b * 16).kind);
  assert.deepEqual([...kinds].sort(), [0, 1, 2]);
  const s = buildStart(score, FAR);
  const kick = TRANCE.channels.findIndex(c => c.role === 'kick');
  // the drop lands one tail after the build starts, after a short silence
  const drop = s + 4 * 16;
  assert.equal(score.context(drop).kind, 2);
  assert.ok(score.cells(drop - 1).every(c => c === 'off'), 'silence right before the drop');
  assert.notEqual(score.cells(drop)[kick], 'off', 'kick is back on the drop');
});

test('late joiners match through a build-up, the riser, the gap and the drop', () => {
  const score = compileScore(TRANCE);
  const s = buildStart(score, FAR);
  const n0 = score.stepStart(s + 4 * 16) - 3 * SR; // three seconds before the drop
  const total = 5 * SR;
  const ref = renderRange(TRANCE, n0, total);
  for (const joinAfter of [1, 777, SR + 4321, 3 * SR - 5, 3 * SR + 1000]) {
    const late = renderRange(TRANCE, n0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `L differs, join +${joinAfter}`);
    assert.equal(firstDiff(ref.R.subarray(joinAfter), late.R), -1, `R differs, join +${joinAfter}`);
  }
  const blocks = renderRange(TRANCE, n0, total, [1, 64, 999, 4096]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('the kick ducks the melodic channels', () => {
  const p = resolveParams({
    bpm: 120, arrange: 0, duck: 0.8, channels: [
      { role: 'kick', rhythm: 'four', density: 0, patch: 'kit', level: 0 },
      { role: 'pad', pulses: 1, density: 0, level: 0.1, gate: 16, attack: 0, sustain: 1, decay: 1, filter: 'off', wave: 'saw' },
    ],
  });
  const sps = compileScore(p).sps;
  const n0 = FAR * sps;
  const rms = (q, from, to) => { let s = 0; for (let i = from; i < to; i++) s += q.L[i] * q.L[i]; return Math.sqrt(s / (to - from)); };
  const ducked = renderRange(p, n0, 4 * sps);
  const dry = renderRange({ ...p, duck: 0 }, n0, 4 * sps);
  const early = [200, 1200], late = [4 * sps - 1000, 4 * sps];
  assert.ok(rms(ducked, ...early) < 0.4 * rms(dry, ...early), 'pulled down right after the kick');
  assert.ok(rms(ducked, ...late) > 0.95 * rms(dry, ...late), 'recovered before the next kick');
});

test('strings from before the arrangement play without it', () => {
  const v2 = 'AhQACA'; // trance, shared with format 2
  const p = decodeParams(v2);
  assert.equal(p.arrange, 0);
  assert.equal(p.duck, 0);
});

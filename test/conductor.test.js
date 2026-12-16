import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.js';
import { PRESETS } from '../src/presets.js';
import { resolveParams } from '../src/schema.js';
import { compileScore } from '../src/score.js';

const preset = name => resolveParams(PRESETS.find(p => p.name === name));
const rowsPerSection = p => 16 * p.sectionBars;

// Which channels sound at all in a section (any note in any row).
function playing(score, p, section) {
  const set = new Set();
  const R = rowsPerSection(p);
  for (let r = 0; r < R; r++) {
    score.cells(section * R + r).forEach((cell, i) => { if (cell && cell !== 'off') set.add(i); });
  }
  return set;
}

test('late joiners match across conductor arcs, swaps and key moves', () => {
  const p = { ...preset('trance'), bpm: 175, sectionBars: 2 };
  const score = compileScore(p);
  const n0 = 1234 * 32 * score.sps * 16 - SR; // just before an arc boundary
  const total = 4 * SR;
  const ref = renderRange(p, n0, total);
  for (const join of [7, SR - 3, 2 * SR + 1001]) {
    const late = renderRange(p, n0 + join, total - join);
    assert.equal(firstDiff(ref.L.subarray(join), late.L), -1, `L join +${join}`);
    assert.equal(firstDiff(ref.R.subarray(join), late.R), -1, `R join +${join}`);
  }
  const blocks = renderRange(p, n0, total, [5, 128, 4096]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('the band builds up toward the breakdown and plans differ between arcs', () => {
  const p = preset('deep house');
  const score = compileScore(p);
  const arc = score.arcLen;
  assert.ok(arc >= 4, `arc of ${arc} sections`);
  let grows = 0, plans = new Set();
  for (let a = 100; a < 120; a++) {
    const first = playing(score, p, a * arc).size, later = playing(score, p, a * arc + arc - 3).size;
    if (later > first) grows++;
    plans.add([...Array(arc).keys()].map(k => [...playing(score, p, a * arc + k)].join('')).join('|'));
  }
  assert.ok(grows >= 12, `the band grew in ${grows} of 20 arcs`);
  assert.ok(plans.size >= 8, `${plans.size} different plans in 20 arcs`);
});

test('conduct 0 leaves the arrangement as it was', () => {
  const p = { ...preset('minimal techno'), conduct: 0 };
  const a = compileScore(p), b = compileScore({ ...p, conduct: 0, seed: p.seed });
  for (let r = 0; r < 512; r++) assert.deepEqual(a.cells(9000 + r), b.cells(9000 + r));
  const on = compileScore({ ...p, conduct: 1 });
  let differ = 0;
  for (let r = 0; r < 4096; r++) if (JSON.stringify(on.cells(r * 7)) !== JSON.stringify(a.cells(r * 7))) differ++;
  assert.ok(differ > 100, `${differ} rows differ`);
});

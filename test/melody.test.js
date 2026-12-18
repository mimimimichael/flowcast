import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MELODY_RHYTHMS, MELODY_CONTOURS, rhythmCell } from '../src/melody.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { PRESETS } from '../src/presets.ts';

test('the melody library is well formed', () => {
  for (const r of MELODY_RHYTHMS) assert.match(r, /^[x.][x.-]{15}$/, r);
  assert.ok(MELODY_RHYTHMS.length >= 40 && MELODY_CONTOURS.length >= 30);
  assert.deepEqual(rhythmCell(MELODY_RHYTHMS.indexOf('x---x---x.x.x---'), 16).map(o => [o.r, o.len]),
    [[0, 4], [4, 4], [8, 1], [10, 1], [12, 4]]);
});

const trance = () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'trance'), arrange: 0, variation: 0 });
  p.channels = p.channels.map(c => ({ ...c, presence: 1 }));
  return p;
};

test('lead notes on the beat are chord tones, the others are in the chord scale', () => {
  const p = trance();
  const score = compileScore(p);
  const lead = p.channels.findIndex(c => c.role === 'lead');
  let strong = 0;
  for (let s = 16 * 4000; s < 16 * 4064; s++) {
    const cell = score.cells(s)[lead];
    if (!Array.isArray(cell)) continue;
    const ctx = score.context(s);
    const ch = ctx.h.prog.chords[ctx.chord];
    const pc = (cell[0].midi - p.key + 120) % 12;
    assert.ok(ctx.h.cs[ctx.chord].includes(pc), `step ${s}: ${pc} not in chord scale`);
    if (s % 4 === 0 && ch.tones.some(t => t % 12 === pc)) strong++;
  }
  assert.ok(strong > 20, `${strong} chord tones on beats`);
});

test('a lead phrase ends on the tonic', () => {
  const p = trance();
  const score = compileScore(p);
  const lead = p.channels.findIndex(c => c.role === 'lead');
  const rows = 16 * p.patternBars;
  let ends = 0, home = 0;
  for (let k = 0; k < 64; k++) {
    let last = null;
    for (let r = 0; r < rows; r++) {
      const cell = score.cells(16 * 4000 + k * rows + r)[lead];
      if (Array.isArray(cell)) last = cell[0].midi;
    }
    if (last === null) continue;
    ends++;
    if ((last - p.key + 120) % 12 === 0) home++;
  }
  assert.ok(home >= ends * 0.75, `${home} of ${ends} phrases end on the tonic`);
});

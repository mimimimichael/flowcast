import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MELODY_RHYTHMS, MELODY_CONTOURS, rhythmCell } from '../src/melody.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { PRESETS } from '../src/presets.ts';
import { shuffleParams } from '../src/shuffle.ts';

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

test('a lead closes on the tonic at the end of its 8-bar period, over the tonic chord only', () => {
  // the last lead note of every pattern, over 40 selected stations: on the
  // tonic where the period ends over the tonic chord, open (another chord
  // tone) everywhere else
  let closes = 0, close = 0, opens = 0, open = 0;
  for (let n = 1; n <= 40; n++) {
    const p = shuffleParams(n * 7919);
    const score = compileScore(p);
    const lead = p.channels.findIndex(c => c.on && c.role === 'lead');
    if (lead < 0) continue;
    const rows = 16 * p.patternBars;
    for (let k = 0; k < 64; k++) {
      let last = null, home = false;
      for (let r = 0; r < rows; r++) {
        const s = 16 * 512 + k * rows + r;
        const cell = score.cells(s)[lead];
        if (!Array.isArray(cell)) continue;
        const ctx = score.context(s);
        last = { s, tonic: (cell[0].midi - p.key - ctx.shift + 120) % 12 === 0 };
        if (ctx.i >= 8 && last.tonic) home = true; // a pickup may follow the close
      }
      if (last === null) continue;
      const ctx = score.context(last.s);
      if (ctx.bar % 8 === 7) { if (ctx.i >= 8 && ctx.h.prog.chords[ctx.chord].root === 0) { closes++; if (home) close++; } } else { opens++; if (!last.tonic) open++; }
    }
  }
  assert.ok(closes > 10 && close >= closes * 0.75, `${close} of ${closes} period ends over the tonic chord close on the tonic`);
  assert.ok(open >= opens * 0.75, `${open} of ${opens} other pattern ends stay open`);
});

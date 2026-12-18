// The Artist builds on what came before: answers grow from the hook,
// themes keep half of the hook they follow, breakdowns quote the hook and
// drops play it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { BREAK, DROP } from '../src/artist/index.ts';

const station = (name, extra = {}) => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === name), variation: 0, drift: 0, ...extra });
  p.channels = p.channels.map(c => ({ ...c, presence: 1 }));
  return p;
};
const leadOf = p => p.channels.findIndex(c => c.role === 'lead');
// onset rows and pitches of a part over one pattern from step s0
const take = (score, k, s0, rows) => {
  const on = [], pitch = [];
  for (let r = 0; r < rows; r++) {
    const c = score.cells(s0 + r)[k];
    if (c && c !== 'off') { on.push(r); pitch.push(c[0].midi); }
  }
  return { on: on.join(','), pitch };
};
// first step of the first slot in theme `t` that plays letter `l` in a plain groove
const slotOf = (score, t, l) => {
  for (let s = 0; s < 16 * 4096; s += 16 * score.params.patternBars) {
    const ctx = score.context(s);
    if (ctx.theme === t && ctx.letter === l && ctx.slot >= 0 && ctx.row === 0) return s;
  }
  return -1;
};

for (const name of ['trance', 'night drive', 'funk']) {
  test(`${name}: pattern B answers the hook with its rhythm`, () => {
    const p = station(name, { arrange: 0 });
    const score = compileScore(p), k = leadOf(p), rows = 16 * p.patternBars;
    const a = take(score, k, slotOf(score, 0, 0), rows), b = take(score, k, slotOf(score, 0, 1), rows);
    assert.ok(a.on.length && b.on.length);
    // rotation may move a cell, so compare how many onsets the two share
    const sa = new Set(a.on.split(',')), shared = b.on.split(',').filter(x => sa.has(x)).length;
    assert.ok(shared >= 0.6 * sa.size, `${a.on} | ${b.on}`);
  });
}

test('a new theme keeps the rhythm or the pitches of the hook it follows', () => {
  const p = station('trance', { arrange: 0 });
  const score = compileScore(p), k = leadOf(p), rows = 16 * p.patternBars;
  for (let t = 1; t < 6; t++) {
    const x = take(score, k, slotOf(score, t - 1, 0), rows), y = take(score, k, slotOf(score, t, 0), rows);
    // same pitches: the first notes within a step (strong notes snap to the chord)
    const runIn = (u, v) => v.some((_, j) => u.slice(0, 4).every((m, i) => Math.abs(m - v[j + i]) <= 2));
    const near = runIn(x.pitch, y.pitch) || runIn(y.pitch, x.pitch);
    // the first cell states the hook; later cells vary it
    const cell = z => z.on.split(',').filter(r => Number(r) < rows / 2).join(',');
    assert.ok(cell(x) === cell(y) || near, `theme ${t}: ${JSON.stringify([x, y])}`);
  }
});

test('a breakdown quotes the hook in long notes, a drop plays it', () => {
  const p = station('trance');
  const score = compileScore(p), k = leadOf(p), rows = 16 * p.patternBars;
  let quoted = 0, dropped = 0;
  for (let s = 0; s < 16 * 1024 && (!quoted || !dropped); s += rows) {
    const ctx = score.context(s);
    if (ctx.row !== 0 || ctx.q >= 0) continue;
    const here = take(score, k, s, rows);
    if (ctx.kind === BREAK) {
      // at most one onset per half bar
      const on = here.on.split(',').filter(Boolean).map(Number);
      assert.ok(on.length <= rows / 8, here.on);
      assert.equal(new Set(on.map(r => Math.floor(r / 8))).size, on.length, here.on);
      quoted++;
    }
    if (ctx.kind === DROP && ctx.letter !== 0) {
      const a = take(score, k, slotOf(score, ctx.theme, 0), rows);
      // the drop plays A in a slot whose form says B
      assert.equal(here.on, a.on);
      dropped++;
    }
  }
  assert.ok(quoted && dropped, `${quoted} ${dropped}`);
});

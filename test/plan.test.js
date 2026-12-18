import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { resolveParams, DEFAULT_PARAMS } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { planAhead, trackBars, XFADE_BARS } from '../src/plan.ts';
import { SWAP_ROLES } from '../src/artist/index.ts';

const FAR = 2_000_000; // a bar far from the epoch
const genre = name => resolveParams(PRESETS.find(p => p.name === name));

test('the plan is a pure function of the station and the bars asked for', () => {
  const a = planAhead(compileScore(genre('deep house')), FAR, 160);
  const b = planAhead(compileScore(genre('deep house')), FAR, 160);
  assert.deepEqual(a, b);
  // asking for a later window gives the same decisions where they overlap
  const c = planAhead(compileScore(genre('deep house')), FAR + 32, 128);
  const cut = (pl, from, to) => pl.sections.filter(s => s.from >= from && s.to <= to).map(s => [s.from, s.phase]);
  assert.deepEqual(cut(a, FAR + 48, FAR + 150), cut(c, FAR + 48, FAR + 150));
});

test('clips follow what the score plays', () => {
  const score = compileScore(genre('trance'));
  const plan = planAhead(score, FAR, 128);
  for (const part of plan.parts) {
    for (let bar = FAR; bar < FAR + 128; bar++) {
      let plays = false;
      for (let k = 0; k < 16; k += 4) if (score.cells(bar * 16 + k)[part.part] !== 'off') plays = true;
      const inClip = part.clips.some(c => c.from <= bar && bar < c.to);
      if (plays) assert.ok(inClip, `${part.role} plays in bar ${bar - FAR} but has no clip`);
    }
    for (const c of part.clips) {
      assert.ok(c.from < c.to && c.from >= FAR && c.to <= FAR + 128);
      assert.ok(c.level.every(([b, v]) => b >= c.from && b <= c.to && v >= 0 && v <= 1));
    }
  }
});

test('sections cover the view without gaps; tracks have the Planner\'s length', () => {
  const score = compileScore(genre('deep house'));
  const plan = planAhead(score, FAR, 400);
  plan.sections.forEach((s, i) => { assert.equal(s.from, i ? plan.sections[i - 1].to : FAR); });
  assert.equal(plan.sections.at(-1).to, FAR + 400);
  for (const t of plan.tracks.slice(1, -1)) assert.equal(t.to - t.from, trackBars(score));
  assert.ok(plan.sections.some(s => s.phase === 'build') && plan.sections.some(s => s.phase === 'drop'));
});

test('melodic swaps crossfade as two clips on one lane; others cut', () => {
  const score = compileScore({ ...DEFAULT_PARAMS, swapRate: 1 });
  const plan = planAhead(score, FAR, 2000);
  const swaps = plan.parts.flatMap(p => p.swaps.map(s => ({ ...s, part: p })));
  assert.ok(swaps.length > 0, 'some part swaps in 2000 bars');
  for (const s of swaps) {
    assert.equal(s.fade, SWAP_ROLES[s.part.role] ? XFADE_BARS : 0);
    if (!s.fade) continue;
    const old = s.part.clips.find(c => c.patch === s.from && c.from < s.bar && c.to > s.bar);
    if (old) assert.equal(old.level.at(-1)[1], 0, 'the old patch fades out to silence');
  }
});

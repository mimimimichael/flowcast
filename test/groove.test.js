import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';

const FAR = 16 * 200_000;

test('micro-timing keeps late joins and block sizes bit-exact, even at extreme tempo and swing', () => {
  const p = resolveParams({
    ...PRESETS.find(x => x.name === 'uk garage'), bpm: 240, swing: 0.75, groove: 1,
  });
  const n0 = compileScore(p).stepStart(FAR) + 1234;
  const total = 3 * SR;
  const ref = renderRange(p, n0, total);
  for (const joinAfter of [1, 333, SR + 17, 2 * SR + 999]) {
    const late = renderRange(p, n0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `join +${joinAfter}`);
  }
  const blocks = renderRange(p, n0, total, [1, 77, 128, 4096]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('events of a step stay in time order with micro-timing', () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'breakbeat'), bpm: 240, swing: 0.75 });
  const score = compileScore(p);
  const out = [];
  for (let s = FAR; s < FAR + 256; s++) score.events(s, out);
  for (let i = 1; i < out.length; i++) assert.ok(out[i].start >= out[i - 1].start, `event ${i}`);
  assert.ok(new Set(out.map(e => e.start - Math.floor(e.start / score.sps) * score.sps)).size > 3, 'some events are late');
});

test('the lead plays a hook that comes back in the next theme', () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'trance'), variation: 0, arrange: 0, drift: 0 });
  p.channels = p.channels.map(c => ({ ...c, presence: 1 }));
  const score = compileScore(p);
  const lead = p.channels.findIndex(c => c.role === 'lead');
  const steps = 16 * p.sectionBars * p.evolve; // one theme
  const rhythm = theme => {
    const s0 = theme * steps; // slot 0 plays pattern A
    return Array.from({ length: 16 * p.patternBars }, (_, r) => !!score.cells(s0 + r)[lead]).join('');
  };
  assert.equal(score.context(0).letter, 0);
  assert.equal(rhythm(0), rhythm(1), 'same hook rhythm in two themes');
  // and it is a phrase of repeated cells, not a random line
  const r = rhythm(0), half = r.length / 2;
  let same = 0;
  for (let i = 0; i < half; i++) same += r[i] === r[i + half];
  assert.ok(same >= half - 4, r);
});

test('snares get ghost notes and accents with groove, none without', () => {
  const base = { bpm: 120, arrange: 0, channels: [{ role: 'snare', patch: 'kit', rhythm: 'backbeat', density: 0 }] };
  const vels = groove => {
    const score = compileScore({ ...base, groove });
    const v = new Set();
    for (let s = FAR; s < FAR + 256; s++) for (const c of [score.cells(s)[0]]) if (Array.isArray(c)) for (const n of c) v.add(n.vel);
    return v;
  };
  assert.deepEqual([...vels(0)], [0.85]);
  assert.ok([...vels(1)].some(v => v <= 0.3), 'ghost notes');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';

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

test('the tempo moves between arcs and late joiners still land on the sample', () => {
  const p = { ...preset('deep house'), tempoDrift: 1 };
  const score = compileScore(p);
  const block = score.arcLen * p.sectionBars * 16;
  const tempos = new Set();
  for (let a = 0; a < 16; a++) tempos.add(score.spsAt(a * block));
  assert.ok(tempos.size >= 3, `${tempos.size} tempos in a cycle`);
  // step <-> sample mapping is consistent everywhere, also across cycles
  for (const s of [0, 1, block - 1, block, 7 * block + 5, 16 * block - 1, 16 * block, 123456789]) {
    const n = score.stepStart(s);
    assert.equal(score.stepAt(n), s);
    assert.equal(score.stepAt(n - 1), s - 1);
    assert.equal(score.stepStart(s + 1) - n, score.spsAt(s));
  }
  // join around a tempo change
  const edge = 40 * 16 + 3; // an arc boundary with a new tempo
  let a = edge;
  while (score.spsAt(a * block) === score.spsAt(a * block - 1)) a++;
  const n0 = score.stepStart(a * block) - SR;
  const total = 3 * SR;
  const ref = renderRange(p, n0, total);
  for (const join of [5, SR - 1, SR + 2, 2 * SR]) {
    const late = renderRange(p, n0 + join, total - join);
    assert.equal(firstDiff(ref.L.subarray(join), late.L), -1, `L join +${join}`);
  }
});

test('tempoDrift 0 keeps a fixed grid', () => {
  const s = compileScore({ ...preset('techno'), tempoDrift: 0 });
  for (const step of [0, 17, 99999, 123456789]) assert.equal(s.stepStart(step), step * s.sps);
});

test('planner: a track of two arcs keeps one key, tempo, theme and set of sounds', async () => {
  const { shuffleParams } = await import('../src/shuffle.ts');
  for (let n = 1; n <= 8; n++) {
    const p = shuffleParams(n * 7919);
    const sc = compileScore(p);
    if (!(sc.params.conduct > 0 && sc.params.arrange >= 0.5)) continue; // the planner needs the conductor
    const arcSteps = sc.arcLen * sc.params.sectionBars * 16;
    const keys = new Set();
    for (let a = 0; a < 40; a++) {
      const at = s => sc.context(s), first = a * arcSteps, mid = first + arcSteps - 16;
      if (a % 2) {
        // the second arc of a track continues the first
        assert.equal(at(first).theme, at(first - 1).theme, `theme, station ${n} arc ${a}`);
        assert.equal(sc.spsAt(first), sc.spsAt(first - 1), `tempo, station ${n} arc ${a}`);
        assert.equal(sc.arcPlanOf(a).swap, sc.arcPlanOf(a - 1).swap, `sounds, station ${n} arc ${a}`);
      }
      // one key across a track, but for a lift on its last drop
      assert.equal(at(first).shift, at(mid - arcSteps / 2).shift);
      keys.add(at(first).shift);
    }
    for (const k of keys) assert.ok([0, 5, -5].includes(k), `key ${k}: home or a fifth away`);
  }
});

test('planner: at most one part sits out a phrase', async () => {
  const { shuffleParams } = await import('../src/shuffle.ts');
  for (let n = 1; n <= 12; n++) {
    const p = { ...shuffleParams(n * 7919), drift: 1 };
    if (!(p.conduct > 0 && p.arrange >= 0.5)) continue; // the planner needs the full arrangement
    const moving = compileScore(p), still = compileScore({ ...p, drift: 0 });
    for (let ph = 200; ph < 260; ph++) {
      const s = ph * 8 * 16 + 4;
      const a = moving.cells(s), b = still.cells(s);
      const out = a.filter((c, k) => c === 'off' && b[k] !== 'off').length;
      assert.ok(out <= 1, `station ${n}, phrase ${ph}: ${out} parts sit out`);
    }
  }
});

test('planner: a new track changes at most two drum parts and one melodic part, to sounds of the genre', async () => {
  const { shuffleParams } = await import('../src/shuffle.ts');
  const { PRESETS } = await import('../src/presets.ts');
  const { TRAITS } = await import('../src/traits.ts');
  const { belongs, briefOf, genreOf } = await import('../src/brief.ts');
  let swaps = 0;
  for (let n = 1; n <= 12; n++) {
    const p = { ...shuffleParams(n * 7919), drift: 1, swapRate: 1 };
    const sc = compileScore(p);
    if (!(sc.params.conduct > 0 && sc.params.arrange >= 0.5)) continue;
    const brief = briefOf(PRESETS[genreOf(p)]);
    for (let a = 0; a < 60; a += 2) {
      const swap = sc.arcPlanOf(a).swap;
      let drums = 0, melodic = 0;
      for (const [i, c] of swap) {
        const home = p.channels[i];
        if (c.melodic) melodic++; else drums++;
        const name = c.patch;
        if (TRAITS[name]) assert.ok(belongs(brief, TRAITS[name], home.role), `station ${n} arc ${a}: ${name} for ${home.role}`);
        swaps++;
      }
      assert.ok(drums <= 2 && melodic <= 1, `station ${n} arc ${a}: ${drums} drum and ${melodic} melodic swaps`);
    }
  }
  assert.ok(swaps > 20, `only ${swaps} swaps`);
});

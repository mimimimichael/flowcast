import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { select, selectStation, startOf, scaleFor, tempoFor, strayOf, COMPOSITIONS, CANDIDATES } from '../src/artist/selection.ts';
import { PRESETS } from '../src/presets.ts';
import { GENRES, genreOf } from '../src/brief.ts';
import { resolveParams } from '../src/schema.ts';
import { encodeParams, decodeParams } from '../src/share.ts';
import { dlog2 } from '../src/math.ts';

const FAST = !!process.env.FLOWCAST_FAST;

test('dlog2 matches log2 from basic arithmetic', () => {
  for (const x of [1e-9, 0.001, 0.3, 0.5, 1, 1.5, 2, 3, 1234.5, 1e6]) assert.ok(Math.abs(dlog2(x) - Math.log2(x)) < 1e-9, `${x}`);
});

test('start parameters: gaps are filled from the seed, given values are kept', () => {
  assert.deepEqual(startOf(7), startOf(7));
  const s = startOf(7, { genre: GENRES[3], mood: 0.5, energy: -2 });
  assert.equal(s.genre, GENRES[3]);
  assert.equal(s.mood, 0.5);
  assert.equal(s.energy, -1, 'clamped');
  for (let n = 0; n < 200; n++) {
    const t = startOf(n * 7919);
    assert.ok(GENRES.includes(t.genre));
    assert.ok(t.mood >= -1 && t.mood <= 1 && t.energy >= -1 && t.energy <= 1);
  }
});

test('energy places the tempo, mood picks the scale, both inside the genre', () => {
  const rank = ['phrygian', 'harmonicMinor', 'minor', 'pentaMinor', 'dorian', 'mixolydian', 'pentaMajor', 'major', 'lydian'];
  for (const gi of GENRES) {
    const g = PRESETS[gi];
    let lastBpm = -1, lastScale = -1;
    for (const x of [-1, -0.5, 0, 0.5, 1]) {
      const bpm = tempoFor(g, x), scale = scaleFor(g, x);
      assert.ok(bpm >= g.bpmRange[0] && bpm <= g.bpmRange[1], g.name);
      assert.ok(bpm >= lastBpm, `${g.name}: tempo rises with energy`);
      assert.ok(g.scales.includes(scale), g.name);
      assert.ok(rank.indexOf(scale) >= lastScale, `${g.name}: scale brightens with mood`);
      lastBpm = bpm; lastScale = rank.indexOf(scale);
    }
  }
});

test('selection is deterministic, stays in its genre and keeps the genre\'s feel', () => {
  const a = selectStation(42), b = selectStation(42);
  assert.deepEqual(a, b);
  assert.notDeepEqual(selectStation(43), a);
  for (let n = 0; n < (FAST ? 4 : 12); n++) {
    const gi = GENRES[(n * 5) % GENRES.length], g = resolveParams(PRESETS[gi]);
    const p = selectStation(n * 104729 + 1, { genre: gi });
    assert.deepEqual(resolveParams(p), p);
    assert.deepEqual(decodeParams(encodeParams(p)), p);
    assert.equal(genreOf(p), gi, PRESETS[gi].name);
    for (const k of ['swing', 'form', 'progression', 'harmony', 'groove', 'arrange']) assert.equal(p[k], g[k], `${PRESETS[gi].name}: ${k}`);
  }
});

test('the Artist keeps the first draft that passes, or the closest', () => {
  for (let n = 1; n <= (FAST ? 3 : 10); n++) {
    const r = select(n * 7919);
    assert.ok(r.compositions.length >= 1 && r.compositions.length <= COMPOSITIONS);
    assert.ok(r.kits.length >= 2 && r.kits.length <= CANDIDATES + 1, 'the genre\'s kit, then the Curator\'s');
    // the station is a draft with the least stray (two drafts may be the same kit)
    const kept = r.kits.filter(k => isDeepStrictEqual(resolveParams(k.params), r.params));
    assert.ok(kept.length, 'the station is one of the drafts');
    assert.ok(kept.some(k => k.stray === Math.min(...r.kits.map(x => x.stray))));
    // drafting stops at the first kit that passes
    for (const k of r.kits.slice(1, -1)) assert.ok(k.stray > 0);
  }
});

test('a kit strays by balance and mud beyond the tolerances only', () => {
  const home = { kickBass: 3, mud: 0.1 };
  assert.equal(strayOf({ kickBass: 5, mud: 0.14 }, home), 0);
  assert.ok(strayOf({ kickBass: -3, mud: 0.1 }, home) > 0, 'bass far too loud');
  assert.ok(strayOf({ kickBass: 3, mud: 0.2 }, home) > 0, 'mud');
  assert.equal(strayOf({ kickBass: null, mud: 0.1 }, home), 0, 'a resting part is not judged');
});

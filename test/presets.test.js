import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, firstDiff, SLOW } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { encodeParams, decodeParams } from '../src/share.ts';
import { shuffleParams, genreOf, fits, GENRES } from '../src/shuffle.ts';
import { FIT } from '../src/fit.ts';
import { KITS, kitPatch } from '../src/patches.ts';
import { CATALOGUE, ROLE_CATEGORIES, patchesIn } from '../src/library.ts';

const N0 = 555_555_555 * 1000 + 777;

function loudness(p) {
  const { L, R } = renderRange(p, N0, 4 * SR);
  let peak = 0, sum = 0;
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    sum += L[i] * L[i] + R[i] * R[i];
  }
  return { peak, rms: Math.sqrt(sum / (2 * L.length)) };
}

for (const [i, preset] of PRESETS.entries()) {
  test(`preset ${i} "${preset.name}" plays, is sane and survives late joins`, SLOW, () => {
    const p = resolveParams(preset);
    const { peak, rms } = loudness(p);
    assert.ok(peak > 0.1 && peak <= 1, `peak ${peak}`);
    assert.ok(rms > 0.01 && rms < 0.5, `rms ${rms}`);
    assert.ok(encodeParams(p).length <= 8, 'a preset encodes to its index');
    const ref = renderRange(p, N0, 2 * SR);
    const late = renderRange(p, N0 + 12345, 2 * SR - 12345);
    assert.equal(firstDiff(ref.L.subarray(12345), late.L), -1);
  });
}

test('shuffle is deterministic, valid and audible', () => {
  assert.deepEqual(shuffleParams(42), shuffleParams(42));
  assert.notDeepEqual(shuffleParams(42), shuffleParams(43));
  for (let n = 0; n < 6; n++) {
    const p = shuffleParams(n * 104729);
    assert.deepEqual(resolveParams(p), p);
    assert.deepEqual(decodeParams(encodeParams(p)), p);
    const { peak, rms } = loudness(p);
    assert.ok(peak > 0.05 && peak <= 1 && rms > 0.005, `shuffle ${n}: peak ${peak} rms ${rms}`);
  }
});

test('shuffle in a genre stays in it, and genreOf finds a genre', () => {
  for (const g of GENRES) assert.equal(genreOf(resolveParams(PRESETS[g])), g, PRESETS[g].name);
  for (let n = 0; n < 40; n++) {
    const g = GENRES[n % GENRES.length];
    const p = shuffleParams(n * 7919 + 3, g);
    assert.equal(p.harmony, resolveParams(PRESETS[g]).harmony);
    assert.ok(p.bpm >= PRESETS[g].bpmRange[0] && p.bpm <= PRESETS[g].bpmRange[1], PRESETS[g].name);
    assert.equal(genreOf(shuffleParams(n + 1, genreOf(p))), genreOf(p));
  }
});

test('shuffle only makes swaps that fit', () => {
  const sound = (c, kit) => (c.patch === 'kit' ? kitPatch(kit, c.role) : c.patch);
  for (let n = 0; n < 200; n++) {
    const s = n * 104729 + 1;
    const p = shuffleParams(s);
    const g = resolveParams(PRESETS[genreOf(p)]);
    const palette = new Set(g.channels.flatMap(c => CATALOGUE[sound(c, g.kit)]?.tags || []));
    p.channels.forEach((c, ch) => {
      assert.notEqual(c.patch, 'gen', 'no generated patches');
      const old = sound(g.channels[ch], g.kit), now = sound(c, p.kit);
      if (old !== now) assert.ok(fits(c.role, old, now, palette, c.gate), `${s}: ${c.role} ${old} -> ${now}`);
    });
  }
});

test('the fit table covers every sound shuffle can pick (npm run fit)', () => {
  for (const role in ROLE_CATEGORIES) {
    const names = new Set(ROLE_CATEGORIES[role].flatMap(c => patchesIn(c)));
    for (const k of KITS) if (k[role]) names.add(k[role]);
    for (const name of names) assert.ok(FIT[role]?.[name], `${role} ${name}`);
  }
});

test('presets differ from each other', SLOW, () => {
  const hashes = PRESETS.map(p => { const r = renderRange(resolveParams(p), N0, SR / 2); return sha256(r.L, r.R); });
  assert.equal(new Set(hashes).size, PRESETS.length);
});

test('old knob names still load: groove (number) is feel, beat is groove', () => {
  const old = resolveParams({ groove: 0.4, beat: 'house' });
  assert.equal(old.feel, 0.4);
  assert.equal(old.groove, 'house');
  assert.equal(old.beat, undefined);
  const now = resolveParams({ feel: 0.4, groove: 'house' });
  assert.deepEqual(old, now);
  assert.deepEqual(resolveParams(now), now);
  assert.equal(resolveParams({ groove: 0.7 }).groove, 'off');
});

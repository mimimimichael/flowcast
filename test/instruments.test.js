import { test } from 'node:test';
import { CATALOGUE, PADS, CATEGORIES, TAGS, ROLE_CATEGORIES, patchesIn } from '../src/library.ts';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { renderRange, sha256, firstDiff, SLOW } from './helpers.js';
import { SYNTH } from './fixtures.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { PATCHES, PATCH_NAMES, KITS, KIT_NAMES, KIT_ROLES, SOUND_KNOBS, genPatch } from '../src/patches.ts';
import { CHANNEL_KNOBS, ROLES, resolveParams, setKit, setPatch } from '../src/schema.ts';
import { encodeParams, decodeParams } from '../src/share.ts';
import { GENRES } from '../src/shuffle.ts';

const N0 = 987_654_321 * 1000 + 4242;
const KNOBS = new Set(CHANNEL_KNOBS.map(d => d[0]));
const hashOf = (p, frames = SR / 2) => { const r = renderRange(p, N0, frames); return sha256(r.L, r.R); };

test('late joiners match with every synthesis feature switched on', SLOW, () => {
  const total = 5 * SR;
  const ref = renderRange(SYNTH, N0, total);
  for (const joinAfter of [1, 4111, SR + 333, 3 * SR + 5]) {
    const late = renderRange(SYNTH, N0 + joinAfter, total - joinAfter);
    assert.equal(firstDiff(ref.L.subarray(joinAfter), late.L), -1, `L differs, join +${joinAfter}`);
    assert.equal(firstDiff(ref.R.subarray(joinAfter), late.R), -1, `R differs, join +${joinAfter}`);
  }
  const blocks = renderRange(SYNTH, N0, total, [3, 128, 1000, 4096]);
  assert.equal(sha256(blocks.L, blocks.R), sha256(ref.L, ref.R));
});

test('format 1 strings still decode and re-encode', () => {
  const v1 = JSON.parse(readFileSync(new URL('./v1-strings.json', import.meta.url), 'utf8'));
  for (const [name, c] of Object.entries(v1.cases)) {
    const p = decodeParams(c.string);
    assert.deepEqual(decodeParams(encodeParams(p)), p, `${name} re-encodes`);
  }
});

test('the library is consistent', () => {
  for (const [name, patch] of Object.entries(PATCHES)) {
    for (const k of Object.keys(patch)) assert.ok(SOUND_KNOBS.includes(k), `${name}: ${k} is not a sound knob`);
  }
  for (const k of SOUND_KNOBS) assert.ok(KNOBS.has(k), k);
  assert.equal(new Set(KIT_NAMES).size, KITS.length);
  for (const kit of KITS) for (const r of KIT_ROLES) assert.ok(PATCHES[kit[r]], `${kit.name}.${r} = ${kit[r]}`);
  for (const r of KIT_ROLES) assert.ok(ROLES.includes(r), r);
  assert.equal(GENRES.length, 48);
  // every patch is catalogued, in a known category with known tags
  for (const name of PATCH_NAMES) {
    const e = CATALOGUE[name];
    assert.ok(e, `${name} is not in the catalogue`);
    assert.ok(PADS.includes(e.category) || CATEGORIES.includes(e.category), `${name}: ${e.category}`);
    for (const t of e.tags) assert.ok(TAGS.includes(t), `${name}: tag ${t}`);
  }
  for (const r of KIT_ROLES) assert.ok(ROLE_CATEGORIES[r].every(c => patchesIn(c).length > 0), r);
  for (const i of GENRES) {
    const g = PRESETS[i];
    assert.ok(KIT_NAMES.includes(g.kit), `${g.name}: kit ${g.kit}`);
    assert.ok(g.bpm >= g.bpmRange[0] && g.bpm <= g.bpmRange[1], g.name);
    for (const c of g.channels) assert.ok(c.patch === 'kit' || PATCHES[c.patch], `${g.name}: ${c.patch}`);
  }
});

test('patches sit under explicit knobs', () => {
  const c = resolveParams({ channels: [{ role: 'bass', patch: 'acid bass', cutoff: 999 }] }).channels[0];
  assert.equal(c.wave, 'saw');
  assert.equal(c.filter, 'lp24');
  assert.equal(c.cutoff, 999);
  const k = resolveParams({ kit: 'sid chip', channels: [{ role: 'lead', patch: 'kit' }] }).channels[0];
  assert.equal(k.pwmDepth, PATCHES['sid lead'].pwmDepth);
});

test('swapping a kit or a patch costs one knob in the string', () => {
  for (const i of [GENRES[0], GENRES[10], GENRES[25]]) {
    const g = resolveParams(PRESETS[i]);
    const base = encodeParams(g).length;
    const kit = setKit(g, KIT_NAMES.find(n => n !== g.kit));
    assert.notEqual(hashOf(kit), hashOf(g), 'kit swap changes the sound');
    assert.ok(encodeParams(kit).length <= base + 3, encodeParams(kit));
    assert.deepEqual(decodeParams(encodeParams(kit)), kit);
    const swapped = setPatch(kit, 1, 'fm bell');
    assert.ok(encodeParams(swapped).length <= base + 6, encodeParams(swapped));
    assert.deepEqual(decodeParams(encodeParams(swapped)), swapped);
    // a tweak on top of a patch is stored as just that tweak
    swapped.channels[1].cutoff = 1234;
    assert.ok(encodeParams(swapped).length <= base + 12);
    assert.deepEqual(decodeParams(encodeParams(swapped)), resolveParams(swapped));
  }
});

test('generated patches are deterministic, valid and audible', () => {
  const h = createHash('sha256');
  for (const role of KIT_ROLES) {
    for (let n = 0; n < 50; n++) {
      const p = genPatch(role, n * 7919);
      assert.deepEqual(p, genPatch(role, n * 7919));
      for (const k of Object.keys(p)) assert.ok(SOUND_KNOBS.includes(k), k);
      h.update(JSON.stringify(p));
    }
    const params = resolveParams({ seed: 'gen', bpm: 120, channels: [{ role, patch: 'gen', patchSeed: 77, rhythm: 'four', presence: 1, octave: 3 }] });
    const { L } = renderRange(params, N0, SR);
    let peak = 0;
    for (const v of L) peak = Math.max(peak, Math.abs(v));
    assert.ok(peak > 0.01, `${role}: peak ${peak}`);
  }
  // The generator is part of the station format: changing it changes every
  // shared 'gen' patch. Update this hash only on purpose.
  assert.equal(h.digest('hex').slice(0, 16), GEN_HASH);
});

const GEN_HASH = '6e6bec7750909d0e';

// Golden fingerprint over all genres. Regenerate intentionally with
// UPDATE_GOLDEN=1 npm test.
test('golden genre renders', () => {
  const file = new URL('./golden-genres.json', import.meta.url);
  const h = createHash('sha256');
  for (const i of GENRES) {
    const { L, R } = renderRange(resolveParams(PRESETS[i]), N0, SR / 4);
    h.update(sha256(L, R));
  }
  const hash = h.digest('hex');
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    writeFileSync(file, JSON.stringify({ n0: N0, frames: SR / 4, genres: GENRES.length, sha256: hash }, null, 2) + '\n');
  }
  assert.equal(hash, JSON.parse(readFileSync(file, 'utf8')).sha256);
});

test('docs/SOUNDS.md is up to date (npm run docs:sounds)', async () => {
  const { SOUNDS_MD } = await import('../scripts/sounds.js');
  assert.equal(readFileSync(new URL('../docs/SOUNDS.md', import.meta.url), 'utf8'), SOUNDS_MD);
});

test('late joiners match on the physical, modal, drawbar and formant engines', SLOW, () => {
  const p = resolveParams({ seed: 'engines', bpm: 150, channels: [
    { role: 'arp', patch: 'nylon guitar', pulses: 8, density: 0.3 }, { role: 'lead', patch: 'vibraphone', pulses: 5, gate: 3 },
    { role: 'pad', patch: 'tonewheel jazz', pulses: 3, gate: 4 }, { role: 'pad', patch: 'choir aah', gate: 16 },
    { role: 'perc', patch: 'conga hi', rhythm: 'tresillo' }, { role: 'bass', patch: 'upright bass', pulses: 5, steps: 8 },
  ] });
  const total = 4 * SR;
  const ref = renderRange(p, N0, total);
  for (const join of [1, 4099, SR + 77, 3 * SR - 5]) {
    const late = renderRange(p, N0 + join, total - join);
    assert.equal(firstDiff(ref.L.subarray(join), late.L), -1, `L join +${join}`);
    assert.equal(firstDiff(ref.R.subarray(join), late.R), -1, `R join +${join}`);
  }
  let peak = 0;
  for (const v of ref.L) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
  assert.ok(peak > 0.05, `peak ${peak}`);
});

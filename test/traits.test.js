import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRAITS, LINEAGES, ERAS, CHARACTERS, TEXTURES, FAMILIES, USES, traitsOf } from '../src/traits.ts';
import { CATALOGUE, ROLE_CATEGORIES } from '../src/library.ts';
import { PATCH_NAMES, KIT_ROLES } from '../src/patches.ts';
import { PRESETS } from '../src/presets.ts';

test('every sound has traits, and every trait is known', () => {
  for (const name of PATCH_NAMES) {
    const t = traitsOf(name);
    assert.ok(t, `${name} has no traits`);
    assert.equal(t.slot, CATALOGUE[name].category, name);
    assert.ok(LINEAGES.includes(t.lineage), `${name}: lineage ${t.lineage}`);
    assert.ok(ERAS.includes(t.era), `${name}: era ${t.era}`);
    assert.ok(TEXTURES.includes(t.texture), `${name}: texture ${t.texture}`);
    assert.ok(t.character.length >= 1 && t.character.length <= 3, `${name}: 1 to 3 characters`);
    for (const c of t.character) assert.ok(CHARACTERS.includes(c), `${name}: character ${c}`);
    assert.ok(Object.keys(t.affinity).length >= 1, `${name}: no family`);
    for (const f of Object.keys(t.affinity)) assert.ok(Object.values(FAMILIES).includes(f), `${name}: family ${f}`);
    assert.equal(Object.values(t.affinity).filter(w => w === 1).length, 1, `${name}: one home family`);
    if (t.drum) assert.equal(t.uses.length, 0, `${name}: a drum has no uses`);
    else assert.ok(t.uses.length >= 1, `${name}: a pitched sound needs a use`);
    for (const u of t.uses) assert.ok(USES.includes(u), `${name}: use ${u}`);
  }
  for (const name of Object.keys(TRAITS)) assert.ok(PATCH_NAMES.includes(name), `${name} is not a patch`);
});

test('families are the families of the genres', () => {
  const genre = new Set(PRESETS.filter(p => p.family).map(p => p.family));
  assert.deepEqual(new Set(Object.values(FAMILIES)), genre);
});

test('traits agree with the style tags shuffle gates on', () => {
  for (const name of PATCH_NAMES) {
    const t = TRAITS[name], tags = CATALOGUE[name].tags;
    assert.equal(tags.includes('chip'), t.lineage === 'chip', `${name}: chip tag and chip lineage`);
    if (tags.includes('lofi')) assert.ok(t.texture === 'lofi' || t.texture === 'crushed', `${name}: lofi tag, texture ${t.texture}`);
  }
});

test('every family has a choice of sounds for every kit role', () => {
  for (const family of Object.values(FAMILIES)) {
    for (const role of KIT_ROLES) {
      const n = PATCH_NAMES.filter(s => ROLE_CATEGORIES[role].includes(TRAITS[s].slot) && TRAITS[s].affinity[family]).length;
      assert.ok(n >= 2, `${family} ${role}: only ${n}`);
    }
  }
});

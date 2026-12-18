import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { GENRES } from '../src/shuffle.ts';
import { genreTree, styleOf, familyOf, shuffleFamily, BLURBS } from '../src/genres.ts';
import { resolveParams } from '../src/schema.ts';

test('the genre tree holds every genre once, in preset order, with a blurb', () => {
  const tree = genreTree();
  assert.equal(genreTree(), tree, 'same array every call');
  const indices = tree.flatMap(f => f.styles.map(s => s.index));
  assert.deepEqual([...indices].sort((a, b) => a - b), GENRES);
  for (const f of tree) {
    assert.ok(f.label && f.styles.length > 0);
    for (let k = 1; k < f.styles.length; k++) assert.ok(f.styles[k].index > f.styles[k - 1].index);
    for (const s of f.styles) {
      assert.equal(PRESETS[s.index].name, s.name);
      assert.equal(PRESETS[s.index].family, f.family);
      assert.ok(BLURBS[s.name], `blurb for ${s.name}`);
      assert.ok(s.blurb.length <= 48, `blurb for ${s.name} is short`);
    }
  }
  assert.equal(tree[0].family, 'house');
  assert.equal(tree.find(f => f.family === 'breaks & bass').styles.find(s => s.name === 'uk garage').label, 'UK Garage');
});

test('a genre preset is its own style and family', () => {
  for (const i of GENRES) {
    const p = resolveParams(PRESETS[i]);
    assert.equal(styleOf(p), i, PRESETS[i].name);
    assert.equal(familyOf(p), PRESETS[i].family);
  }
});

test('shuffle in family stays in the family and reaches several styles', () => {
  const house = genreTree().find(f => f.family === 'house');
  const seen = new Set();
  for (let n = 1; n <= 40; n++) {
    const p = shuffleFamily(n, 'house');
    assert.deepEqual(p, shuffleFamily(n, 'house'));
    assert.equal(familyOf(p), 'house', `seed ${n}`);
    seen.add(styleOf(p));
  }
  assert.ok(seen.size >= Math.min(5, house.styles.length), `reached ${seen.size} styles`);
});

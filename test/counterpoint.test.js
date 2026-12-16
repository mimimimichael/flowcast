import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveParams } from '../src/schema.js';
import { compileScore } from '../src/score.js';
import { PRESETS } from '../src/presets.js';

const station = name => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === name), arrange: 0, variation: 0, drift: 0 });
  p.channels = p.channels.map(c => ({ ...c, presence: 1 }));
  return p;
};

// Sounding pitch of a channel at a step: its last onset at or before it.
function sounding(score, ch, step, back = 16) {
  for (let s = step; s > step - back; s--) {
    const c = score.cells(s)[ch];
    if (Array.isArray(c)) return c[0].midi;
  }
  return null;
}

for (const name of ['trance', 'synthwave', 'italo disco', 'c64']) {
  test(`${name}: no parallel fifths or octaves between lead and bass on the beats`, () => {
    const p = station(name);
    const score = compileScore(p);
    const lead = p.channels.findIndex(c => c.role === 'lead');
    const bass = p.channels.findIndex(c => c.role === 'bass');
    let prev = null, parallels = 0, pairs = 0;
    for (let s = 16 * 5000; s < 16 * 5128; s += 4) {
      const cell = score.cells(s)[lead];
      if (!Array.isArray(cell)) continue;
      const l = cell[0].midi, b = sounding(score, bass, s);
      if (b === null) { prev = null; continue; }
      const iv = (l - b + 120) % 12;
      if (prev && (iv === 0 || iv === 7) && prev.iv === iv && prev.l !== l && prev.b !== b) parallels++;
      pairs++;
      prev = { l, b, iv };
    }
    assert.ok(pairs > 50, `${pairs} pairs`);
    assert.ok(parallels <= pairs * 0.03, `${parallels} parallels in ${pairs} pairs`);
  });
}

test('arps and stabs leave room where the lead starts a note', () => {
  const p = station('trance');
  const score = compileScore(p);
  const lead = p.channels.findIndex(c => c.role === 'lead');
  const arp = p.channels.findIndex(c => c.role === 'arp');
  let both = 0, leadOn = 0;
  for (let s = 16 * 5000; s < 16 * 5064; s++) {
    const row = score.cells(s);
    if (!Array.isArray(row[lead])) continue;
    leadOn++;
    if (Array.isArray(row[arp])) both++;
  }
  assert.ok(leadOn > 50 && both < leadOn * 0.5, `${both} of ${leadOn}`);
});

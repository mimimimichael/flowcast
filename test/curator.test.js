import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleKit, briefOf, kitOf, newKit, nextSound, shortlist, soundLabel, soundOf } from '../src/artist/curator.ts';
import { PRESETS } from '../src/presets.ts';
import { GENRES } from '../src/shuffle.ts';
import { TRAITS } from '../src/traits.ts';
import { resolveParams } from '../src/schema.ts';
import { encodeParams, decodeParams } from '../src/share.ts';

test('a kit is a pure function of genre and seed, and survives a share string', () => {
  for (const gi of GENRES.slice(0, 8)) {
    const g = PRESETS[gi], p = resolveParams(g);
    const a = assembleKit(p, g, 1234), b = assembleKit(p, g, 1234);
    assert.deepEqual(a, b, g.name);
    assert.deepEqual(decodeParams(encodeParams(a)), a, g.name);
  }
});

test('assembled kits belong to their genre', () => {
  for (const gi of GENRES) {
    const g = PRESETS[gi], ref = resolveParams(g), brief = briefOf(g);
    for (let n = 1; n <= 6; n++) {
      const p = assembleKit(ref, g, n * 7919);
      const kit = kitOf(p), home = kitOf(ref);
      kit.forEach((name, ch) => {
        if (name === home[ch]) return;
        const t = TRAITS[name];
        assert.ok(brief.textures.has(t.texture), `${g.name}: ${name} brings ${t.texture}`);
        assert.ok(t.affinity[brief.family] || brief.lineage[t.lineage] >= 0.5, `${g.name}: ${name} does not belong`);
        assert.ok(shortlist(ref.channels[ch], home[ch], brief).some(x => x.name === name), `${g.name}: ${name} not on the shortlist`);
      });
      // no sound twice, unless the genre itself plays it twice
      const dup = k => k.filter((x, i) => k.indexOf(x) !== i).length;
      assert.ok(dup(kit) <= dup(home), `${g.name}: ${kit.join(', ')}`);
    }
  }
});

test('the Curator varies the kit but keeps hand-tuned parts', () => {
  let changed = 0, total = 0;
  for (const gi of GENRES) {
    const g = PRESETS[gi], ref = resolveParams(g);
    const kits = new Set();
    for (let n = 1; n <= 8; n++) {
      const p = assembleKit(ref, g, n * 104729);
      kits.add(p.channels.map(c => `${soundOf(c, p.kit)}/${c.decay}/${c.note}`).join('|')); // variants count
      p.channels.forEach((c, ch) => { total++; if (soundOf(c, p.kit) !== soundOf(ref.channels[ch], ref.kit)) changed++; });
    }
    assert.ok(kits.size >= 4, `${g.name}: only ${kits.size} different kits in 8 draws`);
  }
  assert.ok(changed / total > 0.25 && changed / total < 0.8, `share of parts changed: ${(changed / total).toFixed(2)}`);
});

test('newKit keeps pinned parts exactly and is pure', () => {
  for (const gi of GENRES.slice(0, 10)) {
    const g = PRESETS[gi], start = assembleKit(resolveParams(g), g, 99);
    const pins = [0, 2].filter(ch => start.channels[ch]);
    const before = JSON.stringify(start);
    const a = newKit(start, g, 4242, { pins }), b = newKit(start, g, 4242, { pins });
    assert.equal(JSON.stringify(start), before, `${g.name}: input mutated`);
    assert.deepEqual(a, b, g.name);
    for (const ch of pins) assert.deepEqual(a.channels[ch], resolveParams(start).channels[ch], `${g.name}: pin ${ch}`);
  }
});

test('character bias moves the picks', () => {
  let moved = 0;
  for (const gi of GENRES) {
    const g = PRESETS[gi], ref = resolveParams(g);
    const plain = [], warm = [];
    for (let n = 1; n <= 4; n++) {
      plain.push(kitOf(newKit(ref, g, n * 31)).join());
      warm.push(kitOf(newKit(ref, g, n * 31, { bias: { warmth: 1, grit: 1, era: -1 } })).join());
    }
    if (plain.join() !== warm.join()) moved++;
  }
  assert.ok(moved >= GENRES.length / 2, `bias moved ${moved} of ${GENRES.length} genres`);
});

test('nextSound cycles through the shortlist and soundLabel names it', () => {
  for (const gi of GENRES.slice(0, 10)) {
    const g = PRESETS[gi];
    let p = resolveParams(g);
    const seen = new Set([soundLabel(p, 0).name + soundLabel(p, 0).variant]);
    for (let i = 0; i < 4; i++) {
      p = nextSound(p, g, 0);
      const l = soundLabel(p, 0);
      assert.ok(TRAITS[l.name], `${g.name}: ${l.name}`);
      seen.add(l.name + l.variant);
    }
    assert.ok(seen.size >= 2, `${g.name}: nextSound stuck on ${[...seen]}`);
  }
});

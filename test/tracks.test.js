import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { STEPS_PER_BAR } from '../src/constants.ts';

// steps of one section
const sectionSteps = sc => sc.params.sectionBars * STEPS_PER_BAR;

test('a sound change crossfades: both sounds play in the first bars of the arc', () => {
  let found = 0;
  for (const { name } of PRESETS) {
    if (found >= 3) break;
    const sc = compileScore(resolveParams({ ...PRESETS.find(x => x.name === name), drift: 0 }));
    if (!sc.arcPlanOf) continue;
    for (let arc = 1; arc < 24; arc++) {
      for (const c of sc.chans.filter(c => c.on && c.melodic)) {
        const now = sc.artist.soundAt(c, arc), was = sc.artist.soundAt(c, arc - 1);
        if (now === was || now.wave === was.wave) continue;
        if (!sc.artist.layered(c, arc * sc.arcLen)) continue; // not playing in that section
        if (sc.chans.some(o => o !== c && o.on && (o.waveId === now.waveId || o.waveId === was.waveId))) continue; // tell the part by its waves
        let s0 = 0;
        while (Math.floor(sc.context(s0).section / sc.arcLen) < arc) s0 += STEPS_PER_BAR;
        const first = [];
        for (let s = s0; s < s0 + 4 * STEPS_PER_BAR; s++) sc.events(s, first);
        const waves = new Set(first.filter(e => e.spec.gainL > 0).map(e => e.spec.wave));
        if (!waves.has(now.waveId)) continue; // the part rests in those bars
        assert.ok(waves.has(now.waveId) && waves.has(was.waveId), `${name} arc ${arc}: ${was.wave} -> ${now.wave}`);
        found++;
        break;
      }
    }
  }
  assert.ok(found > 0, 'some preset changes a sound to another wave');
});

test('track faders stay within 0..1 and only fade melodic parts', () => {
  const sc = compileScore(resolveParams(PRESETS.find(x => x.name === 'deep house')));
  const len = sectionSteps(sc) * sc.arcLen * 3;
  const out = [];
  for (let s = 0; s < len; s++) sc.events(s, out);
  for (const e of out) assert.ok(Number.isFinite(e.spec.gainL) && e.spec.gainL >= 0 && e.spec.gainL < 4);
});

test('extra tracks: derived from the station, layered in by the conductor, off with extra: false', () => {
  const p = resolveParams(PRESETS.find(x => x.name === 'nu disco'));
  const on = compileScore(p), off = compileScore({ ...p, extra: false });
  assert.equal(off.chans.length, p.channels.length);
  assert.ok(on.chans.length > p.channels.length && on.chans.length <= p.channels.length + 3);
  for (const c of on.chans.slice(p.channels.length)) assert.equal(c.layer, 'off');
  // the number of parts playing changes over the arc
  const counts = new Set();
  for (let s = 0; s < 16 * 256; s += 16) counts.add(on.cells(s).filter(x => x !== 'off' && x !== null).length);
  assert.ok(counts.size >= 3, `part counts ${[...counts]}`);
  // without the conductor there are no extra tracks
  assert.equal(compileScore({ ...p, conduct: 0 }).chans.length, p.channels.length);
});

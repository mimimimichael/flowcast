import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newKit, nextSound, soundLabel } from '../src/artist/curator.ts';
import { compileScore } from '../src/score.ts';
import { Engine } from '../src/engine.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams, setPatch } from '../src/schema.ts';
import { decodeParams, encodeParams } from '../src/share.ts';
import { matchGain } from '../src/match.ts';

const genre = name => PRESETS.find(p => p.name === name);
const partOf = (p, role) => p.channels.findIndex(c => c.role === role);

/** Level in dB of the given parts over bars 64 to 68, dry, without swaps. */
function level(params, part) {
  const p = { ...params, arrange: 0, conduct: 0, drift: 0, tempoDrift: 0, polish: false, space: 0 };
  p.channels = p.channels.map((c, i) => ({ ...c, on: i === part, presence: 1 }));
  const sc = compileScore(p), n0 = sc.stepStart(64 * 16), frames = Math.round(sc.stepStart(68 * 16) - n0);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  const e = new Engine(p);
  for (let i = 0; i < frames; i += 1024) {
    const n = Math.min(1024, frames - i);
    e.render(L.subarray(i, i + n), R.subarray(i, i + n), n0 + i, n);
  }
  let s = 0;
  for (let i = 0; i < frames; i++) s += (L[i] ** 2 + R[i] ** 2) / 2;
  return 10 * Math.log10(s / frames + 1e-12);
}

test('the chords of nu disco and french house are heard, also after nextSound', () => {
  for (const name of ['nu disco', 'french house']) {
    const g = genre(name);
    let p = resolveParams(g);
    const pad = partOf(p, 'pad'), bass = level(p, partOf(p, 'bass'));
    for (let i = 0; i < 6; i++) {
      const l = level(p, pad);
      assert.ok(l > bass - 18 && l < bass, `${name}, ${soundLabel(p, pad).name}: ${l.toFixed(1)} dB, bass ${bass.toFixed(1)} dB`);
      p = nextSound(p, g, pad);
    }
  }
});

test('a sound that does not speak at a note length is no level reference', () => {
  // on 16th stabs the string machine is still fading in
  const slow = matchGain('pad', 'string machine', 0.65, 'e-piano', 0.87, 1);
  const quick = matchGain('pad', 'organ', 0.5, 'e-piano', 0.87, 1);
  assert.ok(slow > quick / 2, `${slow} against ${quick}`);
  // on long chords it speaks, and the match is its own level
  assert.ok(matchGain('pad', 'string machine', 0.65, 'organ', 0.5, 16) < 0.5);
});

test('the Artist never swaps a sound the Operator chose', () => {
  for (const name of ['nu disco', 'melodic house']) {
    const g = genre(name);
    for (const drift of [0, 0.6]) {
      const wild = { ...resolveParams(g), swapRate: 1, drift };
      const lead = partOf(wild, 'lead');
      const swapped = p => {
        const sc = compileScore(p);
        let n = 0;
        for (let a = 0; a < 48; a++) if (sc.arcPlanOf(a).swap.has(lead)) n++;
        return n;
      };
      assert.ok(swapped(wild) > 0, `${name}, drift ${drift}: the lead swaps by default`);
      assert.equal(swapped(setPatch(wild, lead, 'e-piano', { keep: true })), 0, `${name}, drift ${drift}: e-piano`);
      assert.equal(swapped(nextSound(wild, g, lead)), 0, `${name}, drift ${drift}: nextSound`);
    }
  }
});

test('keep survives a share string and ends with a new kit, unless pinned', () => {
  const g = genre('nu disco'), p0 = resolveParams(g), lead = partOf(p0, 'lead');
  const p = nextSound(p0, g, lead);
  assert.equal(p.channels[lead].keep, true);
  assert.deepEqual(decodeParams(encodeParams(p)), p);
  assert.equal(newKit(p, g, 7).channels[lead].keep, false);
  assert.equal(newKit(p, g, 7, { pins: [lead] }).channels[lead].keep, true);
});

test('strings from format 18 still decode', () => {
  // nu disco with an e-piano lead, encoded before `keep` existed
  const p = decodeParams('EiMAB-QDRQ');
  assert.equal(p.channels[6].patch, 'e-piano');
  assert.ok(p.channels.every(c => c.keep === false));
});

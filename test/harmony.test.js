import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTES, HARMONIES, parseChord, parseProgression, chordScale, voiceLead, paletteFor, themeScale, foreignTones } from '../src/harmony.ts';
import { shuffleParams } from '../src/shuffle.ts';
import { SCALES, resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { PRESETS } from '../src/presets.ts';

test('every progression in the library parses', () => {
  let n = 0;
  for (const name of Object.keys(PALETTES)) {
    for (const mode of PALETTES[name]) for (const s of mode) { assert.ok(parseProgression(s).chords.length > 0, s); n++; }
  }
  assert.ok(n >= 150, `${n} progressions`);
  for (const h of HARMONIES) for (const sc of Object.keys(SCALES)) assert.ok(paletteFor(h, sc).length > 0, `${h} ${sc}`);
});

test('chord symbols mean what they say', () => {
  assert.deepEqual(parseChord('V7').tones, [7, 11, 14, 17]);
  assert.deepEqual(parseChord('iv7').tones, [5, 8, 12, 15]);
  assert.deepEqual(parseChord('bVImaj7').tones, [8, 12, 15, 19]);
  assert.deepEqual(parseChord('iiø7').tones, [2, 5, 8, 12]);
  assert.equal(parseChord('i7/7').bass, 10);
  assert.equal(parseChord('V/3').bass, 11);
  assert.equal(parseChord('i:2').dur, 2);
});

test('chord scales bend the station scale to the chord', () => {
  const minor = SCALES.minor, major = SCALES.major;
  const cs = s => chordScale(s.scale, parseChord(s.chord).tones).join(',');
  assert.equal(cs({ scale: minor, chord: 'V7' }), '0,2,3,5,7,8,11'); // harmonic minor: leading tone
  assert.equal(cs({ scale: minor, chord: 'IV' }), '0,2,3,5,7,9,10'); // dorian IV
  assert.equal(cs({ scale: major, chord: 'bVII' }), '0,2,4,5,7,9,10'); // mixolydian
  assert.equal(cs({ scale: major, chord: 'II7' }), '0,2,4,6,7,9,11'); // lydian: secondary dominant
  assert.equal(cs({ scale: minor, chord: 'bII' }), '0,1,3,5,7,8,10'); // phrygian
});

test('voice leading keeps common tones and moves the rest by small steps', () => {
  const { chords } = parseProgression('i7 iv7 bVIImaj7 bIIImaj7');
  const v = voiceLead(chords, 5, 4);
  for (let k = 1; k < v.length; k++) {
    const moved = v[k].reduce((s, x) => s + Math.min(...v[k - 1].map(y => Math.abs(x - y))), 0);
    assert.ok(moved <= 4, `chord ${k} moves ${moved} semitones: ${v[k - 1]} -> ${v[k]}`);
  }
});

test('the theory composer plays chord tones from the library on the downbeat', () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'deep house'), arrange: 0 });
  p.channels = p.channels.map(c => ({ ...c, presence: 1 }));
  const score = compileScore(p);
  const pad = p.channels.findIndex(c => c.role === 'pad' && c.gate >= 8);
  for (let bar = 4000; bar < 4032; bar++) {
    const ctx = score.context(bar * 16);
    const tones = ctx.h.prog.chords[ctx.chord].tones.map(t => (t + p.key) % 12);
    const cell = score.cells(bar * 16)[pad];
    if (!Array.isArray(cell)) continue;
    for (const n of cell) assert.ok(tones.includes(n.midi % 12), `bar ${bar}: ${n.midi} not in chord`);
  }
});


test('a progression that leaves the station scale plays in the nearest scale it fits', () => {
  const ts = (scale, prog) => themeScale(parseProgression(prog), SCALES[scale]).join(',');
  // fits: the station keeps its own scale
  assert.equal(ts('dorian', 'i7:2 IV7:2'), SCALES.dorian.join(','));
  assert.equal(ts('minor', 'i bVI bIII bVII'), SCALES.minor.join(','));
  // a minor-mode dominant's leading tone is free (harmonic minor, by chord)
  assert.equal(ts('minor', 'i iv V i'), SCALES.minor.join(','));
  // natural-minor progressions on a dorian station play in natural minor
  assert.equal(ts('dorian', 'i bVI bIII bVII'), SCALES.minor.join(','));
  // a borrowed bII asks for phrygian; a bVII in major for mixolydian
  assert.equal(ts('minor', '!i bII i bII'), SCALES.phrygian.join(','));
  assert.equal(ts('lydian', 'I bVII IV I'), SCALES.mixolydian.join(','));
  // pentatonic stations keep their scale
  assert.equal(ts('pentaMajor', 'I bVII IV I'), SCALES.pentaMajor.join(','));
});

test('shuffled stations rarely play outside the scale of their track', () => {
  // Measured over the melodic parts of 40 shuffles: the share of note time
  // outside the scale the track plays in. Before themeScale it was about 7%
  // (dorian, lydian and mixolydian stations flipping a degree on every
  // borrowed chord), with it about 2% (dominants in minor, mixtures no
  // seven-note scale of the mode holds).
  const mod = (a, n) => ((a % n) + n) % n;
  let all = 0, out = 0;
  for (let k = 1; k <= 40; k++) {
    const sc = compileScore(shuffleParams(k * 7919));
    const p = sc.params;
    for (let s = 32 * 16; s < 48 * 16; s++) {
      const ctx = sc.context(s);
      const key = p.key + ctx.shift;
      sc.cells(s).forEach((cell, c) => {
        if (!cell || cell === 'off' || !['bass', 'lead', 'arp', 'pad'].includes(p.channels[c].role)) return;
        for (const n of cell) {
          const len = Math.min(n.len || 1, 16);
          all += len;
          if (!ctx.h.scale.includes(mod(n.midi - key, 12))) out += len;
        }
      });
    }
  }
  assert.ok(out / all < 0.04, `${(100 * out / all).toFixed(1)}% of note time outside the track's scale`);
  assert.equal(foreignTones(parseProgression('i bVI bIII bVII'), SCALES.dorian, true), 1); // the bVI's flat sixth
});

test('the harmonic arc: breakdowns leave home, builds hold the dominant, drops land on the tonic', () => {
  let brk = 0, brkHome = 0, builds = 0, dom = 0, drops = 0, home = 0;
  for (let n = 1; n <= 30; n++) {
    const sc = compileScore(shuffleParams(n * 7919));
    let prev = null;
    for (let bar = 32; bar < 160; bar++) {
      const ctx = sc.context(bar * 16 + 8);
      const root = ctx.h.prog.chords[ctx.chord].root;
      if (ctx.kind === 1) { brk++; if (root === 0) brkHome++; }
      const next = sc.context((bar + 1) * 16);
      if (next.kind === 2 && ctx.kind !== 2) { builds++; if (root === 7 || root === 10) dom++; }
      if (ctx.kind === 2 && prev !== 2 && ctx.barInSection === 0) { drops++; if (root === 0) home++; }
      prev = ctx.kind;
    }
  }
  assert.ok(brk > 0 && brkHome <= 0.1 * brk, `${brkHome} of ${brk} breakdown bars on the tonic chord`);
  assert.ok(builds > 0 && dom >= 0.85 * builds, `${dom} of ${builds} builds end on V or bVII`);
  assert.ok(drops > 0 && home >= 0.85 * drops, `${home} of ${drops} drops start on the tonic chord`);
});

// Shuffle: a random but musical station from a number.
//
// shuffleParams(n) is deterministic: the same n always gives the same
// station. It starts from a random preset (which keeps the mix balanced) and
// rolls the knobs that change character, within ranges that stay musical.
// Fully random registers would mostly produce noise.

import { rand } from './prng.js';
import { PRESETS } from './presets.js';
import { FORMS, resolveParams } from './schema.js';

const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'no', 'vi', 'sa', 'de', 'ko', 'ny', 'ba', 'fe', 'gu', 'xi'];
const SCALES = ['minor', 'dorian', 'phrygian', 'major', 'mixolydian', 'harmonicMinor', 'pentaMinor', 'lydian'];

export function shuffleParams(n) {
  let k = 0;
  const r = () => rand(n >>> 0, k++);
  const pick = list => list[Math.floor(r() * list.length)];
  const range = (lo, hi) => lo + (hi - lo) * r();
  const chance = x => r() < x;

  const preset = resolveParams(PRESETS[Math.floor(r() * PRESETS.length)]);
  const p = { ...preset };
  p.seed = pick(SYL) + pick(SYL) + pick(SYL) + '-' + Math.floor(r() * 100);
  p.bpm = Math.round(preset.bpm * range(0.85, 1.15));
  p.key = Math.floor(r() * 12);
  p.scale = pick(SCALES);
  p.swing = chance(0.3) ? range(0.05, 0.25) : 0;
  p.form = pick(FORMS.slice(1));
  p.patternBars = pick([1, 2, 2, 4]);
  p.sectionBars = pick([8, 8, 16]);
  p.variation = range(0, 0.25);
  p.progression = -1;
  p.chordBars = pick([1, 1, 2]);

  p.channels = preset.channels.map(c => {
    const o = { ...c };
    o.density = Math.min(1, c.density * range(0.6, 1.5));
    if (c.role === 'kick' || c.role === 'snare' || c.role === 'hat') {
      o.decay = c.decay * range(0.7, 1.4);
      if (chance(0.2)) o.hold = pick([2, 3, 4]);
      return o;
    }
    o.wave = pick(['pulse', 'pulse', 'saw', 'tri']);
    o.pw = range(0.15, 0.5);
    o.pwmDepth = chance(0.5) ? range(0.05, 0.35) : 0;
    o.pwmRate = range(0.2, 4);
    o.cutoff = c.cutoff * range(0.5, 2);
    o.reso = range(0.05, c.role === 'bass' ? 0.8 : 0.5);
    o.envMod = range(0, 3);
    if (c.pulses > 0 && c.role !== 'pad') { o.pulses = Math.floor(range(2, 9)); o.rotate = Math.floor(r() * 4); }
    if (c.role === 'bass' || c.role === 'lead') {
      o.mono = true;
      o.glide = range(0, 0.45);
      o.glideTime = range(0.03, 0.15);
      o.leap = range(0.1, 0.45);
    }
    if (c.role === 'lead') {
      o.vibDepth = chance(0.6) ? range(0.1, 0.4) : 0;
      o.vibRate = range(4, 7);
      o.vibDelay = range(0, 0.3);
      o.echo = Math.floor(r() * 4);
    }
    if (c.role === 'pad') o.arp = c.arp === 'off' ? (chance(0.3) ? 'chord' : 'off') : pick(['chord', 'chord7', 'maj', 'min', 'oct']);
    if (chance(0.15)) o.crush = pick([5, 6, 8]);
    return o;
  });
  return resolveParams(p);
}

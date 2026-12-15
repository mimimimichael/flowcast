// The knob universe.
//
// Every knob is a register with a fixed integer range, like a register on the
// SID or Paula: a numeric knob [name, lo, hi, div, default] holds an integer
// r in [lo*div, hi*div] and its value is r / div. Enum knobs
// [name, values, default] hold an index into `values`.
//
// resolveParams() snaps every value onto this grid. That makes a params
// object and its shareable string (src/share.js) render bit-identically, and
// it means every knob has a finite number of positions with a fixed effect.

import { WAVE_NAMES, FILTER_NAMES } from './constants.js';
import { PRESETS } from './presets.js';

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  pentaMinor: [0, 3, 5, 7, 10],
  pentaMajor: [0, 2, 4, 7, 9],
};

// Chord roots as scale degrees.
export const PROGRESSIONS = [
  [0, 5, 3, 4],
  [0, 3, 4, 0],
  [0, 6, 5, 6],
  [0, 2, 5, 4],
  [0, 0, 3, 3],
  [0, 5, 2, 6],
  [0, 3, 0, 4],
  [0, 4, 5, 3],
];

// Song forms: which pattern plays in each pattern slot of a section.
export const FORMS = ['A', 'AB', 'AABA', 'AABB', 'ABAC', 'AAAB', 'ABCD', 'ABAB'];

// Arpeggio tables in semitones. 'chord' and 'chord7' follow the scale and
// the current chord (stacked thirds on the note's scale degree).
export const ARPS = {
  off: null,
  chord: 'chord',
  chord7: 'chord7',
  oct: [0, 12],
  fifth: [0, 7],
  power: [0, 7, 12],
  maj: [0, 4, 7],
  min: [0, 3, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dim: [0, 3, 6],
};

export const ROLES = ['kick', 'snare', 'hat', 'bass', 'lead', 'arp', 'pad'];
const BOOL = [false, true];

export const GLOBAL_KNOBS = [
  ['bpm', 40, 240, 1, 124],
  ['key', 0, 11, 1, 9],
  ['scale', Object.keys(SCALES), 'minor'],
  ['swing', 0, 0.75, 100, 0],
  ['ticks', 1, 16, 1, 6],
  ['patternBars', 1, 8, 1, 2],
  ['form', FORMS, 'AABA'],
  ['sectionBars', 1, 64, 1, 8],
  ['evolve', 0, 64, 1, 4],
  ['variation', 0, 1, 100, 0.1],
  ['progression', -1, PROGRESSIONS.length - 1, 1, -1],
  ['chordBars', 1, 8, 1, 1],
  ['density', 0, 2, 100, 1],
  ['master', 0, 2, 100, 0.9],
];

export const CHANNEL_KNOBS = [
  // pattern
  ['role', ROLES, 'lead'],
  ['on', BOOL, true],
  ['pulses', 0, 16, 1, 0],
  ['steps', 1, 16, 1, 16],
  ['rotate', 0, 15, 1, 0],
  ['density', 0, 1, 100, 0.5],
  ['presence', 0, 1, 100, 1],
  ['fill', 0, 1, 100, 0],
  ['gate', 0.25, 16, 4, 1],
  ['mono', BOOL, false],
  ['range', 1, 15, 1, 7],
  ['leap', 0, 1, 100, 0.3],
  // pitch
  ['octave', 0, 8, 1, 4],
  ['note', 0, 127, 1, 0],
  ['detune', -100, 100, 1, 0],
  ['arp', Object.keys(ARPS), 'off'],
  ['arpDir', ['up', 'down', 'updown'], 'up'],
  ['arpSpeed', 1, 16, 1, 1],
  ['glide', 0, 1, 100, 0],
  ['glideTime', 0, 2, 1000, 0.08],
  ['vibDepth', 0, 2, 100, 0],
  ['vibRate', 0, 20, 10, 5],
  ['vibDelay', 0, 4, 100, 0],
  ['pitchAmt', -48, 48, 1, 0],
  ['pitchDecay', 0.001, 1, 1000, 0.05],
  // oscillator
  ['wave', WAVE_NAMES, 'pulse'],
  ['pw', 0.05, 0.95, 100, 0.5],
  ['pwmDepth', 0, 0.5, 100, 0],
  ['pwmRate', 0, 20, 10, 0.5],
  // envelope
  ['attack', 0, 4, 1000, 0.002],
  ['decay', 0.001, 4, 1000, 0.2],
  ['sustain', 0, 1, 100, 0.5],
  ['release', 0.001, 8, 1000, 0.1],
  // filter
  ['filter', FILTER_NAMES, 'lp'],
  ['cutoff', 20, 20000, 1, 2000],
  ['reso', 0, 1, 100, 0.2],
  ['envMod', -6, 6, 10, 0],
  // lo-fi
  ['crush', 0, 16, 1, 0],
  ['hold', 1, 64, 1, 1],
  // mix and echo
  ['level', 0, 1, 100, 0.5],
  ['pan', 0, 1, 100, 0.5],
  ['echo', 0, 8, 1, 0],
  ['echoSteps', 1, 32, 1, 3],
  ['echoFeedback', 0, 0.95, 100, 0.5],
  ['echoSpread', 0, 1, 100, 0.6],
  ['echoDamp', 0, 1, 100, 0.7],
];

export const MAX_CHANNELS = 8;

export const isEnum = def => Array.isArray(def[1]);

/** Snap a value onto the knob's grid (default when missing or invalid). */
export function quantize(def, v) {
  if (isEnum(def)) return def[1].includes(v) ? v : def[2];
  const [, lo, hi, div, dflt] = def;
  if (typeof v === 'boolean') v = +v;
  if (typeof v !== 'number' || !Number.isFinite(v)) v = dflt;
  return Math.round((v < lo ? lo : v > hi ? hi : v) * div) / div;
}

/** Integer register value of a (quantized) knob value, counted from 0. */
export function toRegister(def, v) {
  return isEnum(def) ? def[1].indexOf(v) : Math.round(v * def[3]) - Math.round(def[1] * def[3]);
}

/** Inverse of toRegister. */
export function fromRegister(def, r) {
  return isEnum(def) ? def[1][r] : (r + Math.round(def[1] * def[3])) / def[3];
}

/** Number of positions of a knob. */
export function registerCount(def) {
  return isEnum(def) ? def[1].length : Math.round(def[2] * def[3]) - Math.round(def[1] * def[3]) + 1;
}

function resolveChannel(c = {}) {
  const r = {};
  for (const def of CHANNEL_KNOBS) r[def[0]] = quantize(def, c[def[0]]);
  return r;
}

/** Fill in defaults and snap every knob onto its grid. Idempotent. */
export function resolveParams(p = {}) {
  const r = { seed: String(p.seed ?? PRESETS[0].seed) };
  for (const def of GLOBAL_KNOBS) r[def[0]] = quantize(def, p[def[0]]);
  const chans = Array.isArray(p.channels) ? p.channels : PRESETS[0].channels;
  r.channels = chans.slice(0, MAX_CHANNELS).map(resolveChannel);
  return r;
}

export const DEFAULT_PARAMS = resolveParams(PRESETS[0]);

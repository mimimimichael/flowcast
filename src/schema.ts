// The knob universe.
//
// Every knob is a register with a fixed integer range, like a register on the
// SID or Paula: a numeric knob [name, lo, hi, div, default] holds an integer
// r in [lo*div, hi*div] and its value is r / div. Enum knobs
// [name, values, default] hold an index into `values`.
//
// resolveParams() snaps every value onto this grid. That makes a params
// object and its shareable string (src/share.ts) render bit-identically, and
// it means every knob has a finite number of positions with a fixed effect.

import { FIGURE_NAMES } from './figures.ts';
import { WAVE_NAMES, FILTER_NAMES } from './constants.ts';
import { PRESETS } from './presets.ts';
import { PATCHES, PATCH_NAMES, KIT_NAMES, SOUND_KNOBS, kitPatch, genPatch } from './patches.ts';
import { HARMONIES } from './harmony.ts';
import { GROOVE_PALETTES } from './grooves.ts';

/** A numeric knob: [name, lo, hi, div, default]; its value is a register r / div. */
export type NumKnob = readonly [name: string, lo: number, hi: number, div: number, dflt: number];
/** An enum knob: [name, values, default]; its register is an index into values. */
export type EnumKnob = readonly [name: string, values: readonly KnobValue[], dflt: KnobValue];
export type KnobDef = NumKnob | EnumKnob;
export type KnobValue = number | string | boolean;

type Widen<V> = V extends string ? string : V extends boolean ? boolean : V;
type ValueOf<D> = D extends NumKnob ? number : D extends readonly [string, readonly (infer V)[], unknown] ? Widen<V> : never;
type KnobObject<T extends readonly KnobDef[]> = { -readonly [D in T[number] as D[0]]: ValueOf<D> };

/** A resolved channel: every channel knob on its grid. */
export type Channel = KnobObject<typeof CHANNEL_KNOBS>;
/** Resolved params: every knob on its grid (see resolveParams). */
export type Params = KnobObject<typeof GLOBAL_KNOBS> & { seed: string; channels: Channel[] };
/** What resolveParams accepts: any subset of the knobs, plus whatever else a preset carries. */
export type ParamsInput = Partial<Omit<Params, 'seed' | 'channels'>> & {
  seed?: string | number;
  channels?: ChannelInput[];
  [extra: string]: unknown;
};
export type ChannelInput = Partial<Channel> & { [extra: string]: unknown };

export const SCALES: Record<string, number[]> = {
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
export const ARPS: Record<string, number[] | 'chord' | 'chord7' | null> = {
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

// Fixed 16-row rhythm grids ('x' = hit). 'euclid' (the default) uses
// `pulses` over `steps` instead. `rotate` shifts either.
export const RHYTHMS: Record<string, string | null> = {
  euclid: null,
  four: 'x...x...x...x...',
  backbeat: '....x.......x...',
  offbeat: '..x...x...x...x.',
  eighths: 'x.x.x.x.x.x.x.x.',
  sixteenths: 'xxxxxxxxxxxxxxxx',
  rolling: '.xxx.xxx.xxx.xxx',
  skip: '.x.x.x.x.x.x.x.x',
  gallop: 'x.xxx.xxx.xxx.xx',
  twostep: 'x.........x.....',
  amenKick: 'x.x.......xx....',
  amenSnare: '....x..x.x..x..x',
  breakKick: 'x.x...x...x.....',
  garageKick: 'x......x..x.....',
  electroKick: 'x.....x..x......',
  halftime: '........x.......',
  clave: 'x..x..x...x.x...',
  tresillo: 'x..x..x.x..x..x.',
  syncopated: 'x..x..x...x..x..',
  push: '...x...x...x..x.',
};

// Append-only (enum registers). clap, ohat (open hat) and perc are drum roles.
export const ROLES = ['kick', 'snare', 'hat', 'bass', 'lead', 'arp', 'pad', 'clap', 'ohat', 'perc'];
export const PATCH_CHOICES = ['custom', 'kit', 'gen', ...PATCH_NAMES];
export const LAYER_CHOICES = ['auto', 'off', 'octave', ...PATCH_NAMES];
export const FIGURE_CHOICES = ['off', ...FIGURE_NAMES];
const BOOL = [false, true] as const;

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
  // appended in format 2
  ['kit', KIT_NAMES, KIT_NAMES[0]],
  // appended in format 3: arrangement and sidechain
  ['arrange', 0, 1, 100, 1],
  ['duck', 0, 1, 100, 0],
  ['duckTime', 0.05, 1, 100, 0.25],
  // appended in format 4: motifs and feel (was `groove`; the register keeps its place)
  ['motif', 0, 1, 100, 1],
  ['feel', 0, 1, 100, 1],
  // appended in format 5: theory composer and harmony library
  ['composer', ['tracker', 'theory'], 'theory'],
  ['harmony', HARMONIES, 'auto'],
  // appended in format 6: groove library (was `beat`; the register keeps its place)
  ['groove', GROOVE_PALETTES, 'off'],
  // appended in format 7: studio mix and reverb
  ['mix', ['raw', 'studio'], 'studio'],
  ['space', 0, 1, 100, 0.4],
  // appended in format 8: the conductor
  ['conduct', 0, 1, 100, 1],
  // appended in format 11: the drift field
  ['drift', 0, 1, 100, 0.6],
  ['driftRate', 0.25, 4, 100, 1],
  ['swapRate', 0, 1, 100, 0.5],
  // appended in format 12: tempo moves between arcs
  ['tempoDrift', 0, 1, 100, 0.4],
  // appended in format 13: the phrase grammar
  ['phrase', BOOL, true],
  // appended in format 14: polish (studio EQ, width, bus compressor and limiter)
  ['polish', BOOL, true],
  // appended in format 15: the planner
  ['plan', BOOL, true],
  // appended in format 16: expression (every hit its own, velocity shapes the
  // sound, a filter envelope of its own, analog drift inside the note)
  ['expr', BOOL, true],
  // appended in format 17: colour (chorus, phaser and tape on the parts that
  // suit them; a room for the drums and a pre-delay for the rest)
  ['fx', BOOL, true],
  // appended in format 18: density (parts layered from more than one sound,
  // pads spread over two octaves)
  ['dense', BOOL, true],
  // appended in format 20: the hall, a long reverb in place of the small
  // one (0 = the small reverb, as before)
  ['hall', 0, 1, 100, 0],
] as const satisfies readonly KnobDef[];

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
  // appended in format 2: instruments, rhythm grids, synthesis
  ['patch', PATCH_CHOICES, 'custom'],
  ['patchSeed', 0, 4095, 1, 0],
  ['rhythm', Object.keys(RHYTHMS), 'euclid'],
  ['unison', 1, 7, 1, 1],
  ['spread', 0, 100, 1, 0],
  ['sub', 0, 1, 100, 0],
  ['noise', 0, 1, 100, 0],
  ['drive', 0, 1, 100, 0],
  ['fmRatio', 0.5, 16, 2, 1],
  ['fmAmt', 0, 10, 10, 0],
  ['bursts', 0, 4, 1, 0],
  ['wobble', 0, 8, 10, 0],
  ['wobbleSteps', 1, 64, 1, 4],
  ['gain', 0, 4, 100, 1],
  // appended in format 9: physical and additive engines
  ['model', 0, 15, 1, 0],
  ['tone', 0, 1, 100, 0.5],
  // appended in format 10: four macros per part, on top of whatever patch
  // plays (a patch swap keeps them): Tone, Motion, Grit, Space
  ['bright', -1, 1, 100, 0],
  ['motion', 0, 1, 100, 0],
  ['grit', 0, 1, 100, 0],
  ['wet', 0, 1, 100, 0],
  // appended in format 18: a second sound under the part. auto: what suits
  // the role (with `dense`), off, octave (the part an octave up), or a patch
  // played along at a matched level
  ['layer', LAYER_CHOICES, 'auto'],
  // appended in format 19: the Operator chose this part's sound, so the
  // Artist never swaps it for another
  ['keep', BOOL, false],
  // appended in format 20: a written line the part plays as written, in
  // place of a generated one (src/figures.ts)
  ['figure', FIGURE_CHOICES, 'off'],
] as const satisfies readonly KnobDef[];

export const MAX_CHANNELS = 8;

export const isEnum = (def: KnobDef): def is EnumKnob => Array.isArray(def[1]);

/** Snap a value onto the knob's grid (default when missing or invalid). */
export function quantize(def: KnobDef, v: unknown): KnobValue {
  if (isEnum(def)) return def[1].includes(v as KnobValue) ? (v as KnobValue) : def[2];
  const [, lo, hi, div, dflt] = def;
  if (typeof v === 'boolean') v = +v;
  if (typeof v !== 'number' || !Number.isFinite(v)) v = dflt;
  return Math.round(((v as number) < lo ? lo : (v as number) > hi ? hi : (v as number)) * div) / div;
}

/** Integer register value of a (quantized) knob value, counted from 0. */
export function toRegister(def: KnobDef, v: KnobValue): number {
  return isEnum(def) ? def[1].indexOf(v) : Math.round((v as number) * def[3]) - Math.round(def[1] * def[3]);
}

/** Inverse of toRegister. */
export function fromRegister(def: KnobDef, r: number): KnobValue {
  return isEnum(def) ? def[1][r] : (r + Math.round(def[1] * def[3])) / def[3];
}

/** Number of positions of a knob. */
export function registerCount(def: KnobDef): number {
  return isEnum(def) ? def[1].length : Math.round(def[2] * def[3]) - Math.round(def[1] * def[3]) + 1;
}

export const KNOB: Record<string, KnobDef> = Object.fromEntries([...GLOBAL_KNOBS, ...CHANNEL_KNOBS].map(d => [d[0], d]));
const SOUND = new Set<string>(SOUND_KNOBS);

/** Sound knob values of a channel's patch ({} for 'custom'). */
export function patchValues(patch: string, role: string, patchSeed: number, kit: string): Record<string, KnobValue> {
  if (patch === 'kit') patch = kitPatch(kit, role);
  else if (patch === 'gen') return genPatch(role, patchSeed);
  return PATCHES[patch] || {};
}

// Layers, top wins: the channel's own values, its patch, knob defaults.
function resolveChannel(c: ChannelInput = {}, kit: string): Channel {
  const r: Record<string, KnobValue> = {};
  for (const k of ['role', 'patch', 'patchSeed']) r[k] = quantize(KNOB[k], c[k]);
  const pv = patchValues(r.patch as string, r.role as string, r.patchSeed as number, kit);
  for (const def of CHANNEL_KNOBS) {
    const k = def[0];
    if (!(k in r)) r[k] = quantize(def, c[k] !== undefined ? c[k] : pv[k]);
  }
  // keep knob order stable
  const o: Record<string, KnobValue> = {};
  for (const def of CHANNEL_KNOBS) o[def[0]] = r[def[0]];
  return o as Channel;
}

/**
 * Old knob names, still accepted: `groove` as a number was the feel knob,
 * `beat` was the groove library. A string `groove` is already the new knob.
 */
function renamed(p: ParamsInput): ParamsInput {
  if (p.beat === undefined && (p.groove === undefined || typeof p.groove === 'string')) return p;
  const o: ParamsInput = { ...p };
  if (o.groove !== undefined && typeof o.groove !== 'string') {
    if (o.feel === undefined) o.feel = o.groove as unknown as number;
    delete o.groove;
  }
  if (o.beat !== undefined) {
    if (o.groove === undefined) o.groove = o.beat as string;
    delete o.beat;
  }
  return o;
}

/** Fill in defaults and snap every knob onto its grid. Idempotent. */
export function resolveParams(p: ParamsInput = {}): Params {
  p = renamed(p);
  const r: Record<string, unknown> = { seed: String(p.seed ?? PRESETS[0].seed) };
  for (const def of GLOBAL_KNOBS) r[def[0]] = quantize(def, p[def[0]]);
  const chans: ChannelInput[] = Array.isArray(p.channels) ? p.channels : PRESETS[0].channels;
  r.channels = chans.slice(0, MAX_CHANNELS).map(c => resolveChannel(c, r.kit as string));
  return r as Params;
}

/**
 * Load a channel's patch: drop its sound knobs so the patch's values (or
 * defaults) apply again. A 'custom' channel keeps its values.
 */
export function reloadChannel(c: ChannelInput, kit: string): Channel {
  if (c.patch === 'custom') return resolveChannel(c, kit);
  const o: ChannelInput = {};
  for (const k in c) if (!SOUND.has(k)) o[k] = c[k];
  return resolveChannel(o, kit);
}

/** Params with channel `ch` switched to another patch (or role, or patchSeed). */
export function setPatch(params: ParamsInput, ch: number, patch: string, extra: ChannelInput = {}): Params {
  const p = resolveParams(params);
  p.channels[ch] = reloadChannel({ ...p.channels[ch], patch, ...extra }, p.kit);
  return p;
}

/** Params with another kit: every channel on patch 'kit' loads its new instrument. */
export function setKit(params: ParamsInput, kit: string): Params {
  const p = resolveParams(params);
  p.kit = quantize(KNOB.kit, kit) as string;
  p.channels = p.channels.map(c => (c.patch === 'kit' ? reloadChannel(c, p.kit) : c));
  return p;
}

export const DEFAULT_PARAMS = resolveParams(PRESETS[0]);

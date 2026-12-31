// The genre tree: families (house, techno, ...) and the styles in each
// (deep house, tech house, ...), for genre pickers and share cards.
//
// A style is a genre preset (src/presets.ts); its family is the preset's
// `family`. Families and styles keep the order of PRESETS, which is
// append-only, so a new style lands at the end of its family and a new
// family at the end of the tree.
//
//   genreTree()       -> [{ family, label, styles: [{ index, name, label, blurb, bpmRange }] }]
//   styleOf(params)   -> PRESETS index of the closest style
//   familyOf(params)  -> that style's family
//   shuffleFamily(n, family) -> a station the Artist selects in any style of the family

import { PRESETS, type Genre } from './presets.ts';
import { GENRES, genreOf } from './brief.ts';
import { shuffleParams, type Start } from './shuffle.ts';
import { randInt } from './prng.ts';
import type { Params, ParamsInput } from './schema.ts';

/** One line per style: what it sounds like. */
export const BLURBS: Record<string, string> = {
  'deep house': 'warm chords, rolling bass, late night',
  'tech house': 'tight drums, punchy bass, hypnotic loop',
  'acid house': 'squelching 303 line over a jacking beat',
  'french house': 'filtered disco loops and swing',
  'chicago house': 'raw drum machines, the original jack',
  'minimal techno': 'sparse clicks, deep space, slow shifts',
  'dub techno': 'chords dissolving in echo and haze',
  'industrial techno': 'hard, distorted, relentless',
  'detroit techno': 'soulful strings over machine funk',
  'breakbeat': 'chopped breaks and big bass',
  'drum and bass': 'fast breaks, deep rolling sub',
  'jungle': 'rapid breaks, ragga bass, dark pads',
  'dubstep': 'half-time weight and wobbling bass',
  'uk garage': 'skippy two-step, sweet chords',
  'trance': 'euphoric builds, soaring leads',
  'psytrance': 'rolling bass, twisting acid at full speed',
  'hardcore': 'rave stabs and hammering kicks',
  'ambient': 'slow, weightless, beatless',
  'lo-fi hip hop': 'dusty jazz chords, lazy beat',
  'trip hop': 'dark, slow, cinematic grooves',
  'chillwave': 'sunny haze and soft synths',
  'synthwave': 'neon arps and gated drums',
  'electro': 'robotic funk and 808 snap',
  'italo disco': 'sequenced bass and shiny leads',
  'ebm': 'stomping body music, cold sequences',
  'c64': 'SID chip leads, fast arps',
  'amiga': 'tracker samples, module vibes',
  '8-bit console': 'bleepy pulses, game melodies',
  'handheld': 'pocket chiptune, bright and bouncy',
  'nu disco': 'slow disco groove, filtered and lush',
  'idm': 'intricate beats, curious harmony',
  'big beat': 'breaks, acid and attitude',
  'nu jazz': 'live-feel breaks and jazz chords',
  'gospel house': 'uplifting chords and church organ',
  'funk': 'tight band groove, slap and wah',
  'organic house': 'earthy percussion, hand drums, warm',
  'tropical house': 'marimba, sunshine and easy swing',
  'cinematic': 'orchestral swells, film score tension',
  'chillhop': 'mellow keys and head-nod beat',
  'folktronica': 'mallets and plucks in soft machines',
  'sacred ambient': 'choirs and cathedral space',
  'afro house': 'hand drums, shakers, hypnotic and earthy',
  'progressive house': 'long builds, rolling bass, pluck arps',
  'melodic house': 'bittersweet chords, echoing plucks',
  'electro house': 'gritty bass, big stabs, peak time',
  'jackin house': 'swung, bouncy, organ stabs',
  'lo-fi house': 'dusty keys, warm tape, four to the floor',
  'micro house': 'tiny clicks, swing and space',
  'uplifting house': 'piano chords, major key, hands in the air',
};

/** A style in the tree. `index` is its PRESETS index: load it with resolveParams(PRESETS[index]). */
export type Style = { index: number; name: string; label: string; blurb: string; bpmRange: [number, number] };
/** A family in the tree, with its styles in preset order. */
export type Family = { family: string; label: string; styles: Style[] };

/** 'drum and bass' -> 'Drum and Bass'; short words like 'uk', 'idm', 'ebm', 'c64' go upper case. */
const UPPER = new Set(['uk', 'idm', 'ebm', 'c64']);
const titled = (s: string) =>
  s.replace(/[a-z0-9]+/g, w => (UPPER.has(w) ? w.toUpperCase() : w === 'and' ? 'and' : w[0].toUpperCase() + w.slice(1)));

let tree: Family[] | null = null;

/** Families and their styles, in preset order. Pure; the same array every call. */
export function genreTree(): Family[] {
  if (tree) return tree;
  const byFamily = new Map<string, Family>();
  for (const i of GENRES) {
    const g = PRESETS[i] as Genre;
    let f = byFamily.get(g.family);
    if (!f) byFamily.set(g.family, (f = { family: g.family, label: titled(g.family), styles: [] }));
    f.styles.push({ index: i, name: g.name, label: titled(g.name), blurb: BLURBS[g.name] || '', bpmRange: g.bpmRange });
  }
  tree = [...byFamily.values()];
  return tree;
}

/** The PRESETS index of the style a station is closest to. */
export const styleOf = (params: ParamsInput): number => genreOf(params);

/** The family of the style a station is closest to. */
export const familyOf = (params: ParamsInput): string => (PRESETS[styleOf(params)] as Genre).family;

/**
 * A station the Artist selects in any style of `family` (deterministic in
 * n), like shuffleParams(n, style) with the style picked too. An unknown
 * family selects in any genre. `start` adds mood and energy.
 */
export function shuffleFamily(n: number, family: string, start: Start = {}): Params {
  const f = genreTree().find(x => x.family === family);
  if (!f) return shuffleParams(n, undefined, start);
  return shuffleParams(n, f.styles[randInt(n >>> 0, f.styles.length, 0x5717)].index, start);
}

// A genre's brief: what it wants its kit to feel like, derived from the
// sounds its reference kit plays (their traits, src/traits.ts), and which
// library sounds belong in such a kit. Light on purpose: the score reads it
// for the Conductor's swaps, so it stays free of the Ear's tables; the
// Curator (src/artist/curator.ts) adds the measurements on top.

import { PRESETS, type Genre } from './presets.ts';
import { kitPatch } from './patches.ts';
import { TRAITS, type Traits } from './traits.ts';
import { paletteOf } from './match.ts';
import { resolveParams, type Channel, type Params, type ParamsInput } from './schema.ts';

/** Jobs a part's sound must be able to do. */
const ROLE_USE: Record<string, string[]> = { bass: ['bassline'], lead: ['melody'], arp: ['arpeggio', 'melody'], pad: ['chords', 'texture'] };

/** What a genre wants its kit to feel like. */
export type KitBrief = {
  family: string;
  /** Weights 0..1 per lineage, era and character, from the reference kit. */
  lineage: Record<string, number>;
  era: Record<string, number>;
  character: Record<string, number>;
  /** Textures a sound may have. */
  textures: Set<string>;
  /** Style tags of the reference kit (chip, lofi, organic gate swaps; see match.ts). */
  palette: Set<string>;
};

/** Patch a channel plays (a kit channel plays its kit's patch). */
export const soundOf = (c: Channel, kit: string) => (c.patch === 'kit' ? kitPatch(kit, c.role) : c.patch);

function histogram(values: string[]): Record<string, number> {
  const h: Record<string, number> = {};
  for (const v of values) h[v] = (h[v] || 0) + 1;
  const top = Math.max(1, ...Object.values(h));
  for (const k in h) h[k] /= top;
  return h;
}

/** The brief of a genre, from the sounds its reference kit plays. */
export function briefOf(genre: Genre): KitBrief {
  return briefOfSounds(resolveParams(genre), genre.family);
}

/**
 * The brief of a station, from the sounds it plays; its family is the one
 * those sounds suit best. Needs no preset list, so the score can use it on
 * the audio thread.
 */
export function stationBrief(p: Params): KitBrief {
  const aff: Record<string, number> = {};
  for (const c of p.channels) {
    const t = c.on ? TRAITS[soundOf(c, p.kit)] : undefined;
    if (t) for (const f in t.affinity) aff[f] = (aff[f] || 0) + t.affinity[f];
  }
  const family = Object.keys(aff).sort((a, b) => aff[b] - aff[a] || (a < b ? -1 : 1))[0] || '';
  return briefOfSounds(p, family);
}

function briefOfSounds(g: Params, family: string): KitBrief {
  const names = g.channels.filter(c => c.on).map(c => soundOf(c, g.kit)).filter(n => TRAITS[n]);
  const t = names.map(n => TRAITS[n]);
  const textures = new Set(t.map(x => x.texture));
  textures.add('pristine');
  textures.add('saturated');
  return {
    family,
    lineage: histogram(t.map(x => x.lineage)),
    era: histogram(t.map(x => x.era)),
    character: histogram(t.flatMap(x => x.character)),
    textures,
    palette: paletteOf(names),
  };
}


/** How well a sound's traits suit a brief. */
export function briefScore(brief: KitBrief, t: Traits): number {
  return 1.5 * (t.affinity[brief.family] || 0)
    + (brief.lineage[t.lineage] || 0)
    + 0.5 * (brief.era[t.era] || 0)
    + 0.5 * t.character.reduce((a, c) => a + (brief.character[c] || 0), 0) / t.character.length;
}

/**
 * Whether a sound belongs in a kit for `brief`: it suits the genre's family
 * or comes from a lineage the kit has, brings no texture the kit lacks, and
 * can do the part's job.
 */
export function belongs(brief: KitBrief, t: Traits, role: string): boolean {
  if (!brief.textures.has(t.texture)) return false;
  if (!t.affinity[brief.family] && (brief.lineage[t.lineage] || 0) < 0.5) return false;
  const uses = ROLE_USE[role];
  return !uses || t.uses.some(u => uses.includes(u));
}


/** Indices of the genre presets. */
export const GENRES = PRESETS.map((p, i) => (p.family ? i : -1)).filter(i => i >= 0);
/**
 * The genres a shuffle without a genre draws from: the 48 it had when it
 * was frozen, so a shuffle number keeps its station when a genre is added.
 * Later genres are picked by name.
 */
export const SHUFFLE_GENRES = GENRES.slice(0, 48);

/** The genre a station most likely comes from (index into PRESETS). */
export function genreOf(params: ParamsInput): number {
  const p = resolveParams(params);
  let best = GENRES[0], top = -1;
  for (const i of GENRES) {
    const g = PRESETS[i] as Genre, q = resolveParams(g);
    let s = 0;
    for (const k in q) if (k !== 'channels' && q[k as keyof Params] === p[k as keyof Params]) s += 1;
    if (q.harmony === p.harmony) s += 2;
    if (q.groove === p.groove) s += 2;
    if (q.kit === p.kit) s += 2;
    if (p.bpm >= g.bpmRange[0] && p.bpm <= g.bpmRange[1]) s += 3;
    if (g.scales.includes(p.scale)) s += 1;
    q.channels.forEach((c, ch) => { if (p.channels[ch]?.patch === c.patch && p.channels[ch]?.role === c.role) s += 1; });
    if (s > top) { top = s; best = i; }
  }
  return best;
}

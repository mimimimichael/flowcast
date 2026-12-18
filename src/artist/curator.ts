// The Curator: assembles a station's kit, one part at a time, from the
// library. A genre's reference kit is turned into a brief (what its kit feels
// like: lineage, era, character, texture, its home family, and what each of
// its sounds does by the Ear's numbers). For every part the Curator ranks
// the library against the brief, draws candidate kits from the seed and
// keeps the one with the lowest cost: brief fit plus how well the sounds go
// together (taste by audition, docs/CONCEPTS.md).
//
// Everything here is a pure function of its arguments: same seed, same kit.
// The result is plain params (each part's patch, its variant knobs and a
// level-matched gain), so a share string stores the assembled kit exactly.

import { rand } from '../prng.ts';
import { SOUND_KNOBS, kitPatch } from '../patches.ts';
import { ROLE_CATEGORIES, patchesIn } from '../library.ts';
import { TRAITS, type Traits } from '../traits.ts';
import { descriptorsOf, type Descriptors } from '../descriptors.ts';
import { VARIANTS, type Variant, hasVariants, variantKnobs, tuneShift, tunedKnobs } from '../variants.ts';
import { fits, isTuned, matchGain, paletteOf } from '../match.ts';
import { resolveParams, setPatch, type Channel, type Params } from '../schema.ts';
import type { Genre } from '../presets.ts';

/** Candidate kits drawn per station. */
export const KIT_CANDIDATES = 16;
/** How much a station's own taste weighs against the brief. */
const TASTE = 0.8;
/** Sounds on a part's shortlist. */
const SHORTLIST = 6;
/** Variants the Curator uses: these keep a sound's level (soft and hard move it). */
const USED_VARIANTS: readonly Variant[] = VARIANTS.filter(v => v === 'short' || v === 'long');
/** Jobs a part's sound must be able to do. */
const ROLE_USE: Record<string, string[]> = { bass: ['bassline'], lead: ['melody'], arp: ['arpeggio', 'melody'], pad: ['chords', 'texture'] };
/** Families whose kicks are tuned to the key. */
const TUNED_FAMILIES = new Set(['house', 'techno', 'breaks & bass', 'trance & rave', 'synth']);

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

/** One part's pick: the patch and, for drums, a variant and a tuning shift. */
export type Pick = { name: string; variant: Variant | null; shift: number; score: number };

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
  const g = resolveParams(genre);
  const names = g.channels.filter(c => c.on).map(c => soundOf(c, g.kit)).filter(n => TRAITS[n]);
  const t = names.map(n => TRAITS[n]);
  const textures = new Set(t.map(x => x.texture));
  textures.add('pristine');
  textures.add('saturated');
  return {
    family: genre.family,
    lineage: histogram(t.map(x => x.lineage)),
    era: histogram(t.map(x => x.era)),
    character: histogram(t.flatMap(x => x.character)),
    textures,
    palette: paletteOf(names),
  };
}

const log2 = Math.log2;
const near = (a: number, b: number, w: number) => (a > 0 && b > 0 ? -w * Math.abs(log2(a / b)) : 0);

/** How well a sound suits a brief, and how close it stays to the sound it replaces. */
function scoreOf(brief: KitBrief, t: Traits, d: Descriptors, ref: Descriptors | null): number {
  let s = 1.5 * (t.affinity[brief.family] || 0)
    + (brief.lineage[t.lineage] || 0)
    + 0.5 * (brief.era[t.era] || 0)
    + 0.5 * t.character.reduce((a, c) => a + (brief.character[c] || 0), 0) / t.character.length;
  if (ref) s += near(d.centroid, ref.centroid, 0.4) + near(d.length, ref.length, 0.25);
  return s;
}

/**
 * The shortlist for part `c` of a station whose genre brief is `brief`: the
 * home sound first, then the best-scoring sounds that pass the style gate,
 * the role's jobs and the fit gates, each drum also in its variants.
 */
export function shortlist(c: Channel, home: string, brief: KitBrief): Pick[] {
  const ref = descriptorsOf(home);
  const uses = ROLE_USE[c.role];
  const names = new Set(ROLE_CATEGORIES[c.role]?.flatMap(cat => patchesIn(cat)) || []);
  const all: Pick[] = [];
  for (const name of names) {
    const t = TRAITS[name], d = descriptorsOf(name);
    if (!t || !d) continue;
    if (name !== home) {
      if (!brief.textures.has(t.texture)) continue;
      // it must belong: suit the genre's family or come from a lineage the kit has
      if (!t.affinity[brief.family] && (brief.lineage[t.lineage] || 0) < 0.5) continue;
      if (uses && !t.uses.some(u => uses.includes(u))) continue;
      if (!fits(c.role, home, name, brief.palette, c.gate)) continue;
    }
    all.push({ name, variant: null, shift: 0, score: scoreOf(brief, t, d, ref) + (name === home ? 0.2 : 0) });
    if (hasVariants(name)) {
      for (const v of USED_VARIANTS) {
        const dv = descriptorsOf(name, v);
        if (dv) all.push({ name, variant: v, shift: 0, score: scoreOf(brief, t, dv, ref) - 0.1 });
      }
    }
  }
  all.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const homeFirst = all.find(x => x.name === home && !x.variant);
  const rest = all.filter(x => x !== homeFirst).slice(0, SHORTLIST - (homeFirst ? 1 : 0));
  return homeFirst ? [homeFirst, ...rest] : rest;
}

/** Cost of a whole kit (lower is better): brief fit plus how the parts go together. */
export function kitCost(parts: { c: Channel; pick: Pick }[]): number {
  let cost = 0;
  const drumLin = new Set<string>(), eras = new Set<string>(), seen = new Map<string, number>();
  let snare = 0, hat = 0;
  const slow: string[] = [];
  for (const { c, pick } of parts) {
    const t = TRAITS[pick.name], d = descriptorsOf(pick.name, pick.variant ?? undefined);
    cost -= pick.score;
    if (t.drum) drumLin.add(t.lineage);
    eras.add(t.era);
    seen.set(pick.name, (seen.get(pick.name) || 0) + 1);
    if (!d) continue;
    if (c.role === 'snare' || c.role === 'clap') snare = Math.max(snare, d.centroid);
    if (c.role === 'hat') hat = d.centroid;
    if ((c.role === 'arp' || c.role === 'pad') && d.attack > 100) slow.push(c.role);
  }
  cost += 0.4 * Math.max(0, drumLin.size - 2);           // drums from one or two machines
  cost += 0.25 * Math.max(0, eras.size - 2);             // one or two eras
  for (const n of seen.values()) cost += 5 * (n - 1);    // no sound twice
  if (snare && hat && hat < snare) cost += 0.8;          // hats sit above the snare
  if (slow.includes('arp')) cost += 0.6;                 // an arp that swells is mud
  return cost;
}

/**
 * Params with a kit assembled for genre `genre` from seed `n`. Parts the
 * genre tuned by hand keep their sound; every other part gets the best of
 * KIT_CANDIDATES drawn kits, level-matched to the sound it replaces.
 */
export function assembleKit(params: Params, genre: Genre, n: number): Params {
  const brief = briefOf(genre);
  let p = resolveParams(params);
  const homes = p.channels.map(c => soundOf(c, p.kit));
  const tuned = p.channels.map((c, ch) => isTuned(c, setPatch(p, ch, c.patch).channels[ch], SOUND_KNOBS));
  const lists = p.channels.map((c, ch) => (c.on && !tuned[ch] && TRAITS[homes[ch]] ? shortlist(c, homes[ch], brief) : []));
  let best: Pick[] | null = null, bestCost = Infinity;
  for (let k = 0; k < KIT_CANDIDATES; k++) {
    const idx = lists.map((l, ch) => Math.floor(rand(n >>> 0, 101, k, ch) * l.length));
    const picks = lists.map((l, ch) => (l.length ? l[idx[ch]] : null));
    const parts = picks.flatMap((pick, ch) => (pick ? [{ c: p.channels[ch], pick }] : []));
    // the station's own taste: a seeded liking for each sound on each list,
    // so stations of one genre settle on different kits
    let taste = 0;
    lists.forEach((l, ch) => { if (l.length) taste += TASTE * rand(n >>> 0, 102, ch, idx[ch]); });
    const cost = kitCost(parts) - taste;
    if (cost < bestCost) { bestCost = cost; best = picks as Pick[]; }
  }
  const tune = TUNED_FAMILIES.has(brief.family);
  best!.forEach((pick, ch) => {
    if (!pick) return;
    const c = p.channels[ch];
    const home = homes[ch];
    if (pick.name !== home || pick.variant) {
      const old = c.gain;
      p = setPatch(p, ch, c.patch === 'kit' && pick.name === home ? 'kit' : pick.name);
      const o = p.channels[ch];
      if (pick.variant) Object.assign(o, variantKnobs(pick.name, pick.variant));
      o.gain = matchGain(o.role, home, old, pick.name, o.gain, o.gate);
    }
    // a kick tuned to the key, when that is a small move
    if (tune && c.role === 'kick') {
      const s = tuneShift(pick.name, descriptorsOf(pick.name)?.pitch || 0, p.key);
      if (s && Math.abs(s) <= 2) Object.assign(p.channels[ch], tunedKnobs(pick.name, s));
    }
  });
  return resolveParams(p);
}

/** The patch each part of a station plays. */
export function kitOf(p: Params): string[] {
  return p.channels.map(c => soundOf(c, p.kit));
}


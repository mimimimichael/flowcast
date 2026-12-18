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
import { SOUND_KNOBS } from '../patches.ts';
import { ROLE_CATEGORIES, patchesIn } from '../library.ts';
import { TRAITS, type Traits } from '../traits.ts';
import { belongs, briefOf, briefScore, soundOf, type KitBrief } from '../brief.ts';
import { descriptorsOf, type Descriptors } from '../descriptors.ts';
import { VARIANTS, type Variant, hasVariants, variantKnobs, tuneShift, tunedKnobs } from '../variants.ts';
import { fits, isTuned, matchGain } from '../match.ts';
import { resolveParams, setPatch, type Channel, type Params } from '../schema.ts';
import type { Genre } from '../presets.ts';

export { briefOf, soundOf, type KitBrief };

/** Candidate kits drawn per station. */
export const KIT_CANDIDATES = 16;
/** How much a station's own taste weighs against the brief. */
const TASTE = 0.8;
/** Sounds on a part's shortlist. */
const SHORTLIST = 6;
/** Variants the Curator uses: these keep a sound's level (soft and hard move it). */
const USED_VARIANTS: readonly Variant[] = VARIANTS.filter(v => v === 'short' || v === 'long');
/** Families whose kicks are tuned to the key. */
const TUNED_FAMILIES = new Set(['house', 'techno', 'breaks & bass', 'trance & rave', 'synth']);

/** One part's pick: the patch and, for drums, a variant and a tuning shift. */
export type Pick = { name: string; variant: Variant | null; shift: number; score: number };

const log2 = Math.log2;
const near = (a: number, b: number, w: number) => (a > 0 && b > 0 ? -w * Math.abs(log2(a / b)) : 0);

/** How well a sound suits a brief, and how close it stays to the sound it replaces. */
function scoreOf(brief: KitBrief, t: Traits, d: Descriptors, ref: Descriptors | null): number {
  let s = briefScore(brief, t);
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
  const names = new Set(ROLE_CATEGORIES[c.role]?.flatMap(cat => patchesIn(cat)) || []);
  const all: Pick[] = [];
  for (const name of names) {
    const t = TRAITS[name], d = descriptorsOf(name);
    if (!t || !d) continue;
    if (name !== home) {
      if (!belongs(brief, t, c.role)) continue;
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


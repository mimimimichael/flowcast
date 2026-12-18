// Shuffle: a random but musical station from a number.
//
// shuffleParams(n) is deterministic: the same n always gives the same
// station. It picks a genre (which keeps the style and the mix balanced),
// or keeps the one it is given, then rolls within that genre: tempo inside
// its range, key, one of its scales, form and feel. The Curator then
// assembles the kit part by part from the genre's brief (src/artist/curator.ts).
//
// Swaps only go where they fit. A sound must suit the genre's style (no chip
// sounds in a jazz band unless the genre already has some) and must behave
// like the sound it replaces, by the measurements in fit.ts: no sound that
// chokes where the old one sustained, no sudden mud or harsh highs. A swap is
// then level-matched to the sound it replaces, so the mix keeps its balance.
// By hand every combination is still possible; only shuffle is careful.

import { rand } from './prng.ts';
import { PRESETS, type Genre } from './presets.ts';
import { FORMS, resolveParams, type Params, type ParamsInput } from './schema.ts';
import { fits } from './match.ts';
import { assembleKit } from './artist/curator.ts';

export { fits };

const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'no', 'vi', 'sa', 'de', 'ko', 'ny', 'ba', 'fe', 'gu', 'xi'];

/** Indices of the genre presets. */
export const GENRES = PRESETS.map((p, i) => (p.family ? i : -1)).filter(i => i >= 0);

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

/**
 * A shuffled station. With `genre` (an index into PRESETS) it stays in that
 * genre; without, it picks one.
 */
export function shuffleParams(n: number, genre?: number): Params {
  let k = 0;
  const r = () => rand(n >>> 0, k++);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)];
  const range = (lo: number, hi: number) => lo + (hi - lo) * r();
  const chance = (x: number) => r() < x;

  const gi = pick(GENRES);
  const g = PRESETS[genre !== undefined && GENRES.includes(genre) ? genre : gi] as Genre;
  let p = resolveParams(g);

  p.seed = pick(SYL) + pick(SYL) + pick(SYL) + '-' + Math.floor(r() * 100);
  p.bpm = Math.round(range(g.bpmRange[0], g.bpmRange[1]));
  p.key = Math.floor(r() * 12);
  p.scale = pick(g.scales);
  if (p.swing > 0 || chance(0.15)) p.swing = Math.min(0.35, p.swing * range(0.7, 1.3) + (chance(0.15) ? 0.05 : 0));
  if (chance(0.3)) p.form = pick(FORMS.slice(1));
  p.variation = Math.min(0.4, p.variation * range(0.5, 1.6) + range(0, 0.05));
  if (chance(0.5)) p.progression = -1;

  // the Curator assembles the kit, part by part, from the genre's brief
  p = assembleKit(p, g, n);
  p.channels.forEach(o => {
    o.density = Math.min(1, o.density * range(0.7, 1.3));
    if (o.role === 'lead') o.leap = range(0.1, 0.45);
  });
  return resolveParams(p);
}

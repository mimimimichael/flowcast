// Shuffle: a random but musical station from a number.
//
// shuffleParams(n) is deterministic: the same n always gives the same
// station. It picks a genre (which keeps the style and the mix balanced),
// then rolls within that genre: tempo inside its range, key, one of its
// scales, form and feel. Instruments get mixed: sometimes another kit, and
// single channels swap to another patch for their role or to a patch
// generated from a number. All of that is a few registers, so a shuffled
// station still has a short string.

import { rand } from './prng.js';
import { PRESETS } from './presets.js';
import { KITS, KIT_NAMES, KIT_ROLES } from './patches.js';
import { FORMS, resolveParams, setKit, setPatch } from './schema.js';

const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'no', 'vi', 'sa', 'de', 'ko', 'ny', 'ba', 'fe', 'gu', 'xi'];

/** Indices of the genre presets. */
export const GENRES = PRESETS.map((p, i) => (p.family ? i : -1)).filter(i => i >= 0);

// Patches that kits use for each role, as candidates for swaps.
const GROUP = { clap: 'snare', ohat: 'hat' };
const CANDIDATES = {};
for (const k of KITS) {
  for (const r of KIT_ROLES) {
    const g = GROUP[r] || r;
    (CANDIDATES[g] = CANDIDATES[g] || new Set()).add(k[r]);
  }
}
for (const g in CANDIDATES) CANDIDATES[g] = [...CANDIDATES[g]].sort();

export function shuffleParams(n) {
  let k = 0;
  const r = () => rand(n >>> 0, k++);
  const pick = list => list[Math.floor(r() * list.length)];
  const range = (lo, hi) => lo + (hi - lo) * r();
  const chance = x => r() < x;

  const g = PRESETS[pick(GENRES)];
  let p = resolveParams(g);
  p.seed = pick(SYL) + pick(SYL) + pick(SYL) + '-' + Math.floor(r() * 100);
  p.bpm = Math.round(range(g.bpmRange[0], g.bpmRange[1]));
  p.key = Math.floor(r() * 12);
  p.scale = pick(g.scales);
  if (p.swing > 0 || chance(0.15)) p.swing = Math.min(0.35, p.swing * range(0.7, 1.3) + (chance(0.15) ? 0.05 : 0));
  if (chance(0.3)) p.form = pick(FORMS.slice(1));
  p.variation = Math.min(0.4, p.variation * range(0.5, 1.6) + range(0, 0.05));
  if (chance(0.5)) p.progression = -1;

  if (chance(0.25)) p = setKit(p, pick(KIT_NAMES));
  p.channels.forEach((c, ch) => {
    const roll = r();
    if (roll < 0.15) p = setPatch(p, ch, pick(CANDIDATES[GROUP[c.role] || c.role] || CANDIDATES.lead));
    else if (roll < 0.27) p = setPatch(p, ch, 'gen', { patchSeed: Math.floor(r() * 4096) });
    const o = p.channels[ch];
    o.density = Math.min(1, o.density * range(0.7, 1.3));
    if (o.role === 'lead') o.leap = range(0.1, 0.45);
  });
  return resolveParams(p);
}

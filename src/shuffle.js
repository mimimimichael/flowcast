// Shuffle: a random but musical station from a number.
//
// shuffleParams(n) is deterministic: the same n always gives the same
// station. It picks a genre (which keeps the style and the mix balanced),
// or keeps the one it is given, then rolls within that genre: tempo inside
// its range, key, one of its scales, form and feel. Instruments get mixed:
// sometimes another kit of the same family, and single channels swap to
// another sound for their role.
//
// Swaps only go where they fit. A sound must suit the genre's style (no chip
// sounds in a jazz band unless the genre already has some) and must behave
// like the sound it replaces, by the measurements in fit.js: no sound that
// chokes where the old one sustained, no sudden mud or harsh highs. A swap is
// then level-matched to the sound it replaces, so the mix keeps its balance.
// By hand every combination is still possible; only shuffle is careful.

import { rand } from './prng.js';
import { PRESETS } from './presets.js';
import { PATCHES, KIT_NAMES, kitPatch } from './patches.js';
import { CATALOGUE, ROLE_CATEGORIES, patchesIn } from './library.js';
import { FORMS, resolveParams, setKit, setPatch, quantize, KNOB } from './schema.js';
import { FIT } from './fit.js';

const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'no', 'vi', 'sa', 'de', 'ko', 'ny', 'ba', 'fe', 'gu', 'xi'];

/** Indices of the genre presets. */
export const GENRES = PRESETS.map((p, i) => (p.family ? i : -1)).filter(i => i >= 0);

// Patches that suit each role, from the library catalogue: a bass swaps to
// another bass, chords to keys, plucks, mallets or ensembles.
const CANDIDATES = {};
for (const role in ROLE_CATEGORIES) CANDIDATES[role] = ROLE_CATEGORIES[role].flatMap(c => patchesIn(c));

// Kits of each family: the kits its genres use.
const FAMILY_KITS = {};
for (const i of GENRES) {
  const g = resolveParams(PRESETS[i]);
  (FAMILY_KITS[PRESETS[i].family] ||= new Set()).add(g.kit);
}

// Styles a sound may only bring into a genre that already has them.
const STYLES = ['chip', 'lofi', 'organic'];

/** Patch name a channel plays (a kit channel plays its kit's sound). */
function soundOf(c, kit) {
  return c.patch === 'kit' ? kitPatch(kit, c.role) : c.patch;
}

/**
 * Whether sound `name` may replace `old` in `role`, in a genre whose
 * sounds carry the style tags in `palette`.
 */
export function fits(role, old, name, palette) {
  const t = CATALOGUE[name]?.tags || [];
  if (STYLES.some(s => t.includes(s) && !palette.has(s))) return false;
  const a = FIT[role]?.[old], b = FIT[role]?.[name];
  if (!a || !b) return !!b || !FIT[role];
  const [, actA, loA, hiA] = a, [, actB, loB, hiB] = b;
  if (actB < actA * 0.7) return false;            // chokes where the old one sounded
  if (loB > 0.25 && loB > loA + 0.15) return false; // muddies the low end
  if (hiB > hiA + 0.35) return false;               // much harsher
  return true;
}

/**
 * Gain for `name` in `role` (its own gain is `gain`) that makes it as loud
 * as `old` played at `oldGain`. fit.js measured every sound at its own gain.
 */
function matchGain(role, old, oldGain, name, gain) {
  const a = FIT[role]?.[old], b = FIT[role]?.[name];
  if (!a || !b) return gain;
  const g = gain * (oldGain / (PATCHES[old]?.gain ?? 1)) * 10 ** ((a[0] - b[0]) / 20);
  return quantize(KNOB.gain, Math.min(4, Math.max(0.05, g)));
}

/** The genre a station most likely comes from (index into PRESETS). */
export function genreOf(params) {
  const p = resolveParams(params);
  let best = GENRES[0], top = -1;
  for (const i of GENRES) {
    const g = PRESETS[i], q = resolveParams(g);
    let s = 0;
    for (const k in q) if (k !== 'channels' && q[k] === p[k]) s += 1;
    if (q.harmony === p.harmony) s += 2;
    if (q.beat === p.beat) s += 2;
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
export function shuffleParams(n, genre) {
  let k = 0;
  const r = () => rand(n >>> 0, k++);
  const pick = list => list[Math.floor(r() * list.length)];
  const range = (lo, hi) => lo + (hi - lo) * r();
  const chance = x => r() < x;

  const gi = pick(GENRES);
  const g = PRESETS[genre !== undefined && GENRES.includes(genre) ? genre : gi];
  let p = resolveParams(g);
  const palette = new Set(p.channels.flatMap(c => CATALOGUE[soundOf(c, p.kit)]?.tags || []));
  const before = p.channels.map(c => [soundOf(c, p.kit), c.gain]);

  p.seed = pick(SYL) + pick(SYL) + pick(SYL) + '-' + Math.floor(r() * 100);
  p.bpm = Math.round(range(g.bpmRange[0], g.bpmRange[1]));
  p.key = Math.floor(r() * 12);
  p.scale = pick(g.scales);
  if (p.swing > 0 || chance(0.15)) p.swing = Math.min(0.35, p.swing * range(0.7, 1.3) + (chance(0.15) ? 0.05 : 0));
  if (chance(0.3)) p.form = pick(FORMS.slice(1));
  p.variation = Math.min(0.4, p.variation * range(0.5, 1.6) + range(0, 0.05));
  if (chance(0.5)) p.progression = -1;

  // another kit of the family, if every sound it brings fits
  if (chance(0.3)) {
    const kits = [...FAMILY_KITS[g.family]].filter(name => name !== p.kit && KIT_NAMES.includes(name));
    const kit = kits.length ? pick(kits) : p.kit;
    const ok = p.channels.every((c, ch) => c.patch !== 'kit' || fits(c.role, before[ch][0], kitPatch(kit, c.role), palette));
    if (ok) p = setKit(p, kit);
  }
  p.channels.forEach((c, ch) => {
    if (chance(0.3)) {
      const list = (CANDIDATES[c.role] || CANDIDATES.lead).filter(name => fits(c.role, before[ch][0], name, palette));
      if (list.length) p = setPatch(p, ch, pick(list));
    }
    const o = p.channels[ch];
    const now = soundOf(o, p.kit);
    if (now !== before[ch][0]) o.gain = matchGain(o.role, before[ch][0], before[ch][1], now, o.gain);
    o.density = Math.min(1, o.density * range(0.7, 1.3));
    if (o.role === 'lead') o.leap = range(0.1, 0.45);
  });
  return resolveParams(p);
}

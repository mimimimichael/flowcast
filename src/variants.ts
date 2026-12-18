// Variants: a patch with a small, named, deterministic offset on a few sound
// knobs. They multiply the drum library without new patch names (which are
// append-only): ten kicks with four variants each are fifty kick choices,
// each measured by the Ear like any patch (`npm run ear`).
//
//   short  decay and release x0.6
//   long   decay x1.6, release x1.5
//   soft   less drive, a gentler pitch sweep
//   hard   more drive, a steeper pitch sweep
//   tuned  a pitched drum (kick, tom, hand drum) moved by whole semitones so
//          it sounds on the key's root or fifth; needs the key, so it is not
//          in VARIANTS and the Ear does not measure it
//
// A variant is written as the part's own sound knobs over its patch (a knob
// a part sets wins over the patch, see resolveParams in src/schema.ts), so it
// needs no new knob and no new share-string format.

import { PATCHES, type Patch } from './patches.ts';
import { CATALOGUE } from './library.ts';

/** Variants the Ear measures, in order. */
export const VARIANTS = ['short', 'long', 'soft', 'hard'] as const;
export type Variant = (typeof VARIANTS)[number];

/** Slots whose patches have variants. */
export const VARIANT_SLOTS = ['kick', 'snare', 'clap', 'hat', 'ohat', 'ride', 'crash', 'tom', 'perc'];

/** Slots whose patches may be tuned to the key. */
export const TUNED_SLOTS = ['kick', 'tom', 'perc'];

const DEFAULTS = { decay: 0.2, release: 0.1, drive: 0, pitchAmt: 0, note: 0 };
const knob = (p: Patch, k: keyof typeof DEFAULTS) => (p[k] as number | undefined) ?? DEFAULTS[k];
// a pitch sweep 20% gentler or steeper, by at least a semitone
const bend = (sweep: number, k: number) => Math.max(-48, Math.min(48, sweep + Math.sign(sweep) * k * Math.max(1, Math.round(Math.abs(sweep) * 0.2))));
const snap = (x: number, div: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(x * div) / div));

/** Whether a patch has variants. */
export function hasVariants(name: string): boolean {
  return !!PATCHES[name] && VARIANT_SLOTS.includes(CATALOGUE[name]?.category);
}

/**
 * The sound knobs variant `v` of patch `name` sets over the patch (only the
 * knobs it changes), or null if the patch has no variants or the variant
 * would change nothing (a soft take on a patch with no drive and no sweep).
 */
export function variantKnobs(name: string, v: Variant): Patch | null {
  if (!hasVariants(name)) return null;
  const p = PATCHES[name];
  const decay = knob(p, 'decay'), release = knob(p, 'release'), drive = knob(p, 'drive'), sweep = knob(p, 'pitchAmt');
  switch (v) {
    case 'short': return { decay: snap(decay * 0.6, 1000, 0.001, 4), release: snap(release * 0.6, 1000, 0.001, 8) };
    case 'long': return { decay: snap(decay * 1.6, 1000, 0.001, 4), release: snap(release * 1.5, 1000, 0.001, 8) };
    case 'soft': return drive || sweep ? { drive: snap(drive * 0.4, 100, 0, 1), ...(sweep ? { pitchAmt: bend(sweep, -1) } : {}) } : null;
    case 'hard': return { drive: snap(drive + 0.3, 100, 0, 1), ...(sweep ? { pitchAmt: bend(sweep, 1) } : {}) };
  }
}

/**
 * Semitones to move a pitched drum that sounds at MIDI `pitch` (from the
 * Ear) so it lands on the root or fifth of `key` (0 = C), whichever is
 * nearer; 0 if the slot is not tuned. At most a tritone either way.
 */
export function tuneShift(name: string, pitch: number, key: number): number {
  if (!TUNED_SLOTS.includes(CATALOGUE[name]?.category) || !pitch) return 0;
  let best = 0, dist = Infinity;
  for (const target of [key, key + 7]) {
    const d = ((((target - pitch) % 12) + 18) % 12) - 6; // -6..5
    if (Math.abs(d) < dist) { dist = Math.abs(d); best = d; }
  }
  return Math.round(best);
}

/** The `note` knob that tunes patch `name` by `shift` semitones. */
export function tunedKnobs(name: string, shift: number): Patch {
  return { note: Math.min(127, Math.max(0, knob(PATCHES[name], 'note') + shift)) };
}

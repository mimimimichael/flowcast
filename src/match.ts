// Sound matching: whether one sound can stand in for another in a role, and
// at what gain, from the measurements in fit.ts. Shuffle and the conductor's
// sound swaps both use it, so a swap keeps the style, the feel and the level
// of the part it replaces.

import { FIT, FIT_GATES } from './fit.ts';
import { CATALOGUE } from './library.ts';
import { PATCHES } from './patches.ts';
import type { Channel } from './schema.ts';

/** How a sound behaves in a role (see fit.ts). */
export type Fit = { lo: number; hi: number; db: number; act: number };

// Styles a sound may only bring into a station that already has them.
const STYLES = ['chip', 'lofi', 'organic'];

const LOG_GATES = FIT_GATES.map(Math.log2);

/**
 * How sound `name` behaves in `role` at note length `gate` (rows):
 * {db, act, lo, hi}, or null if it was not measured.
 */
export function fitAt(role: string, name: string, gate = 1): Fit | null {
  const f = FIT[role]?.[name];
  if (!f) return null;
  if (f.length === 4) return { lo: f[0], hi: f[1], db: f[2], act: f[3] };
  const n = FIT_GATES.length, x = Math.log2(Math.max(0.25, gate));
  let k = 0;
  while (k < n - 2 && x > LOG_GATES[k + 1]) k++;
  const t = Math.min(1, Math.max(0, (x - LOG_GATES[k]) / (LOG_GATES[k + 1] - LOG_GATES[k])));
  const at = (o: number) => f[o + k] + (f[o + k + 1] - f[o + k]) * t;
  return { lo: f[0], hi: f[1], db: at(2), act: at(2 + n) };
}

// Sound knobs that leave loudness and colour alone.
const NEUTRAL = new Set(['glideTime', 'vibDepth', 'vibRate', 'vibDelay', 'wobbleSteps']);

/**
 * Whether a channel's sound was tuned away from its patch (`patched`: the
 * same channel with the patch freshly loaded), so the measurements of the
 * patch no longer describe it and nothing can be matched against it.
 */
export function isTuned(c: Channel, patched: Channel, soundKnobs: readonly string[]): boolean {
  return soundKnobs.some(k => !NEUTRAL.has(k) && c[k as keyof Channel] !== patched[k as keyof Channel]);
}

/** Style tags of a set of sounds: what a station already sounds like. */
export function paletteOf(names: string[]): Set<string> {
  return new Set(names.flatMap(n => CATALOGUE[n]?.tags || []));
}

/**
 * Whether sound `name` may replace `old` in `role`, at note length `gate`,
 * in a station whose sounds carry the style tags in `palette`.
 */
export function fits(role: string, old: string, name: string, palette: Set<string>, gate = 1): boolean {
  const t = CATALOGUE[name]?.tags || [];
  if (STYLES.some(s => t.includes(s) && !palette.has(s))) return false;
  const a = fitAt(role, old, gate), b = fitAt(role, name, gate);
  if (!b) return !FIT[role];
  if (!a) return true;
  if (b.act < a.act * 0.7) return false;                  // chokes where the old one sounded
  if (b.lo > 0.25 && b.lo > a.lo + 0.15) return false;    // muddies the low end
  if (b.hi > a.hi + 0.35) return false;                   // much harsher
  if (Math.abs(a.db - b.db) > 24) return false;           // too far apart to level-match
  return true;
}

// A sound this far (dB) under the role's median at a note length does not
// speak there: a pad that swells for 0.6 s on 16th stabs.
const CHOKED = 6;
const medians = new Map<string, number>();

/** Median loudness of a role's sounds at note length `gate`. */
function medianDb(role: string, gate: number): number {
  const key = `${role} ${gate}`;
  let m = medians.get(key);
  if (m === undefined) {
    const all = Object.keys(FIT[role]).map(n => fitAt(role, n, gate)!.db).sort((a, b) => a - b);
    medians.set(key, (m = all[all.length >> 1]));
  }
  return m;
}

/**
 * Gain for sound `name` in `role` (its own gain is `gain`) that makes it as
 * loud as `old` played at `oldGain`, at note length `gate`. fit.ts measured
 * every sound at its own patch gain. A melodic `old` that does not speak at
 * this note length is no reference: the role's median stands in for it.
 * Limited to the gain knob's range.
 */
export function matchGain(role: string, old: string, oldGain: number, name: string, gain: number, gate = 1): number {
  const a = fitAt(role, old, gate), b = fitAt(role, name, gate);
  if (!a || !b) return gain;
  const mid = FIT[role][old].length > 4 ? medianDb(role, gate) : a.db;
  const ref = a.db < mid - CHOKED ? mid : a.db;
  const g = gain * (oldGain / ((PATCHES[old]?.gain as number | undefined) ?? 1)) * 10 ** ((ref - b.db) / 20);
  return Math.round(Math.min(4, Math.max(0.05, g)) * 100) / 100;
}

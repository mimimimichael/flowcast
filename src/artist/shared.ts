// What every faculty of the Artist shares: the grid constants and the stage
// it reads (resolved params, the band, the switches that are on).
//
// Every Artist decision is a pure function of (seed, knobs, the index of a
// grid line); see docs/CONCEPTS.md. Caches only save work.

import type { Channel, Params } from '../schema.ts';

/** Section kinds. */
export const GROOVE = 0, BREAK = 1, DROP = 2;
/** Energy of a section kind (groove, breakdown, drop). */
export const ENERGY = [0.7, 0.45, 1];
/** Bars of a phrase: the only lines where the Performer changes things. */
export const PHRASE_BARS = 8;
/** Arcs per track (the Planner's unit); divides the tempo map's cycle. */
export const TRACK_ARCS = 2;
/** Silent rows right before a drop. */
export const GAP = 2;
export const CACHE_LIMIT = 512;
/** Roles a mute jam may take out. */
export const MUTE_ROLES: Record<string, number> = { snare: 1, clap: 1, hat: 1, ohat: 1, perc: 1, lead: 1, arp: 1, pad: 1 };
/** Melodic roles the Conductor may give another patch for an arc. */
export const SWAP_ROLES: Record<string, number> = { lead: 1, arp: 1, pad: 1 };
/** Roles the drift field also swaps, hard on the first beat of an arc. */
export const DRIFT_SWAP: Record<string, number> = { bass: 0.25, hat: 0.3, ohat: 0.3, perc: 0.35 };

/** Roles that may lead a section. */
export const FORE: Record<string, number> = { lead: 1, arp: 1, pad: 1 };

export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

export function mod(a: number, b: number): number {
  return ((a % b) + b) % b;
}

export function bits(m: number): number {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}

/** A part as the Artist sees it: a resolved channel with its index in the band. */
export type Part = Channel & { index: number; melodic: boolean; responds?: boolean };

/** What the Artist reads. Built once per score; all of it is fixed for the station. */
export interface Stage<C extends Part> {
  p: Params;
  seed: number;
  /** The band, in channel order. */
  chans: C[];
  /** The part playing lead, if any. */
  leadCh: C | null;
  /** Sections per arc. */
  arcLen: number;
  /** Rows of a build-up. */
  tailRows: number;
  /** `arrange`, and whether it is deep enough to change who plays. */
  A: number;
  full: boolean;
  /** The Conductor plans arcs; the Planner groups them into tracks. */
  conduct: boolean;
  planned: boolean;
  /** The phrase grammar is on. */
  phrase: boolean;
  /** Amount of the drift field. */
  drift: number;
  /** Builds a part from a resolved channel (for patch swaps). */
  makeChan: (c: Channel, i: number) => C;
}

/** The arc plan: section kinds, layers, breakdown, key shifts, patch swaps. */
export type ArcPlan<C> = { kinds: number[]; layers: number[]; b: number; shift: number[]; swap: Map<number, C> };

/** Where a step sits in the arrangement. */
export type Placement = { kind: number; energy: number; q: number; gap: boolean };

/**
 * A part's macros and level at a step. `sweep` is the ride on its filter
 * (-1 closed .. 0 home .. 1 open), already part of `bright`.
 */
export type Macros = { bright: number; motion: number; grit: number; wet: number; level: number; sweep: number };

/**
 * A move the Performer plays by hand on one part (or on every part it fits,
 * part -1): `open` opens the filter and brings it back, `reveal` closes it
 * and lets it open again to land home on the next phrase, `rise` opens a
 * breakdown up from a closed filter towards the build.
 */
export type Ride = { kind: 'open' | 'reveal' | 'rise'; part: number };

/** Everything the Artist decides, by faculty. */
export interface Artist<C extends Part> {
  // Planner
  /** Key shift of a track, in semitones. */
  trackKey(track: number): number;
  /** The change budget: the part that sits out (`what` 0) or shifts (`what` 1) in a phrase, or -1. */
  phraseMove(step: number, what: number): number;
  // Conductor
  arcPlanOf(arc: number): ArcPlan<C>;
  /** The part as it sounds in an arc: its home patch or the arc's swap. */
  soundAt(c: C, arc: number): C;
  /** Longest release a swap may give a part (bounds the lookback). */
  swapRelease(c: C): number;
  /** Whether the arc plan layers part `c` in a section. */
  layered(c: C, section: number): boolean;
  // Arranger
  kind(section: number): number;
  arrangement(section: number, barInSection: number, i: number): Placement;
  presentIn(c: C, section: number): boolean;
  // Performer
  wander(key: number, step: number, bars: number): number;
  macrosAt(c: C, step: number): Macros;
  /** The filter ride played at a step, or null. */
  rideAt(step: number): Ride | null;
  /** Whether the ride at a step moves part `c`. */
  ridden(c: C, step: number): Ride | null;
  /** Whether a hit of part `c` at a step is thrown into the delay and the reverb. */
  thrown(c: C, step: number): boolean;
  jamMuted(c: C, step: number): boolean;
  shiftOf(c: C, step: number): number;
  thinned(c: C, step: number, i: number): boolean;
  foreground(section: number): number;
}

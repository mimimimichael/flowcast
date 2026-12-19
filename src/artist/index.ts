// The Artist: the part of the software that plays the Machine. It sees the
// whole stream at once and makes every decision the stream makes; the
// score asks it and renders what it decides. See docs/CONCEPTS.md.
//
// Faculties, coarse to fine:
//   Planner    the set and its tracks (keys, tempo, the change budget)
//   Conductor  the arc plan (breakdown and drops, layers, key, patch swaps)
//   Arranger   section kinds, energy, build-ups, presence
//   Performer  the drift field, mute jams, mutations, the foreground part
// (The Curator, which selects the station, is selection.ts, curator.ts and
// match.ts; the Composer, which writes the material, is still in score.ts,
// harmony.ts, melody.ts and grooves.ts.)
//
// Rule: every decision is a pure function of (seed, knobs, the index of a
// grid line). Faculties may ask each other, top-down, through `artist`.

import { createPlanner } from './planner.ts';
import { createConductor } from './conductor.ts';
import { createArranger } from './arranger.ts';
import { createPerformer } from './performer.ts';
import type { Artist, Part, Stage } from './shared.ts';

export * from './shared.ts';

/** The Artist for a station. Faculties are wired lazily, so they may call each other. */
export function createArtist<C extends Part>(stage: Stage<C>): Artist<C> {
  const artist = {} as Artist<C>;
  Object.assign(artist,
    createPlanner(stage, artist),
    createConductor(stage, artist),
    createArranger(stage, artist),
    createPerformer(stage, artist));
  return artist;
}

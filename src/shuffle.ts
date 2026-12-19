// Shuffle: a station from a number. The Artist selects it now (see
// src/artist/selection.ts): a few start parameters (genre, mood, energy)
// decide tempo, scale and the kit's lean, and the Artist auditions drafts of
// the composition and the kit until one holds the genre's balance. Nothing
// is rolled knob by knob any more.
//
// shuffleParams(n, genre) is kept as the short form of selectStation(n,
// { genre }): the same n always gives the same station.

import type { Params } from './schema.ts';
import { fits } from './match.ts';
import { GENRES, genreOf } from './brief.ts';
import { selectStation, type Start } from './artist/selection.ts';

export { fits, GENRES, genreOf, selectStation, type Start };

/**
 * A station the Artist selects from seed `n`. With `genre` (an index into
 * PRESETS) it stays in that genre; `start` adds mood and energy.
 */
export function shuffleParams(n: number, genre?: number, start: Start = {}): Params {
  return selectStation(n, { ...start, genre: genre ?? start.genre });
}

// The Performer: the hands on the desk, phrase by phrase. The drift field
// (macros and levels wandering on seeded random walks), mute jams,
// mutations (lines shifting, hats and arps thinning), and the one part that
// leads each section.

import { rand } from '../prng.ts';
import { clamp, dexp2 } from '../math.ts';
import { STEPS_PER_BAR } from '../constants.ts';
import { BREAK, CACHE_LIMIT, DROP, FORE, GROOVE, MUTE_ROLES, PHRASE_BARS, floorDiv, type Artist, type Part, type Stage } from './shared.ts';

export function createPerformer<C extends Part>(st: Stage<C>, artist: Artist<C>) {
  const { p, seed, chans, leadCh, conduct, planned, phrase, drift, A, full } = st;

  // Smooth seeded value noise: a random walk a listener can join anywhere,
  // since its value at a step is computed from the step alone.
  function wander(key: number, step: number, bars: number) {
    const x = step * p.driftRate / (bars * STEPS_PER_BAR);
    const i = floorDiv(x, 1), f = x - i, s = f * f * (3 - 2 * f);
    const a = rand(seed, -20, key, i), b = rand(seed, -20, key, i + 1);
    return 2 * (a + (b - a) * s) - 1;
  }
  // Three walks on cycles that never line up (8, 21 and 55 bars).
  const drifted = (key: number, step: number) => 0.5 * wander(key, step, 8) + 0.33 * wander(key + 1, step, 21) + 0.17 * wander(key + 2, step, 55);

  /** A part's macros and level at a step: its own setting plus the drift. */
  function macrosAt(c: C, step: number) {
    if (drift <= 0) return { bright: c.bright, motion: c.motion, grit: c.grit, wet: c.wet, level: 1 };
    const k = 1000 + c.index * 16;
    return {
      bright: clamp(c.bright + 0.5 * drift * drifted(k, step), -1, 1),
      motion: c.melodic ? clamp(c.motion + 0.5 * drift * (drifted(k + 3, step) + 0.2), 0, 1) : c.motion,
      grit: clamp(c.grit + 0.3 * drift * drifted(k + 6, step), 0, 1),
      wet: clamp(c.wet + 0.4 * drift * (drifted(k + 9, step) + 0.4), 0, 1),
      level: dexp2(0.35 * drift * drifted(k + 12, step)), // a hand on the fader, about +-1.5 dB
    };
  }

  /** Mute jam: a part sits out a few bars now and then (bar-aligned). */
  function jamMuted(c: C, step: number) {
    if (drift <= 0 || !MUTE_ROLES[c.role]) return false;
    if (planned && phrase) return artist.phraseMove(step, 0) === c.index;
    // phrase grammar: a part sits out whole phrases, never a stray bar
    const unit = phrase ? PHRASE_BARS : 1;
    const bar = floorDiv(step, unit * STEPS_PER_BAR) * unit * STEPS_PER_BAR;
    return wander(2000 + c.index, bar, phrase ? 13 * PHRASE_BARS / 4 : 13) < -0.85 + 0.4 * drift;
  }

  /** Mutation: rows an arp or percussion line is shifted by at a step (drift on). */
  function shiftOf(c: C, step: number) {
    // every four bars (a phrase with the grammar) the line may shift by a step or three
    const w = phrase ? floorDiv(step, PHRASE_BARS * STEPS_PER_BAR) : floorDiv(step * p.driftRate, 4 * STEPS_PER_BAR);
    const moves = planned && phrase ? artist.phraseMove(step, 1) === c.index : rand(seed, -23, c.index, w) < 0.5 * drift;
    return moves ? 1 + floorDiv(rand(seed, -24, c.index, w) * 3, 1) : 0;
  }

  /** Mutation: whether a hat, percussion or arp note off the beat is thinned out (drift on). */
  function thinned(c: C, step: number, i: number) {
    if (phrase) {
      // the same bar shape for a whole phrase, its amount set at the phrase line
      const ph = floorDiv(step, PHRASE_BARS * STEPS_PER_BAR);
      const at = ph * PHRASE_BARS * STEPS_PER_BAR;
      return rand(seed, -25, c.index, ph * STEPS_PER_BAR + i) < 0.4 * drift * Math.max(0, wander(3000 + c.index, at, 11));
    }
    return rand(seed, -25, c.index, step) < 0.4 * drift * Math.max(0, wander(3000 + c.index, step, 11));
  }

  // One foreground melodic part per section (lead, arp or stab riff); the
  // others step back, a little softer and darker. -1: nobody competes.
  const foreCache = new Map<number, number>();
  // A drop has everyone who plays at all, and so has a full breakdown (the
  // parts it mutes are never foreground roles); elsewhere a part plays by
  // its own presence. The score's active() decides the same way.
  function playsIn(c: C, section: number) {
    const k = artist.kind(section);
    return (A > 0 && k === DROP) || (full && k === BREAK) || artist.presentIn(c, section);
  }
  function foreground(section: number) {
    let f = foreCache.get(section);
    if (f !== undefined) return f;
    const cand = chans.filter(c => c.on && FORE[c.role] && (c.role !== 'pad' || c.responds) && c.presence > 0 &&
      playsIn(c, section) && (!conduct || artist.layered(c, section) || artist.kind(section) !== GROOVE));
    f = -1;
    if (cand.length > 1) {
      const lead = cand.find(c => c === leadCh);
      f = lead && rand(seed, -26, section) < 0.6 ? lead.index : cand[floorDiv(rand(seed, -27, section) * cand.length, 1)].index;
    }
    if (foreCache.size >= CACHE_LIMIT) foreCache.clear();
    foreCache.set(section, f);
    return f;
  }

  return { wander, macrosAt, jamMuted, shiftOf, thinned, foreground };
}

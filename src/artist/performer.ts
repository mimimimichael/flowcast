// The Performer: the hands on the desk, phrase by phrase. The drift field
// (macros and levels wandering on seeded random walks), rides (planned moves
// of one part's filter, and a backbeat thrown into the delay), mute jams,
// mutations (lines shifting, hats and arps thinning), and the one part that
// leads each section.

import { rand } from '../prng.ts';
import { clamp, dexp2 } from '../math.ts';
import { FILTER, STEPS_PER_BAR, WAVE, WAVE_NAMES, FILTER_NAMES } from '../constants.ts';
import { BREAK, CACHE_LIMIT, DROP, FORE, GROOVE, MUTE_ROLES, PHRASE_BARS, floorDiv, mod, type Artist, type Part, type Ride, type Stage } from './shared.ts';

const PHRASE_ROWS = PHRASE_BARS * STEPS_PER_BAR;
const RIDE_FULL = 0.6; // `drift` from which rides go all the way
const RIDE_RATE = 1.2; // chance of a ride per phrase, times `drift`
const RIDE_TONE = 0.5; // Tone at the far end of a ride (an octave of cutoff): background music, so heard but never in the way
// How far closed a breakdown starts, by reach: its lower energy already
// darkens a synth's own filter, but not an unfiltered sound.
const RISE_FROM = [0, 0.8, 0.3];
const TURN = 0.75; // where in the phrase an `open` ride turns back
const CLOSE = 0.2; // where a `reveal` is fully closed
const THROW_ROW = PHRASE_ROWS - 4; // the last backbeat of a phrase
const THROW_WET = 0.6;
const THROWS: Record<string, number> = { clap: 1, snare: 1 };

/** A smooth hand between 0 and 1. */
const ease = (x: number) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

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

  // What a ride can do to a part: 2 opens and closes (a synth with a low-pass
  // filter to move), 1 only closes (an unfiltered sound: keys, organ, strings;
  // the ride puts a filter on it), 0 nothing worth hearing.
  function reach(c: C, step: number) {
    if (!c.melodic) return 0;
    const s = artist.soundAt(c, floorDiv(floorDiv(step, p.sectionBars * STEPS_PER_BAR), st.arcLen));
    const f = FILTER_NAMES.indexOf(s.filter), w = WAVE_NAMES.indexOf(s.wave);
    if ((f === FILTER.LP || f === FILTER.LP24) && (w === WAVE.PULSE || w === WAVE.SAW)) return 2;
    return f === FILTER.OFF && c.role !== 'bass' ? 1 : 0; // a bass keeps its weight
  }

  const sectionRows = p.sectionBars * STEPS_PER_BAR;
  const depth = Math.min(1, drift / RIDE_FULL);

  // The filter ride of a phrase. One hand, one part: the parts of a section
  // take turns, the foreground part among them. Filters only close in every
  // other phrase, so the music is bright more often than not and a `reveal`
  // lands on a 16-bar line. The first phrase of a drop
  // stays untouched, so the drop lands with everything open.
  const rideCache = new Map<number, Ride | null>();
  function phraseRide(ph: number): Ride | null {
    let r = rideCache.get(ph);
    if (r !== undefined) return r;
    r = null;
    const at = ph * PHRASE_ROWS, section = floorDiv(at, sectionRows), k = artist.kind(section);
    const nth = floorDiv(at - section * sectionRows, PHRASE_ROWS);
    if (!(k === DROP && nth === 0) && rand(seed, -40, ph) < RIDE_RATE * drift) {
      const closes = mod(ph, 2) === 1;
      const cand = chans.filter(c => c.on && c.presence > 0 && reach(c, at) > (closes ? 0 : 1) && playsIn(c, section) &&
        (!conduct || k === DROP || artist.layered(c, section)) && !(k === GROOVE && jamMuted(c, at)));
      if (cand.length) {
        const c = cand[(floorDiv(rand(seed, -41, section) * cand.length, 1) + nth) % cand.length];
        const opens = reach(c, at) === 2;
        r = { kind: opens && (!closes || c.role === 'bass' || rand(seed, -42, ph) < 0.5) ? 'open' : 'reveal', part: c.index };
      }
    }
    if (rideCache.size >= CACHE_LIMIT) rideCache.clear();
    rideCache.set(ph, r);
    return r;
  }

  function rideAt(step: number): Ride | null {
    if (drift <= 0) return null;
    if (artist.kind(floorDiv(step, sectionRows)) === BREAK) return { kind: 'rise', part: -1 };
    return phraseRide(floorDiv(step, PHRASE_ROWS));
  }

  function ridden(c: C, step: number): Ride | null {
    const r = rideAt(step);
    if (!r || (r.part >= 0 ? r.part !== c.index : c.role === 'bass' || !reach(c, step))) return null;
    return r;
  }

  // Where the ride has a part's filter at a step, -1..1. It comes home over
  // a build-up, so the drop opens on the part's own sound.
  function sweepAt(c: C, step: number) {
    const r = ridden(c, step);
    if (!r) return 0;
    const section = floorDiv(step, sectionRows), row = step - section * sectionRows;
    const { q } = artist.arrangement(section, floorDiv(row, STEPS_PER_BAR), row % STEPS_PER_BAR);
    const home = depth * (q >= 0 ? 1 - q : 1);
    if (r.kind === 'rise') return -RISE_FROM[reach(c, step)] * home * (1 - 0.7 * ease(row / Math.max(1, sectionRows - st.tailRows)));
    const t = (step - floorDiv(step, PHRASE_ROWS) * PHRASE_ROWS) / PHRASE_ROWS;
    if (r.kind === 'open') return home * (t < TURN ? ease(t / TURN) : ease((1 - t) / (1 - TURN)));
    return -home * (t < CLOSE ? ease(t / CLOSE) : ease((1 - t) / (1 - CLOSE)));
  }

  /** A throw: the last backbeat of some phrases goes into the delay and the reverb. */
  function thrown(c: C, step: number) {
    if (drift <= 0 || !THROWS[c.role]) return false;
    const ph = floorDiv(step, PHRASE_ROWS);
    if (step - ph * PHRASE_ROWS !== THROW_ROW || !(rand(seed, -43, ph) < drift)) return false;
    const section = floorDiv(step, sectionRows), row = step - section * sectionRows;
    return artist.arrangement(section, floorDiv(row, STEPS_PER_BAR), row % STEPS_PER_BAR).q < 0; // the roll has the build
  }

  /** A part's macros and level at a step: its own setting, the drift and the ride. */
  function macrosAt(c: C, step: number) {
    if (drift <= 0) return { bright: c.bright, motion: c.motion, grit: c.grit, wet: c.wet, level: 1, sweep: 0 };
    const k = 1000 + c.index * 16;
    const sweep = sweepAt(c, step);
    return {
      sweep,
      bright: clamp(c.bright + 0.5 * drift * drifted(k, step) + RIDE_TONE * sweep, -1, 1),
      motion: c.melodic ? clamp(c.motion + 0.5 * drift * (drifted(k + 3, step) + 0.2), 0, 1) : c.motion,
      grit: clamp(c.grit + 0.3 * drift * drifted(k + 6, step), 0, 1),
      wet: clamp(c.wet + 0.4 * drift * (drifted(k + 9, step) + 0.4) + (thrown(c, step) ? THROW_WET * depth : 0), 0, 1),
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

  return { wander, macrosAt, rideAt, ridden, thrown, jamMuted, shiftOf, thinned, foreground };
}

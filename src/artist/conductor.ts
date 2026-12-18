// The Conductor: the arc plan. Per arc it draws candidate plans from the
// seed (where the breakdown and drops sit, the order in which parts join)
// and keeps the one closest to a tension curve; it also picks the arc's key
// and lift and which parts wear another patch for the arc. An arc plan is a
// pure function of (seed, arc), cached, never replayed.

import { rand } from '../prng.ts';
import { setPatch } from '../schema.ts';
import { PATCHES, SOUND_KNOBS, kitPatch } from '../patches.ts';
import { fits, isTuned, matchGain, paletteOf } from '../match.ts';
import { ROLE_CATEGORIES, patchesIn } from '../library.ts';
import { TRAITS } from '../traits.ts';
import { belongs, briefScore, stationBrief, type KitBrief } from '../brief.ts';
import {
  BREAK, CACHE_LIMIT, DRIFT_SWAP, DROP, GROOVE, SWAP_ROLES, TRACK_ARCS, bits, floorDiv, mod,
  type ArcPlan, type Artist, type Part, type Stage,
} from './shared.ts';

const PLAN_CANDIDATES = 8;
/** Parts a new track may change: drum parts and melodic parts. */
const TRACK_DRUMS = 2, TRACK_MELODIC = 1;
/** Sounds a part may swap to, best by the genre's brief. */
const SWAP_LIST = 6;
const KEY_MOVES = [5, -5, 7, 2, -2, 3];
const CORE: Record<string, number> = { kick: 1, bass: 1 };
/** Harmony palettes that like a lift for the last drop. */
const LIFT: Record<string, number> = { trance: 1, pop: 1, rave: 1, retro: 1 };

export function createConductor<C extends Part>(st: Stage<C>, artist: Artist<C>) {
  const { p, seed, chans, arcLen, conduct, planned, drift, makeChan } = st;
  const arcPlanCache = new Map<number, ArcPlan<C>>();

  /** Longest release a part may get from a swap (it bounds the engine's lookback). */
  function swapRelease(c: C) {
    return conduct && (SWAP_ROLES[c.role] || (drift > 0 && DRIFT_SWAP[c.role])) ? Math.max(c.release * 1.5, 0.3) : c.release;
  }
  // The patch a part plays, and the station's palette: what swaps must fit.
  const soundName = (c: C) => (c.patch === 'kit' ? kitPatch(p.kit, c.role) : c.patch);
  const styles = paletteOf(chans.filter(c => c.on).map(soundName));
  /** Part `c` wearing patch `name`, as loud as its own patch. */
  function swapTo(c: C, name: string) {
    const o = setPatch(p, c.index, name).channels[c.index];
    o.gain = matchGain(c.role, soundName(c), c.gain, name, o.gain, c.gate);
    return makeChan(o, c.index);
  }
  // The station's brief, from the sounds it plays (built on first use).
  let brief: KitBrief | null = null;
  const briefNow = () => (brief ||= stationBrief(p));
  // Patches a part may switch to: every patch of its role that fits, with a
  // release no longer than lookback allows. A part whose patch the library
  // knows only takes sounds that belong with the station's kit, the best
  // SWAP_LIST of them by its brief.
  function swapCandidates(c: C): string[] {
    if (c.index >= p.channels.length) return []; // extra tracks keep the sound they were derived with
    // a part tuned away from its patch keeps its patch
    if (c.patch !== 'custom' && c.patch !== 'gen' && isTuned(p.channels[c.index], setPatch(p, c.index, c.patch).channels[c.index], SOUND_KNOBS)) return [];
    const home = soundName(c);
    let out = (ROLE_CATEGORIES[c.role] || []).flatMap(cat => patchesIn(cat)).filter(name => {
      const pv = PATCHES[name];
      if (name === c.patch || name === home) return false;
      if (((pv.release as number | undefined) ?? 0.1) > swapRelease(c)) return false;
      if (c.gate <= 2 && ((pv.attack as number | undefined) ?? 0.002) > 0.05) return false; // stabs stay snappy
      return fits(c.role, home, name, styles, c.gate); // keeps style, feel and room
    });
    if (TRAITS[home]) {
      const b = briefNow();
      out = out.filter(name => TRAITS[name] && belongs(b, TRAITS[name], c.role))
        .sort((x, y) => briefScore(b, TRAITS[y]) - briefScore(b, TRAITS[x]) || (x < y ? -1 : 1))
        .slice(0, SWAP_LIST);
    }
    return out.sort();
  }

  function arcPlanOf(arc: number): ArcPlan<C> {
    let plan = arcPlanCache.get(arc);
    if (plan) return plan;
    const E = arcLen;
    const on = chans.filter(c => c.on && c.presence > 0);
    // PLAN_CANDIDATES > 0, so some candidate always wins
    let best: ArcPlan<C> | null = null, bestCost = Infinity;
    for (let j = 0; j < PLAN_CANDIDATES; j++) {
      const r = (x: number) => rand(seed, -6, arc, j, x);
      const b = E >= 5 && r(1) < 0.4 ? E - 3 : E - 2; // breakdown
      const kinds = [];
      for (let k = 0; k < E; k++) kinds.push(k < b ? GROOVE : k === b ? BREAK : DROP);
      if (b >= 4 && r(2) < 0.5) kinds[floorDiv(b, 2)] = DROP; // an early peak
      // layering: core parts, then the rest in a seeded order
      const rest = on.filter(c => !CORE[c.role]).map(c => c.index)
        .sort((x, y) => rand(seed, -7, arc, j, x) - rand(seed, -7, arc, j, y));
      // a gentler conductor starts with more of the band already playing
      const start = Math.min(rest.length, 1 + floorDiv(r(3) * 2, 1) + floorDiv((1 - p.conduct) * rest.length, 1));
      const layers = [];
      let mask = 0;
      for (const c of on) if (CORE[c.role]) mask |= 1 << c.index;
      for (let k = 0; k < E; k++) {
        const g = kinds.slice(0, k + 1).filter(x => x === GROOVE).length - 1;
        const n = Math.min(rest.length, start + floorDiv(g * (rest.length - start + 1), Math.max(1, b - 1)));
        let m = mask;
        for (let x = 0; x < n; x++) m |= 1 << rest[x];
        layers.push(m);
      }
      // cost: distance from the tension curve, plus sameness and overload
      let cost = 0;
      const total = on.length || 1;
      for (let k = 0; k < E; k++) {
        const energy = kinds[k] === BREAK ? 0.35 : kinds[k] === DROP ? 1 : bits(layers[k]) / total;
        const target = k < b ? 0.4 + 0.5 * k / Math.max(1, b - 1) : k === b ? 0.35 : 1;
        cost += (energy - target) * (energy - target);
        if (k > 0 && kinds[k] === GROOVE && kinds[k - 1] === GROOVE) {
          const changes = bits(layers[k] ^ layers[k - 1]);
          if (changes === 0) cost += 0.15;
          if (changes > 2) cost += 0.1 * (changes - 2);
        }
      }
      if (cost < bestCost) { bestCost = cost; best = { kinds, layers, b } as ArcPlan<C>; }
    }
    // key: the arc may sit a fourth or fifth or a step away from home; a
    // lift for the last drop in palettes that like it
    const kr = (x: number) => rand(seed, -8, arc, x);
    const shift = planned ? artist.trackKey(floorDiv(arc, TRACK_ARCS))
      : arc % 2 && kr(1) < 0.5 * p.conduct ? KEY_MOVES[floorDiv(kr(2) * KEY_MOVES.length, 1)] : 0;
    best!.shift = best!.kinds.map(() => shift);
    // the planner keeps the lift for the last drop of a track
    const liftHere = !planned || mod(arc, TRACK_ARCS) === TRACK_ARCS - 1;
    if (liftHere && LIFT[p.harmony] && kr(3) < 0.35 * p.conduct) best!.shift[E - 1] += kr(4) < 0.5 ? 1 : 2;
    best!.swap = new Map();
    if (planned && mod(arc, TRACK_ARCS) !== 0) {
      // a track keeps its patches: the same swaps as its first arc
      best!.swap = arcPlanOf(arc - mod(arc, TRACK_ARCS)).swap;
    } else if (drift > 0) {
      // the drift field: every part may wear another patch for this arc,
      // melodic parts more often than the groove. A track (the Planner's
      // unit) changes at most two drum parts and one melodic part.
      const budget = { drum: planned ? TRACK_DRUMS : Infinity, melodic: planned ? TRACK_MELODIC : Infinity };
      const order = [...on].sort((a, b) => rand(seed, -23, arc, a.index) - rand(seed, -23, arc, b.index) || a.index - b.index);
      for (const c of order) {
        const chance = p.swapRate * p.conduct * (SWAP_ROLES[c.role] ? 0.9 : 1.6 * (DRIFT_SWAP[c.role] || 0));
        if (!(rand(seed, -21, arc, c.index) < chance)) continue;
        const kind = c.melodic ? 'melodic' : 'drum';
        if (budget[kind] <= 0) continue;
        const cand = swapCandidates(c);
        if (!cand.length) continue;
        const name = cand[floorDiv(rand(seed, -22, arc, c.index) * cand.length, 1)];
        best!.swap.set(c.index, swapTo(c, name));
        budget[kind]--;
      }
    }
    // a new patch for one melodic part
    const swappable = on.filter(c => SWAP_ROLES[c.role]);
    if (best!.swap.size === 0 && (!planned || mod(arc, TRACK_ARCS) === 0) && drift <= 0 && swappable.length && kr(5) < 0.5 * p.conduct) {
      const c = swappable[floorDiv(kr(6) * swappable.length, 1)];
      const cand = swapCandidates(c);
      if (cand.length) {
        const name = cand[floorDiv(kr(7) * cand.length, 1)];
        best!.swap.set(c.index, swapTo(c, name));
      }
    }
    plan = best!;
    if (arcPlanCache.size >= CACHE_LIMIT) arcPlanCache.clear();
    arcPlanCache.set(arc, plan);
    return plan;
  }

  /** The part as it sounds in an arc (its home patch or the arc's swap). */
  function soundAt(c: C, arc: number) {
    return conduct ? arcPlanOf(arc).swap.get(c.index) || c : c;
  }

  /** Whether the arc plan has part `c` playing in a section (its layer). */
  function layered(c: C, section: number) {
    return (arcPlanOf(floorDiv(section, arcLen)).layers[mod(section, arcLen)] >> c.index & 1) !== 0;
  }

  return { arcPlanOf, soundAt, swapRelease, layered };
}

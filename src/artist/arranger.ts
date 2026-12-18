// The Arranger: what kind each section is (groove, breakdown, drop), how
// much energy it has, where a build-up runs, and whether a part plays in a
// section by its own presence.

import { hash, rand } from '../prng.ts';
import { STEPS_PER_BAR } from '../constants.ts';
import { DROP, ENERGY, GAP, GROOVE, BREAK, floorDiv, mod, type Artist, type Part, type Stage } from './shared.ts';

export function createArranger<C extends Part>(st: Stage<C>, artist: Artist<C>) {
  const { p, seed, arcLen, A, full, conduct, planned, tailRows } = st;

  /** Section kind: groove, breakdown or drop. */
  function kind(section: number) {
    if (A <= 0) return GROOVE;
    if (conduct) return artist.arcPlanOf(floorDiv(section, arcLen)).kinds[mod(section, arcLen)];
    const arc = floorDiv(section, arcLen), k = section - arc * arcLen;
    if (k === arcLen - 1) return DROP;
    if (k === arcLen - 2) return BREAK;
    if (k === 0) return GROOVE;
    return hash(seed, -2, arc, k) < 0x60000000 ? DROP : GROOVE;
  }

  // Where a step sits in the arrangement: section kind, energy (0..1), and
  // the build-up progress q (0..1 over the tail before a drop, else -1).
  function arrangement(section: number, barInSection: number, i: number) {
    const kd = kind(section);
    let q = -1, gap = false, energy = ENERGY[kd];
    if (planned && kd === GROOVE) {
      // the planner's tension arc: grooves warm up towards the breakdown
      const pl = artist.arcPlanOf(floorDiv(section, arcLen));
      energy = 0.5 + 0.35 * mod(section, arcLen) / Math.max(1, pl.b - 1);
    }
    if (A > 0 && kd !== DROP && kind(section + 1) === DROP) {
      const r = (barInSection - p.sectionBars) * STEPS_PER_BAR + i + tailRows;
      if (r >= 0) {
        q = r / tailRows;
        energy += (1 - energy) * q;
        gap = full && r >= tailRows - GAP;
      }
    }
    return { kind: kd, energy, q, gap };
  }

  /** Whether a part plays in a section by its own `presence`. */
  function presentIn(c: C, section: number) {
    return c.presence >= 1 || rand(seed, c.index, section, 0, 7) < c.presence;
  }

  return { kind, arrangement, presentIn };
}

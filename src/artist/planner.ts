// The Planner: the set and its tracks. Two arcs form a track with one key,
// tempo, theme and set of patches; keys walk between tracks; a change
// budget per phrase (at most one part sits out, at most one line shifts).

import { rand } from '../prng.ts';
import { clamp } from '../math.ts';
import { CACHE_LIMIT, MUTE_ROLES, PHRASE_BARS, floorDiv, type Artist, type Part, type Stage } from './shared.ts';
import { STEPS_PER_BAR } from '../constants.ts';

const TRACK_KEYS = [5, 0, -5]; // a track's key: home, or a fifth away either way (circle of fifths)

export function createPlanner<C extends Part>(st: Stage<C>, artist: Artist<C>) {
  const { p, seed, chans, drift } = st;

  /**
   * Key of a track: a smooth seeded walk over home and the keys a fifth
   * either way, so neighbouring tracks are at most a fifth apart and the set
   * keeps coming home.
   */
  function trackKey(track: number) {
    const x = track / 3, i = floorDiv(x, 1), f = x - i, sm = f * f * (3 - 2 * f);
    const a = rand(seed, -31, i), b = rand(seed, -31, i + 1);
    const v = 1.5 + (a + (b - a) * sm - 0.5) * TRACK_KEYS.length * p.conduct; // conduct 0: always home
    return TRACK_KEYS[clamp(floorDiv(v, 1), 0, TRACK_KEYS.length - 1)];
  }

  /**
   * The change budget: per phrase at most one part sits out (`what` 0) and
   * at most one line shifts (`what` 1). Returns the part's index, or -1. The
   * part that leads the section never sits out.
   */
  const moveCache = new Map<number, number>();
  function phraseMove(step: number, what: number) {
    const ph = floorDiv(step, PHRASE_BARS * STEPS_PER_BAR);
    const key = ph * 2 + what;
    let m = moveCache.get(key);
    if (m !== undefined) return m;
    const section = floorDiv(ph * PHRASE_BARS, p.sectionBars);
    const fg = artist.foreground(section);
    const cand = chans.filter(c => c.on && c.presence > 0 && (what ? c.role === 'arp' || c.role === 'perc' : MUTE_ROLES[c.role] && c.index !== fg));
    m = -1;
    // a part only sits out a band of four or more
    if (!what && chans.filter(c => c.on && c.presence > 0).length < 4) cand.length = 0;
    if (cand.length && rand(seed, -32 - what, ph) < (what ? 0.6 : 0.5) * drift) m = cand[floorDiv(rand(seed, -34 - what, ph) * cand.length, 1)].index;
    if (moveCache.size >= CACHE_LIMIT) moveCache.clear();
    moveCache.set(key, m);
    return m;
  }

  return { trackKey, phraseMove };
}

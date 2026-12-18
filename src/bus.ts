// The master bus (polish): a glue compressor and a peak limiter that keep
// the engine deterministic.
//
// A compressor's gain normally depends on everything it heard, so a late
// listener could not reproduce it. Here every gain is a pure function of a
// finite window of the mix: the mix is cut into chunks of CHUNK samples on
// a grid fixed to the song position, and for each chunk the bus keeps its
// mean square and its peak. The gain of chunk k is computed from those
// values for chunks k+1 back to k+1-HISTORY (the +1 is the lookahead), so a
// listener who tunes in only needs to mix HISTORY chunks before their first
// sample to compute exactly the gains everyone else hears.
//
//   glue      RMS detector (the largest of the window's mean squares, each
//             decayed by its age: 10 dB per GLUE_RELEASE), ratio 2:1
//             above GLUE_THRESHOLD: gain = 1 / sqrt(level / threshold)
//   limiter   the gain that keeps this chunk's and the next chunk's peaks
//             under CEILING, held and released over LIMIT_RELEASE
//
// The gain ramps linearly across each chunk from the previous chunk's
// value. Both ends are safe for the chunk's peak, so the ramp is too. The
// soft clipper after the bus only catches what rounding leaves.

import { SR } from './constants.ts';
import { decayCoef } from './math.ts';

export const CHUNK = 128;
const GLUE_RELEASE = 0.25; // seconds
const LIMIT_RELEASE = 0.08;
const GLUE_THRESHOLD = 0.4; // RMS (about -8 dBFS)
const CEILING = 0.89; // about -1 dBFS
export const DRIVE = 2; // into the bus: enough for glue, not so much that the limiter squashes the low end
const ATTACK_N = 8; // chunks the detector averages over (21 ms): transients pass the glue
const GLUE_N = Math.ceil(4 * GLUE_RELEASE * SR / CHUNK); // chunks of glue memory
const LIMIT_N = Math.ceil(4 * LIMIT_RELEASE * SR / CHUNK);
/** Chunks a late listener has to mix before the first chunk they hear. */
export const HISTORY = GLUE_N + LIMIT_N + ATTACK_N + 2;
const RING = 1024; // > HISTORY + 2, a power of two

function powers(k: number, n: number): Float64Array {
  const out = new Float64Array(n + 1);
  out[0] = 1;
  for (let j = 1; j <= n; j++) out[j] = out[j - 1] * k;
  return out;
}

// Per-chunk decay over a window: a mean square falls 80 dB (the level 40 dB)
// across the glue's window, the limiter's hold falls 80 dB across its own.
const GLUE_DECAY = powers(decayCoef(GLUE_N), GLUE_N);
const LIMIT_DECAY = powers(decayCoef(LIMIT_N), LIMIT_N);

export class Bus {
  declare ms: Float64Array;
  declare rms: Float64Array;
  declare peak: Float64Array;
  declare need: Float64Array;
  declare gain: Float64Array;

  constructor() {
    this.ms = new Float64Array(RING);
    this.rms = new Float64Array(RING); // mean square over the attack window
    this.peak = new Float64Array(RING);
    this.need = new Float64Array(RING);
    this.gain = new Float64Array(RING);
  }

  reset() {
    this.ms.fill(0);
    this.rms.fill(0);
    this.peak.fill(0);
    this.need.fill(1);
    this.gain.fill(1);
  }

  /** Note the levels of mixed chunk k. */
  measure(k: number, L: Float64Array, R: Float64Array) {
    let s = 0, p = 0;
    for (let i = 0; i < CHUNK; i++) {
      const l = L[i], r = R[i];
      s += l * l + r * r;
      const a = l < 0 ? -l : l, b = r < 0 ? -r : r;
      if (a > p) p = a;
      if (b > p) p = b;
    }
    const j = k & (RING - 1);
    this.ms[j] = s / (2 * CHUNK);
    this.peak[j] = p;
    let w = 0;
    for (let a = 0; a < ATTACK_N; a++) w += this.ms[(k - a) & (RING - 1)];
    this.rms[j] = w / ATTACK_N;
  }

  /** Gain of chunk k; chunk k + 1 must be measured. */
  gainOf(k: number) {
    const M = RING - 1;
    let env = 0;
    for (let j = 0; j <= GLUE_N; j++) {
      const v = this.rms[(k + 1 - j) & M] * GLUE_DECAY[j];
      if (v > env) env = v;
    }
    const x = Math.sqrt(env) / GLUE_THRESHOLD;
    const glue = x > 1 ? 1 / Math.sqrt(x) : 1;
    const pk = Math.max(this.peak[k & M], this.peak[(k + 1) & M]) * glue;
    this.need[k & M] = pk > CEILING ? pk / CEILING : 1;
    let hold = 1;
    for (let j = 0; j <= LIMIT_N; j++) {
      const v = this.need[(k - j) & M] * LIMIT_DECAY[j];
      if (v > hold) hold = v;
    }
    const g = glue / hold;
    this.gain[k & M] = g;
    return g;
  }

  /** Gain of an earlier chunk (for the ramp). */
  prev(k: number) {
    return this.gain[(k - 1) & (RING - 1)];
  }
}

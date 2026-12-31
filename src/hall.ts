// The hall (`hall`): a long, dense stereo reverb that keeps the engine
// deterministic.
//
// The small reverb (reverb.ts) restarts every 0.68 s, so its tail cannot
// be longer than a small room's. Dance music lives in a space of two
// seconds and more. The hall uses the same trick on a longer grid: two
// instances, each restarted from silence every other SEGMENT (2.7 s), are
// crossfaded, so the output at position n depends only on the send since
// the grid line before the previous one. Tuning in replays up to two
// segments (5.5 s) silently, and every listener hears the same samples.
//
// A note that sounds just before a grid line is only held by the instance
// that fades out over the next segment: its tail is shortened by that fade,
// never cut.
//
// Topology: pre-delay, two series allpass diffusers, then a feedback delay
// network of eight lines mixed by a Householder matrix (dense after a few
// passes, no metallic ring of parallel combs). Each line is damped (highs
// decay faster, like air and walls) and its gain is set from its length so
// every line decays in RT60 seconds. The wet signal is high-passed twice:
// the low end stays dry. Left and right read the lines with different
// signs. Plain + and * only.

import { dsin, dexp2, PI } from './math.ts';
import { SR } from './constants.ts';

export const HALL_SEGMENT = 131072; // samples (2.73 s at 48 kHz)

const RT60 = 2.4; // seconds
const LINES = [1447, 1777, 2161, 2579, 3049, 3539, 4127, 4759]; // samples, mutually prime
const DIFFUSE = [229, 571];
const PREDELAY = 1440; // 30 ms: the dry hit stays in front of its space
const DAMP = 0.28; // one-pole low-pass in the loop
const HP = 1 - dexp2(-2 * PI * 260 / SR * 1.4426950408889634); // the wet signal's high-pass corner (260 Hz)
// signs with which the two sides read the lines
const SL = [1, -1, 1, -1, 1, -1, 1, -1];
const SR_ = [1, 1, -1, -1, 1, 1, -1, -1];
const GAINS = LINES.map(n => dexp2(-3 * 3.321928094887362 * n / (RT60 * SR)));
const OUT = 0.35;

class Instance {
  declare lines: Float64Array[];
  declare idx: Int32Array;
  declare lp: Float64Array;
  declare ap: Float64Array[];
  declare api: Int32Array;
  declare pre: Float64Array;
  declare prei: number;
  declare hp: Float64Array;
  declare out: Float64Array;

  constructor() {
    this.lines = LINES.map(n => new Float64Array(n));
    this.idx = new Int32Array(LINES.length);
    this.lp = new Float64Array(LINES.length);
    this.ap = DIFFUSE.map(n => new Float64Array(n));
    this.api = new Int32Array(DIFFUSE.length);
    this.pre = new Float64Array(PREDELAY);
    this.prei = 0;
    this.hp = new Float64Array(4); // two one-pole stages per side
    this.out = new Float64Array(2);
  }

  reset() {
    for (const l of this.lines) l.fill(0);
    for (const a of this.ap) a.fill(0);
    this.idx.fill(0);
    this.lp.fill(0);
    this.api.fill(0);
    this.pre.fill(0);
    this.prei = 0;
    this.hp.fill(0);
  }

  /** One sample in; the wet pair lands in this.out. */
  tick(x: number) {
    const pre = this.pre;
    let y = pre[this.prei];
    pre[this.prei] = x;
    if (++this.prei === PREDELAY) this.prei = 0;
    for (let k = 0; k < DIFFUSE.length; k++) {
      const a = this.ap[k], i = this.api[k];
      const b = a[i];
      a[i] = y + 0.6 * b;
      y = b - 0.6 * a[i];
      this.api[k] = i + 1 === a.length ? 0 : i + 1;
    }
    const lines = this.lines, idx = this.idx, lp = this.lp;
    let sum = 0, l = 0, r = 0;
    for (let k = 0; k < 8; k++) {
      const o = lines[k][idx[k]];
      const d = o + DAMP * (lp[k] - o);
      lp[k] = d;
      sum += d;
      l += SL[k] * d;
      r += SR_[k] * d;
    }
    sum *= 0.25; // Householder: each line gets its own output minus 2/N of the sum
    for (let k = 0; k < 8; k++) {
      const i = idx[k];
      lines[k][i] = y + GAINS[k] * (lp[k] - sum);
      idx[k] = i + 1 === LINES[k] ? 0 : i + 1;
    }
    const hp = this.hp;
    hp[0] += HP * (l - hp[0]); l -= hp[0];
    hp[1] += HP * (l - hp[1]); l -= hp[1];
    hp[2] += HP * (r - hp[2]); r -= hp[2];
    hp[3] += HP * (r - hp[3]); r -= hp[3];
    this.out[0] = l;
    this.out[1] = r;
  }
}

export class Hall {
  declare a: Instance;
  declare b: Instance;

  constructor() {
    this.a = new Instance(); // started at an even segment
    this.b = new Instance(); // started at an odd segment
  }

  /** Forget everything; the next sample must be the first of a segment. */
  reset() {
    this.a.reset();
    this.b.reset();
  }

  /**
   * Process send S[from..to) (plus the drums' send S2) for absolute
   * positions n0 + i and add the wet signal, times `wet`, into L and R.
   */
  process(S: Float64Array, L: Float64Array, R: Float64Array, n0: number, from: number, to: number, S2: Float64Array | null, wet: number) {
    const g = OUT * wet;
    for (let i = from; i < to; i++) {
      const n = n0 + i;
      const seg = Math.floor(n / HALL_SEGMENT);
      const age = n - seg * HALL_SEGMENT;
      const even = (seg & 1) === 0;
      const cur = even ? this.a : this.b, old = even ? this.b : this.a;
      if (age === 0) cur.reset(); // the new segment's instance starts fresh
      const x = S2 ? S[i] + S2[i] : S[i];
      cur.tick(x);
      old.tick(x);
      // both instances heard the same input, so they add in amplitude:
      // gains that sum to 1 keep the level flat
      const w = PI * 0.5 * age / HALL_SEGMENT;
      const sw = dsin(w), gin = sw * sw, gout = 1 - gin;
      L[i] += g * (gin * cur.out[0] + gout * old.out[0]);
      R[i] += g * (gin * cur.out[1] + gout * old.out[1]);
    }
  }
}

// A small stereo reverb that keeps the engine deterministic.
//
// A reverb has feedback, so its output depends on everything it ever heard:
// a listener who tunes in later could not reproduce it. Here the reverb is
// restarted from silence every SEGMENT samples (on a grid fixed to the song
// position), and two overlapping instances are crossfaded: the one started
// at the last grid line fades in while the one started a segment earlier
// fades out. The output at position n therefore depends only on the send
// signal since the previous grid line but one, which a late listener can
// render. The tail decays far below audibility within one segment, so the
// restarts are inaudible.
//
// Topology: four parallel damped combs and two series allpasses per channel
// (Schroeder/Moorer, freeverb tunings scaled to 48 kHz), the right channel
// slightly longer for width. Plain + and * only.

import { dsin, dcos, PI } from './math.ts';

export const SEGMENT = 32768; // samples (0.68 s at 48 kHz)

const COMBS = [1215, 1293, 1390, 1476];
const ALLPASS = [605, 480];
const SPREAD = 23;
const FEEDBACK = 0.8;
const DAMP = 0.3;
const WET = 0.4;

class Line {
  declare buf: Float64Array;
  declare i: number;
  declare lp: number;

  constructor(n: number) {
    this.buf = new Float64Array(n);
    this.i = 0;
    this.lp = 0;
  }
}

class Instance {
  declare cl: Line[];
  declare cr: Line[];
  declare al: Line[];
  declare ar: Line[];

  constructor() {
    this.cl = COMBS.map(n => new Line(n));
    this.cr = COMBS.map(n => new Line(n + SPREAD));
    this.al = ALLPASS.map(n => new Line(n));
    this.ar = ALLPASS.map(n => new Line(n + SPREAD));
  }

  reset() {
    for (const set of [this.cl, this.cr, this.al, this.ar]) {
      for (const l of set) { l.buf.fill(0); l.i = 0; l.lp = 0; }
    }
  }
}

function channel(combs: Line[], allpasses: Line[], x: number): number {
  let y = 0;
  for (let k = 0; k < combs.length; k++) {
    const c = combs[k];
    const out = c.buf[c.i];
    c.lp = out + DAMP * (c.lp - out);
    c.buf[c.i] = x + FEEDBACK * c.lp;
    if (++c.i === c.buf.length) c.i = 0;
    y += out;
  }
  y *= 0.25;
  for (let k = 0; k < allpasses.length; k++) {
    const a = allpasses[k];
    const b = a.buf[a.i];
    a.buf[a.i] = y + 0.5 * b;
    y = b - 0.5 * a.buf[a.i];
    if (++a.i === a.buf.length) a.i = 0;
  }
  return y;
}

// Spaces (`fx`): the tail hears the send a little later (pre-delay), and
// the drums have a room of their own: early reflections, a different set
// per side, with a little of them fed into the tail. Both read a ring of
// the last RING samples of the sends, so their output at n depends only on
// the sends in [n - RING, n]; a rebuild starts a whole segment earlier.
const RING = 2048; // a power of two, longer than every tap
const PREDELAY = 1152; // 24 ms
// three reflections per side: delays (samples) and gains
const DL0 = 254, DL1 = 682, DL2 = 1790, RL0 = 0.22, RL1 = 0.16, RL2 = 0.1;
const DR0 = 293, DR1 = 1133, DR2 = 1910, RR0 = 0.21, RR1 = 0.15, RR2 = 0.09;
const ROOM_TAIL = 0.35; // share of the room send that also reaches the tail
const ROOM_TAIL_TAP = 240; // 5 ms

export class Reverb {
  declare a: Instance;
  declare b: Instance;
  declare ps: Float64Array;
  declare rs: Float64Array;

  constructor() {
    this.a = new Instance(); // started at an even segment
    this.b = new Instance(); // started at an odd segment
    this.ps = new Float64Array(RING); // the send, for the pre-delay
    this.rs = new Float64Array(RING); // the room send
  }

  /** Forget everything; the next sample must be the first of a segment. */
  reset() {
    this.a.reset();
    this.b.reset();
    this.ps.fill(0);
    this.rs.fill(0);
  }

  /**
   * Process send S[from..to) for absolute positions n0 + i and add the wet
   * signal into L and R.
   */
  process(S: Float64Array, L: Float64Array, R: Float64Array, n0: number, from: number, to: number, S2: Float64Array | null = null) {
    const ps = this.ps, rs = this.rs, M = RING - 1;
    for (let i = from; i < to; i++) {
      const n = n0 + i;
      const seg = Math.floor(n / SEGMENT);
      const age = n - seg * SEGMENT;
      const even = (seg & 1) === 0;
      if (age === 0) (even ? this.a : this.b).reset(); // the new segment's instance starts fresh
      let x = S[i];
      if (S2) {
        const w = n & M;
        ps[w] = x;
        rs[w] = S2[i];
        x = ps[(n - PREDELAY) & M] + ROOM_TAIL * rs[(n - ROOM_TAIL_TAP) & M];
        L[i] += (RL0 * rs[(n - DL0) & M] + RL1 * rs[(n - DL1) & M] + RL2 * rs[(n - DL2) & M]);
        R[i] += (RR0 * rs[(n - DR0) & M] + RR1 * rs[(n - DR1) & M] + RR2 * rs[(n - DR2) & M]);
      }
      const cur = even ? this.a : this.b, old = even ? this.b : this.a;
      const w = PI * 0.5 * age / SEGMENT;
      // both instances heard the same input, so they are correlated and add
      // in amplitude: gains that sum to 1 (not equal power) keep the level flat
      const sw = dsin(w), cw = dcos(w), gin = sw * sw, gout = cw * cw;
      const l = gin * channel(cur.cl, cur.al, x) + gout * channel(old.cl, old.al, x);
      const r = gin * channel(cur.cr, cur.ar, x) + gout * channel(old.cr, old.ar, x);
      L[i] += WET * l;
      R[i] += WET * r;
    }
  }
}

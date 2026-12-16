// The renderer: turns score events into samples at an absolute song position.
//
// Determinism contract: for given params, the sample at absolute position n is
// the same no matter when rendering started, which block sizes were used, or
// which JavaScript engine runs it. This holds because
//   - every voice is a pure function of its spec and its age (see voice.js),
//   - voices are summed in a canonical order (start sample, then event order),
//   - there is no state outside voices (no feedback effects on the bus);
//     the sidechain gain is a pure function of the time since the last kick,
//     and the kicks are events of the score; the reverb restarts on a fixed
//     grid (see reverb.js), so tuning in replays at most two segments,
//   - all math is deterministic (see math.js).
// Tuning in at position n rebuilds the voices that are sounding at n by
// fast-forwarding them from their start.

import { SR } from './constants.js';
import { compileScore, DUCK_ATTACK } from './score.js';
import { Voice } from './voice.js';
import { softclip } from './math.js';
import { Reverb, SEGMENT } from './reverb.js';

export class Engine {
  constructor(params) {
    this.voices = [];
    this.pending = [];
    this.pendingHead = 0;
    this.cursor = null; // next sample position we expect to render
    this.nextStep = 0;
    this.L = new Float64Array(128);
    this.R = new Float64Array(128);
    this.DL = new Float64Array(128); // ducked bus (sidechained to the kick)
    this.DR = new Float64Array(128);
    this.kicks = []; // start samples of recent kicks, ascending
    this.S = new Float64Array(128); // reverb send
    this.reverb = new Reverb();
    this.setParams(params);
  }

  /**
   * Swap params. Voices already sounding keep playing with their old
   * settings; new notes use the new ones. Pass `rebuild` to drop everything
   * and recompute the exact state for the new params at the next render.
   */
  setParams(params, rebuild = false) {
    this.score = compileScore(params);
    if (rebuild || this.cursor === null) {
      this.cursor = null;
      return;
    }
    this.pending = [];
    this.pendingHead = 0;
    let s = this.score.stepAt(this.cursor);
    if (this.score.stepStart(s) < this.cursor) s++;
    this.nextStep = s; // first step that starts at or after the cursor
    this.kicks = this.kicks.filter(k => k < this.cursor);
  }

  _note(e) {
    if (e.kick) this.kicks.push(e.start);
  }

  /**
   * Drop all state and reconstruct what is sounding at position n. With a
   * reverb, that starts at the grid line before the previous one and plays
   * forward silently, so the reverb holds exactly what it would hold.
   */
  rebuild(n) {
    if (!this.score.reverb) return this._rebuild(n);
    const start = (Math.floor(n / SEGMENT) - 1) * SEGMENT;
    this._rebuild(start);
    this.reverb.reset();
    for (let pos = start; pos < n; pos += 128) this._mix(pos, Math.min(128, n - pos));
  }

  _rebuild(n) {
    const score = this.score;
    this.voices = [];
    this.pending = [];
    this.pendingHead = 0;
    this.kicks = [];
    const events = [];
    let s = score.stepAt(n - score.lookback);
    for (; score.stepStart(s) < n; s++) score.events(s, events);
    for (const e of events) {
      this._note(e);
      if (e.start >= n) {
        this.pending.push(e);
        continue;
      }
      const v = new Voice(e.spec, e.start, e.order);
      if (v.end <= n) continue;
      if (v.render(null, null, 0, n - e.start, false)) this.voices.push(v);
    }
    this.nextStep = s;
    this.cursor = n;
  }

  /**
   * Render `frames` samples starting at absolute position n0 into
   * Float32Array outputs L and R (R may be null for mono).
   */
  render(outL, outR, n0, frames) {
    if (this.cursor !== n0) this.rebuild(n0);
    this._mix(n0, frames);
    const L = this.L, R = this.R;
    const gain = this.score.gain;
    for (let i = 0; i < frames; i++) {
      outL[i] = softclip(L[i] * gain);
      if (outR) outR[i] = softclip(R[i] * gain);
    }
  }

  // Mix [n0, n0 + frames) into this.L / this.R (before the master stage).
  _mix(n0, frames) {
    if (this.L.length < frames) {
      this.L = new Float64Array(frames);
      this.R = new Float64Array(frames);
      this.DL = new Float64Array(frames);
      this.DR = new Float64Array(frames);
      this.S = new Float64Array(frames);
    }
    const L = this.L, R = this.R, DL = this.DL, DR = this.DR;
    L.fill(0, 0, frames);
    R.fill(0, 0, frames);
    const end = n0 + frames;
    const score = this.score;
    const ducking = score.duckLen > 0;
    if (ducking) {
      DL.fill(0, 0, frames);
      DR.fill(0, 0, frames);
    }
    const S = score.reverb ? this.S : null;
    if (S) S.fill(0, 0, frames);

    while (score.stepStart(this.nextStep) < end) {
      const from = this.pending.length;
      score.events(this.nextStep++, this.pending);
      for (let k = from; k < this.pending.length; k++) this._note(this.pending[k]);
    }

    const pending = this.pending;
    while (this.pendingHead < pending.length && pending[this.pendingHead].start < end) {
      const e = pending[this.pendingHead++];
      this.voices.push(new Voice(e.spec, e.start, e.order));
    }
    if (this.pendingHead > 256) {
      this.pending = pending.slice(this.pendingHead);
      this.pendingHead = 0;
    }

    const voices = this.voices;
    let alive = 0;
    for (let k = 0; k < voices.length; k++) {
      const v = voices[k];
      const from = v.start > n0 ? v.start - n0 : 0;
      const duck = ducking && v.s.duck;
      if (v.render(duck ? DL : L, duck ? DR : R, from, frames, true, S)) voices[alive++] = v;
    }
    voices.length = alive;

    if (ducking) this._duck(n0, frames);
    if (S) this.reverb.process(S, L, R, n0, 0, frames);
    this.cursor = end;
  }

  // Sidechain: mix the ducked bus into L/R, pulled down after every kick
  // (2 ms down, then a quadratic recovery over duckTime).
  _duck(n0, frames) {
    const { duck: depth, duckLen } = this.score;
    const L = this.L, R = this.R, DL = this.DL, DR = this.DR;
    const kicks = this.kicks;
    let k = 0;
    while (k + 1 < kicks.length && kicks[k + 1] <= n0) k++;
    if (k > 0) kicks.splice(0, k), k = 0; // drop kicks that can no longer matter
    for (let i = 0; i < frames; i++) {
      const n = n0 + i;
      while (k + 1 < kicks.length && kicks[k + 1] <= n) k++;
      let g = 1;
      if (k < kicks.length && kicks[k] <= n) {
        const d = n - kicks[k];
        if (d < DUCK_ATTACK) g = 1 - depth * d / DUCK_ATTACK;
        else if (d < DUCK_ATTACK + duckLen) {
          const x = 1 - (d - DUCK_ATTACK) / duckLen;
          g = 1 - depth * x * x;
        }
      }
      L[i] += DL[i] * g;
      R[i] += DR[i] * g;
    }
  }
}

/**
 * Rolling checksum of the output over aligned one-second windows. Two
 * listeners whose fingerprints for the same second match heard bit-identical
 * audio during that second.
 */
export class Fingerprint {
  constructor() {
    this.f = new Float32Array(1);
    this.u = new Uint32Array(this.f.buffer);
    this.second = null;
    this.h = 0;
    this.count = 0;
    this.next = null;
  }

  /** Feed a rendered block. Returns {second, hash} when a full window closes. */
  push(L, R, n0, frames) {
    let result = null;
    if (n0 !== this.next) this.second = null; // discontinuity
    this.next = n0 + frames;
    for (let i = 0; i < frames; i++) {
      const n = n0 + i;
      const sec = Math.floor(n / SR);
      if (sec !== this.second) {
        if (this.second !== null && this.count === SR) {
          result = { second: this.second, hash: (this.h >>> 0).toString(16).padStart(8, '0') };
        }
        this.second = sec;
        this.h = 0x811c9dc5;
        this.count = n === sec * SR ? 0 : -1; // window must start on its boundary
      }
      if (this.count < 0) continue;
      this.f[0] = L[i];
      this.h = Math.imul(this.h ^ this.u[0], 0x01000193);
      this.f[0] = R[i];
      this.h = Math.imul(this.h ^ this.u[0], 0x01000193);
      this.count++;
    }
    return result;
  }

  reset() {
    this.second = null;
  }
}

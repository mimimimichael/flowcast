// The renderer: turns score events into samples at an absolute song position.
//
// Determinism contract: for given params, the sample at absolute position n is
// the same no matter when rendering started, which block sizes were used, or
// which JavaScript engine runs it. This holds because
//   - every voice is a pure function of its spec and its age (see voice.js),
//   - voices are summed in a canonical order (start sample, then event order),
//   - there is no state outside voices (no feedback effects on the bus),
//   - all math is deterministic (see math.js).
// Tuning in at position n rebuilds the voices that are sounding at n by
// fast-forwarding them from their start.

import { SR } from './constants.js';
import { compileScore } from './score.js';
import { Voice } from './voice.js';
import { softclip } from './math.js';

export class Engine {
  constructor(params) {
    this.voices = [];
    this.pending = [];
    this.pendingHead = 0;
    this.cursor = null; // next sample position we expect to render
    this.nextStep = 0;
    this.L = new Float64Array(128);
    this.R = new Float64Array(128);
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
    this.nextStep = Math.ceil(this.cursor / this.score.sps);
  }

  /** Drop all state and reconstruct what is sounding at position n. */
  rebuild(n) {
    const score = this.score;
    this.voices = [];
    this.pending = [];
    this.pendingHead = 0;
    const events = [];
    let s = score.stepAt(n - score.lookback);
    for (; score.stepStart(s) < n; s++) score.events(s, events);
    for (const e of events) {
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
    if (this.L.length < frames) {
      this.L = new Float64Array(frames);
      this.R = new Float64Array(frames);
    }
    const L = this.L, R = this.R;
    L.fill(0, 0, frames);
    R.fill(0, 0, frames);
    const end = n0 + frames;
    const score = this.score;

    while (score.stepStart(this.nextStep) < end) score.events(this.nextStep++, this.pending);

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
      if (v.render(L, R, from, frames)) voices[alive++] = v;
    }
    voices.length = alive;

    const gain = score.params.master;
    for (let i = 0; i < frames; i++) {
      outL[i] = softclip(L[i] * gain);
      if (outR) outR[i] = softclip(R[i] * gain);
    }
    this.cursor = end;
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

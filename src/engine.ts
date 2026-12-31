// The renderer: turns score events into samples at an absolute song position.
//
// Determinism contract: for given params, the sample at absolute position n is
// the same no matter when rendering started, which block sizes were used, or
// which JavaScript engine runs it. This holds because
//   - every voice is a pure function of its spec and its age (see voice.ts),
//   - voices are summed in a canonical order (start sample, then event order),
//   - there is no state outside voices (no feedback effects on the bus);
//     the sidechain gain is a pure function of the time since the last kick,
//     and the kicks are events of the score; the reverb restarts on a fixed
//     grid (see reverb.ts), so tuning in replays at most two segments,
//   - all math is deterministic (see math.ts).
// Tuning in at position n rebuilds the voices that are sounding at n by
// fast-forwarding them from their start.

import { SR } from './constants.ts';
import { compileScore, DUCK_ATTACK, type Score, type ScoreEvent } from './score.ts';
import type { ParamsInput } from './schema.ts';
import { Voice } from './voice.ts';
import { softclip, masterClip } from './math.ts';
import { Reverb, SEGMENT } from './reverb.ts';
import { Hall, HALL_SEGMENT } from './hall.ts';
import { Bus, CHUNK, HISTORY, DRIVE } from './bus.ts';

// A sliced rebuild (prepare) yields after about this many 128-sample blocks
// of work: a few milliseconds on a phone.
const SLICE_BLOCKS = 32;

function drain(steps: Generator) {
  while (!steps.next().done);
}

export class Engine {
  declare score: Score;
  declare voices: Voice[];
  declare pending: ScoreEvent[];
  declare pendingHead: number;
  declare cursor: number | null;
  declare nextStep: number;
  declare L: Float64Array;
  declare R: Float64Array;
  declare DL: Float64Array;
  declare DR: Float64Array;
  declare kicks: number[];
  declare S: Float64Array;
  declare reverb: Reverb;
  declare hall: Hall | null;
  declare S2: Float64Array;
  declare bus: Bus;
  declare busL: Float64Array[];
  declare busR: Float64Array[];
  declare busMixed: number | null;
  declare busDone: number | null;
  declare outL: Float64Array;
  declare outR: Float64Array;
  declare playhead: number | null;

  constructor(params: ParamsInput) {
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
    this.S2 = new Float64Array(128); // room send (drums, with fx)
    this.reverb = new Reverb();
    this.hall = null; // built when a score asks for it
    // master bus (polish): mixes in whole chunks on the song grid, one
    // chunk ahead of what it plays
    this.bus = new Bus();
    this.busL = [new Float64Array(CHUNK), new Float64Array(CHUNK)];
    this.busR = [new Float64Array(CHUNK), new Float64Array(CHUNK)];
    this.busMixed = null; // last chunk mixed
    this.busDone = null; // chunk in outL/outR
    this.outL = new Float64Array(CHUNK);
    this.outR = new Float64Array(CHUNK);
    this.playhead = null; // next sample render() expects
    this.setParams(params);
  }

  /**
   * Swap params. Voices already sounding keep playing with their old
   * settings; new notes use the new ones. Pass `rebuild` to drop everything
   * and recompute the exact state for the new params at the next render.
   */
  setParams(params: ParamsInput, rebuild = false) {
    const bus = this.score ? this.score.bus : null;
    const hall = this.score ? this.score.hall > 0 : null;
    this.score = compileScore(params);
    if (rebuild || this.cursor === null || bus !== this.score.bus || hall !== (this.score.hall > 0)) {
      this.cursor = null;
      this.playhead = null;
      return;
    }
    this.pending = [];
    this.pendingHead = 0;
    let s = this.score.stepAt(this.cursor);
    if (this.score.stepStart(s) < this.cursor) s++;
    this.nextStep = s; // first step that starts at or after the cursor
    this.kicks = this.kicks.filter(k => k < this.cursor!);
  }

  _note(e: ScoreEvent) {
    if (e.kick) this.kicks.push(e.start);
  }

  /**
   * Drop all state and reconstruct what is sounding at position n. With a
   * reverb, that starts at the grid line before the previous one and plays
   * forward silently, so the reverb holds exactly what it would hold.
   */
  rebuild(n: number) {
    drain(this._rebuildSteps(n));
  }

  /**
   * The same reconstruction that render() does when it jumps to n, cut into
   * slices: a generator that yields between pieces of work, so a caller can
   * spread a rebuild over time (the render worker keeps the old station
   * playing meanwhile). When it is done, render(.., n, ..) continues without
   * a jump and gives exactly the samples a fresh engine would.
   */
  *prepare(n: number) {
    if (this.score.bus) {
      yield* this._rebuildBusSteps(n);
      this.playhead = n;
    } else {
      yield* this._rebuildSteps(n);
      this.playhead = n;
    }
  }

  *_rebuildSteps(n: number) {
    if (!this.score.reverb) { yield* this._rebuild(n); return; }
    const seg = this.score.hall > 0 ? HALL_SEGMENT : SEGMENT;
    const start = (Math.floor(n / seg) - 1) * seg;
    yield* this._rebuild(start);
    this.reverb.reset();
    if (this.hall) this.hall.reset();
    for (let pos = start, k = 0; pos < n; pos += 128) {
      this._mix(pos, Math.min(128, n - pos));
      if (++k % SLICE_BLOCKS === 0) yield;
    }
  }

  *_rebuild(n: number) {
    const score = this.score;
    this.voices = [];
    this.pending = [];
    this.pendingHead = 0;
    this.kicks = [];
    const events: ScoreEvent[] = [];
    let s = score.stepAt(n - score.lookback);
    for (; score.stepStart(s) < n; s++) score.events(s, events);
    yield;
    let work = 0;
    for (const e of events) {
      this._note(e);
      if (e.start >= n) {
        this.pending.push(e);
        continue;
      }
      const v = new Voice(e.spec, e.start, e.order);
      if (v.end <= n) continue;
      if (v.render(null, null, 0, n - e.start, false)) this.voices.push(v);
      work += n - e.start;
      if (work >= SLICE_BLOCKS * 128) { work = 0; yield; }
    }
    this.nextStep = s;
    this.cursor = n;
  }

  /**
   * Render `frames` samples starting at absolute position n0 into
   * Float32Array outputs L and R (R may be null for mono).
   */
  render(outL: Float32Array, outR: Float32Array | null, n0: number, frames: number) {
    if (this.score.bus) return this._renderBus(outL, outR, n0, frames);
    if (this.cursor !== n0) this.rebuild(n0);
    this.playhead = n0 + frames;
    this._mix(n0, frames);
    const L = this.L, R = this.R;
    const gain = this.score.gain;
    for (let i = 0; i < frames; i++) {
      outL[i] = softclip(L[i] * gain);
      if (outR) outR[i] = softclip(R[i] * gain);
    }
  }

  // Master bus: serve [n0, n0 + frames) from chunks the bus has processed.
  _renderBus(outL: Float32Array, outR: Float32Array | null, n0: number, frames: number) {
    if (this.playhead !== n0) this._rebuildBus(n0);
    for (let done = 0; done < frames;) {
      const pos = n0 + done;
      const k = Math.floor(pos / CHUNK);
      if (this.busDone !== k) this._processChunk(k, true);
      const off = pos - k * CHUNK, n = Math.min(CHUNK - off, frames - done);
      for (let i = 0; i < n; i++) {
        outL[done + i] = this.outL[off + i];
        if (outR) outR[done + i] = this.outR[off + i];
      }
      done += n;
    }
    this.playhead = n0 + frames;
  }

  // Tune in at n: mix the bus's history silently, so its gains are exactly
  // what a long-time listener's are.
  _rebuildBus(n: number) {
    drain(this._rebuildBusSteps(n));
  }

  *_rebuildBusSteps(n: number) {
    const k = Math.floor(n / CHUNK);
    const from = k - HISTORY;
    yield* this._rebuildSteps(from * CHUNK);
    this.bus.reset();
    this.busMixed = from - 1;
    this.busDone = null;
    for (let j = from; j < k; j++) {
      this._processChunk(j, false);
      if ((j - from + 1) % SLICE_BLOCKS === 0) yield;
    }
  }

  // Mix chunks up to k + 1, then put chunk k through the bus into outL/outR.
  _processChunk(k: number, out: boolean) {
    const gain = this.score.gain * DRIVE;
    while (this.busMixed! < k + 1) {
      const m = ++this.busMixed!;
      this._mix(m * CHUNK, CHUNK);
      const bl = this.busL[m & 1], br = this.busR[m & 1];
      for (let i = 0; i < CHUNK; i++) { bl[i] = this.L[i] * gain; br[i] = this.R[i] * gain; }
      this.bus.measure(m, bl, br);
    }
    const g0 = this.bus.prev(k), g1 = this.bus.gainOf(k);
    this.busDone = k;
    if (!out) return;
    const bl = this.busL[k & 1], br = this.busR[k & 1];
    for (let i = 0; i < CHUNK; i++) {
      const g = g0 + (g1 - g0) * (i + 1) / CHUNK;
      this.outL[i] = masterClip(bl[i] * g);
      this.outR[i] = masterClip(br[i] * g);
    }
  }

  // Mix [n0, n0 + frames) into this.L / this.R (before the master stage).
  _mix(n0: number, frames: number) {
    if (this.L.length < frames) {
      this.L = new Float64Array(frames);
      this.R = new Float64Array(frames);
      this.DL = new Float64Array(frames);
      this.DR = new Float64Array(frames);
      this.S = new Float64Array(frames);
      this.S2 = new Float64Array(frames);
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
    const S2 = S && score.spaces ? this.S2 : null;
    if (S2) S2.fill(0, 0, frames);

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
      if (v.render(duck ? DL : L, duck ? DR : R, from, frames, true, S, S2)) voices[alive++] = v;
    }
    voices.length = alive;

    if (ducking) this._duck(n0, frames);
    if (S && score.hall > 0) {
      if (!this.hall) this.hall = new Hall();
      this.hall.process(S, L, R, n0, 0, frames, S2, score.hall);
    } else if (S) this.reverb.process(S, L, R, n0, 0, frames, S2);
    this.cursor = end;
  }

  // Sidechain: mix the ducked bus into L/R, pulled down after every kick
  // (2 ms down, then a quadratic recovery over duckTime).
  _duck(n0: number, frames: number) {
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
  declare f: Float32Array;
  declare u: Uint32Array;
  declare second: number | null;
  declare h: number;
  declare count: number;
  declare next: number | null;

  constructor() {
    this.f = new Float32Array(1);
    this.u = new Uint32Array(this.f.buffer);
    this.second = null;
    this.h = 0;
    this.count = 0;
    this.next = null;
  }

  /** Feed a rendered block. Returns {second, hash} when a full window closes. */
  push(L: Float32Array, R: Float32Array, n0: number, frames: number) {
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

// A single synthesized note.
//
// A voice is a pure function of its spec and of the number of samples since
// its start: it starts from a fixed state, every modulation is clocked
// relative to the note start, and its lifetime is known up front. That is what
// lets the engine rebuild the exact same voice when a listener tunes in
// halfway through a note.

import { SR, WAVE, FILTER } from './constants.js';
import { PI, TAU, dsin, dtan, dexp2, decayCoef, clamp } from './math.js';

const CONTROL_RATE = 16; // samples between modulation updates
const VIB_FADE = 0.15 * SR; // vibrato fade-in after its delay

function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

export class Voice {
  /**
   * @param {object} s resolved voice spec (see score.js `voiceSpec`)
   * @param {number} start absolute start sample
   * @param {number} order tie breaker for voices that start on the same sample
   */
  constructor(s, start, order) {
    this.s = s;
    this.start = start;
    this.order = order;
    const rel = Math.max(1, Math.round(s.release * SR));
    this.gate = Math.max(1, s.gate);
    this.end = start + this.gate + rel; // exclusive
    this.t = 0;

    this.atkInc = 1 / Math.max(1, s.attack * SR);
    this.decK = decayCoef(s.decay * SR);
    this.relK = decayCoef(rel);
    this.env = 0;
    this.stage = 0; // 0 attack, 1 decay/sustain, 2 release

    this.penv = 1;
    this.penvK = decayCoef(s.pitchDecay * SR);
    this.phase = 0;
    this.inc = 0;
    this.pw = s.pw;

    this.lfsr = (s.noiseSeed & 0x7fffff) | 1;
    this.noise = 0;

    // Simper/Cytomic state variable filter
    this.ic1 = 0; this.ic2 = 0;
    this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.k = 2 - 1.96 * clamp(s.reso, 0, 1);

    this.crushQ = s.crush > 0 ? dexp2(s.crush - 1) : 0;
    this.hold = Math.max(1, s.hold | 0);
    this.held = 0;
  }

  control() {
    const s = this.s;
    const t = this.t;
    let semis = s.pitchAmt * this.penv;
    // tracker effects, all clocked from the note start
    if (s.arp) semis += s.arp[Math.floor(t / s.arpLen) % s.arp.length];
    if (t < s.slideLen) semis += s.slide * (1 - t / s.slideLen);
    if (s.vibDepth > 0 && t >= s.vibDelay) {
      const v = t - s.vibDelay;
      const fade = v < VIB_FADE ? v / VIB_FADE : 1;
      semis += s.vibDepth * fade * dsin(TAU * s.vibRate * v / SR);
    }
    let inc = s.freq * dexp2(semis / 12) / SR;
    this.inc = s.wave === WAVE.NOISE ? clamp(inc, 0, 1) : clamp(inc, 0, 0.5);

    if (s.pwmDepth > 0) {
      const lfo = dsin(TAU * s.pwmRate * t / SR);
      this.pw = clamp(s.pw + s.pwmDepth * lfo, 0.02, 0.98);
    }

    if (s.filter !== FILTER.OFF) {
      const fc = clamp(s.cutoff * dexp2(s.envMod * this.env), 20, SR * 0.45);
      const g = dtan(PI * fc / SR);
      this.a1 = 1 / (1 + g * (g + this.k));
      this.a2 = g * this.a1;
      this.a3 = g * this.a2;
    }
  }

  /**
   * Add this voice into L/R between block indices [from, to).
   * `out` false: advance state only (used to fast-forward).
   * Returns false once the voice has ended.
   */
  render(L, R, from, to, out = true) {
    const s = this.s;
    const wave = s.wave;
    const filter = s.filter;
    const gl = s.gainL * s.velocity;
    const gr = s.gainR * s.velocity;
    const life = this.end - this.start;

    for (let i = from; i < to; i++) {
      const t = this.t;
      if (t >= life) return false;

      // envelopes
      if (t === this.gate) this.stage = 2;
      if (this.stage === 0) {
        this.env += this.atkInc;
        if (this.env >= 1) { this.env = 1; this.stage = 1; }
      } else if (this.stage === 1) {
        this.env = s.sustain + (this.env - s.sustain) * this.decK;
      } else {
        this.env *= this.relK;
      }
      this.penv *= this.penvK;

      if (t % CONTROL_RATE === 0) this.control();

      // oscillator
      const p = this.phase;
      const dt = this.inc;
      let y;
      switch (wave) {
        case WAVE.PULSE: {
          const pw = this.pw;
          let q = p - pw; if (q < 0) q += 1;
          y = (p < pw ? 1 : -1) + blep(p, dt) - blep(q, dt);
          break;
        }
        case WAVE.SAW: y = 2 * p - 1 - blep(p, dt); break;
        case WAVE.TRI: y = 4 * (p < 0.5 ? p : 1 - p) - 1; break;
        case WAVE.SINE: y = dsin(TAU * p); break;
        default: y = this.noise; break; // NOISE
      }
      let np = p + dt;
      if (np >= 1) {
        np -= 1;
        if (wave === WAVE.NOISE) {
          // 23-bit LFSR, taps 22 and 17 (same polynomial as the C64 SID)
          const r = this.lfsr;
          this.lfsr = ((r << 1) | (((r >>> 22) ^ (r >>> 17)) & 1)) & 0x7fffff;
          this.noise = ((this.lfsr >>> 11) & 0xff) / 127.5 - 1;
        }
      }
      this.phase = np;

      // filter
      if (filter !== FILTER.OFF) {
        const v3 = y - this.ic2;
        const v1 = this.a1 * this.ic1 + this.a2 * v3;
        const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
        this.ic1 = 2 * v1 - this.ic1;
        this.ic2 = 2 * v2 - this.ic2;
        y = filter === FILTER.LP ? v2 : filter === FILTER.BP ? v1 : y - this.k * v1 - v2;
      }

      // lo-fi: sample-and-hold and bit reduction
      if (this.hold > 1) {
        if (t % this.hold === 0) this.held = y;
        y = this.held;
      }
      if (this.crushQ > 0) y = Math.round(y * this.crushQ) / this.crushQ;

      y *= this.env;
      if (out) {
        L[i] += y * gl;
        R[i] += y * gr;
      }
      this.t = t + 1;
    }
    return this.t < life;
  }
}

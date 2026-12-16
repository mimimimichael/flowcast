// A single synthesized note.
//
// A voice is a pure function of its spec and of the number of samples since
// its start: it starts from a fixed state, every modulation is clocked
// relative to the note start, and its lifetime is known up front. That is what
// lets the engine rebuild the exact same voice when a listener tunes in
// halfway through a note.

import { SR, WAVE, FILTER } from './constants.js';
import { PI, TAU, dsin, dcos, dtan, dexp2, decayCoef, clamp, softclip } from './math.js';

const CONTROL_RATE = 16; // samples between modulation updates
const VIB_FADE = 0.15 * SR; // vibrato fade-in after its delay
const BURST = Math.round(0.011 * SR); // clap burst spacing
const SQRT2 = 1.4142135623730951;
const CLICK = 144; // samples (3 ms) of transient
// Partials of the metal oscillator: six square waves at the inharmonic
// ratios of a classic analog drum machine's cymbal and hi-hat circuit.
const METAL = [1, 1.4826, 1.8003, 2.5459, 2.6303, 3.8968];

function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

// One sample of a band-limited oscillator at phase p with increment dt.
function osc(wave, p, dt, pw) {
  switch (wave) {
    case WAVE.PULSE: {
      let q = p - pw; if (q < 0) q += 1;
      return (p < pw ? 1 : -1) + blep(p, dt) - blep(q, dt);
    }
    case WAVE.SAW: return 2 * p - 1 - blep(p, dt);
    case WAVE.TRI: return 4 * (p < 0.5 ? p : 1 - p) - 1;
    default: return dsin(TAU * p); // SINE
  }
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
    this.phase = s.phase; // 0 for drums; a per-note start phase for synths (studio mix)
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

    // Optional generators. All start from fixed states.
    const tonal = s.wave !== WAVE.NOISE && s.wave !== WAVE.METAL;
    // (every field is always set, so all voices share one hidden class)
    this.uni = tonal && s.unison > 1 ? s.unison : 1;
    this.uPh = null; this.uMul = null; this.uGain = 1;
    this.mPh = null;
    if (this.uni > 1) {
      const n = this.uni;
      this.uPh = new Float64Array(n);
      this.uMul = new Float64Array(n);
      for (let u = 0; u < n; u++) {
        this.uPh[u] = (u * 0.6180339887498949 + s.phase) % 1;
        this.uMul[u] = dexp2(s.spread * (2 * u / (n - 1) - 1) / 1200);
      }
      this.uGain = 1 / Math.sqrt(n);
    }
    if (s.wave === WAVE.METAL) this.mPh = new Float64Array(METAL.length);
    this.fm = s.wave === WAVE.SINE && s.fmAmt > 0;
    this.mp = 0; // FM modulator phase
    this.sub = tonal ? s.sub : 0;
    this.subPh = 0;
    this.white = s.noise;
    this.xs = (s.noiseSeed ^ 0x5bd1e995) | 1; // xorshift32 state for white noise
    this.drive = s.drive > 0 ? 1 + 9 * s.drive : 0;
    this.burstEnd = s.bursts * BURST;
    this.click = s.click; // transient: a short noise tick at the start (studio mix)
    this.cs = (s.noiseSeed ^ 0x2545f491) | 1;
    this.lp24 = s.filter === FILTER.LP24;
    this.ic3 = 0; this.ic4 = 0;
    this.b1 = 0; this.b2 = 0; this.b3 = 0;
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
      let oct = s.envMod * this.env;
      if (s.wobble > 0) oct += s.wobble * (0.5 - 0.5 * dcos(TAU * t / s.wobblePeriod));
      const fc = clamp(s.cutoff * dexp2(oct), 20, SR * 0.45);
      const g = dtan(PI * fc / SR);
      this.a1 = 1 / (1 + g * (g + this.k));
      this.a2 = g * this.a1;
      this.a3 = g * this.a2;
      if (this.lp24) {
        // second, non-resonant (Butterworth) stage
        this.b1 = 1 / (1 + g * (g + SQRT2));
        this.b2 = g * this.b1;
        this.b3 = g * this.b2;
      }
    }
  }

  /**
   * Add this voice into L/R between block indices [from, to).
   * `out` false: advance state only (used to fast-forward). `S`, if given,
   * receives the voice's reverb send (mono).
   * Returns false once the voice has ended.
   */
  render(L, R, from, to, out = true, S = null) {
    const s = this.s;
    const wave = s.wave;
    const filter = s.filter;
    const gl = s.gainL * s.velocity;
    const gr = s.gainR * s.velocity;
    const gs = S && s.send > 0 ? s.send * 0.5 * (gl + gr) : 0;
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
      if (wave === WAVE.NOISE) y = this.noise;
      else if (wave === WAVE.METAL) {
        const ph = this.mPh;
        y = 0;
        for (let k = 0; k < 6; k++) {
          y += ph[k] < 0.5 ? 0.25 : -0.25;
          let q = ph[k] + dt * METAL[k];
          if (q >= 1) q -= 1;
          ph[k] = q;
        }
      } else if (this.fm) {
        y = dsin(TAU * p + s.fmAmt * this.env * dsin(TAU * this.mp));
        let q = this.mp + dt * s.fmRatio;
        while (q >= 1) q -= 1;
        this.mp = q;
      } else if (this.uni > 1) {
        const ph = this.uPh, mul = this.uMul;
        y = 0;
        for (let u = 0; u < this.uni; u++) {
          const d = dt * mul[u];
          const q = ph[u];
          y += osc(wave, q, d, this.pw);
          ph[u] = q + d >= 1 ? q + d - 1 : q + d;
        }
        y *= this.uGain;
      } else y = osc(wave, p, dt, this.pw);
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

      if (this.sub > 0) {
        y += this.sub * (this.subPh < 0.5 ? 1 : -1);
        const q = this.subPh + dt * 0.5;
        this.subPh = q >= 1 ? q - 1 : q;
      }
      if (this.white > 0) {
        let x = this.xs;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.xs = x;
        y += this.white * (((x >>> 8) & 0xffffff) / 8388608 - 1 - y);
      }

      // filter
      if (filter !== FILTER.OFF) {
        const v3 = y - this.ic2;
        const v1 = this.a1 * this.ic1 + this.a2 * v3;
        const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
        this.ic1 = 2 * v1 - this.ic1;
        this.ic2 = 2 * v2 - this.ic2;
        y = filter === FILTER.LP ? v2 : filter === FILTER.BP ? v1 : filter === FILTER.HP ? y - this.k * v1 - v2 : v2;
        if (this.lp24) {
          const w3 = v2 - this.ic4;
          const w1 = this.b1 * this.ic3 + this.b2 * w3;
          const w2 = this.ic4 + this.b2 * this.ic3 + this.b3 * w3;
          this.ic3 = 2 * w1 - this.ic3;
          this.ic4 = 2 * w2 - this.ic4;
          y = w2;
        }
      }
      if (this.drive > 0) y = softclip(y * this.drive);
      if (t < this.burstEnd) y *= 1 - (t % BURST) / BURST;
      if (t < CLICK && this.click > 0) {
        let x = this.cs;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.cs = x;
        const k = 1 - t / CLICK;
        y += this.click * k * k * (((x >>> 8) & 0xffffff) / 8388608 - 1);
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
        if (gs) S[i] += y * gs;
      }
      this.t = t + 1;
    }
    return this.t < life;
  }
}

// Deterministic math.
//
// ECMAScript only guarantees correctly rounded results for + - * / and
// Math.sqrt. Math.sin, Math.exp, Math.pow, Math.tan etc. are
// "implementation-approximated" and differ between engines (V8, SpiderMonkey,
// JavaScriptCore). Everything in the audio path therefore uses the functions
// below, which are built from basic arithmetic only. That makes the rendered
// samples bit-identical in every browser.

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
const HALF_PI = 1.5707963267948966;
const INV_TAU = 0.15915494309189535;
const LN2 = 0.6931471805599453;

// sin(x) for any finite x. Max abs error ~6e-8.
export function dsin(x: number): number {
  x -= TAU * Math.round(x * INV_TAU); // [-pi, pi]
  if (x > HALF_PI) x = PI - x;
  else if (x < -HALF_PI) x = -PI - x; // [-pi/2, pi/2]
  const x2 = x * x;
  // Taylor series up to x^11 (Horner form).
  return x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040 +
    x2 * (1 / 362880 + x2 * (-1 / 39916800))))));
}

export function dcos(x: number): number {
  return dsin(x + HALF_PI);
}

// tan(x) for 0 <= x < pi/2.
export function dtan(x: number): number {
  return dsin(x) / dcos(x);
}

// Exact powers of two from 2^-126 to 2^127, built by repeated doubling.
const POW2 = new Float64Array(254);
{
  let v = 1;
  for (let i = 0; i <= 127; i++) { POW2[126 + i] = v; v *= 2; }
  v = 1;
  for (let i = 1; i <= 126; i++) { v *= 0.5; POW2[126 - i] = v; }
}

// 2^x. Relative error < 1e-9.
export function dexp2(x: number): number {
  if (x < -126) return 0;
  if (x > 127) x = 127;
  const i = Math.floor(x);
  const f = (x - i) * LN2; // e^f with f in [0, ln2)
  const p = 1 + f * (1 + f * (1 / 2 + f * (1 / 6 + f * (1 / 24 + f * (1 / 120 +
    f * (1 / 720 + f * (1 / 5040 + f * (1 / 40320 + f * (1 / 362880 + f * (1 / 3628800))))))))));
  return p * POW2[126 + i];
}

/**
 * log2(x) for x > 0, from basic arithmetic only (exact halving to [1, 2),
 * then the atanh series). Max abs error ~1e-9.
 */
export function dlog2(x: number): number {
  let e = 0;
  while (x >= 2) { x /= 2; e++; }
  while (x < 1) { x *= 2; e--; }
  const t = (x - 1) / (x + 1), t2 = t * t;
  let s = 0, p = t;
  for (let k = 1; k <= 17; k += 2) { s += p / k; p *= t2; }
  return e + 2 * s / LN2;
}

// MIDI note number (may be fractional) to Hz, A4 = 440.
export function mtof(m: number): number {
  return 440 * dexp2((m - 69) / 12);
}

// Per-sample multiplier for an exponential segment that covers 80 dB
// (factor 1e-4) in `samples` samples.
export function decayCoef(samples: number): number {
  if (samples < 1) return 0;
  return dexp2(-13.287712379549449 / samples); // log2(1e-4) / n
}

// Soft clipper: rational tanh approximation, exact clamp beyond |x| = 3.
export function softclip(x: number): number {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return x * (27 + x2) / (27 + 9 * x2);
}

/**
 * The master's last stage: exactly linear up to KNEE, then a quadratic knee
 * that reaches full scale with zero slope at KNEE + 2 * (1 - KNEE). The
 * limiter keeps peaks under its ceiling, so this only rounds off what slips
 * past it; unlike softclip it does not bend the whole mix.
 */
const KNEE = 0.9;
export function masterClip(x: number): number {
  const a = x < 0 ? -x : x;
  if (a <= KNEE) return x;
  const u = (a - KNEE) / (1 - KNEE);
  const y = u >= 2 ? 1 : KNEE + (1 - KNEE) * (u - 0.25 * u * u);
  return x < 0 ? -y : y;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// sin(2 pi c) for c in cycles, from a table with linear interpolation (max
// abs error ~3e-7, under the 16-bit floor): about four times cheaper than
// dsin, for oscillators that need many sines per sample. The table is built
// with dsin, so it is the same in every engine.
const TABLE_BITS = 12, TABLE_SIZE = 1 << TABLE_BITS;
const SINE_TABLE = new Float64Array(TABLE_SIZE + 2); // one spare: c - floor(c) can round up to 1
for (let i = 0; i <= TABLE_SIZE + 1; i++) SINE_TABLE[i] = dsin(TAU * i / TABLE_SIZE);
export function tsin(c: number): number {
  const f = (c - Math.floor(c)) * TABLE_SIZE;
  const i = f | 0;
  const a = SINE_TABLE[i];
  return a + (f - i) * (SINE_TABLE[i + 1] - a);
}

/** tsin for a phase already in [0, 1). */
export function tsin01(c: number): number {
  const f = c * TABLE_SIZE;
  const i = f | 0;
  const a = SINE_TABLE[i];
  return a + (f - i) * (SINE_TABLE[i + 1] - a);
}

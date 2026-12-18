// Stateless, counter-based randomness.
//
// The music has to be computable at any point in time without replaying it
// from the beginning (a listener can tune in at any moment). So instead of a
// sequential PRNG stream, every random decision is a hash of
// (seed, channel, position, purpose). Only 32-bit integer ops are used, which
// behave identically in every JavaScript engine.

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// Mix one number (integer up to 2^53, may be negative) into a hash state.
function mix(h: number, v: number): number {
  const lo = v | 0;
  const hi = Math.floor(v / 4294967296) | 0;
  h = Math.imul(h ^ lo, 0x9e3779b1);
  h = (h << 13) | (h >>> 19);
  h = Math.imul(h ^ hi, 0x85ebca77);
  return (h << 11) | (h >>> 21);
}

// Hash any number of integers to a uint32.
export function hash(seed: number, a = 0, b = 0, c = 0, d = 0) {
  let h = seed | 0;
  h = mix(h, a);
  h = mix(h, b);
  h = mix(h, c);
  h = mix(h, d);
  return fmix(h);
}

// Uniform float in [0, 1).
export function rand(seed: number, a?: number, b?: number, c?: number, d?: number): number {
  return hash(seed, a, b, c, d) / 4294967296;
}

// Uniform integer in [0, n).
export function randInt(seed: number, n: number, a?: number, b?: number, c?: number, d?: number): number {
  return Math.floor(rand(seed, a, b, c, d) * n);
}

// Seed from a string (FNV-1a over UTF-16 code units) or a number.
export function seedOf(value: unknown): number {
  if (typeof value === 'number') return fmix(value >>> 0);
  let h = 0x811c9dc5;
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return fmix(h);
}

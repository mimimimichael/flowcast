// The Ear: measure what every patch does, one note at a time, and write
// src/descriptors.ts. The Curator ranks and combines sounds by these numbers
// (docs/CONCEPTS.md); the hand-written side is src/traits.ts.
//
// Each patch plays one note solo, in the role its slot belongs to, with the
// arrangement and the reverb off and the part centred (the studio mix
// stays on: its chorus and EQ are part of how a part sounds). Pitched patches
// play a reference note (A1 for basses, A3 for pads, A4 otherwise) held for
// half a second; drums play their own note. Per patch:
//   attack   ms from the start to 90% of the peak (5 ms RMS envelope)
//   length   ms from the start until the envelope stays 30 dB under its peak
//   centroid Hz, energy-weighted spectral centre: brightness as one number
//   punch    dB, the loudest 5 ms of the first 30 ms over the first 300 ms
//   noise    0..1, spectral flatness inside the band the sound occupies:
//            near 0 tonal, about 0.5 and up noise
//   pitch    drums: MIDI note of the strongest partial from 30 to 150 ms
//            (what a tuned kick or tom sounds at); pitched patches: 0
// Drums are also measured in every variant of src/variants.ts.
// It also prints a coverage report: how many sounds each slot has per
// lineage, so thin corners of the library show.
//
//   npm run ear            rewrite src/descriptors.ts
//   npm run ear -- --check exit 1 if src/descriptors.ts is out of date (a test runs this)

import { readFileSync, writeFileSync } from 'node:fs';
import { Voice } from '../src/voice.ts';
import { compileScore } from '../src/score.ts';
import { PATCH_NAMES } from '../src/patches.ts';
import { CATALOGUE, ROLE_CATEGORIES } from '../src/library.ts';
import { TRAITS } from '../src/traits.ts';
import { VARIANTS, hasVariants, variantKnobs } from '../src/variants.ts';
import { resolveParams, setPatch } from '../src/schema.ts';
import { SR } from '../src/constants.ts';

const root = new URL('..', import.meta.url).pathname;
const N = 4096;
const HOLD = 0.5 * SR;
const MAX = 4 * SR;
const REF = { bass: 33, pad: 57 }; // MIDI; others 69
const EXTRA = { crash: 'ohat', fx: 'pad' }; // slots no role asks for

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k), h = i + k + len / 2;
        const xr = re[h] * c - im[h] * s, xi = re[h] * s + im[h] * c;
        re[h] = re[i + k] - xr; im[h] = im[i + k] - xi; re[i + k] += xr; im[i + k] += xi;
      }
    }
  }
}

/** Power spectrum of M[off..off+N) under a Hann window. */
function spectrum(M, off) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N && off + i < M.length; i++) re[i] = M[off + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  fft(re, im);
  const P = new Float64Array(N / 2);
  for (let k = 1; k < N / 2; k++) P[k] = re[k] * re[k] + im[k] * im[k];
  return P;
}

/** The role a slot plays in. */
function roleOf(slot) {
  if (EXTRA[slot]) return EXTRA[slot];
  return Object.keys(ROLE_CATEGORIES).find(r => ROLE_CATEGORIES[r][0] === slot)
    || Object.keys(ROLE_CATEGORIES).find(r => ROLE_CATEGORIES[r].includes(slot));
}

/** One note of patch `name` (in variant `v`, if given), rendered solo: [L, R]. */
function note(name, v) {
  const slot = CATALOGUE[name].category, role = roleOf(slot), drum = TRAITS[name].drum;
  const base = resolveParams({ seed: 'ear', arrange: 0, conduct: 0, drift: 0, tempoDrift: 0, mix: 'studio', space: 0, duck: 0, form: 'A',
    channels: [{ role, rhythm: 'four', density: 0, pan: 0.5, presence: 1, echo: 0 }] });
  const p = setPatch(base, 0, name);
  p.channels[0].pan = 0.5;
  p.channels[0].echo = 0;
  if (v) Object.assign(p.channels[0], variantKnobs(name, v));
  const sc = compileScore(p);
  const out = [];
  for (let step = 0; step < 64 && !out.length; step++) sc.events(step, out);
  if (!out.length) throw new Error(`${name}: no note`);
  const spec = { ...out[0].spec, velocity: 1, duck: 0, send: 0, arp: null, slide: 0, vibDepth: 0 };
  if (!drum) {
    spec.freq = 440 * 2 ** (((REF[role] ?? 69) - 69) / 12);
    spec.gate = HOLD;
  }
  const voice = new Voice(spec, 0, 0);
  const len = Math.min(MAX, voice.end);
  const L = new Float64Array(len), R = new Float64Array(len);
  voice.render(L, R, 0, len);
  return [L, R];
}

function measure(name, v) {
  const [L, R] = note(name, v);
  const n = L.length, M = new Float64Array(n);
  for (let i = 0; i < n; i++) M[i] = (L[i] + R[i]) / 2;
  // 5 ms RMS envelope
  const W = 240, env = [];
  for (let i = 0; i < n; i += W) {
    let a = 0;
    for (let j = i; j < Math.min(n, i + W); j++) a += M[j] * M[j];
    env.push(Math.sqrt(a / W));
  }
  const peak = Math.max(...env, 1e-12);
  const attack = env.findIndex(x => x >= 0.9 * peak) * 5;
  let last = 0;
  for (let k = 0; k < env.length; k++) if (env[k] > peak * 10 ** (-30 / 20)) last = k;
  const length = (last + 1) * 5;
  const head = env.slice(0, 6), body = env.slice(0, 60);
  const rms = Math.sqrt(body.reduce((a, x) => a + x * x, 0) / body.length) || 1e-12;
  const punch = 20 * Math.log10(Math.max(...head, 1e-12) / rms);
  // spectrum over the note, energy-weighted
  let cw = 0, ce = 0, flat = 0, fw = 0;
  for (let off = 0; off < Math.max(1, n - N / 2); off += N / 2) {
    const P = spectrum(M, off);
    let e = 0, c = 0, top = 0;
    for (let k = 1; k < N / 2; k++) { e += P[k]; c += P[k] * k * SR / N; if (P[k] > top) top = P[k]; }
    if (e <= 1e-12) continue;
    cw += c; ce += e;
    // flatness inside the band the sound occupies, so band-passed noise
    // still reads as noise: each bin against the mean of its neighbours
    // (17 bins either way), geometric over arithmetic mean of that ratio
    let run = 0, lg = 0, ar = 0, m = 0;
    for (let k = 1; k <= 17; k++) run += P[k];
    for (let k = 18; k < N / 2 - 17; k++) {
      run += P[k + 17] - P[k - 18];
      const local = run / 35;
      if (local <= top * 1e-4 || P[k] <= 0) continue;
      const r = P[k] / local;
      lg += Math.log(r); ar += r; m++;
    }
    if (m > 8) { flat += Math.exp(lg / m) / (ar / m) * e; fw += e; }
  }
  let pitch = 0;
  if (TRAITS[name].drum) {
    const off = Math.round(0.03 * SR), P = spectrum(M, off);
    let best = 1;
    for (let k = 2; k < N / 2; k++) if (P[k] > P[best]) best = k;
    pitch = 69 + 12 * Math.log2(Math.max(1, best * SR / N) / 440);
  }
  return {
    attack: Math.round(attack),
    length: Math.round(length),
    centroid: Math.round(ce ? cw / ce : 0),
    punch: Math.round(punch * 2) / 2,
    noise: +(fw ? flat / fw : 0).toFixed(2),
    pitch: Math.round(pitch * 2) / 2,
  };
}

const check = process.argv.includes('--check');
const table = {};
for (const name of PATCH_NAMES) {
  table[name] = measure(name);
  if (hasVariants(name)) for (const v of VARIANTS) if (variantKnobs(name, v)) table[`${name}:${v}`] = measure(name, v);
}

// coverage: sounds per slot and lineage
const slots = [...new Set(PATCH_NAMES.map(n => CATALOGUE[n].category))];
if (!check) console.log('coverage (sounds per slot by lineage)');
for (const s of check ? [] : slots) {
  const by = {};
  for (const n of PATCH_NAMES) if (CATALOGUE[n].category === s) by[TRAITS[n].lineage] = (by[TRAITS[n].lineage] || 0) + 1;
  console.log(`  ${s.padEnd(10)} ${Object.entries(by).map(([l, c]) => `${l} ${c}`).join(', ')}`);
}

const KEYS = ['attack', 'length', 'centroid', 'punch', 'noise', 'pitch'];
const rows = Object.entries(table).map(([n, d]) => `  '${n}': [${KEYS.map(k => d[k]).join(', ')}],`);
const text = `// What every patch does, measured one note at a time by the Ear. Generated
// by \`npm run ear\` (scripts/ear.js); do not edit by hand. Run it after
// adding or changing patches, or after a Machine change that moves sounds.
//
// [attack ms, length ms, centroid Hz, punch dB, noise 0..1, pitch]
// pitch: drums only, the MIDI note they sound at; 0 for pitched patches.
// Drums also have one row per variant (src/variants.ts), as 'name:variant'.

/** Measured descriptors of a patch. */
export type Descriptors = { attack: number; length: number; centroid: number; punch: number; noise: number; pitch: number };

const D: Record<string, number[]> = {
${rows.join('\n')}
};

/** Descriptors of a patch (or of a variant, with \`variant\`), or null if it was not measured. */
export function descriptorsOf(name: string, variant?: string): Descriptors | null {
  const d = D[variant ? \`\${name}:\${variant}\` : name];
  if (!d) return null;
  return { attack: d[0], length: d[1], centroid: d[2], punch: d[3], noise: d[4], pitch: d[5] };
}

/** Keys of every measurement: patch names and 'name:variant'. */
export const MEASURED = Object.keys(D);
`;
const file = `${root}src/descriptors.ts`;
if (check) {
  if (readFileSync(file, 'utf8') !== text) {
    console.error('src/descriptors.ts is out of date: run npm run ear');
    process.exit(1);
  }
} else {
  writeFileSync(file, text);
  console.log(`src/descriptors.ts: ${Object.keys(table).length} sounds`);
}

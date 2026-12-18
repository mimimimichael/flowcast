// Measure how every swappable sound behaves in each role, and write the
// table src/fit.ts that shuffle uses to avoid odd combinations.
//
// Each patch a role may swap to (its catalogue categories and what the kits
// put there) is rendered solo in that role, in a few reference genres with
// the arrangement off; melodic sounds at a few note lengths, since a slow
// pad sounds full on long chords and hardly at all on short stabs. The
// table keeps, per role and patch:
//   db   loudness (RMS dB), to level-match a swap to the sound it replaces
//   act  share of 50 ms windows that sound, to catch sounds that choke
//   lo   share of energy below 150 Hz, to catch low-mid mud
//   hi   share of energy above 5 kHz, to catch harsh sounds
//
//   npm run fit

import { writeFileSync } from 'node:fs';
import { Engine } from '../src/engine.ts';
import { compileScore } from '../src/score.ts';
import { PRESETS } from '../src/presets.ts';
import { KITS } from '../src/patches.ts';
import { ROLE_CATEGORIES, patchesIn } from '../src/library.ts';
import { resolveParams, setPatch } from '../src/schema.ts';
import { SR } from '../src/constants.ts';

const root = new URL('..', import.meta.url).pathname;
const CONTEXTS = ['deep house', 'trance', 'lo-fi hip hop', 'funk', 'c64'];
const SECONDS = 6;
const FIT_GATES = [0.5, 1, 2, 4, 8, 16];
const N = 4096;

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

function measure(p) {
  const sc = compileScore(p);
  const n0 = Math.round(sc.stepStart(64 * 16));
  const frames = SECONDS * SR;
  const e = new Engine(p);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1024) {
    const n = Math.min(1024, frames - i);
    e.render(L.subarray(i, i + n), R.subarray(i, i + n), n0 + i, n);
  }
  const M = new Float32Array(frames);
  let sum = 0;
  for (let i = 0; i < frames; i++) { M[i] = (L[i] + R[i]) / 2; sum += M[i] * M[i]; }
  const wins = [];
  for (let i = 0; i + 2400 <= frames; i += 2400) {
    let a = 0;
    for (let j = i; j < i + 2400; j++) a += M[j] * M[j];
    wins.push(a);
  }
  const top = Math.max(...wins, 1e-20);
  let all = 0, lo = 0, hi = 0;
  for (let off = 0; off + N < frames; off += N) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = M[off + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const f = k * SR / N, w = re[k] * re[k] + im[k] * im[k];
      all += w;
      if (f < 150) lo += w;
      if (f > 5000) hi += w;
    }
  }
  return {
    db: 10 * Math.log10(sum / frames + 1e-20),
    act: wins.filter(x => x > top * 1e-3).length / wins.length,
    lo: all ? lo / all : 0,
    hi: all ? hi / all : 0,
  };
}

const MELODIC = { bass: 1, lead: 1, arp: 1, pad: 1 };
const table = {};
for (const role in ROLE_CATEGORIES) {
  const names = new Set(ROLE_CATEGORIES[role].flatMap(c => patchesIn(c)));
  for (const k of KITS) if (k[role]) names.add(k[role]);
  const contexts = [];
  for (const name of CONTEXTS) {
    const g = PRESETS.find(q => q.name === name);
    const p = resolveParams(g);
    const ch = p.channels.findIndex(c => c.role === role);
    if (ch < 0) continue;
    const solo = { ...p, arrange: 0, conduct: 0, drift: 0, tempoDrift: 0, form: 'A' };
    solo.channels = p.channels.map((c, i) => ({ ...c, on: i === ch, presence: 1 }));
    contexts.push([solo, ch]);
  }
  // melodic sounds at each note length; drums once
  const gates = MELODIC[role] ? FIT_GATES : [0];
  table[role] = {};
  for (const name of [...names].sort()) {
    const db = [], act = [];
    let lo = 0, hi = 0;
    for (const gate of gates) {
      let d = 0, a = 0;
      for (const [solo, ch] of contexts) {
        const q = setPatch(solo, ch, name);
        if (gate) q.channels[ch].gate = gate;
        const r = measure(q);
        d += r.db / contexts.length;
        a += r.act / contexts.length;
        lo += r.lo / contexts.length / gates.length;
        hi += r.hi / contexts.length / gates.length;
      }
      db.push(Math.round(d * 2) / 2);
      act.push(+a.toFixed(2));
    }
    table[role][name] = [+lo.toFixed(2), +hi.toFixed(2), ...db, ...act];
  }
  console.log(role, Object.keys(table[role]).length, 'sounds in', contexts.length, 'genres');
}

const lines = Object.entries(table).map(([role, t]) =>
  `  ${role}: {\n${Object.entries(t).map(([n, v]) => `    '${n}': [${v.join(', ')}],`).join('\n')}\n  },`);
writeFileSync(`${root}src/fit.ts`, `// How each swappable sound behaves in each role. Generated by
// \`npm run fit\` (scripts/fit.js); do not edit by hand.
//
// Drums:   [lo, hi, db, act]
// Melodic: [lo, hi, db at each gate of FIT_GATES..., act at each gate...]
//   db   loudness, RMS dB, solo in the role
//   act  share of 50 ms windows that sound
//   lo   share of energy below 150 Hz
//   hi   share of energy above 5 kHz

/** Note lengths (rows) melodic sounds are measured at. */
export const FIT_GATES = [${FIT_GATES.join(', ')}];

export const FIT: Record<string, Record<string, number[]>> = {
${lines.join('\n')}
};
`);

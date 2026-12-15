// The score: a pure function from (params, step index) to note events.
//
// Nothing here keeps state between steps. Any step of the song, at any point
// in time, can be computed directly, which is what makes radio-style sync
// possible: a listener tuning in at 21:03:17 computes the same notes as one
// who has been listening since 20:00.
//
// This is the spike's composition layer: a handful of roles with simple
// generators, driven by knobs. It will be replaced by a tracker-like pattern
// structure later; the event format and the engine stay.

import { SR, STEPS_PER_BAR, WAVE_NAMES, FILTER_NAMES } from './constants.js';
import { hash, rand, randInt, seedOf } from './prng.js';
import { mtof, dsin, dcos, clamp, PI } from './math.js';

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  pentaMinor: [0, 3, 5, 7, 10],
  pentaMajor: [0, 2, 4, 7, 9],
};

// Chord roots as scale degrees, one chord per bar.
export const PROGRESSIONS = [
  [0, 5, 3, 4],
  [0, 3, 4, 0],
  [0, 6, 5, 6],
  [0, 2, 5, 4],
  [0, 0, 3, 3],
  [0, 5, 2, 6],
  [0, 3, 0, 4],
  [0, 4, 5, 3],
];

const VOICE_DEFAULTS = {
  on: true,
  level: 0.5, // 0..1
  pan: 0.5, // 0 left .. 1 right
  wave: 'pulse',
  octave: 4,
  note: 0, // fixed MIDI note for drums (0 = use role default)
  detune: 0, // cents
  density: 0.5, // 0..1, how many notes the generator places
  presence: 1, // 0..1, probability the channel plays in a given section
  gate: 1, // note length in steps (melodic roles)
  attack: 0.002, // seconds
  decay: 0.2,
  sustain: 0.5, // 0..1
  release: 0.1,
  filter: 'lp',
  cutoff: 2000, // Hz
  reso: 0.2, // 0..1
  envMod: 0, // octaves of cutoff sweep by the amp envelope
  pw: 0.5, // pulse width
  pwmDepth: 0, // 0..0.5
  pwmRate: 0.5, // Hz
  pitchAmt: 0, // semitones of pitch envelope
  pitchDecay: 0.05, // seconds
  crush: 0, // bits, 0 = off
  hold: 1, // sample-and-hold factor, 1 = off
  echo: 0, // number of echo repeats
  echoSteps: 3, // echo spacing in steps
  echoFeedback: 0.5, // gain per repeat
  echoSpread: 0.6, // ping-pong stereo width of the repeats
  echoDamp: 0.7, // cutoff factor per repeat
};

export const DEFAULT_PARAMS = {
  seed: 'flowcast',
  bpm: 124,
  key: 9, // pitch class, 9 = A
  scale: 'minor',
  swing: 0, // 0..0.75 of a step, delays odd 16ths
  sectionBars: 8,
  master: 0.9,
  channels: [
    { role: 'kick', wave: 'sine', level: 0.9, note: 33, pitchAmt: 36, pitchDecay: 0.035,
      decay: 0.25, sustain: 0, release: 0.05, filter: 'off', density: 0.3 },
    { role: 'snare', wave: 'noise', level: 0.35, note: 96, decay: 0.12, sustain: 0, release: 0.05,
      filter: 'bp', cutoff: 1800, reso: 0.3, density: 0.3, presence: 0.8, echo: 1, echoSteps: 3, echoFeedback: 0.3 },
    { role: 'hat', wave: 'noise', level: 0.18, note: 120, decay: 0.04, sustain: 0, release: 0.02,
      filter: 'hp', cutoff: 7000, reso: 0.1, density: 0.6, pan: 0.6 },
    { role: 'bass', wave: 'saw', octave: 2, level: 0.45, density: 0.55, gate: 1,
      decay: 0.18, sustain: 0.3, release: 0.06, cutoff: 260, reso: 0.55, envMod: 3.2 },
    { role: 'lead', wave: 'pulse', octave: 5, level: 0.18, density: 0.35, gate: 2, presence: 0.7,
      attack: 0.005, decay: 0.3, sustain: 0.4, release: 0.15, cutoff: 1800, reso: 0.3, envMod: 1.5,
      pw: 0.5, pwmDepth: 0.35, pwmRate: 3, pan: 0.42, echo: 3, echoSteps: 3, echoFeedback: 0.45 },
    { role: 'arp', wave: 'tri', octave: 4, level: 0.14, density: 0.7, gate: 1, presence: 0.6,
      decay: 0.12, sustain: 0.2, release: 0.08, filter: 'off', pan: 0.62, crush: 6 },
    { role: 'pad', wave: 'saw', octave: 3, level: 0.07, gate: 15, presence: 0.75, detune: 7,
      attack: 0.8, decay: 1, sustain: 0.8, release: 1.2, cutoff: 900, reso: 0.15, envMod: 0.8 },
  ],
};

function floorDiv(a, b) {
  return Math.floor(a / b);
}

function num(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function resolveChannel(c, i) {
  const r = { ...VOICE_DEFAULTS, ...c };
  for (const k of Object.keys(VOICE_DEFAULTS)) {
    if (typeof VOICE_DEFAULTS[k] === 'number') r[k] = num(r[k], VOICE_DEFAULTS[k]);
  }
  r.index = i;
  r.waveId = Math.max(0, WAVE_NAMES.indexOf(r.wave));
  r.filterId = Math.max(0, FILTER_NAMES.indexOf(r.filter));
  r.gate = clamp(r.gate, 0.05, 16);
  r.release = clamp(r.release, 0.001, 8);
  r.echo = clamp(Math.round(r.echo), 0, 8);
  r.echoSteps = clamp(Math.round(r.echoSteps), 1, 32);
  return r;
}

/** Fill in defaults and normalize a params object. */
export function resolveParams(p = {}) {
  const channels = (p.channels || DEFAULT_PARAMS.channels).map(resolveChannel);
  return {
    seed: p.seed ?? DEFAULT_PARAMS.seed,
    bpm: clamp(num(p.bpm, DEFAULT_PARAMS.bpm), 30, 300),
    key: ((Math.round(num(p.key, DEFAULT_PARAMS.key)) % 12) + 12) % 12,
    scale: SCALES[p.scale] ? p.scale : DEFAULT_PARAMS.scale,
    swing: clamp(num(p.swing, 0), 0, 0.75),
    sectionBars: clamp(Math.round(num(p.sectionBars, DEFAULT_PARAMS.sectionBars)), 1, 64),
    master: clamp(num(p.master, DEFAULT_PARAMS.master), 0, 2),
    channels,
  };
}

// Role generators: return notes for one channel at one step.
// Each pushes [degreeOrMidi, velocity, gateSteps, isMidi] tuples into `out`.
const ROLES = {
  kick(ctx, c, out) {
    const { i, last } = ctx;
    if (i % 4 === 0) out.push([c.note || 33, 1, 1, true]);
    else if (rand(ctx.seed, c.index, ctx.section, i, 1) < c.density * (last ? 0.6 : 0.2)) {
      out.push([c.note || 33, 0.7, 1, true]);
    }
  },
  snare(ctx, c, out) {
    const { i, last } = ctx;
    if (i === 4 || i === 12) out.push([c.note || 96, 1, 1, true]);
    else if (last && i >= 8 && rand(ctx.seed, c.index, ctx.section, i, 2) < c.density * 1.5) {
      out.push([c.note || 96, 0.4 + 0.04 * i, 1, true]);
    } else if (rand(ctx.seed, c.index, ctx.section, i, 1) < c.density * 0.12) {
      out.push([c.note || 96, 0.35, 1, true]);
    }
  },
  hat(ctx, c, out) {
    const { i } = ctx;
    const r = rand(ctx.seed, c.index, ctx.section, i, 1);
    const offbeat = i % 4 === 2;
    if (offbeat || r < c.density * (i % 2 ? 0.6 : 0.9)) {
      const v = offbeat ? 1 : 0.35 + 0.4 * rand(ctx.seed, c.index, ctx.bar, i, 2);
      const open = offbeat && rand(ctx.seed, c.index, ctx.section, i, 3) < 0.25;
      out.push([c.note || 120, v, open ? 3 : 1, true]);
    }
  },
  bass(ctx, c, out) {
    const { i } = ctx;
    const hit = i === 0 || rand(ctx.seed, c.index, ctx.section, i, 1) < c.density * (i % 2 ? 0.5 : 1);
    if (!hit) return;
    const r = randInt(ctx.seed, 8, c.index, ctx.section, i, 2);
    const deg = ctx.chord + (r === 0 ? 4 : 0) + (r === 1 ? ctx.scaleLen : 0);
    out.push([deg, i % 4 === 0 ? 1 : 0.75, c.gate, false]);
  },
  lead(ctx, c, out) {
    const { i } = ctx;
    // AABA-style phrase: motif bars repeat inside a section.
    const motif = [0, 1, 0, 1, 0, 1, 2, 3][ctx.barInSection % 8];
    if (rand(ctx.seed, c.index, ctx.section, motif * 16 + i, 1) >= c.density * (i % 2 ? 0.5 : 1)) return;
    const steps = [0, 2, 4, 1, 3, 2, 5, 7, -1, 4];
    const deg = ctx.chord + steps[randInt(ctx.seed, steps.length, c.index, ctx.section, motif * 16 + i, 2)];
    const gate = c.gate * (1 + randInt(ctx.seed, 2, c.index, ctx.section, motif * 16 + i, 3));
    out.push([deg, 0.7 + 0.3 * rand(ctx.seed, c.index, ctx.bar, i, 4), gate, false]);
  },
  arp(ctx, c, out) {
    const { i } = ctx;
    const every = c.density > 0.66 ? 1 : c.density > 0.33 ? 2 : 4;
    if (i % every) return;
    const tones = [0, 2, 4, ctx.scaleLen];
    const mode = randInt(ctx.seed, 3, c.index, ctx.section, 0, 1);
    const k = floorDiv(i, every);
    const n = tones.length;
    let idx;
    if (mode === 0) idx = k % n;
    else if (mode === 1) idx = n - 1 - (k % n);
    else { const m = k % (2 * n - 2); idx = m < n ? m : 2 * n - 2 - m; }
    out.push([ctx.chord + tones[idx], i % 4 === 0 ? 1 : 0.7, c.gate, false]);
  },
  pad(ctx, c, out) {
    if (ctx.i !== 0) return;
    for (const t of [0, 2, 4]) out.push([ctx.chord + t, 1, c.gate, false]);
  },
};

/**
 * Compile params into a score object with `events(step, out)`.
 * Events are pushed in a canonical order; the engine relies on that order.
 */
export function compileScore(params) {
  const p = resolveParams(params);
  const seed = seedOf(p.seed);
  const sps = Math.round(SR * 15 / p.bpm); // samples per 16th step (integer)
  const swingSamples = Math.round(p.swing * sps);
  const scale = SCALES[p.scale];
  const L = scale.length;
  const notes = [];

  const lookback = Math.max(...p.channels.map(c => Math.ceil(c.gate * sps) + Math.round(c.release * SR))) + sps;

  function degreeToMidi(deg, octave) {
    const o = floorDiv(deg, L);
    return 12 * (octave + 1) + p.key + scale[deg - o * L] + 12 * o;
  }

  function context(step) {
    const bar = floorDiv(step, STEPS_PER_BAR);
    const section = floorDiv(bar, p.sectionBars);
    const barInSection = bar - section * p.sectionBars;
    const prog = PROGRESSIONS[randInt(seed, PROGRESSIONS.length, -1, section, 0, 0)];
    return {
      seed,
      step,
      bar,
      i: step - bar * STEPS_PER_BAR,
      section,
      barInSection,
      last: barInSection === p.sectionBars - 1,
      chord: prog[bar % prog.length],
      scaleLen: L,
    };
  }

  function voiceSpec(c, note, vel, gateSteps, isMidi, echoIdx) {
    const midi = (isMidi ? note : degreeToMidi(note, c.octave)) + c.detune / 100;
    let pan = c.pan;
    if (echoIdx > 0) pan = echoIdx % 2 ? 0.5 + c.echoSpread / 2 : 0.5 - c.echoSpread / 2;
    const a = PI * 0.5 * clamp(pan, 0, 1);
    let damp = 1;
    for (let e = 0; e < echoIdx; e++) damp *= c.echoDamp;
    let fb = 1;
    for (let e = 0; e < echoIdx; e++) fb *= c.echoFeedback;
    return {
      wave: c.waveId,
      freq: mtof(midi),
      pitchAmt: c.pitchAmt,
      pitchDecay: c.pitchDecay,
      pw: c.pw,
      pwmDepth: c.pwmDepth,
      pwmRate: c.pwmRate,
      attack: c.attack,
      decay: c.decay,
      sustain: c.sustain,
      release: c.release,
      gate: Math.max(1, Math.round(gateSteps * sps)),
      filter: c.filterId,
      cutoff: c.cutoff * damp,
      reso: c.reso,
      envMod: c.envMod,
      crush: c.crush,
      hold: c.hold,
      velocity: vel * fb,
      gainL: c.level * dcos(a),
      gainR: c.level * dsin(a),
      noiseSeed: 0,
    };
  }

  /** Push all events that start in `step` into `out`, in canonical order. */
  function events(step, out) {
    const start = step * sps + (step & 1 ? swingSamples : 0);
    let order = 0;
    for (const c of p.channels) {
      if (!c.on) continue;
      for (let e = 0; e <= c.echo; e++) {
        const src = step - e * c.echoSteps;
        const ctx = context(src);
        if (c.presence < 1 && rand(seed, c.index, ctx.section, 0, 7) >= c.presence) continue;
        notes.length = 0;
        ROLES[c.role]?.(ctx, c, notes);
        for (let n = 0; n < notes.length; n++) {
          const [note, vel, gate, isMidi] = notes[n];
          const spec = voiceSpec(c, note, vel, gate, isMidi, e);
          spec.noiseSeed = hash(seed, c.index, src, n, 9);
          out.push({ start, order: order++, spec });
        }
      }
    }
  }

  return {
    params: p,
    seed,
    sps,
    lookback,
    stepAt: n => floorDiv(n, sps),
    stepStart: s => s * sps,
    events,
    context,
  };
}

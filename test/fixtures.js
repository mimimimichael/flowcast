// Params that switch on every tracker effect at once, to stress determinism.
import { DEFAULT_PARAMS } from '../src/schema.js';

export const TORTURE = {
  ...DEFAULT_PARAMS,
  seed: 'torture ✓',
  bpm: 137,
  swing: 0.33,
  ticks: 5,
  patternBars: 1,
  form: 'ABAC',
  sectionBars: 2,
  evolve: 1,
  variation: 0.6,
  chordBars: 1,
  density: 1.4,
  channels: DEFAULT_PARAMS.channels.map((c, i) => ({
    ...c,
    presence: 1,
    fill: 0.8,
    mono: i % 2 === 0,
    glide: 0.6,
    glideTime: 0.05 + 0.01 * i,
    arp: ['oct', 'chord', 'maj7', 'chord7', 'off', 'power', 'chord', 'dim'][i],
    arpDir: ['up', 'down', 'updown'][i % 3],
    arpSpeed: 1 + i,
    vibDepth: 0.3,
    vibRate: 4 + i,
    vibDelay: 0.03 * i,
    echo: i % 3,
  })),
};

// Every synthesis feature of the instrument layer at once: unison, sub,
// noise mix, drive, FM, the 24 dB filter, the metal oscillator, clap bursts,
// tempo-synced wobble, rhythm grids, kit and generated patches.
export const SYNTH = {
  seed: 'synth ✓',
  bpm: 141,
  swing: 0.21,
  kit: 'acid box',
  patternBars: 1,
  form: 'ABAC',
  sectionBars: 2,
  evolve: 1,
  variation: 0.5,
  density: 1.3,
  channels: [
    { role: 'kick', rhythm: 'breakKick', wave: 'sine', note: 33, pitchAmt: 40, pitchDecay: 0.03, decay: 0.3, sustain: 0, filter: 'off', drive: 0.8, level: 0.8 },
    { role: 'clap', rhythm: 'backbeat', wave: 'tri', note: 58, noise: 0.6, bursts: 4, decay: 0.2, sustain: 0, filter: 'hp', cutoff: 400, fill: 0.8 },
    { role: 'hat', rhythm: 'gallop', wave: 'metal', note: 62, noise: 0.5, decay: 0.05, sustain: 0, filter: 'hp', cutoff: 7000, density: 0.5 },
    { role: 'bass', octave: 2, mono: true, glide: 0.6, wave: 'saw', unison: 3, spread: 30, sub: 0.5, filter: 'lp24', cutoff: 200,
      reso: 0.9, envMod: 3, wobble: 4, wobbleSteps: 3, gate: 2, rhythm: 'rolling', level: 0.4 },
    { role: 'lead', octave: 5, wave: 'sine', fmAmt: 5, fmRatio: 3.5, vibDepth: 0.4, vibDelay: 0.05, arp: 'chord', arpSpeed: 2, pulses: 5, echo: 2, level: 0.2 },
    { role: 'pad', octave: 3, wave: 'pulse', unison: 7, spread: 50, pwmDepth: 0.3, noise: 0.2, attack: 0.1, release: 0.5, pulses: 2, gate: 4, echo: 1, level: 0.08 },
    { role: 'arp', patch: 'gen', patchSeed: 1234, pulses: 7, level: 0.1, crush: 6 },
    { role: 'perc', patch: 'kit', rhythm: 'clave', level: 0.2 },
  ],
};

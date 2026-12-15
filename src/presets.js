// Presets: named starting points in the knob space.
//
// A preset only lists the knobs it changes; everything else takes the knob's
// default from src/schema.js. Shareable parameter strings (src/share.js) are
// stored as a preset index plus the knobs that differ from it, so presets are
// append-only: changing or reordering one changes every string that refers
// to it. Until 1.0 the format may still break.

export const PRESETS = [
  {
    name: 'station',
    seed: 'flowcast',
    channels: [
      { role: 'kick', wave: 'sine', level: 0.9, note: 33, pitchAmt: 36, pitchDecay: 0.035,
        decay: 0.25, sustain: 0, release: 0.05, filter: 'off', pulses: 4, density: 0.04, fill: 0.15 },
      { role: 'snare', wave: 'noise', level: 0.35, note: 96, decay: 0.12, sustain: 0, release: 0.05,
        filter: 'bp', cutoff: 1800, reso: 0.3, pulses: 2, rotate: 4, density: 0.03, presence: 0.85, fill: 0.5,
        echo: 1, echoSteps: 3, echoFeedback: 0.3 },
      { role: 'hat', wave: 'noise', level: 0.16, note: 120, decay: 0.04, sustain: 0, release: 0.02,
        filter: 'hp', cutoff: 7000, reso: 0.1, pulses: 4, rotate: 2, density: 0.35, pan: 0.6 },
      { role: 'bass', wave: 'saw', octave: 2, level: 0.45, pulses: 3, steps: 8, density: 0.15, gate: 1,
        mono: true, glide: 0.25, glideTime: 0.06, leap: 0.35,
        decay: 0.18, sustain: 0.3, release: 0.06, cutoff: 260, reso: 0.55, envMod: 3.2 },
      { role: 'lead', wave: 'pulse', octave: 5, level: 0.17, pulses: 5, rotate: 2, density: 0.15, gate: 2,
        presence: 0.7, mono: true, glide: 0.3, glideTime: 0.08, range: 7, leap: 0.25,
        vibDepth: 0.25, vibRate: 5.5, vibDelay: 0.2,
        attack: 0.005, decay: 0.3, sustain: 0.4, release: 0.15, cutoff: 1800, reso: 0.3, envMod: 1.5,
        pw: 0.5, pwmDepth: 0.35, pwmRate: 3, pan: 0.42, echo: 3, echoSteps: 3, echoFeedback: 0.45 },
      { role: 'arp', wave: 'tri', octave: 4, level: 0.12, pulses: 8, density: 0.2, gate: 1, presence: 0.6,
        decay: 0.12, sustain: 0.2, release: 0.08, filter: 'off', pan: 0.62, crush: 6 },
      { role: 'pad', wave: 'pulse', octave: 4, level: 0.07, pulses: 2, rotate: 6, gate: 4, presence: 0.5,
        arp: 'chord', arpSpeed: 1, pw: 0.25, pwmDepth: 0.15, pwmRate: 0.7,
        decay: 0.4, sustain: 0.6, release: 0.2, cutoff: 2400, reso: 0.2, pan: 0.35 },
      { role: 'pad', wave: 'saw', octave: 3, level: 0.06, pulses: 1, gate: 15, presence: 0.75, detune: 7,
        attack: 0.8, decay: 1, sustain: 0.8, release: 1.2, cutoff: 900, reso: 0.15, envMod: 0.8 },
    ],
  },
];

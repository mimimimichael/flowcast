// Instruments: patches and kits.
//
// A patch is a named set of sound knobs (oscillator, envelopes, filter,
// lo-fi, drum pitch), like an instrument in a tracker. A kit bundles one
// patch per role. A channel picks its sound with the `patch` knob:
//
//   'custom'  the channel's own knob values (no patch)
//   'kit'     the patch the station's `kit` has for the channel's role
//   'gen'     a patch generated from `patchSeed` for the channel's role
//   <name>    a patch from the library below (mix and match)
//
// Patches sit under the channel's knobs: a knob the channel sets explicitly
// wins over the patch (see resolveParams in src/schema.ts).
//
// The library emulates the character of well-known drum machines and synths
// with the engine's own synthesis. Names are descriptive; the comments say
// what inspired each sound.
//
// Patch names, kit names and the generator are append-only: parameter
// strings refer to them by index, and 'gen' patches by generator output.

import { rand } from './prng.ts';

/** A named set of sound knob values. */
export type Patch = Record<string, number | string>;
/** A kit: one patch name per role, plus its name and what inspired it. */
export type Kit = { name: string; inspired: string; [role: string]: string };

/** Knobs that belong to the instrument (set by patches, reset when a patch loads). */
export const SOUND_KNOBS = [
  'note', 'detune', 'glideTime', 'vibDepth', 'vibRate', 'vibDelay', 'pitchAmt', 'pitchDecay',
  'wave', 'pw', 'pwmDepth', 'pwmRate', 'attack', 'decay', 'sustain', 'release',
  'filter', 'cutoff', 'reso', 'envMod', 'crush', 'hold',
  'unison', 'spread', 'sub', 'noise', 'drive', 'fmRatio', 'fmAmt', 'bursts', 'wobble', 'wobbleSteps', 'gain',
  'model', 'tone',
];

// Envelope shorthands: [attack, decay, sustain, release].
const env = (attack: number, decay: number, sustain: number, release: number) => ({ attack, decay, sustain, release });
const drum = (decay: number, release = 0.05) => env(0, decay, 0, release);

export const PATCHES: Record<string, Patch> = {
  // ---- kicks ------------------------------------------------------------
  // long sine boom with a slow pitch sweep (1980 analog drum machine)
  'boom kick': { wave: 'sine', note: 31, pitchAmt: 30, pitchDecay: 0.04, ...drum(0.7, 0.1), filter: 'off', drive: 0.15 },
  // short, overdriven thump with a fast sweep (its 1984 successor)
  'punch kick': { wave: 'sine', note: 34, pitchAmt: 40, pitchDecay: 0.025, ...drum(0.32), filter: 'off', drive: 0.45 },
  // pulse wave with pitch drop, 4-bit (C64 SID)
  'chip kick': { wave: 'pulse', note: 36, pitchAmt: 30, pitchDecay: 0.03, ...drum(0.18, 0.03), filter: 'lp', cutoff: 800, reso: 0, crush: 5 },
  // 8-bit sample played at a low rate (Amiga tracker)
  'tracker kick': { wave: 'sine', note: 33, pitchAmt: 32, pitchDecay: 0.035, ...drum(0.3), filter: 'off', hold: 3, crush: 8, drive: 0.2 },
  // distorted, resonant, gabber and industrial
  'hard kick': { wave: 'sine', note: 36, pitchAmt: 44, pitchDecay: 0.05, ...drum(0.45), filter: 'lp', cutoff: 3000, reso: 0.3, drive: 0.9 },
  'soft kick': { wave: 'tri', note: 33, pitchAmt: 24, pitchDecay: 0.03, ...drum(0.25), filter: 'lp', cutoff: 400, reso: 0 },
  'deep kick': { wave: 'sine', note: 29, pitchAmt: 24, pitchDecay: 0.06, ...drum(0.5, 0.08), filter: 'off' },
  'tight kick': { wave: 'sine', note: 36, pitchAmt: 36, pitchDecay: 0.02, ...drum(0.18, 0.03), filter: 'off', drive: 0.3 },
  'lofi kick': { wave: 'sine', note: 31, pitchAmt: 20, pitchDecay: 0.04, ...drum(0.3), filter: 'lp', cutoff: 300, reso: 0, hold: 4, crush: 7 },
  // triangle channel with a pitch drop (8-bit consoles)
  'tone kick': { wave: 'tri', note: 40, pitchAmt: 24, pitchDecay: 0.03, ...drum(0.15, 0.03), filter: 'off', crush: 4 },

  // ---- snares -----------------------------------------------------------
  // triangle tone plus noise, high-passed (1980 analog drum machine)
  'analog snare': { wave: 'tri', note: 55, noise: 0.55, pitchAmt: 5, pitchDecay: 0.02, ...drum(0.16), filter: 'hp', cutoff: 250, reso: 0 },
  // brighter, noisier, driven (its 1984 successor)
  'crack snare': { wave: 'tri', note: 58, noise: 0.7, pitchAmt: 7, pitchDecay: 0.015, ...drum(0.2), filter: 'hp', cutoff: 400, reso: 0.1, drive: 0.2 },
  'chip snare': { wave: 'noise', note: 100, ...drum(0.1, 0.04), filter: 'off', crush: 5 },
  'tracker snare': { wave: 'noise', note: 96, ...drum(0.18, 0.08), filter: 'bp', cutoff: 1600, reso: 0.3, hold: 3, crush: 8, gain: 1.8 },
  // 1980s gated reverb snare: a held burst that stops dead
  'gated snare': { wave: 'noise', note: 110, ...env(0, 0.08, 0.4, 0.03), filter: 'bp', cutoff: 1800, reso: 0.2, drive: 0.3 },
  'break snare': { wave: 'tri', note: 60, noise: 0.6, pitchAmt: 10, pitchDecay: 0.02, ...drum(0.14), filter: 'hp', cutoff: 500, reso: 0, drive: 0.5 },
  'lofi snare': { wave: 'noise', note: 90, ...drum(0.15), filter: 'lp', cutoff: 3000, reso: 0, hold: 4, crush: 6 },
  'white snare': { wave: 'noise', note: 105, ...drum(0.25), filter: 'bp', cutoff: 2000, reso: 0.15, drive: 0.4 },
  'rim shot': { wave: 'pulse', note: 76, noise: 0.2, ...drum(0.03, 0.01), filter: 'bp', cutoff: 1700, reso: 0.4, gain: 1.8 },
  'tone snare': { wave: 'noise', note: 84, ...drum(0.12, 0.03), filter: 'off', crush: 4 },

  // ---- claps (noise bursts) -----------------------------------------------
  'hand clap': { wave: 'noise', note: 110, bursts: 3, ...drum(0.22), filter: 'bp', cutoff: 1200, reso: 0.35 },
  'big clap': { wave: 'noise', note: 110, bursts: 4, ...drum(0.4), filter: 'bp', cutoff: 1000, reso: 0.3, drive: 0.3 },
  'chip clap': { wave: 'noise', note: 104, bursts: 2, ...drum(0.12, 0.03), filter: 'off', crush: 5 },
  'snap': { wave: 'noise', note: 116, bursts: 2, ...drum(0.1, 0.03), filter: 'hp', cutoff: 2000, reso: 0.2, gain: 1.8 },

  // ---- hats and cymbals -----------------------------------------------------
  // six detuned square waves, high-passed (1980 analog drum machine)
  'metal hat': { wave: 'metal', note: 56, ...drum(0.05, 0.02), filter: 'hp', cutoff: 7500, reso: 0.1 },
  'metal open': { wave: 'metal', note: 56, ...drum(0.35, 0.05), filter: 'hp', cutoff: 7000, reso: 0.1 },
  // metal plus noise, brighter (1984 hybrid drum machine)
  'bright hat': { wave: 'metal', note: 62, noise: 0.5, ...drum(0.04, 0.02), filter: 'hp', cutoff: 8000, reso: 0.1 },
  'bright open': { wave: 'metal', note: 62, noise: 0.5, ...drum(0.3, 0.05), filter: 'hp', cutoff: 7500, reso: 0.1 },
  'noise hat': { wave: 'noise', note: 124, ...drum(0.04, 0.02), filter: 'hp', cutoff: 9000, reso: 0.1 },
  'chip hat': { wave: 'noise', note: 127, ...drum(0.025, 0.01), filter: 'hp', cutoff: 6000, reso: 0, crush: 4 },
  'tracker hat': { wave: 'noise', note: 120, ...drum(0.04, 0.03), filter: 'hp', cutoff: 6000, reso: 0, hold: 2 },
  'tracker open': { wave: 'noise', note: 120, ...drum(0.25, 0.05), filter: 'hp', cutoff: 5000, reso: 0, hold: 2, crush: 8 },
  'shaker': { wave: 'noise', note: 127, ...env(0.015, 0.06, 0, 0.03), filter: 'bp', cutoff: 7000, reso: 0.2 },
  'ride': { wave: 'metal', note: 68, ...drum(0.9, 0.2), filter: 'hp', cutoff: 5000, reso: 0.3 },
  'soft hat': { wave: 'noise', note: 118, ...drum(0.03, 0.02), filter: 'bp', cutoff: 5000, reso: 0.1, hold: 3 },

  // ---- percussion -----------------------------------------------------------
  'cowbell': { wave: 'pulse', note: 74, ...drum(0.12, 0.04), filter: 'bp', cutoff: 800, reso: 0.4 },
  'conga': { wave: 'sine', note: 62, pitchAmt: 5, pitchDecay: 0.02, ...drum(0.18), filter: 'off' },
  'tom': { wave: 'sine', note: 48, pitchAmt: 10, pitchDecay: 0.08, ...drum(0.3), filter: 'off' },
  'clave': { wave: 'sine', note: 93, ...drum(0.04, 0.02), filter: 'off' },
  'zap': { wave: 'pulse', note: 60, pitchAmt: 36, pitchDecay: 0.06, ...drum(0.12), filter: 'off' },
  'blip': { wave: 'pulse', note: 84, pitchAmt: 12, pitchDecay: 0.02, ...drum(0.05, 0.02), filter: 'off', crush: 4 },
  'metal perc': { wave: 'metal', note: 50, ...drum(0.2), filter: 'bp', cutoff: 1500, reso: 0.6, drive: 0.6 },

  // ---- basses -----------------------------------------------------------
  // resonant 24 dB sweep, slides, overdrive (1981 bass line box)
  'acid bass': { wave: 'saw', ...env(0.002, 0.18, 0.15, 0.04), filter: 'lp24', cutoff: 280, reso: 0.82, envMod: 4.2, drive: 0.35, glideTime: 0.055, gain: 1.55 },
  'acid square': { wave: 'pulse', ...env(0.002, 0.18, 0.15, 0.04), filter: 'lp24', cutoff: 240, reso: 0.8, envMod: 4.2, drive: 0.35, glideTime: 0.055, gain: 0.85 },
  // tuned long kick as bass
  'boom bass': { wave: 'sine', pitchAmt: 3, pitchDecay: 0.03, ...env(0.002, 1.2, 0.5, 0.15), filter: 'off', drive: 0.3, glideTime: 0.1, gain: 0.6 },
  // two saws and a sub into a 24 dB ladder (classic American mono synth)
  'ladder bass': { wave: 'saw', unison: 2, spread: 8, sub: 0.4, ...env(0.002, 0.25, 0.4, 0.08), filter: 'lp24', cutoff: 220, reso: 0.35, envMod: 2.6, drive: 0.25 },
  'reese bass': { wave: 'saw', unison: 3, spread: 28, ...env(0.005, 0.6, 0.8, 0.1), filter: 'lp24', cutoff: 500, reso: 0.15, envMod: 0.5, drive: 0.2, gain: 0.8 },
  'wobble bass': { wave: 'saw', unison: 2, spread: 12, sub: 0.5, ...env(0.002, 0.4, 0.9, 0.05), filter: 'lp24', cutoff: 120, reso: 0.55, wobble: 5, wobbleSteps: 4, drive: 0.6, gain: 0.55 },
  // pulse with PWM through the multimode filter (C64 SID)
  'pulse bass': { wave: 'pulse', pw: 0.3, pwmDepth: 0.15, pwmRate: 1.5, ...env(0.002, 0.15, 0.4, 0.04), filter: 'lp', cutoff: 900, reso: 0.4, envMod: 2, gain: 0.95 },
  'tracker bass': { wave: 'saw', ...env(0.002, 0.35, 0.5, 0.1), filter: 'lp', cutoff: 600, reso: 0.1, hold: 2, crush: 8, gain: 1.45 },
  // two-operator FM (1983 digital FM synth)
  'fm bass': { wave: 'sine', fmRatio: 1, fmAmt: 3, ...env(0.002, 0.3, 0.3, 0.06), filter: 'off', gain: 1.5 },
  'sub bass': { wave: 'sine', ...env(0.005, 0.5, 0.8, 0.08), filter: 'off', gain: 0.75 },
  // pulse plus sub oscillator, chorus (1982 analog polysynth)
  'poly bass': { wave: 'pulse', sub: 0.5, unison: 2, spread: 6, ...env(0.002, 0.2, 0.5, 0.06), filter: 'lp24', cutoff: 400, reso: 0.2, envMod: 1.8, gain: 0.9 },
  'ebm bass': { wave: 'saw', ...env(0.002, 0.1, 0, 0.03), filter: 'lp', cutoff: 500, reso: 0.45, envMod: 2.5, drive: 0.4, gain: 2.45 },
  // 4-bit triangle (8-bit console)
  'chip bass': { wave: 'tri', ...env(0.002, 0.2, 0.8, 0.02), filter: 'off', crush: 4 },
  // 4-bit wave channel (handheld console)
  'wave bass': { wave: 'saw', ...env(0.002, 0.3, 0.6, 0.02), filter: 'off', crush: 4, hold: 3, gain: 1.15 },
  'disco bass': { wave: 'saw', sub: 0.2, ...env(0.002, 0.15, 0.3, 0.05), filter: 'lp', cutoff: 700, reso: 0.3, envMod: 2, gain: 1.9 },
  'dub bass': { wave: 'tri', ...env(0.01, 0.8, 0.7, 0.15), filter: 'lp', cutoff: 300, reso: 0, drive: 0.15, gain: 0.75 },
  'psy bass': { wave: 'saw', ...env(0.002, 0.07, 0, 0.02), filter: 'lp24', cutoff: 260, reso: 0.3, envMod: 3.5, drive: 0.2, gain: 2.5 },

  // ---- leads ------------------------------------------------------------
  'sid lead': { wave: 'pulse', pw: 0.4, pwmDepth: 0.3, pwmRate: 2, vibDepth: 0.3, vibRate: 6.5, vibDelay: 0.15, ...env(0.003, 0.2, 0.6, 0.08), filter: 'off', glideTime: 0.04, gain: 0.7 },
  // three saws into a ladder filter, vibrato and glide (classic American mono synth)
  'mono lead': { wave: 'saw', unison: 3, spread: 9, vibDepth: 0.15, vibRate: 5, vibDelay: 0.3, ...env(0.005, 0.4, 0.6, 0.15), filter: 'lp24', cutoff: 900, reso: 0.3, envMod: 2.2, drive: 0.2, glideTime: 0.08, gain: 0.9 },
  // seven detuned saws (late-1990s virtual analog)
  'supersaw': { wave: 'saw', unison: 7, spread: 35, ...env(0.005, 0.5, 0.7, 0.3), filter: 'lp', cutoff: 6000, reso: 0.1, gain: 1.05 },
  'square lead': { wave: 'pulse', pw: 0.25, vibDepth: 0.2, vibRate: 6, vibDelay: 0.2, ...env(0.002, 0.15, 0.7, 0.03), filter: 'off', crush: 4, gain: 0.6 },
  'duty lead': { wave: 'pulse', pw: 0.12, vibDepth: 0.15, vibRate: 5, vibDelay: 0.25, ...env(0.002, 0.2, 0.6, 0.03), filter: 'off', crush: 4, gain: 0.7 },
  'tracker lead': { wave: 'saw', vibDepth: 0.2, vibRate: 5, vibDelay: 0.25, ...env(0.01, 0.5, 0.5, 0.25), filter: 'lp', cutoff: 2500, reso: 0.15, hold: 2, crush: 8, gain: 1.5 },
  'fm bell': { wave: 'sine', fmRatio: 3.5, fmAmt: 4, ...env(0.002, 1.2, 0, 0.8), filter: 'off' },
  // electric piano: struck tine, magnetic pickup (1970s suitcase piano)
  'e-piano': { wave: 'tine', model: 0, tone: 0.45, ...env(0.001, 2.5, 0.25, 0.35), filter: 'off', gain: 0.87 },
  // detuned saws bending up into the note (early-1990s rave)
  'hoover': { wave: 'saw', unison: 5, spread: 45, pitchAmt: -12, pitchDecay: 0.12, vibDepth: 0.3, vibRate: 5, ...env(0.01, 0.6, 0.7, 0.2), filter: 'lp', cutoff: 4000, reso: 0.1, gain: 1.1 },
  'rave stab': { wave: 'pulse', pw: 0.45, unison: 2, spread: 10, ...env(0.002, 0.18, 0, 0.1), filter: 'lp', cutoff: 2200, reso: 0.25, envMod: 1.5, gain: 1.9 },
  'synth brass': { wave: 'saw', unison: 2, spread: 10, ...env(0.04, 0.5, 0.6, 0.25), filter: 'lp24', cutoff: 500, reso: 0.15, envMod: 2.5, gain: 1.75 },
  'whistle': { wave: 'sine', vibDepth: 0.15, vibRate: 5, vibDelay: 0.2, ...env(0.04, 0.6, 0.6, 0.4), filter: 'off', gain: 0.8 },
  'acid lead': { wave: 'saw', ...env(0.002, 0.2, 0.2, 0.06), filter: 'lp24', cutoff: 600, reso: 0.7, envMod: 3, drive: 0.3, glideTime: 0.05, gain: 1.5 },
  // pulse with slow PWM and chorus (1982 analog polysynth)
  'poly lead': { wave: 'pulse', pw: 0.4, pwmDepth: 0.15, pwmRate: 0.8, unison: 2, spread: 7, ...env(0.005, 0.4, 0.6, 0.2), filter: 'lp24', cutoff: 2000, reso: 0.15, envMod: 1, gain: 0.7 },

  // ---- arps and plucks ------------------------------------------------------
  'pluck': { wave: 'saw', ...env(0.001, 0.15, 0, 0.1), filter: 'lp', cutoff: 500, reso: 0.3, envMod: 3, gain: 2.15 },
  'chip arp': { wave: 'pulse', pw: 0.25, ...env(0.001, 0.1, 0.3, 0.03), filter: 'off', crush: 5, gain: 0.7 },
  'bell arp': { wave: 'sine', fmRatio: 3, fmAmt: 2, ...env(0.001, 0.4, 0, 0.3), filter: 'off', gain: 0.9 },
  'glass arp': { wave: 'sine', fmRatio: 2, fmAmt: 0.8, ...env(0.001, 0.3, 0, 0.3), filter: 'off', gain: 0.9 },
  'poly arp': { wave: 'pulse', pw: 0.35, unison: 2, spread: 8, ...env(0.001, 0.15, 0.1, 0.1), filter: 'lp', cutoff: 1800, reso: 0.2, envMod: 1.5, gain: 1.1 },
  'tracker arp': { wave: 'tri', ...env(0.002, 0.2, 0.2, 0.15), filter: 'off', crush: 6, hold: 4, gain: 1.2 },
  'marimba': { wave: 'sine', fmRatio: 4, fmAmt: 1.2, ...env(0.001, 0.25, 0, 0.2), filter: 'off', gain: 1.15 },

  // ---- pads -------------------------------------------------------------
  // three detuned saws, slow attack (1970s string ensemble)
  'string machine': { wave: 'saw', unison: 3, spread: 14, ...env(0.6, 1, 0.8, 1.2), filter: 'lp', cutoff: 2500, reso: 0.1, gain: 0.65 },
  'poly pad': { wave: 'pulse', pw: 0.4, pwmDepth: 0.2, pwmRate: 0.6, unison: 2, spread: 8, ...env(0.4, 1, 0.7, 1), filter: 'lp', cutoff: 1400, reso: 0.15, gain: 0.4 },
  'warm pad': { wave: 'tri', unison: 3, spread: 10, ...env(1, 1.5, 0.8, 2), filter: 'lp', cutoff: 1200, reso: 0.1 },
  'glass pad': { wave: 'sine', fmRatio: 2, fmAmt: 1, ...env(0.8, 2, 0.6, 2), filter: 'off', gain: 0.45 },
  // short filtered chord, meant for long echoes (dub techno)
  'dub chord': { wave: 'saw', unison: 2, spread: 6, ...env(0.002, 0.25, 0, 0.15), filter: 'lp', cutoff: 500, reso: 0.35, envMod: 1.6, gain: 2.5 },
  // FM organ (early-1990s house)
  'organ': { wave: 'sine', fmRatio: 2, fmAmt: 1.2, ...env(0.002, 0.1, 1, 0.05), filter: 'off', gain: 0.5 },
  'choir': { wave: 'saw', unison: 4, spread: 12, ...env(0.5, 1, 0.8, 1), filter: 'bp', cutoff: 800, reso: 0.35, gain: 1.05 },
  'chip pad': { wave: 'pulse', pwmDepth: 0.2, pwmRate: 1, ...env(0.002, 0.3, 0.6, 0.05), filter: 'off', crush: 5, gain: 0.4 },
  'tracker pad': { wave: 'saw', ...env(1.2, 1.5, 0.8, 2), filter: 'lp', cutoff: 800, reso: 0.2, envMod: 0.6, hold: 2, gain: 1.2 },
  'drone': { wave: 'saw', unison: 3, spread: 20, ...env(2, 3, 0.9, 3), filter: 'lp24', cutoff: 300, reso: 0.4, wobble: 1.5, wobbleSteps: 64, gain: 2.5 },

  // ===== appended in format 9: physical, modal, drawbar and formant engines =====
  // `model` picks the modal body or the drawbar registration, `tone` is pick
  // or mallet hardness, organ percussion or the vowel.

  // ---- plucked strings (Karplus-Strong) -------------------------------------
  'nylon guitar': { wave: 'pluck', model: 1, tone: 0.35, ...env(0, 2.5, 1, 0.15), filter: 'lp', cutoff: 3200, reso: 0, gain: 1.51 },
  'steel guitar': { wave: 'pluck', model: 1, tone: 0.75, ...env(0, 3, 1, 0.2), filter: 'off', gain: 1.53 },
  'muted guitar': { wave: 'pluck', tone: 0.55, ...env(0, 0.22, 1, 0.04), filter: 'lp', cutoff: 2500, reso: 0.1, gain: 4 },
  'harp': { wave: 'pluck', tone: 0.45, ...env(0, 4, 1, 0.8), filter: 'off', gain: 1.2 },
  'koto': { wave: 'pluck', tone: 0.85, ...env(0, 1.8, 1, 0.3), filter: 'bp', cutoff: 1800, reso: 0.15, gain: 3.8 },
  'pizzicato': { wave: 'pluck', tone: 0.4, ...env(0, 0.35, 1, 0.08), filter: 'lp', cutoff: 2800, reso: 0, gain: 2.96 },
  'banjo': { wave: 'pluck', model: 2, tone: 0.95, ...env(0, 0.9, 1, 0.1), filter: 'hp', cutoff: 300, reso: 0.2, gain: 2.07 },
  'clav': { wave: 'pluck', tone: 0.9, ...env(0, 0.5, 1, 0.03), filter: 'bp', cutoff: 1400, reso: 0.35, drive: 0.35, gain: 1.28 },
  'sitar': { wave: 'pluck', tone: 0.92, ...env(0, 3, 1, 0.3), filter: 'off', drive: 0.55, gain: 0.46 },
  'dulcimer': { wave: 'pluck', tone: 0.8, unison: 1, ...env(0, 2.5, 1, 0.4), filter: 'off', detune: 4, gain: 1.52 },
  'upright bass': { wave: 'pluck', model: 3, tone: 0.2, ...env(0, 1.2, 1, 0.08), filter: 'lp', cutoff: 900, reso: 0.1, glideTime: 0.06, gain: 2.94 },
  'pluck bass': { wave: 'pluck', tone: 0.5, ...env(0, 0.5, 1, 0.05), filter: 'lp', cutoff: 1400, reso: 0.25, drive: 0.3, gain: 1.48 },
  'fretless bass': { wave: 'pluck', model: 3, tone: 0.3, ...env(0, 2, 1, 0.1), filter: 'lp', cutoff: 1100, reso: 0.2, gain: 2.56 },

  // ---- mallets and bells (modal) -----------------------------------------------
  'marimba bar': { wave: 'modal', model: 0, tone: 0.45, ...env(0, 0.9, 1, 0.1), filter: 'off', gain: 0.63 },
  'vibraphone': { wave: 'modal', model: 1, tone: 0.6, ...env(0, 2.5, 1, 0.3), filter: 'off', vibDepth: 0.05, vibRate: 5.5, gain: 0.46 },
  'glockenspiel': { wave: 'modal', model: 2, tone: 0.8, ...env(0, 1.6, 1, 0.4), filter: 'off', gain: 0.49 },
  'xylophone': { wave: 'modal', model: 3, tone: 0.85, ...env(0, 0.5, 1, 0.08), filter: 'off', gain: 0.81 },
  'church bell': { wave: 'modal', model: 4, tone: 0.9, ...env(0, 4, 1, 1.5), filter: 'off', gain: 0.44 },
  'tubular bell': { wave: 'modal', model: 5, tone: 0.7, ...env(0, 3.5, 1, 1), filter: 'off', gain: 0.39 },
  'kalimba': { wave: 'modal', model: 6, tone: 0.6, ...env(0, 1, 1, 0.2), filter: 'off', gain: 0.61 },
  'steel drum': { wave: 'modal', model: 7, tone: 0.7, ...env(0, 1.2, 1, 0.2), filter: 'off', gain: 0.55 },
  'music box': { wave: 'modal', model: 2, tone: 1, ...env(0, 1.2, 1, 0.5), filter: 'hp', cutoff: 400, reso: 0, gain: 0.75 },
  'glass harp': { wave: 'modal', model: 10, tone: 0.5, ...env(0.15, 3, 1, 1.5), filter: 'off', gain: 0.72 },
  'gamelan': { wave: 'modal', model: 11, tone: 0.7, ...env(0, 2.5, 1, 0.8), filter: 'off', gain: 0.41 },
  'toy piano': { wave: 'modal', model: 3, tone: 1, ...env(0, 0.7, 1, 0.1), filter: 'off', detune: 12, gain: 0.72 },

  // ---- tuned percussion (modal membranes, bars and plates) ----------------------
  'low tom': { wave: 'modal', model: 8, note: 43, pitchAmt: 4, pitchDecay: 0.08, tone: 0.4, ...drum(0.6, 0.1), filter: 'off', gain: 0.77 },
  'mid tom': { wave: 'modal', model: 8, note: 48, pitchAmt: 4, pitchDecay: 0.07, tone: 0.45, ...drum(0.5, 0.1), filter: 'off', gain: 0.84 },
  'high tom': { wave: 'modal', model: 8, note: 53, pitchAmt: 4, pitchDecay: 0.06, tone: 0.5, ...drum(0.4, 0.08), filter: 'off', gain: 0.94 },
  'conga hi': { wave: 'modal', model: 8, note: 64, pitchAmt: 2, pitchDecay: 0.02, tone: 0.6, ...drum(0.3), filter: 'off', gain: 1.08 },
  'conga low': { wave: 'modal', model: 8, note: 57, pitchAmt: 2, pitchDecay: 0.02, tone: 0.55, ...drum(0.35), filter: 'off', gain: 1 },
  'bongo': { wave: 'modal', model: 8, note: 72, pitchAmt: 3, pitchDecay: 0.015, tone: 0.7, ...drum(0.15, 0.03), filter: 'off', gain: 1.51 },
  'timpani': { wave: 'modal', model: 8, note: 38, pitchAmt: 1, pitchDecay: 0.2, tone: 0.3, ...drum(1.6, 0.4), filter: 'off', gain: 0.48 },
  'tabla': { wave: 'modal', model: 8, note: 62, pitchAmt: -3, pitchDecay: 0.12, tone: 0.85, ...drum(0.45), filter: 'off', gain: 0.85 },
  'wood block': { wave: 'modal', model: 9, note: 79, tone: 0.9, ...drum(0.12, 0.02), filter: 'off', gain: 1.65 },
  'agogo': { wave: 'modal', model: 11, note: 81, tone: 0.8, ...drum(0.3), filter: 'off', gain: 1.07 },
  'ride bell': { wave: 'modal', model: 11, note: 86, tone: 1, ...drum(1.2, 0.3), filter: 'hp', cutoff: 1500, reso: 0, gain: 1.27 },
  'crash': { wave: 'metal', note: 60, noise: 0.6, ...drum(1.6, 0.4), filter: 'hp', cutoff: 4500, reso: 0.1, gain: 0.88 },
  'tambourine': { wave: 'noise', note: 126, bursts: 2, ...drum(0.14, 0.04), filter: 'hp', cutoff: 6000, reso: 0.2, gain: 4 },

  // ---- keys (drawbar organ, FM pianos) ------------------------------------------
  'tonewheel jazz': { wave: 'organ', model: 0, tone: 0.6, ...env(0.004, 0.1, 1, 0.06), filter: 'off', vibDepth: 0.08, vibRate: 6.5, gain: 0.37 },
  'tonewheel full': { wave: 'organ', model: 1, tone: 0, ...env(0.004, 0.1, 1, 0.06), filter: 'off', vibDepth: 0.1, vibRate: 6.8, drive: 0.25, gain: 0.39 },
  'gospel organ': { wave: 'organ', model: 2, tone: 0.5, ...env(0.004, 0.1, 1, 0.08), filter: 'off', vibDepth: 0.1, vibRate: 6, gain: 0.41 },
  'ballad organ': { wave: 'organ', model: 3, tone: 0, ...env(0.01, 0.1, 1, 0.15), filter: 'off', vibDepth: 0.06, vibRate: 1.2, gain: 0.37 },
  'church organ': { wave: 'organ', model: 6, tone: 0, ...env(0.05, 0.1, 1, 0.5), filter: 'off', gain: 0.53 },
  'combo organ': { wave: 'organ', model: 7, tone: 0, ...env(0.003, 0.1, 1, 0.04), filter: 'lp', cutoff: 3500, reso: 0.1, vibDepth: 0.12, vibRate: 7, gain: 0.41 },
  'flute organ': { wave: 'organ', model: 4, tone: 0.3, ...env(0.01, 0.1, 1, 0.1), filter: 'off', gain: 0.4 },
  'wurli': { wave: 'tine', model: 1, tone: 0.55, ...env(0.001, 1.6, 0.2, 0.3), filter: 'off', gain: 0.52 },
  'dx tine': { wave: 'tine', model: 2, tone: 0.5, ...env(0.001, 1.4, 0.2, 0.4), filter: 'off', gain: 0.53 },
  'bell piano': { wave: 'sine', fmRatio: 3.5, fmAmt: 1.2, ...env(0.001, 1.5, 0.1, 0.6), filter: 'off', gain: 0.49 },

  // ---- ensembles and voices -------------------------------------------------------
  'string ensemble': { wave: 'bowed', model: 2, tone: 0.45, ...env(0.3, 1, 0.85, 0.8), filter: 'off', vibDepth: 0.08, vibRate: 5.2, vibDelay: 0.35, gain: 0.37 },
  'synth strings': { wave: 'pulse', pw: 0.3, pwmDepth: 0.2, pwmRate: 0.8, unison: 4, spread: 14, ...env(0.25, 1, 0.8, 0.7), filter: 'lp', cutoff: 2600, reso: 0.1, gain: 0.25 },
  'brass section': { wave: 'brass', model: 2, tone: 0.55, ...env(0.04, 0.4, 0.8, 0.2), filter: 'off', vibDepth: 0.05, vibRate: 5, vibDelay: 0.3, gain: 0.35 },
  'horn stab': { wave: 'brass', model: 2, tone: 0.8, ...env(0.01, 0.25, 0.3, 0.1), filter: 'off', gain: 0.56 },
  'choir aah': { wave: 'voice', model: 1, ...env(0.4, 1, 0.9, 1), filter: 'formant', tone: 0, reso: 0.4, vibDepth: 0.08, vibRate: 5, gain: 0.86 },
  'choir ooh': { wave: 'voice', model: 1, ...env(0.5, 1, 0.9, 1.2), filter: 'formant', tone: 1, reso: 0.5, vibDepth: 0.08, vibRate: 4.5, gain: 0.28 },
  'vox lead': { wave: 'voice', model: 0, ...env(0.02, 0.4, 0.8, 0.2), filter: 'formant', tone: 0.25, reso: 0.5, wobble: 3, wobbleSteps: 16, vibDepth: 0.2, vibRate: 5.5, vibDelay: 0.15, gain: 2.55 },
  'talk bass': { wave: 'saw', sub: 0.3, ...env(0.002, 0.3, 0.6, 0.06), filter: 'formant', tone: 0.6, reso: 0.6, wobble: 6, wobbleSteps: 4, envMod: 2, gain: 3.65 },

  // ---- winds and leads ------------------------------------------------------------
  'flute': { wave: 'blown', model: 0, tone: 0.4, ...env(0.05, 0.5, 0.85, 0.15), filter: 'off', vibDepth: 0.15, vibRate: 5, vibDelay: 0.25, gain: 0.84 },
  'ocarina': { wave: 'blown', model: 2, tone: 0.3, ...env(0.03, 0.3, 0.8, 0.12), filter: 'off', vibDepth: 0.1, vibRate: 5.5, vibDelay: 0.2, gain: 0.67 },
  'reed lead': { wave: 'blown', model: 1, tone: 0.6, ...env(0.02, 0.4, 0.8, 0.15), filter: 'lp', cutoff: 3500, reso: 0.1, drive: 0.2, vibDepth: 0.12, vibRate: 5.2, vibDelay: 0.2, gain: 0.4 },
  'slap bass': { wave: 'sine', fmRatio: 1, fmAmt: 4, ...env(0.001, 0.3, 0.2, 0.06), filter: 'off', drive: 0.3, gain: 1.15 },
  'organ bass': { wave: 'organ', model: 4, tone: 0.4, ...env(0.004, 0.1, 1, 0.05), filter: 'lp', cutoff: 1200, reso: 0, gain: 0.68 },

  // ---- textures --------------------------------------------------------------------
  'wind': { wave: 'noise', note: 110, ...env(1, 1, 1, 2), filter: 'lp', cutoff: 900, reso: 0.7, wobble: 3, wobbleSteps: 32, gain: 0.56 },
  'crystal pad': { wave: 'modal', model: 10, tone: 0.7, ...env(0.6, 4, 1, 2), filter: 'off', gain: 2.46 },
  'sweep pad': { wave: 'saw', unison: 3, spread: 16, ...env(0.8, 2, 0.8, 2), filter: 'lp24', cutoff: 500, reso: 0.45, wobble: 2.5, wobbleSteps: 64, gain: 0.73 },

  // ===== appended with the tine and blown engines =====
  'clarinet': { wave: 'blown', model: 1, tone: 0.3, ...env(0.04, 0.5, 0.85, 0.15), filter: 'lp', cutoff: 2800, reso: 0, vibDepth: 0.06, vibRate: 5, vibDelay: 0.3, gain: 0.8 },
  'pan pipe': { wave: 'blown', model: 2, tone: 0.5, ...env(0.03, 0.4, 0.8, 0.2), filter: 'off', vibDepth: 0.08, vibRate: 5.5, vibDelay: 0.25, gain: 0.65 },
  'violin': { wave: 'bowed', model: 0, tone: 0.55, ...env(0.08, 1, 0.9, 0.3), filter: 'off', vibDepth: 0.15, vibRate: 5.5, vibDelay: 0.25, gain: 0.35 },
  'cello': { wave: 'bowed', model: 1, tone: 0.4, ...env(0.12, 1, 0.9, 0.4), filter: 'off', vibDepth: 0.12, vibRate: 5, vibDelay: 0.3, gain: 0.39 },
  'low strings': { wave: 'bowed', model: 3, tone: 0.35, ...env(0.35, 1, 0.85, 1), filter: 'off', vibDepth: 0.06, vibRate: 4.8, vibDelay: 0.4, gain: 0.39 },
  'trumpet': { wave: 'brass', model: 0, tone: 0.6, ...env(0.03, 0.5, 0.8, 0.15), filter: 'off', vibDepth: 0.1, vibRate: 5.5, vibDelay: 0.3, gain: 0.45 },
  'trombone': { wave: 'brass', model: 1, tone: 0.5, ...env(0.05, 0.5, 0.8, 0.2), filter: 'off', vibDepth: 0.08, vibRate: 5, vibDelay: 0.35, glideTime: 0.08, gain: 0.37 },
  'muted trumpet': { wave: 'brass', model: 3, tone: 0.45, ...env(0.03, 0.5, 0.75, 0.15), filter: 'off', vibDepth: 0.08, vibRate: 5.5, vibDelay: 0.3, gain: 0.41 },
  'solo voice': { wave: 'voice', model: 0, ...env(0.08, 0.5, 0.85, 0.4), filter: 'formant', tone: 0.1, reso: 0.45, vibDepth: 0.15, vibRate: 5.2, vibDelay: 0.25, gain: 0.63 },
  'breathy vox': { wave: 'voice', model: 2, ...env(0.1, 0.6, 0.8, 0.5), filter: 'formant', tone: 0.6, reso: 0.35, vibDepth: 0.06, vibRate: 4.8, vibDelay: 0.3, gain: 0.64 },
  'low choir': { wave: 'voice', model: 3, ...env(0.5, 1, 0.9, 1.2), filter: 'formant', tone: 0.75, reso: 0.45, vibDepth: 0.06, vibRate: 4.6, gain: 1.89 },
  'grand piano': { wave: 'piano', model: 0, tone: 0.55, ...env(0, 4, 1, 0.25), filter: 'off', gain: 1 },
  'upright piano': { wave: 'piano', model: 1, tone: 0.5, ...env(0, 3, 1, 0.2), filter: 'off', gain: 1.16 },
  'honky tonk': { wave: 'piano', model: 2, tone: 0.65, ...env(0, 2.5, 1, 0.2), filter: 'off', gain: 1.56 },
  'felt piano': { wave: 'piano', model: 3, tone: 0.5, ...env(0, 3, 1, 0.35), filter: 'off', gain: 1.25 },
  'stage piano': { wave: 'tine', model: 0, tone: 0.75, ...env(0.001, 2, 0.3, 0.3), filter: 'off', drive: 0.15, gain: 0.73 },
};

export const PATCH_NAMES = Object.keys(PATCHES);

/** Roles a kit fills. clap, ohat (open hat) and perc are drum roles. */
export const KIT_ROLES = ['kick', 'snare', 'clap', 'hat', 'ohat', 'perc', 'bass', 'lead', 'arp', 'pad'];

const kit = (name: string, inspired: string, ...patches: string[]): Kit => {
  const k: Kit = { name, inspired };
  KIT_ROLES.forEach((r, i) => { k[r] = patches[i]; });
  return k;
};

// name, what it is modeled on, then patches for:
//   kick, snare, clap, hat, ohat, perc, bass, lead, arp, pad
export const KITS = [
  kit('boom box', '1980 analog drum machine',
    'boom kick', 'analog snare', 'hand clap', 'metal hat', 'metal open', 'cowbell', 'boom bass', 'poly lead', 'pluck', 'string machine'),
  kit('punch box', '1984 hybrid drum machine',
    'punch kick', 'crack snare', 'hand clap', 'bright hat', 'bright open', 'rim shot', 'poly bass', 'rave stab', 'pluck', 'poly pad'),
  kit('acid box', '1981 bass line box with a hybrid drum machine',
    'punch kick', 'crack snare', 'hand clap', 'bright hat', 'bright open', 'rim shot', 'acid bass', 'acid lead', 'acid square', 'dub chord'),
  kit('sid chip', 'C64 SID chip',
    'chip kick', 'chip snare', 'chip clap', 'chip hat', 'chip hat', 'blip', 'pulse bass', 'sid lead', 'chip arp', 'chip pad'),
  kit('paula tracker', 'Amiga 8-bit samples in a tracker',
    'tracker kick', 'tracker snare', 'tracker snare', 'tracker hat', 'tracker open', 'tom', 'tracker bass', 'tracker lead', 'tracker arp', 'tracker pad'),
  kit('console 8', '8-bit home console sound chip',
    'tone kick', 'tone snare', 'tone snare', 'chip hat', 'chip hat', 'blip', 'chip bass', 'square lead', 'chip arp', 'chip pad'),
  kit('handheld', 'handheld console sound chip',
    'tone kick', 'tone snare', 'chip clap', 'chip hat', 'chip hat', 'blip', 'wave bass', 'duty lead', 'chip arp', 'chip pad'),
  kit('ladder mono', 'classic American mono synth',
    'deep kick', 'analog snare', 'hand clap', 'metal hat', 'metal open', 'tom', 'ladder bass', 'mono lead', 'pluck', 'string machine'),
  kit('chorus poly', '1982 analog polysynth with chorus',
    'punch kick', 'analog snare', 'snap', 'bright hat', 'bright open', 'conga', 'poly bass', 'poly lead', 'poly arp', 'poly pad'),
  kit('fm digital', '1983 digital FM synth',
    'tight kick', 'crack snare', 'snap', 'noise hat', 'metal open', 'conga', 'fm bass', 'e-piano', 'bell arp', 'glass pad'),
  kit('italo', 'Italo disco studio',
    'punch kick', 'gated snare', 'hand clap', 'noise hat', 'bright open', 'tom', 'disco bass', 'poly lead', 'pluck', 'string machine'),
  kit('rave', 'early-1990s rave',
    'punch kick', 'white snare', 'big clap', 'bright hat', 'bright open', 'zap', 'sub bass', 'hoover', 'rave stab', 'choir'),
  kit('industrial', 'industrial and EBM',
    'hard kick', 'break snare', 'big clap', 'metal hat', 'ride', 'metal perc', 'ebm bass', 'acid lead', 'pluck', 'drone'),
  kit('lofi tape', 'dusty tape and samplers',
    'lofi kick', 'lofi snare', 'snap', 'soft hat', 'shaker', 'conga', 'dub bass', 'e-piano', 'marimba', 'warm pad'),
  kit('ambient', 'soft and spacious',
    'soft kick', 'rim shot', 'snap', 'shaker', 'ride', 'clave', 'sub bass', 'whistle', 'glass arp', 'glass pad'),
  kit('breaks', 'jungle and drum and bass',
    'tight kick', 'break snare', 'big clap', 'noise hat', 'bright open', 'conga', 'reese bass', 'mono lead', 'pluck', 'warm pad'),
  kit('dub space', 'dub techno',
    'deep kick', 'rim shot', 'snap', 'soft hat', 'metal open', 'clave', 'dub bass', 'whistle', 'dub chord', 'dub chord'),
  kit('bass music', 'dubstep and bass music',
    'tight kick', 'white snare', 'big clap', 'noise hat', 'metal open', 'metal perc', 'wobble bass', 'acid lead', 'pluck', 'drone'),
  kit('trance', 'late-1990s trance',
    'punch kick', 'white snare', 'big clap', 'bright hat', 'bright open', 'rim shot', 'poly bass', 'supersaw', 'pluck', 'string machine'),
  kit('psy', 'psychedelic trance',
    'tight kick', 'white snare', 'big clap', 'bright hat', 'bright open', 'zap', 'psy bass', 'acid lead', 'acid square', 'drone'),
  kit('synthwave', '1980s film synths',
    'boom kick', 'gated snare', 'big clap', 'noise hat', 'metal open', 'tom', 'poly bass', 'synth brass', 'poly arp', 'poly pad'),
  // appended in format 9: kits on the physical, modal and drawbar engines
  kit('jazz club', 'small jazz combo',
    'soft kick', 'rim shot', 'snap', 'soft hat', 'ride', 'conga low', 'upright bass', 'vibraphone', 'nylon guitar', 'tonewheel jazz'),
  kit('gospel', 'church organ and choir',
    'boom kick', 'analog snare', 'hand clap', 'metal hat', 'metal open', 'tambourine', 'organ bass', 'tonewheel full', 'wurli', 'choir aah'),
  kit('funk band', '1970s funk rhythm section',
    'punch kick', 'crack snare', 'hand clap', 'bright hat', 'bright open', 'conga hi', 'slap bass', 'brass section', 'muted guitar', 'clav'),
  kit('world', 'hand drums and plucked strings',
    'soft kick', 'tabla', 'snap', 'shaker', 'ride bell', 'bongo', 'fretless bass', 'koto', 'kalimba', 'string ensemble'),
  kit('island', 'steel pan and marimba',
    'soft kick', 'rim shot', 'snap', 'shaker', 'tambourine', 'conga hi', 'upright bass', 'steel drum', 'marimba bar', 'choir ooh'),
  kit('orchestral', 'film orchestra',
    'timpani', 'analog snare', 'snap', 'shaker', 'crash', 'high tom', 'pizzicato', 'flute', 'harp', 'string ensemble'),
  kit('chillhop', 'jazzy beats with live keys',
    'lofi kick', 'lofi snare', 'snap', 'soft hat', 'shaker', 'bongo', 'upright bass', 'flute', 'nylon guitar', 'wurli'),
  kit('mallet lab', 'tuned percussion ensemble',
    'tight kick', 'rim shot', 'snap', 'noise hat', 'metal open', 'wood block', 'pluck bass', 'glockenspiel', 'marimba bar', 'glass harp'),
  kit('cathedral', 'bells, pipes and voices',
    'soft kick', 'rim shot', 'snap', 'shaker', 'ride bell', 'timpani', 'organ bass', 'vox lead', 'tubular bell', 'church organ'),
];

export const KIT_NAMES = KITS.map(k => k.name);

/** Patch name a kit plays for a role. */
export function kitPatch(kitName: string, role: string): string {
  const k = KITS[Math.max(0, KIT_NAMES.indexOf(kitName))];
  return k[role] || k.lead;
}

// ---- generated patches ------------------------------------------------------
// genPatch(role, n): a patch rolled from a number, within ranges that suit
// the role. Deterministic; part of the station format, so append-only.

const DRUMS: Record<string, number> = { kick: 1, snare: 1, clap: 1, hat: 1, ohat: 1, perc: 1 };

export function genPatch(role: string, n: number): Patch {
  let k = 0;
  const r = () => rand(n >>> 0, 0x9a7c, k++);
  const pick = <T>(list: T[]): T => list[Math.floor(r() * list.length)];
  const range = (lo: number, hi: number) => lo + (hi - lo) * r();
  const chance = (x: number) => r() < x;
  const p: Patch = {};
  const lofi = () => {
    if (chance(0.2)) p.crush = pick([4, 5, 6, 8]);
    if (chance(0.2)) p.hold = pick([2, 3, 4]);
  };
  if (DRUMS[role]) {
    Object.assign(p, drum(0.1, 0.04));
    switch (role) {
      case 'kick':
        Object.assign(p, { wave: pick(['sine', 'sine', 'tri', 'pulse']), note: Math.round(range(28, 40)),
          pitchAmt: Math.round(range(12, 48)), pitchDecay: range(0.012, 0.08), decay: range(0.12, 0.7),
          filter: pick(['off', 'off', 'lp']), cutoff: range(300, 3000), reso: range(0, 0.4), drive: chance(0.5) ? range(0.1, 0.9) : 0 });
        break;
      case 'snare':
      case 'clap': {
        const tonal = chance(0.5);
        Object.assign(p, { wave: tonal ? 'tri' : 'noise', note: Math.round(tonal ? range(52, 64) : range(80, 116)),
          noise: tonal ? range(0.4, 0.85) : 0, pitchAmt: tonal ? Math.round(range(0, 12)) : 0, pitchDecay: 0.02,
          decay: range(0.08, 0.35), bursts: role === 'clap' ? pick([2, 3, 4]) : 0,
          filter: pick(['hp', 'bp', 'off']), cutoff: range(400, 3000), reso: range(0, 0.4), drive: chance(0.4) ? range(0.1, 0.6) : 0 });
        break;
      }
      case 'hat':
      case 'ohat': {
        const metal = chance(0.5);
        Object.assign(p, { wave: metal ? 'metal' : 'noise', note: Math.round(metal ? range(52, 70) : range(110, 127)),
          noise: metal && chance(0.5) ? range(0.2, 0.7) : 0, decay: role === 'ohat' ? range(0.2, 0.8) : range(0.02, 0.08),
          filter: pick(['hp', 'hp', 'bp']), cutoff: range(5000, 10000), reso: range(0, 0.3) });
        break;
      }
      default:
        Object.assign(p, { wave: pick(['sine', 'tri', 'pulse', 'metal']), note: Math.round(range(48, 96)),
          pitchAmt: chance(0.5) ? Math.round(range(0, 24)) : 0, pitchDecay: range(0.01, 0.08), decay: range(0.03, 0.3),
          filter: pick(['off', 'bp']), cutoff: range(600, 4000), reso: range(0, 0.6) });
    }
    lofi();
    return p;
  }
  const wave = pick(['saw', 'saw', 'pulse', 'pulse', 'tri', 'sine']);
  p.wave = wave;
  p.pw = range(0.12, 0.5);
  if (wave === 'pulse' && chance(0.5)) { p.pwmDepth = range(0.05, 0.35); p.pwmRate = range(0.2, 4); }
  if (wave === 'sine' && chance(0.7)) { p.fmRatio = pick([0.5, 1, 1, 2, 3, 3.5, 4, 7]); p.fmAmt = range(0.5, 4); }
  if ((wave === 'saw' || wave === 'pulse') && chance(0.4)) { p.unison = pick([2, 2, 3, 3, 5]); p.spread = range(5, 30); }
  p.filter = wave === 'sine' ? 'off' : pick(['lp', 'lp', 'lp24', 'lp24', 'bp']);
  p.reso = range(0.05, role === 'bass' ? 0.8 : 0.5);
  p.envMod = range(0, 3.5);
  p.glideTime = range(0.03, 0.15);
  p.drive = chance(0.3) ? range(0.1, 0.6) : 0;
  switch (role) {
    case 'bass':
      Object.assign(p, env(0.002, range(0.1, 0.6), range(0, 0.7), range(0.03, 0.12)));
      p.cutoff = range(150, 900);
      if (chance(0.3)) p.sub = range(0.2, 0.5);
      break;
    case 'pad':
      Object.assign(p, env(range(0.2, 2), range(0.5, 2), range(0.5, 0.9), range(0.5, 2.5)));
      p.cutoff = range(500, 3000);
      p.envMod = range(0, 1);
      if (chance(0.2)) { p.wobble = range(0.5, 2); p.wobbleSteps = pick([16, 32, 64]); }
      break;
    case 'arp':
      Object.assign(p, env(0.001, range(0.08, 0.4), range(0, 0.3), range(0.05, 0.3)));
      p.cutoff = range(400, 3000);
      break;
    default: // lead
      Object.assign(p, env(range(0.002, 0.04), range(0.15, 0.6), range(0.3, 0.8), range(0.05, 0.4)));
      p.cutoff = range(800, 5000);
      if (chance(0.6)) { p.vibDepth = range(0.1, 0.4); p.vibRate = range(4, 7); p.vibDelay = range(0, 0.3); }
  }
  lofi();
  return p;
}

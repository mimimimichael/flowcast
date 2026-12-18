// Internal sample rate. The engine always renders at this rate so that every
// listener computes the exact same samples; the browser resamples to the
// output device if needed.
export const SR = 48000;

// Default station epoch: 2026-01-01T00:00:00Z. Song position is measured in
// samples since this instant.
export const EPOCH_MS = 1767225600000;

export const STEPS_PER_BAR = 16;

// Append-only: enum knobs are stored as indices in parameter strings.
export const WAVE = { PULSE: 0, SAW: 1, TRI: 2, NOISE: 3, SINE: 4, METAL: 5, PLUCK: 6, MODAL: 7, ORGAN: 8, TINE: 9, BLOWN: 10, BOWED: 11, BRASS: 12, VOICE: 13, PIANO: 14 };
export const WAVE_NAMES = ['pulse', 'saw', 'tri', 'noise', 'sine', 'metal', 'pluck', 'modal', 'organ', 'tine', 'blown', 'bowed', 'brass', 'voice', 'piano'];

export const FILTER = { LP: 0, BP: 1, HP: 2, OFF: 3, LP24: 4, FORMANT: 5 };
export const FILTER_NAMES = ['lp', 'bp', 'hp', 'off', 'lp24', 'formant'];
